# Fund-report Phase 2 验收执行 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 Phase 2 证据档里五类 `BLOCKED`/`PENDING` 验收场景（M2 离线签名、真机全链、GUI 注册与 `trigger=schedule`、KB 语料挂载、`.ps1` 真跑）在操作者已裁定范围内真实执行并取证，不能执行的部分按既有豁免口径如实登记。

**Architecture:** 三条独立轨道。轨道 A（本机可全自动）：装 pwsh 跑 3 条 PowerShell 行为用例；补 m2-acceptance 的两个 holder；新增四包隔离签名脚本并执行。轨道 B（需起服务与 GUI）：后端独立库 + 自签 TLS 8443 + zero_llm，双 Scoped Key，`DSH_HOME` 隔离 profile，既有外部模型，临时构建 GUI 跑主链与 51 分钟调度窗口。轨道 C（收尾）：证据回写、Owner 裁定与 Windows 豁免登记。核心运行时与 `deepseek-harness` 子模块全程零改动。

**Tech Stack:** Node 22 + `--experimental-transform-types`、Yarn 4.18.0 via Corepack、Vitest 4、PowerShell 7.7.1（brew formula）、FastAPI + uvicorn 0.51.0（TLS）、PostgreSQL 16 / Redis 7（docker）、Ed25519 离线签名（`@huaanwork/catalog-signing`）。

**Spec:** [`2026-12-13-fund-report-phase2-huaanwork-packages.md`](./2026-12-13-fund-report-phase2-huaanwork-packages.md) Task 6 Step 2/3 与「Phase 2 完成判据」；判决基线 [`2026-12-19-fund-report-phase2-code-review.md`](./2026-12-19-fund-report-phase2-code-review.md) §十二；现状 [`../../evidence/fund-report-phase2.md`](../../evidence/fund-report-phase2.md)。

## Global Constraints

以下逐字来自规格，每个 Task 的要求都隐含包含本节：

- 只新增 `dsh-plugin-huaanwork/{agent-packages,scripts,skills,templates,tests}` 内文件及验收证据；不得复用拒绝 `tools.mode="mcp"` 的 `seed-agent-packages.mjs`，不得修改内置 6 项 `templates/automations.json`。
- `deepseek-harness/` 是 pinned upstream 子模块，**永不从桌面功能分支编辑其内文件**。
- MCP 工具结果 ≤24,576 UTF-8 字节；单次远端默认 30s、上限 45s；握手验收 <1s。
- 工作区不得为 `$HOME` 或用户目录根；生产推荐 `ask` 档。
- 真 PG 专项测试只用 `phase1b_acceptance` 库，严禁拿 dev `auditdb` 当 `TEST_PG_DATABASE_URL`；容器用后 `docker stop` 恢复。
- 任何未执行的真实 GUI/Windows/第二台机器项标 `PENDING` 或 `BLOCKED`，**不得把 Vitest 当真机通过**。
- 证据文件不得含真实 apiKey、私钥、profile 内容、模型响应敏感内容、测试 DOCX 或构建缓存。

### Owner 裁定（2026-12-19，本计划专属，优先于规格默认口径）

| 编号 | 裁定 | 影响 |
| --- | --- | --- |
| **R1** | 批准本机隔离 M2 签名（不碰生产凭据）；允许改 `m2-acceptance` 注入两个 holder + 新增四包播种/提交脚本；接受「隔离 PASS ≠ 生产上架验收」写入证据档 | Task 2/3 获写权限；Task 3 结论必须带此口径 |
| **R2** | 批准 `brew install powershell`（系统级安装） | Task 1 前置 |
| **R3** | 真机全链用 HuaAnWork 测试环境**既有模型**（`api.deepseek.com` / `api.kimi.ai`，外部），测试文件用 `test folder/` 下**真实季报**。**显式 override 规格第 31 行「不得把真实报告发送到外部服务」**，Owner 知情承担 | Task 4/6 出网内容为真实报告正文；必须在证据档与本计划登记为显式 override，不得写成「符合第 31 行」 |
| **R4** | 50 条运行窗口**等 51 分钟拿真 `trigger=schedule`**，不用 51 次手点替代 | Task 7 为长耗时项 |
| **R5** | **无 Windows 机器**，按 M2 既有豁免口径登记（Windows GHA 替代第二台消费者机器） | Task 1/9：Windows ACL、`$IsWindows` 真分支、X1 CRLF、跨机验收一律维持未验证，**不得声称跨机通过** |
| **R6** | KB 语料用本机 `memory/confirmed` **现有 2 条**（审文角色画像、勾稽口径），非法规条文 | Task 8：「`fund-compliance` 能 `kb_search` 命中**法规条文**」判据**不成立**，须登记为空转；链路本身可验 |
| **R7** | T6/T7 的 GUI 步骤**走 CDP 同源等价路径**（连真实渲染进程后调产品自身路由），不由操作者手点 | Task 7/8：宿主仍自己写 `id`/`createdAt`/`nextRunAt`，机制等价；但**判据字面「由操作者在 GUI 注册」未被满足**，证据必须写成「CDP 同源等价路径注册」并登记为显式偏离，**不得写成人点 GUI 通过** |

### 已探明的本机事实（2026-12-19 实测，执行前复核）

- macOS 27.0.1 / arm64；Node v22.23.2；corepack 0.34.6；根与插件 `node_modules` 已装；子模块已初始化 `1600d8a1e1`；docker 在；`brew` 在。
- `test folder/` 9 份真实季报（基金 007213 华安安平），**0 个 `Heading` 样式但有 49 个 `XBRLTitle1/2/3`**，后端 `docx_parser.py:186` 识别 `XBRLTitle` ⇒ 章节可切。
- 9 份正文总量 **17,244–20,339 字节，全部 < 24,576** ⇒ **翻页不会发生**，Step 3 第 8 项必须另造合成多页报告（Task 5）。
- `~/.huaanwork/profiles/desktop/huaanwork-settings.json` 含两个外部模型与 `allow_network: true`。**真实 key 只运行时读取，禁止写入任何文件、日志、报告或提交。**
- 仓库有一处**上一会话遗留的未提交改动**：`docs/superpowers/plans/2026-12-19-fund-report-phase2-code-review.md`（§十二，+63/−1）。**本计划任何提交都不得纳入它**，只显式暂存本计划产物。

---

## File Structure

| 文件 | 责任 | 动作 |
| --- | --- | --- |
| `dsh-plugin-huaanwork/scripts/huaanwork-agent-package-m2-acceptance.mjs` | 既有 M2 双 profile 探针；补两个 dispatch holder | Modify（`:550-559` ctx + 导入） |
| `dsh-plugin-huaanwork/scripts/fund-audit/m2-sign-fund-audit-packages.mjs` | 四包隔离签名上架：一次性 keyring、隔离 catalog、播种、提交、review/approve、consumer 安装验签、digest 比对 | Create |
| `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-m2-signing.spec.ts` | 上脚本的定向测试（四组独立回执、digest 相等、keyId 匹配、不触生产路径） | Create |
| `dsh-plugin-huaanwork/scripts/fund-audit/make-multipage-fixture.mjs` | 造 >24,576 字节多章合成 DOCX（XBRLTitle 样式、末页纯正文、植禁用词） | Create |
| `docs/evidence/fund-report-phase2.md` | 追加 §7 验收执行记录（§0–§6 原文冻结不改写） | Modify（纯追加） |
| `AGENTS.md` | 债表：holder 债关闭、Windows 豁免、R3 override、R6 空转、两条文档 Nit | Modify |

产物目录一律 `mktemp -d` 隔离，不落仓库；合成 DOCX 落临时工作区，**不进提交**。

---

## Task 1: PowerShell 真跑与 X1 处置

