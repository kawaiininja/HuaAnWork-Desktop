/**
 * 知识库前端纯逻辑（M1-3 Task 6）：
 * - frontmatter 边界（CRLF、空、未闭合、首行水平线、非法 YAML）
 * - mdast 安全清洗（外链/协议/行内代码 URL、图片、引用定义）
 * - wiki 内相对路径规范化与越界拒绝
 * - Electron UA 平台识别、相位文案、错误文案与引用合并
 */
import { describe, expect, test } from "vitest";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";

import {
  detectDesktopPlatform,
  humanizeKnowledgeError,
  indexPhaseLabel,
  mergeTurnCitations,
  organizePhaseLabel,
  resolveWikiInternalPath,
  revealFolderButtonLabel,
  sanitizeWikiMarkdown,
  stripWikiFrontmatter,
} from "../../src/client-huaanwork/logic/knowledgeLogic.ts";
import type {
  KnowledgeBaseSummaryWire,
  KnowledgeCitationWire,
} from "../../src/client-huaanwork/rpc-types.ts";

type MarkdownNode = {
  type: string;
  url?: string;
  value?: string;
  alt?: string;
  identifier?: string;
  children?: MarkdownNode[];
};

function parseWikiMarkdown(text: string): MarkdownNode {
  return fromMarkdown(text, {
    extensions: [gfm(), math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  }) as MarkdownNode;
}

function collectNodes(tree: MarkdownNode, type: string): MarkdownNode[] {
  const found: MarkdownNode[] = [];
  const walk = (node: MarkdownNode): void => {
    if (node.type === type) found.push(node);
    node.children?.forEach(walk);
  };
  walk(tree);
  return found;
}

describe("stripWikiFrontmatter", () => {
  test("maps snake_case keys on CRLF input and keeps the CRLF body", () => {
    const raw =
      "---\r\ndoc_id: doc-1\r\nrel_path: docs/报告.md\r\nsha256: abc123\r\ntags:\r\n  - 安全\r\n  - 架构\r\nupdated_at: 2026-11-20T00:00:00.000Z\r\n---\r\n# 标题\r\n\r\n正文\r\n";
    expect(stripWikiFrontmatter(raw)).toEqual({
      docId: "doc-1",
      relPath: "docs/报告.md",
      sha256: "abc123",
      tags: ["安全", "架构"],
      updatedAt: "2026-11-20T00:00:00.000Z",
      body: "# 标题\r\n\r\n正文\r\n",
    });
  });

  test("strips an empty frontmatter block", () => {
    expect(stripWikiFrontmatter("---\n---\n正文\n")).toEqual({ body: "正文\n" });
  });

  test("keeps the whole text when the opening delimiter is never closed", () => {
    const raw = "---\ndoc_id: doc-1\n# 没有闭合\n正文";
    expect(stripWikiFrontmatter(raw)).toEqual({ body: raw });
  });

  test("does not strip when the body begins with a horizontal rule", () => {
    const raw = "---\n\n# 标题\n\n---\n\n正文\n";
    expect(stripWikiFrontmatter(raw)).toEqual({ body: raw });
  });

  test("keeps the whole text when the frontmatter is invalid YAML", () => {
    const raw = "---\ndoc_id: [broken\n---\n正文";
    expect(() => stripWikiFrontmatter(raw)).not.toThrow();
    expect(stripWikiFrontmatter(raw)).toEqual({ body: raw });
  });

  test("drops blank or unknown scalar values instead of inventing metadata", () => {
    const raw = "---\ndoc_id: 12\nrel_path:\ntags: 安全\n---\n正文";
    expect(stripWikiFrontmatter(raw)).toEqual({
      docId: "12",
      tags: ["安全"],
      body: "正文",
    });
  });
});

describe("sanitizeWikiMarkdown", () => {
  test("neutralizes external, protocol and reference links while keeping wiki-relative links", () => {
    const source = [
      "[外部](https://example.com/page)",
      "[邮件](mailto:someone@example.com)",
      "[协议](//example.com/x)",
      "[文件](file:///etc/passwd)",
      "[数据](data:text/html,<b>x</b>)",
      "[脚本](javascript:alert(1))",
      "[引用][ref]",
      "[内部](../topics/security.md)",
      "",
      "[ref]: https://example.com/ref",
    ].join("\n\n");
    const sanitized = sanitizeWikiMarkdown(source);
    const tree = parseWikiMarkdown(sanitized);

    expect(collectNodes(tree, "linkReference")).toHaveLength(0);
    expect(collectNodes(tree, "definition")).toHaveLength(0);
    const links = collectNodes(tree, "link");
    expect(links).toHaveLength(1);
    expect(links[0]?.url).toBe("../topics/security.md");
    expect(sanitized).toContain("外部");
    expect(sanitized).toContain("邮件");
    expect(sanitized).not.toContain("https://example.com/page");
    expect(sanitized).not.toContain("mailto:someone@example.com");
    expect(sanitized).not.toContain("javascript:");
  });

  test("turns images and image references into plain alt text", () => {
    const sanitized = sanitizeWikiMarkdown("![远程图](https://example.com/x.png)\n\n![引用图][img]\n\n[img]: https://example.com/y.png");
    const tree = parseWikiMarkdown(sanitized);
    expect(collectNodes(tree, "image")).toHaveLength(0);
    expect(collectNodes(tree, "imageReference")).toHaveLength(0);
    expect(sanitized).toContain("远程图");
    expect(sanitized).toContain("引用图");
  });

  test("rewrites inline-code HTTP(S) URLs so the upstream renderer cannot anchor them", () => {
    const url = "https://example.com/docs?q=1";
    const sanitized = sanitizeWikiMarkdown(`\`${url}\``);
    const tree = parseWikiMarkdown(sanitized);
    expect(collectNodes(tree, "link")).toHaveLength(0);
    const codes = collectNodes(tree, "inlineCode");
    expect(codes).toHaveLength(1);
    expect(codes[0]?.value).toContain(url);
    expect(codes[0]?.value?.trim()).not.toBe(url);
  });

  test("leaves non-URL inline code and plain text alone", () => {
    const source = "运行 `npm test`，地址 https://example.com 只是正文。";
    const sanitized = sanitizeWikiMarkdown(source);
    expect(sanitized).toContain("`npm test`");
    expect(collectNodes(parseWikiMarkdown(sanitized), "inlineCode")[0]?.value).toBe("npm test");
  });

  test("neutralizes mixed-case, encoded and leading-space schemes", () => {
    for (const target of ["JaVaScRiPt:alert", "%6aavascript:alert", "%20javascript:alert"]) {
      const sanitized = sanitizeWikiMarkdown(`[危险](${target})`);
      expect(collectNodes(parseWikiMarkdown(sanitized), "link"), target).toHaveLength(0);
      expect(sanitized).toContain("危险");
    }
  });

  test("neutralizes drive-letter and encoded-escape links at the source layer", () => {
    const sanitized = sanitizeWikiMarkdown("[系统](C:/Windows/win.ini)\n\n[越界](%2e%2e/%2e%2e/secret.md)");
    expect(sanitized).not.toContain("C:/Windows/win.ini");
    // 编码后的相对路径在缺少当前文件时不能判定越界，交由 resolveWikiInternalPath 拒绝；
    // 但目标文本本身不得被上游当成盘符/绝对地址。
    expect(collectNodes(parseWikiMarkdown(sanitized), "link")).toHaveLength(1);
  });
});

describe("resolveWikiInternalPath", () => {
  test("resolves plain relatives from the wiki root and dot-scoped ones from the current file", () => {
    // 写入方（organizer 提示词，规格 §8.3）只产出 wiki 根相对链接。
    expect(resolveWikiInternalPath("docs/x.md", "topics/y.md")).toEqual({
      path: "topics/y.md",
    });
    expect(resolveWikiInternalPath("INDEX.md", "docs/report.md")).toEqual({
      path: "docs/report.md",
    });
    // 显式 `./` 或将 `..` 段仍相对当前文件目录。
    expect(resolveWikiInternalPath("docs/x.md", "./sibling.md")).toEqual({
      path: "docs/sibling.md",
    });
    expect(resolveWikiInternalPath("docs/x.md", "../INDEX.md")).toEqual({ path: "INDEX.md" });
    expect(resolveWikiInternalPath("docs/report.md", "../topics/security.md")).toEqual({
      path: "topics/security.md",
    });
    expect(resolveWikiInternalPath("docs/x.md", "../../escape.md")).toBeUndefined();
  });

  test("keeps a literal percent that is not a valid escape", () => {
    expect(resolveWikiInternalPath("docs/report.md", "docs/100%-coverage.md")).toEqual({
      path: "docs/100%-coverage.md",
    });
    expect(resolveWikiInternalPath("INDEX.md", "topics/50%off.md#L2")).toEqual({
      path: "topics/50%off.md",
      line: 2,
    });
  });

  test("decodes percent escapes before deciding", () => {
    expect(resolveWikiInternalPath("INDEX.md", "docs/%E6%8A%A5%E5%91%8A.md")).toEqual({
      path: "docs/报告.md",
    });
    expect(resolveWikiInternalPath("docs/report.md", "%2e%2e/INDEX.md")).toEqual({
      path: "INDEX.md",
    });
  });

  test("accepts line anchors and rejects every other fragment", () => {
    expect(resolveWikiInternalPath("docs/report.md", "../topics/security.md#L12")).toEqual({
      path: "topics/security.md",
      line: 12,
    });
    expect(resolveWikiInternalPath("docs/report.md", "../topics/security.md#L3-L5")).toEqual({
      path: "topics/security.md",
      line: 3,
    });
    expect(resolveWikiInternalPath("docs/report.md", "../topics/security.md#section")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "../topics/security.md#L0")).toBeUndefined();
  });

  test("rejects drive letters, absolute paths, backslashes and scheme URLs", () => {
    expect(resolveWikiInternalPath("docs/report.md", "C:/Windows/win.ini")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "c:\\Windows\\win.ini")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "/etc/passwd")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "file:///etc/passwd")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "https://example.com/x")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "mailto:a@example.com")).toBeUndefined();
  });

  test("rejects encoded and raw escapes above the wiki root", () => {
    expect(resolveWikiInternalPath("INDEX.md", "%2e%2e/secret.md")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "%2e%2e/%2e%2e/secret.md")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "../../secret.md")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "%2Fetc%2Fpasswd")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "sub//page.md")).toBeUndefined();
  });

  test("rejects mixed-case, encoded and leading-space schemes", () => {
    expect(resolveWikiInternalPath("docs/report.md", "JaVaScRiPt:alert")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "%6aavascript:alert")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "%20javascript:alert")).toBeUndefined();
  });

  test("handles net-zero parent segments and rejects non-line anchors or empty targets", () => {
    expect(resolveWikiInternalPath("docs/report.md", "a/../b.md")).toEqual({ path: "docs/b.md" });
    expect(resolveWikiInternalPath("docs/report.md", "#x")).toBeUndefined();
    expect(resolveWikiInternalPath("docs/report.md", "")).toBeUndefined();
  });
});

