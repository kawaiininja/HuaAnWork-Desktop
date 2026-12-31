// @vitest-environment jsdom
import { act, useState, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { rpcCall } from '../../src/client-huaanwork/api.ts'
import SkillEditorModal, { type SkillEditorModalProps } from '../../src/client-huaanwork/SkillEditorModal.tsx'
import type { LocalSkillInfo } from '../../src/client-huaanwork/rpc-types.ts'

// Local jsdom harness following KnowledgeBaseView.spec.tsx / plugin-confirm-dialog.spec.tsx:
// @testing-library/react is not a dependency of dsh-plugin-huaanwork (nor root), so tests mount via
// createRoot + act and drive native DOM events with React's native value setter. Helpers below mirror
// the @testing-library/react surface used by the task brief fixtures so selectors/copy stay verbatim.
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
  document.querySelectorAll('[data-test-external]').forEach((el) => {
    el.remove()
  })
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

function normalizedText(el: Element): string {
  return (el.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function accessibleName(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label')
  if (ariaLabel) return ariaLabel.replace(/\s+/g, ' ').trim()
  const labelledBy = el.getAttribute('aria-labelledby')
  if (labelledBy) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '')
      .join(' ')
    return text.replace(/\s+/g, ' ').trim()
  }
  return normalizedText(el)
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
  getByLabelText(pattern: RegExp): HTMLElement {
    const matches = Array.from(document.querySelectorAll('label'))
      .filter((label) => pattern.test(label.textContent ?? ''))
      .map((label) => label.querySelector<HTMLElement>('input, textarea, select'))
      .filter((el): el is HTMLElement => el !== null)
    if (matches.length === 0) throw new Error(`Unable to find label matching ${String(pattern)}`)
    if (matches.length > 1) throw new Error(`Multiple controls for label matching ${String(pattern)}`)
    return matches[0]
  },
}

const fireEvent = {
  click(el: Element | null): void {
    expect(el).not.toBeNull()
    act(() => {
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }))
    })
  },
  keyDown(el: Element | null, init: { key: string }): void {
    expect(el).not.toBeNull()
    act(() => {
      el?.dispatchEvent(new KeyboardEvent('keydown', { key: init.key, bubbles: true, cancelable: true }))
    })
  },
  change(el: Element | null, init: { target: { value: string } }): void {
    expect(el).not.toBeNull()
    if (el === null) return
    act(() => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, init.target.value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
    })
  },
}

async function flush(rounds = 5): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
    })
  }
}

type RpcCallFn = typeof rpcCall

type RpcMock = RpcCallFn & { mock: { calls: Array<[method: string, params?: unknown]> } }

function mockRpc(handler: (method: string, params?: unknown) => unknown = () => ({ ok: true })): RpcMock {
  // rpcCall's return type is generic `Promise<T>` while Vitest's `Mock<T>` collapses generic call
  // signatures to `unknown`; intersect the exact call signature with a typed call log once here.
  const impl = vi.fn(async (method: string, params?: unknown) => handler(method, params))
  return impl as unknown as RpcMock
}

const SUGGESTION_ID = '11111111-1111-4111-8111-111111111111'
const SUGGESTION_VALUES = {
  name: 'weekly-summary',
  description: '整理周报',
  whenToUse: '当用户需要周报时',
  content: '## 步骤\n1. 读取文档',
  disableModelInvocation: false,
}

function writeOk(name: string): { ok: true; skill: LocalSkillInfo } {
  return {
    ok: true,
    skill: {
      name,
      description: '描述',
      source: 'user',
      enabled: false,
      origin: { kind: 'created' },
      contentDigest: 'digest',
      publishState: 'not-published',
    },
  }
}

