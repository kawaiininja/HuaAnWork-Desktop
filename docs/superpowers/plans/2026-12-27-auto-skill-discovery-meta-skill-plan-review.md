# 《默认开启的自动技能发现元技能（Meta-Skill）》实施计划评审意见（Plan Review）

- **日期**：2026-12-27
- **审阅目标**：[`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md)（工作区未跟踪新文件，1194 行，Task 0–13）
- **对照基准**：
  - 设计规格（工作区未跟踪）：[`2026-12-27-auto-skill-discovery-meta-skill-design.md`](../specs/2026-12-27-auto-skill-discovery-meta-skill-design.md)（552 行，D1–D8、§2–§11；文首写明以第五轮修订闭环为进入 `writing-plans` 的退出门禁）
  - 规格评审记录（工作区未跟踪）：[`2026-12-27-auto-skill-discovery-meta-skill-design-review.md`](../specs/2026-12-27-auto-skill-discovery-meta-skill-design-review.md)（639 行，§1–§12；§12.3 状态为 `REVISED`，并写明「待复核签核后进入 `writing-plans`」）
  - 计划评审先例与严重度口径：[`2026-12-26-thinking-tool-disclosure-redesign-plan-review.md`](./2026-12-26-thinking-tool-disclosure-redesign-plan-review.md)、[`2026-12-06-knowledge-base-m2-3-plan-review.md`](./2026-12-06-knowledge-base-m2-3-plan-review.md)
  - 仓内事实：`packages/huaanwork-policy/{package.json,src/decide.ts,src/decide.test.ts}`、`dsh-plugin-huaanwork/src/{mask-secrets.ts,host-process.ts,huaanwork-host/{settings.ts,routes.ts,index.ts,sessions.ts,session-sweep.ts,turn-scheduler.ts,writable-root.ts,skill-local-state.ts},huaanwork-guardrails/{skills.ts,limits.ts,policy.ts,model.ts},client-huaanwork/{Settings.tsx,logic/sessionChannel.ts,logic/skillsLogic.ts},huaanwork-migration/sessions.ts}`、`tests/{huaanwork-host/{routes.spec.ts,route-contract.spec.ts,knowledge-routes.spec.ts,knowledge-organizer.spec.ts},huaanwork-guardrails/{skills.spec.ts,limits-goal.spec.ts},client-huaanwork/{api.spec.ts,skillsView.spec.ts,settings.spec.ts,skillsLogic.spec.ts}}`
  - 上游只读引用：`deepseek-harness/packages/core/session/src/types.ts`（`TurnEndReasonMap`）
- **代码基线**：外层仓库 `HEAD` `0ba062054cee664af6257b665e6a1f3d6b8dd9ef`（`master`，与 `origin/master` 对齐）。计划与规格均自述该基线。上游子模块只读引用，本轮未改动。
- **工作树边界**：评审时工作区仅有 3 个未跟踪文档：规格、规格评审记录、实施计划。本评审文档为本次新写入。未修改计划、规格或实现文件，未创建提交。
- **评审方法**：按 `requesting-code-review` 派发只读 `general-purpose` 子代理，对照规格与规格评审记录审核计划全文，并打开计划引用的源文件与测试文件核对锚点。控制器随后独立反证全部承重结论：全文检索规格评审记录中的「第六轮」/`Round 6`/`APPROVED WITH MINOR FIXES`；核对策略包测试入口、`limits`/`SkillsView`/`Settings` 真实测试文件名、五处 `110` 路由钉扎、`skills.spec.ts` 的 29 名精确清单、`TurnEndReasonMap`、`utilityProcess.fork`、`limits.ts` `Agent.cancel`、`projectKey`、`protectedRoots`、`ModelSettingsPayload`、`validateEntry` 解析顺序、`drainUserQueue` 重评挂点，以及规格 §6.1 / §6.2 与 live source 的两处冲突。未运行测试或构建。
- **首轮判定（2026-12-27）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。** 阻断 **1** 项（`B-1`）/ 同轮应补 **9** 项（`I-1`～`I-9`）/ 不阻断 **5** 项（`N-1`～`N-5`）/ 待 Owner 拍板 **0** 项。**0** 项要求推翻总体方向（非 NO-GO）：默认开启可关、「本地」= 正式技能库、监测主会话 + 上卷子会话 + OS 活动、排除自动化与知识库整理、A1/A2、无第二 SQLite Worker、通道 3 留二期、开关落在「设置 → 权限」，这些选择与规格及 Owner 裁定一致。问题集中在计划把不存在的第六轮独立复审写成已通过，以及多处测试路径、路由钉扎、内置技能计数与当前仓库不符，按计划原文执行时无头门禁无法变绿。
- **当前准入**：**`GO`（见 §16 第八轮独立聚焦复审，2026-12-28）**。§10 第二轮 `GO`、§11 第三轮 `ITERATE`、§12 第四轮 `ITERATE`、§13 第五轮 `ITERATE`、§14 第六轮 `ITERATE` 与 §15 第七轮 `GO` 作为历史记录保留。该判定只针对计划文本是否达到可实施质量，不代表代码实现、测试、构建产物或真机走查已通过。

严重度口径（沿用本仓库计划评审先例，按本轮「自动技能发现」范围改写）：

- **阻断（B / Blocker）**：计划把未发生的独立评审门禁写成已通过，或按计划原文执行会让规格点名的主路径、隐私门禁或仓库硬约束落空，且计划列出的测试与收尾检查发现不了。
- **同轮应补（I / Important）**：规格点名的行为、测试文件、路由契约或任务自洽性缺失，实施时会迫使执行者临场发挥，或使该 Task 列出的测试命令无法变绿。
- **不阻断（N / Minor）**：示例代码顺序、提交清单、重评挂点或规格旧措辞可以更严，不单独改变主链路是否可按修订后的计划执行。
- **待裁定（R）**：规格散文与今日源码不一致，需要 Owner 决定保持今日行为还是改规格。本轮无此项：`cancelled` 与 `fork(URL)` 的 live source 事实已经明确，只需回写规格，见 `N-5`。

与会话评审用语的对应：会话中的 Critical / Important / Minor 分别落为本文的 B / I / N。会话结论「可以开工？否」对应本文 `ITERATE`：方向保留，`B-1` 与 `I-1`～`I-9` 未写入计划前不得开工。

---

## 1. 已对齐、可保留的部分

以下均经控制器读计划、读规格、读码核实，修订计划时不必重做：

1. **Goal / Architecture 保住了 Owner 裁定与规格 D1–D8。** 默认开启可关、「本地」专指正式技能库、监测普通主会话 + 上卷子会话 + OS 级操作、业务只排除自动化与知识库整理、A1 完整键鼠语义/窗口采集、A2 子会话上卷与 4 项技术自保排除、放弃独立 SQLite Worker、通道 3 移至二期、开关落在「设置 → 权限」，计划文首与全局约束均已写入。
2. **Round-4/5 必须保住的实现约束大多落到了具体任务。** `SESSION_ATTACHED_TOOLS` 四处联动（Task 1–2）、可导出 `parentSessionOf` / `sessionChainOf` / `ownsChild` 且不引用私有 `childActivityOf`（Task 5）、override 三分校验（Task 6 / 9）、不改共享 `withSkillStorageLock` / `atomicWrite`（Task 3）、OS propose/skip 映射规则（Task 1 / 6）、`os_observer_disclosure_acked === true` 与 Windows 披露门（Task 1 / 7 / 11）、8 处打包钉扎含 tsdown worker 入口与 `uiohook-napi` external（Task 8）、`NSInputMonitoringUsageDescription` 不预禁（Task 8）、自包含 tokenizer（Task 4）、`createAgent` 前 `attachAgentTools`（Task 6）。
3. **任务顺序大体可执行。** 隔离/调度 → 暂存与写盘 → 索引聚类 → 采集 → runner → OS 观察 → 打包 → 路由装配 → UI → 无头门禁 → 真机走查。各 Task 按失败测试 → 实现 → 定向测试 → 显式路径提交排列。全局约束禁止改 `deepseek-harness/`、禁止 `git add -A`、禁止并发 AA 门禁，并要求走 workspace 命令以避免根 `market:prepare`。
4. **安全面覆盖完整。** 不可信围栏、8 KiB 正文上限、长正文 > 12 行未展开禁点确认、应用内 `local-lan` 不升级公网、字符脱盲、敏感应用硬黑名单、UUIDv4、`lstat` 拒符号链接、确认前零技能库写入。Windows 实机钩子与 macOS 签名 TCC 真机门禁诚实标了 `BLOCKED`。
5. **10 个生产 `writeSkillLocalEntry` 调用点与规格 §8.4 一致。** 3 处保键、1 处清除、1 处新建写入、5 处确认不覆盖 `created`，Task 3 已按调用点列出。
6. **计划声称的 4 项 live-source 收口，源码事实本身核对属实。** 这些事实可以保留为计划补丁，但不得再写成「第六轮独立复审已批准」，见 `B-1`：
   - `TurnEndReasonMap`（`deepseek-harness/packages/core/session/src/types.ts:202-229`）枚举为 `completed | aborted | blocked | error | max-tokens | interrupted | forked`，没有 `'cancelled'`。成功条件用 `reason.kind === 'completed'` 且无 `agent/error` 是正确修正。
   - `utilityProcess.fork` 只收 `string`。先例是 `dsh-plugin-huaanwork/src/host-process.ts:209`：`utilityProcess.fork(fileURLToPath(new URL('./host-process-entry.js', import.meta.url)), ...)`。
   - `projectKey(cwd)` 确在 `src/huaanwork-migration/sessions.ts:99` 导出。`limits.ts:17-20` 局部类型确为 `cancel?: (reason: { kind: "parent" }) => void`。当前路由数确为 **110**（`routes.spec.ts:57-60`）。`protectedRoots` 现位于 `huaanwork-host/index.ts:297-304`，含 `neutralKnowledgeBaseDir`，尚无 discovery 根。
   - `uiohook-napi` npm 声明 MIT、预编译二进制静链 `libuiohook`（`LGPL-3.0-or-later`）；`scripts/verify-licenses.mjs` 的 `licenseExpression()` 读 npm manifest，不会因静链自动升级审查。计划要求人工留痕是对的。
7. **当前源码接缝与计划多数引用一致。** `decide.ts:152-164` 在 `kb_read_wiki` 之后、`default:` 之前确有可插入显式分支的位置；`INTERNAL_BUNDLED_SKILLS` 在 `skills.ts:1362`；`RESERVED_SKILL_NAMES` 在 `skillsLogic.ts:97`；`keep_awake` 的 `!== false` / `typeof === 'boolean'` 惯例在 `settings.ts:255,278`；`SESSION_ATTACHED_TOOLS` 在 `policy.ts:41-54`；`isRegisteredToolName` 在 `model.ts:63-89`；`max_tokens: Math.max(..., 16_384)` 在 `model.ts:566`；`writableRootForSession` 的整理槽分支在 `writable-root.ts:79-85`；客户端 `unscopedSessions` 过滤整理槽在 `sessionChannel.ts:88`；Host `sessionList` 过滤在 `sessions.ts:1829`；`shouldKeepSession` 保护整理槽前缀在 `session-sweep.ts:57`；`App.tsx:2620` 抑制整理槽事件。
8. **TDD 骨架真实。** Task 1–11 均要求先写失败测试再实现。Task 12 串行跑 workspace 门禁并单独跑 `verify:aa`，Task 13 用隔离 `DSH_HOME` 走查规格 §11.2，并要求诚实标注跨平台 `BLOCKED`。
9. **计划文首「第六轮已批准」不作为闭合证据。** 规格评审记录没有第六轮，见 `B-1`。修订计划时不得沿用该自称。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

### B-1【虚假评审门禁】计划把不存在的第六轮独立复审写成 `APPROVED WITH MINOR FIXES`

- **位置**：计划 `:13,17-26`；对照规格文首 `:4` 与规格评审记录全文（止于 §12.3 `:635-639`）。
- **实证**：
  - 计划写：「评审记录……第一至五轮修订闭环；第六轮独立复审裁定 `APPROVED WITH MINOR FIXES`，下列 4 项收口点已直接吸收入本计划对应任务」。随后专节标题为「Global Constraints & 第六轮复审吸收清单」。
  - 在 `docs/superpowers/specs/2026-12-27-auto-skill-discovery-meta-skill-design-review.md` 全文检索 `第六轮` / `Round 6` / `Round-6` / `APPROVED WITH MINOR FIXES`，**零命中**。
  - 规格评审记录最后状态是 §12.3：`REVISED`（第五轮 7/7 局部补丁已回写，**待复核签核后进入 `writing-plans`**）。
  - 规格文首写明：「以第五轮修订闭环为进入实施计划（`writing-plans`）的退出门禁」。
- **问题**：这是把未发生的独立评审门禁写成已通过。规格退出条件尚未被独立签核；实施者会以为可以按已批准计划直接开工。4 项源码收口本身可以成立，但它们是计划作者对照 live source 的补丁，不是第六轮独立复审结论。
- **为何现有检查发现不了**：计划自己的 Task 0 只提交规格、评审记录与计划，不会核对评审记录里是否真有第六轮。后续 Task 也不会回读该自称。
- **修法**：
  1. 删除计划中全部「第六轮独立复审 / `APPROVED WITH MINOR FIXES`」表述。
  2. 若 4 项源码收口要保留，改写成「计划作者对照 live source 的补丁」，并分别落到 Task 5 / 7 / 2·3·6·9 / 8。
  3. 先补做规格要求的独立复核，把结论写入 design-review；在该复核完成前，不得把计划或规格写成已批准开工。
  4. 计划 `Spec & Reviews` 改为引用真实存在的评审轮次与本文件。

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### I-1【测试路径】策略包测试文件与提交目录写错

- **位置**：计划 Task 1 Files `:78`、Step 6 `:196`。
- **实证**：计划写 `packages/huaanwork-policy/tests/decide.spec.ts`（或现有策略测试文件），提交步骤 `git add packages/huaanwork-policy/tests/`。该目录不存在。真实测试文件是 `packages/huaanwork-policy/src/decide.test.ts`；`packages/huaanwork-policy/package.json:17` 的脚本是 `node --experimental-strip-types --test src/*.test.ts`。
- **影响**：Task 1 的失败测试和提交都会走错位置。括号里的「按仓库实际文件名追加」不能代替写对路径。
- **修法**：改为在 `src/decide.test.ts` 追加用例，Files / Step 1 / Step 6 全部改成该路径，并 `git add packages/huaanwork-policy/src/decide.test.ts`。

### I-2【测试路径】`limits.spec.ts` 不存在

- **位置**：计划 Task 2 Step 5 `:333`。
- **实证**：仓库只有 `dsh-plugin-huaanwork/tests/huaanwork-guardrails/limits-goal.spec.ts`，没有 `limits.spec.ts`。
- **影响**：Task 2 声称 ALL PASS 的命令会直接失败。4 步硬限也没有现成 limits 全量 spec 可挂。
- **修法**：新建发现槽 limits 测试文件，或把 4 步硬限断言写入 `skill-discovery-isolation.spec.ts`，并改命令。若继续跑 `limits-goal.spec.ts`，须写明它覆盖的是目标续轮，不是发现槽步数。

### I-3【测试路径】客户端回归测试文件名大小写与后缀错误

- **位置**：计划 Task 11 Step 4 `:1096-1097`。
- **实证**：计划写 `tests/client-huaanwork/SkillsView.spec.tsx`、`Settings.spec.tsx`。真实文件是 `tests/client-huaanwork/skillsView.spec.ts`、`tests/client-huaanwork/settings.spec.ts`。
- **影响**：Task 11 声称 ALL PASS 的命令找不到文件。
- **修法**：改成真实文件名。

### I-4【路由契约】`110 → 118` 漏改三份钉扎测试，且 `route-contract` 不只是改长度

- **位置**：计划 `:24`（第六轮 Minor 2）、Task 9 Files `:901-902`、Step 3 `:943`。
- **实证**：当前 110 钉在至少五处：
  - `tests/huaanwork-host/routes.spec.ts:57-60`
  - `tests/client-huaanwork/api.spec.ts:76,191-192`
  - `tests/huaanwork-host/route-contract.spec.ts:8,100-103,526-531`（双端恰好 110；`CLIENT_REQUIRED_KEYS` / `SERVER_EXPECTED_KEYS` / `OPTIONAL_KEYS_WHITELIST` 必须为每条新路由补键；`verifyMethodContract` 做严格双向 Set 相等）
  - `tests/huaanwork-host/knowledge-routes.spec.ts:3,1341,1837,1869,1916`
  - `tests/huaanwork-host/knowledge-organizer.spec.ts:1454-1455`
- **影响**：Task 9 只改 `routes.spec.ts` 与 `api.spec.ts` 时，局部测试可能先绿，Task 12 全量 `vitest run` 必红。`route-contract.spec.ts` 还要求新方法的 HTTP / path / 必含键双向一致；若三张表都不登记，两侧 `?? []` 会让契约测试空洞通过。这与 M2-3 计划评审 `I-4` 是同一类缺陷。
- **修法**：Task 9 明确列出上述五份文件。为 8 条 `skillSuggestion.*` 路由补齐 `CLIENT_REQUIRED_KEYS`、`SERVER_EXPECTED_KEYS`，必要时补 `OPTIONAL_KEYS_WHITELIST`，并加非空洞断言。若 `settings.get` / `settings.set` 把 `skill_discovery_enabled` / `os_observer_disclosure_acked` 列为必含或可选键，三张 settings 表同步更新。

### I-5【内置技能计数】新增 `skill-discovery` 会打破 `skills.spec.ts` 的 29 名精确清单，提交列表也漏了该文件

- **位置**：计划 Task 1 Step 5 `:187-189`、Step 6 `:193-204`。
- **实证**：`tests/huaanwork-guardrails/skills.spec.ts:705-736` 钉死 `scanBundledSkillEntries` **exactly 29 names**，且 `listBundledSkills().length === 29`。Task 1 创建 `skills/skill-discovery/SKILL.md` 后，bundled 扫描会变成 30。Step 5 会跑该 spec，但 `:189` 只写了「若 `skills.spec.ts` 有硬编码保留名列表」；Step 6 `git add` 不含该文件。`skillsLogic.spec.ts:149-153` 目前只断言保留名包含 `create-agent` / `create-skill`，加名不会立刻红，但仍应补 `skill-discovery` 断言。
- **影响**：Task 1 无法在现有钉扎下变绿；即便本地改了测试，提交也会漏文件。
- **修法**：把 `skill-discovery` 写入 29→30 清单，Files / Step 5 / Step 6 列入 `tests/huaanwork-guardrails/skills.spec.ts`。建议同时在 `skillsLogic.spec.ts` 增加 `RESERVED_SKILL_NAMES` 含 `skill-discovery` 的断言。

### I-6【隔离面测试缺口】Task 2 未按规格验证全部 11 项隔离面

- **位置**：计划 Task 2 Step 1 `:234-249`；规格 §5.3、§11.1(3)。
- **实证**：隔离测试只覆盖双端谓词、三处缺根 fail-closed、工具四处联动、调度抢占、4 步硬限与 `max_tokens`。实现步骤写了改 `bridge.ts`、`sessions.ts`、`session-sweep.ts`、`turn-anchors.ts`、`result-artifact-tools.ts`、`expert-team-dispatch.ts`、`claimed-hook.ts`、`knowledge-prompt.ts`、`protectedRoots`，但没有对应失败测试。规格 §11.1(3) 要求「双端 `isSkillDiscoverySessionId` 与全部 11 项隔离面验证」。
- **影响**：漏测会让发现槽会话漏进侧栏、事件流、启动清扫，或继续注入知识库提示词 / 登记锚点。Task 2 定向测试仍可通过。
- **修法**：在 `skill-discovery-isolation.spec.ts` 按 §5.3 逐项加断言，至少覆盖 Host / `sessionChannel`：不广播流事件、不向 UI 广播 `session/end`、`sessionList` / `unscopedSessions` 过滤、`shouldKeepSession` 前缀保护、锚点/结果页/专家团/知识库工具与提示词跳过、`protectedRoots` 含发现中立根。`App.tsx` 可留在 Task 11，但 Task 11 测试须补客户端过滤。

### I-7【采集状态机】Task 5 实现步骤没有把 `agent/error` 写成丢弃条件

- **位置**：计划 Task 5 Step 1 `:556-558` 与 Step 3 `:603`；规格 §6.1、§11.1(2)。
- **实证**：测试要求 `turn/end` `reason.kind === 'completed'` 且无 `agent/error` 才入账；Step 3 实现只写了 `onTurnEnd(sessionId, reasonKind)` 且 `if (reasonKind !== 'completed') drop`。`DiscoveryCollectorDeps` 也没有回合内 `agent/error` 跟踪字段。
- **影响**：只跟实现步骤的人会漏掉「回合内出现 `agent/error` 仍可能看到 completed / idle」的污染路径。规格 §6.1 仍写丢弃 `cancelled`，更需要计划把正向白名单写完整，见 `N-5`。
- **修法**：Step 3 写明：订阅并记录本回合是否出现 `agent/error`；即使随后 `turn/end.reason.kind === 'completed'`，只要出现过 `agent/error` 也丢弃。测试与实现步骤使用同一口径。

### I-8【打包路径】`supervisor.ts` 的 fork 相对路径没有钉死打包后的 `import.meta.url` 基准

- **位置**：计划 Task 7 Step 4 `:754`、Task 8 `:832-833`；规格 §6.2(1)；先例 `host-process.ts:209`；`tsdown.config.ts:26` 将 `electron-runtime` 打成入口。
- **实证**：计划让 `src/os-observer/supervisor.ts` 使用 `'./os-observer/os-observer-worker.js'`。若 supervisor 被打进 `lib/electron-runtime.js`，该路径碰巧能解析到 `lib/os-observer/os-observer-worker.js`。若 supervisor 以自身文件 URL 运行，正确相对路径是 `'./os-observer-worker.js'`。Task 8 注释还写「仅由 Electron Main 经 URL 拉起」，与 Task 7 的 `fileURLToPath` 不一致。
- **影响**：打包后观察进程可能 fork 到不存在的路径，OS 采集静默失败。无头单测若只注入假 `fork`，发现不了产物路径错误。
- **修法**：写明以**实际运行模块**的 `import.meta.url` 解析 worker 路径；Task 8 增加构建后 `lib/os-observer/os-observer-worker.js` 存在性断言（可挂在 `package.spec.ts`）；统一 Task 7 / 8 的 `fileURLToPath` 口径。

### I-9【客户端设置类型】Task 11 未点名 `ModelSettingsPayload`

- **位置**：计划 Task 11 Files `:1037`、Step 3 `:1080-1081`；规格 §4、§5.2(2)。
- **实证**：`Settings.tsx:31-48` 的 `ModelSettingsPayload` 目前没有 `skill_discovery_enabled` / `os_observer_disclosure_acked`。`Settings.tsx` 与 `App.tsx` 的 `settings.get` / `settings.set` 都走该类型。
- **影响**：设置页即使 UI 写了开关，类型和回填仍可能丢字段；Task 12 `typecheck` 才会暴露，Task 11 计划正文没有要求改类型。
- **修法**：Task 11 明确扩展 `ModelSettingsPayload`（以及读取处的缺省语义：发现开关 `!== false`，披露键 `=== true`），并列入 Files / `git add`。

## 4. 不阻断项（N）

### N-1 `validateEntry` 示例代码可能插在 `creationDraftId` 解析之前

- **位置**：计划 Task 3 `:426-439`；live `skill-local-state.ts:167-176`。
- **实证**：当前函数先建 `entry`，再逐字段填入 `creationDraftId` / `creationSessionId`。计划示例用 `entry.creationDraftId` 做互斥，但没有写明必须先解析 creation 字段。
- **修法**：写明先解析 `creationDraftId` / `creationSessionId`，再解析 `discoverySuggestionId` 并做互斥校验。

### N-2 Task 8 提交未列可能被钉扎测试扫到的文件

- **位置**：计划 Task 8 Step 3–4。
- **实证**：Step 3 会跑 `tests/mac-universal.spec.ts` 与 `tests/verify-packaged-runtime.spec.ts`。这两份测试目前多用 `toContain` / `arrayContaining`，不一定立刻红。
- **修法**：写明跑完后若失败就改这些测试，并把实际改动文件纳入提交。

### N-3 发现重评挂点应对齐现有 `drainUserQueue`

- **位置**：计划 Task 5 `:609`；live `sessions.ts:1370-1376`、`:1384-1388`。
- **实证**：现有整理槽重评挂在 `drainUserQueue` 的 `reevaluateKbOrganize?.()`，`releaseAndDrain` 先 `scheduler.release` 再调用 `drainUserQueue`。计划写「回合 `scheduler.release(...)` 且用户队列排空后调用 `onDiscoveryReevaluate`」。
- **修法**：对齐现有 `drainUserQueue` / `releaseAndDrain`，增加 `reevaluateSkillDiscovery` 同类挂点，避免另挂一套释放路径。

### N-4 Host 生产代码目前不引用 `huaanwork-migration/sessions.ts`

- **位置**：计划 `:24`、Task 6 `:659,679`。
- **实证**：`projectKey` 导出属实，且桌面包 `tsconfig` 包含 migration。Host 生产路径目前不从该模块取会话目录编码。
- **修法**：可复用，但须在 runner 旁注明这是路径编码函数，不是迁移流程；若不愿让 Host 依赖 migration 模块，应把同一编码抽到发现域自有 helper，并保持与上游 `projectKey` 逐字一致。

### N-5 规格 §6.1 / §6.2 仍保留与 live source 冲突的旧措辞

- **位置**：规格 `:195` 写「凡 `cancelled` 或 `error` 一律丢弃」；规格 `:204` 写 `utilityProcess.fork(new URL('./os-observer/os-observer-worker.js', import.meta.url))`。
- **实证**：`TurnEndReasonMap` 无 `'cancelled'`，取消走 `aborted`。`utilityProcess.fork` 只收 `string`。计划 Task 5 / 7 已按 live source 修正，方向正确。
- **修法**：回写规格这两处，避免实施时规格与计划互相打架。计划修订说明里应写明这是对规格旧措辞的源码校准，不是第六轮独立复审结论。

## 5. 规格覆盖矩阵

| 规格章节 / 要求 | 计划落点 | 判定 |
| --- | --- | --- |
| §2.1 默认开启可关；双开关；三大监测源；确认后才写技能库 | Task 1, 5, 7, 9, 11 | 覆盖 |
| §2.1.1 保存后默认未启用、双入口、编辑后保存 | Task 3, 10, 11 | 覆盖 |
| §2.2 非目标：无 keylogger、无通道 3、排除自动化/KB、4 项技术自保、无第二 SQLite | Task 4, 5, 7 | 覆盖 |
| §3.2 NFR：探针、150 ms 停观察进程、无头、256/2000/30 天、5 次/日、4 步/90 s、8192、冷却队列 | Task 2, 4, 6, 7, 9 | 覆盖 |
| §4 设置三处接线 + `os_observer_disclosure_acked === true` | Task 1 | 覆盖（客户端类型见 `I-9`） |
| §4 / §9 八处打包钉扎 | Task 8 | 覆盖（测试文件清单见 `N-2`，fork 路径见 `I-8`） |
| §4 不改共享锁 / `atomicWrite`；10 处 `writeSkillLocalEntry` | Task 3 | 覆盖 |
| §4 可导出子会话 API，不用私有 `childActivityOf` | Task 5 | 覆盖 |
| §4 四处工具联动 + 三处缺根 fail-closed | Task 1–2 | 覆盖 |
| §5.2 内置技能、Windows 披露文案与状态迁移、关闭联动 | Task 1, 9, 11 | 覆盖（29 名清单见 `I-5`） |
| §5.3 十一项隔离面 | Task 2 + Task 11 `App.tsx` | 部分（实现点到了，测试未全覆盖，见 `I-6`） |
| §6.1 纳入/排除、上卷、成功终态 | Task 5 | 部分（实现步骤漏写 `agent/error`，见 `I-7`） |
| §6.2 OS 隔离进程、脱盲、黑名单、TCC/披露门 | Task 7–8 | 覆盖（fork 路径需钉打包位置，见 `I-8`） |
| §6.3–6.4 抽取、自包含分词、分模态聚类、双通道、重评 | Task 4–5 | 覆盖 |
| §7.1 信任域、`admitSkillDiscovery`、硬预算 | Task 2, 6 | 覆盖 |
| §7.2 元技能、工具 schema、OS skip 规则、createAgent 前挂载 | Task 1, 6 | 覆盖 |
| §7.3 暂存、UUIDv4、override 三分校验 | Task 3, 6, 9 | 覆盖 |
| §8.1 八条路由 + WS 事件 | Task 3, 9 | 部分（漏 3 份 110 钉扎测试，见 `I-4`） |
| §8.2–8.3 双入口、长正文门禁、四动作、`SkillEditorModal` | Task 10–11 | 覆盖 |
| §8.4 唯一写盘、幂等、默认未启用 | Task 3, 9 | 覆盖 |
| §10 本地=技能库、注入防御、级联删除、损坏恢复 | Task 3–6, 9 | 覆盖 |
| §11.1 无头测试 | Task 1–11 | 部分（隔离面、路由契约、skills 29 名、错误测试路径） |
| §11.2 真机 6 项 + BLOCKED 发布门 | Task 13 | 覆盖 |

## 6. 所谓「第六轮」4 项收口的独立核对

**第六轮不存在于 design-review 记录。** 下面 4 项是对 live source 的独立核对，不是对一份不存在的 Round-6 纪要的确认。

| 计划声称 | 独立核对 | 计划落点是否完整 |
| --- | --- | --- |
| `TurnEndReasonMap` 无 `'cancelled'`，成功须正向白名单 | **属实。** `types.ts:202-229` | 测试口径对，实现步骤不完整，见 `I-7`；规格旧措辞见 `N-5` |
| `utilityProcess.fork` 只收 `string`，须 `fileURLToPath` | **属实。** `host-process.ts:209` | `fileURLToPath` 修正正确，相对路径还要按打包后模块位置写死，见 `I-8` |
| 四处接线：`projectKey`、`limits.ts` cancel 类型、`110 → 118`、`protectedRoots` | **源码事实基本属实。** | `110 → 118` 漏了三份钉扎测试，见 `I-4` |
| `uiohook-napi` MIT vs 静链 `libuiohook` LGPL | **属实。** `verify-licenses.mjs` 只读 npm manifest | Task 8 留痕要求可保留 |

## 7. 出口条件

计划可以进入 Task 0 之前，必须同时满足：

1. `B-1` 已写入计划与规格评审记录：删除第六轮已批准表述；4 项源码收口改记为 live-source 补丁；独立复核结论写入 design-review。
2. `I-1`～`I-3` 已改正全部错误测试路径与提交路径。
3. `I-4` 已把五处 `110` 钉扎和 `route-contract` 三张键表写入 Task 9。
4. `I-5` 已把 `skills.spec.ts` 29→30 清单与提交列入 Task 1。
5. `I-6` 已按规格 §5.3 补齐隔离面测试。
6. `I-7` 已把 `agent/error` 写入 Task 5 实现步骤。
7. `I-8` 已钉死 OS observer 的 fork 路径基准，并补构建产物断言。
8. `I-9` 已把 `ModelSettingsPayload` 写入 Task 11。
9. `N-1`～`N-5` 建议一并改掉。它们不单独阻断；其中 `N-5` 应回写规格，避免执行者按旧措辞改回错误 API。

计划、本评审文档修订完成并复审通过之前，准入保持 `ITERATE`。聚焦复审只核对上述写入是否与本文修法一致，不重开 §1 已核实的架构方向、Owner 裁定和 4 项 live-source 事实。

## 8. 子代理意见的采纳与驳回

| 子代理意见 | 本文处理 |
| --- | --- |
| 计划虚构第六轮独立复审门禁 | 采纳为 `B-1`。控制器全文检索规格评审记录，零命中；并核对 §12.3 仍为待复核签核 |
| 策略测试路径写错，且 `git add` 指向不存在的目录 | 采纳为 `I-1`。控制器核对 `package.json:17` 与 `src/decide.test.ts` |
| `limits.spec.ts` 不存在 | 采纳为 `I-2`。仓库仅有 `limits-goal.spec.ts` |
| 客户端回归测试文件名大小写/后缀错误 | 采纳为 `I-3`。真实文件为 `skillsView.spec.ts`、`settings.spec.ts` |
| `110 → 118` 漏改三份钉扎测试 | 采纳为 `I-4`。控制器核对五处 110 钉扎与 `route-contract` 三张表 |
| 新增内置技能会打破 29 名精确清单，提交列表漏文件 | 采纳为 `I-5`。控制器核对 `skills.spec.ts:705-736` |
| Task 2 未按规格验证全部 11 项隔离面 | 采纳为 `I-6` |
| Task 5 实现步骤没有把 `agent/error` 写成采集状态机的一部分 | 采纳为 `I-7` |
| `supervisor.ts` 的 fork 相对路径未考虑 tsdown 打包位置 | 采纳为 `I-8`，并补上「若打进 `electron-runtime.js` 则现路径碰巧可解析」的校准 |
| Task 11 未点名 `ModelSettingsPayload` | 采纳为 `I-9`。控制器核对 `Settings.tsx:31-48` |
| `validateEntry` 示例可能插在 creation 字段解析之前 | 采纳为 `N-1` |
| Task 8 提交未列可能被钉扎测试扫到的文件 | 采纳为 `N-2` |
| `drainUserQueue` 已有 `reevaluateKbOrganize` | 采纳为 `N-3` |
| Host 生产代码目前不引用 migration `projectKey` | 采纳为 `N-4` |
| 规格仍写 `cancelled` 与 `fork(URL)` | 采纳为 `N-5` |
| 会话校准补充：Task 1 `git add` 还应包含 `decide.test.ts` 与 `skills.spec.ts` | 并入 `I-1` / `I-5` |
| 会话校准补充：Task 2 若改动现有 scheduler / writable-root 等回归文件，提交列表也要写上 | 不单列。属提交卫生提醒，执行时按实际 diff 列入显式路径即可 |
| Goal / Architecture、Round-4/5 约束、TDD 骨架、安全面、10 处写盘审计、4 项 live-source 事实 | 采纳，写入 §1 与 §6 |

无驳回项。子代理将虚假第六轮标为 Critical，本文按仓库计划评审口径落为阻断 `B-1`。

## 9. 本轮未做的事

- 未修改计划、规格、规格评审记录或任何实现文件。
- 未创建 git commit。
- 未运行 workspace `typecheck` / `test`、策略包测试或根目录 `check`。计划尚未实现，基线测试绿灯不能证明修订后的计划可执行。
- 未做真机走查。
- 未把计划文首「第六轮已批准」当作闭合证据。
- 未把规格评审记录 §12.3 的「待复核签核」改写成已通过。

---

## 10. 修订校准、额外源码修补与第二轮独立聚焦复审（2026-12-27）

- **历史保留**：§1–§9 首轮评审原文完整保留不改写。
- **复审对象**：修订后的实施计划 [`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md) 与已完成第六轮独立复核签核的设计规格 [`2026-12-27-auto-skill-discovery-meta-skill-design.md`](../specs/2026-12-27-auto-skill-discovery-meta-skill-design.md)（`design-review.md` §13 `APPROVED WITH MINOR FIXES`）。
- **复审方式**：先按 `receiving-code-review` 逐项反证首轮 15 项意见（0 项误报，1 项措辞校准：`B-1` 盘上确无第六轮记录，但「虚构」动机超出盘上可证边界；阻断级别不变）并回写计划与规格 `N-5`；随后补齐核验中额外发现的 14 项仓内真实接缝细节；最后派发全新只读 `research` 独立聚焦复审子代理逐项核验全部退出条件、额外修补及 41 个既有文件/测试路径锚点，再由控制器反证其 3 项 Minor 提醒并顺手落入计划。未修改业务源码，未运行构建或测试，未创建 commit。

### 10.1 首轮 15 项（`B-1`、`I-1`–`I-9`、`N-1`–`N-5`）独立复审闭环表

| 编号 | 独立复审判定 | 修订落点与实证 |
| --- | --- | --- |
| `B-1` | **PASS** | 移除全部「第六轮已批准 / `APPROVED WITH MINOR FIXES`」虚假自称；4 项源码事实改记为 live-source 校准补丁；`design-review.md` §13 已完成独立第六轮签核，本节完成计划聚焦复审签核，Task 0 Step 0 门禁闭合 |
| `I-1` | **PASS** | Task 1 Files / Step 1 / Step 6 全部改为 `packages/huaanwork-policy/src/decide.test.ts`（对齐 `package.json:17`） |
| `I-2` | **PASS** | Task 2 4 步硬限测试落入 `tests/huaanwork-host/skill-discovery-isolation.spec.ts`，Step 5 替换为真实存在的 `tests/huaanwork-guardrails/limits-goal.spec.ts` 并注明覆盖范围 |
| `I-3` | **PASS** | Task 11 修正为 `tests/client-huaanwork/skillsView.spec.ts` 与 `tests/client-huaanwork/settings.spec.ts` |
| `I-4` | **PASS** | Task 9 补齐全部 5 份 `110 → 118` 钉扎文件（`routes.spec.ts`、`api.spec.ts`、`route-contract.spec.ts` 含 8 条路由三张表 + 非空洞断言 + `settings.get`/`set` 键表、`knowledge-routes.spec.ts`、`knowledge-organizer.spec.ts`） |
| `I-5` | **PASS** | Task 1 补齐 `tests/huaanwork-guardrails/skills.spec.ts`（29 → 30 清单）与 `tests/client-huaanwork/skillsLogic.spec.ts` 并纳入 `git add` |
| `I-6` | **PASS** | Task 2 `skill-discovery-isolation.spec.ts` 按规格 §5.3 逐项补齐全部 11 项 Host/Guardrails 隔离面与 `protectedRoots` 断言；Task 11 补齐 `App.tsx` 客户端发现槽流过滤断言 |
| `I-7` | **PASS** | Task 5 Step 3 补齐 `hadAgentError: boolean` 污点字段与 `onAgentError(sessionId)`，与 `reasonKind !== 'completed'` 共同构成正向白名单丢弃条件 |
| `I-8` | **PASS** | 新增零 `'electron'` 导入的纯 Node 模块 `src/os-observer/worker-paths.ts`（参照 `knowledge/worker-paths.ts` 按包根解析 `lib/os-observer/os-observer-worker.js` 字符串路径），Task 8 `tsdown.config.ts` 注释统一并在 `tests/package.spec.ts` 增加构建产物存在性断言 |
| `I-9` | **PASS** | Task 11 明确扩展 `Settings.tsx:31-48` 的 `ModelSettingsPayload`（`skill_discovery_enabled?: boolean` 按 `!== false`、`os_observer_disclosure_acked?: boolean` 按 `=== true`） |
| `N-1` | **PASS** | Task 3 Step 4 明确 `discoverySuggestionId` 解析与互斥校验必须插在 `creationDraftId`/`creationSessionId` 解析（`:167-175`）之后 |
| `N-2` | **PASS** | Task 8 明确 `mac-universal.spec.ts` 与 `verify-packaged-runtime.spec.ts` 若调整则纳入显式 `git add` |
| `N-3` | **PASS** | Task 5 Step 3 对齐 `sessions.ts:1319-1378` 的 `setReevaluateKbOrganize` / `drainUserQueue` 模式，紧随 `reevaluateKbOrganize?.()` 调用 `reevaluateSkillDiscovery?.()` |
| `N-4` | **PASS** | 在 `skill-discovery/session-ids.ts` 维护自包含 `discoveryProjectKey(cwd)`，避免 Host 生产路径反向依赖 `huaanwork-migration/`，并在单测中与 `huaanwork-migration/sessions.ts:99` 做等价性断言 |
| `N-5` | **PASS** | 规格 §6.1(4) 与 §6.2(1) 已同步回写 `TurnEndReasonMap` 正向白名单与 `utilityProcess.fork` 字符串路径，且本计划文首同步更新为「已回写」 |

### 10.2 修订过程中顺手修复的 14 项仓内真实接缝与复审 Minor 落点

经逐项对照源码与独立子代理交叉验证，均已准确写入修订版计划：

1. **Task 1 `JWT_TOKEN` 正则尾部 `\b` 缺陷**：测试样例以非词字符 `-` 结尾，已改为 `(?![A-Za-z0-9_-])`。
2. **Task 2 Cordis `holders.ts` 登记与 `TurnAnchor['origin']`**：`huaanworkOnTurnActivity` 显式写入 `Context` 声明与 `HUAANWORK_CONTEXT_PROPS`（防 Cordis 抛 `without provide`）；`turn-anchors.ts:20` 联合类型同步补 `'skill-discovery'`；明确 `C6-M3`（`admitKbOrganize` 保持不主动抢占 `skill-discovery`，根互斥并发或满额待唤醒）。
3. **Task 2 `bridge.ts` 转发顺序**：转发给 `ctx.huaanworkOnTurnActivity` 位于 `childActivityOf` 提前 `return`（`:224, :305`）之前，避免丢失子会话工具/`turn/end`/`agent/error` 与 `session/disposed`。
4. **Task 5 `sessions.ts` 全路径级联与未包装用户输入**：`postSessionDiscoveryCleanup` 挂在 `releaseSessionRuntime`（`:1063` 旁），统一覆盖 `session.remove`、`project.remove`（`routes.ts:1398`）与 `task.remove`（`routes.ts:1712`）；新增 `setSessionDiscoveryTurnObserver` 在 `sendToAgent` 调用 `invokeSkillText` 前透传原始文本、锚点与显式 `/name`。
5. **Task 6 `runner.ts` 槽位释放**：改为调用注入的 `deps.releaseSlot(SKILL_DISCOVERY_SESSION_ID)`（生产注入 `releaseAndDrain`，对齐 `organizer.ts:926` / `index.ts:363`）。
6. **Task 7/8 编译次序、纯 Node `worker-paths.ts` 与 `tsconfig*.json`**：`src/os-observer/**/*.ts` 加入 `tsconfig.json` / `tsconfig.tests.json`；`os-observer-worker.ts` 移至 Task 8 安装 `uiohook-napi` 后创建，保证每步提交 `typecheck` 均绿；`worker-paths.ts` 零 `'electron'` 导入供 `tests/package.spec.ts` 直接调用。
7. **Task 7 `electron-runtime.ts` 与 `host-runtime-bridge.ts` 退出契约**：同步 `prepareToQuit()`（`:1459`）触发非阻塞停机，异步 `createShellDisposer()`（`:527`）内 `await supervisor.stop(150)`；`detachHostResources()`（`:475-485`）统一清理 OS 订阅。
8. **Task 8 `THIRD_PARTY_NOTICES.md` 与 `verify-mac-entitlements.ts`**：严禁手改 `THIRD_PARTY_NOTICES.md` 正文（规避 `verify:licenses` 结构比对失败），`libuiohook` LGPL 合规留痕记于 PR / `acceptance.md`；`scripts/verify-mac-entitlements.ts` 保持只读验证。
9. **Task 10/11 客户端细节**：修正 `useModalLayer` 来源 `@deepseek-ai/dsh-client-ui-primitives`、技术栈版本 `TypeScript 6` / `React 18`、`App.tsx` 透传权威建议状态避免破坏 `skillsView.spec.ts:72-80` 严格 RPC mock、`SkillSuccessCard` 复用传 `draftId={suggestionId}`（`SkillSuccessCard.tsx:5-9`），以及 `Settings.tsx` 防御读取空 `{}` mock（`settings.spec.ts:656,926`）。

### 10.3 最终准入结论

- **最终准入结论：`GO`（已达到可实施质量基准，允许进入 Task 0→13 执行）。**
- **剩余开放项**：0 Blocker / 0 Important / 0 未处理 Minor。
- **仍属 `BLOCKED` 的发布验收门禁（不阻断开工）**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（已在 Task 13 与规格 §11.2 诚实标注）。
- **效力边界**：§10 的 `GO` 只证明当时聚焦复审对首轮 15 项闭合自称成立。第三轮独立复核不采信该自称，结论以 §11 为准。

---

## 11. 第三轮独立复核：对照当前计划文本重判可实施质量（2026-12-27）

- **历史保留**：§1–§10 原文完整保留不改写。本节只追加第三轮结论，不回写首轮或第二轮正文。
- **复审对象**：当前工作区实施计划 [`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md)（1273 行，Task 0–13）与设计规格 [`2026-12-27-auto-skill-discovery-meta-skill-design.md`](../specs/2026-12-27-auto-skill-discovery-meta-skill-design.md)（552 行）。计划文首与本节对照的 §10 均自称第二轮 `GO`。
- **对照基准**：规格 D1–D8、§2–§11；规格评审记录 [`2026-12-27-auto-skill-discovery-meta-skill-design-review.md`](../specs/2026-12-27-auto-skill-discovery-meta-skill-design-review.md) §13；本仓库计划评审先例与 writing-plans 可执行性要求（精确路径、禁止 `...` 占位、跨任务契约可接线、列出的测试命令能覆盖规格点名行为）。
- **代码基线**：外层仓库 `HEAD` `0ba062054cee664af6257b665e6a1f3d6b8dd9ef`（`master`）。上游子模块只读引用，本轮未改动。
- **工作树边界**：评审时工作区有 4 个未跟踪文档：规格、规格评审记录、实施计划、本计划评审记录。本节为本次追加。未修改计划、规格或实现文件，未创建提交。
- **评审方法**：按 `requesting-code-review` 派发只读 `general-purpose` 子代理，对照规格与当前计划全文审核，并打开计划引用的源文件与测试文件核对锚点。控制器随后独立反证全部承重结论：核对 `discoveryProjectKey` 是否仍为 `...`；全文检索 `consumeDailyQuota` 调用点；核对 `huaanworkOnTurnActivity` 是否给出类型；检索仓内 `GetForegroundWindow` / `GetWindowText` / `systemPreferences`；核对规格 §6.3(1) 与 Task 5 OS 片段保留条件；核对 Task 6 runner 逐步清单与校验器测试口径；核对 Task 2 Step 5 是否列入 `turn-scheduler-kb-organize.spec.ts`；核对 `drainUserQueue` 现有顺序测试在新增可选回调后是否必红；并校准子代理把若干 Important 升为 Critical、以及把 `drainUserQueue` 测试必红写成事实的两处偏差。未运行测试或构建。
- **本轮判定（2026-12-27）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。** 阻断 **0** 项 / 同轮应补 **8** 项（`R3-I1`～`R3-I8`）/ 不阻断 **8** 项（`R3-N1`～`R3-N8`）/ 待 Owner 拍板 **0** 项。**0** 项要求推翻总体方向（非 NO-GO）：默认开启可关、「本地」= 正式技能库、监测主会话 + 上卷子会话 + OS 活动、排除自动化与知识库整理、A1/A2、无第二 SQLite Worker、通道 3 留二期、开关落在「设置 → 权限」，这些选择与规格及 Owner 裁定一致。问题集中在第二轮 `GO` 自称闭合后，计划仍留下占位函数、未接线的日配额扣减、未定义的采集钩子类型、不存在的 OS 窗口绑定，以及若干主路径实现仍停在要点。

