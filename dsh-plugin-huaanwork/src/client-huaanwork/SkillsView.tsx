import { useCallback, useEffect, useRef, useState } from "react";

import { pickDirectory, rpcCall } from "./api.ts";
import PluginConfirmDialog from "./PluginConfirmDialog.tsx";
import SkillEditorModal from "./SkillEditorModal.tsx";
import SkillSuggestionCard from "./SkillSuggestionCard.tsx";
import type { ModelSettingsPayload } from "./Settings.tsx";
import {
  RESERVED_SKILL_NAMES,
  SKILL_TABS,
  busyKeyFor,
  centerActionLabel,
  filterCenterSkills,
  filterLocalSkills,
  isBuiltinNameConflict,
  isUploadDisabled,
  originLabel,
  sourceLabel,
  tabLabel,
  uploadActionLabel,
  validateDuplicateName,
  type CenterSkillInfo,
  type LocalSkillInfo,
  type SkillDetail,
  type SkillImportPreview,
  type SkillTab,
  type SkillWriteResult,
} from "./logic/skillsLogic.ts";
import type {
  OsObserverState,
  OsObserverStatus,
  SkillSuggestionAcceptResult,
  SkillSuggestionAckOsDisclosureResult,
  SkillSuggestionClearPendingResult,
  SkillSuggestionDismissResult,
  SkillSuggestionItem,
  SkillSuggestionListResult,
  SkillSuggestionOpenOsPermissionsResult,
  SkillSuggestionResetFiltersResult,
  SkillSuggestionSuppressResult,
} from "./rpc-types.ts";

type Modal =
  | { kind: "view"; skill: SkillDetail }
  | { kind: "create" }
  | { kind: "edit"; skill: SkillDetail }
  | { kind: "delete"; skill: LocalSkillInfo }
  | { kind: "import-pick" }
  | { kind: "import-confirm"; path: string; preview: Extract<SkillImportPreview, { ok: true }>["preview"] }
  | { kind: "duplicate"; skill: LocalSkillInfo };

const OS_OBSERVER_STATES: readonly OsObserverState[] = [
  "active",
  "permission-required",
  "disclosure-required",
  "degraded",
  "disabled",
  "unsupported",
];

function isOsObserverStatus(value: unknown): value is OsObserverStatus {
  if (!value || typeof value !== "object") return false;
  const state = (value as { state?: unknown }).state;
  return typeof state === "string" && OS_OBSERVER_STATES.includes(state as OsObserverState);
}

function osObserverStateText(status: OsObserverStatus | undefined): string {
  if (!status) return "系统级操作监测：状态暂不可用（应用内主会话与子会话监测不受影响）";
  switch (status.state) {
    case "active":
      return "系统级操作监测运行中（字符脱盲，轨迹仅存本机）";
    case "permission-required":
      return "系统级操作监测待授权：当前仅运行应用内监测，授权后自动开启";
    case "disclosure-required":
      return "系统级操作监测待首次披露确认：当前仅运行应用内监测";
    case "degraded":
      return "系统级操作监测已降级：已回退为仅应用内监测";
    case "disabled":
      return "系统级操作监测未开启：应用内监测按上方开关运行";
    case "unsupported":
      return "当前平台不支持系统级操作监测：仅运行应用内监测";
  }
}

function osObserverStatusText(status: OsObserverStatus | undefined): string {
  const text = osObserverStateText(status);
  // 与 Settings 的 OS 状态行同口径带上 detail，否则降级/失败原因在技能页完全不可见。
  return status?.detail ? `${text}（${status.detail}）` : text;
}

