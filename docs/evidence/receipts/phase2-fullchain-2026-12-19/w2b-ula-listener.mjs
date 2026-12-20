// fix round 1 (F3): throwaway HTTPS listener bound on a ULA address, so the bridge-free
// self-connect contrast can be re-run against a listener that really exists (wave 2a bound
// port 59701 this way). Prerequisite for w2b-ula-selfconnect.mjs variant (a).
// Usage: node w2b-ula-listener.mjs <address> <port> <keyPem> <certPem>
//   generate a throwaway pair first (never commit it):
//   openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=throwaway -keyout /tmp/k.pem -out /tmp/c.pem
// Prints {"bound":...} once listening, then {"closed":...} on SIGINT/SIGTERM. Nothing else.
// Bind failure is printed as {"bindError":code} and exits 1 — record that honestly instead of
// falling back to the no-listener variant.
import https from 'node:https'
import net from 'node:net'
import { readFileSync } from 'node:fs'
const [addr, port, keyPath, certPath] = process.argv.slice(2)
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const srv = https.createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (q, r) => {
  r.writeHead(200, { 'content-type': 'application/json' })
  r.end('{"mode":"toc","total":0,"truncated":false,"items":[]}')
})
srv.once('error', (e) => { out({ bindError: e.code ?? String(e.message), addr, port: Number(port) }); process.exit(1) })
srv.listen(Number(port), addr, () => {
  out({ bound: true, addr, port: srv.address().port, family: net.isIP(addr) })
})
const bye = () => { srv.close(() => { out({ closed: true, addr, port: Number(port) }); process.exit(0) }) }
process.on('SIGTERM', bye)
process.on('SIGINT', bye)
