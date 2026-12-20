(async () => {
  const get = async (path) => {
    const r = await fetch(path, { credentials: 'same-origin' })
    const t = await r.text()
    let j
    try { j = JSON.parse(t) } catch { j = t.slice(0, 400) }
    return { path, status: r.status, body: j }
  }
  const redact = (o) => {
    if (Array.isArray(o)) return o.map(redact)
    if (o && typeof o === 'object') {
      const out = {}
      for (const [k, v] of Object.entries(o)) {
        out[k] = /key|token|secret|password|apiKey/i.test(k) ? '***REDACTED***' : redact(v)
      }
      return out
    }
    if (typeof o === 'string' && (o.startsWith('haw_ak_') || o.startsWith('sk-') || o.length > 80)) return '***REDACTED***'
    return o
  }
  const paths = ['/huaanwork/agent/package/list', '/huaanwork/settings', '/huaanwork/agent/list', '/api/desktop/settings']
  const out = []
  for (const p of paths) {
    try { out.push(redact(await get(p))) } catch (e) { out.push({ path: p, error: String(e) }) }
  }
  return { out, at: new Date().toISOString() }
})()
