# Knowledge Base M2-1: Legacy Office Extractors (`.doc` / `.xls` / `.ppt`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 M1 底座与 M2-0 锁定选型的基础上，严格履行 M2-0 合入前 `xlsx@0.20.3` Advisory 重查与逐行边界审计义务，引入锁定 tarball `cfb@1.2.2` + `xlsx@0.20.3`（4 个 Apache-2.0 包，零 native 依赖），落地 `.doc`（`doc-cfb-clx-pcd`）、`.xls`（`xls-sheetjs-0-20-3`）、`.ppt`（`ppt-cfb-current-persist`）纯 JS 只读提取器，并接入 30 个合成样本与全部 13 个 `statusReason` 回归门禁。

**Architecture:** 全部旧版 Office 解析代码收敛在 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/`，在既有的 `ExtractionPool`（默认并发 1、封顶 2、单文件超时 `60_000 ms`、堆上限 `256 MB`、`disableAsarArchiveView(import.meta.url)`）内按已打开 `FileHandle` 读出的 `Buffer` 同步解析。任何 `.doc`/`.xls`/`.ppt` 必须先经过共享的有界 OLE2 容器预检（`ole2-preflight.ts`，阻断伪装容器、截断头、FAT 环链、跨流扇区重叠与短链），再分别进入 `.doc` Clx/Pcd、`.xls` BIFF/`FILEPASS` 预检 + SheetJS CJS、`.ppt` current-persist 只读读取器；`.doc` FastSave（`FibBase.fComplex = 1`）与 `.ppt` 增量保存（`UserEditAtom.offsetLastEdit !== 0`）按 M2-0 裁决保持 fail-closed，绝不复活历史已删字节。

**Tech Stack:** TypeScript、Node.js `22.19+ / 24+`（Node native type-stripping）、`cfb@1.2.2`（`https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz`，Apache-2.0）、SheetJS CE `xlsx@0.20.3` CommonJS 入口（`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`，Apache-2.0，零传递依赖）、Vitest、tsdown、Electron 44（打包冒烟走 `ELECTRON_RUN_AS_NODE=1`）。

**Spec:** [`docs/superpowers/specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §6.2、§11.1、§12）
**M2-0 Report:** [`docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`](./2026-11-25-knowledge-base-m2-0-legacy-office-report.md)（§A–§F）
**Baseline:** 外层仓库 `0aa38d88b5`；上游子模块 `deepseek-harness` pin `1600d8a1e140dcde43a1a0941940a0480712c011`。

**Plan Series:**
- **M1-1**：[`2026-11-25-knowledge-base-m1-1-registry-indexing.md`](./2026-11-25-knowledge-base-m1-1-registry-indexing.md)
- **M1-2**：[`2026-11-25-knowledge-base-m1-2-single-slot-organizer.md`](./2026-11-25-knowledge-base-m1-2-single-slot-organizer.md)
- **M1-3**：[`2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md`](./2026-11-25-knowledge-base-m1-3-session-mount-ui-citations.md)
- **M2-0**：[`2026-11-25-knowledge-base-m2-0-legacy-office-spike.md`](./2026-11-25-knowledge-base-m2-0-legacy-office-spike.md)（`DONE`）
- **M2-1（本计划）**：旧版 Office 提取器（`.doc` / `.xls` / `.ppt`）（`DONE`，2026-12-01；评审与闭环见 [2026-12-01 code review](./2026-12-01-knowledge-base-m2-1-code-review.md)）
- **M2-2**：[`2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md`](./2026-11-30-knowledge-base-m2-2-vision-transcription-offscreen.md)
- **M2-3**：[`2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md`](./2026-11-30-knowledge-base-m2-3-embedding-hybrid-search-settings.md)

---

## Global Constraints

- 全部产品实现收敛在 `dsh-plugin-huaanwork/`，不修改 `packages/huaanwork-policy/`，严禁修改 `deepseek-harness/` 子模块。
- **严禁违反选型锁定**：只允许通过精确 tarball URL 引入 `cfb@1.2.2`（`https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz`，SHA-256 `1dc1e4ae89d7b400bac9bbaa1963af701842e38afa756c272cb441ab6266d512`）与 `xlsx@0.20.3`（`https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`，SHA-256 `8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8`，CommonJS `createRequire(import.meta.url)('xlsx')`）；**禁止 npm 过时 `xlsx@0.18.5` 与任何 `^`/`~` 浮动标签**。
- **Node native type-stripping 兼容约束**：`extractors/*.ts` 与 `types.ts` 会被 `extraction-worker.ts` 及 Vitest 直接以 `.ts` 源码加载，禁止使用 `enum`、constructor parameter properties、`namespace`；纯类型导入必须写 `import type`，相对导入必须保留 `.ts` 后缀。
- **CJS 运行时加载方式**：`cfb@1.2.2` 与 `xlsx@0.20.3` 均通过 `createRequire(import.meta.url)` 加载；`cfb` 的运行时取值统一写 `const CFB = createRequire(import.meta.url)('cfb') as typeof import('cfb')`，类型仍可 `import type` 复用，禁止依赖 `import * as CFB` 的具名导出。`xlsx` 必须惰性加载，不得在任何模块顶部直接 `require('xlsx')`。
- **严格 TypeScript 约束**：`tsconfig.json` 与 `tsconfig.tests.json` 均开启 `exactOptionalPropertyTypes: true` 与 `noUncheckedIndexedAccess: true`，不得向可选字段显式赋 `undefined`，所有数组/Buffer 下标访问须收窄。
- **零 `sharp` / 零新 native 二进制**：`node_modules/{adler-32,cfb,crc-32,xlsx}` 绝不允许出现 `.node`/`.dll`/`.dylib`/`.so`/`binding.gyp`/`prebuilds/`；`verify:licenses` 与 `verify:notices` 必须同时通过。
- **路由数量不变**：M2-1 不增删路由，`ROUTE_TABLE` 与 `ROUTES` 保持 **108** 条。
- **M2-0 参考基线与 8 项必改项（7 处 Spike 缺陷 + 1 项加密流顺序加固）**：实现 Task 2–6 前应先对照参考补丁 [`worker-integration.patch`](../../evidence/knowledge-m2-0/final-combination/worker-integration.patch) 与 [`packaged-smoke.patch`](../../evidence/knowledge-m2-0/final-combination/packaged-smoke.patch) 的结构骨架，但**严禁照抄其中 8 项问题**：
  1. `readValidatedCfbStreams` 硬编码 `512 + sector * sectorSize`（破坏 OLE2 v4 `sectorShift === 12` 的 4096B 扇区）且扇区越界校验写作 `sector > maxSector`（差一越界）；
  2. `new Uint32Array(numFatSectors * (sectorSize / 4))` 仅按文件体积隐式受限（`numFatSectors <= maxSector + 1`），缺少显式 `MAX_FAT_ENTRIES` 硬上限；
  3. `.doc` `readFib` 先要求 `word.length >= 0x01aa` 与 `wIdent === 0xa5ec`，导致短 FIB 的真实 Word 2.0 / 6.0 / 95（`wIdent === 0xa5db` / `0xa5dc`）被误判为 `corrupt-ole2`；
  4. `.doc` `extractDoc` 在检查 `fib.fastSave` 之前先调 `parseClx`；
  5. `.doc` 缺失 Word 字段码 `\x13...\x14...\x15` 过滤与 `partial: 'legacy-doc-headers-footers-unsupported'` 降级；
  6. `.xls` `scanBiff` 在超出 `MAX_RECORDS` 时按 `malformed: false` 退出循环（而非 fail-closed 返回 `legacy-xls-unsupported`），且未校验 BIFF5 codepage 白名单；
  7. `.ppt` `extractPpt` 缺少 `maxDocTextBytes` 截断、只读 `Slide (0x03EE)` 而忽略 `SlideListWithText`（`recInstance === 0`）内的占位符文本，且跳过 `encryptSessionPersistIdRef` 校验；
  8. **加密流顺序加固**：spike 未检测 `EncryptionInfo` / `EncryptedPackage` 包装流；生产实现在打开 CFB 后须**先查加密流**再判主文档流缺失，防止加密 OOXML-in-OLE2 容器误报 `legacy-office-container-mismatch`。
- **前端零改动边界（`KnowledgeBaseView.tsx`）**：M2-1 不修改 `dsh-plugin-huaanwork/src/client-huaanwork/`，仅在提取器侧钉住全部 13 个 `statusReason` 机器常量（M1 既有的 `docReasonLabel` 按 `${statusReason}` 原样展示，已对 M1 保持一致）；全部 13 个常量的中文用户可读文案映射留待 M2-2 Task 6 扩展 `docReasonLabel` 时与视觉原因一并补齐，避免跨计划修改同一函数引发冲突。其中 `legacy-doc-headers-footers-unsupported` 在本计划还覆盖文本框等辅助 story 未完整提取的场景，M2-2 文案须表达“页眉页脚/文本框等辅助内容可能未完整提取，正文仍保留”，不得新增第 14 个原因码或暗示正文丢失。
- **Worker 与打包红线**：`extraction-worker.ts` 保持首条语句 `disableAsarArchiveView(import.meta.url)`，保持 `DEFAULT_EXTRACTION_TIMEOUT_MS = 60_000` 与 `EXTRACTION_WORKER_MAX_OLD_GEN_MB = 256` 不变；`src/packaged-runtime-smoke.ts` 不能 `import` `tests/` 下文件（打包检查要求 `src/` 自包含）。
- 本计划完成后独立通过 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`（不得与其它含 `verify:aa` 的门禁并发）。

---

## Delivery Order

1. **Task 0**：合入前 `xlsx@0.20.3` 等 4 个新增精确包 Advisory 重查（M2-0 裁决 B 硬前置门禁）。
2. **Task 1**：引入 `cfb@1.2.2` + `xlsx@0.20.3`、完成完整生产闭包 npm bulk 基线对比（M2-0 裁决 A）、更新 `THIRD_PARTY_NOTICES.md`、`EXTRACTOR_PIPELINE_VERSION`（`'m1-v1'` → `'m2-v1'`）并通过 `verify:licenses` / `verify:notices` / 零 native 门禁。
3. **Task 2**：共享有界 OLE2/CFB 容器预检器（`ole2-preflight.ts`，MS-CFB §2.2 统一扇区公式修复 v4/off-by-one）与 13 个锁定 `statusReason` 常量。
4. **Task 3**：`.doc` 提取器（`legacy-doc.ts`，`doc-cfb-clx-pcd`）与逐行边界审计（`EncryptionInfo` 优先 → Word 2.0/6/95 `0xA5DB`/`0xA5DC` 与 `0xA5EC` 分支 → 加密 → `nFib` → `FastSave` 在 `0x01AA`/`parseClx` 之前 → 精确正文 + `PlcfHdd` 顺序提取/降级、MS-DOC 映射、嵌套字段码过滤、`maxDocTextBytes` 截断）。
5. **Task 4**：`.xls` 提取器（`legacy-xls.ts`，`xls-sheetjs-0-20-3`）与有界 OLE2 / BIFF 记录长度 / `FILEPASS` / 流式行读取 / 实测锁定 BIFF5 codepage 预检审计。
6. **Task 5**：`.ppt` 提取器（`legacy-ppt.ts`，`ppt-cfb-current-persist`）与逐行边界审计（`EncryptedSummary`/`EncryptionInfo`/`0xf3d1c4df`、`offsetLastEdit !== 0` fail-closed、动态读取 `docPersistIdRef`、`cPersist >= 1`、`SlideListWithText` 占位符 + `Slide` 子树合并去重、`TextCharsAtom`/`TextBytesAtom`、`maxDocTextBytes` 截断）。
7. **Task 6**：接入 `extractors/index.ts`、30 合成样本 + 13 `statusReason` 全回归、§6.4 重绑配置指纹分支（`sync-engine` 定向修改 + 回归，Owner 裁定纳入）、打包冒烟代码扩展（实测归 `PACKAGED-PENDING`）、落盘逐行审计对照 [`docs/evidence/knowledge-m2-1/boundary-audit.md`](../../evidence/knowledge-m2-1/boundary-audit.md) 与 M2-1 全仓门禁。

---

### Task 0: 合入前 `xlsx@0.20.3` 与新增 4 包精确 Advisory 重查（硬前置门禁）

**Files:**
- Create: `docs/evidence/knowledge-m2-1/advisory-recheck.json`
- Create: `docs/evidence/knowledge-m2-1/advisory-recheck.md`

**Contract:**
- 本任务落实 [`docs/evidence/knowledge-m2-0/controller-adjudications.md`](../../evidence/knowledge-m2-0/controller-adjudications.md) **裁决 B**（安装前先重查引入的 4 个精确包）；装包后的**完整生产闭包**对照 43 条基线复核（**裁决 A**）紧接在 Task 1 Step 3 `yarn add` 后执行并追加记录到 `advisory-recheck.md`：
  - npm bulk advisories 端点请求体必须为 `{ "<name>": ["<version>"] }`（禁止 `"<name>@<version>"`），并同步提交正向对照 `{ "lodash": ["4.17.20"] }` 验证端点返回真实高危记录而非退化为空对象；
  - 逐包对 `xlsx@0.20.3`、`cfb@1.2.2`、`adler-32@1.3.1`、`crc-32@1.2.2` 查询 `https://api.osv.dev/v1/query`；
  - **硬阻断门槛**：若出现影响 `xlsx@0.20.3` 实际读路径（`XLSX.read` / BIFF / CFB 解码）且无官方修复/缓解的新 High/Critical 漏洞，或命中 `cfb`/`adler-32`/`crc-32` 未缓解 High/Critical 漏洞，**本任务立即中止并退回重新选型**，绝不写入 `package.json`。

