const REGISTRY = Symbol.for('huaanwork.childSessions')

type ChildRegistry = {
  children: Map<string, Set<string>>
}

function registry(): ChildRegistry {
  const root = globalThis as typeof globalThis & { [REGISTRY]?: ChildRegistry }
  // skills 插件和 host 是两个打包入口，模块级 Map 会被打成两份。登记表挂在进程全局上，取消才能看见已登记的子会话。
  const existing = root[REGISTRY]
  if (existing) return existing
  const created: ChildRegistry = { children: new Map() }
  root[REGISTRY] = created
  return created
}

export function registerChildSession(parentSessionId: string, childSessionId: string): void {
  const children = registry().children
  const set = children.get(parentSessionId) ?? new Set<string>()
  set.add(childSessionId)
  children.set(parentSessionId, set)
}

export function childrenOf(parentSessionId: string): readonly string[] {
  return [...(registry().children.get(parentSessionId) ?? [])]
}

/**
 * 沿 `registerChildSession` 的登记表向父级走一层。
 * 调用方传进来的子会话 id 是唯一依据,没有进程级调用槽可回落。
 */
export function parentSessionOf(childSessionId: string): string | undefined {
  for (const [parentSessionId, children] of registry().children) {
    if (children.has(childSessionId)) return parentSessionId
  }
  return undefined
}

/** 上溯默认深度上限(M1-3;规格 §9.2「深度按产品现有子代理上限」)。 */
export const SESSION_CHAIN_MAX_DEPTH = 8

/**
 * 从会话自身开始沿父链上溯,返回 `[self, parent, ..., root]`。
 *
 * `parentSessionOf` 只走一跳;检索工具与提示词需要的是根会话,不能把一次
 * `parentSessionOf` 的结果当成根(深度 2 孙代、包血缘都会少上一级)。本函数:
 * - 用 `visited` 集合防环(登记表脏数据不得变成死循环);
 * - 深度上限 `maxDepth`(默认 8),到上限即停,返回当时的最后一跳;
 * - 没有父登记时原样返回当前链,末项就是根。
 *
 * @param sessionId - 起始会话 id
 * @param maxDepth - 最多上溯的层数(不含自身)
 * @returns 至少含 `sessionId` 的链;同一 id 不重复出现
 */
export function sessionChainOf(
  sessionId: string,
  maxDepth: number = SESSION_CHAIN_MAX_DEPTH,
): readonly string[] {
  const chain = [sessionId]
  const visited = new Set(chain)
  const limit = Number.isFinite(maxDepth) ? Math.max(0, Math.trunc(maxDepth)) : SESSION_CHAIN_MAX_DEPTH
  let current = sessionId
  while (chain.length - 1 < limit) {
    const parent = parentSessionOf(current)
    if (parent === undefined || visited.has(parent)) break
    chain.push(parent)
    visited.add(parent)
    current = parent
  }
  return chain
}

/** 父会话删除后不再需要它的子会话名单;重新登记时从空表开始。 */
export function forgetChildSessions(parentSessionId: string): void {
  registry().children.delete(parentSessionId)
}

/** 子会话删除后从所有父会话名单里摘掉,避免取消时命中已经不存在的会话。 */
export function forgetChildSession(childSessionId: string): void {
  const children = registry().children
  for (const [parentSessionId, set] of children) {
    if (!set.delete(childSessionId)) continue
    if (set.size === 0) children.delete(parentSessionId)
  }
}

/** 测试缝：清空进程级子会话登记，避免跨用例残留。 */
export function resetChildSessionRegistry(): void {
  registry().children.clear()
}
