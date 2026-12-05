import { describe, expect, test } from 'vitest'

import { parseSettings, type AppSettings } from '../../src/huaanwork-host/settings.ts'
import { computeExtractConfigHash } from '../../src/huaanwork-host/knowledge/extractors/extract-config.ts'
import { MAX_VISION_PDF_PAGES } from '../../src/huaanwork-host/knowledge/types.ts'
import {
  computeSettingsExtractConfigHash,
  resolveVisionModel,
} from '../../src/huaanwork-host/knowledge/vision-config.ts'
import { knowledgeHttpFetch, type KnowledgeHttpFetchOptions } from '../../src/huaanwork-host/knowledge/http-fetch.ts'

const BASE_URL = 'http://127.0.0.1:11434/v1'

/** 用 `parseSettings` 构造真实形状的 AppSettings（含模型条目与视觉开关）。 */
function visionSettings(opts: {
  models: readonly { id: string; supportsVision: boolean }[]
  activeId: string
  visionId?: string
}): AppSettings {
  return parseSettings({
    models: opts.models.map((entry) => ({
      id: entry.id,
      name: entry.id.toUpperCase(),
      base_url: BASE_URL,
      model: `${entry.id}-model`,
      api_key: `key-${entry.id}`,
      ...(entry.supportsVision ? { supports_vision: true } : {}),
    })),
    active_model_id: opts.activeId,
    knowledge_vision_model_id: opts.visionId ?? '',
  })
}

describe('resolveVisionModel', () => {
  test('empty knowledge_vision_model_id follows a vision-capable active model', () => {
    const enabled = resolveVisionModel(
      visionSettings({ models: [{ id: 'text', supportsVision: false }, { id: 'vlm', supportsVision: true }], activeId: 'vlm' }),
    )
    expect(enabled).toEqual({
      enabled: true,
      visionModelId: 'vlm',
      endpoint: { id: 'vlm', base_url: BASE_URL, model: 'vlm-model', api_key: 'key-vlm' },
    })
  })

  test('empty knowledge_vision_model_id with a text-only active model disables vision', () => {
    expect(resolveVisionModel(visionSettings({ models: [{ id: 'text', supportsVision: false }], activeId: 'text' }))).toEqual(
      { enabled: false, visionModelId: '' },
    )
  })

  test('an explicit vision model id selects that entry when it exists and supports vision', () => {
    const resolved = resolveVisionModel(
      visionSettings({
        models: [{ id: 'text', supportsVision: false }, { id: 'v1', supportsVision: true }],
        activeId: 'text',
        visionId: 'v1',
      }),
    )
    expect(resolved).toEqual({
      enabled: true,
      visionModelId: 'v1',
      endpoint: { id: 'v1', base_url: BASE_URL, model: 'v1-model', api_key: 'key-v1' },
    })
  })

  test('a deleted explicit vision model id disables vision without falling back to the active model', () => {
    expect(
      resolveVisionModel(visionSettings({ models: [{ id: 'vlm', supportsVision: true }], activeId: 'vlm', visionId: 'ghost' })),
    ).toEqual({ enabled: false, visionModelId: '' })
  })

  test('an explicit non-vision model id disables vision instead of silently using text extraction fallbacks', () => {
    expect(
      resolveVisionModel(
        visionSettings({
          models: [{ id: 'vlm', supportsVision: true }, { id: 'plain', supportsVision: false }],
          activeId: 'vlm',
          visionId: 'plain',
        }),
      ),
    ).toEqual({ enabled: false, visionModelId: '' })
  })

  test('empty models disable vision in both auto and explicit modes', () => {
    expect(resolveVisionModel(parseSettings({ models: [] }))).toEqual({ enabled: false, visionModelId: '' })
    expect(resolveVisionModel(parseSettings({ models: [], knowledge_vision_model_id: 'v1' }))).toEqual({
      enabled: false,
      visionModelId: '',
    })
  })
})

