// Committed evidence helper (phase2 Task 7). Not product code, not a framework.
// Usage: node cdp-eval.mjs reload            -> Page.reload on the running renderer
//        node cdp-eval.mjs eval <expr-file>  -> Runtime.evaluate (same-origin, awaitPromise)
// CDP_PORT defaults to 9333. Prints one JSON line; exit 2 on page exception.
import { readFileSync } from 'node:fs'
const port = process.env.CDP_PORT || '9333'
const [cmd, arg] = process.argv.slice(2)
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
const page = targets.find((t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string')
if (!page) throw new Error('no page target')
const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res, rej) => {
  socket.addEventListener('open', res, { once: true })
  socket.addEventListener('error', () => rej(new Error('ws failed')), { once: true })
})
let seq = 0
const pending = new Map()
socket.addEventListener('message', (e) => {
  const m = JSON.parse(String(e.data))
  const p = pending.get(m.id)
  if (!p) return
  pending.delete(m.id)
  if (m.error) p.rej(new Error(JSON.stringify(m.error)))
  else p.res(m.result)
})
const call = (method, params = {}) => new Promise((res, rej) => {
  const id = ++seq
  pending.set(id, { res, rej })
  socket.send(JSON.stringify({ id, method, params }))
})
if (cmd === 'reload') {
  await call('Page.enable')
  const r = await call('Page.reload', { ignoreCache: false })
  console.log(JSON.stringify({ reloadedAt: Date.now(), targetId: page.id, url: page.url, result: r ?? null }))
} else {
  await call('Runtime.enable')
  const r = await call('Runtime.evaluate', { expression: readFileSync(arg, 'utf8'), returnByValue: true, awaitPromise: true, userGesture: true })
  if (r.exceptionDetails) {
    console.error('EXCEPTION', JSON.stringify(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
    socket.close()
    process.exit(2)
  }
  console.log(JSON.stringify(r.result?.value ?? null))
}
socket.close()
process.exit(0)