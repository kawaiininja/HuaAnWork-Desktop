import type { GoalPhase } from "./logic/goalRound.ts";
import type { ToolSummaryFields } from "./logic/toolSummary.ts";

export type RpcRequest = {
  id: number;
  method:
    | "workspace.open"
    | "workspace.close"
    | "session.send"
    | "session.cancel"
    | "session.approve"
    | "session.reject"
    | "session.exitPlanMode"
    | "session.answerInput"
    | "session.list"
    | "session.open"
    | "session.remove"
    | "session.new"
    | "session.resume"
    | "settings.get"
    | "settings.set"
    | "auth.status"
    | "auth.register"
    | "auth.login"
    | "auth.logout"
    | "auth.changePassword"
    | "plugin.add"
    | "plugin.remove"
    | "plugin.list"
    | "skill.centerList"
    | "skill.mineList"
    | "skill.invocableList"
    | "skill.download"
    | "skill.upload"
    | "skill.duplicate"
    | "skill.get"
    | "skill.create"
    | "skill.update"
    | "skill.remove"
    | "skill.importPreview"
    | "skill.import"
    | "skill.setEnabled"
    | "agent.list"
    | "agent.get"
    | "agent.refresh"
    | "agent.setEnabled"
    | "agent.addEndpoint"
    | "agent.removeEndpoint"
    | "agent.packageList"
    | "agent.packageDetail"
    | "agent.packageSetEnabled"
    | "agent.invocableList"
    | "agent.packagePublish"
    | "agent.packagePublishStatus"
    | "agent.packageRequestDelist"
    | "agent.packageInstall"
    | "agent.packageUpdate"
    | "agent.packageRemove"
    | "agent.packageRefresh"
    | "status.get"
    | "project.list"
    | "project.create"
    | "project.open"
    | "project.remove"
    | "project.rename"
    | "automation.list"
    | "automation.create"
    | "automation.update"
    | "automation.remove"
    | "automation.stop"
    | "automation.deleteRun"
    | "automation.run"
    | "automation.runs"
    | "automation.pruneSessions"
    | "automation.templates"
    | "task.list"
    | "task.create"
    | "task.remove"
    | "task.bindSession"
    | "task.rename"
    | "task.setModel"
    | "artifact.get"
    | "artifact.content"
    | "artifact.list"
    | "artifact.openFullscreen"
    | "artifact.download"
    | "artifact.prepareFrame"
    | "subagent.list"
    | "subagent.cancel"
    | "expertTeam.list"
    | "expertTeam.get"
    | "expertTeam.create"
    | "expertTeam.update"
    | "expertTeam.setEnabled"
    | "expertTeam.remove"
    | "expertTeam.invocableList"
    | "expertTeam.runList"
    | "expertTeam.cancel"
    | "skillSuggestion.list"
    | "skillSuggestion.accept"
    | "skillSuggestion.dismiss"
    | "skillSuggestion.suppress"
    | "skillSuggestion.clearPending"
    | "skillSuggestion.resetFilters"
    | "skillSuggestion.openOsPermissions"
    | "skillSuggestion.ackOsDisclosure";
  params?: unknown;
};

export interface PluginInventoryView {
  scope: string;
  basis: "manifest" | "template";
  bundles: string[];
  immutable: string[];
  dependencyNames: string[];
}

export type SkillSource = "bundled" | "catalog" | "user";

/** `skill.get` 的只读详情模型;列表 UI 状态不进入详情。 */
export type SkillDetail = {
  name: string;
  description: string;
  source: SkillSource;
  whenToUse?: string;
  content: string;
  disableModelInvocation?: boolean;
  userInvocable?: boolean;
  origin?: SkillOrigin;
  enabled?: boolean;
};

/** 技能中心条目的下载状态投影（spec §5.2）。 */
export type SkillDownloadState =
  | 'available'
  | 'downloaded'
  | 'update-available'
  | 'local-conflict'
  | 'not-applicable';

/** 技能中心卡片（内置 + 共享目录条目）。 */
export type CenterSkillInfo = {
  name: string;
  description: string;
  source: 'bundled' | 'catalog';
  whenToUse?: string;
  revision?: number;
  publisher?: string;
  digest?: string;
  updatedAt?: string;
  downloadState: SkillDownloadState;
};

/** `/` 菜单可调用条目：系统技能 + 已启用本地技能。 */
export type InvocableSkillInfo = {
  name: string;
  description: string;
  source: 'bundled' | 'user';
  enabled: true;
  originKind?: SkillOrigin['kind'];
};

export type SkillCenterListResult = {
  skills: CenterSkillInfo[];
  catalogError?: string;
  migrationWarnings?: string[];
};



/** 本地技能来源：创建、导入、内置副本或中心共享副本（含发布身份快照）。 */
export type SkillOrigin =
  | { kind: 'created' }
  | { kind: 'imported' }
  | { kind: 'bundled' }
  | { kind: 'catalog'; name: string; revision: number; publisher: string; digest: string };

