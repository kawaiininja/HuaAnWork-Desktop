# 自动技能发现 — 校准后修复 brief（2026-12-29）

- 分支 `feat/auto-skill-discovery`，worktree `.claude/worktrees/feat+auto-skill-discovery`
- 评审 HEAD `8dc14524fd6a2911619c378d8bc358df2c215b3f`；**派发 FIX_BASE `767ab5fd04753fc40d9cfd56137b322928d82a9f`**（其上多一个校准 docs 提交，产品/测试代码与评审 HEAD 相同）
- 校准依据：`docs/superpowers/plans/2026-12-29-auto-skill-discovery-meta-skill-code-review.md` **§七**（逐条 verdict + 控制器自证依据）。**精确值以该文档与本文为准，不要凭记忆复述。**
- 原评审 9 Critical 经独立反证后只有 **C1** 站得住 Critical；`C8-5`/`I9`/`I13-3`/`M7-present-as` **整条驳回**，`C4-a`/`C7-2` 定性驳回，`C9` 机制错误。**不要修被驳回的项。**

## 全局规则（所有席必须遵守）

1. **禁止修改 `deepseek-harness/`**（pinned 上游子模块，只读参考）。
2. **禁止手改 `dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md`**；只能经 `corepack yarn workspace dsh-plugin-huaanwork verify:notices` 重生成。本波**不改 Yarn patch**（见 §延期）。
3. **禁止修改 `patches/uiohook-napi@1.5.5.patch`**：`tests/uiohook-patch.spec.ts:104-107` 断言 `diffFiles` 严格等于 `['binding.gyp','libuiohook/src/darwin/input_hook.c']`，新增 patch 文件会直接打红门禁并牵动 LGPL 声明。
4. `styles.css` 是**源**不是生成物（`scripts/gen-huaanwork-styles.ts` 由它生成 `styles.generated.ts`）。改完必须跑 `corepack yarn workspace dsh-plugin-huaanwork gen:styles`，否则 `tests/client-huaanwork/styles-generated.spec.ts:13` 红。
5. 每项修复**必须附正向 + 负向回归单测**。负向测试要能证明"删掉修复就红"（非空洞）。
6. 不要跑全量门禁、不要跑打包、不要启动 GUI/真机探针 —— 控制器统一跑。只跑你自己改到的定向测试文件。
7. 保持既有中文注释风格；只在 WHY 非显然处加注释。不要顺手重构无关代码。
8. 完成后 `git add` 从仓根、只 add 你自己拥有的文件，提交信息用 `fix(skill-discovery): …` / `test(skill-discovery): …`。**不要 push、不要开 PR。**
9. 回报格式：逐项 `ADDRESSED / DEFERRED / BLOCKED` + 真实 commit SHA + 定向测试 pass/fail 计数 + 任何你发现的 brief 错误。**不要声称跑了你没跑的门禁。**

## 文件所有权（严格互斥，越界即冲突）

| 席 | 拥有的文件 |
| --- | --- |
| **A.OS** | `dsh-plugin-huaanwork/src/os-observer/**`、`dsh-plugin-huaanwork/src/electron-runtime.ts`、`dsh-plugin-huaanwork/tests/os-observer/**` |
| **B.UI** | `dsh-plugin-huaanwork/src/client-huaanwork/**`（含 `styles.css`、`styles.generated.ts`）、`dsh-plugin-huaanwork/tests/client-huaanwork/**` |
| **C.CI** | 根 `package.json`、`scripts/expected-root-gate-scripts.json`（根链的手写镜像夹具，必须同步）、`.github/workflows/ci.yml`、`dsh-plugin-huaanwork/package.json`、`dsh-plugin-huaanwork/scripts/verify-packaged-runtime.ts`、`docs/tech-debt.md` |
| **控制器（跨席）** | `dsh-plugin-huaanwork/tests/verify-packaged-runtime.spec.ts`（C2 的手写镜像夹具 + 正负回归；C.CI 无 `tests/**` 所有权）|
| **D.GUARD** | `dsh-plugin-huaanwork/src/mask-secrets.ts`、`dsh-plugin-huaanwork/src/huaanwork-guardrails/skill-discovery-tools.ts`、`dsh-plugin-huaanwork/src/huaanwork-host/routes.ts`、`dsh-plugin-huaanwork/tests/mask-secrets*`、`dsh-plugin-huaanwork/tests/huaanwork-host/routes.spec.ts`、以及 `tests/huaanwork-host/skill-discovery-runner.spec.ts` 中**仅校验器相关用例**（见 D 节） |
| **E.ENGINE** | `dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/{runner,host,collector,index-store,suggestion-store}.ts`、`dsh-plugin-huaanwork/src/huaanwork-host/{sessions,turn-scheduler,settings,writable-root,workspace-state}.ts`、`dsh-plugin-huaanwork/src/huaanwork-host/index.ts`、`dsh-plugin-huaanwork/tests/huaanwork-host/skill-discovery-*.spec.ts`（**除 D 拥有的校验器用例**） |

**D 与 E 的 `runner.spec.ts` 分工**：D 只改 `validateDiscoveryProposal` / `validateDiscoveryStructure` / `validateAcceptSuggestionInput` 相关用例（约 :600-710 区段）；E 只改 runner 行为用例。**E 在 D 完成后才开工**（控制器串行派发），避免同文件冲突。

---

## A.OS 席

### A1（C4-b，Important）纯修饰键 keydown 产生虚假 `os:shortcut:mod+<keycode>`
`src/os-observer/os-observer-worker.ts` `mapShortcut`（约 :88-103）与 `keydown` 处理器（约 :115-127）。
- 在 `keydown` 入口**直接忽略纯修饰键自身事件**：`UiohookKey` 的 `CapsLock:58, Ctrl:29, CtrlRight:3613, Alt:56, AltRight:3640, Shift:42, ShiftRight:54, Meta:3675, MetaRight:3676`（见 `node_modules/uiohook-napi/dist/index.d.ts:54,164-171`）。忽略 = 既不产 shortcut 也不计入 `burstCount`。
- 真机证据：`docs/evidence/auto-skill-discovery/acceptance.md:1122` backbone 逐字含 `"os:shortcut:mod+3675","os:copy"`。修复后单次 Cmd+C 只应产 `os:copy`。
- 回归：正向（Cmd+C → 仅 `os:copy`）、负向（单按 Meta/Ctrl/Alt/Shift/CapsLock → 零事件、零 burst）。**现有 mock `UiohookKey` 只有 Tab/C/V/S/F（`tests/os-observer/os-observer-worker.spec.ts:68`），必须补 Meta 等修饰键常量。**

### A2（C4-a，Minor，同函数顺手）Windows AltGr 字符输入被记成快捷键
- 仅当 `process.platform === 'win32'` 且 `ev.ctrlKey && ev.altKey && !ev.metaKey` 时，**不产任何 shortcut**（含 `os:switch-app`，避免 AltGr+Tab 误判），改走字符脱盲打字突发计数。
- macOS/Linux 行为**保持不变**（Ctrl+Alt+key 是合法组合键）。
- 规格依据：§6.2(2) 第 207 行允许 `os:shortcut:<mod>+<key>`，所以这是**信号质量**修复，不是"字符脱盲违规"修复。注释要写清这个区别。
- 回归：win32 AltGr+`@` 键码 → 计入 burst 不产 shortcut；darwin Ctrl+Alt+C → 行为不变。

