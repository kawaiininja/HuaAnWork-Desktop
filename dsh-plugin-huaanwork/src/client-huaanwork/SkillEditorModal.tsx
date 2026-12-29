import { useModalLayer } from '@deepseek-ai/dsh-client-ui-primitives'
import { useEffect, useId, useRef, useState } from 'react'
import { rpcCall as defaultRpcCall } from './api.ts'
import { type SkillFormValues, validateSkillForm } from './logic/skillsLogic.ts'
import type { SkillFieldError, SkillSuggestionAcceptResult, SkillWriteResult } from './rpc-types.ts'

export type SkillEditorModalProps =
  | {
      mode: 'create'
      initialValues?: Partial<SkillFormValues>
      takenNames: readonly string[]
      rpc?: typeof defaultRpcCall
      onClose: () => void
      onSaved: (name: string, editing: boolean) => Promise<void>
    }
  | {
      mode: 'edit'
      skillName: string
      initialValues: SkillFormValues
      takenNames: readonly string[]
      rpc?: typeof defaultRpcCall
      onClose: () => void
      onSaved: (name: string, editing: boolean) => Promise<void>
    }
  | {
      mode: 'accept-suggestion'
      suggestionId: string
      initialValues: SkillFormValues
      initialFocusField?: 'name'
      takenNames: readonly string[]
      rpc?: typeof defaultRpcCall
      onClose: () => void
      onAccepted: (result: SkillSuggestionAcceptResult) => Promise<void>
    }

const INLINE_ERROR_FIELDS = new Set(['name', 'description', 'whenToUse', 'content', 'form'])

/**
 * Server fieldErrors → modal inline slots. Fields without an input in this dialog (for example
 * `summarySteps`, still checked when the body is unchanged) and empty error payloads surface in
 * the form-level banner instead of failing silently.
 */
function toErrorMap(fieldErrors: readonly SkillFieldError[] | undefined): Record<string, string> {
  const mapped: Record<string, string> = {}
  const extra: string[] = []
  for (const item of fieldErrors ?? []) {
    // 同一字段可能返回多条（例如 name 同时命中格式与重名）：拼接而非覆盖，否则只剩最后一条。
    if (INLINE_ERROR_FIELDS.has(item.field)) {
      mapped[item.field] = [mapped[item.field] ?? '', item.message].filter(Boolean).join('；')
    } else extra.push(item.message)
  }
  if (extra.length > 0) {
    mapped.form = [mapped.form ?? '', ...extra].filter(Boolean).join('；')
  }
  if (Object.keys(mapped).length === 0) mapped.form = '保存失败，请稍后重试'
  return mapped
}

/**
 * Shared create / edit / accept-suggestion editor.
 * Escape and focus lifetime belong to `useModalLayer`; close is suppressed while a submit is
 * in flight. Cancel/Escape never call RPC, so accept-suggestion candidates stay `pending`.
 * On success the parent closes the modal inside `onSaved` / `onAccepted`.
 */
