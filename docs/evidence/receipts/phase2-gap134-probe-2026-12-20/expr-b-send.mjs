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
    try { j = JSON.parse(t) } catch { j = t.slice(0, 600) }
    return { path, status: r.status, body: j }
  }
  const created = await post('/huaanwork/session/new', { cwd: '/tmp/fa-accept/workspace', fresh: true })
  const sessionId = created.body?.sessionId
  const sent = await post('/huaanwork/session/send', {
    text: '@fund-typo 报告 ID：001d77cf-c816-4fc9-baeb-f8f9b02f0593',
    tabId: 'gap134-probe-b',
    sessionId,
    modelId: 'default',
  })
  return { created, sent, at: new Date().toISOString() }
})()
