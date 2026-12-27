import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "vitest";

import { answerApprovalInTabs, isPlainConversationTab, pickPlainConversationTab } from "../../src/client-huaanwork/logic/chatTabs.ts";
import {
  isUnstartedUserItem,
  noteSendResult,
  noteTurnEnded,
  noteWaitingCancelled,
  noteWaitingFailed,
  noteWaitingStarted,
  releaseWaitingItem,
  sendOpensTurn,
} from "../../src/client-huaanwork/logic/concurrentTurn.ts";
import {
  INITIAL_GOAL_TURN_STATE,
  reduceGoalTurn,
  type GoalTurnEvent,
  type GoalTurnState,
} from "../../src/client-huaanwork/logic/goalRound.ts";
import { applyTurnFinalToTabs, currentTurnStart, historicalTurnFinalByUserId, projectToolPanels, reduceTurnFinal, withToolPanelToggle, type TurnFinalEvent } from "../../src/client-huaanwork/logic/toolPanel.ts";
import { consumeBufferedStaleEnds, consumeStaleIdle, finishStop } from "../../src/client-huaanwork/logic/stopGate.ts";
import { appendOutcomeNotes, latestUserItemId, turnChecks } from "../../src/client-huaanwork/logic/outcomeCheck.ts";
import { interruptTurnItems } from "../../src/client-huaanwork/logic/thinkingPanel.ts";
import { clearFailuresInTabs } from "../../src/client-huaanwork/logic/hostStop.ts";
import {
  applyRunEndProjection,
  insertArtifactIntoHistory,
  insertBeforeArtifactGroup,
  insertListedArtifactsIntoHistory,
  projectAutomationResult,
  shouldApplyArtifactResponse,
  sortArtifactsForBackfill,
} from "../../src/client-huaanwork/logic/artifactProjection.ts";
import { automationResultRunFromEvent, runResultNoteText } from "../../src/client-huaanwork/logic/runTabsLogic.ts";
import { foldRunAssistantItems } from "../../src/client-huaanwork/logic/runResultAttachments.ts";
import type { TaskArtifactSummary } from "../../src/client-huaanwork/rpc-types.ts";
import {
  buildSessionSendParams,
  findPendingForToolEnd,
  hasBufferedQueueStartForSession,
  historyItemsFromRecords,
  RESULT_PRESENT_FAILURE_NOTE,
  RESULT_PRESENT_TOOL,
  takeEarlyPendingEvents,
} from "../../src/client-huaanwork/logic/sessionChannel.ts";
import { currentSnapshotRoundKey, shouldApplyTodoEvent } from "../../src/client-huaanwork/logic/todoProjection.ts";
import { selectProgressPanelModel } from "../../src/client-huaanwork/logic/progressPanel.ts";
import type { RpcEvent } from "../../src/client-huaanwork/rpc-types.ts";
import * as AppModule from "../../src/client-huaanwork/App.tsx";

/**
 * App 两条回调接线的回归门（评审:helper 单测全绿但 App 调用被删仍绿）:
 * 1. 探活观察者 → clearFailuresInTabs → setChatTabs
 * 2. answer() → answerApprovalInTabs → setChatTabs
 *
 * 这里驱动 App 实际调用的生产函数（不是复刻循环），并在末尾钉住 App.tsx 的
 * 调用点；去掉调用点、把循环写回组件或换掉实现都会变红。
 */

type TabsSetter<T> = (value: T[] | ((prev: T[]) => T[])) => void;

/** 假 setChatTabs：收集函数式更新，按顺序应用后返回最终 tabs。 */
function collectUpdates<T>(initial: T[]) {
  const updates: Array<(prev: T[]) => T[]> = [];
  const setTabs: TabsSetter<T> = (value) => {
    updates.push(typeof value === "function" ? (value as (prev: T[]) => T[]) : () => value);
  };
  return {
    setTabs,
    updates,
    value(): T[] {
      return updates.reduce((tabs, update) => update(tabs), initial);
    },
  };
}

test("the stopped phase clears every failed tab through the same setter App uses", () => {
  const initial = [
    { id: "a", label: "会话 A", sessionFailed: true },
    { id: "b", label: "会话 B", sessionFailed: false },
  ];
  const harness = collectUpdates(initial);
  clearFailuresInTabs("stopped", harness.setTabs);
  assert.equal(harness.updates.length, 1);
  assert.deepEqual(harness.value(), [
    { id: "a", label: "会话 A", sessionFailed: false },
    { id: "b", label: "会话 B", sessionFailed: false },
  ]);
});

test("phases before the stop confirmation never touch the tabs", () => {
  // socket 先关时标签被标失败,但 suspect/stoppable 仍在探活里:不能提前撤掉红条。
  for (const phase of ["ok", "suspect", "stoppable"] as const) {
    const harness = collectUpdates([{ id: "a", sessionFailed: true }]);
    clearFailuresInTabs(phase, harness.setTabs);
    assert.equal(harness.updates.length, 0, phase);
    assert.deepEqual(harness.value(), [{ id: "a", sessionFailed: true }], phase);
  }
});

test("a repeated stopped phase with no failure keeps the same array (no state churn)", () => {
  const initial = [{ id: "a", sessionFailed: false }];
  const harness = collectUpdates(initial);
  clearFailuresInTabs("stopped", harness.setTabs);
  assert.equal(harness.updates.length, 1);
  assert.equal(harness.value(), initial);
});

test("answering writes the card into the tab that holds it, not the live tab", () => {
  type Item = {
    kind: string;
    text?: string;
    card?: { approvalRequestId?: string; toolName?: string; answered?: "approve" | "reject" };
  };
  type Tab = { id: string; items: Item[] };
  const tabs: Tab[] = [
    { id: "live", items: [{ kind: "user", text: "在另一张标签提问" }] },
    {
      id: "card",
      items: [
        { kind: "ask", card: { approvalRequestId: "req-1", toolName: "plan-review" } },
        { kind: "ask", card: { approvalRequestId: "req-2", toolName: "ask_user_question" } },
      ],
    },
  ];
  const harness = collectUpdates(tabs);
  answerApprovalInTabs("req-1", "approve", harness.setTabs);

  const next = harness.value();
  assert.equal(next[0], tabs[0], "不持有卡片的标签保持同一引用");
  assert.notEqual(next[1], tabs[1]);
  assert.equal(next[1]!.items[0]!.card?.answered, "approve");
  assert.equal(next[1]!.items[1]!.card?.answered, undefined, "只标记命中的那张卡");
});

const APP_SOURCE = readFileSync(new URL("../../src/client-huaanwork/App.tsx", import.meta.url), "utf8");
/**
 * 排队归属记录的接线：本次送出的模型/知识库快照与发送前的两项选择都必须随 owner 记下，
 * 排队项没真正开始（queue-fail / 取消等待）时才回滚得到发送前的状态。
 * 字段顺序即 App.tsx 的写入顺序；对象内的单行注释不算接线变化。
 */
const QUEUE_OWNER_WIRING =
  /queueOwnersRef\.current\.set\(queueItemId, \{\s*tabId: chatId,\s*userId: userMsg\.id,\s*\.\.\.\(modelId \? \{ modelId \} : \{\}\),\s*\.\.\.\(previousModelPick \? \{ previousModelPick \} : \{\}\),\s*(?:\/\/[^\n]*\n\s*)*\.\.\.\(sendingKbIds === undefined \? \{\} : \{ kbIds: sendingKbIds \}\),\s*\.\.\.\(previousKbPick === undefined \? \{\} : \{ previousKbPick \}\),\s*\}\)/;
const PROJECTS_PANEL_SOURCE = readFileSync(new URL("../../src/client-huaanwork/ProjectsPanel.tsx", import.meta.url), "utf8");
const AUTOMATION_RUN_LINK_SOURCE = readFileSync(
  new URL("../../src/client-huaanwork/logic/automationRunLink.ts", import.meta.url),
  "utf8",
);

test("App consumes the two production helpers at their only call sites", () => {
  // 契约钉:删掉 App 里的调用(或把循环写回组件)即失败。
  assert.match(APP_SOURCE, /clearFailuresInTabs\(phase, setChatTabs\)/);
  assert.match(APP_SOURCE, /answerApprovalInTabs\(card\.approvalRequestId, decision, setChatTabs\)/);
  // 已处理标记只能由 helper 回写,App 里不得再出现内联循环。
  assert.doesNotMatch(APP_SOURCE, /markApprovalAnswered\(/);
});

test("agent notices and confirm cards follow their session instead of the live tab", () => {
  // 回合中新建任务会把 liveChatRef 移到新标签;agent 事件自带 sessionId,
  // 必须走 targetTabFor,否则旧会话的卡片/提示会落到新标签。
  // agent/changed 无会话归属,已移到自动化闸门之前,不再作为本块的结束标记。
  const start = APP_SOURCE.indexOf('if (event.event === "agent/notice")');
  const end = APP_SOURCE.indexOf('if (event.event === "skill/confirm")', start);
  assert.ok(start >= 0 && end > start, "agent notice/confirm branches are still present");
  const block = APP_SOURCE.slice(start, end);
  assert.match(block, /targetTabFor\(eventSessionId\)/);
  assert.doesNotMatch(block, /liveChatRef\.current/);
});

test("App skips plan-turn outcomes before it lists the workspace tree", () => {
  const start = APP_SOURCE.indexOf("const appendTurnOutcome = async");
  const end = APP_SOURCE.indexOf("const appendGoalStopped", start);
  assert.ok(start >= 0 && end > start, "appendTurnOutcome is defined before appendGoalStopped");
  const body = APP_SOURCE.slice(start, end);
  const checkAt = body.indexOf("if (!shouldCheckTurnOutcome(pending.items)) return;");
  const readAt = body.indexOf("const turn = await readTurn(sessionId, pending)");
  assert.ok(checkAt >= 0, "appendTurnOutcome still suppresses plan-mode turns");
  assert.ok(
    readAt > checkAt,
    "the plan-turn check must run before readTurn, which pays the depth-6 tree listing",
  );
  // readTurn 仍只在确有必核文件时才列树（执行回合行为不变）。
  const turnStart = APP_SOURCE.indexOf("const readTurn = async");
  const turnEnd = APP_SOURCE.indexOf("const appendTurnNotes", turnStart);
  assert.ok(turnStart >= 0 && turnEnd > turnStart, "readTurn is defined before appendTurnNotes");
  const turnBody = APP_SOURCE.slice(turnStart, turnEnd);
  assert.match(turnBody, /if \(checks\.requiredFiles\.length > 0 && root\) \{/);
  // 两个针都要真命中：indexOf 未命中返回 -1，单靠大小比较会变成永真断言
  // （readTurn 现在核对的是带活动用户消息的 contentItems(items)，旧的 "turnChecks(items)" 已不在源码里）。
  const checksAt = turnBody.indexOf("turnChecks(contentItems(items), turnUserId)");
  const listTreeAt = turnBody.indexOf("listTree(root, WORKSPACE_SCAN_DEPTH)");
  assert.ok(checksAt >= 0, "readTurn still computes the turn checks (rename the needle with it)");
  assert.ok(listTreeAt >= 0, "readTurn still lists the workspace tree");
  assert.ok(listTreeAt > checksAt, "the tree listing stays inside the required-files branch");
});

test("the outcome check scans the turn's own root, not whichever project is on screen", () => {
  // 项目列表进入事件闭包：回合结束核对要按标签的 projectId 找项目根。
  assert.match(APP_SOURCE, /const projectsRef = useRef<ProjectInfo\[\]>\(\[\]\);/);
  assert.match(
    APP_SOURCE,
    /workspaceRef\.current = workspace;\s*sessionsRef\.current = sessions;\s*projectsRef\.current = projects;\s*\}, \[workspace, sessions, projects\]\);/,
    "the project list is synced into the ref alongside workspace and sessions",
  );
  // 标签 ID 与它自己的 projectId 一起读出：核对不靠前台标签猜归属。
  const itemsBody = functionBody("const readTurnItems = async", "const readTurn = async");
  assert.match(itemsBody, /const tabId = outcomeTargetTab\(sessionId, chatTabsRef\.current, liveChatRef\.current\);/);
  assert.match(itemsBody, /const projectId = chatTabsRef\.current\.find\(\(tab\) => tab\.id === tabId\)\?\.projectId \?\? null;/);
  assert.match(itemsBody, /return \{ tabId, items, projectId \};/);

  const body = functionBody("const readTurn = async (", "const appendTurnNotes = (");
  assert.match(body, /const listedCwd = lookupSessionCwd\(sessionId, sessionsRef\.current, sessionCwdRef\.current\);/);
  assert.match(
    body,
    /const projectRoot = turn\.projectId === null\s*\? undefined\s*: projectsRef\.current\.find\(\(project\) => project\.id === turn\.projectId\)\?\.root;/,
    "the tab's own project root is looked up from the project list",
  );
  assert.match(
    body,
    /const root = outcomeWorkspace\(\{\s*sessionCwd: listedCwd,\s*projectRoot,\s*tabProjectId: turn\.projectId,\s*foregroundWorkspace: workspaceRef\.current,\s*foregroundProjectId: activeProjectIdRef\.current,\s*\}\);/,
    "the root decision gets the turn's ids and the foreground only as a context-checked fallback",
  );
  // 根未知时 treeKnown 为 false：文件项如实记为未核对，不报「缺少文件」。
  assert.match(body, /const treeKnown = checks\.requiredFiles\.length === 0 \|\| root\.length > 0;/);
});

type FoldableItem = {
  id: number;
  kind: "note" | "assistant" | "tool" | "attachment";
  text?: string;
  sourceText?: string;
};

test("folding a run's JSON assistant text keeps one attachment in place and leaves siblings alone", () => {
  const items: FoldableItem[] = [
    { id: 1, kind: "note", text: "自动化运行中…" },
    { id: 2, kind: "assistant", text: '{"a":1}' },
    { id: 3, kind: "tool", text: undefined },
  ];
  const folded = foldRunAssistantItems(items, (sourceText) => ({ id: 9, kind: "attachment" as const, sourceText }));
  assert.deepEqual(folded, [
    { id: 1, kind: "note", text: "自动化运行中…" },
    { id: 9, kind: "attachment", sourceText: '{"a":1}' },
    { id: 3, kind: "tool", text: undefined },
  ]);
});

