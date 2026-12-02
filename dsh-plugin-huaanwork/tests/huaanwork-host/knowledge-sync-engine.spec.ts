import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  detectCloudPlaceholder,
  formatWin32AttributesPath,
  WIN32_FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS,
} from '../../src/huaanwork-host/knowledge/cloud-placeholder.ts'
import { createExtractionPool } from '../../src/huaanwork-host/knowledge/extraction-pool.ts'
import { computeExtractConfigHash } from '../../src/huaanwork-host/knowledge/extractors/extract-config.ts'
import { createKnowledgeStorageClient } from '../../src/huaanwork-host/knowledge/storage-client.ts'
import { createKnowledgeSyncEngine, type SyncWatcherHandle } from '../../src/huaanwork-host/knowledge/sync-engine.ts'
import { readKnowledgeEvents } from '../../src/huaanwork-host/knowledge/events.ts'
import { readKnowledgeBases, writeKnowledgeBases } from '../../src/huaanwork-host/knowledge/registry.ts'
import { neutralKnowledgeRootPath, neutralKnowledgeWikiRootPath } from '../../src/huaanwork-host/workspace-state.ts'
import { generateLegacyOfficeFixture } from '../fixtures/knowledge/legacy-office/generators.ts'

function createFakeWatcher(): SyncWatcherHandle & { emitChange: (name: string) => void; emitError: (err: Error) => void; closed: boolean } {
  const ee = new EventEmitter()
  const watcher = {
    closed: false,
    on: (ev: 'change' | 'error', fn: (...args: any[]) => void) => ee.on(ev, fn),
    close: () => { watcher.closed = true; ee.removeAllListeners() },
    emitChange: (name: string) => { if (!watcher.closed) ee.emit('change', 'rename', name) },
    emitError: (err: Error) => { if (!watcher.closed) ee.emit('error', err) },
  }
  return watcher
}

const syncTempDirs: string[] = []
function makeSyncTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  syncTempDirs.push(dir)
  return dir
}

interface LegacySeedRow {
  readonly relPath: string
  readonly sha256: string
  readonly size: number
  readonly mtimeMs: number
}

/**
 * 写入带确定性 mtime 的旧版 Office 种子文件，并按 `walkSourceDirectory` 的同一口径
 * （`lstat({ bigint: true })` 的整数毫秒）返回真实 `size` / `mtimeMs`，保证「未改动」
 * 与对账门闩严格一致。
 */
function writeLegacySeedFile(dir: string, relPath: string, bytes: Buffer, mtime: Date): LegacySeedRow {
  const filePath = join(dir, relPath)
  writeFileSync(filePath, bytes)
  utimesSync(filePath, mtime, mtime)
  const stat = statSync(filePath, { bigint: true })
  return {
    relPath,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    size: Number(stat.size),
    mtimeMs: Number(stat.mtimeMs),
  }
}

/** 播种 M1 时代的历史行：旧指纹 + `unsupported-format` + 正确 sha256 与真实元数据。 */
async function seedLegacyM1Row(
  storage: ReturnType<typeof createKnowledgeStorageClient>,
  kbId: string,
  row: LegacySeedRow,
  format: string,
): Promise<void> {
  await storage.upsertDocument(kbId, {
    relPath: row.relPath,
    normPath: row.relPath,
    sha256: row.sha256,
    size: row.size,
    mtimeMs: row.mtimeMs,
    format,
    extractMode: 'none',
    extractConfigHash: computeExtractConfigHash({ pipelineVersion: 'm1-v1' }),
    status: 'skipped',
    statusReason: 'unsupported-format',
    chunks: [],
  })
}

async function mergedChunkText(
  storage: ReturnType<typeof createKnowledgeStorageClient>,
  kbId: string,
  docId: string,
): Promise<string> {
  const chunks = await storage.getDocChunks(kbId, docId, 0, 200)
  return chunks.map(chunk => chunk.content).join('\n')
}

