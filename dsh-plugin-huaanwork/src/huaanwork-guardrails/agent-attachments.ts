import { KB_QUERY_TOOLS } from "../huaanwork-host/knowledge/tool-names.ts";

export type AttachmentMaps = {
  sessionHostTools: Map<string, Set<string>>;
  sessionAgentTools: Map<string, Set<string>>;
};

/**
 * 智能体包子会话可挂载的宿主工具。
 *
 * `subagent` 默认不在全局 `ALLOWED_TOOLS`(present-as),包儿童经附件重新获得模型面。
 * 包儿童附件有两个挂载点,语义不同:
 * - `skills.ts` 的 **start 包装**(旧 start 签名)按原始常量**无条件** attach,
 *   不经 allow 过滤(rc.1 下该路径 dormant);
 * - **activation 包装**与 `host.ts` 的预挂载按
 *   `agentPackageChildAttachmentNames(pkg.allow, mcpNames)` 计算(`subagent` 仅当包
 *   allow 含它才挂)——allow 过滤只发生在这一路径。
 *
 * 真正的可见性收敛在 present-as(`ALLOWED_TOOLS ∪ 附件`)与 `skills.ts` 的
 * `pkg.allow ∩ schemas` 两层 restrict 交集;`composeAgentPackageToolAllowList` 把
 * `subagent` 放进每个包的基础 allow,故正常包儿童仍可见,普通父会话不可见。
 */
export const AGENT_PACKAGE_CHILD_TOOLS = ["agent_http", "agent_skill_run", "subagent"] as const;

/**
 * 一次包回合要挂到子会话的工具名:允许名单启用的运行时工具 + 挂载返回的 MCP 名。
 *
 * `host.ts` 在 activation 之前按预留子会话 id 预先挂载,`skills.ts` 的包装在
 * activation 之后按子会话 id 再挂一次;两处必须算出同一份名单,否则安全网要么补上
 * 本回合未开放的工具,要么漏掉首条请求已需要的 MCP 名。
 *
 * @param allow - `composeAgentPackageToolAllowList` 的结果
 * @param mcpNames - MCP 挂载返回的工具名
 * @returns 去重后的挂载名单
 */
export function agentPackageChildAttachmentNames(
  allow: readonly string[],
  mcpNames: readonly string[] = [],
): string[] {
  const enabled = AGENT_PACKAGE_CHILD_TOOLS.filter((name) => allow.includes(name))
  // M1-3:知识库只读工具只在本回合 allow 已并入 KB_QUERY_TOOLS 时随附件挂载;
  // 无库回合的 allow 不含它们,包儿童不会因此获得检索面。
  const knowledge = KB_QUERY_TOOLS.filter((name) => allow.includes(name))
  return [...new Set<string>([...enabled, ...knowledge, ...mcpNames])]
}

export function emptyAttachments(): AttachmentMaps {
  return {
    sessionHostTools: new Map(),
    sessionAgentTools: new Map(),
  };
}

export function attachHostTool(maps: AttachmentMaps, sessionId: string, name: string): void {
  let set = maps.sessionHostTools.get(sessionId);
  if (!set) {
    set = new Set();
    maps.sessionHostTools.set(sessionId, set);
  }
  set.add(name);
}

export function detachHostTool(maps: AttachmentMaps, sessionId: string, name: string): void {
  const set = maps.sessionHostTools.get(sessionId);
  if (!set) return;
  set.delete(name);
  if (set.size === 0) {
    maps.sessionHostTools.delete(sessionId);
  }
}

export function attachAgentTools(maps: AttachmentMaps, sessionId: string, names: readonly string[]): void {
  let set = maps.sessionAgentTools.get(sessionId);
  if (!set) {
    set = new Set();
    maps.sessionAgentTools.set(sessionId, set);
  }
  for (const name of names) {
    set.add(name);
  }
}

export function detachAgentTools(maps: AttachmentMaps, sessionId: string, names: readonly string[]): void {
  const set = maps.sessionAgentTools.get(sessionId);
  if (!set) return;
  for (const name of names) {
    set.delete(name);
  }
  if (set.size === 0) {
    maps.sessionAgentTools.delete(sessionId);
  }
}

export function isHostAttached(maps: AttachmentMaps | undefined, sessionId: string | undefined, toolName: string): boolean {
  if (!maps || !sessionId || !toolName) return false;
  return maps.sessionHostTools.get(sessionId)?.has(toolName) === true;
}

export function isMcpAttached(maps: AttachmentMaps | undefined, sessionId: string | undefined, executionName: string): boolean {
  if (!maps || !sessionId || !executionName) return false;
  return maps.sessionAgentTools.get(sessionId)?.has(executionName) === true;
}

/**
 * 本地智能体包工具(agent_propose/agent_commit/agent_skill_run/agent_http)是否已挂到
 * 该会话。与 MCP 共用 `sessionAgentTools` 附件表;policy 用它给 default 分支补
 * `attached`。present-as 直接读 `sessionAgentTools`,不走本函数。
 */
export function isAgentToolAttached(maps: AttachmentMaps | undefined, sessionId: string | undefined, toolName: string): boolean {
  return isMcpAttached(maps, sessionId, toolName);
}

const attachmentCleanups = new WeakMap<AttachmentMaps, Set<(sessionId: string) => void>>();

/**
 * 登记随会话释放触发的清理回调（挂在同一 AttachmentMaps 弱键上，不改其公开字段）。
 */
export function registerAttachmentCleanup(
  maps: AttachmentMaps | undefined,
  cleanup: (sessionId: string) => void,
): () => void {
  if (!maps) return () => undefined;
  let listeners = attachmentCleanups.get(maps);
  if (!listeners) {
    listeners = new Set();
    attachmentCleanups.set(maps, listeners);
  }
  listeners.add(cleanup);
  return () => {
    const current = attachmentCleanups.get(maps);
    if (!current) return;
    current.delete(cleanup);
    if (current.size === 0) attachmentCleanups.delete(maps);
  };
}

/**
 * 绑定「commit 后的待解绑 callId 表」与会话释放事件：删除或重置同一 sessionId
 * （如稳定通道 `work-1`）时丢弃该会话尚未到达 `tools/result` 的挂起项。
 */
export function trackSessionPendingDetach(
  maps: AttachmentMaps | undefined,
  pendingDetach: Map<string, string>,
): () => void {
  return registerAttachmentCleanup(maps, (sessionId) => {
    for (const [callId, ownerSessionId] of pendingDetach) {
      if (ownerSessionId === sessionId) pendingDetach.delete(callId);
    }
  });
}

/** 会话运行态释放时调用，清理随附件表登记的在途 pending 状态。 */
export function releaseAttachmentPending(maps: AttachmentMaps | undefined, sessionId: string): void {
  if (!maps || !sessionId) return;
  const listeners = attachmentCleanups.get(maps);
  if (!listeners) return;
  for (const cleanup of [...listeners]) cleanup(sessionId);
}