- [x] **Step 1: 在不修改 `package.json` 的前提下执行精确版本 Advisory 重查**

运行一次性 Node 查询脚本（输出落盘至 `docs/evidence/knowledge-m2-1/advisory-recheck.json`）：

```bash
node -e '
const { createHash } = require("node:crypto");
const { mkdirSync, writeFileSync } = require("node:fs");
(async () => {
  const pkgPayload = {
    xlsx: ["0.20.3"],
    cfb: ["1.2.2"],
    "adler-32": ["1.3.1"],
    "crc-32": ["1.2.2"],
  };
  const posPayload = { lodash: ["4.17.20"] };
  const post = async (url, body) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    return res.json();
  };
  const npmBulkUrl = "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk";
  const osvUrl = "https://api.osv.dev/v1/query";
  const npmBulk = await post(npmBulkUrl, pkgPayload);
  const positiveControl = await post(npmBulkUrl, posPayload);
  const osv = {};
  for (const [name, versions] of Object.entries(pkgPayload)) {
    osv[`${name}@${versions[0]}`] = await post(osvUrl, {
      package: { name, ecosystem: "npm" },
      version: versions[0],
    });
  }
  mkdirSync("docs/evidence/knowledge-m2-1", { recursive: true });
  const record = {
    checkedAt: new Date().toISOString(),
    npmBulkPayload: pkgPayload,
    npmBulkPayloadSha256: createHash("sha256").update(JSON.stringify(pkgPayload)).digest("hex"),
    npmBulk,
    positiveControlCount: Object.values(positiveControl).flat().length,
    osv,
  };
  writeFileSync("docs/evidence/knowledge-m2-1/advisory-recheck.json", JSON.stringify(record, null, 2) + "\n");
  console.log("npmBulk keys:", Object.keys(npmBulk), "positiveControl:", record.positiveControlCount);
})();
'
```

Expected:
- `positiveControlCount >= 4`（证明 npm bulk 端点在线且载荷格式有效）；
- `npmBulk` 为 `{}`（4 个精确版本零 npm bulk advisory）；
- `osv` 对 `cfb@1.2.2`、`adler-32@1.3.1`、`crc-32@1.2.2` 返回空（`{}`），对 `xlsx@0.20.3` 仅命中 M2-0 已核实的历史无 `fixed` 事件记录 `GHSA-4r6h-8v6p-xvw6`（CVE-2023-30533，修复于 `0.19.3`）与 `GHSA-5pgg-2g8v-p4x9`（CVE-2024-22363，修复于 `0.20.2`），无新增记录。

- [x] **Step 2: 核对 SheetJS 官方公告页并写入重查结论摘要**

若出现任何新 ID（除 `GHSA-4r6h-8v6p-xvw6`、`GHSA-5pgg-2g8v-p4x9` 之外），核实官方公告与影响范围；确认无影响 `0.20.3` 的新增 High/Critical 漏洞后，编写 `docs/evidence/knowledge-m2-1/advisory-recheck.md` 记录时间戳、查询命令、正向对照结果及 `PASS` 裁决（若出现阻断则记录 `BLOCKED` 并停机）。

- [x] **Step 3: 提交 Advisory 重查实证**

```bash
git add docs/evidence/knowledge-m2-1/advisory-recheck.json docs/evidence/knowledge-m2-1/advisory-recheck.md
git commit -m "docs(knowledge): record M2-1 pre-install advisory recheck for xlsx 0.20.3"
```

---

### Task 1: 引入锁定 Tarball 依赖与合规/零 Native 门禁

**Files:**
- Modify: `dsh-plugin-huaanwork/package.json`
- Modify: `yarn.lock`
- Modify: `dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts:21`
- Create: `docs/evidence/knowledge-m2-1/advisory-recheck-closure.json`

- [x] **Step 1: 预检两个精确 Tarball SHA-256 与可下载性**

```bash
node -e '
const { createHash } = require("node:crypto");
(async () => {
  const expected = {
    "https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz": "1dc1e4ae89d7b400bac9bbaa1963af701842e38afa756c272cb441ab6266d512",
    "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz": "8dc73fc3b00203e72d176e85b50938627c7b086e607c682e8d3c22c02bb99fe8",
  };
  for (const [url, sha] of Object.entries(expected)) {
    const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    const got = createHash("sha256").update(buf).digest("hex");
    if (got !== sha) throw new Error(`SHA mismatch for ${url}: got ${got}, want ${sha}`);
    console.log("OK", url, got);
  }
})();
'
```

Expected: 两行均打印 `OK` 且 SHA-256 精确匹配。

- [x] **Step 2: 安装精确 URL 依赖并升级 `EXTRACTOR_PIPELINE_VERSION`**

```bash
corepack yarn workspace dsh-plugin-huaanwork add --exact \
  cfb@https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz \
  xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz
```

编辑 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts:21`：

```ts
export const EXTRACTOR_PIPELINE_VERSION = 'm2-v1'
```

注：升级 `EXTRACTOR_PIPELINE_VERSION = 'm2-v1'` 会改变 `computeExtractConfigHash()`，但**指纹变化本身不会绕过普通对账的 `size + mtimeMs` 门闩**。按 Owner 裁定（评审稿 §8.5），规格 §6.4 的“重绑时比较 `extract_config_hash`”分支**纳入 M2-1**，由 Task 6 对 `sync-engine` 做一处定向修改实现；除此之外 M2-1 不改对账语义：
- 新入库文件直接使用新指纹与新提取器；已入库文件在 `size` 或 `mtimeMs` 变化而进入 `prepareFile` 后，经过 `sync-engine.ts:788-816` 的 `hashProbe`：若 `sha256` 相同但 `extract_config_hash` 不同，则继续完整提取；若两者都相同，才只更新元数据并短路。
- 常规 `knowledge.sync`、启动与周期对账在 `sync-engine.ts:899-916` 对 `size + mtimeMs` 未变文件直接跳过，**绝不因仅指纹变化而悄悄重跑**。`rebindSourceDir` 在 `sync-engine.ts:1561` 复用同一 `reconcile`（`allowRename: false`、`trigger: 'rebind'`）；Task 6 仅在 `trigger === 'rebind'` 时把“同 `rel_path`、元数据未变、但存量 `extract_config_hash` 与当前不同”的行额外纳入 `prepareFile`，使重绑能按 §6.4 重提配置漂移文件。
- 这类存量旧文档在 M2-1 内有三条重提路径：用户点击「重建索引」（`knowledge.rebuild` 在 `sync-engine.ts:1697` 直接完整提取，按 §6.4 保留 `doc_id` 与 `wiki/`）、文件 `size` / `mtimeMs` 变化后进入上述 `hashProbe`、以及**重绑到内容相同目录时的配置指纹漂移分支**（Task 6 新增）。M2-2 的 `knowledge.retrySkipped` 严格仅面向视觉跳过/截断扫描件，不得拿它代替旧 Office 重提。
- 该重绑分支只影响 `trigger === 'rebind'`，不得扩散到普通/启动/周期同步；专门回归见 Task 6 Step 2 第 5 点。

- [x] **Step 3: 履行裁决 A 完整生产闭包 Advisory 复核、同步 `THIRD_PARTY_NOTICES.md` 与零 Native 门禁**

1. 安装后立即履行 **裁决 A 完整生产闭包复核**，执行并落盘以下一次性脚本。闭包必须通过与 M2-0 相同的 `snapshotDependencies({ workspaceRoot: 'dsh-plugin-huaanwork' })` 取得，**不得排除 workspace 包**：M2-0 基线的 721 个 `name@version` pair / 695 个 name 已包含 `dsh-community-market` 与 `dshmarket`，改变枚举口径会使基线比较失真。payload 的 name 与每个 name 的 version 数组均按字典序排序，原始请求体就是 `JSON.stringify(payload)`；按 `name@version + advisory ID` 对照 [`baseline-npm-bulk-advisories-corrected.json`](../../evidence/knowledge-m2-0/baseline-npm-bulk-advisories-corrected.json) 的 43 条基线记录。查询失败或正向对照不成立均为 `NOT-EVALUATED`，不得写成 PASS：

   ```bash
   node --input-type=module -e '
   import { createHash } from "node:crypto";
   import { readFileSync, writeFileSync } from "node:fs";
   import { createRequire } from "node:module";
   import { resolve } from "node:path";
   import { snapshotDependencies } from "./dsh-plugin-huaanwork/scripts/legacy-office-spike/audit.mjs";
   const require = createRequire(resolve("dsh-plugin-huaanwork/package.json"));
   const semver = require("semver");
   const baseline = JSON.parse(readFileSync("docs/evidence/knowledge-m2-0/baseline-npm-bulk-advisories-corrected.json", "utf8"));
   const snapshot = await snapshotDependencies({ workspaceRoot: "dsh-plugin-huaanwork" });
   const grouped = new Map();
   for (const { name, version } of snapshot.packages) {
     const versions = grouped.get(name) ?? [];
     if (!versions.includes(version)) versions.push(version);
     grouped.set(name, versions);
   }
   const payload = Object.fromEntries([...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([name, versions]) => [name, versions.sort()]));
   const post = async (body) => {
     const response = await fetch("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk", {
       method: "POST", headers: { "content-type": "application/json" },
       body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
     });
     return { status: response.status, body: await response.json() };
   };
   const queried = await post(payload);
   if (queried.status !== 200) throw new Error(`npm bulk HTTP ${queried.status}`);
   const positiveControl = await post({ lodash: ["4.17.20"] });
   const positiveRecords = positiveControl.status === 200 ? Object.values(positiveControl.body).flat() : [];
   if (positiveRecords.length < 4 || positiveRecords.filter(record => record.severity === "high").length < 2) {
     throw new Error("npm bulk positive control failed");
   }
   const current = Object.entries(queried.body).flatMap(([name, advisories]) => advisories.flatMap(advisory =>
     payload[name].filter(version => semver.satisfies(version, advisory.vulnerable_versions, { includePrerelease: true })).map(version => ({
       key: `${name}@${version}#${advisory.id}`, name, version, advisoryId: advisory.id,
       severity: advisory.severity, advisoryUrl: advisory.url,
     })),
   ));
   const baselineByKey = new Map(baseline.attributedAdvisories.map(record => [record.key, record]));
   const rank = { unknown: 0, low: 1, moderate: 2, high: 3, critical: 4 };
   const introduced = current.filter(record => !baselineByKey.has(record.key));
   const upgraded = current.filter(record => baselineByKey.has(record.key) && rank[record.severity] > rank[baselineByKey.get(record.key).severity]);
   const high = records => records.filter(record => record.severity === "high" || record.severity === "critical");
   const record = {
     schema: "legacy-office-advisory-closure-recheck-v1", queriedAt: new Date().toISOString(),
     endpoint: "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk",
     request: { packageVersionPairCount: Object.values(payload).flat().length, uniquePackageNameCount: Object.keys(payload).length,
       payloadSha256: createHash("sha256").update(JSON.stringify(payload)).digest("hex"), payload },
     httpStatus: queried.status, response: queried.body,
     positiveControl: { httpStatus: positiveControl.status, response: positiveControl.body },
     baseline: { packageVersionPairCount: baseline.request.packageVersionPairCount,
       uniquePackageNameCount: baseline.request.uniquePackageNameCount, payloadSha256: baseline.request.payloadSha256 },
     introduced, upgraded, introducedHighOrCritical: high(introduced), upgradedHighOrCritical: high(upgraded),
   };
   record.ok = record.introducedHighOrCritical.length === 0 && record.upgradedHighOrCritical.length === 0;
   writeFileSync("docs/evidence/knowledge-m2-1/advisory-recheck-closure.json", JSON.stringify(record, null, 2) + "\n");
   console.log(JSON.stringify({ pairs: record.request.packageVersionPairCount, names: record.request.uniquePackageNameCount,
     introduced: introduced.length, upgraded: upgraded.length, highOrCriticalBlocks: record.introducedHighOrCritical.length + record.upgradedHighOrCritical.length, ok: record.ok }));
   if (!record.ok) process.exitCode = 1;
   '
   ```

   将一次性脚本全文、执行命令、stdout/stderr、退出码及 `advisory-recheck-closure.json` 的 SHA-256 追加记录至 `docs/evidence/knowledge-m2-1/advisory-recheck.md`。`introducedHighOrCritical` 与 `upgradedHighOrCritical` 必须均为空；其余新增/升级记录也须原样保留，不得只存摘要。
2. 同步许可证清单与打包校验（`verify-licenses.mjs:283-336` 对 `--notices <file>` 本身就会直接重写目标文件，不存在 `--write` 参数）：

```bash
corepack yarn workspace dsh-plugin-huaanwork verify:licenses
corepack yarn workspace dsh-plugin-huaanwork verify:notices
corepack yarn workspace dsh-plugin-huaanwork verify:closure
corepack yarn workspace dsh-plugin-huaanwork build
corepack yarn workspace dsh-plugin-huaanwork verify:bundled
git diff dsh-plugin-huaanwork/package.json dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md
find dsh-plugin-huaanwork/node_modules/adler-32 dsh-plugin-huaanwork/node_modules/cfb dsh-plugin-huaanwork/node_modules/crc-32 dsh-plugin-huaanwork/node_modules/xlsx \
  -type f \( -name '*.node' -o -name '*.dll' -o -name '*.dylib' -o -name '*.so*' -o -name 'binding.gyp' -o -path '*/prebuilds/*' \)
