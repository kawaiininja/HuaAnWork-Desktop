(() => {
  const root = document.getElementById('root')
  const globals = Object.keys(globalThis).filter((k) => /DSH|dsh|huaanwork|ModuleLoader|__/i.test(k))
  return {
    rootHtmlLen: root ? root.innerHTML.length : -1,
    rootHtml: root ? root.innerHTML.slice(0, 600) : null,
    bodyTextLen: (document.body.innerText || '').length,
    globals,
    moduleLoaderMode: globalThis.__ModuleLoader__?.mode ?? null,
    pendingQueueLen: globalThis.__ModuleLoader__?.pendingQueue?.length ?? null,
    recoveryBanner: (document.body.innerHTML.match(/恢复模式/g) || []).length,
    failedPluginText: [...document.querySelectorAll('[class*=error],[class*=fail],[class*=recovery]')].map((e) => (e.innerText || '').slice(0, 300)),
    at: new Date().toISOString(),
  }
})()
