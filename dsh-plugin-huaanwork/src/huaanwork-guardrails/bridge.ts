import { spawnSync } from "node:child_process";

import { sessionIdOfAgentRef } from "@huaanwork/policy/channels";
import { capToolOutput } from "@huaanwork/policy/truncate";

import {
  formatToolArguments,
  isShellTool,
  resultTextFailed,
  shellCommandOf,
} from "../client-huaanwork/logic/commandOutcome.ts";
import { normalizeTodoEntries } from "../client-huaanwork/logic/todoProjection.ts";
import { extractToolSummaryFields, type ToolSummaryFields } from "../client-huaanwork/logic/toolSummary.ts";
import { acceptanceInjectToolName, acceptanceToolFailure } from "../huaanwork-host/acceptance-hooks.ts";
import type { GoalPhase } from "../client-huaanwork/logic/goalRound.ts";
import {
  noteKnowledgeOrganizerActivity,
  noteKnowledgeOrganizerError,
} from "../huaanwork-host/knowledge/organizer-activity.ts";
import { isKbOrganizeSessionId } from "../huaanwork-host/knowledge/session-ids.ts";
import {
  noteSkillDiscoveryError,
  type SkillDiscoveryTurnActivityEvent,
  type SkillDiscoveryTurnActivityListener,
} from "../huaanwork-host/skill-discovery/activity.ts";
import { isSkillDiscoverySessionId } from "../huaanwork-host/skill-discovery/session-ids.ts";
import type { SubagentRunRegistry } from "../huaanwork-host/subagent-runs.ts";
import type { ExpertTeamRunRegistry } from "../huaanwork-host/expert-team/runs.ts";
import {
  noteSystemSkillGoalPhase,
  releaseSystemSkillLease,
  releaseSystemSkillLeaseOnIdle,
  type SystemSkillLeaseHost,
} from "../huaanwork-host/system-skill-leases.ts";
import {
  createGitWorkBudget,
  GIT_SNAPSHOT_BUDGET_MS,
  GIT_SNAPSHOT_MAX_UNTRACKED_DIFFS,
  type GitWorkBudget,
} from "./git-budget.ts";
import { RESULT_PRESENT_TOOL } from "./result-artifact-tools.ts";
import { sessionWorkspaceRoot } from "./sandbox-cwd.ts";

type RpcEvent =
  | { event: "token"; text: string; sessionId?: string; roundKey?: number }
  | { event: "reasoning"; text: string; sessionId?: string; final?: true; roundKey?: number }
  | {
      event: "tool/start";
      name: string;
      callId?: string;
      sessionId?: string;
      roundKey?: number;
      /** 参数摘要（单行、限长），供会话内工具卡展示。 */
      args?: string;
      command?: string;
      /** 截断前提取的轻量摘要字段（规格 §3.2）；result_present 永不携带。 */
      summaryFields?: ToolSummaryFields;
      todos?: { content: string; status: "pending" | "in_progress" | "completed" }[];
      /** 本次工具调用所属真实用户回合的持久锚点;无锚事件不带该字段。 */
      clientMessageId?: string;
    }
  | { event: "tool/end"; name: string; callId?: string; truncated?: boolean; text?: string; sessionId?: string; isError?: true }
  | { event: "diff"; text: string; sessionId?: string }
  | { event: "compaction/done"; sessionId?: string }
  | { event: "goal/round"; round: number; sessionId?: string }
  | { event: "goal/round-limit"; round: number; sessionId?: string }
  | { event: "goal/state"; phase: GoalPhase; roundsStarted?: number; sessionId?: string }
  | { event: "goal/state"; cleared: true; sessionId?: string }
  | { event: "session/end"; ok: boolean; error?: string; cancelled?: boolean; sessionId?: string };

type StreamChunk = {
  type?: string;
  text?: string;
  block?: { type?: string; text?: string };
};

/** dsh 执行对象的 agent 引用：会话身份取 session.id，回落 agent.id（与 host 的 findAgentBySession 同形状）。 */
type AgentRef = { id?: string; session?: { id?: string } };

