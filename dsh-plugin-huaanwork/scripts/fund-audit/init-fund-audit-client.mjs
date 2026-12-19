#!/usr/bin/env node
// Fund audit client installer (run outside the agent sandbox):
//   node init-fund-audit-client.mjs --profile-dir <existing-dir> \
//     --role auditor|fund_accountant|reviewer|rule_admin|admin \
//     --api-base-url https://192.168.1.20:8443 --web-base-url https://192.168.1.20:5173
// Optional flags: --allow-self-signed-tls, --allow-lan-hostname, --force,
// --script-runtime node|shell|pwsh.
// Keys are read from FUND_AUDIT_API_KEY / FUND_AUDIT_REVIEWER_API_KEY and
// removed from the process environment immediately after capture.
// The installer never writes {profileDir}/automations.json: host automation
// registration is an operator GUI action, so it only writes the operator
// reference file fund-audit-automations.reference.json.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assertAllowedTargetUrl } from './fund-audit-script-common.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_ROOT = path.resolve(SCRIPT_DIR, '..', '..')
const TEMPLATE_PATH = path.resolve(SCRIPT_DIR, '..', '..', 'templates', 'fund-audit', 'automations.json')
const TEAM_TEMPLATE_ID = '00000000-0000-4000-8000-000000000210'
const TEAM_TEMPLATE_PATH = path.resolve(PLUGIN_ROOT, 'templates', 'fund-audit', 'fund-report-audit.team.json')
const SKILLS_ROOT = path.resolve(PLUGIN_ROOT, 'skills')
const SKILL_NAMES = ['fund-compliance-spec', 'fund-disclosure-precheck', 'fund-recon-triage-playbook']
const SCRIPT_FILES = [
  'fund-audit-script-common.mjs',
  'fund-audit-daily-brief.mjs',
  'fund-audit-daily-brief.sh',
  'fund-audit-daily-brief.ps1',
  'fund-audit-health-check.mjs',
  'fund-audit-health-check.sh',
  'fund-audit-health-check.ps1',
]
const CLIENT_FILE = 'fund-audit-client.json'
const REVIEWER_FILE = 'fund-audit-reviewer.json'
const REFERENCE_FILE = 'fund-audit-automations.reference.json'
const BACKTICK = '\u0060'

const ROLE_INFO = Object.freeze({
  auditor: Object.freeze({
    level: 1,
    can: '上传/审核、读报告与证据、metrics:read（health/daily-brief）',
    cannot: '不能回写（issues:write_external 需 ≥2）、不能导出 KB',
  }),
  fund_accountant: Object.freeze({
    level: 1,
    can: '上传/审核、读报告与证据、metrics:read（health/daily-brief）',
    cannot: '不能回写（issues:write_external 需 ≥2）、不能导出 KB',
  }),
  reviewer: Object.freeze({
    level: 2,
    can: '上传/审核、读报告与证据、metrics:read（health/daily-brief）、write_external_issues 回写',
    cannot: '不能导出 KB（memory:read 需 ≥3）',
  }),
  rule_admin: Object.freeze({
    level: 3,
    can: '上传/审核、读报告与证据、metrics:read（health/daily-brief）、write_external_issues 回写、memory:read KB 导出、force_rerun=true',
    cannot: '—',
  }),
  admin: Object.freeze({
    level: 4,
    can: '全部（含 metrics:read health/daily-brief、write_external_issues 回写、memory:read KB 导出、force_rerun=true）',
    cannot: '—',
  }),
})

const VALUE_FLAGS = new Map([
  ['--profile-dir', 'profileDir'],
  ['--role', 'role'],
  ['--api-base-url', 'apiBaseUrl'],
  ['--web-base-url', 'webBaseUrl'],
  ['--script-runtime', 'scriptRuntime'],
])
const BOOL_FLAGS = new Map([
  ['--allow-self-signed-tls', 'allowSelfSignedTls'],
  ['--allow-lan-hostname', 'allowLanHostname'],
  ['--force', 'force'],
])

