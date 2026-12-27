# 思考与工具披露行改版（方案二）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按规格把 HuaAnWork 主对话、右栏「进度」、只读历史详情的思考/工具展示一步到位改为无框幽灵披露行 + 左侧导轨 + 单工具一层扁平 + 主对话过程组折叠（D8 方案 A），并在宿主 200 字截断前提取轻量摘要字段。

**Architecture:** 扁平 `ChatItem[]` 唯一事实来源不变；新增零依赖纯模块 `logic/toolSummary.ts`（宿主桥/历史解析/客户端三处共用）提取 `summaryFields` 并产出结构化摘要与看板标题；`logic/thinkingPanel.ts` 新增统一收尾判定 `resolveThinkingContext`（D9 有意变更）；`logic/processGroup.ts` 在 `projectToolPanels` 之上做纯投影分组（D11 行附带回合身份）；`logic/historyPairing.ts` 抽出两条历史链路共用配对核心。组件层重写 `ThinkingPanel` / `ToolPanel` / `HistoryDetailPane`，新增 `ProcessGroup`；样式全部走冷中性 token。

**Tech Stack:** TypeScript（双 tsconfig 严格编译）、React 18（`@types/react ^18`，jsdom 组件测试）、Vitest、Electron 渲染器（vite 客户端 bundle，`@deepseek-ai/*` 外部化）、CDP 验收脚本（Node mjs）。

**Spec:** `docs/superpowers/specs/2026-12-26-thinking-tool-disclosure-design.md`（下称「规格」；评审校准见同目录 `2026-12-26-thinking-tool-disclosure-spec-review.md`）。执行者必须同时读规格与本计划；本计划引用的 § 编号均指规格。

## Global Constraints

- 交付边界：只改 `dsh-plugin-huaanwork/` 的源码、测试、验收脚本与样式；不改工具执行语义、审批门禁、磁盘 JSONL 会话日志格式；**绝不改 `deepseek-harness/` 子模块**（规格头部交付边界）。`docs/evidence/` 与本计划/规格文档的提交属仓库验收与评审惯例，**不属于产品源码边界**（N-4），单独显式 `git add`。
- 分支 `feat/cool-neutral-palette`；源码基线 `ac8cd9cd7b`（当前 HEAD `4ccbaf44b9` 仅文档）。**开工前先将未提交的规格文档修订与本计划/评审文档单独提交，保持工作树源码基线干净。** 每个 Task 结束提交一次；禁止把子模块 pin 变更混入本波。
- `logic/toolSummary.ts` **禁止导入任何 `@deepseek-ai/*` 或 `node:*` 模块**（vite 客户端外部化 + Loader 仅注册有限 PLATFORM_MODULES，误引渲染器启动即崩）；路径助手内聚实现（规格 §3.2）。
- `toolSummary.ts` 同时满足 `tsconfig.json`（`exactOptionalPropertyTypes: true`、`noUncheckedIndexedAccess: true`，经宿主 bridge/session-view 传递编译）与 `tsconfig.client.json`：构造可选属性对象时**省略值为 undefined 的键**，严禁 `{ path: maybeUndefined }`；索引访问必须判空。
- 六态语义与聚合优先级不变：`running > failed > interrupted > unconfirmed > resultMissing > done`（规格 §3.1）。
- `RESULT_PRESENT_TOOL`（`result_present`）严格不提取 `args` / `command` / `summaryFields`（规格 §3.2、§9）。
- URL 脱敏只剥 userinfo（D10）：`new URL` 解析契约，`origin === "null"` 原样保留，解析失败原样保留，保留 query/fragment；不做命令行 token 猜测（规格 §3.2 规则 4）。
- `home` 本波三处界面一律传 `undefined`（不做 `~` 缩写）；`abbreviateHomeDisplayPath` 仅在显式提供 POSIX home 时执行（规格 §5.3.2，M-4）。
- cwd 来源复用 `lookupSessionCwd(sessionId, sessions, sessionCwdRef.current)`（ref，非响应式）→ 标签绑定项目 `root` → 当前 `workspace` → `undefined`；**不虚构 `session.send` 返回 cwd**（规格 §5.3.2，R4-I6）。
- 所有回退文案**不带「正在」前缀**；`toolDescription(name)` 既有导出保持兼容（`turnStatus` 等仍用进行态短语）（规格 §5.3）。
- `shouldRenderThinking` 谓词保持 `thought.trim().length > 0`（R4-M6）；`thinkingPreview` 与直播切行共用 splitter `/\r?\n/`（R4-M7）。
- D8 方案 A：过程组只在 `segmentFinal === true` 或同回合后续**任意位置**出现 `ask`/`input`/`agent-confirm`/`skill-confirm`/`skill-success` 时收拢；旁白/attachment/artifact*/todo/note/运行卡只断开序列不触发收拢（规格 §6.3）。
- D9 有意行为变更：工具/待办/审批/子代理/确认卡一出现即结束思考，中断自动收起；旧 `hasAssistantTextAfter`/旧 `thinkingChrome` 契约退役并迁移旧测试（规格 §4.3 迁移清单）。
- D11：`ToolPanelRow` 两种行都附带 `userId?: number` 与 `segmentFinal: boolean`；`groupProcessRows` 不重算回合边界；`selectProgressPanelModel` 输入契约不变（规格 §3.5）。
- 思考 live 重算必须扫**原始 items**（非 contentView），governing-user 向前找最近**已启动** user（跳过 `queueItemId`/`sendRejected`/`notStarted`）（规格 §3.5，R4-I1/I4）。
- `contentRevision` 只由改写转录内容的事件递增；纯开合（`withThinkingToggle`/`withToolPanelToggle`/`withProcessGroupToggle`）、过程组收拢（纯投影）、不改转录文本的纯状态更新**不递增**（规格 §4.4，R4-I8）。
- 样式只用 `2026-12-26-cool-neutral-palette-design.md` 已落地 token，不引入新色值；披露文字节点**严禁 `opacity < 1`**；工具面板 CSS 段保持无裸 hex（既有测试断言）；每次改 `styles.css` 后运行 `corepack yarn workspace dsh-plugin-huaanwork gen:styles`（规格 §8、§3.3）。
- 参数/结果/思考全部 React 文本节点渲染，禁止 `dangerouslySetInnerHTML`；剪贴板失败静默（规格 §9）。
- 门禁：`gen:styles` 新鲜度、`corepack yarn typecheck`、`corepack yarn test`、合并前 `corepack yarn check`（规格 §10.2）。Windows 真机本波不作为关闭条件（规格 §10.3）。
- 单文件测试迭代命令（仓库根）：`corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/<file>.spec.ts`；组件测试文件首行 `// @vitest-environment jsdom`。
- 不得并行运行两个含 AA 的门禁（AGENTS.md 已知债务：AA Host 服务冲突）。

## File Structure

**新建（源码）：**
- `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolSummary.ts` — 零依赖纯模块：六态/类别/摘要类型、路径助手、URL 脱敏、`extractToolSummaryFields`、`toolCallSummary`、`toolBoardTitle`、`aggregateCategoryCounts`、状态词/播报映射。
- `dsh-plugin-huaanwork/src/client-huaanwork/logic/processGroup.ts` — `groupProcessRows`、`processGroupTitle`、`withProcessGroupToggle`、`ProcessGroupRow`/`MainChatRow` 类型。
- `dsh-plugin-huaanwork/src/client-huaanwork/logic/historyPairing.ts` — `pairSessionDetailRecords`（共用核心）、`pairHistoryDetailRecords`（详情页投影）、`PairedRow`/`PairingResult`/`HistoryDetailRow`。
- `dsh-plugin-huaanwork/src/client-huaanwork/logic/chatScroll.ts` — 粘底/跟随判定纯函数（Task 5）+ `useChatScrollFollow` 滚动控制器 hook（Task 10，I-3）。
- `dsh-plugin-huaanwork/src/client-huaanwork/ProcessGroup.tsx` — 过程组折叠行组件。

**新建（测试）：**
- `tests/client-huaanwork/toolSummary.spec.ts`、`processGroup.spec.ts`、`ProcessGroupComponent.spec.ts`、`historyPairing.spec.ts`、`ThinkingPanelComponent.spec.ts`、`HistoryDetailPane.spec.ts`、`chatScroll.spec.ts`、`chatScrollFollow.spec.tsx`（均在 `dsh-plugin-huaanwork/` 下）。

**修改（源码）：**
- `src/huaanwork-guardrails/bridge.ts` — 本地 `RpcEvent` `tool/start` 增 `summaryFields`；`startDetail` 截断前提取。
- `src/huaanwork-host/session-view.ts` — `detailRecords` `tool/call` 截断前提取 `summaryFields`。
- `src/client-huaanwork/rpc-types.ts` — `RpcEvent` `tool/start` 与 `SessionDetailRecord` `tool-call` 增 `summaryFields`。
- `src/client-huaanwork/logic/toolPanel.ts` — `ToolPanelCard.summaryFields`、`ToolEntryView.summary`、`options.cwd`、D11 行身份、新默认展开、`toolBoardTitle` 接线、`ToolEntryStatus` 改为 `toolSummary.ts` 的 `ToolStatus` 别名。
- `src/client-huaanwork/logic/thinkingPanel.ts` — `thinkingPreview`、`resolveThinkingContext`、`ThinkingContextItem`、`thinkingChrome` 新契约；退役 `hasAssistantTextAfter`。
- `src/client-huaanwork/logic/sessionChannel.ts` — `HistoryChatItem` tool 增 `summaryFields`；`historyItemsFromRecords` 改调共用核心。
- `src/client-huaanwork/ThinkingPanel.tsx`、`ToolPanel.tsx`、`HistoryDetailPane.tsx` — 组件重写。
- `src/client-huaanwork/App.tsx` — `ChatItem`/`ToolCard` 字段、事件映射透传、`historyToChatItems`、渲染循环改 `MainChatRow`、`ChatRow` props、cwd 接线、`toggleProcessGroup`、滚动改造与 `contentRevision`。
- `src/client-huaanwork/styles.css` + `styles.generated.ts`（gen:styles 产物）。

**修改（测试/脚本）：**
- `tests/client-huaanwork/toolPanel.spec.ts`、`thinkingPanel.spec.ts`、`ToolPanelComponent.spec.ts`、`ProgressPanelComponent.spec.ts`、`sessionChannel.spec.ts`、`appWiring.spec.ts`（growth 标记新用例）。
- `tests/huaanwork-guardrails/bridge.spec.ts`（deepEqual 迁移 + summaryFields 新用例）。
- `scripts/huaanwork-accept-per-step-board.mjs`、`scripts/huaanwork-accept-progress-sidebar.mjs`。

**任务依赖顺序：** 线性顺序 `1→2→3→4→5→6→7→8→9→10→11→12` 与三波次（`波 1: 1→2→3→4→7` / `波 2: 5→6→8→9` / `波 3: 10→11→12`，见 Self-Review §6）均拓扑等价；按三波次推进并在波末设评审检查点。Task 1/2 是纯模块无消费方；Task 3 宿主侧新字段客户端暂忽略；Task 4 起逐步接线，每个 Task 结束时全仓 typecheck+test 必须绿。

---

### Task 1: toolSummary.ts — 类型、路径助手、URL 脱敏、截断前字段提取

**Files:**
- Create: `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolSummary.ts`
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/toolSummary.spec.ts`

**Interfaces:**
- Consumes: `parseToolArguments`、`TOOL_LABEL_MAX_CHARS`（`./commandOutcome.ts`，零依赖纯模块，已有）。
- Produces（后续任务依赖的精确签名）:
  - `export type ToolStatus = "running" | "done" | "failed" | "interrupted" | "unconfirmed" | "resultMissing"`
  - `export type ToolCategory = "read" | "search" | "edit" | "command" | "knowledge" | "git" | "web" | "other"`
  - `export type ToolSummaryFields = { path?: string; secondary?: string; target?: string; subcommand?: string; ordinal?: number }`
  - `export function splitDisplayPath(displayPath: string): { directory: string; name: string }`
  - `export function relativizeDisplayPath(rawPath: string, cwd: string | undefined): string`
  - `export function abbreviateHomeDisplayPath(displayPath: string, home: string | undefined): string`
  - `export function stripUrlUserinfo(raw: string): string`
  - `export function extractToolSummaryFields(name: string, rawArguments: unknown, command?: string): ToolSummaryFields | undefined`

- [ ] **Step 1: 写失败测试**

创建 `tests/client-huaanwork/toolSummary.spec.ts`：

```ts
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
```

- [ ] **Step 2: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/toolSummary.spec.ts`
Expected: FAIL（模块不存在 / 导出未定义）。

- [ ] **Step 3: 实现 toolSummary.ts 第一部分**

创建 `src/client-huaanwork/logic/toolSummary.ts`（本任务只写以下内容；Task 2 追加摘要映射）：

```ts
/**
 * 工具摘要唯一纯模块：宿主实时桥、历史解析与客户端三处界面共用。
 * 零依赖硬约束（规格 §3.2）：禁止 @deepseek-ai/* 与 node:*——vite 客户端把
 * @deepseek-ai/* 外部化为 require，Loader 未注册的工具包会在渲染器启动即崩。
 * 同时受 tsconfig.json（exactOptionalPropertyTypes/noUncheckedIndexedAccess）
 * 与 tsconfig.client.json 编译：可选属性一律省略 undefined 键。
 */
import { parseToolArguments, TOOL_LABEL_MAX_CHARS } from "./commandOutcome.ts";

export type ToolStatus = "running" | "done" | "failed" | "interrupted" | "unconfirmed" | "resultMissing";

export type ToolCategory = "read" | "search" | "edit" | "command" | "knowledge" | "git" | "web" | "other";

export type ToolSummaryFields = {
  /** 文件或目录原始路径（单行化）；超 1024 字符保留尾部（保住 basename，M-5）。 */
  path?: string;
  /** 次要路径或补充上下文（搜索目录、docId），最长 200 字符。 */
  secondary?: string;
  /** 非路径主目标（命令、pattern、URL、query 等），最长 200 字符。 */
  target?: string;
  /** 工具子动作（str_replace_editor 的 command），最长 64 字符。 */
  subcommand?: string;
  /** 0 基切片序号（仅非负安全整数写入）。 */
  ordinal?: number;
};

/** 与 huaanwork-guardrails/result-artifact-tools.ts、sessionChannel.ts 同名常量保持同步。 */
const RESULT_PRESENT_TOOL = "result_present";

const FIELD_MAX_CHARS = TOOL_LABEL_MAX_CHARS;
const SUBCOMMAND_MAX_CHARS = 64;
const PATH_MAX_CHARS = 1024;

function isAbsolutePath(p: string): boolean {
  return p.startsWith("/") || p.startsWith("\\") || /^[A-Za-z]:[/\\]/.test(p);
}

/** 仅当同为绝对路径且 rawPath 以 cwd+分隔符为前缀（或等于 cwd）时剥离；否则原样（R4-M2）。 */
export function relativizeDisplayPath(rawPath: string, cwd: string | undefined): string {
  if (typeof cwd !== "string" || cwd.length === 0) return rawPath;
  if (!isAbsolutePath(rawPath) || !isAbsolutePath(cwd)) return rawPath;
  const sep = cwd.includes("\\") ? "\\" : "/";
  const base = cwd.endsWith(sep) ? cwd.slice(0, -1) : cwd;
  if (rawPath === base || rawPath === cwd) return ".";
  const prefix = base + sep;
  if (rawPath.startsWith(prefix)) return rawPath.slice(prefix.length);
  return rawPath;
}

/** 仅显式提供 POSIX home 时缩写；本波三处界面传 undefined（M-4）。 */
export function abbreviateHomeDisplayPath(displayPath: string, home: string | undefined): string {
  if (typeof home !== "string" || !home.startsWith("/")) return displayPath;
  const base = home.endsWith("/") ? home.slice(0, -1) : home;
  if (displayPath === base) return "~";
  if (displayPath.startsWith(`${base}/`)) return `~${displayPath.slice(base.length)}`;
  return displayPath;
}

/** 最后一个分隔符之后为 name、之前为 directory；尾分隔符目录 name 为空。 */
export function splitDisplayPath(displayPath: string): { directory: string; name: string } {
  for (let i = displayPath.length - 1; i >= 0; i -= 1) {
    const ch = displayPath[i];
    if (ch === "/" || ch === "\\") return { directory: displayPath.slice(0, i), name: displayPath.slice(i + 1) };
  }
  return { directory: "", name: displayPath };
}

/** D10/R4-I7：new URL 解析契约剥 userinfo；opaque origin 与解析失败原样保留。 */
export function stripUrlUserinfo(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    if (!raw.startsWith("//")) return raw;
    try {
      url = new URL(raw, "http://localhost");
    } catch {
      return raw;
    }
  }
  if (url.origin === "null") return raw;
  if (url.username === "" && url.password === "") return raw;
  return `${url.origin}${url.pathname}${url.search}${url.hash}`;
}

function flatValue(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const flat = value.replace(/\s+/g, " ").trim();
  if (!flat) return undefined;
  return flat.length <= max ? flat : `${flat.slice(0, max)}…`;
}

function pathValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const flat = value.replace(/\s+/g, " ").trim();
  if (!flat) return undefined;
  return flat.length <= PATH_MAX_CHARS ? flat : flat.slice(flat.length - PATH_MAX_CHARS);
}

function urlValue(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  return flatValue(stripUrlUserinfo(value.trim()), FIELD_MAX_CHARS);
}

/** 截断前提取（规格 §3.2）：在 formatToolArguments 200 字截断之前从原始参数取轻量字段。 */
export function extractToolSummaryFields(name: string, rawArguments: unknown, command?: string): ToolSummaryFields | undefined {
  if (name === RESULT_PRESENT_TOOL) return undefined;
  const parsed = parseToolArguments(rawArguments);
  const args: Record<string, unknown> =
    parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  const fields: ToolSummaryFields = {};
  const pickPath = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = pathValue(args[key]);
      if (value !== undefined) return value;
    }
    return undefined;
  };
  const pickTarget = (...keys: string[]): string | undefined => {
    for (const key of keys) {
      const value = flatValue(args[key], FIELD_MAX_CHARS);
      if (value !== undefined) return value;
    }
    return undefined;
  };
  const setPath = (...keys: string[]): void => {
    const value = pickPath(...keys);
    if (value !== undefined) fields.path = value;
  };
  const setTarget = (...keys: string[]): void => {
    const value = pickTarget(...keys);
    if (value !== undefined) fields.target = value;
  };
  switch (name) {
    case "read":
    case "read_file":
      setPath("file_path", "path", "file");
      break;
    case "str_replace_editor": {
      setPath("path", "file_path");
      const sub = flatValue(args["command"], SUBCOMMAND_MAX_CHARS);
      if (sub !== undefined) fields.subcommand = sub;
      break;
    }
    case "edit":
    case "write":
      setPath("file_path", "path", "file");
      break;
    case "glob":
    case "grep": {
      setTarget("pattern", "query");
      const secondary = pathValue(args["path"]);
      if (secondary !== undefined) fields.secondary = secondary;
      break;
    }
    case "bash":
    case "pwsh": {
      const value = flatValue(command, FIELD_MAX_CHARS) ?? pickTarget("command", "cmd");
      if (value !== undefined) fields.target = value;
      break;
    }
    case "web_fetch":
    case "screenshot": {
      const value = urlValue(args["url"]);
      if (value !== undefined) fields.target = value;
      break;
    }
    case "kb_search":
      setTarget("query");
      break;
    case "kb_list_docs":
      setTarget("query");
      break;
    case "kb_read_chunk": {
      const ordinal = args["ordinal"];
      if (typeof ordinal === "number" && Number.isSafeInteger(ordinal) && ordinal >= 0) fields.ordinal = ordinal;
      const docId = flatValue(args["docId"], FIELD_MAX_CHARS);
      if (docId !== undefined) fields.secondary = docId;
      break;
    }
    case "kb_read_wiki":
      setTarget("path");
      break;
    case "git_diff":
      setPath("path");
      break;
    case "git_branch":
      setTarget("name");
      break;
    case "git_checkout":
      setTarget("ref");
      break;
    case "git_commit":
      setTarget("message");
      break;
    case "git_push": {
      const parts = [args["remote"], args["branch"]].filter((part): part is string => typeof part === "string" && part.trim().length > 0);
      const value = flatValue(parts.join(" "), FIELD_MAX_CHARS);
      if (value !== undefined) fields.target = value;
      break;
    }
    case "skill":
      setTarget("name", "skill");
      break;
    case "subagent":
      setTarget("agent", "description");
      break;
    case "expert_team_dispatch":
      setTarget("task", "objective");
      break;
    case "call_host_tool":
      setTarget("name", "tool");
      break;
    case "propose_plan":
      setTarget("objective");
      break;
    case "request_input":
      setTarget("question");
      break;
    case "get_goal":
    case "create_goal":
    case "update_goal":
      setTarget("goal", "title");
      break;
    case "agent_propose":
    case "agent_commit":
      setTarget("slug", "name");
      break;
    case "agent_http": {
      const value = urlValue(args["url"]);
      if (value !== undefined) fields.target = value;
      break;
    }
    case "agent_skill_run":
      setTarget("name", "slug");
      break;
    case "skill_propose":
    case "skill_commit":
      setTarget("name", "slug");
      break;
    default:
      break;
  }
  return Object.keys(fields).length > 0 ? fields : undefined;
}
```

- [ ] **Step 4: 跑测试确认通过**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/toolSummary.spec.ts`
Expected: PASS（全部用例）。

- [ ] **Step 5: 双 tsconfig 类型检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS（此时 toolSummary 尚无宿主消费方，client tsconfig 已覆盖；Task 3 接入后宿主严格编译再验）。

- [ ] **Step 6: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/toolSummary.ts dsh-plugin-huaanwork/tests/client-huaanwork/toolSummary.spec.ts
git commit -m "feat(huaanwork): add zero-dep tool summary extraction core"
```

---

### Task 2: toolSummary.ts — 结构化摘要映射、看板标题与状态词表

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolSummary.ts`（追加）
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/toolSummary.spec.ts`（追加）

**Interfaces:**
- Consumes: Task 1 全部导出。
- Produces:
  - `export type ToolCallSummary = { verb: string; primary?: string; secondary?: string; text: string; title?: string; category: ToolCategory }`
  - `export function toolCallSummary(input: { name: string; args?: string; command?: string; summaryFields?: ToolSummaryFields; cwd?: string; home?: string }): ToolCallSummary`
  - `export function aggregateCategoryCounts(tools: readonly { summary: ToolCallSummary }[]): string`
  - `export function toolBoardTitle(panel: { count: number; status: ToolStatus; tools: readonly { status: ToolStatus; summary: ToolCallSummary }[] }): string`
  - `export const STATUS_TEXT: Record<ToolStatus, string>`（运行中/完成/失败/已中断/状态未确认/结果未记录）
  - `export const PANEL_TEXT: Record<ToolStatus, string>`（执行中/已完成/含失败调用/已中断/状态未确认/结果未记录）
  - `export const ANNOUNCEMENT_TEXT: Record<ToolStatus, string>`（工具执行中/工具已完成/工具含失败调用/工具已中断/工具状态未确认/工具结果未记录）

- [ ] **Step 1: 写失败测试（追加到 toolSummary.spec.ts）**

```ts
import {
  aggregateCategoryCounts,
  ANNOUNCEMENT_TEXT,
  toolBoardTitle,
  toolCallSummary,
  type ToolCallSummary,
  type ToolStatus,
} from "../../src/client-huaanwork/logic/toolSummary.ts";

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
```

注意：`home` 显式提供且路径已在 cwd 内时，相对化先发生（`f.ts`，无目录），`~` 缩写不改变结果；`abbreviateHomeDisplayPath` 的 `~` 行为由 Task 1 的独立用例覆盖。

- [ ] **Step 2: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/toolSummary.spec.ts`
Expected: FAIL（`toolCallSummary` 等未导出）。

- [ ] **Step 3: 实现摘要映射（追加到 toolSummary.ts）**

```ts
export type ToolCallSummary = {
  verb: string;
  primary?: string;
  secondary?: string;
  text: string;
  title?: string;
  category: ToolCategory;
};

export const STATUS_TEXT: Record<ToolStatus, string> = {
  running: "运行中", done: "完成", failed: "失败",
  interrupted: "已中断", unconfirmed: "状态未确认", resultMissing: "结果未记录",
};

export const PANEL_TEXT: Record<ToolStatus, string> = {
  running: "执行中", done: "已完成", failed: "含失败调用",
  interrupted: "已中断", unconfirmed: "状态未确认", resultMissing: "结果未记录",
};

export const ANNOUNCEMENT_TEXT: Record<ToolStatus, string> = {
  running: "工具执行中", done: "工具已完成", failed: "工具含失败调用",
  interrupted: "工具已中断", unconfirmed: "工具状态未确认", resultMissing: "工具结果未记录",
};

const BOARD_PREFIX: Record<ToolStatus, string> = {
  running: "", done: "", failed: "含失败", interrupted: "已中断",
  unconfirmed: "状态未确认", resultMissing: "结果未记录",
};

function capText(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= TOOL_LABEL_MAX_CHARS ? flat : `${flat.slice(0, TOOL_LABEL_MAX_CHARS)}…`;
}

function assemble(verb: string, primary: string | undefined, secondary: string | undefined): string {
  const head = primary === undefined ? verb : `${verb} ${primary}`;
  return capText(secondary === undefined ? head : `${head} · ${secondary}`);
}

/** 缺字段/未识别工具回退：工具名放 secondary（弱化展示且自然产出 `${verb} · ${name}`，规格 §5.3）。 */
function fallbackSummary(verb: string, name: string, category: ToolCategory): ToolCallSummary {
  return { verb, secondary: name, text: assemble(verb, undefined, name), category };
}

function simple(verb: string, category: ToolCategory, target: string | undefined, fallbackVerb: string | undefined, name: string): ToolCallSummary {
  if (target !== undefined) {
    return { verb, primary: target, text: assemble(verb, target, undefined), category };
  }
  if (fallbackVerb !== undefined) {
    return fallbackSummary(fallbackVerb, name, category);
  }
  return { verb, text: assemble(verb, undefined, undefined), category };
}

function displayPathOf(rawPath: string, cwd: string | undefined, home: string | undefined): string {
  const relative = relativizeDisplayPath(rawPath, cwd);
  return home === undefined ? relative : abbreviateHomeDisplayPath(relative, home);
}

function pathSummary(
  verb: string,
  category: ToolCategory,
  rawPath: string | undefined,
  fallbackVerb: string,
  name: string,
  cwd: string | undefined,
  home: string | undefined,
): ToolCallSummary {
  if (rawPath === undefined) {
    return fallbackSummary(fallbackVerb, name, category);
  }
  const displayPath = displayPathOf(rawPath, cwd, home);
  const { directory, name: fileName } = splitDisplayPath(displayPath);
  const dir = directory.replace(/[/\\]$/, "");
  const primary = fileName || displayPath;
  // 目录条目（name 为空）primary 已含完整 displayPath，抑制冗余 secondary（避免「读取 src/ · src」）。
  const secondary = fileName === "" ? undefined : (dir || undefined);
  return {
    verb,
    primary,
    ...(secondary === undefined ? {} : { secondary }),
    text: assemble(verb, primary, secondary),
    title: rawPath,
    category,
  };
}

const CATEGORY_ORDER: ReadonlyArray<{ category: ToolCategory; label: (n: number) => string }> = [
  { category: "read", label: (n) => `读取 ${n} 个文件` },
  { category: "search", label: (n) => `搜索 ${n} 次` },
  { category: "edit", label: (n) => `修改 ${n} 个文件` },
  { category: "command", label: (n) => `运行 ${n} 条命令` },
  { category: "knowledge", label: (n) => `知识库 ${n} 次` },
  { category: "git", label: (n) => `Git 操作 ${n} 次` },
  { category: "web", label: (n) => `网页 ${n} 次` },
  { category: "other", label: (n) => `其他 ${n} 项` },
];

export function aggregateCategoryCounts(tools: readonly { summary: ToolCallSummary }[]): string {
  const counts = new Map<ToolCategory, number>();
  for (const tool of tools) counts.set(tool.summary.category, (counts.get(tool.summary.category) ?? 0) + 1);
  return CATEGORY_ORDER.flatMap(({ category, label }) => {
    const n = counts.get(category) ?? 0;
    return n > 0 ? [label(n)] : [];
  }).join("，");
}

