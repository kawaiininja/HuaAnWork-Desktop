// @vitest-environment jsdom
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import SkillSuggestionCard, { type SkillSuggestionCardProps } from '../../src/client-huaanwork/SkillSuggestionCard.tsx'
import type { SkillSuggestionItem } from '../../src/client-huaanwork/rpc-types.ts'

// Local jsdom harness (same rationale as SkillEditorModal.spec.tsx): @testing-library/react is not
// installed for dsh-plugin-huaanwork, so use createRoot + act with Testing Library-compatible helpers.
const mounted: Array<{ root: Root; container: HTMLDivElement }> = []

function cleanup(): void {
  for (const entry of mounted.splice(0).reverse()) {
    act(() => {
      entry.root.unmount()
    })
    entry.container.remove()
  }
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function render(element: ReactElement): {
  container: HTMLDivElement
  rerender: (next: ReactElement) => void
} {
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  mounted.push({ root, container })
  act(() => {
    root.render(element)
  })
  return {
    container,
    rerender: (next: ReactElement) => {
      act(() => {
        root.render(next)
      })
    },
  }
}

function accessibleName(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label')
  if (ariaLabel) return ariaLabel.replace(/\s+/g, ' ').trim()
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function nameMatches(actual: string, expected: string | RegExp | undefined): boolean {
  if (expected === undefined) return true
  return typeof expected === 'string' ? actual === expected : expected.test(actual)
}

const screen = {
  getByRole(role: string, options?: { name?: string | RegExp }): HTMLElement {
    const found = this.queryByRole(role, options)
    if (!found) throw new Error(`Unable to find role="${role}" name=${String(options?.name)}`)
    return found
  },
  queryByRole(role: string, options?: { name?: string | RegExp }): HTMLElement | null {
    const selector = role === 'button' ? 'button, [role="button"]' : `[role="${role}"]`
    const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector)).filter((el) =>
      nameMatches(accessibleName(el), options?.name),
    )
    if (candidates.length > 1) {
      throw new Error(`Found multiple elements for role="${role}" name=${String(options?.name)}`)
    }
    return candidates[0] ?? null
  },
  getByText(pattern: string | RegExp): HTMLElement {
    const found = this.queryByText(pattern)
    if (!found) throw new Error(`Unable to find text matching ${String(pattern)}`)
    return found
  },
  queryByText(pattern: string | RegExp): HTMLElement | null {
    const matchesText = (text: string): boolean =>
      typeof pattern === 'string' ? text.trim() === pattern : pattern.test(text)
    const matching = Array.from(document.querySelectorAll<HTMLElement>('body *')).filter(
      (el) => el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE' && matchesText(el.textContent ?? ''),
    )
    const innermost = matching.filter((el) => !matching.some((other) => other !== el && el.contains(other)))
    return innermost[0] ?? null
  },
}

const fireEvent = {
  click(el: Element | null): void {
    expect(el).not.toBeNull()
    act(() => {
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    })
  },
}

const longBody = Array.from({ length: 15 }, (_, i) => `第 ${i + 1} 行操作步骤`).join('\n')
const item: SkillSuggestionItem = {
  suggestionId: '22222222-2222-4222-8222-222222222222',
  sourceKind: 'os-activity',
  patternFingerprint: 'os-activity:abc123',
  createdAt: '2026-12-27T10:00:00.000Z',
  expiresAt: '2027-01-26T10:00:00.000Z',
  proposal: {
    name: 'export-report',
    description: '汇总导出报表',
    whenToUse: '每周整理报表时',
    body: longBody,
  },
  summarySteps: ['汇总数据', '生成表格', '校验输出'],
  evidence: {
    triggerKind: 'cross-session',
    hitCount: 4,
    sessionCount: 4,
    windowDays: 14,
    osAppIds: ['excel', 'code'],
    sampleTitles: ['报表整理'],
  },
}

function makeProps(overrides: Partial<SkillSuggestionCardProps> = {}): SkillSuggestionCardProps {
  const base: SkillSuggestionCardProps = {
    item,
    unavailable: false,
    busy: false,
    onAccept: vi.fn(),
    onEdit: vi.fn(),
    onRenameAndSave: vi.fn(),
    onDismiss: vi.fn(),
    onSuppress: vi.fn(),
    onOpenSettings: vi.fn(),
  }
  return { ...base, ...overrides }
}

function numberedBody(count: number, prefix = '步骤'): string {
  return Array.from({ length: count }, (_, i) => `${prefix} ${i + 1}`).join('\n')
}