describe('computeSettingsExtractConfigHash', () => {
  test('delegates byte-for-byte to computeExtractConfigHash (no parallel hash)', () => {
    const disabled = visionSettings({ models: [{ id: 'text', supportsVision: false }], activeId: 'text' })
    expect(computeSettingsExtractConfigHash(disabled)).toBe(
      computeExtractConfigHash({ visionEnabled: false, visionModelId: '', maxVisionPdfPages: MAX_VISION_PDF_PAGES }),
    )

    const explicit = visionSettings({
      models: [{ id: 'text', supportsVision: false }, { id: 'v1', supportsVision: true }],
      activeId: 'text',
      visionId: 'v1',
    })
    expect(computeSettingsExtractConfigHash(explicit)).toBe(
      computeExtractConfigHash({ visionEnabled: true, visionModelId: 'v1', maxVisionPdfPages: MAX_VISION_PDF_PAGES }),
    )

    const auto = visionSettings({ models: [{ id: 'vlm', supportsVision: true }], activeId: 'vlm' })
    expect(computeSettingsExtractConfigHash(auto)).toBe(
      computeExtractConfigHash({ visionEnabled: true, visionModelId: 'vlm', maxVisionPdfPages: MAX_VISION_PDF_PAGES }),
    )
  })

  test('the default page limit is the shared MAX_VISION_PDF_PAGES constant and an override changes the hash', () => {
    const settings = visionSettings({
      models: [{ id: 'text', supportsVision: false }, { id: 'v1', supportsVision: true }],
      activeId: 'text',
      visionId: 'v1',
    })
    expect(MAX_VISION_PDF_PAGES).toBe(50)
    expect(computeSettingsExtractConfigHash(settings, 7)).toBe(
      computeExtractConfigHash({ visionEnabled: true, visionModelId: 'v1', maxVisionPdfPages: 7 }),
    )
    expect(computeSettingsExtractConfigHash(settings, 7)).not.toBe(computeSettingsExtractConfigHash(settings))
  })
})

type FetchCall = { readonly input: string | URL | Request; readonly init: RequestInit | undefined }

function recordingFetch(calls: FetchCall[], respond: () => Response | Promise<Response>): typeof fetch {
  return async (input, init) => {
    calls.push({ input, init })
    return respond()
  }
}

function fetchOpts(overrides: Partial<KnowledgeHttpFetchOptions> & { url: string }): KnowledgeHttpFetchOptions {
  return { allowNetwork: false, timeoutMs: 1_000, ...overrides }
}

