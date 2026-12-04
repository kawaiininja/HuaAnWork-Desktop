/**
 * 知识库前端纯逻辑（M1-3 Task 6）。
 *
 * 三类职责：
 * - Wiki 文档：剥离 YAML frontmatter、在 mdast 上清洗可导航目标、校验库内相对路径；
 * - 维护页与对话引用：稳定相位/平台/错误文案，以及按回合合并结构化引用；
 * - 平台识别：Electron 渲染进程只能拿到 UA，必须匹配真实 UA 片段（`Macintosh` /
 *   `Windows`），不能匹配 `'darwin'` / `'win32'` 结果字面量。
 *
 * 所有函数都是纯函数，`platform` 由调用方传入，便于组件测试直接覆盖两个桌面分支。
 */

import { parse as parseYaml } from "yaml";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import { gfm } from "micromark-extension-gfm";
import { math } from "micromark-extension-math";

import type {
  KnowledgeBaseSummaryWire,
  KnowledgeCitationWire,
  KnowledgePhaseWire,
} from "../rpc-types.ts";

export type {
  KnowledgeBaseSummaryWire,
  KnowledgeCitationWire,
  KnowledgePhaseWire,
};

/** 桌面平台分支；由 `detectDesktopPlatform` 识别后显式传给各视图。 */
export type DesktopPlatform = "darwin" | "win32" | "other";

/** frontmatter 与正文的解析结果；字段只在源键存在且为标量时出现。 */
export interface WikiFrontmatter {
  docId?: string;
  relPath?: string;
  sha256?: string;
  tags?: string[];
  updatedAt?: string;
  body: string;
}

/** `wiki/` 根相对路径；`line` 来自行号锚 `#L12` / `#L3-L5`。 */
export interface ResolvedWikiPath {
  path: string;
  line?: number;
}

/** 行内代码里的外部地址前缀；让 `inlineCodeHttpUrl` 不再把它当成完整 URL。 */
const DISABLED_INLINE_LINK_PREFIX = "外部链接已禁用：";

/** 不可导航的未知错误文案；已知路由码见 {@link HUMANIZED_KNOWLEDGE_ERRORS}。 */
const GENERIC_KNOWLEDGE_ERROR = "操作失败，请稍后重试";

interface MarkdownNode {
  type: string;
  url?: string;
  alt?: string;
  value?: string;
  position?: { start: { offset?: number }; end: { offset?: number } };
  children?: MarkdownNode[];
}

/** 键为线缆错误码（`rpcCall` 把服务端 `error.code` 挂在 Error 上）。 */
const HUMANIZED_KNOWLEDGE_ERRORS: Readonly<Record<string, string>> = {
  "kb-removed": "知识库已删除，请刷新列表",
  "knowledge-base-removed": "知识库已删除，请刷新列表",
  "knowledge-base-not-found": "知识库不存在或已被删除",
  "knowledge-base-deleting": "知识库正在删除，请稍后重试",
  "version-mismatch": "内容已更新，已回落显示保存时的摘录",
  versionMismatch: "内容已更新，已回落显示保存时的摘录",
  "chunk-missing": "切片已不存在，已回落显示保存时的摘录",
  "file-missing": "文件已不存在，已回落显示保存时的摘录",
  "file-too-large": "文件超过大小上限，无法预览",
  "path-invalid": "文件路径不合法",
  "wiki-reset-pending": "知识视图待重置，请重试继续完成",
  "knowledge-base-busy": "知识库正在执行维护任务，请稍后重试",
  "knowledge-vision-disabled": "未开启视觉转写，请先在设置中启用视觉模型",
  "source-unavailable": "知识库源文件夹不可用，请重新选择",
  "index-error": "知识库索引异常，请重试同步",
  "blocked-no-model": "未配置可用模型，自动整理已暂停",
  "blocked-network": "网络不可用，自动整理已暂停",
  "quarantined-errors": "有文档整理失败，请重试失败文档",
  "not-found": "知识库不存在或已被删除",
  "bad-request": "请求参数不合法",
};

