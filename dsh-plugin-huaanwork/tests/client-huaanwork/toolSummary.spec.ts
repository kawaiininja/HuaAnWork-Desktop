import assert from "node:assert/strict";
import { test } from "vitest";
import {
  abbreviateHomeDisplayPath,
  extractToolSummaryFields,
  relativizeDisplayPath,
  splitDisplayPath,
  stripUrlUserinfo,
} from "../../src/client-huaanwork/logic/toolSummary.ts";

test("extractToolSummaryFields reads full path from >200-char raw arguments with file_path at JSON tail", () => {
  const longContent = "x".repeat(400);
  const raw = { content: longContent, old_string: "y".repeat(300), file_path: "/repo/src/deep/nested/App.tsx" };
  assert.deepEqual(extractToolSummaryFields("write", raw), { path: "/repo/src/deep/nested/App.tsx" });
  assert.deepEqual(extractToolSummaryFields("edit", JSON.stringify(raw)), { path: "/repo/src/deep/nested/App.tsx" });
  assert.deepEqual(extractToolSummaryFields("str_replace_editor", { command: "str_replace", path: "/repo/a.md", old_str: longContent, new_str: longContent }), { path: "/repo/a.md", subcommand: "str_replace" });
});

test("path field keeps tail 1024 chars so basename survives (M-5)", () => {
  const deep = `/repo/${"d/".repeat(600)}file.ts`;
  const fields = extractToolSummaryFields("read", { file_path: deep });
  assert.equal(fields?.path?.length, 1024);
  assert.equal(fields?.path?.endsWith("file.ts"), true);
});

test("result_present never extracts fields", () => {
  assert.equal(extractToolSummaryFields("result_present", { content: "完整正文", title: "报告" }), undefined);
});

test("field priority and caps", () => {
  assert.deepEqual(extractToolSummaryFields("read", { file_path: "/a.md", path: "/b.md" }), { path: "/a.md" });
  assert.deepEqual(extractToolSummaryFields("read", { file: "/c.md" }), { path: "/c.md" });
  assert.deepEqual(extractToolSummaryFields("grep", { pattern: "TODO", path: "/repo/src" }), { target: "TODO", secondary: "/repo/src" });
  assert.equal(extractToolSummaryFields("grep", { pattern: "TODO", path: "d".repeat(300) })?.secondary, `${"d".repeat(200)}…`);
  assert.deepEqual(extractToolSummaryFields("bash", { command: "pnpm test" }, "pnpm test"), { target: "pnpm test" });
  assert.deepEqual(extractToolSummaryFields("bash", { cmd: "ls" }), { target: "ls" });
  assert.deepEqual(extractToolSummaryFields("kb_read_chunk", { ordinal: 2, docId: "d1" }), { ordinal: 2, secondary: "d1" });
  assert.equal(extractToolSummaryFields("kb_read_chunk", { ordinal: -1, docId: "d1" })?.ordinal, undefined);
  assert.equal(extractToolSummaryFields("kb_read_chunk", { ordinal: 1.5, docId: "d1" })?.ordinal, undefined);
  const longTarget = "q".repeat(300);
  assert.equal(extractToolSummaryFields("kb_search", { query: longTarget })?.target, `${"q".repeat(200)}…`);
  assert.equal(extractToolSummaryFields("str_replace_editor", { command: "v".repeat(100), path: "/a" })?.subcommand, `${"v".repeat(64)}…`);
  assert.equal(extractToolSummaryFields("git_status", {}), undefined);
  assert.equal(extractToolSummaryFields("unknown_tool", { whatever: 1 }), undefined);
  assert.equal(extractToolSummaryFields("read", "not json"), undefined);
  assert.equal(extractToolSummaryFields("read", null), undefined);
});

