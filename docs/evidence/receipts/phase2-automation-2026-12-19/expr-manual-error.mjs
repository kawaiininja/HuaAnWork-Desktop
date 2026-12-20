(async () => {
  const id = '4ce2f925-679f-45bc-bacc-8ea8b4812601'
  const VERBATIM = 'node "/tmp/fa-home-KLMPKM/profiles/desktop/scripts/fund-audit/fund-audit-daily-brief.mjs"'
  const BROKEN = 'FUND_AUDIT_CLIENT_CONFIG=/tmp/fa-nonexistent-client.json ' + VERBATIM
  const post = async (p, b) => { const r = await fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { httpStatus: r.status, body: await r.json() } }
  const out = { label: 'manual-error-daily' }
  try {
    out.patchAt = Date.now()
    out.patchAtLocal = new Date(out.patchAt).toString()
    out.patch = await post('/huaanwork/automation/update', { id, command: BROKEN })
    const before = (window.__faObs?.runEnd || []).length
    const notifBefore = (window.__faObs?.notif || []).length
    out.runAt = Date.now()
    out.runAtLocal = new Date(out.runAt).toString()
    out.run = await post('/huaanwork/automation/run', { id })
    const deadline = Date.now() + 60000
    while (Date.now() < deadline && (window.__faObs?.runEnd || []).length <= before) await new Promise((d) => setTimeout(d, 400))
    await new Promise((d) => setTimeout(d, 1500))
    out.newRunEnd = (window.__faObs?.runEnd || []).slice(before)
    out.newNotifications = (window.__faObs?.notif || []).slice(notifBefore)
    out.permission = Notification.permission
  } finally {
    out.restoreAt = Date.now()
    out.restoreAtLocal = new Date(out.restoreAt).toString()
    out.restore = await post('/huaanwork/automation/update', { id, command: VERBATIM })
    out.restoreCommandMatchesVerbatim = out.restore.body?.automation?.command === VERBATIM
  }
  return out
})()