function withBody(target: SkillSuggestionItem, body: string): SkillSuggestionItem {
  return { ...target, proposal: { ...target.proposal, body } }
}

test('long body gates confirm until expanded and card uses neutral style', () => {
  const onAccept = vi.fn()
  const onEdit = vi.fn()
  const { container } = render(
    <SkillSuggestionCard
      item={item}
      unavailable={false}
      busy={false}
      error="已存在同名技能"
      nameConflict
      onAccept={onAccept}
      onEdit={onEdit}
      onRenameAndSave={onEdit}
      onDismiss={vi.fn()}
      onSuppress={vi.fn()}
      onOpenSettings={vi.fn()}
    />,
  )
  const card = container.querySelector('.skill-suggestion-card')
  expect(card).not.toBeNull()
  expect(card?.className).not.toContain('approval')
  expect(screen.getByText(/来自系统操作模式 · 不记录明文击键/)).toBeTruthy()
  expect(screen.getByText(/可能经公网端点归纳/)).toBeTruthy()
  expect(screen.getByText(/第 8 行操作步骤/)).toBeTruthy()
  expect(screen.queryByText(/第 15 行操作步骤/)).toBeNull()
  const confirmBtn = screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement
  expect(confirmBtn.disabled).toBe(true)
  expect(screen.getByRole('button', { name: '改名后保存' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '展开完整技能正文（共 15 行）' }))
  expect(screen.getByText(/第 15 行操作步骤/)).toBeTruthy()
  expect(confirmBtn.disabled).toBe(false)
})

test('card never uses approval classes or approval CSS variables anywhere inside it', () => {
  const onAccept = vi.fn()
  const { container } = render(<SkillSuggestionCard {...makeProps({ error: '已存在同名技能', nameConflict: true, onAccept })} />)
  const card = container.querySelector<HTMLElement>('.skill-suggestion-card')
  if (!card) throw new Error('card root not found')
  expect(card.getAttribute('aria-label')).toBe('待确认技能建议：export-report')
  expect(container.querySelector('[class*="approval"]')).toBeNull()
  expect(card.innerHTML).not.toContain('--approval')
  expect(card.style.cssText).toBe('')

  // 折叠态恰好 8 行，展开态恰好 15 行；未展开前不能触发 onAccept。
  const pre = card.querySelector('pre')
  if (!pre) throw new Error('body <pre> not found')
  expect(pre.textContent?.split('\n')).toHaveLength(8)
  expect(pre.textContent).toContain('第 1 行操作步骤')
  expect(pre.textContent).toContain('第 8 行操作步骤')
  expect(pre.textContent).not.toContain('第 9 行操作步骤')
  expect(screen.getByText('请先展开查看完整正文，或点击「编辑后保存」')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: '确认保存至本地' }))
  expect(onAccept).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: '展开完整技能正文（共 15 行）' }))
  expect(card.querySelector('pre')?.textContent?.split('\n')).toHaveLength(15)
  expect(screen.queryByRole('button', { name: /展开完整技能正文/ })).toBeNull()
  expect(screen.getByText('保存的指令将在手动启用后指导模型执行，请先确认内容无误。')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: '确认保存至本地' }))
  expect(onAccept).toHaveBeenCalledTimes(1)
})

test('card renders summary, description, trigger scenario, evidence and exact honest privacy copy', () => {
  render(<SkillSuggestionCard {...makeProps()} />)
  expect(screen.getByText('export-report')).toBeTruthy()
  expect(screen.getByText('汇总导出报表')).toBeTruthy()
  expect(screen.getByText('触发场景：每周整理报表时')).toBeTruthy()
  expect(screen.getByText('摘要')).toBeTruthy()
  for (const step of ['汇总数据', '生成表格', '校验输出']) {
    expect(screen.getByText(step)).toBeTruthy()
  }
  expect(screen.getByText(/近 14 天在 4 个独立片段中重复出现/)).toBeTruthy()
  expect(screen.getByText(/样本：报表整理/)).toBeTruthy()
  const privacy = document.querySelector('.skill-suggestion-privacy')?.textContent ?? ''
  expect(privacy).toContain('轨迹与候选仅存本机，确认前不写入技能库')
  expect(privacy).toContain('后台归纳使用当前允许的模型端点')
  expect(privacy).toContain('应用内本地模型会话绝不外发公网；系统操作模式在公网开启且无可用局域网模型时可能经公网端点归纳')
  expect(screen.getByRole('button', { name: '设置 → 权限' })).toBeTruthy()
})

