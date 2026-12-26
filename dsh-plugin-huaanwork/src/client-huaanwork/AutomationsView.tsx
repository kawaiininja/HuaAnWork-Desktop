import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import HistoryDetailPane, { type SessionDetailRecord, type SessionLogView } from "./HistoryDetailPane.tsx";
import { rpcCall } from "./api.ts";
import {
  artifactCleanupNotice,
  automationRuns,
  createAutomation,
  deleteAutomationRun,
  describeSchedule,
  listAutomationTemplates,
  pruneAutomationSessions,
  removeAutomation,
  runAutomation,
  stopAutomation,
  updateAutomation,
  type AutomationInfo,
  type AutomationSchedule,
  type AutomationTemplate,
  type ProjectInfo,
  type RunSummary,
  type TaskInfo,
} from "./projects.ts";
import { humanizeCronText } from "./logic/scheduleText.ts";
import { buildUnattendedAllow as computeUnattendedAllow } from "./logic/unattendedAllow.ts";
import { resolveAutomationRunNavigation } from "./logic/automationRunLink.ts";

type Props = {
  projects: ProjectInfo[];
  activeProjectId: string | null;
  automations: AutomationInfo[];
  runs: Record<string, RunSummary[]>;
  /** 权威子任务快照（规格 §8）：运行记录按 taskId 查现存 Task 决定能否跳到历史项目。 */
  tasks: TaskInfo[];
  /** 运行记录跳转：taskId 分支交给 App 复用子任务选择流程（规格 §8.3）。 */
  onOpenRunTask: (task: TaskInfo) => void;
  /** 正在后台执行的任务 id 集合（run-start 加入 / run-end 移除）。 */
  runningIds: ReadonlySet<string>;
  /** App 的停止入口：宿主回 stopped:false 时由 App 清掉调用前的在途快照。 */
  onStopAutomation?: (automationId: string) => Promise<{ stopped: boolean }>;
  /**
   * App 下发的一次性入口意图：create=自动打开该项目的创建表单（待配置）；focus=切到「任务」tab。
   * Task 13：composer 命中自然语言调度短语时，create 意图额外带 schedule/prompt 预填（同 applyTemplate 的一次性赋值语义）。
   */
  enterIntent?: {
    mode: "create" | "focus";
    /** create 一律为 null（表单默认自动建同名项目）；focus 允许无归属任务。 */
    projectId: string | null;
    schedule?: AutomationSchedule;
    prompt?: string;
  } | null;
  /** enterIntent 被消费后通知 App 清空，避免重复触发。 */
  onEnterIntentConsumed?: () => void;
  onChanged: () => void;
  /**
   * review finding 5：composer 自然语言拦截创建的任务真正落地后，通知 App 清空对应草稿
   * （App 侧不再在拦截当时清空草稿——那样一旦用户取消/关闭创建表单，草稿就无处还原）。
   * 手动点「＋新建任务」创建成功也会触发（此时 App 侧草稿本就为空或与本次创建无关，清空无害）。
   */
  onAutomationCreated?: () => void;
  /** 手动运行把工作区热切换到任务所属目录后通知 App 对齐界面。 */
  onWorkspaceAligned?: (workspaceRoot: string) => void;
  /**
   * 运行记录删除成功后通知 App 关闭该会话的运行对话标签（规格 §6；默认对话标签不受影响）。
   * 带上任务 id 与被删运行的 startedAt：App 抑制该条及更早的会话，不能挡住更新运行的重建。
   */
  onRunDeleted?: (sessionId: string, automationId: string, startedAt: number) => void;
  /** Task 10：保持系统唤醒设置值（与账户页共用同一持久化字段）。 */
  keepAwake: boolean;
  onToggleKeepAwake: (next: boolean) => void;
  /** Task 11：missed 启动横幅展示态，由 App 依据本次会话收到的 automation/missed 事件数计算。 */
  missedBanner: { visible: boolean; count: number };
  onDismissMissedBanner: () => void;
};

type Tab = "tasks" | "runs";
type Editing =
  | {
      mode: "create";
      /** 创建表单归属下拉的初始值：所有入口一律传 null（默认自动建同名项目）。 */
      projectId: string | null;
      /** Task 13：composer 命中自然语言调度短语时的预填（一次性赋值，用户仍可改动任意字段）。 */
      schedule?: AutomationSchedule;
      prompt?: string;
    }
  | { mode: "edit"; automation: AutomationInfo };

type RunStatus = NonNullable<RunSummary["status"]>;

/** 运行状态五态映射：label 为行内文案，className 复用既有 ok/err 色调，color 供无 CSS 的新态内联着色。 */
const RUN_STATUS_META: Record<RunStatus, { label: string; className?: "ok" | "err"; color?: string }> = {
  ok: { label: "成功", className: "ok" },
  error: { label: "失败", className: "err" },
  missed: { label: "已错过", color: "var(--warning)" },
  timeout: { label: "超时", color: "var(--warning)" },
  cancelled: { label: "已取消", color: "var(--text-muted)" },
};

/** 旧记录无 status 字段：按 ok 布尔回填。 */
function runStatusOf(run: RunSummary): RunStatus {
  return run.status ?? (run.ok ? "ok" : "error");
}

const DOW_LABELS = ["日", "一", "二", "三", "四", "五", "六"];
const SCHEDULE_KIND_OPTIONS: { value: AutomationSchedule["kind"]; label: string }[] = [
  { value: "manual", label: "手动" },
  { value: "once", label: "单次" },
  { value: "interval", label: "每隔几分钟" },
  { value: "hourly", label: "每小时" },
  { value: "daily", label: "每天" },
  { value: "weekly", label: "每周" },
  { value: "monthly", label: "每月" },
  { value: "cron", label: "自定义（cron）" },
];

