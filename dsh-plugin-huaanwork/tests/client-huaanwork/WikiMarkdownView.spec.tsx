// @vitest-environment jsdom
/**
 * 知识视图 Markdown 渲染（M1-3 Task 6）：frontmatter 只进顶栏、正文经上游
 * `MarkdownText` 输出；外部/协议/盘符链接与行内代码 URL 不可导航；库内相对
 * 链接经 `resolveWikiInternalPath` 校验后才交给 `openFile`。
 */
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";

import WikiMarkdownView from "../../src/client-huaanwork/WikiMarkdownView.tsx";

const content = [
  "---",
  "doc_id: doc-1",
  "rel_path: docs/report.md",
  "sha256: 0123456789abcdef",
  "tags: [安全, 架构]",
  "updated_at: 2026-11-20T00:00:00.000Z",
  "---",
  "# 安全报告",
  "",
  "正文第一段。",
  "",
  "[外部](https://example.com/page)",
  "",
  "[邮件](mailto:a@example.com)",
  "",
  "`https://example.com/raw`",
  "",
  "[内部](../topics/security.md)",
  "",
  "[根相对](topics/guide.md)",
  "",
  "[净零穿越](a/../b.md)",
  "",
  "[越界](../../etc/passwd)",
  "",
  "[系统](C:/Windows/win.ini)",
].join("\n");

describe("WikiMarkdownView", () => {
  test("renders metadata in the top bar and never paints sha256 or the raw frontmatter", () => {
    const html = renderToStaticMarkup(
      createElement(WikiMarkdownView, {
        content,
        wikiPath: "docs/report.md",
        onOpenWikiFile: () => undefined,
      }),
    );
    expect(html).toContain("docs/report.md");
    expect(html).toContain("安全");
    expect(html).toContain("架构");
    expect(html).toContain("2026-11-20T00:00:00.000Z");
    expect(html).toContain("安全报告");
    expect(html).not.toContain("0123456789abcdef");
    expect(html).not.toContain("doc_id:");
    expect(html).not.toContain("sha256");
  });

  test("does not render external anchors or inline-code URLs as links", () => {
    const html = renderToStaticMarkup(
      createElement(WikiMarkdownView, {
        content,
        wikiPath: "docs/report.md",
        onOpenWikiFile: () => undefined,
      }),
    );
    expect(html).not.toContain("<a ");
    expect(html).not.toContain('href="https://example.com');
    expect(html).not.toContain('href="mailto:');
    expect(html).toContain("https://example.com/raw");
  });

  test("opens only wiki-internal links and ignores escapes or drive-letter paths", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const onOpenWikiFile = vi.fn();
    try {
      await act(async () =>
        root.render(
          createElement(WikiMarkdownView, {
            content,
            wikiPath: "docs/report.md",
            onOpenWikiFile,
          }),
        ),
      );
      const internal = container.querySelector<HTMLButtonElement>('button[title="../topics/security.md"]');
      const rootRelative = container.querySelector<HTMLButtonElement>('button[title="topics/guide.md"]');
      const netZero = container.querySelector<HTMLButtonElement>('button[title="a/../b.md"]');
      const escape = container.querySelector<HTMLButtonElement>('button[title="../../etc/passwd"]');
      expect(internal).not.toBeNull();
      expect(rootRelative).not.toBeNull();
      expect(netZero).not.toBeNull();
      expect(escape).not.toBeNull();
      expect(container.querySelector('button[title="C:/Windows/win.ini"]')).toBeNull();

      await act(async () => {
        escape?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onOpenWikiFile).not.toHaveBeenCalled();

      await act(async () => {
        internal?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onOpenWikiFile).toHaveBeenCalledWith("topics/security.md");

      // 纯相对链接按 wiki 根解析：不会拼成 docs/topics/guide.md。
      await act(async () => {
        rootRelative?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onOpenWikiFile).toHaveBeenLastCalledWith("topics/guide.md");

      await act(async () => {
        netZero?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onOpenWikiFile).toHaveBeenLastCalledWith("docs/b.md");
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });

  test("renders internal relative links as inert text without button controls when onOpenWikiFile is omitted (I-10a)", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      await act(async () =>
        root.render(
          createElement(WikiMarkdownView, {
            content,
            wikiPath: "docs/report.md",
          }),
        ),
      );
      expect(container.querySelector('button[title="../topics/security.md"]')).toBeNull();
      expect(container.querySelector('button[title="topics/guide.md"]')).toBeNull();
      expect(container.textContent).toContain("内部");
      expect(container.textContent).toContain("根相对");
    } finally {
      await act(async () => root.unmount());
      container.remove();
      vi.unstubAllGlobals();
    }
  });
});
