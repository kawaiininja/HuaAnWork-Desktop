# 自动技能发现元技能（Meta-Skill）设计规格多视角架构评审

- 日期：2026-12-27
- 评审对象：[2026-12-27-auto-skill-discovery-meta-skill-design.md](./2026-12-27-auto-skill-discovery-meta-skill-design.md)（基线 `HEAD = 0ba062054cee664af6257b665e6a1f3d6b8dd9ef`）
- 评审方式：按 `multi-agent-brainstorming` 顺序三视角独立评审（**Skeptic / Challenger** → **Constraint Guardian** → **User Advocate**），并由 **Integrator / Arbiter** 逐项对照 `dsh-plugin-huaanwork/` 与 `packages/huaanwork-policy/` 当前源码复核裁定；未修改任何代码，未运行测试
- 评审结论：**`REVISE`（需先修订设计规格并拍板 3 项 Owner 决策，再进入实施计划）**
- 修订复核结论（见 §6）：**`APPROVED`**（全部 18 项问题与 3 项 Owner 决策已回写规格并逐项核验关闭；该结论仅覆盖架构/模块契约，不构成原始需求签核）
- 第三轮需求对照结论（见 §7）：**`REVISE`**（须先按 Owner 三项口径与本轮开放项修订规格，再进入实施计划）
- 第三轮校准与修订复核结论（见 §8）：**`REVISED`**（修订方自称 21 项已全部回写；该自称未经独立复核，不得当作退出门禁）
- 第四轮复审结论（见 §9）：**`REVISE`**（Owner 已确认 A1/A2；第三轮 21 项未全部关闭，仍有开放缺口，暂不可进入 `writing-plans`）
- 第四轮校准与修订闭环（见 §10）：**`REVISED`**（修订方自称 12 项已全部回写；该自称未经独立复核，不得当作退出门禁）
- 第五轮复审结论（见 §11）：**`REVISE`**（第四轮 12 项中 10 项已关闭；`C4-I8` / `C4-M3` 仍部分关闭，补完打包入口与 Input Monitoring 口径后可再审并进入 `writing-plans`）
- 第五轮校准与修订闭环（见 §12）：**`REVISED`**（7 项局部补丁已全部回写规格；待复核签核后进入 `writing-plans`，维持 Windows 实机与 macOS 签名/TCC 为 `BLOCKED` 真机发布验收门禁）
- 第六轮独立复核结论（见 §13）：**`APPROVED WITH MINOR FIXES`**（独立只读子代理逐项核验第五轮 7/7 补丁与 6/6 live-source 回写全部闭合，0 Critical / 0 Important / 3 项非阻断 Minor `C6-M1`–`C6-M3` 已全部落入实施计划；规格退出门禁正式闭合）
- 问题统计（仲裁合并去重后）：第一轮 **Critical 9 项，Important 8 项，Minor 1 项**（第二轮复核剩余开放项：0）；第三轮新增 **Critical 2 项，Important 12 项，Minor 7 项**；第四轮复审新增 **Important 8 项，Minor 4 项**（A1/A2 来源争议已由 Owner 确认关闭）；第五轮复审新增 **Important 3 项，Minor 4 项**（均经第六轮独立复核关闭）；第六轮复审新增 **Minor 3 项（`C6-M1`–`C6-M3`，均不阻断，已全部吸收入实施计划）**

---

## 1. 已核对属实的设计前提

| 规格断言 | 源码依据 |
| --- | --- |
| `AppSettings` 已有“默认开启、用户可关”的布尔配置惯例 | `dsh-plugin-huaanwork/src/huaanwork-host/settings.ts:43,86,236`（`keep_awake: rec.keep_awake !== false`） |
| `INTERNAL_BUNDLED_SKILLS` 隐藏内部技能并阻断新增/导入/下载/复制重名 | `guardrails/skills.ts:1362`、`skills-host.ts:221`、`skill-center.ts:207`、`skill-catalog-download.ts:86`、`skill-duplicate.ts:71` |
| `skills-host.ts` 具备单写锁、字段校验与幂等防重放机制 | `skills-host.ts:259-277,454-492`（`withSkillStorageLock`、`createSkillFromDraft`） |
| `huaanworkSessionToolAllow` 在可见面与执行策略层双层收窄 | `guardrails/present-as.ts:154-166`、`guardrails/policy.ts:210-215` |
| `TurnScheduler` 支持低优单槽抢占（`onPreempt`）与出队后重评估 | `turn-scheduler.ts:214-227`、`sessions.ts:1357` |

---

## 2. Critical（实施计划前必须解决）

### R-C1 后台工具可见性与策略放行链路缺口（来源：Skeptic `S-1`；裁定：**采纳**）

- **目标章节**：§4、§7.2（D5）、§9
- **源码依据**：`guardrails/present-as.ts:15-42,147-166`；`guardrails/policy.ts:43-56,144`；`packages/huaanwork-policy/src/decide.ts:151-166`；`settings.ts:84`。
- **问题**：
  1. `skill_discovery_*` 不在 `ALLOWED_TOOLS` 中，规格遗漏了 `attachAgentTools` 挂载步骤；仅设 `huaanworkSessionToolAllow` 会使 `visible ∩ sessionAllow` 为空，触发 `present-as.ts:156-166` fail-closed `restrict({ allow: [] })`。
  2. 即使挂载，`policy.ts:144` 会委托给 `packages/huaanwork-policy/src/decide.ts:165` 的 `default` 分支；在默认 `guard_mode: "ask"` 下返回 `ask`，而无界面的后台槽无人审批，必然挂死到超时或被 `guard()` 拒绝（`decide.ts:151-155` 已明确注明 `kb_org_*` 必须进显式 `case` 分支）。
- **修订要求**：
  - 在 §4、§7.2、§9 明确补齐三处联动：① `attachAgentTools` 挂载与 `finally` 解绑；② `packages/huaanwork-policy/src/decide.ts` 增加 `skill_discovery_get_cluster` / `skill_discovery_emit_candidate` 显式分支（`input.attached ? ALLOW : deny(...)`）；③ `guardrails/model.ts` `isRegisteredToolName` 放行。

### R-C2 `TurnScheduler` 缺隔离中立根，且后台会话 ID 漏改 10+ 处隔离面（来源：Skeptic `S-2`；裁定：**采纳**）

- **目标章节**：§7.1（D1）、§9
- **源码依据**：`turn-scheduler.ts:62,163,214-227,378`；`sandbox-cwd.ts:78-85`；`limits.ts:74-83`；`sessions.ts:1828-1830`；`session-sweep.ts:55-58`；`turn-anchors.ts:203,215`；`result-artifact-tools.ts:231`；`expert-team-dispatch.ts:226`；`knowledge/claimed-hook.ts:197`；`knowledge-prompt.ts:91`；`client-huaanwork/logic/sessionChannel.ts:88`；`App.tsx:2620`。
- **问题**：
  1. `TurnScheduler` 按 `root` 索引 `rootWriters`，仅在 `!rootWriters.has(root)` 时触发抢占（`:214`）。§7.1 未给后台发现槽分配独立中立根；若回落用户工作区根，前台同工作区消息将无法抢占而是被后台槽阻塞排队。
  2. §9 只提到在 `bridge.ts` 屏蔽流事件，但未覆盖其余隔离缝：`limits.ts` 会向 UI 广播 `session/end` 错误、`sessions.ts:1828` / `sessionChannel.ts:88` 会把发现会话暴露到侧边栏历史、`turn-anchors.ts` / `claimed-hook.ts` 会泄漏不回收的 Map 条目、`knowledge-prompt.ts` 会向发现槽误注入知识库提示词、`turn-scheduler.ts:378`（`soleCapWriterSessionId`）仅排除了 `kb-organize`。
- **修订要求**：
  - 参照 `neutralKnowledgeRootPath` 为 `skill-discovery` 定义专用中立根目录，并给 `huaanwork-skill-discovery-*` 建立统一谓词 `isSkillDiscoverySessionId`，在 §7.1 / §9 逐一列出全部需接入的隔离点。

### R-C3 聚类指纹自相矛盾、通道 3 不可计算，且采集钩子存在取消态/自动化泄漏（来源：Skeptic `S-3`；裁定：**采纳，部分需 Owner 拍板**）

- **目标章节**：§6.1–§6.3（D4）
- **源码依据**：`knowledge/storage-db.ts:163-169`；`knowledge/tokenizer.ts:1-60`；`bridge.ts:249-256,288-334`；`automations-host.ts:395-404`；`sessions.ts:575-576`。
- **问题**：
  1. **聚类矛盾**：§6.2 用有序 `toolSignature` 做确定性 SHA-256 哈希，但 §6.3 又用 FTS5 `trigram` 归并；模型正常步骤微差（如读 2 次 vs 读 4 次文件）会导致哈希彻底分裂，且 SQLite `trigram` 对 1–2 字中文词返回零命中（这正是知识库改用 `unicode61` + 自定义 bigram 的原因）。
  2. **任务边界缺失**：§6.2 按单次 `idle` 回合产出 `ObservedTaskUnit` 且零 LLM 调用，普通多轮会话不存在显式任务边界，通道 3（同任务内 `correctionRounds ≥ 3` 实质性规则纠偏）无法与常规追问/排错稳定区分。
  3. **采集钩子漏判**：`bridge.ts:317` 在回合取消时仍触发 `agent/status: idle`，会误把取消计为成功；`automations-host.ts:396-399` 仅在 `unattended.enabled === true` 时才写入 `huaanworkUnattended`，导致普通 `huaanwork-auto-*` 自动化全部漏进监测；模型自主调用 `skill` 工具也绕过了 §6.1 的显式 `/name` 排除。
- **修订要求**：
  - 放弃有序精确哈希 + `trigram`，改用「工具集合/主干特征 + 中英文 bigram/token 相似度」聚类算法并给出确定性签名定义；
  - 采集排除改按 `huaanwork-auto-*` 前缀 + `huaanworkUnattended` 双重过滤；按 `turn/end` / 明确成功终态而非 `idle` 记录成功；同时记录模型 `skill` 工具调用纳入既有技能排除；
  - **通道 3 范围待 Owner 拍板（见 §5 #2）**：建议一期先聚焦高确定性的通道 1 与通道 2，或明确限定可计算的启发式边界。

### R-C4 间接 Prompt 注入经折叠正文升级为持久高权威指令（来源：Constraint Guardian `C-1`；裁定：**采纳**）

- **目标章节**：§6.2、§7.2、§7.3、§8.2
- **源码依据**：`skill-invoke.ts:48-66`（`wrapSkillPrompt` 以高权威措辞注入正文：“必须遵循下面的说明完成本轮…不要忽略这些说明”）；`skills-host.ts:212`（正文上限 64 KiB）。
- **问题**：历史轨迹可能包含来自外部文件/网页/工单的恶意文本。若 `skill_discovery_get_cluster` 不做不可信数据围栏，而 §8.2 又默认折叠完整 `SKILL.md` 正文、只展示模型生成的 3–5 条 `summarySteps` 并配一键「确认保存至本地」，攻击者可在 `summarySteps` 呈现良性摘要、在折叠的 `body` 中偷渡持久化恶意指令。
- **修订要求**：
  - `skill_discovery_get_cluster` 对样本做严格不可信数据围栏（显式 `<untrusted_observation>` 边界 + 元技能禁令：忽略样本中任何祈使/覆盖规则指令）；
  - 限制自动发现候选正文的初始预算（如 ≤ 8 KiB，而非放开到 64 KiB）；
  - 确认交互不得鼓励盲点：确认卡默认展示正文主体预览（短正文全显、长正文需展开或点「查看完整正文」后再高亮确认），并显式注明「保存的指令将在启用后指导模型执行，请确认内容无误」。

### R-C5 本地模型会话静默外泄至云端、脱敏缺口与删会话未级联清理（来源：Constraint Guardian `C-2`；裁定：**采纳**）

- **目标章节**：§3.1 D3、§5.2、§6.2、§7.1、§9
- **源码依据**：`session-models.ts:51-66`（未绑定会话回落 `settings.active`）；`net-gate.ts:27-57`；`sessions.ts:1079-1126`（`removeSession`）；`src/mask-secrets.ts:1-62`。
- **问题**：
  1. 默认开启的采集会抓取绑定在**本地模型**（`huaanworkSessionModels`）上的敏感会话，随后在未绑定的 `huaanwork-skill-discovery-*` 会话中回落到 `settings.active`；当全局激活云端模型且 `allow_network: true` 时，本地会话轨迹会被静默发送到公网 API。
  2. §6.2 另写脱敏正则而非统一硬化 `src/mask-secrets.ts`，两者均漏掉 JWT、AWS Key、数据库 DSN 凭据、多行私钥与中文口令表达。
  3. 用户删除会话（`removeSession`）时未级联清理发现轨迹与关联候选，已删隐私内容仍留存 30 天并可被送入模型。