/** `skill-local-state.json` 中一条本地技能的来源、当前摘要与发布快照。 */
export type SkillLocalEntry = {
  origin: SkillOrigin;
  contentDigest: string;
  creationDraftId?: string;
  creationSessionId?: string;
  discoverySuggestionId?: string;
  publishedRevision?: number;
  publishedDigest?: string;
};

/** 我的技能列表/写操作返回的完整本地投影（启用状态来自 `user-skill-toggles.json`）。 */
export type LocalSkillInfo = {
  name: string;
  description: string;
  source: 'user';
  whenToUse?: string;
  enabled: boolean;
  origin: SkillOrigin;
  contentDigest: string;
  publishedRevision?: number;
  publishedDigest?: string;
  publishState: 'not-published' | 'published' | 'modified';
};

/** `skill-local-state.json` 的文档形状；`migration.version === 1` 是唯一完成标记。 */
export type SkillLocalStateDocument = {
  schemaVersion: 1;
  migration?: { version: 1; completedAt: string };
  skills: Record<string, SkillLocalEntry>;
  migrationWarnings?: string[];
};

export type SkillFieldError = { field: string; message: string };

/** 技能写操作结果：校验失败走 result payload（非 RPC error），前端据 field 做模态内回显。 */
export type SkillWriteResult = { ok: true; skill: LocalSkillInfo } | { ok: false; fieldErrors: SkillFieldError[] };

export type SkillImportPreview =
  | { ok: true; preview: SkillDetail & { targetName: string; sourceName: string; nameMismatch: boolean; kind: "file" | "directory" } }
  | { ok: false; fieldErrors: SkillFieldError[] };

export type OsObserverState =
  | 'active'
  | 'permission-required'
  | 'disclosure-required'
  | 'degraded'
  | 'disabled'
  | 'unsupported'

export type OsObserverStatus = {
  platform: string
  state: OsObserverState
  detail?: string
}

export type SkillSuggestionItem = {
  suggestionId: string
  sourceKind: 'main-session' | 'os-activity'
  patternFingerprint: string
  createdAt: string
  expiresAt: string
  sourceSessionId?: string
  proposal: {
    name: string
    description: string
    whenToUse: string
    body: string
  }
  summarySteps: string[]
  evidence: {
    triggerKind: 'cross-session' | 'single-session'
    hitCount: number
    sessionCount: number
    windowDays: number
    hasChildSessions?: boolean
    osAppIds?: string[]
    sampleTitles: string[]
  }
}

export type SkillSuggestionListResult = {
  items: SkillSuggestionItem[]
  enabled: boolean
  suppressedCount: number
  activeDraftSessionIds: string[]
  osObserverStatus: OsObserverStatus
  stateCorrupt?: string
}

export type SkillSuggestionAcceptResult = {
  ok: boolean
  name?: string
  alreadyCommitted?: boolean
  fieldErrors?: SkillFieldError[]
}

export type SkillSuggestionDismissResult = { ok: boolean; removed: boolean }
export type SkillSuggestionSuppressResult = { ok: boolean; removed: boolean; suppressedCount: number }
export type SkillSuggestionClearPendingResult = { ok: boolean; cleared: number }
export type SkillSuggestionResetFiltersResult = { ok: boolean; recoveredFromCorrupt: boolean }
export type SkillSuggestionOpenOsPermissionsResult = { opened: boolean; detail?: string }
export type SkillSuggestionAckOsDisclosureResult = { ok: boolean; osObserverStatus: OsObserverStatus }

export type AgentSource = "catalog" | "local";
export type AgentKind = "tool" | "agent";
export type EntrypointKind = "http" | "mcp";

export type AgentListItem = {
  name: string;
  /** 展示名;本地智能体包带 displayName,目录条目只有 name。 */
  displayName?: string;
  source: AgentSource;
  kind: AgentKind;
  entrypointKind?: EntrypointKind;
  description: string;
  whenToUse?: string;
  version: string;
  permissions: string[];
  enabled: boolean;
  broken?: { reason: string };
};

export type AgentListResult = {
  items: AgentListItem[];
  catalogError?: string;
};

export type AgentDetail = AgentListItem & {
  persona?: string;
  entrypoint?: { kind: EntrypointKind; url: string };
  allow?: string[];
  timeoutMs?: number;
  argumentsSchema?: unknown;
};

/**
 * 签名广场目录的一项摘要。字段与 host `agent-package/catalog-client.ts` 的
 * `AgentPackageSummary` 一致;客户端不从 Node-only 包格式模块导入。
 */
export type AgentPackageSummary = {
  slug: string;
  displayName: string;
  description: string;
  version: string;
  size: number;
  status: "published";
  updatedAt: string;
  migrationFrom?: string;
};

/** 一条目录撤销记录;服务端 `actor` 只用于审计,不进入桌面状态。 */
export type AgentPackageRevocation = {
  slug: string;
  version: string;
  reason: string;
  revokedAt: string;
};

/** 本地包/已安装目录包的发布状态。 */
export type AgentPackagePublishStatus =
  | "none"
  | "pending-review"
  | "published"
  | "rejected"
  | "delisted"
  | "installed";

