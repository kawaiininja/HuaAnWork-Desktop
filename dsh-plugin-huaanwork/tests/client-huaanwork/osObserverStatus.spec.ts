import { describe, expect, it } from 'vitest'
import {
  OS_OBSERVER_STATES,
  OS_OBSERVER_STATE_COPY,
  formatOsObserverStateText,
  formatOsObserverStatusText,
  isOsObserverStatus,
} from '../../src/client-huaanwork/logic/osObserverStatus.ts'

describe('osObserverStatus helper', () => {
  it('accepts valid status objects for all six states and rejects invalid payloads', () => {
    for (const state of OS_OBSERVER_STATES) {
      expect(isOsObserverStatus({ platform: 'darwin', state })).toBe(true)
      expect(isOsObserverStatus({ platform: 'win32', state, detail: 'mock' })).toBe(true)
    }
    for (const invalid of [
      null,
      undefined,
      'active',
      123,
      {},
      { platform: 'darwin', state: 'unknown' },
      { platform: 'darwin', state: 1 },
      { platform: 'darwin' },
    ]) {
      expect(isOsObserverStatus(invalid)).toBe(false)
    }
  })

  it('preserves exact copy for all six states, unavailable fallback, and detail suffix in both variants', () => {
    expect(formatOsObserverStatusText(undefined, 'skills')).toBe(
      '系统级操作监测：状态暂不可用（应用内主会话与子会话监测不受影响）',
    )
    expect(formatOsObserverStatusText(null, 'settings')).toBe(
      '系统级操作监测：状态暂不可用（应用内监测照常运行）',
    )
    for (const state of OS_OBSERVER_STATES) {
      const status = { platform: 'darwin', state }
      expect(formatOsObserverStateText(status, 'skills')).toBe(OS_OBSERVER_STATE_COPY[state].skills)
      expect(formatOsObserverStateText(status, 'settings')).toBe(OS_OBSERVER_STATE_COPY[state].settings)
      expect(formatOsObserverStatusText({ ...status, detail: 'TCC revoked' }, 'skills')).toBe(
        `${OS_OBSERVER_STATE_COPY[state].skills}（TCC revoked）`,
      )
      expect(formatOsObserverStatusText({ ...status, detail: 'TCC revoked' }, 'settings')).toBe(
        `${OS_OBSERVER_STATE_COPY[state].settings}（TCC revoked）`,
      )
    }
  })
})