严重度口径沿用本文文首：

- **阻断（B / Blocker）**：计划把未发生的独立评审门禁写成已通过，或按计划原文执行会让规格点名的主路径、隐私门禁或仓库硬约束落空，且计划列出的测试与收尾检查发现不了。
- **同轮应补（I / Important）**：规格点名的行为、测试文件、路由契约或任务自洽性缺失，实施时会迫使执行者临场发挥，或使该 Task 列出的测试命令无法变绿。
- **不阻断（N / Minor）**：接口注释、测试桩、证据路径或脚本读字段可以更严，不单独改变主链路是否可按修订后的计划执行。

会话中的 Critical / Important / Minor 分别落为本文的 B / I / N。子代理将 `discoveryProjectKey` 占位、缺失完整实现、以及过期 `GO` 标为 Critical；控制器校准后均落为 Important：源函数已点名、规格已冻结抽取规则、§10 `GO` 在磁盘上确实存在，但这些缺口仍使计划不能按原文开工。

### 11.1 已对齐、可保留的部分

以下均经控制器读计划、读规格、读码核实，修订计划时不必重做：

1. **Owner 裁定与规格 D1–D8 仍对齐。** 默认开启可关、「本地」专指正式技能库、监测普通主会话 + 上卷子会话 + OS 级操作、业务只排除自动化与知识库整理、A1/A2、放弃独立 SQLite Worker、通道 3 移至二期、开关落在「设置 → 权限」。
2. **首轮路径类问题在当前计划文本中大多已改对。** `packages/huaanwork-policy/src/decide.test.ts`（脚本 `node --experimental-strip-types --test src/*.test.ts`）、`limits-goal.spec.ts`、`skillsView.spec.ts` / `settings.spec.ts`、五份 `110 → 118` 钉扎、`skills.spec.ts:705-736` 当前正好 29 名、`Settings.tsx:31-48` 的 `ModelSettingsPayload` 均与仓库一致。
3. **若干 live-source 锚点属实。** `TurnEndReasonMap`（`deepseek-harness/packages/core/session/src/types.ts:202-229`）无 `'cancelled'`；`utilityProcess.fork` 收 `string`（`host-process.ts:209`）；`decide.ts:160-166` 可在 `kb_read_wiki` 后、`default:` 前插入；`limits.ts:17-20` 的 `cancel` 目前只接受 `{ kind: "parent" }`；`projectKey` 在 `huaanwork-migration/sessions.ts:99-118`；`protectedRoots` 在 `index.ts:297-304`；`holders.ts` Cordis `without provide` 契约在 `:169-182`。
4. **规格第六轮签核在记录上成立。** `design-review.md` §13 确有 `APPROVED WITH MINOR FIXES`。本轮审的是计划可执行性，不重开规格架构。
5. **Task 12 所列 workspace 脚本均存在。** `dsh-plugin-huaanwork/package.json` 含 `test`（`vitest run`）、`typecheck`、`build`、`verify:closure` / `bundled` / `cli` / `loader` / `profile` / `host` / `expert-team` / `licenses` / `operations`、`verify:aa`、`check:mac-package`、`dev`。
6. **仓库硬约束与真机门禁诚实标注仍在。** 不改 `deepseek-harness/`、不改共享 `withSkillStorageLock` / `atomicWrite`、workspace 命令、禁止 `git add -A`；Windows 实机钩子与 macOS 签名 TCC 继续标 `BLOCKED`。
7. **Task 2 指出的 bridge 转发顺序判断正确。** 当前 `bridge.ts:153`、`:222`、`:303` 对已知 child 提前 `return`，`session/disposed` 在 `:133`。计划要求在提前返回之前转发，这个顺序本身成立；缺的是类型与 Task 5 订阅，见 `R3-I3`。

