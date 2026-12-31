import { readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

import {
  MessageId,
  ToolCallId,
  LlmAdapter,
  LlmError,
  attributionHeaders,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from "@deepseek-ai/dsh-llm";
import {
  KNOWN_TOOL_NAMES,
  parseSseToolCalls,
  parseTextProtocol,
  sseEventDelta,
  sseFinishReason,
  ssePayloads,
  textProtocolHoldIndex,
  type ToolCall,
} from "@huaanwork/model";

import { preferControlCalls } from "./route-tools.ts";
import { parentSessionOf } from "../huaanwork-host/child-sessions.ts";
import { isSkillDiscoverySessionId } from "../huaanwork-host/skill-discovery/session-ids.ts";
import { readHuaanworkSettingsSync } from "../huaanwork-host/settings.ts";
import { resolveSessionModel, type SessionModelTable } from "../huaanwork-host/session-models.ts";

const PROVIDER = "deepseek-official";
const DEFAULT_BASE_URL = "http://127.0.0.1:11434/v1";
/** 模型流连续无新字节的缺省超时；持续有数据可超过该时长。 */
const REQUEST_TIMEOUT_MS = 600_000;
/** 与官方 @deepseek-ai/dsh-llm-deepseek 的 DEFAULT_CONTEXT_WINDOW 同值;本文件不依赖该包,故按值声明。 */
const DEFAULT_CONTEXT_WINDOW = 1_000_000;

function resolveSettingsPath(profileDir: string): string {
  return join(profileDir, "huaanwork-settings.json");
}
/**
 * 调用方未指定时的 max_tokens 默认值。思考模式端点（deepseek 思考系）把 reasoning
 * 计入完成预算：不填时服务端默认预算（如 4096）会被长思考吃光，正文为空、回合死于
 * EMPTY_RESPONSE。16384 只是上限而非目标值，对本地 OpenAI 兼容端点同样安全。
 */
const DEFAULT_MAX_TOKENS = 16_384;
/** 发现槽单次归纳的完成预算硬上限(绕过普通会话 16,384 下限)。 */
const SKILL_DISCOVERY_MAX_TOKENS = 8_192;

/**
 * 运行时注册工具放行谓词：dsh-base 静态白名单之外，`call_host_tool`（@ 小工具）、
 * `propose_plan` / `request_input`（分流名字，这里只放行不执行）、
 * `agent_propose` / `agent_commit` / `agent_skill_run` / `agent_http`（智能体包创建与
 * `@slug` 运行链路，运行时注册）、`skill_propose` / `skill_commit`（对话创建技能）、
 * `result_present`（普通父会话结果页提交）、`expert_team_dispatch`（专家团团长派工）、
 * `kb_org_get_delta` / `kb_org_read_doc` / `kb_org_mark_organized`（知识库整理槽宿主工具）、
 * `kb_list_docs` / `kb_search` / `kb_read_chunk` / `kb_read_wiki`（回合挂载知识库的只读
 * 检索工具）与 `mcp__*`（会话级 MCP 挂载）也是发给模型的 tools schema 里的合法名字。静态过滤
 * 会把模型的这类原生调用静默丢弃，回合「正常结束但任务没做」或退化成 NO_ACTION /
 * EMPTY_RESPONSE。执行侧仍有 policy 的 attached 检查兜底（未挂载一律 deny），放行
 * 解析不扩大权限面。
 */
export function isRegisteredToolName(name: string): boolean {
  return KNOWN_TOOL_NAMES.has(name)
    || name === "call_host_tool"
    || name === "web_fetch"
    || name === "screenshot"
    || name === "propose_plan"
    || name === "request_input"
    || name === "exit_plan_mode"
    || name === "get_goal"
    || name === "create_goal"
    || name === "update_goal"
    || name === "agent_propose"
    || name === "agent_commit"
    || name === "agent_skill_run"
    || name === "agent_http"
    || name === "skill_propose"
    || name === "skill_commit"
    || name === "result_present"
    || name === "expert_team_dispatch"
    || name === "kb_org_get_delta"
    || name === "kb_org_read_doc"
    || name === "kb_org_mark_organized"
    || name === "kb_list_docs"
    || name === "kb_search"
    || name === "kb_read_chunk"
    || name === "kb_read_wiki"
    || name === "skill_discovery_get_cluster"
    || name === "skill_discovery_emit_candidate"
    || name.startsWith("mcp__");
}

type ModelSettings = {
  base_url: string;
  model: string;
  api_key: string;
};

type Context = { // 上游未导出;已逐字比对 0.1.6-alpha.2:core/llm/src/index.ts(LlmAdapter 已 import;ctx.llm 无单独类型导出)
  huaanworkProfileDir?: string;
  /** 宿主创建的会话模型绑定表(Task 6 登记);`stream` 每次读取当前值,不固化引用。 */
  huaanworkSessionModels?: SessionModelTable;
  llm: {
    registerAdapter(providers: string[], adapter: LlmAdapter): unknown;
  };
};

type WireMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  reasoning_content?: string;
  tool_call_id?: string;
  tool_calls?: {
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }[];
};

export const name = "llm-deepseek";
export const inject = ["llm"];

const CONTINUE_AFTER_REASONING = "请继续完成这一步：需要工具就直接发起工具调用，否则输出正文结果。不要只输出思考。";
/** 思考后面只跟了一句开场白，还没调用工具，也还没给出结果。 */
const PREAMBLE_MAX_CHARS = 40;

function hasToolCall(read: ModelStreamRead): boolean {
  if (parseSseToolCalls(read.payloads, isRegisteredToolName).length > 0) return true;
  return parseTextProtocol(read.text, isRegisteredToolName) !== null;
}

function needsToolContinuation(read: ModelStreamRead): boolean {
  if (sseFinishReason(read.payloads) === "length") return false;
  if (hasToolCall(read)) return false;
  if (read.reasoning.trim().length === 0) return false;
  return read.text.trim().length <= PREAMBLE_MAX_CHARS;
}

type ModelStreamRead = {
  text: string;
  textStarted: boolean;
  emitted: number;
  textIndex: number;
  nextIndex: number;
  reasoning: string;
  payloads: string[];
};

function continueAfterReasoning(options: GenerateOptions, reasoning: string): GenerateOptions {
  const assistant: GenerateOptions["messages"][number] = {
    id: MessageId("hw-reasoning"),
    role: "assistant",
    content: reasoning.length > 0
      ? [{ type: "reasoning", text: reasoning }]
      : [{ type: "text", text: "" }],
    source: { kind: "model", provider: options.provider, model: options.model },
  };
  const followUp: GenerateOptions["messages"][number] = {
    id: MessageId("hw-continue"),
    role: "user",
    content: [{ type: "text", text: CONTINUE_AFTER_REASONING }],
    source: { kind: "user" },
  };
  return { ...options, messages: [...options.messages, assistant, followUp] };
}

function* finishModelStream(read: ModelStreamRead): Generator<StreamChunk> {
  const toolCalls = preferControlCalls(parseSseToolCalls(read.payloads, isRegisteredToolName));
  if (toolCalls.length > 0) {
    yield* emitToolCalls(toolCalls, read.nextIndex);
    return;
  }
  const textCall = parseTextProtocol(read.text, isRegisteredToolName);
  const textCalls = textCall ? preferControlCalls([textCall]) : [];
  if (textCalls.length > 0) {
    yield* emitToolCalls(textCalls, read.nextIndex);
    return;
  }
  yield* emitText(read.text, read.textStarted, read.emitted, read.textIndex, read.nextIndex, sseFinishReason(read.payloads));
}

async function* readModelStream(
  opened: {
    body: ReadableStream<Uint8Array>
    signal: AbortSignal
    idle: ModelIdleWatchdog
  },
  callerSignal: AbortSignal | undefined,
  startIndex = 0,
): AsyncGenerator<StreamChunk, ModelStreamRead> {
  const payloads: string[] = [];
  let text = "";
  let emitted = 0;
  let textStarted = false;
  let sawNativeToolCall = false;
  let reasoning = "";
  let reasoningStarted = false;
  let nextIndex = startIndex;
  let reasoningIndex = 0;
  let textIndex = 0;

  try {
    for await (const line of readSseLines(opened.body, opened.signal, opened.idle.touch)) {
      const [payload] = ssePayloads([line]);
      if (payload === undefined) continue;
      payloads.push(payload);
      const delta = sseEventDelta(payload);
      if (delta.hasToolCalls) sawNativeToolCall = true;
      if (delta.reasoning.length > 0) {
        if (!reasoningStarted) {
          reasoningIndex = nextIndex;
          nextIndex += 1;
          yield { type: "block-start", index: reasoningIndex, blockType: "reasoning" };
          reasoningStarted = true;
        }
        reasoning += delta.reasoning;
        yield { type: "reasoning-delta", index: reasoningIndex, text: delta.reasoning };
      }
      if (delta.content.length > 0) text += delta.content;
      if (sawNativeToolCall) continue;

      const safe = text.slice(emitted, textProtocolHoldIndex(text));
      if (safe.length === 0) continue;
      if (!textStarted) {
        textIndex = nextIndex;
        nextIndex += 1;
        yield { type: "block-start", index: textIndex, blockType: "text" };
        textStarted = true;
      }
      yield { type: "text-delta", index: textIndex, text: safe };
      emitted += safe.length;
    }
  } catch (error) {
    if (callerSignal?.aborted) throw new LlmError("HuaAnWork model request aborted by caller", "ABORTED", { cause: error });
    if (opened.idle.expired) {
      throw new LlmError(`HuaAnWork model stream idle for ${opened.idle.timeoutMs}ms`, "TIMEOUT", { cause: error });
    }
    throw error;
  } finally {
    opened.idle.dispose();
  }

  if (reasoningStarted) {
    yield { type: "block-end", index: reasoningIndex, block: { type: "reasoning", text: reasoning } };
  }
  return { text, textStarted, emitted, textIndex, nextIndex, reasoning, payloads };
}

export class HuaAnWorkAdapter extends LlmAdapter {
  constructor(
    private readonly profileDir?: string,
    // Loader 并发创建组条目:模型插件的 `apply` 可能早于宿主创建 Map,所以这里接受
    // getter,由 `stream` 每次读取当前表,而不是在 `apply` 时固化一个可能为空的引用。
    private readonly sessionModels?: SessionModelTable | (() => SessionModelTable | undefined),
    private readonly requestIdleTimeoutMs: number = REQUEST_TIMEOUT_MS,
  ) {
    super();
  }

  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: "HuaAnWork" };
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    const entries = loadModelEntries(this.profileDir);
    if (entries.length === 0) {
      const id = loadSettings(this.profileDir).model || "local";
      return [{ provider, id, name: id, inputModalities: ["text"] }];
    }
    return entries.map((entry) => {
      const id = entry.model || entry.id;
      return { provider, id, name: entry.name || id, inputModalities: ["text"] as const };
    });
  }

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model,
      inputModalities: ["text"],
      // compaction-basic 靠它算压力;缺失会抛 TargetPressureConfigError 而静默不压缩。
      // 数值取官方 DeepSeek 适配器的 DEFAULT_CONTEXT_WINDOW(1e6)。
      context: { contextWindow: DEFAULT_CONTEXT_WINDOW },
    };
  }

  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    // 选条目与联网门禁同源:绑定的会话用自己那条,否则用全局 active。门禁拦住时
    // 在发请求之前抛出原因,不静默改打别的端点。
    const profileDir = this.profileDir ?? process.env.HUAANWORK_PROFILE_DIR ?? "";
    // 设置只读一次,`models` 与 `active` 来自同一次解析:扁平设置(没有 `models` 数组)
    // 由 parseSettings 合成 `default` 条目,否则 Task 6 把该 id 写进绑定的会话会被误报
    // 「模型不存在」。空 profile 目录不落到相对路径读文件(与 loadSettings 的缺省守卫一致)。
    const hostSettings = profileDir ? readHuaanworkSettingsSync(profileDir) : undefined;
    const table = typeof this.sessionModels === "function" ? this.sessionModels() : this.sessionModels;
    const resolved = resolveSessionModel({
      sessionId: options.sessionId,
      table: table ?? new Map(),
      models: hostSettings?.models ?? [],
      active: {
        base_url: hostSettings?.base_url ?? DEFAULT_BASE_URL,
        model: hostSettings?.model ?? "",
        api_key: hostSettings?.api_key ?? "",
      },
      allowNetwork: hostSettings?.allow_network ?? false,
      parentOf: parentSessionOf,
    });
    if (!resolved.ok) throw new Error(resolved.reason);
    const settings: ModelSettings = {
      base_url: resolved.base_url,
      model: resolved.model,
      api_key: resolved.api_key,
    };
    // deepseek-flash 经常在 reasoning 里写「接下来调用某工具」，然后 finish_reason=stop，
    // 正文只有一句开场白，甚至没有正文。短 preamble 也当作未完成，带上思考再要一次；
    // 第二次仍没有工具调用或实质正文就报 NO_ACTION，不把第二段思考当成已经完成的答复。
    let request = options;
    let startIndex = 0;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const read = yield* readModelStream(
        await openCompletions(request, settings, this.requestIdleTimeoutMs),
        options.signal,
        startIndex,
      );
      startIndex = read.nextIndex;
      if (!needsToolContinuation(read)) {
        yield* finishModelStream(read);
        return;
      }
      if (attempt === 0) request = continueAfterReasoning(options, read.reasoning);
    }
    yield {
      type: "finish",
      reason: {
        kind: "error",
        failure: {
          code: "NO_ACTION",
          message: "模型只返回了思考，没有调用工具，也没有给出结果。",
        },
      },
    };
  }
}

