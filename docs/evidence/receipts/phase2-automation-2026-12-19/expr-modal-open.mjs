// Wave b step 1: open the inspection task's editor modal through the real UI (CDP click).
(async () => {
  const at = Date.now()
  const wait = (ms) => new Promise((d) => setTimeout(d, ms))
  const out = { at, atLocal: new Date(at).toString() }
  if (!document.querySelector('.automation-row')) {
    const nav = [...document.querySelectorAll('button,a,[role="tab"]')].find((el) => (el.textContent || '').includes('自动化'))
    out.navClicked = nav ? (nav.textContent || '').trim().slice(0, 20) : null
    if (nav) { nav.click(); await wait(2500) }
  }
  const rows = [...document.querySelectorAll('.automation-row')]
  out.rowNames = rows.map((r) => (r.querySelector('.automation-name')?.textContent || '').trim())
  const row = rows.find((r) => (r.querySelector('.automation-name')?.textContent || '').trim() === '纯规则引擎健康巡检')
  out.rowMeta = row ? (row.querySelector('.automation-meta')?.textContent || '').trim() : null
  const edit = row ? [...row.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === '编辑') : null
  out.editButtonFound = Boolean(edit)
  if (!edit) return out
  edit.click()
  await wait(1200)
  const modal = document.querySelector('.settings-overlay[aria-label="编辑任务"] .automation-form')
  out.modalOpen = Boolean(modal)
  if (!modal) return out
  out.modalTitle = (modal.querySelector('h3')?.textContent || '').trim()
  const val = (label) => {
    const el = modal.querySelector(`[aria-label="${label}"]`)
    return el ? { tag: el.tagName, value: el.value, disabled: el.disabled } : null
  }
  out.fields = { name: (modal.querySelector('input.modal-input')?.value || ''), trigger: val('触发方式'), cron: val('cron 表达式'), hourlyMinute: val('每小时第几分钟') }
  out.footerButtons = [...modal.querySelectorAll('.row button')].map((b) => ({ text: (b.textContent || '').trim(), disabled: b.disabled, cls: String(b.className) }))
  out.nextRunLinesBeforeSave = (modal.innerText || '').split('\n').filter((l) => l.includes('下次运行'))
  out.savedBannerPresent = out.nextRunLinesBeforeSave.length > 0
  return out
})()