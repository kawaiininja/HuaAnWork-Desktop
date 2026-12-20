// Re-runnable probe: renderer fetch provenance + same-origin product RPC health.
// Run before and after Page.reload to show Task 8's iframe-wrapper residue is cleared.
(async () => {
  const at = Date.now()
  const src = String(window.fetch)
  const iframes = [...document.querySelectorAll('iframe')].map((f) => ({
    hidden: !f.offsetParent, w: f.clientWidth, h: f.clientHeight, src: (f.getAttribute('src') || '').slice(0, 40),
  }))
  let rpc = null
  try {
    const r = await fetch('/huaanwork/automation/list')
    const b = await r.json()
    rpc = {
      httpStatus: r.status,
      count: (b.automations || []).length,
      rows: (b.automations || []).map((a) => ({ id: a.id, name: a.name, schedule: a.schedule, enabled: a.enabled, nextRunAt: a.nextRunAt, lastStatus: a.lastStatus, lastRunAt: a.lastRunAt })),
    }
  } catch (e) { rpc = { error: String(e && e.message || e) } }
  return {
    at, atLocal: new Date(at).toString(),
    fetchIsOwnProp: Object.prototype.hasOwnProperty.call(window, 'fetch'),
    fetchIsNativeCode: src.includes('[native code]'),
    fetchSourceHead: src.slice(0, 120),
    fetchLength: src.length,
    iframeCount: iframes.length, iframes,
    rpc,
  }
})()