export function apply(ctx: Context): void {
  ctx.llm.registerAdapter(
    [PROVIDER],
    new HuaAnWorkAdapter(ctx.huaanworkProfileDir, () => ctx.huaanworkSessionModels),
  );
}

type StoredModelEntry = {
  id: string;
  name: string;
  base_url: string;
  model: string;
  api_key: string;
};

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function parseStoredEntry(raw: unknown): StoredModelEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const id = asString(rec.id).trim();
  if (!id) return null;
  const model = asString(rec.model);
  return {
    id,
    name: asString(rec.name).trim() || model || id,
    base_url: asString(rec.base_url),
    model,
    api_key: asString(rec.api_key),
  };
}

export function loadModelEntries(profileDir = process.env.HUAANWORK_PROFILE_DIR ?? ""): StoredModelEntry[] {
  if (!profileDir) return [];
  const path = resolveSettingsPath(profileDir);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (!Array.isArray(parsed.models)) return [];
    return parsed.models.map(parseStoredEntry).filter((entry): entry is StoredModelEntry => entry !== null);
  } catch (error: unknown) {
    if ((error as { code?: string }).code === "ENOENT") return [];
    throw error;
  }
}

export function loadSettings(profileDir = process.env.HUAANWORK_PROFILE_DIR ?? ""): ModelSettings {
  const defaults: ModelSettings = { base_url: DEFAULT_BASE_URL, model: "", api_key: "" };
  if (!profileDir) return defaults;
  const path = resolveSettingsPath(profileDir);
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    const entries = Array.isArray(parsed.models)
      ? parsed.models.map(parseStoredEntry).filter((entry): entry is StoredModelEntry => entry !== null)
      : [];
    const activeId = asString(parsed.active_model_id);
    const active = entries.find((entry) => entry.id === activeId) ?? entries[0];
    if (active) {
      return {
        base_url: active.base_url.length > 0 ? active.base_url : defaults.base_url,
        model: active.model,
        api_key: active.api_key,
      };
    }
    return {
      base_url: typeof parsed.base_url === "string" && parsed.base_url.length > 0 ? parsed.base_url : defaults.base_url,
      model: typeof parsed.model === "string" ? parsed.model : defaults.model,
      api_key: typeof parsed.api_key === "string" ? parsed.api_key : defaults.api_key,
    };
  } catch (error: unknown) {
    if ((error as { code?: string }).code === "ENOENT") return defaults;
    throw error;
  }
}

