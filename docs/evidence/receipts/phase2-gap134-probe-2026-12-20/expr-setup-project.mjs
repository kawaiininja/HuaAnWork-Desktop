(async () => {
  const post = async (path, body) => {
    const r = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    })
    const t = await r.text()
    let j
    try { j = JSON.parse(t) } catch { j = t.slice(0, 500) }
    return { path, status: r.status, body: j }
  }
  const root = '/tmp/fa-accept/workspace'
  const out = []
  out.push(await post('/huaanwork/project/create', { root, name: 'gap134-probe' }))
  const created = out[0].body?.project
  if (created?.id) out.push(await post('/huaanwork/project/open', { projectId: created.id }))
  out.push(await post('/huaanwork/session/new', { cwd: root, fresh: true }))
  return { out, at: new Date().toISOString() }
})()