export function toolBoardTitle(panel: {
  count: number;
  status: ToolStatus;
  tools: readonly { status: ToolStatus; summary: ToolCallSummary }[];
}): string {
  if (panel.count === 1) {
    const text = panel.tools[0]?.summary.text ?? PANEL_TEXT[panel.status];
    return panel.status === "running" || panel.status === "done" ? text : `${STATUS_TEXT[panel.status]} · ${text}`;
  }
  if (panel.status === "running") {
    const lastRunning = [...panel.tools].reverse().find((tool) => tool.status === "running");
    const ended = panel.tools.filter((tool) => tool.status !== "running").length;
    return `${lastRunning?.summary.text ?? PANEL_TEXT.running}（${ended}/${panel.tools.length}）`;
  }
  const aggregate = aggregateCategoryCounts(panel.tools);
  const body = aggregate || PANEL_TEXT[panel.status];
  const prefix = BOARD_PREFIX[panel.status];
  return prefix ? `${prefix} · ${body}` : body;
}

export function toolCallSummary(input: {
  name: string;
  args?: string;
  command?: string;
  summaryFields?: ToolSummaryFields;
  cwd?: string;
  home?: string;
}): ToolCallSummary {
  const { name, cwd, home } = input;
  const fields = input.summaryFields ?? extractToolSummaryFields(name, parseToolArguments(input.args), input.command);
  const target = fields?.target;
  const secondaryRaw = fields?.secondary;
  const withSecondary = (verb: string, primary: string, category: ToolCategory, title?: string): ToolCallSummary => {
    const secondary = secondaryRaw === undefined ? undefined : displayPathOf(secondaryRaw, cwd, home) || undefined;
    return {
      verb,
      primary,
      ...(secondary === undefined ? {} : { secondary }),
      text: assemble(verb, primary, secondary),
      ...(title === undefined ? {} : { title }),
      category,
    };
  };
  switch (name) {
    case "read":
    case "read_file":
      return pathSummary("读取", "read", fields?.path, "读取文件", name, cwd, home);
    case "str_replace_editor":
      return fields?.subcommand === "view"
        ? pathSummary("读取", "read", fields?.path, "读取文件", name, cwd, home)
        : pathSummary("修改", "edit", fields?.path, "修改文件", name, cwd, home);
    case "edit":
    case "write":
      return pathSummary("修改", "edit", fields?.path, "修改文件", name, cwd, home);
    case "glob":
    case "grep":
      return target === undefined
        ? fallbackSummary("搜索内容", name, "search")
        : withSecondary("搜索", target, "search");
    case "bash":
    case "pwsh":
      return simple("运行", "command", target, "运行命令", name);
    case "web_fetch":
      return target === undefined
        ? fallbackSummary("读取网页", name, "web")
        : { verb: "读取网页", primary: target, text: assemble("读取网页", target, undefined), title: target, category: "web" };
    case "screenshot":
      return target === undefined
        ? fallbackSummary("获取截图", name, "web")
        : { verb: "获取截图", primary: target, text: assemble("获取截图", target, undefined), title: target, category: "web" };
    case "kb_search":
      return simple("检索知识库", "knowledge", target, undefined, name);
    case "kb_list_docs":
      return simple("列出知识库文档", "knowledge", target, undefined, name);
    case "kb_read_chunk": {
      const docId = secondaryRaw;
      if (fields?.ordinal !== undefined && docId !== undefined) {
        const primary = `第 ${fields.ordinal + 1} 片`;
        return { verb: "读取知识切片", primary, secondary: docId, text: assemble("读取知识切片", primary, docId), category: "knowledge" };
      }
      if (docId !== undefined) return { verb: "读取知识切片", primary: docId, text: assemble("读取知识切片", docId, undefined), category: "knowledge" };
      return { verb: "读取知识库切片", text: "读取知识库切片", category: "knowledge" };
    }
    case "kb_read_wiki":
      return simple("读取知识视图", "knowledge", target, undefined, name);
    case "git_status":
      return { verb: "查看 Git 状态", text: "查看 Git 状态", category: "git" };
    case "git_diff":
      return fields?.path === undefined
        ? { verb: "查看 Git 差异", text: "查看 Git 差异", category: "git" }
        : pathSummary("查看 Git 差异", "git", fields.path, "查看 Git 差异", name, cwd, home);
    case "git_branch":
      return target === undefined
        ? { verb: "列出 Git 分支", text: "列出 Git 分支", category: "git" }
        : simple("创建 Git 分支", "git", target, undefined, name);
    case "git_checkout":
      return simple("切换 Git 引用", "git", target, "切换 Git 引用", name);
    case "git_commit":
      return simple("提交 Git 变更", "git", target, "提交 Git 变更", name);
    case "git_push":
      return simple("推送 Git 分支", "git", target, undefined, name);
    case "skill":
      return simple("执行技能", "other", target, undefined, name);
    case "subagent":
      return simple("调用子代理", "other", target, undefined, name);
    case "expert_team_dispatch":
      return target === undefined
        ? { verb: "派发专家团任务", text: "派发专家团任务", category: "other" }
        : simple("派发专家团", "other", target, undefined, name);
    case "call_host_tool":
      return simple("调用宿主工具", "other", target, undefined, name);
    case "propose_plan":
      return simple("拟定计划", "other", target, undefined, name);
    case "exit_plan_mode":
      return { verb: "提交计划评审", text: "提交计划评审", category: "other" };
    case "request_input":
      return simple("请求补充信息", "other", target, undefined, name);
    case "get_goal":
      return simple("查询目标", "other", target, undefined, name);
    case "create_goal":
      return simple("创建目标", "other", target, undefined, name);
    case "update_goal":
      return simple("更新目标", "other", target, undefined, name);
    case "todo_write":
      return { verb: "更新待办", text: "更新待办", category: "other" };
    case "agent_propose":
      return simple("起草智能体", "other", target, undefined, name);
    case "agent_commit":
      return simple("保存智能体", "other", target, undefined, name);
    case "agent_http":
      return target === undefined
        ? { verb: "请求智能体接口", text: "请求智能体接口", category: "other" }
        : { verb: "请求智能体接口", primary: target, text: assemble("请求智能体接口", target, undefined), title: target, category: "other" };
    case "agent_skill_run":
      return simple("运行智能体技能", "other", target, undefined, name);
    case "skill_propose":
      return simple("起草技能", "other", target, undefined, name);
    case "skill_commit":
      return simple("保存技能", "other", target, undefined, name);
    default: {
      if (name.startsWith("mcp__")) {
        const parts = name.split("__");
        const server = parts[1];
        const tool = parts[2];
        if (parts.length === 3 && server && tool) {
          return { verb: "调用", primary: server, secondary: tool, text: assemble("调用", server, tool), category: "other" };
        }
      }
      return fallbackSummary("执行工具", name, "other");
    }
  }
}
```

实现注意：所有缺字段/未知工具回退统一经 `fallbackSummary()` 将工具名放进 `secondary`，使 `assemble(verb, undefined, name)` 输出 `${verb} · ${name}`（UI 上弱化显示工具名、不与文件名混淆）；`git_checkout`/`git_commit` 传 fallback 动词自身即产生 `切换 Git 引用 · git_checkout`。`withSecondary` 中 `displayPathOf(...) || undefined` 把空串（`.` 以外的异常）归一为缺省；搜索目录相对化后为 `.` 时保留 `.`（`||` 只吞空串）。

- [ ] **Step 4: 跑测试确认通过**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/toolSummary.spec.ts`
Expected: PASS。

- [ ] **Step 5: 全量测试 + 类型检查（确认无既有回归）**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS（新模块尚无消费方）。

- [ ] **Step 6: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/toolSummary.ts dsh-plugin-huaanwork/tests/client-huaanwork/toolSummary.spec.ts
git commit -m "feat(huaanwork): add structured tool call summaries and board titles"
```

### Task 3: 宿主截断前提取 summaryFields（bridge / rpc-types / session-view）

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-guardrails/bridge.ts`（本地 `RpcEvent` `tool/start`、`startDetail`）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts`（`RpcEvent` `tool/start`、`SessionDetailRecord` `tool-call`）
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/session-view.ts`（`detailRecords` 的 `case 'tool/call'`）
- Test: `dsh-plugin-huaanwork/tests/huaanwork-guardrails/bridge.spec.ts`、`tests/huaanwork-host/session-view.spec.ts`、`tests/client-huaanwork/sessionChannel.spec.ts`

**Interfaces:**
- Consumes: `extractToolSummaryFields(name, rawArguments, command?)`、`type ToolSummaryFields`（Task 1）。
- Produces: 线缆 `tool/start` 事件与 `tool-call` 记录上的可选 `summaryFields?: ToolSummaryFields`（客户端 **Task 4** 透传消费：`ToolCard` / 直播映射 / `historyToChatItems`）。磁盘 JSONL 格式不变。

- [ ] **Step 1: 写失败测试**

`tests/huaanwork-guardrails/bridge.spec.ts` 追加（复用既有 `createCtx`/`Execute` 夹具模式，参照 "bridge carries todo_write todos and shell commands on tool/start" 用例）：

```ts
test("tool/start carries summaryFields extracted before the 200-char args truncation", async () => {
  const { apply } = await import("../../src/huaanwork-guardrails/bridge.ts");
  const { ctx, listeners, emitted } = createCtx();
  apply(ctx as never);
  const execute = listeners["tools/execute"]?.[0] as Execute;
  const longContent = "x".repeat(400);
  await execute(
    { name: "write", callId: "w1", arguments: { content: longContent, file_path: "/repo/src/deep/App.tsx" } },
    async () => ({ isError: false, content: [{ type: "text", text: "ok" }] }),
  );
  const start = emitted.find((event) => (event as { event?: string }).event === "tool/start") as Record<string, unknown>;
  assert.deepEqual(start["summaryFields"], { path: "/repo/src/deep/App.tsx" });
  assert.equal((start["args"] as string).length, 201);
  assert.equal((start["args"] as string).endsWith("…"), true);
});
```

同文件既有四处 deepEqual 迁移（新增字段会改红，必须同批修）：
- "bridge carries todo_write todos and shell commands on tool/start, and isError on tool/end"：`starts[1]`（bash）期望对象追加 `summaryFields: { target: "pnpm test" }`；`starts[0]`（todo_write）不变（todo_write 无映射字段）。
- "bridge sends display args and always sends capped tool result text without changing execution results"：第一个 `emitted[0]`（read `{path:"a.md"}`）期望追加 `summaryFields: { path: "a.md" }`；circular 用例不变（提取不到字段）。
- parent 会话隔离回归（`bridge.spec.ts:851-863`，parent `read` `{ path: "a.md" }`）：`assert.deepEqual(emitted, ...)` 中 `tool/start` 对象追加 `summaryFields: { path: "a.md" }`。
- "result_present omits args from live tool/start events"：追加 `assert.equal("summaryFields" in start, false)`。
- "host and client tool-start unions both declare args without duplicating tool-end truncation"：循环内追加 `assert.match(source.slice(startAt, endAt), /summaryFields\?: ToolSummaryFields/);`。

`tests/huaanwork-host/session-view.spec.ts` 追加（该文件用 `toMatchObject`，既有断言不受影响）：

```ts
test("detailRecords extracts summaryFields before truncating args", () => {
  const longContent = "x".repeat(400);
  const log = [
    JSON.stringify({ type: "session", version: 1, id: "s1", createdAt: 1 }),
    JSON.stringify({ type: "tool/call", time: 2, data: { turn: 1, step: 1, callId: "w1", name: "write", arguments: JSON.stringify({ content: longContent, file_path: "/repo/src/App.tsx" }) } }),
  ].join("\n");
  const call = detailRecords(log).find((record) => record.kind === "tool-call");
  expect(call).toMatchObject({ summaryFields: { path: "/repo/src/App.tsx" } });
  expect(call && call.kind === "tool-call" ? call.args?.length : 0).toBe(201);
});
```

`tests/client-huaanwork/sessionChannel.spec.ts` 的 "result_present never becomes a history tool card and its body never reaches the client" 用例追加：`assert.equal(call && call.kind === "tool-call" ? "summaryFields" in call : true, false);`

- [ ] **Step 2: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/huaanwork-guardrails/bridge.spec.ts tests/huaanwork-host/session-view.spec.ts tests/client-huaanwork/sessionChannel.spec.ts`
Expected: FAIL（新用例缺字段；迁移后的 deepEqual 也红）。

- [ ] **Step 3: 实现三处透传**

`bridge.ts`：import 区追加 `import { extractToolSummaryFields, type ToolSummaryFields } from "../client-huaanwork/logic/toolSummary.ts";`；本地 `RpcEvent` 的 `tool/start` 成员在 `command?: string;` 后追加：

```ts
      /** 截断前提取的轻量摘要字段（规格 §3.2）；result_present 永不携带。 */
      summaryFields?: ToolSummaryFields;
```

`startDetail` 整体替换为：

```ts
function startDetail(execution: ToolExecution): Partial<Extract<RpcEvent, { event: "tool/start" }>> {
  // result_present 的参数含完整结果正文:实时 tool/start 只保留身份字段,不下发 args。
  if (execution.name === RESULT_PRESENT_TOOL) return {};
  const formattedArgs = formatToolArguments(execution.arguments);
  const args = formattedArgs === undefined ? {} : { args: formattedArgs };
  const command = shellCommandOf(execution.name, execution.arguments);
  const summaryFields = extractToolSummaryFields(execution.name, execution.arguments, command);
  const detail = {
    ...args,
    ...(command === undefined ? {} : { command }),
    ...(summaryFields === undefined ? {} : { summaryFields }),
  };
  if (execution.name === "todo_write") {
    const todos = normalizeTodoEntries(objectValue(execution.arguments).todos);
    if (todos !== undefined) return { ...detail, todos };
  }
  return detail;
}
```

`rpc-types.ts`：顶部追加 `import type { ToolSummaryFields } from "./logic/toolSummary.ts";`；`RpcEvent` `tool/start` 的 `command?: string;` 后与 `SessionDetailRecord` `tool-call` 的 `command?: string;` 后各追加 `summaryFields?: ToolSummaryFields;`（带一行注释「截断前提取的轻量摘要字段；result_present 永不携带」）。

`session-view.ts`：import 区追加 `import { extractToolSummaryFields } from '../client-huaanwork/logic/toolSummary.ts'`；`case 'tool/call'` 在 `const command = ...` 之后追加：

```ts
const summaryFields = name === RESULT_PRESENT_TOOL ? undefined : extractToolSummaryFields(name, data.arguments, command)
```

`records.push({...})` 内 `...(command !== undefined ? { command } : {}),` 之后追加 `...(summaryFields === undefined ? {} : { summaryFields }),`。

- [ ] **Step 4: 跑测试确认通过**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/huaanwork-guardrails/bridge.spec.ts tests/huaanwork-host/session-view.spec.ts tests/client-huaanwork/sessionChannel.spec.ts`
Expected: PASS。

- [ ] **Step 5: 全量类型检查 + 测试（宿主严格编译首次覆盖 toolSummary）**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS。若 `exactOptionalPropertyTypes` 报错，检查是否写了 `{ summaryFields: undefined }` 形态——必须省略键。

- [ ] **Step 6: Commit**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-guardrails/bridge.ts dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts dsh-plugin-huaanwork/src/huaanwork-host/session-view.ts dsh-plugin-huaanwork/tests/huaanwork-guardrails/bridge.spec.ts dsh-plugin-huaanwork/tests/huaanwork-host/session-view.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/sessionChannel.spec.ts
git commit -m "feat(huaanwork): extract tool summary fields before host args truncation"
```

---

### Task 4: toolPanel 投影升级 — D11 行身份、结构化摘要、新默认展开、看板标题

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`（`projectToolPanels` 调用点 cwd 接线；**`ToolCard` 增字段、直播 `tool/start` 映射与 `historyToChatItems` 三处 `summaryFields` 透传**，B-1）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/sessionChannel.ts`（仅 `HistoryChatItem` tool 增 `summaryFields` 类型，B-1 配套）
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/toolPanel.spec.ts`、`ToolPanelComponent.spec.ts`、`ProgressPanelComponent.spec.ts`、`progressPanel.spec.ts`、`appWiring.spec.ts`（透传接线测试）

**Interfaces:**
- Consumes: Task 2 的 `toolCallSummary` / `toolBoardTitle` / `STATUS_TEXT` / `PANEL_TEXT` / `ToolStatus` / `ToolCallSummary` / `ToolSummaryFields`；Task 3 线缆事件与历史记录上的 `summaryFields`。
- Produces:
  - `ToolPanelCard` 增 `summaryFields?: ToolSummaryFields`。
  - **App `ToolCard` 增 `summaryFields?: ToolSummaryFields`；直播 `tool/start` → `ToolCard` 映射与 `historyToChatItems` tool 分支拷贝该字段（早到缓冲出队走同一映射，自动保留）。**
  - `ToolEntryView` 增 `summary: ToolCallSummary`（`description` 暂留，Task 6 移除）。
  - `export type ToolEntryStatus = ToolStatus`（别名，既有 import 全部兼容）。
  - `ToolPanelRow<T>` 两种行增 `userId?: number; segmentFinal: boolean`（D11）。
  - `projectToolPanels` options 增 `cwd?: string`。
  - `ToolPanelView.title` 改为 `toolBoardTitle` 输出；`expanded` 默认改为 §5.2 新表。

- [ ] **Step 1: 写失败测试（toolPanel.spec.ts 追加）**

```ts
test("rows carry turn identity: userId and segmentFinal (D11)", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "tool", card: { key: "a", name: "read", status: "start", roundKey: 10 } },
    { id: 3, kind: "user", queueItemId: "q1" },
    { id: 4, kind: "user", sendRejected: true },
    { id: 5, kind: "user", notStarted: true },
    { id: 6, kind: "tool", card: { key: "b", name: "grep", status: "start", roundKey: 20 } },
    { id: 7, kind: "user" },
    { id: 8, kind: "tool", card: { key: "c", name: "bash", status: "start", roundKey: 30 } },
  ];
  const rows = projectToolPanels(items, {
    contentItems: content(items), connectionLost: false, turnFinalByUserId: { 1: true },
  });
  const first = rows[0];
  assert.equal(first?.kind === "item" ? first.userId : undefined, 1);
  assert.equal(first?.kind === "item" ? first.segmentFinal : undefined, true);
  const panel6 = rows.find((row) => row.kind === "panel" && row.id === 6);
  assert.equal(panel6?.kind === "panel" ? panel6.userId : undefined, 1, "unstarted users never split the turn");
  assert.equal(panel6?.kind === "panel" ? panel6.segmentFinal : undefined, true);
  const panel8 = rows.find((row) => row.kind === "panel" && row.id === 8);
  assert.equal(panel8?.kind === "panel" ? panel8.userId : undefined, 7);
  assert.equal(panel8?.kind === "panel" ? panel8.segmentFinal : undefined, false);
  const noUser = projectToolPanels([tool(2, "read")], { contentItems: [], connectionLost: false, turnFinalWithoutUser: true });
  assert.equal(noUser[0]?.kind === "panel" ? noUser[0].userId : "x", undefined);
  assert.equal(noUser[0]?.kind === "panel" ? noUser[0].segmentFinal : false, true);
});

test("single-tool panels default collapsed in every state; manual toggle wins", () => {
  for (const card of [
    { key: "1", name: "read", status: "start" as const },
    { key: "1", name: "read", status: "end" as const, hasResult: true, output: "ok" },
    { key: "1", name: "bash", status: "end" as const, hasResult: true, isError: true },
  ]) {
    const items: ToolPanelItem[] = [{ id: 1, kind: "user" }, { id: 2, kind: "tool", card }];
    assert.equal(panelAt(projectToolPanels(items, { contentItems: content(items), connectionLost: false }), 1).expanded, false);
  }
  const items: ToolPanelItem[] = [{ id: 1, kind: "user" }, tool(2, "read")];
  const manual = withToolPanelToggle(items, 2, "expand");
  assert.equal(panelAt(projectToolPanels(manual, { contentItems: content(manual), connectionLost: false }), 1).expanded, true);
});

test("multi-tool panels expand only while running and non-final; count 1→2 keeps manual expand (M-7)", () => {
  const one: ToolPanelItem[] = [{ id: 1, kind: "user" }, tool(2, "read")];
  const two: ToolPanelItem[] = [...one, tool(3, "grep")];
  assert.equal(panelAt(projectToolPanels(two, { contentItems: content(two), connectionLost: false }), 1).expanded, true);
  const ended: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "tool", card: { key: "a", name: "read", status: "end", hasResult: true, output: "ok" } },
    { id: 3, kind: "tool", card: { key: "b", name: "grep", status: "end", hasResult: true, output: "ok" } },
  ];
  assert.equal(panelAt(projectToolPanels(ended, { contentItems: content(ended), connectionLost: false }), 1).expanded, false);
  const manualOne = withToolPanelToggle(one, 2, "expand");
  const grown: ToolPanelItem[] = [...manualOne, tool(3, "grep")];
  assert.equal(panelAt(projectToolPanels(grown, { contentItems: content(grown), connectionLost: false }), 1).expanded, true, "panelToggled survives the 1→2 shape switch");
  const finalTwo = projectToolPanels(two, { contentItems: content(two), connectionLost: false, turnFinalByUserId: { 1: true } });
  assert.equal(panelAt(finalTwo, 1).expanded, false, "historical/final multi panels collapse even with start cards");
});

test("entry views carry structured summaries relativized by cwd", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "tool", card: { key: "w", name: "write", status: "start", summaryFields: { path: "/repo/src/client/App.tsx" } } },
  ];
  const panel = panelAt(projectToolPanels(items, { contentItems: content(items), connectionLost: false, cwd: "/repo" }), 1);
  assert.equal(panel.tools[0]?.summary.text, "修改 App.tsx · src/client");
  assert.equal(panel.title, "修改 App.tsx · src/client");
});
```

`appWiring.spec.ts` 追加透传接线测试（B-1：宿主截断后 `args` 不可解析，唯有 `summaryFields` 能保住文件名）：

```ts
test("live tool/start summaryFields land on the ToolCard and survive projection with long truncated args", () => {
  const updates: ReturnType<typeof AppModule.insertTurnItem>[] = [];
  const setItems = (updater: (prev: Parameters<typeof AppModule.insertTurnItem>[0]) => Parameters<typeof AppModule.insertTurnItem>[0]) => {
    updates.push(updater([{ id: 1, kind: "user", text: "问" }]));
  };
  AppModule.handleEvent(
    {
      event: "tool/start",
      name: "write",
      callId: "w1",
      args: `{"content":"${"x".repeat(200)}…`,
      summaryFields: { path: "/repo/src/deep/App.tsx" },
    } as never,
    () => 2, () => undefined, setItems, () => undefined, () => undefined,
    async () => undefined, { current: false }, false, false, false,
  );
  const items = updates[0] ?? [];
  const card = items[1]?.kind === "tool" ? items[1].card : undefined;
  assert.deepEqual(card?.summaryFields, { path: "/repo/src/deep/App.tsx" });
  const rows = projectToolPanels(items, { contentItems: items, connectionLost: false, cwd: "/repo" });
  const panel = rows.find((row) => row.kind === "panel");
  assert.equal(panel?.kind === "panel" ? panel.panel.tools[0]?.summary.text : "", "修改 App.tsx · src/deep");
});
```

（`projectToolPanels` 用该文件既有 named import（`appWiring.spec.ts:22`，来自 `logic/toolPanel.ts`）；App 不 re-export 它，不得写 `AppModule.projectToolPanels`。`handleEvent` 与 `insertTurnItem` 沿用 `AppModule`。）

`progressPanel.spec.ts` 追加（D11 兼容断言，完整可执行）：

```ts
it("ignores the extra turn-identity fields on rows (D11)", () => {
  const items: ProgressPanelInput["items"] = [
    { kind: "user", id: 1, clientMessageId: "message-1" },
    { kind: "tool", id: 2, card: { key: "k", name: "read", status: "start" } },
  ];
  const toolRows = projectToolPanels(items, { contentItems: items, connectionLost: false });
  const baseline = selectProgressPanelModel(baseInput({ items, toolRows }));
  const annotated = toolRows.map((row) => ({ ...row, userId: 1, segmentFinal: true }));
  const withIdentity = selectProgressPanelModel(baseInput({ items, toolRows: annotated }));
  expect(withIdentity).toEqual(baseline);
});
```

（`baseInput` / `selectProgressPanelModel` / `projectToolPanels` 沿用该文件既有 import 与夹具助手。）

- [ ] **Step 2: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/toolPanel.spec.ts tests/client-huaanwork/progressPanel.spec.ts`
Expected: FAIL（新字段/新默认未实现）。

- [ ] **Step 3: 实现 toolPanel.ts 改造**

1. import 区追加：
```ts
import {
  PANEL_TEXT,
  STATUS_TEXT,
  toolBoardTitle,
  toolCallSummary,
  type ToolCallSummary,
  type ToolStatus,
  type ToolSummaryFields,
} from "./toolSummary.ts";
```
2. `export type ToolEntryStatus = "running" | ...;` 整行替换为 `export type ToolEntryStatus = ToolStatus;`。
3. 删除模块内私有 `const STATUS_TEXT` 与 `const PANEL_TEXT`（改用 import；`STATUS_PRIORITY` 保留）。
4. `ToolPanelCard` 增 `summaryFields?: ToolSummaryFields;`（`roundKey?: number;` 后）。
5. `ToolEntryView` 增 `summary: ToolCallSummary;`（`description: string;` 后）。
6. `toolEntryView` 签名改 `(id: number, card: ToolPanelCard, connectionLost: boolean, cwd: string | undefined)`，返回对象追加：
```ts
    summary: toolCallSummary({
      name: card.name,
      ...(card.args === undefined ? {} : { args: card.args }),
      ...(card.command === undefined ? {} : { command: card.command }),
      ...(card.summaryFields === undefined ? {} : { summaryFields: card.summaryFields }),
      ...(cwd === undefined ? {} : { cwd }),
    }),
```
7. `ToolPanelRow` 替换为（D11）：
```ts
export type ToolPanelRow<T extends ToolPanelItem> =
  | { kind: "item"; index: number; item: Exclude<T, { kind: "tool" }>; userId?: number; segmentFinal: boolean }
  | { kind: "panel"; id: number; panel: ToolPanelView; userId?: number; segmentFinal: boolean };
```
8. `projectToolPanels` options 增 `cwd?: string;`。
9. panel 行 push 改为：
```ts
          rows.push({
            kind: "panel",
            id: anchor.id,
            ...(segment.userId === undefined ? {} : { userId: segment.userId }),
            segmentFinal: segment.final,
            panel: {
              anchorId: anchor.id,
              count: tools.length,
              status,
              title: toolBoardTitle({ count: tools.length, status, tools }),
              expanded: panelToggled === "expand"
                ? true
                : panelToggled === "collapse"
                  ? false
                  : tools.length >= 2 && !segment.final && tools.some((tool) => tool.status === "running"),
              panelToggled,
              tools,
            },
          });
```
10. item 行 push 改为：
```ts
        rows.push({
          kind: "item",
          index,
          item: item as Exclude<T, { kind: "tool" }>,
          ...(segment.userId === undefined ? {} : { userId: segment.userId }),
          segmentFinal: segment.final,
        });
```
11. `toolEntryView(source.id, card, options.connectionLost)` 调用追加第四参 `options.cwd`。

- [ ] **Step 4: App.tsx cwd 接线与 summaryFields 三处透传（B-1）**

1. 在 `const toolRows = useMemo(...)` 之前插入：

```ts
  /** 摘要相对化 cwd：会话列表/铸造 ref → 标签项目根 → 前台工作区（规格 §5.3.2，R4-I6）。 */
  const activeProjectRoot = activeChat.projectId === null
    ? undefined
    : projects.find((project) => project.id === activeChat.projectId)?.root;
  const summaryCwd = lookupSessionCwd(activeChat.sessionId, sessions, sessionCwdRef.current)
    ?? activeProjectRoot
    ?? workspace
    ?? undefined;
```

`projectToolPanels` options 增 `cwd: summaryCwd,`，useMemo deps 追加 `summaryCwd`。