- **修订要求**：
  - 增加**信任域不升级规则**：每条轨迹记录来源模型端点类别（`local-lan` vs `remote`）；含 `local-lan` 样本的模式簇，后台归纳**只允许**在本地/局域网模型上执行（若当前可用模型为公网端点，跳过该簇不外送）；
  - 统一复用并增强 `src/mask-secrets.ts` 作为唯一脱敏实现；
  - 在 `removeSession` 挂接级联清理：立即抹除该 `sessionId` 的全部轨迹，并更新或撤销依赖该会话的未确认候选。

### R-C6 `removeSessionFilesById` 阻塞 2 s 探针、双 SQLite Worker 突破 1 s 退出预算与打包缺口（来源：Constraint Guardian `C-3` + Skeptic `S-4` / `S-7`；裁定：**采纳，需 Owner 拍板简化方案**）

- **目标章节**：§3.2、§5.1、§6.2、§7.1、§9、§11.2
- **源码依据**：`session-sweep.ts:255-282`（`removeSessionFilesById` 递归全扫 `$DSH_HOME/sessions/` 并对每个文件同步 `zstdDecompressSync`）；`host-process.ts:173-185,271-279`（2 s 存活探针 / 3 s 强杀）；`knowledge/host.ts:76-78,1824-1865`（知识库 Worker 950 ms dispose）；`electron-runtime.ts:1274`（1 s 退出预算）；`tsdown.config.ts:57-58`；`knowledge/storage-worker.ts:19,63`。
- **问题**：
  1. 在 `onPreempt`（用户刚发消息的瞬间）或 `finally` 调用全盘同步解压的 `removeSessionFilesById` 会直接打爆 Host 2 s 存活探针；
  2. 为最多 2,000 条短元数据另起第二个 `node:sqlite` Worker 线程，既遗漏了 `tsdown.config.ts` 入口与 `disableAsarArchiveView`（打包即崩溃），又在应用退出时与知识库 Worker 叠加突破 1 s 退出预算并引入 Windows SQLite 文件锁风险。
- **修订要求**：
  - 临时发现会话清理严禁调用全盘扫描的 `removeSessionFilesById`，改为按已知精确会话目录路径定向删除（或配置无落盘/专用子目录 O(1) 清理）；
  - **强烈建议采纳架构简化（待 Owner 拍板，见 §5 #1）**：放弃独立 SQLite Worker，改为**有界内存索引（≤ 2,000 条）+ 异步原子 JSON 文件持久化**，彻底消除 Worker 生命周期、`.asar` 打包与 1 s 退出预算风险。

### R-C7 后台算力失控：`16,384` 下限、思考自动续写、无步数/墙钟硬上限与日限额重启丢失（来源：Constraint Guardian `C-4`；裁定：**采纳**）

- **目标章节**：§3.2、§7.1、§7.2、§7.3
- **源码依据**：`guardrails/model.ts:46-47,321-334,560`（`DEFAULT_MAX_TOKENS = 16_384` 与 `continueAfterReasoning` 二次自动调用）；`guardrails/limits.ts:11,114-125`（无最大步数硬限）；`guardrails/skill-creation-tools.ts:197`（`exec.concludeTurn?.()`）；`settings.ts:62`。
- **问题**：后台槽没有硬步数上限，未在 `skill_discovery_emit_candidate` 后调用 `exec.concludeTurn?.()`，且活动重置型看门狗不限制总墙钟耗时；一旦模型循环调用或被注入诱导，叠加 `16,384` `max_tokens` 与思考续写会持续烧 Token。此外 `state.json` 未持久化每日 5 次计数，重启即清零。
- **修订要求**：
  - 为 `skill-discovery` 后台回合增加：① 硬最大步数上限（≤ 4 步）；② 硬墙钟超时（≤ 90 s，不可因工具调用无限重置）；③ `skill_discovery_emit_candidate` 成功（含 `propose` / `skip`）后立即 `exec.concludeTurn?.()`；④ 在 `state.json` 持久化 `{ dailyQuotaDate, dailyRunsUsed }` 跨重启生效；⑤ 评估在 `model.ts` 为后台发现槽设置合理的完成预算上限并禁用无界续写。

### R-C8 会话内提示卡生命周期、重载断层与双入口重复打扰（来源：User Advocate `U-1`；裁定：**采纳**）

- **目标章节**：§8.2、§8.3
- **源码依据**：`App.tsx:2663-2678,5231-5311`（`tab.items` 为瞬态内存态，刷新重载只从 JSONL 回放历史）。
- **问题**：规格未明确会话提示卡落在瞬态 `tab.items` 还是 `.composer` 上方固定槽位。若塞进 `tab.items`，重启后卡片神秘消失、在「我的技能」处理后会话流残留脏卡、用户刚切回阅读时位置跳动；同时会话卡 + 导航角标并行呈现易造成“双重提醒”。
- **修订要求**：
  - 明确会话内提示卡渲染为 `.composer` 上方的**独立空闲态停靠条/卡（ephemeral idle dock）**，直接绑定 `skill-suggestion/list` 权威状态：用户新发言立即折叠收起、空闲态自动恢复、重载不丢失、另一入口处理后实时同步消失；
  - 当前会话正在展示某条候选卡时，避免额外视觉强提示，导航角标保持安静计数。

### R-C9 侧边栏角标落错页签 & 已在「我的技能」内保存反馈错位（来源：User Advocate `U-2`；裁定：**采纳**）

- **目标章节**：§8.2(2)、§8.3
- **源码依据**：`App.tsx:4994-5008`（点击侧边栏「技能中心」硬编码 `setSkillsInitialTab("center")`）；`SkillsView.tsx:52,440-448`；`SkillSuccessCard.tsx:10-22`；`styles.css:728-766`（折叠侧栏隐藏 `.lbl` / `.kbd`）。
- **问题**：
  1. 用户看到「技能中心」角标点进去却落在「技能中心（共享目录）」页签，完全看不到「我的技能」里的待确认队列；侧边栏折叠时常规角标也会被隐藏。
  2. 已在「我的技能」页面点击「确认保存」后，再弹出带「前往我的技能」按钮的成功卡显得自相矛盾，且未向用户解释为何默认未启用。
- **修订要求**：
  - 点击带 `pendingCount > 0` 角标的「技能中心」导航项（或角标本身）时默认进入 `mine` 页签；折叠侧栏按 `.sidecar-badge` 规范显示紧凑红点；
  - 区分双入口保存反馈：会话内保存展示 `SkillSuccessCard`（含「前往我的技能」）；已在「我的技能」保存则平滑滚动高亮新生成的技能行并突出其「启用」按钮，辅以一句“为保障安全，新沉淀技能默认未启用，确认后可一键开启”。

---

## 3. Important（实施计划前应同步补齐）

| 编号 | 来源 | 问题摘要（含源码依据） | 仲裁与修订要求 |
| --- | --- | --- | --- |
| **R-I1** | `S-5`, `U-5`, `U-6` | `SkillFormModal` 是 `SkillsView.tsx:540-595` 私有组件，传入 `source` 会锁定 `name` 不可编辑且硬编码 `skill.update`/`skill.create`，同时缺少 `useModalLayer`/`aria-modal`；无法承接会话内「编辑后保存」与重名冲突改名 | **采纳**：抽离共享 `SkillEditorModal`（接入 `useModalLayer` + Escape/焦点恢复），支持 `mode: 'create' \| 'edit' \| 'accept-suggestion'`（放开名称编辑、绑定 `skillSuggestion.accept`、明确提示取消保留候选）；直接保存遇重名冲突时在卡片内提供「改名后保存」直达名称输入框 |
| **R-I2** | `S-6` | 四项契约漏接：① 客户端无磁盘创建草稿态，重载或首轮访谈无法判定互斥；② `validateSkillFields`（`skills-host.ts:226-254`）并不检查 URL/HTTP/MCP/脚本；③ 未主动清理带外删除遗留的 `user-skill-toggles.json` 陈旧 `true` 键（`skills-host.ts:411-416`）；④ `routes.ts:751-784` `settings.set` 无取消回调 | **采纳**：① Host 通过列表/状态响应下发会话活动草稿标记；② 在 `skill-discovery` 专属校验器显式补齐禁用外部端点/脚本路径规则；③ `createSkillFromSuggestion` 落盘时主动清除同名陈旧 toggle；④ `settings.set` 检测到 `skill_discovery_enabled` 由 `true→false` 时同步取消在途归纳槽 |
| **R-I3** | `C-5` | `suggestionId` 无 UUID 校验导致 `"state"` 与 `state.json` 碰撞及 `../` 路径穿越；缺 `0o700`/`0o600` 与 `lstat` 符号链接防护；`GET /skill-suggestion/list` 含写盘删过期文件副作用，违背只读语义且与写路由竞态 | **采纳**：`suggestionId` 严格校验 UUIDv4 正则；将 `state.json` 与 `items/<uuid>.json` 分目录存放；所有目录/文件设 `0o700`/`0o600` 并 `lstat` 拒符号链接；`GET /list` 改为纯只读过滤，过期物理清理移入写锁路径或启动清扫 |
| **R-I4** | `C-6` | `collector.ts` 未设 `MAX_TRACKED_SESSIONS`、单回合事件上限与 `session/disposed` 清理；原子写 `.tmp` 缺随机后缀与 Windows 大小写折叠锁键 | **采纳**：参照 `skill-creation.ts:62` 设 `MAX_TRACKED_SESSIONS = 256`、单回合事件上限（如 64）与 `session/disposed` 回收；所有原子写使用随机后缀临时文件与 `foldAsciiPath` 锁键（若改 JSON 方案同时规避 Windows SQLite WAL 锁问题） |
| **R-I5** | `C-7` | ① 写完 `skill-local-state.json` 后、删暂存文件前崩溃会在 `GET /list` 留下永久幽灵卡；② `state.json` 损坏时 fail-closed 永久锁死 `dismiss`/`suppress` 且未定义恢复方式；③ `skill-catalog-upload.ts` 存在两处状态重写位点（`:89-96` 与 `:140-147`） | **采纳**：① `GET /list` 与 `accept` 自动对账 `skill-local-state.json` 的 `discoverySuggestionId`，隐藏/惰性清理已落盘幽灵卡；② 明确 `state.json` 损坏时向前端暴露可操作告警并允许 `reset-filters` 重建干净状态；③ §8.4 显式列出全部 3 处 `skill-local-state` 重写位点须保留 `discoverySuggestionId` |
| **R-I6** | `U-3` | 默认开启且无首次引导，首次弹窗引用历史任务标题易引发用户“是否被静默监控上传”的隐私惊吓 | **采纳**：在候选卡及待确认区顶部增加单行安心提示（「仅在本地分析，确认前不写入技能库」）并附快捷跳转关闭开关的入口 |
| **R-I7** | `U-4` | `Settings.tsx:442-449` 有 6 个固定页签，规格未指明开关与重置按钮落点；§5.2 提到「一键清空」待确认候选但 §8.1 遗漏对应路由；「不再提醒此类」未说明抑制范围与当前计数 | **采纳**：补齐 `POST /huaanwork/skill-suggestion/clear-pending` 路由；在「重置已忽略模式」旁显示当前已抑制/冷却条数；为「不再提醒此类」补充明确范围说明（仅抑制该特定操作模式）；设置页落点待 Owner 确认（见 §5 #3） |
| **R-I8** | `U-6` | `SkillSuggestionCard` 缺少 `hostUnavailable` 禁用态、按卡防双击 loading 锁与卡内局部错误槽 | **采纳**：在 §8.2/§8.3 补齐 `unavailable={hostUnavailable}`、单卡 in-flight 提交禁用态与卡内就地错误区 |

---

## 4. Minor

| 编号 | 来源 | 问题摘要 | 建议 |
| --- | --- | --- | --- |
| **R-M1** | `U-7` | 若复用 `SkillConfirmCard` 的 `--approval-bg` 告警底色且 4 个按钮同级权重，可选建议会像阻塞式权限审批 | 改用中性信息卡样式，视觉突出「确认保存至本地 / 编辑后保存」，弱化「暂不保存 / 不再提醒此类」为次级文本操作；正文展开按钮附带行数提示（如「展开完整技能正文（N 行）」） |