/**
 * 智能体包详情里的签名信息。
 *
 * catalog 包由宿主每次运行 `security.verifyInstalled` 计算;local 包是
 * `not-applicable`(未签名)。验签失败时 `keyId/signedAt/slot` 无权威来源,
 * 仍是空串/占位 1,客户端必须以 `verification` 为准。
 */
export type AgentPackageSignatureInfo = {
  keyId: string;
  signedAt: string;
  slot: 1 | 2;
  verification: "valid" | "invalid" | "not-applicable";
  reason?: string;
};

/**
 * 本地智能体包/已安装目录包列表行。字段与 host `agent-package/types.ts` 的
 * `AgentPackageListItem` 一致;客户端不从 host 导入。
 * `source` 是包自己的来源联合,不并入 `AgentSource`。
 */
export type AgentPackageListItem = {
  slug: string;
  displayName: string;
  description: string;
  version: string;
  source: "local" | "catalog" | "catalog-legacy";
  enabled: boolean;
  broken?: { reason: string };
  publishStatus?: AgentPackagePublishStatus;
  publishedVersion?: string;
  submissionId?: string;
  reviewReason?: string;
  delistRequestId?: string;
  revoked?: AgentPackageRevocation;
  /** 广场缓存里该 slug 的最高已发布版本;离线且无缓存时缺席。 */
  latestVersion?: string;
  /** `latestVersion` 严格高于已安装版本;只在 `source:'catalog'` 行上计算。 */
  updateAvailable?: boolean;
};

/** 本地智能体包/已安装目录包的详情;legacy 条目仍是 `AgentDetail`。 */
export type AgentPackageDetail = AgentPackageListItem & {
  persona: string;
  skill: { summary: string; markdown: string; scripts: string[] } | null;
  tools: "none" | "http" | "mcp" | "both";
  files: Array<{ path: string; size: number }>;
  signature?: AgentPackageSignatureInfo;
};

/**
 * `agent.packageList` / `agent.packageRefresh` 载荷:本地/已安装包与 legacy 目录
 * agent 分列,`catalogPackages` 是签名广场摘要(**宿主总会返回**,空目录/未配置
 * 时是空数组;契约要求必填,不允许缺省),`catalogError` 透传目录结果,
 * `revocationWarning` 只在刷新撤销列表失败时出现。
 */
export type AgentPackageListResult = {
  packages: AgentPackageListItem[];
  catalogAgents: AgentListItem[];
  catalogPackages: AgentPackageSummary[];
  catalogError?: string;
  revocationWarning?: string;
};

/**
 * `agent.packageDetail` 的两侧载荷。调用方按 `'slug' in detail`（或 `files`/`skill`
 * 存在）收窄；不要按 `source`——legacy 本地工具条目也可能带 `source: 'local'`。
 */
export type AgentPackageDetailResult = AgentPackageDetail | AgentDetail;

export type AgentFieldError = { field: string; message: string };
export type AgentWriteResult = { ok: true } | { ok: false; fieldErrors: AgentFieldError[] };
export type SettingsFieldError = { field: string; message: string };

/** 项目：隔离的工作空间（文件目录 + 对话历史 + 自动化配置）。 */
export type ProjectInfo = {
  id: string;
  name: string;
  root: string;
  createdAt: number;
  lastOpenedAt?: number;
};

/** 任务触发计划：8 种 kind；旧记录只有 manual/interval/daily 三种，读出走默认值语义、零迁移。 */
export type AutomationSchedule =
  | { kind: "manual" }
  | { kind: "once"; at: number }                        // epoch ms，触发后自动 enabled=false
  | { kind: "interval"; minutes: number }
  | { kind: "hourly"; minute: number }                  // 0-59
  | { kind: "daily"; time: string }                     // HH:MM，保留兼容
  | { kind: "weekly"; days: number[]; time: string }    // 0-6，0=周日，7 归一化为 0
  | { kind: "monthly"; dates: number[]; time: string }  // 1-31，当月无此日则跳过该月
  | { kind: "cron"; expr: string };                     // 标准 5 字段

/**
 * 任务：挂在项目下的自动化工作流。
 * - `agent`：本地模型会话（agent local_conversation），产出为最后回复；
 * - `script`：在项目目录执行命令，产出为 stdout。
 *
 * Phase 1 追加字段全部可选，旧记录读出来即默认值（missedPolicy 默认 "skip"、
 * taskShape 默认 "independent"），不需要迁移脚本；
 * `isAutomationInfo` 的宽松校验是这条保证的唯一依据，不要改严。
 *
 * issue #2：`projectId` 可为 `null`（中立归属，不绑定任何项目）；旧记录均为
 * string，向前兼容。
 */
export type AutomationInfo = {
  id: string;
  projectId: string | null;
  name: string;
  kind: "agent" | "script";
  schedule: AutomationSchedule;
  prompt?: string;
  command?: string;
  enabled: boolean;
  createdAt: number;
  lastRunAt?: number;
  nextRunAt?: number;
  lastStatus?: "ok" | "error" | "running";
  expiresAt?: number;                              // 生效截止，到期自动 enabled=false
  missedPolicy?: "skip" | "run-once";              // 默认 "skip"
  taskShape?: "independent" | "merged";            // 默认 "independent"
  unattended?: { enabled: boolean; allow: string[] };  // Phase 2
  /** 注册表为 running 时记录的运行 id（恢复对账用）；任何终态对账都必须清除。 */
  activeRunId?: string;
};

