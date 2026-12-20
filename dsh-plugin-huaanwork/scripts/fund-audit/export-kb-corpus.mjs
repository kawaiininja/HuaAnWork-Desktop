#!/usr/bin/env node
// One-way read-only KB corpus exporter for the fund audit integration.
// Run outside the agent sandbox by an operator holding an admin/rule_admin
// client config (memory:read Key):
//   node export-kb-corpus.mjs --profile-dir <existing-dir> \
//     --admin-config <existing-file> --regulations-dir <existing-dir> \
//     --output-dir <new-or-empty-dir>
//
// Rules:
// - The admin config is supplied separately and must NOT be the reviewer file
//   (fund-audit-reviewer.json); only admin/rule_admin roles may export KB.
// - #13 GET /api/v1/integration/memory/export is requested with limit=100 and
//   the unwrapped page.next_cursor until null (getJson returns `result` once).
// - Each memory item {name, content, content_sha256} is written verbatim as
//   server `name` (already includes `.md`; never append a suffix or use title).
//   Same-name conflicts fail; bytes are exact UTF-8 content; the written file
//   is re-read and its SHA-256 compared with the server content_sha256.
// - manifest.json records {name, file, content_sha256} plus complete:true.
// - HTTP 500 MEMORY_ITEM_TOO_LARGE / RESPONSE_TOO_LARGE are explicit failures:
//   already-written files stay, manifest.json records complete:false with the
//   cursor carried by the triggering request, stderr prints a Chinese warning
//   referencing server defect P1B-M13, and the process exits 1.
// - Only .md/.txt/.pdf/.docx regulations are copied read-only; output-dir must not
//   be inside regulations-dir (avoids recursive copying).
// - The apiKey is never written into the corpus.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { assertAllowedTargetUrl, describeError, getJson, safeError } from './fund-audit-script-common.mjs'

const EXPORT_ROUTE = '/api/v1/integration/memory/export'
const PAGE_LIMIT = 100
const MANIFEST_FILE = 'manifest.json'
const REGULATIONS_SUBDIR = 'regulations'
const ALLOWED_REGULATION_EXTENSIONS = new Set(['.md', '.txt', '.pdf', '.docx'])
const REVIEWER_CONFIG_NAME = 'fund-audit-reviewer.json'
const ADMIN_ROLES = new Set(['admin', 'rule_admin'])
const P1B_M13_WARNING = '服务端存在已登记的单条超限阻塞（P1B-M13），需管理员先处置该条记忆，导出器无法自行绕过'

function exportError(code, message) {
  const error = new Error(message)
  error.code = code
  error.error = message
  return error
}

function parseArgs(argv) {
  const names = new Map([
    ['--profile-dir', 'profileDir'],
    ['--admin-config', 'adminConfig'],
    ['--regulations-dir', 'regulationsDir'],
    ['--output-dir', 'outputDir'],
  ])
  const options = { profileDir: null, adminConfig: null, regulationsDir: null, outputDir: null }
  for (let index = 0; index < argv.length; index += 1) {
    let arg = argv[index]
    let inlineValue = null
    if (typeof arg === 'string' && arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      if (eq !== -1) {
        inlineValue = arg.slice(eq + 1)
        arg = arg.slice(0, eq)
      }
    }
    if (!names.has(arg)) throw exportError('INVALID_ARGS', `未知参数：${String(arg)}`)
    let value = inlineValue
    if (value === null) {
      if (index + 1 >= argv.length) throw exportError('INVALID_ARGS', `参数 ${arg} 缺少取值`)
      value = argv[index + 1]
      index += 1
    }
    options[names.get(arg)] = value
  }
  for (const [flag, key] of names) {
    if (typeof options[key] !== 'string' || !options[key].trim()) {
      throw exportError('INVALID_ARGS', `缺少 ${flag} 参数`)
    }
  }
  return {
    profileDir: path.resolve(options.profileDir),
    adminConfig: path.resolve(options.adminConfig),
    regulationsDir: path.resolve(options.regulationsDir),
    outputDir: path.resolve(options.outputDir),
  }
}

function requireExistingDirectory(targetPath, label) {
  let real
  try {
    real = fs.realpathSync(targetPath)
    if (!fs.statSync(real).isDirectory()) throw new Error('not a directory')
  } catch {
    throw exportError('INVALID_PATH', `${label}不存在或不是目录：${targetPath}`)
  }
  return real
}