type ToolExecution = { // 上游未导出;已逐字比对 0.1.6-alpha.2:core/tools/src/index.ts:376
  name: string;
  callId?: string;
  arguments?: unknown;
  agent?: AgentRef;
};

type ToolResult = { // 上游未导出;已逐字比对 0.1.6-alpha.2:core/tools/src/index.ts:579(ToolExecutionResult)
  isError?: boolean;
  value?: unknown;
  content?: readonly { type?: string; text?: string }[];
  error?: { message?: string } | unknown;
  meta?: { truncated?: boolean };
};

/** 插件实例拥有的轮次表：sessionId → 最近一条 step/start 的日志 seq。 */
type RoundKeys = Map<string, number>;

type Context = SystemSkillLeaseHost & {
  huaanworkWorkspaceRoot?: { current: string };
  huaanworkSessionRoots?: Map<string, string>;
  /** 唯一调度器:缺 sessionId 的 diff 只在恰好一个回合占名额时补上它的会话。 */
  huaanworkTurnScheduler?: { soleCapWriterSessionId(): string | undefined };
  /** Cordis logger;缺席时 console 兜底由调用点决定。 */
  logger?: { info?(message: string): void };
  /** 共享回合锚点(设计「回合归属」):`tool/start` 从这里取本次调用的真实用户锚点。 */
  huaanworkTurnAnchors?: { current(sessionId: string): { clientMessageId: string } | undefined };
  huaanworkEmit?: (event: RpcEvent) => void;
  /** 子代理 run 权威状态机;fixture 与旧运行时可以缺席,缺席时所有事件照旧广播。 */
  huaanworkSubagentRuns?: ChildRunActivity;
  /** 专家团运行 registry(hook/parent 等非用户 cancel 来源的 abort 兜底);幂等。 */
  huaanworkExpertTeamRuns?: Pick<ExpertTeamRunRegistry, "cancelBySession">;
  /** 自动技能发现采集器活动回调(发现槽与整理槽自身除外,child 早退前转发)。 */
  huaanworkOnTurnActivity?: SkillDiscoveryTurnActivityListener | undefined;
  on(event: string, listener: (...args: never[]) => unknown, options?: boolean | { global?: boolean; prepend?: boolean }): void;
};

/** bridge 消费的最小 registry 面:已知 child 的活动只更新 run 投影。 */
type ChildRunActivity = Pick<
  SubagentRunRegistry,
  "ownsChild" | "noteReasoning" | "noteToken" | "startTool" | "endTool" | "childIdle" | "noteChildError"
>;

const DIFF_AFTER = new Set([
  "write",
  "edit",
  "str_replace_editor",
  "git_commit",
  "git_checkout",
  "bash",
  "pwsh",
]);

/** 子代理错误文案上限:一行清理过的文本,不携带堆栈。 */
const CHILD_ERROR_TEXT_LIMIT = 200;

export const name = "huaanwork-bridge";
export const inject = ["tools"];