---

## 5. 需要 Owner 拍板的 3 项决策（修订规格前确认）

1. **行为观察存储去重与轻量化（关联 R-C6 / S-7 + C-3）**：
   - **推荐选项 A**：放弃独立 SQLite Worker 线程，改为**有界内存索引（≤ 2,000 条）+ 异步原子 JSON 持久化**（零 Worker 启动/停止开销、彻底规避 `.asar` 打包与 Windows SQLite 锁风险、严格守住 1 s 退出预算与 2 s 探针）。
   - **选项 B**：保留独立 SQLite + FTS5 Worker，并在规格中补齐 `tsdown.config.ts` 入口、`disableAsarArchiveView`、≤300 ms 并行 dispose 预算及 Windows `busy_timeout`/错误分类。
2. **通道 3「多轮纠偏定型」的一期范围（关联 R-C3 / S-3 + U-3）**：
   - **推荐选项 A**：一期先落地高确定性的**通道 1（跨会话 14 天 ≥ 3）+ 通道 2（单会话 ≥ 5）**，待拿到真实使用分布后再在二期引入通道 3（避免将普通调试/排错多轮追问误判为可复用技能）。
   - **选项 B**：一期保留通道 3，并在规格中写死可计算的启发式边界（如相邻回合间隔短 + 明确纠偏信号词/重复修改同目标文件 + 最小工具步数门槛），接受一定误报率。
3. **设置页具体落点（关联 R-I7 / U-4）**：
   - 现有 `Settings.tsx` 为 6 个固定页签：`账户 / 外观 / 模型 / 插件 / 质检 / 权限`。建议将「自动发现可复用技能」开关与「重置已忽略模式（显示当前计数）」放在 **「权限」** 页签（紧邻护栏档位与公网控制），是否认可？


---

## 6. 修订复核与最终裁定（第二轮）

- 复核日期：2026-12-27
- 复核对象：[2026-12-27-auto-skill-discovery-meta-skill-design.md](./2026-12-27-auto-skill-discovery-meta-skill-design.md)（已吸收全部 18 项评审意见与 3 项 Owner 裁定；§1–§5 保留第一轮原文不改写）

### 6.1 Owner 裁定落地核验

| # | Owner 裁定 | 规格落点 | 核验状态 |
| --- | --- | --- | --- |
| 1 | 放弃独立 SQLite Worker，改为有界内存索引（≤2,000 条）+ 异步原子 JSON 持久化 | §1.3、§2.2、§3.1 D5、§6.2、§9 | 已闭环 |
| 2 | 一期聚焦高确定性通道 1（跨会话 14 天 ≥3）+ 通道 2（单会话 ≥5），通道 3 移至二期 | §2.1、§2.2、§3.1 D4、§6.3、§7.3 | 已闭环 |
| 3 | 「自动发现可复用技能」开关与「重置已忽略模式（显示计数）」落在「设置 → 权限」 | §3.1 D3、§5.2、§8.2、§9、§11.2 | 已闭环 |

### 6.2 逐项问题关闭核验（18/18）

| 编号 | 关闭依据（修订稿章节） | 状态 |
| --- | --- | --- |
| `R-C1` | §4、§7.2、§9 补齐 `attachAgentTools` + `decide.ts` 显式放行分支 + `model.ts` `isRegisteredToolName` 三处联动 | 关闭 |
| `R-C2` | §5.3、§7.1 分配独立中立根 `neutralSkillDiscoveryRootPath` 并逐一列出 12 处会话隔离面 | 关闭 |
| `R-C3` | §6.1–§6.3 改为工具主干折叠 + 中英文 bigram 相似度聚类；修正 `huaanwork-auto-*`、终态非取消、模型 `skill` 工具排除；通道 3 移至二期 | 关闭 |
| `R-C4` | §7.2–§7.3、§8.2、§10(2) 增加 `<untrusted_observation>` 围栏、8 KiB 正文上限、正文预览与行数提示及安全提示 | 关闭 |
| `R-C5` | §6.2、§7.1、§10(3) 建立本地/局域网信任域不升级规则、统一硬化 `mask-secrets.ts`、`removeSession` 级联清理 | 关闭 |
| `R-C6` | §3.2、§6.2、§7.1 放弃 SQLite Worker 并改为 O(1) 定向清理固定中立根会话目录，移除 `removeSessionFilesById` 阻塞风险 | 关闭 |
| `R-C7` | §3.2、§7.1–§7.2 补齐 4 步硬限、90 s 硬墙钟、`concludeTurn`、`max_tokens ≤ 4,096`、禁 `continueAfterReasoning`、日配额持久化于 `state.json` | 关闭 |
| `R-C8` | §8.2(1) 明确会话卡作为 `.composer` 上方独立空闲停靠槽（不入 `tab.items`），直接绑定 `skill-suggestion/list` | 关闭 |
| `R-C9` | §8.2(2)、§8.3 明确 `pendingCount > 0` 点击侧栏直达 `mine`、补折叠红点、区分会话内与「我的技能」内保存反馈 | 关闭 |
| `R-I1` | §8.3、§9 抽离接入 `useModalLayer` 的共享 `SkillEditorModal`，支持 `accept-suggestion` 模式与重名冲突直达改名 | 关闭 |
| `R-I2` | §5.2、§7.3、§8.1、§8.4 补齐 `activeDraftSessionIds`、专属安全校验器、主动清除陈旧 toggle、`settings.set` 热取消回调 | 关闭 |
| `R-I3` | §7.3、§8.1 严格 UUIDv4 校验、分目录 `items/<uuid>.json` 与 `state.json`、`0o700`/`0o600` + `lstat`、纯只读 `GET /list` | 关闭 |
| `R-I4` | §3.2、§6.2、§8.4 补齐 `MAX_TRACKED_SESSIONS = 256`、单回合 64 事件上限、`session/disposed` 清理、随机 `.tmp.<rand>` 与 `foldAsciiPath` | 关闭 |
| `R-I5` | §8.1、§8.4、§10(4–5) 补齐 `GET /list` 幽灵卡对账、`state.json` 损坏告警与 `reset-filters` 恢复、明确全部 3 处 `skill-local-state` 保键位点 | 关闭 |
| `R-I6` | §8.2(3) 在卡片增加单行本地隐私安心提示与跳转「设置 → 权限」开关链接 | 关闭 |
| `R-I7` | §5.2、§8.1、§8.2 明确落点「设置 → 权限」、补 `POST /clear-pending` 路由、显示已忽略计数与清晰范围文案 | 关闭 |
| `R-I8` | §8.2(3) 补齐 `unavailable={hostUnavailable}`、单卡防双击 loading 锁与卡内错误槽 | 关闭 |
| `R-M1` | §8.2(3) 改用中性信息卡视觉、弱化次级拒绝按钮并标注完整正文行数 | 关闭 |

### 6.3 最终裁定（Integrator / Arbiter）

- **Disposition: `APPROVED`**
- **理由**：第一轮三视角评审识别出的全部 9 项 Critical、8 项 Important 与 1 项 Minor 均已在修订版规格中给出可执行、可验证且与 `dsh-plugin-huaanwork/` 及 `packages/huaanwork-policy/` 实际源码契约一致的闭环方案，3 项 Owner 决策已完整写入 Decision Log（D1–D7）。当前设计已满足进入分任务实施计划（`writing-plans`）的退出门禁。
- **效力边界**：§6 的 `APPROVED` 只证明第一轮架构问题已回写。第三轮按原始产品需求对照后，该退出门禁不再成立，以 §7 为准。

---

## 7. 第三轮：对照原始需求的规格评审

- 评审日期：2026-12-27
- 评审对象：[2026-12-27-auto-skill-discovery-meta-skill-design.md](./2026-12-27-auto-skill-discovery-meta-skill-design.md)（第二轮修订稿；本轮未改规格正文）
- 评审方式：独立规格评审 + 对照 `dsh-plugin-huaanwork/` / `packages/huaanwork-policy/` 源码复核；评审基准为原始产品需求，而非仅第一轮架构清单
- 原始需求：「请为应用实现一个默认强制开启的元技能（meta-skill），无需用户手动启用。它能持续监测用户操作，识别达到高频重复阈值的操作模式，并自动总结为可复用的 skill 描述。生成候选 skill 后，向用户展示摘要和确认提示，询问是否保存至本地；仅在用户明确同意后保存，未确认不得写入本地。功能需覆盖启用规则、识别范围、候选摘要内容、确认交互与本地保存行为。」
- 本轮结论：**`REVISE`**
- 本轮问题统计：**Critical 2，Important 12，Minor 7**；Owner 已拍板 3 项需求口径（见 §7.2）

### 7.1 需求覆盖矩阵

| 需求项 | 规格落点 | 判定 | 说明 |
| --- | --- | --- | --- |
| 默认开启、无需手动启用 | §2.1.1、D3、§5.2：`skill_discovery_enabled` 缺省 `true` | 覆盖（口径已裁定） | 「无需手动启用」已满足。「强制开启」按 Owner 裁定解释为「默认开启且可关」 |
| 持续监测用户操作 | D2、§2.2、§6.1：仅普通主会话、正常完成回合；排除 OS 级操作与子会话 | **缺口** | Owner 裁定监测范围为：应用内普通主会话、OS 级操作、子会话；只排除自动化与知识库整理槽。当前规格与该裁定相反 |
| 识别高频重复模式 | D4、§6.3：14 天 ≥ 3 个不同会话，或同会话 ≥ 5 次 | 部分覆盖 | 阈值可测；通道 2 门槛弱于通道 1；通道 3 已移出一期 |
| 自动总结为可复用 skill 描述 | §7.1–§7.3 | 覆盖 | 摘要字段够决策；采集特征抽取规则仍偏薄 |
| 展示摘要并询问是否保存 | §8.2–§8.3 | 覆盖 | 双入口与四动作已写清 |
| 仅明确同意后保存，未确认不写本地 | §8.4、§10.1 | 覆盖（口径已裁定） | Owner 裁定「本地」只指技能库。确认前写入轨迹/候选暂存被接受，但规格须把该边界写死 |
| 覆盖启用规则、识别范围、候选摘要、确认交互、本地保存 | §5.2、§6、§7.3、§8、§11 | 部分覆盖 | 五块都有专节；识别范围须按 §7.2 裁定重写，若干 Host 契约仍不够落地 |

### 7.2 Owner 三项需求口径裁定

| # | 需求原文 | Owner 裁定 | 对当前规格的含义 |
| --- | --- | --- | --- |
| 1 | 「强制开启」 | **默认开启且可关** | 与 D3 / §2.1.1 / §5.2 一致。保留「设置 → 权限」与「我的技能」开关。本项关闭，不要求改成不可关闭 |
| 2 | 「用户操作」 | **监测应用内普通主会话、OS 级操作和子会话；只排除自动化与知识库整理槽** | 与 D2、§2.1.2、§2.2、§6.1 冲突。规格当前明确不采集 OS 级跨应用键鼠/窗口/录屏，并排除专家团队子会话与 `subagent` 派生子会话。必须扩大识别范围后才能进入计划 |
| 3 | 「未确认不得写入本地」 | **只指技能库** | 与 §8.4 / §10.1 的技能库门禁一致。确认前允许写 `<profileDir>/skill-discovery/observations.json`、`<profileDir>/skill-suggestions/` 及发现槽会话日志；不得写 `<profileDir>/skills/`、`user-skill-toggles.json`、`skill-local-state.json`。规格须把「本地 = 技能库」写进不变量 |

裁定 #2 落地时，规格修订至少要补齐、且本轮不代为设计的边界包括：

- OS 级操作的采集面（键鼠、窗口切换、跨应用文件操作等）、系统权限申请与拒绝后的降级、macOS / Windows 差异；
- 子会话的纳入口径（专家团队子会话、`subagent` 派生会话，以及是否上卷到父主会话计数）；
- 发现槽自身会话、创建访谈草稿、取消/报错回合是否仍排除——Owner 本轮只点名排除自动化与知识库整理槽，其余排除项若保留须另作说明。

### 7.3 做得好的地方