test("relativizeDisplayPath strips only absolute cwd prefix, case-sensitive, no separator mixing (R4-M2)", () => {
  assert.equal(relativizeDisplayPath("/repo/src/a.ts", "/repo"), "src/a.ts");
  assert.equal(relativizeDisplayPath("/repo", "/repo"), ".");
  assert.equal(relativizeDisplayPath("/repo/", "/repo"), ".");
  assert.equal(relativizeDisplayPath("C:\\repo\\", "C:\\repo"), ".");
  assert.equal(relativizeDisplayPath("/elsewhere/a.ts", "/repo"), "/elsewhere/a.ts");
  assert.equal(relativizeDisplayPath("/Repo/a.ts", "/repo"), "/Repo/a.ts");
  assert.equal(relativizeDisplayPath("src/a.ts", "/repo"), "src/a.ts");
  assert.equal(relativizeDisplayPath("/repo/src/a.ts", undefined), "/repo/src/a.ts");
  assert.equal(relativizeDisplayPath("C:\\repo\\src\\a.ts", "C:\\repo"), "src\\a.ts");
  assert.equal(relativizeDisplayPath("/repo/src/a.ts", "C:\\repo"), "/repo/src/a.ts");
  assert.equal(relativizeDisplayPath("\\\\share\\repo\\a.ts", "\\\\share\\repo"), "a.ts");
});

test("splitDisplayPath keeps trailing-separator directories nameless", () => {
  assert.deepEqual(splitDisplayPath("src/client/App.tsx"), { directory: "src/client", name: "App.tsx" });
  assert.deepEqual(splitDisplayPath("App.tsx"), { directory: "", name: "App.tsx" });
  assert.deepEqual(splitDisplayPath("src/dir/"), { directory: "src/dir", name: "" });
  assert.deepEqual(splitDisplayPath("src\\dir\\a.ts"), { directory: "src\\dir", name: "a.ts" });
});

test("abbreviateHomeDisplayPath only with explicit POSIX home (M-4)", () => {
  assert.equal(abbreviateHomeDisplayPath("/Users/a/repo/f.ts", undefined), "/Users/a/repo/f.ts");
  assert.equal(abbreviateHomeDisplayPath("/Users/a/repo/f.ts", "/Users/a"), "~/repo/f.ts");
  assert.equal(abbreviateHomeDisplayPath("/Users/a", "/Users/a"), "~");
  assert.equal(abbreviateHomeDisplayPath("C:\\Users\\a\\f.ts", "C:\\Users\\a"), "C:\\Users\\a\\f.ts");
});

test("stripUrlUserinfo follows the URL parse contract (D10 / R4-I7)", () => {
  assert.equal(stripUrlUserinfo("http://user:pass@host/p?q=1#f"), "http://host/p?q=1#f");
  assert.equal(stripUrlUserinfo("http://user@host/p"), "http://host/p");
  assert.equal(stripUrlUserinfo("http://u%40x:p%40ss@host/"), "http://host/");
  assert.equal(stripUrlUserinfo("http://user:pass@[::1]/p"), "http://[::1]/p");
  assert.equal(stripUrlUserinfo("//user:pass@host/p"), "http://host/p");
  assert.equal(stripUrlUserinfo("http://host/p?q=1"), "http://host/p?q=1");
  assert.equal(stripUrlUserinfo("git://user:pass@host/repo"), "git://user:pass@host/repo");
  assert.equal(stripUrlUserinfo("file://user:pass@host/p"), "file://user:pass@host/p");
  assert.equal(stripUrlUserinfo("just some text"), "just some text");
  assert.equal(stripUrlUserinfo(""), "");
});

test("web_fetch and screenshot targets are sanitized at extraction", () => {
  assert.deepEqual(extractToolSummaryFields("web_fetch", { url: "http://user:pass@host/p?q=1" }), { target: "http://host/p?q=1" });
  assert.deepEqual(extractToolSummaryFields("screenshot", { url: "http://user@host/p" }), { target: "http://host/p" });
});