type ModelIdleWatchdog = {
  signal: AbortSignal;
  readonly timeoutMs: number;
  readonly expired: boolean;
  touch: () => void;
  dispose: () => void;
};

/** 只有连续 timeoutMs 没有新字节才中止;调用方取消优先级最高。 */
function createModelIdleWatchdog(upstream: AbortSignal | undefined, timeoutMs: number): ModelIdleWatchdog {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  let disposed = false;
  const abortFromUpstream = (): void => controller.abort(upstream?.reason);
  if (upstream?.aborted) abortFromUpstream();
  else upstream?.addEventListener("abort", abortFromUpstream, { once: true });
  const touch = (): void => {
    if (expired || disposed || controller.signal.aborted) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      expired = true;
      controller.abort(new DOMException("model stream idle", "TimeoutError"));
    }, timeoutMs);
    timer.unref?.();
  };
  touch();
  return {
    signal: controller.signal,
    timeoutMs,
    get expired() {
      return expired;
    },
    touch,
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      upstream?.removeEventListener("abort", abortFromUpstream);
    },
  };
}

async function openCompletions(
  options: GenerateOptions,
  settings: ModelSettings,
  idleTimeoutMs: number,
): Promise<{ body: ReadableStream<Uint8Array>; signal: AbortSignal; idle: ModelIdleWatchdog }> {
  const idle = createModelIdleWatchdog(options.signal, idleTimeoutMs);
  const { signal } = idle;
  const baseUrl = settings.base_url.replace(/\/+$/, "");
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "text/event-stream",
    ...attributionHeaders(),
  };
  if (settings.api_key.length > 0) headers.authorization = `Bearer ${settings.api_key}`;

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(serializeRequest(options, settings)),
      signal,
    });
  } catch (error) {
    idle.dispose();
    if (options.signal?.aborted) throw new LlmError("HuaAnWork model request aborted by caller", "ABORTED", { cause: error });
    if (idle.expired) {
      throw new LlmError(`HuaAnWork model stream idle for ${idleTimeoutMs}ms`, "TIMEOUT", { cause: error });
    }
    throw new LlmError(`HuaAnWork model request to ${baseUrl} failed`, "TRANSPORT", { cause: error });
  }

  idle.touch();
  if (!response.ok) {
    idle.dispose();
    const detail = (await response.text()).trim().slice(0, 500);
    throw new LlmError(
      `HuaAnWork model error (HTTP ${response.status})${detail ? `: ${detail}` : ""}`,
      httpErrorCode(response.status),
      { status: response.status },
    );
  }
  if (!response.body) {
    idle.dispose();
    throw new LlmError("HuaAnWork model returned no response body", "EMPTY_RESPONSE");
  }
  return { body: response.body, signal, idle };
}