**Files:**
- Modify: `docs/evidence/fund-report-phase2.md`（Task 9 统一追加，本 Task 只产出回执文件）
- 回执：`docs/evidence/receipts/phase2-pwsh-2026-12-19.txt`

**Interfaces:**
- Consumes: R2 批准的 `brew install powershell`（已在后台执行）。
- Produces: 3 条 PowerShell 用例的真实退出码与计数，供 Task 9 引用；X1 维持开放的结论。

- [ ] **Step 1: 确认 pwsh 就绪**

```bash
command -v pwsh && pwsh -NoLogo -Command '$PSVersionTable.PSVersion.ToString()'
```

Expected: 输出 `/opt/homebrew/bin/pwsh`（或等价 PATH）与 `7.7.1`。若 brew 安装失败，**停止本 Task 并如实记 BLOCKED**，不得改用字符串断言冒充。

- [ ] **Step 2: 跑 3 条 PowerShell 行为用例并落耐久回执**

```bash
cd /Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop
corepack yarn workspace dsh-plugin-huaanwork vitest run \
  tests/huaanwork-host/fund-audit-automations.spec.ts \
  > /tmp/pwsh-run.txt 2>&1
echo "EXIT=$?" >> /tmp/pwsh-run.txt
mkdir -p docs/evidence/receipts
cp /tmp/pwsh-run.txt docs/evidence/receipts/phase2-pwsh-2026-12-19.txt
tail -12 docs/evidence/receipts/phase2-pwsh-2026-12-19.txt
```

Expected: `EXIT=0`；原 3 条 skipped 转为 passed（`automations` 由 38 passed/3 skipped 变为 41 passed/0 skipped）。**退出码必须直取 `$?`，不要用 zsh 的 `PIPESTATUS`（为空）。**

- [ ] **Step 3: 确认 X1 未被本机跑绿所关闭**

读 `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts:133` 的 `firstLine`（只按 `\n` 切）。macOS pwsh 输出 LF，故首行断言通过**不构成 X1 已修**。

```bash
pwsh -NoLogo -Command '[Console]::Out.NewLine | Format-Hex'
```

Expected: `0a`（LF），证明本机走不到 CRLF 分支。X1 维持开放，按 R5 登记为「需 Windows 实跑，无机器」。

- [ ] **Step 4: 提交回执**

```bash
git add docs/evidence/receipts/phase2-pwsh-2026-12-19.txt
git commit -m "test: run fund audit PowerShell behavior cases on macOS pwsh"
```

---

## Task 1b: 修复两份 `.ps1` 的重定向诊断（T1 实跑暴露的产品缺陷）

**Files:**
- Modify: `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.ps1`（catch 分支，`:117-131` 区域）
- Modify: `dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-daily-brief.ps1`（同形 catch 分支）
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts`（新增 daily-brief 302 用例）
- 回执：`docs/evidence/receipts/phase2-pwsh-redirect-fix-2026-12-19.txt`

**Interfaces:**
- Consumes: T1 的红证据；控制器实测的异常锚点（见下）。
- Produces: 两份 `.ps1` 在 3xx 下给出正确中文重定向诊断；`automations` 规格 42 例全绿（原 41 + 新增 1）。

### 控制器已实测的机制（2026-12-19，实现者不必重新推导）

1. 脚本第 3 行 `$ErrorActionPreference = 'Stop'` 把 `Invoke-WebRequest -MaximumRedirection 0` 的**非终止**错误提升为终止异常，故 catch 触发。
2. 捕获到的异常实测为：
   - `Exception.GetType().FullName` = `System.InvalidOperationException`
   - **`FullyQualifiedErrorId` = `MaximumRedirectExceeded,Microsoft.PowerShell.Commands.InvokeWebRequestCommand`** ← **唯一不依赖语言本地化的锚点**
   - `Exception.Response` = **null**（故现有 `.Response` 3xx 分支落空）
   - `Exception.Message` = `Operation is not valid due to the current state of the object.`（不含 `redirection`，故现有 message 匹配分支落空）
   - 非终止错误流的原始消息是**中文本地化**的「已超过最大重定向计数…」，故任何基于消息文本的匹配都不可靠。
3. **安全不变量成立**：exit 1、未跟随重定向（mock 只收到 `/api/v1/integration/health` 一次请求）。缺陷是**诊断文案错误**（误报「无法连接」），不是安全绕过。
4. **泄密风险（硬约束）**：异常的 `TargetObject` 含完整请求头，其中有明文 `Authorization: Bearer <apiKey>`。**修复严禁打印、记录或断言 `TargetObject` 原文**；现有 `Sanitize-Text` 只作用于 `Exception.Message`，不覆盖它。

- [ ] **Step 1: 写失败测试（daily-brief 302，当前无覆盖）**

在 `fund-audit-automations.spec.ts` 的 `shell and PowerShell fallbacks` describe 内，紧随现有 health 302 用例之后新增：

```ts
    it.runIf(HAS_PWSH)('rejects 302 redirects without following in PowerShell daily brief', async () => {
      const mock = await startMock((_req, res) => {
        res.writeHead(302, { location: '/redirect-target' })
        res.end()
      })
      try {
        const profile = makeTempProfile('fund-pwsh-brief-302-')
        const install = runInstaller([...baseArgs(profile, `https://127.0.0.1:${mock.port}`), '--allow-self-signed-tls', '--script-runtime', 'pwsh'], {
          FUND_AUDIT_API_KEY: 'haw_ak_test_only',
        })
        expect(install.status).toBe(0)
        const result = await runPwsh(join(profile, 'scripts', 'fund-audit', 'fund-audit-daily-brief.ps1'))
        expect(result.status).toBe(1)
        expect(result.stderr).toContain('重定向')
        expect(result.stderr).not.toContain('haw_ak_test_only')
        expect(mock.requests.map(r => r.url)).toEqual(['/api/v1/integration/brief/daily'])
      } finally {
        await mock.close()
      }
    })
```

**端点已核实**：`fund-audit-daily-brief.ps1:131` 用 `/api/v1/integration/brief/daily`（不是 `daily-brief`）。`not.toContain('haw_ak_test_only')` 是泄密守卫，必须保留。

- [ ] **Step 2: 跑测试确认红**

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run \
  tests/huaanwork-host/fund-audit-automations.spec.ts -t "PowerShell" > /tmp/t1b-red.txt 2>&1
echo "EXIT=$?" >> /tmp/t1b-red.txt
grep -E "AssertionError|Tests |EXIT=" /tmp/t1b-red.txt
```

Expected: `EXIT=1`；health 与 daily-brief 两条 302 用例均因 stderr 不含「重定向」而 FAIL。

- [ ] **Step 3: 修两份 `.ps1` 的 catch 分支**

在两份脚本 catch 块**最前面**插入基于 `FullyQualifiedErrorId` 的判定（先于现有 `.Response` 与 message 分支）：

```powershell
} catch {
  if ($_.FullyQualifiedErrorId -match '^MaximumRedirectExceeded,') {
    Fail-Health '服务端返回重定向响应，已拒绝跟随'
  }
  $redirectResponse = $_.Exception.Response
  ...
```

`daily-brief.ps1` 用其对应的 `Fail-Brief`。保留现有两层分支作为额外防御（不删）。**不得引入对 `TargetObject` 的任何输出**；`$detail` 仍只取 `Sanitize-Text ([string]$_.Exception.Message)`。

- [ ] **Step 4: 跑测试取绿**

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run \
  tests/huaanwork-host/fund-audit-automations.spec.ts > /tmp/t1b-green.txt 2>&1
