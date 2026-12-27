import assert from "node:assert/strict";
import { test } from "vitest";
import {
  abbreviateHomeDisplayPath,
  aggregateCategoryCounts,
  ANNOUNCEMENT_TEXT,
  extractToolSummaryFields,
  relativizeDisplayPath,
  splitDisplayPath,
  stripUrlUserinfo,
  toolBoardTitle,
  toolCallSummary,
  type ToolCallSummary,
  type ToolStatus,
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

const summaryOf = (name: string, args?: unknown, cwd?: string, command?: string): ToolCallSummary =>
  toolCallSummary({ name, ...(args === undefined ? {} : { args: JSON.stringify(args) }), ...(command === undefined ? {} : { command }), ...(cwd === undefined ? {} : { cwd }) });

test("file tools split filename and relative directory, hover keeps raw path", () => {
  const s = summaryOf("read", { file_path: "/repo/src/client/App.tsx" }, "/repo");
  assert.equal(s.verb, "读取");
  assert.equal(s.primary, "App.tsx");
  assert.equal(s.secondary, "src/client");
  assert.equal(s.text, "读取 App.tsx · src/client");
  assert.equal(s.title, "/repo/src/client/App.tsx");
  assert.equal(s.category, "read");
  const outside = summaryOf("read", { file_path: "/elsewhere/a.ts" }, "/repo");
  assert.equal(outside.primary, "a.ts");
  assert.equal(outside.secondary, "/elsewhere");
  const noCwd = summaryOf("read", { file_path: "/repo/src/a.ts" });
  assert.equal(noCwd.primary, "a.ts");
  assert.equal(noCwd.secondary, "/repo/src");
  const dir = summaryOf("read", { file_path: "/repo/src/" }, "/repo");
  assert.equal(dir.primary, "src/");
  assert.equal(dir.text, "读取 src/");
});

test("str_replace_editor view reads, other commands edit", () => {
  const view = summaryOf("str_replace_editor", { command: "view", path: "/repo/a.md" }, "/repo");
  assert.equal(view.text, "读取 a.md");
  assert.equal(view.category, "read");
  const create = summaryOf("str_replace_editor", { command: "create", path: "/repo/a.md" }, "/repo");
  assert.equal(create.text, "修改 a.md");
  assert.equal(create.category, "edit");
});

test("missing fields and bad JSON fall back without 正在 prefix", () => {
  assert.equal(summaryOf("read").text, "读取文件 · read");
  assert.equal(summaryOf("write").text, "修改文件 · write");
  assert.equal(summaryOf("str_replace_editor", { command: "view" }).text, "读取文件 · str_replace_editor");
  assert.equal(summaryOf("grep").text, "搜索内容 · grep");
  assert.equal(summaryOf("bash").text, "运行命令 · bash");
  assert.equal(summaryOf("web_fetch").text, "读取网页 · web_fetch");
  assert.equal(summaryOf("screenshot").text, "获取截图 · screenshot");
  assert.equal(summaryOf("kb_search").text, "检索知识库");
  assert.equal(summaryOf("kb_list_docs").text, "列出知识库文档");
  assert.equal(summaryOf("kb_read_chunk").text, "读取知识库切片");
  assert.equal(summaryOf("kb_read_wiki").text, "读取知识视图");
  assert.equal(summaryOf("git_status").text, "查看 Git 状态");
  assert.equal(summaryOf("git_diff").text, "查看 Git 差异");
  assert.equal(summaryOf("git_branch").text, "列出 Git 分支");
  assert.equal(summaryOf("git_checkout").text, "切换 Git 引用 · git_checkout");
  assert.equal(summaryOf("git_commit").text, "提交 Git 变更 · git_commit");
  assert.equal(summaryOf("git_push").text, "推送 Git 分支");
  assert.equal(summaryOf("skill").text, "执行技能");
  assert.equal(summaryOf("subagent").text, "调用子代理");
  assert.equal(summaryOf("expert_team_dispatch").text, "派发专家团任务");
  assert.equal(summaryOf("call_host_tool").text, "调用宿主工具");
  assert.equal(summaryOf("propose_plan").text, "拟定计划");
  assert.equal(summaryOf("exit_plan_mode").text, "提交计划评审");
  assert.equal(summaryOf("request_input").text, "请求补充信息");
  assert.equal(summaryOf("get_goal").text, "查询目标");
  assert.equal(summaryOf("create_goal").text, "创建目标");
  assert.equal(summaryOf("update_goal").text, "更新目标");
  assert.equal(summaryOf("todo_write").text, "更新待办");
  assert.equal(summaryOf("future_tool", { a: 1 }).text, "执行工具 · future_tool");
  assert.equal(toolCallSummary({ name: "write", args: '{"content":"超长残缺' }).text, "修改文件 · write");
});

test("command, search, web, knowledge and git summaries", () => {
  assert.equal(summaryOf("bash", { command: "pnpm test" }).text, "运行 pnpm test");
  assert.equal(summaryOf("grep", { pattern: "TODO", path: "/repo/src" }, "/repo").text, "搜索 TODO · src");
  assert.equal(summaryOf("web_fetch", { url: "http://user:pass@host/p?q=1" }).text, "读取网页 http://host/p?q=1");
  assert.equal(summaryOf("web_fetch", { url: "http://user:pass@host/p?q=1" }).title, "http://host/p?q=1");
  assert.equal(summaryOf("screenshot", { url: "http://h/p" }).text, "获取截图 http://h/p");
  assert.equal(summaryOf("kb_search", { query: "净值" }).text, "检索知识库 净值");
  assert.equal(summaryOf("kb_list_docs", { query: "报告" }).text, "列出知识库文档 报告");
  assert.equal(summaryOf("kb_read_chunk", { ordinal: 2, docId: "d1" }).text, "读取知识切片 第 3 片 · d1");
  assert.equal(summaryOf("kb_read_chunk", { docId: "d1" }).text, "读取知识切片 d1");
  assert.equal(summaryOf("kb_read_wiki", { path: "modules/a.md" }).text, "读取知识视图 modules/a.md");
  assert.equal(summaryOf("git_diff", { path: "/repo/src/a.ts" }, "/repo").text, "查看 Git 差异 a.ts · src");
  assert.equal(summaryOf("git_branch", { name: "feat/x" }).text, "创建 Git 分支 feat/x");
  assert.equal(summaryOf("git_checkout", { ref: "main" }).text, "切换 Git 引用 main");
  assert.equal(summaryOf("git_commit", { message: "fix: a" }).text, "提交 Git 变更 fix: a");
  assert.equal(summaryOf("git_push", { remote: "origin", branch: "main" }).text, "推送 Git 分支 origin main");
  assert.equal(summaryOf("git_push", { branch: "main" }).text, "推送 Git 分支 main");
  assert.equal(summaryOf("skill", { name: "pdf" }).text, "执行技能 pdf");
  assert.equal(summaryOf("subagent", { agent: "reviewer" }).text, "调用子代理 reviewer");
  assert.equal(summaryOf("expert_team_dispatch", { task: "审计" }).text, "派发专家团 审计");
  assert.equal(summaryOf("call_host_tool", { name: "reveal" }).text, "调用宿主工具 reveal");
  assert.equal(summaryOf("propose_plan", { objective: "改版" }).text, "拟定计划 改版");
  assert.equal(summaryOf("request_input", { question: "选哪个？" }).text, "请求补充信息 选哪个？");
  assert.equal(summaryOf("update_goal", { goal: "完成审计" }).text, "更新目标 完成审计");
  assert.equal(summaryOf("agent_propose", { slug: "fund" }).text, "起草智能体 fund");
  assert.equal(summaryOf("agent_commit", { name: "fund" }).text, "保存智能体 fund");
  assert.equal(summaryOf("agent_http", { url: "http://u:p@h/api" }).text, "请求智能体接口 http://h/api");
  assert.equal(summaryOf("agent_skill_run", { name: "audit" }).text, "运行智能体技能 audit");
  assert.equal(summaryOf("skill_propose", { name: "report" }).text, "起草技能 report");
  assert.equal(summaryOf("skill_commit", { slug: "report" }).text, "保存技能 report");
});

test("mcp three-segment names format; malformed falls back", () => {
  assert.equal(summaryOf("mcp__server__tool").text, "调用 server · tool");
  assert.equal(summaryOf("mcp__server__tool").category, "other");
  assert.equal(summaryOf("mcp__bad").text, "执行工具 · mcp__bad");
  assert.equal(summaryOf("mcp____tool").text, "执行工具 · mcp____tool");
});

test("summaryFields win over args; client fallback parses short args; 200-char cap", () => {
  const withFields = toolCallSummary({ name: "write", args: '{"content":"截断残缺', summaryFields: { path: "/repo/src/a.ts" }, cwd: "/repo" });
  assert.equal(withFields.text, "修改 a.ts · src");
  const fallback = toolCallSummary({ name: "read", args: '{"file_path":"/repo/b.md"}', cwd: "/repo" });
  assert.equal(fallback.text, "读取 b.md");
  const long = summaryOf("bash", { command: "c".repeat(300) });
  assert.equal(long.text.length, 201);
  assert.equal(long.text.endsWith("…"), true);
  const home = toolCallSummary({ name: "read", args: '{"file_path":"/Users/a/repo/f.ts"}', cwd: "/Users/a/repo", home: "/Users/a" });
  assert.equal(home.text, "读取 f.ts");
});

test("home undefined never abbreviates (M-4)", () => {
  const s = toolCallSummary({ name: "read", args: '{"file_path":"/Users/a/elsewhere/f.ts"}', cwd: "/repo" });
  assert.equal(s.secondary, "/Users/a/elsewhere");
});

test("toolBoardTitle single normal and abnormal", () => {
  const read: ToolCallSummary = { verb: "读取", primary: "a.md", text: "读取 a.md", category: "read" };
  const single = (status: ToolStatus) => toolBoardTitle({ count: 1, status, tools: [{ status, summary: read }] });
  assert.equal(single("running"), "读取 a.md");
  assert.equal(single("done"), "读取 a.md");
  assert.equal(single("failed"), "失败 · 读取 a.md");
  assert.equal(single("interrupted"), "已中断 · 读取 a.md");
  assert.equal(single("unconfirmed"), "状态未确认 · 读取 a.md");
  assert.equal(single("resultMissing"), "结果未记录 · 读取 a.md");
});

test("toolBoardTitle multi running shows last running summary and progress", () => {
  const a: ToolCallSummary = { verb: "读取", primary: "a.md", text: "读取 a.md", category: "read" };
  const b: ToolCallSummary = { verb: "读取", primary: "b.md", text: "读取 b.md", category: "read" };
  const title = toolBoardTitle({
    count: 3,
    status: "running",
    tools: [
      { status: "done", summary: a },
      { status: "running", summary: b },
      { status: "running", summary: a },
    ],
  });
  assert.equal(title, "读取 a.md（1/3）");
});

test("toolBoardTitle multi settled aggregates eight categories in fixed order", () => {
  const mk = (category: ToolCallSummary["category"], text: string): { status: ToolStatus; summary: ToolCallSummary } => ({
    status: "done",
    summary: { verb: text, text, category },
  });
  const tools = [
    mk("other", "执行技能"), mk("web", "读取网页"), mk("git", "查看 Git 状态"),
    mk("knowledge", "检索知识库"), mk("command", "运行命令"), mk("edit", "修改文件"),
    mk("search", "搜索内容"), mk("read", "读取文件"), mk("read", "读取文件"),
  ];
  assert.equal(toolBoardTitle({ count: tools.length, status: "done", tools }),
    "读取 2 个文件，搜索 1 次，修改 1 个文件，运行 1 条命令，知识库 1 次，Git 操作 1 次，网页 1 次，其他 1 项");
  assert.equal(toolBoardTitle({ count: tools.length, status: "failed", tools }).startsWith("含失败 · "), true);
  assert.equal(toolBoardTitle({ count: tools.length, status: "interrupted", tools }).startsWith("已中断 · "), true);
  assert.equal(toolBoardTitle({ count: tools.length, status: "unconfirmed", tools }).startsWith("状态未确认 · "), true);
  assert.equal(toolBoardTitle({ count: tools.length, status: "resultMissing", tools }).startsWith("结果未记录 · "), true);
  assert.equal(aggregateCategoryCounts([]), "");
});

test("announcement map is path-independent", () => {
  assert.deepEqual(ANNOUNCEMENT_TEXT, {
    running: "工具执行中", done: "工具已完成", failed: "工具含失败调用",
    interrupted: "工具已中断", unconfirmed: "工具状态未确认", resultMissing: "工具结果未记录",
  });
});

test("result_present summary ignores summaryFields and args", () => {
  const s = toolCallSummary({
    name: "result_present",
    summaryFields: { path: "/secret", target: "secret" },
    args: '{"content":"x"}',
  });
  assert.equal(s.text, "执行工具 · result_present");
  assert.equal(s.title, undefined);
  assert.equal(s.primary, undefined);
  assert.equal(s.secondary, "result_present");
});

test("kb_read_chunk handles ordinal 0 with and without docId", () => {
  assert.equal(summaryOf("kb_read_chunk", { ordinal: 0, docId: "d1" }).text, "读取知识切片 第 1 片 · d1");
  assert.equal(summaryOf("kb_read_chunk", { ordinal: 0 }).text, "读取知识库切片");
});

test("toolBoardTitle with empty tools avoids doubled status text and 0/0", () => {
  assert.equal(toolBoardTitle({ count: 1, status: "failed", tools: [] }), "含失败调用");
  assert.equal(toolBoardTitle({ count: 2, status: "failed", tools: [] }), "含失败调用");
  assert.equal(toolBoardTitle({ count: 2, status: "running", tools: [] }), "执行中");
});

test("toolCallSummary defensively strips URL userinfo from pre-populated summaryFields.target", () => {
  const raw = "http://user:pass@host/p?q=1#f";
  for (const [name, verb] of [
    ["web_fetch", "读取网页"],
    ["screenshot", "获取截图"],
    ["agent_http", "请求智能体接口"],
  ] as const) {
    const s = toolCallSummary({ name, summaryFields: { target: raw } });
    assert.equal(s.text, `${verb} http://host/p?q=1#f`);
    assert.equal(s.title, "http://host/p?q=1#f");
    const clean = `https://example.com/${"a".repeat(180)}…`;
    const kept = toolCallSummary({ name, summaryFields: { target: clean } });
    assert.equal(kept.title, clean);
  }
});