export function apply(ctx: Context): void {
  const roundKeys: RoundKeys = new Map();
  ctx.on("session/disposed", ((session: { id?: string }) => {
    const id = session?.id;
    if (typeof id === "string" && id) {
      roundKeys.delete(id);
      // 会话销毁无条件释放系统技能租约并清 active goal 标记(与 releaseSessionRuntime 同契约)。
      releaseSystemSkillLease(ctx, id, { clearGoal: true });
      // 会话删除(Host 正常退出/级联清理)同样终止团队运行;幂等,重复信号只清理一次。
      cancelExpertTeamRuns(ctx, id);
      forwardTurnActivity(ctx, { kind: "session/disposed", sessionId: id, timestamp: Date.now() });
    }
  }) as never, { global: true });

  // Agent turns dispatch llm/stream, tools/execute, and agent/status on the
  // agent scope. An unscoped listener does not see those events.
  ctx.on("llm/stream", ((options: unknown, next: () => AsyncIterable<StreamChunk>) =>
    mapTokens(ctx, sessionIdOfOptions(options), purposeOfOptions(options), next(), roundKeys)) as never, { global: true });

  ctx.on(
    "tools/execute",
    (async (execution: ToolExecution, next: () => Promise<ToolResult>) => {
      const sessionId = sessionIdOfAgentRef(execution.agent);
      const child = childActivityOf(ctx, sessionId);
      if (sessionId !== undefined) {
        forwardTurnActivity(ctx, {
          kind: "tool/start",
          sessionId,
          toolName: execution.name,
          ...(execution.arguments !== undefined ? { arguments: execution.arguments } : {}),
          isChild: child !== undefined,
          timestamp: Date.now(),
        });
      }
      // 整理槽(规格 §8.1):工具照常执行一次,活动心跳先进观察器,UI 事件一律不广播。
      const organizer = child === undefined && isKbOrganizeSessionId(sessionId);
      const discovery = isSkillDiscoverySessionId(sessionId);
      const tool = { name: execution.name, ...(execution.callId === undefined ? {} : { callId: execution.callId }) };
      if (child === undefined) {
        if (organizer) {
          noteKnowledgeOrganizerActivity(sessionId, "tool/start");
        } else if (!discovery) {
          const roundKey = roundKeyFor(roundKeys, sessionId);
          const anchor = sessionId === undefined ? undefined : ctx.huaanworkTurnAnchors?.current(sessionId);
          emit(ctx, {
            event: "tool/start",
            name: execution.name,
            ...(execution.callId === undefined ? {} : { callId: execution.callId }),
            ...(sessionId === undefined ? {} : { sessionId }),
            ...(roundKey === undefined ? {} : { roundKey }),
            ...(anchor?.clientMessageId === undefined ? {} : { clientMessageId: anchor.clientMessageId }),
            ...startDetail(execution),
          });
        }
      } else {
        child.runs.startTool(child.childId, tool);
        // 验收钩子:在真实工具旁注入一个并发工具,用于观察 callId 独立记录与 +N。
        const injectedName = acceptanceInjectToolName();
        if (injectedName !== undefined) {
          child.runs.startTool(child.childId, { name: injectedName, callId: "acceptance-injected" });
          child.runs.startTool(child.childId, { name: `${injectedName}-b`, callId: "acceptance-injected-b" });
        }
      }
      // 整理分支同样必须恰好执行一次工具本身;不得 return 掉 next()。
      const result = await next();
      const capped = capResult(result);
      if (child !== undefined) {
        // 子代理工具只进 run 投影:失败保留为单工具事实,不改相位、不决定 run 终态。
        child.runs.endTool(child.childId, tool);
        if (acceptanceToolFailure()) {
          child.runs.noteChildError(child.childId, `acceptance injected tool failure: ${execution.name}`);
        }
      } else if (organizer) {
        noteKnowledgeOrganizerActivity(sessionId, "tool/end");
        // diff 心跳只记在原本会做 diff 快照的位置,但不执行 git(整理槽无 git 工具)。
        if (execution.name === "git_diff" || DIFF_AFTER.has(execution.name)) {
          noteKnowledgeOrganizerActivity(sessionId, "diff");
        }
      } else if (!discovery) {
        emit(ctx, {
          event: "tool/end",
          name: execution.name,
          ...(execution.callId === undefined ? {} : { callId: execution.callId }),
          ...(sessionId === undefined ? {} : { sessionId }),
          text: capped.text,
          ...(capped.truncated ? { truncated: true } : {}),
          ...(toolFailed(execution.name, result) ? { isError: true as const } : {}),
        });
        if (execution.name === "git_diff") {
          emit(ctx, { event: "diff", text: capped.text, ...(sessionId === undefined ? {} : { sessionId }) });
        } else if (DIFF_AFTER.has(execution.name)) {
          emitGitDiff(ctx, sessionId);
        }
      }
      return { ...result, content: [{ type: "text", text: capped.text }] };
    }) as never,
    { global: true, prepend: true },
  );

  // 压缩收尾信号：compaction/end 只写会话日志，不经 llm/stream。无 error 才算压缩完成，失败不提示。
  ctx.on("session/event", ((session: { id?: string } | undefined, event: { type?: string; data?: unknown } | undefined) => {
    const sessionId = typeof session?.id === "string" && session.id ? session.id : undefined;
    const child = childActivityOf(ctx, sessionId);
    // turn/end 必须在已知 child 的提前 return 之前转发给采集观察器。
    if (event?.type === "turn/end" && sessionId !== undefined) {
      const reasonKind = typeof objectValue(objectValue(event.data).reason).kind === "string"
        ? (objectValue(objectValue(event.data).reason).kind as string)
        : undefined;
      forwardTurnActivity(ctx, { kind: "turn/end", sessionId, reasonKind, isChild: child !== undefined, timestamp: Date.now() });
    }
    // 已知 child 的目标/压缩事件不进父消息流:run 投影不消费它们,父会话也不该被改写。
    if (child !== undefined) return;
    // 发现槽不广播 compaction/done 等会话流事件,也不持有租约或团队运行。
    if (isSkillDiscoverySessionId(sessionId)) return;
    const scope = sessionId === undefined ? {} : { sessionId };
    if (event?.type === "step/start") {
      const seq = (event as { seq?: number } | undefined)?.seq;
      if (sessionId !== undefined && typeof seq === "number") roundKeys.set(sessionId, seq);
      return;
    }
    if (event?.type === "compaction/end") {
      if (objectValue(event.data).error !== undefined) return;
      // 整理槽:压缩完成只作为活动心跳,不写用户对话流。
      if (isKbOrganizeSessionId(sessionId)) {
        noteKnowledgeOrganizerActivity(sessionId, "compaction/done");
        return;
      }
      emit(ctx, { event: "compaction/done", ...scope });
      return;
    }
    // 目标续轮信号：官方 goal-round-driver 入队的轮次消息（source.kind=goal，round>0）进入会话时即一轮开始；
    // 到上限时驱动器把目标记为 blocked/round-limit。这里只转述，不另写续跑器。
    if (event?.type === "user/message") {
      const source = objectValue(objectValue(event.data).source);
      if (source.kind === "goal" && typeof source.round === "number" && source.round > 0) {
        emit(ctx, { event: "goal/round", round: source.round, ...scope });
      }
      return;
    }
    // 中断/异常的 turn/end 兜住用户中止经过 kick 直接 idle 的窗口:无条件释放租约与
    // active goal 标记。正常完成(completed/forked 等)不在此列。
    if (event?.type === "turn/end") {
      const reason = objectValue(objectValue(event.data).reason);
      if ((reason.kind === "aborted" || reason.kind === "error") && sessionId !== undefined) {
        releaseSystemSkillLease(ctx, sessionId, { clearGoal: true });
        // 父回合被 abort 视同整团取消(设计 §13.3);error 只按技术失败结算,不停止团队。
        if (reason.kind === "aborted") cancelExpertTeamRuns(ctx, sessionId);
      }
      return;
    }
    if (event?.type === "goal/change") {
      const data = objectValue(event.data);
      // 清空墓碑没有 goal / phase：告诉客户端忘掉该会话的目标，避免 active 永久抑制结论。
      if (data.operation === "clear") {
        // clear / 非 active 相位释放系统技能租约并清 activeGoalSessions。
        if (sessionId !== undefined) noteSystemSkillGoalPhase(ctx, sessionId, undefined);
        emit(ctx, { event: "goal/state", cleared: true, ...scope });
        return;
      }
      const goal = objectValue(data.goal);
      const phase = goal.phase;
      if (!isGoalPhase(phase)) return;
      // active 记入独立的 activeGoalSessions 与既有租约:正常完成的轮间 idle 不得提前解挂。
      if (sessionId !== undefined) noteSystemSkillGoalPhase(ctx, sessionId, phase);
      if (phase === "blocked" && objectValue(goal.blockedReason).code === "round-limit" && typeof data.roundsStarted === "number") {
        // 先发专用停止事件：客户端据此只写「已停在第 N 轮」，随后到达的 blocked 状态不再补写结论。
        emit(ctx, { event: "goal/round-limit", round: data.roundsStarted, ...scope });
      }
      emit(ctx, {
        event: "goal/state",
        phase,
        ...(typeof data.roundsStarted === "number" ? { roundsStarted: data.roundsStarted } : {}),
        ...scope,
      });
    }
  }) as never, { global: true });

  ctx.on("agent/status", ((payload: { status?: string; agent?: AgentRef }) => {
    if (payload?.status !== "idle") return;
    const sessionId = sessionIdOfAgentRef(payload.agent);
    const child = childActivityOf(ctx, sessionId);
    if (child !== undefined) {
      child.runs.childIdle(child.childId);
      return;
    }
    // 整理槽的正常收尾由整理执行器自己结算,不向用户对话流广播 session/end。
    if (isKbOrganizeSessionId(sessionId)) return;
    if (isSkillDiscoverySessionId(sessionId)) return;
    // 正常完成轮次的轮间 idle:仅 goal.phase === 'active' 的会话保留系统技能租约。
    if (sessionId !== undefined) releaseSystemSkillLeaseOnIdle(ctx, sessionId);
    emit(ctx, { event: "session/end", ok: true, ...(sessionId === undefined ? {} : { sessionId }) });
  }) as never, { global: true });

  ctx.on("agent/error", ((payload: { error?: unknown; agent?: AgentRef }) => {
    const sessionId = sessionIdOfAgentRef(payload.agent);
    const child = childActivityOf(ctx, sessionId);
    if (sessionId !== undefined) {
      forwardTurnActivity(ctx, {
        kind: "agent/error",
        sessionId,
        message: childErrorMessage(payload?.error),
        isChild: child !== undefined,
        timestamp: Date.now(),
      });
    }
    if (child !== undefined) {
      // 子代理错误只留清理过的一行文案;终态由权威 result/end 决定,不在此结束回合。
      child.runs.noteChildError(child.childId, childErrorMessage(payload?.error));
      return;
    }
    // 发现槽:错误只交给当前批次 observer(含 abort 形状),不广播 session/end,不动租约/团队。
    if (isSkillDiscoverySessionId(sessionId)) {
      noteSkillDiscoveryError(sessionId, errorMessage(payload?.error));
      return;
    }
    // 整理槽:错误只交给当前批次 observer(含 abort 形状,由 organizer 判定是否只是取消),
    // 不广播 session/end,也不动系统技能租约 / 专家团(整理槽不持有它们)。
    if (isKbOrganizeSessionId(sessionId)) {
      noteKnowledgeOrganizerError(sessionId, errorMessage(payload?.error));
      return;
    }
    // 父会话 abort 与异常都绝不把系统技能租约泄漏到下一回合。上游
    // goal-round-driver 在 agent/error 只 disarm(state) 并保留持久 goal.phase ===
    // 'active',用户 cancel 经 agent-loop kick 捕获后走 agent/status idle;因此这里
    // 必须无条件释放并清 activeGoalSessions,不能等 goal/change。
    if (sessionId !== undefined) releaseSystemSkillLease(ctx, sessionId, { clearGoal: true });
    if (isAbortError(payload?.error)) {
      // hook/parent 等来源的 agent.cancel 不经 session.cancel:用同一幂等入口兜底闩停
      // 父会话团队运行;非 abort 的普通错误不在此列,仍按技术失败结算。
      cancelExpertTeamRuns(ctx, sessionId);
      emit(ctx, { event: "session/end", ok: true, cancelled: true, ...(sessionId === undefined ? {} : { sessionId }) });
      return;
    }
    emit(ctx, {
      event: "session/end",
      ok: false,
      error: errorMessage(payload?.error),
      ...(sessionId === undefined ? {} : { sessionId }),
    });
  }) as never, { global: true });
}