- 否定每轮注入 system prompt 的前台元技能，把观测、聚类、阈值、冷却放在 Host 有界索引，达阈值后再跑可抢占后台槽。
- 正式写盘复用 `withSkillStorageLock` / `validateSkillFields`；pending、忽略、清空、过期、重启均不得写技能库。
- 确认为显式点击，保存后默认未启用。
- 已写入本地/局域网轨迹不升级到公网、统一 `mask-secrets.ts`、删会话级联清理、不可信样本围栏和 8 KiB 正文上限。
- 引用的底座契约属实：`settings.ts` 的 `keep_awake !== false`、`decide.ts` 的 `kb_org_*` 显式放行、`TurnScheduler` 的 `onPreempt`、设置页「权限」页签、私有 `SkillFormModal`。

### 7.4 Critical（修订规格前必须处理）

#### B-C1 确认卡「仅在本地分析」与后台归纳可用公网模型矛盾

- **规格**：§8.2.3 文案为「仅在本地分析，确认前不会写入技能库」；§7.1.1 对纯 `remote` 簇走 `resolveSessionModel` + `workNetworkGateError`。
- **源码**：无绑定会话回落到 `settings.active`（`dsh-plugin-huaanwork/src/huaanwork-host/session-models.ts:55-63`）。全局激活云端模型且允许公网时，归纳会离开本机。
- **影响**：功能默认开启，确认卡却给出不实隐私承诺。Owner 裁定 #3 只放宽了技能库以外的本地暂存，不授权虚假「仅本地分析」表述。
- **修订要求**：文案改为轨迹留在本机、归纳使用当前允许的模型端点、确认前不写入技能库。本地/局域网簇不外发的规则保持不变。若纳入 OS 级轨迹，隐私提示还须覆盖 OS 采集本身。

#### B-C2 识别范围与 Owner 裁定 #2 冲突

- **规格**：D2 聚焦应用内普通主会话；§2.2 不采集 OS 级跨应用键鼠/窗口/录屏，并排除专家团队子会话与 `subagent` 派生子会话；§6.1 仅纳入普通主会话正常完成回合。
- **Owner 裁定**：监测应用内普通主会话、OS 级操作和子会话；只排除自动化与知识库整理槽。
- **源码现状**：会话列表把 `origin === 'subagent'` 与带 `parentSession` 的会话排除在顶层之外（`sessions.ts:1828-1830`）；当前产品没有 OS 级键鼠/窗口采集通道。
- **影响**：按现行规格实施会直接违反已确认的「用户操作」口径。
- **修订要求**：重写 D2、§2.1.2、§2.2、§6.1 及对应测试/验收，使纳入范围覆盖普通主会话、OS 级操作与子会话，并继续排除自动化（`huaanwork-auto-*` / `huaanwork-chat-auto-*`）与知识库整理槽（`huaanwork-kb-org-*`）。同步评估 OS 权限、隐私、1 s 退出预算与 2 s 探针，不得只改排除列表而不补采集与隔离契约。

### 7.5 Important（修订规格时应同步补齐）

| 编号 | 问题 | 源码 / 规格依据 | 修订要求 |
| --- | --- | --- | --- |
| **B-I1** | 「本地 = 技能库」尚未写成显式不变量 | Owner 裁定 #3；§10.1 只禁止写 `skills/`、toggles、local-state | 在 §2.1.4 / §10.1 写明：未确认不得写入技能库；确认前允许的本地暂存路径、权限与删除/过期行为 |
| **B-I2** | 隔离清单漏了真正分配可写根的缝 | `writable-root.ts:79-85` 才是整理槽根绑定；`sandbox-cwd.ts:114-121` 缺根 fail-closed；`sessions.ts:1208-1210` 的 `turnOriginForSession` 目前只区分 automation / knowledge / advanced。`huaanwork-skill-discovery-slot` 若不进专用分支，会落到 `<profile>/workspace`（`writable-root.ts:133-139`） | 把 `writable-root.ts`、`sandbox-cwd.ts`、`turnOriginForSession` 列入强制隔离面；缺发现根时 fail-closed，禁止回落用户工作区根 |
| **B-I3** | 调度复用写了结果，没写准入 API | `turn-scheduler.ts:60-62` 的 `RootWriter.kind` 无 `skill-discovery`；`:220-230` 名额满时只抢占 `activeKbOrganize()`；`:378-382` 的 `soleCapWriterSessionId` 只排除 `kb-organize` | 写明 `admitSkillDiscovery`、与整理槽是否共享单后台名额，以及用户发言时的抢占分支 |
| **B-I4** | 采集特征不能两人独立实现出同一条轨迹 | §6.2 要求零 LLM 聚类，但 `intentSummary`、`hasStructuredConstraints`、`explicitRefs`、`toolBackbone` 无抽取规则；`intentTokens ≤ 64` 无截断策略。分词复用 `knowledge/tokenizer.ts` 成立 | 冻结确定性抽取器：意图截断、约束启发式、工具名到主干的映射、token 上限与顺序。纳入 OS 级操作与子会话后，还须给出这两类输入如何归一成同一 `ObservedTaskUnit` |
| **B-I5** | 通道 2 弱于通道 1；配额/队列满后的去向未定义 | §6.3.3 通道 1 要求多步主干或结构化约束，通道 2 只要求同会话 ≥ 5 次；§3.2 日配额 5、pending 上限 10 | 通道 2 补同等质量门，或书面说明差异。规定日配额用尽、队列满、无局域网模型、模型不可用时是重试还是丢弃 |
| **B-I6** | 后台预算执行点不够硬 | `model.ts:566` 为 `Math.max(options.maxTokens ?? 0, 16_384)`；`limits.ts` 无通用步数硬顶；发现工具无入参/出参 schema | 点名 4 步计数挂点与 90 s 墙钟取消点；发现槽必须绕过 `DEFAULT_MAX_TOKENS` 下限并禁用 `continueAfterReasoning`；补齐 `skill_discovery_get_cluster` / `skill_discovery_emit_candidate` schema |
| **B-I7** | 长正文仍可一键保存 | §8.2.3 超过 12 行只展示前 8 行，「确认保存至本地」仍可点；`skill-invoke.ts:58` 以「必须遵循下面的说明」注入已启用技能正文 | 正文被截断时，须先展开或改走「编辑后保存」，再允许确认 |
| **B-I8** | 发现校验器 URL/脚本规则过粗，override 路径不清 | `validateSkillFields`（`skills-host.ts:227-254`）只查名称、描述、64 KiB 正文；§7.3 按子串拦截 `http://` / `https://` / `curl` | 改为结构化规则（禁 `scripts/` 资源、禁工具/MCP 配置），避免误伤普通办公技能。写明 `accept({ override })` 仍跑发现校验器；仅用户编辑后可将 8 KiB 上限放宽到 64 KiB |
| **B-I9** | §8.4 把尚未存在的锁/临时文件行为写成了现状 | 锁键是 `resolve(storageRoot)`（`skills-host.ts:263-264`）；`atomicWrite` 使用 `` `${targetPath}.tmp` ``（`:283-284`）；`foldAsciiPath` 在知识库路径模块 | 明确：要么扩展技能锁与原子写，要么发现域自用随机临时文件，且不把 `foldAsciiPath` 写成现有技能锁能力 |
| **B-I10** | `discoverySuggestionId` 会在读盘时被丢掉 | `skill-local-state.ts:146-176` 的 `validateEntry` 只拷贝已知键；`rpc-types.ts:171-177` 的 `SkillLocalEntry` 尚无该字段。除规格所列 3 处外，`skill-catalog-download.ts:277` 也会重写本地状态 | `validateEntry` / `SkillLocalEntry` 必须解析新键；审计全部 `writeSkillLocalEntry` 调用方，含 download / migration |
| **B-I11** | 排除口径未绑到现有 API | 子会话现由 `origin === 'subagent' \|\| parentSession` 识别；创建访谈草稿在 `skill-creation-drafts/{sessionId}.json`，由 `hasDraft` 读取 | 在裁定 #2 扩大子会话监测后，改为写明子会话如何入账；若仍排除创建访谈，须绑定磁盘 `hasDraft` |
| **B-I12** | 第二轮 `APPROVED` 不能当作需求签核 | 规格文首与本记录 §6.3 | 保持第一轮架构关闭项；进入 `writing-plans` 前必须以 §7 为退出门禁 |

### 7.6 Minor

| 编号 | 说明 |
| --- | --- |
| **B-M1** | 保存后默认未启用、双入口、可编辑后保存超出需求原文，但是合理安全加项，规格应标明为产品加项 |
| **B-M2** | 「一键清空」不写冷却，同类模式达阈值后可能再次出现；若有意为之，确认文案应说明 |
| **B-M3** | 客户端 `sessionChannel.ts` 已重复声明 `isKbOrganizeSessionId`；发现会话谓词须同样双端声明 |
| **B-M4** | `parseSettings` / `mergeSettings` 须像 `keep_awake` 一样接上 `skill_discovery_enabled` |
| **B-M5** | 内置 `create-skill` 只写 `disable-model-invocation: true`；额外的 `user-invocable: false` 需说明理由 |
| **B-M6** | 默认开启后，首次候选卡出现前没有告知监测已在运行；纳入 OS 级采集后该告知更必要 |
| **B-M7** | 通道 3 继续留在二期，并在需求对照说明中保持为显式分期 |

### 7.7 已由 Owner 关闭的需求口径项

| 原评审关注点 | 关闭依据 |
| --- | --- |
| 「强制开启」是否允许关闭 | §7.2 裁定 #1：默认开启且可关。D3 保持 |
| 「未确认不得写入本地」是否禁止一切本地暂存 | §7.2 裁定 #3：只禁止写入技能库。暂存合法，但须按 B-I1 写进不变量 |
| 监测范围是否接受收窄为仅普通主会话 | **未按收窄关闭**。Owner 裁定 #2 扩大为普通主会话 + OS 级操作 + 子会话，转为 B-C2 |

### 7.8 最终裁定

- **Disposition: `REVISE`**
- **是否可进入实施计划：否**
- **理由**：确认保存闭环、技能库门禁和大部分第一轮架构回写仍然成立；Owner 已确认「默认开启且可关」以及「未确认不写技能库」。但确认卡隐私文案不实，且识别范围与「监测普通主会话、OS 级操作和子会话」的裁定冲突。若干 Host 契约仍不够支撑无歧义开工。须先修订规格，再进入 `writing-plans`。
- **保持不变的先前裁定**：放弃独立 SQLite Worker、通道 3 移至二期、开关落在「设置 → 权限」。除非 Owner 另行推翻，否则继续有效。

---

## 8. 第三轮评审源码校准、Owner 范围裁定与修订复核

- 校准日期：2026-12-27
- 校准对象：§7 第三轮全部 21 项意见（`B-C1`、`B-C2`、`B-I1`–`B-I12`、`B-M1`–`B-M7`）对照 `dsh-plugin-huaanwork/` 与 `packages/huaanwork-policy/` 当前源码复核，并吸收 Owner 对 `B-C2` 的补充范围裁定（A1/A2）
- 历史保留：§1–§7 原文完整保留不改写；本节记录最终校准结论与修订后闭环核验

### 8.1 评审项源码校准总览

复核确认 §7 无纯误报，共 **16 项直接采纳**、**4 项源码校准后采纳**（消除局部夸大与潜在模型/校验雷区，并补挖 1 处 `policy.ts` 缺根拒绝漏点）、**1 项经 Owner 拍板范围边界后重写**：