```

Expected:
- 裁决 A 闭包比对结果 0 新增 / 0 升级高危漏洞；
- `verify:licenses` 退出码 `0`；
- `verify:notices` 直接写回并通过校验（退出码 `0`），`git diff` 仅新增 `adler-32 | 1.3.1 | Apache-2.0 | installed`、`cfb | 1.2.2 | Apache-2.0 | installed`、`crc-32 | 1.2.2 | Apache-2.0 | installed`、`xlsx | 0.20.3 | Apache-2.0 | installed` 四条记录；
- 零 native 文件命中；
- `verify:closure`、`build` 与 `verify:bundled` 退出码 `0`。

- [x] **Step 4: 提交依赖与管线版本变更**

```bash
git add dsh-plugin-huaanwork/package.json yarn.lock dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md dsh-plugin-huaanwork/src/huaanwork-host/knowledge/types.ts docs/evidence/knowledge-m2-1/advisory-recheck.md docs/evidence/knowledge-m2-1/advisory-recheck-closure.json
git commit -m "chore(knowledge): add cfb 1.2.2 and xlsx 0.20.3 for legacy Office extraction"
```

---

### Task 2: 共享有界 OLE2 / CFB 容器预检器与 13 个锁定 `statusReason` 常量

**Files:**
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts`
- Create: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts`

**Interfaces:**
- Produces in `ole2-preflight.ts`（`CFB$Container` / `CFB$Entry` 来自锁定 `cfb@1.2.2` 的 `types/index.d.ts`，已对照该声明核实导出名；实现时仍以装好的 `node_modules/cfb/types/index.d.ts` 实物为准，不得另造同义但未定义的结构类型）：
  ```ts
  import type { CFB$Container, CFB$Entry } from 'cfb'

  export const LEGACY_OFFICE_STATUS_REASONS = [
    'legacy-doc-file-coordinates',
    'legacy-doc-headers-footers-unsupported',
    'legacy-doc-fastsave-unsupported',
    'legacy-doc-version-unsupported',
    'legacy-doc-unsupported',
    'legacy-xls-biff5-unsupported',
    'legacy-xls-unsupported',
    'legacy-ppt-incremental-unsupported',
    'legacy-ppt-unsupported',
    'legacy-office-container-mismatch',
    'encrypted',
    'corrupt-ole2',
    'text-truncated',
  ] as const

  export type LegacyOfficeStatusReason = (typeof LEGACY_OFFICE_STATUS_REASONS)[number]

  export type Ole2PreflightResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly reason: 'legacy-office-container-mismatch' | 'corrupt-ole2' }

  export function preflightOle2Container(buffer: Buffer): Ole2PreflightResult
  export function findCfbEntry(container: CFB$Container, candidateNames: readonly string[]): CFB$Entry | undefined
  ```

- [x] **Step 1: 编写失败的 OLE2 预检单元测试**

创建 `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts`，引入 `generateLegacyOfficeFixture`（`../fixtures/knowledge/legacy-office/generators.ts`），注意清晰区分 **`generators.ts` 生成器 ID**（小写带连字符）与 **`manifest.json` 样本 ID**（大写前缀），写入首批失败测试：
1. 伪装容器（`m1-rtf` / `m1-html` / `m1-ooxml`，对应 manifest `M1-rtf-as-*` / `M1-html-as-*` / `M1-ooxml-as-*`）返回 `{ ok: false, reason: 'legacy-office-container-mismatch' }`；
2. 既有截断/环链/重叠样本（生成器 `d4-truncated-ole2-doc` / `p3-corrupt-ole2-ppt` / `r1-doc-sector-loop` / `r1-doc-sector-overlap` / `r1-xls-sector-loop` / `r1-xls-sector-overlap` / `r1-ppt-sector-loop` / `r1-ppt-sector-overlap`，对应 manifest 中 `D4-truncated-ole2-doc`、`P3-corrupt-ole2-ppt`、`R1-*-ole2-sector-loop`、`R1-*-ole2-sector-overlap`）返回 `{ ok: false, reason: 'corrupt-ole2' }`；
3. **测试内联构造的额外 OLE2 边界用例**（基于 `Buffer.from(generateLegacyOfficeFixture('d1-standard'))` 原地拷贝修改或最小 4096B 构造，不修改锁定 `generators.ts`）：
   - 非法 `sectorShift`：拷贝 `d1-standard` 后 `buf.writeUInt16LE(10, 30)` → `corrupt-ole2`；
   - 非法 `miniSectorShift`：拷贝 `d1-standard` 后 `buf.writeUInt16LE(5, 32)` → `corrupt-ole2`；
   - 声明流长大于实际扇区链长：定位 `d1-standard` 目录流中 `WordDocument`（>= `4096B` 走常规 FAT 链）目录项，在偏移 `+120` 写入 `0x0010_0000`（1 MB）超长 `sizeLow` → `corrupt-ole2`；
   - **最小 OLE2 v4 正常容器用例**：在测试中按 MS-CFB §2.2 构造最小 `sectorShift = 12`（4096B 扇区：头部 4096B + FAT 扇区 0 + Directory 扇区 1 + 数据扇区 2，共 16384B），验证返回 `{ ok: true }`（防止 M2-0 spike 硬编码 `512 + sector * 4096` 回归）；
   - **FAT 数量必须精确匹配 DIFAT**：拷贝 `d1-standard` 后把头部 `numFatSectors`（偏移 `44`）改为实际非 `FREESECT` DIFAT 条目数 `+ 1` → `corrupt-ole2`，不得只校验 `fatSectorIds.length <= numFatSectors`；
   - **精确差一越界**：拷贝合法容器后把 `firstDirSector`（偏移 `48`）设为 `maxSectors`（即恰好越过最后一个合法扇区）→ `corrupt-ole2`；另构造 `maxSectors > maxFatSectors` 的足够长稀疏缓冲并把 `numFatSectors = maxFatSectors + 1` → `corrupt-ole2`，确保命中显式 FAT 硬上限而非被 `maxSectors` 抢先截获；
   - **miniFAT / MiniStream 正负路径**：测试内联构造（不改锁定 `generators.ts`）一个含 Root Entry MiniStream、miniFAT 与至少一个 `0 < size < miniStreamCutoffSize` 小流的合法 CFB → `{ ok: true }`；分别把该小流的 miniFAT 下一项指向自身形成环、或把 Root MiniStream 常规链/miniFAT 链改短到不能覆盖声明 `size` → 均 `corrupt-ole2`。现有 30 样本全部被生成器垫到常规 FAT，不能代替这些用例；
4. 正常构造的 `d1-standard` / `x1-biff8` / `p1-current-slides` 返回 `{ ok: true }`。

- [x] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts`
Expected: FAIL（`ole2-preflight.ts` 尚未创建）。

- [x] **Step 3: 实现并逐行审计 `ole2-preflight.ts`**