test('≤12 lines (boundary 12 and short 3) are fully visible by default with confirm enabled', () => {
  for (const lineCount of [3, 12]) {
    const body = numberedBody(lineCount)
    const onAccept = vi.fn()
    const { container } = render(
      <SkillSuggestionCard {...makeProps({ item: withBody(item, body), onAccept })} />,
    )
    const pre = container.querySelector('pre')
    if (!pre) throw new Error('body <pre> not found')
    expect(pre.textContent).toBe(body)
    expect(pre.textContent?.split('\n')).toHaveLength(lineCount)
    expect(screen.queryByRole('button', { name: /展开完整技能正文/ })).toBeNull()
    const confirmBtn = screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement
    expect(confirmBtn.disabled).toBe(false)
    fireEvent.click(confirmBtn)
    expect(onAccept).toHaveBeenCalledTimes(1)
    cleanup()
  }
})

test('13 lines crosses the >12 threshold: 8 collapsed, confirm disabled until expanded', () => {
  const body = numberedBody(13)
  const { container } = render(<SkillSuggestionCard {...makeProps({ item: withBody(item, body) })} />)
  expect(container.querySelector('pre')?.textContent?.split('\n')).toHaveLength(8)
  expect(screen.getByRole('button', { name: '展开完整技能正文（共 13 行）' })).toBeTruthy()
  expect((screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement).disabled).toBe(true)
})

test('CRLF line endings are counted and sliced by line without stray carriage returns', () => {
  const body = Array.from({ length: 14 }, (_, i) => `CRLF ${i + 1}`).join('\r\n')
  const { container } = render(<SkillSuggestionCard {...makeProps({ item: withBody(item, body) })} />)
  expect(container.querySelector('pre')?.textContent?.split('\n')).toHaveLength(8)
  expect(container.querySelector('pre')?.textContent).not.toContain('\r')
  expect(screen.getByRole('button', { name: '展开完整技能正文（共 14 行）' })).toBeTruthy()
})

test('unavailable=true disables every rendered button on the card', () => {
  const props = makeProps({
    unavailable: true,
    busy: false,
    error: 'Host 连接不可用',
    nameConflict: true,
  })
  const { container } = render(<SkillSuggestionCard {...props} />)
  const buttons = Array.from(container.querySelectorAll('button'))
  // 隐私设置、展开正文、改名后保存、确认保存、编辑后保存、暂不保存、不再提醒此类 —— 共 7 个全部渲染且禁用。
  expect(buttons).toHaveLength(7)
  for (const button of buttons) {
    expect(button.disabled).toBe(true)
  }

  fireEvent.click(screen.getByRole('button', { name: '确认保存至本地' }))
  fireEvent.click(screen.getByRole('button', { name: '编辑后保存' }))
  fireEvent.click(screen.getByRole('button', { name: '改名后保存' }))
  fireEvent.click(screen.getByRole('button', { name: '暂不保存' }))
  fireEvent.click(screen.getByRole('button', { name: '不再提醒此类（仅抑制这一类操作模式）' }))
  fireEvent.click(screen.getByRole('button', { name: '设置 → 权限' }))
  fireEvent.click(screen.getByRole('button', { name: /展开完整技能正文/ }))

  expect(props.onAccept).not.toHaveBeenCalled()
  expect(props.onEdit).not.toHaveBeenCalled()
  expect(props.onRenameAndSave).not.toHaveBeenCalled()
  expect(props.onDismiss).not.toHaveBeenCalled()
  expect(props.onSuppress).not.toHaveBeenCalled()
  expect(props.onOpenSettings).not.toHaveBeenCalled()
  // 正文也未因点击禁用态「展开」按钮而泄露展开。
  expect(screen.queryByText(/第 15 行操作步骤/)).toBeNull()
})