| 编号 | 复核分类 | 源码依据与校准结论 |
| --- | --- | --- |
| `B-C1`、`B-I1`、`B-I3`、`B-I4`、`B-I5`、`B-I7`、`B-I9`、`B-I11`、`B-I12`、`B-M1`–`B-M7` | 直接采纳（16 项） | 核对 `session-models.ts:55-66`、`turn-scheduler.ts:60-62,220-230,378-382`、`tokenizer.ts:45-98`、`skill-invoke.ts:56-61`、`skills-host.ts:263-289`、`child-sessions.ts:32-70`、`skill-creation-drafts.ts:112-120`、`sessionChannel.ts:26-31`、`settings.ts:220-280`、`skills/create-skill/SKILL.md:1-5` 全部属实，按原意见回写规格 |
| `B-I2` | 源码校准 + 补挖漏点 | `writable-root.ts:79-85` 与 `sandbox-cwd.ts:114-121` 缺根 fail-closed 为真缺口；`turnOriginForSession`（`sessions.ts:659,1208-1210`）仅在 `sendToAgent` 登记 `turnAnchors` 时调用，发现槽参照 `knowledge/organizer.ts:789-804` 直走 `createAgent`，降级为防御性一致性分支；**补挖真漏点**：一旦 `sandbox-cwd.ts` 对发现槽缺根抛错，`policy.ts:154-157` 的 `toToolCall → sessionWorkspaceRoot` 会抛未捕获异常穿透监听层，必须参照 `organizerRootDenial`（`policy.ts:243-250`）在 `pre-execute` 与 `guard` 同步新增 `discoveryRootDenial` |
| `B-I6` | 源码校准（避思考模型雷区） | 4 步/90 s 执行点与工具 schema 缺口完全属实；但 `model.ts:43-48,565-566` 注明 DeepSeek 思考系将 reasoning 计入 `max_tokens`，`4,096` 面对 ≤ 8 KiB 正文提案易耗尽报 `EMPTY_RESPONSE`，且 `continueAfterReasoning`（`model.ts:314-325`）本身已硬限 `attempt < 2`（至多 1 次，非无界），用于防 `deepseek-flash` 死于 `NO_ACTION`。**校准**：绕过 16,384 下限并封顶 **`max_tokens: 8_192`**，保留至多 1 次 `continueAfterReasoning` 并受 90 s 非重置硬墙钟兜底 |
| `B-I8` | 源码校准（区分机器/人工） | 裸子串拦截 `http://`/`https://` 过粗属实，改为结构化规则（仅单 `SKILL.md`、禁 `scripts/` 执行指令与 `mcpServers`/`mcp__`、拦截常见外联/脚本命令模式）；但对用户经 `SkillEditorModal` 人工编辑的 `accept({ override })` 不应继续套用面向模型的反注入过滤，改为走平台标准 `validateSkillFields`（64 KiB 上限，与手工新建一致） |
| `B-I10` | 源码校准（全量审计） | `skill-local-state.ts:146-176` `validateEntry` 与 `rpc-types.ts:171-177` 缺 `discoverySuggestionId` 完全属实，必须补齐；但审计全部 9 处 `writeSkillLocalEntry` 确认：`skill-catalog-download.ts:210-223` `sameSource` 对 `origin.kind === 'created'` 一律判 `conflict` 阻断，不会走到 `:277` 覆盖建议来源技能；`skill-center-migration.ts:99-160` 仅补写 `!labeled.has(name)` 存量。实际必须保键的仍为 3 处重写位点（`skills-host.ts:567`、`skill-catalog-upload.ts:89,140`），其余 4 处已在规格 §8.4 记录审计结论 |
| `B-C2` | Owner 拍板后重写 | 核实产品当前无 OS 级键鼠/窗口采集通道（仅 `powerMonitor.on('resume')`）；按 Owner 补充裁定 A1/A2 重写监测范围、OS 隔离进程、权限降级、打包/签名/entitlements 与子会话上卷口径 |

### 8.2 Owner 补充范围裁定（A1 / A2）

| 选项 | Owner 裁定 | 规格落地摘要 |
| --- | --- | --- |
| **A1（OS 级操作）** | **一期纳入完整 OS 级键鼠 + 窗口采集**（批准引入跨平台原生钩子依赖、macOS 辅助功能/输入监控权限及打包签名变更） | 新增 `D8`、§6.2、§9/§10/§11 对应契约：Electron Main 托管独立 `utilityProcess`（限流 ≤ 1 批/500 ms、崩溃隔离、退出 ≤ 150 ms 强停）、字符脱盲（零明文击键/剪贴板）、敏感应用与隐私窗口硬黑名单、macOS 被动权限检测与优雅降级、桌面包自有 `build/macos-entitlements.plist`（不改 `deepseek-harness/`）、`mac-universal.ts` / `verify-packaged-runtime.ts` / `THIRD_PARTY_NOTICES.md` 同步登记 |
| **A2（子会话与自保排除）** | **子会话上卷归属根主会话**（按根会话/根回合合并计数，防单次专家团刷爆阈值），且**保留 4 项技术自保排除**（发现槽自身、取消/报错回合、创建访谈草稿、已有启用技能命中） | 落地于 §2.2、§6.1、§6.3：经 `child-sessions.ts`（`parentSessionOf` / `sessionChainOf`）与 `bridge.ts`（`childActivityOf`）合并至单条根回合 `ObservedTaskUnit`（`hasChildSessions: true`、最严 `endpointTier`）；显式区分业务排除（自动化、知识库整理槽）与 4 项技术自保排除 |

### 8.3 逐项关闭核验表（21/21）

| 编号 | 关闭依据（修订稿章节） | 状态 |
| --- | --- | --- |
| `B-C1` | §8.2(3)、§10(4) 替换虚假「仅在本地分析」文案，诚实声明轨迹/候选留本机、归纳使用当前允许的模型端点（本地模型会话绝不外发公网） | 关闭 |
| `B-C2` | 文首、§2.1–§2.2、§3.1 D2/D8、§4、§5.1–§5.2、§6.1–§6.3、§7.1–§7.3、§8.1–§8.2、§9、§10(2)、§11 重写为三大来源（主会话 + 上卷子会话 + 隔离 OS 采集）并补齐权限、脱盲、黑名单、降级与打包签名契约 | 关闭 |
| `B-I1` | §2.1(4)、§3.1 D3、§10(1) 显式写入「本地 = 正式技能库」不变量及 3 处允许的受控暂存路径/权限/清理规则 | 关闭 |
| `B-I2` | §4、§5.3(2–4,9)、§9、§11.1(3) 补齐 `writable-root.ts`、`sandbox-cwd.ts`（`assertDiscoveryRoot`）、`policy.ts`（`discoveryRootDenial`）及防御性 `turnOriginForSession` | 关闭 |
| `B-I3` | §3.1 D6、§4、§7.1(2)、§9、§11.1(3) 补齐 `RootWriter.kind = 'skill-discovery'`、`admitSkillDiscovery` API、与 `kb-organize` 抢占优先级及 `soleCapWriterSessionId` 排除 | 关闭 |
| `B-I4` | §6.3 冻结确定性抽取器（OS 片段切分、`intentSummary`、`intentTokens` ASCII 优先截断 64、`toolBackbone` `child:`/`os:` 前缀折叠、`fileExtensions`、`explicitRefs`、`hasStructuredConstraints`）与统一 `ObservedTaskUnit` | 关闭 |
| `B-I5` | §6.4(3–4) 为通道 2 补齐同等质量门并冻结跳过与重评状态机（日配额、队列满、无可用模型、调度跳过/抢占不写冷却；瞬态错误 5 分钟进程内退避） | 关闭 |
| `B-I6` | §3.2、§7.1(3)、§7.2、§11.1(3) 补齐 `limits.ts` 4 步计数、`runner.ts` 90 s 非重置墙钟、完整工具 schema；校准 `model.ts` `max_tokens: 8_192` + 保留至多 1 次 `continueAfterReasoning` | 关闭 |
| `B-I7` | §8.2(3)、§10(3)、§11.1(5) 正文 > 12 行默认截断未展开时禁用「确认保存至本地」，展开全文或改走「编辑后保存」解锁 | 关闭 |
| `B-I8` | §7.3、§11.1(4) 改为结构化反注入规则（不按裸子串误伤文档 URL）；明确直接 `accept` 重跑发现校验器、人工 `override` 走 64 KiB 标准 `validateSkillFields` | 关闭 |
| `B-I9` | §4、§8.4 修正现状描述，明确发现域使用 `writeFileAtomic` 并登记同步升级 `skills-host.ts` 锁键 `foldAsciiPath` 与随机原子写 | 关闭 |
| `B-I10` | §4、§8.4(4)、§9、§11.1(4) 补齐 `SkillLocalEntry.discoverySuggestionId`、`validateEntry` 解析与互斥校验，并记录全部 9 处 `writeSkillLocalEntry` 审计结论 | 关闭 |
| `B-I11` | §4、§6.1(5)、§8.1 绑定 `child-sessions.ts`（`parentSessionOf` / `sessionChainOf`）、`bridge.ts`（`childActivityOf`）与 `skill-creation-drafts.ts`（`hasSkillCreationDraftOnDisk` / `hasAgentCreationDraftOnDisk`） | 关闭 |
| `B-I12` | 规格文首明确以第三轮需求对照修订闭环为 `writing-plans` 退出门禁，不以第二轮架构 `APPROVED` 替代需求签核 | 关闭 |
| `B-M1` | §2.1.1 显式标注默认未启用、双入口、「编辑后保存」为产品加项 | 关闭 |
| `B-M2` | §8.1 `clear-pending` 增加明确二次确认文案说明不写冷却 | 关闭 |
| `B-M3` | §5.3、§9 明确 `isSkillDiscoverySessionId` 在 Host 与 Client `sessionChannel.ts` 双端独立声明 | 关闭 |
| `B-M4` | §4、§5.2(2) 点名 `settings.ts` 的 `defaultSettings`/`parseSettings`/`mergeSettings` 接通 `skill_discovery_enabled` | 关闭 |
| `B-M5` | §5.2(1)、§9 与 `create-skill` 对齐仅声明 `disable-model-invocation: true`（由 `INTERNAL_BUNDLED_SKILLS` 统一隐藏） | 关闭 |
| `B-M6` | §5.2(3)、§8.2(2)、§11.2(1) 在「设置 → 权限」与「我的技能」（含空队列）提供常驻监测状态告知与 OS 权限指引 | 关闭 |
| `B-M7` | §2.2、§3.1 D4 保留通道 3 显式二期分期声明 | 关闭 |

### 8.4 修订后状态

- **状态：`REVISED`（全部 21 项第三轮意见已校准并回写闭环，待按新口径复核或进入 `writing-plans`）**
- **保持有效的先前裁定**：放弃独立 SQLite Worker、通道 3 移至二期、开关落在「设置 → 权限」。
- **仍属真机发布验收门禁的开放项**：Windows 实机 OS 钩子/UIPI 管理员窗口跳过/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（已在 §11.2 标注）。
- **效力边界**：§8 是修订方对第三轮意见的自称闭环，不是独立复核结论。第四轮独立复审见 §9；进入 `writing-plans` 以 §9 为准。

---

## 9. 第四轮：对照修订稿的独立复审

- 复审日期：2026-12-27
- 复审对象：[2026-12-27-auto-skill-discovery-meta-skill-design.md](./2026-12-27-auto-skill-discovery-meta-skill-design.md)（第三轮修订稿）及本记录 §8 自称闭环
- 复审方式：独立规格复审 + 对照 `dsh-plugin-huaanwork/` / `packages/huaanwork-policy/` / 现行打包钉扎复核；不采信规格文首与 §8 的「21/21 关闭」自称
- 本轮结论：**`REVISE`**
- 本轮问题统计：**Important 8，Minor 4**；Owner 已确认 A1/A2（见 §9.2）

### 9.1 第三轮 21 项关闭核验

| 编号 | §8 自称 | 独立复审判定 | 依据 |
| --- | --- | --- | --- |
| `B-C1` | 关闭 | **部分关闭** | 「仅在本地分析」已替换；OS 簇在 `allow_network === true` 时可走公网，确认卡/状态条文案未披露该外发路径 |
| `B-C2` | 关闭 | **范围方向关闭，落地契约未齐** | D2 / §6.1 已纳入主会话、上卷子会话与 OS 级操作。A1/A2 现已由 Owner 确认。仍缺 OS 提案资格、Windows 钩子启动条件、打包钉扎清单 |
| `B-I1` | 关闭 | **关闭** | §2.1(4)、D3、§10(1) 已写明「本地 = 正式技能库」及 3 处受控暂存 |
| `B-I2` | 关闭 | **关闭** | §5.3 已补 `writable-root.ts`、`sandbox-cwd.ts`、`policy.ts` `discoveryRootDenial`；`toToolCall` 会先取 `sessionWorkspaceRoot`（`policy.ts:468-469`） |
| `B-I3` | 关闭 | **关闭** | §7.1(2) 已写 `admitSkillDiscovery`、礼让/抢占与 `soleCapWriterSessionId` 排除 |
| `B-I4` | 关闭 | **部分关闭** | 抽取规则已冻结；但 `selectBoundedQueryTerms` 为私有函数且上限 24，不能直接「复用」为 64 项截断 |
| `B-I5` | 关闭 | **关闭** | 通道 2 已补同等质量门；跳过/重评状态机已写明 |
| `B-I6` | 关闭 | **校准后可接受，须标明偏差** | 4 步/90 s/schema 已点名。`max_tokens: 8_192` + 保留至多 1 次续写有源码依据，但不是原意见的「禁用续写」；runner 必须给 `GenerateOptions.sessionId` 打上发现槽 ID |
| `B-I7` | 关闭 | **关闭** | 正文 > 12 行未展开时禁用「确认保存至本地」 |
| `B-I8` | 关闭 | **部分关闭** | 自动发现改为结构化校验；`override` 改走普通 `validateSkillFields`，弱于原意见「仍跑发现校验器」 |
| `B-I9` | 关闭 | **关闭（描述）** | 已承认当前锁键/`atomicWrite` 现状。计划中的全局升级另见 `C4-I5` |
| `B-I10` | 关闭 | **关闭** | 已要求 `SkillLocalEntry` / `validateEntry` 解析 `discoverySuggestionId`；`sameSource` 对 `created` 判 `conflict` 属实 |
| `B-I11` | 关闭 | **部分关闭** | 草稿探测 API 真实存在；`childActivityOf` 是 `bridge.ts` 私有函数，不能作为采集契约 |
| `B-I12` | 关闭 | **关闭** | 规格文首已声明不以第二轮 `APPROVED` 替代需求签核 |
| `B-M1`–`B-M7` | 关闭 | **关闭** | 产品加项、清空文案、双端谓词、settings 接线、frontmatter、常驻告知、通道 3 分期均已回写 |

