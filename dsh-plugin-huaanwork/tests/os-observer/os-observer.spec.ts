import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { MessageChannel } from 'node:worker_threads'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopShellSpec, DesktopRuntime } from '../../src/runtime.ts'
import { HostRpc } from '../../src/host-rpc.ts'
import {
  bindNativeRuntime,
  createHostRuntime,
  runtimeSnapshot,
  type OsObserverRuntime,
} from '../../src/host-runtime-bridge.ts'
import type { OsActivityBatch, OsActivityEvent, OsSemanticAction } from '../../src/huaanwork-host/skill-discovery/types.ts'
import { UUID_V4_RE } from '../../src/huaanwork-host/skill-discovery/types.ts'
import { resolveOsObserverWorkerPath } from '../../src/os-observer/worker-paths.ts'
import type { WorkerInboundMessage, WorkerOutboundMessage } from '../../src/os-observer/protocol.ts'
import {
  createForegroundWindowProbe,
  type ForegroundWindowProbe,
} from '../../src/os-observer/foreground-window.ts'
import { deriveOsAppId } from '../../src/os-observer/app-id.ts'
import {
  createOsSanitizer,
  DEFAULT_FLUSH_INTERVAL_MS,
  DEFAULT_MAX_BATCH_SIZE,
  MAX_WINDOW_TITLE_CODE_POINTS,
  type OsSanitizer,
} from '../../src/os-observer/sanitizer.ts'
import {
  createOsObserverSupervisor,
  type OsObserverSupervisor,
  type OsWorkerProcess,
} from '../../src/os-observer/supervisor.ts'

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const srcRoot = join(packageRoot, 'src')
const osObserverDir = join(srcRoot, 'os-observer')
const signal = new AbortController().signal

function readSource(relativePath: string): string {
  return readFileSync(join(srcRoot, relativePath), 'utf8')
}

function makeEvent(overrides: Partial<OsActivityEvent> & { pid?: number } = {}): OsActivityEvent & { pid?: number } {
  return {
    timestamp: Date.now(),
    appId: 'Code',
    windowTitle: 'Quarterly report - Visual Studio Code',
    action: 'os:click',
    ...overrides,
  }
}

function makeBatch(label = 'batch'): OsActivityBatch {
  return {
    batchId: `00000000-0000-4000-8000-${label.replace(/[^0-9a-f]/g, '0').padStart(12, '0').slice(0, 12)}`,
    sentAt: 1_700_000_000_000,
    events: [makeEvent()],
  }
}

class FakeWorker implements OsWorkerProcess {
  readonly posted: WorkerInboundMessage[] = []
  readonly kill: ReturnType<typeof vi.fn<() => boolean>>
  private readonly messageListeners = new Set<(msg: WorkerOutboundMessage) => void>()
  private readonly exitListeners = new Set<(code: number) => void>()
  private readonly autoReady: boolean

  constructor(
    private readonly onPost?: (msg: WorkerInboundMessage, self: FakeWorker) => void,
    options: { autoReady?: boolean } = {},
  ) {
    this.autoReady = options.autoReady ?? true
    // Like a real utilityProcess SIGKILL, default kill() triggers an OS exit event.
    // Tests simulating an unkillable/wedged process override kill.mockImplementation.
    this.kill = vi.fn((): boolean => {
      this.emitExit(137)
      return true
    })
  }

  on(
    event: 'message' | 'exit',
    listener: ((msg: WorkerOutboundMessage) => void) | ((code: number) => void),
  ): void {
    if (event === 'message') this.messageListeners.add(listener as (msg: WorkerOutboundMessage) => void)
    else this.exitListeners.add(listener as (code: number) => void)
  }

  off(event: 'message' | 'exit', listener: (...args: any[]) => void): void {
    if (event === 'message') this.messageListeners.delete(listener as (msg: WorkerOutboundMessage) => void)
    else this.exitListeners.delete(listener as (code: number) => void)
  }

  postMessage(msg: WorkerInboundMessage): void {
    this.posted.push(msg)
    this.onPost?.(msg, this)
    if (this.autoReady && msg.type === 'start' && this.exitListeners.size > 0) {
      this.emitMessage({ type: 'ready' })
    }
  }

  emitMessage(msg: WorkerOutboundMessage): void {
    for (const fn of [...this.messageListeners]) fn(msg)
  }

  emitExit(code: number): void {
    for (const fn of [...this.exitListeners]) fn(code)
  }

  listenerCounts(): { message: number; exit: number } {
    return { message: this.messageListeners.size, exit: this.exitListeners.size }
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.doUnmock('electron')
  vi.doUnmock('../../src/os-observer/permissions.ts')
  vi.resetModules()
})

describe('os-observer sanitizer: character blinding and semantic primitives', () => {
  it('emits typing bursts with duration and magnitude bucket only, stripping smuggled key/clipboard/pointer fields', () => {
    vi.useFakeTimers()
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({
      selfPid: 777,
      onBatch: batch => batches.push(batch),
    })

    const rawLike = [
      { ...makeEvent({ action: 'os:typing-burst:short', durationMs: 220, windowTitle: 'Editor' }), keychar: 's', keys: ['h', 'e', 'l', 'l', 'o'] },
      { ...makeEvent({ action: 'os:typing-burst:medium', durationMs: 1_400, windowTitle: 'Editor' }), clipboard: 'SECRET_CLIPBOARD_PAYLOAD', text: 'my password' },
      { ...makeEvent({ action: 'os:typing-burst:long', durationMs: 6_000, windowTitle: 'Editor' }), x: 421, y: 133, button: 1 },
    ]
    for (const raw of rawLike) {
      expect(sanitizer.push(raw as OsActivityEvent)).toBe(true)
    }
    sanitizer.flush()

    expect(batches).toHaveLength(1)
    expect(batches[0]!.events).toHaveLength(3)
    expect(batches[0]!.events.map(event => event.action)).toEqual([
      'os:typing-burst:short',
      'os:typing-burst:medium',
      'os:typing-burst:long',
    ])
    expect(batches[0]!.events.map(event => event.durationMs)).toEqual([220, 1_400, 6_000])
    for (const event of batches[0]!.events) {
      expect(Object.keys(event).sort()).toEqual(['action', 'appId', 'durationMs', 'timestamp', 'windowTitle'])
    }
    const json = JSON.stringify(batches)
    expect(json).not.toContain('SECRET_CLIPBOARD_PAYLOAD')
    expect(json).not.toContain('my password')
    expect(json).not.toContain('keychar')
    expect(json).not.toContain('clipboard')
    expect(json).not.toContain('"x"')
    expect(json).not.toContain('"y"')
    expect(json).not.toContain('"keys"')
    sanitizer.dispose()
  })

  it('passes semantic shortcuts and pointer actions, dropping mousemove and raw key/printable actions', () => {
    vi.useFakeTimers()
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 42, onBatch: batch => batches.push(batch) })

    const allowed: OsSemanticAction[] = [
      'os:copy', 'os:paste', 'os:save', 'os:find', 'os:switch-app',
      'os:click', 'os:dblclick', 'os:rclick', 'os:drag', 'os:scroll',
      'os:shortcut:mod+65',
    ]
    for (const action of allowed) {
      expect(sanitizer.push(makeEvent({ action }))).toBe(true)
    }
    expect(sanitizer.push(makeEvent({ action: 'app:code' }))).toBe(true)

    const forbiddenActions = [
      'mousemove', 'mouse:move', 'keydown', 'keyup', 'a', 'Z', 'keychar:秘密', 'os:shortcut:hello world',
      'os:shortcut:密码', 'os:shortcut:\u200b密码', 'os:shortcut:密码abc', 'os:shortcut:\x07secret',
      'os:shortcut:mod+', 'os:shortcut:',
      'app:Code', 'app:', `app:${'a'.repeat(65)}`,
    ]
    for (const action of forbiddenActions) {
      expect(sanitizer.push(makeEvent({ action: action as OsActivityEvent['action'] }))).toBe(false)
    }

    sanitizer.flush()
    const emittedActions = batches.flatMap(batch => batch.events.map(event => event.action))
    expect(emittedActions).toEqual([...allowed, 'app:code'])
    const json = JSON.stringify(batches)
    expect(json).not.toContain('mousemove')
    expect(json).not.toContain('mouse:move')
    expect(json).not.toContain('秘密')
    expect(json).not.toContain('密码')
    expect(json).not.toContain('app:Code')
    sanitizer.dispose()
  })
})

describe('os-observer sanitizer: hard blacklists, title masking and truncation', () => {
  it('drops password managers, OS credential/lock screens, self PID and HuaAnWork windows before batching', () => {
    const onBatch = vi.fn()
    const sanitizer = createOsSanitizer({ selfPid: 31337, onBatch })

    const blockedApps = [
      '1Password', '1Password.exe', '1password',
      'Bitwarden', 'bitwarden.exe',
      'KeePass', 'keepassxc', 'KeePassXC.exe',
      'Keychain Access', 'Passwords',
      'LastPass', 'Dashlane',
      'loginwindow', 'SecurityAgent', 'CredentialUIBroker', 'CredentialUIBroker.exe', 'Consent.exe', 'consent',
      'HuaAnWork', 'huaanwork', 'HuaAnWork Helper',
    ]
    for (const appId of blockedApps) {
      expect(sanitizer.push(makeEvent({ appId, windowTitle: 'ordinary title' })), appId).toBe(false)
    }
    expect(sanitizer.push(makeEvent({ appId: 'Code', pid: 31337 }))).toBe(false)
    expect(sanitizer.push(makeEvent({ appId: '', windowTitle: 'x' }))).toBe(false)
    expect(sanitizer.push(makeEvent({ appId: '   ', windowTitle: 'x' }))).toBe(false)

    sanitizer.flush()
    expect(onBatch).not.toHaveBeenCalled()

    expect(sanitizer.push(makeEvent({ appId: 'Code', pid: 12345 }))).toBe(true)
    sanitizer.flush()
    expect(onBatch).toHaveBeenCalledTimes(1)
    expect(onBatch.mock.calls[0]![0]!.events).toHaveLength(1)
    sanitizer.dispose()
  })

  it('drops incognito, private browsing, credential and payment window titles case-insensitively', () => {
    const onBatch = vi.fn()
    const sanitizer = createOsSanitizer({ selfPid: 1, onBatch })

    const titles = [
      'New InPrivate Window - Microsoft Edge',
      'Google Chrome (Incognito)',
      'INCOGNITO mode',
      'Private Browsing - Mozilla Firefox',
      'private   browsing',
      '新建无痕窗口',
      '隐私模式浏览',
      'Reset your Password - Accounts',
      'Vault - Bitwarden Web Vault',
      'iCloud Keychain settings',
      'Payment details',
      'Checkout - Shop',
      '信用卡账单确认',
      '银行卡绑定',
      '支付密码输入',
    ]
    for (const windowTitle of titles) {
      expect(sanitizer.push(makeEvent({ appId: 'Browser', windowTitle })), windowTitle).toBe(false)
    }
    sanitizer.flush()
    expect(onBatch).not.toHaveBeenCalled()
    sanitizer.dispose()
  })

  it('masks non-blacklisted titles with maskSecrets, normalizes whitespace and caps at 128 code points', () => {
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 1, onBatch: batch => batches.push(batch) })

    const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4ifQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'
    const skKey = 'sk-ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'
    const secretTitle = `Release ${skKey} and ${jwt} and api_key=liveSecretValue999`
    const cnTitle = '评审纪要 密钥=cnSecretToken7788 结论'
    const urlTitle = 'Portal https://alice:s3cr3tPassw0rd@example.com/docs?token=tokSecretABCDEF'
    const longEmoji = '😀'.repeat(200)
    const whitespace = 'hello   \n\t world'

    expect(sanitizer.push(makeEvent({ appId: 'My Editor.exe', windowTitle: secretTitle }))).toBe(true)
    expect(sanitizer.push(makeEvent({ appId: 'Notes', windowTitle: cnTitle }))).toBe(true)
    expect(sanitizer.push(makeEvent({ appId: 'Browser', windowTitle: urlTitle }))).toBe(true)
    expect(sanitizer.push(makeEvent({ appId: 'Emoji', windowTitle: longEmoji }))).toBe(true)
    expect(sanitizer.push(makeEvent({ appId: 'Space', windowTitle: whitespace }))).toBe(true)
    sanitizer.flush()

    const [e1, e2, e3, e4, e5] = batches[0]!.events
    expect(e3!.windowTitle).toContain('****')
    expect(e1!.appId).toBe('my-editor')
    const json = JSON.stringify(batches)
    expect(json).not.toContain(skKey)
    expect(json).not.toContain(jwt)
    expect(json).not.toContain('liveSecretValue999')
    expect(json).not.toContain('cnSecretToken7788')
    expect(json).not.toContain('s3cr3tPassw0rd')
    expect(json).not.toContain('tokSecretABCDEF')
    expect(e2!.windowTitle).toContain('****')
    expect(e1!.windowTitle).toContain('****')

    expect([...e4!.windowTitle]).toHaveLength(MAX_WINDOW_TITLE_CODE_POINTS)
    expect(e4!.windowTitle.length).toBe(MAX_WINDOW_TITLE_CODE_POINTS * 2)
    expect(e5!.windowTitle).toBe('hello world')
    for (const event of batches[0]!.events) {
      expect([...event.windowTitle].length).toBeLessThanOrEqual(128)
    }
    sanitizer.dispose()
  })
})

describe('os-observer sanitizer: localized non-ASCII app identifiers', () => {
  it('derives stable distinct ASCII app IDs for localized names and never collapses them to app/app:-', () => {
    // 固定期望值钉住派生算法：同一应用稳定，不同本地化应用互相区分。
    expect(deriveOsAppId('文本编辑')).toBe('app-65d1c37c27e5')
    expect(deriveOsAppId('备忘录')).toBe('app-890e0d58781d')
    expect(deriveOsAppId('文本编辑')).toBe(deriveOsAppId('文本编辑'))
    expect(deriveOsAppId('文本编辑')).not.toBe(deriveOsAppId('备忘录'))
    // 既有纯 ASCII 行为保持不变；空/纯空白由 sanitizer 拒绝。
    expect(deriveOsAppId('My Editor.exe')).toBe('my-editor')
    expect(deriveOsAppId('CotEditor')).toBe('coteditor')
    expect(deriveOsAppId('Google Chrome for Testing')).toBe('google-chrome-for-testing')
    expect(deriveOsAppId('   ')).toBe('')
    // 纯 ASCII 但 slug 为空（仅标点）也走稳定 hash 回退，绝不再落到通用 'app'。
    expect(deriveOsAppId('!!!')).toBe('app-e84c538e7fe2')

    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 1, onBatch: batch => batches.push(batch) })
    for (const name of ['文本编辑', '备忘录', '文本编辑']) {
      expect(
        sanitizer.push(makeEvent({
          appId: name,
          action: `app:${deriveOsAppId(name)}`,
          windowTitle: '季度报告.txt',
        })),
      ).toBe(true)
    }
    // 黑名单与敏感标题语义保持不变：本地化应用名同样受标题黑名单约束，包含 huaanwork 的名称仍被拒绝。
    expect(sanitizer.push(makeEvent({
      appId: '文本编辑',
      action: `app:${deriveOsAppId('文本编辑')}`,
      windowTitle: '新建无痕窗口 - 浏览器',
    }))).toBe(false)
    expect(sanitizer.push(makeEvent({
      appId: 'HuaAnWork 中文版',
      action: `app:${deriveOsAppId('HuaAnWork 中文版')}`,
      windowTitle: 'ordinary title',
    }))).toBe(false)
    sanitizer.flush()

    const events = batches.flatMap(batch => batch.events)
    expect(events).toHaveLength(3)
    expect(events.map(event => event.appId)).toEqual([
      'app-65d1c37c27e5',
      'app-890e0d58781d',
      'app-65d1c37c27e5',
    ])
    expect(events.map(event => event.action)).toEqual([
      'app:app-65d1c37c27e5',
      'app:app-890e0d58781d',
      'app:app-65d1c37c27e5',
    ])
    for (const event of events) {
      expect(event.appId).not.toBe('app')
      expect(event.action).not.toBe('app:-')
      expect(event.action.startsWith('app:')).toBe(true)
    }
    const json = JSON.stringify(batches)
    expect(json).not.toContain('"app"')
    expect(json).not.toContain('app:-')
    expect(json).not.toContain('无痕')
    sanitizer.dispose()
  })
})

describe('os-observer sanitizer: 500 ms / 64 event batching', () => {
  it('keeps every batch at ≤ 64 events and spaces consecutive sends by ≥ 500 ms', () => {
    vi.useFakeTimers()
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 9, onBatch: batch => batches.push(batch) })

    expect(DEFAULT_FLUSH_INTERVAL_MS).toBe(500)
    expect(DEFAULT_MAX_BATCH_SIZE).toBe(64)
    expect(MAX_WINDOW_TITLE_CODE_POINTS).toBe(128)

    for (let i = 0; i < 100; i += 1) {
      sanitizer.push(makeEvent({ timestamp: Date.now(), windowTitle: `Report page ${i}` }))
    }
    // First full batch of 64 is emitted immediately on the initial burst.
    expect(batches).toHaveLength(1)
    expect(batches[0]!.events).toHaveLength(64)

    vi.advanceTimersByTime(200)
    for (let i = 100; i < 150; i += 1) {
      sanitizer.push(makeEvent({ timestamp: Date.now(), windowTitle: `Report page ${i}` }))
    }
    // Buffer now holds 86 (>64), but the 500 ms minimum send interval has not elapsed.
    expect(batches).toHaveLength(1)

    vi.advanceTimersByTime(299)
    expect(batches).toHaveLength(1)

    vi.advanceTimersByTime(1)
    expect(batches).toHaveLength(2)
    expect(batches[1]!.events).toHaveLength(64)

    vi.advanceTimersByTime(499)
    expect(batches).toHaveLength(2)

    vi.advanceTimersByTime(1)
    expect(batches).toHaveLength(3)
    expect(batches[2]!.events).toHaveLength(22)

    const sizes = batches.map(batch => batch.events.length)
    expect(sizes).toEqual([64, 64, 22])
    expect(sizes.reduce((sum, n) => sum + n, 0)).toBe(150)
    for (let i = 1; i < batches.length; i += 1) {
      expect(batches[i]!.sentAt - batches[i - 1]!.sentAt).toBeGreaterThanOrEqual(500)
    }
    const ids = new Set(batches.map(batch => batch.batchId))
    expect(ids.size).toBe(batches.length)
    for (const batch of batches) expect(batch.batchId).toMatch(UUID_V4_RE)
    sanitizer.dispose()
  })

  it('keeps first partial batch deterministic with an epoch-zero injected clock and flushes immediately on demand', () => {
    vi.useFakeTimers()
    let clock = 0
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({
      selfPid: 9,
      now: () => clock,
      onBatch: batch => batches.push(batch),
    })

    sanitizer.push(makeEvent())
    sanitizer.push(makeEvent())
    vi.advanceTimersByTime(499)
    clock = 499
    expect(batches).toHaveLength(0)
    clock = 500
    vi.advanceTimersByTime(1)
    expect(batches).toHaveLength(1)
    expect(batches[0]!.events).toHaveLength(2)

    sanitizer.push(makeEvent())
    sanitizer.flush()
    expect(batches).toHaveLength(2)
    expect(batches[1]!.events).toHaveLength(1)

    // dispose() clears timers and buffer; later ticks and pushes produce nothing.
    sanitizer.push(makeEvent())
    sanitizer.dispose()
    expect(sanitizer.push(makeEvent())).toBe(false)
    sanitizer.flush()
    clock = 10_000
    vi.advanceTimersByTime(10_000)
    expect(batches).toHaveLength(2)
  })
})

