// @vitest-environment jsdom
import { useModalLayer } from "@deepseek-ai/dsh-client-ui-primitives";
import { act, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, test, vi } from "vitest";

import PluginConfirmDialog from "../../src/client-huaanwork/PluginConfirmDialog.tsx";
import { formatMarketSize } from "../../src/client-huaanwork/logic/market.ts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

function mount(element: JSX.Element): HTMLDivElement {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root!.render(element);
  });
  return container;
}

function buttonByText(rootNode: ParentNode, label: string): HTMLButtonElement {
  const button = [...rootNode.querySelectorAll("button")].find(
    (item) => (item.textContent ?? "").trim() === label,
  );
  if (!button) throw new Error(`button not found: ${label}`);
  return button as HTMLButtonElement;
}

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  root = undefined;
  container?.remove();
  container = undefined;
  vi.unstubAllGlobals();
});

describe("PluginConfirmDialog with real useModalLayer", () => {
  test("nested dialog focuses cancel on open, Escape closes only child, and Tab/Shift+Tab cycle inside child", async () => {
    const closeParent = vi.fn();
    const closeChild = vi.fn();
    const onConfirm = vi.fn();

    function NestedHarness() {
      const parentRef = useRef<HTMLDivElement>(null);
      const [childOpen, setChildOpen] = useState(false);
      useModalLayer(parentRef, true, closeParent);
      return (
        <div ref={parentRef} role="dialog" aria-modal="true" aria-label="父设置" tabIndex={-1}>
          <button type="button" onClick={() => setChildOpen(true)}>
            打开子确认框
          </button>
          {childOpen ? (
            <PluginConfirmDialog
              title="切换市场来源"
              confirmLabel="保存并重启"
              busy={false}
              onClose={() => {
                closeChild();
                setChildOpen(false);
              }}
              onConfirm={onConfirm}
            >
              <p>子确认正文</p>
              <button type="button">辅助动作</button>
            </PluginConfirmDialog>
          ) : null}
        </div>
      );
    }

    const view = mount(<NestedHarness />);
    const childOpenButton = buttonByText(view, "打开子确认框");

    await act(async () => {
      childOpenButton.click();
    });

    expect(document.activeElement?.textContent).toBe("取消");
    const dialogs = view.querySelectorAll('[role="dialog"][aria-modal="true"]');
    expect(dialogs).toHaveLength(2);
    const childDialog = dialogs[1] as HTMLElement;

    // Tab forward from last focusable loops to first focusable inside child dialog.
    const confirmButton = buttonByText(childDialog, "保存并重启");
    confirmButton.focus();
    await act(async () => {
      const ev = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      document.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
    });
    expect(document.activeElement?.textContent).toBe("辅助动作");

    // Shift+Tab from first focusable loops to last focusable inside child dialog.
    await act(async () => {
      const ev = new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true, cancelable: true });
      document.dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(true);
    });
    expect(document.activeElement?.textContent).toBe("保存并重启");

    // Escape closes only child, never parent.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(closeChild).toHaveBeenCalledTimes(1);
    expect(closeParent).not.toHaveBeenCalled();
    expect(view.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(1);
  });

  test("backdrop click does not close, and busy blocks close while preserving and restoring focus to 取消 (I4)", async () => {
    const onClose = vi.fn();
    const onConfirm = vi.fn();

    function BusyHarness() {
      const [busy, setBusy] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setBusy((prev) => !prev)}>
            toggle-busy
          </button>
          <PluginConfirmDialog
            title="确认安装"
            confirmLabel="安装"
            busy={busy}
            onClose={onClose}
            onConfirm={() => {
              onConfirm();
              setBusy(true);
            }}
          >
            <p>确认安装插件</p>
          </PluginConfirmDialog>
        </div>
      );
    }

    const view = mount(<BusyHarness />);
    const overlay = view.querySelector(".settings-overlay") as HTMLElement;
    const dialog = view.querySelector(".plugin-confirm-dialog") as HTMLElement;
    expect(document.activeElement?.textContent).toBe("取消");

    // Backdrop click does not close.
    await act(async () => {
      overlay.click();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Focus confirm, enter busy (false -> true): focus moves to dialog container (not body).
    const confirmBtn = buttonByText(dialog, "安装");
    confirmBtn.focus();
    await act(async () => {
      confirmBtn.click();
    });
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(buttonByText(dialog, "处理中…").disabled).toBe(true);
    expect(buttonByText(dialog, "取消").disabled).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);

    // While busy, Escape and clicking cancel do not close.
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      buttonByText(dialog, "取消").click();
    });
    expect(onClose).not.toHaveBeenCalled();

    // End busy (true -> false): focus returns to 取消 button rather than dropping to document.body.
    await act(async () => {
      buttonByText(view, "toggle-busy").click();
    });
    expect(buttonByText(dialog, "取消").disabled).toBe(false);
    expect(document.activeElement).toBe(buttonByText(dialog, "取消"));
  });

  test("renders full market preview fixture copy including risk notice without sandbox claims", () => {
    const size = 2048;
    const sha256 = "a".repeat(64);
    const view = mount(
      <PluginConfirmDialog
        title="安装插件"
        confirmLabel="安装"
        busy={false}
        onClose={() => {}}
        onConfirm={() => {}}
      >
        <p>Alpha 助手（@huaanwork/alpha）</p>
        <p className="market-meta">
          版本 1.2.3 · {formatMarketSize(size)} · sha256 {sha256}
        </p>
        <p>安装后重启生效。</p>
        <p className="banner">
          签名用于验证来源与完整性；插件代码仍以当前用户权限运行，请仅安装你信任的插件。
        </p>
      </PluginConfirmDialog>,
    );
    const dialog = view.querySelector('[role="dialog"][aria-modal="true"]') as HTMLElement;
    expect(dialog).not.toBeNull();
    const text = dialog.textContent ?? "";
    expect(text).toContain("Alpha 助手");
    expect(text).toContain("@huaanwork/alpha");
    expect(text).toContain("1.2.3");
    expect(text).toContain(formatMarketSize(size));
    expect(text).toContain(sha256);
    expect(text).toContain("安装后重启生效");
    expect(text).toContain("签名用于验证来源与完整性；插件代码仍以当前用户权限运行，请仅安装你信任的插件。");
  });

  test("returns focus to trigger on cancel, and to fallbackFocusRef when trigger disappears on confirm", async () => {
    function DisappearHarness({ scenario }: { scenario: "installed-remove" | "installable-install" }) {
      const listRef = useRef<HTMLDivElement>(null);
      const [items, setItems] = useState(["demo-plugin"]);
      const [open, setOpen] = useState(false);

      return (
        <div ref={listRef} tabIndex={-1} className="market-list-region">
          {items.map((name) => (
            <button key={name} type="button" onClick={() => setOpen(true)}>
              {scenario === "installed-remove" ? `移除 ${name}` : `安装 ${name}`}
            </button>
          ))}
          {open ? (
            <PluginConfirmDialog
              title="确认"
              confirmLabel="确定"
              busy={false}
              fallbackFocusRef={listRef}
              onClose={() => setOpen(false)}
              onConfirm={() => {
                setItems([]);
                setOpen(false);
              }}
            >
              <p>确认操作</p>
            </PluginConfirmDialog>
          ) : null}
        </div>
      );
    }

    // 1. Ordinary cancel restores focus to trigger button.
    const view1 = mount(<DisappearHarness scenario="installed-remove" />);
    const trigger1 = buttonByText(view1, "移除 demo-plugin");
    trigger1.focus();
    await act(async () => {
      trigger1.click();
    });
    expect(document.activeElement?.textContent).toBe("取消");
    await act(async () => {
      buttonByText(view1, "取消").click();
    });
    expect(document.activeElement).toBe(trigger1);

    await act(async () => {
      root?.unmount();
    });
    container?.remove();

    // 2. Installed remove disappearance falls back to listRegionRef.
    const view2 = mount(<DisappearHarness scenario="installed-remove" />);
    const trigger2 = buttonByText(view2, "移除 demo-plugin");
    trigger2.focus();
    await act(async () => {
      trigger2.click();
    });
    await act(async () => {
      buttonByText(view2, "确定").click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(view2.querySelector(".market-list-region"));

    await act(async () => {
      root?.unmount();
    });
    container?.remove();

    // 3. Installable install disappearance falls back to listRegionRef (A04).
    const view3 = mount(<DisappearHarness scenario="installable-install" />);
    const trigger3 = buttonByText(view3, "安装 demo-plugin");
    trigger3.focus();
    await act(async () => {
      trigger3.click();
    });
    await act(async () => {
      buttonByText(view3, "确定").click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(view3.querySelector(".market-list-region"));
  });

  test("moves focus into dialog when a focused input becomes disabled on busy (F5)", async () => {
    function InputBusyHarness() {
      const [busy, setBusy] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setBusy((prev) => !prev)}>
            toggle-busy
          </button>
          <PluginConfirmDialog
            title="本地安装"
            confirmLabel="安装"
            busy={busy}
            onClose={() => {}}
            onConfirm={() => setBusy(true)}
          >
            <input aria-label="路径输入" disabled={busy} />
          </PluginConfirmDialog>
        </div>
      );
    }

    const view = mount(<InputBusyHarness />);
    const dialog = view.querySelector(".plugin-confirm-dialog") as HTMLElement;
    const input = view.querySelector<HTMLInputElement>('input[aria-label="路径输入"]')!;
    input.focus();
    expect(document.activeElement).toBe(input);

    await act(async () => {
      buttonByText(view, "toggle-busy").click();
    });
    expect(input.disabled).toBe(true);
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);

    await act(async () => {
      buttonByText(view, "toggle-busy").click();
    });
    expect(document.activeElement).toBe(buttonByText(dialog, "取消"));
  });
});
