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
  const docx = '/tmp/fa-accept/workspace/《007213_华安安平6个月定期开放债券型发起式证券投资基金2026年第1季度报告》.docx'
  const created = await post('/huaanwork/session/new', { cwd: '/tmp/fa-accept/workspace', fresh: true })
  const sessionId = created.body?.sessionId
  const sent = await post('/huaanwork/session/send', {
    text: `@fund-typo ${docx}`,
    tabId: 'gap134-probe-c-smart',
    sessionId,
    modelId: 'default',
  })
  return { created, sent, prompt: `@fund-typo ${docx}`, at: new Date().toISOString() }
})()
