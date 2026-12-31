/**
 * 自动技能发现 Host 门面（规格 §6.4(4)、§8.1、§8.4、§10）。
 *
 * - 组合索引存储、候选暂存存储、后台单槽 runner 与采集 collector，向 HTTP 路由暴露 8 个方法，
 *   并向工具层提供 `toolHost`（由 `index.ts` 的 `tools` 子插件经活 getter 消费）。
 * - `list` 严格纯只读：只过滤过期与已提交幽灵卡，绝不删盘；同时扫描两类草稿目录与 OS 观察状态。
 * - `accept` 凭证（`findSkillBySuggestionId`）先于 `readSuggestion` 与 `takenNames`：
 *   - `committed`：补删残余暂存、补发一次 `skill/changed` + `skill-suggestion/changed`，返回 `alreadyCommitted`；
 *   - `missing-dir`：返回幂等凭证失效字段错误并保留暂存（改名无效，检索键是 `suggestionId`）；
 *   - `none`：按三分口径校验后走 `createSkillFromSuggestion` 唯一正式写盘。
 * - 路由方法一律使用调用方传入的 `ctx.emit`（target emit）每通道只广播一次，不回落 `deps.emit` 双发。
 * - 开关关闭立即 `runner.cancelActive('disabled')` 并尽力而为同步 OS 观察器（OS RPC 异常隔离不外溢）；
 *   `start()`/`dispose()` 通过闭包 `disposed` 标志防交错泄漏（退场后不再订阅 OS、不同步 OS、不重评）；
 *   退场先取消采集与在途槽、退订 OS 活动，再以 ≤100 ms 有界 `Promise.race` 执行
 *   `indexStore.flush().catch(() => undefined)` 后 `indexStore.dispose()`。
 */

import { readdir } from 'node:fs/promises'
import { join } from 'node:path'

import type { AgentHandle, CreateAgentOptions } from '@deepseek-ai/dsh-agent'
import { isLanEndpoint } from '@huaanwork/policy/network'

import type {
  OsObserverStatus,
  RpcEvent,
  SkillSuggestionAcceptResult,
  SkillSuggestionAckOsDisclosureResult,
  SkillSuggestionClearPendingResult,
  SkillSuggestionDismissResult,
  SkillSuggestionListResult,
  SkillSuggestionOpenOsPermissionsResult,
  SkillSuggestionResetFiltersResult,
  SkillSuggestionSuppressResult,
} from '../../client-huaanwork/rpc-types.ts'
import type { OsObserverRuntime } from '../../host-runtime-bridge.ts'
import type { AttachmentMaps } from '../../huaanwork-guardrails/agent-attachments.ts'
import {
  validateAcceptSuggestionInput,
  type SkillDiscoveryToolHost,
} from '../../huaanwork-guardrails/skill-discovery-tools.ts'
import { listBundledSkills } from '../../huaanwork-guardrails/skills.ts'
import { parentSessionOf } from '../child-sessions.ts'
import { RouteError } from '../route-errors.ts'
import { resolveSessionModel } from '../session-models.ts'
import type { AppSettings } from '../settings.ts'
import {
  createSkillFromSuggestion,
  findSkillBySuggestionId,
  listUserSkills,
  takenNames,
  type SkillInput,
} from '../skills-host.ts'
import type { TurnScheduler } from '../turn-scheduler.ts'
import { createDiscoveryCollector, type DiscoveryCollector } from './collector.ts'
import { createDiscoveryIndexStore } from './index-store.ts'
import { createSkillDiscoveryRunner } from './runner.ts'
import { createSkillSuggestionStore } from './suggestion-store.ts'

