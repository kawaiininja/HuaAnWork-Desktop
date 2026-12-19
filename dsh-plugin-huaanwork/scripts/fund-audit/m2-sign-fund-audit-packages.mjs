#!/usr/bin/env node
// 四包隔离 M2 签名上架。全程一次性 keyring + 临时目录，不触生产凭据与生产 profile。
// 结论口径：隔离 PASS ≠ 生产上架验收（Owner 裁定 R1，2026-12-19）。
//
// 对四个基金审核智能体包（fund-recon / fund-compliance / fund-typo / fund-reviewer，
// 全部 tools.mode: "mcp"）逐个执行：逐字复制播种 → publish 提交 → 真实离线 admin CLI
// review + approve 签名 → consumer profile 验签安装并启用 → digestSha256 与 keyId 双断言。
//
// 与 huaanwork-agent-package-m2-acceptance.mjs 的差异：四个真实 slug（非合成 fixture）、
// 从 agent-packages/ 源树逐字播种（不改 draftId/createdAt/updatedAt，publish 读磁盘字节）、
// 额外断言 installedDigestSha256 === receipt.digestSha256（既有探针只比 keyId/version）。
//
// 隔离边界：
// - 一次性 Ed25519 keypair，私钥只落 <root>/signing-key.pem（0600），绝不提交；
// - entries/data/creator/consumer 全部在 mktemp 根下；三 token 每次运行随机生成、
//   两两不同且 >= 32 字符；不读写任何生产 profile / keyring / 凭据；
// - 私钥与三 token 一经生成就进入 activeSecrets，日志、CLI 失败引用与最终报告
//   全部经 redactSecrets/redactReport 脱敏，并断言 containsPrivateKey 为假。
//
// --state-dir <path>：给定该参数时不删除临时根，把 catalog entriesDir/dataDir、
// keyring 路径与 consumer profile 路径写进报告，供 Task 4 真机环境消费
// （控制器裁定 2026-12-19：否则签名产物被删，T4/T6 拿不到已签名包）。
// 三个 token **未持久化**：T4 若对着保留的 dataDir/keyringPath 重开 catalog，
// 必须自铸新的 read/publish/admin token，旧 token 不可复用（见报告 stateDir.handoff）。
//
// 退出码：0 PASS，1 FAIL（断言失败或报告写盘失败），3 BLOCKED（catalog 未能启动），2 用法错误。
//
// 用法（静态导入链含 TypeScript parameter properties，须 transform-types；
// --disable-warning=ExperimentalWarning 去掉 ExperimentalWarning 与 --trace-warnings
// 提示，使耐久回执 pristine）：
//   node --experimental-transform-types --disable-warning=ExperimentalWarning \
//     dsh-plugin-huaanwork/scripts/fund-audit/m2-sign-fund-audit-packages.mjs \
//     --out /tmp/fund-m2-report.json [--state-dir /tmp/fund-m2-state]
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { homedir, platform as osPlatform, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  createAgentPackageDigest,
  readUnsignedPackageFiles,
  verifyAgentPackageDirectory,
} from '@huaanwork/agent-package-format/digest'
import { fingerprintPublicKeyHex, generateKeyPair } from '@huaanwork/catalog-signing'

import { digestSha256 } from '../../../agent-catalog-admin/src/review.ts'
import { loadAgentCatalogConfig } from '../../../agent-catalog-server/src/config.ts'
import { loadEntries } from '../../../agent-catalog-server/src/legacy.ts'
import {
  createAgentCatalogRuntime,
  createAgentCatalogServer,
} from '../../../agent-catalog-server/src/server.ts'
import {
  configureAgentCatalog,
  resetAgentCatalogForTests,
} from '../../src/huaanwork-host/agent-package/catalog-client.ts'
import { installCatalogAgentPackage } from '../../src/huaanwork-host/agent-package/catalog-install.ts'
import { publishLocalAgentPackage } from '../../src/huaanwork-host/agent-package/catalog-publish.ts'
import {
  agentPackageDir,
  readAgentPackageState,
  setAgentPackageEnabled,
  writeAgentPackageState,
} from '../../src/huaanwork-host/agent-package/store.ts'
import { containsPrivateKey, redactReport, redactSecrets } from '../huaanwork-acceptance-redaction.mjs'
import {
  createProbeLog,
  createSecretRegistry,
  errorText,
  gitSha,
  installKeyring,
} from '../huaanwork-acceptance-probe-kit.mjs'

