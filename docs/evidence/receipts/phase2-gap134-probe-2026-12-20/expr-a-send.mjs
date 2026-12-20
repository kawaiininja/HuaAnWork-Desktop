(async () => {
  const r = await fetch('/huaanwork/session/send', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({
      text: '@fund-reviewer 报告 ID：001d77cf-c816-4fc9-baeb-f8f9b02f0593',
      tabId: 'gap134-probe-a',
      sessionId: 'huaanwork-656156320a8f7529-810cde7c',
      modelId: 'default',
    }),
  })
  const t = await r.text()
  let j
  try { j = JSON.parse(t) } catch { j = t.slice(0, 800) }
  return { status: r.status, body: j, sentAt: new Date().toISOString() }
})()