test('accept-suggestion mode enables name editing, sets aria-modal, closes on Escape with zero write', () => {
  const onClose = vi.fn()
  const onAccepted = vi.fn(async () => undefined)
  const rpc = vi.fn()
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId="11111111-1111-4111-8111-111111111111"
      initialValues={{
        name: 'weekly-summary',
        description: '整理周报',
        whenToUse: '当用户需要周报时',
        content: '## 步骤\n1. 读取文档',
        disableModelInvocation: false,
      }}
      initialFocusField="name"
      takenNames={[]}
      rpc={rpc}
      onClose={onClose}
      onAccepted={onAccepted}
    />,
  )
  const dialog = screen.getByRole('dialog')
  expect(dialog.getAttribute('aria-modal')).toBe('true')
  const nameInput = screen.getByLabelText(/名称/) as HTMLInputElement
  expect(nameInput.disabled).toBe(false)
  expect(document.activeElement).toBe(nameInput)
  expect(screen.getByRole('button', { name: '保存至本地' })).toBeTruthy()
  expect(screen.getByText(/取消后候选仍保留在待确认队列/)).toBeTruthy()
  fireEvent.keyDown(dialog, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(rpc).not.toHaveBeenCalled()
})

test('labelledby points at the dialog heading and aria-modal is true across all three modes', () => {
  const propsList: SkillEditorModalProps[] = [
    {
      mode: 'create',
      takenNames: [],
      rpc: vi.fn(),
      onClose: vi.fn(),
      onSaved: vi.fn(async () => undefined),
    },
    {
      mode: 'edit',
      skillName: 'existing-skill',
      initialValues: { ...SUGGESTION_VALUES, name: 'existing-skill' },
      takenNames: [],
      rpc: vi.fn(),
      onClose: vi.fn(),
      onSaved: vi.fn(async () => undefined),
    },
    {
      mode: 'accept-suggestion',
      suggestionId: SUGGESTION_ID,
      initialValues: SUGGESTION_VALUES,
      takenNames: [],
      rpc: vi.fn(),
      onClose: vi.fn(),
      onAccepted: vi.fn(async () => undefined),
    },
  ]
  const expectedHeadings = ['创建技能', '编辑技能', '审阅并保存技能']
  propsList.forEach((props, index) => {
    const { container } = render(<SkillEditorModal {...props} />)
    const dialog = container.querySelector<HTMLElement>('[role="dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.getAttribute('aria-modal')).toBe('true')
    const labelId = dialog?.getAttribute('aria-labelledby')
    expect(labelId).toBeTruthy()
    const heading = labelId ? document.getElementById(labelId) : null
    expect(heading?.textContent).toBe(expectedHeadings[index])
    cleanup()
  })
})

test('create mode focuses name, keeps whenToUse optional, calls skill.create and onSaved(name, false)', async () => {
  const rpc = mockRpc(() => writeOk('weekly-digest'))
  const onSaved = vi.fn(async () => undefined)
  const onClose = vi.fn()

  render(
    <SkillEditorModal
      mode="create"
      takenNames={[]}
      rpc={rpc}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )

  const nameInput = screen.getByLabelText(/名称/) as HTMLInputElement
  expect(nameInput.disabled).toBe(false)
  expect(document.activeElement).toBe(nameInput)
  expect(screen.getByText(/何时使用（可选）/)).toBeTruthy()

  fireEvent.change(nameInput, { target: { value: 'weekly-digest' } })
  fireEvent.change(screen.getByLabelText(/^描述/), { target: { value: ' 每周摘要 ' } })
  fireEvent.change(screen.getByLabelText(/正文/), { target: { value: '步骤一\n步骤二' } })
  // whenToUse 保持空白：create 不得要求触发场景。
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  await flush()

  expect(rpc).toHaveBeenCalledTimes(1)
  const call = rpc.mock.calls[0]
  const method = call?.[0]
  const params = (call?.[1] ?? {}) as Record<string, unknown>
  expect(method).toBe('skill.create')
  expect(params).toEqual({
    name: 'weekly-digest',
    description: '每周摘要',
    content: '步骤一\n步骤二',
    disableModelInvocation: false,
  })
  expect(params).not.toHaveProperty('whenToUse')
  expect(screen.queryByText(/触发场景必填/)).toBeNull()
  expect(onSaved).toHaveBeenCalledWith('weekly-digest', false)
  expect(onClose).not.toHaveBeenCalled()
})

test('create mode supports initialValues prefill and checkbox toggle', async () => {
  const rpc = mockRpc(() => writeOk('prefilled-skill'))
  render(
    <SkillEditorModal
      mode="create"
      initialValues={{ name: 'prefilled-skill', description: '预填描述', content: '预填正文' }}
      takenNames={[]}
      rpc={rpc}
      onClose={vi.fn()}
      onSaved={vi.fn(async () => undefined)}
    />,
  )
  const checkbox = document.querySelector<HTMLInputElement>('input[type="checkbox"]')
  expect(checkbox).not.toBeNull()
  expect(checkbox?.checked).toBe(false)
  fireEvent.click(checkbox)
  expect(checkbox?.checked).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  await flush()

  expect(rpc).toHaveBeenCalledTimes(1)
  const call = rpc.mock.calls[0]
  const method = call?.[0]
  const params = (call?.[1] ?? {}) as Record<string, unknown>
  expect(method).toBe('skill.create')
  expect(params).toMatchObject({ name: 'prefilled-skill', disableModelInvocation: true })
})

test('edit mode locks name to skillName, keeps whenToUse optional, and calls skill.update + onSaved(name, true)', async () => {
  const rpc = mockRpc(() => writeOk('locked-skill'))
  const onSaved = vi.fn(async () => undefined)
  const onClose = vi.fn()
  render(
    <SkillEditorModal
      mode="edit"
      skillName="locked-skill"
      initialValues={{
        name: 'locked-skill',
        description: '旧描述',
        whenToUse: '旧触发场景',
        content: '旧正文',
        disableModelInvocation: false,
      }}
      takenNames={['locked-skill']}
      rpc={rpc}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )

  const nameInput = screen.getByLabelText(/名称/) as HTMLInputElement
  expect(nameInput.disabled).toBe(true)
  expect(nameInput.value).toBe('locked-skill')
  expect(screen.getByText(/何时使用（可选）/)).toBeTruthy()
  // edit 模式名称被禁用，初始焦点落在弹窗内可用控件而非禁用输入框。
  expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  expect(document.activeElement).not.toBe(nameInput)

  fireEvent.change(screen.getByLabelText(/^描述/), { target: { value: '新描述' } })
  fireEvent.change(screen.getByLabelText(/何时使用/), { target: { value: '   ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await flush()

  expect(rpc).toHaveBeenCalledTimes(1)
  const call = rpc.mock.calls[0]
  const method = call?.[0]
  const params = (call?.[1] ?? {}) as Record<string, unknown>
  expect(method).toBe('skill.update')
  expect(params).toEqual({
    name: 'locked-skill',
    description: '新描述',
    content: '旧正文',
    disableModelInvocation: false,
  })
  expect(params).not.toHaveProperty('whenToUse')
  expect(onSaved).toHaveBeenCalledWith('locked-skill', true)
  expect(onClose).not.toHaveBeenCalled()
})

test('edit mode sends whenToUse in skill.update when non-empty', async () => {
  const rpc = mockRpc(() => writeOk('locked-skill'))
  render(
    <SkillEditorModal
      mode="edit"
      skillName="locked-skill"
      initialValues={{
        name: 'locked-skill',
        description: '描述',
        whenToUse: '初始场景',
        content: '正文',
        disableModelInvocation: false,
      }}
      takenNames={[]}
      rpc={rpc}
      onClose={vi.fn()}
      onSaved={vi.fn(async () => undefined)}
    />,
  )
  fireEvent.change(screen.getByLabelText(/何时使用/), { target: { value: '  更新后的场景  ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await flush()

  const call = rpc.mock.calls[0]
  const method = call?.[0]
  const params = (call?.[1] ?? {}) as Record<string, unknown>
  expect(method).toBe('skill.update')
  expect(params).toMatchObject({ name: 'locked-skill', whenToUse: '更新后的场景' })
})

test('accept-suggestion submit calls skillSuggestion.accept({ suggestionId, override }) and onAccepted(result)', async () => {
  const acceptResult = { ok: true, name: 'renamed-skill' }
  const rpc = mockRpc(() => acceptResult)
  const onAccepted = vi.fn(async () => undefined)
  const onClose = vi.fn()

  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={SUGGESTION_VALUES}
      initialFocusField="name"
      takenNames={[]}
      rpc={rpc}
      onClose={onClose}
      onAccepted={onAccepted}
    />,
  )

  const nameInput = screen.getByLabelText(/名称/) as HTMLInputElement
  fireEvent.change(nameInput, { target: { value: 'renamed-skill' } })
  fireEvent.change(screen.getByLabelText(/^描述/), { target: { value: ' 改名后的周报 ' } })
  fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
  await flush()

  expect(rpc).toHaveBeenCalledTimes(1)
  expect(rpc.mock.calls[0]).toEqual([
    'skillSuggestion.accept',
    {
      suggestionId: SUGGESTION_ID,
      override: {
        name: 'renamed-skill',
        description: '改名后的周报',
        whenToUse: '当用户需要周报时',
        content: '## 步骤\n1. 读取文档',
        disableModelInvocation: false,
      },
    },
  ])
  expect(onAccepted).toHaveBeenCalledTimes(1)
  expect(onAccepted).toHaveBeenCalledWith(acceptResult)
  expect(onClose).not.toHaveBeenCalled()
})

test('accept-suggestion blocks empty whenToUse client-side with zero RPC', async () => {
  const rpc = vi.fn()
  const onAccepted = vi.fn(async () => undefined)
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={{ ...SUGGESTION_VALUES, whenToUse: '   ' }}
      takenNames={[]}
      rpc={rpc}
      onClose={vi.fn()}
      onAccepted={onAccepted}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
  await flush()

  expect(screen.getByText('触发场景必填')).toBeTruthy()
  expect(rpc).not.toHaveBeenCalled()
  expect(onAccepted).not.toHaveBeenCalled()
})

test('accept-suggestion blocks multi-line and >512-char whenToUse client-side but accepts exactly 512 chars', async () => {
  // 候选 proposal 预填进弹窗时 whenToUse 可能带换行（单行 <input> 的 DOM value sanitizer 只改显示值、
  // 不改 React state），或用户粘贴/输入超长文本；两种情况都必须客户端拦截且零 RPC。
  for (const invalid of ['第一行\n第二行', '第一行\r\n第二行', 'a'.repeat(513)]) {
    const rpc = mockRpc(() => ({ ok: true, name: 'weekly-summary' }))
    const onAccepted = vi.fn(async () => undefined)
    render(
      <SkillEditorModal
        mode="accept-suggestion"
        suggestionId={SUGGESTION_ID}
        initialValues={{ ...SUGGESTION_VALUES, whenToUse: invalid }}
        takenNames={[]}
        rpc={rpc}
        onClose={vi.fn()}
        onAccepted={onAccepted}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
    await flush()
    expect(screen.getByText('触发场景需为单行且不超过 512 字符')).toBeTruthy()
    expect(rpc).not.toHaveBeenCalled()
    expect(onAccepted).not.toHaveBeenCalled()
    cleanup()
  }

  // 精确边界 512：经输入框交互改为 512 字符后客户端放行并把完整字符串放进 override。
  const boundaryRpc = mockRpc(() => ({ ok: true, name: 'weekly-summary' }))
  const onAccepted = vi.fn(async () => undefined)
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={SUGGESTION_VALUES}
      takenNames={[]}
      rpc={boundaryRpc}
      onClose={vi.fn()}
      onAccepted={onAccepted}
    />,
  )
  fireEvent.change(screen.getByLabelText(/何时使用/), { target: { value: 'b'.repeat(512) } })
  fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
  await flush()
  expect(boundaryRpc).toHaveBeenCalledTimes(1)
  expect(boundaryRpc).toHaveBeenCalledWith(
    'skillSuggestion.accept',
    expect.objectContaining({ override: expect.objectContaining({ whenToUse: 'b'.repeat(512) }) }),
  )
  expect(screen.queryByText('触发场景需为单行且不超过 512 字符')).toBeNull()
  expect(onAccepted).toHaveBeenCalledTimes(1)
})

test('local validateSkillForm errors block submit and clear after correction', async () => {
  const rpc = mockRpc(() => writeOk('good-name'))
  render(
    <SkillEditorModal
      mode="create"
      initialValues={{ name: 'Bad_Name', description: '', content: '', disableModelInvocation: false }}
      takenNames={['taken-name']}
      rpc={rpc}
      onClose={vi.fn()}
      onSaved={vi.fn(async () => undefined)}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  await flush()
  expect(screen.getByText(/名称需为小写字母/)).toBeTruthy()
  expect(screen.getByText('描述必填')).toBeTruthy()
  expect(screen.getByText('正文必填')).toBeTruthy()
  expect(rpc).not.toHaveBeenCalled()

  fireEvent.change(screen.getByLabelText(/名称/), { target: { value: 'taken-name' } })
  fireEvent.change(screen.getByLabelText(/^描述/), { target: { value: '描述' } })
  fireEvent.change(screen.getByLabelText(/正文/), { target: { value: '正文' } })
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  await flush()
  expect(screen.getByText('已存在同名技能')).toBeTruthy()
  expect(rpc).not.toHaveBeenCalled()
})

test('accept-suggestion also validates name against takenNames on client', async () => {
  const rpc = vi.fn()
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={SUGGESTION_VALUES}
      takenNames={['weekly-summary']}
      rpc={rpc}
      onClose={vi.fn()}
      onAccepted={vi.fn(async () => undefined)}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
  await flush()
  expect(screen.getByText('已存在同名技能')).toBeTruthy()
  expect(rpc).not.toHaveBeenCalled()
})

test('server fieldErrors render inline, keep modal open and preserve pending candidate', async () => {
  const rpc = mockRpc(() => ({
    ok: false,
    fieldErrors: [
      { field: 'name', message: '服务端重名冲突' },
      { field: 'whenToUse', message: '服务端触发场景过长' },
      { field: 'summarySteps', message: '服务端摘要结构提示' },
    ],
  }))
  const onAccepted = vi.fn(async () => undefined)
  const onClose = vi.fn()
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={SUGGESTION_VALUES}
      takenNames={[]}
      rpc={rpc}
      onClose={onClose}
      onAccepted={onAccepted}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
  await flush()

  expect(rpc).toHaveBeenCalledTimes(1)
  expect(screen.getByText('服务端重名冲突')).toBeTruthy()
  expect(screen.getByText('服务端触发场景过长')).toBeTruthy()
  // 弹窗没有 summarySteps 输入框，服务端未知字段错误必须 surfaced 到表单级错误条而非静默吞掉。
  expect(screen.getByText(/服务端摘要结构提示/)).toBeTruthy()
  expect(onAccepted).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
  expect(screen.getByText(/取消后候选仍保留在待确认队列/)).toBeTruthy()
  expect((screen.getByRole('button', { name: '保存至本地' }) as HTMLButtonElement).disabled).toBe(false)
})

test('server { ok: false } with empty fieldErrors shows exact fallback error banner (not silent) in both branches', async () => {
  // create / edit branch
  {
    const rpc = mockRpc(() => ({ ok: false, fieldErrors: [] }))
    const onSaved = vi.fn(async () => undefined)
    render(
      <SkillEditorModal
        mode="create"
        initialValues={{ name: 'demo-skill', description: '描述', content: '正文', disableModelInvocation: false }}
        takenNames={[]}
        rpc={rpc}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await flush()

    expect(rpc).toHaveBeenCalledTimes(1)
    const banner = document.querySelector('.banner.error')
    expect(banner).not.toBeNull()
    expect(banner?.textContent?.trim()).toBe('保存失败，请稍后重试')
    expect(onSaved).not.toHaveBeenCalled()
    expect((screen.getByRole('button', { name: '创建' }) as HTMLButtonElement).disabled).toBe(false)
    cleanup()
  }
  // accept-suggestion branch
  {
    const rpc = mockRpc(() => ({ ok: false }))
    const onAccepted = vi.fn(async () => undefined)
    render(
      <SkillEditorModal
        mode="accept-suggestion"
        suggestionId={SUGGESTION_ID}
        initialValues={SUGGESTION_VALUES}
        takenNames={[]}
        rpc={rpc}
        onClose={vi.fn()}
        onAccepted={onAccepted}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
    await flush()

    expect(rpc).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('alert').textContent?.trim()).toBe('保存失败，请稍后重试')
    expect(onAccepted).not.toHaveBeenCalled()
  }
})

test('skill.create / skill.update !ok maps fieldErrors inline, surfaces unknown fields and skips onSaved', async () => {
  // create
  {
    const rpc = mockRpc(() => ({
      ok: false,
      fieldErrors: [
        { field: 'description', message: '服务端描述过长' },
        { field: 'extra-field', message: '额外未映射字段提示' },
      ],
    }))
    const onSaved = vi.fn(async () => undefined)
    render(
      <SkillEditorModal
        mode="create"
        initialValues={{ name: 'demo-skill', description: '描述', content: '正文', disableModelInvocation: false }}
        takenNames={[]}
        rpc={rpc}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '创建' }))
    await flush()

    expect(rpc).toHaveBeenCalledTimes(1)
    expect(screen.getByText('服务端描述过长')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('额外未映射字段提示')
    expect(onSaved).not.toHaveBeenCalled()
    cleanup()
  }
  // edit
  {
    const rpc = mockRpc(() => ({
      ok: false,
      fieldErrors: [{ field: 'content', message: '正文包含禁用结构' }],
    }))
    const onSaved = vi.fn(async () => undefined)
    render(
      <SkillEditorModal
        mode="edit"
        skillName="locked-skill"
        initialValues={{ name: 'locked-skill', description: '描述', whenToUse: '', content: '正文', disableModelInvocation: false }}
        takenNames={[]}
        rpc={rpc}
        onClose={vi.fn()}
        onSaved={onSaved}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await flush()

    expect(rpc).toHaveBeenCalledTimes(1)
    expect(screen.getByText('正文包含禁用结构')).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
  }
})

test('RPC rejection surfaces form error and releases busy lock', async () => {
  const rpc = mockRpc(() => {
    throw new Error('网络连接已断开')
  })
  render(
    <SkillEditorModal
      mode="create"
      initialValues={{ name: 'demo-skill', description: '描述', content: '正文', disableModelInvocation: false }}
      takenNames={[]}
      rpc={rpc}
      onClose={vi.fn()}
      onSaved={vi.fn(async () => undefined)}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '创建' }))
  await flush()

  expect(screen.getByText('网络连接已断开')).toBeTruthy()
  expect(document.querySelector('.banner.error')?.textContent).toContain('网络连接已断开')
  expect((screen.getByRole('button', { name: '创建' }) as HTMLButtonElement).disabled).toBe(false)
  expect((screen.getByRole('button', { name: '取消' }) as HTMLButtonElement).disabled).toBe(false)
})

test('busy guard locks buttons, blocks Escape close and double submit while RPC is in flight', async () => {
  let resolveRpc: ((value: ReturnType<typeof writeOk>) => void) | undefined
  const deferred = new Promise<ReturnType<typeof writeOk>>((resolve) => {
    resolveRpc = resolve
  })
  const rpc = mockRpc(() => deferred)
  const onClose = vi.fn()
  const onSaved = vi.fn(async () => undefined)
  render(
    <SkillEditorModal
      mode="create"
      initialValues={{ name: 'demo-skill', description: '描述', content: '正文', disableModelInvocation: false }}
      takenNames={[]}
      rpc={rpc}
      onClose={onClose}
      onSaved={onSaved}
    />,
  )

  const dialog = screen.getByRole('dialog')
  const submitBtn = screen.getByRole('button', { name: '创建' }) as HTMLButtonElement
  const cancelBtn = screen.getByRole('button', { name: '取消' }) as HTMLButtonElement

  fireEvent.click(submitBtn)
  expect(rpc).toHaveBeenCalledTimes(1)
  expect(submitBtn.disabled).toBe(true)
  expect(cancelBtn.disabled).toBe(true)

  fireEvent.keyDown(dialog, { key: 'Escape' })
  fireEvent.click(cancelBtn)
  fireEvent.click(submitBtn)
  await flush()
  expect(onClose).not.toHaveBeenCalled()
  expect(rpc).toHaveBeenCalledTimes(1)

  await act(async () => {
    resolveRpc?.(writeOk('demo-skill'))
  })
  await flush()
  expect(onSaved).toHaveBeenCalledTimes(1)
  expect(submitBtn.disabled).toBe(false)
})

test('cancel button closes with zero RPC and keeps accept-suggestion pending copy', () => {
  const rpc = vi.fn()
  const onClose = vi.fn()
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={SUGGESTION_VALUES}
      takenNames={[]}
      rpc={rpc}
      onClose={onClose}
      onAccepted={vi.fn(async () => undefined)}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(rpc).not.toHaveBeenCalled()
})

test('restores focus to invoking element after Escape close unmounts modal', () => {
  const outside = document.createElement('button')
  outside.type = 'button'
  outside.textContent = '打开编辑'
  outside.dataset.testExternal = 'true'
  document.body.append(outside)
  outside.focus()

  function Harness() {
    const [open, setOpen] = useState(true)
    return open ? (
      <SkillEditorModal
        mode="accept-suggestion"
        suggestionId={SUGGESTION_ID}
        initialValues={SUGGESTION_VALUES}
        initialFocusField="name"
        takenNames={[]}
        rpc={vi.fn()}
        onClose={() => setOpen(false)}
        onAccepted={vi.fn(async () => undefined)}
      />
    ) : null
  }

  render(<Harness />)
  expect(document.activeElement).toBe(screen.getByLabelText(/名称/))
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement).toBe(outside)
  outside.remove()
})

test('Tab and Shift+Tab stay trapped inside the dialog and wrap at layer edges', () => {
  render(
    <SkillEditorModal
      mode="create"
      initialValues={{ name: 'focus-skill', description: '描述', content: '正文', disableModelInvocation: false }}
      takenNames={[]}
      rpc={vi.fn()}
      onClose={vi.fn()}
      onSaved={vi.fn(async () => undefined)}
    />,
  )
  const dialog = screen.getByRole('dialog')
  // Mirror useModalLayer's focusable query; jsdom's nwsapi groups comma-separated tag selectors
  // rather than sorting them into document order, so derive first/last from the same list.
  const focusables = Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]',
    ),
  )
  const first = focusables[0]
  const last = focusables.at(-1)
  expect(first).toBeTruthy()
  expect(last).toBeTruthy()

  act(() => {
    last?.focus()
  })
  expect(document.activeElement).toBe(last)
  act(() => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
  })
  expect(document.activeElement).toBe(first)
  expect(dialog.contains(document.activeElement)).toBe(true)

  act(() => {
    document.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }),
    )
  })
  expect(document.activeElement).toBe(last)
  expect(dialog.contains(document.activeElement)).toBe(true)
})

