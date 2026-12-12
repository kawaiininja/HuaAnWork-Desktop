import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";

import { pickDirectoryDetailed } from "./api.ts";
import {
  describeMarketSourceHint,
  filterInstalledBundles,
  filterMarketCards,
  formatMarketSize,
  immutableRemoveReason,
  projectMarketCards,
  RESTART_CANCELLED_NOTICE,
  RESTART_CANCELLED_REMOVED_NOTICE,
  RESTART_UNAVAILABLE_NOTICE,
  type MarketBrowseTab,
  type MarketCard,
} from "./logic/market.ts";
import type { PluginMarketController, PluginMarketSnapshot } from "./logic/pluginMarketController.ts";
import { resolveRestartAvailability } from "./logic/restartAvailability.ts";
import { ErrorPanel } from "./MarketSourcePanel.tsx";
import PluginConfirmDialog from "./PluginConfirmDialog.tsx";

const BROWSE_TABS: readonly { id: MarketBrowseTab; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "installable", label: "可安装" },
  { id: "installed", label: "已安装" },
];

const RETRY_DEBOUNCE_MS = 500;

export default function MarketView({
  snapshot,
  controller,
  onOpenPluginSettings,
}: {
  snapshot: PluginMarketSnapshot;
  controller: PluginMarketController;
  onOpenPluginSettings: () => void;
}) {
  const baseId = useId();
  const listRegionRef = useRef<HTMLDivElement>(null);
  const previewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const pathInputRef = useRef<HTMLInputElement>(null);
  const pickButtonRef = useRef<HTMLButtonElement>(null);
  const pickerSessionRef = useRef(0);
  const localDialogSessionRef = useRef(0);
  const removeDialogSessionRef = useRef(0);
  const prevScopeRef = useRef<string | null>(snapshot.scope);
  const lastRetryAtRef = useRef(0);

  const [localDialogOpen, setLocalDialogOpen] = useState(false);
  const [localPath, setLocalPath] = useState("");
  const [picking, setPicking] = useState(false);
  const [pickerNotice, setPickerNotice] = useState<string | null>(null);
  const [localReconciling, setLocalReconciling] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<string | null>(null);
  const [removeReconciling, setRemoveReconciling] = useState(false);
  const [localNotice, setLocalNotice] = useState<string | null>(null);

  const wasPreviewLoadingRef = useRef(snapshot.previewLoading);
  useEffect(() => {
    const wasLoading = wasPreviewLoadingRef.current;
    wasPreviewLoadingRef.current = snapshot.previewLoading;
    if (wasLoading && !snapshot.previewLoading && snapshot.preview === null && snapshot.previewError !== null) {
      queueMicrotask(() => {
        const trigger = previewTriggerRef.current;
        if (!trigger || !trigger.isConnected || trigger.disabled) return;
        if (trigger.ownerDocument.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;
        trigger.focus();
      });
    }
  }, [snapshot.previewLoading, snapshot.preview, snapshot.previewError]);

  const wasPickingRef = useRef(picking);
  useEffect(() => {
    const wasPicking = wasPickingRef.current;
    wasPickingRef.current = picking;
    if (wasPicking && !picking && localDialogOpen) {
      const dialog =
        pickButtonRef.current?.closest('[role="dialog"]') ??
        pathInputRef.current?.closest('[role="dialog"]');
      const doc = pathInputRef.current?.ownerDocument ?? document;
      if (dialog && !dialog.contains(doc.activeElement)) {
        const target =
          pickButtonRef.current && !pickButtonRef.current.disabled
            ? pickButtonRef.current
            : pathInputRef.current && !pathInputRef.current.disabled
              ? pathInputRef.current
              : dialog instanceof HTMLElement
                ? dialog
                : null;
        target?.focus();
      }
    }
  }, [picking, localDialogOpen]);

  useEffect(() => {
    const prev = prevScopeRef.current;
    if (snapshot.scope !== null) {
      prevScopeRef.current = snapshot.scope;
    }
    if (prev !== null && snapshot.scope !== null && prev !== snapshot.scope) {
      localDialogSessionRef.current += 1;
      removeDialogSessionRef.current += 1;
      pickerSessionRef.current += 1;
      setLocalDialogOpen(false);
      setLocalPath("");
      setPicking(false);
      setPickerNotice(null);
      setLocalReconciling(false);
      setRemoveTarget(null);
      setRemoveReconciling(false);
      setLocalNotice(null);
    }
  }, [snapshot.scope]);

  useEffect(() => {
    if (snapshot.operation !== null) setLocalNotice(null);
  }, [snapshot.operation]);

  const handleDebouncedRetry = useCallback(() => {
    const now = Date.now();
    if (now - lastRetryAtRef.current < RETRY_DEBOUNCE_MS) return;
    lastRetryAtRef.current = now;
    void controller.refresh();
  }, [controller]);

  const settingsPending = snapshot.settings.phase === "idle" || snapshot.settings.phase === "loading";
  const settingsReady = snapshot.settings.phase === "ready" ? snapshot.settings.value : null;
  const effectiveProvider = settingsReady?.market.effective ?? null;
  const requestedProvider = settingsReady?.market.requested ?? null;
  const marketKnownDisabled = settingsReady !== null && effectiveProvider !== "huaanwork-market";

  const inventoryReady = snapshot.inventory.phase === "ready" ? snapshot.inventory.value : null;
  const inventoryPending = snapshot.inventory.phase === "idle" || snapshot.inventory.phase === "loading";
  const catalogReady = snapshot.catalog.phase === "ready" ? snapshot.catalog.value : null;

  const allCards = useMemo(
    () => (catalogReady === null ? [] : projectMarketCards(catalogReady, inventoryReady)),
    [catalogReady, inventoryReady],
  );
  const filteredAllCards = useMemo(
    () => filterMarketCards(allCards, snapshot.search),
    [allCards, snapshot.search],
  );
  const rawInstallableCards = useMemo(
    () => allCards.filter((card) => card.state === "available"),
    [allCards],
  );
  const filteredInstallableCards = useMemo(
    () => filterMarketCards(rawInstallableCards, snapshot.search),
    [rawInstallableCards, snapshot.search],
  );
  const dedupedInstalledBundles = useMemo(
    () => (inventoryReady === null ? [] : filterInstalledBundles(inventoryReady.bundles, "")),
    [inventoryReady],
  );
  const filteredInstalledBundles = useMemo(
    () => (inventoryReady === null ? [] : filterInstalledBundles(inventoryReady.bundles, snapshot.search)),
    [inventoryReady, snapshot.search],
  );

  const writeLocked = snapshot.operation !== null || snapshot.remoteExecuting;

  const countLabel = useMemo(() => {
    if (snapshot.tab === "installed") {
      if (inventoryPending) return "加载中…";
      if (snapshot.inventory.phase === "error") return "读取失败";
      return `共 ${filteredInstalledBundles.length} 项`;
    }
    if (settingsPending) return "加载中…";
    if (marketKnownDisabled) return "";
    if (snapshot.catalog.phase === "idle" || snapshot.catalog.phase === "loading") {
      return "加载中…";
    }
    if (snapshot.catalog.phase === "error") return "读取失败";
    if (snapshot.tab === "installable") {
      if (inventoryPending) return "加载中…";
      if (snapshot.inventory.phase === "error") return "读取失败";
      return `共 ${filteredInstallableCards.length} 项`;
    }
    return `共 ${filteredAllCards.length} 项`;
  }, [
    snapshot.tab,
    snapshot.catalog.phase,
    snapshot.inventory.phase,
    inventoryPending,
    settingsPending,
    marketKnownDisabled,
    filteredInstalledBundles.length,
    filteredInstallableCards.length,
    filteredAllCards.length,
  ]);

  const sourceHint = useMemo(() => {
    if (settingsPending || snapshot.marketState.phase === "loading") return null;
    if (
      snapshot.tab === "installed" &&
      (marketKnownDisabled ||
        snapshot.marketState.phase === "error" ||
        (snapshot.marketState.phase === "ready" && !snapshot.marketState.value.verification.ready))
    ) {
      return null;
    }
    if (effectiveProvider !== null && effectiveProvider !== "huaanwork-market") {
      return effectiveProvider === "disabled" ? "市场未启用" : `来源：${effectiveProvider}`;
    }
    if (snapshot.marketState.phase === "ready") {
      return describeMarketSourceHint(snapshot.marketState.value, "ready");
    }
    if (snapshot.marketState.phase === "error") {
      return "市场状态不可读";
    }
    return null;
  }, [
    settingsPending,
    snapshot.marketState,
    snapshot.tab,
    marketKnownDisabled,
    effectiveProvider,
  ]);

  const marketRestartAction =
    snapshot.marketState.phase === "ready" && snapshot.marketState.value.desktopActions.requestRestart === true;
  const desktopRestartRoute = snapshot.settings.phase === "ready";
  const settingsSettled = snapshot.settings.phase !== "idle" && snapshot.settings.phase !== "loading";
  const restartAvailability = resolveRestartAvailability({
    marketRestartAction,
    desktopRestartRoute,
  });

  const pendingMessage = snapshot.pending.hasRemove && !snapshot.pending.hasInstall && !snapshot.pending.uncertain
    ? RESTART_CANCELLED_REMOVED_NOTICE
    : snapshot.pending.hasInstall && !snapshot.pending.hasRemove && !snapshot.pending.uncertain
      ? RESTART_CANCELLED_NOTICE
      : "变更已保存，重启后生效";

  const localOpError = snapshot.operationError?.kind === "local-install" ? snapshot.operationError : null;
  const removeOpError =
    removeTarget !== null &&
    snapshot.operationError?.kind === "remove" &&
    snapshot.operationError.target === removeTarget
      ? snapshot.operationError
      : null;

  const pageOperationError =
    snapshot.operationError === null ||
    (localDialogOpen && snapshot.operationError.kind === "local-install") ||
    (removeTarget !== null &&
      snapshot.operationError.kind === "remove" &&
      snapshot.operationError.target === removeTarget)
      ? null
      : snapshot.operationError;

  const localTrimmed = localPath.trim();
  const localBusy = snapshot.operation?.kind === "local-install";
  const localOpUnknown = localOpError?.outcome === "unknown";
  const localConfirmDisabled =
    localTrimmed === "" ||
    inventoryReady === null ||
    localOpUnknown ||
    localBusy ||
    localReconciling ||
    writeLocked;

  const removeBusy = snapshot.operation?.kind === "remove";
  const removeOpUnknown = removeOpError?.outcome === "unknown";
  const removeConfirmDisabled =
    removeBusy ||
    removeReconciling ||
    inventoryReady === null ||
    removeOpUnknown ||
    writeLocked;

  function openLocalDialog() {
    localDialogSessionRef.current += 1;
    pickerSessionRef.current += 1;
    controller.clearOperationError("local-install");
    setLocalNotice(null);
    setPickerNotice(null);
    setPicking(false);
    setLocalReconciling(false);
    setLocalDialogOpen(true);
  }

  function closeLocalDialog() {
    if (localBusy) return;
    localDialogSessionRef.current += 1;
    pickerSessionRef.current += 1;
    controller.clearOperationError("local-install");
    setPicking(false);
    setPickerNotice(null);
    setLocalReconciling(false);
    setLocalDialogOpen(false);
  }

  async function pickLocalDirectory() {
    if (localBusy || picking) return;
    const session = pickerSessionRef.current;
    setPicking(true);
    setPickerNotice(null);
    try {
      const outcome = await pickDirectoryDetailed();
      if (pickerSessionRef.current !== session) return;
      if (outcome.path !== null) {
        setLocalPath(outcome.path);
        const latestError = controller.getSnapshot().operationError;
        if (latestError?.kind === "local-install" && latestError.outcome === "failed") {
          controller.clearOperationError("local-install");
        }
        return;
      }
      if (!outcome.available) {
        setPickerNotice("当前环境不支持目录选择器，请手动输入本地目录或 .tgz 的路径。");
      }
    } catch {
      if (pickerSessionRef.current !== session) return;
      setPickerNotice("目录选择器不可用，请手动输入本地目录或 .tgz 的路径。");
    } finally {
      if (pickerSessionRef.current === session) {
        setPicking(false);
      }
    }
  }

  async function submitLocalInstall() {
    if (localConfirmDisabled) return;
    pickerSessionRef.current += 1;
    setPicking(false);
    const session = localDialogSessionRef.current;
    setLocalNotice(null);
    setPickerNotice(null);
    const result = await controller.installLocal(localTrimmed);
    if (localDialogSessionRef.current !== session) return;
    if (result.outcome === "saved" || result.outcome === "restarting") {
      localDialogSessionRef.current += 1;
      setLocalDialogOpen(false);
      setLocalPath("");
      setPickerNotice(null);
      setLocalReconciling(false);
    }
  }

  async function refreshLocalReconcile() {
    if (localBusy || localReconciling) return;
    const session = localDialogSessionRef.current;
    setLocalReconciling(true);
    try {
      const refreshed = await controller.refreshInventory();
      if (refreshed === null || localDialogSessionRef.current !== session) return;
      controller.clearOperationError("local-install");
      localDialogSessionRef.current += 1;
      pickerSessionRef.current += 1;
      setLocalDialogOpen(false);
      setLocalPath("");
      setPicking(false);
      setPickerNotice(null);
      setLocalReconciling(false);
      setLocalNotice("已刷新本地清单，请核对目标插件是否已列入清单");
    } finally {
      if (localDialogSessionRef.current === session) {
        setLocalReconciling(false);
      }
    }
  }

  function openRemoveDialog(name: string) {
    removeDialogSessionRef.current += 1;
    controller.clearOperationError("remove");
    setLocalNotice(null);
    setRemoveReconciling(false);
    setRemoveTarget(name);
  }

  function closeRemoveDialog() {
    if (removeBusy) return;
    removeDialogSessionRef.current += 1;
    controller.clearOperationError("remove");
    setRemoveReconciling(false);
    setRemoveTarget(null);
  }

  async function submitRemove() {
    if (removeTarget === null || removeConfirmDisabled) return;
    const session = removeDialogSessionRef.current;
    const target = removeTarget;
    setLocalNotice(null);
    const result = await controller.remove(target);
    if (removeDialogSessionRef.current !== session) return;
    if (result.outcome === "saved" || result.outcome === "restarting") {
      removeDialogSessionRef.current += 1;
      setRemoveReconciling(false);
      setRemoveTarget(null);
    }
  }

  async function refreshRemoveReconcile() {
    if (removeTarget === null || removeBusy || removeReconciling) return;
    const session = removeDialogSessionRef.current;
    const target = removeTarget;
    setRemoveReconciling(true);
    try {
      const refreshed = await controller.refreshInventory();
      if (refreshed === null || removeDialogSessionRef.current !== session) return;
      controller.clearOperationError("remove");
      if (!refreshed.bundles.includes(target)) {
        removeDialogSessionRef.current += 1;
        setRemoveReconciling(false);
        setRemoveTarget(null);
        setLocalNotice(`经核对，${target} 已从清单移除，下次启动时不再加载`);
      }
    } finally {
      if (removeDialogSessionRef.current === session) {
        setRemoveReconciling(false);
      }
    }
  }

  function renderSearchEmpty(): ReactNode {
    return (
      <div className="panel-empty market-search-empty">
        <p>没有匹配的插件</p>
        <button type="button" className="btn small" onClick={() => controller.setSearch("")}>
          清空搜索
        </button>
      </div>
    );
  }

  function renderCatalogCard(card: MarketCard): ReactNode {
    const title = card.item.displayName?.trim() || card.packageName;
    const noArtifactReasonId = `${baseId}-no-artifact-${card.item.id}`;
    let statusLabel: string | null = null;
    let action: ReactNode = null;

    if (card.state === "available") {
      action = (
        <button
          type="button"
          className="btn primary"
          disabled={writeLocked}
          aria-disabled={snapshot.previewLoading && !writeLocked ? "true" : undefined}
          onClick={(event) => {
            if (snapshot.previewLoading || writeLocked) return;
            previewTriggerRef.current = event.currentTarget;
            void controller.requestPreview(card);
          }}
        >
          安装
        </button>
      );
    } else if (card.state === "installed") {
      statusLabel = snapshot.pending.added.includes(card.packageName) ? "待重启" : "已安装";
      action = (
        <button type="button" className="btn" onClick={() => controller.showInstalled()}>
          管理
        </button>
      );
    } else if (card.state === "dependency-only") {
      statusLabel = "已存在，未列入插件清单";
    } else if (card.state === "unknown") {
      if (inventoryPending) {
        statusLabel = "读取本地状态中…";
        action = (
          <button type="button" className="btn primary" disabled>
            安装
          </button>
        );
      } else {
        statusLabel = "安装状态未知";
        action = (
          <button type="button" className="btn" onClick={() => void controller.refreshInventory()}>
            重试读取本地状态
          </button>
        );
      }
    } else {
      statusLabel = "暂无安装包";
      action = (
        <button type="button" className="btn primary" disabled aria-describedby={noArtifactReasonId}>
          安装
        </button>
      );
    }

    return (
      <article key={card.item.id} className="market-card">
        <div className="market-card-head">
          <h3>{title}</h3>
          {statusLabel ? <span className="market-card-status">{statusLabel}</span> : null}
          {action ? <div className="market-card-actions">{action}</div> : null}
        </div>
        <div className="market-card-body">
          <p className="market-package-name">{card.packageName}</p>
          {card.item.summary ? <p>{card.item.summary}</p> : null}
          {card.item.categories?.length ? <p>{card.item.categories.join(" · ")}</p> : null}
          {card.state === "no-artifact" ? (
            <p id={noArtifactReasonId} className="hint-text">
              暂无安装包，无法安装
            </p>
          ) : null}
          {card.state === "available" && card.artifact ? (
            <p className="market-card-meta">
              可安装版本 {card.artifact.version}
              {typeof card.artifact.size === "number"
                ? ` · 安装包大小 ${formatMarketSize(card.artifact.size)}`
                : null}
            </p>
          ) : null}
        </div>
      </article>
    );
  }

  function renderInstalledSection(): ReactNode {
    if (inventoryPending) {
      return <p className="panel-empty">正在读取本地插件清单…</p>;
    }
    if (snapshot.inventory.phase === "error") {
      return (
        <div className="panel-empty">
          <p>无法读取本地插件清单：{snapshot.inventory.error}</p>
          <button type="button" className="btn small" onClick={() => void controller.refreshInventory()}>
            重试读取本地状态
          </button>
        </div>
      );
    }
    if (dedupedInstalledBundles.length === 0) {
      return <p className="panel-empty">当前档案暂无插件</p>;
    }
    if (filteredInstalledBundles.length === 0) {
      return renderSearchEmpty();
    }
    const immutable = inventoryReady?.immutable ?? [];
    return (
      <div className="market-grid">
        {filteredInstalledBundles.map((name, index) => {
          const reason = immutableRemoveReason(immutable, name);
          const reasonId = `${baseId}-immutable-${index}`;
          const statusLabel = reason !== null
            ? "应用内置"
            : snapshot.pending.added.includes(name)
              ? "待重启"
              : "已安装";
          return (
            <article key={name} className="market-card">
              <div className="market-card-head">
                <h3>{name}</h3>
                <span className="market-card-status">{statusLabel}</span>
                <div className="market-card-actions">
                  <button
                    type="button"
                    className="btn"
                    disabled={reason !== null || writeLocked}
                    title={reason ?? undefined}
                    aria-describedby={reason !== null ? reasonId : undefined}
                    onClick={() => openRemoveDialog(name)}
                  >
                    移除
                  </button>
                </div>
              </div>
              <div className="market-card-body">
                <p className="market-package-name">{name}</p>
                {reason !== null ? (
                  <p className="hint-text" id={reasonId}>
                    {reason}
                  </p>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>
    );
  }

  function renderMarketDisabledNotice(): ReactNode {
    if (effectiveProvider === "disabled") {
      return (
        <div className="panel-empty">
          <p>插件市场未启用</p>
          {requestedProvider === "huaanwork-market" ? (
            <p className="hint">已保存启用华安内网市场，重启后生效。</p>
          ) : (
            <p className="hint">启用后重启即可浏览并安装企业插件；本地管理与本地安装仍可用。</p>
          )}
          <button type="button" className="btn" onClick={onOpenPluginSettings}>
            前往设置 → 插件
          </button>
        </div>
      );
    }
    return (
      <div className="panel-empty">
        <p>当前生效来源为 {effectiveProvider}（非华安内网市场）</p>
        <p className="hint">可在设置中调整市场来源，本地管理与本地安装仍可用。</p>
        <button type="button" className="btn" onClick={onOpenPluginSettings}>
          前往设置 → 插件
        </button>
      </div>
    );
  }

  function renderCatalogSection(): ReactNode {
    if (settingsPending) {
      return <p className="panel-empty">正在读取市场配置…</p>;
    }
    if (marketKnownDisabled) {
      return renderMarketDisabledNotice();
    }
    if (snapshot.catalog.phase === "idle" || snapshot.catalog.phase === "loading") {
      return <p className="panel-empty">正在加载插件目录…</p>;
    }
    if (snapshot.catalog.phase === "error") {
      return (
        <ErrorPanel
          presentation={snapshot.catalog.error}
          onRetry={handleDebouncedRetry}
          retrying={false}
        />
      );
    }
    if (snapshot.tab === "installable") {
      if (inventoryPending) {
        return <p className="panel-empty">正在读取本地插件清单…</p>;
      }
      if (snapshot.inventory.phase === "error") {
        return (
          <div className="panel-empty">
            <p>无法读取本地插件清单：{snapshot.inventory.error}</p>
            <button type="button" className="btn small" onClick={() => void controller.refreshInventory()}>
              重试读取本地状态
            </button>
          </div>
        );
      }
      if (rawInstallableCards.length === 0) {
        return <p className="panel-empty">暂无可安装插件</p>;
      }
      if (filteredInstallableCards.length === 0) {
        return renderSearchEmpty();
      }
      return <div className="market-grid">{filteredInstallableCards.map(renderCatalogCard)}</div>;
    }

    if (allCards.length === 0) {
      return <p className="panel-empty">市场暂无插件</p>;
    }
    if (filteredAllCards.length === 0) {
      return renderSearchEmpty();
    }
    return <div className="market-grid">{filteredAllCards.map(renderCatalogCard)}</div>;
  }

  return (
    <div className="page-view market-page">
      <div className="page-head">
        <h1>插件市场</h1>
        <span className="hint-text">浏览企业插件，安装后重启生效</span>
      </div>

      <div className="page-tools">
        <input
          className="search-input"
          value={snapshot.search}
          placeholder="搜索插件"
          aria-label="搜索插件"
          onChange={(event) => controller.setSearch(event.target.value)}
        />
        <div className="market-tabs">
          {BROWSE_TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={snapshot.tab === item.id}
              className={snapshot.tab === item.id ? "filter-tab on" : "filter-tab"}
              onClick={() => controller.setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="market-toolbar-actions">
          <button type="button" className="btn" onClick={openLocalDialog}>
            从本地安装
          </button>
          <button type="button" className="btn primary" onClick={onOpenPluginSettings}>
            管理插件
          </button>
        </div>
      </div>

      <div className="market-list-bar">
        <span className="hint-text">{countLabel}</span>
        {sourceHint ? <span className="market-state-hint">{sourceHint}</span> : null}
      </div>

      {snapshot.remoteExecuting ? (
        <div className="banner" role="status">
          市场安装正在进行中，完成后列表将自动刷新。
        </div>
      ) : null}

      {snapshot.notice && !(
        snapshot.pending.saved && !snapshot.notice.error && snapshot.notice.text === pendingMessage
      ) ? (
        <div className={snapshot.notice.error ? "banner error" : "banner"} role={snapshot.notice.error ? "alert" : "status"}>
          <span>{snapshot.notice.text}</span>
          <button type="button" className="btn small" onClick={() => controller.clearNotice()}>
            关闭提示
          </button>
        </div>
      ) : null}

      {localNotice ? (
        <div className="banner" role="status">
          <span>{localNotice}</span>
          <button type="button" className="btn small" onClick={() => setLocalNotice(null)}>
            关闭提示
          </button>
        </div>
      ) : null}

      {snapshot.previewError ? (
        <ErrorPanel
          presentation={snapshot.previewError}
          onDismiss={() => controller.clearPreviewError()}
        />
      ) : null}

      {pageOperationError ? (
        <div className="banner error" role="alert">
          <span>{pageOperationError.message}</span>
          {pageOperationError.outcome === "unknown" ? (
            <button type="button" className="btn small" onClick={() => void controller.refreshInventory()}>
              刷新本地清单
            </button>
          ) : null}
          <button
            type="button"
            className="btn small"
            onClick={() => controller.clearOperationError(pageOperationError.kind)}
          >
            关闭提示
          </button>
        </div>
      ) : null}

      {snapshot.pending.saved ? (
        <div className="banner market-pending" role="status">
          <span className="market-pending-text">{pendingMessage}</span>
          {restartAvailability.canRestart ? (
            <button
              type="button"
              className="btn primary"
              disabled={snapshot.operation !== null}
              onClick={() => void controller.restart()}
            >
              {snapshot.operation?.kind === "restart" ? "重启中…" : "立即重启"}
            </button>
          ) : settingsSettled ? (
            <span className="market-pending-hint">{RESTART_UNAVAILABLE_NOTICE}</span>
          ) : null}
        </div>
      ) : null}

      <div ref={listRegionRef} tabIndex={-1} className="market-list-region">
        {snapshot.tab === "installed" ? renderInstalledSection() : renderCatalogSection()}
      </div>

      {snapshot.preview ? (
        <PluginConfirmDialog
          title="安装确认"
          confirmLabel="安装"
          busy={snapshot.operation?.kind === "market-install"}
          fallbackFocusRef={listRegionRef}
          onClose={() => {
            if (snapshot.operation?.kind !== "market-install") controller.closePreview();
          }}
          onConfirm={() => {
            setLocalNotice(null);
            void controller.confirmMarket();
          }}
        >
          <p>
            安装 {snapshot.preview.displayName}（{snapshot.preview.detail.name}）？安装后重启生效。
          </p>
          <p className="hint market-meta">
            版本 {snapshot.preview.detail.version} · {formatMarketSize(snapshot.preview.detail.size)} · sha256{" "}
            {snapshot.preview.detail.sha256}
          </p>
          <p className="banner" role="note">
            签名用于验证来源与完整性；插件代码仍以当前用户权限运行，请仅安装你信任的插件。
          </p>
        </PluginConfirmDialog>
      ) : null}

      {localDialogOpen ? (
        <PluginConfirmDialog
          title="从本地安装插件"
          confirmLabel="安装"
          busy={localBusy}
          confirmDisabled={localConfirmDisabled}
          fallbackFocusRef={listRegionRef}
          onClose={closeLocalDialog}
          onConfirm={() => void submitLocalInstall()}
        >
          <p className="hint">
            支持本地目录或 .tgz 安装包，不支持 GitHub、URL 或远程仓库。本地安装不经过市场签名与制品完整性校验链，插件以当前本机用户权限运行；模型工具护栏不等于插件代码沙箱，安装后重启生效。
          </p>
          <div className="row">
            <input
              ref={pathInputRef}
              className="search-input market-path-input"
              value={localPath}
              placeholder="输入本地目录或 .tgz 的绝对路径"
              aria-label="本地插件路径"
              disabled={localBusy}
              onChange={(event) => {
                setLocalPath(event.target.value);
                if (localOpError?.outcome === "failed") {
                  controller.clearOperationError("local-install");
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !localConfirmDisabled) {
                  event.preventDefault();
                  void submitLocalInstall();
                }
              }}
            />
            <button
              ref={pickButtonRef}
              type="button"
              className="btn"
              disabled={localBusy}
              aria-disabled={picking ? "true" : undefined}
              onClick={() => void pickLocalDirectory()}
            >
              {picking ? "选择中…" : "浏览目录…"}
            </button>
          </div>
          {pickerNotice ? (
            <p className="hint" role="status">
              {pickerNotice}
            </p>
          ) : null}
          {snapshot.inventory.phase === "idle" || snapshot.inventory.phase === "loading" ? (
            <p className="hint">正在读取本地插件清单，请稍候…</p>
          ) : snapshot.inventory.phase === "error" ? (
            <div className="banner error" role="alert">
              <span>无法读取本地插件清单：{snapshot.inventory.error}</span>
              <button
                type="button"
                className="btn small"
                disabled={localBusy}
                onClick={() => void controller.refreshInventory()}
              >
                重试读取本地状态
              </button>
            </div>
          ) : null}
          {localOpError ? (
            <div className="banner error" role="alert">
              <span>{localOpError.message}</span>
              {localOpUnknown ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={localBusy || localReconciling}
                  onClick={() => void refreshLocalReconcile()}
                >
                  刷新本地清单核对
                </button>
              ) : null}
            </div>
          ) : null}
        </PluginConfirmDialog>
      ) : null}

      {removeTarget !== null ? (
        <PluginConfirmDialog
          title="移除插件"
          confirmLabel="移除"
          busy={removeBusy}
          confirmDisabled={removeConfirmDisabled}
          fallbackFocusRef={listRegionRef}
          onClose={closeRemoveDialog}
          onConfirm={() => void submitRemove()}
        >
          <p>
            确定要移除 <strong>{removeTarget}</strong> 吗？移除后重启不再加载。
          </p>
          {snapshot.inventory.phase === "idle" || snapshot.inventory.phase === "loading" ? (
            <p className="hint">正在读取本地插件清单，请稍候…</p>
          ) : snapshot.inventory.phase === "error" ? (
            <div className="banner error" role="alert">
              <span>无法读取本地插件清单：{snapshot.inventory.error}</span>
              <button
                type="button"
                className="btn small"
                disabled={removeBusy}
                onClick={() => void controller.refreshInventory()}
              >
                重试读取本地状态
              </button>
            </div>
          ) : null}
          {removeOpError ? (
            <div className="banner error" role="alert">
              <span>{removeOpError.message}</span>
              {removeOpUnknown ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={removeBusy || removeReconciling}
                  onClick={() => void refreshRemoveReconcile()}
                >
                  刷新本地清单核对
                </button>
              ) : null}
            </div>
          ) : null}
        </PluginConfirmDialog>
      ) : null}
    </div>
  );
}
