import { sessionIdOfAgentRef } from "@huaanwork/policy/channels";
import { classifyShell } from "@huaanwork/policy/shell";

import { noteKnowledgeOrganizerError } from "../huaanwork-host/knowledge/organizer-activity.ts";
import { isKbOrganizeSessionId } from "../huaanwork-host/knowledge/session-ids.ts";
import { noteSkillDiscoveryError } from "../huaanwork-host/skill-discovery/activity.ts";
import { isSkillDiscoverySessionId } from "../huaanwork-host/skill-discovery/session-ids.ts";
import { skillKindOf } from "./skills.ts";

export const name = "huaanwork-limits";
export const inject = ["agents", "tools"];

export const MAX_CONSECUTIVE_SAME_FAILURES = 3;
export const MAX_TEST_FIX_ROUNDS = 5;
/** 目标自动续轮上限;客户端的 GOAL_ROUND_LIMIT 与 profile 的 defaultMaxGoalRounds 同值。 */
export const MAX_GOAL_ROUNDS = 4;
export const GOAL_ROUNDS_EXCEEDED = `目标最多自动续 ${MAX_GOAL_ROUNDS} 轮`;
/** 发现槽单次归纳的硬工具步数上限(第 5 次 pre-execute 直接 deny + hook cancel)。 */
const MAX_SKILL_DISCOVERY_STEPS = 4;
const SKILL_DISCOVERY_STEP_LIMIT = "skill-discovery-step-limit";

type Agent = {
  id?: string;
  session?: { id?: string };
  cancel?: (reason: { kind: "parent" } | { kind: "hook"; reason: string }) => void;
};

type Execution = { // 上游未导出;已逐字比对 0.1.6-alpha.2:core/tools/src/index.ts:376(ToolExecution)
  name: string;
  arguments: unknown;
  agent?: Agent;
};

type ToolResult = { // 上游未导出;已逐字比对 0.1.6-alpha.2:core/tools/src/index.ts:579(ToolExecutionResult)
  isError?: boolean;
  content?: readonly { type?: string; text?: string }[];
};

type SessionState = {
  failKey: string;
  failCount: number;
  testRounds: number;
  lastTestOutput: string;
  stopped: boolean;
};

type Context = {
  huaanworkEmit?: (event: { event: "session/end"; ok: false; error: string; sessionId?: string }) => void;
  on(
    event: "tools/pre-execute" | "tools/result",
    listener: (...args: never[]) => unknown,
    prepend?: boolean,
  ): void;
};

