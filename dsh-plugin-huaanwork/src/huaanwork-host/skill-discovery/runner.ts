/**
 * 自动技能发现后台单槽执行器(规格 §7.1)。
 *
 * 核心不变量:
 * 1. 固定复用 `SKILL_DISCOVERY_SESSION_ID` 与中立根;`attachAgentTools`、sessionRoots /
 *    sessionToolAllow / sessionModels 三张会话表全部在 `createAgent` 之前完成挂载;
 * 2. 单槽严格串行:`inFlight` 包装 `runOne` 全周期(含 `finally` 的 `handle.dispose`、
 *    工具解绑、三表清理、O(1) 定向会话日志 `rm` 与 `releaseSlot`),排队下一批只在
 *    `inFlight` 结算后才启动——旧批次的晚到 `releaseSlot` 绝不可能删掉新批次刚拿到的名额;
 * 3. 日配额仅在真正 `agent.followup` 之前一刻 `consumeDailyQuota` 扣 1;启动前失败、调度
 *    礼让、信任域跳过、followup 前被抢占/关闭均不扣配额;已发起 followup 后即使模型 skip
 *    也计 1 次(防止模型空转);配额写锁内先校验未取消,若落盘窗口内取消则退款并拦住 `followup`;
 *    出队后(调度准入前)与扣配额前均重读 `readEligibilitySnapshot` 复核暂存队列/冷却/抑制/
 *    损坏状态,不合格即干净返回(0 配额、0 冷却、0 瞬时退避,跨预准入 await 保留取消闩锁);
 * 4. 90 s 不可重置墙钟与 `agent.whenIdle()` 竞速,到期立即 `agent.cancel({ kind: 'hook' })`
 *    并记 5 分钟进程内退避(indexStore 内存退避,绝不写持久冷却);preempt / disabled /
 *    dispose / wall-timeout 及步数上限/致命观察器错误闩锁立即阻断一切提案与冷却落盘,
 *    preempt / disabled / dispose 不写持久冷却;
 * 5. 绝不调用上游的全量会话文件扫描删除接口,也不反向依赖 `huaanwork-migration/`。
 */