### 9.2 Owner 确认 A1 / A2

2026-12-27 第四轮复审后，Owner 确认 §8.2 的补充范围裁定有效：

| 选项 | Owner 确认 | 对规格的效力 |
| --- | --- | --- |
| **A1（OS 级操作）** | **确认**：一期纳入完整 OS 级键鼠语义 + 窗口采集，批准跨平台原生钩子、macOS 辅助功能/输入监控权限及打包签名变更 | 规格 D8 / §6.2 的采集面不再视为修订方自行扩权。仍须补齐首次启动披露、隐私文案与打包钉扎 |
| **A2（子会话与自保排除）** | **确认**：子会话上卷归属根主会话；保留 4 项技术自保排除（发现槽自身、取消/报错回合、创建访谈草稿、已有启用技能命中） | 规格 §2.2 / §6.1 的上卷与额外排除不再与裁定 #2 冲突。采集实现仍须改绑可导出 API |

§8.2 在独立复核前即自称 Owner 已拍板，该写法不成立；以本节确认时间为准。

### 9.3 做得好的地方

- 启用规则继续符合裁定 #1：默认开启且可关。
- 技能库门禁、长正文展开门禁、通道 2 质量门、跳过重评、发现槽缺根 fail-closed 均已写到可实施粒度。
- 多项底座引用属实：`writeFileAtomic`、`utilityProcess`、`subscribeSystemResume`、`child-sessions.ts`、磁盘草稿探测、`limits.ts` `tools/pre-execute`、`agent.cancel({ kind: 'hook' })`、`GenerateOptions.sessionId`。

### 9.4 Important（修订规格前应补齐）

#### C4-I1 确认卡 / 状态条仍未披露 OS 归纳可能走公网

- **规格**：§6.3、§7.1.1、§8.2(2–3)、§10(4)
- **问题**：OS 簇在无局域网模型且 `allow_network === true` 时可走公网；确认卡只写「本地模型会话绝不外发公网」，常驻状态条只写不记录明文击键。
- **影响**：默认开启监测下，隐私句仍不完整。窗口标题与应用切换序列即使脱盲也敏感。
- **修订要求**：卡片、状态条、设置页写明系统操作模式也可能由当前允许的模型端点归纳；公网开启时包括公网端点。应用内 `local-lan` 不升级规则保持不变。

#### C4-I2 工具放行缺第四处联动：`SESSION_ATTACHED_TOOLS`

- **规格**：§4、§7.2 只写了三处联动
- **源码**：`policy.ts:41-54,482-484` 仅对 `SESSION_ATTACHED_TOOLS` 计算 `attached`；`decide.ts` 显式分支是 `input.attached ? ALLOW : deny(...)`
- **影响**：发现工具若不入该集合，`attached` 为 `undefined`，已挂载也会被判未挂载并拒绝，后台槽无法工作。
- **修订要求**：将 `skill_discovery_get_cluster` / `skill_discovery_emit_candidate` 加入 `SESSION_ATTACHED_TOOLS`，并写入 §4 / §7.2 / §9 / §11。

#### C4-I3 子会话上卷绑到未导出 API

- **规格**：§4、§6.1、§8.2 引用 `bridge.ts` `childActivityOf`
- **源码**：`childActivityOf` 是 `bridge.ts:403-410` 的私有函数。可导出事实源是 `parentSessionOf` / `sessionChainOf` 与 `huaanworkSubagentRuns`
- **修订要求**：改绑可导出 API；需要子运行状态时点名 registry 接口，不得把私有函数写成采集契约。

#### C4-I4 「编辑后保存」绕过发现校验器

- **规格**：§7.3、§8.3
- **问题**：直接 `accept` 重跑 `validateDiscoveryProposal`；`override` 只走 `validateSkillFields`。原 `B-I8` 要求 override 仍跑发现校验器，仅放宽 8 KiB → 64 KiB。
- **影响**：模型生成的注入正文稍作编辑即可落盘。
- **修订要求**：override 至少继续拦截 `scripts/` 与 MCP 配置；或书面记录该校准为有意放宽，并保留结构禁令。

#### C4-I5 全局升级技能锁 / 原子写影响面过大

- **规格**：§4、§8.4
- **源码**：锁键现为 `resolve(storageRoot)`（`skills-host.ts:263-264`）；临时文件为 `` `${targetPath}.tmp` ``（`:283-284`）
- **问题**：规格计划同步改掉全部技能写路径的共享助手，不只发现域。
- **修订要求**：发现域文件继续用已有 `writeFileAtomic`。若必须改共享助手，单列 create/update/import/download/duplicate 回归矩阵。

#### C4-I6 OS 模式转可复用技能的资格规则不够硬

- **规格**：§6.3–§6.4、§7.2
- **问题**：OS `intentSummary` 主要是应用 ID + 脱敏窗口标题；元技能被要求改写成 SOP 或 `skip`，但未冻结「何时必须 skip」。
- **影响**：按标题聚类容易滥提案或几乎全部否决，削弱「自动总结为可复用 skill 描述」。
- **修订要求**：写明映射不到现有 HuaAnWork 工具/文件操作时必须 `skip`，并补提案与否决两类验收。

#### C4-I7 Windows 默认可直接拉起全局钩子

- **规格**：§2.1、§5.2、§6.2、D8
- **问题**：功能默认开启。macOS 未授 TCC 时降级；Windows `WH_KEYBOARD_LL` / `WH_MOUSE_LL` 不需 UAC。A1 已批准采集面，但未批准无说明即启动全局钩子。
- **修订要求**：应用内监测保持默认开启；OS 钩子在首次说明或系统授权完成前不启动。Windows 实机钩子/UIPI/安装包验收继续标为 BLOCKED 发布门禁。

#### C4-I8 打包契约与现行钉扎不一致

- **规格**：§4、§6.2.4、§9、§11
- **源码**：`package.json:527-528` 与 `tests/mac-entitlements.spec.ts:12-14` 钉死 `../deepseek-harness/apps/desktop/scripts/macos-entitlements.plist`；`uiohook-napi` 目前不是依赖，已有 `koffi`；`MACOS_UNIVERSAL_NATIVE_ENTRIES` 与 smart-unpack 白名单尚未包含新原生钩子
- **修订要求**：列出必须改动的钉扎文件；复制 entitlements 到桌面包自有路径后同步改测试；写死输入监控 Info.plist 键名；无头测试保证原生钩子不在非 Electron Main 路径加载。

### 9.5 Minor

| 编号 | 说明 | 修订要求 |
| --- | --- | --- |
| **C4-M1** | §6.3 写「复用 `selectBoundedQueryTerms`」；该函数私有且上限 24，`tokenizeForFts` 与查询分词路径也不相同 | 写出自包含的 64 项 ASCII 优先截断算法 |
| **C4-M2** | §8.4 写「全部 9 处」`writeSkillLocalEntry`；生产代码是 10 个调用点、9 组文件 | 按调用点计数，migration 三处分别列出 |
| **C4-M3** | §6.2.4 只写 `NSAccessibilityUsageDescription` 与「输入监控用途说明」 | 写死 packager 将写入的 Info.plist 键名 |
| **C4-M4** | 4 步预算下 `get_cluster` + `emit_candidate` 已占 2 步，校验失败重试共享计数 | 写明失败重试与重复 `get_cluster` 是否计数 |

### 9.6 最终裁定

- **Disposition: `REVISE`**
- **是否可进入实施计划：否**
- **理由**：Owner 已确认 A1/A2，第三轮大部分 Host 契约也已回写。但 §8 的 21/21 关闭自称不成立：OS 隐私文案、`SESSION_ATTACHED_TOOLS`、可导出子会话 API、override 校验、技能锁升级范围、OS 提案资格、Windows 钩子启动条件与打包钉扎仍未闭环。须先修订规格，再进入 `writing-plans`。
- **保持有效的先前裁定**：默认开启且可关；「本地」只指技能库；监测主会话 + OS 级操作 + 子会话；排除自动化与知识库整理槽；A1 完整键鼠语义/窗口采集；A2 子会话上卷与 4 项技术自保排除；放弃独立 SQLite Worker；通道 3 移至二期；开关落在「设置 → 权限」。

---

## 10. 第四轮复审源码校准与修订闭环

- 校准日期：2026-12-27
- 校准对象：§9 第四轮全部 12 项意见（`C4-I1`–`C4-I8`、`C4-M1`–`C4-M4`），经 Owner 确认后一次性回写规格
- 历史保留：§1–§9 原文完整保留不改写；本节记录源码校准、事实修正与 12/12 回写映射

### 10.1 源码校准与事实修正

| 分类 | 编号 | 核实与校准结论 |
| --- | --- | --- |
| 直接采纳（8 项，含 1 处高危真漏点与 1 处补挖钉扎） | `C4-I1`、`C4-I2`、`C4-I3`、`C4-I6`、`C4-I7`、`C4-I8`、`C4-M1`、`C4-M4` | **`C4-I2` 属高危真漏点**：`policy.ts:41-54,482-485` 仅对 `SESSION_ATTACHED_TOOLS` 计算 `attached`，漏加会导致 `decide.ts` 恒定 `deny`；`C4-I8` 另补挖 `package.json:534` `build.mac.x64ArchFiles` 与 `tests/package.spec.ts:1071-1078` 钉扎；其余 6 项源码核对完全属实 |
| 策略校准（2 项，Owner 已认可） | `C4-I4`、`C4-I5` | **`C4-I4`**：折中防改名绕过——所有 `accept`（含 `override`）均保结构禁令（单 `SKILL.md`、禁 `scripts/` 与 `mcpServers`/`mcp__`）；`override.content === proposal.body`（如仅改名）仍跑完整 `validateDiscoveryProposal`；实际改正文时放宽至 64 KiB 标准 `validateSkillFields` + 结构禁令。**`C4-I5`**：发现域直接复用已有 `writeFileAtomic`，本特性**不修改** `skills-host.ts:263-289` 的共享锁与 `atomicWrite`，缩小回归面 |
| 事实修正（2 项） | `C4-M2`、`C4-M3` | **`C4-M2`**：`git grep -n "writeSkillLocalEntry(" dsh-plugin-huaanwork/src/` 实测生产代码为 **10 个调用点、分布于 5 个调用文件**（含定义文件共 6 个文件），并非 §8 错写的「9 处」也非 §9 错写的「9 组文件」；已按 10 个精确调用点逐一列出。**`C4-M3`**：macOS TCC 的 Input Monitoring（`kTCCServiceListenEvent` / `CGPreflightListenEventAccess`）**无独立官方必填 `Info.plist` UsageDescription 键名**；规格只写死官方键名 `NSAccessibilityUsageDescription` 并明示该平台事实 |

### 10.2 逐项关闭核验表（12/12）

