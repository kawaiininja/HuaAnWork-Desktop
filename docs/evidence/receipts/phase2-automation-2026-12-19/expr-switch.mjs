(async () => {
  const id = 'c13a757b-7d5b-4186-b821-776c8fe9a3d0'
  const j = async (p, init) => { const r = await fetch(p, init); return { httpStatus: r.status, body: await r.json() } }
  const before = await j('/huaanwork/automation/list')
  const switchedAt = Date.now()
  const update = await j('/huaanwork/automation/update', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id, schedule: { kind: 'cron', expr: '* * * * *' } }),
  })
  const after = await j('/huaanwork/automation/list')
  const pick = (l) => (l.body.automations || []).map((a) => ({ id: a.id, name: a.name, kind: a.kind, schedule: a.schedule, enabled: a.enabled, createdAt: a.createdAt, nextRunAt: a.nextRunAt, lastStatus: a.lastStatus }))
  return {
    switchedAt, switchedAtIso: new Date(switchedAt).toISOString(), switchedAtLocal: new Date(switchedAt).toString(),
    listBefore: { httpStatus: before.httpStatus, automations: pick(before) },
    update: { httpStatus: update.httpStatus, automation: update.body.automation },
    listAfter: { httpStatus: after.httpStatus, automations: pick(after) },
  }
})()