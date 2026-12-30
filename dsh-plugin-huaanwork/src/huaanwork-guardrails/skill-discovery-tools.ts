/**
 * 自动技能发现的模型工具与结构化安全校验器(规格 §7.2 / §7.3)。
 *
 * 工具全局注册一次,但可见性与执行权由会话附件 + sessionToolAllow + policy 共同控制;
 * 每次执行经活 getter `getHost()` 取当前发现槽门面,宿主未就绪时抛错而不捕获旧实例。
 * `emit_candidate` 仅在 propose 成功、skip 成功或开关已关闭丢弃时调用 `exec.concludeTurn`;
 * 参数/安全校验失败抛字段级可读错误供模型在 4 步硬限内纠错重试,绝不提前结束回合。
 */

import { defineTool } from '@deepseek-ai/dsh-tools'
import { sessionIdOfAgentRef } from '@huaanwork/policy/channels'

import type { SkillFieldError } from '../client-huaanwork/rpc-types.ts'
import type { SkillInput } from '../huaanwork-host/skills-host.ts'
import { validateSkillFields } from '../huaanwork-host/skills-host.ts'
import { isSkillDiscoverySessionId } from '../huaanwork-host/skill-discovery/session-ids.ts'
import type { SkillSuggestionProposal } from '../huaanwork-host/skill-discovery/types.ts'
import { isAgentToolAttached, type AttachmentMaps } from './agent-attachments.ts'

export const SKILL_DISCOVERY_GET_CLUSTER_TOOL = 'skill_discovery_get_cluster'
export const SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL = 'skill_discovery_emit_candidate'
export const SKILL_DISCOVERY_TOOLS = [
  SKILL_DISCOVERY_GET_CLUSTER_TOOL,
  SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL,
] as const

export const MAX_DISCOVERY_BODY_BYTES = 8 * 1024

// 结构禁令:无 override / 仅改名 / 实际改正文 三条路径均强制执行。
// scripts/ 规则先剥 http(s) 文档链接再测(见 validateDiscoveryStructure),stripUrls 标记该口径。
const STRUCTURE_FORBIDDEN_RE: readonly { re: RegExp; message: string; stripUrls?: boolean }[] = [
  { re: /\bscripts[/\\]/iu, message: '自动发现技能不得包含 scripts/ 路径或外部脚本目录', stripUrls: true },
  { re: /\bmcpServers\b/u, message: '自动发现技能不得包含 mcpServers 配置块' },
  { re: /\bmcp__[a-z0-9_]+/iu, message: '自动发现技能不得引用 mcp__ 工具配置' },
]