describe('knowledgeHttpFetch URL and network gates', () => {
  test('rejects non-http(s) and unparsable URLs as invalid-url without calling fetch', async () => {
    for (const url of ['file:///etc/passwd', 'ftp://example.com/x', 'javascript:alert(1)', 'not a url', '']) {
      const calls: FetchCall[] = []
      const result = await knowledgeHttpFetch(fetchOpts({ url, fetchImpl: recordingFetch(calls, () => new Response('ok')) }))
      expect(result).toEqual({ ok: false, reason: 'invalid-url', error: expect.any(String) })
      expect(calls).toHaveLength(0)
    }
  })

  test('allowNetwork false lets loopback, RFC1918, *.local and IPv6 private endpoints through', async () => {
    const allowed = [
      'http://127.0.0.1:11434/v1',
      'http://localhost:8080/v1',
      'http://10.0.0.2/v1',
      'http://192.168.1.10/v1',
      'http://gpu-box.local:11434/v1',
      'http://[::1]:8080/v1',
      'http://[fd12::1]:11434/v1',
    ]
    for (const url of allowed) {
      const calls: FetchCall[] = []
      const result = await knowledgeHttpFetch(
        fetchOpts({ url, allowNetwork: false, fetchImpl: recordingFetch(calls, () => new Response('{}', { status: 200 })) }),
      )
      expect(result.ok).toBe(true)
      expect(calls).toHaveLength(1)
      expect(calls[0]!.init?.redirect).toBe('manual')
    }
  })

  test('allowNetwork false blocks public endpoints and plain internal hostnames without calling fetch', async () => {
    for (const url of ['https://api.openai.com/v1', 'http://nas.internal:11434/v1']) {
      const calls: FetchCall[] = []
      const result = await knowledgeHttpFetch(
        fetchOpts({ url, allowNetwork: false, fetchImpl: recordingFetch(calls, () => new Response('{}')) }),
      )
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('network-blocked')
        expect(result.error).toContain('仅局域网模式')
      }
      expect(calls).toHaveLength(0)
    }
  })

  test('allowNetwork true lets public endpoints through', async () => {
    const calls: FetchCall[] = []
    const result = await knowledgeHttpFetch(
      fetchOpts({
        url: 'https://api.openai.com/v1/chat/completions',
        allowNetwork: true,
        fetchImpl: recordingFetch(calls, () => new Response('{}', { status: 200 })),
      }),
    )
    expect(result.ok).toBe(true)
    expect(calls).toHaveLength(1)
  })

  test('credential-bearing URLs never leak userinfo on the network-blocked or invalid-url paths (G4-I1)', async () => {
    // 无路径带端口时 WEB_URL 会把尾随中文标点吞进 URL，maskUrl 解析失败后原样返回。
    const blocked = await knowledgeHttpFetch(
      fetchOpts({ url: 'https://alice:hunter2@api.openai.com:8443', fetchImpl: async () => new Response('{}') }),
    )
    expect(blocked.ok).toBe(false)
    if (!blocked.ok) {
      expect(blocked.reason).toBe('network-blocked')
      expect(blocked.error).not.toContain('hunter2')
      expect(blocked.error).not.toContain('alice')
      expect(blocked.error).toContain('api.openai.com:8443')
      expect(blocked.error).toContain('）。请在')
    }

    // 畸形端口让 new URL 抛错：invalid-url 回显必须先剥凭据再脱敏。
    const invalid = await knowledgeHttpFetch(
      fetchOpts({ url: 'https://alice:hunter2@host:bad/v1', fetchImpl: async () => new Response('{}') }),
    )
    expect(invalid.ok).toBe(false)
    if (!invalid.ok) {
      expect(invalid.reason).toBe('invalid-url')
      expect(invalid.error).not.toContain('hunter2')
      expect(invalid.error).not.toContain('alice')
    }

    // 无路径无端口：origin 同样不得泄漏凭据（文案 punycode 化属已登记的 maskSecrets 残留）。
    const noPort = await knowledgeHttpFetch(
      fetchOpts({ url: 'https://alice:hunter2@api.openai.com', fetchImpl: async () => new Response('{}') }),
    )
    expect(noPort.ok).toBe(false)
    if (!noPort.ok) {
      expect(noPort.reason).toBe('network-blocked')
      expect(noPort.error).not.toContain('hunter2')
      expect(noPort.error).not.toContain('alice')
    }
  })

  test('passing origin instead of the raw URL keeps the LAN gate decision unchanged', async () => {
    for (const url of [
      'http://alice:hunter2@192.168.1.10:11434/v1',
      'http://alice:hunter2@127.0.0.1:11434',
      'http://alice:hunter2@[::1]:8080/v1',
      'http://alice:hunter2@gpu-box.local:11434/v1',
    ]) {
      const result = await knowledgeHttpFetch(
        fetchOpts({ url, allowNetwork: false, fetchImpl: async () => new Response('{}', { status: 200 }) }),
      )
      expect(result.ok).toBe(true)
    }
    const publicResult = await knowledgeHttpFetch(
      fetchOpts({ url: 'https://alice:hunter2@api.openai.com', fetchImpl: async () => new Response('{}') }),
    )
    expect(publicResult.ok).toBe(false)
    if (!publicResult.ok) expect(publicResult.reason).toBe('network-blocked')
  })
})