对照 M2-0 [`worker-integration.patch`](../../evidence/knowledge-m2-0/final-combination/worker-integration.patch) 第 150–299 行重构并修复其 v4 与差一越界缺陷，在 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts` 实现：
1. 魔数 `D0 CF 11 E0 A1 B1 1A E1` 检查，不匹配立即 `legacy-office-container-mismatch`。
2. 头部最小 `512` 字节、字节序 `0xFFFE`、`sectorShift`（`9` → 512B 或 `12` → 4096B）、`miniSectorShift === 6`（64B）校验，任何失败返回 `corrupt-ole2`。
3. **统一扇区偏移与防溢出校验公式（按 MS-CFB §2.2，修复必改项 #1 & #2）**：
   - 无论 v3（`sectorSize = 512`）或 v4（`sectorSize = 4096`），第 `0` 号扇区紧接头部扇区之后，扇区 `s` 的字节偏移统一为 `sectorOffset(s) = (s + 1) * sectorSize`；
   - 要求 `buffer.byteLength >= sectorSize`（v3 ≥ 512B、v4 ≥ 4096B），否则 `corrupt-ole2`；
   - 计算 `maxSectors = Math.floor((buffer.byteLength - sectorSize) / sectorSize)`，要求 `maxSectors >= 1`；
   - 定义单一硬上限 `MAX_FAT_ENTRIES = 500_000`，并据此按扇区大小推导统一 FAT 扇区上限 `maxFatSectors = Math.floor(MAX_FAT_ENTRIES / (sectorSize / 4))`（v3 为 `3_906`，v4 为 `488`）；前置校验 `numFatSectors >= 1 && numFatSectors <= Math.min(maxSectors, maxFatSectors)`（否则 `corrupt-ole2`）；
   - 任何常规扇区号 `s` 必须满足 `s >= 0 && s < maxSectors` 且 `inBounds(buffer.byteLength, (s + 1) * sectorSize, sectorSize)`（严格小于 `< maxSectors`，绝不用 `<=`）。
4. 收集 DIFAT 表（前 109 个在头部偏移 `76..511`；若 `numDifatSectors > 0` 沿 `firstDifatSector` 追链，使用 `visitedDifat` Set 防环；最终必须满足 **`fatSectorIds.length === numFatSectors`**，声明数与实际收集数不一致即返回 `corrupt-ole2`，同时把每个 DIFAT 扇区登记到全局 `allocatedSectors` 校验不重叠）。
5. 构建扁平有界 FAT 表（基于上述 `numFatSectors * (sectorSize / 4) <= MAX_FAT_ENTRIES` 硬上限校验后分配 `new Uint32Array(...)`，修复 spike 仅依赖文件体积的缺显式上限问题），同样将所有 FAT 扇区登记到 `allocatedSectors`；校验任意特殊哨兵（`0xFFFFFFFC`–`0xFFFFFFFF`）外索引 `< maxSectors`。
6. 遍历 Directory 链（从 `firstDirSector` 起，使用 `visited` Set 与 `allocatedSectors` 登记）读每条 128B 目录项（`MAX_DIR_ENTRIES = 16_384`）：
   - 对 Root Entry（index 0，type=5）检查 MiniStream 链（当 `streamSize > 0` 时追常规扇区链登记到 `allocatedSectors`，长度校验 `>= streamSize`）；
   - 对每个 Stream（type=2）：
     - 若 `size < miniStreamCutoffSize`（通常 `4096`）且 `size > 0`：遍历 MiniFAT 链（`visitedMini` + `allocatedMiniSectors`），校验总字节覆盖 `size` 且不越出 MiniStream；
     - 若 `size >= miniStreamCutoffSize`：遍历常规 FAT 链（`visited` + 全局 `allocatedSectors`），校验不环链、不与任何其他流/FAT/DIFAT/Directory 重叠、链容量 `>= size`；
7. 导出 `findCfbEntry`：将 `container.FullPaths` 与 `container.FileIndex` 一起扫描，去掉实际根存储前缀（`FullPaths[0]`；MS-CFB 根名实现自定义，如真实 PPT 的 `R/`，不得硬编码 `Root Entry/`）并按小写精准匹配候选流名数组。

```ts
// 关键不变量：任何偏移读取前先做非负减法边界判断，绝不做 offset + len > buf.length 导致整数溢出的检查
export function inBounds(length: number, offset: number, size: number): boolean {
  return Number.isSafeInteger(offset) && Number.isSafeInteger(size)
    && offset >= 0 && size >= 0 && size <= length && offset <= length - size
}
```

- [x] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: PASS，零类型错误。

- [x] **Step 5: 提交 OLE2 预检器**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/ole2-preflight.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts
git commit -m "feat(knowledge): add bounded OLE2 container preflight and legacy status reasons"
```

---

### Task 3: `.doc` 提取器（`doc-cfb-clx-pcd`）与逐行边界审计

**Files:**
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts`

**Interfaces:**
```ts
export interface LegacyOfficeExtractionInput {
  readonly buffer: Buffer
  readonly extractConfigHash: string
  readonly maxDocTextBytes: number
}

export function extractLegacyDocDocument(input: LegacyOfficeExtractionInput): ExtractedDocument
```

- [x] **Step 1: 为 `.doc` 全边界编写失败测试**

在 `knowledge-legacy-office.spec.ts` 新增 `.doc` 专项用例（括号注记对应 `manifest.json` ID / `generators.ts` ID）：
1. `D1`（`d1-standard`）：产出 `status: 'indexed'`, `statusReason: 'legacy-doc-file-coordinates'`，含 `D1_当前正文_UTF16LE` 与 `D1_当前正文_8BIT`，section 坐标为 `{ kind: 'file' }`；
2. 8 位压缩片段 MS-DOC 映射探针：参考 M2-0 报告 §D.2 的 `0x92 0x31 ...` 派生方法，分别构造含 `0x80`、`0x81`、`0x92`、`0x9F` 的压缩片段，断言依次解码为 `U+20AC`（`€`）、`U+0081`、`U+2019`（`’`）、`U+0178`（`Ÿ`）；另断言完整 `0x80..0x9F` 表与 Step 3 的 32 项码点逐项一致，绝不按 GBK 猜译，也不依赖 spike 缺省 `0x80` 的不完整表；
3. `D2`（`d2-body-table-headers`）：同时含正文、Word 表格单元格与 `PlcfHdd` 页眉页脚，断言 `D2_正文`、`D2_表格表头`、`D2_表格单元格甲`、`D2_表格单元格乙`、`D2_页眉`、`D2_页脚` 均提取；
4. 页眉页脚未覆盖降级与正文 CP 长度边界：
   - 构造 `ccpHdd > 0` 但 `lcbPlcfHdd === 0`（或 `ccpTxbx > 0`）的 `.doc`，断言返回 `status: 'partial'`, `statusReason: 'legacy-doc-headers-footers-unsupported'` 且保留正文；其中文本框复用的是 M2-0 已锁定的“辅助 story 未完整覆盖”伞形降级常量，不新增第 14 个原因码，后续中文文案须同时涵盖页眉页脚/文本框，不得暗示正文丢失；
   - 构造 `PlcfHdd` 本身合法、但某个 `story >= 6` 的 CP 终点使 `storyBase + end > text.length` 的 `.doc` → 同样 `partial: legacy-doc-headers-footers-unsupported`，保留正文与其它合法页眉页脚，不得以 `indexed` 静默丢弃该 story；
   - 构造 `ccpText` 大于全部 piece 解码文本总长的 `.doc` → `skipped: legacy-doc-unsupported`, `sections: []`，防止 `slice(0, ccpText)` 静默短读后误报成功；脚注/批注/尾注不属于本规格交付面，不新增其提取实现或强制断言；
5. `D3`（`d3-fastsave`）以及 **FastSave + 受损 Clx 组合**：当 `FibBase.fComplex = 1` 且即便 `fcClx/lcbClx` 故意损坏越界或 `32 <= wordStream.byteLength < 0x01AA` 时，仍必须稳定返回 `status: 'skipped'`, `statusReason: 'legacy-doc-fastsave-unsupported'`, `sections: []`（验证 `fib.fastSave` 必在 `0x01AA` / `parseClx` 之前检查；`< 32` 的流仍按更早的 FIB 基础头检查返回 `corrupt-ole2`）；
6. `D4-encrypted-doc`（`d4-encrypted-doc`）→ `skipped: 'encrypted'`；`R1-doc-word-6-or-95`（`r1-word-6-or-95`）→ `skipped: 'legacy-doc-version-unsupported'`；`R1-doc-oversized-record`（`r1-doc-oversized-record`）→ `skipped: 'legacy-doc-unsupported'`；
7. **真实 Word 2.0 / 6 / 95 `wIdent === 0xA5DB` / `0xA5DC` 与加密 OOXML-in-OLE2 容器用例**（测试内联构造）：
   - 构造 `wordStream.byteLength === 128`（`< 0x01AA`）、`wIdent === 0xA5DB`（Word 2.0）或 `0xA5DC`（Word 6/95）、`nFib === 0x0065`、`flags === 0` 的 CFB → 均必须返回 `skipped: 'legacy-doc-version-unsupported'`（若同一流 `flags` 置 `0x0100` 则返回 `skipped: 'encrypted'`）；
   - 构造任意未知 `wIdent = 0x1234` → 返回 `skipped: 'corrupt-ole2'`（对齐 §E 与 spike）；
   - 构造仅含 `EncryptionInfo` + `EncryptedPackage`（无 `WordDocument` 流）的 OLE2 `.doc` → 必须先返回 `skipped: 'encrypted'` 而非 `legacy-office-container-mismatch`；
8. 嵌套字段码过滤：输入 `\x13 HYPERLINK "https://x" \x14显示文本\x15` 与嵌套 `\x13 IF \x13 PAGE \x15 \x14结果\x15`，断言只输出 `显示文本` 与 `结果`；
9. 预算截断：传入较小的 `maxDocTextBytes`（如 `24`），断言返回 `status: 'partial'`, `statusReason: 'text-truncated'` 且 UTF-8 字符不劈裂。

- [x] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts`
Expected: FAIL（`legacy-doc.ts` 尚未创建）。

- [x] **Step 3: 实现 `legacy-doc.ts` 并执行逐行边界审计**

对照参考基线 [`worker-integration.patch`](../../evidence/knowledge-m2-0/final-combination/worker-integration.patch) 第 325–538 行，落实其中的必改项 #3/#4/#5/#8，核心实现与逐行审计点（对照 M2-0 报告 §F 第 3 条）：
1. 调用 `preflightOle2Container(input.buffer)`，失败直接返回 `{ format: 'doc', extractMode: 'none', extractConfigHash, status: 'skipped', statusReason: preflight.reason, sections: [] }`。
2. 在函数内以局部 `try/catch` 调用 `CFB.read(input.buffer, { type: 'buffer' })`，再使用 `findCfbEntry` 定位流；`CFB.read` 抛错必须直接返回与 Step 1 同形的 `status: 'skipped', statusReason: 'corrupt-ole2', sections: []`，不得泄漏到 `extractors/index.ts` 的 `extract-failed` 或 Worker 的 `read-error`：
   - **先查加密包流（必改项 #8 加密流顺序加固）**：若存在 `EncryptionInfo` 或 `EncryptedPackage` 流，直接返回 `skipped: 'encrypted'`；
   - 再定位 `WordDocument` 流；缺失返回 `legacy-office-container-mismatch`。
3. 校验 FIB 基础头：`wordStream.byteLength >= 32`（否则 `corrupt-ole2`）。
4. **先分流 `wIdent`，再严格按顺序执行 Word 97+ 前置判断（修复必改项 #3 与 #4）**：
   - 读取 `wIdent = wordStream.readUInt16LE(0)`、`nFib = wordStream.readUInt16LE(2)`、`flags = wordStream.readUInt16LE(10)`：
     - **分支 A（Word 2.0 / 6.0 / 95，`wIdent === 0xA5DC || wIdent === 0xA5DB`）**：若 `(flags & 0x0100) !== 0` → `skipped: 'encrypted'`；否则立即返回 `skipped: 'legacy-doc-version-unsupported'`（不要求 `wordStream.byteLength >= 0x01AA`）；
     - **分支 B（非 Word 魔数，`wIdent !== 0xA5EC`）**：返回 `skipped: 'corrupt-ole2'`（对齐 M2-0 spike 与 §E）；
     - **分支 C（Word 97–2003，`wIdent === 0xA5EC`）**，在校验 `0x01AA` 变长头与调用 `parseClx` **之前**严格顺序执行：
       1. **Check 1（加密）**：`(flags & 0x0100) !== 0 || (flags & 0x8000) !== 0` → `skipped: 'encrypted'`；
       2. **Check 2（版本）**：`nFib < 0x00C1` → `skipped: 'legacy-doc-version-unsupported'`；
       3. **Check 3（FastSave，必须在 `0x01AA` 校验与 `parseClx` 之前）**：`(flags & 0x0004) !== 0` → `skipped: 'legacy-doc-fastsave-unsupported'`。
   - 以上全部通过后，校验 `wordStream.byteLength >= 0x01AA`（否则 `corrupt-ole2`）。
