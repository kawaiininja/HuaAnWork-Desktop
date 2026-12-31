import { useState } from 'react'
import type { SkillSuggestionItem } from './rpc-types.ts'

export interface SkillSuggestionCardProps {
  item: SkillSuggestionItem
  /** Host disconnected / unavailable: disables every action on the card. */
  unavailable: boolean
  /** Parent-controlled in-flight lock keyed by suggestionId (prevents double submit). */
  busy: boolean
  error?: string
  nameConflict?: boolean
  onAccept: () => void
  onEdit: () => void
  onRenameAndSave: () => void
  onDismiss: () => void
  onSuppress: () => void
  onOpenSettings: () => void
}

const PREVIEW_THRESHOLD_LINES = 12
const PREVIEW_COLLAPSED_LINES = 8

/**
 * Neutral confirmation card for pending skill suggestions (never uses approval styling).
 * Bodies longer than 12 lines collapse to 8 and keep 「确认保存至本地」 disabled until expanded.
 * Expansion unlock is scoped to `suggestionId`, so reusing this instance for a different
 * candidate in the same dock/queue slot never inherits a previous card's expanded state.
 */
export function SkillSuggestionCard({
  item,
  unavailable,
  busy,
  error,
  nameConflict,
  onAccept,
  onEdit,
  onRenameAndSave,
  onDismiss,
  onSuppress,
  onOpenSettings,
}: SkillSuggestionCardProps) {
  // 末尾单个换行是排版收尾而非额外一行：不去掉尾部空串会把 12 行正文误判成 13 行而强制展开。
  const rawLines = item.proposal.body.split(/\r?\n/)
  const lines =
    rawLines.length > 1 && rawLines[rawLines.length - 1] === '' ? rawLines.slice(0, -1) : rawLines
  const needsExpand = lines.length > PREVIEW_THRESHOLD_LINES
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const expanded = !needsExpand || expandedId === item.suggestionId
  const visibleBody = expanded ? item.proposal.body : lines.slice(0, PREVIEW_COLLAPSED_LINES).join('\n')
  const disabled = unavailable || busy
  const confirmDisabled = disabled || !expanded

  const sourceBadge =
    item.sourceKind === 'os-activity'
      ? '来自系统操作模式 · 不记录明文击键'
      : item.evidence.hasChildSessions
        ? '来自应用内会话 · 含子代理协作'
        : '来自应用内会话'

  const triggerText =
    item.evidence.triggerKind === 'cross-session'
      ? `近 ${item.evidence.windowDays} 天在 ${item.evidence.sessionCount} 个${item.sourceKind === 'os-activity' ? '独立片段' : '会话'}中重复出现`
      : `单${item.sourceKind === 'os-activity' ? '日' : '会话'}内重复出现 ${item.evidence.hitCount} 次`

  return (
    <section
      className="skill-suggestion-card"
      aria-label={`待确认技能建议：${item.proposal.name}`}
      aria-busy={busy}
    >
      <div className="skill-suggestion-privacy">
        <span>
          轨迹与候选仅存本机，确认前不写入技能库；后台归纳使用当前允许的模型端点（应用内本地模型会话绝不外发公网；系统操作模式在公网开启且无可用局域网模型时可能经公网端点归纳）。
        </span>
        <button type="button" className="filter-tab" disabled={unavailable} onClick={onOpenSettings}>
          设置 → 权限
        </button>
      </div>

      <header className="skill-suggestion-header">
        <span className="skill-suggestion-source">{sourceBadge}</span>
        <strong>{item.proposal.name}</strong>
        <p>{item.proposal.description}</p>
        <p className="hint">触发场景：{item.proposal.whenToUse}</p>
      </header>

      <div className="skill-suggestion-summary">
        <span className="hint">摘要</span>
        <ul>
          {item.summarySteps.map((step, index) => (
            // 摘要步骤文本可能重复，纯文本 key 会冲突并让 React 复用错行。
            <li key={`${index}-${step}`}>{step}</li>
          ))}
        </ul>
      </div>

      <div className="skill-suggestion-evidence hint">
        <span>{triggerText}</span>
        {item.evidence.sampleTitles.length > 0 ? (
          <span> · 样本：{item.evidence.sampleTitles.join(' / ')}</span>
        ) : null}
      </div>

      <div className="skill-suggestion-body">
        <pre>{visibleBody}</pre>
        {needsExpand && !expanded ? (
          <button
            type="button"
            className="filter-tab"
            disabled={unavailable}
            onClick={() => setExpandedId(item.suggestionId)}
          >
            {`展开完整技能正文（共 ${lines.length} 行）`}
          </button>
        ) : null}
        <p className="hint">
          {needsExpand && !expanded
            ? '请先展开查看完整正文，或点击「编辑后保存」'
            : '保存的指令将在手动启用后指导模型执行，请先确认内容无误。'}
        </p>
      </div>

      {error || nameConflict ? (
        <p className="banner error" role="alert">
          {error ?? '已存在同名技能'}{' '}
          {nameConflict ? (
            <button type="button" className="filter-tab" disabled={disabled} onClick={onRenameAndSave}>
              改名后保存
            </button>
          ) : null}
        </p>
      ) : null}

      <footer className="skill-suggestion-actions">
        <button type="button" className="btn-dark" disabled={confirmDisabled} onClick={onAccept}>
          确认保存至本地
        </button>
        <button type="button" className="filter-tab" disabled={disabled} onClick={onEdit}>
          编辑后保存
        </button>
        <span className="composer-spacer" />
        <button type="button" className="filter-tab" disabled={disabled} onClick={onDismiss}>
          暂不保存
        </button>
        <button type="button" className="filter-tab" disabled={disabled} onClick={onSuppress}>
          不再提醒此类（仅抑制这一类操作模式）
        </button>
      </footer>
    </section>
  )
}

export default SkillSuggestionCard