### A3（C2，Important）打字突发跨窗归因错位
`os-observer-worker.ts`：`burstCount` 累加时不查窗，`flushTypingBurst`（:74-87）→ `emitAction`（:36-71）才 `probe.query()`（:43），此时焦点可能已切走。
- 在 `burstCount === 0` 的**起点捕获一次窗口快照**；若快照为 `unavailable` / `uipi-skipped` / `pid === selfPid` / 命中敏感黑名单，则**整段抑制不计数**（符合规格 §6.2(3) 捕获侧即刻丢弃）。
- flush 统一使用**捕获的快照**，绝不以新焦点窗口补归因。
- **注意**：`emitAction` 内含 `consecutiveProbeUnavailable` / `reportProbeHealth` 健康计数语义。起点快照**不要**重复驱动健康计数（否则 probe-health 语义被改变）。抽一个只读快照的辅助函数，或给 `emitAction` 加可选预取快照参数并保持健康计数只在原路径更新。
- 回归：敏感窗起点 → 整段零事件；普通窗起点后切窗 → 突发仍归原窗；起点 unavailable → 零事件且不污染健康计数。

### A4（C3-1，Important）`queryAx` 空标题未 fail-closed
`src/os-observer/foreground-window.ts` `queryAx`（约 :252-305）：`let title = ''` 后即使 `AXTitle` 失败或 `CFStringGetCString` 返回 false 仍 `return {kind:'ok',pid,appName,title:''}`；`:368 if (axResult.kind==='ok') return axResult` 使回退路径的空标题 fail-closed（:346）永不生效。
- 主路径要求**非空 title**，否则 fail-closed（返回 `unavailable`，与 CG 回退 :346 口径一致）。
- **必须有意更新既有契约**：`tests/os-observer/os-observer.spec.ts:822-831` 两处显式断言 `{kind:'ok',…,title:''}`。改为断言 fail-closed，并在注释写明这是隐私不变量收紧（文件头 :14-15 自述全局 fail-closed）。
- 顺带：`queryAx` 的 `appName` 回落 `'unknown'`（:277-282、:325）也应 fail-closed（Win32 侧已正确 fail-closed，不要改 Win32）。
- 回归：AXTitle 失败 / 非 CFString / 超长标题 → `unavailable`；正常标题 → ok。

### A5（C3-3，Important，规格 §6.2(3) 契约违规）敏感应用黑名单漏本地化与带版本号
`src/os-observer/sanitizer.ts:20-35` `SENSITIVE_APP_NAMES` 为纯英文精确集合。实证漏网：`密码`、`钥匙串访问`、`凭据管理器`、`1Password 7`、`1Password 8`、`Bitwarden Desktop`、`Enpass`、`LockApp`、`LogonUI`。
- 扩展覆盖：简/繁中文系统敏感应用（`密码`/`密碼`、`钥匙串访问`/`鑰匙圈存取`、`凭据管理器`/`認證管理員`）、Windows 锁屏/登录（`lockapp`、`logonui`）、密码管理器**前缀/带版本号**匹配（`1password 7`/`1password 8`、`keepass 2`、`bitwarden desktop`、`enpass`、`keeper`、`nordpass`、`roboform`）。
- 匹配仍按**原始规范化显示名**（`normalizeOsAppName` 后），不要改成按派生 `app-<12hex>` 匹配 —— 派生 id 不可逆。`sanitizer.ts:139-140` 注释已说明此口径，保持。
- **不要误改已覆盖项**：`credentialuibroker`、`consent`/`consent.exe`、`keychain access`、`passwords`、`huaanwork` 已在集合内。
- 标题正则 `SENSITIVE_TITLE_RE`（:38-39）可补 `隱私|無痕|—\s*private\b` 等繁体/变体，但**保持无 `$` 锚**（任意位置匹配是有意设计）。
- 回归：上述每个漏网名 → 丢弃；已覆盖名 → 仍丢弃（防回归）；普通应用（`文本编辑`、`Google Chrome for Testing`、`CotEditor`）→ 仍放行（防过度拦截）。

### A6（M5，Minor）超长纯 ASCII 应用名 `app:<slug>` 被 sanitizer 拒收
`src/os-observer/app-id.ts:26-28` 纯 ASCII 返回无上限 slug，但 `sanitizer.ts:83` 限 `/^app:[a-z0-9._-]{1,64}$/u` → >64 字符名的 `app:` 动作被拒而 `os:click` 仍入库。
- 让 `deriveOsAppId` 对超长 slug **截断到 ≤64** 或改走 `app-<12hex>`，两侧口径一致。
- 回归：65+ 字符 ASCII 名 → `app:` 动作被接受且与 `os:` 动作 appId 一致。

### A7（I4，Minor）stopFn 无意义 flush + macOS AX 无消息超时
- `os-observer-worker.ts:156-161`：`stopFn` **只清 `burstTimer`/`burstCount`，不调 `flushTypingBurst`**（下一行 `sanitizer.dispose()` 本就丢弃缓冲）。
- `foreground-window.ts` `createDarwinProbe`：绑定并调用 `AXUIElementSetMessagingTimeout`（建议 0.2 s），避免前台应用无响应时默认长超时击穿 150 ms 停机预算。
- **注意**：全仓**无 SIGKILL**（supervisor 只有 `child.kill()` → SIGTERM），原评审"触发 SIGKILL"是误报，注释/提交信息不要沿用该说法。
- 回归：stop 时零 probe.query；既有 worker stop 顺序断言 `['uIOhook.stop','exit:0']` 保持绿。

### A8（I5，Minor）停机超时丢 crashTimestamps 复位 + host 误报 unsupported
- `src/os-observer/supervisor.ts:469-484`：把 disable 分支的 `crashTimestamps = []` 放进 `finally`，使停机超时 reject 时也复位。
- **不要动 gate 分支**：`:480 applyGateBlock` 已在停机前执行，原评审"门禁被跳过"是误报（`os-observer.spec.ts:2196-2201` 已断言 reject 后仍 `permission-required`）。
- host 侧误报由 **E 席**修（`skill-discovery/host.ts` catch 回落 `getStatus()`），A 席不要改该文件。
- 回归：停机超时后 crashTimestamps 已清；gate 状态保持既有断言。

### A9（I3，Minor）`syncOsObserverState` 缺 quitting 守卫
`src/electron-runtime.ts:1031-1033`：入口加 `if (this.quitting) return Promise.resolve(this.osObserverSupervisor.getStatus())`。
- 属廉价防御（生产场景不可达：`prepareToQuit` 时 Host 已 dispose 且同 tick `app.exit`），注释写明是防御性而非修复可达缺陷。

### A10（I17-2，Minor）worker 测试只覆盖 click
`tests/os-observer/os-observer-worker.spec.ts` 全文只 `handlers.get('click')`（:171,:214）。
- 补齐 keydown / 快捷键映射 / 1200 ms 打字突发分桶（short<8 / medium<32 / long≥32）/ ≥12 px drag / wheel 节流的 worker 层单测。这些是 A1/A2/A3 回归的载体。

### A11（I17-3 部分，Minor）实钟竞态去抖
`tests/os-observer/os-observer.spec.ts:2746-2755`：5 ms vs 25 ms 实钟竞态在事件循环停顿 >25 ms 时会假红。改用 `vi.useFakeTimers()` + 显式推进，或显式 Deferred gate。**不要削弱断言语义**（仍须证明停机预算内未结算）。

### A12（I2，Minor，可选）CG 回退盲跳非 0 层
`foreground-window.ts:307-360`：在落到首个 layer-0 窗口前，检查前置高层窗口 owner 是否命中敏感/安全应用（`securityagent`、`loginwindow`、密码管理器等），命中即 fail-closed `unavailable`。
- **不要加 `kCGWindowListExcludeDesktopElements`**：桌面/壁纸层为**负值**，已被 `layer !== 0` 排除，原评审该子项是误报。
- 若判断改动风险高于收益，可 DEFER 并说明理由。

---

## B.UI 席

### B1（I15，Important）`.btn-dark:disabled` / `.filter-tab:disabled` 无禁用样式
`src/client-huaanwork/styles.css:1825-1834`（`.filter-tab`）、`:1842-1852`（`.btn-dark`）均 `cursor:pointer` 且无 `:disabled`。既有 `.btn:disabled`(1254)、`.skill-card-actions button:disabled`(2075) 不覆盖这两个类。
- 加 `.btn-dark:disabled, .filter-tab:disabled { opacity: .5; cursor: default; }`（与既有禁用样式口径一致）。
- 按钮用**真 `disabled` 属性**（`SkillSuggestionCard.tsx:131/134/138/141`、`SkillEditorModal.tsx:232/235`），不是 aria-disabled → CSS 修复有效。
- **改完必须跑 `corepack yarn workspace dsh-plugin-huaanwork gen:styles`**，并把 `styles.generated.ts` 一起提交。