5. 读取 `FibRgLw97` / `FibRgFcLcb97` 偏移（每次读前用 `inBounds(wordStream.byteLength, offset, size)`）：
   - `ccpText`（`0x004C`）、`ccpFtn`（`0x0050`，仅作页眉页脚 `storyBase` 的偏移基数）、`ccpHdd`（`0x0054`）、`ccpTxbx`（`0x0064`）、`ccpHdrTxbx`（`0x0068`）；本计划不提取脚注/批注/尾注故事，不读取仅服务于该规格外增强的 `ccpMcr` / `ccpAtn` / `ccpEdn`；
   - `fcPlcfHdd`（`0x00F2`）、`lcbPlcfHdd`（`0x00F6`）；
   - `fcClx`（`0x01A2`）、`lcbClx`（`0x01A6`）。
   - 取表流 `((flags & 0x0200) !== 0) ? '1Table' : '0Table'`；缺失或 `lcbClx === 0` 或 `!inBounds(tableStream.byteLength, fcClx, lcbClx)` 或 `lcbClx > MAX_CLX_BYTES (16 * 1024 * 1024)` → `skipped: 'legacy-doc-unsupported'`。
6. 解析 `Clx`（完全只读切片，不提前分配大数组）：
   - 遍历零或多个 `0x01` `ClxGrpprl` 记录（每次先检查 `cbGrpprl`、`cursor <= clxEnd - 3` 与跳过计数 `<= MAX_GRPPRL_COUNT = 10_000`）；
   - 遇到 `0x02` `Pcdt`：检查剩余至少 4 字节读 `lcbPcdt`，检查 `lcbPcdt <= clxEnd - cursor`、`lcbPcdt >= 4`、`(lcbPcdt - 4) % 12 === 0`；piece 数量 `n = (lcbPcdt - 4) / 12`，检查 `n <= MAX_DOC_PIECES = 200_000`；
   - 逐片校验 `cpStart < cpEnd`（单调非降）与 `pcd.fc`：
     - 压缩位 `compressed = (fc & 0x4000_0000) !== 0`；
     - `byteOffset = compressed ? ((fc & ~0x4000_0000) >>> 1) : fc`；
     - `byteLen = compressed ? (cpEnd - cpStart) : (cpEnd - cpStart) * 2`；
     - 用 `inBounds(wordStream.byteLength, byteOffset, byteLen)` 校验，越界即返回 `legacy-doc-unsupported`。
7. MS-DOC 8 位压缩静态查表必须写全 `0x80..0x9F` 的 32 项，不使用省略号，也不照抄 spike 的不完整表：

   ```ts
   const MS_DOC_8BIT_HIGH = [
     0x20AC, 0x0081, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021,
     0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008D, 0x017D, 0x008F,
     0x0090, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014,
     0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x009D, 0x017E, 0x0178,
   ] as const
   ```

   对 `0x80 <= byte <= 0x9F` 使用 `MS_DOC_8BIT_HIGH[byte - 0x80] ?? byte`，其他字节直接 `String.fromCharCode(byte)`。此表只用于把各 piece 解码成**保持 CP 坐标的原始文本**；字段码深度状态机（`\x13` 深度 `+1`，`\x14` 在当前深度标记进入展示段，`\x15` 深度 `-1` 且 `Math.max(0, depth - 1)`）与 `\x07` / `\r` 规范化必须等到下一步已按 CP 切出正文/页眉页脚原始 story 后再逐段执行，不得先过滤整段文本再做 CP 切片，否则删除字段码会平移后续 story 坐标。
8. **精确 MS-DOC CP 故事提取与降级判定**：
   - 正文区间 `[0, ccpText)`，但切片前必须断言 `ccpText <= text.length`；不满足即返回 `skipped: legacy-doc-unsupported`, `sections: []`，不得让 `slice` 静默短读后误报成功；
   - 页眉页脚故事（按 MS-DOC `PlcfHdd` 规范，避免按固定偏移把偶数页页脚等误判为页眉）：`storyBase = ccpText + ccpFtn`，区间 `[storyBase, storyBase + ccpHdd)`。先校验 `storyBase + ccpHdd <= text.length`，否则标记 `headersFootersUnsupported = true` 且不读取该故事区间。当 `ccpHdd > 0` 且 `lcbPlcfHdd >= 32 && lcbPlcfHdd % 4 === 0 && inBounds(tableStream.byteLength, fcPlcfHdd, lcbPlcfHdd)` 时，跳过前 6 个分隔符故事（`story >= 6`），**不区分奇偶/首页地按 `PlcfHdd` 原顺序依次提取全部其余非空页眉/页脚故事**；逐切片校验 `storyBase + end <= text.length`，任一 story 越界即置 `headersFootersUnsupported = true` 并跳过该 story，其余合法 story 仍提取并按行去重；
   - 若 `ccpHdd > 0` 但 `PlcfHdd` 缺失/畸形/越界（含 `lcbPlcfHdd < 32` 的不足 8 CP 退化形，无法容纳 6 个分隔 story + 终止 CP + 末位哨兵 CP），或 `ccpTxbx > 0 || ccpHdrTxbx > 0`（文本框故事需额外 FKP/Drawing 解析，超出本提取器范围），同样标记 `headersFootersUnsupported = true`；脚注/批注/尾注不属于本规格交付面，不新增对应 best-effort 提取分支；
   - 上述字段码与换行规范化统一作用于**所有实际提取的故事文本**（不仅是主正文）。
9. 调用 `applySectionTextBudget` 按 `maxDocTextBytes` 截断；产出每段约 `DOC_SECTION_TARGET_CHARS = 2_000` 字符、locator 统一 `{ kind: 'file' }` 的 sections：
   - 若截断 → `status: 'partial', statusReason: 'text-truncated'`；
   - 否则若 `headersFootersUnsupported` → `status: 'partial', statusReason: 'legacy-doc-headers-footers-unsupported'`；
   - 否则 → `status: 'indexed', statusReason: 'legacy-doc-file-coordinates'`。

- [x] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: `.doc` 全部测试 PASS，零类型错误。

- [x] **Step 5: 提交 `.doc` 提取器**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-doc.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts
git commit -m "feat(knowledge): implement bounded legacy .doc Clx/Pcd extractor"
```

---

### Task 4: `.xls` 提取器（`xls-sheetjs-0-20-3`）与有界 BIFF/`FILEPASS` 预检审计

**Files:**
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts`

**Interfaces:**
```ts
export function extractLegacyXlsDocument(input: LegacyOfficeExtractionInput): ExtractedDocument
```

- [x] **Step 1: 为 `.xls` 全边界编写失败测试**

在 `knowledge-legacy-office.spec.ts` 新增 `.xls` 专项用例：
1. `X1`（`x1-biff8`）：提取 `中文表` 与 `跨段表`，公式缓存值（`4` / `6`，在 `cellFormula: false` 下仍能读取 `cell.v`）与 SST 跨 `CONTINUE` 字符串 `X1_SST_CONTINUE_中文_完整` 完整存在；locator 为 `{ kind: 'sheet', sheet, rowStart, rowEnd }`，每片带 `headerRow`；
2. **只锁定 M2-0 已实证的 BIFF5 codepage `936`**（`SUPPORTED_BIFF5_CODEPAGES: ReadonlySet<number> = new Set([936])`）：
   - `X2`（`x2-biff5`，codepage `936`）是唯一必须成功的 BIFF5 路径：精确断言 `status: 'indexed'`，提取 `旧版中文` 表（`项目`、`值`、`中文`、`7`），不乱码；
   - 构造 `BOF(0x0500)` + `CODEPAGE(0x0042, value)`，分别覆盖 `437`、`950`、`1200`、`1252`、`65001`、`9999`，再构造缺失 `CODEPAGE` 的 `.xls`；全部断言 `status: 'skipped', statusReason: 'legacy-xls-biff5-unsupported', sections: []`，绝不猜译；
   - `950` / `1200` / `1252` / `65001` 不属于 M2-1 的必做支持面，验证或新增它们不得成为本任务出口条件；未来若有真实样本需求，另立任务逐 codepage 实证后再扩展白名单。
3. `X3-encrypted-xls`（`x3-encrypted-xls`，`FILEPASS 0x002f`）以及仅有 `EncryptionInfo` + `EncryptedPackage`（无 `Workbook`/`Book` 流）的 OLE2 `.xls` → 均返回 `skipped: 'encrypted'`（不误报 `legacy-office-container-mismatch`）；
4. `X3-oversized-or-malformed-record` / `R1-xls-oversized-record`（`x3-oversized-or-malformed-record` / `r1-xls-oversized-record`）以及记录数超出 `MAX_BIFF_RECORDS` 上限的样本（测试注入或构造）→ `skipped: 'legacy-xls-unsupported'`（不把畸形流喂给 `XLSX.read`）；
5. `X3-text-limit`（`x3-text-limit`）：按 `XLSX_SECTION_ROWS = 200` 流式成批并在达到 `maxDocTextBytes` 时中断后续行读取，断言 `status: 'partial', statusReason: 'text-truncated'`，所有产出 section 均保持 `{ kind: 'sheet', sheet: '文本上限', rowStart, rowEnd }` 坐标且总 UTF-8 字节 `<= maxDocTextBytes`；
6. `M1-rtf-as-xls` / `M1-html-as-xls` / `M1-ooxml-as-xls`（`m1-rtf` / `m1-html` / `m1-ooxml`）→ `skipped: 'legacy-office-container-mismatch'`；`R1-xls-ole2-sector-loop` / `R1-xls-ole2-sector-overlap`（`r1-xls-sector-loop` / `r1-xls-sector-overlap`）→ `skipped: 'corrupt-ole2'`。

