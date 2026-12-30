import type { OsObserverState, OsObserverStatus } from '../rpc-types.ts'

export const OS_OBSERVER_STATES: readonly OsObserverState[] = [
  'active',
  'permission-required',
  'disclosure-required',
  'degraded',
  'disabled',
  'unsupported',
]

export type OsObserverStatusVariant = 'skills' | 'settings'

const OS_OBSERVER_UNAVAILABLE_COPY: Record<OsObserverStatusVariant, string> = {
  skills: '系统级操作监测：状态暂不可用（应用内主会话与子会话监测不受影响）',
  settings: '系统级操作监测：状态暂不可用（应用内监测照常运行）',
}

export const OS_OBSERVER_STATE_COPY: Record<OsObserverState, Record<OsObserverStatusVariant, string>> = {
  active: {
    skills: '系统级操作监测运行中（字符脱盲，轨迹仅存本机）',
    settings: '系统级操作监测：运行中（已字符脱盲，轨迹仅存本机）',
  },
  'permission-required': {
    skills: '系统级操作监测待授权：当前仅运行应用内监测，授权后自动开启',
    settings: '系统级操作监测：待系统授权（当前仅运行应用内主会话与子会话监测）',
  },
  'disclosure-required': {
    skills: '系统级操作监测待首次披露确认：当前仅运行应用内监测',
    settings: '系统级操作监测：待首次披露确认（确认前仅运行应用内监测，绝不静默启动全局钩子）',
  },
  degraded: {
    skills: '系统级操作监测已降级：已回退为仅应用内监测',
    settings: '系统级操作监测：已降级（已回退为仅应用内监测）',
  },
  disabled: {
    skills: '系统级操作监测未开启：应用内监测按上方开关运行',
    settings: '系统级操作监测：未开启（应用内监测按上方开关运行）',
  },
  unsupported: {
    skills: '当前平台不支持系统级操作监测：仅运行应用内监测',
    settings: '系统级操作监测：当前平台不支持（仅支持应用内监测）',
  },
}

export function isOsObserverStatus(value: unknown): value is OsObserverStatus {
  if (!value || typeof value !== 'object') return false
  const state = (value as { state?: unknown }).state
  return typeof state === 'string' && OS_OBSERVER_STATES.includes(state as OsObserverState)
}

export function formatOsObserverStateText(
  status: OsObserverStatus | null | undefined,
  variant: OsObserverStatusVariant,
): string {
  if (!status) return OS_OBSERVER_UNAVAILABLE_COPY[variant]
  return OS_OBSERVER_STATE_COPY[status.state][variant]
}

export function formatOsObserverStatusText(
  status: OsObserverStatus | null | undefined,
  variant: OsObserverStatusVariant,
): string {
  const text = formatOsObserverStateText(status, variant)
  return status?.detail ? `${text}（${status.detail}）` : text
}
