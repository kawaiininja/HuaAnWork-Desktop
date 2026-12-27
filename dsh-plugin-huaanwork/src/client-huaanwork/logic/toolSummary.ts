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
  const prefix = base + sep;
  if (rawPath === base || rawPath === cwd || rawPath === prefix) return ".";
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
      const secondary = flatValue(args["path"], FIELD_MAX_CHARS);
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
    const first = panel.tools[0];
    if (first === undefined) return PANEL_TEXT[panel.status];
    return panel.status === "running" || panel.status === "done" ? first.summary.text : `${STATUS_TEXT[panel.status]} · ${first.summary.text}`;
  }
  if (panel.status === "running") {
    if (panel.tools.length === 0) return PANEL_TEXT.running;
    const lastRunning = [...panel.tools].reverse().find((tool) => tool.status === "running");
    const ended = panel.tools.filter((tool) => tool.status !== "running").length;
    return `${lastRunning?.summary.text ?? PANEL_TEXT.running}（${ended}/${panel.tools.length}）`;
  }
  const aggregate = aggregateCategoryCounts(panel.tools);
  if (!aggregate) return PANEL_TEXT[panel.status];
  const prefix = BOARD_PREFIX[panel.status];
  return prefix ? `${prefix} · ${aggregate}` : aggregate;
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
  if (name === RESULT_PRESENT_TOOL) return fallbackSummary("执行工具", name, "other");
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
  const urlSummary = (verb: string, category: ToolCategory, fallbackVerb: string | undefined): ToolCallSummary => {
    if (target === undefined) {
      return fallbackVerb === undefined
        ? { verb, text: verb, category }
        : fallbackSummary(fallbackVerb, name, category);
    }
    // 防御纵深：即便调用方绕过 extractToolSummaryFields 直接传入 summaryFields.target，展示与悬停 title 仍剥除 URL userinfo（D10）。
    const safeTarget = stripUrlUserinfo(target);
    return { verb, primary: safeTarget, text: assemble(verb, safeTarget, undefined), title: safeTarget, category };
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
      return urlSummary("读取网页", "web", "读取网页");
    case "screenshot":
      return urlSummary("获取截图", "web", "获取截图");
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
      return urlSummary("请求智能体接口", "other", undefined);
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
