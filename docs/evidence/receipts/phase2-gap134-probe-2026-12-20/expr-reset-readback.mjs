// Read-only live settings readback after the controller restored guard_mode to ask.
// No PUT, no mutation. Used to prove the reset took effect in the living app,
// not only in the on-disk settings file.
(async () => {
  const r = await fetch('/huaanwork/settings', { credentials: 'same-origin' })
  const j = await r.json()
  return {
    status: r.status,
    guard_mode: j.guard_mode,
    allow_network: j.allow_network,
    active_model_id: j.active_model_id,
    model_names: (j.models || []).map((m) => m.name),
    at: new Date().toISOString(),
  }
})()