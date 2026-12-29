import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkerInboundMessage, WorkerOutboundMessage } from '../../src/os-observer/protocol.ts'

type ParentListener = (ev: { data: unknown }) => void

function installWorkerHarness(options: { startError?: Error; queryResult?: { kind: 'ok'; pid: number; appName: string; title: string } | { kind: 'unavailable' } } = {}) {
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
      query: () => options.queryResult ?? { kind: 'ok', pid: 777, appName: 'TextEdit', title: 't13a-pin' },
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
})