/** 内置任务模板（Task 12）：sidecar 从 `templates/automations.json` 读取，`automation.templates` RPC 返回；创建表单用它预填字段，选中不直接创建。 */
export type AutomationTemplate = {
  name: string;
  kind: "agent" | "script";
  schedule: AutomationSchedule;
  prompt?: string;
  command?: string;
};

/** Artifact 正文格式白名单；第三种值由宿主在运行时拒绝。 */
export type ArtifactFormat = "markdown" | "html";

/** Artifact 的归属双 ID；所有入口都必须同时校验 Profile、会话与 Artifact 归属。 */
export type ArtifactRef = { sessionId: string; artifactId: string };

/** Artifact 的回合锚点：普通交互回合用 clientMessageId，自动化用 automationId + runId。 */
export type ArtifactAnchor =
  | { kind: "turn"; clientMessageId?: string }
  | { kind: "automation-run"; automationId: string; runId: string };

/** 一次运行的结果页持久化结局；取消/跳过不写任何 artifact 可选键。 */
export type ArtifactOutcome = "created" | "failed";

/** Artifact 的线上摘要；正文不出现在事件与列表里，只能按需读取。 */
export type TaskArtifactSummary = {
  artifactId: string;
  sessionId: string;
  title: string;
  format: ArtifactFormat;
  downloadName: string;
  sizeBytes: number;
  sha256: string;
  createdAt: string;
  anchor: ArtifactAnchor;
};

/** 一次任务运行的记录（产出截断后存储）。 */
export type RunSummary = {
  runId: string;
  startedAt: number;
  endedAt: number;
  ok: boolean;
  output: string;
  status?: "ok" | "error" | "missed" | "timeout" | "cancelled";
  trigger?: "manual" | "schedule" | "catchup";
  coalescedCount?: number;
  sessionId?: string;
  durationMs?: number;
  /** 该运行创建的运行子任务 id；旧记录与 script/未建子任务的运行没有此字段。 */
  taskId?: string;
  /** 结果页持久化结局；旧记录、取消与 skipped 没有这些可选键。 */
  artifactOutcome?: ArtifactOutcome;
  artifactId?: string;
  artifactError?: string;
  /** 仅在封套/兼容 JSON 已通过校验、只是持久化失败时记录；坏标记封套不可确认 title/format。 */
  artifactTitle?: string;
  artifactFormat?: ArtifactFormat;
};

/** 子任务：挂在项目下的普通任务（区别于自动化任务，无调度与运行历史）。 */
export type TaskInfo = {
  id: string;
  projectId: string;
  name: string;
  createdAt: number;
  /** 该子任务绑定的唯一会话；未发生首条消息时不存在（旧 tasks.json 无此字段，天然兼容）。 */
  sessionId?: string;
  /** 首次真正开始执行时用的模型条目 id；排队期间不写，旧 tasks.json 无此字段。 */
  modelId?: string;
  /**
   * 自动化来源（运行子任务）：只能在 `automationId`/`runId` 成对且非空时出现，
   * 普通任务与旧 tasks.json 都不带这两个字段。
   */
  automationId?: string;
  runId?: string;
};

/** 专家团成员的智能体引用；只允许本地创建或已安装启用的智能体包。 */
export type ExpertTeamAgentRef = {
  source: "local" | "catalog";
  slug: string;
};

/** 专家团成员定义（设计 §8.2）；列表顺序是 sequential 模式的默认派工顺序。 */
export type ExpertTeamMember = {
  /** 团队内唯一的成员 id。 */
  memberId: string;
  agentRef: ExpertTeamAgentRef;
  role: "executor" | "reviewer";
  /** 必填，说明负责与不负责的范围。 */
  responsibility: string;
  /** 可选的成员输出要求，最长 500 字符。 */
  outputInstructions?: string;
};

/**
 * 专家团定义（设计 §8.1）。slug 只在专家团命名空间内唯一，创建后不可修改；
 * 显示名称可改，调用名固定为 `@team:<slug>`。
 */
export type ExpertTeam = {
  schemaVersion: 1;
  /** UUID。 */
  id: string;
  slug: string;
  name: string;
  description: string;
  /** 可选适用场景，最长 500 字符。 */
  scenarios?: string;
  enabled: boolean;
  members: ExpertTeamMember[];
  orchestration: {
    assignmentMode: "by-responsibility" | "broadcast";
    executionOrder: "sequential" | "parallel" | "dynamic";
    maxParallel: 1 | 2 | 3 | 4;
    /** 可选分发与顺序补充说明，最长 500 字符。 */
    instructions?: string;
  };
  review: {
    mode: "none" | "unified" | "per-member";
    /** 可选审查标准，最长 500 字符。 */
    criteria?: string;
    maxRevisionRounds: 0 | 1 | 2;
  };
  summary: {
    delivery: "artifact" | "message";
    artifactFormat: "markdown" | "html";
    mode: "integrated" | "by-member" | "integrated-with-appendix";
    /** 可选汇总重点，最长 500 字符。 */
    instructions?: string;
  };
  createdAt: string;
  updatedAt: string;
};