const knownSecrets = new Set()

function sanitizeText(text) {
  let out = typeof text === 'string' ? text : ''
  for (const secret of [...knownSecrets].sort((a, b) => b.length - a.length)) {
    if (secret) out = out.split(secret).join('***')
  }
  return out
    .replace(/haw_ak_[A-Za-z0-9_-]+/g, '***')
    .replace(/authorization\s*[:=]\s*["']?(?:bearer\s+)?[^\s"',;}]+["']?/gi, 'Authorization: ***')
    .replace(/bearer\s+[^\s"',;}]+/gi, 'Bearer ***')
}

function cliError(message) {
  return new Error(message)
}

function parseArgs(argv) {
  const options = {
    profileDir: null,
    role: null,
    apiBaseUrl: null,
    webBaseUrl: null,
    scriptRuntime: 'node',
    allowSelfSignedTls: false,
    allowLanHostname: false,
    force: false,
  }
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
    if (VALUE_FLAGS.has(arg)) {
      const key = VALUE_FLAGS.get(arg)
      let value = inlineValue
      if (value === null) {
        if (index + 1 >= argv.length) throw cliError(`参数 ${arg} 缺少取值`)
        value = argv[index + 1]
        index += 1
      }
      options[key] = value
    } else if (BOOL_FLAGS.has(arg)) {
      if (inlineValue !== null) throw cliError(`参数 ${arg} 不接受取值`)
      options[BOOL_FLAGS.get(arg)] = true
    } else {
      throw cliError(`未知参数：${arg}`)
    }
  }
  return options
}

function defaultProfileDir() {
  if (process.platform === 'win32') {
    const home = process.env.USERPROFILE || os.homedir()
    return path.join(home, '.huaanwork', 'profiles', 'desktop')
  }
  return path.join(os.homedir(), '.huaanwork', 'profiles', 'desktop')
}

function validateApiBaseUrl(value, allowLanHostname = false) {
  if (typeof value !== 'string' || !value.trim()) throw cliError('缺少 --api-base-url 参数')
  const text = value.trim()
  let url
  try {
    url = new URL(text)
  } catch {
    throw cliError('apiBaseUrl 不是有效的 URL')
  }
  if (url.protocol !== 'https:') throw cliError('apiBaseUrl 必须使用 HTTPS 协议')
  if (url.username || url.password) throw cliError('apiBaseUrl 不得包含凭据')
  if (url.pathname !== '/' || url.search || url.hash || /[?#]/.test(text)) throw cliError('apiBaseUrl 必须为纯 origin')
  try {
    assertAllowedTargetUrl(url, allowLanHostname)
  } catch (error) {
    if (error && error.code === 'UNTRUSTED_TARGET') {
      const hint = allowLanHostname
        ? '字面公网 IP 一律拒绝，即使已开启 --allow-lan-hostname'
        : '默认仅放行字面内网 IP 与 .local 域名；如确需使用企业内网域名，请显式传入 --allow-lan-hostname'
      throw cliError(`目标域名未解析到受信内网地址（${hint}）`)
    }
    throw error
  }
  return url.origin
}

function validateWebBaseUrl(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string' || !value.trim()) return null
  const text = value.trim()
  let url
  try {
    url = new URL(text)
  } catch {
    throw cliError('webBaseUrl 不是有效的 URL')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw cliError('webBaseUrl 必须使用 HTTP 或 HTTPS 协议')
  if (url.username || url.password) throw cliError('webBaseUrl 不得包含凭据')
  return text
}

function isSameShapeConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  if (typeof raw.apiBaseUrl !== 'string' || !raw.apiBaseUrl.trim()) return false
  try {
    const text = raw.apiBaseUrl.trim()
    const url = new URL(text)
    if (url.protocol !== 'https:' || url.username || url.password) return false
    if (url.pathname !== '/' || url.search || url.hash || /[?#]/.test(text)) return false
  } catch {
    return false
  }
  if (typeof raw.apiKey !== 'string' || !raw.apiKey.trim() || /\s/.test(raw.apiKey.trim())) return false
  if (raw.webBaseUrl !== undefined && raw.webBaseUrl !== null && typeof raw.webBaseUrl !== 'string') return false
  if (raw.timeoutMs !== undefined) {
    if (typeof raw.timeoutMs !== 'number' || !Number.isInteger(raw.timeoutMs) || raw.timeoutMs < 1000 || raw.timeoutMs > 45000) return false
  }
  if (raw.allowSelfSignedTls !== undefined && typeof raw.allowSelfSignedTls !== 'boolean') return false
  if (raw.allowLanHostname !== undefined && typeof raw.allowLanHostname !== 'boolean') return false
  if (raw.role !== undefined && typeof raw.role !== 'string') return false
  return true
}

function buildConfig(role, apiKey, apiBaseUrl, webBaseUrl, allowSelfSignedTls, allowLanHostname) {
  return {
    apiBaseUrl,
    webBaseUrl,
    apiKey,
    timeoutMs: 30000,
    allowSelfSignedTls,
    allowLanHostname,
    role,
  }
}

function writeExclusiveConfig(filePath, config) {
  const payload = `${JSON.stringify(config, null, 2)}\n`
  let fd
  try {
    fd = fs.openSync(filePath, 'wx', 0o600)
    fs.writeFileSync(fd, payload, 'utf8')
    try {
      fs.fsyncSync(fd)
    } catch {
      // 某些文件系统不支持 fsync
    }
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
  try {
    fs.chmodSync(filePath, 0o600)
  } catch {
    // Windows 由 icacls ACL 保证访问控制
  }
}

function hasExistingPath(filePath) {
  try {
    fs.lstatSync(filePath)
    return true
  } catch (error) {
    if (error && error.code === 'ENOENT') return false
    throw cliError(`无法检查已有文件 ${path.basename(filePath)}，请检查目录权限`)
  }
}

function writeConfigFile(filePath, config, force) {
  if (force && fs.existsSync(filePath)) {
    const tmpPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.tmp-${process.pid}-${Date.now()}`)
    try {
      writeExclusiveConfig(tmpPath, config)
      fs.renameSync(tmpPath, filePath)
      try {
        fs.chmodSync(filePath, 0o600)
      } catch {
        // 忽略
      }
    } catch (error) {
      try {
        fs.rmSync(tmpPath, { force: true })
      } catch {
        // 忽略清理失败
      }
      throw error
    }
    return
  }
  try {
    writeExclusiveConfig(filePath, config)
  } catch (error) {
    if (error && error.code === 'EEXIST') {
      throw cliError('已有配置文件存在；如需覆盖请加 --force，安装器会先校验已有文件为同形配置')
    }
    throw error
  }
}

function currentWindowsSid() {
  const result = spawnSync('whoami', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw cliError('无法获取当前 Windows 用户 SID，凭证 ACL 设置失败')
  const match = /"(S-\d-(?:[0-9]+-)+[0-9]+)"/.exec(String(result.stdout ?? ''))
  if (!match) throw cliError('无法解析当前 Windows 用户 SID，凭证 ACL 设置失败')
  return match[1]
}

function restrictWindowsAcl(filePath) {
  if (process.platform !== 'win32') return
  const sid = currentWindowsSid()
  const result = spawnSync('icacls', [filePath, '/inheritance:r', '/grant:r', `*${sid}:(R,W)`], { encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw cliError('设置凭证文件 Windows ACL 失败（icacls 退出非零）')
}

function quoteCommandPath(value) {
  if (process.platform === 'win32') {
    const escaped = value.replace(/[`"$]/g, char => BACKTICK + char)
    return `"${escaped}"`
  }
  const escaped = value.replace(/[\\"$`]/g, char => `\\${char}`)
  return `"${escaped}"`
}

function buildCommands(scriptsDir, runtime) {
  const quote = value => quoteCommandPath(value)
  if (runtime === 'shell') {
    return {
      daily: `bash ${quote(path.join(scriptsDir, 'fund-audit-daily-brief.sh'))}`,
      health: `bash ${quote(path.join(scriptsDir, 'fund-audit-health-check.sh'))}`,
    }
  }
  if (runtime === 'pwsh') {
    return {
      daily: `& ${quote(path.join(scriptsDir, 'fund-audit-daily-brief.ps1'))}`,
      health: `& ${quote(path.join(scriptsDir, 'fund-audit-health-check.ps1'))}`,
    }
  }
  return {
    daily: `node ${quote(path.join(scriptsDir, 'fund-audit-daily-brief.mjs'))}`,
    health: `node ${quote(path.join(scriptsDir, 'fund-audit-health-check.mjs'))}`,
  }
}

function renderReference(commands) {
  let templateText
  try {
    templateText = fs.readFileSync(TEMPLATE_PATH, 'utf8')
  } catch {
    throw cliError('安装器找不到自动化参考模板 templates/fund-audit/automations.json')
  }
  let template
  try {
    template = JSON.parse(templateText)
  } catch {
    throw cliError('自动化参考模板不是有效的 JSON')
  }
  if (!Array.isArray(template) || template.length !== 2) throw cliError('自动化参考模板必须包含两条任务')
  const replaced = { daily: false, health: false }
  const reference = template.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw cliError('自动化参考模板条目格式无效')
    const copy = { ...item }
    if (copy.command === '__DAILY_COMMAND__') {
      copy.command = commands.daily
      replaced.daily = true
    } else if (copy.command === '__HEALTH_COMMAND__') {
      copy.command = commands.health
      replaced.health = true
    } else {
      throw cliError('自动化参考模板缺少预期的命令占位符')
    }
    for (const forbidden of ['id', 'createdAt', 'nextRunAt']) {
      if (Object.hasOwn(copy, forbidden)) throw cliError(`自动化参考模板不得包含 ${forbidden} 字段`)
    }
    return copy
  })
  if (!replaced.daily || !replaced.health) throw cliError('自动化参考模板缺少预期的命令占位符')
  return reference
}

function loadSkillTemplates() {
  return SKILL_NAMES.map(name => {
    const sourcePath = path.join(SKILLS_ROOT, name, 'SKILL.md')
    let data
    try {
      data = fs.readFileSync(sourcePath)
    } catch {
      throw cliError(`安装器找不到技能模板：skills/${name}/SKILL.md`)
    }
    return { name, data }
  })
}

function loadTeamTemplate() {
  let text
  try {
    text = fs.readFileSync(TEAM_TEMPLATE_PATH, 'utf8')
  } catch {
    throw cliError('安装器找不到专家团模板 templates/fund-audit/fund-report-audit.team.json')
  }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw cliError('专家团模板不是有效的 JSON')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw cliError('专家团模板格式无效')
  }
  if (parsed.id !== TEAM_TEMPLATE_ID || parsed.slug !== 'fund-report-audit' || !Array.isArray(parsed.members)) {
    throw cliError('专家团模板格式无效或与安装文件名不一致')
  }
  if (parsed.enabled !== false) throw cliError('专家团模板必须默认不启用（enabled:false）')
  return { text, parsed }
}

function main() {
  const options = parseArgs(process.argv.slice(2))

  if (!options.role) throw cliError('缺少 --role 参数（可选：auditor、fund_accountant、reviewer、rule_admin、admin）')
  if (!Object.hasOwn(ROLE_INFO, options.role)) {
    throw cliError('--role 角色必须为 auditor、fund_accountant、reviewer、rule_admin、admin 之一')
  }
  if (!['node', 'shell', 'pwsh'].includes(options.scriptRuntime)) {
    throw cliError('--script-runtime 必须为 node、shell 或 pwsh 之一')
  }
  const apiBaseUrl = validateApiBaseUrl(options.apiBaseUrl, options.allowLanHostname)
  const webBaseUrl = validateWebBaseUrl(options.webBaseUrl)

  const profileDir = path.resolve(options.profileDir ?? defaultProfileDir())
  let profileReal
  try {
    profileReal = fs.realpathSync(profileDir)
    if (!fs.statSync(profileReal).isDirectory()) throw new Error('not a directory')
  } catch {
    throw cliError(`配置目录不存在或不是目录：${profileDir}（安装器不会创建该目录，请先创建后重试）`)
  }

  const rawClientKey = process.env.FUND_AUDIT_API_KEY
  const rawReviewerKey = process.env.FUND_AUDIT_REVIEWER_API_KEY
  delete process.env.FUND_AUDIT_API_KEY
  delete process.env.FUND_AUDIT_REVIEWER_API_KEY
  if (typeof rawClientKey === 'string') {
    knownSecrets.add(rawClientKey)
    knownSecrets.add(rawClientKey.trim())
  }
  if (typeof rawReviewerKey === 'string') {
    knownSecrets.add(rawReviewerKey)
    knownSecrets.add(rawReviewerKey.trim())
  }
  const roleInfo = ROLE_INFO[options.role]
  const canWriteBack = roleInfo.level >= 2
  const apiKey = typeof rawClientKey === 'string' ? rawClientKey.trim() : ''
  if (!apiKey) throw cliError('缺少环境变量 FUND_AUDIT_API_KEY，请先由操作者在服务端签发 Key 并通过环境变量传入')
  if (/\s/.test(apiKey)) throw cliError('FUND_AUDIT_API_KEY 不得包含空白字符')
  let reviewerKey = null
  if (canWriteBack && typeof rawReviewerKey === 'string' && rawReviewerKey.trim()) {
    reviewerKey = rawReviewerKey.trim()
    if (/\s/.test(reviewerKey)) throw cliError('FUND_AUDIT_REVIEWER_API_KEY 不得包含空白字符')
  }
  const warnings = []
  if (!apiKey.startsWith('haw_ak_')) {
    warnings.push('警告：FUND_AUDIT_API_KEY 不是以服务端约定的密钥前缀开头，请确认这是服务端签发的集成 API Key；若 Key 无效或 scope 与角色不符，服务端将按 401/403 拒绝（权限由服务端裁决）。')
  }
  if (reviewerKey && !reviewerKey.startsWith('haw_ak_')) {
    warnings.push('警告：FUND_AUDIT_REVIEWER_API_KEY 不是以服务端约定的密钥前缀开头，请确认这是服务端签发的集成 Reviewer Key。')
  }

  const scriptsDir = path.join(profileDir, 'scripts', 'fund-audit')
  const clientPath = path.join(profileDir, CLIENT_FILE)
  const reviewerPath = path.join(profileDir, REVIEWER_FILE)
  const referencePath = path.join(profileDir, REFERENCE_FILE)

  const configTargets = [{
    filePath: clientPath,
    display: CLIENT_FILE,
    config: buildConfig(options.role, apiKey, apiBaseUrl, webBaseUrl, options.allowSelfSignedTls, options.allowLanHostname),
  }]
  if (canWriteBack && reviewerKey) {
    configTargets.push({
      filePath: reviewerPath,
      display: REVIEWER_FILE,
      config: buildConfig(options.role, reviewerKey, apiBaseUrl, webBaseUrl, options.allowSelfSignedTls, options.allowLanHostname),
    })
  }

  if (!canWriteBack && hasExistingPath(reviewerPath)) {
    throw cliError(
      `检测到已有 ${REVIEWER_FILE}，低权限角色 ${options.role} 不得保留写回凭证（fund-reviewer 会优先读取该旧文件）；已拒绝写入任何文件。请先在服务端吊销旧写回 Key 并显式删除 ${REVIEWER_FILE} 后再重新运行初始化`,
    )
  }

  for (const target of configTargets) {
    if (!fs.existsSync(target.filePath)) continue
    if (!options.force) {
      throw cliError(`已有配置文件 ${target.display} 存在；如需覆盖请加 --force（安装器会先校验已有文件为同形基金审核凭证配置）`)
    }
    let raw
    try {
      raw = JSON.parse(fs.readFileSync(target.filePath, 'utf8'))
    } catch {
      throw cliError(`已有配置文件 ${target.display} 不是有效的 JSON，拒绝覆盖；请人工检查该文件`)
    }
    if (!isSameShapeConfig(raw)) {
      throw cliError(`已有文件 ${target.display} 不是同形的基金审核凭证配置，拒绝覆盖`)
    }
  }

  const commands = buildCommands(scriptsDir, options.scriptRuntime)
  const reference = renderReference(commands)
  const skills = loadSkillTemplates()
  const teamTemplate = loadTeamTemplate()

  fs.mkdirSync(scriptsDir, { recursive: true, mode: 0o700 })
  for (const name of SCRIPT_FILES) {
    const sourcePath = path.join(SCRIPT_DIR, name)
    let data
    try {
      data = fs.readFileSync(sourcePath)
    } catch {
      throw cliError(`安装器缺少脚本文件：${name}`)
    }
    const destPath = path.join(scriptsDir, name)
    fs.writeFileSync(destPath, data)
    try {
      fs.chmodSync(destPath, 0o644)
    } catch {
      // Windows 忽略
    }
  }
  const profileRootFile = path.join(scriptsDir, '.profile-root')
  fs.writeFileSync(profileRootFile, `${profileReal}\n`)
  try {
    fs.chmodSync(profileRootFile, 0o644)
  } catch {
    // 忽略
  }

  for (const target of configTargets) {
    writeConfigFile(target.filePath, target.config, options.force)
    restrictWindowsAcl(target.filePath)
  }

  fs.writeFileSync(referencePath, `${JSON.stringify(reference, null, 2)}\n`)
  try {
    fs.chmodSync(referencePath, 0o644)
  } catch {
    // 忽略
  }

  const skillsDir = path.join(profileDir, 'skills')
  for (const skill of skills) {
    const skillDir = path.join(skillsDir, skill.name)
    fs.mkdirSync(skillDir, { recursive: true })
    const destPath = path.join(skillDir, 'SKILL.md')
    fs.writeFileSync(destPath, skill.data)
    try {
      fs.chmodSync(destPath, 0o644)
    } catch {
      // Windows 忽略
    }
  }
  const expertTeamsDir = path.join(profileDir, 'expert-teams')
  fs.mkdirSync(expertTeamsDir, { recursive: true })
  const teamPath = path.join(expertTeamsDir, `${TEAM_TEMPLATE_ID}.json`)
  fs.writeFileSync(teamPath, teamTemplate.text)
  try {
    fs.chmodSync(teamPath, 0o644)
  } catch {
    // 忽略
  }

  const lines = []
  lines.push('基金审核客户端初始化完成')
  lines.push(`配置目录：${profileDir}`)
  lines.push(`脚本目录：${scriptsDir}`)
  lines.push(`凭证配置：${CLIENT_FILE}（权限 0600）`)
  if (configTargets.length > 1) {
    lines.push(`Reviewer 凭证配置：${REVIEWER_FILE}（权限 0600，与 client 配置分离）`)
  }
  lines.push(`角色：${options.role}（层级 ${roleInfo.level}）`)
  lines.push(`角色能力：可用：${roleInfo.can}；不可用：${roleInfo.cannot}`)
  lines.push('说明：--role 仅用于安装记录与签发 Key 时的 scope 预检提示，不是签发权限，也不会改变服务端 Key 的实际 scope。')
  if (canWriteBack && reviewerKey) {
    lines.push('提示：请在服务端签发 Reviewer Key 时将其有效期设为 30 天；安装器不能也不得伪造服务端 expires_at。')
  }
  if (canWriteBack && !reviewerKey) {
    lines.push('警告：未提供 FUND_AUDIT_REVIEWER_API_KEY，fund-reviewer 将回退使用 client Key；若 client Key 缺少 issues:write_external scope（需角色等级 ≥2），回写会被服务端 403 拒绝。')
    if (hasExistingPath(reviewerPath)) {
      lines.push('警告：已有 fund-audit-reviewer.json 仍然保留，fund-reviewer 会优先读取该旧文件；如需更新请传入 FUND_AUDIT_REVIEWER_API_KEY 并加 --force。')
    }
  }
  for (const warning of warnings) lines.push(warning)
  lines.push('警告：安装器无法读取或修改服务端 Key 的实际 scope；若实际 scope 与所选角色不符，服务端将按 403 拒绝相应权限（权限由服务端裁决）。')
  lines.push('')
  lines.push('自动化任务创建参数（请在 HuaAnWork 自动化界面新建这两条任务；本文件不会被宿主自动读取）：')
  lines.push('1) 披露期每日审核简报')
  lines.push('   kind=script')
  lines.push('   schedule=weekly days:[1,2,3,4,5] time:"08:30"')
  lines.push(`   command=${commands.daily}`)
  lines.push('2) 纯规则引擎健康巡检')
  lines.push('   kind=script')
  lines.push('   schedule=hourly minute:0')
  lines.push(`   command=${commands.health}`)
  lines.push('')
  lines.push(`操作者参考件：${referencePath}`)
  lines.push('参考件仅保留模板形状（不含 id/createdAt/nextRunAt），宿主不会读取；安装器未写入 automations.json。')
  lines.push('')
  lines.push(`技能目录：${skillsDir}`)
  for (const skill of skills) lines.push(`  - ${skill.name}：${path.join(skillsDir, skill.name, 'SKILL.md')}`)
  lines.push(`专家团模板：${teamPath}（id=${TEAM_TEMPLATE_ID}，默认不启用 enabled:false）`)
  lines.push('提示：请在四包 catalog 安装完成后再启用 @team:fund-report-audit，避免 agents-state 来源不一致。')
  lines.push('')
  lines.push('知识库语料导出与挂载（操作者动作）：')
  lines.push('1) 仅使用 admin 或 rule_admin 角色的独立 client 配置（memory:read Key，不得复用 fund-audit-reviewer.json）运行：')
  lines.push(`   node ${quoteCommandPath(path.join(SCRIPT_DIR, 'export-kb-corpus.mjs'))} --profile-dir ${quoteCommandPath(profileDir)} --admin-config <管理员配置路径> --regulations-dir <法规目录> --output-dir <新或空语料目录>`)
  lines.push('2) 导出器只写 confirmed 记忆与 .md/.txt/.pdf 法规（只读复制）到 --output-dir；绝不把 apiKey 写入语料。')
  lines.push('3) 把 --output-dir 语料目录挂载为 HuaAnWork 知识库是操作者动作：请使用既有知识库功能导入该目录；安装器与导出器不会自动挂载或改写知识库状态。')
  lines.push('4) 未挂载法规库时，fund-compliance 会退化为「未挂载法规库，仅按通用规范判断」提示，不得冒充已结合知识库审校；验收项「语料已挂载且 fund-compliance 能 kb_search 命中法规条文」在未挂载时标 PENDING。')
  process.stdout.write(`${lines.join('\n')}\n`)
}

try {
  main()
} catch (error) {
  const message = error && typeof error === 'object' && typeof error.message === 'string' ? error.message : String(error)
  process.stderr.write(`基金审核客户端初始化失败：${sanitizeText(message)}\n`)
  process.exitCode = 1
}