### B2（I16-4，Important）披露卡折叠态卸载即失 + 清空/重置未接断连禁用
- `SkillsView.tsx:150` `disclosureCollapsed` 是组件内 state，而 `App.tsx:5415` 是 `view === "skills" ? <SkillsView/> : …` 条件渲染 → 每次切回技能页重弹披露卡。**把 `disclosureCollapsed` 提升到 `App.tsx`** 并经 props 下传（保持 Windows `disclosure-required` 语义不变）。
- `SkillsView.tsx:810` 「一键清空」**完全没有 disabled**；`:748` 「重置过滤状态」只有 `disabled={filterResetBusy}`。二者均须接入 `suggestionsUnavailable`；且 **0 条待确认时「一键清空」不得打开确认框**（`:1094` 当前会渲染「全部 0 条」）。
- 修复安全性：`buttonWithText`(spec:269) 不过滤 disabled，spec:934（0 条）与 spec:1127（2 条）不会因新增 disabled 而红 —— 但仍须实跑确认。

### B3（I14，Minor）macOS 显示 Windows 专用 UIPI/UAC 文案
`Settings.tsx:1363-1364`、`SkillsView.tsx:802-803` 只判 `state === "active"`，无 platform 闸门（`supervisor.ts:279` active 与平台无关）。
- 加 `platform === "win32"` 门控。补 macOS 负向断言（darwin-active 夹具 spec:917/963 不断言 UIPI，加门控不破测）。

### B4（I16-1，Minor）草稿生命周期不刷新候选
`App.tsx:2911/2925/2930`（`skill/confirm|success|notice`）、`:2809/2887/2895`（`agent/*`）不刷新 `skillSuggestions`，导致 `activeDraftSessionIds` 滞后。
- 在草稿终/始事件触发 `refreshSkillSuggestions()`。
- **注意**：常规通道 `skill-suggestion/changed` 已存在（`App.tsx:2843-2849` ← host `:167-176`），原评审"永久抑制"夸大（WS ready `App.tsx:2571` 或任何后续候选变更即恢复）。不要重复造刷新通道。

### B5（I16-2，Minor）两处真实无守卫的 RPC
- **已有守卫，不要动**：`App.tsx:1830-1836` 已有 `suggestionListSeqRef` 单调守卫；`Settings.tsx:665/669/677` 已有 `cancelled` 守卫且挂载 effect(583) 只跑一次。原评审"list 缺序号守卫 / 两个并发 settings.get 回退 UI"是误报。
- 真实缺口仅 `Settings.tsx:650-661 loadSkillDiscoveryInfo` 与 `SkillsView.tsx:253 loadLocalSuggestions`：补单调 seq + 卸载取消。

### B6（I16-3，Minor）乐观 overlay 第三态永久遮蔽
`SkillsView.tsx:188-197` 要求 state+platform+detail **三者全等**才 delete overlay；`supervisor.ts:293` active→degraded 真实存在 → 旧乐观值长期残留。
- **保留收敛判定，另加"基线相对迁移"判定**：在建立乐观覆盖时捕获当时的真实 state 作为基线；真实源仍等于基线说明它还没追上（保留覆盖），真实源已不等于基线说明它迁移到了第三态（清除覆盖）。
- **不要按字面"任何不同值即清除"实现**：那会在宿主列表仍停在 `disclosure-required` 时把 ack 后的乐观值抹掉，**回归 ack 流程**。（本条原措辞有害，由 B.UI 席指出并于 2026-12-29 修正。）

### B7（I16-5，Minor）fieldErrors 覆盖 / 成功卡与建议卡叠层 / 已忽略计数口径
- `SkillEditorModal.tsx:46` `mapped[item.field] = item.message` 同字段多条被最后一条覆盖 → 用 `；` 拼接。
- `App.tsx:5578`（建议卡）与 `:5598`（成功卡）互不排斥 → 二者互斥展示。**注意**：停靠卡用 `.find()`(:2024) 只取一条，原评审"≥2 条建议卡叠加"不成立，实际是成功卡 + 下一张建议卡。
- **不要改"切会话清 suggestionSuccess"**：`App.tsx:5598` 渲染门已要求 `suggestionSuccess.sessionId === activeChat.sessionId`，无可见泄漏，原评审该子项近乎误报。
- 「当前已忽略 N 项」(`SkillsView.tsx:806`) 只计 `suggestionSuppressedCount`（永久抑制），而「重置过滤状态」同时清 cooldowns → 口径不一。明确区分/统计冷却与永久抑制（文案或计数二选一，保持与重置范围一致）。

### B8（M8，Minor）UI 细节
- `SkillSuggestionCard.tsx:88` `<li key={step}>` 重复步骤文本 key 冲突 → 用 index 复合 key；`:42` `split(/\r?\n/)` 末尾单个换行多算 1 行（`:109` 展示）→ 去掉末尾空行。
- `Settings.tsx:650-661` 丢弃 `stateCorrupt` → 展示可操作告警（`SkillsView.tsx:165/742` 已有先例）。
- `SkillsView.tsx:67-82 osObserverStatusText` 不含 `osStatus.detail` → 补（`Settings.tsx:1319` 已展示 detail）。
- `App.tsx:5261` 侧栏角标 `aria-hidden="true"`：**根因是按钮 `aria-label="技能中心"`(:5256) 覆盖子内容**，只删 aria-hidden 不会让角标被朗读 → 须改 aria-label 使角标计数可被读屏器获知。
- `styles.css`：`.skill-suggestion-body pre`(6233) **已有** `overflow-wrap:anywhere`(6239)，缺的是 header strong(6188)/summary(6217)/evidence(6228) → 补这三处。成功卡标题琥珀色：`2033-2037 .skill-success-card .ttl{color:var(--approval)}`，dock 覆盖 `6268-6273` 只改背景/边框未复位 color → 复位为成功语义色。
- 改完跑 `gen:styles`。

---

## C.CI 席

### C1（I17-1，Important，本席唯一合并阻断）policy 包测试与类型检查不进任何 CI 门禁
控制器自跑核实：根 `package.json` `check` 链**无** `@huaanwork/policy`，`typecheck` 同样无；`.github/workflows/ci.yml:113` 只跑 `yarn check`；根 `test` 含 policy 但**无任何 CI job 调用它**。本分支新增 `packages/huaanwork-policy/src/decide.ts:165-169` 两个 `skill_discovery_*` 放行分支 + `decide.test.ts:394` 覆盖，CI 从不执行。
- 该包已有 `check` 脚本 = `yarn test && yarn typecheck`（控制器已核）。
- 在根 `check` 链中加入 `yarn workspace @huaanwork/policy check`，在根 `typecheck` 链中加入 `yarn workspace @huaanwork/policy typecheck`，位置与既有 workspace 条目风格一致。
- 控制器实跑基线：`corepack yarn workspace @huaanwork/policy test` → **71 tests / 69 pass / 2 skipped / 0 fail**，exit 0。接入后须保持。
- **不要改 ci.yml 的 job 结构**（除非接入根 check 后仍不覆盖，那时说明理由）。