/** 自动化页：顶部「任务 / 运行记录」两 tab，跨项目全局视图（无项目选择器）；仅展示自动化任务，子任务仍在项目卡片内。 */
export default function AutomationsView({
  projects,
  automations,
  runs,
  tasks,
  onOpenRunTask,
  runningIds,
  onStopAutomation,
  enterIntent,
  onEnterIntentConsumed,
  onChanged,
  onAutomationCreated,
  onWorkspaceAligned,
  onRunDeleted,
  keepAwake,
  onToggleKeepAwake,
  missedBanner,
  onDismissMissedBanner,
}: Props) {
  // 注意:Props 里的 activeProjectId 不再用于创建归属(创建一律以 null 进表单，默认自动建同名项目),仅为兼容 App 调用保留。
  const [tab, setTab] = useState<Tab>("tasks");
  const [editing, setEditing] = useState<Editing | null>(null);
  const [confirming, setConfirming] = useState<AutomationInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // App 下发的一次性入口：「新建任务」选择器直接开创建表单。消费后通知 App 清除。
  useEffect(() => {
    if (!enterIntent) return;
    setTab("tasks");
    if (enterIntent.mode === "create") {
      setEditing({
        mode: "create",
        projectId: enterIntent.projectId,
        schedule: enterIntent.schedule,
        prompt: enterIntent.prompt,
      });
    }
    onEnterIntentConsumed?.();
  }, [enterIntent, onEnterIntentConsumed]);

  // 项目选择器已移除（2026-09-10）：任务 / 运行记录均为跨项目全局视图。
  // 设计 §3.3.3：新建任务一律以 null 进表单，由表单默认「自动创建同名项目」，也可改选已有项目。
  const projectNameOf = useMemo(() => {
    const names = new Map(projects.map((project) => [project.id, project.name]));
    return (id: string | null) => (id ? (names.get(id) ?? "") : "");
  }, [projects]);

  async function toggleEnabled(automation: AutomationInfo) {
    setBusy(true);
    setError("");
    try {
      await updateAutomation(automation.id, { enabled: !automation.enabled });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function run(automation: AutomationInfo) {
    setError("");
    try {
      const started = await runAutomation(automation.id);
      if (!started.queued) {
        // 手动运行没有补跑队列：准入跳过时宿主不会启动这次运行，界面必须说明并留在原工作区。
        if (started.waiting) {
          setError(
            started.reason === "cap-full"
              ? "已达到同时进行的任务数上限，本次手动运行未开始。"
              : "同一项目根上已有任务在运行，本次手动运行未开始。",
          );
        }
        return;
      }
      if (started.workspaceRoot) onWorkspaceAligned?.(started.workspaceRoot);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  /**
   * 停止任务的在途轮（规格 §8）。stopped:false 表示调用时已无在途条目（竞态），
   * 同样刷新——以宿主读数收敛按钮文案，不把它当失败。
   */
  async function stop(automation: AutomationInfo): Promise<boolean> {
    setError("");
    try {
      const requestStop = onStopAutomation ?? stopAutomation;
      await requestStop(automation.id);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      onChanged();
    }
  }

  async function submitRemove() {
    if (!confirming) return;
    setBusy(true);
    setError("");
    try {
      const removed = await removeAutomation(confirming.id);
      setConfirming(null);
      onChanged();
      // 记录已删、结果文件残余仍要如实告知（规格 §9），不能静默成功。
      setError(artifactCleanupNotice(removed.artifactCleanup));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page-view">
      {missedBanner.visible ? (
        <div className="banner warn missed-banner">
          <span>有 {missedBanner.count} 次运行被错过</span>
          <button type="button" className="side-action" onClick={onDismissMissedBanner}>
            知道了
          </button>
        </div>
      ) : null}
      <div className="page-head">
        <h1>自动化</h1>
        <span className="hint-text">定时或手动驱动的自动化任务</span>
        <span className="composer-spacer" />
        <span className="keep-awake-toggle" title="存在启用中的定时任务时阻止系统睡眠">
          <span className="hint-text">保持系统唤醒</span>
          <button
            type="button"
            className={keepAwake ? "switch on" : "switch"}
            role="switch"
            aria-checked={keepAwake}
            aria-label={keepAwake ? "关闭保持系统唤醒" : "开启保持系统唤醒"}
            onClick={() => onToggleKeepAwake(!keepAwake)}
          >
            <span className="knob" />
          </button>
        </span>
      </div>

      <div className="page-tools">
        <div className="seg automation-tabs" role="tablist" aria-label="自动化视图">
          <button type="button" role="tab" aria-selected={tab === "tasks"} className={tab === "tasks" ? "on" : ""} onClick={() => setTab("tasks")}>
            任务
          </button>
          <button type="button" role="tab" aria-selected={tab === "runs"} className={tab === "runs" ? "on" : ""} onClick={() => setTab("runs")}>
            运行记录
          </button>
        </div>
        <span className="composer-spacer" />
        {tab === "tasks" ? (
          <button
            type="button"
            className="btn-dark"
            onClick={() => setEditing({ mode: "create", projectId: null })}
          >
            ＋ 新建任务
          </button>
        ) : null}
      </div>

      {error ? <p className="banner error" style={{ borderRadius: 8, marginBottom: 12 }}>{error}</p> : null}

      {tab === "tasks" ? (
        // issue #2：任务不再要求项目归属,零项目也直接展示列表/空态,创建入口始终可用。
        automations.length === 0 ? (
          <div className="empty-state">
            <div>
              <div className="art">
                <svg viewBox="0 0 48 48" width={64} height={64} fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" aria-hidden>
                  <title>任务</title>
                  <circle cx="24" cy="24" r="18" />
                  <path d="M24 14v10l7 4" />
                </svg>
              </div>
              <p>还没有自动化任务</p>
              <p className="sub">创建一个定时对话或脚本任务，让 HuaAnWork 按计划自动执行</p>
            </div>
          </div>
        ) : (
          <div className="automation-list">
            {automations.map((automation) => (
              <AutomationRow
                key={automation.id}
                automation={automation}
                projectName={projectNameOf(automation.projectId)}
                runs={runs[automation.id] ?? []}
                running={runningIds.has(automation.id)}
                busy={busy}
                onToggle={() => void toggleEnabled(automation)}
                onRun={() => void run(automation)}
                onStop={() => stop(automation)}
                onEdit={() => setEditing({ mode: "edit", automation })}
                onRemove={() => setConfirming(automation)}
              />
            ))}
          </div>
        )
      ) : (
        <RunsPanel
          automations={automations}
          tasks={tasks}
          onOpenRunTask={onOpenRunTask}
          onChanged={onChanged}
          onRunDeleted={onRunDeleted}
        />
      )}

      {editing ? (
        <AutomationFormModal
          editing={editing}
          projects={projects}
          running={editing.mode === "edit" && runningIds.has(editing.automation.id)}
          onClose={() => setEditing(null)}
          onChanged={onChanged}
          onCreated={onAutomationCreated}
          onDone={() => {
            setEditing(null);
            onChanged();
          }}
        />
      ) : null}

      {confirming ? (
        <div className="settings-overlay" role="dialog" aria-label="删除任务确认">
          <div className="confirm-modal">
            <h3>删除任务</h3>
            <p className="hint" style={{ margin: 0, fontWeight: 600 }}>
              {confirming.name}
            </p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              任务及其运行历史将被移除，此操作无法撤销。确定删除吗？
            </p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" disabled={busy} onClick={() => setConfirming(null)}>
                取消
              </button>
              <button type="button" className="btn danger" disabled={busy} onClick={() => void submitRemove()}>
                {busy ? "删除中…" : "删除"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AutomationRow({
  automation,
  projectName,
  runs,
  running,
  busy,
  onToggle,
  onRun,
  onStop,
  onEdit,
  onRemove,
}: {
  automation: AutomationInfo;
  /** 跨项目全局列表（2026-09-10 移除项目选择器）需要行内归属标识。 */
  projectName: string;
  runs: RunSummary[];
  running: boolean;
  busy: boolean;
  onToggle: () => void;
  onRun: () => void;
  onStop: () => Promise<boolean>;
  onEdit: () => void;
  onRemove: () => void;
}) {
  /** 停止请求在飞：state 管按钮禁用与文案，ref 管同一批事件里的第二次点击（同 M26 P2-3）。 */
  const [stopping, setStopping] = useState(false);
  /** 停止已被宿主接受：在 run-end 清掉 running 之前保持禁用，避免二次停止。 */
  const [stopRequested, setStopRequested] = useState(false);
  const stopInFlight = useRef(false);

  useEffect(() => {
    if (!running) {
      setStopping(false);
      setStopRequested(false);
    }
  }, [running]);

  async function handleStop() {
    if (stopInFlight.current || stopRequested) return;
    stopInFlight.current = true;
    setStopping(true);
    try {
      setStopRequested(await onStop());
    } finally {
      stopInFlight.current = false;
      setStopping(false);
    }
  }

  const stopPending = stopping || (stopRequested && running);

  return (
    <div className="automation-row">
      <div className="automation-main">
        <div className="automation-info">
          <div className="automation-title">
            <span className="automation-name">{automation.name}</span>
            {projectName ? <span className="automation-chip">{projectName}</span> : null}
            <span className="automation-chip">{automation.kind === "agent" ? "定时对话" : "脚本"}</span>
            {!automation.enabled ? <span className="automation-chip off">已停用</span> : null}
          </div>
          <span className="automation-meta">
            {describeSchedule(automation.schedule)} · {lastRunLabel(automation, running, runs)}
            {automation.kind === "agent" && automation.prompt ? ` · ${automation.prompt.slice(0, 40)}` : ""}
            {automation.kind === "script" && automation.command ? ` · ${automation.command.slice(0, 40)}` : ""}
          </span>
        </div>
        <div className="automation-actions">
          <button
            type="button"
            className={automation.enabled ? "switch on" : "switch"}
            role="switch"
            aria-checked={automation.enabled}
            aria-label={automation.enabled ? "停用任务" : "启用任务"}
            disabled={busy}
            onClick={onToggle}
          >
            <span className="knob" />
          </button>
          {running ? (
            <button type="button" className="side-action" disabled={stopPending} onClick={() => void handleStop()}>
              {stopPending ? "停止中…" : "停止"}
            </button>
          ) : (
            <button type="button" className="side-action" onClick={onRun}>
              立即运行
            </button>
          )}
          <button type="button" className="side-action" onClick={onEdit}>
            编辑
          </button>
          <button type="button" className="side-action danger" onClick={onRemove}>
            删除
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * 「上次」文案（规格 §8 末段）：时刻与状态词仍读注册表；只有已加载运行记录里
 * startedAt 最新的一条是 cancelled 时，状态词改说「已取消」。missed/timeout 不连带。
 */
export function lastRunLabel(automation: AutomationInfo, running: boolean, runs: RunSummary[]): string {
  if (running) return "运行中";
  if (!automation.lastRunAt) return "从未运行";
  const status = automation.lastStatus === "ok" ? "成功" : automation.lastStatus === "error" ? "失败" : "";
  const latest = latestRun(runs);
  const word = latest !== undefined && runStatusOf(latest) === "cancelled" ? "已取消" : status;
  return `上次 ${formatRunTime(automation.lastRunAt)}${word ? ` · ${word}` : ""}`;
}

/** startedAt 最大的一条运行记录；同刻取先出现的那条（文件本身按追加顺序）。 */
function latestRun(runs: RunSummary[]): RunSummary | undefined {
  let latest: RunSummary | undefined;
  for (const run of runs) {
    if (!latest || run.startedAt > latest.startedAt) latest = run;
  }
  return latest;
}

/** 「运行记录」tab：吃 automation.runs 全量运行，支持状态筛选与按日分组；taskId 能解析到现存 Task 的行跳到该历史任务，旧记录仍只读点开会话详情（任务行不再展开历史，规格 §7.1）。 */
function RunsPanel({
  automations,
  tasks,
  onOpenRunTask,
  onChanged,
  onRunDeleted,
}: {
  automations: AutomationInfo[];
  tasks: TaskInfo[];
  onOpenRunTask: (task: TaskInfo) => void;
  onChanged: () => void;
  onRunDeleted?: (sessionId: string, automationId: string, startedAt: number) => void;
}) {
  const [fullRuns, setFullRuns] = useState<Record<string, RunSummary[]>>({});
  const [statusFilter, setStatusFilter] = useState<"all" | RunStatus>("all");
  const [pruning, setPruning] = useState(false);
  const [pruneConfirm, setPruneConfirm] = useState(false);
  const [notice, setNotice] = useState("");
  /** 点开的运行会话详情（HistoryDetailPane 只读渲染，含原始日志切换）。 */
  const [detail, setDetail] = useState<SessionLogView | null>(null);
  const [opening, setOpening] = useState(false);
  /** 待确认删除的运行记录（连同所属任务一起带出，避免确认时再查一次）。 */
  const [pendingDelete, setPendingDelete] = useState<{ automation: AutomationInfo; run: RunSummary } | null>(null);
  /** 在飞守卫（M26 P2-3 的连点教训）：不能只靠按钮 disabled，函数体必须自己早退。 */
  const [deletingRunId, setDeletingRunId] = useState<string | null>(null);
  /** 同步在飞锁：state 要等一次渲染，同一批事件里的第二次点击看不见它。 */
  const deleteInFlight = useRef(false);
  const [deleteError, setDeleteError] = useState("");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        automations.map(async (automation) => {
          try {
            return [automation.id, (await automationRuns(automation.id)).runs] as const;
          } catch {
            return [automation.id, []] as const;
          }
        }),
      );
      if (!cancelled) setFullRuns(Object.fromEntries(entries));
    })();
    return () => {
      cancelled = true;
    };
  }, [automations]);

  const rows = useMemo(() => {
    const merged: { automation: AutomationInfo; run: RunSummary }[] = [];
    for (const automation of automations) {
      for (const run of fullRuns[automation.id] ?? []) {
        if (statusFilter !== "all" && runStatusOf(run) !== statusFilter) continue;
        merged.push({ automation, run });
      }
    }
    merged.sort((a, b) => b.run.startedAt - a.run.startedAt);
    return merged;
  }, [automations, fullRuns, statusFilter]);

  /** 按日分组（spec Phase 3 仅要求 day 粒度）：组内保持 startedAt 倒序。 */
  const dayGroups = useMemo(() => {
    const groups: { key: string; label: string; rows: { automation: AutomationInfo; run: RunSummary }[] }[] = [];
    const index = new Map<string, (typeof groups)[number]>();
    for (const row of rows) {
      const day = new Date(row.run.startedAt);
      const key = day.toDateString();
      let group = index.get(key);
      if (!group) {
        group = { key, label: runDayLabel(day), rows: [] };
        index.set(key, group);
        groups.push(group);
      }
      group.rows.push(row);
    }
    return groups;
  }, [rows]);

  /** 点开一行：按 run.sessionId 经 session.open 拉取完整会话与工具轨迹。 */
  async function openRunSession(automation: AutomationInfo, run: RunSummary) {
    if (!run.sessionId || opening) return;
    setOpening(true);
    try {
      const opened = await rpcCall<{
        header?: Record<string, unknown>;
        log?: string;
        records?: SessionDetailRecord[];
        summary?: { title?: string; createdAt?: number; lastTime?: number; cwd?: string; messageCount?: number; turnCount?: number };
      }>("session.open", { sessionId: run.sessionId });
      const summary = opened.summary ?? {};
      setDetail({
        sessionId: run.sessionId,
        title: typeof summary.title === "string" && summary.title ? summary.title : `${automation.name} · ${formatRunTime(run.startedAt)}`,
        log: opened.log ?? "",
        records: Array.isArray(opened.records) ? opened.records : [],
        createdAt: typeof summary.createdAt === "number" ? summary.createdAt : undefined,
        lastTime: typeof summary.lastTime === "number" ? summary.lastTime : undefined,
        cwd: typeof summary.cwd === "string" ? summary.cwd : undefined,
        messageCount: typeof summary.messageCount === "number" ? summary.messageCount : undefined,
        turnCount: typeof summary.turnCount === "number" ? summary.turnCount : undefined,
      });
    } catch (error) {
      setDetail({
        sessionId: run.sessionId,
        title: `${automation.name} · ${formatRunTime(run.startedAt)}`,
        log: "",
        records: [],
        error: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setOpening(false);
    }
  }

  /** 刷新单个任务的运行记录（删除成功后再向宿主要一次权威列表）。 */
  async function reloadRuns(automationId: string) {
    try {
      const listed = await automationRuns(automationId);
      setFullRuns((prev) => ({ ...prev, [automationId]: listed.runs ?? [] }));
    } catch {
      // 宿主已经删掉记录；刷新失败时保留本地乐观删除后的列表，下次进入本 tab 会重新拉取。
    }
  }

  async function submitDeleteRun() {
    // 在飞守卫：确认框里的连点不能发第二次 RPC（按钮 disabled 只是第二道防线）。
    if (!pendingDelete || deleteInFlight.current) return;
    const { automation, run } = pendingDelete;
    deleteInFlight.current = true;
    setDeletingRunId(run.runId);
    setDeleteError("");
    setNotice("");
    try {
      // sessionDirRemoved 恒为 true：宿主目录删除失败会抛错走 catch（Run 保留可重试），
      // 不会以 false 成功返回。字段仍留在删除响应类型里（brief 钉住的契约），界面不再分支。
      const deleted = await deleteAutomationRun(automation.id, run.runId);
      setPendingDelete(null);
      // 先乐观移除：宿主列表回来之前这一行就已消失；随后用宿主读数覆盖。
      setFullRuns((prev) => ({
        ...prev,
        [automation.id]: (prev[automation.id] ?? []).filter((item) => item.runId !== run.runId),
      }));
      if (run.sessionId && detail?.sessionId === run.sessionId) setDetail(null);
      if (run.sessionId) onRunDeleted?.(run.sessionId, automation.id, run.startedAt);
      // 记录已删、结果文件残余仍要如实告知（规格 §9），不能静默成功。
      setDeleteError(artifactCleanupNotice(deleted.artifactCleanup));
      void reloadRuns(automation.id);
      onChanged();
    } catch (err) {
      // 「运行中的记录不能删除」等错误：列表保持原样，关掉确认框并把原文露出来。
      setPendingDelete(null);
      setDeleteError(err instanceof Error ? err.message : String(err));
    } finally {
      deleteInFlight.current = false;
      setDeletingRunId(null);
    }
  }

  async function prune() {
    setPruning(true);
    setNotice("");
    try {
      const { removed, tasksRemoved, failed, artifactCleanup } = await pruneAutomationSessions();
      const done = `已清理 ${removed} 个历史运行会话${tasksRemoved > 0 ? `、${tasksRemoved} 个运行子任务` : ""}`;
      const failedNote = failed.length === 0
        ? ""
        : `；${failed.length} 项未能清理（${failed.join("、")}），可再次清理重试`;
      // 结果文件残余追加在成功文案之后（规格 §9），不静默成功。
      const cleanupNote = artifactCleanupNotice(artifactCleanup);
      setNotice(`${done}${failedNote}${cleanupNote ? `；${cleanupNote}` : ""}`);
      setPruneConfirm(false);
      // 部分成功也要刷新：已删的会话/子任务必须从标签和任务区消失，失败项仍可重试。
      onChanged();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setPruning(false);
    }
  }

  if (detail) {
    // 只读 drill-down：不提供「继续此会话」（运行会话恢复会劫持主对话流），返回回到列表。
    return <HistoryDetailPane view={detail} busy={opening} canResume={false} onResume={() => undefined} onClose={() => setDetail(null)} />;
  }

  return (
    <div>
      <div className="page-tools" style={{ marginBottom: 10 }}>
        <select
          className="project-select"
          value={statusFilter}
          aria-label="按状态筛选"
          onChange={(event) => setStatusFilter(event.target.value as "all" | RunStatus)}
        >
          <option value="all">全部状态</option>
          <option value="ok">成功</option>
          <option value="error">失败</option>
          <option value="missed">已错过</option>
          <option value="timeout">超时</option>
          <option value="cancelled">已取消</option>
        </select>
        <span className="composer-spacer" />
        {pruneConfirm ? (
          <>
            <span className="muted" style={{ fontSize: 12 }}>
              将删除每个任务最近 20 条运行之外的会话目录及其运行子任务，确定？
            </span>
            <button type="button" className="btn danger" disabled={pruning} onClick={() => void prune()}>
              {pruning ? "清理中…" : "确认清理"}
            </button>
            <button type="button" className="btn" disabled={pruning} onClick={() => setPruneConfirm(false)}>
              取消
            </button>
          </>
        ) : (
          <button type="button" className="side-action" onClick={() => setPruneConfirm(true)}>
            清理历史运行会话
          </button>
        )}
      </div>
      {notice ? <p className="muted" style={{ margin: "0 0 8px", fontSize: 12 }}>{notice}</p> : null}
      {deleteError ? (
        <p className="banner error" style={{ borderRadius: 8, margin: "0 0 8px" }}>
          {deleteError}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <p className="automation-runs-empty">没有匹配的运行记录</p>
      ) : (
        <ul className="automation-runs">
          {dayGroups.map((group) => (
            <Fragment key={group.key}>
              <li className="run-day" aria-hidden>
                {group.label}
              </li>
              {group.rows.map(({ automation, run }) => {
                const meta = RUN_STATUS_META[runStatusOf(run)];
                const seconds = typeof run.durationMs === "number" ? ` · ${Math.round(run.durationMs / 1000)}s` : "";
                const catchup = run.trigger === "catchup" && run.coalescedCount ? ` · 补跑×${run.coalescedCount}` : "";
                // 跳转目标由 Run 与 Task 的历史关联决定（规格 §8），不按自动化当前项目猜。
                const navigation = resolveAutomationRunNavigation(automation, run, tasks);
                const head = (
                  <>
                    <span className="run-time">{formatRunTime(run.startedAt)}</span>
                    <span className="run-status" style={meta.color ? { color: meta.color } : undefined}>
                      {meta.label}
                    </span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {automation.name}
                      {seconds}
                      {catchup}
                    </span>
                  </>
                );
                return (
                  <li key={run.runId} className={meta.className ?? ""} data-run-id={run.runId}>
                    {navigation.kind === "task" ? (
                      <button
                        type="button"
                        className="run-row-btn"
                        title={`打开子任务：${navigation.task.name}`}
                        onClick={() => onOpenRunTask(navigation.task)}
                      >
                        {head}
                      </button>
                    ) : navigation.kind === "legacy" ? (
                      <button
                        type="button"
                        className="run-row-btn"
                        title="查看完整会话与工具轨迹"
                        onClick={() => void openRunSession(automation, run)}
                      >
                        {head}
                      </button>
                    ) : (
                      <span className="run-row-static" title={navigation.reason}>
                        {head}
                        <span className="run-unavailable">{navigation.reason}</span>
                      </span>
                    )}
                    <button
                      type="button"
                      className="side-action danger run-delete"
                      aria-label={`删除 ${automation.name} 在 ${formatRunTime(run.startedAt)} 的运行记录`}
                      disabled={deletingRunId !== null}
                      onClick={() => {
                        setDeleteError("");
                        setPendingDelete({ automation, run });
                      }}
                    >
                      删除
                    </button>
                  </li>
                );
              })}
            </Fragment>
          ))}
        </ul>
      )}

      {pendingDelete ? (
        <div className="settings-overlay" role="dialog" aria-label="删除运行记录确认">
          <div className="confirm-modal">
            <h3>删除运行记录</h3>
            <p className="hint" style={{ margin: 0, fontWeight: 600 }}>
              {pendingDelete.automation.name} · {formatRunTime(pendingDelete.run.startedAt)}
            </p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              {pendingDelete.run.sessionId
                ? "这条运行记录及其会话目录将被一并删除，此操作无法撤销。确定删除吗？"
                : "这条运行记录将被删除，此操作无法撤销。确定删除吗？"}
            </p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn"
                disabled={deletingRunId !== null}
                onClick={() => setPendingDelete(null)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={deletingRunId !== null}
                onClick={() => void submitDeleteRun()}
              >
                {deletingRunId === pendingDelete.run.runId ? "删除中…" : "删除"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 按日分组标题：今天 / 昨天 / M月D日（跨年补年份）。 */
function runDayLabel(day: Date): string {
  const now = new Date();
  if (day.toDateString() === now.toDateString()) return "今天";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (day.toDateString() === yesterday.toDateString()) return "昨天";
  const label = `${day.getMonth() + 1}月${day.getDate()}日`;
  return day.getFullYear() === now.getFullYear() ? label : `${day.getFullYear()}年${label}`;
}

/** epoch ms → datetime-local 输入值（本地墙钟，与 sidecar 的本地时区语义一致）。 */
function toLocalInput(ts: number): string {
  const date = new Date(ts);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** cron 实时预览：合法给中文描述，非法给 sidecar 同款报错文案（提交时仍由后端校验兜底）。 */
function cronPreview(expr: string): string {
  try {
    return `预览：${humanizeCronText(expr)}`;
  } catch (error) {
    return `表达式无效：${error instanceof Error ? error.message : String(error)}`;
  }
}

/** 新建 / 编辑任务模态。提交与校验主要依赖 sidecar，错误信息回显在模态内。 */
function AutomationFormModal({
  editing,
  projects,
  running = false,
  onClose,
  onChanged,
  onCreated,
  onDone,
}: {
  editing: Editing;
  /** 归属项目下拉的数据源（创建时默认自动建同名项目，编辑时可改绑）。 */
  projects: ProjectInfo[];
  /** 编辑对象的任务正在运行：归属项目下拉锁住（改绑要在不跑的时候做）。 */
  running?: boolean;
  onClose: () => void;
  onChanged: () => void;
  /** review finding 5：仅在 create 分支真正创建成功后调用一次，通知 App 侧清空对应的 composer 草稿。 */
  onCreated?: () => void;
  onDone: () => void;
}) {
  const source = editing.mode === "edit" ? editing.automation : null;
  // Task 13：composer 命中自然语言调度短语时的一次性预填（同 applyTemplate 语义，仅创建模式生效，用户仍可改动任意字段）。
  const prefillSchedule = editing.mode === "create" ? editing.schedule : undefined;
  const prefillPrompt = editing.mode === "create" ? editing.prompt : undefined;
  const [name, setName] = useState(source?.name ?? "");
  // 归属项目显式选择：创建态默认 null（宿主自动建同名项目），编辑态以当前归属为初值并在保存时改绑。
  const [bindProjectId, setBindProjectId] = useState<string | null>(
    editing.mode === "create" ? editing.projectId : (source?.projectId ?? null),
  );
  const [kind, setKind] = useState<"agent" | "script">(source?.kind ?? "agent");
  const [scheduleKind, setScheduleKind] = useState<AutomationSchedule["kind"]>(
    source?.schedule.kind ?? prefillSchedule?.kind ?? "manual",
  );
  const [onceAt, setOnceAt] = useState(
    source?.schedule.kind === "once"
      ? toLocalInput(source.schedule.at)
      : prefillSchedule?.kind === "once"
        ? toLocalInput(prefillSchedule.at)
        : "",
  );
  const [minutes, setMinutes] = useState(
    source?.schedule.kind === "interval"
      ? String(source.schedule.minutes)
      : prefillSchedule?.kind === "interval"
        ? String(prefillSchedule.minutes)
        : "30",
  );
  const [hourlyMinute, setHourlyMinute] = useState(
    source?.schedule.kind === "hourly"
      ? String(source.schedule.minute)
      : prefillSchedule?.kind === "hourly"
        ? String(prefillSchedule.minute)
        : "0",
  );
  const [dailyTime, setDailyTime] = useState(
    source?.schedule.kind === "daily"
      ? source.schedule.time
      : prefillSchedule?.kind === "daily"
        ? prefillSchedule.time
        : "09:00",
  );
  const [weeklyDays, setWeeklyDays] = useState<number[]>(
    source?.schedule.kind === "weekly"
      ? [...source.schedule.days]
      : prefillSchedule?.kind === "weekly"
        ? [...prefillSchedule.days]
        : [],
  );
  const [weeklyTime, setWeeklyTime] = useState(
    source?.schedule.kind === "weekly"
      ? source.schedule.time
      : prefillSchedule?.kind === "weekly"
        ? prefillSchedule.time
        : "09:00",
  );
  const [monthlyDates, setMonthlyDates] = useState<number[]>(
    source?.schedule.kind === "monthly"
      ? [...source.schedule.dates]
      : prefillSchedule?.kind === "monthly"
        ? [...prefillSchedule.dates]
        : [],
  );
  const [monthlyTime, setMonthlyTime] = useState(
    source?.schedule.kind === "monthly"
      ? source.schedule.time
      : prefillSchedule?.kind === "monthly"
        ? prefillSchedule.time
        : "09:00",
  );
  const [cronExpr, setCronExpr] = useState(
    source?.schedule.kind === "cron"
      ? source.schedule.expr
      : prefillSchedule?.kind === "cron"
        ? prefillSchedule.expr
        : "",
  );
  const [expiresAt, setExpiresAt] = useState(source?.expiresAt ? toLocalInput(source.expiresAt) : "");
  const [missedPolicy, setMissedPolicy] = useState<"skip" | "run-once">(source?.missedPolicy ?? "skip");
  const [taskShape, setTaskShape] = useState<"independent" | "merged">(source?.taskShape ?? "independent");
  // Phase 2：无人值守授权（方案 A）。默认关闭；开启时套只读+写/编辑的默认白名单，
  // bash/pwsh 需用户显式勾选（UNATTENDED_DEFAULT_ALLOW 之外的唯一可选项）。
  const [unattendedEnabled, setUnattendedEnabled] = useState(source?.unattended?.enabled ?? false);
  const [unattendedShell, setUnattendedShell] = useState(
    (source?.unattended?.allow ?? []).some((tool) => tool === "bash" || tool === "pwsh"),
  );
  const [prompt, setPrompt] = useState(source?.prompt ?? prefillPrompt ?? "");
  const [command, setCommand] = useState(source?.command ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** undefined=尚未提交；number|null=已提交，值为后端算好的 nextRunAt（null=无后续触发）。 */
  const [savedNextRun, setSavedNextRun] = useState<number | null | undefined>(undefined);

  // Task 12：内置任务模板——仅创建模式加载，选中只预填字段（不调用 automation.create）；
  // 用户此后改动任意字段都保留（选模板不是受控绑定，只是一次性赋值）。
  const [templates, setTemplates] = useState<AutomationTemplate[]>([]);
  const [templateChoice, setTemplateChoice] = useState("");
  useEffect(() => {
    if (editing.mode !== "create") return;
    let active = true;
    listAutomationTemplates()
      .then(({ templates: list }) => {
        if (active) setTemplates(list);
      })
      .catch(() => {
        // 模板加载失败不阻塞创建：静默降级为「不使用模板」。
      });
    return () => {
      active = false;
    };
  }, [editing.mode]);

  function applyTemplate(template: AutomationTemplate) {
    setName(template.name);
    setKind(template.kind);
    setScheduleKind(template.schedule.kind);
    if (template.schedule.kind === "once") setOnceAt(toLocalInput(template.schedule.at));
    if (template.schedule.kind === "interval") setMinutes(String(template.schedule.minutes));
    if (template.schedule.kind === "hourly") setHourlyMinute(String(template.schedule.minute));
    if (template.schedule.kind === "daily") setDailyTime(template.schedule.time);
    if (template.schedule.kind === "weekly") {
      setWeeklyDays([...template.schedule.days]);
      setWeeklyTime(template.schedule.time);
    }
    if (template.schedule.kind === "monthly") {
      setMonthlyDates([...template.schedule.dates]);
      setMonthlyTime(template.schedule.time);
    }
    if (template.schedule.kind === "cron") setCronExpr(template.schedule.expr);
    if (template.kind === "agent") setPrompt(template.prompt ?? "");
    else setCommand(template.command ?? "");
  }

  const availableTemplates = templates;

  /**
   * Phase 2 白名单：创建时用默认基础列表（只读 + 写/编辑）；编辑时以已存的 `source.unattended.allow`
   * 为基底（review finding 3：不能用硬编码默认列表冲掉用户此前收窄过的列表），只按 shell 勾选框
   * 增删 bash/pwsh。sidecar 侧仍会按 UNATTENDED_TOOL_NAMES 二次过滤。
   */
  function buildUnattendedAllow(): string[] {
    return computeUnattendedAllow({ storedAllow: source?.unattended?.allow, shellChecked: unattendedShell });
  }

  function toggleDay(day: number) {
    setWeeklyDays((prev) => (prev.includes(day) ? prev.filter((item) => item !== day) : [...prev, day]));
  }

  function toggleDate(date: number) {
    setMonthlyDates((prev) => (prev.includes(date) ? prev.filter((item) => item !== date) : [...prev, date]));
  }

  function buildSchedule(): AutomationSchedule {
    switch (scheduleKind) {
      case "once":
        return { kind: "once", at: new Date(onceAt).getTime() };
      case "interval":
        return { kind: "interval", minutes: Math.max(1, Math.floor(Number(minutes) || 1)) };
      case "hourly":
        return { kind: "hourly", minute: Math.min(59, Math.max(0, Math.floor(Number(hourlyMinute) || 0))) };
      case "daily":
        return { kind: "daily", time: dailyTime };
      case "weekly":
        return { kind: "weekly", days: [...weeklyDays].sort((a, b) => a - b), time: weeklyTime };
      case "monthly":
        return { kind: "monthly", dates: [...monthlyDates].sort((a, b) => a - b), time: monthlyTime };
      case "cron":
        return { kind: "cron", expr: cronExpr.trim() };
      default:
        return { kind: "manual" };
    }
  }

  async function submit() {
    setBusy(true);
    setError("");
    try {
      const schedule = buildSchedule();
      if (editing.mode === "create") {
        const { automation } = await createAutomation({
          projectId: bindProjectId,
          name: name.trim(),
          kind,
          schedule,
          // create 用 undefined 表示不设置（与 sidecar 白名单配对）。
          prompt: kind === "agent" ? prompt.trim() : undefined,
          command: kind === "script" ? command.trim() : undefined,
          expiresAt: expiresAt ? new Date(expiresAt).getTime() : undefined,
          missedPolicy,
          taskShape,
          ...(unattendedEnabled
            ? { unattended: { enabled: true, allow: buildUnattendedAllow() } }
            : {}),
        });
        setSavedNextRun(automation.nextRunAt ?? null);
        onCreated?.();
      } else {
        const { automation } = await updateAutomation(editing.automation.id, {
          name: name.trim(),
          kind,
          schedule,
          // update 用 "" 清空可空字段（与 sidecar 白名单 patch 配对）。
          prompt: kind === "agent" ? prompt.trim() : "",
          command: kind === "script" ? command.trim() : "",
          expiresAt: expiresAt ? new Date(expiresAt).getTime() : "",
          missedPolicy,
          taskShape,
          unattended: unattendedEnabled ? { enabled: true, allow: buildUnattendedAllow() } : "",
          // 设计 §3.3.3：只有真的改绑才把 projectId 放进补丁（null 不可回写，见 AutomationPatch）。
          ...(bindProjectId !== null && bindProjectId !== editing.automation.projectId
            ? { projectId: bindProjectId }
            : {}),
        });
        setSavedNextRun(automation.nextRunAt ?? null);
      }
      // 保存已成功（create 与 update 同路径）：列表立即刷新，saved 态下点「关闭」也不会看到旧列表。
      onChanged();
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  const scheduleValid =
    scheduleKind === "manual" ||
    scheduleKind === "interval" ||
    scheduleKind === "hourly" ||
    scheduleKind === "daily" ||
    (scheduleKind === "once" && onceAt !== "" && new Date(onceAt).getTime() > Date.now()) ||
    (scheduleKind === "weekly" && weeklyDays.length > 0) ||
    (scheduleKind === "monthly" && monthlyDates.length > 0) ||
    (scheduleKind === "cron" && cronExpr.trim().length > 0);
  const valid =
    name.trim().length > 0 &&
    scheduleValid &&
    (kind !== "agent" || prompt.trim().length > 0) &&
    (kind !== "script" || command.trim().length > 0);

  const saved = savedNextRun !== undefined;

  return (
    <div className="settings-overlay" role="dialog" aria-label={source ? "编辑任务" : "新建任务"}>
      <div className="confirm-modal automation-form">
        <h3>{source ? "编辑任务" : "新建任务"}</h3>

        <div className="automation-form-body">
        <label className="modal-field">
          任务名称
          <input className="modal-input" value={name} autoFocus onChange={(event) => setName(event.target.value)} placeholder="如：每日早报" />
        </label>

        <label className="modal-field">
          {editing.mode === "create" ? "归属项目（可选）" : "归属项目"}
          <select
            className="modal-input"
            value={bindProjectId ?? ""}
            aria-label="归属项目"
            disabled={editing.mode === "edit" && Boolean(running)}
            onChange={(event) => setBindProjectId(event.target.value || null)}
          >
            {editing.mode === "create" ? (
              <option value="">自动创建同名项目（推荐）</option>
            ) : source?.projectId === null ? (
              <option value="" disabled>
                未绑定项目（历史任务，可选择项目绑定）
              </option>
            ) : !projects.some((project) => project.id === source?.projectId) ? (
              <option value={source?.projectId ?? ""} disabled>
                原归属项目已删除（请选择新项目）
              </option>
            ) : null}
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <span className="muted" style={{ fontSize: 12 }}>
            {editing.mode === "create"
              ? "未选择已有项目时，将自动为您创建同名项目并绑定；也可选择已有项目"
              : running
                ? "任务正在运行，请等待运行结束或停止后再修改归属项目"
                : "修改归属项目后，下一轮运行将在新项目目录中执行（原项目文件不会迁移）"}
          </span>
        </label>

        {editing.mode === "create" && availableTemplates.length > 0 ? (
          <label className="modal-field">
            从模板开始（可选）
            <select
              className="modal-input"
              value={templateChoice}
              aria-label="任务模板"
              onChange={(event) => {
                const value = event.target.value;
                setTemplateChoice(value);
                const template = availableTemplates.find((item) => item.name === value);
                if (template) applyTemplate(template);
              }}
            >
              <option value="">不使用模板</option>
              {availableTemplates.map((template) => (
                <option key={template.name} value={template.name}>
                  {template.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="modal-field">
          任务类型
          <div className="seg" role="tablist" aria-label="任务类型">
            <button type="button" role="tab" aria-selected={kind === "agent"} className={kind === "agent" ? "on" : ""} onClick={() => setKind("agent")}>
              定时对话
            </button>
            <button type="button" role="tab" aria-selected={kind === "script"} className={kind === "script" ? "on" : ""} onClick={() => setKind("script")}>
              脚本
            </button>
          </div>
        </div>

        <div className="modal-field">
          触发方式
          <select className="modal-input" value={scheduleKind} aria-label="触发方式" onChange={(event) => setScheduleKind(event.target.value as AutomationSchedule["kind"])}>
            {SCHEDULE_KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {scheduleKind === "once" ? (
            <>
              <input className="modal-input slim" type="datetime-local" value={onceAt} onChange={(event) => setOnceAt(event.target.value)} />
              <span className="muted" style={{ fontSize: 12 }}>到点触发一次后任务自动停用</span>
            </>
          ) : null}
          {scheduleKind === "interval" ? (
            <div className="interval-row">
              <input
                className="modal-input slim"
                type="number"
                min={1}
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
                aria-label="间隔分钟数"
              />
              <span className="muted">分钟</span>
            </div>
          ) : null}
          {scheduleKind === "hourly" ? (
            <div className="interval-row">
              <input
                className="modal-input slim"
                type="number"
                min={0}
                max={59}
                value={hourlyMinute}
                onChange={(event) => setHourlyMinute(event.target.value)}
                aria-label="每小时第几分钟"
              />
              <span className="muted">分钟（每小时的第 N 分钟触发）</span>
            </div>
          ) : null}
          {scheduleKind === "daily" ? (
            <input className="modal-input slim" type="time" value={dailyTime} onChange={(event) => setDailyTime(event.target.value)} />
          ) : null}
          {scheduleKind === "weekly" ? (
            <>
              <div className="seg" style={{ flexWrap: "wrap" }}>
                {DOW_LABELS.map((label, day) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={weeklyDays.includes(day)}
                    className={weeklyDays.includes(day) ? "on" : ""}
                    style={{ flex: "1 0 12%" }}
                    onClick={() => toggleDay(day)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <input className="modal-input slim" type="time" value={weeklyTime} onChange={(event) => setWeeklyTime(event.target.value)} aria-label="每周触发时间" />
            </>
          ) : null}
          {scheduleKind === "monthly" ? (
            <>
              <div className="seg" style={{ flexWrap: "wrap" }}>
                {Array.from({ length: 31 }, (_, index) => index + 1).map((date) => (
                  <button
                    key={date}
                    type="button"
                    aria-pressed={monthlyDates.includes(date)}
                    className={monthlyDates.includes(date) ? "on" : ""}
                    style={{ flex: "1 0 10%" }}
                    onClick={() => toggleDate(date)}
                  >
                    {date}
                  </button>
                ))}
              </div>
              <input className="modal-input slim" type="time" value={monthlyTime} onChange={(event) => setMonthlyTime(event.target.value)} aria-label="每月触发时间" />
            </>
          ) : null}
          {scheduleKind === "cron" ? (
            <>
              <input
                className="modal-input"
                value={cronExpr}
                onChange={(event) => setCronExpr(event.target.value)}
                placeholder="分 时 日 月 周，如：0 9 * * 1,4"
                aria-label="cron 表达式"
              />
              {cronExpr.trim() ? <span className="muted" style={{ fontSize: 12 }}>{cronPreview(cronExpr)}</span> : null}
            </>
          ) : null}
        </div>

        {kind === "agent" ? (
          <label className="modal-field">
            提示词（发给本地模型，产出进入运行历史）
            <textarea
              className="modal-textarea"
              value={prompt}
              rows={4}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="如：请生成今日投研早报，包含市场概览与两条要点。"
            />
          </label>
        ) : (
          <label className="modal-field">
            命令（在项目目录下执行，取 stdout 作为产出）
            <input
              className="modal-input"
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              placeholder="如：node scripts/report.mjs"
            />
          </label>
        )}

        <label className="modal-field">
          生效截止（可选）
          <input className="modal-input slim" type="datetime-local" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} />
        </label>

        <div className="modal-field">
          错过补跑
          <select className="modal-input" value={missedPolicy} aria-label="错过补跑" onChange={(event) => setMissedPolicy(event.target.value as "skip" | "run-once")}>
            <option value="skip">跳过（记为已错过）</option>
            <option value="run-once">补跑一次</option>
          </select>
        </div>

        <div className="modal-field">
          产出形态
          <select className="modal-input" value={taskShape} aria-label="产出形态" onChange={(event) => setTaskShape(event.target.value as "independent" | "merged")}>
            <option value="independent">独立运行（每次开新运行会话）</option>
            <option value="merged">合并运行（带上次产出作为上下文）</option>
          </select>
        </div>

        {kind === "agent" ? (
          <>
            <label className="modal-check">
              <input
                type="checkbox"
                checked={unattendedEnabled}
                onChange={(event) => setUnattendedEnabled(event.target.checked)}
              />
              允许无人值守时自动放行需要确认的操作（默认关闭）
            </label>
            {unattendedEnabled ? (
              <>
                <p className="muted" style={{ margin: 0, fontSize: 12 }}>
                  只读与项目目录内的写/编辑本就被策略允许，与此开关无关（run_code 始终不可放行）；
                  未勾选下方选项时，本开关当前没有额外效果——真正需要授权的是 Shell 命令
                </p>
                <label className="modal-check">
                  <input
                    type="checkbox"
                    checked={unattendedShell}
                    onChange={(event) => setUnattendedShell(event.target.checked)}
                  />
                  同时允许无人值守时自动执行 Shell 命令（bash/pwsh，风险较高，需显式勾选）
                </label>
              </>
            ) : null}
          </>
        ) : null}
        </div>

        {error ? <p className="banner error" style={{ borderRadius: 8 }}>{error}</p> : null}
        {saved ? (
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {savedNextRun === null ? "该任务没有后续触发时刻" : `下次运行：${formatRunTime(savedNextRun)}`}
          </p>
        ) : null}

        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            {saved ? "关闭" : "取消"}
          </button>
          <button type="button" className="btn primary" disabled={busy || (!saved && !valid)} onClick={() => (saved ? onDone() : void submit())}>
            {busy ? "保存中…" : saved ? "完成" : source ? "保存" : "创建"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 运行时间格式化（任务行与运行记录共用）。 */
function formatRunTime(ts: number): string {
  const date = new Date(ts);
  const hm = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return `今天 ${hm}`;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `昨天 ${hm}`;
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hm}`;
}