- [x] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts`
Expected: FAIL（`legacy-xls.ts` 尚未创建）。

- [x] **Step 3: 实现 `legacy-xls.ts` 并审计预检与流式行截断**

对照参考基线 [`worker-integration.patch`](../../evidence/knowledge-m2-0/final-combination/worker-integration.patch) 第 540–680 行，落实其中的必改项 #6 与 #8，核心实现细节：
1. `preflightOle2Container(input.buffer)` → 失败返回对应 reason。
2. 在函数内以局部 `try/catch` 调用 `CFB.read(input.buffer, { type: 'buffer' })` 并使用 `findCfbEntry`；`CFB.read` 抛错单独返回 `skipped: 'corrupt-ole2', sections: []`，不得并入后面的 `XLSX.read` 异常分类：
   - **先检查 `EncryptionInfo` / `EncryptedPackage`（必改项 #8 加密流顺序加固）** → `skipped: 'encrypted'`；
   - 再查 `Workbook` 或 `Book` 主流（缺失 → `legacy-office-container-mismatch`）。
3. 有界 BIFF 流预检 `preflightBiffStream(stream: Buffer, maxRecords = MAX_BIFF_RECORDS)`（**修复 spike 缺陷 #6**）：
   - 逐条读 `(recId = stream.readUInt16LE(offset), recLen = stream.readUInt16LE(offset + 2))`：
     - 校验 `inBounds(stream.byteLength, offset, 4)` 与 `inBounds(stream.byteLength, offset + 4, recLen)`（任一越界 → `legacy-xls-unsupported`）；
     - 尾部零填充容忍（有意放宽，安全等价）：循环结束后若剩余不足 4 字节，仅当全部为零（CFB 扇区垫齐）才容忍退出；任何非零残留或零记录仍 `legacy-xls-unsupported`（`legacy-xls.ts:153-192`）；
     - 统计有效记录总数超过 `maxRecords`（`500_000`）时**必须显式返回 `malformed: true`（映射为 `legacy-xls-unsupported`）**，严禁如 spike 般在超限后静默退出循环继续读表；
   - 首条记录必须是 `BOF (0x0809)` 且 `recLen >= 4`：读 `biffVersion = stream.readUInt16LE(offset + 4)`，仅接受 `0x0600`（BIFF8）与 `0x0500`（BIFF5），其余返回 `legacy-xls-unsupported`（不交给 `XLSX.read`）；
   - 遇到 `FILEPASS (0x002f)` → 立即返回 `encrypted`；
   - 在 BIFF5 (`0x0500`) 下跟踪首个 `CODEPAGE (0x0042)` 记录（`recLen >= 2`）；若到首个工作簿 `EOF (0x000a)` 仍缺失或 codepage 不在**唯一已实测锁定的集合** `SUPPORTED_BIFF5_CODEPAGES = new Set([936])` 中，返回 `legacy-xls-biff5-unsupported`。
4. **SheetJS 必须真正惰性加载**：模块顶部只创建 `createRequire` 与缓存 loader，不得直接 `require('xlsx')`；只有 OLE2/BIFF/`FILEPASS`/codepage 预检全部通过后才调用 loader，避免其它格式承担 `xlsx` 的模块加载成本与启动失败面：

   ```ts
   import { createRequire } from 'node:module'
   const require = createRequire(import.meta.url)
   type XlsxModule = typeof import('xlsx')
   let xlsxModule: XlsxModule | undefined
   function loadXlsx(): XlsxModule {
     xlsxModule ??= require('xlsx') as XlsxModule
     return xlsxModule
   }
   ```

   预检通过后执行 `loadXlsx().read(input.buffer, { type: 'buffer', cellFormula: false, cellHTML: false, cellStyles: false, cellNF: false, WTF: false })`（**不传固定 `sheetRows` 上限**，避免窄长表未达 `10 MB` 即被静默截断）。从 `loadXlsx()`、`XLSX.read` 到后续 `decode_range` / `encode_cell` / 单元格遍历的 SheetJS 阶段统一放在一个局部 `try/catch` 中，未知加载/解析/读表异常均降级 `skipped: 'legacy-xls-unsupported', sections: []`，不得泄漏为 `extract-failed`；此 `catch` 不得包住上一步 `CFB.read`，其 `corrupt-ole2` 分类保持独立。
5. **流式按格遍历与实时预算中断（禁用 `sheet_to_json`）**：在 `legacy-xls.ts` 自建 `const XLSX_SECTION_ROWS = 200`（`ooxml.ts:40` 的同名常量是文件私有、不得假定可直接 import），对照 `worker-integration.patch` `readSheetRows` 并改进为逐 200 行成批读取——对每张表枚举 `Object.keys(worksheet)` 的真实非空单元格（`decode_cell` 归行、按行升序；**忽略 `!ref`/`DIMENSIONS` 稠密矩形**，防合法稀疏表/畸形 DIMENSIONS 触发 60s Worker DoS，I-1/F-4 裁定），收集首个非空行作 `headerRow`，每拼一行即计算 UTF-8 字节累计值；一旦触及 `maxDocTextBytes` 立即调用 `truncateToUtf8Bytes` 封口当前 section 并跳出表/行循环返回 `status: 'partial', statusReason: 'text-truncated'`（既节省堆峰值，又对齐 `ooxml.ts` 的 `headerRow` + `{ kind: 'sheet', sheet, rowStart, rowEnd }` 200 行分片契约）。正常截断是返回值而非异常，不得被上述未知异常 `catch` 改写。

- [x] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: `.xls` 全部测试 PASS，零类型错误。

- [x] **Step 5: 提交 `.xls` 提取器**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-xls.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts
git commit -m "feat(knowledge): implement bounded legacy .xls preflight and SheetJS 0.20.3 extractor"
```

---

### Task 5: `.ppt` 提取器（`ppt-cfb-current-persist`）与逐行边界审计

**Files:**
- Create: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts`

**Interfaces:**
```ts
export function extractLegacyPptDocument(input: LegacyOfficeExtractionInput): ExtractedDocument
```

- [x] **Step 1: 为 `.ppt` 全边界编写失败测试**

在 `knowledge-legacy-office.spec.ts` 新增 `.ppt` 专项用例（括号注记 `manifest` ID / 生成器 ID）：
1. `P1`（`p1-current-slides`）：提取两页幻灯片中文正文 `P1_第一页_中文` 与 `P1_第二页_当前文本`，sections 坐标分别为 `{ kind: 'slide', slide: 1 }` 与 `{ kind: 'slide', slide: 2 }`（且对合成夹具中 `SlideListWithText` 与 `Slide (0x03EE)` 文本相同场景做好每页去重）；
2. **`SlideListWithText` 占位符真实路径与去重测试**（内联构造）：
   - 构造 `SlideListWithText (0x0FF0, recInstance === 0)` 在 `SlidePersistAtom` 后带标题/正文 `TextCharsAtom`、而目标 `Slide (0x03EE)` 内无文本的 `.ppt` → 必须成功提取该占位符正文；
   - 构造 `SlideListWithText` 含标题 `主标题` 且 `Slide (0x03EE)` 含不同文本框 `补充框` 的 `.ppt` → 同一幻灯片按顺序包含两段文本；当 `recInstance !== 0`（如 notes/master 列表）时不被误并入普通正文幻灯片；
3. `P2`（`p2-incremental-deleted-slide`，增量保存收窄）：`UserEditAtom.offsetLastEdit !== 0` 时，必须返回 `status: 'skipped', statusReason: 'legacy-ppt-incremental-unsupported', sections: []`，严禁包含 `P2_已删除幻灯片_SENTINEL`；
4. **非 `1` `docPersistIdRef` 测试**：构造 `UserEditAtom.docPersistIdRef = 5`（PersistDirectory 将 `5` 映射为 `DocumentContainer`）的 `.ppt` → 正常索引；
5. `P3-encrypted-ppt`（`p3-encrypted-ppt`）以及仅含 `EncryptionInfo` / `EncryptedPackage`（无 `PowerPoint Document` 流）的 OLE2 `.ppt` → 均返回 `skipped: 'encrypted'`；由于 P3 夹具同时含 `EncryptedSummary`，它**不能单独证明**后两个触发器可达，另须内联构造两个不含 `EncryptedSummary` / `EncryptionInfo` / `EncryptedPackage` 的 `.ppt`：一个仅 `CurrentUserAtom.headerToken === 0xF3D1C4DF`，另一个仅 `UserEditAtom.encryptSessionPersistIdRef !== 0`，分别断言 `skipped: 'encrypted', sections: []`；
6. `P3-corrupt-ole2-ppt`（`p3-corrupt-ole2-ppt`）/ `R1-ppt-ole2-sector-loop`（`r1-ppt-sector-loop`）/ `R1-ppt-ole2-sector-overlap`（`r1-ppt-sector-overlap`）→ `skipped: 'corrupt-ole2'`；
7. `R1-ppt-oversized-record`（`r1-ppt-oversized-record`）/ 缺 `Current User` / 容器深度超 `MAX_PPT_DEPTH = 32` → `skipped: 'legacy-ppt-unsupported'`；另内联构造**合法 OLE2、但无 `PowerPoint Document` 主流**的 `.ppt`，同样必须返回 `legacy-ppt-unsupported` 而非 `legacy-office-container-mismatch`，补齐 30 样本未覆盖的锁定原因码分支；
8. `PersistDirectoryAtom` `cPersist >= 2` 多连续条目测试：构造单条目包含 2 个以上连续 `persistId` 的 `.ppt` buffer，断言全部幻灯片正确索引；
9. `TextBytesAtom (0x0FA8)` 测试：单字节高字节补 `0x00` 扩为 UTF-16；
10. `.ppt` `text-truncated` 测试：较小 `maxDocTextBytes` 时返回 `status: 'partial', statusReason: 'text-truncated'` 且保留已提取 `{ kind: 'slide', slide }` 坐标。

- [x] **Step 2: 运行测试确认失败**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts`
Expected: FAIL（`legacy-ppt.ts` 尚未创建）。

- [x] **Step 3: 实现 `legacy-ppt.ts` 并执行逐行边界审计**

对照参考基线 [`worker-integration.patch`](../../evidence/knowledge-m2-0/final-combination/worker-integration.patch) 第 682–886 行，落实必改项 #7 与 #8，核心实现细节（对照 M2-0 报告 §F 第 3 条）：
1. `preflightOle2Container(input.buffer)` → 失败返回对应 reason。
2. 在函数内以局部 `try/catch` 调用 `CFB.read(input.buffer, { type: 'buffer' })` 并使用 `findCfbEntry`；`CFB.read` 抛错直接返回 `skipped: 'corrupt-ole2', sections: []`：
   - **先查加密流（必改项 #8 加密流顺序加固）**：存在 `EncryptedSummary` / `EncryptionInfo` / `EncryptedPackage` 流 → `skipped: 'encrypted'`；
   - 查找 `PowerPoint Document` 流（合法 OLE2 但缺失 → **`legacy-ppt-unsupported`**，与 M2-0 报告 §E 一致；只有魔数非 CFB/OLE2 等容器不匹配才用 `legacy-office-container-mismatch`）；
   - 查找 `Current User` 流（缺失 → `legacy-ppt-unsupported`）。
3. **整流有界记录头扫描（只校验、不收集文本）**：在解析 `CurrentUserAtom` 与进入 current-persist 子树前，对照 spike `scanRecordHeaders` 从 `PowerPoint Document` 流 offset `0` 起顺序遍历顶层记录头。每条先 `inBounds(ppt.byteLength, offset, 8)`，再读 `recType/recLen` 并校验 `inBounds(ppt.byteLength, offset + 8, recLen)`；记录数超过 `MAX_PPT_RECORDS`、记录体越界或声明长度无法落入流内均返回 `skipped: 'legacy-ppt-unsupported', sections: []`，零填充终止规则沿用参考基线。此扫描用于覆盖 `R1-ppt-oversized-record` 这类位于 persist 子树之外的畸形记录；它只验证记录边界，**不读取任何 `TextCharsAtom`/`TextBytesAtom` 载荷、不跟随旧 persist 引用**，因此不与“绝不扫历史原子复活删除页”冲突。
4. 解析 `CurrentUserAtom`（8 字节 record header：`recVerInstance = uint16LE(0)`, `recType = uint16LE(2)`, `recLen = uint32LE(4)`）：
   - 校验 `recType === 0x0FF6` 且 `inBounds(cu.byteLength, 8, recLen)` 且 `recLen >= 20`；
   - `headerToken = cu.readUInt32LE(12)`：`0xF3D1C4DF` → `skipped: 'encrypted'`；非 `0xE391C05F` → `skipped: 'corrupt-ole2'`；
   - `offsetToCurrentEdit = cu.readUInt32LE(16)`，若 `!inBounds(ppt.byteLength, offsetToCurrentEdit, 8)` → `corrupt-ole2`。
5. 解析当前 `UserEditAtom`（`recType === 0x0FF5`）：
   - 校验头部与 `recLen >= 28` 在流界内；
   - **增量检查**：`offsetLastEdit = ppt.readUInt32LE(editOffset + 8 + 8)`：若 `offsetLastEdit !== 0` → 立即 `skipped: 'legacy-ppt-incremental-unsupported'`；
   - 若存在 `encryptSessionPersistIdRef`（`recLen >= 32 && ppt.readUInt32LE(editOffset + 8 + 28) !== 0`）→ `skipped: 'encrypted'`；
   - **动态读取 `docPersistIdRef`（不硬编码为 `1`）**：`docPersistIdRef = ppt.readUInt32LE(editOffset + 8 + 16)`（校验 `docPersistIdRef > 0`），并取 `offsetPersistDirectory = ppt.readUInt32LE(editOffset + 8 + 12)`。
