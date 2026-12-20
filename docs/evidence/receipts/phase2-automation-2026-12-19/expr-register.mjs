(async () => {
  const base = '/tmp/fa-home-KLMPKM/profiles/desktop/scripts/fund-audit'
  const mk = async (name, schedule, command) => {
    const r = await fetch('/huaanwork/automation/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, kind: 'script', schedule, command, enabled: true }),
    })
    return { httpStatus: r.status, body: await r.json() }
  }
  const requestedAt = Date.now()
  const daily = await mk('披露期每日审核简报', { kind: 'weekly', days: [1, 2, 3, 4, 5], time: '08:30' },
    `node "${base}/fund-audit-daily-brief.mjs"`)
  const health = await mk('纯规则引擎健康巡检', { kind: 'hourly', minute: 0 },
    `node "${base}/fund-audit-health-check.mjs"`)
  return { requestedAt, requestedAtIso: new Date(requestedAt).toISOString(), origin: location.origin, daily, health }
})()