/** 一次团队成员派工的结果（设计 §8.4）；结果通过 inputResultIds 构成扁平版本链。 */
export type ExpertTeamResult = {
  resultId: string;
  /** 产生该结果的 expert_team_dispatch 工具 callId。 */
  dispatchId: string;
  memberId: string;
  agentRef: ExpertTeamAgentRef;
  packageVersion: string;
  /** 实际创建成员 run 后填写。 */
  memberRunId?: string;
  kind: "execute" | "review" | "revision";
  inputResultIds: string[];
  supersedesResultId?: string;
  status: "starting" | "running" | "completed" | "failed" | "stopped";
  output?: string;
  reviewVerdict?: "pass" | "revise";
  reviewError?: "invalid-verdict";
  startedAt: string;
  endedAt?: string;
  error?: string;
};

/**
 * 一次专家团运行的权威投影（设计 §8.3）。团队运行不持久化：产生它的 Host
 * generation 结束后快照全部失效，客户端不得把旧运行重建成 `running` 或墓碑。
 *
 * `artifactStatus` 在仅会话模式恒为 `not-required`，Artifact 模式从启动起为
 * `pending`，只有主 Artifact commit 成功且运行关联完成后才变为 `created`。
 * `artifactLinkError` 标记「commit 成功但关联失败」的残态：此时保持 `pending`，
 * 同一 `callId` 重放关联成功后会清除。
 */
export type ExpertTeamRun = {
  teamRunId: string;
  parentSessionId: string;
  clientMessageId: string;
  teamId: string;
  teamSnapshot: ExpertTeam;
  status:
    | "running"
    | "stopping"
    | "completed"
    | "completed_with_issues"
    | "partial"
    | "failed"
    | "stopped";
  results: ExpertTeamResult[];
  primaryArtifactId?: string;
  /** Host 内部识别同一主报告调用的幂等重放。 */
  primaryArtifactCallId?: string;
  artifactLinkError?: string;
  artifactStatus: "not-required" | "pending" | "created";
  /** 主 Artifact 首次 commit 成功后封闭新派工与新主报告。 */
  deliverySealed: boolean;
  /** unified 审查已开启的返修周期；per-member 按结果链另算。 */
  unifiedRevisionRounds: number;
  dispatchAttempts: number;
  startedAt: string;
  endedAt?: string;
  failure?: string;
  /** 单个运行的内存投影版本；Host generation 只在快照/事件 envelope 上。 */
  revision: number;
}

/** `expertTeam.runList` 的对账快照：捕获时的 generation/revision 与运行投影。 */
export type ExpertTeamRunSnapshot = { generation: string; revision: number; runs: ExpertTeamRun[] }

/** `expertTeam.cancel` 的结果；`already-terminal` 不重新取消。 */
export type ExpertTeamCancelResult = { status: "accepted" | "already-terminal"; teamRunId: string }

/** `session.list` 行：会话日志的摘要投影（标题、时间、统计）。 */
export type SessionSummary = {
  id: string;
  title: string;
  createdAt: number;
  lastTime: number;
  cwd?: string;
  origin?: string;
  parentSession?: string;
  messageCount: number;
  turnCount: number;
};

/** `session.open` 返回的可读会话记录，按日志顺序排列。 */
export type SessionDetailRecord =
  | {
      kind: "user";
      time: number;
      text: string;
      /** goal 续轮序号；普通用户记录没有该字段。 */
      goalRound?: number;
      /** Host 持久化的用户消息 id（`data.id`）；仅普通用户记录透传，供运行卡/进度精确锚定。 */
      clientMessageId?: string;
    }
  | { kind: "thinking"; time: number; text: string; roundKey?: number }
  | { kind: "assistant"; time: number; text: string; roundKey?: number }
  | { kind: "tool-call"; time: number; name: string; callId?: string; args?: string; command?: string;
      /** 截断前提取的轻量摘要字段；result_present 永不携带。 */
      summaryFields?: ToolSummaryFields;
      roundKey?: number;
      /** `todo_write` 的结构化快照;宿主从原始 JSON 参数解码,坏条目已逐条过滤。 */
      todos?: { content: string; status: "pending" | "in_progress" | "completed" }[];
      /** 快照所属真实用户回合的持久锚点(`user/message.data.id`);旧记录没有。 */
      clientMessageId?: string;
    }
  | {
      kind: "tool-result";
      time: number;
      callId?: string;
      isError: boolean;
      text: string;
      truncated?: boolean;
      /** 宿主按 `data.error.code` 与 `turn/end` reason 归一化的合成结果；hidden 记录已在 detailRecords 内过滤。 */
      synthetic?: "interrupted" | "resultMissing" | "hidden";
    };