describe('os-observer sanitizer: localized/versioned sensitive blacklist and long-slug consistency (A5/A6)', () => {
  function acceptOf(appName: string, action: OsSemanticAction = 'os:click', title = 'doc.txt'): boolean {
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 99, onBatch: b => batches.push(b) })
    const accepted = sanitizer.push({ timestamp: 1, appId: appName, windowTitle: title, action })
    sanitizer.dispose()
    return accepted
  }

  it('A5 positive: localized system apps, lock/logon screens and versioned password managers are all dropped', () => {
    const leaked = [
      '密码', '密碼', '钥匙串访问', '鑰匙圈存取', '凭据管理器', '認證管理員',
      '1Password 7', '1Password 8', 'Bitwarden Desktop', 'Enpass', 'LockApp', 'LogonUI',
      'KeePass 2', 'Keeper', 'NordPass', 'Roboform',
    ]
    for (const name of leaked) {
      expect(acceptOf(name), name).toBe(false)
    }
  })

  it('A5 negative: already-covered sensitive names still drop and benign apps still pass (no over-blocking)', () => {
    for (const name of ['CredentialUIBroker', 'consent.exe', 'Keychain Access', 'Passwords', '1password', 'HuaAnWork']) {
      expect(acceptOf(name), name).toBe(false)
    }
    for (const name of ['文本编辑', 'Google Chrome for Testing', 'CotEditor']) {
      expect(acceptOf(name), name).toBe(true)
    }
    // 繁体/变体隐私标题同样丢弃（保持无 $ 锚，任意位置匹配）。
    expect(acceptOf('Google Chrome for Testing', 'os:click', '文件 — 隱私瀏覽')).toBe(false)
    expect(acceptOf('Google Chrome for Testing', 'os:click', '無痕視窗')).toBe(false)
  })

  it('I-N2: drops password manager display-name/process variants with neutral titles without over-blocking benign apps', () => {
    const variants = [
      'Keeper Password Manager',
      'KeeperPasswordManager',
      'KeeperPasswordManager.exe',
      'KeeperFill',
      'LastPass Helper',
      'LastPass 4',
      'KeePassXC Password Safe',
      'Enpass Password Manager',
      'EnpassHelper',
      'Dashlane Helper',
      'NordPass Desktop',
      'RoboFormTaskBarIcon.exe',
      '1Password Browser Helper',
    ]
    for (const name of variants) {
      expect(acceptOf(name, 'os:click', 'Work Item'), name).toBe(false)
    }

    const benign = ['Enpassant', 'KeeperRL', 'Timekeeper', 'Zookeeper', 'Bookkeeper', 'Gatekeeper']
    for (const name of benign) {
      expect(acceptOf(name, 'os:click', 'Work Item'), name).toBe(true)
    }
  })

  it('A6: an over-64-char pure-ASCII app name yields an accepted app: action consistent with os: actions', () => {
    const longName = 'a'.repeat(65)
    const id = deriveOsAppId(longName)
    // 超长 slug 改走稳定哈希，落在 sanitizer 白名单长度内。
    expect(id.startsWith('app-')).toBe(true)
    expect(id.length).toBeLessThanOrEqual(64)
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 99, onBatch: b => batches.push(b) })
    expect(sanitizer.push({ timestamp: 1, appId: longName, windowTitle: 'doc.txt', action: `app:${id}` })).toBe(true)
    expect(sanitizer.push({ timestamp: 2, appId: longName, windowTitle: 'doc.txt', action: 'os:click' })).toBe(true)
    sanitizer.flush()
    const events = batches.flatMap(b => b.events)
    expect(events).toHaveLength(2)
    expect(events[0]!.appId).toBe(id)
    expect(events[1]!.appId).toBe(id)
    sanitizer.dispose()

    // 边界：恰好 64 字符仍走 slug（不被误改走哈希）。
    const boundary = 'b'.repeat(64)
    expect(deriveOsAppId(boundary)).toBe(boundary)
    expect(acceptOf(boundary, `app:${boundary}` as OsSemanticAction)).toBe(true)
  })
})

describe('os-observer worker-paths and protocol', () => {
  it('resolves <pkgRoot>/lib/os-observer/os-observer-worker.js regardless of caller module depth', () => {
    const expected = join(packageRoot, 'lib', 'os-observer', 'os-observer-worker.js')
    expect(existsSync(join(packageRoot, 'package.json'))).toBe(true)

    const callerPaths = [
      join(packageRoot, 'src', 'os-observer', 'supervisor.ts'),
      join(packageRoot, 'src', 'os-observer', 'deep', 'nested', 'caller.ts'),
      join(packageRoot, 'lib', 'electron-runtime.js'),
      join(packageRoot, 'lib', 'chunks', 'foo.js'),
      join(packageRoot, 'lib', 'chunks', 'deep', 'bar.js'),
      join(packageRoot, 'os-observer-worker.js'),
    ]
    const direct = resolveOsObserverWorkerPath()
    expect(typeof direct).toBe('string')
    expect(direct).toBe(expected)
    for (const caller of callerPaths) {
      const resolved = resolveOsObserverWorkerPath(pathToFileURL(caller).href)
      expect(typeof resolved).toBe('string')
      expect(resolved).toBe(expected)
    }
  })

  it('defines frozen WorkerInboundMessage / WorkerOutboundMessage contracts carried over a parentPort-like channel', () => {
    type Listener = (ev: { data: unknown }) => void
    const inboundListeners = new Set<Listener>()
    const outboundListeners = new Set<Listener>()
    const workerSidePort = {
      postMessage(msg: WorkerOutboundMessage): void {
        for (const fn of outboundListeners) fn({ data: msg })
      },
      on(_event: 'message', listener: Listener): void {
        inboundListeners.add(listener)
      },
    }
    const mainSidePort = {
      postMessage(msg: WorkerInboundMessage): void {
        for (const fn of inboundListeners) fn({ data: msg })
      },
      on(_event: 'message', listener: Listener): void {
        outboundListeners.add(listener)
      },
    }

    const receivedInbound: WorkerInboundMessage[] = []
    const receivedOutbound: WorkerOutboundMessage[] = []
    workerSidePort.on('message', ev => {
      const msg = ev.data as WorkerInboundMessage
      const kind: string = (() => {
        switch (msg.type) {
          case 'start': return `start:${msg.selfPid}`
          case 'stop': return 'stop'
        }
      })()
      if (kind) receivedInbound.push(msg)
    })
    mainSidePort.on('message', ev => {
      const msg = ev.data as WorkerOutboundMessage
      const summary: string = (() => {
        switch (msg.type) {
          case 'ready': return 'ready'
          case 'batch': return `batch:${msg.batch.events.length}`
          case 'error': return `error:${msg.message}`
          case 'probe-health': return `probe-health:${String(msg.available)}`
        }
      })()
      expect(summary.length).toBeGreaterThan(0)
      receivedOutbound.push(msg)
    })

    const start: WorkerInboundMessage = { type: 'start', selfPid: 5150 }
    const stop: WorkerInboundMessage = { type: 'stop' }
    mainSidePort.postMessage(start)
    mainSidePort.postMessage(stop)
    expect(receivedInbound).toEqual([start, stop])

    const sanitizer: OsSanitizer = createOsSanitizer({ selfPid: 1, onBatch: () => undefined })
    const sampleBatch = makeBatch('123456789abc')
    sanitizer.dispose()

    const ready: WorkerOutboundMessage = { type: 'ready' }
    const batch: WorkerOutboundMessage = { type: 'batch', batch: sampleBatch }
    const error: WorkerOutboundMessage = { type: 'error', message: 'hook unavailable' }
    const probeHealth: WorkerOutboundMessage = { type: 'probe-health', available: false }
    workerSidePort.postMessage(ready)
    workerSidePort.postMessage(batch)
    workerSidePort.postMessage(error)
    workerSidePort.postMessage(probeHealth)
    expect(receivedOutbound).toEqual([ready, batch, error, probeHealth])
    expect(receivedOutbound[1]).toMatchObject({ type: 'batch', batch: { events: [expect.objectContaining({ action: 'os:click' })] } })
    workerSidePort.on('message', () => undefined)
    expect(mainSidePort.on).toBeTypeOf('function')
  })
})