const LOG = '[fund-m2]'
const SLUGS = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer']
const PACKAGES_ROOT = fileURLToPath(new URL('../../agent-packages', import.meta.url))
const CLI_PATH = fileURLToPath(new URL('../../../agent-catalog-admin/src/cli.ts', import.meta.url))
const REPO_ROOT = resolve(fileURLToPath(new URL('../../../', import.meta.url)))
const CLI_TIMEOUT_MS = 90_000

/**
 * 本进程内全部活秘密：三 token 与一次性私钥，一经生成就登记。日志、CLI 失败
 * 引用与最终报告都对这份清单脱敏，任何漏传显式清单的路径也逃不出去。
 *
 * 清单、登记器与 log 本体来自共享 probe kit（与 M2 参照探针同一份实现），
 * 状态仍是本探针私有的。
 */
const { activeSecrets, registerSecrets } = createSecretRegistry()
const log = createProbeLog(LOG, activeSecrets)

function usage(message) {
  log(message)
  log('usage: node --experimental-transform-types --disable-warning=ExperimentalWarning scripts/fund-audit/m2-sign-fund-audit-packages.mjs --out <file> [--state-dir <dir>]')
  process.exit(2)
}

function parseArgs(argv) {
  const args = { out: undefined, stateDir: undefined }
  const rest = argv.slice(2)
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]
    if (token === '--out') {
      const value = rest[index + 1]
      if (value === undefined) usage('--out requires a value')
      args.out = value
      index += 1
    } else if (token === '--state-dir') {
      const value = rest[index + 1]
      if (value === undefined) usage('--state-dir requires a value')
      args.stateDir = value
      index += 1
    } else {
      usage(`unknown argument: ${token}`)
    }
  }
  if (args.out === undefined) usage('missing --out')
  return args
}

/** 三个一次性 token：各 64 字符、两两不同（>= 32 字符是服务端硬门槛）。 */
function makeTokens() {
  const token = () => randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '')
  const tokens = { read: token(), publish: token(), admin: token() }
  const values = [tokens.read, tokens.publish, tokens.admin]
  if (new Set(values).size !== 3 || values.some((value) => value.length < 32)) {
    throw new Error('generated tokens are not pairwise distinct or too short')
  }
  return tokens
}

// ---------------------------------------------------------------------------
// 隔离目录与 catalog
// ---------------------------------------------------------------------------

/**
 * 默认 mktemp 根；给定 --state-dir 时以该路径为根（必须不存在或为空目录，
 * 且不得落在仓库工作树或生产 ~/.huaanwork 内），运行后不删除，供 Task 4 消费。
 */
function makeDirs(stateDir) {
  let root
  if (stateDir === undefined) {
    root = mkdtempSync(join(tmpdir(), 'fund-m2-'))
  } else {
    root = resolve(stateDir)
    const productionProfileRoot = join(homedir(), '.huaanwork')
    if (root === REPO_ROOT || root.startsWith(`${REPO_ROOT}/`) || root.startsWith(`${productionProfileRoot}/`) || root === productionProfileRoot) {
      usage(`--state-dir must not point inside the repo tree or ${productionProfileRoot}`)
    }
    if (existsSync(root) && readdirSync(root).length > 0) {
      usage(`--state-dir must not exist or must be empty: ${root}`)
    }
    mkdirSync(root, { recursive: true })
  }
  const dirs = {
    root,
    entries: join(root, 'entries'),
    data: join(root, 'data'),
    creatorProfile: join(root, 'creator'),
    consumerProfile: join(root, 'consumer'),
    reviewRoot: join(root, 'review'),
    keyring: join(root, 'keyring.json'),
    privateKey: join(root, 'signing-key.pem'),
  }
  for (const value of [dirs.entries, dirs.data, dirs.creatorProfile, dirs.consumerProfile]) {
    mkdirSync(value, { recursive: true })
  }
  return dirs
}

/**
 * 与参照探针 huaanwork-agent-package-m2-acceptance.mjs 同做法：config 先按
 * PORT:'18080' 解析，再覆盖 `port: 0` 并 `listen(0, …)` 取 OS 分配的临时端口。
 * 不做 TCP 预探测——probe→listen 之间有 TOCTOU 竞态，且会把端口冲突变成 BLOCKED。
 */