### C2（I7，Minor）打包校验漏 uiohook-napi 原生产物
`dsh-plugin-huaanwork/scripts/verify-packaged-runtime.ts`：
- Windows：`REQUIRED_WINDOWS_X64_NODE_PTY_ENTRIES`(:198-204) 与 win32 分支(:815-819) 只有 rg.exe + 4 个 node-pty → 补 `node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node` 物理存在性。
- 单架构 macOS：非 universal 分支(:807-824) 只加 `posixFsExtEntry` → 补 `darwin-<arch>/uiohook-napi.node` 存在性，并让 `FORBIDDEN_MACOS_UNIVERSAL_ENTRIES`（禁 `build/Release/uiohook_napi.node` 遮蔽）在单架构也生效（当前 `:839 arch===4` 才跑）。
- **不要改 `check:mac-package:platform` 的 spec 列表**：原评审"漏 `prepare-uiohook-native.spec.ts`/`uiohook-patch.spec.ts` 是门禁缺口"是**误报** —— 二者已被 ubuntu `yarn check` → plugin `test` 的 `vitest.config.ts:12 include:['tests/**/*.spec.ts']` 覆盖。
- **不要跑打包**（控制器统一跑）。只改校验代码 + 相应单测。

### C3（M1，Minor）tech-debt 路径错误
`docs/tech-debt.md:45` Files 列误写 `dsh-plugin-huaanwork/patches/uiohook-napi@1.5.5.patch`；实际在**仓库根** `patches/uiohook-napi@1.5.5.patch`（`dsh-plugin-huaanwork/patches/` 不存在）。同行正文路径是对的，只改 Files 列。

### C4（延期项登记，docs）在 `docs/tech-debt.md` 追加本波校准后**延期**项（见下方 §延期清单），每项写明：真实文件行号、触发条件、为何延期、以及"不是误报就是规格要求"的区分。**不要删改既有第 45-49 行的 skill-discovery 条目语义**，只追加。

---

## D.GUARD 席

### D1（C6，Important）`mask-secrets.ts` 多处全明文绕过
控制器用**真实模块**实证（全部 UNCHANGED 全明文）：
- `sk-proj-A1b2…_T3st`、`sk-ant-api03-A1b2…_9QxWvA`（含连字符/下划线的现代前缀 key）
- `postgres://admin:s3cr3t@10.0.0.5:5432，然后`、`` `redis://:pass@10.0.0.5:6379` ``
- `{"密码": "s3cr3t"}`、`{"Cookie": "abc123"}`、`{"Set-Cookie": "sid=zzzTOPSECRETzzz"}`

修复要求：
1. **`sk-` 规则**（:29 `/\bsk-[A-Za-z0-9]{12,}/gu`）扩展为含 `-`/`_`；并修兜底 `:30 /\b[a-zA-Z0-9]{32,}\b/gu` 在 token 含 `_`（word char 无尾 `\b`）或被连字符切成 <32 段时同样失效的问题。
2. **DSN/URL 字符类**：`NON_HTTP_DSN`(:10-11) 与 `WEB_URL`(:6) 的 `[^\s<>"']+` 会吞入中文标点/反引号，落到**端口**上使 `new URL` 抛错 → `:46-47 catch { return raw }` 返回全明文。排除反引号/`[]`/全角标点，**并且**在 `maskUrl` 异常分支用正则兜底遮蔽 `://[^/\s@]+@` 与敏感 query，**绝不 return raw**。
3. **中文引号键**：`:13 CN_NAMED_SECRET` 要求标签后紧跟 `\s*[：:=]`，引号键断开 → 补 `{"密码": "…"}` 形态；`QUOTED_NAMED_SECRET` 字段名纯英文 → 补中文字段名。
4. **Cookie**：把 `(?:set[_-])?cookie` 纳入 `SECRET_FIELD_NAME`，覆盖不透明值（`{"Cookie":"abc123"}`）。
5. **未引号键 + 引号值**：`password="my secret pass"` 当前只部分脱敏（`password=**** secret pass"`）→ 覆盖整个引号值。
6. **截断 PEM**：当前每行 ≥32 alnum 段仍被打码、密钥不可重建（低危）；可补截断头遮蔽，但**必须防止嵌套 `-----BEGIN` 回溯**（ReDoS）。若判断风险高于收益可 DEFER 并说明。

**不要修的误报**：
- "密码含 `@` 会 throw" —— 实测 `postgres://admin:p@ssw0rd@10.0.0.5:5432/db` → `postgres://****:****@…` **已正确脱敏**（WHATWG URL 按最后一个 `@` 切 userinfo）。
- `{"Cookie": "session=secret"}` —— 内层 `session=` 已被 NAMED_SECRET 命中，密钥已脱敏（仅吃掉右引号，可顺手修但不要当成泄漏）。

**数据路径（写注释/提交信息时不要夸大）**：maskSecrets 作用于用户聊天原文（`collector.ts:482` → `index-store.ts:100`）、子会话 prompt（`collector.ts:196`）、OS 标题（`sanitizer.ts:72`、`collector.ts:669/682`）→ 本机 `0o600` observations.json → 模型端点（公网需 `allow_network`）。**不作用于模型提案 body/description/whenToUse**（`runner.ts:426-430`，这是正确的，脱敏会毁掉技能）。
- 回归：上述每个实证串 → 遮蔽后不含原密钥子串；**并附防过度脱敏负向测试**（普通中文句子、普通 URL、普通标识符不得被误打码）。

### D2（C7-1，Important）`scripts/` 结构禁令前缀绕过 —— **原评审修复方案有害，不要照抄**
`src/huaanwork-guardrails/skill-discovery-tools.ts:27-31` `STRUCTURE_FORBIDDEN_RE` 的 `/(?:^|[\s`'"])scripts\//iu` 漏拦 `./scripts/evil.sh`、`../scripts/evil.sh`、`foo/scripts/x.py`、`[run](scripts/x.sh)`、`scripts\evil.ps1`。
- **禁止**把 `/`、`(` 加进前缀字符类：那会连带拦 `https://example.com/scripts/x.js` 文档链接，违反规格 §7.3 第 395 行明令"不得一刀切拦文档链接"与 `tests/huaanwork-host/skill-discovery-runner.spec.ts:645` 契约（`validateDiscoveryStructure('普通正文 https://docs.example.com/a')` 必须 `toEqual([])`）。
- **改用**：先把 http(s) URL 从待测文本剥掉，再测 `scripts[/\\]`（覆盖正/反斜杠）。这样相对路径、markdown 链接、Windows 反斜杠全拦，而文档 URL 放行。
- 回归：上述 5 个绕过串全拦；`https://example.com/scripts/x.js`、`https://docs.example.com/a` 放行；裸 `scripts/`、`` `scripts/x.sh` `` 仍拦。

### D3（C7-3，Important）description/whenToUse 未扫 —— **必须窄化，否则打红合法契约**
`:70-73` 只扫 `input.body`；description/whenToUse 原样进 SKILL.md frontmatter（`skills-host.ts:400-403` → `packages/huaanwork-skill-format/src/markdown.ts:98-99`，无转义）。
- **只对 description/whenToUse 追加结构禁令**（`validateDiscoveryStructure`：scripts/、mcpServers、mcp__）。
- **外联禁令（`MODEL_EGRESS_FORBIDDEN_RE`）仍只扫 body**：`runner.spec.ts:693-699` 断言 `whenToUse:'当用户要 bash -c 排障时'` → `toEqual([])`，这是**合法触发场景描述**，全量套用会打红。
- 回归：description/whenToUse 携带 `scripts/x.sh` 或 `mcp__a__b` → 报错；携带 `bash -c` 的合法 whenToUse → 仍 `[]`（既有契约保持绿）。

### D4（C7-2，**驳回，不要修**）pwsh/iwr/irm/短参/复合参数
规格 §7.3 第 395 行**冻结的正则清单与代码逐条一致**。且 `powershell -EncodedCommand` 已被 `-enc` 大小写不敏感子串拦、`bash -lc "curl…"` 已被 curl 规则拦。扩清单属**修改冻结规格**，需 owner 裁定 → 本波不动，由 C 席登记延期。

### D5（I10-a，Minor）CRLF 归一
`skill-discovery-tools.ts:93` `override.content === proposal.body` 对 CRLF/LF 敏感 → Windows `<textarea>` 归一换行后仅改名也会误入宽松支（64 KiB、跳过外联黑名单/whenToUse 必填/summarySteps）。
- 比较前两侧统一 `\r\n`→`\n`。
- 注意真实损失有限（正文入库前已过完整校验且内容未变），不要夸大成安全洞。