/**
 * 本地智能体创建确认卡。字段与 host `agent-package/types.ts` 的
 * `AgentPackageConfirmCard` 一致;客户端不从 host 导入。
 */
export type AgentPackageConfirmCard = {
  mode: "create" | "update";
  displayName: string;
  slug: string;
  description: string;
  personaSummary: string;
  skillSummary: string;
  tools: "none" | "http" | "mcp" | "both";
  toolLabel: string;
  warning: string;
  consentHint: string;
};

/**
 * 对话创建技能的确认卡。字段与 host `skill-creation-drafts.ts` 的提案投影一致;
 * 客户端不从 host 导入。
 */
export type SkillConfirmCard = {
  name: string;
  description: string;
  whenToUse?: string;
  contentPreview: string;
};

/**
 * 一次显式 @ 调用的展示相位。`stopping` 表示停止/强制释放已开始但尚未确认完成；
 * `stopped` 只在执行终结与所需清理都确认后出现（见设计 §5.2）。
 */
export type SubagentRunPhase =
  | 'starting'
  | 'reasoning'
  | 'generating'
  | 'tool'
  | 'finalizing'
  | 'stopping'
  | 'completed'
  | 'failed'
  | 'stopped'

/** 权威执行结果的原因；无法识别的一律归为 `unknown`，绝不当作成功。 */
export type SubagentStopReason = 'completed' | 'aborted' | 'error' | 'max-tokens' | 'refusal' | 'unknown'

/** 结构化清理告警：UI 按稳定 `code` 映射文案，不解析任意错误文本。 */
export type SubagentCleanupWarning = { code: string; severity: 'info' | 'error' }

/** 一个仍在运行的子代理工具活动；`id` 是 registry 内部标识，`callId` 来自上游事件。 */
export type SubagentToolActivity = { id: string; callId?: string; name: string; startedAt: number }

/** 子代理 run 的来源:显式 `@agent`、智能体包 `@slug`、系统技能回合派生。 */
export type SubagentRunKind = 'legacy' | 'package' | 'system-skill'

/**
 * 单次子代理 run 的权威展示投影（WS 与 snapshot 共用同一形状）。
 *
 * `system-skill` 运行复用同一 projector：phase/alerts/revision/stale 不按 kind 分支。
 * `taskId`/`parentRunId`/`depth` 是规格预留的运行树字段，一期不填充。
 */
export type SubagentRunProjection = {
  runId: string
  parentSessionId: string
  clientMessageId?: string
  childId?: string
  upstreamRunId?: string
  kind: SubagentRunKind
  /** 团队成员的 run 所属的专家团运行；主聊流据此跳过独立 `SubagentRunCard`。 */
  teamRunId?: string
  label: string
  packageVersion?: string
  taskId?: string
  parentRunId?: string
  depth?: number
  phase: SubagentRunPhase
  activeTools: SubagentToolActivity[]
  startedAt: number
  endedAt?: number
  lastActivity?: number
  stopRequestedAt?: number
  stopReason?: SubagentStopReason
  stopCause?: 'targeted-cancel' | 'cleanup-budget' | 'aborted'
  cleanupBudgetMs?: number
  cleanupWarnings: SubagentCleanupWarning[]
  failure?: string
  generation: string
  revision: number
}

/** `subagent.list` 的对账快照：捕获时的 generation/revision 与同形状的 run 投影。 */
export type SubagentRunSnapshot = { generation: string; revision: number; runs: SubagentRunProjection[] }

/** `subagent.cancel` 的结果；`already-terminal` 不重新取消。 */
export type SubagentCancelResult = { status: 'accepted' | 'already-terminal'; runId: string }

// ---------------------------------------------------------------------------
// 知识库（M1-3）：列表摘要、事件与引用推送的线缆载荷
// ---------------------------------------------------------------------------

/** 知识库展示相位（与服务端 `KnowledgePhase` 同字面）。 */
export type KnowledgePhaseWire =
  | 'watching'
  | 'syncing'
  | 'rebuilding'
  | 'watch-paused'
  | 'watch-failed'
  | 'source-unavailable'
  | 'index-error'
  | 'wiki-reset-pending'
  | 'waiting-turn-slot'
  | 'organizing'
  | 'blocked-no-model'
  | 'blocked-network'
  | 'quarantined-errors'

/** 知识库计数摘要（`knowledge.list` 与 `knowledge/changed` 共用）。 */
export type KnowledgeBaseStatsWire = {
  totalDocs: number
  indexedDocs: number
  partialDocs: number
  skippedDocs: number
  errorDocs: number
  pendingOrganizeDocs: number
  failedOrganizeDocs: number
  totalChunks: number
  /** 视觉补跑候选数（M2-2）：为 0 或未提供时维护页不显示补跑入口。 */
  retryableSkippedDocs?: number
}

/** `knowledge/changed` 携带的库摘要；`syncingProgress` 只在同步/重建相位出现。 */
export type KnowledgeBaseSummaryWire = {
  id: string
  name: string
  sourceDir: string
  autoOrganize: boolean
  watchPaused: boolean
  createdAt: string
  phase: KnowledgePhaseWire
  stats: KnowledgeBaseStatsWire
  lastSyncedAt?: string
  lastError?: string
  syncingProgress?: { completed: number; total: number }
  /** 视觉补跑权威在途标记（D-I2）：取消入口据此恢复，独立于候选计数。 */
  retryingSkipped?: boolean
}