export function apply(ctx: Context): void {
  const sessions = new WeakMap<object, SessionState>();
  const anonymous = new Map<string, SessionState>();
  const discoveryToolSteps = new WeakMap<object, number>();
  const anonymousDiscoveryToolSteps = new Map<string, number>();

  const stateOf = (agent: Agent | undefined): SessionState => {
    if (agent) {
      const existing = sessions.get(agent);
      if (existing) return existing;
      const created = newState();
      sessions.set(agent, created);
      return created;
    }
    const existing = anonymous.get("default");
    if (existing) return existing;
    const created = newState();
    anonymous.set("default", created);
    return created;
  };

  const emitStop = (agent: Agent | undefined, reason: string) => {
    const sessionId = sessionIdOfAgentRef(agent);
    // 整理槽不向用户对话流广播 session/end;上游 agent.cancel({ kind: 'parent' }) 也不发
    // agent/error,因此必须在此把中止原因交回整理错误观察器,避免丢失诊断原因或误结为成功。
    if (isKbOrganizeSessionId(sessionId)) {
      noteKnowledgeOrganizerError(sessionId, reason);
      return;
    }
    // 发现槽同样不向用户对话流广播 session/end,中止原因只交给当前批次观察器。
    if (isSkillDiscoverySessionId(sessionId)) {
      noteSkillDiscoveryError(sessionId, reason);
      return;
    }
    ctx.huaanworkEmit?.({
      event: "session/end",
      ok: false,
      error: reason,
      ...(sessionId ? { sessionId } : {}),
    });
  };

  const stop = (agent: Agent | undefined, state: SessionState, reason: string) => {
    state.stopped = true;
    emitStop(agent, reason);
    return deny(agent, reason);
  };

  ctx.on(
    "tools/pre-execute",
    (async (execution: Execution, next: () => Promise<{ kind: string; reason?: string }>) => {
      const sessionId = sessionIdOfAgentRef(execution.agent);
      // 发现槽硬 4 步上限:每一次 tools/pre-execute 都 +1(含重复 get_cluster 与参数校验失败重试);
      // 第 5 次起立即 deny + hook cancel + 观察器错误,绝不走广播 session/end 的 deny/stop 路径。
      if (isSkillDiscoverySessionId(sessionId)) {
        const steps = discoveryStepsNext(discoveryToolSteps, anonymousDiscoveryToolSteps, execution.agent, sessionId);
        if (steps > MAX_SKILL_DISCOVERY_STEPS) {
          noteSkillDiscoveryError(sessionId, SKILL_DISCOVERY_STEP_LIMIT);
          execution.agent?.cancel?.({ kind: "hook", reason: SKILL_DISCOVERY_STEP_LIMIT });
          return { kind: "deny", reason: SKILL_DISCOVERY_STEP_LIMIT };
        }
      }
      const state = stateOf(execution.agent);
      if (state.stopped) {
        return deny(execution.agent, stopReason(state));
      }
      if (state.failCount >= MAX_CONSECUTIVE_SAME_FAILURES) {
        return stop(execution.agent, state, "same tool and key args failed 3 times");
      }
      if (skillKindOf(execution.agent) === "test-fix" && isTestRound(execution)) {
        state.testRounds += 1;
        if (state.testRounds > MAX_TEST_FIX_ROUNDS) {
          const summary = state.lastTestOutput.trim() || "still-failing tests";
          return stop(execution.agent, state, `still-failing tests after ${MAX_TEST_FIX_ROUNDS} rounds\n${summary}`);
        }
      }
      if (exceedsGoalRounds(execution)) return { kind: "deny", reason: GOAL_ROUNDS_EXCEEDED };
      return next();
    }) as never,
    true,
  );

  ctx.on("tools/result", ((execution: Execution, result: ToolResult) => {
    const state = stateOf(execution.agent);
    const key = callKey(execution.name, objectArgs(execution.arguments));
    if (result?.isError) {
      if (skillKindOf(execution.agent) === "test-fix" && isTestRound(execution)) {
        state.lastTestOutput = resultText(result);
        return;
      }
      if (state.failKey === key) state.failCount += 1;
      else {
        state.failKey = key;
        state.failCount = 1;
      }
      if (state.failCount >= MAX_CONSECUTIVE_SAME_FAILURES) {
        state.stopped = true;
        emitStop(execution.agent, "same tool and key args failed 3 times");
        execution.agent?.cancel?.({ kind: "parent" });
      }
      return;
    }
    state.failKey = "";
    state.failCount = 0;
  }) as never);
}

function discoveryStepsNext(
  byAgent: WeakMap<object, number>,
  fallbackBySession: Map<string, number>,
  agent: Agent | undefined,
  sessionId: string | undefined,
): number {
  if (agent !== undefined) {
    const steps = (byAgent.get(agent) ?? 0) + 1;
    byAgent.set(agent, steps);
    return steps;
  }
  const key = sessionId ?? "default";
  const steps = (fallbackBySession.get(key) ?? 0) + 1;
  fallbackBySession.set(key, steps);
  return steps;
}

function newState(): SessionState {
  return {
    failKey: "",
    failCount: 0,
    testRounds: 0,
    lastTestOutput: "",
    stopped: false,
  };
}

function deny(agent: Agent | undefined, reason: string): { kind: "deny"; reason: string } {
  agent?.cancel?.({ kind: "parent" });
  return { kind: "deny", reason };
}

function stopReason(state: SessionState): string {
  if (state.testRounds > MAX_TEST_FIX_ROUNDS) {
    const summary = state.lastTestOutput.trim() || "still-failing tests";
    return `still-failing tests after ${MAX_TEST_FIX_ROUNDS} rounds\n${summary}`;
  }
  if (state.failCount >= MAX_CONSECUTIVE_SAME_FAILURES) return "same tool and key args failed 3 times";
  return "session stopped";
}

/** create_goal / update_goal 带了大于上限的 max_goal_rounds;缺省交给服务默认值(已收到 4)。 */
function exceedsGoalRounds(execution: Execution): boolean {
  if (execution.name !== "create_goal" && execution.name !== "update_goal") return false;
  const cap = objectArgs(execution.arguments).max_goal_rounds;
  return typeof cap === "number" && cap > MAX_GOAL_ROUNDS;
}

function isTestRound(execution: Execution): boolean {
  if (execution.name !== "bash" && execution.name !== "pwsh") return false;
  const command = stringArg(execution.arguments, "command") || stringArg(execution.arguments, "cmd");
  return classifyShell(command) === "allow-test";
}

function callKey(name: string, args: Record<string, unknown>): string {
  return `${name}:${JSON.stringify(args, Object.keys(args).sort())}`;
}

function objectArgs(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function stringArg(value: unknown, key: string): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === "string" ? candidate : "";
}

function resultText(result: ToolResult): string {
  return (result.content ?? [])
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .filter((text) => text.length > 0)
    .join("\n");
}