test("App projects automation results at both call sites and keeps the legacy attachment factory", () => {
  // 两处调用：run-end 分支与运行日志回填。旧折叠只在 projectAutomationResult 的
  // 无 artifactOutcome 分支里执行，App 不再直接调用它（分支重构后的真实调用点）。
  assert.equal((APP_SOURCE.match(/projectAutomationResult\(/g) ?? []).length, 2);
  assert.equal((APP_SOURCE.match(/foldRunAssistantItems\(/g) ?? []).length, 0);

  // run-end：run 由事件字段直接构造（不额外拉运行列表），投影后脚注仍在末尾。
  const runEndAt = APP_SOURCE.indexOf('if (event.event === "automation/run-end")');
  assert.ok(runEndAt >= 0, "run-end branch is still present");
  const runEndEnd = APP_SOURCE.indexOf("// 全局目录变更事件没有会话归属", runEndAt);
  assert.ok(runEndEnd > runEndAt, "run-end branch still ends before the global event handlers");
  const runEndBody = APP_SOURCE.slice(runEndAt, runEndEnd);
  assert.match(runEndBody, /automationResultRunFromEvent\(event\)/);
  // run-end 先取运行封套边界，声明摘要读取只投影边界内的条目。
  assert.match(runEndBody, /const envelopeItems = readTabItems\(target\);/);
  assert.match(runEndBody, /const boundaryIds = new Set\(\(await envelopeItems\)\.map\(\(item\) => item\.id\)\);/);
  assert.match(runEndBody, /applyRunEndProjection\(\s*tab\.items,\s*boundaryIds,\s*\(prefix\) => projectAutomationResult\(prefix, run, artifact/);
  assert.doesNotMatch(runEndBody, /foldRunAssistantItems\(/);
  assert.match(runEndBody, /kind: "attachment" as const/, "legacy runs still receive one attachment");
  const runEndNoteAt = runEndBody.indexOf("text: resultLabel");
  assert.ok(runEndNoteAt > runEndBody.indexOf("projectAutomationResult("), "the result footnote follows the projection");

  // 回填：历史 RunSummary 走同一投影；同一份列表快照用于 created 事件补齐。
  const backfillAt = APP_SOURCE.indexOf("const run = findRunForSession(");
  assert.ok(backfillAt >= 0, "run backfill looks up its persisted RunSummary");
  assert.match(
    APP_SOURCE.slice(backfillAt, APP_SOURCE.indexOf("void reconcileSubagentRuns(tabId, sessionId);", backfillAt)),
    /projectAutomationResult\([\s\S]*?kind: "attachment" as const/,
  );
  assert.match(APP_SOURCE, /runResultNoteText\(run\.status\)/);
});

test("run-end projects created and failed envelopes through the event run object, never the legacy fold", () => {
  const event: Extract<RpcEvent, { event: "automation/run-end" }> = {
    event: "automation/run-end",
    automationId: "auto-a",
    runId: "r1",
    projectId: null,
    ok: true,
    status: "ok",
    sessionId: "sess-1",
    artifactOutcome: "created",
    artifactId: "artifact-1",
  };
  const run = automationResultRunFromEvent(event);
  const projectedCreated = projectAutomationResult(
    [{ id: 1, kind: "assistant", text: '{"content":"完整结果正文"}' }],
    run,
    {
      artifactId: "artifact-1",
      sessionId: "sess-1",
      title: "报告",
      format: "markdown",
      downloadName: "报告.md",
      sizeBytes: 4,
      sha256: "sha256:test",
      createdAt: "2026-11-15T10:00:00.000Z",
      anchor: { kind: "automation-run", automationId: "auto-a", runId: "r1" },
    },
  );
  assert.deepEqual(projectedCreated.map((item) => item.kind), ["artifact"]);
  const failedRun = automationResultRunFromEvent({ ...event, artifactOutcome: "failed", artifactId: undefined, artifactError: "artifact-write-failed" });
  assert.deepEqual(
    projectAutomationResult(
      [{ id: 1, kind: "assistant", text: '{"content":"完整结果正文"}' }],
      failedRun,
    ).map((item) => item.kind),
    ["artifact-error"],
  );
  // 旧运行：同一 run 对象为空，仍走旧折叠且只出一个附件。
  const legacy = automationResultRunFromEvent({ ...event, artifactOutcome: undefined, artifactId: undefined });
  assert.deepEqual(legacy, {});
  const legacyItems: Array<{ id: number; kind: string; text?: string; sourceText?: string }> = [
    { id: 1, kind: "assistant", text: '{"content":"完整结果正文"}' },
  ];
  assert.deepEqual(
    projectAutomationResult(
      legacyItems,
      legacy,
      undefined,
      (sourceText) => ({ id: 9, kind: "attachment", sourceText }),
    ).map((item) => item.kind),
    ["attachment"],
  );
});

test("new live turns stay before a trailing unlocated result group and list replay never duplicates", () => {
  const fixture = (artifactId: string, clientMessageId?: string): TaskArtifactSummary => ({
    artifactId,
    sessionId: "session-1",
    title: "报告",
    format: "markdown",
    downloadName: "报告.md",
    sizeBytes: 4,
    sha256: "sha256:test",
    createdAt: "2026-11-15T10:00:00.000Z",
    anchor: clientMessageId === undefined ? { kind: "turn" } : { kind: "turn", clientMessageId },
  });
  // 历史回填留下一个未定位分组。
  let items: AppModule.ChatItem[] = insertArtifactIntoHistory([], fixture("loose"), () => 1);
  assert.deepEqual(items.map((item) => item.kind), ["artifact-group", "artifact"]);

  // 发送新消息、接收助手正文与该回合 Artifact：全部落在组标题之前。
  items = insertBeforeArtifactGroup(items, { id: 2, kind: "user", text: "生成报告", clientMessageId: "m1" });
  items = AppModule.appendToken(items, "好的", () => 3);
  items = insertArtifactIntoHistory(items, fixture("exact", "m1"), () => 4);
  const kinds = items.map((item) => item.kind);
  const groupAt = kinds.indexOf("artifact-group");
  assert.deepEqual(kinds, ["user", "assistant", "artifact", "artifact-group", "artifact"]);
  assert.ok(items.findIndex((item) => item.kind === "user") < groupAt);
  assert.ok(items.findIndex((item) => item.kind === "assistant") < groupAt);
  assert.equal(items.findIndex((item) => item.kind === "artifact") < groupAt, true);

  // artifact.list 重放（换序）不增加分组、不重复卡。
  const replay = sortArtifactsForBackfill([fixture("exact", "m1"), fixture("loose")]).reduce(
    (current, artifact) => insertArtifactIntoHistory(current, artifact, () => 5),
    items,
  );
  assert.equal(replay.filter((item) => item.kind === "artifact-group").length, 1);
  assert.equal(replay.filter((item) => item.kind === "artifact" && item.artifactId === "exact").length, 1);
  assert.deepEqual(replay.map((item) => item.kind), kinds);
});

test("artifact preview replies are dropped unless the session and artifact epoch still match", () => {
  const body = functionBody("async function handleOpenArtifact(", "async function retryArtifact(");
  // 请求发起时捕获会话与专用 Artifact 代际；返回后只有当前选择仍匹配才写入预览。
  assert.match(body, /const request = \{ sessionId, epoch: artifactEpochRef\.current \};/);
  assert.match(body, /const current = \{ sessionId: currentTab\?\.sessionId \?\? "", epoch: artifactEpochRef\.current \};/);
  assert.match(body, /shouldApplyArtifactResponse\(current, request\)/);
  assert.match(body, /currentTab\?\.previewArtifactId !== artifactId/);
});

test("session switching advances only the dedicated artifact epoch", () => {
  // 选中会话切换推进专用 Artifact 代际；共享对账代际（子代理 snapshot）不动。
  const switchBody = functionBody(
    "const previewEpochSessionRef = useRef<string | undefined>(undefined);",
    "/** 当前标签发送时使用的模型",
  );
  assert.match(switchBody, /previewEpochSessionRef\.current === sessionId\) return;/);
  assert.match(switchBody, /artifactEpochRef\.current \+= 1;/);
  assert.doesNotMatch(switchBody, /reconcileEpochRef/);

  // (a) 旧专用代际的 Artifact 应答被丢弃；子代理对账仍只按共享对账代际判定。
  const artifactEpoch = 2;
  assert.equal(
    shouldApplyArtifactResponse(
      { sessionId: "session-a", epoch: artifactEpoch + 1 },
      { sessionId: "session-a", epoch: artifactEpoch },
    ),
    false,
  );
  const reconcileBody = functionBody("async function reconcileSubagentRuns(", "function anchorSnapshotSubagentCards(");
  assert.match(reconcileBody, /const epoch = reconcileEpochRef\.current;/);
  assert.match(reconcileBody, /epoch !== reconcileEpochRef\.current/);
  assert.doesNotMatch(reconcileBody, /artifactEpochRef/);

  // (b) 切换会话后，旧会话的迟到 Artifact 应答仍被丢弃。
  assert.equal(
    shouldApplyArtifactResponse(
      { sessionId: "session-b", epoch: artifactEpoch + 1 },
      { sessionId: "session-a", epoch: artifactEpoch },
    ),
    false,
  );
});

test("a follow-up appended while the run-end artifact read is pending survives the projection", async () => {
  // 可控 deferred：模拟 artifact.get 的真实往返，不用 sleep。
  let resolveSummary!: (value: TaskArtifactSummary) => void;
  const summaryRead = new Promise<TaskArtifactSummary>((resolve) => {
    resolveSummary = resolve;
  });
  const summary: TaskArtifactSummary = {
    artifactId: "artifact-1",
    sessionId: "sess-1",
    title: "报告",
    format: "markdown",
    downloadName: "报告.md",
    sizeBytes: 4,
    sha256: "sha256:test",
    createdAt: "2026-11-15T10:00:00.000Z",
    anchor: { kind: "automation-run", automationId: "auto-a", runId: "r1" },
  };
  const run = automationResultRunFromEvent({
    event: "automation/run-end",
    automationId: "auto-a",
    runId: "r1",
    projectId: null,
    ok: true,
    status: "ok",
    sessionId: "sess-1",
    artifactOutcome: "created",
    artifactId: "artifact-1",
  });
  const envelope = '{"title":"报告","content":"完整结果正文"}';
  let items: AppModule.ChatItem[] = [
    { id: 1, kind: "note", text: "自动化运行中…" },
    { id: 2, kind: "assistant", text: envelope },
  ];
  const projection = (async () => {
    // App 在 run-end 时读边界，读取摘要期间标签照常接收续聊。
    const boundaryIds = new Set(items.map((item) => item.id));
    const artifact = await summaryRead;
    return applyRunEndProjection(
      items,
      boundaryIds,
      (prefix) => projectAutomationResult(prefix, run, artifact),
      { id: 8, kind: "note" as const, text: runResultNoteText("ok") },
    );
  })();
  items = [
    ...items,
    { id: 3, kind: "user", text: "再补一版", clientMessageId: "m2" },
    { id: 4, kind: "assistant", text: "补充回复正文" },
  ];
  resolveSummary(summary);
  const projected = await projection;

  assert.deepEqual(projected.map((item) => item.kind), ["note", "artifact", "note", "user", "assistant"]);
  assert.match(JSON.stringify(projected), /再补一版/);
  assert.match(JSON.stringify(projected), /补充回复正文/);
  assert.doesNotMatch(JSON.stringify(projected), /完整结果正文/);
  // 同一标签不带边界投影会删掉读取期间到达的续聊回复（本次修复的缺陷）。
  const unbounded = projectAutomationResult(items, run, summary);
  assert.doesNotMatch(JSON.stringify(unbounded), /补充回复正文/);
});

test("ChatRow offers exactly the shared result attachment files through the optional handler", () => {
  // 只看 ChatRow 本体：`item.kind === "attachment"` 在 contentItems 适配器里也出现，
  // 全文件搜索证明不了渲染分支还在。
  const chatRowAt = APP_SOURCE.indexOf("function ChatRow(");
  const planCardAt = APP_SOURCE.indexOf("\nfunction PlanCard(", chatRowAt);
  assert.ok(chatRowAt >= 0 && planCardAt > chatRowAt, "ChatRow is still a top-level component before PlanCard");
  const chatRow = APP_SOURCE.slice(chatRowAt, planCardAt);
  assert.match(chatRow, /item\.kind === "attachment"/);
  assert.match(chatRow, /RESULT_ATTACHMENT_FILES\.map\(/);
  assert.match(chatRow, /onOpenAttachment\?\.\(file\)/);
  // 按钮文案来自共享清单，不在 App 里内联文件名。
  assert.doesNotMatch(APP_SOURCE, /结果\.md/);
});

test("deleting a run closes its run tabs through the shared helper", () => {
  // 契约钉:AutomationsView 的 onRunDeleted 必须落到 App 的 handler,且 handler 用
  // closeRunTabsForSession 计算关闭结果——删掉任一处接线,helper 单测仍绿但界面不关标签。
  assert.match(APP_SOURCE, /closeRunTabsForSession\(chatTabsRef\.current, sessionId, activeTab\)/);
  assert.match(APP_SOURCE, /onRunDeleted=\{handleRunDeleted\}/);
});

const AUTOMATIONS_VIEW_SOURCE = readFileSync(
  new URL("../../src/client-huaanwork/AutomationsView.tsx", import.meta.url),
  "utf8",
);

test("App wires the attachment open handler, preview branch and download of the current file", () => {
  // ChatRow 调用点:漏传 onOpenAttachment 时按钮点了没反应,而 ChatRow 单测仍绿。
  assert.match(APP_SOURCE, /onOpenAttachment=\{handleOpenAttachment\}/);

  // 预览分支:sandbox 空 + srcdoc 用完整 HTML 文档;Markdown 分支直接给原文。
  const previewAt = APP_SOURCE.indexOf('{rightTab === "preview" ? (');
  const previewEnd = APP_SOURCE.indexOf('{rightTab === "progress" ? (', previewAt);
  assert.ok(previewAt >= 0 && previewEnd > previewAt, "the preview branch is still between the right-pane tabs");
  const preview = APP_SOURCE.slice(previewAt, previewEnd);
  assert.match(preview, /sandbox=""/);
  assert.match(preview, /srcDoc=\{previewContent \?\? ""\}/);
  assert.match(preview, /previewFile === RESULT_ATTACHMENT_FILES\[0\]/);
  assert.match(preview, /\{previewContent \?\? ""\}/);
  // 「下载」只下载当前打开的这一份,不是固定某一份。
  assert.match(preview, /downloadAttachment\(previewFile, previewAttachment\.sourceText\)/);

  // 预览内容按 sourceText 记忆化,两份渲染器各用一次（预览与下载同源）。
  const memoAt = APP_SOURCE.indexOf("const previewContent = useMemo(");
  const memoEnd = APP_SOURCE.indexOf("const sessionFailed", memoAt);
  assert.ok(memoAt >= 0 && memoEnd > memoAt, "previewContent is memoized before sessionFailed");
  const memo = APP_SOURCE.slice(memoAt, memoEnd);
  // 预览页不可见时不解析/渲染：token 流每次刷新 items 都会换引用。
  assert.match(memo, /rightTab !== "preview"/);
  assert.match(memo, /previewFile === RESULT_ATTACHMENT_FILES\[0\]/);
  assert.match(memo, /renderResultMarkdown\(previewAttachment\.sourceText\)/);
  assert.match(memo, /renderResultHtml\(previewAttachment\.sourceText\)/);

  // 下载实现:文件名来自附件本身,内容与预览同源(两份渲染器各用一次)。
  const downloadAt = APP_SOURCE.indexOf("function downloadAttachment(");
  const downloadEnd = APP_SOURCE.indexOf("/** 宿主先把未回答的计划评审", downloadAt);
  assert.ok(downloadAt >= 0 && downloadEnd > downloadAt, "downloadAttachment is still defined before exitPlanMode");
  const download = APP_SOURCE.slice(downloadAt, downloadEnd);
  assert.match(download, /file === RESULT_ATTACHMENT_FILES\[0\]/);
  assert.match(download, /renderResultMarkdown\(sourceText\)/);
  assert.match(download, /renderResultHtml\(sourceText\)/);
  assert.match(download, /anchor\.download = file/);
  assert.match(download, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 0\)/);
});

test("the composer stop branch for a live run is separate from the turn stop", () => {
  const composerAt = APP_SOURCE.indexOf('className="composer-bar"');
  const composerEnd = APP_SOURCE.indexOf("</form>", composerAt);
  assert.ok(composerAt >= 0 && composerEnd > composerAt, "the composer bar is still inside the form");
  const composer = APP_SOURCE.slice(composerAt, composerEnd);
  // 用户回合停止走 stopTurn;运行对话走 runTabLive 分支的 stopRunTab,两者不得合并。
  assert.match(composer, /onClick=\{\(\) => void stopTurn\(\)\}/);
  assert.match(composer, /\) : runTabLive \? \(/);
  assert.match(composer, /onClick=\{\(\) => void stopRunTab\(\)\}/);
  assert.match(composer, /disabled=\{blocked \|\| stopRunPending\}/);

  // stopRunTab 自身只调 automation.stop(停止这一轮),不碰 session.cancel。
  const stopAt = APP_SOURCE.indexOf("async function stopRunTab()");
  const stopEnd = APP_SOURCE.indexOf("function settleStop(", stopAt);
  assert.ok(stopAt >= 0 && stopEnd > stopAt, "stopRunTab is still defined before settleStop");
  const stopBody = APP_SOURCE.slice(stopAt, stopEnd);
  assert.match(stopBody, /const automationId = activeChat\.automationId/);
  assert.match(stopBody, /const tabId = activeChat\.id/);
  assert.match(stopBody, /await stopAutomationWithReconcile\(automationId\)/);
  // 停止失败的脚注必须落到点击时的标签，不能落到等待期间切到的当前标签。
  assert.match(stopBody, /noteTab\(tabId,/);
  assert.doesNotMatch(stopBody, /session\.cancel/);
});

test("the task-row stop goes through the reconciling stop path and refreshes afterwards", () => {
  const stopAt = AUTOMATIONS_VIEW_SOURCE.indexOf("async function stop(automation: AutomationInfo)");
  const stopEnd = AUTOMATIONS_VIEW_SOURCE.indexOf("async function submitRemove()", stopAt);
  assert.ok(stopAt >= 0 && stopEnd > stopAt, "AutomationsView still owns a task-row stop handler");
  const stopBody = AUTOMATIONS_VIEW_SOURCE.slice(stopAt, stopEnd);
  assert.match(stopBody, /onStopAutomation \?\? stopAutomation/);
  const callAt = stopBody.indexOf("await requestStop(automation.id)");
  assert.ok(callAt >= 0, "the task-row stop goes through automation.stop");
  assert.match(stopBody, /await requestStop\(automation\.id\)/);
  const refreshAt = stopBody.indexOf("onChanged()");
  assert.ok(refreshAt > callAt, "the task row refreshes from the host after the await on the stop call");
});

test("the automations view refreshes projects, tasks and sessions alongside the tasks", () => {
  // 设计 §3.3.3：automation.create 会自动建项目。只刷任务列表时，新项目在侧栏
  // 要等下一次刷新（重启/开项目）才出现，用户会以为没建成。
  // 规格 §8：运行记录跳转吃 tasks 快照，删除运行/自动化/prune 后必须一起刷新。
  const at = APP_SOURCE.indexOf("<AutomationsView");
  const end = APP_SOURCE.indexOf("/>", at);
  assert.ok(at >= 0 && end > at, "the AutomationsView call site is still present");
  const site = APP_SOURCE.slice(at, end);
  assert.match(
    site,
    /onChanged=\{\(\) => \{\s*void refreshAutomations\(\);\s*void refreshProjects\(\);\s*void refreshTasks\(\);\s*void refreshSessions\(\);\s*\}\}/,
    "onChanged refreshes automations, projects, tasks and sessions",
  );
  // 运行记录跳转复用子任务选择流程（规格 §8.3），且吃 App 的常驻 tasks 快照。
  assert.match(site, /tasks=\{projectTasks\}/);
  assert.match(site, /onOpenRunTask=\{\(task\) => void selectSubtask\(task\)\}/);
});

test("automation deletion refreshes tasks and sessions so stale run tabs get reconciled", () => {
  // 规格 §9.3:删除自动化会级联清掉跨项目的运行子任务与会话日志。只刷新自动化列表时,
  // 运行标签与「任务」区会留着已失 Task 的条目(标签对账吃的是 tasks 快照,不吃 runs)。
  // 三段接线缺一即失效:删除成功 → onChanged → tasks/sessions 刷新 → 失效对账。
  const removeAt = AUTOMATIONS_VIEW_SOURCE.indexOf("async function submitRemove()");
  const removeEnd = AUTOMATIONS_VIEW_SOURCE.indexOf("return (", removeAt);
  assert.ok(removeAt >= 0 && removeEnd > removeAt, "AutomationsView still owns submitRemove");
  const removeBody = AUTOMATIONS_VIEW_SOURCE.slice(removeAt, removeEnd);
  const callAt = removeBody.indexOf("await removeAutomation(confirming.id)");
  const changedAt = removeBody.indexOf("onChanged()");
  assert.ok(callAt >= 0, "the confirm dialog still calls automation.remove");
  assert.ok(changedAt > callAt, "the view refreshes from the host only after a successful removal");

  const at = APP_SOURCE.indexOf("<AutomationsView");
  const end = APP_SOURCE.indexOf("/>", at);
  assert.ok(at >= 0 && end > at, "the AutomationsView call site is still present");
  const site = APP_SOURCE.slice(at, end);
  assert.match(site, /void refreshTasks\(\);/, "deletion refreshes the tasks snapshot, not only the automation list");
  assert.match(site, /void refreshSessions\(\);/, "deletion refreshes sessions alongside tasks");

  // 刷新必须真的落到失效标签对账:对账的依赖是 tasks 快照本身。
  assert.match(
    APP_SOURCE,
    /reconcileStaleAutomationTabs\(chatTabsRef\.current, projectTasks, activeTabRef\.current\)/,
  );
  assert.match(APP_SOURCE, /\}, \[projectTasks, tasksLoaded\]\);/);
});

test("refreshTasks discards stale responses before writing projectTasks", () => {
  // 规格 §9.1（T3）：早于 Task 落盘发出、晚于 run-task 返回的旧 task.list 会把刚建的
  // 运行标签当成失效并关掉；run-end 不刷新 tasks，误关后不能自愈。
  const fn = functionBody("async function refreshTasks", "async function createSubtask");
  assert.ok(fn.indexOf("taskRequestSeq") >= 0, "refreshTasks owns a monotonic request sequence");
  const guardAt = fn.indexOf("seq !== taskRequestSeq.current");
  const writeAt = fn.indexOf("setProjectTasks");
  assert.ok(guardAt >= 0, "the stale-response guard is present");
  assert.ok(writeAt > guardAt, "the guard runs before projectTasks is written");
});

test("run tabs are created only by automation/run-task", () => {
  // 规格 §7.2：run-start 只更新在途表，不再建标签。
  const runStart = functionBody('if (event.event === "automation/run-start")', 'if (event.event === "automation/run-task")');
  assert.match(runStart, /setRunningRuns/);
  assert.doesNotMatch(runStart, /setChatTabs/);

  const runTask = functionBody('if (event.event === "automation/run-task")', 'if (event.event === "automation/missed")');
  // 查找键依次为 tabId、taskId、sessionId；标签名取 Task.name；只有 manual 聚焦。
  assert.match(runTask, /`run-\$\{event\.runId\}`/);
  assert.match(runTask, /tab\.id === tabId/);
  assert.match(runTask, /tab\.taskId === task\.id/);
  assert.match(runTask, /tab\.sessionId === event\.sessionId/);
  assert.match(runTask, /label: task\.name/);
  assert.match(runTask, /taskId: task\.id/);
  assert.match(runTask, /automationId: event\.automationId/);
  assert.match(runTask, /if \(event\.trigger === "manual"\) setActiveTab\(targetId\)/);
  assert.match(runTask, /void refreshTasks\(\)/);
});

test("stale run-tab reconciliation is keyed by the tasks snapshot while the rebuild keeps automations/runs", () => {
  // 规格 §7.2 + 评审 R5-1：run-task 先建标签再 refreshTasks。失效对账若跟 automations/runs 一起
  // 重跑，期间任何一次 refreshAutomations（另一条运行的 run-end、stop、missed、开项目、切到
  // 自动化视图）都会拿运行前的旧快照把刚建的运行标签误关成骨架。对账必须只以 tasks 快照为依赖。
  const staleAt = APP_SOURCE.indexOf(
    "reconcileStaleAutomationTabs(chatTabsRef.current, projectTasks, activeTabRef.current)",
  );
  assert.ok(staleAt >= 0, "stale reconciliation is still wired");
  const effectStart = APP_SOURCE.lastIndexOf("useEffect(() => {", staleAt);
  assert.ok(effectStart >= 0, "reconciliation lives in an effect");
  const reconcileDepsAt = APP_SOURCE.indexOf("}, [projectTasks, tasksLoaded]);", staleAt);
  assert.ok(reconcileDepsAt > staleAt, "reconciliation is keyed only by the tasks snapshot and its loaded flag");
  const reconcile = APP_SOURCE.slice(effectStart, reconcileDepsAt);
  assert.match(reconcile, /if \(!tasksLoaded\) return;/, "no reconciliation before the first authoritative snapshot");
  assert.doesNotMatch(reconcile, /runTabsToRebuild\(/, "the rebuild does not share the reconciliation effect");
  // 关闭复用现有 closeRunTabsForSession（active 选择规则不另写一份）：合成在 logic 模块单测覆盖。
  assert.match(AUTOMATION_RUN_LINK_SOURCE, /from "\.\/chatTabs\.ts"/, "the composition lives next to the tab helpers");
  assert.match(AUTOMATION_RUN_LINK_SOURCE, /closeRunTabsForSession\(/, "closing still goes through closeRunTabsForSession");

  const rebuildAt = APP_SOURCE.indexOf("runTabsToRebuild(", reconcileDepsAt);
  assert.ok(rebuildAt > reconcileDepsAt, "the rebuild effect is separate from the reconciliation effect");
  const rebuildEffectStart = APP_SOURCE.lastIndexOf("useEffect(() => {", rebuildAt);
  const rebuildDepsAt = APP_SOURCE.indexOf("}, [automations, automationRuns, projectTasks, tasksLoaded]);", rebuildAt);
  assert.ok(rebuildEffectStart > reconcileDepsAt && rebuildDepsAt > rebuildAt, "the rebuild is keyed by automations/runs/tasks/tasksLoaded");
  const rebuild = APP_SOURCE.slice(rebuildEffectStart, rebuildDepsAt);
  assert.match(rebuild, /if \(!tasksLoaded\) return;/, "no rebuild before the first authoritative snapshot");
  assert.match(rebuild, /runTabsToRebuild\(\s*automations,\s*automationRuns,\s*projectTasks,/, "rebuild consumes the tasks snapshot");
});

test("a failed run-tab backfill closes the skeleton instead of keeping an input-capable tab", () => {
  // 规格 §7.2：回填失败关闭骨架并提示，不保留可输入的旧会话标签。
  const backfill = functionBody("const runBackfillBusyRef", "}, [activeTab, chatTabs, automationRuns]);");
  const catchAt = backfill.indexOf("} catch (error) {");
  assert.ok(catchAt >= 0, "the backfill still has a failure branch");
  const failure = backfill.slice(catchAt);
  assert.match(failure, /closeRunTabsForSession\(chatTabsRef\.current, sessionId, activeTabRef\.current\)/);
  assert.match(failure, /setActiveTab\(result\.nextActiveId\)/);
  assert.match(failure, /noteTab\(result\.nextActiveId,/, "the error is surfaced on the surviving tab");
  assert.doesNotMatch(failure, /runPlaceholder: false/);
});

test("an automation task's failed restore never falls back to a fresh chat tab", () => {
  // 规格 §7.2 末条：恢复失败只报错，不走普通任务「发送后新建子任务」的降级。
  const body = functionBody("async function selectSubtask(", "async function renameSubtask(");
  const catchAt = body.indexOf("} catch (error) {");
  assert.ok(catchAt >= 0, "selectSubtask still handles open/resume failures");
  const failure = body.slice(catchAt);
  const guardAt = failure.indexOf("if (task.automationId)");
  const fallbackAt = failure.indexOf("failedSubtaskTabs.current.set");
  assert.ok(guardAt >= 0, "the automation guard comes first");
  assert.ok(fallbackAt > guardAt, "the ordinary fallback stays after the automation guard");
  const automationBranch = failure.slice(guardAt, fallbackAt);
  assert.match(automationBranch, /noteActive\(/);
  assert.match(automationBranch, /return;/, "the automation branch returns before any fallback tab");
  assert.doesNotMatch(automationBranch, /setChatTabs|session\.new/);
  // 去重按 taskId 或 sessionId（自动化 Task 与运行标签共用同一会话）。
  assert.match(
    functionBody("async function selectSubtask(", "async function renameSubtask("),
    /tab\.taskId === task\.id \|\|\s*\(task\.sessionId !== undefined && tab\.sessionId === task\.sessionId\)/,
  );
});

test("selectSubtask stamps automation origin on tabs opened from run records", () => {
  // 规格 §8 第 8 条：删除自动化/prune 后关闭所有受影响标签。从运行记录打开的 work 标签
  // 必须带 automationId 才参与失效对账，否则残留指向已删会话的幽灵标签（评审 #1）。
  const body = functionBody("async function selectSubtask(", "async function renameSubtask(");
  const historyAt = body.indexOf("historyItemsWithArtifacts(view)");
  assert.ok(historyAt >= 0, "selectSubtask still replays history for tasks with a session");
  const createAt = body.indexOf("setChatTabs((prev) => [", historyAt);
  const createEnd = body.indexOf("void reconcileSubagentRuns(id, sessionId)", createAt);
  assert.ok(createAt > historyAt && createEnd > createAt, "the history branch still creates the tab before reconciling");
  const newTab = body.slice(createAt, createEnd);
  assert.match(
    newTab,
    /\.\.\.\(task\.automationId \? \{ automationId: task\.automationId \} : \{\}\)/,
    "the opened tab must conditionally carry task.automationId: stale reconciliation only closes tabs with automationId + taskId",
  );
});

test("automation run tabs never enter the sidebar task list", () => {
  // 2026-11-10 owner 裁定：运行对话不再在侧栏「任务」区渲染——实时进度与历史以自动化页为准
  // （任务行有停止按钮、运行记录可点开）。侧栏任务区只列游离 Work 会话。
  const at = APP_SOURCE.indexOf("<span>任务</span>");
  assert.ok(at >= 0, "the sidebar still has the task section header");
  const end = APP_SOURCE.indexOf('className="side-section workspace-section"', at);
  assert.ok(end > at, "the task section is still followed by the workspace section");
  const section = APP_SOURCE.slice(at, end);
  assert.doesNotMatch(section, /runTabs/, "automation run tabs must not be rendered in the sidebar task list");
  assert.doesNotMatch(section, /automationId/, "no automation-origin entries in the sidebar task list");
  assert.match(section, /unscopedWorkSessions\.length === 0 \?/, "the empty state keys off free work sessions only");
});

test("running-run state converges on refresh, host exit and stopped:false", () => {
  const refreshAt = APP_SOURCE.indexOf("async function refreshAutomations()");
  const refreshEnd = APP_SOURCE.indexOf("function handleRunDeleted", refreshAt);
  assert.ok(refreshAt >= 0 && refreshEnd > refreshAt, "refreshAutomations is still defined before handleRunDeleted");
  const refreshBody = APP_SOURCE.slice(refreshAt, refreshEnd);
  assert.match(refreshBody, /setRunningRuns\(\(prev\) => settleRunningRuns\(prev, listed\.runs \?\? \{\}\)\)/);

  const exitAt = APP_SOURCE.indexOf("await onSidecarExit((payload) => {");
  assert.ok(exitAt >= 0, "the sidecar exit handler is still wired");
  // 锚到下一段已知定义,不用固定字符窗口:上面的注释增长不应让断言失去意义。
  const exitEnd = APP_SOURCE.indexOf("const hydrateModels = useCallback(", exitAt);
  assert.ok(exitEnd > exitAt, "the sidecar exit handler is still followed by hydrateModels");
  const exitBody = APP_SOURCE.slice(exitAt, exitEnd);
  assert.match(exitBody, /setRunningRuns\(\(prev\) => \(prev\.size === 0 \? prev : new Map\(\)\)\)/);

  const stopAt = APP_SOURCE.indexOf("async function stopAutomationWithReconcile(");
  assert.ok(stopAt >= 0, "App owns a reconciling stop wrapper");
  const stopEnd = APP_SOURCE.indexOf("async function stopRunTab(", stopAt);
  assert.ok(stopEnd > stopAt, "stopAutomationWithReconcile is defined before stopRunTab");
  const stopBody = APP_SOURCE.slice(stopAt, stopEnd);
  assert.match(stopBody, /const runIds = \[\.\.\.runningRuns\]/);
  assert.match(stopBody, /if \(!result\.stopped\)/);
  assert.match(stopBody, /dropRunningRunIds\(prev, runIds\)/);

  const tabAt = APP_SOURCE.indexOf("async function stopRunTab()");
  const tabEnd = APP_SOURCE.indexOf("function settleStop(", tabAt);
  assert.ok(tabAt >= 0 && tabEnd > tabAt, "stopRunTab is still defined before settleStop");
  assert.match(APP_SOURCE.slice(tabAt, tabEnd), /await stopAutomationWithReconcile\(automationId\)/);

  // 任务行也必须走同一个 reconciling 入口，否则 stopped:false 仍会卡住。
  assert.match(APP_SOURCE, /onStopAutomation=\{stopAutomationWithReconcile\}/);
});

test("run deletion suppresses only the deleted run and earlier runs", () => {
  const at = APP_SOURCE.indexOf("function handleRunDeleted(");
  const end = APP_SOURCE.indexOf("Task 10：判定驱动在前端", at);
  assert.ok(at >= 0 && end > at, "handleRunDeleted is still defined before the keep-awake effect");
  const body = APP_SOURCE.slice(at, end);
  // 用被删运行自己的 startedAt 作为分界（不是任务级清空或固定值）。
  assert.match(body, /sessionsToSuppressAfterDelete\(automationRuns\[automationId\] \?\? \[\], sessionId, startedAt\)/);
  // 旧实现按任务抑制全部已加载会话，会挡住更新运行的合法重建。
  assert.doesNotMatch(body, /for \(const run of automationRuns\[automationId\]/);
});

test("live-run state is run-scoped: run-end deletes only its own runId and turns count runs", () => {
  // 旧实现按 automationId 记账:一条运行结束会摘掉任务 id,并发脚本的另一条仍在跑却不再显示停止。
  assert.match(APP_SOURCE, /next\.delete\(event\.runId\)/);
  assert.doesNotMatch(APP_SOURCE, /next\.delete\(event\.automationId\)/);
  assert.match(
    APP_SOURCE,
    /setRunningRuns\(\(prev\) => \{\s*const next = new Map\(prev\);\s*next\.set\(event\.runId, \{ automationId: event\.automationId \}\);/,
  );
  // 探活上报的是在跑轮数,不是任务数:占名额的执行中标签 + 在途运行。
  assert.match(APP_SOURCE, /bridge\.reportTurns\(runningTurnCount \+ runningRuns\.size\)/);
  assert.match(
    APP_SOURCE,
    /const runningTurnCount = useMemo\(\s*\(\) => Object\.values\(tabRuns\)\.filter\(\(state\) => state\.running\)\.length,/,
    "the turn count is derived from per-tab running state, not a process-wide boolean",
  );
  // 运行标签 live 判据按 runId(2026-11-10 起侧栏不再渲染运行条目,只剩激活标签的停止按钮)。
  assert.match(APP_SOURCE, /isRunTabLive\(activeChat\.id, runningRunIds\)/);
  assert.match(APP_SOURCE, /useMemo\(\s*\(\) => new Set\(\[\.\.\.runningRuns\.values\(\)\]\.map\(\(entry\) => entry\.automationId\)\)/);
});

test("folded attachments use the assistant mapping and deleted runs stay suppressed", () => {
  // 附件不能映射成空 note:否则思考面板在运行结束后仍展开并显示「进行中」。
  assert.match(APP_SOURCE, /item\.kind === "attachment" \? attachmentAsAssistant\(item\) : item/);
  // 删过运行后把被删会话及其更早的会话记进抑制集,并交给重建判定。
  assert.match(APP_SOURCE, /const suppressed = suppressedRunSessionIdsRef\.current/);
  assert.match(APP_SOURCE, /sessionsToSuppressAfterDelete\(/);
  assert.match(APP_SOURCE, /suppressedRunSessionIdsRef\.current,\s*\);/);
});

test("the ready reconcile runs before the sidecar event gates so every reconnect unfreezes runs", () => {
  // 契约钉:sidecar/status 不携带 sessionId,而自动化闸门对 undefined 判定为非用户会话
  // 并早退。若 ready 对账留在闸门之后,后台自动化运行期间的重连永远到不了 snapshot:
  // 卡片停在「连接中断，状态可能滞后」,计时冻结、终止禁用,直到下一次重连才恢复,
  // 手动发送也被自动化挡住,无法自救。
  const handlerAt = APP_SOURCE.indexOf("const applyEvent = (event: RpcEvent) => {");
  const handlerEnd = APP_SOURCE.indexOf("applySidecarEventRef.current = applyEvent;", handlerAt);
  assert.ok(handlerAt >= 0 && handlerEnd > handlerAt, "the sidecar event handler is still a named applyEvent closure");
  const handler = APP_SOURCE.slice(handlerAt, handlerEnd);

  const readyAt = handler.indexOf('if (event.event === "sidecar/status" && event.ready) {');
  assert.ok(readyAt >= 0, "the handler still reacts to sidecar/status ready");
  const reconcileAt = handler.indexOf("reconcileBoundSubagentRuns()", readyAt);
  assert.ok(reconcileAt > readyAt, "sidecar/status ready still reconciles every bound tab");
  assert.equal(
    (handler.match(/reconcileBoundSubagentRuns\(\)/g) ?? []).length,
    1,
    "exactly one ready reconcile call site (a second copy left after the gates would resurrect the freeze)",
  );

  const gateAt = handler.indexOf(
    "if (automationActiveRef.current && !isUserSessionId(eventSessionId) && !boundTab) return;",
  );
  assert.ok(gateAt >= 0, "the automation route gate is still present");
  assert.ok(
    reconcileAt < gateAt,
    "reconcileBoundSubagentRuns() must run before the automation gate: sidecar/status has no sessionId, "
      + "so the gate returns early while a background automation runs and the post-reconnect reconcile is "
      + "unreachable — cards keep 连接中断，状态可能滞后, timers stay frozen and 终止 stays disabled "
      + "until the next reconnect (a manual send cannot clear it either)",
  );
});

test("a ready reconcile backfills a listed artifact exactly once and a replay does not duplicate it", () => {
  const artifact: TaskArtifactSummary = {
    artifactId: "lost-artifact",
    sessionId: "session-1",
    title: "报告",
    format: "markdown",
    downloadName: "报告.md",
    sizeBytes: 4,
    sha256: "sha256:test",
    createdAt: "2026-11-15T10:00:00.000Z",
    anchor: { kind: "turn", clientMessageId: "m1" },
  };
  // 断线期间丢失 artifact/created：标签里只有用户消息与助手正文。
  let items: AppModule.ChatItem[] = [
    { id: 1, kind: "user", text: "生成报告", clientMessageId: "m1" },
    { id: 2, kind: "assistant", text: "已完成" },
  ];
  // ready 对账走 App 同一条批量回填路径：未见的列表项插入恰好一张卡。
  items = insertListedArtifactsIntoHistory(items, [artifact], () => 3);
  assert.equal(items.filter((item) => item.kind === "artifact" && item.artifactId === "lost-artifact").length, 1);
  assert.deepEqual(items.map((item) => item.kind), ["user", "assistant", "artifact"]);
  // 第二次 ready 重放同一份 artifact.list：不新增卡、不产生未定位分组。
  const replay = insertListedArtifactsIntoHistory(items, [artifact], () => 4);
  assert.equal(replay.filter((item) => item.kind === "artifact" && item.artifactId === "lost-artifact").length, 1);
  assert.equal(replay.filter((item) => item.kind === "artifact-group").length, 0);
});

test("the sidecar/status ready branch reconciles artifacts for bound ordinary sessions", () => {
  const handlerAt = APP_SOURCE.indexOf("const applyEvent = (event: RpcEvent) => {");
  const handlerEnd = APP_SOURCE.indexOf("applySidecarEventRef.current = applyEvent;", handlerAt);
  assert.ok(handlerAt >= 0 && handlerEnd > handlerAt, "the sidecar event handler is still a named applyEvent closure");
  const handler = APP_SOURCE.slice(handlerAt, handlerEnd);

  const reconcileAt = handler.indexOf("reconcileBoundSubagentRuns()");
  const artifactsAt = handler.indexOf("reconcileBoundArtifacts()", reconcileAt);
  assert.ok(reconcileAt >= 0 && artifactsAt > reconcileAt, "ready still reconciles artifacts after subagent runs");
  const gateAt = handler.indexOf(
    "if (automationActiveRef.current && !isUserSessionId(eventSessionId) && !boundTab) return;",
  );
  assert.ok(artifactsAt < gateAt, "artifact reconciliation must stay before the automation gate: ready has no sessionId");

  const body = functionBody("function reconcileBoundArtifacts(): void {", "/** WS ready 后对每个绑定了会话的标签各对账一次");
  // 普通会话才补拉；自动化运行标签由 run-end 既有回填负责。
  assert.match(body, /if \(!sessionId \|\| tab\.automationId \|\| seen\.has\(sessionId\)\) continue;/);
  assert.match(body, /const epoch = reconcileEpochRef\.current;/);
  assert.match(body, /epoch !== reconcileEpochRef\.current/);
  assert.match(body, /listSessionArtifacts\(sessionId\)/);
  assert.match(body, /insertListedArtifactsIntoHistory\(candidate\.items, artifacts, allocId\)/);
  assert.match(body, /candidate\.id !== tabId \|\| candidate\.sessionId !== sessionId/);
  // 一次 ready 只按会话各拉一次，不引入轮询。
  assert.doesNotMatch(body, /setInterval|setTimeout/);
});

test("session deletion surfaces an incomplete artifact cleanup instead of silently succeeding", () => {
  const body = functionBody("async function removeSession(", "const blocked = sidecarDead;");
  assert.match(body, /rpcCall<\{ removed: true; artifactCleanup\?: ArtifactCleanupReport \}>\("session\.remove"/);
  assert.match(body, /setDeleteError\(artifactCleanupNotice\(removed\.artifactCleanup\)\)/);
  // 确认框已关闭时，同一条提示必须留在主区横幅里可见。
  assert.match(APP_SOURCE, /\{deleteError && !confirmDelete \? <div className="banner warn"/);
});

test("project deletion surfaces an incomplete artifact cleanup through the panel error line", () => {
  assert.match(
    PROJECTS_PANEL_SOURCE,
    /const removed = await removeProject\(confirming\.project\.id\)/,
  );
  assert.match(
    PROJECTS_PANEL_SOURCE,
    /setError\(artifactCleanupNotice\(removed\.artifactCleanup\)\)/,
  );
});

test("subtask deletion forwards and surfaces an incomplete artifact cleanup notice", () => {
  const removeBody = functionBody("async function removeSubtask(", "async function refreshSessions(");
  assert.match(removeBody, /const removed = await removeTask\(task\.id\);/);
  assert.match(removeBody, /return removed;/);
  const submitStart = PROJECTS_PANEL_SOURCE.indexOf("async function submitRemoveSubtask()");
  const submitEnd = PROJECTS_PANEL_SOURCE.indexOf("return (", submitStart);
  assert.ok(submitStart >= 0 && submitEnd > submitStart);
  const submitBody = PROJECTS_PANEL_SOURCE.slice(submitStart, submitEnd);
  assert.match(submitBody, /const removed = await onRemoveSubtask\(confirmingTask\);/);
  assert.match(submitBody, /setError\(artifactCleanupNotice\(removed\?\.artifactCleanup\)\);/);
});

test("global catalog refreshes run before the automation gate so background runs cannot swallow them", () => {
  // 契约钉:skill/changed 与 agent/changed 不携带 sessionId,自动化闸门对 undefined
  // 判定为非用户会话并早退。若目录刷新留在闸门之后,后台自动化运行期间创建技能/智能体
  // 的全局变更信号被吞:挂载中的技能页收不到 refreshSignal,/ 与 @ 补全目录滞后。
  // 与 sidecar/status 同款顺序契约;会话归属的卡片/提示分支仍须留在闸门之后。
  const handlerAt = APP_SOURCE.indexOf("const applyEvent = (event: RpcEvent) => {");
  const handlerEnd = APP_SOURCE.indexOf("applySidecarEventRef.current = applyEvent;", handlerAt);
  assert.ok(handlerAt >= 0 && handlerEnd > handlerAt, "the sidecar event handler is still a named applyEvent closure");
  const handler = APP_SOURCE.slice(handlerAt, handlerEnd);

  const gateAt = handler.indexOf(
    "if (automationActiveRef.current && !isUserSessionId(eventSessionId) && !boundTab) return;",
  );
  assert.ok(gateAt >= 0, "the automation route gate is still present");
  const skillChangedAt = handler.indexOf('if (event.event === "skill/changed")');
  const agentChangedAt = handler.indexOf('if (event.event === "agent/changed")');
  assert.ok(skillChangedAt >= 0 && agentChangedAt >= 0, "both catalog refresh branches are still present");
  assert.ok(
    skillChangedAt < gateAt,
    "skill/changed must refresh before the automation gate: it has no sessionId, so the gate "
      + "returns early while a background automation runs and a mounted SkillsView never sees "
      + "the new skill until remount",
  );
  assert.ok(
    agentChangedAt < gateAt,
    "agent/changed must refresh before the automation gate for the same no-sessionId reason",
  );
  const skillConfirmAt = handler.indexOf('if (event.event === "skill/confirm")');
  const agentNoticeAt = handler.indexOf('if (event.event === "agent/notice")');
  assert.ok(skillConfirmAt > gateAt, "session-routed skill cards stay behind the automation gate");
  assert.ok(agentNoticeAt > gateAt, "session-routed agent notices stay behind the automation gate");
});

test("the sidecar/status ready branch clears the dead latch a disconnect set", () => {
  // 产品钉:onSidecarExit 置位 sidecarDead,而 ready 是唯一能撤销它的地方。
  // 去掉这一行,一次瞬时断连 (C-07 真机:宿主换代期间 WS 断开) 之后即使已重连,
  // 发送、停止与自动化也永久禁用,只能重启应用。
  assert.match(APP_SOURCE, /setSidecarDead\(true\)/, "the exit handler still latches the dead state");

  const readyAt = APP_SOURCE.indexOf('if (event.event === "sidecar/status" && event.ready) {');
  assert.ok(readyAt >= 0, "the handler still reacts to sidecar/status ready");
  const readyEnd = APP_SOURCE.indexOf('if (event.event === "session/end"', readyAt);
  assert.ok(readyEnd > readyAt, "the ready branch still ends before the session/end handling");
  const readyBody = APP_SOURCE.slice(readyAt, readyEnd);
  assert.match(readyBody, /setSidecarDead\(false\);/, "ready must clear the dead latch inside the ready branch");

  // 撤销必须发生在 ready 分支内,不能在 ready 之外顺手清:否则任何未就绪的通知都会解锁界面。
  assert.equal(
    (APP_SOURCE.match(/setSidecarDead\(false\)/g) ?? []).length,
    1,
    "exactly one clear site, inside the ready branch",
  );
});

/**
 * 多标签运行卡回归门(E-05 真机 Important):切回/重开一个已有会话时若用历史回放覆盖标签,
 * 客户端专属的 subagent-run 卡片会全部消失——真机实测「标签 A 有 5 张卡,点一次侧栏归零」。
 * 历史回放只有消息条目,运行卡只能由宿主快照(subagent.list)补回。
 */
test("resuming an existing session tab activates it without replaying history over live run cards", () => {
  const resumeAt = APP_SOURCE.indexOf("async function resumeFromView(");
  assert.ok(resumeAt >= 0, "resumeFromView is still defined");
  const resumeEnd = APP_SOURCE.indexOf("async function resumeHistorySession(", resumeAt);
  assert.ok(resumeEnd > resumeAt, "resumeFromView is still followed by resumeHistorySession");
  const body = APP_SOURCE.slice(resumeAt, resumeEnd);

  const existingAt = body.indexOf("if (existing) {");
  assert.ok(existingAt >= 0, "resumeFromView still branches on an existing tab matched by sessionId");
  const elseAt = body.indexOf("} else {", existingAt);
  assert.ok(elseAt > existingAt, "the existing-tab branch is still followed by the new-tab branch");
  const existingBranch = body.slice(existingAt, elseAt);
  const newBranch = body.slice(elseAt);

  assert.match(existingBranch, /setActiveTab\(existing\.id\)/, "an existing tab is still activated");
  assert.doesNotMatch(
    existingBranch,
    /historyItemsWithArtifacts|historyToChatItems/,
    "the existing-tab branch must not replay history: history items carry no subagent-run cards, "
      + "so overwriting the live tab with them drops every run card in every open tab "
      + "(E-05 live: 5 cards on tab A became 0 after one sidebar click)",
  );
  assert.doesNotMatch(
    existingBranch,
    /\bitems\b/,
    "the existing-tab branch must not replace the tab's items: the live tab state (including "
      + "client-only subagent-run cards) is authoritative, and a history replay empties it "
      + "(E-05 live: 5 cards on tab A became 0 after one sidebar click)",
  );

  // 历史回放只留给新建标签的分支,且新建后必须补拉宿主快照把运行卡补回来。
  assert.equal(
    (body.match(/historyItemsWithArtifacts\(/g) ?? []).length,
    1,
    "history is replayed exactly once, inside the new-tab branch only (artifacts are backfilled by the same helper)",
  );
  assert.match(newBranch, /\bitems,/, "the new-tab branch still seeds items from history");
  assert.match(
    newBranch,
    /void reconcileSubagentRuns\(id, sessionId\)/,
    "the new-tab branch must reconcile with the tab id + sessionId: a tab first opened after an app "
      + "restart otherwise shows history messages with zero subagent-run cards",
  );
});

test("reopening the default workspace session after restart hydrates an empty pre-bound work-1 tab instead of leaving it blank", () => {
  // 复现真机整应用重启缺口：启动期 bindDefaultTabSessions 会把空的欢迎标签 work-1 预绑定到
  // 默认工作区稳定会话 ID；若 resumeFromView 不区分空预绑定标签，重开该会话会直接跳过
  // historyItemsWithArtifacts 而停在空白欢迎页；同样地，WS ready 对账也必须跳过空标签，
  // 避免在用户尚未打开历史前把旧 Artifact 倾倒进空白欢迎页。
  const resumeBody = functionBody("async function resumeFromView(", "async function resumeHistorySession(");
  assert.match(
    resumeBody,
    /const existing = chatTabs\.find\(\(tab\) => tab\.sessionId === sessionId && tab\.items\.length > 0\)/,
    "only a populated tab should bypass history replay as authoritative live state",
  );
  assert.match(
    resumeBody,
    /const emptyBound = chatTabs\.find\(\(tab\) => tab\.sessionId === sessionId && tab\.items\.length === 0\)/,
    "an empty pre-bound tab must be hydrated in place with history and artifacts",
  );
  const reconcileBody = functionBody(
    "function reconcileBoundArtifacts(): void {",
    "/** WS ready 后对每个绑定了会话的标签各对账一次",
  );
  assert.match(
    reconcileBody,
    /if \(tab\.items\.length === 0\) continue;/,
    "reconnect artifact reconciliation must skip empty pre-bound tabs",
  );
  assert.match(
    reconcileBody,
    /candidate\.items\.length === 0/,
    "reconnect artifact reconciliation must re-check items.length inside setChatTabs",
  );
});

test("history-load paths reconcile the host snapshot so run cards survive a fresh open", () => {
  // selectSubtask 的「有会话」历史分支:回放只产生消息条目,必须按 id + sessionId 对账。
  const selectAt = APP_SOURCE.indexOf("async function selectSubtask(");
  assert.ok(selectAt >= 0, "selectSubtask is still defined");
  const selectEnd = APP_SOURCE.indexOf("async function renameSubtask(", selectAt);
  assert.ok(selectEnd > selectAt, "selectSubtask is still followed by renameSubtask");
  const selectBody = APP_SOURCE.slice(selectAt, selectEnd);

  const historyAt = selectBody.indexOf("historyItemsWithArtifacts(view)");
  assert.ok(historyAt >= 0, "selectSubtask's history branch still replays the session history");
  const openAt = selectBody.indexOf('rpcCall<{ records?: SessionDetailRecord[] }>("session.open"');
  const resumeAt = selectBody.indexOf('rpcCall("session.resume"');
  assert.ok(openAt >= 0 && resumeAt > openAt, "selectSubtask reads history before resume: resume repairs an open tail on disk");
  const createAt = selectBody.indexOf("setChatTabs((prev) => [", historyAt);
  assert.ok(createAt > historyAt, "selectSubtask still creates the tab from the replayed history");
  const selectReconcileAt = selectBody.indexOf("void reconcileSubagentRuns(id, sessionId)", createAt);
  assert.ok(
    selectReconcileAt > createAt,
    "selectSubtask's history branch must reconcile with the tab id + sessionId right after creating the tab: "
      + "without it a subtask first opened after an app restart shows zero subagent-run cards "
      + "even though the host still holds the runs",
  );

  // 重启重建的运行对话骨架回填历史后同样对账(用实际的 tabId 变量,不是当前激活标签)。
  const backfillAt = APP_SOURCE.indexOf("const runBackfillBusyRef = useRef<Set<string>>(new Set());");
  assert.ok(backfillAt >= 0, "the automation run-tab backfill effect is still present");
  const backfillEnd = APP_SOURCE.indexOf("}, [activeTab, chatTabs, automationRuns]);", backfillAt);
  assert.ok(backfillEnd > backfillAt, "the backfill effect still ends with its dependency list");
  const backfillBody = APP_SOURCE.slice(backfillAt, backfillEnd);
  const backfillWriteAt = backfillBody.indexOf("runPlaceholder: false");
  assert.ok(backfillWriteAt >= 0, "the backfill still replaces the placeholder items");
  const backfillReconcileAt = backfillBody.indexOf("void reconcileSubagentRuns(tabId, sessionId)", backfillWriteAt);
  assert.ok(
    backfillReconcileAt > backfillWriteAt,
    "the run-tab backfill must reconcile with its own tabId + sessionId after rebuilding the items: "
      + "otherwise a run tab restored after restart loses its subagent-run cards",
  );
});

test("reopening a session reconciles expert-team runs so team cards return from the in-memory run list", () => {
  // 聚合卡只存在于客户端对话条目里:关闭标签后重开只回放消息条目,必须按会话补拉
  // expertTeam.runList,否则仍有效的团队运行会永久丢失主流卡片。
  const selectBody = functionBody("async function selectSubtask(", "async function renameSubtask(");
  assert.match(
    selectBody,
    /void reconcileExpertTeamRuns\(id, sessionId\)/,
    "selectSubtask's history branch must also reconcile expert-team runs: a completed team's "
      + "aggregate card otherwise disappears for good when the subtask is reopened",
  );

  const backfillBody = functionBody("const runBackfillBusyRef", "}, [activeTab, chatTabs, automationRuns]);");
  assert.match(
    backfillBody,
    /void reconcileExpertTeamRuns\(tabId, sessionId\)/,
    "the run-tab backfill must reconcile expert-team runs with its own tabId + sessionId",
  );

  const resumeBody = functionBody("async function resumeFromView(", "async function resumeHistorySession(");
  assert.match(
    resumeBody,
    /void reconcileExpertTeamRuns\(id, sessionId\)/,
    "opening a session from history must reconcile expert-team runs after the history replay",
  );

  const sendBody = functionBody("async function send(", "async function stopTurn(");
  assert.match(
    sendBody,
    /void reconcileExpertTeamRuns\(chatId, sent\.sessionId\)/,
    "the post-send reconciliation must also pull the host's expert-team run list",
  );

  // 对账本身:权威清单来自 expertTeam.runList,快照经 Task 13 reducer 合并,
  // 再按该会话的运行补卡(重复 teamRunId 由 insertExpertTeamRunCard 容忍)。
  const reconcileBody = functionBody(
    "async function reconcileExpertTeamRuns(",
    "function anchorSnapshotExpertTeamCards(",
  );
  assert.match(reconcileBody, /rpcCall<ExpertTeamRunSnapshot>\("expertTeam\.runList", \{ sessionId \}\)/);
  assert.match(reconcileBody, /type: "snapshot"/);
  assert.match(
    reconcileBody,
    /evictedTerminalRunIdsFromSnapshot\(previous, snapshotAction\)/,
    "same-generation reconnect snapshots must remove terminal cards authoritatively evicted by the host",
  );
  assert.match(reconcileBody, /clearExpertTeamRunUiState\(evictedSet, evictedRuns\)/);
  assert.match(reconcileBody, /anchorSnapshotExpertTeamCards\(chatId, sessionId, snapshot\.runs\)/);
  const removeBody = functionBody("const applyExpertTeamRemove = (", "const applyEvent = (");
  assert.match(
    removeBody,
    /const accepted = shouldRemoveExpertTeamRunCard\(previous, action\);[\s\S]*if \(!accepted\) return;[\s\S]*removeExpertTeamCards\(/,
    "applyExpertTeamRemove must not delete a card when the remove frame is rejected by the reducer",
  );
  assert.match(removeBody, /clearExpertTeamRunUiState\(/);
  const anchorBody = functionBody("function anchorSnapshotExpertTeamCards(", "function reconcileBoundArtifacts(");
  assert.match(anchorBody, /if \(run\.parentSessionId !== sessionId\) continue;/);
  assert.match(anchorBody, /insertExpertTeamRunCard\(nextItems/);
  assert.match(anchorBody, /allowSnapshotFallback: true/);
});

test("expert-team confirmation refuses to send cancel RPCs into a disconnected host", () => {
  // 断连后确认只收起本地确认态:卡片已显示断连提示,任何 rpcCall 都不得发出。
  const body = functionBody("async function confirmCancelExpertTeam(", "/** 新建项目流程");
  const guardAt = body.indexOf('expertTeamRunsRef.current.connection !== "open"');
  assert.ok(guardAt >= 0, "the confirmation still checks the live connection before sending");
  const teamRpcAt = body.indexOf('rpcCall<ExpertTeamCancelResult>("expertTeam.cancel"');
  const memberRpcAt = body.indexOf('rpcCall<SubagentCancelResult>("subagent.cancel"');
  assert.ok(teamRpcAt > guardAt, "the guard must run before the team cancel RPC");
  assert.ok(memberRpcAt > guardAt, "the guard must run before the member cancel RPC");
});

test("expert-team confirms are cleared on terminal runs and on tab/view or right-panel changes", () => {
  // 运行帧/成员结果已终态时同步收起确认态，避免对已完成对象发出破坏性取消。
  const applyRunBody = functionBody("const applyExpertTeamRun = (", "const applyExpertTeamRemove = (");
  assert.match(applyRunBody, /setExpertTeamConfirming\(\(prev\) => \{/);
  assert.match(applyRunBody, /isExpertTeamTerminal\(run\)/);
  assert.match(
    applyRunBody,
    /targeted\.status === "completed" \|\| targeted\.status === "failed" \|\| targeted\.status === "stopped"/,
    "a member result reaching a terminal status must clear its pending confirm",
  );
  // 与子代理确认同款清理：切 tab/离开主视图清全部，右栏收起只清右栏发起的确认。
  assert.match(
    APP_SOURCE,
    /setExpertTeamConfirming\(\(prev\) => \(prev === null \? prev : null\)\);\s*\}, \[activeTab, view\]\);/,
    "leaving the tab or main view must drop the expert-team confirm target",
  );
  assert.match(
    APP_SOURCE,
    /setExpertTeamConfirming\(\(prev\) => \(prev\?\.surface === "progress" \? null : prev\)\);\s*\}, \[rightTab, rightCollapsed\]\);/,
    "collapsing or switching the right panel must drop only its own confirm target",
  );
});

test("App turn final wiring consumes actual goal actions and sidecarDead only", () => {
  let state: GoalTurnState = INITIAL_GOAL_TURN_STATE;
  let final = false;
  const observed: boolean[] = [];
  const events: GoalTurnEvent[] = [
    { kind: "turn-started", sessionId: "s" },
    { kind: "goal-state", phase: "active", sessionId: "s" },
    { kind: "session-end", sessionId: "s", ok: true },
    { kind: "goal-state", phase: "complete", sessionId: "s" },
  ];
  for (const event of events) {
    const result = reduceGoalTurn(state, event);
    state = result.state;
    const input: TurnFinalEvent = event.kind === "session-end"
      ? { kind: "session-end", ok: event.ok, cancelled: event.cancelled === true }
      : { kind: "goal-action", action: result.action };
    final = reduceTurnFinal(final, input, state.phases[event.sessionId ?? ""]);
    observed.push(final);
  }
  assert.deepEqual(observed, [false, false, false, true], "only the real complete outcome settles endFirst");

  assert.match(
    APP_SOURCE,
    /const phase = goalTurnRef\.current\.phases\[sessionId \?\? ""\];/,
    "the goal phase must be sampled before the deferred state updater runs",
  );
  // 终态按该标签自己的活动用户消息结算（排队中/已抛错的消息不参与）。
  const finalBody = functionBody("function applyFinalForTab(", "useEffect(() => {");
  const phaseAt = finalBody.indexOf('const phase = goalTurnRef.current.phases[sessionId ?? ""];');
  const activeAt = finalBody.indexOf("const activeUserId = tabTurnOf(tabId).activeUserId");
  const finalCallAt = finalBody.indexOf(
    "setChatTabs((prev) => applyTurnFinalToTabs(prev, tabId, event, phase, activeUserId));",
  );
  assert.ok(phaseAt >= 0, "applyFinalForTab samples the goal phase synchronously");
  assert.ok(activeAt > phaseAt, "the active user message is read after the phase");
  assert.ok(finalCallAt > activeAt, "the deferred updater receives the recorded active user message id");
  assert.equal((APP_SOURCE.match(/applyFinalForTab\(targetTabFor\(/g) ?? []).length, 3);
  assert.match(APP_SOURCE, /setItems\(\(prev\) => applyToolEnd\(prev, event\), event\.sessionId\)/);
  assert.match(APP_SOURCE, /applyFinalForTab\(tabId, ticket\.sessionId, \{ kind: "session-end", ok: false, cancelled: true \}\)/);
  assert.match(APP_SOURCE, /applyFinalForTab\(target, event\.sessionId, \{/);
  assert.match(APP_SOURCE, /kind: "run-end",/);
  assert.match(APP_SOURCE, /kind: "goal-action", action/);
  assert.match(APP_SOURCE, /kind: "session-end", ok: event\.ok, cancelled: event\.cancelled === true \|\| userStopped/);
  assert.match(APP_SOURCE, /runningToolName\(items, sidecarDead\)/);
  assert.match(APP_SOURCE, /toolsUnconfirmed\(items, sidecarDead\)/);
  assert.match(APP_SOURCE, /\.\.\.\(item\.interrupted === true \? \{ interrupted: true \} : \{\}\)/);
  assert.match(
    APP_SOURCE,
    /parentTurnLine\(\{\s*hasActiveChild,\s*toolsUnconfirmed: unconfirmedTools,\s*current: turnStatus\(/,
    "the parent line must receive the unconfirmed flag so an active child cannot hide it",
  );
  assert.match(APP_SOURCE, /const activeTabRunning = tabRuns\[activeChat\.id\]\?\.running === true;/);
  assert.match(
    APP_SOURCE,
    /hasActiveChild \|\| unconfirmedTools \|\| activeTabRunning/,
    "the parent turn line follows the visible tab's own running state",
  );
  assert.doesNotMatch(APP_SOURCE, /runningToolName\(items, hostPhase\)/);

  const exitAt = APP_SOURCE.indexOf("await onSidecarExit((payload) => {");
  const exitEnd = APP_SOURCE.indexOf("hostExitNotice(hostStoppedByUserRef.current)", exitAt);
  assert.ok(exitAt >= 0 && exitEnd > exitAt);
  const exitBody = APP_SOURCE.slice(exitAt, exitEnd);
  assert.match(exitBody, /setSidecarDead\(true\)/);
  assert.doesNotMatch(exitBody, /applyTurnFinal|applyFinalForTab|turnFinalByUserId/);
});

test("all three history consumers seed final turns and read-only history is not projected", () => {
  assert.equal((APP_SOURCE.match(/historicalTurnFinalByUserId\(items\)/g) ?? []).length, 3);
  assert.equal((APP_SOURCE.match(/turnFinalWithoutUser: true/g) ?? []).length, 3);
  const history = readFileSync(new URL("../../src/client-huaanwork/HistoryDetailPane.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(history, /ToolPanel|projectToolPanels/);
});

test("the history pane keeps the continue action on an error view", () => {
  const history = readFileSync(new URL("../../src/client-huaanwork/HistoryDetailPane.tsx", import.meta.url), "utf8");
  assert.match(history, /\{canResume \? \(/);
  assert.doesNotMatch(history, /canResume && !view\.error/);
});

test("resumeHistorySession retries opening an empty error view", () => {
  const start = APP_SOURCE.indexOf("async function resumeHistorySession(");
  const end = APP_SOURCE.indexOf("async function removeSession(", start);
  assert.ok(start >= 0 && end > start, "resumeHistorySession is still followed by removeSession");
  const body = APP_SOURCE.slice(start, end);
  assert.match(body, /view\.records\.length === 0/);
  assert.match(body, /openFreeSession\(view\.sessionId\)/);
  assert.match(body, /resumeFromView\(\{ \.\.\.view, error: undefined \}\)/);
});

test("App projects only the final chat rows and persists panel toggle on the anchor item", () => {
  assert.match(APP_SOURCE, /const toolRows = useMemo\(\(\) => projectToolPanels\(items, \{/);
  assert.match(APP_SOURCE, /contentItems: contentView/);
  assert.match(APP_SOURCE, /turnFinalByUserId: activeChat\.turnFinalByUserId/);
  assert.match(APP_SOURCE, /turnFinalWithoutUser: activeChat\.turnFinalWithoutUser/);
  assert.match(APP_SOURCE, /connectionLost: sidecarDead/);
  assert.match(APP_SOURCE, /withToolPanelToggle\(tab\.items, anchorId, next\)/);
  assert.match(APP_SOURCE, /mainRows = useMemo\(\(\) => groupProcessRows\(toolRows, \{/);
  assert.match(APP_SOURCE, /withProcessGroupToggle\(tab\.items, groupAnchorId, next\)/);
  assert.match(APP_SOURCE, /mainRows\.map\(\(row\) =>/);
  assert.doesNotMatch(APP_SOURCE, /items\.map\(\(item, index\) => \(\s*<ChatRow/);
  assert.match(APP_SOURCE, /turnChecks\(contentItems\(items\), turnUserId\)/);
  assert.match(APP_SOURCE, /insertBeforeToolRow\(prev, ask, event\.callId\)/);
});

/** 按函数名切片：锚到下一段已知定义，避免固定字符窗口随注释增长失去意义。 */
function functionBody(startNeedle: string, endNeedle: string): string {
  const start = APP_SOURCE.indexOf(startNeedle);
  const end = APP_SOURCE.indexOf(endNeedle, start);
  assert.ok(start >= 0, `${startNeedle} is still defined`);
  assert.ok(end > start, `${startNeedle} is still followed by ${endNeedle}`);
  return APP_SOURCE.slice(start, end);
}

test("background automations no longer lock project navigation", () => {
  // 拆除自动化全局锁：点项目、点子任务、新建项目都不再早退。
  assert.doesNotMatch(functionBody("async function selectSubtask(", "async function renameSubtask("), /automationActiveRef/);
  assert.doesNotMatch(functionBody("async function createProjectFlow(", "async function confirmCreateProject("), /automationActiveRef/);
  assert.doesNotMatch(functionBody("async function openProjectById(", "async function rebindTabSession("), /automationActiveRef/);
  // 项目列表与「新建项目」只按 sidecar 存活/选择在飞禁用，自动化在跑不再禁用。
  assert.doesNotMatch(APP_SOURCE, /disabled=\{runningAutomationIds\.size > 0 \|\| sidecarDead\}/);
  assert.doesNotMatch(APP_SOURCE, /disabled=\{runningAutomationIds\.size > 0 \|\| sidecarDead \|\| selectBusy\}/);
  assert.match(APP_SOURCE, /disabled=\{sidecarDead \|\| selectBusy\}/);
});

test("send carries the tab id and selected model and mints under the tab's own root", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  // 后台任务不再挡住发送；发送前的整段工作区对齐只为铸造会话，已由 session.new 的 cwd 取代。
  assert.doesNotMatch(body, /automationActiveRef/);
  assert.doesNotMatch(body, /ensureNeutralWorkspace\(\)/);
  assert.doesNotMatch(body, /alignWorkspaceOnly\(/);
  // 在途发送按标签 id 挡重入：只挡同一标签，不挡另一个标签。
  assert.match(body, /if \(sendingRef\.current\.has\(chatId\)\) return;/);
  assert.match(body, /sendingRef\.current\.add\(chatId\)/);
  assert.match(body, /sendingRef\.current\.delete\(chatId\)/);
  // cwd 只属于这条新会话：标签已有项目用项目根，未绑定用中立根。
  assert.match(body, /const cwd = await sessionCwdForTab\(sendingTab\);/);
  assert.match(body, /"session\.new", \{\s*fresh: chatId !== "work-1",\s*\.\.\.\(cwd \? \{ cwd \} : \{\}\),/);
  // 发送参数经 buildSessionSendParams 构造：带当前标签 id、所选 modelId、本次 UUID
  // 回合锚，以及本次 skill 或 at（@ 的 at.clientMessageId 兼容值由 builder 生成）。
  assert.match(body, /tabId: chatId,/);
  assert.match(body, /const modelId = resolveSendModelId\(modelPickByTab, chatId, sendingTask\?\.modelId, activeModelId\);/);
  assert.match(body, /\.\.\.\(modelId \? \{ modelId \} : \{\}\),/);
  assert.match(body, /const clientMessageId = crypto\.randomUUID\(\);/);
  assert.match(body, /await rpcCall<SessionSendResult>\("session\.send", buildSessionSendParams\(\{/);
  assert.match(body, /clientMessageId,/);
  assert.match(body, /userItemId: userMsg\.id,/);
  assert.match(body, /\.\.\.\(invokedAt \? \{ invokedAt \} : \{\}\),/);
  assert.match(body, /\.\.\.\(invokedSkill \? \{ invokedSkill \} : \{\}\),/);
  assert.match(body, /parseTeamAtInvoke\(text\)/);
  assert.match(body, /\.\.\.\(invokedTeam \? \{ invokedTeam \} : \{\}\),/);
});

test("composer @ trigger resolves leading teams while the legacy agent menu stays arbitrary-position", () => {
  // owner 裁定：触发接线必须经 resolveComposerMentionState；整体换成 leading-only 的
  // composerAtTokenAt 会让正文中段的旧 @agent 补全消失。
  assert.match(APP_SOURCE, /resolveComposerMentionState\(draft, atCursor\)/);
  assert.match(APP_SOURCE, /function pickAtTeam\(team: ExpertTeam\)/);
  assert.match(APP_SOURCE, /leadingTeamAtSlug\(draft\)/);
  // 开头 token 选择用同一个 resolver 原地替换，不把 @agent 拼到中文 token 后面。
  const pickBody = functionBody("function pickAtAgent(", "function tryOpenAutomationFromDraft(");
  assert.match(pickBody, /resolveComposerMentionState\(draft, atCursor\)\?\.token/);
  // 客户端只消费 invocableList：禁用/失效团队已由 Host 过滤，@ 团队分组不得回退到管理页的 list。
  assert.match(APP_SOURCE, /rpcCall<\{ teams: ExpertTeam\[\] \}>\("expertTeam\.invocableList"\)/);
  assert.doesNotMatch(APP_SOURCE, /"expertTeam\.list"/);
  assert.match(APP_SOURCE, /atExpertTeams\(expertTeamCatalog, atTeamQuery\)/);
  // 定义变更事件同时刷新团队补全目录。
  assert.match(APP_SOURCE, /expertTeam\/changed[\s\S]{0,900}"expertTeam\.invocableList"/);
});

test("session.send always carries a top-level clientMessageId and keeps the @ compat anchor", () => {
  const plain = buildSessionSendParams({ text: "你好", tabId: "t1", clientMessageId: "uuid-1", userItemId: 7 });
  assert.deepEqual(plain, { text: "你好", tabId: "t1", clientMessageId: "uuid-1" });
  assert.equal("at" in plain, false);
  assert.equal("skill" in plain, false);

  const skill = buildSessionSendParams({
    text: "看下",
    tabId: "t1",
    clientMessageId: "uuid-2",
    userItemId: 7,
    invokedSkill: { name: "review", remainder: "看下" },
  });
  assert.deepEqual(skill, { text: "看下", tabId: "t1", clientMessageId: "uuid-2", skill: "review" });
  assert.equal("at" in skill, false);

  const at = buildSessionSendParams({
    text: "@helper 帮我看",
    tabId: "t1",
    clientMessageId: "uuid-3",
    userItemId: 7,
    invokedAt: { name: "helper", remainder: "帮我看" },
  });
  assert.deepEqual(at, {
    text: "帮我看",
    tabId: "t1",
    clientMessageId: "uuid-3",
    at: { name: "helper", clientMessageId: "7" },
  });

  // 旧口径:@ 优先于 skill,且 at.clientMessageId 仍取本地条目 id(兼容旧 @ 卡)。
  const both = buildSessionSendParams({
    text: "x",
    tabId: "t1",
    clientMessageId: "uuid-4",
    userItemId: 9,
    invokedAt: { name: "helper", remainder: "r" },
    invokedSkill: { name: "review", remainder: "r2" },
  });
  assert.deepEqual(both.at, { name: "helper", clientMessageId: "9" });
  assert.equal("skill" in both, false);

  // 会话与模型只在有值时出现。
  const bound = buildSessionSendParams({
    text: "hi",
    tabId: "t1",
    clientMessageId: "uuid-5",
    userItemId: 1,
    sessionId: "s1",
    modelId: "m1",
  });
  assert.deepEqual(bound, { text: "hi", tabId: "t1", clientMessageId: "uuid-5", sessionId: "s1", modelId: "m1" });
});

test("automation run tabs get a single user entry anchored to the run id", () => {
  const item = AppModule.automationRunUserItem("run-1", "每日报告", []);
  assert.ok(item);
  assert.equal(item.kind, "user");
  assert.equal(item.clientMessageId, "run-1");
  assert.match(item.text, /每日报告/);
  // 同一 run 的重复 run-task(或回放)不再追加第二条。
  assert.equal(
    AppModule.automationRunUserItem("run-1", "每日报告", [{ kind: "user", clientMessageId: "run-1" }]),
    undefined,
  );
  assert.equal(
    AppModule.automationRunUserItem("run-2", "每日报告", [{ kind: "user", clientMessageId: "run-1" }])?.clientMessageId,
    "run-2",
  );
});

test("the live run-task handler appends the anchored user entry in both tab branches", () => {
  // 复用分支与新建分支都必须补同一条 user 条目(新建分支在「自动化运行中…」note 之前)；
  // 第 3 处位于 setChatTabs updater 外，用于同步判定复用标签是否需要递增 contentRevision。
  assert.equal((APP_SOURCE.match(/automationRunUserItem\(event\.runId, task\.name, /g) ?? []).length, 3);
});

test("history user rows keep the persisted anchor but allocate a fresh React id", () => {
  assert.match(
    APP_SOURCE,
    /if \(item\.kind === "user"\) \{\s*return \{\s*id: allocId\(\),\s*kind: "user",\s*text: item\.text,\s*\.\.\.\(item\.clientMessageId === undefined \? \{\} : \{ clientMessageId: item\.clientMessageId \}\),\s*\};\s*\}/,
  );
});

test("a neutral tab does not send when session.new fails", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  const mintAt = body.indexOf('"session.new"');
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  assert.ok(mintAt >= 0 && sendAt > mintAt);
  const between = body.slice(mintAt, sendAt);
  // 接线钉：catch 调用抽出的判定函数，随后 return。catch 内不再有分支。
  // 脚注落发送目标标签 chatId（入口与 setActiveTab 同拍发送时 activeTab 仍是旧闭包）。
  assert.match(
    between,
    /catch \(error\) \{\s*noteTab\(chatId, sessionMintFailureNote\(\{ error, tabProjectId: sendingTab\?\.projectId \}\)\);\s*return;\s*\}/,
  );
  // 不得退回改造前的空 catch。
  assert.doesNotMatch(between, /catch \{\s*sessionId = undefined;\s*\}/);
  // 草稿清空必须在这个 return 之后：否则「失败时草稿留存」不成立。
  assert.ok(
    between.indexOf("setDraft(") > between.indexOf("sessionMintFailureNote"),
    "setDraft must come after the mint-failure return",
  );
  // 调用点留着而导入被删时，这条先变红（源码层面兜住）。
  assert.match(
    APP_SOURCE,
    /import \{[^}]*sessionMintFailureNote[^}]*\} from "\.\/logic\/concurrentTurn\.ts";/,
  );
});

test("send records the id it actually sends before the RPC so the next send keeps it", () => {
  // P-1：宿主在 followup 之后才把 modelId 写回任务，刷新前改全局模型会把新 id 写进会话绑定。
  // 发送前把实际送出的 id 记进本标签的选择，下一次发送就按这个 id 走。
  const body = functionBody("async function send(", "async function stopTurn(");
  const resolveAt = body.indexOf("const modelId = resolveSendModelId(");
  const recordAt = body.indexOf(
    "setModelPickByTab((prev) => (prev[chatId] === modelId ? prev : { ...prev, [chatId]: modelId }))",
  );
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  assert.ok(resolveAt >= 0, "send still resolves the model it will send");
  assert.ok(recordAt > resolveAt, "the sent id is recorded after it is resolved");
  assert.ok(sendAt > recordAt, "the id is recorded before the session.send RPC leaves the client");

  // 只有非空 id 才记：没有可送模型时不能把空串写成本标签的选择。
  // 守卫与写入一起匹配：没有守卫的裸 setModelPickByTab 不算通过。
  const beforeSend = body.slice(resolveAt, sendAt);
  assert.match(
    beforeSend,
    /if \(modelId\) \{\s*setModelPickByTab\(\(prev\) => \(prev\[chatId\] === modelId \? prev : \{ \.\.\.prev, \[chatId\]: modelId \}\)\);\s*\}/,
    "the setter is wrapped in the truthiness guard so an empty id is never recorded as a pick",
  );
  assert.equal(
    (beforeSend.match(/setModelPickByTab\(/g) ?? []).length,
    1,
    "send records exactly one pick before the RPC: the id it sends",
  );
});

test("an unsent turn's pick is restored to the pre-send value, unless the user already picked anew", () => {
  const picks = { "work-2": "sent-model", "work-3": "other-model" };
  const restored = AppModule.restoreModelPick(picks, "work-2", "sent-model", "previous-model");
  assert.deepEqual(
    restored,
    { "work-2": "previous-model", "work-3": "other-model" },
    "the unsent turn's own pick goes back to what the tab had before the send",
  );

  // 发送前没有选择：还原成「没有记录」，而不是留下这次送出的 id。
  const deleted = AppModule.restoreModelPick(picks, "work-2", "sent-model", undefined);
  assert.deepEqual(deleted, { "work-3": "other-model" }, "no previous pick means the record is dropped");
  assert.equal("work-2" in deleted, false);
  assert.deepEqual(
    AppModule.restoreModelPick(picks, "work-2", "sent-model", ""),
    { "work-3": "other-model" },
    "an empty previous pick is treated as no pick",
  );

  // 发送前就是同一个 id：记录本来就对，不制造无意义的状态更新。
  assert.equal(
    AppModule.restoreModelPick(picks, "work-2", "sent-model", "sent-model"),
    picks,
    "restoring the same id changes nothing",
  );
  // 发送在飞期间用户换了选择：回滚不能把新选择一起撤掉。
  const newer = { "work-2": "newer-model" };
  assert.equal(
    AppModule.restoreModelPick(newer, "work-2", "sent-model", "previous-model"),
    newer,
    "a newer pick is preserved",
  );
  // 没有可撤的 id 时原样返回同一个对象，不制造无意义的状态更新。
  assert.equal(AppModule.restoreModelPick(picks, "work-2", undefined, "previous-model"), picks, "an undefined sent id rolls nothing back");
  assert.equal(AppModule.restoreModelPick(picks, "work-2", "", "previous-model"), picks, "an empty sent id rolls nothing back");
  assert.equal(AppModule.restoreModelPick(picks, "work-9", "sent-model", "previous-model"), picks, "another tab's pick is untouched");
});

test("the send rejection path rolls the recorded pick back through the helper", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  assert.ok(sendAt >= 0, "send still awaits the session.send response");
  const catchAt = body.indexOf("} catch (error) {", sendAt);
  assert.ok(catchAt > sendAt, "the session.send rejection path is still present");
  const catchBlock = body.slice(catchAt, body.indexOf("} finally {", catchAt));
  assert.match(catchBlock, /dropPending\(pending\)/);
  // 失败路径必须经 helper 还原本次送出 id 的记录（发送前的选择，没有则删掉）；
  // 用户已换的新选择由 helper 保留。
  assert.match(
    catchBlock,
    /setModelPickByTab\(\(prev\) => restoreModelPick\(prev, chatId, modelId, previousModelPick\)\)/,
  );
});

test("every non-starting send path rolls the implicit pick back, a started one keeps it", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  assert.ok(sendAt >= 0, "send still awaits the session.send response");
  // 发送前的选择要在写入本次选择之前记下：回滚只能还原到那个值。
  const previousAt = body.indexOf("const previousModelPick = modelPickByTab[chatId];");
  const recordAt = body.indexOf("setModelPickByTab((prev) => (prev[chatId] === modelId ? prev : { ...prev, [chatId]: modelId }))");
  assert.ok(previousAt >= 0, "send captures the tab's pick before the send");
  assert.ok(previousAt < recordAt, "the pre-send pick is captured before this send's pick is recorded");

  // started: false（没开始也没排队）也回滚，而不是只标 notStarted。
  const notStartedAt = body.indexOf("} else if (!sent.started) {");
  assert.ok(notStartedAt > sendAt, "the started:false branch is still present");
  const notStartedEnd = body.indexOf("if (sendOpensTurn(sent)) {", notStartedAt);
  // 结束锚点必须真实存在且在起点之后:门一旦被删/改名,切片会一路吃到 catch 或函数尾,
  // 断言就可能靠别的分支通过。
  assert.ok(
    notStartedEnd > notStartedAt,
    "the started:false branch still ends at the sendOpensTurn gate",
  );
  const notStartedBlock = body.slice(notStartedAt, notStartedEnd);
  assert.match(
    notStartedBlock,
    /setModelPickByTab\(\(prev\) => restoreModelPick\(prev, chatId, modelId, previousModelPick\)\)/,
    "a response that neither started nor queued the turn rolls its pick back",
  );
  // 排队中失败/取消走归属记录里的模型、知识库与两项发送前选择；归属记录本身也要带上它们。
  assert.match(
    body,
    QUEUE_OWNER_WIRING,
    "the queue owner carries the sent model/knowledge set and the pre-send picks",
  );
  assert.match(
    APP_SOURCE,
    /function rollbackQueuedModelPick\(queueItemId: string\): void \{\s*const owner = queueOwnersRef\.current\.get\(queueItemId\);\s*if \(!owner\) return;\s*const owners = new Map\(Array\.from\(queueOwnersRef\.current, \(\[id, entry\]\) => \[id, \{ \.\.\.entry \}\]\)\);\s*restoreQueuedModelPick\(\{\}, queueOwnersRef\.current, queueItemId\);\s*setModelPickByTab\(\(prev\) => restoreQueuedModelPick\(prev, owners, queueItemId\)\);\s*setKbPickByTab\(\(prev\) => restoreQueuedKbPick\(prev, owners, queueItemId\)\);\s*\}/,
    "the queued rollback hands off synchronously on queueOwnersRef and restores both model and knowledge picks through the queue-aware helpers",
  );

  const failBody = functionBody("function failQueuedTurn(", "function discardBufferedStopEnds(");
  const failRollbackAt = failBody.indexOf("rollbackQueuedModelPick(queueItemId)");
  const failClearAt = failBody.indexOf("clearQueueItem(tabId, queueItemId, \"unstarted\")");
  assert.ok(failRollbackAt >= 0, "a failed queue item rolls its pick back");
  assert.ok(failRollbackAt < failClearAt, "the owner is read before clearQueueItem drops it");

  const cancelBody = functionBody("async function cancelWaiting(", "async function stopTurn(");
  const cancelRollbackAt = cancelBody.indexOf("rollbackQueuedModelPick(queueItemId)");
  const cancelClearAt = cancelBody.indexOf("clearQueueItem(tabId, queueItemId, \"unstarted\")");
  assert.ok(cancelRollbackAt >= 0, "cancelling a waiting message rolls its pick back");
  assert.ok(cancelRollbackAt < cancelClearAt, "the owner is read before clearQueueItem drops it");

  // 出队真正开始（queue-start）不回滚：宿主这时已经把模型写回任务。
  assert.doesNotMatch(
    functionBody("function beginQueuedTurn(", "function failQueuedTurn("),
    /restoreModelPick|restoreQueuedModelPick/,
    "a dequeued turn keeps the pick it was sent with",
  );
});

test("rolling back an earlier queued send keeps a later queued send's pick and hands off the pre-queue baseline", () => {
  // 1. 标签原本无选择（previousModelPick: undefined），连续排队 q1、q2（同为 m1）：
  //    先取消/失败 q1 时保留 picks["work-2"] === "m1"，并把 undefined 基准交接给 q2；
  //    随后 q2 也取消/失败时删掉 picks["work-2"]，恢复 q1 之前的空基准。
  const ownersWithoutBaseline = new Map<string, AppModule.QueuedModelOwner>([
    ["q1", { tabId: "work-2", userId: 1, modelId: "m1" }],
    ["q2", { tabId: "work-2", userId: 2, modelId: "m1", previousModelPick: "m1" }],
  ]);
  const initialPicks = { "work-2": "m1", "work-3": "other-model" };
  const afterQ1Cancelled = AppModule.restoreQueuedModelPick(initialPicks, ownersWithoutBaseline, "q1");
  assert.equal(afterQ1Cancelled, initialPicks, "q2 is still queued with m1 so the tab pick stays m1");
  assert.equal(afterQ1Cancelled["work-2"], "m1");
  assert.equal(
    ownersWithoutBaseline.get("q2")?.previousModelPick,
    undefined,
    "q1 hands its undefined pre-queue baseline off to q2",
  );
  assert.equal("previousModelPick" in (ownersWithoutBaseline.get("q2") ?? {}), false);

  ownersWithoutBaseline.delete("q1");
  const afterQ2Cancelled = AppModule.restoreQueuedModelPick(afterQ1Cancelled, ownersWithoutBaseline, "q2");
  assert.deepEqual(
    afterQ2Cancelled,
    { "work-3": "other-model" },
    "cancelling q2 afterwards drops work-2 back to the pre-q1 empty baseline",
  );
  assert.equal("work-2" in afterQ2Cancelled, false);

  // 2. 标签原本已选 m0（previousModelPick: "m0"），连续排队 q1、q2（同为 m1）：
  //    先取消/失败 q1 保留 "m1" 并把 "m0" 交接给 q2；随后取消/失败 q2 还原为 "m0"。
  const ownersWithM0 = new Map<string, AppModule.QueuedModelOwner>([
    ["q1", { tabId: "work-2", userId: 1, modelId: "m1", previousModelPick: "m0" }],
    ["q2", { tabId: "work-2", userId: 2, modelId: "m1", previousModelPick: "m1" }],
  ]);
  const afterQ1WithM0 = AppModule.restoreQueuedModelPick(initialPicks, ownersWithM0, "q1");
  assert.equal(afterQ1WithM0, initialPicks, "q2 still needs m1 while waiting");
  assert.equal(
    ownersWithM0.get("q2")?.previousModelPick,
    "m0",
    "q1 hands its m0 baseline off to q2",
  );

  ownersWithM0.delete("q1");
  const afterQ2WithM0 = AppModule.restoreQueuedModelPick(afterQ1WithM0, ownersWithM0, "q2");
  assert.deepEqual(
    afterQ2WithM0,
    { "work-2": "m0", "work-3": "other-model" },
    "cancelling q2 afterwards restores the pre-q1 m0 baseline",
  );

  // 3. 不同模型排队（q1: m1/previous m0，q2: m2/previous m1）：
  //    先取消/失败 q1 保留 m2 并把 m0 交接给 q2；随后取消/失败 q2 还原为 m0。
  const ownersDifferentModels = new Map<string, AppModule.QueuedModelOwner>([
    ["q1", { tabId: "work-2", userId: 1, modelId: "m1", previousModelPick: "m0" }],
    ["q2", { tabId: "work-2", userId: 2, modelId: "m2", previousModelPick: "m1" }],
  ]);
  const picksWithM2 = { "work-2": "m2", "work-3": "other-model" };
  const afterQ1Diff = AppModule.restoreQueuedModelPick(picksWithM2, ownersDifferentModels, "q1");
  assert.equal(afterQ1Diff, picksWithM2, "q2 already switched the tab to m2 so cancelling q1 keeps m2");
  assert.equal(
    ownersDifferentModels.get("q2")?.previousModelPick,
    "m0",
    "q1 still hands its m0 baseline off to q2",
  );

  ownersDifferentModels.delete("q1");
  const afterQ2Diff = AppModule.restoreQueuedModelPick(afterQ1Diff, ownersDifferentModels, "q2");
  assert.deepEqual(
    afterQ2Diff,
    { "work-2": "m0", "work-3": "other-model" },
    "cancelling q2 afterwards restores the pre-q1 m0 baseline",
  );

  // 4. 交替模型排队（q1: m1 -> q2: m2 -> q3: m1）：先取消末尾的 q3 时不能被更早的 q1 挡住，必须还原为 q2 的 m2。
  const ownersAlternating = new Map<string, AppModule.QueuedModelOwner>([
    ["q1", { tabId: "work-2", userId: 1, modelId: "m1", previousModelPick: "m0" }],
    ["q2", { tabId: "work-2", userId: 2, modelId: "m2", previousModelPick: "m1" }],
    ["q3", { tabId: "work-2", userId: 3, modelId: "m1", previousModelPick: "m2" }],
  ]);
  const afterQ3Cancelled = AppModule.restoreQueuedModelPick(initialPicks, ownersAlternating, "q3");
  assert.deepEqual(
    afterQ3Cancelled,
    { "work-2": "m2", "work-3": "other-model" },
    "cancelling the tail q3 restores q2's m2 even though an earlier q1 also used m1",
  );
});

test("a started or queued send refreshes tasks so the host's task-model write-back lands", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  assert.ok(sendAt >= 0, "send still awaits the session.send response");
  const catchAt = body.indexOf("} catch (error) {", sendAt);
  assert.ok(catchAt > sendAt, "the session.send rejection path is still present");
  assert.doesNotMatch(
    body.slice(0, sendAt),
    /refreshTasks\(/,
    "no task refresh before the response says the turn started or queued",
  );
  assert.match(
    body.slice(sendAt, catchAt),
    /if \(sent\.started === true \|\| sent\.waiting === true\) void refreshTasks\(\);/,
    "a started or queued response refreshes the task list so views without a recorded pick see the task model",
  );

  // 出队 start 的模型写回发生在 queue-start 之后：beginQueuedTurn 开回合后再拉一次任务列表。
  const beginBody = functionBody("function beginQueuedTurn(", "function failQueuedTurn(");
  const openAt = beginBody.indexOf("openTurnForTab(tabId, sessionId, userId)");
  const refreshAt = beginBody.indexOf("void refreshTasks()");
  assert.ok(openAt >= 0, "the queued start still opens the turn");
  assert.ok(refreshAt > openAt, "the dequeue refresh runs after the turn opens");
});

test("a mint uses the tab project root, else the neutral root read from workspace.close", () => {
  assert.match(
    APP_SOURCE,
    /const sendModelId = resolveSendModelId\(modelPickByTab, activeChat\.id, activeTabTask\?\.modelId, activeModelId\);/,
  );
  const cwdBody = functionBody("async function sessionCwdForTab(", "async function bindDefaultTabSessions(");
  assert.match(cwdBody, /projects\.find\(\(item\) => item\.id === tab\.projectId\)/);
  assert.match(cwdBody, /return neutralWorkspaceRoot\(\)/);
  // 中立根只有 workspace.close 一条查询路径；取到即缓存，且不把应答写进前台工作区状态。
  const neutralBody = functionBody("async function neutralWorkspaceRoot(", "async function sessionCwdForTab(");
  assert.match(neutralBody, /"workspace\.close"/);
  assert.match(neutralBody, /neutralRootRef\.current = root/);
  assert.doesNotMatch(neutralBody, /setWorkspace\(/);
});

test("the composer model chip picks the tab model and persists it on a bound task", () => {
  assert.match(APP_SOURCE, /activeId=\{sendModelId\}/);
  assert.match(APP_SOURCE, /onSelect=\{\(id\) => void selectTabModel\(id\)\}/);
  const body = functionBody("async function selectTabModel(", "async function applyThemePref(");
  // 选择先记在本标签；已有子任务时经 Task 9 的 task.setModel 写回，不切全局当前模型。
  assert.match(body, /setModelPickByTab\(\(prev\) => \(\{ \.\.\.prev, \[tab\.id\]: id \}\)\)/);
  assert.match(body, /if \(!tab\.taskId\) return;/);
  assert.match(body, /await setTaskModel\(\{ taskId: tab\.taskId, modelId: id \}\)/);
  assert.match(body, /setProjectTasks\(\(prev\) => prev\.map\(\(task\) => \(task\.id === saved\.task\.id \? saved\.task : task\)\)\)/);
  assert.doesNotMatch(body, /settings\.set/);
});

/**
 * 从 `source` 里 `startNeedle` 之后的第一处 `{` 开始按花括号配对取出整块。
 * 只用于不含模板字符串/正则字面量的函数体；注释里不写花括号。
 */
function blockAfter(source: string, startNeedle: string): { start: number; body: string } {
  const at = source.indexOf(startNeedle);
  assert.ok(at >= 0, `${startNeedle} is still present`);
  const open = source.indexOf("{", at);
  assert.ok(open >= 0, `${startNeedle} is followed by a block`);
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (quote !== null) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return { start: open, body: source.slice(open + 1, i) };
    }
  }
  assert.fail(`${startNeedle} block is unterminated`);
}

test("a queued send preserves the running turn stop latch", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  // 进程级单槽早退已删除：发送不再被另一个标签的回合挡住，也不在应答前自称执行中。
  assert.doesNotMatch(body, /turnActive/);
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  const stateAt = body.indexOf("writeTabRun(chatId, (state) => noteSendResult(state, sent))");
  const gateAt = body.indexOf("if (sendOpensTurn(sent)) {");
  assert.ok(sendAt >= 0, "send still awaits the session.send response");
  assert.ok(stateAt > sendAt, "the tab's run state is written from the response");
  assert.ok(gateAt > stateAt, "the start branch runs after noteSendResult");

  // epoch、turn-started、活动消息、进度与闩锁清理全部只在 started 初始化里：排队应答碰不到执行中的回合。
  const gate = blockAfter(body, "if (sendOpensTurn(sent)) {").body;
  assert.match(gate, /openTurnForTab\(/, "the started-only branch opens the turn through the single init point");
  assert.equal(
    (body.match(/openTurnForTab\(/g) ?? []).length,
    1,
    "send() has exactly one turn-opening call site",
  );
  const openBody = functionBody("function openTurnForTab(", "function clearQueueItem(");
  for (const needle of [
    "epoch: tabTurnOf(tabId).epoch + 1",
    "activeUserId: userId",
    "stopSessionId: null",
    "latchOwner: null",
    "stopping: false",
    'kind: "turn-started"',
    "setTurnPulseByTab(",
  ]) {
    assert.ok(openBody.includes(needle), `${needle} stays inside the started-only init`);
  }
  const beforeResponse = body.slice(0, gateAt);
  for (const needle of ["epoch:", "turn-started", "setTurnPulseByTab(", "stopSessionId", "latchOwner"]) {
    assert.ok(!beforeResponse.includes(needle), `${needle} is not written before the started branch`);
  }

  // 排队只追加等待项，执行中的标签保持 running；不开始回合就不发 turn-started。
  assert.equal(sendOpensTurn({ waiting: true, started: false }), false);
  assert.deepEqual(
    noteSendResult({ running: true, waitingIds: [] }, { waiting: true, started: false, queueItemId: "q1" }),
    { running: true, waitingIds: ["q1"] },
  );

  // 停止票据按标签自己的代际扣闩：另一个标签的排队不影响 A 的取消成功。
  const armed = finishStop({
    ticket: { id: 1, sessionId: "a-session", epoch: 1 },
    pending: { id: 1, sessionId: "a-session", epoch: 1 },
    currentEpoch: 1,
    ok: true,
    latchOwner: null,
  });
  assert.equal(armed.arm, true);
  assert.deepEqual(armed.stale, { sessionId: "a-session", epoch: 1 });
  const stopBody = functionBody("async function stopTurn(", "async function stopAutomationWithReconcile(");
  assert.match(stopBody, /const turn = tabTurnOf\(tabId\);/);
  assert.match(stopBody, /const ticket: StopTicket = \{ id: stopSeqRef\.current \+ 1, sessionId, epoch: turn\.epoch \};/);
  // A 的结束仍记成用户停止：闩锁按该会话自己的标签读取，也只释放它自己那份。
  assert.match(
    APP_SOURCE,
    /const userStopped = event\.event === "session\/end"[\s\S]*?stopOwnerForSession\(eventSessionId\)\?\.turn\.stopSessionId === eventSessionId/,
  );
  assert.match(
    APP_SOURCE,
    /const owner = stopOwnerForSession\(eventSessionId\);\s*if \(owner !== undefined\) patchTabTurn\(owner\.tabId, \{ stopSessionId: null, stopping: false \}\);/,
  );
});

test("a goal intermediate end keeps the tab running", () => {
  // 相位仍 active 的结束是续轮中间结束：状态机不写结论，App 也不清执行态。
  let state = reduceGoalTurn(INITIAL_GOAL_TURN_STATE, { kind: "turn-started", sessionId: "s" }).state;
  state = reduceGoalTurn(state, { kind: "goal-state", phase: "active", sessionId: "s" }).state;
  const ended = reduceGoalTurn(state, { kind: "session-end", sessionId: "s", ok: true });
  assert.deepEqual(ended.action, { kind: "none" }, "an active goal round never settles on the round end");
  assert.equal(ended.state.phases.s, "active", "the goal phase is still active after the intermediate end");

  assert.match(
    APP_SOURCE,
    /const goalIntermediate = event\.event === "session\/end"[\s\S]*?event\.ok[\s\S]*?event\.cancelled !== true[\s\S]*?!userStopped[\s\S]*?goalTurnRef\.current\.phases\[eventSessionId \?\? ""\] === "active";/,
  );
  assert.match(
    APP_SOURCE,
    /const endsTrackedTurn = event\.event === "session\/end"[\s\S]*?!goalIntermediate[\s\S]*?&& endTurn\.sessionId === eventSessionId;/,
    "an intermediate end must not clear the tab's running state",
  );
  // 停止按钮与进度条读该标签自己的执行态；另一个标签的回合不影响它。
  assert.match(APP_SOURCE, /tabRuns\[activeChat\.id\]\?\.running === true \? \(/);
  // 续轮只恢复事件所属标签的执行态。
  assert.match(APP_SOURCE, /if \(drivesTrackedTurn\) setTurnRunning\(true, event\.sessionId\);/);
  assert.match(APP_SOURCE, /const goalRoundTab = event\.event === "goal\/round" \? turnTabForSession\(eventSessionId\) : undefined;/);
  assert.match(
    APP_SOURCE,
    /const goalRoundDrives = goalRoundTab !== undefined && tabTurnOf\(goalRoundTab\)\.sessionId === eventSessionId;/,
  );
  assert.doesNotMatch(APP_SOURCE, /goalRoundDrivesTurn\(/);
});

test("stale idle uses the event tab epoch", () => {
  // 同一张停止票据：按标签自己的代际判定会扣闩；拿另一个标签的当前代际判定会被当成旧回合。
  const ticket = { id: 7, sessionId: "a", epoch: 1 };
  const own = finishStop({ ticket, pending: ticket, currentEpoch: 1, ok: true, latchOwner: null });
  const otherTab = finishStop({ ticket, pending: ticket, currentEpoch: 2, ok: true, latchOwner: null });
  assert.equal(own.arm, true);
  assert.equal(own.stale?.epoch, 1);
  assert.equal(otherTab.arm, false, "another tab's epoch must not decide this turn's stop");
  assert.deepEqual(otherTab.stale, { sessionId: "a", epoch: 1 });

  // 旧结束只按自己标签的代际消费：另一个标签推进代际不影响这条结束。
  const marker = [{ sessionId: "a", epoch: 1 }];
  assert.deepEqual(consumeStaleIdle(marker, { sessionId: "a" }, 1), { drop: false, stale: [] });
  assert.deepEqual(consumeStaleIdle(marker, { sessionId: "a" }, 2), { drop: true, stale: [] });

  assert.match(
    APP_SOURCE,
    /const eventTabId = tabIdForSession\(event\.sessionId\);\s*const eventEpoch = tabTurnOf\(eventTabId\)\.epoch;/,
    "the stale-idle check reads the epoch of the tab that owns the event's session",
  );
  assert.match(APP_SOURCE, /consumeStaleIdle\(staleIdleRef\.current, event, eventEpoch\)/);
  assert.doesNotMatch(APP_SOURCE, /turnEpochRef/, "no process-wide epoch remains");
  // 造票据与收票据同样用这张标签自己的代际。
  assert.match(functionBody("async function stopTurn(", "async function stopAutomationWithReconcile("), /epoch: turn\.epoch/);
  assert.match(functionBody("function settleStop(", "function releaseHeldEnds("), /currentEpoch: turn\.epoch/);
});

test("a rejected send leaves the running turn stop latch", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  // 只取 session.send 的那个 catch：前面铸造子任务会话的 catch 不在这里。
  const sendAt = body.indexOf("const sent = await rpcCall<SessionSendResult>");
  assert.ok(sendAt >= 0, "send still awaits the session.send response");
  const catchAt = body.indexOf("} catch (error) {", sendAt);
  assert.ok(catchAt > sendAt, "the session.send rejection path is still present");
  const catchBody = blockAfter(body.slice(catchAt), "catch (error) {").body;
  // 本次消息标成未启动；失败原因仍然追加（停止闩锁扣着也追加，不提前 return）。
  assert.match(catchBody, /item\.kind === "user" && item\.id === userMsg\.id \? \{ \.\.\.item, sendRejected: true \} : item/);
  // 失败脚注仍是普通提示：经 insertBeforeArtifactGroup 追加在尾部未定位结果分组之前。
  assert.match(catchBody, /items: insertBeforeArtifactGroup\(\s*tab\.items\.map\([\s\S]*?\),\s*note,\s*\)/);
  assert.doesNotMatch(catchBody, /^\s*return;/m);
  // 仍执行中的标签不标 sessionFailed。
  assert.match(catchBody, /tabRunOf\(chatId\)\.running \? \{\} : \{ sessionFailed: true \}/);
  // 不清同标签正在执行回合的停止闩锁、stopping、epoch 或执行态。
  for (const needle of [
    "latchOwner",
    "stopSessionId",
    "stopping:",
    "stopping.current",
    "epoch:",
    "patchTabTurn(",
    "writeTabRun(",
    "turn-started",
    "setTurnPulseByTab(",
  ]) {
    assert.ok(!catchBody.includes(needle), `the catch must not touch ${needle}`);
  }

  const finallyBody = blockAfter(body, "} finally {").body;
  assert.match(finallyBody, /sendingRef\.current\.delete\(chatId\);/);
  assert.doesNotMatch(finallyBody, /patchTabTurn|writeTabRun|setChatTabs/);

  // 失败的消息不参与最新用户消息与终态选择：终态仍落在 A 的活动消息上。
  const items = [
    { id: 1, kind: "user" as const },
    { id: 2, kind: "user" as const, sendRejected: true },
  ];
  assert.equal(latestUserItemId(items), 1);
  const tabs = [{ id: "a", items, turnFinalByUserId: {}, turnFinalWithoutUser: false }];
  const settled = applyTurnFinalToTabs(tabs, "a", { kind: "session-end", ok: false, cancelled: true }, undefined, 1);
  assert.deepEqual(settled[0]?.turnFinalByUserId, { 1: true });
});

/** 本次发送在应答回来之前暂存早到事件的闸门（挂载期事件闭包里的一份声明）。 */
function earlyEventGate(): string {
  return functionBody(
    "const holdEarlyEvent = (incoming: RpcEvent): boolean => {",
    "if (holdEarlyEvent(event)) return;",
  );
}

test("queued send opens the goal window only when the turn starts", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  const gateAt = body.indexOf("if (sendOpensTurn(sent)) {");
  assert.ok(sendAt >= 0, "send still awaits the session.send response");
  assert.ok(gateAt > sendAt, "the turn only opens after the response says it started");
  assert.match(blockAfter(body, "if (sendOpensTurn(sent)) {").body, /openTurnForTab\(/);
  assert.doesNotMatch(
    body.slice(0, gateAt),
    /openTurnForTab\(/,
    "nothing opens a goal window or bumps the epoch before the started response",
  );

  // 唯一的初始化点：epoch、turn-started、活动消息与进度都在这里。
  const openBody = functionBody("function openTurnForTab(", "function clearQueueItem(");
  assert.match(openBody, /epoch: tabTurnOf\(tabId\)\.epoch \+ 1/);
  assert.match(openBody, /kind: "turn-started"/);
  assert.match(openBody, /activeUserId: userId/);
  assert.match(openBody, /setTurnPulseByTab\(/);
  assert.equal((openBody.match(/epoch:/g) ?? []).length, 1, "one turn start bumps the epoch exactly once");

  // queue-start 走同一段初始化，且在清掉等待文案之后。
  const queueBranchAt = APP_SOURCE.indexOf('if (event.event === "session/queue-start") {');
  assert.ok(queueBranchAt >= 0, "the queue-start branch is wired");
  assert.match(
    APP_SOURCE.slice(queueBranchAt),
    /beginQueuedTurn\(queueItemTab\(event\.queueItemId\) \?\? event\.tabId, event\.sessionId, event\.queueItemId\);/,
  );
  const beginBody = functionBody("function beginQueuedTurn(", "function failQueuedTurn(");
  const stateAt = beginBody.indexOf("queuedTurnRunState(state, queueItemId, userId !== undefined)");
  const openAt = beginBody.indexOf("openTurnForTab(tabId, sessionId, userId)");
  assert.ok(stateAt >= 0, "the queued turn settles its own waiting item through the shared state decision");
  assert.ok(openAt > stateAt, "the epoch and goal window open after the waiting item is consumed");
  const stateBody = functionBody("export function queuedTurnRunState(", "export function upsertTodoItem(");
  assert.match(stateBody, /noteWaitingStarted\(state, queueItemId\)/, "an owned start still sets the tab running");
});

test("a queued response backfills the inserted user message", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  const pendingAt = body.indexOf("pendingSendsRef.current.set(chatId, pending)");
  assert.ok(pendingAt >= 0 && pendingAt < sendAt, "the pending identity exists before the send leaves the client");
  const stateAt = body.indexOf("writeTabRun(chatId, (state) => noteSendResult(state, sent))");
  const backfillAt = body.indexOf('item.kind === "user" && item.id === userMsg.id ? { ...item, queueItemId } : item');
  assert.ok(stateAt > sendAt, "the tab's run state comes from the response");
  assert.ok(backfillAt > stateAt, "the queue item id is written back onto the already inserted message");
  assert.match(
    body,
    QUEUE_OWNER_WIRING,
    "the queue owner records this send's model/knowledge set and the pre-send picks",
  );
  // 宿主没启动也没有排队项：这条消息只标 notStarted，不写等待、不占回合。
  assert.match(body, /} else if \(!sent\.started\) \{/);
  assert.match(body, /item\.kind === "user" && item\.id === userMsg\.id \? \{ \.\.\.item, notStarted: true \} : item/);

  // 等待文案挂在带 queueItemId 的那条用户消息上，不挂在标签级另一份列表。
  const rowAt = APP_SOURCE.indexOf("function ChatRow(");
  const rowEnd = APP_SOURCE.indexOf("\nfunction PlanCard(", rowAt);
  assert.ok(rowAt >= 0 && rowEnd > rowAt, "ChatRow is still a top-level component before PlanCard");
  const row = APP_SOURCE.slice(rowAt, rowEnd);
  assert.match(row, /if \(item\.queueItemId !== undefined\) \{/);
  assert.match(row, /等待当前任务/);
  assert.match(row, /onCancelWaiting\?\.\(queueItemId\)/);
  assert.match(APP_SOURCE, /onCancelWaiting=\{\(queueItemId\) => void cancelWaiting\(queueItemId\)\}/);

  // 等待消息的取消只带这条 queueItemId；停止按钮仍只停整条回合。
  const cancelBody = functionBody("async function cancelWaiting(", "async function stopTurn(");
  assert.match(cancelBody, /noteWaitingCancelled\(state, queueItemId\)/);
  assert.match(cancelBody, /await rpcCall\("session\.cancel", \{ queueItemId \}\);/);
  assert.doesNotMatch(cancelBody, /sessionId/);
  assert.match(functionBody("async function stopTurn(", "async function stopAutomationWithReconcile("), /await rpcCall\("session\.cancel", \{ sessionId \}\);/);
  assert.doesNotMatch(
    functionBody("async function stopTurn(", "async function stopAutomationWithReconcile("),
    /queueItemId/,
    "the composer stop never cancels a single waiting item",
  );

  // A 的终态仍落在 A 的活动消息上：后面那条等待消息与没启动的消息都不参与选择。
  const items = [
    { id: 1, kind: "user" as const },
    { id: 2, kind: "user" as const, queueItemId: "q1" },
    { id: 3, kind: "user" as const, notStarted: true },
  ];
  assert.equal(latestUserItemId(items), 1);
  const tabs = [{ id: "a", items, turnFinalByUserId: {}, turnFinalWithoutUser: false }];
  assert.deepEqual(
    applyTurnFinalToTabs(tabs, "a", { kind: "session-end", ok: true, cancelled: false }, undefined, 1)[0]?.turnFinalByUserId,
    { 1: true },
  );
});

test("queue fail does not duplicate the emitted notice", () => {
  const failBody = functionBody("function failQueuedTurn(", "function takePendingBuffer(");
  const removedAt = failBody.indexOf("noteWaitingFailed(state, queueItemId)");
  const sameAt = failBody.indexOf("if (lastAgentNoticeRef.current[tabId] === reason) {");
  const noteAt = failBody.indexOf("noteTab(tabId, reason);");
  assert.ok(removedAt >= 0, "the waiting item is dropped");
  assert.ok(sameAt > removedAt, "the duplicate check runs on the waiting item's own tab");
  assert.ok(noteAt > sameAt, "an identical agent/notice suppresses the second footnote");
  assert.match(failBody, /delete lastAgentNoticeRef\.current\[tabId\];/, "the notice is consumed once");
  assert.match(failBody, /noteTab\(tabId, reason\);/, "a recheck failure without a notice still shows its reason");
  assert.match(
    APP_SOURCE,
    /lastAgentNoticeRef\.current\[target\] = event\.text;/,
    "agent/notice records the text it appended",
  );
  // 只去掉这条等待，不把执行中的回合改成结束。
  assert.deepEqual(noteWaitingFailed({ running: true, waitingIds: ["q1"] }, "q1"), { running: true, waitingIds: [] });
});

test("a queue-failed user message does not hijack the previous turn outcome", () => {
  type Item = { id: number; kind: "user" | "assistant"; text: string; queueItemId?: string; notStarted?: boolean };
  // A 执行、B 排队：标签状态完全按 App 接线的顺序推一遍。
  let run = noteSendResult({ running: false, waitingIds: [] }, { waiting: false, started: true });
  run = noteSendResult(run, { waiting: true, started: false, queueItemId: "q1" });
  assert.deepEqual(run, { running: true, waitingIds: ["q1"] });
  let items: Item[] = [
    { id: 1, kind: "user", text: "A" },
    { id: 2, kind: "user", text: "B", queueItemId: "q1" },
  ];
  // B 出队复检失败：等待项消失，B 的消息留在列表里但标成未启动。
  run = noteWaitingFailed(run, "q1");
  items = items.map((item) => item.queueItemId === "q1" ? releaseWaitingItem(item, false) : item);
  assert.deepEqual(items[1], { id: 2, kind: "user", text: "B", queueItemId: undefined, notStarted: true });
  assert.deepEqual(run, { running: true, waitingIds: [] }, "a failed queue item never ends the running turn");

  // A 的 session/end：活动消息仍是 A，失败那条既不承载终态也不丢 A 的结论。
  const activeUserId = latestUserItemId(items);
  assert.equal(activeUserId, 1);
  const settled = applyTurnFinalToTabs(
    [{ id: "a", items, turnFinalByUserId: {}, turnFinalWithoutUser: false }],
    "a",
    { kind: "session-end", ok: true, cancelled: false },
    undefined,
    activeUserId,
  );
  assert.deepEqual(settled[0]?.turnFinalByUserId, { 1: true });
  const conclusion: Item = { id: 3, kind: "assistant", text: "结论" };
  assert.deepEqual(appendOutcomeNotes(items, activeUserId, [conclusion]), [...items, conclusion]);

  // 反证：同两条消息不标未启动时，B 会抢走「最新用户消息」，A 的结论被丢弃。
  const unmarked: Item[] = [
    { id: 1, kind: "user", text: "A" },
    { id: 2, kind: "user", text: "B" },
  ];
  assert.equal(latestUserItemId(unmarked), 2);
  assert.equal(appendOutcomeNotes(unmarked, 1, [conclusion]).length, 2, "without the mark the previous conclusion is lost");

  // 接线：出队失败按未启动收尾，出队开始去掉等待与插入时的未启动标记。
  assert.match(
    functionBody("function clearQueueItem(", "function beginQueuedTurn("),
    /outcome === "started" \? startUserItem\(item\) : releaseWaitingItem\(item, false\)/,
  );
  assert.match(
    functionBody("function failQueuedTurn(", "function takePendingBuffer("),
    /clearQueueItem\(tabId, queueItemId, "unstarted"\);/,
    "a queue failure keeps the message but marks it unstarted",
  );
  assert.match(
    functionBody("function beginQueuedTurn(", "function failQueuedTurn("),
    /clearQueueItem\(tabId, queueItemId\);/,
    "a queue item that really starts is not marked unstarted",
  );
});

test("a cancelled waiting message is not the latest user message", () => {
  type Item = { id: number; kind: "user"; text: string; queueItemId?: string; notStarted?: boolean };
  const waiting: Item[] = [
    { id: 1, kind: "user", text: "A" },
    { id: 2, kind: "user", text: "B", queueItemId: "q1" },
  ];
  // 用户取消：等待项撤掉，消息留在列表里但同样标成未启动。
  assert.deepEqual(noteWaitingCancelled({ running: true, waitingIds: ["q1"] }, "q1"), {
    running: true,
    waitingIds: [],
  });
  const cancelled = waiting.map((item) => item.queueItemId === "q1" ? releaseWaitingItem(item, false) : item);
  assert.equal(isUnstartedUserItem(cancelled[1] ?? {}), true);
  assert.equal(latestUserItemId(cancelled), 1, "the cancelled message never becomes the latest user message");
  const settled = applyTurnFinalToTabs(
    [{ id: "a", items: cancelled, turnFinalByUserId: {}, turnFinalWithoutUser: false }],
    "a",
    { kind: "session-end", ok: false, cancelled: true },
    undefined,
    latestUserItemId(cancelled),
  );
  assert.deepEqual(settled[0]?.turnFinalByUserId, { 1: true }, "the cancelled message cannot take A's terminal state");
  assert.match(
    functionBody("async function cancelWaiting(", "async function stopTurn("),
    /clearQueueItem\(tabId, queueItemId, "unstarted"\);/,
    "cancelling a waiting item marks its message unstarted",
  );
});

test("early session end is buffered until the started response", () => {
  const holdSource = earlyEventGate();
  assert.match(holdSource, /incoming\.event === "session\/end"/);
  assert.match(holdSource, /pendingSendOfSession\(sessionId\)/);
  const goalCheckAt = holdSource.indexOf("if (!isGoalEvent) return false;");
  const goalPushAt = holdSource.lastIndexOf("pending.buffered.push(incoming);");
  assert.ok(goalCheckAt >= 0, "only goal and end events take the buffering path");
  assert.ok(goalPushAt > goalCheckAt, "an early end does reach this send's buffer");

  const gateAt = APP_SOURCE.indexOf("if (holdEarlyEvent(event)) return;");
  assert.ok(gateAt >= 0, "the early-event gate is wired into the sidecar event handler");
  const stopGateAt = APP_SOURCE.indexOf('if (event.event === "session/end") {', gateAt);
  const heldAt = APP_SOURCE.indexOf("heldEndsRef.current.push(event);", gateAt);
  assert.ok(stopGateAt > gateAt, "the early end is held before the stop-ticket gate");
  assert.ok(heldAt > gateAt, "the early end never reaches the held-end queue while its send is pending");

  // 身份写回 → 初始化回合 → 重放；started:false 只丢本次缓冲。
  const body = functionBody("async function send(", "async function stopTurn(");
  const openAt = body.indexOf("openTurnForTab(");
  const replayAt = body.indexOf("for (const buffered of takePendingBuffer(pending, sent)) applySidecarEventRef.current(buffered);");
  assert.ok(openAt >= 0, "send opens the turn through the shared init point");
  assert.ok(replayAt > openAt, "buffered events replay after the identity is written and the window opens");
  const takeBody = functionBody("function takePendingBuffer(", "function dropPending(");
  assert.match(takeBody, /if \(sendOpensTurn\(sent\)\) return buffered;/);
  assert.match(takeBody, /return \[\];/, "a started:false response only discards this send's buffer");

  // 重放后的结束仍清 running，终态落在本次用户消息上。
  const running = noteSendResult({ running: false, waitingIds: [] }, { waiting: false, started: true });
  assert.equal(running.running, true);
  assert.deepEqual(noteTurnEnded(running), { running: false, waitingIds: [] });
});

test("early queue start is buffered until the queued response", () => {
  const holdSource = earlyEventGate();
  const knownAt = holdSource.indexOf("if (queueItemTab(incoming.queueItemId) !== undefined) return false;");
  const firstPushAt = holdSource.indexOf("pending.buffered.push(incoming);");
  assert.ok(knownAt >= 0, "a queue event that already matches a waiting message is handled immediately");
  assert.ok(firstPushAt > knownAt, "an unknown queue item is buffered only after that check");
  assert.match(holdSource, /pendingSendOfTab\(incoming\.tabId\)/, "queue events are buffered per tab");

  // 排队/已出队待 queue-start 的应答只重放与本条 queueItemId 一致的队列事件，其他未知 id 不得套用。
  const takeBody = functionBody("function takePendingBuffer(", "function dropPending(");
  assert.match(takeBody, /if \(sent\.queueItemId !== undefined\) \{/);
  assert.doesNotMatch(takeBody, /sent\.waiting && sent\.queueItemId/);
  assert.match(takeBody, /event\.queueItemId === queueItemId/);
  assert.match(takeBody, /\(event\.event === "session\/queue-start" \|\| event\.event === "session\/queue-fail"\)/);

  // 重放 queue-start 之后：等待项清空、running 为真，两者不并存。
  const waiting = noteSendResult({ running: true, waitingIds: [] }, { waiting: true, started: false, queueItemId: "q1" });
  assert.deepEqual(waiting, { running: true, waitingIds: ["q1"] });
  const started = noteWaitingStarted(waiting, "q1");
  assert.deepEqual(started, { running: true, waitingIds: [] });
});

test("an early todo_write for the pending send is buffered and replayed after its queue start", () => {
  const holdSource = earlyEventGate();
  const todoBranchAt = holdSource.indexOf('incoming.event === "tool/start" && incoming.name === "todo_write"');
  const goalCheckAt = holdSource.indexOf("if (!isGoalEvent) return false;");
  const runningGuardAt = holdSource.indexOf(
    "if (tabRunOf(pending.tabId).running && tabTurnOf(pending.tabId).sessionId === sessionId) return false;",
  );
  assert.ok(todoBranchAt >= 0, "early todo_write events take the buffering path");
  assert.ok(todoBranchAt < goalCheckAt, "todo_write is buffered before the goal-only early return");
  // QP-I6:goalIntermediate 保留前端 running 期间,同会话新排队回合早到的待办不能被 running 守卫丢掉。
  assert.ok(todoBranchAt < runningGuardAt, "an early todo for the new turn is considered before the running-turn guard");
  assert.match(holdSource, /incoming\.clientMessageId === pending\.clientMessageId/);
  // goal 事件的缓冲仍留在 crossTabGuard 之后(既有源码钉)。
  const lastPushAt = holdSource.lastIndexOf("pending.buffered.push(incoming);");
  assert.ok(lastPushAt > runningGuardAt, "goal events are still buffered after the running-turn guard");

  // 行为:started 应答重放全量;waiting 应答只在本次 queue-start 已到时保留本锚待办,
  // 且 queue-start 先于 todo_write 重放;未启动/queue-fail/他项/无锚一律丢弃。
  const todoEvent: RpcEvent = {
    event: "tool/start",
    name: "todo_write",
    clientMessageId: "mb",
    roundKey: 5,
    todos: [{ content: "一", status: "pending" }],
  };
  const queueStart: RpcEvent = { event: "session/queue-start", sessionId: "s", tabId: "t", queueItemId: "qb" };
  const queueFail: RpcEvent = { event: "session/queue-fail", sessionId: "s", tabId: "t", queueItemId: "qb", reason: "busy" };
  const otherTodo: RpcEvent = { ...todoEvent, clientMessageId: "other" };
  const unanchoredTodo: RpcEvent = { event: "tool/start", name: "todo_write", roundKey: 5, todos: todoEvent.todos };
  const controlOf = (event: RpcEvent) => (
    (event.event === "session/queue-start" || event.event === "session/queue-fail") && event.queueItemId === "qb"
  );

  assert.deepEqual(
    takeEarlyPendingEvents({ waiting: false, started: true }, [queueStart, todoEvent], "mb", controlOf),
    [queueStart, todoEvent],
    "a started response replays this send's whole buffer",
  );
  const replayed = takeEarlyPendingEvents(
    { waiting: true, started: false, queueItemId: "qb" },
    [todoEvent, queueStart],
    "mb",
    controlOf,
  );
  assert.deepEqual(replayed, [queueStart, todoEvent], "the queue start is replayed before the todo of the same turn");
  assert.deepEqual(
    takeEarlyPendingEvents({ waiting: true, started: false, queueItemId: "qb" }, [queueStart, otherTodo, unanchoredTodo], "mb", controlOf),
    [queueStart],
    "todos carrying another turn or no anchor are still dropped",
  );
  assert.deepEqual(
    takeEarlyPendingEvents({ waiting: true, started: false, queueItemId: "qb" }, [queueFail, todoEvent], "mb", controlOf),
    [queueFail],
    "a failed queue item never replays a todo that has no turn",
  );
  assert.deepEqual(takeEarlyPendingEvents({ waiting: false, started: false }, [todoEvent], "mb", controlOf), []);
  assert.deepEqual(takeEarlyPendingEvents({ waiting: true, started: false }, [todoEvent], "mb", controlOf), []);

  // 接线:App 的 todo 分支先过回合归属守卫再写入待办卡;历史回放有显式 todo 分支。
  assert.match(APP_SOURCE, /shouldApplyTodoEvent\(prev, turnStart, event, currentSnapshotRoundKey\(prev, turnStart\)\)/);
  assert.match(APP_SOURCE, /upsertTodoItem\(prev, todos, allocId, event\.roundKey, event\.clientMessageId\)/);
  const historyBody = functionBody("function historyToChatItems(", "async function resumeFromView(");
  assert.match(historyBody, /return mapHistoryRecordsToChatItems\(view\.records, allocId\);/);
  let nextTodoId = 1;
  const mappedTodos = AppModule.mapHistoryRecordsToChatItems(
    [{ kind: "tool-call", time: 1, name: "todo_write", callId: "t1", todos: [{ content: "核对", status: "pending" }] }],
    () => nextTodoId++,
  );
  assert.equal(mappedTodos.length, 1);
  assert.equal(mappedTodos[0]?.kind, "todo");
});

test("a fresh tab's first early todo_write is matched by its anchor alone", () => {
  const holdSource = earlyEventGate();
  const todoBranch = blockAfter(
    holdSource,
    'incoming.event === "tool/start" && incoming.name === "todo_write"',
  ).body;
  // 全新标签首发时 pending 还没有 sessionId：待办分支必须按锚查找，且锚本身仍参与守卫。
  assert.match(
    todoBranch,
    /findPendingSendByClientMessageId\(pendingSendsRef\.current\.values\(\), incoming\.clientMessageId\)/,
    "the early todo branch looks the pending send up by its turn anchor",
  );
  assert.doesNotMatch(todoBranch, /pendingSendOfSession\(/, "a session id cannot identify a fresh tab's first send");
  assert.match(todoBranch, /incoming\.clientMessageId === pending\.clientMessageId/);

  // 行为：sessionId 缺失的在途发送仍按锚命中并缓冲；锚不一致或无锚一律不命中。
  const fresh = { tabId: "fresh", clientMessageId: "uuid-fresh", buffered: [] as RpcEvent[] };
  const bound = { tabId: "bound", clientMessageId: "uuid-bound", sessionId: "s1", buffered: [] as RpcEvent[] };
  const pendings = [fresh, bound];
  const todoEvent: RpcEvent = {
    event: "tool/start",
    name: "todo_write",
    clientMessageId: "uuid-fresh",
    roundKey: 3,
    todos: [{ content: "一", status: "pending" }],
  };
  assert.equal(AppModule.findPendingSendByClientMessageId(pendings, todoEvent.clientMessageId), fresh);
  const matched = AppModule.findPendingSendByClientMessageId(pendings, todoEvent.clientMessageId);
  if (matched !== undefined && todoEvent.clientMessageId === matched.clientMessageId) matched.buffered.push(todoEvent);
  assert.deepEqual(fresh.buffered, [todoEvent], "the anchored todo is buffered before the send response");
  assert.deepEqual(bound.buffered, []);
  assert.equal(AppModule.findPendingSendByClientMessageId(pendings, "uuid-other"), undefined);
  assert.equal(AppModule.findPendingSendByClientMessageId(pendings, undefined), undefined);
  assert.equal(AppModule.findPendingSendByClientMessageId([], "uuid-fresh"), undefined);
});

test("pending send does not buffer the previous turn events", () => {
  const holdSource = earlyEventGate();
  const runningGuardAt = holdSource.indexOf(
    "if (tabRunOf(pending.tabId).running && tabTurnOf(pending.tabId).sessionId === sessionId) return false;",
  );
  const lastPushAt = holdSource.lastIndexOf("pending.buffered.push(incoming);");
  assert.ok(runningGuardAt >= 0, "a running turn on the same session keeps its events out of the buffer");
  assert.ok(lastPushAt > runningGuardAt, "the running-turn guard runs before the goal events are buffered");

  // B 的排队/出队应答不撤销 A 的停止闩锁或终态。
  const body = functionBody("async function send(", "async function stopTurn(");
  const ownerBranch = blockAfter(body, "if (sent.queueItemId !== undefined) {").body;
  for (const needle of ["patchTabTurn(", "stopSessionId", "latchOwner", "stopping", "writeTabRun("]) {
    assert.ok(!ownerBranch.includes(needle), `the queue owner branch must not touch ${needle}`);
  }
  const a = { running: true, waitingIds: [] as string[] };
  assert.deepEqual(noteSendResult(a, { waiting: true, started: false, queueItemId: "qb" }), {
    running: true,
    waitingIds: ["qb"],
  });
  const ticket = { id: 3, sessionId: "a-session", epoch: 1 };
  const armed = finishStop({ ticket, pending: ticket, currentEpoch: 1, ok: true, latchOwner: null });
  assert.equal(armed.arm, true, "another tab's queued send leaves A's stop ticket armed");
});

test("a cross-tab running turn's session end is never buffered into another tab's pending send", () => {
  const holdSource = earlyEventGate();
  // 既有本标签规则不变:pending 自己的标签正在执行同会话上一回合时事件照常即时处理。
  const sameTabGuardAt = holdSource.indexOf(
    "if (tabRunOf(pending.tabId).running && tabTurnOf(pending.tabId).sessionId === sessionId) return false;",
  );
  assert.ok(sameTabGuardAt >= 0, "the same-tab running-turn guard is intact");

  // 最终评审 Important 1:标签 A 正在执行会话 S,标签 B 也绑定 S 并发送(同根排队)。
  // B 的应答未回时 A 的 session/end 到达:它属于 A 的执行中回合,必须照常即时结算。
  // 若被放进 B 的 pending 缓冲,B 的排队/出队应答只重放匹配 queueItemId 的队列事件,
  // A 的结束会被丢弃,A 永久 running。
  const crossTabLookupAt = holdSource.indexOf("const turnTab = turnTabForSession(sessionId);");
  assert.ok(crossTabLookupAt > sameTabGuardAt, "an any-tab turn lookup runs after the same-tab guard");
  const crossTabGuardAt = holdSource.indexOf(
    "if (turnTab !== undefined && tabRunOf(turnTab).running && tabTurnOf(turnTab).sessionId === sessionId) return false;",
  );
  assert.ok(crossTabGuardAt > crossTabLookupAt, "the any-tab guard judges the running turn via tabRunOf/tabTurnOf");
  const lastPushAt = holdSource.lastIndexOf("pending.buffered.push(incoming);");
  assert.ok(lastPushAt > crossTabGuardAt, "goal events are buffered only after the any-tab running guard");

  // 行为钉:A 的结束即时结算(执行态落下),B 的排队/出队应答只写 B 自己的等待位,
  // 不触碰 A 的停止闩锁与 epoch(生产 reducer 实测,非 helper 布尔)。
  const settled = noteTurnEnded({ running: true, waitingIds: [] });
  assert.deepEqual(settled, { running: false, waitingIds: [] }, "A's end settles A's run state immediately");
  const a = { running: true, waitingIds: [] as string[] };
  assert.deepEqual(noteSendResult(a, { waiting: true, started: false, queueItemId: "qb" }), {
    running: true,
    waitingIds: ["qb"],
  });
  const ticket = { id: 3, sessionId: "s-shared", epoch: 1 };
  const armed = finishStop({ ticket, pending: ticket, currentEpoch: 1, ok: true, latchOwner: null });
  assert.equal(armed.arm, true, "B's queued send on the shared session leaves A's stop ticket armed");
  const body = functionBody("async function send(", "async function stopTurn(");
  const ownerBranch = blockAfter(body, "if (sent.queueItemId !== undefined) {").body;
  for (const needle of ["openTurnForTab(", "patchTabTurn(", "writeTabRun("]) {
    assert.ok(!ownerBranch.includes(needle), `the queue owner branch must not touch ${needle}`);
  }
});

test("a stopped session's idle end never enters the next send's buffer", () => {
  // 停止成功之后 agent 的 idle 结束常常晚于下一次发送的应答：它一旦进了这次缓冲，
  // waiting/started:false/抛错的应答会连同缓冲一起丢掉它，残留标记随即吞掉下一回合
  // 自己的结束，停止按钮永久留着（R-2）。
  const holdSource = earlyEventGate();
  const goalCheckAt = holdSource.indexOf("if (!isGoalEvent) return false;");
  const stopGuardAt = holdSource.indexOf("stopRequestedForSession(sessionId)");
  const staleGuardAt = holdSource.indexOf("staleIdleRef.current.some((item) => item.sessionId === sessionId)");
  const goalPushAt = holdSource.lastIndexOf("pending.buffered.push(incoming);");
  assert.ok(goalCheckAt >= 0, "only goal and end events take the buffering path");
  assert.ok(stopGuardAt > goalCheckAt, "a stop still in effect processes the end immediately");
  assert.ok(staleGuardAt > stopGuardAt, "a leftover stale marker processes the end immediately");
  assert.ok(goalPushAt > staleGuardAt, "the stop guards run before any goal event is buffered");

  // 兜底：这次发送不会重放缓冲时，丢弃前先把其中的结束送进过期标记。
  const takeBody = functionBody("function takePendingBuffer(", "function dropPending(");
  const replayAt = takeBody.indexOf("if (sendOpensTurn(sent)) return buffered;");
  const discardAt = takeBody.indexOf("discardBufferedStopEnds(buffered);");
  const filterAt = takeBody.indexOf("if (sent.queueItemId !== undefined) {");
  const emptyAt = takeBody.indexOf("return [];");
  assert.ok(replayAt >= 0, "a started response still replays the buffer as-is");
  assert.ok(discardAt > replayAt, "only buffers this send will not replay need the fallback");
  assert.ok(
    filterAt > discardAt && emptyAt > discardAt,
    "queued and unstarted responses consume the caught ends before dropping the buffer",
  );

  const dropBody = functionBody("function dropPending(", "function tabIdForSession(");
  const dropDiscardAt = dropBody.indexOf("discardBufferedStopEnds(pending.buffered);");
  const clearAt = dropBody.indexOf("pending.buffered = [];");
  assert.ok(dropDiscardAt >= 0, "a rejected send still consumes the ends it caught");
  assert.ok(clearAt > dropDiscardAt, "the fallback runs before the failed send's buffer is cleared");

  // 该会话的停止闩锁由 shim 清掉，主链的过期标记处理仍在。
  const discardBody = functionBody("function discardBufferedStopEnds(", "function takePendingBuffer(");
  assert.match(discardBody, /consumeBufferedStaleEnds\(/);
  assert.match(discardBody, /staleIdleRef\.current = consumed\.stale;/);
  assert.match(discardBody, /stopOwnerForSession\(sessionId\)/);
  assert.match(discardBody, /stopSessionId: null, latchOwner: null, stopping: false/);
  assert.match(APP_SOURCE, /if \(event\.event === "session\/end"\) \{[\s\S]*?consumeStaleIdle\(staleIdleRef\.current, event, eventEpoch\)/);

  // 行为钉：缓冲里的当前轮结束用掉标记并清闩锁；更新一轮的结束只让标记失效。
  const marker = [{ sessionId: "s-shared", epoch: 3 }];
  assert.deepEqual(
    consumeBufferedStaleEnds(marker, [{ event: "session/end", sessionId: "s-shared" }], () => 3),
    { stale: [], clearedSessionIds: ["s-shared"] },
  );
  assert.deepEqual(
    consumeBufferedStaleEnds(marker, [{ event: "session/end", sessionId: "s-shared" }], () => 4),
    { stale: [], clearedSessionIds: [] },
  );
});

test("the diff follows the session's own tab", () => {
  assert.doesNotMatch(APP_SOURCE, /setDiff\(/, "the process-wide diff setter is gone");
  assert.match(APP_SOURCE, /setDiffsByTab\(\(prev\) => noteDiffForTab\(prev, diffTab, event\.text\)\)/);
  assert.match(APP_SOURCE, /const diff = diffsByTab\[activeChat\.id\] \?\? "";/, "the pane shows the visible tab's own diff");
  const diffAt = APP_SOURCE.indexOf('if (event.event === "diff") {');
  assert.ok(diffAt >= 0, "the diff branch is still wired");
  const diffBody = blockAfter(APP_SOURCE.slice(diffAt), 'if (event.event === "diff") {').body;
  assert.match(diffBody, /const diffTab = tabIdForSession\(event\.sessionId\);/);
  assert.match(diffBody, /if \(diffTab !== undefined\) \{/, "no session id writes no tab at all");
  assert.match(diffBody, /if \(activeTabRef\.current === diffTab\) setRightTab\("diff"\);/, "a background diff never switches the pane");
});

test("a new artifact never opens or switches the right pane", () => {
  // 规格 §7.1：不为每个结果自动打开右栏；唯一打开路径是用户点卡 handleOpenArtifact。
  const createdAt = APP_SOURCE.indexOf('if (event.event === "artifact/created") {');
  assert.ok(createdAt >= 0, "the artifact/created branch is still wired");
  const createdBody = blockAfter(APP_SOURCE.slice(createdAt), 'if (event.event === "artifact/created") {').body;
  assert.doesNotMatch(createdBody, /setRightTab|setRightCollapsed/, "a created result never auto-opens the pane");
});

test("the preview keeps a raw download entry in the error state", () => {
  // 规格 §7.2：下载只需双 ID；读取/渲染失败不得移除原始下载入口。
  const downloadBody = blockAfter(APP_SOURCE, "async function downloadArtifact(): Promise<void> {").body;
  assert.match(downloadBody, /artifactId: previewArtifactId/, "download targets the current selection");
  assert.doesNotMatch(downloadBody, /previewArtifactLoaded/, "download must not depend on a loaded body");
  const start = APP_SOURCE.indexOf("<ArtifactPreview");
  const call = APP_SOURCE.slice(start, APP_SOURCE.indexOf("/>", start));
  assert.match(call, /onDownload=\{\(\) => void downloadArtifact\(\)\}/, "the download entry is not gated on a loaded body");
});

test("preview busy tracks the artifact being read", () => {
  // 快速连点两张卡：先返回的请求不得清掉后一张的 busy，避免闪现空态。
  assert.match(APP_SOURCE, /const \[artifactPreviewBusy, setArtifactPreviewBusy\] = useState<string \| null>\(null\);/);
  assert.match(APP_SOURCE, /setArtifactPreviewBusy\(\(busy\) => \(busy === artifactId \? null : busy\)\);/);
  assert.match(APP_SOURCE, /artifactPreviewBusy === previewArtifactId \?/, "only the selected artifact's own read shows busy");
});

/** 活动回合 + 一条排队中（带 `queueItemId`）的用户消息：B 还没开始执行。 */
function turnWithQueuedMessage(): Parameters<typeof AppModule.appendToken>[0] {
  return [
    { id: 1, kind: "user", text: "A 的请求" },
    { id: 2, kind: "tool", card: { key: "tool-1", name: "bash", callId: "call-1", status: "start" } },
    { id: 3, kind: "user", text: "B 的请求", queueItemId: "q-b" },
  ];
}

test("a queued user message does not split the running turn", () => {
  const items = turnWithQueuedMessage();

  // 工具面板：B 不终结 A 的段，A 仍为运行中且未切段（单工具默认收起）。
  const rows = projectToolPanels(items, { contentItems: [], connectionLost: false });
  const panels = rows.filter((row) => row.kind === "panel");
  assert.equal(panels.length, 1, "one running turn projects one panel");
  assert.equal(panels[0]?.kind === "panel" ? panels[0].panel.expanded : true, false);
  assert.equal(panels[0]?.kind === "panel" ? panels[0].panel.status : undefined, "running");
  assert.equal(panels[0]?.kind === "panel" ? panels[0].segmentFinal : true, false);
  assert.ok(rows.some((row) => row.kind === "item" && row.item.kind === "user" && row.item.id === 3), "the queued message still renders");

  // 正文：A 的流式 token 写回 A 的回合，不新开在 B 后面。
  const streamed = AppModule.appendToken(items, "输出", () => 90);
  assert.equal(streamed.length, items.length + 1);
  assert.equal(streamed[2]?.kind, "assistant", "the stream lands before the queued message");
  assert.equal(streamed.at(-1)?.kind, "user", "the queued message stays last");
  const continued = AppModule.appendToken(streamed, "续写", () => 91);
  assert.equal(continued.length, streamed.length, "a later token extends the same assistant item");
  assert.equal(continued[2]?.kind === "assistant" ? continued[2].text : "", "输出续写");

  // 思考：只保留一块，且落在 B 之前。
  const thought = AppModule.applyReasoning(items, "先想一下", false, () => 92);
  assert.equal(thought[2]?.kind, "thinking", "reasoning stays inside the running turn");
  assert.equal(thought.at(-1)?.kind, "user");
  const moreThought = AppModule.applyReasoning(thought, "再想一下", false, () => 93);
  assert.equal(
    moreThought.filter((item) => item.kind === "thinking").length,
    1,
    "a second reasoning event extends the same thinking block",
  );

  // 待办：todo_write 替换本回合那一份，不在 B 后面追加第二份。
  const todos = [{ content: "写报告", status: "pending" as const }];
  const todoItems = AppModule.upsertTodoItem(items, todos, () => 94);
  assert.equal(todoItems[2]?.kind, "todo", "the todo list lands inside the running turn");
  assert.equal(todoItems.at(-1)?.kind, "user");
  const nextTodos = [{ content: "写报告", status: "completed" as const }];
  const replaced = AppModule.upsertTodoItem(todoItems, nextTodos, () => 95);
  assert.equal(replaced.length, todoItems.length, "the next todo_write replaces this turn's list");
  assert.equal(replaced.filter((item) => item.kind === "todo").length, 1);

  // 计划卡：仍画在自己那行工具之前，不落到 B 后面。
  const planItems = AppModule.insertBeforeToolRow(
    turnWithQueuedMessage(),
    { id: 96, kind: "note", text: "计划" },
    "call-1",
  );
  assert.equal(planItems[1]?.kind, "note", "the plan card sits before its own tool row");
  assert.equal(planItems.at(-1)?.kind, "user", "the queued message stays last");
});

/** 活动回合 + 一条刚插入、`session.send` 应答还没回来的用户消息（还没有 queueItemId）。 */
function turnWithInsertedMessage(): Parameters<typeof AppModule.appendToken>[0] {
  return [
    { id: 1, kind: "user", text: "A 的请求" },
    { id: 2, kind: "tool", card: { key: "tool-1", name: "bash", callId: "call-1", status: "start" } },
    { id: 3, kind: "user", text: "B 的请求", notStarted: true },
  ];
}

test("a just-inserted user message stays inside the running turn's append window", () => {
  const items = turnWithInsertedMessage();
  // 插入时即标未启动：应答回来之前这条消息不参与「最新用户消息」的选择。
  const insertedMessage = items[2];
  assert.ok(insertedMessage?.kind === "user");
  assert.equal(isUnstartedUserItem(insertedMessage), true);
  assert.equal(latestUserItemId(items), 1);

  // 工具面板不为它切段：A 的面板仍是运行中、未切段（单工具默认收起）。
  const panels = projectToolPanels(items, { contentItems: [], connectionLost: false })
    .filter((row) => row.kind === "panel");
  assert.equal(panels.length, 1, "the inserted message does not cut the running turn's panel");
  assert.equal(panels[0]?.kind === "panel" ? panels[0].panel.expanded : true, false);
  assert.equal(panels[0]?.kind === "panel" ? panels[0].panel.status : undefined, "running");
  assert.equal(panels[0]?.kind === "panel" ? panels[0].segmentFinal : true, false);

  // 流式正文、思考、待办、计划卡与工具行都写回 A，不落到 B 后面。
  const streamed = AppModule.appendToken(items, "输出", () => 90);
  assert.equal(streamed[2]?.kind, "assistant", "the stream lands before the inserted message");
  assert.equal(streamed.at(-1)?.kind, "user", "the inserted message stays last");
  const thought = AppModule.applyReasoning(items, "先想一下", false, () => 91);
  assert.equal(thought[2]?.kind, "thinking");
  assert.equal(thought.at(-1)?.kind, "user");
  const todo = AppModule.upsertTodoItem(items, [{ content: "写报告", status: "pending" as const }], () => 92);
  assert.equal(todo[2]?.kind, "todo");
  assert.equal(todo.at(-1)?.kind, "user");
  const plan = AppModule.insertBeforeToolRow(items, { id: 93, kind: "note", text: "计划" }, "call-1");
  assert.equal(plan[1]?.kind, "note");
  assert.equal(plan.at(-1)?.kind, "user");
  const row = AppModule.insertTurnItem(items, { id: 94, kind: "note", text: "工具行" });
  assert.equal(row[2]?.id, 94);
  assert.equal(row.at(-1)?.kind, "user");

  // 标签上还没有任何已启动回合时（首条消息刚插入），写入位置仍是末尾：正文不能跑到问题前面。
  const fresh = [{ id: 3, kind: "user" as const, text: "B 的请求", notStarted: true }];
  const freshStream = AppModule.appendToken(fresh, "输出", () => 95);
  assert.equal(freshStream[0]?.kind, "user");
  assert.equal(freshStream.at(-1)?.kind, "assistant");
});

test("the sent message is unstarted until the started response clears it", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  assert.match(
    body,
    /const userMsg: ChatItem = \{ id: allocId\(\), kind: "user", text, clientMessageId, notStarted: true \};/,
    "the just-inserted message carries the unstarted marker and the generated turn anchor before the response",
  );
  const gate = blockAfter(body, "if (sendOpensTurn(sent)) {").body;
  assert.match(gate, /startUserItem\(item\)/, "only the started response clears the marker");
  assert.equal((body.match(/startUserItem\(/g) ?? []).length, 1, "send clears the marker at exactly one point");
  // 排队项真正出队：等待项与插入标记一起清掉；失败/取消保留消息但标未启动。
  const clearBody = functionBody("function clearQueueItem(", "function beginQueuedTurn(");
  assert.match(
    clearBody,
    /outcome === "started" \? startUserItem\(item\) : releaseWaitingItem\(item, false\)/,
    "a queue item that really starts drops both markers; a failed or cancelled one stays unstarted",
  );
  assert.deepEqual(
    AppModule.startUserItem({ id: 3, kind: "user", text: "B", queueItemId: "q-b", notStarted: true }),
    { id: 3, kind: "user", text: "B" },
  );
  assert.equal(isUnstartedUserItem(AppModule.startUserItem({ id: 3, kind: "user", notStarted: true })), false);
});

test("the pre-response window reads the active message for its outcome checks", () => {
  const items = [
    { id: 1, kind: "user" as const, text: "生成 report.md，并运行 `pnpm test`" },
    { id: 2, kind: "tool" as const, card: { name: "bash", command: "pnpm test", status: "end" as const, isError: false } },
    { id: 3, kind: "user" as const, text: "生成 other.md，并运行 `pnpm build`" },
  ];
  // 没有标记时原始回落会读到刚插入的那条；该标签记录的活动消息必须压过它。
  assert.equal(latestUserItemId(items), 3);
  const turnUserId = AppModule.turnUserIdFor({ activeUserId: 1 }, items);
  assert.equal(turnUserId, 1, "the tab's recorded active message wins over the inserted one");
  const checks = turnChecks(items, turnUserId);
  assert.deepEqual(checks.requiredFiles, ["report.md"]);
  assert.deepEqual(checks.requiredCommands, ["pnpm test"]);
  // 没有记录活动消息（历史标签）时回落到最后一条已启动的用户消息。
  const marked = [
    { id: 1, kind: "user" as const, text: "A" },
    { id: 2, kind: "user" as const, text: "B", notStarted: true },
  ];
  assert.equal(AppModule.turnUserIdFor({ activeUserId: null }, marked), 1);
  // readTurn 用这条规则选消息，不再直接取最后一条用户消息。
  const readBody = functionBody("const readTurn = async (", "const appendTurnNotes = (");
  assert.match(readBody, /const turnUserId = turnUserIdFor\(tabTurnOf\(tabId\), items\);/);
  assert.doesNotMatch(readBody, /latestUserItemId\(items\)/);
});

test("turn-owned rows land before a just-inserted user message", () => {
  const items = turnWithInsertedMessage();
  // 工具行、审批卡、失败/目标脚注都进本回合的写入位置，不落到排队消息后面。
  const toolRow = AppModule.insertTurnItem(items, {
    id: 90,
    kind: "tool",
    card: { key: "tool-2", name: "read", callId: "call-2", status: "start" },
  });
  assert.equal(toolRow[2]?.id, 90, "a tool row starts inside the running turn");
  assert.equal(toolRow.at(-1)?.kind, "user");
  const askRow = AppModule.insertTurnItem(items, {
    id: 91,
    kind: "ask",
    card: { approvalRequestId: "req-1", toolName: "bash" },
  });
  assert.equal(askRow[2]?.id, 91, "an approval card starts inside the running turn");
  assert.equal(askRow.at(-1)?.kind, "user");
  const noteRow = AppModule.insertTurnItem(items, { id: 92, kind: "note", text: "会话失败" });
  assert.equal(noteRow[2]?.id, 92, "a failure or goal note belongs to the running turn");
  assert.equal(noteRow.at(-1)?.kind, "user");
  // 没有排队消息时行为不变：追加到末尾。
  const plain = items.slice(0, 2);
  assert.equal(AppModule.insertTurnItem(plain, { id: 93, kind: "note", text: "脚注" }).at(-1)?.id, 93);

  // request_input 卡片同样落在排队消息之前，并把上一张没人回答的卡关掉。
  const withOpenInput: Parameters<typeof AppModule.appendOpenInputInTurn>[0] = [
    { id: 1, kind: "user", text: "A 的请求" },
    { id: 2, kind: "input", card: { question: "旧问题", sessionId: "s", state: "open" } },
    { id: 3, kind: "user", text: "B 的请求", notStarted: true },
  ];
  const withInput = AppModule.appendOpenInputInTurn(withOpenInput, 94, "新问题", "s");
  assert.equal(withInput[2]?.kind, "input", "the question card lands before the queued message");
  assert.equal(withInput.at(-1)?.kind, "user");
  assert.equal(withInput[1]?.kind === "input" ? withInput[1].card.state : "", "closed");

  // 接线：各分支都走同一插入点，没有任何一处继续追加到末尾。
  // 计数 6 = 工具行、审批、压缩、目标、失败脚注之外，再加 result_present 失败的紧凑提示
  // （Task 5 新增的真实调用点；成功结果不落行，只由 Artifact 卡展示）。
  const h = functionBody("function handleEvent(", "function turnAppendIndex(");
  assert.equal(
    (h.match(/insertTurnItem\(prev, /g) ?? []).length,
    6,
    "tool row, approval, compaction, goal, failure and result_present-failure notes share the append position",
  );
  assert.match(h, /insertTurnItem\(prev, ask\)/);
  assert.match(h, /appendOpenInputInTurn\(prev, allocId\(\), event\.question, event\.sessionId\)/);
  assert.doesNotMatch(h, /\.\.\.prev/, "no chat row is appended after a queued message");
});

test("stopping the running turn interrupts its items despite a queued message", () => {
  const items: Array<{ id: number; kind: string; interrupted?: boolean; queueItemId?: string }> = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", interrupted: false },
    { id: 3, kind: "assistant", interrupted: false },
    { id: 4, kind: "user", queueItemId: "q-b" },
  ];
  const next = interruptTurnItems(items);
  assert.equal(next[1]?.interrupted, true, "the running turn's thinking is marked interrupted");
  assert.equal(next[2]?.interrupted, true, "the running turn's answer is marked interrupted");
  assert.equal(next[3]?.kind, "user");
  assert.equal(next[3]?.interrupted, undefined, "the queued message is not a turn and stays untouched");
});

test("an owner-less queue start leaves the running tab and foreign pending alone", () => {
  // 归属消息已被取消或删除：只收等待项，不碰该标签的执行态。
  assert.deepEqual(
    AppModule.queuedTurnRunState({ running: true, waitingIds: ["q-b"] }, "q-b", false),
    { running: true, waitingIds: [] },
    "an owner-less queue start never ends a genuinely running tab",
  );
  assert.deepEqual(
    AppModule.queuedTurnRunState({ running: false, waitingIds: ["q-b"] }, "q-b", false),
    { running: false, waitingIds: [] },
  );
  // 归属消息还在：清等待项并真正开回合。
  assert.deepEqual(
    AppModule.queuedTurnRunState({ running: false, waitingIds: ["q-b"] }, "q-b", true),
    { running: true, waitingIds: [] },
  );

  // App 必须先定位归属消息，再写执行态；找不到就直接返回。
  const body = functionBody("function beginQueuedTurn(", "function failQueuedTurn(");
  const ownerAt = body.indexOf("const userId = clearQueueItem(tabId, queueItemId);");
  const stateAt = body.indexOf("queuedTurnRunState(state, queueItemId, userId !== undefined)");
  assert.ok(ownerAt >= 0, "the owner lookup is still the first step");
  assert.ok(stateAt > ownerAt, "the tab's run state is written only after the owner is known");
  assert.match(body, /if \(userId === undefined\) return;/, "an owner-less queue start never opens a turn");
  // 不能按标签删掉别的发送的 pending：那条记录只由它自己的应答清理。
  assert.doesNotMatch(body, /pendingSendsRef/, "an owner-less queue start never touches another send's pending");
  assert.match(
    functionBody("function takePendingBuffer(", "function dropPending("),
    /pendingSendsRef\.current\.get\(pending\.tabId\) === pending/,
    "a replayed response removes only its own pending",
  );
  assert.match(
    functionBody("function dropPending(", "function tabIdForSession("),
    /pendingSendsRef\.current\.get\(pending\.tabId\) === pending/,
    "a failed send drops only its own pending",
  );
  // 删除子任务 / 会话时一并清掉这些表，迟到的队列事件不会再拉回已删标签。
  assert.match(functionBody("async function removeSubtask(", "async function refreshSessions("), /pruneTabBookkeeping\(tab\.id\)/);
  assert.match(functionBody("async function removeSession(", "const blocked = sidecarDead;"), /pruneTabBookkeeping\(tab\.id\)/);
});

test("a queued message does not change the running turn outcome checks", () => {
  const items: Parameters<typeof turnChecks>[0] = [
    { id: 1, kind: "user", text: "生成 report.md，并运行 `pnpm test`" },
    { id: 2, kind: "tool", card: { name: "bash", command: "pnpm test", status: "end", isError: false } },
    { id: 3, kind: "user", text: "生成 other.md，并运行 `pnpm build`", queueItemId: "q-b" },
  ];
  // 活动用户消息是 A：文件与命令都只按 A 的文本核对。
  const checks = turnChecks(items, 1);
  assert.deepEqual(checks.requiredFiles, ["report.md"]);
  assert.deepEqual(checks.requiredCommands, ["pnpm test"]);
  // 没传活动消息时也不能读排队的 B。
  const fallback = turnChecks(items);
  assert.deepEqual(fallback.requiredFiles, ["report.md"]);
  assert.deepEqual(fallback.requiredCommands, ["pnpm test"]);
  // App 的结算把活动消息 id 交给核对，而不是只传内容视图。
  assert.match(APP_SOURCE, /turnChecks\(contentItems\(items\), turnUserId\)/);
});

test("reasoning events of different steps create separate thinking blocks in order", () => {
  const items = [{ id: 1, kind: "user" as const, text: "问题" }];
  const first = AppModule.applyReasoning(items, "第一轮想", false, () => 2, 10);
  const streamed = AppModule.appendToken(first, "第一轮正文", () => 3, 10);
  const tooled = AppModule.insertTurnItem(streamed, {
    id: 4, kind: "tool", card: { key: "k4", name: "read", status: "start", roundKey: 10 },
  });
  const second = AppModule.applyReasoning(tooled, "第二轮想", false, () => 5, 20);
  assert.equal(second.filter((item) => item.kind === "thinking").length, 2);
  assert.deepEqual(second.map((item) => item.kind), ["user", "thinking", "assistant", "tool", "thinking"]);
  assert.equal(second[1]?.kind === "thinking" ? second[1].roundKey : undefined, 10);
  assert.equal(second[4]?.kind === "thinking" ? second[4].roundKey : undefined, 20);
  const more = AppModule.applyReasoning(second, "第二轮续", false, () => 6, 20);
  assert.equal(more.filter((item) => item.kind === "thinking").length, 2, "same step keeps extending its own block");
  assert.equal(more[4]?.kind === "thinking" ? more[4].thought : "", "第二轮想第二轮续");
});

test("assistant text does not merge across steps", () => {
  const items = [{ id: 1, kind: "user" as const, text: "问题" }];
  const first = AppModule.appendToken(items, "A", () => 2, 10);
  const second = AppModule.appendToken(first, "B", () => 3, 20);
  assert.deepEqual(second.map((item) => item.kind), ["user", "assistant", "assistant"]);
  assert.equal(second[1]?.kind === "assistant" ? second[1].roundKey : undefined, 10);
  assert.equal(second[2]?.kind === "assistant" ? second[2].roundKey : undefined, 20);
  const more = AppModule.appendToken(second, "B2", () => 4, 20);
  assert.equal(more.length, 3, "the same step keeps extending its own assistant item");
  assert.equal(more[2]?.kind === "assistant" ? more[2].text : "", "BB2");
});

test("reasoning arriving after its own round's body still inserts before that body", () => {
  const items = [
    { id: 1, kind: "user" as const, text: "问题" },
    { id: 2, kind: "assistant" as const, text: "第一轮正文", roundKey: 10 },
  ];
  const next = AppModule.applyReasoning(items, "想", false, () => 3, 10);
  assert.deepEqual(next.map((item) => item.kind), ["user", "thinking", "assistant"]);
  assert.equal(next[1]?.kind === "thinking" ? next[1].roundKey : undefined, 10);
});

test("handleEvent passes roundKey from tool/start into the card", () => {
  const updates: ReturnType<typeof AppModule.insertTurnItem>[] = [];
  const setItems = (updater: (prev: Parameters<typeof AppModule.insertTurnItem>[0]) => Parameters<typeof AppModule.insertTurnItem>[0]) => {
    updates.push(updater([]));
  };
  AppModule.handleEvent(
    { event: "tool/start", name: "read", callId: "c1", roundKey: 42 } as never,
    () => 2,
    () => undefined,
    setItems,
    () => undefined,
    () => undefined,
    async () => undefined,
    { current: false },
    false,
    false,
    false,
  );
  const card = updates[0]?.[0]?.kind === "tool" ? updates[0][0].card : undefined;
  assert.equal(card?.roundKey, 42);
});

test("live result_present starts no tool card and only its failed end leaves a body-free note", () => {
  let seq = 10;
  let items: Parameters<typeof AppModule.insertTurnItem>[0] = [
    { id: 1, kind: "user", text: "生成报告", clientMessageId: "uuid-1" },
  ];
  const dispatch = (event: RpcEvent) => {
    AppModule.handleEvent(
      event,
      () => seq++,
      () => undefined,
      (updater) => { items = updater(items); },
      () => undefined,
      () => undefined,
      async () => undefined,
      { current: true },
      false,
      false,
      false,
    );
  };
  // 实时 tool/start 不写普通工具卡，参数正文从不进入对话流。
  dispatch({
    event: "tool/start",
    name: RESULT_PRESENT_TOOL,
    callId: "call-1",
    sessionId: "s1",
    clientMessageId: "uuid-1",
    roundKey: 3,
  });
  assert.equal(items.some((item) => item.kind === "tool"), false);
  // 成功结果只由 Artifact 卡展示：tool/end 静默。
  dispatch({ event: "tool/end", name: RESULT_PRESENT_TOOL, callId: "call-1", sessionId: "s1", text: "已生成结果页" });
  assert.equal(items.some((item) => item.kind === "tool"), false);
  assert.equal(items.some((item) => item.kind === "note"), false, "a successful end adds nothing");
  // 失败只留一条紧凑提示，不含参数或结果正文。
  dispatch({ event: "tool/end", name: RESULT_PRESENT_TOOL, callId: "call-2", sessionId: "s1", text: "artifact-write-failed", isError: true });
  const notes = items.filter((item) => item.kind === "note");
  assert.equal(notes.length, 1);
  assert.equal(notes[0]?.kind === "note" ? notes[0].text : "", RESULT_PRESENT_FAILURE_NOTE);
  assert.equal(JSON.stringify(items).includes("已生成结果页"), false);
  assert.equal(JSON.stringify(items).includes("完整结果正文"), false);
});

test("reasoning without roundKey keeps the single block behaviour", () => {
  const items = [{ id: 1, kind: "user" as const, text: "问题" }];
  const first = AppModule.applyReasoning(items, "想", false, () => 2);
  const second = AppModule.applyReasoning(first, "再想", false, () => 3);
  assert.equal(second.filter((item) => item.kind === "thinking").length, 1);
});

test("tool/start roundKey lands on the card", () => {
  const items = [{ id: 1, kind: "user" as const, text: "问题" }];
  const next = AppModule.insertTurnItem(items, {
    id: 2, kind: "tool", card: { key: "k2", name: "bash", status: "start", roundKey: 42 },
  });
  assert.equal(next[1]?.kind === "tool" ? next[1].card.roundKey : undefined, 42);
});

test("thinkingBefore never borrows another round's reasoning", () => {
  const items = [
    { id: 1, kind: "user" as const, text: "问题" },
    { id: 2, kind: "thinking" as const, thought: "第一轮想", interrupted: false, roundKey: 10 },
    { id: 3, kind: "assistant" as const, text: "第二轮正文", roundKey: 20 },
  ];
  assert.equal(AppModule.thinkingBefore(items, 2), undefined);
  const sameRound = [...items.slice(0, 2), { id: 4, kind: "assistant" as const, text: "第一轮正文", roundKey: 10 }];
  assert.equal(AppModule.thinkingBefore(sameRound, 2)?.id, 2);
});

test("thinkingBefore skips unstarted user items and stops at started users", () => {
  const unstartedCases = [
    { id: 3, kind: "user" as const, text: "排队中", queueItemId: "q1" },
    { id: 3, kind: "user" as const, text: "已拒发", sendRejected: true },
    { id: 3, kind: "user" as const, text: "未启动", notStarted: true },
  ];
  for (const unstarted of unstartedCases) {
    const items = [
      { id: 1, kind: "user" as const, text: "已启动" },
      { id: 2, kind: "thinking" as const, thought: "思考", interrupted: false, roundKey: 10 },
      unstarted,
      { id: 4, kind: "assistant" as const, text: "<think>重复</think>正文", roundKey: 10 },
    ];
    assert.equal(AppModule.thinkingBefore(items, 3)?.id, 2);
  }
  const withStarted = [
    { id: 1, kind: "user" as const, text: "回合一" },
    { id: 2, kind: "thinking" as const, thought: "旧思考", interrupted: false, roundKey: 10 },
    { id: 3, kind: "user" as const, text: "回合二" },
    { id: 4, kind: "assistant" as const, text: "正文", roundKey: 10 },
  ];
  assert.equal(AppModule.thinkingBefore(withStarted, 3), undefined);
});

test("thinkingBefore skips blank thinking without shadowing earlier non-blank thinking", () => {
  const onlyBlank = [
    { id: 1, kind: "user" as const, text: "问题" },
    { id: 2, kind: "thinking" as const, thought: "   ", interrupted: false, roundKey: 10 },
    { id: 3, kind: "assistant" as const, text: "<think>保留</think>正文", roundKey: 10 },
  ];
  assert.equal(AppModule.thinkingBefore(onlyBlank, 2), undefined);
  const shadowed = [
    { id: 1, kind: "user" as const, text: "问题" },
    { id: 2, kind: "thinking" as const, thought: "有效思考", interrupted: false, roundKey: 10 },
    { id: 3, kind: "thinking" as const, thought: "\n  \t", interrupted: false, roundKey: 10 },
    { id: 4, kind: "assistant" as const, text: "正文", roundKey: 10 },
  ];
  assert.equal(AppModule.thinkingBefore(shadowed, 3)?.id, 2);
});

const SKILLS_VIEW_SOURCE = readFileSync(
  new URL("../../src/client-huaanwork/SkillsView.tsx", import.meta.url),
  "utf8",
);

test("the slash catalog refresh is callable from the skills page and wired to card actions", () => {
  // 契约钉:技能页启用期间也必须能刷新 `/` 目录(不得再以 view==='main' 为门)。
  const start = APP_SOURCE.indexOf("const refreshSlashCatalog = useCallback");
  const end = APP_SOURCE.indexOf("}, [ready, sidecarDead]);", start);
  assert.ok(start >= 0 && end > start, "refreshSlashCatalog still exists");
  const block = APP_SOURCE.slice(start, end);
  assert.doesNotMatch(block, /view !== "main"/);
  assert.match(APP_SOURCE, /onInvocableChanged=\{refreshSlashCatalog\}/);
  // 下载/重复/启停等操作成功后就地刷新,不依赖视图切换。
  const callbacks = SKILLS_VIEW_SOURCE.match(/onInvocableChanged\?\.\(\)/g) ?? [];
  assert.ok(callbacks.length >= 3, "card actions refresh the slash catalog");
  const downloadStart = SKILLS_VIEW_SOURCE.indexOf("const downloadSkill");
  const downloadEnd = SKILLS_VIEW_SOURCE.indexOf("const uploadSkill", downloadStart);
  assert.ok(downloadStart >= 0 && downloadEnd > downloadStart);
  assert.match(SKILLS_VIEW_SOURCE.slice(downloadStart, downloadEnd), /onInvocableChanged\?\.\(\)/);
  // 中心与我的各用独立错误槽:中心加载失败不得画到“我的技能”。
  assert.match(SKILLS_VIEW_SOURCE, /const \[centerError, setCenterError\]/);
  assert.match(SKILLS_VIEW_SOURCE, /const \[mineError, setMineError\]/);
  assert.match(SKILLS_VIEW_SOURCE, /tab === "center" && centerError/);
  assert.match(SKILLS_VIEW_SOURCE, /tab === "mine" && mineError/);
});

test("dedupes skill success cards by draftId and keeps the same array on replay", () => {
  const event = {
    draftId: "draft-1",
    name: "daily-summary",
    text: "已保存技能 daily-summary，请在“我的技能”中启用",
  };
  const first = AppModule.upsertSkillSuccess([], event, () => 10);
  assert.equal(first.length, 1);
  assert.deepEqual(first[0], { id: 10, kind: "skill-success", ...event });

  const replay = AppModule.upsertSkillSuccess(first, event, () => 11);
  assert.equal(replay, first);
  assert.equal(replay.length, 1);

  const other = AppModule.upsertSkillSuccess(replay, { ...event, draftId: "draft-2" }, () => 12);
  assert.deepEqual(other.map((item) => item.kind), ["skill-success", "skill-success"]);
  assert.deepEqual(other.map((item) => item.id), [10, 12]);
});

test("the success card item carries only its declared fields", () => {
  // 运行期到达的是完整事件对象(带 event/sessionId);展开入参会把多余属性写进
  // ChatItem。成功卡条目只应携带声明过的五个字段。
  const fullEvent = {
    event: "skill/success",
    text: "已保存技能 daily-summary，请在“我的技能”中启用",
    draftId: "draft-1",
    name: "daily-summary",
    sessionId: "huaanwork-chat-1",
  };
  const items = AppModule.upsertSkillSuccess([], fullEvent, () => 7);
  assert.deepEqual(Object.keys(items[0]!).sort(), ["draftId", "id", "kind", "name", "text"]);
});

test("a new confirm or success card consumes older confirm cards in the same tab", () => {
  // 旧确认卡不禁用时,回看历史点「确认创建」会发 stray 同意句;已有更新草稿时
  // 点旧卡实际确认的是最新活动草稿。新卡/成功卡到达即把旧卡标记 consumed。
  const items = [
    { id: 1, kind: "user", text: "创建技能" },
    { id: 2, kind: "skill-confirm", card: { name: "old" } },
    { id: 3, kind: "skill-confirm", card: { name: "newer" }, consumed: true },
    { id: 4, kind: "skill-success", draftId: "d", name: "n", text: "t" },
  ];
  const consumed = AppModule.consumeSkillConfirmCards(items);
  assert.deepEqual(consumed.map((item) => item.consumed), [undefined, true, true, undefined]);
  assert.equal(consumed[0], items[0]);
  assert.equal(consumed[3], items[3]);
  // 无可标记时返回原数组,React 可跳过更新。
  assert.equal(AppModule.consumeSkillConfirmCards(consumed), consumed);
  const empty: Array<{ kind: string }> = [];
  assert.equal(AppModule.consumeSkillConfirmCards(empty), empty);
});

test("confirm and success handlers consume older cards and ChatRow disables them", () => {
  const confirmBlock = (() => {
    const start = APP_SOURCE.indexOf('if (event.event === "skill/confirm")');
    const end = APP_SOURCE.indexOf('if (event.event === "skill/success")', start);
    assert.ok(start >= 0 && end > start);
    return APP_SOURCE.slice(start, end);
  })();
  assert.match(confirmBlock, /consumeSkillConfirmCards\(tab\.items\)/);
  const successBlock = (() => {
    const start = APP_SOURCE.indexOf('if (event.event === "skill/success")');
    const end = APP_SOURCE.indexOf('if (event.event === "skill/notice")', start);
    assert.ok(start >= 0 && end > start);
    return APP_SOURCE.slice(start, end);
  })();
  assert.match(successBlock, /upsertSkillSuccess\(consumeSkillConfirmCards\(items\), event, allocId\)/);
  const chatRow = functionBody("function ChatRow(", "\nfunction PlanCard(");
  assert.match(chatRow, /disabled=\{item\.consumed === true\}/);
  assert.match(chatRow, /unavailable=\{hostUnavailable\}/);
  assert.match(APP_SOURCE, /const hostUnavailable = blocked \|\| hostPhase !== "ok";/);
  assert.match(APP_SOURCE, /<ChatRow[\s\S]*?hostUnavailable=\{hostUnavailable\}/);
});

test("send failure footnotes target the sending tab, not the stale active tab", () => {
  // startSkillCreationConversation 在 setActiveTab 的同一拍调 send(text, id);send 内
  // activeTab 仍是上一帧闭包。失败脚注走 noteActive 会落到切换前的旧标签,目标标签
  // 看起来「什么都没发生」。三条失败路径都必须 noteTab(chatId)。
  const body = functionBody("async function send(", "async function cancelWaiting(");
  assert.doesNotMatch(body, /noteActive\(/);
  assert.match(body, /noteTab\(chatId, error instanceof Error \? error\.message : String\(error\)\)/);
  assert.match(body, /noteTab\(chatId, sessionMintFailureNote\(/);
  assert.match(body, /noteTab\(chatId, "子任务会话尚未就绪，消息未发送。请重试。"\)/);
});

test("ChatItem carries the skill confirm card and the deduplicated success card", () => {
  assert.match(APP_SOURCE, /\| \{ id: number; kind: "skill-confirm"; card: SkillConfirmCard; consumed\?: boolean \}/);
  assert.match(APP_SOURCE, /\| \{ id: number; kind: "skill-success"; draftId: string; name: string; text: string \}/);
  // 两张卡都是独立的对话条目，渲染分支只在 ChatRow 本体里。
  const chatRow = functionBody("function ChatRow(", "\nfunction PlanCard(");
  assert.match(chatRow, /item\.kind === "skill-confirm"/);
  assert.match(chatRow, /item\.kind === "skill-success"/);
  assert.match(chatRow, /<SkillConfirmCardView/);
  assert.match(chatRow, /<SkillSuccessCard/);
});

test("skill events follow their session and keep success and notice routes separate", () => {
  const start = APP_SOURCE.indexOf('if (event.event === "skill/confirm")');
  const end = APP_SOURCE.indexOf('if (event.event === "session/queue-start")', start);
  assert.ok(start >= 0 && end > start, "the session-routed skill event branches sit before queue-start");
  const block = APP_SOURCE.slice(start, end);
  assert.match(block, /targetTabFor\(eventSessionId\)/);
  assert.doesNotMatch(block, /liveChatRef\.current/);
  assert.match(block, /setChannelItems\(\(items\) => upsertSkillSuccess\(consumeSkillConfirmCards\(items\), event, allocId\), event\.sessionId\)/);
  // skill/changed 无会话归属,必须在自动化闸门之前全局刷新(见顺序契约钉),
  // 不得混回这段会话归属分支。
  assert.doesNotMatch(block, /skill\/changed/);

  const noticeAt = block.indexOf('if (event.event === "skill/notice")');
  assert.ok(noticeAt >= 0, "the notice branch is still present");
  const notice = block.slice(noticeAt);
  assert.match(notice, /noteTab\(target, event\.text\)/);
  // 只有宿主确认取消成功的结构化终态才消费卡片;一般提示与失败 notice 不得误消费。
  assert.match(
    notice,
    /if \(event\.terminal === "cancelled"\) setChannelItems\(\(items\) => consumeSkillConfirmCards\(items\), event\.sessionId, \{ growth: false \}\);/,
  );
  assert.doesNotMatch(notice, /skill-success|upsertSkillSuccess|setView\(|event\.text\.includes/);
});

test("SkillsView refreshes on the skill signal, never on agent changes", () => {
  assert.match(APP_SOURCE, /const \[skillChangeSignal, setSkillChangeSignal\] = useState\(0\);/);
  assert.match(APP_SOURCE, /<SkillsView\s+refreshSignal=\{skillChangeSignal\}/);
  assert.match(APP_SOURCE, /initialTab=\{skillsInitialTab\}/);
  assert.match(APP_SOURCE, /onStartConversationCreate=\{startSkillCreationConversation\}/);
  // 宿主不可发送时入口禁用,与 send 的早退守卫同口径,不新开空白标签。
  assert.match(APP_SOURCE, /conversationCreateDisabled=\{sidecarDead \|\| hostPhase !== "ok"\}/);
  assert.doesNotMatch(APP_SOURCE, /<SkillsView refreshSignal=\{agentChangeSignal\}/);
});

test("the Mine conversation entry sends /create-skill from a normal tab and never consents", () => {
  assert.match(APP_SOURCE, /const SKILL_CREATION_COMMAND = "\/create-skill";/);
  const body = functionBody("function startSkillCreationConversation(", "function openMySkills(");
  // 与 newTask 相同的导航重置：historyView 优先级高于对话区且不随视图切换失效，
  // 不清则 /create-skill 进入用户看不到的标签页，输入框也被历史详情页挡掉。
  assert.match(body, /setHistoryView\(null\)/);
  assert.match(body, /setSelectedTaskId\(null\)/);
  assert.match(body, /setView\("main"\)/);
  assert.match(body, /pickPlainConversationTab/);
  assert.match(body, /const reuse = pickPlainConversationTab\(chatTabs, activeTab\);/);
  assert.match(body, /void send\(SKILL_CREATION_COMMAND, (?:reuse\.id|id)\)/);
  // 启动只开普通会话并发送预置命令：不自动启用、上传或跳过确认写盘。
  assert.doesNotMatch(body, /skill\.(upload|setEnabled|create)/);
  assert.doesNotMatch(body, /"确认"/);
});

test("the Mine conversation entry never hijacks a project-bound or pending-pick tab", () => {
  const project = { id: "project-tab", projectId: "p1", pendingPick: false };
  const pending = { id: "pending-tab", projectId: null, pendingPick: true };
  const plain = { id: "plain-tab", projectId: null, pendingPick: false };

  // 项目绑定标签发送时会懒创建项目子任务;待选项目标签还在等 chip 选择:
  // 两者都不是普通会话,“对话创建技能”不得把 /create-skill 塞进去。
  assert.equal(isPlainConversationTab(project), false);
  assert.equal(isPlainConversationTab(pending), false);
  assert.equal(isPlainConversationTab(plain), true);

  assert.equal(pickPlainConversationTab([project, pending, plain], project.id)?.id, "plain-tab");
  assert.equal(pickPlainConversationTab([project, plain], plain.id)?.id, "plain-tab");
  assert.equal(pickPlainConversationTab([project, pending], project.id), undefined);
});

test("the confirm card's actions stay on the ordinary conversation path", () => {
  assert.match(APP_SOURCE, /onSkillConsent=\{\(\) => void send\("确认"\)\}/);
  assert.match(APP_SOURCE, /onSkillCancel=\{\(\) => void send\("取消"\)\}/);
  assert.match(APP_SOURCE, /onSkillRevise=\{focusComposer\}/);
  assert.match(APP_SOURCE, /onSkillGoToMine=\{openMySkills\}/);
  // 同意回调与“对话创建技能”的启动回调不得互相串用。
  assert.doesNotMatch(APP_SOURCE, /onSkillConsent=\{startSkillCreationConversation\}/);
  assert.doesNotMatch(APP_SOURCE, /onStartConversationCreate=\{\(\) => void send\("确认"\)\}/);

  const sendBody = functionBody("async function send(", "async function cancelWaiting(");
  assert.match(sendBody, /const text = \(textOverride \?\? draft\)\.trim\(\);/);
  assert.match(sendBody, /const chatId = targetTabId \?\? activeTab;/);
  assert.match(sendBody, /if \(textOverride === undefined\) setDraft\(""\);/);
});

test("the success card's go-to-mine action selects the Mine tab without stopping the turn", () => {
  const body = functionBody("function openMySkills(", "function focusComposer(");
  assert.match(body, /setSkillsInitialTab\("mine"\)/);
  assert.match(body, /setView\("skills"\)/);
  assert.doesNotMatch(body, /session\.cancel|stopTurn|setChatTabs/);
  assert.match(APP_SOURCE, /initialTab=\{skillsInitialTab\}/);
});

test("Q4-I1: a live todo update after multi-snapshot history restore updates the latest snapshot and round gate", () => {
  const history = historyItemsFromRecords([
    { kind: "user", time: 1, text: "分步执行", clientMessageId: "uuid-1" },
    { kind: "tool-call", time: 2, name: "todo_write", callId: "t1", roundKey: 6, clientMessageId: "uuid-1", todos: [{ content: "步骤一", status: "in_progress" }] },
    { kind: "tool-result", time: 3, callId: "t1", isError: false, text: "updated" },
    { kind: "tool-call", time: 4, name: "todo_write", callId: "t2", roundKey: 10, clientMessageId: "uuid-1", todos: [{ content: "步骤一", status: "in_progress" }] },
    { kind: "tool-result", time: 5, callId: "t2", isError: false, text: "updated" },
  ]);
  let seq = 1;
  const alloc = () => seq++;
  let items: Parameters<typeof AppModule.upsertTodoItem>[0] = history.map((entry) => {
    if (entry.kind === "user") return { id: alloc(), kind: "user", text: entry.text, clientMessageId: entry.clientMessageId };
    if (entry.kind === "todo") return { id: alloc(), kind: "todo", todos: entry.todos, roundKey: entry.roundKey, clientMessageId: entry.clientMessageId };
    return { id: alloc(), kind: "note", text: entry.kind };
  });
  const turnFinalByUserId = historicalTurnFinalByUserId(items);
  const turnStart = currentTurnStart(items);
  assert.equal(currentSnapshotRoundKey(items, turnStart), 10);

  const liveUpdate = { clientMessageId: "uuid-1", roundKey: 20, todos: [{ content: "步骤一", status: "completed" as const }] };
  assert.equal(shouldApplyTodoEvent(items, turnStart, liveUpdate, currentSnapshotRoundKey(items, turnStart)), true);
  items = AppModule.upsertTodoItem(items, liveUpdate.todos, alloc, liveUpdate.roundKey, liveUpdate.clientMessageId);

  const userItem = items.find((item) => item.kind === "user");
  const model = selectProgressPanelModel({
    sessionId: "s1",
    items,
    toolRows: [],
    currentTurnClientMessageId: "uuid-1",
    turnFinal: userItem ? turnFinalByUserId[userItem.id] === true : false,
    subagents: [],
    sidecarDead: false,
    ready: true,
    sawReady: true,
    subagentConnection: "live",
  });
  assert.deepEqual(model.tasks, [{ content: "步骤一", sourceStatus: "completed", displayStatus: "completed" }]);
  assert.equal(model.completedCount, 1);
  assert.equal(currentSnapshotRoundKey(items, turnStart), 20);
  assert.equal(
    shouldApplyTodoEvent(items, turnStart, { clientMessageId: "uuid-1", roundKey: 15 }, currentSnapshotRoundKey(items, turnStart)),
    false,
    "the updated roundKey threshold rejects older late events",
  );
});

test("Q4-I3: early ordinary tool start and paired end for the pending send buffer until turn start and appear in activity", () => {
  const holdSource = earlyEventGate();
  const goalCheckAt = holdSource.indexOf("if (!isGoalEvent) return false;");
  const toolStartAt = holdSource.indexOf('if (incoming.event === "tool/start") {');
  const toolEndAt = holdSource.indexOf('if (incoming.event === "tool/end") {');
  assert.ok(toolStartAt >= 0 && toolStartAt < goalCheckAt, "ordinary tool/start is checked before isGoalEvent");
  assert.ok(toolEndAt > toolStartAt && toolEndAt < goalCheckAt, "paired tool/end is checked before isGoalEvent");

  const pending = {
    tabId: "t1",
    userId: 3,
    clientMessageId: "uuid-b",
    sessionId: "s1",
    buffered: [] as RpcEvent[],
  };
  const oldStart: RpcEvent = { event: "tool/start", name: "grep", callId: "call-old", sessionId: "s1", clientMessageId: "uuid-a", roundKey: 2 };
  const oldEnd: RpcEvent = { event: "tool/end", name: "grep", callId: "call-old", sessionId: "s1", text: "ok" };
  const earlyStart: RpcEvent = { event: "tool/start", name: "read", callId: "call-b1", sessionId: "s1", clientMessageId: "uuid-b", roundKey: 5 };
  const earlyEnd: RpcEvent = { event: "tool/end", name: "read", callId: "call-b1", sessionId: "s1", text: "readme" };

  assert.equal(AppModule.findPendingSendByClientMessageId([pending], oldStart.clientMessageId), undefined);
  assert.equal(findPendingForToolEnd([pending], oldEnd), undefined);

  assert.equal(AppModule.findPendingSendByClientMessageId([pending], earlyStart.clientMessageId), pending);
  pending.buffered.push(earlyStart);
  assert.equal(findPendingForToolEnd([pending], oldEnd), undefined, "previous-turn tool/end stays unbuffered");
  assert.equal(findPendingForToolEnd([pending], earlyEnd), pending, "paired early tool/end matches the buffered start");
  pending.buffered.push(earlyEnd);

  const replayed = takeEarlyPendingEvents({ waiting: false, started: true }, pending.buffered, "uuid-b", () => false);
  assert.deepEqual(replayed, [earlyStart, earlyEnd]);

  let seq = 10;
  const alloc = () => seq++;
  let items: Parameters<typeof AppModule.insertTurnItem>[0] = [
    { id: 1, kind: "user", text: "回合 A", clientMessageId: "uuid-a" },
    { id: 2, kind: "assistant", text: "A 结论", roundKey: 2 },
    AppModule.startUserItem({ id: 3, kind: "user" as const, text: "回合 B", clientMessageId: "uuid-b", notStarted: true }),
  ];
  for (const ev of replayed) {
    AppModule.handleEvent(
      ev,
      alloc,
      () => undefined,
      (updater) => { items = updater(items); },
      () => undefined,
      () => undefined,
      async () => undefined,
      { current: true },
      false,
      false,
      false,
    );
  }
  const toolRows = projectToolPanels(items, { contentItems: items, turnFinalByUserId: { 1: true }, connectionLost: false });
  const model = selectProgressPanelModel({
    sessionId: "s1",
    items,
    toolRows,
    currentTurnClientMessageId: "uuid-b",
    turnFinal: false,
    subagents: [],
    sidecarDead: false,
    ready: true,
    sawReady: true,
    subagentConnection: "live",
  });
  assert.equal(model.activity.length, 1);
  assert.equal(model.activity[0]?.tools[0]?.name, "read");
  assert.equal(model.activity[0]?.tools[0]?.status, "done");
});

test("Q4-I4: a delayed waiting response replays session/end and goal events after its queue-start", () => {
  const controlOf = (event: RpcEvent) => (
    (event.event === "session/queue-start" || event.event === "session/queue-fail") && event.queueItemId === "qb"
  );
  const oldEnd: RpcEvent = { event: "session/end", sessionId: "s1", ok: true };
  const queueStart: RpcEvent = { event: "session/queue-start", sessionId: "s1", tabId: "t1", queueItemId: "qb" };
  const todoEvent: RpcEvent = {
    event: "tool/start",
    name: "todo_write",
    clientMessageId: "uuid-b",
    roundKey: 5,
    sessionId: "s1",
    todos: [{ content: "等待测试", status: "in_progress" }],
  };
  const toolStart: RpcEvent = { event: "tool/start", name: "read", callId: "c1", clientMessageId: "uuid-b", roundKey: 5, sessionId: "s1" };
  const toolEnd: RpcEvent = { event: "tool/end", name: "read", callId: "c1", sessionId: "s1", text: "ok" };
  const goalRound: RpcEvent = { event: "goal/round", round: 1, sessionId: "s1" };
  const turnEnd: RpcEvent = { event: "session/end", sessionId: "s1", ok: true };
  const foreignEnd: RpcEvent = { event: "session/end", sessionId: "s-other", ok: true };

  const replayed = takeEarlyPendingEvents(
    { waiting: true, started: false, queueItemId: "qb" },
    [oldEnd, queueStart, todoEvent, toolStart, toolEnd, goalRound, foreignEnd, turnEnd],
    "uuid-b",
    controlOf,
  );
  assert.deepEqual(
    replayed,
    [queueStart, todoEvent, toolStart, toolEnd, goalRound, turnEnd],
    "only events inside this queue-start execution window for the same session replay in order",
  );

  // 端到端闭环：queue-start → todo_write → session/end 重放后，回合正常终结，未完成 todo 叠加为 interrupted。
  let items: Parameters<typeof AppModule.insertTurnItem>[0] = [
    AppModule.startUserItem({ id: 3, kind: "user" as const, text: "排队 B", clientMessageId: "uuid-b", queueItemId: "qb", notStarted: true }),
  ];
  let running = true;
  let tabs = [{ id: "t1", items, turnFinalByUserId: {} as Record<number, boolean>, turnFinalWithoutUser: false }];
  let seq = 10;
  for (const ev of [todoEvent, turnEnd]) {
    AppModule.handleEvent(
      ev,
      () => seq++,
      () => undefined,
      (updater) => { items = updater(items); tabs = [{ ...tabs[0]!, items }]; },
      (active) => { running = active; },
      () => undefined,
      async () => undefined,
      { current: true },
      true,
      false,
      false,
    );
    if (ev.event === "session/end") {
      tabs = applyTurnFinalToTabs(tabs, "t1", { kind: "session-end", ok: ev.ok, cancelled: ev.cancelled === true }, undefined, 3);
    }
  }
  assert.equal(running, false);
  const model = selectProgressPanelModel({
    sessionId: "s1",
    items: tabs[0]!.items,
    toolRows: [],
    currentTurnClientMessageId: "uuid-b",
    turnFinal: tabs[0]!.turnFinalByUserId[3] === true,
    subagents: [],
    sidecarDead: false,
    ready: true,
    sawReady: true,
    subagentConnection: "live",
  });
  assert.equal(model.tasks[0]?.displayStatus, "interrupted");
});

test("buffers goal/state and session/end for a queued turn started while goalIntermediate kept running true", () => {
  // 源码接线钉:pending 缓冲里已有同会话 queue-start 时,跳过 running-turn 守卫继续暂存终态/goal 事件;
  // 尚未收到 queue-start 时两条 running-turn 守卫仍然照常放行上一回合事件。
  const holdSource = earlyEventGate();
  const helperCallAt = holdSource.indexOf(
    "const pendingQueuedStarted = hasBufferedQueueStartForSession(pending.buffered, sessionId);",
  );
  const guardWrapAt = holdSource.indexOf("if (!pendingQueuedStarted) {");
  const sameTabGuardAt = holdSource.indexOf(
    "if (tabRunOf(pending.tabId).running && tabTurnOf(pending.tabId).sessionId === sessionId) return false;",
  );
  const crossTabGuardAt = holdSource.indexOf(
    "if (turnTab !== undefined && tabRunOf(turnTab).running && tabTurnOf(turnTab).sessionId === sessionId) return false;",
  );
  const lastPushAt = holdSource.lastIndexOf("pending.buffered.push(incoming);");
  assert.ok(helperCallAt >= 0, "holdEarlyEvent checks whether this pending send already buffered a queue-start");
  assert.ok(guardWrapAt > helperCallAt, "running-turn guards are gated on !pendingQueuedStarted");
  assert.ok(sameTabGuardAt > guardWrapAt && crossTabGuardAt > sameTabGuardAt && lastPushAt > crossTabGuardAt);

  // 行为:未收到 queue-start 时为 false(不截流上一回合);收到同会话 queue-start 后为 true;他会话仍为 false。
  const queueStart: RpcEvent = { event: "session/queue-start", sessionId: "s1", tabId: "t1", queueItemId: "qb" };
  const otherQueueStart: RpcEvent = { event: "session/queue-start", sessionId: "s2", tabId: "t2", queueItemId: "qc" };
  assert.equal(hasBufferedQueueStartForSession([], "s1"), false);
  assert.equal(hasBufferedQueueStartForSession([otherQueueStart], "s1"), false);
  assert.equal(hasBufferedQueueStartForSession([queueStart], "s1"), true);
  assert.equal(hasBufferedQueueStartForSession([queueStart], undefined), false);

  // 端到端:goalIntermediate 让前端仍 running === true,排队 B 的 queue-start/todo/goal-state/end
  // 在 waiting 应答前陆续到达并留在缓冲中;应答回来后按序重放,B 正常完成而非卡死 running。
  const todoEvent: RpcEvent = {
    event: "tool/start",
    name: "todo_write",
    clientMessageId: "uuid-b",
    roundKey: 7,
    sessionId: "s1",
    todos: [{ content: "目标收尾", status: "completed" }],
  };
  const goalComplete: RpcEvent = {
    event: "goal/state",
    sessionId: "s1",
    phase: "complete",
  };
  const turnEnd: RpcEvent = { event: "session/end", sessionId: "s1", ok: true };
  const buffered: RpcEvent[] = [queueStart, todoEvent, goalComplete, turnEnd];
  const controlOf = (event: RpcEvent) => (
    (event.event === "session/queue-start" || event.event === "session/queue-fail") && event.queueItemId === "qb"
  );
  const replayed = takeEarlyPendingEvents(
    { waiting: true, started: false, queueItemId: "qb" },
    buffered,
    "uuid-b",
    controlOf,
  );
  assert.deepEqual(replayed, [queueStart, todoEvent, goalComplete, turnEnd]);
});

test("Q4-R2-02: upsertTodoItem cross-step update preserves same-round tool panel grouping, toggle, and stale-event rejection", () => {
  // 实时路径:单 step 顺序 A(10) → todo(10) → B(10),随后 step 2 发合法 todo(20)。
  let seq = 1;
  const alloc = () => seq++;
  let items: Parameters<typeof AppModule.upsertTodoItem>[0] = [
    { id: alloc(), kind: "user", text: "分步执行", clientMessageId: "uuid-1" },
    { id: alloc(), kind: "tool", card: { key: "c1", name: "read", callId: "c1", status: "end", roundKey: 10 } },
    { id: alloc(), kind: "todo", todos: [{ content: "步骤一", status: "in_progress" }], roundKey: 10, clientMessageId: "uuid-1" },
    { id: alloc(), kind: "tool", card: { key: "c2", name: "grep", callId: "c2", status: "end", roundKey: 10 } },
  ];
  items = withToolPanelToggle(items, 2, "expand").slice();
  const project = (list: typeof items, final: boolean) => {
    const toolRows = projectToolPanels(list, {
      contentItems: list,
      turnFinalByUserId: final ? { 1: true } : undefined,
      connectionLost: false,
    });
    const model = selectProgressPanelModel({
      sessionId: "s1",
      items: list,
      toolRows,
      currentTurnClientMessageId: "uuid-1",
      turnFinal: final,
      subagents: [],
      sidecarDead: false,
      ready: true,
      sawReady: true,
      subagentConnection: "live",
    });
    return {
      mainPanels: toolRows.filter((row) => row.kind === "panel").map((row) => row.panel),
      railPanels: model.activity,
      model,
    };
  };

  const before = project(items, true);
  assert.equal(before.mainPanels.length, 1);
  assert.equal(before.mainPanels[0]?.anchorId, 2);
  assert.equal(before.mainPanels[0]?.count, 2);
  assert.equal(before.mainPanels[0]?.expanded, true);

  const turnStart = currentTurnStart(items);
  const update = { clientMessageId: "uuid-1", roundKey: 20, todos: [{ content: "步骤一", status: "completed" as const }] };
  assert.equal(shouldApplyTodoEvent(items, turnStart, update, currentSnapshotRoundKey(items, turnStart)), true);
  items = AppModule.upsertTodoItem(items, update.todos, alloc, update.roundKey, update.clientMessageId);

  const after = project(items, true);
  assert.equal(after.mainPanels.length, 1, "cross-step todo update must not split the step-1 tool panel");
  assert.equal(after.mainPanels[0]?.anchorId, 2);
  assert.equal(after.mainPanels[0]?.count, 2);
  assert.equal(after.mainPanels[0]?.expanded, true, "manual expand toggle on anchor 2 is preserved");
  assert.deepEqual(after.mainPanels[0]?.tools.map((entry) => entry.name), ["read", "grep"]);
  assert.equal(after.railPanels.length, 1);
  assert.equal(after.railPanels[0]?.anchorId, 2);
  assert.equal(after.model.completedCount, 1);
  assert.equal(currentSnapshotRoundKey(items, turnStart), 20);
  assert.equal(
    shouldApplyTodoEvent(items, turnStart, { clientMessageId: "uuid-1", roundKey: 15 }, currentSnapshotRoundKey(items, turnStart)),
    false,
    "older todo events remain rejected after updating the snapshot roundKey",
  );

  // 历史恢复后续写路径:历史包含 [tool A(10), todo(10), tool B(10)],恢复后收到实时 todo(20)。
  const history = historyItemsFromRecords([
    { kind: "user", time: 1, text: "历史续写", clientMessageId: "uuid-h" },
    { kind: "tool-call", time: 2, name: "read", callId: "h1", roundKey: 10 },
    { kind: "tool-result", time: 3, callId: "h1", isError: false, text: "ok" },
    { kind: "tool-call", time: 4, name: "todo_write", callId: "ht1", roundKey: 10, clientMessageId: "uuid-h", todos: [{ content: "历史步", status: "in_progress" }] },
    { kind: "tool-result", time: 5, callId: "ht1", isError: false, text: "updated" },
    { kind: "tool-call", time: 6, name: "grep", callId: "h2", roundKey: 10 },
    { kind: "tool-result", time: 7, callId: "h2", isError: false, text: "ok" },
  ]);
  let hSeq = 1;
  const hAlloc = () => hSeq++;
  let hItems: Parameters<typeof AppModule.upsertTodoItem>[0] = history.map((entry) => {
    if (entry.kind === "user") return { id: hAlloc(), kind: "user", text: entry.text, clientMessageId: entry.clientMessageId };
    if (entry.kind === "todo") return { id: hAlloc(), kind: "todo", todos: entry.todos, roundKey: entry.roundKey, clientMessageId: entry.clientMessageId };
    if (entry.kind === "tool") {
      const id = hAlloc();
      return {
        id,
        kind: "tool",
        card: {
          key: entry.callId ?? `${entry.name}-${id}`,
          name: entry.name,
          ...(entry.callId === undefined ? {} : { callId: entry.callId }),
          status: "end",
          ...(entry.roundKey === undefined ? {} : { roundKey: entry.roundKey }),
        },
      };
    }
    return { id: hAlloc(), kind: "note", text: entry.kind };
  });
  const hTurnStart = currentTurnStart(hItems);
  hItems = AppModule.upsertTodoItem(hItems, [{ content: "历史步", status: "completed" }], hAlloc, 20, "uuid-h");
  const hPanels = projectToolPanels(hItems, {
    contentItems: hItems,
    turnFinalByUserId: historicalTurnFinalByUserId(hItems),
    connectionLost: false,
  }).filter((row) => row.kind === "panel");
  assert.equal(hPanels.length, 1, "live todo update after history restore keeps historical step-10 tools in one panel");
  assert.deepEqual(hPanels[0]?.panel.tools.map((entry) => entry.name), ["read", "grep"]);
  assert.equal(currentSnapshotRoundKey(hItems, hTurnStart), 20);
  assert.equal(
    shouldApplyTodoEvent(hItems, hTurnStart, { clientMessageId: "uuid-h", roundKey: 15 }, currentSnapshotRoundKey(hItems, hTurnStart)),
    false,
  );
});

test("sidebar navigation routes through the expert-team dirty guard", () => {
  // 侧边栏按钮必须走 requestViewChange：直接 setView 会绕过专家团草稿确认。
  const sidebarStart = APP_SOURCE.indexOf('className="sidebar"');
  const sidebarEnd = APP_SOURCE.indexOf("</aside>", sidebarStart);
  assert.ok(sidebarStart >= 0 && sidebarEnd > sidebarStart, "sidebar block is still present");
  const sidebar = APP_SOURCE.slice(sidebarStart, sidebarEnd);
  for (const target of ["skills", "automations", "agents", "teams", "knowledge", "market"]) {
    assert.match(sidebar, new RegExp(`requestViewChange\\("${target}"\\)`), `${target} nav uses requestViewChange`);
  }
  // 同一侧边栏的「任务」与「项目子任务」列表也是离开路径：先钉住接线，再钉住处理函数内的守卫。
  assert.match(sidebar, /onClick=\{\(\) => void openFreeSession\(id\)\}/, "sidebar task list opens through openFreeSession");
  assert.match(sidebar, /onSelectSubtask=\{\(task\) => void selectSubtask\(task\)\}/, "sidebar subtask list selects through selectSubtask");

  // 守卫本体：仅在离开专家团且有未保存草稿时确认，确认后清掉脏标记。
  assert.match(APP_SOURCE, /function confirmLeaveExpertTeam\(\): boolean \{/);
  assert.match(APP_SOURCE, /if \(view !== "teams" \|\| !expertTeamDraftDirty\) return true;/);
  assert.match(APP_SOURCE, /setExpertTeamDraftDirty\(false\)/);
  assert.match(APP_SOURCE, /function requestViewChange\(next: View\): boolean \{/);
  // 新建任务也是侧边栏离开路径，同样先过守卫。
  const newTaskAt = APP_SOURCE.indexOf("function newTask()");
  assert.ok(newTaskAt >= 0, "newTask is still present");
  assert.match(APP_SOURCE.slice(newTaskAt, newTaskAt + 400), /confirmLeaveExpertTeam\(\)/);
  // 任务/子任务入口在 setView("main") 前必须调用同一守卫：删掉守卫或挪到切换之后都变红。
  for (const [start, end] of [
    ["async function openFreeSession(", "function historyToChatItems("],
    ["async function selectSubtask(", "async function renameSubtask("],
  ] as const) {
    const body = functionBody(start, end);
    const guardAt = body.indexOf("if (!confirmLeaveExpertTeam()) return;");
    const switchAt = body.indexOf('setView("main")');
    assert.ok(guardAt >= 0, `${start} consults the dirty guard`);
    assert.ok(switchAt >= 0, `${start} still switches to the main view`);
    assert.ok(guardAt < switchAt, `${start} guards before setView("main")`);
    assert.doesNotMatch(body.slice(0, guardAt), /setView\(/, `${start} does not switch views before the guard`);
  }
  // 退出登录同样会卸载主界面并清空编辑器草稿，必须在发起 auth.logout 与切换认证态之前过守卫。
  const logoutBody = functionBody("async function logout(", 'if (authPhase !== "logged-in")');
  const logoutGuardAt = logoutBody.indexOf("if (!confirmLeaveExpertTeam()) return;");
  const logoutRpcAt = logoutBody.indexOf('rpcCall("auth.logout")');
  const logoutPhaseAt = logoutBody.indexOf('setAuthPhase("logged-out")');
  assert.ok(logoutGuardAt >= 0, "logout consults the dirty guard");
  assert.ok(logoutRpcAt > logoutGuardAt, "logout guards before calling auth.logout");
  assert.ok(logoutPhaseAt > logoutGuardAt, "logout guards before switching authPhase");
  // 状态来源：专家团页把编辑器脏状态上报给 App。
  assert.match(APP_SOURCE, /const \[expertTeamDraftDirty, setExpertTeamDraftDirty\] = useState\(false\);/);
  assert.match(APP_SOURCE, /<ExpertTeamsView refreshSignal=\{expertTeamChangeSignal\} onDirtyChange=\{setExpertTeamDraftDirty\} \/>/);
});

/**
 * R3-1:出队应答 `{waiting:false, started:false, queueItemId}` 的四种时序。
 * App 的两处条件(queue owner 登记与 `takePendingBuffer` 过滤)由源码钉保证真实接线,
 * 时序本身由生产 helper(`noteSendResult`、`takeEarlyPendingEvents`、
 * `queuedTurnRunState`、`releaseWaitingItem`、`restoreQueuedModelPick`)驱动的最小
 * 接线复现:应答登记 owner 后 queue-start/queue-fail 才找得到原用户消息。
 */
function queueTimingHarness() {
  const tabId = "work-2";
  const userId = 2;
  const queueItemId = "qb";
  type TimingItem = { id: number; kind: "user"; text: string; queueItemId?: string; notStarted?: boolean };
  type TimingTab = { id: string; items: TimingItem[] };
  const tabs: TimingTab[] = [{
    id: tabId,
    items: [
      { id: 1, kind: "user", text: "上一回合" },
      { id: userId, kind: "user", text: "B", notStarted: true },
    ],
  }];
  const owners = new Map<string, AppModule.QueuedModelOwner>();
  const pending = { tabId, clientMessageId: "uuid-b", buffered: [] as RpcEvent[] };
  let run: { running: boolean; waitingIds: string[] } = { running: false, waitingIds: [] };
  // 发送时本标签已记下 m2;owner 里的 previousModelPick 才是回滚基准。
  let picks: Record<string, string> = { [tabId]: "m2" };
  let opens = 0;
  const failedReasons: string[] = [];

  const itemOf = (): TimingItem => tabs[0]!.items.find((item) => item.id === userId)!;
  const clearQueueItem = (id: string, outcome: "started" | "unstarted" = "started"): number | undefined => {
    const owner = owners.get(id);
    const scan = tabs[0]!.items.find((item) => item.queueItemId === id);
    const ownerId = owner?.userId ?? scan?.id;
    owners.delete(id);
    if (ownerId === undefined) return undefined;
    tabs[0]!.items = tabs[0]!.items.map((item) => item.queueItemId === id
      ? (outcome === "started" ? AppModule.startUserItem(item) : releaseWaitingItem(item, false))
      : item);
    return ownerId;
  };

  const beginQueuedTurn = (id: string): void => {
    const ownerId = clearQueueItem(id);
    run = AppModule.queuedTurnRunState(run, id, ownerId !== undefined);
    if (ownerId !== undefined) opens += 1;
  };

  const failQueuedTurn = (id: string, reason: string): void => {
    run = noteWaitingFailed(run, id);
    if (owners.has(id)) {
      // 与 App 的 rollbackQueuedModelPick 同序:先按快照还原 picks,再把基准交接给
      // 仍然排队的下一条(交接必须发生在 clearQueueItem 删除 owner 之前)。
      const snapshot = new Map(Array.from(owners, ([key, entry]) => [key, { ...entry }]));
      AppModule.restoreQueuedModelPick({}, owners, id);
      picks = AppModule.restoreQueuedModelPick(picks, snapshot, id);
    }
    clearQueueItem(id, "unstarted");
    failedReasons.push(reason);
  };

  const applyEvent = (event: RpcEvent): void => {
    if (event.event === "session/queue-start") {
      beginQueuedTurn(event.queueItemId);
      return;
    }
    if (event.event === "session/queue-fail") {
      failQueuedTurn(event.queueItemId, event.reason);
    }
  };

  /** 应答回来前 queue-start/fail 暂存;owner 已登记则即时处理(与 App 的闸门同序)。 */
  const deliver = (event: RpcEvent): void => {
    const control = event.event === "session/queue-start" || event.event === "session/queue-fail";
    if (control && owners.has(event.queueItemId)) {
      applyEvent(event);
      return;
    }
    pending.buffered.push(event);
  };

  const respond = (sent: { waiting: boolean; started: boolean; queueItemId?: string; sessionId?: string }): void => {
    run = noteSendResult(run, sent);
    if (sent.queueItemId !== undefined) {
      const id = sent.queueItemId;
      owners.set(id, { tabId, userId, modelId: "m2", previousModelPick: "m1" });
      tabs[0]!.items = tabs[0]!.items.map((item) => (item.id === userId ? { ...item, queueItemId: id } : item));
    } else if (!sent.started) {
      picks = AppModule.restoreModelPick(picks, tabId, "m2", "m1");
      tabs[0]!.items = tabs[0]!.items.map((item) => (item.id === userId ? { ...item, notStarted: true } : item));
    }
    if (sendOpensTurn(sent)) opens += 1;
    const buffered = pending.buffered;
    pending.buffered = [];
    const qid = sent.queueItemId;
    const replayed = sendOpensTurn(sent)
      ? buffered
      : qid !== undefined
        ? takeEarlyPendingEvents(sent, buffered, pending.clientMessageId, (event) => (
            (event.event === "session/queue-start" || event.event === "session/queue-fail")
            && event.queueItemId === qid
          ))
        : [];
    for (const event of replayed) applyEvent(event);
  };

  return {
    tabId,
    userId,
    queueItemId,
    owners,
    pending,
    respond,
    deliver,
    itemOf,
    state: () => run,
    picks: () => picks,
    opens: () => opens,
    failedReasons,
  };
}

test("R3-1: a queue start before its dequeued response replays through the owner exactly once", () => {
  const body = functionBody("async function send(", "async function stopTurn(");
  const sendAt = body.indexOf('await rpcCall<SessionSendResult>("session.send"');
  assert.ok(sendAt >= 0, "send still awaits the session.send response");
  const ownerAt = body.indexOf("if (sent.queueItemId !== undefined) {", sendAt);
  assert.ok(ownerAt > sendAt, "the queue owner registration accepts a dequeued response");
  assert.ok(
    blockAfter(body.slice(ownerAt), "if (sent.queueItemId !== undefined) {").body.includes("queueOwnersRef.current.set"),
    "the owner record is written for every queueItemId, waiting or already dequeued",
  );
  assert.doesNotMatch(body, /sent\.waiting && sent\.queueItemId !== undefined/);

  const h = queueTimingHarness();
  const queueStart: RpcEvent = { event: "session/queue-start", sessionId: "s", tabId: h.tabId, queueItemId: h.queueItemId };
  h.deliver(queueStart);
  assert.equal(h.pending.buffered.length, 1, "the early start is buffered before the response");
  assert.equal(h.opens(), 0);

  h.respond({ waiting: false, started: false, queueItemId: h.queueItemId, sessionId: "s" });
  assert.equal(h.opens(), 1, "replay opens the turn exactly once");
  assert.deepEqual(h.state(), { running: true, waitingIds: [] });
  assert.deepEqual(h.pending.buffered, []);
  assert.equal(h.itemOf().queueItemId, undefined);
  assert.equal(h.itemOf().notStarted, undefined);
});

test("R3-1: a queue start after its dequeued response is handled by the recorded owner exactly once", () => {
  const h = queueTimingHarness();
  h.respond({ waiting: false, started: false, queueItemId: h.queueItemId, sessionId: "s" });
  assert.equal(h.owners.has(h.queueItemId), true, "the dequeued response records its owner");
  assert.equal(h.opens(), 0);

  h.deliver({ event: "session/queue-start", sessionId: "s", tabId: h.tabId, queueItemId: h.queueItemId });
  assert.equal(h.opens(), 1);
  assert.deepEqual(h.state(), { running: true, waitingIds: [] });
  assert.deepEqual(h.pending.buffered, [], "a known queue item is never buffered");
});

test("R3-1: a queue fail before its dequeued response never opens a turn and rolls the pick back", () => {
  const h = queueTimingHarness();
  h.deliver({ event: "session/queue-fail", sessionId: "s", tabId: h.tabId, queueItemId: h.queueItemId, reason: "busy" });
  h.respond({ waiting: false, started: false, queueItemId: h.queueItemId, sessionId: "s" });

  assert.equal(h.opens(), 0, "a failed queue item has no turn to initialize");
  assert.deepEqual(h.state(), { running: false, waitingIds: [] });
  assert.equal(h.itemOf().queueItemId, undefined);
  assert.equal(h.itemOf().notStarted, true, "the owner exists, so the failed message is marked notStarted");
  assert.deepEqual(h.picks(), { [h.tabId]: "m1" }, "the owner's pre-send pick is restored");
  assert.deepEqual(h.failedReasons, ["busy"], "the failure reason stays visible");
});

test("R3-1: a queue fail after its dequeued response rolls back, and ordinary responses still pass", () => {
  const h = queueTimingHarness();
  h.respond({ waiting: false, started: false, queueItemId: h.queueItemId, sessionId: "s" });
  h.deliver({ event: "session/queue-fail", sessionId: "s", tabId: h.tabId, queueItemId: h.queueItemId, reason: "dequeued-fail" });

  assert.equal(h.opens(), 0);
  assert.deepEqual(h.state(), { running: false, waitingIds: [] });
  assert.equal(h.itemOf().notStarted, true);
  assert.deepEqual(h.picks(), { [h.tabId]: "m1" });
  assert.deepEqual(h.failedReasons, ["dequeued-fail"]);

  // 既有的直接开始与 waiting 应答形状不变。
  const direct = queueTimingHarness();
  direct.respond({ waiting: false, started: true, sessionId: "s" });
  assert.equal(direct.opens(), 1);
  assert.deepEqual(direct.state(), { running: true, waitingIds: [] });
  assert.deepEqual(direct.picks(), { [direct.tabId]: "m2" }, "a started send keeps its pick");

  const waiting = queueTimingHarness();
  waiting.respond({ waiting: true, started: false, queueItemId: "q-other" });
  assert.deepEqual(waiting.state(), { running: false, waitingIds: ["q-other"] });
  assert.equal(waiting.opens(), 0, "a waiting response never opens a turn");
  waiting.deliver({ event: "session/queue-start", sessionId: "s", tabId: waiting.tabId, queueItemId: "q-other" });
  assert.equal(waiting.opens(), 1);
  assert.deepEqual(waiting.state(), { running: true, waitingIds: [] });
});

test("App wires sole usePluginMarket controller, MarketView/Settings entries, and modal shortcut guard (Task 4)", () => {
  assert.match(
    APP_SOURCE,
    /const pluginMarket = usePluginMarket\(\{\s*marketVisible:\s*authed && view === "market",\s*settingsVisible:\s*authed && settingsOpen && settingsSection === "plugins",\s*\}\);/,
  );
  const openMarketMatch = APP_SOURCE.match(
    /function openPluginMarketFromSettings\(\)\s*\{[\s\S]*?\n  \}/,
  );
  assert.ok(openMarketMatch, "openPluginMarketFromSettings exists in App.tsx");
  assert.match(openMarketMatch[0], /if \(!requestViewChange\("market"\)\) return;/);
  assert.match(openMarketMatch[0], /pluginMarket\.controller\.resetBrowse\(\);/);
  assert.match(openMarketMatch[0], /setSettingsOpen\(false\);/);

  assert.match(
    APP_SOURCE,
    /<MarketView[\s\S]*?snapshot=\{pluginMarket\.snapshot\}[\s\S]*?controller=\{pluginMarket\.controller\}[\s\S]*?onOpenPluginSettings=\{\(\) => openSettings\("plugins"\)\}/,
  );
  assert.match(
    APP_SOURCE,
    /<Settings[\s\S]*?pluginMarket=\{pluginMarket\}[\s\S]*?onOpenPluginMarket=\{openPluginMarketFromSettings\}/,
  );
  assert.match(
    APP_SOURCE,
    /if \(document\.querySelector\('\[role="dialog"\]\[aria-modal="true"\]'\)\) return;/,
  );
  assert.doesNotMatch(APP_SOURCE, /PLUGIN_APPLY_FAIL|禁用后装插件并重启/);
});

test("live tool/start summaryFields land on the ToolCard and survive projection with long truncated args", () => {
  const updates: ReturnType<typeof AppModule.insertTurnItem>[] = [];
  const setItems = (updater: (prev: Parameters<typeof AppModule.insertTurnItem>[0]) => Parameters<typeof AppModule.insertTurnItem>[0]) => {
    updates.push(updater([{ id: 1, kind: "user", text: "问" }]));
  };
  AppModule.handleEvent(
    {
      event: "tool/start",
      name: "write",
      callId: "w1",
      args: `{"content":"${"x".repeat(200)}…`,
      summaryFields: { path: "/repo/src/deep/App.tsx" },
    } as never,
    () => 2, () => undefined, setItems, () => undefined, () => undefined,
    async () => undefined, { current: false }, false, false, false,
  );
  const items = updates[0] ?? [];
  const card = items[1]?.kind === "tool" ? items[1].card : undefined;
  assert.deepEqual(card?.summaryFields, { path: "/repo/src/deep/App.tsx" });
  const rows = projectToolPanels(items, { contentItems: items, connectionLost: false, cwd: "/repo" });
  const panel = rows.find((row) => row.kind === "panel");
  assert.equal(panel?.kind === "panel" ? panel.panel.tools[0]?.summary.text : "", "修改 App.tsx · src/deep");
});

test("mapHistoryRecordsToChatItems preserves summaryFields for truncated args and projects file summaries", () => {
  let next = 1;
  const items = AppModule.mapHistoryRecordsToChatItems(
    [
      { kind: "user", time: 1, text: "问" },
      {
        kind: "tool-call",
        time: 2,
        name: "write",
        callId: "w-hist",
        args: `{"content":"${"x".repeat(200)}…`,
        summaryFields: { path: "/repo/src/deep/App.tsx" },
      },
      { kind: "tool-result", time: 3, callId: "w-hist", isError: false, text: "ok" },
    ],
    () => next++,
  );
  const card = items[1]?.kind === "tool" ? items[1].card : undefined;
  assert.deepEqual(card?.summaryFields, { path: "/repo/src/deep/App.tsx" });
  const rows = projectToolPanels(items, { contentItems: items, connectionLost: false, cwd: "/repo" });
  const panel = rows.find((row) => row.kind === "panel");
  assert.equal(panel?.kind === "panel" ? panel.panel.tools[0]?.summary.text : "", "修改 App.tsx · src/deep");
});

test("session/end flag writes opt out of content growth while the failure note keeps it", () => {
  const calls: Array<{ growth?: boolean } | undefined> = [];
  const setItems = (
    updater: (prev: Parameters<typeof AppModule.insertTurnItem>[0]) => Parameters<typeof AppModule.insertTurnItem>[0],
    _sessionId?: string,
    options?: { growth?: boolean },
  ) => {
    calls.push(options);
    updater([]);
  };
  AppModule.handleEvent(
    { event: "session/end", ok: false, cancelled: false, error: "boom" } as never,
    () => 1, () => undefined, setItems, () => undefined, () => undefined,
    async () => undefined, { current: false }, false, false, false,
  );
  assert.deepEqual(calls, [{ growth: false }, { growth: false }, undefined]);
});

test("transcript content events keep default growth", () => {
  const calls: Array<{ growth?: boolean } | undefined> = [];
  const setItems = (
    updater: (prev: Parameters<typeof AppModule.insertTurnItem>[0]) => Parameters<typeof AppModule.insertTurnItem>[0],
    _sessionId?: string,
    options?: { growth?: boolean },
  ) => {
    calls.push(options);
    updater([]);
  };
  AppModule.handleEvent(
    { event: "token", text: "你好" } as never,
    () => 1, () => undefined, setItems, () => undefined, () => undefined,
    async () => undefined, { current: false }, false, false, false,
  );
  assert.deepEqual(calls, [undefined]);
});