### D6（I10-b，Important）`POST /accept` override 运行时校验缺失
`src/huaanwork-host/routes.ts:1119` `body.override as SkillInput | undefined` 纯断言。实测：
- `SKILL_NAME_RE.test(undefined) === true`（RegExp 强转 `"undefined"`）；仅缺 name 仍被 description 必填拦住，但 `{description, content}` 缺 name 会放行 → `path.join(root, undefined)` TypeError。
- 数字型 `content` → `input.content?.trim is not a function`。
- 二者被 `errorRoute('store-error')`(:290) 包成 **HTTP 500，不是 Host 崩溃**（提交信息不要写"崩溃"）。
- 修：在 routes 入口严格校验 `body.override` 的**白名单字段 + 类型**（name/description/whenToUse/content 必须 string，拒绝未知字段），非法即 400 结构化错误。并在 `validateSkillFields`（`skills-host.ts:228-236`，**E 席拥有该文件，不要改**）之外于本席可改处补 `typeof` 守卫 —— 若守卫必须落在 `skills-host.ts`，**在回报里标 CROSS-SEAM 交控制器/E 席处理，不要越界改文件**。
- 回归：缺 name / 数字 content / 未知字段 → 400 且无未捕获 TypeError；合法 override → 保持既有绿。

### D7（I12-c，Minor）`requireSkillDiscoveryHost()` 应返 503
`skill-discovery/host.ts:136-139` 抛普通 Error → `route-errors.ts:34` 变 400 `store-error`，与 `routes.ts:280-285 requireAgentPackageHost` 的 503 `runtime-unavailable` 先例不一致。
- **host.ts 由 E 席拥有**：本席只在 `routes.ts` 侧能改的范围内处理；若必须改 host.ts，标 **CROSS-SEAM** 交 E 席（E 节已列 E12）。

### D8（M2，Minor）`settings.set` 热触发白名单漏平铺字段
`routes.ts:757-762`（**不是原评审写的 575-583**）键白名单漏兼容平铺字段 `base_url`/`model`；`settings.ts:334-357` 扁平写会改激活条目端点却不触发 `onSettingsChanged`。
- 补白名单。客户端无扁平写路径，属兼容 API 面 Nit。
- 与 E 席的 C5-2（`onSettingsChanged` 取消在途槽）互补：本席只补键，E 席改取消逻辑。

### D9 `runner.spec.ts` 用例所有权
本席**只**改 `validateDiscoveryProposal` / `validateDiscoveryStructure` / `validateAcceptSuggestionInput` 相关用例（约 :600-710）。**不要动 runner 行为用例**（E 席拥有）。新增校验器用例优先放本区段或新建 `tests/huaanwork-guardrails/skill-discovery-tools.spec.ts`（若新建，确认被 vitest include 覆盖）。

---

## E.ENGINE 席（**D 完成后才开工**）

### E1（C1，**唯一 Critical**）递归删项目级目录会清空用户聊天历史
`src/huaanwork-host/skill-discovery/runner.ts:163` `sessionLogDir = join(deps.dshHome,'sessions',discoveryProjectKey(discoveryRoot))` 是**项目级**目录；`:214` 与 `:338` 对它 `rm(recursive:true,force:true)`。
- 控制器实测：39 个中文字符的数据目录即让 `workspace`/`workspace-sessions`/`workspace-knowledge`/`workspace-skill-discovery` 四个根因 `discoveryProjectKey` 的 **251 字符截断**碰撞为同一 key（`session-ids.ts:31`），于是递归删除会清空默认根下全部聊天历史。数据目录用户可选（`desktop-data-directory.ts:243-249`）。
- 修：先 `resolve(discoveryRoot)`；**只递归删除槽自身会话子目录** `join(sessionLogDir, SKILL_DISCOVERY_SESSION_ID)`（与上游 `sessionDir()` 一致；`encodeSegment('huaanwork-skill-discovery-slot')` 逐字不变，控制器已核）；随后可选**非递归** `rmdir(sessionLogDir).catch(()=>undefined)` 清空父目录。保持 O(1)，绝不波及同目录其他会话。
- 两处（:214 运行前、:338 finally）都要改。注释"定向删除本槽会话日志目录"当前与实现不符，修完才成立。
- **既有测试夹具需同步**：`tests/huaanwork-host/skill-discovery-runner.spec.ts` 的 stale 文件写在 `sessionLogDir` **顶层**（:346 `stale-before-run.jsonl`、:1090、:2058 `run-1-session.jsonl`），上游实际只会写在会话子目录里 → 把这些夹具移进 `join(sessionLogDir, SKILL_DISCOVERY_SESSION_ID)`，保持断言语义（`existsSync(sessionLogDir)===false` 在父目录空时仍成立）。涉及约 :346/:494/:1085-1090/:1175/:1819/:1937/:2033/:2057-2095/:2260/:2319-2320。**逐处分诊，不要 replace_all**（:2320 断言 runner 源码含 `discoveryProjectKey(discoveryRoot)`，改后仍须成立）。
- 新增回归：**构造碰撞夹具**（长中文 profileDir 使四个根 key 相同），在 `workspace` 根目录放用户会话哨兵文件，跑一轮发现 → 哨兵**必须存活**，槽自身日志被清。这是本项的核心负向测试。

### E2（C5-1，Important）`selectDiscoveryModel` 选中空 model 占位条目烧配额
`runner.ts:106-127`；`settings.ts:78-84 DEFAULT_ENTRY{id:'default',base_url:'http://127.0.0.1:11434/v1',model:''}`。`firstLan`(:113) 会优选这个死条目，`:259 consumeDailyQuota` 在 `:270 followup` 之前 → 扣配额后失败，只记 5 分钟退避，**无回退到有效云端条目**，违反规格 §6.4(4)"模型配置无效应跳过不扣配额"。
- 修：候选条目须 `m.model.trim().length > 0` 且 `base_url` 为合法 `http(s):` URL（参照 `knowledge/organizer.ts:467` 先例）。
- **两处原评审子项已驳回，不要据此改**：① "几秒烧光 5 次"——`index-store.ts:537` 退避门 + `:589` 5 分钟 → 实际约 25 分钟；② "main-session endpointTier undefined 落公网"——`index-store.ts:573-578` 对 main-session **恒赋** `'local-lan'|'remote'`，不可达。
- 修复安全性：`runner.spec.ts:228-252` 四个 fixture 的 model 均非空，加过滤不破测。
- 回归：`[default(model:''), cloud(remote)]` + os-activity 簇 → 选中 cloud 而非 default；全为空 model → 返回 undefined 且**零配额扣减**。

### E3（C5-2，Important）运行中改 base_url / allow_network 可把 local-lan 轨迹外发公网
`model.ts:299` 每次 `stream()` 都 `readHuaanworkSettingsSync`，`:301 resolveSessionModel` 只按 id 取条目不钉 base_url；`host.ts:380-387` 仅 `skill_discovery_enabled true→false` 才 `onDisabled()`。违反规格 §10(4)。
- 修：`onSettingsChanged` 在**模型列表 / active_model_id / base_url / model / allow_network** 变更时 `runner.cancelActive('preempt')` 并重评。用 `'preempt'` 而非 `'disabled'`：按 runner 头部不变量 4，preempt **不写持久冷却**。
- 与 D8（routes 白名单补平铺键）互补。
- 回归：local-lan 簇 step1 完成后改该条目 base_url 为公网 → 在途槽被取消、**零外发**、零持久冷却。

