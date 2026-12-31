import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  agentsDirectoryErrors,
  defaultSettings,
  emptySettings,
  mergeSettings,
  parseSettings,
  readHuaanworkSettings,
  readHuaanworkSettingsSync,
  writeHuaanworkSettings,
} from '../../src/huaanwork-host/settings.ts'

describe('settings logic ported from sidecar', () => {
  test('parseSettings and mergeSettings handle automation_timeout_ms', () => {
    expect(parseSettings({}).automation_timeout_ms).toBe(600_000)
    expect(parseSettings({ automation_timeout_ms: 1234 }).automation_timeout_ms).toBe(1234)
    expect(parseSettings({ automation_timeout_ms: -5 }).automation_timeout_ms).toBe(600_000)
    expect(parseSettings({ automation_timeout_ms: 0 }).automation_timeout_ms).toBe(600_000)
    const next = mergeSettings(parseSettings({}), { automation_timeout_ms: 2000 })
    expect(next.automation_timeout_ms).toBe(2000)
    const kept = mergeSettings(parseSettings({ automation_timeout_ms: 2000 }), { theme: 'dark' })
    expect(kept.automation_timeout_ms).toBe(2000)
    const kept2 = mergeSettings(parseSettings({ automation_timeout_ms: 2000 }), { automation_timeout_ms: -1 })
    expect(kept2.automation_timeout_ms).toBe(2000)
  })

  test('parseSettings clamps max_concurrent_turns to 1..8 and defaults to 3', () => {
    expect(parseSettings({}).max_concurrent_turns).toBe(3)
    expect(parseSettings({ max_concurrent_turns: 3 }).max_concurrent_turns).toBe(3)
    expect(parseSettings({ max_concurrent_turns: 0 }).max_concurrent_turns).toBe(1)
    expect(parseSettings({ max_concurrent_turns: -2 }).max_concurrent_turns).toBe(1)
    expect(parseSettings({ max_concurrent_turns: 9 }).max_concurrent_turns).toBe(8)
    expect(parseSettings({ max_concurrent_turns: 1.5 }).max_concurrent_turns).toBe(3)
    expect(parseSettings({ max_concurrent_turns: '4' }).max_concurrent_turns).toBe(3)
    const saved = mergeSettings(parseSettings({}), { max_concurrent_turns: 9 })
    expect(saved.max_concurrent_turns).toBe(8)
    const kept = mergeSettings(parseSettings({ max_concurrent_turns: 4 }), { theme: 'dark' })
    expect(kept.max_concurrent_turns).toBe(4)
  })

  test('parseSettings synthesizes one entry from legacy flat fields', () => {
    const got = parseSettings({ base_url: 'http://127.0.0.1:9/v1', model: 'qwen', api_key: '', theme: 'dark' })
    expect(got.theme).toBe('dark')
    expect(got.model).toBe('qwen')
    expect(got.base_url).toBe('http://127.0.0.1:9/v1')
    expect(got.models).toHaveLength(1)
    expect(got.models[0]!.model).toBe('qwen')
    expect(got.active_model_id).toBe(got.models[0]!.id)
  })

  test('parseSettings empty object matches defaultSettings shape', () => {
    const got = parseSettings({})
    expect(got.theme).toBe(defaultSettings.theme)
    expect(got.models).toHaveLength(1)
    expect(got.active_model_id).toBe('default')
    expect(got.base_url).toBe(defaultSettings.base_url)
  })

  test('parseSettings honors explicit empty models list', () => {
    const got = parseSettings({ models: [], model: 'stale' })
    expect(got.models).toEqual([])
    expect(got.model).toBe('')
    expect(got.active_model_id).toBe('')
  })

  test('parseSettings picks active entry and mirrors flat fields', () => {
    const got = parseSettings({
      models: [
        { id: 'a', name: 'Ollama', base_url: 'http://127.0.0.1:11434/v1', model: 'qwen', api_key: '' },
        { id: 'b', name: 'LM Studio', base_url: 'http://127.0.0.1:1234/v1', model: 'llama', api_key: 'k' },
      ],
      active_model_id: 'b',
      model: 'ignored',
    })
    expect(got.active_model_id).toBe('b')
    expect(got.model).toBe('llama')
    expect(got.base_url).toBe('http://127.0.0.1:1234/v1')
    expect(got.api_key).toBe('k')
  })

  test('mergeSettings theme does not clear models', () => {
    const current = parseSettings({
      models: [{ id: 'a', name: 'A', base_url: 'http://x/v1', model: 'qwen', api_key: '' }],
      active_model_id: 'a',
      theme: 'light',
    })
    const next = mergeSettings(current, { theme: 'dark' })
    expect(next.theme).toBe('dark')
    expect(next.models).toHaveLength(1)
    expect(next.model).toBe('qwen')
  })

  test('mergeSettings legacy model updates the active entry', () => {
    const current = parseSettings({ model: 'old', theme: 'light' })
    const next = mergeSettings(current, { model: 'x' })
    expect(next.model).toBe('x')
    expect(next.theme).toBe('light')
    expect(next.models[0]!.model).toBe('x')
  })

  test('mergeSettings replaces models and switches active', () => {
    const current = parseSettings({ model: 'old' })
    const next = mergeSettings(current, {
      models: [
        { id: 'one', name: 'One', base_url: 'http://a/v1', model: 'a', api_key: '' },
        { id: 'two', name: 'Two', base_url: 'http://b/v1', model: 'b', api_key: 's' },
      ],
      active_model_id: 'two',
    })
    expect(next.active_model_id).toBe('two')
    expect(next.model).toBe('b')
    expect(next.base_url).toBe('http://b/v1')
    expect(next.api_key).toBe('s')
    expect(next.models).toHaveLength(2)
  })

  test('mergeSettings assigns id when client omits it', () => {
    const current = parseSettings({})
    const next = mergeSettings(current, {
      models: [{ name: 'New', base_url: 'http://n/v1', model: 'n', api_key: '' }],
    })
    expect(next.models).toHaveLength(1)
    expect(next.models[0]!.id.length).toBeGreaterThan(0)
    expect(next.models[0]!.name).toBe('New')
    expect(next.active_model_id).toBe(next.models[0]!.id)
  })

  test('parseSettings defaults allow_network to false and honors explicit true', () => {
    expect(parseSettings({}).allow_network).toBe(false)
    expect(parseSettings({ allow_network: true }).allow_network).toBe(true)
    expect(parseSettings({ allow_network: 'yes' }).allow_network).toBe(false)
    // 兼容旧 key: work_allow_network
    expect(parseSettings({ work_allow_network: true }).allow_network).toBe(true)
    expect(parseSettings({ work_allow_network: false }).allow_network).toBe(false)
  })

  test('mergeSettings toggles allow_network without touching models', () => {
    const current = parseSettings({ model: 'qwen' })
    const on = mergeSettings(current, { allow_network: true })
    expect(on.allow_network).toBe(true)
    expect(on.model).toBe('qwen')
    const still = mergeSettings(on, { model: 'other' })
    expect(still.allow_network).toBe(true)
    const off = mergeSettings(still, { allow_network: false })
    expect(off.allow_network).toBe(false)
  })

  test('mergeSettings ignores non-finite automation_timeout_ms', () => {
    const current = parseSettings({ automation_timeout_ms: 2000 })
    expect(mergeSettings(current, { automation_timeout_ms: Infinity }).automation_timeout_ms).toBe(2000)
    expect(mergeSettings(current, { automation_timeout_ms: NaN }).automation_timeout_ms).toBe(2000)
    expect(mergeSettings(current, { automation_timeout_ms: 500 }).automation_timeout_ms).toBe(500)
  })

  test('parseSettings defaults keep_awake to true and honors explicit false', () => {
    expect(parseSettings({}).keep_awake).toBe(true)
    expect(parseSettings({ keep_awake: false }).keep_awake).toBe(false)
    expect(parseSettings({ keep_awake: true }).keep_awake).toBe(true)
    expect(parseSettings({ keep_awake: 'no' }).keep_awake).toBe(true)
  })

  test('mergeSettings toggles keep_awake without touching models', () => {
    const current = parseSettings({ model: 'qwen' })
    expect(current.keep_awake).toBe(true)
    const off = mergeSettings(current, { keep_awake: false })
    expect(off.keep_awake).toBe(false)
    expect(off.model).toBe('qwen')
    const still = mergeSettings(off, { model: 'other' })
    expect(still.keep_awake).toBe(false)
    const on = mergeSettings(still, { keep_awake: true })
    expect(on.keep_awake).toBe(true)
  })

  test('parseSettings defaults guard_mode to ask and rejects unknown values', () => {
    expect(parseSettings({}).guard_mode).toBe('ask')
    expect(parseSettings({ guard_mode: 'ask' }).guard_mode).toBe('ask')
    expect(parseSettings({ guard_mode: 'smart' }).guard_mode).toBe('smart')
    expect(parseSettings({ guard_mode: 'full' }).guard_mode).toBe('full')
    expect(parseSettings({ guard_mode: 'bypass' }).guard_mode).toBe('ask')
    expect(parseSettings({ guard_mode: 1 }).guard_mode).toBe('ask')
  })

  test('mergeSettings updates guard_mode and preserves it across unrelated writes', () => {
    const current = parseSettings({ model: 'qwen' })
    expect(current.guard_mode).toBe('ask')
    const full = mergeSettings(current, { guard_mode: 'full' })
    expect(full.guard_mode).toBe('full')
    expect(full.model).toBe('qwen')
    const kept = mergeSettings(full, { theme: 'dark' })
    expect(kept.guard_mode).toBe('full')
    expect(mergeSettings(full, { guard_mode: 'nope' }).guard_mode).toBe('full')
    expect(mergeSettings(full, { guard_mode: 'ask' }).guard_mode).toBe('ask')
  })

  test('parseSettings and emptySettings expose knowledge_vision_model_id defaulting to empty', () => {
    expect(emptySettings().knowledge_vision_model_id).toBe('')
    expect(parseSettings({}).knowledge_vision_model_id).toBe('')
    // 既有字段全部保留：空对象解析应与 emptySettings() 完全相等（含新字段）。
    expect(parseSettings({})).toEqual(emptySettings())
    expect(parseSettings({ knowledge_vision_model_id: '  v1  ' }).knowledge_vision_model_id).toBe('v1')
    expect(parseSettings({ knowledge_vision_model_id: 42 }).knowledge_vision_model_id).toBe('')
    expect(parseSettings({ knowledge_vision_model_id: null }).knowledge_vision_model_id).toBe('')
  })

  test('mergeSettings updates and clears knowledge_vision_model_id without touching other fields', () => {
    const current = parseSettings({ model: 'qwen' })
    expect(current.knowledge_vision_model_id).toBe('')
    const picked = mergeSettings(current, { knowledge_vision_model_id: '  v1  ' })
    expect(picked.knowledge_vision_model_id).toBe('v1')
    expect(picked.model).toBe('qwen')
    expect(mergeSettings(picked, { theme: 'dark' }).knowledge_vision_model_id).toBe('v1')
    expect(mergeSettings(picked, { knowledge_vision_model_id: '' }).knowledge_vision_model_id).toBe('')
    expect(mergeSettings(picked, { knowledge_vision_model_id: '   ' }).knowledge_vision_model_id).toBe('')
    // 非字符串忽略而不是清空。
    expect(mergeSettings(picked, { knowledge_vision_model_id: 7 }).knowledge_vision_model_id).toBe('v1')
  })

  test('parseSettings and emptySettings expose a nested knowledge_embedding default', () => {
    const defaults = { enabled: false, base_url: '', model: '', api_key: '' }
    expect(emptySettings().knowledge_embedding).toEqual(defaults)
    expect(parseSettings({}).knowledge_embedding).toEqual(defaults)
    // 既有字段全部保留：空对象解析应与 emptySettings() 完全相等（含新嵌套字段）。
    expect(parseSettings({})).toEqual(emptySettings())
  })

  test('emptySettings clones the nested knowledge_embedding object on every call', () => {
    const first = emptySettings()
    first.knowledge_embedding.enabled = true
    first.knowledge_embedding.base_url = 'http://127.0.0.1:11434/v1'
    first.knowledge_embedding.model = 'mutated'
    first.knowledge_embedding.api_key = 'leaked'
    expect(emptySettings().knowledge_embedding).toEqual({ enabled: false, base_url: '', model: '', api_key: '' })
    expect(defaultSettings.knowledge_embedding).toEqual({ enabled: false, base_url: '', model: '', api_key: '' })
  })

  test('parseSettings backfills and validates a legacy settings file without knowledge_embedding', () => {
    const defaults = { enabled: false, base_url: '', model: '', api_key: '' }
    expect(parseSettings({ model: 'qwen' }).knowledge_embedding).toEqual(defaults)
    // 非对象整体回落默认，不让畸形数据进入运行时。
    expect(parseSettings({ knowledge_embedding: 'bad' }).knowledge_embedding).toEqual(defaults)
    expect(parseSettings({ knowledge_embedding: [] }).knowledge_embedding).toEqual(defaults)
    const parsed = parseSettings({
      knowledge_embedding: {
        enabled: true,
        base_url: '  http://127.0.0.1:11434/v1  ',
        model: '  bge-m3  ',
        api_key: 'secret',
      },
    })
    expect(parsed.knowledge_embedding).toEqual({
      enabled: true,
      base_url: 'http://127.0.0.1:11434/v1',
      model: 'bge-m3',
      api_key: 'secret',
    })
    // enabled 仅接受 boolean（其余一律关闭）；非字符串字段安全回落空串。
    expect(parseSettings({ knowledge_embedding: { enabled: 'true' } }).knowledge_embedding.enabled).toBe(false)
    expect(parseSettings({ knowledge_embedding: { enabled: 1 } }).knowledge_embedding.enabled).toBe(false)
    expect(
      parseSettings({ knowledge_embedding: { base_url: 42, model: null, api_key: {} } }).knowledge_embedding,
    ).toEqual(defaults)
  })

  test('mergeSettings keeps, replaces, and clears knowledge_embedding without losing sibling settings', () => {
    const configured = {
      enabled: true,
      base_url: 'http://127.0.0.1:11434/v1',
      model: 'bge-m3',
      api_key: 'secret',
    }
    const current = parseSettings({ model: 'qwen', knowledge_embedding: configured })
    // 字段省略：整对象保留，且不与 current 共享嵌套引用。
    const kept = mergeSettings(current, { theme: 'dark' })
    expect(kept.theme).toBe('dark')
    expect(kept.model).toBe('qwen')
    expect(kept.knowledge_embedding).toEqual(configured)
    current.knowledge_embedding.model = 'mutated-after-merge'
    expect(kept.knowledge_embedding.model).toBe('bge-m3')
    // 字段出现：整对象替换，不做原地逐字段合并；缺省子字段回落默认。
    const replaced = mergeSettings(kept, {
      knowledge_embedding: { enabled: false, base_url: '  http://h/v1  ', model: ' m ', api_key: '' },
    })
    expect(replaced.knowledge_embedding).toEqual({
      enabled: false,
      base_url: 'http://h/v1',
      model: 'm',
      api_key: '',
    })
    expect(replaced.model).toBe('qwen')
    expect(mergeSettings(kept, { knowledge_embedding: { enabled: false } }).knowledge_embedding).toEqual({
      enabled: false,
      base_url: '',
      model: '',
      api_key: '',
    })
    // 显式空 api_key 是合法清空；非对象输入保留原配置。
    expect(
      mergeSettings(kept, { knowledge_embedding: { ...configured, api_key: '' } }).knowledge_embedding.api_key,
    ).toBe('')
    expect(mergeSettings(kept, { knowledge_embedding: 7 }).knowledge_embedding).toEqual(configured)
  })

  test('parseSettings omits supports_vision unless an entry explicitly enables it', () => {
    const base = { id: 'a', name: 'A', base_url: 'http://127.0.0.1:11434/v1', model: 'qwen', api_key: '' }
    const plain = parseSettings({ models: [base] })
    expect('supports_vision' in plain.models[0]!).toBe(false)
    expect('supports_vision' in parseSettings({}).models[0]!).toBe(false)
    const enabled = parseSettings({ models: [{ ...base, supports_vision: true }] })
    expect(enabled.models[0]!.supports_vision).toBe(true)
    // 非布尔值与显式 false 都归一为「未勾选」（键不出现，保持既有条目结构）。
    expect('supports_vision' in parseSettings({ models: [{ ...base, supports_vision: false }] }).models[0]!).toBe(false)
    expect('supports_vision' in parseSettings({ models: [{ ...base, supports_vision: 'yes' }] }).models[0]!).toBe(false)
    expect('supports_vision' in parseSettings({ models: [{ ...base, supports_vision: 1 }] }).models[0]!).toBe(false)
  })

  test('mergeSettings keeps supports_vision across unrelated writes and drops it when unchecked', () => {
    const visionEntry = {
      id: 'v1',
      name: 'Vision',
      base_url: 'http://127.0.0.1:11434/v1',
      model: 'vlm',
      api_key: '',
      supports_vision: true,
    }
    const current = parseSettings({ models: [visionEntry], active_model_id: 'v1' })
    expect(mergeSettings(current, { theme: 'dark' }).models[0]!.supports_vision).toBe(true)
    const unchecked = mergeSettings(current, { models: [{ ...visionEntry, supports_vision: false }] })
    expect('supports_vision' in unchecked.models[0]!).toBe(false)
  })

  test('parseSettings defaults agents directory fields to empty', () => {
    const parsed = parseSettings({})
    expect(parsed.agents_host).toBe('')
    expect(parsed.agents_port).toBe('')
    expect(parsed.agents_catalog_token).toBe('')
    expect(parsed.agents_catalog_publish_token).toBe('')
  })

  test('parseSettings keeps old settings without a publish token valid and trims a configured one', () => {
    expect(parseSettings({ agents_host: '192.168.10.20', agents_port: 8080 }).agents_catalog_publish_token).toBe('')
    expect(parseSettings({ agents_catalog_publish_token: '  publish-secret  ' }).agents_catalog_publish_token).toBe(
      'publish-secret',
    )
    expect(parseSettings({ agents_catalog_publish_token: 42 }).agents_catalog_publish_token).toBe('')
  })

  test('parseSettings defaults the skill upload token to empty and trims a configured one', () => {
    expect(parseSettings({}).agents_skill_upload_token).toBe('')
    expect(parseSettings({ agents_skill_upload_token: '  skill-secret  ' }).agents_skill_upload_token).toBe('skill-secret')
    expect(parseSettings({ agents_skill_upload_token: 42 }).agents_skill_upload_token).toBe('')
  })

  test('mergeSettings saves and clears the skill upload token without touching the read token', () => {
    const current = mergeSettings(parseSettings({}), {
      agents_catalog_token: 'read-secret',
      agents_skill_upload_token: '  skill-secret  ',
    })
    expect(current.agents_catalog_token).toBe('read-secret')
    expect(current.agents_skill_upload_token).toBe('skill-secret')
    expect(mergeSettings(current, { theme: 'dark' }).agents_skill_upload_token).toBe('skill-secret')
    expect(mergeSettings(current, { agents_skill_upload_token: '   ' }).agents_skill_upload_token).toBe('')
  })

  test('mergeSettings saves and clears the publish token without touching the read token', () => {
    const current = mergeSettings(parseSettings({}), {
      agents_catalog_token: 'read-secret',
      agents_catalog_publish_token: '  publish-secret  ',
    })
    expect(current.agents_catalog_token).toBe('read-secret')
    expect(current.agents_catalog_publish_token).toBe('publish-secret')
    expect(mergeSettings(current, { theme: 'dark' }).agents_catalog_publish_token).toBe('publish-secret')
    expect(mergeSettings(current, { agents_catalog_publish_token: '   ' }).agents_catalog_publish_token).toBe('')
  })

  test('mergeSettings writes agents fields and preserves them across theme', () => {
    const current = parseSettings({})
    const next = mergeSettings(current, {
      agents_host: '192.168.10.20',
      agents_port: 8080,
      agents_catalog_token: 'secret',
    })
    expect(next.agents_host).toBe('192.168.10.20')
    expect(next.agents_port).toBe(8080)
    expect(mergeSettings(next, { theme: 'dark' }).agents_catalog_token).toBe('secret')
  })

  test('agentsDirectoryErrors rejects public host when port is set', () => {
    const current = parseSettings({})
    const next = mergeSettings(current, { agents_host: 'api.openai.com', agents_port: 443 })
    const errors = agentsDirectoryErrors(next)
    expect(errors.some((error) => error.field === 'agents_host')).toBe(true)
    expect(
      agentsDirectoryErrors(mergeSettings(current, { agents_host: '192.168.10.20', agents_port: 8080 })),
    ).toEqual([])
    expect(agentsDirectoryErrors(mergeSettings(current, { agents_host: 'example.com' }))).toEqual([])
  })

  test('parseSettings and mergeSettings handle agents port and field clearing', () => {
    expect(parseSettings({ agents_port: '8080' }).agents_port).toBe(8080)
    expect(parseSettings({ agents_port: 8080 }).agents_port).toBe(8080)
    expect(parseSettings({ agents_port: 'invalid' }).agents_port).toBe('')
    expect(parseSettings({ agents_port: -1 }).agents_port).toBe('')
    expect(parseSettings({ agents_port: 70000 }).agents_port).toBe('')

    const current = mergeSettings(parseSettings({}), {
      agents_host: '192.168.1.1',
      agents_port: 8080,
      agents_catalog_token: 'tok',
    })
    expect(mergeSettings(current, { agents_port: 'bad' }).agents_port).toBe(8080)
    expect(mergeSettings(current, { agents_port: -5 }).agents_port).toBe(8080)
    expect(mergeSettings(current, { agents_port: '' }).agents_port).toBe('')
    expect(mergeSettings(current, { agents_port: null }).agents_port).toBe('')
    const cleared = mergeSettings(current, { agents_host: '', agents_catalog_token: '' })
    expect(cleared.agents_host).toBe('')
    expect(cleared.agents_catalog_token).toBe('')
  })

  test('skill_discovery_enabled defaults to true and os_observer_disclosure_acked defaults to false', () => {
    expect(defaultSettings.skill_discovery_enabled).toBe(true)
    expect(defaultSettings.os_observer_disclosure_acked).toBe(false)
    expect(emptySettings().skill_discovery_enabled).toBe(true)
    expect(emptySettings().os_observer_disclosure_acked).toBe(false)

    const legacy = parseSettings({})
    expect(legacy.skill_discovery_enabled).toBe(true)
    expect(legacy.os_observer_disclosure_acked).toBe(false)
  })

  test('parseSettings handles skill_discovery_enabled and strict os_observer_disclosure_acked', () => {
    const mixed = parseSettings({ skill_discovery_enabled: false, os_observer_disclosure_acked: 'yes' })
    expect(mixed.skill_discovery_enabled).toBe(false)
    expect(mixed.os_observer_disclosure_acked).toBe(false)

    const acked = parseSettings({ os_observer_disclosure_acked: true })
    expect(acked.os_observer_disclosure_acked).toBe(true)
    expect(acked.skill_discovery_enabled).toBe(true)

    expect(parseSettings({ skill_discovery_enabled: true }).skill_discovery_enabled).toBe(true)
    expect(parseSettings({ os_observer_disclosure_acked: false }).os_observer_disclosure_acked).toBe(false)
    expect(parseSettings({ os_observer_disclosure_acked: 1 }).os_observer_disclosure_acked).toBe(false)
  })

  test('mergeSettings only overrides skill discovery fields for boolean inputs', () => {
    const current = parseSettings({
      skill_discovery_enabled: true,
      os_observer_disclosure_acked: false,
    })
    const updated = mergeSettings(current, {
      skill_discovery_enabled: false,
      os_observer_disclosure_acked: true,
    })
    expect(updated.skill_discovery_enabled).toBe(false)
    expect(updated.os_observer_disclosure_acked).toBe(true)

    for (const nonBoolean of ['yes', 'false', 1, 0, null, undefined, {}]) {
      const kept = mergeSettings(updated, {
        skill_discovery_enabled: nonBoolean,
        os_observer_disclosure_acked: nonBoolean,
      })
      expect(kept.skill_discovery_enabled).toBe(false)
      expect(kept.os_observer_disclosure_acked).toBe(true)
    }

    const keptByOmission = mergeSettings(updated, { theme: 'dark' })
    expect(keptByOmission.skill_discovery_enabled).toBe(false)
    expect(keptByOmission.os_observer_disclosure_acked).toBe(true)
  })
})

