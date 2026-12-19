// wave 2a item 5 [B]2 control, persisted in wave 2b (D2): bridge-free self-connect to the
// host's own utun ULA. No bridge, no package, no credentials — plain node:https only.
// Usage: node w2b-ula-selfconnect.mjs [address] [timeoutMs]
// Prints one JSON line: elapsed ms + error code. Proves the ULA address is not
// self-reachable on this host, so the bridge REQUEST_TIMEOUT is not a bridge defect.
import https from 'node:https'
const addr = process.argv[2] ?? 'fdfe:dcba:9876::1'
const timeoutMs = Number(process.argv[3] ?? 5000)
const t0 = Date.now()
const req = https.get({ host: addr, port: 8443, path: '/', family: 6, timeout: timeoutMs, rejectUnauthorized: false }, (res) => {
  res.resume()
  res.on('end', () => { process.stdout.write(JSON.stringify({ addr, timeoutMs, elapsedMs: Date.now() - t0, status: res.statusCode, error: null }) + '\n') })
})
req.on('timeout', () => { req.destroy(new Error('ETIMEDOUT')) })
req.on('error', (e) => { process.stdout.write(JSON.stringify({ addr, timeoutMs, elapsedMs: Date.now() - t0, status: null, error: e.code ?? String(e.message) }) + '\n') })
