(async () => {
  const tier = globalThis.__FA_TIER__
  const r = await fetch('/huaanwork/settings', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ guard_mode: tier }),
  })
  const t = await r.text()
  let j
  try { j = JSON.parse(t) } catch { j = t.slice(0, 400) }
  const after = await (await fetch('/huaanwork/settings', { credentials: 'same-origin' })).json()
  return {
    requested: tier,
    putStatus: r.status,
    putBodyKeys: j && typeof j === 'object' ? Object.keys(j) : String(j).slice(0, 200),
    readback_guard_mode: after.guard_mode,
    readback_allow_network: after.allow_network,
    readback_active_model_id: after.active_model_id,
    at: new Date().toISOString(),
  }
})()