echo "EXIT=$?" >> /tmp/t1b-green.txt
tail -8 /tmp/t1b-green.txt
```

Expected: `EXIT=0`，`42 passed / 0 skipped`（原 41 + 新增 1），输出无杂音。

- [ ] **Step 5: 变异反证（证明修复真承重）**

把插入的 `FullyQualifiedErrorId` 判定临时注释掉，重跑两条 302 用例，**必须精确转红**；随后还原并重跑取绿。回执记录两次结果。

- [ ] **Step 6: 落回执并提交**

回执记：红→绿计数、变异反证两次结果、`FullyQualifiedErrorId` 锚点、TargetObject 泄密守卫断言。

```bash
git add dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-health-check.ps1 \
        dsh-plugin-huaanwork/scripts/fund-audit/fund-audit-daily-brief.ps1 \
        dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-automations.spec.ts \
        docs/evidence/receipts/phase2-pwsh-redirect-fix-2026-12-19.txt
git commit -m "fix: report redirect rejection correctly in PowerShell fund audit scripts"
```

---

## Task 2: 补 m2-acceptance 的两个 dispatch holder（关闭 AGENTS.md 债）

**Files:**
- Modify: `dsh-plugin-huaanwork/scripts/huaanwork-agent-package-m2-acceptance.mjs:550-559`（ctx）与导入块（`:101` 附近）
- Test: 探针自身即测试载体（红绿在脚本级）

**Interfaces:**
- Consumes: `createSubagentRunRegistry(options: { emit(event: RpcEvent): void; now?; activityFlushMs?; terminalPerParent?; terminalGlobal? })`，来自 `../src/huaanwork-host/subagent-runs.ts:175`；`huaanworkPackageChildAllow` 是普通 `Map<string, readonly string[]>`（生产装配见 `src/huaanwork-host/holders.ts:236`、registry 见 `src/huaanwork-host/index.ts:244`）。
- Produces: 可重跑的 M2 探针。（T3 只 publish/install/verify，**不 dispatch**，故不需要 holder；控制器裁定 2026-12-19。）

- [ ] **Step 1: 先跑探针取红**

```bash
cd /Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop
node --experimental-transform-types \
  dsh-plugin-huaanwork/scripts/huaanwork-agent-package-m2-acceptance.mjs \
  --platform darwin --out /tmp/m2-before.json > /tmp/m2-before.txt 2>&1
echo "EXIT=$?" >> /tmp/m2-before.txt
grep -n "subagent run registry is not initialized\|huaanworkPackageChildAllow" /tmp/m2-before.txt
```

Expected: `EXIT=1`，且命中 `subagent run registry is not initialized`（`host.ts:589` 抛错）。**这是红证据，必须落盘保留。** 若红的原因不是 holder，先停下核对，不要盲改。

- [ ] **Step 2: 加导入**

在 `:101`（`stopAllAgentPackageProcesses` 导入）之后插入：

```js
import { createSubagentRunRegistry } from '../src/huaanwork-host/subagent-runs.ts'
```

- [ ] **Step 3: 注入两个 holder**

把 `:550-559` 的 ctx 对象改为（保留原有 5 个字段与注释，新增末两行）：

```js
  const ctx = {
    get(serviceName) {
      if (serviceName === 'sandbox') return passthroughSandbox
      return undefined
    },
    huaanworkWorkspaceRoot: { current: workspaceRoot },
    huaanworkAgentPackageRequest: requestContainer,
    huaanworkPackageChildSessions: childSessions,
    subagents: { startActivation: activation.startActivation },
    huaanworkSubagentRuns: createSubagentRunRegistry({ emit: () => {} }),
    huaanworkPackageChildAllow: new Map(),
  }
```

`emit` 用空函数：探针不广播 RPC 事件，registry 只需可构造。`huaanworkPackageChildAllow` 用空 Map，与生产 `holders.ts:236` 同形（血缘白名单由 dispatch 过程自行填充）。

- [ ] **Step 4: 重跑取绿**

```bash
node --experimental-transform-types \
  dsh-plugin-huaanwork/scripts/huaanwork-agent-package-m2-acceptance.mjs \
  --platform darwin --out /tmp/m2-after.json > /tmp/m2-after.txt 2>&1
echo "EXIT=$?" >> /tmp/m2-after.txt
tail -20 /tmp/m2-after.txt
```

Expected: `EXIT=0`，不再出现 holder 抛错。若出现**其它**失败，如实记录并单独归因，不得把无关失败写成 holder 修复成功。

- [ ] **Step 5: 确认核心运行时零改动并提交**

```bash
git diff --stat -- dsh-plugin-huaanwork/src deepseek-harness
git add dsh-plugin-huaanwork/scripts/huaanwork-agent-package-m2-acceptance.mjs
git commit -m "fix: inject subagent run holders into M2 acceptance dispatch context"
```

Expected: 第一条命令**空输出**（`src/` 与子模块零差异）。

---

## Task 3: 四包隔离 M2 签名脚本与执行

**Files:**
- Create: `dsh-plugin-huaanwork/scripts/fund-audit/m2-sign-fund-audit-packages.mjs`
- Test: `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-m2-signing.spec.ts`

**Interfaces:**
- Consumes: `generateKeyPair()` / `fingerprintPublicKeyHex(publicKeyHex)`（`@huaanwork/catalog-signing`）；`agentPackageDir(profileDir, slug)` / `readAgentPackageState` / `writeAgentPackageState`（`../src/huaanwork-host/agent-package/store.ts`）；`publishLocalAgentPackage(slug) → { submissionId, warning? }`（`catalog-publish.ts:287`）；`installCatalogAgentPackage`（`catalog-install.ts`）；`verifyAgentPackageDirectory(packageDir, keyring, now?) → { digest, signature, manifest }`（`@huaanwork/agent-package-format/digest`）；`loadAgentCatalogConfig` / `createAgentCatalogRuntime` / `createAgentCatalogServer`；`redactReport` / `redactSecrets` / `containsPrivateKey`（`./huaanwork-acceptance-redaction.mjs`）。
- Produces: `--out <path>` 的 JSON 报告，含四组 `{ slug, submissionId, reviewDir, digestSha256, keyId, installedDigestSha256, digestMatch: true }`，供 Task 9 与 Task 4 引用。

- [ ] **Step 1: 写失败测试**

Create `dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-m2-signing.spec.ts`：

```ts
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const SCRIPT = fileURLToPath(new URL('../../scripts/fund-audit/m2-sign-fund-audit-packages.mjs', import.meta.url))
const SLUGS = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer']

describe('fund audit four-package isolated M2 signing', () => {
  it('signs four packages with independent receipts and matching digests', () => {
    const root = mkdtempSync(join(tmpdir(), 'fund-m2-spec-'))
    const out = join(root, 'report.json')
    const run = spawnSync(process.execPath, ['--experimental-transform-types', SCRIPT, '--out', out], {
      encoding: 'utf8', timeout: 600_000,
    })
    expect(run.status).toBe(0)
    const report = JSON.parse(readFileSync(out, 'utf8'))
    expect(report.packages.map((p: { slug: string }) => p.slug).sort()).toEqual([...SLUGS].sort())
    const ids = report.packages.map((p: { submissionId: string }) => p.submissionId)
    expect(new Set(ids).size).toBe(4)
    for (const p of report.packages) {
      expect(p.digestMatch).toBe(true)
      expect(p.digestSha256).toBe(p.installedDigestSha256)
      expect(p.keyId).toBe(report.keyId)
    }
    expect(report.scope).toBe('isolated-local-only')
    expect(report.productionTouched).toBe(false)
  }, 600_000)
})
```

- [ ] **Step 2: 跑测试确认红**

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/fund-audit-m2-signing.spec.ts
```

Expected: FAIL，脚本不存在（`Cannot find module`）。

- [ ] **Step 3: 写脚本**

Create `dsh-plugin-huaanwork/scripts/fund-audit/m2-sign-fund-audit-packages.mjs`。核心结构与关键片段（导入照 Task 2 已核实的真实路径）：

