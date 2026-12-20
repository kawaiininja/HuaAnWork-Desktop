(() => {
  const safe = (v) => { try { return JSON.parse(JSON.stringify(v)) } catch { return String(v) } }
  return {
    bootReady: safe(globalThis.__DSH_BOOT_READY__),
    boot: safe(globalThis.__DSH_BOOT__),
    connectionRecovery: safe(globalThis.__DSH_CONNECTION_RECOVERY__),
    modelsOnboarding: safe(globalThis.__DSH_MODELS_ONBOARDING__),
    hostLiveness: typeof globalThis.huaanworkHostLiveness,
    hostLivenessKeys: globalThis.huaanworkHostLiveness ? Object.keys(globalThis.huaanworkHostLiveness) : null,
    acceptanceKeys: globalThis.huaanworkAcceptance ? Object.keys(globalThis.huaanworkAcceptance) : null,
    desktopKeys: globalThis.dshDesktop ? Object.keys(globalThis.dshDesktop) : null,
    at: new Date().toISOString(),
  }
})()