export type SkillDiscoveryHost = {
  readonly collector: DiscoveryCollector
  readonly toolHost: SkillDiscoveryToolHost
  start(): Promise<void>
  list(profileDir: string): Promise<SkillSuggestionListResult>
  accept(
    profileDir: string,
    suggestionId: string,
    override: SkillInput | undefined,
    emit: (e: RpcEvent) => void,
  ): Promise<SkillSuggestionAcceptResult>
  dismiss(
    profileDir: string,
    suggestionId: string,
    emit: (e: RpcEvent) => void,
  ): Promise<SkillSuggestionDismissResult>
  suppress(
    profileDir: string,
    suggestionId: string,
    emit: (e: RpcEvent) => void,
  ): Promise<SkillSuggestionSuppressResult>
  clearPending(profileDir: string, emit: (e: RpcEvent) => void): Promise<SkillSuggestionClearPendingResult>
  resetFilters(profileDir: string, emit: (e: RpcEvent) => void): Promise<SkillSuggestionResetFiltersResult>
  openOsPermissions(): Promise<SkillSuggestionOpenOsPermissionsResult>
  ackOsDisclosure(profileDir: string): Promise<SkillSuggestionAckOsDisclosureResult>
  onSettingsChanged(prev: AppSettings, next: AppSettings): Promise<void>
  onDisabled(): Promise<void>
  dispose(): Promise<void>
}

export async function listActiveDraftSessionIds(profileDir: string): Promise<string[]> {
  const ids = new Set<string>()
  for (const dir of [join(profileDir, 'skill-creation-drafts'), join(profileDir, 'agents', '.drafts')]) {
    try {
      for (const file of await readdir(dir)) {
        if (file.endsWith('.json')) ids.add(file.slice(0, -5))
      }
    } catch {
      // 目录不存在视为空。
    }
  }
  return [...ids].sort()
}

export function resolveSessionEndpointTier(
  sessionModels: Map<string, string>,
  settings: AppSettings,
  sessionId: string,
): 'local-lan' | 'remote' {
  const res = resolveSessionModel({
    sessionId,
    table: sessionModels,
    models: settings.models,
    active: { base_url: settings.base_url, model: settings.model, api_key: settings.api_key },
    allowNetwork: true, // 只做端点归属分类，不因 allow_network=false 阻断；绑定模型被删时(!res.ok)保守归入 local-lan 防外泄
    parentOf: parentSessionOf,
  })
  if (!res.ok) return 'local-lan'
  return isLanEndpoint(res.base_url) ? 'local-lan' : 'remote'
}

let activeHost: SkillDiscoveryHost | undefined

const EXPIRED_PURGE_INTERVAL_MS = 24 * 60 * 60 * 1000

export function setSkillDiscoveryHost(host: SkillDiscoveryHost | undefined): () => void {
  activeHost = host
  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    if (activeHost === host) activeHost = undefined
  }
}

export function getSkillDiscoveryHost(): SkillDiscoveryHost | undefined {
  return activeHost
}

export function requireSkillDiscoveryHost(): SkillDiscoveryHost {
  // I12-c:与 routes.ts requireAgentPackageHost 先例一致,宿主未接线属运行时不可用(503)而非请求错误(400)。
  if (!activeHost) throw new RouteError(503, 'runtime-unavailable', 'skill discovery host is not initialized')
  return activeHost
}