| 编号 | 关闭依据（修订稿章节） | 状态 |
| --- | --- | --- |
| `C4-I1` | §5.2(3)、§8.2(2–3)、§10(4)、§11.1(5) 在「设置 → 权限」「我的技能」常驻状态条与确认卡三处明确披露 OS 模式在公网开启且无可用局域网模型时可能经公网端点归纳 | 关闭 |
| `C4-I2` | §4、§7.2(2)、§9、§11.1(1) 升级为**四处强制联动**，将 `skill_discovery_get_cluster` / `skill_discovery_emit_candidate` 加入 `policy.ts` `SESSION_ATTACHED_TOOLS` | 关闭 |
| `C4-I3` | §4、§6.1(2)、§9、§11.1(2) 移除私有 `bridge.ts:childActivityOf` 外部契约引用，改绑可导出 API `parentSessionOf` / `sessionChainOf` 与 `ctx.huaanworkSubagentRuns`（工具事件经 `bridge.ts` 显式回调转发） | 关闭 |
| `C4-I4` | §7.3、§8.3、§10(3)、§11.1(4) 锁定结构禁令覆盖全部 `accept` 路径；未改正文（仅改名）仍跑完整 `validateDiscoveryProposal`；实际改正文走 64 KiB `validateSkillFields` + 结构禁令 | 关闭 |
| `C4-I5` | §4、§8.4、§9 明确本特性不动 `skills-host.ts` 共享 `withSkillStorageLock` 与 `atomicWrite`，发现域统一使用既有 `writeFileAtomic` | 关闭 |
| `C4-I6` | §6.4、§7.2(3)、§11.1(2) 冻结 OS 簇提案资格（无法映射到 HuaAnWork 工具/文件/标准 SOP 时必须 `skip` 且 `reason: 'not-mappable-to-huaanwork-skill'`），补齐正反例单测 | 关闭 |
| `C4-I7` | §2.1(2)、§3.1 D8、§4、§5.2(2–4)、§6.2(4)、§8.1、§8.2(2)、§10(2)、§11.1–§11.2 新增 `os_observer_disclosure_acked` 门控与 `disclosure-required` 状态；Windows 首次披露确认前不启动全局钩子 | 关闭 |
| `C4-I8` | §4、§6.2(1,4)、§9、§11.1(1–2) 列出全部 7 处原生依赖打包/签名钉扎（含 `build.mac.x64ArchFiles` 与 `tests/package.spec.ts`），并要求无头单测断言非 Electron Main 路径绝不加载原生钩子 | 关闭 |
| `C4-M1` | §6.3(3)、§11.1(2) 在 `index-store.ts` 内写出自包含 64 项 ASCII 优先截断算法，不再引用私有且上限 24 的 `selectBoundedQueryTerms` | 关闭 |
| `C4-M2` | §4、§8.4(4)、§9、§11.1(4) 修正为生产代码全部 10 个 `writeSkillLocalEntry` 调用点（5 个调用文件），逐一列出 `skill-center-migration.ts:110,137,160` 等全部位置 | 关闭 |
| `C4-M3` | §4、§6.2(4) `build.mac.extendInfo` 仅写死官方键名 `NSAccessibilityUsageDescription`，并注明 macOS Input Monitoring 无独立官方必填 Info.plist 键 | 关闭 |
| `C4-M4` | §7.1(3)、§11.1(3) 明确每一次 `tools/pre-execute` 均计 1 步（含重复 `get_cluster` 与校验失败重试），写明 `createAgent` 必传 `SKILL_DISCOVERY_SESSION_ID` 透传 `GenerateOptions.sessionId`，并书面标明 `max_tokens: 8_192` + 至多 1 次 `continueAfterReasoning` 校准偏差 | 关闭 |

### 10.3 修订后状态

- **状态：`REVISED`（第四轮 12/12 意见已按校准结论完成回写闭环，可进入下一轮独立复核或 `writing-plans`）**
- **保持有效的先前裁定**：默认开启且可关；「本地」专指正式技能库；监测主会话 + 上卷子会话 + OS 级操作；排除自动化与知识库整理槽；A1/A2 已确认；放弃独立 SQLite Worker；通道 3 移至二期；开关落在「设置 → 权限」。
- **仍属 `BLOCKED` 的真机发布验收门禁**：Windows 实机 OS 钩子首次披露/UIPI 管理员窗口跳过/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（见规格 §11.2）。
- **效力边界**：§10 是修订方对第四轮意见的自称闭环，不是独立复核结论。第五轮独立复审见 §11；进入 `writing-plans` 以 §11 为准。

---

## 11. 第五轮：对照第四轮修订稿的独立复审

- 复审日期：2026-12-27
- 复审对象：[2026-12-27-auto-skill-discovery-meta-skill-design.md](./2026-12-27-auto-skill-discovery-meta-skill-design.md)（第四轮修订稿）及本记录 §10 自称闭环
- 复审方式：独立规格复审 + 对照 `dsh-plugin-huaanwork/` / `packages/huaanwork-policy/` / 现行打包与构建钉扎复核；不采信规格文首与 §10 的「12/12 关闭」自称
- 本轮结论：**`REVISE`**
- 本轮问题统计：**Important 3，Minor 4**

### 11.1 第四轮 12 项关闭核验

| 编号 | §10 自称 | 独立复审判定 | 依据 |
| --- | --- | --- | --- |
| `C4-I1` | 关闭 | **关闭** | §5.2(3)、§8.2(2–3)、§10(4)、§11.1(5) 已在设置页、常驻状态条与确认卡披露 OS 模式可能走公网端点；应用内 `local-lan` 不升级规则保持 |
| `C4-I2` | 关闭 | **关闭** | §4、§7.2、§9、§11.1(1) 已把 2 个发现工具加入 `SESSION_ATTACHED_TOOLS`。源码仅对该集合计算 `attached`（`policy.ts:482-485`）；`present-as.ts:163` 会把附件并进可见工具，发现工具不必进入 `ALLOWED_TOOLS` |
| `C4-I3` | 关闭 | **关闭** | 已改绑可导出 `parentSessionOf` / `sessionChainOf` 与 `huaanworkSubagentRuns.ownsChild`。专家团成员经 `huaanworkSubagentRuns.begin({ teamRunId })` 登记（`agent-package/host.ts:1309-1315`） |
| `C4-I4` | 关闭 | **关闭** | §7.3 已书面记录折中：全部 `accept` 保留结构禁令；仅改名仍跑完整发现校验；改正文走 64 KiB + 结构禁令 |
| `C4-I5` | 关闭 | **关闭** | §4、§8.4 明确本特性不改共享 `withSkillStorageLock` / `atomicWrite`，发现域文件使用 `writeFileAtomic` |
| `C4-I6` | 关闭 | **关闭** | §6.4、§7.2(3)、§11.1(2) 已冻结 OS 提案资格与 `not-mappable-to-huaanwork-skill` 否决及正反例测试 |
| `C4-I7` | 关闭 | **关闭** | Windows 在 `os_observer_disclosure_acked` 确认前保持 `disclosure-required`，不启动全局钩子；应用内监测仍默认开启 |
| `C4-I8` | 关闭 | **部分关闭** | 已列出 entitlements 复制、`x64ArchFiles`、smart-unpack、许可证等钉扎。仍漏 `tsdown.config.ts` 观察进程构建入口、`uiohook-napi` external，以及 `tests/package.spec.ts` 的 `extendInfo` 钉扎 |
| `C4-M1` | 关闭 | **关闭** | 已改为 `index-store.ts` 自包含 64 项 ASCII 优先截断，不再复用私有且上限 24 的 `selectBoundedQueryTerms`。残留措辞见 `C5-M1` |
| `C4-M2` | 关闭 | **关闭** | 生产代码确为 10 个调用点、5 个调用文件；§8.4(4) 已逐一列出 |
| `C4-M3` | 关闭 | **部分关闭** | Apple tccutil 表将 Input Monitoring 记为 `ListenEvent`，未列出官方 UsageDescription 键。但规格「仅写死 `NSAccessibilityUsageDescription`」过死，见 `C5-I3` |
| `C4-M4` | 关闭 | **关闭** | 每次 `tools/pre-execute` 计 1 步；`createAgent({ sessionId })` 会透传到 `GenerateOptions.sessionId`（`deepseek-harness/packages/core/agent-loop/src/agent.ts:700`）；`max_tokens: 8_192` 与至多 1 次续写已标明为校准偏差 |

Owner 裁定 #1–#3 与 A1/A2 仍分别落在 D3、D2/D8、§2、§6.1、§10(1)。

### 11.2 做得好的地方

- 第四轮指出的工具挂载、子会话 API、隐私披露、Windows 钩子启动门、技能锁回归面均已按源码回写。
- 确认保存闭环、技能库门禁、长正文展开门禁与默认未启用保持成立。
- Windows 实机钩子与 macOS 签名/TCC 体验继续标为发布验收门禁，不与规格退出门禁混为一谈。

### 11.3 Important（修订规格前应补齐）

#### C5-I1 观察进程缺少构建入口与原生依赖外置

- **规格**：§6.2、§9 新增 `src/os-observer/os-observer-worker.ts`，由 Main `utilityProcess` 拉起
- **源码**：生产路径 fork 的是构建产物 `lib/host-process-entry.js`（`host-process.ts:209`）。Worker 入口必须显式登记在 `tsdown.config.ts`（知识库 Worker 见 `:57-58`），`tests/package.spec.ts:557-558` 还会钉这些入口。当前主构建段 `external` 未声明原生钩子包
- **影响**：只改规格所列 7 处钉扎，打包后的应用可能没有观察进程产物，或把 `uiohook-napi` 错误打进 bundle
- **修订要求**：把 `os-observer-worker` 加入 `tsdown.config.ts` 与 `tests/package.spec.ts` 入口断言；将 `uiohook-napi` 标为 external / 不内联原生 addon

#### C5-I2 `tests/package.spec.ts` 还钉死了 `extendInfo`

- **规格**：§4 第 ⑥ 项只要求更新 `x64ArchFiles` 断言
- **源码**：`tests/package.spec.ts:1059-1065` 把 `build.mac.extendInfo` 钉成当前仅含麦克风说明的对象
- **影响**：只加 `NSAccessibilityUsageDescription` 而不改该断言，`check` 会失败
- **修订要求**：在钉扎清单中补上 `tests/package.spec.ts` 的 `extendInfo` 对象断言，并与 `tests/mac-entitlements.spec.ts` 的用途说明断言一并更新

#### C5-I3 「仅写死 NSAccessibilityUsageDescription」过死

- **规格**：§4、§6.2(4)
- **事实**：Apple tccutil 文档将 Input Monitoring 记为 `ListenEvent`，未列出官方必填 UsageDescription 键。社区实现中，缺少事实上的 `NSInputMonitoringUsageDescription` 时，应用可能不出现在「输入监控」列表
- **影响**：A1 要求键盘采集；若签名应用进不了该列表，OS 键盘采集会静默退回仅应用内监测
- **修订要求**：删除「仅写死 Accessibility」硬禁令。允许将 `NSInputMonitoringUsageDescription` 作为上架保险写入 `extendInfo`，或明确把该键是否必需交给已标注的 macOS TCC 真机门禁裁定，不得在规格里预先禁止

### 11.4 Minor

| 编号 | 说明 | 修订要求 |
| --- | --- | --- |
| **C5-M1** | §6.3 一边说沿用 `tokenizer.ts` 基础切词，一边规定长度 ≥ 2 的汉字串只发 bigram；`tokenizeForFts` 实际同时发 unigram 与 bigram（`tokenizer.ts:47-52`） | 删掉「沿用」措辞，只保留自包含切词/截断算法 |
| **C5-M2** | Windows 披露卡的采集范围、不采集项、应用内监测继续、UIPI 跳过等正文未冻结 | 写死披露卡文案与「暂不开启」后可再开启的状态迁移 |
| **C5-M3** | `os_observer_disclosure_acked` 只写缺省 `false`，未写 `parseSettings` 判定 | 明确按 `=== true` 解析，缺省 `false` |
| **C5-M4** | 挂载发现工具后未点名 `refreshAgentRestrict` | 与现有附件路径对齐（`skills.ts:553-555`），attach 后刷新可见工具集 |

### 11.5 最终裁定

- **Disposition: `REVISE`**
- **是否可进入实施计划：否（补完 `C5-I1`–`C5-I3` 后可再审）**
- **理由**：第四轮大部分意见已按源码关闭，确认保存与技能库门禁仍然成立。§10 的 12/12 自称不成立：观察进程构建入口、`package.spec.ts` 的 `extendInfo` 钉扎、以及 Input Monitoring 的 Info.plist 口径仍未写全。这些是规格补丁，不是架构重写。
- **保持有效的先前裁定**：默认开启且可关；「本地」只指技能库；监测主会话 + OS 级操作 + 子会话；排除自动化与知识库整理槽；A1/A2；放弃独立 SQLite Worker；通道 3 移至二期；开关落在「设置 → 权限」。
- **仍属 `BLOCKED` 的真机发布验收门禁**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证。

