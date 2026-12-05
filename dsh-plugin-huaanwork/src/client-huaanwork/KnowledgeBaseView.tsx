/**
 * 知识库维护页（M1-3 Task 7）：三标签「知识视图 / 文档与索引 / 整理事件」。
 *
 * 页面只做维护与只读预览，不设问答框；提问入口统一在对话输入区（Task 8）。
 * 所有请求带序号并按当前选中库校验，慢响应不得覆盖新选择的库。
 *
 * 状态文案与错误人话复用 `logic/knowledgeLogic.ts`（Task 6），平台由调用方
 * 通过 `platform` 传入——渲染进程无法从 `status.get` 取得 Node 的平台字段。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { pickDirectoryDetailed, rpcCall } from "./api.ts";
import {
  humanizeKnowledgeError,
  indexPhaseLabel,
  organizePhaseLabel,
  revealFolderButtonLabel,
  type DesktopPlatform,
} from "./logic/knowledgeLogic.ts";
import type {
  KnowledgeBaseSummaryWire,
  KnowledgeEventWire,
} from "./rpc-types.ts";
import WikiMarkdownView from "./WikiMarkdownView.tsx";

/** `knowledge/event` 推送的载荷：事件只并入所属库的列表。 */
export type KnowledgeEventPayload = {
  kbId: string;
  record: KnowledgeEventWire;
};

export type KnowledgeBaseViewProps = {
  platform: DesktopPlatform;
  knowledgeChangeSignal: number;
  latestKnowledgeEvent?: KnowledgeEventPayload;
  onGoToChat: () => void;
};

type KnowledgeBaseRecordWire = {
  id: string;
  name: string;
  sourceDir: string;
  autoOrganize: boolean;
  watchPaused: boolean;
  createdAt: string;
};

type KnowledgeDocWire = {
  docId: string;
  relPath: string;
  sha256: string;
  format: string;
  extractMode: "text" | "vision" | "mixed" | "none";
  status: "indexed" | "partial" | "skipped" | "error";
  statusReason: string | null;
  wikiNotePath: string | null;
  organizedSha256: string | null;
  lastOrganizeError: string | null;
  totalPages: number | null;
  parsedPages: number | null;
};

type KnowledgeWikiNodeWire = {
  name: string;
  displayName: string;
  relPath: string;
  isDir: boolean;
  children?: KnowledgeWikiNodeWire[];
};

type KnowledgeWikiFileWire = {
  wikiSha256: string;
  body?: string;
  title?: string;
  sourceUnavailable?: boolean;
  versionMismatch?: boolean;
};

type KnowledgeTab = "wiki" | "docs" | "events";
type KnowledgeEventFilter = "all" | "alerts" | "organize" | "sync";
type DocStatus = "indexed" | "partial" | "skipped" | "error";
type OrganizeState = "pending" | "organized" | "failed" | "na";
type BusyLabel =
  | "rename"
  | "auto"
  | "pause"
  | "sync"
  | "organize"
  | "cancel"
  | "rebuild"
  | "delete"
  | "reveal"
  | "reselect"
  | "retry";

const TABS: ReadonlyArray<{ id: KnowledgeTab; label: string }> = [
  { id: "wiki", label: "知识视图" },
  { id: "docs", label: "文档与索引" },
  { id: "events", label: "整理事件" },
];

/** 四枚胶囊精确对应 `events.ts` 的 `KnowledgeEventFilter` 线缆值。 */
const EVENT_CAPSULES: ReadonlyArray<{ filter: KnowledgeEventFilter; label: string }> = [
  { filter: "all", label: "全部" },
  { filter: "alerts", label: "告警与错误" },
  { filter: "organize", label: "AI 整理" },
  { filter: "sync", label: "文件同步" },
];

const EXTRACT_MODE_LABELS: Readonly<Record<KnowledgeDocWire["extractMode"], string>> = {
  text: "文本",
  vision: "视觉",
  mixed: "混合",
  none: "无",
};

const ORGANIZE_STATE_LABELS: Readonly<Record<OrganizeState, string>> = {
  pending: "待整理",
  organized: "已整理",
  failed: "失败",
  na: "不参与",
};

const DOC_STATUS_OPTIONS: ReadonlyArray<{ value: "" | DocStatus; label: string }> = [
  { value: "", label: "全部状态" },
  { value: "indexed", label: "已索引" },
  { value: "partial", label: "部分解析" },
  { value: "skipped", label: "已跳过" },
  { value: "error", label: "错误" },
];

const EVENT_LEVEL_LABELS: Readonly<Record<KnowledgeEventWire["level"], string>> = {
  info: "信息",
  warn: "告警",
  error: "错误",
};

const FILE_BATCH_KINDS: ReadonlySet<KnowledgeEventWire["kind"]> = new Set([
  "file_indexed",
  "file_renamed",
  "file_deleted",
]);

const FILE_BATCH_LABELS: Readonly<Record<string, string>> = {
  file_indexed: "新增或更新",
  file_renamed: "重命名",
  file_deleted: "删除",
};

const INDEX_WARN_PHASES: ReadonlySet<KnowledgeBaseSummaryWire["phase"]> = new Set([
  "watch-failed",
  "source-unavailable",
  "index-error",
  "wiki-reset-pending",
  "blocked-no-model",
  "blocked-network",
  "quarantined-errors",
]);

/** 文档分页大小；与宿主 `LIST_DOCS_MAX_LIMIT` 一致，超出部分由 `offset` 翻页读取。 */
const DOCS_PAGE_SIZE = 200;

/** 卡片索引行：同步/重建使用 `syncingProgress` 的「同步中 X/Y」。 */
function indexLine(kb: KnowledgeBaseSummaryWire): string {
  if ((kb.phase === "syncing" || kb.phase === "rebuilding") && kb.syncingProgress !== undefined) {
    return `同步中 ${kb.syncingProgress.completed}/${kb.syncingProgress.total}`;
  }
  return indexPhaseLabel(kb.phase);
}

/** 详情副标题：不重复「监听中 · 监听中」，也不在异常态矛盾拼接「· 监听中」。 */
function detailStatusLine(kb: KnowledgeBaseSummaryWire): string {
  const base = indexLine(kb);
  if (kb.watchPaused && kb.phase !== "watch-paused") return `${base} · 监听已暂停`;
  return base;
}

/** 文档整理状态由已落盘的整理结果推导；未索引文档不参与整理阶段。 */
function organizeStateOf(doc: KnowledgeDocWire): OrganizeState {
  if (doc.status === "skipped" || doc.status === "error") return "na";
  if (doc.lastOrganizeError !== null) return "failed";
  if (doc.wikiNotePath !== null && doc.organizedSha256 === doc.sha256) return "organized";
  return "pending";
}