async function* readSseLines(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  touch: () => void,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      if (signal.aborted) throw new LlmError("HuaAnWork model request aborted by caller", "ABORTED");
      const { done, value } = await reader.read();
      if (done) break;
      touch();
      buffer += decoder.decode(value, { stream: true });
      while (true) {
        const nl = buffer.search(/\r?\n/);
        if (nl < 0) break;
        const line = buffer.slice(0, nl);
        const crlf = buffer[nl] === "\r" && buffer[nl + 1] === "\n";
        buffer = buffer.slice(nl + (crlf ? 2 : 1));
        yield line;
      }
    }
    buffer += decoder.decode();
    if (buffer.length > 0) yield buffer;
  } finally {
    reader.releaseLock();
  }
}

function serializeRequest(options: GenerateOptions, settings: ModelSettings): Record<string, unknown> {
  const messages: WireMessage[] = [];
  if (options.system !== undefined) {
    messages.push({ role: "system", content: options.system });
  }
  messages.push(...serializeMessages(options.messages));
  const tools = options.tools?.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }));
  const maxTokens = isSkillDiscoverySessionId(options.sessionId)
    ? Math.min(options.maxTokens ?? SKILL_DISCOVERY_MAX_TOKENS, SKILL_DISCOVERY_MAX_TOKENS)
    : Math.max(options.maxTokens ?? 0, DEFAULT_MAX_TOKENS);
  return {
    model: settings.model || options.model,
    messages,
    stream: true,
    ...(tools !== undefined && tools.length > 0 ? { tools } : {}),
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    // 思考内容计入完成预算。普通会话的下限防推理吃光;发现槽反向封顶 8,192 控成本。
    max_tokens: maxTokens,
    ...(options.stop !== undefined ? { stop: options.stop } : {}),
  };
}