### E4（C8-1，Important）写盘后取消留孤儿卡 + skip 冷却违反不变量 4
- `runner.ts:463-468`：`putProposal` 已落盘 `items/<uuid>.json`，写后复核 `!canToolWriteNow(cluster)` 只返回 fieldErrors **不删文件** → 重启/下次 `GET /list` 孤儿卡复现。补**写后取消回滚删除**（或在 `suggestion-store.ts:507-529 putProposal` 写锁内接受 `shouldCommit` 门控）。
- `runner.ts:488-493 submitSkip`：`await recordModelSkip(...)` 后**无二次复核** → 锁等待期被抢占仍落 7 天冷却，**直接违反 runner 头部不变量 4「preempt/disabled/dispose 不写持久冷却」**。补 await 后复核。
- 既有 `runner.spec.ts:2540-2574` 正是该场景，断言 0 通知/0 冷却/0 退避但**不要求删盘** → 补删不破测。
- 原评审引用 `:482` 实为 `throw err`，真实位置 :463-468。
- 回归：写盘窗口内热关/抢占 → 文件被删、`listPending` 为空；skip 锁等待期被抢占 → **零冷却**。

### E5（C8-2，Minor）单轮单决策闩应覆盖 propose + skip
上游 `tool-calls.ts:88-99` 循环内 `concluded ||=` **无 break**，`agent.ts:551-555` 回合结束后才判 concluded；`tools/src/index.ts:1313` 默认 `exclusive`（emitTool 未声明 isConcurrencySafe）→ 是**顺序两棒**不是并发（原评审"concurrently"措辞不准）。`runner.ts:404-405` 去重只覆盖 propose↔propose。
- 修：统一单次决策闩覆盖 `propose` + `skip`（先到先得，后到者幂等返回首个结果）。
- 危害有限（pending 卡仍有效，只多一条被 pendingFingerprint 覆盖的冷却），按 Minor 处理。

### E6（C8-3，Important）无 emit 空转立即重排队烧日配额
`runner.ts:297-298` 无错无拒绝即 `clearTransientBackoff` → `:345 releaseSlot` → `index.ts:520 releaseAndDrain` → `sessions.ts:1465 reevaluateSkillDiscovery` → `collector.ts:459` 同簇无冷却/无 pending/退避已清 → 立即重排队。纯文本答复（`agent.ts:550 toolCalls.length===0→completed`）不产 error，路径真实。
- 修：新增 `settledByEmit` 标记；**未提交任何决策就正常结束**时记 5 分钟进程内退避（`noteTransientFailure`），不要 `clearTransientBackoff`。
- **"几秒烧光"夸大**：每轮一次真实推理 + `:159 hasDailyQuota` 硬闸 5 次/日。注释/提交信息不要沿用该说法。
- 回归：模型纯文本答复 → 记退避、不立即重排队；正常 emit → 仍清退避（既有行为保持）。

### E7（C8-4，Important）删会话不取消在途/排队簇
`collector.ts:759-797 onSessionRemoved` 不取消 runner；墓碑（`:556/:558`）只拦采集不管在途写 → 已删会话的 `sampleTitles`/`contributingSessionIds` 仍可能落新卡。
- 修：新增 `runner.cancelForSession(sessionId)`（取消在途 + 清排队中关联簇），并让 `getCurrentClusterPrompt` 在 `samples.length === 0` 时返回 `undefined`。
- **"持续烧配额"夸大**：`index-store.ts:597 removeSession` 后该簇不再达标，只有已快照的排队项各再跑一次。
- 回归：删会话后在途槽被取消、零新卡含已删 sessionId/sampleTitles。

### E8（I8，Important 规格一致性）`STRUCTURED_LINE_RE` 丢 `\s+`
`index-store.ts:34` `/^\s*(?:[-*+]|\d+[.)]|#{1,6}\s+|\|.*\|)\s*/mu`；规格第 **260** 行冻结式为 `/^\s*(?:[-*+]|\d+[.)])\s+/m`（列表标记后**强制空格**）。实测 `**加粗**`/`-foo`/`+1`/`1.5` 全 true。
- 修：`/^\s*(?:(?:[-*+]|\d+[.)]|#{1,6})\s+|\|.*\|)/mu` + 负向单测。
- 既有夹具兼容（`collector.spec.ts:842` 用 `- 甲\n- 乙`、`index.spec.ts:290` 用 `1. 第一步`，均带空格）。
- **"自动绕过质量门"夸大**：`computeClusterSimilarity:211-212` 对无工具结构化单元仍要求 Jaccard ≥0.60；`meetsOsQualityGate:237-242` **根本不读** `hasStructuredConstraints`。按规格一致性修，不要夸大成安全洞。

### E9（I11-3，Important，真正的 Host 崩溃向量）`void emitChanged()` 无 catch
控制器自证链路：`host.ts:195/218 void emitChanged()` → `:169 listPending` → `suggestion-store.ts:459 committedSuggestionIds` → `:441 readSkillLocalState` 抛 `CorruptSkillLocalStateError` → `host-process-entry.ts:49 installFailLoud` → **进程退出**。
- 修：在 `emitChanged` **内部**兜底 catch（并记诊断），使任何调用点的 `void` 都不产生 unhandledRejection。
- 注意必须是 **skill-local-state.json** 损坏才抛；suggestion-store 自己的 state.json 损坏转 `stateCorrupt` 不抛（`parseStateText:307-313`）。`collector.ts:792-796` 的 try/catch 只捕同步抛错，拦不住异步 rejection。
- 回归：损坏 skill-local-state.json 时触发 `onSuggestionsChanged`/accept → **进程不退**、有诊断、`GET /list` 行为按 E11 处理。

### E10（I11-1，Minor）写盘后清理/广播未捕错
`host.ts:335/337`：正式技能写盘成功后 `deleteSuggestion`/`emitChanged` 若遇 Windows EBUSY 或读取失败，会把已成功的保存变成错误响应。
- 修：写盘后清理与广播各自 try/catch（凭证使重试返回 alreadyCommitted，不产生重复技能）。
- **不要修"双提交报候选不存在"**：`host.ts:302 findSkillBySuggestionId` **先于** readSuggestion，命中即 `:309` 返回 `alreadyCommitted:true`；`createSkillFromSuggestion:544-556` 锁内二次复查。原评审该子项是误报。

### E11（I13-5 部分，Minor）损坏 skill-local-state.json 拖垮只读 `GET /list`
`suggestion-store.ts:459 scanPending` 抛 → 500。
- 修：`committedSuggestionIds()` 捕 `CorruptSkillLocalStateError` **降级为空集**用于只读路径（`listPending`/`readEligibilitySnapshot`），**`accept` 仍 fail-closed**（不得在损坏态下写正式技能）。
- 与 E9 互补：E9 防崩，E11 防只读路径 500。

### E12（I13-1，Important，隐私）热关后 osIdleTimer 仍结算落盘
`host.ts:249-252 onDisabled` 只 `runner.cancelActive('disabled')` + `syncOs()`；`collector.ts:696-704` 的 30 s `osIdleTimer` 仍 armed，`settleOsEpisode:638` **无 disposed/isEnabled 守卫** → 关开关后仍写 `observations.json`。
- 修：`settleOsEpisode` 加 `disposed`/`isEnabled` 守卫；`onDisabled` 路径清 `osIdleTimer`（`clearOsTimer():631-636`）。
- **两处原评审子项是误报，不要据此改**：① "dispose 后定时器仍结算"——`dispose()` 已调 `clearOsTimer():809`；② "ackOsDisclosure/onSettingsChanged 退场后仍 syncOs"——`index.ts:546-548` 先 `unregisterDiscoveryHost()` 再 await dispose，路由用 `getSkillDiscoveryHost()?.`，退场后不可达。
- 回归：关开关后已装填定时器到期 → **零 observations.json 写入**。

