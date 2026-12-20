(() => {
  if (window.__faObs) return { already: true, permission: Notification.permission, notif: window.__faObs.notif.length }
  const obs = { notif: [], runEnd: [], installedAt: Date.now(), permissionAtInstall: Notification.permission }
  const Orig = window.Notification
  class Observed extends Orig {
    constructor(title, options) {
      obs.notif.push({ at: Date.now(), title, body: options && options.body, permission: Orig.permission })
      super(title, options)
    }
  }
  window.Notification = Observed
  window.__faObs = obs
  const sock = new WebSocket(`ws://${location.host}/huaanwork/events`)
  sock.onmessage = (m) => {
    try {
      const e = JSON.parse(String(m.data))
      if (e.event === 'automation/run-end' || e.event === 'automation/missed') obs.runEnd.push({ at: Date.now(), event: e })
    } catch { /* ignore non-json */ }
  }
  window.__faObsSock = sock
  return { installed: true, permission: obs.permissionAtInstall, installedAt: obs.installedAt, href: location.href }
})()