/** 解析最长已存在祖先的真实路径，用于对尚不存在的输出目录做包含关系判断。 */
function canonicalPath(targetPath) {
  const resolved = path.resolve(targetPath)
  const suffix = []
  let current = resolved
  for (;;) {
    try {
      const real = fs.realpathSync(current)
      return suffix.length === 0 ? real : path.join(real, ...suffix.reverse())
    } catch (error) {
      if (!error || (error.code !== 'ENOENT' && error.code !== 'ENOTDIR')) throw error
      const parent = path.dirname(current)
      if (parent === current) return resolved
      suffix.push(path.basename(current))
      current = parent
    }
  }
}

function loadAdminConfig(configPath) {
  if (path.basename(configPath) === REVIEWER_CONFIG_NAME) {
    throw exportError(
      'REVIEWER_CONFIG_REJECTED',
      '--admin-config 不得复用 reviewer 凭证文件 fund-audit-reviewer.json；请由操作者单独提供 admin 或 rule_admin 角色的 client 配置',
    )
  }
  let info
  try {
    info = fs.statSync(configPath)
  } catch {
    throw exportError('ADMIN_CONFIG_MISSING', `管理员配置不存在：${configPath}`)
  }
  if (!info.isFile()) throw exportError('ADMIN_CONFIG_INVALID', '--admin-config 必须指向普通文件')
  if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) {
    throw exportError('ADMIN_CONFIG_PERMISSIONS', '管理员凭证配置权限过宽（须为 0600）')
  }
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(configPath, 'utf8'))
  } catch {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置不是有效的 JSON')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置格式无效')
  }
  if (typeof raw.role !== 'string' || !ADMIN_ROLES.has(raw.role)) {
    throw exportError(
      'ADMIN_ROLE_REJECTED',
      '--admin-config 必须为 admin 或 rule_admin 角色的管理员 client 配置（memory:read 需角色等级 ≥3；reviewer/auditor 配置不能导出 KB）',
    )
  }
  if (typeof raw.apiBaseUrl !== 'string' || !raw.apiBaseUrl.trim()) {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置缺少有效的 apiBaseUrl')
  }
  const baseText = raw.apiBaseUrl.trim()
  let base
  try {
    base = new URL(baseText)
  } catch {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 apiBaseUrl 不是有效的 URL')
  }
  if (base.protocol !== 'https:') throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 apiBaseUrl 必须使用 HTTPS 协议')
  if (base.username || base.password) throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 apiBaseUrl 不得包含凭据')
  if (base.pathname !== '/' || base.search || base.hash || /[?#]/.test(baseText)) {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 apiBaseUrl 必须为纯 origin')
  }
  if (typeof raw.apiKey !== 'string' || !raw.apiKey.trim() || /\s/.test(raw.apiKey.trim())) {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置缺少有效的 apiKey')
  }
  const timeoutMs = raw.timeoutMs === undefined ? 30000 : raw.timeoutMs
  if (typeof timeoutMs !== 'number' || !Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 45000) {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 timeoutMs 必须为 1000–45000 之间的整数')
  }
  const allowSelfSignedTls = raw.allowSelfSignedTls === undefined ? false : raw.allowSelfSignedTls
  if (typeof allowSelfSignedTls !== 'boolean') throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 allowSelfSignedTls 必须为布尔值')
  const allowLanHostname = raw.allowLanHostname === undefined ? false : raw.allowLanHostname
  if (typeof allowLanHostname !== 'boolean') throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 allowLanHostname 必须为布尔值')
  assertAllowedTargetUrl(base, allowLanHostname)
  if (raw.webBaseUrl !== undefined && raw.webBaseUrl !== null && typeof raw.webBaseUrl !== 'string') {
    throw exportError('ADMIN_CONFIG_INVALID', '管理员配置 webBaseUrl 必须为字符串')
  }
  const webBaseUrl = typeof raw.webBaseUrl === 'string' && raw.webBaseUrl.trim() ? raw.webBaseUrl.trim() : null
  return {
    apiBaseUrl: base.origin,
    webBaseUrl,
    apiKey: raw.apiKey.trim(),
    timeoutMs,
    allowSelfSignedTls,
    allowLanHostname,
  }
}