// B7：同一字段多条 fieldErrors 必须全部可见（原实现按字段覆盖，只剩最后一条）。
test('multiple fieldErrors on the same field are joined with 「；」 instead of overwriting', async () => {
  const rpc = mockRpc(() => ({
    ok: false,
    fieldErrors: [
      { field: 'name', message: '名称必须为 kebab-case' },
      { field: 'name', message: '服务端重名冲突' },
      { field: 'content', message: '正文包含禁用结构' },
      { field: 'content', message: '正文超过 64 KiB' },
    ],
  }))
  const onAccepted = vi.fn(async () => undefined)
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={SUGGESTION_VALUES}
      takenNames={[]}
      rpc={rpc}
      onClose={vi.fn()}
      onAccepted={onAccepted}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
  await flush()

  expect(screen.getByText('名称必须为 kebab-case；服务端重名冲突')).toBeTruthy()
  expect(screen.getByText('正文包含禁用结构；正文超过 64 KiB')).toBeTruthy()
  expect(onAccepted).not.toHaveBeenCalled()
})

// 负向：单条错误不得被拼接逻辑加上多余分隔符，未知字段仍走表单级错误条。
test('single fieldError per field keeps its exact message and unknown fields still reach the form banner', async () => {
  const rpc = mockRpc(() => ({
    ok: false,
    fieldErrors: [
      { field: 'name', message: '服务端重名冲突' },
      { field: 'summarySteps', message: '服务端摘要结构提示' },
    ],
  }))
  render(
    <SkillEditorModal
      mode="accept-suggestion"
      suggestionId={SUGGESTION_ID}
      initialValues={SUGGESTION_VALUES}
      takenNames={[]}
      rpc={rpc}
      onClose={vi.fn()}
      onAccepted={vi.fn(async () => undefined)}
    />,
  )

  fireEvent.click(screen.getByRole('button', { name: '保存至本地' }))
  await flush()

  expect(screen.getByText('服务端重名冲突')).toBeTruthy()
  expect(document.querySelector('.banner.error')?.textContent?.trim()).toBe('服务端摘要结构提示')
})