/** `events.jsonl` 中的一条记录（`knowledge/event` 原样携带已落盘记录）。 */
export type KnowledgeEventWire = {
  id: string
  at: string
  kind:
    | 'sync_started'
    | 'sync_completed'
    | 'file_indexed'
    | 'file_renamed'
    | 'file_deleted'
    | 'file_skipped'
    | 'file_error'
    | 'source_rebound'
    | 'rebuild_completed'
    | 'rebuild_failed'
    | 'wiki_reset_failed'
    | 'organize_started'
    | 'organize_completed'
    | 'organize_failed'
    | 'organize_cancelled'
    | 'source_unavailable'
    | 'source_restored'
    | 'watch_failed'
    | 'cloud_probe_unavailable'
  level: 'info' | 'warn' | 'error'
  summary: string
  detail?: string
  relPath?: string
  count?: number
}

/** 溯源定位（与服务端 `ChunkLocator` 同字面）。 */
export type KnowledgeChunkLocatorWire =
  | { kind: 'line'; startLine: number; endLine: number }
  | { kind: 'section'; section: string }
  | { kind: 'sheet'; sheet: string; rowStart: number; rowEnd: number }
  | { kind: 'slide'; slide: number }
  | { kind: 'page'; page: number; mode: 'text' | 'vision' }
  | { kind: 'image' }
  | { kind: 'file' }

/** 切片引用（`kb_search` / `kb_read_chunk`）。 */
export type KnowledgeChunkCitationWire = {
  kind: 'chunk'
  clientMessageId: string
  childSessionId?: string
  kbId: string
  kbName: string
  docId: string
  relPath: string
  sha256: string
  extractConfigHash: string
  ordinal: number
  locator: KnowledgeChunkLocatorWire
  excerpt: string
  searchMode: 'fts' | 'fts-backfilling' | 'fts-fallback' | 'hybrid' | 'chunk'
  stale: boolean
  sourceUnavailable: boolean
}

/** Wiki 引用（`kb_read_wiki`；`wikiSha256` 识别同路径的新内容）。 */
export type KnowledgeWikiCitationWire = {
  kind: 'wiki'
  clientMessageId: string
  childSessionId?: string
  kbId: string
  kbName: string
  wikiPath: string
  wikiSha256: string
  title?: string
  excerpt: string
  sourceUnavailable: boolean
}

export type KnowledgeCitationWire = KnowledgeChunkCitationWire | KnowledgeWikiCitationWire

/**
 * `knowledge.testEmbedding` 的线缆结果（M2-3 Task 4 / R-2）：
 * 成功 `{ok,dims,latencyMs}`、失败 `{ok,errorCode,error}`；内部 `modelKey` 与
 * 未映射的 `message` 字段绝不跨线缆，`error` 是经 `maskSecrets` 的短消息。
 */
export type TestEmbeddingResult =
  | { readonly ok: true; readonly dims: number; readonly latencyMs: number }
  | { readonly ok: false; readonly errorCode: string; readonly error: string }

