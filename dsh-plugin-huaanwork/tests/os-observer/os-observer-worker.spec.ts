import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveOsAppId } from '../../src/os-observer/app-id.ts'
import type { WorkerInboundMessage, WorkerOutboundMessage } from '../../src/os-observer/protocol.ts'

type ParentListener = (ev: { data: unknown }) => void
type ProbeResult =
  | { kind: 'ok'; pid: number; appName: string; title: string }
  | { kind: 'unavailable' }
  | { kind: 'uipi-skipped' }

function installWorkerHarness(options: {
  startError?: Error
  queryResult?: ProbeResult
  queryResults?: ProbeResult[]
  queryFn?: () => ProbeResult
} = {}) {
  const outbound: WorkerOutboundMessage[] = []
  const inboundListeners: ParentListener[] = []
  const order: string[] = []
  const exitCodes: number[] = []
  const handlers = new Map<string, (ev: Record<string, unknown>) => void>()
  const probeDispose = vi.fn()
  const uioStop = vi.fn(() => { order.push('uIOhook.stop') })
  const uioStart = vi.fn(() => {
    order.push('uIOhook.start')
    if (options.startError) throw options.startError
  })
  let probeCallIndex = 0
  const defaultResult: ProbeResult = { kind: 'ok', pid: 777, appName: 'TextEdit', title: 't13a-pin' }
  const query = vi.fn((): ProbeResult => {
    if (options.queryFn) return options.queryFn()
    if (options.queryResults && options.queryResults.length > 0) {
      const result = options.queryResults[Math.min(probeCallIndex, options.queryResults.length - 1)] ?? defaultResult
      probeCallIndex += 1
      return result
    }
    return options.queryResult ?? defaultResult
  })

  const fakePort = {
    on(event: string, listener: ParentListener): void {
      if (event === 'message') inboundListeners.push(listener)
    },
    postMessage(msg: WorkerOutboundMessage): void {
      order.push(`post:${msg.type}`)
      outbound.push(msg)
    },
  }

  const processWithPort = process as unknown as Record<string, unknown>
  const previousPort = processWithPort['parentPort']
  processWithPort['parentPort'] = fakePort

  const exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    exitCodes.push(code ?? 0)
    order.push(`exit:${String(code ?? 0)}`)
    return undefined as never
  }) as typeof process.exit)

  vi.doMock('uiohook-napi', () => ({
    uIOhook: {
      on: (event: string, cb: (ev: Record<string, unknown>) => void) => {
        handlers.set(event, cb)
      },
      start: uioStart,
      stop: uioStop,
    },
    UiohookKey: {
      Tab: 0x000F, C: 0x002E, V: 0x0016, S: 0x001F, F: 0x0021,
      // 纯修饰键常量（与 uiohook-napi dist/index.d.ts 一致），A1 回归载体。
      CapsLock: 58, Ctrl: 29, CtrlRight: 3613, Alt: 56, AltRight: 3640,
      Shift: 42, ShiftRight: 54, Meta: 3675, MetaRight: 3676,
    },
  }))
  vi.doMock('../../src/os-observer/foreground-window.ts', () => ({
    createForegroundWindowProbe: () => ({
      query,
      dispose: probeDispose,
    }),
  }))

  const send = (msg: WorkerInboundMessage): void => {
    for (const listener of [...inboundListeners]) listener({ data: msg })
  }

  const cleanup = async (): Promise<void> => {
    await Promise.resolve()
    exitSpy.mockRestore()
    if (previousPort === undefined) delete processWithPort['parentPort']
    else processWithPort['parentPort'] = previousPort
    vi.doUnmock('uiohook-napi')
    vi.doUnmock('../../src/os-observer/foreground-window.ts')
    vi.resetModules()
  }

  return { outbound, order, exitCodes, handlers, uioStart, uioStop, probeDispose, query, send, cleanup }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  const processWithPort = process as unknown as Record<string, unknown>
  delete processWithPort['parentPort']
})

/** 临时改写 process.platform（configurable），用于在 darwin CI 上模拟 win32 AltGr 行为。 */
function withPlatform<T>(platform: NodeJS.Platform, fn: () => T): T {
  const original = Object.getOwnPropertyDescriptor(process, 'platform')!
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  try {
    return fn()
  } finally {
    Object.defineProperty(process, 'platform', original)
  }
}

