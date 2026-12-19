// Wave b step 2: in the open editor modal, switch 触发方式 cron -> hourly and set minute = 0.
// React controlled inputs: use the native prototype value setter, then dispatch input+change.
(async () => {
  const wait = (ms) => new Promise((d) => setTimeout(d, ms))
  const at = Date.now()
  const modal = document.querySelector('.settings-overlay[aria-label="编辑任务"] .automation-form')
  if (!modal) return { error: 'editor modal not open', at }
  const setNative = (el, value) => {
    const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const out = { at, atLocal: new Date(at).toString(), before: { trigger: modal.querySelector('[aria-label="触发方式"]').value } }
  setNative(modal.querySelector('[aria-label="触发方式"]'), 'hourly')
  await wait(600)
  const minute = modal.querySelector('[aria-label="每小时第几分钟"]')
  out.hourlyInputRendered = Boolean(minute)
  out.hourlyValueAsRendered = minute ? minute.value : null
  if (minute) { setNative(minute, '0'); await wait(400) }
  const m2 = document.querySelector('.settings-overlay[aria-label="编辑任务"] .automation-form')
  out.after = {
    trigger: m2.querySelector('[aria-label="触发方式"]').value,
    hourlyMinute: m2.querySelector('[aria-label="每小时第几分钟"]')?.value ?? null,
    cronInputStillPresent: Boolean(m2.querySelector('[aria-label="cron 表达式"]')),
    name: m2.querySelector('input.modal-input')?.value || '',
    missedPolicy: m2.querySelector('[aria-label="错过补跑"]')?.value ?? null,
    taskShape: m2.querySelector('[aria-label="产出形态"]')?.value ?? null,
  }
  out.commandTextareaValue = [...m2.querySelectorAll('textarea,input')].map((e) => e.value).find((v) => typeof v === 'string' && v.includes('fund-audit-health-check.mjs')) || null
  out.footerButtons = [...m2.querySelectorAll('.row button')].map((b) => ({ text: (b.textContent || '').trim(), disabled: b.disabled }))
  out.nextRunLines = (m2.innerText || '').split('\n').filter((l) => l.includes('下次运行'))
  out.errorBanner = (m2.querySelector('.banner.error')?.textContent || '') || null
  return out
})()