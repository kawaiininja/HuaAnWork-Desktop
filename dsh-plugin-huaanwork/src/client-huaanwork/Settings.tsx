import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { useModalLayer } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ThemePref } from "./logic/accountStatus.ts";
import { looksLikeLanUrl } from "./logic/agentsLogic.ts";
import { formatOsObserverStatusText, isOsObserverStatus } from "./logic/osObserverStatus.ts";
import type { PluginMarketController, PluginMarketSnapshot } from "./logic/pluginMarketController.ts";
import {
  clampSettingsPanelOffset,
  panelRectAtZero,
  type PanelOffset,
  type PanelRect,
} from "./logic/settingsPanelGeometry.ts";
import MarketSourcePanel from "./MarketSourcePanel.tsx";
import type {
  OsObserverStatus,
  SkillSuggestionAckOsDisclosureResult,
  SkillSuggestionListResult,
  SkillSuggestionOpenOsPermissionsResult,
  SkillSuggestionResetFiltersResult,
  TestEmbeddingResult,
} from "./rpc-types.ts";
import { rpcCall } from "./api.ts";
import QualitySection from "./QualitySection.tsx";
import { DESKTOP_AUTHOR_SIGNATURE } from "../product-identity.ts";

export type SettingsSection = "model" | "appearance" | "account" | "plugins" | "permissions" | "quality";

export type ModelEntry = {
  id: string;
  name: string;
  base_url: string;
  model: string;
  api_key: string;
  /** 视觉能力标记（M2-2）：模型表单勾选/取消；未定义等同 false。 */
  supports_vision?: boolean;
};

/** 知识库 Embedding 配置（M2-3）：与宿主 `KnowledgeEmbeddingSettings` 同形，保存时整对象提交。 */
export type KnowledgeEmbeddingPayload = {
  enabled: boolean;
  base_url: string;
  model: string;
  api_key: string;
};

export type ModelSettingsPayload = {
  base_url?: string;
  model?: string;
  api_key?: string;
  models?: ModelEntry[];
  active_model_id?: string;
  /** 公网开关：缺省 false（本机+局域网）。 */
  allow_network?: boolean;
  /** 存在启用中的非手动任务时阻止系统睡眠：缺省 true。 */
  keep_awake?: boolean;
  /** 护栏策略档位：ask / smart / full；缺省按 ask 处理。 */
  guard_mode?: string;
  /** 同时执行的项目任务上限；宿主写入生效值（1–8，缺省 3）。 */
  max_concurrent_turns?: number;
  /** 知识库视觉转写选用的模型条目 id：缺省 ""（自动跟随当前激活模型）。 */
  knowledge_vision_model_id?: string;
  /** 知识库 Embedding 配置：缺省停用；保存必须整对象提交（宿主按整对象替换）。 */
  knowledge_embedding?: KnowledgeEmbeddingPayload;
  /** 自动发现可复用技能：缺省 true（按 !== false 解析，关闭须显式 false）。 */
  skill_discovery_enabled?: boolean;
  /** 系统级操作监测首次披露已确认：缺省 false（按 === true 解析，Windows 全局钩子门控）。 */
  os_observer_disclosure_acked?: boolean;
};

const DEFAULT_BASE_URL = "http://127.0.0.1:11434/v1";

/** 设置页尚未读到宿主值时显示的缺省上限（与宿主 DEFAULT_MAX_CONCURRENT_TURNS 一致）。 */
const DEFAULT_MAX_CONCURRENT_TURNS = 3;
/** 宿主接受的并发上限范围（与宿主 parseConcurrentTurns 一致）；越界值在客户端先夹紧。 */
const MIN_CONCURRENT_TURNS = 1;
const MAX_CONCURRENT_TURNS = 8;

/**
 * 并发上限的客户端夹紧：与宿主 `parseConcurrentTurns` 同规则——非整数回落缺省 3，
 * 越界夹到 1–8，其余原样。输入框先写夹紧值，宿主回写的生效值仍会覆盖它。
 *
 * @param value 输入框读到的数字
 * @returns 落在 1–8 内的整数；非整数时回落缺省上限
 */
export function clampConcurrentTurns(value: number): number {
  if (!Number.isInteger(value)) return DEFAULT_MAX_CONCURRENT_TURNS;
  if (value < MIN_CONCURRENT_TURNS) return MIN_CONCURRENT_TURNS;
  if (value > MAX_CONCURRENT_TURNS) return MAX_CONCURRENT_TURNS;
  return value;
}

/**
 * 发送区实际使用的模型 id：本标签的选择 > 子任务记住的模型 > 全局当前模型。
 * 新任务没有任务记录时落到 `active_model_id`；已有 `task.modelId` 时用它的值。
 */
export function resolveSendModelId(
  picks: Readonly<Record<string, string>>,
  tabId: string,
  taskModelId: string | undefined,
  activeModelId: string,
): string {
  return picks[tabId] ?? taskModelId ?? activeModelId;
}

export function modelDisplayName(entry: Pick<ModelEntry, "name" | "model"> | undefined, fallback = "未设置模型"): string {
  if (!entry) return fallback;
  return entry.name.trim() || entry.model.trim() || fallback;
}

export function applySettingsModels(settings: ModelSettingsPayload): {
  models: ModelEntry[];
  activeId: string;
  label: string;
} {
  const models = settings.models ?? [];
  const active = models.find((entry) => entry.id === settings.active_model_id) ?? models[0];
  return {
    models,
    activeId: active?.id ?? "",
    label: modelDisplayName(active, settings.model || "未设置模型"),
  };
}

/** Embedding 配置的零值：停用且三字段为空（与宿主 `DEFAULT_KNOWLEDGE_EMBEDDING` 一致）。 */
const EMPTY_KNOWLEDGE_EMBEDDING: KnowledgeEmbeddingPayload = {
  enabled: false,
  base_url: "",
  model: "",
  api_key: "",
};

/** 把 `settings.get` 的不确定载荷收敛成完整四字段；非对象整体回到零值。 */
function normalizeKnowledgeEmbedding(value: unknown): KnowledgeEmbeddingPayload {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...EMPTY_KNOWLEDGE_EMBEDDING };
  const record = value as Record<string, unknown>;
  return {
    enabled: record.enabled === true,
    base_url: typeof record.base_url === "string" ? record.base_url : "",
    model: typeof record.model === "string" ? record.model : "",
    api_key: typeof record.api_key === "string" ? record.api_key : "",
  };
}

/**
 * 生效视觉状态的浏览器侧镜像：与 M2-2 宿主 `resolveVisionModel` 同规则（空 id 跟随
 * 激活模型；显式 id 只认同时存在且 `supports_vision === true` 的条目），任何不满足
 * 一律视为未启用，绝不回落普通文本模型。宿主模块 `vision-config.ts` 拉 `node:crypto`，
 * 因此这里只能内联推导，不能 import。
 */
function resolveVisionDisplay(
  models: ModelEntry[],
  activeId: string,
  savedId: string,
): { readonly savedId: string; readonly enabled: boolean; readonly invalid: boolean } {
  if (savedId === "") {
    const active = models.find((entry) => entry.id === activeId);
    return { savedId, enabled: active?.supports_vision === true, invalid: false };
  }
  const target = models.find((entry) => entry.id === savedId);
  const enabled = target?.supports_vision === true;
  return { savedId, enabled, invalid: !enabled };
}

