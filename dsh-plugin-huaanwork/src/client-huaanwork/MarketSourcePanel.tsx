import { useEffect, useId, useRef, useState } from "react";

import type { DesktopMarketProvider } from "../client/desktop-settings-api.ts";
import {
  RESTART_CANCELLED_NOTICE,
  RESTART_CANCELLED_REMOVED_NOTICE,
  RESTART_UNAVAILABLE_NOTICE,
} from "./logic/market.ts";
import type { MarketErrorPresentation } from "./logic/marketErrors.ts";
import type { PluginMarketController, PluginMarketSnapshot } from "./logic/pluginMarketController.ts";
import { resolveRestartAvailability } from "./logic/restartAvailability.ts";
import PluginConfirmDialog from "./PluginConfirmDialog.tsx";

export default function MarketSourcePanel({
  snapshot,
  controller,
  onConfirmingChange,
}: {
  snapshot: PluginMarketSnapshot;
  controller: PluginMarketController;
  onConfirmingChange?: (open: boolean) => void;
}) {
  const switchId = useId();
  const switchRef = useRef<HTMLInputElement>(null);
  const confirmSessionRef = useRef(0);
  const prevScopeRef = useRef<string | null>(snapshot.scope);
  const onConfirmingChangeRef = useRef(onConfirmingChange);
  onConfirmingChangeRef.current = onConfirmingChange;
  const [confirming, setConfirming] = useState<DesktopMarketProvider | null>(null);
  const [reconcilingSource, setReconcilingSource] = useState(false);

  const isConfirming = confirming !== null;
  useEffect(() => {
    onConfirmingChangeRef.current?.(isConfirming);
    return () => {
      onConfirmingChangeRef.current?.(false);
    };
  }, [isConfirming]);

  useEffect(() => {
    const prev = prevScopeRef.current;
    if (snapshot.scope !== null) {
      prevScopeRef.current = snapshot.scope;
    }
    if (prev !== null && snapshot.scope !== null && prev !== snapshot.scope) {
      confirmSessionRef.current += 1;
      setConfirming(null);
      setReconcilingSource(false);
    }
  }, [snapshot.scope]);

  const anyBusy = snapshot.operation !== null;
  const sourceBusy =
    snapshot.operation?.kind === "source" || snapshot.operation?.kind === "restart";
  const sourceOpError = snapshot.operationError?.kind === "source" ? snapshot.operationError : null;
  const sourceUnknown = sourceOpError?.outcome === "unknown";

  const panelOpError =
    confirming === null &&
    snapshot.operationError !== null &&
    (snapshot.operationError.kind === "source" || snapshot.operationError.kind === "restart")
      ? snapshot.operationError
      : null;

  const settingsLoading = snapshot.settings.phase === "idle" || snapshot.settings.phase === "loading";
  const settingsReady = snapshot.settings.phase === "ready" ? snapshot.settings.value : null;
  const requested = settingsReady?.market.requested ?? null;
  const effective = settingsReady?.market.effective ?? null;
  const isLegacyRequested = requested !== null && requested !== "disabled" && requested !== "huaanwork-market";
  const isLegacyEffective = effective !== null && effective !== "disabled" && effective !== "huaanwork-market";
  const shouldShowRemoteState =
    snapshot.settings.phase === "error" || effective === "huaanwork-market";

  const pendingPluginMessage =
    snapshot.pending.hasRemove && !snapshot.pending.hasInstall && !snapshot.pending.uncertain
      ? RESTART_CANCELLED_REMOVED_NOTICE
      : snapshot.pending.hasInstall && !snapshot.pending.hasRemove && !snapshot.pending.uncertain
        ? RESTART_CANCELLED_NOTICE
        : "变更已保存，重启后生效";
  const marketRestartAction =
    snapshot.marketState.phase === "ready" && snapshot.marketState.value.desktopActions.requestRestart === true;
  const pluginRestartAvailability = resolveRestartAvailability({
    marketRestartAction,
    desktopRestartRoute: settingsReady !== null,
  });

  function openConfirm(target: DesktopMarketProvider) {
    if (anyBusy || confirming !== null) return;
    confirmSessionRef.current += 1;
    setReconcilingSource(false);
    controller.clearOperationError("source");
    setConfirming(target);
  }

  function closeConfirm() {
    if (sourceBusy) return;
    confirmSessionRef.current += 1;
    setReconcilingSource(false);
    controller.clearOperationError("source");
    setConfirming(null);
  }

  async function submitConfirm() {
    if (confirming === null || anyBusy || sourceUnknown || reconcilingSource) return;
    const session = confirmSessionRef.current;
    const result = await controller.selectMarket(confirming);
    if (confirmSessionRef.current !== session) return;
    if (result.outcome === "restarting" || result.outcome === "saved") {
      confirmSessionRef.current += 1;
      setReconcilingSource(false);
      setConfirming(null);
    }
  }

  async function refreshSourceUnknown() {
    if (sourceBusy || reconcilingSource) return;
    const session = confirmSessionRef.current;
    setReconcilingSource(true);
    try {
      const refreshed = await controller.refreshSettings();
      if (refreshed === null || confirmSessionRef.current !== session) return;
      confirmSessionRef.current += 1;
      setReconcilingSource(false);
      controller.clearOperationError("source");
      setConfirming(null);
    } finally {
      if (confirmSessionRef.current === session) {
        setReconcilingSource(false);
      }
    }
  }

  function renderDetailsBody() {
    if (settingsLoading) {
      return <p className="hint">正在读取来源与校验信息…</p>;
    }
    if (shouldShowRemoteState) {
      if (snapshot.marketState.phase === "ready") {
        const state = snapshot.marketState.value;
        return (
          <dl>
            <dt>来源地址</dt>
            <dd>{state.origin}</dd>
            <dt>信任状态</dt>
            <dd>{state.verification.ready ? "信任锚已配置" : "信任锚未配置"}</dd>
            {state.verification.currentKeyId ? (
              <>
                <dt>当前公钥</dt>
                <dd>{state.verification.currentKeyId}</dd>
              </>
            ) : null}
            <dt>已接受清单修订</dt>
            <dd>{state.catalog.maxAcceptedRevision ?? "尚无"}</dd>
          </dl>
        );
      }
      if (snapshot.marketState.phase === "error") {
        return <p className="hint">来源与校验信息当前不可读取。</p>;
      }
      return <p className="hint">正在读取来源与校验信息…</p>;
    }
    if (effective === "disabled") {
      return <p className="hint">市场未启用，来源与校验信息暂不可读取。</p>;
    }
    return <p className="hint">当前生效来源为 {effective}，未加载华安内网市场校验信息。</p>;
  }

  return (
    <div className="market-sources">
      <h4>市场设置</h4>
      {snapshot.notice && !(
        snapshot.pending.saved && !snapshot.notice.error && snapshot.notice.text === pendingPluginMessage
      ) ? (
        <div
          className={snapshot.notice.error ? "banner error" : "banner"}
          role={snapshot.notice.error ? "alert" : "status"}
        >
          <span>{snapshot.notice.text}</span>
          <button type="button" className="btn small" onClick={() => controller.clearNotice()}>
            关闭提示
          </button>
        </div>
      ) : null}

      {panelOpError ? (
        <div className="banner error" role="alert">
          <span>{panelOpError.message}</span>
          <button
            type="button"
            className="btn small"
            onClick={() => controller.clearOperationError(panelOpError.kind)}
          >
            关闭提示
          </button>
        </div>
      ) : null}

      {settingsLoading ? (
        <p className="panel-empty">正在读取当前市场来源…</p>
      ) : snapshot.settings.phase === "error" ? (
        <div className="banner error" role="alert">
          <span>无法读取当前市场来源：{snapshot.settings.error}</span>
          <button
            type="button"
            className="btn small"
            onClick={() => void controller.refreshSettings()}
          >
            重试
          </button>
        </div>
      ) : settingsReady !== null && requested !== null && effective !== null ? (
        <>
          <div className="market-switch-row">
            <label htmlFor={switchId}>启用内网插件市场</label>
            <input
              ref={switchRef}
              id={switchId}
              type="checkbox"
              role="switch"
              className="market-switch"
              checked={requested === "huaanwork-market"}
              disabled={anyBusy}
              onChange={() =>
                openConfirm(requested === "huaanwork-market" ? "disabled" : "huaanwork-market")
              }
            />
          </div>
          <p className="hint">关闭后，仍可管理与安装本地插件。</p>

          {requested === "huaanwork-market" && effective === "disabled" ? (
            <p className="hint">已保存启用「华安内网市场」，重启应用后生效。</p>
          ) : requested === "disabled" && effective === "huaanwork-market" ? (
            <p className="hint">华安内网市场当前仍运行，重启后停用。</p>
          ) : requested === "disabled" && effective === "disabled" ? (
            <p className="hint">市场未启用。</p>
          ) : null}

          {isLegacyRequested || isLegacyEffective ? (
            <div className="row">
              <p className="hint">
                当前配置来源：{requested}
                {requested !== effective ? `（当前生效：${effective}）` : ""}
              </p>
              {isLegacyRequested ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={anyBusy}
                  onClick={() => openConfirm("disabled")}
                >
                  停用当前来源
                </button>
              ) : null}
            </div>
          ) : null}

          <p className="hint">
            来源地址由企业部署方配置，此处不可修改。当前仅支持企业统一配置的单一受信任源。
          </p>
        </>
      ) : null}

      {settingsReady !== null && requested !== null && effective !== null && requested !== effective ? (
        <div className="banner market-pending" role="status" data-testid="restart-pending-banner">
          <span className="market-pending-text">
            {snapshot.pending.saved
              ? "已保存来源变更与插件增删，重启应用后生效；取消重启不会撤销已保存选择。"
              : "已保存来源变更，重启应用后生效；取消重启不会撤销已保存选择。"}
          </span>
          {resolveRestartAvailability({
            marketRestartAction: false,
            desktopRestartRoute: true,
          }).canRestart ? (
            <button
              type="button"
              className="btn primary"
              disabled={snapshot.operation !== null}
              onClick={() => void controller.restart("desktop-route")}
            >
              {snapshot.operation?.kind === "restart" ? "重启中…" : "立即重启"}
            </button>
          ) : (
            <span className="market-pending-hint">{RESTART_UNAVAILABLE_NOTICE}</span>
          )}
        </div>
      ) : snapshot.pending.saved ? (
        <div className="banner market-pending" role="status">
          <span className="market-pending-text">{pendingPluginMessage}</span>
          {pluginRestartAvailability.canRestart ? (
            <button
              type="button"
              className="btn primary"
              disabled={snapshot.operation !== null}
              onClick={() => void controller.restart()}
            >
              {snapshot.operation?.kind === "restart" ? "重启中…" : "立即重启"}
            </button>
          ) : !settingsLoading ? (
            <span className="market-pending-hint">{RESTART_UNAVAILABLE_NOTICE}</span>
          ) : null}
        </div>
      ) : null}

      {shouldShowRemoteState ? (
        snapshot.marketState.phase === "error" ? (
          <ErrorPanel
            presentation={snapshot.marketState.error}
            onRetry={() => void controller.refreshMarketState()}
          />
        ) : snapshot.marketState.phase === "ready" ? (
          <p className="hint">
            华安内网市场：{snapshot.marketState.value.verification.ready ? "信任锚已配置" : "信任锚未配置"}
          </p>
        ) : (
          <p className="hint">读取来源状态中…</p>
        )
      ) : settingsReady !== null ? (
        <p className="hint">
          {effective === "disabled" ? "市场状态：未启用" : `当前生效来源：${effective}`}
        </p>
      ) : null}

      <details className="market-details">
        <summary tabIndex={0}>查看来源与校验信息</summary>
        {renderDetailsBody()}
      </details>

      {confirming !== null ? (
        <PluginConfirmDialog
          title="切换市场来源"
          confirmLabel="保存并重启"
          busy={sourceBusy}
          confirmDisabled={sourceUnknown || anyBusy || reconcilingSource}
          fallbackFocusRef={switchRef}
          onClose={closeConfirm}
          onConfirm={() => void submitConfirm()}
        >
          <p className="hint">
            {confirming === "huaanwork-market"
              ? "启用后重启加载企业内网市场。"
              : "关闭后不加载市场，仍可管理与安装本地插件。"}
          </p>
          <p className="hint">
            确认后将保存选择并在需要时请求重启；在重启确认中选择「取消」不会撤销已保存选择，下次启动时生效。
          </p>
          {sourceOpError ? (
            <div className="banner error" role="alert">
              <span>{sourceOpError.message}</span>
              {sourceUnknown ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={sourceBusy || reconcilingSource}
                  onClick={() => void refreshSourceUnknown()}
                >
                  刷新设置状态
                </button>
              ) : null}
            </div>
          ) : null}
        </PluginConfirmDialog>
      ) : null}
    </div>
  );
}

/**
 * 市场错误态展示：unreachable 保持 canBypass，校验/sha256/预检失败 fail-closed。
 */
export function ErrorPanel({
  presentation,
  onRetry,
  retrying = false,
  onDismiss,
}: {
  presentation: MarketErrorPresentation;
  onRetry?: () => void;
  retrying?: boolean;
  onDismiss?: () => void;
}) {
  return (
    <div className="market-error" role="alert">
      <p className="market-error-title">{presentation.title}</p>
      <p className="hint">{presentation.body}</p>
      <div className="row">
        {onRetry ? (
          <button
            type="button"
            className="btn small market-retry-btn"
            disabled={retrying}
            onClick={onRetry}
          >
            {retrying ? "正在重试…" : "重试"}
          </button>
        ) : null}
        {onDismiss ? (
          <button type="button" className="btn small" onClick={onDismiss}>
            关闭提示
          </button>
        ) : null}
      </div>
    </div>
  );
}
