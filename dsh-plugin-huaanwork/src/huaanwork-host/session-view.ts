import { readFile } from 'node:fs/promises'
import { zstdDecompressSync } from 'node:zlib'

import { capToolOutput } from '@huaanwork/policy/truncate'
import { normalizeTodoEntries } from '@huaanwork/policy/todo'
import {
  failureMarkers,
  formatToolArguments,
  isShellTool,
  parseToolArguments,
  shellCommandOf,
} from '../client-huaanwork/logic/commandOutcome.ts'
import { extractToolSummaryFields } from '../client-huaanwork/logic/toolSummary.ts'
import type { SessionDetailRecord, SessionSummary } from '../client-huaanwork/rpc-types.ts'

const ZSTD_MAGIC = 0xfd2fb528

/**
 * 会话日志的 zstd 容器是「拼接帧」:持久化层每个写批次追加一个完整帧。
 * 单次 zstdDecompressSync 只能解出首帧(只剩 header),必须逐帧解压后拼接。
 * 尾帧不完整(写入进行中被读到)时忽略该尾部,保证读历史不因并发写失败。
 */
export function decompressZstdFrames(buffer: Buffer): string {
  const parts: string[] = []
  let offset = 0
  while (offset < buffer.length) {
    const end = scanZstdFrameEnd(buffer, offset)
    if (end === undefined) break
    parts.push(zstdDecompressSync(buffer.subarray(offset, end)).toString('utf8'))
    offset = end
  }
  return parts.join('')
}

/**
 * 定位自 start 起的单个完整 zstd 帧的结束偏移(不解压数据块)。
 * 帧结构:4B magic + 帧头(descriptor + 可选 window/dictionary/FCS 字段)+ 数据块序列 + 可选 4B 校验。
 * 返回 undefined 表示尾帧不完整;帧结构非法(坏 magic / 保留位)抛错。
 */
function scanZstdFrameEnd(buffer: Buffer, start: number): number | undefined {
  let offset = start
  if (buffer.length - offset < 4) return undefined
  if (buffer.readUInt32LE(offset) !== ZSTD_MAGIC) {
    throw new Error(`corrupt zstd session log: invalid frame magic at byte ${offset}`)
  }
  offset += 4
  if (offset === buffer.length) return undefined
  const descriptor = buffer.readUInt8(offset)
  offset += 1
  const contentSizeFlag = descriptor >>> 6
  const singleSegment = (descriptor & 32) !== 0
  const checksum = (descriptor & 4) !== 0
  const dictionaryFlag = descriptor & 3
  const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
  const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
  const headerBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
  if (buffer.length - offset < headerBytes) return undefined
  offset += headerBytes
  for (;;) {
    if (buffer.length - offset < 3) return undefined
    const blockHeader = buffer.readUIntLE(offset, 3)
    offset += 3
    const lastBlock = (blockHeader & 1) !== 0
    const blockType = (blockHeader >>> 1) & 3
    const blockSize = blockHeader >>> 3
    if (blockType === 3) throw new Error(`corrupt zstd session log: reserved block type at byte ${offset - 3}`)
    const payloadBytes = blockType === 1 ? 1 : blockSize
    if (buffer.length - offset < payloadBytes) return undefined
    offset += payloadBytes
    if (lastBlock) break
  }
  if (checksum) {
    if (buffer.length - offset < 4) return undefined
    offset += 4
  }
  return offset
}

/**
 * 会话日志 JSONL 的只读投影:把 dsh 的 append-only 事件日志变成
 * 「任务列表摘要」(session.list)与「可读会话记录」(session.open)。
 *
 * 事件行的既定形状(@deepseek-ai/dsh-session):
 * - header:`{ type: "session", version, id, createdAt, cwd?, origin?, parentSession?, delegationDepth }`
 * - `user/message`:data 即消息 `{ role: "user", content: [{ type: "text", text }], source?: { kind } }`
 * - `assistant/message`:`data.message.content` 为 `reasoning` / `text` / `tool-call` 块
 * - `tool/call`:`data: { turn, step, callId, name, arguments }`
 * - `tool/result`:结果为工具消息;真实 v4 日志把文本放在 `data.message.content`
 *   的 `text` 块里,并带消息级 `toolCallId` / `isError`;旧日志则把文本与
 *   `isError` 包在内嵌的 `tool-result` 块里(两种形状都解析)
 * - `session/title`:`data: { title, messageSeqs, source }`(取最后一条为准)
 *
 * 解析必须容错:未知事件、坏行、缺字段一律跳过,绝不让列表因单个
 * 损坏日志失败。
 */

/** 标题最长保留 80 字符,避免超长首条消息把列表/弹窗撑爆。 */
const TITLE_MAX_CHARS = 80