async function* mapTokens(
  ctx: Context,
  sessionId: string | undefined,
  purpose: string | undefined,
  stream: AsyncIterable<StreamChunk>,
  roundKeys: RoundKeys,
): AsyncIterable<StreamChunk> {
  // 非回合流（compaction / session-title 等辅助模型调用）的 text-delta / reasoning 不是回合产出：
  // 照常透传 chunks，但不发 token 或 reasoning 事件——否则会被运行收集器按 sessionId 误归集为该次任务的产出。
  // 已知 child 的回合流同理只驱动 run 投影:正文与思考正文都不进入父消息流。
  // 整理槽(规格 §8.1):心跳进活动观察器,正文/思考不进用户对话流,但模型流必须完整消费并原样 yield。
  const roundKey = roundKeyFor(roundKeys, sessionId);
  const roundField = roundKey === undefined ? {} : { roundKey };
  const organizer = isKbOrganizeSessionId(sessionId);
  const discovery = isSkillDiscoverySessionId(sessionId);
  const child = purpose === undefined ? childActivityOf(ctx, sessionId) : undefined;
  for await (const chunk of stream) {
    if (purpose === undefined) {
      if (organizer) {
        if (chunk?.type === "text-delta" && typeof chunk.text === "string" && chunk.text.length > 0) {
          noteKnowledgeOrganizerActivity(sessionId, "token");
        }
        if (chunk?.type === "reasoning-delta" && typeof chunk.text === "string" && chunk.text.length > 0) {
          noteKnowledgeOrganizerActivity(sessionId, "reasoning");
        }
        if (
          chunk?.type === "block-end"
          && chunk.block?.type === "reasoning"
          && typeof chunk.block.text === "string"
        ) {
          noteKnowledgeOrganizerActivity(sessionId, "reasoning");
        }
      } else if (discovery) {
        // 发现槽:模型流完整消费并原样 yield,不广播 token / reasoning。
      } else if (child === undefined) {
        if (chunk?.type === "text-delta" && typeof chunk.text === "string" && chunk.text.length > 0) {
          emit(ctx, { event: "token", text: chunk.text, ...(sessionId === undefined ? {} : { sessionId }), ...roundField });
        }
        if (chunk?.type === "reasoning-delta" && typeof chunk.text === "string" && chunk.text.length > 0) {
          emit(ctx, { event: "reasoning", text: chunk.text, ...(sessionId === undefined ? {} : { sessionId }), ...roundField });
        }
        if (
          chunk?.type === "block-end"
          && chunk.block?.type === "reasoning"
          && typeof chunk.block.text === "string"
        ) {
          emit(ctx, {
            event: "reasoning",
            text: chunk.block.text,
            final: true,
            ...(sessionId === undefined ? {} : { sessionId }),
            ...roundField,
          });
        }
      } else if (chunk?.type === "reasoning-delta" && typeof chunk.text === "string" && chunk.text.length > 0) {
        child.runs.noteReasoning(child.childId);
      } else if (chunk?.type === "text-delta" && typeof chunk.text === "string" && chunk.text.length > 0) {
        child.runs.noteToken(child.childId);
      } else if (chunk?.type === "block-end" && chunk.block?.type === "reasoning" && typeof chunk.block.text === "string") {
        child.runs.noteReasoning(child.childId);
      }
    }
    yield chunk;
  }
}

