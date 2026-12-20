(async () => {
  const p = globalThis.__DSH_BOOT_READY__?.promise
  let settled = 'no-promise'
  if (p && typeof p.then === 'function') {
    settled = await Promise.race([
      p.then(() => 'resolved', (e) => `rejected:${String(e?.message ?? e)}`),
      new Promise((r) => setTimeout(() => r('pending-after-8s'), 8000)),
    ])
  }
  const root = document.getElementById('root')
  return {
    bootReadySettled: settled,
    rootHtmlLen: root ? root.innerHTML.length : -1,
    bodyTextLen: (document.body.innerText || '').length,
    composer: !!document.querySelector('.composer textarea'),
    shell: !!document.querySelector('.app-shell'),
    at: new Date().toISOString(),
  }
})()