async function bootCatalog(dirs, tokens, keyringEntry) {
  const config = {
    ...loadAgentCatalogConfig({
      HOST: '127.0.0.1',
      PORT: '18080',
      AGENT_CATALOG_ENTRIES_DIR: dirs.entries,
      AGENT_CATALOG_DATA_DIR: dirs.data,
      AGENT_CATALOG_TOKEN: tokens.read,
      AGENT_CATALOG_PUBLISH_TOKEN: tokens.publish,
      AGENT_CATALOG_ADMIN_TOKEN: tokens.admin,
      AGENT_CATALOG_KEYRING_PATH: dirs.keyring,
    }),
    port: 0,
  }
  if (config.keyring.length !== 1 || config.keyring[0].keyId !== keyringEntry.keyId) {
    throw new Error('the server parsed an unexpected keyring')
  }
  const runtime = await createAgentCatalogRuntime(config)
  const server = createAgentCatalogServer(config, runtime)
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject)
      resolvePromise()
    })
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('catalog server has no port')
  return {
    server,
    config,
    port: address.port,
    baseUrl: `http://127.0.0.1:${String(address.port)}`,
    close: async () => {
      server.closeAllConnections()
      await new Promise((resolvePromise) => server.close(() => resolvePromise()))
    },
  }
}

// ---------------------------------------------------------------------------
// slug 冲突预检（先于任何写入）
// ---------------------------------------------------------------------------

/**
 * 用服务端同款 legacy 读取器按 name 匹配：存在 kind:"tool" 条目即记录并停止
 * 该包发布，不得绕过。
 *
 * 作用域自描述（F1）：读的是**本次运行新建的隔离 entries 目录**，按构造为空，
 * 所以本预检对生产上架没有证明力。生产 entriesDir 的同名 legacy kind:"tool"
 * 退役核对是操作者动作，本脚本不读生产目录（R1 隔离前提）。
 */
function precheckSlugConflicts(entriesDir) {
  const entries = loadEntries(entriesDir)
  const conflicts = []
  for (const slug of SLUGS) {
    const matches = entries.filter((entry) => entry.name === slug)
    const toolEntries = matches.filter((entry) => entry.kind === 'tool')
    if (toolEntries.length > 0) {
      conflicts.push({ slug, kind: 'tool', count: toolEntries.length })
    }
  }
  return conflicts
}

// ---------------------------------------------------------------------------
// 播种与 keyring
// ---------------------------------------------------------------------------

/**
 * 逐字复制源树到 creator profile：禁止重写 draftId/createdAt/updatedAt——
 * publish 读磁盘字节，重写会改 manifest hash、破坏 digest 比对。
 * 随后只写 state（不碰包内文件）。
 */
function seedLocalPackage(creatorProfile, slug) {
  const sourceDir = join(PACKAGES_ROOT, slug)
  const packageDir = agentPackageDir(creatorProfile, slug)
  cpSync(sourceDir, packageDir, { recursive: true })
  const manifest = JSON.parse(readFileSync(join(packageDir, 'agent.json'), 'utf8'))
  if (manifest.slug !== slug) throw new Error(`${slug} source manifest slug mismatch`)
  if (manifest.tools?.mode !== 'mcp') throw new Error(`${slug} expected tools.mode mcp, got ${String(manifest.tools?.mode)}`)
  const state = readAgentPackageState(creatorProfile)
  state[`local:${slug}`] = {
    source: 'local',
    enabled: true,
    installedVersion: manifest.version,
    publishStatus: 'none',
  }
  writeAgentPackageState(creatorProfile, state)
  return manifest
}

// ---------------------------------------------------------------------------
// 真实离线 admin CLI（真实子进程，每包独立）
// ---------------------------------------------------------------------------

/**
 * admin CLI 环境：真实契约是 AGENT_CATALOG_URL + 三 token（cli.ts:16-19、
 * makeClient）。ENTRIES_DIR/DATA_DIR 是 **server-only 变量，admin CLI 不读**，
 * 原 brief 点名了它们，故一并带上（超集注入，无害）。
 * 继承环境里的 AGENT_CATALOG_* 一律剥掉，防止外部生产目录变量渗入子进程。
 */
function adminEnv(catalog, dirs, tokens) {
  return {
    AGENT_CATALOG_URL: catalog.baseUrl,
    AGENT_CATALOG_TOKEN: tokens.read,
    AGENT_CATALOG_PUBLISH_TOKEN: tokens.publish,
    AGENT_CATALOG_ADMIN_TOKEN: tokens.admin,
    AGENT_CATALOG_ENTRIES_DIR: dirs.entries,
    AGENT_CATALOG_DATA_DIR: dirs.data,
  }
}

