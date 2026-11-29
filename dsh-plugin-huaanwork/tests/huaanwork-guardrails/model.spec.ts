import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, test } from "vitest";

import { parseSseToolCalls } from "@huaanwork/model";

import { apply, HuaAnWorkAdapter, isRegisteredToolName, loadSettings } from "../../src/huaanwork-guardrails/model.ts";
import { ToolCallId, type GenerateOptions, type StreamChunk } from "@deepseek-ai/dsh-llm";

function userOptions(overrides: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: "deepseek-official",
    model: "llama3",
    messages: [
      {
        id: "m1" as GenerateOptions["messages"][number]["id"],
        role: "user",
        content: [{ type: "text", text: "hello" }],
        source: { kind: "user" },
      },
    ],
    ...overrides,
  };
}

function sseResponse(payloads: unknown[]): Response {
  const body = payloads.map((payload) => `data: ${typeof payload === "string" ? payload : JSON.stringify(payload)}\n\n`).join("");
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

async function collect(stream: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return chunks;
}

test("loadSettings reads huaanwork-settings.json and allows empty api_key", () => {
  const root = mkdtempSync(join(tmpdir(), "huaanwork-settings-"));
  const profileDir = join(root, "profile");
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, "huaanwork-settings.json"), JSON.stringify({ base_url: "http://127.0.0.1:9/v1", model: "qwen", api_key: "" }));
  try {
    assert.deepEqual(loadSettings(profileDir), {
      base_url: "http://127.0.0.1:9/v1",
      model: "qwen",
      api_key: "",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadSettings prefers the active entry in models", () => {
  const root = mkdtempSync(join(tmpdir(), "huaanwork-settings-"));
  const profileDir = join(root, "profile");
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(
    join(profileDir, "huaanwork-settings.json"),
    JSON.stringify({
      base_url: "http://stale/v1",
      model: "stale",
      api_key: "old",
      active_model_id: "b",
      models: [
        { id: "a", name: "A", base_url: "http://a/v1", model: "alpha", api_key: "" },
        { id: "b", name: "B", base_url: "http://b/v1", model: "beta", api_key: "k" },
      ],
    }),
  );
  try {
    assert.deepEqual(loadSettings(profileDir), {
      base_url: "http://b/v1",
      model: "beta",
      api_key: "k",
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("apply registers the existing deepseek-official route", () => {
  const registered: { providers?: string[]; adapter?: HuaAnWorkAdapter } = {};
  apply({
    llm: {
      registerAdapter(providers, adapter) {
        registered.providers = providers;
        registered.adapter = adapter as HuaAnWorkAdapter;
      },
    },
  });
  assert.deepEqual(registered.providers, ["deepseek-official"]);
  assert.ok(registered.adapter instanceof HuaAnWorkAdapter);
});

test("resolveModel reports a positive integer context window so compaction can measure pressure", async () => {
  const info = await new HuaAnWorkAdapter().resolveModel("deepseek-official", "local");
  assert.equal(info.context?.contextWindow, 1_000_000);
  assert.ok(Number.isInteger(info.context?.contextWindow) && (info.context?.contextWindow ?? 0) > 0);
});

test("stream concatenates SSE tool_calls and does not execute unknown names", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { name: "read", arguments: '{"path":"a.ts"}' } }],
            },
          },
        ],
      },
      "[DONE]",
    ]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    const end = chunks.find((chunk) => chunk.type === "block-end");
    assert.equal(end?.type, "block-end");
    if (end?.type === "block-end") {
      assert.equal(end.block.type, "tool-call");
      if (end.block.type === "tool-call") {
        assert.equal(end.block.name, "read");
        assert.equal(end.block.arguments, '{"path":"a.ts"}');
      }
    }
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("stream emits only the route call when the model also calls read", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "c1", function: { name: "read", arguments: '{"path":"a.md"}' } },
                { index: 1, id: "c2", function: { name: "propose_plan", arguments: '{"objective":"汇总三份材料"}' } },
              ],
            },
          },
        ],
      },
      "[DONE]",
    ]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    const names = chunks.flatMap((chunk) =>
      chunk.type === "block-end" && chunk.block.type === "tool-call" ? [chunk.block.name] : [],
    );
    assert.deepEqual(names, ["propose_plan"]);
  } finally {
    globalThis.fetch = original;
  }
});

test("stream parses XML text protocol when SSE has no tool_calls", async () => {
  const original = globalThis.fetch;
  const xml = `<tool_call name="read">\n<arg name="path">src/main.rs</arg>\n</tool_call>`;
  globalThis.fetch = async () =>
    sseResponse([{ choices: [{ delta: { content: xml } }] }, "[DONE]"]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    const end = chunks.find((chunk) => chunk.type === "block-end");
    assert.equal(end?.type, "block-end");
    if (end?.type === "block-end" && end.block.type === "tool-call") {
      assert.equal(end.block.name, "read");
      assert.equal(end.block.arguments, '{"path":"src/main.rs"}');
    }
    assert.equal(
      chunks.some((chunk) => chunk.type === "text-delta"),
      false,
    );
    const finish = chunks.at(-1);
    assert.equal(finish?.type, "finish");
    if (finish?.type === "finish") assert.equal(finish.reason.kind, "tool-calls");
  } finally {
    globalThis.fetch = original;
  }
});

