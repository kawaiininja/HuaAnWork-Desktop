(async () => {
  const out = { at: Date.now(), atLocal: new Date().toString() }
  const cands = [...document.querySelectorAll('button,a,[role="tab"],li,div')]
    .filter((el) => el.children.length === 0 && (el.textContent || '').includes('自动化'))
    .map((el) => ({ tag: el.tagName, cls: String(el.className).slice(0, 60), text: (el.textContent || '').trim().slice(0, 30) }))
  out.candidates = cands.slice(0, 10)
  const clickable = [...document.querySelectorAll('button,a,[role="tab"]')]
    .find((el) => (el.textContent || '').includes('自动化'))
  out.clickTarget = clickable ? { tag: clickable.tagName, text: (clickable.textContent || '').trim().slice(0, 30) } : null
  if (clickable) { clickable.click(); await new Promise((d) => setTimeout(d, 2500)) }
  const text = document.body.innerText || ''
  out.matchedLines = text.split('\n').map((l) => l.trim()).filter((l) =>
    l && (l.includes('披露期每日审核简报') || l.includes('纯规则引擎健康巡检') || l.includes('下次') || l.includes('每分钟') || l.includes('每周') || l.includes('每小时'))).slice(0, 24)
  return out
})()