2. `ToolCard` 类型（`roundKey?: number;` 后）增：
```ts
  /** 宿主截断前提取的轻量摘要字段（规格 §3.2）；长参数 args 不可解析时折叠行仍显示文件名。 */
  summaryFields?: ToolSummaryFields;
```
import type `ToolSummaryFields`（`./logic/toolSummary.ts`）。

3. 直播 `tool/start` → `ToolCard` 映射（`handleEvent` 的 `case "tool/start"` 普通工具分支，`...(event.command === undefined ? {} : { command: event.command }),` 后）追加：
```ts
            ...(event.summaryFields === undefined ? {} : { summaryFields: event.summaryFields }),
```
早到缓冲（`pending.buffered`）整条暂存 `RpcEvent`，出队重放走同一 `handleEvent` 映射，字段自动保留——不需要额外缓冲改动。

4. `historyToChatItems` tool 分支（`...(item.command === undefined ? {} : { command: item.command }),` 后）追加：
```ts
            ...(item.summaryFields === undefined ? {} : { summaryFields: item.summaryFields }),
```
同批在 `sessionChannel.ts` 的 `HistoryChatItem` tool 变体增 `summaryFields?: ToolSummaryFields;`（import type from `./toolSummary.ts`）——类型先行，Task 7 的核心重构随后让历史投影真正产出该字段。本任务结束时宿主 `detailRecords` 已产字段（Task 3），`historyItemsFromRecords` 旧实现暂不透传不影响类型与既有测试；恢复历史直播文件名在 Task 7 后闭合，Task 12 走查复核。

- [ ] **Step 5: 迁移既有断言（规格 §10.1 第 6 条，按符号名定位）**

`toolPanel.spec.ts`：
- "a historical synthetic interruption outranks the end status"：标题期望 `"工具 · 已中断 · 1 项调用"` → `"已中断 · 运行命令 · bash"`。
- "panel titles use the specified priority and connection loss removes running from contention"：live 期望 → `"读取文件 · read（2/3）"`（3 条中最近 running 是首条 read，已结束 2 条）；lost 期望 → `"含失败 · 读取 2 个文件，运行 1 条命令"`；onlyMissing 期望 → `"结果未记录 · 读取文件 · read"`。
- "visible body, turnFinal, history and manual toggle control default expansion"：`panelAt(expanded, 1).expanded` 期望 `true` → `false`（单工具默认收起，§5.2）；其余断言不变。
- "panel titles cover all six states with the exact Chinese label and count"：期望改为单条新标题——running/done → `"读取文件 · read"`；failed → `"失败 · 读取文件 · read"`；interrupted → `"已中断 · 读取文件 · read"`；unconfirmed → `"状态未确认 · 读取文件 · read"`；resultMissing → `"结果未记录 · 读取文件 · read"`。用例名同步改为 "panel titles cover all six states with structured single-tool summaries"。
- "a tab without user entries settles its synthetic turn and collapses its panel"：标题期望 → `"已中断 · 运行命令 · bash"`。
- "a later user closes the old panel, starts non-final, and preserves the old manual choice"：`panels[1]?.expanded` 期望 `true` → `false`（单工具）；`manualPanels[1]?.expanded` 期望 `true` → `false`；注释同步。
- "only the last round of an active turn defaults expanded"：两个单工具看板期望均 `false`；用例名改 "single-tool rounds stay collapsed regardless of round position"。
- "visible body collapses only its own round"：`panelAt(rows, 3).expanded` 期望 `true` → `false`；用例名改 "single-tool rounds stay collapsed after visible body"。
- "attachment is visible body but never starts a fallback round"：`panelAt(rows, 1).expanded` 期望 `false` → `true`（2 条 running 非 final，新默认不看可见正文）；注释同步。
- 其余用例（Q4-R2-02、goal round、roundKey 系列）逐条跑验，预期不变。

`ToolPanelComponent.spec.ts`：
- "scopes DOM ids with idPrefix so the same anchor can mount twice"：单工具默认收起且 `ToolPanel` 是纯受控组件（`onToggle: () => undefined` 时点击无效）——改给两个 `<ToolPanel>` 都传 `panelFor([START_READ], "expand")`，直接断言两个 body id 与 aria-controls（`tool-panel-body-2` / `tool-panel-body-progress-2`）。
- "keeps one status region and announces only title transitions"：播报仍等于 `panel.title`（组件 Task 6 才改 ANNOUNCEMENT_TEXT）——期望串 `"工具 · 已完成 · 1 项调用"` → `"读取文件 · read"`；count 2 标题期望 `"工具 · 已完成 · 2 项调用"` → `"读取 2 个文件"`。

`ProgressPanelComponent.spec.ts`：
- `ACTIVITY` 夹具：`title` → `"读取文件 · read_file"`；`tools[0]` 追加 `summary: { verb: "读取文件", secondary: "read_file", text: "读取文件 · read_file", category: "read" }`（`ToolEntryView.summary` 必填，回退工具名放在 `secondary`）。跑该文件，若还有旧标题文本断言一并迁移。

`appWiring.spec.ts`：
- "a queued user message does not split the running turn"（`:2490`）与 "a just-inserted user message stays inside the running turn's append window"（`:2554`）：**切勿向共享夹具 `turnWithQueuedMessage()` / `turnWithInsertedMessage()` 追加第二条工具**（后续断言硬编码了 `streamed[2]` / `thought[2]` / `todoItems[2]` / `planItems[1]` 下标）；改为断言单工具默认 `expanded === false`、`panel.status === "running"` 与 `row.segmentFinal === false`（直接钉住 D11 未切段语义）。

- [ ] **Step 6: 跑测试确认通过**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/toolPanel.spec.ts tests/client-huaanwork/ToolPanelComponent.spec.ts tests/client-huaanwork/ProgressPanelComponent.spec.ts tests/client-huaanwork/progressPanel.spec.ts`
Expected: PASS。

- [ ] **Step 7: 全量类型检查 + 测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS（App 渲染仍消费旧 DOM，标题变化不破坏其余用例；如有漏网旧标题断言按同规则迁移）。

- [ ] **Step 8: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts dsh-plugin-huaanwork/src/client-huaanwork/App.tsx dsh-plugin-huaanwork/src/client-huaanwork/logic/sessionChannel.ts dsh-plugin-huaanwork/tests/client-huaanwork/toolPanel.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/ToolPanelComponent.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/ProgressPanelComponent.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/progressPanel.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/appWiring.spec.ts
git commit -m "feat(huaanwork): project turn identity and structured summaries onto tool panels"
```

### Task 5: 思考统一收尾（D9）— resolveThinkingContext、ThinkingPanel 重写、旧契约退役

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/thinkingPanel.ts`
- Create: `dsh-plugin-huaanwork/src/client-huaanwork/logic/chatScroll.ts`（粘底/跟随纯函数，Task 10 外层复用）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/ThinkingPanel.tsx`（整体重写）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`（ChatRow props、渲染循环、contentItems 注释、historyToChatItems、删 contentIndexById）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/HistoryDetailPane.tsx`（仅 ThinkingPanel 调用点最小迁移）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`（思考披露行样式）+ gen:styles
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/thinkingPanel.spec.ts`（迁移+扩展）、`ThinkingPanelComponent.spec.ts`（新增）、`chatScroll.spec.ts`（新增）

**Interfaces:**
- Consumes: `resolveThinking` / `shouldRenderThinking` / `isUnstartedUserItem`（既有）。
- Produces:
  - `export type ThinkingContextItem = { id: number; kind: string; text?: string; thought?: string; sourceText?: string; roundKey?: number; interrupted?: boolean; historical?: boolean; userToggled?: "expand" | "collapse"; queueItemId?: string; sendRejected?: boolean; notStarted?: boolean }`（`ChatItem` 结构可赋值；logic 模块不反向 import App，沿用 `projectToolPanels<T>` 的结构化泛型惯例）。
  - `export function thinkingPreview(thought: string, live: boolean): string`
  - `export function resolveThinkingContext(input: { items: readonly ThinkingContextItem[]; index: number; turnFinalByUserId?: Readonly<Record<number, boolean>>; turnFinalWithoutUser?: boolean; connectionLost: boolean; historical?: boolean }): { live: boolean; interrupted: boolean; preview: string }`
  - `export function thinkingChrome(input: { live: boolean; userToggled: "expand" | "collapse" | null }): { expanded: boolean }`（新契约；旧 `hasAssistantText`/标题文案退役）
  - `hasAssistantTextAfter` 与 `TurnItem` 类型**删除**。
  - `chatScroll.ts`：`export const INNER_PIN_THRESHOLD_PX = 24; export const OUTER_PIN_THRESHOLD_PX = 48; export function isPinnedToBottom(metrics: { scrollHeight: number; scrollTop: number; clientHeight: number }, thresholdPx: number): boolean; export function shouldFollowContent(previousRevision: number, revision: number, pinned: boolean): boolean`
  - `ThinkingPanel` props：`{ thought: string; live: boolean; interrupted?: boolean; historical?: boolean; userToggled?: "expand" | "collapse" | null; anchorId?: number; onToggle?: (next: "expand" | "collapse") => void }`
  - `ChatItem` assistant 变体增 `historical?: boolean`；`ChatRow` 的 `hasAssistantText` prop 改 `live`。

- [ ] **Step 1: 写失败测试 — thinkingPanel.spec.ts 迁移与扩展**

删除 `hasAssistantTextAfter` import 与其全部用例（"later answer text counts after a think-only assistant item"、"a following user message ends the scan"、"a queued user message does not end the answer scan"、"a folded result attachment counts as assistant text after a finished thinking panel"、"hasAssistantTextAfter stops at the next round's thinking block"、"hasAssistantTextAfter does not adopt a next-round body without its own thinking"、"hasAssistantTextAfter keeps scanning past an unkeyed thinking item"、"hasAssistantTextAfter still sees its own round's body"、"hasAssistantTextAfter without roundKeys keeps scanning to the next user"、"an artifact or artifact-error card settles a preceding thinking panel instead of leaving it in-progress"）。若 `attachmentAsAssistant` import 因此不再被任何用例使用，一并删除（`noUnusedLocals` 会红）。保留 resolveThinking / interruptTurnItems / withThinkingToggle / shouldRenderThinking / nextThinkingSteps 用例；"panel collapses when answer text arrives unless the user toggled it" 与 "a user stop marks the current turn interrupted" 中的旧 thinkingChrome 断言按新契约改写。追加：

```ts
import { resolveThinkingContext, thinkingPreview, type ThinkingContextItem } from "../../src/client-huaanwork/logic/thinkingPanel.ts";

const think = (overrides: Partial<ThinkingContextItem> = {}): ThinkingContextItem =>
  ({ id: 1, kind: "thinking", thought: "先看文件", interrupted: false, ...overrides });

test("thinkingPreview denoises markdown and picks first/live-last-completed line (R4-M7)", () => {
  assert.equal(thinkingPreview("## 标题\n\n**正文** 第一行\n第二行", false), "标题");
  assert.equal(thinkingPreview("- 项目\n> 引用\n`code`", false), "项目");
  assert.equal(thinkingPreview("第一行\n第二行\n正在输出", true), "第二行");
  assert.equal(thinkingPreview("只有一行还没换行", true), "只有一行还没换行");
  assert.equal(thinkingPreview("\n\n第一行\n", true), "第一行");
  assert.equal(thinkingPreview("**\n#", false), "");
  assert.equal(thinkingPreview("x".repeat(300), false).length, 200);
  assert.equal(thinkingPreview("a\r\nb\r\nc", true), "b");
});

test("shouldRenderThinking keeps trim predicate; decoration-only still renders (R4-M6)", () => {
  assert.equal(shouldRenderThinking("  "), false);
  assert.equal(shouldRenderThinking("**"), true);
  assert.equal(thinkingPreview("**", false), "");
});

test("resolveThinkingContext ends live on every D9 trigger, scanning raw items", () => {
  const triggers: ThinkingContextItem[] = [
    { id: 2, kind: "tool" },
    { id: 2, kind: "todo" },
    { id: 2, kind: "ask" },
    { id: 2, kind: "input" },
    { id: 2, kind: "subagent-run" },
    { id: 2, kind: "expert-team-run" },
    { id: 2, kind: "agent-confirm" },
    { id: 2, kind: "skill-confirm" },
    { id: 2, kind: "skill-success" },
    { id: 2, kind: "attachment", sourceText: "{}" },
    { id: 2, kind: "artifact" },
    { id: 2, kind: "artifact-error" },
    { id: 2, kind: "assistant", text: "可见正文" },
    { id: 2, kind: "thinking", thought: "下一轮", roundKey: 20 },
  ];
  for (const trigger of triggers) {
    const items = [think({ roundKey: 10 }), trigger];
    const resolved = resolveThinkingContext({ items, index: 0, connectionLost: false });
    assert.equal(resolved.live, false, `trigger ${trigger.kind}`);
  }
  // 非触发项：note、artifact-group、artifact-loading、空 think 的 assistant、同轮无 key 续想。
  for (const passive of [
    { id: 2, kind: "note", text: "继续" },
    { id: 2, kind: "artifact-group" },
    { id: 2, kind: "artifact-loading" },
    { id: 2, kind: "assistant", text: "<think>还在想</think>" },
  ] as ThinkingContextItem[]) {
    assert.equal(resolveThinkingContext({ items: [think(), passive], index: 0, connectionLost: false }).live, true, `passive ${passive.kind}`);
  }
});

test("resolveThinkingContext historical/interrupted/connectionLost/turnFinal settle live", () => {
  assert.equal(resolveThinkingContext({ items: [think()], index: 0, connectionLost: false, historical: true }).live, false);
  assert.equal(resolveThinkingContext({ items: [think({ interrupted: true })], index: 0, connectionLost: false }).interrupted, true);
  assert.equal(resolveThinkingContext({ items: [think({ interrupted: true })], index: 0, connectionLost: false }).live, false);
  assert.equal(resolveThinkingContext({ items: [think()], index: 0, connectionLost: true }).live, false);
  assert.equal(resolveThinkingContext({
    items: [{ id: 9, kind: "user" }, think()], index: 1, connectionLost: false, turnFinalByUserId: { 9: true },
  }).live, false);
});

test("governing-user binding skips unstarted users and never borrows the latest turn flag (R4-I4)", () => {
  const items: ThinkingContextItem[] = [
    { id: 1, kind: "user" },
    think({ id: 2 }),
    { id: 3, kind: "user" },
    think({ id: 4 }),
    { id: 5, kind: "user", queueItemId: "q1" },
    { id: 6, kind: "user", sendRejected: true },
    { id: 7, kind: "user", notStarted: true },
  ];
  // think4 归属 user3：只给 user1 的终结标志不得误判 think4（绑定按最近已启动 user）。
  const late = resolveThinkingContext({ items, index: 3, connectionLost: false, turnFinalByUserId: { 1: true } });
  assert.equal(late.live, true);
  const settled = resolveThinkingContext({ items, index: 3, connectionLost: false, turnFinalByUserId: { 3: true } });
  assert.equal(settled.live, false);
  // think2 被新的已启动 user3 取代（等价 segment.final），与标志无关。
  const early = resolveThinkingContext({ items, index: 1, connectionLost: false, turnFinalByUserId: {} });
  assert.equal(early.live, false);
  // 无已启动 user 时用 turnFinalWithoutUser。
  assert.equal(resolveThinkingContext({ items: [think()], index: 0, connectionLost: false, turnFinalWithoutUser: true }).live, false);
  // 排队/抛错/未启动消息不是回合边界：其后的可见正文仍结束前一块思考。
  const queued: ThinkingContextItem[] = [
    think(), { id: 2, kind: "user", queueItemId: "q1" }, { id: 3, kind: "assistant", text: "答案" },
  ];
  assert.equal(resolveThinkingContext({ items: queued, index: 0, connectionLost: false }).live, false);
  // 新的已启动 user 使旧回合被取代。
  const superseded: ThinkingContextItem[] = [think(), { id: 2, kind: "user" }];
  assert.equal(resolveThinkingContext({ items: superseded, index: 0, connectionLost: false }).live, false);
});

test("assistant inline think settles on its own visible body and shares the same contract", () => {
  const items: ThinkingContextItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "assistant", text: "<think>内部</think>答案" },
  ];
  const resolved = resolveThinkingContext({ items, index: 1, connectionLost: false });
  assert.equal(resolved.live, false);
  assert.equal(resolved.preview, "内部");
  const streaming: ThinkingContextItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "assistant", text: "<think>还在想" },
  ];
  assert.equal(resolveThinkingContext({ items: streaming, index: 1, connectionLost: false }).live, true);
});

test("thinkingChrome new contract: manual wins, otherwise live; interrupted auto-collapses via live", () => {
  assert.deepEqual(thinkingChrome({ live: true, userToggled: null }), { expanded: true });
  assert.deepEqual(thinkingChrome({ live: false, userToggled: null }), { expanded: false });
  assert.deepEqual(thinkingChrome({ live: false, userToggled: "expand" }), { expanded: true });
  assert.deepEqual(thinkingChrome({ live: true, userToggled: "collapse" }), { expanded: false });
});
```

"a user stop marks the current turn interrupted" 用例保留 interruptTurnItems 断言，把旧 chrome 标题断言替换为：

```ts
  assert.equal(
    thinkingChrome({ live: false, userToggled: null }).expanded,
    false,
    "interrupted thinking auto-collapses (D9)",
  );
```

- [ ] **Step 2: 写失败测试 — chatScroll.spec.ts（新增）**

```ts
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  INNER_PIN_THRESHOLD_PX,
  isPinnedToBottom,
  OUTER_PIN_THRESHOLD_PX,
  shouldFollowContent,
} from "../../src/client-huaanwork/logic/chatScroll.ts";

test("pin thresholds: inner 24px, outer 48px", () => {
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 100, clientHeight: 100 }, INNER_PIN_THRESHOLD_PX), true);
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 70, clientHeight: 100 }, INNER_PIN_THRESHOLD_PX), false);
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 52, clientHeight: 100 }, OUTER_PIN_THRESHOLD_PX), true);
  assert.equal(isPinnedToBottom({ scrollHeight: 200, scrollTop: 51, clientHeight: 100 }, OUTER_PIN_THRESHOLD_PX), false);
});

test("follow only on revision growth while pinned (R4-I8 oracle)", () => {
  assert.equal(shouldFollowContent(3, 4, true), true);
  assert.equal(shouldFollowContent(4, 4, true), false, "toggles/collapse never bump the revision");
  assert.equal(shouldFollowContent(3, 4, false), false, "scrolled-up readers are never yanked");
  assert.equal(shouldFollowContent(5, 4, true), false, "revision is monotonic");
});
```

- [ ] **Step 3: 写失败测试 — ThinkingPanelComponent.spec.ts（新增，jsdom）**

```tsx
// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ThinkingPanel } from "../../src/client-huaanwork/ThinkingPanel.tsx";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let originalClipboardDescriptor: PropertyDescriptor | undefined;

async function mount(element: ReactElement): Promise<HTMLDivElement> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(element); });
  return container;
}

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container?.remove();
  container = undefined;
  if (originalClipboardDescriptor !== undefined) {
    Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
    originalClipboardDescriptor = undefined;
  } else {
    delete (navigator as { clipboard?: unknown }).clipboard;
  }
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("collapsed live panel shows denoised preview, no copy button, no aria-controls", async () => {
  const view = await mount(createElement(ThinkingPanel, { thought: "第一行\n第二行\n正在输出", live: true, userToggled: "collapse" }));
  const button = view.querySelector<HTMLButtonElement>("button.thinking-disclosure")!;
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(button.getAttribute("aria-controls")).toBeNull();
  expect(view.querySelector(".thinking-preview")?.textContent).toContain("第二行");
  expect(view.textContent).not.toContain("复制");
  expect(view.querySelector(".thinking-body")).toBeNull();
  expect(view.querySelector(".thinking-panel-live")).not.toBeNull();
});

it("expanded panel mounts a unique useId body, copy button gives 已复制 feedback", async () => {
  vi.useFakeTimers();
  const writeText = vi.fn(async () => undefined);
  originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const view = await mount(createElement(ThinkingPanel, { thought: "全文", live: false }));
  const button = view.querySelector<HTMLButtonElement>("button.thinking-disclosure")!;
  await act(async () => { button.click(); });
  const body = view.querySelector<HTMLElement>(".thinking-body-wrap")!;
  expect(body.id).toBeTruthy();
  expect(button.getAttribute("aria-controls")).toBe(body.id);
  const copy = view.querySelector<HTMLButtonElement>(".thinking-copy-btn")!;
  expect(copy.textContent).toBe("复制");
  await act(async () => { copy.click(); });
  expect(writeText).toHaveBeenCalledWith("全文");
  expect(view.querySelector(".thinking-copy-btn")?.textContent).toBe("已复制");
  await act(async () => { vi.advanceTimersByTime(1500); });
  expect(view.querySelector(".thinking-copy-btn")?.textContent).toBe("复制");
});

it("two panels never share a body id; interrupted defaults collapsed but manual expand wins (I-2)", async () => {
  const view = await mount(createElement("div", null, [
    createElement(ThinkingPanel, { key: "a", thought: "甲", live: false }),
    createElement(ThinkingPanel, { key: "b", thought: "乙", live: false, interrupted: true }),
  ]));
  const buttons = [...view.querySelectorAll<HTMLButtonElement>("button.thinking-disclosure")];
  // 默认收起（中断只决定默认态）；徽标在折叠态可见。
  expect(buttons[0]!.getAttribute("aria-expanded")).toBe("false");
  expect(buttons[1]!.getAttribute("aria-expanded")).toBe("false");
  expect(view.textContent).toContain("已中断");
  await act(async () => { buttons[0]!.click(); buttons[1]!.click(); });
  // 手动优先（规格 §4.3）：中断行同样可以展开，徽标仍在。
  expect(buttons[0]!.getAttribute("aria-expanded")).toBe("true");
  expect(buttons[1]!.getAttribute("aria-expanded")).toBe("true");
  expect(view.textContent).toContain("已中断");
  const ids = [...view.querySelectorAll<HTMLElement>(".thinking-body-wrap")].map((node) => node.id);
  expect(ids).toHaveLength(2);
  expect(new Set(ids).size).toBe(2);
});

it("live body follows scroll only while pinned; never calls scrollIntoView", async () => {
  const view = await mount(createElement(ThinkingPanel, { thought: "第一段", live: true }));
  const pre = view.querySelector<HTMLPreElement>(".thinking-body")!;
  Object.defineProperty(pre, "scrollHeight", { configurable: true, value: 300 });
  Object.defineProperty(pre, "clientHeight", { configurable: true, value: 100 });
  const scrollIntoView = vi.fn();
  pre.scrollIntoView = scrollIntoView;
  await act(async () => { root!.render(createElement(ThinkingPanel, { thought: "第一段\n第二段", live: true })); });
  expect(pre.scrollTop).toBe(300);
  pre.scrollTop = 0;
  await act(async () => { pre.dispatchEvent(new Event("scroll", { bubbles: true })); });
  await act(async () => { root!.render(createElement(ThinkingPanel, { thought: "第一段\n第二段\n第三段", live: true })); });
  expect(pre.scrollTop, "scrolled-up reader is not yanked").toBe(0);
  expect(scrollIntoView).not.toHaveBeenCalled();
  pre.scrollTop = 290;
  await act(async () => { pre.dispatchEvent(new Event("scroll", { bubbles: true })); });
  await act(async () => { root!.render(createElement(ThinkingPanel, { thought: "第一段\n第二段\n第三段\n第四段", live: true })); });
  expect(pre.scrollTop, "back within 24px resumes following").toBe(300);
});
```

- [ ] **Step 4: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/thinkingPanel.spec.ts tests/client-huaanwork/chatScroll.spec.ts tests/client-huaanwork/ThinkingPanelComponent.spec.ts`
Expected: FAIL。

- [ ] **Step 5: 实现 chatScroll.ts**

```ts
/** 内外层跟随滚动的唯一判定（规格 §4.4）：粘底由 onScroll 维护，跟随只由内容修订递增触发。 */
export const INNER_PIN_THRESHOLD_PX = 24;
export const OUTER_PIN_THRESHOLD_PX = 48;

export function isPinnedToBottom(
  metrics: { scrollHeight: number; scrollTop: number; clientHeight: number },
  thresholdPx: number,
): boolean {
  return metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= thresholdPx;
}

export function shouldFollowContent(previousRevision: number, revision: number, pinned: boolean): boolean {
  return revision > previousRevision && pinned;
}
```

- [ ] **Step 6: 实现 thinkingPanel.ts 新契约**

1. 删除 `TurnItem` 类型与 `hasAssistantTextAfter` 函数（整段）。
2. `thinkingChrome` 整体替换为：

```ts
/** 默认开合（规格 §4.3）：手动优先，否则跟随 live；interrupted/historical 已折进 live。 */
export function thinkingChrome(input: {
  live: boolean;
  userToggled: "expand" | "collapse" | null;
}): { expanded: boolean } {
  if (input.userToggled === "expand") return { expanded: true };
  if (input.userToggled === "collapse") return { expanded: false };
  return { expanded: input.live };
}
```

3. 追加 `ThinkingContextItem`、`thinkingPreview`、`resolveThinkingContext`：

```ts
/** 收尾判定消费的结构化条目形状；ChatItem 结构可赋值，logic 不反向 import App。 */
export type ThinkingContextItem = {
  id: number;
  kind: string;
  text?: string;
  thought?: string;
  sourceText?: string;
  roundKey?: number;
  interrupted?: boolean;
  historical?: boolean;
  userToggled?: "expand" | "collapse";
  queueItemId?: string;
  sendRejected?: boolean;
  notStarted?: boolean;
};

