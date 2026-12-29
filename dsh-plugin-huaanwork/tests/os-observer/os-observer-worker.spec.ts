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
  const query = (): ProbeResult => {
    if (options.queryFn) return options.queryFn()
    if (options.queryResults && options.queryResults.length > 0) {
      const result = options.queryResults[Math.min(probeCallIndex, options.queryResults.length - 1)] ?? defaultResult
      probeCallIndex += 1
      return result
    }
    return options.queryResult ?? defaultResult
  }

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
    UiohookKey: { Tab: 0x000F, C: 0x002E, V: 0x0016, S: 0x001F, F: 0x0021 },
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

  return { outbound, order, exitCodes, handlers, uioStart, uioStop, probeDispose, send, cleanup }
}

afterEach(() => {
  vi.restoreAllMocks()
  const processWithPort = process as unknown as Record<string, unknown>
  delete processWithPort['parentPort']
})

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