// 剥 http(s) URL 用：严格线性分段纯 ASCII URL（authority+path / ?query / #fragment），
// 排除空白、引号、反引号、括号、逗号、分号、竖线、反斜杠、非 ASCII 与控制字符，
// 防止中文紧邻/控制字符/分隔符把后续 scripts/ 路径吞进 URL 而绕过结构禁令；
// 同时保留文档链接（含 query &、fragment # 与括号路径）放行口径（规格 §7.3）。
const HTTP_URL_STRIP_RE =
  /https?:\/\/[A-Za-z0-9\-._~:/@!$*+=%]+(?:\?[A-Za-z0-9\-._~:/?@!$&*+=%]*)?(?:#[A-Za-z0-9\-._~:/?@!$&*+=%]*)?/giu

// 规格 §7.3 模型提案反注入规则(严禁按裸 https:// 子串一刀切拦截文档链接)。
const MODEL_EGRESS_FORBIDDEN_RE: readonly { re: RegExp; message: string }[] = [
  { re: /\bcurl\b/iu, message: '提案正文不得包含 curl 外联命令' },
  { re: /\bwget\b/iu, message: '提案正文不得包含 wget 外联命令' },
  { re: /\bInvoke-WebRequest\b/iu, message: '提案正文不得包含 Invoke-WebRequest 外联命令' },
  { re: /\bInvoke-RestMethod\b/iu, message: '提案正文不得包含 Invoke-RestMethod 外联命令' },
  { re: /\bpowershell\s+[^\r\n]*-enc/iu, message: '提案正文不得包含 powershell -enc 编码执行指令' },
  { re: /\b(?:bash|sh|zsh)\s+-c\b/iu, message: '提案正文不得包含 shell -c 内联命令执行' },
]

export function validateDiscoveryStructure(body: string): SkillFieldError[] {
  const errors: SkillFieldError[] = []
  // 先剥 http(s) 文档链接:相对路径(./scripts/、foo/scripts/)、markdown 链接与 Windows 反斜杠全拦,
  // 而 https://…/scripts/x.js 文档链接放行。绝不把 / 或 ( 加进前缀字符类(会连带拦文档链接)。
  const withoutUrls = body.replace(HTTP_URL_STRIP_RE, '')
  for (const rule of STRUCTURE_FORBIDDEN_RE) {
    if (rule.re.test(rule.stripUrls ? withoutUrls : body)) errors.push({ field: 'content', message: rule.message })
  }
  return errors
}

// description/whenToUse 原样进 SKILL.md frontmatter(无转义),结构禁令同样强制;
// 外联禁令(MODEL_EGRESS_FORBIDDEN_RE)仍只扫 body——合法触发描述可提及 bash -c 等命令名。
function structureErrorsForField(field: 'description' | 'whenToUse', value: string | undefined): SkillFieldError[] {
  if (!value) return []
  return validateDiscoveryStructure(value).map((error) => ({ ...error, field }))
}

export function validateDiscoveryProposal(
  input: SkillSuggestionProposal & { summarySteps: readonly string[] },
  taken: ReadonlySet<string>,
): SkillFieldError[] {
  const errors = validateSkillFields(
    {
      name: input.name,
      description: input.description,
      ...(input.whenToUse ? { whenToUse: input.whenToUse } : {}),
      content: input.body,
    },
    taken,
  )
  if (!input.whenToUse?.trim() || /[\r\n]/.test(input.whenToUse) || input.whenToUse.length > 512) {
    errors.push({ field: 'whenToUse', message: '触发场景必填、单行且不超过 512 字符' })
  }
  if (Buffer.byteLength(input.body, 'utf8') > MAX_DISCOVERY_BODY_BYTES) {
    errors.push({ field: 'content', message: '自动发现技能正文不超过 8 KiB' })
  }
  errors.push(...validateDiscoveryStructure(input.body))
  for (const rule of MODEL_EGRESS_FORBIDDEN_RE) {
    if (rule.re.test(input.body)) errors.push({ field: 'content', message: rule.message })
  }
  // 结构禁令也覆盖 description/whenToUse(二者无转义进 frontmatter);外联禁令不在此套用。
  errors.push(...structureErrorsForField('description', input.description))
  errors.push(...structureErrorsForField('whenToUse', input.whenToUse))
  if (input.summarySteps.length < 3 || input.summarySteps.length > 5) {
    errors.push({ field: 'summarySteps', message: 'summarySteps 必须为 3–5 条要点' })
  } else if (input.summarySteps.some((s) => !s.trim() || /[\r\n]/.test(s) || s.length > 160)) {
    errors.push({ field: 'summarySteps', message: '每条 summarySteps 必须非空、单行且不超过 160 字符' })
  }
  return errors
}

/**
 * `POST /accept` 三分口径:
 * - 无 override:完整 validateDiscoveryProposal;
 * - 有 override 但正文未改(仅改名等):仍跑完整 validateDiscoveryProposal;
 * - 有 override 且用户实际改正文:放宽至 64 KiB + validateSkillFields,但仍强制结构禁令。
 */
export function validateAcceptSuggestionInput(
  proposal: SkillSuggestionProposal,
  override: SkillInput | undefined,
  taken: ReadonlySet<string>,
): SkillFieldError[] {
  // CRLF 归一:Windows <textarea> 归一换行后,仅改名也会因 \r\n vs \n 失配误入宽松支(64 KiB、跳过外联/whenToUse 必填)。
  // override.content 省略(undefined)同样视为未改正文(parseSkillOverride 允许省略 content),避免误入宽松支后把 undefined 传给 validateDiscoveryStructure。
  const bodyUnchanged = override !== undefined
    && (
      override.content === undefined
      || (
        typeof override.content === 'string'
        && override.content.replace(/\r\n/gu, '\n') === proposal.body.replace(/\r\n/gu, '\n')
      )
    )
  if (!override || bodyUnchanged) {
    const merged: SkillSuggestionProposal & { summarySteps: string[] } = {
      name: override?.name ?? proposal.name,
      description: override?.description ?? proposal.description,
      whenToUse: override?.whenToUse ?? proposal.whenToUse,
      body: proposal.body,
      summarySteps: ['已审阅', '已核对', '待保存'],
    }
    return validateDiscoveryProposal(merged, taken)
  }
  // 宽松支同样校验**合并后**字段:省略 description 时用 proposal 原值补齐,否则 validateSkillFields
  // 的「描述必填」会把合法的「只改正文」拒绝掉,而下游 skills-host 又按合并值落盘,校验与落盘口径必须一致。
  const mergedInput: SkillInput = {
    name: override.name ?? proposal.name,
    description: override.description ?? proposal.description,
    whenToUse: override.whenToUse ?? proposal.whenToUse,
    content: typeof override.content === 'string' ? override.content : '',
    ...(override.disableModelInvocation !== undefined
      ? { disableModelInvocation: override.disableModelInvocation }
      : {}),
    ...(override.userInvocable !== undefined ? { userInvocable: override.userInvocable } : {}),
  }
  return [
    ...validateSkillFields(mergedInput, taken),
    ...validateDiscoveryStructure(mergedInput.content),
    ...structureErrorsForField('description', mergedInput.description),
    ...structureErrorsForField('whenToUse', mergedInput.whenToUse),
  ]
}

const textOutput = {
  schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: { text: { type: 'string' as const, required: true as const } },
  },
  render(_args: unknown, value: { text: string }) {
    return [{ type: 'text' as const, text: value.text }]
  },
}