/** 合成工具结果错误码;真实错误码(ABORTED、TOOL_TIMEOUT 等)不在此列。 */
const TOOL_OUTCOME_UNKNOWN = 'TOOL_OUTCOME_UNKNOWN'
const TOOL_NOT_STARTED = 'TOOL_NOT_STARTED'
const TOOL_ABORTED_BEFORE_DISPATCH = 'ABORTED_BEFORE_DISPATCH'

/**
 * 结果页工具名(与 huaanwork-guardrails/result-artifact-tools.ts 的常量同名)。
 * 它的参数含完整结果正文:历史投影必须保留身份与配对,但不得调用通用
 * `formatToolArguments` 把正文写进可读记录;客户端会整体跳过它的工具卡。
 */
const RESULT_PRESENT_TOOL = 'result_present'

type Json = Record<string, unknown>

/** 解析会话日志首行 header;非 `type: "session"` 行返回 undefined。 */
export function parseSessionHeader(line: string): Json | undefined {
  try {
    const value = JSON.parse(line) as Json
    return value.type === 'session' ? value : undefined
  } catch {
    return undefined
  }
}

/** 读取整份会话日志文本;.zstd 为拼接帧容器,逐帧解压拼接。 */
export async function readSessionText(path: string): Promise<string> {
  const contents = await readFile(path)
  return path.endsWith('.zstd') ? decompressZstdFrames(contents) : contents.toString('utf8')
}

/** 只读会话 header(首行)。 */
export async function readSessionHeader(path: string): Promise<Record<string, unknown> | undefined> {
  const [line] = (await readSessionText(path)).split('\n')
  return parseSessionHeader(line ?? '') as Record<string, unknown> | undefined
}

/**
 * 从整份日志文本提取列表摘要。标题优先级:
 * `session/title` 事件(最后一条)> 首条用户消息 > 「未命名 · M月D日」兜底。
 */
export function summarizeSessionLog(text: string): SessionSummary | undefined {
  const lines = text.split('\n')
  const header = parseSessionHeader(lines[0] ?? '')
  if (!header || typeof header.id !== 'string' || typeof header.createdAt !== 'number') return undefined

  let titledFromEvent = ''
  let firstUserText = ''
  let lastTime = header.createdAt
  let messageCount = 0
  let turnCount = 0

  for (const line of lines.slice(1)) {
    const event = parseJsonLine(line)
    if (!event) continue
    if (typeof event.time === 'number' && event.time > lastTime) lastTime = event.time
    const data = asObject(event.data)
    switch (event.type) {
      case 'session/title':
        if (typeof data.title === 'string' && data.title.trim()) titledFromEvent = data.title.trim()
        break
      case 'turn/start':
        turnCount += 1
        break
      case 'user/message': {
        // 与 turn-anchors 同一「真实用户回合」判定:只有 `user` / 缺 kind(旧日志)算人类消息;
        // 完成通知、运行时上下文、指令注入、技能目录等系统消息不进标题、不计数。
        const kind = sourceKind(data)
        if (kind !== '' && kind !== 'user') break
        messageCount += 1
        if (!firstUserText) firstUserText = firstTextOfMessage(data)
        break
      }
      case 'assistant/message': {
        const message = asObject(data.message)
        if (messageHasVisibleText(message)) messageCount += 1
        break
      }
      default:
        break
    }
  }

  const createdAt = header.createdAt
  return {
    id: header.id,
    title: clipText(titledFromEvent || firstUserText || fallbackTitle(createdAt), TITLE_MAX_CHARS),
    createdAt,
    lastTime,
    ...(typeof header.cwd === 'string' ? { cwd: header.cwd } : {}),
    ...(typeof header.origin === 'string' ? { origin: header.origin } : {}),
    ...(typeof header.parentSession === 'string' ? { parentSession: header.parentSession } : {}),
    messageCount,
    turnCount,
  }
}