/**
 * `status_reason` 机器值的中文文案（M2-2 Task 6）：
 * 6 个视觉原因 + M2-1 全部 13 个旧版 Office / 损坏原因（含 `text-truncated`）。
 * `legacy-doc-headers-footers-unsupported` 必须明确「辅助内容可能未完整提取，正文仍保留」。
 * 未知原因保留原始机器值（诚实诊断），不返回空白。
 */
const DOC_STATUS_REASON_LABELS: Readonly<Record<string, string>> = {
  // 视觉转写（M2-2）
  "needs-vision": "未开启视觉转写，该图片或扫描件已跳过",
  "partial-needs-vision": "文字页已入库，扫描页因未开启视觉转写而跳过",
  "vision-page-limit": "视觉转写达到单文件页数上限，仅转写了前若干页",
  "vision-native-unavailable": "视觉转写不可用：本机缺少图像缩放或 PDF 渲染能力",
  "vision-network-blocked": "视觉转写请求被网络策略拦截（需允许访问该端点）",
  "vision-failed": "视觉转写失败，可稍后重试",
  // 旧版 Office / 损坏 / 截断（M2-1 既有 13 个原因）
  "legacy-doc-file-coordinates": "旧版 Word 文档已完整提取，引用定位到文件级",
  "legacy-doc-headers-footers-unsupported": "页眉页脚/文本框等辅助内容可能未完整提取，正文仍保留",
  "legacy-doc-fastsave-unsupported": "旧版 Word 快速保存文件暂不支持，已跳过",
  "legacy-doc-version-unsupported": "旧版 Word（Word 95 及更早版本）暂不支持，已跳过",
  "legacy-doc-unsupported": "旧版 Word 文档暂不支持",
  "legacy-xls-biff5-unsupported": "旧版 Excel（BIFF5）暂不支持",
  "legacy-xls-unsupported": "旧版 Excel 文档暂不支持",
  "legacy-ppt-incremental-unsupported": "旧版 PPT 增量保存文件暂不支持",
  "legacy-ppt-unsupported": "旧版 PPT 文档暂不支持",
  "legacy-office-container-mismatch": "文件扩展名与内部格式不一致，暂不支持",
  "encrypted": "文件已加密，无法读取内容",
  "corrupt-ole2": "文件结构损坏，无法读取内容",
  "text-truncated": "文本超过单文档提取上限，已截断保留前部内容",
};

/** R-1 选 B 的补跑边界提示：只覆盖六种视觉原因，文本超限必须走重建索引。 */
const RETRY_SKIPPED_HINT =
  "仅补跑因未开视觉、视觉失败或超过 50 页上限跳过/截断的扫描件；超 10 MB / 500 片文本上限的文档请使用重建索引";

/** 单文件跳过/错误原因；已知机器值给中文说明，`partial` 的说明也如实展示。 */
function docReasonLabel(doc: KnowledgeDocWire): string | undefined {
  if (doc.statusReason === null || doc.statusReason === "") return undefined;
  const label = DOC_STATUS_REASON_LABELS[doc.statusReason] ?? doc.statusReason;
  if (doc.status === "skipped") return `跳过原因：${label}`;
  if (doc.status === "error") return `错误原因：${label}`;
  return `解析说明：${label}`;
}

/** 两个页数都在时给出「已解析前 50/182 页」。 */
function pageCopyOf(doc: KnowledgeDocWire): string | undefined {
  if (doc.parsedPages === null || doc.totalPages === null) return undefined;
  return `已解析前 ${doc.parsedPages}/${doc.totalPages} 页`;
}