/**
 * 已知 child 会话及其 run registry；未登记的会话返回 undefined，调用方保持原有广播。
 * registry 缺席（fixture、旧运行时）时同样按未登记处理。
 */
function childActivityOf(
  ctx: Context,
  sessionId: string | undefined,
): { runs: ChildRunActivity; childId: string } | undefined {
  if (sessionId === undefined) return undefined;
  const runs = ctx.huaanworkSubagentRuns;
  if (runs === undefined || !runs.ownsChild(sessionId)) return undefined;
  return { runs, childId: sessionId };
}

/**
 * 把普通会话 / 已知子会话的回合活动旁路转发给自动技能发现采集器。
 * 发现槽与整理槽自身绝不转发;观察器异常静默吞掉,绝不中断主会话或子代理事件流。
 */
function forwardTurnActivity(
  ctx: Context,
  event: SkillDiscoveryTurnActivityEvent,
): void {
  if (isSkillDiscoverySessionId(event.sessionId) || isKbOrganizeSessionId(event.sessionId)) return;
  try {
    ctx.huaanworkOnTurnActivity?.(event);
  } catch {
    // 观察旁路异常不得中断主会话或子代理事件流。
  }
}

/**
 * 团队运行随父会话 abort/销毁同步闩停（设计 §13.3）。
 *
 * 与 `sessions.ts` 的 `cancelAgent`/`releaseSessionRuntime` 共用 registry 的幂等
 * `cancelBySession`：`session.cancel`、`turn/end: aborted`、`agent/error: isAbortError`
 * 与 `session/disposed` 多路信号只启动一次取消闭包、只发布一次终态。兼容旧运行时
 * 或缺 registry 的 fixture：缺席时静默跳过。
 */
