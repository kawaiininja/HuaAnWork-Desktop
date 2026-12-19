// Re-runnable probe: automation.list projection (same-origin product route, no writes).
(async () => {
  const at = Date.now()
  const r = await fetch('/huaanwork/automation/list')
  const b = await r.json()
  return {
    at, atLocal: new Date(at).toString(), origin: location.origin, httpStatus: r.status,
    count: (b.automations || []).length,
    automations: (b.automations || []).map((a) => ({
      id: a.id, name: a.name, kind: a.kind, schedule: a.schedule, enabled: a.enabled,
      createdAt: a.createdAt, nextRunAt: a.nextRunAt, lastStatus: a.lastStatus, lastRunAt: a.lastRunAt,
      missedPolicy: a.missedPolicy, taskShape: a.taskShape, command: a.command,
    })),
  }
})()