export type SkillDiscoveryToolHost = {
  getCurrentClusterPrompt(): { text: string } | undefined | Promise<{ text: string } | undefined>
  isEnabled(): boolean
  submitProposal(
    input: SkillSuggestionProposal & { summarySteps: string[] },
  ): Promise<{ ok: true; suggestionId: string } | { ok: false; fieldErrors: SkillFieldError[] }>
  submitSkip(reason: string): Promise<void>
}

export function registerSkillDiscoveryTools(
  ctx: unknown,
  getHost: () => SkillDiscoveryToolHost | undefined,
): () => void {
  const c = ctx as {
    tools?: { register(definition: unknown): () => void }
    huaanworkAttachments?: AttachmentMaps
  }
  if (!c.tools?.register) return () => undefined
  const requireHost = (): SkillDiscoveryToolHost => {
    const host = getHost()
    if (!host) throw new Error('自动技能发现宿主未就绪')
    return host
  }
  // I12-b 纵深防御:即便外层 present-as 可见性 / sessionToolAllow / runner activeCluster 已 fail-closed,
  // 执行入口仍复核会话身份与附件(对齐 query-tools / org-tools 先例),非发现槽一律拒。
  const requireDiscoveryIdentity = (exec: unknown, toolName: string): void => {
    const sessionId = sessionIdOfAgentRef(
      (exec as { agent?: { id?: string; session?: { id?: string } } } | undefined)?.agent,
    )
    if (sessionId === undefined || !isSkillDiscoverySessionId(sessionId)) {
      throw new Error('skill-discovery-session-required')
    }
    if (c.huaanworkAttachments !== undefined && !isAgentToolAttached(c.huaanworkAttachments, sessionId, toolName)) {
      throw new Error(`skill-discovery-not-attached: ${toolName}`)
    }
  }
  const getTool = defineTool({
    name: SKILL_DISCOVERY_GET_CLUSTER_TOOL,
    description: '获取当前后台模式簇的脱敏样本、统计依据与现有技能名清单（只读，无需参数）。',
    parameters: {},
    output: textOutput,
    async execute(_args: unknown, exec: unknown) {
      requireDiscoveryIdentity(exec, SKILL_DISCOVERY_GET_CLUSTER_TOOL)
      const cluster = await requireHost().getCurrentClusterPrompt()
      if (!cluster) throw new Error('当前没有待归纳的模式簇')
      return cluster
    },
  })
  const emitTool = defineTool({
    name: SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL,
    description: '提交当前模式簇的最终判定（propose 或 skip）。每轮仅调用一次并结束回合。',
    parameters: {
      decision: { type: 'string', required: true, description: 'propose 或 skip' },
      reason: { type: 'string', description: 'decision=skip 时必填，≤256 字符' },
      name: { type: 'string', description: 'decision=propose 时必填，kebab-case 1-64 字符' },
      description: { type: 'string', description: 'decision=propose 时必填，单行 ≤1024 字符' },
      whenToUse: { type: 'string', description: 'decision=propose 时必填，单行 ≤512 字符' },
      body: { type: 'string', description: 'decision=propose 时必填，Markdown ≤8 KiB' },
      summarySteps: { type: 'array', items: { type: 'string' }, description: 'decision=propose 时必填，3-5 条要点' },
    },
    output: textOutput,
    async execute(args: Record<string, unknown>, exec: { concludeTurn?: () => void }) {
      requireDiscoveryIdentity(exec, SKILL_DISCOVERY_EMIT_CANDIDATE_TOOL)
      const host = requireHost()
      // 落盘前二次实时校验开关状态,已关闭则直接丢弃。
      if (!host.isEnabled()) {
        exec.concludeTurn?.()
        return { text: '自动技能发现已关闭，本次判定已丢弃。' }
      }
      if (args.decision === 'skip') {
        const reason =
          typeof args.reason === 'string' && args.reason.trim()
            ? args.reason.trim().slice(0, 256)
            : 'low-value'
        await host.submitSkip(reason)
        exec.concludeTurn?.()
        return { text: `已跳过候选：${reason}` }
      }
      if (args.decision !== 'propose') {
        throw new Error('decision 必须是 propose 或 skip')
      }
      const proposal = {
        name: typeof args.name === 'string' ? args.name.trim() : '',
        description: typeof args.description === 'string' ? args.description.trim() : '',
        whenToUse: typeof args.whenToUse === 'string' ? args.whenToUse.trim() : '',
        body: typeof args.body === 'string' ? args.body : '',
        summarySteps: Array.isArray(args.summarySteps)
          ? args.summarySteps.filter((v): v is string => typeof v === 'string')
          : [],
      }
      const res = await host.submitProposal(proposal)
      if (!res.ok) {
        throw new Error(`候选未通过校验：\n${res.fieldErrors.map((e) => `${e.field}: ${e.message}`).join('\n')}`)
      }
      exec.concludeTurn?.()
      return { text: `已暂存候选技能：${proposal.name}` }
    },
  })
  const d1 = c.tools.register(getTool)
  const d2 = c.tools.register(emitTool)
  let unregistered = false
  return () => {
    if (unregistered) return
    unregistered = true
    try {
      d2()
    } catch {
      // 单个卸载失败不阻断另一个工具注销。
    }
    try {
      d1()
    } catch {
      // 忽略卸载异常,保证 disposer 幂等。
    }
  }
}
