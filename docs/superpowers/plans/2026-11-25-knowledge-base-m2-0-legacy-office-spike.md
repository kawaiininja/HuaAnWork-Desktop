# Knowledge Base M2-0: Legacy Office (`.doc`/`.xls`/`.ppt`) Technical Selection & Fixture Verification Gate Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to run this bounded spike and backfill spec §6.2 before authoring the M2 implementation plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成规格 v2.5 §6.2 / §12 定义的 **`M2-0` 前置门禁**（对应评审 `K5-I6`）：逐格式锁定 `.doc`、`.xls`、`.ppt` 的纯 JS 解析库与精确版本、验证许可证与打包体积预算、跑通中文/FastSave/加密/损坏样本矩阵并明确 fail-closed 降级边界，回填规格 §6.2 以解锁 M2 实施计划撰写。

**Architecture:** 本任务为有界技术预研与选型门禁，**不阻断 M1（M1-1 / M1-2 / M1-3）的实施与验证**，也不在未通过门禁前向生产代码引入未审计依赖。预研产物为选型备忘、真实样本测试矩阵与规格 §6.2 回填修订。

**Tech Stack:** Node.js `22.19+ / 24+`、`corepack yarn`、`scripts/verify-licenses.mjs`、`THIRD_PARTY_NOTICES.md`、Vitest（临时预研脚本/样本测试）。

**Spec:** [`docs/superpowers/specs/2026-11-24-knowledge-base-design.md`](../specs/2026-11-24-knowledge-base-design.md)（v2.5 §6.2、§12、`D4`、`D16`）
**Review:** [`docs/superpowers/specs/2026-11-24-knowledge-base-design-review.md`](../specs/2026-11-24-knowledge-base-design-review.md)（§14 `K5-I6`、§15、§17）

---

## Global Constraints

- 零外部运行时依赖（禁止要求用户安装 Python / LibreOffice / Microsoft Office），零新增原生 C++ 二进制或 `.node` 预编译插件。
- 全部候选库及其传递依赖必须 100% 通过 `corepack yarn workspace dsh-plugin-huaanwork verify:licenses`（落在 `ALLOWED_LICENSES`）与 `verify:notices`，且打包后仍满足现有 `1,500 files / 128 MiB` 量级约束。
- 安全底线：Word FastSave 文档**绝不可复活已删除的历史正文**（若解析器无法可靠解析 Piece Table，必须检测 FastSave 标志 `fComplex` 并 fail-closed 为 `skipped`）；加密/DRM/损坏流必须 fail-closed 为 `skipped` 并给出明确 `status_reason`，绝不猜文本输出乱码。

---

### Task 1: 候选库清单调研与 SPDX 许可证 / 传递依赖预筛

**Files:**
- Create: `docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`（选型报告）

- [ ] **Step 1: 针对 `.doc` / `.xls` / `.ppt` 列出候选纯 JS 方案并核对许可证与维护态**

重点评估维度（逐格式）：
1. **`.doc`（Word Binary / OLE2）**：对比 `word-extractor`（MIT）、基于纯 JS `cfb`（Apache-2.0）自研只读 WordDocument Piece Table 提取器；核查是否支持 `fComplex`（FastSave）检测与 UTF-16LE / GBK 文本段解码。
2. **`.xls`（Excel BIFF8 / BIFF5）**：对比 SheetJS 合法发行渠道（明确核对版本号、Apache-2.0 许可证与已知 CVE，绝不盲用带高危原型污染的旧 npm 0.18.5）或经审计的纯 JS BIFF8 解析方案 / 自研 `cfb` + BIFF8 `SST`/`BoundSheet`/`Labelsst`/`RK`/`Number` 只读提取器。
3. **`.ppt`（PowerPoint Binary / OLE2）**：评估基于纯 JS `cfb` 只读读取 `Current User` + `PowerPoint Document` 流中 `SlidePersistAtom` / `TextCharsAtom`（UTF-16LE）/ `TextBytesAtom`（ASCII）并处理增量编辑（`UserEditAtom` 链，防止复活已删幻灯片），对比现成 npm 包的许可证与传递依赖风险。

- [ ] **Step 2: 验证候选依赖图的许可证与零原生二进制**