describe('knowledge Extraction Worker pool, cloud probe, and sync engine', () => {
  afterEach(() => {
    for (const dir of syncTempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })
  it('enforces spec defaults (1 worker, capped at 2, 60s timeout, 256 MB heap) and classifies cloud placeholders', () => {
    const defPool = createExtractionPool()
    expect(defPool.config).toEqual({ maxWorkers: 1, timeoutMs: 60_000, maxOldGenerationSizeMb: 256 })
    const clampedPool = createExtractionPool({ maxWorkers: 8 })
    expect(clampedPool.config).toEqual({ maxWorkers: 2, timeoutMs: 60_000, maxOldGenerationSizeMb: 256 })

    expect(detectCloudPlaceholder('C:\\a.txt', { platform: 'win32', readWin32Attributes: () => 0x20 })).toBe('local')
    expect(detectCloudPlaceholder('C:\\a.txt', { platform: 'win32', readWin32Attributes: () => WIN32_FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS })).toBe('dehydrated')
    expect(detectCloudPlaceholder('C:\\a.txt', { platform: 'win32', readWin32Attributes: () => 0xffffffff })).toBe('probe-unavailable')
    expect(detectCloudPlaceholder('/tmp/a.txt', { platform: 'darwin' })).toBe('probe-unavailable')
  })

  it('handles broken .asar files inside Extraction Worker and isolates single-file extraction timeout', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kb-ext-worker-'))
    writeFileSync(join(dir, 'corrupt.asar'), 'NOT_AN_ASAR_ARCHIVE')
    writeFileSync(join(dir, 'ok.md'), '# 标题\n正文内容')

    const pool = createExtractionPool({ maxWorkers: 1, timeoutMs: 150 })
    expect(pool.isRunning()).toBe(false)
    try {
      const okRes = await pool.extractFile('kb-1', { sourceRoot: dir, filePath: join(dir, 'ok.md'), relPath: 'ok.md' })
      expect(okRes.ok).toBe(true)
      const asarRes = await pool.extractFile('kb-1', { sourceRoot: dir, filePath: join(dir, 'corrupt.asar'), relPath: 'corrupt.asar' })
      expect(asarRes.ok).toBe(true)
      const timedOut = await pool.extractFile('kb-1', { sourceRoot: dir, filePath: join(dir, 'ok.md'), relPath: 'ok.md', debugDelayMs: 1_000 })
      expect(timedOut).toMatchObject({ ok: false, reason: 'extract-timeout' })
      const afterRecover = await pool.extractFile('kb-1', { sourceRoot: dir, filePath: join(dir, 'ok.md'), relPath: 'ok.md' })
      expect(afterRecover.ok).toBe(true)
    } finally {
      await pool.dispose()
    }
    expect(pool.isRunning()).toBe(false)
    expect(pool.activeWorkerCount()).toBe(0)
  })

  it('answers hash-only requests with sha256/size/mtime and no document payload (M-9)', async () => {    const dir = mkdtempSync(join(tmpdir(), 'kb-ext-hash-'))
    writeFileSync(join(dir, 'hash.md'), '# 仅哈希\n正文不应被解析')

    const pool = createExtractionPool({ maxWorkers: 1 })
    try {
      const res = await pool.extractFile('kb-h', { sourceRoot: dir, filePath: join(dir, 'hash.md'), relPath: 'hash.md', hashOnly: true })
      expect(res.ok).toBe(true)
      if (!res.ok) return
      expect(res.hashOnly).toBe(true)
      expect(res.sha256).toMatch(/^[0-9a-f]{64}$/u)
      expect(res.size).toBeGreaterThan(0)
      expect(res.mtimeMs).toBeGreaterThan(0)
      expect('doc' in res).toBe(false)
      expect('chunks' in res).toBe(false)
    } finally {
      await pool.dispose()
    }
  })

  it('force-terminates a CPU-bound Extraction Worker and recovers on the next file (debugBusyLoopMs)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kb-ext-busy-'))
    writeFileSync(join(dir, 'spin.md'), '# 忙等\n正文')

    const pool = createExtractionPool({ maxWorkers: 1, timeoutMs: 150 })
    try {
      const busy = await pool.extractFile('kb-b', {
        sourceRoot: dir,
        filePath: join(dir, 'spin.md'),
        relPath: 'spin.md',
        debugBusyLoopMs: 60_000,
      })
      expect(busy).toMatchObject({ ok: false, reason: 'extract-timeout' })
      // 同步占满线程的 Worker 已被 terminate 回收，绝不遗留空转 CPU 线程。
      expect(pool.activeWorkerCount()).toBe(0)
      const recovered = await pool.extractFile('kb-b', {
        sourceRoot: dir,
        filePath: join(dir, 'spin.md'),
        relPath: 'spin.md',
      })
      expect(recovered.ok).toBe(true)
    } finally {
      await pool.dispose()
    }
  })

  it('awaits responsible Extraction Worker exit before abortAndDrainKb (pause) resolves (spec §6.1)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kb-ext-drain-'))
    writeFileSync(join(dir, 'slow.md'), '# 慢文件\n正文')

    const pool = createExtractionPool({ maxWorkers: 1, timeoutMs: 30_000 })
    const originalTerminate = Worker.prototype.terminate
    const exitDelayMs = 150
    const terminateSpy = vi.spyOn(Worker.prototype, 'terminate')
    terminateSpy.mockImplementation(function (this: Worker): Promise<number> {
      // 真实发出 terminate（线程确实开始退出），但把「退出完成」推迟 exitDelayMs：
      // 只有池真的等待线程退出，暂停耗时才会覆盖这段延迟；旧实现会立刻返回。
      const real = originalTerminate.call(this)
      return new Promise<number>((resolve, reject) => {
        setTimeout(() => {
          real.then(resolve, reject)
        }, exitDelayMs)
      })
    })
    try {
      const inflight = pool.extractFile('kb-drain', {
        sourceRoot: dir,
        filePath: join(dir, 'slow.md'),
        relPath: 'slow.md',
        debugDelayMs: 10_000,
      })
      await vi.waitFor(() => {
        expect(pool.activeWorkerCount()).toBe(1)
      }, { timeout: 2_000 })

      const startedAt = Date.now()
      await pool.abortAndDrainKb('kb-drain')
      const elapsed = Date.now() - startedAt

      // 暂停返回时：job 已落定为 aborted，负责它的 Worker 也已确认退出（等待了退出耗时）。
      expect(await inflight).toMatchObject({ ok: false, reason: 'aborted' })
      expect(terminateSpy).toHaveBeenCalledTimes(1)
      expect(elapsed).toBeGreaterThanOrEqual(100)
      expect(pool.activeWorkerCount()).toBe(0)
      expect(pool.isRunning()).toBe(false)
    } finally {
      terminateSpy.mockRestore()
      await pool.dispose()
    }
  })

  it('aborts a paused KB queued extraction without touching the worker busy with another KB', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kb-ext-queue-'))
    writeFileSync(join(dir, 'a.md'), '# A\n正文')
    writeFileSync(join(dir, 'b.md'), '# B\n正文')

    const pool = createExtractionPool({ maxWorkers: 1, timeoutMs: 30_000 })
    const running = pool.extractFile('kb-busy', {
      sourceRoot: dir,
      filePath: join(dir, 'b.md'),
      relPath: 'b.md',
      debugDelayMs: 30_000,
    })
    try {
      await vi.waitFor(() => {
        expect(pool.activeWorkerCount()).toBe(1)
      }, { timeout: 2_000 })
      const queued = pool.extractFile('kb-queued', {
        sourceRoot: dir,
        filePath: join(dir, 'a.md'),
        relPath: 'a.md',
      })
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50)
      })
      // 暂停排队中的库：排队任务以 aborted 落定（从未打开文件），忙碌 Worker 不受影响。
      await pool.abortAndDrainKb('kb-queued')
      expect(await queued).toMatchObject({ ok: false, reason: 'aborted' })
      expect(pool.activeWorkerCount()).toBe(1)
    } finally {
      await pool.dispose()
    }
    expect(await running).toMatchObject({ ok: false, reason: 'aborted' })
  })

  it('skips dehydrated cloud placeholders without opening or invoking Extraction pool while indexing sibling local files (R3-I6)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-cloud-e2e-'))
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'cloud-only.md'), 'SHOULD_NOT_BE_READ')
    writeFileSync(join(sourceDir, 'local.md'), '本地正常文档')

    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const extractSpy = vi.spyOn(pool, 'extractFile')
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 30,
      writeStableMs: 10,
      reconcileIntervalMs: 60_000,
      watchFactory: () => createFakeWatcher(),
      detectCloudPlaceholder: (p) => (p.endsWith('cloud-only.md') ? 'dehydrated' : 'local'),
    })
    try {
      await engine.startKb({ id: 'kb-c', name: '云盘', sourceDir, autoOrganize: false, watchPaused: true, createdAt: '2026-11-25T00:00:00.000Z' })
      await engine.syncNow('kb-c')

      expect(extractSpy.mock.calls.some(([, req]) => req.relPath === 'cloud-only.md')).toBe(false)
      expect(extractSpy.mock.calls.some(([, req]) => req.relPath === 'local.md')).toBe(true)
      const { docs } = await storage.listDocs('kb-c')
      expect(docs.find(d => d.relPath === 'cloud-only.md')).toMatchObject({ status: 'skipped', statusReason: 'cloud-placeholder-dehydrated' })
      expect(docs.find(d => d.relPath === 'local.md')).toMatchObject({ status: 'indexed' })
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('drives automatic startup/debounce/periodic/resume reconcile and keeps periodic reconcile running in watch-failed (R3-I1)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-auto-watch-'))
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'init.md'), '初始文档')

    const watchers: ReturnType<typeof createFakeWatcher>[] = []
    let fakeWall = 1_000_000
    let fakeMono = 1_000
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const resumeSpy = vi.fn()
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 40,
      writeStableMs: 15,
      reconcileIntervalMs: 120,
      nowWall: () => fakeWall,
      nowMono: () => fakeMono,
      watchFactory: () => {
        const w = createFakeWatcher()
        watchers.push(w)
        return w
      },
      detectCloudPlaceholder: () => 'local',
    })
    engine.onSystemResume(resumeSpy)
    try {
      // 1. Startup on non-paused KB triggers automatic initial reconcile without manual syncNow()
      await engine.startKb({ id: 'kb-a', name: '自动库', sourceDir, autoOrganize: false, watchPaused: false, createdAt: '2026-11-25T00:00:00.000Z' })
      await vi.waitFor(async () => {
        expect((await storage.listDocs('kb-a')).docs.some(d => d.relPath === 'init.md')).toBe(true)
      }, { timeout: 2_000 })

      // 2. Real-time watcher event -> 40ms debounce + 15ms write-stable -> automatic 1-to-1 rename
      const initId = (await storage.listDocs('kb-a')).docs.find(d => d.relPath === 'init.md')?.docId
      renameSync(join(sourceDir, 'init.md'), join(sourceDir, 'init-rt.md'))
      watchers.at(-1)?.emitChange('init.md')
      watchers.at(-1)?.emitChange('init-rt.md')
      await vi.waitFor(async () => {
        expect((await storage.listDocs('kb-a')).docs.find(d => d.relPath === 'init-rt.md')?.docId).toBe(initId)
      }, { timeout: 2_000 })

      // 3. Watcher error -> watch-failed, yet 120ms periodic reconcile STILL discovers new files automatically
      watchers.at(-1)?.emitError(new Error('EMFILE'))
      expect(engine.getState('kb-a')?.phase).toBe('watch-failed')
      writeFileSync(join(sourceDir, 'periodic.md'), '定时发现')
      const countBefore = engine.getMetricsForTest('kb-a').periodicReconcileCount
      await vi.waitFor(async () => {
        expect(engine.getMetricsForTest('kb-a').periodicReconcileCount).toBeGreaterThan(countBefore)
        expect((await storage.listDocs('kb-a')).docs.some(d => d.relPath === 'periodic.md')).toBe(true)
      }, { timeout: 2_000 })

      // 3b. M-22: handleSystemResume fires listeners, rebuilds Watcher for non-paused KB, and reconciles
      const watchersBeforeResume = watchers.length
      writeFileSync(join(sourceDir, 'after-resume.md'), '休眠恢复补齐')
      await engine.handleSystemResume()
      expect(resumeSpy).toHaveBeenCalledTimes(1)
      expect(watchers.length).toBeGreaterThan(watchersBeforeResume)
      expect(watchers.at(-2)?.closed).toBe(true)
      expect(watchers.at(-1)?.closed).toBe(false)
      // 120ms 周期对账可能在恢复对账落定后立刻开跑（相位合法地短暂回到 syncing），
      // 等待稳态 watching，避免瞬时断言与后台对账竞态。
      await vi.waitFor(() => {
        expect(engine.getState('kb-a')?.phase).toBe('watching')
      }, { timeout: 2_000 })
      expect((await storage.listDocs('kb-a')).docs.some(d => d.relPath === 'after-resume.md')).toBe(true)

      // 4. pauseWatch stops periodic & resume reconcile; resumeWatch rebuilds watcher & triggers immediate reconcile
      await engine.pauseWatch('kb-a')
      expect(engine.getState('kb-a')?.phase).toBe('watch-paused')
      expect(watchers.at(-1)?.closed).toBe(true)
      const pausedPeriodic = engine.getMetricsForTest('kb-a').periodicReconcileCount
      writeFileSync(join(sourceDir, 'while-paused.md'), '暂停期新增')
      fakeWall += 60_000
      fakeMono += 100
      await engine.checkClockJump()
      await new Promise(r => setTimeout(r, 200))
      expect(engine.getMetricsForTest('kb-a').periodicReconcileCount).toBe(pausedPeriodic)
      expect((await storage.listDocs('kb-a')).docs.some(d => d.relPath === 'while-paused.md')).toBe(false)

      await engine.resumeWatch('kb-a')
      await vi.waitFor(async () => {
        expect(engine.getState('kb-a')?.phase).toBe('watching')
        expect((await storage.listDocs('kb-a')).docs.some(d => d.relPath === 'while-paused.md')).toBe(true)
      }, { timeout: 2_000 })
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('integrates real fs.watch with debounced auto-indexing', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-real-fswatch-'))
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })

    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 80,
      writeStableMs: 25,
      reconcileIntervalMs: 300_000,
    })
    try {
      await engine.startKb({ id: 'kb-rw', name: '真实监听', sourceDir, autoOrganize: false, watchPaused: false, createdAt: '2026-11-25T00:00:00.000Z' })
      writeFileSync(join(sourceDir, 'live.md'), '真实 fs.watch 命中')
      await vi.waitFor(async () => {
        expect((await storage.listDocs('kb-rw')).docs.some(d => d.relPath === 'live.md')).toBe(true)
      }, { timeout: 3_000 })
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('rebuilds the index through the staging commit point, keeps doc_id, and stays usable', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-rebuild-'))
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'doc.md'), '重建内容')

    const kbDir = neutralKnowledgeRootPath(profileDir, 'kb-rb')
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 30,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
    })
    try {
      await engine.startKb({ id: 'kb-rb', name: '重建库', sourceDir, autoOrganize: false, watchPaused: true, createdAt: '2026-11-25T00:00:00.000Z' })
      await engine.syncNow('kb-rb')
      const before = (await storage.listDocs('kb-rb')).docs
      expect(before).toHaveLength(1)
      const docIdBefore = before[0]?.docId

      await engine.rebuildIndex('kb-rb')
      const after = (await storage.listDocs('kb-rb')).docs
      expect(after).toHaveLength(1)
      expect(after[0]?.docId).toBe(docIdBefore)
      expect(existsSync(join(kbDir, 'index.sqlite'))).toBe(true)
      expect(existsSync(join(kbDir, 'index.sqlite.rebuild'))).toBe(false)
      const rebuildEvents = await readKnowledgeEvents(kbDir)
      expect(rebuildEvents.some(e => e.kind === 'rebuild_completed')).toBe(true)

      // 提交点之后 Storage Worker 已重开新主库，同步引擎仍可继续索引。
      writeFileSync(join(sourceDir, 'doc-2.md'), '重建后新增')
      await engine.syncNow('kb-rb')
      expect((await storage.listDocs('kb-rb')).docs.some(d => d.relPath === 'doc-2.md')).toBe(true)
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('isolates a single-file extraction failure during rebuild instead of aborting the whole rebuild (spec §2.3)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-rebuild-isolate-'))
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'good.md'), '正常文档内容')
    writeFileSync(join(sourceDir, 'bad.md'), '损坏文档内容')

    const kbDir = neutralKnowledgeRootPath(profileDir, 'kb-iso')
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const realExtract = pool.extractFile.bind(pool)
    let failBad = false
    const extractSpy = vi.spyOn(pool, 'extractFile').mockImplementation(async (kbId, req, signal) => {
      if (failBad && req.relPath === 'bad.md') {
        return { ok: false, reason: 'read-error' as const, error: 'simulated read failure' }
      }
      return realExtract(kbId, req, signal)
    })
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 30,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
    })
    try {
      await engine.startKb({ id: 'kb-iso', name: '隔离库', sourceDir, autoOrganize: false, watchPaused: true, createdAt: '2026-11-25T00:00:00.000Z' })
      await engine.syncNow('kb-iso')
      const goodId = (await storage.listDocs('kb-iso')).docs.find(d => d.relPath === 'good.md')?.docId
      expect(goodId).toBeTruthy()

      failBad = true
      await engine.rebuildIndex('kb-iso')

      const after = (await storage.listDocs('kb-iso')).docs
      expect(after.find(d => d.relPath === 'good.md')).toMatchObject({ docId: goodId, status: 'indexed' })
      expect(after.find(d => d.relPath === 'bad.md')).toMatchObject({ status: 'error', statusReason: 'read-error' })

      const events = await readKnowledgeEvents(kbDir)
      expect(events.some(e => e.kind === 'rebuild_completed')).toBe(true)
      expect(events.some(e => e.kind === 'file_error' && e.relPath === 'bad.md')).toBe(true)
      expect(events.some(e => e.kind === 'rebuild_failed')).toBe(false)

      // 提交点成功、阶段恢复（watchPaused 库回到 watch-paused），无暂存库残留。
      expect(engine.getState('kb-iso')?.phase).toBe('watch-paused')
      expect(existsSync(join(kbDir, 'index.sqlite'))).toBe(true)
      expect(existsSync(join(kbDir, 'index.sqlite.rebuild'))).toBe(false)
    } finally {
      extractSpy.mockRestore()
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('supports 1-to-1 & case-only rename without duplicate false positives, >5 batch folding, maxFilesPerKb cap, and rebind preserving doc_id/organized_sha256/wiki/embeddings (R3-I7)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-sync-'))
    const profileDir = join(root, 'profile')
    const sourceA = join(root, 'src-a')
    const sourceAMoved = join(root, 'src-a-moved')
    const sourceUnrelated = join(root, 'src-unrelated')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceA, { recursive: true })
    mkdirSync(sourceAMoved, { recursive: true })
    mkdirSync(sourceUnrelated, { recursive: true })

    writeFileSync(join(sourceA, 'a.md'), '唯一内容 Alpha')
    writeFileSync(join(sourceA, 'dup1.md'), '重复内容 Same')
    writeFileSync(join(sourceA, 'dup2.md'), '重复内容 Same')

    const kb = { id: 'kb-1', name: '测试库', sourceDir: sourceA, autoOrganize: true, watchPaused: false, createdAt: '2026-11-25T00:00:00.000Z' }
    await writeKnowledgeBases(profileDir, [kb])

    let fakeWall = 1_000_000
    let fakeMono = 1_000
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const resumeSpy = vi.fn()
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      maxFilesPerKb: 11,
      debounceMs: 50,
      writeStableMs: 20,
      reconcileIntervalMs: 300_000,
      nowWall: () => fakeWall,
      nowMono: () => fakeMono,
      watchFactory: () => createFakeWatcher(),
      detectCloudPlaceholder: () => 'probe-unavailable',
    })
    engine.onSystemResume(resumeSpy)

    try {
      await engine.startKb(kb)
      await engine.syncNow('kb-1')

      // Probe unavailable logged info event and indexed all 3 files
      const events1 = await readKnowledgeEvents(neutralKnowledgeRootPath(profileDir, 'kb-1'))
      expect(events1.some(e => e.kind === 'cloud_probe_unavailable' && e.level === 'info')).toBe(true)

      const { docs: docsBefore } = await storage.listDocs('kb-1')
      const alphaDoc = docsBefore.find(d => d.relPath === 'a.md')
      const alphaId = alphaDoc?.docId
      const dup1Id = docsBefore.find(d => d.relPath === 'dup1.md')?.docId
      const dup2Id = docsBefore.find(d => d.relPath === 'dup2.md')?.docId
      expect(alphaId).toBeTruthy()
      expect(dup1Id).toBeTruthy()
      expect(dup2Id).toBeTruthy()

      // 1-to-1 rename in its OWN batch preserves doc_id
      renameSync(join(sourceA, 'a.md'), join(sourceA, 'a-renamed.md'))
      await engine.syncNow('kb-1')
      let docsAfterRename = (await storage.listDocs('kb-1')).docs
      expect(docsAfterRename.find(d => d.relPath === 'a-renamed.md')?.docId).toBe(alphaId)
      expect(docsAfterRename.some(d => d.relPath === 'a.md')).toBe(false)

      // Duplicate content (shared hash) must NOT false-bind a 1-to-1 rename
      renameSync(join(sourceA, 'dup1.md'), join(sourceA, 'dup3.md'))
      await engine.syncNow('kb-1')
      docsAfterRename = (await storage.listDocs('kb-1')).docs
      expect(docsAfterRename.find(d => d.relPath === 'dup3.md')?.docId).not.toBe(dup1Id)
      expect(docsAfterRename.find(d => d.relPath === 'dup3.md')?.docId).not.toBe(dup2Id)
      const dup3Id = docsAfterRename.find(d => d.relPath === 'dup3.md')?.docId
      expect(dup3Id).toBeTruthy()
      renameSync(join(sourceA, 'dup2.md'), join(sourceA, 'dup4.md'))
      await engine.syncNow('kb-1')
      docsAfterRename = (await storage.listDocs('kb-1')).docs
      expect(docsAfterRename.find(d => d.relPath === 'dup4.md')?.docId).not.toBe(dup1Id)
      expect(docsAfterRename.find(d => d.relPath === 'dup4.md')?.docId).not.toBe(dup2Id)
      const dup4Id = docsAfterRename.find(d => d.relPath === 'dup4.md')?.docId
      expect(dup4Id).toBeTruthy()

      // Multi-vanish / multi-add batch must not reuse doc_id either (rename rule is exactly 1 + 1)
      writeFileSync(join(sourceA, 'multi-1.md'), '多对多甲')
      writeFileSync(join(sourceA, 'multi-2.md'), '多对多乙')
      await engine.syncNow('kb-1')
      const multiDocs = (await storage.listDocs('kb-1')).docs
      const multi1Id = multiDocs.find(d => d.relPath === 'multi-1.md')?.docId
      const multi2Id = multiDocs.find(d => d.relPath === 'multi-2.md')?.docId
      expect(multi1Id).toBeTruthy()
      expect(multi2Id).toBeTruthy()
      renameSync(join(sourceA, 'multi-1.md'), join(sourceA, 'multi-a.md'))
      renameSync(join(sourceA, 'multi-2.md'), join(sourceA, 'multi-b.md'))
      await engine.syncNow('kb-1')
      const docsAfterMulti = (await storage.listDocs('kb-1')).docs
      expect(docsAfterMulti.find(d => d.relPath === 'multi-a.md')?.docId).not.toBe(multi1Id)
      expect(docsAfterMulti.find(d => d.relPath === 'multi-b.md')?.docId).not.toBe(multi2Id)
      const multiAId = docsAfterMulti.find(d => d.relPath === 'multi-a.md')?.docId
      const multiBId = docsAfterMulti.find(d => d.relPath === 'multi-b.md')?.docId
      expect(multiAId).toBeTruthy()
      expect(multiBId).toBeTruthy()

      // Case-only rename on case-insensitive volume reuses doc_id (spec §6.1)
      engine.setCaseSensitiveForTest('kb-1', false)
      renameSync(join(sourceA, 'a-renamed.md'), join(sourceA, 'A-RENAMED.md'))
      await engine.syncNow('kb-1')
      expect((await storage.listDocs('kb-1')).docs.find(d => d.relPath === 'A-RENAMED.md')?.docId).toBe(alphaId)
      renameSync(join(sourceA, 'A-RENAMED.md'), join(sourceA, 'a-renamed.md'))
      await engine.syncNow('kb-1')

      // > 5 files batch folds into single sync_completed summary & enforces maxFilesPerKb (11) strictly (I-6):
      // 现有 5 份存量文档全部保留且持续可更新，剩余配额 11 - 5 = 6 份接收新文件（触发 >5 折叠），
      // 其余 6 份超限新文件被跳过，库内文档总数绝不超过上限 11。
      for (let i = 0; i < 12; i += 1) writeFileSync(join(sourceA, `batch-${i}.md`), `批量文档 ${i}`)
      await engine.syncNow('kb-1')
      const eventsAfterBatch = await readKnowledgeEvents(neutralKnowledgeRootPath(profileDir, 'kb-1'))
      expect(eventsAfterBatch.some(e => e.kind === 'sync_completed' && (e.count ?? 0) > 5)).toBe(true)

      const capEvent = eventsAfterBatch.find(e => e.kind === 'file_skipped' && (e.detail ?? '').startsWith('max-files-exceeded'))
      expect(capEvent?.count).toBe(6)
      const docsAfterBatch = (await storage.listDocs('kb-1')).docs
      expect(docsAfterBatch.find(d => d.relPath === 'dup3.md')?.docId).toBe(dup3Id)
      expect(docsAfterBatch.find(d => d.relPath === 'dup4.md')?.docId).toBe(dup4Id)
      expect(docsAfterBatch.find(d => d.relPath === 'multi-a.md')?.docId).toBe(multiAId)
      expect(docsAfterBatch.find(d => d.relPath === 'multi-b.md')?.docId).toBe(multiBId)
      expect(docsAfterBatch).toHaveLength(11)
      // I-6 回归：即使在上限满额状态，存量文档（字典序靠后的 dup3.md）修改后仍能正常同步更新，绝不被冻结。
      const dup3ShaBefore = docsAfterBatch.find(d => d.relPath === 'dup3.md')?.sha256
      writeFileSync(join(sourceA, 'dup3.md'), '满额后存量文档编辑更新')
      const dup3Future = new Date(Date.now() + 90_000)
      utimesSync(join(sourceA, 'dup3.md'), dup3Future, dup3Future)
      await engine.syncNow('kb-1')
      expect((await storage.listDocs('kb-1')).docs.find(d => d.relPath === 'dup3.md')?.sha256).not.toBe(dup3ShaBefore)

      // Seed organized_sha256, wiki card, and chunk_embeddings BEFORE rebind (R3-I7)
      const alphaBeforeRebind = (await storage.listDocs('kb-1')).docs.find(d => d.relPath === 'a-renamed.md')!
      const wikiCardPath = join(neutralKnowledgeWikiRootPath(profileDir, 'kb-1'), 'docs', `${alphaId}.md`)
      mkdirSync(join(neutralKnowledgeWikiRootPath(profileDir, 'kb-1'), 'docs'), { recursive: true })
      writeFileSync(wikiCardPath, '# Alpha 卡片正文')
      await storage.markOrganizedAtomic('kb-1', alphaId!, alphaBeforeRebind.sha256, `docs/${alphaId}.md`)
      const alphaChunks = await storage.getDocChunks('kb-1', alphaId!, 0, 10)
      await storage.putEmbedding('kb-1', alphaChunks[0]!.chunkId, 'model-k1', 4, new Uint8Array([1, 2, 3, 4]))
      expect(await storage.countEmbeddings('kb-1', alphaId!)).toBe(1)

      // Rebind to moved copy with changed mtimeMs short-circuits via sha256 (keeps doc_id, organized_sha256, wiki card, embeddings)
      writeFileSync(join(sourceAMoved, 'a-renamed.md'), '唯一内容 Alpha')
      const future = new Date(Date.now() + 120_000)
      utimesSync(join(sourceAMoved, 'a-renamed.md'), future, future)
      const rebindExtractCountBefore = engine.getMetricsForTest('kb-1').fullRechunkCount
      await engine.rebindSourceDir('kb-1', sourceAMoved, sourceAMoved, () =>
        writeKnowledgeBases(profileDir, [{ ...kb, sourceDir: sourceAMoved }]))
      const alphaAfterRebind = (await storage.listDocs('kb-1')).docs.find(d => d.relPath === 'a-renamed.md')
      expect(alphaAfterRebind?.docId).toBe(alphaId)
      expect(alphaAfterRebind?.organizedSha256).toBe(alphaBeforeRebind.sha256)
      expect(readFileSync(wikiCardPath, 'utf8')).toBe('# Alpha 卡片正文')
      expect(await storage.countEmbeddings('kb-1', alphaId!)).toBe(1)
      expect(engine.getMetricsForTest('kb-1').fullRechunkCount).toBe(rebindExtractCountBefore)
      expect((await readKnowledgeBases(profileDir))[0]?.sourceDir).toBe(sourceAMoved)
      const eventsAfterRebind = await readKnowledgeEvents(neutralKnowledgeRootPath(profileDir, 'kb-1'))
      expect(eventsAfterRebind.some(e => e.kind === 'source_rebound')).toBe(true)

      // Rebind to unrelated dir disables cross-dir rename guessing and deletes disappeared docs
      writeFileSync(join(sourceUnrelated, 'other-name.md'), '唯一内容 Alpha')
      await engine.rebindSourceDir('kb-1', sourceUnrelated, sourceUnrelated, () =>
        writeKnowledgeBases(profileDir, [{ ...kb, sourceDir: sourceUnrelated }]))
      expect((await storage.listDocs('kb-1')).docs.find(d => d.relPath === 'other-name.md')?.docId).not.toBe(alphaId)
      expect(engine.getState('kb-1')?.sourceDir).toBe(sourceUnrelated)
      // 重绑校验已前移到 Host（零副作用 validateSourceDir）；引擎只消费校验结果。
      expect(existsSync(join(neutralKnowledgeRootPath(profileDir, 'kb-1'), 'index.sqlite'))).toBe(true)
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('distinguishes transient (inode-replaced) vs deterministic (extract-timeout) failures symmetrically across reconcile and rebuild, and logs max-files-exceeded during rebuild', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-failure-symmetry-'))
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, '01-good.md'), '正常文档正文')
    writeFileSync(join(sourceDir, '02-slow.md'), '超时文档正文')
    writeFileSync(join(sourceDir, '03-transient.md'), '瞬态竞争文档正文')
    writeFileSync(join(sourceDir, '04-escaped.md'), '越界模拟文档正文')
    writeFileSync(join(sourceDir, '05-overcap.md'), '超上限第五个文件')

    const kbId = 'kb-sym'
    const kbDir = neutralKnowledgeRootPath(profileDir, kbId)
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const realExtract = pool.extractFile.bind(pool)
    let mode: 'reconcile-timeout' | 'rebuild-transient' | 'normal' = 'reconcile-timeout'
    let slowCalls = 0
    const extractSpy = vi.spyOn(pool, 'extractFile').mockImplementation(async (id, req, signal) => {
      if (mode === 'reconcile-timeout' && req.relPath === '02-slow.md') {
        slowCalls += 1
        return { ok: false, reason: 'extract-timeout' as const, error: 'simulated 60s timeout' }
      }
      if (mode === 'rebuild-transient') {
        if (req.relPath === '03-transient.md') {
          return { ok: false, reason: 'inode-replaced' as const, error: 'file rotated during open' }
        }
        if (req.relPath === '04-escaped.md') {
          return { ok: false, reason: 'symlink-outside-source' as const, error: 'escaped symlink' }
        }
      }
      return realExtract(id, req, signal)
    })

    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      maxFilesPerKb: 4,
      debounceMs: 30,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
    })
    try {
      await engine.startKb({
        id: kbId,
        name: '对称失败库',
        sourceDir,
        autoOrganize: true,
        watchPaused: true,
        createdAt: '2026-11-25T00:00:00.000Z',
      })

      // 1. 常规对账遇到确定性 extract-timeout：写入 status='error'（保留 size/mtimeMs），
      //    下一次无变更对账不再重复超时；修改文件后恢复为 indexed。
      await engine.syncNow(kbId)
      expect(slowCalls).toBe(1)
      expect((await storage.listDocs(kbId)).docs.find(d => d.relPath === '02-slow.md')).toMatchObject({
        status: 'error',
        statusReason: 'extract-timeout',
      })
      await engine.syncNow(kbId)
      expect(slowCalls).toBe(1)

      mode = 'normal'
      writeFileSync(join(sourceDir, '02-slow.md'), '超时文档修复后的新内容')
      const future = new Date(Date.now() + 60_000)
      utimesSync(join(sourceDir, '02-slow.md'), future, future)
      await engine.syncNow(kbId)
      expect((await storage.listDocs(kbId)).docs.find(d => d.relPath === '02-slow.md')).toMatchObject({
        status: 'indexed',
      })

      // 2. 重建期间：inode-replaced 属瞬态失败不得落 error 死行；symlink-outside-source
      //    不得落 documents 行；超过 maxFilesPerKb (4) 的第 5 个文件记录 max-files-exceeded 告警。
      mode = 'rebuild-transient'
      await engine.rebuildIndex(kbId)
      const afterRebuild = (await storage.listDocs(kbId)).docs
      expect(afterRebuild.map(d => d.relPath).sort()).toEqual(['01-good.md', '02-slow.md'])
      expect(afterRebuild.find(d => d.relPath === '03-transient.md')).toBeUndefined()
      expect(afterRebuild.find(d => d.relPath === '04-escaped.md')).toBeUndefined()

      const rebuildEvents = await readKnowledgeEvents(kbDir)
      expect(rebuildEvents.some(e => e.kind === 'file_error' && e.relPath === '03-transient.md')).toBe(true)
      expect(rebuildEvents.some(e => e.kind === 'file_skipped' && e.relPath === '04-escaped.md')).toBe(true)
      expect(rebuildEvents.some(e => e.kind === 'file_skipped' && (e.detail ?? '').startsWith('max-files-exceeded') && e.count === 1)).toBe(true)

      // 3. 瞬态失败恢复后，下一次常规同步自动重试并成功入库 03-transient.md（不会被锁死）。
      mode = 'normal'
      await engine.syncNow(kbId)
      expect((await storage.listDocs(kbId)).docs.find(d => d.relPath === '03-transient.md')).toMatchObject({
        status: 'indexed',
      })
    } finally {
      extractSpy.mockRestore()
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('blocks periodic reconcile and handleSystemResume during rebuildIndex (C-1) and cancels resume stagger on delete (I-4)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-c1-i4-'))
    const profileDir = join(root, 'profile')
    const source1 = join(root, 'src-1')
    const source2 = join(root, 'src-2')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(source1, { recursive: true })
    mkdirSync(source2, { recursive: true })
    writeFileSync(join(source1, 'doc1.md'), '文档一正文')
    writeFileSync(join(source2, 'doc2.md'), '文档二正文')

    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const realExtract = pool.extractFile.bind(pool)
    let holdRebuild = false
    let releaseRebuild!: () => void
    let rebuildPaused!: () => void
    const rebuildAtGate = new Promise<void>(resolve => { rebuildPaused = resolve })
    const extractSpy = vi.spyOn(pool, 'extractFile').mockImplementation(async (id, req, signal) => {
      if (holdRebuild && id === 'kb-1' && req.relPath === 'doc1.md') {
        rebuildPaused()
        await new Promise<void>(resolve => { releaseRebuild = resolve })
      }
      return realExtract(id, req, signal)
    })
    const watchCounts = new Map<string, number>()
    const watchFactory = (dir: string) => {
      watchCounts.set(dir, (watchCounts.get(dir) ?? 0) + 1)
      return createFakeWatcher()
    }
    const upsertSpy = vi.spyOn(storage, 'upsertDocument')
    const deleteSpy = vi.spyOn(storage, 'deleteDocument')

    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 20,
      writeStableMs: 10,
      reconcileIntervalMs: 30,
      watchFactory,
    })
    try {
      await engine.startKb({ id: 'kb-1', name: 'K1', sourceDir: source1, autoOrganize: true, watchPaused: false, createdAt: '2026-11-26T00:00:00.000Z' })
      await engine.startKb({ id: 'kb-2', name: 'K2', sourceDir: source2, autoOrganize: true, watchPaused: false, createdAt: '2026-11-26T00:00:00.000Z' })
      await engine.syncNow('kb-1')
      await engine.syncNow('kb-2')

      // C-1：重建提取卡住期间触发周期定时器与休眠恢复，绝不向活库写 upsert/delete，也不重开 Watcher。
      upsertSpy.mockClear()
      deleteSpy.mockClear()
      const watchesBeforeRebuild = watchCounts.get(source1) ?? 0
      holdRebuild = true
      const rebuilding = engine.rebuildIndex('kb-1')
      await rebuildAtGate
      writeFileSync(join(source1, 'extra.md'), '重建期间新增但不得并发入活库')
      await new Promise<void>(resolve => { setTimeout(resolve, 80) })
      await engine.handleSystemResume()

      expect(upsertSpy.mock.calls.filter(call => call[0] === 'kb-1')).toHaveLength(0)
      expect(deleteSpy.mock.calls.filter(call => call[0] === 'kb-1')).toHaveLength(0)
      expect(watchCounts.get(source1)).toBe(watchesBeforeRebuild)
      holdRebuild = false
      releaseRebuild()
      await rebuilding

      // I-4：handleSystemResume 错峰期间删掉第二个库，其延迟回调必须被取消，不得重新 watch 或复活目录。
      const watches2Before = watchCounts.get(source2) ?? 0
      const resumePromise = engine.handleSystemResume()
      await engine.shutdownKbForDelete('kb-2')
      await resumePromise
      await new Promise<void>(resolve => { setTimeout(resolve, 60) })
      expect(watchCounts.get(source2)).toBe(watches2Before)
      expect(engine.getState('kb-2')).toBeUndefined()
    } finally {
      extractSpy.mockRestore()
      upsertSpy.mockRestore()
      deleteSpy.mockRestore()
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('probes cloud placeholder before 1:1 rename hash (I-2), stops write-stable debounce on pause (I-3), keeps over-cap indexed docs across rebuild (I-7), isolates worker-crashed (I-11), and preserves cloud_probe_unavailable across >5 fold and rebuild (I-13)', async () => {
    const root = mkdtempSync(join(tmpdir(), 'kb-sync-i2-i13-'))
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'b.md'), '初始文档 B')
    writeFileSync(join(sourceDir, 'c.md'), '初始文档 C')

    const kbId = 'kb-combo'
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const realExtract = pool.extractFile.bind(pool)
    let cloudMode: 'normal' | 'dehydrated-renamed' | 'probe-unavailable' = 'normal'
    let crashFile: string | null = null
    let crashCalls = 0
    const extractedPaths: string[] = []
    const extractSpy = vi.spyOn(pool, 'extractFile').mockImplementation(async (id, req, signal) => {
      extractedPaths.push(req.relPath)
      if (crashFile !== null && req.relPath === crashFile) {
        crashCalls += 1
        return { ok: false, reason: 'worker-crashed' as const, error: 'simulated OOM crash' }
      }
      return realExtract(id, req, signal)
    })
    const fakeWatcher = createFakeWatcher()
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      maxFilesPerKb: 2,
      debounceMs: 10,
      writeStableMs: 80,
      reconcileIntervalMs: 300_000,
      watchFactory: () => fakeWatcher,
      detectCloudPlaceholder: (filePath) => {
        if (cloudMode === 'dehydrated-renamed' && filePath.endsWith('b-cloud.md')) return 'dehydrated'
        if (cloudMode === 'probe-unavailable') return 'probe-unavailable'
        return 'local'
      },
    })
    try {
      await engine.startKb({ id: kbId, name: '组合回归', sourceDir, autoOrganize: true, watchPaused: true, createdAt: '2026-11-26T00:00:00.000Z' })
      await engine.syncNow(kbId)
      const cDoc = (await storage.listDocs(kbId)).docs.find(d => d.relPath === 'c.md')!
      await storage.markOrganizedAtomic(kbId, cDoc.docId, cDoc.sha256, `docs/${cDoc.docId}.md`)
      mkdirSync(join(neutralKnowledgeWikiRootPath(profileDir, kbId), 'docs'), { recursive: true })
      writeFileSync(join(neutralKnowledgeWikiRootPath(profileDir, kbId), 'docs', `${cDoc.docId}.md`), '# C 卡片')

      // I-6 / I-7：已满 maxFilesPerKb(2) 时新增排在前面的 a.md 不得突破上限 2，
      // 且已入库的 b.md / c.md 保留在盘上并在重建时保留 docId、不写墓碑。
      writeFileSync(join(sourceDir, 'a.md'), '字典序最前文档 A')
      await engine.syncNow(kbId)
      expect((await storage.listDocs(kbId)).docs.map(d => d.relPath).sort()).toEqual(['b.md', 'c.md'])
      await engine.rebuildIndex(kbId)
      const afterRebuild = (await storage.listDocs(kbId)).docs
      expect(afterRebuild.map(d => d.relPath).sort()).toEqual(['b.md', 'c.md'])
      expect(afterRebuild.find(d => d.relPath === 'c.md')?.docId).toBe(cDoc.docId)
      expect((await storage.getPendingOrganizeBatch(kbId, Date.now())).tombstones).toEqual([])
      rmSync(join(sourceDir, 'a.md'), { force: true })

      // I-2：1:1 重命名目标为未水合云占位文件时，不得先调 extractFile 打开内容。
      cloudMode = 'dehydrated-renamed'
      extractedPaths.length = 0
      renameSync(join(sourceDir, 'b.md'), join(sourceDir, 'b-cloud.md'))
      await engine.syncNow(kbId)
      expect(extractedPaths).not.toContain('b-cloud.md')
      expect((await storage.listDocs(kbId)).docs.find(d => d.relPath === 'b-cloud.md')).toMatchObject({
        status: 'skipped',
        statusReason: 'cloud-placeholder-dehydrated',
      })
      renameSync(join(sourceDir, 'b-cloud.md'), join(sourceDir, 'b.md'))
      cloudMode = 'normal'
      await engine.syncNow(kbId)

      // I-11：worker-crashed 必须落 error 行并在未修改时不反复打崩 Worker。
      crashFile = 'b.md'
      writeFileSync(join(sourceDir, 'b.md'), '触发 OOM 崩溃内容')
      const future = new Date(Date.now() + 60_000)
      utimesSync(join(sourceDir, 'b.md'), future, future)
      await engine.syncNow(kbId)
      expect(crashCalls).toBe(1)
      expect((await storage.listDocs(kbId)).docs.find(d => d.relPath === 'b.md')).toMatchObject({
        status: 'error',
        statusReason: 'worker-crashed',
      })
      await engine.syncNow(kbId)
      expect(crashCalls).toBe(1)
      crashFile = null

      // I-3：写稳等待期间调用 pauseWatch，不得把写稳期间的新文件继续入库。
      await engine.resumeWatch(kbId)
      writeFileSync(join(sourceDir, '00-during-pause.md'), '写稳期间暂停不得入库')
      fakeWatcher.emitChange('00-during-pause.md')
      await new Promise<void>(resolve => { setTimeout(resolve, 25) })
      await engine.pauseWatch(kbId)
      expect((await storage.listDocs(kbId)).docs.some(d => d.relPath === '00-during-pause.md')).toBe(false)
    } finally {
      extractSpy.mockRestore()
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }

    // I-13：>5 文件批量折叠与 rebuildIndex 都必须保留 cloud_probe_unavailable info 事件。
    const sourceBatch = join(root, 'src-batch')
    mkdirSync(sourceBatch, { recursive: true })
    for (let i = 0; i < 7; i += 1) writeFileSync(join(sourceBatch, `f-${String(i)}.md`), `大批量文档 ${String(i)}`)
    const storage2 = createKnowledgeStorageClient()
    const pool2 = createExtractionPool({ maxWorkers: 1 })
    const engine2 = createKnowledgeSyncEngine({
      profileDir,
      storage: storage2,
      pool: pool2,
      debounceMs: 20,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
      detectCloudPlaceholder: () => 'probe-unavailable',
    })
    try {
      await engine2.startKb({ id: 'kb-fold', name: '折叠库', sourceDir: sourceBatch, autoOrganize: true, watchPaused: true, createdAt: '2026-11-26T00:00:00.000Z' })
      await engine2.syncNow('kb-fold')
      const foldEvents = await readKnowledgeEvents(neutralKnowledgeRootPath(profileDir, 'kb-fold'))
      expect(foldEvents.some(e => e.kind === 'sync_completed' && (e.count ?? 0) === 7)).toBe(true)
      expect(foldEvents.some(e => e.kind === 'cloud_probe_unavailable' && e.level === 'info')).toBe(true)

      await engine2.startKb({ id: 'kb-rb-probe', name: '重建探针库', sourceDir: sourceBatch, autoOrganize: true, watchPaused: true, createdAt: '2026-11-26T00:00:00.000Z' })
      await engine2.rebuildIndex('kb-rb-probe')
      const rbEvents = await readKnowledgeEvents(neutralKnowledgeRootPath(profileDir, 'kb-rb-probe'))
      expect(rbEvents.some(e => e.kind === 'cloud_probe_unavailable' && e.level === 'info')).toBe(true)
    } finally {
      await engine2.dispose()
      await pool2.dispose()
      await storage2.dispose(900)
    }
  })

  it('preserves index-error / wiki-reset-pending on pre-commit rebuildIndex failure (C-5), cancels queued syncNow on pauseWatch (I-2), and covers I-9/I-11/M-4 regressions', async () => {
    // I-9：Windows 长路径云占位属性探针补 \\?\ 前缀。
    const longWinPath = `C:\\Users\\demo\\${'nested\\'.repeat(40)}doc.pdf`
    expect(formatWin32AttributesPath(longWinPath).startsWith('\\\\?\\C:\\Users\\')).toBe(true)
    expect(formatWin32AttributesPath('C:\\short.txt')).toBe('C:\\short.txt')

    // I-11：ExtractionPool 支持排队期 AbortSignal、同步 spawn 错误隔离为 worker-crashed、并发 dispose 共享退场。
    const badPool = createExtractionPool({ workerUrl: new URL('http://invalid-worker-protocol.example/worker.js') })
    const badRes = await badPool.extractFile('kb-bad', { sourceRoot: '/tmp', filePath: '/tmp/x', relPath: 'x' })
    expect(badRes).toMatchObject({ ok: false, reason: 'worker-crashed' })
    await Promise.all([badPool.dispose(), badPool.dispose()])

    const root = makeSyncTempDir('kb-c5-i2-i9-')
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    writeFileSync(join(sourceDir, 'base.md'), '基础文档')
    writeFileSync(join(sourceDir, 'Desktop.ini'), 'ignored-win')
    writeFileSync(join(sourceDir, 'THUMBS.DB'), 'ignored-thumbs')
    writeFileSync(join(sourceDir, 'report..v2.md'), '双点合法文件名')

    const poolDir = join(root, 'pool-sig')
    mkdirSync(poolDir, { recursive: true })
    writeFileSync(join(poolDir, 'slow.md'), 'slow')
    writeFileSync(join(poolDir, 'wait.md'), 'wait')
    const sigPool = createExtractionPool({ maxWorkers: 1, timeoutMs: 30_000 })
    try {
      const first = sigPool.extractFile('kb-s1', { sourceRoot: poolDir, filePath: join(poolDir, 'slow.md'), relPath: 'slow.md', debugDelayMs: 5_000 })
      await vi.waitFor(() => { expect(sigPool.activeWorkerCount()).toBe(1) }, { timeout: 2_000 })
      const ac = new AbortController()
      const queued = sigPool.extractFile('kb-s2', { sourceRoot: poolDir, filePath: join(poolDir, 'wait.md'), relPath: 'wait.md' }, ac.signal)
      ac.abort()
      await expect(queued).resolves.toMatchObject({ ok: false, reason: 'aborted' })
      // 取消排队任务绝不误杀仍在跑 kb-s1 的忙碌 Worker。
      expect(sigPool.activeWorkerCount()).toBe(1)
      await Promise.all([sigPool.dispose(), sigPool.dispose()])
      await expect(first).resolves.toMatchObject({ ok: false, reason: 'aborted' })
      expect(sigPool.activeWorkerCount()).toBe(0)
    } finally {
      await sigPool.dispose()
    }

    // C-5 + I-2 + I-9 + M-4 同步引擎综合验证。
    let fakeWall = 2_000_000
    let fakeMono = 1_000
    let cloudHydrated = false
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const watchers: Array<ReturnType<typeof createFakeWatcher>> = []
    const resumeSpy = vi.fn()
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 20,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
      nowWall: () => fakeWall,
      nowMono: () => fakeMono,
      watchFactory: () => {
        const w = createFakeWatcher()
        watchers.push(w)
        return w
      },
      detectCloudPlaceholder: (p) => (p.endsWith('cloud-hydrate.md') && !cloudHydrated ? 'dehydrated' : 'local'),
    })
    engine.onSystemResume(resumeSpy)
    try {
      const kbId = 'kb-reg'
      const kbDir = neutralKnowledgeRootPath(profileDir, kbId)
      writeFileSync(join(sourceDir, 'cloud-hydrate.md'), '水合后可读内容')
      await engine.startKb({ id: kbId, name: '回归库', sourceDir, autoOrganize: false, watchPaused: true, createdAt: '2026-11-26T00:00:00.000Z' })
      await engine.syncNow(kbId)

      // M-4：大小写无关忽略 Desktop.ini / THUMBS.DB，合法 report..v2.md 正常入库。
      const initialDocs = (await storage.listDocs(kbId)).docs
      expect(initialDocs.some(d => d.relPath === 'Desktop.ini' || d.relPath === 'THUMBS.DB')).toBe(false)
      expect(initialDocs.some(d => d.relPath === 'report..v2.md')).toBe(true)
      expect(initialDocs.find(d => d.relPath === 'cloud-hydrate.md')).toMatchObject({
        status: 'skipped',
        statusReason: 'cloud-placeholder-dehydrated',
      })

      // I-9：OneDrive 占位文件水合后 (size, mtimeMs) 不变仍会被重新索引！
      cloudHydrated = true
      await engine.syncNow(kbId)
      expect((await storage.listDocs(kbId)).docs.find(d => d.relPath === 'cloud-hydrate.md')).toMatchObject({
        status: 'indexed',
      })

      // I-9：1:1 重命名同时变化 mtimeMs 时同步更新数据库 mtimeMs；大小写重命名同时改内容不丢编辑。
      renameSync(join(sourceDir, 'base.md'), join(sourceDir, 'base-moved.md'))
      const movedMtime = new Date(Date.now() + 180_000)
      utimesSync(join(sourceDir, 'base-moved.md'), movedMtime, movedMtime)
      await engine.syncNow(kbId)
      const movedDoc = (await storage.listDocs(kbId)).docs.find(d => d.relPath === 'base-moved.md')
      expect(Math.abs((movedDoc?.mtimeMs ?? 0) - movedMtime.getTime())).toBeLessThan(2_000)

      engine.setCaseSensitiveForTest(kbId, false)
      const shaBeforeCaseEdit = movedDoc?.sha256
      renameSync(join(sourceDir, 'base-moved.md'), join(sourceDir, 'BASE-MOVED.md'))
      writeFileSync(join(sourceDir, 'BASE-MOVED.md'), '大小写重命名同时修改了正文')
      const caseFuture = new Date(Date.now() + 240_000)
      utimesSync(join(sourceDir, 'BASE-MOVED.md'), caseFuture, caseFuture)
      await engine.syncNow(kbId)
      const afterCaseEdit = (await storage.listDocs(kbId)).docs.find(d => d.relPath === 'BASE-MOVED.md')
      expect(afterCaseEdit?.docId).toBe(movedDoc?.docId)
      expect(afterCaseEdit?.sha256).not.toBe(shaBeforeCaseEdit)

      // I-9：handleSystemResume 刷新时钟基线，紧接着 checkClockJump 不再二次唤醒。
      fakeWall += 120_000
      fakeMono += 50
      await engine.handleSystemResume()
      expect(resumeSpy).toHaveBeenCalledTimes(1)
      expect(await engine.checkClockJump()).toBe(false)
      expect(resumeSpy).toHaveBeenCalledTimes(1)

      // I-2：对账在途时排队第二个手动 syncNow，随后立刻 pauseWatch，排队的 syncNow 绝不继续打开源目录文件。
      await engine.resumeWatch(kbId)
      const realExtract = pool.extractFile.bind(pool)
      let releaseFirst!: () => void
      let firstEntered!: () => void
      const enteredGate = new Promise<void>(resolve => { firstEntered = resolve })
      let holdFirst = true
      let callsAfterPause = 0
      let pausedFlag = false
      const spy = vi.spyOn(pool, 'extractFile').mockImplementation(async (id, req, signal) => {
        if (pausedFlag) callsAfterPause += 1
        if (holdFirst && req.relPath === 'trigger-i2.md') {
          holdFirst = false
          firstEntered()
          await new Promise<void>(resolve => { releaseFirst = resolve })
        }
        return realExtract(id, req, signal)
      })
      try {
        writeFileSync(join(sourceDir, 'trigger-i2.md'), '第一批触发')
        const sync1 = engine.syncNow(kbId)
        await enteredGate
        writeFileSync(join(sourceDir, 'queued-i2.md'), '排队手动同步不应在暂停后运行')
        const sync2 = engine.syncNow(kbId)
        const pausing = engine.pauseWatch(kbId)
        releaseFirst()
        await Promise.all([sync1, sync2, pausing])
        pausedFlag = true
        await new Promise<void>(resolve => { setTimeout(resolve, 40) })
        expect(callsAfterPause).toBe(0)
        expect((await storage.listDocs(kbId)).docs.some(d => d.relPath === 'queued-i2.md')).toBe(false)
      } finally {
        spy.mockRestore()
      }

      // I-9：手动 syncNow 在 listAllDocs 抛错时必须透传 index-error（不再静默 resolve）。
      const listSpy = vi.spyOn(storage, 'listDocs').mockRejectedValueOnce(new Error('SQLITE_CORRUPT'))
      try {
        await expect(engine.syncNow(kbId)).rejects.toThrow(/index-error/u)
        expect(engine.getState(kbId)?.phase).toBe('index-error')
      } finally {
        listSpy.mockRestore()
      }

      // C-5：在 index-error 恢复态调用 rebuildIndex 且提交前失败（模拟 abortRebuild/commit 失败），
      // 阶段必须保持 index-error（绝不被抹成 watching），且不挂起 Watcher。
      const beginSpy = vi.spyOn(storage, 'beginRebuild').mockRejectedValueOnce(new Error('disk-full-pre-commit'))
      try {
        await expect(engine.rebuildIndex(kbId)).rejects.toThrow(/rebuild-failed/u)
        expect(engine.getState(kbId)?.phase).toBe('index-error')
        expect(engine.getState(kbId)?.watching).toBe(false)
      } finally {
        beginSpy.mockRestore()
      }

      // I-9（规格 §6.4）：损坏恢复重建完成后 rebuild_completed 必须包含中文提示语。
      await storage.closeKb(kbId)
      writeFileSync(join(kbDir, 'index.sqlite'), 'CORRUPT_HEADER')
      await engine.rebuildIndex(kbId)
      const events = await readKnowledgeEvents(kbDir)
      expect(events.some(
        e => e.kind === 'rebuild_completed' && e.summary.includes('检测到旧索引损坏，已全新重建索引并重置知识视图'),
      )).toBe(true)
      // 保持未使用路径引用消除告警（pathToFileURL 在同文件可能被后续测试引用）。
      expect(pathToFileURL(kbDir).protocol).toBe('file:')
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  })

  it('re-extracts M1-era legacy Office rows only through hashProbe or rebuildIndex (spec §6.3)', async () => {
    const root = makeSyncTempDir('kb-legacy-upgrade-')
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    const seededAt = new Date('2026-11-30T08:00:00.000Z')
    const d1Row = writeLegacySeedFile(sourceDir, 'D1.doc', generateLegacyOfficeFixture('d1-standard'), seededAt)
    const x1Row = writeLegacySeedFile(sourceDir, 'X1.xls', generateLegacyOfficeFixture('x1-biff8'), seededAt)
    const previousFingerprint = computeExtractConfigHash({ pipelineVersion: 'm1-v1' })
    expect(computeExtractConfigHash()).not.toBe(previousFingerprint)

    const kbId = 'kb-legacy-upgrade'
    const kbDir = neutralKnowledgeRootPath(profileDir, kbId)
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 20,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
      detectCloudPlaceholder: () => 'local',
    })
    try {
      // Storage Worker 的 `requireEntry` 会拒绝未打开库，必须先 openKb 再播种。
      const opened = await storage.openKb(kbId, kbDir)
      expect(opened.ok).toBe(true)
      await seedLegacyM1Row(storage, kbId, d1Row, 'doc')
      await seedLegacyM1Row(storage, kbId, x1Row, 'xls')
      const seeded = (await storage.listDocs(kbId)).docs
      expect(seeded).toHaveLength(2)
      const d1DocId = seeded.find(doc => doc.relPath === 'D1.doc')?.docId
      const x1DocId = seeded.find(doc => doc.relPath === 'X1.xls')?.docId
      expect(d1DocId).toBeTruthy()
      expect(x1DocId).toBeTruthy()

      await engine.startKb({ id: kbId, name: '升级重提库', sourceDir, autoOrganize: false, watchPaused: true, createdAt: '2026-11-30T00:00:00.000Z' })

      // (a) 常规同步：size + mtimeMs 未变，不因 m2-v1 指纹变化重提，旧行原样保留。
      const baseline = engine.getMetricsForTest(kbId).fullRechunkCount
      expect(baseline).toBe(0)
      await engine.syncNow(kbId)
      expect(engine.getMetricsForTest(kbId).fullRechunkCount).toBe(baseline)
      let docs = (await storage.listDocs(kbId)).docs
      for (const relPath of ['D1.doc', 'X1.xls']) {
        expect(docs.find(doc => doc.relPath === relPath)).toMatchObject({
          status: 'skipped',
          statusReason: 'unsupported-format',
          extractConfigHash: previousFingerprint,
        })
      }

      // (b) 仅 D1 的 mtimeMs 变化：hashProbe 发现同 sha256、不同配置指纹而完整重提。
      const bumpedMtime = new Date(seededAt.getTime() + 60_000)
      utimesSync(join(sourceDir, 'D1.doc'), bumpedMtime, bumpedMtime)
      await engine.syncNow(kbId)
      expect(engine.getMetricsForTest(kbId).fullRechunkCount).toBe(baseline + 1)
      docs = (await storage.listDocs(kbId)).docs
      expect(docs.find(doc => doc.relPath === 'D1.doc')).toMatchObject({
        docId: d1DocId,
        status: 'indexed',
        statusReason: 'legacy-doc-file-coordinates',
        extractConfigHash: computeExtractConfigHash(),
      })
      expect(await mergedChunkText(storage, kbId, d1DocId!)).toContain('D1_当前正文_UTF16LE')
      // 未动的 X1.xls 仍保留旧行（普通同步门闩不变）。
      expect(docs.find(doc => doc.relPath === 'X1.xls')).toMatchObject({
        status: 'skipped',
        statusReason: 'unsupported-format',
        extractConfigHash: previousFingerprint,
      })

      // (c) rebuildIndex 忽略元数据缓存完整重提，并保留重建前的 doc_id。
      await engine.rebuildIndex(kbId)
      docs = (await storage.listDocs(kbId)).docs
      const rebuiltX1 = docs.find(doc => doc.relPath === 'X1.xls')
      expect(rebuiltX1).toMatchObject({
        docId: x1DocId,
        status: 'indexed',
        extractConfigHash: computeExtractConfigHash(),
      })
      expect(rebuiltX1?.statusReason).toBeNull()
      expect(await mergedChunkText(storage, kbId, x1DocId!)).toContain('X1_SST_CONTINUE_中文_完整')
      expect(docs.find(doc => doc.relPath === 'D1.doc')?.docId).toBe(d1DocId)
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  }, 60_000)

  it('re-extracts config-fingerprint drift rows only on rebind, never on a normal sync (owner ruling §6.4)', async () => {
    const root = makeSyncTempDir('kb-legacy-rebind-')
    const profileDir = join(root, 'profile')
    const sourceA = join(root, 'src-a')
    const sourceB = join(root, 'src-b')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceA, { recursive: true })
    mkdirSync(sourceB, { recursive: true })
    const stampedAt = new Date('2026-11-30T09:00:00.000Z')
    const driftSource = generateLegacyOfficeFixture('d1-standard')
    const matchedSource = generateLegacyOfficeFixture('x1-biff8')
    const driftRow = writeLegacySeedFile(sourceA, 'drift.doc', driftSource, stampedAt)
    const matchedRow = writeLegacySeedFile(sourceA, 'matched.xls', matchedSource, stampedAt)
    const driftCopy = writeLegacySeedFile(sourceB, 'drift.doc', driftSource, stampedAt)
    const matchedCopy = writeLegacySeedFile(sourceB, 'matched.xls', matchedSource, stampedAt)
    // 重绑目标是字节与元数据完全相同的目录副本。
    expect(driftCopy.sha256).toBe(driftRow.sha256)
    expect(driftCopy.size).toBe(driftRow.size)
    expect(driftCopy.mtimeMs).toBe(driftRow.mtimeMs)
    expect(matchedCopy.sha256).toBe(matchedRow.sha256)
    expect(matchedCopy.size).toBe(matchedRow.size)
    expect(matchedCopy.mtimeMs).toBe(matchedRow.mtimeMs)

    const kbId = 'kb-legacy-rebind'
    const kb = {
      id: kbId,
      name: '重绑指纹库',
      sourceDir: sourceA,
      autoOrganize: false,
      watchPaused: true,
      createdAt: '2026-11-30T00:00:00.000Z',
    } as const
    const kbDir = neutralKnowledgeRootPath(profileDir, kbId)
    const previousFingerprint = computeExtractConfigHash({ pipelineVersion: 'm1-v1' })
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 20,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
      detectCloudPlaceholder: () => 'local',
    })
    const extractSpy = vi.spyOn(pool, 'extractFile')
    try {
      const opened = await storage.openKb(kbId, kbDir)
      expect(opened.ok).toBe(true)
      await seedLegacyM1Row(storage, kbId, driftRow, 'doc')
      // 已匹配当前指纹的行：重绑时必须在 planReconcile 即被排除。
      await storage.upsertDocument(kbId, {
        relPath: matchedRow.relPath,
        normPath: matchedRow.relPath,
        sha256: matchedRow.sha256,
        size: matchedRow.size,
        mtimeMs: matchedRow.mtimeMs,
        format: 'xls',
        extractMode: 'none',
        extractConfigHash: computeExtractConfigHash(),
        status: 'skipped',
        statusReason: 'legacy-xls-unsupported',
        chunks: [],
      })
      const seeded = (await storage.listDocs(kbId)).docs
      const driftDocId = seeded.find(doc => doc.relPath === 'drift.doc')?.docId
      const matchedDocId = seeded.find(doc => doc.relPath === 'matched.xls')?.docId
      expect(driftDocId).toBeTruthy()
      expect(matchedDocId).toBeTruthy()

      await engine.startKb(kb)

      // 先证明普通（非重绑）同步不重提漂移行；放在重绑之前，避免断言空转。
      const baseline = engine.getMetricsForTest(kbId).fullRechunkCount
      await engine.syncNow(kbId)
      expect(engine.getMetricsForTest(kbId).fullRechunkCount).toBe(baseline)
      let docs = (await storage.listDocs(kbId)).docs
      expect(docs.find(doc => doc.relPath === 'drift.doc')).toMatchObject({
        docId: driftDocId,
        status: 'skipped',
        statusReason: 'unsupported-format',
        extractConfigHash: previousFingerprint,
      })

      // 再重绑到字节与元数据完全相同的副本：仅配置漂移行 +1 次完整重提。
      extractSpy.mockClear()
      await engine.rebindSourceDir(kbId, sourceB, sourceB, () =>
        writeKnowledgeBases(profileDir, [{ ...kb, sourceDir: sourceB }]))
      expect(engine.getMetricsForTest(kbId).fullRechunkCount).toBe(baseline + 1)
      // 正向对照：漂移行确经 extractFile 记录（hashProbe + 完整重提共 2 次），匹配行零调用断言才非空转。
      expect(extractSpy.mock.calls.some(([, request]) => request.relPath === 'drift.doc'), 'drift.doc re-extracted via extractFile').toBe(true)
      docs = (await storage.listDocs(kbId)).docs
      expect(docs.find(doc => doc.relPath === 'drift.doc')).toMatchObject({
        docId: driftDocId,
        status: 'indexed',
        statusReason: 'legacy-doc-file-coordinates',
        extractConfigHash: computeExtractConfigHash(),
      })
      expect(await mergedChunkText(storage, kbId, driftDocId!)).toContain('D1_当前正文_UTF16LE')
      // 指纹已匹配的行未进入 prepareFile / hashProbe，计数不增、原始行不变。
      expect(extractSpy.mock.calls.filter(([, request]) => request.relPath === 'matched.xls')).toHaveLength(0)
      expect(docs.find(doc => doc.relPath === 'matched.xls')).toMatchObject({
        docId: matchedDocId,
        status: 'skipped',
        statusReason: 'legacy-xls-unsupported',
        extractConfigHash: computeExtractConfigHash(),
      })
      expect((await readKnowledgeBases(profileDir))[0]?.sourceDir).toBe(sourceB)
    } finally {
      extractSpy.mockRestore()
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  }, 60_000)

  it('re-extracts a case-only rename on rebind when the extract config hash drifted', async () => {
    const root = makeSyncTempDir('kb-legacy-case-rebind-')
    const profileDir = join(root, 'profile')
    const sourceA = join(root, 'src-a')
    const sourceB = join(root, 'src-b')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceA, { recursive: true })
    mkdirSync(sourceB, { recursive: true })
    const stampedAt = new Date('2026-11-30T09:00:00.000Z')
    const bytes = generateLegacyOfficeFixture('d1-standard')
    const seeded = writeLegacySeedFile(sourceA, 'drift.doc', bytes, stampedAt)
    const renamed = writeLegacySeedFile(sourceB, 'Drift.doc', bytes, stampedAt)
    expect(renamed.sha256).toBe(seeded.sha256)
    expect(renamed.size).toBe(seeded.size)
    expect(renamed.mtimeMs).toBe(seeded.mtimeMs)

    const kbId = 'kb-legacy-case-rebind'
    const kb = {
      id: kbId,
      name: '大小写重绑',
      sourceDir: sourceA,
      autoOrganize: false,
      watchPaused: true,
      createdAt: '2026-11-30T00:00:00.000Z',
    } as const
    const previousFingerprint = computeExtractConfigHash({ pipelineVersion: 'm1-v1' })
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 20,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
      detectCloudPlaceholder: () => 'local',
    })
    try {
      const opened = await storage.openKb(kbId, neutralKnowledgeRootPath(profileDir, kbId))
      expect(opened.ok).toBe(true)
      await seedLegacyM1Row(storage, kbId, seeded, 'doc')
      const seededDocId = (await storage.listDocs(kbId)).docs.find(doc => doc.relPath === 'drift.doc')?.docId
      expect(seededDocId).toBeTruthy()
      await engine.startKb(kb)
      engine.setCaseSensitiveForTest(kbId, false)

      await engine.rebindSourceDir(kbId, sourceB, sourceB, () =>
        writeKnowledgeBases(profileDir, [{ ...kb, sourceDir: sourceB }]))

      expect(engine.getMetricsForTest(kbId).fullRechunkCount).toBe(1)
      const docs = (await storage.listDocs(kbId)).docs
      expect(docs.find(doc => doc.relPath === 'drift.doc')).toBeUndefined()
      expect(docs.find(doc => doc.relPath === 'Drift.doc')).toMatchObject({
        docId: seededDocId,
        status: 'indexed',
        statusReason: 'legacy-doc-file-coordinates',
        extractConfigHash: computeExtractConfigHash(),
      })
      expect(docs.find(doc => doc.relPath === 'Drift.doc')?.extractConfigHash).not.toBe(previousFingerprint)
      expect(await mergedChunkText(storage, kbId, seededDocId!)).toContain('D1_当前正文_UTF16LE')
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  }, 60_000)

  // 负向回归：非重绑的纯大小写重命名不得触发配置指纹重提（caseRenames 分支 continue）。
  // 仅在大小写不敏感卷有意义；Linux 默认大小写敏感会走删除+新增，故跳过。
  it.skipIf(process.platform === 'linux')('does not re-extract a fingerprint-drift row on a case-only rename during normal sync', async () => {
    const root = makeSyncTempDir('kb-legacy-case-')
    const profileDir = join(root, 'profile')
    const sourceDir = join(root, 'src')
    mkdirSync(profileDir, { recursive: true })
    mkdirSync(sourceDir, { recursive: true })
    const stampedAt = new Date('2026-11-30T09:00:00.000Z')
    const row = writeLegacySeedFile(sourceDir, 'drift.doc', generateLegacyOfficeFixture('d1-standard'), stampedAt)
    const kbId = 'kb-legacy-case'
    const kb = {
      id: kbId,
      name: '大小写负向',
      sourceDir,
      autoOrganize: false,
      watchPaused: true,
      createdAt: '2026-11-30T00:00:00.000Z',
    } as const
    const kbDir = neutralKnowledgeRootPath(profileDir, kbId)
    const storage = createKnowledgeStorageClient()
    const pool = createExtractionPool({ maxWorkers: 1 })
    const engine = createKnowledgeSyncEngine({
      profileDir,
      storage,
      pool,
      debounceMs: 20,
      writeStableMs: 10,
      reconcileIntervalMs: 300_000,
      detectCloudPlaceholder: () => 'local',
    })
    try {
      expect((await storage.openKb(kbId, kbDir)).ok).toBe(true)
      await seedLegacyM1Row(storage, kbId, row, 'doc')
      await engine.startKb(kb)
      const baseline = engine.getMetricsForTest(kbId).fullRechunkCount
      renameSync(join(sourceDir, 'drift.doc'), join(sourceDir, 'DRIFT.doc'))
      await engine.syncNow(kbId)
      expect(engine.getMetricsForTest(kbId).fullRechunkCount).toBe(baseline)
      const docs = (await storage.listDocs(kbId)).docs
      expect(docs.find(d => d.relPath.toLowerCase() === 'drift.doc')?.extractConfigHash)
        .toBe(computeExtractConfigHash({ pipelineVersion: 'm1-v1' }))
    } finally {
      await engine.dispose()
      await pool.dispose()
      await storage.dispose(900)
    }
  }, 60_000)
})