describe("platform and phase labels", () => {
  test("detectDesktopPlatform matches real Electron user agents, not result literals", () => {
    expect(
      detectDesktopPlatform(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HuaAnWork/1.0.2 Chrome/138.0.0.0 Safari/537.36 Electron/37.2.0",
      ),
    ).toBe("darwin");
    expect(
      detectDesktopPlatform(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) HuaAnWork/1.0.2 Chrome/138.0.0.0 Safari/537.36 Electron/37.2.0",
      ),
    ).toBe("win32");
    expect(
      detectDesktopPlatform(
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HuaAnWork/1.0.2 Chrome/138.0.0.0 Safari/537.36 Electron/37.2.0",
      ),
    ).toBe("other");
    expect(detectDesktopPlatform("HuaAnWork darwin arm64")).toBe("other");
    expect(detectDesktopPlatform("HuaAnWork win32 x64")).toBe("other");
  });

  test("indexPhaseLabel covers every wire phase and the degraded watch error", () => {
    expect(indexPhaseLabel("watch-failed")).toBe("监听异常（已降级为定时同步）");
    expect(indexPhaseLabel("watching")).toBe("监听中");
    expect(indexPhaseLabel("syncing")).toBe("同步中");
    expect(indexPhaseLabel("rebuilding")).toBe("重建索引中");
    expect(indexPhaseLabel("watch-paused")).toBe("监听已暂停");
    expect(indexPhaseLabel("source-unavailable")).toBe("源文件夹不可用");
    expect(indexPhaseLabel("index-error")).toBe("索引异常");
    expect(indexPhaseLabel("wiki-reset-pending")).toBe("知识视图待重置");
    expect(indexPhaseLabel("waiting-turn-slot")).toBe("等待回合空闲");
    expect(indexPhaseLabel("organizing")).toBe("整理中");
    expect(indexPhaseLabel("blocked-no-model")).toBe("未配置可用模型，自动整理已暂停");
    expect(indexPhaseLabel("blocked-network")).toBe("网络不可用，自动整理已暂停");
    expect(indexPhaseLabel("quarantined-errors")).toBe("有文档整理失败（已隔离）");
  });

  test("organizePhaseLabel renders the auto switch, denominator-free organizing state and pending counters", () => {
    const organizing = {
      autoOrganize: true,
      phase: "organizing",
      stats: { pendingOrganizeDocs: 4, failedOrganizeDocs: 2 },
    } as Pick<KnowledgeBaseSummaryWire, "autoOrganize" | "phase" | "stats">;
    expect(organizePhaseLabel(organizing)).toBe("自动整理开 · 整理中 · 待整理 4 · 失败 2");
    expect(
      organizePhaseLabel({
        autoOrganize: false,
        phase: "watching",
        stats: { pendingOrganizeDocs: 0, failedOrganizeDocs: 0 },
      } as Pick<KnowledgeBaseSummaryWire, "autoOrganize" | "phase" | "stats">),
    ).toBe("自动整理关 · 待整理 0 · 失败 0");
  });

  test("revealFolderButtonLabel follows the desktop platform", () => {
    expect(revealFolderButtonLabel("darwin")).toBe("在访达中显示");
    expect(revealFolderButtonLabel("win32")).toBe("在资源管理器中显示");
    expect(revealFolderButtonLabel("other")).toBe("在文件夹中显示");
  });
});