export function SkillEditorModal(props: SkillEditorModalProps) {
  const titleId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const editing = props.mode === 'edit'
  const accepting = props.mode === 'accept-suggestion'
  const callRpc = props.rpc ?? defaultRpcCall

  const [values, setValues] = useState<SkillFormValues>({
    name: props.mode === 'edit' ? props.skillName : (props.initialValues?.name ?? ''),
    description: props.initialValues?.description ?? '',
    whenToUse: props.initialValues?.whenToUse ?? '',
    content: props.initialValues?.content ?? '',
    disableModelInvocation: props.initialValues?.disableModelInvocation ?? false,
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const close = () => {
    if (!busyRef.current) props.onClose()
  }

  useModalLayer(dialogRef, true, close)

  const focusName = props.mode === 'accept-suggestion' && props.initialFocusField === 'name'
  useEffect(() => {
    if (focusName) nameInputRef.current?.focus()
  }, [focusName])

  const patch = (part: Partial<SkillFormValues>) => setValues((prev) => ({ ...prev, ...part }))

  const submit = async () => {
    if (busyRef.current) return
    const local = validateSkillForm(values, { editing, takenNames: props.takenNames })
    if (accepting) {
      if (!values.whenToUse.trim()) {
        local.whenToUse = '触发场景必填'
      } else if (/[\r\n]/.test(values.whenToUse) || values.whenToUse.length > 512) {
        local.whenToUse = '触发场景需为单行且不超过 512 字符'
      }
    }
    if (Object.keys(local).length > 0) {
      setErrors(local)
      return
    }
    busyRef.current = true
    setBusy(true)
    setErrors({})
    try {
      const name = editing ? props.skillName : values.name.trim()
      const fields = {
        description: values.description.trim(),
        ...(values.whenToUse.trim() ? { whenToUse: values.whenToUse.trim() } : {}),
        content: values.content,
        disableModelInvocation: values.disableModelInvocation,
      }
      if (props.mode === 'accept-suggestion') {
        const result = await callRpc<SkillSuggestionAcceptResult>('skillSuggestion.accept', {
          suggestionId: props.suggestionId,
          override: { name, ...fields },
        })
        if (!result.ok) {
          setErrors(toErrorMap(result.fieldErrors))
          return
        }
        await props.onAccepted(result)
        return
      }
      const result = await callRpc<SkillWriteResult>(
        editing ? 'skill.update' : 'skill.create',
        { name, ...fields },
      )
      if (!result.ok) {
        setErrors(toErrorMap(result.fieldErrors))
        return
      }
      await props.onSaved(name, editing)
    } catch (cause) {
      setErrors({ form: cause instanceof Error ? cause.message : String(cause) })
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }

  const heading = editing ? '编辑技能' : accepting ? '审阅并保存技能' : '创建技能'
  const submitLabel = editing ? '保存' : accepting ? '保存至本地' : '创建'

  return (
    <div className="settings-overlay">
      <div
        ref={dialogRef}
        className="confirm-modal automation-form"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy}
        tabIndex={-1}
      >
        <h3 id={titleId}>{heading}</h3>
        <p className="sub">
          {accepting
            ? '取消后候选仍保留在待确认队列，未确认不会写入正式技能库。'
            : '技能 = 一段写给模型的方法说明（Markdown），保存后在“我的技能”中启用即可使用'}
        </p>
        {errors.form ? (
          <p className="banner error" role="alert">
            {errors.form}
          </p>
        ) : null}
        <div className="automation-form-body">
          <label className="modal-field">
            名称（kebab-case，保存后不可改）
            <input
              ref={nameInputRef}
              className="modal-input"
              value={values.name}
              data-modal-autofocus={!editing ? true : undefined}
              disabled={editing}
              placeholder="如：daily-report"
              onChange={(event) => patch({ name: event.target.value })}
            />
            {errors.name ? <span className="hint">{errors.name}</span> : null}
          </label>
          <label className="modal-field">
            描述
            <input
              className="modal-input"
              value={values.description}
              data-modal-autofocus={editing ? true : undefined}
              placeholder="一句话说明这个技能做什么"
              onChange={(event) => patch({ description: event.target.value })}
            />
            {errors.description ? <span className="hint">{errors.description}</span> : null}
          </label>
          <label className="modal-field">
            {accepting ? '何时使用' : '何时使用（可选）'}
            <input
              className="modal-input"
              value={values.whenToUse}
              placeholder="什么场景下模型应该调用它"
              onChange={(event) => patch({ whenToUse: event.target.value })}
            />
            {errors.whenToUse ? <span className="hint">{errors.whenToUse}</span> : null}
          </label>
          <label className="modal-field">
            正文（Markdown）
            <textarea
              className="modal-textarea"
              rows={10}
              value={values.content}
              placeholder="描述步骤、约束、示例……"
              onChange={(event) => patch({ content: event.target.value })}
            />
            {errors.content ? <span className="hint">{errors.content}</span> : null}
          </label>
          <details>
            <summary className="hint">高级选项</summary>
            <label className="modal-field">
              <input
                type="checkbox"
                checked={values.disableModelInvocation}
                onChange={(event) => patch({ disableModelInvocation: event.target.checked })}
              />{' '}
              禁止模型自动调用（仅手动）
            </label>
          </details>
        </div>
        <div className="page-tools">
          <span className="composer-spacer" />
          <button type="button" className="filter-tab" onClick={close} disabled={busy}>
            取消
          </button>
          <button type="button" className="btn-dark" onClick={() => void submit()} disabled={busy}>
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

export default SkillEditorModal