function eventTime(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function mergeEvent(list: readonly KnowledgeEventWire[], record: KnowledgeEventWire): KnowledgeEventWire[] {
  if (list.some((item) => item.id === record.id)) return [...list];
  return [...list, record];
}

type EventRow =
  | { key: string; record: KnowledgeEventWire }
  | { key: string; batch: { at: string; label: string; count: number } };

/**
 * 连续的文件级变更折成一条汇总行；告警与库级事件逐条保留。
 * 单条文件事件仍按原记录展示，避免丢失路径与原因。
 */
function groupSyncBatches(events: readonly KnowledgeEventWire[]): EventRow[] {
  const rows: EventRow[] = [];
  let run: KnowledgeEventWire[] = [];
  const flushRun = (): void => {
    if (run.length === 1) {
      rows.push({ key: run[0].id, record: run[0] });
    } else if (run.length > 1) {
      const kind = run[0].kind;
      rows.push({
        key: `batch-${run[0].id}`,
        batch: {
          at: run[0].at,
          label: `文件同步：本批${FILE_BATCH_LABELS[kind] ?? "处理"} ${run.length} 个文件`,
          count: run.length,
        },
      });
    }
    run = [];
  };
  for (const record of events) {
    if (FILE_BATCH_KINDS.has(record.kind)) {
      if (run.length > 0 && run[0].kind !== record.kind) flushRun();
      run.push(record);
      continue;
    }
    flushRun();
    rows.push({ key: record.id, record });
  }
  flushRun();
  return rows;
}

/** 计算 Wiki 树节点展示文案：`docs/<docId>.md` 绝不进入可见文本或悬停 title（I-4）。 */
function wikiNodeDisplay(node: KnowledgeWikiNodeWire): { label: string; subPath?: string; title: string } {
  if (!node.isDir && node.relPath.startsWith("docs/")) {
    const slash = node.displayName.lastIndexOf("/");
    const label = slash >= 0 ? node.displayName.slice(slash + 1) : node.displayName;
    return {
      label,
      ...(slash >= 0 ? { subPath: node.displayName } : {}),
      title: node.displayName,
    };
  }
  return {
    label: node.displayName,
    ...(node.relPath !== node.displayName ? { subPath: node.relPath } : {}),
    title: node.relPath,
  };
}

/** 递归渲染可折叠 Wiki 树；`docs/` 文档节点只展示源文档名与源路径，不暴露 `<docId>.md`。 */
function WikiTreeNodes({
  nodes,
  selectedPath,
  onOpen,
}: {
  nodes: readonly KnowledgeWikiNodeWire[];
  selectedPath: string | null;
  onOpen: (path: string) => void;
}) {
  return (
    <ul className="kb-tree">
      {nodes.map((node) => {
        const display = wikiNodeDisplay(node);
        return node.isDir ? (
          <li key={node.relPath}>
            <details open>
              <summary className="kb-tree-dir">
                <span>{display.label}</span>
                {display.subPath !== undefined ? <span className="kb-tree-path">{display.subPath}</span> : null}
              </summary>
              {node.children !== undefined && node.children.length > 0 ? (
                <WikiTreeNodes nodes={node.children} selectedPath={selectedPath} onOpen={onOpen} />
              ) : null}
            </details>
          </li>
        ) : (
          <li key={node.relPath}>
            <button
              type="button"
              className={node.relPath === selectedPath ? "kb-tree-file on" : "kb-tree-file"}
              title={display.title}
              onClick={() => onOpen(node.relPath)}
            >
              <span>{display.label}</span>
              {display.subPath !== undefined ? <span className="kb-tree-path">{display.subPath}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 知识库维护页。
 * @param props - 平台分支、列表刷新信号、实时事件与对话入口回调
 * @returns 三标签维护页
 */
export default function KnowledgeBaseView({
  platform,
  knowledgeChangeSignal,
  latestKnowledgeEvent,
  onGoToChat,
}: KnowledgeBaseViewProps) {
  const [bases, setBases] = useState<KnowledgeBaseSummaryWire[]>([]);
  const [loadingBases, setLoadingBases] = useState(true);
  const [listError, setListError] = useState("");
  const [search, setSearch] = useState("");
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIdRef = useRef<string | null>(null);
  const [tab, setTab] = useState<KnowledgeTab>("wiki");
  const [busy, setBusy] = useState<BusyLabel | null>(null);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  /** 已受理但权威状态帧尚未到达的本地请求待决；权威 retryingSkipped 一旦到达即接管。 */
  const [retryPending, setRetryPending] = useState(false);
  const retryPendingIdRef = useRef<string | null>(null);
  const retryPendingSeqRef = useRef(0);
  const retrySeq = useRef(0);

  // 重命名
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");

  // 知识视图
  const [wikiTreeCollapsed, setWikiTreeCollapsed] = useState(false);
  const [wikiNodes, setWikiNodes] = useState<KnowledgeWikiNodeWire[]>([]);
  const [wikiLoading, setWikiLoading] = useState(false);
  const [wikiError, setWikiError] = useState("");
  const [selectedWikiPath, setSelectedWikiPath] = useState<string | null>(null);
  const [wikiBody, setWikiBody] = useState<string | null>(null);
  const [wikiFileBusy, setWikiFileBusy] = useState(false);
  const [wikiFileError, setWikiFileError] = useState("");
  const [wikiFileNotice, setWikiFileNotice] = useState("");

  // 文档与索引
  const [docs, setDocs] = useState<KnowledgeDocWire[]>([]);
  const [docsTotal, setDocsTotal] = useState(0);
  const [docsBusy, setDocsBusy] = useState(false);
  const [docsError, setDocsError] = useState("");
  const [docQueryDraft, setDocQueryDraft] = useState("");
  const [docQueryApplied, setDocQueryApplied] = useState("");
  const [docStatus, setDocStatus] = useState<"" | DocStatus>("");

  // 整理事件
  const [eventFilter, setEventFilter] = useState<KnowledgeEventFilter>("all");
  const [events, setEvents] = useState<KnowledgeEventWire[]>([]);
  const [eventsBusy, setEventsBusy] = useState(false);
  const [eventsError, setEventsError] = useState("");

  // 确认框与建库弹窗
  const [rebuildConfirm, setRebuildConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState("");
  const [createDir, setCreateDir] = useState("");
  const [createAuto, setCreateAuto] = useState(true);
  const [createBusy, setCreateBusy] = useState(false);
  const [createPicking, setCreatePicking] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createHint, setCreateHint] = useState("");

  const listSeq = useRef(0);
  const wikiSeq = useRef(0);
  const wikiFileSeq = useRef(0);
  const docsSeq = useRef(0);
  const eventsSeq = useRef(0);
  const latestEventRef = useRef<KnowledgeEventPayload | undefined>(latestKnowledgeEvent);

  useEffect(() => {
    latestEventRef.current = latestKnowledgeEvent;
  }, [latestKnowledgeEvent]);

  /** 切换选中库时清空派生状态并让所有在途请求失效。 */
  const resetDetail = useCallback(() => {
    wikiSeq.current += 1;
    wikiFileSeq.current += 1;
    docsSeq.current += 1;
    eventsSeq.current += 1;
    retrySeq.current += 1;
    setBusy(null);
    setActionError("");
    setActionNotice("");
    setRetryPending(false);
    retryPendingIdRef.current = null;
    setRenameOpen(false);
    setRenameValue("");
    setRebuildConfirm(false);
    setDeleteConfirm(false);
    setWikiNodes([]);
    setWikiError("");
    setSelectedWikiPath(null);
    setWikiBody(null);
    setWikiFileError("");
    setWikiFileNotice("");
    setDocs([]);
    setDocsTotal(0);
    setDocsError("");
    setDocQueryDraft("");
    setDocQueryApplied("");
    setDocStatus("");
    setEvents([]);
    setEventsError("");
    setEventFilter("all");
  }, []);

  const applyRecord = useCallback((record: KnowledgeBaseRecordWire) => {
    setBases((prev) =>
      prev.map((kb) =>
        kb.id === record.id
          ? {
              ...kb,
              name: record.name,
              sourceDir: record.sourceDir,
              autoOrganize: record.autoOrganize,
              watchPaused: record.watchPaused,
            }
          : kb,
      ),
    );
  }, []);

  const loadBases = useCallback(async (): Promise<void> => {
    const seq = listSeq.current + 1;
    listSeq.current = seq;
    setLoadingBases(true);
    try {
      const result = await rpcCall<{ knowledgeBases: KnowledgeBaseSummaryWire[] }>("knowledge.list");
      if (seq !== listSeq.current) return;
      const list = Array.isArray(result.knowledgeBases) ? result.knowledgeBases : [];
      setBases(list);
      setListError("");
      // D-I2：更新的权威列表到达后接管本地请求待决（无论真/假终态），取消入口改由 retryingSkipped 决定。
      if (retryPendingIdRef.current !== null && seq > retryPendingSeqRef.current) {
        retryPendingIdRef.current = null;
        setRetryPending(false);
      }
      const current = activeIdRef.current;
      const next =
        current !== null && list.some((kb) => kb.id === current) ? current : list.length > 0 ? list[0].id : null;
      if (next !== current) {
        activeIdRef.current = next;
        setActiveId(next);
        resetDetail();
      }
    } catch (error) {
      if (seq === listSeq.current) setListError(humanizeKnowledgeError(error));
    } finally {
      if (seq === listSeq.current) setLoadingBases(false);
    }
  }, [resetDetail]);

  useEffect(() => {
    void loadBases();
  }, [knowledgeChangeSignal, loadBases]);

  const active = useMemo(
    () => bases.find((kb) => kb.id === activeId) ?? null,
    [bases, activeId],
  );

  const selectBase = (id: string): void => {
    if (id === activeIdRef.current) return;
    activeIdRef.current = id;
    setActiveId(id);
    resetDetail();
  };

  const loadWikiTree = useCallback(async (id: string): Promise<void> => {
    const seq = wikiSeq.current + 1;
    wikiSeq.current = seq;
    setWikiLoading(true);
    setWikiError("");
    try {
      const result = await rpcCall<{ nodes: KnowledgeWikiNodeWire[] }>("knowledge.wikiTree", { id });
      if (seq !== wikiSeq.current || activeIdRef.current !== id) return;
      setWikiNodes(Array.isArray(result.nodes) ? result.nodes : []);
    } catch (error) {
      if (seq === wikiSeq.current && activeIdRef.current === id) setWikiError(humanizeKnowledgeError(error));
    } finally {
      if (seq === wikiSeq.current && activeIdRef.current === id) setWikiLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "wiki" && activeId !== null) void loadWikiTree(activeId);
  }, [tab, activeId, knowledgeChangeSignal, loadWikiTree]);

  const openWikiFile = useCallback(async (id: string, path: string): Promise<void> => {
    const seq = wikiFileSeq.current + 1;
    wikiFileSeq.current = seq;
    setWikiFileBusy(true);
    setWikiFileError("");
    setWikiFileNotice("");
    try {
      const result = await rpcCall<KnowledgeWikiFileWire>("knowledge.wikiFile", { id, path });
      if (seq !== wikiFileSeq.current || activeIdRef.current !== id) return;
      setSelectedWikiPath(path);
      setWikiBody(result.body ?? null);
      if (result.versionMismatch === true) {
        setWikiFileNotice("内容已更新，已回落显示最新知识视图");
      } else if (result.sourceUnavailable === true) {
        setWikiFileNotice("源文件夹暂时不可用，知识视图仍可阅读");
      }
    } catch (error) {
      if (seq === wikiFileSeq.current && activeIdRef.current === id) {
        setWikiFileError(humanizeKnowledgeError(error));
      }
    } finally {
      if (seq === wikiFileSeq.current && activeIdRef.current === id) setWikiFileBusy(false);
    }
  }, []);

  /**
   * 文档分页读取：`offset` 定位当前页；`append=false` 时整页替换（搜索/筛选/切库），
   * `append=true` 时接在既有列表之后（「加载更多」）。序号守卫保证慢响应被丢弃时
   * 不会写入任何翻页结果。
   */
  const loadDocs = useCallback(
    async (
      id: string,
      pathQuery: string,
      status: "" | DocStatus,
      offset: number,
      append: boolean,
    ): Promise<void> => {
      const seq = docsSeq.current + 1;
      docsSeq.current = seq;
      setDocsBusy(true);
      setDocsError("");
      const params: Record<string, unknown> = { id, limit: DOCS_PAGE_SIZE, offset };
      if (pathQuery !== "") params.pathQuery = pathQuery;
      if (status !== "") params.status = status;
      try {
        const result = await rpcCall<{ docs: KnowledgeDocWire[]; total: number }>("knowledge.docs", params);
        if (seq !== docsSeq.current || activeIdRef.current !== id) return;
        const page = Array.isArray(result.docs) ? result.docs : [];
        setDocs((prev) => (append ? [...prev, ...page] : page));
        setDocsTotal(typeof result.total === "number" ? result.total : 0);
      } catch (error) {
        if (seq === docsSeq.current && activeIdRef.current === id) setDocsError(humanizeKnowledgeError(error));
      } finally {
        if (seq === docsSeq.current && activeIdRef.current === id) setDocsBusy(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (tab === "docs" && activeId !== null) {
      void loadDocs(activeId, docQueryApplied, docStatus, 0, false);
    }
  }, [tab, activeId, docQueryApplied, docStatus, knowledgeChangeSignal, loadDocs]);

  const loadEvents = useCallback(async (id: string, filter: KnowledgeEventFilter): Promise<void> => {
    const seq = eventsSeq.current + 1;
    eventsSeq.current = seq;
    setEventsBusy(true);
    setEventsError("");
    try {
      const result = await rpcCall<{ events: KnowledgeEventWire[] }>("knowledge.events", { id, filter });
      if (seq !== eventsSeq.current || activeIdRef.current !== id) return;
      let next = Array.isArray(result.events) ? result.events : [];
      const latest = latestEventRef.current;
      if (filter === "all" && latest !== undefined && latest.kbId === id) {
        next = mergeEvent(next, latest.record);
      }
      setEvents(next);
    } catch (error) {
      if (seq === eventsSeq.current && activeIdRef.current === id) setEventsError(humanizeKnowledgeError(error));
    } finally {
      if (seq === eventsSeq.current && activeIdRef.current === id) setEventsBusy(false);
    }
  }, []);

  useEffect(() => {
    if (tab === "events" && activeId !== null) void loadEvents(activeId, eventFilter);
  }, [tab, activeId, eventFilter, loadEvents]);

  useEffect(() => {
    const payload = latestKnowledgeEvent;
    if (payload === undefined || payload.kbId !== activeIdRef.current) return;
    if (eventFilter === "all") {
      setEvents((prev) => mergeEvent(prev, payload.record));
    } else if (tab === "events") {
      void loadEvents(payload.kbId, eventFilter);
    }
  }, [latestKnowledgeEvent, eventFilter, tab, loadEvents]);

  const runUpdate = async (
    patch: Record<string, unknown>,
    label: BusyLabel,
  ): Promise<boolean> => {
    if (active === null) return false;
    const id = active.id;
    setBusy(label);
    setActionError("");
    setActionNotice("");
    try {
      const result = await rpcCall<{ knowledgeBase: KnowledgeBaseRecordWire }>("knowledge.update", {
        id,
        ...patch,
      });
      if (activeIdRef.current !== id) return true;
      if (result.knowledgeBase !== undefined) applyRecord(result.knowledgeBase);
      return true;
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
      return false;
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  const runSync = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setBusy("sync");
    setActionError("");
    setActionNotice("");
    try {
      await rpcCall<{ accepted: boolean }>("knowledge.sync", { id });
      if (activeIdRef.current !== id) return;
      setActionNotice("同步完成");
      void loadBases();
      if (tab === "wiki") void loadWikiTree(id);
      else if (tab === "docs") void loadDocs(id, docQueryApplied, docStatus, 0, false);
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  const runRebuild = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setRebuildConfirm(false);
    setBusy("rebuild");
    setActionError("");
    setActionNotice("");
    try {
      await rpcCall<{ accepted: boolean }>("knowledge.rebuild", { id });
      if (activeIdRef.current !== id) return;
      wikiFileSeq.current += 1;
      setSelectedWikiPath(null);
      setWikiBody(null);
      setWikiFileError("");
      setWikiFileNotice("");
      setActionNotice("索引重建完成");
      void loadBases();
      if (tab === "wiki") void loadWikiTree(id);
      else if (tab === "docs") void loadDocs(id, docQueryApplied, docStatus, 0, false);
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  /** 视觉补跑入口（R-1 选 B）：非阻塞受理，立即返回 `{ accepted, queuedCount }`。 */
  const runRetrySkipped = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    const seq = retrySeq.current + 1;
    retrySeq.current = seq;
    setBusy("retry");
    setActionError("");
    setActionNotice("");
    try {
      const result = await rpcCall<{ accepted: boolean; queuedCount: number }>("knowledge.retrySkipped", { id });
      if (activeIdRef.current !== id || seq !== retrySeq.current) return;
      if (result.queuedCount > 0) {
        retryPendingIdRef.current = id;
        retryPendingSeqRef.current = listSeq.current;
        setRetryPending(true);
      } else {
        retryPendingIdRef.current = null;
        setRetryPending(false);
      }
      setActionNotice(
        result.queuedCount > 0 ? `已开始补全 ${result.queuedCount} 份扫描件` : "没有需要补全的扫描件",
      );
      void loadBases();
    } catch (error) {
      if (activeIdRef.current === id && seq === retrySeq.current) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id && seq === retrySeq.current) setBusy(null);
    }
  };

  /** 补跑进行中的取消入口：`{ id, cancel: true }` 只中止在途批次。 */
  const runRetrySkippedCancel = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    const seq = retrySeq.current + 1;
    retrySeq.current = seq;
    setBusy("retry");
    setActionError("");
    setActionNotice("");
    try {
      await rpcCall<{ accepted: boolean; queuedCount: number }>("knowledge.retrySkipped", {
        id,
        cancel: true,
      });
      if (activeIdRef.current !== id || seq !== retrySeq.current) return;
      retryPendingIdRef.current = null;
      setRetryPending(false);
      setActionNotice("已取消补跑");
      // 幂等 no-op 取消不发 knowledge/changed；漏收推送时只能靠这次刷新解锁维护。
      void loadBases();
    } catch (error) {
      // 取消失败不清除待决/在途：权威 retryingSkipped 仍为真，取消入口保留。
      if (activeIdRef.current === id && seq === retrySeq.current) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id && seq === retrySeq.current) setBusy(null);
    }
  };

  const runOrganize = async (
    extra: { retryFailed?: boolean; docId?: string } = {},
  ): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setBusy("organize");
    setActionError("");
    setActionNotice("");
    try {
      await rpcCall<{ accepted: boolean; id: string }>("knowledge.organize", { id, ...extra });
      if (activeIdRef.current !== id) return;
      setActionNotice(extra.retryFailed === true ? "已开始重试失败文档" : "已开始整理");
      void loadBases();
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  const runOrganizeCancel = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setBusy("cancel");
    setActionError("");
    setActionNotice("");
    try {
      await rpcCall<{ accepted: boolean; id: string }>("knowledge.organizeCancel", { id });
      if (activeIdRef.current !== id) return;
      setActionNotice("已停止整理");
      void loadBases();
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  const revealDoc = async (docId: string): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setBusy("reveal");
    setActionError("");
    try {
      await rpcCall<{ ok: boolean }>("knowledge.reveal", { kbId: id, docId });
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  /** 右栏库级定位入口：省略 docId/relPath，直接定位已注册的源文件夹本身。 */
  const revealSourceFolder = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setBusy("reveal");
    setActionError("");
    try {
      await rpcCall<{ ok: boolean }>("knowledge.reveal", { kbId: id });
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  const toggleWatch = async (): Promise<void> => {
    if (active === null) return;
    const paused = !active.watchPaused;
    const ok = await runUpdate({ watchPaused: paused }, "pause");
    if (!ok) return;
    // 暂停完成的提示由常驻「监听已暂停，可安全移动文件夹」行给出，避免重复。
    if (!paused) setActionNotice("监听已恢复");
  };

  const reselectSource = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setBusy("reselect");
    setActionError("");
    setActionNotice("");
    try {
      const outcome = await pickDirectoryDetailed();
      if (activeIdRef.current !== id) return;
      if (!outcome.available) {
        setActionError("当前环境没有可用的文件夹选择器");
        return;
      }
      if (outcome.path === null) {
        setActionNotice("已取消选择文件夹");
        return;
      }
      const result = await rpcCall<{ knowledgeBase: KnowledgeBaseRecordWire }>("knowledge.update", {
        id,
        sourceDir: outcome.path,
      });
      if (activeIdRef.current !== id) return;
      if (result.knowledgeBase !== undefined) applyRecord(result.knowledgeBase);
      setActionNotice("源文件夹已重新绑定，未变更的文档会保留索引与知识视图");
      if (tab === "wiki") void loadWikiTree(id);
      else if (tab === "docs") void loadDocs(id, docQueryApplied, docStatus, 0, false);
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      if (activeIdRef.current === id) setBusy(null);
    }
  };

  const confirmRemove = async (): Promise<void> => {
    if (active === null) return;
    const id = active.id;
    setBusy("delete");
    setActionError("");
    try {
      await rpcCall<{ removed: boolean }>("knowledge.remove", { id });
      if (activeIdRef.current === id) {
        activeIdRef.current = null;
        setActiveId(null);
        resetDetail();
      }
      setDeleteConfirm(false);
      await loadBases();
    } catch (error) {
      if (activeIdRef.current === id) setActionError(humanizeKnowledgeError(error));
    } finally {
      setBusy(null);
    }
  };

  const openCreate = (): void => {
    setCreateOpen(true);
    setCreateName("");
    setCreateDir("");
    setCreateAuto(true);
    setCreateError("");
    setCreateHint("");
  };

  const pickCreateDir = async (): Promise<void> => {
    // 原生选择器期间重复点击会叠出第二个弹窗；与 `reselectSource` 同口径。
    if (createPicking) return;
    setCreatePicking(true);
    setCreateError("");
    setCreateHint("");
    try {
      const outcome = await pickDirectoryDetailed();
      if (!outcome.available) {
        setCreateError("当前环境没有可用的文件夹选择器");
        return;
      }
      if (outcome.path === null) {
        setCreateHint("已取消选择文件夹");
        return;
      }
      setCreateDir(outcome.path);
    } catch (error) {
      setCreateError(humanizeKnowledgeError(error));
    } finally {
      setCreatePicking(false);
    }
  };

  const submitCreate = async (): Promise<void> => {
    if (createName.trim() === "" || createDir === "") return;
    setCreateBusy(true);
    setCreateError("");
    try {
      const result = await rpcCall<{ knowledgeBase: KnowledgeBaseRecordWire }>("knowledge.create", {
        name: createName.trim(),
        sourceDir: createDir,
        autoOrganize: createAuto,
      });
      setCreateOpen(false);
      if (result.knowledgeBase !== undefined) {
        activeIdRef.current = result.knowledgeBase.id;
        setActiveId(result.knowledgeBase.id);
        resetDetail();
      }
      await loadBases();
      setActionNotice("知识库已创建，前往对话勾选后即可提问");
    } catch (error) {
      setCreateError(humanizeKnowledgeError(error));
    } finally {
      setCreateBusy(false);
    }
  };

  const saveRename = async (): Promise<void> => {
    if (active === null) return;
    const name = renameValue.trim();
    if (name === "" || name === active.name) {
      setRenameOpen(false);
      return;
    }
    const ok = await runUpdate({ name }, "rename");
    if (ok) setRenameOpen(false);
  };

  const visibleBases = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (needle === "") return bases;
    return bases.filter((kb) => `${kb.name} ${kb.sourceDir}`.toLowerCase().includes(needle));
  }, [bases, search]);

  const eventRows = useMemo(() => groupSyncBatches(events), [events]);
  const activePhase = active?.phase ?? null;
  const retryableSkippedCount = active?.stats.retryableSkippedDocs ?? 0;
  // D-I2：取消入口以权威 retryingSkipped 为准，独立于候选计数；本地待决只覆盖请求—状态帧间隙。
  const retryRunning = active?.retryingSkipped === true;
  const retryActive = retryRunning || retryPending;
  const maintenanceLocked = busy !== null || active?.phase === "rebuilding" || retryActive;

  return (
    <div className="page-view kb-page">
      <div className="page-head">
        <h1>知识库</h1>
        <span className="hint-text">沉淀项目资料，对话与智能体只读检索并标注来源</span>
        <span className="composer-spacer" />
        {bases.length > 0 ? (
          <button type="button" className="filter-tab" onClick={onGoToChat}>
            前往对话勾选提问
          </button>
        ) : null}
      </div>

      {listError !== "" ? (
        <p className="banner error" role="alert">
          {listError}
        </p>
      ) : null}

      {!loadingBases && bases.length === 0 ? (
        <div className="kb-empty">
          <h2>还没有知识库</h2>
          <p className="hint">
            把常用资料文件夹加入知识库：文件会先被索引，随后可在对话与智能体中只读检索。
          </p>
          <button type="button" className="btn-dark" onClick={openCreate}>
            新建知识库
          </button>
        </div>
      ) : (
        <div className="kb-layout">
          <aside className="kb-sidebar">
            <div className="kb-sidebar-tools">
              <input
                className="search-input"
                value={search}
                placeholder="🔍 搜索知识库"
                aria-label="搜索知识库"
                onChange={(event) => setSearch(event.target.value)}
              />
              <button type="button" className="btn-dark" onClick={openCreate}>
                新建知识库
              </button>
            </div>
            <ul className="kb-list">
              {visibleBases.map((kb) => {
                const warn = INDEX_WARN_PHASES.has(kb.phase);
                return (
                  <li key={kb.id}>
                    <button
                      type="button"
                      className={kb.id === activeId ? "kb-card on" : "kb-card"}
                      onClick={() => selectBase(kb.id)}
                    >
                      <span className="kb-card-name">{kb.name}</span>
                      <span className="kb-card-path">{kb.sourceDir}</span>
                      <span className={warn ? "kb-card-line warn" : "kb-card-line"}>{indexLine(kb)}</span>
                      <span className="kb-card-line">{organizePhaseLabel(kb)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>

          <section className="kb-detail">
            {active === null ? (
              <p className="panel-empty">选择左侧知识库查看维护状态。</p>
            ) : (
              <>
                <div className="kb-detail-head">
                  {renameOpen ? (
                    <div className="kb-rename">
                      <input
                        className="search-input"
                        aria-label="知识库名称"
                        value={renameValue}
                        onChange={(event) => setRenameValue(event.target.value)}
                      />
                      <button type="button" className="btn" disabled={maintenanceLocked} onClick={() => void saveRename()}>
                        保存
                      </button>
                      <button type="button" className="btn" onClick={() => setRenameOpen(false)}>
                        取消
                      </button>
                    </div>
                  ) : (
                    <>
                      <h2>{active.name}</h2>
                      <span className="kb-detail-path">{active.sourceDir}</span>
                      <button
                        type="button"
                        className="filter-tab"
                        disabled={maintenanceLocked}
                        onClick={() => {
                          setRenameValue(active.name);
                          setRenameOpen(true);
                        }}
                      >
                        重命名
                      </button>
                    </>
                  )}
                </div>

                <p className="hint">
                  当前状态：{detailStatusLine(active)}
                </p>

                {activePhase === "source-unavailable" ? (
                  <div className="banner warn kb-banner" role="status">
                    <span>源文件夹不可用。重新选择会保留未变更文档的索引与知识视图，消失的文档将自动清理。</span>
                    {platform === "win32" ? (
                      <span className="hint">Windows 上请先暂停监听并等待「释放占用中…」完成后再移动文件夹。</span>
                    ) : null}
                    <button type="button" className="btn" disabled={maintenanceLocked} onClick={() => void reselectSource()}>
                      {busy === "reselect" ? "选择中…" : "重新选择文件夹"}
                    </button>
                  </div>
                ) : null}

                {activePhase === "wiki-reset-pending" || activePhase === "index-error" ? (
                  <div className="banner warn kb-banner" role="status">
                    <span>{humanizeKnowledgeError(activePhase)}</span>
                    <span className="hint">
                      {activePhase === "wiki-reset-pending"
                        ? "重试会继续完成知识视图重置并重新同步。"
                        : "重试会重新打开索引并继续同步。"}
                    </span>
                    <button type="button" className="btn" disabled={maintenanceLocked} onClick={() => void runSync()}>
                      {busy === "sync" ? "重试中…" : "重试"}
                    </button>
                  </div>
                ) : null}

                {activePhase === "quarantined-errors" ? (
                  <div className="banner error kb-banner" role="status">
                    <span>有 {active.stats.failedOrganizeDocs} 份文档整理失败，已停止自动重试。</span>
                    <button
                      type="button"
                      className="btn"
                      disabled={maintenanceLocked}
                      onClick={() => void runOrganize({ retryFailed: true })}
                    >
                      重试失败文档
                    </button>
                  </div>
                ) : null}

                {retryableSkippedCount > 0 || retryActive ? (
                  <div className="banner warn kb-banner" role="status">
                    {retryableSkippedCount > 0 ? (
                      <>
                        <span>有 {retryableSkippedCount} 份扫描件因未开启视觉、视觉失败或超过页数上限被跳过/截断。</span>
                        <span className="hint">{RETRY_SKIPPED_HINT}</span>
                      </>
                    ) : (
                      <span>正在补全扫描件…</span>
                    )}
                    {retryableSkippedCount > 0 ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={maintenanceLocked || activePhase === "source-unavailable"}
                        onClick={() => void runRetrySkipped()}
                      >
                        {busy === "retry" && !retryActive
                          ? "提交中…"
                          : `补全此前跳过或截断的扫描件（${retryableSkippedCount} 份）`}
                      </button>
                    ) : null}
                    {retryActive ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={busy === "retry"}
                        onClick={() => void runRetrySkippedCancel()}
                      >
                        取消补跑
                      </button>
                    ) : null}
                  </div>
                ) : null}

                <div className="kb-actions">
                  <label className="kb-toggle">
                    <input
                      type="checkbox"
                      checked={active.autoOrganize}
                      disabled={maintenanceLocked}
                      onChange={(event) => void runUpdate({ autoOrganize: event.target.checked }, "auto")}
                    />
                    自动整理
                  </label>
                  <button
                    type="button"
                    className="btn"
                    disabled={maintenanceLocked}
                    onClick={() => void toggleWatch()}
                  >
                    {busy === "pause" ? "释放占用中…" : active.watchPaused ? "恢复监听" : "暂停监听"}
                  </button>
                  <button type="button" className="btn" disabled={maintenanceLocked} onClick={() => void runSync()}>
                    {busy === "sync" ? "同步中…" : "同步文件"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={maintenanceLocked}
                    onClick={() => void runOrganize()}
                  >
                    整理待处理 ({active.stats.pendingOrganizeDocs})
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={maintenanceLocked || active.phase !== "organizing"}
                    onClick={() => void runOrganizeCancel()}
                  >
                    {busy === "cancel" ? "停止中…" : "停止整理"}
                  </button>
                  <details className="kb-submenu">
                    <summary>维护</summary>
                    <div className="kb-submenu-body">
                      <button
                        type="button"
                        className="btn"
                        disabled={maintenanceLocked}
                        onClick={() => setRebuildConfirm(true)}
                      >
                        重建索引
                      </button>
                    </div>
                  </details>
                  <button type="button" className="btn" disabled={maintenanceLocked} onClick={() => void revealSourceFolder()}>
                    {revealFolderButtonLabel(platform)}
                  </button>
                  <button type="button" className="btn danger" disabled={maintenanceLocked} onClick={() => setDeleteConfirm(true)}>
                    删除知识库
                  </button>
                </div>

                {active.watchPaused ? <p className="hint">监听已暂停，可安全移动文件夹</p> : null}
                {actionError !== "" ? (
                  <p className="banner error" role="alert">
                    {actionError}
                  </p>
                ) : null}
                {actionNotice !== "" ? (
                  <p className="hint" role="status">
                    {actionNotice}
                  </p>
                ) : null}

                <div className="kb-tabs">
                  {TABS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={tab === item.id ? "filter-tab on" : "filter-tab"}
                      onClick={() => setTab(item.id)}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>

                {tab === "wiki" ? (
                  <div className="kb-wiki-pane">
                    <div className="kb-wiki-bar">
                      <button
                        type="button"
                        className="filter-tab"
                        aria-expanded={!wikiTreeCollapsed}
                        aria-controls="kb-wiki-tree"
                        onClick={() => setWikiTreeCollapsed((prev) => !prev)}
                      >
                        {wikiTreeCollapsed ? "展开目录" : "收起目录"}
                      </button>
                    </div>
                    <div className={wikiTreeCollapsed ? "kb-wiki tree-collapsed" : "kb-wiki"}>
                      {!wikiTreeCollapsed ? (
                        <div className="kb-wiki-tree" id="kb-wiki-tree">
                          {wikiLoading ? <p className="panel-empty">加载中…</p> : null}
                          {wikiError !== "" ? (
                            <p className="banner error" role="alert">
                              {wikiError}
                            </p>
                          ) : null}
                          {!wikiLoading && wikiError === "" && wikiNodes.length === 0 ? (
                            <div className="kb-wiki-empty">
                              <p className="panel-empty">
                                文件已经可以被对话检索，还没有生成知识视图。点击「整理待处理」让整理 Agent 生成。
                              </p>
                              <button type="button" className="btn" disabled={maintenanceLocked} onClick={() => void runOrganize()}>
                                整理待处理
                              </button>
                            </div>
                          ) : (
                            <WikiTreeNodes
                              nodes={wikiNodes}
                              selectedPath={selectedWikiPath}
                              onOpen={(path) => {
                                if (activeId !== null) void openWikiFile(activeId, path);
                              }}
                            />
                          )}
                        </div>
                      ) : null}
                      <div className="kb-wiki-body">
                        {wikiFileError !== "" ? (
                          <p className="banner error" role="alert">
                            {wikiFileError}
                          </p>
                        ) : null}
                        {wikiFileNotice !== "" ? <p className="hint">{wikiFileNotice}</p> : null}
                        {wikiFileBusy && wikiBody === null ? <p className="panel-empty">加载中…</p> : null}
                        {selectedWikiPath !== null && wikiBody !== null ? (
                          <WikiMarkdownView
                            content={wikiBody}
                            wikiPath={selectedWikiPath}
                            onOpenWikiFile={(path) => {
                              if (activeId !== null) void openWikiFile(activeId, path);
                            }}
                          />
                        ) : null}
                        {selectedWikiPath === null && !wikiFileBusy ? (
                          <p className="panel-empty">从左侧选择一篇知识视图查看正文。</p>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : null}

                {tab === "docs" ? (
                  <div className="kb-docs">
                    <form
                      className="kb-docs-tools"
                      onSubmit={(event) => {
                        event.preventDefault();
                        setDocQueryApplied(docQueryDraft.trim());
                      }}
                    >
                      <input
                        className="search-input"
                        aria-label="搜索文档"
                        placeholder="🔍 按文件名或路径搜索"
                        value={docQueryDraft}
                        onChange={(event) => setDocQueryDraft(event.target.value)}
                      />
                      <select
                        className="kb-select"
                        aria-label="按状态筛选"
                        value={docStatus}
                        onChange={(event) => {
                          setDocStatus(event.target.value as "" | DocStatus);
                        }}
                      >
                        {DOC_STATUS_OPTIONS.map((option) => (
                          <option key={option.label} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className="btn" disabled={docsBusy}>
                        {docsBusy ? "查询中…" : "搜索"}
                      </button>
                    </form>

                    <p className="hint">
                      共 {docsTotal} 份 · 已索引 {active.stats.indexedDocs} · 截断 {active.stats.partialDocs} · 跳过{" "}
                      {active.stats.skippedDocs} · 错误 {active.stats.errorDocs}
                    </p>
                    {docsError !== "" ? (
                      <p className="banner error" role="alert">
                        {docsError}
                      </p>
                    ) : null}
                    {docs.length === 0 && !docsBusy ? <p className="panel-empty">没有匹配的文档。</p> : null}
                    <ul className="kb-doc-list">
                      {docs.map((item) => {
                        const organizeState = organizeStateOf(item);
                        const reason = docReasonLabel(item);
                        const pages = pageCopyOf(item);
                        return (
                          <li className="kb-doc" key={item.docId}>
                            <div className="kb-doc-main">
                              <span className="kb-doc-path" title={item.relPath}>
                                {item.relPath}
                              </span>
                              <span className="agent-card-badges">
                                <span className="badge">{item.format}</span>
                                <span className="badge">提取：{EXTRACT_MODE_LABELS[item.extractMode]}</span>
                                <span className="badge">整理：{ORGANIZE_STATE_LABELS[organizeState]}</span>
                                {pages !== undefined ? <span className="badge">{pages}</span> : null}
                              </span>
                              {reason !== undefined ? <span className="kb-doc-reason">{reason}</span> : null}
                              {item.lastOrganizeError !== null ? (
                                <span className="kb-doc-reason">整理失败：{item.lastOrganizeError}</span>
                              ) : null}
                            </div>
                            <div className="kb-doc-actions">
                              <button type="button" className="btn" disabled={maintenanceLocked} onClick={() => void revealDoc(item.docId)}>
                                {revealFolderButtonLabel(platform)}
                              </button>
                              <button
                                type="button"
                                className="btn"
                                disabled={maintenanceLocked || organizeState === "na"}
                                onClick={() => void runOrganize({ docId: item.docId })}
                              >
                                重试整理
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                    {docs.length < docsTotal ? (
                      <button
                        type="button"
                        className="btn"
                        disabled={docsBusy}
                        onClick={() => {
                          if (activeId === null) return;
                          void loadDocs(activeId, docQueryApplied, docStatus, docs.length, true);
                        }}
                      >
                        加载更多
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {tab === "events" ? (
                  <div className="kb-events">
                    <div className="kb-capsules">
                      {EVENT_CAPSULES.map((capsule) => (
                        <button
                          key={capsule.filter}
                          type="button"
                          className={eventFilter === capsule.filter ? "filter-tab on" : "filter-tab"}
                          onClick={() => setEventFilter(capsule.filter)}
                        >
                          {capsule.label}
                        </button>
                      ))}
                    </div>
                    {eventsError !== "" ? (
                      <p className="banner error" role="alert">
                        {eventsError}
                      </p>
                    ) : null}
                    {eventsBusy && events.length === 0 ? <p className="panel-empty">加载中…</p> : null}
                    {!eventsBusy && events.length === 0 ? <p className="panel-empty">没有命中该筛选的事件。</p> : null}
                    <ul className="kb-event-list">
                      {eventRows.map((row) =>
                        "batch" in row ? (
                          <li className="kb-event" key={row.key}>
                            <span className="kb-event-time">{eventTime(row.batch.at)}</span>
                            <span className="badge">{row.batch.label}</span>
                            <span className="kb-event-count">{row.batch.count}</span>
                          </li>
                        ) : (
                          <li className={`kb-event level-${row.record.level}`} key={row.key}>
                            <span className="kb-event-time">{eventTime(row.record.at)}</span>
                            <span className="badge">{EVENT_LEVEL_LABELS[row.record.level]}</span>
                            <span className="kb-event-summary">{row.record.summary}</span>
                            {row.record.relPath !== undefined ? (
                              <span className="kb-event-path">{row.record.relPath}</span>
                            ) : null}
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      )}

      {rebuildConfirm && active !== null ? (
        <div className="settings-overlay" role="dialog" aria-label="重建索引确认">
          <div className="confirm-modal">
            <h3>重建索引</h3>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              重建会全量重新解析并提取全部文件，保留既有知识视图；整理阶段可能调用当前模型。
              重建期间本库的维护操作不可用。
            </p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" disabled={busy !== null} onClick={() => setRebuildConfirm(false)}>
                取消
              </button>
              <button type="button" className="btn primary" disabled={maintenanceLocked} onClick={() => void runRebuild()}>
                确认重建
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deleteConfirm && active !== null ? (
        <div className="settings-overlay" role="dialog" aria-label="删除知识库确认">
          <div className="confirm-modal">
            <h3>删除知识库</h3>
            <p className="hint" style={{ margin: 0, fontWeight: 600, wordBreak: "break-all" }}>
              {active.sourceDir}
            </p>
            <p className="muted" style={{ margin: 0, fontSize: 12 }}>
              只删除应用内的索引与知识视图，源文件夹不受影响。聊天记录与历史引用保留；已挂载该库的会话会解除挂载。
            </p>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" disabled={busy === "delete"} onClick={() => setDeleteConfirm(false)}>
                取消
              </button>
              <button type="button" className="btn danger" disabled={busy === "delete"} onClick={() => void confirmRemove()}>
                {busy === "delete" ? "删除中…" : "确认删除"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {createOpen ? (
        <div className="settings-overlay" role="dialog" aria-label="新建知识库">
          <div className="confirm-modal kb-create-modal">
            <h3>新建知识库</h3>
            <label className="kb-field">
              名称
              <input
                className="search-input"
                aria-label="知识库名称"
                autoFocus
                value={createName}
                placeholder="例如：产品文档"
                onChange={(event) => setCreateName(event.target.value)}
              />
            </label>
            <label className="kb-field">
              源文件夹
              <input
                className="search-input"
                aria-label="源文件夹"
                readOnly
                value={createDir}
                placeholder="选择一个文件夹"
              />
            </label>
            <button
              type="button"
              className="btn"
              disabled={createBusy || createPicking}
              onClick={() => void pickCreateDir()}
            >
              {createPicking ? "选择中…" : "选择文件夹"}
            </button>
            <label className="kb-toggle">
              <input
                type="checkbox"
                checked={createAuto}
                disabled={createBusy}
                onChange={(event) => setCreateAuto(event.target.checked)}
              />
              自动整理
            </label>
            <p className="hint">开启后会在后台调用当前模型整理知识视图，可随时在右栏关闭。</p>
            <p className="hint">
              支持文本、Markdown、.docx/.xlsx/.pptx、.doc/.xls/.ppt 与 PDF；扫描件 PDF 需配置视觉模型才能转写。单文件 ≤ 50 MB、单库 ≤ 2,000 份；暂不支持音视频。
            </p>
            {createError !== "" ? (
              <p className="banner error" role="alert">
                {createError}
              </p>
            ) : null}
            {createHint !== "" ? <p className="hint">{createHint}</p> : null}
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" disabled={createBusy} onClick={() => setCreateOpen(false)}>
                取消
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={createBusy || createName.trim() === "" || createDir === ""}
                onClick={() => void submitCreate()}
              >
                {createBusy ? "创建中…" : "创建"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