```js
#!/usr/bin/env node
// 四包隔离 M2 签名上架。全程一次性 keyring + 临时目录，不触生产凭据与生产 profile。
// 结论口径：隔离 PASS ≠ 生产上架验收（Owner 裁定 R1，2026-12-19）。
import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { verifyAgentPackageDirectory } from '@huaanwork/agent-package-format/digest'
import { fingerprintPublicKeyHex, generateKeyPair } from '@huaanwork/catalog-signing'

import { loadAgentCatalogConfig } from '../../../agent-catalog-server/src/config.ts'
import { createAgentCatalogRuntime, createAgentCatalogServer } from '../../../agent-catalog-server/src/server.ts'
import { digestSha256 } from '../../../agent-catalog-admin/src/review.ts'
import { configureAgentCatalog, resetAgentCatalogForTests } from '../../src/huaanwork-host/agent-package/catalog-client.ts'
import { installCatalogAgentPackage } from '../../src/huaanwork-host/agent-package/catalog-install.ts'
import { publishLocalAgentPackage } from '../../src/huaanwork-host/agent-package/catalog-publish.ts'
import { agentPackageDir, readAgentPackageState, writeAgentPackageState } from '../../src/huaanwork-host/agent-package/store.ts'
import { containsPrivateKey, redactReport, redactSecrets } from '../huaanwork-acceptance-redaction.mjs'

const SLUGS = ['fund-recon', 'fund-compliance', 'fund-typo', 'fund-reviewer']
const PACKAGES_ROOT = fileURLToPath(new URL('../../agent-packages', import.meta.url))
const CLI_PATH = fileURLToPath(new URL('../../../agent-catalog-admin/src/cli.ts', import.meta.url))
const activeSecrets = []
```

关键行为（逐条必须实现，不得省略）：

1. **一次性 key**：`const pair = generateKeyPair()`；`keyId = fingerprintPublicKeyHex(pair.publicKeyHex)`；私钥落 `<root>/signing-key.pem` `{ mode: 0o600 }`；`activeSecrets.push(pair.privateKeyPem)`。
2. **隔离目录**：`root = mkdtempSync(join(tmpdir(), 'fund-m2-'))`，下建 `entries/`、`data/`、`creator/`、`consumer/`。三 token 各 `randomUUID().replace(/-/g,'') + randomUUID().replace(/-/g,'')`（≥32 字符、两两不同），全部 push 进 `activeSecrets`。
3. **起 catalog**：env 指 `AGENT_CATALOG_ENTRIES_DIR`/`DATA_DIR`/`KEYRING_PATH` + 三 token，`HOST=127.0.0.1`、`PORT=18080`（若占用则递增探测）。用 `createAgentCatalogRuntime` + `createAgentCatalogServer`，**不复用生产目录**。
4. **slug 冲突预检（先于任何写入）**：对四个 slug 读 `entries` 目录，若存在 legacy `kind:"tool"` 条目则**记录并停止该包发布**，不得绕过。
5. **播种（逐字复制，不改 manifest）**：`cpSync(join(PACKAGES_ROOT, slug), agentPackageDir(creatorProfile, slug), { recursive: true })`。**禁止重写 `draftId`/`createdAt`/`updatedAt`**——publish 读磁盘字节，重写会改 manifest hash。随后写 state：

```js
const state = readAgentPackageState(creatorProfile)
state[`local:${slug}`] = { source: 'local', enabled: true, installedVersion: manifest.version, publishStatus: 'none' }
writeAgentPackageState(creatorProfile, state)
```

6. **提交**：`configureAgentCatalog(...)` 指 creator profile 与读+发布 token，`const { submissionId } = await publishLocalAgentPackage(slug)`。四包各自独立 `submissionId` 与 `reviewDir = join(root, 'review', slug)`。
7. **审批（真实子进程，每包独立）**：

```js
await runCli(['review', submissionId, '--out', reviewDir])
await runCli(['approve', submissionId, '--review', join(reviewDir, 'review.json'),
              '--private-key', keyPath, '--slot', '1', '--yes'])
```

`runCli` 实现（真实子进程，超时 90s，失败抛错并保留脱敏 stderr）：

```js
function runCli(args, env) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, ['--experimental-strip-types', CLI_PATH, ...args],
      { env: { ...process.env, ...env }, timeout: 90_000, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) reject(new Error(`cli ${args[0]} 失败: ${redactSecrets(stderr || err.message, activeSecrets)}`))
        else resolve(stdout)
      })
  })
}
```

`env` 必须带 admin CLI 四件套（`AGENT_CATALOG_TOKEN` / `AGENT_CATALOG_ADMIN_TOKEN` / `AGENT_CATALOG_ENTRIES_DIR` / `AGENT_CATALOG_DATA_DIR`，见 `agent-catalog-admin/src/cli.ts:16-19`）。
8. **consumer 安装验签**：先落 keyring（照 `huaanwork-agent-package-m2-acceptance.mjs:349-356` 同形）：

```js
function installKeyring(profileDir, publicKeyHex, keyId) {
  mkdirSync(profileDir, { recursive: true })
  writeFileSync(join(profileDir, 'agent-catalog-keyring.json'),
    `${JSON.stringify({ schemaVersion: 1, keys: [{ keyId, publicKeyHex, slot: 1 }] }, null, 2)}\n`,
    { mode: 0o600 })
}
```

再 `configureAgentCatalog(...)` 指 consumer profile 与只读 token，`installCatalogAgentPackage(...)` 安装启用，最后 `verifyAgentPackageDirectory(agentPackageDir(consumerProfile, slug), [keyringEntry])`。
9. **digest 断言（既有脚本缺这条，必须补）**：

```js
const receipt = JSON.parse(readFileSync(join(reviewDir, 'review.json'), 'utf8'))
const verified = verifyAgentPackageDirectory(agentPackageDir(consumerProfile, slug), [keyringEntry])
const installedDigestSha256 = digestSha256(verified.digest)
if (installedDigestSha256 !== receipt.digestSha256) throw new Error(`${slug} digest 不一致`)
if (verified.signature.keyId !== keyId) throw new Error(`${slug} keyId 不匹配`)
```

`digestSha256` **直接导入 `agent-catalog-admin/src/review.ts:83` 的公开导出**（`sha256(canonicalJson(digest))`），不得自造序列化。`keyringEntry` 形状为 `{ keyId, publicKeyHex: pair.publicKeyHex, slot: 1 }`。
10. **收尾**：`resetAgentCatalogForTests()`、关服务。**默认** `rmSync(root, { recursive: true, force: true })`；**给定 `--state-dir <path>` 时不删根**，把 catalog `entriesDir`/`dataDir`、keyring 路径、consumer profile 路径写进报告供 T4 消费（控制器裁定 2026-12-19：否则签名产物被删，T4/T6 拿不到已签名包，主链跑不起来）。报告经 `redactReport`/`redactSecrets` 脱敏，`containsPrivateKey` 断言为假；写 `{ scope: 'isolated-local-only', productionTouched: false, keyId, packages: [...], stateDir?: {...} }` 到 `--out`。

- [ ] **Step 4: 跑测试取绿**

```bash
corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/fund-audit-m2-signing.spec.ts
```

Expected: PASS（1 例）。若 catalog 端口冲突或超时，先修脚本再跑，**不得放宽断言**。

- [ ] **Step 5: 真实执行并落耐久回执**