describe('os-observer foreground-window FFI probes with injected platform stubs', () => {
  type StubLibrary = { func(definition: string): (...args: any[]) => any }

  function libraryFrom(handlers: Record<string, (...args: any[]) => any>): StubLibrary {
    return {
      func(definition: string) {
        const matches = [...definition.matchAll(/([A-Za-z_]\w*)\s*\(/g)]
        const name = matches.at(-1)?.[1]
        if (!name || !handlers[name]) throw new Error(`Unexpected FFI symbol requested: ${definition}`)
        return handlers[name]
      },
    }
  }

  function writeUtf16(buf: Buffer, text: string): number {
    buf.write(text, 0, 'utf16le')
    return text.length
  }

  it('Win32 uses OpenProcess(0x0400), returns uipi-skipped on OpenProcess failure / unreadable title / image failure and closes handles', () => {
    const hProc = 12345n
    const openProcess = vi.fn((): unknown => null)
    const getWindowTextW = vi.fn()
    const closeHandle = vi.fn(() => 1)
    const queryFullProcessImageNameW = vi.fn()
    const user32 = libraryFrom({
      GetForegroundWindow: () => 777n,
      GetWindowThreadProcessId: (_hwnd: unknown, out: number[]) => { out[0] = 4321; return 99 },
      GetWindowTextW: getWindowTextW,
    })
    const kernel32 = libraryFrom({
      OpenProcess: openProcess,
      QueryFullProcessImageNameW: queryFullProcessImageNameW,
      CloseHandle: closeHandle,
    })
    const loadLibrary = vi.fn((name: string) => {
      if (name === 'user32.dll') return user32
      if (name === 'kernel32.dll') return kernel32
      throw new Error(`unexpected library ${name}`)
    })
    const probe = createForegroundWindowProbe({ platform: 'win32', loadLibrary })
    expect(probe.query()).toEqual({ kind: 'uipi-skipped' })
    expect(openProcess).toHaveBeenCalledWith(0x0400, 0, 4321)
    expect(getWindowTextW).not.toHaveBeenCalled()
    expect(closeHandle).not.toHaveBeenCalled()

    // UIPI: OpenProcess denied via 0n too.
    openProcess.mockReturnValueOnce(0n)
    expect(probe.query()).toEqual({ kind: 'uipi-skipped' })

    // OpenProcess succeeds but title unreadable (0 or negative) => uipi-skipped, handle still closed.
    openProcess.mockReturnValue(hProc)
    getWindowTextW.mockReturnValueOnce(0).mockReturnValueOnce(-1)
    expect(probe.query()).toEqual({ kind: 'uipi-skipped' })
    expect(probe.query()).toEqual({ kind: 'uipi-skipped' })
    expect(closeHandle).toHaveBeenCalledTimes(2)
    expect(closeHandle).toHaveBeenNthCalledWith(1, hProc)
    expect(queryFullProcessImageNameW).not.toHaveBeenCalled()

    // Image path query failure => uipi-skipped without leaking elevated process name.
    getWindowTextW.mockImplementation((_hwnd: unknown, buf: Buffer) => writeUtf16(buf, 'Secret Admin Title'))
    queryFullProcessImageNameW.mockReturnValueOnce(0)
    const imgFail = probe.query()
    expect(imgFail).toEqual({ kind: 'uipi-skipped' })
    expect(JSON.stringify(imgFail)).not.toContain('Admin')
    expect(closeHandle).toHaveBeenCalledTimes(3)

    // Success: UTF-16LE title + process name decoding, basename strips .exe, handle closed in finally.
    queryFullProcessImageNameW.mockImplementationOnce((_proc: unknown, _flags: number, buf: Buffer, sizeOut: number[]) => {
      sizeOut[0] = writeUtf16(buf, 'C:\\Program Files\\Contoso\\FooBar.exe')
      return 1
    })
    expect(probe.query()).toEqual({ kind: 'ok', pid: 4321, appName: 'FooBar', title: 'Secret Admin Title' })
    expect(closeHandle).toHaveBeenCalledTimes(4)

    // Forward slashes and non-ASCII path segments also decode cleanly.
    queryFullProcessImageNameW.mockImplementationOnce((_proc: unknown, _flags: number, buf: Buffer, sizeOut: number[]) => {
      sizeOut[0] = writeUtf16(buf, 'D:/工具/记事本.exe')
      return 1
    })
    getWindowTextW.mockImplementationOnce((_hwnd: unknown, buf: Buffer) => writeUtf16(buf, '季度总结 - 记事本'))
    expect(probe.query()).toEqual({ kind: 'ok', pid: 4321, appName: '记事本', title: '季度总结 - 记事本' })
    expect(closeHandle).toHaveBeenCalledTimes(5)
    probe.dispose()
  })

  it('Win32 returns unavailable (zero throw, handles closed) on missing window, invalid pid, FFI throw or library load failure', () => {
    const closeHandle = vi.fn(() => 1)
    const getForegroundWindow = vi.fn<() => bigint | null>(() => 888n)
    const getWindowThreadProcessId = vi.fn((_hwnd: unknown, out: number[]) => { out[0] = 11; return 5 })
    const getWindowTextW = vi.fn((_hwnd: unknown, buf: Buffer) => writeUtf16(buf, 'title'))
    const user32 = libraryFrom({
      GetForegroundWindow: () => getForegroundWindow(),
      GetWindowThreadProcessId: (hwnd: unknown, out: number[]) => getWindowThreadProcessId(hwnd, out),
      GetWindowTextW: (hwnd: unknown, buf: Buffer) => getWindowTextW(hwnd, buf),
    })
    const kernel32 = libraryFrom({
      OpenProcess: () => 555n,
      QueryFullProcessImageNameW: (_p: unknown, _f: number, buf: Buffer, sizeOut: number[]) => {
        sizeOut[0] = writeUtf16(buf, 'C:\\Apps\\Editor.exe')
        return 1
      },
      CloseHandle: closeHandle,
    })
    const loadLibrary = (name: string): StubLibrary => name === 'user32.dll' ? user32 : kernel32
    const probe = createForegroundWindowProbe({ platform: 'win32', loadLibrary })

    getForegroundWindow.mockReturnValueOnce(null)
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    getWindowThreadProcessId.mockImplementationOnce((_hwnd: unknown, out: number[]) => { out[0] = 0; return 5 })
    expect(probe.query()).toEqual({ kind: 'unavailable' })

    getWindowTextW.mockImplementationOnce(() => { throw new Error('simulated native fault') })
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    expect(closeHandle).toHaveBeenCalledTimes(1)
    probe.dispose()

    const throwingLoad = createForegroundWindowProbe({
      platform: 'win32',
      loadLibrary: () => { throw new Error('user32 unavailable') },
    })
    expect(throwingLoad.query()).toEqual({ kind: 'unavailable' })
    expect(throwingLoad.dispose()).toBeUndefined()

    const linuxLoad = vi.fn()
    const linuxProbe = createForegroundWindowProbe({ platform: 'linux', loadLibrary: linuxLoad })
    expect(linuxProbe.query()).toEqual({ kind: 'unavailable' })
    linuxProbe.dispose()
    expect(linuxLoad).not.toHaveBeenCalled()

    const custom: ForegroundWindowProbe = { query: () => ({ kind: 'ok', pid: 7, appName: 'Custom', title: 'T' }), dispose: vi.fn() }
    expect(createForegroundWindowProbe({ platform: 'win32', customProbe: custom })).toBe(custom)
  })

  it('M-N1/M-N2: Win32 reads up to 4096 UTF-16 chars, fail-closes on truncation/whitespace title and empty appName', () => {
    const hProc = 24680n
    const closeHandle = vi.fn(() => 1)
    let titleMaxSeen = 0
    let simulatedTitle = `${'a'.repeat(600)} - Microsoft Edge (InPrivate)`
    let simulatedPath = 'C:\\Program Files\\Microsoft\\Edge\\msedge.exe'
    let forceTitleLen: number | undefined

    const user32 = libraryFrom({
      GetForegroundWindow: () => 999n,
      GetWindowThreadProcessId: (_hwnd: unknown, out: number[]) => { out[0] = 3210; return 12 },
      GetWindowTextW: (_hwnd: unknown, buf: Buffer, nMaxCount: number) => {
        titleMaxSeen = nMaxCount
        const maxWrite = Math.max(0, nMaxCount - 1)
        const text = forceTitleLen !== undefined ? 'x'.repeat(Math.min(forceTitleLen, maxWrite)) : simulatedTitle.slice(0, maxWrite)
        return writeUtf16(buf, text)
      },
    })
    const kernel32 = libraryFrom({
      OpenProcess: () => hProc,
      QueryFullProcessImageNameW: (_proc: unknown, _flags: number, buf: Buffer, sizeOut: number[]) => {
        sizeOut[0] = simulatedPath.length === 0 ? 0 : writeUtf16(buf, simulatedPath)
        return 1
      },
      CloseHandle: closeHandle,
    })
    const loadLibrary = (name: string): StubLibrary => name === 'user32.dll' ? user32 : kernel32
    const probe = createForegroundWindowProbe({ platform: 'win32', loadLibrary })

    // M-N1 正向：>511 码元且末尾含 InPrivate 的长标题完整保留并被 sanitizer 丢弃。
    const longInPrivate = probe.query()
    expect(titleMaxSeen).toBe(4096)
    expect(longInPrivate).toEqual({
      kind: 'ok',
      pid: 3210,
      appName: 'msedge',
      title: simulatedTitle,
    })
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 99, onBatch: b => batches.push(b) })
    if (longInPrivate.kind === 'ok') {
      expect(sanitizer.push({
        timestamp: 1,
        appId: longInPrivate.appName,
        windowTitle: longInPrivate.title,
        action: 'os:click',
      })).toBe(false)
    }
    sanitizer.dispose()

    // M-N1 负向：达到截断边界（4095）或纯空白标题均 fail-closed，句柄仍关闭。
    forceTitleLen = 4095
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    forceTitleLen = undefined
    simulatedTitle = '   '
    expect(probe.query()).toEqual({ kind: 'unavailable' })

    // M-N2 负向：进程路径为空/无 basename/仅 .exe/纯空白 .exe 一律 fail-closed，绝不回落 'unknown'。
    simulatedTitle = 'Doc'
    for (const emptyPath of ['', 'C:\\Apps\\', '.exe', '   .exe']) {
      simulatedPath = emptyPath
      expect(probe.query(), JSON.stringify(emptyPath)).toEqual({ kind: 'unavailable' })
    }
    expect(closeHandle).toHaveBeenCalledTimes(7)
    probe.dispose()
  })

  function createDarwinFixture() {
    const persistent: Record<string, object> = {}
    const strings = new Map<object, string>()
    const typeIds = new Map<object, number>()
    const released: unknown[] = []
    let nextId = 0
    const newHandle = (kind: string, text?: string): object => {
      const handle = { id: ++nextId, kind }
      if (text !== undefined) strings.set(handle, text)
      return handle
    }

    const state = {
      focusedApp: { ok: true, ref: newHandle('app') } as { ok: boolean; ref?: unknown; throwError?: boolean },
      pid: { value: 902, status: 0, throwError: false },
      appTitle: { status: 0, ref: newHandle('appTitle'), text: 'Preview App', isString: true } as { status: number; ref?: unknown; text: string; isString: boolean },
      focusedWindow: { status: 0, ref: newHandle('win'), throwError: false } as { status: number; ref?: unknown; throwError: boolean },
      windowTitle: { status: 0, ref: newHandle('title'), text: 'Document 1', isString: true, throwError: false } as { status: number; ref?: unknown; text: string; isString: boolean; throwError: boolean },
      releaseThrowsFor: undefined as object | undefined,
    }
    strings.set(state.appTitle.ref as object, state.appTitle.text)
    typeIds.set(state.appTitle.ref as object, 77)
    typeIds.set(state.windowTitle.ref as object, 77)
    strings.set(state.windowTitle.ref as object, state.windowTitle.text)

    const attrNames: string[] = []
    const encodings: number[] = []
    const messagingTimeoutCalls: Array<{ element: unknown; timeout: number }> = []
    let systemWideHandle: object | undefined

    const cf = libraryFrom({
      CFStringCreateWithCString: (_alloc: unknown, cstr: string, enc: number) => {
        encodings.push(enc)
        const handle = newHandle('cfstr', cstr)
        strings.set(handle, cstr)
        typeIds.set(handle, 77)
        persistent[cstr] = handle
        attrNames.push(cstr)
        return handle
      },
      CFStringGetCString: (ref: unknown, out: Buffer, len: number, enc: number) => {
        encodings.push(enc)
        const value = strings.get(ref as object)
        if (value === undefined) return false
        const bytes = Buffer.from(value, 'utf8')
        if (bytes.length + 1 > len) return false
        bytes.copy(out)
        out[bytes.length] = 0
        return true
      },
      CFGetTypeID: (ref: unknown) => typeIds.get(ref as object) ?? 999_999,
      CFStringGetTypeID: () => 77,
      CFRelease: (ref: unknown) => {
        if (ref && (ref as object) === state.releaseThrowsFor) throw new Error('CFRelease fault')
        if (ref) released.push(ref)
      },
    })

    const ax = libraryFrom({
      AXUIElementCreateSystemWide: () => {
        systemWideHandle = newHandle('systemWide')
        return systemWideHandle
      },
      AXUIElementCopyAttributeValue: (target: unknown, attr: unknown, out: unknown[]) => {
        if (target === systemWideHandle) {
          if (state.focusedApp.throwError) throw new Error('AX fault focused app')
          if (!state.focusedApp.ok || !state.focusedApp.ref) {
            out[0] = null
            return -25204
          }
          out[0] = state.focusedApp.ref
          return 0
        }
        const attrName = strings.get(attr as object)
        if (attrName === 'AXTitle' && target === state.focusedApp.ref) {
          if (state.appTitle.status !== 0 || !state.appTitle.ref) {
            out[0] = null
            return state.appTitle.status || -25204
          }
          strings.set(state.appTitle.ref as object, state.appTitle.text)
          typeIds.set(state.appTitle.ref as object, state.appTitle.isString ? 77 : 999_999)
          out[0] = state.appTitle.ref
          return 0
        }
        if (attrName === 'AXFocusedWindow') {
          if (state.focusedWindow.throwError) throw new Error('AX fault window')
          if (state.focusedWindow.status !== 0 || !state.focusedWindow.ref) {
            out[0] = null
            return state.focusedWindow.status || -25205
          }
          out[0] = state.focusedWindow.ref
          return 0
        }
        if (attrName === 'AXTitle') {
          if (state.windowTitle.throwError) throw new Error('AX fault title')
          if (state.windowTitle.status !== 0 || !state.windowTitle.ref) {
            out[0] = null
            return state.windowTitle.status || -25205
          }
          strings.set(state.windowTitle.ref as object, state.windowTitle.text)
          typeIds.set(state.windowTitle.ref as object, state.windowTitle.isString ? 77 : 999_999)
          out[0] = state.windowTitle.ref
          return 0
        }
        out[0] = null
        return -25205
      },
      AXUIElementGetPid: (ref: unknown, out: number[]) => {
        if (ref !== state.focusedApp.ref || state.pid.throwError) return -25201
        out[0] = state.pid.value
        return state.pid.status
      },
      AXUIElementSetMessagingTimeout: (element: unknown, timeout: number) => {
        messagingTimeoutCalls.push({ element, timeout })
        return 0
      },
    })

    const loadLibrary = (path: string): StubLibrary => {
      if (path.includes('ApplicationServices')) return ax
      if (path.includes('CoreFoundation')) return cf
      throw new Error(`unexpected framework ${path}`)
    }
    return { loadLibrary, state, released, persistent, attrNames, encodings, messagingTimeoutCalls, getSystemWide: () => systemWideHandle }
  }

  it('macOS decodes UTF-8 CFString titles and releases every temporary AX/CF handle in finally without touching persistent handles', () => {
    const fixture = createDarwinFixture()
    const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })
    expect(fixture.attrNames).toEqual(['AXFocusedApplication', 'AXFocusedWindow', 'AXTitle'])
    expect(fixture.encodings.every(enc => enc === 0x08000100)).toBe(true)

    expect(probe.query()).toEqual({ kind: 'ok', pid: 902, appName: 'Preview App', title: 'Document 1' })
    const persistentSet = new Set<unknown>([...Object.values(fixture.persistent), fixture.getSystemWide()])
    const firstBatchReleased = fixture.released.splice(0)
    expect(firstBatchReleased).toHaveLength(4)
    expect(new Set(firstBatchReleased).size).toBe(4)
    expect(firstBatchReleased).toContain(fixture.state.focusedApp.ref)
    expect(firstBatchReleased).toContain(fixture.state.focusedWindow.ref)
    expect(firstBatchReleased).toContain(fixture.state.windowTitle.ref)
    for (const ref of firstBatchReleased) expect(persistentSet.has(ref)).toBe(false)

    // 隐私不变量收紧（A4）：主路径空标题不再放行 ok/title:''，而是 fail-closed unavailable，
    // 与 CG 回退口径一致（文件头自述全局 fail-closed）。窗口句柄仍在 finally 释放。
    fixture.state.windowTitle.status = -25205
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    expect(fixture.released).toHaveLength(3)
    fixture.released.splice(0)

    // 标题 ref 存在但非 CFString / CFStringGetCString 失败 => 空标题 fail-closed，句柄仍释放。
    fixture.state.windowTitle.status = 0
    fixture.state.windowTitle.isString = false
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    expect(fixture.released).toContain(fixture.state.windowTitle.ref)
    expect(fixture.released).toHaveLength(4)
    fixture.released.splice(0)
    fixture.state.windowTitle.isString = true

    // 应用名非 CFString（CFGetTypeID 失配）=> 无法套用敏感应用黑名单，fail-closed（不再回落 'unknown'）；
    // appTitleRef 仍释放，且因提前返回不再读取窗口标题。
    fixture.state.appTitle.isString = false
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    expect(fixture.released).toContain(fixture.state.appTitle.ref)
    fixture.state.appTitle.isString = true
    probe.dispose()
  })

  it('macOS returns unavailable on AX/PID failures with finally release, survives FFI throws and releases module handles once on dispose', () => {
    // Focused app copy fails -> no invalid handle release.
    const f1 = createDarwinFixture()
    f1.state.focusedApp.ok = false
    const p1 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: f1.loadLibrary })
    expect(p1.query()).toEqual({ kind: 'unavailable' })
    expect(f1.released).toHaveLength(0)

    // AXUIElementGetPid failure releases appRef in finally.
    const f2 = createDarwinFixture()
    f2.state.pid.status = -25201
    f2.state.pid.value = 0
    const p2 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: f2.loadLibrary })
    expect(p2.query()).toEqual({ kind: 'unavailable' })
    expect(f2.released).toEqual([f2.state.focusedApp.ref])

    // 应用名查询失败 => 无法套用敏感应用黑名单，fail-closed（A4：不再回落 'unknown' 放行）。
    const f3 = createDarwinFixture()
    f3.state.appTitle.status = -25205
    const p3 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: f3.loadLibrary })
    expect(p3.query()).toEqual({ kind: 'unavailable' })
    expect(f3.released).toContain(f3.state.focusedApp.ref)

    // FFI throws mid-query after appRef obtained -> unavailable, appRef still released, zero throw.
    const f4 = createDarwinFixture()
    f4.state.windowTitle.throwError = true
    const p4 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: f4.loadLibrary })
    expect(p4.query()).toEqual({ kind: 'unavailable' })
    expect(f4.released).toContain(f4.state.focusedApp.ref)
    expect(f4.released).toContain(f4.state.appTitle.ref)

    // CFRelease throwing on one ref does not prevent remaining releases.
    const f5 = createDarwinFixture()
    f5.state.releaseThrowsFor = f5.state.windowTitle.ref as object
    const p5 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: f5.loadLibrary })
    expect(p5.query()).toEqual({ kind: 'ok', pid: 902, appName: 'Preview App', title: 'Document 1' })
    expect(f5.released).toContain(f5.state.focusedApp.ref)
    expect(f5.released).toContain(f5.state.focusedWindow.ref)

    // dispose() releases the 4 module-level handles once, is idempotent, and disables further queries.
    const f6 = createDarwinFixture()
    const p6 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: f6.loadLibrary })
    expect(p6.query()).toEqual({ kind: 'ok', pid: 902, appName: 'Preview App', title: 'Document 1' })
    f6.released.splice(0)
    p6.dispose()
    const persistentHandles = new Set<unknown>([...Object.values(f6.persistent), f6.getSystemWide()])
    expect(f6.released).toHaveLength(4)
    expect(new Set(f6.released).size).toBe(4)
    for (const ref of f6.released) expect(persistentHandles.has(ref)).toBe(true)
    p6.dispose()
    expect(f6.released).toHaveLength(4)
    expect(p6.query()).toEqual({ kind: 'unavailable' })
    expect(f6.released).toHaveLength(4)

    const failLoad = createForegroundWindowProbe({
      platform: 'darwin',
      loadLibrary: () => { throw new Error('no framework') },
    })
    expect(failLoad.query()).toEqual({ kind: 'unavailable' })
    failLoad.dispose()
  })

  function createDarwinColdStartFixture() {
    const handleKinds = new Map<object, string>()
    const strings = new Map<object, string>()
    const typeIds = new Map<object, number>()
    let nextId = 0
    const newHandle = (kind: string, text?: string): object => {
      const handle = { id: ++nextId, kind }
      handleKinds.set(handle, kind)
      if (text !== undefined) strings.set(handle, text)
      return handle
    }

    const appRef = newHandle('app')
    const appTitleRef = newHandle('appTitle', '文本编辑')
    const winRef = newHandle('win')
    const titleRef = newHandle('title', 't13a-冷启动.txt')
    typeIds.set(appTitleRef, 77)
    typeIds.set(titleRef, 77)

    const state = {
      focusedAppStatuses: [-25204, 0] as number[],
      cgMode: 'array' as 'array' | 'null' | 'throw' | 'load-fail',
    }
    const events: string[] = []
    const released: unknown[] = []
    let statusCursor = 0
    let axFocusedAppCalls = 0
    let cgCalls = 0
    let systemWideHandle: object | undefined

    const cf = libraryFrom({
      CFStringCreateWithCString: (_alloc: unknown, cstr: string, _enc: number) => {
        const handle = newHandle('attr:' + cstr, cstr)
        typeIds.set(handle, 77)
        return handle
      },
      CFStringGetCString: (ref: unknown, out: Buffer, len: number, _enc: number) => {
        const value = strings.get(ref as object)
        if (value === undefined) return false
        const bytes = Buffer.from(value, 'utf8')
        if (bytes.length + 1 > len) return false
        bytes.copy(out)
        out[bytes.length] = 0
        return true
      },
      CFGetTypeID: (ref: unknown) => typeIds.get(ref as object) ?? 999_999,
      CFStringGetTypeID: () => 77,
      CFRelease: (ref: unknown) => {
        if (!ref) return
        const kind = handleKinds.get(ref as object) ?? 'unknown'
        events.push(`release:${kind}`)
        released.push(ref)
      },
    })

    const ax = libraryFrom({
      AXUIElementCreateSystemWide: () => {
        systemWideHandle = newHandle('systemWide')
        return systemWideHandle
      },
      AXUIElementCopyAttributeValue: (target: unknown, attr: unknown, out: unknown[]) => {
        if (target === systemWideHandle) {
          axFocusedAppCalls += 1
          events.push(`ax:focused-app#${String(axFocusedAppCalls)}`)
          const status = state.focusedAppStatuses[Math.min(statusCursor, state.focusedAppStatuses.length - 1)] ?? -25204
          statusCursor += 1
          if (status !== 0) {
            out[0] = null
            return status
          }
          out[0] = appRef
          return 0
        }
        const attrName = strings.get(attr as object)
        if (attrName === 'AXTitle' && target === appRef) {
          out[0] = appTitleRef
          return 0
        }
        if (attrName === 'AXFocusedWindow') {
          out[0] = winRef
          return 0
        }
        if (attrName === 'AXTitle' && target === winRef) {
          out[0] = titleRef
          return 0
        }
        out[0] = null
        return -25205
      },
      AXUIElementGetPid: (_ref: unknown, out: number[]) => {
        out[0] = 4242
        return 0
      },
      AXUIElementSetMessagingTimeout: () => 0,
    })

    const loadLibrary = (path: string): StubLibrary => {
      if (path.includes('CoreGraphics')) {
        if (state.cgMode === 'load-fail') throw new Error('CoreGraphics load failed')
        return libraryFrom({
          CGWindowListCopyWindowInfo: (option: number, relativeTo: number) => {
            cgCalls += 1
            events.push(`cg:list(${String(option)},${String(relativeTo)})`)
            if (state.cgMode === 'throw') throw new Error('CGWindowList fault')
            if (state.cgMode === 'null') return null
            return newHandle('cgList')
          },
        })
      }
      if (path.includes('ApplicationServices')) return ax
      if (path.includes('CoreFoundation')) return cf
      throw new Error(`unexpected framework ${path}`)
    }

    return {
      loadLibrary,
      state,
      events,
      released,
      getPersistent: () => ({ systemWideHandle, appRef, appTitleRef, winRef, titleRef }),
      getAxCalls: () => axFocusedAppCalls,
      getCgCalls: () => cgCalls,
    }
  }

  it('macOS warms CoreGraphics once on cold-start AX -25204, retries and releases every CG/AX handle', () => {
    const fixture = createDarwinColdStartFixture()
    const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })

    expect(probe.query()).toEqual({ kind: 'ok', pid: 4242, appName: '文本编辑', title: 't13a-冷启动.txt' })

    // Exact order: AXFocusedApplication (-25204) -> CGWindowList warm-up -> CG array CFRelease -> AX retry.
    const ax1 = fixture.events.indexOf('ax:focused-app#1')
    const ax2 = fixture.events.indexOf('ax:focused-app#2')
    const cgIndex = fixture.events.findIndex(e => e.startsWith('cg:list('))
    const cgRelease = fixture.events.findIndex(e => e.startsWith('release:cgList'))
    expect(ax1).toBeGreaterThanOrEqual(0)
    expect(cgIndex).toBeGreaterThan(ax1)
    expect(cgRelease).toBeGreaterThan(cgIndex)
    expect(ax2).toBeGreaterThan(cgRelease)

    // All 4 query temporaries + 1 warm-up CFArray released; module handles stay alive.
    expect(fixture.released).toHaveLength(5)
    const p = fixture.getPersistent()
    expect(fixture.released).toContain(p.appRef)
    expect(fixture.released).toContain(p.appTitleRef)
    expect(fixture.released).toContain(p.winRef)
    expect(fixture.released).toContain(p.titleRef)
    expect(fixture.released).not.toContain(p.systemWideHandle)
    expect(fixture.events.filter(e => e.startsWith('release:attr:'))).toHaveLength(0)
    fixture.released.splice(0)

    // Second healthy query needs no second warm-up.
    expect(probe.query()).toEqual({ kind: 'ok', pid: 4242, appName: '文本编辑', title: 't13a-冷启动.txt' })
    expect(fixture.getCgCalls()).toBe(1)
    expect(fixture.released).toHaveLength(4)
    probe.dispose()
  })

  it('macOS skips CGWindowList warm-up when AXFocusedApplication succeeds, while -25212 goes straight to one CG fallback', () => {
    const healthy = createDarwinColdStartFixture()
    healthy.state.focusedAppStatuses = [0]
    const p1 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: healthy.loadLibrary })
    expect(p1.query()).toMatchObject({ kind: 'ok' })
    expect(healthy.getCgCalls()).toBe(0)
    expect(healthy.getAxCalls()).toBe(1)
    p1.dispose()

    // -25212 (kAXErrorNoValue: default Chromium/Electron) triggers the CGWindowList fallback directly,
    // without the -25204 warm-up retry (exactly one CG list call, no second AX retry).
    const noValue = createDarwinFallbackFixture({ axStatuses: [-25212] })
    const p2 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: noValue.loadLibrary })
    expect(p2.query()).toEqual({
      kind: 'ok',
      pid: 24103,
      appName: 'Google Chrome for Testing',
      title: 'rawprobe.txt - Google Chrome for Testing',
    })
    expect(noValue.cgCalls).toEqual([{ option: 1, relativeTo: 0 }])
    p2.dispose()
  })

  it('macOS stays unavailable and zero-throw on permanent -25204 or failed warm-up with zero handle leaks', () => {
    // Permanent -25204 even after warm-up: warm-up runs at most once per probe, zero handle leaks.
    const permanent = createDarwinColdStartFixture()
    permanent.state.focusedAppStatuses = [-25204]
    const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: permanent.loadLibrary })
    for (let round = 0; round < 3; round += 1) {
      expect(probe.query()).toEqual({ kind: 'unavailable' })
    }
    expect(permanent.getCgCalls()).toBe(1)
    // First query: initial AX + retry = 2 calls; next two queries: 1 AX call each.
    expect(permanent.getAxCalls()).toBe(4)
    // Only the single warm-up CFArray handle was ever obtained, and it was released exactly once.
    expect(permanent.released).toHaveLength(1)

    for (const cgMode of ['null', 'throw', 'load-fail'] as const) {
      const failing = createDarwinColdStartFixture()
      failing.state.focusedAppStatuses = [-25204]
      failing.state.cgMode = cgMode
      const p = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: failing.loadLibrary })
      expect(p.query()).toEqual({ kind: 'unavailable' })
      expect(p.query()).toEqual({ kind: 'unavailable' })
      expect(failing.released).toHaveLength(0)
      expect(failing.getCgCalls()).toBe(cgMode === 'load-fail' ? 0 : 1)
      p.dispose()
    }
  })

  function createDarwinFallbackFixture(options: {
    axStatuses?: number[]
    windows?: Array<{ pid?: number | null; owner?: string | null; name?: string | null; axTitle?: string | null; layer?: number | null }>
    cgMode?: 'array' | 'null' | 'throw' | 'load-fail'
  } = {}) {
    type Handle = { id: number; kind: string }
    const strings = new Map<object, string>()
    const typeIds = new Map<object, number>()
    const numbers = new Map<object, number>()
    const arrays = new Map<object, unknown[]>()
    const dictEntries = new Map<object, Map<string, unknown>>()
    const borrowedHandles = new Set<unknown>()
    const appHandlePids = new Map<object, number>()
    const winHandleTitles = new Map<object, string | null>()
    const released: unknown[] = []
    const listHandles: unknown[] = []
    const cgCalls: Array<{ option: number; relativeTo: number }> = []
    const createdKeys: string[] = []
    let nextId = 0
    const newHandle = (kind: string): Handle => ({ id: ++nextId, kind })
    const newString = (text: string): Handle => {
      const handle = newHandle('string')
      strings.set(handle, text)
      typeIds.set(handle, 77)
      return handle
    }
    const newNumber = (value: number): Handle => {
      const handle = newHandle('number')
      numbers.set(handle, value)
      return handle
    }
    const newArray = (entries: unknown[]): Handle => {
      const handle = newHandle('array')
      arrays.set(handle, entries)
      return handle
    }
    const borrowedString = (text: string): Handle => {
      const handle = newString(text)
      borrowedHandles.add(handle)
      return handle
    }
    const borrowedNumber = (value: number): Handle => {
      const handle = newNumber(value)
      borrowedHandles.add(handle)
      return handle
    }
    const makeDict = (spec: { pid?: number | null; owner?: string | null; name?: string | null; layer?: number | null }): object => {
      const dict = newHandle('dict')
      const entries = new Map<string, unknown>()
      if (spec.layer !== null && spec.layer !== undefined) entries.set('kCGWindowLayer', borrowedNumber(spec.layer))
      if (spec.pid !== null && spec.pid !== undefined) entries.set('kCGWindowOwnerPID', borrowedNumber(spec.pid))
      if (spec.owner !== null && spec.owner !== undefined) entries.set('kCGWindowOwnerName', borrowedString(spec.owner))
      if (spec.name !== null && spec.name !== undefined) entries.set('kCGWindowName', borrowedString(spec.name))
      dictEntries.set(dict, entries)
      return dict
    }

    const state = {
      axStatuses: options.axStatuses ?? [-25212],
      windows: options.windows ?? [{
        layer: 0,
        pid: 24103,
        owner: 'Google Chrome for Testing',
        name: 'rawprobe.txt',
        axTitle: 'rawprobe.txt - Google Chrome for Testing',
      }],
      cgMode: options.cgMode ?? 'array',
    }
    let axStatusIndex = 0
    let systemWideHandle: Handle | undefined

    const cf = libraryFrom({
      CFStringCreateWithCString: (_alloc: unknown, cstr: string, _enc: number) => {
        createdKeys.push(cstr)
        return newString(cstr)
      },
      CFStringGetCString: (ref: unknown, out: Buffer, len: number) => {
        const value = strings.get(ref as object)
        if (value === undefined) return false
        const bytes = Buffer.from(value, 'utf8')
        if (bytes.length + 1 > len) return false
        bytes.copy(out)
        out[bytes.length] = 0
        return true
      },
      CFGetTypeID: (ref: unknown) => typeIds.get(ref as object) ?? 999_999,
      CFStringGetTypeID: () => 77,
      CFRelease: (ref: unknown) => {
        if (ref) released.push(ref)
      },
      CFArrayGetCount: (array: unknown) => arrays.get(array as object)?.length ?? 0,
      CFArrayGetValueAtIndex: (array: unknown, index: number) => arrays.get(array as object)?.[index] ?? null,
      CFDictionaryGetValue: (dict: unknown, key: unknown) => {
        const keyName = strings.get(key as object)
        if (keyName === undefined) return null
        return dictEntries.get(dict as object)?.get(keyName) ?? null
      },
      CFNumberGetValue: (numberRef: unknown, _type: number, out: Buffer) => {
        const value = numbers.get(numberRef as object)
        if (value === undefined) return false
        out.writeInt32LE(value, 0)
        return true
      },
    })

    const ax = libraryFrom({
      AXUIElementCreateSystemWide: () => {
        systemWideHandle = newHandle('systemWide')
        return systemWideHandle
      },
      AXUIElementCreateApplication: (pid: number) => {
        if (!Number.isInteger(pid) || pid <= 0) return null
        const handle = newHandle('app')
        appHandlePids.set(handle, pid)
        return handle
      },
      AXUIElementCopyAttributeValue: (target: unknown, attr: unknown, out: unknown[]) => {
        const attrName = strings.get(attr as object)
        if (target === systemWideHandle && attrName === 'AXFocusedApplication') {
          const status = state.axStatuses[Math.min(axStatusIndex, state.axStatuses.length - 1)] ?? -25212
          axStatusIndex += 1
          out[0] = null
          return status
        }
        const pid = appHandlePids.get(target as object)
        if (pid !== undefined && attrName === 'AXFocusedWindow') {
          const windowSpec = state.windows.find((w) => w.pid === pid)
          if (!windowSpec) {
            out[0] = null
            return -25205
          }
          const winHandle = newHandle('win')
          winHandleTitles.set(winHandle, windowSpec.axTitle ?? null)
          out[0] = winHandle
          return 0
        }
        if (winHandleTitles.has(target as object) && attrName === 'AXTitle') {
          const title = winHandleTitles.get(target as object)
          if (title === null || title === undefined) {
            out[0] = null
            return -25205
          }
          out[0] = newString(title)
          return 0
        }
        out[0] = null
        return -25205
      },
      AXUIElementGetPid: (ref: unknown, out: number[]) => {
        const pid = appHandlePids.get(ref as object)
        if (pid === undefined) return -25201
        out[0] = pid
        return 0
      },
      AXUIElementSetMessagingTimeout: () => 0,
    })

    const loadLibrary = (path: string): StubLibrary => {
      if (path.includes('CoreGraphics')) {
        if (state.cgMode === 'load-fail') throw new Error('CoreGraphics load failed')
        return libraryFrom({
          CGWindowListCopyWindowInfo: (option: number, relativeTo: number) => {
            cgCalls.push({ option, relativeTo })
            if (state.cgMode === 'throw') throw new Error('CGWindowList fault')
            if (state.cgMode === 'null') return null
            const list = newArray(state.windows.map(spec => makeDict(spec)))
            listHandles.push(list)
            return list
          },
        })
      }
      if (path.includes('ApplicationServices')) return ax
      if (path.includes('CoreFoundation')) return cf
      throw new Error(`unexpected framework ${path}`)
    }

    return {
      loadLibrary,
      state,
      released,
      listHandles,
      cgCalls,
      createdKeys,
      borrowedHandles,
      getSystemWide: () => systemWideHandle,
    }
  }

  it('macOS falls back to CGWindowList when AXFocusedApplication fails (-25212) and extracts front layer-0 owner PID/name/title', () => {
    const fixture = createDarwinFallbackFixture({
      windows: [
        { layer: 25, pid: 1, owner: 'Window Server', name: 'Menubar', axTitle: 'Menubar' },
        { layer: 0, pid: 24103, owner: 'Google Chrome for Testing', name: 'rawprobe.txt', axTitle: 'rawprobe.txt - Google Chrome for Testing' },
        { layer: 0, pid: 999, owner: 'Other App', name: 'other', axTitle: 'other - Other App' },
      ],
    })
    const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })
    expect(probe.query()).toEqual({
      kind: 'ok',
      pid: 24103,
      appName: 'Google Chrome for Testing',
      title: 'rawprobe.txt - Google Chrome for Testing',
    })
    expect(fixture.cgCalls).toEqual([{ option: 1, relativeTo: 0 }])
    // 每次查询释放 CG 数组句柄 + 直接 AX 的 app/window/title 句柄；借用的 CG 值句柄不释放。
    expect(fixture.released).toHaveLength(4)
    expect(fixture.released).toContain(fixture.listHandles[0])
    for (const ref of fixture.released) expect(fixture.borrowedHandles.has(ref)).toBe(false)
    expect(fixture.createdKeys).toEqual([
      'AXFocusedApplication',
      'AXFocusedWindow',
      'AXTitle',
      'kCGWindowOwnerPID',
      'kCGWindowOwnerName',
      'kCGWindowLayer',
    ])

    // 同一探针后续查询：CG key 复用（不重复创建），新数组句柄各自释放。
    fixture.state.windows = [{ layer: 0, pid: 777, owner: 'VS Code', name: 'main.ts', axTitle: 'main.ts - VS Code' }]
    expect(probe.query()).toEqual({ kind: 'ok', pid: 777, appName: 'VS Code', title: 'main.ts - VS Code' })
    expect(fixture.createdKeys).toHaveLength(6)
    expect(fixture.released).toHaveLength(8)
    for (const list of fixture.listHandles) expect(fixture.released).toContain(list)
    for (const ref of fixture.released) expect(fixture.borrowedHandles.has(ref)).toBe(false)

    // dispose 释放全部模块级句柄（systemWide + 3 属性 + 3 CG key）一次且幂等；之后查询不可用。
    fixture.released.splice(0)
    probe.dispose()
    expect(fixture.released).toHaveLength(7)
    expect(new Set(fixture.released).size).toBe(7)
    expect(fixture.released).toContain(fixture.getSystemWide())
    probe.dispose()
    expect(fixture.released).toHaveLength(7)
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    expect(fixture.released).toHaveLength(7)
  })

  it('macOS CG fallback also recovers from permanent AX -25204 after warm-up, keeping zero handle leaks', () => {
    const fixture = createDarwinFallbackFixture({
      axStatuses: [-25204],
      windows: [{ layer: 0, pid: 4321, owner: 'Slack', name: 'General', axTitle: 'General - Slack' }],
    })
    const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })
    expect(probe.query()).toEqual({ kind: 'ok', pid: 4321, appName: 'Slack', title: 'General - Slack' })
    // 预热（第 1 次 CG 列表）+ 回退（第 2 次 CG 列表）各返回并释放一个 CFArray；回退另释放 app/win/title 3 个句柄。
    expect(fixture.cgCalls).toHaveLength(2)
    expect(fixture.listHandles).toHaveLength(2)
    expect(fixture.released).toHaveLength(5)
    for (const list of fixture.listHandles) expect(fixture.released).toContain(list)
    for (const ref of fixture.released) expect(fixture.borrowedHandles.has(ref)).toBe(false)
    probe.dispose()
    expect(fixture.released).toHaveLength(12)
  })

  it('macOS CG fallback fails closed without a usable direct-AX title (never leaks CG page-title-only results) and on invalid PID', () => {
    // CG name 非空且不含敏感词，但直接 AX 标题缺失/为空：必须 fail-closed，绝不能用 CG 页面标题放行。
    const missingTitle = createDarwinFallbackFixture({
      windows: [{ layer: 0, pid: 24103, owner: 'Google Chrome for Testing', name: 'page-title.txt', axTitle: null }],
    })
    const p1 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: missingTitle.loadLibrary })
    expect(p1.query()).toEqual({ kind: 'unavailable' })
    expect(missingTitle.released).toContain(missingTitle.listHandles[0])
    for (const ref of missingTitle.released) expect(missingTitle.borrowedHandles.has(ref)).toBe(false)
    // 空串 / 纯空白标题同样 fail-closed（防绕过敏感标题检测）。
    missingTitle.state.windows = [{ layer: 0, pid: 24103, owner: 'Google Chrome for Testing', name: 'page-title.txt', axTitle: '' }]
    expect(p1.query()).toEqual({ kind: 'unavailable' })
    missingTitle.state.windows = [{ layer: 0, pid: 24103, owner: 'Google Chrome for Testing', name: 'page-title.txt', axTitle: '   ' }]
    expect(p1.query()).toEqual({ kind: 'unavailable' })
    // 非层 0 窗口或无窗口：不可用。
    missingTitle.state.windows = [{ layer: 3, pid: 24103, owner: 'Google Chrome for Testing', name: 'title', axTitle: 'title' }]
    expect(p1.query()).toEqual({ kind: 'unavailable' })
    missingTitle.state.windows = []
    expect(p1.query()).toEqual({ kind: 'unavailable' })
    for (const list of missingTitle.listHandles) expect(missingTitle.released).toContain(list)
    p1.dispose()

    // 首个 layer-0 窗口 PID 无效时 fail-closed，绝不跳到后面窗口张冠李戴。
    const badPid = createDarwinFallbackFixture({
      windows: [
        { layer: 0, pid: 0, owner: 'Bad', name: 'first', axTitle: 'first - Bad' },
        { layer: 0, pid: 55, owner: 'Good', name: 'second', axTitle: 'second - Good' },
      ],
    })
    const p2 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: badPid.loadLibrary })
    expect(p2.query()).toEqual({ kind: 'unavailable' })
    expect(badPid.released).toHaveLength(1)
    expect(badPid.released).toContain(badPid.listHandles[0])
    p2.dispose()

    // ownerName 缺失 => 无法套用敏感应用黑名单，fail-closed（A4：与主路径 appName 口径一致，不再回落 'unknown'）。
    const unknownOwner = createDarwinFallbackFixture({
      windows: [{ layer: 0, pid: 77, owner: null, name: 'doc', axTitle: 'Document' }],
    })
    const p3 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: unknownOwner.loadLibrary })
    expect(p3.query()).toEqual({ kind: 'unavailable' })
    p3.dispose()
  })

  it('macOS CG fallback returns unavailable without throws on CG null/throw/load failure and releases obtained arrays', () => {
    for (const cgMode of ['null', 'throw', 'load-fail'] as const) {
      const fixture = createDarwinFallbackFixture({ cgMode })
      const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })
      expect(probe.query()).toEqual({ kind: 'unavailable' })
      expect(fixture.cgCalls).toHaveLength(cgMode === 'load-fail' ? 0 : 1)
      expect(fixture.released).toHaveLength(0)
      probe.dispose()
      expect(probe.query()).toEqual({ kind: 'unavailable' })
    }
  })

  it('macOS CG fallback results flow through the same sanitizer title/blacklist path', () => {
    const incognito = createDarwinFallbackFixture({
      windows: [{
        layer: 0,
        pid: 24103,
        owner: 'Google Chrome for Testing',
        // 真实 Chromium CG 页面名不含无痕后缀；直接 AX 标题才带敏感后缀（已验证）。
        name: 'docs.txt',
        axTitle: 'docs.txt - Google Chrome for Testing（无痕）',
      }],
    })
    const p1 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: incognito.loadLibrary })
    const incognitoWindow = p1.query()
    expect(incognitoWindow).toEqual({
      kind: 'ok',
      pid: 24103,
      appName: 'Google Chrome for Testing',
      title: 'docs.txt - Google Chrome for Testing（无痕）',
    })
    const batches: OsActivityBatch[] = []
    const sanitizer = createOsSanitizer({ selfPid: 99, onBatch: batch => batches.push(batch) })
    if (incognitoWindow.kind === 'ok') {
      expect(sanitizer.push({
        timestamp: 1,
        appId: incognitoWindow.appName,
        windowTitle: incognitoWindow.title,
        action: `app:${deriveOsAppId(incognitoWindow.appName)}`,
      })).toBe(false)
    }
    p1.dispose()

    // 敏感应用名（Keychain Access）与超长标题、本地化应用名回退结果都走同一脱敏路径。
    const mixed = createDarwinFallbackFixture({
      windows: [{ layer: 0, pid: 5, owner: 'Keychain Access', name: 'login', axTitle: 'login' }],
    })
    const p2 = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: mixed.loadLibrary })
    const sensitive = p2.query()
    expect(sensitive).toEqual({ kind: 'ok', pid: 5, appName: 'Keychain Access', title: 'login' })
    if (sensitive.kind === 'ok') {
      expect(sanitizer.push({
        timestamp: 2,
        appId: sensitive.appName,
        windowTitle: sensitive.title,
        action: `app:${deriveOsAppId(sensitive.appName)}`,
      })).toBe(false)
    }
    mixed.state.windows = [{ layer: 0, pid: 6, owner: '文本编辑', name: '长标题', axTitle: '长标题'.repeat(60) }]
    const localized = p2.query()
    expect(localized.kind).toBe('ok')
    if (localized.kind === 'ok') {
      expect(sanitizer.push({
        timestamp: 3,
        appId: localized.appName,
        windowTitle: localized.title,
        action: `app:${deriveOsAppId(localized.appName)}`,
      })).toBe(true)
    }
    sanitizer.flush()
    const events = batches.flatMap(batch => batch.events)
    expect(events).toHaveLength(1)
    expect(events[0]!.appId).toBe('app-65d1c37c27e5')
    expect([...events[0]!.windowTitle]).toHaveLength(MAX_WINDOW_TITLE_CODE_POINTS)
    expect(JSON.stringify(batches)).not.toContain('无痕')
    expect(JSON.stringify(batches)).not.toContain('Keychain')
    p2.dispose()
    sanitizer.dispose()
  })

  it('A4: queryAx fail-closes on an overlong title that overflows the CFString buffer, while a normal title stays ok', () => {
    const fixture = createDarwinFixture()
    const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })
    // 正常标题 → ok（正向）。
    expect(probe.query()).toEqual({ kind: 'ok', pid: 902, appName: 'Preview App', title: 'Document 1' })
    // 超长标题（>1023 UTF-8 字节）使 CFStringGetCString 返回 false → 空标题 → fail-closed（负向）。
    fixture.state.windowTitle.text = 'x'.repeat(2000)
    expect(probe.query()).toEqual({ kind: 'unavailable' })
    probe.dispose()
  })

  it('A7: createDarwinProbe bounds AX messaging timeout to 0.2 s on the system-wide element', () => {
    const fixture = createDarwinFixture()
    const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })
    expect(fixture.messagingTimeoutCalls).toHaveLength(1)
    expect(fixture.messagingTimeoutCalls[0]!.timeout).toBe(0.2)
    expect(fixture.messagingTimeoutCalls[0]!.element).toBe(fixture.getSystemWide())
    // 设置超时后探针仍正常读取（尽力而为，不阻塞构建）。
    expect(probe.query()).toEqual({ kind: 'ok', pid: 902, appName: 'Preview App', title: 'Document 1' })
    probe.dispose()
  })

  it('A12: CG fallback fail-closes when a front high-layer window belongs to a security/sensitive app', () => {
    // 高层 SecurityAgent 弹窗占据前台，其后是普通 layer-0 浏览器：绝不把活动归因到浏览器（张冠李戴）。
    for (const owner of ['SecurityAgent', 'loginwindow', '1Password 7', '钥匙串访问']) {
      const fixture = createDarwinFallbackFixture({
        windows: [
          { layer: 8, pid: 1, owner, name: 'auth', axTitle: 'auth' },
          { layer: 0, pid: 24103, owner: 'Google Chrome for Testing', name: 'doc', axTitle: 'doc - Google Chrome for Testing' },
        ],
      })
      const probe = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: fixture.loadLibrary })
      expect(probe.query()).toEqual({ kind: 'unavailable' })
      // fail-closed 仍释放 CG 数组句柄，不泄漏。
      expect(fixture.released).toContain(fixture.listHandles[0])
      probe.dispose()
    }

    // 负向防过度拦截：benign 高层窗口（Window Server 菜单栏）不得阻断其后的普通 layer-0 窗口。
    const benign = createDarwinFallbackFixture({
      windows: [
        { layer: 25, pid: 1, owner: 'Window Server', name: 'Menubar', axTitle: 'Menubar' },
        { layer: 0, pid: 24103, owner: 'Google Chrome for Testing', name: 'doc', axTitle: 'doc - Google Chrome for Testing' },
      ],
    })
    const p = createForegroundWindowProbe({ platform: 'darwin', loadLibrary: benign.loadLibrary })
    expect(p.query()).toEqual({
      kind: 'ok',
      pid: 24103,
      appName: 'Google Chrome for Testing',
      title: 'doc - Google Chrome for Testing',
    })
    p.dispose()
  })

  it.runIf(process.platform === 'darwin')('macOS real koffi bindings load passively and dispose without prompts or throws', () => {
    const probe = createForegroundWindowProbe({ platform: 'darwin' })
    const result = probe.query()
    expect(['ok', 'unavailable']).toContain(result.kind)
    probe.dispose()
    expect(probe.query()).toEqual({ kind: 'unavailable' })
  })
})

