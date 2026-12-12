// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, createElement, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../src/client-huaanwork/api.ts", () => ({ rpcCall: vi.fn() }));

import type { DesktopSettingsView } from "../../src/client/desktop-settings-api.ts";
import { rpcCall } from "../../src/client-huaanwork/api.ts";
import { type PluginMarketApi } from "../../src/client-huaanwork/logic/marketApi.ts";
import {
  createPluginMarketController,
  type PluginMarketController,
} from "../../src/client-huaanwork/logic/pluginMarketController.ts";
import type { TestEmbeddingResult } from "../../src/client-huaanwork/rpc-types.ts";
import Settings, {
  clampConcurrentTurns,
  resolveSendModelId,
  type ModelSettingsPayload,
  type SettingsSection,
} from "../../src/client-huaanwork/Settings.tsx";

const BASE_SETTINGS: ModelSettingsPayload = {
  models: [
    {
      id: "local-a",
      name: "本地 A",
      base_url: "http://127.0.0.1:11434/v1",
      model: "a",
      api_key: "",
    },
  ],
  active_model_id: "local-a",
  allow_network: false,
  keep_awake: true,
  max_concurrent_turns: 3,
};

const rpc = vi.mocked(rpcCall);

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let activeController: PluginMarketController | undefined;

type MountOverrides = {
  section?: SettingsSection;
  onSectionChange?: (section: SettingsSection) => void;
  onClose?: () => void;
  onOpenPluginMarket?: () => void;
  marketApi?: Partial<PluginMarketApi>;
  controller?: PluginMarketController;
};

function stubDesktopSettings(): DesktopSettingsView {
  return {
    current: "default",
    profiles: [],
    aa: { requested: false, effective: false },
    market: { requested: "disabled", effective: "disabled", legacyDefaulted: false },
    web: {
      localUrl: `http://127.0.0.1:53000/?token=${"a".repeat(43)}`,
      lanUrls: [],
      lanState: "inactive",
      lanError: null,
      lanCaFingerprint: null,
      lanCaUrls: [],
    },
  };
}

function createTestMarketController(overrides: Partial<PluginMarketApi> = {}): PluginMarketController {
  const api: PluginMarketApi = {
    inventory: vi.fn(async () => ({
      scope: "settings-test",
      basis: "manifest" as const,
      bundles: [],
      immutable: [],
      dependencyNames: [],
    })),
    catalog: vi.fn(async () => {
      throw new Error("catalog unused");
    }),
    state: vi.fn(async () => {
      throw new Error("state unused");
    }),
    settings: vi.fn(async () => stubDesktopSettings()),
    preview: vi.fn(async () => {
      throw new Error("preview unused");
    }),
    installMarket: vi.fn(async () => ({ bundles: [] })),
    installLocal: vi.fn(async () => ({ bundles: [] })),
    remove: vi.fn(async () => ({ bundles: [] })),
    selectMarket: vi.fn(async () => ({ accepted: true as const, restartRequired: true })),
    restart: vi.fn(async () => ({ status: "accepted" as const })),
    ...overrides,
  };
  return createPluginMarketController(api);
}

function SettingsHarness({
  overrides,
  controller,
}: {
  overrides: MountOverrides;
  controller: PluginMarketController;
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return createElement(Settings, {
    onClose: overrides.onClose ?? (() => undefined),
    section: overrides.section ?? "model",
    onSectionChange: overrides.onSectionChange ?? (() => undefined),
    theme: "system" as const,
    onThemeChange: async () => undefined,
    username: "tester",
    onChangePassword: async () => undefined,
    keepAwakeUnavailable: false,
    pluginMarket: { snapshot, controller },
    onOpenPluginMarket: overrides.onOpenPluginMarket ?? (() => undefined),
  });
}

async function mountSettings(overrides: MountOverrides = {}): Promise<HTMLDivElement> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  const controller = overrides.controller ?? createTestMarketController(overrides.marketApi);
  activeController = controller;
  await act(async () => {
    root!.render(createElement(SettingsHarness, { overrides, controller }));
  });
  return container;
}

/** 同实例换 section 属性（App 的 settingsSection 就是这种更新方式，不重新挂载）。 */
async function rerenderSettings(overrides: MountOverrides = {}): Promise<void> {
  if (!root || !activeController) throw new Error("settings not mounted");
  await act(async () => {
    root!.render(createElement(SettingsHarness, { overrides, controller: activeController! }));
  });
}

function concurrencyInput(view: ParentNode): HTMLInputElement {
  const input = view.querySelector<HTMLInputElement>('input[type="number"]');
  if (!input) throw new Error("number input not found");
  return input;
}