const PREVIEW_MAX_CHARS = 200;
const LINE_SPLIT = /\r?\n/;
const BLOCK_PREFIX = /^(?:#{1,6}\s+|[-*+]\s+|>\s+)/;

function denoiseLine(raw: string): string {
  return raw.trim().replace(BLOCK_PREFIX, "").replace(/\*\*|__|`/g, "").trim();
}

/** 单行去噪预览（规格 §4.2）：结束取首行；直播取最近完成行，未换行取首行。 */
export function thinkingPreview(thought: string, live: boolean): string {
  const rawLines = thought.split(LINE_SPLIT);
  const clean = rawLines.map(denoiseLine).filter((line) => line.length > 0);
  const first = clean[0];
  if (first === undefined) return "";
  if (!live) return first.slice(0, PREVIEW_MAX_CHARS);
  if (rawLines.length >= 2) {
    const completed = rawLines.slice(0, -1).map(denoiseLine).filter((line) => line.length > 0);
    const last = completed[completed.length - 1];
    if (last !== undefined) return last.slice(0, PREVIEW_MAX_CHARS);
  }
  return first.slice(0, PREVIEW_MAX_CHARS);
}

const THINKING_END_KINDS = new Set([
  "tool", "todo", "ask", "input", "subagent-run", "expert-team-run",
  "agent-confirm", "skill-confirm", "skill-success", "attachment",
  "artifact", "artifact-error",
]);

/**
 * 统一收尾判定（规格 §4.3，D9 有意变更）。必须扫原始 items：subagent-run /
 * expert-team-run 在 contentView 被剔除、确认卡被映射成空 note，扫 contentView 永远看不见。
 */
export function resolveThinkingContext(input: {
  items: readonly ThinkingContextItem[];
  index: number;
  turnFinalByUserId?: Readonly<Record<number, boolean>>;
  turnFinalWithoutUser?: boolean;
  connectionLost: boolean;
  historical?: boolean;
}): { live: boolean; interrupted: boolean; preview: string } {
  const current = input.items[input.index];
  if (!current || (current.kind !== "thinking" && current.kind !== "assistant")) {
    return { live: false, interrupted: false, preview: "" };
  }
  const interrupted = current.interrupted === true;
  const thought = current.kind === "thinking"
    ? current.thought ?? ""
    : resolveThinking({ reasoning: "", assistantText: current.text ?? "" }).thought;
  const historical = input.historical === true || current.historical === true;
  let live = !(historical || interrupted || input.connectionLost);
  if (live) {
    let governingUserId: number | undefined;
    for (let i = input.index - 1; i >= 0; i -= 1) {
      const item = input.items[i];
      if (item?.kind === "user" && !isUnstartedUserItem(item)) {
        governingUserId = item.id;
        break;
      }
    }
    const turnFinal = governingUserId === undefined
      ? input.turnFinalWithoutUser === true
      : input.turnFinalByUserId?.[governingUserId] === true;
    if (turnFinal) live = false;
  }
  if (live && current.kind === "assistant") {
    const visible = resolveThinking({ reasoning: "", assistantText: current.text ?? "" }).visible;
    if (visible.trim().length > 0) live = false;
  }
  if (live) {
    for (let i = input.index + 1; i < input.items.length; i += 1) {
      const item = input.items[i];
      if (!item) continue;
      if (item.kind === "user") {
        if (isUnstartedUserItem(item)) continue;
        live = false;
        break;
      }
      if (THINKING_END_KINDS.has(item.kind)) {
        live = false;
        break;
      }
      if (item.kind === "assistant") {
        const visible = resolveThinking({ reasoning: "", assistantText: item.text ?? "" }).visible;
        if (visible.trim().length > 0) {
          live = false;
          break;
        }
      }
      if ((item.kind === "thinking" || item.kind === "assistant")
        && item.roundKey !== undefined && item.roundKey !== current.roundKey) {
        live = false;
        break;
      }
    }
  }
  return { live, interrupted, preview: thinkingPreview(thought, live) };
}
```

- [ ] **Step 7: 重写 ThinkingPanel.tsx**

```tsx
import { useEffect, useId, useRef, useState } from "react";
import { INNER_PIN_THRESHOLD_PX, isPinnedToBottom } from "./logic/chatScroll.ts";
import { thinkingChrome, thinkingPreview } from "./logic/thinkingPanel.ts";

export function ThinkingPanel({
  thought,
  live,
  interrupted = false,
  historical = false,
  userToggled = null,
  anchorId,
  onToggle,
}: {
  thought: string;
  live: boolean;
  interrupted?: boolean;
  historical?: boolean;
  userToggled?: "expand" | "collapse" | null;
  anchorId?: number;
  onToggle?: (next: "expand" | "collapse") => void;
}) {
  const [localToggle, setLocalToggle] = useState<"expand" | "collapse" | null>(null);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bodyRef = useRef<HTMLPreElement | null>(null);
  const pinnedRef = useRef(true);
  const bodyId = useId();
  const toggle = onToggle ? userToggled : localToggle;
  const effectiveLive = historical ? false : live;
  const chrome = thinkingChrome({ live: effectiveLive, userToggled: toggle });
  const preview = thinkingPreview(thought, effectiveLive);

  useEffect(() => () => {
    if (copyTimer.current !== null) clearTimeout(copyTimer.current);
  }, []);

  useEffect(() => {
    if (chrome.expanded) pinnedRef.current = true;
  }, [chrome.expanded]);

  useEffect(() => {
    if (!effectiveLive || !chrome.expanded) return;
    const el = bodyRef.current;
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
  }, [thought, effectiveLive, chrome.expanded]);

  const flip = () => {
    const next = chrome.expanded ? "collapse" : "expand";
    if (onToggle) onToggle(next);
    else setLocalToggle(next);
  };

  const copy = () => {
    try {
      void navigator.clipboard?.writeText(thought)?.then(() => {
        setCopied(true);
        if (copyTimer.current !== null) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(false), 1500);
      }).catch(() => undefined);
    } catch {
      /* 剪贴板不可用或同步抛错时保持静默（规格 §9）。 */
    }
  };

  return (
    <section
      className={`thinking-panel${effectiveLive ? " thinking-panel-live" : ""}`}
      {...(anchorId === undefined ? {} : { "data-anchor-id": anchorId })}
    >
      <button
        type="button"
        className="thinking-disclosure"
        aria-expanded={chrome.expanded}
        aria-controls={chrome.expanded ? bodyId : undefined}
        onClick={flip}
      >
        <svg className="thinking-icon" width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M8 1.5a4.5 4.5 0 0 0-2.6 8.17c.4.29.6.7.6 1.13v.7h4v-.7c0-.43.2-.84.6-1.13A4.5 4.5 0 0 0 8 1.5Z" stroke="currentColor" strokeWidth="1.3" />
          <path d="M6.5 13.5h3M7 15h2" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        </svg>
        <span className="thinking-title">思考</span>
        {interrupted ? <span className="thinking-status">已中断</span> : null}
        {!chrome.expanded && preview ? <span className="thinking-preview">· {preview}</span> : null}
        <svg className={`thinking-chevron${chrome.expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {chrome.expanded ? (
        <div className="thinking-body-wrap" id={bodyId}>
          <div className="thinking-body-head">
            <button type="button" className="thinking-copy-btn" onClick={copy}>{copied ? "已复制" : "复制"}</button>
          </div>
          <pre
            className="thinking-body"
            ref={bodyRef}
            onScroll={(event) => {
              const el = event.currentTarget;
              pinnedRef.current = isPinnedToBottom(el, INNER_PIN_THRESHOLD_PX);
            }}
          >{thought}</pre>
        </div>
      ) : null}
    </section>
  );
}
```

- [ ] **Step 8: App.tsx 思考接线迁移**

1. import：`hasAssistantTextAfter` 从 thinkingPanel import 列表移除，追加 `resolveThinkingContext`。
2. `ChatItem` assistant 变体增 `historical?: boolean`：
```ts
  | { id: number; kind: "assistant"; text: string; interrupted?: boolean; historical?: boolean; userToggled?: "expand" | "collapse"; roundKey?: number }
```
3. `historyToChatItems` assistant 分支改为：
```ts
      if (item.kind === "assistant") return { id: allocId(), kind: "assistant", text: item.text, historical: true, ...(item.roundKey === undefined ? {} : { roundKey: item.roundKey }) };
```
4. 删除 `contentIndexById` useMemo（唯一消费点是旧 hasAssistantTextAfter 映射；`contentView` 保留供 toolRows/turnChecks）。
5. `contentItems` 上方注释块更新：删除「这直接决定思考面板的收尾状态：hasAssistantTextAfter 只认 assistant…」段，改为「思考收尾由 resolveThinkingContext 扫原始 items 判定（规格 §4.3）；内容视图仍供回合核对与 step 看板投影使用。」
6. `ChatRow`：props `hasAssistantText = false` → `live = false`（类型 `hasAssistantText?: boolean` → `live?: boolean`）；thinking 分支 `<ThinkingPanel ... hasAssistantText={hasAssistantText}` → `live={live}`；assistant 分支内联 `<ThinkingPanel ... hasAssistantText={answerReady}` → `live={live} historical={item.historical === true}`。
7. 渲染循环（`toolRows.map` 内 ChatRow 调用）：`hasAssistantText={...}` 整块替换为：
```tsx
                      live={
                        row.item.kind === "thinking" || row.item.kind === "assistant"
                          ? resolveThinkingContext({
                              items,
                              index: row.index,
                              turnFinalByUserId: activeChat.turnFinalByUserId,
                              turnFinalWithoutUser: activeChat.turnFinalWithoutUser,
                              connectionLost: sidecarDead,
                              historical: row.item.historical === true,
                            }).live
                          : false
                      }
```
8. `HistoryDetailPane.tsx` thinking 行最小迁移：`<ThinkingPanel thought={record.text} hasAssistantText={true} interrupted={false} historical />` → `<ThinkingPanel thought={record.text} live={false} interrupted={false} historical />`。

- [ ] **Step 9: 思考披露行样式（styles.css）**

把既有 `.thinking-body { ... }` 块（`/* 工具调用 pill */` 之前）整体替换为：

```css
/* ---- 思考披露行（2026-12-26 方案二） ---- */

.thinking-panel {
  display: flex;
  flex-direction: column;
  align-items: stretch;
}

.thinking-disclosure,
.thinking-copy-btn {
  appearance: none;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  cursor: pointer;
  text-align: left;
}

.thinking-disclosure {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  color: var(--text-muted);
}

.thinking-disclosure:hover {
  background: color-mix(in srgb, var(--text) 4.5%, transparent);
}

.thinking-disclosure:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.thinking-icon {
  flex-shrink: 0;
  color: var(--text-muted);
}

.thinking-panel-live .thinking-icon {
  color: var(--accent);
  animation: thinking-pulse 1.4s ease-in-out infinite;
}

@keyframes thinking-pulse {
  50% { opacity: 0.45; }
}

.thinking-title {
  flex-shrink: 0;
  white-space: nowrap;
}

.thinking-status {
  flex-shrink: 0;
  color: var(--text-muted);
  font-size: 12px;
}

.thinking-preview {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
}

.thinking-disclosure:hover .thinking-preview {
  color: var(--text-muted);
}

.thinking-chevron {
  flex-shrink: 0;
  margin-left: auto;
  color: var(--text-faint);
  transition: transform 120ms ease-out;
}

.thinking-disclosure:hover .thinking-chevron {
  color: var(--text-muted);
}

.thinking-chevron.is-open {
  transform: rotate(90deg);
}

.thinking-body-wrap {
  margin-left: 13px;
  padding-left: 12px;
  border-left: 1.5px solid var(--border-strong);
}

.thinking-body-head {
  display: flex;
  justify-content: flex-end;
  margin-bottom: 2px;
}

.thinking-copy-btn {
  padding: 2px 8px;
  border-radius: var(--radius-sm);
  font-size: 12px;
  color: var(--text-faint);
}

.thinking-copy-btn:hover {
  background: color-mix(in srgb, var(--text) 4.5%, transparent);
  color: var(--text-muted);
}

.thinking-copy-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.thinking-body {
  font-family: var(--font-ui);
  font-size: 13px;
  line-height: 1.65;
  color: var(--text-muted);
  max-height: 36vh;
  overflow: auto;
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
```

并在 `styles.css` **文件末尾（第 5737 行之后，严格晚于 `SubagentRunCard` 的 L4966 块，且与 Task 6 替换的 `/* ---- 工具面板 ---- */` 段隔离）** 追加独立段（`SubagentRunCard.spec.ts:592-675` 用 `css.indexOf("@media (prefers-reduced-motion: reduce)")` 检查全文件首个降级块及与 `[data-phase="tool"] .subagent-run-dot` 的前后顺序，因此绝不可插入在 L964 处）：

```css
/* ---- 思考披露行动效降级（须位于子代理运行卡 @media 之后） ---- */
@media (prefers-reduced-motion: reduce) {
  .thinking-panel-live .thinking-icon {
    animation: none;
  }
  .thinking-chevron {
    transition: none;
  }
}
```

- [ ] **Step 10: 同步 styles.generated.ts 并跑测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork gen:styles && corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/thinkingPanel.spec.ts tests/client-huaanwork/chatScroll.spec.ts tests/client-huaanwork/ThinkingPanelComponent.spec.ts tests/client-huaanwork/SubagentRunCard.spec.ts tests/client-huaanwork/styles-generated.spec.ts`
Expected: PASS。

- [ ] **Step 11: 全量类型检查 + 测试（D9 迁移不得留红）**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS。若有遗漏的 `hasAssistantText` 消费点（grep 确认），按同契约迁移。

- [ ] **Step 12: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/thinkingPanel.ts dsh-plugin-huaanwork/src/client-huaanwork/logic/chatScroll.ts dsh-plugin-huaanwork/src/client-huaanwork/ThinkingPanel.tsx dsh-plugin-huaanwork/src/client-huaanwork/App.tsx dsh-plugin-huaanwork/src/client-huaanwork/HistoryDetailPane.tsx dsh-plugin-huaanwork/src/client-huaanwork/styles.css dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts dsh-plugin-huaanwork/tests/client-huaanwork/thinkingPanel.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/chatScroll.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/ThinkingPanelComponent.spec.ts
git commit -m "feat(huaanwork): unify thinking lifecycle and ghost disclosure row (D9)"
```

### Task 6: ToolPanel 组件重写 — 单工具一层扁平、多工具导轨子列表、路径无关播报

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/ToolPanel.tsx`（整体重写）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts`（移除 `ToolEntryView.description`）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`（工具面板段）+ gen:styles
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/ToolPanelComponent.spec.ts`、`ProgressPanelComponent.spec.ts`

**Interfaces:**
- Consumes: `ToolPanelView` / `ToolEntryView`（含 Task 4 的 `summary`）、`ANNOUNCEMENT_TEXT`（Task 2）。
- Produces: DOM 契约——根 `section.tool-panel.tool-panel-single|tool-panel-multi.tool-panel-{status}[data-anchor-id][data-tool-count]`；披露头 `button.tool-panel-title[aria-label={panel.title}]`；单工具展开体直接 `.tool-panel-entry[data-tool-name][data-call-id][data-round-key] > .tool-panel-detail`（无第二层按钮）；多工具子披露头 `button.tool-panel-entry-title`；详情小标题 `参数 · {name}` / `结果`。`ToolEntryView.description` 删除（唯一消费方是本组件旧实现；`toolDescription()` 函数导出保留）。

- [ ] **Step 1: 写失败测试（ToolPanelComponent.spec.ts 追加/迁移）**

```tsx
function SingleHarness(): ReactElement {
  const [toggle, setToggle] = useState<PanelToggle | null>(null);
  return createElement(ToolPanel, {
    panel: panelFor([START_READ], toggle),
    onToggle: (_anchorId: number, next: PanelToggle) => setToggle(next),
  });
}

it("single-tool panel expands details with one click and no nested entry button", async () => {
  const view = await mount(createElement(SingleHarness));
  const title = buttonByClass(view, "tool-panel-title");
  expect(title.getAttribute("aria-expanded")).toBe("false");
  expect(title.getAttribute("aria-label")).toBe("读取文件 · read");
  expect(view.querySelector(".tool-panel-entry")).toBeNull();
  await click(title);
  expect(view.querySelector(".tool-panel-entry-title")).toBeNull();
  const entry = view.querySelector<HTMLElement>(".tool-panel-entry")!;
  expect(entry.getAttribute("data-tool-name")).toBe("read");
  expect(entry.getAttribute("data-call-id")).toBeNull();
  expect(entry.getAttribute("data-round-key")).toBeNull();
  expect(view.querySelectorAll(".tool-panel-detail")).toHaveLength(1);
  expect(view.textContent).toContain("参数 · read");
  expect(view.textContent).toContain("等待执行结果");
});

it("multi-tool entries expose data-tool-name and keep two-layer expansion", async () => {
  const view = await mount(createElement(Harness));
  const entries = [...view.querySelectorAll<HTMLElement>(".tool-panel-entry")];
  expect(entries.map((entry) => entry.getAttribute("data-tool-name"))).toEqual(["read", "grep"]);
  expect(view.querySelectorAll(".tool-panel-entry-title")).toHaveLength(2);
});

it("count 1→2 keeps panel expand but child details start collapsed (M-7, N-3)", async () => {
  const view = await mount(createElement(ToolPanel, { panel: panelFor([START_READ], "expand"), onToggle: () => undefined }));
  expect(view.querySelectorAll(".tool-panel-detail")).toHaveLength(1);
  await rerender(createElement(ToolPanel, { panel: panelFor([START_READ, START_GREP], "expand"), onToggle: () => undefined }));
  expect(buttonByClass(view, "tool-panel-title").getAttribute("aria-expanded")).toBe("true");
  expect(view.querySelectorAll(".tool-panel-entry-title")).toHaveLength(2);
  expect(view.querySelectorAll(".tool-panel-detail")).toHaveLength(0);
});

it("announces path-independent status text only on status transitions", async () => {
  const view = await mount(createElement(TransitionHarness, { status: "running" }));
  const region = statusRegion(view);
  expect(region.textContent).toBe("");
  await rerender(createElement(TransitionHarness, { status: "done" }));
  expect(region.textContent).toBe("工具已完成");
  await rerender(createElement(TransitionHarness, { status: "done", count: 2 }));
  expect(buttonByClass(view, "tool-panel-title").getAttribute("aria-label")).toBe("读取 2 个文件");
  expect(region.textContent).toBe("工具已完成");
});
```

迁移既有用例：
- "keeps one status region and announces only title transitions" 由上面新用例取代（删除旧用例）。
- "scopes DOM ids with idPrefix so the same anchor can mount twice"：沿用 Task 4 的 `panelFor([START_READ], "expand")`（受控展开），单工具无子披露头——断言 `[id^='tool-panel-body-']` 为 `["tool-panel-body-2", "tool-panel-body-progress-2"]`、`[id^='tool-detail']` 为 `["tool-detail-2-2", "tool-detail-progress-2-2"]`，右栏标题 aria-controls 指向 progress body；删除 railEntry 点击断言。
- CSS 用例 "caps long content inside a scrollable tokenized panel body"：期望改为 `.tool-panel-detail`、`max-height: 32vh`、`overflow: auto`、`white-space: pre-wrap`、`overflow-wrap: anywhere`、`.tool-panel-entry-title:focus-visible`、无裸 hex（段标记 `/* ---- 工具面板 ---- */` 保留）。
- `ProgressPanelComponent.spec.ts`：ACTIVITY 夹具 `tools[0]` 删除 `description` 字段；且迁移 `"reuses ToolPanel and forwards the panel toggle"`（`:245, :253`）——把两处 `buttonByText(view, ACTIVITY.title)` 改为 `const title = view.querySelector<HTMLButtonElement>(".progress-activity-list button.tool-panel-title")!;` 并断言 `expect(title.getAttribute("aria-label")).toBe(ACTIVITY.title);`（`<SummaryText>` 拆分 span 后按钮 `textContent` 不含 ` · `）。

- [ ] **Step 2: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/ToolPanelComponent.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 重写 ToolPanel.tsx**

```tsx
import { useEffect, useRef, useState } from "react";
import type { PanelToggle, ToolEntryView, ToolPanelView } from "./logic/toolPanel.ts";
import { ANNOUNCEMENT_TEXT } from "./logic/toolSummary.ts";

function StatusDot({ status }: { status: ToolEntryView["status"] }) {
  return <span className={`tool-status-dot tool-status-${status}`} aria-hidden="true" />;
}

function Chevron({ open }: { open: boolean }) {
  return (
    <svg className={`tool-chevron${open ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SummaryText({ tool }: { tool: ToolEntryView }) {
  const { summary } = tool;
  return (
    <span className="tool-summary">
      <span className="tool-summary-verb">{summary.verb}</span>
      {summary.primary !== undefined ? (
        <span className="tool-summary-primary" title={summary.title}>{summary.primary}</span>
      ) : null}
      {summary.secondary !== undefined ? <span className="tool-summary-secondary">{summary.secondary}</span> : null}
    </span>
  );
}

function ToolDetail({ tool, id }: { tool: ToolEntryView; id: string }) {
  return (
    <div className="tool-panel-detail" id={id}>
      <h4>参数 · {tool.name}</h4>
      <pre>{tool.args?.trim() ? tool.args : "未记录参数"}</pre>
      <h4>结果</h4>
      <pre>{tool.result}</pre>
    </div>
  );
}

export default function ToolPanel({
  panel,
  onToggle,
  idPrefix,
}: {
  panel: ToolPanelView;
  onToggle: (anchorId: number, next: PanelToggle) => void;
  /** 同一锚的面板可能同时挂载于主流与右栏；右栏传入前缀避免 DOM id 与 aria-controls 重复。 */
  idPrefix?: string;
}) {
  const [expandedTools, setExpandedTools] = useState<ReadonlySet<number>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const previousStatus = useRef(panel.status);
  useEffect(() => {
    if (previousStatus.current === panel.status) return;
    previousStatus.current = panel.status;
    setAnnouncement(ANNOUNCEMENT_TEXT[panel.status]);
  }, [panel.status]);

  const toggleTool = (id: number) => {
    setExpandedTools((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const idScope = idPrefix === undefined || idPrefix === "" ? "" : `-${idPrefix}`;
  const bodyId = `tool-panel-body${idScope}-${panel.anchorId}`;
  const single = panel.count === 1 ? panel.tools[0] : undefined;

  return (
    <section
      className={`tool-panel ${panel.count === 1 ? "tool-panel-single" : "tool-panel-multi"} tool-panel-${panel.status}`}
      data-anchor-id={panel.anchorId}
      data-tool-count={panel.count}
    >
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</span>
      <button
        type="button"
        className="tool-panel-title"
        aria-expanded={panel.expanded}
        aria-controls={panel.expanded ? bodyId : undefined}
        aria-label={panel.title}
        onClick={() => onToggle(panel.anchorId, panel.expanded ? "collapse" : "expand")}
      >
        <StatusDot status={panel.status} />
        {single ? (
          <>
            {panel.status !== "running" && panel.status !== "done" ? (
              <span className={`tool-status-word tool-entry-${panel.status}`}>{single.statusText}</span>
            ) : null}
            <SummaryText tool={single} />
            {single.truncated ? <span className="badge">已截断</span> : null}
          </>
        ) : (
          <span className="tool-board-title">{panel.title}</span>
        )}
        <Chevron open={panel.expanded} />
      </button>
      {panel.expanded ? (
        <div className="tool-panel-body" id={bodyId}>
          {single ? (
            <div
              className="tool-panel-entry"
              data-tool-name={single.name}
              data-call-id={single.callId}
              data-round-key={single.roundKey}
            >
              <ToolDetail tool={single} id={`tool-detail${idScope}-${panel.anchorId}-${single.id}`} />
            </div>
          ) : panel.tools.map((tool) => {
            const expanded = expandedTools.has(tool.id);
            const detailId = `tool-detail${idScope}-${panel.anchorId}-${tool.id}`;
            return (
              <div
                className="tool-panel-entry"
                key={tool.id}
                data-tool-name={tool.name}
                data-call-id={tool.callId}
                data-round-key={tool.roundKey}
              >
                <button
                  type="button"
                  className="tool-panel-entry-title"
                  aria-expanded={expanded}
                  aria-controls={expanded ? detailId : undefined}
                  onClick={() => toggleTool(tool.id)}
                >
                  <StatusDot status={tool.status} />
                  <SummaryText tool={tool} />
                  <span className={`tool-entry-status tool-entry-${tool.status}`}>{tool.statusText}</span>
                  {tool.truncated ? <span className="badge">已截断</span> : null}
                  <Chevron open={expanded} />
                </button>
                {expanded ? <ToolDetail tool={tool} id={detailId} /> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}
```

`toolPanel.ts`：`ToolEntryView` 删除 `description: string;`，`toolEntryView` 返回对象删除 `description: toolDescription(card.name),`（`toolDescription` 函数与 `DESCRIPTION_GROUPS` 保留）。

- [ ] **Step 4: 工具面板样式（styles.css 段替换）**

`/* ---- 工具面板 ---- */` 段（到下一个 `/* ----` 标记前）整体替换为（保留 `.sr-only` 规则）：

```css
/* ---- 工具面板 ---- */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
.tool-panel {
  display: flex;
  flex-direction: column;
  align-items: stretch;
}
.tool-panel-title,
.tool-panel-entry-title {
  appearance: none;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  cursor: pointer;
  text-align: left;
  display: flex;
  width: 100%;
  align-items: center;
  gap: 6px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  color: var(--text-muted);
}
.tool-panel-title {
  min-height: 28px;
  padding: 6px 8px;
}
.tool-panel-entry-title {
  min-height: 26px;
  padding: 4px 8px;
}
.tool-panel-title:hover,
.tool-panel-entry-title:hover {
  background: color-mix(in srgb, var(--text) 4.5%, transparent);
}
.tool-panel-entry-title:focus-visible,
.tool-panel-title:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.tool-status-dot {
  flex-shrink: 0;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-muted);
}
.tool-status-running {
  background: var(--accent);
  animation: tool-pulse 1.4s ease-in-out infinite;
}
.tool-status-done {
  background: var(--text-faint);
}
.tool-status-failed {
  background: var(--error);
}
.tool-panel-title:hover .tool-status-done,
.tool-panel-title[aria-expanded="true"] .tool-status-done,
.tool-panel-entry-title:hover .tool-status-done {
  background: var(--success);
}
.tool-status-word {
  flex-shrink: 0;
  font-size: 12px;
}
.tool-entry-failed,
.tool-panel-failed .tool-panel-title,
.tool-panel-failed .tool-status-word {
  color: var(--error);
}
.tool-summary {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  flex: 0 1 auto;
}
.tool-summary-verb {
  flex-shrink: 0;
  color: var(--text-muted);
  white-space: nowrap;
}
.tool-summary-primary {
  flex-shrink: 0;
  max-width: 65%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--text-muted);
}
.tool-summary-secondary {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-faint);
  font-size: 12px;
}
.tool-panel-title:hover .tool-summary-secondary,
.tool-panel-entry-title:hover .tool-summary-secondary {
  color: var(--text-muted);
}
.tool-panel-running .tool-summary-primary,
.tool-panel-title[aria-expanded="true"] .tool-summary-primary,
.tool-panel-title:hover .tool-summary-primary,
.tool-panel-entry-title:hover .tool-summary-primary {
  color: var(--text);
}
.tool-board-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.tool-chevron {
  flex-shrink: 0;
  margin-left: auto;
  color: var(--text-faint);
  transition: transform 120ms ease-out;
}
.tool-panel-title:hover .tool-chevron,
.tool-panel-entry-title:hover .tool-chevron {
  color: var(--text-muted);
}
.tool-chevron.is-open {
  transform: rotate(90deg);
}
.tool-panel-multi > .tool-panel-body {
  margin-left: 13px;
  padding-left: 12px;
  border-left: 1.5px solid var(--border-strong);
}
.tool-panel-entry {
  display: flex;
  flex-direction: column;
  align-items: stretch;
}
.tool-panel-detail {
  background: var(--sidebar-bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: 8px 10px;
  font-family: var(--font-mono);
  font-size: 12px;
  max-height: 32vh;
  overflow: auto;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.tool-panel-detail h4 {
  margin: 4px 0;
  font-family: var(--font-ui);
  font-size: 12px;
  color: var(--text-faint);
}
.tool-panel-detail pre {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
@media (prefers-reduced-motion: reduce) {
  .tool-status-running {
    animation: none;
  }
  .tool-chevron {
    transition: none;
  }
}
```

注意：`tool-pulse` keyframes 已在「工具调用 pill」段定义（`50% { opacity: 0.35; }`），状态点是图形节点不是文字，允许脉冲透明度；披露文字节点一律不加 opacity。

- [ ] **Step 5: gen:styles + 跑测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork gen:styles && corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/ToolPanelComponent.spec.ts tests/client-huaanwork/ProgressPanelComponent.spec.ts tests/client-huaanwork/styles-generated.spec.ts`
Expected: PASS。

- [ ] **Step 6: 全量类型检查 + 测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS（grep 确认无残留 `.description` 消费）。

- [ ] **Step 7: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/ToolPanel.tsx dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts dsh-plugin-huaanwork/src/client-huaanwork/styles.css dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts dsh-plugin-huaanwork/tests/client-huaanwork/ToolPanelComponent.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/ProgressPanelComponent.spec.ts
git commit -m "feat(huaanwork): flatten single-tool boards and rail multi-tool disclosure"
```

---

### Task 7: historyPairing 共用配对核心 + historyItemsFromRecords 重构 + parity 测试

**Files:**
- Create: `dsh-plugin-huaanwork/src/client-huaanwork/logic/historyPairing.ts`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/sessionChannel.ts`（`historyItemsFromRecords` 改调核心；`HistoryChatItem` tool 增 `summaryFields`；两个常量迁到核心并 re-export）
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/historyPairing.spec.ts`（新增）、`sessionChannel.spec.ts`（既有行为回归）

**Interfaces:**
- Consumes: `SessionDetailRecord`（rpc-types）、`goalRoundLabel`（goalRound）、`ToolSummaryFields`（toolSummary）。
- Produces（规格 §7.3 类型逐字）:
  - `export type PairedRow`（thinking/assistant/user/note/todo/tool/result-present-failure 七变体，tool 带 `status: "done" | "failed" | "interrupted" | "resultMissing"`、`result?`、`truncated`）
  - `export type PairingResult = { rows: PairedRow[]; orphanResults: SessionDetailRecord[] }`
  - `export function pairSessionDetailRecords(records: readonly SessionDetailRecord[]): PairingResult`
  - `export type HistoryDetailRow = PairedRow | { kind: "orphan-result"; index: number; record: SessionDetailRecord }`
  - `export function pairHistoryDetailRecords(records: readonly SessionDetailRecord[]): HistoryDetailRow[]`（Task 9 消费）。**N-1 有意拆分**：规格 §3.3/§7.3 散文签名 `(records, view.cwd)` 中的 cwd 是展示关切，由组件传给 `toolCallSummary`，不入核心签名（规格散文已同步校正）；执行者不得按散文给核心加 cwd 参数。
  - `RESULT_PRESENT_TOOL` / `RESULT_PRESENT_FAILURE_NOTE` 定义迁至本模块，sessionChannel re-export 保持既有 import 兼容。

**配对语义（严格对齐今日 historyItemsFromRecords，parity 测试钉死；控制器已用当前实现实跑下方夹具复核）：**
- `result_present` call 只记 callId 集合 / 无 callId 计数器；其结果成功静默、真实失败（`isError && synthetic === undefined`）产 `result-present-failure` 行。
- `todo_write` call 产 todo 行；**仅 callId 集合吸收结果**；无 callId 不记计数器（今日行为，R4-I5）。
- 有 callId 结果：匹配**全部历史**中最早未配对的同 callId 普通 call（跨用户回合、不被 goalRound note 阻断）。
- 无 callId 结果：匹配**当前真实用户回合内**（最近一条非 goalRound user 记录之后）最早仍开放的普通 call——**含带 callId 的 call**（今日 `hasResult === false` 语义，规格散文笔误已按 R-1 选项 A 校正）。
- **`synthetic === "interrupted" | "resultMissing"` 只更新行状态，不关闭 call**（今日 `hasResult: false` 保持）：后续真实结果仍可再配对该卡并覆盖为 done/failed（清掉合成标记）。`synthetic === "hidden"` 同样跳过结果、call 保持开放与 resultMissing。
- **只有真实结果（synthetic undefined）配上后才关闭 call**；未配对 call 终态 resultMissing；真实孤儿结果（synthetic undefined）全部留在 `orphanResults`，核心不丢弃。

- [ ] **Step 1: 写失败测试 — historyPairing.spec.ts**

```ts
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  pairHistoryDetailRecords,
  pairSessionDetailRecords,
} from "../../src/client-huaanwork/logic/historyPairing.ts";
import { historyItemsFromRecords, RESULT_PRESENT_FAILURE_NOTE } from "../../src/client-huaanwork/logic/sessionChannel.ts";
import type { SessionDetailRecord } from "../../src/client-huaanwork/rpc-types.ts";

const fixture: SessionDetailRecord[] = [
  { kind: "user", time: 1, text: "开始", clientMessageId: "m1" },
  { kind: "thinking", time: 2, text: "想", roundKey: 6 },
  { kind: "tool-call", time: 3, name: "read", callId: "r1", roundKey: 6, args: '{"path":"a.md"}' },
  { kind: "tool-result", time: 4, callId: "r1", isError: false, text: "内容" },
  { kind: "tool-call", time: 5, name: "bash", callId: "b1" },
  { kind: "tool-result", time: 6, callId: "b1", isError: true, text: "interrupted body", synthetic: "interrupted" },
  { kind: "tool-call", time: 7, name: "grep", callId: "g1" },
  { kind: "tool-result", time: 8, callId: "g1", isError: true, text: "missing body", synthetic: "resultMissing" },
  { kind: "tool-call", time: 9, name: "glob", callId: "h1" },
  { kind: "tool-result", time: 10, callId: "h1", isError: true, text: "hidden body", synthetic: "hidden" },
  { kind: "tool-call", time: 11, name: "todo_write", callId: "t1", todos: [{ content: "做", status: "pending" }] },
  { kind: "tool-result", time: 12, callId: "t1", isError: false, text: "ok" },
  { kind: "tool-call", time: 13, name: "todo_write", todos: [] },
  // 今日行为：无 callId 结果配给当前回合最早仍开放的 call——interrupted 的 bash 仍开放，
  // 先于 hidden 后仍开放的 glob；bash 被覆盖为 done（控制器已用当前实现实跑复核）。
  { kind: "tool-result", time: 14, isError: false, text: "无 callId 结果" },
  { kind: "tool-call", time: 15, name: "result_present" },
  { kind: "tool-result", time: 16, isError: true, text: "fail" },
  { kind: "user", time: 17, text: "续轮", goalRound: 1 },
  { kind: "tool-call", time: 18, name: "web_fetch", callId: "w1" },
  { kind: "tool-result", time: 19, callId: "unknown", isError: true, text: "孤儿失败" },
  { kind: "tool-result", time: 20, callId: "unknown2", isError: false, text: "孤儿成功" },
];

test("core pairs calls with synthetic states, todo absorption and result_present counters", () => {
  const { rows, orphanResults } = pairSessionDetailRecords(fixture);
  const tools = rows.filter((row) => row.kind === "tool");
  // 今日真值（当前 historyItemsFromRecords 实跑）：interrupted 的 bash 被后续无 callId
  // 真实结果再配对覆盖为 done；grep/glob/web_fetch 保持 resultMissing。
  assert.deepEqual(tools.map((row) => row.kind === "tool" ? [row.call.kind === "tool-call" ? row.call.name : "", row.status] : []), [
    ["read", "done"], ["bash", "done"], ["grep", "resultMissing"], ["glob", "resultMissing"], ["web_fetch", "resultMissing"],
  ]);
  const bash = tools[1];
  assert.equal(bash?.kind === "tool" && bash.result?.kind === "tool-result" ? bash.result.text : "", "无 callId 结果");
  assert.equal(rows.some((row) => row.kind === "result-present-failure"), true);
  assert.equal(rows.filter((row) => row.kind === "todo").length, 2);
  assert.equal(rows.filter((row) => row.kind === "note").length, 1, "goalRound note only");
  assert.deepEqual(orphanResults.map((record) => record.kind === "tool-result" ? record.text : ""), ["孤儿失败", "孤儿成功"]);
});

test("chat projection keeps today's behavior: drop success orphans, note failed orphans in place", () => {
  const items = historyItemsFromRecords(fixture);
  assert.deepEqual(items.map((item) => item.kind), [
    "user", "thinking", "tool", "tool", "tool", "tool", "todo", "todo", "note", "note", "tool", "note",
  ]);
  const notes = items.filter((item) => item.kind === "note");
  assert.equal(notes[0]?.kind === "note" ? notes[0].text : "", RESULT_PRESENT_FAILURE_NOTE);
  assert.equal(notes[1]?.kind === "note" ? notes[1].text : "", "正在按目标继续，第 1/4 轮，这还不是验收结果");
  assert.equal(notes[2]?.kind === "note" ? notes[2].text : "", "工具调用失败：孤儿失败");
  assert.equal(items.some((item) => item.kind === "note" && item.text.includes("孤儿成功")), false);
  const tools = items.filter((item) => item.kind === "tool");
  // bash 中断卡被后续真实结果再配对（今日行为钉子，B-2）：hasResult/output 覆盖，interrupted 清除。
  assert.equal(tools[1]?.kind === "tool" ? tools[1].hasResult : undefined, true);
  assert.equal(tools[1]?.kind === "tool" ? tools[1].output : undefined, "无 callId 结果");
  assert.equal(tools[1]?.kind === "tool" ? tools[1].interrupted : "x", undefined);
  assert.equal(tools[1]?.kind === "tool" ? tools[1].isError : "x", undefined);
  assert.equal(tools[2]?.kind === "tool" ? tools[2].resultMissing : undefined, true);
  assert.equal(tools[3]?.kind === "tool" ? tools[3].resultMissing : undefined, true);
  assert.equal(tools[4]?.kind === "tool" ? tools[4].resultMissing : undefined, true);
});

test("detail projection keeps every real orphan as an independent row at source order", () => {
  const rows = pairHistoryDetailRecords(fixture);
  const orphans = rows.filter((row) => row.kind === "orphan-result");
  assert.deepEqual(orphans.map((row) => row.kind === "orphan-result" && row.record.kind === "tool-result" ? row.record.text : ""), ["孤儿失败", "孤儿成功"]);
  const indexes = rows.map((row) => row.index);
  assert.deepEqual([...indexes].sort((a, b) => a - b), indexes, "rows stay in source order");
  assert.equal(new Set(indexes).size, indexes.length, "source index makes keys collision-free");
  assert.equal(rows.some((row) => row.kind === "tool" && row.status === "resultMissing"), true);
});

test("hidden results never pair; todo without callId keeps no counter (R4-I5)", () => {
  const { rows } = pairSessionDetailRecords([
    { kind: "user", time: 1, text: "u" },
    { kind: "tool-call", time: 2, name: "todo_write", todos: [] },
    { kind: "tool-call", time: 3, name: "read", callId: "r1" },
    { kind: "tool-result", time: 4, callId: "r1", isError: false, text: "hidden", synthetic: "hidden" },
    { kind: "tool-result", time: 5, isError: false, text: "later" },
  ]);
  const tools = rows.filter((row) => row.kind === "tool");
  assert.equal(tools.length, 1);
  assert.equal(tools[0]?.kind === "tool" ? tools[0].status : "", "done", "no-callId result pairs the still-open hidden call today");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/historyPairing.spec.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 historyPairing.ts**

```ts
/**
 * 历史配对共用核心（规格 §7.3，I-4/R4-I5）：对话流与只读详情页共同消费，
 * 只在输出投影上分叉。孤儿结果必须保留在 orphanResults，核心不丢弃。
 */
import type { SessionDetailRecord } from "../rpc-types.ts";
import { goalRoundLabel } from "./goalRound.ts";

/** 与 huaanwork-guardrails/result-artifact-tools.ts 同名常量保持同步。 */
export const RESULT_PRESENT_TOOL = "result_present";
/** `result_present` 失败的紧凑提示；不含参数正文。 */
export const RESULT_PRESENT_FAILURE_NOTE = "结果页提交失败";

export type PairedRow =
  | { kind: "thinking"; index: number; record: SessionDetailRecord }
  | { kind: "assistant"; index: number; record: SessionDetailRecord }
  | { kind: "user"; index: number; record: SessionDetailRecord }
  | { kind: "note"; index: number; text: string }
  | { kind: "todo"; index: number; record: SessionDetailRecord }
  | { kind: "tool"; index: number; call: SessionDetailRecord;
      status: "done" | "failed" | "interrupted" | "resultMissing";
      result?: SessionDetailRecord; truncated: boolean }
  | { kind: "result-present-failure"; index: number; record: SessionDetailRecord };

export type PairingResult = {
  rows: PairedRow[];
  orphanResults: SessionDetailRecord[];
};

type OpenCall = {
  row: Extract<PairedRow, { kind: "tool" }>;
  callId?: string;
  /** 创建时的真实用户回合边界（rows.length）；无 callId 结果只配边界之后的 call。 */
  turnBoundary: number;
};

export function pairSessionDetailRecords(records: readonly SessionDetailRecord[]): PairingResult {
  const rows: PairedRow[] = [];
  const orphanResults: SessionDetailRecord[] = [];
  const openCalls: OpenCall[] = [];
  const todoCallIds = new Set<string>();
  const resultPresentCallIds = new Set<string>();
  let resultPresentWithoutCallId = 0;
  let turnBoundary = 0;

  records.forEach((record, index) => {
    if (record.kind === "user") {
      if (record.goalRound !== undefined) {
        rows.push({ kind: "note", index, text: goalRoundLabel(record.goalRound) });
      } else {
        rows.push({ kind: "user", index, record });
        turnBoundary = rows.length;
      }
      return;
    }
    if (record.kind === "thinking" || record.kind === "assistant") {
      rows.push({ kind: record.kind, index, record });
      return;
    }
    if (record.kind === "tool-call") {
      if (record.name === RESULT_PRESENT_TOOL) {
        if (record.callId !== undefined) resultPresentCallIds.add(record.callId);
        else resultPresentWithoutCallId += 1;
        return;
      }
      if (record.name === "todo_write") {
        rows.push({ kind: "todo", index, record });
        if (record.callId !== undefined) todoCallIds.add(record.callId);
        return;
      }
      const row: Extract<PairedRow, { kind: "tool" }> = { kind: "tool", index, call: record, status: "resultMissing", truncated: false };
      rows.push(row);
      const callId = record.callId ? record.callId : undefined;
      openCalls.push({ row, ...(callId === undefined ? {} : { callId }), turnBoundary });
      return;
    }
    // tool-result
    if (record.callId !== undefined && todoCallIds.has(record.callId)) return;
    const resultPresent = record.callId !== undefined
      ? resultPresentCallIds.has(record.callId)
      : resultPresentWithoutCallId > 0;
    if (resultPresent) {
      if (record.callId === undefined) resultPresentWithoutCallId -= 1;
      if (record.isError && record.synthetic === undefined) {
        rows.push({ kind: "result-present-failure", index, record });
      }
      return;
    }
    // 与 sessionChannel.ts:449/465 一致：空串 callId 按无 callId 处理（M-4）。
    const callId = record.callId ? record.callId : undefined;
    const match = callId !== undefined
      ? openCalls.find((open) => open.callId === callId)
      : openCalls.find((open) => open.turnBoundary >= turnBoundary);
    if (!match) {
      if (record.synthetic === undefined) orphanResults.push(record);
      return;
    }
    if (record.synthetic === "hidden") return;
    if (record.synthetic === "interrupted") {
      // 今日 hasResult:false——卡保持开放，后续真实结果可再配对并覆盖（B-2）。
      match.row.status = "interrupted";
      return;
    }
    if (record.synthetic === "resultMissing") {
      match.row.status = "resultMissing";
      return;
    }
    openCalls.splice(openCalls.indexOf(match), 1);
    match.row.status = record.isError ? "failed" : "done";
    match.row.result = record;
    match.row.truncated = record.truncated === true;
  });

  return { rows, orphanResults };
}

export type HistoryDetailRow =
  | PairedRow
  | { kind: "orphan-result"; index: number; record: SessionDetailRecord };

/** 详情页投影：保留全部真实孤儿结果，按源记录下标稳定排序（key 用 `${index}:${recordKey}`）。 */
export function pairHistoryDetailRecords(records: readonly SessionDetailRecord[]): HistoryDetailRow[] {
  const { rows, orphanResults } = pairSessionDetailRecords(records);
  // 单调下标游标避免重复对象引用撞下标（M-4）。
  let searchFrom = 0;
  const orphans: HistoryDetailRow[] = orphanResults.map((record) => {
    const index = records.indexOf(record, searchFrom);
    searchFrom = index + 1;
    return { kind: "orphan-result", index, record };
  });
  return [...rows, ...orphans].sort((a, b) => a.index - b.index);
}
```

- [ ] **Step 4: 重构 sessionChannel.ts**

1. 删除本地 `RESULT_PRESENT_TOOL` / `RESULT_PRESENT_FAILURE_NOTE` 定义，改为：
```ts
import { pairSessionDetailRecords, RESULT_PRESENT_FAILURE_NOTE, RESULT_PRESENT_TOOL } from "./historyPairing.ts";
export { RESULT_PRESENT_FAILURE_NOTE, RESULT_PRESENT_TOOL };
```
（保留原 doc 注释于 re-export 上方；`HistoryRecord = SessionDetailRecord` 别名不变。）
2. `HistoryChatItem` tool 变体的 `summaryFields?: ToolSummaryFields;` 已在 Task 4 先行加入（B-1 配套）；此处确认 import 与字段在位，核心重构让历史投影真正产出该字段。
3. `historyItemsFromRecords` 整体替换为投影实现：

```ts
export function historyItemsFromRecords(records: readonly HistoryRecord[]): HistoryChatItem[] {
  const { rows, orphanResults } = pairSessionDetailRecords(records);
  // 对话流沿用今日行为：成功孤儿丢弃，失败孤儿在源位置补 note（类型守卫 + 单调游标满足 tsconfig.tests.json 严格模式，C-3/M-4）。
  let orphanSearchFrom = 0;
  const orphanNotes = orphanResults
    .map((record) => {
      const index = records.indexOf(record, orphanSearchFrom);
      orphanSearchFrom = index + 1;
      return { record, index };
    })
    .filter((entry): entry is { record: Extract<HistoryRecord, { kind: "tool-result" }>; index: number } =>
      entry.record.kind === "tool-result" && entry.record.isError)
    .map(({ record, index }) => ({
      index,
      text: `工具调用失败：${record.text.replace(/\s+/g, " ").trim().slice(0, 200) || "未知错误"}`,
    }));
  const merged = [
    ...rows.map((row) => ({ index: row.index, row })),
    ...orphanNotes.map((note) => ({ index: note.index, note })),
  ].sort((a, b) => a.index - b.index);
  const items: HistoryChatItem[] = [];
  for (const entry of merged) {
    if ("note" in entry) {
      items.push({ kind: "note", text: entry.note.text });
      continue;
    }
    const row = entry.row;
    if (row.kind === "note") {
      items.push({ kind: "note", text: row.text });
      continue;
    }
    if (row.kind === "result-present-failure") {
      items.push({ kind: "note", text: RESULT_PRESENT_FAILURE_NOTE });
      continue;
    }
    if (row.kind === "tool") {
      if (row.call.kind === "tool-call") {
        const call = row.call;
        const result = row.result?.kind === "tool-result" ? row.result : undefined;
        items.push({
          kind: "tool",
          name: call.name || "tool",
          ...(call.roundKey === undefined ? {} : { roundKey: call.roundKey }),
          ...(call.callId ? { callId: call.callId } : {}),
          ...(call.args === undefined ? {} : { args: call.args }),
          ...(call.command === undefined ? {} : { command: call.command }),
          ...(call.summaryFields === undefined ? {} : { summaryFields: call.summaryFields }),
          hasResult: row.status === "done" || row.status === "failed",
          ...(result === undefined ? {} : { output: result.text }),
          ...(row.status === "resultMissing" ? { resultMissing: true } : {}),
          ...(row.status === "interrupted" ? { interrupted: true } : {}),
          ...(row.truncated ? { truncated: true } : {}),
          ...(row.status === "failed" ? { isError: true } : {}),
        });
      }
      continue;
    }
    const record = row.record;
    if (row.kind === "user" && record.kind === "user") {
      items.push({
        kind: "user",
        text: record.text,
        ...(record.clientMessageId === undefined ? {} : { clientMessageId: record.clientMessageId }),
      });
      continue;
    }
    if ((row.kind === "thinking" || row.kind === "assistant") && (record.kind === "thinking" || record.kind === "assistant")) {
      items.push({
        kind: row.kind,
        text: record.text,
        ...(record.roundKey === undefined ? {} : { roundKey: record.roundKey }),
      });
      continue;
    }
    if (row.kind === "todo" && record.kind === "tool-call") {
      if (!Array.isArray(record.todos)) {
        items.push({ kind: "note", text: "历史待办无法解析" });
      } else {
        items.push({
          kind: "todo",
          todos: record.todos,
          ...(record.roundKey === undefined ? {} : { roundKey: record.roundKey }),
          ...(record.clientMessageId === undefined ? {} : { clientMessageId: record.clientMessageId }),
        });
      }
    }
  }
  return items;
}
```

- [ ] **Step 5: 跑测试确认通过（含既有行为回归）**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/historyPairing.spec.ts tests/client-huaanwork/sessionChannel.spec.ts`
Expected: PASS。sessionChannel.spec 全部既有用例是今日行为的钉子，任何红都是核心语义偏差——修核心，不改旧断言。

- [ ] **Step 6: 全量类型检查 + 测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS。

- [ ] **Step 7: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/historyPairing.ts dsh-plugin-huaanwork/src/client-huaanwork/logic/sessionChannel.ts dsh-plugin-huaanwork/tests/client-huaanwork/historyPairing.spec.ts
git commit -m "feat(huaanwork): share one history pairing core between chat and detail projections"
```

### Task 8: processGroup 纯投影 + ProcessGroup 组件 + 主对话渲染循环迁移

**Files:**
- Create: `dsh-plugin-huaanwork/src/client-huaanwork/logic/processGroup.ts`
- Create: `dsh-plugin-huaanwork/src/client-huaanwork/ProcessGroup.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts`（`ToolPanelItem` 两变体增 `groupToggled?: PanelToggle`；非 tool 变体补齐 `thought?/interrupted?/historical?/userToggled?`，I-1）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`（`ChatItem` 三变体增 `groupToggled`、`mainRows` 投影、渲染循环、`toggleProcessGroup`、`ChatRow.suppressInlineThinking`）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`（过程组 + 主对话间距）+ gen:styles
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/processGroup.spec.ts`（新增）、`ProcessGroupComponent.spec.ts`（新增，jsdom）、`appWiring.spec.ts`（迁移 `mainRows` 接线断言，I-2）

**Interfaces:**
- Consumes: `ToolPanelRow<T>`（含 D11 `userId`/`segmentFinal`）、`resolveThinkingContext` / `resolveThinking` / `shouldRenderThinking` / `ThinkingContextItem`、`aggregateCategoryCounts`、`ToolPanel` / `ThinkingPanel` 组件。
- Produces:
  - `export type ProcessGroupRow<T extends ToolPanelItem = ToolPanelItem> = ToolPanelRow<T> | { kind: "virtual-thinking"; assistantId: number; thought: string; userToggled?: "expand" | "collapse" }`
  - `export type MainChatRow<T extends ToolPanelItem = ToolPanelItem> = { kind: "item"; index: number; item: Exclude<T, { kind: "tool" }>; suppressInlineThinking?: boolean } | { kind: "panel"; panel: ToolPanelView } | { kind: "process-group"; groupAnchorId: number; run: ProcessGroupRow<T>[]; expanded: boolean; title: string; thinkingCount: number; panelCount: number; totalTools: number }`
  - `export function groupProcessRows<T extends ToolPanelItem & ThinkingContextItem>(toolRows: readonly ToolPanelRow<T>[], context: { items: readonly T[]; turnFinalByUserId?: Readonly<Record<number, boolean>>; turnFinalWithoutUser?: boolean; connectionLost: boolean }): MainChatRow<T>[]`
  - `export function processGroupTitle<T extends ToolPanelItem>(run: readonly ProcessGroupRow<T>[]): string`
  - `export function withProcessGroupToggle<T extends { id: number; groupToggled?: PanelToggle }>(items: readonly T[], groupAnchorId: number, next: PanelToggle): readonly T[]`
  - `ProcessGroup` props：`{ groupAnchorId: number; title: string; expanded: boolean; run: readonly ProcessGroupRow<ToolPanelItem & ThinkingContextItem>[]; totalTools: number; onToggleGroup: (next: PanelToggle) => void; onToggleThinking: (itemId: number, next: "expand" | "collapse") => void; onToggleToolPanel: (anchorId: number, next: PanelToggle) => void }`
  - `ThinkingPanel.anchorId` 放宽为 `number | string`（虚拟行传 `${assistantId}:think`）。

- [ ] **Step 1: 写失败测试 — processGroup.spec.ts**

```ts
import assert from "node:assert/strict";
import { test } from "vitest";
import { groupProcessRows, processGroupTitle, withProcessGroupToggle } from "../../src/client-huaanwork/logic/processGroup.ts";
import { projectToolPanels, type ToolPanelItem } from "../../src/client-huaanwork/logic/toolPanel.ts";

const content = (items: readonly ToolPanelItem[]) => items;

function project(items: ToolPanelItem[], turnFinalByUserId?: Record<number, boolean>) {
  const toolRows = projectToolPanels(items, { contentItems: content(items), connectionLost: false, ...(turnFinalByUserId === undefined ? {} : { turnFinalByUserId }) });
  return { toolRows, mainRows: groupProcessRows(toolRows, { items, connectionLost: false, ...(turnFinalByUserId === undefined ? {} : { turnFinalByUserId }) }) };
}

const doneTool = (id: number, name: string, roundKey: number): ToolPanelItem =>
  ({ id, kind: "tool", card: { key: `k${id}`, name, status: "end", hasResult: true, output: "ok", roundKey } });
const thinking = (id: number, roundKey: number): ToolPanelItem =>
  ({ id, kind: "thinking", thought: "想", roundKey });

test("D8: consecutive finished rows collapse only on segmentFinal or a later intervention card", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
    thinking(4, 20), doneTool(5, "bash", 20),
  ];
  // 回合未终结、无待决卡：保持外露。
  const live = project(items);
  assert.equal(live.mainRows.some((row) => row.kind === "process-group"), false);
  // 回合终结：收拢。
  const final = project(items, { 1: true });
  const groups = final.mainRows.filter((row) => row.kind === "process-group");
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].run.length : 0, 4);
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].expanded : true, false);
  // 待决卡在 run 之后任意位置（旁白隔开也算，R4-M4）。
  const withAsk: ToolPanelItem[] = [...items, { id: 6, kind: "assistant", text: "旁白" }, { id: 7, kind: "ask" }];
  const asked = project(withAsk);
  assert.equal(asked.mainRows.filter((row) => row.kind === "process-group").length, 1);
  assert.equal(asked.mainRows.some((row) => row.kind === "item" && row.item.kind === "ask"), true);
});

test("D8: narration, attachment, artifact, todo, note and run cards never collapse mid-turn", () => {
  for (const breaker of [
    { id: 6, kind: "assistant", text: "旁白" },
    { id: 6, kind: "attachment", sourceText: "{}" },
    { id: 6, kind: "artifact" },
    { id: 6, kind: "todo" },
    { id: 6, kind: "note", text: "继续" },
    { id: 6, kind: "subagent-run" },
    { id: 6, kind: "expert-team-run" },
  ] as ToolPanelItem[]) {
    const items: ToolPanelItem[] = [
      { id: 1, kind: "user" },
      thinking(2, 10), doneTool(3, "read", 10),
      breaker,
      thinking(4, 20), doneTool(5, "bash", 20),
    ];
    const { mainRows } = project(items);
    assert.equal(mainRows.some((row) => row.kind === "process-group"), false, `breaker ${breaker.kind}`);
    assert.equal(mainRows.filter((row) => row.kind === "item" && row.item.id === 6).length, 1, "breaker stays top-level");
  }
});

test("failed/interrupted panels and interrupted thinking break the run; single rows never wrap", () => {
  const failed: ToolPanelItem = { id: 3, kind: "tool", card: { key: "f", name: "bash", status: "end", hasResult: true, isError: true, roundKey: 10 } };
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), failed, thinking(4, 20), doneTool(5, "read", 20),
  ];
  const { mainRows } = project(items, { 1: true });
  // failed 看板顶层外露（M-9）；其后的 thinking+done 仍会收拢，但组内绝不含 failed 看板。
  assert.equal(mainRows.some((row) => row.kind === "panel"), true, "failed panel stays top-level");
  const groups = mainRows.filter((row) => row.kind === "process-group");
  assert.equal(groups.length, 1);
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].run.some((row) => row.kind === "panel" && row.panel.anchorId === 3) : true, false);
  const one: ToolPanelItem[] = [{ id: 1, kind: "user" }, doneTool(2, "read", 10)];
  assert.equal(project(one, { 1: true }).mainRows.some((row) => row.kind === "process-group"), false, "L===1 never wraps");
  const single: ToolPanelItem[] = [{ id: 1, kind: "user" }, thinking(2, 10), doneTool(3, "read", 10)];
  assert.equal(project(single, { 1: true }).mainRows.filter((row) => row.kind === "process-group").length, 1);
  const interruptedThink: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", thought: "想", roundKey: 10, interrupted: true },
    doneTool(3, "read", 10), doneTool(4, "bash", 10),
  ];
  const broken = project(interruptedThink, { 1: true });
  assert.equal(broken.mainRows.some((row) => row.kind === "item" && row.item.id === 2), true);
});

test("manual priorities: groupToggled beats member expand; member expand opens the group", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
  ];
  const memberOpen = items.map((item) => item.id === 2 ? { ...item, userToggled: "expand" as const } : item);
  const { mainRows } = project(memberOpen, { 1: true });
  const group = mainRows.find((row) => row.kind === "process-group");
  assert.equal(group?.kind === "process-group" ? group.expanded : false, true);
  const collapsed = withProcessGroupToggle(memberOpen, 2, "collapse");
  const collapsedRows = groupProcessRows(
    projectToolPanels(collapsed, { contentItems: content(collapsed), connectionLost: false, turnFinalByUserId: { 1: true } }),
    { items: collapsed, connectionLost: false, turnFinalByUserId: { 1: true } },
  );
  const collapsedGroup = collapsedRows.find((row) => row.kind === "process-group");
  assert.equal(collapsedGroup?.kind === "process-group" ? collapsedGroup.expanded : true, false);
  assert.equal(withProcessGroupToggle(items, 99, "expand"), items);
});

test("last-step inline think absorbs as virtual-thinking; assistant stays top-level suppressed", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    doneTool(2, "read", 10),
    { id: 3, kind: "assistant", text: "<think>收尾想</think>最终答案", roundKey: 10 },
  ];
  const { mainRows } = project(items, { 1: true });
  const group = mainRows.find((row) => row.kind === "process-group");
  assert.equal(group?.kind === "process-group" ? group.run.length : 0, 2);
  const virtual = group?.kind === "process-group" ? group.run[1] : undefined;
  assert.equal(virtual?.kind, "virtual-thinking");
  assert.equal(virtual?.kind === "virtual-thinking" ? virtual.assistantId : 0, 3);
  assert.equal(virtual?.kind === "virtual-thinking" ? virtual.thought : "", "收尾想");
  const assistantRow = mainRows.find((row) => row.kind === "item" && row.item.kind === "assistant");
  assert.equal(assistantRow?.kind === "item" ? assistantRow.suppressInlineThinking : false, true);
  assert.equal(assistantRow?.kind === "item" ? assistantRow.index : -1, 2, "item rows keep original index (R4-I2)");
  assert.equal(group?.kind === "process-group" ? group.thinkingCount : 0, 1);
  assert.equal(group?.kind === "process-group" ? group.panelCount : 0, 1);
  assert.equal(group?.kind === "process-group" ? group.totalTools : 0, 1);
  // 未收拢时不吸收：内联思考仍挂在 assistant 行上。
  const live = project(items);
  assert.equal(live.mainRows.some((row) => row.kind === "item" && row.item.kind === "assistant" && row.suppressInlineThinking === true), false);
});

test("narration with inline think flushes before later steps without reordering (C-1)", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    doneTool(2, "read", 10),
    { id: 3, kind: "assistant", text: "<think>旁白想</think>先读完", roundKey: 10 },
    doneTool(4, "grep", 20),
    { id: 5, kind: "assistant", text: "终答", roundKey: 20 },
  ];
  // 未终结态：顺序严格保持，旁白不得被推到 doneTool(4) 之后。
  const live = project(items);
  assert.deepEqual(
    live.mainRows.map((row) => row.kind === "panel" ? `panel:${row.panel.anchorId}` : row.kind === "item" ? `item:${row.item.id}` : "group"),
    ["item:1", "panel:2", "item:3", "panel:4", "item:5"],
  );
  const liveNarration = live.mainRows[2];
  assert.equal(liveNarration?.kind === "item" ? liveNarration.suppressInlineThinking : undefined, undefined);
  // 终结态：panel:4 不得跨旁白并入前组；前组吸收旁白的内联思考并紧接其可见气泡。
  const final = project(items, { 1: true });
  assert.deepEqual(
    final.mainRows.map((row) => row.kind === "panel" ? `panel:${row.panel.anchorId}` : row.kind === "item" ? `item:${row.item.id}` : `group:${row.groupAnchorId}`),
    ["item:1", "group:2", "item:3", "panel:4", "item:5"],
  );
  const group = final.mainRows[1];
  assert.deepEqual(
    group?.kind === "process-group" ? group.run.map((row) => row.kind === "panel" ? `panel:${row.panel.anchorId}` : row.kind === "virtual-thinking" ? `virtual:${row.assistantId}` : "other") : [],
    ["panel:2", "virtual:3"],
  );
  const finalNarration = final.mainRows[2];
  assert.equal(finalNarration?.kind === "item" ? finalNarration.suppressInlineThinking : false, true);
});

test("native reasoning model: independent thinking absorbs without virtual rows", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
    { id: 4, kind: "assistant", text: "最终答案", roundKey: 10 },
  ];
  const { mainRows } = project(items, { 1: true });
  const group = mainRows.find((row) => row.kind === "process-group");
  assert.equal(group?.kind === "process-group" ? group.run.some((row) => row.kind === "virtual-thinking") : true, false);
  assert.equal(group?.kind === "process-group" ? group.title : "", "思考 1 次 · 读取 1 个文件");
});

test("processGroupTitle shapes and user-turn boundaries", () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    thinking(2, 10), doneTool(3, "read", 10),
    { id: 4, kind: "user" },
    thinking(5, 20), doneTool(6, "bash", 20),
  ];
  const { mainRows } = project(items, { 1: true, 4: true });
  const groups = mainRows.filter((row) => row.kind === "process-group");
  assert.equal(groups.length, 2, "never merge across started user messages");
  assert.equal(groups[0]?.kind === "process-group" ? groups[0].groupAnchorId : 0, 2);
  // 同 roundKey 的多工具会合并成一个看板（L===1 不收拢）；跨 step 的两个看板才成组。
  const toolsOnly: ToolPanelItem[] = [{ id: 1, kind: "user" }, doneTool(2, "read", 10), doneTool(3, "grep", 20)];
  const toolGroup = project(toolsOnly, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(toolGroup?.kind === "process-group" ? toolGroup.title : "", "已执行 2 步 · 读取 1 个文件，搜索 1 次");
  const thinksOnly: ToolPanelItem[] = [{ id: 1, kind: "user" }, thinking(2, 10), thinking(3, 20)];
  const thinkGroup = project(thinksOnly, { 1: true }).mainRows.find((row) => row.kind === "process-group");
  assert.equal(thinkGroup?.kind === "process-group" ? thinkGroup.title : "", "思考 2 次");
  assert.equal(processGroupTitle([]), "思考 0 次");
});

test("live thinking never merges; finished runs collapse on turn final", () => {
  const liveItems: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", thought: "正在想", roundKey: 10 },
  ];
  const live = project(liveItems);
  assert.equal(live.mainRows.some((row) => row.kind === "item" && row.item.id === 2), true);
  assert.equal(live.mainRows.some((row) => row.kind === "process-group"), false);
  // 工具出现即结束思考（§4.3 条件 6）；回合终结后两行收拢。
  const items: ToolPanelItem[] = [...liveItems, doneTool(3, "read", 10)];
  const final = project(items, { 1: true });
  assert.equal(final.mainRows.some((row) => row.kind === "process-group"), true);
});
```

- [ ] **Step 2: 写失败测试 — ProcessGroupComponent.spec.ts（jsdom）**

```tsx
// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import ProcessGroup from "../../src/client-huaanwork/ProcessGroup.tsx";
import { projectToolPanels, type ToolPanelItem } from "../../src/client-huaanwork/logic/toolPanel.ts";
import { groupProcessRows } from "../../src/client-huaanwork/logic/processGroup.ts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function mount(element: ReactElement): Promise<HTMLDivElement> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(element); });
  return container;
}

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container?.remove();
  container = undefined;
  vi.unstubAllGlobals();
});

function groupFixture() {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "thinking", thought: "想", roundKey: 10 },
    { id: 3, kind: "tool", card: { key: "k", name: "read", status: "end", hasResult: true, output: "ok", roundKey: 10 } },
  ];
  const toolRows = projectToolPanels(items, { contentItems: items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const mainRows = groupProcessRows(toolRows, { items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const group = mainRows.find((row) => row.kind === "process-group");
  if (group?.kind !== "process-group") throw new Error("expected group");
  return group;
}

it("renders a collapsed summary row and mounts children on expand", async () => {
  const group = groupFixture();
  const toggles: string[] = [];
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: false,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: (next) => toggles.push(next),
    onToggleThinking: () => undefined,
    onToggleToolPanel: () => undefined,
  }));
  const section = view.querySelector<HTMLElement>(".process-group")!;
  expect(section.getAttribute("data-group-anchor-id")).toBe("2");
  expect(section.getAttribute("data-step-count")).toBe("2");
  expect(section.getAttribute("data-tool-count")).toBe("1");
  const button = view.querySelector<HTMLButtonElement>(".process-group-toggle")!;
  expect(button.getAttribute("aria-expanded")).toBe("false");
  expect(button.getAttribute("aria-controls")).toBeNull();
  expect(button.textContent).toContain("思考 1 次 · 读取 1 个文件");
  expect(view.querySelector(".process-group-body")).toBeNull();
  await act(async () => { button.click(); });
  expect(toggles).toEqual(["expand"]);
});

it("expanded group mounts thinking and tool children with rail body and unique ids", async () => {
  const group = groupFixture();
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: true,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: () => undefined,
    onToggleThinking: () => undefined,
    onToggleToolPanel: () => undefined,
  }));
  const body = view.querySelector<HTMLElement>(".process-group-body")!;
  expect(body.id).toBeTruthy();
  expect(view.querySelector(".process-group-toggle")?.getAttribute("aria-controls")).toBe(body.id);
  expect(body.querySelectorAll(".thinking-panel")).toHaveLength(1);
  expect(body.querySelectorAll(".tool-panel")).toHaveLength(1);
});

it("virtual thinking rows use the :think key and anchor, toggling the original assistant id", async () => {
  const items: ToolPanelItem[] = [
    { id: 1, kind: "user" },
    { id: 2, kind: "tool", card: { key: "k", name: "read", status: "end", hasResult: true, output: "ok", roundKey: 10 } },
    { id: 3, kind: "assistant", text: "<think>收尾</think>答案", roundKey: 10 },
  ];
  const toolRows = projectToolPanels(items, { contentItems: items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const mainRows = groupProcessRows(toolRows, { items, connectionLost: false, turnFinalByUserId: { 1: true } });
  const group = mainRows.find((row) => row.kind === "process-group");
  if (group?.kind !== "process-group") throw new Error("expected group");
  const toggled: number[] = [];
  const view = await mount(createElement(ProcessGroup, {
    groupAnchorId: group.groupAnchorId,
    title: group.title,
    expanded: true,
    run: group.run,
    totalTools: group.totalTools,
    onToggleGroup: () => undefined,
    onToggleThinking: (itemId) => toggled.push(itemId),
    onToggleToolPanel: () => undefined,
  }));
  const virtual = view.querySelector<HTMLElement>('[data-anchor-id="3:think"]');
  expect(virtual).not.toBeNull();
  const button = virtual!.querySelector<HTMLButtonElement>("button.thinking-disclosure")!;
  await act(async () => { button.click(); });
  expect(toggled).toEqual([3]);
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/processGroup.spec.ts tests/client-huaanwork/ProcessGroupComponent.spec.ts`
Expected: FAIL。

- [ ] **Step 4: 实现 processGroup.ts**

```ts
/**
 * 主对话纯投影过程组（规格 §6，D8 方案 A）：只消费 projectToolPanels 的行与
 * D11 回合身份，不重算边界；右栏 selectProgressPanelModel 不受影响。
 */
import {
  resolveThinking,
  resolveThinkingContext,
  shouldRenderThinking,
  type ThinkingContextItem,
} from "./thinkingPanel.ts";
import type { PanelToggle, ToolPanelItem, ToolPanelRow, ToolPanelView } from "./toolPanel.ts";
import { aggregateCategoryCounts } from "./toolSummary.ts";

export type ProcessGroupRow<T extends ToolPanelItem = ToolPanelItem> =
  | ToolPanelRow<T>
  | { kind: "virtual-thinking"; assistantId: number; thought: string; userToggled?: "expand" | "collapse" };

export type MainChatRow<T extends ToolPanelItem = ToolPanelItem> =
  | { kind: "item"; index: number; item: Exclude<T, { kind: "tool" }>; suppressInlineThinking?: boolean }
  | { kind: "panel"; panel: ToolPanelView }
  | { kind: "process-group"; groupAnchorId: number; run: ProcessGroupRow<T>[];
      expanded: boolean; title: string; thinkingCount: number; panelCount: number; totalTools: number };

const INTERVENTION_KINDS = new Set(["ask", "input", "agent-confirm", "skill-confirm", "skill-success"]);

type GroupContext<T extends ToolPanelItem & ThinkingContextItem> = {
  items: readonly T[];
  turnFinalByUserId?: Readonly<Record<number, boolean>>;
  turnFinalWithoutUser?: boolean;
  connectionLost: boolean;
};

function liveOf<T extends ToolPanelItem & ThinkingContextItem>(row: ToolPanelRow<T>, context: GroupContext<T>): boolean {
  if (row.kind !== "item") return false;
  return resolveThinkingContext({
    items: context.items,
    index: row.index,
    ...(context.turnFinalByUserId === undefined ? {} : { turnFinalByUserId: context.turnFinalByUserId }),
    ...(context.turnFinalWithoutUser === undefined ? {} : { turnFinalWithoutUser: context.turnFinalWithoutUser }),
    connectionLost: context.connectionLost,
    historical: row.item.historical === true,
  }).live;
}

function isMergeable<T extends ToolPanelItem & ThinkingContextItem>(row: ToolPanelRow<T>, context: GroupContext<T>): boolean {
  if (row.kind === "panel") return row.panel.status === "done";
  const item = row.item;
  if (item.kind === "thinking") {
    return shouldRenderThinking(item.thought ?? "") && item.interrupted !== true && !liveOf(row, context);
  }
  if (item.kind === "assistant") {
    const resolved = resolveThinking({ reasoning: "", assistantText: item.text ?? "" });
    return shouldRenderThinking(resolved.thought)
      && resolved.visible.trim().length === 0
      && item.interrupted !== true
      && !liveOf(row, context)
      && !hasNativeReasoningBefore(context.items, row.index);
  }
  return false;
}

/** 同轮无独立 thinking（thinkingBefore 的本地等价；不反向 import App；跳过空白 thinking 对齐 ChatRow）。 */
function hasNativeReasoningBefore<T extends ThinkingContextItem>(items: readonly T[], index: number): boolean {
  const target = items[index];
  const roundKey = target?.kind === "assistant" ? target.roundKey : undefined;
  for (let i = index - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (!item) continue;
    if (item.kind === "user") return false;
    if (item.kind !== "thinking" || !shouldRenderThinking(item.thought ?? "")) continue;
    if (roundKey === undefined || item.roundKey === undefined || item.roundKey === roundKey) return true;
    return false;
  }
  return false;
}

function countGroup<T extends ToolPanelItem>(run: readonly ProcessGroupRow<T>[]): { thinkingCount: number; panelCount: number; totalTools: number } {
  let thinkingCount = 0;
  let panelCount = 0;
  let totalTools = 0;
  for (const row of run) {
    if (row.kind === "panel") {
      panelCount += 1;
      totalTools += row.panel.count;
    } else if (row.kind === "virtual-thinking") {
      thinkingCount += 1;
    } else if (row.item.kind === "thinking" || row.item.kind === "assistant") {
      thinkingCount += 1;
    }
  }
  return { thinkingCount, panelCount, totalTools };
}

export function processGroupTitle<T extends ToolPanelItem>(run: readonly ProcessGroupRow<T>[]): string {
  const { thinkingCount, panelCount } = countGroup(run);
  const aggregate = aggregateCategoryCounts(run.flatMap((row) => row.kind === "panel" ? row.panel.tools : []));
  if (thinkingCount > 0 && panelCount > 0) return `思考 ${thinkingCount} 次 · ${aggregate}`;
  if (panelCount > 0) return `已执行 ${panelCount} 步 · ${aggregate}`;
  return `思考 ${thinkingCount} 次`;
}

function groupExpanded<T extends ToolPanelItem & ThinkingContextItem>(
  anchor: T | undefined,
  run: readonly ProcessGroupRow<T>[],
): boolean {
  if (anchor?.groupToggled === "expand") return true;
  if (anchor?.groupToggled === "collapse") return false;
  for (const row of run) {
    if (row.kind === "panel" && row.panel.panelToggled === "expand") return true;
    if (row.kind === "item" && row.item.userToggled === "expand") return true;
    if (row.kind === "virtual-thinking" && row.userToggled === "expand") return true;
  }
  return false;
}

export function groupProcessRows<T extends ToolPanelItem & ThinkingContextItem>(
  toolRows: readonly ToolPanelRow<T>[],
  context: GroupContext<T>,
): MainChatRow<T>[] {
  // 后缀待决卡标记：同一用户回合内、run 之后任意位置出现即满足 D8 条件 2。
  const interventionAfter: boolean[] = new Array<boolean>(toolRows.length).fill(false);
  let seen = false;
  let suffixUserId: number | undefined;
  for (let i = toolRows.length - 1; i >= 0; i -= 1) {
    const row = toolRows[i];
    if (!row) continue;
    if (row.userId !== suffixUserId) {
      suffixUserId = row.userId;
      seen = false;
    }
    interventionAfter[i] = seen;
    if (row.kind === "item" && INTERVENTION_KINDS.has(row.item.kind)) seen = true;
  }

  const out: MainChatRow<T>[] = [];
  let run: ProcessGroupRow<T>[] = [];
  let runStart = -1;
  let runUserId: number | undefined;
  let pendingAssistant: { index: number; item: Exclude<T, { kind: "tool" }> } | undefined;

  const flush = (): void => {
    const first = run[0];
    if (!first) {
      run = [];
      pendingAssistant = undefined;
      return;
    }
    // virtual 行只在尾部吸收，run[0] 必为真实投影行（D11 携带 segmentFinal）。
    const segmentFinal = first.kind === "virtual-thinking" ? false : first.segmentFinal;
    const collapse = run.length >= 2 && (segmentFinal || interventionAfter[runStart] === true);
    if (collapse) {
      const anchorId = first.kind === "panel" ? first.panel.anchorId : first.kind === "item" ? first.item.id : first.assistantId;
      out.push({
        kind: "process-group",
        groupAnchorId: anchorId,
        run,
        expanded: groupExpanded(context.items.find((item) => item.id === anchorId), run),
        title: processGroupTitle(run),
        ...countGroup(run),
      });
      if (pendingAssistant) {
        out.push({ kind: "item", index: pendingAssistant.index, item: pendingAssistant.item, suppressInlineThinking: true });
      }
    } else {
      for (const row of run) {
        if (row.kind === "virtual-thinking") continue;
        if (row.kind === "panel") out.push({ kind: "panel", panel: row.panel });
        else out.push({ kind: "item", index: row.index, item: row.item });
      }
      if (pendingAssistant) out.push({ kind: "item", index: pendingAssistant.index, item: pendingAssistant.item });
    }
    run = [];
    runStart = -1;
    pendingAssistant = undefined;
  };

  for (let i = 0; i < toolRows.length; i += 1) {
    const row = toolRows[i];
    if (!row) continue;
    if (run.length > 0 && row.userId !== runUserId) flush();
    runUserId = row.userId;
    if (isMergeable(row, context)) {
      if (run.length === 0) runStart = i;
      run.push(row);
      continue;
    }
    // 末步内联 think 吸收（§6.2）：只在有前序 run 时尝试；立即 flush 严防旁白后继步骤跨阻断归并或气泡乱序（C-1）。
    if (row.kind === "item" && row.item.kind === "assistant" && run.length >= 1) {
      const item = row.item;
      const resolved = resolveThinking({ reasoning: "", assistantText: item.text ?? "" });
      if (
        shouldRenderThinking(resolved.thought)
        && resolved.visible.trim().length > 0
        && item.interrupted !== true
        && !liveOf(row, context)
        && !hasNativeReasoningBefore(context.items, row.index)
      ) {
        run.push({
          kind: "virtual-thinking",
          assistantId: item.id,
          thought: resolved.thought,
          ...(item.userToggled === undefined ? {} : { userToggled: item.userToggled }),
        });
        pendingAssistant = { index: row.index, item: row.item };
        flush();
        continue;
      }
    }
    flush();
    if (row.kind === "panel") out.push({ kind: "panel", panel: row.panel });
    else out.push({ kind: "item", index: row.index, item: row.item });
  }
  flush();
  return out;
}

export function withProcessGroupToggle<T extends { id: number; groupToggled?: PanelToggle }>(
  items: readonly T[],
  groupAnchorId: number,
  next: PanelToggle,
): readonly T[] {
  const index = items.findIndex((item) => item.id === groupAnchorId);
  if (index < 0) return items;
  const current = items[index];
  if (!current || current.groupToggled === next) return items;
  const slice = items.slice();
  slice[index] = { ...current, groupToggled: next };
  return slice;
}
```

- [ ] **Step 5: 实现 ProcessGroup.tsx**

```tsx
import { useId } from "react";
import type { ProcessGroupRow } from "./logic/processGroup.ts";
import { resolveThinking, type ThinkingContextItem } from "./logic/thinkingPanel.ts";
import type { PanelToggle, ToolPanelItem } from "./logic/toolPanel.ts";
import ToolPanel from "./ToolPanel.tsx";
import { ThinkingPanel } from "./ThinkingPanel.tsx";

export default function ProcessGroup({
  groupAnchorId,
  title,
  expanded,
  run,
  totalTools,
  onToggleGroup,
  onToggleThinking,
  onToggleToolPanel,
}: {
  groupAnchorId: number;
  title: string;
  expanded: boolean;
  run: readonly ProcessGroupRow<ToolPanelItem & ThinkingContextItem>[];
  totalTools: number;
  onToggleGroup: (next: PanelToggle) => void;
  onToggleThinking: (itemId: number, next: "expand" | "collapse") => void;
  onToggleToolPanel: (anchorId: number, next: PanelToggle) => void;
}) {
  const bodyId = useId();
  return (
    <section
      className="process-group"
      data-group-anchor-id={groupAnchorId}
      data-step-count={run.length}
      data-tool-count={totalTools}
    >
      <button
        type="button"
        className="process-group-toggle"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        onClick={() => onToggleGroup(expanded ? "collapse" : "expand")}
      >
        <span className="process-group-title">{title}</span>
        <svg className={`tool-chevron${expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded ? (
        <div className="process-group-body" id={bodyId}>
          {run.map((row) => {
            if (row.kind === "panel") {
              return <ToolPanel key={row.panel.anchorId} panel={row.panel} onToggle={onToggleToolPanel} />;
            }
            if (row.kind === "virtual-thinking") {
              return (
                <ThinkingPanel
                  key={`${row.assistantId}:think`}
                  anchorId={`${row.assistantId}:think`}
                  thought={row.thought}
                  live={false}
                  userToggled={row.userToggled ?? null}
                  onToggle={(next) => onToggleThinking(row.assistantId, next)}
                />
              );
            }
            const item = row.item;
            if (item.kind === "thinking") {
              return (
                <ThinkingPanel
                  key={item.id}
                  anchorId={item.id}
                  thought={item.thought ?? ""}
                  live={false}
                  interrupted={item.interrupted === true}
                  userToggled={item.userToggled ?? null}
                  onToggle={(next) => onToggleThinking(item.id, next)}
                />
              );
            }
            if (item.kind === "assistant") {
              return (
                <ThinkingPanel
                  key={item.id}
                  anchorId={item.id}
                  thought={resolveThinking({ reasoning: "", assistantText: item.text ?? "" }).thought}
                  live={false}
                  interrupted={item.interrupted === true}
                  userToggled={item.userToggled ?? null}
                  onToggle={(next) => onToggleThinking(item.id, next)}
                />
              );
            }
            return null;
          })}
        </div>
      ) : null}
    </section>
  );
}
```

`ThinkingPanel.tsx`：`anchorId?: number` 放宽为 `anchorId?: number | string`。

- [ ] **Step 6: App.tsx 渲染循环迁移**

1. `ChatItem` 的 thinking / assistant / tool 三个变体各增 `groupToggled?: "expand" | "collapse";`。`toolPanel.ts` `ToolPanelItem` 两变体各增 `groupToggled?: PanelToggle;`；**非 tool 变体同时补齐思考相关可选字段**（I-1，与 `ChatItem` 形状对齐，夹具与 `resolveThinkingContext` 读 `thought` 一致）：
```ts
      thought?: string;
      interrupted?: boolean;
      historical?: boolean;
      userToggled?: "expand" | "collapse";
```
2. import 追加 `groupProcessRows, withProcessGroupToggle`（logic/processGroup.ts）与 `ProcessGroup`（./ProcessGroup.tsx）。
3. 在 `toolRows` useMemo 之后追加：
```ts
  /** 主对话纯投影过程组（规格 §6）：右栏 progressModel 仍直接消费 toolRows。 */
  const mainRows = useMemo(() => groupProcessRows(toolRows, {
    items,
    turnFinalByUserId: activeChat.turnFinalByUserId,
    turnFinalWithoutUser: activeChat.turnFinalWithoutUser,
    connectionLost: sidecarDead,
  }), [toolRows, items, activeChat.turnFinalByUserId, activeChat.turnFinalWithoutUser, sidecarDead]);
```
4. `toggleToolPanel` 之后追加：
```ts
  /** 过程组手动开合记在组首锚点条目上（规格 §3.1）。 */
  function toggleProcessGroup(groupAnchorId: number, next: PanelToggle) {
    setChatTabs((prev) => prev.map((tab) => {
      const items = withProcessGroupToggle(tab.items, groupAnchorId, next);
      return items === tab.items ? tab : { ...tab, items: [...items] };
    }));
  }
```
5. 渲染循环 `{toolRows.map((row) => row.kind === "panel" ? (...` 整体替换为：
```tsx
                {mainRows.map((row) => row.kind === "panel" ? (
                  <ToolPanel key={row.panel.anchorId} panel={row.panel} onToggle={toggleToolPanel} />
                ) : row.kind === "process-group" ? (
                  <ProcessGroup
                    key={row.groupAnchorId}
                    groupAnchorId={row.groupAnchorId}
                    title={row.title}
                    expanded={row.expanded}
                    run={row.run}
                    totalTools={row.totalTools}
                    onToggleGroup={(next) => toggleProcessGroup(row.groupAnchorId, next)}
                    onToggleThinking={toggleThinking}
                    onToggleToolPanel={toggleToolPanel}
                  />
                ) : (
                  <Fragment key={row.item.id}>
                    <ChatRow
                      item={row.item}
                      suppressInlineThinking={row.suppressInlineThinking === true}
                      /* 其余 props 与既有调用完全一致（blocked/hostUnavailable/subagent/expertTeam/
                         onAnswer/onInput/onThinkingToggle/onOpenAttachment/onOpenArtifact/onRetryArtifact/
                         onCancelWaiting/onSkillConsent/onSkillRevise/onSkillCancel/onSkillGoToMine/
                         reasoning/live），reasoning 仍取 thinkingBefore(items, row.index)。 */
                    />
                    {citationAnchors.has(row.item.id) ? (
                      <KnowledgeCitationBar
                        citations={citationAnchors.get(row.item.id) ?? NO_KNOWLEDGE_CITATIONS}
                        onOpen={openKnowledgeCitation}
                      />
                    ) : null}
                  </Fragment>
                ))}
```
实现时保留既有 ChatRow 全部 props 原样（上面注释不是省略授权——逐字保留现有调用点的 props，仅新增 `suppressInlineThinking`）。
6. `ChatRow` 增 prop `suppressInlineThinking = false`（`suppressInlineThinking?: boolean`）；assistant 分支内联思考渲染条件改 `{shouldRenderThinking(panelThought) && !suppressInlineThinking ? (...) : null}`。
7. **迁移既有接线断言（I-2）**：`tests/client-huaanwork/appWiring.spec.ts` 中 `"App projects only the final chat rows and persists panel toggle on the anchor item"`（`:1303`）把 `assert.match(APP_SOURCE, /toolRows\.map\(\(row\) =>/)` 改为断言 `mainRows = useMemo(() => groupProcessRows(toolRows, {`、`withProcessGroupToggle(tab.items, groupAnchorId, next)` 与 `mainRows.map((row) =>`。

- [ ] **Step 7: 过程组样式与主对话间距（styles.css）**

在工具面板段之后追加：

```css
/* ---- 过程组（2026-12-26 方案二） ---- */

.process-group {
  display: flex;
  flex-direction: column;
  align-items: stretch;
}

.process-group-toggle {
  appearance: none;
  border: 0;
  background: transparent;
  font: inherit;
  color: inherit;
  cursor: pointer;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 28px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  color: var(--text-muted);
}

.process-group-toggle:hover {
  background: color-mix(in srgb, var(--text) 4.5%, transparent);
}

.process-group-toggle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.process-group-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.process-group-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-left: 13px;
  padding-left: 12px;
  border-left: 1.5px solid var(--border-strong);
}

/* 主对话：连续过程行收紧间距（12px gap - 8px = 4px），过程区与气泡/卡片维持呼吸间距。 */
.chat-log > .thinking-panel + .thinking-panel,
.chat-log > .thinking-panel + .tool-panel,
.chat-log > .tool-panel + .thinking-panel,
.chat-log > .tool-panel + .tool-panel,
.chat-log > .process-group + .thinking-panel,
.chat-log > .process-group + .tool-panel,
.chat-log > .thinking-panel + .process-group,
.chat-log > .tool-panel + .process-group,
.chat-log > .process-group + .process-group {
  margin-top: -8px;
}
```

- [ ] **Step 8: gen:styles + 跑测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork gen:styles && corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/processGroup.spec.ts tests/client-huaanwork/ProcessGroupComponent.spec.ts tests/client-huaanwork/appWiring.spec.ts tests/client-huaanwork/styles-generated.spec.ts`
Expected: PASS。

- [ ] **Step 9: 全量类型检查 + 测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS。

- [ ] **Step 10: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/processGroup.ts dsh-plugin-huaanwork/src/client-huaanwork/ProcessGroup.tsx dsh-plugin-huaanwork/src/client-huaanwork/logic/toolPanel.ts dsh-plugin-huaanwork/src/client-huaanwork/App.tsx dsh-plugin-huaanwork/src/client-huaanwork/ThinkingPanel.tsx dsh-plugin-huaanwork/src/client-huaanwork/styles.css dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts dsh-plugin-huaanwork/tests/client-huaanwork/processGroup.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/ProcessGroupComponent.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/appWiring.spec.ts
git commit -m "feat(huaanwork): collapse finished process runs at turn end or pending cards (D8)"
```

### Task 9: HistoryDetailPane 重写 — 共用配对核心 + 只读同构披露行

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/HistoryDetailPane.tsx`
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/styles.css`（历史详情间距）+ gen:styles
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/HistoryDetailPane.spec.ts`（新增，jsdom）

**Interfaces:**
- Consumes: `pairHistoryDetailRecords` / `HistoryDetailRow`（Task 7）、`toolCallSummary` / `STATUS_TEXT`（Task 2）、`resolveThinking`、`ThinkingPanel`（Task 5）、`RESULT_PRESENT_FAILURE_NOTE`（sessionChannel re-export）。
- Produces: 只读详情 DOM——思考走 `ThinkingPanel`（historical，默认收起）；配对工具行走与单工具看板同构的 `section.tool-panel.tool-panel-single` + `button.tool-panel-title`（默认收起，一次点击展开 `参数 · {name}` / `结果`）；孤儿真实结果保留独立只读披露行；每行 React key `${row.index}:${recordKeyOf(...)}`。`SessionLogView` / `formatSessionTime` 导出不变。

- [ ] **Step 1: 写失败测试 — HistoryDetailPane.spec.ts**

```tsx
// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import HistoryDetailPane, { type SessionLogView } from "../../src/client-huaanwork/HistoryDetailPane.tsx";
import type { SessionDetailRecord } from "../../src/client-huaanwork/rpc-types.ts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;

async function mount(element: ReactElement): Promise<HTMLDivElement> {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(element); });
  return container;
}

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container?.remove();
  container = undefined;
  vi.unstubAllGlobals();
});

function viewOf(records: SessionDetailRecord[]): SessionLogView {
  return { sessionId: "s1", title: "历史", log: "", records, cwd: "/repo" };
}

const RECORDS: SessionDetailRecord[] = [
  { kind: "user", time: 1, text: "问" },
  { kind: "thinking", time: 2, text: "想" },
  { kind: "tool-call", time: 3, name: "read", callId: "r1", args: '{"file_path":"/repo/src/a.ts"}' },
  { kind: "tool-result", time: 4, callId: "r1", isError: false, text: "内容" },
  { kind: "tool-call", time: 5, name: "bash", callId: "b1", command: "sleep 20" },
  { kind: "tool-result", time: 6, callId: "b1", isError: true, text: "synthetic english", synthetic: "interrupted" },
  { kind: "tool-call", time: 7, name: "grep", callId: "g1" },
  { kind: "tool-result", time: 8, callId: "g1", isError: true, text: "hidden body", synthetic: "hidden" },
  // 无 callId 待办：今日不记计数器，快照独立渲染，不吸收后续结果（I-5）。
  { kind: "tool-call", time: 9, name: "todo_write", todos: [{ content: "核对", status: "pending" }] },
  // 非法 todo_write 参数：覆盖「历史待办无法解析」提示（M-3）。
  { kind: "tool-call", time: 9.5, name: "todo_write", args: '{"todos":"bad"}' },
  { kind: "tool-call", time: 10, name: "result_present", callId: "p1" },
  { kind: "tool-result", time: 11, callId: "p1", isError: true, text: "artifact-write-failed" },
  { kind: "tool-result", time: 12, callId: "orphan", isError: false, text: "孤儿成功正文" },
];

async function mountPane(): Promise<HTMLDivElement> {
  return mount(createElement(HistoryDetailPane, {
    view: viewOf(RECORDS), busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
}

it("thinking renders collapsed with ghost disclosure; tool rows pair and expand once", async () => {
  const view = await mountPane();
  const thinking = view.querySelector<HTMLButtonElement>(".thinking-panel .thinking-disclosure")!;
  expect(thinking.getAttribute("aria-expanded")).toBe("false");
  const panels = [...view.querySelectorAll<HTMLElement>(".session-detail .tool-panel")];
  expect(panels.length).toBeGreaterThanOrEqual(3);
  const read = panels.find((panel) => panel.querySelector(".tool-summary-primary")?.textContent === "a.ts")!;
  const title = read.querySelector<HTMLButtonElement>(".tool-panel-title")!;
  expect(title.getAttribute("aria-expanded")).toBe("false");
  await act(async () => { title.click(); });
  expect(read.textContent).toContain("参数 · read");
  expect(read.textContent).toContain("内容");
  expect(read.querySelector(".tool-panel-entry-title")).toBeNull();
});

it("interrupted and resultMissing stay honest, never red failed; result_present failure note exact", async () => {
  const view = await mountPane();
  const interrupted = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.classList.contains("tool-panel-interrupted"))!;
  expect(interrupted.querySelector(".tool-status-word")?.textContent).toBe("已中断");
  expect(interrupted.classList.contains("tool-panel-failed")).toBe(false);
  await act(async () => { interrupted.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  expect(interrupted.textContent).toContain("已中断");
  expect(interrupted.textContent).not.toContain("synthetic english");
  const missing = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.classList.contains("tool-panel-resultMissing"))!;
  await act(async () => { missing.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  expect(missing.textContent).toContain("历史记录未保存结果");
  expect(view.textContent).toContain("结果页提交失败");
});

it("no-callId todo snapshot and hidden result never cross-contaminate (I-5)", async () => {
  const view = await mountPane();
  expect(view.querySelector(".todo-card")?.textContent).toContain("核对");
  expect(view.textContent).toContain("历史待办无法解析");
  expect(view.textContent).not.toContain("hidden body");
  const missing = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.classList.contains("tool-panel-resultMissing"))!;
  await act(async () => { missing.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  expect(missing.textContent).toContain("历史记录未保存结果");
  expect(missing.textContent).not.toContain("hidden body");
  // result_present 失败提示只出现一次，且不与待办快照串位。
  expect(view.textContent?.match(/结果页提交失败/g)).toHaveLength(1);
});

it("real orphan results survive as independent read-only rows; keys never collide", async () => {
  const view = await mountPane();
  const orphan = [...view.querySelectorAll<HTMLElement>(".tool-panel")].find((panel) => panel.querySelector(".tool-board-title")?.textContent === "工具结果")!;
  expect(orphan).toBeTruthy();
  await act(async () => { orphan.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  expect(view.textContent).toContain("孤儿成功正文");
  await act(async () => { root?.unmount(); });
  root = undefined;
  container?.remove();
  container = undefined;
  const sameMs: SessionDetailRecord[] = [
    { kind: "tool-result", time: 1, callId: "x", isError: false, text: "aa" },
    { kind: "tool-result", time: 1, callId: "y", isError: false, text: "bb" },
  ];
  const dup = await mount(createElement(HistoryDetailPane, {
    view: viewOf(sameMs), busy: false, onResume: () => undefined, onClose: () => undefined,
  }));
  const orphanPanels = [...dup.querySelectorAll<HTMLElement>(".tool-panel")];
  expect(orphanPanels).toHaveLength(2);
  for (const panel of orphanPanels) {
    await act(async () => { panel.querySelector<HTMLButtonElement>(".tool-panel-title")!.click(); });
  }
  expect(dup.textContent).toContain("aa");
  expect(dup.textContent).toContain("bb");
});
```

- [ ] **Step 2: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/HistoryDetailPane.spec.ts`
Expected: FAIL。

- [ ] **Step 3: 重写 HistoryDetailPane.tsx 渲染部分**

保留 `SessionLogView`、`formatSessionTime`、`sessionDetailMeta`、header/meta/raw 切换与 `recordKeyOf`。删除旧 `SessionDetailRow` 与 `toolArgumentLabel` import。在组件函数体 return 之前计算一次 `const rows = pairHistoryDetailRecords(view.records);`，记录渲染分支替换为：

```tsx
import { useId, useState } from "react";
import { ThinkingPanel } from "./ThinkingPanel.tsx";
import { pairHistoryDetailRecords, type HistoryDetailRow } from "./logic/historyPairing.ts";
import { todoLabel } from "./logic/outcomeCheck.ts";
import { resolveThinking } from "./logic/thinkingPanel.ts";
import { STATUS_TEXT, toolCallSummary } from "./logic/toolSummary.ts";
import { RESULT_PRESENT_FAILURE_NOTE } from "./logic/sessionChannel.ts";
import type { SessionDetailRecord } from "./rpc-types.ts";
```

主体渲染分支改为：

```tsx
        <div className="session-detail">
          {rows.map((row, position) => (
            <HistoryDetailRowView
              key={`${row.index}:${rowKeyOf(row)}`}
              row={row}
              position={position}
              rows={rows}
              cwd={view.cwd}
            />
          ))}
        </div>
```

```tsx
function rowKeyOf(row: HistoryDetailRow): string {
  if (row.kind === "note") return `note:${row.text}`;
  if (row.kind === "tool") return recordKeyOf(row.call);
  return recordKeyOf(row.record);
}

/** 同轮前序独立 thinking 判定（thinkingBefore 的只读等价）。 */
function hasPriorThinking(rows: readonly HistoryDetailRow[], position: number): boolean {
  const target = rows[position];
  const roundKey = target?.kind === "assistant" && target.record.kind === "assistant" ? target.record.roundKey : undefined;
  for (let i = position - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (!row) continue;
    if (row.kind === "user") return false;
    if (row.kind !== "thinking") continue;
    const thinkingKey = row.record.kind === "thinking" ? row.record.roundKey : undefined;
    if (roundKey === undefined || thinkingKey === undefined || thinkingKey === roundKey) return true;
    return false;
  }
  return false;
}

function HistoryDetailRowView({ row, position, rows, cwd }: {
  row: HistoryDetailRow;
  position: number;
  rows: readonly HistoryDetailRow[];
  cwd: string | undefined;
}) {
  if (row.kind === "user" && row.record.kind === "user") {
    return (
      <div className="detail-row detail-user">
        <span className="detail-role">你</span>
        <div className="detail-bubble">{row.record.text}</div>
      </div>
    );
  }
  if (row.kind === "assistant" && row.record.kind === "assistant") {
    const resolved = resolveThinking({ reasoning: "", assistantText: row.record.text });
    const showInline = resolved.thought.trim().length > 0 && !hasPriorThinking(rows, position);
    if (!showInline && resolved.visible.trim().length === 0) return null;
    return (
      <div className="detail-row detail-assistant">
        <span className="detail-role">助手</span>
        <div className="detail-body">
          {showInline ? <ThinkingPanel thought={resolved.thought} live={false} historical /> : null}
          {resolved.visible.trim().length > 0 ? resolved.visible : null}
        </div>
      </div>
    );
  }
  if (row.kind === "thinking" && row.record.kind === "thinking") {
    return <ThinkingPanel thought={row.record.text} live={false} historical />;
  }
  if (row.kind === "note") return <div className="note">{row.text}</div>;
  if (row.kind === "result-present-failure") return <div className="note">{RESULT_PRESENT_FAILURE_NOTE}</div>;
  if (row.kind === "todo" && row.record.kind === "tool-call") {
    if (!Array.isArray(row.record.todos)) return <div className="note">历史待办无法解析</div>;
    return (
      <div className="card todo-card">
        <span className="ttl">待办</span>
        {row.record.todos.map((todo, index) => (
          <div key={`${index}-${todo.content}`} className={todo.status === "completed" ? "muted" : undefined}>
            <span className="badge">{todoLabel(todo.status)}</span> {todo.content}
          </div>
        ))}
      </div>
    );
  }
  if (row.kind === "tool" && row.call.kind === "tool-call") {
    return <HistoryToolRow row={row} cwd={cwd} />;
  }
  if (row.kind === "orphan-result" && row.record.kind === "tool-result") {
    return <HistoryOrphanResult record={row.record} />;
  }
  return null;
}

function HistoryToolRow({ row, cwd }: { row: Extract<HistoryDetailRow, { kind: "tool" }>; cwd: string | undefined }) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const call = row.call;
  if (call.kind !== "tool-call") return null;
  const name = call.name || "tool";
  const summary = toolCallSummary({
    name,
    ...(call.args === undefined ? {} : { args: call.args }),
    ...(call.command === undefined ? {} : { command: call.command }),
    ...(call.summaryFields === undefined ? {} : { summaryFields: call.summaryFields }),
    ...(cwd === undefined ? {} : { cwd }),
  });
  const abnormal = row.status !== "done";
  const resultText = row.status === "interrupted"
    ? "已中断"
    : row.status === "resultMissing"
      ? "历史记录未保存结果"
      : row.result?.kind === "tool-result" ? (row.result.text || "无输出") : "无输出";
  return (
    <section className={`tool-panel tool-panel-single tool-panel-${row.status}`} data-anchor-id={row.index} data-tool-count="1">
      <button
        type="button"
        className="tool-panel-title"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        aria-label={abnormal ? `${STATUS_TEXT[row.status]} · ${summary.text}` : summary.text}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={`tool-status-dot tool-status-${row.status}`} aria-hidden="true" />
        {abnormal ? <span className={`tool-status-word tool-entry-${row.status}`}>{STATUS_TEXT[row.status]}</span> : null}
        <span className="tool-summary">
          <span className="tool-summary-verb">{summary.verb}</span>
          {summary.primary !== undefined ? <span className="tool-summary-primary" title={summary.title}>{summary.primary}</span> : null}
          {summary.secondary !== undefined ? <span className="tool-summary-secondary">{summary.secondary}</span> : null}
        </span>
        {row.truncated ? <span className="badge">已截断</span> : null}
        <svg className={`tool-chevron${expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded ? (
        <div className="tool-panel-body" id={bodyId}>
          <div className="tool-panel-entry" data-tool-name={name} data-call-id={call.callId} data-round-key={call.roundKey}>
            <div className="tool-panel-detail">
              <h4>参数 · {name}</h4>
              <pre>{call.args?.trim() ? call.args : "未记录参数"}</pre>
              <h4>结果</h4>
              <pre>{resultText}</pre>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function HistoryOrphanResult({ record }: { record: Extract<SessionDetailRecord, { kind: "tool-result" }> }) {
  const [expanded, setExpanded] = useState(false);
  const bodyId = useId();
  const status = record.isError ? "failed" : "done";
  return (
    <section className={`tool-panel tool-panel-single tool-panel-${status}`} data-tool-count="1">
      <button
        type="button"
        className="tool-panel-title"
        aria-expanded={expanded}
        aria-controls={expanded ? bodyId : undefined}
        aria-label={record.isError ? "失败 · 工具结果" : "工具结果"}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={`tool-status-dot tool-status-${status}`} aria-hidden="true" />
        {record.isError ? <span className="tool-status-word tool-entry-failed">失败</span> : null}
        <span className="tool-board-title">工具结果</span>
        {record.truncated ? <span className="badge">已截断</span> : null}
        <svg className={`tool-chevron${expanded ? " is-open" : ""}`} width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded ? (
        <div className="tool-panel-body" id={bodyId}>
          <div className="tool-panel-detail"><pre>{record.text || "无输出"}</pre></div>
        </div>
      ) : null}
    </section>
  );
}
```

- [ ] **Step 4: 历史详情样式补充（styles.css）**

在过程组段后追加（既有 `.detail-row` / `.detail-bubble` 等保留）：

```css
/* ---- 只读历史详情披露行 ---- */
.session-detail {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.session-detail .tool-panel + .tool-panel,
.session-detail .thinking-panel + .tool-panel,
.session-detail .tool-panel + .thinking-panel {
  margin-top: -4px;
}
```

- [ ] **Step 5: gen:styles + 跑测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork gen:styles && corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/HistoryDetailPane.spec.ts tests/client-huaanwork/styles-generated.spec.ts`
Expected: PASS。

- [ ] **Step 6: 全量类型检查 + 测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS。

- [ ] **Step 7: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/HistoryDetailPane.tsx dsh-plugin-huaanwork/src/client-huaanwork/styles.css dsh-plugin-huaanwork/src/client-huaanwork/styles.generated.ts dsh-plugin-huaanwork/tests/client-huaanwork/HistoryDetailPane.spec.ts
git commit -m "feat(huaanwork): pair read-only history details into honest disclosure rows"
```

---

### Task 10: 主对话跟随滚动改造 — contentRevision 唯一 oracle + 粘底 ref + 滚动控制器测试

**Files:**
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/logic/chatScroll.ts`（追加 `useChatScrollFollow` 滚动控制器 hook，I-3）
- Modify: `dsh-plugin-huaanwork/src/client-huaanwork/App.tsx`
- Test: `dsh-plugin-huaanwork/tests/client-huaanwork/appWiring.spec.ts`（growth 标记用例）、`chatScrollFollow.spec.tsx`（新增，jsdom，滚动控制器 oracle）

**Interfaces:**
- Consumes: `isPinnedToBottom` / `shouldFollowContent` / `OUTER_PIN_THRESHOLD_PX`（Task 5 chatScroll.ts 纯函数）。
- Produces:
  - `export function useChatScrollFollow(input: { contentRevision: number; activeTab: string; hasContent: boolean }): { chatEndRef: RefObject<HTMLDivElement | null>; onChatLogScroll: (event: UIEvent<HTMLDivElement>) => void; scrollToBottomNow: () => void }`（粘底 ref + 修订跟随 + 切标签重置都封装在 hook；App 只消费三个返回值）。
  - App 内 `contentRevision` state（单调递增）与 `noteContentGrowth(tabId?: string)`（按 `activeTabRef.current` 隔离后台标签串扰，I-3）；`handleEvent` 的 `setItems` 回调签名扩展为 `(updater, sessionId?, options?: { growth?: boolean }) => void`（既有 2 参 mock 兼容）。

**递增点清单（规格 §4.4；控制器已穷尽 grep `insertBeforeArtifactGroup|insertSubagentRunCard|insertExpertTeamRunCard|insertArtifactIntoHistory|appendOutcomeNotes|applyRunEndProjection` 并逐处核查 `setChatTabs(`，行号为当前 HEAD 锚点，实施按符号名定位）：**
- `setChannelItems`：默认调 `noteContentGrowth(target)`；`options.growth === false` 时不递增。
- `handleEvent` 内 `session/end` 的 `closeOpenInputs` 与 `interruptTurnItems` 传 `{ growth: false }`（纯状态）；失败 note 保持默认。
- `skill/notice` cancelled 的 `consumeSkillConfirmCards` 传 `{ growth: false }`。
- 直接 `setChatTabs` 的内容插入点调用 `noteContentGrowth(targetTabId)`（**完整 21 项清单，I-4 / 第三轮 I-3**）：
  1. `noteTab`（~1457）
  2. `appendTurnNotes` 回合核对结论脚注（~2070，`appendOutcomeNotes`）
  3. 实时子代理运行卡插入（~2144，`insertSubagentRunCard`；**严禁在 `setChatTabs` updater 内调用 `noteContentGrowth`**，在 updater 外按 `chatTabsRef.current.some((tab) => tab.id === activeTabRef.current && tab.sessionId === run.parentSessionId)` 判定后调用 `noteContentGrowth()`）
  4. 实时专家团运行卡插入（~2193，`insertExpertTeamRunCard`；同上在 updater 外判定 `chatTabsRef.current.some((tab) => tab.id === activeTabRef.current && tab.sessionId === run.parentSessionId)` 后调用 `noteContentGrowth()`）
  5. `agent/confirm` 卡（~2574）
  6. `skill/confirm` 卡（~2589）
  7. `artifact/created` 插卡（~2620）
  8. 宿主退出脚注（~2748；对所有非空标签写入，仅当 `chatTabsRef.current.some((tab) => tab.id === activeTabRef.current && tab.items.length > 0)` 时调 `noteContentGrowth()`）
  9. 项目绑定脚注（~3677）
  10. `send()` userMsg 插入（~4006，同时 `scrollToBottomNow()`）
  11. 发送失败脚注（~4127）
  12. 停止请求 `noteFor` 脚注（~4177）
  13. 用户停止「已停止」脚注（~4189）
  14. 退出计划模式/plan-review 拒绝脚注（~4443 与 ~4456）
  15. run-end 自动化结果投影（~2450s `applyRunEndProjection` 与 ~3076 回填 `insertArtifactIntoHistory`）
  16. runPlaceholder 回填（~3080）
  17. `resumeFromView` 与 openHistory 历史回填（~4665 / ~1601）
  18. `anchorSnapshotSubagentCards`（~3275）与专家团快照补卡（~3406）
  19. `automation/run-task` 复用已有标签追加 `runUser`（`App.tsx:~2381-2389`；**在 `setChatTabs` updater 外**按 `existing !== undefined && automationRunUserItem(event.runId, task.name, existing.items) !== undefined` 判定后调用 `noteContentGrowth(targetId)`，严禁在 updater 内触发 `setContentRevision`）
  20. `reconcileSessionArtifacts` 的 `insertListedArtifactsIntoHistory`（`App.tsx:~3438-3445`；**在 `setChatTabs` updater 外**先同步算 `const targetTab = chatTabsRef.current.find((c) => c.id === tabId && c.sessionId === sessionId && c.items.length > 0); const hasNew = targetTab !== undefined && insertListedArtifactsIntoHistory(targetTab.items, artifacts, allocId).length > targetTab.items.length;` 再执行 `setChatTabs`，若 `hasNew` 为真再调 `noteContentGrowth(tabId)`）
  21. `retryArtifact` 的 `settleArtifactLoading`（`App.tsx:~4406-4412`，在 updater 外调 `noteContentGrowth(tabId)`）
- **不递增**：`toggleThinking` / `toggleToolPanel` / `toggleProcessGroup`、排队/出队/抛错标记（`beginQueuedTurn` / `failQueuedTurn` / `startUserItem`）、`applyTurnFinalToTabs` 终态结算、过程组收拢（纯投影）、新建标签的初始 items（~2392 / ~2959，切标签 effect 覆盖）。
- **实现后复核步**：重跑上述 grep 与 `setChatTabs(` 检查，逐点确认「递增 / 显式排除」二选一，无第三态。

- [ ] **Step 1: 写失败测试 — appWiring.spec.ts growth 用例**

```ts
test("session/end flag writes opt out of content growth while the failure note keeps it", () => {
  const calls: Array<{ growth?: boolean } | undefined> = [];
  const setItems = (
    updater: (prev: Parameters<typeof AppModule.insertTurnItem>[0]) => Parameters<typeof AppModule.insertTurnItem>[0],
    _sessionId?: string,
    options?: { growth?: boolean },
  ) => {
    calls.push(options);
    updater([]);
  };
  AppModule.handleEvent(
    { event: "session/end", ok: false, cancelled: false, error: "boom" } as never,
    () => 1, () => undefined, setItems, () => undefined, () => undefined,
    async () => undefined, { current: false }, false, false, false,
  );
  assert.deepEqual(calls, [{ growth: false }, { growth: false }, undefined]);
});

test("transcript content events keep default growth", () => {
  const calls: Array<{ growth?: boolean } | undefined> = [];
  const setItems = (
    updater: (prev: Parameters<typeof AppModule.insertTurnItem>[0]) => Parameters<typeof AppModule.insertTurnItem>[0],
    _sessionId?: string,
    options?: { growth?: boolean },
  ) => {
    calls.push(options);
    updater([]);
  };
  AppModule.handleEvent(
    { event: "token", text: "你好" } as never,
    () => 1, () => undefined, setItems, () => undefined, () => undefined,
    async () => undefined, { current: false }, false, false, false,
  );
  assert.deepEqual(calls, [undefined]);
});
```

- [ ] **Step 2: 写失败测试 — chatScrollFollow.spec.tsx（新增，I-3 滚动 oracle）**

```tsx
// @vitest-environment jsdom
import { act, createElement } from "react";
import type { ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useChatScrollFollow } from "../../src/client-huaanwork/logic/chatScroll.ts";

let root: Root | undefined;
let container: HTMLDivElement | undefined;
let scrollSpy: ReturnType<typeof vi.fn>;

function Harness({ revision, tab, text }: { revision: number; tab: string; text: string }): ReactElement {
  const { chatEndRef, onChatLogScroll, scrollToBottomNow } = useChatScrollFollow({
    contentRevision: revision, activeTab: tab, hasContent: true,
  });
  return createElement("div", { className: "chat-log", onScroll: onChatLogScroll }, [
    createElement("div", { key: "content" }, text),
    createElement("div", { key: "end", ref: chatEndRef }),
    createElement("button", { key: "send", onClick: scrollToBottomNow }, "send"),
  ]);
}

async function mountHarness(revision: number, tab = "t1", text = "第一条"): Promise<HTMLElement> {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => { root!.render(createElement(Harness, { revision, tab, text })); });
  const log = container.querySelector<HTMLElement>(".chat-log")!;
  Object.defineProperty(log, "scrollHeight", { configurable: true, value: 300 });
  Object.defineProperty(log, "clientHeight", { configurable: true, value: 100 });
  log.scrollTop = 200;
  scrollSpy.mockClear(); // 挂载期切标签 effect 的一次无条件滚动不计入断言
  return log;
}

async function rerender(revision: number, tab = "t1", text = "更长的一条"): Promise<void> {
  await act(async () => { root!.render(createElement(Harness, { revision, tab, text })); });
}

function scroll(log: HTMLElement, scrollTop: number): void {
  log.scrollTop = scrollTop;
  log.dispatchEvent(new Event("scroll", { bubbles: true }));
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  scrollSpy = vi.fn();
  Element.prototype.scrollIntoView = scrollSpy as never;
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  root = undefined;
  container?.remove();
  container = undefined;
  vi.unstubAllGlobals();
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
});

it("pinned follow survives a single >48px append without re-measuring distance (R4-I8)", async () => {
  const log = await mountHarness(1);
  // 内容单次长高 200px（>48）：没有用户滚动事件，粘底 ref 不被误判。
  log.scrollTop = 0;
  await rerender(2);
  expect(scrollSpy).toHaveBeenCalledTimes(1);
});

it("scrolled-up reader is not yanked by streaming increments", async () => {
  const log = await mountHarness(1);
  scroll(log, 0); // 300-0-100=200 > 48 → 用户上滚
  await rerender(2);
  expect(scrollSpy).not.toHaveBeenCalled();
});

it("scrolling back within 48px resumes following", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  await rerender(2);
  scroll(log, 260); // 300-260-100=-60 ≤ 48 → 恢复粘底
  await rerender(3);
  expect(scrollSpy).toHaveBeenCalledTimes(1);
});

it("pure toggles and group collapse never scroll: same revision, even when height shrinks", async () => {
  const log = await mountHarness(1);
  await rerender(1, "t1", "开合旧思考后的重渲染");
  expect(scrollSpy).not.toHaveBeenCalled();
  Object.defineProperty(log, "scrollHeight", { configurable: true, value: 120 });
  await rerender(1, "t1", "过程组收拢后骤减");
  expect(scrollSpy).not.toHaveBeenCalled();
});

it("tab switch scrolls unconditionally and resets pin", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  await rerender(2, "t2");
  expect(scrollSpy).toHaveBeenCalledTimes(1);
  await rerender(3, "t2");
  expect(scrollSpy).toHaveBeenCalledTimes(2);
});

it("send force-scroll resets pin so the next increment follows", async () => {
  const log = await mountHarness(1);
  scroll(log, 0);
  const send = container!.querySelector<HTMLButtonElement>("button")!;
  await act(async () => { send.click(); });
  expect(scrollSpy).toHaveBeenCalledTimes(1);
  await rerender(2);
  expect(scrollSpy).toHaveBeenCalledTimes(2);
});
```

- [ ] **Step 3: 跑测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/appWiring.spec.ts tests/client-huaanwork/chatScrollFollow.spec.tsx`
Expected: FAIL（新用例；既有用例必须保持绿）。

- [ ] **Step 4: 实现 useChatScrollFollow（追加到 chatScroll.ts）**

```ts
import { useEffect, useRef } from "react";
import type { RefObject, UIEvent } from "react";

export type ChatScrollFollow = {
  chatEndRef: RefObject<HTMLDivElement | null>;
  onChatLogScroll: (event: UIEvent<HTMLDivElement>) => void;
  scrollToBottomNow: () => void;
};

/**
 * 主对话跟随滚动控制器（规格 §4.4）：粘底由 onScroll 维护（不在渲染后重算距底），
 * 跟随只由 contentRevision 递增触发；切标签无条件滚到底；发送用 scrollToBottomNow。
 */
export function useChatScrollFollow(input: {
  contentRevision: number;
  activeTab: string;
  hasContent: boolean;
}): ChatScrollFollow {
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef(true);
  const lastFollowedRevision = useRef(0);
  const scrollToEnd = (): void => {
    chatEndRef.current?.scrollIntoView({ block: "end" });
  };
  useEffect(() => {
    if (shouldFollowContent(lastFollowedRevision.current, input.contentRevision, pinnedRef.current)) {
      scrollToEnd();
    }
    lastFollowedRevision.current = input.contentRevision;
  }, [input.contentRevision]);
  useEffect(() => {
    pinnedRef.current = true;
    if (input.hasContent) scrollToEnd();
    // 切标签无条件滚动；hasContent 只在切换时读当前值。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [input.activeTab]);
  return {
    chatEndRef,
    onChatLogScroll: (event) => {
      const el = event.currentTarget;
      pinnedRef.current = isPinnedToBottom(el, OUTER_PIN_THRESHOLD_PX);
    },
    scrollToBottomNow: () => {
      pinnedRef.current = true;
      scrollToEnd();
    },
  };
}
```

- [ ] **Step 5: App.tsx 接线**

1. import 追加 `useChatScrollFollow`（logic/chatScroll.ts）。
2. state（组件顶层）：
```ts
  /** 转录内容修订计数（规格 §4.4，R4-I8）：只由活跃标签内容写入递增，开合/收拢/纯状态与后台标签不递增。 */
  const [contentRevision, setContentRevision] = useState(0);
  const noteContentGrowth = (tabId?: string) => {
    if (tabId !== undefined && tabId !== activeTabRef.current) return;
    setContentRevision((revision) => revision + 1);
  };
```
3. 删除旧 `const chatEndRef = useRef<HTMLDivElement | null>(null);` 与旧滚动 effect（`[items, activeTab]` 那个）；在 `const items = activeChat.items;` 之后追加：
```ts
  const { chatEndRef, onChatLogScroll, scrollToBottomNow } = useChatScrollFollow({
    contentRevision,
    activeTab,
    hasContent: items.length > 0,
  });
```
4. `setChannelItems` 改：
```ts
    const setChannelItems = (
      updater: (prev: ChatItem[]) => ChatItem[],
      sessionId?: string,
      options?: { growth?: boolean },
    ) => {
      const target = targetTabFor(sessionId);
      if (!target) return;
      setChatTabs((prev) => prev.map((tab) => (tab.id === target ? { ...tab, items: updater(tab.items) } : tab)));
      if (options?.growth !== false) noteContentGrowth(target);
    };
```
5. `handleEvent` 的 `setItems` 参数类型追加第三参 `options?: { growth?: boolean }`；`session/end` 分支：
```ts
      setItems((prev) => closeOpenInputs(prev), event.sessionId, { growth: false });
      if (event.cancelled || !event.ok || userStopped) {
        setItems((prev) => interruptTurnItems(prev), event.sessionId, { growth: false });
      }
```
6. `skill/notice` cancelled：`setChannelItems((items) => consumeSkillConfirmCards(items), event.sessionId, { growth: false });`
7. 按完整 21 项清单在直接内容插入点传入目标标签 id 调用 `noteContentGrowth(targetTabId)`（宿主退出脚注仅当 `chatTabsRef.current.some((tab) => tab.id === activeTabRef.current && tab.items.length > 0)` 时调 `noteContentGrowth()`）；`send()` userMsg 插入后追加 `scrollToBottomNow(); noteContentGrowth(chatId);`。
8. `.chat-log` 容器挂 `onScroll={onChatLogScroll}`（替换手写内联 handler）。
9. **复核步**：重跑递增点清单的 grep，逐点确认无遗漏、无第三态。

- [ ] **Step 6: 跑测试确认通过**

Run: `corepack yarn workspace dsh-plugin-huaanwork exec vitest run tests/client-huaanwork/appWiring.spec.ts tests/client-huaanwork/chatScroll.spec.ts tests/client-huaanwork/chatScrollFollow.spec.tsx`
Expected: PASS。

- [ ] **Step 7: 全量类型检查 + 测试**

Run: `corepack yarn workspace dsh-plugin-huaanwork typecheck && corepack yarn workspace dsh-plugin-huaanwork test`
Expected: PASS。

- [ ] **Step 8: Commit**

```bash
git add dsh-plugin-huaanwork/src/client-huaanwork/logic/chatScroll.ts dsh-plugin-huaanwork/src/client-huaanwork/App.tsx dsh-plugin-huaanwork/tests/client-huaanwork/appWiring.spec.ts dsh-plugin-huaanwork/tests/client-huaanwork/chatScrollFollow.spec.tsx
git commit -m "fix(huaanwork): follow chat scroll only on content growth while pinned"
```

**测试边界诚实声明：** 滚动控制器 hook 的 jsdom 用例覆盖规格 §10.1.4 的全部 oracle（>48px 追加跟随、上滚不抢、开合/收拢不滚、切标签/发送无条件）；事件→修订的 App 接线由 growth 标记用例 + 穷尽清单复核覆盖；整 App 集成滚动行为由 §10.3 第 4 条真机走查最终确认（UNIT-ONLY 与真机项在 Task 12 分别标注）。

---

### Task 11: 两份 CDP 验收脚本同步（过程组 + data-tool-count + data-tool-name）

**Files:**
- Modify: `dsh-plugin-huaanwork/scripts/huaanwork-accept-per-step-board.mjs`
- Modify: `dsh-plugin-huaanwork/scripts/huaanwork-accept-progress-sidebar.mjs`

**Interfaces:**
- Consumes: Task 6/8 的 DOM 契约（`.process-group` / `.process-group-toggle` / `data-tool-count` / `data-tool-name`）。
- Produces: 更新后的验收脚本（真机运行在 Task 12）。按符号名定位，不写行号（规格 M-1）。

- [ ] **Step 1: per-step-board.mjs — FACTS / baseline / 等待条件 / 过程组展开**

`FACTS` 整体替换为（**N-5**：`titles` 读 `aria-label`——单工具可见 textContent 是「徽标 + 摘要」无 `·`，`aria-label` 才等于 `panel.title`；过程组头 `.process-group-toggle` 无 aria-label，其 textContent 即标题，`PROCESS_GROUPS_STATE` 保持 textContent）：

```js
const FACTS = `(() => {
  const log = document.querySelector('.chat-log')
  if (!log) return null
  const rows = [...log.children]
  const panels = [...document.querySelectorAll('.tool-panel')]
  return {
    panelCount: panels.length,
    thinkingCount: document.querySelectorAll('.thinking-panel').length,
    groups: document.querySelectorAll('.process-group').length,
    titles: panels.map((p) => p.querySelector('.tool-panel-title')?.getAttribute('aria-label') ?? ''),
    counts: panels.map((p) => Number(p.getAttribute('data-tool-count') ?? 0)),
    panelRowIndexes: panels.map((p) => rows.indexOf(p.closest('.process-group') ?? p)),
    expanded: panels.map((p) => p.querySelector('.tool-panel-title')?.getAttribute('aria-expanded')),
  }
})()`
```

追加常量与助手：

```js
const PROCESS_GROUPS_STATE = `(() => {
  const groups = [...document.querySelectorAll('.chat-log .process-group')]
  return {
    count: groups.length,
    titles: groups.map((g) => g.querySelector('.process-group-toggle')?.textContent ?? ''),
    defaultExpanded: groups.map((g) => g.querySelector('.process-group-toggle')?.getAttribute('aria-expanded') === 'true'),
  }
})()`

const EXPAND_PROCESS_GROUPS = `(() => {
  const buttons = [...document.querySelectorAll('.chat-log .process-group-toggle[aria-expanded="false"]')]
  for (const button of buttons) button.click()
  return buttons.length
})()`

const PROCESS_GROUPS_EXPANDED = `document.querySelectorAll('.chat-log .process-group-toggle[aria-expanded="false"]').length === 0`
```

`baseline` 快照追加 `groups: document.querySelectorAll('.process-group').length`；send 分支活动等待条件追加 `|| document.querySelectorAll('.process-group').length > ${baseline.groups}`（防 `--new=0` 续发时前轮面板收进折叠组导致 `panels > baseline.panels` 失真）。

`run()` 内：
- `toggle` 分支开头先 `await evaluate(EXPAND_PROCESS_GROUPS); await waitFor(evaluate, PROCESS_GROUPS_EXPANDED, options.timeout)`，再 waitFor 标题数与 toggleExpression。
- 最终 FACTS 采集前（所有 action）：先 `const processGroups = await evaluate(PROCESS_GROUPS_STATE)`（保留默认自动收拢证据），再 `await evaluate(EXPAND_PROCESS_GROUPS); await waitFor(evaluate, PROCESS_GROUPS_EXPANDED, options.timeout)`，然后采集 FACTS；返回对象追加 `processGroups`。

- [ ] **Step 2: progress-sidebar.mjs — entryCount / 两步展开 / data-tool-name**

`PROGRESS_STATE` 的 activity map：`title` 改读 `aria-label`（与 N-5 保持一致：`title: (element.querySelector('.tool-panel-title')?.getAttribute('aria-label') ?? '').replace(/\\s+/g, ' ').trim(),`），`entryCount` 改为

```js
    entryCount: Number(element.getAttribute('data-tool-count') ?? 0) || element.querySelectorAll('.tool-panel-entry').length,
```

`CARDS_STATE.readToolPanel`、`ACTIVITY_ENTRIES`、`ACTIVITY_ENTRY_DETAILS` 统一改读 `data-tool-name`：

```js
const ACTIVITY_ENTRIES = `(() => [...document.querySelectorAll('.right-pane .progress-activity-list .tool-panel-entry')]
  .map((entry) => (entry.getAttribute('data-tool-name') ?? '').trim())
  .filter((name) => name !== ''))()`
```

`readToolPanel` / `ACTIVITY_ENTRY_DETAILS` 内 `const name = (entry.querySelector('.tool-panel-entry-title code')?.textContent ?? '').trim()` 改为 `const name = (entry.getAttribute('data-tool-name') ?? '').trim()`。grep 确认全文件无残留 `.tool-panel-entry-title code`。

`EXPAND_MAIN_TOOL_PANELS` 的 `client.evaluate` 调用点拆为两步异步等待：

```js
  await client.evaluate(EXPAND_PROCESS_GROUPS_EXPRESSION).catch(() => undefined)
  await waitFor('process groups expanded', async () => {
    const remaining = await client.evaluate(`document.querySelectorAll('.chat-log .process-group-toggle[aria-expanded="false"]').length`)
    return { ok: remaining === 0, value: remaining }
  }, 10_000, 150).catch(() => undefined)
  await client.evaluate(EXPAND_MAIN_TOOL_PANELS).catch(() => undefined)
  await waitFor('main tool panels expanded', async () => { /* 既有判据不变 */ }, 10_000, 150).catch(() => undefined)
```

（`EXPAND_PROCESS_GROUPS_EXPRESSION` 为本文件内新常量，表达式与 per-step-board 的 `EXPAND_PROCESS_GROUPS` 相同。）

核对 `ACTIVITY_ENTRY_DETAILS` / `ACTIVITY_ENTRIES` 的每个消费点之前都有 `EXPAND_ACTIVITY`（单工具右栏看板默认收起，未展开时 entry 不挂载）；如有先读后展开的顺序，调整为先展开。

- [ ] **Step 3: 语法检查**

Run: `node --check dsh-plugin-huaanwork/scripts/huaanwork-accept-per-step-board.mjs && node --check dsh-plugin-huaanwork/scripts/huaanwork-accept-progress-sidebar.mjs`
Expected: 无输出（语法合法）。真机运行在 Task 12。

- [ ] **Step 4: Commit**

```bash
git add dsh-plugin-huaanwork/scripts/huaanwork-accept-per-step-board.mjs dsh-plugin-huaanwork/scripts/huaanwork-accept-progress-sidebar.mjs
git commit -m "test(huaanwork): sync CDP acceptance scripts with disclosure-row DOM"
```

---

### Task 12: 全量门禁 + macOS 真机走查 + 证据收口

**Files:**
- Create: `docs/evidence/thinking-tool-disclosure/acceptance.md`（+ 截图/回执）
- 可能修改：前序任务遗漏的断言（按门禁输出修复，不改规格契约）

**Interfaces:**
- Consumes: 全部前序任务产物。
- Produces: 门禁绿 + §10.3 六项走查证据 + 延期清单（Windows 本波不作为关闭条件）。

- [ ] **Step 1: 样式新鲜度与工作区卫生**

Run: `corepack yarn workspace dsh-plugin-huaanwork gen:styles && git status --short`
Expected: `styles.generated.ts` 无未提交差异；工作区只有本波预期文件。`node scripts/check-whitespace.mjs` EXIT=0。

- [ ] **Step 2: 全量类型检查**

Run: `corepack yarn typecheck`
Expected: PASS（全部 workspace）。

- [ ] **Step 3: 全量单测**

Run: `corepack yarn test`
Expected: PASS（全部 workspace）。任何红先区分「本波回归」与「既有红」：既有红先核守卫存在性再处置，不得静默改断言。

- [ ] **Step 4: 完整无头门禁**

Run: `corepack yarn check`
Expected: PASS。注意：不得与其他含 AA 的门禁并行（AGENTS.md 已知债务）；`market:check` 需网络，离线失败时如实记录阻塞，不绕过。门禁直取 `$?`，不靠管道末命令 exit。

- [ ] **Step 5: macOS 真机走查（§10.3 六项，浅色 + 深色）**

用 `open-latest-huaanwork` 技能启动含本波改动的临时构建（不打包、不替换 /Applications），CDP 通道见项目记忆 `huaanwork-gui-acceptance-cdp`；真实模型走 Host profile `deepseek-chat`。逐项执行并截图：

1. 主对话单步/多步流式：思考直播 UI 正文字体 + 粘底跟随（手动上滚不被抢回）；工具步骤后思考收成单行去噪预览；单工具一行直播、点一次直达参数/结果；多工具运行中展开子列表、结束收类别汇总。
2. 过程组 D8：回合终结/待决卡后连续 ≥2 正常过程收拢为 `思考 M 次 · …`；旁白期间不中途收拢、无布局跳动；审批/待办/子代理/结果页/失败看板顶层外露。
3. 手动开合优先：展开思考/看板/过程组后流式事件与切标签再切回不收回。
4. 跟随滚动：粘底时 >48px 单次追加仍跟底；上滚阅读不被拽回；点开旧思考/看板/过程组不跳底；收拢不抢滚动。
5. 右栏进度：窄栏文件名清晰、目录省略、悬停完整路径；与主对话开合同步。
6. 只读历史详情：默认收起、无原生灰底按钮；展开参数/结果；中断/结果未记录诚实区分不标红。

运行两份更新后的验收脚本（`huaanwork-accept-per-step-board.mjs`、`huaanwork-accept-progress-sidebar.mjs`），回执 NO_COLOR、随证据提交。逐项记录 PASS / UNIT-ONLY / MOCK / BLOCKED；产物 receipt ≠ owner 目视，截图供 owner 复核。

- [ ] **Step 6: 证据与延期清单提交**

`docs/evidence/thinking-tool-disclosure/acceptance.md` 记录：门禁输出摘要（含测试计数）、六项走查结果与截图路径、脚本回执、Windows 延期声明（规格 §10.3 本波不作为关闭条件，列发布门禁）。

```bash
git add docs/evidence/thinking-tool-disclosure
git commit -m "docs(huaanwork): record disclosure-row redesign acceptance evidence"
```

- [ ] **Step 7: 合并前评审**

按 `superpowers:requesting-code-review` 与项目评审纪律派独立评审（大 diff 按文件面拆席）；评审结论经独立反证与严重度校准后追加同一文档。合并走 `landing-huaanwork-branch` 技能（PR CI + master CI 全绿后 merge）。

---

## Self-Review（控制器自查记录）

**1. 规格覆盖：** §3.2 提取→Task 1/3，**App 三处透传→Task 4（B-1 修复后）**；§3.5 签名（D11/R4-I1～I4）→Task 4/5/8；§4 思考→Task 5；§5 工具→Task 2/4/6；§6 过程组→Task 8；§7.3 历史→Task 7/9；§8 样式→Task 5/6/8/9；§9 安全→Task 1（URL/RESULT_PRESENT）/6（纯文本）；§10.1 测试清单六条→Task 1/2/4/5/6/7/8/9/10/11（第 6 条旧断言迁移分布在 Task 3/4/5/6/11；**滚动 oracle→Task 10 chatScrollFollow.spec.tsx，I-3 修复后**）；§10.2 门禁→Task 12；§10.3 走查→Task 12。§11 留白不实施。~~无缺口~~ **首轮自评「无缺口」过度声称，已被计划评审 B-1/B-2/I-1～I-5 证伪并撤回**；修订后覆盖以评审稿 §6 出口条件逐项复核为准。

**2. 占位符扫描：** 无 TBD/TODO；Task 8 Step 6 的 ChatRow props 以「逐字保留既有调用点 props」指令给出（既有源码即权威清单，非省略）；Task 4 progressPanel 兼容用例为完整可执行测试（N-2 修复后）。所有代码步均有代码块。

**3. 类型一致性：** `ToolStatus`/`ToolEntryStatus` 别名、`ToolCallSummary`、`ToolSummaryFields`、`ProcessGroupRow`/`MainChatRow` 泛型约束（`T extends ToolPanelItem & ThinkingContextItem`）、`ThinkingPanel.anchorId: number | string`、`handleEvent` setItems 第三参、`useChatScrollFollow` 返回值在各任务间一致；`ToolPanelItem` 非 tool 变体补齐 `thought?/interrupted?/historical?/userToggled?`（I-1）；`groupProcessRows` flush 对 virtual 首行做了防御窄化；`chatScroll.ts` 在 Task 5 创建纯函数、Task 10 追加 hook。模块依赖无环：toolSummary←commandOutcome；toolPanel/thinkingPanel/processGroup/historyPairing 均不反向 import App（结构化泛型沿用 `projectToolPanels<T>` 惯例）。

**4. 首轮自查中修复的夹具/实现矛盾（已就地改正）：**
- Task 2 `home` 用例断言改为 `读取 f.ts`（相对化先于 `~` 缩写）；`simple()` 参数统一命名 `fallbackVerb`。
- Task 4 D11 夹具补 roundKey（无 key 时 tool2/tool6 会合并成一个看板，panel6 不存在）。
- Task 5 governing-user 用例重构：think2 被新启动 user3 取代本身即收尾，标志隔离改以 think4 + `{1:true}` 验证；直播思考用例改用无后续工具的纯思考条目。
- Task 6 done 状态点常态降噪为 `var(--text-faint)`、hover/展开提亮 `var(--success)`（规格 §8）。
- Task 7 chat 投影 notes 顺序断言修正（goalRound note 在孤儿 note 之前）。
- Task 8 failed 阻断用例修正：failed 之后的正常 run 仍会收拢，断言改为「failed 顶层外露且组内不含 failed」；toolsOnly 夹具改跨 step（同 roundKey 多工具合并为一板，L===1 不收拢），标题期望 `已执行 2 步`。
- Task 9 孤儿结果默认收起，测试先展开再断言正文；待办标签复用 `todoLabel`（待做/进行中/已勾选），不内联错值；`rows` 在组件体计算一次。

**5. 计划评审轮（2026-12-26，grok，ITERATE → 修订）：** 评审稿 `2026-12-26-thinking-tool-disclosure-redesign-plan-review.md`。控制器独立反证全部承重结论（B-1 全文检索证实透传仅存于总表；B-2 用当前 `historyItemsFromRecords` 实跑 Task 7 夹具，证实今日 bash 中断卡被后续无 callId 结果再配对、glob 保持 resultMissing；I-4 穷尽 grep 比评审多找出 4 处插入点），**无误报**。已写入修订：
- **B-1**：Task 4 补 App `ToolCard` 字段 + 直播映射 + `historyToChatItems` 三处透传（`HistoryChatItem` 类型先行同批加入），appWiring 长参数接线测试；Task 3 Interfaces 透传任务号更正为 Task 4。
- **B-2 / R-1 选项 A**：Task 7 核心 interrupted/resultMissing/hidden 均不关闭 call，仅真实结果 splice；夹具期望改为实跑真值（bash done + "无 callId 结果"，grep/glob/web_fetch resultMissing）；规格 §7.3.5 散文同步校正（§15 登记）。
- **I-1**：Task 8 全部思考夹具 `text`→`thought`（含 ProcessGroupComponent groupFixture）；`ToolPanelItem` 非 tool 变体补齐思考可选字段。
- **I-2**：中断思考组件测试改为「默认收起断言在前、点击后允许展开、徽标仍在、body id 唯一」。
- **I-3**：滚动控制器抽出为 `useChatScrollFollow` hook，新增 `chatScrollFollow.spec.tsx` 六条 jsdom oracle 用例（>48px 追加、上滚不抢、回粘恢复、开合/收拢不滚、切标签无条件、发送强制）；App 集成层诚实标注 UNIT-ONLY + 真机走查。
- **I-4**：递增点清单扩为 18 项完整枚举（补 appendTurnNotes、实时运行卡、宿主退出/项目绑定/发送失败/停止 noteFor/已停止/退出计划模式脚注、live run-end 投影），附实现后 grep 复核步。
- **I-5**：HistoryDetailPane 夹具补 hidden 结果与无 callId 待办快照，新增不串位用例。
- **N-1～N-5**：核心签名有意拆分注明；progressPanel D11 完整测试；M-7 组件级子项局部展开用例；证据目录边界声明；CDP `titles` 改读 `aria-label`。

**6. 执行波次（不拆分计划，按波设评审检查点）：** 本计划保持单一文档——12 个任务线性依赖、共享接口契约（`ToolPanelView.summary`/`MainChatRow`/配对核心），拆成两份会引入跨计划接口冻结与漂移风险，且子代理按任务读取（每任务约 200–400 行），总行数不构成执行上下文负担。执行按三波推进，波末控制器全量门禁 + 独立评审：**波 1 数据/投影层**（Task 1→2→3→4→7）；**波 2 组件层**（Task 5→6→8→9）；**波 3 硬化与验收**（Task 10→11→12）。波内任务仍逐个派发、逐个评审。

**7. 聚焦复审轮（2026-12-26，修订后）：** 新鲜只读复审席逐项核对评审稿 §6 出口条件 1–5 的写入一致性（全部一致，B-2 经独立源码追踪确认），并查修订引入的新矛盾。新发现 3 项，控制器独立反证后全部修复：
- **新-I1（I）**：Task 2 目录夹具期望 `读取 src/`，但 `pathSummary` 原实现会拼出 `读取 src/ · src`（secondary 未抑制）——两轮评审均未实跑 Task 2 而漏网。修法取「目录条目抑制 secondary」（`fileName === "" ? undefined : dir || undefined`），规格 §5.3.1 同步钉死该行为。
- **新-N1（N）**：Task 8 Files 行补列 I-1 字段补齐（原仅 Step 6.1 有）。
- **新-N2（N）**：appWiring 接线测试代码块改用既有 named import `projectToolPanels`（appWiring.spec.ts:22），不写 App 未 re-export 的 `AppModule.projectToolPanels`。
聚焦复审判定「修完即是」；上述 3 项修复后，计划满足进入 Task 1 的质量基准。

**8. 第三轮独立评审与修订（2026-12-26）：** 对照规格与真实源码/tsconfig/测试逐行复审，发现并经控制器独立反证 **3 Critical / 5 Important（原 C-4 诚实下调为 I-5）/ 5 Minor，0 误报**（详见 `2026-12-26-thinking-tool-disclosure-redesign-plan-review.md` §11）。已按优先级全部写入修订：
- **Critical**：C-1 `groupProcessRows` 吸收末步内联 `<think>` 后立即 `flush()`（并补 `processGroup.spec.ts` 旁白后继步骤不跨阻断/不乱序回归用例）；C-2 `toolSummary.ts` 新增 `fallbackSummary()` 将缺字段/未知工具名放入 `secondary` 输出 `${verb} · ${name}`（同步修正 `ProgressPanelComponent.spec.ts` `ACTIVITY.tools[0].summary`）；C-3 `historyItemsFromRecords` 修复 3 处 `TS2339`（先处理 `tool` 分支再取 `row.record`、窄化 `row.result`、`orphanResults` 加 `tool-result` 类型守卫）。
- **Important**：I-1 受控 `ToolPanel` 测试改传 `panelFor([START_READ], "expand")` 与新增 `SingleHarness`；I-2 补列 4 处漏迁移测试（`bridge.spec.ts:851-863`、`appWiring.spec.ts:2490/2554` 改断言单工具 `expanded===false` + `status==="running"` + `segmentFinal===false` 不改共享夹具长度、`ProgressPanelComponent.spec.ts:230/238` 改读 `.tool-panel-title[aria-label]`、`appWiring.spec.ts:1303` 迁至 `mainRows` / `withProcessGroupToggle`）；I-3 `contentRevision` 清单扩至 21 项（补 `automation/run-task` 复用标签追加 `runUser`、`reconcileSessionArtifacts`、`retryArtifact`）并按 `activeTabRef.current` 隔离后台标签串扰；I-4 `ThinkingPanel` 新增 `.thinking-body-head` flex 栏防止透明绝对定位复制按钮遮挡正文与滚动条；I-5（原 C-4 下调）思考 `prefers-reduced-motion: reduce` 移至 `styles.css` 文件末尾独立段，避免击穿 `SubagentRunCard.spec.ts:592-675` 对首块降级与顺序的断言。
- **Minor**：M-1 `isMergeable` 纯 `<think>` `assistant` 补 `!hasNativeReasoningBefore` 且 `hasNativeReasoningBefore` 过滤空白 `thinking`；M-2 `ThinkingPanelComponent.spec.ts` `afterEach` 复位定时器与剪贴板、`Object.defineProperty` 替换浅拷贝、`copy` 加 `try/catch`；M-3 `HistoryOrphanResult` 补 `truncated` 徽标、空不可见 `assistant` 返回 `null`、补非法 `todo_write` 夹具断言「历史待办无法解析」；M-4 `historyPairing.ts` 普通工具空串 `callId` 按无 `callId` 处理并使用单调 `indexOf` 游标；M-5 Tech Stack `React 19`→`React 18`、依赖顺序与三波次统一表述、`-90`→`-60`、`PROGRESS_STATE.activity[].title` 读 `aria-label`、开工前单独提交文档提醒。
- **聚焦复审收口（同轮）**：新鲜只读复审席确认原 13 项修复全部 `PASS`，另指出 2 处真实 Important（N-1 `ThinkingPanelComponent.spec.ts` 两处 Vitest 2 参 `toBe` 必现 `TS2554`；N-2 Task 10 第 3/4/19/20 项需在 `setChatTabs` updater 外判定后再调 `noteContentGrowth` 以守住 React updater 纯度）与 5 处 Minor/Nit（已一并修掉 N-3 `styles.css` 行号 5737、N-4 `HistoryDetailPane.spec.ts` 两次 `mount` 间补 unmount、N-7 `ProgressPanelComponent.spec.ts` 行号 `:245/:253`；N-5 合成同对象引用与 N-6 双连续空白+非空白 thinking 为理论边缘，记入评审稿 §11.3 不阻断）。结论：**`GO`（达到可实施质量基准）**。