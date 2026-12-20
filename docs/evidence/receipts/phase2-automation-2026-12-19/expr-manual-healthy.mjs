(async () => {
  const id = '4ce2f925-679f-45bc-bacc-8ea8b4812601'
  const startedAt = Date.now()
  const r = await fetch('/huaanwork/automation/run', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }),
  })
  const body = await r.json()
  const deadline = Date.now() + 60000
  const seen = () => (window.__faObs?.runEnd || []).filter((x) => x.event.automationId === id)
  while (Date.now() < deadline && seen().length === 0) await new Promise((d) => setTimeout(d, 500))
  return {
    label: 'manual-healthy-daily', startedAt, startedAtLocal: new Date(startedAt).toString(),
    httpStatus: r.status, body, runEndEvents: seen(), notifications: window.__faObs?.notif || [],
    permission: Notification.permission,
  }
})()