function visionStatusText(
  state: ReturnType<typeof resolveVisionDisplay>,
  models: ModelEntry[],
): string {
  if (state.savedId === "") {
    return state.enabled ? "已生效：跟随当前激活模型" : "未启用（当前激活模型不支持视觉）";
  }
  if (!state.enabled) {
    return "未启用（已保存的视觉模型已失效：模型已删除或未勾选视觉支持）";
  }
  const target = models.find((entry) => entry.id === state.savedId);
  return `已生效：使用所选视觉模型（${modelDisplayName(target)}）`;
}

/**
 * Embedding 生效状态的浏览器侧镜像：与宿主 `completeEmbeddingContext` /
 * `normalizeEmbeddingBaseUrl` 同规则——启用、地址与模型非空，且 base URL 能被
 * `new URL` 解析为不含凭据、查询串、片段的 http(s) 地址。宿主模块拉
 * `node:crypto`，因此这里只能内联镜像，不能 import。
 */
function isCompleteEmbeddingEndpoint(draft: KnowledgeEmbeddingPayload): boolean {
  if (!draft.enabled || !draft.base_url.trim() || !draft.model.trim()) return false;
  try {
    const url = new URL(draft.base_url.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    if (url.username !== "" || url.password !== "") return false;
    if (url.search !== "" || url.hash !== "") return false;
    return true;
  } catch {
    return false;
  }
}

/** G4-M4：仅可解析的 http(s) 地址才参与联网告警判定；无效地址的问题是「配置未完整」。 */
function isParseableHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Embedding 开关三项状态：停用保留配置 / 启用但配置不完整或地址无效 / 已启用。 */
function embeddingStatusText(draft: KnowledgeEmbeddingPayload): { readonly text: string; readonly tone: string } {
  if (!draft.enabled) return { text: "已停用，配置已保留", tone: "off" };
  if (!isCompleteEmbeddingEndpoint(draft)) return { text: "配置未完整", tone: "warn" };
  return { text: "已启用：语义向量检索参与知识库检索", tone: "on" };
}

/**
 * `knowledge.testEmbedding` 稳定 errorCode → 自有中文。已知 code 不展示上游整句
 * （共享 mask 对默认端口 URL 有尾随中文吞并缺陷）；未知 code 才回落脱敏 `error`。
 */
const TEST_EMBEDDING_ERROR_TEXT: Readonly<Record<string, string>> = {
  "network-blocked": "网络被拦截：当前未允许接入公网，仅本机与局域网端点可用",
  "invalid-url": "接口地址无效",
  "invalid-response": "Embedding 响应无效",
  timeout: "连接超时",
  aborted: "请求已取消",
  "network-error": "网络请求失败",
  "redirect-blocked": "服务返回重定向，已按安全策略拦截",
  "http-error": "服务返回错误状态",
};

type EmbeddingTestState =
  | { readonly status: "idle" }
  | { readonly status: "pending" }
  | { readonly status: "ok"; readonly dims: number; readonly latencyMs: number }
  | { readonly status: "error"; readonly text: string; readonly jump: boolean };

type Draft = {
  id: string;
  name: string;
  base_url: string;
  model: string;
  api_key: string;
  existing: boolean;
  supports_vision?: boolean;
};

type Props = {
  onClose: () => void;
  section: SettingsSection;
  onSectionChange: (section: SettingsSection) => void;
  theme: ThemePref;
  onThemeChange: (theme: ThemePref) => Promise<void>;
  username: string;
  onChangePassword: (current: string, next: string) => Promise<void>;
  onModelsChange?: (settings: ModelSettingsPayload) => void;
  /** Task 10：上一次持有系统防睡眠断言的尝试是否失败（或该 OS 不支持）；App 侧根据
   * automation.list 刷新后的判定结果调用 Rust command 后回填，此处只读展示静态提示。 */
  keepAwakeUnavailable: boolean;
  /** 质检页保存公用机配置成功后通知 App(自增 agentChangeSignal,智能体页据此重拉)。 */
  onAgentsConfigSaved?: () => void;
  pluginMarket: {
    snapshot: PluginMarketSnapshot;
    controller: PluginMarketController;
  };
  onOpenPluginMarket: () => void;
  /** 自动发现开关或 OS 披露确认变更后通知 App 刷新权威候选列表（含 enabled 与 osObserverStatus）。 */
  onSkillDiscoveryChange?: () => void;
  /** 宿主推送 `skill-suggestion/changed`（含 macOS 授权后 OS 状态异步翻转）时递增，触发权限页静默重拉。 */
  skillDiscoverySignal?: number;
};

export function ModelChip({
  label,
  models,
  activeId,
  onSelect,
  onManage,
}: {
  label: string;
  models: ModelEntry[];
  activeId: string;
  onSelect: (id: string) => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState({ top: 0, left: 0, placed: false });
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function closeMenu() {
    setOpen(false);
    setMenuPos((prev) => ({ ...prev, placed: false }));
  }

  useEffect(() => {
    if (!open) return;
    const dismiss = () => {
      setOpen(false);
      setMenuPos((prev) => ({ ...prev, placed: false }));
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && (menuRef.current?.contains(target) || btnRef.current?.contains(target))) return;
      dismiss();
    };
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const btn = btnRef.current;
    const menu = menuRef.current;
    if (!btn || !menu) return;
    const rect = btn.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let top = rect.top - mh - 6;
    let left = rect.left;
    if (top < 8) top = rect.bottom + 6;
    if (left + mw > window.innerWidth - 8) left = window.innerWidth - mw - 8;
    if (left < 8) left = 8;
    setMenuPos({ top, left, placed: true });
  }, [open]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      btnRef.current?.focus();
    }
  }

  if (!label) return null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={open ? "chip pick" : "chip"}
        title="切换模型或打开设置"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          if (models.length === 0) {
            onManage();
            return;
          }
          setOpen((prev) => !prev);
        }}
      >
        {label}
      </button>
      {open ? (
        <div
          ref={menuRef}
          className="context-menu model-menu"
          role="menu"
          style={{ top: menuPos.top, left: menuPos.left, visibility: menuPos.placed ? "visible" : "hidden" }}
          onKeyDown={onMenuKeyDown}
        >
          {models.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="menuitem"
              className={entry.id === activeId ? "context-menu-item on" : "context-menu-item"}
              onClick={() => {
                closeMenu();
                if (entry.id !== activeId) onSelect(entry.id);
              }}
            >
              <span>{modelDisplayName(entry)}</span>
              {entry.id === activeId ? <span className="kbd">当前</span> : null}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            className="context-menu-item"
            onClick={() => {
              closeMenu();
              onManage();
            }}
          >
            管理模型…
          </button>
        </div>
      ) : null}
    </>
  );
}

const ICON_PROPS = {
  viewBox: "0 0 16 16",
  width: 14,
  height: 14,
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.4,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

function IconModel() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="3" y="4" width="10" height="8" rx="1.5" />
      <path d="M6 2.5v1.5M10 2.5v1.5M6 12v1.5M10 12v1.5M2.5 7h1.5M2.5 9h1.5M12 7h1.5M12 9h1.5" />
    </svg>
  );
}