function runCli(args, env) {
  const childEnv = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('AGENT_CATALOG_')) continue
    childEnv[key] = value
  }
  Object.assign(childEnv, env)
  return new Promise((resolvePromise, reject) => {
    execFile(
      process.execPath,
      ['--experimental-strip-types', CLI_PATH, ...args],
      { env: childEnv, timeout: CLI_TIMEOUT_MS, encoding: 'utf8' },
      (err, stdout, stderr) => {
        const combined = `${stdout ?? ''}\n${stderr ?? ''}`
        // 输出是不可信自由文本：先扫描再引用。已含秘密时只说事实、不引用字节。
        const leaked = activeSecrets.some(
          (secret) => secret.length >= 16 && combined.includes(secret),
        )
        if (err) {
          if (leaked || containsPrivateKey(combined)) {
            reject(new Error(`cli ${args[0]} 失败且输出含秘密（已脱敏，不引用）`))
            return
          }
          reject(new Error(`cli ${args[0]} 失败: ${redactSecrets(stderr || err.message, activeSecrets)}`))
          return
        }
        if (leaked || containsPrivateKey(combined)) {
          reject(new Error(`cli ${args[0]} 打印了秘密或私钥`))
          return
        }
        resolvePromise(stdout)
      },
    )
  })
}

// ---------------------------------------------------------------------------
// 单包流程：提交 → review/approve → 安装启用 → 验签与 digest 断言
// ---------------------------------------------------------------------------

