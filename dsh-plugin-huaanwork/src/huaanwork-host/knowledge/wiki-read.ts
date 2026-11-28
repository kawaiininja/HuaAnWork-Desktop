/**
 * Wiki 只读文件读取（M1-3 Task 3；`kb_read_wiki` 与 Task 5 的 `knowledge.wikiFile` 共用）。
 *
 * 安全口径（规格 §6.4 / §9.2）：
 * - 相对路径逐段校验：拒绝绝对路径、空段、`.`/`..` 与 NUL；
 * - 逐段 `lstat`：任何一段是符号链接都拒绝（链接指向库内也不行），只用字面路径读取；
 * - 只接受常规文件，单文件 ≤ `MAX_WIKI_FILE_BYTES`（256 KiB）；
 * - `wikiSha256` 是字节 SHA-256（不是字符串哈希），供引用识别「同路径的新内容」。
 *
 * 本文件会被 Worker/测试以 `.ts` 源码直接加载（Node type-stripping），因此不得使用
 * `enum`、构造器参数属性或 `namespace`；纯类型导入必须写 `import type`。
 */

import { createHash } from 'node:crypto'
import { lstat, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { MAX_WIKI_FILE_BYTES } from './types.ts'

/** 读取结果的稳定分支：调用方按 `status` 映射错误码，绝不把新正文顶替历史命中。 */
export type WikiReadStatus =
  | 'ok'
  | 'file-missing'
  | 'file-too-large'
  | 'path-invalid'
  | 'version-mismatch'

export type WikiReadResult =
  | {
      readonly status: 'ok'
      /** 规范化后的库内相对路径（POSIX 分隔符）。 */
      readonly path: string
      readonly body: string
      readonly wikiSha256: string
      readonly title: string | undefined
    }
  | {
      readonly status: 'version-mismatch'
      readonly path: string
      /** 当前正文的字节 SHA-256：调用方只回报指纹，绝不展示新正文。 */
      readonly wikiSha256: string
    }
  | {
      readonly status: 'file-missing' | 'file-too-large' | 'path-invalid'
      readonly path: string
    }

export interface ReadWikiFileAtInput {
  /** 该库的 `wiki/` 根（`neutralKnowledgeWikiRootPath`）。 */
  readonly wikiRoot: string
  /** 库内相对路径（如 `INDEX.md`、`topics/security.md`）。 */
  readonly path: string
  /** 可选期望指纹；不一致只返回 `version-mismatch` 与当前指纹。 */
  readonly expectedSha256?: string
}

function isErrnoCode(error: unknown, code: string): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === code
}

/**
 * 规范化库内相对路径：统一 `/`，拒绝绝对路径、空段、`.`/`..` 与 NUL。
 *
 * 只做词法校验（在 `lstat` 之前），真正的包含性由逐段 `lstat` 拒绝符号链接来保证。
 *
 * @param raw - 调用方传入的相对路径
 * @returns 规范化路径；非法时 `undefined`
 */
export function normalizeWikiRelPath(raw: string): string | undefined {
  if (typeof raw !== 'string' || raw.length === 0) return undefined
  if (raw.includes('\u0000')) return undefined
  const unified = raw.replace(/\\/gu, '/')
  if (unified.startsWith('/')) return undefined
  // Windows 盘符（`C:/...`）与 UNC 已被前导 `/`/盘符判定拒绝。
  if (/^[A-Za-z]:/u.test(unified)) return undefined
  const segments = unified.split('/')
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') return undefined
  }
  return segments.join('/')
}

/** 正文第一处 ATX 标题（跳过 frontmatter 块）。 */
function firstAtxHeading(lines: readonly string[], start: number): string | undefined {
  for (let index = start; index < lines.length; index += 1) {
    const match = /^#{1,6}\s+(.+?)\s*#*\s*$/u.exec(lines[index] ?? '')
    if (match === null) continue
    const title = (match[1] ?? '').trim()
    if (title !== '') return title
  }
  return undefined
}

/**
 * Wiki 标题：frontmatter 的 `title:` 优先，其次正文第一行 ATX 标题。
 *
 * frontmatter 只在文件以 `---` 开头的独立行起算，且必须有闭合的 `---` 行；
 * 未闭合时按正文处理，避免把整篇 YAML 吞成元信息。
 *
 * @param body - Wiki 文件正文
 * @returns 标题；两处都没有时为 `undefined`
 */
export function extractWikiTitle(body: string): string | undefined {
  const lines = body.replace(/^\uFEFF/u, '').split(/\r?\n/u)
  let contentStart = 0
  if ((lines[0] ?? '').trim() === '---') {
    let close = -1
    for (let index = 1; index < lines.length; index += 1) {
      if ((lines[index] ?? '').trim() === '---') {
        close = index
        break
      }
    }
    if (close > 1) {
      for (let index = 1; index < close; index += 1) {
        const line = lines[index] ?? ''
        const match = /^title\s*:\s*(.*)$/u.exec(line)
        if (match === null) continue
        const value = (match[1] ?? '').trim().replace(/^(['"])(.*)\1$/u, '$2').trim()
        if (value !== '') return value
      }
      contentStart = close + 1
    }
  }
  return firstAtxHeading(lines, contentStart)
}

/**
 * 读取 `wiki/` 内的一个 Markdown 文件。
 *
 * 顺序是安全约束：词法校验 → 逐段 `lstat`（拒绝符号链接）→ 常规文件 → 字节上限 →
 * 读字节 → 指纹 → 期望指纹比对。任何一步失败都不返回正文。
 *
 * @param input - `wikiRoot`、库内相对路径与可选期望指纹
 * @returns 稳定分支结果；I/O 异常按 `file-missing` 收敛，不让工具抛未分类错误
 */
export async function readWikiFileAt(input: ReadWikiFileAtInput): Promise<WikiReadResult> {
  const relPath = normalizeWikiRelPath(input.path)
  if (relPath === undefined) return { status: 'path-invalid', path: input.path }

  const segments = relPath.split('/')
  let current = input.wikiRoot
  let size = 0
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index] ?? ''
    current = join(current, segment)
    let info
    try {
      info = await lstat(current)
    } catch {
      // 缺失、父段不是目录或其它 I/O 异常都按「文件不存在」收敛；不猜测内容。
      return { status: 'file-missing', path: relPath }
    }
    // 任何一段（含目录段）是符号链接都拒绝：不用 realpath 跟随链接。
    if (info.isSymbolicLink()) return { status: 'path-invalid', path: relPath }
    const last = index === segments.length - 1
    if (!last) {
      if (!info.isDirectory()) return { status: 'file-missing', path: relPath }
      continue
    }
    if (!info.isFile()) return { status: 'file-missing', path: relPath }
    size = info.size
  }
  if (size > MAX_WIKI_FILE_BYTES) return { status: 'file-too-large', path: relPath }

  let bytes: Buffer
  try {
    bytes = await readFile(current)
  } catch (error) {
    if (isErrnoCode(error, 'ENOENT') || isErrnoCode(error, 'ENOTDIR')) {
      return { status: 'file-missing', path: relPath }
    }
    return { status: 'file-missing', path: relPath }
  }
  const wikiSha256 = createHash('sha256').update(bytes).digest('hex')
  if (input.expectedSha256 !== undefined && input.expectedSha256 !== wikiSha256) {
    // 哈希不一致：只回报当前指纹，调用方据此回落历史摘录，绝不展示新正文。
    return { status: 'version-mismatch', path: relPath, wikiSha256 }
  }
  const body = bytes.toString('utf8')
  return { status: 'ok', path: relPath, body, wikiSha256, title: extractWikiTitle(body) }
}