### 11.2 同轮应补项（`R3-I` — 修订计划时一并写入正文）

#### R3-I1【占位符】`discoveryProjectKey` 函数体仍是字面量 `...`，§10.1 对 `N-4` 的 PASS 与当前计划不符

- **位置**：计划 Task 2 Step 3 `:304-307`；对照 `dsh-plugin-huaanwork/src/huaanwork-migration/sessions.ts:99-118`；§10.1 `N-4` 行。
- **实证**：计划写出

```ts
export function discoveryProjectKey(cwd: string): string {
  // 按上游 `projectKey` 规则编码（与 `huaanwork-migration/sessions.ts:99` 保持逐字一致）
  ...
}
```

  真实编码包含：空路径抛错；`/`、`\`、`:` 折叠为单个 `-`；不安全码元写成 `~XXXX`；去掉前导 `-`（空则 `root`）；截断 251；再包 `--…--`。
- **影响**：Task 6 runner `:723` 的 O(1) 清理依赖该函数。实施者必须自己补全 20 行编码。写错会删错目录或留下发现槽日志。Task 2 失败测试只断言「模块尚不存在」，发现不了编码错误。§10.1 把 `N-4` 标成 PASS，但当前计划仍是占位符。
- **为何未升为阻断**：源函数已点名，Task 6 测试清单还要求与 `projectKey` 做等价性断言；这不是「测试发现不了」的静默主路径失败。但 writing-plans 禁止 `...`，Task 2 不能按原文执行。
- **修法**：把 `sessions.ts:99-118` 的完整函数体贴进 Task 2，并保留与 `projectKey` 及真实落盘目录的等价性测试。

#### R3-I2【日配额】只检查 `hasDailyQuota`，全文没有 runner 调用 `consumeDailyQuota`

- **位置**：计划 Task 3 `:434`、`:458`；Task 6 runner 逐步清单 `:720-727`；规格 §3.2、§7.1(3)、§11.1(3)。
- **实证**：`consumeDailyQuota` 在计划中只出现两次，都在 Task 3。Task 6 逐步清单第 1 步只写「读 `settings` 与 `hasDailyQuota`」，随后 `admit` / `mkdir` / 清理 / 挂工具 / `createAgent` / 90 s 竞速 / `finally` 释放，没有任何扣减步骤。规格要求 `{ dailyQuotaDate, dailyRunsUsed }` 持久化，单日最多 5 次且跨重启生效。
- **影响**：按 runner 步骤原文执行，配额不会减少，5 次上限失效。Task 3 只测 store 自身；Task 6 测试清单未覆盖扣减时机；Task 12 全量测试也不会凭空出现该断言。
- **修法**：写明仅在 `admitSkillDiscovery` 成功且即将真正启动归纳时扣减；`skip`、信任域跳过、抢占、开关关闭不得扣减。Task 6 测试补「启动成功扣 1、admit 失败不扣、跨重启仍满额拒绝」。

#### R3-I3【采集钩子】`huaanworkOnTurnActivity` 没有 TypeScript 签名，Task 5 对不上 Task 2

- **位置**：计划 `:250`、`:273`、`:361`、`:630-650`、`:1005`。
- **实证**：Task 2 要求 bridge 转发 `turn/end`、`agent/error`、`session/disposed`、工具调用与技能调用，但没有事件联合类型、字段和回调签名。Task 5 `DiscoveryCollectorDeps` 只有 store / 开关 / 子会话判定 / 回调，采集入口写在 deps 之外的 `onTurnStart` / `onAgentError` / `onTurnEnd`，没有订阅 `huaanworkOnTurnActivity` 的方法。Task 9 只写「`bridge.ts` 活动回调连接」。
- **影响**：子会话上卷依赖该钩子。没有 payload 类型，Task 2 与 Task 5 的实施者会各自发明字段；漏转 child 的 `turn/end` 或工具事件时，Task 2 隔离测试即使写了「均经钩子转发」，也缺少可编译的契约。
- **修法**：在 Task 2 给出完整类型，至少包含 `kind`、`sessionId`、`reasonKind?`、`toolName?`、技能命中字段；Task 5 / 9 写明 collector 如何订阅，以及发现槽与整理槽自身不转发。

#### R3-I4【OS 采集】前景窗口查询指向了不存在的现成 `koffi` 绑定

- **位置**：计划 Task 8 `:875`；规格 §6.2。
- **实证**：计划写「macOS / Windows 可复用已有 `koffi` Win32 `GetForegroundWindow`/`GetWindowTextW` 或跨平台绑定」。在 `dsh-plugin-huaanwork/` 全文检索 `GetForegroundWindow` / `GetWindowText`，零命中。现有 `koffi` 用在 `windows-console-host.ts`（`user32` 只绑 `ShowWindow`）、`knowledge/cloud-placeholder.ts`、`windows-volume-diagnostics.ts`。`dsh-plugin-huaanwork/src` 也没有 `systemPreferences` / `CGPreflightListenEventAccess` 先例。
- **影响**：OS 采集是规格主路径。按计划原文去「复用已有绑定」会找不到 API；实施者必须自行发明 Windows 与 macOS 的前景窗口/进程名查询。无头单测若只注入假 `fork`，发现不了 worker 根本拿不到窗口标题。
- **修法**：在 Task 7/8 写出 Windows（`GetForegroundWindow` + `GetWindowTextW` + 进程名，UIPI 拒绝时静默跳过）与 macOS（被动 TCC 检测 + 前景应用/窗口查询）的具体 API、失败降级，以及 `parentPort` 消息协议。删除「已有绑定可复用」的不实前提。

#### R3-I5【可执行性】聚类、校验器、worker、确认 UI 仍停在要点，校验器测试口径还弱于规格正则

- **位置**：计划 Task 4 `:562-567`；Task 6 `:687-691`、`:716`；Task 8 `:873-877`；Task 10 `:1079-1081`；Task 11 `:1147-1162`；规格 §6.3–§6.4、§7.3。
- **实证**：
  - Task 4 Step 3 只写「核心实现要点（严格按规格 §6.3–§6.4）」和函数名清单，没有 `extractIntentTokens` / Jaccard / 簇代表特征 / `clusterId` 生成的可粘贴代码。规格 `B-I4` 要求两人独立实现产出一致。
  - 规格 §7.3 冻结 `curl\b`、`wget\b`、`Invoke-WebRequest`、`Invoke-RestMethod`、`powershell\s+.*-enc`、`(?:bash|sh|zsh)\s+-c\b`。计划 Task 6 测试写成 `curl `、`wget `、`powershell -enc`、`bash -c` 等子串，实现步骤只导出函数名。
  - Task 8 worker、Task 10/11 组件没有完整实现代码。对照本仓库刚通过的披露行计划：那份计划给了 `Interfaces: Consumes/Produces`、可运行测试代码和实现片段。
- **影响**：规格已经冻结抽取/聚类规则，所以这不是架构重开；但两人按当前计划独立实现，仍可能得到不同轨迹、不同拦截口径和不同 UI 门禁。子串拦截还会误伤或漏拦，与规格「不再按裸子串一刀切」冲突。
- **修法**：至少把承重算法、完整 `validateDiscoveryProposal` / `validateDiscoveryStructure`（含规格正则与 override 三分口径）、worker 入口、`SkillEditorModal` / `SkillSuggestionCard` 写成完整代码；承重测试给出可运行夹具，而不是只列条目。

#### R3-I6【OS 片段】Task 5 保留条件弱于规格 §6.3(1)

- **位置**：计划 Task 5 `:614`；规格 §6.1 低信号门槛与 §6.3(1)。
- **实证**：规格 §6.3(1) 要求「仅保留折叠步数 ≥ 2 **且**跨应用或含 ≥ 2 类操作语义的片段」。Task 5 测试只写「连续非黑名单事件在空闲 ≥ 30 s、满 5 分钟或折叠步数达 64 步时切分；< 2 折叠步丢弃」。
- **影响**：单应用、单语义、≥ 2 步的片段可能被错误入账，随后进入 OS 通道阈值。Task 5 自己的测试按计划原文仍可绿。
- **修法**：测试与 `collector.ts` 实现都写上规格的完整保留条件。

#### R3-I7【路由契约】五份 `110 → 118` 文件已列全，但 8 条路由的三张键表仍用「如」举例

- **位置**：计划 Task 9 `:961`、`:1009`；`tests/huaanwork-host/route-contract.spec.ts:535`、`:623-627`。
- **实证**：首轮 `I-4` 要求列出五份钉扎文件，当前计划已列出。但 `route-contract.spec.ts` 对 HTTP、path、必含键做双向严格相等；`?? []` 会让漏登记的方法空洞通过。计划仍写「完整登记……（如 `list` 可选 `stateCorrupt`、`accept` 可选 `name`/`alreadyCommitted`/`fieldErrors`、`openOsPermissions` 可选 `detail`）」，没有给出 8 条 `skillSuggestion.*` 的 `CLIENT_REQUIRED_KEYS` / `SERVER_EXPECTED_KEYS` / `OPTIONAL_KEYS_WHITELIST` 全表。Task 9 虽列出 kebab-case HTTP 路径，仍缺 method / HTTP / path / 必含键 / 可选键对照表。
- **影响**：实施者仍要猜键集。局部测试可能先绿，契约测试在键集写窄或写宽时才红；若三张表都漏登记，还可能空洞通过。
- **修法**：给出 8 行对照表，并写进 `api.ts` 与 `routes.ts` 的具体登记片段；三张键表按该表逐条落地，保留非空洞断言。

#### R3-I8【调度回归】Task 2 改了抢占顺序，却没把 kb-organize 调度测试列入回归

- **位置**：计划 Task 2 Step 4–5 `:335-376`；`tests/huaanwork-host/turn-scheduler-kb-organize.spec.ts:33-137`。
- **实证**：Task 2 修改 `admitUserTurn` 抢占顺序（先 `activeSkillDiscovery()` 再 `activeKbOrganize()`）和 `soleCapWriterSessionId()`。钉扎 kb-organize 抢占、单写者、`soleCapWriterSessionId` 的测试在独立文件 `turn-scheduler-kb-organize.spec.ts`。Task 2 Step 5 只跑 `turn-scheduler.spec.ts`。
- **影响**：即使现有用例不一定立刻红，计划也没有要求跑这份钉扎抢占语义的测试。Task 12 全量测试才会覆盖，但 Task 2 自己的绿灯会漏掉调度回归。
- **修法**：Task 2 Step 5 增加该文件；若断言需扩展 skill-discovery 抢占，一并改测试并纳入显式 `git add`。

### 11.3 不阻断项（`R3-N`）

#### R3-N1 计划没有 writing-plans 要求的 `Interfaces: Consumes / Produces` 块

跨任务只能靠后文点名。建议至少给 `session-ids.ts`、store、collector、runner、OS runtime、客户端 DTO 补上跨任务签名。

#### R3-N2 Task 3 点名了 OS / 客户端 DTO，没有字段表

计划 `:454`、`:462` 冻结 `OsActivityEvent`、`OsActivityBatch`、`SkillSuggestionItem`、`SkillSuggestionListResult`、`SkillSuggestionAcceptResult`，但没有字段。规格 §7.3 有 `SkillSuggestionRecord`，OS 批次与 list DTO 仍缺可执行类型定义。建议在 Task 3 给出完整 type 代码。

#### R3-N3 Windows 披露卡测试未钉死规格冻结文案

计划 Task 11 `:1129` 只写「展示完整 4 要点」。规格 §5.2(3) 已冻结 4 条要点与「暂不开启」状态迁移。建议把关键句写入 `skill-discovery-ui.spec.tsx` 断言。

#### R3-N4 `activity.ts` 只有「与 organizer-activity 同构」

计划 `:309`。`knowledge/organizer-activity.ts` 仅 55 行，模式清楚，但仍缺完整模块代码和 observer 类型。建议贴出完整 `activity.ts`。

#### R3-N5 Task 9 Files 的 `routes.ts` 行号锚到了 settings 区块

计划 `:956` 写 `routes.ts:735-795`。当前 `:734-774` 是 `settings.get` / `settings.set`；`ROUTE_TABLE` 从 `:672` 开始。新增 8 条路由不应以 settings 区块为插入锚点。

#### R3-N6 `api.ts` 注释仍写「109 方法」

`dsh-plugin-huaanwork/src/client-huaanwork/api.ts:25` 注释为「109 方法 → route 映射」，测试钉的是 110。计划不必单开任务修旧注释，但 Task 9 改 API 表时不要被注释带偏。

#### R3-N7 `classifyShell` 不是命令语义分类

`packages/huaanwork-policy/src/shell.ts:37-47` 返回 `"allow-test" | "deny" | "ask"`。规格写明复用该函数，计划跟着规格即可。若产品想要 `shell:git` 这类主干，需要另开规格，不在本轮重开。

#### R3-N8 `drainUserQueue` 新顺序缺少回归断言，但现有测试不会因可选回调必红

计划 Task 5 `:653` 要求在 `reevaluateKbOrganize?.()` 之后调用 `reevaluateSkillDiscovery?.()`。现有测试 `turn-scheduler-kb-organize.spec.ts:178-208` 只注册 automation 与 kb-organize，期望 `['drain', 'automation', 'kb-organize']`。新增回调在未注入时是 no-op，该测试按现状仍可通过。子代理所称「Task 5 会打破该测试」不成立。建议仍把该文件列入 Task 5 回归，并补一条注入 discovery 重评后的四段顺序断言。

### 11.4 门禁声称核对

| 声称 | 磁盘事实 | 本轮独立结论 |
| --- | --- | --- |
| 规格评审 §13 第六轮 `APPROVED WITH MINOR FIXES` | **存在。** `design-review.md` §13 结论为该句。 | 规格退出门禁在记录上成立。本轮不重开规格架构。 |
| 计划评审 §10 第二轮 `GO` | **存在。** 本文 §10.3 写 `GO`，并称 0 Blocker / 0 Important / 0 未处理 Minor。 | **该 `GO` 在本轮不再成立。** §10.1 将 `N-4` 标 PASS，但计划 `:306` 仍是 `...`。§10.3「0 Important」与当前计划不符。 |
| 计划文首「首轮 `B-1`、`I-1`–`I-9`、`N-1`–`N-5` 全部闭合；第二轮 §10 裁定 `GO`」 | 路径/钉扎/29 名/`ModelSettingsPayload`/`agent/error` 等首轮项，在当前计划文本中确实已改。 | **`N-4` 未闭合。** 其余首轮路径项可视为文本已改，但不能推出计划已可实施。 |
| Task 0 Step 0 三项门禁 | 三项都能在磁盘上找到对应段落。 | 门禁「记录存在」为真；「计划已达可实施质量」为假。不得按 Task 0 提交开工。 |

首轮闭合抽查（对当前计划 + 源码，不采信 §10 表格）：

| 项 | 当前计划 | 源码 |
| --- | --- | --- |
| 策略测试路径 | `src/decide.test.ts` | 文件存在 |
| `limits.spec.ts` vs `limits-goal.spec.ts` | 已改为 `limits-goal.spec.ts` | 仅有后者 |
| 客户端测试名 | `skillsView.spec.ts` / `settings.spec.ts` | 文件存在 |
| 五份 110 钉扎 | Task 9 已列全 | 五处当前都是 110 |
| `skills.spec.ts` 29 名 | 计划写 29→30 | `:705-736` 当前正好 29 名 |
| 隔离 11 面 | Task 2 清单已按 §5.3 展开 | 接缝行号大体属实 |
| Task 5 `agent/error` 污点 | Step 3 已写 `hadAgentError` | 与规格正向白名单一致 |
| OS worker 路径 | `worker-paths.ts` 包根解析，fork 传 string | 与 `host-process.ts:209` 先例一致 |
| `ModelSettingsPayload` | Task 11 已点名 `:31-48` | 当前类型无这两个字段 |
| `N-4` `discoveryProjectKey` | 仍为 `...` | `sessions.ts:99-118` 有完整实现可抄 |

### 11.5 子代理意见的采纳与驳回

| 子代理意见 | 本文处理 |
| --- | --- |
| `discoveryProjectKey` 仍是 `...`，应标 Critical | 采纳事实，校准为 `R3-I1`。源函数已点名，Task 6 还要求等价性测试，故不升阻断。 |
| Task 4/6/7/8/10/11 缺少完整代码，应标 Critical | 采纳为 `R3-I5`，OS 窗口假引用单列为 `R3-I4`。规格已冻结抽取规则，故不升阻断。 |
| 第二轮 `GO` 不能作为 Task 0 门禁，应标 Critical | 采纳结论，不单列为新的虚假门禁阻断：§10 `GO` 在磁盘上确实存在，问题是该结论已被本轮证伪。 |
| 日配额未接线 | 采纳为 `R3-I2`。控制器全文检索确认 `consumeDailyQuota` 只出现在 Task 3。 |
| `huaanworkOnTurnActivity` 无类型 | 采纳为 `R3-I3`。 |
| 校验器测试用子串、规格是正则 | 采纳为 `R3-I5` 的一部分。 |
| OS 片段保留条件弱于规格 | 采纳为 `R3-I6`。 |
| 路由键表仍用「如」举例 | 采纳为 `R3-I7`。五份文件已列全，故不再重复首轮 `I-4` 的「漏文件」。 |
| Task 2 未跑 `turn-scheduler-kb-organize.spec.ts` | 采纳为 `R3-I8`。 |
| DTO 无字段、Windows 披露文案未钉进测试、`activity.ts` 无完整代码、缺少 Interfaces 块 | 采纳为 `R3-N1`–`R3-N4`。 |
| Task 5 会打破 `drainUserQueue` 顺序测试 | **驳回「会打破」。** 控制器核对 `turn-scheduler-kb-organize.spec.ts:178-208`：未注入的 `reevaluateSkillDiscovery?.()` 是 no-op。改记为 `R3-N8` 覆盖缺口。 |
| `classifyShell` 返回值不是命令语义分类 | 采纳为 `R3-N7`，不重开规格。 |
| 首轮路径项大多已改对、规格 §13 签核存在、Task 12 脚本存在 | 采纳，写入 §11.1 与 §11.4。 |

### 11.6 出口条件

计划可以重新进入 Task 0 之前，必须同时满足：

1. `R3-I1` 已把完整 `discoveryProjectKey` 写入 Task 2，并保留等价性测试。
2. `R3-I2` 已写明 `consumeDailyQuota` 的唯一扣减时机，并补 runner 测试。
3. `R3-I3` 已给出 `huaanworkOnTurnActivity` 完整类型，并写明 Task 5 / 9 的订阅方式。
4. `R3-I4` 已删除「复用已有 koffi 前景窗口绑定」的不实前提，并写出 Windows / macOS 查询实现与 `parentPort` 协议。
5. `R3-I5` 已把聚类、校验器（含规格正则与 override 三分口径）、worker、两张确认组件写成可执行代码，承重测试给出夹具。
6. `R3-I6` 已把 OS 片段保留条件改成规格 §6.3(1) 全文。
7. `R3-I7` 已给出 8 条路由的 method / HTTP / path / 三张键表全表。
8. `R3-I8` 已把 `turn-scheduler-kb-organize.spec.ts` 列入 Task 2 回归。
9. `R3-N1`～`R3-N8` 建议一并改掉。它们不单独阻断。

计划修订完成并复审通过之前，准入保持 `ITERATE`。聚焦复审只核对上述写入是否与本节修法一致，不重开 §11.1 已核实的架构方向、Owner 裁定、首轮路径修补和规格 §13 签核。不得再引用 §10 `GO` 作为 Task 0 开工证据。

### 11.7 本轮未做的事

- 未修改计划、规格、规格评审记录或任何实现文件。
- 未创建 git commit。
- 未运行 workspace `typecheck` / `test`、策略包测试或根目录 `check`。计划尚未实现，基线测试绿灯不能证明修订后的计划可执行。
- 未做真机走查。
- 未把计划文首或 §10 的 `GO` 当作本轮闭合证据。
- 未重开已裁定的 Owner 决策。

### 11.8 最终准入结论

- **最终准入结论：`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。**
- **剩余开放项**：0 Blocker / 8 Important（`R3-I1`～`R3-I8`） / 8 Minor（`R3-N1`～`R3-N8`）。
- **仍属 `BLOCKED` 的发布验收门禁（不阻断开工，但本轮开工本身尚未放行）**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（已在 Task 13 与规格 §11.2 诚实标注）。
- **效力边界**：§11 的 `ITERATE` 只证明当时第三轮复核结论。第四轮聚焦复审见 §12；不得把计划文首「待第四轮签核」或 Task 0 自称的第四轮 `GO` 当作闭合证据。

