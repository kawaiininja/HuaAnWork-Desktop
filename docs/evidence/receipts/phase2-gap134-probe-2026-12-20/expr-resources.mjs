(() => {
  const res = performance.getEntriesByType('resource').map((r) => ({
    name: r.name.replace(location.origin, ''),
    type: r.initiatorType,
    dur: Math.round(r.duration),
    size: r.transferSize,
    status: r.responseStatus,
  }))
  return {
    navStart: new Date(performance.timeOrigin).toISOString(),
    now: new Date().toISOString(),
    resourceCount: res.length,
    zeroSize: res.filter((r) => r.size === 0 && r.type !== 'beacon').map((r) => `${r.status ?? '?'} ${r.name.slice(0, 140)}`),
    failedish: res.filter((r) => r.status >= 400).map((r) => `${r.status} ${r.name.slice(0, 140)}`),
    last10: res.slice(-10).map((r) => `${r.status ?? '?'} ${r.dur}ms ${r.name.slice(0, 120)}`),
    at: new Date().toISOString(),
  }
})()
