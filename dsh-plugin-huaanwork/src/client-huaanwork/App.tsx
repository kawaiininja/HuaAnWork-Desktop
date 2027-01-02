import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from "react";
import AccountFooter from "./AccountFooter.tsx";
import AgentConfirmCard from "./AgentConfirmCard.tsx";
import AgentsView from "./AgentsView.tsx";
import ExpertTeamsView from "./ExpertTeamsView.tsx";
import AuthGate, { type AuthStatus } from "./AuthGate.tsx";
import AutomationsView from "./AutomationsView.tsx";
import HistoryDetailPane, {
  formatSessionTime,
  type SessionDetailRecord,
  type SessionLogView,
} from "./HistoryDetailPane.tsx";
import KnowledgeBaseView, { type KnowledgeEventPayload } from "./KnowledgeBaseView.tsx";
import MarketView from "./MarketView.tsx";
import ProjectsPanel, { ProjectCreateModal, createAndOpen } from "./ProjectsPanel.tsx";
import Settings, {
  ModelChip,
  applySettingsModels,
  modelDisplayName,
  resolveSendModelId,
  type ModelEntry,
  type ModelSettingsPayload,
  type SettingsSection,
} from "./Settings.tsx";
import { usePluginMarket } from "./usePluginMarket.ts";
import {
  GUARD_MODE_LABELS,
  commitGuardMode,
  nextGuardMode,
  parseGuardMode,
  shouldConfirmFull,
  type GuardMode,
} from "./logic/guardMode.ts";
import { clampLeftWidth, clampRightWidth, resolveColumnWidths } from "./logic/columnResize.ts";
import { isOsObserverStatus } from "./logic/osObserverStatus.ts";
import {
  detectDesktopPlatform,
  humanizeKnowledgeError,
  mergeTurnCitations,
  revealFolderButtonLabel,
  type DesktopPlatform,
} from "./logic/knowledgeLogic.ts";
import WikiMarkdownView from "./WikiMarkdownView.tsx";
import AtAgentMenu from "./AtAgentMenu.tsx";
import SkillConfirmCardView from "./SkillConfirmCard.tsx";
import SkillEditorModal from "./SkillEditorModal.tsx";
import SkillSuccessCard from "./SkillSuccessCard.tsx";
import SkillSuggestionCard from "./SkillSuggestionCard.tsx";
import SlashSkillMenu from "./SlashSkillMenu.tsx";
import SkillsView from "./SkillsView.tsx";
import SubagentRunCard from "./SubagentRunCard.tsx";
import ExpertTeamRunCard, {
  expertTeamCancelKey,
  type ExpertTeamCancelRequest,
  type ExpertTeamCancelTarget,
  type ExpertTeamMemberCancelRequest,
} from "./ExpertTeamRunCard.tsx";
import type { SubagentConfirmSurface, SubagentConfirmTarget } from "./SubagentRunCard.tsx";
import {
  isReservedSlash,
  parseSlashInvoke,
  RESERVED_SKILL_NAMES,
  slashSkills,
  slashTokenAt,
  type InvocableSkillInfo,
  type SkillTab,
} from "./logic/skillsLogic.ts";
import type {
  AgentPackageConfirmCard,
  ArtifactRef,
  ExpertTeam,
  ExpertTeamCancelResult,
  ExpertTeamRun,
  ExpertTeamRunSnapshot,
  KnowledgeBaseSummaryWire,
  KnowledgeChunkCitationWire,
  KnowledgeCitationWire,
  SkillConfirmCard,
  SkillSuggestionAcceptResult,
  SkillSuggestionDismissResult,
  SkillSuggestionItem,
  SkillSuggestionListResult,
  SkillSuggestionSuppressResult,
  SubagentCancelResult,
  SubagentRunProjection,
  SubagentRunSnapshot,
  TaskArtifactSummary,
} from "./rpc-types.ts";
import {
  insertSubagentRunCard,
  isSubagentRunActive,
  parentTurnLine,
  reduceSubagentRuns,
  subagentNeedsStartTime,
  type SubagentRunEvent,
  type SubagentRunsState,
  type SubagentRunView,
} from "./logic/subagentRuns.ts";
import {
  evictedTerminalRunIdsFromSnapshot,
  insertExpertTeamRunCard,
  isExpertTeamTerminal,
  reduceExpertTeamRuns,
  shouldRemoveExpertTeamRunCard,
  type ExpertTeamRunAction,
  type ExpertTeamRunCardItem,
  type ExpertTeamRunsState,
} from "./logic/expertTeamRuns.ts";
import {
  atAgents,
  parseAtInvoke,
  type AgentListItem,
} from "./logic/agentsLogic.ts";
import {
  atExpertTeams,
  expertTeamMentionSummary,
  leadingTeamAtSlug,
  mentionKeyAction,
  parseTeamAtInvoke,
  resolveComposerMentionState,
} from "./logic/expertTeamsLogic.ts";
import {
  applyHtmlTheme,
  parseTheme,
  persistThemeMirror,
  resolveTheme,
  type ThemePref,
} from "./logic/accountStatus.ts";
import { AUTO_CONTINUE_LABEL, PLAN_CARD_NOTE, planExitNote, planModeActive } from "./logic/planConfirm.ts";
import logoUrl from "./assets/huaan-mark.png";
import {
  artifactCleanupNotice,
  bindTaskSession,
  createTask,
  listAutomations,
  listProjects,
  listTasks,
  openProject as openProjectRpc,
  projectRootName,
  renameTask,
  removeTask,
  setTaskModel,
  stopAutomation,
  type ArtifactCleanupReport,
  type AutomationInfo,
  type AutomationSchedule,
  type ProjectInfo,
  type RunSummary,
  type TaskInfo,
} from "./projects.ts";
import {
  hasGit,
  listTree,
  notifyRunFailed,
  onSidecarEvent,
  onSidecarExit,
  pickDirectory,
  rpcCall,
  setKeepAwake as invokeSetKeepAwake,
  type RpcEvent,
  type TreeNode,
} from "./api.ts";
import { createKeepAwakeDriver, shouldHoldKeepAwake } from "./logic/keepAwake.ts";
import { missedBannerView, nextMissedCount } from "./logic/missedBanner.ts";
import { parseSchedulePhrase } from "./logic/schedulePhrase.ts";
import {
  buildSessionSendParams,
  chatTabHasConversation,
  cwdWithinRoot,
  findPendingForToolEnd,
  hasBufferedQueueStartForSession,
  historyItemsFromRecords,
  isAutomationSessionId,
  isKbOrganizeSessionId,
  isSkillDiscoverySessionId,
  RESULT_PRESENT_FAILURE_NOTE,
  RESULT_PRESENT_TOOL,
  takeEarlyPendingEvents,
  unscopedSessions,
} from "./logic/sessionChannel.ts";
import { currentSnapshotRoundKey, shouldApplyTodoEvent } from "./logic/todoProjection.ts";
import { selectProgressPanelModel } from "./logic/progressPanel.ts";
import { needsSubtaskOnSend, subtaskNameFromMessage, subtaskRenamesFromTitles } from "./logic/subtaskLogic.ts";
import {
  interruptTurnItems,
  nextThinkingSteps,
  resolveThinking,
  resolveThinkingLiveById,
  shouldRenderThinking,
  thinkingStepsText,
  withThinkingToggle,
  type ThinkingSteps,
} from "./logic/thinkingPanel.ts";
import {
  appendOpenInput,
  closeOpenInputs,
  dispatchComposerSubmission,
  inputCardStatus,
  latestOpenInput,
  settleInputCard,
  type InputCard,
} from "./logic/inputCard.ts";
import {
  applyToolEnd,
  applyTurnFinalToTabs,
  currentTurnStart,
  historicalTurnFinalByUserId,
  projectToolPanels,
  runningToolName,
  toolsUnconfirmed,
  withToolPanelToggle,
  type PanelToggle,
  type TurnFinalEvent,
} from "./logic/toolPanel.ts";
import type { ToolSummaryFields } from "./logic/toolSummary.ts";
import {
  answerApprovalInTabs,
  askCardWaitsForClick,
  closeRunTabsForSession,
  hasPendingAsk,
  pickPlainConversationTab,
  resolveActiveTab,
  type ApprovalCardView,
} from "./logic/chatTabs.ts";
import { canStartStop, consumeBufferedStaleEnds, consumeStaleIdle, finishStop, isStopPending, rememberStale, sessionStopRequested, takeHeldEnds, type StopTicket, type StaleIdle } from "./logic/stopGate.ts";
import {
  isUnstartedUserItem,
  noteDiffForTab,
  noteSendResult,
  noteTurnEnded,
  noteWaitingCancelled,
  noteWaitingFailed,
  noteWaitingStarted,
  releaseWaitingItem,
  sendOpensTurn,
  sessionMintFailureNote,
  type TabRunState,
} from "./logic/concurrentTurn.ts";
import {
  HOST_UNRESPONSIVE_TEXT,
  clearFailuresInTabs,
  hostExitNotice,
  hostLivenessNotice,
  type HostLivenessPhase,
} from "./logic/hostStop.ts";
import { resolveStopSession, turnStatus } from "./logic/turnStatus.ts";
import {
  WORKSPACE_SCAN_DEPTH,
  appendOutcomeNotes,
  eventTargetTab,
  latestUserItemId,
  lookupSessionCwd,
  outcomeTargetTab,
  outcomeWorkspace,
  shouldCheckTurnOutcome,
  todoLabel,
  turnChecks,
  turnGaps,
  turnOutcomeNotes,
  type TodoEntry,
} from "./logic/outcomeCheck.ts";
import {
  INITIAL_GOAL_TURN_STATE,
  goalRoundLabel,
  goalRoundStopped,
  reduceGoalTurn,
  type GoalTurnAction,
  type GoalTurnEvent,
  type GoalTurnState,
} from "./logic/goalRound.ts";
import {
  dropRunningRunIds,
  automationResultRunFromEvent,
  automationResultRunFromSummary,
  findRunForSession,
  isRunTabLive,
  runEndNeedsFailureNotice,
  runResultNoteText,
  runTabsToRebuild,
  sessionsToSuppressAfterDelete,
  settleRunningRuns,
} from "./logic/runTabsLogic.ts";
import { reconcileStaleAutomationTabs } from "./logic/automationRunLink.ts";
import {
  applyRunEndProjection,
  insertArtifactIntoHistory,
  insertBeforeArtifactGroup,
  insertListedArtifactsIntoHistory,
  openArtifactPreview,
  projectAutomationResult,
  settleArtifactLoading,
  shouldApplyArtifactResponse,
  sortArtifactsForBackfill,
  type ArtifactErrorCardItem,
  type ArtifactGroupCardItem,
  type ArtifactLoadingCardItem,
  type ArtifactResultCardItem,
} from "./logic/artifactProjection.ts";
import {
  RESULT_ATTACHMENT_FILES,
  attachmentAsAssistant,
  type ResultAttachmentFile,
} from "./logic/runResultAttachments.ts";
import { renderResultHtml, renderResultMarkdown } from "./logic/runResultRender.ts";
import { groupProcessRows, withProcessGroupToggle } from "./logic/processGroup.ts";
import { useChatScrollFollow } from "./logic/chatScroll.ts";
import { ThinkingPanel } from "./ThinkingPanel.tsx";
import ToolPanel from "./ToolPanel.tsx";
import ProcessGroup from "./ProcessGroup.tsx";
import ProgressPanel from "./ProgressPanel.tsx";
import ResultArtifactCard from "./ResultArtifactCard.tsx";
import ArtifactPreview from "./ArtifactPreview.tsx";

/**
 * 用户对话会话 id（事件路由用）：huaanwork-chat- 旧会话与 huaanwork-<16hex digest> 新会话。
 * 注意：huaanwork-chat(-|$) 分支必须保留——它是统一前旧 chat 用户会话被识别为
 * 用户会话的唯一依据（评审 A2）；旧 huaanwork-chat-auto- 运行会话日志由 sidecar
 * 启动清扫删除，残留（清扫失败）也被下方 isAutomationSessionId 先行排除。
 * 子代理会话不匹配正则，运行期间由事件闸门抑制。
 */
function isUserSessionId(sessionId: string | undefined): boolean {
  if (typeof sessionId !== "string") return false;
  // chat 运行会话前缀 huaanwork-chat-auto- 会命中下方 huaanwork-chat(-|$) 分支，
  // 必须先按 isAutomationSessionId 排除，否则会把自动化运行会话误判为用户会话。
  if (isAutomationSessionId(sessionId)) return false;
  if (isKbOrganizeSessionId(sessionId) || isSkillDiscoverySessionId(sessionId)) return false;
  return /^(huaanwork-chat(-|$)|huaanwork-[0-9a-f]{16})/.test(sessionId);
}

type ToolCard = {
  key: string;
  name: string;
  callId?: string;
  status: "start" | "end";
  truncated?: boolean;
  /** 超长工具输出裁成头尾之后的正文，对话里直接显示。 */
  output?: string;
  /** 参数摘要（单行、限长）；实时事件与会话历史共用同一格式化规则。 */
  args?: string;
  /** bash / pwsh 的 command 参数与结果是否出错：回合结束核对「要求的命令」用。 */
  command?: string;
  isError?: boolean;
  /** 该工具已收到结果（成功或失败），面板据此区分「结果缺失」。 */
  hasResult?: boolean;
  /** 回合在工具结束前中断：不当作失败，单独标记。 */
  interrupted?: boolean;
  /** 已确定 turnFinal 的正常回合结束时仍未收到终态：面板不宣称成功或失败。 */
  unconfirmed?: boolean;
  /** 历史恢复时只有调用记录、没有可配对结果记录。 */
  resultMissing?: boolean;
  roundKey?: number;
  /** 宿主截断前提取的轻量摘要字段（规格 §3.2）；长参数 args 不可解析时折叠行仍显示文件名。 */
  summaryFields?: ToolSummaryFields;
};

/** 审批卡 = 逻辑层展示形状（answered/autoContinue/actionable）+ App 侧的原因、摘要与调用标识。 */
type AskCard = ApprovalCardView & {
  approvalRequestId: string;
  toolName: string;
  reason?: string;
  callId?: string;
  summary?: string;
};

export type ChatItem =
  | {
      id: number;
      kind: "user";
      text: string;
      /** 本次发送的持久回合锚（Host UUID / 自动化 runId）；历史回放时来自 `data.id`。 */
      clientMessageId?: string;
      /** 排队中、尚未开始执行的本次发送；由 `session.send` 的应答写回。 */
      queueItemId?: string;
      /** 本次 `session.send` 已抛错且未启动；只在本标签内标记。 */
      sendRejected?: boolean;
      /** 宿主应答 `started: false`，或排队项出队失败/被取消：这条消息没有开启回合。 */
      notStarted?: boolean;
    }
  | { id: number; kind: "assistant"; text: string; interrupted?: boolean; historical?: boolean; userToggled?: "expand" | "collapse"; groupToggled?: "expand" | "collapse"; roundKey?: number }
  | { id: number; kind: "thinking"; thought: string; interrupted: boolean; historical?: boolean; steps?: ThinkingSteps; userToggled?: "expand" | "collapse"; groupToggled?: "expand" | "collapse"; roundKey?: number }
  | { id: number; kind: "tool"; card: ToolCard; panelToggled?: "expand" | "collapse"; groupToggled?: "expand" | "collapse" }
  | { id: number; kind: "todo"; todos: TodoEntry[]; roundKey?: number; clientMessageId?: string }
  | { id: number; kind: "ask"; card: AskCard }
  | { id: number; kind: "input"; card: InputCard }
  | { id: number; kind: "attachment"; sourceText: string }
  | ArtifactResultCardItem
  | ArtifactErrorCardItem
  | ArtifactLoadingCardItem
  | ArtifactGroupCardItem
  | { id: number; kind: "agent-confirm"; card: AgentPackageConfirmCard }
  | { id: number; kind: "skill-confirm"; card: SkillConfirmCard; consumed?: boolean }
  | { id: number; kind: "skill-success"; draftId: string; name: string; text: string }
  | { id: number; kind: "subagent-run"; runId: string }
  | { id: number; kind: "expert-team-run"; teamRunId: string }
  | { id: number; kind: "note"; text: string };

type SessionRow = {
  id?: string;
  title?: string;
  createdAt?: number;
  lastTime?: number;
  cwd?: string;
  origin?: string;
  parentSession?: string;
  messageCount?: number;
  turnCount?: number;
  [key: string]: unknown;
};

type ChatTab = {
  id: string;
  label: string;
  items: ChatItem[];
  sessionFailed: boolean;
  /** 该对话绑定的项目；新建对话未选择项目时为 null。 */
  projectId: string | null;
  /** 新建对话等待选择项目：composer chip 显示「选择项目」。 */
  pendingPick: boolean;
  /** 绑定的 sidecar 会话 id；未绑定（尚未发送过消息）时由发送流程懒绑定。 */
  sessionId?: string;
  /** 绑定的子任务 id（Work 模式下侧边栏选中驱动）。 */
  taskId?: string;
  /** 自动化运行对话：由 automation/run-task 创建（单一路径），不进侧栏「任务」区（2026-11-10 owner 裁定：
   * 实时进度看自动化页、历史在运行记录里点开）；仍承载实时观察、续聊与失效对账。 */
  automationId?: string;
  /** 重启后重建的运行对话骨架：首启懒加载运行日志前为 true；加载成功后清除，加载失败则关闭该标签。 */
  runPlaceholder?: boolean;
  /** 右侧「预览」打开的结果附件（规格 §5）：选择记在标签上，换标签再回来沿用该标签上次的选择。 */
  previewFile?: ResultAttachmentFile;
  /** 右侧「预览」选中的 Artifact（Task 5）：按 id 读取，内容由预览面板渲染。 */
  previewArtifactId?: string;
  /** 右侧「预览」选中的知识引用（M1-3 Task 8）；与 Artifact / 附件预览互斥。 */
  previewKnowledge?: KnowledgeCitationWire;
  /** 每个用户消息回合是否已终结（按用户消息条目 id 归因）；面板据此区分「进行中」与「中断」。 */
  turnFinalByUserId?: Readonly<Record<number, boolean>>;
  /** 没有用户消息条目的标签（自动化运行记录等）用同一个合成回合结算。 */
  turnFinalWithoutUser?: boolean;
};

type SessionMenu = { sessionId: string; x: number; y: number };

/** 回合进度的最近一次活动种类：思考、正文、工具结果或静默。 */
type PulseKind = "reasoning" | "text" | "tool" | "quiet";

/**
 * 一条标签自己的回合身份与停止票据。另一个标签开始回合不会改动这份记录，
 * 因此 A 的停止请求在飞时 B 仍可独立发起停止。
 */
type TabTurn = {
  /** 本标签正在跟踪的会话；没有回合或回合被取消后为 null。 */
  sessionId: string | null;
  /** 本标签的回合代际：只有本标签真正开始新回合才 +1。 */
  epoch: number;
  /** 本标签活动回合的用户消息 id；终态结算落到它。 */
  activeUserId: number | null;
  /** 取消请求尚未返回。这期间的 session/end 先搁下，返回后才决定算不算用户停止。 */
  pending: StopTicket | null;
  /** 用户已停止、闩锁仍扣着的会话。 */
  stopSessionId: string | null;
  latchOwner: number | null;
  stopping: boolean;
};

const IDLE_TAB_TURN: TabTurn = {
  sessionId: null,
  epoch: 0,
  activeUserId: null,
  pending: null,
  stopSessionId: null,
  latchOwner: null,
  stopping: false,
};

/** 没有回合记录的标签按空闲处理；`waitingIds` 只在事件闭包里由发送应答追加。 */
const IDLE_TAB_RUN: TabRunState = { running: false, waitingIds: [] };

/** 自动技能发现候选列表初值（与宿主 defaultSettings.skill_discovery_enabled 默认 true 对齐）。 */
const DEFAULT_SKILL_SUGGESTION_LIST: SkillSuggestionListResult = {
  items: [],
  enabled: true,
  suppressedCount: 0,
  activeDraftSessionIds: [],
  osObserverStatus: { platform: "", state: "disabled" },
};

/**
 * `session.send` 的应答：排队只占位，`started: true` 才真正开始执行。
 * `queueItemId` 覆盖等待中与已出队待 queue-start 两种应答。
 */
type SessionSendResult = {
  queued?: boolean;
  waiting: boolean;
  started: boolean;
  sessionId?: string;
  queueItemId?: string;
};

/**
 * 一次 `session.send` 在应答回来之前的身份与早到事件。fetch 应答与 WebSocket 事件
 * 不保证先后，所以发送前先记下标签与本地消息 id，把还不能结算的事件按到达顺序暂存。
 */
type PendingSend = {
  tabId: string;
  /** 本次插入的用户消息 id；等待项与回合身份都按它回写。 */
  userId: number;
  /** 本次发送的持久回合锚；早到的 `todo_write` 只按它进入本次缓冲。 */
  clientMessageId: string;
  /** 发送前已知道的会话 id；没有它的发送无法匹配早到事件。 */
  sessionId?: string;
  /** 应答回来之前到达、尚不能结算的事件，按到达顺序。 */
  buffered: RpcEvent[];
};

type View = "main" | "skills" | "automations" | "agents" | "teams" | "knowledge" | "market";
export type RightTab = "preview" | "progress" | "files" | "diff";
type AuthPhase = "unknown" | "needs-register" | "logged-out" | "logged-in";

const SUGGESTIONS = ["修掉这个仓库里失败的测试", "解释这个仓库的整体结构", "把最近的改动整理成一次 commit"];

/** “我的技能”页“对话创建技能”的预置命令；宿主内部访谈技能名。 */
const SKILL_CREATION_COMMAND = "/create-skill";

/** 子代理 run 的初始客户端状态;reducer 只读入参,可安全共享。 */
const INITIAL_SUBAGENT_RUNS: SubagentRunsState = { revision: 0, runs: new Map(), connection: "live" };

/** 专家团运行的初始客户端状态;首个 run 事件建立 generation,snapshot 权威对账。 */
const INITIAL_EXPERT_TEAM_RUNS: ExpertTeamRunsState = { revision: 0, runs: new Map(), connection: "open" };

/** 没有会话或还没有引用时的稳定空数组：`useMemo` 依赖不能每次渲染都换引用。 */
const NO_KNOWLEDGE_CITATIONS: readonly KnowledgeCitationWire[] = [];

/** snapshot 对账失败后只重试一次(设计 D6),间隔与 WS 重连首档退避同量级。 */
const SUBAGENT_RECONCILE_RETRY_MS = 1_000;

const ICON_PROPS = {
  viewBox: "0 0 16 16",
  width: 14,
  height: 14,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.4,
  strokeLinecap: "round",
  "aria-hidden": true,
} as const;

function IconNew() {
  return (
    <svg {...ICON_PROPS}>
      <title>新建</title>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 5.4v5.2M5.4 8h5.2" />
    </svg>
  );
}

function IconSkills() {
  return (
    <svg {...ICON_PROPS} strokeLinejoin="round">
      <title>技能中心</title>
      <path d="M8 2.2l1.5 4.1 4.1 1.5-4.1 1.5L8 13.4l-1.5-4.1-4.1-1.5 4.1-1.5z" />
    </svg>
  );
}

function IconClock() {
  return (
    <svg {...ICON_PROPS}>
      <title>自动化</title>
      <circle cx="8" cy="8" r="6.2" />
      <path d="M8 4.8V8l2.4 1.4" />
    </svg>
  );
}

function IconAgent() {
  return (
    <svg {...ICON_PROPS} strokeLinejoin="round">
      <title>智能体</title>
      <rect x="3.2" y="5.6" width="9.6" height="7" rx="1.8" />
      <path d="M8 2.8v2.8M6.4 8.6v.8M9.6 8.6v.8" />
    </svg>
  );
}

function IconTeam() {
  return (
    <svg {...ICON_PROPS} strokeLinejoin="round">
      <title>专家团</title>
      <circle cx="5.4" cy="6.2" r="1.8" />
      <circle cx="10.6" cy="6.2" r="1.8" />
      <path d="M2.8 12.6c.3-1.8 1.3-2.8 2.6-2.8s2.3 1 2.6 2.8M8 12.6c.3-1.8 1.3-2.8 2.6-2.8s2.3 1 2.6 2.8" />
    </svg>
  );
}

function IconMarket() {
  return (
    <svg {...ICON_PROPS} strokeLinejoin="round">
      <title>插件市场</title>
      <path d="M2.6 6.4L4 3.2h8l1.4 3.2" />
      <path d="M2.8 6.4h10.4v5.4a1 1 0 0 1-1 1H3.8a1 1 0 0 1-1-1V6.4z" />
      <path d="M6.2 9.4v2M5.2 10.4h2" />
    </svg>
  );
}

function IconKnowledge() {
  return (
    <svg {...ICON_PROPS} strokeLinejoin="round">
      <title>知识库</title>
      <path d="M8 4.4C7 3.6 5.6 3.2 3.2 3.2v9.2c2.4 0 3.8.4 4.8 1.2 1-.8 2.4-1.2 4.8-1.2V3.2c-2.4 0-3.8.4-4.8 1.2z" />
      <path d="M8 4.4v9.2" />
    </svg>
  );
}

function IconSidebar() {
  return (
    <svg viewBox="0 0 16 16" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" aria-hidden>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6 2.5v11" />
    </svg>
  );
}

type HostLivenessBridge = {
  read(): Promise<{ phase: HostLivenessPhase; turns: number }>;
  onChange(listener: (state: { phase: HostLivenessPhase; turns: number }) => void): () => void;
  reportTurns(turns: number): void;
  requestStop(): Promise<boolean>;
};

function hostLivenessBridge(): HostLivenessBridge | undefined {
  return (window as unknown as { huaanworkHostLiveness?: HostLivenessBridge }).huaanworkHostLiveness;
}

function IconRightPane() {
  return (
    <svg viewBox="0 0 16 16" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" aria-hidden>
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M10 2.5v11" />
    </svg>
  );
}

export default function App() {
  const [view, setView] = useState<View>("main");
  /** 专家团编辑器是否有未保存草稿；侧边栏导航与新建任务离开前据此确认。 */
  const [expertTeamDraftDirty, setExpertTeamDraftDirty] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  /** 右侧面板每次启动默认收纳、不写 localStorage（仅本次会话有效）。 */
  const [rightCollapsed, setRightCollapsed] = useState(true);
  /** 三栏拖拽宽度仅本次会话有效(用户裁定 2026-11-10):不写 localStorage,重启回 240/360。 */
  const [leftWidth, setLeftWidth] = useState(240);
  const [rightWidth, setRightWidth] = useState(360);
  const [columnDragging, setColumnDragging] = useState<"left" | "right" | null>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const columnDragRef = useRef<{ side: "left" | "right"; element: HTMLDivElement; pointerId: number } | null>(null);
  const columnWidthsRef = useRef({ left: 240, right: 360 });
  useEffect(() => {
    columnWidthsRef.current = { left: leftWidth, right: rightWidth };
  }, [leftWidth, rightWidth]);
  const [rightTab, setRightTab] = useState<RightTab>("preview");
  const [workspace, setWorkspace] = useState<string | null>(null);
  const [gitWarning, setGitWarning] = useState("");
  const [chatTabs, setChatTabs] = useState<ChatTab[]>(() => [
    { id: "work-1", label: "对话", items: [], sessionFailed: false, projectId: null, pendingPick: false },
  ]);
  const [draft, setDraft] = useState("");
  const [slashCatalog, setSlashCatalog] = useState<InvocableSkillInfo[]>([]);
  const [slashCursor, setSlashCursor] = useState(0);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const [atCatalog, setAtCatalog] = useState<AgentListItem[]>([]);
  /** `@` 菜单的专家团目录：只来自 Host `expertTeam.invocableList`（已排除禁用/失效团队）。 */
  const [expertTeamCatalog, setExpertTeamCatalog] = useState<ExpertTeam[]>([]);
  /** 智能体包/目录写入事件计数：智能体页据此重拉各面板数据。 */
  const [agentChangeSignal, setAgentChangeSignal] = useState(0);
  /** 专家团定义增删改/启停事件计数：专家团页据此重拉列表。 */
  const [expertTeamChangeSignal, setExpertTeamChangeSignal] = useState(0);
  /** 技能创建/变更事件计数：技能页与 `/` 补全用它刷新，不再借用智能体信号。 */
  const [skillChangeSignal, setSkillChangeSignal] = useState(0);
  /** 知识库摘要变更事件计数：知识库页据此重拉 knowledge.list。 */
  const [knowledgeChangeSignal, setKnowledgeChangeSignal] = useState(0);
  /** 最近一条知识库事件推送：只交给知识库页并入事件列表，不写聊天条目。 */
  const [latestKnowledgeEvent, setLatestKnowledgeEvent] = useState<KnowledgeEventPayload | undefined>(undefined);
  /** 库摘要目录：composer「知识库 (N)」选择器用；`knowledge/changed` 后重拉。 */
  const [knowledgeBases, setKnowledgeBases] = useState<KnowledgeBaseSummaryWire[]>([]);
  const [knowledgeBasesLoading, setKnowledgeBasesLoading] = useState(false);
  const [knowledgeBasesError, setKnowledgeBasesError] = useState("");
  /**
   * 标签级知识库挂载选择（对齐 `modelPickByTab`）。标签还没有对话时只留在这里，
   * 随首条 `session.send` 的 `kbIds` 送出；改选失败或排队项取消时按它回滚。
   */
  const [kbPickByTab, setKbPickByTab] = useState<Readonly<Record<string, readonly string[]>>>({});
  /** 会话默认挂载表（`session.knowledge.get` 回填）；标签本地选择优先，未知时为空。 */
  const [sessionKnowledgeBySession, setSessionKnowledgeBySession] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});
  /** 已持久化或实时推送的引用，按根会话归集；渲染时再按 `clientMessageId` 配对用户回合。 */
  const [citationsBySession, setCitationsBySession] = useState<
    Readonly<Record<string, readonly KnowledgeCitationWire[]>>
  >({});
  /** 改选后的临时提示：「下一条消息生效」或写入失败原因。只对所属标签可见。 */
  const [kbMountNotice, setKbMountNotice] = useState<{ tabId: string; text: string } | null>(null);
  /** `session.knowledge.get` 的每会话递增序号：过期应答不覆盖新状态（历史重开与重连共用）。 */
  const knowledgeEpochBySessionRef = useRef<Map<string, number>>(new Map());
  /** `session.knowledge.set` 的每标签递增序号：并发改选只允许最新一次提交或回滚。 */
  const knowledgeMountSeqByTabRef = useRef<Map<string, number>>(new Map());
  /** 技能页挂载时打开的标签：“前往我的技能”置 mine，普通导航留在技能中心。 */
  const [skillsInitialTab, setSkillsInitialTab] = useState<SkillTab>("center");
  /** 侧栏“技能中心”显式导航计数：同值 initialTab 重复点击时也能让 SkillsView 落到目标页签。 */
  const [skillsNavSeq, setSkillsNavSeq] = useState(0);
  /**
   * 技能页披露卡「暂不开启」折叠态：技能页是条件渲染，状态留在 SkillsView 内会在每次切回时
   * 重置并反复重弹披露卡。这里只持有折叠偏好，披露门本身仍由宿主 disclosure-required 决定。
   */
  const [skillsDisclosureCollapsed, setSkillsDisclosureCollapsed] = useState(false);
  const [atCursor, setAtCursor] = useState(0);
  const [atIndex, setAtIndex] = useState(0);
  const [atClosed, setAtClosed] = useState(false);
  /** 差异按标签保存：有会话 id 时只写它绑定的标签，当前标签读到的是自己的那份。 */
  const [diffsByTab, setDiffsByTab] = useState<Readonly<Record<string, string>>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("model");
  const [theme, setTheme] = useState<ThemePref>("system");
  const [username, setUsername] = useState("");
  const [authPhase, setAuthPhase] = useState<AuthPhase>("unknown");
  const authed = authPhase === "logged-in";
  const [ready, setReady] = useState(false);
  const [sidecarDead, setSidecarDead] = useState(false);
  const [pluginFail, setPluginFail] = useState("");
  /** 历史会话（磁盘持久化的全部日志）：项目卡片归属分组与「任务」区未归属列表共用。 */
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  /** 设置「权限」页的 Work 公网开关镜像（composer「仅局域网」chip 用）；缺省仅局域网。 */
  const [workAllowNetwork, setWorkAllowNetwork] = useState(false);
  const [guardMode, setGuardMode] = useState<GuardMode>("ask");
  const [guardModeConfirm, setGuardModeConfirm] = useState<GuardMode | null>(null);
  const [guardModeError, setGuardModeError] = useState("");
  /** persistGuardMode 重入保护：写入进行中时忽略再次点击，避免并发 set 把 chip 回滚到旧档。 */
  const guardPersistBusy = useRef(false);
  /** Task 10：保持系统唤醒设置镜像（缺省开，与 sidecar defaultSettings 一致）。 */
  const [keepAwake, setKeepAwake] = useState(true);
  /** 上一次持有系统防睡眠断言的尝试是否失败（或该 OS 不支持）；驱动设置页静态提示。 */
  const [keepAwakeUnavailable, setKeepAwakeUnavailable] = useState(false);
  const [resumeBusy, setResumeBusy] = useState(false);
  /**
   * 每个标签的回合执行状态（`running` + 等待项）。界面读 state；事件闭包读镜像 ref，
   * 由 `writeTabRun` 同步写两处，避免同一批事件里读到上一次渲染的快照。
   */
  const [tabRuns, setTabRuns] = useState<Readonly<Record<string, TabRunState>>>({});
  const tabRunsRef = useRef<Record<string, TabRunState>>({});
  const [inputReplyPending, setInputReplyPending] = useState(false);
  const [hostPhase, setHostPhase] = useState<HostLivenessPhase>("ok");
  /**
   * 套接字关闭回调只挂载一次，读不到最新的 hostPhase；用户主动停止的标记放在
   * ref 里，close 时据此给中性脚注而不是把标签标成失败。
   */
  const hostStoppedByUserRef = useRef(false);
  /** 每个标签最近一次 reasoning 增量、正文增量或工具结果的时间。句子只由 turnStatus 算出。 */
  const [turnPulseByTab, setTurnPulseByTab] = useState<
    Readonly<Record<string, { latest: PulseKind; at: number }>>
  >({});
  const [now, setNow] = useState(() => Date.now());
  /** 子代理 run 的权威客户端投影(设计 D6–D8);UI 展开/确认态留在下方独立 state。 */
  const [subagentRuns, setSubagentRuns] = useState<SubagentRunsState>(INITIAL_SUBAGENT_RUNS);
  /** reducer 状态镜像:挂载期注册的事件闭包据此读取最新 run(取消确认、对账)。 */
  const subagentRunsRef = useRef<SubagentRunsState>(INITIAL_SUBAGENT_RUNS);
  /** 专家团运行的权威客户端投影(设计 §13.3);与子代理分属不同对账域。 */
  const [expertTeamRuns, setExpertTeamRuns] = useState<ExpertTeamRunsState>(INITIAL_EXPERT_TEAM_RUNS);
  /** reducer 状态镜像:挂载期事件闭包与对账据此读取最新 generation/运行。 */
  const expertTeamRunsRef = useRef<ExpertTeamRunsState>(INITIAL_EXPERT_TEAM_RUNS);
  const [expertTeamExpandedResults, setExpertTeamExpandedResults] = useState<Record<string, boolean>>({});
  const [expertTeamConfirming, setExpertTeamConfirming] = useState<ExpertTeamCancelTarget | null>(null);
  const [expertTeamCancelBusyByKey, setExpertTeamCancelBusyByKey] = useState<Record<string, boolean>>({});
  const [expertTeamCancelErrorByKey, setExpertTeamCancelErrorByKey] = useState<Record<string, string>>({});
  /** 对账代际:断连与 ready 都推进它,迟到的 snapshot 应答据此丢弃(设计 D6)。 */
  const reconcileEpochRef = useRef(0);
  /** Artifact 请求代际：选中会话切换时推进，迟到的摘要/正文应答据此丢弃（不牵连子代理对账）。 */
  const artifactEpochRef = useRef(0);
  /** Artifact 摘要缓存：artifact/created 与 artifact.get/list 共用，run-end 投影按 id 取。 */
  const artifactSummariesRef = useRef<Map<string, TaskArtifactSummary>>(new Map());
  /** 右栏预览已读取的摘要与正文；渲染由 Task 6 的预览组件接管。 */
  const [artifactPreview, setArtifactPreview] = useState<{
    artifactId: string;
    sessionId: string;
    artifact: TaskArtifactSummary;
    content: string;
  } | null>(null);
  const [artifactPreviewError, setArtifactPreviewError] = useState<{ artifactId: string; message: string } | null>(null);
  const [artifactPreviewBusy, setArtifactPreviewBusy] = useState<string | null>(null);
  const [expandedByRunId, setExpandedByRunId] = useState<Record<string, boolean>>({});
  const [confirmingTarget, setConfirmingTarget] = useState<SubagentConfirmTarget | null>(null);
  const [cancelBusyByRunId, setCancelBusyByRunId] = useState<Record<string, boolean>>({});
  const [cancelErrorByRunId, setCancelErrorByRunId] = useState<Record<string, string>>({});
  /**
   * 每条标签自己的回合身份与停止票据；进程里不再有唯一的回合槽。
   * 界面只看 `tabRuns`（执行态）与 `turnPulseByTab`（进度），事件闭包读这份 ref。
   */
  const tabTurnsRef = useRef<Record<string, TabTurn>>({});
  /**
   * 在飞的发送：按标签各存一份（同一标签在飞时不会二次发送）。应答回来前到达的
   * 早到事件暂存在这里，等身份写回后按原顺序重放。
   */
  const pendingSendsRef = useRef<Map<string, PendingSend>>(new Map());
  /** 每个标签最近一条 `agent/notice` 的原文：queue-fail 与它同因时不再插第二条脚注。 */
  const lastAgentNoticeRef = useRef<Record<string, string>>({});
  /**
   * 等待项与它挂的那条用户消息的对应关系。应答写回 `queueItemId` 与随后的重放
   * 在同一批同步更新里，`chatTabsRef` 这时还看不到新状态，故用这张表做权威索引。
   * 记下本次送出的模型与发送前本标签的选择：排队项未真正开始（失败或取消）时用它回滚。
   */
  const queueOwnersRef = useRef<Map<string, QueuedModelOwner>>(new Map());
  /** 目标相位 + 每回合结论闸门；状态机本身在 logic/goalRound.ts，便于脱离界面单测。 */
  const goalTurnRef = useRef<GoalTurnState>(INITIAL_GOAL_TURN_STATE);
  /** 停止票据编号：跨标签唯一，用来区分先后两次取消。 */
  const stopSeqRef = useRef(0);
  /** 停止对应的那条空闲结束。用户已经发出更新的一轮时，这条结束不能写进新消息。 */
  const staleIdleRef = useRef<StaleIdle[]>([]);
  const heldEndsRef = useRef<RpcEvent[]>([]);
  const applySidecarEventRef = useRef<(event: RpcEvent) => void>(() => {});
  const [activeTab, setActiveTab] = useState<string>("work-1");
  /** 当前标签的稳定引用：挂载期注册的事件闭包用它判断改动是否落在可见标签上。 */
  const activeTabRef = useRef(activeTab);
  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);
  useEffect(() => {
    const next = resolveActiveTab(activeTab, chatTabs);
    if (next !== activeTab) setActiveTab(next);
  }, [activeTab, chatTabs]);
  const [historyView, setHistoryView] = useState<SessionLogView | null>(null);
  const [sessionMenu, setSessionMenu] = useState<SessionMenu | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [savedModels, setSavedModels] = useState<ModelEntry[]>([]);
  const [activeModelId, setActiveModelId] = useState("");
  /** 发送区按标签记录的模型选择；未选择的标签回落到子任务模型或全局当前模型。 */
  const [modelPickByTab, setModelPickByTab] = useState<Readonly<Record<string, string>>>({});
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  /** Work 侧边栏当前选中的子任务 id（驱动高亮与主区域对话切换）。 */
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  /** 子任务载入进行态：重入保护 + 侧栏条目占位（评审 P3-5）。 */
  const [selectBusy, setSelectBusy] = useState(false);
  /** 「恢复失败」标签去重表 taskId → tabId（二轮复审 N-F）：失败标签不写 taskId，
   *  existing 判据匹配不到，没有这张表连点同一损坏子任务会堆积空标签。 */
  const failedSubtaskTabs = useRef(new Map<string, string>());
  const [automations, setAutomations] = useState<AutomationInfo[]>([]);
  const [automationRuns, setAutomationRuns] = useState<Record<string, RunSummary[]>>({});
  /** 全部项目下的子任务快照（侧栏任务区与选中项目卡片共用）。 */
  const [projectTasks, setProjectTasks] = useState<TaskInfo[]>([]);
  /**
   * 首次 `task.list` 成功后才为 true（规格 §7.2）：运行标签重建与失效对账都以
   * 这份权威快照为前提，启动并发时的空列表不是「全部已删」的证据。
   */
  const [tasksLoaded, setTasksLoaded] = useState(false);
  /** 任务请求单调序号（规格 §9.1 T3）：只提交最新一次应答，过期应答直接丢弃。 */
  const taskRequestSeq = useRef(0);
  /**
   * 在途运行按 runId 记账（run-start 加入 / run-end 只删自己的 runId）。
   * 任务级「运行中」集合由它派生：同一任务的两条并发脚本运行，任意一条结束
   * 都不会提前摘掉任务行的「停止」。
   */
  const [runningRuns, setRunningRuns] = useState<ReadonlyMap<string, { automationId: string }>>(new Map());
  /**
   * 删过运行记录后要抑制重建的会话 id（规格 §6；只在本次会话有效，重启清空）。
   * 运行标签重建 effect 把它传给 runTabsToRebuild，避免刚删掉的运行又以骨架标签回来。
   */
  const suppressedRunSessionIdsRef = useRef<Set<string>>(new Set());
  /** Task 11：运行对话停止请求在飞——state 管按钮禁用，ref 挡同一批事件里的第二次点击。 */
  const [stopRunPending, setStopRunPending] = useState(false);
  const stopRunInFlight = useRef(false);
  /** Task 11：missed 启动横幅状态——count 只在未 dismiss 时随 automation/missed 事件累积。 */
  const [missedBanner, setMissedBanner] = useState<{ count: number; dismissed: boolean }>({ count: 0, dismissed: false });
  const [projectPickerOpen, setProjectPickerOpen] = useState(false);
  /** 由侧栏触发的自动化页一次性入口意图：focus=选中项目并停在「任务」tab。 */
  const [automationEnter, setAutomationEnter] = useState<{
    mode: "create" | "focus";
    /** create 入口一律传 null（表单默认自动建同名项目）；focus 允许无归属任务。 */
    projectId: string | null;
    /** Task 13：composer 命中自然语言调度短语时的预填（一次性赋值，人工在表单里确认）。 */
    schedule?: AutomationSchedule;
    prompt?: string;
  } | null>(null);
  /** Work 右侧面板「项目」页签：当前工作区的文件树（懒加载，切工作区失效）。 */
  const [projectTree, setProjectTree] = useState<TreeNode[] | null>(null);
  const [treeError, setTreeError] = useState("");
  const treeRootRef = useRef<string | null>(null);
  const [creatingProject, setCreatingProject] = useState<{ root: string; defaultName: string } | null>(null);
  const [creatingBusy, setCreatingBusy] = useState(false);
  const [creatingError, setCreatingError] = useState("");
  const sawReady = useRef(false);
  const automationActiveRef = useRef(false);
  /** Task 11：run-end 通知要拼任务名，事件监听 effect 依赖数组是 []，用 ref 避免闭包读到旧 automations。 */
  const automationsRef = useRef<AutomationInfo[]>([]);
  /** Task 10：keep-awake 断言驱动（M4 评审 D4）。成功才提交 confirmed、失败不提交，
   * 期望比较替代 cancelled 标志；懒初始化一次，refresh 由下方 effect 驱动。 */
  const keepAwakeDriverRef = useRef<ReturnType<typeof createKeepAwakeDriver> | null>(null);
  if (keepAwakeDriverRef.current === null) {
    keepAwakeDriverRef.current = createKeepAwakeDriver(invokeSetKeepAwake, setKeepAwakeUnavailable);
  }
  const keepAwakeDriver = keepAwakeDriverRef.current;
  const activeProjectIdRef = useRef<string | null>(null);
  const workspaceRef = useRef<string | null>(null);
  /** 中立根（未归属项目的「任务」会话目录）。宿主没有只读查询，经 workspace.close 取到后缓存。 */
  const neutralRootRef = useRef<string | null>(null);
  const sessionsRef = useRef<SessionRow[]>([]);
  /** 项目列表的稳定引用：回合结束核对要按标签的 projectId 找项目根，事件闭包读不到最新 state。 */
  const projectsRef = useRef<ProjectInfo[]>([]);
  /** session.new 返回的目录。列表刷新晚于回合结束，核对先用这份。 */
  const sessionCwdRef = useRef(new Map<string, string>());
  function rememberMinted(minted: { sessionId?: string; cwd?: string }) {
    if (typeof minted.sessionId === "string" && minted.sessionId && typeof minted.cwd === "string" && minted.cwd) {
      sessionCwdRef.current.set(minted.sessionId, minted.cwd);
    }
  }
  const nextId = useRef(1);
  /** 在途发送按标签 id 记录：只挡同一标签的重入，不挡另一个标签。 */
  const sendingRef = useRef<Set<string>>(new Set());
  const inputReplyPendingRef = useRef(false);
  /** 转录内容修订计数（规格 §4.4，R4-I8）：只由活跃标签内容写入递增，开合/收拢/纯状态与后台标签不递增。 */
  const [contentRevision, setContentRevision] = useState(0);
  const noteContentGrowth = (tabId?: string) => {
    if (tabId !== undefined && tabId !== activeTabRef.current) return;
    setContentRevision((revision) => revision + 1);
  };
  const willInsertLiveRunCard = (
    parentSessionId: string,
    clientMessageId: string | undefined,
    hasCard: (items: ChatItem[]) => boolean,
  ): boolean => {
    const activeMatch = chatTabsRef.current.find(
      (tab) => tab.id === activeTabRef.current && tab.sessionId === parentSessionId,
    );
    return activeMatch !== undefined
      && clientMessageId !== undefined
      && !hasCard(activeMatch.items)
      && activeMatch.items.some(
        (item) => item.kind === "user" && (item.clientMessageId ?? String(item.id)) === clientMessageId,
      );
  };
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  /**
   * 最近一次发送或新建的标签：只用于「事件没有会话 id」时的回落标签。
   * 回合身份按标签各存一份（`tabTurnsRef`），这里不再代表唯一的回合槽。
   */
  const liveChatRef = useRef("work-1");
  const nextChatSeq = useRef(2);
  const newTaskRef = useRef<() => void>(() => undefined);
  const authPhaseRef = useRef(authPhase);
  const pullAuthStatusRef = useRef<() => void>(() => undefined);
  /** chatTabs 的稳定引用：事件回调（挂载期注册，deps 为 []）按 sessionId 查找目标标签用。 */
  const chatTabsRef = useRef<ChatTab[]>([]);

  function tabRunOf(tabId: string): TabRunState {
    return tabRunsRef.current[tabId] ?? IDLE_TAB_RUN;
  }

  /**
   * 写一个标签的回合执行状态：ref 立即生效（同一批事件读到最新值），state 触发渲染。
   * 状态没变时返回入参本身，不制造无谓的重渲染。
   */
  function writeTabRun(tabId: string, update: (prev: TabRunState) => TabRunState): void {
    const prev = tabRunOf(tabId);
    const next = update(prev);
    if (next === prev) return;
    const runs = { ...tabRunsRef.current, [tabId]: next };
    tabRunsRef.current = runs;
    setTabRuns(runs);
  }

  function tabTurnOf(tabId: string | null | undefined): TabTurn {
    const own = tabId === null || tabId === undefined ? undefined : tabTurnsRef.current[tabId];
    return own ?? IDLE_TAB_TURN;
  }

  function patchTabTurn(tabId: string, patch: Partial<TabTurn>): void {
    tabTurnsRef.current = { ...tabTurnsRef.current, [tabId]: { ...tabTurnOf(tabId), ...patch } };
  }

  /** 持有该等待项的用户消息所在标签；找不到时返回 undefined。 */
  function queueItemTab(queueItemId: string): string | undefined {
    if (!queueItemId) return undefined;
    const owner = queueOwnersRef.current.get(queueItemId);
    if (owner !== undefined) return owner.tabId;
    return chatTabsRef.current.find((tab) =>
      tab.items.some((item) => item.kind === "user" && item.queueItemId === queueItemId),
    )?.id;
  }

  /**
   * 标签被删除、子任务或会话被清理时，一并丢掉它的在途发送与排队归属。
   * 留下这些记录会让迟到的 queue-start 命中一个已不存在的标签，把执行态卡成 `running`。
   */
  function pruneTabBookkeeping(tabId: string): void {
    pendingSendsRef.current.delete(tabId);
    knowledgeMountSeqByTabRef.current.delete(tabId);
    for (const [queueItemId, owner] of queueOwnersRef.current) {
      if (owner.tabId === tabId) queueOwnersRef.current.delete(queueItemId);
    }
    // 标签不存在了，它的挂载选择与改选提示也没有归属（规格 §9.1）。
    setKbPickByTab((prev) => {
      if (!(tabId in prev)) return prev;
      const next = { ...prev };
      delete next[tabId];
      return next;
    });
    setKbMountNotice((prev) => (prev?.tabId === tabId ? null : prev));
  }

  function pendingSendOfTab(tabId: string): PendingSend | undefined {
    return pendingSendsRef.current.get(tabId);
  }

  function pendingSendOfSession(sessionId: string | undefined): PendingSend | undefined {
    if (typeof sessionId !== "string" || sessionId.length === 0) return undefined;
    for (const pending of pendingSendsRef.current.values()) {
      if (pending.sessionId === sessionId) return pending;
    }
    for (const pending of pendingSendsRef.current.values()) {
      if (
        pending.sessionId === undefined
        && pending.buffered.some((ev) => ev.event === "session/queue-start" && ev.sessionId === sessionId)
      ) {
        return pending;
      }
    }
    return undefined;
  }

  /**
   * 回合真正开始的唯一初始化点：直接 `started: true` 的应答与 `session/queue-start`
   * 都走这里。只推进本标签自己的 epoch，并记下这次的活动用户消息。
   */
  function openTurnForTab(tabId: string, sessionId: string | null, userId: number): void {
    patchTabTurn(tabId, {
      epoch: tabTurnOf(tabId).epoch + 1,
      sessionId,
      activeUserId: userId,
      stopping: false,
      stopSessionId: null,
      latchOwner: null,
    });
    // 新用户回合重新开结算窗口：上一回合的「结论已写」不能挡住这一回合。
    goalTurnRef.current = reduceGoalTurn(goalTurnRef.current, {
      kind: "turn-started",
      ...(sessionId === null ? {} : { sessionId }),
    }).state;
    const at = Date.now();
    setTurnPulseByTab((prev) => ({ ...prev, [tabId]: { latest: "quiet", at } }));
    setNow(at);
  }

  /**
   * 撤掉该等待项的等待文案；返回它挂的那条用户消息 id。
   * `outcome` 说明等待项的结局：`"started"` 是出队开始执行，消息成为活动回合；
   * `"unstarted"` 是出队失败或被用户取消，消息留在列表里但仍算未启动，
   * 不会去抢上一回合的终态与 outcome。
   */
  function clearQueueItem(
    tabId: string,
    queueItemId: string,
    outcome: "started" | "unstarted" = "started",
  ): number | undefined {
    const owner = queueOwnersRef.current.get(queueItemId);
    const scan = chatTabsRef.current
      .find((item) => item.id === tabId)
      ?.items.find((item) => item.kind === "user" && item.queueItemId === queueItemId);
    const userId = owner?.userId ?? (scan?.kind === "user" ? scan.id : undefined);
    queueOwnersRef.current.delete(queueItemId);
    if (userId === undefined) return undefined;
    setChatTabs((prev) => prev.map((candidate) => (
      candidate.id === tabId
        ? {
            ...candidate,
            items: candidate.items.map((item) => (
              item.kind === "user" && item.queueItemId === queueItemId
                ? (outcome === "started" ? startUserItem(item) : releaseWaitingItem(item, false))
                : item
            )),
          }
        : candidate
    )));
    return userId;
  }

  /**
   * 排队项没有真正开始（出队失败或被用户取消）：把这次发送记下的标签模型选择还原成发送前的值，
   * 知识库挂载选择回到发送前的落点（快照没有落盘）。两者都必须在 `clearQueueItem` 之前调用——
   * 它一删归属记录，就找不到本次送出的选择与原来的选择了。
   */
  function rollbackQueuedModelPick(queueItemId: string): void {
    const owner = queueOwnersRef.current.get(queueItemId);
    if (!owner) return;
    const owners = new Map(Array.from(queueOwnersRef.current, ([id, entry]) => [id, { ...entry }]));
    restoreQueuedModelPick({}, queueOwnersRef.current, queueItemId);
    setModelPickByTab((prev) => restoreQueuedModelPick(prev, owners, queueItemId));
    setKbPickByTab((prev) => restoreQueuedKbPick(prev, owners, queueItemId));
  }

  /**
   * 排队项出队并真正开始：先定位它挂的用户消息，找不到就只收等待项、不碰该标签的执行态，
   * 否则标签会带着 `running` 却没有可结算的会话（`session/end` 再也命不中，标签永久转圈）。
   * 找得到时才走与直接应答相同的回合初始化。
   * 该标签上别的发送的 pending 由它自己的应答清理，这里不按标签删除。
   */
  function beginQueuedTurn(tabId: string, sessionId: string, queueItemId: string): void {
    const userId = clearQueueItem(tabId, queueItemId);
    writeTabRun(tabId, (state) => queuedTurnRunState(state, queueItemId, userId !== undefined));
    if (userId === undefined) return;
    openTurnForTab(tabId, sessionId, userId);
    // 排队项出队即真正开始：宿主此时才写回首条消息的挂载快照，补拉一次权威默认表。
    void restoreSessionKnowledge(sessionId);
    // 宿主在 queue-start 之后才写回本次模型；出队后拉一次任务列表，让任务记录参与下一次解析。
    void refreshTasks();
  }

  /**
   * 排队项出队后复检失败：只去掉这条等待，不把执行中的回合改成结束。
   * 失败的那条用户消息留在列表里，但标成未启动——它没有成为回合，不能劫持上一回合的终态。
   * 宿主已经用 `agent/notice` 说过同一个原因时，只保留原来那条。
   */
  function failQueuedTurn(tabId: string, queueItemId: string, reason: string): void {
    writeTabRun(tabId, (state) => noteWaitingFailed(state, queueItemId));
    // 这一条没有开始：发送时记下的模型选择跟着撤回（模型可能正是失败原因，例如已被删除）。
    rollbackQueuedModelPick(queueItemId);
    clearQueueItem(tabId, queueItemId, "unstarted");
    if (lastAgentNoticeRef.current[tabId] === reason) {
      delete lastAgentNoticeRef.current[tabId];
      return;
    }
    noteTab(tabId, reason);
  }

  /**
   * 丢弃本次发送的缓冲之前，先把其中已经接住的停止后空闲结束送进过期标记：
   * 属于当前轮的结束用掉标记，该会话的停止闩锁随之释放；属于更新一轮的结束只让标记失效。
   * 否则残留标记会把下一回合自己的结束当成旧停止的空闲结束丢掉，停止按钮留在界面上。
   */
  function discardBufferedStopEnds(buffered: readonly RpcEvent[]): void {
    const consumed = consumeBufferedStaleEnds(
      staleIdleRef.current,
      buffered,
      (sessionId) => tabTurnOf(tabIdForSession(sessionId)).epoch,
    );
    staleIdleRef.current = consumed.stale;
    for (const sessionId of consumed.clearedSessionIds) {
      const owner = stopOwnerForSession(sessionId);
      // 只释放这个会话自己的停止闩锁：owner 可能因 pending 命中，闩锁却属于别的会话，不能顺手清掉。
      if (owner !== undefined && owner.turn.stopSessionId === sessionId) {
        patchTabTurn(owner.tabId, { stopSessionId: null, latchOwner: null, stopping: false });
      }
    }
  }

  /**
   * 取出本次发送暂存的早到事件并清掉它的 pending：直接开始的回合按原顺序全部重放；
   * 排队/已出队应答只重放 `queueItemId` 与它一致的那几条（本次排队项真的开始执行时，
   * 连带重放携带本次锚点的早到 `todo_write`，队列开始先于待办）；
   * 没启动的应答只丢弃本次缓冲。清理只针对本次记录，别的发送的 pending 不受影响。
   */
  function takePendingBuffer(pending: PendingSend, sent: SessionSendResult): RpcEvent[] {
    const buffered = pending.buffered;
    pending.buffered = [];
    if (pendingSendsRef.current.get(pending.tabId) === pending) pendingSendsRef.current.delete(pending.tabId);
    if (sendOpensTurn(sent)) return buffered;
    // 这次发送不重放缓冲：被丢掉的结束不能带走过期标记，先按当前轮次消化它们。
    discardBufferedStopEnds(buffered);
    if (sent.queueItemId !== undefined) {
      const queueItemId = sent.queueItemId;
      return takeEarlyPendingEvents(sent, buffered, pending.clientMessageId, (event) => (
        (event.event === "session/queue-start" || event.event === "session/queue-fail")
        && event.queueItemId === queueItemId
      ));
    }
    return [];
  }

  /** 本次发送失败：只丢弃它自己的 pending 与缓冲，别的发送的事件不进这份失败缓冲。 */
  function dropPending(pending: PendingSend): void {
    // 失败同样丢掉缓冲，里面的停止后空闲结束要先消化，不能留下过期标记。
    discardBufferedStopEnds(pending.buffered);
    pending.buffered = [];
    if (pendingSendsRef.current.get(pending.tabId) === pending) pendingSendsRef.current.delete(pending.tabId);
  }

  /** 会话绑定的标签；事件归属按它计算，不存在时返回 undefined。 */
  function tabIdForSession(sessionId: string | undefined): string | undefined {
    if (typeof sessionId !== "string" || sessionId.length === 0) return undefined;
    return chatTabsRef.current.find((tab) => tab.sessionId === sessionId)?.id;
  }

  /**
   * 拥有该会话回合的标签：先按绑定找，再按标签自己的回合记录找
   * （刚铸造的会话在 chatTabsRef 提交前还看不到绑定）。
   */
  function turnTabForSession(sessionId: string | undefined): string | undefined {
    const bound = tabIdForSession(sessionId);
    if (bound !== undefined) return bound;
    if (typeof sessionId !== "string" || sessionId.length === 0) return undefined;
    for (const [tabId, turn] of Object.entries(tabTurnsRef.current)) {
      if (turn.sessionId === sessionId) return tabId;
    }
    return undefined;
  }

  /** 该会话的停止票据/闩锁归属：取消在飞的标签，或已扣闩锁的标签。 */
  function stopOwnerForSession(sessionId: string | undefined): { tabId: string; turn: TabTurn } | undefined {
    if (typeof sessionId !== "string" || sessionId.length === 0) return undefined;
    for (const [tabId, turn] of Object.entries(tabTurnsRef.current)) {
      if (turn.pending?.sessionId === sessionId || turn.stopSessionId === sessionId) return { tabId, turn };
    }
    return undefined;
  }

  /** 该会话上用户已发起停止：取消在飞，或取消成功、闩锁仍扣着。 */
  function stopRequestedForSession(sessionId: string | undefined): boolean {
    const owner = stopOwnerForSession(sessionId);
    return owner !== undefined && sessionStopRequested(owner.turn.pending, owner.turn.stopSessionId, sessionId);
  }

  /** 事件把某个标签置为执行中/已结束：按会话找标签，找不到就不动任何标签。 */
  function setTurnRunningForSession(active: boolean, sessionId?: string): void {
    const tabId = turnTabForSession(sessionId);
    if (tabId === undefined) return;
    writeTabRun(tabId, (state) => {
      if (!active) return noteTurnEnded(state);
      return state.running ? state : { running: true, waitingIds: state.waitingIds };
    });
  }

  useEffect(() => {
    authPhaseRef.current = authPhase;
  }, [authPhase]);

  const activeChat = chatTabs.find((tab) => tab.id === activeTab) ?? chatTabs[0];
  /**
   * 选中会话切换时推进专用 Artifact 代际：迟到的 Artifact 摘要/正文应答不能覆盖
   * 当前预览。旧会话或旧代际的响应由 `shouldApplyArtifactResponse` 直接丢弃；
   * 共享对账代际（子代理 snapshot）不受影响。
   */
  const previewEpochSessionRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const sessionId = activeChat.sessionId;
    if (previewEpochSessionRef.current === sessionId) return;
    previewEpochSessionRef.current = sessionId;
    artifactEpochRef.current += 1;
  }, [activeChat.sessionId]);
  /** 当前标签发送时使用的模型：本标签选择 > 子任务记住的模型 > 全局当前模型。 */
  const activeTabTask = activeChat.taskId
    ? projectTasks.find((task) => task.id === activeChat.taskId)
    : undefined;
  const sendModelId = resolveSendModelId(modelPickByTab, activeChat.id, activeTabTask?.modelId, activeModelId);
  const sendModelLabel = modelDisplayName(savedModels.find((entry) => entry.id === sendModelId), "");
  /** 当前标签自己的 diff：另一个标签的 diff 留在它自己那份里，不会被这里读到。 */
  const diff = diffsByTab[activeChat.id] ?? "";
  /** 任务级「运行中」：任一在途运行属于该任务即算（任务行停止按钮与各类禁用的判据）。 */
  const runningAutomationIds = useMemo(
    () => new Set([...runningRuns.values()].map((entry) => entry.automationId)),
    [runningRuns],
  );
  /** 运行对话标签的 live 判据按 runId（同一任务的旧标签不显示「停止」）。 */
  const runningRunIds = useMemo(() => new Set(runningRuns.keys()), [runningRuns]);
  /** 任一父会话仍有非终态、非失效的 run 时共享 1 秒 tick 继续走(设计 D4/D6)。 */
  const hasAnyActiveSubagentRun = useMemo(
    () => [...subagentRuns.runs.values()].some(isSubagentRunActive),
    [subagentRuns],
  );
  /** 任一父会话仍有非终态专家团运行时共享 1 秒 tick 继续走(覆盖重开标签与 stopping 收尾间隙)。 */
  const hasAnyActiveExpertTeamRun = useMemo(
    () => [...expertTeamRuns.runs.values()].some((run) => !isExpertTeamTerminal(run)),
    [expertTeamRuns],
  );
  /** 占名额的执行中标签数：排队的标签不算，另一个标签开始回合也不改这一份。 */
  const runningTurnCount = useMemo(
    () => Object.values(tabRuns).filter((state) => state.running).length,
    [tabRuns],
  );
  const anyTabRunning = runningTurnCount > 0;
  const items = activeChat.items;
  const { chatEndRef, onChatLogScroll, scrollToBottomNow } = useChatScrollFollow({
    contentRevision,
    activeTab,
    hasContent: items.length > 0,
    chatVisible: view === "main" && !historyView,
  });
  const pendingInput = latestOpenInput(items);
  const contentView = useMemo(() => contentItems(items), [items]);
  /** 摘要相对化 cwd：会话列表/铸造 ref → 标签项目根 → 前台工作区（规格 §5.3.2，R4-I6）。 */
  const activeProjectRoot = activeChat.projectId === null
    ? undefined
    : projects.find((project) => project.id === activeChat.projectId)?.root;
  const summaryCwd = lookupSessionCwd(activeChat.sessionId, sessions, sessionCwdRef.current)
    ?? activeProjectRoot
    ?? workspace
    ?? undefined;
  /** 最终消息区把平铺工具行投影成每回合一个面板；扁平 `items` 仍是执行与核对的唯一来源。 */
  const toolRows = useMemo(() => projectToolPanels(items, {
    contentItems: contentView,
    turnFinalByUserId: activeChat.turnFinalByUserId,
    turnFinalWithoutUser: activeChat.turnFinalWithoutUser,
    connectionLost: sidecarDead,
    ...(summaryCwd === undefined ? {} : { cwd: summaryCwd }),
  }), [items, contentView, activeChat.turnFinalByUserId, activeChat.turnFinalWithoutUser, sidecarDead, summaryCwd]);
  const thinkingLiveById = useMemo(
    () => resolveThinkingLiveById({
      items,
      turnFinalByUserId: activeChat.turnFinalByUserId,
      turnFinalWithoutUser: activeChat.turnFinalWithoutUser,
      connectionLost: sidecarDead,
    }),
    [items, activeChat.turnFinalByUserId, activeChat.turnFinalWithoutUser, sidecarDead],
  );
  /** 主对话纯投影过程组（规格 §6）：右栏 progressModel 仍直接消费 toolRows。 */
  const mainRows = useMemo(() => groupProcessRows(toolRows, {
    items,
    turnFinalByUserId: activeChat.turnFinalByUserId,
    turnFinalWithoutUser: activeChat.turnFinalWithoutUser,
    connectionLost: sidecarDead,
    liveById: thinkingLiveById,
  }), [toolRows, items, activeChat.turnFinalByUserId, activeChat.turnFinalWithoutUser, sidecarDead, thinkingLiveById]);
  /**
   * 右栏进度只读当前回合：最后一条已启动用户条目的 `clientMessageId` 是唯一权威锚点，
   * 终态沿用标签自己的 `turnFinalByUserId` / `turnFinalWithoutUser` 结算。
   */
  const progressTurnStart = currentTurnStart(items);
  const progressTurnOpener = progressTurnStart > 0 ? items[progressTurnStart - 1] : undefined;
  const progressCurrentClientMessageId =
    progressTurnOpener?.kind === "user" ? progressTurnOpener.clientMessageId : undefined;
  const progressTurnFinal = progressTurnOpener === undefined
    ? activeChat.turnFinalWithoutUser === true
    : activeChat.turnFinalByUserId?.[progressTurnOpener.id] === true;
  const progressModel = useMemo(() => selectProgressPanelModel({
    sessionId: activeChat.sessionId ?? "",
    items,
    toolRows,
    currentTurnClientMessageId: progressCurrentClientMessageId,
    turnFinal: progressTurnFinal,
    subagents: [...subagentRuns.runs.values()],
    expertTeams: [...expertTeamRuns.runs.values()],
    sidecarDead,
    ready,
    sawReady: sawReady.current,
    subagentConnection: subagentRuns.connection,
  }), [
    activeChat.sessionId,
    items,
    toolRows,
    progressCurrentClientMessageId,
    progressTurnFinal,
    subagentRuns,
    expertTeamRuns,
    sidecarDead,
    ready,
  ]);
  /** 运行卡的渲染输入:共享 now 驱动全部卡片,UI 展开/确认/错误按 runId 另存。 */
  const subagentChat: SubagentChatView = {
    runs: subagentRuns.runs,
    now,
    frozenAt: subagentRuns.frozenAt,
    expandedByRunId,
    confirmingTarget,
    cancelBusyByRunId,
    cancelErrorByRunId,
    onToggleExpanded: toggleSubagentExpanded,
    onRequestCancel: (runId) => requestCancelSubagent(runId, "main"),
    onConfirmCancel: (runId) => void confirmCancelSubagent(runId),
    onDismissCancel: dismissCancelSubagent,
  };
  /** 聚合卡的渲染输入：成员 run 投影与团队 reducer 状态分属两个对账域。 */
  const expertTeamFrozenAt = expertTeamRuns.frozenAt === undefined
    ? undefined
    : Date.parse(expertTeamRuns.frozenAt);
  const expertTeamChat: ExpertTeamChatView = {
    runs: expertTeamRuns.runs,
    connection: expertTeamRuns.connection,
    ...(expertTeamFrozenAt === undefined || !Number.isFinite(expertTeamFrozenAt)
      ? {}
      : { frozenAt: expertTeamFrozenAt }),
    memberRuns: [...subagentRuns.runs.values()],
    now,
    expandedResultIds: expertTeamExpandedResults,
    confirming: expertTeamConfirming,
    cancelBusyByKey: expertTeamCancelBusyByKey,
    cancelErrorByKey: expertTeamCancelErrorByKey,
    onToggleResult: toggleExpertTeamResult,
    onRequestCancelTeam: (input) => requestCancelExpertTeam(input, "chat"),
    onRequestCancelMember: (input) => requestCancelExpertTeamMember(input, "chat"),
    onConfirmCancel: (target) => void confirmCancelExpertTeam(target),
    onDismissCancel: () => setExpertTeamConfirming(null),
    onPreviewArtifact: (artifactId) => void handleOpenArtifact(artifactId),
  };
  /**
   * 右侧预览选中的附件项（规格 §5）：选择记在标签上；标签里没有附件项时
   * （如重建后日志未含该条）回落空占位，不显示下载。
   */
  const previewAttachment = activeChat.previewFile ? items.find((item) => item.kind === "attachment") : undefined;
  const previewFile = previewAttachment ? activeChat.previewFile : undefined;
  const previewArtifactId = activeChat.previewArtifactId;
  /** 右栏知识引用预览（与 Artifact / 附件互斥，见 `withTabPreview`）。 */
  const previewKnowledge = activeChat.previewKnowledge;
  /** 当前标签选中的知识库：本地选择优先，历史重开后回落到会话默认表。 */
  const activeKbSelection = resolveTabKbIds(kbPickByTab, sessionKnowledgeBySession, activeChat);
  const kbMountHint = kbMountNotice?.tabId === activeChat.id ? kbMountNotice.text : undefined;
  /** 本会话的引用按用户回合锚点挂到该回合最后一条可见助手气泡下。 */
  const citationAnchors = useMemo(
    () => citationBarAnchors(
      contentView,
      activeChat.sessionId === undefined ? NO_KNOWLEDGE_CITATIONS : citationsBySession[activeChat.sessionId] ?? NO_KNOWLEDGE_CITATIONS,
    ),
    [contentView, activeChat.sessionId, citationsBySession],
  );
  const previewArtifactLoaded = previewArtifactId && artifactPreview?.artifactId === previewArtifactId
    ? artifactPreview
    : undefined;
  const previewArtifactFailure = previewArtifactId && artifactPreviewError?.artifactId === previewArtifactId
    ? artifactPreviewError
    : undefined;
  const previewContent = useMemo(() => {
    // 预览页不可见时不解析/渲染：token 流会持续替换 items，不能每次刷新都重算。
    if (rightTab !== "preview" || !previewAttachment || !previewFile) return undefined;
    return previewFile === RESULT_ATTACHMENT_FILES[0]
      ? renderResultMarkdown(previewAttachment.sourceText)
      : renderResultHtml(previewAttachment.sourceText);
  }, [previewAttachment, previewFile, rightTab]);
  const sessionFailed = activeChat.sessionFailed;
  /** 相位 → 展示决策；`stopped` 是中性终态，不再显示无响应与结束按钮。 */
  const hostNotice = hostLivenessNotice(hostPhase);
  /** 当前 tab 的父会话是否有活跃运行卡(设计 D4:stale 与终态都不算活跃)。 */
  const hasActiveChild = activeChat.sessionId !== undefined
    && [...subagentRuns.runs.values()].some(
      (run) => run.parentSessionId === activeChat.sessionId && isSubagentRunActive(run),
    );
  const unconfirmedTools = toolsUnconfirmed(items, sidecarDead);
  /** 当前标签自己的执行态与进度；另一个标签的回合不影响这一标签的句子。 */
  const activeTabRunning = tabRuns[activeChat.id]?.running === true;
  const activePulse = turnPulseByTab[activeChat.id];
  const showTurnLine = hasActiveChild || unconfirmedTools || activeTabRunning;
  const turnLine = parentTurnLine({
    hasActiveChild,
    toolsUnconfirmed: unconfirmedTools,
    current: turnStatus({
      latest: activePulse?.latest ?? "quiet",
      runningTool: runningToolName(items, sidecarDead),
      toolsUnconfirmed: unconfirmedTools,
      quietMs: Math.max(0, now - (activePulse?.at ?? now)),
    }),
  });
  const slashToken = slashTokenAt(draft, slashCursor);
  const slashOpen = Boolean(slashToken && !isReservedSlash(slashToken.query) && !slashClosed);
  const slashMatches = slashOpen ? slashSkills(slashCatalog, slashToken?.query ?? "").slice(0, 8) : [];

  const slashTokenKey = `${slashToken?.start ?? ""}:${slashToken?.query ?? ""}`;
  useEffect(() => {
    setSlashClosed(false);
    setSlashIndex(0);
  }, [slashTokenKey]);

  // owner 裁定：开头 token 同时开放智能体与专家团；正文中段回落旧 atTokenAt，只保留智能体补全。
  const mentionState = resolveComposerMentionState(draft, atCursor);
  const atToken = mentionState?.token;
  const allowTeams = mentionState?.allowTeams === true;
  const atOpen = Boolean(atToken && !atClosed);
  const atQuery = atToken?.query ?? "";
  const explicitTeamQuery = allowTeams && atQuery.startsWith("team:");
  const atMatches = atOpen && !explicitTeamQuery ? atAgents(atCatalog, atQuery).slice(0, 8) : [];
  const atTeamQuery = explicitTeamQuery ? atQuery.slice("team:".length) : atQuery;
  const atTeamMatches = atOpen && allowTeams ? atExpertTeams(expertTeamCatalog, atTeamQuery).slice(0, 8) : [];
  const atItemCount = atMatches.length + atTeamMatches.length;
  const draftTeamSlug = leadingTeamAtSlug(draft);
  const draftTeam = draftTeamSlug === undefined
    ? undefined
    : expertTeamCatalog.find((team) => team.slug === draftTeamSlug);

  const atTokenKey = `${atToken?.start ?? ""}:${atToken?.query ?? ""}`;
  useEffect(() => {
    setAtClosed(false);
    setAtIndex(0);
  }, [atTokenKey]);

  // 目录异步回写/启禁用变化导致候选收缩时，索引钳回有效范围
  useEffect(() => {
    if (atIndex > 0 && atIndex >= atItemCount) {
      setAtIndex(Math.max(0, atItemCount - 1));
    }
  }, [atItemCount, atIndex]);

  const refreshSlashCatalog = useCallback(() => {
    // Callable from the skills page too; only readiness gates the request.
    if (sidecarDead || !ready) return;
    void rpcCall<{ skills: InvocableSkillInfo[] }>("skill.invocableList")
      .then((listed) => setSlashCatalog(Array.isArray(listed.skills) ? listed.skills : []))
      .catch(() => setSlashCatalog([]));
  }, [ready, sidecarDead]);

  /** 只拉可调用团队：禁用/失效由 Host 过滤，`@` 菜单不自行放宽。 */
  const refreshExpertTeamCatalog = useCallback(() => {
    if (sidecarDead || !ready) return;
    void rpcCall<{ teams: ExpertTeam[] }>("expertTeam.invocableList")
      .then((listed) => setExpertTeamCatalog(Array.isArray(listed.teams) ? listed.teams : []))
      .catch(() => {
        // 目录暂不可读时保留旧补全数据
      });
  }, [ready, sidecarDead]);

  useEffect(() => {
    if (view !== "main" || sidecarDead || !ready) return;
    let cancelled = false;
    refreshSlashCatalog();
    refreshExpertTeamCatalog();
    void rpcCall<{ items: AgentListItem[] }>("agent.invocableList")
      .then((res) => {
        if (!cancelled) setAtCatalog(Array.isArray(res.items) ? res.items : []);
      })
      .catch(() => {
        if (!cancelled) setAtCatalog([]);
      });
    return () => {
      cancelled = true;
    };
  }, [view, ready, sidecarDead, refreshSlashCatalog, refreshExpertTeamCatalog]);

  /** 向指定标签追加一条提示；标签已关闭时自然丢弃。新提示永远落在未定位结果分组之前。 */
  function noteTab(tabId: string, text: string) {
    const note: ChatItem = { id: allocId(), kind: "note", text };
    setChatTabs((prev) =>
      prev.map((tab) => (tab.id === tabId ? { ...tab, items: insertBeforeArtifactGroup(tab.items, note) } : tab)),
    );
    noteContentGrowth(tabId);
  }

  /** 向最近激活的对话标签追加一条提示。 */
  function noteActive(text: string) {
    noteTab(activeTab, text);
  }

  /** 会话的 Artifact 摘要（按 createdAt/artifactId 排序）；读取失败不阻塞历史打开。 */
  async function listSessionArtifacts(sessionId: string): Promise<TaskArtifactSummary[]> {
    try {
      const listed = await rpcCall<{ artifacts?: TaskArtifactSummary[] }>("artifact.list", { sessionId });
      return sortArtifactsForBackfill(Array.isArray(listed.artifacts) ? listed.artifacts : []);
    } catch {
      return [];
    }
  }

  /** 单个 Artifact 摘要：先查事件缓存，再 artifact.get；失败时退回列表快照。 */
  async function fetchArtifactSummary(
    sessionId: string,
    artifactId: string,
  ): Promise<TaskArtifactSummary | undefined> {
    const cached = artifactSummariesRef.current.get(artifactId);
    if (cached) return cached;
    try {
      const got = await rpcCall<{ artifact?: TaskArtifactSummary }>("artifact.get", { sessionId, artifactId });
      if (got?.artifact) {
        artifactSummariesRef.current.set(got.artifact.artifactId, got.artifact);
        return got.artifact;
      }
    } catch {
      // 摘要暂不可读：退回到列表快照补齐（created 事件丢失时的同一条补齐路径）。
    }
    const artifacts = await listSessionArtifacts(sessionId);
    return artifacts.find((artifact) => artifact.artifactId === artifactId);
  }

  /** 普通会话历史回填：列表快照逐项按确定锚点插入（重复 id 不插第二张卡）。 */
  async function historyItemsWithArtifacts(view: SessionLogView): Promise<ChatItem[]> {
    let items: ChatItem[] = historyToChatItems(view);
    for (const artifact of await listSessionArtifacts(view.sessionId)) {
      items = [...insertArtifactIntoHistory(items, artifact, allocId)];
    }
    return items;
  }

  /**
   * 子任务列表：拉取全部项目下的普通任务（非自动化），供侧栏任务区与选中项目卡片共用。
   * 单调序号丢弃过期应答（规格 §9.1 T3）：早于 Task 落盘发出、晚于 run-task 返回的旧
   * 应答会把刚建的运行标签误判为失效并关闭，而 run-end 不刷新 tasks，误关后不能自愈。
   */
  async function refreshTasks() {
    const seq = ++taskRequestSeq.current;
    try {
      const listed = await listTasks();
      if (seq !== taskRequestSeq.current) return;
      setProjectTasks(Array.isArray(listed.tasks) ? listed.tasks : []);
      setTasksLoaded(true);
    } catch {
      // 任务数据不可得时保留旧数据（也不置 tasksLoaded：没有权威快照就不重建/不对账）
    }
  }

  /** 在指定项目下新建子任务（普通任务，非自动化任务），成功后刷新任务列表并返回所建任务。 */
  async function createSubtask(project: ProjectInfo): Promise<TaskInfo> {
    const existing = projectTasks.filter((task) => task.projectId === project.id);
    const created = await createTask({ projectId: project.id, name: nextSubtaskName(existing) });
    await refreshTasks();
    return created.task;
  }

  /**
   * 侧边栏点击子任务：三分支统一先 alignWorkspaceOnly（不碰任何标签），再按分支激活/新建/载入。
   * 有会话的子任务直接恢复为可聊标签（无「继续此会话」跳转）；预铸必须排在对齐完成之后（复审 N1）。
   */
  async function selectSubtask(task: TaskInfo): Promise<void> {
    if (selectBusy) return;
    // 侧边栏子任务也是离开专家团的入口：未保存草稿先确认，取消则保持原视图且不置忙。
    if (!confirmLeaveExpertTeam()) return;
    setSelectBusy(true);
    setView("main");
    setSelectedTaskId(task.id);
    try {
      if (task.projectId && task.projectId !== activeProjectIdRef.current) {
        await alignWorkspaceOnly(task.projectId);
      }
      // 自动化 Task 与它的运行标签共用同一会话：taskId 或 sessionId 命中都算已打开，
      // 不能再建第二个标签（规格 §7.2 单一路径）。
      const existing = chatTabs.find((tab) =>
        tab.taskId === task.id ||
        (task.sessionId !== undefined && tab.sessionId === task.sessionId));
      if (existing) {
        setActiveTab(existing.id);
        return;
      }
      // N-F：该任务已有「恢复失败」标签则复用，不重复新建。
      const failedTabId = failedSubtaskTabs.current.get(task.id);
      const failedTab = failedTabId ? chatTabs.find((tab) => tab.id === failedTabId) : undefined;
      if (failedTab) {
        setActiveTab(failedTab.id);
        return;
      }
      const id = `work-${nextChatSeq.current}`;
      nextChatSeq.current += 1;
      if (!task.sessionId) {
        // 空子任务：建标签后预铸独立会话。项目根显式作为 cwd，宿主不改前台工作区。
        const projectRoot = projects.find((item) => item.id === task.projectId)?.root;
        setChatTabs((prev) => [
          ...prev,
          { id, label: task.name, items: [], sessionFailed: false, projectId: task.projectId, pendingPick: false, taskId: task.id },
        ]);
        setActiveTab(id);
        void rpcCall<{ sessionId?: string; cwd?: string }>("session.new", {
          fresh: true,
          ...(projectRoot ? { cwd: projectRoot } : {}),
        })
          .then((minted) => {
            rememberMinted(minted);
            if (typeof minted.sessionId === "string" && minted.sessionId) {
              setChatTabs((prev) =>
                prev.map((tab) => (tab.id === id && !tab.sessionId ? { ...tab, sessionId: minted.sessionId } : tab)),
              );
            }
          })
          .catch(() => undefined);
        return;
      }
      // 有会话：先读历史再 resume。resume 会把未闭合尾回合修补成合成结果并写盘，
      // 先读才能拿到修补前的真实日志；openFreeSession 也采用同一顺序。
      const sessionId = task.sessionId;
      try {
        const opened = await rpcCall<{ records?: SessionDetailRecord[] }>("session.open", { sessionId });
        const view: SessionLogView = {
          sessionId,
          title: task.name,
          log: "",
          records: Array.isArray(opened.records) ? opened.records : [],
        };
        await rpcCall("session.resume", { sessionId });
        const items = await historyItemsWithArtifacts(view);
        setChatTabs((prev) => [
          ...prev,
          {
            id,
            label: task.name,
            items,
            sessionFailed: false,
            projectId: task.projectId,
            pendingPick: false,
            taskId: task.id,
            // 自动化来源的标签必须带 automationId 才参与失效对账（规格 §8 第 8 条：
            // 删除自动化/prune 后关闭所有受影响标签，不只 run-<runId> 标签）。
            ...(task.automationId ? { automationId: task.automationId } : {}),
            sessionId,
            turnFinalByUserId: historicalTurnFinalByUserId(items),
            turnFinalWithoutUser: true,
          },
        ]);
        // 历史回放只有消息条目:补拉宿主快照,把上次运行留下的子代理与专家团运行卡补回来。
        void reconcileSubagentRuns(id, sessionId);
        void reconcileExpertTeamRuns(id, sessionId);
        // 历史重开：回填该会话的挂载选择与已持久化引用（规格 §9.1）。
        void restoreSessionKnowledge(sessionId);
      } catch (error) {
        // 自动化来源的 Task（运行子任务）：恢复失败只报错，不建普通降级标签、也不预铸会话
        // （规格 §7.2 / §8.5：不得创建替代 Task/Session，也不允许向损坏会话写消息）。
        if (task.automationId) {
          noteActive(`历史会话恢复失败（${error instanceof Error ? error.message : String(error)}），未创建替代任务`);
          return;
        }
        // resume/open 失败：退化为项目上下文空标签 + 错误提示。
        // 不绑旧 sessionId（避免向损坏会话写消息），也不写 taskId（计划评审 P2-2）：
        // 若写 taskId，任务的持久 sessionId 仍在，后续发送两子态守卫都不命中，
        // 会走通用懒绑定 mint 一个无引用的游离项目会话——下次启动被清扫删除，消息丢失。
        // 不写 taskId 则该标签下条消息经子态一懒创建新子任务承载；旧子任务仍指向损坏会话，
        // 用户可通过右键菜单删除（级联清掉坏日志）。标签记入 N-F 去重表防连点堆积。
        failedSubtaskTabs.current.set(task.id, id);
        const note: ChatItem = {
          id: allocId(),
          kind: "note",
          text: `历史会话恢复失败（${error instanceof Error ? error.message : String(error)}），发送消息将创建新子任务；也可右键删除该子任务`,
        };
        setChatTabs((prev) => [
          ...prev,
          { id, label: task.name, items: [note], sessionFailed: false, projectId: task.projectId, pendingPick: false },
        ]);
      }
      setActiveTab(id);
    } catch (error) {
      // alignWorkspaceOnly 等工作区对齐失败（二轮复审 N-B）：旧 openProjectById 本有
      // try/catch→noteActive（App.tsx:1028-1033），抽 alignWorkspaceOnly 不能丢这层。
      // 失败时复位选中态，避免侧栏高亮悬空。
      noteActive(error instanceof Error ? error.message : String(error));
      setSelectedTaskId(null);
    } finally {
      setSelectBusy(false);
    }
  }

  /** 子任务重命名：RPC + 绑定标签 label 同步。 */
  async function renameSubtask(taskId: string, name: string) {
    await renameTask({ taskId, name });
    setChatTabs((prev) => prev.map((tab) => (tab.taskId === taskId ? { ...tab, label: name } : tab)));
    await refreshTasks();
  }

  /**
   * 自动命名（方案 B）：仍是默认名「子任务 N」且绑定会话已有真实标题的子任务，一次性落盘改名。
   * 守卫链保证：用户手改过的名字不匹配默认模式永不覆盖；改名后不再匹配默认模式不会反复写；
   * fired ref 防 RPC 在飞期间（projectTasks 还是旧快照）重复触发，失败则放行下次重试。
   */
  const autoRenameFiredRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    for (const { taskId, name } of subtaskRenamesFromTitles(projectTasks, sessions)) {
      if (autoRenameFiredRef.current.has(taskId)) continue;
      autoRenameFiredRef.current.add(taskId);
      void renameSubtask(taskId, name).catch(() => {
        autoRenameFiredRef.current.delete(taskId);
      });
    }
  }, [projectTasks, sessions]);

  /** 子任务删除：级联删会话历史与结果文件（sidecar 侧）；关闭绑定标签并清选中；维护「chatTabs 非空」不变量。 */
  async function removeSubtask(task: TaskInfo) {
    const removed = await removeTask(task.id);
    setSelectedTaskId((current) => (current === task.id ? null : current));
    const seedId = `work-${nextChatSeq.current}`;
    nextChatSeq.current += 1;
    // 只处理绑定该会话的标签：其它标签正在执行的回合不受删除影响。
    const removedTabId = tabIdForSession(task.sessionId);
    const removedTurn = tabTurnOf(removedTabId);
    if (removedTabId !== undefined && task.sessionId && removedTurn.sessionId === task.sessionId && canStartStop(removedTurn.pending)) {
      const sessionId = task.sessionId;
      const ticket: StopTicket = { id: stopSeqRef.current + 1, sessionId, epoch: removedTurn.epoch };
      stopSeqRef.current = ticket.id;
      patchTabTurn(removedTabId, { sessionId: null, stopping: true, pending: ticket });
      writeTabRun(removedTabId, noteTurnEnded);
      void rpcCall("session.cancel", { sessionId }).then(() => {
        settleStop(removedTabId, ticket, true);
      }).catch(() => {
        settleStop(removedTabId, ticket, false);
      });
    } else if (removedTabId !== undefined && task.sessionId && removedTurn.sessionId === task.sessionId) {
      patchTabTurn(removedTabId, { sessionId: null });
      writeTabRun(removedTabId, noteTurnEnded);
    }
    const matchesRemoved = (tab: { taskId?: string; sessionId?: string }) =>
      Boolean((tab.taskId && tab.taskId === task.id) || (task.sessionId && tab.sessionId === task.sessionId));
    // 被删标签的在途发送与排队归属随标签一起清掉：迟到的队列事件不能再把它们拉回执行中。
    for (const tab of chatTabsRef.current) {
      if (matchesRemoved(tab)) pruneTabBookkeeping(tab.id);
    }
    const seed = { id: seedId, label: "对话", items: [], sessionFailed: false, projectId: null, pendingPick: false };
    setChatTabs((prev) => {
      const filtered = prev.filter((tab) => !matchesRemoved(tab));
      return filtered.length > 0 ? filtered : [seed];
    });
    await refreshTasks();
    await refreshSessions();
    return removed;
  }

  /** 刷新历史会话列表。游离会话过滤在渲染处做（unscopedSessions）。 */
  async function refreshSessions() {
    try {
      const listed = await rpcCall<SessionRow[]>("session.list", {});
      const rows = Array.isArray(listed) ? listed : [];
      setSessions(
        rows.filter((session) => {
          const id = typeof session.id === "string" ? session.id : undefined;
          return !isKbOrganizeSessionId(id) && !isSkillDiscoverySessionId(id);
        }),
      );
    } catch {
      setSessions([]);
    }
  }

  // —— 自动技能发现：App 级唯一权威候选状态（停靠卡、侧栏角标、我的技能队列同源） ——
  const [skillSuggestions, setSkillSuggestions] = useState<SkillSuggestionListResult>(DEFAULT_SKILL_SUGGESTION_LIST);
  const [busySuggestionIds, setBusySuggestionIds] = useState<ReadonlySet<string>>(new Set());
  const suggestionBusyRef = useRef<Set<string>>(new Set());
  const [suggestionErrors, setSuggestionErrors] = useState<Record<string, string>>({});
  const [conflictSuggestionIds, setConflictSuggestionIds] = useState<ReadonlySet<string>>(new Set());
  const [editingSuggestion, setEditingSuggestion] = useState<{ item: SkillSuggestionItem; focusName?: boolean } | null>(null);
  const [suggestionTakenNames, setSuggestionTakenNames] = useState<readonly string[]>([]);
  const [suggestionSuccess, setSuggestionSuccess] = useState<{
    suggestionId: string;
    sessionId: string;
    name: string;
  } | null>(null);
  /** 本次会话内已成功 accept/dismiss/suppress/clear 的候选：防读旧 list 竞态把已结算候选加回队列。 */
  const settledSuggestionIdsRef = useRef<Set<string>>(new Set());
  const suggestionListSeqRef = useRef(0);
  const [skillDiscoverySignal, setSkillDiscoverySignal] = useState(0);

  const refreshSkillSuggestions = useCallback(async () => {
    const seq = ++suggestionListSeqRef.current;
    try {
      const listed = await rpcCall<SkillSuggestionListResult>("skillSuggestion.list");
      if (seq !== suggestionListSeqRef.current || !listed || typeof listed !== "object") return;
      const rawItems = Array.isArray(listed.items) ? listed.items : [];
      const items = rawItems.filter(
        (it) => it && typeof it.suggestionId === "string" && !settledSuggestionIdsRef.current.has(it.suggestionId),
      );
      setSkillSuggestions((prev) => ({
        items,
        enabled: typeof listed.enabled === "boolean" ? listed.enabled : prev.enabled,
        suppressedCount: typeof listed.suppressedCount === "number" ? listed.suppressedCount : prev.suppressedCount,
        activeDraftSessionIds: Array.isArray(listed.activeDraftSessionIds) ? listed.activeDraftSessionIds : [],
        osObserverStatus: isOsObserverStatus(listed.osObserverStatus)
          ? listed.osObserverStatus
          : prev.osObserverStatus,
        ...(typeof listed.stateCorrupt === "string" && listed.stateCorrupt ? { stateCorrupt: listed.stateCorrupt } : {}),
      }));
    } catch {
      // 候选列表暂不可读时保留当前权威值，不打断会话与技能页其它功能。
    }
  }, []);

  useEffect(() => {
    if (!authed || !ready || sidecarDead) return;
    void refreshSkillSuggestions();
  }, [authed, ready, sidecarDead, refreshSkillSuggestions]);

  const markSuggestionsSettled = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    const idSet = new Set(ids);
    for (const id of ids) settledSuggestionIdsRef.current.add(id);
    setSkillSuggestions((prev) => ({ ...prev, items: prev.items.filter((it) => !idSet.has(it.suggestionId)) }));
  }, []);

  const patchSkillSuggestions = useCallback((patch: Partial<SkillSuggestionListResult>) => {
    setSkillSuggestions((prev) => ({ ...prev, ...patch }));
  }, []);

  const clearSuggestionItemError = useCallback((suggestionId: string) => {
    setSuggestionErrors((prev) => {
      if (!(suggestionId in prev)) return prev;
      const next = { ...prev };
      delete next[suggestionId];
      return next;
    });
    setConflictSuggestionIds((prev) => {
      if (!prev.has(suggestionId)) return prev;
      const next = new Set(prev);
      next.delete(suggestionId);
      return next;
    });
  }, []);

  const runBusySuggestion = useCallback(async (suggestionId: string, work: () => Promise<void>) => {
    if (suggestionBusyRef.current.has(suggestionId)) return;
    suggestionBusyRef.current.add(suggestionId);
    setBusySuggestionIds(new Set(suggestionBusyRef.current));
    try {
      await work();
    } finally {
      suggestionBusyRef.current.delete(suggestionId);
      setBusySuggestionIds(new Set(suggestionBusyRef.current));
    }
  }, []);

  const handleAcceptSuggestion = useCallback(
    async (item: SkillSuggestionItem) => {
      await runBusySuggestion(item.suggestionId, async () => {
        clearSuggestionItemError(item.suggestionId);
        try {
          const result = await rpcCall<SkillSuggestionAcceptResult>("skillSuggestion.accept", {
            suggestionId: item.suggestionId,
          });
          if (!result?.ok) {
            const fieldErrors = Array.isArray(result?.fieldErrors) ? result.fieldErrors : [];
            const message = fieldErrors.map((e) => e.message).filter(Boolean).join("；") || "保存失败，请稍后重试";
            setSuggestionErrors((prev) => ({ ...prev, [item.suggestionId]: message }));
            if (fieldErrors.some((e) => e.field === "name")) {
              setConflictSuggestionIds((prev) => new Set(prev).add(item.suggestionId));
            }
            return;
          }
          markSuggestionsSettled([item.suggestionId]);
          setSuggestionSuccess({
            suggestionId: item.suggestionId,
            sessionId: item.sourceSessionId ?? activeChat.sessionId ?? "",
            name: result.name || item.proposal.name,
          });
          void refreshSlashCatalog();
          void refreshSkillSuggestions();
        } catch (cause) {
          setSuggestionErrors((prev) => ({
            ...prev,
            [item.suggestionId]: cause instanceof Error ? cause.message : String(cause),
          }));
        }
      });
    },
    [runBusySuggestion, clearSuggestionItemError, markSuggestionsSettled, activeChat.sessionId, refreshSlashCatalog, refreshSkillSuggestions],
  );

  const handleDismissSuggestion = useCallback(
    async (suggestionId: string) => {
      await runBusySuggestion(suggestionId, async () => {
        clearSuggestionItemError(suggestionId);
        try {
          const result = await rpcCall<SkillSuggestionDismissResult>("skillSuggestion.dismiss", { suggestionId });
          if (result?.ok === false) {
            setSuggestionErrors((prev) => ({ ...prev, [suggestionId]: "移除建议失败，请稍后重试" }));
            return;
          }
          markSuggestionsSettled([suggestionId]);
          void refreshSkillSuggestions();
        } catch (cause) {
          setSuggestionErrors((prev) => ({
            ...prev,
            [suggestionId]: cause instanceof Error ? cause.message : String(cause),
          }));
        }
      });
    },
    [runBusySuggestion, clearSuggestionItemError, markSuggestionsSettled, refreshSkillSuggestions],
  );

  const handleSuppressSuggestion = useCallback(
    async (suggestionId: string) => {
      await runBusySuggestion(suggestionId, async () => {
        clearSuggestionItemError(suggestionId);
        try {
          const result = await rpcCall<SkillSuggestionSuppressResult>("skillSuggestion.suppress", { suggestionId });
          if (result?.ok === false) {
            setSuggestionErrors((prev) => ({ ...prev, [suggestionId]: "抑制此类模式失败，请稍后重试" }));
            return;
          }
          markSuggestionsSettled([suggestionId]);
          void refreshSkillSuggestions();
        } catch (cause) {
          setSuggestionErrors((prev) => ({
            ...prev,
            [suggestionId]: cause instanceof Error ? cause.message : String(cause),
          }));
        }
      });
    },
    [runBusySuggestion, clearSuggestionItemError, markSuggestionsSettled, refreshSkillSuggestions],
  );

  const openSuggestionEditor = useCallback((item: SkillSuggestionItem, focusName?: boolean) => {
    setEditingSuggestion(focusName ? { item, focusName: true } : { item });
    void rpcCall<{ skills?: Array<{ name: string }> }>("skill.mineList")
      .then((res) => {
        const names = Array.isArray(res?.skills) ? res.skills.map((skill) => skill.name) : [];
        setSuggestionTakenNames(names);
      })
      .catch(() => setSuggestionTakenNames([]));
  }, []);

  /** 当前会话是否处于真实空闲：不在回合执行、排队、发送前奏、等待输入或运行直播标签中。 */
  const activeTabRun = tabRuns[activeChat.id] ?? IDLE_TAB_RUN;
  const activeSessionIdle =
    view === "main" &&
    !historyView &&
    Boolean(activeChat.sessionId) &&
    !activeChat.automationId &&
    !activeTabRunning &&
    activeTabRun.waitingIds.length === 0 &&
    !sendingRef.current.has(activeChat.id) &&
    !pendingSendsRef.current.has(activeChat.id) &&
    !pendingInput &&
    !isRunTabLive(activeChat.id, runningRunIds);

  // 新消息发起/回合开始/切换会话时撤掉瞬态成功卡，只保留未确认候选在空闲时重现。
  const dockLifecycleKey = `${activeChat.sessionId ?? ""}:${activeSessionIdle}`;
  const prevDockLifecycleKeyRef = useRef(dockLifecycleKey);
  useEffect(() => {
    if (prevDockLifecycleKeyRef.current === dockLifecycleKey) return;
    prevDockLifecycleKeyRef.current = dockLifecycleKey;
    if (!activeSessionIdle) setSuggestionSuccess(null);
  }, [dockLifecycleKey, activeSessionIdle]);

  const pendingCount = skillSuggestions.items.length;
  const activeDockSuggestion =
    activeSessionIdle &&
    activeChat.sessionId &&
    !isAutomationSessionId(activeChat.sessionId) &&
    !isKbOrganizeSessionId(activeChat.sessionId) &&
    !isSkillDiscoverySessionId(activeChat.sessionId) &&
    skillSuggestions.enabled &&
    !skillSuggestions.activeDraftSessionIds.includes(activeChat.sessionId)
      ? skillSuggestions.items.find(
          (it) => it.sourceSessionId === activeChat.sessionId && !isSkillDiscoverySessionId(it.sourceSessionId),
        )
      : undefined;
  /** 成功卡与建议卡同占停靠位：成功卡展示期间压住下一张建议卡，避免两张卡叠层。 */
  const showSuggestionSuccess =
    suggestionSuccess !== null && activeSessionIdle && suggestionSuccess.sessionId === activeChat.sessionId;

  /**
   * 把工作区切回中立根（未归属项目的「任务」会话的工作目录）。
   * 宿主进程内热切换，不重启应用。已在中立根时短路；切走则清掉项目激活态。
   * 真实切换后默认标签 work-1 重新绑定中立根的稳定会话（它恒为「当前工作区的主对话」）。
   */
  async function ensureNeutralWorkspace(): Promise<void> {
    const closed = await rpcCall<{ workspaceRoot?: string }>("workspace.close");
    const root = typeof closed.workspaceRoot === "string" ? closed.workspaceRoot : "";
    if (root) neutralRootRef.current = root;
    if (!root || workspaceRef.current === root) return;
    setWorkspace(root);
    workspaceRef.current = root;
    setActiveProjectId(null);
    activeProjectIdRef.current = null;
    setGitWarning("");
    await rebindTabSession("work-1");
  }

  /** 中立根：`workspace.close` 的应答恒为中立根；只取一次并缓存，避免每次新建会话都切前台根。 */
  async function neutralWorkspaceRoot(): Promise<string | undefined> {
    if (neutralRootRef.current) return neutralRootRef.current;
    try {
      const closed = await rpcCall<{ workspaceRoot?: string }>("workspace.close");
      const root = typeof closed.workspaceRoot === "string" ? closed.workspaceRoot : "";
      if (!root) return undefined;
      neutralRootRef.current = root;
      return root;
    } catch {
      return undefined;
    }
  }

  /**
   * 这条标签新建会话时使用的 cwd：已绑定项目用项目根，未绑定项目用中立根。
   * 宿主把该目录只用于这条新会话，不改 `workspaceRoot.current`；前台工作区与界面状态都不动。
   */
  async function sessionCwdForTab(tab: ChatTab | undefined): Promise<string | undefined> {
    const project = tab?.projectId ? projects.find((item) => item.id === tab.projectId) : undefined;
    if (project) return project.root;
    return neutralWorkspaceRoot();
  }

  /** 启动后为默认对话标签绑定稳定会话（跨重启延续上下文）。 */
  async function bindDefaultTabSessions() {
    try {
      const minted = await rpcCall<{ sessionId?: string; cwd?: string }>("session.new", {});
      rememberMinted(minted);
      if (typeof minted.sessionId === "string" && minted.sessionId) {
        setChatTabs((prev) =>
          prev.map((tab) => (tab.id === "work-1" && !tab.sessionId ? { ...tab, sessionId: minted.sessionId } : tab)),
        );
      }
    } catch {
      // sidecar 未就绪时保持未绑定，发送流程会懒绑定
    }
  }

  async function refreshProjects() {
    try {
      const listed = await listProjects();
      setProjects(Array.isArray(listed.projects) ? listed.projects : []);
    } catch {
      // sidecar 未就绪时保持现状
    }
  }

  /** 自动化数据：拉取全部自动化与运行历史（各视图自行按展示范围过滤，避免 Chat/Work 入口受当前项目限制）。 */
  async function refreshAutomations() {
    try {
      const listed = await listAutomations();
      const nextAutomations = Array.isArray(listed.automations) ? listed.automations : [];
      setAutomations(nextAutomations);
      automationsRef.current = nextAutomations;
      setAutomationRuns(listed.runs ?? {});
      // 运行记录出现即表示该轮已落盘：丢失 run-end 或 stop 返回 stopped:false 时，
      // 任务行/运行对话的在途状态不能永远停在「停止」。
      setRunningRuns((prev) => settleRunningRuns(prev, listed.runs ?? {}));
      // 运行标签的重建与失效对账不在刷新过程中做：它们必须等首次 tasks 快照成功加载，
      // 且以 projectTasks/tasksLoaded 为依赖（见下方 rebuild effect，规格 §7.2）。
    } catch {
      // 任务数据不可得时保留旧数据
    }
  }

  /** 知识库目录：composer 选择器与「知识库 (N)」计数共用；`knowledge/changed` 后重拉。 */
  async function refreshKnowledgeBases() {
    setKnowledgeBasesLoading(true);
    try {
      const listed = await rpcCall<{ knowledgeBases?: KnowledgeBaseSummaryWire[] }>("knowledge.list");
      setKnowledgeBases(Array.isArray(listed.knowledgeBases) ? listed.knowledgeBases : []);
      setKnowledgeBasesError("");
    } catch (error) {
      setKnowledgeBasesError(humanizeKnowledgeError(error));
    } finally {
      setKnowledgeBasesLoading(false);
    }
  }

  /**
   * 历史重开与 websocket 重连共用的会话知识状态回填（规格 §9.1）。
   * 每次请求带递增序号：同一会话的旧应答晚到时不覆盖新状态。
   */
  function applySessionKnowledgeSnapshot(
    sessionId: string,
    snapshot: { kbIds?: readonly string[]; citations?: readonly KnowledgeCitationWire[] },
  ): void {
    const kbIds = Array.isArray(snapshot.kbIds)
      ? snapshot.kbIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    setSessionKnowledgeBySession((prev) => (
      sameKbIds(prev[sessionId], kbIds) ? prev : { ...prev, [sessionId]: kbIds }
    ));
    const citations = Array.isArray(snapshot.citations) ? snapshot.citations : [];
    if (citations.length === 0) return;
    setCitationsBySession((prev) => {
      let merged = prev[sessionId] ?? [];
      for (const citation of citations) merged = mergeTurnCitations(merged, citation);
      return { ...prev, [sessionId]: merged };
    });
  }

  async function restoreSessionKnowledge(sessionId: string): Promise<void> {
    const epoch = (knowledgeEpochBySessionRef.current.get(sessionId) ?? 0) + 1;
    knowledgeEpochBySessionRef.current.set(sessionId, epoch);
    try {
      const snapshot = await rpcCall<{
        kbIds?: readonly string[];
        citations?: readonly KnowledgeCitationWire[];
        version?: number;
      }>("session.knowledge.get", { sessionId });
      if (knowledgeEpochBySessionRef.current.get(sessionId) !== epoch) return;
      applySessionKnowledgeSnapshot(sessionId, snapshot);
    } catch {
      // 读取失败不阻塞历史打开或重连：保留现有选择与引用。
    }
  }

  /** 重连后对所有已绑定会话补拉挂载表与引用（事件可能丢失）。 */
  function restoreBoundSessionKnowledge(): void {
    const seen = new Set<string>();
    for (const tab of chatTabsRef.current) {
      if (typeof tab.sessionId !== "string" || seen.has(tab.sessionId)) continue;
      seen.add(tab.sessionId);
      void restoreSessionKnowledge(tab.sessionId);
    }
  }

  /**
   * 改选知识库（规格 §9.1）：标签已经有对话才立即写会话默认表；空标签只留在本地，
   * 随首条 `session.send` 的 `kbIds` 送出。回合进行中改选提示「下一条消息生效」。
   * 写入失败回到改选前的落点并显示原因。
   */
  async function changeKnowledgeMount(tabId: string, requestedKbIds: readonly string[]): Promise<void> {
    const seq = (knowledgeMountSeqByTabRef.current.get(tabId) ?? 0) + 1;
    knowledgeMountSeqByTabRef.current.set(tabId, seq);
    const tab = chatTabsRef.current.find((candidate) => candidate.id === tabId);
    // 已删除的库不能写进选择或会话默认表：写前与实时目录求交；目录尚未加载或读取
    // 失败时保留原值，由宿主按存活库兜底，不把「未知」当成删库。
    const kbIds = knowledgeBasesError === "" && !knowledgeBasesLoading
      ? pruneKbIdsToLive(requestedKbIds, knowledgeBases)
      : requestedKbIds;
    const previous = kbPickByTab[tabId];
    setKbPickByTab((prev) => kbPickWithSelection(prev, tabId, kbIds));
    const action = knowledgeMountAction(tab, tabRunOf(tabId).running);
    if (action.kind === "local") {
      setKbMountNotice(null);
      return;
    }
    setKbMountNotice(action.nextTurnNotice ? { tabId, text: "下一条消息生效" } : null);
    await executeKnowledgeMountSet({
      tabId,
      sessionId: action.sessionId,
      kbIds,
      previous,
      isCurrentSeq: () => knowledgeMountSeqByTabRef.current.get(tabId) === seq,
      bumpSessionEpoch: (sessionId) => {
        knowledgeEpochBySessionRef.current.set(sessionId, (knowledgeEpochBySessionRef.current.get(sessionId) ?? 0) + 1);
      },
      setMount: (sessionId, nextKbIds) => {
        setSessionKnowledgeBySession((prev) => (
          sameKbIds(prev[sessionId], nextKbIds) ? prev : { ...prev, [sessionId]: [...nextKbIds] }
        ));
      },
      rollbackPick: (targetTabId, prevSelection) => {
        setKbPickByTab((prev) => {
          if (prevSelection === undefined) {
            const next = { ...prev };
            delete next[targetTabId];
            return next;
          }
          return kbPickWithSelection(prev, targetTabId, prevSelection);
        });
      },
      setNotice: (notice) => setKbMountNotice(notice),
      persistMount: (sessionId, nextKbIds) => rpcCall<{ kbIds: readonly string[]; version: number }>("session.knowledge.set", {
        sessionId,
        kbIds: nextKbIds,
      }),
    });
  }

  /** 打开知识引用预览：与 Artifact / 附件预览互斥，展开右栏并切到「预览」。 */
  function openKnowledgeCitation(citation: KnowledgeCitationWire): void {
    const tabId = activeChat.id;
    setChatTabs((prev) => prev.map((tab) => (tab.id === tabId ? withTabPreview(tab, { kind: "knowledge", citation }) : tab)));
    // 旧 Artifact 的读取结果不能留在缓存里冒充当前预览。
    setArtifactPreview(null);
    setArtifactPreviewError(null);
    setArtifactPreviewBusy(null);
    setRightCollapsed(false);
    setRightTab("preview");
  }

  /**
   * 运行记录删除成功后关掉它绑定的对话标签（规格 §8.8）。
   * 按 sessionId 关闭所有绑着该会话的标签（运行日志已删，标签不能再打开，不只自动化标签）；
   * 被关的是当前标签时改选最近的存活标签，选择交给 closeRunTabsForSession 决定。
   *
   * 抑制被删会话及其更早的运行：删掉的最新一条不能在下一次 automation.list 刷新时
   * 被重建；更新的运行仍允许刷新重建，不能连同它们一起误抑制。
   */
  function handleRunDeleted(sessionId: string, automationId: string, startedAt: number) {
    const suppressed = suppressedRunSessionIdsRef.current;
    for (const id of sessionsToSuppressAfterDelete(automationRuns[automationId] ?? [], sessionId, startedAt)) {
      suppressed.add(id);
    }
    const result = closeRunTabsForSession(chatTabsRef.current, sessionId, activeTab);
    setChatTabs(result.tabs);
    setActiveTab(result.nextActiveId);
  }

  /** Task 10：判定驱动在前端——automation.list 每次刷新后重算期望的 hold 并交给驱动。
   * sidecar 无法 invoke Tauri command，只能由这里发起。断言/重试/过期结果丢弃的
   * 状态机在 logic/keepAwake.ts（M4 评审 D4：失败不提交、同值刷新不丢成功回调）。 */
  useEffect(() => {
    keepAwakeDriver.refresh(shouldHoldKeepAwake(keepAwake, automations));
  }, [keepAwake, automations, keepAwakeDriver]);

  /**
   * 把一次回合终结结算到拥有该会话的标签。只有真实的 goal 动作或真实结束
   * 会走到这里；断连只影响展示（`sidecarDead`），从不结算回合。
   */
  function applyFinalForTab(tabId: string | undefined, sessionId: string | undefined, event: TurnFinalEvent) {
    if (!tabId) return;
    // 相位在事件处理时同步取样，避免 React 延后执行 updater 时读到已跳变的相位。
    const phase = goalTurnRef.current.phases[sessionId ?? ""];
    // 终态落到该标签活动回合的用户消息；没记录过活动消息时回落到最后一条已启动的用户消息，
    // 排队中或本次已抛错的消息都不算活动回合。
    const activeUserId = tabTurnOf(tabId).activeUserId
      ?? latestUserItemId(chatTabsRef.current.find((tab) => tab.id === tabId)?.items ?? []);
    setChatTabs((prev) => applyTurnFinalToTabs(prev, tabId, event, phase, activeUserId));
  }

  useEffect(() => {
    let cancelled = false;
    const unlisten: Array<() => void> = [];
    const allocId = () => {
      const id = nextId.current;
      nextId.current += 1;
      return id;
    };
    /** 事件的来源会话已绑定标签时返回该标签 id（自动化运行对话 / 多标签精确路由）。 */
    const boundTabFor = (sessionId?: string): string | undefined => {
      if (typeof sessionId !== "string" || !sessionId) return undefined;
      return chatTabsRef.current.find((tab) => tab.sessionId === sessionId)?.id;
    };
    /** 带会话 id 的事件只进绑定标签。删掉的会话不再回落到当前对话。 */
    const targetTabFor = (sessionId?: string): string | undefined =>
      eventTargetTab(
        sessionId,
        chatTabsRef.current,
        liveChatRef.current,
        tabTurnOf(liveChatRef.current).sessionId,
      );
    const setChannelItems = (
      updater: (prev: ChatItem[]) => ChatItem[],
      sessionId?: string,
      options?: { growth?: boolean },
    ) => {
      const target = targetTabFor(sessionId);
      if (!target) return;
      setChatTabs((prev) => prev.map((tab) => (tab.id === target ? { ...tab, items: updater(tab.items) } : tab)));
      if (options?.growth !== false) noteContentGrowth(target);
    };
    /** 读取该标签此刻的条目；函数式更新按队列顺序执行，prev 已含同一批事件。 */
    const readTabItems = (tabId: string): Promise<ChatItem[]> =>
      new Promise((resolve) => {
        setChatTabs((prev) => {
          resolve(prev.find((tab) => tab.id === tabId)?.items ?? []);
          return prev;
        });
      });
    /** 读取本回合的标签与条目；只读状态，不列工作区树。子代理会话不属于任何标签时返回 undefined。 */
    const readTurnItems = async (sessionId?: string) => {
      const tabId = outcomeTargetTab(sessionId, chatTabsRef.current, liveChatRef.current);
      if (!tabId) return undefined;
      // 核对要按标签自己的项目取根：后台回合结束时的前台项目可能是另一个。
      const projectId = chatTabsRef.current.find((tab) => tab.id === tabId)?.projectId ?? null;
      // chatTabsRef 在提交后才同步，可能还看不到同一批事件里的 tool/end。
      // 函数式更新按队列顺序执行，拿到的 prev 已含这批事件；这里只读取，不改状态。
      const items = await new Promise<ChatItem[] | undefined>((resolve) => {
        setChatTabs((prev) => {
          resolve(prev.find((candidate) => candidate.id === tabId)?.items);
          return prev;
        });
      });
      if (!items || !items.some((item) => item.kind === "user")) return undefined;
      return { tabId, items, projectId };
    };
    /** 读出本回合要核对的内容；只认用户对话标签，工作区树只在确有必核文件时列出。 */
    const readTurn = async (sessionId?: string, pending?: { tabId: string; items: ChatItem[]; projectId: string | null }) => {
      const turn = pending ?? await readTurnItems(sessionId);
      if (!turn) return undefined;
      const { tabId, items } = turn;
      // 以该标签记录的活动消息为准：应答未回窗口里刚插入的那条还不能接走本回合的核对。
      const turnUserId = turnUserIdFor(tabTurnOf(tabId), items);
      // 核对只读本回合那条用户消息：排在后面的排队消息还没开始，不能改文件/命令要求。
      const checks = turnChecks(contentItems(items), turnUserId);
      const listedCwd = lookupSessionCwd(sessionId, sessionsRef.current, sessionCwdRef.current);
      // 回合自己的根优先：先会话 cwd，再标签所属项目根；只有与前台同一上下文才借用前台根。
      const projectRoot = turn.projectId === null
        ? undefined
        : projectsRef.current.find((project) => project.id === turn.projectId)?.root;
      const root = outcomeWorkspace({
        sessionCwd: listedCwd,
        projectRoot,
        tabProjectId: turn.projectId,
        foregroundWorkspace: workspaceRef.current,
        foregroundProjectId: activeProjectIdRef.current,
      });
      let tree: TreeNode[] = [];
      const treeKnown = checks.requiredFiles.length === 0 || root.length > 0;
      if (checks.requiredFiles.length > 0 && root) {
        try {
          tree = await listTree(root, WORKSPACE_SCAN_DEPTH);
        } catch {
          tree = [];
        }
      }
      return { tabId, turnUserId, items, checks, tree, treeKnown, root };
    };
    const appendTurnNotes = (turn: NonNullable<Awaited<ReturnType<typeof readTurn>>>, texts: string[]) => {
      const notes = texts.map((text) => ({ id: allocId(), kind: "note" as const, text }));
      // 等待期间用户可能已发出新消息：在最新状态上判断，旧回合的结论不落到新消息之后。
      setChatTabs((prev) =>
        prev.map((candidate) => {
          if (candidate.id !== turn.tabId) return candidate;
          const appended = appendOutcomeNotes(candidate.items, turn.turnUserId, notes) as ChatItem[];
          if (appended === candidate.items) return candidate;
          // 追加落点若越过尾部未定位结果分组，把本回合结论移回组标题之前。
          if (!candidate.items.some((item) => item.kind === "artifact-group")) {
            return { ...candidate, items: appended };
          }
          const added = new Set(notes.map((note) => note.id));
          let items = appended.filter((item) => !added.has(item.id));
          for (const note of notes) items = insertBeforeArtifactGroup(items, note);
          return { ...candidate, items };
        }),
      );
      noteContentGrowth(turn.tabId);
    };
    /** 回合正常结束：读侧核对用户写明的文件与命令，把结果写进对话；不重跑任何命令。 */
    const appendTurnOutcome = async (sessionId?: string) => {
      // 计划模式还在等确认：本回合只提交计划，执行在批准后的下一回合，不写文件/命令核对。
      // 先判定再列工作区树：计划回合不该为一次注定跳过的核对付 depth-6 的列表 RPC。
      const pending = await readTurnItems(sessionId);
      if (!pending || cancelled) return;
      if (!shouldCheckTurnOutcome(pending.items)) return;
      const turn = await readTurn(sessionId, pending);
      if (!turn || cancelled) return;
      const notes = turnOutcomeNotes(turn.checks, turn.tree, turn.treeKnown, { root: turn.root });
      if (notes.length === 0) return;
      appendTurnNotes(turn, notes);
    };
    /** 官方续轮到上限停下：把停下的轮数和尚未核对的缺项写进对话，不自动建下一个目标。 */
    const appendGoalStopped = async (round: number, sessionId?: string) => {
      const turn = await readTurn(sessionId);
      if (!turn || cancelled) return;
      appendTurnNotes(turn, [goalRoundStopped(round, turnGaps(turn.checks, turn.tree, turn.treeKnown, { root: turn.root }))]);
    };
    /**
     * 目标事件进入纯状态机。返回本回合应写的结论：同一用户回合里
     * `session/end` 与终态 `goal/state` 无论谁先到，都只有第一次拿到 outcome。
     */
    const noteGoalEvent = (event: GoalTurnEvent): GoalTurnAction => {
      const result = reduceGoalTurn(goalTurnRef.current, event);
      goalTurnRef.current = result.state;
      return result.action;
    };
    const setChannelSessionFailed = (failed: boolean, sessionId?: string) => {
      const target = targetTabFor(sessionId);
      if (!target) return;
      setChatTabs((prev) => prev.map((tab) => (tab.id === target ? { ...tab, sessionFailed: failed } : tab)));
    };
    /**
     * 子代理 run 事件只进 reducer 与运行卡,绝不进入父消息流(设计 D8 / §7)。
     * 实时事件不传 `allowSnapshotFallback`:只有 `clientMessageId` 精确命中本 tab
     * 某条用户消息时才挂卡,不按 active tab 或最后一个用户消息猜测归属。
     */
    const applySubagentEvent = (event: SubagentRunEvent) => {
      setSubagentRuns((prev) => reduceSubagentRuns(prev, { type: "event", event }));
      if (event.event === "subagent/run") {
        const run = event.run;
        // 团队成员仍进入 run reducer(聚合卡需要实时成员相位),但不在主流重复插入
        // 独立子代理卡:同一次派工的进度归口到聚合卡与右栏专家团区块。
        if (run.teamRunId !== undefined) {
          if (run.phase === "stopping" || !isSubagentRunActive(run)) {
            setExpertTeamConfirming((prev) =>
              prev?.kind === "member" && prev.runId === run.runId ? null : prev,
            );
          }
          return;
        }
        const shouldGrow = willInsertLiveRunCard(
          run.parentSessionId,
          run.clientMessageId,
          (items) => items.some((item) => item.kind === "subagent-run" && item.runId === run.runId),
        );
        setChatTabs((prev) =>
          prev.map((tab) => {
            if (tab.sessionId !== run.parentSessionId) return tab;
            const nextItems = insertSubagentRunCard(tab.items, {
              runId: run.runId,
              ...(run.clientMessageId === undefined ? {} : { clientMessageId: run.clientMessageId }),
              allocateId: allocId,
            });
            return nextItems === tab.items ? tab : { ...tab, items: nextItems };
          }),
        );
        if (shouldGrow) noteContentGrowth();
        return;
      }
      // 终态历史被淘汰:卡片从所有标签移除,该 run 的 UI 状态一并清掉。
      const { runId } = event;
      setChatTabs((prev) =>
        prev.map((tab) => {
          const nextItems = tab.items.filter((item) => item.kind !== "subagent-run" || item.runId !== runId);
          return nextItems.length === tab.items.length ? tab : { ...tab, items: nextItems };
        }),
      );
      setExpandedByRunId((prev) => withoutKey(prev, runId));
      setCancelBusyByRunId((prev) => withoutKey(prev, runId));
      setCancelErrorByRunId((prev) => withoutKey(prev, runId));
      setConfirmingTarget((prev) => (prev?.runId === runId ? null : prev));
    };
    /**
     * 专家团运行帧只更新聚合投影与聚合卡,不进入父消息流。运行帧允许在首次快照前
     * 建立初始 generation;卡片只在 `clientMessageId` 精确命中本 tab 用户消息时挂载,
     * 实时事件不按 active tab 或最后一条用户消息猜测归属。
     */
    const applyExpertTeamRun = (event: Extract<RpcEvent, { event: "expertTeam/run" }>) => {
      const run = event.run;
      applyExpertTeamState({ type: "run", generation: event.generation, run });
      // 终态运行或已终态的成员不得留下破坏性确认：确认按钮随卡片行一起消失，
      // 晚到的确认帧在这里同步收起，避免用户对已完成对象发出取消。
      setExpertTeamConfirming((prev) => {
        if (prev === null) return prev;
        if (prev.kind === "team") {
          return prev.teamRunId === run.teamRunId && (run.status === "stopping" || isExpertTeamTerminal(run))
            ? null
            : prev;
        }
        const targeted = run.results.find((result) => result.memberRunId === prev.runId);
        if (targeted === undefined) return prev;
        const memberSettled =
          targeted.status === "completed" || targeted.status === "failed" || targeted.status === "stopped";
        return memberSettled || isExpertTeamTerminal(run) ? null : prev;
      });
      const shouldGrow = willInsertLiveRunCard(
        run.parentSessionId,
        run.clientMessageId,
        (items) => items.some((item) => item.kind === "expert-team-run" && item.teamRunId === run.teamRunId),
      );
      setChatTabs((prev) =>
        prev.map((tab) => {
          if (tab.sessionId !== run.parentSessionId) return tab;
          const nextItems = insertExpertTeamRunCard(tab.items, {
            teamRunId: run.teamRunId,
            clientMessageId: run.clientMessageId,
            allocateId: allocId,
          });
          return nextItems === tab.items ? tab : { ...tab, items: nextItems };
        }),
      );
      if (shouldGrow) noteContentGrowth();
    };
    /**
     * 终态历史被淘汰:只删除对应聚合卡条目,绝不删除用户/助手消息或 Artifact 卡。
     * 清理必须先过 `shouldRemoveExpertTeamRunCard` 校验 generation/parent/revision/终态，
     * 被 reducer 拒收的跨代或过期移除帧绝不得误删活卡。
     */
    const applyExpertTeamRemove = (event: Extract<RpcEvent, { event: "expertTeam/run-remove" }>) => {
      const action = {
        type: "remove" as const,
        generation: event.generation,
        revision: event.revision,
        teamRunId: event.teamRunId,
        parentSessionId: event.parentSessionId,
      };
      const previous = expertTeamRunsRef.current;
      const accepted = shouldRemoveExpertTeamRunCard(previous, action);
      const removedRun = previous.runs.get(event.teamRunId);
      applyExpertTeamState(action);
      if (!accepted) return;
      removeExpertTeamCards((item) => item.teamRunId === event.teamRunId);
      clearExpertTeamRunUiState(
        new Set([event.teamRunId]),
        removedRun === undefined ? [] : [removedRun],
      );
    };
    const applyEvent = (event: RpcEvent) => {
      if (cancelled) return;
      // 专家团运行帧在会话消息处理之前拦截:它们没有父会话 token/tool 语义。
      if (event.event === "expertTeam/run") {
        applyExpertTeamRun(event);
        return;
      }
      if (event.event === "expertTeam/run-remove") {
        applyExpertTeamRemove(event);
        return;
      }
      // 子代理事件在父消息流之前拦截:它们没有父会话的 token/tool 语义。
      if (event.event === "subagent/run" || event.event === "subagent/run-remove") {
        applySubagentEvent(event);
        return;
      }
      // WS ready 后对所有已绑定父会话补拉 snapshot;ready 本身不解除冻结,
      // 只有对账完成的 snapshot 才清 frozenAt(设计 D6/D7)。此步必须早于下方
      // 所有早退闸门:sidecar/status 没有会话归属,后台自动化运行期间也照样对账,
      // 否则断线重连后 run 卡会停在冻结态(计时冻结、终止禁用)直到下一次重连。
      if (event.event === "sidecar/status" && event.ready) {
        // 产品修复:ready 说明新的执行进程已接管同一来源。断连时置位的死锁存
        // (setSidecarDead(true))只有这里能撤销——否则一次瞬时断连之后,即使宿主
        // 已重连成功,发送/停止/自动化仍被永久禁用,只能重启应用。
        setSidecarDead(false);
        reconcileEpochRef.current += 1;
        reconcileBoundSubagentRuns();
        reconcileBoundExpertTeamRuns();
        // 规格 §11：事件丢失后的结果文件同样在 ready 时对账，不只等历史打开/运行结束。
        reconcileBoundArtifacts();
        // 重连后 `knowledge/citation` 也可能丢：对所有已绑定会话补拉挂载表与持久化引用。
        restoreBoundSessionKnowledge();
        // 断连期间可能漏掉 `skill-suggestion/changed`：重连 ready 后同步一次权威候选列表。
        void refreshSkillSuggestions();
      }
      /**
       * 本次发送的应答还没回来：把尚不能结算的早到事件按到达顺序暂存。
       * 上一回合仍在执行时它的事件照常即时处理——不能为了新发送而缓冲。
       */
      const holdEarlyEvent = (incoming: RpcEvent): boolean => {
        if (incoming.event === "session/queue-start" || incoming.event === "session/queue-fail") {
          // 已能匹配某条等待消息的队列事件照常即时处理。
          if (queueItemTab(incoming.queueItemId) !== undefined) return false;
          const pending = pendingSendOfTab(incoming.tabId);
          if (pending === undefined) return false;
          pending.buffered.push(incoming);
          return true;
        }
        // 同会话新排队回合在 waiting 应答前早到的待办：只按本次发送的锚点进入本次缓冲。
        // 该分支必须先于 running-turn 守卫：goalIntermediate 保留前端 running 期间，
        // 本次排队回合的 todo_write 也不能被守卫当成上一回合的事件丢掉；
        // 上一回合或他项的事件 clientMessageId 不匹配，天然不进这里的缓冲。
        // 全新标签的首发还没有 sessionId，所以按锚而不是按会话查找在途发送。
        if (incoming.event === "tool/start" && incoming.name === "todo_write") {
          const pending = findPendingSendByClientMessageId(pendingSendsRef.current.values(), incoming.clientMessageId);
          if (pending !== undefined && incoming.clientMessageId === pending.clientMessageId) {
            pending.buffered.push(incoming);
            return true;
          }
          return false;
        }
        // Q4-I3: 本次发送的普通工具早到（含与它配对的结束事件）同样按锚点暂存，
        // 避免在应答回来清掉 `notStarted` 前落入上一回合、导致当前右栏漏活动。
        if (incoming.event === "tool/start") {
          const pending = findPendingSendByClientMessageId(pendingSendsRef.current.values(), incoming.clientMessageId);
          if (pending !== undefined && incoming.clientMessageId === pending.clientMessageId) {
            pending.buffered.push(incoming);
            return true;
          }
          return false;
        }
        if (incoming.event === "tool/end") {
          const pending = findPendingForToolEnd(pendingSendsRef.current.values(), incoming);
          if (pending !== undefined) {
            pending.buffered.push(incoming);
            return true;
          }
          return false;
        }
        // 引用推送可能先于 `session.send` 应答到达：按本次发送的持久锚点暂存，
        // 应答确认归属后再随缓冲重放（规格 §9.1）。
        if (incoming.event === "knowledge/citation") {
          const pending = findPendingSendByClientMessageId(
            pendingSendsRef.current.values(),
            incoming.citation.clientMessageId,
          );
          if (pending !== undefined) {
            pending.buffered.push(incoming);
            return true;
          }
          return false;
        }
        const isGoalEvent = incoming.event === "session/end" || incoming.event === "goal/state"
          || incoming.event === "goal/round" || incoming.event === "goal/round-limit";
        if (!isGoalEvent) return false;
        const sessionId = sessionIdOfEvent(incoming);
        // 停止后的空闲结束属于上一回合：停止闩锁还扣着或过期标记仍在时，它必须随即走
        // 主链的搁置/过期标记处理——排队、未启动或失败的应答会连同缓冲一起丢掉它，
        // 残留标记随之吞掉下一回合自己的结束（R-2）。
        if (stopRequestedForSession(sessionId) || staleIdleRef.current.some((item) => item.sessionId === sessionId)) return false;
        const pending = pendingSendOfSession(sessionId);
        if (pending === undefined) return false;
        // 本次在途发送已收到同会话未认领的 queue-start 时，后续 goal/* 与 session/end 属于
        // 该排队回合（即便 goalIntermediate 让前端仍维持 running === true），必须继续留在缓冲中。
        const pendingQueuedStarted = hasBufferedQueueStartForSession(pending.buffered, sessionId);
        if (!pendingQueuedStarted) {
          if (tabRunOf(pending.tabId).running && tabTurnOf(pending.tabId).sessionId === sessionId) return false;
          // 跨标签同会话:任一标签正把这个会话作为执行中的回合跟踪时,这条事件属于
          // 那个回合,必须照常即时结算——进本发送的 pending 缓冲会被 waiting 应答的
          // 按 queueItemId 过滤丢弃,那个标签将永久 running(最终评审 Important 1)。
          const turnTab = turnTabForSession(sessionId);
          if (turnTab !== undefined && tabRunOf(turnTab).running && tabTurnOf(turnTab).sessionId === sessionId) return false;
        }
        pending.buffered.push(incoming);
        return true;
      };
      if (holdEarlyEvent(event)) return;
      if (event.event === "session/end") {
        // 停止票据与代际都按事件所属标签读取：另一个标签的当前 epoch 不能判定这一条结束。
        const eventTabId = tabIdForSession(event.sessionId);
        const eventEpoch = tabTurnOf(eventTabId).epoch;
        const owner = stopOwnerForSession(event.sessionId);
        if (owner !== undefined && isStopPending(owner.turn.pending, event.sessionId)) {
          heldEndsRef.current.push(event);
          return;
        }
        const consumed = consumeStaleIdle(staleIdleRef.current, event, eventEpoch);
        staleIdleRef.current = consumed.stale;
        if (consumed.drop) return;
      }
      // 后台任务事件：更新任务运行角标并刷新数据。运行对话标签只由 run-task 创建。
          if (event.event === "automation/run-start") {
            automationActiveRef.current = true;
            // 只记账在途运行：标签创建统一走 run-task（规格 §7.2 单一路径）。
            setRunningRuns((prev) => {
              const next = new Map(prev);
              next.set(event.runId, { automationId: event.automationId });
              return next;
            });
            return;
          }
          if (event.event === "automation/run-task") {
            // 本次运行创建的运行子任务：创建或补齐唯一的 `run-<runId>` 标签。
            // 查找键依次为 tabId、taskId、sessionId（同一会话只允许一个标签）。
            const task = event.task;
            const tabId = `run-${event.runId}`;
            const existing = chatTabsRef.current.find((tab) => tab.id === tabId)
              ?? chatTabsRef.current.find((tab) => tab.taskId === task.id)
              ?? chatTabsRef.current.find((tab) => tab.sessionId === event.sessionId);
            const targetId = existing?.id ?? tabId;
            const link = {
              label: task.name,
              projectId: task.projectId,
              sessionId: event.sessionId,
              automationId: event.automationId,
              taskId: task.id,
            };
            const shouldGrow = existing !== undefined
              && automationRunUserItem(event.runId, task.name, existing.items) !== undefined;
            setChatTabs((prev) => {
              const found = prev.find((tab) => tab.id === targetId);
              if (found) {
                // 复用标签:同一 run 的重复 run-task/回放不追加第二条 user 条目。
                const runUser = automationRunUserItem(event.runId, task.name, found.items);
                const items = runUser === undefined
                  ? found.items
                  : [...found.items, { id: allocId(), ...runUser }];
                return prev.map((tab) => (tab.id === targetId ? { ...tab, ...link, items } : tab));
              }
              // 新建标签:锚定的 user 条目放在既有「自动化运行中…」note 之前,与历史回放的首条用户消息同形。
              const initialItems: ChatItem[] = [{ id: allocId(), kind: "note" as const, text: "自动化运行中…" }];
              const runUser = automationRunUserItem(event.runId, task.name, initialItems);
              return [
                ...prev,
                {
                  id: targetId,
                  ...link,
                  items: runUser === undefined ? initialItems : [{ id: allocId(), ...runUser }, ...initialItems],
                  sessionFailed: false,
                  pendingPick: false,
                },
              ];
            });
            if (shouldGrow) noteContentGrowth(targetId);
            // 仅手动触发时聚焦；调度运行只在分区出现，不抢上下文。
            if (event.trigger === "manual") setActiveTab(targetId);
            // 新 Task 已落盘：刷新权威快照，供侧栏、运行记录跳转与失效对账使用。
            void refreshTasks();
            return;
          }
          if (event.event === "automation/missed") {
            // 错过补跑被跳过：刷新任务列表 + 累积本次会话的 missed 横幅计数（Task 11，dismiss 后不再累积）。
            void refreshAutomations();
            setMissedBanner((prev) => ({ ...prev, count: nextMissedCount(prev.count, prev.dismissed) }));
            return;
          }
          if (event.event === "automation/run-end") {
            // 只摘自己这一条 runId:同一任务的另一条并发运行仍在途时,任务行的
            // 「停止」与角标不得提前消失。
            setRunningRuns((prev) => {
              const next = new Map(prev);
              next.delete(event.runId);
              return next;
            });
            automationActiveRef.current = false;
            // 运行对话标签统一投影结果卡（过程 token 已由 sessionId 路由进同一标签）。
            if (event.sessionId) {
              const sessionId = event.sessionId;
              const target = boundTabFor(sessionId);
              if (target) {
                // 文案单一来源在 runTabsLogic（重启重建的回填脚注复用同一映射）。
                const resultLabel = runResultNoteText(event.status);
                // 实时路径：run 直接由当前 run-end 事件构造，不额外拉运行列表或猜事件顺序。
                const run = automationResultRunFromEvent(event);
                // 运行封套边界：run-end 时刻已存在的条目才参与投影。函数式读取按队列
                // 顺序执行，prev 已含同一批事件；读取摘要期间用户续聊的回复不在边界内，
                // 投影后原样保留（不被当成封套删除）。
                const envelopeItems = readTabItems(target);
                void (async () => {
                  const boundaryIds = new Set((await envelopeItems).map((item) => item.id));
                  // created 事件丢失时用 RunSummary.artifactId + artifact.get/list 补齐；
                  // 摘要暂不可读时投影成可重试占位，不把 created 改成 failed。
                  const artifact = run.artifactOutcome === "created" && run.artifactId
                    ? await fetchArtifactSummary(sessionId, run.artifactId)
                    : undefined;
                  const stillBound = chatTabsRef.current.some((tab) => tab.id === target && tab.sessionId === sessionId);
                  setChatTabs((prev) =>
                    prev.map((tab) => {
                      // 等待摘要期间标签可能被关闭或改绑：迟到的应答只写仍属于该会话的标签。
                      if (tab.id !== target || tab.sessionId !== sessionId) return tab;
                      // 新协议只展示唯一结果卡/失败卡；无 artifactOutcome 的旧运行仍走旧折叠。
                      // 投影只替换边界内的条目，边界后追加的续聊条目原样接回。
                      return {
                        ...tab,
                        items: applyRunEndProjection(
                          tab.items,
                          boundaryIds,
                          (prefix) => projectAutomationResult(prefix, run, artifact, (sourceText) => ({
                            id: allocId(),
                            kind: "attachment" as const,
                            sourceText,
                          })),
                          { id: allocId(), kind: "note" as const, text: resultLabel },
                        ),
                      };
                    }),
                  );
                  if (stillBound) noteContentGrowth(target);
                })();
                // 运行的权威结束事件；session/end 可能被 stale-idle 闸门丢弃。
                applyFinalForTab(target, event.sessionId, {
                  kind: "run-end",
                  interrupted: !event.ok || event.status === "cancelled",
                });
              }
            }
            void refreshAutomations();
            void refreshSessions();
            // 只有失败/超时才发系统失败通知；用户主动取消不是失败，missed 走应用内横幅
            // （missed 从未经过 run-end，见 automation/missed 分支）。
            if (runEndNeedsFailureNotice(event.status)) {
              const name = automationsRef.current.find((item) => item.id === event.automationId)?.name ?? "任务";
              const statusLabel = event.status === "timeout" ? "超时" : "失败";
              void notifyRunFailed(`「${name}」运行${statusLabel}`, "点击 HuaAnWork 查看运行详情");
            }
            return;
          }
      // 全局目录变更事件没有会话归属:必须在下方自动化泄漏门之前刷新,否则后台运行
      // 期间创建技能/智能体的变更信号被吞(与 sidecar/status 同款顺序契约)。只驱动
      // 列表与补全刷新,不写对话条目,自动化会话触发的变更同样安全。
      if (event.event === "agent/changed") {
        setAgentChangeSignal((prev) => prev + 1);
        // 智能体草稿提交/撤销不发 skill-suggestion/changed，activeDraftSessionIds 会滞后；
        // 这条在自动化闸门之前，运行期间也能同步停靠卡的草稿抑制态。
        void refreshSkillSuggestions();
        void rpcCall<{ items: AgentListItem[] }>("agent.invocableList")
          .then((res) => {
            if (!cancelled) setAtCatalog(Array.isArray(res.items) ? res.items : []);
          })
          .catch(() => {
            // 目录暂不可读时保留旧补全数据
          });
        return;
      }
      if (event.event === "expertTeam/changed") {
        // 定义写路径无会话归属：驱动专家团页重拉列表和 `@` 团队补全，不写对话条目，
        // 自动化运行期间也照常刷新（与 agent/changed 同款顺序契约）。
        setExpertTeamChangeSignal((prev) => prev + 1);
        void rpcCall<{ teams: ExpertTeam[] }>("expertTeam.invocableList")
          .then((res) => {
            if (!cancelled) setExpertTeamCatalog(Array.isArray(res.teams) ? res.teams : []);
          })
          .catch(() => {
            // 目录暂不可读时保留旧补全数据
          });
        return;
      }
      if (event.event === "skill/changed") {
        // 技能变化只驱动技能页与 `/` 补全，不再让智能体信号冒充技能变更。
        setSkillChangeSignal((prev) => prev + 1);
        void rpcCall<{ skills: InvocableSkillInfo[] }>("skill.invocableList")
          .then((listed) => {
            if (!cancelled) setSlashCatalog(Array.isArray(listed.skills) ? listed.skills : []);
          })
          .catch(() => {
            // 目录暂不可读时保留旧补全数据
          });
        return;
      }
      if (event.event === "skill-suggestion/changed") {
        // 候选变更无会话归属（与 skill/changed 解耦）：在自动化/会话闸门之前同步权威候选列表，
        // 只驱动停靠卡、侧栏角标、「我的技能」队列与权限设置页 OS 状态刷新，绝不写入任何对话条目。
        void refreshSkillSuggestions();
        setSkillDiscoverySignal((prev) => prev + 1);
        return;
      }
      if (event.event === "knowledge/changed") {
        // 库摘要变更没有会话归属：自动化运行期间也要刷新维护页（与 agent/changed 同款顺序契约）。
        setKnowledgeChangeSignal((prev) => prev + 1);
        return;
      }
      if (event.event === "knowledge/event") {
        // 已落盘的整理/同步事件：只交给知识库页按所属库并入列表，不写对话条目。
        setLatestKnowledgeEvent({ kbId: event.kbId, record: event.record });
        return;
      }
          // 事件路由（review A4）：自动化运行会话（huaanwork-auto- / huaanwork-chat-auto- 前缀）
          // 自身的 token/tool/approval/diff/session-end 只在绑定了运行对话标签时渲染（路由进该标签），
          // 否则永不写入用户对话流——即便并发多运行、run-end 角标时序滞后也不泄漏
          // （布尔角标只在下方作兜底）。
          const eventSessionId = "sessionId" in event ? event.sessionId : undefined;
          const boundTab = boundTabFor(eventSessionId);
          if (typeof eventSessionId === "string" && isAutomationSessionId(eventSessionId) && !boundTab) return;
          // 知识库整理槽与自动技能发现归纳槽都不是用户会话:它们的流式/结束/工具事件永不写入对话流（规格 §5.3 #8）。
          if (typeof eventSessionId === "string" && isKbOrganizeSessionId(eventSessionId)) return;
          if (typeof eventSessionId === "string" && isSkillDiscoverySessionId(eventSessionId)) return;
          // 运行期间其余非用户会话事件（子代理、旧 sidecar 无归因事件）维持抑制；
          // 用户自身会话（huaanwork-chat- / huaanwork-<digest>）与绑定运行标签的事件照常渲染，
          // 并发 Chat 回合不再被全局布尔误伤（「运行中看直播」的路由前提）。
          if (automationActiveRef.current && !isUserSessionId(eventSessionId) && !boundTab) return;
      // 智能体包事件：会话内提示与结构化创建确认卡。列表刷新信号（agent/changed）
      // 无会话归属,已在自动化泄漏门之前处理。放在门后的事件不会写进可见对话标签。
      if (event.event === "knowledge/citation") {
        // 父子会话的溯源芯片：按根会话归集，渲染时再按 `clientMessageId` 挂到用户回合的
        // 最后一条助手气泡下；不写聊天条目、也不改挂载选择（规格 §9.1）。
        const citation = event.citation;
        setCitationsBySession((prev) => ({
          ...prev,
          [event.sessionId]: mergeTurnCitations(prev[event.sessionId], citation),
        }));
        return;
      }
      if (event.event === "agent/notice") {
        // 草稿终态（提交/提案失败）只发 notice：同步一次候选，释放 activeDraftSessionIds 抑制。
        void refreshSkillSuggestions();
        const target = targetTabFor(eventSessionId);
        if (target) {
          lastAgentNoticeRef.current[target] = event.text;
          noteTab(target, event.text);
        }
        return;
      }
      if (event.event === "agent/confirm") {
        // 草稿起点：确认卡出现即意味着该会话有活跃草稿，停靠卡须立即让位。
        void refreshSkillSuggestions();
        const target = targetTabFor(eventSessionId);
        if (target) {
          setChatTabs((prev) =>
            prev.map((tab) =>
              tab.id === target
                ? { ...tab, items: [...tab.items, { id: allocId(), kind: "agent-confirm" as const, card: event.card }] }
                : tab,
            ),
          );
          noteContentGrowth(target);
        }
        return;
      }
      // 技能创建事件：确认卡/成功卡按会话归属路由，提示只写脚注。变更信号
      // （skill/changed）无会话归属,已在自动化泄漏门之前处理。
      if (event.event === "skill/confirm") {
        // 技能草稿起点/终态都不发 skill-suggestion/changed，这里同步 activeDraftSessionIds。
        void refreshSkillSuggestions();
        const target = targetTabFor(eventSessionId);
        if (target) {
          setChatTabs((prev) =>
            prev.map((tab) =>
              tab.id === target
                ? { ...tab, items: [...consumeSkillConfirmCards(tab.items), { id: allocId(), kind: "skill-confirm" as const, card: event.card }] }
                : tab,
            ),
          );
          noteContentGrowth(target);
        }
        return;
      }
      if (event.event === "skill/success") {
        void refreshSkillSuggestions();
        // 同一 draftId 的重放返回原数组：补偿事件不产生第二张成功卡。
        setChannelItems((items) => upsertSkillSuccess(consumeSkillConfirmCards(items), event, allocId), event.sessionId);
        return;
      }
      if (event.event === "skill/notice") {
        void refreshSkillSuggestions();
        // 仅取消成功的结构化终态消费活动确认卡；错误和一般 notice 不改变卡片状态。
        if (event.terminal === "cancelled") setChannelItems((items) => consumeSkillConfirmCards(items), event.sessionId, { growth: false });
        const target = targetTabFor(eventSessionId);
        if (target) noteTab(target, event.text);
        return;
      }
      // 结果页提交成功：先暂存摘要（run-end 投影与预览共用）；普通会话立即插卡，
      // 自动化运行标签等到 run-end 统一投影，同一 artifactId 只渲染一张卡。
      if (event.event === "artifact/created") {
        const artifact = event.artifact;
        artifactSummariesRef.current.set(artifact.artifactId, artifact);
        const target = boundTabFor(event.sessionId);
        if (!target) return;
        const tab = chatTabsRef.current.find((candidate) => candidate.id === target);
        if (tab?.automationId) return;
        setChatTabs((prev) =>
          prev.map((candidate) =>
            candidate.id === target
              ? { ...candidate, items: insertArtifactIntoHistory(candidate.items, artifact, allocId) }
              : candidate,
          ),
        );
        noteContentGrowth(target);
        return;
      }
      // 排队项出队/复检失败：早到的那条已在上方按 pending 暂存，这里只处理能归属的。
      if (event.event === "session/queue-start") {
        beginQueuedTurn(queueItemTab(event.queueItemId) ?? event.tabId, event.sessionId, event.queueItemId);
        return;
      }
      if (event.event === "session/queue-fail") {
        failQueuedTurn(queueItemTab(event.queueItemId) ?? event.tabId, event.queueItemId, event.reason);
        return;
      }
      // 差异按标签：只写该会话绑定的标签；不是可见标签时不改它、也不把右栏切到 diff。
      if (event.event === "diff") {
        const diffTab = tabIdForSession(event.sessionId);
        if (diffTab !== undefined) {
          setDiffsByTab((prev) => noteDiffForTab(prev, diffTab, event.text));
          if (activeTabRef.current === diffTab) setRightTab("diff");
        }
        return;
      }
          // 回合身份、停止票据与代际都按事件所属标签读取：另一个标签的回合不参与判定。
          const endTab = event.event === "session/end" ? targetTabFor(eventSessionId) ?? turnTabForSession(eventSessionId) : undefined;
          const endTurn = tabTurnOf(endTab);
          const userStopped = event.event === "session/end"
            && typeof eventSessionId === "string"
            && eventSessionId.length > 0
            && stopOwnerForSession(eventSessionId)?.turn.stopSessionId === eventSessionId;
          // 目标仍 active 时这条结束是官方续轮的中间结束：不清执行态、不撤停止按钮。
          const goalIntermediate = event.event === "session/end"
            && endTab !== undefined
            && event.ok
            && event.cancelled !== true
            && !userStopped
            && goalTurnRef.current.phases[eventSessionId ?? ""] === "active";
          const endsTrackedTurn = event.event === "session/end"
            && endTab !== undefined
            && !goalIntermediate
            && endTurn.sessionId === eventSessionId;
          // 官方续轮只恢复该标签自己的执行态；后台目标不能卡住其它标签。
          const goalRoundTab = event.event === "goal/round" ? turnTabForSession(eventSessionId) : undefined;
          const goalRoundDrives = goalRoundTab !== undefined && tabTurnOf(goalRoundTab).sessionId === eventSessionId;
          handleEvent(event, allocId, setReady, setChannelItems, setTurnRunningForSession, setChannelSessionFailed, async () => {
            await refreshSessions();
          }, sawReady, endsTrackedTurn, userStopped, goalRoundDrives);
          if (event.event === "session/end" && endsTrackedTurn && endTab !== undefined) {
            // 取消/失败的终局摘掉会话跟踪；正常结束留着它，目标续轮还要按会话判断。
            if (event.cancelled || !event.ok || userStopped) patchTabTurn(endTab, { sessionId: null });
          }
          if (userStopped && !event.cancelled) {
            // 停止闩锁只释放这一条会话自己的那份，别的标签的闩锁不动。
            const owner = stopOwnerForSession(eventSessionId);
            if (owner !== undefined) patchTabTurn(owner.tabId, { stopSessionId: null, stopping: false });
          }
          const kind = activityKind(event);
          const pulseTab = tabIdForSession(eventSessionId);
          if (kind && pulseTab !== undefined && tabTurnOf(pulseTab).sessionId === eventSessionId) {
            const at = Date.now();
            setTurnPulseByTab((prev) => ({ ...prev, [pulseTab]: { latest: kind, at } }));
            setNow(at);
          }
          if (event.event === "goal/state") {
            // 用户停止时官方驱动先在空闲处理里暂停目标，随后才是取消结束；
            // 只看现存停止信号（取消在飞 / 已扣闩锁），这条终态只结算、不写结论。
            const stopped = "phase" in event && stopRequestedForSession(event.sessionId);
            const action = "cleared" in event
              ? noteGoalEvent({ kind: "goal-cleared", sessionId: event.sessionId })
              : noteGoalEvent({
                kind: "goal-state",
                phase: event.phase,
                sessionId: event.sessionId,
                ...(stopped ? { stopped: true as const } : {}),
              });
            applyFinalForTab(targetTabFor(event.sessionId), event.sessionId, { kind: "goal-action", action });
            if (action.kind === "outcome") void appendTurnOutcome(event.sessionId);
          }
          if (event.event === "goal/round-limit") {
            const action = noteGoalEvent({ kind: "goal-round-limit", round: event.round, sessionId: eventSessionId });
            applyFinalForTab(targetTabFor(eventSessionId), eventSessionId, { kind: "goal-action", action });
            if (action.kind === "goal-stopped") void appendGoalStopped(action.round, eventSessionId);
          }
          if (event.event === "session/end") {
            const action = noteGoalEvent({
              kind: "session-end",
              sessionId: eventSessionId,
              ok: event.ok,
              ...(event.cancelled === true || userStopped ? { cancelled: true as const } : {}),
            });
            applyFinalForTab(targetTabFor(eventSessionId), eventSessionId, { kind: "session-end", ok: event.ok, cancelled: event.cancelled === true || userStopped });
            if (action.kind === "outcome") void appendTurnOutcome(eventSessionId);
          }
          if (event.event === "sidecar/status" && event.ready && authPhaseRef.current !== "logged-in") {
            pullAuthStatusRef.current();
          }
    };
    applySidecarEventRef.current = applyEvent;
    void (async () => {
      unlisten.push(await onSidecarEvent(applyEvent));
      unlisten.push(
        await onSidecarExit((payload) => {
          if (cancelled) return;
          setSidecarDead(true);
          // 执行进程没了：所有标签的回合都不可能再回报结束，执行态一并清空。
          tabRunsRef.current = {};
          setTabRuns({});
          // WS 断开:run 卡保留最后已知归属并冻结计时,不把断连当作 run 失败;
          // 迟到的对账应答由 epoch 丢弃,冻结只由下一次 snapshot 对账解除(设计 D7)。
          if (!payload.ready) {
            reconcileEpochRef.current += 1;
            setSubagentRuns((prev) => reduceSubagentRuns(prev, { type: "disconnect", at: Date.now() }));
            // 专家团只是冻结展示与操作:团队与成员状态保持最后已知值,直到快照对账解冻。
            applyExpertTeamState({ type: "disconnect", at: new Date().toISOString() });
          }
          // 执行进程没了，所有在途运行都不再可能回报 run-end；不清会让任务行、
          // 运行对话与工作区切换永久卡在「运行中」。
          setRunningRuns((prev) => (prev.size === 0 ? prev : new Map()));
          if (!payload.ready && !sawReady.current) setPluginFail("启动失败：请检查插件或配置后重启应用");
          // 用户主动停止不是崩溃：中性脚注、不标失败（失败标签会拉起红色横幅）。
          const exitNotice = hostExitNotice(hostStoppedByUserRef.current);
          const activeHasItems = chatTabsRef.current.some(
            (tab) => tab.id === activeTabRef.current && tab.items.length > 0,
          );
          setChatTabs((prev) =>
            prev.map((tab) =>
              tab.items.length > 0
                ? {
                    ...tab,
                    ...(exitNotice.sessionFailed ? { sessionFailed: true } : {}),
                    items: insertBeforeArtifactGroup(tab.items, { id: allocId(), kind: "note" as const, text: exitNotice.text }),
                  }
                : tab,
            ),
          );
          if (activeHasItems) noteContentGrowth();
        }),
      );
    })();
    return () => {
      cancelled = true;
      for (const fn of unlisten) fn();
    };
  }, []);

  const hydrateModels = useCallback((settings: ModelSettingsPayload) => {
    const next = applySettingsModels(settings);
    setSavedModels(next.models);
    setActiveModelId(next.activeId);
    setWorkAllowNetwork(settings.allow_network === true);
    setKeepAwake(settings.keep_awake !== false);
    setGuardMode(parseGuardMode(settings.guard_mode));
  }, []);

  const refreshModelLabel = useCallback(async () => {
    try {
      hydrateModels(await rpcCall<ModelSettingsPayload>("settings.get"));
    } catch {
      // 设置页关闭时刷新失败：保留现有模型列表，等下次设置读写再同步。
    }
  }, [hydrateModels]);

  /**
   * 发送区选择模型：只改这个标签（不切全局当前模型）。标签已绑定子任务时用 Task 9 的
   * `task.setModel` 写回任务；还没有任务的标签先记在本地，发送时随 `session.send` 交给宿主。
   */
  async function selectTabModel(id: string) {
    const tab = chatTabs.find((item) => item.id === activeTab);
    if (!tab) return;
    setModelPickByTab((prev) => ({ ...prev, [tab.id]: id }));
    if (!tab.taskId) return;
    try {
      const saved = await setTaskModel({ taskId: tab.taskId, modelId: id });
      setProjectTasks((prev) => prev.map((task) => (task.id === saved.task.id ? saved.task : task)));
    } catch (error) {
      noteTab(tab.id, `模型选择未保存：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function applyThemePref(next: ThemePref) {
    setTheme(next);
    applyHtmlTheme(resolveTheme(next, window.matchMedia("(prefers-color-scheme: dark)").matches));
    await rpcCall("settings.set", { theme: next });
    persistThemeMirror(next);
  }

  /** 自动化页右上角快捷开关：与设置「账户」页的保持系统唤醒开关共用同一持久化字段。 */
  async function toggleKeepAwake(next: boolean) {
    try {
      hydrateModels(await rpcCall<ModelSettingsPayload>("settings.set", { keep_awake: next }));
    } catch {
      // 忽略：下次 automation.list 刷新触发的效果会按当前（未更新）值重试
    }
  }

  /** 持久化护栏档位；失败回滚 chip 显示并提示（磁盘实际值不变）。 */
  async function persistGuardMode(requested: GuardMode) {
    if (guardPersistBusy.current) return;
    guardPersistBusy.current = true;
    try {
      setGuardModeError("");
      const result = await commitGuardMode(guardMode, requested, (mode) =>
        rpcCall("settings.set", { guard_mode: mode }),
      );
      setGuardMode(result.mode);
      if (result.error) setGuardModeError("保存失败，请重试");
    } finally {
      guardPersistBusy.current = false;
    }
  }

  /** chip 点击：先算下一档；切入 full 需确认，其余直接持久化。 */
  function requestGuardMode() {
    const requested = nextGuardMode(guardMode);
    if (shouldConfirmFull(requested)) {
      setGuardModeConfirm(requested);
      return;
    }
    void persistGuardMode(requested);
  }

  const markSidecarReady = useCallback(() => {
    sawReady.current = true;
    setReady(true);
  }, []);

  const refreshAfterLogin = useCallback(() => {
    void rpcCall<{ ready?: boolean }>("status.get")
      .then((status) => {
        if (status.ready) {
          markSidecarReady();
          void refreshProjects();
          void refreshAutomations();
          void refreshTasks();
          void refreshSessions();
          void bindDefaultTabSessions();
        }
      })
      .catch(() => undefined);
  }, [markSidecarReady]);

  const applyAuthStatus = useCallback((status: AuthStatus) => {
    if (status.state === "logged-in") {
      setUsername(status.username ?? "");
      setAuthPhase("logged-in");
      refreshAfterLogin();
      return;
    }
    if (status.state === "needs-register" || status.state === "logged-out") {
      setAuthPhase(status.state);
      if (status.username) setUsername(status.username);
    }
  }, [refreshAfterLogin]);

  const pullAuthStatus = useCallback(() => {
    void rpcCall<AuthStatus>("auth.status")
      .then((status) => {
        markSidecarReady();
        applyAuthStatus(status);
      })
      .catch(() => {
        /* 保持 unknown，等 sidecar/status 再拉一次 */
      });
  }, [applyAuthStatus, markSidecarReady]);
  pullAuthStatusRef.current = pullAuthStatus;

  useEffect(() => {
    void (async () => {
      const settingsP = rpcCall<ModelSettingsPayload & { theme?: unknown }>("settings.get")
        .then((settings) => {
          markSidecarReady();
          const pref = parseTheme(settings.theme);
          setTheme(pref);
          applyHtmlTheme(resolveTheme(pref, window.matchMedia("(prefers-color-scheme: dark)").matches));
          persistThemeMirror(pref);
          hydrateModels(settings);
        })
        .catch(() => {
          /* 启动 settings.get 失败：不改首帧镜像，不写 localStorage */
        });
      const authP = Promise.resolve().then(() => pullAuthStatus());
      await Promise.allSettled([settingsP, authP]);
    })();
  }, [hydrateModels, markSidecarReady, pullAuthStatus]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (theme !== "system") return;
      applyHtmlTheme(resolveTheme("system", media.matches));
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [theme]);

  useEffect(() => {
    chatTabsRef.current = chatTabs;
  }, [chatTabs]);

  /**
   * 运行标签失效对账（规格 §7.2 ①）：关闭 taskId 已不在权威快照里的自动化运行标签
   * （删除运行/自动化/prune 之后）。
   * 只在 tasks 快照自身更新后执行，不能跟运行数据一起重跑：run-task 先建标签再 refreshTasks，
   * 快照回来之前任何一次刷新（另一条运行的 run-end、stop、missed、开项目或切到自动化视图）
   * 都会拿运行前的旧快照把刚建的标签误关成骨架；refreshTasks 的单调序号已保证晚写的快照必含新 Task。
   * 首次 task.list 成功（tasksLoaded）之前不做：启动并发时的空列表不是删除证据。
   */
  useEffect(() => {
    if (!tasksLoaded) return;
    // 整段合成（多张失效标签逐张关闭 + active 选择）在 automationRunLink 里，有独立单测；
    // 复用 closeRunTabsForSession 的关闭范围与 active 选择规则（不另写关闭路径）。
    const result = reconcileStaleAutomationTabs(chatTabsRef.current, projectTasks, activeTabRef.current);
    // 没有标签被关时结果与输入引用相等：不产生多余的状态更新。
    if (result.tabs === chatTabsRef.current) return;
    setChatTabs(result.tabs);
    setActiveTab(result.nextActiveId);
  }, [projectTasks, tasksLoaded]);

  /**
   * 为「Run.taskId 能解析到现存 Task」的运行重建骨架标签（规格 §7.2 ②），内容首开时懒加载
   * （见 runBackfill effect），去重键 run-<runId> 与实时创建相同，幂等。
   * 首次 task.list 成功（tasksLoaded）之前不重建：启动并发时的空列表不是权威快照。
   * 删除过运行记录的会话进抑制集：最新一条被抑制时整个任务跳过，不退回更早的运行。
   */
  useEffect(() => {
    if (!tasksLoaded) return;
    // 只 append 不重置，chatTabs 恒非空不变量不破。
    const rebuild = runTabsToRebuild(
      automations,
      automationRuns,
      projectTasks,
      new Set(chatTabsRef.current.map((tab) => tab.id)),
      suppressedRunSessionIdsRef.current,
    );
    if (rebuild.length === 0) return;
    setChatTabs((prev) => {
      const have = new Set(prev.map((tab) => tab.id));
      const additions = rebuild
        .filter((descriptor) => !have.has(descriptor.tabId))
        .map((descriptor): ChatTab => ({
          id: descriptor.tabId,
          label: descriptor.label,
          items: [{ id: allocId(), kind: "note" as const, text: "自动化运行记录（打开时加载）" }],
          sessionFailed: false,
          projectId: descriptor.projectId,
          pendingPick: false,
          sessionId: descriptor.sessionId,
          automationId: descriptor.automationId,
          taskId: descriptor.taskId,
          runPlaceholder: true,
        }));
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
  }, [automations, automationRuns, projectTasks, tasksLoaded]);

  useEffect(() => {
    subagentRunsRef.current = subagentRuns;
  }, [subagentRuns]);

  /** 切 tab 或离开主视图取消确认态:确认对象可能已不在当前视图里(设计 D17 的 UI 边界)。 */
  useEffect(() => {
    setConfirmingTarget((prev) => (prev === null ? prev : null));
  }, [activeTab, view]);

  /** 右栏切离进度页或收起时只清右栏发起的确认态,不影响主流卡上的行内确认。 */
  useEffect(() => {
    if (rightTab === "progress" && !rightCollapsed) return;
    setConfirmingTarget((prev) => (prev?.surface === "progress" ? null : prev));
  }, [rightTab, rightCollapsed]);

  /** 专家团确认目标同样按视图归属清理:切 tab/离开主视图后不得继续对旧卡确认。 */
  useEffect(() => {
    setExpertTeamConfirming((prev) => (prev === null ? prev : null));
  }, [activeTab, view]);

  /** 右栏收起或切离进度页时只清右栏发起的团队确认，主流行内确认不受影响。 */
  useEffect(() => {
    if (rightTab === "progress" && !rightCollapsed) return;
    setExpertTeamConfirming((prev) => (prev?.surface === "progress" ? null : prev));
  }, [rightTab, rightCollapsed]);

  useEffect(() => {
    // 分享同一秒表:任一标签的回合、子代理或专家团运行活跃时都走;每张运行卡不得自建 interval。
    if (!anyTabRunning && !hasAnyActiveSubagentRun && !hasAnyActiveExpertTeamRun) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [anyTabRunning, hasAnyActiveSubagentRun, hasAnyActiveExpertTeamRun]);

  useEffect(() => {
    const bridge = hostLivenessBridge();
    if (!bridge) return;
    let alive = true;
    const observe = (phase: HostLivenessPhase) => {
      hostStoppedByUserRef.current = phase === "stopped";
      setHostPhase(phase);
      // WebSocket 关闭可能先于停止确认到达:撤回关闭路径误标在标签上的失败横幅。
      clearFailuresInTabs(phase, setChatTabs);
    };
    // 探活上报的是「在跑几轮」:占名额的执行中标签 + 在途运行,不能按任务 id 去重。
    const report = () => bridge.reportTurns(runningTurnCount + runningRuns.size);
    report();
    void bridge.read().then((state) => {
      if (!alive) return;
      observe(state.phase);
      report();
    }).catch(() => {});
    const stop = bridge.onChange((state) => {
      observe(state.phase);
      report();
    });
    return () => {
      alive = false;
      stop();
    };
  }, [runningTurnCount, runningRuns]);

  /**
   * 重启重建的运行对话骨架：首次打开时懒加载运行日志回填内容（不调 session.resume、
   * 不切工作区——激活不抢上下文，工作区对齐推迟到发送时由 send() 做）。
   * busy ref 防 RPC 在飞期间（chatTabs 还是旧快照）重复触发与 StrictMode 双调；
   * 回填失败关闭骨架并提示（规格 §7.2）：不留可输入却打不开会话的标签。
   */
  const runBackfillBusyRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const tab = chatTabs.find((item) => item.id === activeTab);
    if (!tab?.automationId || !tab.runPlaceholder || !tab.sessionId) return;
    if (runBackfillBusyRef.current.has(tab.id)) return;
    runBackfillBusyRef.current.add(tab.id);
    const tabId = tab.id;
    const sessionId = tab.sessionId;
    const automationId = tab.automationId;
    void (async () => {
      try {
        const opened = await rpcCall<{ records?: SessionDetailRecord[] }>("session.open", { sessionId });
        const view: SessionLogView = {
          sessionId,
          title: tab.label,
          log: "",
          records: Array.isArray(opened.records) ? opened.records : [],
        };
        // 历史回填使用持久化 RunSummary（实时路径用 run-end 事件，二者不混用）；
        // created 主卡按 artifactId 从列表快照补齐，全部按确定锚点插入。
        const run = findRunForSession(automationRuns, automationId, sessionId);
        const artifacts = await listSessionArtifacts(sessionId);
        const primary = run?.artifactId
          ? artifacts.find((artifact) => artifact.artifactId === run.artifactId)
          : undefined;
        let items: ChatItem[] = [
          ...projectAutomationResult(
            historyToChatItems(view),
            run ? automationResultRunFromSummary(run) : {},
            primary,
            (sourceText) => ({ id: allocId(), kind: "attachment" as const, sourceText }),
          ),
        ];
        // 按 sessionId 匹配所属 run 取结果脚注：重建后同一任务又跑了新 run 也不会拿错。
        if (run) items.push({ id: allocId(), kind: "note", text: runResultNoteText(run.status) });
        for (const artifact of artifacts) {
          items = [
            ...insertArtifactIntoHistory(items, artifact, allocId, run ? { automationId, summary: run } : undefined),
          ];
        }
        setChatTabs((prev) =>
          prev.map((item) => (item.id === tabId
            ? { ...item, items, runPlaceholder: false, turnFinalByUserId: historicalTurnFinalByUserId(items), turnFinalWithoutUser: true }
            : item)),
        );
        noteContentGrowth(tabId);
        // 历史回放只有消息条目:补拉宿主快照,把重启前的子代理与专家团运行卡补回来。
        void reconcileSubagentRuns(tabId, sessionId);
        void reconcileExpertTeamRuns(tabId, sessionId);
        // 自动化运行回填：同样回填该会话的挂载选择与持久化引用（规格 §9.1）。
        void restoreSessionKnowledge(sessionId);
      } catch (error) {
        // 回填失败：关闭该骨架标签，并把错误落到接手当前视图的标签上（规格 §7.2）。
        // 不保留绑着打不开会话的可输入标签，也不在旧会话上继续写消息。
        const message = error instanceof Error ? error.message : String(error);
        const result = closeRunTabsForSession(chatTabsRef.current, sessionId, activeTabRef.current);
        // 标签已关：清掉在飞标记，重建出同 id 骨架时允许再试一次回填。
        runBackfillBusyRef.current.delete(tabId);
        setChatTabs(result.tabs);
        setActiveTab(result.nextActiveId);
        noteTab(result.nextActiveId, `运行记录加载失败（${message}），已关闭该运行标签`);
      }
    })();
  }, [activeTab, chatTabs, automationRuns]);

  useEffect(() => {
    workspaceRef.current = workspace;
    sessionsRef.current = sessions;
    projectsRef.current = projects;
  }, [workspace, sessions, projects]);

  // 进入自动化页面时拉取数据（页面为跨项目全局视图，无需聚焦项目）
  useEffect(() => {
    if (view !== "automations") return;
    void refreshAutomations();
  }, [view]);

  // 知识库目录：登录后拉一次，之后随 `knowledge/changed` 信号刷新（选择器与计数共用）。
  useEffect(() => {
    if (authPhase !== "logged-in") return;
    void refreshKnowledgeBases();
  }, [authPhase, knowledgeChangeSignal]);

  // 关掉的标签不再保留挂载记录：标签 id 不会被下一轮会话复用（运行标签同 id 重建也不继承旧选择）。
  useEffect(() => {
    setKbPickByTab((prev) => {
      const alive = new Set(chatTabs.map((tab) => tab.id));
      const stale = Object.keys(prev).filter((id) => !alive.has(id));
      if (stale.length === 0) return prev;
      const next = { ...prev };
      for (const id of stale) delete next[id];
      return next;
    });
    setKbMountNotice((prev) => (prev !== null && !chatTabs.some((tab) => tab.id === prev.tabId) ? null : prev));
  }, [chatTabs]);
  
  // 右侧面板「项目」页签：懒加载当前工作区文件树；首次可见时拉取，切换工作区后重新拉取。
  useEffect(() => {
    if (rightTab !== "files" || !workspace) return;
    if (treeRootRef.current === workspace && projectTree !== null) return;
    let cancelled = false;
    treeRootRef.current = workspace;
    setTreeError("");
    setProjectTree(null);
    void listTree(workspace, 4)
      .then((nodes) => {
        if (!cancelled) setProjectTree(Array.isArray(nodes) ? nodes : []);
      })
      .catch((error) => {
        if (cancelled) return;
        setTreeError(error instanceof Error ? error.message : String(error));
        setProjectTree([]);
      });
    return () => {
      cancelled = true;
    };
  }, [rightTab, workspace, projectTree]);

  // ⌘B 收起 / 展开导航；⌘K 新建任务；⌘, 打开设置
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (authPhaseRef.current !== "logged-in") return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const key = event.key.toLowerCase();
      if (key === "b") {
        event.preventDefault();
        setCollapsed((prev) => !prev);
      } else if (key === "k") {
        event.preventDefault();
        newTaskRef.current();
      } else if (event.key === ",") {
        event.preventDefault();
        setSettingsOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // ⌘K 监听在挂载期注册，通过 ref 调用最新渲染的 newTask
  useEffect(() => {
    newTaskRef.current = newTask;
  });

  function allocId() {
    const id = nextId.current;
    nextId.current += 1;
    return id;
  }

  /**
   * 团队运行 reducer 的唯一写入口:同步更新 ref 与 state,让挂载期事件闭包在下一次
   * 渲染前也能读到最新 generation/revision。被忽略的帧不触发重渲染。
   */
  function applyExpertTeamState(action: ExpertTeamRunAction): ExpertTeamRunsState {
    const next = reduceExpertTeamRuns(expertTeamRunsRef.current, action);
    if (next !== expertTeamRunsRef.current) {
      expertTeamRunsRef.current = next;
      setExpertTeamRuns(next);
    }
    return next;
  }

  /**
   * 从所有标签里删除聚合卡条目。`match` 缺省表示删除全部(仅 Host 换代快照使用);
   * 只过滤 `expert-team-run` 条目,用户/助手消息与 Artifact 卡永不受影响。
   */
  function removeExpertTeamCards(match?: (item: ExpertTeamRunCardItem) => boolean): void {
    setChatTabs((prev) => {
      let changed = false;
      const next = prev.map((tab) => {
        const items = tab.items.filter(
          (item) => item.kind !== "expert-team-run" || (match !== undefined && !match(item)),
        );
        if (items.length === tab.items.length) return tab;
        changed = true;
        return { ...tab, items };
      });
      return changed ? next : prev;
    });
  }

  /**
   * snapshot 对账(设计 D6):补拉父会话的权威 run 清单。
   *
   * - 请求前捕获对账代际,断连或再次 ready 后到达的应答直接丢弃;
   * - 成功才 dispatch `snapshot`(唯一能清除断连冻结的动作),并为该 tab 里
   *   尚无卡片的 run 补卡;快照路径允许回退到该 tab 最后一条用户消息;
   * - 失败只在同一代际内重试一次,之后留给下一次 ready 或发送触发。
   */
  async function reconcileSubagentRuns(
    chatId: string,
    parentSessionId: string,
    allowRetry = true,
  ): Promise<void> {
    const epoch = reconcileEpochRef.current;
    let snapshot: SubagentRunSnapshot;
    try {
      snapshot = await rpcCall<SubagentRunSnapshot>("subagent.list", { parentSessionId });
    } catch {
      if (!allowRetry || epoch !== reconcileEpochRef.current) return;
      setTimeout(() => {
        if (epoch !== reconcileEpochRef.current) return;
        void reconcileSubagentRuns(chatId, parentSessionId, false);
      }, SUBAGENT_RECONCILE_RETRY_MS);
      return;
    }
    if (epoch !== reconcileEpochRef.current) return;
    setSubagentRuns((prev) => reduceSubagentRuns(prev, { type: "snapshot", snapshot, at: Date.now() }));
    anchorSnapshotSubagentCards(chatId, parentSessionId, snapshot.runs);
  }

  /**
   * 为快照里尚无卡片的 run 补卡。只改 `chatId` 指定的标签(绝不按 active tab
   * 归属),且只接受属于该父会话的 run;回退锚点由 `allowSnapshotFallback` 限定。
   */
  function anchorSnapshotSubagentCards(
    chatId: string,
    parentSessionId: string,
    runs: readonly SubagentRunProjection[],
  ): void {
    if (!Array.isArray(runs) || runs.length === 0) return;
    const hasCandidate = runs.some((run) => run.parentSessionId === parentSessionId && run.teamRunId === undefined);
    const targetTab = hasCandidate ? chatTabsRef.current.find((tab) => tab.id === chatId) : undefined;
    const hasNew = targetTab !== undefined
      && targetTab.items.some((item) => item.kind === "user")
      && runs.some(
        (run) => run.parentSessionId === parentSessionId
          && run.teamRunId === undefined
          && !targetTab.items.some((item) => item.kind === "subagent-run" && item.runId === run.runId),
      );
    setChatTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== chatId) return tab;
        let nextItems = tab.items;
        for (const run of runs) {
          if (run.parentSessionId !== parentSessionId) continue;
          // 团队成员不在主流补独立子代理卡:进度归口聚合卡与右栏专家团区块。
          if (run.teamRunId !== undefined) continue;
          nextItems = insertSubagentRunCard(nextItems, {
            runId: run.runId,
            ...(run.clientMessageId === undefined ? {} : { clientMessageId: run.clientMessageId }),
            allowSnapshotFallback: true,
            allocateId: allocId,
          });
        }
        return nextItems === tab.items ? tab : { ...tab, items: nextItems };
      }),
    );
    if (hasNew) noteContentGrowth(chatId);
  }

  /**
   * 清理已移除/被 Host 权威淘汰的团队运行关联 UI 状态（确认态、展开态、忙态与错误），
   * 不影响其它仍在场运行的同类状态。
   */
  function clearExpertTeamRunUiState(
    teamRunIds: ReadonlySet<string>,
    removedRuns: readonly ExpertTeamRun[],
  ): void {
    const memberRunIds = new Set<string>();
    const resultIds = new Set<string>();
    for (const run of removedRuns) {
      for (const result of run.results) {
        resultIds.add(result.resultId);
        if (result.memberRunId !== undefined) memberRunIds.add(result.memberRunId);
      }
    }
    const cancelKeys = new Set<string>();
    for (const teamRunId of teamRunIds) {
      cancelKeys.add(expertTeamCancelKey("chat", teamRunId));
      cancelKeys.add(expertTeamCancelKey("progress", teamRunId));
    }
    for (const memberRunId of memberRunIds) {
      cancelKeys.add(expertTeamCancelKey("chat", memberRunId));
      cancelKeys.add(expertTeamCancelKey("progress", memberRunId));
    }
    setExpertTeamConfirming((prev) => {
      if (prev === null) return prev;
      if (prev.kind === "team" && teamRunIds.has(prev.teamRunId)) return null;
      if (prev.kind === "member" && memberRunIds.has(prev.runId)) return null;
      return prev;
    });
    if (resultIds.size > 0) {
      setExpertTeamExpandedResults((prev) => {
        let next = prev;
        for (const resultId of resultIds) next = withoutKey(next, resultId);
        return next;
      });
    }
    if (cancelKeys.size > 0) {
      setExpertTeamCancelBusyByKey((prev) => {
        let next = prev;
        for (const key of cancelKeys) next = withoutKey(next, key);
        return next;
      });
      setExpertTeamCancelErrorByKey((prev) => {
        let next = prev;
        for (const key of cancelKeys) next = withoutKey(next, key);
        return next;
      });
    }
  }

  /**
   * 专家团 snapshot 对账(设计 §13.3):同代快照解冻运行卡并合并 revision,同时对被 Host
   * 快照权威淘汰的终态运行按 `run-remove` 语义清理卡片;换代快照整体移除旧聚合卡,但绝不
   * 删除用户/助手消息或已提交 Artifact 卡。失败在同一代际内重试一次,之后留给下一次 ready 触发。
   */
  async function reconcileExpertTeamRuns(chatId: string, sessionId: string, allowRetry = true): Promise<void> {
    const epoch = reconcileEpochRef.current;
    let snapshot: ExpertTeamRunSnapshot;
    try {
      snapshot = await rpcCall<ExpertTeamRunSnapshot>("expertTeam.runList", { sessionId });
    } catch {
      if (!allowRetry || epoch !== reconcileEpochRef.current) return;
      setTimeout(() => {
        if (epoch !== reconcileEpochRef.current) return;
        void reconcileExpertTeamRuns(chatId, sessionId, false);
      }, SUBAGENT_RECONCILE_RETRY_MS);
      return;
    }
    if (epoch !== reconcileEpochRef.current) return;
    const previous = expertTeamRunsRef.current;
    const generationChanged =
      previous.generation !== undefined && previous.generation !== snapshot.generation;
    const snapshotAction = {
      type: "snapshot" as const,
      sessionId,
      generation: snapshot.generation,
      revision: snapshot.revision,
      runs: snapshot.runs,
    };
    const evictedIds = generationChanged
      ? []
      : evictedTerminalRunIdsFromSnapshot(previous, snapshotAction);
    const evictedRuns = evictedIds
      .map((id) => previous.runs.get(id))
      .filter((item): item is ExpertTeamRun => item !== undefined);
    applyExpertTeamState(snapshotAction);
    if (generationChanged) {
      // Host 重启或换代:旧运行快照失效,旧聚合卡按失效快照移除;不清除消息与 Artifact。
      removeExpertTeamCards();
      setExpertTeamConfirming(null);
      setExpertTeamCancelBusyByKey({});
      setExpertTeamCancelErrorByKey({});
      setExpertTeamExpandedResults({});
    } else if (evictedIds.length > 0) {
      const evictedSet = new Set(evictedIds);
      removeExpertTeamCards((item) => evictedSet.has(item.teamRunId));
      clearExpertTeamRunUiState(evictedSet, evictedRuns);
    }
    anchorSnapshotExpertTeamCards(chatId, sessionId, snapshot.runs);
  }

  /**
   * 为快照里尚无卡片的团队运行补卡。只改 `chatId` 指定的标签,只接受该父会话的运行;
   * 快照路径允许回退到本 tab 最后一条用户消息,同 `teamRunId` 不重复插入。
   */
  function anchorSnapshotExpertTeamCards(
    chatId: string,
    sessionId: string,
    runs: readonly ExpertTeamRun[],
  ): void {
    if (!Array.isArray(runs) || runs.length === 0) return;
    const hasCandidate = runs.some((run) => run.parentSessionId === sessionId);
    const targetTab = hasCandidate ? chatTabsRef.current.find((tab) => tab.id === chatId) : undefined;
    const hasNew = targetTab !== undefined
      && targetTab.items.some((item) => item.kind === "user")
      && runs.some(
        (run) => run.parentSessionId === sessionId
          && !targetTab.items.some((item) => item.kind === "expert-team-run" && item.teamRunId === run.teamRunId),
      );
    setChatTabs((prev) =>
      prev.map((tab) => {
        if (tab.id !== chatId) return tab;
        let nextItems = tab.items;
        for (const run of runs) {
          if (run.parentSessionId !== sessionId) continue;
          nextItems = insertExpertTeamRunCard(nextItems, {
            teamRunId: run.teamRunId,
            clientMessageId: run.clientMessageId,
            allowSnapshotFallback: true,
            allocateId: allocId,
          });
        }
        return nextItems === tab.items ? tab : { ...tab, items: nextItems };
      }),
    );
    if (hasNew) noteContentGrowth(chatId);
  }

  /**
   * WS ready 后结果文件对账（规格 §11）：断线期间丢失的 `artifact/created`
   * 不能等到重新打开会话才出现。普通会话按会话各拉一次 artifact.list，走与历史
   * 打开相同的幂等插入（重复 artifactId 不产生第二张卡）；自动化运行标签由
   * run-end 的既有回填负责，跳过。迟到的应答按共享对账代际丢弃。
   */
  function reconcileBoundArtifacts(): void {
    const epoch = reconcileEpochRef.current;
    const seen = new Set<string>();
    for (const tab of chatTabsRef.current) {
      const sessionId = tab.sessionId;
      if (!sessionId || tab.automationId || seen.has(sessionId)) continue;
      // 启动期 bindDefaultTabSessions 会把空的欢迎标签 work-1 预绑到默认工作区稳定会话；
      // 未展开对话内容的空标签不得在 WS ready 时直接倾倒历史 Artifact（会在重开前污染欢迎页）。
      if (tab.items.length === 0) continue;
      seen.add(sessionId);
      const tabId = tab.id;
      void (async () => {
        const artifacts = await listSessionArtifacts(sessionId);
        if (artifacts.length === 0 || epoch !== reconcileEpochRef.current) return;
        const targetTab = chatTabsRef.current.find((c) => c.id === tabId && c.sessionId === sessionId && c.items.length > 0);
        const hasNew = targetTab !== undefined
          && insertListedArtifactsIntoHistory(targetTab.items, artifacts, () => -1).length > targetTab.items.length;
        setChatTabs((prev) =>
          prev.map((candidate) => {
            if (candidate.id !== tabId || candidate.sessionId !== sessionId || candidate.items.length === 0) return candidate;
            const items = insertListedArtifactsIntoHistory(candidate.items, artifacts, allocId);
            // 全部命中已有卡片时不产生多余的状态更新。
            return items.length === candidate.items.length ? candidate : { ...candidate, items };
          }),
        );
        if (hasNew) noteContentGrowth(tabId);
      })();
    }
  }

  /** WS ready 后对每个绑定了会话的标签各对账一次;同一会话只跑一次。 */
  function reconcileBoundSubagentRuns(): void {
    const seen = new Set<string>();
    for (const tab of chatTabsRef.current) {
      const sessionId = tab.sessionId;
      if (!sessionId || seen.has(sessionId)) continue;
      seen.add(sessionId);
      void reconcileSubagentRuns(tab.id, sessionId);
    }
  }

  /** WS ready 后按父会话各对账一次专家团运行;同一会话只跑一次,与子代理同节奏。 */
  function reconcileBoundExpertTeamRuns(): void {
    const seen = new Set<string>();
    for (const tab of chatTabsRef.current) {
      const sessionId = tab.sessionId;
      if (!sessionId || seen.has(sessionId)) continue;
      seen.add(sessionId);
      void reconcileExpertTeamRuns(tab.id, sessionId);
    }
  }

  /** 运行卡展开态只存 runId → 布尔,不进 reducer run 对象(设计 D26)。 */
  function toggleSubagentExpanded(runId: string): void {
    setExpandedByRunId((prev) => ({ ...prev, [runId]: prev[runId] !== true }));
  }

  /** 点「终止」只打开触发侧卡内的行内二次确认,不发送任何 RPC;主流与右栏共用唯一状态。 */
  function requestCancelSubagent(runId: string, surface: SubagentConfirmSurface): void {
    setConfirmingTarget({ runId, surface });
    setCancelErrorByRunId((prev) => withoutKey(prev, runId));
  }

  function dismissCancelSubagent(runId: string): void {
    setConfirmingTarget((prev) => (prev?.runId === runId ? null : prev));
  }

  /**
   * 定向终止(设计 D17 / B-05):只对仍活跃的 run 调 `subagent.cancel`,
   * 不碰父回合的执行态 / 停止票据;失败写回该卡的错误行。
   * 确认期间 run 已终态或失效时关闭确认且零 RPC。
   */
  async function confirmCancelSubagent(runId: string): Promise<void> {
    setConfirmingTarget((prev) => (prev?.runId === runId ? null : prev));
    const run = subagentRunsRef.current.runs.get(runId);
    if (!run || !isSubagentRunActive(run)) {
      setCancelErrorByRunId((prev) => withoutKey(prev, runId));
      return;
    }
    setCancelBusyByRunId((prev) => ({ ...prev, [runId]: true }));
    setCancelErrorByRunId((prev) => withoutKey(prev, runId));
    try {
      await rpcCall<SubagentCancelResult>("subagent.cancel", {
        parentSessionId: run.parentSessionId,
        runId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setCancelErrorByRunId((prev) => ({ ...prev, [runId]: message }));
    } finally {
      setCancelBusyByRunId((prev) => withoutKey(prev, runId));
    }
  }

  /** 聚合卡展开态只存 resultId → 布尔,不进 reducer run 对象。 */
  function toggleExpertTeamResult(resultId: string): void {
    setExpertTeamExpandedResults((prev) => ({ ...prev, [resultId]: prev[resultId] !== true }));
  }

  /** 点「终止专家团」只在发起侧卡内请求二次确认,不发送任何 RPC。 */
  function requestCancelExpertTeam(
    input: ExpertTeamCancelRequest,
    surface: ExpertTeamCancelTarget["surface"],
  ): void {
    setExpertTeamConfirming({ kind: "team", teamRunId: input.teamRunId, surface });
    setExpertTeamCancelErrorByKey((prev) => withoutKey(prev, expertTeamCancelKey(surface, input.teamRunId)));
  }

  /** 点成员「终止成员」同主流/右栏各自确认;成员复用既有 `subagent.cancel`。 */
  function requestCancelExpertTeamMember(
    input: ExpertTeamMemberCancelRequest,
    surface: ExpertTeamCancelTarget["surface"],
  ): void {
    setExpertTeamConfirming({ kind: "member", runId: input.runId, surface });
    setExpertTeamCancelErrorByKey((prev) => withoutKey(prev, expertTeamCancelKey(surface, input.runId)));
  }

  /**
   * 确认团队取消:整团用 `expertTeam.cancel({ parentSessionId, teamRunId })`,成员复用
   * `subagent.cancel({ parentSessionId, runId })`。忙态/错误按「表面 + runId」写回;
   * `accepted` 只表示受理,卡片继续按 Host 事件收敛,不宣称清理完成。
   * 断连期间确认只收起本地确认态:卡片已显示断连提示,不向死连接发送取消 RPC。
   */
  async function confirmCancelExpertTeam(target: ExpertTeamCancelTarget): Promise<void> {
    setExpertTeamConfirming(null);
    if (expertTeamRunsRef.current.connection !== "open") return;
    const key = expertTeamCancelKey(
      target.surface,
      target.kind === "team" ? target.teamRunId : target.runId,
    );
    setExpertTeamCancelBusyByKey((prev) => ({ ...prev, [key]: true }));
    setExpertTeamCancelErrorByKey((prev) => withoutKey(prev, key));
    try {
      if (target.kind === "team") {
        const run = expertTeamRunsRef.current.runs.get(target.teamRunId);
        if (run === undefined || run.status === "stopping" || isExpertTeamTerminal(run)) return;
        await rpcCall<ExpertTeamCancelResult>("expertTeam.cancel", {
          parentSessionId: run.parentSessionId,
          teamRunId: run.teamRunId,
        });
        return;
      }
      const member = subagentRunsRef.current.runs.get(target.runId);
      if (member === undefined || member.phase === "stopping" || !isSubagentRunActive(member)) return;
      await rpcCall<SubagentCancelResult>("subagent.cancel", {
        parentSessionId: member.parentSessionId,
        runId: target.runId,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setExpertTeamCancelErrorByKey((prev) => ({ ...prev, [key]: message }));
    } finally {
      setExpertTeamCancelBusyByKey((prev) => withoutKey(prev, key));
    }
  }

  /** 新建项目流程：Tauri 选文件夹 → 命名模态 → 创建并打开。 */
  async function createProjectFlow() {
    const selected = await pickDirectory();
    if (!selected) return;
    setCreatingError("");
    setCreatingProject({ root: selected, defaultName: workspaceName(selected) });
  }

  async function confirmCreateProject(name: string) {
    if (!creatingProject) return;
    setCreatingBusy(true);
    setCreatingError("");
    try {
      const created = await createAndOpen(creatingProject.root, name);
      setCreatingProject(null);
      await applyOpenedProject(created.project, created.workspaceRoot);
    } catch (error) {
      setCreatingError(error instanceof Error ? error.message : String(error));
    } finally {
      setCreatingBusy(false);
    }
  }

  async function openProjectById(projectId: string) {
    try {
      const opened = await openProjectRpc(projectId);
      await applyOpenedProject(opened.project, opened.workspaceRoot);
    } catch (error) {
      noteActive(error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * 按当前工作区重新铸造某个对话标签的会话 id（仅中立根场景使用）。
   * 默认标签走通道稳定会话（跨重启延续），其余标签走独立会话，与发送流程的懒绑定规则一致。
   */
  async function rebindTabSession(chatId: string): Promise<void> {
    try {
      const minted = await rpcCall<{ sessionId?: string; cwd?: string }>("session.new", {
        fresh: chatId !== "work-1",
      });
      rememberMinted(minted);
      if (typeof minted.sessionId !== "string" || !minted.sessionId) return;
      setChatTabs((prev) => prev.map((tab) => (tab.id === chatId ? { ...tab, sessionId: minted.sessionId } : tab)));
    } catch {
      // sidecar 未就绪时保持旧绑定，发送流程会懒绑定
    }
  }

  /** 项目打开后的状态刷新：工作区、激活项目、git 提示与各列表 refresh。不写任何标签。 */
  async function postOpenState(project: ProjectInfo, root: string): Promise<void> {
    setWorkspace(root);
    setActiveProjectId(project.id);
    activeProjectIdRef.current = project.id;
    workspaceRef.current = root;
    const git = await hasGit(root);
    setGitWarning(git ? "" : "该项目目录没有 .git。仍将打开。");
    void refreshTasks();
    void refreshSessions();
    void refreshProjects();
    void refreshAutomations();
  }

  /**
   * 只做工作区对齐（sidecar re-boot），绝不触碰 chatTabs/selectedTaskId。
   * selectSubtask 专用：applyOpenedProject 会对活跃标签做破坏性写入（闭包捕获旧 activeTab），
   * 跨项目点子任务时绝不能走它（评审 P1-1 + 复审 N1）。
   */
  async function alignWorkspaceOnly(projectId: string): Promise<void> {
    const opened = await openProjectRpc(projectId);
    await postOpenState(opened.project, opened.workspaceRoot);
  }

  /** 项目打开后的统一刷新：工作区 + 标签绑定。 */
  async function applyOpenedProject(project: ProjectInfo, root: string) {
    await postOpenState(project, root);
    // 打开项目时清空子任务选中（项目级选中取代任务级选中）
    setSelectedTaskId(null);
    const note: ChatItem = { id: allocId(), kind: "note", text: `已打开项目 ${project.name}` };
    const target = activeTab;
    const targetTab = chatTabs.find((tab) => tab.id === target);
    if (targetTab && (chatTabHasConversation(targetTab) || targetTab.taskId != null)) {
      // 活跃标签已有对话（如 work-1 的中立历史）、或已绑子任务（含 selectSubtask 预铸的空任务标签）：
      // 新建标签承接项目绑定，原标签不动（评审 P2-4；二轮复审 N-A——空任务标签被改绑 projectId 后，
      // 首发会把旧项目任务绑到新项目 cwd 的会话，重启 resume 被 cwd 守卫拒、对话永久不可达）。
      const id = `work-${nextChatSeq.current}`;
      nextChatSeq.current += 1;
      setChatTabs((prev) => [
        ...prev,
        { id, label: "对话", items: [note], sessionFailed: false, projectId: project.id, pendingPick: false },
      ]);
      setActiveTab(id);
      return;
    }
    // 当前对话绑定到该项目，结束「选择项目」等待态。
    // sessionId 一并清掉：标签可能残留旧工作区绑定（如 work-1 登录时绑的中立稳定会话，
    // bindDefaultTabSessions App.tsx:569-580），不清则首发懒创建会复用旧根会话被 cwd 守卫拒发
    // （计划评审 P1-2 防御层；主修复在 Task 7 的 ensureSubtaskSession 子态一强制 fresh）。
    setChatTabs((prev) =>
      prev.map((tab) =>
        tab.id === target
          ? { ...tab, pendingPick: false, projectId: project.id, sessionId: undefined, items: insertBeforeArtifactGroup(tab.items, note) }
          : tab,
      ),
    );
    noteContentGrowth(target);
    // 不再 rebindTabSession：项目根稳定会话退役（规格 §1.5），项目内首条消息走懒创建建子任务。
  }

  /**
   * “我的技能”页的“对话创建技能”启动回调：打开或复用普通会话标签并发送预置命令。
   * 只做会话入口——不自动启用、不上传、也不替用户发送同意句。
   */
  function startSkillCreationConversation() {
    // 与 newTask 一致地重置主视图导航：historyView 优先级高于对话区，
    // 不清则发送的 /create-skill 落在用户看不见的历史详情页后面。
    setSelectedTaskId(null);
    setHistoryView(null);
    setView("main");
    const reuse = pickPlainConversationTab(chatTabs, activeTab);
    if (reuse) {
      setActiveTab(reuse.id);
      liveChatRef.current = reuse.id;
      void send(SKILL_CREATION_COMMAND, reuse.id);
      return;
    }
    const id = `work-${nextChatSeq.current}`;
    nextChatSeq.current += 1;
    const label = `任务 ${chatTabs.length + 1}`;
    setChatTabs((prev) => [
      ...prev,
      { id, label, items: [], sessionFailed: false, projectId: null, pendingPick: false },
    ]);
    setActiveTab(id);
    liveChatRef.current = id;
    void send(SKILL_CREATION_COMMAND, id);
  }

  /** 成功卡“前往我的技能”：只切视图并让技能页挂载在“我的技能”，不停止当前回合。 */
  function openMySkills() {
    setSkillsInitialTab("mine");
    setView("skills");
  }

  /** 确认卡“继续修改”：草稿留在宿主侧，只把焦点放回输入框。 */
  function focusComposer() {
    composerRef.current?.focus();
  }

  /**
   * 离开专家团视图前的唯一草稿守卫：导航按钮经 requestViewChange、新建任务、
   * 侧边栏任务/子任务恢复与退出登录都先过这里；返回是否允许离开。
   */
  function confirmLeaveExpertTeam(): boolean {
    if (view !== "teams" || !expertTeamDraftDirty) return true;
    if (!window.confirm("专家团有未保存的修改，离开后草稿将丢失。确定离开吗？")) return false;
    setExpertTeamDraftDirty(false);
    return true;
  }

  /**
   * 侧边栏视图按钮的切换入口：离开专家团且草稿未保存时先确认。
   * 返回是否已切换，供需要附带其它状态的导航（如技能页默认页签）继续执行。
   */
  function requestViewChange(next: View): boolean {
    if (next === view) return false;
    if (!confirmLeaveExpertTeam()) return false;
    setView(next);
    return true;
  }

  function newTask() {
    if (!confirmLeaveExpertTeam()) return;
    setDraft("");
    setSelectedTaskId(null);
    setHistoryView(null);
    setView("main");
    const id = `work-${nextChatSeq.current}`;
    nextChatSeq.current += 1;
    setChatTabs((prev) => {
      const tab = { id, label: `任务 ${prev.length + 1}`, items: [], sessionFailed: false, projectId: null, pendingPick: true };
      return [...prev, tab];
    });
    setActiveTab(id);
    liveChatRef.current = id;
  }

  function pickSlashSkill(skill: InvocableSkillInfo) {
    const token = slashTokenAt(draft, slashCursor);
    const next = token
      ? `${draft.slice(0, token.start)}/${skill.name} ${draft.slice(token.end)}`
      : `${draft}${draft && !/\s$/.test(draft) ? " " : ""}/${skill.name} `;
    const caret = token ? token.start + skill.name.length + 2 : next.length;
    setDraft(next);
    setSlashCursor(caret);
    setSlashClosed(true);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  function pickAtAgent(agent: AgentListItem) {
    // 与触发接线共用同一 resolver：开头的中文 token 也原地替换，不把 @slug 拼到 token 后面。
    const token = resolveComposerMentionState(draft, atCursor)?.token;
    const next = token
      ? `${draft.slice(0, token.start)}@${agent.name} ${draft.slice(token.end)}`
      : `${draft}${draft && !/\s$/.test(draft) ? " " : ""}@${agent.name} `;
    const caret = token ? token.start + agent.name.length + 2 : next.length;
    setDraft(next);
    setAtCursor(caret);
    setAtClosed(true);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  /** 选中专家团：插入 `@team:<slug> ` 与尾随空格，草稿摘要条据 leadingTeamAtSlug 立即回显。 */
  function pickAtTeam(team: ExpertTeam) {
    const token = resolveComposerMentionState(draft, atCursor)?.token;
    const inserted = `@team:${team.slug} `;
    const next = token
      ? `${draft.slice(0, token.start)}${inserted}${draft.slice(token.end)}`
      : `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${inserted}`;
    const caret = token ? token.start + inserted.length : next.length;
    setDraft(next);
    setAtCursor(caret);
    setAtClosed(true);
    requestAnimationFrame(() => {
      const el = composerRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(caret, caret);
    });
  }

  /** `@` 菜单键盘选择：智能体在前、专家团在后，索引与 AtAgentMenu 的合并列表同序。 */
  function pickAtMentionIndex(index: number) {
    if (index < atMatches.length) {
      const agent = atMatches[index];
      if (agent) pickAtAgent(agent);
      return;
    }
    const team = atTeamMatches[index - atMatches.length];
    if (team) pickAtTeam(team);
  }

  function tryOpenAutomationFromDraft(text: string): boolean {
    const parsed = parseSchedulePhrase(text);
    if (!parsed) return false;
    // issue #2：不再隐式绑定活跃项目或 projects[0]——以 null 进表单；表单默认会自动创建
    // 同名项目并绑定，只有用户显式选择已有项目时才跳过自动创建。
    setAutomationEnter({
      mode: "create",
      projectId: null,
      schedule: parsed.schedule,
      ...(parsed.remainder ? { prompt: parsed.remainder } : {}),
    });
    setView("automations");
    return true;
  }

  /**
   * 发送前的子任务收编（规格 §2.5 统一不变式）：
   * 子态一 taskId==null → 建任务（名取首条消息摘要）+ 铸会话 + 绑定；
   * 子态二 taskId 有而 task.sessionId 空（上次中途失败）→ 复用已建任务，只铸会话 + 绑定。
   * 返回绑定好的 sessionId；任何一步失败 throw，由 send 捕获后不发送（消息留在输入框）。
   */
  async function ensureSubtaskSession(tab: ChatTab, firstText: string): Promise<string | undefined> {
    // createdNow 区分子态（计划评审 P1-2）：子态一（本次新建任务）必须 fresh 铸造，
    // 绝不复用 tab.sessionId——它可能是旧工作区残留（work-1 的中立稳定会话），
    // 复用会被 sidecar 跨工作区 cwd 守卫拒发（规格 §2.1 step 2「必须 fresh:true」）。
    const createdNow = !tab.taskId;
    let task = tab.taskId ? projectTasks.find((item) => item.id === tab.taskId) : undefined;
    if (createdNow) {
      const created = await createTask({ projectId: tab.projectId as string, name: subtaskNameFromMessage(firstText) });
      task = created.task;
      // taskId 提前写回（评审 P2-1）：后续步骤失败时重试走子态二，不会重复建任务。
      setChatTabs((prev) =>
        prev.map((item) => (item.id === tab.id ? { ...item, taskId: task!.id, label: task!.name } : item)),
      );
      // N-F 清理：该标签若曾是某损坏任务的「恢复失败」标签，它现在有了新归属，删掉旧映射。
      for (const [key, value] of failedSubtaskTabs.current) {
        if (value === tab.id) failedSubtaskTabs.current.delete(key);
      }
      setSelectedTaskId(task.id);
      void refreshTasks();
    }
    if (task?.sessionId) {
      // 防御：任务已有绑定会话而标签没绑（如预铸竞态），回填。
      const bound = task.sessionId;
      setChatTabs((prev) =>
        prev.map((item) => (item.id === tab.id && item.sessionId !== bound ? { ...item, sessionId: bound } : item)),
      );
      return bound;
    }
    // 子态二复用标签的预铸会话（规格 §2.4）；子态一强制 mint fresh。
    let sessionId = createdNow ? undefined : tab.sessionId;
    if (!sessionId) {
      const projectRoot = tab.projectId ? projects.find((item) => item.id === tab.projectId)?.root : undefined;
      const minted = await rpcCall<{ sessionId?: string; cwd?: string }>("session.new", {
        fresh: true,
        ...(projectRoot ? { cwd: projectRoot } : {}),
      });
      rememberMinted(minted);
      sessionId = typeof minted.sessionId === "string" && minted.sessionId ? minted.sessionId : undefined;
      if (!sessionId) throw new Error("session.new 未返回会话 id");
      // 铸造成功即覆盖写回（子态一可能残留旧根会话 id，必须覆盖而非仅在空缺时回填）。
      setChatTabs((prev) => prev.map((item) => (item.id === tab.id ? { ...item, sessionId } : item)));
    }
    const taskId = tab.taskId ?? task?.id;
    if (!taskId) throw new Error("子任务创建失败");
    await bindTaskSession({ taskId, sessionId });
    void refreshTasks();
    return sessionId;
  }

  /**
   * 普通会话发送。`textOverride` 用于卡片/入口的固定话术（确认、取消、预置命令）：
   * 它们走同一条 send/session.send 路径，但不读取也不清空输入框里未提交的草稿。
   * `targetTabId` 让入口在新建/复用标签的同一拍内发出，不依赖 activeTab 的异步提交。
   */
  async function send(textOverride?: string, targetTabId?: string) {
    const text = (textOverride ?? draft).trim();
    const invokedSkill = parseSlashInvoke(text);
    const invokedAt = parseAtInvoke(text);
    const teamInvoke = parseTeamAtInvoke(text);
    if ((!text && !invokedAt) || sidecarDead || hostPhase !== "ok") return;
    if (tryOpenAutomationFromDraft(text)) return;
    // 同步重入护栏（R3-1）：按标签记录，覆盖到回合真正开始之前的整段异步前奏。
    // 它只挡同一标签的重入，不挡另一个标签。
    const chatId = targetTabId ?? activeTab;
    if (sendingRef.current.has(chatId)) return;
    // 团队调用先分类：空任务或同条第二个 @team 目标必须原地拦截，绝不把未完成的 token 当普通文本发给模型。
    if (teamInvoke?.kind === "empty-task") {
      noteTab(chatId, `请在 @team:${teamInvoke.name} 后填写任务内容再发送。`);
      return;
    }
    if (teamInvoke?.kind === "conflict") {
      noteTab(chatId, "一条消息只能调用一个专家团：请只保留开头的一个 @team:<slug>，正文中的 @ 提及按普通文本处理。");
      return;
    }
    const invokedTeam = teamInvoke?.kind === "valid" ? teamInvoke : undefined;
    sendingRef.current.add(chatId);
    try {
      liveChatRef.current = chatId;
      const sendingTab = chatTabs.find((tab) => tab.id === chatId);
      // 子任务收编守卫（规格 §2.5）：项目上下文标签发送前必须有绑定的子任务会话。
      let sessionId = sendingTab?.sessionId;
      const needsSubtask =
        sendingTab &&
        needsSubtaskOnSend(
          {
            projectId: sendingTab.projectId,
            taskId: sendingTab.taskId,
            pendingPick: sendingTab.pendingPick,
            hasConversation: chatTabHasConversation(sendingTab),
          },
          sendingTab.taskId ? projectTasks.find((item) => item.id === sendingTab.taskId)?.sessionId : undefined,
        );
      if (needsSubtask && sendingTab) {
        try {
          sessionId = await ensureSubtaskSession(sendingTab, text);
        } catch (error) {
          noteTab(chatId, error instanceof Error ? error.message : String(error));
          return; // 不发送：draft 未清空，用户可重试
        }
      }

      // 懒绑定会话：默认标签绑定通道稳定会话（跨重启延续），其余标签铸造独立会话。
      // cwd 只属于这条新会话：已绑定项目用项目根，未绑定项目用中立根。宿主不改前台工作区，
      // 因此这里也不再为了铸造会话去切工作区（ensureNeutralWorkspace / alignWorkspaceOnly）。
      if (!sessionId) {
        try {
          const cwd = await sessionCwdForTab(sendingTab);
          const minted = await rpcCall<{ sessionId?: string; cwd?: string }>("session.new", {
            fresh: chatId !== "work-1",
            ...(cwd ? { cwd } : {}),
          });
          rememberMinted(minted);
          if (typeof minted.sessionId === "string" && minted.sessionId) {
            sessionId = minted.sessionId;
            setChatTabs((prev) => prev.map((tab) => (tab.id === chatId && !tab.sessionId ? { ...tab, sessionId } : tab)));
          }
        } catch (error) {
          noteTab(chatId, sessionMintFailureNote({ error, tabProjectId: sendingTab?.projectId }));
          return;
        }
      }
      // 项目上下文不允许无 sessionId 回退（规格 §1.5）：静默回退会把消息写进项目根稳定会话，
      // 下次启动被清扫删除——宁可不发送。
      if (sendingTab && sendingTab.projectId != null && !sessionId) {
        noteTab(chatId, "子任务会话尚未就绪，消息未发送。请重试。");
        return;
      }
      // 本次发送的模型：本标签选择 > 子任务记住的模型 > 全局当前模型。
      const sendingTask = sendingTab?.taskId
        ? projectTasks.find((item) => item.id === sendingTab.taskId)
        : undefined;
      const modelId = resolveSendModelId(modelPickByTab, chatId, sendingTask?.modelId, activeModelId);
      // 这次写入的选择要能撤回：先记下发送前本标签的选择，没有真正开始的应答按它还原。
      const previousModelPick = modelPickByTab[chatId];
      // 本次发送冻结的知识库挂载快照（规格 §9.1）：本地选择优先；会话默认表未知时交给宿主。
      const sendingKbIds = kbIdsForSend(kbPickByTab, sessionKnowledgeBySession, {
        id: chatId,
        ...(sessionId ? { sessionId } : {}),
      });
      const previousKbPick = kbPickByTab[chatId];
      // 本次实际送出的 id 记为本标签的选择（评审 P-1）：宿主在 followup 之后才把它写回任务。
      // 记录一旦存在，resolveSendModelId 就先取它，之后的全局模型变化和任务刷新都不会改变下一次
      // 发送的模型；只有 chip 的显式选择（selectTabModel）能覆盖这条记录。
      if (modelId) {
        setModelPickByTab((prev) => (prev[chatId] === modelId ? prev : { ...prev, [chatId]: modelId }));
      }
      // 从会话默认表解析出的快照钉成本地记录：排队项没有真正开始时能按它回到发送前的落点。
      if (sendingKbIds !== undefined) {
        setKbPickByTab((prev) => kbPickWithSelection(prev, chatId, sendingKbIds));
      }
      // 注意：pendingPick 标签在此不再绑定 activeProjectId——项目归属只来自用户在 chip 里的显式选择
      // （applyOpenedProject），未选择的会话留在中立根，按 cwd 分组落入侧栏「任务」区。
      // 插入即标未启动：应答回来之前这条消息还没有开启回合，流式条目与终态选择都不能
      // 停在它后面。只有 started 应答（或排队项真正出队）才清掉这个标记。
      // 持久回合锚由本端生成 UUID：allocId 刷新后会重复，不能当持久锚；也不使用客户端
      // 时钟冒充 Host 的 TurnAnchor.startedAt。
      const clientMessageId = crypto.randomUUID();
      const userMsg: ChatItem = { id: allocId(), kind: "user", text, clientMessageId, notStarted: true };
      setChatTabs((prev) => prev.map((tab) => (tab.id === chatId ? { ...tab, items: insertBeforeArtifactGroup(tab.items, userMsg) } : tab)));
      scrollToBottomNow();
      noteContentGrowth(chatId);
      // 固定话术不是输入框草稿：发完不撤用户正在写的内容。
      if (textOverride === undefined) setDraft("");
      // 应答与 WebSocket 事件不保证先后：发送前先记下本次发送的身份（标签 + 本地消息 id），
      // 应答回来之前到达的事件按到达顺序暂存。pending 本身不开目标窗、不增加 epoch。
      const pending: PendingSend = {
        tabId: chatId,
        userId: userMsg.id,
        clientMessageId,
        ...(sessionId ? { sessionId } : {}),
        buffered: [],
      };
      pendingSendsRef.current.set(chatId, pending);
      try {
        const sent = await rpcCall<SessionSendResult>("session.send", buildSessionSendParams({
          text,
          tabId: chatId,
          clientMessageId,
          userItemId: userMsg.id,
          ...(sessionId ? { sessionId } : {}),
          ...(modelId ? { modelId } : {}),
          ...(invokedAt ? { invokedAt } : {}),
          ...(invokedSkill ? { invokedSkill } : {}),
          ...(invokedTeam ? { invokedTeam } : {}),
          ...(sendingKbIds === undefined ? {} : { kbIds: sendingKbIds }),
        }));
        // 先写回身份：排队只追加等待项，started:true 才真正开始执行。
        writeTabRun(chatId, (state) => noteSendResult(state, sent));
        // 宿主在 started 应答前（followup 之后）或 queue-start 之后才写回本次模型；刷新任务列表，
        // 让还没有本地选择的视图（模型 chip、任务列表）读到新的 task.modelId。本标签的发送选择已在
        // 上方记录，下一次发送按它解析，而不是按 task.modelId。
        if (sent.started === true || sent.waiting === true) void refreshTasks();
        if (sent.queueItemId !== undefined) {
          // 等待文案挂在已经插入的同一条用户消息上，不是标签级另一份列表。
          // 已出队待 queue-start 的应答同样登记 owner：queue-start/queue-fail 据此找到原消息，
          // 失败时才能回滚模型选择并标成未启动。
          const queueItemId = sent.queueItemId;
          // 归属记录带上本次送出的模型与发送前的选择：排队项没开始（失败/取消）时按它回滚。
          queueOwnersRef.current.set(queueItemId, {
            tabId: chatId,
            userId: userMsg.id,
            ...(modelId ? { modelId } : {}),
            ...(previousModelPick ? { previousModelPick } : {}),
            // 排队项没有真正开始（取消 / queue-fail）时，知识库选择按这份记录回到发送前。
            ...(sendingKbIds === undefined ? {} : { kbIds: sendingKbIds }),
            ...(previousKbPick === undefined ? {} : { previousKbPick }),
          });
          setChatTabs((prev) => prev.map((tab) => (
            tab.id === chatId
              ? {
                  ...tab,
                  items: tab.items.map((item) => (
                    item.kind === "user" && item.id === userMsg.id ? { ...item, queueItemId } : item
                  )),
                }
              : tab
          )));
        } else if (!sent.started) {
          // 宿主既没开始也没排队：这条消息不开启回合，也不参与最新用户消息的选择。
          // 它也没让宿主记住本次模型：这次记下的选择撤回，别当成下一次发送的默认值。
          // 知识库选择原样保留：首条发送没有送出任何挂载，`kbPickByTab` 留给用户重试（规格 §9.1）。
          setModelPickByTab((prev) => restoreModelPick(prev, chatId, modelId, previousModelPick));
          setChatTabs((prev) => prev.map((tab) => (
            tab.id === chatId
              ? {
                  ...tab,
                  items: tab.items.map((item) => (
                    item.kind === "user" && item.id === userMsg.id ? { ...item, notStarted: true } : item
                  )),
                }
              : tab
          )));
        }
        if (sendOpensTurn(sent)) {
          // 回合真正开始：清掉插入时的未启动标记，这条消息从此是本标签的活动用户消息。
          setChatTabs((prev) => prev.map((tab) => (
            tab.id === chatId
              ? {
                  ...tab,
                  items: tab.items.map((item) => (
                    item.kind === "user" && item.id === userMsg.id ? startUserItem(item) : item
                  )),
                }
              : tab
          )));
          // 回合真正开始：只增加这条标签的 epoch，并记下这次的活动用户消息。
          openTurnForTab(
            chatId,
            typeof sent.sessionId === "string" && sent.sessionId ? sent.sessionId : sessionId ?? null,
            userMsg.id,
          );
          // 首条消息的挂载快照由宿主在 followupAccepted 之后写回默认表：开始后对账一次，
          // 芯片与后续历史重开都读同一份权威状态。
          const startedSession = typeof sent.sessionId === "string" && sent.sessionId
            ? sent.sessionId
            : sessionId;
          if (startedSession) void restoreSessionKnowledge(startedSession);
        }
        // 对账以应答的 sessionId 为准:本地 mint 的 id 可能不是 sidecar 实际使用的会话。
        if (typeof sent.sessionId === "string" && sent.sessionId) {
          void reconcileSubagentRuns(chatId, sent.sessionId);
          void reconcileExpertTeamRuns(chatId, sent.sessionId);
        }
        // 身份写回、回合初始化之后，最后按原顺序重放本次暂存的早到事件。
        for (const buffered of takePendingBuffer(pending, sent)) applySidecarEventRef.current(buffered);
      } catch (error) {
        // 只失败这一次发送：同标签正在执行的回合的停止闩锁、stopping、epoch 与执行态都不动。
        // 本次用户消息标成未启动，失败原因仍追加到发送标签（闩锁扣着也追加）。
        dropPending(pending);
        // 失败不留下本次记下的选择：留在标签上就成了下一次发送的默认值（例如该模型
        // 刚被删除），会再失败一次直到用户重新选择。发送在飞期间用户换的选择保留。
        setModelPickByTab((prev) => restoreModelPick(prev, chatId, modelId, previousModelPick));
        const note: ChatItem = { id: allocId(), kind: "note", text: error instanceof Error ? error.message : String(error) };
        setChatTabs((prev) =>
          prev.map((tab) =>
            tab.id === chatId
              ? {
                  ...tab,
                  // 该标签仍有正在执行的回合时，这条发送失败不是会话失败。
                  ...(tabRunOf(chatId).running ? {} : { sessionFailed: true }),
                  // 失败脚注仍是普通提示：落在尾部未定位结果分组之前。
                  items: insertBeforeArtifactGroup(
                    tab.items.map((item) => (
                      item.kind === "user" && item.id === userMsg.id ? { ...item, sendRejected: true } : item
                    )),
                    note,
                  ),
                }
              : tab,
          ),
        );
        noteContentGrowth(chatId);
      }
    } finally {
      // 只清理本次发送的在途标记。
      sendingRef.current.delete(chatId);
    }
  }

  /**
   * 等待消息上的取消：只移掉这一条排队项，正在执行的回合照旧。
   * 取消后的消息留在列表里但标成未启动，不参与最新用户消息与终态选择。
   * 宿主不为取消回报事件，等待文案在本地撤掉；停止按钮仍只停整条回合。
   */
  async function cancelWaiting(queueItemId: string) {
    if (sidecarDead) return;
    const tabId = queueItemTab(queueItemId);
    if (tabId === undefined) return;
    writeTabRun(tabId, (state) => noteWaitingCancelled(state, queueItemId));
    // 这条消息不会开始了：发送时记下的模型选择还原，别让取消掉的那次发送决定下一次。
    rollbackQueuedModelPick(queueItemId);
    clearQueueItem(tabId, queueItemId, "unstarted");
    try {
      await rpcCall("session.cancel", { queueItemId });
    } catch (error) {
      noteTab(tabId, `取消失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async function stopTurn() {
    const tabId = activeChat.id;
    const turn = tabTurnOf(tabId);
    if (sidecarDead || !tabRunOf(tabId).running || !canStartStop(turn.pending)) return;
    const tabSession = chatTabs.find((tab) => tab.id === tabId)?.sessionId;
    const sessionId = resolveStopSession(turn.sessionId, tabSession);
    if (!sessionId) return;
    const ticket: StopTicket = { id: stopSeqRef.current + 1, sessionId, epoch: turn.epoch };
    stopSeqRef.current = ticket.id;
    patchTabTurn(tabId, { stopping: true, pending: ticket });
    const noteFor = (text: string) => {
      const note: ChatItem = { id: allocId(), kind: "note", text };
      setChatTabs((prev) =>
        prev.map((tab) => (tab.id === tabId ? { ...tab, items: insertBeforeArtifactGroup(tab.items, note) } : tab)),
      );
      noteContentGrowth(tabId);
    };
    try {
      await rpcCall("session.cancel", { sessionId });
      const settled = settleStop(tabId, ticket, true);
      if (settled.arm) {
        applyFinalForTab(tabId, ticket.sessionId, { kind: "session-end", ok: false, cancelled: true });
        setChatTabs((prev) => prev.map((tab) => (
          tab.id === tabId
            ? {
                ...tab,
                items: insertBeforeArtifactGroup(interruptTurnItems(tab.items), {
                  id: allocId(),
                  kind: "note" as const,
                  text: "已停止",
                }),
              }
            : tab
        )));
        noteContentGrowth(tabId);
      }
    } catch (error) {
      patchTabTurn(tabId, { stopping: false });
      const settled = settleStop(tabId, ticket, false);
      if (settled.note) noteFor(error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * 任务行与运行对话共用的停止入口。调用前快照该任务在途 runId；宿主回
   * stopped:false 时只摘掉快照里的条目。不能按 automationId 清空——调用在飞
   * 期间可能已经开了新一轮。
   */
  async function stopAutomationWithReconcile(automationId: string): Promise<{ stopped: boolean }> {
    const runIds = [...runningRuns]
      .filter(([, entry]) => entry.automationId === automationId)
      .map(([runId]) => runId);
    const result = await stopAutomation(automationId);
    if (!result.stopped) {
      setRunningRuns((prev) => dropRunningRunIds(prev, runIds));
    }
    return result;
  }

  /**
   * 运行对话的「停止」（规格 §8）：只走 automation.stop，不走普通用户回合的
   * stopTurn / session.cancel——那条路径会取消当前会话并改写回合闩锁。
   * stopped:false 表示调用时已无在途条目（竞态），由 reconciling 包装清掉陈旧条目。
   */
  async function stopRunTab() {
    const automationId = activeChat.automationId;
    const tabId = activeChat.id;
    if (!automationId || sidecarDead || stopRunInFlight.current) return;
    stopRunInFlight.current = true;
    setStopRunPending(true);
    try {
      await stopAutomationWithReconcile(automationId);
    } catch (error) {
      // 没有全局 toast：会话内脚注是既有的错误呈现方式（同发送路径）。
      // 落到点击停止时的标签，不跟着等待期间的当前激活标签走。
      noteTab(tabId, `停止失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      stopRunInFlight.current = false;
      setStopRunPending(false);
      void refreshAutomations();
    }
  }

  /**
   * 取消返回后才扣闩锁。比较的是这张标签自己的代际：轮次已经前进就只丢掉旧结束，
   * 不动新的一轮；另一个标签的回合不参与判定。
   */
  function settleStop(tabId: string, ticket: StopTicket, ok: boolean): { arm: boolean; note: boolean } {
    const turn = tabTurnOf(tabId);
    const done = finishStop({
      ticket,
      pending: turn.pending,
      currentEpoch: turn.epoch,
      ok,
      latchOwner: turn.latchOwner,
    });
    const patch: Partial<TabTurn> = { pending: done.pending };
    if (done.clearLatch) {
      patch.stopSessionId = null;
      patch.latchOwner = null;
    }
    if (done.arm) {
      patch.stopSessionId = ticket.sessionId;
      patch.latchOwner = ticket.id;
      patch.stopping = false;
    }
    patchTabTurn(tabId, patch);
    staleIdleRef.current = rememberStale(staleIdleRef.current, done.stale);
    if (done.arm) writeTabRun(tabId, noteTurnEnded);
    releaseHeldEnds(ticket.sessionId);
    return { arm: done.arm, note: done.note };
  }

  function releaseHeldEnds(sessionId: string) {
    const released = takeHeldEnds(heldEndsRef.current, sessionId, sessionIdOfEvent);
    heldEndsRef.current = released.rest;
    for (const end of released.taken) applySidecarEventRef.current(end);
  }

  function toggleThinking(itemId: number, userToggled: "expand" | "collapse") {
    setChatTabs((prev) => prev.map((tab) => {
      const items = withThinkingToggle(tab.items, itemId, userToggled);
      return items === tab.items ? tab : { ...tab, items: [...items] };
    }));
  }

  /** 手动展开/收起记在锚点工具条目上：随标签保留，压过按回合状态的自动折叠。 */
  function toggleToolPanel(anchorId: number, next: PanelToggle) {
    setChatTabs((prev) => prev.map((tab) => {
      const items = withToolPanelToggle(tab.items, anchorId, next);
      return items === tab.items ? tab : { ...tab, items: [...items] };
    }));
  }

  /** 过程组手动开合记在组首锚点条目上（规格 §3.1）。 */
  function toggleProcessGroup(groupAnchorId: number, next: PanelToggle) {
    setChatTabs((prev) => prev.map((tab) => {
      const items = withProcessGroupToggle(tab.items, groupAnchorId, next);
      return items === tab.items ? tab : { ...tab, items: [...items] };
    }));
  }

  /** 点附件：留在当前对话，右侧切到预览并展开（规格 §5）。 */
  function handleOpenAttachment(file: ResultAttachmentFile) {
    // 结果附件、Artifact 与知识引用三者互斥：清掉另外两个，预览栏只显示这一项。
    setChatTabs((prev) => prev.map((tab) => (tab.id === activeTab ? withTabPreview(tab, { kind: "attachment", file }) : tab)));
    setRightTab("preview");
    setRightCollapsed(false);
  }

  /** 预览栏原生能力的目标：只取已读取 Artifact 的双 ID，不传路径、不做 Profile 反查。 */
  function previewArtifactTarget(): ArtifactRef | undefined {
    const loaded = previewArtifactLoaded;
    return loaded ? { sessionId: loaded.sessionId, artifactId: loaded.artifactId } : undefined;
  }

  /** 打开独立全屏窗口；失败写入预览栏的可见错误。 */
  async function openArtifactFullscreen(): Promise<void> {
    const target = previewArtifactTarget();
    if (!target) return;
    try {
      await rpcCall("artifact.openFullscreen", target);
    } catch (error) {
      setArtifactPreviewError({
        artifactId: target.artifactId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** 系统另存为：字节由宿主读取，客户端只发双 ID 与 surface。双 ID 取自当前选择，
   * 不依赖正文已读取——读取/渲染失败态仍可下载原始结果（规格 §7.2）。 */
  async function downloadArtifact(): Promise<void> {
    const tab = chatTabsRef.current.find((item) => item.id === activeTabRef.current);
    const sessionId = tab?.sessionId;
    if (!previewArtifactId || !sessionId) return;
    const target: ArtifactRef = { sessionId, artifactId: previewArtifactId };
    try {
      await rpcCall("artifact.download", { ...target, surface: "main" });
    } catch (error) {
      setArtifactPreviewError({
        artifactId: target.artifactId,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** HTML frame 原生防护登记：返回确认 Promise，失败由 ArtifactHtmlView 显示错误与重试。 */
  function prepareArtifactHtmlFrame(frameName: string): Promise<void> {
    const target = previewArtifactTarget();
    if (!target) return Promise.reject(new Error("artifact-not-loaded"));
    return rpcCall<{ prepared: true }>("artifact.prepareFrame", {
      ...target,
      surface: "main",
      frameName,
    }).then(() => undefined);
  }

  /**
   * 点结果卡：留在当前对话，选中该 Artifact，右侧切到预览并展开（规格 §7.1）。
   * 请求发起时捕获会话与代际；返回后只有当前选择仍匹配才写入预览。
   */
  async function handleOpenArtifact(artifactId: string) {
    const tabId = activeTabRef.current;
    const tab = chatTabsRef.current.find((item) => item.id === tabId);
    const sessionId = tab?.sessionId;
    if (!sessionId) return;
    const request = { sessionId, epoch: artifactEpochRef.current };
    setRightTab("preview");
    setRightCollapsed(false);
    setChatTabs((prev) =>
      prev.map((item) => (item.id === tabId ? withTabPreview(item, { kind: "artifact", artifactId }) : item)),
    );
    setArtifactPreviewBusy(artifactId);
    setArtifactPreviewError(null);
    const next = await openArtifactPreview(
      { rightOpen: !rightCollapsed, rightTab, previewArtifactId: tab.previewArtifactId },
      artifactId,
      async (id) => {
        const summary = await rpcCall<{ artifact?: TaskArtifactSummary }>("artifact.get", { sessionId, artifactId: id });
        const body = await rpcCall<{ artifact?: TaskArtifactSummary; content: string }>("artifact.content", {
          sessionId,
          artifactId: id,
        });
        const artifact = body.artifact ?? summary.artifact;
        if (!artifact) throw new Error("artifact-not-found");
        return { artifact, content: body.content };
      },
    );
    // 只清自己发起的读取：快速连点两张卡时，先返回的请求不得清掉后一张的 busy。
    setArtifactPreviewBusy((busy) => (busy === artifactId ? null : busy));
    const currentTab = chatTabsRef.current.find((item) => item.id === tabId);
    const current = { sessionId: currentTab?.sessionId ?? "", epoch: artifactEpochRef.current };
    if (!shouldApplyArtifactResponse(current, request) || currentTab?.previewArtifactId !== artifactId) return;
    if (next.previewError) {
      setArtifactPreviewError({ artifactId, message: next.previewError });
      return;
    }
    if (next.preview) {
      artifactSummariesRef.current.set(next.preview.artifact.artifactId, next.preview.artifact);
      setArtifactPreview({ artifactId, sessionId, ...next.preview });
    }
  }

  /** 占位卡重试：读到摘要换成结果卡；仍读不到由 settleArtifactLoading 收敛为错误终态。 */
  async function retryArtifact(tabId: string, artifactId?: string) {
    const tab = chatTabsRef.current.find((item) => item.id === tabId);
    const sessionId = tab?.sessionId;
    if (!sessionId) return;
    const artifact = artifactId
      ? await fetchArtifactSummary(sessionId, artifactId)
      : (await listSessionArtifacts(sessionId))[0];
    const stillBound = chatTabsRef.current.some((item) => item.id === tabId && item.sessionId === sessionId);
    setChatTabs((prev) =>
      prev.map((item) =>
        item.id === tabId && item.sessionId === sessionId
          ? { ...item, items: settleArtifactLoading(item.items, artifactId, artifact) }
          : item,
      ),
    );
    if (stillBound) noteContentGrowth(tabId);
  }

  /**
   * 只下载当前打开的这一份（规格 §5）：渲染进程用附件的展示文件名发起 Blob 下载，
   * 内容与预览同源（Markdown 原文 / 完整 HTML 文档）。不写文件、不走宿主 RPC。
   */
  function downloadAttachment(file: ResultAttachmentFile, sourceText: string) {
    const markdown = file === RESULT_ATTACHMENT_FILES[0];
    const content = markdown ? renderResultMarkdown(sourceText) : renderResultHtml(sourceText);
    const blob = new Blob([content], { type: markdown ? "text/markdown" : "text/html" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file;
    anchor.click();
    // 下载已经发起后再释放；立即 revoke 会让尚未启动的下载拿到失效 URL。
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  /** 宿主先把未回答的计划评审以取消结算，再退出计划模式；评审卡不在屏上时也能用。 */
  async function exitPlanMode() {
    if (sidecarDead) return;
    const target = activeTab;
    const sessionId = chatTabs.find((tab) => tab.id === target)?.sessionId;
    try {
      const result = await rpcCall("session.exitPlanMode", { ...(sessionId ? { sessionId } : {}) });
      const text = planExitNote(result);
      if (!text) {
        const note: ChatItem = { id: allocId(), kind: "note", text: "未能退出计划模式" };
        setChatTabs((prev) =>
          prev.map((tab) => (tab.id === target ? { ...tab, items: insertBeforeArtifactGroup(tab.items, note) } : tab)),
        );
        noteContentGrowth(target);
        return;
      }
      const note: ChatItem = { id: allocId(), kind: "note", text };
      setChatTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== target) return tab;
          const settled = tab.items.map((item) =>
            item.kind === "ask" && item.card.toolName === "plan-review" && !item.card.answered && !item.card.autoContinue
              ? { ...item, card: { ...item.card, answered: "reject" as const } }
              : item,
          );
          return { ...tab, items: insertBeforeArtifactGroup(settled, note) };
        }),
      );
      noteContentGrowth(target);
    } catch (error) {
      noteActive(error instanceof Error ? error.message : String(error));
    }
  }

  async function answer(card: AskCard, decision: "approve" | "reject") {
    if (sidecarDead) return;
    // 没有审批登记的说明卡点了只会静默失败:不发起 RPC,也不改卡片。
    if (!askCardWaitsForClick(card)) return;
    const method = decision === "approve" ? "session.approve" : "session.reject";
    await rpcCall(method, { approvalRequestId: card.approvalRequestId });
    // 卡片可能属于非当前查看的标签（liveChatRef 只表示谁拥有当前流）:按卡片自己的标签回写。
    answerApprovalInTabs(card.approvalRequestId, decision, setChatTabs);
  }

  /** `request_input` 卡片：提交的文字回到同一回合；取消结束这次调用并停止回合。 */
  async function answerInput(itemId: number, card: InputCard, reply: { answer: string } | { cancel: true }): Promise<boolean> {
    if (sidecarDead || card.state !== "open" || inputReplyPendingRef.current) return false;
    inputReplyPendingRef.current = true;
    setInputReplyPending(true);
    try {
      const result = await rpcCall<{ handled?: boolean }>("session.answerInput", { sessionId: card.sessionId, ...reply });
      const handled = result?.handled === true;
      // 宿主那边已不在等（回合已结束或问题被替换）：卡片关掉，不显示「已回答」。
      const state = !handled ? "closed" : "cancel" in reply ? "cancelled" : "answered";
      const answerText = state === "answered" && "answer" in reply ? reply.answer : undefined;
      setChatTabs((prev) => prev.map((tab) => {
        const items = settleInputCard(tab.items, itemId, state, answerText);
        return items === tab.items ? tab : { ...tab, items };
      }));
      return handled;
    } catch (error) {
      noteActive(error instanceof Error ? error.message : String(error));
      return false;
    } finally {
      inputReplyPendingRef.current = false;
      setInputReplyPending(false);
    }
  }

  async function submitComposer() {
    if (sidecarDead || hostPhase !== "ok" || inputReplyPendingRef.current) return;
    const submittedDraft = draft;
    const result = await dispatchComposerSubmission(activeChat.items, submittedDraft, {
      answer: (itemId, card, answer) => answerInput(itemId, card, { answer }),
      send,
    });
    if (result.kind === "answer" && result.answered) {
      setDraft((current) => (current === submittedDraft ? "" : current));
    }
  }

  /**
   * 「任务」区游离会话：点击即恢复为可聊标签（对齐子任务的 selectSubtask 体验，无「继续此会话」跳转）。
   * 读历史失败或恢复失败时退化为只读历史视图 + 错误提示（面板内可经「继续此会话」重试）。
   */
  async function openFreeSession(sessionId: string) {
    if (resumeBusy) return;
    // 侧边栏任务也是离开专家团的入口：未保存草稿先确认，取消则保持原视图且不置忙。
    if (!confirmLeaveExpertTeam()) return;
    setView("main");
    setResumeBusy(true);
    let view: SessionLogView;
    try {
      const opened = await rpcCall<{
        records?: SessionDetailRecord[];
        summary?: SessionRow;
      }>("session.open", { sessionId });
      const summary = opened.summary ?? {};
      view = {
        sessionId,
        title: typeof summary.title === "string" && summary.title ? summary.title : sessionId,
        log: "",
        records: Array.isArray(opened.records) ? opened.records : [],
        createdAt: typeof summary.createdAt === "number" ? summary.createdAt : undefined,
        lastTime: typeof summary.lastTime === "number" ? summary.lastTime : undefined,
        cwd: typeof summary.cwd === "string" ? summary.cwd : undefined,
        messageCount: typeof summary.messageCount === "number" ? summary.messageCount : undefined,
        turnCount: typeof summary.turnCount === "number" ? summary.turnCount : undefined,
      };
    } catch (error) {
      setHistoryView({
        sessionId,
        title: sessionId,
        log: "",
        records: [],
        error: error instanceof Error ? error.message : String(error),
      });
      setResumeBusy(false);
      return;
    }
    setResumeBusy(false);
    await resumeFromView(view);
  }

  /** 历史记录映射为对话流条目（继续会话时回填标签内容）。 */
  function historyToChatItems(view: SessionLogView): ChatItem[] {
    return mapHistoryRecordsToChatItems(view.records, allocId);
  }

  /**
   * 恢复历史会话为可聊标签：sidecar 恢复 agent（含完整上下文），前端回填标签内容。
   * 失败时落到只读历史视图并带上错误（面板内可经「继续此会话」重试）。
   */
  async function resumeFromView(view: SessionLogView) {
    if (resumeBusy || view.error) return;
    const sessionId = view.sessionId;
    // 会话的 cwd 守卫要求当前工作区与会话目录一致：先对齐再恢复。
    // cwd 归属某个已登记项目则打开该项目；否则回中立根。
    const owner =
      view.cwd ? projects.find((project) => cwdWithinRoot(view.cwd, project.root)) : undefined;
    setResumeBusy(true);
    try {
      if (view.cwd) {
        if (owner) {
          if (owner.id !== activeProjectIdRef.current) await openProjectById(owner.id);
        } else {
          await ensureNeutralWorkspace();
        }
      }
      await rpcCall("session.resume", { sessionId });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // 从历史面板进来就原位标错；直接点击进来（无面板）则补出带错的历史视图，给出重试入口。
      setHistoryView((prev) =>
        prev?.sessionId === sessionId ? { ...prev, error: message } : { ...view, error: message },
      );
      setResumeBusy(false);
      return;
    }
    setResumeBusy(false);
    const existing = chatTabs.find((tab) => tab.sessionId === sessionId && tab.items.length > 0);
    if (existing) {
      // 已有标签的运行态（含子代理运行卡）是权威的:只撤失败标记,不用历史快照覆盖。
      setChatTabs((prev) =>
        prev.map((tab) => (tab.id === existing.id && tab.sessionFailed ? { ...tab, sessionFailed: false } : tab)),
      );
      setActiveTab(existing.id);
    } else {
      // 启动期 bindDefaultTabSessions 预绑定到默认会话的空欢迎标签（items 为空）：
      // 重开该历史会话时原地回填历史记录与 Artifact，既不留在空白欢迎页，也不新建重复标签。
      const emptyBound = chatTabs.find((tab) => tab.sessionId === sessionId && tab.items.length === 0);
      const id = emptyBound?.id ?? `work-${nextChatSeq.current}`;
      if (!emptyBound) nextChatSeq.current += 1;
      const label = view.title && view.title !== sessionId
        ? view.title.slice(0, 24)
        : (emptyBound?.label ?? `任务 ${nextChatSeq.current - 1}`);
      const items = await historyItemsWithArtifacts(view);
      // 防御：恢复的标签一律不绑项目（评审 P2-4），杜绝『有历史却命中懒创建』
      const hydrated: ChatTab = {
        id,
        label,
        items,
        sessionFailed: false,
        projectId: null,
        pendingPick: false,
        sessionId,
        turnFinalByUserId: historicalTurnFinalByUserId(items),
        turnFinalWithoutUser: true,
      };
      setChatTabs((prev) =>
        emptyBound
          ? prev.map((tab) => (tab.id === emptyBound.id && tab.items.length === 0 ? { ...tab, ...hydrated } : tab))
          : [...prev, hydrated],
      );
      if (emptyBound) noteContentGrowth(id);
      setActiveTab(id);
      // 历史回放只有消息条目:补拉宿主快照,把上次运行留下的子代理与专家团运行卡补回来。
      void reconcileSubagentRuns(id, sessionId);
      void reconcileExpertTeamRuns(id, sessionId);
    }
    // 从历史面板恢复：同样回填挂载选择与持久化引用（含已有标签重启的情形）。
    void restoreSessionKnowledge(sessionId);
    setHistoryView(null);
    setView("main");
  }

  /** 「继续此会话」按钮：从历史详情视图恢复；打开失败的历史页先重试打开。 */
  async function resumeHistorySession() {
    const view = historyView;
    if (!view) return;
    if (view.records.length === 0) {
      await openFreeSession(view.sessionId);
      return;
    }
    await resumeFromView({ ...view, error: undefined });
  }

  async function removeSession(sessionId: string) {
    if (deleteBusy) return;
    setDeleteBusy(true);
    try {
      // 只处理把这条会话当回合跟踪的标签：其它标签正在执行的回合不受删除影响。
      const sessionTabId = tabIdForSession(sessionId);
      if (sessionTabId !== undefined && tabTurnOf(sessionTabId).sessionId === sessionId) {
        try {
          await rpcCall("session.cancel", { sessionId });
        } catch {
          // 日志马上删掉；取消失败也不再把停止按钮留在一个没有会话的标签上。
        }
        patchTabTurn(sessionTabId, {
          sessionId: null,
          pending: null,
          stopSessionId: null,
          latchOwner: null,
          stopping: false,
        });
        writeTabRun(sessionTabId, noteTurnEnded);
      }
      const removed = await rpcCall<{ removed: true; artifactCleanup?: ArtifactCleanupReport }>("session.remove", { sessionId });
      // 会话日志没了，沿用它的标签也拿不到可归属的排队项：清掉在途发送与等待项归属。
      for (const tab of chatTabsRef.current) {
        if (tab.sessionId === sessionId) pruneTabBookkeeping(tab.id);
      }
      setSessions((prev) => prev.filter((session, index) => String(session.id ?? `session-${index}`) !== sessionId));
      setHistoryView((view) => (view?.sessionId === sessionId ? null : view));
      // 会话删了：挂载表、引用（含右栏预览）与知识库回合 epoch 都不再有归属。
      knowledgeEpochBySessionRef.current.delete(sessionId);
      setSessionKnowledgeBySession((prev) => {
        if (!(sessionId in prev)) return prev;
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
      setCitationsBySession((prev) => {
        if (!(sessionId in prev)) return prev;
        const next = { ...prev };
        delete next[sessionId];
        return next;
      });
      setChatTabs((prev) => prev.map((tab) => (
        tab.sessionId === sessionId
          ? { ...tab, items: [], sessionId: undefined, sessionFailed: false, previewKnowledge: undefined }
          : tab
      )));
      setConfirmDelete(null);
      // 记录已删、结果文件残余仍要如实告知（规格 §9）；确认框已关闭，提示留在主区横幅。
      setDeleteError(artifactCleanupNotice(removed.artifactCleanup));
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : String(error));
    } finally {
      setDeleteBusy(false);
    }
  }

  const blocked = sidecarDead;
  const hostUnavailable = blocked || hostPhase !== "ok";
  /**
   * 运行对话标签仅在「这一轮自动化运行进行中」锁输入；运行结束后可继续对话（规格 L544 修订，
   * 发送路径会自动对齐工作区到运行会话目录）。判据按 runId：同一任务的新一轮开跑后，
   * 旧一轮的标签不再显示「停止」，否则点下去停的是最新那轮。
   */
  const runTabLive = isRunTabLive(activeChat.id, runningRunIds);
  const chatEmpty = items.length === 0;
  /** 「任务」区的游离会话：中立工作区对话（项目分组已退役，项目会话收编进子任务）。 */
  const unscopedWorkSessions = unscopedSessions(sessions, projects);
  const showRightPane = view === "main";
  const rightActive = showRightPane && !rightCollapsed;
  const activeProject = projects.find((project) => project.id === activeProjectId) ?? null;
  const pendingAsk = hasPendingAsk(chatTabs);
  const logoutDisabled = anyTabRunning || pendingAsk;

  // 右栏收起/无右栏时保留右栏宽度记忆;窗口缩放与右栏恢复时按当前容器宽重钳制。
  // 依赖 authPhase:登录前 App 提前返回 AuthGate、shell 未挂载,登录后须重跑以注册监听。
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    const reclamp = () => {
      const total = shell.getBoundingClientRect().width;
      const resolved = resolveColumnWidths({
        left: columnWidthsRef.current.left,
        right: columnWidthsRef.current.right,
        total,
        hasRight: rightActive,
      });
      setLeftWidth(resolved.left);
      if (rightActive) setRightWidth(resolved.right);
    };
    reclamp();
    window.addEventListener("resize", reclamp);
    return () => window.removeEventListener("resize", reclamp);
  }, [rightActive, authPhase]);

  const finishColumnDrag = useCallback((expectedSide?: "left" | "right") => {
    const active = columnDragRef.current;
    if (!active) {
      setColumnDragging(null);
      return;
    }
    if (expectedSide !== undefined && active.side !== expectedSide) return;
    // Invalidate session before releasing capture so lostpointercapture cannot re-enter.
    columnDragRef.current = null;
    setColumnDragging(null);
    try {
      if (active.element.hasPointerCapture(active.pointerId)) {
        active.element.releasePointerCapture(active.pointerId);
      }
    } catch {
      // Element may already be detached or capture already released by the platform.
    }
  }, []);

  // 拖拽中若打开设置、鉴权失效或经快捷键收起左栏/右栏，立即释放指针捕获并结束拖拽态。
  useLayoutEffect(() => {
    finishColumnDrag();
  }, [settingsOpen, collapsed, rightActive, authPhase, finishColumnDrag]);

  useEffect(() => () => finishColumnDrag(), [finishColumnDrag]);

  function startColumnDrag(event: ReactPointerEvent<HTMLDivElement>, side: "left" | "right") {
    if (settingsOpen || event.isPrimary === false || event.button !== 0) return;
    if (columnDragRef.current) finishColumnDrag();
    event.preventDefault();
    columnDragRef.current = { side, element: event.currentTarget, pointerId: event.pointerId };
    setColumnDragging(side);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      finishColumnDrag(side);
      return;
    }
  }

  function moveColumnDrag(event: ReactPointerEvent<HTMLDivElement>, side: "left" | "right") {
    const active = columnDragRef.current;
    if (!active || active.side !== side || active.pointerId !== event.pointerId) return;
    const shell = shellRef.current;
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    if (side === "left") {
      setLeftWidth(clampLeftWidth(event.clientX - rect.left, rect.width, rightWidth, rightActive));
    } else {
      setRightWidth(clampRightWidth(rect.right - event.clientX, rect.width, leftWidth));
    }
  }

  function endColumnDrag(event: ReactPointerEvent<HTMLDivElement>, side: "left" | "right") {
    const active = columnDragRef.current;
    if (!active || active.side !== side || active.pointerId !== event.pointerId) return;
    finishColumnDrag(side);
  }

  const pluginMarket = usePluginMarket({
    marketVisible: authed && view === "market",
    settingsVisible: authed && settingsOpen && settingsSection === "plugins",
  });

  function openSettings(section?: SettingsSection) {
    if (section) setSettingsSection(section);
    setSettingsOpen(true);
  }

  function openPluginMarketFromSettings() {
    if (view !== "market") {
      if (!requestViewChange("market")) return;
      pluginMarket.controller.resetBrowse();
    }
    setSettingsOpen(false);
    void refreshModelLabel();
  }

  async function logout() {
    if (!confirmLeaveExpertTeam()) return;
    await rpcCall("auth.logout");
    setSettingsOpen(false);
    setAuthPhase("logged-out");
  }

  if (authPhase !== "logged-in") {
    return (
      <AuthGate
        ready={ready}
        sidecarDead={sidecarDead}
        mode={authPhase === "needs-register" ? "needs-register" : "logged-out"}
        restoring={authPhase === "unknown"}
        savedUsername={username}
        canSubmit={authPhase !== "unknown"}
        onAuthed={(name) => {
          setUsername(name);
          setAuthPhase("logged-in");
          void refreshAfterLogin();
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="titlebar">
        <button
          type="button"
          className="nav-toggle"
          aria-label={collapsed ? "展开导航" : "收起导航"}
          title={`${collapsed ? "展开导航" : "收起导航"} ⌘B`}
          onClick={() => setCollapsed((prev) => !prev)}
        >
          <IconSidebar />
        </button>
        <span className="titlebar-title">
          {view === "skills"
            ? "技能中心"
            : view === "automations"
              ? "自动化"
              : view === "agents"
                ? "智能体"
                : view === "teams"
                  ? "专家团"
                  : view === "knowledge"
                    ? "知识库"
                    : view === "market"
                      ? "插件市场"
                      : ""}
        </span>
        {showRightPane ? (
          <button
            type="button"
            className="right-toggle"
            aria-label={rightCollapsed ? "展开面板" : "收起面板"}
            title={rightCollapsed ? "展开面板" : "收起面板"}
            onClick={() => setRightCollapsed((prev) => !prev)}
          >
            <IconRightPane />
          </button>
        ) : null}
      </header>

      <div
        ref={shellRef}
        className={`shell${collapsed ? " collapsed" : ""}${showRightPane ? "" : " no-right"}${rightCollapsed ? " right-collapsed" : ""}${columnDragging ? " dragging" : ""}${settingsOpen ? " settings-open" : ""}`}
        style={{ "--left-w": `${leftWidth}px`, "--right-w": `${rightWidth}px` } as CSSProperties}
      >
        <aside className="sidebar" aria-label="导航">
          <div className="brand">
            <img src={logoUrl} alt="华安基金" />
            <span>HuaAnWork</span>
          </div>
          <button type="button" className="nav-it" onClick={newTask} title="新建任务">
            <IconNew />
            <span className="lbl">新建任务</span>
            <span className="kbd">⌘K</span>
          </button>
          <button
            type="button"
            className={view === "skills" ? "nav-it on" : "nav-it"}
            onClick={() => {
              // 有待确认候选时落入“我的技能”，否则保持“技能中心”；同页重复点击也同步切换目标标签。
              if (view !== "skills" && !requestViewChange("skills")) return;
              setSkillsInitialTab(pendingCount > 0 ? "mine" : "center");
              setSkillsNavSeq((seq) => seq + 1);
              setView("skills");
            }}
            title="技能中心"
            // 按钮 aria-label 会覆盖子内容，角标自身 aria-hidden 后读屏器再也读不到计数：
            // 把待确认条数并进可及名称，视觉角标保持装饰性。
            aria-label={pendingCount > 0 ? `技能中心（${pendingCount} 项待确认技能建议）` : "技能中心"}
          >
            <IconSkills />
            <span className="lbl">技能中心</span>
            {pendingCount > 0 ? (
              <span className={collapsed ? "sidecar-badge" : "nav-badge"} aria-hidden="true">
                {collapsed ? "" : pendingCount}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            className={view === "automations" ? "nav-it on" : "nav-it"}
            onClick={() => requestViewChange("automations")}
            title="自动化"
          >
            <IconClock />
            <span className="lbl">自动化</span>
          </button>
          <button
            type="button"
            className={view === "agents" ? "nav-it on" : "nav-it"}
            onClick={() => requestViewChange("agents")}
            title="智能体"
          >
            <IconAgent />
            <span className="lbl">智能体</span>
          </button>
          <button
            type="button"
            className={view === "teams" ? "nav-it on" : "nav-it"}
            onClick={() => requestViewChange("teams")}
            title="专家团"
          >
            <IconTeam />
            <span className="lbl">专家团</span>
          </button>
          <button
            type="button"
            className={view === "knowledge" ? "nav-it on" : "nav-it"}
            onClick={() => requestViewChange("knowledge")}
            title="知识库"
          >
            <IconKnowledge />
            <span className="lbl">知识库</span>
          </button>
          <button
            type="button"
            className={view === "market" ? "nav-it on" : "nav-it"}
            onClick={() => requestViewChange("market")}
            title="插件市场"
          >
            <IconMarket />
            <span className="lbl">插件市场</span>
          </button>

          <section className="side-section recent-section">
            <header className="side-header">
              <span>任务</span>
            </header>
            {hostNotice.kind === "unresponsive" ? <p className="side-muted">{HOST_UNRESPONSIVE_TEXT}</p> : null}
            {unscopedWorkSessions.length === 0 ? (
              <p className="side-muted">暂无任务</p>
            ) : (
              <ul className="recent-list">
                {/* 未归属任何项目的 Work 会话（中立工作区里的任务对话），点击即恢复为可聊标签。 */}
                {unscopedWorkSessions.map((session, index) => {
                  const id = String(session.id ?? `work-session-${index}`);
                  const title = sessionTitleOf(session, id);
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        className="recent-item"
                        title={`${title}\n${id}`}
                        onClick={() => void openFreeSession(id)}
                        onContextMenu={(event) => {
                          event.preventDefault();
                          setSessionMenu({ sessionId: id, x: event.clientX, y: event.clientY });
                        }}
                      >
                        <span className="recent-title">{title}</span>
                        <span className="recent-meta">{sessionMetaOf(session)}{hostNotice.kind === "unresponsive" ? ` · ${HOST_UNRESPONSIVE_TEXT}` : ""}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="side-section workspace-section">
            <header className="side-header">
              <span>项目</span>
              <button
                type="button"
                className="side-action"
                disabled={sidecarDead}
                onClick={() => void createProjectFlow()}
              >
                ＋ 新建
              </button>
            </header>
            {hostNotice.kind === "unresponsive" ? <p className="side-muted">{HOST_UNRESPONSIVE_TEXT}</p> : null}
            <ProjectsPanel
              projects={projects}
              activeProjectId={activeProjectId}
              subtasks={projectTasks}
              selectedTaskId={selectedTaskId}
              disabled={sidecarDead || selectBusy}
              onOpened={(project, root) => void applyOpenedProject(project, root)}
              onChanged={() => {
                void refreshProjects();
                // 项目删除会级联清理其子任务与会话日志，同步刷新任务/会话快照，
                // 避免「任务」区残留幽灵条目（残留条目删除时会报 session was not found）。
                void refreshTasks();
                void refreshSessions();
              }}
              onCreateSubtask={(project) => createSubtask(project)}
              onSelectSubtask={(task) => void selectSubtask(task)}
              onRenameSubtask={(taskId, name) => renameSubtask(taskId, name)}
              onRemoveSubtask={(task) => removeSubtask(task)}
            />
          </section>

          <AccountFooter
            username={username}
            collapsed={collapsed}
            ready={ready}
            sidecarDead={sidecarDead}
            logoutDisabled={logoutDisabled}
            onOpenSettings={() => openSettings()}
            onLogout={() => void logout()}
          />
        </aside>

        <main className="main" aria-label="对话">
          {gitWarning ? <div className="banner warn">{gitWarning}</div> : null}
          {pluginFail ? <div className="banner error">{pluginFail}</div> : null}
          {guardModeError ? <div className="banner error">{guardModeError}</div> : null}
          {/* 会话删除成功但结果文件未清干净的提示：确认框已关闭，横幅是唯一可见面。 */}
          {deleteError && !confirmDelete ? <div className="banner warn" role="status">{deleteError}</div> : null}
          {sessionFailed ? <div className="banner error">会话已失败。上次 diff 保留在右侧，本轮不再继续。</div> : null}
          {hostNotice.kind === "unresponsive" ? (
            <div className="banner warn" role="status">
              {HOST_UNRESPONSIVE_TEXT}
              {hostNotice.canStop ? (
                <button type="button" className="chip" onClick={() => void hostLivenessBridge()?.requestStop()}>
                  结束进程
                </button>
              ) : null}
            </div>
          ) : null}
          {hostNotice.kind === "stopped" ? (
            // The focused window never receives notifyAttention, so the neutral
            // stop phrase must live in the app itself. No error banner, no restart.
            <div className="banner" role="status">{hostNotice.text}</div>
          ) : null}

          {view === "skills" ? (
            <SkillsView
              refreshSignal={skillChangeSignal}
              initialTab={skillsInitialTab}
              onInvocableChanged={refreshSlashCatalog}
              onStartConversationCreate={startSkillCreationConversation}
              conversationCreateDisabled={sidecarDead || hostPhase !== "ok"}
              suggestions={skillSuggestions}
              onSuggestionSettled={markSuggestionsSettled}
              onSuggestionsPatch={patchSkillSuggestions}
              onRefreshSuggestions={refreshSkillSuggestions}
              onOpenSuggestionSettings={() => openSettings("permissions")}
              suggestionsUnavailable={sidecarDead || !ready || hostPhase !== "ok"}
              tabRequestSeq={skillsNavSeq}
              disclosureCollapsed={skillsDisclosureCollapsed}
              onDisclosureCollapsedChange={setSkillsDisclosureCollapsed}
            />
          ) : view === "automations" ? (
            <AutomationsView
              projects={projects}
              activeProjectId={activeProjectId}
              automations={automations}
              runs={automationRuns}
              tasks={projectTasks}
              runningIds={runningAutomationIds}
              onStopAutomation={stopAutomationWithReconcile}
              enterIntent={automationEnter}
              onEnterIntentConsumed={() => setAutomationEnter(null)}
              onChanged={() => {
                void refreshAutomations();
                void refreshProjects();
                void refreshTasks();
                void refreshSessions();
              }}
              onOpenRunTask={(task) => void selectSubtask(task)}
              onRunDeleted={handleRunDeleted}
              onAutomationCreated={() => setDraft("")}
              onWorkspaceAligned={(root) => {
                if (!root || workspaceRef.current === root) return;
                setWorkspace(root);
                workspaceRef.current = root;
                const owner = projects.find((project) => project.root === root);
                setActiveProjectId(owner?.id ?? null);
                activeProjectIdRef.current = owner?.id ?? null;
                if (!owner) setGitWarning("");
              }}
              keepAwake={keepAwake}
              onToggleKeepAwake={(next) => void toggleKeepAwake(next)}
              missedBanner={missedBannerView(missedBanner.count, missedBanner.dismissed)}
              onDismissMissedBanner={() => setMissedBanner((prev) => ({ ...prev, dismissed: true }))}
            />
          ) : view === "agents" ? (
            <AgentsView agentChangeSignal={agentChangeSignal} />
          ) : view === "teams" ? (
            <ExpertTeamsView refreshSignal={expertTeamChangeSignal} onDirtyChange={setExpertTeamDraftDirty} />
          ) : view === "knowledge" ? (
            <KnowledgeBaseView
              platform={detectDesktopPlatform(navigator.userAgent)}
              knowledgeChangeSignal={knowledgeChangeSignal}
              latestKnowledgeEvent={latestKnowledgeEvent}
              onGoToChat={() => {
                // 对话区优先级高于历史详情：清掉导航残留，提问入口才真正可见。
                setSelectedTaskId(null);
                setHistoryView(null);
                setView("main");
              }}
            />
          ) : view === "market" ? (
            <MarketView
              snapshot={pluginMarket.snapshot}
              controller={pluginMarket.controller}
              onOpenPluginSettings={() => openSettings("plugins")}
            />
          ) : historyView ? (
            <HistoryDetailPane
              view={historyView}
              busy={resumeBusy}
              onResume={() => void resumeHistorySession()}
              onClose={() => setHistoryView(null)}
            />
          ) : (
            <>
              <div className="chat-log" key={activeChat.id} onScroll={onChatLogScroll}>
                {chatEmpty ? (
                  <div className="hero">
                    <h1>
                      Coding <em>拯救世界</em>
                    </h1>
                    <p>本地模型驱动，一切都在你的机器上发生</p>
                    <div className="hero-suggestions">
                      {SUGGESTIONS.map((text) => (
                        <button
                          key={text}
                          type="button"
                          className="chip"
                          onClick={() => {
                            setDraft(text);
                            setSlashCursor(text.length);
                            setAtCursor(text.length);
                          }}
                        >
                          {text}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
                {mainRows.map((row) => row.kind === "process-group" ? (
                  <ProcessGroup
                    key={`process-group-${row.groupAnchorId}`}
                    groupAnchorId={row.groupAnchorId}
                    title={row.title}
                    expanded={row.expanded}
                    run={row.run}
                    totalTools={row.totalTools}
                    onToggleGroup={(next) => toggleProcessGroup(row.groupAnchorId, next)}
                    onToggleThinking={toggleThinking}
                    onToggleToolPanel={toggleToolPanel}
                  />
                ) : row.kind === "panel" ? (
                  <ToolPanel key={row.panel.anchorId} panel={row.panel} onToggle={toggleToolPanel} />
                ) : (
                  <Fragment key={row.item.id}>
                    <ChatRow
                      item={row.item}
                      blocked={blocked}
                      hostUnavailable={hostUnavailable}
                      subagent={subagentChat}
                      expertTeam={expertTeamChat}
                      onAnswer={answer}
                      onInput={answerInput}
                      onThinkingToggle={toggleThinking}
                      onOpenAttachment={handleOpenAttachment}
                      onOpenArtifact={(artifactId) => void handleOpenArtifact(artifactId)}
                      onRetryArtifact={(artifactId) => void retryArtifact(activeChat.id, artifactId)}
                      onCancelWaiting={(queueItemId) => void cancelWaiting(queueItemId)}
                      onSkillConsent={() => void send("确认")}
                      onSkillRevise={focusComposer}
                      onSkillCancel={() => void send("取消")}
                      onSkillGoToMine={openMySkills}
                      reasoning={row.item.kind === "assistant" ? (thinkingBefore(items, row.index)?.thought ?? "") : ""}
                      live={
                        row.item.kind === "thinking" || row.item.kind === "assistant"
                          ? thinkingLiveById.get(row.item.id) === true
                          : false
                      }
                      suppressInlineThinking={row.suppressInlineThinking === true}
                    />
                    {/* 引用条只挂在该用户回合最后一条可见助手气泡下（助手条目没有持久锚点）。 */}
                    {citationAnchors.has(row.item.id) ? (
                      <KnowledgeCitationBar
                        citations={citationAnchors.get(row.item.id) ?? NO_KNOWLEDGE_CITATIONS}
                        onOpen={openKnowledgeCitation}
                      />
                    ) : null}
                  </Fragment>
                ))}
                {showTurnLine ? (
                  <div className={turnLine.alert ? "banner warn" : "note"}>{turnLine.text}</div>
                ) : null}
                <div ref={chatEndRef} />
              </div>
            </>
          )}

          {activeDockSuggestion && !showSuggestionSuccess ? (
            <div className="skill-suggestion-dock">
              <SkillSuggestionCard
                key={activeDockSuggestion.suggestionId}
                item={activeDockSuggestion}
                unavailable={!ready || sidecarDead || hostPhase !== "ok"}
                busy={busySuggestionIds.has(activeDockSuggestion.suggestionId)}
                {...(suggestionErrors[activeDockSuggestion.suggestionId]
                  ? { error: suggestionErrors[activeDockSuggestion.suggestionId] }
                  : {})}
                nameConflict={conflictSuggestionIds.has(activeDockSuggestion.suggestionId)}
                onAccept={() => void handleAcceptSuggestion(activeDockSuggestion)}
                onEdit={() => openSuggestionEditor(activeDockSuggestion)}
                onRenameAndSave={() => openSuggestionEditor(activeDockSuggestion, true)}
                onDismiss={() => void handleDismissSuggestion(activeDockSuggestion.suggestionId)}
                onSuppress={() => void handleSuppressSuggestion(activeDockSuggestion.suggestionId)}
                onOpenSettings={() => openSettings("permissions")}
              />
            </div>
          ) : null}
          {showSuggestionSuccess ? (
            <div className="skill-suggestion-dock skill-suggestion-success-dock">
              <SkillSuccessCard
                name={suggestionSuccess.name}
                draftId={suggestionSuccess.suggestionId}
                onGoToMine={() => {
                  setSuggestionSuccess(null);
                  openMySkills();
                }}
              />
            </div>
          ) : null}

          {view === "main" && !historyView ? (
            <form
              className="composer"
              onSubmit={(event) => {
                event.preventDefault();
                void submitComposer();
              }}
            >
              {pendingInput ? <div className="composer-context">正在回答：{pendingInput.card.question}</div> : null}
              {!pendingInput && draftTeam ? (
                <div className="composer-context">
                  专家团：{draftTeam.name} · {expertTeamMentionSummary(draftTeam)}
                </div>
              ) : null}
              {!pendingInput && slashOpen ? (
                <SlashSkillMenu
                  skills={slashMatches}
                  activeIndex={slashIndex}
                  onHover={setSlashIndex}
                  onPick={pickSlashSkill}
                />
              ) : !pendingInput && atOpen ? (
                <AtAgentMenu
                  agents={atMatches}
                  teams={atTeamMatches}
                  allowTeams={allowTeams}
                  activeIndex={atIndex}
                  onHover={setAtIndex}
                  onPickAgent={pickAtAgent}
                  onPickTeam={pickAtTeam}
                />
              ) : null}
              <textarea
                ref={composerRef}
                value={draft}
                rows={3}
                placeholder={
                  pendingInput
                    ? "请输入回答，Enter 提交，Shift+Enter 换行"
                    : runTabLive
                      ? "后台任务运行中，请稍候再发送消息。"
                      : blocked
                        ? "sidecar 已退出"
                        : workspace
                          ? "描述你的任务… 输入 / 调用技能，输入 @ 点名智能体"
                          : "尽管问，或派个任务… 输入 / 调用技能，输入 @ 点名智能体"
                }
                disabled={blocked || runTabLive}
                onChange={(event) => {
                  setDraft(event.target.value);
                  setSlashCursor(event.target.selectionStart);
                  setAtCursor(event.target.selectionStart);
                }}
                onClick={(event) => {
                  setSlashCursor(event.currentTarget.selectionStart);
                  setAtCursor(event.currentTarget.selectionStart);
                }}
                onKeyUp={(event) => {
                  setSlashCursor(event.currentTarget.selectionStart);
                  setAtCursor(event.currentTarget.selectionStart);
                }}
                onKeyDown={(event) => {
                  if (!pendingInput && slashOpen) {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setSlashIndex((index) => (slashMatches.length ? (index + 1) % slashMatches.length : 0));
                      return;
                    }
                    if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setSlashIndex((index) =>
                        slashMatches.length ? (index - 1 + slashMatches.length) % slashMatches.length : 0,
                      );
                      return;
                    }
                    if (event.key === "Escape") {
                      event.preventDefault();
                      setSlashClosed(true);
                      return;
                    }
                    if (
                      (event.key === "Enter" || event.key === "Tab") &&
                      !event.nativeEvent.isComposing &&
                      slashMatches[slashIndex]
                    ) {
                      event.preventDefault();
                      pickSlashSkill(slashMatches[slashIndex]);
                      return;
                    }
                  } else if (!pendingInput && atOpen) {
                    // 组合态 Enter/Tab 永远不选择、不提交；上下键与 Esc 保持菜单行为。
                    const action = mentionKeyAction({
                      key: event.key,
                      isComposing: event.nativeEvent.isComposing,
                      itemCount: atItemCount,
                      activeIndex: atIndex,
                    });
                    if (action.kind === "move") {
                      event.preventDefault();
                      setAtIndex(action.index);
                      return;
                    }
                    if (action.kind === "close") {
                      event.preventDefault();
                      setAtClosed(true);
                      return;
                    }
                    if (action.kind === "pick" && atItemCount > 0) {
                      event.preventDefault();
                      pickAtMentionIndex(action.index);
                      return;
                    }
                  }
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void submitComposer();
                  }
                }}
              />
              <div className="composer-bar">
                <button
                  type="button"
                  className="chip"
                  title={GUARD_MODE_LABELS[guardMode].tooltip}
                  onClick={() => requestGuardMode()}
                >
                  {GUARD_MODE_LABELS[guardMode].label}
                </button>
                {!workAllowNetwork ? (
                  <button
                    type="button"
                    className="chip static chip-offline"
                    title="Work 默认仅允许本机与局域网模型端点，禁止接入公网。可在 设置 → 权限 开启公网。"
                    onClick={() => openSettings("permissions")}
                  >
                    仅局域网
                  </button>
                ) : null}
                <button
                  type="button"
                  className={activeChat.pendingPick ? "chip pick" : "chip"}
                  title={
                    activeChat.pendingPick
                      ? "为新对话选择或新建项目"
                      : activeProject
                        ? `${activeProject.name}\n${activeProject.root}`
                        : workspace ?? "选择或新建项目"
                  }
                  onClick={() => setProjectPickerOpen(true)}
                >
                  {activeChat.pendingPick
                    ? "📁 选择项目"
                    : activeProject
                      ? `📁 ${activeProject.name}`
                      : workspace
                        ? `📁 ${workspaceName(workspace)}`
                        : "📁 选择项目"}
                </button>
                {sendModelLabel ? (
                  <ModelChip
                    label={sendModelLabel}
                    models={savedModels}
                    activeId={sendModelId}
                    onSelect={(id) => void selectTabModel(id)}
                    onManage={() => openSettings("model")}
                  />
                ) : null}
                <KnowledgeMountChip
                  bases={knowledgeBases}
                  selected={activeKbSelection}
                  loading={knowledgeBasesLoading}
                  error={knowledgeBasesError}
                  disabled={blocked || runTabLive || hostPhase !== "ok"}
                  {...(kbMountHint === undefined ? {} : { notice: kbMountHint })}
                  onChange={(kbIds) => void changeKnowledgeMount(activeChat.id, kbIds)}
                  onRefresh={() => void refreshKnowledgeBases()}
                  onCreate={() => {
                    setSelectedTaskId(null);
                    setHistoryView(null);
                    setView("knowledge");
                  }}
                />
                {planModeActive(items) ? (
                  <button type="button" className="chip" disabled={blocked} onClick={() => void exitPlanMode()}>
                    退出计划模式
                  </button>
                ) : null}
                <span className="composer-spacer" />
                {pendingInput ? (
                  <button
                    type="submit"
                    className="send"
                    aria-label="提交回答"
                    disabled={blocked || inputReplyPending || !draft.trim() || hostPhase !== "ok"}
                  >
                    ↑
                  </button>
                ) : tabRuns[activeChat.id]?.running === true ? (
                  <button type="button" className="send stop" disabled={blocked} onClick={() => void stopTurn()}>
                    停止
                  </button>
                ) : runTabLive ? (
                  // 运行对话的停止只停这一轮自动化，不碰普通用户回合的 stopTurn / session.cancel。
                  <button
                    type="button"
                    className="send stop"
                    disabled={blocked || stopRunPending}
                    onClick={() => void stopRunTab()}
                  >
                    {stopRunPending ? "停止中…" : "停止"}
                  </button>
                ) : (
                  <button type="submit" className="send" aria-label="发送" disabled={blocked || runTabLive || !draft.trim() || hostPhase !== "ok"}>
                    ↑
                  </button>
                )}
              </div>
            </form>
          ) : null}
        </main>

        {showRightPane ? (
          <aside className="right-pane" aria-label="任务状态">
            <div className="right-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={rightTab === "preview"} className={rightTab === "preview" ? "on" : ""} onClick={() => setRightTab("preview")}>
                预览
              </button>
              <button type="button" role="tab" aria-selected={rightTab === "progress"} className={rightTab === "progress" ? "on" : ""} onClick={() => setRightTab("progress")}>
                进度
              </button>
              <button type="button" role="tab" aria-selected={rightTab === "files"} className={rightTab === "files" ? "on" : ""} onClick={() => setRightTab("files")} title="项目">
                项目
              </button>
              <button type="button" role="tab" aria-selected={rightTab === "diff"} className={rightTab === "diff" ? "on" : ""} onClick={() => setRightTab("diff")}>
                变更
              </button>
            </div>
            <div className="right-body">
              {rightTab === "preview" ? (
                previewKnowledge ? (
                  <div className="panel-card preview-card">
                    <KnowledgeCitationPreview
                      citation={previewKnowledge}
                      platform={detectDesktopPlatform(navigator.userAgent)}
                    />
                  </div>
                ) : previewArtifactId ? (
                  <div className="panel-card preview-card">
                    {artifactPreviewBusy === previewArtifactId ? (
                      <p className="panel-empty">正在读取结果…</p>
                    ) : (
                      <ArtifactPreview
                        artifact={previewArtifactLoaded}
                        error={previewArtifactFailure?.message}
                        onFullscreen={previewArtifactLoaded ? () => void openArtifactFullscreen() : undefined}
                        onDownload={() => void downloadArtifact()}
                        prepareHtmlFrame={previewArtifactLoaded ? prepareArtifactHtmlFrame : undefined}
                        onRetry={() => void handleOpenArtifact(previewArtifactId)}
                      />
                    )}
                  </div>
                ) : previewFile && previewAttachment ? (
                  <div className="panel-card preview-card">
                    <p className="h preview-head">
                      <span>{previewFile}</span>
                      <button
                        type="button"
                        className="side-action"
                        onClick={() => downloadAttachment(previewFile, previewAttachment.sourceText)}
                      >
                        下载
                      </button>
                    </p>
                    {previewFile === RESULT_ATTACHMENT_FILES[0] ? (
                      <pre className="preview-md">{previewContent ?? ""}</pre>
                    ) : (
                      <iframe
                        className="preview-frame"
                        sandbox=""
                        title="结果"
                        srcDoc={previewContent ?? ""}
                      />
                    )}
                  </div>
                ) : (
                  <div className="panel-card">
                    <p className="h">预览</p>
                    <p className="panel-empty">AI 生成的摘要、代码片段等预览内容会显示在这里</p>
                  </div>
                )
              ) : null}
              {rightTab === "progress" ? (
                <ProgressPanel
                  model={progressModel}
                  now={now}
                  frozenAt={subagentRuns.frozenAt}
                  confirmingTarget={confirmingTarget}
                  cancelBusyByRunId={cancelBusyByRunId}
                  cancelErrorByRunId={cancelErrorByRunId}
                  onToggleActivity={toggleToolPanel}
                  onRequestCancel={(runId) => requestCancelSubagent(runId, "progress")}
                  onConfirmCancel={(runId) => void confirmCancelSubagent(runId)}
                  onDismissCancel={dismissCancelSubagent}
                  expertTeamConnection={expertTeamRuns.connection}
                  {...(expertTeamFrozenAt === undefined || !Number.isFinite(expertTeamFrozenAt)
                    ? {}
                    : { expertTeamFrozenAt })}
                  expertTeamMemberRuns={[...subagentRuns.runs.values()]}
                  expertTeamExpandedResults={expertTeamExpandedResults}
                  expertTeamConfirming={expertTeamConfirming}
                  expertTeamCancelBusyByKey={expertTeamCancelBusyByKey}
                  expertTeamCancelErrorByKey={expertTeamCancelErrorByKey}
                  onToggleTeamResult={toggleExpertTeamResult}
                  onRequestCancelTeam={(input) => requestCancelExpertTeam(input, "progress")}
                  onRequestCancelMember={(input) => requestCancelExpertTeamMember(input, "progress")}
                  onConfirmTeamCancel={(target) => void confirmCancelExpertTeam(target)}
                  onDismissTeamCancel={() => setExpertTeamConfirming(null)}
                  onPreviewArtifact={(artifactId) => void handleOpenArtifact(artifactId)}
                />
              ) : null}
              {rightTab === "files" ? (
                <div className="panel-card project-tree-card">
                  <p className="h">项目</p>
                  {!workspace ? (
                    <p className="panel-empty">打开项目后，目录结构会显示在这里</p>
                  ) : projectTree === null ? (
                    <p className="panel-empty">正在读取目录…</p>
                  ) : projectTree.length === 0 ? (
                    <p className="panel-empty">{treeError || "目录为空"}</p>
                  ) : (
                    <div className="side-tree">
                      <div className="tree-root">
                        <span className="tree-root-name" title={workspace}>{workspaceName(workspace)}</span>
                      </div>
                      <ul className="tree">
                        {projectTree.map((node) => (
                          <TreeNodeItem key={node.path} node={node} />
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              ) : null}
              {rightTab === "diff" ? (
                <>
                  <div className="panel-card" style={{ flex: "0 0 auto" }}>
                    <p className="h">变更 · Git diff</p>
                  </div>
                  <pre className="diff">{diff || "尚无 diff。最后一次 diff 事件会留在这里。"}</pre>
                </>
              ) : null}
            </div>
          </aside>
        ) : null}

        {!collapsed ? (
          <div
            className={`col-divider col-divider-left${columnDragging === "left" ? " on" : ""}`}
            style={{ left: leftWidth }}
            role="separator"
            aria-orientation="vertical"
            aria-label="调整左栏宽度"
            onPointerDown={(event) => startColumnDrag(event, "left")}
            onPointerMove={(event) => moveColumnDrag(event, "left")}
            onPointerUp={(event) => endColumnDrag(event, "left")}
            onPointerCancel={(event) => endColumnDrag(event, "left")}
            onLostPointerCapture={(event) => endColumnDrag(event, "left")}
          />
        ) : null}
        {rightActive ? (
          <div
            className={`col-divider col-divider-right${columnDragging === "right" ? " on" : ""}`}
            style={{ right: rightWidth }}
            role="separator"
            aria-orientation="vertical"
            aria-label="调整右栏宽度"
            onPointerDown={(event) => startColumnDrag(event, "right")}
            onPointerMove={(event) => moveColumnDrag(event, "right")}
            onPointerUp={(event) => endColumnDrag(event, "right")}
            onPointerCancel={(event) => endColumnDrag(event, "right")}
            onLostPointerCapture={(event) => endColumnDrag(event, "right")}
          />
        ) : null}
      </div>

      {sessionMenu ? (
        <div className="context-overlay" onClick={() => setSessionMenu(null)} onContextMenu={(event) => { event.preventDefault(); setSessionMenu(null); }}>
          <div
            className="context-menu"
            role="menu"
            aria-label="会话操作"
            style={{ left: Math.min(sessionMenu.x, window.innerWidth - 160), top: Math.min(sessionMenu.y, window.innerHeight - 130) }}
            onClick={(event) => event.stopPropagation()}
          >
            <button type="button" role="menuitem" className="context-menu-item" disabled title="即将上线">
              归档
            </button>
            <button type="button" role="menuitem" className="context-menu-item" disabled title="即将上线">
              重命名
            </button>
            <button
              type="button"
              role="menuitem"
              className="context-menu-item danger"
              onClick={() => {
                setConfirmDelete(sessionMenu.sessionId);
                setDeleteError("");
                setSessionMenu(null);
              }}
            >
              删除
            </button>
          </div>
        </div>
      ) : null}

      {guardModeConfirm ? (
        <div className="settings-overlay" role="dialog" aria-label="切换到完全访问确认">
          <div className="confirm-modal">
            <h3>切换到 完全访问</h3>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              所有操作将不再询问，仅保留硬性拒绝：工作区外读写、切换分支、未注册工具、灾难性命令。确定切换吗？
            </p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" onClick={() => setGuardModeConfirm(null)}>
                取消
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  const requested = guardModeConfirm;
                  setGuardModeConfirm(null);
                  void persistGuardMode(requested);
                }}
              >
                确认切换
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {confirmDelete ? (
        <div className="settings-overlay" role="dialog" aria-label="删除会话确认">
          <div className="confirm-modal">
            <h3>删除会话</h3>
            <p className="hint" style={{ margin: 0, fontWeight: 600, wordBreak: "break-all" }}>
              {(() => {
                const row = sessions.find(
                  (session, index) => String(session.id ?? `session-${index}`) === confirmDelete,
                );
                return row && typeof row.title === "string" && row.title ? row.title : confirmDelete;
              })()}
            </p>
            <p className="muted" style={{ margin: 0, fontSize: 12, wordBreak: "break-all" }}>
              ID：{confirmDelete}
            </p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              会话日志将从本机移除，此操作无法撤销。确定删除吗？
            </p>
            {deleteError ? <p className="banner error" style={{ borderRadius: 8 }}>{deleteError}</p> : null}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn"
                disabled={deleteBusy}
                onClick={() => {
                  setConfirmDelete(null);
                  setDeleteError("");
                }}
              >
                取消
              </button>
              <button type="button" className="btn danger" disabled={deleteBusy} onClick={() => void removeSession(confirmDelete)}>
                {deleteBusy ? "删除中…" : "删除"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {projectPickerOpen ? (
        <div
          className="settings-overlay"
          role="dialog"
          aria-label="切换项目"
          onClick={() => setProjectPickerOpen(false)}
        >
          <div className="confirm-modal project-picker" onClick={(event) => event.stopPropagation()}>
            <h3>切换项目</h3>
            {projects.length === 0 ? (
              <p className="hint">还没有项目。选择一个文件夹创建新项目。</p>
            ) : (
              <ul className="project-picker-list">
                {projects.map((project) => (
                  <li key={project.id}>
                    <button
                      type="button"
                      className={project.id === activeProjectId ? "picker-item active" : "picker-item"}
                      title={project.root}
                      onClick={() => {
                        setProjectPickerOpen(false);
                        void openProjectById(project.id);
                      }}
                    >
                      <span className="recent-title">{project.name}</span>
                      <span className="recent-meta">{projectRootName(project.root)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" onClick={() => setProjectPickerOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setProjectPickerOpen(false);
                  void createProjectFlow();
                }}
              >
                ＋ 选择文件夹新建
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {creatingProject ? (
        <ProjectCreateModal
          root={creatingProject.root}
          defaultName={creatingProject.defaultName}
          busy={creatingBusy}
          error={creatingError}
          onCancel={() => {
            setCreatingProject(null);
            setCreatingError("");
          }}
          onConfirm={(name) => void confirmCreateProject(name)}
        />
      ) : null}

      {editingSuggestion ? (
        <SkillEditorModal
          key={editingSuggestion.item.suggestionId}
          mode="accept-suggestion"
          suggestionId={editingSuggestion.item.suggestionId}
          initialValues={{
            name: editingSuggestion.item.proposal.name,
            description: editingSuggestion.item.proposal.description,
            whenToUse: editingSuggestion.item.proposal.whenToUse,
            content: editingSuggestion.item.proposal.body,
            disableModelInvocation: false,
          }}
          {...(editingSuggestion.focusName ? { initialFocusField: "name" as const } : {})}
          takenNames={[...suggestionTakenNames, ...RESERVED_SKILL_NAMES]}
          onClose={() => setEditingSuggestion(null)}
          onAccepted={async (result) => {
            const target = editingSuggestion.item;
            setEditingSuggestion(null);
            if (result.ok) {
              settledSuggestionIdsRef.current.add(target.suggestionId);
              setSkillSuggestions((prev) => ({
                ...prev,
                items: prev.items.filter((it) => it.suggestionId !== target.suggestionId),
              }));
              setSuggestionSuccess({
                suggestionId: target.suggestionId,
                sessionId: target.sourceSessionId ?? activeChat.sessionId ?? "",
                name: result.name || target.proposal.name,
              });
              void refreshSlashCatalog();
            }
            await refreshSkillSuggestions();
          }}
        />
      ) : null}

      {settingsOpen ? (
        <Settings
          onClose={() => { setSettingsOpen(false); void refreshModelLabel(); }}
          onModelsChange={hydrateModels}
          section={settingsSection}
          onSectionChange={setSettingsSection}
          theme={theme}
          onThemeChange={applyThemePref}
          username={username}
          onChangePassword={async (current, next) => {
            await rpcCall("auth.changePassword", { current, next });
          }}
          keepAwakeUnavailable={keepAwakeUnavailable}
          onAgentsConfigSaved={() => setAgentChangeSignal((prev) => prev + 1)}
          pluginMarket={pluginMarket}
          onOpenPluginMarket={openPluginMarketFromSettings}
          onSkillDiscoveryChange={() => { void refreshSkillSuggestions(); }}
          skillDiscoverySignal={skillDiscoverySignal}
        />
      ) : null}
    </div>
  );
}

function workspaceName(path: string): string {
  const normalized = path.replace(/[/\\]+$/, "");
  const name = normalized.split(/[/\\]/).pop();
  return name || path;
}

/** 右侧面板「项目」页签的文件树节点：目录用 details/summary 展开/折叠，文件仅展示（样式与左侧边栏树一致）。 */
function TreeNodeItem({ node }: { node: TreeNode }) {
  if (node.isDir) {
    const children = node.children ?? [];
    if (children.length === 0) {
      return (
        <li>
          <span className="tree-dir-empty" title={node.path}>{node.name}</span>
        </li>
      );
    }
    return (
      <li>
        <details>
          <summary title={node.path}>{node.name}</summary>
          <ul>
            {children.map((child) => (
              <TreeNodeItem key={child.path} node={child} />
            ))}
          </ul>
        </details>
      </li>
    );
  }
  return (
    <li>
      <span className="tree-file" title={node.path}>{node.name}</span>
    </li>
  );
}

/** 子任务默认名：「子任务 N」，N 取首个与已有名字不冲突的编号。 */
function nextSubtaskName(existing: TaskInfo[]): string {
  const names = new Set(existing.map((task) => task.name));
  let seq = existing.length + 1;
  while (names.has(`子任务 ${seq}`)) seq += 1;
  return `子任务 ${seq}`;
}

/** 列表标题：优先摘要标题，老 sidecar 无摘要时回退会话 ID。 */
function sessionTitleOf(session: SessionRow, fallback: string): string {
  if (typeof session.title === "string" && session.title.trim()) return session.title;
  return fallback;
}

/** 列表副行：最近活动时间 · 工作区目录 · 子代理标记。 */
function sessionMetaOf(session: SessionRow): string {
  const parts: string[] = [];
  const time = typeof session.lastTime === "number" ? session.lastTime : session.createdAt;
  if (typeof time === "number" && Number.isFinite(time)) parts.push(formatSessionTime(time));
  if (typeof session.cwd === "string" && session.cwd) parts.push(workspaceName(session.cwd));
  if (session.origin === "subagent") parts.push("子代理");
  return parts.join(" · ");
}

const COMPACTION_NOTE = "更早的工具输出已被压缩";

export function handleEvent(
  event: RpcEvent,
  allocId: () => number,
  setReady: (ready: boolean) => void,
  setItems: (updater: (prev: ChatItem[]) => ChatItem[], sessionId?: string, options?: { growth?: boolean }) => void,
  setTurnRunning: (running: boolean, sessionId?: string) => void,
  setSessionFailed: (failed: boolean, sessionId?: string) => void,
  refreshRecent: () => Promise<void>,
  sawReady: MutableRefObject<boolean>,
  endsTrackedTurn: boolean,
  userStopped: boolean,
  drivesTrackedTurn: boolean,
) {
  switch (event.event) {
    case "sidecar/status":
      setReady(event.ready);
      if (event.ready) {
        sawReady.current = true;
        void refreshRecent();
      }
      break;
    case "token":
      setItems((prev) => appendToken(prev, event.text, allocId, event.roundKey), event.sessionId);
      break;
    case "reasoning":
      setItems((prev) => applyReasoning(prev, event.text, event.final === true, allocId, event.roundKey), event.sessionId);
      break;
    case "tool/start":
      // 结果页工具的参数含完整正文：成功只由 Artifact 卡展示，不建普通工具卡。
      if (event.name === RESULT_PRESENT_TOOL) break;
      if (event.name === "todo_write" && event.todos) {
        const todos = event.todos;
        // 待办只属于当前回合的真实用户开启者：锚点不精确或轮次回退一律不写（面板与主流都不更新）。
        setItems((prev) => {
          const turnStart = currentTurnStart(prev);
          if (!shouldApplyTodoEvent(prev, turnStart, event, currentSnapshotRoundKey(prev, turnStart))) return prev;
          return upsertTodoItem(prev, todos, allocId, event.roundKey, event.clientMessageId);
        }, event.sessionId);
        break;
      }
      setItems(
        (prev) => insertTurnItem(prev, {
          id: allocId(),
          kind: "tool",
          card: {
            key: event.callId ?? `${event.name}-${prev.length}`,
            name: event.name,
            callId: event.callId,
            status: "start",
            ...(event.roundKey === undefined ? {} : { roundKey: event.roundKey }),
            ...(event.args === undefined ? {} : { args: event.args }),
            ...(event.command === undefined ? {} : { command: event.command }),
            ...(event.summaryFields === undefined ? {} : { summaryFields: event.summaryFields }),
          },
        }),
        event.sessionId,
      );
      break;
    case "tool/end":
      // 结果页工具没有工具卡可配对：失败只留一条不含参数的紧凑提示，成功静默。
      if (event.name === RESULT_PRESENT_TOOL) {
        if (event.isError === true) {
          setItems(
            (prev) => insertTurnItem(prev, { id: allocId(), kind: "note", text: RESULT_PRESENT_FAILURE_NOTE }),
            event.sessionId,
          );
        }
        break;
      }
      setItems((prev) => applyToolEnd(prev, event), event.sessionId);
      break;
    case "approval/asked": {
      const ask: ChatItem = {
        id: allocId(),
        kind: "ask",
        card: {
          approvalRequestId: event.approvalRequestId,
          toolName: event.toolName,
          callId: event.callId,
          reason: event.reason,
          summary: event.summary,
          autoContinue: event.autoContinue,
          actionable: event.actionable,
        },
      };
      setItems((prev) => (event.toolName === "plan-review" ? insertBeforeToolRow(prev, ask, event.callId) : insertTurnItem(prev, ask)), event.sessionId);
      break;
    }
    case "input/asked":
      setItems((prev) => appendOpenInputInTurn(prev, allocId(), event.question, event.sessionId), event.sessionId);
      break;
    case "compaction/done":
      // 固定提示走聊天 note，不进思考面板。
      setItems((prev) => insertTurnItem(prev, { id: allocId(), kind: "note", text: COMPACTION_NOTE }), event.sessionId);
      break;
    case "goal/round":
      // 官方驱动器开了新一轮：只恢复事件所属标签的执行态；后台会话的续轮
      // 只把说明写进它自己的标签，不能卡住其它标签。
      if (drivesTrackedTurn) setTurnRunning(true, event.sessionId);
      setItems((prev) => insertTurnItem(prev, { id: allocId(), kind: "note", text: goalRoundLabel(event.round) }), event.sessionId);
      break;
    case "session/end":
      if (endsTrackedTurn) setTurnRunning(false, event.sessionId);
      // 回合结束刷新会话列表（任务区/最近对话）。日志写回是 ~200ms 批处理，
      // 等一拍再拉，避免新会话因 messageCount 仍为 0 被空壳过滤漏掉。
      setTimeout(() => void refreshRecent(), 600);
      setItems((prev) => closeOpenInputs(prev), event.sessionId, { growth: false });
      if (event.cancelled || !event.ok || userStopped) {
        setItems((prev) => interruptTurnItems(prev), event.sessionId, { growth: false });
      }
      if (event.cancelled || userStopped) break;
      if (!event.ok) {
        setSessionFailed(true, event.sessionId);
        setItems(
          (prev) => insertTurnItem(prev, { id: allocId(), kind: "note", text: event.error ?? "会话失败（保留 diff，不回滚）" }),
          event.sessionId,
        );
      }
      break;
  }
}

/**
 * 活动回合的写入位置：第一条未启动用户消息之前，没有就追加到末尾。
 * 排队中（带 `queueItemId`）、本次已抛错（`sendRejected`）或宿主没启动（`notStarted`）
 * 的消息虽然排在后面，但还没开启回合，流式条目必须落在它们前面。
 * 标签还没有任何已启动回合时（首条消息刚插入、应答未回），这条消息就是回合的开头，
 * 写入位置是末尾——不能把流式正文插到问题前面。
 * 尾部的「未定位的历史结果」分组不算正常内容：新的回合条目始终写在组标题之前。
 */
function turnAppendIndex(items: readonly ChatItem[]): number {
  const turnStart = currentTurnStart(items);
  const groupStart = items.findIndex((item) => item.kind === "artifact-group");
  const normalEnd = groupStart < 0 ? items.length : groupStart;
  if (turnStart === 0 || turnStart >= normalEnd) return normalEnd;
  for (let index = turnStart; index < normalEnd; index += 1) {
    const item = items[index];
    if (item?.kind === "user" && isUnstartedUserItem(item)) return index;
  }
  return normalEnd;
}

/**
 * 这条用户消息真正成为活动回合：去掉等待项与插入时的未启动标记。
 * 直接应答 `started: true` 与排队项真正出队都走这里。
 */
export function startUserItem<T extends { queueItemId?: string; notStarted?: boolean }>(item: T): T {
  const {
    queueItemId: _queueItemId,
    notStarted: _notStarted,
    ...started
  } = item;
  return started as T;
}

/**
 * 撤回本次发送记下的标签模型选择，还原到发送前的值。
 *
 * 只动与本次送出 id 相同的那条记录：发送在飞期间用户换了选择就保留新的，
 * 别让一条没开始的发送覆盖用户的操作。发送前本来没有选择时删掉这条记录。
 *
 * @param picks 当前按标签记录的发送选择
 * @param tabId 本次发送所在的标签
 * @param sentId 本次实际送出的模型 id
 * @param previous 发送前本标签的选择（可能为空）
 * @returns 还原后的新对象；没有可还原的记录时原样返回入参
 */
export function restoreModelPick(
  picks: Readonly<Record<string, string>>,
  tabId: string,
  sentId: string | undefined,
  previous: string | undefined,
): Readonly<Record<string, string>> {
  if (sentId === undefined || sentId.length === 0 || picks[tabId] !== sentId) return picks;
  if (previous === undefined || previous.length === 0) {
    const next = { ...picks };
    delete next[tabId];
    return next;
  }
  // 发送前的选择就是这次送出的 id：记录本来就对，不制造无意义的状态更新。
  if (previous === sentId) return picks;
  return { ...picks, [tabId]: previous };
}

export interface QueuedModelOwner {
  tabId: string;
  userId: number;
  modelId?: string;
  previousModelPick?: string;
  /** 本次排队消息冻结的知识库挂载快照；排队项没有真正开始时按它恢复标签选择。 */
  kbIds?: readonly string[];
  /** 发送前标签上的本地选择；回滚时还原它（无本地记录时删除该键）。 */
  previousKbPick?: readonly string[];
}

/**
 * 排队项没有真正开始（出队失败或被取消）时回滚模型选择：
 * 1. 若同标签后续紧邻排队项的 `previousModelPick` 继承自本条的 `modelId`，把本条的发送前基准交接给它；
 * 2. 若同标签在本条之后仍有后续排队项携带模型，保留标签上的当前选择；
 * 3. 否则走 `restoreModelPick` 还原到本条发送前的选择。
 */
export function restoreQueuedModelPick(
  picks: Readonly<Record<string, string>>,
  owners: ReadonlyMap<string, QueuedModelOwner>,
  queueItemId: string,
): Readonly<Record<string, string>> {
  const owner = owners.get(queueItemId);
  if (!owner) return picks;
  let afterOwner = false;
  let checkedNext = false;
  let keepCurrentPick = false;
  for (const [id, candidate] of owners) {
    if (id === queueItemId) {
      afterOwner = true;
      continue;
    }
    if (!afterOwner || candidate.tabId !== owner.tabId) continue;
    if (!checkedNext) {
      checkedNext = true;
      if (owner.modelId !== undefined && candidate.previousModelPick === owner.modelId) {
        if (owner.previousModelPick) {
          candidate.previousModelPick = owner.previousModelPick;
        } else {
          delete candidate.previousModelPick;
        }
      }
    }
    if (candidate.modelId !== undefined) {
      keepCurrentPick = true;
    }
  }
  if (keepCurrentPick) return picks;
  return restoreModelPick(picks, owner.tabId, owner.modelId, owner.previousModelPick);
}

/** 本回合内的条目（工具行、审批卡、脚注）写在本回合的写入位置；没有排队消息时追加到末尾。 */
export function insertTurnItem(items: ChatItem[], item: ChatItem): ChatItem[] {
  const at = turnAppendIndex(items);
  return [...items.slice(0, at), item, ...items.slice(at)];
}

/** 两个挂载列表逐项同值；顺序不同的同一组库也算相等（host 保留调用顺序，这里按集合比较）。 */
export function sameKbIds(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  if (left.length !== right.length) return false;
  const seen = new Set(left);
  return right.every((id) => seen.has(id));
}

/** 写会话默认表前与实时目录求交：已删除的库留在选择里会让 `session.knowledge.set` 整体失败。 */
export function pruneKbIdsToLive(
  kbIds: readonly string[],
  bases: readonly { id: string }[],
): readonly string[] {
  const live = new Set(bases.map((base) => base.id));
  return kbIds.filter((id) => live.has(id));
}

/** 写一个标签的本地挂载选择；空列表是显式「取消全部挂载」，与「没有本地记录」不同。 */
export function kbPickWithSelection(
  picks: Readonly<Record<string, readonly string[]>>,
  tabId: string,
  kbIds: readonly string[],
): Readonly<Record<string, readonly string[]>> {
  const current = picks[tabId];
  if (current !== undefined && sameKbIds(current, kbIds)) return picks;
  return { ...picks, [tabId]: [...kbIds] };
}

/** 改选后的落点：`local` 只留在标签选择里，`session` 立刻写会话默认表。 */
export type KnowledgeMountAction =
  | { kind: "local" }
  | { kind: "session"; sessionId: string; nextTurnNotice: boolean };

/**
 * 改选知识库后的落点（规格 §9.1）。
 *
 * 空欢迎标签、空子任务与发送前懒铸造的会话都已经有 `sessionId`（`bindDefaultTabSessions` /
 * `selectSubtask` / `send` 的懒铸造），所以「有 sessionId」不能当成已经开始的会话：
 * 只有 `chatTabHasConversation` 为真的标签才立刻写会话默认表，否则选择留在 `kbPickByTab`
 * 随首条 `session.send` 的 `kbIds` 送出。
 *
 * @param tab 目标标签；不存在时只保留本地选择
 * @param turnRunning 该标签的回合是否进行中：进行中改选只对下一条消息生效
 * @returns `local`（不调 RPC）或带会话 id 的写入动作
 */
export function knowledgeMountAction(
  tab: { items: readonly { kind: string }[]; sessionId?: string } | undefined,
  turnRunning: boolean,
): KnowledgeMountAction {
  if (tab === undefined || typeof tab.sessionId !== "string" || !chatTabHasConversation(tab)) {
    return { kind: "local" };
  }
  return { kind: "session", sessionId: tab.sessionId, nextTurnNotice: turnRunning };
}

/**
 * 标签当前显示/挂载的知识库：本地选择优先；否则回落到会话默认表（历史重开回填）。
 * @param picks 标签级选择
 * @param mounts 会话默认挂载表
 * @param tab 目标标签
 * @returns 用于芯片计数与开关状态的库 id 列表
 */
export function resolveTabKbIds(
  picks: Readonly<Record<string, readonly string[]>>,
  mounts: Readonly<Record<string, readonly string[]>>,
  tab: { id: string; sessionId?: string },
): readonly string[] {
  const local = picks[tab.id];
  if (local !== undefined) return local;
  if (typeof tab.sessionId === "string") return mounts[tab.sessionId] ?? [];
  return [];
}

/**
 * 本次 `session.send` 要冻结的挂载快照。
 *
 * 只有本地选择已知或会话默认表已读到时才显式携带；两者都未知（刚打开历史、`session.knowledge.get`
 * 尚未返回）时返回 `undefined`，让宿主读取自己的默认表——绝不能把「未知」当成显式清空。
 */
export function kbIdsForSend(
  picks: Readonly<Record<string, readonly string[]>>,
  mounts: Readonly<Record<string, readonly string[]>>,
  tab: { id: string; sessionId?: string },
): readonly string[] | undefined {
  const local = picks[tab.id];
  if (local !== undefined) return local;
  if (typeof tab.sessionId === "string") return mounts[tab.sessionId];
  return undefined;
}

/**
 * 排队项没有真正开始（用户取消或 `queue-fail`）：这条消息冻结的挂载快照不会落进会话默认表，
 * 标签上的选择回到「发送前既成记录」（没有本地记录就删除键，芯片回落会话默认表）。
 *
 * 与 `restoreQueuedModelPick` 同款守卫：同标签后续仍有携带快照的排队项时保持当前选择
 * （后一条会覆盖默认表）；用户在等待期间改过选择（不再等于本条发送的快照）也保留新选择。
 */
export function restoreQueuedKbPick(
  picks: Readonly<Record<string, readonly string[]>>,
  owners: ReadonlyMap<string, QueuedModelOwner>,
  queueItemId: string,
): Readonly<Record<string, readonly string[]>> {
  const owner = owners.get(queueItemId);
  if (!owner || owner.kbIds === undefined) return picks;
  let afterOwner = false;
  for (const [id, candidate] of owners) {
    if (id === queueItemId) {
      afterOwner = true;
      continue;
    }
    if (!afterOwner || candidate.tabId !== owner.tabId) continue;
    if (candidate.kbIds !== undefined) return picks;
  }
  const current = picks[owner.tabId];
  if (current !== undefined && !sameKbIds(current, owner.kbIds)) return picks;
  if (owner.previousKbPick === undefined) {
    if (!(owner.tabId in picks)) return picks;
    const next = { ...picks };
    delete next[owner.tabId];
    return next;
  }
  return kbPickWithSelection(picks, owner.tabId, owner.previousKbPick);
}

/** 助手气泡只有在存在可见正文时才占渲染位置；纯思考被剥掉后不挂引用条。 */
export function hasVisibleAssistantText(text: string): boolean {
  return resolveThinking({ reasoning: "", assistantText: text }).visible.trim().length > 0;
}

type CitationTurnItem = {
  id: number;
  kind: string;
  text?: string;
  clientMessageId?: string;
  queueItemId?: string;
  sendRejected?: boolean;
  notStarted?: boolean;
};

/**
 * 引用条挂点：把引用按 `clientMessageId` 归属到用户回合，锚在该回合**最后一条可见助手条目**上。
 *
 * 助手气泡没有 `clientMessageId`，归属键只有用户条目的锚点；未开始的用户消息（排队中、
 * 未启动、发送被拒）不切分回合，没有锚点的历史消息也不挂引用条。
 *
 * @param items 对话内容条目（`contentItems` 的投影，附件已映射成助手条目）
 * @param citations 该会话的引用列表（调用方已按回合去重）
 * @returns 助手条目 id → 该回合引用；没有引用的回合不出现
 */
export function citationBarAnchors(
  items: readonly CitationTurnItem[],
  citations: readonly KnowledgeCitationWire[],
): ReadonlyMap<number, readonly KnowledgeCitationWire[]> {
  if (citations.length === 0) return new Map();
  const byTurn = new Map<string, KnowledgeCitationWire[]>();
  for (const citation of citations) {
    const list = byTurn.get(citation.clientMessageId);
    if (list === undefined) byTurn.set(citation.clientMessageId, [citation]);
    else list.push(citation);
  }
  const anchorByTurn = new Map<string, number>();
  let turnKey: string | undefined;
  for (const item of items) {
    if (item.kind === "user") {
      if (isUnstartedUserItem(item)) continue;
      turnKey = item.clientMessageId;
      continue;
    }
    if (turnKey === undefined || item.kind !== "assistant") continue;
    if (!hasVisibleAssistantText(item.text ?? "")) continue;
    anchorByTurn.set(turnKey, item.id);
  }
  const anchors = new Map<number, readonly KnowledgeCitationWire[]>();
  for (const [key, anchor] of anchorByTurn) {
    const list = byTurn.get(key);
    if (list !== undefined && list.length > 0) anchors.set(anchor, list);
  }
  return anchors;
}

/**
 * 引用芯片文案：库名 + 库内相对路径（Wiki 用 wiki 路径）区分同名文件；切片再带序号。
 * @param citation 一条结构化引用
 * @returns 单行芯片文案
 */
export function citationChipLabel(citation: KnowledgeCitationWire): string {
  return citation.kind === "wiki"
    ? `${citation.kbName} · ${citation.wikiPath}`
    : `${citation.kbName} · ${citation.relPath} · 第 ${citation.ordinal + 1} 片`;
}

/** 右侧「预览」的互斥目标：三者只保留一个，打开任何一个都清掉另外两个。 */
export type TabPreviewTarget =
  | { kind: "artifact"; artifactId: string }
  | { kind: "attachment"; file: ResultAttachmentFile }
  | { kind: "knowledge"; citation: KnowledgeCitationWire };

/**
 * 打开右侧预览：Artifact、结果附件与知识引用三者互斥（规格 §9.4）。
 * @param tab 目标标签
 * @param target 要显示的目标
 * @returns 只保留该目标的标签副本
 */
export function withTabPreview<
  T extends {
    previewFile?: ResultAttachmentFile;
    previewArtifactId?: string;
    previewKnowledge?: KnowledgeCitationWire;
  },
>(tab: T, target: TabPreviewTarget): T {
  const cleared = { ...tab, previewFile: undefined, previewArtifactId: undefined, previewKnowledge: undefined };
  if (target.kind === "artifact") return { ...cleared, previewArtifactId: target.artifactId };
  if (target.kind === "attachment") return { ...cleared, previewFile: target.file };
  return { ...cleared, previewKnowledge: target.citation };
}

/**
 * 技能成功卡按 `draftId` 去重：commit 重放可重发 `skill/success` 补偿丢失事件，
 * 同一 draftId 再到达时返回原数组（同一引用，React 可跳过更新），绝不插第二张卡。
 */
export function upsertSkillSuccess(
  items: ChatItem[],
  event: { draftId: string; name: string; text: string },
  allocId: () => number,
): ChatItem[] {
  if (items.some((item) => item.kind === "skill-success" && item.draftId === event.draftId)) return items;
  // 运行期入参是完整事件对象;只取声明过的字段,不把 event/sessionId 写进 ChatItem。
  return [...items, { id: allocId(), kind: "skill-success", draftId: event.draftId, name: event.name, text: event.text }];
}

/**
 * 新确认卡或成功卡到达即消费同标签的旧确认卡:历史旧卡再点「确认创建」会发
 * stray 同意句,且在已有更新草稿时实际确认的是最新活动草稿。无可标记时返回原数组。
 */
export function consumeSkillConfirmCards<T extends { kind: string; consumed?: boolean }>(items: T[]): T[] {
  if (!items.some((item) => item.kind === "skill-confirm" && item.consumed !== true)) return items;
  return items.map((item) =>
    item.kind === "skill-confirm" && item.consumed !== true ? { ...item, consumed: true } : item,
  );
}

/**
 * `request_input` 的卡片：先关掉没人回答的旧卡，再放进本回合的写入位置。
 * `appendOpenInput` 只会追加到末尾，这里把新卡挪回活动回合内，排队消息之后不再落卡片。
 */
export function appendOpenInputInTurn(items: ChatItem[], id: number, question: string, sessionId: string): ChatItem[] {
  const withCard = appendOpenInput(items, id, question, sessionId);
  const card = withCard[withCard.length - 1];
  if (!card) return withCard;
  return insertTurnItem(withCard.slice(0, -1), card);
}

/**
 * 本回合核对与结算归属的用户消息：以该标签记录的活动消息为准；
 * 还没记录（历史标签、自动化运行标签）时回落到最后一条已启动的用户消息。
 * 应答回来之前刚插入的那条（带 `notStarted`）不会被选中。
 */
export function turnUserIdFor(
  turn: Pick<TabTurn, "activeUserId">,
  items: Parameters<typeof latestUserItemId>[0],
): number | undefined {
  return turn.activeUserId ?? latestUserItemId(items);
}

/**
 * 排队项出队时该标签的新状态：归属消息还在才开始执行并置 `running`；
 * 归属消息已被取消或删除时只收掉这条等待项，不碰该标签的回合态
 * （同一标签上可能有另一个真正执行中的回合，不能替它结束）。
 *
 * @param state 该标签当前的回合状态
 * @param queueItemId 出队的排队项
 * @param hasOwner 该排队项是否仍挂着一条未启动的用户消息
 * @returns 更新后的状态
 */
export function queuedTurnRunState(state: TabRunState, queueItemId: string, hasOwner: boolean): TabRunState {
  return hasOwner
    ? noteWaitingStarted(state, queueItemId)
    : noteWaitingCancelled(state, queueItemId);
}

/**
 * 按本次发送的持久回合锚在在途发送中查找。
 *
 * 全新标签的首发在应答回来前还没有 `sessionId`, 早到的 `todo_write` 只能靠
 * 发送方生成的 UUID 锚归属; 锚由 `crypto.randomUUID()` 生成, 不会重复。
 *
 * @param pending 在途发送集合 (`pendingSendsRef.current.values()`)
 * @param clientMessageId 早到事件携带的回合锚; 缺失或没有匹配时返回 undefined
 * @returns 锚一致的发送记录
 */
export function findPendingSendByClientMessageId<P extends { clientMessageId: string }>(
  pending: Iterable<P>,
  clientMessageId: string | undefined,
): P | undefined {
  if (typeof clientMessageId !== "string" || clientMessageId.length === 0) return undefined;
  for (const candidate of pending) {
    if (candidate.clientMessageId === clientMessageId) return candidate;
  }
  return undefined;
}

/** 本回合只保留最新一份待办列表（todo_write 每次发送完整替换列表），并带上它的回合归属。 */
export function upsertTodoItem(
  items: ChatItem[],
  todos: TodoEntry[],
  allocId: () => number,
  roundKey?: number,
  clientMessageId?: string,
): ChatItem[] {
  const turnStart = currentTurnStart(items);
  const attribution = {
    ...(roundKey === undefined ? {} : { roundKey }),
    ...(clientMessageId === undefined ? {} : { clientMessageId }),
  };
  let at = -1;
  for (let index = items.length - 1; index >= turnStart; index -= 1) {
    if (items[index]?.kind === "todo") {
      at = index;
      break;
    }
  }
  if (at >= 0) return items.map((item, index) => (index === at ? { ...item, todos, ...attribution } : item));
  const insertAt = turnAppendIndex(items);
  return [...items.slice(0, insertAt), { id: allocId(), kind: "todo", todos, ...attribution }, ...items.slice(insertAt)];
}

/** 自动化运行标签首条用户条目的模板:数值 `id` 由调用方 `allocId()` 补齐(与历史回放同口径)。 */
export type AutomationRunUserEntry = { kind: "user"; text: string; clientMessageId: string };

/**
 * 自动化运行标签的锚定用户条目(纯 helper,先例 `upsertTodoItem`)。
 *
 * `automation/run-task` 建立的运行标签必须有一条 `clientMessageId === runId` 的用户条目:
 * 它同时是子代理运行卡与进度面板的精确锚点,历史回放从会话日志透传的也是同一个 runId。
 * 该 run 的条目已存在时返回 `undefined`,调用方不得追加第二条。
 */
export function automationRunUserItem(
  runId: string,
  taskName: string,
  items: readonly { kind: string; clientMessageId?: string }[],
): AutomationRunUserEntry | undefined {
  if (items.some((item) => item.kind === "user" && item.clientMessageId === runId)) return undefined;
  return { kind: "user", text: `自动化任务「${taskName}」开始运行`, clientMessageId: runId };
}

/** 计划卡画在本回合 `exit_plan_mode` 那一行工具之前；找不到那一行就落在排队消息之前。 */
export function insertBeforeToolRow(items: ChatItem[], card: ChatItem, callId: string | undefined): ChatItem[] {
  const turnStart = currentTurnStart(items);
  const at = items.findIndex(
    (item, index) =>
      index >= turnStart &&
      item.kind === "tool" &&
      (callId ? item.card.callId === callId : item.card.name === "exit_plan_mode"),
  );
  if (at >= 0) return [...items.slice(0, at), card, ...items.slice(at)];
  const insertAt = turnAppendIndex(items);
  return [...items.slice(0, insertAt), card, ...items.slice(insertAt)];
}

/** 流式正文接在活动回合末尾；排队消息把末尾顶开时仍写回它自己那个回合。 */
export function appendToken(items: ChatItem[], text: string, allocId: () => number, roundKey?: number): ChatItem[] {
  const insertAt = turnAppendIndex(items);
  const last = insertAt > 0 ? items[insertAt - 1] : undefined;
  if (last?.kind === "assistant" && last.roundKey === roundKey) {
    return [...items.slice(0, insertAt - 1), { ...last, text: last.text + text }, ...items.slice(insertAt)];
  }
  return [...items.slice(0, insertAt), { id: allocId(), kind: "assistant", text, ...(roundKey === undefined ? {} : { roundKey }) }, ...items.slice(insertAt)];
}

type ContentChatItem = Exclude<
  ChatItem,
  | { kind: "attachment" }
  | { kind: "agent-confirm" }
  | { kind: "skill-confirm" }
  | { kind: "skill-success" }
  | { kind: "subagent-run" }
  | { kind: "expert-team-run" }
>;

/** 删除记录里的一个键;原本不存在时返回入参,React 状态可跳过更新。 */
function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

/**
 * 回合核对用的对话内容视图：结果附件是折叠后的 JSON 渲染项，
 * 在内容视图里等价于一整段助手正文（同 id、同位置，正文取 sourceText）。
 * 创建确认卡与技能确认/成功卡映射成空 note——它们不参与文件/命令核对；
 * 用占位而不是删除，是为了让其余条目的相对顺序与 `thinkingBefore` 的 items 下标保持稳定。
 * 子代理运行卡没有内容和回合语义，直接从内容视图里剔除。
 *
 * 思考收尾由 resolveThinkingContext 扫原始 items 判定（规格 §4.3）；内容视图仍供回合核对与 step 看板投影使用。
 * 回合核对只读 user / tool / plan-review，不读 assistant，因此不受影响。
 */
function contentItems(items: readonly ChatItem[]): ContentChatItem[] {
  const visible: ContentChatItem[] = [];
  for (const item of items) {
    if (item.kind === "subagent-run" || item.kind === "expert-team-run") continue;
    visible.push(contentItem(item));
  }
  return visible;
}

function contentItem(item: Exclude<ChatItem, { kind: "subagent-run" | "expert-team-run" }>): ContentChatItem {
  if (item.kind === "agent-confirm" || item.kind === "skill-confirm" || item.kind === "skill-success") {
    return { id: item.id, kind: "note", text: "" };
  }
  return item.kind === "attachment" ? attachmentAsAssistant(item) : item;
}

/** 同一轮次只保留一块思考：非 final 追加当前步骤，final 只替换当前步骤；换轮次新建一块并插到同轮正文前。 */
export function applyReasoning(items: ChatItem[], text: string, final: boolean, allocId: () => number, roundKey?: number): ChatItem[] {
  const turnStart = currentTurnStart(items);
  const existing = items.findIndex((item, index) =>
    index >= turnStart && item.kind === "thinking" && item.roundKey === roundKey,
  );
  if (existing >= 0) {
    const current = items[existing];
    if (current?.kind !== "thinking") return items;
    const steps = nextThinkingSteps(current.steps ?? { settled: current.thought, draft: "" }, text, final);
    const next = items.slice();
    next[existing] = { ...current, thought: thinkingStepsText(steps), steps };
    return next;
  }
  const steps = nextThinkingSteps({ settled: "", draft: "" }, text, final);
  const created: ChatItem = {
    id: allocId(), kind: "thinking", thought: thinkingStepsText(steps), interrupted: false, steps,
    ...(roundKey === undefined ? {} : { roundKey }),
  };
  const assistantAt = items.findIndex((item, index) =>
    index >= turnStart
    && item.kind === "assistant"
    && (roundKey === undefined || item.roundKey === roundKey),
  );
  const insertAt = assistantAt >= 0 ? assistantAt : turnAppendIndex(items);
  return [...items.slice(0, insertAt), created, ...items.slice(insertAt)];
}

/** 运行卡渲染所需的 reducer 投影与 App 侧 UI 状态；UI 状态不写进 reducer run 对象。 */
type SubagentChatView = {
  runs: ReadonlyMap<string, SubagentRunView>;
  now: number;
  frozenAt?: number;
  expandedByRunId: Readonly<Record<string, boolean>>;
  confirmingTarget: SubagentConfirmTarget | null;
  cancelBusyByRunId: Readonly<Record<string, boolean>>;
  cancelErrorByRunId: Readonly<Record<string, string>>;
  onToggleExpanded(runId: string): void;
  onRequestCancel(runId: string): void;
  onConfirmCancel(runId: string): void;
  onDismissCancel(runId: string): void;
};

/**
 * 聚合卡渲染所需的团队投影与 App 侧 UI 状态。取消忙态/错误按「表面 + runId」
 * 分开,主流与右栏互不覆盖;确认目标由 App 唯一持有。
 */
type ExpertTeamChatView = {
  runs: ReadonlyMap<string, ExpertTeamRun>;
  connection: ExpertTeamRunsState["connection"];
  frozenAt?: number;
  memberRuns: readonly SubagentRunView[];
  now: number;
  expandedResultIds: Readonly<Record<string, boolean>>;
  confirming: ExpertTeamCancelTarget | null;
  cancelBusyByKey: Readonly<Record<string, boolean>>;
  cancelErrorByKey: Readonly<Record<string, string>>;
  onToggleResult(resultId: string): void;
  onRequestCancelTeam(input: ExpertTeamCancelRequest): void;
  onRequestCancelMember(input: ExpertTeamMemberCancelRequest): void;
  onConfirmCancel(target: ExpertTeamCancelTarget): void;
  onDismissCancel(): void;
  onPreviewArtifact(artifactId: string): void;
};

function ChatRow({
  item,
  blocked,
  hostUnavailable,
  subagent,
  expertTeam,
  onAnswer,
  onInput,
  onThinkingToggle,
  onOpenAttachment,
  onCancelWaiting,
  onSkillConsent,
  onSkillRevise,
  onSkillCancel,
  onSkillGoToMine,
  onOpenArtifact,
  onRetryArtifact,
  reasoning = "",
  live = false,
  suppressInlineThinking = false,
}: {
  item: Exclude<ChatItem, { kind: "tool" }>;
  blocked: boolean;
  hostUnavailable: boolean;
  subagent: SubagentChatView;
  expertTeam: ExpertTeamChatView;
  onAnswer: (card: AskCard, decision: "approve" | "reject") => void;
  onInput: (itemId: number, card: InputCard, reply: { answer: string } | { cancel: true }) => void;
  onThinkingToggle?: (itemId: number, userToggled: "expand" | "collapse") => void;
  onOpenAttachment?: (file: ResultAttachmentFile) => void;
  /** 结果卡：打开右侧预览并读取该 Artifact。 */
  onOpenArtifact?: (artifactId: string) => void;
  /** 结果页占位卡：重试读取摘要；仍失败收敛为无正文错误卡。 */
  onRetryArtifact?: (artifactId?: string) => void;
  /** 等待中的用户消息：取消这一条排队项。 */
  onCancelWaiting?: (queueItemId: string) => void;
  /** 技能确认卡：同意句、继续修改（聚焦输入框）与取消。 */
  onSkillConsent?: () => void;
  onSkillRevise?: () => void;
  onSkillCancel?: () => void;
  /** 技能成功卡：只有点击才切到“我的技能”。 */
  onSkillGoToMine?: () => void;
  reasoning?: string;
  live?: boolean;
  suppressInlineThinking?: boolean;
}) {
  if (item.kind === "expert-team-run") {
    // 卡片只读团队 reducer 投影;运行已离开投影时容忍空卡,同 teamRunId 重现也不会重复插入。
    const run = expertTeam.runs.get(item.teamRunId);
    if (!run) return null;
    return (
      <ExpertTeamRunCard
        run={run}
        now={expertTeam.now}
        connection={expertTeam.connection}
        {...(expertTeam.frozenAt === undefined ? {} : { frozenAt: expertTeam.frozenAt })}
        surface="chat"
        memberRuns={expertTeam.memberRuns}
        expandedResultIds={expertTeam.expandedResultIds}
        confirming={expertTeam.confirming}
        cancelBusyByKey={expertTeam.cancelBusyByKey}
        cancelErrorByKey={expertTeam.cancelErrorByKey}
        onToggleResult={expertTeam.onToggleResult}
        onRequestCancelTeam={expertTeam.onRequestCancelTeam}
        onRequestCancelMember={expertTeam.onRequestCancelMember}
        onConfirmCancel={expertTeam.onConfirmCancel}
        onDismissCancel={expertTeam.onDismissCancel}
        onPreviewArtifact={expertTeam.onPreviewArtifact}
      />
    );
  }
  if (item.kind === "subagent-run") {
    // 卡片只读 reducer 投影；run 已被移除时渲染为空，不保留过期卡片。
    const run = subagent.runs.get(item.runId);
    if (!run) return null;
    const sameParentRuns = [...subagent.runs.values()].filter(
      (other) => other.parentSessionId === run.parentSessionId,
    );
    return (
      <SubagentRunCard
        run={run}
        now={subagent.now}
        frozenAt={subagent.frozenAt}
        duplicateLabel={subagentNeedsStartTime(run, sameParentRuns)}
        expanded={subagent.expandedByRunId[run.runId] === true}
        confirming={subagent.confirmingTarget?.runId === run.runId && subagent.confirmingTarget.surface === "main"}
        cancelBusy={subagent.cancelBusyByRunId[run.runId] === true || run.phase === "stopping"}
        cancelError={subagent.cancelErrorByRunId[run.runId]}
        onToggleExpanded={subagent.onToggleExpanded}
        onRequestCancel={subagent.onRequestCancel}
        onConfirmCancel={subagent.onConfirmCancel}
        onDismissCancel={subagent.onDismissCancel}
      />
    );
  }
  if (item.kind === "user") {
    if (item.queueItemId !== undefined) {
      const queueItemId = item.queueItemId;
      return (
        <div className="bubble user">
          {item.text}
          <div className="note">
            等待当前任务
            <button type="button" className="chip" disabled={blocked} onClick={() => onCancelWaiting?.(queueItemId)}>
              取消
            </button>
          </div>
        </div>
      );
    }
    return <div className="bubble user">{item.text}</div>;
  }
  if (item.kind === "thinking") {
    if (!shouldRenderThinking(item.thought)) return null;
    return (
      <ThinkingPanel
        thought={item.thought}
        live={live}
        interrupted={item.interrupted}
        historical={item.historical === true}
        userToggled={item.userToggled ?? null}
        onToggle={onThinkingToggle ? (next) => onThinkingToggle(item.id, next) : undefined}
      />
    );
  }
  if (item.kind === "assistant") {
    const resolved = resolveThinking({ reasoning, assistantText: item.text });
    const visible = resolved.visible;
    const answerReady = visible.trim().length > 0;
    const panelThought = reasoning.trim().length > 0 ? "" : resolved.thought;
    if ((!shouldRenderThinking(panelThought) || suppressInlineThinking) && !answerReady) return null;
    return (
      <>
        {shouldRenderThinking(panelThought) && !suppressInlineThinking ? (
          <ThinkingPanel
            thought={panelThought}
            live={live}
            interrupted={item.interrupted === true}
            historical={item.historical === true}
            userToggled={item.userToggled ?? null}
            onToggle={onThinkingToggle ? (next) => onThinkingToggle(item.id, next) : undefined}
          />
        ) : null}
        {answerReady ? <div className="bubble assistant">{visible}</div> : null}
      </>
    );
  }
  if (item.kind === "note") return <div className="note">{item.text}</div>;
  if (item.kind === "agent-confirm") return <AgentConfirmCard card={item.card} />;
  if (item.kind === "skill-confirm") {
    return (
      <SkillConfirmCardView
        card={item.card}
        disabled={item.consumed === true}
        unavailable={hostUnavailable}
        onConsent={() => onSkillConsent?.()}
        onRevise={() => onSkillRevise?.()}
        onCancel={() => onSkillCancel?.()}
      />
    );
  }
  if (item.kind === "skill-success") {
    return <SkillSuccessCard name={item.name} draftId={item.draftId} onGoToMine={() => onSkillGoToMine?.()} />;
  }
  if (item.kind === "todo") {
    return (
      <div className="card todo-card">
        <span className="ttl">待办</span>
        {item.todos.map((todo, index) => (
          <div key={`${index}-${todo.content}`} className={todo.status === "completed" ? "muted" : undefined}>
            <span className="badge">{todoLabel(todo.status)}</span> {todo.content}
          </div>
        ))}
      </div>
    );
  }
  if (item.kind === "attachment") {
    return (
      <div className="attachment-row">
        {RESULT_ATTACHMENT_FILES.map((file) => (
          <button key={file} type="button" className="attachment-file" onClick={() => onOpenAttachment?.(file)}>
            {file}
          </button>
        ))}
      </div>
    );
  }
  if (item.kind === "artifact" || item.kind === "artifact-error" || item.kind === "artifact-loading") {
    return <ResultArtifactCard item={item} onOpen={onOpenArtifact} onRetry={onRetryArtifact} />;
  }
  if (item.kind === "artifact-group") return <div className="note">{item.text}</div>;
  if (item.kind === "input") return <InputCardView itemId={item.id} card={item.card} blocked={blocked} onInput={onInput} />;
  if (item.card.toolName === "plan-review") return <PlanCard card={item.card} blocked={blocked} onAnswer={onAnswer} />;
  return (
    <div className="card ask-card">
      <span className="ttl">✋ 批准请求 · {item.card.toolName}</span>
      {item.card.summary ? <pre>{item.card.summary}</pre> : null}
      {item.card.actionable === false ? (
        // 说明卡没有审批登记：只讲一遍原因，不显示原始请求 id，也不渲染按钮。
        <p style={{ margin: 0 }}>{item.card.reason ?? "没有人接到这个请求，无法在这里回答"}</p>
      ) : (
        <>
          {item.card.reason ? <p style={{ margin: 0 }}>{item.card.reason}</p> : null}
          <p className="muted" style={{ margin: 0 }}>
            {item.card.approvalRequestId}
          </p>
          {item.card.answered ? (
            <p style={{ margin: 0 }}>{item.card.answered === "approve" ? "已批准" : "已拒绝"}</p>
          ) : (
            <div className="row">
              <button type="button" className="btn approve" disabled={blocked} onClick={() => onAnswer(item.card, "approve")}>
                批准
              </button>
              <button type="button" className="btn reject" disabled={blocked} onClick={() => onAnswer(item.card, "reject")}>
                拒绝
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** 「按这个计划执行」「继续改计划」走同一张审批卡的批准 / 拒绝，宿主把它们答成官方 plan-review 的同意与继续计划。 */
function PlanCard({
  card,
  blocked,
  onAnswer,
}: {
  card: AskCard;
  blocked: boolean;
  onAnswer: (card: AskCard, decision: "approve" | "reject") => void;
}) {
  return (
    <div className="card ask-card">
      <span className="ttl">计划</span>
      {card.summary ? <pre>{card.summary}</pre> : null}
      <p style={{ margin: 0 }}>{PLAN_CARD_NOTE}</p>
      {card.autoContinue ? (
        <p style={{ margin: 0 }}>{AUTO_CONTINUE_LABEL}</p>
      ) : card.actionable === false ? (
        <p style={{ margin: 0 }}>{card.reason ?? "没有人接到这个请求，无法在这里回答"}</p>
      ) : card.answered ? (
        <p style={{ margin: 0 }}>{card.answered === "approve" ? "已按这个计划执行" : "继续改计划"}</p>
      ) : (
        <div className="row">
          <button type="button" className="btn approve" disabled={blocked} onClick={() => onAnswer(card, "approve")}>
            按这个计划执行
          </button>
          <button type="button" className="btn reject" disabled={blocked} onClick={() => onAnswer(card, "reject")}>
            继续改计划
          </button>
        </div>
      )}
    </div>
  );
}

/** 模型用 `request_input` 提的问题：在底部会话框作答，取消后这一回合停止。 */
export function InputCardView({
  itemId,
  card,
  blocked,
  onInput,
}: {
  itemId: number;
  card: InputCard;
  blocked: boolean;
  onInput: (itemId: number, card: InputCard, reply: { answer: string } | { cancel: true }) => void;
}) {
  const status = inputCardStatus(card);
  return (
    <div className="card ask-card">
      <span className="ttl">需要你回答</span>
      <p style={{ margin: 0 }}>{card.question}</p>
      {status ? (
        <p style={{ margin: 0 }}>{status}</p>
      ) : (
        <div className="row">
          <button type="button" className="btn reject" disabled={blocked} onClick={() => onInput(itemId, card, { cancel: true })}>
            取消
          </button>
        </div>
      )}
    </div>
  );
}

/** 历史记录映射为对话流条目（纯函数，供 `historyToChatItems` 与行为测试共用）。 */
export function mapHistoryRecordsToChatItems(records: readonly SessionDetailRecord[], allocId: () => number): ChatItem[] {
  return historyItemsFromRecords(records).map((item): ChatItem => {
    if (item.kind === "tool") {
      const callId = item.callId;
      return {
        id: allocId(),
        kind: "tool",
        card: {
          key: callId ?? `tool-${allocId()}`,
          name: item.name,
          ...(item.roundKey === undefined ? {} : { roundKey: item.roundKey }),
          ...(callId ? { callId } : {}),
          status: "end",
          ...(item.args === undefined ? {} : { args: item.args }),
          ...(item.command === undefined ? {} : { command: item.command }),
          ...(item.summaryFields === undefined ? {} : { summaryFields: item.summaryFields }),
          ...(item.output === undefined ? {} : { output: item.output }),
          hasResult: item.hasResult,
          ...(item.resultMissing === true ? { resultMissing: true } : {}),
          ...(item.interrupted === true ? { interrupted: true } : {}),
          ...(item.truncated === true ? { truncated: true } : {}),
          ...(item.isError === true ? { isError: true } : {}),
        },
      };
    }
    if (item.kind === "user") {
      return {
        id: allocId(),
        kind: "user",
        text: item.text,
        ...(item.clientMessageId === undefined ? {} : { clientMessageId: item.clientMessageId }),
      };
    }
    // 历史待办与实时投影同一形状：显式分支，不落入 note 兜底。
    if (item.kind === "todo") {
      return {
        id: allocId(),
        kind: "todo",
        todos: item.todos,
        ...(item.roundKey === undefined ? {} : { roundKey: item.roundKey }),
        ...(item.clientMessageId === undefined ? {} : { clientMessageId: item.clientMessageId }),
      };
    }
    if (item.kind === "thinking") {
      return { id: allocId(), kind: "thinking", thought: item.text, interrupted: false, historical: true, ...(item.roundKey === undefined ? {} : { roundKey: item.roundKey }) };
    }
    if (item.kind === "assistant") return { id: allocId(), kind: "assistant", text: item.text, historical: true, ...(item.roundKey === undefined ? {} : { roundKey: item.roundKey }) };
    return { id: allocId(), kind: "note", text: item.text };
  });
}

export function thinkingBefore(items: readonly ChatItem[], index: number): Extract<ChatItem, { kind: "thinking" }> | undefined {
  const target = items[index];
  const roundKey = target?.kind === "assistant" ? target.roundKey : undefined;
  for (let i = index - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item.kind === "user") {
      if (isUnstartedUserItem(item)) continue;
      return undefined;
    }
    if (item.kind !== "thinking" || !shouldRenderThinking(item.thought)) continue;
    if (roundKey === undefined || item.roundKey === undefined || item.roundKey === roundKey) return item;
    return undefined;
  }
  return undefined;
}

function activityKind(event: RpcEvent): "reasoning" | "text" | "tool" | null {
  if (event.event === "reasoning") return "reasoning";
  if (event.event === "token") return "text";
  if (event.event === "tool/end") return "tool";
  return null;
}

/** `RpcEvent` 联合里有些成员不带 sessionId；按会话取回暂扣的结束事件时显式收窄。 */
function sessionIdOfEvent(event: RpcEvent): string | undefined {
  return "sessionId" in event ? event.sessionId : undefined;
}

/** 引用芯片的去重键：与宿主 `citationDedupeKey` 同口径（同键只保留最新一条）。 */
function knowledgeCitationKey(citation: KnowledgeCitationWire): string {
  return citation.kind === "wiki"
    ? `${citation.clientMessageId}\u0000wiki\u0000${citation.kbId}\u0000${citation.wikiPath}`
    : `${citation.clientMessageId}\u0000chunk\u0000${citation.kbId}\u0000${citation.docId}\u0000${citation.ordinal}`;
}

export type KnowledgeMountChipProps = {
  /** `knowledge.list` 的库摘要；0 个库时弹层引导去创建。 */
  bases: readonly KnowledgeBaseSummaryWire[];
  selected: readonly string[];
  loading: boolean;
  error: string;
  disabled?: boolean;
  /** 改选后的临时提示：「下一条消息生效」或写入失败原因。 */
  notice?: string;
  onChange: (kbIds: readonly string[]) => void;
  onRefresh: () => void;
  onCreate: () => void;
};

/**
 * composer「知识库 (N)」多选（M1-3 Task 8）。
 *
 * 弹层写明这些库只以只读工具透传给 `@智能体` 和专家团；0 个库时引导去创建。
 * `.composer-bar` 在窄宽（含 320px）折行，胶囊与发送按钮都不被裁切。
 */
export function KnowledgeMountChip({
  bases,
  selected,
  loading,
  error,
  disabled = false,
  notice,
  onChange,
  onRefresh,
  onCreate,
}: KnowledgeMountChipProps) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (popRef.current?.contains(target) || buttonRef.current?.contains(target))) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // 只把仍存在的库写回：已删除的库留在选择里会让 `session.knowledge.set` 整体失败。
  const checkedIds = bases.filter((base) => selected.includes(base.id)).map((base) => base.id);
  const toggle = (kbId: string) => {
    const next = checkedIds.includes(kbId)
      ? bases.filter((base) => checkedIds.includes(base.id) && base.id !== kbId).map((base) => base.id)
      : [...checkedIds, kbId];
    onChange(next);
  };

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className={checkedIds.length > 0 ? "chip pick kb-mount-chip" : "chip kb-mount-chip"}
        title="把知识库挂载到这次对话"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (!open) onRefresh();
          setOpen((prev) => !prev);
        }}
      >
        知识库 ({checkedIds.length})
      </button>
      {open ? (
        <div ref={popRef} className="kb-picker-pop" role="dialog" aria-label="挂载知识库">
          <p className="kb-picker-note">
            这些知识库只以只读工具传给 @智能体 和专家团；回答下方会标出引用来源。
          </p>
          {loading ? <p className="panel-empty">正在读取知识库…</p> : null}
          {!loading && error ? (
            <div className="kb-picker-empty">
              <p>{error}</p>
              <button type="button" className="btn" onClick={onRefresh}>
                重试
              </button>
            </div>
          ) : null}
          {!loading && !error && bases.length === 0 ? (
            <div className="kb-picker-empty">
              <p>还没有知识库。先创建一个，再回到对话里勾选。</p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setOpen(false);
                  onCreate();
                }}
              >
                去创建知识库
              </button>
            </div>
          ) : null}
          {!loading && !error
            ? bases.map((base) => {
                const checked = selected.includes(base.id);
                return (
                  <label key={base.id} className={checked ? "kb-picker-item on" : "kb-picker-item"}>
                    <input type="checkbox" checked={checked} onChange={() => toggle(base.id)} />
                    <span className="kb-picker-name">{base.name}</span>
                    <span className="kb-picker-count">{base.stats.totalDocs} 份文档</span>
                  </label>
                );
              })
            : null}
          {notice ? <p className="kb-picker-notice">{notice}</p> : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * 助手气泡下方的「引用来源 (N)」芯片条。
 *
 * 芯片只来自结构化引用记录（`kbName + relPath` / `wikiPath` 区分同名文件），
 * 绝不从气泡纯文本里正则提取。
 */
export function KnowledgeCitationBar({
  citations,
  onOpen,
}: {
  citations: readonly KnowledgeCitationWire[];
  onOpen: (citation: KnowledgeCitationWire) => void;
}) {
  if (citations.length === 0) return null;
  return (
    <div className="kb-citations" role="group" aria-label={`引用来源 (${citations.length})`}>
      <span className="kb-citations-label">引用来源 ({citations.length})</span>
      {citations.map((citation) => (
        <button
          key={knowledgeCitationKey(citation)}
          type="button"
          className="chip kb-citation"
          title={citation.excerpt}
          onClick={() => onOpen(citation)}
        >
          {citationChipLabel(citation)}
        </button>
      ))}
    </div>
  );
}

/** `knowledge.chunk` 的线缆结果（规格 §9.3 四分支结构化 `status`）。 */
export type KnowledgeChunkResultWire = {
  status: "ok" | "kb-removed" | "chunk-missing" | "version-mismatch";
  kbId?: string;
  docId?: string;
  kbName?: string;
  chunks?: Array<{ chunkId: string; ordinal: number; headingPath: string; content: string }>;
  relPath?: string;
  sha256?: string;
  extractConfigHash?: string;
  stale?: boolean;
  sourceUnavailable?: boolean;
  targetOrdinal?: number;
  currentSha256?: string;
  currentExtractConfigHash?: string;
};

/** `knowledge.wikiFile` 的线缆结果：版本失配回 200 + `versionMismatch`，不带正文。 */
export type KnowledgeWikiFileResultWire = {
  wikiSha256?: string;
  body?: string;
  title?: string;
  sourceUnavailable?: boolean;
  versionMismatch?: boolean;
};

/** 检索模式标签（来自引用记录，不是本次读取结果）。 */
const KNOWLEDGE_SEARCH_MODE_LABELS: Readonly<Record<KnowledgeChunkCitationWire["searchMode"], string>> = {
  fts: "全文检索",
  "fts-backfilling": "全文检索 · 向量回填中",
  "fts-fallback": "全文检索 · 向量不可用",
  hybrid: "混合检索",
  chunk: "切片直读",
};

type KnowledgePreviewView =
  | { kind: "loading" }
  | { kind: "chunk"; result: KnowledgeChunkResultWire }
  | { kind: "wiki"; body: string; title?: string; latest: boolean }
  | { kind: "fallback"; reason: string; revealable: boolean; latestWiki: boolean };

/**
 * 右栏「预览」里的知识引用（M1-3 Task 8）。
 *
 * - 切片：`knowledge.chunk` 带 `expectedSha256` + `expectedExtractConfigHash`，成功路径渲染
 *   目标片与相邻上下文；版本失配、库删除、切片缺失都回落保存时的 `excerpt`；
 * - Wiki：`knowledge.wikiFile` 带 `expectedSha256`；`versionMismatch` 回落摘录并给出
 *   「查看最新知识视图」（不带 `expectedSha256` 重读并渲染最新正文）；
 * - 定位按钮按平台文案调用 `knowledge.reveal({ kbId, docId })`（不是 `id`）；
 * - 预览请求带序号：切换引用后旧应答直接丢弃。
 */
export async function executeKnowledgeMountSet(deps: {
  tabId: string;
  sessionId: string;
  kbIds: readonly string[];
  previous: readonly string[] | undefined;
  isCurrentSeq: () => boolean;
  bumpSessionEpoch: (sessionId: string) => void;
  setMount: (sessionId: string, kbIds: readonly string[]) => void;
  rollbackPick: (tabId: string, previous: readonly string[] | undefined) => void;
  setNotice: (notice: { tabId: string; text: string }) => void;
  persistMount: (sessionId: string, kbIds: readonly string[]) => Promise<unknown>;
}): Promise<void> {
  // 写入发起前先递增会话 epoch，防止在途 restoreSessionKnowledge 回填覆盖新挂载（I-10b）。
  deps.bumpSessionEpoch(deps.sessionId);
  try {
    await deps.persistMount(deps.sessionId, deps.kbIds);
    if (!deps.isCurrentSeq()) return;
    deps.setMount(deps.sessionId, deps.kbIds);
  } catch (error) {
    if (!deps.isCurrentSeq()) return;
    deps.rollbackPick(deps.tabId, deps.previous);
    deps.setNotice({ tabId: deps.tabId, text: humanizeKnowledgeError(error) });
  }
}

export function KnowledgeCitationPreview({
  citation,
  platform,
}: {
  citation: KnowledgeCitationWire;
  platform: DesktopPlatform;
}) {
  const [view, setView] = useState<KnowledgePreviewView>({ kind: "loading" });
  const [actionError, setActionError] = useState("");
  const [revealBusy, setRevealBusy] = useState(false);
  const [latestBusy, setLatestBusy] = useState(false);
  const seqRef = useRef(0);

  const loadWiki = useCallback(
    async (latest: boolean): Promise<void> => {
      if (citation.kind !== "wiki") return;
      const seq = seqRef.current + 1;
      seqRef.current = seq;
      setView({ kind: "loading" });
      setActionError("");
      setLatestBusy(true);
      try {
        const result = await rpcCall<KnowledgeWikiFileResultWire>("knowledge.wikiFile", {
          id: citation.kbId,
          path: citation.wikiPath,
          // 「查看最新知识视图」显式不带 expectedSha256，读取当前正文。
          ...(latest ? {} : { expectedSha256: citation.wikiSha256 }),
        });
        if (seqRef.current !== seq) return;
        if (!latest && result.versionMismatch === true) {
          setView({
            kind: "fallback",
            reason: humanizeKnowledgeError("versionMismatch"),
            revealable: false,
            latestWiki: true,
          });
          return;
        }
        if (typeof result.body === "string") {
          setView({
            kind: "wiki",
            body: result.body,
            ...(result.title === undefined ? {} : { title: result.title }),
            latest,
          });
          return;
        }
        setView({ kind: "fallback", reason: "未返回正文", revealable: false, latestWiki: true });
      } catch (error) {
        if (seqRef.current !== seq) return;
        setView({ kind: "fallback", reason: humanizeKnowledgeError(error), revealable: false, latestWiki: false });
      } finally {
        if (seqRef.current === seq) setLatestBusy(false);
      }
    },
    [citation],
  );

  const loadChunk = useCallback(async (): Promise<void> => {
    if (citation.kind !== "chunk") return;
    const seq = seqRef.current + 1;
    seqRef.current = seq;
    setView({ kind: "loading" });
    setActionError("");
    try {
      const result = await rpcCall<KnowledgeChunkResultWire>("knowledge.chunk", {
        id: citation.kbId,
        docId: citation.docId,
        ordinal: citation.ordinal,
        expectedSha256: citation.sha256,
        expectedExtractConfigHash: citation.extractConfigHash,
      });
      if (seqRef.current !== seq) return;
      if (result.status === "ok") {
        setView({ kind: "chunk", result });
        return;
      }
      // 版本失配仍能定位当前源文件；其余失败只回落摘录。
      setView({
        kind: "fallback",
        reason: humanizeKnowledgeError(result.status),
        revealable: result.status === "version-mismatch",
        latestWiki: false,
      });
    } catch (error) {
      if (seqRef.current !== seq) return;
      setView({ kind: "fallback", reason: humanizeKnowledgeError(error), revealable: false, latestWiki: false });
    }
  }, [citation]);

  useEffect(() => {
    setRevealBusy(false);
    setLatestBusy(false);
    setActionError("");
    if (citation.kind === "wiki") void loadWiki(false);
    else void loadChunk();
    // 引用切换即推进序号：旧请求的应答不会再写入这个视图。
    return () => {
      seqRef.current += 1;
    };
  }, [citation, loadChunk, loadWiki]);

  async function reveal(): Promise<void> {
    if (citation.kind !== "chunk") return;
    setRevealBusy(true);
    setActionError("");
    try {
      await rpcCall<{ ok: boolean }>("knowledge.reveal", { kbId: citation.kbId, docId: citation.docId });
    } catch (error) {
      setActionError(humanizeKnowledgeError(error));
    } finally {
      setRevealBusy(false);
    }
  }

  const revealButton = citation.kind === "chunk" ? (
    <button type="button" className="btn" disabled={revealBusy} onClick={() => void reveal()}>
      {revealBusy ? "正在定位…" : revealFolderButtonLabel(platform)}
    </button>
  ) : null;

  const targetOrdinal = view.kind === "chunk"
    ? (view.result.targetOrdinal ?? (citation.kind === "chunk" ? citation.ordinal : 0))
    : 0;

  return (
    <div className="kb-citation-preview">
      <p className="h kb-citation-head">
        <span>{citation.kind === "wiki" ? `${citation.kbName} · ${citation.wikiPath}` : `${citation.kbName} · ${citation.relPath}`}</span>
        {citation.kind === "wiki" && citation.title !== undefined ? <span className="kb-citation-title">{citation.title}</span> : null}
      </p>
      {view.kind === "loading" ? <p className="panel-empty">正在读取引用…</p> : null}
      {view.kind === "chunk" ? (
        <>
          <div className="kb-citation-notices">
            {(view.result.stale === true || (citation.kind === "chunk" && citation.stale))
              ? <span className="badge">源文件已变更，索引可能过期</span>
              : null}
            {(view.result.sourceUnavailable === true || citation.sourceUnavailable)
              ? <span className="badge">知识库源文件夹不可用</span>
              : null}
            {citation.kind === "chunk"
              ? <span className="badge">{KNOWLEDGE_SEARCH_MODE_LABELS[citation.searchMode]}</span>
              : null}
          </div>
          <div className="kb-chunks">
            {(view.result.chunks ?? []).map((chunk) => (
              <div
                key={chunk.chunkId}
                className={chunk.ordinal === targetOrdinal ? "kb-chunk kb-chunk-target" : "kb-chunk"}
              >
                <p className="kb-chunk-heading">
                  {chunk.headingPath || `第 ${chunk.ordinal + 1} 片`}
                  {chunk.ordinal === targetOrdinal ? " · 命中切片" : ""}
                </p>
                <pre className="kb-chunk-content">{chunk.content}</pre>
              </div>
            ))}
          </div>
          <div className="kb-citation-actions">{revealButton}</div>
        </>
      ) : null}
      {view.kind === "wiki" ? (
        <>
          {view.latest ? <p className="kb-citation-notice">已切换到最新知识视图</p> : null}
          <WikiMarkdownView content={view.body} wikiPath={citation.kind === "wiki" ? citation.wikiPath : ""} />
        </>
      ) : null}
      {view.kind === "fallback" ? (
        <div className="kb-citation-fallback">
          <p className="kb-citation-reason">{view.reason}</p>
          <p className="kb-citation-saved">保存时的摘录</p>
          <pre className="kb-citation-excerpt">{citation.excerpt}</pre>
          <div className="kb-citation-actions">
            {view.revealable ? revealButton : null}
            {view.latestWiki ? (
              <button type="button" className="btn" disabled={latestBusy} onClick={() => void loadWiki(true)}>
                {latestBusy ? "正在读取最新…" : "查看最新知识视图"}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
      {actionError ? <p className="kb-citation-reason">{actionError}</p> : null}
    </div>
  );
}