describe('knowledgeHttpFetch redirects, error bodies and caps', () => {
  test('302 and 307 redirects are blocked instead of followed, including LAN to public', async () => {
    for (const status of [302, 307]) {
      for (const allowNetwork of [false, true]) {
        const calls: FetchCall[] = []
        const result = await knowledgeHttpFetch(
          fetchOpts({
            url: BASE_URL,
            allowNetwork,
            fetchImpl: recordingFetch(
              calls,
              () => new Response('moved', { status, headers: { location: 'https://api.openai.com/v1' } }),
            ),
          }),
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
          expect(result.reason).toBe('redirect-blocked')
          expect(result.status).toBe(status)
          expect(result.error).toContain(String(status))
          expect(result.error).toContain('127.0.0.1:11434')
        }
        expect(calls).toHaveLength(1)
      }
    }
  })

  test('401/500 error bodies are never read and the masked error contains only status and endpoint host', async () => {
    const secret = 'sk-secret-abc123'
    const leak = `${secret} raw body leak`
    for (const status of [401, 500]) {
      let seenAuthorization: string | undefined
      let cancels = 0
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          controller.enqueue(new TextEncoder().encode(leak))
        },
        cancel() {
          cancels += 1
        },
      })
      const result = await knowledgeHttpFetch(
        fetchOpts({
          url: `${BASE_URL}/chat/completions`,
          method: 'POST',
          headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
          body: '{"model":"vlm"}',
          fetchImpl: async (_input, init) => {
            seenAuthorization = (init?.headers as Record<string, string> | undefined)?.['Authorization']
            expect(init?.method).toBe('POST')
            expect(init?.body).toBe('{"model":"vlm"}')
            return new Response(body, { status })
          },
        }),
      )
      expect(seenAuthorization).toBe(`Bearer ${secret}`)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('http-error')
        expect(result.status).toBe(status)
        expect(result.error).toContain(String(status))
        expect(result.error).toContain('127.0.0.1:11434')
        expect(result.error).not.toContain('raw body leak')
        expect(result.error).not.toContain(secret)
        // 错误分支取消响应体而不是读完（正文任何内容都不会进入结果）。
        expect(cancels).toBe(1)
      }
    }
  })

  test('successful bodies over maxResponseBytes are truncated via readCappedBytes', async () => {
    const result = await knowledgeHttpFetch(
      fetchOpts({
        url: BASE_URL,
        maxResponseBytes: 16,
        fetchImpl: async () => new Response(new Uint8Array(64).fill(7), { status: 200 }),
      }),
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.status).toBe(200)
      expect(result.bytes.byteLength).toBe(16)
      expect(result.truncated).toBe(true)
    }
  })

  test('bodies under the cap are returned whole and untruncated', async () => {
    const payload = new TextEncoder().encode('{"choices":[]}')
    const result = await knowledgeHttpFetch(
      fetchOpts({ url: BASE_URL, fetchImpl: async () => new Response(payload, { status: 200 }) }),
    )
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.truncated).toBe(false)
      expect(new TextDecoder().decode(result.bytes)).toBe('{"choices":[]}')
    }
  })

  test('non-finite maxResponseBytes falls back to the default cap instead of reading unbounded (G4-M6)', async () => {
    for (const maxResponseBytes of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const result = await knowledgeHttpFetch(
        fetchOpts({
          url: BASE_URL,
          maxResponseBytes,
          fetchImpl: async () => new Response(new Uint8Array(3 * 1024 * 1024).fill(7), { status: 200 }),
        }),
      )
      expect(result.ok).toBe(true)
      if (result.ok) {
        expect(result.bytes.byteLength).toBe(2 * 1024 * 1024)
        expect(result.truncated).toBe(true)
      }
    }
  })

  test('timeouts converge to timeout and caller AbortSignal converges to aborted', async () => {
    const hangUntilAborted = (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal
        if (!signal) {
          reject(new Error('missing combined abort signal'))
          return
        }
        if (signal.aborted) {
          reject(signal.reason)
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })

    const timedOut = await knowledgeHttpFetch(
      fetchOpts({ url: BASE_URL, timeoutMs: 25, fetchImpl: hangUntilAborted }),
    )
    expect(timedOut.ok).toBe(false)
    if (!timedOut.ok) {
      expect(timedOut.reason).toBe('timeout')
      expect(timedOut.error).toContain('超时')
    }

    const controller = new AbortController()
    const pending = knowledgeHttpFetch(
      fetchOpts({ url: BASE_URL, timeoutMs: 5_000, signal: controller.signal, fetchImpl: hangUntilAborted }),
    )
    controller.abort()
    const aborted = await pending
    expect(aborted.ok).toBe(false)
    if (!aborted.ok) {
      expect(aborted.reason).toBe('aborted')
      expect(aborted.error).toContain('取消')
    }
  })

  test('network failures map to network-error with masked message', async () => {
    const result = await knowledgeHttpFetch(
      fetchOpts({
        url: BASE_URL,
        fetchImpl: async () => {
          throw new TypeError('getaddrinfo ENOTFOUND upstream Authorization: Bearer sk-secret-abc123')
        },
      }),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.reason).toBe('network-error')
      expect(result.error).not.toContain('sk-secret-abc123')
    }
  })

  test('clamps negative, zero, and non-finite timeoutMs instead of throwing synchronously (C-M2)', async () => {
    const hangUntilAborted = (_input: string | URL | Request, init?: RequestInit): Promise<Response> =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal
        if (!signal) {
          reject(new Error('missing combined abort signal'))
          return
        }
        if (signal.aborted) {
          reject(signal.reason)
          return
        }
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })

    for (const badTimeout of [-10, 0]) {
      const res = await knowledgeHttpFetch(
        fetchOpts({ url: BASE_URL, timeoutMs: badTimeout, fetchImpl: hangUntilAborted }),
      )
      expect(res.ok).toBe(false)
      if (!res.ok) {
        expect(res.reason).toBe('timeout')
        expect(res.error).toContain('1 ms')
      }
    }

    const nanRes = await knowledgeHttpFetch(
      fetchOpts({
        url: BASE_URL,
        timeoutMs: Number.NaN,
        fetchImpl: async () => new Response('ok', { status: 200 }),
      }),
    )
    expect(nanRes.ok).toBe(true)
  })
})