test('busy=true applies per-card double-click lock with exact four action labels preserved', () => {
  const props = makeProps({
    busy: true,
    unavailable: false,
    error: '已存在同名技能',
    nameConflict: true,
    item: withBody(item, numberedBody(5)),
  })
  render(<SkillSuggestionCard {...props} />)

  // 四个动作标签在 busy 时保持精确文案不变，不被「保存中…」等文案替换导致无法按名定位/读屏。
  for (const label of ['确认保存至本地', '编辑后保存', '暂不保存', '不再提醒此类（仅抑制这一类操作模式）', '改名后保存']) {
    const button = screen.getByRole('button', { name: label }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    fireEvent.click(button)
  }
  expect(props.onAccept).not.toHaveBeenCalled()
  expect(props.onEdit).not.toHaveBeenCalled()
  expect(props.onRenameAndSave).not.toHaveBeenCalled()
  expect(props.onDismiss).not.toHaveBeenCalled()
  expect(props.onSuppress).not.toHaveBeenCalled()

  expect(document.querySelector<HTMLElement>('.skill-suggestion-card')?.getAttribute('aria-busy')).toBe('true')
})

test('unavailable=false and busy=false enables four exact action buttons and settings shortcut with correct callbacks', () => {
  const props = makeProps({ item: withBody(item, numberedBody(4)) })
  const { container } = render(<SkillSuggestionCard {...props} />)

  const confirm = screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement
  const edit = screen.getByRole('button', { name: '编辑后保存' }) as HTMLButtonElement
  const dismiss = screen.getByRole('button', { name: '暂不保存' }) as HTMLButtonElement
  const suppress = screen.getByRole('button', { name: '不再提醒此类（仅抑制这一类操作模式）' }) as HTMLButtonElement
  const settings = screen.getByRole('button', { name: '设置 → 权限' }) as HTMLButtonElement
  for (const button of [confirm, edit, dismiss, suppress, settings]) {
    expect(button.disabled).toBe(false)
  }

  fireEvent.click(dismiss)
  expect(props.onDismiss).toHaveBeenCalledTimes(1)
  expect(props.onSuppress).not.toHaveBeenCalled()
  expect(props.onAccept).not.toHaveBeenCalled()

  fireEvent.click(suppress)
  expect(props.onSuppress).toHaveBeenCalledTimes(1)

  fireEvent.click(edit)
  expect(props.onEdit).toHaveBeenCalledTimes(1)

  fireEvent.click(settings)
  expect(props.onOpenSettings).toHaveBeenCalledTimes(1)

  fireEvent.click(confirm)
  expect(props.onAccept).toHaveBeenCalledTimes(1)

  expect(container.querySelector('[role="alert"]')).toBeNull()
})

test('name-conflict rename action works with or without error string and hides for non-conflict errors', () => {
  const onRenameAndSave = vi.fn()
  const first = render(<SkillSuggestionCard {...makeProps({ error: '已存在同名技能', nameConflict: true, onRenameAndSave })} />)
  expect(screen.getByRole('alert').textContent).toContain('已存在同名技能')
  fireEvent.click(screen.getByRole('button', { name: '改名后保存' }))
  expect(onRenameAndSave).toHaveBeenCalledTimes(1)

  first.rerender(<SkillSuggestionCard {...makeProps({ nameConflict: true, onRenameAndSave })} />)
  expect(screen.getByRole('button', { name: '改名后保存' })).toBeTruthy()
  expect(screen.getByRole('alert').textContent).toContain('已存在同名技能')

  first.rerender(<SkillSuggestionCard {...makeProps({ error: '磁盘写入失败', nameConflict: false, onRenameAndSave })} />)
  expect(screen.getByRole('alert').textContent).toContain('磁盘写入失败')
  expect(screen.queryByRole('button', { name: '改名后保存' })).toBeNull()
})

test('source badge and trigger text distinguish main-session with/without child sessions and os single-session', () => {
  const mainItem: SkillSuggestionItem = {
    ...item,
    sourceKind: 'main-session',
    sourceSessionId: 'session-1',
    evidence: {
      triggerKind: 'cross-session',
      hitCount: 6,
      sessionCount: 3,
      windowDays: 7,
      hasChildSessions: true,
      sampleTitles: ['整理A', '整理B'],
    },
  }
  const view = render(<SkillSuggestionCard {...makeProps({ item: withBody(mainItem, numberedBody(3)) })} />)
  expect(screen.getByText('来自应用内会话 · 含子代理协作')).toBeTruthy()
  expect(screen.getByText(/近 7 天在 3 个会话中重复出现/)).toBeTruthy()
  expect(screen.getByText(/样本：整理A \/ 整理B/)).toBeTruthy()

  view.rerender(
    <SkillSuggestionCard
      {...makeProps({
        item: withBody(
          {
            ...mainItem,
            evidence: { ...mainItem.evidence, hasChildSessions: false, triggerKind: 'single-session', hitCount: 5, sampleTitles: [] },
          },
          numberedBody(3),
        ),
      })}
    />,
  )
  expect(screen.getByText('来自应用内会话')).toBeTruthy()
  expect(screen.queryByText(/含子代理协作/)).toBeNull()
  expect(screen.getByText(/单会话内重复出现 5 次/)).toBeTruthy()
  expect(screen.queryByText(/样本：/)).toBeNull()

  view.rerender(
    <SkillSuggestionCard
      {...makeProps({
        item: withBody(
          { ...item, evidence: { ...item.evidence, triggerKind: 'single-session', hitCount: 9 } },
          numberedBody(3),
        ),
      })}
    />,
  )
  expect(screen.getByText('来自系统操作模式 · 不记录明文击键')).toBeTruthy()
  expect(screen.getByText(/单日内重复出现 9 次/)).toBeTruthy()
})

test('expansion unlock is scoped to suggestionId so swapping candidates re-locks confirm (anti-blind gate)', () => {
  const secondItem: SkillSuggestionItem = {
    ...item,
    suggestionId: '33333333-3333-4333-8333-333333333333',
    proposal: {
      ...item.proposal,
      name: 'second-export',
      body: Array.from({ length: 16 }, (_, i) => `乙方案第 ${i + 1} 行`).join('\n'),
    },
  }

  const view = render(<SkillSuggestionCard {...makeProps({ item })} />)
  fireEvent.click(screen.getByRole('button', { name: '展开完整技能正文（共 15 行）' }))
  expect((screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement).disabled).toBe(false)

  // 不卸载直接替换候选：停靠位/队列复用组件实例时，新候选绝不得继承上一条的展开解锁状态。
  view.rerender(<SkillSuggestionCard {...makeProps({ item: secondItem })} />)
  expect((screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.queryByText(/乙方案第 16 行/)).toBeNull()
  expect(screen.getByText(/乙方案第 8 行/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '展开完整技能正文（共 16 行）' }))
  expect(screen.getByText(/乙方案第 16 行/)).toBeTruthy()
  expect((screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement).disabled).toBe(false)
})

// B8：摘要步骤文本可重复，纯文本 key 会触发 React 重复 key 警告并复用错行。
test('duplicate summary step texts render every row without a React duplicate-key warning', () => {
  const errors: unknown[][] = []
  const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    errors.push(args)
  })
  try {
    const { container } = render(
      <SkillSuggestionCard
        {...makeProps({
          item: { ...withBody(item, numberedBody(3)), summarySteps: ['整理数据', '整理数据', '整理数据'] },
        })}
      />,
    )
    const rows = Array.from(container.querySelectorAll('.skill-suggestion-summary li'))
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(row.textContent).toBe('整理数据')
    expect(errors.filter((args) => String(args[0]).includes('same key'))).toEqual([])
  } finally {
    spy.mockRestore()
  }
})

