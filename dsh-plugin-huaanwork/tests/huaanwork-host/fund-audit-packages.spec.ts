/**
 * Task 3: four fund audit agent packages — strict manifests, bounded public
 * tool names, unsigned file-set/size gates, generated MCP servers, and
 * executable persona/skill contracts. Built-in `typo-check` stays byte-identical.
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseAgentPackageManifest, readUnsignedPackageFiles } from '@huaanwork/agent-package-format'
import { validateAgentPackageFiles } from '@huaanwork/agent-package-format/digest'
import { composeAgentPackagePersona } from '../../src/huaanwork-host/agent-package/runtime.ts'
import { MAX_PERSONA_BYTES, MAX_SKILL_BYTES } from '../../src/huaanwork-host/agent-package/store.ts'

const PACKAGES = 'agent-packages'

// `bridge-core.mjs` is an untyped ESM script; a typed dynamic import keeps the
// spec on the same frozen PACKAGE_TOOLS map the bridge itself enforces.
const { PACKAGE_TOOLS } = (await import('../../scripts/fund-audit/bridge-core.mjs?packages-spec=' + Date.now())) as {
  PACKAGE_TOOLS: Readonly<Record<string, readonly string[]>>
}

const PACKAGE_SPECS = {
  'fund-recon': { displayName: '定期报告勾稽专员', draftId: '00000000-0000-4000-8000-000000000201' },
  'fund-compliance': { displayName: '定期报告合规审校', draftId: '00000000-0000-4000-8000-000000000202' },
  'fund-typo': { displayName: '定期报告错别字检测', draftId: '00000000-0000-4000-8000-000000000203' },
  'fund-reviewer': { displayName: '定期报告终审质检', draftId: '00000000-0000-4000-8000-000000000204' },
} as const

const EXPECTED_MAX_PUBLIC_NAME_LENGTH: Record<string, number> = {
  'fund-recon': 45,
  'fund-compliance': 50,
  'fund-typo': 43,
  'fund-reviewer': 51,
}

const EXPECTED_FILES: Record<string, readonly string[]> = {
  'fund-recon': ['agent.json', 'persona.md', 'skill/SKILL.md', 'tools/mcp/server.mjs'],
  'fund-compliance': ['agent.json', 'persona.md', 'skill/SKILL.md', 'tools/mcp/server.mjs'],
  'fund-typo': ['RULES_SYNC.md', 'agent.json', 'persona.md', 'skill/SKILL.md', 'tools/mcp/server.mjs'],
  'fund-reviewer': ['agent.json', 'persona.md', 'skill/SKILL.md', 'tools/mcp/server.mjs'],
}

const CONTENT_CONSUMERS = ['fund-compliance', 'fund-typo', 'fund-reviewer'] as const

const REVIEWER_403_SENTENCE =
  '当前账号未开通工作台回写权限，已跳过回写，请联系管理员为复核账号签发写回 Key'

const SHARED_PAGINATION_CONTRACT = [
  '**24,576 UTF-8 字节包络**',
  '出参 `next_offset` 非 `null` 就表示正文未读完',
  '必须携带上一次返回的 `next_offset` 作为 `offset` 继续调用',
  '**直至 `next_offset === null` 才算读完该章节集合，未读完不得下结论、不得声称已审校该章节**',
  '`offset` 是 `unicode_codepoint` 计数不是字节',
  '须如实告知用户「目录不完整」',
  '一批 25,000 字需累积约 3 次翻页结果',
  '不得把 25,000 字当成单次工具调用的返回量',
]

const TOC_CONSUMERS = ['fund-compliance', 'fund-typo'] as const

// 挂载目录工具的包。fund-reviewer 的输出契约是终审 envelope，不属于 TOC_CONSUMERS。
const TOC_MOUNTED = ['fund-compliance', 'fund-typo', 'fund-reviewer'] as const

const MULTI_ISSUE_OUTPUT_CONTRACT = [
  '只输出 JSON，不输出 Markdown 代码围栏',
  '"report_id": "服务端报告 ID"',
  '"scanned_section_ids": ["已读到 next_offset === null 的章节 ID"]',
  '"toc_truncated": false',
  '"issues": [',
  '"section_id": "命中的章节 ID"',
  '"severity": "danger|warning|info"',
  '"title": "问题标题"',
  '"quote": "章节原文连续句段"',
  '"original": "需要替换的原文',
  '"suggestion": "修改建议"',
  '"description": "判定依据"',
  '"confidence": 0.0',
  '"notes":',
]

const REVIEWER_OUTPUT_CONTRACT = [
  '输出终审 JSON，不输出 Markdown 代码围栏：',
  '"report_id": "服务端报告 ID"',
  '"workbench_url": "服务端返回的绝对 HTTP(S) URL 或 null"',
  '"summary": {',
  '"ufa_status":',
  '"deduped_banned_word_count": 0',
  '"issues": [',
  '"issue_source": "huaanwork_compliance|huaanwork_typo"',
  '"workbench_issue_url": "服务端返回的绝对 HTTP(S) URL 或 null"',
  '"writeback": {',
  '"status": "completed|skipped_no_permission"',
  '"notice":',
  '"results": {',
  '"huaanwork_compliance": {',
  '"huaanwork_typo": {',
  '"eliminated_explanations": []',
  '"preserved_stale": 0',
  '`preserved_stale` 非 0 时逐条说明',
  '"rejected": []',
  '[VERDICT: PASS]',
  '[VERDICT: REVISE]',
  'parseReviewVerdict',
]

const RECON_STANDALONE_JSON =
  '{"report_id":"服务端 ID","task_id":"任务 ID","ufa_summary":{"available":true,"rules_total":0,"rules_passed":0,"rules_failed":0,"rules_skipped":0},"banned_word_issues":[],"triage":[{"issue_id":"问题 ID","root_cause":"五类之一","evidence":[],"missing":[]}]}'

function personaOf(slug: string): string {
  return readFileSync(join(PACKAGES, slug, 'persona.md'), 'utf8')
}

function skillOf(slug: string): string {
  return readFileSync(join(PACKAGES, slug, 'skill', 'SKILL.md'), 'utf8')
}

function syncOf(): string {
  return readFileSync(join(PACKAGES, 'fund-typo', 'RULES_SYNC.md'), 'utf8')
}

function directoryDigest(root: string): string {
  const hash = createHash('sha256')
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name))
    .sort()
  for (const file of files) {
    hash.update(relative(root, file).split(sep).join('/'))
    hash.update(Buffer.from([0]))
    hash.update(readFileSync(file))
    hash.update(Buffer.from([0]))
  }
  return hash.digest('hex')
}

describe('fund audit agent packages', () => {
  it.each(Object.entries(PACKAGE_TOOLS))('%s has strict manifest and bounded public names', async (slug, tools) => {
    const manifest = JSON.parse(readFileSync(join(PACKAGES, slug, 'agent.json'), 'utf8'))
    expect(parseAgentPackageManifest(manifest).ok).toBe(true)
    expect(manifest.tools).toEqual({ mode: 'mcp', mcp: { entry: 'tools/mcp/server.mjs' } })
    expect(manifest.allowSkills).toEqual([])
    // 团队路径公开名 = mcp__(5) + serverName + __(2) + rawName，
    // serverName = slug.slice(0,22) + __(2) + childId 前 8 位 → 固定开销 17
    const lengths = tools.map(rawName => 17 + slug.length + rawName.length)
    for (const length of lengths) expect(length).toBeLessThanOrEqual(64)
    expect(Math.max(...lengths)).toBeLessThanOrEqual(51)
  })

  it('keeps built-in typo-check unchanged and adapts fund-typo safety contracts', () => {
    expect(directoryDigest('agent-packages/typo-check')).toBe('4e2db2301f1daf782808be96b224bae66b934281c787580389fc90dbea7db353')
    const skill = readFileSync('agent-packages/fund-typo/skill/SKILL.md', 'utf8')
    for (const rule of ['1', '2', '3', '4', '5', '6a', '8']) expect(skill).toContain(`### 类别 ${rule}：`)
    expect(skill).toContain('### 类别 5：专名前后不一致')
    expect(skill).not.toContain('### 类别 7')
    expect(skill).not.toContain('### 类别 6b')
    expect(skill).toContain('15–40')
    expect(skill).toContain('ask')
    expect(skill).toContain('smart/full')
  })

  it.each(Object.entries(PACKAGE_SPECS))('%s manifest uses exact approved values and whitelisted fields', (slug, spec) => {
    const raw = JSON.parse(readFileSync(join(PACKAGES, slug, 'agent.json'), 'utf8'))
    expect(Object.keys(raw).sort()).toEqual([
      'allowSkills',
      'createdAt',
      'description',
      'displayName',
      'draftId',
      'persona',
      'schemaVersion',
      'skill',
      'slug',
      'tools',
      'updatedAt',
      'version',
    ])
    const parsed = parseAgentPackageManifest(raw)
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.manifest.slug).toBe(slug)
    expect(parsed.manifest.displayName).toBe(spec.displayName)
    expect(parsed.manifest.version).toBe('1.0.0')
    expect(parsed.manifest.draftId).toBe(spec.draftId)
    expect(parsed.manifest.createdAt).toBe('2026-12-13T00:00:00.000Z')
    expect(parsed.manifest.updatedAt).toBe('2026-12-13T00:00:00.000Z')
    expect(parsed.manifest.persona).toBe('persona.md')
    expect(parsed.manifest.skill?.entry).toBe('skill/SKILL.md')
    expect(parsed.manifest.skill?.summary.length).toBeGreaterThan(0)
    expect(parsed.manifest.description).toContain(`@${slug}`)
    expect(parsed.manifest.tools).toEqual({ mode: 'mcp', mcp: { entry: 'tools/mcp/server.mjs' } })
    expect(parsed.manifest.allowSkills).toEqual([])
  })

  it('computes exact team-path public tool name bounds with global max 51', () => {
    const maxima = Object.entries(PACKAGE_TOOLS).map(([slug, tools]) => {
      const lengths = tools.map(rawName => 17 + slug.length + rawName.length)
      const max = Math.max(...lengths)
      expect(max).toBe(EXPECTED_MAX_PUBLIC_NAME_LENGTH[slug])
      expect(max).toBeLessThanOrEqual(64)
      return max
    })
    expect(Math.max(...maxima)).toBe(51)
  })

  it.each(Object.entries(EXPECTED_FILES))('%s passes unsigned file-set validation and size budgets', async (slug, expectedPaths) => {
    const dir = join(PACKAGES, slug)
    const files = readUnsignedPackageFiles(dir)
    expect(files.map(file => file.path).sort()).toEqual([...expectedPaths].sort())
    const manifest = validateAgentPackageFiles(files)
    expect(manifest.slug).toBe(slug)
    const byPath = new Map(files.map(file => [file.path, file.data] as const))
    const persona = byPath.get('persona.md')
    const skill = byPath.get('skill/SKILL.md')
    const server = byPath.get('tools/mcp/server.mjs')
    expect(persona).toBeDefined()
    expect(skill).toBeDefined()
    expect(server).toBeDefined()
    expect(MAX_PERSONA_BYTES).toBe(32 * 1024)
    expect(MAX_SKILL_BYTES).toBe(32 * 1024)
    expect(persona!.byteLength).toBeLessThanOrEqual(MAX_PERSONA_BYTES)
    expect(skill!.byteLength).toBeLessThanOrEqual(MAX_SKILL_BYTES)
    expect(server!.byteLength).toBeLessThan(25 * 1024)
    const composed = await composeAgentPackagePersona(dir, manifest, join(PACKAGES, '.profile-fixture'))
    expect(Buffer.byteLength(composed, 'utf8')).toBeLessThanOrEqual(64 * 1024)
  })

  it('ships four byte-identical generated MCP servers below 25 KiB', () => {
    const core = readFileSync(join('scripts', 'fund-audit', 'bridge-core.mjs'))
    expect(core.byteLength).toBeLessThan(25 * 1024)
    const coreHash = createHash('sha256').update(core).digest('hex')
    const hashes = Object.keys(PACKAGE_SPECS).map(slug => {
      const server = readFileSync(join(PACKAGES, slug, 'tools', 'mcp', 'server.mjs'))
      expect(server.byteLength).toBeLessThan(25 * 1024)
      const hash = createHash('sha256').update(server).digest('hex')
      expect(hash).toBe(coreHash)
      return hash
    })
    expect(new Set(hashes).size).toBe(1)
  })

  it.each(Object.keys(PACKAGE_SPECS))('%s declares slug-scoped skill frontmatter', slug => {
    expect(skillOf(slug)).toMatch(new RegExp(`^---\\nname: ${slug}\\n`))
    expect(skillOf(slug)).toMatch(/\ndescription: .+\n---\n/)
    expect(personaOf(slug).trim().length).toBeGreaterThan(0)
  })

  it('writes credential and tier boundaries into every persona', () => {
    for (const slug of Object.keys(PACKAGE_SPECS)) {
      const persona = personaOf(slug)
      for (const literal of [
        '不得访问 `{profileDir}`',
        '不得运行安装器',
        '不得读取/打印 `fund-audit-*.json`',
        '生产推荐 `ask` 档',
        '提示词不是安全边界',
        '`smart/full` 风险消失',
      ]) expect(persona).toContain(literal)
    }
  })

  it('writes the verbatim pagination hard constraint into the three content-consuming personas', () => {
    for (const slug of CONTENT_CONSUMERS) {
      const persona = personaOf(slug)
      expect(persona).toContain('`get_sections_text` 单次调用受服务端')
      for (const literal of SHARED_PAGINATION_CONTRACT) expect(persona).toContain(literal)
      expect(persona).toContain('next_offset')
      expect(persona).toContain('24,576')
    }
    for (const slug of TOC_MOUNTED) {
      expect(personaOf(slug)).toContain('`get_sections_toc` 的 `truncated === true` 表示目录本身被按条收缩、不完整，且**目录没有续页游标**')
    }
    expect(personaOf('fund-typo')).toContain('maxDepth')
    expect(personaOf('fund-compliance')).toContain('kb_search')
    const reviewer = personaOf('fund-reviewer')
    expect(reviewer).toContain('scanned_section_ids')
    expect(reviewer).toContain('已消除')
    expect(reviewer).toContain('toc_truncated === true')
    expect(reviewer).toContain('get_sections_toc')
  })

  it('repeats the pagination contract in the three content-consuming skills and mounts get_sections_toc on fund-reviewer', () => {
    for (const slug of CONTENT_CONSUMERS) {
      const skill = skillOf(slug)
      for (const literal of ['get_sections_text', 'next_offset', '24,576', 'unicode_codepoint', '目录不完整']) {
        expect(skill).toContain(literal)
      }
    }
    for (const slug of TOC_MOUNTED) {
      expect(skillOf(slug)).toContain('get_sections_toc')
    }
    expect(skillOf('fund-reviewer')).toContain('toc_truncated === true')
    expect(skillOf('fund-reviewer')).toContain('get_sections_toc')
  })

  it('embeds multi-issue and final-review JSON envelope contracts in the three text-audit prompts', () => {
    for (const slug of TOC_CONSUMERS) {
      const expectedCategory = slug === 'fund-compliance' ? '"category": "表述合规"' : '"category": "错别字"'
      for (const text of [personaOf(slug), skillOf(slug)]) {
        for (const literal of MULTI_ISSUE_OUTPUT_CONTRACT) expect(text).toContain(literal)
        expect(text).toContain(expectedCategory)
        expect(text).toContain('"issues": []')
      }
    }
    for (const text of [personaOf('fund-reviewer'), skillOf('fund-reviewer')]) {
      for (const literal of REVIEWER_OUTPUT_CONTRACT) expect(text).toContain(literal)
    }
  })

  it('pins recon root-cause, evidence, UFA availability, and standalone JSON contracts', () => {
    for (const text of [personaOf('fund-recon'), skillOf('fund-recon')]) {
      for (const rootCause of ['公式错误', '提取程序疑似 bug', '数据真实差异', '规则配置问题', '无法判定']) {
        expect(text).toContain(rootCause)
      }
      for (const literal of [
        'upload_and_audit',
        'trigger_audit',
        'get_audit_status',
        'list_reports',
        'get_report_summary',
        'get_ufa_summary',
        'query_audit_issues',
        'get_evidence_pack',
        'issue_id',
        'rule_code',
        'INVALID_REQUEST',
        'EVIDENCE_NOT_FOUND',
        'available',
        '无 UFA 运行',
        'banned_word_issues',
        'triage',
        'root_cause',
      ]) expect(text).toContain(literal)
    }
    const persona = personaOf('fund-recon')
    expect(persona).toContain('422')
    expect(persona).toContain('404')
    expect(persona).toContain(RECON_STANDALONE_JSON)
    expect(persona).not.toContain('"quote"')
    expect(persona).not.toContain('"original"')
    expect(skillOf('fund-recon')).toContain(RECON_STANDALONE_JSON)
  })

  it('pins compliance five dimensions, table_heavy skip, quote gate, and KB fallback', () => {
    for (const text of [personaOf('fund-compliance'), skillOf('fund-compliance')]) {
      for (const literal of [
        '合规性',
        '严谨性',
        '一致性',
        '完整性',
        '明确性',
        'table_heavy',
        'get_sections_toc',
        'get_sections_text',
        'get_report_summary',
        'query_audit_issues',
        'next_offset',
        '24,576',
        '25,000',
        '≥8',
        'kb_search',
        'KB_QUERY_TOOLS',
        '未挂载法规库，仅按通用规范判断',
      ]) expect(text).toContain(literal)
    }
  })

  it('adapts fund-typo to report_id pagination while keeping local DOCX as smart/full fallback', () => {
    const persona = personaOf('fund-typo')
    const skill = skillOf('fund-typo')
    for (const text of [persona, skill]) {
      for (const literal of [
        'report_id',
        'get_sections_toc',
        'get_sections_text',
        'next_offset',
        '24,576',
        '15–40',
        'ask',
        'smart/full',
        'maxDepth',
        '深度不足',
      ]) expect(text).toContain(literal)
    }
    expect(persona).toContain('subagent.maxDepth')
    for (const literal of [
      'textutil',
      'pwsh -EncodedCommand',
      'System.IO.Compression',
      '档位降级（R9）',
      '深度降级（R8）',
      '明确不报',
      '两可词',
      '双盲',
      '仲裁',
      '未发现确定错误',
      '单条简单命令',
    ]) expect(skill).toContain(literal)
  })

  it('makes the dual-blind lanes text-only reviewers fed inline by the member session', () => {
    const persona = personaOf('fund-typo')
    const skill = skillOf('fund-typo')
    for (const literal of [
      '主会话已翻页读全的目标章节正文（逐字内联）',
      'lane 是纯文本审查员',
      '不得调用任何 MCP 工具',
      '不得自行派 subagent',
      '正文不足',
    ]) expect(skill).toContain(literal)
    expect(skill).not.toContain('或本地 txt 路径')
    expect(skill).toContain('主会话必须读到 `next_offset === null` 后才把正文内联交给双 lane')
    for (const literal of [
      '再把正文逐字内联交给双 lane',
      'lane 不挂 MCP 工具',
    ]) expect(persona).toContain(literal)
    expect(persona).not.toContain('双 lane 各自都必须读到')
  })

  it('keeps RULES_SYNC.md as the manual parity checklist with source anchors and alignment dates', () => {
    const sync = syncOf()
    for (const literal of [
      '### 类别 1：',
      '### 类别 2：',
      '### 类别 3：',
      '### 类别 4：',
      '### 类别 5：',
      '### 类别 6a：',
      '### 类别 8：',
      '明确不报',
      '两可词',
      'lane',
      'R8',
      'R9',
      'pwsh -EncodedCommand',
      'System.IO.Compression',
      'agent-packages/typo-check/skill/SKILL.md',
      '人工对齐日期',
    ]) expect(sync).toContain(literal)
    expect(sync).toMatch(/\d{4}-\d{2}-\d{2}/)
  })

  it('keeps reviewer write-back degradation, dedupe, and elimination contracts explicit', () => {
    for (const text of [personaOf('fund-reviewer'), skillOf('fund-reviewer')]) {
      for (const literal of [
        'next_offset',
        '24,576',
        'scanned_section_ids',
        '已消除',
        '禁用词：',
        'huaanwork_compliance',
        'huaanwork_typo',
        'write_external_issues',
        'sync_mode',
        'agent_run_ref',
        'preserved_handled',
        'eliminated',
        'rejected',
        REVIEWER_403_SENTENCE,
      ]) expect(text).toContain(literal)
    }
    const persona = personaOf('fund-reviewer')
    expect(persona).toContain('result_aggregator.py')
    expect(persona).toContain('text_banned_word_hits.py')
  })

  it('attributes reviewer credential loading to the MCP bridge outside the sandbox, not the agent', () => {
    const skill = skillOf('fund-reviewer')
    expect(skill).toContain('写回凭证由 MCP 桥接进程在沙箱外读取')
    expect(skill).toContain('reviewer 优先 `{profileDir}/fund-audit-reviewer.json`')
    expect(skill).toContain('缺失回退 `fund-audit-client.json`')
    expect(skill).toContain('智能体不得访问 `{profileDir}`')
    expect(skill).toContain('不得读取/打印任何 `fund-audit-*.json`')
    // Regression guard: the composed skill must never instruct the reviewer
    // agent itself to read credential files from {profileDir}.
    expect(skill).not.toContain('`fund-reviewer` 优先读取')
    expect(skill).not.toMatch(/`fund-reviewer`\s*(?:优先)?读取\s*`?\{profileDir\}/)
  })
})