describe("humanizeKnowledgeError", () => {
  test("maps stable route codes to Chinese guidance", () => {
    const withCode = (code: string): Error & { code: string } => Object.assign(new Error("upstream"), { code });
    expect(humanizeKnowledgeError(withCode("kb-removed"))).toBe("知识库已删除，请刷新列表");
    expect(humanizeKnowledgeError(withCode("knowledge-base-not-found"))).toBe("知识库不存在或已被删除");
    expect(humanizeKnowledgeError(withCode("knowledge-base-deleting"))).toBe("知识库正在删除，请稍后重试");
    expect(humanizeKnowledgeError(withCode("version-mismatch"))).toBe("内容已更新，已回落显示保存时的摘录");
    expect(humanizeKnowledgeError(withCode("chunk-missing"))).toBe("切片已不存在，已回落显示保存时的摘录");
    expect(humanizeKnowledgeError(withCode("file-too-large"))).toBe("文件超过大小上限，无法预览");
    expect(humanizeKnowledgeError(withCode("wiki-reset-pending"))).toBe("知识视图待重置，请重试继续完成");
    expect(humanizeKnowledgeError(withCode("knowledge-base-busy"))).toBe("知识库正在执行维护任务，请稍后重试");
    expect(humanizeKnowledgeError(withCode("source-unavailable"))).toBe("知识库源文件夹不可用，请重新选择");
  });

  test("keeps an honest server message for unknown codes and never prints an empty string", () => {
    expect(humanizeKnowledgeError(new Error("磁盘已满"))).toBe("磁盘已满");
    expect(humanizeKnowledgeError(new Error("   "))).toBe("操作失败，请稍后重试");
    expect(humanizeKnowledgeError(undefined)).toBe("操作失败，请稍后重试");
  });

  test("accepts a bare status string or an object carrying the code", () => {
    expect(humanizeKnowledgeError("version-mismatch")).toBe("内容已更新，已回落显示保存时的摘录");
    expect(humanizeKnowledgeError({ error: "kb-removed" })).toBe("知识库已删除，请刷新列表");
    expect(humanizeKnowledgeError({ code: "chunk-missing", message: "missing" })).toBe(
      "切片已不存在，已回落显示保存时的摘录",
    );
  });
});