function validateOutputDirectory(outputDir, regulationsReal) {
  const outputCanonical = canonicalPath(outputDir)
  const relativePath = path.relative(regulationsReal, outputCanonical)
  if (relativePath === '' || (!relativePath.startsWith('..') && !path.isAbsolute(relativePath))) {
    throw exportError('OUTPUT_INSIDE_INPUT', '输出目录不得位于输入目录（--regulations-dir）内，避免复制法规时递归')
  }
  let info
  try {
    info = fs.statSync(outputDir)
  } catch (error) {
    if (!error || error.code !== 'ENOENT') throw exportError('OUTPUT_DIR_INVALID', `无法访问输出目录：${outputDir}`)
    return
  }
  if (!info.isDirectory()) throw exportError('OUTPUT_DIR_INVALID', '输出目录必须为目录')
  let entries
  try {
    entries = fs.readdirSync(outputDir)
  } catch {
    throw exportError('OUTPUT_DIR_INVALID', `无法读取输出目录：${outputDir}`)
  }
  if (entries.length > 0) throw exportError('OUTPUT_DIR_NOT_EMPTY', '输出目录必须为新目录或空目录（不覆盖既有语料）')
}

function copyRegulations(sourceRoot, outputRoot) {
  const targetRoot = path.join(outputRoot, REGULATIONS_SUBDIR)
  let copied = 0
  const walk = sourceDir => {
    let entries
    try {
      entries = fs.readdirSync(sourceDir, { withFileTypes: true })
    } catch {
      throw exportError('REGULATIONS_COPY_FAILED', '无法读取法规目录')
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      const sourcePath = path.join(sourceDir, entry.name)
      if (entry.isDirectory()) {
        walk(sourcePath)
        continue
      }
      if (!entry.isFile()) continue
      const extension = path.extname(entry.name).toLowerCase()
      if (!ALLOWED_REGULATION_EXTENSIONS.has(extension)) continue
      const relativePath = path.relative(sourceRoot, sourcePath)
      const destPath = path.join(targetRoot, relativePath)
      const data = fs.readFileSync(sourcePath)
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      fs.writeFileSync(destPath, data, { flag: 'wx', mode: 0o444 })
      try {
        fs.chmodSync(destPath, 0o444)
      } catch {
        // Windows 由只读属性语义忽略
      }
      copied += 1
    }
  }
  walk(sourceRoot)
  return copied
}

function writeManifest(outputDir, manifest) {
  const target = path.join(outputDir, MANIFEST_FILE)
  const tmp = path.join(outputDir, `.${MANIFEST_FILE}.tmp-${process.pid}-${Date.now()}`)
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    fs.renameSync(tmp, target)
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // 忽略清理失败
    }
    throw error
  }
}

function validateMemoryItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw exportError('INVALID_MEMORY_ITEM', '记忆条目格式无效')
  }
  const { name, content, content_sha256: contentSha256 } = item
  if (
    typeof name !== 'string'
    || name.length === 0
    || name === '.'
    || name === '..'
    || name === MANIFEST_FILE
    || name === REGULATIONS_SUBDIR
    || name.includes('/')
    || name.includes('\\')
    || name.includes('\0')
    || /[\r\n]/.test(name)
    || path.basename(name) !== name
  ) {
    throw exportError('INVALID_MEMORY_NAME', `服务端返回的记忆文件名无效：${String(name)}`)
  }
  if (typeof content !== 'string') {
    throw exportError('INVALID_MEMORY_ITEM', `记忆条目 content 无效：${name}`)
  }
  if (typeof contentSha256 !== 'string' || !/^[a-fA-F0-9]{64}$/.test(contentSha256)) {
    throw exportError('INVALID_MEMORY_ITEM', `记忆条目 content_sha256 无效：${name}`)
  }
  return { name, content, expectedSha256: contentSha256.toLowerCase() }
}

function writeMemoryItem(outputDir, item) {
  const { name, content, expectedSha256 } = validateMemoryItem(item)
  const filePath = path.join(outputDir, name)
  try {
    fs.writeFileSync(filePath, Buffer.from(content, 'utf8'), { flag: 'wx', mode: 0o644 })
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw exportError('MEMORY_NAME_CONFLICT', `导出目录已存在同名记忆文件：${name}，拒绝覆盖或自动改名`)
    }
    throw error
  }
  const written = fs.readFileSync(filePath)
  const actualSha256 = createHash('sha256').update(written).digest('hex')
  if (actualSha256 !== expectedSha256) {
    try {
      fs.rmSync(filePath, { force: true })
    } catch {
      // 忽略清理失败
    }
    throw exportError(
      'MEMORY_CHECKSUM_MISMATCH',
      `记忆文件 ${name} 写入后重算 SHA-256 与服务端 content_sha256 不一致，已中止导出`,
    )
  }
  return { name, file: name, content_sha256: actualSha256 }
}