// B8：末尾单个换行是排版收尾，不是额外一行（原实现把 12 行正文误判成 13 行强制展开）。
test('a single trailing newline does not inflate the line count at the 12-line boundary', () => {
  for (const eol of ['\n', '\r\n']) {
    const body = numberedBody(12).replace(/\n/g, eol) + eol
    const onAccept = vi.fn()
    const { container } = render(<SkillSuggestionCard {...makeProps({ item: withBody(item, body), onAccept })} />)
    expect(screen.queryByRole('button', { name: /展开完整技能正文/ })).toBeNull()
    const confirm = screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(false)
    fireEvent.click(confirm)
    expect(onAccept).toHaveBeenCalledTimes(1)
    expect(container.querySelector('pre')?.textContent).toContain('步骤 12')
    cleanup()
  }
})

test('13 content lines with a trailing newline still gate confirm and report exactly 13 lines', () => {
  const { container } = render(
    <SkillSuggestionCard {...makeProps({ item: withBody(item, numberedBody(13) + '\n') })} />,
  )
  expect(screen.getByRole('button', { name: '展开完整技能正文（共 13 行）' })).toBeTruthy()
  expect((screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement).disabled).toBe(true)
  expect(container.querySelector('pre')?.textContent?.split('\n')).toHaveLength(8)
})

// 负向：只去掉一个尾部空行；真正的空行（连续两个换行）仍是内容行，不得被吞掉。
test('only one trailing empty line is dropped: a real blank last line still counts', () => {
  render(<SkillSuggestionCard {...makeProps({ item: withBody(item, numberedBody(12) + '\n\n') })} />)
  expect(screen.getByRole('button', { name: '展开完整技能正文（共 13 行）' })).toBeTruthy()
  expect((screen.getByRole('button', { name: '确认保存至本地' }) as HTMLButtonElement).disabled).toBe(true)
})