6. 解析 `PersistDirectoryAtom`（`recType === 0x1772`）：
   - 校验头部与 `inBounds(ppt.byteLength, persistOffset + 8, recLen)`；
   - 严格按 `[headerWord, offset_0, ..., offset_{cPersist-1}]` 解码：
     `persistId = entry & 0x000F_FFFF`，`cPersist = (entry >>> 20) & 0x0FFF`；
     校验 `cPersist >= 1`、`inBounds(end, cursor, cPersist * 4)`、条目总数 `<= MAX_PERSIST_ENTRIES = 100_000`；将 `persistId + i -> offset` 写入 `persistMap`。
7. 受控递归读取容器记录与双路正文收集（`readRecordTree(offset, depth)`，修复 spike 缺陷 #7）：
   - 入口校验 `depth <= MAX_PPT_DEPTH (32)` 与记录计数器 `recordCount <= MAX_PPT_RECORDS (100_000)`；
   - 检查 `inBounds(ppt.byteLength, offset, 8)` 与 `inBounds(ppt.byteLength, offset + 8, recLen)`（越界/超预算 → 抛出内部 `LegacyPptError('legacy-ppt-unsupported')`）；
   - 通过 `persistMap.get(docPersistIdRef)` 定位 `DocumentContainer (0x03E8)`（缺失/类型不符 → `legacy-ppt-incremental-unsupported`）→ 仅遍历 `SlideListWithText (0x0FF0)` 且 `recInstance === 0`（普通幻灯片列表，排除注释/母版列表）的容器记录；
   - 在每个 `SlideListWithText` 内**按顺序状态分组遍历子记录**（只扫描当前持久容器子树，绝不扫流中历史原子）：每遇到 `SlidePersistAtom (0x03F3, recLen >= 20)` 开启一张幻灯片项并校验 `persistMap.get(slidePersistId)` 指向有效 `Slide (0x03EE)`（缺失或非 Slide → `legacy-ppt-incremental-unsupported`）；既收集该 `Slide (0x03EE)` 子树内的 `TextCharsAtom`/`TextBytesAtom`（文本框/形状文本），**也收集该 `SlidePersistAtom` 紧随其后直至下一个 `SlidePersistAtom` 之前的同级占位符文本原子 `TextCharsAtom (0x0FA0)` / `TextBytesAtom (0x0FA8)`**；按单张幻灯片合并两者文本块并去除完全相同的重复块（确保 `P1` 合成夹具不双份输出，同时兼顾真实 PowerPoint 标题/正文占位符）。
8. **统一受 `maxDocTextBytes` 截断**：调用 `applySectionTextBudget(slideSections, input.maxDocTextBytes)`；超限返回 `status: 'partial', statusReason: 'text-truncated'` 保留已提取 `{ kind: 'slide', slide }` 坐标。

- [x] **Step 4: 运行测试并做 TypeScript 检查**

Run: `corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/knowledge-legacy-office.spec.ts && corepack yarn workspace dsh-plugin-huaanwork typecheck`
Expected: `.ppt` 全部测试 PASS，零类型错误。

- [x] **Step 5: 提交 `.ppt` 提取器**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/legacy-ppt.ts dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts
git commit -m "feat(knowledge): implement bounded legacy .ppt current-persist extractor"
```

---

### Task 6: 接入 `extractors/index.ts`、30 样本 + 13 `statusReason` 回归、逐行审计记录与打包冒烟

**Files:**
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts:14-142`
- Modify: `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts`（仅 `planReconcile` 重绑配置指纹分支，见 Step 2 第 5 点）
- Modify: `dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts:140-220`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts`
- Modify: `dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts`
- Create: `docs/evidence/knowledge-m2-1/boundary-audit.md`
- Create: `docs/evidence/knowledge-m2-1/final-check.log`（全仓门禁 stdout + EXIT 落盘，含命令/HEAD/时间溯源头部）
- Create: `docs/evidence/knowledge-m2-1/final-check-postfix.log`（7-Minor 修复后 HEAD 复跑落盘）

> 跟踪裁定：M2-2/M2-3 计划稿与本计划/评审稿随分支一并跟踪，经 Owner 于 2026-12-01 会话裁定（「纳入跟踪，随分支一并提交」）；真实 Office 样本 `docs/samples/` 经同日裁定走 `.git/info/exclude` 本地保留、不入库。

- [x] **Step 1: 接入 `extractors/index.ts` 分派分支**

在 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts` 现有 `try`（当前约 93–111 行）内部、`.pdf` 分支之后与对应 `catch` 之前加入以下分支；不得贴到最终 `unsupported-format` 之前而落在 `try` 外。三个提取器仍须按各自 Task 3–5 局部捕获 `CFB.read`，不能依赖此处兜底把容器损坏改写成 `extract-failed`：

```ts
if (ext === '.doc') {
  return extractLegacyDocDocument({ buffer: input.buffer, extractConfigHash, maxDocTextBytes })
}
if (ext === '.xls') {
  return extractLegacyXlsDocument({ buffer: input.buffer, extractConfigHash, maxDocTextBytes })
}
if (ext === '.ppt') {
  return extractLegacyPptDocument({ buffer: input.buffer, extractConfigHash, maxDocTextBytes })
}
```

并再导出 `LEGACY_OFFICE_STATUS_REASONS` 与三个提取函数及 `LegacyOfficeExtractionInput`。

- [x] **Step 2: 补全 30 样本 + 13 `statusReason` 全矩阵回归（直调 + `ExtractionPool` Worker）与指纹变化校验**

在 `knowledge-legacy-office.spec.ts` 新增以下回归用例：
1. 读取 [`dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/manifest.json`](../../../dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/manifest.json) 与 `generateLegacyOfficeFixture`，对全部 **30 个样本**在 `extractFromBuffer` 与真实 `createExtractionPool()` Worker 线程内分别执行，校验：
   - 对 `D3` 收窄断言 `status === 'skipped' && statusReason === 'legacy-doc-fastsave-unsupported'` 且 `sections` 为空；
   - 对 `P2` 收窄断言 `status === 'skipped' && statusReason === 'legacy-ppt-incremental-unsupported'` 且 `sections` 为空；
   - 对 `X2`（BIFF5 codepage `936`）显式收窄断言 **`status === 'indexed'`**（不再放宽为 `oneOf` 中的 `skipped`），且匹配 `{ kind: 'sheet', sheet: '旧版中文', rowStart: 1, rowEnd: 2 }`；
   - 对 `X3-text-limit`（生产 `.xls` 按 `200` 行分批且在 `maxDocTextBytes` 处流式早停，不再像 M2-0 spike 那样单表一 section 到第 `1400` 行）显式断言：`status === 'partial' && statusReason === 'text-truncated'`、非空 `sections`、`requiredText`（`X3_TEXT_LIMIT_`）命中、每片 locator 均满足 `kind === 'sheet' && sheet === '文本上限' && 1 <= rowStart <= rowEnd <= 1400`、首片 `rowStart === 1` 且行号区间单调不重叠、总文本 UTF-8 字节 `<= maxDocTextBytes`；
   - 其余 26 个样本精确命中 `manifest.json` 中对应选定候选（`doc-cfb-clx-pcd` / `xls-sheetjs-0-20-3` / `ppt-cfb-current-persist`）的 `status`、`statusReason`、`requiredText`、`forbiddenText`、`locator` 与 `sha256`；比较前把 manifest 的 `statusReason: null` 规范化为“属性缺省”，不得把 `null` 或显式 `undefined` 赋给 `ExtractedDocument.statusReason?: string`。locator 比较沿用 M2-0 `run.mjs` 的语义：期望为单个对象时，实际 locator 数组中至少一项深度相等即可，不要求数组长度也相等（因此 D2 可同时含正文与页眉页脚 section）；D2 manifest 的 `requiredText` 不含 `D2_页眉` / `D2_页脚`，这两项仍由 Task 3 Step 1 #3 的专项断言覆盖，不得因矩阵未覆盖而删测；
   - 对成功的 `X1` / `X2` / `P1` 额外断言 `Object.hasOwn(doc, 'statusReason') === false`；成功的 `.doc` 则必须显式携带 `legacy-doc-file-coordinates`；
   - 核对默认池配置 `pool.config.timeoutMs === 60_000` 与 `pool.config.maxOldGenerationSizeMb === 256`。
2. **13 个 `statusReason` 全覆盖断言表**：显式断言测试集覆盖 `LEGACY_OFFICE_STATUS_REASONS` 全部 13 个值，无遗漏。
3. **`EXTRACTOR_PIPELINE_VERSION = 'm2-v1'` 指纹纯函数断言**：确认 `computeExtractConfigHash()` 与 M1 的 `computeExtractConfigHash({ pipelineVersion: 'm1-v1' })` 不等；该断言只证明指纹变化，**不单独证明任何旧文件会重提**。同时在 `knowledge-extractors.spec.ts` 补充 `.doc` / `.xls` / `.ppt` `extractFromBuffer` 冒烟用例，并核对既有测试没有因新增分支产生 `unsupported-format` 回归。
4. **升级后重提路径回归（`knowledge-sync-engine.spec.ts`，普通同步门闩不变）**：复用该 spec 现有的临时目录、Storage Worker 与引擎夹具，先 `await storage.openKb(kbId, kbDir)`，再用 `D1` / `X1` 字节与真实 `stat` 元数据播种两条 M1 历史行（`statusReason: 'unsupported-format'`、`extractConfigHash: computeExtractConfigHash({ pipelineVersion: 'm1-v1' })`、正确 `sha256`），随后以 `watchPaused: true` 启动对应库并依次断言（不得在 `openKb` 前直接 `upsertDocument`，storage worker 的 `requireEntry` 会拒绝未打开库）：
   - 常规 `syncNow` 在 `size + mtimeMs` 未变时不增加 `fullRechunkCount`，两行仍保留旧原因与旧指纹；
   - 仅对 `D1.doc` 调用 `utimesSync` 改变 `mtimeMs` 后 `syncNow`，该文件经 `hashProbe` 发现同 `sha256`、不同配置指纹而完整重提，结果为 `indexed`、新 `m2-v1` 指纹且含 `D1_当前正文_UTF16LE`；未动的 `X1.xls` 仍保留旧行；
   - 执行 `rebuildIndex` 后，`X1.xls` 忽略元数据缓存完整重提为 `indexed`、新指纹且含 `X1_SST_CONTINUE_中文_完整`，并保留重建前 `doc_id`。
   - 重绑到字节与元数据完全相同目录副本时的配置漂移重提由第 5 点覆盖，本点不再断言“重绑不重提”。
5. **重绑配置指纹分支（Owner 裁定纳入 M2-1；`sync-engine.ts` 定向修改 + 回归）**：
   - 先写失败回归：播种一条 M1 漂移行（`unsupported-format`、`m1-v1` 指纹、正确 `sha256`、真实 `size/mtimeMs`）与一条配置指纹已匹配的行。**先**对漂移行执行普通 `syncNow`（非重绑），断言 `fullRechunkCount` 不增加、仍保留旧行；**再**重绑到字节与元数据完全相同的目录副本，断言漂移行 `fullRechunkCount` 增加 1、重提为 `indexed`、新 `m2-v1` 指纹、保留原 `doc_id` 且命中 `requiredText`，而配置指纹已匹配的行在 `planReconcile` 即被排除、不进入 `prepareFile`/`hashProbe`、不重提（计数不增）。普通同步断言必须置于重绑之前（或另播一条独立漂移行），避免重绑后该行已是 `m2-v1` 导致断言空转。
   - 实现（最小定向修改）：在 `sync-engine.ts` `planReconcile` 的同 `relPath` 匹配分支，于现有 `size/mtimeMs` 变化与云占位两个分支之后追加 `else if (opts.trigger === 'rebind' && doc.extractConfigHash !== computeExtractConfigHash()) { upserts.push({ file, existing: doc }) }`；仅 `trigger === 'rebind'` 生效，普通/启动/周期对账保持 `size + mtimeMs` 门闩。该行进入 `prepareFile` 后由既有 `hashProbe`（同 `sha256`、不同配置指纹）触发完整重提并保留 `doc_id`，无需新增提取路径。

