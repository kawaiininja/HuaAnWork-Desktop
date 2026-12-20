// Wave b step 3: click 保存 in the editor modal (product's own update path), capture 「下次运行」.
// Then dismiss via 关闭 and read the refreshed card meta. No route call is made here.
(async () => {
  const wait = (ms) => new Promise((d) => setTimeout(d, ms))
  const q = () => document.querySelector('.settings-overlay[aria-label="编辑任务"] .automation-form')
  const modal = q()
  if (!modal) return { error: 'editor modal not open' }
  const save = [...modal.querySelectorAll('.row button')].find((b) => (b.textContent || '').trim() === '保存')
  if (!save) return { error: 'no 保存 button (already saved?)', footer: [...modal.querySelectorAll('.row button')].map((b) => b.textContent) }
  const clickedAt = Date.now()
  save.click()
  let line = null
  const deadline = clickedAt + 25000
  while (Date.now() < deadline) {
    await wait(300)
    const m = q()
    if (!m) break
    const hit = (m.innerText || '').split('\n').map((l) => l.trim()).find((l) => l.startsWith('下次运行：') || l === '该任务没有后续触发时刻')
    if (hit) { line = hit; break }
  }
  const settledAt = Date.now()
  const m = q()
  const out = {
    clickedAt, clickedAtLocal: new Date(clickedAt).toString(), settledAt, settledAtLocal: new Date(settledAt).toString(),
    modalStillOpen: Boolean(m),
    savedNextRunLineVerbatim: line,
    footerButtons: m ? [...m.querySelectorAll('.row button')].map((b) => ({ text: (b.textContent || '').trim(), disabled: b.disabled })) : null,
    errorBanner: m ? ((m.querySelector('.banner.error')?.textContent || '') || null) : null,
    triggerValueAfterSave: m ? (m.querySelector('[aria-label="触发方式"]')?.value ?? null) : null,
    hourlyMinuteAfterSave: m ? (m.querySelector('[aria-label="每小时第几分钟"]')?.value ?? null) : null,
  }
  if (m) {
    const close = [...m.querySelectorAll('.row button')].find((b) => (b.textContent || '').trim() === '关闭')
    if (close) { close.click(); await wait(1500); out.closedAt = Date.now(); out.modalAfterClose = Boolean(q()) }
  }
  const rows = [...document.querySelectorAll('.automation-row')]
  out.cardMeta = rows.map((r) => ({ name: (r.querySelector('.automation-name')?.textContent || '').trim(), meta: (r.querySelector('.automation-meta')?.textContent || '').trim() }))
  return out
})()