/** React 18 的受控输入用实例上的 value setter 记值，必须经原型 setter 才会触发 onChange。 */
async function changeNumber(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("value setter not found");
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** 文本输入复用数字输入的同一原型 setter + input 事件路径。 */
async function changeText(input: HTMLInputElement, value: string): Promise<void> {
  await changeNumber(input, value);
}

async function changeSelect(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  if (!setter) throw new Error("value setter not found");
  await act(async () => {
    setter.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function toggleCheckbox(input: HTMLInputElement, checked: boolean): Promise<void> {
  await act(async () => {
    if (input.checked !== checked) input.click();
  });
}

async function clickButton(button: HTMLButtonElement | null | undefined): Promise<void> {
  if (!button) throw new Error("button not found");
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
}

/** 按 label 的直系文本找 label：控件（input/select/option）自身的文本不计入。 */
function labelByText(view: ParentNode, text: string): HTMLLabelElement {
  const label = Array.from(view.querySelectorAll<HTMLLabelElement>("label")).find((item) => {
    const direct = Array.from(item.childNodes)
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent ?? "")
      .join("")
      .trim();
    return direct === text;
  });
  if (!label) throw new Error(`label ${text} not found`);
  return label;
}

function inputByLabel(view: ParentNode, text: string): HTMLInputElement {
  const input = labelByText(view, text).querySelector("input");
  if (!input) throw new Error(`input for ${text} not found`);
  return input;
}

function buttonByText(view: ParentNode, text: string): HTMLButtonElement {
  const button = Array.from(view.querySelectorAll<HTMLButtonElement>("button")).find(
    (item) => (item.textContent ?? "").trim() === text,
  );
  if (!button) throw new Error(`button ${text} not found`);
  return button;
}

function buttonsByText(view: ParentNode, text: string): HTMLButtonElement[] {
  return Array.from(view.querySelectorAll<HTMLButtonElement>("button")).filter(
    (item) => (item.textContent ?? "").trim() === text,
  );
}

function modelCard(view: ParentNode, name: string): HTMLElement {
  const card = Array.from(view.querySelectorAll<HTMLElement>(".model-card")).find(
    (item) => (item.querySelector(".model-card-name")?.textContent ?? "").trim() === name,
  );
  if (!card) throw new Error(`model card ${name} not found`);
  return card;
}

/** 「知识库增强」卡片（设置页模型分区内）。 */
function kbCard(view: ParentNode): HTMLElement {
  const card = view.querySelector<HTMLElement>(".kb-settings");
  if (!card) throw new Error("knowledge settings card not found");
  return card;
}

function visionSelect(view: ParentNode): HTMLSelectElement {
  const select = view.querySelector<HTMLSelectElement>("select.kb-vision-select");
  if (!select) throw new Error("vision select not found");
  return select;
}

function visionOptions(view: ParentNode): string[] {
  return Array.from(visionSelect(view).options).map((option) => (option.textContent ?? "").trim());
}

function embeddingSwitch(view: ParentNode): HTMLInputElement {
  const input = view.querySelector<HTMLInputElement>(".kb-embedding-switch input[type=\"checkbox\"]");
  if (!input) throw new Error("embedding switch not found");
  return input;
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  activeController?.dispose();
  activeController = undefined;
  root = undefined;
  container?.remove();
  container = undefined;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("accepts max_concurrent_turns on the model settings payload", () => {
  const payload: ModelSettingsPayload = { max_concurrent_turns: 5 };
  expect(payload.max_concurrent_turns).toBe(5);
});

it("resolves the send model from the tab pick, then the task model, then the active model", () => {
  expect(resolveSendModelId({ "work-2": "picked" }, "work-2", "task-model", "active-model")).toBe("picked");
  expect(resolveSendModelId({}, "work-2", "task-model", "active-model")).toBe("task-model");
  expect(resolveSendModelId({}, "work-2", undefined, "active-model")).toBe("active-model");
});

it("keeps a recorded pick after the global active model changes", () => {
  // 发送时记下的 id 就是下一次发送的默认值：全局模型换了也不改这个标签的选择（P-1）。
  const picks = { "work-2": "sent-model" };
  expect(resolveSendModelId(picks, "work-2", undefined, "old-active")).toBe("sent-model");
  expect(resolveSendModelId(picks, "work-2", undefined, "new-active")).toBe("sent-model");
});

it("clamps the concurrent turn limit exactly like the host parser", () => {
  // 与宿主 parseConcurrentTurns 同规则：非整数回落缺省 3，越界夹到 1–8。
  expect(clampConcurrentTurns(0)).toBe(1);
  expect(clampConcurrentTurns(9)).toBe(8);
  expect(clampConcurrentTurns(3.5)).toBe(3);
  // 范围内的小数区分「非整数回落缺省」与「向零截断」：截断会得到 7 / 8，回落缺省才是 3。
  expect(clampConcurrentTurns(7.5)).toBe(3);
  expect(clampConcurrentTurns(8.5)).toBe(3);
  expect(clampConcurrentTurns(4)).toBe(4);
  expect(clampConcurrentTurns(-2)).toBe(1);
  expect(clampConcurrentTurns(1)).toBe(1);
  expect(clampConcurrentTurns(8)).toBe(8);
});

it("writes the concurrent turn limit from the model section and shows the effective value", async () => {
  rpc.mockImplementation(async (method, params) => {
    if (method === "settings.get") return { ...BASE_SETTINGS };
    if (method === "settings.set") {
      const requested = (params as { max_concurrent_turns?: number }).max_concurrent_turns;
      const effective = requested === undefined
        ? BASE_SETTINGS.max_concurrent_turns
        : Math.max(1, Math.min(8, requested));
      return { ...BASE_SETTINGS, max_concurrent_turns: effective };
    }
    return {};
  });

  const view = await mountSettings();
  const input = concurrencyInput(view);
  expect(input.type).toBe("number");
  expect(input.min).toBe("1");
  expect(input.max).toBe("8");
  expect(input.step).toBe("1");
  expect(input.value).toBe("3");
  expect(input.closest("label")?.textContent ?? "").toContain("同时进行的任务数");

  await changeNumber(input, "5");
  expect(rpc).toHaveBeenCalledWith("settings.set", { max_concurrent_turns: 5 });
  expect(input.value).toBe("5");

  // 客户端先夹紧再写状态与 RPC：超上限的 12 不会以原值离开输入框，也不会以原值发给宿主。
  await changeNumber(input, "12");
  expect(rpc).toHaveBeenCalledWith("settings.set", { max_concurrent_turns: 8 });
  expect(rpc).not.toHaveBeenCalledWith("settings.set", { max_concurrent_turns: 12 });
  expect(input.value).toBe("8");

  // 非整数与低于下限同样按宿主规则夹紧。
  await changeNumber(input, "3.5");
  expect(rpc).toHaveBeenCalledWith("settings.set", { max_concurrent_turns: 3 });
  await changeNumber(input, "0");
  expect(rpc).toHaveBeenCalledWith("settings.set", { max_concurrent_turns: 1 });
  expect(input.value).toBe("1");
});

it("keeps the host's effective value after the optimistic clamp", async () => {
  // 客户端夹紧只是先行显示；宿主仍是权威，回写的生效值要覆盖本地状态。
  rpc.mockImplementation(async (method) => {
    if (method === "settings.get") return { ...BASE_SETTINGS };
    if (method === "settings.set") return { ...BASE_SETTINGS, max_concurrent_turns: 5 };
    return {};
  });

  const view = await mountSettings();
  const input = concurrencyInput(view);
  await changeNumber(input, "7");
  expect(rpc).toHaveBeenCalledWith("settings.set", { max_concurrent_turns: 7 });
  expect(input.value).toBe("5");
});

it("preserves supports_vision when editing an existing model's name/key (B-I5)", async () => {
  const visionModel = {
    id: "vlm",
    name: "视觉模型",
    base_url: "http://127.0.0.1:11434/v1",
    model: "vlm",
    api_key: "sk-old",
    supports_vision: true,
  };
  const settings: ModelSettingsPayload = { ...BASE_SETTINGS, models: [visionModel], active_model_id: "vlm" };
  let saved: ModelSettingsPayload | undefined;
  rpc.mockImplementation(async (method, params) => {
    if (method === "settings.get") return settings;
    if (method === "settings.set") {
      saved = params as ModelSettingsPayload;
      return { ...settings, ...saved };
    }
    return settings;
  });
  const view = await mountSettings();
  const editButton = Array.from(view.querySelectorAll("button")).find(
    (button) => button.textContent?.trim() === "编辑",
  );
  expect(editButton).toBeDefined();
  await act(async () => {
    editButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  // 仅改名称，不动其它字段。
  const nameInput = view.querySelector<HTMLInputElement>('input[placeholder="显示名，可空"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(nameInput, "改名后的视觉模型");
    nameInput?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const form = view.querySelector("form.model-form");
  await act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  expect(saved?.models?.[0]).toMatchObject({
    id: "vlm",
    name: "改名后的视觉模型",
    api_key: "sk-old",
    supports_vision: true,
  });
});

// ---------------------------------------------------------------------------
// M2-3 Task 5：「知识库增强」设置（视觉转写 + 语义向量检索）
// ---------------------------------------------------------------------------

const VISION_SETTINGS: ModelSettingsPayload = {
  models: [
    {
      id: "vlm",
      name: "视觉模型",
      base_url: "http://127.0.0.1:11434/v1",
      model: "vlm",
      api_key: "sk-vlm",
      supports_vision: true,
    },
    {
      id: "plain",
      name: "普通模型",
      base_url: "http://127.0.0.1:11434/v1",
      model: "plain",
      api_key: "",
    },
  ],
  active_model_id: "vlm",
  allow_network: false,
  knowledge_vision_model_id: "",
  knowledge_embedding: { enabled: false, base_url: "", model: "", api_key: "" },
};

/** 模拟宿主 parseEntry：只有显式 true 才落 supports_vision 键。 */
function hostLikeModels(payload: Partial<ModelSettingsPayload>, fallback: ModelSettingsPayload) {
  return (payload.models ?? fallback.models ?? []).map((entry) => {
    const { supports_vision, ...rest } = entry;
    return supports_vision === true ? { ...rest, supports_vision: true } : rest;
  });
}

it("accepts knowledge vision and embedding fields on the model settings payload", () => {
  const payload: ModelSettingsPayload = {
    knowledge_vision_model_id: "vlm",
    knowledge_embedding: {
      enabled: true,
      base_url: "http://127.0.0.1:11434/v1",
      model: "bge-m3",
      api_key: "",
    },
  };
  expect(payload.knowledge_vision_model_id).toBe("vlm");
  expect(payload.knowledge_embedding?.enabled).toBe(true);
  expect(payload.knowledge_embedding?.base_url).toBe("http://127.0.0.1:11434/v1");
});

it("adds a vision checkbox to the model form and lists only flagged models in the vision dropdown", async () => {
  const plain = {
    id: "plain",
    name: "普通模型",
    base_url: "http://127.0.0.1:11434/v1",
    model: "plain",
    api_key: "",
  };
  const vlm = {
    id: "vlm",
    name: "视觉模型",
    base_url: "http://127.0.0.1:11434/v1",
    model: "vlm",
    api_key: "sk-vlm",
  };
  let current: ModelSettingsPayload = {
    models: [plain, vlm],
    active_model_id: "plain",
    allow_network: false,
    knowledge_vision_model_id: "",
    knowledge_embedding: { enabled: false, base_url: "", model: "", api_key: "" },
  };
  let lastSave: Partial<ModelSettingsPayload> | undefined;
  rpc.mockImplementation(async (method, params) => {
    if (method === "settings.get") return current;
    if (method === "settings.set") {
      lastSave = params as Partial<ModelSettingsPayload>;
      current = {
        ...current,
        ...lastSave,
        models: hostLikeModels(lastSave, current),
      };
      return current;
    }
    return {};
  });

  const view = await mountSettings();
  // 初始没有任何支持视觉的模型：下拉只有「自动」项，卡片也没有视觉徽标。
  expect(visionOptions(view)).toEqual(["自动（跟随当前激活模型）"]);
  expect(modelCard(view, "视觉模型").querySelector(".model-badge.vision")).toBeNull();

  // 编辑第二个模型（视觉模型），勾选 supports_vision 并保存。
  const editButtons = buttonsByText(view, "编辑");
  await clickButton(editButtons[1]);
  const checkbox = inputByLabel(view, "支持视觉转写（supports_vision）");
  expect(checkbox.type).toBe("checkbox");
  expect(checkbox.checked).toBe(false);
  await toggleCheckbox(checkbox, true);
  const form = view.querySelector("form.model-form");
  await act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  // 勾选后的模型进入下拉；未勾选的模型不出现；已保存卡片展示视觉徽标。
  expect(visionOptions(view)).toEqual(["自动（跟随当前激活模型）", "视觉模型"]);
  expect(modelCard(view, "视觉模型").querySelector(".model-badge.vision")?.textContent).toContain("视觉");
  expect(modelCard(view, "普通模型").querySelector(".model-badge.vision")).toBeNull();
  expect(lastSave?.models?.find((entry) => entry.id === "vlm")?.supports_vision).toBe(true);
  const plainSaved = lastSave?.models?.find((entry) => entry.id === "plain");
  expect(plainSaved !== undefined && "supports_vision" in plainSaved).toBe(false);
});

it("shows 已生效：跟随当前激活模型 when the active model supports vision", async () => {
  rpc.mockImplementation(async (method) => (method === "settings.get" ? { ...VISION_SETTINGS } : {}));
  const view = await mountSettings();
  expect(kbCard(view).textContent ?? "").toContain("已生效：跟随当前激活模型");
});

it("shows 未启用（当前激活模型不支持视觉） when the active model lacks supports_vision", async () => {
  const settings: ModelSettingsPayload = { ...VISION_SETTINGS, active_model_id: "plain" };
  rpc.mockImplementation(async (method) => (method === "settings.get" ? settings : {}));
  const view = await mountSettings();
  const text = kbCard(view).textContent ?? "";
  expect(text).toContain("未启用（当前激活模型不支持视觉）");
  expect(text).not.toContain("已生效");
});

it("shows 已生效：使用所选视觉模型 for a saved vision id and flags it when the model is unticked", async () => {
  let current: ModelSettingsPayload = { ...VISION_SETTINGS, knowledge_vision_model_id: "vlm" };
  rpc.mockImplementation(async (method, params) => {
    if (method === "settings.get") return current;
    if (method === "settings.set") {
      const saved = params as Partial<ModelSettingsPayload>;
      current = {
        ...current,
        ...saved,
        models: hostLikeModels(saved, current),
      };
      return current;
    }
    return {};
  });
  const view = await mountSettings();
  expect(kbCard(view).textContent ?? "").toContain("已生效：使用所选视觉模型");

  // 取消视觉模型的勾选后保存：已保存的 knowledge_vision_model_id 失效。
  const editButtons = buttonsByText(view, "编辑");
  await clickButton(editButtons[0]);
  const checkbox = inputByLabel(view, "支持视觉转写（supports_vision）");
  expect(checkbox.checked).toBe(true);
  await toggleCheckbox(checkbox, false);
  const form = view.querySelector("form.model-form");
  await act(async () => {
    form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  const text = kbCard(view).textContent ?? "";
  expect(text).toContain("未启用（已保存的视觉模型已失效：模型已删除或未勾选视觉支持）");
  expect(visionOptions(view)).toEqual(["自动（跟随当前激活模型）", "（已失效）vlm"]);
});

it("flags a saved vision model id whose model was deleted as invalid and not enabled", async () => {
  const settings: ModelSettingsPayload = { ...VISION_SETTINGS, knowledge_vision_model_id: "ghost" };
  rpc.mockImplementation(async (method) => (method === "settings.get" ? settings : {}));
  const view = await mountSettings();
  const text = kbCard(view).textContent ?? "";
  expect(text).toContain("未启用（已保存的视觉模型已失效：模型已删除或未勾选视觉支持）");
  // 有效视觉模型仍可重新选择；失效的已保存 id 以合成选项保留，避免静默改值。
  expect(visionOptions(view)).toEqual(["自动（跟随当前激活模型）", "视觉模型", "（已失效）ghost"]);
  expect(visionSelect(view).value).toBe("ghost");
});

it("renders the read-only 50-page vision limit without any editable page input", async () => {
  rpc.mockImplementation(async (method) => (method === "settings.get" ? { ...VISION_SETTINGS } : {}));
  const view = await mountSettings();
  const card = kbCard(view);
  expect(card.textContent ?? "").toContain("扫描 PDF / 图片最多转写前 50 页");
  expect(card.querySelectorAll('input[type="number"]').length).toBe(0);
  expect(card.querySelectorAll('input[placeholder*="页"]').length).toBe(0);
});

it("renders the three embedding fields with Chinese labels and English field names, disabled by default", async () => {
  rpc.mockImplementation(async (method) => (method === "settings.get" ? { ...VISION_SETTINGS } : {}));
  const view = await mountSettings();
  expect(labelByText(view, "接口地址（base_url）")).toBeTruthy();
  expect(labelByText(view, "模型名称（model）")).toBeTruthy();
  const keyInput = inputByLabel(view, "接口密钥（api_key，可空）");
  expect(keyInput.type).toBe("password");
  expect(inputByLabel(view, "接口地址（base_url）").value).toBe("");
  expect(embeddingSwitch(view).checked).toBe(false);
  expect(kbCard(view).textContent ?? "").toContain("已停用，配置已保留");
  // 默认关闭时绝不发连通性测试请求。
  expect(rpc).not.toHaveBeenCalledWith("knowledge.testEmbedding", expect.anything());
});

it("warns about non-LAN endpoints without network access and jumps to permissions", async () => {
  const onSectionChange = vi.fn<(section: SettingsSection) => void>();
  rpc.mockImplementation(async (method) =>
    method === "settings.get" ? { ...VISION_SETTINGS, allow_network: false } : {},
  );
  const view = await mountSettings({ onSectionChange });
  const baseUrl = inputByLabel(view, "接口地址（base_url）");

  await changeText(baseUrl, "https://api.openai.com/v1");
  const warning = view.querySelector<HTMLElement>(".kb-lan-warning");
  expect(warning).not.toBeNull();
  const text = warning?.textContent ?? "";
  for (const token of [
    "localhost",
    "127.0.0.1",
    "::1",
    "10/8",
    "172.16/12",
    "192.168/16",
    "ULA",
    "link-local",
    "*.local",
    ".internal",
  ]) {
    expect(text).toContain(token);
  }
  await clickButton(buttonByText(warning!, "前往「权限」开启联网"));
  expect(onSectionChange).toHaveBeenCalledWith("permissions");

  await changeText(baseUrl, "http://127.0.0.1:11434/v1");
  expect(view.querySelector(".kb-lan-warning")).toBeNull();
  await changeText(baseUrl, "http://gpu-box.local:11434/v1");
  expect(view.querySelector(".kb-lan-warning")).toBeNull();
});

it("does not render the LAN permission warning for malformed or non-http(s) base URLs", async () => {
  rpc.mockImplementation(async (method) =>
    method === "settings.get" ? { ...VISION_SETTINGS, allow_network: false } : {},
  );
  const view = await mountSettings();
  const baseUrl = inputByLabel(view, "接口地址（base_url）");
  // G4-M4：地址本身无效时问题是「配置未完整」，不是「未允许联网」，不得误导跳转权限。
  await changeText(baseUrl, "not-a-url");
  expect(view.querySelector(".kb-lan-warning")).toBeNull();
  await changeText(baseUrl, "ftp://127.0.0.1/v1");
  expect(view.querySelector(".kb-lan-warning")).toBeNull();
  // 可解析的公网 http(s) 地址仍必须告警。
  await changeText(baseUrl, "https://api.openai.com/v1");
  expect(view.querySelector(".kb-lan-warning")).not.toBeNull();
});

it("re-reads allow_network when returning to the model section", async () => {
  let allowNetwork = false;
  rpc.mockImplementation(async (method) =>
    method === "settings.get" ? { ...VISION_SETTINGS, allow_network: allowNetwork } : {},
  );
  const view = await mountSettings();
  await changeText(inputByLabel(view, "接口地址（base_url）"), "https://api.openai.com/v1");
  expect(view.querySelector(".kb-lan-warning")).not.toBeNull();

  await rerenderSettings({ section: "permissions" });
  allowNetwork = true;
  await rerenderSettings({ section: "model" });

  expect(view.querySelector(".kb-lan-warning")).toBeNull();
  // 草稿不因切换分区被清空。
  expect(inputByLabel(view, "接口地址（base_url）").value).toBe("https://api.openai.com/v1");
});

it("shows 配置未完整 when embedding is enabled but base_url or model is missing or the URL is malformed", async () => {
  rpc.mockImplementation(async (method) => (method === "settings.get" ? { ...VISION_SETTINGS } : {}));
  const view = await mountSettings();
  const card = kbCard(view);
  await toggleCheckbox(embeddingSwitch(view), true);
  expect(card.textContent ?? "").toContain("配置未完整");

  await changeText(inputByLabel(view, "接口地址（base_url）"), "http://127.0.0.1:11434/v1");
  expect(card.textContent ?? "").toContain("配置未完整");

  await changeText(inputByLabel(view, "模型名称（model）"), "bge-m3");
  expect(card.textContent ?? "").not.toContain("配置未完整");
  expect(card.textContent ?? "").toContain("已启用");

  // 宿主会拒绝无法归一的地址（零请求）：UI 不得显示为已启用。
  await changeText(inputByLabel(view, "接口地址（base_url）"), "not-a-url");
  expect(card.textContent ?? "").toContain("配置未完整");
  expect(card.textContent ?? "").not.toContain("已启用");

  await changeText(inputByLabel(view, "接口地址（base_url）"), "ftp://host/v1");
  expect(card.textContent ?? "").toContain("配置未完整");
  expect(card.textContent ?? "").not.toContain("已启用");

  // 合法 http(s) 地址恢复已启用状态。
  await changeText(inputByLabel(view, "接口地址（base_url）"), "https://gpu-box.example/v1");
  expect(card.textContent ?? "").not.toContain("配置未完整");
  expect(card.textContent ?? "").toContain("已启用");
  expect(rpc).not.toHaveBeenCalledWith("knowledge.testEmbedding", expect.anything());
});

it("saves knowledge_vision_model_id and the full four-field embedding object in one settings.set", async () => {
  const onSectionChange = vi.fn<(section: SettingsSection) => void>();
  let current: ModelSettingsPayload = {
    ...VISION_SETTINGS,
    knowledge_vision_model_id: "vlm",
    knowledge_embedding: {
      enabled: true,
      base_url: "http://127.0.0.1:11434/v1",
      model: "bge-m3",
      api_key: "sk-existing",
    },
  };
  rpc.mockImplementation(async (method, params) => {
    if (method === "settings.get") return current;
    if (method === "settings.set") {
      const saved = params as Partial<ModelSettingsPayload>;
      current = {
        ...current,
        knowledge_vision_model_id: saved.knowledge_vision_model_id ?? current.knowledge_vision_model_id,
        knowledge_embedding: saved.knowledge_embedding ?? current.knowledge_embedding,
      };
      return current;
    }
    return {};
  });
  const view = await mountSettings({ onSectionChange });
  expect(kbCard(view).textContent ?? "").toContain("已启用");

  // 关闭开关：保留三字符串配置并显示停用。
  await toggleCheckbox(embeddingSwitch(view), false);
  expect(kbCard(view).textContent ?? "").toContain("已停用，配置已保留");
  expect(inputByLabel(view, "接口地址（base_url）").value).toBe("http://127.0.0.1:11434/v1");
  expect(inputByLabel(view, "模型名称（model）").value).toBe("bge-m3");
  expect(inputByLabel(view, "接口密钥（api_key，可空）").value).toBe("sk-existing");

  await clickButton(buttonByText(view, "保存知识库设置"));

  const setCalls = rpc.mock.calls.filter(([method]) => method === "settings.set");
  expect(setCalls).toHaveLength(1);
  expect(setCalls[0]![1]).toEqual({
    knowledge_vision_model_id: "vlm",
    knowledge_embedding: {
      enabled: false,
      base_url: "http://127.0.0.1:11434/v1",
      model: "bge-m3",
      api_key: "sk-existing",
    },
  });
  // 回写后不丢字段：三字符串仍在，停用状态保持。
  expect(inputByLabel(view, "接口地址（base_url）").value).toBe("http://127.0.0.1:11434/v1");
  expect(inputByLabel(view, "模型名称（model）").value).toBe("bge-m3");
  expect(inputByLabel(view, "接口密钥（api_key，可空）").value).toBe("sk-existing");
  expect(kbCard(view).textContent ?? "").toContain("已停用，配置已保留");
  expect(onSectionChange).not.toHaveBeenCalled();

  // 下拉选择「自动」后再次保存：提交 knowledge_vision_model_id=""，不丢其它字段。
  await changeSelect(visionSelect(view), "");
  await clickButton(buttonByText(view, "保存知识库设置"));
  const secondCalls = rpc.mock.calls.filter(([method]) => method === "settings.set");
  expect(secondCalls).toHaveLength(2);
  expect(secondCalls[1]![1]).toEqual({
    knowledge_vision_model_id: "",
    knowledge_embedding: {
      enabled: false,
      base_url: "http://127.0.0.1:11434/v1",
      model: "bge-m3",
      api_key: "sk-existing",
    },
  });
});

it("tests the current embedding draft with an empty api_key and shows dims and latency", async () => {
  const testCalls: unknown[] = [];
  rpc.mockImplementation(async (method, params) => {
    if (method === "settings.get") return { ...VISION_SETTINGS };
    if (method === "knowledge.testEmbedding") {
      testCalls.push(params);
      return { ok: true, dims: 1024, latencyMs: 42 } satisfies TestEmbeddingResult;
    }
    return {};
  });
  const view = await mountSettings();
  expect(embeddingSwitch(view).checked).toBe(false);

  await changeText(inputByLabel(view, "接口地址（base_url）"), "http://127.0.0.1:11434/v1");
  await changeText(inputByLabel(view, "模型名称（model）"), "bge-m3");
  await clickButton(buttonByText(view, "测试连接"));

  expect(testCalls).toHaveLength(1);
  expect(testCalls[0]).toEqual({
    base_url: "http://127.0.0.1:11434/v1",
    model: "bge-m3",
    api_key: "",
  });
  const result = view.querySelector<HTMLElement>(".kb-test-result");
  expect(result?.textContent ?? "").toContain("1024");
  expect(result?.textContent ?? "").toContain("42 ms");
});

it("renders stable Chinese for known test failures and only the masked error for unknown codes", async () => {
  const onSectionChange = vi.fn<(section: SettingsSection) => void>();
  const polluted = "请求 https://api.openai.com/v1 被拦截：仅允许本机";
  let result: TestEmbeddingResult = { ok: false, errorCode: "network-blocked", error: polluted };
  rpc.mockImplementation(async (method) => {
    if (method === "settings.get") return { ...VISION_SETTINGS, allow_network: true };
    if (method === "knowledge.testEmbedding") return result;
    return {};
  });
  const view = await mountSettings({ onSectionChange });
  await changeText(inputByLabel(view, "接口地址（base_url）"), "https://api.openai.com/v1");
  await changeText(inputByLabel(view, "模型名称（model）"), "bge-m3");
  await clickButton(buttonByText(view, "测试连接"));

  const failure = view.querySelector<HTMLElement>(".kb-test-result");
  expect(failure?.textContent ?? "").toContain("网络被拦截");
  // 已知 errorCode 不直接展示被共享 mask 缺陷污染的整句。
  expect(failure?.textContent ?? "").not.toContain(polluted);
  await clickButton(buttonByText(failure!, "前往「权限」开启联网"));
  expect(onSectionChange).toHaveBeenCalledWith("permissions");

  // 未知错误码才回落脱敏 error 原文。
  result = { ok: false, errorCode: "mystery-code", error: "脱敏后的上游错误" };
  await clickButton(buttonByText(view, "测试连接"));
  expect(kbCard(view).querySelector(".kb-test-result")?.textContent ?? "").toContain("脱敏后的上游错误");
});

it("orders the six settings sections with 插件 and removes legacy model-pane copy", async () => {
  rpc.mockImplementation(async (method) => (method === "settings.get" ? { ...BASE_SETTINGS } : {}));
  const onOpenPluginMarket = vi.fn();
  const controller = createTestMarketController();
  controller.setVisible(false, true);

  const view = await mountSettings({ section: "model", controller, onOpenPluginMarket });
  expect([...view.querySelectorAll(".settings-nav button")].map((node) => node.textContent)).toEqual([
    "账户",
    "外观",
    "模型",
    "插件",
    "质检",
    "权限",
  ]);
  const modelPaneText = view.querySelector(".settings-pane")?.textContent ?? "";
  expect(modelPaneText).not.toContain("本地安装");

  await rerenderSettings({ section: "plugins", controller, onOpenPluginMarket });
  await act(async () => {
    await Promise.resolve();
  });
  expect(view.textContent).toContain("管理插件市场的开关与来源");
  expect(view.textContent).toContain("前往插件市场");
  expect(view.textContent).not.toContain("已安装插件");
  expect(view.textContent).not.toContain("从本地安装");
  expect(view.querySelector('[role="switch"]')).not.toBeNull();

  await clickButton(buttonByText(view, "前往插件市场"));
  expect(onOpenPluginMarket).toHaveBeenCalledTimes(1);
});

it("wires useModalLayer onto Settings and locks closing/navigation while saving market source", async () => {
  rpc.mockImplementation(async (method) => (method === "settings.get" ? { ...BASE_SETTINGS } : {}));
  const onClose = vi.fn();
  const onOpenPluginMarket = vi.fn();
  let resolveSelect!: (value: { accepted: true; restartRequired: boolean }) => void;
  const controller = createTestMarketController({
    selectMarket: vi.fn(
      () =>
        new Promise<{ accepted: true; restartRequired: boolean }>((resolve) => {
          resolveSelect = resolve;
        }),
    ),
  });
  controller.setVisible(false, true);

  const view = await mountSettings({ section: "plugins", controller, onClose, onOpenPluginMarket });
  await act(async () => {
    await Promise.resolve();
  });

  // Unlocked: Escape closes Settings.
  const dialog = view.querySelector(".settings-overlay");
  expect(dialog?.getAttribute("role")).toBe("dialog");
  expect(dialog?.getAttribute("aria-modal")).toBe("true");
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(onClose).toHaveBeenCalledTimes(1);
  onClose.mockClear();

  // Open source confirmation -> sourceLocked disables close, nav, and 前往插件市场.
  const switchInput = view.querySelector('[role="switch"]') as HTMLInputElement;
  await toggleCheckbox(switchInput, true);
  expect(buttonByText(view, "关闭").disabled).toBe(true);
  expect(buttonByText(view, "前往插件市场").disabled).toBe(true);
  for (const navBtn of view.querySelectorAll<HTMLButtonElement>(".settings-nav button")) {
    expect(navBtn.disabled).toBe(true);
  }

  // Start saving -> busy state keeps Settings locked even as selectMarket promise is in flight.
  await clickButton(buttonByText(view, "保存并重启"));
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  expect(onClose).not.toHaveBeenCalled();
  expect(buttonByText(view, "关闭").disabled).toBe(true);

  await act(async () => {
    resolveSelect({ accepted: true, restartRequired: true });
    await Promise.resolve();
  });
  await act(async () => {
    await Promise.resolve();
  });
  expect(buttonByText(view, "关闭").disabled).toBe(false);
});

it("keeps the settings content pane at one viewport-bounded height when sections change", async () => {
  rpc.mockImplementation(async (method) => (method === "settings.get" ? { ...BASE_SETTINGS } : {}));
  const style = document.createElement("style");
  style.textContent = readFileSync(
    resolve(import.meta.dirname, "../../src/client-huaanwork/styles.css"),
    "utf8",
  );
  document.head.append(style);
  try {
    const view = await mountSettings();
    const pane = view.querySelector(".settings-pane");
    expect(pane).not.toBeNull();
    expect(getComputedStyle(pane!).height).toBe("560px");
    expect(getComputedStyle(pane!).maxHeight).toBe("70vh");
    expect(getComputedStyle(pane!).overflow).toBe("auto");

    await rerenderSettings({ section: "permissions" });
    expect(view.querySelector(".settings-pane")).toBe(pane);
    expect(getComputedStyle(pane!).height).toBe("560px");
  } finally {
    style.remove();
  }
});