在临时分支或隔离工作区中试装候选包并运行：
```bash
corepack yarn workspace dsh-plugin-huaanwork verify:licenses
```
确认无任何非 `ALLOWED_LICENSES` 许可证、无 `node-gyp` / `prebuilds` / `.node` 原生产物、且文件数与总体积在打包预算内。

---

### Task 2: 真实样本矩阵实测与 fail-closed 边界锁定

**Files:**
- Create: `dsh-plugin-huaanwork/tests/fixtures/knowledge/legacy-office/`（合成/脱敏样本集，不含任何真实客户机密）
- Update: `docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md`

- [ ] **Step 1: 构造 12 类必测样本**

| 格式 | 必测样本 | 预期结果 |
| :--- | :--- | :--- |
| `.doc` | 标准中文 UTF-16LE 文档 | 准确提取正文，无乱码 |
| `.doc` | 含表格与页眉页脚的中文 `.doc` | 准确提取正文与表格文字 |
| `.doc` | Word FastSave（`fComplex = 1` 且含已删文字） | 正确按 Piece Table 只输出当前正文，**或**检测到 FastSave 后 fail-closed 为 `skipped`（`legacy-doc-fastsave-unsupported`），绝不复活已删文字 |
| `.doc` | 密码加密 `.doc` / 截断损坏 OLE2 | fail-closed 为 `skipped`（`encrypted` / `corrupt-ole2`），不抛未捕获异常、不 OOM |
| `.xls` | 中文 BIFF8 多工作表 + 数字/公式缓存值 | 准确提取工作表名、表头与行数据，坐标 `{ kind: 'sheet', sheet, rowStart, rowEnd }` |
| `.xls` | 旧 BIFF5 工作簿 | 准确提取，**或**明确 fail-closed 为 `skipped`（`legacy-xls-biff5-unsupported`） |
| `.xls` | 密码加密 `.xls` / 超大畸形流 | fail-closed 为 `skipped`，受 10 MB 文本上限保护 |
| `.ppt` | 标准中文 UTF-16LE 多页幻灯片 | 按页提取正文，坐标 `{ kind: 'slide', slide }`（若仅能文件级则明确降级坐标） |
| `.ppt` | 增量保存且删除过一页的 `.ppt` | 只提取当前有效幻灯片，**或**检测到多代未压缩流时 fail-closed 为 `skipped`，绝不复活已删幻灯片 |
| `.ppt` | 密码加密 `.ppt` / 损坏 OLE2 | fail-closed 为 `skipped` |
| 伪装扩展名 | 实为 RTF / HTML / OOXML 但后缀为 `.doc`/`.xls` | 识别真实魔数，按对应只读路径安全处理或 fail-closed `skipped` |
| 内存与超时边界 | 畸形超长记录长度字段 | 严守 Extraction Worker 256 MB 堆上限与 60 秒超时，不崩溃主进程 |

- [ ] **Step 2: 跑通全部样本并把结果矩阵写入 `2026-11-25-knowledge-base-m2-0-legacy-office-report.md`**

---

### Task 3: 回填规格 §6.2 并解锁 M2 实施计划

**Files:**
- Modify: `docs/superpowers/specs/2026-11-24-knowledge-base-design.md`（§6.2 旧版 Office 行与 §12 状态）
- Modify: `docs/superpowers/specs/2026-11-24-knowledge-base-design-review.md`（记录 `M2-0` 闭环）

- [ ] **Step 1: 将锁定后的逐格式库名、精确版本、SPDX 许可证清单、支持矩阵与 fail-closed `status_reason` 回填至规格 §6.2**

- [ ] **Step 2: 提交 `M2-0` 选型报告与规格更新**

```bash
git add docs/superpowers/plans/2026-11-25-knowledge-base-m2-0-legacy-office-report.md docs/superpowers/specs/2026-11-24-knowledge-base-design.md docs/superpowers/specs/2026-11-24-knowledge-base-design-review.md
git commit -m "docs(knowledge): complete M2-0 legacy Office selection gate and backfill spec 6.2"
```

完成本门禁后，即可撰写完整的 **M2 实施计划**（旧版 Office 提取器、条件多模态视觉转写 + 零出网 `knowledgeNative` 离屏渲染、可选 Embedding 95% 覆盖门禁 RRF 混合检索、M2 2 条路由至 110 条与设置页「知识库增强」）。