### E13（I13-4 load，Important，窄启动窗口隐私）`load()` 盲赋复活已删会话轨迹
控制器自读 `index.ts:534-541`：`setSessionDiscoveryCleaner` 先注册，`void discoveryHost.start()` 后 load；`index-store.ts:489 units = parsed.units` 盲赋。该窗口内 `removeSession` 返回 0 不 flush，load 随后从盘复活已删会话轨迹。
- 修：load 时合并/尊重启动窗口内已记录的删除墓碑（不要盲赋），或把 cleaner 注册延后到 load 完成之后 —— 择一，说明理由。
- **不要改 `if (flushing)`**：原评审"两写重叠乱序 rename"是**机制误报**（`writeNow:403-404` 同步清 dirty，第二 await 者命中 `:443 if(!dirty) return`；`index.spec.ts:837-871` 专门覆盖并断言每条只落盘一次）。真实残余是该调用方 flush() 在新写完成前就 resolve，与 `:330` 注释矛盾 —— 若顺手修注释/语义可以，但**改成 `while(flushing)` 并不能修好它**。
- 回归：启动窗口内删会话 → load 后轨迹不含已删会话。

### E14（I13-4 口径，Minor）14 天 / 30 天样本口径不一致
`index-store.ts:546-547` `contributingSessionIds` 采 14 天，`:609-613` `snapshotClusterSamples` 取 30 天；`runner.ts:373` 送 30 天样本给模型、`:425` 只存 14 天贡献 id → 删除 15–30 天前被取样的会话会清轨迹但不清候选。
- 修：统一口径（`:552-553` 中文注释只为 endpointTier/hasLan 的 30 天口径背书，**不覆盖 contributingSessionIds**）。
- **不要改 findEligibleClusters 性能**：原评审"ALL clusters 全量 Jaccard 威胁 2 s 探针"夸大 —— `:529 pendingCount>=10` 直接返回、`:537-541` 四道 early-continue、existingTokens 只算一次；2000×~30≈6 万次≈百毫秒级。

### E15（I10-c，Important）`host.accept()` 传原始 override 而非合并字段
`host.ts:327` `const input: SkillInput = override ?? {…}`；宽松支在 `skill-discovery-tools.ts:96` 用 proposal 补齐 description 使校验通过，随后 `skills-host.ts:388 input.description.trim()` → TypeError。
- 修：传**合并后**的 `SkillInput`（省略字段用 proposal 补齐）。
- 既有 `routes.spec.ts:828` 只覆盖"空白 description + 改正文"，漏此路径 → 补"改正文 + 省略 description"回归。

### E16（I10-d/e，Minor）过期项与并发互斥
- `suggestion-store.ts:387-410 readItemRecordRaw` 无 `expiresAt` 检查（过期仅在 `host.ts:259 start()` purge 与 `scanPending:482` 生效）→ 补 accept 路径拒绝过期项。**可达性窄**（需连续运行 >30 天），按 Minor。
- 大小写 UUID：`types.ts:2` 带 `/i` 故可入路由，但大小写不敏感 FS 上 unlink 同样不敏感 → 幽灵卡仍被删；残余仅"小写 id 重放丢失 alreadyCommitted"，客户端只用 listPending 的小写 id。**可在入口统一小写**，不要夸大成数据洞。
- accept 与 dismiss/suppress/clearPending/removeSession 用**两把不同锁**（`withSkillStorageLock` vs `withStoreWriteLock`）→ 窄竞态。若统一锁风险高可 DEFER 并说明。

### E17（I12-a，Important 纵深）会话 RPC 未拒绝内部保留槽前缀
`writable-root.ts:94-99` 只校验目录存在就返回中立根；`sessions.ts:1764-1855 sessionSend` 无保留前缀拒绝。一旦 `<profileDir>/workspace-skill-discovery` 落盘，伪造 RPC 传 `huaanwork-skill-discovery-slot` 可创建全权活体 agent。
- 修：在 `sessionSend`/`Resume`/`Open`/`Remove`/`Cancel` 入口拒绝 `isSkillDiscoverySessionId` / `isKbOrganizeSessionId`。
- **"永久死锁"夸大**：用户回合结束即 `releaseOnce`(:1481-1492) 释放根写者，且需伪造 RPC（客户端从不发该 id）。按纵深防御修。

### E18（I12-c，Minor）`requireSkillDiscoveryHost()` 返 503
`host.ts:136-139` 抛普通 Error → 400 `store-error`；应改 `RouteError(503,'runtime-unavailable',…)`，与 `routes.ts:280-285 requireAgentPackageHost` 先例一致。（D 席标 CROSS-SEAM 交本席。）

### E19（I12-b，Minor）工具 `execute()` 缺身份纵深校验
`skill-discovery-tools.ts:161-195` 无 `exec.agent`/`isAgentToolAttached`（对比 `query-tools.ts:143-151`、`org-tools.ts:82-88`）。
- **该文件由 D 席拥有** → 本席**不要改**；若认为必须补，在回报里标 CROSS-SEAM 交控制器。
- 外层已 fail-closed（`present-as.ts:163` 仅 `ALLOWED_TOOLS ∪ 附件` 可见，两个发现工具不在基线表；`runner.ts:400/490` 无 activeCluster 一律拒）→ Minor。

### E20（C7-4，Minor）`<untrusted_observation>` 围栏转义
`runner.ts:395` 直拼 `JSON.stringify`，`<`/`>` 不转义 → 恶意样本含 `</untrusted_observation>` 可逃逸围栏。
- 修：payload 中 `<`/`>` 替换为 `\u003c`/`\u003e`（仍是合法 JSON）。
- 规格 §10.3 **明确定性为纵深防御**（硬门是 8 KiB + 校验器 + >12 行禁点确认 + 默认未启用 + 二次人工审阅）→ Minor，不要夸大成 Critical。

### E21（C9 部分，Minor）90 s 计时器缺 `.unref?.()`
`runner.ts:264-267` 补 `.unref?.()`（finally `:307` 必清，属 Nit）。
- **禁止给 `runner.dispose()` 加有界 race**：会破坏 runner 头部不变量 2 与 `runner.spec.ts:1912-1932` 显式断言（`disposeResolved===false` 直到 handle.dispose 完成），并让 Host 交接后旧批次晚到的 `rm`/删三表/`releaseSlot` 打到复用同一固定 sessionId 的新批次。**要限时必须同时引入代际令牌** → 结构性缺口延期登记。
- **原评审机制错误，注释/提交信息不要沿用**：`cancelActive('dispose')` → `agent.cancel({kind:'hook'})` → `agent.ts:180 phase.abort.abort(cause)` 立即中止 fetch/SSE → `whenIdle` 结算 → race 立刻 settle，**不必等 90 s**；且 `shutdown.ts:4 DESKTOP_SHUTDOWN_TIMEOUT_MS=5_000` + `:86 exitOnce` 硬兜底，不是无限挂起。

### E22（I9，驳回但可廉价加固）`admitUserTurn` 的 onPreempt 顺序
`turn-scheduler.ts:249-251` 顺序为 `onPreempt?.()` → delete → `activeTurns-=1`。**生产不可达**（`runner.ts:207 triggerCancel` 的 cancel 包在 try/catch、release 只在 finally 微任务后；`organizer.ts:737-739` async 同步段无 release）。
- 可选：先 `if (rootWriters.delete(...)) activeTurns -= 1` 再 try/catch 调 `onPreempt?.()`。**若改动触及既有调度断言则 DEFER**，不要为不可达场景破坏并发上限语义。

### E23（M3，Minor）`evidence.sessionCount` 口径 —— **原修复会高报**
`index-store.ts:569`（**不是 555**）对 `single-session`（3 分钟间隔触发）仍按 `countSpacedEpisodes(recent, 10*60_000)` 计算。
- 修：按 `triggerKind` 选间隔，**但必须保留 `isClusterEligible:289` 的"按自然日分组 + 单日≥5"约束** —— 原评审提议的裸三元式跨 14 天计数会**高报**。仅影响 evidence 展示。