test("stream yields text-delta before the SSE body ends", async () => {
  const original = globalThis.fetch;
  const encoder = new TextEncoder();
  let bodyEnded = false;
  let releaseSecond: () => void = () => {};
  const secondEvent = new Promise<void>((resolve) => {
    releaseSecond = resolve;
  });

  const hello = `data: ${JSON.stringify({ choices: [{ delta: { content: "Hello" } }] })}\n\n`;
  const rest = `data: ${JSON.stringify({ choices: [{ delta: { content: " world" } }] })}\n\ndata: [DONE]\n\n`;

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(hello));
          await Promise.race([secondEvent, new Promise((resolve) => setTimeout(resolve, 200))]);
          controller.enqueue(encoder.encode(rest));
          controller.close();
          bodyEnded = true;
        },
      }),
      { headers: { "content-type": "text/event-stream" } },
    );

  try {
    const iter = new HuaAnWorkAdapter().stream(userOptions())[Symbol.asyncIterator]();
    let firstDelta: StreamChunk | undefined;
    const found = await Promise.race([
      (async () => {
        while (true) {
          const { done, value } = await iter.next();
          if (done) return false;
          if (value.type === "text-delta") {
            firstDelta = value;
            return true;
          }
        }
      })(),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 150)),
    ]);

    assert.equal(found, true);
    assert.equal(bodyEnded, false);
    assert.equal(firstDelta?.type, "text-delta");
    if (firstDelta?.type === "text-delta") assert.equal(firstDelta.text, "Hello");

    releaseSecond();
    const remaining: StreamChunk[] = [];
    while (true) {
      const { done, value } = await iter.next();
      if (done) break;
      remaining.push(value);
    }
    assert.equal(bodyEnded, true);
    assert.ok(remaining.some((chunk) => chunk.type === "text-delta" && chunk.text === " world"));
  } finally {
    releaseSecond();
    globalThis.fetch = original;
  }
});