/** 事件归属会话：token/tool/diff/session 事件携带发起回合的会话 id，前端与收集器据此归因。 */
export type RpcEvent =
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
      /** bash / pwsh 调用的 command 参数,供回合结束核对「要求的命令」。 */
      command?: string;
      /** 截断前提取的轻量摘要字段；result_present 永不携带。 */
      summaryFields?: ToolSummaryFields;
      /** todo_write 的完整替换列表。 */
      todos?: { content: string; status: "pending" | "in_progress" | "completed" }[];
      /** 本次工具调用所属真实用户回合的持久锚点;非回合事件没有。 */
      clientMessageId?: string;
    }
  | { event: "tool/end"; name: string; callId?: string; truncated?: boolean; text?: string; sessionId?: string; isError?: true }
  | {
      event: "approval/asked";
      approvalRequestId: string;
      toolName: string;
      callId?: string;
      reason?: string;
      summary?: string;
      sessionId?: string;
      /** plan-review 已由回答者按当前护栏提交同意，卡片不再等待点击。 */
      autoContinue?: boolean;
      /** false = 没有可提交的审批（没人接的提问），卡片不得渲染批准/拒绝按钮。 */
      actionable?: false;
    }
  /** `request_input` 在等对话卡片的回答；回答或取消走 `session.answerInput`。 */
  | { event: "input/asked"; question: string; sessionId: string }
  | { event: "diff"; text: string; sessionId?: string }
  | { event: "compaction/done"; sessionId?: string }
  | { event: "goal/round"; round: number; sessionId?: string }
  | { event: "goal/round-limit"; round: number; sessionId?: string }
  | { event: "goal/state"; phase: GoalPhase; roundsStarted?: number; sessionId?: string }
  | { event: "goal/state"; cleared: true; sessionId?: string }
  | { event: "session/end"; ok: boolean; error?: string; cancelled?: boolean; sessionId?: string }
  /** 排队项真正出队并受理 `followup` 后发出;客户端这时才把等待消息变成活动回合。 */
  | { event: "session/queue-start"; sessionId: string; tabId: string; queueItemId: string }
  /** 排队项出队后未能启动;`reason` 可能是已经展示过的 `agent/notice` 原文。 */
  | { event: "session/queue-fail"; sessionId: string; tabId: string; queueItemId: string; reason: string }
  /** 智能体包写入成功/提示;`text` 直接作为会话内提示展示。 */
  | { event: "agent/notice"; text: string; sessionId?: string }
  /** 结构化创建确认卡;客户端优先渲染它,模型贴回的纯文本是后备。 */
  | { event: "agent/confirm"; card: AgentPackageConfirmCard; sessionId?: string }
  /** 本地智能体包新增/更新/启停后触发,客户端据此刷新列表。 */
  | { event: "agent/changed"; slug?: string }
  /** 结构化技能创建确认卡;客户端优先渲染它,模型贴回的纯文本是后备。 */
  | { event: "skill/confirm"; card: SkillConfirmCard; sessionId?: string }
  /**
   * 技能创建成功卡。载荷含成功文案、`draftId` 与 `name`;客户端按 `draftId`
   * 去重,重放只补偿丢失事件,不产生第二张成功卡。
   */
  | { event: "skill/success"; text: string; draftId: string; name: string; sessionId: string }
  /** 技能创建的错误与一般提示;仅取消成功携带 terminal,供客户端消费活动确认卡。 */
  | { event: "skill/notice"; text: string; sessionId?: string; terminal?: "cancelled" }
  /** 本地技能新增/变化后触发,客户端据此刷新“我的技能”与补全数据。 */
  | { event: "skill/changed"; name: string; origin: { kind: "created" } }
  | { event: "skill-suggestion/changed"; pendingCount: number; latestSuggestionId?: string; sourceSessionId?: string }
  | { event: "sidecar/status"; ready: boolean }
  | { event: "automation/run-start"; automationId: string; runId: string; projectId: string | null; sessionId?: string; trigger?: "manual" | "schedule" | "catchup" }
  /** 该次运行在本轮项目下创建了运行子任务（名称/项目取运行当时快照）；`task` 是完整登记项。 */
  | {
      event: "automation/run-task";
      automationId: string;
      projectId: string;
      runId: string;
      sessionId: string;
      trigger?: "manual" | "schedule" | "catchup";
      task: TaskInfo;
    }
  | {
      event: "automation/run-end";
      automationId: string;
      runId: string;
      projectId: string | null;
      ok: boolean;
      status?: "ok" | "error" | "missed" | "timeout" | "cancelled";
      sessionId?: string;
      durationMs?: number;
      /** 该运行创建的运行子任务 id；script/未建子任务/旧记录路径不带。 */
      taskId?: string;
      /** 与同一 RunSummary 的 artifactFields 逐项同值；未创建/跳过时不出现。 */
      artifactOutcome?: ArtifactOutcome;
      artifactId?: string;
      artifactError?: string;
      artifactTitle?: string;
      artifactFormat?: ArtifactFormat;
    }
  /** 结果页提交成功；只在 commit 返回 created:true 时发一次，正文不在事件里。 */
  | { event: "artifact/created"; artifact: TaskArtifactSummary; sessionId: string }
  | { event: "automation/missed"; automationId: string; projectId: string | null; coalescedCount: number; missedAt: number }
  /** 子代理 run 的权威投影；`activityFlushMs > 0` 时高频 token/reasoning 合并发布。 */
  | { event: "subagent/run"; run: SubagentRunProjection }
  /** 终态历史被淘汰；客户端只在 generation/revision 匹配时删除该 run。 */
  | { event: "subagent/run-remove"; runId: string; parentSessionId: string; generation: string; revision: number }
  /** 专家团定义新增/更新/启停/删除后触发,客户端据此刷新列表。 */
  | { event: 'expertTeam/changed'; teamId?: string }
  /** 团队运行的权威投影;载荷只含摘要与运行文本结果,不含 Artifact 正文。 */
  | { event: 'expertTeam/run'; generation: string; run: ExpertTeamRun }
  /** 团队运行终态历史被淘汰;客户端只在 generation/revision 匹配时删除该运行卡。 */
  | { event: 'expertTeam/run-remove'; generation: string; revision: number; teamRunId: string; parentSessionId: string }
  /** 知识库状态提交后的合并帧（按库短窗口合并）；不带 sessionId。 */
  | { event: 'knowledge/changed'; knowledgeBase: KnowledgeBaseSummaryWire }
  /** 整理/同步事件已落盘的那条记录；不带 sessionId。 */
  | { event: 'knowledge/event'; kbId: string; record: KnowledgeEventWire }
  /** 父子会话的溯源芯片实时推送；客户端按 `sessionId` 并入进行中回合。 */
  | { event: 'knowledge/citation'; sessionId: string; citation: KnowledgeCitationWire };