/** 全部线缆相位的中文标签；`watch-failed` 明确说明已降级为定时同步。 */
const INDEX_PHASE_LABELS: Readonly<Record<KnowledgePhaseWire, string>> = {
  watching: "监听中",
  syncing: "同步中",
  rebuilding: "重建索引中",
  "watch-paused": "监听已暂停",
  "watch-failed": "监听异常（已降级为定时同步）",
  "source-unavailable": "源文件夹不可用",
  "index-error": "索引异常",
  "wiki-reset-pending": "知识视图待重置",
  "waiting-turn-slot": "等待回合空闲",
  organizing: "整理中",
  "blocked-no-model": "未配置可用模型，自动整理已暂停",
  "blocked-network": "网络不可用，自动整理已暂停",
  "quarantined-errors": "有文档整理失败（已隔离）",
};

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function scalarText(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? undefined : trimmed;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function tagList(value: unknown): string[] | undefined {
  if (value === undefined || value === null) return undefined;
  const raw = Array.isArray(value) ? value : [value];
  const tags = raw
    .map((entry) => scalarText(entry))
    .filter((entry): entry is string => entry !== undefined);
  return tags.length === 0 ? undefined : tags;
}

function firstLineOf(text: string): { line: string; next: number } | undefined {
  const newline = text.indexOf("\n");
  if (newline < 0) return undefined;
  return { line: text.slice(0, newline).replace(/\r$/u, ""), next: newline + 1 };
}

/**
 * 剥离 Wiki 的 YAML frontmatter 并把 snake_case 源键映射为视图字段。
 *
 * 只有首行是独立 `---`、存在闭合 `---`，且两者之间是**有效 YAML 映射**时才剥离；
 * 空块同样剥离，正文首行水平线、未闭合起始行与非法 YAML 都原样保留全文。
 *
 * @param raw - 服务端返回的 Wiki 原文（可含 CRLF / BOM）
 * @returns 映射后的元信息与剥离后的正文；不抛 YAML 解析错误
 */
export function stripWikiFrontmatter(raw: string): WikiFrontmatter {
  const normalized = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const opening = firstLineOf(normalized);
  if (opening === undefined || opening.line.trim() !== "---") return { body: normalized };

  let lineStart = opening.next;
  while (lineStart <= normalized.length) {
    const newline = normalized.indexOf("\n", lineStart);
    const lineEnd = newline < 0 ? normalized.length : newline;
    const line = normalized.slice(lineStart, lineEnd).replace(/\r$/u, "");
    if (line.trim() === "---") {
      const frontmatterText = normalized.slice(opening.next, lineStart);
      const body = normalized.slice(newline < 0 ? normalized.length : newline + 1);
      if (frontmatterText.trim() === "") return { body };
      let parsed: unknown;
      try {
        parsed = parseYaml(frontmatterText);
      } catch {
        return { body: normalized };
      }
      // 首行水平线后的普通正文会被 YAML 解析成标量/null；只有映射才是 frontmatter。
      if (!isPlainRecord(parsed)) return { body: normalized };
      const result: WikiFrontmatter = { body };
      const docId = scalarText(parsed["doc_id"]);
      const relPath = scalarText(parsed["rel_path"]);
      const sha256 = scalarText(parsed["sha256"]);
      const tags = tagList(parsed["tags"]);
      const updatedAt = scalarText(parsed["updated_at"]);
      if (docId !== undefined) result.docId = docId;
      if (relPath !== undefined) result.relPath = relPath;
      if (sha256 !== undefined) result.sha256 = sha256;
      if (tags !== undefined) result.tags = tags;
      if (updatedAt !== undefined) result.updatedAt = updatedAt;
      return result;
    }
    if (newline < 0) break;
    lineStart = newline + 1;
  }
  return { body: normalized };
}

function decodePercentTolerant(value: string): string {
  // 只解码合法的 `%HH` 连续段；孤立的 `%` 或无效 UTF-8 字节序列按字面量保留（M-7），
  // 不因 URIError 让整条链接不可导航。
  return value.replace(/(?:%[0-9a-f]{2})+/giu, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

/**
 * 判断 Markdown 链接目标是否必须在 Wiki 内被移除。
 *
 * 只有不含协议/盘符/绝对路径/反斜杠/查询串的库内相对目标是候选；`#L` 行号锚放行。
 * 百分比解码在判定前完成，编码过的 `https:`、`//`、`\` 与 `/` 同样被拒绝。
 */
function isUnsafeWikiLinkTarget(url: string): boolean {
  const decoded = decodePercentTolerant(url);
  if (decoded.trim() === "") return true;
  if (/[\u0000-\u001f\u007f]/u.test(decoded)) return true;
  const target = decoded.trimStart();
  if (decoded.includes("\\")) return true;
  if (target.startsWith("/")) return true;
  if (/^[a-z]:/iu.test(target)) return true;
  if (/^[a-z][a-z\d+.-]*:/iu.test(target)) return true;
  if (decoded.includes("?")) return true;
  const hash = decoded.indexOf("#");
  if (hash < 0) return false;
  const fragment = decoded.slice(hash + 1);
  const match = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/u.exec(fragment);
  if (match === null) return true;
  const line = Number(match[1]);
  const end = match[2] === undefined ? line : Number(match[2]);
  return !Number.isSafeInteger(line) || !Number.isSafeInteger(end) || end < line;
}

/** 与上游 `inlineCodeHttpUrl` 完全同口径：整段（含空白）就是绝对 HTTP(S) URL。 */
function isBareHttpUrl(value: string): boolean {
  if (value.trim() !== value) return false;
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    // 不是绝对 URL；这是 new URL() 的唯一失败方式。
    return false;
  }
}

/** 生成仍显示原地址、但不再是纯 HTTP(S) URL 的行内代码。 */
function inertInlineCode(value: string): string {
  const runs = value.match(/`+/gu) ?? [];
  const fence = "`".repeat(Math.max(1, ...runs.map((run) => run.length + 1)));
  return `${fence}${DISABLED_INLINE_LINK_PREFIX}${value}${fence}`;
}

/** 节点内的纯文本投影；用于把不可导航的链接/图片压成文字。 */
function plainText(node: MarkdownNode | undefined): string {
  if (node === undefined) return "";
  switch (node.type) {
    case "text":
    case "inlineCode":
      return node.value ?? "";
    case "image":
    case "imageReference":
      return node.alt ?? "";
    case "break":
      return " ";
    default:
      return (node.children ?? []).map((child) => plainText(child)).join("");
  }
}

/**
 * 把纯文本转成 Markdown 字面量：转义全部 ASCII 标点。
 *
 * 链接标签或图片 alt 本身可能含 `[x](url)`、裸 URL 等语法；直接回填会在二次解析时
 * 重新变成链接/自动链接。全部标点转义后渲染文本不变，但不会再被识别为语法。
 */
function markdownTextLiteral(value: string): string {
  return value.replace(/[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/gu, "\\$&");
}

/** 把节点子树压成不可导航的 Markdown 字面量文本。 */
function inertText(node: MarkdownNode): string {
  return markdownTextLiteral(plainText({ type: "root", children: node.children }));
}

/**
 * 清洗 Wiki Markdown：外链、协议、盘符、绝对路径与行内代码 URL 都变成不可导航文本。
 *
 * 在 mdast 上按 UTF-16 源码偏移改写原文（与 `ArtifactMarkdownView` 同一策略），
 * 保留未受影响段落的原始 Markdown。`linkReference` / `definition` 一律降级为文字；
 * `image` / `imageReference` 只保留 alt 文本；行内代码 URL 前置固定标记，使上游
 * `inlineCodeHttpUrl` 不再把它渲染成 `<a>`，但地址仍可见。
 *
 * @param body - 已剥离 frontmatter 的正文
 * @returns 可直接交给上游 `MarkdownText` 的 Markdown 文本
 */
export function sanitizeWikiMarkdown(body: string): string {
  const tree = fromMarkdown(body, {
    extensions: [gfm(), math()],
    mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()],
  }) as MarkdownNode;
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const replace = (node: MarkdownNode, text: string): void => {
    const start = node.position?.start.offset;
    const end = node.position?.end.offset;
    if (start === undefined || end === undefined) return;
    edits.push({ start, end, text });
  };
  const walk = (node: MarkdownNode): void => {
    switch (node.type) {
      case "definition":
        replace(node, "");
        return;
      case "image":
      case "imageReference":
        replace(node, markdownTextLiteral(node.alt ?? ""));
        return;
      case "link":
        if (isUnsafeWikiLinkTarget(node.url ?? "")) {
          replace(node, inertText(node));
          return;
        }
        break;
      case "linkReference":
        replace(node, inertText(node));
        return;
      case "inlineCode":
        if (isBareHttpUrl(node.value ?? "")) {
          replace(node, inertInlineCode(node.value ?? ""));
          return;
        }
        break;
      default:
        break;
    }
    node.children?.forEach((child) => walk(child));
  };
  walk(tree);
  return edits
    .sort((left, right) => right.start - left.start)
    .reduce(
      (text, edit) => `${text.slice(0, edit.start)}${edit.text}${text.slice(edit.end)}`,
      body,
    );
}

/**
 * 把链接目标解析为 `wiki/` 根相对路径。
 *
 * 判定全部在容错解码百分号之后、且绝不先对原始 href 做 `path.join` / `path.resolve`
 * （Windows 会把 `C:/...` 当成绝对路径）。拒绝盘符、前导 `/`、反斜杠、协议、
 * 查询串、越出 `wiki/` 的 `..` 以及非行号 hash；接受 `#L` 行号锚。
 *
 * 基准按规格 §9.4：写入方产出 wiki 根相对链接（`docs/<docId>.md`、`topics/<slug>.md`、
 * `INDEX.md`），因此不带 `./` 前缀、也不含 `..` 段的纯相对目标按 wiki 根解析；
 * 以 `./` 开头或含 `..` 段的目标相对当前文件目录解析。
 *
 * @param currentWikiPath - 当前文件相对 `wiki/` 根的路径（POSIX 分隔符）
 * @param href - Markdown 链接目标（可含百分号转义与 `#L` 锚）
 * @returns 规范化路径与可选行号；非法目标返回 `undefined`
 */
export function resolveWikiInternalPath(
  currentWikiPath: string,
  href: string,
): ResolvedWikiPath | undefined {
  if (typeof currentWikiPath !== "string" || typeof href !== "string" || href === "") {
    return undefined;
  }
  const decoded = decodePercentTolerant(href);
  if (decoded === "") return undefined;
  if (/[\u0000-\u001f\u007f]/u.test(decoded)) return undefined;
  const target = decoded.trimStart();
  if (decoded.includes("\\")) return undefined;
  if (target.startsWith("/")) return undefined;
  if (/^[a-z]:/iu.test(target)) return undefined;
  if (/^[a-z][a-z\d+.-]*:/iu.test(target)) return undefined;
  if (decoded.includes("?")) return undefined;

  let pathPart = decoded;
  let line: number | undefined;
  const hash = decoded.indexOf("#");
  if (hash >= 0) {
    pathPart = decoded.slice(0, hash);
    const fragment = decoded.slice(hash + 1);
    const match = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/u.exec(fragment);
    if (match === null) return undefined;
    const startLine = Number(match[1]);
    const endLine = match[2] === undefined ? startLine : Number(match[2]);
    if (
      !Number.isSafeInteger(startLine) ||
      !Number.isSafeInteger(endLine) ||
      endLine < startLine
    ) {
      return undefined;
    }
    line = startLine;
  }
  if (pathPart === "") return undefined;

  const current = currentWikiPath.replace(/\\/gu, "/");
  if (current.startsWith("/") || /^[a-z]:/iu.test(current)) return undefined;
  if (/^[a-z][a-z\d+.-]*:/iu.test(current)) return undefined;
  const currentSegments = current.split("/");
  if (currentSegments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    return undefined;
  }
  // 基准判定：`./` 前缀或含 `..` 段的目标相对当前文件目录；其余纯相对路径按
  // wiki 根解析（写入方只产出根相对链接）。
  const fileRelative = pathPart.startsWith("./") || pathPart.split("/").includes("..");
  const segments = fileRelative ? currentSegments.slice(0, -1) : [];

  for (const segment of pathPart.split("/")) {
    if (segment === "") return undefined;
    if (segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return undefined;
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  if (segments.length === 0) return undefined;
  const path = segments.join("/");
  return line === undefined ? { path } : { path, line };
}

/**
 * 从 Electron 渲染进程的 UA 识别桌面平台。
 *
 * Electron UA 不含 `'darwin'` / `'win32'` 字面量，必须匹配 `Macintosh|Mac OS X` 与
 * `Windows`；其余（含 Linux）归为 `'other'`。
 *
 * @param userAgent - `navigator.userAgent`
 * @returns 用于文案与定位按钮分支的平台
 */
export function detectDesktopPlatform(userAgent: string): DesktopPlatform {
  if (/Macintosh|Mac OS X/iu.test(userAgent)) return "darwin";
  if (/Windows/iu.test(userAgent)) return "win32";
  return "other";
}

/**
 * 索引/整理相位的中文标签。
 * @param phase - 服务端线缆相位
 * @returns 固定中文文案；`watch-failed` 明确标注降级为定时同步
 */
export function indexPhaseLabel(phase: KnowledgePhaseWire): string {
  return INDEX_PHASE_LABELS[phase] ?? phase;
}

/**
 * 库卡片第二行的整理态文案：自动整理开关、无分母整理中状态与待整理/失败计数。
 *
 * 按 2026-11-28 M-1 裁定取消“第 i/n 批”分母展示（80 KB 字节预算与动态入库使总批数
 * 不可预知），整理进度由紧邻的精确计数 `待整理 N` 承载。
 *
 * @param summary - 库摘要（自动整理开关、当前相位与计数）
 * @returns 以 ` · ` 连接的稳定文案
 */
export function organizePhaseLabel(
  summary: Pick<KnowledgeBaseSummaryWire, "autoOrganize" | "phase" | "stats">,
): string {
  const parts = [summary.autoOrganize ? "自动整理开" : "自动整理关"];
  if (summary.phase === "organizing") {
    parts.push("整理中");
  }
  parts.push(`待整理 ${summary.stats.pendingOrganizeDocs}`);
  parts.push(`失败 ${summary.stats.failedOrganizeDocs}`);
  return parts.join(" · ");
}

/**
 * 定位按钮文案：macOS 用访达，Windows 用资源管理器，其余平台用中性文案。
 * @param platform - 调用方识别的桌面平台
 * @returns 按钮文案
 */
export function revealFolderButtonLabel(platform: DesktopPlatform): string {
  if (platform === "darwin") return "在访达中显示";
  if (platform === "win32") return "在资源管理器中显示";
  return "在文件夹中显示";
}

/**
 * 把知识库路由错误码或原始异常转成用户可读文案。
 *
 * 已知稳定码给固定中文；未知码保留服务端 message（诚实展示诊断），空消息才回落
 * 通用文案，绝不返回空白提示。
 *
 * @param error - `rpcCall` 抛出的 Error（可能带 `code`）、字符串或未知值
 * @returns 非空展示文案
 */
export function humanizeKnowledgeError(error: unknown): string {
  const object = typeof error === "object" && error !== null ? (error as Record<string, unknown>) : undefined;
  const code =
    typeof error === "string"
      ? error
      : typeof object?.["code"] === "string"
        ? object["code"]
        : typeof object?.["error"] === "string"
          ? object["error"]
          : undefined;
  if (code !== undefined) {
    const known = HUMANIZED_KNOWLEDGE_ERRORS[code];
    if (known !== undefined) return known;
  }
  const message =
    error instanceof Error
      ? error.message.trim()
      : typeof error === "string"
        ? error.trim()
        : typeof object?.["message"] === "string"
          ? object["message"].trim()
          : "";
  return message === "" ? GENERIC_KNOWLEDGE_ERROR : message;
}

/** 引用去重键：切片按回合+库+文档+序号，Wiki 按回合+库+路径（规格 §9.1）。 */
function citationIdentity(citation: KnowledgeCitationWire): string {
  return citation.kind === "chunk"
    ? `${citation.clientMessageId}\u0000chunk\u0000${citation.kbId}\u0000${citation.docId}\u0000${citation.ordinal}`
    : `${citation.clientMessageId}\u0000wiki\u0000${citation.kbId}\u0000${citation.wikiPath}`;
}

/**
 * 合并一条实时引用到本回合引用列表；同键只保留最新一条并保持位置稳定。
 *
 * 调用方按 `clientMessageId` 分组（历史重开时来自 `session.knowledge.get`，
 * 进行中来自 `knowledge/citation`）；本函数不按回合过滤，便于同时喂入全局列表。
 *
 * @param existing - 已有引用（可为空）
 * @param incoming - 刚收到的引用
 * @returns 新的引用数组；不修改入参
 */
export function mergeTurnCitations(
  existing: readonly KnowledgeCitationWire[] | undefined,
  incoming: KnowledgeCitationWire,
): KnowledgeCitationWire[] {
  const current = existing ?? [];
  const identity = citationIdentity(incoming);
  const index = current.findIndex((citation) => citationIdentity(citation) === identity);
  if (index < 0) return [...current, incoming];
  return current.map((citation, position) => (position === index ? incoming : citation));
}
