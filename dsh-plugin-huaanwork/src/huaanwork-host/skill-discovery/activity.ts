/**
 * 自动技能发现后台单槽的活动观察器与采集转发事件契约。
 *
 * 1. `SkillDiscoveryTurnActivityEvent` 由 `guardrails/bridge.ts` 在 `childActivityOf`
 *    提前 return 之前转发给 `ctx.huaanworkOnTurnActivity`（跳过发现槽与整理槽自身）；
 * 2. `registerSkillDiscoveryActivity` / `noteSkillDiscoveryError` 供 `runner.ts` 接收
 *    `limits.ts` 与 `bridge.ts` 路由的发现槽错误文案（不广播 `session/end`）。
 */

export type SkillDiscoveryTurnActivityEvent =
  | {
      kind: 'tool/start'
      sessionId: string
      toolName: string
      arguments?: unknown
      isChild: boolean
      timestamp: number
    }
  | {
      kind: 'turn/end'
      sessionId: string
      reasonKind: string | undefined
      isChild: boolean
      timestamp: number
    }
  | {
      kind: 'agent/error'
      sessionId: string
      message: string
      isChild: boolean
      timestamp: number
    }
  | {
      kind: 'session/disposed'
      sessionId: string
      timestamp: number
    }

export type SkillDiscoveryTurnActivityListener = (event: SkillDiscoveryTurnActivityEvent) => void

export interface SkillDiscoveryActivityObserver {
  noteError(message: string): void
}

const observers = new Map<string, SkillDiscoveryActivityObserver>()

/**
 * 注册（或替换）某发现槽的活动 observer；返回按对象身份校验的 disposer，
 * 避免旧批次晚到退场清掉新批次 observer。
 */
export function registerSkillDiscoveryActivity(
  sessionId: string,
  observer: SkillDiscoveryActivityObserver,
): () => void {
  observers.set(sessionId, observer)
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (observers.get(sessionId) === observer) observers.delete(sessionId)
  }
}

/** 记录一条发现槽错误；未注册或非字符串 id 为 no-op。 */
export function noteSkillDiscoveryError(sessionId: string | undefined, message: string): void {
  if (typeof sessionId !== 'string' || sessionId.length === 0) return
  observers.get(sessionId)?.noteError(message)
}