function IconAppearance() {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="8" cy="8" r="2.4" />
      <path d="M8 2.5v1.6M8 11.9v1.6M2.5 8h1.6M11.9 8h1.6M4.1 4.1l1.1 1.1M10.8 10.8l1.1 1.1M4.1 11.9l1.1-1.1M10.8 5.2l1.1-1.1" />
    </svg>
  );
}

function IconAccount() {
  return (
    <svg {...ICON_PROPS}>
      <circle cx="8" cy="6" r="2.2" />
      <path d="M3.5 13c.6-2.4 2.2-3.6 4.5-3.6s3.9 1.2 4.5 3.6" />
    </svg>
  );
}

function IconPlugins() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M5.5 2.5v3M10.5 2.5v3M4 5.5h8v2.5a4 4 0 0 1-8 0zM8 12v2" />
    </svg>
  );
}

function IconShield() {
  return (
    <svg {...ICON_PROPS}>
      <path d="M8 2.5l4.5 1.6v3.4c0 2.9-1.9 4.9-4.5 6-2.6-1.1-4.5-3.1-4.5-6V4.1z" />
      <path d="M6.1 7.9l1.3 1.3 2.5-2.5" />
    </svg>
  );
}

function IconQuality() {
  return (
    <svg {...ICON_PROPS}>
      <rect x="3.5" y="3" width="9" height="11" rx="1.5" />
      <path d="M6 3V1.8h4V3" />
      <path d="M5.8 8.8l1.5 1.5 2.9-2.9" />
    </svg>
  );
}

const NAV: { id: SettingsSection; label: string; icon: ReactNode }[] = [
  { id: "account", label: "账户", icon: <IconAccount /> },
  { id: "appearance", label: "外观", icon: <IconAppearance /> },
  { id: "model", label: "模型", icon: <IconModel /> },
  { id: "plugins", label: "插件", icon: <IconPlugins /> },
  { id: "quality", label: "质检", icon: <IconQuality /> },
  { id: "permissions", label: "权限", icon: <IconShield /> },
];

const THEME_SEGMENTS: { id: ThemePref; label: string }[] = [
  { id: "light", label: "浅色" },
  { id: "dark", label: "深色" },
  { id: "system", label: "跟随系统" },
];

function emptyDraft(baseUrl: string): Draft {
  return {
    id: crypto.randomUUID(),
    name: "",
    base_url: baseUrl || DEFAULT_BASE_URL,
    model: "",
    api_key: "",
    existing: false,
  };
}

const PANEL_GEOMETRY_EPSILON = 1e-6;

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= PANEL_GEOMETRY_EPSILON;
}

function toPanelRect(rect: DOMRectReadOnly): PanelRect {
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
  };
}

type MeasuredPanelGeometry = {
  boundsRect: PanelRect;
  panelRect: PanelRect;
};

type ActivePanelDrag = {
  pointerId: number;
  element: HTMLDivElement;
  startX: number;
  startY: number;
  originOffset: PanelOffset;
  bounds: PanelRect;
  panelAtZero: PanelRect;
};

type PanelGeometrySnapshot = {
  bounds: PanelRect;
  panelWidth: number;
  panelHeight: number;
};

