export const SKILL_DISCOVERY_SESSION_PREFIX = 'huaanwork-skill-discovery-'
export const SKILL_DISCOVERY_SESSION_ID = 'huaanwork-skill-discovery-slot'

export function isSkillDiscoverySessionId(id: string | undefined): boolean {
  return typeof id === 'string' && id.startsWith(SKILL_DISCOVERY_SESSION_PREFIX)
}

/**
 * 上游 `projectKey(cwd)` 的逐字路径编码实现（与 `huaanwork-migration/sessions.ts:99-118`
 * 及 `deepseek-harness/packages/session/session-persistence-jsonl/src/format.ts:224-244`
 * 保持逐字一致；不让 Host 生产路径反向依赖 `huaanwork-migration/`，等价性由单测断言）。
 */
export function discoveryProjectKey(cwd: string): string {
  if (cwd.length === 0) throw new Error('cannot encode an empty project path')
  let readable = ''
  let separatorRun = false
  for (let i = 0; i < cwd.length; i++) {
    const code = cwd.charCodeAt(i)
    const ch = String.fromCharCode(code)
    if (ch === '/' || ch === '\\' || ch === ':') {
      if (!separatorRun) readable += '-'
      separatorRun = true
    } else if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) {
      readable += ch
      separatorRun = false
    } else {
      readable += '~' + code.toString(16).toUpperCase().padStart(4, '0')
      separatorRun = false
    }
  }
  const slug = readable.replace(/^-+/, '') || 'root'
  return `--${slug.slice(0, 251)}--`
}