export default function SkillsView({
  refreshSignal = 0,
  initialTab = "center",
  onInvocableChanged,
  onStartConversationCreate,
  conversationCreateDisabled = false,
  suggestions: authoritativeSuggestions,
  onSuggestionSettled,
  onSuggestionsPatch,
  onRefreshSuggestions,
  onOpenSuggestionSettings,
  suggestionsUnavailable = false,
  tabRequestSeq,
  disclosureCollapsed: disclosureCollapsedProp,
  onDisclosureCollapsedChange,
}: {
  refreshSignal?: number;
  /** 挂载时打开的标签；“前往我的技能”用它直达“我的技能”而不是技能中心。 */
  initialTab?: SkillTab;
  onInvocableChanged?: () => void;
  onStartConversationCreate?: () => void;
  /** 宿主不可发送时禁用入口，避免切到空白标签后 send 静默早退。 */
  conversationCreateDisabled?: boolean;
  /** App 提供的权威候选状态；未传时组件在“我的技能”按需降级调用 skillSuggestion.list。 */
  suggestions?: SkillSuggestionListResult;
  onSuggestionSettled?: (suggestionIds: readonly string[]) => void;
  onSuggestionsPatch?: (patch: Partial<SkillSuggestionListResult>) => void;
  onRefreshSuggestions?: () => Promise<void>;
  onOpenSuggestionSettings?: () => void;
  suggestionsUnavailable?: boolean;
  /** App 侧栏导航请求序号：同一 initialTab 值重复导航时也按新一次显式导航落到目标页签。 */
  tabRequestSeq?: number;
  /**
   * 「暂不开启」折叠态由 App 持有：技能页是条件渲染，放在组件内 state 会在每次切回时
   * 重置并反复重弹披露卡。未传时退化为组件内 state（独立挂载/测试）。
   */
  disclosureCollapsed?: boolean;
  onDisclosureCollapsedChange?: (collapsed: boolean) => void;
}) {
  const [tab, setTab] = useState<SkillTab>(initialTab);
  const [centerSkills, setCenterSkills] = useState<CenterSkillInfo[]>([]);
  const [localSkills, setLocalSkills] = useState<LocalSkillInfo[]>([]);
  const [centerSearch, setCenterSearch] = useState("");
  const [localSearch, setLocalSearch] = useState("");
  const [catalogError, setCatalogError] = useState("");
  const [migrationWarnings, setMigrationWarnings] = useState<string[]>([]);
  const [centerError, setCenterError] = useState("");
  const [mineError, setMineError] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [modalBusy, setModalBusy] = useState(false);
  const [modalError, setModalError] = useState("");
  const [modal, setModal] = useState<Modal | null>(null);

  // 显式导航请求（含 initialTab 未变但 tabRequestSeq 递增的同页重复点击）同步页签；用户手动切页签不动它。
  const lastHandledTabSeqRef = useRef(tabRequestSeq);
  useEffect(() => {
    if (tabRequestSeq !== undefined && lastHandledTabSeqRef.current === tabRequestSeq) return;
    lastHandledTabSeqRef.current = tabRequestSeq;
    setTab(initialTab);
  }, [initialTab, tabRequestSeq]);

  // —— 自动技能发现：权威 props 优先，缺失时才在 mine 页降级拉取 ——
  const hasAuthoritativeSuggestions = authoritativeSuggestions !== undefined;
  const [localSuggestions, setLocalSuggestions] = useState<SkillSuggestionListResult | null>(null);
  const [overlay, setOverlay] = useState<Partial<SkillSuggestionListResult>>({});
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set());
  const settledIdsRef = useRef<Set<string>>(new Set());
  const localSuggestionSeqRef = useRef(0);
  const [suggestionBusyIds, setSuggestionBusyIds] = useState<ReadonlySet<string>>(new Set());
  const suggestionBusyRef = useRef<Set<string>>(new Set());
  const [suggestionErrors, setSuggestionErrors] = useState<Record<string, string>>({});
  const [conflictIds, setConflictIds] = useState<ReadonlySet<string>>(new Set());
  const [editingSuggestion, setEditingSuggestion] = useState<{ item: SkillSuggestionItem; focusName?: boolean } | null>(null);
  const [localDisclosureCollapsed, setLocalDisclosureCollapsed] = useState(false);
  const disclosureCollapsed = disclosureCollapsedProp ?? localDisclosureCollapsed;
  const setDisclosureCollapsed = (next: boolean) => {
    if (onDisclosureCollapsedChange) onDisclosureCollapsedChange(next);
    else setLocalDisclosureCollapsed(next);
  };
  const [osActionBusy, setOsActionBusy] = useState(false);
  const [osGuideNote, setOsGuideNote] = useState("");
  const [discoveryToggleBusy, setDiscoveryToggleBusy] = useState(false);
  const [filterResetBusy, setFilterResetBusy] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearError, setClearError] = useState("");
  const [highlightedSkillName, setHighlightedSkillName] = useState<string | null>(null);
  const skillCardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const baseSuggestions = authoritativeSuggestions ?? localSuggestions;
  const suggestionListEnabled = overlay.enabled ?? baseSuggestions?.enabled ?? true;
  const suggestionSuppressedCount = overlay.suppressedCount ?? baseSuggestions?.suppressedCount ?? 0;
  const osStatus = overlay.osObserverStatus ?? baseSuggestions?.osObserverStatus;
  const rawStateCorrupt = baseSuggestions?.stateCorrupt;
  const suggestionItems = (Array.isArray(baseSuggestions?.items) ? baseSuggestions.items : []).filter(
    (item) => item && typeof item.suggestionId === "string" && !removedIds.has(item.suggestionId),
  );
  const showWindowsDisclosure = osStatus?.state === "disclosure-required" && !disclosureCollapsed;
  const showStatusBarReopenDisclosure = osStatus?.state === "disclosure-required" && disclosureCollapsed;
  /** 乐观 OS 覆盖建立时的真实 state：用于区分「真实源还没追上」与「真实源已迁移到第三个状态」。 */
  const overlayOsBaselineRef = useRef<string | undefined>(undefined);

  // 当权威/降级源追上本地覆盖值（真实宿主刷新完成）后清掉对应覆盖项，回到单一数据源展示。
  useEffect(() => {
    setOverlay((prev) => {
      if (Object.keys(prev).length === 0) return prev;
      const base = authoritativeSuggestions ?? localSuggestions;
      if (!base) return prev;
      const next = { ...prev };
      let changed = false;
      if (next.enabled !== undefined && next.enabled === base.enabled) {
        delete next.enabled;
        changed = true;
      }
      if (next.suppressedCount !== undefined && next.suppressedCount === base.suppressedCount) {
        delete next.suppressedCount;
        changed = true;
      }
      if (next.osObserverStatus && base.osObserverStatus) {
        const converged =
          next.osObserverStatus.state === base.osObserverStatus.state &&
          next.osObserverStatus.platform === base.osObserverStatus.platform &&
          next.osObserverStatus.detail === base.osObserverStatus.detail;
        // active→degraded 这类真实迁移不会等于乐观值，只靠「全等」清会让旧乐观值长期遮蔽真实状态。
        // baseline 只由 applySuggestionPatch 写入，每次建立覆盖时刷新，故此处只读不写（updater 需保持纯函数）。
        const migrated =
          overlayOsBaselineRef.current !== undefined &&
          base.osObserverStatus.state !== overlayOsBaselineRef.current;
        if (converged || migrated) {
          delete next.osObserverStatus;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [authoritativeSuggestions, localSuggestions]);

  useEffect(() => {
    if (!highlightedSkillName || tab !== "mine") return;
    if (!localSkills.some((skill) => skill.name === highlightedSkillName)) return;
    const row = skillCardRefs.current.get(highlightedSkillName);
    if (row && typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "nearest" });
  }, [highlightedSkillName, localSkills, tab]);

  const closeModal = () => {
    setModalError("");
    setModal(null);
  };

  const reportError = (cause: unknown, where: "center" | "mine") => {
    const message = cause instanceof Error ? cause.message : String(cause);
    if (where === "center") setCenterError(message);
    else setMineError(message);
  };

  const errorMessage = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));

  const refreshMine = useCallback(async () => {
    try {
      const listed = await rpcCall<{ skills: LocalSkillInfo[] }>("skill.mineList");
      setLocalSkills(Array.isArray(listed.skills) ? listed.skills : []);
      setMineError("");
    } catch (cause) {
      reportError(cause, "mine");
    }
  }, []);

  const refreshCenter = useCallback(async () => {
    try {
      const listed = await rpcCall<{ skills: CenterSkillInfo[]; catalogError?: string; migrationWarnings?: string[] }>("skill.centerList");
      setCenterSkills(Array.isArray(listed.skills) ? listed.skills : []);
      setCatalogError(listed.catalogError ?? "");
      setMigrationWarnings(Array.isArray(listed.migrationWarnings) ? listed.migrationWarnings : []);
      setCenterError("");
    } catch (cause) {
      reportError(cause, "center");
    }
  }, []);

  useEffect(() => {
    // The center list also supplies the bundled-name set for my-skills cards,
    // so load it on mount even while 我的技能 is active.
    void refreshCenter();
    if (tab === "mine") void refreshMine();
  }, [tab, refreshSignal, refreshCenter, refreshMine]);

  const loadLocalSuggestions = useCallback(async () => {
    const seq = ++localSuggestionSeqRef.current;
    try {
      const listed = await rpcCall<SkillSuggestionListResult>("skillSuggestion.list");
      // 单调序号：并发/切页签导致的过期应答不得覆盖更新的一次；卸载时 cleanup 递增序号即取消。
      if (seq !== localSuggestionSeqRef.current) return;
      if (!listed || typeof listed !== "object") return;
      const rawItems = Array.isArray(listed.items) ? listed.items : [];
      setLocalSuggestions({
        items: rawItems.filter((it) => it && typeof it.suggestionId === "string" && !settledIdsRef.current.has(it.suggestionId)),
        enabled: typeof listed.enabled === "boolean" ? listed.enabled : true,
        suppressedCount: typeof listed.suppressedCount === "number" ? listed.suppressedCount : 0,
        activeDraftSessionIds: Array.isArray(listed.activeDraftSessionIds) ? listed.activeDraftSessionIds : [],
        osObserverStatus: isOsObserverStatus(listed.osObserverStatus)
          ? listed.osObserverStatus
          : { platform: "", state: "disabled" },
        ...(typeof listed.stateCorrupt === "string" && listed.stateCorrupt ? { stateCorrupt: listed.stateCorrupt } : {}),
      });
    } catch {
      // 降级拉取失败不阻塞“我的技能”正式技能列表，常驻状态条仍保持可见。
    }
  }, []);

  useEffect(() => {
    if (hasAuthoritativeSuggestions || tab !== "mine") return;
    void loadLocalSuggestions();
    return () => {
      // 离开「我的技能」或卸载：作废在途降级拉取，回来时重新拉一次。
      localSuggestionSeqRef.current += 1;
    };
  }, [hasAuthoritativeSuggestions, tab, loadLocalSuggestions]);

  const refreshSuggestions = useCallback(async () => {
    if (onRefreshSuggestions) {
      await onRefreshSuggestions();
      return;
    }
    if (!hasAuthoritativeSuggestions) await loadLocalSuggestions();
  }, [onRefreshSuggestions, hasAuthoritativeSuggestions, loadLocalSuggestions]);

  const applySuggestionPatch = (patch: Partial<SkillSuggestionListResult>) => {
    if (patch.osObserverStatus) {
      overlayOsBaselineRef.current = (authoritativeSuggestions ?? localSuggestions)?.osObserverStatus?.state;
    }
    setOverlay((prev) => ({ ...prev, ...patch }));
    onSuggestionsPatch?.(patch);
  };

  const markSettled = (ids: readonly string[]) => {
    if (ids.length === 0) return;
    for (const id of ids) settledIdsRef.current.add(id);
    setRemovedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    onSuggestionSettled?.(ids);
  };

  const clearSuggestionItemError = (suggestionId: string) => {
    setSuggestionErrors((prev) => {
      if (!(suggestionId in prev)) return prev;
      const next = { ...prev };
      delete next[suggestionId];
      return next;
    });
    setConflictIds((prev) => {
      if (!prev.has(suggestionId)) return prev;
      const next = new Set(prev);
      next.delete(suggestionId);
      return next;
    });
  };

  const reportSuggestionFailure = (suggestionId: string, cause: unknown) => {
    setSuggestionErrors((prev) => ({
      ...prev,
      [suggestionId]: cause instanceof Error ? cause.message : String(cause),
    }));
  };

  const showSuggestionFieldErrors = (
    suggestionId: string,
    fieldErrors: readonly { field: string; message: string }[] | undefined,
  ) => {
    const list = Array.isArray(fieldErrors) ? fieldErrors : [];
    setSuggestionErrors((prev) => ({
      ...prev,
      [suggestionId]: list.map((e) => e.message).filter(Boolean).join("；") || "保存失败，请稍后重试",
    }));
    if (list.some((e) => e.field === "name")) setConflictIds((prev) => new Set(prev).add(suggestionId));
  };

  const runSuggestionAction = async (suggestionId: string, work: () => Promise<void>) => {
    if (suggestionBusyRef.current.has(suggestionId)) return;
    suggestionBusyRef.current.add(suggestionId);
    setSuggestionBusyIds(new Set(suggestionBusyRef.current));
    try {
      await work();
    } finally {
      suggestionBusyRef.current.delete(suggestionId);
      setSuggestionBusyIds(new Set(suggestionBusyRef.current));
    }
  };

  const completeInPageAccept = async (item: SkillSuggestionItem, result: SkillSuggestionAcceptResult) => {
    markSettled([item.suggestionId]);
    const savedName = result.name || item.proposal.name;
    setTab("mine");
    setLocalSearch("");
    setHighlightedSkillName(savedName);
    await Promise.all([refreshMine(), refreshSuggestions()]);
    setNote("");
    onInvocableChanged?.();
  };

  const handleAcceptSuggestion = async (item: SkillSuggestionItem) => {
    await runSuggestionAction(item.suggestionId, async () => {
      clearSuggestionItemError(item.suggestionId);
      try {
        const result = await rpcCall<SkillSuggestionAcceptResult>("skillSuggestion.accept", {
          suggestionId: item.suggestionId,
        });
        if (!result?.ok) {
          showSuggestionFieldErrors(item.suggestionId, result?.fieldErrors);
          return;
        }
        await completeInPageAccept(item, result);
      } catch (cause) {
        reportSuggestionFailure(item.suggestionId, cause);
      }
    });
  };

  const handleDismissSuggestion = async (suggestionId: string) => {
    await runSuggestionAction(suggestionId, async () => {
      clearSuggestionItemError(suggestionId);
      try {
        const result = await rpcCall<SkillSuggestionDismissResult>("skillSuggestion.dismiss", { suggestionId });
        if (result?.ok === false) {
          reportSuggestionFailure(suggestionId, "移除建议失败，请稍后重试");
          return;
        }
        markSettled([suggestionId]);
        await refreshSuggestions();
      } catch (cause) {
        reportSuggestionFailure(suggestionId, cause);
      }
    });
  };

  const handleSuppressSuggestion = async (suggestionId: string) => {
    await runSuggestionAction(suggestionId, async () => {
      clearSuggestionItemError(suggestionId);
      try {
        const result = await rpcCall<SkillSuggestionSuppressResult>("skillSuggestion.suppress", { suggestionId });
        if (result?.ok === false) {
          reportSuggestionFailure(suggestionId, "抑制此类模式失败，请稍后重试");
          return;
        }
        markSettled([suggestionId]);
        if (typeof result?.suppressedCount === "number") {
          applySuggestionPatch({ suppressedCount: result.suppressedCount });
        }
        await refreshSuggestions();
      } catch (cause) {
        reportSuggestionFailure(suggestionId, cause);
      }
    });
  };

  const handleClearPending = async () => {
    if (clearBusy || suggestionsUnavailable) return;
    // 只标记点击确认那一刻已在队列里的候选；清空后新生成的候选若真实存在仍可从 list 拉回。
    const ids = suggestionItems.map((item) => item.suggestionId);
    setClearBusy(true);
    setClearError("");
    try {
      const result = await rpcCall<SkillSuggestionClearPendingResult>("skillSuggestion.clearPending", {});
      if (result?.ok === false) {
        setClearError("清空失败，请稍后重试");
        return;
      }
      markSettled(ids);
      setClearConfirmOpen(false);
      await refreshSuggestions();
    } catch (cause) {
      setClearError(errorMessage(cause));
    } finally {
      setClearBusy(false);
    }
  };

  const openClearConfirm = () => {
    // 0 条待确认时不开确认框（否则会渲染「全部 0 条」的空确认），断连时同样不开。
    if (suggestionsUnavailable || suggestionItems.length === 0) return;
    setClearError("");
    setClearConfirmOpen(true);
  };

  const handleAckOsDisclosure = async () => {
    if (osActionBusy) return;
    setOsActionBusy(true);
    setOsGuideNote("");
    try {
      const result = await rpcCall<SkillSuggestionAckOsDisclosureResult>("skillSuggestion.ackOsDisclosure", {});
      if (result?.ok && isOsObserverStatus(result.osObserverStatus)) {
        applySuggestionPatch({ osObserverStatus: result.osObserverStatus });
        setDisclosureCollapsed(false);
      } else if (result && !result.ok) {
        setOsGuideNote("开启系统级监测未完成，请稍后重试");
      }
      await refreshSuggestions();
    } catch (cause) {
      setOsGuideNote(errorMessage(cause));
    } finally {
      setOsActionBusy(false);
    }
  };

  const handleOpenOsPermissions = async () => {
    if (osActionBusy) return;
    setOsActionBusy(true);
    setOsGuideNote("");
    try {
      const result = await rpcCall<SkillSuggestionOpenOsPermissionsResult>("skillSuggestion.openOsPermissions", {});
      if (result && result.opened === false && result.detail) setOsGuideNote(result.detail);
      await refreshSuggestions();
    } catch (cause) {
      setOsGuideNote(errorMessage(cause));
    } finally {
      setOsActionBusy(false);
    }
  };

  const handleToggleDiscovery = async (next: boolean) => {
    if (discoveryToggleBusy) return;
    setDiscoveryToggleBusy(true);
    setMineError("");
    try {
      const payload = await rpcCall<ModelSettingsPayload>("settings.set", { skill_discovery_enabled: next });
      const effective = typeof payload?.skill_discovery_enabled === "boolean" ? payload.skill_discovery_enabled : next;
      applySuggestionPatch({ enabled: effective });
      await refreshSuggestions();
    } catch (cause) {
      reportError(cause, "mine");
    } finally {
      setDiscoveryToggleBusy(false);
    }
  };

  const handleResetFilters = async () => {
    if (filterResetBusy || suggestionsUnavailable) return;
    setFilterResetBusy(true);
    try {
      const result = await rpcCall<SkillSuggestionResetFiltersResult>("skillSuggestion.resetFilters", {});
      if (result?.ok === false) {
        setMineError("重置过滤状态失败，请稍后重试");
        return;
      }
      applySuggestionPatch({ suppressedCount: 0 });
      await refreshSuggestions();
    } catch (cause) {
      reportError(cause, "mine");
    } finally {
      setFilterResetBusy(false);
    }
  };


  const openView = async (name: string, source: "bundled" | "catalog" | "user", revision?: number) => {
    try {
      const params = source === "catalog" ? { name, source, revision } : { name, source };
      const detail = await rpcCall<{ skill: SkillDetail }>("skill.get", params);
      setModal({ kind: "view", skill: detail.skill });
    } catch (cause) {
      reportError(cause, source === "user" ? "mine" : "center");
    }
  };

  const openEdit = async (skill: LocalSkillInfo) => {
    try {
      const detail = await rpcCall<{ skill: SkillDetail }>("skill.get", { name: skill.name, source: "user" });
      setModal({ kind: "edit", skill: detail.skill });
    } catch (cause) {
      reportError(cause, "mine");
    }
  };

  const downloadSkill = async (skill: CenterSkillInfo) => {
    const key = busyKeyFor(skill.source, skill.name);
    if (busy.has(key)) return;
    setBusy((prev) => new Set(prev).add(key));
    setCenterError("");
    try {
      await rpcCall("skill.download", {
        source: skill.source,
        name: skill.name,
        ...(skill.revision !== undefined ? { revision: skill.revision } : {}),
      });
      setNote(`已下载技能 ${skill.name}，请在“我的技能”中启用`);
      await Promise.all([refreshCenter(), refreshMine()]);
      onInvocableChanged?.();
    } catch (cause) {
      setNote("");
      reportError(cause, "center");
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const uploadSkill = async (skill: LocalSkillInfo) => {
    const key = busyKeyFor("user", skill.name);
    if (busy.has(key)) return;
    setBusy((prev) => new Set(prev).add(key));
    setMineError("");
    try {
      const result = await rpcCall<{ skill: LocalSkillInfo; created: boolean }>("skill.upload", { name: skill.name });
      const revision = result.skill.publishedRevision;
      setNote(
        revision === undefined
          ? `已发布技能 ${skill.name}`
          : `已发布技能 ${skill.name}（revision ${revision}）`,
      );
      await Promise.all([refreshMine(), refreshCenter()]);
    } catch (cause) {
      setNote("");
      reportError(cause, "mine");
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const toggleSkill = async (skill: LocalSkillInfo) => {
    const key = busyKeyFor("user", skill.name);
    if (busy.has(key)) return;
    const enabling = !skill.enabled;
    setBusy((prev) => new Set(prev).add(key));
    setMineError("");
    try {
      await rpcCall("skill.setEnabled", { name: skill.name, enabled: enabling });
      setNote(
        enabling
          ? `已启用技能 ${skill.name}，可在对话框输入 / 调用`
          : `已禁用技能 ${skill.name}`,
      );
      await refreshMine();
      if (enabling) setHighlightedSkillName((prev) => (prev === skill.name ? null : prev));
      onInvocableChanged?.();
    } catch (cause) {
      setNote("");
      reportError(cause, "mine");
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const removeSkill = async (skill: LocalSkillInfo) => {
    setModalBusy(true);
    setModalError("");
    setMineError("");
    try {
      await rpcCall("skill.remove", { name: skill.name });
      setModal(null);
      setNote(`已删除技能 ${skill.name}`);
      await Promise.all([refreshMine(), refreshCenter()]);
      onInvocableChanged?.();
    } catch (cause) {
      setModalError(errorMessage(cause));
    } finally {
      setModalBusy(false);
    }
  };

  const duplicateSkill = async (skill: LocalSkillInfo, target: string) => {
    setModalBusy(true);
    setModalError("");
    setMineError("");
    try {
      await rpcCall("skill.duplicate", { source: skill.name, name: target });
      setModal(null);
      setNote(`已另存为技能 ${target}，请在“我的技能”中启用`);
      await refreshMine();
      onInvocableChanged?.();
    } catch (cause) {
      setModalError(errorMessage(cause));
    } finally {
      setModalBusy(false);
    }
  };

  const pickImport = async (_directory: boolean) => {
    const selected = await pickDirectory();
    if (typeof selected !== "string") return; // 用户取消
    try {
      const preview = await rpcCall<SkillImportPreview>("skill.importPreview", { path: selected });
      if (!preview.ok) {
        setMineError(preview.fieldErrors.map((error) => error.message).join("；"));
        setModal(null);
        return;
      }
      setModal({ kind: "import-confirm", path: selected, preview: preview.preview });
    } catch (cause) {
      reportError(cause, "mine");
      setModal(null);
    }
  };

  const confirmImport = async (path: string, name: string) => {
    setModalBusy(true);
    setModalError("");
    try {
      const result = await rpcCall<SkillWriteResult>("skill.import", { path });
      if (!result.ok) {
        setModalError(result.fieldErrors.map((error) => error.message).join("；"));
        return;
      }
      setModal(null);
      setNote(`已导入技能 ${name}，请在“我的技能”中启用`);
      await refreshMine();
    } catch (cause) {
      setModalError(errorMessage(cause));
    } finally {
      setModalBusy(false);
    }
  };

  const centerVisible = filterCenterSkills(centerSkills, centerSearch);
  const localVisible = filterLocalSkills(localSkills, localSearch);
  const bundledNames = new Set(centerSkills.filter((skill) => skill.source === "bundled").map((skill) => skill.name));
  const takenLocalNames = localSkills.map((skill) => skill.name);

  return (
    <div className="page-view">
      <div className="page-head">
        <h1>{tabLabel(tab)}</h1>
        <span className="hint-text">把经验、方法和工具封装成技能，相似任务轻松复用</span>
      </div>
      <div className="page-tools">
        <input
          className="search-input"
          value={tab === "center" ? centerSearch : localSearch}
          placeholder={tab === "center" ? "🔍 搜索技能中心" : "🔍 搜索我的技能"}
          aria-label={tab === "center" ? "搜索技能中心" : "搜索我的技能"}
          onChange={(event) => {
            if (tab === "center") setCenterSearch(event.target.value);
            else setLocalSearch(event.target.value);
          }}
        />
        {SKILL_TABS.map((item) => (
          <button
            key={item}
            type="button"
            className={tab === item ? "filter-tab on" : "filter-tab"}
            onClick={() => setTab(item)}
          >
            {tabLabel(item)}
          </button>
        ))}
        <span className="composer-spacer" />
        {tab === "center" ? (
          <button type="button" className="filter-tab" onClick={() => void refreshCenter()}>
            刷新
          </button>
        ) : (
          <>
            <button
              type="button"
              className="filter-tab"
              disabled={conversationCreateDisabled}
              onClick={() => onStartConversationCreate?.()}
            >
              对话创建技能
            </button>
            <button type="button" className="filter-tab" onClick={() => setModal({ kind: "import-pick" })}>
              导入技能
            </button>
            <button type="button" className="btn-dark" onClick={() => setModal({ kind: "create" })}>
              ＋ 创建技能
            </button>
          </>
        )}
      </div>
      {tab === "center" && catalogError ? <p className="banner">{catalogError}</p> : null}
      {tab === "center" && migrationWarnings.length > 0 ? (
        <p className="hint">{migrationWarnings.join("；")}</p>
      ) : null}
      {tab === "center" && centerError ? <p className="banner error">{centerError}</p> : null}
      {tab === "mine" && mineError ? <p className="banner error">{mineError}</p> : null}
      {note ? (
        <p className="hint" style={{ marginBottom: 12 }}>
          {note}
        </p>
      ) : null}
      {tab === "mine" ? (
        <div className="skill-discovery-mine-top">
          {rawStateCorrupt ? (
            <div className="banner warn skill-discovery-corrupt" role="alert">
              <span>技能发现过滤状态异常：{rawStateCorrupt}</span>
              <button
                type="button"
                className="filter-tab"
                disabled={filterResetBusy || suggestionsUnavailable}
                onClick={() => void handleResetFilters()}
              >
                重置过滤状态
              </button>
            </div>
          ) : null}

          {/* 常驻轻量状态条：即使 pendingCount === 0 也始终展示（规格 §5.2(3)、§8.2(2)）。 */}
          <section
            className="skill-discovery-persistent-bar"
            aria-label="自动技能发现状态"
            data-os-state={osStatus?.state ?? "unknown"}
          >
            <div className="skill-discovery-status-main">
              <strong>{suggestionListEnabled ? "自动技能发现已开启" : "自动技能发现已关闭"}</strong>
              <label className="skill-discovery-switch">
                <input
                  type="checkbox"
                  aria-label="自动发现可复用技能"
                  checked={suggestionListEnabled}
                  disabled={discoveryToggleBusy || suggestionsUnavailable}
                  onChange={(event) => void handleToggleDiscovery(event.target.checked)}
                />
                <span>自动发现可复用技能</span>
              </label>
            </div>
            <p className="hint skill-discovery-privacy-note">
              轨迹与候选仅存本机，确认前不写入技能库；后台归纳使用当前允许的模型端点（应用内本地模型会话绝不外发公网；系统操作模式已脱盲并脱敏，公网开启且无局域网模型时可能经公网端点归纳）
            </p>
            <div className="skill-discovery-status-tools">
              <span className="hint" data-os-observer-state={osStatus?.state ?? "unknown"}>
                {osObserverStatusText(osStatus)}
              </span>
              {osStatus?.state === "permission-required" ? (
                <button
                  type="button"
                  className="filter-tab"
                  disabled={osActionBusy || suggestionsUnavailable}
                  onClick={() => void handleOpenOsPermissions()}
                >
                  前往系统设置授权
                </button>
              ) : null}
              {showStatusBarReopenDisclosure ? (
                <button
                  type="button"
                  className="filter-tab"
                  disabled={osActionBusy || suggestionsUnavailable}
                  onClick={() => void handleAckOsDisclosure()}
                >
                  开启系统级监测
                </button>
              ) : null}
              {osStatus?.state === "active" && osStatus.platform === "win32" ? (
                <span className="hint">管理员提权窗口受 UIPI 限制自动跳过</span>
              ) : null}
              <span className="composer-spacer" />
              <span className="hint">已忽略 {suggestionSuppressedCount} 项（永久抑制，不含冷却期）</span>
              <button type="button" className="filter-tab" onClick={() => onOpenSuggestionSettings?.()}>
                打开权限设置
              </button>
              <button
                type="button"
                className="filter-tab"
                disabled={suggestionsUnavailable || clearBusy || suggestionItems.length === 0}
                onClick={openClearConfirm}
              >
                一键清空
              </button>
            </div>
            {osStatus?.state === "permission-required" ? (
              <p className="hint">macOS 需授予“输入监控”与“辅助功能”权限；未授权期间应用内主会话与子会话默认监测照常进行。</p>
            ) : null}
            {osGuideNote ? <p className="hint">{osGuideNote}</p> : null}
          </section>

          {showWindowsDisclosure ? (
            <section className="skill-discovery-status-bar" aria-label="系统级操作模式监测说明">
              <strong>是否开启系统级操作模式监测？</strong>
              <ul>
                <li>仅采集前景应用/窗口切换、快捷键与字符脱盲输入突发，绝不记录明文击键或剪贴板正文，自动跳过密码管理器、锁屏/UAC、无痕浏览窗口与 HuaAnWork 自身窗口；</li>
                <li>管理员提权窗口受 UIPI 限制自动跳过；</li>
                <li>轨迹与候选仅存本机，确认前不写入技能库，若公网开启且无可用局域网模型，脱盲后的元信息可能经公网端点归纳；</li>
                <li>点击「暂不开启」不影响应用内主会话与子会话的默认监测。</li>
              </ul>
              <div className="page-tools">
                <button
                  type="button"
                  className="btn-dark"
                  disabled={osActionBusy || suggestionsUnavailable}
                  onClick={() => void handleAckOsDisclosure()}
                >
                  开启系统级监测
                </button>
                <button
                  type="button"
                  className="filter-tab"
                  disabled={osActionBusy}
                  onClick={() => setDisclosureCollapsed(true)}
                >
                  暂不开启
                </button>
              </div>
            </section>
          ) : null}

          {suggestionItems.length > 0 ? (
            <section className="skill-suggestion-queue" aria-label="待确认技能建议">
              <h3>待确认技能建议（{suggestionItems.length}）</h3>
              <div className="skill-suggestion-queue-list">
                {suggestionItems.map((item) => (
                  <SkillSuggestionCard
                    key={item.suggestionId}
                    item={item}
                    unavailable={suggestionsUnavailable}
                    busy={suggestionBusyIds.has(item.suggestionId)}
                    {...(suggestionErrors[item.suggestionId] ? { error: suggestionErrors[item.suggestionId] } : {})}
                    nameConflict={conflictIds.has(item.suggestionId)}
                    onAccept={() => void handleAcceptSuggestion(item)}
                    onEdit={() => setEditingSuggestion({ item })}
                    onRenameAndSave={() => setEditingSuggestion({ item, focusName: true })}
                    onDismiss={() => void handleDismissSuggestion(item.suggestionId)}
                    onSuppress={() => void handleSuppressSuggestion(item.suggestionId)}
                    onOpenSettings={() => onOpenSuggestionSettings?.()}
                  />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
      {tab === "center" ? (
        centerVisible.length === 0 ? (
          <p className="panel-empty">{centerSearch.trim() ? "没有匹配的技能" : "暂无技能"}</p>
        ) : (
          <div className="skill-grid">
            {centerVisible.map((skill) => {
              const key = busyKeyFor(skill.source, skill.name);
              const actionable = skill.downloadState === "available" || skill.downloadState === "update-available";
              return (
                <div key={key} className="skill-card">
                  <div className="top">
                    <span className="av">{skill.name.slice(0, 1).toUpperCase()}</span>
                    <div>
                      <div className="nm">{skill.name}</div>
                      <div className="src">{sourceLabel(skill.source)}</div>
                    </div>
                  </div>
                  <p>{skill.description}</p>
                  {skill.source === "catalog" ? (
                    <p className="hint">
                      发布者 {skill.publisher ?? "未知"} · revision {skill.revision ?? "?"} · {skill.updatedAt ?? ""}
                    </p>
                  ) : null}
                  <div className="page-tools" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="filter-tab"
                      onClick={() =>
                        void openView(
                          skill.name,
                          skill.source,
                          skill.source === "catalog" ? skill.revision : undefined,
                        )
                      }
                    >
                      查看
                    </button>
                    {skill.downloadState === "not-applicable" ? (
                      <span className="src" style={{ padding: "4px 0" }}>
                        {centerActionLabel(skill.downloadState)}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="filter-tab"
                        disabled={!actionable || busy.has(key)}
                        aria-label={`${centerActionLabel(skill.downloadState)}技能 ${skill.name}`}
                        onClick={() => void downloadSkill(skill)}
                      >
                        {centerActionLabel(skill.downloadState)}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : localVisible.length === 0 ? (
        localSearch.trim() ? (
          <p className="panel-empty">没有匹配的技能</p>
        ) : (
          <p className="panel-empty">
            还没有创建过技能。{" "}
            <button type="button" className="filter-tab" onClick={() => setModal({ kind: "create" })}>
              创建第一个技能
            </button>{" "}
            或点“导入技能”从文件导入。
          </p>
        )
      ) : (
        <div className="skill-grid">
          {localVisible.map((skill) => {
            const key = busyKeyFor("user", skill.name);
            const builtinSameName = isBuiltinNameConflict(skill, bundledNames);
            const uploadDisabled = busy.has(key) || isUploadDisabled(skill, bundledNames);
            const isHighlighted = highlightedSkillName === skill.name;
            return (
              <div
                key={key}
                ref={(node) => {
                  if (node) skillCardRefs.current.set(skill.name, node);
                  else skillCardRefs.current.delete(skill.name);
                }}
                data-skill-name={skill.name}
                className={isHighlighted ? "skill-card skill-row-highlight" : "skill-card"}
              >
                <div className="top">
                  <span className="av">{skill.name.slice(0, 1).toUpperCase()}</span>
                  <div>
                    <div className="nm">{skill.name}</div>
                    <div className="src">{originLabel(skill.origin)}</div>
                  </div>
                </div>
                <p>{skill.description}</p>
                {isHighlighted ? (
                  <p className="skill-enable-guide" role="status">
                    为保障安全，新沉淀技能默认未启用，确认后可一键开启
                  </p>
                ) : null}
                <div className="page-tools" style={{ marginTop: 8 }}>
                  <button type="button" className="filter-tab" onClick={() => void openView(skill.name, "user")}>
                    查看
                  </button>
                  <button type="button" className="filter-tab" onClick={() => void openEdit(skill)}>
                    编辑
                  </button>
                  <button type="button" className="filter-tab" onClick={() => setModal({ kind: "delete", skill })}>
                    删除
                  </button>
                  <button
                    type="button"
                    className={`${skill.enabled ? "filter-tab on" : "filter-tab"}${isHighlighted ? " skill-enable-highlight" : ""}`}
                    aria-pressed={skill.enabled}
                    aria-label={`${skill.enabled ? "禁用" : "启用"}技能 ${skill.name}`}
                    disabled={busy.has(key)}
                    onClick={() => void toggleSkill(skill)}
                  >
                    {skill.enabled ? "已启用" : "启用"}
                  </button>
                  <button
                    type="button"
                    className="filter-tab"
                    disabled={uploadDisabled}
                    aria-label={`上传技能 ${skill.name}`}
                    onClick={() => void uploadSkill(skill)}
                  >
                    {uploadActionLabel(skill.publishState)}
                  </button>
                  {builtinSameName ? (
                    <button
                      type="button"
                      className="filter-tab"
                      onClick={() => setModal({ kind: "duplicate", skill })}
                    >
                      另存为新技能
                    </button>
                  ) : null}
                </div>
                {builtinSameName ? (
                  <p className="hint">与内置技能同名，请另存为新技能后上传</p>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {modal?.kind === "view" ? <SkillViewModal skill={modal.skill} onClose={() => setModal(null)} /> : null}
      {modal?.kind === "create" ? (
        <SkillEditorModal
          key="create"
          mode="create"
          takenNames={[...takenLocalNames, ...RESERVED_SKILL_NAMES]}
          onClose={() => setModal(null)}
          onSaved={async (name, editing) => {
            setModal(null);
            setNote(editing ? `已保存技能 ${name}` : `已保存技能 ${name}，请在“我的技能”中启用`);
            await refreshMine();
            onInvocableChanged?.();
          }}
        />
      ) : null}
      {modal?.kind === "edit" ? (
        <SkillEditorModal
          key={`edit:${modal.skill.name}`}
          mode="edit"
          skillName={modal.skill.name}
          initialValues={{
            name: modal.skill.name,
            description: modal.skill.description,
            whenToUse: modal.skill.whenToUse ?? "",
            content: modal.skill.content,
            disableModelInvocation: modal.skill.disableModelInvocation ?? false,
          }}
          takenNames={[...takenLocalNames, ...RESERVED_SKILL_NAMES]}
          onClose={() => setModal(null)}
          onSaved={async (name, editing) => {
            setModal(null);
            setNote(editing ? `已保存技能 ${name}` : `已保存技能 ${name}，请在“我的技能”中启用`);
            await refreshMine();
            onInvocableChanged?.();
          }}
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
          takenNames={[...takenLocalNames, ...RESERVED_SKILL_NAMES]}
          onClose={() => setEditingSuggestion(null)}
          onAccepted={async (result) => {
            const item = editingSuggestion.item;
            setEditingSuggestion(null);
            await completeInPageAccept(item, result);
          }}
        />
      ) : null}
      {clearConfirmOpen ? (
        <PluginConfirmDialog
          title="一键清空待确认技能建议"
          confirmLabel="确认清空"
          busy={clearBusy}
          onClose={() => {
            if (clearBusy) return;
            setClearConfirmOpen(false);
            setClearError("");
          }}
          onConfirm={() => void handleClearPending()}
        >
          <p>确定清空当前全部 {suggestionItems.length} 条待确认技能建议吗？</p>
          <p>清空后不会保存任何技能，也不会永久屏蔽这些操作模式；若后续再次高频重复，仍可能重新生成建议。</p>
          {clearError ? <p className="banner error">{clearError}</p> : null}
        </PluginConfirmDialog>
      ) : null}
      {modal?.kind === "delete" ? (
        <SkillDeleteModal skill={modal.skill} busy={modalBusy} error={modalError} onCancel={closeModal} onConfirm={() => void removeSkill(modal.skill)} />
      ) : null}
      {modal?.kind === "import-pick" ? (
        <ImportPickModal onPick={(directory) => void pickImport(directory)} onClose={() => setModal(null)} />
      ) : null}
      {modal?.kind === "import-confirm" ? (
        <ImportConfirmModal
          preview={modal.preview}
          busy={modalBusy}
          error={modalError}
          onCancel={closeModal}
          onConfirm={() => void confirmImport(modal.path, modal.preview.targetName)}
        />
      ) : null}
      {modal?.kind === "duplicate" ? (
        <SkillDuplicateModal
          skill={modal.skill}
          busy={modalBusy}
          error={modalError}
          takenNames={[...takenLocalNames, ...RESERVED_SKILL_NAMES, ...bundledNames]}
          onCancel={closeModal}
          onConfirm={(target) => void duplicateSkill(modal.skill, target)}
        />
      ) : null}
    </div>
  );
}

function SkillViewModal({ skill, onClose }: { skill: SkillDetail; onClose: () => void }) {
  return (
    <div className="settings-overlay" role="dialog" aria-label={`查看技能 ${skill.name}`}>
      <div className="confirm-modal automation-form">
        <h3>{skill.name}</h3>
        <p className="sub">{skill.description}</p>
        {skill.whenToUse ? <p className="hint">何时使用：{skill.whenToUse}</p> : null}
        <pre className="diff" style={{ maxHeight: 320, overflow: "auto" }}>{skill.content}</pre>
        <div className="page-tools">
          <span className="composer-spacer" />
          <button type="button" className="filter-tab" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportPickModal({ onPick, onClose }: { onPick: (directory: boolean) => void; onClose: () => void }) {
  return (
    <div className="settings-overlay" role="dialog" aria-label="导入技能">
      <div className="confirm-modal">
        <h3>导入技能</h3>
        <p className="sub">技能文件（.md）或含 SKILL.md 的技能目录。导入即信任其内容；导入后默认未启用。</p>
        <div className="page-tools">
          <button type="button" className="filter-tab" onClick={() => onPick(false)}>
            选择 .md 文件
          </button>
          <button type="button" className="filter-tab" onClick={() => onPick(true)}>
            选择目录
          </button>
          <span className="composer-spacer" />
          <button type="button" className="filter-tab" onClick={onClose}>
            取消
          </button>
        </div>
      </div>
    </div>
  );
}

function ImportConfirmModal({
  preview,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  preview: Extract<SkillImportPreview, { ok: true }>["preview"];
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="settings-overlay" role="dialog" aria-label="确认导入技能">
      <div className="confirm-modal automation-form">
        <h3>导入技能 {preview.targetName}？</h3>
        <p className="sub">{preview.description}</p>
        {error ? <p className="banner error">{error}</p> : null}
        {preview.nameMismatch ? (
          <p className="hint">源名称「{preview.sourceName}」与 frontmatter 名称不一致，将以「{preview.targetName}」为名落盘。</p>
        ) : null}
        <pre className="diff" style={{ maxHeight: 280, overflow: "auto" }}>{preview.content}</pre>
        <div className="page-tools">
          <span className="composer-spacer" />
          <button type="button" className="filter-tab" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn-dark" onClick={onConfirm} disabled={busy}>
            确认导入
          </button>
        </div>
      </div>
    </div>
  );
}

function SkillDeleteModal({
  skill,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  skill: LocalSkillInfo;
  busy: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="settings-overlay" role="dialog" aria-label="删除技能确认">
      <div className="confirm-modal">
        <h3>删除技能 {skill.name}？</h3>
        <p className="sub">仅删除本机技能文件，不影响已发布到技能中心的内容与历史会话。</p>
        {error ? <p className="banner error">{error}</p> : null}
        <div className="page-tools">
          <span className="composer-spacer" />
          <button type="button" className="filter-tab" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn-dark" onClick={onConfirm} disabled={busy}>
            删除
          </button>
        </div>
      </div>
    </div>
  );
}

function SkillDuplicateModal({
  skill,
  busy,
  error,
  takenNames,
  onCancel,
  onConfirm,
}: {
  skill: LocalSkillInfo;
  busy: boolean;
  error: string;
  takenNames: readonly string[];
  onCancel: () => void;
  onConfirm: (target: string) => void;
}) {
  const [target, setTarget] = useState("");
  const [nameError, setNameError] = useState("");
  const submit = () => {
    const problem = validateDuplicateName(target, { sourceName: skill.name, takenNames });
    if (problem) {
      setNameError(problem);
      return;
    }
    onConfirm(target);
  };
  return (
    <div className="settings-overlay" role="dialog" aria-label="另存为新技能">
      <div className="confirm-modal automation-form">
        <h3>另存为新技能</h3>
        <p className="sub">复制 {skill.name} 的正文与资源为新名称；新副本默认未启用。</p>
        {error ? <p className="banner error">{error}</p> : null}
        <label className="modal-field">
          新名称（kebab-case）
          <input
            className="modal-input"
            value={target}
            autoFocus
            placeholder="如：my-daily-report"
            onChange={(event) => {
              setTarget(event.target.value);
              setNameError("");
            }}
          />
          {nameError ? <span className="hint">{nameError}</span> : null}
        </label>
        <div className="page-tools">
          <span className="composer-spacer" />
          <button type="button" className="filter-tab" onClick={onCancel} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn-dark" onClick={submit} disabled={busy}>
            复制
          </button>
        </div>
      </div>
    </div>
  );
}