describe("mergeTurnCitations", () => {
  const chunk = (overrides: Partial<KnowledgeCitationWire> = {}): KnowledgeCitationWire =>
    ({
      kind: "chunk",
      clientMessageId: "turn-1",
      kbId: "kb-1",
      kbName: "安全知识库",
      docId: "doc-1",
      relPath: "docs/report.md",
      sha256: "a".repeat(64),
      extractConfigHash: "b".repeat(64),
      ordinal: 2,
      locator: { kind: "line", startLine: 10, endLine: 20 },
      excerpt: "旧摘录",
      searchMode: "hybrid",
      stale: false,
      sourceUnavailable: false,
      ...overrides,
    }) as KnowledgeCitationWire;

  test("keeps citations for different turns or files in arrival order", () => {
    const first = chunk();
    const second = chunk({ kbId: "kb-2", kbName: "架构知识库" });
    const third = chunk({ clientMessageId: "turn-2" });
    expect(mergeTurnCitations([first], second)).toEqual([first, second]);
    expect(mergeTurnCitations([first, second], third)).toEqual([first, second, third]);
  });

  test("replaces the same kind and document in place with the latest entry", () => {
    const first = chunk();
    const updated = chunk({ excerpt: "新摘录", stale: true });
    expect(mergeTurnCitations([first, chunk({ ordinal: 3 })], updated)).toEqual([
      updated,
      chunk({ ordinal: 3 }),
    ]);
  });

  test("dedupes wiki citations by wikiPath instead of ordinal", () => {
    const wiki = (excerpt: string): KnowledgeCitationWire =>
      ({
        kind: "wiki",
        clientMessageId: "turn-1",
        kbId: "kb-1",
        kbName: "安全知识库",
        wikiPath: "topics/security.md",
        wikiSha256: "c".repeat(64),
        excerpt,
        sourceUnavailable: false,
      }) as KnowledgeCitationWire;
    expect(mergeTurnCitations([wiki("旧")], wiki("新"))).toEqual([wiki("新")]);
  });
});