export function createSkillDiscoveryHost(deps: {
  profileDir: string
  dshHome: string
  scheduler: TurnScheduler
  sessionRoots: Map<string, string>
  sessionToolAllow: Map<string, readonly string[]>
  sessionModels: Map<string, string>
  attachments: AttachmentMaps
  ownsChildRun: (id: string) => boolean
  hasActiveChildRuns?: (rootSessionId: string) => boolean
  currentTurnAnchorId?: (sessionId: string) => string | undefined
  isUnattended: (id: string) => boolean
  createAgent: (options: CreateAgentOptions) => Promise<AgentHandle>
  releaseSlot: (sessionId: string) => void
  readSettings: () => AppSettings
  writeDisclosureAcked: (profileDir: string) => Promise<void>
  readMetaSkillBody: () => string
  listExistingSkills?: () => Promise<ReadonlyArray<{ name: string; description: string }>>
  resolveEndpointTier: (sessionId: string) => 'local-lan' | 'remote'
  osObserverRuntime?: OsObserverRuntime
  emit: (event: RpcEvent) => void
}): SkillDiscoveryHost {
  const indexStore = createDiscoveryIndexStore({ profileDir: deps.profileDir })
  const suggestionStore = createSkillSuggestionStore({ profileDir: deps.profileDir })
  const emitChanged = async (
    sourceSessionId?: string,
    targetEmit: (event: RpcEvent) => void = deps.emit,
  ) => {
    // I11-3:内部兜底 catch —— 任何 `void emitChanged()` 调用点的失败都不得成为
    // unhandledRejection(installFailLoud 会据此退出进程),只记诊断。
    try {
      const listed = await suggestionStore.listPending()
      const latest = listed.items[0]
      targetEmit({
        event: 'skill-suggestion/changed',
        pendingCount: listed.items.length,
        ...(latest ? { latestSuggestionId: latest.suggestionId } : {}),
        ...(sourceSessionId ? { sourceSessionId } : {}),
      })
    } catch (error) {
      console.warn(
        `[skill-discovery] skill-suggestion/changed 广播失败:${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }
  const runner = createSkillDiscoveryRunner({
    profileDir: deps.profileDir,
    dshHome: deps.dshHome,
    scheduler: deps.scheduler,
    sessionRoots: deps.sessionRoots,
    sessionToolAllow: deps.sessionToolAllow,
    sessionModels: deps.sessionModels,
    attachments: deps.attachments,
    indexStore,
    suggestionStore,
    readSettings: deps.readSettings,
    isEnabled: () => deps.readSettings().skill_discovery_enabled,
    readMetaSkillBody: deps.readMetaSkillBody,
    listExistingSkillNames: () => takenNames(deps.profileDir),
    createAgent: deps.createAgent,
    releaseSlot: deps.releaseSlot,
    onSuggestionsChanged: () => {
      void emitChanged()
    },
  })
  const listExistingSkills =
    deps.listExistingSkills ??
    (async () => {
      const user = await listUserSkills(deps.profileDir).catch(() => [])
      const bundled = listBundledSkills()
      return [...user, ...bundled].map((s) => ({ name: s.name, description: s.description }))
    })
  const collector = createDiscoveryCollector({
    profileDir: deps.profileDir,
    isEnabled: () => deps.readSettings().skill_discovery_enabled,
    indexStore,
    suggestionStore,
    listExistingSkills,
    isUnattended: deps.isUnattended,
    ownsChildRun: deps.ownsChildRun,
    ...(deps.hasActiveChildRuns !== undefined ? { hasActiveChildRuns: deps.hasActiveChildRuns } : {}),
    ...(deps.currentTurnAnchorId !== undefined ? { currentTurnAnchorId: deps.currentTurnAnchorId } : {}),
    resolveEndpointTier: deps.resolveEndpointTier,
    onCandidateReady: (cluster) => runner.enqueueCluster(cluster),
    cancelClusterForSession: (sessionId) => runner.cancelForSession(sessionId),
    onSuggestionsChanged: () => {
      void emitChanged()
    },
  })

  let unsubscribeOsActivity: (() => void) | undefined
  let unsubscribeOsStatus: (() => void) | undefined
  let purgeTimer: ReturnType<typeof setInterval> | undefined
  let purgeInFlight = false
  let purgeQueued = false
  let disposed = false
  let disposePromise: Promise<void> | undefined
  const clearPurgeTimer = (): void => {
    if (purgeTimer === undefined) return
    clearInterval(purgeTimer)
    purgeTimer = undefined
  }
  const runPeriodicPurge = (): void => {
    if (disposed) return
    if (purgeInFlight) {
      purgeQueued = true
      return
    }
    purgeInFlight = true
    void suggestionStore
      .purgeExpiredItems()
      .catch(() => undefined)
      .finally(() => {
        purgeInFlight = false
        if (!disposed && purgeQueued) {
          purgeQueued = false
          runPeriodicPurge()
        }
      })
  }
  const startPurgeTimer = (): void => {
    if (disposed || purgeTimer !== undefined) return
    purgeTimer = setInterval(runPeriodicPurge, EXPIRED_PURGE_INTERVAL_MS)
    purgeTimer.unref?.()
  }
  const defaultOsStatus = (): OsObserverStatus => ({ platform: process.platform, state: 'unsupported' })
  const readOsStatus = async (): Promise<OsObserverStatus> => {
    try {
      if (typeof deps.osObserverRuntime?.getOsObserverStatus !== 'function') return defaultOsStatus()
      return await deps.osObserverRuntime.getOsObserverStatus()
    } catch {
      // OS 桥 RPC 断连/超时不得拖垮纯本地候选列表（规格 §10.6(6) 故障隔离）。
      return defaultOsStatus()
    }
  }
  // 尽力而为同步 OS 状态且不向外抛错：OS 桥异常不阻断 settings.set 的知识库联动或已落盘的披露确认。
  const syncOs = async (): Promise<OsObserverStatus> => {
    try {
      const s = deps.readSettings()
      if (typeof deps.osObserverRuntime?.syncOsObserverState !== 'function') return defaultOsStatus()
      return await deps.osObserverRuntime.syncOsObserverState({
        enabled: s.skill_discovery_enabled,
        disclosureAcked: s.os_observer_disclosure_acked,
      })
    } catch {
      // I5: syncOsObserverState 拒绝（如停机超时）时回读当前真实状态，避免向 UI 误报 platform unsupported；
      // 仅当 getOsObserverStatus 也不可用/抛错时由 readOsStatus() 兜底回落 defaultOsStatus()。
      return await readOsStatus()
    }
  }

  const onDisabled = async () => {
    runner.cancelActive('disabled')
    // I13-1:热关必须同时清掉已装填的 osIdleTimer 与缓冲,否则 30 s 后仍结算落盘。
    collector.onDisabled()
    await syncOs()
  }

  return {
    collector,
    toolHost: runner.toolHost,
    async start() {
      if (disposed) return
      await suggestionStore.purgeExpiredItems().catch(() => undefined)
      if (disposed) return
      await indexStore.load().catch(() => undefined)
      if (disposed) return
      if (typeof deps.osObserverRuntime?.subscribeOsActivity === 'function') {
        const unsubscribe = deps.osObserverRuntime.subscribeOsActivity((batch) => {
          if (!disposed) collector.onOsActivityBatch(batch)
        })
        unsubscribeOsActivity = unsubscribe
        if (disposed) {
          // 订阅期间与 dispose() 交错（含订阅调用内同步重入退场）：立即回收本次订阅并停止后续 syncOs。
          try {
            unsubscribe()
          } catch {
            // 退订异常不阻断退场。
          }
          if (unsubscribeOsActivity === unsubscribe) unsubscribeOsActivity = undefined
          return
        }
      }
      if (disposed) return
      if (typeof deps.osObserverRuntime?.subscribeOsStatus === 'function') {
        const unsubscribe = deps.osObserverRuntime.subscribeOsStatus(() => {
          if (!disposed) void emitChanged()
        })
        unsubscribeOsStatus = unsubscribe
        if (disposed) {
          try {
            unsubscribe()
          } catch {
            // 退订异常不阻断退场。
          }
          if (unsubscribeOsStatus === unsubscribe) unsubscribeOsStatus = undefined
          return
        }
      }
      if (disposed) return
      await syncOs().catch(() => undefined)
      if (disposed) return
      // K3-M3:长期运行不重启时每 24 小时物理回收已过期候选;store 写/读路径仍严守「不顺手删盘」契约。
      startPurgeTimer()
      void collector.triggerReevaluation('startup')
    },
    async list(profileDir) {
      const [pending, activeDraftSessionIds, osObserverStatus] = await Promise.all([
        suggestionStore.listPending(),
        listActiveDraftSessionIds(profileDir),
        readOsStatus(),
      ])
      return {
        items: pending.items,
        enabled: deps.readSettings().skill_discovery_enabled,
        suppressedCount: pending.suppressedCount,
        activeDraftSessionIds,
        osObserverStatus,
        ...(pending.stateCorrupt ? { stateCorrupt: pending.stateCorrupt } : {}),
      }
    },
    async accept(profileDir, suggestionId, override, emit) {
      // I10-d:入口统一小写,凭证检索与暂存寻址同口径,大小写重放不丢 alreadyCommitted。
      suggestionId = suggestionId.toLowerCase()
      // 凭证先于暂存与 takenNames 检查（对齐 skill-creation-drafts.ts:315-324 与规格 §8.4(1)）：
      // 覆盖顺序重复提交与写盘后删暂存前的崩溃窗口重试。
      const existing = await findSkillBySuggestionId(profileDir, suggestionId)
      if (existing.kind === 'committed') {
        const residual = await suggestionStore.readSuggestion(suggestionId)
        await suggestionStore.deleteSuggestion(suggestionId)
        emit({ event: 'skill/changed', name: existing.name, origin: { kind: 'created' } })
        await emitChanged(residual?.sourceSessionId, emit)
        void collector.triggerReevaluation('queue-slot-freed')
        return { ok: true, name: existing.name, alreadyCommitted: true }
      }
      if (existing.kind === 'missing-dir') {
        return {
          ok: false,
          fieldErrors: [
            {
              field: 'form',
              message: `该建议先前已提交为技能 ${existing.name}，但本地目录已不存在，幂等凭证失效；请先清理异常状态后重试`,
            },
          ],
        }
      }
      const record = await suggestionStore.readSuggestion(suggestionId)
      if (!record) return { ok: false, fieldErrors: [{ field: 'form', message: '候选不存在或已失效' }] }
      const taken = await takenNames(profileDir)
      const validationErrors = validateAcceptSuggestionInput(record.proposal, override, taken)
      if (validationErrors.length > 0) return { ok: false, fieldErrors: validationErrors }
      // I10-c:宽松支校验用 proposal 补齐省略字段,落盘必须同一合并口径,
      // 否则「改正文 + 省略 description」会在 skills-host 的 input.description.trim() 抛 TypeError。
      // override 合法携带的布尔字段(disableModelInvocation/userInvocable)原样透传。
      const input: SkillInput = {
        name: override?.name ?? record.proposal.name,
        description: override?.description ?? record.proposal.description,
        whenToUse: override?.whenToUse ?? record.proposal.whenToUse,
        content: override?.content ?? record.proposal.body,
        ...(override?.disableModelInvocation !== undefined
          ? { disableModelInvocation: override.disableModelInvocation }
          : {}),
        ...(override?.userInvocable !== undefined ? { userInvocable: override.userInvocable } : {}),
      }
      const saved = await createSkillFromSuggestion(profileDir, input, suggestionId)
      if (!saved.ok) return { ok: false, fieldErrors: saved.fieldErrors }
      // I11-1:正式技能已成功落盘,后续清理/广播失败(如 Windows EBUSY)不得把成功变成错误响应;
      // 凭证使重试返回 alreadyCommitted,不产生重复技能。
      try {
        await suggestionStore.deleteSuggestion(suggestionId)
      } catch (error) {
        console.warn(
          `[skill-discovery] 保存后删暂存失败(凭证可幂等重放):${error instanceof Error ? error.message : String(error)}`,
        )
      }
      emit({ event: 'skill/changed', name: saved.name, origin: { kind: 'created' } })
      try {
        await emitChanged(record.sourceSessionId, emit)
      } catch (error) {
        console.warn(
          `[skill-discovery] 保存后广播失败:${error instanceof Error ? error.message : String(error)}`,
        )
      }
      void collector.triggerReevaluation('queue-slot-freed')
      return { ok: true, name: saved.name, ...(saved.alreadyCommitted ? { alreadyCommitted: true } : {}) }
    },
    async dismiss(_profileDir, suggestionId, emit) {
      const removed = await suggestionStore.dismissSuggestion(suggestionId)
      if (removed) {
        await emitChanged(undefined, emit)
        void collector.triggerReevaluation('queue-slot-freed')
      }
      return { ok: true, removed }
    },
    async suppress(_profileDir, suggestionId, emit) {
      const result = await suggestionStore.suppressSuggestion(suggestionId)
      if (result.removed) {
        await emitChanged(undefined, emit)
        void collector.triggerReevaluation('queue-slot-freed')
      }
      return { ok: true, removed: result.removed, suppressedCount: result.suppressedCount }
    },
    async clearPending(_profileDir, emit) {
      const cleared = await suggestionStore.clearPending()
      emit({ event: 'skill-suggestion/changed', pendingCount: 0 })
      void collector.triggerReevaluation('queue-cleared')
      return { ok: true, cleared }
    },
    async resetFilters(_profileDir, emit) {
      const recoveredFromCorrupt = await suggestionStore.resetFilters()
      await emitChanged(undefined, emit)
      void collector.triggerReevaluation('filters-reset')
      return { ok: true, recoveredFromCorrupt }
    },
    async openOsPermissions() {
      if (typeof deps.osObserverRuntime?.openOsPermissionSettings !== 'function') {
        return { opened: false, detail: '当前运行时不支持系统级权限设置跳转。' }
      }
      return await deps.osObserverRuntime.openOsPermissionSettings()
    },
    async ackOsDisclosure(profileDir) {
      await deps.writeDisclosureAcked(profileDir)
      const osObserverStatus = await syncOs()
      return { ok: true, osObserverStatus }
    },
    async onSettingsChanged(prev, next) {
      if (prev.skill_discovery_enabled && !next.skill_discovery_enabled) {
        await onDisabled()
        return
      }
      // C5-2:model.ts 每次 stream 都重读 settings,运行中改模型面(列表/active/base_url/model/
      // allow_network)可把 local-lan 轨迹外发公网 —— 取消在途槽并重评。用 'preempt' 而非
      // 'disabled':按 runner 不变量 4,preempt 不写持久冷却。
      if (
        prev.allow_network !== next.allow_network ||
        prev.active_model_id !== next.active_model_id ||
        prev.base_url !== next.base_url ||
        prev.model !== next.model ||
        JSON.stringify(prev.models) !== JSON.stringify(next.models)
      ) {
        runner.cancelActive('preempt')
      }
      await syncOs()
      if (next.skill_discovery_enabled) void collector.triggerReevaluation('settings-changed')
    },
    onDisabled,
    dispose() {
      if (disposePromise) return disposePromise
      // 同步入口第一时间置位 disposed，阻止在途 start() 在退场后继续订阅 OS 或调用 syncOs。
      disposed = true
      purgeQueued = false
      clearPurgeTimer()
      disposePromise = (async () => {
        try {
          unsubscribeOsActivity?.()
        } catch {
          // OS 订阅退订异常不阻断采集/执行槽清理。
        }
        unsubscribeOsActivity = undefined
        try {
          unsubscribeOsStatus?.()
        } catch {
          // OS 状态订阅退订异常不阻断采集/执行槽清理。
        }
        unsubscribeOsStatus = undefined
        collector.dispose()
        try {
          await runner.dispose()
        } catch {
          // 执行器退场异常不阻断索引 flush 与释放。
        }
        // K3-I2:在 flush/dispose 前有界等待在途删会话级联清理,避免强杀窗口留下残余轨迹/候选。
        try {
          await collector.drainPendingRemovals(200)
        } catch {
          // 级联清理排空异常不阻断索引 flush 与释放。
        }
        // Task 4 复审裁定：flush 腿先 `.catch(() => undefined)` 防拒绝逃逸中止清理，并限制在 100 ms 内完成。
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
          await Promise.race([
            indexStore.flush().catch(() => undefined),
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 100)
              timer.unref?.()
            }),
          ])
        } finally {
          if (timer !== undefined) clearTimeout(timer)
          indexStore.dispose()
        }
      })()
      return disposePromise
    },
  }
}