async function signOnePackage({ slug, dirs, catalog, tokens, keyId, keyringEntry }) {
  const manifest = seedLocalPackage(dirs.creatorProfile, slug)
  const version = manifest.version

  configureAgentCatalog({
    profileDir: dirs.creatorProfile,
    readSettings: () => ({
      agents_host: '127.0.0.1',
      agents_port: catalog.port,
      agents_catalog_token: tokens.read,
      agents_catalog_publish_token: tokens.publish,
    }),
    logger: (message) => log(`creator: ${message}`),
  })
  const { submissionId, warning } = await publishLocalAgentPackage(slug)
  const creatorEntry = readAgentPackageState(dirs.creatorProfile)[`local:${slug}`]
  if (creatorEntry?.publishStatus !== 'pending-review' || creatorEntry.submissionId !== submissionId) {
    throw new Error(`${slug} publish 未记录 pending-review/submissionId: ${JSON.stringify(creatorEntry)}`)
  }

  const reviewDir = join(dirs.reviewRoot, slug)
  const env = adminEnv(catalog, dirs, tokens)
  await runCli(['review', submissionId, '--out', reviewDir], env)
  await runCli(
    [
      'approve',
      submissionId,
      '--review',
      join(reviewDir, 'review.json'),
      '--private-key',
      dirs.privateKey,
      '--slot',
      '1',
      '--yes',
    ],
    env,
  )

  const published = await fetch(`${catalog.baseUrl}/v1/agent-packages/${slug}/${version}`, {
    headers: { authorization: `Bearer ${tokens.read}` },
    signal: AbortSignal.timeout(5_000),
  })
  const publishedBody = await published.json()
  if (published.status !== 200 || publishedBody?.status !== 'published') {
    throw new Error(`${slug}/${version} 未上架: status=${String(published.status)}`)
  }

  configureAgentCatalog({
    profileDir: dirs.consumerProfile,
    readSettings: () => ({
      agents_host: '127.0.0.1',
      agents_port: catalog.port,
      agents_catalog_token: tokens.read,
      agents_catalog_publish_token: '',
    }),
    logger: (message) => log(`consumer: ${message}`),
  })
  const installed = await installCatalogAgentPackage(slug, version)
  if (installed.manifest.version !== version) {
    throw new Error(`${slug} 安装返回版本 ${installed.manifest.version}`)
  }
  setAgentPackageEnabled(dirs.consumerProfile, slug, true)
  const consumerEntry = readAgentPackageState(dirs.consumerProfile)[`catalog:${slug}`]
  if (consumerEntry?.source !== 'catalog' || consumerEntry.enabled !== true || consumerEntry.installedVersion !== version) {
    throw new Error(`${slug} consumer 安装/启用状态不符: ${JSON.stringify(consumerEntry)}`)
  }

  // digest 断言（既有探针缺这条）：receipt 与安装目录各自独立复算。
  const receipt = JSON.parse(readFileSync(join(reviewDir, 'review.json'), 'utf8'))
  if (digestSha256(receipt.digest) !== receipt.digestSha256) {
    throw new Error(`${slug} 审查回执自身 digestSha256 不一致`)
  }
  const verified = verifyAgentPackageDirectory(agentPackageDir(dirs.consumerProfile, slug), [keyringEntry])
  const installedDigestSha256 = digestSha256(verified.digest)
  if (installedDigestSha256 !== receipt.digestSha256) throw new Error(`${slug} digest 不一致`)
  if (verified.signature.keyId !== keyId) throw new Error(`${slug} keyId 不匹配`)
  if (verified.manifest.slug !== slug || verified.manifest.version !== version) {
    throw new Error(`${slug} 验签 manifest 身份不符`)
  }

  // 源树 → 回执相等（F5）：cpSync 结构上逐字，但 digest 链只证副本→服务端→consumer。
  // 这里从 agent-packages/ 源树独立重算，任何重写 draftId/updatedAt 的改动都会在此失败。
  const sourceDir = join(PACKAGES_ROOT, slug)
  const sourceManifest = JSON.parse(readFileSync(join(sourceDir, 'agent.json'), 'utf8'))
  const sourceDigestSha256 = digestSha256(
    createAgentPackageDigest(sourceManifest, readUnsignedPackageFiles(sourceDir)),
  )
  if (sourceDigestSha256 !== receipt.digestSha256) {
    throw new Error(`${slug} 源树 digest 与回执不一致：播种非逐字`)
  }

  log(`${slug} 签名上架完成 submissionId=${submissionId} digestSha256=${receipt.digestSha256} sourceDigestSha256=${sourceDigestSha256}`)
  return {
    slug,
    version,
    submissionId,
    reviewDir,
    digestSha256: receipt.digestSha256,
    keyId: verified.signature.keyId,
    installedDigestSha256,
    digestMatch: true,
    sourceDigestSha256,
    sourceDigestMatch: true,
    publishedStatus: publishedBody.status,
    consumerEnabled: true,
    digestFiles: verified.digest.files.length,
    slot: verified.signature.slot,
    ...(warning === undefined ? {} : { warning }),
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  const args = parseArgs(process.argv)
  const dirs = makeDirs(args.stateDir)

  const report = {
    kind: 'fund-audit-m2-isolated-signing',
    scope: 'isolated-local-only',
    productionTouched: false,
    verdict: 'FAIL',
    exitCode: 1,
    generatedAt: new Date().toISOString(),
    commit: gitSha({ cwd: REPO_ROOT }),
    platform: osPlatform(),
    node: process.version,
    keyId: null,
    catalog: null,
    tempRoot: dirs.root,
    slugPrecheck: { scope: 'isolated-entries-only', conflicts: [], productionEntriesInspected: false },
    packages: [],
    ...(args.stateDir === undefined ? {} : { stateDir: { retained: true } }),
  }

  let catalog
  let exitCode = 1
  let runError = null
  try {
    // 结论口径进每一份耐久回执（F3）：隔离签名通过不等于生产上架验收通过。
    log('口径：隔离 PASS ≠ 生产上架验收（Owner 裁定 R1，2026-12-19）——本次只用一次性 keyring 与临时目录，生产 profile / keyring / 凭据未触碰，生产上架仍待真实凭据与生产流程。')
    // 预检先于任何写入：legacy kind:"tool" 冲突记录在案，冲突包停止发布。
    report.slugPrecheck.conflicts = precheckSlugConflicts(dirs.entries)
    log('slug 预检作用域：只读本次隔离 catalog 的 entries 目录（按构造为空），本预检不构成生产上架无冲突的保证；生产 entriesDir 的同名 kind:"tool" 退役核对仍是操作者动作（productionEntriesInspected=false）。')
    for (const conflict of report.slugPrecheck.conflicts) {
      log(`slug 冲突：${conflict.slug} 存在 legacy kind=tool 条目，停止该包发布`)
    }

    const pair = generateKeyPair()
    registerSecrets([pair.privateKeyPem])
    const keyId = fingerprintPublicKeyHex(pair.publicKeyHex)
    const keyringEntry = { keyId, publicKeyHex: pair.publicKeyHex, slot: 1 }
    report.keyId = keyId
    writeFileSync(dirs.privateKey, pair.privateKeyPem, { mode: 0o600 })
    writeFileSync(
      dirs.keyring,
      `${JSON.stringify({ schemaVersion: 1, keys: [keyringEntry] }, null, 2)}\n`,
      { mode: 0o600 },
    )

    const tokens = makeTokens()
    registerSecrets([tokens.read, tokens.publish, tokens.admin])

    log(`booting isolated catalog under ${dirs.root}`)
    catalog = await bootCatalog(dirs, tokens, keyringEntry)
    report.catalog = { baseUrl: catalog.baseUrl, port: catalog.port }
    log(`catalog listening on ${catalog.baseUrl}`)

    installKeyring(dirs.consumerProfile, pair.publicKeyHex, keyId)

    const blockedSlugs = new Set(report.slugPrecheck.conflicts.map((conflict) => conflict.slug))
    for (const slug of SLUGS) {
      if (blockedSlugs.has(slug)) continue
      report.packages.push(await signOnePackage({ slug, dirs, catalog, tokens, keyId, keyringEntry }))
    }
    if (report.packages.length !== SLUGS.length) {
      throw new Error(`只完成 ${String(report.packages.length)}/${String(SLUGS.length)} 个包（slug 冲突停发）`)
    }
  } catch (error) {
    runError = error
    log(`probe failed: ${errorText(error)}`)
  } finally {
    resetAgentCatalogForTests()
    if (catalog !== undefined) {
      try {
        await catalog.close()
      } catch (error) {
        log(`server close failed: ${errorText(error)}`)
      }
    }
  }

  if (runError !== null) {
    report.error = redactSecrets(errorText(runError), activeSecrets)
    if (catalog === undefined) {
      report.verdict = 'BLOCKED'
      report.exitCode = 3
      exitCode = 3
    } else {
      report.verdict = 'FAIL'
      report.exitCode = 1
      exitCode = 1
    }
  } else {
    report.verdict = 'PASS'
    report.exitCode = 0
    exitCode = 0
  }

  if (args.stateDir !== undefined) {
    // 不删根：Task 4 消费 entriesDir/dataDir、keyring 与 consumer profile。
    report.stateDir = {
      retained: true,
      root: dirs.root,
      entriesDir: dirs.entries,
      dataDir: dirs.data,
      keyringPath: dirs.keyring,
      creatorProfile: dirs.creatorProfile,
      consumerProfile: dirs.consumerProfile,
      consumerKeyringPath: join(dirs.consumerProfile, 'agent-catalog-keyring.json'),
      tokensPersisted: false,
      handoff: '三个 token（read/publish/admin）只活在本次进程内存里，未持久化到任何保留产物。Task 4 若对着保留的 dataDir/keyringPath 重开 catalog，必须自铸新 token（>= 32 字符、两两不同），旧 token 不可复用；已签名安装的 consumer profile 可直接读，无需 token。',
    }
    log(`handoff：保留根 ${dirs.root}；三 token 未持久化（tokensPersisted=false），T4 重开 catalog 必须自铸新 token，旧 token 不可复用。`)
  } else {
    try {
      rmSync(dirs.root, { recursive: true, force: true })
    } catch (error) {
      log(`temp cleanup failed: ${errorText(error)}`)
    }
  }

  // 最终安全网：报告经 redactReport 全量脱敏，再断言无私钥、无 token 残留。
  const safeReport = redactReport(report, activeSecrets)
  const serialized = JSON.stringify(safeReport)
  if (containsPrivateKey(serialized)) {
    log('report still contains a private key header; refusing to write it')
    process.exit(1)
  }
  for (const secret of activeSecrets) {
    if (secret.length >= 16 && serialized.includes(secret)) {
      log('report still contains a registered secret; refusing to write it')
      process.exit(1)
    }
  }
  // 报告写盘也在 try 内（F6）：ENOENT/EACCES 不得变成裸 unhandled-rejection 栈，
  // 退出码必须留在文档化的 0/1/2/3 契约里（写盘失败 = FAIL 1，无耐久报告）。
  try {
    writeFileSync(args.out, `${JSON.stringify(safeReport, null, 2)}\n`)
  } catch (error) {
    log(`report write failed: ${redactSecrets(errorText(error), activeSecrets)}`)
    log(`verdict=FAIL exit=1 packages=${String(safeReport.packages.length)} report=${args.out}（未写盘；本次链路 verdict=${safeReport.verdict}，但拿不到耐久报告即 FAIL）`)
    process.exit(1)
  }
  log(`verdict=${safeReport.verdict} exit=${String(exitCode)} packages=${String(safeReport.packages.length)} report=${args.out}`)
  process.stdout.write(`${serialized}\n`, () => {
    process.exit(exitCode)
  })
}

await main()