export default function Settings({
  onClose,
  section,
  onSectionChange,
  theme,
  onThemeChange,
  username,
  onChangePassword,
  onModelsChange,
  keepAwakeUnavailable,
  onAgentsConfigSaved,
  pluginMarket,
  onOpenPluginMarket,
  onSkillDiscoveryChange,
  skillDiscoverySignal,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const dragHandleRef = useRef<HTMLDivElement>(null);
  const panelOffsetRef = useRef<PanelOffset>({ x: 0, y: 0 });
  const committedPanelOffsetRef = useRef<PanelOffset>({ x: 0, y: 0 });
  const panelGeometrySnapshotRef = useRef<PanelGeometrySnapshot | null>(null);
  const panelDragRef = useRef<ActivePanelDrag | null>(null);
  const [panelOffset, setPanelOffset] = useState<PanelOffset>({ x: 0, y: 0 });
  const [panelDragging, setPanelDragging] = useState(false);

  useLayoutEffect(() => {
    committedPanelOffsetRef.current = panelOffset;
  }, [panelOffset]);

  const resolveBoundsElement = useCallback(
    () => dialogRef.current?.closest<HTMLElement>(".app-shell") ?? dialogRef.current,
    [],
  );

  const applyPanelOffset = useCallback((next: PanelOffset) => {
    const current = panelOffsetRef.current;
    if (Object.is(current.x, next.x) && Object.is(current.y, next.y)) return;
    panelOffsetRef.current = next;
    setPanelOffset(next);
  }, []);

  const endActivePanelDrag = useCallback((expectedPointerId?: number) => {
    const active = panelDragRef.current;
    if (!active) {
      setPanelDragging(false);
      return;
    }
    if (expectedPointerId !== undefined && active.pointerId !== expectedPointerId) return;
    panelDragRef.current = null;
    setPanelDragging(false);
    try {
      if (active.element.hasPointerCapture(active.pointerId)) {
        active.element.releasePointerCapture(active.pointerId);
      }
    } catch {
      // Capture may already have been released by the platform.
    }
  }, []);

  const measurePanelGeometry = useCallback((): MeasuredPanelGeometry | null => {
    const panel = panelRef.current;
    const boundsEl = resolveBoundsElement();
    if (!panel || !boundsEl) return null;
    return {
      boundsRect: toPanelRect(boundsEl.getBoundingClientRect()),
      panelRect: toPanelRect(panel.getBoundingClientRect()),
    };
  }, [resolveBoundsElement]);

  const commitGeometryAndClamp = useCallback(
    (measured: MeasuredPanelGeometry) => {
      panelGeometrySnapshotRef.current = {
        bounds: measured.boundsRect,
        panelWidth: measured.panelRect.right - measured.panelRect.left,
        panelHeight: measured.panelRect.bottom - measured.panelRect.top,
      };
      const panelAtZero = panelRectAtZero(measured.panelRect, committedPanelOffsetRef.current);
      applyPanelOffset(
        clampSettingsPanelOffset({
          bounds: measured.boundsRect,
          panelAtZero,
          requested: panelOffsetRef.current,
        }),
      );
    },
    [applyPanelOffset],
  );

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const boundsEl = resolveBoundsElement();
    if (!panel || !boundsEl) return;

    const initialMeasured = measurePanelGeometry();
    if (initialMeasured) {
      commitGeometryAndClamp(initialMeasured);
    }

    const onGeometryChange = () => {
      const measured = measurePanelGeometry();
      if (!measured) return;
      const prev = panelGeometrySnapshotRef.current;
      const panelWidth = measured.panelRect.right - measured.panelRect.left;
      const panelHeight = measured.panelRect.bottom - measured.panelRect.top;
      if (
        prev &&
        nearlyEqual(prev.bounds.left, measured.boundsRect.left) &&
        nearlyEqual(prev.bounds.top, measured.boundsRect.top) &&
        nearlyEqual(prev.bounds.right, measured.boundsRect.right) &&
        nearlyEqual(prev.bounds.bottom, measured.boundsRect.bottom) &&
        nearlyEqual(prev.panelWidth, panelWidth) &&
        nearlyEqual(prev.panelHeight, panelHeight)
      ) {
        return;
      }
      endActivePanelDrag();
      commitGeometryAndClamp(measured);
    };

    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(onGeometryChange) : null;
    observer?.observe(panel);
    if (boundsEl !== panel) {
      observer?.observe(boundsEl);
    }
    window.addEventListener("resize", onGeometryChange);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", onGeometryChange);
      endActivePanelDrag();
    };
  }, [commitGeometryAndClamp, endActivePanelDrag, measurePanelGeometry, resolveBoundsElement]);

  const startPanelDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.isPrimary === false || event.button !== 0) return;
      const handle = dragHandleRef.current;
      const panel = panelRef.current;
      const boundsEl = resolveBoundsElement();
      if (!handle || !panel || !boundsEl) return;
      event.preventDefault();
      const boundsRect = toPanelRect(boundsEl.getBoundingClientRect());
      const panelRect = toPanelRect(panel.getBoundingClientRect());
      endActivePanelDrag();
      panelDragRef.current = {
        pointerId: event.pointerId,
        element: handle,
        startX: event.clientX,
        startY: event.clientY,
        originOffset: panelOffsetRef.current,
        bounds: boundsRect,
        panelAtZero: panelRectAtZero(panelRect, committedPanelOffsetRef.current),
      };
      setPanelDragging(true);
      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        endActivePanelDrag(event.pointerId);
      }
    },
    [endActivePanelDrag, resolveBoundsElement],
  );

  const movePanelDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      const active = panelDragRef.current;
      if (!active || active.pointerId !== event.pointerId) return;
      applyPanelOffset(
        clampSettingsPanelOffset({
          bounds: active.bounds,
          panelAtZero: active.panelAtZero,
          requested: {
            x: active.originOffset.x + (event.clientX - active.startX),
            y: active.originOffset.y + (event.clientY - active.startY),
          },
        }),
      );
    },
    [applyPanelOffset],
  );

  const endPanelDrag = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      endActivePanelDrag(event.pointerId);
    },
    [endActivePanelDrag],
  );
  const [sourceConfirming, setSourceConfirming] = useState(false);
  const sourceLocked =
    sourceConfirming ||
    pluginMarket.snapshot.operation?.kind === "source" ||
    pluginMarket.snapshot.operation?.kind === "restart";
  const closeSettings = () => {
    if (!sourceLocked) onClose();
  };
  useModalLayer(dialogRef, true, closeSettings);
  const [models, setModels] = useState<ModelEntry[]>([]);
  const [activeId, setActiveId] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState("");
  const [workAllowNetwork, setWorkAllowNetwork] = useState(false);
  const [keepAwake, setKeepAwakeSetting] = useState(true);
  const [maxConcurrentTurns, setMaxConcurrentTurns] = useState(DEFAULT_MAX_CONCURRENT_TURNS);
  /** 已保存的视觉模型 id（生效状态只按宿主已持久化的值展示）。 */
  const [visionSavedId, setVisionSavedId] = useState("");
  /** 下拉框草稿：点「保存知识库设置」才提交。 */
  const [visionSelection, setVisionSelection] = useState("");
  const [embeddingDraft, setEmbeddingDraft] = useState<KnowledgeEmbeddingPayload>({
    ...EMPTY_KNOWLEDGE_EMBEDDING,
  });
  const [embeddingTest, setEmbeddingTest] = useState<EmbeddingTestState>({ status: "idle" });
  const [currentPassword, setCurrentPassword] = useState("");
  const [nextPassword, setNextPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [skillDiscoveryEnabled, setSkillDiscoveryEnabled] = useState(true);
  const [osDisclosureAcked, setOsDisclosureAcked] = useState(false);
  const [skillSuppressedCount, setSkillSuppressedCount] = useState(0);
  const [skillPendingCount, setSkillPendingCount] = useState(0);
  const [skillStateCorrupt, setSkillStateCorrupt] = useState("");
  const skillDiscoveryInfoSeqRef = useRef(0);
  const prevSkillDiscoverySignalRef = useRef(skillDiscoverySignal);
  const [osObserverStatus, setOsObserverStatus] = useState<OsObserverStatus | null>(null);
  const [discoveryToggleBusy, setDiscoveryToggleBusy] = useState(false);
  const [discoveryActionBusy, setDiscoveryActionBusy] = useState(false);
  const [settingsDisclosureCollapsed, setSettingsDisclosureCollapsed] = useState(false);
  const [discoveryError, setDiscoveryError] = useState("");

  function applyPayload(payload: ModelSettingsPayload) {
    const next = applySettingsModels(payload);
    setModels(next.models);
    setActiveId(next.activeId);
    if (typeof payload.max_concurrent_turns === "number") {
      setMaxConcurrentTurns(payload.max_concurrent_turns);
    }
    const discoveryEnabled = payload.skill_discovery_enabled !== false;
    const disclosureAcked = payload.os_observer_disclosure_acked === true;
    setSkillDiscoveryEnabled(discoveryEnabled);
    setOsDisclosureAcked(disclosureAcked);
    onModelsChange?.(payload);
  }

  useEffect(() => {
    void (async () => {
      try {
        const payload = await rpcCall<ModelSettingsPayload>("settings.get");
        const next = applySettingsModels(payload);
        setModels(next.models);
        setActiveId(next.activeId);
        setWorkAllowNetwork(payload.allow_network === true);
        setKeepAwakeSetting(payload.keep_awake !== false);
        setMaxConcurrentTurns(payload.max_concurrent_turns ?? DEFAULT_MAX_CONCURRENT_TURNS);
        setSkillDiscoveryEnabled(payload.skill_discovery_enabled !== false);
        setOsDisclosureAcked(payload.os_observer_disclosure_acked === true);
        const visionId =
          typeof payload.knowledge_vision_model_id === "string" ? payload.knowledge_vision_model_id : "";
        setVisionSavedId(visionId);
        setVisionSelection(visionId);
        setEmbeddingDraft(normalizeKnowledgeEmbedding(payload.knowledge_embedding));
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error));
      }
    })();
  }, []);

  /**
   * 从「权限」等其它分区切回「模型」时重读 `allow_network`：局域网告警必须基于
   * 最新开关，而不是挂载时的旧值。只刷新开关，不动未保存的 Embedding 草稿。
   */
  const previousSection = useRef(section);
  useEffect(() => {
    const previous = previousSection.current;
    previousSection.current = section;
    if (section !== "model" || previous === "model") return;
    void (async () => {
      try {
        const payload = await rpcCall<ModelSettingsPayload>("settings.get");
        setWorkAllowNetwork(payload.allow_network === true);
      } catch (error) {
        setStatus(error instanceof Error ? error.message : String(error));
      }
    })();
  }, [section]);

  /** 公网开关：持久化到 settings.json，并同步 App 侧 composer 的局域网指示。 */
  async function toggleWorkNetwork(next: boolean) {
    try {
      const payload = await rpcCall<ModelSettingsPayload>("settings.set", { allow_network: next });
      setWorkAllowNetwork(payload.allow_network === true);
      onModelsChange?.(payload);
      setStatus(next ? "已允许接入公网：可使用公网模型端点" : "已恢复仅局域网：禁止接入公网");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  /** 保持系统唤醒开关：持久化到 settings.json；实际的断言持有/释放由 App 在
   * automation.list 刷新后根据 shouldHoldKeepAwake 调用 Rust command（sidecar 无法 invoke）。 */
  async function toggleKeepAwake(next: boolean) {
    try {
      const payload = await rpcCall<ModelSettingsPayload>("settings.set", { keep_awake: next });
      setKeepAwakeSetting(payload.keep_awake !== false);
      onModelsChange?.(payload);
      setStatus(next ? "已开启保持系统唤醒" : "已关闭保持系统唤醒");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  /** 对 skillSuggestion.list 返回值做缺省字段防御：兼容测试桩或旧端点回落 `{}`（items/suppressedCount 缺省）。 */
  const loadSkillDiscoveryInfo = useCallback(async () => {
    const seq = ++skillDiscoveryInfoSeqRef.current;
    try {
      const res = await rpcCall<Partial<SkillSuggestionListResult> | undefined>("skillSuggestion.list");
      // 单调序号：过期应答不覆盖更新的一次；离开「权限」分区或卸载时 cleanup 递增序号即取消。
      if (seq !== skillDiscoveryInfoSeqRef.current) return;
      const items = Array.isArray(res?.items) ? res.items : [];
      setSkillPendingCount(items.length);
      setSkillSuppressedCount(typeof res?.suppressedCount === "number" ? res.suppressedCount : 0);
      setSkillStateCorrupt(typeof res?.stateCorrupt === "string" ? res.stateCorrupt : "");
      if (isOsObserverStatus(res?.osObserverStatus)) setOsObserverStatus(res.osObserverStatus);
    } catch {
      // 状态读取失败保留上一次已知的 OS 状态，不清空已展示的入口。
    }
  }, []);

  useEffect(() => {
    if (section !== "permissions") return;
    void loadSkillDiscoveryInfo();
    let cancelled = false;
    void (async () => {
      try {
        const payload = await rpcCall<ModelSettingsPayload>("settings.get");
        if (cancelled) return;
        setSkillDiscoveryEnabled(payload.skill_discovery_enabled !== false);
        setOsDisclosureAcked(payload.os_observer_disclosure_acked === true);
      } catch {
        // 读取失败保留挂载时的 settings.get 值。
      }
    })();
    return () => {
      cancelled = true;
      skillDiscoveryInfoSeqRef.current += 1;
    };
  }, [section, loadSkillDiscoveryInfo]);

  useEffect(() => {
    const prev = prevSkillDiscoverySignalRef.current;
    prevSkillDiscoverySignalRef.current = skillDiscoverySignal;
    if (skillDiscoverySignal === prev || section !== "permissions") return;
    void loadSkillDiscoveryInfo();
  }, [skillDiscoverySignal, section, loadSkillDiscoveryInfo]);

  /** 自动发现可复用技能开关：与默认开启语义（!== false）一致，持久化后同步 App 候选权威状态与 OS 观察状态。 */
  async function toggleSkillDiscovery(next: boolean) {
    if (discoveryToggleBusy) return;
    setDiscoveryToggleBusy(true);
    setDiscoveryError("");
    try {
      const payload = await rpcCall<ModelSettingsPayload>("settings.set", { skill_discovery_enabled: next });
      const applied =
        payload && typeof payload.skill_discovery_enabled === "boolean" ? payload.skill_discovery_enabled : next;
      setSkillDiscoveryEnabled(applied);
      // 防御 `{}` 桩：只有含 models 数组的完整设置载荷才交给 App hydrateModels，避免清空模型列表。
      if (payload && Array.isArray(payload.models)) onModelsChange?.(payload);
      onSkillDiscoveryChange?.();
      await loadSkillDiscoveryInfo();
      setStatus(applied ? "已开启自动发现可复用技能" : "已关闭自动发现可复用技能（已保存技能与已有候选不受影响）");
    } catch (error) {
      setDiscoveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setDiscoveryToggleBusy(false);
    }
  }

  async function ackOsDisclosureInSettings() {
    if (discoveryActionBusy) return;
    setDiscoveryActionBusy(true);
    setDiscoveryError("");
    try {
      const result = await rpcCall<SkillSuggestionAckOsDisclosureResult>("skillSuggestion.ackOsDisclosure", {});
      if (result?.ok) {
        setOsDisclosureAcked(true);
        if (isOsObserverStatus(result.osObserverStatus)) {
          // ack 返回的已是宿主 syncOs 后的最新权威状态，不再用可能滞后的 list 覆盖它。
          setOsObserverStatus(result.osObserverStatus);
        }
        setSettingsDisclosureCollapsed(false);
        onSkillDiscoveryChange?.();
      } else {
        setDiscoveryError("开启系统级监测未完成，请稍后重试");
      }
    } catch (error) {
      setDiscoveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setDiscoveryActionBusy(false);
    }
  }

  async function openOsPermissionsInSettings() {
    if (discoveryActionBusy) return;
    setDiscoveryActionBusy(true);
    setDiscoveryError("");
    try {
      const result = await rpcCall<SkillSuggestionOpenOsPermissionsResult>("skillSuggestion.openOsPermissions", {});
      if (result && result.opened === false && result.detail) setStatus(result.detail);
      await loadSkillDiscoveryInfo();
    } catch (error) {
      setDiscoveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setDiscoveryActionBusy(false);
    }
  }

  async function resetDiscoveryFiltersInSettings() {
    if (discoveryActionBusy) return;
    setDiscoveryActionBusy(true);
    setDiscoveryError("");
    try {
      const result = await rpcCall<SkillSuggestionResetFiltersResult>("skillSuggestion.resetFilters", {});
      if (result?.ok !== false) {
        setSkillSuppressedCount(0);
        setSkillStateCorrupt("");
        onSkillDiscoveryChange?.();
        setStatus("已重置已忽略模式（冷却期与永久抑制已清空）");
      }
    } catch (error) {
      setDiscoveryError(error instanceof Error ? error.message : String(error));
    } finally {
      setDiscoveryActionBusy(false);
    }
  }

  /** 同时进行的任务数：客户端按宿主的 1–8 规则先夹紧，再写状态与 settings.json；宿主回写的生效值仍为准。 */
  async function changeMaxConcurrentTurns(value: string) {
    const requested = Number(value);
    if (value.trim() === "" || !Number.isFinite(requested)) return;
    const clamped = clampConcurrentTurns(requested);
    setMaxConcurrentTurns(clamped);
    try {
      const payload = await rpcCall<ModelSettingsPayload>("settings.set", {
        max_concurrent_turns: clamped,
      });
      if (typeof payload.max_concurrent_turns === "number") {
        setMaxConcurrentTurns(payload.max_concurrent_turns);
      }
      onModelsChange?.(payload);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function persist(nextModels: ModelEntry[], nextActive: string) {
    const payload = await rpcCall<ModelSettingsPayload>("settings.set", {
      models: nextModels,
      active_model_id: nextActive,
    });
    applyPayload(payload);
    return payload;
  }

  async function saveDraft() {
    if (!draft) return;
    const entry: ModelEntry = {
      id: draft.id,
      name: draft.name.trim() || draft.model.trim() || "未命名",
      base_url: draft.base_url.trim() || DEFAULT_BASE_URL,
      model: draft.model.trim(),
      api_key: draft.api_key,
      // B-I5：只覆盖本表单拥有的字段，保留既有 supports_vision，避免静默关闭视觉。
      ...(draft.supports_vision === undefined ? {} : { supports_vision: draft.supports_vision }),
    };
    const nextModels = draft.existing
      ? models.map((item) => (item.id === entry.id ? entry : item))
      : [...models, entry];
    const nextActive = nextModels.some((item) => item.id === activeId) ? activeId : entry.id;
    try {
      await persist(nextModels, nextModels.length === 1 ? entry.id : nextActive);
      setDraft(null);
      setStatus("已保存（空 api_key 有效）");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function activate(id: string) {
    try {
      await persist(models, id);
      setStatus("已切换当前模型");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function removeModel(id: string) {
    const nextModels = models.filter((item) => item.id !== id);
    const nextActive = id === activeId ? (nextModels[0]?.id ?? "") : activeId;
    try {
      await persist(nextModels, nextActive);
      if (draft?.id === id) setDraft(null);
      setStatus(nextModels.length === 0 ? "已删除，请添加模型" : "已删除");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  /** 测试连接：只读当前草稿，允许停用状态与空 api_key；绝不写设置。 */
  async function testEmbeddingConnection() {
    const baseUrl = embeddingDraft.base_url.trim();
    const model = embeddingDraft.model.trim();
    if (!baseUrl || !model) {
      setEmbeddingTest({ status: "error", text: "请先填写接口地址与模型名称", jump: false });
      return;
    }
    setEmbeddingTest({ status: "pending" });
    try {
      const result = await rpcCall<TestEmbeddingResult>("knowledge.testEmbedding", {
        base_url: baseUrl,
        model,
        api_key: embeddingDraft.api_key,
      });
      if (result.ok) {
        setEmbeddingTest({ status: "ok", dims: result.dims, latencyMs: result.latencyMs });
        return;
      }
      setEmbeddingTest({
        status: "error",
        text: TEST_EMBEDDING_ERROR_TEXT[result.errorCode] ?? result.error,
        jump: result.errorCode === "network-blocked",
      });
    } catch (error) {
      setEmbeddingTest({
        status: "error",
        text: error instanceof Error ? error.message : String(error),
        jump: false,
      });
    }
  }

  /**
   * 一次 `settings.set` 同时提交视觉模型 id 与完整四字段 Embedding 配置：宿主按
   * 整对象替换 `knowledge_embedding`，缺字段会清空同级配置，因此绝不拆开提交。
   */
  async function saveKnowledgeSettings() {
    try {
      const payload = await rpcCall<ModelSettingsPayload>("settings.set", {
        knowledge_vision_model_id: visionSelection,
        knowledge_embedding: { ...embeddingDraft },
      });
      const savedVisionId =
        typeof payload.knowledge_vision_model_id === "string"
          ? payload.knowledge_vision_model_id
          : visionSelection;
      setVisionSavedId(savedVisionId);
      setVisionSelection(savedVisionId);
      setEmbeddingDraft(normalizeKnowledgeEmbedding(payload.knowledge_embedding ?? embeddingDraft));
      applyPayload(payload);
      setStatus("知识库设置已保存");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function changeTheme(next: ThemePref) {
    try {
      await onThemeChange(next);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  async function submitPassword() {
    if (nextPassword !== confirmPassword) {
      setStatus("两次输入的新密码不一致");
      return;
    }
    if ([...nextPassword].length < 8) {
      setStatus("密码至少 8 位");
      return;
    }
    try {
      await onChangePassword(currentPassword, nextPassword);
      setCurrentPassword("");
      setNextPassword("");
      setConfirmPassword("");
      setStatus("密码已更新");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  const visionModels = models.filter((entry) => entry.supports_vision === true);
  const visionDisplay = resolveVisionDisplay(models, activeId, visionSavedId);
  const embeddingStatus = embeddingStatusText(embeddingDraft);
  const showLanWarning =
    !workAllowNetwork &&
    isParseableHttpUrl(embeddingDraft.base_url) &&
    !looksLikeLanUrl(embeddingDraft.base_url);

  return (
    <div
      ref={dialogRef}
      className="settings-overlay settings-main-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      tabIndex={-1}
    >
      <div
        ref={panelRef}
        className={`settings-panel settings-wide settings-main-panel${panelDragging ? " is-dragging" : ""}`}
        style={{ left: panelOffset.x, top: panelOffset.y }}
      >
        <header className="pane-header settings-drag-header">
          <div
            ref={dragHandleRef}
            className="settings-drag-handle"
            title="拖动以移动设置窗口"
            onPointerDown={startPanelDrag}
            onPointerMove={movePanelDrag}
            onPointerUp={endPanelDrag}
            onPointerCancel={endPanelDrag}
            onLostPointerCapture={endPanelDrag}
          >
            <h2>设置</h2>
          </div>
          <button type="button" disabled={sourceLocked} onClick={closeSettings}>
            关闭
          </button>
        </header>
        <div className="settings-body">
          <nav className="settings-nav" aria-label="设置分组">
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                className={section === item.id ? "on" : ""}
                aria-current={section === item.id ? "page" : undefined}
                disabled={sourceLocked}
                onClick={() => onSectionChange(item.id)}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
            <p className="settings-nav-credit">{DESKTOP_AUTHOR_SIGNATURE}</p>
          </nav>
          <div className="settings-pane">
            {section === "model" ? (
              <>
                <ul className="model-list">
                  {models.map((entry) => (
                    <li key={entry.id} className={entry.id === activeId ? "model-card on" : "model-card"}>
                      <div className="model-card-head">
                        <div>
                          <div className="model-card-name">{modelDisplayName(entry)}</div>
                          <div className="model-card-meta">
                            {entry.model || "未填 model"}
                            {entry.base_url ? ` · ${entry.base_url}` : ""}
                          </div>
                        </div>
                        <div className="model-card-badges">
                          {entry.supports_vision === true ? (
                            <span className="model-badge vision">视觉</span>
                          ) : null}
                          {entry.id === activeId ? <span className="model-badge">当前</span> : null}
                        </div>
                      </div>
                      <div className="row">
                        {entry.id === activeId ? null : (
                          <button type="button" onClick={() => void activate(entry.id)}>
                            使用
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setDraft({
                              id: entry.id,
                              name: entry.name,
                              base_url: entry.base_url,
                              model: entry.model,
                              api_key: entry.api_key,
                              existing: true,
                              ...(entry.supports_vision === undefined ? {} : { supports_vision: entry.supports_vision }),
                            })
                          }
                        >
                          编辑
                        </button>
                        <button type="button" onClick={() => void removeModel(entry.id)}>
                          删除
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
                {models.length === 0 && !draft ? <p className="hint">还没有模型。添加一条 OpenAI 兼容配置。</p> : null}
                {draft ? (
                  <form
                    className="model-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveDraft();
                    }}
                  >
                    <label>
                      名称
                      <input
                        value={draft.name}
                        placeholder="显示名，可空"
                        onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                      />
                    </label>
                    <label>
                      base_url
                      <input
                        value={draft.base_url}
                        onChange={(event) => setDraft({ ...draft, base_url: event.target.value })}
                      />
                    </label>
                    <label>
                      model
                      <input
                        value={draft.model}
                        onChange={(event) => setDraft({ ...draft, model: event.target.value })}
                      />
                    </label>
                    <label>
                      api_key（可空）
                      <input
                        value={draft.api_key}
                        onChange={(event) => setDraft({ ...draft, api_key: event.target.value })}
                      />
                    </label>
                    <label className="model-vision-field">
                      <input
                        type="checkbox"
                        checked={draft.supports_vision === true}
                        onChange={(event) => setDraft({ ...draft, supports_vision: event.target.checked })}
                      />
                      支持视觉转写（supports_vision）
                    </label>
                    <div className="row">
                      <button type="submit">保存</button>
                      <button type="button" onClick={() => setDraft(null)}>
                        取消
                      </button>
                    </div>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => setDraft(emptyDraft(models[0]?.base_url ?? DEFAULT_BASE_URL))}
                  >
                    添加模型
                  </button>
                )}
                <h3>任务</h3>
                <label>
                  同时进行的任务数
                  <input
                    type="number"
                    min={MIN_CONCURRENT_TURNS}
                    max={MAX_CONCURRENT_TURNS}
                    step={1}
                    value={maxConcurrentTurns}
                    onChange={(event) => void changeMaxConcurrentTurns(event.target.value)}
                  />
                </label>
                <p className="hint">同一时间可以执行的项目任务数；超出范围按 1 或 8 生效。</p>
                <div className="kb-settings" role="group" aria-label="知识库增强">
                  <h3>知识库增强</h3>
                  <div className="kb-settings-block">
                    <h4>视觉转写</h4>
                    <label>
                      视觉模型
                      <select
                        className="kb-vision-select"
                        value={visionSelection}
                        onChange={(event) => setVisionSelection(event.target.value)}
                      >
                        <option value="">自动（跟随当前激活模型）</option>
                        {visionModels.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {modelDisplayName(entry)}
                          </option>
                        ))}
                        {visionSelection !== "" &&
                        !visionModels.some((entry) => entry.id === visionSelection) ? (
                          <option value={visionSelection}>（已失效）{visionSelection}</option>
                        ) : null}
                      </select>
                    </label>
                    <p
                      className={
                        visionDisplay.enabled
                          ? "kb-settings-state on"
                          : visionDisplay.invalid
                            ? "kb-settings-state error"
                            : "kb-settings-state"
                      }
                    >
                      {visionStatusText(visionDisplay, models)}
                    </p>
                    <p className="hint">
                      下拉选择在点击「保存知识库设置」后生效；扫描 PDF / 图片最多转写前 50 页（固定上限，不提供页数设置）
                    </p>
                  </div>
                  <div className="kb-settings-block">
                    <h4>语义向量检索</h4>
                    <label className="perm-row kb-embedding-switch">
                      <input
                        type="checkbox"
                        checked={embeddingDraft.enabled}
                        onChange={(event) =>
                          setEmbeddingDraft({ ...embeddingDraft, enabled: event.target.checked })
                        }
                      />
                      <span className="perm-check" aria-hidden="true" />
                      <span className="perm-text">
                        <span className="perm-title">启用语义向量检索（enabled）</span>
                        <span className="perm-desc">
                          停用时保留下方配置且不发送任何查询或回填请求；开关与配置在点击「保存知识库设置」后生效。
                        </span>
                      </span>
                    </label>
                    <p className={`kb-settings-state ${embeddingStatus.tone}`}>{embeddingStatus.text}</p>
                    <label>
                      接口地址（base_url）
                      <input
                        value={embeddingDraft.base_url}
                        placeholder="http://127.0.0.1:11434/v1"
                        onChange={(event) =>
                          setEmbeddingDraft({ ...embeddingDraft, base_url: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      模型名称（model）
                      <input
                        value={embeddingDraft.model}
                        placeholder="bge-m3"
                        onChange={(event) =>
                          setEmbeddingDraft({ ...embeddingDraft, model: event.target.value })
                        }
                      />
                    </label>
                    <label>
                      接口密钥（api_key，可空）
                      <input
                        type="password"
                        autoComplete="off"
                        value={embeddingDraft.api_key}
                        onChange={(event) =>
                          setEmbeddingDraft({ ...embeddingDraft, api_key: event.target.value })
                        }
                      />
                    </label>
                    {showLanWarning ? (
                      <div className="kb-lan-warning" role="alert">
                        <p>
                          当前未允许接入公网：仅环回地址（localhost / 127.0.0.1 / ::1）、私有网段（10/8、
                          172.16/12、192.168/16、IPv6 ULA / link-local）与 *.local
                          主机名可免联网访问；公网与普通内网主机名（如 *.internal，本机不做 DNS
                          解析）会被拦截。
                        </p>
                        <button type="button" onClick={() => onSectionChange("permissions")}>
                          前往「权限」开启联网
                        </button>
                      </div>
                    ) : null}
                    <div className="kb-settings-actions">
                      <button type="button" onClick={() => void testEmbeddingConnection()}>
                        测试连接
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => void saveKnowledgeSettings()}
                      >
                        保存知识库设置
                      </button>
                    </div>
                    {embeddingTest.status === "pending" ? (
                      <p className="kb-test-result">正在测试连接…</p>
                    ) : null}
                    {embeddingTest.status === "ok" ? (
                      <p className="kb-test-result ok">
                        连接成功：维度 {embeddingTest.dims} · 延迟 {embeddingTest.latencyMs} ms
                      </p>
                    ) : null}
                    {embeddingTest.status === "error" ? (
                      <div className="kb-test-result error" role="alert">
                        <p>{embeddingTest.text}</p>
                        {embeddingTest.jump ? (
                          <button type="button" onClick={() => onSectionChange("permissions")}>
                            前往「权限」开启联网
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                </div>
              </>
            ) : null}
            {section === "plugins" ? (
              <div className="perm-pane">
                <h3>插件</h3>
                <p className="hint">管理插件市场的开关与来源</p>
                <MarketSourcePanel
                  snapshot={pluginMarket.snapshot}
                  controller={pluginMarket.controller}
                  onConfirmingChange={setSourceConfirming}
                />
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    disabled={sourceLocked}
                    onClick={onOpenPluginMarket}
                  >
                    前往插件市场
                  </button>
                </div>
              </div>
            ) : null}
            {section === "appearance" ? (
              <div className="theme-seg" role="tablist" aria-label="外观">
                {THEME_SEGMENTS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={theme === item.id}
                    className={theme === item.id ? "on" : ""}
                    onClick={() => void changeTheme(item.id)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : null}
            {section === "quality" ? <QualitySection onSaved={onAgentsConfigSaved} /> : null}
            {section === "permissions" ? (
              <>
                <div className="perm-pane">
                  <h3>网络权限</h3>
                  <p className="hint">
                    默认允许连接本机与局域网模型端点（localhost、10/8、172.16/12、192.168/16 等），禁止接入公网。
                  </p>
                  <label className="perm-row">
                    <input
                      type="checkbox"
                      checked={workAllowNetwork}
                      onChange={(event) => void toggleWorkNetwork(event.target.checked)}
                    />
                    <span className="perm-check" aria-hidden="true" />
                    <span className="perm-text">
                      <span className="perm-title">允许接入公网</span>
                      <span className="perm-desc">
                        开启后，可使用公网 OpenAI 兼容端点。开启前请确认会话内容允许发往该端点。
                      </span>
                    </span>
                  </label>
                  <p className="hint">
                    当前状态：{workAllowNetwork ? "可接入公网" : "仅局域网（禁止公网）"}
                  </p>
                </div>
                <div className="perm-pane skill-discovery-settings" style={{ marginTop: 20 }}>
                  <h3>自动技能发现</h3>
                  {skillStateCorrupt ? (
                    <div className="banner warn skill-discovery-corrupt" role="alert">
                      <span>技能发现过滤状态异常：{skillStateCorrupt}</span>
                      <button
                        type="button"
                        className="filter-tab"
                        disabled={discoveryActionBusy}
                        onClick={() => void resetDiscoveryFiltersInSettings()}
                      >
                        重置过滤状态
                      </button>
                    </div>
                  ) : null}
                  <label className="perm-row">
                    <input
                      type="checkbox"
                      aria-label="自动发现可复用技能"
                      checked={skillDiscoveryEnabled}
                      disabled={discoveryToggleBusy}
                      onChange={(event) => void toggleSkillDiscovery(event.target.checked)}
                    />
                    <span className="perm-check" aria-hidden="true" />
                    <span className="perm-text">
                      <span className="perm-title">自动发现可复用技能</span>
                      <span className="perm-desc">
                        默认开启：监测应用内主会话与子会话中的高频重复操作，整理为待确认技能建议；关闭后立即停止新采集并取消在途归纳，已保存技能与已有候选不受影响。
                      </span>
                    </span>
                  </label>
                  <div className="page-tools" style={{ marginTop: 8 }}>
                    <button
                      type="button"
                      className="filter-tab"
                      disabled={discoveryActionBusy}
                      onClick={() => void resetDiscoveryFiltersInSettings()}
                    >
                      {`重置已忽略模式（当前已忽略 ${skillSuppressedCount} 项）`}
                    </button>
                    <span className="hint">待确认候选 {skillPendingCount} 项</span>
                  </div>
                  <p className="hint" style={{ marginTop: 10 }}>
                    常驻说明：轨迹与候选仅存本机，确认前不写入技能库；应用内本地/局域网模型会话绝不外发公网；系统操作模式已字符脱盲并脱敏，在无可用局域网模型且公网开启时可能经当前允许的公网模型端点归纳。
                  </p>
                  <p className="hint">
                    敏感应用硬黑名单（不可关闭）：自动跳过密码管理器（1Password、Bitwarden、KeePass 等）、系统锁屏/登录/UAC 认证窗口、浏览器无痕/隐私窗口以及 HuaAnWork 自身窗口；绝不记录明文击键或剪贴板正文。
                  </p>

                  <div className="skill-discovery-os-box" data-os-observer-state={osObserverStatus?.state ?? "unknown"}>
                    <p className="hint" style={{ marginBottom: 6 }}>
                      OS 采集状态：{formatOsObserverStatusText(osObserverStatus, "settings")}
                    </p>
                    {osObserverStatus?.state === "permission-required" ? (
                      <div className="page-tools" style={{ marginBottom: 8 }}>
                        <button
                          type="button"
                          className="filter-tab"
                          disabled={discoveryActionBusy}
                          onClick={() => void openOsPermissionsInSettings()}
                        >
                          前往系统设置授权
                        </button>
                        <span className="hint">macOS 需开启“输入监控”与“辅助功能”；未授权不影响应用内监测。</span>
                      </div>
                    ) : null}
                    {osObserverStatus?.state === "disclosure-required" ? (
                      <div className="skill-discovery-settings-disclosure" style={{ marginBottom: 8 }}>
                        {!settingsDisclosureCollapsed ? (
                          <p className="hint">
                            Windows 首次启动全局监测前需确认：仅采集前景应用/窗口切换、快捷键与字符脱盲输入突发，绝不记录明文击键或剪贴板正文，自动跳过密码管理器、锁屏/UAC、无痕浏览窗口与 HuaAnWork 自身窗口；管理员提权窗口受 UIPI 限制自动跳过；点击「暂不开启」不影响应用内主会话与子会话的默认监测。
                          </p>
                        ) : null}
                        <div className="page-tools">
                          <button
                            type="button"
                            className="btn-dark"
                            disabled={discoveryActionBusy}
                            onClick={() => void ackOsDisclosureInSettings()}
                          >
                            开启系统级监测
                          </button>
                          {!settingsDisclosureCollapsed ? (
                            <button
                              type="button"
                              className="filter-tab"
                              disabled={discoveryActionBusy}
                              onClick={() => setSettingsDisclosureCollapsed(true)}
                            >
                              暂不开启
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    {(osDisclosureAcked || osObserverStatus?.state === "active") &&
                    osObserverStatus?.platform === "win32" ? (
                      <p className="hint">管理员提权窗口受 UIPI 限制自动跳过（普通权限即可运行，不弹 UAC）。</p>
                    ) : null}
                    {discoveryError ? <p className="banner error">{discoveryError}</p> : null}
                  </div>
                </div>
              </>
            ) : null}
            {section === "account" ? (
              <>
                <p className="account-username">
                  <span>用户名</span>
                  {username}
                </p>
                <div className="perm-pane" style={{ marginBottom: 20 }}>
                  <label className="perm-row">
                    <input
                      type="checkbox"
                      checked={keepAwake}
                      onChange={(event) => void toggleKeepAwake(event.target.checked)}
                    />
                    <span className="perm-check" aria-hidden="true" />
                    <span className="perm-text">
                      <span className="perm-title">保持系统唤醒</span>
                      <span className="perm-desc">
                        存在启用中的定时任务时阻止系统进入睡眠（屏幕仍可正常熄屏）。任务中心右上角也有同一开关的快捷入口。
                      </span>
                    </span>
                  </label>
                  {keepAwakeUnavailable ? <p className="hint">系统阻止睡眠不可用</p> : null}
                </div>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitPassword();
                  }}
                >
                  <label>
                    当前
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={currentPassword}
                      onChange={(event) => setCurrentPassword(event.target.value)}
                    />
                  </label>
                  <label>
                    新
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={nextPassword}
                      onChange={(event) => setNextPassword(event.target.value)}
                    />
                  </label>
                  <label>
                    确认
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(event) => setConfirmPassword(event.target.value)}
                    />
                  </label>
                  <button type="submit">更改密码</button>
                </form>
              </>
            ) : null}
          </div>
        </div>
        {status ? <p className="status">{status}</p> : null}
      </div>
    </div>
  );
}