function cancelExpertTeamRuns(ctx: Context, sessionId: string | undefined): void {
  if (sessionId === undefined) return;
  const runs = ctx.huaanworkExpertTeamRuns;
  if (runs === undefined) return;
  void runs.cancelBySession(sessionId).catch(() => undefined);
}

function capResult(result: ToolResult): { text: string; truncated: boolean } {
  const value = objectValue(result.value);
  const stdout = typeof value.stdout === "string" ? value.stdout : contentText(result);
  const stderr = typeof value.stderr === "string" ? value.stderr : errorText(result);
  const alreadyTruncated = value.truncated === true || result.meta?.truncated === true;
  return capToolOutput(stdout, alreadyTruncated ? "" : stderr, alreadyTruncated);
}

function emitGitDiff(ctx: Context, sessionId: string | undefined): void {
  // 缺 sessionId 时只在恰好一个回合占名额时补上它的会话;多于一个/没有则不做这次快照:
  // 客户端丢弃无归属的 diff,快照只会在无关目录上白跑。不能拿 activeTurnCount 猜。
  let target = sessionId;
  if (target === undefined) {
    const sole = ctx.huaanworkTurnScheduler?.soleCapWriterSessionId();
    if (sole !== undefined) {
      target = sole;
    } else {
      ctx.logger?.info?.('[huaanwork] diff snapshot skipped: no owning session');
      return;
    }
  }
  const root = sessionWorkspaceRoot(ctx, target);
  try {
    const text = workspaceDiff(root);
    if (text === undefined) return;
    emit(ctx, { event: "diff", text, ...(target === undefined ? {} : { sessionId: target }) });
  } catch {
    return;
  }
}