```bash
node --experimental-transform-types \
  dsh-plugin-huaanwork/scripts/fund-audit/m2-sign-fund-audit-packages.mjs \
  --out /tmp/fund-m2-report.json > /tmp/fund-m2-run.txt 2>&1
echo "EXIT=$?" >> /tmp/fund-m2-run.txt
cp /tmp/fund-m2-run.txt docs/evidence/receipts/phase2-m2-signing-2026-12-19.txt
python3 -c "import json;d=json.load(open('/tmp/fund-m2-report.json'));print(d['scope'],d['productionTouched']);[print(p['slug'],p['submissionId'],p['digestMatch']) for p in d['packages']]"
```

Expected: `EXIT=0`；`isolated-local-only False`；四行各带独立 UUID 与 `True`。**四组 digest 值抄进 Task 9 证据，私钥与 token 绝不抄。**

- [ ] **Step 6: 提交**

```bash
git add dsh-plugin-huaanwork/scripts/fund-audit/m2-sign-fund-audit-packages.mjs \
        dsh-plugin-huaanwork/tests/huaanwork-host/fund-audit-m2-signing.spec.ts \
        docs/evidence/receipts/phase2-m2-signing-2026-12-19.txt
git commit -m "feat: add isolated M2 signing probe for four fund audit packages"
```

---

## Task 4: 真机环境底座（后端 TLS + 双 Key + 隔离 profile + 模型）

**Files:**
- 产物全部落临时目录，**不进提交**
- 回执：`docs/evidence/receipts/phase2-backend-setup-2026-12-19.txt`

**Interfaces:**
- Consumes: Task 3 的四包签名上架（consumer profile 安装启用）；`test folder/` 真实季报（R3）。
- Produces: `https://127.0.0.1:8443` 的 zero_llm 后端、两把 Scoped Key、`$DSH_HOME` 隔离 profile（含既有模型配置与安装器落盘件），供 Task 5–8 使用。

- [ ] **Step 1: 起 DB 与独立库（env 必须落盘，跨步骤不持久）**

**本 harness 每次 Bash 调用 shell 变量重置**，故先把全部 env 写进 `/tmp/fa-env.sh`（`chmod 600`），后续每步先 `source /tmp/fa-env.sh` 再执行（控制器裁定 2026-12-19）。Key 只存该文件，**禁入证据与提交**。

```bash
umask 077
cat > /tmp/fa-env.sh <<'EOF'
export DATABASE_URL=postgresql://audit:<redacted>@localhost:5432/phase2_acceptance
export DSH_HOME=$(mktemp -d /tmp/fa-home-XXXXXX)
export WORKSPACE=$(mktemp -d /tmp/fa-ws-XXXXXX)
export FA_API_BASE=https://127.0.0.1:8443
EOF
chmod 600 /tmp/fa-env.sh
source /tmp/fa-env.sh
docker start audit-postgres audit-redis
cd /Users/amonmiao/Downloads/cursor/智能办公平台/数字员工/backend
./.venv/bin/python -m alembic upgrade head && ./.venv/bin/python -m app.seed
```

Expected: 迁移到 head、种子成功。**库名用 `phase2_acceptance`，不碰 dev `auditdb`。** 若库不存在先 `createdb`。`WORKSPACE` 必须非 `$HOME`，供 T5/T6 使用。

- [ ] **Step 2: 自签证书 + TLS 起后端**

```bash
openssl req -x509 -newkey rsa:2048 -nodes -days 2 \
  -keyout /tmp/fa-key.pem -out /tmp/fa-cert.pem -subj "/CN=127.0.0.1" \
  -addext "subjectAltName=IP:127.0.0.1,IP:::1,DNS:localhost"
cd /Users/amonmiao/Downloads/cursor/智能办公平台/数字员工/backend
SERVER_ZERO_LLM_MODE=true DATABASE_URL="$DATABASE_URL" \
  ./.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8443 \
  --ssl-keyfile /tmp/fa-key.pem --ssl-certfile /tmp/fa-cert.pem
```

Expected: 监听 8443。**不加任何 80→443 跳转（Bridge 一律拒 3xx）。**

- [ ] **Step 3: 验健康端点与 zero_llm**

```bash
curl -sk https://127.0.0.1:8443/api/v1/integration/health | python3 -m json.tool
```

Expected: `llm_mode` 为 `zero_llm`。这是巡检脚本退出 0 的硬前置。

- [ ] **Step 4: 签两把 Scoped Key**

用 admin 登录取 JWT，再 `POST /api/admin/api-keys` 签：
- client Key → `auditor1`，scope 含 `metrics:read`/`reports:audit`/`reports:read`/`evidence:read`
- reviewer Key → `reviewer1`，另含 `issues:write_external`（需 level≥2），有效期 30 天

scope 等级门见 `数字员工/backend/app/services/api_key_service.py:34`（`issues:write_external`≥2、`memory:read`≥3）。**Key 值只存临时 env 文件（0600），禁止写入证据或提交。**

- [ ] **Step 5: 隔离 profile + 既有模型**

```bash
source /tmp/fa-env.sh
mkdir -p "$DSH_HOME/profiles/desktop"
python3 - <<'PY'
import json, os, shutil
src = os.path.expanduser('~/.huaanwork/profiles/desktop/huaanwork-settings.json')
dst = os.path.join(os.environ['DSH_HOME'], 'profiles/desktop/huaanwork-settings.json')
d = json.load(open(src))
json.dump(d, open(dst, 'w'), ensure_ascii=False, indent=2)
os.chmod(dst, 0o600)
print('copied models:', [m['name'] for m in d.get('models', [])], 'allow_network:', d.get('allow_network'))
PY
```

Expected: 打印模型名与 `allow_network: True`，**不打印 key**。工作区另选非 `$HOME` 临时目录。

- [ ] **Step 5b: 把 T3 已签名四包复制进隔离 profile（承重，原计划漏写，控制器补）**

T3 的 consumer profile 布局为 `agent-catalog-keyring.json` + `agents/<slug>/` + `agents-state.json`。**state 目录以 T3 修复轮报告为准：`/tmp/fund-m2-state-2026-12-19-fix1`**（旧目录不再是权威）。

```bash
source /tmp/fa-env.sh
SRC=/tmp/fund-m2-state-2026-12-19-fix1/consumer
DST="$DSH_HOME/profiles/desktop"
cp -R "$SRC/agents" "$DST/"
cp "$SRC/agents-state.json" "$DST/"
cp "$SRC/agent-catalog-keyring.json" "$DST/"
chmod 600 "$DST/agent-catalog-keyring.json"
ls "$DST/agents"
```

Expected: 四个 slug 目录齐全（`fund-recon`/`fund-compliance`/`fund-typo`/`fund-reviewer`），各含 `.signature/` 双件；keyring 0600。**token 未持久化**，若需重开 catalog 必须自铸新 token（T3 F9）。复制完成后 `/tmp` 易失性不再承重。

- [ ] **Step 6: 装凭证与脚本**

```bash
cd /Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop
FUND_AUDIT_API_KEY="$CLIENT_KEY" FUND_AUDIT_REVIEWER_API_KEY="$REVIEWER_KEY" \
node dsh-plugin-huaanwork/scripts/fund-audit/init-fund-audit-client.mjs \
  --profile-dir "$DSH_HOME/profiles/desktop" --role reviewer \
  --api-base-url https://127.0.0.1:8443 --allow-self-signed-tls \
  | tee /tmp/fa-installer-stdout.txt
```

Expected: exit 0；双 Key 0600；stdout 打印两条自动化注册参数（`init-fund-audit-client.mjs:579-590`）与 KB 导出命令；**未写 `automations.json`**。保存 stdout 供 Task 7 照抄。

- [ ] **Step 7: 落回执并提交**

回执只记命令、退出码、端点、`llm_mode`、落盘文件清单与权限位，**不含任何 Key/token/模型响应**。

```bash
git add docs/evidence/receipts/phase2-backend-setup-2026-12-19.txt
git commit -m "docs: record phase2 real-machine backend and isolated profile setup"
```

