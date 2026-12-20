(async () => {
  const r = await fetch('/huaanwork/session/cancel', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ sessionId: 'huaanwork-656156320a8f7529-7d8e808b' }),
  })
  const t = await r.text()
  return { status: r.status, body: t.slice(0, 400), at: new Date().toISOString() }
})()