describe('settings disk storage in profileDir', () => {
  test('readHuaanworkSettings on missing file returns emptySettings()', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-settings-test-'))
    try {
      const settings = await readHuaanworkSettings(dir)
      expect(settings).toEqual(emptySettings())
      expect(readHuaanworkSettingsSync(dir)).toEqual(emptySettings())
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('writeHuaanworkSettings writes to huaanwork-settings.json and readHuaanworkSettings reads it back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-settings-test-'))
    try {
      const written = await writeHuaanworkSettings(dir, {
        model: 'qwen-max',
        theme: 'dark',
        allow_network: true,
      })
      expect(written.model).toBe('qwen-max')
      expect(written.theme).toBe('dark')
      expect(written.allow_network).toBe(true)

      const readBack = await readHuaanworkSettings(dir)
      expect(readBack.model).toBe('qwen-max')
      expect(readBack.theme).toBe('dark')
      expect(readBack.allow_network).toBe(true)

      const syncRead = readHuaanworkSettingsSync(dir)
      expect(syncRead.model).toBe('qwen-max')
      expect(syncRead.theme).toBe('dark')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('corrupted huaanwork-settings.json gracefully falls back to emptySettings() and allows subsequent write', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-settings-test-'))
    try {
      writeFileSync(join(dir, 'huaanwork-settings.json'), '{ "broken": ', 'utf8')
      const fallback = await readHuaanworkSettings(dir)
      expect(fallback).toEqual(emptySettings())
      expect(readHuaanworkSettingsSync(dir)).toEqual(emptySettings())

      // 允许后续正常写盘
      const updated = await writeHuaanworkSettings(dir, { theme: 'dark' })
      expect(updated.theme).toBe('dark')
      const readBack = await readHuaanworkSettings(dir)
      expect(readBack.theme).toBe('dark')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('an old settings file without a publish token stays valid and the token persists on disk', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-settings-test-'))
    try {
      writeFileSync(
        join(dir, 'huaanwork-settings.json'),
        JSON.stringify({ model: 'qwen', agents_host: '192.168.10.20', agents_port: 8080 }),
        'utf8',
      )
      const legacy = await readHuaanworkSettings(dir)
      expect(legacy.agents_catalog_publish_token).toBe('')
      expect(legacy.agents_host).toBe('192.168.10.20')

      const saved = await writeHuaanworkSettings(dir, { agents_catalog_publish_token: ' publish-secret ' })
      expect(saved.agents_catalog_publish_token).toBe('publish-secret')
      expect((await readHuaanworkSettings(dir)).agents_catalog_publish_token).toBe('publish-secret')
      const raw = JSON.parse(readFileSync(join(dir, 'huaanwork-settings.json'), 'utf8')) as Record<string, unknown>
      expect(raw.agents_catalog_publish_token).toBe('publish-secret')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('supports_vision true survives a write/read cycle and the file stays mode 0o600', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-settings-test-'))
    try {
      const written = await writeHuaanworkSettings(dir, {
        models: [
          {
            id: 'v1',
            name: 'Vision',
            base_url: 'http://127.0.0.1:11434/v1',
            model: 'vlm',
            api_key: 'k',
            supports_vision: true,
          },
        ],
        active_model_id: 'v1',
        knowledge_vision_model_id: 'v1',
      })
      expect(written.models[0]!.supports_vision).toBe(true)
      expect(written.knowledge_vision_model_id).toBe('v1')

      const settingsPath = join(dir, 'huaanwork-settings.json')
      const raw = JSON.parse(readFileSync(settingsPath, 'utf8')) as {
        models: { supports_vision?: boolean }[]
        knowledge_vision_model_id?: string
      }
      expect(raw.models[0]!.supports_vision).toBe(true)
      expect(raw.knowledge_vision_model_id).toBe('v1')
      if (process.platform !== 'win32') expect(statSync(settingsPath).mode & 0o777).toBe(0o600)

      const readBack = await readHuaanworkSettings(dir)
      expect(readBack.models[0]!.supports_vision).toBe(true)
      expect(readBack.knowledge_vision_model_id).toBe('v1')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('knowledge_embedding survives a write/read cycle and the file stays mode 0o600', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-settings-test-'))
    try {
      const written = await writeHuaanworkSettings(dir, {
        knowledge_embedding: {
          enabled: true,
          base_url: '  http://127.0.0.1:11434/v1  ',
          model: '  bge-m3  ',
          api_key: 'secret',
        },
      })
      const expected = { enabled: true, base_url: 'http://127.0.0.1:11434/v1', model: 'bge-m3', api_key: 'secret' }
      expect(written.knowledge_embedding).toEqual(expected)

      const settingsPath = join(dir, 'huaanwork-settings.json')
      const raw = JSON.parse(readFileSync(settingsPath, 'utf8')) as { knowledge_embedding?: unknown }
      expect(raw.knowledge_embedding).toEqual(expected)
      if (process.platform !== 'win32') expect(statSync(settingsPath).mode & 0o777).toBe(0o600)

      expect((await readHuaanworkSettings(dir)).knowledge_embedding).toEqual(expected)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('illegal theme on disk falls back to system', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hw-settings-test-'))
    try {
      writeFileSync(
        join(dir, 'huaanwork-settings.json'),
        JSON.stringify({ theme: 'neon', model: 'qwen' }),
        'utf8',
      )
      const readBack = await readHuaanworkSettings(dir)
      expect(readBack.theme).toBe('system')
      expect(readBack.model).toBe('qwen')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