### E24（M6，Minor）冷却键裁剪 + 时钟回拨
- `suggestion-store.ts:165-171 parseStateFile` 全量保留过期 cooldowns，无写路径裁剪 → state.json 无界增长。补写路径裁剪。
- `collector.ts:726-729` 只判正向差值，时钟回拨得负 → 不切分、`:654 completedAt` 可倒退。补单调守卫。
- **`episodeSeq` 重启复用同日 `:1` 实际无害**（单元 id 是 randomUUID `index-store:519`，OS 聚类按 completedAt 不按 sessionId）→ 可不改，若改不要破坏既有断言。
- **`host.start()` 幂等**：生产唯一调用点 `index.ts:540` 一次，双重订阅不可达 → Nit，可加 `startPromise` 但非必需。

### E25（M7，Minor）死代码 + 符号链接一致性
- `huaanwork-guardrails/limits.ts:60,163-178`（**不是 57,159-170**）`anonymousDiscoveryToolSteps` 确为不可达死代码（agent 缺席 ⇒ sessionId undefined ⇒ `:110` 分支不进，恒走 WeakMap 腿）→ 删除。**注意该文件不在本席所有权表内**：若必须改，标 CROSS-SEAM 交控制器。
- `writable-root.ts:96 statSync`（跟随符号链接）与 `runner.ts:213 mkdir(discoveryRoot,{recursive:true,mode:0o700})` 均无 lstat，与 `index-store:339-347`/`suggestion-store:281-292` 的拒符号链接口径不一致 → 可改 `lstatSync` 拒符号链接。AGENTS.md 已把 read-side realpath 归入 hardening wave，**不要扩大到 realpath 重写**。
- **`present-as.ts` 不要改**：原评审"run_code 拒绝可对称跳过 session/end 广播"是**误报**（实为 243-257，`agent/pre-step` 在 cancel/reject 前**无条件** emit `session/end` ok:false）。

### E26（I17-3/4，Minor）测试空洞与 Windows 可移植性
- `tests/huaanwork-host/skill-discovery-index.spec.ts:693-708`（**不是 690-704**）：两次实钟 120 ms 后断言 `existsSync=false`，而防抖是 2000 ms（`index-store.ts:424-429`，已 unref）→ **删掉 `dispose` 的 `clearTimeout`(:629-632) 断言仍绿**（空洞已证）。改 `vi.useFakeTimers()` 推进 2000 ms，并做变异验证（删修复须红）。
- `:656-690`（不是 654-677）真实磁盘 <100 ms 中位数在 CI 负载下可抖 → 放宽容差或改显式 gate，**不要删掉性能断言**。
- `tests/huaanwork-host/skill-discovery-store.spec.ts:404/431/456`（**不是 434/461**）三处 `symlinkSync` 无 win32 守卫 → 加 `process.platform === 'win32'` 保护（文件用 `'junction'` 或跳过），对照 `index.spec.ts:623` 既有守卫先例。当前无 Windows CI job 跑该文件，属可移植性缺口非现行失败。

### E27（I13-2，**延期，不要改**）子会话上卷 turnAnchorId / 专家团
`index.ts:513-516 hasActiveChildRuns` 无 turnAnchorId 过滤成立，但"永久冻结"与 **AGENTS.md 已登记的 N-3 有界安全取舍一致**，非新缺陷；"finalizing 漏结算"是误报（同属非终态→只延后）；专家团成员已注册进同一 registry（`agent-package/host.ts:1309-1315`），仅成员间空隙未覆盖。改判定语义需 owner 裁定 → 由 C 席登记延期。

---

## 延期清单（C 席登记进 `docs/tech-debt.md`，逐项写明真实行号/触发条件/延期理由）

| 项 | 真实位置 | 延期理由 |
| --- | --- | --- |
| C7-2 外联正则清单扩展（pwsh/iwr/irm/短参/复合参数） | `skill-discovery-tools.ts:34-41`；规格 §7.3 第 395 行 | 规格**冻结清单与代码逐条一致**，属规格范围缺口非实现违规；扩清单需 owner 裁定 |
| C9 `runner.dispose()` 无界 await 结构性缺口 | `host.ts:402`；`runner.ts:509-514`；对比 `knowledge/host.ts:1852-1858` | 加有界 race 会破坏不变量 2 与 `runner.spec.ts:1912-1932`，并让旧批次晚到清理打到复用固定 sessionId 的新批次；**须先引入代际令牌**。原评审"90 s 挂死"机制错误（cancel→abort 立即结算 + `shutdown.ts:4` 5 s 硬兜底） |
| I1 `is_accessibility_enabled()` prompt=kCFBooleanTrue + 漏 CFRelease | `node_modules/uiohook-napi/libuiohook/src/darwin/input_helper.c:62,72`；调用链 `input_hook.c:1213` ← `src/lib/uiohook_worker.c:106` | 正常流程不可达（`supervisor.ts:163 !tccGranted` 不 fork + `permissions.ts:22,31` 双被动探测）；改 patch 会打红 `uiohook-patch.spec.ts:104-107` 严格 diffFiles 断言并牵动 LGPL 声明/notices 重生成 |
| I6 原生层不过滤 mousemove/mousedragged | `node_modules/uiohook-napi/src/lib/addon.c:11-27,197`（`max_queue_size=0` 无界） | 无 CPU/GC 量级证据；worker 零 mousemove 监听，无监听者 emit 开销小；同 I1 的 patch/LGPL 约束 |
| I13-2 子会话上卷 turnAnchorId 过滤 + 专家团成员间空隙 | `huaanwork-host/index.ts:513-516`；`expert-team/runs.ts:338` | 与 AGENTS.md 已登记 N-3 有界安全取舍一致；改判定语义需 owner 裁定 |
| I13-5 Windows `rootWriters` 路径大小写归一 | `turn-scheduler.ts:2,237,276,292,308` | 既有问题、kb-organize 同受影响，非发现专属；跨子系统改动需独立任务 |
| I10-e accept 与 dismiss/suppress/clearPending 锁统一 | `skills-host.ts:264 withSkillStorageLock` vs `suggestion-store.ts:258 withStoreWriteLock` | 窄竞态（需用户同时发起冲突操作）；统一锁触及正式技能写盘唯一入口，风险高于收益 |
| M4 `uiohook-napi` 依赖精确锁版 | `dsh-plugin-huaanwork/package.json:422`（`^1.5.5`） | 无漂移风险：`prepare-uiohook-native.ts:176-180` 校验已安装版本、root `resolutions:33-34` 强制 1.5.5、`uiohook-patch.spec.ts:120` 断言 installed 版本；改精确需同步 lockfile，纯风格 |
| M9 1–11 px 微抖动既不发 click 也不发 drag | `os-observer-worker.ts:136`（`>=12`）；`windows/input_hook.c:374`（0 位移）；`darwin/input_hook.c:694,912` | 规格 §6.2 只要求"防抖聚合"未定阈值，属覆盖取舍非违规；改阈值影响信号质量需产品判断 |
| M6 `host.start()` 幂等 | `host.ts:257-283`；唯一调用点 `index.ts:540` | 生产双重订阅不可达 |
| I13-4 `flush()` resolve 早于新写完成 | `index-store.ts:403-404,443`；注释 `:330` | 原评审"重叠写/乱序 rename"机制误报；真实残余是 resolve 时序与注释矛盾，改 `while(flushing)` 不能修好它 |

## 验收要求（控制器统一执行，各席不要自跑全量）

1. 各席定向测试全绿 + 每项附非空洞负向测试。
2. 控制器跑：`corepack yarn workspace dsh-plugin-huaanwork typecheck`、`corepack yarn workspace @huaanwork/policy check`、`dsh-plugin-huaanwork` 全量单测、`corepack yarn check`（含 `check:whitespace`/`verify:licenses`）。
3. macOS OS 观察定向真机复验（修复后空标题 fail-closed、无虚假 `os:shortcut:mod+3675`、本地化敏感应用拦截）由控制器在隔离实例执行。
4. Windows 实机、macOS 签名+公证干净系统 TCC、C.5 真实密码管理器、C.3 skip reason、静态 libuiohook LGPL 合规继续按**发版门禁**跟踪，不因合入 master 自动解除。