describe('os-observer permissions with mocked electron (passive TCC probes only)', () => {
  async function loadPermissions(electronMock: Record<string, unknown>) {
    vi.resetModules()
    vi.doMock('electron', () => electronMock)
    return await import('../../src/os-observer/permissions.ts')
  }

  it('darwin probes AX via isTrustedAccessibilityClient(false) and input monitoring passively, never prompting', async () => {
    const isTrustedAccessibilityClient = vi.fn((_prompt?: boolean) => false)
    const openExternal = vi.fn(async () => undefined)
    const { probeOsPermissions, openOsPermissionSettings } = await loadPermissions({
      systemPreferences: { isTrustedAccessibilityClient },
      shell: { openExternal },
    })

    expect(probeOsPermissions('darwin', { preflightListenEventAccess: () => true })).toEqual({
      supported: true,
      tccGranted: false,
      detail: '需要授予“辅助功能”与“输入监控”权限以启用系统级操作模式监测。',
    })
    expect(isTrustedAccessibilityClient).toHaveBeenCalledWith(false)
    expect(isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true)

    isTrustedAccessibilityClient.mockReturnValue(true)
    const noListen = probeOsPermissions('darwin', { preflightListenEventAccess: () => false })
    expect(noListen.supported).toBe(true)
    expect(noListen.tccGranted).toBe(false)

    const granted = probeOsPermissions('darwin', { preflightListenEventAccess: () => true })
    expect(granted).toEqual({ supported: true, tccGranted: true })
    expect(granted).not.toHaveProperty('detail')

    // Real preflight path also stays passive and never calls isTrustedAccessibilityClient(true).
    const realPreflight = probeOsPermissions('darwin')
    expect(realPreflight.supported).toBe(true)
    expect(typeof realPreflight.tccGranted).toBe('boolean')
    expect(isTrustedAccessibilityClient).not.toHaveBeenCalledWith(true)

    isTrustedAccessibilityClient.mockReturnValue(false)
    expect(await openOsPermissionSettings('darwin')).toEqual({ opened: true })
    expect(openExternal).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility')

    isTrustedAccessibilityClient.mockReturnValue(true)
    expect(await openOsPermissionSettings('darwin')).toEqual({ opened: true })
    expect(openExternal).toHaveBeenLastCalledWith('x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent')
  })

  it('win32 returns supported with UIPI note and never opens external URLs; linux is unsupported', async () => {
    const isTrustedAccessibilityClient = vi.fn(() => true)
    const openExternal = vi.fn(async () => undefined)
    const { probeOsPermissions, openOsPermissionSettings, WINDOWS_UIPI_NOTE } = await loadPermissions({
      systemPreferences: { isTrustedAccessibilityClient },
      shell: { openExternal },
    })
    expect(WINDOWS_UIPI_NOTE).toContain('UIPI')

    expect(probeOsPermissions('win32')).toEqual({ supported: true, tccGranted: true, detail: WINDOWS_UIPI_NOTE })
    expect(await openOsPermissionSettings('win32')).toEqual({ opened: false, detail: WINDOWS_UIPI_NOTE })

    expect(probeOsPermissions('linux')).toEqual({ supported: false, tccGranted: false })
    const linuxOpen = await openOsPermissionSettings('linux')
    expect(linuxOpen.opened).toBe(false)
    expect(linuxOpen.detail).toBeTruthy()

    expect(isTrustedAccessibilityClient).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()
  })
})