/** 把日志事件流映射为按顺序排列的可读记录(用户消息、助手回复、工具调用与结果)。 */
export function detailRecords(text: string): SessionDetailRecord[] {
  const records: SessionDetailRecord[] = []
  const toolNames = new Map<string, string>()
  const lines = text.split('\n')
  const events = lines.slice(1).map(parseJsonLine).filter((event): event is Json => event !== undefined)
  const turnEndReasons = new Map<number, string>()
  let roundKey: number | undefined
  /** 最近一条普通人类用户回合的持久锚点:goal 续轮与系统通知不清空也不篡改它。 */
  let currentOrdinaryUserClientId: string | undefined
  for (const event of events) {
    if (event.type !== 'turn/end') continue
    const data = asObject(event.data)
    const reason = asObject(data.reason)
    if (typeof data.turn === 'number' && typeof reason.kind === 'string') {
      turnEndReasons.set(data.turn, reason.kind)
    }
  }
  for (const event of events) {
    const data = asObject(event.data)
    const time = typeof event.time === 'number' ? event.time : 0
    switch (event.type) {
      case 'user/message': {
        const source = asObject(data.source)
        const kind = sourceKind(data)
        // 与 turn-anchors 同一「真实用户回合」判定:只有普通用户(或旧日志缺 source)与
        // 有效 goal 续轮(round > 0)产出 user 记录;其余系统/注入消息一律过滤。
        if (kind !== '' && kind !== 'user' && kind !== 'goal') break
        const goalRound = kind === 'goal' && typeof source.round === 'number' && source.round > 0
          ? source.round
          : undefined
        if (kind === 'goal' && goalRound === undefined) break
        const messageText = firstTextOfMessage(data)
        // 普通用户记录带上 Host 生成的持久消息 id;goal 续轮不写(它不是新的用户回合)。
        // 渲染用的数值 id 由客户端 allocId() 重新分配,不复用这个历史 id。
        const persistedId = goalRound === undefined && typeof data.id === 'string' && data.id.length > 0
          ? data.id
          : undefined
        // 只有真实普通用户消息换锚:goal 续轮与已过滤的系统/插件消息不参与;
        // 缺 id 或无文本的普通用户消息同样清掉旧锚(与 turn-anchors 的 fail closed 一致)。
        if (goalRound === undefined) currentOrdinaryUserClientId = messageText ? persistedId : undefined
        if (messageText) {
          records.push({
            kind: 'user',
            time,
            text: messageText,
            ...(goalRound === undefined ? {} : { goalRound }),
            ...(persistedId === undefined ? {} : { clientMessageId: persistedId }),
          })
        }
        break
      }
      case 'step/start': {
        roundKey = typeof event.seq === 'number' ? event.seq : undefined
        break
      }
      case 'assistant/message': {
        const message = asObject(data.message)
        const blocks = Array.isArray(message.content) ? message.content : []
        const reasoningParts: string[] = []
        const textParts: string[] = []
        for (const block of blocks.map((entry) => asObject(entry))) {
          if (block.type === 'reasoning' && typeof block.text === 'string') reasoningParts.push(block.text)
          else if (block.type === 'text' && typeof block.text === 'string') textParts.push(block.text)
        }
        const thought = reasoningParts.map((part) => part.trim()).filter((part) => part.length > 0).join('\n\n')
        const messageText = textParts.join('\n\n').trim()
        if (thought) records.push({ kind: 'thinking', time, text: thought, ...(roundKey === undefined ? {} : { roundKey }) })
        if (messageText) records.push({ kind: 'assistant', time, text: messageText, ...(roundKey === undefined ? {} : { roundKey }) })
        break
      }
      case 'tool/call': {
        const name = typeof data.name === 'string' ? data.name : ''
        // 结果页工具的 arguments 含完整正文:不生成 args、command 或 summaryFields,正文不进入可读记录。
        // 真实 JSONL 日志把 arguments 序列化成 JSON 字符串:只解析一次,避免对长日志重复 JSON.parse;
        // 若解码结果仍为字符串(坏 JSON 或双重编码字符串),不二次解析以免改变既有语义。
        const rawParsedArgs = name === RESULT_PRESENT_TOOL ? undefined : parseToolArguments(data.arguments)
        const nonStringArgs = typeof rawParsedArgs === 'string' ? undefined : rawParsedArgs
        const args = name === RESULT_PRESENT_TOOL
          ? undefined
          : formatToolArguments(typeof rawParsedArgs === 'string' ? data.arguments : rawParsedArgs)
        const command = name === RESULT_PRESENT_TOOL ? undefined : shellCommandOf(name, nonStringArgs)
        const summaryFields = name === RESULT_PRESENT_TOOL ? undefined : extractToolSummaryFields(name, nonStringArgs, command)
        if (typeof data.callId === 'string') toolNames.set(data.callId, name)
        // 结构化 todos 必须从原始已解析参数解码(展示用 args 已截断且不可还原),坏条目逐条过滤;其他工具不解析。
        const parsedArgs: Json = name === 'todo_write' ? asObject(nonStringArgs) : {}
        const todos = name === 'todo_write' ? normalizeTodoEntries(parsedArgs.todos) : undefined
        records.push({
          kind: 'tool-call',
          time,
          ...(roundKey === undefined ? {} : { roundKey }),
          name,
          ...(typeof data.callId === 'string' ? { callId: data.callId } : {}),
          ...(args !== undefined ? { args } : {}),
          ...(command !== undefined ? { command } : {}),
          ...(summaryFields === undefined ? {} : { summaryFields }),
          ...(todos !== undefined ? { todos } : {}),
          ...(name === 'todo_write' && currentOrdinaryUserClientId !== undefined
            ? { clientMessageId: currentOrdinaryUserClientId }
            : {}),
        })
        break
      }
      case 'tool/result': {
        const message = asObject(data.message)
        const blocks = Array.isArray(message.content) ? message.content.map(asObject) : []
        const nested = blocks.find((entry) => entry.type === 'tool-result')
        // 真实 v4 的文本在消息自己的 content 里;旧日志的文本只在内嵌的 tool-result 块里。
        const ownText = firstTextOfMessage(message)
        const legacyText = nested === undefined ? '' : firstTextOfMessage(nested)
        const resultText = ownText || legacyText
        const source = asObject(message.source)
        // v4 的 callId 在消息自身的 toolCallId 上;旧形状只有 source.callId。
        const messageCallId = typeof message.toolCallId === 'string' ? message.toolCallId : undefined
        const sourceCallId = typeof source.callId === 'string' ? source.callId : undefined
        const callId = messageCallId ?? sourceCallId
        const error = asObject(data.error)
        const code = typeof error.code === 'string' ? error.code : undefined
        const turn = typeof data.turn === 'number' ? data.turn : undefined
        const synthetic = syntheticToolOutcome(code, turn === undefined ? undefined : turnEndReasons.get(turn))
        // 失败标记在未截断的结果文本里解析(截断会丢掉中段);
        // 只对 shell 工具解析,避免读到文件里引用的标记文字。
        const markers = callId !== undefined && isShellTool(toolNames.get(callId) ?? '')
          ? failureMarkers(resultText)
          : []
        // 与实时桥同一截断形状:保留头、尾和中间的截断标记;上限用 capToolOutput 的默认值
        // (32 KiB,按 UTF-8 字节计;中文约占 3 字节/字,不与实时输出双标)。
        const capped = capToolOutput(resultText, '')
        const unshownMarkers = markers.filter((marker) => !capped.text.includes(marker))
        const text = unshownMarkers.length > 0 ? `${capped.text} ${unshownMarkers.join(' ')}` : capped.text
        records.push({
          kind: 'tool-result',
          time,
          ...(callId === undefined ? {} : { callId }),
          isError: message.isError === true || nested?.isError === true || markers.length > 0,
          text,
          truncated: capped.truncated,
          ...(synthetic === undefined ? {} : { synthetic }),
        })
        break
      }
      default:
        break
    }
  }
  const hiddenCallIds = new Set<string>()
  for (const record of records) {
    if (record.kind === 'tool-result' && record.synthetic === 'hidden' && record.callId !== undefined) {
      hiddenCallIds.add(record.callId)
    }
  }
  return records.filter((record) => {
    if (record.kind === 'tool-result' && record.synthetic === 'hidden') return false
    if (record.kind === 'tool-call' && record.callId !== undefined && hiddenCallIds.has(record.callId)) return false
    return true
  })
}

