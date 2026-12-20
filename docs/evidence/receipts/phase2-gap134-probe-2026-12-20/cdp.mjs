// CDP attach helper. Pattern copied from
// dsh-plugin-huaanwork/scripts/huaanwork-accept-three-packages.mjs
// (listPageTargets ~:618, connectCdp/Runtime.evaluate ~:620-684).
// Usage: node cdp.mjs <expression-file> [timeoutMs]
// Plain Runtime.evaluate only. No fetch wrapping, no iframes, no log sink.
import { readFileSync } from 'node:fs'

const PORT = Number(process.env.FA_CDP_PORT ?? '9333')
const file = process.argv[2]
const timeoutMs = Number(process.argv[3] ?? '120000')
if (!file) { console.error('usage: node cdp.mjs <expression-file> [timeoutMs]'); process.exit(2) }

async function listPageTargets(cdpPort) {
  try {
    const response = await fetch(`http://127.0.0.1:${cdpPort}/json/list`)
    if (!response.ok) return []
    const targets = await response.json()
    return targets.filter((t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string')
  } catch { return [] }
}

async function connectCdp(wsUrl, waitMs) {
  const socket = new WebSocket(wsUrl)
  await new Promise((resolveOpen, rejectOpen) => {
    const timer = setTimeout(() => rejectOpen(new Error(`CDP WebSocket did not open in ${waitMs}ms`)), 15000)
    socket.addEventListener('open', () => { clearTimeout(timer); resolveOpen() }, { once: true })
    socket.addEventListener('error', () => { clearTimeout(timer); rejectOpen(new Error('CDP WebSocket failed')) }, { once: true })
  })
  let sequence = 0
  const pending = new Map()
  const rejectPending = (cause) => {
    for (const entry of pending.values()) { clearTimeout(entry.timer); entry.reject(cause) }
    pending.clear()
  }
  socket.addEventListener('close', () => rejectPending(new Error('CDP target closed')))
  socket.addEventListener('error', () => rejectPending(new Error('CDP WebSocket failed')))
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (!message.id) return
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    clearTimeout(entry.timer)
    if (message.error) entry.reject(new Error(JSON.stringify(message.error)))
    else entry.resolve(message.result)
  })
  const call = (method, params = {}) => new Promise((resolveCall, rejectCall) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); rejectCall(new Error(`${method} timed out after ${waitMs}ms`)) }, waitMs)
    pending.set(id, { resolve: resolveCall, reject: rejectCall, timer })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const response = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (response.exceptionDetails) {
      throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text ?? 'evaluation failed')
    }
    return response.result?.value
  }
  await call('Runtime.enable')
  return { call, evaluate, close() { rejectPending(new Error('CDP client closed')); try { socket.close() } catch { /* closed */ } } }
}

const targets = await listPageTargets(PORT)
if (targets.length === 0) { console.error('no page target'); process.exit(4) }
const client = await connectCdp(targets[0].webSocketDebuggerUrl, timeoutMs)
try {
  const value = await client.evaluate(readFileSync(file, 'utf8'))
  console.log(JSON.stringify(value, null, 1))
} catch (cause) {
  console.error(String(cause?.message ?? cause))
  process.exitCode = 3
} finally {
  client.close()
}
