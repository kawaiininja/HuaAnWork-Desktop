/**
 * OS 观察 Worker 入口的包根无关路径解析。
 *
 * 纯 Node 模块（严禁导入 `'electron'`），供 Electron Main 的 `utilityProcess.fork`
 * 与无头测试（如 `tests/package.spec.ts`）安全复用。调用方最终无论被 tsdown 打包进
 * `lib/electron-runtime.js`、拆分到 `lib/chunks/*.js`，还是直接位于 `src/os-observer/`，
 * 都向上定位最近的 `package.json` 包根并返回固定的字符串产物路径。
 */

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 向上查找包根的最大层数。 */
const MAX_PACKAGE_ROOT_WALK_DEPTH = 12

function findPackageRoot(fromDir: string): string {
  let current = fromDir
  for (let depth = 0; depth < MAX_PACKAGE_ROOT_WALK_DEPTH; depth += 1) {
    if (existsSync(join(current, 'package.json'))) return current
    const parent = dirname(current)
    if (parent === current) break
    current = parent
  }
  throw new Error(`resolveOsObserverWorkerPath: could not locate package.json above ${fromDir}`)
}

/**
 * 解析 OS 观察独立 utilityProcess 入口字符串路径（Electron `utilityProcess.fork` 只收 string）。
 *
 * @param fromUrl - 调用方模块的 URL（缺省为本模块的 `import.meta.url`），兼容传入文件系统路径。
 * @returns `<pkgRoot>/lib/os-observer/os-observer-worker.js`。
 */
export function resolveOsObserverWorkerPath(fromUrl: string = import.meta.url): string {
  const callerPath = fromUrl.startsWith('file:') ? fileURLToPath(fromUrl) : fromUrl
  const pkgRoot = findPackageRoot(dirname(callerPath))
  return join(pkgRoot, 'lib', 'os-observer', 'os-observer-worker.js')
}