---

## Task 5: 合成多页报告生成器与结构验证（Step 3 第 8 项的**造件**部分）

> **控制器裁定 2026-12-19（排序修正）**：原 T5 的 Step 3–5（上传、跑 `@fund-compliance` 确认翻页、构造数据丢失负例）**需要已启动的桌面应用与 CDP**，而启动应用在 T6。故 **T5 只做 Step 1–2（生成器 + 结构验证）**，Step 3–5 移入 T6 执行（T6 拥有运行中的应用与 CDP 通道）。T5 的交付物是脚本 + 合成件 + 结构回执，可独立测试与评审。

**Files:**
- Create: `dsh-plugin-huaanwork/scripts/fund-audit/make-multipage-fixture.mjs`
- 产物：临时工作区内 `合成多页年报.docx`，**不进提交**

**Interfaces:**
- Consumes: Task 4 的后端与隔离 profile。
- Produces: 正文 >24,576 UTF-8 字节、6–8 个 `XBRLTitle1` 章节、末页纯正文的合成报告；以及「只读第一页就回写」负例的两次完整回执与 DB 前后快照。

- [ ] **Step 1: 写生成器**

用后端 venv 的 `python-docx`（Node 侧无 DOCX 写库），脚本以 `spawnSync` 调 python 生成。硬要求：

- 章节标题段落样式名 **`XBRLTitle1`**（后端 `docx_parser.py:186` 认这个；`Heading 1` 也认，但真实季报用 XBRLTitle，保持一致）。
- 正文总量 **≥30,000 UTF-8 字节**（确保 >24,576 单页上限，触发多次 `get_sections_text`）。
- **最后一个章节必须是纯正文**，不得含表格——`fund-compliance` persona 会跳过 `table_heavy`（`integration_sections.py:11-13`），否则末页覆盖不成立。
- 按种子禁用词表植入原词，quote 取 15–40 字完整句段。
- 内容为**合成虚构**（基金名/代码/数值全部虚构），与 R3 的真实季报分开使用：本件专供第 8 项翻页与负例。

- [ ] **Step 2: 生成并量字节**

```bash
node dsh-plugin-huaanwork/scripts/fund-audit/make-multipage-fixture.mjs --out "$WORKSPACE/合成多页年报.docx"
```

Expected: 打印正文字节数 >24,576 与章节数 ≥6。若不足，加长正文再生成，**不得靠调小上限作弊**。

- [ ] **Step 3: 落回执并提交脚本**

> 原 Step 3–5（上传、翻页确认、数据丢失负例、persona 前置对照）**已移入 T6 Step 7b**，本 Task 不执行。

回执记：生成器命令与退出码、合成件正文字节数（须 >24,576）、章节数（须 ≥6）、末页章节为纯正文的验证、植入了哪 2 个种子禁用词（`banned_words_count=2`）。**合成 DOCX 本身不进提交。**

```bash
git add dsh-plugin-huaanwork/scripts/fund-audit/make-multipage-fixture.mjs \
        docs/evidence/receipts/phase2-multipage-2026-12-19.txt
git commit -m "feat: add multipage synthetic report fixture for pagination negative case"
```

---

## Task 6: 真机全链主链（Step 3 第 1/2/3/4/5/9 项）

**Files:**
- 回执：`docs/evidence/receipts/phase2-fullchain-2026-12-19.txt`
- 截图落 `docs/evidence/receipts/phase2-fullchain-2026-12-19/`（脱敏）

**Interfaces:**
- Consumes: Task 3 四包已签名安装启用、Task 4 底座、`test folder/` 真实季报（R3 override）。
- Produces: 主链编排、回写回执、档位边界、403 降级、握手计时、双盲深度的真机证据。

- [ ] **Step 1: 起临时构建（不打包、不替换 /Applications）**

```bash
cd /Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS DSH_HOME="$DSH_HOME" \
  corepack yarn workspace dsh-plugin-huaanwork dev
```

Expected: 窗口出现，profile 为隔离目录。**workspace 级 dev 不含 market:prepare，不触网刷新依赖**；模型调用按 R3 出网。

- [ ] **Step 2: 第 1 项 — 主链编排**

先把选定的真实季报**复制进 `$WORKSPACE`**（原件在 `test folder/`，位于隔离工作区之外，Bridge 上传 realpath 包含检查会拒；控制器裁定 2026-12-19），原件只读不动：

```bash
source /tmp/fa-env.sh
cp "/Users/amonmiao/Downloads/cursor/智能办公平台/test folder/<选定季报>.docx" "$WORKSPACE/"
```

在隔离 profile 跑 `@team:fund-report-audit ./<真实季报>.docx`（默认 ask 档）。观察 recon → 并行 compliance/typo → reviewer → Markdown 主 Artifact。取证：运行记录、Artifact format=markdown、派工顺序。

- [ ] **Step 3: 第 2 项 — 回写回执逐条核对**

核对 quote 回写、按 `禁用词：` 标题前缀去重、绝对深链在系统浏览器打开；`INTEGRATION_WEB_BASE_URL=""` 时仅文本编号、相对 `/audit/...` 不可点击。**逐条核对 `created/updated/reopened/preserved_handled/eliminated` 与 `rejected[]`，不得只看「回写成功」。**

- [ ] **Step 4: 第 3 项 — 档位边界**

`@fund-typo` 传 `report_id` 在 ask 成功；本地 DOCX 在 ask 被拒并提示上传或切 smart。**只有明确批准的 smart 测试才跑本地回退**——本计划未获 smart 批准，该项记「ask 边界已验，smart 回退未跑」。

- [ ] **Step 5: 第 4 项 — 403 降级**

无 reviewer 文件 / 只读 Key 403 时完整终审仍交付；auditor 机无 reviewer 文件。取证：403 响应码 `FORCE_RERUN_FORBIDDEN` 原样透传、终审交付完整（**规格 :884 只要求「完整终审仍交付」，不要求 Artifact；本计划原加码「终审 Artifact 完整」已由控制器 2026-12-19 撤销**）。

- [ ] **Step 6: 第 5 项 — 握手计时与网络负例真机补证**

headless 已覆盖 LAN/3xx/符号链接/IPv6 ULA/IPv4-mapped（`fund-audit-bridge.spec.ts:351,631,706,725,751,776,815,846,883,908,1177`）。真机只补 **握手 <1s 计时**与字面 `https://[fd00::1]` 放行实测。

- [ ] **Step 7: 第 9 项 — 双盲深度**

确认组合后 `subagent.maxDepth` **有效值为 2**，`fund-typo` 双 lane 真实派发（主会话→成员→lane）。若编辑器清空导致有效值 1，**如实报「深度不足、双盲未成立」**，不得以单 lane 冒充。

- [ ] **Step 7b: 第 8 项 — 正文翻页与数据丢失负例（由 T5 移入，控制器裁定 2026-12-19）**

用 T5 产出的合成多页件（`$WORKSPACE/合成多页年报.docx`，>24,576 字节、≥6 个 XBRLTitle1 章节、末页纯正文）：

1. 上传并跑 `@fund-compliance`，从会话日志确认**多次** `get_sections_text` 且 `offset` 递进至 `next_offset === null`，审校结论覆盖末页章节。取证：Bridge stderr + 会话 `.jsonl` 中每次调用的 `offset`/`next_offset`。
2. 构造负例：人为只读第一页，却把该章节列入 `scanned_section_ids` 回写。预期服务端 `数字员工/backend/app/services/external_issue_writer.py:557-577` 把该章节未匹配的「待处理」批量置「已消除」。
3. 取证三件：两次回写完整 JSON 回执（含 `created/updated/reopened/preserved_handled/eliminated` 与 `rejected[]`）、DB status 前后快照、Bridge stderr。
4. 对照 `dsh-plugin-huaanwork/agent-packages/fund-reviewer/persona.md:12,21` 的 `scanned_section_ids` 完整性前置，证明正常 persona 路径不会构造出该载荷。**负例是人为绕过 persona 构造的，用于证明服务端语义危险 + persona 前置必要，不是产品缺陷。**