function serializeMessages(messages: GenerateOptions["messages"]): WireMessage[] {
  const wire: WireMessage[] = [];
  for (const message of messages) {
    if (message.role === "system") {
      wire.push({ role: "system", content: flattenText(message.content) });
      continue;
    }
    if (message.role === "assistant") {
      const toolCalls = message.content
        .filter((block) => block.type === "tool-call")
        .map((block) => ({
          id: block.id,
          type: "function" as const,
          function: { name: block.name, arguments: block.arguments },
        }));
      const reasoning = message.content
        .filter((block) => block.type === "reasoning")
        .map((block) => block.text)
        .join("");
      wire.push({
        role: "assistant",
        content: flattenText(message.content),
        // 思考模式端点（deepseek 思考系）要求带 tool_calls 的 assistant 消息必须回传
        // reasoning_content，缺失直接 400（空串合法）；纯文本 assistant 消息无此约束。
        ...(reasoning.length > 0 || toolCalls.length > 0 ? { reasoning_content: reasoning } : {}),
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }
    if (message.role === "tool") {
      wire.push({
        role: "tool",
        tool_call_id: message.toolCallId,
        content: flattenText(message.content) || "(no output)",
      });
      continue;
    }
    const text = flattenText(message.content);
    wire.push({ role: "user", content: text });
  }
  return wire;
}

function flattenText(blocks: GenerateOptions["messages"][number]["content"]): string {
  return blocks.filter((block) => block.type === "text").map((block) => block.text).join("");
}

function* emitToolCalls(calls: ToolCall[], startIndex = 0): Generator<StreamChunk> {
  for (const [offset, call] of calls.entries()) {
    const index = startIndex + offset;
    const id = ToolCallId(randomUUID());
    const argumentsJson = JSON.stringify(call.args);
    yield { type: "block-start", index, blockType: "tool-call" };
    yield { type: "tool-call-delta", index, id, name: call.name, argumentsDelta: argumentsJson };
    yield {
      type: "block-end",
      index,
      block: { type: "tool-call", id, name: call.name, arguments: argumentsJson },
    };
  }
  yield { type: "finish", reason: { kind: "tool-calls" } };
}

function* emitText(
  text: string,
  started: boolean,
  emitted: number,
  startedIndex = 0,
  nextIndex = 0,
  finishReason?: string,
): Generator<StreamChunk> {
  const rest = text.slice(emitted);
  const index = started ? startedIndex : nextIndex;
  if (!started && rest.length === 0) {
    const message =
      finishReason === "length"
        ? "model exhausted the max_tokens budget during reasoning and returned no content (finish_reason=length); increase max_tokens or shorten the context"
        : "model returned a completed response with no content";
    yield {
      type: "finish",
      reason: {
        kind: "error",
        failure: { message, code: "EMPTY_RESPONSE" },
      },
    };
    return;
  }
  if (!started) yield { type: "block-start", index, blockType: "text" };
  if (rest.length > 0) yield { type: "text-delta", index, text: rest };
  yield { type: "block-end", index, block: { type: "text", text } };
  yield { type: "finish", reason: { kind: "stop" } };
}

function httpErrorCode(status: number): string {
  if (status === 401 || status === 403) return "AUTH";
  if (status === 429) return "RATE_LIMIT";
  if (status === 400 || status === 413) return "INVALID_REQUEST";
  if (status >= 500) return "SERVER";
  return `HTTP_${status}`;
}