describe('os-observer supervisor: platform gates, crash isolation and <=150 ms stop', () => {
  it('darwin without TCC stays permission-required and never forks; forking starts only after tccGranted', async () => {
    let granted = false
    const fork = vi.fn(() => new FakeWorker())
    const probePermissions = vi.fn((platform: NodeJS.Platform) => ({
      supported: true,
      tccGranted: granted,
      ...(platform === 'darwin' && !granted ? { detail: 'need TCC' } : {}),
    }))
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      selfPid: 808,
      probePermissions,
      fork,
      onBatch: () => undefined,
    })
    expect(supervisor.getStatus()).toEqual({ platform: 'darwin', state: 'disabled' })

    for (let i = 0; i < 3; i += 1) {
      const status = await supervisor.syncState({ enabled: true, disclosureAcked: true })
      expect(status).toEqual({ platform: 'darwin', state: 'permission-required', detail: 'need TCC' })
    }
    expect(fork).not.toHaveBeenCalled()

    granted = true
    const active = await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(active).toEqual({ platform: 'darwin', state: 'active' })
    expect(fork).toHaveBeenCalledTimes(1)
    await supervisor.stop()
  })

  it('K3-I1 supervisor recheckPermissions re-probes only from permission-required and notifies only settled status transitions', async () => {
    let granted = false
    const onStatusChanged = vi.fn()
    const fork = vi.fn(() => new FakeWorker())
    const probePermissions = vi.fn(() => ({
      supported: true,
      tccGranted: granted,
      ...(!granted ? { detail: 'need TCC' } : {}),
    }))
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      selfPid: 808,
      probePermissions,
      fork,
      onBatch: () => undefined,
      onStatusChanged,
    })

    // disabled 态下 recheckPermissions 必须是 no-op。
    expect(await supervisor.recheckPermissions()).toEqual({ platform: 'darwin', state: 'disabled' })
    expect(probePermissions).not.toHaveBeenCalled()

    const initial = await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(initial).toEqual({ platform: 'darwin', state: 'permission-required', detail: 'need TCC' })
    expect(onStatusChanged).not.toHaveBeenCalled()

    // 未授权时复查不 fork，且不发多余变更通知。
    expect(await supervisor.recheckPermissions()).toEqual({ platform: 'darwin', state: 'permission-required', detail: 'need TCC' })
    expect(fork).not.toHaveBeenCalled()
    expect(onStatusChanged).not.toHaveBeenCalled()

    // 授权后复查自动 fork 并等待 ready 后一次性通知 active（不闪烁 degraded）。
    granted = true
    expect(await supervisor.recheckPermissions()).toEqual({ platform: 'darwin', state: 'active' })
    expect(fork).toHaveBeenCalledTimes(1)
    expect(onStatusChanged).toHaveBeenCalledTimes(1)
    expect(onStatusChanged).toHaveBeenCalledWith({ platform: 'darwin', state: 'active' })

    // 已 active 时 recheckPermissions 是 no-op。
    probePermissions.mockClear()
    expect(await supervisor.recheckPermissions()).toEqual({ platform: 'darwin', state: 'active' })
    expect(probePermissions).not.toHaveBeenCalled()
    expect(fork).toHaveBeenCalledTimes(1)
    await supervisor.stop()
  })

  it('win32 never forks while os_observer_disclosure_acked is false, forks once acknowledged, and stops on disclosure revoke or enabled=false', async () => {
    vi.useFakeTimers()
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      const w = new FakeWorker()
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      selfPid: 100,
      probePermissions: () => ({ supported: true, tccGranted: true, detail: 'UIPI note' }),
      fork,
      onBatch: () => undefined,
    })

    const gated = await supervisor.syncState({ enabled: true, disclosureAcked: false })
    expect(gated.state).toBe('disclosure-required')
    expect(fork).not.toHaveBeenCalled()

    const active = await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(active.state).toBe('active')
    expect(fork).toHaveBeenCalledTimes(1)
    expect(workers[0]!.posted).toEqual([{ type: 'start', selfPid: 100 }])

    // Revoking disclosure stops an already running global hook worker.
    const revokePromise = supervisor.syncState({ enabled: true, disclosureAcked: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(workers[0]!.posted.at(-1)).toEqual({ type: 'stop' })
    await vi.advanceTimersByTimeAsync(150)
    const revoked = await revokePromise
    expect(revoked.state).toBe('disclosure-required')
    expect(workers[0]!.kill).toHaveBeenCalledTimes(1)
    expect(workers[0]!.listenerCounts()).toEqual({ message: 0, exit: 0 })

    // Re-enable then disable via enabled=false: stop posted immediately, kill() strictly before 150 ms total budget.
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(fork).toHaveBeenCalledTimes(2)
    const worker2 = workers[1]!
    let settled = false
    let settledAt = -1
    const startedAt = Date.now()
    const disablePromise = supervisor.syncState({ enabled: false, disclosureAcked: true }).then(s => {
      settled = true
      settledAt = Date.now() - startedAt
      return s
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(worker2.posted.at(-1)).toEqual({ type: 'stop' })
    expect(worker2.kill).not.toHaveBeenCalled()

    // Step up to 140 ms: kill must fire before the 150 ms budget (leaving exit-reap reserve), and simulated exit settles it.
    for (let elapsed = 10; elapsed <= 140 && worker2.kill.mock.calls.length === 0; elapsed += 10) {
      await vi.advanceTimersByTimeAsync(10)
    }
    expect(worker2.kill).toHaveBeenCalledTimes(1)
    expect(settled).toBe(true)
    expect(settledAt).toBeLessThan(150)
    expect(await disablePromise).toMatchObject({ platform: 'win32', state: 'disabled' })
    expect(supervisor.getStatus()).toEqual({ platform: 'win32', state: 'disabled' })
    expect(worker2.listenerCounts()).toEqual({ message: 0, exit: 0 })

    // Neither late exit nor stray messages from the killed child revive it or push batches.
    worker2.emitExit(1)
    worker2.emitMessage({ type: 'batch', batch: makeBatch('deadbeef0001') })
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(fork).toHaveBeenCalledTimes(2)
  })

  it('stop(150) resolves immediately when the child exits synchronously on stop and never calls kill', async () => {
    vi.useFakeTimers()
    let child!: FakeWorker
    const fork = vi.fn(() => {
      child = new FakeWorker((msg, self) => {
        if (msg.type === 'stop') self.emitExit(0)
      })
      return child
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    await supervisor.stop(150)
    expect(child.kill).not.toHaveBeenCalled()
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(vi.getTimerCount()).toBe(0)
    expect(child.listenerCounts()).toEqual({ message: 0, exit: 0 })
  })

  it('restarts crashed workers at most 3 times within 10 minutes, then enters degraded; window expiry allows restart again', async () => {
    let nowMs = 1_000_000
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      const w = new FakeWorker()
      workers.push(w)
      return w
    })
    const onDiagnostic = vi.fn()
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
      now: () => nowMs,
      onDiagnostic,
    })

    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(fork).toHaveBeenCalledTimes(1)
    expect(supervisor.getStatus().state).toBe('active')

    for (let crash = 1; crash <= 3; crash += 1) {
      nowMs += 10_000
      workers[crash - 1]!.emitExit(1)
      expect(fork, `crash ${crash} should restart`).toHaveBeenCalledTimes(crash + 1)
      expect(supervisor.getStatus().state).toBe('active')
    }
    // Old worker listeners detached so double-emitting exit on an old child cannot double-restart.
    workers[0]!.emitExit(1)
    expect(fork).toHaveBeenCalledTimes(4)

    nowMs += 10_000
    workers[3]!.emitExit(1)
    expect(fork).toHaveBeenCalledTimes(4)
    const degraded = supervisor.getStatus()
    expect(degraded.state).toBe('degraded')
    expect(degraded.detail).toBeTruthy()
    expect(onDiagnostic).toHaveBeenCalledTimes(1)
    expect(onDiagnostic.mock.calls[0]![0]).toContain('崩溃')

    // Passive sync while degraded does not relaunch the hook worker.
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(fork).toHaveBeenCalledTimes(4)
    expect(supervisor.getStatus().state).toBe('degraded')

    // Disable then re-enable resets the crash budget and starts fresh.
    await supervisor.syncState({ enabled: false, disclosureAcked: false })
    expect(supervisor.getStatus().state).toBe('disabled')
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(fork).toHaveBeenCalledTimes(5)
    expect(supervisor.getStatus().state).toBe('active')

    // Expire all crash timestamps (>10 minutes) and verify a new crash restarts instead of degrading.
    nowMs += 11 * 60_000
    workers[4]!.emitExit(1)
    expect(fork).toHaveBeenCalledTimes(6)
    expect(supervisor.getStatus().state).toBe('active')
    await supervisor.stop()
  })

  it('protects a replacement worker from a late exit of a killed predecessor even without off() support', async () => {
    // Minimal OsWorkerProcess per brief interface (no optional off): listeners stay registered on child.
    class MinimalWorker implements OsWorkerProcess {
      readonly posted: WorkerInboundMessage[] = []
      readonly kill = vi.fn((): boolean => true)
      private readonly exits: Array<(code: number) => void> = []
      private readonly messages: Array<(msg: WorkerOutboundMessage) => void> = []
      on(
        event: 'message' | 'exit',
        listener: ((msg: WorkerOutboundMessage) => void) | ((code: number) => void),
      ): void {
        if (event === 'exit') this.exits.push(listener as (code: number) => void)
        else this.messages.push(listener as (msg: WorkerOutboundMessage) => void)
      }
      postMessage(msg: WorkerInboundMessage): void {
        this.posted.push(msg)
        if (msg.type === 'start') {
          for (const fn of [...this.messages]) fn({ type: 'ready' })
        }
      }
      emitExit(code: number): void {
        for (const fn of [...this.exits]) fn(code)
      }
    }

    vi.useFakeTimers()
    const workers: MinimalWorker[] = []
    const fork = vi.fn(() => {
      const w = new MinimalWorker()
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })

    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    // Revoke disclosure: worker0 ignores stop, gets killed before 150 ms, and stop must still wait for real exit.
    let revokedSettled = false
    const revoke = supervisor.syncState({ enabled: true, disclosureAcked: false }).then(value => {
      revokedSettled = true
      return value
    })
    await vi.advanceTimersByTimeAsync(140)
    expect(workers[0]!.kill).toHaveBeenCalledTimes(1)
    expect(revokedSettled).toBe(false)
    workers[0]!.emitExit(137)
    await revoke
    expect(fork).toHaveBeenCalledTimes(1)

    // Acknowledge again: starts replacement worker1 while desiredEnabled=true.
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(fork).toHaveBeenCalledTimes(2)
    expect(supervisor.getStatus().state).toBe('active')

    // Late exit of killed predecessor arrives now: must NOT clobber current (worker1) or trigger crash restart.
    workers[0]!.emitExit(137)
    expect(fork).toHaveBeenCalledTimes(2)
    expect(supervisor.getStatus().state).toBe('active')

    // Current worker1 itself still functions: its crash (off-less listener) restarts once.
    workers[1]!.emitExit(1)
    expect(fork).toHaveBeenCalledTimes(3)
    expect(supervisor.getStatus().state).toBe('active')
    const finalStop = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(140)
    workers[2]!.emitExit(0)
    await finalStop
    expect(supervisor.getStatus().state).toBe('disabled')
  })

  it('bounds synchronous fork() failures without stack recursion and cancels pending retry on stop', async () => {
    vi.useFakeTimers()
    let failFork = true
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      if (failFork) throw new Error('utilityProcess fork ENOENT')
      const w = new FakeWorker((msg, self) => {
        if (msg.type === 'stop') self.emitExit(0)
      })
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })

    // Synchronous fork failures surface degraded (never disabled/active lie), then recover to active.
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(supervisor.getStatus().state).toBe('degraded')
    expect(fork).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(250)
    expect(fork).toHaveBeenCalledTimes(2)
    expect(supervisor.getStatus().state).toBe('degraded')
    failFork = false
    await vi.advanceTimersByTimeAsync(250)
    expect(fork).toHaveBeenCalledTimes(3)
    expect(workers).toHaveLength(1)
    expect(supervisor.getStatus()).toEqual({ platform: 'win32', state: 'active' })
    expect(vi.getTimerCount()).toBe(0)

    // Continuous failure also hits the 3-restart budget and settles into terminal degraded.
    failFork = true
    await supervisor.syncState({ enabled: false, disclosureAcked: false })
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    await vi.advanceTimersByTimeAsync(250)
    expect(fork.mock.calls.length).toBe(3 + 4)
    expect(supervisor.getStatus().state).toBe('degraded')
    expect(vi.getTimerCount()).toBe(0)

    // Disable -> enable with failing fork, then stop() cancels the scheduled retry timer cleanly.
    await supervisor.syncState({ enabled: false, disclosureAcked: false })
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    const callsBeforeStop = fork.mock.calls.length
    await supervisor.stop(150)
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(vi.getTimerCount()).toBe(0)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(fork.mock.calls.length).toBe(callsBeforeStop)
  })

  it('serializes overlapping syncState and stop transitions, drops stopped-worker batches and surfaces unsupported gates', async () => {
    const events: string[] = []
    const batches: OsActivityBatch[] = []
    let seq = 0
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      const index = ++seq
      const w = new FakeWorker((msg, self) => {
        events.push(`child${index}:${msg.type}`)
        if (msg.type === 'stop') setTimeout(() => self.emitExit(0), 40)
      })
      workers.push(w)
      events.push(`fork${index}`)
      return w
    })
    const supervisor: OsObserverSupervisor = createOsObserverSupervisor({
      platform: 'darwin',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: batch => batches.push(batch),
    })

    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    workers[0]!.emitMessage({ type: 'batch', batch: makeBatch('b1') })
    expect(batches).toHaveLength(1)

    // Overlap stop with re-enable: worker2 must only be forked after worker1 exits.
    const pStop = supervisor.stop(150)
    const pEnable = supervisor.syncState({ enabled: true, disclosureAcked: true })
    const [_, activeAfter] = await Promise.all([pStop, pEnable])
    expect(activeAfter.state).toBe('active')
    expect(fork).toHaveBeenCalledTimes(2)
    expect(events.indexOf('child1:stop')).toBeLessThan(events.indexOf('fork2'))

    // Batch from old stopped worker is ignored.
    workers[0]!.emitMessage({ type: 'batch', batch: makeBatch('stale') })
    expect(batches).toHaveLength(1)
    workers[1]!.emitMessage({ type: 'ready' })
    workers[1]!.emitMessage({ type: 'error', message: 'native failed' })
    expect(batches).toHaveLength(1)

    // Unsupported gate stops active worker and reports unsupported; throwing probe also fails closed (no fork).
    const unsupported = await supervisor.syncState({ enabled: true, disclosureAcked: true }).then(async () => {
      return await createOsObserverSupervisor({
        platform: 'linux',
        probePermissions: () => ({ supported: false, tccGranted: false }),
        fork,
        onBatch: () => undefined,
      }).syncState({ enabled: true, disclosureAcked: true })
    })
    expect(unsupported.state).toBe('unsupported')

    const throwingProbeFork = vi.fn(() => new FakeWorker())
    const failClosed = createOsObserverSupervisor({
      platform: 'darwin',
      probePermissions: () => { throw new Error('tcc probe crash') },
      fork: throwingProbeFork,
      onBatch: () => undefined,
    })
    const fcStatus = await failClosed.syncState({ enabled: true, disclosureAcked: true })
    expect(['unsupported', 'permission-required']).toContain(fcStatus.state)
    expect(throwingProbeFork).not.toHaveBeenCalled()

    await supervisor.stop()
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(workers.every(w => w.listenerCounts().message === 0 && w.listenerCounts().exit === 0)).toBe(true)
  })

  it('never reports active before explicit native ready, and batches alone do not imply active', async () => {
    vi.useFakeTimers()
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      const w = new FakeWorker(undefined, { autoReady: false })
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      selfPid: 555,
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })

    const pending = supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(20)

    expect(fork).toHaveBeenCalledTimes(1)
    expect(workers[0]!.posted).toContainEqual({ type: 'start', selfPid: 555 })
    expect(supervisor.getStatus().state).not.toBe('active')

    workers[0]!.emitMessage({ type: 'batch', batch: makeBatch('pre-ready') })
    expect(supervisor.getStatus().state).not.toBe('active')

    workers[0]!.emitMessage({ type: 'ready' })
    expect(supervisor.getStatus()).toEqual({ platform: 'darwin', state: 'active' })
    expect((await pending).state).toBe('active')
    expect(vi.getTimerCount()).toBe(0)

    const stopped = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(150)
    await stopped
    expect(supervisor.getStatus().state).toBe('disabled')
  })

  it('handles native startup error as degraded with bounded diagnostic and ignores late ready from the failed worker', async () => {
    vi.useFakeTimers()
    let child!: FakeWorker
    const fork = vi.fn(() => {
      child = new FakeWorker(undefined, { autoReady: false })
      return child
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })

    const pending = supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(supervisor.getStatus().state).not.toBe('active')

    child.emitMessage({
      type: 'error',
      message: `UIOHOOK_ERROR_CREATE_EVENT_PORT: Failed to create apple event port. ${'x'.repeat(8_000)}\nforged-line`,
    })
    await vi.advanceTimersByTimeAsync(0)

    const status = await pending
    expect(status.state).toBe('degraded')
    expect(supervisor.getStatus().state).toBe('degraded')
    expect(status.detail).toBeTruthy()
    expect(status.detail).toContain('UIOHOOK_ERROR_CREATE_EVENT_PORT')
    expect(status.detail!.length).toBeLessThan(400)
    expect(status.detail).not.toContain('\n')
    expect(child.listenerCounts()).toEqual({ message: 0, exit: 0 })

    // A late/duplicate ready from the failed child must never mark the supervisor active.
    child.emitMessage({ type: 'ready' })
    expect(supervisor.getStatus().state).not.toBe('active')

    const stopPromise = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(0)
    await stopPromise
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('degrades when a worker exits before native ready and recovers to active only after a retried worker reports ready', async () => {
    vi.useFakeTimers()
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      const w = new FakeWorker(undefined, { autoReady: false })
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })

    const pending = supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(supervisor.getStatus().state).not.toBe('active')

    workers[0]!.emitExit(1)
    await vi.advanceTimersByTimeAsync(0)
    const failed = await pending
    expect(failed.state).toBe('degraded')
    expect(failed.detail).toBeTruthy()
    expect(supervisor.getStatus().state).toBe('degraded')
    expect(workers[0]!.listenerCounts()).toEqual({ message: 0, exit: 0 })

    // Advance through the bounded retry delay: a retried worker forks and stays non-active until ready.
    await vi.advanceTimersByTimeAsync(250)
    expect(fork.mock.calls.length).toBeGreaterThanOrEqual(2)
    const retryWorker = workers.at(-1)!
    expect(retryWorker).not.toBe(workers[0])
    expect(supervisor.getStatus().state).not.toBe('active')
    retryWorker.emitMessage({ type: 'ready' })
    expect(supervisor.getStatus().state).toBe('active')

    const stopPromise = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(150)
    await stopPromise
    expect(supervisor.getStatus().state).toBe('disabled')
  })

  it('never forks overlapping retry taps while a killed pre-ready worker is alive, and stop reaches it and reaps in background', async () => {
    vi.useFakeTimers()
    const workers: FakeWorker[] = []
    const onDiagnostic = vi.fn()
    const fork = vi.fn(() => {
      const w = new FakeWorker(undefined, { autoReady: false })
      if (workers.length === 0) w.kill.mockImplementation(() => true) // worker0 killed at timeout but stays alive
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
      onDiagnostic,
    })

    const pending = supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(supervisor.getStatus().state).not.toBe('active')

    await vi.advanceTimersByTimeAsync(10_000)
    await vi.advanceTimersByTimeAsync(0)
    // CRITICAL 2: while worker0 is still unreaped, NO replacement tap may be forked (no workers 0-3 pile-up).
    expect(fork).toHaveBeenCalledTimes(1)
    expect(workers).toHaveLength(1)
    expect(workers[0]!.kill).toHaveBeenCalledTimes(1) // killed once at startup timeout
    expect(supervisor.getStatus().state).toBe('degraded')
    expect(supervisor.getStatus().detail).toBeTruthy()

    // CRITICAL 2: stop() must still reach and target that live unreaped child.
    const beforeStopKillCalls = workers[0]!.kill.mock.calls.length
    let stopOutcome: 'pending' | 'resolved' | 'rejected' = 'pending'
    let stopError: unknown
    const stopPromise = supervisor.stop(150).then(
      () => { stopOutcome = 'resolved' },
      error => { stopOutcome = 'rejected'; stopError = error },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(workers[0]!.posted.at(-1)).toEqual({ type: 'stop' })
    expect(supervisor.getStatus().state).not.toBe('active')

    // Kill timer inside budget still targets the unreaped child.
    await vi.advanceTimersByTimeAsync(100)
    expect(workers[0]!.kill.mock.calls.length).toBeGreaterThan(beforeStopKillCalls)
    expect(stopOutcome).toBe('pending')

    // CRITICAL 1: at hard budget deadline stop rejects (non-success) instead of hanging or false-resolving.
    await vi.advanceTimersByTimeAsync(50)
    expect(stopOutcome).toBe('rejected')
    expect(stopError).toBeInstanceOf(Error)
    expect(String((stopError as Error).message).length).toBeLessThan(300)
    expect(onDiagnostic).toHaveBeenCalled()
    expect(String(onDiagnostic.mock.calls.at(-1)![0]).length).toBeLessThan(300)
    expect(supervisor.getStatus().state).not.toBe('active')
    await stopPromise

    // Child is still alive: retry/enable must still not fork an overlapping tap.
    let reenableSettled = false
    const reenable = supervisor.syncState({ enabled: true, disclosureAcked: true }).then(() => { reenableSettled = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(reenableSettled).toBe(true)
    await reenable
    await vi.advanceTimersByTimeAsync(1_000)
    expect(fork).toHaveBeenCalledTimes(1)
    expect(supervisor.getStatus().state).not.toBe('active')

    // Background reaper: real exit later reaps child, removes all listeners, and allows a fresh worker to start.
    workers[0]!.emitExit(137)
    await vi.advanceTimersByTimeAsync(0)
    expect(workers[0]!.listenerCounts()).toEqual({ message: 0, exit: 0 })

    // Re-enable desiredEnabled cleanly now that predecessor reaped; a new tap can start after gate clears.
    await vi.advanceTimersByTimeAsync(500)
    expect(workers.length).toBe(2) // exactly one replacement forked only after predecessor reaped
    expect(supervisor.getStatus().state).not.toBe('active') // no ready yet from replacement
    workers[1]!.emitMessage({ type: 'ready' })
    expect(supervisor.getStatus().state).toBe('active')

    expect((await pending).state).toBe('degraded')
    const finalStop = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(150)
    await finalStop
    expect(supervisor.getStatus().state).toBe('disabled')
  })

  it('permission revocation targets unreaped failed-start children, rejects gate stop on deadline with non-active status, and blocks later fork', async () => {
    vi.useFakeTimers()
    let granted = true
    const workers: FakeWorker[] = []
    const onDiagnostic = vi.fn()
    const fork = vi.fn(() => {
      const w = new FakeWorker(undefined, { autoReady: false })
      w.kill.mockImplementation(() => true) // pre-ready failed/killed child that stays alive
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      probePermissions: () => ({ supported: true, tccGranted: granted }),
      fork,
      onBatch: () => undefined,
      onDiagnostic,
    })

    const initial = supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(2_000)
    expect(fork).toHaveBeenCalledTimes(1)
    expect(workers[0]!.kill).toHaveBeenCalled()
    expect(supervisor.getStatus().state).toBe('degraded')

    // Revoke TCC while worker0 is still alive/unreaped.
    granted = false
    let revokeOutcome: 'pending' | 'resolved' | 'rejected' = 'pending'
    const revoke = supervisor.syncState({ enabled: true, disclosureAcked: true }).then(
      () => { revokeOutcome = 'resolved' },
      () => { revokeOutcome = 'rejected' },
    )
    await vi.advanceTimersByTimeAsync(0)
    expect(workers[0]!.posted.at(-1)).toEqual({ type: 'stop' })
    expect(supervisor.getStatus().state).toBe('permission-required')

    await vi.advanceTimersByTimeAsync(150)
    expect(revokeOutcome).toBe('rejected')
    expect(supervisor.getStatus().state).toBe('permission-required')
    expect(String(supervisor.getStatus().detail ?? '').length).toBeLessThan(300)
    expect(onDiagnostic).toHaveBeenCalled()
    await revoke

    // No retry may fork a global tap after TCC revocation even though predecessor is still unreaped.
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fork).toHaveBeenCalledTimes(1)
    expect(supervisor.getStatus().state).toBe('permission-required')

    // Background reaper eventually cleans up the revoked child on real exit without spawning anything.
    workers[0]!.emitExit(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(workers[0]!.listenerCounts()).toEqual({ message: 0, exit: 0 })
    expect(fork).toHaveBeenCalledTimes(1)
    expect((await initial).state).toBe('degraded')

    const cleanup = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(0)
    await cleanup
    expect(supervisor.getStatus().state).toBe('disabled')
  })

  it('stop(150) kills a stuck worker strictly before the budget and resolves only after real exit within budget', async () => {
    vi.useFakeTimers()
    let child!: FakeWorker
    let killAt = -1
    const fork = vi.fn(() => {
      child = new FakeWorker(() => {
        // Ignores graceful { type: 'stop' } completely.
      })
      child.kill.mockImplementation(() => {
        killAt = Date.now()
        // Simulate real OS teardown after SIGKILL taking 10 ms before exit arrives.
        setTimeout(() => child.emitExit(137), 10)
        return true
      })
      return child
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(supervisor.getStatus().state).toBe('active')

    const start = Date.now()
    let settledAt = -1
    let settled = false
    const stopPromise = supervisor.stop(150).then(() => {
      settled = true
      settledAt = Date.now() - start
    })

    // Advance in 5 ms steps until kill() fires.
    for (let step = 0; step < 40 && killAt < 0; step += 1) {
      await vi.advanceTimersByTimeAsync(5)
    }
    expect(killAt).toBeGreaterThanOrEqual(0)
    expect(killAt - start).toBeLessThan(150)
    expect(killAt - start).toBeGreaterThan(0)
    // Exit timer (+10 ms) has not fired yet: Promise must NOT have settled at kill() time.
    expect(settled).toBe(false)

    await vi.advanceTimersByTimeAsync(20)
    expect(settled).toBe(true)
    expect(settledAt).toBeLessThan(150)
    await stopPromise
    expect(child.kill).toHaveBeenCalledTimes(1)
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(child.listenerCounts()).toEqual({ message: 0, exit: 0 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stop(150) rejects at hard deadline without false completion, releases chain with non-active status, and reaps in background', async () => {
    vi.useFakeTimers()
    const workers: FakeWorker[] = []
    const onDiagnostic = vi.fn()
    const fork = vi.fn(() => {
      if (workers.length === 0) {
        const wedged = new FakeWorker() // ignores stop
        wedged.kill.mockImplementation(() => true) // wedged: no exit follows kill until manual emit
        workers.push(wedged)
        return wedged
      }
      const healthy = new FakeWorker() // later replacement forks normally
      workers.push(healthy)
      return healthy
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
      onDiagnostic,
    })
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(supervisor.getStatus().state).toBe('active')

    const start = Date.now()
    let outcome: 'pending' | 'resolved' | 'rejected' = 'pending'
    let settledAt = -1
    let caught: unknown
    const stopPromise = supervisor.stop(150).then(
      () => { outcome = 'resolved' },
      error => { outcome = 'rejected'; settledAt = Date.now() - start; caught = error },
    )

    // Immediately non-active during teardown (never keeps reporting active while stop hangs).
    await vi.advanceTimersByTimeAsync(0)
    expect(supervisor.getStatus().state).not.toBe('active')

    // Early kill still happens inside budget, but Promise must NOT report false completion at kill.
    await vi.advanceTimersByTimeAsync(100)
    expect(workers[0]!.kill).toHaveBeenCalledTimes(1)
    expect(outcome).toBe('pending')

    // Just before budget (149 ms) still pending.
    await vi.advanceTimersByTimeAsync(49)
    expect(outcome).toBe('pending')

    // At hard budget deadline (150 ms): bounded non-success settlement + bounded diagnostic + non-active status.
    await vi.advanceTimersByTimeAsync(1)
    expect(outcome).toBe('rejected')
    expect(settledAt).toBe(150)
    expect(caught).toBeInstanceOf(Error)
    expect(String((caught as Error).message).length).toBeLessThan(300)
    expect(onDiagnostic).toHaveBeenCalled()
    expect(String(onDiagnostic.mock.calls.at(-1)![0]).length).toBeLessThan(300)
    expect(supervisor.getStatus().state).not.toBe('active')
    await stopPromise
    expect(outcome).toBe('rejected')

    // Serial queue released: later syncState settles without waiting on a wedged chain, and no overlap fork occurs.
    let reenableSettled = false
    const reenable = supervisor.syncState({ enabled: true, disclosureAcked: true }).then(() => { reenableSettled = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(reenableSettled).toBe(true)
    await reenable
    expect(workers[0]!.listenerCounts().message).toBe(0)
    expect(fork).toHaveBeenCalledTimes(1) // predecessor still alive => zero overlapping global taps

    // Later background reaping: real exit arrives after stop already rejected; reaper cleans listeners & tracking.
    workers[0]!.emitExit(137)
    await vi.advanceTimersByTimeAsync(0)
    expect(workers[0]!.listenerCounts()).toEqual({ message: 0, exit: 0 })
    expect(outcome).toBe('rejected') // late exit does not rewrite the already-rejected stop result

    // Once predecessor reaped and OS observation is still desired enabled, a new tap can start and become active on ready.
    await vi.advanceTimersByTimeAsync(500)
    const freshSync = supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(0)
    expect(fork.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(workers.length).toBeGreaterThanOrEqual(2)
    expect(workers.at(-1)!).not.toBe(workers[0])
    expect(supervisor.getStatus().state).toBe('active')
    await freshSync

    const cleanupStop = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(150)
    await cleanupStop
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('healthy fast exit within milliseconds settles without kill and without extra stop overhead', async () => {
    vi.useFakeTimers()
    let child!: FakeWorker
    const fork = vi.fn(() => {
      child = new FakeWorker((msg, self) => {
        if (msg.type === 'stop') setTimeout(() => self.emitExit(0), 5)
      })
      return child
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })
    await supervisor.syncState({ enabled: true, disclosureAcked: true })

    const start = Date.now()
    const stopPromise = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(5)
    await stopPromise
    expect(Date.now() - start).toBeLessThanOrEqual(20)
    expect(child.kill).not.toHaveBeenCalled()
    expect(supervisor.getStatus().state).toBe('disabled')
    expect(child.listenerCounts()).toEqual({ message: 0, exit: 0 })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('transitions active ↔ degraded on foreground probe health with bounded detail and resets on stop', async () => {
    vi.useFakeTimers()
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      const w = new FakeWorker(undefined, { autoReady: false })
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'darwin',
      selfPid: 77,
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })

    const pending = supervisor.syncState({ enabled: true, disclosureAcked: true })
    await vi.advanceTimersByTimeAsync(0)
    // Ready 之前到达的探针健康信号不迁移状态。
    workers[0]!.emitMessage({ type: 'probe-health', available: false })
    expect(supervisor.getStatus().state).toBe('degraded')
    expect(supervisor.getStatus().detail).not.toContain('前台窗口探针')

    workers[0]!.emitMessage({ type: 'ready' })
    expect((await pending).state).toBe('active')
    expect(supervisor.getStatus()).toEqual({ platform: 'darwin', state: 'active' })

    workers[0]!.emitMessage({ type: 'probe-health', available: false })
    const degraded = supervisor.getStatus()
    expect(degraded.state).toBe('degraded')
    expect(degraded.detail).toBeTruthy()
    expect(degraded.detail).toContain('前台窗口探针')
    expect(degraded.detail!.length).toBeLessThanOrEqual(300)

    // 重复 false 保持 degraded（有界 detail 不增长）；true 精确恢复 active。
    workers[0]!.emitMessage({ type: 'probe-health', available: false })
    expect(supervisor.getStatus()).toEqual(degraded)
    workers[0]!.emitMessage({ type: 'probe-health', available: true })
    expect(supervisor.getStatus()).toEqual({ platform: 'darwin', state: 'active' })
    // 非由探针引起的 state（active）上收到 true 是无操作。
    workers[0]!.emitMessage({ type: 'probe-health', available: true })
    expect(supervisor.getStatus()).toEqual({ platform: 'darwin', state: 'active' })

    // 探针 degraded 下停机：进入 disabled，晚到健康信号不得复活。
    workers[0]!.emitMessage({ type: 'probe-health', available: false })
    expect(supervisor.getStatus().state).toBe('degraded')
    const stopPromise = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(150)
    await stopPromise
    expect(supervisor.getStatus()).toEqual({ platform: 'darwin', state: 'disabled' })
    workers[0]!.emitMessage({ type: 'probe-health', available: true })
    expect(supervisor.getStatus()).toEqual({ platform: 'darwin', state: 'disabled' })
    expect(workers[0]!.listenerCounts()).toEqual({ message: 0, exit: 0 })
  })

  it('A8: a disable stop-timeout still resets the crash window so re-enable is not suppressed by stale crashes', async () => {
    vi.useFakeTimers()
    const workers: FakeWorker[] = []
    const fork = vi.fn(() => {
      const w = new FakeWorker() // autoReady, ignores graceful stop
      workers.push(w)
      return w
    })
    const supervisor = createOsObserverSupervisor({
      platform: 'win32',
      probePermissions: () => ({ supported: true, tccGranted: true }),
      fork,
      onBatch: () => undefined,
    })
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(supervisor.getStatus().state).toBe('active')

    // 三次运行期崩溃填满 10 分钟崩溃窗口（每次预算内重启），保留一个存活的当前子进程。
    for (let i = 0; i < 3; i += 1) {
      workers.at(-1)!.emitExit(1)
      await vi.advanceTimersByTimeAsync(0)
    }
    expect(supervisor.getStatus().state).toBe('active')
    expect(fork).toHaveBeenCalledTimes(4)
    const wedged = workers.at(-1)!
    wedged.kill.mockImplementation(() => true) // 停机超时：kill 后不退出

    let disableOutcome: 'pending' | 'resolved' | 'rejected' = 'pending'
    const disable = supervisor.syncState({ enabled: false, disclosureAcked: true }).then(
      () => { disableOutcome = 'resolved' },
      () => { disableOutcome = 'rejected' },
    )
    await vi.advanceTimersByTimeAsync(150)
    expect(disableOutcome).toBe('rejected')
    await disable

    // 后台回收 wedged 子进程，再启用：崩溃窗口若未复位，下一次崩溃会立即永久降级。
    wedged.emitExit(0)
    await vi.advanceTimersByTimeAsync(0)
    await supervisor.syncState({ enabled: true, disclosureAcked: true })
    expect(supervisor.getStatus().state).toBe('active')
    expect(fork).toHaveBeenCalledTimes(5)

    workers.at(-1)!.emitExit(1)
    await vi.advanceTimersByTimeAsync(0)
    // 复位后这次崩溃仍在预算内 → 重启并恢复 active（而非连续崩溃永久 degraded、不再 fork）。
    expect(fork).toHaveBeenCalledTimes(6)
    expect(supervisor.getStatus().state).toBe('active')

    const cleanup = supervisor.stop(150)
    await vi.advanceTimersByTimeAsync(150)
    await cleanup
  })
})

describe('host-runtime-bridge OsObserverRuntime seam', () => {
  it('Host side forwards OS RPC calls and callback stream with idempotent disposer and failure cleanup', async () => {
    const calls: { method: string; args: unknown[] }[] = []
    const hostHandlers = new Map<string, (...args: any[]) => unknown>()
    const child = {
      call: <T = unknown>(method: string, args: unknown[] = []) => {
        calls.push({ method, args })
        if (method === 'native:getOsObserverStatus') return Promise.resolve({ platform: 'darwin', state: 'active' } as T)
        if (method === 'native:syncOsObserverState') return Promise.resolve({ platform: 'darwin', state: 'permission-required' } as T)
        if (method === 'native:openOsPermissionSettings') return Promise.resolve({ opened: true } as T)
        return Promise.resolve(undefined as T)
      },
      handle: (name: string, handler: (...args: any[]) => unknown) => {
        hostHandlers.set(name, handler)
        return () => { hostHandlers.delete(name) }
      },
    } as unknown as HostRpc

    const runtime = createHostRuntime(child, {
      platform: 'darwin',
      locale: 'en',
      updates: { isPackaged: false, canDownload: false, currentVersion: '1.0.0', statePath: '/tmp/update' },
    })
    expect(runtime.subscribeOsActivity).toBeTypeOf('function')
    const listener = vi.fn()
    const release = runtime.subscribeOsActivity!(listener)
    expect(calls[0]).toEqual({ method: 'native:subscribeOsActivity', args: ['callback:1'] })
    const batchCallback = hostHandlers.get('callback:1:batch')
    expect(batchCallback).toBeTypeOf('function')
    const batch = makeBatch('cafe')
    await batchCallback!([batch], signal)
    expect(listener).toHaveBeenCalledWith(batch)

    release()
    release()
    expect(calls.filter(c => c.method === 'native:unsubscribeOsActivity')).toEqual([
      { method: 'native:unsubscribeOsActivity', args: ['callback:1'] },
    ])
    expect(hostHandlers.has('callback:1:batch')).toBe(false)

    expect(await runtime.getOsObserverStatus!()).toEqual({ platform: 'darwin', state: 'active' })
    expect(await runtime.syncOsObserverState!({ enabled: true, disclosureAcked: false })).toEqual({
      platform: 'darwin', state: 'permission-required',
    })
    expect(calls.find(c => c.method === 'native:syncOsObserverState')?.args).toEqual([{ enabled: true, disclosureAcked: false }])
    expect(await runtime.openOsPermissionSettings!()).toEqual({ opened: true })

    // Subscribe RPC rejection cleans local callback and stderr is written once; later dispose is no-op.
    const stderrSpy = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const failingHandlers = new Map<string, (...args: any[]) => unknown>()
    const failingMethods: string[] = []
    const failingChild = {
      call: (method: string) => {
        failingMethods.push(method)
        return Promise.reject(new Error('subscribe failed'))
      },
      handle: (name: string, handler: (...args: any[]) => unknown) => {
        failingHandlers.set(name, handler)
        return () => { failingHandlers.delete(name) }
      },
    } as unknown as HostRpc
    const failingRuntime = createHostRuntime(failingChild, {
      platform: 'linux', locale: 'en',
      updates: { isPackaged: false, canDownload: false, currentVersion: '1.0.0', statePath: '/tmp/update' },
    })
    const rel = failingRuntime.subscribeOsActivity!(vi.fn())
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(failingHandlers.size).toBe(0)
    expect(stderrSpy).toHaveBeenCalledTimes(1)
    rel()
    expect(failingMethods).toEqual(['native:subscribeOsActivity'])
  })

  it('Main side registers all five handlers unconditionally, pushes batches, replaces same-id subscriptions and cleans on detach', async () => {
    const mainHandlers = new Map<string, (args: any[], signal: AbortSignal) => unknown>()
    const parentCalls: unknown[][] = []
    const parent = {
      call: vi.fn((...args: unknown[]) => { parentCalls.push(args); return Promise.resolve(undefined) }),
      handle: (name: string, handler: (args: any[], signal: AbortSignal) => unknown) => {
        mainHandlers.set(name, handler)
        return () => { mainHandlers.delete(name) }
      },
    } as unknown as HostRpc

    const nativeListeners = new Map<string, (batch: OsActivityBatch) => void>()
    const disposers: ReturnType<typeof vi.fn>[] = []
    let idSeq = 0
    const native: DesktopRuntime & OsObserverRuntime = {
      platform: 'darwin', locale: 'en',
      updates: { isPackaged: false, canDownload: false, currentVersion: '1.0.0', statePath: '/tmp/update' },
      schedule: () => async () => {},
      registerTrayItem: () => ({ refresh() {}, dispose() {} }),
      subscribeOsActivity: (listener: (batch: OsActivityBatch) => void) => {
        const key = `sub${++idSeq}`
        nativeListeners.set(key, listener)
        const dispose = vi.fn(() => { nativeListeners.delete(key) })
        disposers.push(dispose)
        return dispose
      },
      getOsObserverStatus: async () => ({ platform: 'darwin', state: 'active' }),
      syncOsObserverState: async (input: { enabled: boolean; disclosureAcked: boolean }) => ({ platform: 'darwin', state: input.enabled && input.disclosureAcked ? 'active' : 'disabled' }),
      openOsPermissionSettings: async () => ({ opened: true }),
      subscribeOsStatus: (listener: (status: { platform: string; state: string }) => void) => {
        const key = `status:${++idSeq}`
        nativeListeners.set(key, listener as unknown as (batch: OsActivityBatch) => void)
        const dispose = vi.fn(() => { nativeListeners.delete(key) })
        disposers.push(dispose)
        return dispose
      },
    } as unknown as DesktopRuntime & OsObserverRuntime

    const binding = bindNativeRuntime(parent, native)
    try {
      for (const method of [
        'native:subscribeOsActivity',
        'native:unsubscribeOsActivity',
        'native:subscribeOsStatus',
        'native:unsubscribeOsStatus',
        'native:getOsObserverStatus',
        'native:syncOsObserverState',
        'native:openOsPermissionSettings',
      ]) {
        expect(mainHandlers.has(method), method).toBe(true)
      }
      expect(() => mainHandlers.get('native:subscribeOsActivity')!([''], signal)).toThrow()
      expect(() => mainHandlers.get('native:unsubscribeOsActivity')!([42], signal)).toThrow()
      expect(() => mainHandlers.get('native:subscribeOsStatus')!([''], signal)).toThrow()
      expect(() => mainHandlers.get('native:unsubscribeOsStatus')!([42], signal)).toThrow()

      await mainHandlers.get('native:subscribeOsActivity')!(['cbA'], signal)
      expect(nativeListeners.size).toBe(1)
      const batch = makeBatch('push01')
      nativeListeners.get('sub1')!(batch)
      await Promise.resolve()
      expect(parentCalls).toContainEqual(['cbA:batch', [batch]])

      // Same id replaces prior subscription and releases old disposer.
      await mainHandlers.get('native:subscribeOsActivity')!(['cbA'], signal)
      expect(disposers[0]).toHaveBeenCalledTimes(1)
      expect(nativeListeners.size).toBe(1)
      expect(nativeListeners.has('sub1')).toBe(false)

      await mainHandlers.get('native:unsubscribeOsActivity')!(['cbA'], signal)
      expect(disposers[1]).toHaveBeenCalledTimes(1)
      await mainHandlers.get('native:unsubscribeOsActivity')!(['cbA'], signal)
      expect(disposers[1]).toHaveBeenCalledTimes(1)

      await mainHandlers.get('native:subscribeOsStatus')!(['stA'], signal)
      const statusEvent = { platform: 'darwin', state: 'active' }
      ;(nativeListeners.get('status:3') as unknown as (s: typeof statusEvent) => void)(statusEvent)
      await Promise.resolve()
      expect(parentCalls).toContainEqual(['stA:status', [statusEvent]])
      await mainHandlers.get('native:subscribeOsStatus')!(['stA'], signal)
      expect(disposers[2]).toHaveBeenCalledTimes(1)
      await mainHandlers.get('native:unsubscribeOsStatus')!(['stA'], signal)
      expect(disposers[3]).toHaveBeenCalledTimes(1)

      expect(await mainHandlers.get('native:getOsObserverStatus')!([], signal)).toEqual({ platform: 'darwin', state: 'active' })
      expect(await mainHandlers.get('native:syncOsObserverState')!([{ enabled: true, disclosureAcked: true }], signal)).toEqual({
        platform: 'darwin', state: 'active',
      })
      expect(await mainHandlers.get('native:openOsPermissionSettings')!([], signal)).toEqual({ opened: true })

      // Multiple live subscriptions all released on binding.release() (detachHostResources).
      await mainHandlers.get('native:subscribeOsActivity')!(['cb1'], signal)
      await mainHandlers.get('native:subscribeOsActivity')!(['cb2'], signal)
      await mainHandlers.get('native:subscribeOsStatus')!(['st1'], signal)
      expect(nativeListeners.size).toBe(3)
      await binding.release()
      expect(nativeListeners.size).toBe(0)
      expect(disposers[4]).toHaveBeenCalledTimes(1)
      expect(disposers[5]).toHaveBeenCalledTimes(1)
      expect(disposers[6]).toHaveBeenCalledTimes(1)
      expect(mainHandlers.size).toBe(0)
    } finally {
      await binding.release()
    }
  })

  it('bare DesktopRuntime stubs return unsupported status and no-op disposer end-to-end over HostRpc without electron or uiohook', async () => {
    const { port1, port2 } = new MessageChannel()
    const [parent, child] = [port1, port2].map(port => new HostRpc({
      send: value => port.postMessage(value),
      listen: receive => { port.on('message', receive); return () => { port.off('message', receive) } },
    })) as [HostRpc, HostRpc]
    const bare = {
      platform: process.platform,
      locale: 'en',
      updates: { isPackaged: false, canDownload: false, currentVersion: '2.0.0', statePath: '/tmp/update' },
      schedule: () => async () => {},
      registerTrayItem: () => ({ refresh() {}, dispose() {} }),
    } as unknown as DesktopRuntime
    const binding = bindNativeRuntime(parent, bare)
    try {
      const runtime = createHostRuntime(child, runtimeSnapshot(bare))
      expect(await runtime.getOsObserverStatus!()).toEqual({ platform: process.platform, state: 'unsupported' })
      expect(await runtime.syncOsObserverState!({ enabled: true, disclosureAcked: true })).toEqual({
        platform: process.platform, state: 'unsupported',
      })
      expect(await runtime.openOsPermissionSettings!()).toEqual({
        opened: false, detail: '当前运行时不支持系统级权限设置跳转。',
      })
      const listener = vi.fn()
      const dispose = runtime.subscribeOsActivity!(listener)
      expect(dispose).toBeTypeOf('function')
      dispose()
      dispose()
      const statusDispose = runtime.subscribeOsStatus!(vi.fn())
      expect(statusDispose).toBeTypeOf('function')
      statusDispose()
      statusDispose()
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(listener).not.toHaveBeenCalled()
    } finally {
      await binding.release()
      parent.close()
      child.close()
      port1.close()
      port2.close()
    }
  })
})

describe('ElectronDesktopRuntime OsObserverRuntime integration (mocked electron and permissions)', () => {
  it('wires supervisor, utilityProcess.fork, 4 bridge methods, non-blocking prepareToQuit and awaited shell disposer stop', async () => {
    vi.resetModules()
    const children: FakeWorker[] = []
    // A11：第二个子进程的退出由显式 gate 控制，消除 5 ms vs 25 ms 实钟竞态（事件循环停顿 >25 ms 会假红）。
    let releaseSecondChildExit: (() => void) | undefined
    const forkSpy = vi.fn(() => {
      const index = children.length
      const child = new FakeWorker((msg, self) => {
        if (msg.type === 'stop' && index === 1) releaseSecondChildExit = () => self.emitExit(0)
        if (msg.type === 'stop' && index === 0) setTimeout(() => self.emitExit(0), 5)
      })
      children.push(child)
      return child
    })
    const isTrustedAccessibilityClient = vi.fn(() => true)
    const openExternal = vi.fn(async () => undefined)
    vi.doMock('electron', () => ({
      app: {
        getPath: () => '/tmp/huaanwork-os-observer-test',
        getName: () => 'HuaAnWork',
        isPackaged: false,
        on: () => {},
        off: () => {},
        once: () => {},
        removeListener: () => {},
      },
      BrowserWindow: class {},
      WebContentsView: class {},
      Tray: class {},
      Menu: { buildFromTemplate: vi.fn(() => ({})), setApplicationMenu: vi.fn() },
      dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn(), showSaveDialog: vi.fn() },
      nativeImage: { createFromPath: vi.fn(() => ({ isEmpty: () => true })), createFromNamedImage: vi.fn() },
      nativeTheme: { themeSource: 'system' },
      net: { fetch: vi.fn(), request: vi.fn() },
      Notification: class { static isSupported(): boolean { return false } },
      powerMonitor: { on: vi.fn(), off: vi.fn() },
      powerSaveBlocker: { start: vi.fn(() => 1), stop: vi.fn(), isStarted: vi.fn(() => false) },
      screen: { getAllDisplays: () => [], on: vi.fn(), off: vi.fn() },
      session: { defaultSession: { webRequest: { onBeforeSendHeaders: () => {} } }, fromPartition: () => ({ webRequest: { onBeforeSendHeaders: () => {} } }) },
      shell: { openExternal },
      systemPreferences: { isTrustedAccessibilityClient },
      utilityProcess: { fork: forkSpy },
    }))
    const probePermissions = vi.fn(() => ({ supported: true, tccGranted: true }))
    const openPermissionSettings = vi.fn(async () => ({ opened: true }))
    vi.doMock('../../src/os-observer/permissions.ts', () => ({
      probeOsPermissions: probePermissions,
      openOsPermissionSettings: openPermissionSettings,
      WINDOWS_UIPI_NOTE: 'UIPI note',
    }))

    const { ElectronDesktopRuntime } = await import('../../src/electron-runtime.ts')
    const runtime = new ElectronDesktopRuntime(async () => {})

    expect(await runtime.getOsObserverStatus()).toEqual({ platform: process.platform, state: 'disabled' })

    const status = await runtime.syncOsObserverState({ enabled: true, disclosureAcked: true })
    expect(status).toEqual({ platform: process.platform, state: 'active' })
    expect(forkSpy).toHaveBeenCalledTimes(1)
    expect(forkSpy).toHaveBeenCalledWith(
      resolveOsObserverWorkerPath(),
      [],
      { serviceName: 'huaanwork-os-observer' },
    )
    expect(probePermissions).toHaveBeenCalled()

    // Subscription wrapper semantics: independent dispose, idempotent dispose, only active listeners notified.
    const batch = makeBatch('1234567890ab')
    const l1 = vi.fn()
    const l2 = vi.fn()
    const off1 = runtime.subscribeOsActivity(l1)
    runtime.subscribeOsActivity(l2)
    off1()
    off1()
    children[0]!.emitMessage({ type: 'batch', batch })
    expect(l1).not.toHaveBeenCalled()
    expect(l2).toHaveBeenCalledWith(batch)
    l2.mockClear()

    // prepareToQuit is synchronous void and enqueues non-blocking stop without waiting for child exit.
    const prepResult: unknown = runtime.prepareToQuit()
    expect(prepResult).toBeUndefined()
    await vi.waitFor(() => {
      expect(children[0]!.posted.at(-1)).toEqual({ type: 'stop' })
    })
    await new Promise(resolve => setTimeout(resolve, 20))
    expect(children[0]!.kill).not.toHaveBeenCalled()
    expect((await runtime.getOsObserverStatus()).state).toBe('disabled')

    // A9：prepareToQuit 后 quitting 闩永久生效，syncOsObserverState 防御性返回当前状态且不再 fork
    // （生产不可达：prepareToQuit 同 tick app.exit；此处显式证明守卫生效）。
    const guarded = await runtime.syncOsObserverState({ enabled: true, disclosureAcked: true })
    expect(guarded).toEqual({ platform: process.platform, state: 'disabled' })
    expect(forkSpy).toHaveBeenCalledTimes(1)

    // 用全新 runtime 验证 shell disposer awaits 子进程退出（1 s 退出预算内）；
    // 退出时机由显式 gate 控制，证明停机预算内未结算（A11：无实钟竞态、不削弱断言语义）。
    const runtime2 = new ElectronDesktopRuntime(async () => {})
    await runtime2.syncOsObserverState({ enabled: true, disclosureAcked: true })
    expect(forkSpy).toHaveBeenCalledTimes(2)
    const spec = {
      url: 'http://127.0.0.1:43123/',
      mode: 'compatibility',
      readThemeSource: () => 'system',
      readLocalePreference: () => undefined,
      requestQuit: () => {},
      requestModeChange: async () => {},
    } as unknown as DesktopShellSpec
    const dispose = runtime2.schedule(spec)
    const startedAt = Date.now()
    let settled = false
    const disposePromise = dispose().then(() => { settled = true })
    await vi.waitFor(() => {
      expect(children[1]!.posted.at(-1)).toEqual({ type: 'stop' })
    })
    // 子进程尚未退出：disposer 绝不能提前假报完成。
    expect(settled).toBe(false)
    expect(releaseSecondChildExit).toBeDefined()
    releaseSecondChildExit!()
    await disposePromise
    expect(settled).toBe(true)
    const elapsed = Date.now() - startedAt
    expect(elapsed).toBeLessThan(1_000)
    expect(children[1]!.kill).not.toHaveBeenCalled()
    expect(await runtime2.getOsObserverStatus()).toEqual({ platform: process.platform, state: 'disabled' })
    expect(await runtime.openOsPermissionSettings()).toEqual({ opened: true })
    expect(openPermissionSettings).toHaveBeenCalledTimes(1)
  })

  it('prepareToQuit catches bounded stop() rejection (no unhandled fire-and-forget) and stops reporting active', async () => {
    // Static pin anchored to prepareToQuit method body, plus behavioral check with wedged worker.
    const runtimeSource = readSource('electron-runtime.ts')
    const prepIdx = runtimeSource.indexOf('prepareToQuit(): void {')
    expect(prepIdx).toBeGreaterThanOrEqual(0)
    let depth = 0
    const braceStart = runtimeSource.indexOf('{', prepIdx)
    let body = ''
    for (let i = braceStart; i < runtimeSource.length; i += 1) {
      if (runtimeSource[i] === '{') depth += 1
      else if (runtimeSource[i] === '}') {
        depth -= 1
        if (depth === 0) { body = runtimeSource.slice(braceStart, i + 1); break }
      }
    }
    expect(body).toContain('this.osObserverSupervisor.stop(150)')
    expect(body).toContain('.catch(')

    vi.resetModules()
    vi.useFakeTimers()
    let child!: FakeWorker
    const forkSpy = vi.fn(() => {
      child = new FakeWorker() // ready on start, ignores stop, never exits on kill
      child.kill.mockImplementation(() => true)
      return child
    })
    const errorLog = vi.fn()
    vi.doMock('electron', () => ({
      app: {
        getPath: () => '/tmp/huaanwork-os-observer-test',
        getName: () => 'HuaAnWork',
        isPackaged: false,
        on: () => {}, off: () => {}, once: () => {}, removeListener: () => {},
      },
      BrowserWindow: class {}, WebContentsView: class {}, Tray: class {},
      Menu: { buildFromTemplate: vi.fn(() => ({})), setApplicationMenu: vi.fn() },
      dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn(), showSaveDialog: vi.fn() },
      nativeImage: { createFromPath: vi.fn(() => ({ isEmpty: () => true })), createFromNamedImage: vi.fn() },
      nativeTheme: { themeSource: 'system' },
      net: { fetch: vi.fn(), request: vi.fn() },
      Notification: class { static isSupported(): boolean { return false } },
      powerMonitor: { on: vi.fn(), off: vi.fn() },
      powerSaveBlocker: { start: vi.fn(() => 1), stop: vi.fn(), isStarted: vi.fn(() => false) },
      screen: { getAllDisplays: () => [], on: vi.fn(), off: vi.fn() },
      session: { defaultSession: { webRequest: { onBeforeSendHeaders: () => {} } }, fromPartition: () => ({ webRequest: { onBeforeSendHeaders: () => {} } }) },
      shell: { openExternal: vi.fn(async () => undefined) },
      systemPreferences: { isTrustedAccessibilityClient: () => true },
      utilityProcess: { fork: forkSpy },
    }))
    vi.doMock('../../src/os-observer/permissions.ts', () => ({
      probeOsPermissions: vi.fn(() => ({ supported: true, tccGranted: true })),
      openOsPermissionSettings: vi.fn(async () => ({ opened: true })),
      WINDOWS_UIPI_NOTE: 'UIPI note',
    }))
    const logger = {
      error: errorLog,
      errorCause: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      debug: vi.fn(),
    }
    const { ElectronDesktopRuntime } = await import('../../src/electron-runtime.ts')
    const runtime = new ElectronDesktopRuntime(async () => {}, () => {}, logger as never)

    const active = await runtime.syncOsObserverState({ enabled: true, disclosureAcked: true })
    expect(active.state).toBe('active')

    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', onUnhandled)
    try {
      const r = runtime.prepareToQuit()
      expect(r).toBeUndefined()
      expect((await runtime.getOsObserverStatus()).state).not.toBe('active')
      await vi.advanceTimersByTimeAsync(200)
      await Promise.resolve()
      expect(errorLog).toHaveBeenCalled()
      expect(String(errorLog.mock.calls[0]![0]).length).toBeLessThan(400)
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
      // Reap child so nothing leaks past test end.
      child.emitExit(0)
    }
  })

  it('K3-I1 darwin reactivation debounces permission recheck, forks worker automatically, notifies status subscribers, and disarms cleanly', async () => {
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
    Object.defineProperty(process, 'platform', { value: 'darwin', configurable: true })
    vi.resetModules()
    vi.useFakeTimers()
    const appListeners = new Map<string, Set<() => void>>()
    const appOn = vi.fn((event: string, listener: () => void) => {
      const set = appListeners.get(event) ?? new Set<() => void>()
      appListeners.set(event, set)
      set.add(listener)
    })
    const appOff = vi.fn((event: string, listener: () => void) => {
      appListeners.get(event)?.delete(listener)
    })
    const emitApp = (event: string): void => {
      for (const listener of [...(appListeners.get(event) ?? [])]) listener()
    }
    let granted = false
    const children: FakeWorker[] = []
    const forkSpy = vi.fn(() => {
      const child = new FakeWorker()
      children.push(child)
      return child
    })
    const probePermissions = vi.fn(() => ({
      supported: true,
      tccGranted: granted,
      ...(!granted ? { detail: 'need TCC' } : {}),
    }))

    try {
      vi.doMock('electron', () => ({
        app: {
          getPath: () => '/tmp/huaanwork-os-observer-test',
          getName: () => 'HuaAnWork',
          isPackaged: false,
          on: appOn,
          off: appOff,
          once: () => {},
          removeListener: () => {},
        },
        BrowserWindow: class {}, WebContentsView: class {}, Tray: class {},
        Menu: { buildFromTemplate: vi.fn(() => ({})), setApplicationMenu: vi.fn() },
        dialog: { showOpenDialog: vi.fn(), showMessageBox: vi.fn(), showSaveDialog: vi.fn() },
        nativeImage: { createFromPath: vi.fn(() => ({ isEmpty: () => true })), createFromNamedImage: vi.fn() },
        nativeTheme: { themeSource: 'system' },
        net: { fetch: vi.fn(), request: vi.fn() },
        Notification: class { static isSupported(): boolean { return false } },
        powerMonitor: { on: vi.fn(), off: vi.fn() },
        powerSaveBlocker: { start: vi.fn(() => 1), stop: vi.fn(), isStarted: vi.fn(() => false) },
        screen: { getAllDisplays: () => [], on: vi.fn(), off: vi.fn() },
        session: { defaultSession: { webRequest: { onBeforeSendHeaders: () => {} } }, fromPartition: () => ({ webRequest: { onBeforeSendHeaders: () => {} } }) },
        shell: { openExternal: vi.fn(async () => undefined) },
        systemPreferences: { isTrustedAccessibilityClient: () => granted },
        utilityProcess: { fork: forkSpy },
      }))
      vi.doMock('../../src/os-observer/permissions.ts', () => ({
        probeOsPermissions: probePermissions,
        openOsPermissionSettings: vi.fn(async () => ({ opened: true })),
        WINDOWS_UIPI_NOTE: 'UIPI note',
      }))

      const { ElectronDesktopRuntime } = await import('../../src/electron-runtime.ts')
      const runtime = new ElectronDesktopRuntime(async () => {})
      const statusListener = vi.fn()
      const offStatus = runtime.subscribeOsStatus(statusListener)

      // 初始未授权进入 permission-required，懒挂载两个重新激活监听。
      expect(await runtime.syncOsObserverState({ enabled: true, disclosureAcked: true })).toEqual({
        platform: 'darwin',
        state: 'permission-required',
        detail: 'need TCC',
      })
      expect(forkSpy).not.toHaveBeenCalled()
      expect(appListeners.get('did-become-active')?.size).toBe(1)
      expect(appListeners.get('browser-window-focus')?.size).toBe(1)
      expect(probePermissions).toHaveBeenCalledTimes(1)

      // 模拟用户在系统设置完成授权并切回应用：did-become-active 与 browser-window-focus 合并去抖。
      granted = true
      emitApp('did-become-active')
      emitApp('browser-window-focus')
      await vi.advanceTimersByTimeAsync(249)
      expect(forkSpy).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await Promise.resolve()

      expect(probePermissions).toHaveBeenCalledTimes(3)
      expect(forkSpy).toHaveBeenCalledTimes(1)
      expect(await runtime.getOsObserverStatus()).toEqual({ platform: 'darwin', state: 'active' })
      expect(statusListener).toHaveBeenCalledTimes(1)
      expect(statusListener).toHaveBeenCalledWith({ platform: 'darwin', state: 'active' })
      // 翻转为 active 后已摘除监听，后续激活不再复查。
      expect(appListeners.get('did-become-active')?.size ?? 0).toBe(0)
      expect(appListeners.get('browser-window-focus')?.size ?? 0).toBe(0)
      emitApp('did-become-active')
      await vi.advanceTimersByTimeAsync(300)
      expect(probePermissions).toHaveBeenCalledTimes(3)
      offStatus()

      // prepareToQuit 必须取消在途去抖定时器且绝不 fork。
      const runtime2 = new ElectronDesktopRuntime(async () => {})
      granted = false
      expect((await runtime2.syncOsObserverState({ enabled: true, disclosureAcked: true })).state).toBe('permission-required')
      granted = true
      emitApp('did-become-active')
      runtime2.prepareToQuit()
      await vi.advanceTimersByTimeAsync(500)
      expect(forkSpy).toHaveBeenCalledTimes(1)
      expect(appListeners.get('did-become-active')?.size ?? 0).toBe(0)
      expect(appListeners.get('browser-window-focus')?.size ?? 0).toBe(0)
      for (const child of children) child.emitExit(0)
    } finally {
      if (originalPlatform) Object.defineProperty(process, 'platform', originalPlatform)
      vi.useRealTimers()
    }
  })
})

describe('OS observer headless and native-hook boundary invariants', () => {
  it('never imports electron in pure modules, never imports permissions from Host/supervisor, and never touches uiohook-napi', () => {
    const entries = readdirSync(osObserverDir).filter(name => !name.startsWith('.')).sort()
    expect(entries).toEqual([
      'app-id.ts',
      'foreground-window.ts',
      'os-observer-worker.ts',
      'permissions.ts',
      'protocol.ts',
      'sanitizer.ts',
      'supervisor.ts',
      'worker-paths.ts',
    ])

    const pureModules = [
      'os-observer/app-id.ts',
      'os-observer/worker-paths.ts',
      'os-observer/protocol.ts',
      'os-observer/foreground-window.ts',
      'os-observer/sanitizer.ts',
      'os-observer/supervisor.ts',
      'host-runtime-bridge.ts',
    ]
    for (const rel of pureModules) {
      const source = readSource(rel)
      expect(source, rel).not.toMatch(/from\s+['"]electron['"]/)
      expect(source, rel).not.toMatch(/import\s*\(\s*['"]electron['"]/)
      expect(source, rel).not.toMatch(/require\(\s*['"]electron['"]\s*\)/)
      expect(source, rel).not.toContain('permissions.ts')
      expect(source, rel).not.toContain('uiohook-napi')
    }

    // The utilityProcess worker entry is the sole uiohook-napi consumer; it must stay free of
    // static electron/permissions imports and load uiohook-napi lazily only inside start().
    const workerSource = readSource('os-observer/os-observer-worker.ts')
    expect(workerSource).not.toMatch(/from\s+['"]electron['"]/)
    expect(workerSource).not.toMatch(/require\(\s*['"]electron['"]\s*\)/)
    expect(workerSource).not.toContain('permissions.ts')
    expect(workerSource).not.toMatch(/from\s+['"]uiohook-napi['"]/)
    expect(workerSource).not.toMatch(/require\(\s*['"]uiohook-napi['"]\s*\)/)
    expect(workerSource).toContain("await import('uiohook-napi')")

    // koffi is only used by foreground-window (lazy createRequire) and permissions (lazy preflight);
    // pure logic/lifecycle modules never touch it, and foreground-window has no static koffi import.
    for (const rel of [
      'os-observer/worker-paths.ts',
      'os-observer/protocol.ts',
      'os-observer/sanitizer.ts',
      'os-observer/supervisor.ts',
    ]) {
      expect(readSource(rel)).not.toMatch(/['"]koffi['"]/)
    }
    expect(readSource('os-observer/foreground-window.ts')).not.toMatch(/from\s+['"]koffi['"]/)
    expect(readSource('os-observer/foreground-window.ts')).not.toMatch(/(?<!typeof\s)\bimport\s*\(\s*['"]koffi['"]/)
    expect(readSource('os-observer/app-id.ts')).not.toContain('koffi')
    expect(readSource('os-observer/app-id.ts')).not.toMatch(/from\s+['"]electron['"]/)
    // Never spawn osascript or shell commands for foreground inspection.
    expect(readSource('os-observer/foreground-window.ts')).not.toContain('node:child_process')

    // No Host module or task file loads uiohook-napi.
    const skillDiscoveryDir = join(srcRoot, 'huaanwork-host', 'skill-discovery')
    for (const file of readdirSync(skillDiscoveryDir).filter(name => name.endsWith('.ts'))) {
      expect(readFileSync(join(skillDiscoveryDir, file), 'utf8'), file).not.toContain('uiohook-napi')
    }
    const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>
      devDependencies?: Record<string, string>
    }
    // uiohook-napi is an external runtime dependency used solely by the isolated utilityProcess worker;
    // pure modules, Host/skill-discovery code, and permissions.ts must never reference it.
    expect(manifest.dependencies?.['uiohook-napi']).toBeDefined()
    expect(manifest.devDependencies?.['uiohook-napi']).toBeUndefined()
    expect(readSource('os-observer/permissions.ts')).not.toContain('uiohook-napi')
  })

  it('imports Host bridge and all skill-discovery Host modules in plain headless Node without electron hooks', async () => {
    const modules = [
      '../../src/host-runtime-bridge.ts',
      '../../src/os-observer/app-id.ts',
      '../../src/os-observer/supervisor.ts',
      '../../src/os-observer/sanitizer.ts',
      '../../src/os-observer/foreground-window.ts',
      '../../src/os-observer/worker-paths.ts',
      '../../src/os-observer/protocol.ts',
      '../../src/huaanwork-host/skill-discovery/types.ts',
      '../../src/huaanwork-host/skill-discovery/activity.ts',
      '../../src/huaanwork-host/skill-discovery/collector.ts',
    ]
    for (const specifier of modules) {
      const mod = await import(specifier)
      expect(mod, specifier).toBeDefined()
    }
  })
})