function handleExportFailure(outputDir, entries, requestCursor, error) {
  const code = error && typeof error === 'object' && typeof error.code === 'string' && error.code
    ? error.code
    : 'EXPORT_FAILED'
  let manifestError = null
  try {
    writeManifest(outputDir, {
      complete: false,
      cursor: requestCursor,
      items: entries,
      error: { code, message: safeError(error) },
    })
  } catch (writeError) {
    manifestError = writeError
  }
  const detail = describeError(error)
  const cursorLabel = requestCursor === null ? 'null' : requestCursor
  const lines = []
  if (code === 'MEMORY_ITEM_TOO_LARGE' || code === 'RESPONSE_TOO_LARGE') {
    lines.push(`基金知识库导出失败：${detail}。${P1B_M13_WARNING}。`)
    lines.push(`已落盘记忆文件已保留，manifest.json 已标记 complete:false（触发该页请求携带游标：${cursorLabel}）；请在服务端处置该条超限记忆后，使用新的空输出目录重跑。`)
  } else {
    lines.push(`基金知识库导出失败：${detail}。`)
    lines.push(`已落盘记忆文件已保留，manifest.json 已标记 complete:false（触发该页请求携带游标：${cursorLabel}）。`)
  }
  if (manifestError !== null) lines.push(`警告：写入 manifest.json 失败：${safeError(manifestError)}`)
  process.stderr.write(`${lines.join('\n')}\n`)
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  const profileReal = requireExistingDirectory(options.profileDir, '配置目录')
  const regulationsReal = requireExistingDirectory(options.regulationsDir, '法规目录')
  const config = loadAdminConfig(options.adminConfig)
  validateOutputDirectory(options.outputDir, regulationsReal)

  fs.mkdirSync(options.outputDir, { recursive: true })
  let regulationsCopied = 0
  try {
    regulationsCopied = copyRegulations(regulationsReal, options.outputDir)
  } catch (error) {
    if (error && typeof error.code === 'string' && error.code.startsWith('REGULATIONS_')) throw error
    throw exportError('REGULATIONS_COPY_FAILED', `复制法规目录失败：${safeError(error)}`)
  }

  const entries = []
  const seenCursors = new Set()
  let cursor = null
  let requestCursor = null
  try {
    for (;;) {
      requestCursor = cursor
      const search = new URLSearchParams({ limit: String(PAGE_LIMIT) })
      if (cursor !== null) search.set('cursor', cursor)
      const page = await getJson(`${EXPORT_ROUTE}?${search.toString()}`, { config })
      if (!page || typeof page !== 'object' || Array.isArray(page)) {
        throw exportError('INVALID_EXPORT_PAGE', '记忆导出响应不是有效对象')
      }
      if (!Array.isArray(page.items)) {
        throw exportError('INVALID_EXPORT_PAGE', '记忆导出响应缺少 items 列表')
      }
      // getJson 已按 §1.2 解开 {ok:true,result} 包络一次，故直接读 page.next_cursor。
      const nextCursor = page.next_cursor
      if (nextCursor !== null && (typeof nextCursor !== 'string' || nextCursor.length === 0)) {
        throw exportError('INVALID_EXPORT_PAGE', '记忆导出响应缺少有效的 next_cursor（已解包页面）')
      }
      for (const item of page.items) {
        entries.push(writeMemoryItem(options.outputDir, item))
      }
      if (nextCursor === null) break
      if (seenCursors.has(nextCursor)) {
        throw exportError('INVALID_EXPORT_PAGE', '记忆导出游标重复，已中止以避免死循环')
      }
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
  } catch (error) {
    handleExportFailure(options.outputDir, entries, requestCursor, error)
    process.exitCode = 1
    return
  }

  writeManifest(options.outputDir, { complete: true, cursor: null, items: entries })
  const lines = [
    '基金知识库语料导出完成',
    `配置目录：${profileReal}`,
    `输出目录：${options.outputDir}`,
    `记忆文件：${entries.length} 条（manifest.json；complete:true）`,
    `法规文件：${regulationsCopied} 个（仅 .md/.txt/.pdf/.docx，只读复制到 ${REGULATIONS_SUBDIR}/）`,
    '提示：把输出目录挂载为 HuaAnWork 知识库是操作者动作（使用既有知识库功能导入）；导出器不会自动挂载或改写知识库状态。',
  ]
  process.stdout.write(`${lines.join('\n')}\n`)
}

main().catch(error => {
  process.stderr.write(`基金知识库导出失败：${describeError(error)}\n`)
  process.exitCode = 1
})