/**
 * One synchronous diff snapshot. Every git call shares {@link createGitWorkBudget}'s
 * deadline, so a huge untracked tree degrades to a tracked-only diff instead of
 * holding the Host loop long enough for the 2 s liveness probe to time out.
 * The budget is injectable so tests can isolate the untracked-file cap from timing.
 */
export function workspaceDiff(root: string, budget: GitWorkBudget = createGitWorkBudget()): string | undefined {
  const tracked = runGit(root, ["diff"], budget);
  if (!tracked || tracked.error) return undefined;
  const parts = [tracked.stdout ?? ""];
  const status = runGit(root, ["status", "--porcelain", "-uall"], budget);
  if (status && !status.error) {
    const empty = process.platform === "win32" ? "NUL" : "/dev/null";
    let untrackedDiffs = 0;
    for (const line of (status.stdout ?? "").split(/\r?\n/)) {
      if (untrackedDiffs >= GIT_SNAPSHOT_MAX_UNTRACKED_DIFFS || budget.remainingMs() <= 0) break;
      const file = porcelainUntrackedPath(line);
      if (!file) continue;
      untrackedDiffs += 1;
      const extra = runGit(root, ["diff", "--no-index", "--", empty, file], budget);
      if (!extra || extra.error) continue;
      parts.push(extra.stdout ?? "");
    }
  }
  return parts.join("");
}

/** Never call spawnSync with `timeout: 0` (Node reads that as "no timeout"). */
function runGit(root: string, args: string[], budget: GitWorkBudget) {
  // performance.now() is fractional; spawnSync requires an unsigned integer.
  const timeout = Math.min(GIT_SNAPSHOT_BUDGET_MS, Math.ceil(budget.remainingMs()));
  if (timeout <= 0) return undefined;
  return spawnSync("git", args, { cwd: root, encoding: "utf8", timeout });
}