---

## 12. 第五轮复审校准与修订闭环

- 校准日期：2026-12-27
- 校准对象：§11 第五轮全部 7 项局部补丁（`C5-I1`–`C5-I3`、`C5-M1`–`C5-M4`），经 Owner 确认后一次性回写规格
- 历史保留：§1–§11 原文完整保留不改写；本节记录核实校准与 7/7 回写映射

### 12.1 核实与校准说明

| 分类 | 编号 | 核实与校准结论 |
| --- | --- | --- |
| 直接采纳（6 项） | `C5-I1`、`C5-I2`、`C5-I3`、`C5-M1`、`C5-M2`、`C5-M3` | 核对 `host-process.ts:209`、`tsdown.config.ts:57-58`、`tests/package.spec.ts:557-558,1058-1065`、`tokenizer.ts:47-52` 全部属实；`C5-I3` 解除「仅写死 `NSAccessibilityUsageDescription`」硬禁令，允许按 macOS TCC 真机门禁裁定是否同步写入 `NSInputMonitoringUsageDescription`；其余 5 项按原要求补齐 |
| 源码校准后采纳（1 项） | `C5-M4` | `knowledge/organizer.ts:775-789` 是在 `createAgent` **之前**调用 `attachAgentTools`（此时 Agent 尚未实例化，无需刷新）；`skills.ts:553-555` 的 `refreshAgentRestrict` 针对已创建 Agent 动态增删附件。规格已写明：`createAgent` 前挂载无需刷新，若后续出现复用已创建 Agent 动态挂卸工具路径则必须同步调用 `refreshAgentRestrict` |

### 12.2 逐项关闭核验表（7/7）

| 编号 | 关闭依据（修订稿章节） | 状态 |
| --- | --- | --- |
| `C5-I1` | §4（8 处钉扎 ①/⑦）、§6.2(1,4)、§9、§11.1(1) 在 `tsdown.config.ts` 登记 `'os-observer/os-observer-worker'` 入口并将 `uiohook-napi` 标为 `external`，在 `tests/package.spec.ts:557-558` 补入口断言 | 关闭 |
| `C5-I2` | §4（8 处钉扎 ⑦）、§6.2(4)、§9、§11.1(1) 明确同步更新 `tests/package.spec.ts:1058-1065` 的 `build.mac.extendInfo` 精确对象断言 | 关闭 |
| `C5-I3` | §4、§6.2(4)、§9 删去「仅写死 `NSAccessibilityUsageDescription`」硬禁令；必写 `NSAccessibilityUsageDescription`，不预禁 `NSInputMonitoringUsageDescription`（最终是否必需由 macOS TCC 真机门禁裁定） | 关闭 |
| `C5-M1` | §4、§6.3(3) 删去「沿用 `tokenizer.ts` 基础切词」矛盾措辞，保留 `index-store.ts` 完全自包含的切词与 64 项 ASCII 优先截断算法 | 关闭 |
| `C5-M2` | §5.2(3)、§6.2(4)、§8.1、§11.1(5) 冻结 Windows 首次披露卡固定文案要点与「暂不开启」折叠后随时重开触发 `ack-os-disclosure` 的状态迁移 | 关闭 |
| `C5-M3` | §4、§5.2(2)、§11.1(1) 明确 `os_observer_disclosure_acked` 在 `parseSettings` 按 `=== true` 严格解析（缺失/非法回落 `false`），`mergeSettings` 仅在 boolean 时覆盖 | 关闭 |
| `C5-M4` | §7.2(1) 明确 `createAgent` 前完成 `attachAgentTools`（无需刷新）；若复用已创建 Agent 动态挂卸工具则同步调用 `refreshAgentRestrict` | 关闭 |

### 12.3 修订后状态

- **状态：`REVISED`（第五轮 7/7 局部补丁全部回写闭环，待复核签核后进入 `writing-plans`）**
- **保持有效的先前裁定**：默认开启且可关；「本地」专指正式技能库；监测主会话 + 上卷子会话 + OS 级操作；排除自动化与知识库整理槽；A1/A2 已确认；放弃独立 SQLite Worker；通道 3 移至二期；开关落在「设置 → 权限」。
- **仍属 `BLOCKED` 的真机发布验收门禁**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（见规格 §11.2）。

---

## 13. 第六轮：独立复核与规格退出签核

- 复核日期：2026-12-27
- 复核对象：[2026-12-27-auto-skill-discovery-meta-skill-design.md](./2026-12-27-auto-skill-discovery-meta-skill-design.md)（含 §12 第五轮 7 项补丁与 live-source 事实回写）及本记录 §11–§12
- 复核方式：派发全新只读 `research` 独立复核子代理，不采信 §12 自称闭环，逐项对照 `dsh-plugin-huaanwork/`、`packages/huaanwork-policy/` 与上游只读 `deepseek-harness/` 源码核验，随后由控制器反证全部 3 项 Minor 意见；未修改业务代码，未运行测试
- 历史保留：§1–§12 原文完整保留不改写
- 本轮结论：**`APPROVED WITH MINOR FIXES`**
- 本轮问题统计：**Critical 0，Important 0，Minor 3（`C6-M1`–`C6-M3`，均不阻断，已全部吸收至实施计划）**

### 13.1 第五轮 7 项补丁独立关闭核验（7/7 关闭）

| 编号 | §12 自称 | 独立复核判定 | 规格锚点与源码依据 |
| --- | --- | --- | --- |
| `C5-I1` | 关闭 | **关闭** | §4（8 处钉扎 ①/⑦）、§6.2(1,4)、§9、§11.1(1) 已登记 `tsdown.config.ts` `'os-observer/os-observer-worker'` 入口、`uiohook-napi` external、`tsconfig*.json` 纳入与 `tests/package.spec.ts:557-558` 断言 |
| `C5-I2` | 关闭 | **关闭** | §4（⑦）、§6.2(4)、§9、§11.1(1) 已同步 `tests/package.spec.ts:1058-1065` `build.mac.extendInfo` 精确对象断言与 `:1071-1078` `x64ArchFiles` 断言 |
| `C5-I3` | 关闭 | **关闭** | §4、§6.2(4)、§9 已彻底删除「仅写死 `NSAccessibilityUsageDescription`」硬禁令；必写 Accessibility、不预禁 `NSInputMonitoringUsageDescription` 并交由 macOS TCC 真机门禁裁定 |
| `C5-M1` | 关闭 | **关闭** | §4、§6.3(3) 已删除「沿用 `tokenizer.ts`」矛盾措辞，保留完全自包含的 NFKC + 汉字 bigram/单字 + 64 项 ASCII 优先截断算法（与 `knowledge/tokenizer.ts:47-55,67-95` 解耦） |
| `C5-M2` | 关闭 | **关闭** | §5.2(3)、§6.2(4)、§8.1、§8.2(2)、§11.1(5) 已冻结 Windows 首次披露卡 4 条文案要点与 `disclosure-required` → 折叠保持应用内监测 → 随时重开触发 `ack-os-disclosure` 状态迁移 |
| `C5-M3` | 关闭 | **关闭** | §4、§5.2(2)、§11.1(1) 已明确 `os_observer_disclosure_acked` 缺省 `false`、`parseSettings` 严格按 `=== true` 解析、`mergeSettings` 仅在 boolean 时覆盖（与 `keep_awake` `!== false` 对照） |
| `C5-M4` | 关闭 | **关闭** | §7.2(1) 对齐 `knowledge/organizer.ts:773-795`（`createAgent` 前挂载无需刷新）与 `skills.ts:550-556`（若复用已创建 Agent 动态挂卸工具则调用 `refreshAgentRestrict`） |

### 13.2 Live-Source 事实回写核验（6/6 属实）

| 回写项 | 规格锚点 | 核验结论与源码依据 |
| --- | --- | --- |
| `TurnEndReasonMap` 正向白名单 | §6.1(4) | **属实。** `deepseek-harness/packages/core/session/src/types.ts:202-233` 仅含 7 种终态（无 `'cancelled'`），改为 `reason.kind === 'completed'` 且本回合（含上卷子会话）无 `agent/error` |
| `utilityProcess.fork` 字符串路径与包根无关解析 | §6.2(1) | **属实。** `host-process.ts:209` 传 `string` 路径；`knowledge/worker-paths.ts:19-49` 提供包根无关定位先例 |
| `tsconfig.json` / `tsconfig.tests.json` 纳入 `src/os-observer/**/*.ts` | §4、§6.2(4)、§9 | **属实。** 两份 tsconfig 均显式枚举 `src/` 子目录，缺项会让独立 Worker 入口脱离 `typecheck` |
| `useModalLayer` 来源 `@deepseek-ai/dsh-client-ui-primitives` | §4、§8.3、§9 | **属实。** `package.json:277` 与 `PluginConfirmDialog.tsx:1,36`、`Settings.tsx:2,491` 核对一致 |
| `scripts/verify-mac-entitlements.ts` 保持只读验证 | §4、§6.2(4)、§9 | **属实。** `verify-mac-entitlements.ts:1-31` 只经 `codesign` 校验 4 项签名键，不硬编码 plist 路径 |
| `THIRD_PARTY_NOTICES.md` 严禁手改与 `libuiohook` LGPL 人工留痕 | §4（⑧） | **属实。** `verify-licenses.mjs:215-248` 仅读 npm manifest，`:465-555` 拒绝手工插入散文；人工留痕落在 PR / 发版评审与验收记录（或扩展生成器） |

### 13.3 新增 Minor 意见与控制器反证（3 项，均不阻断）

| 编号 | 独立复核意见 | 控制器反证与处理 |
| --- | --- | --- |
| **`C6-M1`** | 上游 `session-persistence-jsonl/src/index.ts` 不导出 `projectKey`（位于 `format.ts:225-269`），`SessionPersistence` 也无 `delete()` API；实施计划须明确 `<escaped-discovery-cwd>` 编码实现并加等价性测试 | **采纳并校准事实**：仓内 `src/huaanwork-migration/sessions.ts:99` 已有上游 `projectKey` 逐字实现；实施计划 Task 2 / Task 6 已在 `skill-discovery/session-ids.ts` 维护自包含 `discoveryProjectKey(cwd)`（避免 Host 生产路径反向依赖 migration）并要求在单测中与 `projectKey` 及真实落盘目录做等价性断言 |
| **`C6-M2`** | `limits.ts:18-21` 局部 `Agent.cancel` 类型收窄为 `(reason: { kind: "parent" }) => void`，而 §7.1(3) 使用 `{ kind: 'hook', reason }` | **属实，已落地**：上游 `AgentCancelCause` 支持 `{ kind: 'hook'; reason: string }`，实施计划 Task 2 Step 4 已明确放宽 `limits.ts` 局部 `Agent.cancel` 类型签名 |
| **`C6-M3`** | §7.1(2) 定义了 `admitSkillDiscovery` 礼让 `kb-organize`（`kb-busy`）与用户抢占顺序，未明示当 `skill-discovery` 在跑时 `admitKbOrganize` 是并发还是抢占 | **属实，已落地**：核对 `turn-scheduler.ts:253-267`，`admitKbOrganize` 不检查 `activeSkillDiscovery()`；实施计划 Task 2 Step 4 已明确记录该不对称口径——两后台槽根互斥，名额未满时可并发，名额满时 `admitKbOrganize` 返回 `cap-full` 并在发现槽经 `releaseAndDrain` 释放后由 `reevaluateKbOrganize` 唤醒 |

### 13.4 最终裁定（第六轮独立复核）

- **Disposition: `APPROVED WITH MINOR FIXES`**
- **是否满足规格退出门禁：是。** 第五轮 7/7 局部补丁与全部 6 项 live-source 事实回写均已闭合，零 Critical、零 Important；3 项 Minor（`C6-M1`–`C6-M3`）已全部落入实施计划，不再需要新一轮规格评审循环。
- **保持有效的先前裁定**：默认开启且可关；「本地」专指正式技能库；监测主会话 + 上卷子会话 + OS 级操作；排除自动化与知识库整理槽；A1/A2 已确认；放弃独立 SQLite Worker；通道 3 移至二期；开关落在「设置 → 权限」。
- **仍属 `BLOCKED` 的真机发布验收门禁**：Windows 实机 OS 钩子首次披露/UIPI/安装包验证，以及 macOS 签名产物与 TCC 实机授权体验验证（见规格 §11.2）。