import { randomUUID } from 'node:crypto'
import { lstat, mkdir, rm, rmdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'

import type { AgentHandle, CreateAgentOptions } from '@deepseek-ai/dsh-agent'
import { MessageId } from '@deepseek-ai/dsh-llm'
import { isLanEndpoint } from '@huaanwork/policy/network'

import {
  attachAgentTools,
  detachAgentTools,
  type AttachmentMaps,
} from '../../huaanwork-guardrails/agent-attachments.ts'
import {
  SKILL_DISCOVERY_TOOLS,
  validateDiscoveryProposal,
  type SkillDiscoveryToolHost,
} from '../../huaanwork-guardrails/skill-discovery-tools.ts'
import type { AppSettings } from '../settings.ts'
import type { TurnScheduler } from '../turn-scheduler.ts'
import { neutralSkillDiscoveryRootPath } from '../workspace-state.ts'
import { registerSkillDiscoveryActivity } from './activity.ts'
import type { DiscoveryIndexStore, EligibleCluster } from './index-store.ts'
import { SKILL_DISCOVERY_SESSION_ID, discoveryProjectKey } from './session-ids.ts'
import type { SkillSuggestionEligibilitySnapshot, SkillSuggestionStore } from './suggestion-store.ts'
import type { ObservedTaskUnit, SkillSuggestionRecord } from './types.ts'

const WALL_TIMEOUT_MS = 90_000
const PROPOSAL_TTL_MS = 30 * 86_400_000
const MAX_CLUSTER_PROMPT_BYTES = 24 * 1024
const RESERVED_SKILL_NAMES_BUDGET_BYTES = 4 * 1024
// 与 suggestion-store.ts MAX_PENDING_ITEMS 及 index-store.ts findEligibleClusters 上限一致(规格 §6.4(2))。
const MAX_PENDING_SUGGESTIONS = 10

/** 与 index-store.ts findEligibleClusters 的 store 侧过滤口径一致,外加 stateCorrupt fail-closed。 */
function isClusterStoreIneligible(
  snapshot: SkillSuggestionEligibilitySnapshot,
  clusterId: string,
  nowMs: number,
): boolean {
  return (
    snapshot.stateCorrupt !== undefined ||
    snapshot.pendingCount >= MAX_PENDING_SUGGESTIONS ||
    snapshot.pendingFingerprints.has(clusterId) ||
    snapshot.suppressed.has(clusterId) ||
    (snapshot.cooldowns[clusterId] ?? 0) > nowMs
  )
}

type CancelReason = 'preempt' | 'disabled' | 'wall-timeout' | 'dispose'
type ProposalResult = Awaited<ReturnType<SkillDiscoveryToolHost['submitProposal']>>

export type SkillDiscoveryRunnerDeps = {
  profileDir: string
  dshHome: string
  scheduler: TurnScheduler
  sessionRoots: Map<string, string>
  sessionToolAllow: Map<string, readonly string[]>
  sessionModels: Map<string, string>
  attachments: AttachmentMaps
  indexStore: DiscoveryIndexStore
  suggestionStore: SkillSuggestionStore
  readSettings: () => AppSettings
  isEnabled: () => boolean
  readMetaSkillBody: () => string
  listExistingSkillNames: () => Promise<ReadonlySet<string>>
  createAgent: (options: CreateAgentOptions) => Promise<AgentHandle>
  releaseSlot: (sessionId: string) => void
  onSuggestionsChanged: () => void
  now?: () => number
}

export type SkillDiscoveryRunner = {
  readonly toolHost: SkillDiscoveryToolHost
  enqueueCluster(cluster: EligibleCluster): void
  cancelActive(reason: 'preempt' | 'disabled' | 'dispose'): void
  /** C8-4:用户删除会话时,取消引用该会话的在途批次并撤下相关排队簇(preempt 口径,不写持久冷却)。 */
  cancelForSession(sessionId: string): void
  isActive(): boolean
  dispose(): Promise<void>
}

/**
 * 信任域模型预检(规格 §7.1(1)):
 * - 应用内含任意 local-lan 轨迹的簇:绝不外发公网,仅允许局域网模型条目;
 * - os-activity 簇:优先局域网模型,无局域网且 allow_network === true 时允许走公网;
 * - 纯 remote 簇:允许当前激活模型或局域网兜底(受 allow_network 约束)。
 * C5-1:候选先过滤无效条目(model 非空 + 合法 http(s) base_url,参照 knowledge/organizer
 * precheckModel 先例),否则 DEFAULT_ENTRY(model:'')死条目会烧配额后失败且不回退。
 */
function isUsableModelEntry(entry: AppSettings['models'][number]): boolean {
  if (entry.model.trim().length === 0) return false
  try {
    const url = new URL(entry.base_url)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function selectDiscoveryModel(
  cluster: EligibleCluster,
  settings: AppSettings,
): string | undefined {
  const models = settings.models.filter(isUsableModelEntry)
  if (models.length === 0) return undefined
  const active = models.find((m) => m.id === settings.active_model_id) ?? models[0]
  const firstLan = models.find((m) => isLanEndpoint(m.base_url))

  if (cluster.sourceKind === 'main-session' && cluster.endpointTier === 'local-lan') {
    if (active && isLanEndpoint(active.base_url)) return active.id
    return firstLan?.id
  }
  if (cluster.sourceKind === 'os-activity') {
    if (active && isLanEndpoint(active.base_url)) return active.id
    if (firstLan) return firstLan.id
    return settings.allow_network && active ? active.id : undefined
  }
  if (!active) return undefined
  if (!settings.allow_network && !isLanEndpoint(active.base_url)) return firstLan?.id
  return active.id
}

export function createSkillDiscoveryRunner(deps: SkillDiscoveryRunnerDeps): SkillDiscoveryRunner {
  const now = deps.now ?? (() => Date.now())
  let disposed = false
  let activeCluster: EligibleCluster | undefined
  // R3:出队后、activeCluster 赋值前（readEligibilitySnapshot/admit 异步窗口）仍持有当前簇引用，
  // 使 cancelForSession 在准入前窗口同样能命中并取消。
  let inFlightCluster: EligibleCluster | undefined
  let currentCancel: ((reason: CancelReason) => void) | undefined
  let activeCancelReason: CancelReason | undefined
  // 步数上限/3 次同参失败/模型错误等经 observer 上报的错误闩锁:limits.ts 直接 agent.cancel
  // 绕过 triggerCancel(不置 activeCancelReason),故用独立闩锁阻断在途并行兄弟写入。
  let activeFatalObserverError = false
  let inFlight: Promise<void> | undefined
  const queuedClusters = new Map<string, EligibleCluster>()

  // 每个活跃批次内提案写入去重:成功结果幂等复用,校验失败不缓存(允许在 4 步预算内改正重试)。
  let completedProposal: { ok: true; suggestionId: string } | undefined
  let proposalInFlight: Promise<ProposalResult> | undefined
  // C8-2:单轮单决策闩覆盖 propose + skip,先到先得;skip 已提交后晚到的 propose 幂等丢弃。
  let completedSkip = false
  let skipInFlight: Promise<void> | undefined
  // C8-3:propose 成功 / 队列满干净收尾 / skip 落盘才算已出判定;无判定的干净结束
  // (如纯文本答复)记 5 分钟瞬时退避,避免 releaseSlot → 重评把同簇立即重排队。
  let settledByEmit = false

  // 上游 dispatchToolBody 会等已启动工具体收尾、whenIdle 在工具体 quiescence 后才 resolve,
  // 因此抢占/超时后进入 finally 之前的窗口内 activeCluster 仍等于本簇;必须要求
  // activeCancelReason === undefined 且无致命观察器闩锁才允许落盘提案或模型冷却。
  const canToolWriteNow = (cluster: EligibleCluster): boolean =>
    !disposed &&
    deps.isEnabled() &&
    activeCluster === cluster &&
    activeCancelReason === undefined &&
    !activeFatalObserverError

  const runOne = async (cluster: EligibleCluster): Promise<void> => {
    if (disposed || !deps.isEnabled()) return
    // 廉价的同步预筛(日配额已满 / 信任域无可用模型)放在首个 await 之前:这两类跳过同步完成、零 fs 读取,
    // 避免无谓的快照异步窗口;跨预准入快照与 createAgent 窗口后的资格仍由下方复核兜底。
    if (!deps.suggestionStore.hasDailyQuota(now())) return
    if (!selectDiscoveryModel(cluster, deps.readSettings())) return

    const discoveryRoot = resolve(neutralSkillDiscoveryRootPath(deps.profileDir))
    const sessionLogDir = join(deps.dshHome, 'sessions', discoveryProjectKey(discoveryRoot))
    // C1:discoveryProjectKey 有 251 字符截断,长中文数据目录下四个中立根可碰撞为同一项目级
    // key —— 项目级目录里可能躺着用户真实会话日志,只能递归删除槽自身的会话子目录。
    // 上游 sessionDir() = projectDir + encodeSegment(id),而 encodeSegment 对
    // 'huaanwork-skill-discovery-slot'(全 [A-Za-z0-9-])逐字不变,故子目录名即槽 id。
    const slotSessionDir = join(sessionLogDir, SKILL_DISCOVERY_SESSION_ID)
    let cancelReason: CancelReason | undefined
    let admitted = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let disposeActivity: (() => void) | undefined
    let handle: AgentHandle | undefined

    const triggerCancel = (reason: CancelReason): void => {
      cancelReason ??= reason
      activeCancelReason ??= reason
      try {
        handle?.agent.cancel({ kind: 'hook', reason: `skill-discovery-${reason}` })
      } catch {
        // cancel 调用异常不阻断后续 finally 中的 handle.dispose 兜底回收。
      }
    }

    // 在首个 await 之前同步挂接本批取消句柄并复位批次写入闩锁(单槽 inFlight 保证上一批 finally 已清完):
    // 预准入 readEligibilitySnapshot 的 await 窗口内 cancelActive / dispose 同样 latch cancelReason,
    // 并由窗口后的复核拦截准入与配额。批次内不复位 cancelReason,只有 finally 统一清理。
    activeCancelReason = undefined
    activeFatalObserverError = false
    inFlightCluster = cluster
    currentCancel = triggerCancel
    completedProposal = undefined
    proposalInFlight = undefined
    completedSkip = false
    skipInFlight = undefined
    settledByEmit = false

    try {
      // 出队后、调度准入前先重读 store 过滤态:排队期间可能已因上一批落卡满 10、冷却、抑制、
      // pendingFingerprint 或 stateCorrupt 而不再合格。此处直接 return(不抛错):
      // 0 配额、0 冷却、0 noteTransientFailure、0 调度名额占用与释放,保留退避原状等待 queue-cleared 重评。
      const preAdmitSnapshot = await deps.suggestionStore.readEligibilitySnapshot()
      if (disposed || !deps.isEnabled() || cancelReason !== undefined) return
      if (isClusterStoreIneligible(preAdmitSnapshot, cluster.clusterId, now())) return

      const settings = deps.readSettings()
      const nowMs = now()
      if (!deps.suggestionStore.hasDailyQuota(nowMs)) return

      const modelId = selectDiscoveryModel(cluster, settings)
      if (!modelId) return // 信任域不满足或公网关闭:跳过且绝不扣日配额、绝不写冷却

      const admit = deps.scheduler.admitSkillDiscovery({
        sessionId: SKILL_DISCOVERY_SESSION_ID,
        root: discoveryRoot,
        onPreempt: () => triggerCancel('preempt'),
      })
      if (admit.kind !== 'start') return // 调度 skip:绝不扣日配额、绝不写冷却
      admitted = true
      activeCluster = cluster

      // E25:与 index-store/suggestion-store 拒符号链接口径一致,拒用符号链接根(不跟随)。
      const rootStat = await lstat(discoveryRoot).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined
        throw error
      })
      if (rootStat?.isSymbolicLink()) throw new Error('拒绝使用符号链接的技能发现根目录')
      await mkdir(discoveryRoot, { recursive: true, mode: 0o700 })
      await rm(slotSessionDir, { recursive: true, force: true })
      // 父目录仅在已空时非递归移除;仍有他人会话时 ENOTEMPTY 静默保留,绝不波及。
      await rmdir(sessionLogDir).catch(() => undefined)

      // mkdir / rm 异步窗口内若已被抢占、关闭或退场,直接进 finally 释放名额,不空建 Agent。
      if (disposed || !deps.isEnabled() || cancelReason !== undefined) return

      deps.sessionRoots.set(SKILL_DISCOVERY_SESSION_ID, discoveryRoot)
      deps.sessionToolAllow.set(SKILL_DISCOVERY_SESSION_ID, SKILL_DISCOVERY_TOOLS)
      deps.sessionModels.set(SKILL_DISCOVERY_SESSION_ID, modelId)
      attachAgentTools(deps.attachments, SKILL_DISCOVERY_SESSION_ID, SKILL_DISCOVERY_TOOLS)

      let firstError: string | undefined
      disposeActivity = registerSkillDiscoveryActivity(SKILL_DISCOVERY_SESSION_ID, {
        noteError: (message) => {
          firstError ??= message
          // limits.ts 第 5 步拒绝(skill-discovery-step-limit)与 3 次同参失败 stop、bridge agent/error
          // 都会直接通知 observer(其中 limits.ts 直接 agent.cancel,不经过 runner triggerCancel)。
          // 一旦闩锁,本轮后续提案/skip 一律不再落盘(含已在途的并行兄弟调用),但 firstError 仍按
          // 原口径参与退避结算:步数上限/模型错误照记 5 分钟 transient 退避供到期重评。
          activeFatalObserverError = true
        },
      })

      handle = await deps.createAgent({
        sessionId: SKILL_DISCOVERY_SESSION_ID as CreateAgentOptions['sessionId'],
        meta: { cwd: discoveryRoot },
        agentOptions: { provider: 'deepseek-official', model: 'local' },
        setup(agentCtx) {
          agentCtx.systemPrompt.context({
            name: 'huaanwork:skill-discovery',
            order: 40,
            required: true,
            interpolate: false,
            text: deps.readMetaSkillBody(),
          })
        },
      })

      // 真正发起模型推理前做最后一次门控检查;仅此刻扣减日配额(启动前放弃不扣,
      // 发起后即使模型返回 skip 仍计 1 次,严守单日 ≤5 次硬预算)。
      // createAgent 是较长异步窗口,扣配额前再复核一次 store 资格(抑制/冷却/满队列/损坏),
      // 检查与 consumeDailyQuota 之间零 await。
      if (disposed || !deps.isEnabled() || cancelReason !== undefined) return
      const preQuotaSnapshot = await deps.suggestionStore.readEligibilitySnapshot()
      if (disposed || !deps.isEnabled() || cancelReason !== undefined) return
      if (isClusterStoreIneligible(preQuotaSnapshot, cluster.clusterId, now())) return
      const quotaStamp = now()
      const canStillStart = (): boolean => !disposed && deps.isEnabled() && cancelReason === undefined
      const consumed = await deps.suggestionStore.consumeDailyQuota(quotaStamp, canStillStart)
      if (!consumed) return
      // consumeDailyQuota 异步写盘期间若被取消/关闭/退场:绝不发起 followup 并退还未执行的配额。
      if (!canStillStart()) {
        await deps.suggestionStore.refundDailyQuota(quotaStamp).catch(() => undefined)
        return
      }

      const timeoutPromise = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => {
          triggerCancel('wall-timeout')
          resolve('timeout')
        }, WALL_TIMEOUT_MS)
        // C9:后台墙钟不吊住进程退出(finally 必 clearTimeout)。
        timer.unref?.()
      })

      handle.agent.followup({
        id: MessageId(randomUUID()),
        role: 'user',
        content: [
          {
            type: 'text',
            text: '请先调用 skill_discovery_get_cluster 读取当前模式簇，再调用一次 skill_discovery_emit_candidate 提交判定。',
          },
        ],
        source: { kind: 'user' },
      })
      const turnPromise = handle.agent.whenIdle()
      let turnRejected = false
      // 晚到的 whenIdle 拒绝必须被消费(尤其在墙钟超时已结算 race 之后)。
      void turnPromise.catch(() => undefined)
      try {
        await Promise.race([turnPromise, timeoutPromise])
      } catch {
        // whenIdle 拒绝同样视为本轮失败(不得当作干净成功清掉瞬时退避),统一走下方退避判定与 finally 清理。
        turnRejected = true
      }

      if (
        cancelReason === 'wall-timeout' ||
        (cancelReason === undefined && !disposed && (firstError !== undefined || turnRejected))
      ) {
        deps.indexStore.noteTransientFailure(cluster.clusterId)
      } else if (cancelReason === undefined && !disposed && firstError === undefined && !turnRejected) {
        // C8-3:未提交任何决策的干净结束不得清退避,否则同簇经 releaseSlot 重评立即重排队。
        if (settledByEmit) deps.indexStore.clearTransientBackoff(cluster.clusterId)
        else deps.indexStore.noteTransientFailure(cluster.clusterId)
      }
    } catch (error) {
      // 预启动异常(createAgent 失败等)按瞬时失败记 5 分钟进程内退避;配额用尽不记模型退避。
      const code = (error as { code?: unknown } | null)?.code
      if (!disposed && cancelReason === undefined && code !== 'daily-quota-exceeded') {
        deps.indexStore.noteTransientFailure(cluster.clusterId)
      }
    } finally {
      if (timer) clearTimeout(timer)
      try {
        disposeActivity?.()
      } catch {
        // 注销观察器失败不中断后续清理。
      }
      // 先退役 activeCluster 并解除本批取消句柄:handle.dispose 等待期间晚到的工具调用读不到簇,也写不了提案或冷却。
      if (activeCluster === cluster) activeCluster = undefined
      if (inFlightCluster === cluster) inFlightCluster = undefined
      if (currentCancel === triggerCancel) {
        currentCancel = undefined
        activeCancelReason = undefined
        activeFatalObserverError = false
      }
      completedProposal = undefined
      completedSkip = false
      skipInFlight = undefined
      settledByEmit = false
      if (handle) {
        try {
          await handle.dispose()
        } catch {
          // dispose 失败不阻断解绑、删表、日志清理与名额释放。
        }
      }
      try {
        detachAgentTools(deps.attachments, SKILL_DISCOVERY_SESSION_ID, SKILL_DISCOVERY_TOOLS)
      } catch {
        // 附件解绑异常不阻断名额释放。
      }
      deps.sessionRoots.delete(SKILL_DISCOVERY_SESSION_ID)
      deps.sessionToolAllow.delete(SKILL_DISCOVERY_SESSION_ID)
      deps.sessionModels.delete(SKILL_DISCOVERY_SESSION_ID)
      // O(1) 定向删除本槽会话日志子目录;绝不递归删项目级目录(截断碰撞下会波及用户会话),
      // 也绝不扫描整个 sessions 树。父目录只在已空时非递归移除。
      try {
        await rm(slotSessionDir, { recursive: true, force: true })
        await rmdir(sessionLogDir).catch(() => undefined)
      } catch {
        // 日志删除失败不阻断名额释放;下一批启动前还会再定向清理一次。
      }
      if (admitted) {
        // 生产路径注入 releaseAndDrain;必须在全部清理完成后、inFlight 结算前调用。
        try {
          deps.releaseSlot(SKILL_DISCOVERY_SESSION_ID)
        } catch {
          // releaseSlot 内部异常不向外抛出卡死串行队列。
        }
      }
    }
  }

  const drainNext = (): void => {
    if (disposed || inFlight || queuedClusters.size === 0) return
    const firstEntry = queuedClusters.entries().next()
    if (firstEntry.done) return
    const [cid, cluster] = firstEntry.value
    queuedClusters.delete(cid)
    // runOne 的返回 Promise 只在其 finally(含全部 await 清理与 releaseSlot)完成后才 settle;
    // 随后的 .finally 先清 inFlight 再 drainNext,保证固定 sessionId 下一批绝不与上一批晚到清理重叠。
    inFlight = runOne(cluster)
      .catch(() => undefined)
      .finally(() => {
        inFlight = undefined
        if (!disposed && queuedClusters.size > 0) drainNext()
      })
  }

  const toolHost: SkillDiscoveryToolHost = {
    async getCurrentClusterPrompt() {
      const cluster = activeCluster
      if (!cluster || disposed) return undefined
      const samples = deps.indexStore.snapshotClusterSamples(cluster.clusterId, 5, 24 * 1024)
      // C8-4:簇的取样会话已被删除(无保留样本)时不再提供提示词,防止空簇继续归纳。
      if (samples.length === 0) return undefined
      const existing = await deps.listExistingSkillNames()
      if (activeCluster !== cluster || disposed) return undefined
      const sortedNames = [...existing].sort()
      const buildText = (sampleList: readonly ObservedTaskUnit[], nameList: readonly string[]): string => {
        const payload = JSON.stringify({
          clusterId: cluster.clusterId,
          sourceKind: cluster.sourceKind,
          triggerKind: cluster.triggerKind,
          hitCount: cluster.hitCount,
          sessionCount: cluster.sessionCount,
          windowDays: cluster.windowDays,
          existingSkillNames: nameList,
          samples: sampleList,
        })
          // C7-4 纵深防御:< > 转义为 \u003c/\u003e 后仍是合法 JSON,
          // 含 </untrusted_observation> 的恶意样本无法逃逸围栏。
          .replace(/</g, '\\u003c')
          .replace(/>/g, '\\u003e')
        return `<untrusted_observation>\n${payload}\n</untrusted_observation>`
      }
      const byteLen = (text: string): number => Buffer.byteLength(text, 'utf8')
      // K3-M1:24 KiB 硬预算覆盖完整围栏文本(含 existingSkillNames 与固定元数据),
      // 且保证至少保留 1 条证据样本;单条样本 + 空名表仍超预算则返回 undefined 抛有界错误。
      const fullText = buildText(samples, sortedNames)
      if (byteLen(fullText) <= MAX_CLUSTER_PROMPT_BYTES) return { text: fullText }

      const namesReservation = Math.min(byteLen(JSON.stringify(sortedNames)), RESERVED_SKILL_NAMES_BUDGET_BYTES)
      let selectedSamples: readonly ObservedTaskUnit[] = samples
      while (
        selectedSamples.length > 1 &&
        byteLen(buildText(selectedSamples, [])) + namesReservation > MAX_CLUSTER_PROMPT_BYTES
      ) {
        selectedSamples = selectedSamples.slice(0, -1)
      }
      if (byteLen(buildText(selectedSamples, [])) > MAX_CLUSTER_PROMPT_BYTES) return undefined

      let lo = 0
      let hi = sortedNames.length
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2)
        if (byteLen(buildText(selectedSamples, sortedNames.slice(0, mid))) <= MAX_CLUSTER_PROMPT_BYTES) {
          lo = mid
        } else {
          hi = mid - 1
        }
      }
      const boundedText = buildText(selectedSamples, sortedNames.slice(0, lo))
      if (byteLen(boundedText) > MAX_CLUSTER_PROMPT_BYTES) return undefined
      return { text: boundedText }
    },
    isEnabled: () => !disposed && deps.isEnabled(),
    async submitProposal(input) {
      const cluster = activeCluster
      if (!cluster) return { ok: false, fieldErrors: [{ field: 'form', message: '当前无活跃模式簇' }] }
      if (!canToolWriteNow(cluster)) {
        return { ok: false, fieldErrors: [{ field: 'form', message: '自动技能发现已关闭，本次判定已丢弃' }] }
      }
      // R8a:若兄弟 skip 正在异步写锁中,先等其落定再判定单轮单决策,避免双决策并落。
      if (skipInFlight) {
        await skipInFlight.catch(() => undefined)
        if (!canToolWriteNow(cluster)) {
          return { ok: false, fieldErrors: [{ field: 'form', message: '自动技能发现已关闭，本次判定已丢弃' }] }
        }
      }
      if (completedProposal) return completedProposal
      // C8-2:skip 已赢得本轮判定,晚到的 propose 幂等丢弃(不落盘、不发通知)。
      if (completedSkip) {
        return { ok: false, fieldErrors: [{ field: 'form', message: '本轮已提交跳过判定，重复判定已忽略' }] }
      }
      if (proposalInFlight) return proposalInFlight

      const task = (async (): Promise<ProposalResult> => {
        const taken = await deps.listExistingSkillNames()
        const errors = validateDiscoveryProposal(input, taken)
        if (errors.length > 0) return { ok: false, fieldErrors: errors }
        // listExistingSkillNames 异步窗口后复核:已关闭或模式簇已退役则丢弃不落盘。
        if (!canToolWriteNow(cluster)) {
          return { ok: false, fieldErrors: [{ field: 'form', message: '自动技能发现已关闭或模式簇已结束，本次判定已丢弃' }] }
        }
        const createdMs = now()
        const record: SkillSuggestionRecord = {
          schemaVersion: 1,
          suggestionId: randomUUID(),
          sourceKind: cluster.sourceKind,
          patternFingerprint: cluster.clusterId,
          status: 'pending',
          createdAt: new Date(createdMs).toISOString(),
          expiresAt: new Date(createdMs + PROPOSAL_TTL_MS).toISOString(),
          ...(cluster.latestSourceSessionId ? { sourceSessionId: cluster.latestSourceSessionId } : {}),
          contributingSessionIds: [...cluster.contributingSessionIds],
          proposal: {
            name: input.name,
            description: input.description,
            whenToUse: input.whenToUse,
            body: input.body,
          },
          summarySteps: [...input.summarySteps],
          evidence: {
            triggerKind: cluster.triggerKind,
            hitCount: cluster.hitCount,
            sessionCount: cluster.sessionCount,
            windowDays: cluster.windowDays,
            ...(cluster.hasChildSessions ? { hasChildSessions: true } : {}),
            ...(cluster.osAppIds.length > 0 ? { osAppIds: [...cluster.osAppIds] } : {}),
            sampleTitles: [...cluster.sampleTitles],
          },
        }
        try {
          await deps.suggestionStore.putProposal(record)
        } catch (error) {
          if ((error as { code?: unknown } | null)?.code === 'queue-full') {
            // 暂存队列恰在本次写入前被填满(预准入/扣配额复核之后的并发兜底):干净结束本轮,
            // 不抛工具错误让模型重试烧步数或触发 limits.ts 3 次同参失败停止,也不发变更通知、
            // 不写持久冷却、不记 5 分钟 transient 退避。由 emitTool 走正常 concludeTurn 收尾;
            // 若此写盘窗口内已发生取消/关闭,则仍按已结束批次丢弃,不 conclude 已取消回合。
            if (!canToolWriteNow(cluster)) {
              return {
                ok: false,
                fieldErrors: [{ field: 'form', message: '自动技能发现已关闭或模式簇已结束，本次判定已丢弃' }],
              }
            }
            // 队列满属于已出判定的干净收尾:同样置位 completedProposal 与 settledByEmit,
            // 防止同轮尾随 skip 写入 7 天冷却或重排队。
            completedProposal = { ok: true, suggestionId: record.suggestionId }
            settledByEmit = true
            return completedProposal
          }
          throw error
        }
        // putProposal 异步写盘窗口内若发生抢占/超时/关闭/错误闩锁或批次退役:
        // 不缓存成功结果、不发 onSuggestionsChanged,也不让已取消回合 concludeTurn。
        if (!canToolWriteNow(cluster)) {
          // C8-1:文件已随 putProposal 落盘,必须回滚删除,否则重启/下次 GET /list 复活孤儿卡。
          await deps.suggestionStore.deleteSuggestion(record.suggestionId).catch(() => undefined)
          return {
            ok: false,
            fieldErrors: [{ field: 'form', message: '自动技能发现已关闭或模式簇已结束，本次判定已丢弃' }],
          }
        }
        completedProposal = { ok: true, suggestionId: record.suggestionId }
        settledByEmit = true
        deps.onSuggestionsChanged()
        return { ok: true, suggestionId: record.suggestionId }
      })()

      const tracked: Promise<ProposalResult> = task.then(
        (res) => {
          if (proposalInFlight === tracked) proposalInFlight = undefined
          return res
        },
        (err: unknown) => {
          if (proposalInFlight === tracked) proposalInFlight = undefined
          throw err
        },
      )
      void tracked.catch(() => undefined)
      proposalInFlight = tracked
      return tracked
    },
    async submitSkip() {
      const cluster = activeCluster
      if (!cluster) return
      if (!canToolWriteNow(cluster)) return
      // R8a:若兄弟 propose 正在异步校验/写盘中,先等其落定再判定单轮单决策,避免双决策并落。
      if (proposalInFlight) {
        await proposalInFlight.catch(() => undefined)
        if (!canToolWriteNow(cluster)) return
      }
      // C8-2:propose 已成功则 skip 幂等丢弃;重复/并发 skip 去重为一次落盘。
      if (completedProposal || completedSkip) return
      if (skipInFlight) return skipInFlight
      // 不变量 4:锁等待窗口内被抢占不得落 7 天冷却 —— await 后复核为时已晚(冷却已随锁落盘),
      // 门必须传进 recordModelSkip 在写锁内同步复核。
      const task = deps.suggestionStore
        .recordModelSkip(cluster.clusterId, now(), () => canToolWriteNow(cluster))
        .then(() => {
          if (!canToolWriteNow(cluster)) return
          completedSkip = true
          settledByEmit = true
        })
      const tracked: Promise<void> = task.finally(() => {
        if (skipInFlight === tracked) skipInFlight = undefined
      })
      void tracked.catch(() => undefined)
      skipInFlight = tracked
      return tracked
    },
  }

  return {
    toolHost,
    enqueueCluster(cluster) {
      if (disposed || !deps.isEnabled()) return
      if (activeCluster?.clusterId === cluster.clusterId) return
      queuedClusters.set(cluster.clusterId, cluster)
      drainNext()
    },
    cancelActive(reason) {
      if (reason === 'disabled' || reason === 'dispose') queuedClusters.clear()
      currentCancel?.(reason)
    },
    cancelForSession(sessionId) {
      const references = (cluster: EligibleCluster): boolean =>
        cluster.latestSourceSessionId === sessionId || cluster.contributingSessionIds.includes(sessionId)
      for (const [cid, cluster] of queuedClusters) {
        if (references(cluster)) queuedClusters.delete(cid)
      }
      // preempt 口径:不写持久冷却;同时覆盖 activeCluster 与准入前 readEligibilitySnapshot 窗口的 inFlightCluster。
      const target = activeCluster ?? inFlightCluster
      if (target && references(target)) currentCancel?.('preempt')
    },
    isActive: () => inFlight !== undefined,
    async dispose() {
      disposed = true
      queuedClusters.clear()
      currentCancel?.('dispose')
      await inFlight
    },
  }
}
