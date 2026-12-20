// wave 2a item 5 [B]2 control, persisted in wave 2b (D2), port made an argv in fix round 1 (F3):
// bridge-free self-connect to a ULA address. No bridge, no package, no credentials — node:https only.
// Usage: node w2b-ula-selfconnect.mjs [address] [timeoutMs] [port]
//   address   default fdfe:dcba:9876::1 (this host's only configured ULA, utun1024)
//   timeoutMs default 5000
//   port      default 8443 — HISTORICAL no-listener variant only (see below)
// Two distinct variants; do not conflate them:
//   (a) BOUND-LISTENER variant (the one wave 2a's causal claim rests on): FIRST bind an HTTPS
//       listener on the same ULA address, e.g.
//         openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=throwaway \
//           -keyout /tmp/k.pem -out /tmp/c.pem
//         node w2b-ula-listener.mjs <address> <port> /tmp/k.pem /tmp/c.pem &
//       THEN run this helper with that same <port>. Expected on this host: ETIMEDOUT at
//       ~timeoutMs even though a listener is bound => the ULA address is not self-reachable
//       (tunnel routing), so the bridge REQUEST_TIMEOUT is not a bridge defect.
//       Kill the listener afterwards. Never point this at the 127.0.0.1:8443 backend.
//   (b) NO-LISTENER variant: any port with nothing bound on the ULA address. ETIMEDOUT here
//       is weaker evidence (no listener was ever there). The 19:00:26 / 19:06:49 runs recorded
//       in the receipt used port 8443 on the ULA address, where no listener exists.
// Prints one JSON line: elapsed ms + error code (or status). No prose, no credentials.
import https from 'node:https'
const addr = process.argv[2] ?? 'fdfe:dcba:9876::1'
const timeoutMs = Number(process.argv[3] ?? 5000)
const port = Number(process.argv[4] ?? 8443)
const t0 = Date.now()
const req = https.get({ host: addr, port, path: '/', family: 6, timeout: timeoutMs, rejectUnauthorized: false }, (res) => {
  res.resume()
  res.on('end', () => { process.stdout.write(JSON.stringify({ addr, port, timeoutMs, elapsedMs: Date.now() - t0, status: res.statusCode, error: null }) + '\n') })
})
req.on('timeout', () => { req.destroy(new Error('ETIMEDOUT')) })
req.on('error', (e) => { process.stdout.write(JSON.stringify({ addr, port, timeoutMs, elapsedMs: Date.now() - t0, status: null, error: e.code ?? String(e.message) }) + '\n') })
