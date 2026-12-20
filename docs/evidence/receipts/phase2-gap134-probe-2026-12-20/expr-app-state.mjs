(() => ({
  readyState: document.readyState,
  url: location.href,
  title: document.title,
  hasAuth: document.querySelector('.auth-gate') !== null,
  hasComposer: document.querySelector('.composer textarea') !== null,
  hasShell: document.querySelector('.app-shell') !== null,
  body: (document.body?.innerText ?? '').slice(0, 1200),
  at: new Date().toISOString(),
}))()