---

## 12. 第四轮独立聚焦复审：对照修订计划核验 §11 出口条件（2026-12-27）

- **历史保留**：§1–§11 原文完整保留不改写。本节只追加第四轮结论，不回写首轮、第二轮或第三轮正文。
- **复审对象**：修订后的实施计划 [`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md)（3359 行，Task 0–13）。计划文首自称已按 §11 全量补齐 `R3-I1`–`R3-I8` 与 `R3-N1`–`R3-N8`，并写明待第四轮签核 `GO` 后方可执行；Task 0 Step 0.3 却写成第四轮已裁定 `GO`。
- **对照基准**：本文 §11.6 出口条件；规格 D1–D8、§2–§11；规格评审记录 §13。本轮是聚焦闭合复审，不重开已裁定的 Owner 决策、首轮路径修补或规格架构。
- **代码基线**：外层仓库 `HEAD` `0ba062054cee664af6257b665e6a1f3d6b8dd9ef`（`master`）。上游子模块只读引用，本轮未改动。
- **工作树边界**：评审时工作区仍为 4 个未跟踪文档。本节为本次追加。未修改计划、规格或实现文件，未创建提交。
- **评审方法**：按 `requesting-code-review` 派发只读 `general-purpose` 子代理，对照 §11 出口条件逐项核验修订计划，并打开计划引用的源文件核对锚点。控制器随后独立反证全部承重结论：核对 `discoveryProjectKey` 是否与 `sessions.ts:99-118` 逐字一致；检索 `consumeDailyQuota`、`huaanworkOnTurnActivity`、`GetForegroundWindow`、路由键表、`turn-scheduler-kb-organize.spec.ts`；核对 `sanitizer.ts` 是否仍为一句话、worker 是否依赖未定义 API、runner 是否只有 `runOne`、`noteTransientFailure` 是否在 Task 4 生产；核对 Task 9 `registerSkillDiscoveryTools(ctx, …)` 与 `runtime as OsObserverRuntime` 是否匹配 `index.ts` 真实接线；核对 Task 0 是否把尚未发生的第四轮 `GO` 写成开工门禁；并校准子代理「`apply()` 没有名为 `runtime` 的变量」这一处事实偏差。未运行测试或构建。
- **本轮判定（2026-12-27）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。** 阻断 **1** 项（`B-R4-1`）/ 同轮应补 **6** 项（`I-R4-1`～`I-R4-6`）/ 不阻断 **5** 项（`N-R4-1`～`N-R4-5`）/ 待 Owner 拍板 **0** 项。**0** 项要求推翻总体方向（非 NO-GO）。第三轮 8 项 Important 中 7 项已闭合，8 项 Minor 均已写入；剩余问题是 `R3-I5` 未真正闭合，以及修订引入的假门禁与 Host 装配/OS 采集新洞。

严重度口径沿用本文文首。会话中的 Critical / Important / Minor 分别落为本文的 B / I / N。

### 12.1 §11 出口条件闭合表

| 编号 | 判定 | 计划证据 | 源码 / 规格证据 |
| --- | --- | --- | --- |
| `R3-I1` | **PASS** | Task 2 `:321-341` 给出完整 `discoveryProjectKey`；`:274` 要求与 `projectKey` 做 POSIX / Windows / 中文 / 空串 / 超长等价测试。全文检索无函数体 `...` 占位。 | live `sessions.ts:99-118` 与计划函数体一致。 |
| `R3-I2` | **PASS** | Task 6 `:1533-1536`、`:1798-1801`：仅在即将 `followup` 时扣减；`skip` / 信任域跳过 / 抢占不扣；测试覆盖启动扣 1、admit 失败不扣、跨 store 实例仍满额拒绝。 | 规格 §7.1(3) 要求日配额持久化、单日 5 次。 |
| `R3-I3` | **PASS** | Task 2 `:354-383` 给出 4 变体联合类型；Task 5 `handleTurnActivity`、Task 9 `:2581-2583` 订阅。 | live `bridge.ts:153/:222/:303` 确有 child 提前返回。 |
| `R3-I4` | **PASS** | Task 7 `:1868`、`:1935-2088` 删除假复用前提，给出 Win32 `GetForegroundWindow` / `GetWindowTextW` / `QueryFullProcessImageNameW` 与 macOS AX 绑定，以及 `parentPort` 协议。 | 仓内 `dsh-plugin-huaanwork/src` 仍为零现成前景窗口绑定；`windows-console-host.ts:39,48` 只绑 `ShowWindow`；`koffi@3.1.5` 已安装。 |
| `R3-I5` | **FAIL** | 已写出：Task 4 抽取 / Jaccard / 资格函数、Task 6 完整校验器与规格正则、Task 8 worker、Task 10 两组件。未闭合：Task 7 `:2149` `sanitizer.ts` 仍是一句话；Task 6 只贴 `runOne`；Task 4 store 仍是要点；OS 通道测试 `:945` 仍是注释「另测」。 | 规格 §6.2 要求 sanitizer 承担脱盲 / 黑名单 / 限流；worker `:2317-2351` 依赖未定义的 `createOsSanitizer().push/dispose`。 |
| `R3-I6` | **PASS** | Task 5 `:1297-1300`、`:1338-1352` 均为「折叠步数 ≥ 2 且（跨应用或 ≥ 2 类 `os:` 语义）」。 | 规格 §6.3(1) 全文一致。 |
| `R3-I7` | **PASS** | Task 9 `:2508-2517` 8 行全表；插入锚点改为 `skill.setEnabled` 之后。 | live `routes.ts:1082-1091` 为 `skill.setEnabled`；`route-contract.spec.ts` 做双向严格相等。 |
| `R3-I8` | **PASS** | Task 2 Files `:258` 与 Step 5 `:500` 均列入 `turn-scheduler-kb-organize.spec.ts`。 | 该文件存在，并钉扎 kb-organize 抢占与 `soleCapWriterSessionId`。 |
| `R3-N1` | **PASS** | Task 2/3/4/5/6/7/8/9/10/11 均有 `Interfaces: Consumes/Produces`。 | writing-plans 跨任务签名已补。 |
| `R3-N2` | **PASS** | Task 3 给出 `OsActivityEvent` / `OsActivityBatch` / 客户端 DTO 完整类型。 | 与规格 §7.3 字段对齐。 |
| `R3-N3` | **PASS** | Task 11 `:3210-3214` 把规格 §5.2(3) 四条冻结文案写入 UI 测试。 | 规格四要点一致。 |
| `R3-N4` | **PASS** | Task 2 `:343-412` 贴出完整 `activity.ts`。 | 与 `organizer-activity.ts` 同构。 |
| `R3-N5` | **PASS** | Task 9 Files 改为 settings 热联动 + `skill.setEnabled` 后插入。 | live `ROUTE_TABLE` 从 `:672` 起。 |
| `R3-N6` | **PASS** | Task 9 要求把 `api.ts:25`「109 方法」改为 118。 | live 注释仍为 109，计划已警告勿被旧注释带偏。 |
| `R3-N7` | **PASS** | Task 4 明确 `classifyShell` 返回 `'allow-test' \| 'deny' \| 'ask'`。 | live `shell.ts:37-47` 如此。 |
| `R3-N8` | **PASS** | Task 5 保留原 3 段测试，并新增注入 discovery 后的四段顺序断言。 | live `drainUserQueue` 现为 drain → automation → kb-organize。 |

计划文首 `:14` 已改为「待第四轮独立聚焦复审签核 `GO` 后方可进入 Task 0→13 执行」，不再把 §10 `GO` 当作开工证据。这点成立。Task 0 与文首互相打架，见 `B-R4-1`。

### 12.2 阻断项（`B-R4` — 必须先修订计划，否则不可开工）

#### B-R4-1【虚假评审门禁】Task 0 把尚未发生的第四轮 `GO` 写成开工门禁

- **位置**：计划 Task 0 Step 0 `:54`；对照文首 `:14` 与本文 §11.8 / 本节。
- **实证**：Task 0 写「计划评审记录已完成第四轮独立聚焦复审并裁定 **`GO`**（确认第三轮 `R3-I1`–`R3-I8` 全部闭合）」。磁盘上的本文件在本节写入前止于 §11 `ITERATE`；本节复审结论仍为 `ITERATE`，且 `R3-I5` 未闭合。
- **影响**：执行 Task 0 会在门禁记录为假时提交并开工。这与首轮 `B-1` 同类：把未发生或尚未通过的独立评审写成已通过。
- **修法**：Step 0.3 改为「待本轮聚焦复审写入 plan-review 且裁定 `GO`」；复审通过前不得写「已完成第四轮 / R3-I 全部闭合」。文首可保留「待签核」，但不得与 Task 0 互相打架。

### 12.3 同轮应补项（`I-R4` — 修订计划时一并写入正文）

#### I-R4-1【`R3-I5` 未闭合】`sanitizer.ts` 仍不可执行，worker 无法按原文落地

- **位置**：计划 Task 7 `:1870`、`:1884`、`:2149`；Task 8 worker `:2237`、`:2260`、`:2317-2351`；Task 7 测试 `:1890-1892`。
- **实证**：Task 7 对 sanitizer 只写「实现上述字符脱盲、黑名单过滤、窗口标题脱敏截断（≤ 128 字符）及 500 ms / 64 事件批聚合器」。worker 已假定 `createOsSanitizer({ selfPid, onBatch })`、`push()`、`dispose()`。测试还要求产出 `os:drag`，但 worker 代码只有 click / wheel，没有 drag 分支。
- **影响**：OS 采集是规格主路径。实施者必须临场发明 sanitizer API；按计划粘贴 worker 后也无法通过 Task 7 测试。
- **修法**：贴出完整 `sanitizer.ts`（选项类型、`push` / `dispose`、黑名单、脱敏截断、批聚合），并让 worker 真正产生 `os:drag`。

#### I-R4-2【runner / store 半截】Task 6 仍缺工厂，并调用了 Task 4 未生产的 API

- **位置**：计划 Task 6 `:1455`、`:1732-1840`；Task 4 `:1235-1242`。
- **实证**：Interfaces 宣称产出 `createSkillDiscoveryRunner`，实现只给出 `runOne`，缺少工厂、`enqueueCluster`、`cancelActive`、`selectDiscoveryModel`、`EligibleCluster`。`:1821` 调用 `deps.indexStore.noteTransientFailure(cluster.clusterId)`，但 Task 4 store 方法列表没有该方法；全文检索 `noteTransientFailure` 只出现在 runner 这一处。`:1811` 的 `followup({ id: randomUUID(), ... })` 也没有对齐现有整理槽的 `MessageId(randomUUID())`（`knowledge/organizer.ts:20,825`）。
- **影响**：后台归纳是规格主路径。按片段无法编译，也无法落实信任域选型与 5 分钟瞬态退避。
- **修法**：补贴完整 `runner.ts`（含 `MessageId` 包装 followup id），并在 Task 4 给出 `noteTransientFailure` 与完整 `createDiscoveryIndexStore`。

#### I-R4-3【工具注册】Task 9 按片段注册发现工具会静默失败

- **位置**：计划 `:2586`、`:1670-1672`；live `index.ts:87`、`:637-684`。
- **实证**：计划写 `registerSkillDiscoveryTools(ctx, discoveryHost.toolHost)`。Host 根 `apply` 的 inject 是 `['webServer','agents','subagents','desktopRuntime']`，不含 `tools`。现有技能 / 知识库工具都在 `ctx.plugin({ inject: ['tools'] })` 里用 `toolCtx` 注册。计划自己的 `registerSkillDiscoveryTools` 在 `!c.tools?.register` 时直接 no-op。
- **影响**：按片段粘贴后，发现槽拿不到 `skill_discovery_get_cluster` / `skill_discovery_emit_candidate`，主路径失败；Task 9 路由测试不一定能发现。
- **修法**：写明在现有 `inject: ['tools']` effect 内用 `toolCtx` 注册，并纳入该 effect 的 disposer。

#### I-R4-4【OS 桥接】Task 9 的 `runtime` 接错对象，且没有把批次送进 collector

- **位置**：计划 `:2577`、`:2500-2505`、`:1275`、`:1413`；live `index.ts:261`、`:437-447`。
- **实证**：计划写 `osObserverRuntime: runtime as OsObserverRuntime`。`apply()` 里确有名为 `runtime` 的变量，但它是 `ctx as unknown as AutomationRuntime`（`index.ts:261`），不是 `ctx.desktopRuntime`。现成模式是 `ctx.desktopRuntime as SystemResumeRuntime`（`index.ts:437-447`）。`host.ts` 仍是要点列表；全文没有把 `subscribeOsActivity` 接到 `collector.onOsActivityBatch`。
- **影响**：OS 批次进不了 Host 采集器，跨应用监测主路径断开。
- **修法**：改为 `ctx.desktopRuntime as OsObserverRuntime`，在 `start()` 或装配处 `subscribeOsActivity(batch => collector.onOsActivityBatch(batch))`，dispose 时退订。

#### I-R4-5【无头测试】Task 7 测试会静态拉起 `permissions.ts` 的 Electron 导入

- **位置**：计划 `:2093`、`:1908`；live `vitest.config.ts` 环境为 `node`；`tests/electron-runtime.spec.ts:536`。
- **实证**：`permissions.ts` 直接 `import { shell, systemPreferences } from 'electron'`。Task 7 测试要求导入 `supervisor.ts`。现有会加载 Electron 运行时的测试都显式 `vi.mock('electron')`。计划只给 `worker-paths.ts` 写了「无需 mock」，没有给 `os-observer.spec.ts` 写 mock 或可注入权限探测。
- **影响**：Task 7 Step 5 列出的 `os-observer.spec.ts` 可能根本跑不起来。
- **修法**：权限探测拆成可注入接口；或在测试中 `vi.mock('electron')`；并写明 `permissions.ts` 只允许 Main / supervisor 引用，Host 只走 `OsObserverRuntime`。

#### I-R4-6【UIPI】静默跳过条件窄于规格

- **位置**：计划 `:1979-1995`；规格 §6.2(4)。
- **实证**：仅在 `OpenProcess` 失败时返回 `uipi-skipped`。`GetWindowTextW` 返回 0 时仍带着 `appName` 记为 `ok`。
- **影响**：规格要求读不到管理员提权窗口时静默跳过。只跳过 `OpenProcess` 失败会留下提权窗口的进程名轨迹。
- **修法**：`GetWindowTextW` 失败或标题不可读时同样返回 `uipi-skipped`，不推送事件。

### 12.4 不阻断项（`N-R4`）

#### N-R4-1 `computeClusterId` 把 `randomUUID()` 写入种子

计划 `:1169`。合并簇时复用旧 id 可工作，但新簇指纹不可复现，不利于「两人独立实现产出一致」。可改为稳定哈希，冲突再加后缀。

#### N-R4-2 worker 仍暂用 keycode 魔数

计划 `:2303-2310`，虽注明安装后改 `UiohookKey`。应在计划中直接写枚举名，避免实施时抄错。

#### N-R4-3 `SkillEditorModal` 把「何时使用」标成可选

计划 `:2977`。规格要求发现提案 `whenToUse` 必填。accept 路径虽会再校验，UI 仍可能先放出空值。

#### N-R4-4 Task 11 双入口接线仍是步骤说明

`App.tsx` / `SkillsView.tsx` / `Settings.tsx` 没有组件级代码。不单独否定 Task 10 已写出的两张确认组件，但双入口接线仍需实施者补全。

#### N-R4-5 darwin probe 未释放模块级 AX/CF 句柄

计划 `:2019-2022` 在模块生命周期内持有 `systemWide` 与属性 CFString。进程级泄漏很小，但与测试要求的 `finally` 释放口径不完全一致。

### 12.5 门禁声称核对

| 声称 | 磁盘事实 | 本轮结论 |
| --- | --- | --- |
| 文首：第三轮 §11 已证伪 §10 `GO`，本修订待第四轮签核后方可执行 | 文首 `:14` 确实不再把 §10 `GO` 当作开工证据 | 文首口径正确 |
| 文首：已全量补齐 `R3-I1`–`R3-I8` 与 `R3-N1`–`R3-N8` | `R3-I1/I2/I3/I4/I6/I7/I8` 与 8 个 Minor 在文本上已补；**`R3-I5` 未闭合** | 自称过度 |
| Task 0 Step 0.3：第四轮已裁定 `GO`，且 R3-I 全部闭合 | 本节复审结论为 `ITERATE`；`R3-I5` 未闭合 | **当前为假门禁**，见 `B-R4-1` |
| 规格评审 §13 `APPROVED WITH MINOR FIXES` | 本轮不重开规格架构 | 不作为计划可实施证据 |

### 12.6 子代理意见的采纳与驳回

| 子代理意见 | 本文处理 |
| --- | --- |
| `R3-I1/I2/I3/I4/I6/I7/I8` 与 8 个 Minor 已闭合 | 采纳，写入 §12.1。 |
| `R3-I5` 仍 PARTIAL | 采纳事实；因 sanitizer / runner / store 缺口，控制器落为 **FAIL**。 |
| Task 0 假 `GO` 门禁 | 采纳为阻断 `B-R4-1`。 |
| sanitizer 不可执行、runner 半截、工具注册 no-op、OS 订阅缺失、Electron mock 缺失、UIPI 跳过偏窄 | 采纳为 `I-R4-1`～`I-R4-6`。 |
| 「`apply()` 没有名为 `runtime` 的变量」 | **校准后采纳结论、不采纳事实表述。** `index.ts:261` 确有 `runtime`，但它是 `AutomationRuntime`（整个 `ctx`），不是 `desktopRuntime`。按片段粘贴仍会把错误对象当成 OS 桥。 |
| `computeClusterId` 随机种子、keycode 魔数、`whenToUse` 可选、Task 11 无组件代码、darwin 句柄未释放 | 采纳为 `N-R4-1`～`N-R4-5`。 |
| 计划文首不再把 §10 `GO` 当作开工证据 | 采纳，写入 §12.1 与 §12.5。 |

### 12.7 出口条件

计划可以重新进入 Task 0 之前，必须同时满足：

1. `B-R4-1` 已改正 Task 0 Step 0.3，不得把尚未通过的第四轮复审写成 `GO`。
2. `I-R4-1` / `R3-I5` 已贴出完整 `sanitizer.ts`，worker 能按该 API 编译，并真正产生 `os:drag`。
3. `I-R4-2` 已补贴完整 `runner.ts` 与 `createDiscoveryIndexStore`（含 `noteTransientFailure`），`followup` id 对齐 `MessageId`。
4. `I-R4-3` 已改为在 `inject: ['tools']` effect 内用 `toolCtx` 注册发现工具。
5. `I-R4-4` 已改为从 `ctx.desktopRuntime` 窄化 `OsObserverRuntime`，并把 `subscribeOsActivity` 接到 `collector.onOsActivityBatch`。
6. `I-R4-5` 已为 Task 7 测试写明 `vi.mock('electron')` 或可注入权限探测。
7. `I-R4-6` 已把 `GetWindowTextW` 失败纳入 `uipi-skipped`。
8. `N-R4-1`～`N-R4-5` 建议一并改掉。它们不单独阻断。

计划修订完成并复审通过之前，准入保持 `ITERATE`。聚焦复审只核对上述写入是否与本节修法一致，不重开 §12.1 已核实闭合的 `R3-I1`–`R3-I4`、`R3-I6`–`R3-I8`、`R3-N1`–`R3-N8`，也不重开 Owner 裁定与规格 §13 签核。不得引用 Task 0 自称的第四轮 `GO` 或已失效的 §10 `GO` 作为开工证据。

### 12.8 本轮未做的事

- 未修改计划、规格、规格评审记录或任何实现文件。
- 未创建 git commit。
- 未运行 workspace `typecheck` / `test`、策略包测试或根目录 `check`。计划尚未实现，基线测试绿灯不能证明修订后的计划可执行。
- 未做真机走查。
- 未把计划文首「待第四轮签核」或 Task 0 自称的第四轮 `GO` 当作闭合证据。
- 未重开已裁定的 Owner 决策。

### 12.9 最终准入结论

- **最终准入结论：`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。**
- **剩余开放项**：1 Blocker（`B-R4-1`） / 6 Important（`I-R4-1`～`I-R4-6`） / 5 Minor（`N-R4-1`～`N-R4-5`）。其中 `I-R4-1` 同时表示第三轮 `R3-I5` 仍未闭合。
- **仍属 `BLOCKED` 的发布验收门禁（不阻断开工，但本轮开工本身尚未放行）**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（已在 Task 13 与规格 §11.2 诚实标注）。

---

## 13. 第五轮独立聚焦复审：对照修订计划核验 §12.7 出口条件（2026-12-27）

- **历史保留**：§1–§12 原文完整保留不改写。本节只追加第五轮结论，不回写首轮至第四轮正文。
- **复审对象**：修订后的实施计划 [`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md)（4617 行，Task 0–13）。计划文首与 Task 0 Step 0.3 均写明待第五轮独立聚焦复审正式裁定 `GO` 后方可执行，不再自称第四轮已 `GO`。
- **对照基准**：本文 §12.7 出口条件；规格 D1–D8、§2–§11；规格评审记录 §13。本轮是聚焦闭合复审，不重开已裁定的 Owner 决策、首轮路径修补、第三轮已闭合项或规格架构。
- **评审尺度**：只核对接线契约、主路径是否可按计划原文落地、以及列出的测试能否发现主路径失败。不纠缠 FFI 签名、koffi 调用约定、CSS 类名、注释措辞，也不要求 Task 11 粘贴完整 `App.tsx` / `SkillsView.tsx` / `Settings.tsx`。
- **代码基线**：外层仓库 `HEAD` `0ba062054cee664af6257b665e6a1f3d6b8dd9ef`（`master`）。上游子模块只读引用，本轮未改动。
- **工作树边界**：评审时工作区仍为 4 个未跟踪文档。本节为本次追加。未修改计划、规格或实现文件，未创建提交。
- **评审方法**：按 `requesting-code-review` 派发只读 `general-purpose` 子代理，对照 §12.7 出口条件逐项核验修订计划，并打开计划引用的源文件核对锚点。控制器随后独立反证全部承重结论：核对 Task 0 是否仍写假 `GO`；核对 `sanitizer.ts` / worker `os:drag` / runner 工厂 / `noteTransientFailure` / `MessageId`；核对 `inject: ['tools']` 与 `ctx.desktopRuntime`；核对 `vi.mock('electron')` 与 `GetWindowTextW` 的 `uipi-skipped`；核对 Task 5 `onCandidateReady` 与 Task 9 `enqueueCluster` 是否同一契约；并校准子代理把若干接线缺口升为必须本轮阻断的尺度。未运行测试或构建。
- **本轮判定（2026-12-27）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。** 阻断 **0** 项 / 同轮应补 **1** 项（`I-R5-1`）/ 不阻断 **4** 项（`N-R5-1`～`N-R5-4`）/ 待 Owner 拍板 **0** 项。**0** 项要求推翻总体方向（非 NO-GO）。第四轮 `B-R4-1`、`I-R4-1`～`I-R4-6` 与 `R3-I5` 均已闭合；剩余问题是后台归纳主路径上 Task 5 与 Task 9 的候选回调契约互相打架。

严重度口径沿用本文文首。会话中的 Critical / Important / Minor 分别落为本文的 B / I / N。

### 13.1 §12.7 出口条件闭合表

| 编号 | 判定 | 计划证据 | 源码 / 规格证据 |
| --- | --- | --- | --- |
| `B-R4-1` | **PASS** | 文首 `:14` 写明待第五轮签核 `GO`；Task 0 `:50-54` 要求评审文档最新一轮正式裁定 `GO`，并禁止使用已失效的 §10 `GO`。全文不再出现「第四轮已裁定 GO」。 | 本节写入前，本文止于 §12 `ITERATE`。 |
| `I-R4-1` / `R3-I5` | **PASS** | Task 7 `:2792-2918` 贴出完整 `createOsSanitizer`（`push` / `flush` / `dispose`、黑名单、脱敏截断、500 ms / 64 事件聚合）。Task 8 worker `:3209-3259` 按该 API 调用，并在位移 ≥ 12 px 时发出 `os:drag`（`:3237-3241`）。 | 规格 §6.2 要求 sanitizer 承担脱盲 / 黑名单 / 限流。 |
| `I-R4-2` | **PASS** | Task 6 `:2245-2460` 给出 `createSkillDiscoveryRunner` 工厂、`enqueueCluster`、`cancelActive`、`selectDiscoveryModel`；`:2341` 使用 `MessageId(randomUUID())`。Task 4 `:1407`、`:1429-1614` 给出完整 `createDiscoveryIndexStore`，含 `noteTransientFailure`。 | live `organizer.ts:20,825` 同样 `MessageId(randomUUID())`。 |
| `I-R4-3` | **PASS** | Task 9 `:3736-3737` 禁止在根 effect 注册工具；`:3778-3787` 在既有 `inject: ['tools']` effect 内用 `toolCtx` 调用 `registerSkillDiscoveryTools`。 | live `index.ts:87` 根 inject 不含 `tools`；`:637-684` 为 tools 子插件。 |
| `I-R4-4` | **PASS** | Task 9 `:3739`、`:3759` 从 `ctx.desktopRuntime` 窄化 `OsObserverRuntime`，明确不传 `index.ts:261` 的 `runtime`。`host.ts` `:3579-3582` 把 `subscribeOsActivity` 接到 `collector.onOsActivityBatch`，`:3670-3671` 退订。 | live `index.ts:261` 的 `runtime` 是 `AutomationRuntime`；`:437-447` 才是 `ctx.desktopRuntime as SystemResumeRuntime`。 |
| `I-R4-5` | **PASS** | Task 7 `:2527` 要求 `os-observer.spec.ts` 对 `permissions.ts` 使用 `vi.mock('electron')`；`:2728` 限定该模块只允许 Main 引用；supervisor 经 `probePermissions` 注入。 | live `vitest.config.ts` 环境为 `node`；`electron-runtime.spec.ts:536` 为 mock 先例。 |
| `I-R4-6` | **PASS** | Task 7 `:2526`、`:2609-2612`：`GetWindowTextW` 返回 `<= 0` 时同样 `uipi-skipped`，不携带 `appName`。 | 规格 §6.2(4) 要求读不到提权窗口时静默跳过。 |
| `N-R4-1` | **PASS** | `computeClusterId` 改为 SHA-256 稳定哈希，冲突加 `-2` 后缀（`:1011-1015`、`:1302-1313`）。 | 不再把 `randomUUID()` 写入种子。 |
| `N-R4-2` | **PASS** | worker 使用 `UiohookKey` 枚举名（`:3191-3220`）。 | 不再依赖 keycode 魔数。 |
| `N-R4-3` | **PASS** | `accept-suggestion` 模式清空 `whenToUse` 时客户端拦截（`:3927`、`:4080-4085`）。 | 规格要求发现提案 `whenToUse` 必填。 |
| `N-R4-4` | **PASS** | Task 11 已给出停靠卡、披露卡与设置缺省语义片段（`:4437-4502`）。本轮尺度不要求粘贴三份完整页面文件。 | 规格 §8.2–§8.3 的双入口规则已写入测试清单。 |
| `N-R4-5` | **PASS** | darwin `dispose()` 释放模块级 AX/CF 句柄（`:2702-2708`）；测试要求 `finally` 释放（`:2526`）。 | 与第四轮口径一致。 |

### 13.2 同轮应补项（`I-R5` — 修订计划时一并写入正文）

#### I-R5-1【跨任务契约】Task 5 把达标回调写成簇 id 字符串，Task 9 却按完整 `EligibleCluster` 入队

- **位置**：计划 Task 5 `:1689-1691`、`:1744`、`:1831`；Task 6 `:2210`；Task 9 `:3435`、`:3541-3549`。
- **实证**：
  - Task 5 `DiscoveryCollectorDeps.onCandidateReady` 类型为 `(clusterId: string) => void`。Interfaces 只产出 `DiscoveryCollector` 方法列表，没有 `createDiscoveryCollector`。`triggerReevaluation` 只写「重评 14 天内达标簇」，没有写把哪一种载荷交给 runner。
  - Task 6 `enqueueCluster(cluster: EligibleCluster)` 需要 `sourceKind`、`endpointTier`、`clusterId` 等字段。`DiscoveryIndexStore` 只有 `findEligibleClusters` / `snapshotClusterSamples`，没有 `getCluster(clusterId)`。
  - Task 9 粘贴的 `host.ts` 导入 `createDiscoveryCollector`，并写 `onCandidateReady: (cluster) => runner.enqueueCluster(cluster)`。
- **影响**：后台归纳是规格主路径。按 Task 5 原文实现会发出字符串；按 Task 9 原文装配会对不上。Task 5 采集测试清单未覆盖 `onCandidateReady` 载荷；Task 6 测试直接调用 `enqueueCluster`；Task 9 路由测试覆盖 list/accept 等 HTTP 面。Vitest 默认剥类型，字符串误入 `enqueueCluster` 时 `cluster.clusterId` 为 `undefined`，达标簇可能静默不启动归纳。Task 12 `typecheck` 能发现签名冲突，但不能代替计划把契约写一致。
- **为何不升为阻断**：Task 9 已给出正确装配方向；把 Task 5 回调改成 `EligibleCluster` 并导出工厂即可闭合。这不是假门禁，也不是测试完全发现不了的隐私门禁失败。
- **修法**：
  1. Task 5 Interfaces 增加 `createDiscoveryCollector(deps): DiscoveryCollector`。
  2. `onCandidateReady` 改为 `(cluster: EligibleCluster) => void`。
  3. `triggerReevaluation` 写明：对 `findEligibleClusters` 返回的每个达标簇调用 `onCandidateReady(cluster)`。
  4. Task 5 测试补一条：达标后回调收到的是含 `clusterId` / `sourceKind` / `endpointTier` 的对象，而不是字符串。
  5. 保持 Task 9 `:3549` 现有装配。

### 13.3 不阻断项（`N-R5`）

#### N-R5-1 Task 9 调用了计划与 live source 都未定义的 `resolveSessionEndpointTier`

计划 `:3758`。采集器需要 `resolveEndpointTier(sessionId) => 'local-lan' | 'remote'`。仓内已有 `resolveSessionModel`（`session-models.ts:55`）与 `isLanEndpoint`。建议在 Task 9 写出适配函数：解析会话绑定端点，局域网/本机为 `local-lan`，否则 `remote`。不单独阻断，因为 Task 5 测试注入该函数，规则本身已冻结。

#### N-R5-2 Task 3 未点名 `createSkillSuggestionStore`，Task 9 已按该工厂导入

计划 Task 3 `:557-558`、`:704-706` 规定了 `SkillSuggestionStore` 方法；Task 9 `:3438`、`:3512` 导入 `createSkillSuggestionStore`。建议 Task 3 Interfaces 补上工厂签名。方法清单已足够实施，不单独阻断。

#### N-R5-3 Task 7 已点名 OS RPC，但未写出 Main 侧四方法与 `onBatch` 转发

计划 `:3056-3059` 要求 `createHostRuntime` / `bindNativeRuntime` 注册 `native:subscribeOsActivity` 等，并把 `electron-runtime.ts` 的装配写成退出停机。live 先例是 `SystemResumeRuntime`：Host `createHostRuntime` 发 RPC，Main `ElectronDesktopRuntime.subscribeSystemResume` 真正挂监听（`electron-runtime.ts:967`），`bindNativeRuntime` 用 callback id 回推（`host-runtime-bridge.ts:368-382`）。OS 批次需要同一通道携带 `OsActivityBatch`。本轮不把它升为 Important：接口、RPC 名、stub no-op 与 Host 订阅都已写出，实施者可按 resume 先例补 Main 方法体；Task 13 真机走查会覆盖「授权后能否产出 os-activity 候选」。建议仍在 Task 7 Step 4 补三句：`ElectronDesktopRuntime` 实现四个 `OsObserverRuntime` 方法；构造 `createOsObserverSupervisor`；`onBatch` 经 callback 通道推给 Host。

#### N-R5-4 Task 9 `host.ts` 脚注仍提 `listUserSkills`

计划 `:3680`。粘贴代码已使用 `takenNames`（live `skills-host.ts:220`）。删掉过期脚注即可。

### 13.4 门禁声称核对

| 声称 | 磁盘事实 | 本轮结论 |
| --- | --- | --- |
| 文首：第四轮维持 `ITERATE`，本修订待第五轮签核后方可执行 | 文首 `:14` 与 Task 0 `:50-54` 口径一致，未自称本轮已 `GO` | 门禁自称成立 |
| 文首：已按 §12 补齐全部缺口 | `B-R4-1` 与 `I-R4-1`～`I-R4-6` 在文本上已补 | 第四轮出口条件闭合；但修订后仍留下 `I-R5-1` |
| Task 0 Step 0.3：待第五轮聚焦复审签核 | 本节复审结论为 `ITERATE` | 不得开工 |
| 规格评审 §13 `APPROVED WITH MINOR FIXES` | 本轮不重开规格架构 | 不作为计划可实施证据 |

### 13.5 子代理意见的采纳与驳回

| 子代理意见 | 本文处理 |
| --- | --- |
| `B-R4-1`、`I-R4-1`～`I-R4-6`、`R3-I5`、`N-R4-1`～`N-R4-5` 已闭合 | 采纳，写入 §13.1。控制器逐项打开计划与 live 锚点复核。 |
| 无 Critical / 假门禁 | 采纳。 |
| Task 5 / Task 9 `onCandidateReady` 契约不一致，应阻止开工 | 采纳为 `I-R5-1`。控制器核对 `:1744` 为 `clusterId: string`，`:2210` 为 `EligibleCluster`，`:3549` 把对象交给 `enqueueCluster`，且 store 无按 id 取簇 API。 |
| `resolveSessionEndpointTier` 未定义、`createSkillSuggestionStore` 未在 Task 3 点名、OS RPC 未写 payload 通道、`listUserSkills` 脚注过期 | 采纳为 `N-R5-1`～`N-R5-4`。按本轮尺度不升 Important。 |
| `computeClusterId` Interfaces 漏写可选碰撞集合 | **不单列。** 测试与实现已包含该参数，属 Interfaces 行笔误，不改变可实施性。 |
| 子代理结论「With fixes / 暂不可开工」 | 采纳为本文 `ITERATE`。 |

### 13.6 出口条件

计划可以重新进入 Task 0 之前，必须同时满足：

1. `I-R5-1` 已统一 Task 5 / Task 9 的 `onCandidateReady` 契约：导出 `createDiscoveryCollector`，回调载荷为 `EligibleCluster`，`triggerReevaluation` 把达标簇对象交给 runner，并补测试。
2. `N-R5-1`～`N-R5-4` 建议一并改掉。它们不单独阻断。

计划修订完成并复审通过之前，准入保持 `ITERATE`。聚焦复审只核对上述写入是否与本节修法一致，不重开 §13.1 已核实闭合的第四轮项，也不重开 Owner 裁定与规格 §13 签核。不得引用已失效的 §10 `GO`、Task 0 尚未落地的第五轮 `GO`，或计划文首「已补齐全部缺口」作为开工证据。

### 13.7 本轮未做的事

- 未修改计划、规格、规格评审记录或任何实现文件。
- 未创建 git commit。
- 未运行 workspace `typecheck` / `test`、策略包测试或根目录 `check`。计划尚未实现，基线测试绿灯不能证明修订后的计划可执行。
- 未做真机走查。
- 未把计划文首「待第五轮签核」当作闭合证据。
- 未重开已裁定的 Owner 决策。
- 未把 FFI、CSS、完整页面粘贴或 resume 通道的实现细节升为阻断项。

### 13.8 最终准入结论

- **最终准入结论：`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。**
- **剩余开放项**：0 Blocker / 1 Important（`I-R5-1`） / 4 Minor（`N-R5-1`～`N-R5-4`）。
- **仍属 `BLOCKED` 的发布验收门禁（不阻断开工，但本轮开工本身尚未放行）**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（已在 Task 13 与规格 §11.2 诚实标注）。
- **效力边界**：§13 的 `ITERATE` 只证明本轮聚焦复审结论。在 `I-R5-1` 写入计划并再次聚焦复审裁定 `GO` 之前，不得按 Task 0→13 执行。

---

## 14. 第六轮独立聚焦复审：对照修订计划核验 §13.6 出口条件（2026-12-28）

- **历史保留**：§1–§13 原文完整保留不改写。本节只追加第六轮结论，不回写首轮至第五轮正文。
- **复审对象**：修订后的实施计划 [`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md)（4769 行，Task 0–13）。计划文首与 Task 0 Step 0.3 均写明待第六轮独立聚焦复审正式裁定 `GO` 后方可执行，不再自称第五轮或第六轮已 `GO`。
- **对照基准**：本文 §13.6 出口条件；规格 D1–D8、§2–§11；规格评审记录 §13；仓库 `HEAD` `0ba062054cee664af6257b665e6a1f3d6b8dd9ef` live source（含 `dsh-plugin-huaanwork/tsconfig.json`、`src/` 与 `packages/huaanwork-policy/`）。本轮是聚焦闭合复审，不重开已裁定的 Owner 决策、§13.1 已核实闭合的第四轮项或规格架构。
- **评审尺度**：同 §13，聚焦跨任务接线契约、仓库严格编译约束（`strict` / `exactOptionalPropertyTypes` / `noUnusedParameters`）、主路径是否可按计划原文落地及列出的测试能否变绿。
- **工作树边界**：评审时工作区仍为 4 个未跟踪文档。本节为本次追加。未修改计划、规格、规格评审记录或实现文件，未创建提交。
- **评审方法**：按 `requesting-code-review` 派发全新只读 `research` 子代理，对照 §13.6 出口条件与仓内 live source 核验修订计划；控制器随后逐项反证子代理返回的 3 项 Important 与 4 项 Minor，核对 live `dsh-plugin-huaanwork/tsconfig.json:18,23`、`holders.ts:155-200`、`skill-creation-drafts.ts:295-340`、`routes.ts:730-780`、规格 §8.4(1)（`:451-453`）及计划对应行号，确认 3/3 Important 与 4/4 Minor 全部属实。未运行测试或构建。
- **本轮判定（2026-12-28）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。** 阻断 **0** 项 / 同轮应补 **3** 项（`I-R6-1`～`I-R6-3`）/ 不阻断 **4** 项（`N-R6-1`～`N-R6-4`）/ 待 Owner 拍板 **0** 项。**0** 项要求推翻总体方向（非 NO-GO）。第五轮 `I-R5-1` 与 `N-R5-1`～`N-R5-4` 全部闭合（5/5 PASS）；但本轮修订在 `host.ts` 直接引入 1 处 `noUnusedParameters` 编译错误 + `emit` 双通道分裂，交叉核验亦暴露 `accept` 幂等重放/崩溃恢复死代码与 `holders.ts`/`index.ts` `exactOptionalPropertyTypes` 编译错误。

### 14.1 §13.6 出口条件与 `N-R5` 闭合表

| 编号 | 判定 | 计划证据 | 源码 / 规格证据 |
| --- | --- | --- | --- |
| `I-R5-1` | **PASS** | Task 5 `:1693-1694` 导出 `createDiscoveryCollector`、`:1753` `onCandidateReady: (cluster: EligibleCluster) => void`、`:1852-1923` 异步单飞合并 `triggerReevaluation`（含 `readEligibilitySnapshot`、`listExistingSkills`、`stateCorrupt` fail-closed）、`:1725-1729` 载荷与重评门控测试；Task 9 `:3674-3685` 对齐 Task 6 `:2534`；全文零残留 `onCandidateReady(clusterId: string)`。 | 规格 §6.4(2)-(4) 要求达标簇过滤冷却/抑制/待确认/现有技能相似度并在条件恢复时重评；与 Task 4 `EligibleCluster` / `EligibleClusterQuery` 字段对齐。 |
| `N-R5-1` | **PASS** | Task 9 `:3498, :3514, :3873-3888, :3909-3910` 给出 `resolveSessionEndpointTier` 完整实现并补齐单测。 | 对齐 live `session-models.ts:55`、`child-sessions.ts:32`、`network.ts:58`、`settings.ts:400`。 |
| `N-R5-2` | **PASS** | Task 3 `:558, :708-709` 显式导出 `createSkillSuggestionStore`、`SkillSuggestionEligibilitySnapshot` 与 `deleteSuggestion` / `readEligibilitySnapshot`。 | 与 Task 4 `createDiscoveryIndexStore` 工厂风格一致。 |
| `N-R5-3` | **PASS** | Task 7 `:3139-3182` 补齐 `host-runtime-bridge.ts` 双向通道 / `osActivitySubscriptions` / `detachHostResources` 与 `ElectronDesktopRuntime` 4 方法及 `createOsObserverSupervisor` 构造。 | 对齐 live `SystemResumeRuntime` 与 `electron-runtime.ts:527,967-979,1459`。 |
| `N-R5-4` | **PASS** | 已删过期 `listUserSkills` 脚注；`listUserSkills` 与 `listBundledSkills` 真实用于 `host.ts:3667-3673` `listExistingSkills`，`takenNames` 用于名称冲突校验。 | 对齐 live `skills-host.ts:82,220` 与 `huaanwork-guardrails/skills.ts:1276`。 |

### 14.2 同轮应补项（`I-R6` — 修订计划时一并写入正文）

#### `I-R6-1`【本轮修订引入：严格 TS `TS6133` + `emit` 双通道分裂】`host.ts` `dismiss`/`suppress` 未使用 `emit` 参数，且 `accept`/`dismiss`/`suppress` 忽略路由传入的 `emit`

- **位置**：计划 Task 9 `host.ts:3639-3648, :3736-3783`（具体 `:3751-3752, :3756, :3764`）；live `dsh-plugin-huaanwork/tsconfig.json:23`（`"noUnusedParameters": true`）。
- **实证**：本轮移除重复 `emit` 后，`dismiss(_profileDir, suggestionId, emit)` 与 `suppress(_profileDir, suggestionId, emit)` 函数体内不再引用 `emit`，`typecheck` 必报 2 处 `TS6133`；且 `emitChanged` 写死 `deps.emit`，导致 `accept`/`dismiss`/`suppress` 与 `clearPending`/`resetFilters` 广播通道分裂（若路由测试注入独立 `ctx.emit` spy，`accept`/`dismiss`/`suppress` 漏发 `skill-suggestion/changed`）。
- **影响**：Task 12 `typecheck` 必红，且 Task 9 路由测试对 `ctx.emit` 的单次广播断言极易失败。
- **修法**：`emitChanged` 签名改为 `(sourceSessionId?: string, targetEmit: (event: RpcEvent) => void = deps.emit)`，`accept` 调 `await emitChanged(record.sourceSessionId, emit)`，`dismiss`/`suppress` 调 `await emitChanged(undefined, emit)`（`resetFilters` 可同步复用 `await emitChanged(undefined, emit)`）。

#### `I-R6-2`【幂等重放与崩溃恢复死代码】`host.ts:accept` 先查暂存与 `takenNames`，导致重复 `accept` 与崩溃窗口重试全部被提前拒掉

- **位置**：计划 Task 9 `host.ts:3736-3754`、Step 1 #2 `:3511`、Task 3 `:558, :709, :800`；规格 §8.4(1)（`:451-453`）、§11.1(4)（`:541`）；live `skills-host.ts:498-516`（`findSkillByCreationDraftId`）、`skill-creation-drafts.ts:315-324`。
- **实证**：`accept` 先执行 `readSuggestion(suggestionId)`（顺序重放因暂存已删必在 `:3738` 失败）再执行 `takenNames(profileDir)`（崩溃窗口重试因技能已落盘必在 `:3741` 被拒为重名冲突），`createSkillFromSuggestion` 内的幂等分支变成死代码；且 `deleteSuggestion` 未注明遇 `ENOENT` 幂等忽略。对照 live `skill-creation-drafts.ts:315-324` 是在读草稿与 `takenNames` 之前先查 `findSkillByCreationDraftId`。
- **影响**：规格 §8.4(1)/§10(5) 点名的幂等与崩溃恢复主路径失效，且按原文实现会打红 Task 9 Step 1 #2 的 `skill-discovery-routes.spec.ts` 测试。
- **修法**：Task 3 `skills-host.ts` 参照 `findSkillByCreationDraftId` 导出 `findSkillBySuggestionId(storageRoot, suggestionId)`（区分 `committed` / `missing-dir` / `none`），并明确 `suggestionStore.deleteSuggestion` 遇 `ENOENT` 按幂等 no-op；Task 9 `host.ts:accept` 在 `readSuggestion` 与 `takenNames` 之前先查 `findSkillBySuggestionId`：命中 `committed` 补清残余暂存、补发 `skill/changed` + `emitChanged(record?.sourceSessionId, emit)` 并返回 `{ ok: true, name, alreadyCommitted: true }`；命中 `missing-dir` 返回字段错并保留暂存；仅 `none` 继续走校验与落盘。

#### `I-R6-3`【严格 TS `exactOptionalPropertyTypes` 编译失败 `TS2375`】`holders.ts` 未给 `huaanworkOnTurnActivity` 写 `| undefined`，`index.ts:3925` 赋 `undefined` 必报错

- **位置**：计划 Task 2 `:265, :469`（`holders.ts`）与 Task 9 `:3925`（`index.ts`）；live `dsh-plugin-huaanwork/tsconfig.json:18`（`"exactOptionalPropertyTypes": true`）、`holders.ts:183-191`。
- **实证**：Task 2 声明 `huaanworkOnTurnActivity?: SkillDiscoveryTurnActivityListener`，Task 9 退场写 `ctx.huaanworkOnTurnActivity = undefined`；在 `exactOptionalPropertyTypes: true` 下必报 `TS2375`/`TS2322`，且 Cordis accessor proxy 不能改用 `delete`。
- **影响**：按计划原文修改 `holders.ts` 与 `index.ts` 后，`corepack yarn workspace dsh-plugin-huaanwork typecheck` 必失败。
- **修法**：Task 2 `:265` 与 `:469` 改为 `huaanworkOnTurnActivity?: SkillDiscoveryTurnActivityListener | undefined`。

### 14.3 不阻断项（`N-R6`）

#### `N-R6-1` `resolveSessionEndpointTier` 嵌套在 `ctx.effect` 内未导出

计划 Task 9 `:3873`。建议提升为模块顶层 `export function` 并写入 Task 9 Produces，以便 Step 1 #4（`:3514`）直接单测。

#### `N-R6-2` Task 7 Interfaces 与 Step 4/5 存在小漏记

计划 Task 7 `:2596` Interfaces 漏写 `probeOsPermissions` 返回值的 `supported: boolean`（实际代码 `:2846-2850` 与 `:3028` 均有）；Step 4 建议补注 `createHostRuntime` 交叉返回类型 `& OsObserverRuntime`、`electron-runtime.ts` 导入 `utilityProcess` 与 `implements OsObserverRuntime`；Step 5 建议补跑 `tests/host-runtime-bridge.spec.ts` 与 `tests/electron-runtime.spec.ts`。

#### `N-R6-3` Task 9 Interfaces 漏列 4 个符号且 `settings.set` 未提示写前读 `prev`

Task 9 Interfaces 漏列 `getBundledSkill`、`readHuaanworkSettingsSync`、`writeHuaanworkSettings`、`requireSkillDiscoveryHost`；live `routes.ts:738-750` 仅在改 `agents_host`/`agents_port` 时读 `current`，建议在 `:3816` 注明 `settings.set` 写前统一读取 `prev = await readHuaanworkSettings(ctx.profileDir)` 再调 `onSettingsChanged(prev, written)`。

#### `N-R6-4` `suggestionStore.reconcileSessionRemoval` 冗余 `profileDir` 参数

计划 `:709, :1849`。与构造期绑定的 `profileDir` 冗余，可顺手收口为 `reconcileSessionRemoval(sessionId: string)`。

### 14.4 门禁声称核对

| 声称 | 磁盘事实 | 本轮结论 |
| --- | --- | --- |
| 文首 `:14`：第五轮 §13 因 `I-R5-1` 维持 `ITERATE`；待第六轮独立聚焦复审裁定 `GO` 后方可按 Task 0→13 执行 | 诚实准确，未把第六轮写成已通过 / 已 `GO`，未援引失效的 §10 `GO` 或 §13 `ITERATE` | 门禁自称成立 |
| Task 0 Step 0.3（`:50-54`）：待第六轮聚焦复审签核 | 与文首 `:14` 一致，无虚假 `GO` | 门禁自称成立 |
| 文首 `:14`：已闭合 `I-R5-1`、同链路 `EligibleClusterQuery` / 重评缺口与 `N-R5-1`–`N-R5-4` | 第五轮全部 5 项本身成立（5/5 PASS），但本轮修订引入 `I-R6-1` 且暴露 `I-R6-2` / `I-R6-3` | 前句成立；存在新发现 3 项 Important |
| 规格评审 §13 `APPROVED WITH MINOR FIXES` | 本轮不重开规格架构 | 不作为计划可实施证据 |

### 14.5 子代理意见的采纳与驳回

全部采纳（5 PASS + `I-R6-1`～`I-R6-3` + `N-R6-1`～`N-R6-4`），无驳回项。控制器已逐项对照 live `dsh-plugin-huaanwork/tsconfig.json:18,23`、`holders.ts:155-200`、`skill-creation-drafts.ts:295-340`、`routes.ts:730-780`、规格 §8.4(1)（`:451-453`）及计划对应行号完成独立反证。

### 14.6 出口条件

计划可以重新进入 Task 0 之前，必须同时满足：

1. `I-R6-1` 已修复 `host.ts` `emitChanged` 通道统一与 `dismiss`/`suppress` `TS6133`；
2. `I-R6-2` 已补齐 `findSkillBySuggestionId`、`deleteSuggestion` `ENOENT` 幂等，并在 `host.ts:accept` 入口前置幂等/崩溃恢复检查；
3. `I-R6-3` 已在 Task 2 `holders.ts` 声明补充 `| undefined` 满足 `exactOptionalPropertyTypes`；
4. `N-R6-1`～`N-R6-4` 建议一并改掉。它们不单独阻断；
5. 计划文首与 Task 0 Step 0.3 同步改为待第七轮独立聚焦复审签核 `GO`。

计划修订完成并复审通过之前，准入保持 `ITERATE`。第七轮聚焦复审只核对上述写入是否与本节修法一致，不重开 §13.1 / §14.1 已闭合项、Owner 裁定与规格 §13 签核。

### 14.7 本轮未做的事

- 未修改计划、规格、规格评审记录或任何源码。
- 未创建 git commit。
- 未运行测试或构建。
- 未做真机走查。
- 未把计划文首「待第六轮签核」当作闭合证据。
- 未重开已裁定项。

### 14.8 最终准入结论

- **最终准入结论：`ITERATE`（未达到可实施质量基准，暂不按 Task 0→13 执行）。**
- **剩余开放项**：0 Blocker / 3 Important（`I-R6-1`～`I-R6-3`）/ 4 Minor（`N-R6-1`～`N-R6-4`）。
- **仍属 `BLOCKED` 的发布验收门禁（不阻断开工，但本轮开工本身尚未放行）**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（已在 Task 13 与规格 §11.2 诚实标注）。
- **效力边界**：§14 的 `ITERATE` 只证明本轮聚焦复审结论。在 `I-R6-1`～`I-R6-3` 写入计划并经第七轮独立聚焦复审裁定 `GO` 之前，不得按 Task 0→13 执行。

---

## 15. 第七轮独立聚焦复审：对照修订计划核验 §14.6 出口条件（2026-12-28）

- **历史保留**：§1–§14 原文完整保留不改写。本节只追加第七轮结论，不回写首轮至第六轮正文。
- **复审对象**：修订后的实施计划 [`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md)（4821 行，Task 0–13）。计划文首与 Task 0 Step 0.3 均诚实写明待第七轮独立聚焦复审正式裁定 `GO` 后方可执行，无虚假 `GO` 门禁。
- **对照基准**：本文 §14.6 出口条件；规格 D1–D8、§2–§11；规格评审记录 §13；仓库 `HEAD` `0ba062054cee664af6257b665e6a1f3d6b8dd9ef` live source（含 `dsh-plugin-huaanwork/tsconfig.json` 全部严格编译选项、`src/` 与 `packages/huaanwork-policy/`）。本轮是聚焦闭合复审，不重开 §13.1 / §14.1 已核实闭合的第四/五轮项、Owner 裁定与规格架构。
- **评审尺度**：同 §14，聚焦 §14.6 出口条件、跨任务接线契约、仓库严格 TS 编译约束（`strict` / `exactOptionalPropertyTypes` / `noUnusedLocals` / `noUnusedParameters` / `noUncheckedIndexedAccess` / `verbatimModuleSyntax` / `allowImportingTsExtensions`）及主路径可落地性。
- **工作树边界**：评审时工作区仍为 4 个未跟踪文档。本节为本次追加。未修改计划、规格、规格评审记录或实现文件，未创建提交。
- **评审方法**：按 `requesting-code-review` 派发全新只读 `research` 子代理，对照 §14.6 出口条件与仓内 live source 逐行核验修订计划与本轮新增/改动片段；控制器随后对照 live `skills-host.ts:475-575` 与计划 `:798-835, :3785-3855` 独立复核结论及 2 项非阻断 Minor（`N-R7-1`、`N-R7-2`），确认属实。未运行测试或构建。
- **本轮判定（2026-12-28）**：**`GO`（已达到可实施质量基准，允许进入 Task 0→13 执行）。** 阻断 **0** 项 / 同轮应补 **0** 项 / 不阻断 **2** 项（`N-R7-1`～`N-R7-2`）/ 待 Owner 拍板 **0** 项。第六轮全部 3 项 Important（`I-R6-1`～`I-R6-3`）与 4 项 Minor（`N-R6-1`～`N-R6-4`）均已真实闭合（7/7 PASS），未引入新的编译错误、循环依赖、事件双发或契约回归。

### 15.1 §14.6 出口条件与 `N-R6` 闭合表

| 编号 | 判定 | 计划证据 | 源码 / 规格证据 |
| --- | --- | --- | --- |
| `I-R6-1` | **PASS** | Task 9 `host.ts:3686-3697` `emitChanged` 支持 `targetEmit = deps.emit`；`accept` `:3794, :3819`、`dismiss` `:3826`、`suppress` `:3834`、`resetFilters` `:3847` 统一透传路由 `emit` 且单次广播；`clearPending` `:3841` 直接调 `emit`；`runner`/`:3715` 与 `collector`/`:3734` 沿用默认 `deps.emit`。 | 对齐 live `dsh-plugin-huaanwork/tsconfig.json:23`（`"noUnusedParameters": true`）；消除 `TS6133` 与双通道分裂。 |
| `I-R6-2` | **PASS** | Task 3 `:559, :801-824` 导出 `FindSkillBySuggestionResult` / `findSkillBySuggestionId` 且 `skill-discovery/types.ts` 零导入无循环依赖；`:709` 明确 `deleteSuggestion` 遇 `ENOENT` 幂等 no-op；Task 9 `host.ts:3786-3822` `accept` 在 `readSuggestion` 与 `takenNames` 前前置调用 `findSkillBySuggestionId`，完整处理 `committed` / `missing-dir` / `none` 三分支。 | 对齐规格 §8.4(1) 与 live `skills-host.ts:498-516`、`skill-creation-drafts.ts:315-324`。 |
| `I-R6-3` | **PASS** | Task 2 `:265, :466-472` `holders.ts` 均声明 `huaanworkOnTurnActivity?: SkillDiscoveryTurnActivityListener \| undefined`。 | 与 Task 9 `index.ts:3977` 退场置 `undefined` 及 live `tsconfig.json:18` `exactOptionalPropertyTypes: true`、`holders.ts:169-191` Cordis accessor proxy 一致。 |
| `N-R6-1` | **PASS** | `resolveSessionEndpointTier` 提升为 `host.ts:3626-3641` 顶层 `export function` 并写入 Produces `:3526`；`host.ts:3581,3585-3587` 导入完整零未用；`index.ts:3940,3961-3962` 改为导入调用。 | Step 1 #4 `:3541` 可直接单测；对齐 live `session-models.ts:55`、`child-sessions.ts:32`、`network.ts:58`、`settings.ts:31-62`。 |
| `N-R6-2` | **PASS** | Task 7 Interfaces `:2620` 补 `supported: boolean`；Step 4 `:3174, :3184` 补注 `createHostRuntime` 返回/内部交叉类型 `& OsObserverRuntime`、`electron-runtime.ts:3-15` 导入 `utilityProcess` 与 `:348` `implements OsObserverRuntime`；Step 5 `:3220-3228` 补入 `tests/host-runtime-bridge.spec.ts` 与 `tests/electron-runtime.spec.ts`。 | 全部行号与 live `host-runtime-bridge.ts:83,131,214-232,475-485` 及 `electron-runtime.ts:3-15,348,527,967-979,1459` 精确一致。 |
| `N-R6-3` | **PASS** | Task 9 Interfaces `:3525-3526` 补齐 `findSkillBySuggestionId`、`getBundledSkill`、`readHuaanworkSettings` / `readHuaanworkSettingsSync` / `writeHuaanworkSettings`、`requireSkillDiscoveryHost`、`resolveSessionEndpointTier`；`routes.ts` `settings.set` `:3876` 明确写前统一读取 `const prev = await readHuaanworkSettings(ctx.profileDir)` 并调 `onSettingsChanged(prev, written)`。 | 对齐 live `routes.ts:95,736-775` 与 `huaanwork-guardrails/skills.ts:1417`。 |
| `N-R6-4` | **PASS** | `reconcileSessionRemoval` 在 Task 3 `:558, :709` 与 Task 5 `:1873` 统一收口为单参 `reconcileSessionRemoval(sessionId)`，全文零残留 `reconcileSessionRemoval(profileDir`。 | 与 `createSkillSuggestionStore({ profileDir })` 构造期绑定一致。 |

### 15.2 不阻断项（`N-R7` — 实施时顺手收口，不阻断开工）

#### `N-R7-1` `missing-dir` 错误文案精度

Task 9 `host.ts:3801` 提示「请先清理或改名后重试」，但 `findSkillBySuggestionId` 按 `suggestionId` 检索，仅改名仍会命中 `missing-dir`。实施时参照 live `skills-host.ts:479` 收口为「`该建议先前已提交为技能 ${existing.name}，但本地目录已不存在，幂等凭证失效；请先清理异常状态后重试`」。

#### `N-R7-2` 文档摘要 / 局部命名小笔误

Task 9 Interfaces Consumes（`:3525`）漏列已在 `host.ts:3588,3815` 使用的 `createSkillFromSuggestion`；Task 3 `:825` 引用 `updateSkill` 局部保留变量写作 `existing?.discoverySuggestionId`，而 live `skills-host.ts:555` 变量名为 `previous`。两者均不影响编译与实施。

### 15.3 门禁声称核对

| 声称 | 磁盘事实 | 本轮结论 |
| --- | --- | --- |
| 文首 `:14`：第六轮 §14 因 `I-R6-1`–`I-R6-3` 维持 `ITERATE`；本修订版已闭合 `I-R6-1`–`I-R6-3` 与 `N-R6-1`–`N-R6-4`，当前尚未获准开工，须待第七轮独立聚焦复审正式裁定 `GO` 后方可按 Task 0→13 执行 | 实证确认 3/3 `I-R6` 与 4/4 `N-R6` 均已闭合；无虚假 `GO` 门禁 | 门禁自称成立 |
| Task 0 Step 0（`:50-54`）：待第七轮独立聚焦复审落盘裁定 `GO` | 与文首 `:14` 完全一致；本节落盘后 Task 0 Step 0 三项前置门禁正式全部满足 | 门禁自称成立 |

### 15.4 子代理意见的采纳与驳回

全部采纳（7/7 PASS + `N-R7-1`、`N-R7-2` + 建议裁定 `GO`），无驳回项。控制器已对照 live `skills-host.ts:475-575` 与计划对应行号完成复核。

### 15.5 本轮未做的事

- 未修改计划、规格、规格评审记录或任何源码。
- 未创建 git commit。
- 未运行测试或构建。
- 未做真机走查。
- 未重开已裁定项。

### 15.6 最终准入结论

- **最终准入结论：`GO`（已达到可实施质量基准，允许按 Task 0→13 进入实施；实施 Task 3 / Task 9 时顺手吸收 `N-R7-1`、`N-R7-2`）。**
- **剩余开放项**：0 Blocker / 0 Important / 2 Minor（`N-R7-1`～`N-R7-2`，不阻断开工）。
- **仍属 `BLOCKED` 的发布验收门禁（不阻断开工）**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名+公证产物与 TCC 实机授权体验验证（已在 Task 13 与规格 §11.2 诚实标注）。
- **效力边界**：本 `GO` 仅代表实施计划文本达到可实施质量基准，不代表代码实现、无头门禁测试、构建产物或真机走查已通过。

---

## 16. 第八轮独立聚焦复审：不采信 §15 自称，复核当前计划可实施质量（2026-12-28）

- **历史保留**：§1–§15 原文完整保留不改写。本节只追加第八轮结论，不回写首轮至第七轮正文。
- **复审对象**：当前实施计划 [`2026-12-27-auto-skill-discovery-meta-skill.md`](./2026-12-27-auto-skill-discovery-meta-skill.md)（4821 行，Task 0–13）。计划文首与 Task 0 Step 0.3 仍写明待第七轮独立聚焦复审正式裁定 `GO` 后方可执行。评审文档在本节写入前已有 §15 自称 `GO`；本轮不采信该自称。
- **对照基准**：本文 §14.6 出口条件；规格 D1–D8、§2–§11、§8.4(1)；规格评审记录 §13。本轮是聚焦闭合复审，不重开 Owner 裁定、§13.1 / §14.1 已闭合项或规格架构。
- **评审尺度**：只核对接线契约、严格 TS 约束、主路径是否可按计划原文落地、以及列出的测试能否发现主路径失败。不纠缠 FFI、CSS、注释措辞或整页粘贴。
- **代码基线**：外层仓库 `HEAD` `0ba062054cee664af6257b665e6a1f3d6b8dd9ef`（`master`）。上游子模块只读引用，本轮未改动。
- **工作树边界**：评审时工作区仍为 4 个未跟踪文档。本节为本次追加。未修改计划、规格或实现文件，未创建提交。
- **评审方法**：按 `requesting-code-review` 派发只读 `general-purpose` 子代理，对照 §14.6 与当前计划全文核验，并打开 live source 核对锚点。控制器随后独立反证：核对 `emitChanged` 是否透传路由 `emit`；核对 `accept` 是否在 `readSuggestion` / `takenNames` 之前调用 `findSkillBySuggestionId`；核对 `holders.ts` 声明是否含 `| undefined`；核对 `listUserSkills` 是否列出默认未启用技能；核对 `listBundledSkills` 是否返回 `name` + `description`；核对 `tsconfig.json` 的 `exactOptionalPropertyTypes` / `noUnusedParameters`；并校准子代理未把 §15 自称当作证据。未运行测试或构建。
- **本轮判定（2026-12-28）**：**`GO`（已达到可实施质量基准，允许进入 Task 0→13 执行）。** 阻断 **0** 项 / 同轮应补 **0** 项 / 不阻断 **2** 项（沿用 `N-R7-1`～`N-R7-2`）/ 待 Owner 拍板 **0** 项。§14.6 的 3 项 Important 与 4 项 Minor 均已闭合。§15 的 `GO` 经本轮独立复核后仍然成立。

严重度口径沿用本文文首。

### 16.1 §14.6 出口条件闭合表

| 编号 | 判定 | 计划证据 | 源码 / 规格证据 |
| --- | --- | --- | --- |
| `I-R6-1` | **PASS** | Task 9 `:3686-3697` 的 `emitChanged` 接受路由 `emit`；`accept` `:3794,:3819`、`dismiss` `:3823-3826`、`suppress` `:3831-3834`、`resetFilters` `:3845-3847` 均使用该 `emit`。路由片段 `:3909,:3920,:3931,:3934-3935` 传入 `ctx.emit`。 | live `tsconfig.json:23` 为 `noUnusedParameters: true`。`dismiss` / `suppress` 现已引用 `emit`。 |
| `I-R6-2` | **PASS** | Task 3 `:801-823` 导出 `findSkillBySuggestionId`；`:709` 规定 `deleteSuggestion` 遇 `ENOENT` 幂等 no-op。Task 9 `:3786-3822` 在 `readSuggestion` 与 `takenNames` 之前查凭证，并处理 `committed` / `missing-dir` / `none`。Task 9 测试 `:3538` 要求重复提交返回 `alreadyCommitted`。 | 规格 §8.4(1) 要求目录仍在则幂等成功并清残余暂存，目录缺失则保留暂存。live `skill-creation-drafts.ts:315-324` 同样先查凭证。live `listUserSkills`（`skills-host.ts:82-84,118-150`）列出默认未启用技能，重放不会因未启用而漏判 `committed`。 |
| `I-R6-3` | **PASS** | Task 2 `:265`、`:466-472` 声明 `huaanworkOnTurnActivity?: SkillDiscoveryTurnActivityListener \| undefined`，并登记 `HUAANWORK_CONTEXT_PROPS`。Task 9 `:3977` 退场赋 `undefined`。 | live `tsconfig.json:18` 为 `exactOptionalPropertyTypes: true`。live `holders.ts:169-191` 的 Cordis accessor 不能改用 `delete`。 |
| `N-R6-1` | **PASS** | `resolveSessionEndpointTier` 为 `host.ts:3626-3641` 顶层导出，并写入 Produces `:3526`。 | live `AppSettings`（`settings.ts:31-62`）已有 `base_url` / `model` / `api_key` / `models`。 |
| `N-R6-2` | **PASS** | Task 7 Interfaces `:2620` 含 `supported: boolean`；Step 4 `:3174,:3184` 补交叉类型与 `implements OsObserverRuntime`；Step 5 `:3217-3218` 列入 `host-runtime-bridge.spec.ts` 与 `electron-runtime.spec.ts`。 | 两份测试文件均存在。live `electron-runtime.ts:348` 当前 `implements` 列表尚无 `OsObserverRuntime`，计划已要求补入。 |
| `N-R6-3` | **PASS** | Task 9 Consumes / Produces `:3525-3526` 已补所列符号；`settings.set` `:3883` 写前读取 `prev`。 | live `routes.ts:741-748` 目前只在改 agents 主机/端口时读 `current`，计划要求的写前通读是必要改动。 |
| `N-R6-4` | **PASS** | `reconcileSessionRemoval(sessionId)` 在 Task 3 `:558,:709` 与 Task 5 `:1873` 均为单参。全文无 `reconcileSessionRemoval(profileDir`。 | 与 store 构造期绑定 `profileDir` 一致。 |
| 门禁 | **PASS** | 计划 `:14` 与 Task 0 `:50-54` 未自称本轮已 `GO`。 | 计划门禁表述偏保守，不是假门禁。 |

### 16.2 不阻断项

沿用 §15 的 `N-R7-1`、`N-R7-2`。本轮独立复核确认二者仍属文案 / Interfaces 笔误，不改变 `accept` 失败关闭或编译结果：

- `N-R7-1`：`:3801` 的 `missing-dir` 提示写了「改名后重试」，但检索键是 `suggestionId`。实施时按 live `skills-host.ts:479` 收口即可。
- `N-R7-2`：Task 9 Consumes `:3525` 漏列已在 `:3588,:3815` 使用的 `createSkillFromSuggestion`；Task 3 `:825` 把 live `updateSkill` 的 `previous`（`skills-host.ts:558`）写成了 `existing`。

本轮不新增 Important。计划文首 / Task 0 仍写「第七轮」，在 §15 / 本节 `GO` 落盘后应由实施者改成「最新一轮已裁定 `GO`」；这是门禁卫生，不单独阻断开工。

### 16.3 门禁声称核对

| 声称 | 磁盘事实 | 本轮结论 |
| --- | --- | --- |
| 计划文首 / Task 0：待第七轮聚焦复审裁定 `GO` | 计划未自称已开工 | 保守成立 |
| §15：第七轮已裁定 `GO` | 本节写入前 §15 确有 `GO` | 不作为本轮证据；本轮独立复核后确认该 `GO` 成立 |
| 规格评审 §13 `APPROVED WITH MINOR FIXES` | 本轮不重开规格架构 | 不作为计划可实施证据 |

### 16.4 子代理意见的采纳与驳回

| 子代理意见 | 本文处理 |
| --- | --- |
| `I-R6-1`～`I-R6-3` 与 `N-R6-1`～`N-R6-4` 全部 PASS | 采纳。控制器打开计划对应行与 live `tsconfig.json`、`holders.ts`、`skills-host.ts`、`skill-creation-drafts.ts`、`routes.ts` 复核。 |
| 无 Critical / Important | 采纳。 |
| `missing-dir` 文案与 Interfaces 笔误 | 采纳为沿用 `N-R7-1`、`N-R7-2`，不升 Important。 |
| §15 `GO` 成立，可以开工 | 采纳为本节 `GO`。 |

### 16.5 本轮未做的事

- 未修改计划、规格、规格评审记录或任何实现文件。
- 未创建 git commit。
- 未运行 workspace `typecheck` / `test`、策略包测试或根目录 `check`。
- 未做真机走查。
- 未把 §15 自称 `GO` 直接当作本轮证据。
- 未重开已裁定的 Owner 决策。

### 16.6 最终准入结论

- **最终准入结论：`GO`（已达到可实施质量基准，允许按 Task 0→13 进入实施）。**
- **剩余开放项**：0 Blocker / 0 Important / 2 Minor（`N-R7-1`～`N-R7-2`，不阻断开工）。实施 Task 3 / Task 9 时顺手吸收即可。
- **仍属 `BLOCKED` 的发布验收门禁（不阻断开工）**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名+公证产物与 TCC 实机授权体验验证（已在 Task 13 与规格 §11.2 诚实标注）。
- **效力边界**：本 `GO` 只证明实施计划文本达到可实施质量基准，不代表代码实现、无头门禁测试、构建产物或真机走查已通过。开工前建议把计划文首与 Task 0 的「待第七轮」改成「最新一轮评审已裁定 `GO`」。
