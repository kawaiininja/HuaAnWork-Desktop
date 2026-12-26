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