test("stream treats garbage model text as the final assistant reply", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([{ choices: [{ delta: { content: "All done." } }] }, "[DONE]"]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    assert.deepEqual(
      chunks.filter((chunk) => chunk.type === "text-delta" || chunk.type === "finish"),
      [
        { type: "text-delta", index: 0, text: "All done." },
        { type: "finish", reason: { kind: "stop" } },
      ],
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("POST chat/completions is streamed and empty api_key is valid", async () => {
  const originalFetch = globalThis.fetch;
  const originalProfileDir = process.env.HUAANWORK_PROFILE_DIR;
  const root = mkdtempSync(join(tmpdir(), "huaanwork-llm-"));
  const profileDir = join(root, "profile");
  mkdirSync(profileDir, { recursive: true });
  writeFileSync(join(profileDir, "huaanwork-settings.json"), JSON.stringify({ api_key: "", model: "qwen" }));
  process.env.HUAANWORK_PROFILE_DIR = profileDir;

  let init: RequestInit | undefined;
  let url: string | undefined;
  globalThis.fetch = async (input, requestInit) => {
    url = String(input);
    init = requestInit;
    return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
  };

  try {
    await collect(new HuaAnWorkAdapter().stream(userOptions({ signal: new AbortController().signal })));
    assert.equal(url, "http://127.0.0.1:11434/v1/chat/completions");
    const headers = new Headers(init?.headers);
    assert.equal(headers.get("authorization"), null);
    assert.ok(headers.get("user-agent"));
    const body = JSON.parse(String(init?.body)) as { stream?: boolean; model?: string };
    assert.equal(body.stream, true);
    assert.equal(body.model, "qwen");
    assert.equal(init?.signal?.aborted, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalProfileDir === undefined) delete process.env.HUAANWORK_PROFILE_DIR;
    else process.env.HUAANWORK_PROFILE_DIR = originalProfileDir;
    rmSync(root, { recursive: true, force: true });
  }
});

test("stream aborts a response body that goes silent beyond the configured idle timeout", async () => {
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  globalThis.fetch = async (_input, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: "partial" } }] })}\n\n`),
        );
        init?.signal?.addEventListener(
          "abort",
          () => controller.error(new DOMException("aborted", "AbortError")),
          { once: true },
        );
        setTimeout(() => {
          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        }, 1_000);
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
  try {
    const adapter = new HuaAnWorkAdapter(undefined, undefined, 150);
    const startedAt = Date.now();
    await expect(collect(adapter.stream(userOptions()))).rejects.toThrow(/idle/i);
    expect(Date.now() - startedAt).toBeLessThan(800);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("stream keeps reading past the idle window while new bytes keep arriving", async () => {
  const originalFetch = globalThis.fetch;
  const encoder = new TextEncoder();
  globalThis.fetch = async (_input, init) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        let index = 0;
        const timer = setInterval(() => {
          if (index === 6) {
            clearInterval(timer);
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
            return;
          }
          controller.enqueue(
            encoder.encode(
              `data: ${JSON.stringify({ choices: [{ delta: { content: `chunk-${index}` } }] })}\n\n`,
            ),
          );
          index += 1;
        }, 60);
        init?.signal?.addEventListener(
          "abort",
          () => {
            clearInterval(timer);
            controller.error(new DOMException("aborted", "AbortError"));
          },
          { once: true },
        );
      },
    });
    return new Response(body, { headers: { "content-type": "text/event-stream" } });
  };
  try {
    const adapter = new HuaAnWorkAdapter(undefined, undefined, 150);
    const startedAt = Date.now();
    const chunks = await collect(adapter.stream(userOptions()));
    expect(Date.now() - startedAt).toBeGreaterThan(150);
    expect(
      chunks.flatMap((chunk) => (chunk.type === "text-delta" ? [chunk.text] : [])).join(""),
    ).toBe("chunk-0chunk-1chunk-2chunk-3chunk-4chunk-5");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("stream yields reasoning blocks from reasoning_content before tool calls", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([
      { choices: [{ delta: { reasoning_content: "need explore" } }] },
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { name: "skill", arguments: '{"name":"explore"}' } }],
            },
          },
        ],
      },
      "[DONE]",
    ]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    assert.deepEqual(
      chunks.filter((chunk) => chunk.type === "reasoning-delta" || chunk.type === "block-start"),
      [
        { type: "block-start", index: 0, blockType: "reasoning" },
        { type: "reasoning-delta", index: 0, text: "need explore" },
        { type: "block-start", index: 1, blockType: "tool-call" },
      ],
    );
    const reasoningEnd = chunks.find((chunk) => chunk.type === "block-end" && chunk.block.type === "reasoning");
    assert.equal(reasoningEnd?.type, "block-end");
    if (reasoningEnd?.type === "block-end" && reasoningEnd.block.type === "reasoning") {
      assert.equal(reasoningEnd.block.text, "need explore");
    }
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("follow-up request echoes reasoning_content after a tool call", async () => {
  const original = globalThis.fetch;
  let body: { messages?: { role?: string; reasoning_content?: string; tool_calls?: unknown[] }[] } | undefined;
  globalThis.fetch = async (_input, init) => {
    body = JSON.parse(String(init?.body)) as typeof body;
    return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
  };
  try {
    await collect(
      new HuaAnWorkAdapter().stream(
        userOptions({
          messages: [
            {
              id: "m1" as GenerateOptions["messages"][number]["id"],
              role: "user",
              content: [{ type: "text", text: "explore the repo" }],
              source: { kind: "user" },
            },
            {
              id: "m2" as GenerateOptions["messages"][number]["id"],
              role: "assistant",
              content: [
                { type: "reasoning", text: "I should call explore" },
                {
                  type: "tool-call",
                  id: ToolCallId("call_skill"),
                  name: "skill",
                  arguments: '{"name":"explore"}',
                },
              ],
              source: { kind: "model", provider: "deepseek-official", model: "deepseek-v4-flash" },
            },
            {
              id: "m3" as GenerateOptions["messages"][number]["id"],
              role: "user",
              content: [
                {
                  type: "tool-result",
                  toolCallId: ToolCallId("call_skill"),
                  content: [{ type: "text", text: "skill done" }],
                },
              ],
              source: { kind: "user" },
            },
          ],
        }),
      ),
    );
    const assistant = body?.messages?.find((message) => message.role === "assistant");
    assert.equal(assistant?.reasoning_content, "I should call explore");
    assert.equal(assistant?.tool_calls?.length, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("HTTP error includes the provider response body", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: { message: "reasoning_content must be passed back" } }), {
      status: 400,
    });
  try {
    await assert.rejects(
      () => collect(new HuaAnWorkAdapter().stream(userOptions())),
      /reasoning_content must be passed back/,
    );
  } finally {
    globalThis.fetch = original;
  }
});

test("stream passes through native web_fetch and screenshot calls", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { name: "web_fetch", arguments: '{"url":"https://example.com"}' } },
                { index: 1, function: { name: "screenshot", arguments: '{"url":"https://example.com"}' } },
              ],
            },
          },
        ],
      },
      "[DONE]",
    ]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    const names = chunks.flatMap((chunk) =>
      chunk.type === "block-end" && chunk.block.type === "tool-call" ? [chunk.block.name] : [],
    );
    assert.deepEqual(names, ["web_fetch", "screenshot"]);
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("stream passes through native call_host_tool and mcp__* calls (runtime-registered tools)", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { name: "call_host_tool", arguments: '{"name":"code-review","arguments":{"root":"/x","include":"src"}}' } },
                { index: 1, function: { name: "mcp__calc__add", arguments: '{"a":1,"b":2}' } },
              ],
            },
          },
        ],
      },
      "[DONE]",
    ]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    const toolEnds = chunks.filter(
      (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
    );
    assert.equal(toolEnds.length, 2);
    if (toolEnds[0]?.type === "block-end" && toolEnds[0].block.type === "tool-call") {
      assert.equal(toolEnds[0].block.name, "call_host_tool");
    }
    if (toolEnds[1]?.type === "block-end" && toolEnds[1].block.type === "tool-call") {
      assert.equal(toolEnds[1].block.name, "mcp__calc__add");
    }
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("stream still drops genuinely unknown native tool names", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, function: { name: "run_code", arguments: '{}' } }],
            },
          },
        ],
      },
      "[DONE]",
    ]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    const toolEnds = chunks.filter(
      (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
    );
    assert.equal(toolEnds.length, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test("follow-up request sends empty reasoning_content for tool-call turns without reasoning", async () => {
  const original = globalThis.fetch;
  let body: { messages?: { role?: string; reasoning_content?: string; tool_calls?: unknown[] }[] } | undefined;
  globalThis.fetch = async (_input, init) => {
    body = JSON.parse(String(init?.body)) as typeof body;
    return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
  };
  try {
    await collect(
      new HuaAnWorkAdapter().stream(
        userOptions({
          messages: [
            {
              id: "m1" as GenerateOptions["messages"][number]["id"],
              role: "user",
              content: [{ type: "text", text: "call the tool" }],
              source: { kind: "user" },
            },
            {
              id: "m2" as GenerateOptions["messages"][number]["id"],
              role: "assistant",
              content: [
                { type: "text", text: "calling now" },
                {
                  type: "tool-call",
                  id: ToolCallId("call_tool"),
                  name: "call_host_tool",
                  arguments: '{"name":"code-review"}',
                },
              ],
              source: { kind: "model", provider: "deepseek-official", model: "deepseek-v4-flash" },
            },
            {
              id: "m3" as GenerateOptions["messages"][number]["id"],
              role: "user",
              content: [
                {
                  type: "tool-result",
                  toolCallId: ToolCallId("call_tool"),
                  content: [{ type: "text", text: "done" }],
                },
              ],
              source: { kind: "user" },
            },
          ],
        }),
      ),
    );
    const assistant = body?.messages?.find((message) => message.role === "assistant");
    // DeepSeek 思考模式：带 tool_calls 的 assistant 消息必须回传 reasoning_content（空串合法），否则 400
    assert.equal(assistant?.reasoning_content, "");
    assert.equal(assistant?.tool_calls?.length, 1);
  } finally {
    globalThis.fetch = original;
  }
});

test("request never sends a max_tokens budget below the reasoning floor", async () => {
  const original = globalThis.fetch;
  const bodies: { max_tokens?: number }[] = [];
  globalThis.fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as { max_tokens?: number });
    return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
  };
  try {
    await collect(new HuaAnWorkAdapter().stream(userOptions()));
    await collect(new HuaAnWorkAdapter().stream(userOptions({ maxTokens: 4096 })));
    assert.equal(bodies[0]?.max_tokens, 16_384);
    assert.equal(bodies[1]?.max_tokens, 16_384);
  } finally {
    globalThis.fetch = original;
  }
});

test("reasoning-only stop is asked to continue and then accepts the real answer", async () => {
  const original = globalThis.fetch;
  const bodies: { messages?: { role?: string; content?: string }[] }[] = [];
  globalThis.fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as { messages?: { role?: string; content?: string }[] });
    if (bodies.length === 1) {
      return sseResponse([
        { choices: [{ delta: { reasoning_content: "Let me take the screenshot now." } }] },
        { choices: [{ delta: {}, finish_reason: "stop" }] },
        "[DONE]",
      ]);
    }
    return sseResponse([
      { choices: [{ delta: { content: "采集结果已整理。" } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      "[DONE]",
    ]);
  };
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    assert.equal(bodies.length, 2);
    assert.equal(bodies[1]?.messages?.at(-1)?.content, "请继续完成这一步：需要工具就直接发起工具调用，否则输出正文结果。不要只输出思考。");
    const finish = chunks.at(-1);
    assert.equal(finish?.type, "finish");
    if (finish?.type === "finish") assert.equal(finish.reason.kind, "stop");
    assert.ok(chunks.some((chunk) => chunk.type === "text-delta" && chunk.text.includes("采集结果已整理")));
  } finally {
    globalThis.fetch = original;
  }
});

test("a second reasoning-only stop finishes without inventing a tool or copying the thought", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return sseResponse([
      { choices: [{ delta: { reasoning_content: "Try https://wttr.in/Shanghai?format=j1 for Shanghai tomorrow." } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      "[DONE]",
    ]);
  };
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions({
      tools: [{ name: "web_fetch", description: "fetch", parameters: { type: "object", properties: {} } }],
    })));
    assert.equal(calls, 2);
    assert.equal(chunks.some((chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call"), false);
    assert.equal(chunks.some((chunk) => chunk.type === "text-delta" && chunk.text.includes("wttr.in")), false);
    const finish = chunks.at(-1);
    assert.equal(finish?.type, "finish");
    if (finish?.type === "finish") assert.equal(finish.reason.kind, "error");
  } finally {
    globalThis.fetch = original;
  }
});

test("reasoning plus a short preamble is asked to continue, then a web_fetch call is kept", async () => {
  const original = globalThis.fetch;
  const bodies: { messages?: { role?: string; content?: string }[] }[] = [];
  globalThis.fetch = async (_input, init) => {
    bodies.push(JSON.parse(String(init?.body)) as { messages?: { role?: string; content?: string }[] });
    if (bodies.length === 1) {
      return sseResponse([
        { choices: [{ delta: { reasoning_content: "Let me test web_fetch on a public URL." } }] },
        { choices: [{ delta: { content: "我直接测一下。" }, finish_reason: "stop" }] },
        "[DONE]",
      ]);
    }
    return sseResponse([
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, function: { name: "web_fetch", arguments: '{"url":"https://example.com"}' } },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
      "[DONE]",
    ]);
  };
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    assert.equal(bodies.length, 2);
    const names = chunks.flatMap((chunk) =>
      chunk.type === "block-end" && chunk.block.type === "tool-call" ? [chunk.block.name] : [],
    );
    assert.deepEqual(names, ["web_fetch"]);
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("a second reasoning-only stop is an error, not a short successful reply", async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return sseResponse([
      { choices: [{ delta: { reasoning_content: "Let me actually call the tool now." } }] },
      { choices: [{ delta: {}, finish_reason: "stop" }] },
      "[DONE]",
    ]);
  };
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    assert.equal(calls, 2);
    assert.equal(chunks.some((chunk) => chunk.type === "text-delta"), false);
    const finish = chunks.at(-1);
    assert.equal(finish?.type, "finish");
    if (finish?.type === "finish" && finish.reason.kind === "error") {
      assert.equal(finish.reason.failure.code, "NO_ACTION");
    } else {
      assert.fail("expected a finish error");
    }
  } finally {
    globalThis.fetch = original;
  }
});

test("reasoning-only stop with finish_reason=length reports the token budget, not a bare empty response", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    sseResponse([
      { choices: [{ delta: { reasoning_content: "long thinking with no room left" } }] },
      { choices: [{ delta: {}, finish_reason: "length" }] },
      "[DONE]",
    ]);
  try {
    const chunks = await collect(new HuaAnWorkAdapter().stream(userOptions()));
    const finish = chunks.at(-1);
    assert.equal(finish?.type, "finish");
    if (finish?.type === "finish" && finish.reason.kind === "error") {
      assert.equal(finish.reason.failure.code, "EMPTY_RESPONSE");
      assert.match(finish.reason.failure.message, /max_tokens/);
      assert.match(finish.reason.failure.message, /length/);
    } else {
      assert.fail("expected a finish error");
    }
  } finally {
    globalThis.fetch = original;
  }
});

describe('model settings resolve from the injected profile directory', () => {
  it('reads the endpoint the settings route wrote, under a non-default profile', () => {
    const profileDir = mkdtempSync(join(tmpdir(), 'model-nondefault-'))
    writeFileSync(join(profileDir, 'huaanwork-settings.json'), JSON.stringify({
      base_url: 'http://127.0.0.1:1234/v1', model: 'm', api_key: '', models: [], active_model_id: '',
    }), 'utf8')
    expect(loadSettings(profileDir).base_url).toBe('http://127.0.0.1:1234/v1')
  })

  it('does not hardcode the desktop profile name', () => {
    const home = mkdtempSync(join(tmpdir(), 'model-home-'))
    const desktopProfile = join(home, 'profiles', 'desktop')
    mkdirSync(desktopProfile, { recursive: true })
    writeFileSync(join(desktopProfile, 'huaanwork-settings.json'), JSON.stringify({ base_url: 'http://127.0.0.1:9999/v1' }), 'utf8')
    // 传的是 home 而非 profileDir:不得再从 home 拼出 profiles/desktop 读到这份文件。
    expect(loadSettings(home).base_url).not.toBe('http://127.0.0.1:9999/v1')
  })
})

test("route tool names survive the static tool filter", () => {
  const payloads = [
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "propose_plan", arguments: "{\"objective\":\"汇总三份材料\"}" } }] } }],
    }),
  ];
  assert.equal(parseSseToolCalls(payloads, isRegisteredToolName).length, 1);

  const requestInput = [
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "c2", function: { name: "request_input", arguments: "{\"prompt\":\"还缺哪一份\"}" } }] } }],
    }),
  ];
  assert.equal(parseSseToolCalls(requestInput, isRegisteredToolName).length, 1);
});

test("exit_plan_mode survives the static tool filter, ask_user_question does not", () => {
  assert.equal(isRegisteredToolName("exit_plan_mode"), true);
  assert.equal(isRegisteredToolName("ask_user_question"), false);
});


test("goal tools survive the static tool filter", () => {
  for (const name of ["get_goal", "create_goal", "update_goal"]) {
    assert.equal(isRegisteredToolName(name), true, name);
  }
});

test("agent package tools survive the static tool filter", () => {
  for (const name of ["agent_propose", "agent_commit", "agent_skill_run", "agent_http"]) {
    assert.equal(isRegisteredToolName(name), true, name);
  }
  // 流式解析曾把 agent_propose 当未知工具静默丢弃,回合退化成 NO_ACTION。
  const payloads = [
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "a1", function: { name: "agent_propose", arguments: "{\"slug\":\"daily-brief\"}" } }] } }],
    }),
  ];
  assert.equal(parseSseToolCalls(payloads, isRegisteredToolName).length, 1);
  assert.equal(isRegisteredToolName("agent_unknown"), false);
});

test("skill creation tools survive the static tool filter", () => {
  for (const name of ["skill_propose", "skill_commit"]) {
    assert.equal(isRegisteredToolName(name), true, name);
  }
  // 上游已返回原生工具调用时,不得因适配器白名单遗漏而退化成 EMPTY_RESPONSE。
  const payloads = [
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "s1", function: { name: "skill_propose", arguments: "{\"name\":\"daily-summary\"}" } }] } }],
    }),
  ];
  assert.equal(parseSseToolCalls(payloads, isRegisteredToolName).length, 1);
  assert.equal(isRegisteredToolName("skill_unknown"), false);
});

test("knowledge query tools survive the static tool filter", () => {
  for (const name of ["kb_list_docs", "kb_search", "kb_read_chunk", "kb_read_wiki"]) {
    assert.equal(isRegisteredToolName(name), true, name);
  }
  // 原生调用必须被解析成 tool-call，而不是静默丢弃退化成 NO_ACTION / EMPTY_RESPONSE。
  const payloads = [
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "kb1", function: { name: "kb_search", arguments: "{\"query\":\"政策\"}" } }] } }],
    }),
  ];
  assert.equal(parseSseToolCalls(payloads, isRegisteredToolName).length, 1);
  assert.equal(isRegisteredToolName("kb_unknown"), false);
});

test("result_present survives the static tool filter and streams as a tool-call instead of NO_ACTION", async () => {
  assert.equal(isRegisteredToolName("result_present"), true);
  const argsJson = JSON.stringify({ title: "验收报告", format: "markdown", content: "## 结论\n- 通过" });
  const payloads = [
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "r1", function: { name: "result_present", arguments: argsJson } }] } }],
    }),
  ];
  const parsed = parseSseToolCalls(payloads, isRegisteredToolName);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.name, "result_present");

  // 复现真机验收 D2：思考之后紧跟原生 result_present 工具调用，适配器必须直接发出
  // tool-call，而不得把调用静默丢弃并重放成 NO_ACTION / EMPTY_RESPONSE。
  const original = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return sseResponse([
      { choices: [{ delta: { reasoning_content: "调用 result_present 提交报告。" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "r1", function: { name: "result_present", arguments: argsJson } }] }, finish_reason: "tool_calls" }] },
      "[DONE]",
    ]);
  };
  try {
    const profileDir = mkdtempSync(join(tmpdir(), "huaanwork-result-present-model-"));
    writeFileSync(
      join(profileDir, "huaanwork-settings.json"),
      JSON.stringify({ base_url: "http://127.0.0.1:11434/v1", model: "local", api_key: "" }),
      "utf8",
    );
    const adapter = new HuaAnWorkAdapter(profileDir);
    const chunks = await collect(adapter.stream(userOptions()));
    assert.equal(fetchCount, 1);
    const toolEnd = chunks.find(
      (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
    );
    assert.ok(toolEnd && toolEnd.type === "block-end" && toolEnd.block.type === "tool-call");
    assert.equal(toolEnd.block.name, "result_present");
    assert.deepEqual(JSON.parse(toolEnd.block.arguments), JSON.parse(argsJson));
    const finish = chunks.at(-1);
    assert.deepEqual(finish, { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("expert_team_dispatch survives both static parsers and streams as a tool-call", async () => {
  // 团队派工工具只在团队回合挂载,但名字必须在静态放行表里:否则真实模型的 SSE /
  // 文本协议调用会被 parseSseToolCalls / parseTextProtocol 静默丢弃,回合退化成
  // NO_ACTION / EMPTY_RESPONSE 而任务没有真正派工。
  assert.equal(isRegisteredToolName("expert_team_dispatch"), true);
  const argsJson = JSON.stringify({ memberId: "m1", kind: "execute", task: "撰写正文" });
  const payloads = [
    JSON.stringify({
      choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "expert_team_dispatch", arguments: argsJson } }] } }],
    }),
  ];
  const parsed = parseSseToolCalls(payloads, isRegisteredToolName);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.name, "expert_team_dispatch");

  const original = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return sseResponse([
      { choices: [{ delta: { reasoning_content: "先派执行成员。" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "t1", function: { name: "expert_team_dispatch", arguments: argsJson } }] }, finish_reason: "tool_calls" }] },
      "[DONE]",
    ]);
  };
  try {
    const profileDir = mkdtempSync(join(tmpdir(), "huaanwork-expert-team-model-"));
    writeFileSync(
      join(profileDir, "huaanwork-settings.json"),
      JSON.stringify({ base_url: "http://127.0.0.1:11434/v1", model: "local", api_key: "" }),
      "utf8",
    );
    const chunks = await collect(new HuaAnWorkAdapter(profileDir).stream(userOptions()));
    assert.equal(fetchCount, 1);
    const toolEnd = chunks.find(
      (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
    );
    assert.ok(toolEnd && toolEnd.type === "block-end" && toolEnd.block.type === "tool-call");
    assert.equal(toolEnd.block.name, "expert_team_dispatch");
    assert.deepEqual(JSON.parse(toolEnd.block.arguments), JSON.parse(argsJson));
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("expert_team_dispatch survives the XML text protocol", async () => {
  const original = globalThis.fetch;
  const xml = [
    `<tool_call name="expert_team_dispatch">`,
    `<arg name="memberId">m2</arg>`,
    `<arg name="kind">review</arg>`,
    `<arg name="task">审查正文</arg>`,
    `</tool_call>`,
  ].join("\n");
  globalThis.fetch = async () => sseResponse([{ choices: [{ delta: { content: xml } }] }, "[DONE]"]);
  try {
    const profileDir = mkdtempSync(join(tmpdir(), "huaanwork-expert-team-text-protocol-"));
    writeFileSync(
      join(profileDir, "huaanwork-settings.json"),
      JSON.stringify({ base_url: "http://127.0.0.1:11434/v1", model: "local", api_key: "" }),
      "utf8",
    );
    const chunks = await collect(new HuaAnWorkAdapter(profileDir).stream(userOptions()));
    const toolEnd = chunks.find(
      (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
    );
    assert.ok(toolEnd && toolEnd.type === "block-end" && toolEnd.block.type === "tool-call");
    assert.equal(toolEnd.block.name, "expert_team_dispatch");
    assert.equal(chunks.some((chunk) => chunk.type === "text-delta"), false);
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

test("kb_org_* organizer tools survive the static tool filter and stream as tool-calls", async () => {
  // 整理工具是三个宿主工具:漏注册会把模型的调用静默丢掉,回合「正常结束但任务没做」。
  for (const name of ["kb_org_get_delta", "kb_org_read_doc", "kb_org_mark_organized"]) {
    assert.equal(isRegisteredToolName(name), true, name);
    const argsJson = JSON.stringify({ kbId: "kb-1" });
    const payloads = [
      JSON.stringify({
        choices: [{ delta: { tool_calls: [{ index: 0, id: `k-${name}`, function: { name, arguments: argsJson } }] } }],
      }),
    ];
    const parsed = parseSseToolCalls(payloads, isRegisteredToolName);
    assert.equal(parsed.length, 1, name);
    assert.equal(parsed[0]?.name, name);
  }

  const original = globalThis.fetch;
  let fetchCount = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return sseResponse([
      { choices: [{ delta: { reasoning_content: "先读批次增量。" } }] },
      { choices: [{ delta: { tool_calls: [{ index: 0, id: "k1", function: { name: "kb_org_get_delta", arguments: "{\"kbId\":\"kb-1\"}" } }] }, finish_reason: "tool_calls" }] },
      "[DONE]",
    ]);
  };
  try {
    const profileDir = mkdtempSync(join(tmpdir(), "huaanwork-kb-org-model-"));
    writeFileSync(
      join(profileDir, "huaanwork-settings.json"),
      JSON.stringify({ base_url: "http://127.0.0.1:11434/v1", model: "local", api_key: "" }),
      "utf8",
    );
    const chunks = await collect(new HuaAnWorkAdapter(profileDir).stream(userOptions()));
    assert.equal(fetchCount, 1);
    const toolEnd = chunks.find(
      (chunk) => chunk.type === "block-end" && chunk.block.type === "tool-call",
    );
    assert.ok(toolEnd && toolEnd.type === "block-end" && toolEnd.block.type === "tool-call");
    assert.equal(toolEnd.block.name, "kb_org_get_delta");
    assert.deepEqual(chunks.at(-1), { type: "finish", reason: { kind: "tool-calls" } });
  } finally {
    globalThis.fetch = original;
  }
});

describe("session-bound model selection", () => {
  function profileWithSettings(settings: Record<string, unknown>): string {
    const root = mkdtempSync(join(tmpdir(), "huaanwork-session-model-"));
    writeFileSync(join(root, "huaanwork-settings.json"), JSON.stringify(settings), "utf8");
    return root;
  }

  const twoModels = [
    { id: "active", name: "Active", base_url: "http://127.0.0.1:11434/v1", model: "qwen", api_key: "" },
    { id: "pinned", name: "Pinned", base_url: "http://127.0.0.2:9999/v1", model: "llama", api_key: "pk" },
  ];

  test("stream requests the model pinned to the session instead of the global active model", async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = async (input) => {
      urls.push(String(input));
      return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
    };
    try {
      const profileDir = profileWithSettings({
        base_url: "http://127.0.0.1:11434/v1", model: "qwen", api_key: "",
        models: twoModels, active_model_id: "active", allow_network: false,
      });
      const adapter = new HuaAnWorkAdapter(profileDir, new Map([["s1", "pinned"]]));
      await collect(adapter.stream(userOptions({ sessionId: "s1" as GenerateOptions["sessionId"] })));
      assert.deepEqual(urls, ["http://127.0.0.2:9999/v1/chat/completions"]);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("stream refuses a session-bound public endpoint under the LAN-only gate without calling fetch", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
    };
    try {
      const profileDir = profileWithSettings({
        base_url: "http://127.0.0.1:11434/v1", model: "qwen", api_key: "",
        models: [
          twoModels[0],
          { id: "cloud", name: "Cloud", base_url: "https://api.example.com/v1", model: "cloud", api_key: "k" },
        ],
        active_model_id: "active",
        allow_network: false,
      });
      const adapter = new HuaAnWorkAdapter(profileDir, new Map([["s1", "cloud"]]));
      await expect(collect(adapter.stream(userOptions({ sessionId: "s1" as GenerateOptions["sessionId"] }))))
        .rejects.toThrow(/公网/);
      assert.equal(calls, 0);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("stream reports a deleted session-bound model instead of falling back to the active one", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = async () => {
      calls += 1;
      return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
    };
    try {
      const profileDir = profileWithSettings({
        base_url: "http://127.0.0.1:11434/v1", model: "qwen", api_key: "",
        models: [twoModels[0]], active_model_id: "active", allow_network: false,
      });
      const adapter = new HuaAnWorkAdapter(profileDir, new Map([["s1", "deleted"]]));
      await expect(collect(adapter.stream(userOptions({ sessionId: "s1" as GenerateOptions["sessionId"] }))))
        .rejects.toThrow("模型不存在");
      assert.equal(calls, 0);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("stream uses flat settings for a session pinned to the synthesized default entry", async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    let body: { model?: string } | undefined;
    globalThis.fetch = async (input, init) => {
      urls.push(String(input));
      body = JSON.parse(String(init?.body)) as { model?: string };
      return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
    };
    try {
      // 扁平设置:没有 `models` 数组,parseSettings 合成 id='default' 的条目。
      const profileDir = profileWithSettings({
        base_url: "http://127.0.0.1:4242/v1", model: "qwen", api_key: "", allow_network: false,
      });
      const adapter = new HuaAnWorkAdapter(profileDir, new Map([["s1", "default"]]));
      await collect(adapter.stream(userOptions({ sessionId: "s1" as GenerateOptions["sessionId"] })));
      assert.deepEqual(urls, ["http://127.0.0.1:4242/v1/chat/completions"]);
      assert.equal(body?.model, "qwen");
    } finally {
      globalThis.fetch = original;
    }
  });

  test("stream re-reads the session model table so a table created after apply still pins the model", async () => {
    const original = globalThis.fetch;
    const urls: string[] = [];
    globalThis.fetch = async (input) => {
      urls.push(String(input));
      return sseResponse([{ choices: [{ delta: { content: "ok" } }] }, "[DONE]"]);
    };
    try {
      const profileDir = profileWithSettings({
        base_url: "http://127.0.0.1:11434/v1", model: "qwen", api_key: "",
        models: twoModels, active_model_id: "active", allow_network: false,
      });
      // 构造时表还不存在(Loader 里宿主 apply 尚未运行),之后才可见。
      let table: Map<string, string> | undefined;
      const adapter = new HuaAnWorkAdapter(profileDir, () => table);
      await collect(adapter.stream(userOptions({ sessionId: "s1" as GenerateOptions["sessionId"] })));
      table = new Map([["s1", "pinned"]]);
      await collect(adapter.stream(userOptions({ sessionId: "s1" as GenerateOptions["sessionId"] })));
      assert.deepEqual(urls, [
        "http://127.0.0.1:11434/v1/chat/completions",
        "http://127.0.0.2:9999/v1/chat/completions",
      ]);
    } finally {
      globalThis.fetch = original;
    }
  });
});