/**
 * 合成 closer 的展示归一：崩溃恢复的 outcome-unknown 记「结果未记录」；
 * 取消/失败回合的 outcome-unknown 记「已中断」；未启动调用整条丢弃。
 * 真实错误码（ABORTED、TOOL_TIMEOUT 等）不在此列，保持真实失败。
 */
function syntheticToolOutcome(
  code: string | undefined,
  turnEndReason: string | undefined,
): 'interrupted' | 'resultMissing' | 'hidden' | undefined {
  if (code === TOOL_NOT_STARTED || code === TOOL_ABORTED_BEFORE_DISPATCH) return 'hidden'
  if (code !== TOOL_OUTCOME_UNKNOWN) return undefined
  return turnEndReason === 'aborted' || turnEndReason === 'error' ? 'interrupted' : 'resultMissing'
}

function parseJsonLine(line: string): Json | undefined {
  if (!line) return undefined
  try {
    const value = JSON.parse(line) as Json
    return typeof value.type === 'string' ? value : undefined
  } catch {
    return undefined
  }
}

function asObject(value: unknown): Json {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {}
}

function sourceKind(message: Json): string {
  const source = asObject(message.source)
  return typeof source.kind === 'string' ? source.kind : ''
}

function firstTextOfMessage(message: Json): string {
  const blocks = Array.isArray(message.content) ? message.content : []
  return blocks
    .map(asObject)
    .filter((block) => block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text as string)
    .join('\n')
    .trim()
}

function messageHasVisibleText(message: Json): boolean {
  return firstTextOfMessage(message).length > 0
}

/** 单行化并按需截断;超长时追加省略标记。 */
function clipText(text: string, maxChars: number, suffix = '…'): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= maxChars) return flat
  return `${flat.slice(0, maxChars)}${suffix}`
}

function fallbackTitle(createdAt: number): string {
  const date = new Date(createdAt)
  return `未命名 · ${date.getMonth() + 1}月${date.getDate()}日`
}