- [x] **Step 3: 扩展 `packaged-runtime-smoke.ts` 验证打包态 `cfb` + `xlsx` Worker 可加载**

对照 [`packaged-smoke.patch`](../../evidence/knowledge-m2-0/final-combination/packaged-smoke.patch) 的 Worker 调用模式但保持常驻自包含（绝不留存 `HUAANWORK_LEGACY_OFFICE_SPIKE_*` 临时环境变量钩子，绝不 import `tests/`），按以下确定性步骤扩展 `smokeKnowledgeWorkers`：

1. **一次性生成要粘贴进源码的两份 Base64 常量**。在仓库根目录运行下列命令；它只在实现期读取测试生成器，生成结果粘贴为 `smokeKnowledgeWorkers` 内的 `LEGACY_SMOKE_DOC_BASE64` / `LEGACY_SMOKE_XLS_BASE64` 字符串常量，构建产物运行时不再读取生成器或 manifest：

   ```bash
   node --input-type=module -e '
   import { createHash } from "node:crypto";
   import { generateLegacyOfficeFixture } from "./dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/generators.ts";
   for (const [name, id] of [["LEGACY_SMOKE_DOC_BASE64", "d1-standard"], ["LEGACY_SMOKE_XLS_BASE64", "x1-biff8"]]) {
     const bytes = generateLegacyOfficeFixture(id);
     const sha256 = createHash("sha256").update(bytes).digest("hex");
     console.log(`${name}: bytes=${bytes.length} sha256=${sha256}`);
     console.log(bytes.toString("base64"));
   }
   '
   ```

   粘贴前逐项核对命令输出，禁止接受任何漂移：
   - `LEGACY_SMOKE_DOC_BASE64`：`9_728` 字节，SHA-256 `9e66bcccf01c888f15db974101860b8896547b72481a6f518bd989b5d4221e6f`；
   - `LEGACY_SMOKE_XLS_BASE64`：`5_632` 字节，SHA-256 `d3c9f2a670c6b03b173cdc944650a8451f27ffc8fb7d3f50777e2565ff4ba084`。

2. **在同一临时 `sourceDir` 写死三份输入并断言字节身份**：`Buffer.from(LEGACY_SMOKE_DOC_BASE64, 'base64')` 写入 `legacy-smoke.doc`；`Buffer.from(LEGACY_SMOKE_XLS_BASE64, 'base64')` 写入 `legacy-smoke.xls`；`Buffer.from('NOT_OLE2', 'ascii')`（精确 8 字节，hex `4e4f545f4f4c4532`）写入 `legacy-smoke.ppt`。写盘后立即重算两个有效样本的长度与 SHA-256 并同上表比较，防止 Base64 复制损坏。

3. **复用现有 `createExtractionPool({ workerUrl: resolveKnowledgeWorkerUrl('extraction-worker') })`，通过打包产物 `lib/huaanwork-host/knowledge/extraction-worker.js`（Electron `RunAsNode` + `disableAsarArchiveView(import.meta.url)`）逐份提取并精确断言**：

   | 文件 | 必须命中的结果 | 固定正文 / 坐标断言 |
   | --- | --- | --- |
   | `legacy-smoke.doc` | `status === 'indexed'`，`statusReason === 'legacy-doc-file-coordinates'` | 合并 sections 同时含 `D1_当前正文_UTF16LE` 与 `D1_当前正文_8BIT`，证明打包态 `cfb` 与 `.doc` 分支实际执行 |
   | `legacy-smoke.xls` | `status === 'indexed'`，且不存在自有 `statusReason` 属性 | 合并 sections 含 `X1_SST_CONTINUE_中文_完整`，至少一个 locator 为 `{ kind: 'sheet', sheet: '中文表', rowStart: 1, rowEnd: 3 }`，证明打包态 `xlsx` CJS 实际加载执行 |
   | `legacy-smoke.ppt` | `status === 'skipped'`，`statusReason === 'legacy-office-container-mismatch'`，`sections.length === 0` | 非法魔数不得进入正文解析；本项只验证 `.ppt` 分派与容器失败边界，不冒充有效 PPT 正文冒烟 |

4. **预算边界不变**：上述提取全部纳入现有 `try`，`finally` 仍只测 `Promise.allSettled([storage.dispose(), pool.dispose()])` 的 `disposeMs < 1_000`。不要把 `cfb` / `xlsx` 加载或三份提取耗时偷算进这条退场预算，也不要新增未经实证的加载时长门禁。本步完成冒烟代码扩展与三份固定断言的**编写**；真实打包执行与结果核验按 Owner 裁定归 `PACKAGED-PENDING`（见第 5 点），不在 M2-1 无头门禁内宣称打包 `PASS`。
5. **打包实测边界（Owner 裁定：含 `darwin/arm64` 在内全部标 `PACKAGED-PENDING`）**：`smokeKnowledgeWorkers` 只在 electron-builder 的 `afterAllArtifactBuild` 中经 `verify-electron-fuses.ts` 拉起，`corepack yarn check` 不会执行它。M2-1 只交付冒烟代码与断言，**不**在本计划内运行 `package:dir`、不产出打包体积增量证据，也不得把源码扩展写成打包冒烟已通过。后续打包验收（与 M2-0 同口径）须在各平台真实执行 `node scripts/prepare-agents-anywhere-runtime.mjs` + `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork package:dir`，再用 `measure.mjs inventory/compare`（基线与候选同机同架构同基线；精确 `--allow-rebuilt-preexisting-native node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node` 只豁免 M2-0 已实证的既有 `fs-ext` 重编漂移）核对 `addedFiles <= 1,500`、`addedBytes <= 134,217,728`、`removedFiles = 0`、`nativeViolations = []`，并确认三份固定断言在真实打包 Electron `RunAsNode` 下命中。`win32/x64`、`darwin/x64`、`darwin/universal`、`darwin/arm64`、`linux/x64`、`linux/arm64` 在未实跑前一律 `PACKAGED-PENDING`，不得混充通过。

- [x] **Step 4: 落盘逐行审计对照清单并运行全仓无头门禁**

1. 编写 `docs/evidence/knowledge-m2-1/boundary-audit.md`（履行 M2-0 报告 §F 第 3 条必交付物）：逐项列出 M2-0 §F 第 3 条全部边界检查要求与本计划 Global Constraints 所列 **8 项必改项（7 处 spike 缺陷 + 1 项加密流顺序加固）**，并追加 FAT/DIFAT 精确数量、miniFAT/MiniStream 正负路径、`.doc` `ccpText`/story 上界、`.ppt` 整流记录头扫描、SheetJS 惰性加载与 SheetJS 全阶段异常分类，映射至生产代码精确文件/行号及对应自动化测试用例 ID。
2. 顺序运行定向测试、类型检查与全仓无头门禁：

```bash
corepack yarn workspace dsh-plugin-huaanwork test \
  tests/huaanwork-host/knowledge-legacy-office.spec.ts \
  tests/huaanwork-host/knowledge-extractors.spec.ts \
  tests/huaanwork-host/knowledge-sync-engine.spec.ts
corepack yarn workspace dsh-plugin-huaanwork typecheck
env -u ELECTRON_RUN_AS_NODE corepack yarn check
git diff --check
```

Expected: 全部测试、typecheck、build、closure、bundled、licenses、verify:host、verify:profile、verify:aa 均 PASS，退出码 `0`。`verify:notices` 不在 `check` 脚本内，其证据以 Task 1 Step 3 的退出码 `0` 与四条 notices 新增为准，不得声称由本步 `check` 覆盖；本轮无新增依赖，Task 1 后 notices 不应再漂移。

- [x] **Step 5: 提交 M2-1 集成与门禁收口**

```bash
git add dsh-plugin-huaanwork/src/huaanwork-host/knowledge/extractors/index.ts \
  dsh-plugin-huaanwork/src/huaanwork-host/knowledge/sync-engine.ts \
  dsh-plugin-huaanwork/src/packaged-runtime-smoke.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-legacy-office.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-extractors.spec.ts \
  dsh-plugin-huaanwork/tests/huaanwork-host/knowledge-sync-engine.spec.ts \
  docs/evidence/knowledge-m2-1/boundary-audit.md
git commit -m "feat(knowledge): wire legacy Office extractors with 30-sample and 13-reason regression"
```

---

## Verification & Real-Machine Acceptance (M2-1)

- **无头门禁**：`corepack yarn workspace dsh-plugin-huaanwork typecheck`、`corepack yarn workspace dsh-plugin-huaanwork test`、`env -u ELECTRON_RUN_AS_NODE corepack yarn check` 须全部通过，并产出 [`boundary-audit.md`](../../evidence/knowledge-m2-1/boundary-audit.md)、[`advisory-recheck.md`](../../evidence/knowledge-m2-1/advisory-recheck.md) 与 [`advisory-recheck-closure.json`](../../evidence/knowledge-m2-1/advisory-recheck-closure.json)。
- **打包验收（Owner 裁定：全部 `PACKAGED-PENDING`）**：M2-1 只交付 `packaged-runtime-smoke.ts` 的冒烟代码扩展与三份固定断言，不在本计划内运行 `package:dir` 或产出体积增量证据；`darwin/arm64` 与其余平台一样标 `PACKAGED-PENDING`，真实打包执行与 `measure` 增量核对留待后续打包验收（口径见 Task 6 Step 3 第 5 点），不得只凭 `yarn check` 或源码扩展宣称打包 PASS。
- **跨计划 UI / 存量迁移边界说明**：M2-1 零改动前端 `KnowledgeBaseView.tsx`，13 个 `statusReason` 的中文可读文案映射留待 M2-2 Task 6 与视觉原因统一补全；既有 M1 知识库中 `mtime+size` 未变的旧 `.doc` / `.xls` / `.ppt` 文档遵循 §6.3“不悄悄重跑”红线，普通同步与启动/周期对账不会仅因 `m2-v1` 指纹变化而重提；重绑按 §6.4 对配置漂移行重提（Task 6 Step 2 第 5 点定向修改），也可经「重建索引」（`knowledge.rebuild`）或文件 `size` / `mtimeMs` 变化后的 `hashProbe` 重提。
- **§6.4 重绑配置指纹分支已纳入 M2-1**（Owner 裁定，评审稿 §8.5）：由 Task 6 Step 2 第 5 点对 `sync-engine.ts` `planReconcile` 做仅 `trigger === 'rebind'` 生效的定向修改并补两组回归（重绑同元数据配置漂移行重提且保留 `doc_id`；同漂移行普通同步不重提），不再登记为延后任务。
- **真机与跨平台待验证项（必须诚实标明边界，不以合成样本替代 `E2E-REAL`）**：
  1. **`E2E-REAL`（规格 §11.2）**：在真实 Microsoft Office（Word 97-2003 / Excel 97-2003 / PowerPoint 97-2003）环境下生成真实中文文档（含真加密、多版本、复杂页眉页脚与文本框、真实 PPT 标题/正文占位符、FastSave / 增量 PPT）验证提取与预期 fail-closed 降级；
  2. **`PACKAGED-PENDING`**：补齐 `win32/x64`、`darwin/x64`、`darwin/universal`、`darwin/arm64`、`linux/x64`、`linux/arm64` 的打包体积与 `packaged-runtime-smoke` 实测。