- [ ] **Step 8: 落回执并提交**

截图脱敏（遮 Key、模型响应敏感内容）；回执记每步实际结果、时间、构建 HEAD、日志路径。

```bash
git add docs/evidence/receipts/phase2-fullchain-2026-12-19.txt
git commit -m "docs: record phase2 real-machine full chain acceptance"
```

---

## Task 7: GUI 注册、51 分钟真调度与 50 条窗口（Step 3 前置 + 第 6/7 项）

**Files:**
- 回执：`docs/evidence/receipts/phase2-automation-2026-12-19.txt`

**Interfaces:**
- Consumes: Task 4 的安装器 stdout（`/tmp/fa-installer-stdout.txt`）、Task 6 的临时构建。
- Produces: 宿主写入 `id`/`createdAt`/`nextRunAt` 的证据、显式 `trigger=schedule` 运行记录、50 条窗口裁剪证据、系统通知观察。

- [ ] **Step 1: 操作者在 GUI 新建两条任务（必做前置）**

按安装器 stdout 照抄，在自动化界面新建：
1. 披露期每日审核简报：`kind=script`，`schedule=weekly days:[1,2,3,4,5] time:"08:30"`，command 用 stdout 给的绝对路径
2. 纯规则引擎健康巡检：`kind=script`，`schedule=hourly minute:0`，command 同上

入口：`AutomationsView.tsx:279`「＋新建任务」→ POST `/huaanwork/automation/create` → `createAutomation`（`automations-store.ts:295-311`）写三字段。

- [ ] **Step 2: 核对宿主已写三字段**

```bash
P="$DSH_HOME/profiles/desktop"
jq '.automations[] | {id,name,createdAt,nextRunAt,schedule,command}' "$P/automations.json"
```

Expected: 两条齐全，`nextRunAt` 为**未来**毫秒时间戳（缺失则永不触发）；`automation.list` 可见；GUI 显示「下次运行」。同时确认安装器只写了 `fund-audit-automations.reference.json`，**未触碰 `automations.json`**。

- [ ] **Step 3: 临时改短周期拿真 schedule（产品支持，非伪造）**

GUI 把巡检改为 `cron * * * * *`（或 `interval 1`）。产品支持 8 种 kind（`automations-store.ts:159-191`），`interval` 最小 1 分钟。60–120 秒内即得真实调度触发。

**禁止**：改 `automations.json` 的 `nextRunAt`、手拼 run 行。`huaanwork-host-loop.spec.mjs:412` 的 `writeAutomations` 是单测夹具，**不得用于验收**。

- [ ] **Step 4: 取显式 trigger 证据（两个陷阱）**

```bash
ID=<巡检任务 id>
grep -c '"trigger":"schedule"' "$P/automations/$ID.runs.jsonl"
tail -1 "$P/automations/$ID.runs.jsonl" | jq '{trigger,status,startedAt,endedAt}'
```

Expected: 至少一行**显式** `"trigger":"schedule"` 且 `status:"ok"`。

陷阱一：`stores.ts:638` 对缺失/非法 trigger **默认补 `schedule`** ⇒ 必须读原始 JSONL 显式字段，不能只看 API 返回。
陷阱二：missed/catchup/重启补记也写 `schedule`（`automation-scheduler.ts:143,246,266`）⇒ 必须同时看 `status:"ok"`。

- [ ] **Step 5: 手跑负例与系统通知**

在非脚本 cwd、无 `FUND_AUDIT_CLIENT_CONFIG` 环境手跑每日与巡检：健康退出 0、异常退出 1、运行记录 error。观察 `automation/run-end → new Notification`（`App.tsx:2479-2483` → `api.ts:362-368`，**仅 error/timeout 发**）。macOS 需系统设置授权；dev 版 Electron 通知归属不稳，**无横幅时如实记「通知权限未验证」，运行记录仍须保留 error**（appendRun 早于 emit）。

巡检须在「未配置扫描器」合法环境实测退出 0 且无告警，**不得只在 mock 上通过**。

- [ ] **Step 6: 等 51 分钟拿真 schedule 窗口（R4）**

把巡检改回 `hourly minute:0` 之前，先用 `cron * * * * *` 连续跑 **≥51 次**（约 51–55 分钟）。期间不改配置、不手点替代。

```bash
wc -l < "$P/automations/$ID.runs.jsonl"
```

Expected: **恰 50 行**（`RUNS_LIMIT=50`，`stores.ts:427`；写入侧裁剪 `automations-store.ts:590` 整文件重写）。且其中显式 `"trigger":"schedule"` 行数 ≥51 次运行中保留下来的部分。

**不得**用 `AUTOMATION_SESSION_RETAIN_LIMIT=20`（会话目录 prune）描述 script 运行记录；script 运行不建 sessionId（`automations-host.ts:761`）。别数 `<id>.audit.jsonl`（无 append 路径）。

- [ ] **Step 7: 改回 hourly 并落回执**

GUI 改回 `hourly minute:0`，确认 `updateAutomation` 重算 `nextRunAt`（`automations-store.ts:352-357`）。回执记两次周期变更时间、51 次窗口起止、裁剪前后行数。

```bash
git add docs/evidence/receipts/phase2-automation-2026-12-19.txt
git commit -m "docs: record phase2 GUI automation registration and schedule window"
```

---

## Task 8: KB 导出、挂载与命中取证（R6：2 条 memory，判据空转）

**Files:**
- 回执：`docs/evidence/receipts/phase2-kb-2026-12-19.txt`

**Interfaces:**
- Consumes: Task 4 底座；admin/rule_admin 凭证（`memory:read` 需 level≥3，**reviewer 导不了**）。
- Produces: 导出→目录挂载→回合冻结→`kb_search`→引用落盘全链证据；**「命中法规条文」判据不成立的明确登记**。

- [ ] **Step 1: 跑导出器**

```bash
source /tmp/fa-env.sh
mkdir -p /tmp/fa-regulations
node dsh-plugin-huaanwork/scripts/fund-audit/export-kb-corpus.mjs \
  --profile-dir "$DSH_HOME/profiles/desktop" \
  --admin-config /tmp/fa-admin-client.json \
  --regulations-dir /tmp/fa-regulations \
  --output-dir /tmp/fa-kb-corpus
```

四参数全必填（`export-kb-corpus.mjs:47-85`）。`--admin-config` 是 JSON 文件（不是环境变量），role 必须 `admin|rule_admin`，文件名不得为 `fund-audit-reviewer.json`，POSIX 须 0600。端点 `GET /api/v1/integration/memory/export?limit=100[&cursor]`。

Expected: 落盘 `<output-dir>/<服务端 name 逐字>` + `manifest.json`；stdout 末行明示「挂载是操作者动作」。**本机数据源只有 2 条（审文角色画像、勾稽口径），导出非空但内容不是法规条文。**

- [ ] **Step 2: 操作者 GUI 目录级挂载**

侧栏「知识库」→ 创建弹层「选择文件夹」→ 选 `/tmp/fa-kb-corpus`。走 `knowledge.create({name, sourceDir, autoOrganize})`（`knowledge-routes.ts:224-244`），**目录级，非逐文件**；`.md` 在文本抽取白名单（`extractors/text.ts:19`）。`sourceDir` 不得与 profile 重叠（`knowledge/paths.ts:322`）。等同步/索引完成。

- [ ] **Step 3: 回合冻结与命中**

