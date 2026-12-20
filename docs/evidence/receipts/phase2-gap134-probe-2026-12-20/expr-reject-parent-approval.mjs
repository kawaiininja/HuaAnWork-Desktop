(async () => {
  const r = await fetch('/huaanwork/session/reject', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ approvalRequestId: '063bccb2-2c1d-4a46-acd7-266138eb800e' }),
  })
  const t = await r.text()
  return { status: r.status, body: t.slice(0, 300), at: new Date().toISOString() }
})()