function eventsOf(outbound: WorkerOutboundMessage[]): Array<Record<string, unknown>> {
  return outbound
    .filter((msg): msg is Extract<WorkerOutboundMessage, { type: 'batch' }> => msg.type === 'batch')
    .flatMap(msg => msg.batch.events as unknown as Array<Record<string, unknown>>)
}

describe('os-observer-worker native start confirmation and stop protocol', () => {
  it('posts ready only after uIOhook.start() completes native start, and never loads uiohook before start message', async () => {
    const harness = installWorkerHarness()
    try {
      await import('../../src/os-observer/os-observer-worker.ts')
      expect(harness.uioStart).not.toHaveBeenCalled()
      expect(harness.outbound).toEqual([])

      harness.send({ type: 'start', selfPid: 4321 })
      await vi.waitFor(() => {
        expect(harness.outbound).toContainEqual({ type: 'ready' })
      })
      expect(harness.uioStart).toHaveBeenCalledTimes(1)
      expect(harness.order).toEqual(['uIOhook.start', 'post:ready'])
    } finally {
      await harness.cleanup()
    }
  })

  it('does not post ready when uIOhook.start() throws; posts bounded error message and exits 1 with probe cleanup', async () => {
    const harness = installWorkerHarness({
      startError: new Error('UIOHOOK_ERROR_AXAPI_DISABLED: Failed to enable access for assistive devices.'),
    })
    try {
      await import('../../src/os-observer/os-observer-worker.ts')
      harness.send({ type: 'start', selfPid: 4321 })
      await vi.waitFor(() => {
        expect(harness.exitCodes).toEqual([1])
      })

      expect(harness.outbound).toHaveLength(1)
      expect(harness.outbound[0]).toEqual({
        type: 'error',
        message: 'UIOHOOK_ERROR_AXAPI_DISABLED: Failed to enable access for assistive devices.',
      })
      expect(harness.order).toEqual(['uIOhook.start', 'post:error', 'exit:1'])
      expect(harness.probeDispose).toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('stops uIOhook and exits 0 on stop message after native start', async () => {
    const harness = installWorkerHarness()
    try {
      await import('../../src/os-observer/os-observer-worker.ts')
      harness.send({ type: 'start', selfPid: 4321 })
      await vi.waitFor(() => {
        expect(harness.outbound).toContainEqual({ type: 'ready' })
      })
      harness.order.length = 0

      harness.send({ type: 'stop' })
      expect(harness.uioStop).toHaveBeenCalledTimes(1)
      expect(harness.exitCodes).toEqual([0])
      expect(harness.order).toEqual(['uIOhook.stop', 'exit:0'])
      expect(harness.probeDispose).toHaveBeenCalled()
    } finally {
      await harness.cleanup()
    }
  })

  it('emits bounded probe-health false only after persistent unavailable probes and recovers on ok/uipi-skipped', async () => {
    let result: ProbeResult = { kind: 'unavailable' }
    const harness = installWorkerHarness({ queryFn: () => result })
    try {
      await import('../../src/os-observer/os-observer-worker.ts')
      harness.send({ type: 'start', selfPid: 4321 })
      await vi.waitFor(() => {
        expect(harness.outbound).toContainEqual({ type: 'ready' })
      })
      const click = harness.handlers.get('click')!
      const health = () => harness.outbound.filter((msg): msg is Extract<WorkerOutboundMessage, { type: 'probe-health' }> => msg.type === 'probe-health')

      click({ button: 1, clicks: 1 })
      click({ button: 1, clicks: 1 })
      expect(health()).toEqual([])
      click({ button: 1, clicks: 1 })
      expect(health()).toEqual([{ type: 'probe-health', available: false }])
      // 持续不可用不重复发送（有界信号）。
      click({ button: 1, clicks: 1 })
      click({ button: 1, clicks: 1 })
      expect(health()).toEqual([{ type: 'probe-health', available: false }])

      // 恢复：uipi-skipped 亦代表探针本身可用；随后 ok 不重复上报 true。
      result = { kind: 'uipi-skipped' }
      click({ button: 1, clicks: 1 })
      expect(health()).toEqual([
        { type: 'probe-health', available: false },
        { type: 'probe-health', available: true },
      ])
      result = { kind: 'ok', pid: 777, appName: 'TextEdit', title: 'doc.md' }
      click({ button: 1, clicks: 1 })
      // 自己的前台窗口仍计入探针健康（available=true），但绝不产出事件。
      result = { kind: 'ok', pid: 4321, appName: 'HuaAnWork', title: 'self' }
      click({ button: 1, clicks: 1 })
      expect(health()).toHaveLength(2)

      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('derives shared non-collapsing localized app IDs and app:<id> actions in emitted events', async () => {
    const harness = installWorkerHarness({
      queryResult: { kind: 'ok', pid: 777, appName: '文本编辑', title: '季度报告.txt' },
    })
    try {
      await import('../../src/os-observer/os-observer-worker.ts')
      harness.send({ type: 'start', selfPid: 4321 })
      await vi.waitFor(() => {
        expect(harness.outbound).toContainEqual({ type: 'ready' })
      })
      const click = harness.handlers.get('click')!
      // 第一次 click 产生 app 动作 + click 两条事件；共 63 次点击达到 64 事件批量阈值同步 flush。
      for (let i = 0; i < 63; i += 1) click({ button: 1, clicks: 1 })
      const batchMessage = harness.outbound.find(
        (msg): msg is Extract<WorkerOutboundMessage, { type: 'batch' }> => msg.type === 'batch',
      )
      expect(batchMessage).toBeDefined()
      const events = batchMessage!.batch.events
      expect(events).toHaveLength(64)
      const expectedId = deriveOsAppId('文本编辑')
      expect(expectedId).toBe('app-65d1c37c27e5')
      expect(expectedId).not.toBe(deriveOsAppId('备忘录'))
      for (const event of events) {
        expect(event.appId).toBe(expectedId)
        expect(event.appId).not.toBe('app')
        expect(event.action.endsWith(':')).toBe(false)
        expect(event.action).not.toBe('app:-')
      }
      expect(events[0]!.action).toBe(`app:${expectedId}`)
      expect(events[0]!.windowTitle).toBe('季度报告.txt')
      expect(events.slice(1).every(event => event.action === 'os:click')).toBe(true)
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })
})

describe('os-observer-worker keyboard semantics, burst attribution and stop discard (A1/A2/A3/A7/A10)', () => {
  const workerPath = '../../src/os-observer/os-observer-worker.ts'
  const okWindow = { kind: 'ok' as const, pid: 777, appName: 'TextEdit', title: 'doc.txt' }

  async function startReady(harness: ReturnType<typeof installWorkerHarness>): Promise<void> {
    await import(workerPath)
    harness.send({ type: 'start', selfPid: 4321 })
    await vi.waitFor(() => {
      expect(harness.outbound).toContainEqual({ type: 'ready' })
    })
  }

  it('A1 positive: a single Cmd+C yields only os:copy, never a spurious os:shortcut:mod+<Meta keycode>', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      keydown({ keycode: 3675, metaKey: true }) // Meta 自身
      keydown({ keycode: 0x002E, metaKey: true }) // C
      await vi.advanceTimersByTimeAsync(2_000)
      const actions = eventsOf(harness.outbound).map(e => e['action'])
      expect(actions).toContain('os:copy')
      expect(actions.some(a => String(a).startsWith('os:shortcut:'))).toBe(false)
      expect(actions).not.toContain('os:shortcut:mod+3675')
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A1 negative: bare modifier keydowns produce zero events and zero typing burst', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      for (const keycode of [58, 29, 3613, 56, 3640, 42, 54, 3675, 3676]) {
        keydown({ keycode, metaKey: true, ctrlKey: true, altKey: true, shiftKey: true })
      }
      await vi.advanceTimersByTimeAsync(2_000)
      expect(eventsOf(harness.outbound)).toEqual([])
      // 纯修饰键既不产 shortcut 也不计入突发：起点快照查询从未发生。
      expect(harness.query).not.toHaveBeenCalled()
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A2 positive: win32 AltGr (Ctrl+Alt, no Meta) is character input — burst, not shortcut/switch-app', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      withPlatform('win32', () => {
        keydown({ keycode: 0x002E, ctrlKey: true, altKey: true }) // AltGr+C（国际布局普通字符）
        keydown({ keycode: 0x000F, ctrlKey: true, altKey: true }) // AltGr+Tab 不得误判 os:switch-app
      })
      await vi.advanceTimersByTimeAsync(2_000)
      const actions = eventsOf(harness.outbound).map(e => e['action'])
      expect(actions.some(a => String(a).startsWith('os:shortcut:'))).toBe(false)
      expect(actions).not.toContain('os:copy')
      expect(actions).not.toContain('os:switch-app')
      expect(actions).toContain('os:typing-burst:short')
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A2 negative: darwin Ctrl+Alt+key remains a legitimate shortcut (behavior unchanged)', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      withPlatform('darwin', () => {
        keydown({ keycode: 0x002E, ctrlKey: true, altKey: true }) // Ctrl+Alt+C → os:copy
        keydown({ keycode: 0x000F, ctrlKey: true, altKey: true }) // Ctrl+Alt+Tab → os:switch-app
      })
      await vi.advanceTimersByTimeAsync(2_000)
      const actions = eventsOf(harness.outbound).map(e => e['action'])
      expect(actions).toContain('os:copy')
      expect(actions).toContain('os:switch-app')
      expect(actions.some(a => String(a).startsWith('os:typing-burst:'))).toBe(false)
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A3 positive: a burst started in window A stays attributed to A even after focus switches to B', async () => {
    let current: ProbeResult = { kind: 'ok', pid: 777, appName: 'TextEdit', title: 'doc.txt' }
    const harness = installWorkerHarness({ queryFn: () => current })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      keydown({ keycode: 0x002E })
      keydown({ keycode: 0x002E })
      // 起点已捕获 A；随后焦点切到 B。
      current = { kind: 'ok', pid: 888, appName: 'Slack', title: 'general' }
      await vi.advanceTimersByTimeAsync(2_000)
      const events = eventsOf(harness.outbound)
      expect(events.length).toBeGreaterThan(0)
      for (const e of events) expect(e['appId']).toBe(deriveOsAppId('TextEdit'))
      expect(events.some(e => e['appId'] === deriveOsAppId('Slack'))).toBe(false)
      // 起点只查询一次；flush 绝不以新焦点补查询。
      expect(harness.query).toHaveBeenCalledTimes(1)
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A3 negative: a burst started in a sensitive window is suppressed for the whole segment', async () => {
    const harness = installWorkerHarness({
      queryResult: { kind: 'ok', pid: 777, appName: '1Password 7', title: 'vault' },
    })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      for (let i = 0; i < 5; i += 1) keydown({ keycode: 0x002E })
      await vi.advanceTimersByTimeAsync(2_000)
      expect(eventsOf(harness.outbound)).toEqual([])
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A3 negative: an unavailable burst start yields zero events and never pollutes probe-health', async () => {
    const harness = installWorkerHarness({ queryResult: { kind: 'unavailable' } })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      // 三段独立突发：若 flush 走实时查询健康计数，第 3 段会冒出 probe-health false。
      for (let burst = 0; burst < 3; burst += 1) {
        keydown({ keycode: 0x002E })
        await vi.advanceTimersByTimeAsync(2_000)
      }
      expect(eventsOf(harness.outbound)).toEqual([])
      expect(harness.outbound.some(m => m.type === 'probe-health')).toBe(false)
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A10: keydown shortcut mapping covers copy/paste/save/find and generic mod+keycode', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      keydown({ keycode: 0x002E, metaKey: true }) // C
      keydown({ keycode: 0x0016, metaKey: true }) // V
      keydown({ keycode: 0x001F, metaKey: true }) // S
      keydown({ keycode: 0x0021, metaKey: true }) // F
      keydown({ keycode: 0x0032, metaKey: true }) // 未知键 → os:shortcut:mod+50
      await vi.advanceTimersByTimeAsync(2_000)
      const actions = eventsOf(harness.outbound).map(e => e['action'])
      expect(actions).toContain('os:copy')
      expect(actions).toContain('os:paste')
      expect(actions).toContain('os:save')
      expect(actions).toContain('os:find')
      expect(actions).toContain('os:shortcut:mod+50')
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A10: typing burst buckets short(<8)/medium(<32)/long(>=32) at the 1200 ms boundary', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      const burst = async (count: number): Promise<string[]> => {
        for (let i = 0; i < count; i += 1) keydown({ keycode: 0x002E })
        await vi.advanceTimersByTimeAsync(2_000)
        const actions = eventsOf(harness.outbound).map(e => String(e['action']))
        harness.outbound.length = 0
        return actions
      }
      expect(await burst(7)).toContain('os:typing-burst:short')
      expect(await burst(8)).toContain('os:typing-burst:medium')
      expect(await burst(31)).toContain('os:typing-burst:medium')
      expect(await burst(32)).toContain('os:typing-burst:long')
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A10: >=12 px displacement emits os:drag and suppresses the trailing click; wheel is throttled', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const mousedown = harness.handlers.get('mousedown')!
      const mouseup = harness.handlers.get('mouseup')!
      const click = harness.handlers.get('click')!
      const wheel = harness.handlers.get('wheel')!
      mousedown({ x: 0, y: 0 })
      mouseup({ x: 20, y: 0 }) // 20 px >= 12 → drag
      click({ button: 1, clicks: 1 }) // 250 ms 抑制窗内 → 丢弃
      wheel({})
      wheel({}) // 500 ms 节流 → 第二次丢弃
      await vi.advanceTimersByTimeAsync(2_000)
      const actions = eventsOf(harness.outbound).map(e => e['action'])
      expect(actions).toContain('os:drag')
      expect(actions).not.toContain('os:click')
      expect(actions.filter(a => a === 'os:scroll')).toHaveLength(1)
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })

  it('A7: stop discards a pending typing burst without leaking a batch or querying the probe', async () => {
    const harness = installWorkerHarness({ queryResult: okWindow })
    try {
      await startReady(harness)
      const click = harness.handlers.get('click')!
      const keydown = harness.handlers.get('keydown')!
      // 预填 63 条事件（首击 app+click=2，再 61 击=61），使缓冲逼近 64 阈值但未触发批量。
      for (let i = 0; i < 62; i += 1) click({ button: 1, clicks: 1 })
      expect(eventsOf(harness.outbound)).toEqual([])
      keydown({ keycode: 0x002E }) // 装填一段未结算突发
      const queriesBeforeStop = harness.query.mock.calls.length
      harness.order.length = 0
      harness.send({ type: 'stop' })
      // 停机不得 flush：否则第 64 条事件会同步触发批量泄漏；且不得再做前景探测。
      expect(eventsOf(harness.outbound)).toEqual([])
      expect(harness.query.mock.calls.length).toBe(queriesBeforeStop)
      expect(harness.order).toEqual(['uIOhook.stop', 'exit:0'])
    } finally {
      await harness.cleanup()
    }
  })

  it('R6: mousedown flushes an active typing burst so a 1-11 px jitter click into a sensitive app cannot extend the old window burst', async () => {
    let current: ProbeResult = { kind: 'ok', pid: 777, appName: 'TextEdit', title: 'doc.txt' }
    const harness = installWorkerHarness({ queryFn: () => current })
    try {
      await startReady(harness)
      vi.useFakeTimers()
      const keydown = harness.handlers.get('keydown')!
      const mousedown = harness.handlers.get('mousedown')!
      const mouseup = harness.handlers.get('mouseup')!
      // 在普通窗打字 3 下（short）。
      for (let i = 0; i < 3; i += 1) keydown({ keycode: 0x002E })
      // 4 px 微抖动点击切入 1Password（既不发 click 也不发 drag）：mousedown 必须先按 TextEdit 快照结算突发。
      mousedown({ x: 10, y: 10 })
      mouseup({ x: 14, y: 10 })
      current = { kind: 'ok', pid: 999, appName: '1Password 7', title: 'vault' }
      // 1.2 s 内在敏感窗继续键入 10 下：应作为新段在起点被抑制，绝不把 TextEdit 段撑成 medium。
      for (let i = 0; i < 10; i += 1) keydown({ keycode: 0x002E })
      await vi.advanceTimersByTimeAsync(2_000)
      const events = eventsOf(harness.outbound)
      expect(events.filter(e => e['action'] === 'os:typing-burst:short')).toHaveLength(1)
      expect(events.filter(e => e['action'] === 'os:typing-burst:medium')).toHaveLength(0)
      for (const e of events) expect(e['appId']).toBe(deriveOsAppId('TextEdit'))
      harness.send({ type: 'stop' })
    } finally {
      await harness.cleanup()
    }
  })
})