function porcelainUntrackedPath(line: string): string | undefined {
  if (!line.startsWith("?? ")) return undefined;
  let path = line.slice(3);
  if (path.startsWith('"') && path.endsWith('"')) {
    path = path.slice(1, -1).replace(/\\([\\"ntr])/g, (_match, ch: string) => {
      if (ch === "n") return "\n";
      if (ch === "t") return "\t";
      if (ch === "r") return "\r";
      return ch;
    });
  }
  if (!path || path.endsWith("/")) return undefined;
  return path;
}

/** tool/start 的附加信息:参数摘要、todo_write 的待办列表、bash / pwsh 的 command 参数。 */
function startDetail(execution: ToolExecution): Partial<Extract<RpcEvent, { event: "tool/start" }>> {
  // result_present 的参数含完整结果正文:实时 tool/start 只保留身份字段,不下发 args、command 或 summaryFields。
  if (execution.name === RESULT_PRESENT_TOOL) return {};
  const formattedArgs = formatToolArguments(execution.arguments);
  const args = formattedArgs === undefined ? {} : { args: formattedArgs };
  const command = shellCommandOf(execution.name, execution.arguments);
  const summaryFields = extractToolSummaryFields(execution.name, execution.arguments, command);
  const detail = {
    ...args,
    ...(command === undefined ? {} : { command }),
    ...(summaryFields === undefined ? {} : { summaryFields }),
  };
  if (execution.name === "todo_write") {
    const todos = normalizeTodoEntries(objectValue(execution.arguments).todos);
    if (todos !== undefined) return { ...detail, todos };
  }
  return detail;
}

/** 工具报错,或 shell 结果文本里已带失败标记。失败标记在截断前从原文读取。 */
function toolFailed(name: string, result: ToolResult): boolean {
  if (result.isError === true) return true;
  if (!isShellTool(name)) return false;
  const value = objectValue(result.value);
  const text = typeof value.stdout === "string" ? value.stdout : contentText(result);
  return resultTextFailed(`${text}\n${errorText(result)}`);
}

function emit(ctx: Context, event: RpcEvent): void {
  ctx.huaanworkEmit?.(event);
}

/** 从 llm/stream 请求 options 中读取会话 id（agent-loop 请求携带 sessionId）。 */
function sessionIdOfOptions(options: unknown): string | undefined {
  const sessionId = (options as { sessionId?: unknown } | undefined)?.sessionId;
  return typeof sessionId === "string" && sessionId ? sessionId : undefined;
}

/** 当前轮次身份；会话尚未进入 step 或监听不可达时不盖键，客户端走推断降级。 */
function roundKeyFor(roundKeys: RoundKeys, sessionId: string | undefined): number | undefined {
  return sessionId === undefined ? undefined : roundKeys.get(sessionId);
}

/**
 * 从 llm/stream 请求 options 中读取 purpose（dsh-llm GenerateOptions.purpose：
 * 'compaction' | 'session-title'，辅助模型调用携带；普通回合请求不带）。
 * 实测形状见 @deepseek-ai/dsh-llm GenerateOptions（options.purpose 可选字符串）。
 */
function purposeOfOptions(options: unknown): string | undefined {
  const purpose = (options as { purpose?: unknown } | undefined)?.purpose;
  return typeof purpose === "string" && purpose ? purpose : undefined;
}

function isGoalPhase(value: unknown): value is GoalPhase {
  return value === "active" || value === "paused" || value === "blocked" || value === "complete";
}

/** agent 引用的会话身份（session.id 优先，回落 agent.id）已下沉到 @huaanwork/policy/channels。 */
function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function contentText(result: ToolResult): string {
  return (result.content ?? [])
    .map((block) => (typeof block.text === "string" ? block.text : ""))
    .filter((text) => text.length > 0)
    .join("");
}

function errorText(result: ToolResult): string {
  if (!result.isError) return "";
  const error = result.error;
  if (error && typeof error === "object" && typeof (error as { message?: unknown }).message === "string") {
    return (error as { message: string }).message;
  }
  return "";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? "unknown error");
}

/** 子代理错误只保留清理过的一行文案:折行、去首尾空白并截断,堆栈不进入 run 投影。 */
function childErrorMessage(error: unknown): string {
  return errorMessage(error).replace(/\s+/g, " ").trim().slice(0, CHILD_ERROR_TEXT_LIMIT);
}

function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === "object") {
    const code = (error as { code?: unknown }).code;
    if (code === "ABORTED" || code === "ABORT_ERR") return true;
    const name = (error as { name?: unknown }).name;
    if (name === "AbortError") return true;
  }
  return /abort/i.test(errorMessage(error));
}