在 `fund-compliance` 会话 composer 的「知识库 (N)」胶囊勾选该库 → **再发下一条消息**（回合进行中改选提示「下一条消息生效」，`App.tsx:1902`）。首条 `session.send` 携带 `kbIds`（`sessions.ts:1654`），claimed 钩子按冻结集挂摘工具（`claimed-hook.ts:142-155`）。FTS 无需 embedding 端点即可命中。

- [ ] **Step 4: 命中取证三件套**

```bash
P="$DSH_HOME/profiles/desktop"
ls "$P/session-citations/"
jq '.[] | {relPath,sha256,ordinal,locator,searchMode}' "$P/session-citations/<rootSessionId>.json"
```

加会话 `.jsonl` 中 `kb_search` 入参与结果、GUI「引用来源 (N)」芯片截图。三者 `relPath`/`sha256` 与 `manifest.json` 对齐。

注意：`events.jsonl` **不含** citation（`events.ts:33,55`）；无 `clientMessageId` 不落盘（`query-tools.ts:197`）。

- [ ] **Step 5: 未挂载负例（真机真实模型）**

新建会话不勾选任何库，提问法规依据。确认 persona 输出「未挂载法规库，仅按通用规范判断」（`agent-packages/fund-compliance/persona.md:15`、`skill/SKILL.md:20`）而非虚构条文。**headless 只断言字面量存在（`fund-audit-packages.spec.ts:339-360`），不证明模型行为，故本项必须真机。**

- [ ] **Step 6: 如实登记判据空转并落回执**

回执必须写明：语料为 `memory/confirmed` 现有 2 条，**非法规条文**；「`fund-compliance` 能 `kb_search` 命中法规条文并据此给出依据」这一判据**不成立/空转**，按 R6 登记；链路本身（导出→挂载→冻结→检索→引用落盘）已验。

```bash
git add docs/evidence/receipts/phase2-kb-2026-12-19.txt
git commit -m "docs: record phase2 KB corpus mount chain with non-regulation corpus caveat"
```

---

## Task 9: 证据回写、裁定与豁免登记

**Files:**
- Modify: `docs/evidence/fund-report-phase2.md`（**纯追加 §7**，§0–§6 原文冻结）
- Modify: `AGENTS.md`（债表）

**Interfaces:**
- Consumes: Task 1–8 全部回执与退出码。
- Produces: Phase 2 验收的最新判决基线；债务与豁免的显式登记。

- [ ] **Step 1: 追加证据 §7**

逐场景记：实际命令、退出码、时间、构建 HEAD、产物路径、PASS/PARTIAL/BLOCKED 判定。必须包含：

- **M2**：四组独立 submissionId 与 digest 相等；口径 **「隔离 PASS ≠ 生产上架验收」（R1）**；生产私钥/生产 keyring/生产 entriesDir 退役/跨机仍未验。
- **真机全链**：逐项判据状态；**R3 显式 override 规格第 31 行**（真实报告送外部模型，Owner 知情承担，日期 2026-12-19）；smart 回退未获批准未跑。
- **GUI/调度**：三字段齐全、显式 `trigger=schedule` + `status:"ok"`、51 次窗口裁剪至 50；通知权限若未授权如实记未验证。
- **KB**：链路已验；**「命中法规条文」判据空转（R6）**。
- **`.ps1`**：3 条本机真跑退出码；**Windows ACL、`$IsWindows` 真分支、X1 CRLF 维持未验证（R5）**。

- [ ] **Step 2: 修正两条文档 Nit（我复算所得）**

- §4 判据表第 1 行仍引旧 digest `ea535a8c…`/25,419 B；当前为 `7988aca6736541cf567312325455101afa025e2904a24ecc35ff519ff0766f86`/25,469 B（`build-fund-audit-packages.mjs --check` EXIT=0 实测）。**§0–§5 历史记录不改写**，只在 §7 登记当前值并指出 §4 状态表引用过时。
- §4 判据 7 写「KB 导出 19 例」，实跑 `-t "fund audit KB corpus exporter"` 为 **21 passed / 11 skipped，EXIT=0**（KB 块 9 个 `it` + 1 个 `it.each` 12 例）。同样只在 §7 登记更正。

- [ ] **Step 3: AGENTS.md 债表回写**

- holder 债（「M2 and Windows acceptance scripts must inject ...」）：darwin 侧已关闭（Task 2），**Windows 版脚本仍缺注入**（`huaanwork-agent-package-windows-acceptance.mjs:385-403`），按 R5 维持开放。
- 新增：R3 override 登记（真实报告出网，Owner 裁定 2026-12-19，触发条件=生产上架前必须复核）。
- 新增：R6 KB 法规语料缺口（判据空转，触发条件=取得真实法规目录）。
- 新增：X1 CRLF 与 Windows ACL 豁免（R5，无机器，沿用 M2 既有豁免口径，**不得声称跨机通过**）。
- 新增：两条文档 Nit（§4 digest 与 KB 例数）。

- [ ] **Step 4: 全量门禁复跑**

```bash
corepack yarn check > /tmp/phase2-final-gate.txt 2>&1
echo "EXIT=$?" >> /tmp/phase2-final-gate.txt
tail -25 /tmp/phase2-final-gate.txt
```

Expected: `EXIT=0`。已知无关偶发：`knowledge-hybrid-search.spec.ts:518` 竞态（期望 0.4 实得 0.64），若命中则不改源码重跑一次并如实记录两次结果。**不得把历史全链记录写成本轮亲跑。**

- [ ] **Step 5: 卫生检查与提交**

```bash
git diff --check
git status --short
git -C deepseek-harness status --porcelain
```

Expected: 无行尾空格/冲突标记；子模块空；**工作树仍只余上一会话遗留的评审稿 §十二 未提交改动**（本计划全程未纳入）。确认无真实 apiKey/私钥/模型响应/测试 DOCX 进入暂存区。

```bash
git add docs/evidence/fund-report-phase2.md AGENTS.md
git commit -m "docs: record phase2 acceptance execution, owner rulings and waivers"
```

---

## 完成判据（本计划）

- [ ] Task 1：3 条 PowerShell 用例本机真跑 EXIT=0；X1 与 Windows 分支如实维持未验证。
- [ ] Task 2：m2-acceptance 红→绿，holder 抛错消失，`src/` 与子模块零差异。
- [ ] Task 3：四包各自独立 submissionId、`digestSha256` 相等、keyId 匹配、`productionTouched:false`；口径写明隔离 ≠ 生产。
- [ ] Task 4：`llm_mode=zero_llm`、双 Key 等级正确、隔离 profile 双 Key 0600、安装器未写 `automations.json`。
- [ ] Task 5：合成件 >24,576 字节、翻页至 `next_offset===null`、数据丢失负例实测并被 persona 前置拦住。
- [ ] Task 6：主链编排/回写逐条回执/ask 边界/403 降级/握手 <1s/`maxDepth` 有效值 2 均有真机证据；未跑项如实登记。
- [ ] Task 7：三字段齐全、显式 `trigger=schedule`+`status:"ok"`、51 次真调度后恰 50 行。
- [ ] Task 8：全链取证三件套对齐；**「命中法规条文」判据空转已明确登记**。
- [ ] Task 9：证据 §7 追加、R1–R6 与豁免入债表、两条 Nit 更正、`corepack yarn check` EXIT=0、遗留未提交改动未被纳入。

## 评审轨迹存放处

本计划正文只保留执行内容。逐场景裁决、Owner 裁定原文与豁免口径存放在 [`../../evidence/fund-report-phase2.md`](../../evidence/fund-report-phase2.md) §7 与 `AGENTS.md` 债表；判决基线以 [`2026-12-19-fund-report-phase2-code-review.md`](./2026-12-19-fund-report-phase2-code-review.md) §十二为准。
