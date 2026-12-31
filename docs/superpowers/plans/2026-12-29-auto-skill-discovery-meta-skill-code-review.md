# 自动技能发现元技能（`feat/auto-skill-discovery`）Code Review 报告

- **日期**：2026-12-29
- **分支**：`feat/auto-skill-discovery`（worktree：`.claude/worktrees/feat+auto-skill-discovery`）
- **基线（`master` / merge-base）**：`0ba062054cee664af6257b665e6a1f3d6b8dd9ef`
- **评审 `HEAD`**：`8dc14524fd6a2911619c378d8bc358df2c215b3f`（产品与测试代码 `HEAD`：`709dea629f`）
- **变更规模**：110 个文件（`+34,504 / -309`）；`deepseek-harness/` 子模块零修改
- **合并结论**：**No — 需修复关键缺陷后再合并（With fixes required）**
- **当前结论（§17.7，2026-12-31，PR #53 CI 红定因修复后，HEAD `e6bfa25db9`）**：**Yes（代码侧达可合并质量基准）— 合并仍需 owner 另行授权（R5：盯 CI 到全绿再报，不合并）**。CI 红两项均已定因并修复：`check` 的 18 个 `waitFor timed out` 真因是**把 `setImmediate` 轮数当墙钟代理**（Docker Linux 复现 4 failed/55 passed，放大预算后 59 全过 ⇒ 证明 run 本会结算、非产品挂起），改为真实截止时间收敛；`gitleaks` 11 处虚构夹具按 R4 处置（8 处降熵 + 3 处 PEM 单文件单规则 allowlist，用 CI 同版本 8.30.1 实测），**提交态 `no leaks found`**。非 root Linux 全套件复验 **runner.spec ✓ 59、超时归零**，其余失败逐项归因为容器产物（root 绕 chmod、`git archive` 无 `.git`）。根门禁 **GATE_EXIT=0**（桌面 6831 / 14 skipped / 0 failed，401 文件；5 套件 7578 / 0 failed；licenses 707 包已验）。发版门禁与 market/AA 上游漂移仍开放
- **历史结论（§16.8，2026-12-31，Qoder 控制器独立复核 gemini4 小修波，HEAD `d5c61ac3d8` + 6 文件未提交）**：**Yes（代码侧仍达可合并质量基准）—— gemini4 这轮小修全部接受**；**0 Critical / 0 Important / 1 Minor（债务表「只剩窄窗口」措辞过窄，已就地修正）/ 2 Nit（`R16-N1`/`R16-N2`）**。四发变异实证：`R14-M2`（App 渲染跳）与 `R14-M3`（dispose 用例）删触发点**精确打红**＝真闭合；夹带的 flush/reconcile 并发化经单独审认定**锁独立、文件集不重叠、安全且非空洞**（退回串行即打红）；`R14-M4` 修法构造正确但无测试钉住。gemini4 对 §14 的**三处纠正成立并采纳**（自动化路由因 `isExcludedSession` 生产不可达故撤回、`R14-M5` 降 Nit、其影响由「白烧配额」收窄为「烧步数」）；反向校准 gemini4 §15 两处：「预算倒挂定性失准」**瞄错常量**（`sessions.ts:1368` 路由预算与 `collector.ts:56` flush 自身预算是两个不同的 1000 ms），`isExcludedSession` 行号应为 `:289`。根门禁 **exit 0**（桌面 6831 / 14 skipped / 0 failed，401 文件；5 套件 7578 / 0 failed；licenses 707 包已验），他方未提交改动经 patch 快照 `diff -q` **逐字节保全**。**剩一项 Owner 裁定：是否授权提交并进入合并流程**
- **历史结论（§15，2026-12-31，gemini4 `/receiving-code-review` 校准 + 极小收口修补，基于 HEAD `d5c61ac3d8` 工作树）**：**Yes（代码与文档收口均已就绪，可提交后合并）** — **0 Critical / 0 Important / 0 待修 Minor / 6 延期 Nit**。经 `/receiving-code-review` 独立复核校准后，`R14-M1` 的前两条子指控被驳回/校正（4 个自动化路由会话被 `AUTO_SESSION_PREFIX` 无条件排除采集；200 ms 退场排空预算相对 1000 ms 交互式路由预算属刻意收紧而非倒挂），`R14-M5` 降级为 Nit（`SKILL_NAME_RE` 仅允许 ASCII kebab-case，且重名校验不调 `concludeTurn()`）。已落实用户批准的极小修补（`collector.ts` 并发清理 + `R14-M4`、`host-runtime-bridge.ts` `R14-N1`、`R14-M2`/`R14-M3` 及并发清理回归测试）与 `docs/tech-debt.md` 收口（含 TCC 门禁「授权后自动启动」措辞与校准残余登记）。定向 4 套件 **239/239 passed**、两次变异反证均打红并已干净还原、全量 `NO_COLOR=1 corepack yarn check` **exit 0**（桌面 **6831 passed / 14 skipped / 0 failed**，401 文件；5 个 vitest 套件 **7578 passed / 0 failed**；`verify-licenses` **707 包** notices 已验）
- **历史结论（§14.9，2026-12-31，Qoder 控制器 + 4 只读席独立复核 K3 修复波，HEAD `d5c61ac3d8`）**：**Yes（代码侧达到可合并质量基准）— 建议合并前补一个 docs-only 收口提交**；**0 Critical / 0 Important / 5 Minor / 5 Nit**，全部非阻断。§13 的唯一合并硬阻断 `K3-I1` 已**真实闭环**（真实触发链逐跳核实 + 变异打红对应用例），`K3-I3`/`M1`/`M2`/`M3` 亦真闭合，**`K3-I2` 原判 PARTIAL**（其中 4 个自动化路由与预算倒挂子项已由 §15 校准修正）。控制器实跑全量根门禁 **exit 0**（桌面 6829 passed / 14 skipped / 0 failed，401 文件）；其结论已由 §15 的校准与收口修补承接
- **历史结论（§13.5，2026-12-31，kimi-k3.1 独立评审，HEAD `aecd33d8bf`）**：**No — Request changes**；三模型对抗终审为 0 Critical / 1 Important / 4 Minor / 1 Nit，`K3-I1`（macOS 授权后无自动复查与启动触发点）是唯一合并阻断项；该轮未复跑测试，其结论已由 §14 在修复波 `d5c61ac3d8` 上取代
- **更早历史结论（§12.7，2026-12-30，qwen4 独立复核 Gemini4 修复波，已提交 HEAD `aecd33d8bf`）**：**Yes（代码侧就绪）** — 0 Critical / 0 合并前 Important（§11 两项 `R11-I1`/`R11-I2` 经真实模块前后对照实证闭合）；`R11-M1`–`M6` 已处理、`R11-M7` 撤回误报；全量根门禁 exit 0（6818/0 failed）+ 控制器独立重跑 `package:dir` 物理核验全 PASS；Gemini4 对 §11 的 M7/X1/X3 反纠正与 I1 处方纠正经独立实证采纳。LGPL Route A 工程与打包闭环、C.3 真实模型 skip reason 闭合（端点披露缺口已注明）。**Owner 已于 2026-12-30 向 qwen4 确认 C7-2/C9 won't-do、C.5 维持 BLOCKED、LGPL Route A 裁定与授权一致**，合并前置裁定条件已解除；§11.6 的「待提交复核」由本轮取代，§1–§11 为历史记录，Windows/签名 TCC/法务签字等发版门禁仍开放
- **对照基准**：
  - 设计规格：[2026-12-27-auto-skill-discovery-meta-skill-design.md](../specs/2026-12-27-auto-skill-discovery-meta-skill-design.md)
  - 实施计划：[2026-12-27-auto-skill-discovery-meta-skill.md](./2026-12-27-auto-skill-discovery-meta-skill.md)
  - 计划评审：[2026-12-27-auto-skill-discovery-meta-skill-plan-review.md](./2026-12-27-auto-skill-discovery-meta-skill-plan-review.md)
  - 真机验收：[acceptance.md](../../evidence/auto-skill-discovery/acceptance.md)
  - 技术债务台账：[tech-debt.md](../../tech-debt.md)

---

## 一、独立核验基线与问题概览

### 1.1 独立核验回执

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `git diff --check 0ba062054c..8dc14524fd` | **PASS** | 无空白/冲突标记问题 |
| 子模块边界（`deepseek-harness/`） | **PASS** | 零修改 |
| `corepack yarn workspace @huaanwork/policy test` | **PASS** | 69 passed / 2 skipped |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| 19 个聚焦测试套件（skill-discovery / os-observer / UI） | **PASS** | 451 / 451 passed |
| `koffi@3.1.5` `Buffer` 编组实测 | **PASS** | `uint8 *`、`uint16 *`、`_Out_ uint16 *`、`CFNumberGetValue` 均与 `Buffer` 正常互操作 |

### 1.2 问题分级汇总

| 级别 | 数量 | 说明 |
| --- | --- | --- |
| **Critical（合并前硬阻断）** | **9** | `C1`–`C9`：涵盖数据丢失、多条 OS 隐私泄漏、信任域外泄、密钥脱敏绕过、提示词注入绕过、状态机竞态/配额空转及 90 s 无界退出阻塞 |
| **Important（建议合并前修复）** | **17** | `I1`–`I17`：涵盖原生补丁与打包校验、护栏与策略契约、核心引擎边界/性能、客户端状态同步与样式、CI 与测试可靠性 |
| **Minor（可顺手优化）** | **9** | `M1`–`M9`：文档路径修正、兼容性细节、死代码清理、UI 细节及 Windows 体验改进 |

---

## 二、既有已知门禁说明（不重复计入新缺陷）

以下发版合规与真机验收门禁已在 [tech-debt.md](../../tech-debt.md) 与 [acceptance.md](../../evidence/auto-skill-discovery/acceptance.md) 中诚实登记，本文聚焦**新发现的代码实现质量缺陷**：

| 门禁项 | 当前状态 | 说明 |
| --- | --- | --- |
| `uiohook-napi@1.5.5` 静态链接 `libuiohook`（`LGPL-3.0-or-later` + 2026-12-29 仓内修改）发版合规 | **OPEN** | 阻断发版、不阻断合并；严禁手改 `THIRD_PARTY_NOTICES.md`，需 owner/法务裁决后调整生成器与打包配置并用 `verify:notices` 重生成 |
| Windows 实机 OS observer 验收（首次披露、UIPI 跳过、安装包） | **BLOCKED** | 本机为 macOS，无 Windows 主机 |
| macOS 签名+公证干净系统 TCC 验收（含 `NSInputMonitoringUsageDescription` 裁决） | **BLOCKED** | 当前产物为无签名 ad-hoc / dev 构建 |
| C.5 真实密码管理器负对照 | **BLOCKED** | 安全边界，未触碰真实密码管理器或真实浏览器 profile |
| C.3 真实模型后台槽 `skip` reason 文本捕获 | **PARTIAL** | 已证实诚实 `skip`（配额 +1、7 天冷却、0 候选），但 reason 文本随日志清理未捕获 |

---

## 三、实现亮点（Strengths）

1. **进程边界与原生隔离清晰**：OS 观察器核心逻辑（`dsh-plugin-huaanwork/src/os-observer/{app-id,foreground-window,sanitizer,supervisor,worker-paths,protocol}.ts`）零 `'electron'` 导入；`supervisor.ts` 对全部未回收子进程维持 `records` 跟踪防止双 tap 重叠，并将 `attempt.ready` 放在串行队列之外防止阻塞并发 `stop()`；`patches/uiohook-napi@1.5.5.patch` 根治了 `EVENT_KEY_TYPED` 主队列死锁并切换为被动 `kCGEventTapOptionListenOnly`。
2. **后台发现槽 11 项隔离面扎实**：双端 `isSkillDiscoverySessionId`、三处缺根 fail-closed（`dsh-plugin-huaanwork/src/huaanwork-host/writable-root.ts:92-100`、`dsh-plugin-huaanwork/src/huaanwork-guardrails/sandbox-cwd.ts:131-139`、`dsh-plugin-huaanwork/src/huaanwork-guardrails/policy.ts:267-275`）、`packages/huaanwork-policy/src/decide.ts:165-169` `attached` 显式放行、`dsh-plugin-huaanwork/src/huaanwork-guardrails/limits.ts:107-117` `WeakMap` 4 步硬限、`dsh-plugin-huaanwork/src/huaanwork-guardrails/model.ts:564-574` `max_tokens = 8_192` 封顶以及 `bridge.ts` 零 UI 流广播均落实到位。
3. **正式技能写盘与本地状态保键严谨**：`dsh-plugin-huaanwork/src/huaanwork-host/skills-host.ts:515-563` 的 `createSkillFromSuggestion` 复用 `withSkillStorageLock`、清除陈旧 toggle、目录被带外删时 fail-closed 不报假成功；全部 10 处 `writeSkillLocalEntry` 调用点无静默丢键；`dsh-plugin-huaanwork/src/huaanwork-host/skill-local-state.ts:172-185` 强制 UUIDv4 及与创建草稿键互斥；`GET /list` 严格纯只读。
4. **原生 FFI 内存与 Win32 ABI 基础准确**：macOS CoreFoundation Create/Copy 与 Get 释放配对平衡；Win32 `koffi` 签名（`__stdcall`、`PROCESS_QUERY_INFORMATION = 0x0400` 触发 UIPI 跳过、`CloseHandle` 放 `finally`）正确；`AGENTS.md` → `docs/tech-debt.md` 38 条历史条目零遗漏迁移；`SkillEditorModal` 接入 `useModalLayer` 且长正文折叠解锁按 `suggestionId` 隔离。

---

## 四、问题清单（Issues）

### 4.1 Critical（必须修复，合并前阻断项）

#### C1. 数据丢失：`runner.ts` 按 `projectKey` 递归删除整个项目日志目录，在长路径或中文 `profileDir` 下会清空全部用户会话历史
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/runner.ts:154-155,208,313`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/session-ids.ts:13-33`（对照上游 `deepseek-harness/packages/session/session-persistence-jsonl/src/format.ts:242-268`）
- **机制**：`sessionLogDir = join(deps.dshHome, 'sessions', discoveryProjectKey(discoveryRoot))` 指向的是**项目级目录**，而非单会话目录。`discoveryProjectKey` 将每个中文/非 ASCII 字符编码为 5 字符 `~XXXX` 并截断至 **251 字符**。当 `profileDir` 编码长度达到 ≥251 字符（约 45–50 个中文字符或较长企业目录路径）时，`<profileDir>/workspace`、`<profileDir>/workspace-sessions`、`<profileDir>/workspace-knowledge` 与 `<profileDir>/workspace-skill-discovery` 会截断碰撞为**同一个 `projectKey` 目录**。随后每次运行前后的 `rm(sessionLogDir, { recursive: true, force: true })` 会把同目录下的全部用户聊天记录递归清空。
- **影响**：长路径或中文路径用户的全部聊天历史发生静默、不可逆丢失。
- **修复**：先 `resolve(discoveryRoot)`，仅递归删除槽自身的会话子目录 `join(sessionLogDir, SKILL_DISCOVERY_SESSION_ID)`（与上游 `sessionDir()` 一致），随后可选非递归 `rmdir(sessionLogDir).catch(() => undefined)` 清理空父目录。保持 O(1) 且绝不波及同目录其他会话。

#### C2. 隐私泄漏（OS 采集）：跨窗口打字突发归因错位，将密码管理器 / 无痕窗 / HuaAnWork 自身的击键量级与时长记到下一个普通窗口
- **位置**：`dsh-plugin-huaanwork/src/os-observer/os-observer-worker.ts:69-84,110-146`
- **机制**：`keydown` 累加 `burstCount` 时不查询当前窗口；当用户在敏感应用（如 1Password、无痕浏览器）或 HuaAnWork 自身输入后，1.2 s 内点击另一个普通窗口（OS 在 `mousedown` 阶段已切走焦点，随后 `click` 才调 `flushTypingBurst`）或 `Cmd+Tab`/`Alt+Tab` 切窗后定时器到期，`flushTypingBurst()` 才调用 `probe.query()` 读取**新窗口**，从而将敏感窗口内的打字突发（时长 + 击键量级桶）错误记入新窗口轨迹。
- **影响**：密码输入与跨应用切换场景下，敏感/自身窗口打字突发以其他应用名/标题写入本地观察轨迹。
- **修复**：在 `burstCount === 0` 时捕获窗口快照；若快照为 `unavailable`、`uipi-skipped`、`selfPid` 或命中敏感黑名单则整段抑制不计数；flush 统一使用捕获快照，绝不以新焦点窗口补归因。

#### C3. 隐私泄漏（OS 探针与黑名单）：macOS `queryAx` 未执行空标题 fail-closed、定长缓冲区截断无痕后缀、中文系统敏感应用与带版本号密码管理器全部漏网
- **位置**：`dsh-plugin-huaanwork/src/os-observer/foreground-window.ts:86-96,175-188,241-286`、`dsh-plugin-huaanwork/src/os-observer/sanitizer.ts:22-39,138-145`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/collector.ts:57-74,211-223`
- **机制**：
  1. `queryCgFallback()` 虽已对空标题 fail-closed，但主路径 `queryAx()` 在 `AXFocusedWindow`/`AXTitle` 失败或 UTF-8 超过 1024 B（约 341 个中文字符）导致 `CFStringGetCString` 返回 `false` 时，仍返回 `{ kind: 'ok', pid, appName, title: '' }`，空标题直接绕过 `SENSITIVE_TITLE_RE`。
  2. Win32 `GetWindowTextW(hwnd, titleBuf, 512)` 截断超过 511 UTF-16 码元的标题，而 Chrome/Edge/Firefox 的 `（无痕）`/`InPrivate`/`(Incognito)`/`Private Browsing` 均在标题**末尾**，长标题会被切掉无痕标记从而绕过过滤。两平台 `appName` 读取失败时还回落 `'unknown'` 绕过应用黑名单。
  3. `SENSITIVE_APP_NAMES` 仅做英文精确匹配，在中文 macOS（如 `acceptance.md` 已证实返回本地化应用名）直接放行苹果内置 **`密码`**（Passwords.app）与 **`钥匙串访问`**（Keychain Access），在 Windows 放行 `LockApp`/`LogonUI`/`凭据管理器`，且精确集合漏掉 **`1Password 7`**（本机实际安装名）、`1Password 8`、`KeePass 2`、`Bitwarden Desktop`、`Enpass` 等；而中文应用名经 `deriveOsAppId` 哈希为 `app-<12hex>` 后，Host 侧 `collector.ts` 也无法二次拦截。另外 `collector.ts:211-223` 未剥 `.exe` 与 `app:` 前缀，也未检查 `event.action`。
- **影响**：无痕浏览与本地化/带版本号密码管理器的窗口操作可穿透双层隐私黑名单进入观察轨迹与后续模型归纳。
- **修复**：`queryAx`、`queryCgFallback`、`createWin32Probe` 全部要求非空 `title` 与非空 `appName`（否则 fail-closed 返回 `unavailable`/`uipi-skipped`）；macOS 按 `CFStringGetMaximumSizeForEncoding`、Win32 按 `GetWindowTextLengthW` 动态读标题并设合理上限（超限即 fail-closed）；扩展黑名单覆盖中/繁体系统敏感应用、Windows 锁屏进程、密码管理器前缀正则与 `密码|钥匙串|凭据|隱私|無痕|—\s*private\b`，并同步 Host 侧 `isBlacklistedOsEvent`。

#### C4. 隐私与信号质量缺陷：Windows `AltGr` 泄漏物理按键扫描码，且纯修饰键按下产出虚假 `os:shortcut:mod+3675` 击穿 OS 去噪与质量门
- **位置**：`dsh-plugin-huaanwork/src/os-observer/os-observer-worker.ts:86-103,113-123`（真机证据见 [acceptance.md](../../evidence/auto-skill-discovery/acceptance.md) §15.4.1 / §16.4）
- **机制**：
  1. Windows 国际键盘布局中 `AltGr`（输入 `@`、`{`、`}`、`\`、`~` 等字符）同时置 `ctrlKey: true` 与 `altKey: true`。`mapShortcut()` 未排除 `ctrlKey && altKey`，导致每个 `AltGr` 字符均以 `os:shortcut:mod+<keycode>` 明文暴露物理扫描码，违背字符脱盲原则（规格 §6.2）。
  2. `keydown` 未过滤纯修饰键自身事件（`Meta`/`Ctrl`/`Alt`/`Shift` 左右及 `CapsLock`）。按下 `Cmd` 即发 `os:shortcut:mod+3675`，随后按 `C` 发 `os:copy`——**单次 `Cmd+C`** 就生成 `['app:x', 'os:shortcut:mod+3675', 'os:copy']`（3 段主干 + 2 类 `os:` 语义），同时击穿 `isRetainableOsEpisode`（`collector.ts:115-128`）与 `meetsOsQualityGate`（`index-store.ts:242-246`）。
- **影响**：Windows 国际布局泄漏物理按键序列；macOS/Windows 所有快捷键主干被虚假修饰键污染并绕过质量门。
- **修复**：在 `keydown` 入口直接忽略纯修饰键与 `CapsLock`；当 `ev.ctrlKey && ev.altKey && !ev.metaKey` 时不生成通用 `os:shortcut:mod+<keycode>`，归入字符脱盲打字突发。

#### C5. 信任域外泄与默认配置失效：`selectDiscoveryModel` 选中空 `model: ''` 的默认 LAN 占位项烧配额，且运行中改 `base_url` 可把 `local-lan` 轨迹外发公网
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/runner.ts:103-122`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:376-384`、`dsh-plugin-huaanwork/src/huaanwork-host/settings.ts:78-84`
- **机制**：
  1. `defaultSettings` 默认包含占位项 `{ id: 'default', base_url: 'http://127.0.0.1:11434/v1', model: '' }`。`selectDiscoveryModel` 未过滤 `m.model.trim().length > 0` 与合法 `http(s):` URL（对比 `dsh-plugin-huaanwork/src/huaanwork-host/knowledge/organizer.ts:467`）。任何保留默认项的云端用户，`os-activity` 簇会优先命中死的 `default` 项、扣减日配额、请求失败，永不回退有效云端模型；同时 `main-session` 若 `endpointTier` 为 `undefined` 会落入公网分支而非 fail-closed。
  2. `host.onSettingsChanged` 仅在 `skill_discovery_enabled: true → false` 时取消在途 runner。若 `local-lan` 簇已完成第 1 步（`get_cluster` 将本地观测写入消息历史），用户在第 2 步前修改该模型 `base_url` 为公网地址或关闭 `allow_network`，`model.ts` 重读 `settings.models` 后会将本地轨迹直接发往公网端点，违背规格 §7.1(1) / §10(4)。
- **影响**：默认+云端用户 OS 发现持续失败并耗尽日配额；运行中改配置可触发本地轨迹外发公网。
- **修复**：`selectDiscoveryModel` 仅考虑 `m.model.trim().length > 0` 且 URL 合法的模型条目，且对 `main-session` 要求 `endpointTier === 'remote'` 才允许公网；`onSettingsChanged` 在模型列表、`active_model_id`、`base_url`/`model` 或 `allow_network` 变更时取消在途发现槽并重新评估。

#### C6. 统一密钥脱敏多处可绕过：`mask-secrets.ts` 导致 DB 密码、现代 API Key、JSON Cookie、中文 JSON 密码与截断 PEM 明文落盘
- **位置**：`dsh-plugin-huaanwork/src/mask-secrets.ts:4-68`
- **机制**：
  1. `NON_HTTP_DSN`/`WEB_URL` 使用 `[^\s<>"']+`，吞入相邻中文标点（`postgres://admin:s3cr3t@10.0.0.5:5432，然后`）或 Markdown 反引号（`` `redis://:pass@10.0.0.5:6379` ``），或密码含 `@` 时 `new URL` 抛错，`maskUrl` `catch` 分支直接 `return raw` 返回完整明文凭据。
  2. `/\bsk-[A-Za-z0-9]{12,}/gu` 漏掉含连字符的现代前缀密钥（`sk-proj-...`、`sk-ant-api03-...`）。
  3. `{"Cookie": "session=secret"}`、`{"密码": "s3cr3t"}`（键名后有引号再跟 `:`）、无引号键带空格引号值 `password="my secret pass"`、以及末尾被截断缺少 `-----END ... PRIVATE KEY-----` 的 PEM 私钥块均绕过脱敏。
- **影响**：明文数据库凭据、API Key、Cookie 及私钥可进入 `observations.json`、`skill-suggestions/items/*.json` 与外发模型请求。
- **修复**：URL 正则排除反引号/`[]`/全角标点，并在 `maskUrl` 异常分支使用正则兜底遮蔽 `://[^/\s@]+@` 与敏感 query；将 `sk-` 扩展为 `[A-Za-z0-9_-]{12,}`；将 `(?:set[_-])?cookie` 纳入 `SECRET_FIELD_NAME`；补充未引号键+引号值、中文 JSON 键及截断 PEM 头遮蔽规则（同时防止嵌套 `-----BEGIN` 回溯）。

#### C7. 提示词注入防护绕过：`validateDiscoveryProposal` 漏拦截多类脚本/外联载体，且 `<untrusted_observation>` 围栏可被闭合逃逸
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-guardrails/skill-discovery-tools.ts:26-73`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/runner.ts:381-405`
- **机制**：
  1. `STRUCTURE_FORBIDDEN_RE` 的 `/(?:^|[\s`'"])scripts\//iu` 无法拦截 `./scripts/evil.sh`、`../scripts/evil.sh`、`foo/scripts/x.py`、`[run](scripts/x.sh)` 及 Windows 反斜杠 `scripts\evil.ps1`。
  2. `MODEL_EGRESS_FORBIDDEN_RE` 漏拦截 **`pwsh -enc`**（HuaAnWork 自身 Windows shell 工具名）、`powershell.exe -EncodedCommand`、PowerShell 短参 `-e`/`-ec`/`-en` 与内置外联别名 `iwr`/`irm`/`Net.WebClient`，以及 `bash -lc` / `sh -eu -c` 等复合参数。
  3. 仅扫描 `body`，未扫描同样写入 `SKILL.md` frontmatter 的 `description`（≤1024）与 `whenToUse`（≤512）。
  4. `runner.ts:404` 将 `JSON.stringify` 直接拼入 `<untrusted_observation>\n${payload}\n</untrusted_observation>`，未转义 `<`/`>`，恶意样本含 `</untrusted_observation>` 可逃逸数据围栏。
- **影响**：削弱规格 §7.3 规定的间接 Prompt 注入自动化安全门禁。
- **修复**：`scripts` 规则扩展为 `/(?:^|[\s`'"(./\\\[])scripts[/\\]/iu`；补充 `pwsh`/`.exe`/短参/`iwr`/`irm` 与 `sh -*c` 规则；对 `description` 和 `whenToUse` 同步执行结构与反注入检查；对 `payload` 将 `<`/`>` 替换为 `\u003c`/`\u003e`（合法 JSON）。

#### C8. 后台引擎与路由状态机五处联动缺陷：热关/抢占留孤儿卡、同轮 `[propose, skip]` 双写、无 emit 空转烧光日配额、删会话不取消在途 runner、`clearPending` 立刻重生成刚清空的候选
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/runner.ts:271-278,427-501`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:363-368`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/collector.ts:758-799`
- **机制**：
  1. **孤儿候选残留（`runner.ts:464-486`）**：`await suggestionStore.putProposal(record)` 已落盘 `items/<uuid>.json`，随后 `:482` 检测到 `!canToolWriteNow(cluster)`（写盘窗口内热关/抢占/超时）仅返回失败且压掉广播，**未删除刚写入的文件**，重启或下次 `GET /list` 孤儿卡片重现。同理 `submitSkip` 在锁等待期间被抢占仍写入 7 天冷却。
  2. **同轮双决策（`runner.ts:427-501`）**：上游 `executeToolCalls` 会跑完单条消息内所有 tool calls 再检查 `concluded`。因去重仅覆盖 `propose↔propose`，模型一次并发调用 `[emit_candidate(propose), emit_candidate(skip)]` 会同时落盘待确认卡与 7 天冷却。
  3. **无 emit 空转刷爆日配额（`runner.ts:271-278`）**：模型无报错正常结束但未成功调用 `emit_candidate`（例如直接用纯文本作答）时，`runner` 执行 `clearTransientBackoff` → `releaseSlot` → `reevaluateSkillDiscovery()`，立刻重新入队同一簇，数秒内连续刷光当日 5 次配额。
  4. **删会话复活（`collector.ts:758-799`）**：`onSessionRemoved` 未取消 `runner` 在途或排队中的关联簇，导致删会话后 `runner` 仍将含已删 `sessionId`/`sampleTitles` 的新候选落盘，甚至在 `samples` 被清空后继续消耗配额。
  5. **`clearPending` 立即重生成（`host.ts:363-368`）**：用户点击「一键清空」后 `clearPending()` 不写冷却，紧接着 `:366` 立刻调 `triggerReevaluation('queue-cleared')`；原簇仍在 14 天窗口内、无冷却无抑制无 pending 指纹，于是立刻被再次送入 LLM 重建刚清空的同一批候选，直接违背二次确认文案「若后续再次高频重复，仍可能重新生成建议」。
- **影响**：违背热关零写入、抢占零冷却、单轮单决策、删会话隐私级联与「一键清空」语义，并存在配额空转风险。
- **修复**：统一单次决策闩覆盖 `propose`+`skip`，在 `suggestionStore` 写锁内传入 `shouldCommit` 门控并在 `putProposal` 写后取消分支补删回滚；新增 `settledByEmit` 标记，未提交决策正常结束记 5 分钟退避；新增 `runner.cancelForSession(sessionId)` 且 `getCurrentClusterPrompt` 在 `samples.length === 0` 时返回 `undefined`；`clearPending` 记下被清空簇指纹（要求新观测入库或仅放行此前因满队列阻塞的其他簇，不再立刻重跑刚清空的簇）。

#### C9. 违反 1 s 退出预算：`SkillDiscoveryHost.dispose()` 无界 `await runner.dispose()`，退出时可阻塞长达 90 s
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:402-406`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/runner.ts:244-270,510-515`
- **机制**：`host.dispose()` 只给 `indexStore.flush()` 加了 100 ms `Promise.race`，却无界 `await runner.dispose()`。而 `runner.dispose()` 的 `await inFlight` 会等待不可取消的 `createAgent`、未在 `'dispose'` 提前 resolve 的 `Promise.race([whenIdle, 90s])`（且 `timer` 未 `.unref?.()`）以及 `handle.dispose()`。一旦退出时恰逢慢/挂起的模型端点，会直接拖垮 Electron 1 s 退出预算并阻断后续 `indexStore.flush()`。
- **影响**：违反规格 §3.2 退出预算约束，造成退出卡死或强制强杀且索引未落盘。
- **修复**：`cancelActive('dispose')` 立即解除 `race`，并对 `runner.dispose()` 施加硬超时上限（如 ≤200–300 ms，参照 `knowledge/host.ts`），同时为 90 s `timer` 补 `.unref?.()`。

---

### 4.2 Important（建议合并前修复）

#### OS 观察器、原生补丁与打包

#### I1. `libuiohook` 未修补 `is_accessibility_enabled()` 触发 TCC 弹窗与句柄泄漏
- **位置**：`dsh-plugin-huaanwork/node_modules/uiohook-napi/libuiohook/src/darwin/input_helper.c:58-72`、`patches/uiohook-napi@1.5.5.patch`
- **机制**：`uIOhook.start()` 每次调用 `AXIsProcessTrustedWithOptions` 都传 `kAXTrustedCheckOptionPrompt = kCFBooleanTrue` 且未 `CFRelease(options)`。在 Main 探测与 worker 启动间发生权限撤销或 Helper 进程 TCC 身份不一致时，会违背规格 §6.2(4) 弹出系统 TCC 授权框。
- **修复**：在 Yarn patch 中改为 `kCFBooleanFalse` 并 `CFRelease(options)`，在 `prepare-uiohook-native.ts` 的 `assertPatchedSource` 中钉扎断言。

#### I2. macOS `queryCgFallback` 盲跳所有 `layer !== 0` 窗口，可穿透悬浮安全/密码弹窗
- **位置**：`dsh-plugin-huaanwork/src/os-observer/foreground-window.ts:298-347`
- **机制**：`SecurityAgent`、Touch ID、1Password Quick Access 等安全弹窗位于 `layer > 0`，直接 `if (layer !== 0) continue` 会落到背后普通窗口（如 Chrome）造成错误归因；同时未传 `kCGWindowListExcludeDesktopElements` 且未检 `IsSecureEventInputEnabled()`。
- **修复**：在扫描到首个 layer-0 窗口前检查前置高层窗口 owner 是否命中敏感/安全应用（命中即 fail-closed 返回 `unavailable`），并叠加 `kCGWindowListExcludeDesktopElements`；可选检测 `IsSecureEventInputEnabled()`。

#### I3. `ElectronDesktopRuntime.syncOsObserverState` 缺少 `this.quitting` 守卫
- **位置**：`dsh-plugin-huaanwork/src/electron-runtime.ts:1031-1033,1517-1525`
- **机制**：`prepareToQuit()` 置位 `this.quitting = true` 并调用 `stop(150)` 后，在途的 `native:syncOsObserverState({ enabled: true })` 会排队到 `stop(150)` 之后重新 fork 一个新 OS worker。
- **修复**：`syncOsObserverState` 入口检查 `if (this.quitting) return Promise.resolve(this.osObserverSupervisor.getStatus())`。

#### I4. `stopFn` 停机前执行无意义同步 `probe.query()` + macOS AX 未设超时（默认 6 s 阻塞）
- **位置**：`dsh-plugin-huaanwork/src/os-observer/os-observer-worker.ts:154-160`、`dsh-plugin-huaanwork/src/os-observer/foreground-window.ts:122-145`
- **机制**：`stopFn` 调用 `flushTypingBurst()` 触发一次同步 FFI 探测，紧接着下一行 `sanitizer.dispose()` 却丢弃缓冲；若前台应用无响应，macOS AX 默认 6 s 超时会直接击穿 150 ms 停机预算触发 `SIGKILL`。
- **修复**：`stopFn` 只清理 `burstTimer`/`burstCount` 不调 `flushTypingBurst`；在 `createDarwinProbe` 绑定并调用 `AXUIElementSetMessagingTimeout`（如 `0.2` s）。

#### I5. `supervisor.syncState` 在停机超时时跳过 `crashTimestamps` 复位，并经 `host.ts` 向前端误报 `unsupported`
- **位置**：`dsh-plugin-huaanwork/src/os-observer/supervisor.ts:448-466`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:244-255`
- **机制**：`stopLiveWorkers(150)` 超时 reject 时，关闭开关分支的 `crashTimestamps = []` 与门禁分支的 `applyGateBlock(block)` 被跳过，且 `host.ts:syncOs` 的 `catch` 返回 `defaultOsStatus()`（`state: 'unsupported'`），向 UI 错报平台不支持。
- **修复**：在 `finally` 中清零 `crashTimestamps`；`syncState` 在停机超时后返回诚实的有界状态，或 `host.ts:syncOs` 在异常时回读 `readOsStatus()`。

#### I6. `uiohook-napi` 原生层仍高频向 JS 派发全部 `mousemove`/`mousedragged` 事件
- **位置**：`dsh-plugin-huaanwork/node_modules/uiohook-napi/src/lib/addon.c:10-25`、`dsh-plugin-huaanwork/src/os-observer/os-observer-worker.ts:126`
- **机制**：JS 虽未监听 `'mousemove'`，但 C 层每次鼠标移动（120–1000 Hz）仍 `malloc` + 推无界 TSFN 队列 + 构造 10 字段 JS 对象并触发 `EventEmitter.emit`，持续消耗 CPU/GC，且 JS 阻塞时原生队列无界增长。
- **修复**：在 `patches/uiohook-napi@1.5.5.patch` 中于 `addon.c:dispatch_proc` 直接丢弃 `EVENT_MOUSE_MOVED` / `EVENT_MOUSE_DRAGGED`。

#### I7. Windows 与单架构 macOS 打包校验漏检 `uiohook-napi` 原生产物
- **位置**：`dsh-plugin-huaanwork/scripts/verify-packaged-runtime.ts:816-845`、`dsh-plugin-huaanwork/package.json:183`
- **机制**：Windows `afterPack` 校验只查 `ripgrep`/`node-pty`，漏查 `node_modules/uiohook-napi/prebuilds/win32-x64/uiohook-napi.node`；单架构 macOS（`package:dir` 与 PR CI `DSH_MAC_SMOKE_ARCH=arm64`）漏查 `darwin-<arch>/uiohook-napi.node` 且未执行 `FORBIDDEN_MACOS_UNIVERSAL_ENTRIES`（禁止 `build/Release/uiohook_napi.node` 遮蔽）；`check:mac-package:platform` 亦未纳入 `prepare-uiohook-native.spec.ts` / `uiohook-patch.spec.ts`。
- **修复**：补齐 Windows 与单架构 macOS 的 `uiohook-napi` 物理存在性、无影子二进制与无旧标记检查，并将两份原生契约测试加入 `check:mac-package:platform`。

#### Host 核心引擎、护栏与路由

#### I8. `STRUCTURED_LINE_RE` 缺失列表标记后的强制空格，违背规格 §6.3(7)
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/index-store.ts:35`
- **机制**：`/^\s*(?:[-*+]|\d+[.)]|#{1,6}\s+|\|.*\|)\s*/mu` 允许 `[-*+]` 与 `\d+[.)]` 后无空格，导致 `**加粗**`、`-foo`、`+1`、`1.5` 等普通行全部命中，2 行闲聊即可绕过低信号去噪与质量门。
- **修复**：改为 `/^\s*(?:(?:[-*+]|\d+[.)]|#{1,6})\s+|\|.*\|)/mu` 并补负向单测。

#### I9. `TurnScheduler.admitUserTurn` 在改状态前无 `try/catch` 调用 `onPreempt()`
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/turn-scheduler.ts:242-254`
- **机制**：若 `onPreempt()` 同步调用 `release()` 会造成 `activeTurns` 二次递减永久破坏并发上限；若 `onPreempt()` 抛错会直接打断前台用户发送。
- **修复**：先 `if (rootWriters.delete(preemptTarget.root)) activeTurns -= 1`，再在 `try/catch` 内调用 `preemptTarget.writer.onPreempt?.()`。

#### I10. `POST /accept` 校验与并发五处边界漏洞（CRLF、类型校验、部分 override、过期项、大小写 UUID 与跨动作竞态）
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/routes.ts:1107-1115`、`dsh-plugin-huaanwork/src/huaanwork-guardrails/skill-discovery-tools.ts:87-102`、`dsh-plugin-huaanwork/src/huaanwork-host/skills-host.ts:228-236`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:314-346`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/suggestion-store.ts:355-378`
- **机制**：
  - `override.content === proposal.body` 对 CRLF/LF 敏感，`<textarea>` 归一换行后在 Windows 仅改名即可误入宽松校验分支；
  - `routes.ts:1113` 直接强转 `body.override`，缺失 `name` 在 `SKILL_NAME_RE.test(undefined)` 强转为 `"undefined"` 通过校验，数字型 `whenToUse`/`content` 触发未捕获 `TypeError`；
  - `host.ts:334` 传原 `override` 而非合并后的字段，省略 `description` 会崩 `createSkillLocked`；
  - `readItemRecordRaw` 未检查 `expiresAt`（可接受已过期 >30 天候选），且大小写不敏感文件系统上传入大写 UUID 会破坏 `ghostIds` 精确去重；
  - `accept()` 与 `dismiss`/`suppress`/`clearPending`/`removeSession` 未串行互斥，并发时已删候选仍可落盘正式技能。
- **修复**：在 `routes.ts` 严格校验 `body.override` 白名单字段与类型、在 `validateSkillFields` 补 `typeof input.name !== 'string'` 守卫；比较正文前归一 `\r\n`→`\n`；`readItemRecordRaw` 拒绝过期项并校验精确 UUID（或在入口统一小写）；`accept` 传合并后的 `SkillInput` 并与 store 写锁串行化。

#### I11. `host.accept()` 落盘后清理/广播未捕错、并发双击误报不存在，以及 `void emitChanged()` 无 `.catch()`
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:163-173,187-206,314-344`
- **机制**：正式技能写盘后 `deleteSuggestion`/`emitChanged` 若遇 Windows `EBUSY` 或读取失败，会向已成功的保存返回报错；并发双提交中后到达的请求在 `readSuggestion` 得 `undefined` 时返回「候选不存在」而非 `alreadyCommitted: true`；`void emitChanged()` 未挂 `.catch()`，若 `skill-local-state.json` 损坏会触发 `unhandledRejection` 杀掉 Host 进程。
- **修复**：在 `emitChanged` 内部兜底 catch；写盘后清理与广播各自 `try/catch`；`readSuggestion` 为 `undefined` 时二次复查 `findSkillBySuggestionId`。

#### I12. 直接会话 RPC 未拦截内部保留槽前缀 + 工具 `execute()` 缺身份纵深校验 + 宿主未就绪返 400 而非 503
- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts:1772-1804`、`dsh-plugin-huaanwork/src/huaanwork-guardrails/skill-discovery-tools.ts:116-188`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:132-135`
- **机制**：一旦 `<profileDir>/workspace-skill-discovery` 在首次运行后落盘，`POST /session/send` 传入 `huaanwork-skill-discovery-slot` 会直接穿过 `writableRootForSession` 以普通全权工具创建持久活体 agent，永久卡死后台发现槽；`skill-discovery-tools.ts` 未像 `org-tools.ts`/`query-tools.ts` 一样在 `execute()` 内核验 `exec.agent` 与 `isAgentToolAttached`；`requireSkillDiscoveryHost()` 抛普通 `Error` 映射为 HTTP 400 `store-error` 而非 503 `runtime-unavailable`。
- **修复**：在 `sessionSend`/`Resume`/`Open`/`Remove`/`Cancel` 入口拒绝 `isSkillDiscoverySessionId` / `isKbOrganizeSessionId`；在两个工具 `execute()` 内校验会话 ID 与附件；`requireSkillDiscoveryHost()` 抛 `RouteError(503, 'runtime-unavailable', ...)`。

#### I13. 核心引擎边界与性能缺陷合集（`collector` / `index-store` / `suggestion-store` / Windows 路径）
- **位置**：`collector.ts:595-635,640-690`、`host.ts:257-260,371-384`、`index.ts:513-516`、`sessions.ts:1075,1364-1375`、`index-store.ts:413-431,448-473,520-563`、`suggestion-store.ts:517`、`turn-scheduler.ts:240,293`
- **子项**：
  1. **热关未清 `osIdleTimer` 与 `disposed` 漏守卫**：关闭开关后已装填的 30 s 定时器仍会结算落盘 `observations.json`；`ackOsDisclosure`/`onSettingsChanged` 在 `dispose()` 后仍可能调 `syncOs()` 重拉 worker。
  2. **子会话上卷范围过宽且缺专家团判定**：`hasActiveChildRuns` 未按 `turnAnchorId` 过滤，同一会话历史上若有卡在 `stopping` 的子运行会永久冻结该会话后续所有回合结算；`finalizing` 竞态可能漏结算；且未纳入 `ctx.huaanworkExpertTeamRuns.hasActiveForSession(rootId)`，串行专家团成员间隙可能提前劈开回合。
  3. **`removeSession` 清理 fire-and-forget**：删会话返回成功时暂存撤销与索引落盘可能尚未完成，且未级联 `descendants`。
  4. **`index-store.ts` 并发与性能**：`flush()` 用 `if (flushing)` 而非 `while (flushing)` 存在两写重叠乱序 rename 风险；`load()` 在启动并发写/删后盲覆 `units`；`contributingSessionIds` 仅采 14 天样本但 `snapshotClusterSamples` 取 30 天样本；`findEligibleClusters` 在 `isClusterEligible` 之前对所有簇全量做 O(clusters × skills) `Set`-allocating Jaccard，在 2,000 条满载时威胁 2 s 存活探针。
  5. **跨模块故障传播与 Windows 路径大小写**：损坏 `skill-local-state.json` 会拖垮只读 `GET /list` 与 `readEligibilitySnapshot`；Windows 下 `TurnScheduler` `rootWriters` 未对路径做大小写归一。
- **修复**：逐项补齐定时器取消与 `disposed` 守卫、按回合锚点与 `expertTeamRuns` 精确判定活跃子运行、删会话有界 await 清理、`while (flushing)` + 前置 `members.length < 3` / `isClusterEligible` 剪枝 + 14 天/30 天口径统一、`committedSuggestionIds()` 捕 `CorruptSkillLocalStateError` 降级空集（`accept` 仍 fail-closed），并在 `win32` 规范化 `rootWriters` 键大小写。

#### 客户端 UI、状态同步与样式

#### I14. Windows 专用 UIPI / UAC 说明在 macOS `active` 状态下无条件展示
- **位置**：`dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx:1360-1362`、`dsh-plugin-huaanwork/src/client-huaanwork/SkillsView.tsx:801-803`
- **机制**：两处仅判断 `state === "active"`（未检查 `platform === "win32"`），导致 macOS 活跃用户看到「管理员提权窗口受 UIPI 限制自动跳过（普通权限即可运行，不弹 UAC）」。
- **修复**：增加 `platform === "win32"` 门控并补 macOS 负向断言。

#### I15. `.btn-dark:disabled` 与 `.filter-tab:disabled` 无禁用样式，长正文锁定门禁视觉上看似可点击
- **位置**：`dsh-plugin-huaanwork/src/client-huaanwork/styles.css:1825-1850`
- **机制**：长正文（>12 行）未展开或 Host 断连时，主按钮「确认保存至本地」（`.btn-dark`）与次按钮（`.filter-tab`）仍全不透明并显示 `cursor: pointer`。
- **修复**：添加 `.btn-dark:disabled, .filter-tab:disabled { opacity: 0.5; cursor: default; }` 并重跑 `gen:styles`。

#### I16. 前端状态同步与交互缺陷合集
- **位置**：`App.tsx:2007-2025,5576-5609`、`Settings.tsx:605-626,669-767`、`SkillsView.tsx:157,177-205,246-265,745-812`、`SkillEditorModal.tsx:39-51`
- **子项**：
  1. **`activeDraftSessionIds` 过时**：收到 `skill/confirm`/`skill/success`/`skill/notice`/`agent/confirm`/`agent/changed`/`agent/notice` 时未刷新 `skillSuggestions`，创建确认卡在场时空闲停靠卡仍会弹出，创建结束后停靠卡也可能被永久误抑。
  2. **乱序 RPC 覆盖新操作**：直达权限页并发双发 `settings.get` 且与 `skillSuggestion.list` 均缺单调序号守卫，用户快速操作后晚到响应会将 UI 覆回旧值。
  3. **乐观 `overlay` 永久遮蔽**：仅在 `overlay.field === base.field` 时清除，若真实状态迁移到第三态（如 `active` → `degraded`），旧乐观值永久残留。
  4. **Windows 折叠态丢失与断连按钮未禁**：`disclosureCollapsed` 随 `SkillsView` 卸载重置，每次切回技能页重弹披露卡；「重置过滤状态」与「一键清空」未接入 `suggestionsUnavailable`（且 0 条待确认时「一键清空」仍可打开确认框）。
  5. **错误覆写、成功卡叠层与计数口径**：同字段多条 `fieldErrors` 被最后一条覆盖；切到另一空闲会话时未清 `suggestionSuccess`，且同会话 ≥2 条候选时成功卡与下一张建议卡双叠；「当前已忽略 N 项」仅计永久抑制未含 14 天冷却，与重置范围口径不一。
- **修复**：在草稿终/始事件触发 `refreshSkillSuggestions()`；为 `Settings`/`SkillsView` 补 `seqRef` 与卸载取消；父控模式直接经 `onSuggestionsPatch` 取消重复 `overlay`；将 `disclosureCollapsed` 提升至 `App.tsx` 并补禁用态；同字段错误用 `；` 拼接；`dockLifecycleKey` 变化即清 `suggestionSuccess` 且与建议卡互斥展示；明确区分/统计冷却与永久抑制计数。

#### 测试与 CI 质量

#### I17. CI 盲区、空洞/易抖测试与 Windows 兼容问题
- **位置**：根 `package.json:770-779`、`.github/workflows/ci.yml`、`packages/huaanwork-policy/src/decide.test.ts:479-514`、`dsh-plugin-huaanwork/tests/os-observer/os-observer-worker.spec.ts:154-239`、`dsh-plugin-huaanwork/tests/huaanwork-host/skill-discovery-index.spec.ts:654-677,690-704`、`dsh-plugin-huaanwork/tests/os-observer/os-observer.spec.ts:2746-2755`、`dsh-plugin-huaanwork/tests/huaanwork-host/skill-discovery-store.spec.ts:404,434,461`
- **子项**：
  1. 根 `package.json` 的 `check` / `typecheck` 及 `.github/workflows/ci.yml` 未执行 `@huaanwork/policy` 的 `decide.test.ts`。
  2. `os-observer-worker.spec.ts` 只测 `click`，完全未测 `keydown`/快捷键/打字突发/拖拽/滚轮（因而漏掉了 C2/C4）。
  3. `skill-discovery-index.spec.ts:690-704` 用实钟 `120 ms` 测试 `2,000 ms` 防抖取消属于**空洞测试**；同时 `:654-677` 的 `<100 ms` 真实磁盘中位数与 `os-observer.spec.ts:2746-2755` 的 `5 ms` vs `25 ms` 实钟竞态在 CI 负载下易抖动。
  4. `skill-discovery-store.spec.ts:404,434,461` 无条件调用 `symlinkSync`，在无管理员/开发者模式的普通 Windows 机器上会报 `EPERM`。
- **修复**：接入 `@huaanwork/policy` 检查至根 gate；补齐 worker 全事件单测；用 `vi.useFakeTimers()` 与显式 Deferred gate 消除空洞和实钟抖动；为 `win32` 保护文件 `symlinkSync`（目录用 `'junction'`）。

---

### 4.3 Minor（可顺手优化）

- **M1. `docs/tech-debt.md:45` 路径错误**：`Files` 列误写为 `dsh-plugin-huaanwork/patches/uiohook-napi@1.5.5.patch`，实际位于仓库根 `patches/uiohook-napi@1.5.5.patch`。
- **M2. `settings.set` 热触发漏平铺字段**：`dsh-plugin-huaanwork/src/huaanwork-host/routes.ts:575-583` 键白名单漏了兼容平铺字段 `base_url`/`model`。
- **M3. OS `single-session` `evidence.sessionCount` 口径偏差**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/index-store.ts:555` 对 3 分钟间隔触发的 `single-session` 仍按 10 分钟间隔计算，低报片段数；应按 `triggerKind === 'single-session' ? 3 * 60_000 : 10 * 60_000` 计算。
- **M4. `uiohook-napi` 依赖未精确锁版本**：`dsh-plugin-huaanwork/package.json:505` 使用 `^1.5.5` 而非精确 `"1.5.5"`（与 `fs-ext`/`koffi` 和 `prepare-uiohook-native.ts` 的精确版本要求不一致）。
- **M5. 超长纯 ASCII 应用名 `app:<slug>` 被拒收**：`dsh-plugin-huaanwork/src/os-observer/app-id.ts:25-28` vs `sanitizer.ts:72` —— 超 64 字符的纯 ASCII 应用名 `app:<slug>` 会被 sanitizer 拒收而普通动作仍入库；建议截断或走 `app-<12hex>`。
- **M6. 状态裁剪与幂等细节**：`suggestion-store.ts:491-536` 已过期 `state.cooldowns` 键未定期裁剪；`collector.ts:639-644` `episodeSeq` 重启归零会复用当日 `os-episode:YYYY-MM-DD:1`；`collector.ts` 缺对时钟回拨的片段切分；`host.start()` 重入缺少幂等保护。
- **M7. 死代码与纵深一致性**：`dsh-plugin-huaanwork/src/huaanwork-guardrails/limits.ts:57,159-170` 中 `anonymousDiscoveryToolSteps` 属不可达死代码；`present-as.ts:242-254` 的 `run_code` 拒绝也可对称跳过后台槽 `session/end` 广播；`writable-root.ts:97` 可改用 `lstatSync` 拒符号链接。
- **M8. UI 细节**：`SkillSuggestionCard.tsx:86` 重复步骤文本 React `key` 冲突、末尾单个换行符多算 1 行；`Settings.tsx:669` 未展示 `stateCorrupt`；`SkillsView.tsx:781` 未展示 `osStatus.detail`；`App.tsx:5293-5312` 侧栏角标对读屏器隐藏；`styles.css:6218-6265` 缺 `overflow-wrap: anywhere` 且成功卡标题仍继承 `--approval` 琥珀色。
- **M9. Windows 体验细节**：`os-observer-worker.ts:130-146` 中 `libuiohook` 仅 0 像素位移发 `click`，1–11 px 触控板微抖动既不发 `click` 也不发 `drag`；Windows UWP 应用聚在 `applicationframehost`；`uiohook_worker.c:105-150` 启动失败分支未持锁 signal condvar（已有 1,500 ms 超时兜底）。

---

## 五、修复优先级路线图与复审退出门禁

### 5.1 分批修复建议

1. **第一批（数据安全与隐私硬阻断，必先修）**：
   - `C1`（`runner` 改删单会话子目录 `join(sessionLogDir, SKILL_DISCOVERY_SESSION_ID)`）；
   - `C2`–`C4`（OS 打字突发快照归因 + 空标题/长标题 fail-closed + 中文本地化/带版本号敏感应用黑名单 + 过滤修饰键与 `AltGr`）；
   - `C5`（`selectDiscoveryModel` 过滤空 `model` 与非法 URL + 设置变更热取消在途槽）；
   - `C6`（`mask-secrets.ts` DSN/`sk-`/Cookie/中文 JSON/截断 PEM 补洞）；
   - `C7`（提示词注入正则 + frontmatter 扫描 + `<untrusted_observation>` 围栏转义）。
2. **第二批（状态机、退出预算与契约健壮性）**：
   - `C8`（单次决策闩 + 写锁内 `shouldCommit` 与写后取消回滚 + `settledByEmit` 防配额空转 + `cancelForSession` + `clearPending` 防立刻重生成）；
   - `C9`（`runner.dispose()` 有界退出 + 90 s `timer.unref?.()`）；
   - `I1`–`I13`（`input_helper.c` 补丁、CG 高层安全窗检查、`quitting` 守卫、AX 超时、`mousemove` C 层过滤、`STRUCTURED_LINE_RE`、`TurnScheduler` `onPreempt` 顺序、`POST /accept` 运行时校验与 CRLF 归一、保留前缀会话 RPC 拒绝、`execute()` 身份校验、503 状态码、`collector`/`index-store`/`suggestion-store` 并发与性能修复）。
3. **第三批（UI 准确性与 CI 回归护栏）**：
   - `I14`–`I17`（macOS 去除 UIPI 文案、`.btn-dark:disabled`/`.filter-tab:disabled` 样式、`activeDraftSessionIds`/乱序 RPC/`overlay`/`disclosureCollapsed`/错误拼接/成功卡叠层修复、补齐 Windows 与单架构 macOS 打包校验、根 gate 纳入 `@huaanwork/policy`、改造 worker/index/store 测试）。
4. **顺手清理**：`M1`–`M9`（可随相关批次一并闭环，或登记为非阻断后续项）。

### 5.2 复审退出门禁

满足以下条件后方可重审并放行合入 `master`：

1. `C1`–`C9` 全部修复并附带对应正向/负向回归单测（特别覆盖长/中文路径碰撞、跨窗打字突发、长无痕标题、本地化/带版本号密码管理器、`AltGr`/纯修饰键、运行中 `base_url` 改公网、`mask-secrets` 绕过、`[propose, skip]` 双写、无 emit 空转、`clearPending` 重触发与 90 s 挂起退出）；
2. `I1`–`I17` 完成修复或对明确延后项给出书面 Owner 裁定并登记 [tech-debt.md](../../tech-debt.md)；
3. `corepack yarn check`（含 `@huaanwork/policy` 测试与类型检查）、`dsh-plugin-huaanwork` 全量单测及 macOS OS 观察定向真机复验（至少覆盖修复后的 `foreground-window` 空标题 fail-closed、无虚假 `os:shortcut:mod+3675`、本地化敏感应用拦截）均通过；
4. Windows 实机、macOS 签名公证干净系统 TCC、C.5 真实密码管理器负对照、C.3 `skip` reason 与静态 `libuiohook` LGPL 合规继续按发版门禁跟踪，不因合入 `master` 自动解除。

---

## 六、总体评估（Assessment）

- **Ready to merge?**：**No — 需修复关键缺陷后再合并（With fixes required）**
- **评审结论**：本分支整体架构分层清晰、与既有底座（`TurnScheduler`、三处缺根 fail-closed、`skills-host` 幂等写盘、Electron `utilityProcess` 隔离）衔接严谨，测试规模与文档诚实度高；但深度审计暴露出 **9 项 Critical 级别实锤缺陷**（含中文/长路径下递归清空用户聊天日志的直接数据丢失风险、中文本地化密码应用/带版本号密码管理器/长标题无痕窗/跨窗打字突发/`AltGr` 扫描码多条隐私泄漏路径、运行中修改 `base_url` 本地→公网外泄、多处 `mask-secrets` 与反注入绕过、`clearPending`/无 emit 配额空转以及 90 s 无界退出等待）。上述 Critical 项及主要 Important 项均有明确、低风险的局部修复方案，建议集中修完并补齐回归单测后再合入 `master`。

---

## 七、独立复核与校准（2026-12-29，控制器自证 + 7 个只读核验席）

**方法**：按文件面拆 7 个只读核验席（OS worker / 前台探针 / 脱敏与反注入 / runner 状态机 / store 与路由 / 客户端 UI / 原生补丁与 CI），逐条要求真实 `file:line` + 代码引用或实证输出；控制器对**全部 Critical、全部反转性结论（误报/降级）、以及全部"修复方案有害"警告**独立复算，不采信席方单方结论。正则与脱敏类用真实模块在 `/tmp` 实证执行；碰撞阈值用复刻 `discoveryProjectKey` 实测。

### 7.1 基线回执复算（控制器自跑）

| 项 | 结果 |
| --- | --- |
| `git diff --shortstat 0ba062054c..8dc14524fd` | 110 files, +34,504 / −309 ✅ 与 §1.1 一致 |
| `deepseek-harness/` 子模块 | 零修改 ✅ |
| `git diff --check` | exit 0 ✅ |
| `corepack yarn workspace @huaanwork/policy test` | **71 tests / 69 pass / 2 skipped / 0 fail**，exit 0 ✅ 与 §1.1 一致 |

### 7.2 分级校准总表

原判 **9 Critical / 17 Important / 9 Minor**。校准后：**1 Critical / 14 Important（合并前必修）/ 其余降 Minor 或驳回**。

| 原编号 | 原判 | 校准 | 依据（控制器自证） |
| --- | --- | --- | --- |
| **C1** 递归删项目目录 | Critical | **Critical 成立** | 实测复刻编码：`/Users/amonmiao/公司文档/财务部门/二零二六年度/智能办公平台建设项目/华安工作桌面端数据/本地数据目录/.huaanwork/profiles/desktop`（**39 个中文字符**）→ 四个根 encLen 253/262/263/269 全部截断为同一 key `…-desktop-workspa--`。数据目录用户可选（`desktop-data-directory.ts:243-249` 读 `state.activeHome`）。`runner.ts:214,338` 对**项目级**目录 `rm(recursive)`，与自身注释"定向删除本槽会话日志目录"不符。原估"45–50 中文字符"略偏高（实为 ~39–40），属数字不精确非误报。全仓新增代码仅此两处递归删除。 |
| **C2** 跨窗打字归因 | Critical | **Important** | 机制成立：`os-observer-worker.ts:115-127` keydown 全程不查窗，`:87 emitAction` → `:43 probe.query()` 才查；1.2 s 定时器真实（`:126`）。但控制器读 `emitAction` 载荷确认：仅 `action`（量级桶）+ `durationMs`，**敏感应用名/标题/字符均不落盘**（记的是新窗口的名/标题）。故非"Critical 隐私泄漏"，是归因错位 + 违反 §6.2(3) 捕获侧丢弃契约。引用行号 69-84 不含 `probe.query`（实为 `:43`）。 |
| **C3-1** queryAx 空标题 | Critical | **Important** | 成立：`foreground-window.ts:284-294` 主路径 `let title=''` 后直接 `return {kind:'ok',…,title}`；`:368 if (axResult.kind==='ok') return axResult` 使回退的空标题 fail-closed（`:346`）永不生效。1024 B 缓冲真实（`:192-193`）。**但**应用名黑名单仍生效，泄漏面为"某应用有活动"；真机证据显示默认 Chromium 是 `AXFocusedApplication` 直接 -25212 走回退，主路径空标题需"应用可读而窗口标题不可读/超长"。原引用 86-96/175-188 是 Win32 段与预热，`queryAx` 实为 252-305。**修复须有意更新既有契约**：`tests/os-observer/os-observer.spec.ts:822-831` 两处显式断言 `{kind:'ok',…,title:''}`。 |
| **C3-2** Win32 截断 + unknown | Critical | **Minor（含误报）** | 512 缓冲真实（`:93-94`），但 `SENSITIVE_TITLE_RE`（`sanitizer.ts:38-39`）**无 `$` 锚**、任意位置匹配，需页面标题 ≳490 码元才挤掉后缀，可达性低。**"appName 失败回落 unknown 绕过黑名单"对 Win32 是误报**：`:101-102 if(!ok) return {kind:'uipi-skipped'}`、`:96-98 titleLen<=0` 同样 fail-closed（控制器自读确认）；`||'unknown'` 仅 basename 为空时触发，unknown 回落只在 macOS。各浏览器后缀位置无 Windows 实机 → UNVERIFIABLE，属既有 BLOCKED 门禁。 |
| **C3-3** 本地化/带版本号黑名单 | Critical | **Important（规格契约违规）** | 成立且违反 §6.2(3) 明列的 macOS Keychain Access / Passwords。`sanitizer.ts:20-35` 为纯英文精确集合；实证 ACCEPTED：`密码`、`钥匙串访问`、`凭据管理器`、`1Password 7`、`1Password 8`、`Bitwarden Desktop`、`Enpass`、`LockApp`、`LogonUI`。**误报部分**：`CredentialUIBroker`、`consent.exe`、`Keychain Access`、`Passwords`、`1password.exe`（已去 .exe）、`HuaAnWork` 均已被丢弃。`KeePass 2`/`1Password 7` 在标题含 `vault`/`password` 时被标题正则拦，中性标题才放行。`collector.ts` 实为 **228-240**（非 211-223），其去 .exe/去 `app:`/查 action 缺口在活链路不可达（收的是 sanitizer 后派生 id），属纵深防御。 |
| **C4-a** AltGr 字符脱盲 | Critical | **驳回定性 / Minor** | **定性误报**：规格 §6.2(2) 第 207 行**明确允许** `os:shortcut:<mod>+<key>`；keycode 是物理扫描码非可打印字符，`EVENT_KEY_TYPED` 已被 patch 删除，零 keychar。真实问题是 Windows 国际布局把普通字符输入记成快捷键噪声（且 AltGr+Tab 误判 `os:switch-app`），属信号质量。Windows 实机 BLOCKED，仅代码层可证。 |
| **C4-b** 纯修饰键 | Critical | **Important** | 成立，**真机证据真实**：`acceptance.md:1122`（§16.4 P1）`toolBackbone` 逐字含 `"os:shortcut:mod+3675","os:copy"`（两次）。`dist/index.d.ts:170 Meta:3675`；`mapShortcut:94 const mod=Boolean(ev.metaKey||ev.ctrlKey)` 无修饰键过滤；`darwin/input_hook.c:351-355` 对 `kVK_Command` 确实产 `EVENT_KEY_PRESSED`。门击穿成立：`collector.ts:117-130` folded=3、semanticKinds=2；`index-store.ts:237-242`（非 242-246）length≥3 + 2 类 → 单应用单次 Cmd+C 即过门。属信号质量非隐私/数据丢失。 |
| **C5-1** 空 model 占位烧配额 | Critical | **Important（两处驳斥）** | 主体成立：`settings.ts:78-84 DEFAULT_ENTRY{model:''}`、`:69 DEFAULT_BASE_URL='http://127.0.0.1:11434/v1'`；`runner.ts:113/121 firstLan` 确实优选它；`:259 consumeDailyQuota` 在 `:270 followup` 之前，失败只记 5 分钟退避，**无回退到云端条目**，违反 §6.4(4)。**驳斥①**"几秒烧光 5 次"：`index-store.ts:537` 退避门 + `:589` 5 分钟 → 实际约 25 分钟。**驳斥②**"main-session endpointTier undefined 落公网"：控制器自读 `index-store.ts:573-578`，main-session **恒赋** `'local-lan'|'remote'`，只有 os-activity 才 undefined → 不可达。 |
| **C5-2** 运行中改 base_url 外发 | Critical | **Important** | 成立：`model.ts:299` 每次 `stream()` 都 `readHuaanworkSettingsSync`，`:301 resolveSessionModel` 只按 id 取条目不钉 base_url；`host.ts:380-387` 仅 `enabled true→false` 才 `onDisabled()`。违反 §10(4)。窗口窄（秒级 + 需用户正好改该条目），非 Critical。 |
| **C6** 密钥脱敏绕过 | Critical | **Important（含 2 处误报）** | 控制器用**真实模块**实证：`sk-proj-…_T3st`、`sk-ant-api03-…_9QxWvA`、`postgres://admin:s3cr3t@10.0.0.5:5432，然后`、`` `redis://:pass@10.0.0.5:6379` ``、`{"密码":"s3cr3t"}`、`{"Cookie":"abc123"}`、`{"Set-Cookie":"sid=zzzTOPSECRETzzz"}` → **全部 UNCHANGED 全明文**。**误报①**"密码含 @ 会 throw"：实测 `postgres://admin:p@ssw0rd@…` → `postgres://****:****@…` **已正确脱敏**（WHATWG URL 按最后一个 @ 切 userinfo）。**误报②**`{"Cookie":"session=secret"}`：内层 `session=` 已被 NAMED_SECRET 命中，密钥已脱敏。真实机制是中文标点/反引号被吞进**端口** → `new URL` 抛 → `mask-secrets.ts:46-47 catch{return raw}`。`password="my secret pass"` 为**部分**脱敏（残余泄漏）；截断 PEM 每行 ≥32 alnum 段仍被打码、密钥不可重建 → 低危。数据路径：用户聊天原文/子会话 prompt/OS 标题 → 本机 `0o600` observations.json → 模型端点（公网需 `allow_network`）；**不作用于模型提案**（正确）。 |
| **C7-1** scripts/ 前缀绕过 | Critical | **Important（原修复方案有害）** | 成立：`./scripts/`、`../scripts/`、`foo/scripts/`、`[run](scripts/x.sh)`、`scripts\evil.ps1` 全 BYPASS。**但原提议把 `/`、`(` 加进前缀类会连带拦 `https://…/scripts/x.js` 文档链接**，违反 §7.3 第 395 行明令"不得一刀切拦文档链接"及 `runner.spec.ts:645` 契约。须改用"先剥 http(s) URL 再测 scripts[/\\]"的窄修复。 |
| **C7-2** pwsh/iwr/irm/短参 | Critical | **驳回（规格范围缺口，非实现违规）** | 规格 §7.3 第 395 行**冻结的正则清单与代码逐条一致**（`curl\b`/`wget\b`/`Invoke-WebRequest`/`Invoke-RestMethod`/`powershell\s+.*-enc`/`(?:bash|sh|zsh)\s+-c\b`）。且 `powershell -EncodedCommand` **已被拦**（`-enc` 大小写不敏感子串）、`bash -lc "curl…"` **已被 curl 规则拦**。扩清单属**修改冻结规格**，需 owner 裁定 → 延期登记。 |
| **C7-3** description/whenToUse 未扫 | Critical | **Important（原修复方案有害）** | 成立：`:70-73` 只扫 `input.body`；二者原样进 frontmatter（`skills-host.ts:400-403` → `markdown.ts:98-99`，无转义）。**但全量外联扫描 whenToUse 会打红既有契约** `runner.spec.ts:693-699`：`whenToUse:'当用户要 bash -c 排障时'` 断言 `toEqual([])` —— 这是**合法触发场景描述**。须窄化：结构禁令扫 description/whenToUse，外联禁令仍只扫 body。 |
| **C7-4** 围栏逃逸 | Critical | **Minor** | 机制成立（`runner.ts:395` 直拼 JSON.stringify，`<`/`>` 不转义），但规格 §10.3 **明确定性为纵深防御**；硬门是 8 KiB + 校验器 + >12 行禁点确认 + 默认未启用 + 二次人工审阅。 |
| **C8-1** 孤儿卡 + skip 冷却 | Critical | **Important** | 成立：`suggestion-store.ts:507-529 putProposal` 无 shouldCommit 钩子；`runner.ts:463-468` 写后复核失败**不删文件**。**skip 侧更严重**：`:488-493 await recordModelSkip` 后**无二次复核**，锁等待期被抢占仍落 7 天冷却，直接违反 runner 头部不变量 4。原引用 `:482` 实为 `throw err`。既有 `runner.spec.ts:2540-2574` 断言 0 通知/0 冷却/0 退避但**不要求删盘** → 补删不破测。 |
| **C8-2** [propose,skip] 双写 | Critical | **Minor** | 机制成立但措辞不准：`tools/src/index.ts:1313` 默认 `exclusive`（emitTool 未声明 isConcurrencySafe）→ 是**顺序两棒**非并发；`tool-calls.ts:88-99` 循环内 `concluded ||=` 无 break。危害有限：pending 卡仍有效（`scanPending` 不看冷却），只多一条被 pendingFingerprint 覆盖的冷却。 |
| **C8-3** 无 emit 空转 | Critical | **Important** | 成立：`runner.ts:297-298` 无错无拒绝即 `clearTransientBackoff` → `:345 releaseSlot` → `index.ts:520 releaseAndDrain` → `sessions.ts:1465 reevaluateSkillDiscovery` → `collector.ts:459` 同簇立即重排队；纯文本答复（`agent.ts:550 toolCalls.length===0→completed`）不产 error。**"几秒烧光"夸大**：每轮一次真实推理 + `:159 hasDailyQuota` 硬闸 5 次/日。 |
| **C8-4** 删会话复活 | Critical | **Important** | 成立：`collector.ts:759-797 onSessionRemoved` 不取消 runner；墓碑（`:556/:558`）只拦采集不管在途写 → 已删会话的 `sampleTitles/contributingSessionIds` 仍可能落新卡。**"持续烧配额"夸大**：`index-store.ts:597 removeSession` 后该簇不再达标，只有已快照的排队项各再跑一次。 |
| **C8-5** clearPending 立即重生成 | Critical | **驳回（误报，规格明文要求）** | 控制器自读规格 §8.1 第 414 行：**明文要求**"不写入冷却/抑制"且二次确认文案逐字为「…若后续再次高频重复，仍可能重新生成建议。」；第 283 行**强制** clear-pending 使 `pendingCount<10` 后异步重评。`SkillsView.tsx:1095` 文案与规格逐字一致。实现**符合规格**，至多是"立即 vs 后续"的 UX Nit。 |
| **C9** 90 s 无界退出 | Critical | **Minor（机制错误 + 原修复方案危险）** | **驳斥①**"dispose 不能提前结束 race"：`runner.ts:512 currentCancel?.('dispose')` → `:174 agent.cancel({kind:'hook'})` → `agent.ts:180 phase.abort.abort(cause)` 立即中止 fetch/SSE → `whenIdle` 结算 → `:286 race` 立刻 settle，**不必等 90 s**（`runner.spec.ts:1925` 注释与断言正是此语义）。**驳斥②**"挂死"：`shutdown.ts:4 DESKTOP_SHUTDOWN_TIMEOUT_MS=5_000` + `:86 exitOnce` 硬兜底（控制器自读）。真实残留：`host.ts:402 await runner.dispose()` 无界（对比 `knowledge/host.ts:1852-1858` 有界 race）、createAgent 窗口不可取消、`:264-267` 计时器缺 `.unref?.()`。**危险警告**：给 `runner.dispose()` 加有界 race 会破坏头部不变量 2 与 `runner.spec.ts:1912-1932`（控制器自读：显式断言 `disposeResolved===false` 直到 handle.dispose 完成）；Host 交接后旧批次晚到 `rm`/删三表/`releaseSlot` 会打到复用同一固定 sessionId 的新批次。要限时**必须同时引入代际令牌** → 本次只做 `.unref?.()`，结构性缺口延期登记。 |
| **I1** TCC 弹窗 + 句柄泄漏 | Important | **Minor（延期）** | 事实成立（`input_helper.c:62 kCFBooleanTrue`、`:72` 后无 `CFRelease(options)`；调用链 `input_hook.c:1213` ← **`src/lib/uiohook_worker.c:106`**，非评审写的 `src/darwin/`）。但正常流程**不可达**：`supervisor.ts:163 !perm.tccGranted → permission-required` 不 fork；`permissions.ts:31 isTrustedAccessibilityClient(false)` + `:22 CGPreflightListenEventAccess` 双被动探测。utilityProcess 与 Main 同 bundle、TCC responsible process 相同。**且改 patch 会直接打红 `uiohook-patch.spec.ts:104-107` 的 `diffFiles` 严格等于断言**，并牵动 LGPL 修改声明与 notices 重生成 → 延期。 |
| **I2** CG 盲跳非 0 层 | Important | **Minor（含误报）** | `:320-321 if(layer!==0) continue` 成立、无高层 owner 检查、`:313` 只传 OnScreenOnly(1)。**"未传 ExcludeDesktopElements"是误报**：桌面/壁纸层为**负值**，已被 `layer!==0` 排除（控制器自读确认）。张冠李戴可达性低：回退仅在系统级 AX 失败时启用，SecurityAgent 前台时主路径通常给出其名并被 `sanitizer.ts:31-32` 丢弃。行号实为 307-360。 |
| **I3** quitting 守卫 | Important | **Minor（场景不可达）** | 字面成立（`electron-runtime.ts:1031-1033` 无守卫）。但 `prepareToQuit` 仅由 `shutdown.ts:45-52` finish 调用，此时 Host 树已 dispose（`host.ts:391 disposed` 阻断 syncOs），紧接同 tick `native.exit(code)`=`app.exit(code)`。廉价防御可顺手加。 |
| **I4** stopFn flush + AX 超时 | Important | **Minor（含误报）** | `os-observer-worker.ts:156-161` 确实先 flush 再 `sanitizer.dispose()` 丢弃；但 `:80 if(burstCount<=0) return` 意味着仅 1.2 s 内有未结算突发才探测（评审漏读）。`AXUIElementSetMessagingTimeout` 全仓 0 命中，确认缺失。**"触发 SIGKILL"是误报**：控制器 grep 确认 supervisor 只有 `:267/:431 r.child.kill()`（utilityProcess→SIGTERM），os-observer/electron-runtime **无 SIGKILL**；真实后果是 `:435-445` 硬 deadline reject + 有界诊断。 |
| **I5** crashTimestamps + unsupported | Important | **Minor（含误报）** | 无 finally 属实（实为 `supervisor.ts:469-484`）。**"门禁分支 applyGateBlock 被跳过"是误报**：`:480` 已先 applyGateBlock，超时仅换 detail；`os-observer.spec.ts:2196-2201` 断言 reject 后仍 `permission-required`。disable 分支 `:471` 已先置 disabled，只丢 `:473 crashTimestamps=[]`。`host.ts:225,244-245` catch 返回 `state:'unsupported'` 属实 → 值得修（回落 getStatus）。 |
| **I6** 原生高频 mousemove | Important | **Minor（延期）** | `addon.c:11-27` 不过滤类型、`:16-18` 把 DRAGGED 改写为 MOVED、`:197 max_queue_size=0` 确为无界。但**"120–1000Hz 烧 CPU/GC"无任何量级证据**；worker 零 mousemove 监听，无监听者 emit 开销很小。改 patch 同 I1 会打红严格断言 + LGPL → 延期。 |
| **I7** 打包校验漏 uiohook | Important | **Minor（含误报）** | Windows 漏查成立（`verify-packaged-runtime.ts:198-204,815-819`）；单架构 macOS 漏查成立（`:807-824`，`:839 arch===4` 才跑 FORBIDDEN），但缓解已存在（`package.json:216-217` 先跑 `prepare:os-observer-native` + `assertPatchedSource` fail-closed；`uiohook-patch.spec.ts:161-164` 断言 installed 无 `build/`）。**"漏两个 spec 是门禁缺口"为误报**：二者被 ubuntu `yarn check` → plugin `test` 的 `vitest.config.ts:12 include:['tests/**/*.spec.ts']` 覆盖。 |
| **I8** STRUCTURED_LINE_RE | Important | **Important（规格一致性）/ 实际风险 Minor** | 成立：规格第 **260** 行冻结式 `/^\s*(?:[-*+]|\d+[.)])\s+/m`，实现 `index-store.ts:34` 丢了 `\s+`；实测 `**加粗**`/`-foo`/`+1`/`1.5` 全 true。**"自动绕过质量门"夸大**：`computeClusterSimilarity:211-212` 对无工具结构化单元仍要求 intentTokens Jaccard ≥0.60（需 5 条近重复）；`meetsOsQualityGate:237-242` **根本不读** `hasStructuredConstraints`，OS 通道不受影响。修复与既有夹具兼容（`- 甲`、`1. 第一步` 均带空格）。 |
| **I9** onPreempt 顺序 | Important | **驳回（生产不可达）** | 顺序确为 `onPreempt?.()` → delete → `activeTurns-=1`，但两个生产回调都不可能同步 release 或抛出：`runner.ts:207 → triggerCancel`（cancel 包在 `:173-177 try/catch`，release 只在 finally 微任务后）；`organizer.ts:737-739 void cancelForKbInternal(...).catch(...)`（async 同步段无 release）。全仓无 abort→release 同步链。可选廉价加固。 |
| **I10** accept 五处边界 | Important | **拆分：b/c Important，a/d/e Minor** | (a) CRLF 失配确实落宽松支，但正文入库前已过完整校验且内容未变 → 真实损失仅 whenToUse 可被清空 + 8→64 KiB；客户端总发完整 override。(b) **成立**：`routes.ts:1119` 纯断言；实测 `SKILL_NAME_RE.test(undefined)===true`，但仅缺 name 仍被 description 必填拦住，`{description,content}` 缺 name 才放行 → `path.join(root,undefined)` TypeError；数字 content → `.trim is not a function`。二者被 `errorRoute('store-error')` 包成 **HTTP 500，不是 Host 崩溃**。(c) **成立**：`host.ts:327` 传原始 override → `skills-host.ts:388 input.description.trim()` TypeError。(d) **多为误报**：过期仅连续运行 >30 天才可达；大写 UUID 在大小写不敏感 FS 上 unlink 同样不敏感 → 幽灵卡仍被删。(e) 成立但窄：两把**不同**锁（`withSkillStorageLock` vs `withStoreWriteLock`），需用户同时发起冲突操作。 |
| **I11** accept 清理/广播 | Important | **第三子项合并阻断；第二子项误报** | 子1 成立（`host.ts:335/337` 无保护）但凭证使重试返回 alreadyCommitted → Minor。**子2 误报**：`host.ts:302 findSkillBySuggestionId` **先于** readSuggestion，命中即 `:309` 返回 `alreadyCommitted:true`；`createSkillFromSuggestion:544-556` 锁内二次复查。**子3 成立且是真正的合并阻断**：控制器自证链路 `host.ts:195/218 void emitChanged()` 无 catch → `:169 listPending` → `suggestion-store.ts:459 committedSuggestionIds` → `:441 readSkillLocalState` 抛 `CorruptSkillLocalStateError` → `host-process-entry.ts:49 installFailLoud` → 进程退出。注意必须是 **skill-local-state.json** 损坏（suggestion-store 自己的 state.json 损坏转 `stateCorrupt` 不抛）。 |
| **I12** 保留槽 RPC / 身份 / 503 | Important | **a Important(纵深)、b/c Minor** | (a) `writable-root.ts:94-99` 只校验目录存在、`sessionSend` 无保留前缀拒绝成立；但"永久死锁"夸大（用户回合结束即 `releaseOnce` 释放根写者，且需伪造 RPC，客户端从不发该 id）。(b) 确无 `exec.agent`/`isAgentToolAttached`，但外层已 fail-closed（`present-as.ts:163` 仅 `ALLOWED_TOOLS ∪ 附件` 可见，两个发现工具不在基线表；`runner.ts:400/490` 无 activeCluster 一律拒）。(c) 成立：`host.ts:136-139` 普通 Error → 400 `store-error`，与 `routes.ts:280-285 requireAgentPackageHost` 的 503 先例不一致。 |
| **I13** 引擎边界合集 | Important | **拆分：1/4-load 合并阻断，余 Minor/误报** | **1** 热关仍写 OS 轨迹**成立**（`host.ts:249-252 onDisabled` 只 cancel runner + syncOs；`collector.ts:696-704` osIdleTimer 仍 armed，`settleOsEpisode:638` **无 disposed/isEnabled 守卫** — 控制器自读确认）→ 隐私，必修。**"dispose 后定时器仍结算"误报**（`dispose()` 调 `clearOsTimer():809`）；**"退场后仍 syncOs"误报**（`index.ts:546-548` 先 `unregisterDiscoveryHost()` 再 await dispose，路由用 `getSkillDiscoveryHost()?.`）。**2** `hasActiveChildRuns` 无 turnAnchorId 过滤成立（`index.ts:513-516`），但"永久冻结"与 **AGENTS.md 已登记的 N-3 有界安全取舍一致**，非新缺陷；**"finalizing 漏结算"误报**（同属非终态→只延后）；专家团 PARTIAL（成员已注册进同一 registry，仅成员间空隙未覆盖）；评审漏读 `safeHasActiveChildRuns` 异常 fail-closed 返回 true。**3 误报**：`sessions.ts:1367-1378` 明确注释为刻意异步级联；descendants 已覆盖（`index-store.ts:599-603`、`suggestion-store.ts:707-710`、`collector.ts:558`）。**4** `if(flushing)` **机制误报**（`writeNow:403-404` 同步清 dirty，第二 await 者命中 `:443 if(!dirty) return`；`index.spec.ts:837-871` 专门覆盖）；**load() 盲赋成立**（控制器自读 `index.ts:534-541`：cleaner 先注册、`void start()` 后 load，`index-store.ts:489 units=parsed.units`）→ 窄启动窗口复活已删会话轨迹，必修；14d/30d 口径差成立（Minor 隐私缺口）；**性能"ALL clusters"错**（`:529 pendingCount>=10` 直接返回、`:537-541` 四道 early-continue、existingTokens 只算一次；2000×~30≈6 万次 jaccard≈百毫秒级，不威胁 2 s 探针）。**5** 损坏 skill-local-state.json 打断 GET /list 成立（崩溃向量即 I11-3）；Windows 大小写成立但属既有问题（kb-organize 同受影响）。 |
| **I14** macOS 显示 UIPI 文案 | Important | **Minor** | 成立（`Settings.tsx:1363-1364`、`SkillsView.tsx:802-803` 无 platform 闸门，`supervisor.ts:279` active 与平台无关）。仅文案误导无功能损伤。修复不破测（UIPI 断言全用 win32 夹具）。 |
| **I15** 禁用样式缺失 | Important | **Important 成立** | `styles.css:1825-1834 .filter-tab` / `1842-1852 .btn-dark` 均 `cursor:pointer` 无 `:disabled`；既有 `.btn:disabled`(1254) 等不覆盖这两个类。按钮用**真 disabled 属性**（Card:131/134/138/141、Modal:232/235）→ CSS 修复有效。**方向纠正**：`styles.css` **不是生成物**，它是 `styles.generated.ts` 的**源**（`scripts/gen-huaanwork-styles.ts`）；须改 `styles.css` 后跑 `gen:styles`，否则 `styles-generated.spec.ts:13` 红。 |
| **I16** 前端合集 | Important | **拆分：4 Important，余 Minor/误报** | **1** PARTIAL：常规通道 `skill-suggestion/changed` 已存在（`App.tsx:2843-2849` ← `host.ts:167-176`），真实缺口仅草稿生命周期不发该事件；**"永久抑制"夸大**（WS ready 或任何后续候选变更即恢复）。**2** **部分误报**：控制器自读 `App.tsx:1830-1836` **已有** `suggestionListSeqRef` 单调守卫；`Settings.tsx:665/669/677` 已有 `cancelled` 守卫、挂载 effect 只跑一次 → "两个并发 settings.get 回退 UI"基本不成立；真实无守卫处仅 `Settings.tsx:650-661` 与 `SkillsView.tsx:253`。**3** 成立（`SkillsView.tsx:188-197` 要求 state+platform+detail 三者全等才 delete；`supervisor.ts:293` active→degraded 真实存在），仅展示层。**4 成立 Important**：`disclosureCollapsed` 在 `SkillsView.tsx:150` 组件内 + `App.tsx:5415` 条件渲染 → 卸载即重置；`:810` 一键清空**完全没有 disabled**，`handleResetFilters:484`/`handleClearPending:413` 均无 `suggestionsUnavailable` 判断，0 条仍可开对话框。**5** 拆分：fieldErrors 覆盖成立 Minor（`SkillEditorModal.tsx:46`）；**"切会话不清 suggestionSuccess"近乎误报**（控制器自读 `App.tsx:5598` 渲染门要求 `suggestionSuccess.sessionId===activeChat.sessionId` → 无可见泄漏）；叠卡成立但"≥2 条建议卡叠加"不成立（停靠卡用 `.find()` 只取一条，实为成功卡+下一张建议卡）；计数口径成立 Minor（`suggestion-store.ts:497` 只计 suppressed，而 resetFilters 同时清 cooldowns）。 |
| **I17** CI/测试质量 | Important | **1 Important 合并阻断；2/3/4 Minor** | **1 成立**（控制器自跑核）：根 `check` 链**无** `@huaanwork/policy`、根 `typecheck` 同样无；`ci.yml:113` 只跑 `yarn check`；根 `test` 含 policy 但**无任何 CI job 调用**。本分支新增 `decide.ts:165-169` 两个 `skill_discovery_*` 放行分支 + `decide.test.ts:394`（非评审写的 479-514）覆盖，CI 从不执行。**2 成立**：worker.spec 全文只 `handlers.get('click')`，mock `UiohookKey` 只有 Tab/C/V/S/F 无 Meta → C4-b 不可能被测到。**3 成立**：`index.spec:693-708`（非 690-704）两次 120 ms 后断言 `existsSync=false`，而防抖 2000 ms → **删掉 `dispose` 的 `clearTimeout`(`index-store.ts:629-632`) 断言仍绿**（空洞已证）；`:656-690` 真实磁盘中位数与 `os-observer.spec.ts:2750-2752` 5 ms vs 25 ms 实钟竞态可抖。**4 成立**：`store.spec:404/431/456`（非 434/461）三处 `symlinkSync` 无 win32 守卫；当前无 Windows CI job 跑该文件 → 可移植性缺口非现行失败。 |
| **M1** tech-debt 路径 | Minor | **成立** | `docs/tech-debt.md:45` Files 列误写 `dsh-plugin-huaanwork/patches/…`，实际在**根** `patches/`（该子目录不存在）；同行正文路径是对的。 |
| **M2** settings.set 漏平铺键 | Minor | **成立（行号错）** | 实为 `routes.ts:757-762`（非 575-583）；`settings.ts:334-357` 扁平写会改激活条目端点却不触发 `onSettingsChanged`。客户端无扁平写路径 → 兼容 API 面 Nit。 |
| **M3** sessionCount 口径 | Minor | **成立（行号错 + 原修复会高报）** | 实为 `index-store.ts:569`（非 555）。算术对，但原提议三元式**忽略"单日≥5"约束**（`isClusterEligible:289` 按自然日分组），跨 14 天计数会**高报**。仅影响 evidence 展示。 |
| **M4** uiohook 未精确锁版 | Minor | **Nit（无漂移风险）** | 实为 `package.json:422`（非 505）。`prepare-uiohook-native.ts:176-180` 校验的是**已安装** `manifest.version`，root `resolutions:33-34` 强制指向 1.5.5 patch，`uiohook-patch.spec.ts:120` 断言 installed 版本 → 无漂移风险，仅风格不一致。 |
| **M5** 超长 ASCII app 名 | Minor | **成立（行号错）** | 真实限制在 `sanitizer.ts:83 /^app:[a-z0-9._-]{1,64}$/u`（`:72` 是 sanitizeTitle）；`app-id.ts:26-28` 纯 ASCII 返回无上限 slug → >64 字符名的 `app:` 动作被拒而 `os:click` 仍入库。可达性低。 |
| **M6** 状态裁剪/幂等 | Minor | **成立（episodeSeq 无害）** | 冷却键无写路径裁剪（`parseStateFile:165-171`）→ state.json 无界增长；`collector.ts:259-260,656-660` 重启复用同日 `:1`，但单元 id 是 randomUUID、OS 聚类按 completedAt → **实际无害**；时钟回拨无单调守卫（`:726-729` 只判正向差值）。`host.start()` 无 startPromise 幂等，但生产唯一调用点 `index.ts:540` 一次 → 不可达。 |
| **M7** 死代码/纵深 | Minor | **拆分：死代码成立，present-as 误报** | `limits.ts:60,163-178`（非 57,159-170）`anonymousDiscoveryToolSteps` 确为不可达死代码（agent 缺席 ⇒ sessionId undefined ⇒ `:110` 分支不进，恒走 WeakMap 腿）。**present-as 误报**：实为 243-257，`agent/pre-step` 在 cancel/reject 前**无条件** emit `session/end` ok:false，不存在跳过。writable-root 实为 `:96 statSync`（跟随符号链接），更有意义的是 `runner.ts:213 mkdir` 同样无 lstat，与 index-store/suggestion-store 的拒符号链接不一致；AGENTS.md 已把 read-side realpath 归入 hardening wave。 |
| **M8** UI 细节 | Minor | **多数成立（两处需纠正）** | key 冲突成立（`SkillSuggestionCard.tsx:88 <li key={step}>`）、尾换行多算 1 行成立（`:42`）；`Settings.tsx:650-661` 丢弃 stateCorrupt 成立；`SkillsView.tsx:67-82` 不含 detail 成立（`Settings.tsx:1319` 反而已展示）。**角标行号错且根因不同**：实为 `App.tsx:5261 aria-hidden`，但根因是按钮 `aria-label="技能中心"`(5256) 覆盖子内容 → **只删 aria-hidden 不会让角标被朗读**，须改 aria-label。**overflow-wrap 部分误报**：`.skill-suggestion-body pre`(6233) **已有** `overflow-wrap:anywhere`(6239)，缺的是 header strong(6188)/summary(6217)/evidence(6228)；琥珀色成立（`2033-2037` + dock 覆盖 `6268-6273` 未复位 color）。 |
| **M9** Windows 体验 | Minor | **成立** | `worker:136 Math.hypot>=12`；`windows/input_hook.c:374` 要求 0 位移才发 click，`darwin/input_hook.c:694,912` 任意 dragged 置真 → 1–11 px 两者皆无。§6.2 只要求"防抖聚合"未定阈值 → 覆盖取舍非违规。 |

### 7.3 误报与夸大清单（汇总）

**整条驳回（4）**：`C8-5`（规格 §8.1 第 414 行 + 第 283 行明文要求当前行为）、`I9`（生产不可达）、`I13-3`（刻意异步级联设计，descendants 已覆盖）、`M7-present-as`（无条件 emit，不存在跳过）。

**定性驳回但保留低阶问题（2）**：`C4-a`（规格第 207 行明确允许 `os:shortcut:<mod>+<key>`，"字符脱盲违规"定性错误；真实问题是 Windows 噪声）、`C7-2`（规格第 395 行冻结清单与代码逐条一致，属规格范围缺口非实现违规）。

**子项误报（14）**：`C3-2` Win32 appName 回落 unknown（已 `uipi-skipped` fail-closed）；`C6` 密码含 `@` 会 throw（实测已正确脱敏）、`{"Cookie":"session=secret"}`（内层已脱敏）；`C5-1` main-session endpointTier undefined（恒赋，不可达）；`C9` dispose 不能提前结束 race（cancel→abort→whenIdle 立即结算）与"挂死"（5 s 硬兜底）；`I2` 未传 ExcludeDesktopElements（桌面层为负值已排除）；`I4` 触发 SIGKILL（全仓无 SIGKILL，只有 SIGTERM）；`I5` 门禁 applyGateBlock 被跳过（停机前已执行）；`I11` 双提交报"候选不存在"（`findSkillBySuggestionId` 先于 readSuggestion）；`I13-1` dispose 后定时器仍结算 / 退场后仍 syncOs；`I13-2` finalizing 漏结算；`I13-4` `if(flushing)` 重叠写（同步清 dirty + `if(!dirty) return`）与"ALL clusters 全量 Jaccard"（四道 early-continue）；`I16-2` list 缺单调序号守卫（`suggestionListSeqRef` 已存在）；`I16-5` 切会话成功卡泄漏（渲染门已要求 sessionId 相等）；`I7-3` 两个 spec 是门禁缺口（ubuntu `yarn check` 已覆盖）。

**数字/机制夸大（6）**：`C1` 触发阈值 45–50 中文字符（实为 ~39–40）；`C2` "Critical 隐私泄漏"（载荷仅量级桶+时长，无身份/内容）；`C5-1`/`C8-3` "几秒烧光 5 次配额"（5 分钟退避 → ~25 分钟；且每轮一次真实推理 + 5 次/日硬闸）；`C8-2` "concurrently"（默认 `exclusive`，实为顺序两棒）；`C8-4` "持续烧配额"（removeSession 后簇不再达标）；`I8` "自动绕过质量门"（Jaccard ≥0.60 仍在，OS 通道根本不读该字段）；`I13-4` "威胁 2 s 存活探针"（百毫秒级）。

**行号错误（12）**：`C2` 69-84→43/115-127；`C3-1` 86-96/175-188→252-305；`C3-3` collector 211-223→228-240；`C4-b` index-store 242-246→237-242；`C8-1` runner 482→463-468；`I1` `src/darwin/uiohook_worker.c`→`src/lib/`；`I2` 298-347→307-360；`I5` 448-466→469-484；`M2` 575-583→757-762；`M3` 555→569；`M4` 505→422；`M5` sanitizer 72→83；`M7` limits 57,159-170→60,163-178；`M8` App 5293-5312→5261；`I17` decide.test 479-514→394、index.spec 690-704→693-708、store.spec 434/461→431/456。

### 7.4 原修复方案有害 / 不可照抄（4）

1. **`C7-1`**：把 `/`、`(` 加进 `scripts/` 前缀字符类会连带拦截 `https://…/scripts/x.js` 文档链接，违反规格 §7.3 第 395 行明令与 `runner.spec.ts:645` 契约。**改用**：先剥 http(s) URL 再测 `scripts[/\\]`。
2. **`C7-3`**：对 `whenToUse` 全量套用外联禁令会打红 `runner.spec.ts:693-699` 的合法契约（`'当用户要 bash -c 排障时'` 是正常触发场景描述）。**改用**：结构禁令扫 description/whenToUse，外联禁令仍只扫 body。
3. **`C9`**：给 `runner.dispose()` 加有界 race 会破坏 runner 头部不变量 2 与 `runner.spec.ts:1912-1932` 的显式断言，并让 Host 交接后旧批次晚到的 `rm`/删三表/`releaseSlot` 打到复用同一固定 sessionId 的新批次。**要限时必须同时引入代际令牌** → 本次只做 `.unref?.()`，结构性缺口延期登记。
4. **`I1`/`I6`**：改 Yarn patch 会直接打红 `uiohook-patch.spec.ts:104-107` 的 `diffFiles` **严格等于** `['binding.gyp','libuiohook/src/darwin/input_hook.c']` 断言，并牵动 `assertPatchedSource`、LGPL 修改声明与 notices 重生成（**严禁手改 `THIRD_PARTY_NOTICES.md`**，只能经 `verify:notices`）。二者均已校准为 Minor 且正常流程不可达/无量级证据 → 延期。
5. **`M3`**：原提议三元式忽略"单日≥5"约束，跨 14 天计数会**高报** → 须按自然日分组口径修。
6. **`I15`**：`styles.css` 是**源**不是生成物，须改它再跑 `gen:styles`（方向与"重跑 gen:styles 生成 css"相反）。

### 7.5 校准后合并判决

**Ready to merge? No — 但阻断项远少于原判。** 原判 9 Critical 中只有 **C1** 站得住 Critical；**C8-5 整条误报**、**C9 机制错误且原修复危险**、**C4-a/C7-2 定性驳回**，其余降 Important。真正的合并前必修集合见修复 brief `2026-12-29-auto-skill-discovery-calibrated-fix-brief.md`。Windows 实机、macOS 签名+公证干净系统 TCC、C.5 真实密码管理器、C.3 skip reason、静态 `libuiohook` LGPL 合规继续按**发版门禁**跟踪，不因合入 master 自动解除。

### 7.6 校准修复波执行结果（2026-12-29 收口）

**最终 HEAD `a2f8f834b5`**（merge-base `0ba062054c` 起 46 commits）。修复 brief：`2026-12-29-auto-skill-discovery-calibrated-fix-brief.md`；定向真机 brief：`2026-12-29-auto-skill-discovery-targeted-reverify-brief.md`。

**门禁（控制器实跑，取日志内记录的真实退出码，不取管道末命令）**

| 门禁 | 结果 |
| --- | --- |
| `dsh-plugin-huaanwork` 全量单测 | **6791 passed / 14 skipped / 0 failed（6805）**，396/400 文件（基线 `8dc14524fd` 为 6690 passed，净增 101 条通过测试） |
| `corepack yarn check`（最终 HEAD） | **exit 0**；`verify:licenses` 707 包检查（10 bundled）、2 个 notice-required 许可、notices 已验 |
| `check:mac-package` | **exit 0**；`verify-runtime-closure` 316 个第一方节点闭合 |
| `package:dir`（真实单架构 arm64 包） | **exit 0**；`afterPack` → `verifyPackagedRuntime` 实跑 |
| 产物物理核验 | `uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node` **在包内 83,616 B**；四个 `FORBIDDEN_MACOS_UNIVERSAL_ENTRIES` 影子产物**全部不存在** |
| `@huaanwork/policy` | 71 tests / 69 pass / 2 skipped，已接入根 `check` 与 `typecheck`（本分支新增放行分支首次进 CI） |

**定向真机复验（`acceptance.md` §17，三项全 PASS，均带限定条件）**：两个新单元 `toolBackbone` 逐字等于 §16.4 修复前基线**减去恰好两个 `"os:shortcut:mod+3675"`**，其余 10 token 顺序内容逐一相同；20 token 中 `os:shortcut:*` 出现 0 次、4 次 Cmd+C 对应 `os:copy` 恰 4 次；正对照 `osUnitsCount` 0→1→2（非空洞）；无痕负对照 9 次采样 + 30 s idle 恒为 1、0 单元提及无痕标记（默认 Chromium 未加 `--force-renderer-accessibility`）。输入只走 koffi `CGEventPost(kCGHIDEventTap)`；清理回执 6 目录全删、进程零残留、日常 profile 逐字节未变且从未读取、密钥扫描 CLEAN。限定条件：无签名 dev Electron 44.0.0 / macOS 27.0.1 dev-host、仅 TextEdit + Chrome for Testing、合成离线占位模型无真实模型回合。

**控制器独立反证（不采信席方单方声称）**：全部 Critical、全部反转结论、全部"处方有害"警告均自证；另自跑席方测试计数（B.UI 273/273、A.OS 71/71、D.GUARD 实证串逐条复算）、自做变异抽验（C.CI 5 项、B.UI B2、A.OS A1、E26）。

**本波发现并修正的三类自身问题（如实登记）**
1. **控制器 brief 处方有害/不完整 3 处**：B6 字面"任何不同值即清除乐观覆盖"会回归 ack 流程（B.UI 指出，改为基线相对迁移）；D6 白名单漏编辑器实际发送的布尔字段 `disableModelInvocation`/`userInvocable`，照字面实现会让合法保存吃 400（D.GUARD 指出）；D2 字面 `scripts[/\\]` 会误拦 `transcripts/`/`myscripts/`（收窄为 `\bscripts[/\\]`）。E15 根因比 brief 指的位置高一层——真正拒绝请求的是**校验侧**用原始 override，而非落盘侧。
2. **修复波自引回归 1 处**：D 的长 token 兜底纳入 `-` 后整段吞掉带 UUID 的会话 id，经 `slice(0,3)` 变成 `ws-****`，打红 `logging-integration.spec.ts:101` 的可 grep 定位断言。控制器先前 10 条过度脱敏探针**未覆盖该形状**故漏检。已收窄为 alnum+underscore，残余（无前缀连字符长 token）登记 tech-debt。
3. **席方非空洞声称翻案 1 处**：E26 假定时器测试在删掉 `dispose` 的 `clearTimeout` 后仍 29/29 绿——`advanceTimersByTimeAsync` 只推进定时器不等真实 fs I/O，`existsSync` 在落盘前检查。经实证确认假设后改为"推进完整防抖窗口 + 回实钟有界沉降"再断言，复验有修复绿、变异红。

**跨面既有缺陷（本波之外，已修并单独提交）**：`agent-package-runtime.spec.ts` 的 `readPortFile` 只要文件存在就读，负载下空文件使 `Number('')===0` 造成端口断言假红。整个分支从未碰该文件（`git diff` 为空）、隔离 60/60 绿、前次全量亦绿 → 确定既有。改为要求有限正端口；全包无同形站点。

**跨席所有权缺口 2 处（brief 漏分配，已闭合）**：`scripts/expected-root-gate-scripts.json`（根门禁链手写镜像，C.CI 同步并披露）；`tests/verify-packaged-runtime.spec.ts`（required-entry 手写镜像，C.CI 无 `tests/**` 所有权留 2 红，控制器接手同步 + 补每架构正负回归，82/82、三套件 166 passed/1 skipped，变异 5 项红后按字节恢复）。

**仍然开放（不因本轮 PASS 解除）**
- **UNIT-ONLY**：本地化敏感应用拦截、空/超长标题 fail-closed（需真实密码管理器或标题不可读应用，无法自然构造；仅有控制器模块级实证 28 敏感名拦截 / 23 正常名放行）。
- **发版门禁**：Windows 实机全部项、macOS 签名+公证干净系统 TCC、C.5 真实密码管理器负对照、C.3 真实模型槽 skip reason（PARTIAL）、静态 `libuiohook` LGPL 合规（OPEN）。
- **待 owner 裁定 2 项**：`C7-2` 是否扩规格 §7.3 **冻结**外联正则清单；`C9` 是否引入**代际令牌**以支持有界退出（当前仅加 `timer.unref?.()`，结构性缺口留债，有 5 s 硬兜底不会挂死）。
- 其余 11 项延期 + 1 项脱敏残余已逐条登记 `docs/tech-debt.md`，写明真实行号、触发条件与"误报/规格要求/不可达/处方有害"的区分。

**校准后合并判决**：本波已修完校准认定的全部合并前必修项（1 Critical + 22 Important），全量无头门禁与打包门禁在最终 HEAD 全绿，定向真机复验三项 PASS。**代码侧具备合并条件**；是否合并仍需 owner 对上述 2 项裁定与既有发版门禁表态，且 Windows/签名/LGPL 等门禁不因合入 master 自动解除。

---

## 八、二次独立复核、校准与收口修复（2026-12-30）

**复核基线**：`HEAD fe1880f7c58798804fb1d604d4daf673848a44a1`（分支 `feat/auto-skill-discovery`，worktree `.claude/worktrees/feat+auto-skill-discovery`，`8dc14524fd..fe1880f7c5` 共 16 个修订提交）。

### 8.1 二次复核独立回执（基线 `fe1880f7c5`）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| 工作区状态 & `git diff --check 0ba062054c..fe1880f7c5` | **PASS** | 干净工作树，无空白/冲突标记 |
| `deepseek-harness/` 子模块边界 | **PASS** | 零修改 |
| `corepack yarn workspace @huaanwork/policy check` | **PASS** | 71 tests（69 pass / 2 skipped / 0 fail）+ typecheck exit 0 |
| `corepack yarn check:whitespace && corepack yarn check:layout` | **PASS** | exit 0（含 `test:gate-scripts` 3/3） |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| 17 个修订相关测试套件（`vitest run`） | **PASS** | 17/17 文件，583/583 通过 |

### 8.2 复核项双检校准总表

对二次复核提出的全部 8 项问题逐条对照源码、规格与现有测试进行独立双检与实证复现，结论为：**8 项子项成立（含 4 处 Important / 4 处 Minor，其中 `R4` 截断 PEM 实证推翻 §7.2 `C6` 的原校准论断），1 项子项撤回（`R8b` 误报）**：

| 编号 | 问题摘要 | 校准结论 | 依据与修复要点 |
| --- | --- | --- | --- |
| **R1** | `POST /accept` 省略 `content` 的部分 `override` 触发未捕获 `TypeError` → HTTP 500 | **Important — 成立** | `parseSkillOverride`（`routes.ts:301-329`）仅强制 `name: string` 并允许省略 `content`；`validateAcceptSuggestionInput`（`skill-discovery-tools.ts:115-145`）要求 `typeof override.content === 'string'` 才算 `bodyUnchanged`，导致 `{ name: 'renamed-ok' }` 误落入宽松支并以 `mergedInput.content = undefined` 传入 `validateDiscoveryStructure(undefined)` 抛出 `TypeError: Cannot read properties of undefined (reading 'replace')`（已实证复现）。修复：将 `override.content === undefined` 视为 `bodyUnchanged = true`，并在宽松支兜底 `typeof override.content === 'string' ? override.content : ''`。 |
| **R2** | `I5` Host 侧 `syncOs()` 异常仍返回 `unsupported` 而非回读 `readOsStatus()` | **Important — 成立（须同步更新既有测试契约）** | `host.ts:245-256` 原由校准 brief A8 指定交 E 席修复但 §E 漏列，仍为 `catch { return defaultOsStatus() }`。双检发现 `skill-discovery-routes.spec.ts:1539-1555` 仅让 `syncSpy` reject（`getStatusSpy` 仍返回 `permission-required`）却断言 `unsupported`；修复为回读 `await readOsStatus()`，并拆分测试覆盖「双 RPC 均不可用 → `unsupported`」与「仅 `syncOsObserverState` reject → 真实状态」。 |
| **R3** | `C8-4` `runner.cancelForSession()` 漏掉准入前 `readEligibilitySnapshot()` 异步窗口 | **Important — 成立** | `runOne` 出队并在 `runner.ts:210` 挂接 `currentCancel` 后 `await readEligibilitySnapshot()`（`:218`），直到 `:239` 才赋值 `activeCluster = cluster`。此窗口内删会话，`cancelForSession`（`:585-593`）在 `queuedClusters` 与 `activeCluster` 中均找不到该簇而跳过。修复：同步维护 `inFlightCluster`（`:210` 置位、`finally` 清空），`cancelForSession` 检查 `activeCluster ?? inFlightCluster`。 |
| **R4** | `mask-secrets.ts` 3 处残余绕过（截断 PEM、`maskUrl` 异常含 `@`、中文非引号键+引号值） | **成立（截断 PEM 升级 Important；其余 2 处 Minor）** | 3 处均已在 `fe1880f7c5` 实证复现。**§7.2 `C6` 关于「截断 PEM 每行 ≥32 alnum 段仍被打码、密钥不可重建」的论断被实证推翻**：Base64 含 `/` 与 `+` 会将 64 字符行切为 `<32` 字符段，`-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF8PbnGy0AHB7M\nabc1234567890` 原样透出。修复要点：① 截断 PEM 正则须线性时间防 ReDoS 且要求至少一行 Base64 正文（不误伤仅提及头名的散文）；② URL 兜底须用 `/:\/\/[^/?#\s]+@/u`（而非 `[^/\s]+@`），避免误吞 `?email=foo@bar.com` / `#sec@1`；③ 中文非引号键引号值规则不可使用 `\b`（不匹配汉字）。 |
| **R5** | `index-store.ts:load()` 会覆写启动窗口内先于 `load()` 完成的 `record()` 单元 | **Minor — 成立** | `index.ts:533-544` 在 `load()` 完成前已接线 `onTurnActivity`；`load()`（`index-store.ts:500-535`）虽已过滤删除墓碑，但仍会盲覆读盘期间已 `record()` 的内存单元。修复：仅在 `!loaded` 时将内存既有单元按 `id` 去重并入 `ENOENT`/正常解析/损坏恢复三条分支，并触发 `scheduleFlush()`。 |
| **R6** | `os-observer-worker.ts` 未在 `mousedown` 入口结算打字突发 | **Minor — 成立** | `mousedown`（`os-observer-worker.ts:177-179`）未调用 `flushTypingBurst`，普通窗打字后若经 1–11 px 微抖动切入敏感应用并在 1.2 s 内继续键入，会继续累加进原普通窗的 `burstCount`。`flushTypingBurst` 只消费缓存的 `burstWindow`，零额外 `probe.query()` 与健康计数副作用。 |
| **R7** | `collector.ts` Host 侧 OS 黑名单与 `sanitizer.ts` 漂移 | **Minor — 成立** | `collector.ts:57-76,228-240` 仍保留旧英文精确集合与旧 `SENSITIVE_OS_TITLE_RE`。`sanitizer.ts` 零 Electron 依赖且仅对 `types.ts` 做 type-only 导入，无循环依赖；复用 `isSensitiveOsAppName` 与 `SENSITIVE_TITLE_RE` 并剥 `app:` 前缀保持双层同口径。 |
| **R8a** | `runner.ts` `queue-full` 分支未置位 `completedProposal` 且 `submitProposal`/`submitSkip` 未互等在途兄弟决策 | **Minor — 成立** | `queue-full`（`runner.ts:500-515`）未置 `completedProposal`，同轮 `[propose, skip]` 在满队时尾随 `skip` 仍会落 7 天冷却；`submitProposal`/`submitSkip` 入口亦补互等对方在途 Promise 后复核。 |
| **R8b** | `SkillsView.tsx:217-220` 初始 `base.osObserverStatus` 为 `undefined` 时 `overlayOsBaselineRef` 不触发 `migrated` | **驳回（误报，不改）** | 既有 `overlayOsBaselineRef.current !== undefined` 判断有意且正确：独立挂载 `localSuggestions` 尚未加载（`undefined`）时，若把 `undefined` 当基线，首条 ack 前的响应（`disclosure-required`）会满足 `state !== undefined` 而提前抹掉乐观 `active` 覆盖。保持 `SkillsView.tsx` 原样。 |

### 8.3 收口修复与最终门禁结果

- **代码与回归测试提交**：`a33804c11f699cc5e7cbe17c74c4232bc8e21372`（14 文件，`+379 / -43`；覆盖 `R1`–`R8a` 全部确认项与正/负向回归单测，`R8b` 撤回未改 `SkillsView.tsx`）。
- **验证回执（均在 worktree `.claude/worktrees/feat+auto-skill-discovery`、`a33804c11f` 对应工作内容上实跑）**：

| 门禁 | 结果 | 备注 |
| --- | --- | --- |
| 11 个聚焦测试套件（初跑 + `mask-secrets` 修正复跑） | **PASS** | 初跑 411/412（唯一红项为新建中文负向散文 `遇到密码：请说"你好"` 被既有 `CN_NAMED_SECRET` 命中，改为无分隔符普通语句后 `tests/mask-secrets.spec.ts` 25/25 通过） |
| `corepack yarn workspace dsh-plugin-huaanwork build` | **PASS** | exit 0 |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| `corepack yarn workspace @huaanwork/policy check` | **PASS** | exit 0 |
| `corepack yarn check:whitespace && corepack yarn check:layout` | **PASS** | exit 0（含 `verify-layout`、`test:gate-scripts`、`verify-readme-versions`） |
| `corepack yarn workspace dsh-plugin-huaanwork test`（全量） | **PASS** | **396 passed / 4 skipped（400 文件）**；**6804 passed / 14 skipped（6818 测试，0 failed）**（较 `fe1880f7c5` 基线 6791 passed 净增 13 条通过用例） |
| `git diff --check 0ba062054c..HEAD` | **PASS** | exit 0，无空白/冲突标记 |
| `deepseek-harness/` 子模块边界 | **PASS** | 零修改 |

- **最终合并判决**：**Yes（代码侧就绪，可进入合并评审）**。`R1`–`R8a` 全部确认项已修复并经全量构建、类型检查、布局守卫与 6804 条单元测试通过验证，`R8b` 确认为误报保持原样。本轮未改 `patches/uiohook-napi@1.5.5.patch` 与 `THIRD_PARTY_NOTICES.md`，未重跑真机探针或全量根 `yarn check` / `package:dir`。既有 **2 项 owner 裁定**（`C7-2` 是否扩冻结外联正则清单、`C9` 是否引入代际令牌）与既有发版门禁（Windows 实机、macOS 签名公证干净系统 TCC、C.5 真实密码管理器、C.3 `skip` reason、静态 `libuiohook` LGPL 合规）继续按台账跟踪，不因合入 `master` 自动解除。

---

## 九、三次独立复核与校准（2026-12-30，HEAD `1d7804a94f`）

**复核基线**：`HEAD 1d7804a94f8d740dd5b8306a1b78dd4a5b8a9d65`（分支 `feat/auto-skill-discovery`，worktree `.claude/worktrees/feat+auto-skill-discovery`，相对 merge-base `0ba062054c` 共 49 个提交；产品代码 HEAD 仍为 `a33804c11f`，其后仅 `1d7804a94f` 回写 §8 文档）。本轮按 `requesting-code-review` 派发只读评审席，对照规格、计划、验收证据与 tech-debt 独立重读当前源码；先前 §1–§8 仅作定向，结论均按当前 HEAD 复核。随后由控制器对评审席全部 Important / Minor 做源码对照与实证探针校准。

### 9.1 独立核验回执（基线 `1d7804a94f`）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| 工作区状态 & `git diff --check 0ba062054c..1d7804a94f` | **PASS** | 干净工作树，无空白/冲突标记 |
| `deepseek-harness/` 子模块边界 | **PASS** | `git diff --name-only 0ba062054c..HEAD -- deepseek-harness` 为空 |
| `corepack yarn workspace @huaanwork/policy test` | **PASS** | 71 tests（69 pass / 2 skipped / 0 fail）；含 `skill_discovery_*` 三档放行用例 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| 19 个聚焦测试套件（`vitest run`：`mask-secrets` / `os-observer*` / `skill-discovery-*` / UI / 打包钉扎） | **PASS** | **19/19 文件，650 passed / 1 skipped（651）** |
| 真实模块探针 `maskSecrets` / `isSensitiveOsAppName` | **见 §9.2** | 控制器在当前 HEAD 直接加载 `src/mask-secrets.ts` 与 `src/os-observer/sanitizer.ts` |
| 本机 `1Password 7.app` 显示名 | **实证** | `CFBundleName` / `CFBundleExecutable` 均为 `1Password 7`，当前前缀规则可拦截 |

本轮未跑全量 `corepack yarn check`、未启动 GUI、未重跑真机探针、未重跑 `package:dir`。Policy 首次在 sandbox 内因写 `/var/folders/.../.git/config` 触发 `EPERM` 假红，随后在非 sandbox 复跑通过；该失败不计入产品缺陷。

### 9.2 评审项双检校准总表

对三次复核提出的全部 6 项问题逐条对照源码、规格、计划与现有测试进行独立双检与实证复现。结论为：**2 项 Important 成立，4 项 Minor 成立；无 Critical；无整项误报。** 其中 `I-N1` 不是签署计划 Task 1 的漏做（计划只点名 Access Key ID），但仍是规格 §6.3「AWS Key / 硬化脱敏」下的真实凭据缺口；`I-N2` 的 `LastPass 4` 作为现役显示名证据偏弱，家族后缀/Helper 变体成立。

| 编号 | 问题摘要 | 校准结论 | 依据与修复要点 |
| --- | --- | --- | --- |
| **I-N1** | `mask-secrets.ts` 漏掉 AWS Secret Access Key 与 `aws_secret_access_key` / `secret_access_key` 字段 | **Important — 成立（非计划 Task 1 漏做）** | 规格 §6.3（`:217`）要求采集文本走硬化脱敏并点名「AWS Key」；计划 Task 1（`:108,150`）与现有测试（`mask-secrets.spec.ts:76-80`）只锁 Access Key ID。当前实现仅有 `AWS_ACCESS_KEY`（`mask-secrets.ts:21,50`）。`SECRET_FIELD_NAME`（`:24`）的 `\bsecret\b` 匹配不到 `aws_secret_access_key`（`_` 是单词字符）；`QUOTED_NAMED_SECRET` 要求引号键整词等于名单项。长 token 兜底字符类是 `[A-Za-z0-9_]{32,}`（`:55`），AWS Secret 常含 `/` `+`，会被切断。**当前 HEAD 实证**：`AKIAIOSFODNN7EXAMPLE` → `AKI****`；`aws_secret_access_key=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY`、对应 JSON、`AWS_SECRET_ACCESS_KEY=`、`secret_access_key=`、裸串 `wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY` 均**原文不变**；不含 `/` 的 40 位串 `wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY12` 会被打成 `wJa****`。`collector.ts:465,474` 将回合原文送入 `maskSecrets` / `buildIntentSummary`，漏网密钥可进入本机 `0o600` 的 `observations.json`。定级 Important 而非 Critical：落盘是本机文件，公网外发仍受 `allow_network` 约束。修复：为 `aws_secret_access_key` / `secret_access_key` 增加字段名规则，并对 40 位 AWS secret 形态做独立模式；**不要**把 `/` `+` 扩进长 token 兜底（会误伤路径和普通文本）。补上修复前必红的单测。先前 C6/R4 修了 DSN、`sk-`、截断 PEM、中文 JSON，未覆盖这一形态。 |
| **I-N2** | 敏感应用黑名单仍按精确名匹配，密码管理器显示名/进程名变体漏网 | **Important — 成立（`LastPass 4` 例证偏弱，家族变体成立）** | 规格 §6.2(3)（`:209`）要求捕获侧丢弃主流密码管理器（含「等」）。精确集合（`sanitizer.ts:21-49`）含 `keeper` / `lastpass` / `dashlane` / `enpass` / `nordpass` / `roboform` / `keepassxc`，前缀（`:55`）只有 `1password ` / `keepass ` / `bitwarden `。`isSensitiveOsAppName`（`:62-66`）按规范化显示名精确或前缀匹配。**当前 HEAD 实证**：`Keeper` / `LastPass` / `Dashlane` / `1Password 7` → true；`Keeper Password Manager` / `KeeperPasswordManager` / `LastPass Helper` / `LastPass 4` / `KeePassXC Password Safe` / `Enpass Password Manager` → **false**。本机真实应用名是 `1Password 7`，说明版本化显示名不是假想。标题规则 `SENSITIVE_TITLE_RE`（`:69`）含 `password`，故窗口标题若正好是 `Keeper Password Manager` 仍会被丢掉；真正漏记条件是**应用名是变体，且窗口标题不含 `password` / `vault` / `keychain` 等词**（例如标题只是 `Keeper` 或某条记录名）。`LastPass Helper` 标题也不含这些词，漏记更直接。A5 测试（`os-observer.spec.ts:465-473`）只锁了 `'Keeper'`。Host 侧 `collector.ts:212-221` 复用同一函数，但 sanitizer 已把 ASCII 名派生成 slug（`Keeper Password Manager` → `keeper-password-manager`），第二层无法从哈希/slug 恢复原始显示名。C.5 真机密码管理器负对照仍 BLOCKED，本条目前只有代码层证据。修复：为上述家族补上与 `1password ` 同类的前缀规则（含无空格进程名如 `KeeperPasswordManager` 的明确口径），并加负向单测；继续按原始显示名匹配，不要按派生 `app-<hash>`。 |
| **M-N1** | Win32 `GetWindowTextW` 仍用 512 上限，超长标题会丢掉末尾无痕标记 | **Minor — 成立（仍在，非新引入）** | `foreground-window.ts:94-107` 使用 `Buffer.alloc(512 * 2)` 且全仓无 `GetWindowTextLengthW`。标题超过 511 UTF-16 码元时 API 静默截断。`SENSITIVE_TITLE_RE` 无 `$` 锚，只有页面标题本身 ≳490 码元才会把末尾无痕后缀切掉。低可达性；Windows 实机仍 BLOCKED。先前 C3-2 已校准为 Minor。 |
| **M-N2** | Win32 进程名为空时回落 `'unknown'` | **Minor — 成立（仍在，非新引入）** | `foreground-window.ts:106`：`win32.basename(fullPath).replace(/\.exe$/i, '') \|\| 'unknown'`。空名无法套黑名单。罕见；标题敏感时仍会被标题规则丢掉。 |
| **M-N3** | `docs/tech-debt.md` 行号相对当前 HEAD 漂移 | **Minor — 成立（文档漂移）** | `tech-debt.md:51` 仍写 `host.ts:402`、`runner.ts:509-514`；`:60` 仍写 `index-store.ts:330,403-404,443`。当前实际：`host.ts:452` `await runner.dispose()`，`runner.ts:615-620`，flush 注释在 `index-store.ts:354`，`writeNow` 在 `:430-432`，`flush` 在 `:460-471`。机制本身仍是已登记的 C9 / I13-4 残余。 |
| **M-N4** | CG 回退遇到高层窗口但 owner 名不可读时继续找 layer-0 | **Minor — 成立（仍在，非新引入）** | `foreground-window.ts:335-337`：`if (owner && isSensitiveOsAppName(owner))`。owner 为空时不 fail-closed，可能把后面的普通窗口当前台。回退路径、可达性低。先前 I2 已降为 Minor。 |

### 9.3 当前 HEAD 上仍闭合的既有结论

先前 Critical 与 §8 确认项在当前源码上复核仍成立，不重复开单：

- **C1 数据丢失**：`runner.ts:185-191` 只递归删除 `.../sessions/<projectKey>/huaanwork-skill-discovery-slot`，不再按项目目录清空用户会话。
- **未确认零正式写盘**：正式技能只经 `skills-host.ts:532-563` 的 `createSkillFromSuggestion` 落盘。
- **字符脱盲**：`os-observer-worker.ts:165` 不读 `keychar`；纯修饰键忽略（`:150-153`）；打字突发在起点取窗口快照（`:166-171`）；`mousedown` 先结算突发（`:177-181`）。
- **§8 R1–R8a**：省略 `content` 的 accept、`syncOs` 失败回读（`host.ts:255-258`）、`inFlightCluster`（`runner.ts:149,213,359,611`）、截断 PEM、load 合并、mousedown 结算突发、Host 黑名单复用 sanitizer、queue-full 单决策。`R8b` 维持不改 `SkillsView`。
- **本机 `1Password 7`**：前缀规则已覆盖，A5 修复仍然有效。

计划内功能在代码层齐全：默认开启、三源采集、子会话上卷、双通道阈值、可抢占单槽、双入口确认、保存后默认未启用。`max_tokens: 8_192`、C7-2 不扩冻结外联正则、C9 不加裸 `Promise.race`，均与既有规格/校准一致。

### 9.4 仍开放、但不算新的合并阻断代码缺陷

- Windows 实机 OS observer（披露流、UIPI、安装包）：**BLOCKED**
- macOS 签名+公证干净系统 TCC（含是否保留 `NSInputMonitoringUsageDescription`）：**BLOCKED**
- C.5 真实密码管理器负对照：**BLOCKED**
- C.3 真实模型 skip reason 文本：**PARTIAL**
- `uiohook-napi` 静态链接 `libuiohook` LGPL 合规：**OPEN**（阻断发版）
- Owner 仍待裁定：`C7-2` 冻结外联正则是否扩表；`C9` 是否引入代际令牌后再做有界退出
- 已登记延期：I1 TCC prompt、I6 原生 mousemove、I10-e 双锁、I13-2 子运行上卷、I13-5 Windows 路径大小写、无前缀连字符长 token / `glpat-` / `xoxb-` 前缀枚举

### 9.5 本轮合并判决

| 级别 | 数量 |
| --- | --- |
| Critical | 0 |
| Important | 2（`I-N1`、`I-N2`） |
| Minor | 4（`M-N1`–`M-N4`） |

**Ready to merge? With fixes**

架构、隔离、未确认零正式写盘，以及前几轮 Critical / Important 修复在当前 HEAD 上站得住；typecheck、policy 测试与 19 个聚焦套件通过。合并前应补上 AWS Secret 脱敏和密码管理器显示名/进程名黑名单这两处规格隐私缺口，并补会在修复前失败的单测。其余开放项按发版门禁和 owner 裁定跟踪，不因合入 `master` 自动解除。本轮只登记评审结论，未改产品代码。

### 9.6 §九复核校准与收口修复（2026-12-30）

按 `/receiving-code-review` 对 §9.2 全部 6 项评审意见完成源码核对与技术校准，基于校准结论直接在 worktree `.claude/worktrees/feat+auto-skill-discovery`（基线 `1d7804a94f`，未提交、未推送）完成修复与回归测试：

| 编号 | 校准裁决 | 修复/驳回依据与变更位置 |
| --- | --- | --- |
| **I-N1** | **部分采纳（驳回无上下文裸 40 位 regex）** | `SECRET_FIELD_NAME` 新增 `(?:aws[_-]?)?secret[_-]?(?:access[_-]?)?key` 与 `(?:aws[_-])?session[_-]?token`（覆盖 `aws_secret_access_key`、`secret_access_key`、`aws-secret-access-key`、`awsSecretAccessKey`、`aws_secret_key`、`AWS_SESSION_TOKEN` 等），并新增 `maskPairedAwsSecrets()` 在 `AWS_ACCESS_KEY` 替换为 `AKI****` **之前**按 200 字符窗口配对遮蔽含大写/小写/数字且含 `/` 或 `+` 的 40 位 Base64 token（严格线性复杂度）。**驳回无上下文裸 40 位 `[A-Za-z0-9+/]{40}` 规则**：`maskSecrets` 同时作用于应用日志、OS 标题与聊天回合，无上下文规则会误伤 40 字符相对路径/分支名（如 `client/HuaAnWorkDesktopV2/SettingsView01`、`refs/heads/feature/AutoSkillDiscoveryV21`），违背 `5596efc6e9` 既有日志定位原则；纯裸无上下文残余已登记 `docs/tech-debt.md` 第 61 行。变更：`dsh-plugin-huaanwork/src/mask-secrets.ts`、`tests/mask-secrets.spec.ts`（+3 测试，先红后绿）。 |
| **I-N2** | **采纳（附词干防误伤守卫与 slug 纵深）** | 将品牌唯一词干（`1password`、`bitwarden`、`keepass`、`lastpass`、`dashlane`、`nordpass`、`roboform`）改为 `startsWith` 前缀匹配以覆盖显示名、无空格进程名与 ASCII slug 变体；较短易碰撞词干（`keeper`/`enpass`）经 `QUALIFIED_PASSWORD_MANAGER_RE` 仅匹配分隔符或明确密码管理器/进程后缀，避免误伤 `Enpassant`、`KeeperRL`、`Timekeeper`、`Zookeeper`、`Bookkeeper`、`Gatekeeper`。变更：`dsh-plugin-huaanwork/src/os-observer/sanitizer.ts`、`tests/os-observer/os-observer.spec.ts`、`tests/huaanwork-host/skill-discovery-collector.spec.ts`（+2 非空洞测试，交替动作先红后绿）。 |
| **M-N1** | **采纳（扩缓冲 + 截断 fail-closed）** | `createWin32Probe` 将 `GetWindowTextW` 缓冲上限扩至 `WIN32_TITLE_MAX_CHARS = 4096`（零新增 FFI 符号、避免 `GetWindowTextLengthW`→`GetWindowTextW` TOCTOU），保留 `titleLen <= 0` 返回 `uipi-skipped` 的既有契约，并对 `titleLen >= 4095`（潜在截断）及纯空白标题返回 `unavailable`（与 macOS A4 同口径）。变更：`dsh-plugin-huaanwork/src/os-observer/foreground-window.ts`、`tests/os-observer/os-observer.spec.ts`。 |
| **M-N2** | **采纳** | 移除 `createWin32Probe` 中 `appName` 的 `\|\| 'unknown'` 回落；对空路径、尾部 `\`/`/` 分隔符（防止 `win32.basename('C:\\Apps\\')` 返回 `'Apps'`）、仅 `.exe` 或纯空白 `.exe` 一律返回 `unavailable` 并照常在 `finally` 关闭句柄。变更：`dsh-plugin-huaanwork/src/os-observer/foreground-window.ts`、`tests/os-observer/os-observer.spec.ts`（`M-N1`/`M-N2` 合并新增测试，先红后绿）。 |
| **M-N3** | **采纳（并扩至第 50–61 行全量校对）** | 校对并更新 `docs/tech-debt.md` 第 50、51、52（`permissions.ts`）、55、56、58、59、60、61 行的实际行号引用，并在第 61 行补记 `I-N1` 纯裸无上下文 AWS Secret 残余。 |
| **M-N4** | **驳回（不改代码）** | CoreGraphics 文档将 `kCGWindowOwnerName` 标为可选字段，macOS 常驻 `layer > 0` 系统覆盖层可缺失 owner 名；若对高层窗口 `!owner` 强制 fail-closed，会永久阻断 `queryCgFallback()` 对默认 Chromium/Electron/VS Code/Slack 的前景探测并把 OS observer 锁死在 `degraded`。`layer === 0` 已在 `:359-361` 对空 owner fail-closed。维持 `foreground-window.ts:335-337`（现 `:350-352`）原样。 |

**验证回执（均在 `.claude/worktrees/feat+auto-skill-discovery` 实跑）**：

| 门禁 | 结果 | 备注 |
| --- | --- | --- |
| 聚焦测试套件（5 文件：`mask-secrets` / `logging-integration` / `os-observer` / `os-observer-worker` / `skill-discovery-collector`） | **PASS** | 5/5 文件，**172 passed / 0 failed** |
| `corepack yarn workspace @huaanwork/policy check` | **PASS** | 71 tests（69 pass / 2 skipped / 0 fail）+ typecheck exit 0 |
| `corepack yarn workspace dsh-plugin-huaanwork build` | **PASS** | exit 0 |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| `corepack yarn check:whitespace && corepack yarn check:layout` | **PASS** | exit 0（含 `verify-layout`、`test:gate-scripts` 3/3、`verify-readme-versions` 6/6） |
| `corepack yarn workspace dsh-plugin-huaanwork test`（全量） | **PASS** | **396 passed / 4 skipped（400 文件）**；**6810 passed / 14 skipped（6824 测试，0 failed）**（较 §8.3 基线 6804 passed 净增 6 条通过用例） |
| `git diff --check` / 子模块边界 | **PASS** | `git diff --check`、`git diff --check 0ba062054c..HEAD` 均 exit 0；`deepseek-harness/` 零修改；未改动 `patches/uiohook-napi@1.5.5.patch`、`THIRD_PARTY_NOTICES.md` 或根 `master` 检出 |

**本轮后结论**：**Yes（代码侧就绪，可进入合并评审）**。既有发版门禁（Windows 实机、macOS 签名公证干净系统 TCC、C.5 真实密码管理器负对照、C.3 `skip` reason、静态 `libuiohook` LGPL 合规）与 2 项 owner 裁定（`C7-2` 冻结外联正则是否扩表、`C9` 是否引入代际令牌）维持开放，不因合入 `master` 自动解除。

### 9.7 §9.6 修复独立复核与校准（2026-12-30）

**复核对象**：相对已提交 HEAD `1d7804a94f8d740dd5b8306a1b78dd4a5b8a9d65` 的**未提交工作树**（8 个修改文件），不是 §9.6 自称回执。本轮按 `requesting-code-review` 派发只读评审席对照 §9.2 / §9.6 逐项核验；随后由控制器对评审席全部闭合判定、Important / Minor 做源码对照、HEAD vs 工作树探针与测试复跑。§9.6 的修复说明与门禁数字仅作定向，不以自称替代实证。

#### 9.7.1 独立核验回执（工作树，基线仍为 `1d7804a94f`）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `git rev-parse HEAD` / `git status --short` | **未提交** | HEAD 仍为 `1d7804a94f`；工作树 8 文件修改，与 §9.6 修复范围一致 |
| `git diff --check` | **PASS** | exit 0 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| 聚焦 vitest：`mask-secrets` / `logging-integration` / `os-observer` / `os-observer-worker` / `skill-discovery-collector` | **PASS** | **5/5 文件，172 passed / 0 failed**；与 §9.6 聚焦回执一致。`logging-integration.spec.ts:71` 的 `crash in main` 是既有故意失败日志用例，不是本轮回归 |
| `corepack yarn workspace dsh-plugin-huaanwork test`（全量） | **PASS** | **396 passed / 4 skipped（400 文件）**；**6810 passed / 14 skipped（6824 测试，0 failed）**；与 §9.6 自称一致 |
| 真实模块探针 `maskSecrets` / `isSensitiveOsAppName` | **见 §9.7.2 / §9.7.3** | 控制器直接加载当前工作树 `src/mask-secrets.ts` 与 `src/os-observer/sanitizer.ts` |

本轮**未**重跑 §9.6 自称的 `build`、`@huaanwork/policy check`、`check:whitespace && check:layout`，那些数字不作为本轮独立证据。未启动 GUI，未重跑真机探针或 `package:dir`。

#### 9.7.2 §9.2 原 6 项闭合校准

| 编号 | 复审结论 | 依据 |
| --- | --- | --- |
| **I-N1** | **部分闭合** | 具名字段已修好：工作树实测 `aws_secret_access_key=…`、对应 JSON、`AWS_SECRET_ACCESS_KEY=`、`secret_access_key=`、`awsSecretAccessKey`、`secretAccessKey` 均变为 `****`；`AKIAIOSFODNN7EXAMPLE` 仍为 `AKI****`；与 AKIA 邻近的裸 Secret 配对遮蔽生效（`AKI****,wJa****`）。**未闭合**：§9.2 点名的裸串 `wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY`、反引号包裹、无字段名 JSON 字符串仍原文不变。§9.6 驳回无上下文 `[A-Za-z0-9+/]{40}` **成立**：`client/HuaAnWorkDesktopV2/SettingsView01` 正好 40 字符且含 `/`、大小写与数字，与 AWS Secret 形态不可区分；无 AKIA 时该路径保持原文。残余已登记 `docs/tech-debt.md` 第 61 行。`collector.ts:465,474` 仍把回合原文送入 `maskSecrets` / `buildIntentSummary`。 |
| **I-N2** | **闭合** | 工作树实测 `Keeper Password Manager` / `KeeperPasswordManager` / `LastPass Helper` / `LastPass 4` / `KeePassXC Password Safe` / `Enpass Password Manager` 及 slug `keeper-password-manager` / `lastpass-helper` / `keepassxc-password-safe` 均为 sensitive `true`。`文本编辑` / `Google Chrome for Testing` / `CotEditor` / `KeeperRL` / `Enpassant` 仍放行。仍按原始规范化显示名匹配（`sanitizer.ts:78-83`），不是 `app-<hash>`。Host 侧继续复用 `isSensitiveOsAppName`（`collector.ts:19,212-221`）。`os-observer.spec.ts` 与 `skill-discovery-collector.spec.ts` 新增用例使用中性标题与交替动作，回退前缀规则会失败。 |
| **M-N1** | **闭合（代码/stub 层）** | `foreground-window.ts:45,97-105,121-122`：缓冲扩至 4096，`titleLen >= 4095` 与纯空白标题 fail-closed。新增 Win32 stub 测试覆盖 >511 码元且末尾含 `InPrivate` 的长标题。Windows 实机仍 **BLOCKED**。 |
| **M-N2** | **闭合（代码/stub 层）** | `foreground-window.ts:113-119` 去掉 `'unknown'` 回落；空路径、尾部分隔符、仅 `.exe` 返回 `unavailable`，句柄仍在 `finally` 关闭。 |
| **M-N3** | **基本闭合，留一处行号偏差** | `host.ts:452`、`runner.ts:615-620`、`index-store.ts:354,431-432,471`、`skill-discovery-index.spec.ts:849-885`、`skill-discovery-runner.spec.ts:1945-1966`、`skill-discovery-tools.ts:42-49`、`turn-scheduler.ts:282,298,314`、`suggestion-store.ts:264`、`os-observer-worker.ts:187`、`host.ts:272-298` 已与现文件对齐。`tech-debt.md:52` 写 `permissions.ts:21,32`：`:21` 是 `cg.func('bool CGPreflightListenEventAccess()')` 绑定，被动探测调用在 `:22` 与 `:32`。 |
| **M-N4** | **未改代码；驳回可接受，维持 Minor 残余** | `foreground-window.ts:350-352` 仍是 `if (owner && isSensitiveOsAppName(owner))`。高层 owner 不可读时继续找 layer-0。§9.6 以「常驻高层覆盖层可缺失 owner 名，fail-closed 会锁死 CG 回退」驳回；`layer === 0` 已在 `:359-361` 对空 owner fail-closed。原项本就是 Minor，不升格为合并阻断。 |

#### 9.7.3 本轮新发现

对 §9.6 修复引入或未覆盖的缺口做实证复现。结论为：**无 Critical；无新的合并前 Important；3 项 Minor 成立。** 评审席曾将裸 AWS Secret 残余继续定为 Important；控制器校准为**已登记残余，不维持合并阻断**，理由是：具名字段与 AKIA 配对已覆盖 env / JSON / CSV 主泄漏面；无上下文 40 位规则会误伤已测路径；本仓对同类 `mask-secrets` 残余（连字符长 token）此前即登记 tech-debt 而非阻断合并。§9.6 将「部分采纳」直接写成无保留 **Yes** 不够精确，本轮改判为 **Yes, with registered residuals**。

| 编号 | 问题摘要 | 校准结论 | 依据 |
| --- | --- | --- | --- |
| **R9-1** | 裸 AWS Secret Access Key 仍漏脱敏 | **残余 — 成立，不维持 Important 合并阻断** | `mask-secrets.ts:86-93,131` 的配对规则仅在邻近 `AWS_ACCESS_KEY` 时触发。工作树实证：`maskSecrets('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY')` 原文返回。规格 §6.3 要求采集文本走硬化脱敏；但无上下文规则会误伤 40 字符路径/分支名。已登记 `docs/tech-debt.md:61`。后续若要收口，须先解决路径碰撞，禁止直接加无上下文 40 位 regex。 |
| **R9-2** | 配对规则误伤 AKIA 邻近的 40 字符路径 | **Minor — 成立（本轮新引入）** | `mask-secrets.ts:86-109`。实证：`AKIAIOSFODNN7EXAMPLE client/HuaAnWorkDesktopV2/SettingsView01` → `AKI**** cli****`。`mask-secrets.spec.ts:299-314` 只覆盖无 AKIA、或相距 220 字符的路径，未锁邻近窗口。影响是观察/日志可读性，不是密钥泄漏。 |
| **R9-3** | `awsSessionToken` / `AWSSessionToken` 未纳入字段名规则 | **Minor — 成立** | `mask-secrets.ts:29` 写成 `(?:aws[_-])?session[_-]?token`，要求 `aws` 后必须有 `_`/`-`。实证：`sessionToken`、`AWS_SESSION_TOKEN` 已遮蔽；`{"awsSessionToken":"IQoJb3JpZ2luX2VjE+123/abc=="}` 与 `awsSessionToken=…` 原文保留。`awsSecretAccessKey` 能匹配，是因为对应分支用了 `[_-]?`。 |
| **R9-4** | `keeper` / `enpass` 遇空格即拦截 | **Minor — 成立** | `sanitizer.ts:70-71` 的 `QUALIFIED_PASSWORD_MANAGER_RE` 把 `[\s._-]` 当作合法后缀。实证：`Keeper of Time` → sensitive `true`。测试只锁了 `KeeperRL` / `Enpassant` 等无分隔后缀（`os-observer.spec.ts` I-N2 负向名单）。`KeeperChat` 仍放行，不属于 §9.2 点名的密码管理器显示名集合。 |

#### 9.7.4 仍开放、但不算新的合并阻断代码缺陷

- Windows 实机 OS observer（披露流、UIPI、安装包）：**BLOCKED**
- macOS 签名+公证干净系统 TCC：**BLOCKED**
- C.5 真实密码管理器负对照：**BLOCKED**
- C.3 真实模型 skip reason 文本：**PARTIAL**
- `uiohook-napi` 静态链接 `libuiohook` LGPL 合规：**OPEN**（阻断发版）
- Owner 仍待裁定：`C7-2` 冻结外联正则是否扩表；`C9` 是否引入代际令牌后再做有界退出
- 已登记延期：I1、I6、I10-e、I13-2、I13-5、无前缀连字符长 token / `glpat-` / `xoxb-`，以及本轮确认的裸 AWS Secret 残余（`tech-debt.md:61`）

#### 9.7.5 本轮合并判决

| 级别 | 数量 |
| --- | --- |
| Critical | 0 |
| Important（合并前） | 0 |
| 原 6 项 Closed | 3（`I-N2`、`M-N1`、`M-N2`） |
| Partially closed | 2（`I-N1`、`M-N3`） |
| Not closed / 驳回维持残余 | 1（`M-N4`） |
| 新 Minor | 3（`R9-2`、`R9-3`、`R9-4`） |
| 已登记残余 | 1（`R9-1` 裸 AWS Secret） |

**Ready to merge? Yes, with registered residuals**

I-N2 与 Win32 两项 Minor 已在工作树闭合；I-N1 的具名字段与 AKIA 配对泄漏已堵住。无上下文裸 AWS Secret 仍漏，但驳回有害的 40 位 regex 成立，残余已登记 tech-debt，不按合并前 Important 重开。§9.6 的无保留 **Yes** 超出「I-N1 全部闭合」的字面含义，本轮改判为 **Yes, with registered residuals**。修订仍未提交。发版门禁与 owner 裁定不因本轮复核自动解除。本轮只登记复核结论，未改产品代码。

> **§9.7 后续顺手收口（2026-12-30，未提交）**：已补齐 `R9-3`（`mask-secrets.ts:29` 改为 `(?:aws[_-]?)?session[_-]?token`，并在 `mask-secrets.spec.ts` 新增 `awsSessionToken` / `AWSSessionToken` 先红后绿断言）与 `M-N3` 行号微调（`docs/tech-debt.md:52` 两处改为 `permissions.ts:22,32`）；`R9-1`/`R9-2`/`R9-4`/`M-N4` 维持原判不改代码。

---

## 十、提交前合并评审、收口提交与提交后独立复审（2026-12-30）

**复核对象**：先评已提交 HEAD `1d7804a94f8d740dd5b8306a1b78dd4a5b8a9d65` 与当时未提交工作树；随后将 §9.6/§9.7 产品与测试修复提交为 `d8df2b7f9ab8f6bb45d70f315cc416348c1cbf8c`，再对该干净 HEAD 做独立复审。分支 `feat/auto-skill-discovery`，worktree `.claude/worktrees/feat+auto-skill-discovery`。本轮按 `requesting-code-review` 派发只读评审席；先前 §1–§9 仅作定向，结论均按当时源码复核。随后由控制器对评审席 Important / Minor 做源码对照与实证探针校准。§9.6 自称回执与 §9.7 工作树判决不以自称替代本轮实证。

### 10.1 提交前独立复核（基线 `1d7804a94f`）

提交前工作树含 8 个未提交文件（评审文档、`docs/tech-debt.md`、`mask-secrets.ts`、`foreground-window.ts`、`sanitizer.ts` 与 3 个测试文件）。评审席与控制器将**已提交 HEAD** 与**未提交工作树**分开判定，不以未提交修复替代当时可合并对象。

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `git rev-parse HEAD` / `git status --short` | **未提交修复仍在工作树** | HEAD 仍为 `1d7804a94f`；8 文件修改 |
| `deepseek-harness/` 子模块边界 | **PASS** | `git diff --name-only 0ba062054c..HEAD -- deepseek-harness` 为空 |
| HEAD 模块探针 `maskSecrets` / `isSensitiveOsAppName` | **见下表** | 控制器用 `git show HEAD:path` 抽出已提交模块后直接加载 |
| 工作树模块探针 | **见 §10.4** | 与提交后 HEAD 探针同口径 |
| 工作树聚焦 vitest（6 文件：`mask-secrets` / `os-observer*` / `skill-discovery-{collector,store,runner}`） | **PASS** | **6/6 文件，257 passed / 0 failed** |

本轮提交前未跑全量 `corepack yarn check`、未启动 GUI、未重跑真机探针或 `package:dir`。

对已提交 HEAD `1d7804a94f` 的独立探针：

```text
AKIAIOSFODNN7EXAMPLE => AKI****
aws_secret_access_key=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY => 原文不变
{"aws_secret_access_key":"..."} => 原文不变
AWS_SESSION_TOKEN=... => 原文不变
AKIA...,wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY => AKI****,原文 Secret
1Password 7 / Keeper => sensitive true
1password-7 / Keeper Password Manager / LastPass Helper / KeePassXC Password Safe => sensitive false
```

| 编号 | 提交前 HEAD 结论 | 依据 |
| --- | --- | --- |
| **I-N1** | **Important — 成立，合并前必修** | 已提交 `mask-secrets.ts:21,24,55` 只锁 Access Key ID；`\bsecret\b` 匹配不到 `aws_secret_access_key`；长 token 兜底不含 `/` `+`。规格 §6.3（`:217`）要求采集文本走硬化脱敏。`collector.ts:465` 与 `buildIntentSummary`（`index-store.ts:101-102`）把回合原文送入 `maskSecrets`。 |
| **I-N2** | **Important — 成立，合并前必修** | 已提交 `sanitizer.ts:21-66` 精确名 + 三个带尾随空格前缀，漏掉显示名/进程名/slug 变体。Host 侧 `collector.ts:212-221` 复用同一判定，但 sanitizer 已把 ASCII 名派生成 slug，第二层无法恢复原始显示名。规格 §6.2(3)（`:209`）。 |
| **M-N1 / M-N2** | **Minor — 成立** | 已提交 Win32 标题缓冲 512、空进程名回落 `'unknown'`（当时 `foreground-window.ts:94-107`）。 |
| **M-N3 / M-N4** | **Minor — 成立** | 文档行号漂移；CG 高层 owner 不可读时继续找 layer-0。 |

**提交前合并判决（已提交 HEAD `1d7804a94f`）**：**With fixes**。无 Critical；2 项 Important（`I-N1`、`I-N2`）未闭合。未提交工作树已包含对应产品/测试修复，但未提交修复不能使当时 HEAD 可合并。

既有闭合项在提交前 HEAD 上复核仍成立，不重复开单：C1 只删槽会话子目录（`runner.ts:185-191`）、未确认零正式写盘（`skills-host.ts:532-563`）、worker 不读 `keychar`（`os-observer-worker.ts:165`）。

### 10.2 收口提交

用户要求先提交再复审。提交前在 worktree 实跑：

| 门禁 | 结果 | 备注 |
| --- | --- | --- |
| `git diff --check` | **PASS** | exit 0 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| 聚焦 vitest：`mask-secrets` / `os-observer` / `os-observer-worker` / `skill-discovery-collector` | **PASS** | **4/4 文件，167 passed / 0 failed** |

提交：`d8df2b7f9ab8f6bb45d70f315cc416348c1cbf8c`

```text
fix(skill-discovery): mask AWS secret fields and close password-manager name variants
```

8 files, `+422 / -17`。提交后工作树干净。未推送。本提交把 §9.6/§9.7 已校准的产品与测试修复，以及当时的评审文档 / tech-debt 回写一并入库。

### 10.3 提交后独立复审回执（基线 `d8df2b7f9a`）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `git rev-parse HEAD` / `git status --short` | **PASS** | HEAD `d8df2b7f9ab8f6bb45d70f315cc416348c1cbf8c`；工作树干净 |
| 相对 merge-base | **50 commits** | `0ba062054c..d8df2b7f9a`；116 files，`+39287 / -330` |
| `git diff --stat 1d7804a94f..d8df2b7f9a` | **8 files** | 与 §10.2 提交范围一致 |
| `deepseek-harness/` 子模块边界 | **PASS** | 零修改 |
| 评审席自称门禁 | **仅作定向** | 评审席报告 typecheck exit 0、11 个聚焦套件 390/390、UI/settings 131/131、`@huaanwork/policy test` 69 pass / 2 skip。控制器未把这些自称数字当作本轮独立证据 |
| 控制器独立复跑 | **见 §10.4** | typecheck、7 个聚焦套件、HEAD 模块探针、`git diff --check` |

本轮提交后**未**重跑全量根 `corepack yarn check`、未启动 GUI、未重跑真机探针或 `package:dir`。不得把本机 macOS / 单测结果写成 Windows、签名 TCC 或 C.5 已通过。

### 10.4 控制器独立校准（已提交 HEAD `d8df2b7f9a`）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0 |
| 聚焦 vitest：`mask-secrets` / `os-observer` / `os-observer-worker` / `skill-discovery-{collector,store,runner,routes}` | **PASS** | **7/7 文件，313 passed / 0 failed** |
| `git diff --check 0ba062054c..HEAD` | **PASS** | exit 0 |
| 真实模块探针 `maskSecrets` / `isSensitiveOsAppName` | **见下** | 直接加载当前 HEAD `src/mask-secrets.ts` 与 `src/os-observer/sanitizer.ts` |

HEAD 探针：

```text
aws_secret_access_key=wJalr...EXAMPLEKEY => aws_secret_access_key=****
{"aws_secret_access_key":"..."} => {"aws_secret_access_key":"****"}
awsSecretAccessKey / secretAccessKey => ****
AWS_SESSION_TOKEN / awsSessionToken / AWSSessionToken => ****
AKIAIOSFODNN7EXAMPLE,wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY => AKI****,wJa****
裸 Secret wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY => 原文不变
client/HuaAnWorkDesktopV2/SettingsView01 => 原文不变
AKIA... client/HuaAnWorkDesktopV2/SettingsView01 => AKI**** cli****
AKIA...,/JalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY => AKI****,原文（40 位且以 / 起）
aws_secret_access_key=/Jalr...EXAMPLEKEY => aws_secret_access_key=****
1Password 7 / 1password-7 / Keeper Password Manager / KeeperPasswordManager => true
LastPass Helper / KeePassXC Password Safe / Enpass Password Manager / RoboFormTaskBarIcon => true
KeeperRL / Enpassant / 文本编辑 / Google Chrome for Testing => false
Keeper of Time => true
```

| 编号 | 复审结论 | 依据 |
| --- | --- | --- |
| **I-N1** | **闭合到合并门槛；裸 Secret 维持已登记残余** | `SECRET_FIELD_NAME`（`mask-secrets.ts:29`）覆盖 `aws_secret_access_key` / `secret_access_key` / camelCase 与 `(?:aws[_-]?)?session[_-]?token`。`maskPairedAwsSecrets()`（`:86-111`）仅在邻近 `AWS_ACCESS_KEY` 的 200 字符窗口内遮蔽含大小写、数字且含 `/` 或 `+` 的 40 位候选。无上下文 40 位路径/分支名保持原文。测试：`mask-secrets.spec.ts:267-322`。无上下文 `[A-Za-z0-9+/]{40}` 仍会误伤 `client/HuaAnWorkDesktopV2/SettingsView01`，驳回该修法成立。裸 Secret 残余见 `docs/tech-debt.md:61`。 |
| **I-N2** | **闭合** | `UNIQUE_PASSWORD_MANAGER_PREFIXES`（`sanitizer.ts:56-64`）与 `QUALIFIED_PASSWORD_MANAGER_RE`（`:70-71`）覆盖显示名、无空格进程名与 ASCII slug。仍按原始规范化显示名匹配（`:78-83`），不是 `app-<hash>`。Host 继续复用 `isSensitiveOsAppName`（`collector.ts:212-221`）。测试：`os-observer.spec.ts:488-512`、`skill-discovery-collector.spec.ts:2316`。 |
| **M-N1** | **闭合（代码/stub 层）** | `WIN32_TITLE_MAX_CHARS = 4096`（`foreground-window.ts:45`）；`titleLen >= 4095` 与纯空白标题返回 `unavailable`（`:103-122`）。测试：`os-observer.spec.ts:767`。Windows 实机仍 **BLOCKED**。 |
| **M-N2** | **闭合（代码/stub 层）** | 空路径、尾部分隔符、仅 `.exe` 返回 `unavailable`（`foreground-window.ts:113-119`），不再回落 `'unknown'`。 |
| **R9-3** | **闭合** | `awsSessionToken` / `AWSSessionToken` 已遮蔽；`mask-secrets.spec.ts:281-283` 锁定。 |
| **M-N3** | **对本提交文档大体闭合；§9.7 仍写「未提交」** | tech-debt 行号已随 `d8df2b7f9a` 入库。§9.7 作为历史工作树复核保留原文；当前判决以本节为准。 |

### 10.5 本轮新登记、不阻断合并的 Minor / 残余

| 编号 | 问题摘要 | 校准结论 | 依据 |
| --- | --- | --- | --- |
| **R9-1** | 裸 AWS Secret Access Key 仍漏脱敏 | **残余 — 成立，不维持 Important 合并阻断** | `maskSecrets('wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY')` 原文返回。具名字段与 AKIA 配对已覆盖 env / JSON / CSV 主泄漏面。已登记 `docs/tech-debt.md:61`。禁止直接加无上下文 40 位 regex。 |
| **R9-2** | 配对规则误伤 AKIA 邻近的 40 字符路径 | **Minor — 成立** | `mask-secrets.ts:86-111`。实证：`AKIAIOSFODNN7EXAMPLE client/HuaAnWorkDesktopV2/SettingsView01` → `AKI**** cli****`。`mask-secrets.spec.ts:314-317` 只锁相距 220 字符的路径。影响是观察/日志可读性。 |
| **R10-1** | 配对规则漏掉以 `/` 起止的 40 位 Secret | **Minor — 成立（本轮新登记）** | 候选正则（`mask-secrets.ts:25-26`）要求不以 `/` 起止。实证：邻近 AKIA 的 `/JalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY` 与 `...EXAMPLEKE/` 保持原文；同一值写在 `aws_secret_access_key=` 下仍被字段名规则遮蔽。具名字段覆盖凭据文件主路径。若收口，只允许在已配对候选边缘放宽 `/`，禁止改成无上下文 40 位规则。 |
| **R9-4** | `keeper` / `enpass` 遇空格即拦截 | **Minor — 成立** | `sanitizer.ts:70-71`。实证：`Keeper of Time` → sensitive `true`。测试负向名单（`os-observer.spec.ts:508-510`）未锁该例。少见误伤，不是泄漏。 |
| **M-N4** | CG 回退遇到高层窗口但 owner 名不可读时继续找 layer-0 | **Minor 残余 — 维持驳回强制 fail-closed** | `foreground-window.ts:350-352` 仍是 `if (owner && isSensitiveOsAppName(owner))`。layer-0 空 owner 已在 `:359-361` fail-closed。对高层 `!owner` 强制 fail-closed 可能把默认 Chromium/Electron 前景探测锁在 `degraded`。 |

无 Critical；无新的合并前 Important。

### 10.6 仍开放、但不算新的合并阻断代码缺陷

- Windows 实机 OS observer（披露流、UIPI、安装包）：**BLOCKED**
- macOS 签名+公证干净系统 TCC（含是否保留 `NSInputMonitoringUsageDescription`）：**BLOCKED**
- C.5 真实密码管理器负对照：**BLOCKED**
- C.3 真实模型 skip reason 文本：**PARTIAL**
- `uiohook-napi` 静态链接 `libuiohook` LGPL 合规：**OPEN**（阻断发版）
- Owner 仍待裁定：`C7-2` 冻结外联正则是否扩表；`C9` 是否引入代际令牌后再做有界退出
- 已登记延期：I1、I6、I10-e、I13-2、I13-5、无前缀连字符长 token / `glpat-` / `xoxb-`，以及裸 AWS Secret 残余（`tech-debt.md:61`）

上述发版门禁与 owner 裁定不因本轮复审或日后合入 `master` 自动解除。

### 10.7 本轮合并判决

| 级别 | 数量 |
| --- | --- |
| Critical | 0 |
| Important（合并前） | 0 |
| 提交前 Important 闭合 | 2（`I-N1` 达合并门槛、`I-N2`） |
| 提交前 Minor 闭合 | 2（`M-N1`、`M-N2`，代码/stub 层） |
| 已登记残余 | 1（`R9-1` 裸 AWS Secret） |
| Minor / 文档滞后 | `R9-2`、`R9-4`、`R10-1`、`M-N4`、§9.7「未提交」历史表述 |

**Ready to merge? Yes, with registered residuals**

提交前 HEAD `1d7804a94f` 因 `I-N1` / `I-N2` 不能合并。收口提交 `d8df2b7f9a` 之后，具名字段 AWS Secret / session token 已脱敏，典型 AKIA 配对 Secret 已遮蔽，密码管理器显示名/进程名/slug 变体已在捕获侧丢弃，Win32 标题与空进程名在代码/stub 层 fail-closed。剩余项是已登记残余、Minor 误伤/漏配，以及诚实标注的发版门禁。本轮只登记评审结论，未改产品代码。

---

## 十一、四次独立复核与校准（2026-12-30，HEAD `df2a4a9bb3`，qwen4 审核）

**审核方**：qwen4（6 个只读评审席 + 控制器逐条源码对照与真实模块实证校准）。

**复核基线**：`HEAD df2a4a9bb3a4cc98f94dfc08d554318996fd0c3d`（分支 `feat/auto-skill-discovery`，worktree `.claude/worktrees/feat+auto-skill-discovery`；merge-base `0ba062054c` 即当前 master，共 51 commits，116 files `+39437 / −330`；产品代码停在 `d8df2b7f9a`，其后 `df2a4a9bb3` 仅 §10 文档回写）。本轮按 `requesting-code-review` 派发 **6 个只读评审席**（A 引擎核心 / B Host 集成路由 / C OS 观察与脱敏 / D 护栏与 policy / E 客户端 UI / F 打包 CI 文档），席位**不读 §1–§10 旧结论**，对照规格、计划与 tech-debt 独立重读当前源码；控制器随后对全部 Important / Minor 做源码对照与真实模块实证校准，并重跑全量根门禁。席位自称测试计数仅作定向，以控制器根门禁复跑为准。

### 11.1 独立核验回执（基线 `df2a4a9bb3`）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| 工作区状态 / `git rev-parse HEAD` | **PASS** | 干净工作树，HEAD `df2a4a9bb3` |
| `git diff --check 0ba062054c..HEAD` | **PASS** | exit 0 |
| `deepseek-harness/` 子模块边界 | **PASS** | `git diff --name-only 0ba062054c..HEAD -- deepseek-harness` 为空 |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck` | **PASS** | 真实退出码 0（`ec=$?` 直取） |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check`（全量根门禁） | **PASS** | 真实退出码 0；Desktop **396 passed / 4 skipped（400 文件）**，**6810 passed / 14 skipped（6824 测试，0 failed）**，与 `d8df2b7f9a` 产品基线一致；含 `verify:licenses`、`verify:profile-boot`（AA）等全部 verify 门；日志内 Error/FAIL 行均为负例用例预期日志，汇总行集合无 failed |
| 门禁后工作树 | **PASS** | 根门禁未污染任何跟踪文件（`git status --porcelain` 为空） |
| 真实模块探针 `maskSecrets`（HEAD vs master）/ `validateDiscoveryStructure`（逐字抽取） | **见 §11.2** | 控制器直接加载 HEAD `src/mask-secrets.ts` 与 `git show 0ba062054c:` master 版对照；结构校验器从 `skill-discovery-tools.ts:30-60` 逐字抽取实跑 |

本轮**未**启动 GUI、未重跑真机探针、未重跑 `package:dir`。打包真验（`package:dir` exit 0 + 物理核验 arm64 产物）停留在 `fe1880f7c5`；其后产品代码有 `a33804c11f` / `d8df2b7f9a` 两波修复（含入包 src 文件），**发版前须重打包复验**，登记为 PENDING（§11.4）。

### 11.2 六席判决与控制器校准总表

六席原始判决：A **Yes**（0C/0I/1M）、B **Yes**（0C/0I/2M）、C **With fixes**（0C/1I/4M）、D **With fixes**（0C/1I/1M）、E **Yes**（0C/0I/2M）、F **Yes**（0C/0I/1M）。控制器逐条独立校准后：**2 项 Important 成立（合并前必修），7 项 Minor 成立（非阻断），1 项归入已登记残余，3 项驳回或降为非缺陷**。无 Critical。

| 编号 | 席 | 问题摘要 | 校准结论 | 依据（控制器实证） |
| --- | --- | --- | --- | --- |
| **R11-I1** | C | 中文脱敏覆盖缺口：繁体键全明文 + 弯引号/角引号值漏尾 | **Important — 成立，合并前必修** | 真实模块探针：`密碼：hunter2supersecret`、`密鑰=abc987654321` HEAD 与 master **均原样**（master 本无中文规则，故为**新增加固的覆盖缺口，非回归**）；`密码：“admin 12345”` → `密码：**** 12345”`、`密码：「top secret pass」` → `**** secret pass」`（HEAD 漏尾，master 全明文）。口径不一致实证：`sanitizer.ts:44,46,87` 黑名单已含繁体「密碼/鑰匙圈存取/無痕/隱私/銀行卡/支付密碼」，而 `mask-secrets.ts:27,31` CN 规则仅简体「密码\|口令\|密钥\|令牌\|私钥」，引号值规则（`:44`）仅 ASCII `"'`。规格 §6.3（`:217`）明列「常见中文口令/密钥表达」，中文 IME 默认弯引号属常见形态。非 Critical：落盘本机 `0o600`、公网受 `allow_network` 门控。修复方向：CN 标签补繁体变体（密碼/密鑰/私鑰；口令/令牌繁简同形），引号值字符类纳入 `“”‘’「」`；补修复前必红单测，且不破坏既有 25 项 mask-secrets 用例（含中文负向散文）。 |
| **R11-I2** | D | `HTTP_URL_STRIP_RE` 字符类过宽，中文紧邻/控制字符使 `scripts/` 结构禁令被整体吞掉绕过 | **Important — 成立，合并前必修** | `skill-discovery-tools.ts:39` 字符类 `[^\s<>"'`)\]]` 不排除 CJK/全角标点/控制字符。逐字抽取实跑：`参考https://x/a。运行scripts/evil.sh`、`参考https://x/a（见scripts/x.sh）`、`https://x/a\u0001scripts/evil.sh`、`参考https://x/a运行scripts/evil.sh` **全部 PASS-THROUGH**；正对照 `运行 scripts/evil.sh`、裸 `scripts/evil.sh`、全角空格分隔均 BLOCKED；负对照文档链接 `https://doc.example.com/scripts/a.js` 与 markdown 链接正确放行。该文件 merge-base 不存在，属本分支新代码；违反规格 §7.3「结构禁令所有 accept 路径均强制执行」（`:410`），且该指令不含冻结外联词，emit 与三条 accept 路径及 description/whenToUse 字段检查同时失守。非 Critical：候选仍需用户确认 + 手动启用，正文在卡片可见。修复方向：URL 字符类收紧为 ASCII URL 字符（排除非 ASCII 与控制字符），保留文档链接放行口径，**不动 §7.3 冻结外联表**；补 CJK 紧邻/控制字符先红后绿回归。与 mask-secrets `WEB_URL` CJK 项（M2-2 R-4 已裁定独立任务）是不同文件/规则，勿混淆。 |
| **R11-M1** | A | `EXT_RE` 较规格冻结式多 `\b`，>10 字符扩展名整体丢弃而非截断匹配 | **Minor — 成立** | 规格 `:258` 冻结式 `\.[a-z0-9]{1,10}`；实现 `index-store.ts:38` 为 `/\.[a-z0-9]{1,10}\b/giu`。席方探针 `report.verylongext` 规格式得 `.verylongex`、实现得 null。`fileExtensions` 仅存储字段，不参与 `computeClusterSimilarity` 也不入候选证据，近零功能影响。去 `\b` 对齐或补注校准说明。 |
| **R11-M2** | B | `sessionExitPlanMode` 未接 `assertNotReservedSlotSession` | **Minor — 成立** | `sessions.ts:1997-2012` 无守卫；I12-a 注释（`:1760-1763`）明列 send/resume/open/remove/cancel 五 RPC，exitPlanMode 不在清单。伪造保留槽 id 且槽在跑时经 `:2010` `agent.cancel({kind:'user'})` 中止后台归纳。本地 RPC、归纳本就可抢占、runner 优雅处理 cancel，纵深防御缺口非数据/隐私风险。 |
| **R11-M3** | B | 五 RPC `reserved-session-id` 拒绝路径零直接单测 | **Minor — 成立** | 全 `tests/` grep `reserved-session-id` 命中 0；隔离 spec 只测 sessionList 隐藏。守卫本身正确（`sessions.ts:1764-1769`），建议补逐 RPC 拒绝伪造 discovery/kb-org id 的靶向测试。 |
| **R11-M4** | C | 长 snake_case 标识符相对 master 新误伤（grep 回归） | **Minor — 成立（建议与 R11-I1 同波修）** | HEAD vs master 真实模块对照：`test_should_return_error_when_input_is_invalid` master 原样 / HEAD `tes****`；`MAX_CONCURRENT_BACKGROUND_WORKER_SLOTS` master 原样 / HEAD `MAX****`。分支长 token 兜底纳入 `_`（`mask-secrets.ts:60`）新吞下划线标识符，与 `5596efc6e9` / tech-debt:61「可 grep 标识符优先」原则同源冲突（当时为 `-` 显式排除并有测试钉扎，`_` 侧无钉扎）。仅日志可读性影响，非隐私/数据风险，定 Minor。修复方向（含 `_` 时要求混合大小写+数字再命中）有漏掉全小写密钥的取舍，须连取舍登记，不得静默扩类。 |
| **R11-M5** | E | OS 状态校验器与文案映射在 SkillsView/Settings 重复维护 | **Minor — 成立** | `SkillsView.tsx:52` 与 `Settings.tsx:137` 各自 `OS_OBSERVER_STATES` + 守卫 + 文案函数，措辞相近但独立，新增状态易漂移。建议抽 `logic/` 共享。 |
| **R11-M6** | E | `completeInPageAccept` 未断言 `result.ok` | **Minor — 成立** | `SkillsView.tsx:383` 无条件 `markSettled`；当前两调用方均保证 ok（`:401-405` 有 `!result?.ok` 前置检查），防御性缺口，未来新调用方传失败结果会误标 settled。入口加 `if (!result.ok) return`。 |
| **R11-M7** | F | `yarn.lock` 给 uiohook-napi 记 `node-gyp: "npm:latest"` 与真实 manifest 不符 | **Minor — 成立（良性）** | `yarn.lock:17112` vs 安装树 manifest 仅 `node-gyp-build: ^4.8.4`（控制器复核一致）。沿袭 fs-ext 既有 `latest` 写法，安装门禁绿、node-gyp 已由 fs-ext 提供。后续与真实 manifest 对齐/钉扎，非合并阻断。 |
| **R11-R1** | C | AWS 配对密钥边界形态（首/尾 `/`、无数字）漏网 | **已登记残余 — 不另开新单** | 探针证实 `AKIA… /wJalr…`、`AKIA… …KE/`、无数字配对 40 位均原文。与 §10.5 `R10-1`（首尾 `/`）及 tech-debt:61 裸密钥残余同族；具名字段路径已覆盖常见粘贴。收口只允许在已配对候选边缘放宽，禁止无上下文 40 位 regex。 |
| **R11-X1** | C | 既有过度脱敏（exit code / ERR_TIMEOUT / sessionId / git SHA） | **驳回为新发现（master 既有）** | HEAD vs master 探针 4 项均 SAME（master 已如此），非本分支引入，不计合并阻断。席方所列 `?keyword=` 子项被探针证伪（两侧均原样），撤回。 |
| **R11-X2** | C | 支付/凭据标题特征丢弃开发者文件标题（checkout.tsx — VS Code 等） | **非缺陷（规格明文）** | 规格 §6.2(3)（`:209`）明确要求「窗口标题命中凭据/支付特征的场景」捕获侧丢弃。实现合规；开发者受众信号损失属**规格层面权衡**，仅作 spec-issue 观察记录，不改代码。 |
| **R11-X3** | D | skip 缺 reason 静默兜底 `low-value`、超 256 截断 | **非缺陷（计划明示）** | 计划 `:2246` 逐字给出 `…slice(0, 256) : 'low-value'` 兜底，方向安全（不写冷却）。属计划明示允许行为，不作缺陷；规格 §7.2「必填」措辞与计划兜底的口径差仅作文档观察。 |

### 11.3 当前 HEAD 上仍闭合的既有结论（本轮席位重验）

- **C1 数据丢失**：runner 仅递归删槽自身会话子目录、父目录非递归 rmdir（A/B 席重验 `runner.ts:185-191,252-254`）。
- **未确认零正式写盘**：`createSkillFromSuggestion`（`skills-host.ts:532`）唯一正式落盘入口，仅经 POST /accept 显式确认调用；引擎不 import 写函数（B 席 grep 证实）。
- **字符脱盲 / 捕获侧丢弃 / fail-closed**：worker 不读 keychar、patch 删 `EVENT_KEY_TYPED` 改 ListenOnly、敏感目标双层黑名单、Win32 截断/空名与 macOS 空标题/空 owner fail-closed（C 席重验）。
- **护栏四处联动 / 围栏转义 / 信任域**：挂载即 allow 未挂载 deny、execute() 身份复核、`\u003c/\u003e` 围栏转义、local-lan 簇绝不选公网、模型面变更取消在途（D 席重验）。
- **UI 竞态 / 双击 / XSS / 披露闸门**：单调 seq + settled ref、按 id 同步锁、React 文本子节点、UIPI 文案仅 win32、undefined 基线守卫正确（E 席重验）。
- **补丁钉扎 / 双架构原生校验 / 最小权限 entitlements / 文档诚实**：patch 校验和与缓存一致、全 darwin 架构影子拒绝、plist 与上游逐字节一致、acceptance 未把单测/无签名当签名 PASS（F 席重验）。
- §8 R1–R8a、§9/§10 I-N1/I-N2/M-N1/M-N2/R9-3 闭合项本轮未翻案（C/D 席探针与 §10.4 一致）。

### 11.4 仍开放、但不算新的合并阻断代码缺陷

- Windows 实机 OS observer（披露流、UIPI、安装包）：**BLOCKED**
- macOS 签名+公证干净系统 TCC（含 `NSInputMonitoringUsageDescription` 去留裁定）：**BLOCKED**
- C.5 真实密码管理器负对照：**BLOCKED**；C.3 真实模型 skip reason 文本：**PARTIAL**
- 静态 `libuiohook` LGPL 合规：**OPEN**（阻断发版，非合并）
- **打包真验 PENDING（本轮新登记）**：`package:dir` + 物理核验停留在 `fe1880f7c5`，其后 `a33804c11f` / `d8df2b7f9a` 改了入包 src；发版前须重打包复验。
- Owner 仍待裁定：`C7-2` 冻结外联正则是否扩表；`C9` 是否引入代际令牌后再做有界退出。
- 已登记延期：I1、I6、I10-e、I13-2、I13-4、I13-5、M4、M9、M6、无前缀连字符长 token / `glpat-` / `xoxb-`、裸 AWS Secret（tech-debt:61）、R10-1 配对边缘、R9-2/R9-4、M-N4。

### 11.5 本轮合并判决

| 级别 | 数量 |
| --- | --- |
| Critical | 0 |
| Important（合并前必修） | 2（`R11-I1` 繁体/弯引号脱敏、`R11-I2` URL 剥离绕过结构禁令） |
| Minor（非阻断） | 7（`R11-M1`–`R11-M7`） |
| 已登记残余 | 1（`R11-R1`） |
| 驳回 / 非缺陷 | 3（`R11-X1` master 既有、`R11-X2` 规格明文、`R11-X3` 计划明示） |

**Ready to merge? With fixes**

架构、隔离、未确认零正式写盘与历轮 Critical/Important 修复在当前 HEAD 上仍站得住；全量根门禁 exit 0（6810 passed / 0 failed）。但本轮两处**新代码**缺口经控制器真实模块实证成立且均为规格明文要求：中文脱敏的繁体/弯引号形态（§6.3）与 `scripts/` 结构禁令的中文紧邻绕过（§7.3），须合并前修复并补先红后绿回归。两处改动均小且局部（CN 标签/引号类扩展、URL 字符类收紧为 ASCII），不触碰冻结外联表、Yarn patch 与 notices。7 项 Minor 非阻断，其中 R11-M4（snake_case 误伤）建议与 R11-I1 同波处理。发版门禁、owner 裁定与打包复验 PENDING 不因合入 master 自动解除。本轮只登记评审结论，未改产品代码。

### 11.6 §十一复核校准与收口修复（2026-12-30）

按 `/receiving-code-review` 对 §11 全部 13 项逐条独立源码核验与真实模块探针复现，并基于校准结论在 worktree `.claude/worktrees/feat+auto-skill-discovery`（基线 `bd42ec5d3f`，**未提交、未推送**）完成修复与回归测试；权威评审文档保持在主工作树（未在分支重建副本，遵循 `bd42ec5d3f` 裁定）。

#### 11.6.1 全部 13 项校准裁决与变更清单

| 编号 | 校准裁决 | 依据与修复/驳回说明 |
| --- | --- | --- |
| **R11-I1** | **成立，采纳修复（修正正则方案）** | 探针实证繁体键（`密碼`/`密鑰`/`私鑰`）确全明文，弯/角引号含空格值（`密码：“admin 12345”`、`密码：「top secret pass」`、`密码：‘my pass word’`、`口令=『my secret phrase』`）确漏尾；§11 原建议把 `“”‘’「」` 直接纳入引号字符类若配对称反向引用 `\3` 会失效（非对称开闭引号须按对列举）。修复：`mask-secrets.ts` 扩充 `CN_SECRET_FIELD_NAME` 繁体变体，新增按对列举的 `QUOTED_VALUE_LITERAL`（排除 `\r\n` 防未闭合跨段误吞），并将 `NAMED_SECRET` / `CN_NAMED_SECRET` 合并为单次匹配（移除冗余的 `*_QUOTED_VALUE` 二次 pass，防吞 `密码：「single」后续` 中的紧邻正文），同时覆盖 `password=“my secret pass”`。测试：`tests/mask-secrets.spec.ts`（先红后绿）。 |
| **R11-I2** | **成立，采纳修复** | 探针实证 `参考https://x/a。运行scripts/evil.sh`、`参考https://x/a（见scripts/x.sh）`、`https://x/a\u0001scripts/evil.sh`、`参考https://x/a运行scripts/evil.sh`、`参考 https://example.com/a,scripts/evil.sh` 均返回 0（绕过）。修复：`skill-discovery-tools.ts` 将 `HTTP_URL_STRIP_RE` 收紧为严格线性分段的纯 ASCII URL 模式（authority+path / `?query` / `#fragment`），阻断非 ASCII、控制字符及 `\`/`;`/`|`/`(`/`,`/非 query `&&` 紧邻绕过，保留全部文档链接（含 query `&`、fragment `#`、括号路径）放行口径；不动 §7.3 冻结外联表。测试：`tests/huaanwork-guardrails/skill-discovery-tools.spec.ts`（先红后绿，含 proposal 与 accept 宽松支）。 |
| **R11-M1** | **事实成立，驳回「去 `\b`」（保留 `\b` + 补注释）** | `index-store.ts:38` 多 `\b` 属实，但去 `\b` 会把 `report.verylongext` 截断成非法假扩展名 `.verylongex`。保留 `\b` 并在 `index-store.ts` 补 1 行校准注释。 |
| **R11-M2** | **成立，采纳修复** | `sessions.ts` `sessionExitPlanMode` 确缺 `assertNotReservedSlotSession(sessionId)`；已补守卫并更新注释（五→六个 RPC）。 |
| **R11-M3** | **成立，采纳补测** | 全 `tests/` 原无 `reserved-session-id` 直接单测；在 `tests/huaanwork-host/skill-discovery-isolation.spec.ts` 新增 6 RPC 靶向拒绝单测（覆盖 `DISC` / `huaanwork-skill-discovery-other` / `ORG`，并验证 `sessionExitPlanMode` 拒绝对活体保留槽调用 `planMode.set` 与 `agent.cancel`；先红后绿）。 |
| **R11-M4** | **成立，采纳修复 + 登记取舍** | 探针实证 `test_should_return_error_when_input_is_invalid`、`MAX_CONCURRENT_BACKGROUND_WORKER_SLOTS` 等长下划线标识符相对 `master` 新增误打码。修复：拆分 `LONG_TOKEN_PATTERN` 并引入 `maskLongToken()`，含 `_` 时要求同时具备 `[A-Z]`+`[a-z]`+`[0-9]` 才脱敏；不含 `_` 的纯字母数字 ≥32 保持 `master` 行为。取舍（无字段名、含 `_` 且缺大小写或数字的长密钥保持原文，与 `master` 一致）已登记 `docs/tech-debt.md:61`。测试：`tests/mask-secrets.spec.ts`（先红后绿）。 |
| **R11-M5** | **成立，采纳抽取共享模块** | 新建 `src/client-huaanwork/logic/osObserverStatus.ts`（`Record<OsObserverState, Record<'skills' \| 'settings', string>>` 编译期穷举，逐字保留 `SkillsView` / `Settings` 各自 6 态文案与缺省文案）；`SkillsView.tsx`、`Settings.tsx` 与 `App.tsx`（复用 `isOsObserverStatus`）均接入共享模块，`Settings.tsx` 避免重复拼接 `detail`。测试：`tests/client-huaanwork/osObserverStatus.spec.ts`。 |
| **R11-M6** | **成立，采纳修复** | `SkillsView.tsx` `completeInPageAccept` 入口补 `if (!result?.ok) return;` 防御守卫。 |
| **R11-M7** | **误报，驳回（不改 `yarn.lock`）** | `dsh-plugin-huaanwork/node_modules/uiohook-napi/package.json:51` 显式声明 `"gypfile": true`（且含 `binding.gyp`）；Yarn 4 解析器对所有 `gypfile: true` 原生包（同见 `master` 既有 `fs-ext`/`fsevents`/`nan`）自动合成 `node-gyp: "npm:latest"`。手改会破坏 `yarn install --immutable`。 |
| **R11-R1** | **准确合理，维持登记残余** | 同 §10.5 `R10-1` 与 `docs/tech-debt.md:61`，本轮不动。 |
| **R11-X1** | **驳回结论成立，纠正两处实证偏差** | `master` 与分支探针均显示：`https://example.com/search?keyword=hello` 两侧**均遮蔽**为 `?keyword=****`（`SENSITIVE_QUERY_KEY` 中 `key` 无词边界；§11 称「两侧均原样、证伪」不准确）；`ERR_TIMEOUT` 单独出现时两侧**均不遮蔽**（仅接在 `code=` 等具名字段后才遮蔽）。均为 `master` 既有行为，驳回结论维持。 |
| **R11-X2** | **准确合理，维持非缺陷** | 规格 §6.2(3) 明文要求丢弃支付/凭据标题特征，实现合规，本轮不动。 |
| **R11-X3** | **结论成立，纠正「不写冷却」括注** | 计划 `:2246` 确明示 `low-value` 兜底；但 `runner.ts:576-577` `submitSkip` 会调用 `recordModelSkip` 写入 7 天冷却，安全方向是不落候选/正式技能，而非「不写冷却」。本轮不动。 |

#### 11.6.2 本轮验证回执与开放门禁

| 门禁 | 结果 | 备注 |
| --- | --- | --- |
| 先红验证（`mask-secrets` / `skill-discovery-tools` / `skill-discovery-isolation`） | **预期红** | 3 文件，5 failed / 71 passed（精确命中 `R11-I1`、`R11-M4`、`R11-I2`、`R11-M2/M3`） |
| 聚焦 Host/Guardrails/脱敏套件（8 文件） | **PASS** | **340 / 340 passed**（`mask-secrets` 30、`logging-integration` 5、`skill-discovery-tools` 17、`skill-discovery-isolation` 29、`skill-discovery-index` 30、`skill-discovery-runner`、`skill-discovery-routes` 56、`sessions` 116） |
| 聚焦客户端套件（5 文件） | **PASS** | **112 / 112 passed**（`osObserverStatus` 2、`skillsView` 13、`SkillEditorModal` 21、`settings` 25、`skill-discovery-ui` 51） |
| `check:whitespace` + `check:layout` | **PASS** | exit 0（含 `verify-bilingual-docs` 51/102、`verify-market-dependency-direction`、`test:gate-scripts` 3/3、`verify-readme-versions` 6/6） |
| `workspace @huaanwork/policy check` | **PASS** | 71 tests（69 pass / 2 skipped / 0 fail）+ typecheck exit 0 |
| `workspace dsh-plugin-huaanwork build` | **PASS** | exit 0（修复 `SkillsView.tsx` 冗余 `OsObserverStatus` 类型导入后重跑通过） |
| `workspace dsh-plugin-huaanwork typecheck` | **PASS** | exit 0（首次命中 `SkillsView.tsx:31` `TS6196`，已移除并重跑通过） |
| `workspace dsh-plugin-huaanwork test`（全量） | **PASS** | **397 passed / 4 skipped（401 文件）**；**6818 passed / 14 skipped（6832 测试，0 failed）**（较 §11.1 基线 6810 passed 净增 8 条通过用例） |
| `git diff --check` / 受保护边界 | **PASS** | `git diff --check` exit 0；`deepseek-harness/`、`patches/`、`yarn.lock`、`THIRD_PARTY_NOTICES.md` 零修改；分支内无评审文档副本；主工作树无已跟踪文件改动 |
| `workspace dsh-plugin-huaanwork package:dir` + 物理产物核验（§18） | **PASS** | exit 0（33 s）；`30,620 files / 917,789,099 bytes`；arm64/x64 `uiohook-napi.node` 薄架构且 `strings` 死锁标记全 `0`、无 `build/Release` 影子、`Info.plist` OK；确认 §11.6 全部修复代码已打入 `.app/Contents/Resources/app/lib/` |
| `verify:closure` + `verify:licenses`（打包后） | **PASS** | exit 0；`316` first-party nodes 闭包、`707` packages（`10` bundled）、notices 未漂移 |

- **提交状态**：未执行 `git commit` / `git push`。
- **已关闭（2026-12-30 选项 1）**：`C7-2`、`C9`（Owner 裁定不做，已落盘 `docs/tech-debt.md:50-51`）；`package:dir` 重打包物理复验（`PENDING` → **PASS**，详见 `acceptance.md` §18；未重跑 `dist:mac-smoke`）。

#### 11.6.3 选项 2 闭环（2026-12-30，LGPL Route A + C.3 真实模型后台槽）

Owner 裁定：`1、路线 A`；`2. 立即启动 C.3`；`3. C.5 继续维持 BLOCKED`。详细数据见 `acceptance.md` §19 与 `docs/tech-debt.md:45,49`：

- **Stage A — LGPL Route A 工程与打包闭环（CLOSED）**：新增 `dsh-plugin-huaanwork/licenses/{LGPL-3.0.txt,GPL-3.0.txt,libuiohook-NOTICE.md,uiohook-napi@1.5.5.patch,uiohook-napi-binding.gyp}`（针对 `electron-builder` `NodeModuleCopyHelper.js:20` 无条件剔除 `node_modules/**/binding.gyp`，改以 `licenses/uiohook-napi-binding.gyp` 随包并由 `verify-licenses.mjs` Pass 4 `hostFileMirrors` 强制字节一致）；通过 `verify:notices` 重生成 `THIRD_PARTY_NOTICES.md`；`package:dir`（exit 0，42 s）及 `inspect-app.mjs`（`/tmp/sd-lgpl-pkg-2026-12-30.json`）确认 6 个合规文件字节完全一致入包（`thirdPartyNoticesInApp: 1`、`lgplFullTextMatches` 含 `licenses/LGPL-3.0.txt`、`bindingGypFilesInApp` 含 `licenses/uiohook-napi-binding.gyp`、arm64/x64 `staleMarkers` 全 `0`、无 `build/`）。串行门禁全绿：`verify:licenses` 6/6（`707 packages checked (10 bundled); 3 use notice-required licenses (LGPL-3.0-or-later); notices verified`）、`verify:closure` 4/4（`316` nodes）、`verify:bundled` 11/11（`160` files）、`typecheck` exit 0、全量 `test` **397 passed / 4 skipped（401 文件），6818 passed / 14 skipped（6832 测试，0 failed）**。（正式法务书面签字若为发版流程要求，仍属代码外流程项；`sharp-libvips` 上游 `LICENSE` 现状未变。）
- **Stage B — C.3 隔离真实模型后台槽复验（PASS）**：第 1 次 50 ms 轮询（`/tmp/sd-c3-evidence-run1/c3-facts.json`）抓到 4 份快照到 event 19 及 7 天冷却但错过 `appendLines() -> rm(slotSessionDir)` <10 ms 窗口；第 2 次采用同卷 POSIX hardlink（零产品代码改动，`/tmp/sd-c3-evidence/c3-facts.json`）在 post-rm 完整读回 **24 条事件**（止于 `turn/end completed`），确认 5 轮合格间距 `[189303, 189415, 189566, 189685]` ms、`observationsSha256: 8f01316ace8e3eb7603782869436044e1cd7429af9e8bfa4787bc9f9636fba63`、`dailyRunsUsed=1`、7 天冷却 `os-activity:63e9a7ec1a996577 → 1799243692145`、逐字 `skill_discovery_emit_candidate` 调用 `{"decision":"skip","reason":"not-mappable-to-huaanwork-skill"}`、工具返回 `已跳过候选：not-mappable-to-huaanwork-skill`、`osCandidates=[]`、`slotDirsRemoved=true`、`tempDirsRemaining=[]`、`dailyUnchanged=true`、`secretScan=CLEAN`、残留进程 `0`。
- **继续维持 `BLOCKED`**：Windows 实机 OS observer、macOS 签名+公证干净系统 TCC、C.5 真实密码管理器负对照（Owner 裁定维持 `BLOCKED`）。

---

## 十二、Gemini4 §11 修复波独立复核与校准（2026-12-30，HEAD `aecd33d8bf`，qwen4 复核）

**复核对象**：Gemini4 按 §11 评审意见落地的 4 个提交——`fb98bbd00a`（fix：R11-I1..M6）、`0f1f50e871`（LGPL Route A 合规产物）、`2563d29d4b`（docs：选项 1/2 裁定 + C.3 PASS）、`aecd33d8bf`（.gitattributes 豁免随包补丁副本空白检查）。**修复方 Gemini4，复核方 qwen4**；方法为源码对照 + 真实模块前后探针 + 全量根门禁 + **控制器独立重跑 `package:dir` 物理核验**，不以 §11.6 自称回执替代实证。Gemini4 在 §11.6 对 §11 提出的反纠正（M7/X1/X3 + I1 处方）本轮逐条独立实证后再采纳。

### 12.1 独立核验回执（基线 `aecd33d8bf`）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| 工作区 / `git diff --check 0ba062054c..HEAD` / 子模块边界 | **PASS** | 干净工作树；diff --check exit 0；`deepseek-harness/` 零修改 |
| 聚焦回归套件（8 文件：mask-secrets / skill-discovery-tools / isolation / osObserverStatus / logging-integration / verify-packaged-runtime / package / uiohook-patch） | **PASS** | 真实退出码 0；**246 passed / 1 skipped（247）** |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check`（全量根门禁） | **PASS** | 真实退出码 0；Desktop **397 passed / 4 skipped（401 文件）**，**6818 passed / 14 skipped（6832，0 failed）**，与 §11.6 自称一致；`verify:licenses` 707 包 / 3 个 LGPL notice-required / notices verified；门禁后工作树干净 |
| `corepack yarn workspace dsh-plugin-huaanwork package:dir`（控制器独立重跑） | **PASS** | 真实退出码 0；清单含 `desktop/licenses=5 files` + `THIRD_PARTY_NOTICES.md`；afterPack `verify-packaged-runtime` 通过 |
| `.app` 物理核验（控制器实测，非回执转述） | **PASS** | 6 合规条目齐全且字节一致（notices 55,217 / NOTICE 3,960 / LGPL 7,651 / GPL 35,149 / patch 6,393 / binding.gyp 2,388）；patch/gyp/notices 与源 `cmp` 逐字节相同；`prebuilds/darwin-arm64` 83,616 B + `darwin-x64` 58,256 B（mode 755）；`build/`、`build/Release` 影子均不存在；主可执行 `lipo` = arm64 |
| 真实模块探针 `maskSecrets`（HEAD vs master）/ `validateDiscoveryStructure`（逐字抽取） | **见 §12.2** | 24 项脱敏期望全中；14 种绕过全拦、5 种合法文档链接全放行 |

### 12.2 §11 各项闭合校准（控制器实证）

| 编号 | 复核结论 | 依据 |
| --- | --- | --- |
| **R11-I1** | **闭合** | 探针：`密碼：hunter2supersecret`/`密鑰=abc987654321`/`私鑰：secret123` → `****`；弯/角/单弯/白角引号含空格值（`密码：“admin 12345”`、`密码：「top secret pass」`、`密码：‘my pass word’`、`口令=『my secret phrase』`）整体遮蔽；尾部正文保留（`密碼：「admin 12345」 后续`→`密碼：**** 后续`、`密码：「single」后续`→`密码：****后续`）；英文键弯引号 `password=“my secret pass”`→`password=****`；繁体 JSON 键遮蔽；简/繁负向散文原样。实现按对列举 `QUOTED_VALUE_LITERAL`（非对称开闭引号不能用对称反向引用），合并单次匹配防吞紧邻正文。 |
| **R11-I2** | **闭合** | 逐字抽取实跑：§11 四形态 + `\u007f`/`;`/`\|`/`\`/`,`/`(`/`&&` 等共 **14 种绕过全 BLOCKED**；`https://doc/scripts/a.js`、markdown 链接、query `&`+fragment `#`、括号路径 Wikipedia 链接等 **5 种合法文档链接全放行**。`HTTP_URL_STRIP_RE` 收紧为线性分段纯 ASCII（authority+path / ?query / #fragment），未动 §7.3 冻结外联表。 |
| **R11-M1** | **闭合（保留 `\b` + 校准注释，有意偏离冻结式）** | `index-store.ts:38` 保留 `\b` 并补注：去 `\b` 会把 `report.verylongext` 截断成假扩展名 `.verylongex`。属对规格 §6.3(5) 冻结式的**有意、已记录偏离**（非静默），近零功能影响（fileExtensions 仅存储字段）。 |
| **R11-M2** | **闭合** | `sessions.ts:2003` `sessionExitPlanMode` 补 `assertNotReservedSlotSession`，注释五→六 RPC。 |
| **R11-M3** | **闭合** | `skill-discovery-isolation.spec.ts` 新增 6 RPC 拒绝伪造保留 id 单测，并以 spy 断言 `planMode.set`/`agent.cancel` 零副作用（非空洞）。 |
| **R11-M4** | **闭合 + 取舍登记** | `maskLongToken`：含 `_` 须同时具备大小写+数字才遮蔽。探针：`test_should_return_error_when_input_is_invalid`/`MAX_CONCURRENT_BACKGROUND_WORKER_SLOTS`/`my_very_long_snake_case_variable_name_123` 原样；混合大小写+数字下划线串、`ghp_`、纯字母数字 ≥32 仍遮蔽；`ws-1-session-<uuid>` 可 grep、40 位 git SHA 仍遮蔽（master 行为保留）。取舍（含 `_` 且缺大小写或数字的裸长密钥保持原文，与 master 一致）已登记 `tech-debt.md:61`。 |
| **R11-M5** | **闭合** | 抽取 `logic/osObserverStatus.ts`（`Record<OsObserverState, Record<'skills'\|'settings', string>>` 编译期穷举），逐字保留两页 6 态文案与缺省文案；SkillsView/Settings/App 接入；新 spec 精确文案断言 + 正负向（非空洞）。 |
| **R11-M6** | **闭合** | `SkillsView.tsx:344` `completeInPageAccept` 入口 `if (!result?.ok) return;`。 |
| **R11-M7** | **撤回（误报，采纳 Gemini4 反纠正）** | 实证：uiohook-napi `package.json` `gypfile:true`；master `fs-ext@2.1.1` 锁文件同样含 `node-gyp:"npm:latest"`。该条目是 Yarn 4 对 gypfile 原生包的标准合成（master 既有 fs-ext/fsevents/nan 同形），非元数据失真；手改会破坏 `yarn install --immutable`。§11 将其列为 Minor 属误报，撤回，不改 yarn.lock。 |
| **R11-R1** | **维持登记残余** | 同 §10.5 R10-1 / tech-debt:61，本轮不动。 |
| **R11-X1/X2/X3** | **维持非缺陷（措辞纠正见 §12.3）** | X1 master 既有、X2 规格明文、X3 计划明示，结论均维持。 |

### 12.3 对 Gemini4 §11.6 反纠正的独立确认（采纳）

按「席方纠正须自证」逐条实证，**全部成立，采纳并就地纠正 §11 措辞**：

- **M7**：见 §12.2，确为 Yarn gypfile 合成，§11 Minor 误报撤回。
- **X1**：探针证实 `https://example.com/search?keyword=hello` 在 HEAD 与 master **均**遮蔽为 `?keyword=****`（URL 查询键规则）；§11 所用裸 `?keyword=test`（无 URL）两侧均原样。`ERR_TIMEOUT` 裸串两侧均不遮蔽，仅接 `code=`/JSON `code` 字段才遮蔽。故 §11「?keyword= 子项被证伪（两侧均原样）」措辞过宽——URL 上下文确遮蔽；「master 既有、非本分支引入」结论不变。
- **X3**：`runner.ts:577` `submitSkip` 经 `recordModelSkip` 写 **7 天冷却**；§11「方向安全（不写冷却）」括注错误，安全方向应为「不落候选/正式技能」。计划 :2246 明示 `low-value` 兜底、非缺陷结论不变。
- **I1 处方**：§11 建议「弯引号直接纳入引号字符类」若配对称反向引用 `\3` 会对非对称开闭引号失效；Gemini4 按对列举 `QUOTED_VALUE_LITERAL` 为正确实现，采纳。

### 12.4 本轮新观察（非阻断 Minor）

- **未闭合弯引号漏尾**：`密码：“admin 12345`（无闭引号）→ `密码：**** 12345`，畸形输入尾部残留；闭合形态（本轮缺陷本体）已全遮蔽。窄边缘，非阻断。
- **非 ASCII IRI 文档链接误拦**：`https://例え.jp/scripts/a.js` 被 BLOCKED（ASCII-only URL 剥离不匹配非 ASCII authority，`scripts/` 残留命中）。百分号编码 IRI 不受影响；技能提案中极罕见，属安全收紧的可接受取舍，非阻断。
- **§11.6.2「未提交」表述滞后**：修复已提交为 `fb98bbd00a` 等 4 提交，§11.6.2 仍写「未执行 git commit」，属文档滞后（不影响代码事实）。

### 12.5 Owner 裁定选项的复核（§11.6.3 / acceptance §18–19）

- **LGPL Route A（工程与打包 CLOSED）**：控制器独立核实 `licenses/libuiohook-NOTICE.md` 含归属/版权/三处修改/对应源码路径/重链接步骤；`verify-licenses.mjs` Pass 4 强制 6 文件存在 + 文本断言 + 补丁与 binding.gyp 字节镜像；`verify-packaged-runtime.ts` 强制 6 条目；notices 经生成器加 static-native 行（未手改）；独立重跑 `package:dir` + 物理核验全 PASS（§12.1）。**正式法务书面签字仍属代码外发版流程项**；`sharp-libvips` 上游 LICENSE 现状未变。
- **C.3 真实模型后台槽（PASS，回执核实）**：控制器读 `/tmp/sd-c3-evidence/{c3-facts,slot-snapshots,secret-scan}.json`——捕获会话含**样本专属推理**（点名 `app-65d1c37c27e5`、`c3notes-da792a.txt`/`c3board-da792a.txt`）+ 逐字 `{"decision":"skip","reason":"not-mappable-to-huaanwork-skill"}` + 7 天冷却 `os-activity:63e9a7ec1a996577→1799243692145` + `slotDirsRemoved=true` + `secretScan=CLEAN`，证明为真实模型回合（非 §17 合成占位）。**披露缺口**：回执仅记 `provider:deepseek-official, model:"local"`，未记 base_url 端点（隔离 profile 已清理）；C.3 PASS 限于无签名 dev 隔离实例。原 PARTIAL 的具体原因（skip reason 文本未捕获）已闭合。
- **C7-2 / C9（CLOSED won't-do）、C.5（维持 BLOCKED）、LGPL Route A**：docs 记录为 2026-12-30 Owner 裁定。**Owner 已于 2026-12-30 向 qwen4 复核会话明确确认上述裁定与授权一致**（C7-2 不扩冻结外联表、C9 不引入代际令牌接受 5 s 硬兜底、C.5 维持 BLOCKED、LGPL 走 Route A）。代码侧 C7-2 冻结表未动、C9 未加裸 `Promise.race`，与裁定方向一致。

### 12.6 仍开放（不因本轮闭合）

- Windows 实机 OS observer / 安装包：**BLOCKED**
- macOS 签名+公证干净系统 TCC（含 `NSInputMonitoringUsageDescription` 裁决）：**BLOCKED**
- C.5 真实密码管理器负对照：**BLOCKED**（Owner 裁定维持）
- LGPL 正式法务书面签字（若发版流程要求）：代码外流程项
- 已登记延期残余（tech-debt）：I1/I6/I10-e/I13-2/I13-4/I13-5/M4/M9/M6、裸 AWS Secret、R10-1 配对边缘、R9-2/R9-4、M-N4、含 `_` 缺大小写或数字裸长密钥取舍等。

### 12.7 本轮合并判决

| 级别 | 数量 |
| --- | --- |
| Critical | 0 |
| Important（合并前） | 0（§11 两项 R11-I1/I2 经实证闭合） |
| §11 Minor 闭合 | M1（记录偏离）/M2/M3/M4/M5/M6 |
| 撤回误报 | M7（Yarn gypfile 合成） |
| 新非阻断观察 | 未闭合弯引号漏尾、非 ASCII IRI 误拦、§11.6.2 文档滞后 |
| 已登记残余 | 维持 |

**Ready to merge? Yes（代码侧就绪，owner 裁定已确认）**

§11 两项合并前必修 Important 经控制器真实模块前后对照实证闭合，7 项 Minor 中 M1–M6 已处理、M7 确认为误报撤回；全量根门禁 exit 0（6818/0 failed），控制器独立重跑 `package:dir` 物理核验全 PASS。Gemini4 对 §11 的三处反纠正（M7/X1/X3）与 I1 处方纠正经独立实证全部成立、采纳。LGPL Route A 工程与打包闭环、C.3 真实模型 skip reason 闭合（端点披露缺口已注明）。**Owner 已于 2026-12-30 向 qwen4 确认 C7-2/C9 won't-do、C.5 维持 BLOCKED、LGPL Route A 裁定与授权一致**，合并前置裁定条件已解除；Windows/签名 TCC/法务签字等发版门禁不因合入 master 自动解除。本轮只登记复核结论，未改产品代码。

---

## 十三、kimi-k3.1 独立合并质量评审与三模型对抗裁决（2026-12-31，HEAD `aecd33d8bf`）

**评审方**：**kimi-k3.1**（独立评审发起、范围核定、三模型串行流程编排与结果落档）。按 `requesting-code-review` 锁定提交范围，再依 `code-reviewer` 流程由 `code-review-primary` 初评、`code-review-calibrator` 逐条复核校准、`code-review-adversary` 对抗裁决；三个阶段严格串行并完整传递上一阶段报告。最终合并结论以对抗阶段为准。

**评审对象**：`feat/auto-skill-discovery` 的实现 diff，而非重新评审计划。BASE / merge-base 为 `0ba062054cee664af6257b665e6a1f3d6b8dd9ef`，HEAD 为 `aecd33d8bfbd3a2d807b7bd95f89a92a534ccf93`；相对 `master` 为 0 behind / 58 ahead，125 files，约 `+40362 / -351`。§1–§12 保留为历史记录，本节登记同一 HEAD 上的新一轮独立发现，不沿用 §12.7 的 Yes 自证。

### 13.1 独立核验回执与边界

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| 提交范围 | **PASS** | merge-base 等于当前 `master` `0ba062054cee`；评审 HEAD `aecd33d8bfbd` |
| 分支对象读取 | **PASS** | 三阶段均使用 `git diff` / `git show HEAD:path` / `git grep ... HEAD`；未以 `master` 工作区同名文件替代 HEAD |
| 工作区保护 | **PASS** | 未 checkout、未建 worktree；评审前后 `git status --short` 一致，仅有原有 `.claude/` 与 5 份未跟踪文档，未将其纳入分支评审 |
| `GIT_ATTR_SOURCE=aecd33d8bf git diff --check 0ba062054..aecd33d8bf` | **PASS** | exit 0；shipped patch 四行上游空白已由分支 `.gitattributes` 正确豁免，不登记为缺陷 |
| 测试 / typecheck / 构建 | **本轮未复跑** | 为保持只读，未运行会写文件的命令；`acceptance.md:1345,1370` 的 397 files / 6818 passed 仅作既有记录，不称为本轮实测 |
| 真机与签名行为 | **本轮未验证** | Windows、macOS 签名公证干净系统 TCC、真实密码管理器负对照继续按发版门禁跟踪 |

### 13.2 本轮评审项与校准结果

| 编号 | 初评级别 | 最终级别 | 问题摘要 | 最终处置 |
| --- | --- | --- | --- | --- |
| **K3-I1** | Important | **Important** | macOS 授权完成后没有权限复查与 observer 自动启动触发点 | **唯一合并阻断项** |
| **K3-I2** | Important | **Minor** | 会话删除 API 不等待发现数据物理级联，崩溃/立即退出窗口内可能留下轨迹和候选 | 非阻断，后续加固并补测 |
| **K3-I3** | Important | **Minor** | 删除进行中的子会话只移除 ID，已上卷内容仍可能随根回合落盘 | 非阻断，后续修复并补测 |
| **K3-M1** | Minor | **Minor** | `existingSkillNames` 可使实际模型输入突破 24 KiB 硬预算 | 非阻断，后续修复并补测 |
| **K3-M2** | Minor | **Minor** | 配额写盘窗口内取消会白扣一次当日额度 | 非阻断，后续修复并补测 |
| **K3-M3** | Minor | **Nit** | 过期候选只在 Host 启动时物理清理 | 可选存储卫生优化 |

#### K3-I1. macOS 授权完成后不会自动启动观察器（Important，合并阻断）

- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:407-412`、`dsh-plugin-huaanwork/src/os-observer/supervisor.ts:482-488,503`、`dsh-plugin-huaanwork/src/electron-shell-generation.ts:438-440,598-600`、`dsh-plugin-huaanwork/src/client-huaanwork/logic/osObserverStatus.ts:25`。
- **最短触发链**：默认开启发现功能的 macOS 用户首次启动时被动权限检测失败，进入 `permission-required`；点击“前往系统设置授权”并完成授权后返回应用，`openOsPermissions()` 只执行 `shell.openExternal`，没有后续 `syncOs()`。主进程 `did-become-active` 只 `show()`，窗口 `focus` 只清除角标；`getStatus()` 与 `getOsObserverStatus()` 只读缓存，权限门禁态也不会自行排重试。
- **实际影响**：用户按主引导路径完成授权后仍停留在待授权状态，必须重启、重新开关发现功能或修改会触发 `onSettingsChanged` 的设置才能启动 worker。UI 却写明“授权后自动开启”，规格 `:548`、计划 `:4801` 也把授权后进程启动列为验收项。
- **测试缺口**：`skill-discovery-routes.spec.ts:1166-1186` 与 `skill-discovery-ui.spec.tsx:1025-1037` 只验证按钮透传；`os-observer.spec.ts:1784-1812` 虽证明再次 `syncState` 能转为 `active`，但没有产品接线测试保证权限变化后会再次触发它。
- **对抗裁决**：成立，维持 Important；重启或手动切换开关只是恢复手段，不推翻自动触发点缺失。合并前必须按以下二选一真正处置：
  1. **推荐实现**：在 `did-become-active` / 窗口 focus 上对 `permission-required` 做去抖的被动权限复查并调用 `syncOs()`，保持 `quitting` / dispose 门禁且不主动弹窗；补“未授权启动 → 授权 → 重新激活 → worker fork 且 active”的回归测试，删除触发点时测试必须变红。
  2. **Owner 明确接受不实现**：改实 `osObserverStatus.ts:25` 文案，在 `docs/tech-debt.md` 登记缺口，并把授权后启动场景明确并入 macOS 干净系统 TCC 发版门禁。只改文案不能满足原验收项，不能默认为已闭环。

#### K3-I2. 会话删除未等待发现数据物理级联（由 Important 校准为 Minor）

- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/sessions.ts:1073-1075,1106-1139,1366-1378`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/collector.ts:752-796`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/index-store.ts:662-680`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:439-471`。
- **成立部分**：`postSessionDiscoveryCleanup` 以 fire-and-forget 丢弃 Promise，`removeSession()` 返回前不等待清理；`host.dispose()` 不跟踪该在途任务，删除墓碑仅在内存。慢盘、崩溃或强杀落在清理窗口内时，已删会话轨迹或 pending 候选可能在下一次启动复活。
- **降级依据**：级联同 tick 同步启动并先过滤内存索引，随后立即尽力 flush 与撤销候选；规格 `:262` 可对应同步索引删除，计划 `:1949-1950` 明确规定非阻塞投递，因此初评“与计划同步口径冲突”的论断不成立。规格 `:504` 的“同步抹除”严格口径与未登记的崩溃残余仍需处置，但不维持 Important 合并阻断。
- **建议**：跟踪在途清理并在 `dispose()` 内有界等待；必要时持久化删除墓碑并在启动加载时套用。补受控阻塞 flush / 写锁及删除后立即重启的磁盘复查测试，不能只靠 `vi.waitFor` 证明路由返回时已完成物理删除。

#### K3-I3. 删除进行中的子会话只移除 ID（由 Important 校准为 Minor）

- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/collector.ts:87-99,463-527,559-585,772-774`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/index-store.ts:672-676`。
- **成立部分**：`onSessionRemoved(childId)` 对活跃根回合只删除 `contributingChildSessionIds` 中的 ID，未清除对应 `toolEvents`、`promptHints`、`mcpRefItems`；根回合完成后这些内容仍以 `rootId` 落盘，后续再按 child ID 删除已无法定位。
- **降级依据**：子会话不在 `session.list`（`sessions.ts:1928-1939`），现有 UI 删除确认框只由顶层会话列表行触发，当前仅直接调用 `session.remove` 并传子会话 ID 可达，因此最终定为 Minor；但代码行为仍违反规格 `:262` 对 contributing child 关联数据的删除要求。
- **建议**：删除已参与上卷的子会话时直接丢弃受影响活跃根回合，或记录内部来源 ID 后逐字段过滤；补“子会话内容进入活跃根回合 → 删除 → 根回合 completed → 磁盘无子会话残留”的非空洞回归测试。

#### K3-M1. `existingSkillNames` 可突破 24 KiB 输入预算（Minor）

- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/runner.ts:426-451`、`dsh-plugin-huaanwork/src/huaanwork-host/skills-host.ts:202,221-226`。
- **问题**：完整名称集合进入每次 payload 序列化，但裁剪循环只删除样本；样本删空后仍可能返回超预算 payload 并请求零样本归纳。技能数量无全局上限，名称最长 64 字符，约数百个长名称即可触达。
- **建议**：将名称列表和固定元数据纳入同一字节预算，优先保留至少一条证据样本；固定部分仍超限时返回有界错误。补大量 64 字符技能名的边界测试。

#### K3-M2. 配额写盘窗口内取消会白扣额度（Minor）

- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/runner.ts:10-12,299-301`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/suggestion-store.ts:659-673`。
- **问题**：`consumeDailyQuota()` 写入 `dailyRunsUsed + 1` 后，若取消/关闭在 await 返回前生效，runner 会阻止 `followup()` 但不退款，与文件头“followup 前被抢占/关闭不扣配额”契约冲突。
- **建议**：实现可幂等结算/退款的预留，或更正契约；在现有竞态测试 `skill-discovery-runner.spec.ts:1469-1489` 中补 `dailyRunsUsed === 0` 断言。

#### K3-M3. 过期候选只在启动时物理清理（由 Minor 校准为 Nit）

- **位置**：`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/host.ts:274`、`dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/suggestion-store.ts:31,506,675-708`。
- **校准理由**：`purgeExpiredItems()` 确只在 `host.start()` 调用，但读路径已过滤过期项，符合规格 `:500` 的“30 天过期失效”口径；日配额 5 次也限制了文件增长速度。这是长期运行实例的存储卫生优化，不作为缺陷阻断。
- **建议**：可在写路径或每日维护任务中间歇 purge，并补不重启、推进时钟超过 30 天的回收测试。

### 13.3 三阶段校准与对抗结论

| 阶段 | Critical | Important | Minor | Nit | 结论 |
| --- | ---: | ---: | ---: | ---: | --- |
| 初评 | 0 | 3（K3-I1～I3） | 3（K3-M1～M3） | 0 | Request changes |
| 复核校准 | 0 | 1（K3-I1） | 4（K3-I2/I3/M1/M2） | 1（K3-M3） | 有条件可合并，仅 K3-I1 需合并前处置 |
| 对抗终审 | 0 | 1（K3-I1） | 4 | 1 | **Request changes / 质检不通过** |

- 初评 6 项均有代码事实依据，无整项误报；K3-I2、K3-I3 的 Important 定级和 K3-M3 的 Minor 定级被推翻并降级。
- 对抗阶段未能推翻 K3-I1、K3-M1、K3-M2，也未发现新的高置信 Critical / Important。发现槽 fail-closed、信任域、用户回合优先、捕获侧脱盲、客户端文本渲染及删除路由接线等抽查未出现新的合并阻断。
- 对抗阶段部分推翻“K3-I1 只改文案并登记即可等价闭环”的宽口径：若选择不实现，必须同时完成文案、技术债、发版门禁登记及 Owner 明确接受，不得把原授权后启动验收项写成已通过。
- 本轮三阶段均只读，未修改产品代码、测试、计划、规格或验收证据；本次仅按用户要求把评审结果追加到本文档。

### 13.4 测试证据与发版门禁

- 现有测试在 K3-I1/I2/I3/M1/M2/M3 对应失败路径上均缺少能钉住契约的断言；既有“全绿”不能证明这些场景已覆盖。
- 本轮未复跑任何测试、typecheck、构建或打包。`acceptance.md` 的 397 files / 6818 passed / 0 failed 是 HEAD 既有验收记录，不是 kimi-k3.1 本轮实测结论。
- 以下仍是**发版门禁，不额外作为合并阻断**：Windows 实机 OS observer / UIPI / 安装包；macOS 签名+公证干净系统 TCC（应包含 K3-I1 授权后启动场景）；C.5 真实密码管理器负对照；LGPL 正式法务书面签字（若发版流程要求）。

### 13.5 本轮合并判决

**Ready to merge? No — Request changes（当前未达到可合并质量基准）**

唯一合并硬条件是闭环 **K3-I1**，优先实现应用重新激活后的权限复查与自动启动并补有效回归测试；若 Owner 选择明确的 won't-do 路径，则须按 §13.2 的完整替代条件落档，而非仅修改文案。K3-I2/I3/M1/M2 可排期，但建议登记并各补能复现失败路径的回归测试；K3-M3 可选。发版门禁不因本节评审或后续合入 `master` 自动解除。

---

## 十四、K3 修复波独立复核与校准（2026-12-31，HEAD `d5c61ac3d8`，Qoder 控制器 + 4 只读席）

**评审方**：Qoder 控制器（基线复算、全量门禁、变异反证、逐项校准）+ 4 个按文件面拆分的只读评审席（A.OS 权限重激活 / B.会话级联 / C.配额与预算 / D.UI 与路由）。席位禁跑测试、typecheck、构建与真机探针；**全部测试与变异均由控制器实跑**，席位结论经控制器自证后才采纳。

**评审对象**：`d5c61ac3d8`（`fix(skill-discovery): close K3 review findings`，17 文件 `+1077 / −43`）——即 §13 六项发现的修复波。该波**此前从未被独立复核**，且 §13 自身声明全程未复跑任何测试（§13.1 / §13.4）。§1–§13 保留为历史记录，本节不沿用 §13.5 的 No 自证。

### 14.1 独立核验回执（控制器实跑）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| 基线复算 | **PASS** | merge-base `0ba062054cee`；HEAD `d5c61ac3d811`；**125 文件 `+41,396 / −351`**。与 §13 在 `aecd33d8bf` 的 `+40,362` 相差恰为 K3 波 `1077 − 43 = 1034`，两轮规模自洽 |
| 相对 `master` | **1 behind / 59 ahead** | behind 的 `4a67fa7272` 是 master 上 docs-only 的评审稿提交（双基线，不 revert） |
| `git merge-tree --write-tree master HEAD` | **PASS exit 0** | 无冲突；结果树 `2e6734cdb1` 保留本评审稿 |
| `git diff --check 0ba062054c..HEAD` | **PASS exit 0** | 无空白/冲突标记问题 |
| 子模块边界（`deepseek-harness/`） | **PASS** | 整支与 K3 波均零修改 |
| `NO_COLOR=1 corepack yarn check` | **exit 0** | 桌面 **6829 passed / 14 skipped / 0 failed**（397 passed、4 skipped，共 401 文件）；5 个 vitest 套件合计 **7576 passed / 0 failed**；`verify-licenses` **707 包**（10 bundled、3 个 LGPL-3.0-or-later）notices 已验 |
| 定向 6 个 K3 相关套件 | **exit 0** | **330 passed**（UI 52 / collector 67 / routes 59 / runner 59 / store 34 / os-observer 59） |
| 新增用例数 | **11 个用例 + 1 个 describe** | 按 runner 增量核算：6818（§12 记录）+ 11 = 6829。**不数 describe** |
| 工作树保护 | **PASS** | 三次变异均 `cp` 备份 + 还原后 `git diff` 空证；终态 `git status --short` 为空、HEAD 未变 |
| 真机与签名行为 | **本轮未验证** | Windows、macOS 签名公证干净系统 TCC、真实密码管理器继续按发版门禁跟踪 |

门禁日志内的 `failed` / `FAIL` 字样经逐条核对均为**用例名或负例日志**，非真实失败；判决取汇总行集合与日志内真实退出码，不取复合命令末命令退出码。

### 14.2 §13 六项闭合校准总表

| 编号 | §13 级别 | 本轮闭合判决 | 决定性证据 |
| --- | --- | --- | --- |
| **K3-I1** | Important（唯一合并阻断） | **GENUINE** | 真实触发链逐跳核实（见下）+ 变异打红对应用例（14.3 第 1 发）。属 §13.2 **路径 1**，非文案闭合 |
| **K3-I2** | Minor | **PARTIAL** | 路由屏障仅覆盖 3 处；4 个自动化路由仍 fire-and-forget；dispose 预算倒挂；墓碑未持久化（R14-M1） |
| **K3-I3** | Minor | **GENUINE** | `collector.ts:799-801` 三个内容数组按 `sourceSessionId` 逐字段过滤，`:808-811` 重算 `hasChildSessions`；`endpointTier` 保守不降级；无过删 |
| **K3-M1** | Minor | **GENUINE** | `runner.ts:454` 用 `Buffer.byteLength(...,'utf8')` 真字节；`:457-458` 先判**完整围栏文本**；`:460` 名表预留 `min(名表JSON, 4096)`；`:462-467` 裁剪条件 `length > 1` **保证 ≥1 样本**；`:468` 单样本+空名表仍超限返回 `undefined` 抛有界错误；`:470-479` 名表前缀单调二分，收敛无 off-by-one |
| **K3-M2** | Minor | **GENUINE** | `runner.ts:303-309` 扣减成功后 `canStillStart()` 复核 → `refundDailyQuota(quotaStamp)`；**守卫到 `followup` 之间零 await**（不会退掉已发起推理的额度）；全仓仅 1 个退款调用点（无双退）；退款复用同一 stamp 且真落盘。残留：无预留 id，同日 `used > 1` 时重复调用会多退（当前生产不可达） |
| **K3-M3** | Nit | **GENUINE** | `host.ts:123` 24 h 常量、`:265-269` `setInterval` + `unref?.()` + 单飞守卫、`:494-496` dispose **同步** `clearInterval` 并置 `disposed`；`store` 用调用时 `now()`，跨日正确 |

**K3-I1 端到端链（控制器逐跳核实）**：`host.start()` → `syncOsObserverState`（`electron-runtime.ts:1101-1110`）的 `finally` → `syncOsPermissionRecheckArming`（`:486-492`，仅 `darwin` + `permission-required` + `!quitting`）→ `armOsPermissionRecheck`（`:468-473`，挂 `did-become-active` / `browser-window-focus`）→ 250 ms 去抖（`:279`、`:494-510`，`timer.unref?.()`，回调内再查 `quitting`）→ `supervisor.recheckPermissions()`（`supervisor.ts:540-555`，守卫 `!desiredEnabled || state !== 'permission-required' || current` 直接 no-op，经串行队列，**被动探测不弹窗**）→ `startWorker()` → `await ready` → `notifyStatusChanged()` → runtime `onStatusChanged` → disarm + `subscribeOsStatus`（`:1083`）→ bridge（`host-runtime-bridge.ts:476-490` / `:265-284`，与 osActivity 兄弟同构、同信任域、`detachHostResources` 统一释放）→ `skill-discovery/host.ts:329-343` `emitChanged` → `App.tsx:2857-2862` → `Settings.tsx:659-664` 权限分区重拉（`host.ts:352-362` 实时读 supervisor，非缓存）。`prepareToQuit`（`:1594-1596`）与 shell disposer（`:617`）均 disarm 并清定时器。

**文案未改**：`logic/osObserverStatus.ts:25` 仍为「系统级操作监测待授权：当前仅运行应用内监测，授权后自动开启」。该承诺现在有真实触发点支撑，因此**不构成虚假文案**；但其在干净系统上的实际兑现仍须由 macOS 签名+公证 TCC 门禁验证（见 14.6）。

### 14.3 变异反证（控制器实跑，三发）

| # | 变异 | 实测结果 | 结论 |
| --- | --- | --- | --- |
| 1 | 空化 `armOsPermissionRecheck`（在 `electron-runtime.ts:469` 插入 `if (true) return`） | **exit 1，1 failed / 58 passed**；失败用例正是 `K3-I1 darwin reactivation debounces permission recheck…`（`os-observer.spec.ts:3204`），`AssertionError: expected undefined to be 1` | K3-I1 **主进程触发点非空洞**，删触发点必红 |
| 2 | 删除 `App.tsx:2861` 的 `setSkillDiscoverySignal((prev) => prev + 1)` | **exit 0，全量 397 文件 / 6829 passed 全绿** | K3-I1 **渲染器这一跳无任何测试覆盖**（R14-M2） |
| 3 | 删除 `host.ts:518` 的 `await collector.drainPendingRemovals(200)` | **exit 0，routes + collector 两套件 126 passed 全绿** | 标题声称「有界等待…磁盘零残余」的 dispose 用例**空洞**（R14-M3） |

**可复跑**：worktree 内 `NO_COLOR=1 corepack yarn workspace dsh-plugin-huaanwork test <spec>`；变异前 `cp` 备份，还原后以 `git diff` 空证确认。原始日志位于 `/tmp/asd-review-2026-12-31/`（`root-check.log` / `targeted-k3.log` / `mut-i1-arm.log` / `mut-app-signal.log` / `mut-drain.log`，**易失、未入库**；退出码另存同名 `.exit`）。

### 14.4 本轮新增 Minor（5 项，均非合并阻断）

- **R14-M1｜K3-I2 闭合声称过宽，实为 PARTIAL**。路由屏障只覆盖 `sessions.ts:1140`、`routes.ts:1515`、`:1827` 三处；`routes.ts:1659`（`automation.remove`）、`:1693`（`automation.deleteRun`）、`:1765`（`automation.pruneSessions`）、`:1496`（`project.remove` 的自动化腿，其会话不在 `cascadedSessionIds` 内）仍 fire-and-forget——它们经 `releaseAndDiscardSession`（`routes.ts:244-247`）→ `releaseSessionRuntime`（`sessions.ts:1010`）→ `postSessionDiscoveryCleanup`（`:1075`）投递了清理却从不等待。另有**预算倒挂**：`host.ts:518` 的 drain 给 **200 ms**，而清理自身 flush 预算为 **1000 ms**（`collector.ts:56` `REMOVAL_FLUSH_TIMEOUT_MS`，用于 `:761`），drain 可先超时，随后 `host.ts:528` 的 100 ms flush 只兜索引、兜不住 `reconcileSessionRemoval`；删除墓碑仍只在内存（`collector.ts:242`、`index-store.ts:416`），崩溃/强杀窗口未关闭。等待本身有界（`sessions.ts:1368` = 1000 ms、`unref`、`allSettled` + `race`、不抛错不回滚），**不会挂死 UI**。K3-I2 原本即 Minor，故不阻断；但 `d5c61ac3d8` 提交信息「wait for discovery cleanup」的口径需收窄为「session/task/project 主腿」。
- **R14-M2｜K3-I1 渲染器跳无测试覆盖**。见 14.3 第 2 发：删掉 `App.tsx:2861`（及 `:6233` 的 prop 传递）后全量仍绿。主进程与 Host 两跳分别由 `os-observer.spec.ts:3204`、`skill-discovery-routes.spec.ts:2515` 真实钉住，唯独渲染器环节未成立 §13「删除触发点必须变红」。产品接线本身正确，属**测试缺口**而非产品缺陷。
- **R14-M3｜dispose 用例空洞**。`skill-discovery-routes.spec.ts:2548` 标题为「K3-I2 host.dispose() 有界等待在途 onSessionRemoved 完成后再退场，磁盘零残余候选」，实际只 `await Promise.resolve()` 推进一个微任务就断言 `disposedDone === false`，且末尾同时 `await removePromise`，磁盘断言由 reconcile 自身兑现而非 drain。见 14.3 第 3 发实证。
- **R14-M4｜`collector.ts:840` 派生 promise 无人接**。`void task.finally(() => pendingRemovals.delete(task))` 的派生 promise 未附 handler，`task` 一旦 reject 即 unhandledRejection（本仓 `installFailLoud` 会退进程）。**可达性极低**：`runSessionRemoved`（`:772`）内各 await 均已 try/catch，仅未包裹的同步段（`rememberRemovedSession`、Map/filter 操作）意外抛错才触发。一行 `.catch` 或 `task.then(cleanup, cleanup)` 即可消掉。
- **R14-M5｜名表静默截断无标记**。`runner.ts:480` 以 `sortedNames.slice(0, lo)` 截断且不告知模型，而校验侧 `:506` 重新取**全量** `taken`、`:507` 据此校验重名 → 模型可能提出一个被截掉的重名而被拒，白烧一次配额与步数。**触发门槛为数百个技能**：控制器独立复算，ASCII 64 字符名的名表 JSON = `67n + 1` 字节，`RESERVED_SKILL_NAMES_BUDGET_BYTES = 4096` 在 `n = 62` 触顶（`n=61` 为 4088 B）；保留名数随样本基字节浮动，base = 1000 / 1510 / 3000 / 5000 B 时分别为 **351 / 344 / 322 / 292** 名；中文 64 字符名 `n = 130` 已达 24,791 B 越界，约 **120 名**量级。远超正常使用量，故非阻断。建议加 `truncated` 标记。

### 14.5 本轮新增 Nit（5 项）

- **R14-N1**：`host-runtime-bridge.ts:450` 注释「五个 handler 全部无条件注册」已失实，该块实为 **7** 个（`:452 / :467 / :476 / :491 / :500 / :505 / :517`）。
- **R14-N2**：`getCurrentClusterPrompt` 因单样本超预算返回 `undefined` 时，`huaanwork-guardrails/skill-discovery-tools.ts:212` 抛「当前没有待归纳的模式簇」，与真因不符；该轮已扣配额并记退避，可空转。生产可达性低。
- **R14-N3**：`runner.ts:307` 退款失败 `.catch(() => undefined)` 静默吞、无日志（白扣一次无诊断）；`electron-runtime.ts:507` 权限复查异常同样静默。两处均为防御性兜底，建议补诊断。
- **R14-N4**：权限页开启时每个 `skill-suggestion/changed` 触发两次 `skillSuggestion.list`（App + Settings），有界重复，无渲染环。
- **R14-N5**：`os-observer.spec.ts:2972-2975` 的 bare-stub 双 dispose 增补仅断言 `toBeTypeOf('function')` 并调用两次，`not.toHaveBeenCalled()` 断的是 activity 监听而非 status 监听——删掉 `subscribeOsStatus` 的 `active` 幂等守卫仍绿。

### 14.6 文档与登记缺口（建议合并前顺手关闭，成本极低）

- `d5c61ac3d8` **零文档改动**：无验收证据段（`acceptance.md` 仍止于 §19）、无技术债登记、无评审稿收口段。本节即补上评审稿侧的收口。
- §13.4 明确要求把「授权后启动」场景并入 macOS 签名+公证干净系统 TCC 发版门禁，`docs/tech-debt.md:47` 至今未含该措辞。
- R14-M1 的 PARTIAL 口径、R14-M2 / R14-M3 两处测试缺口、R14-M5 截断标记，均应在债务表具名登记（含理由分类，不可软化成「待优化」）。

### 14.7 席位错误与控制器自纠（校准诚实性）

- **席 C 事实错误**：声称「两工作区 `node_modules` 皆空、vitest 4.1.8 未安装」——控制器实跑 vitest **4.1.8** 成功，该声称不成立；其因此未能核实的 `vi.waitFor` 行为由控制器实跑覆盖（对应用例通过）。
- **席 C 路径行号混写**：`skill-discovery-tools.ts:507` 不存在——真实路径为 `src/huaanwork-guardrails/skill-discovery-tools.ts`（**283 行**），`:507` 实属 **`runner.ts:507`**。实质指控（校验侧用全量名集）经控制器核实**成立**。
- **席 C 字节数复算不符**：其「345 名 = 24,574 B」「名表 JSON 33,534 B」与控制器独立复算不一致，已以 14.4 R14-M5 的自算区间取代；量级结论（数百个技能）一致。
- **控制器自纠**：本轮中途曾口径「新增 12 个用例」，实为 **11 个用例 + 1 个 describe**，已就地更正（见 14.1）。
- **席 A / 席 D 引用的生产行号逐一精确命中**，其 K3-I1 GENUINE 结论、席 D 的渲染器缺口与自动化路由缺口指控，均经控制器独立自证（含两次全量变异）后采纳。席 B 的 PARTIAL、预算倒挂、dispose 空洞三项指控同样经实跑证实。

### 14.8 仍开放（不因本节闭合）

- **发版门禁**：Windows 实机全部项（OS observer / UIPI / 安装包）；macOS 签名+公证干净系统 TCC（**应含 K3-I1 授权后启动场景**）；C.5 真实密码管理器负对照；LGPL 正式法务书面签字。
- **Owner 已 won't-do**：C7-2（冻结外联正则清单扩围）、C9（代际令牌有界退出，5 s 硬兜底存在）。本轮未重提。
- **已登记延期**：校准修复波 11 项 + mask-secrets 兜底刻意排除 `-` 残余，见 `docs/tech-debt.md:45-62`。
- **UNIT-ONLY**：本地化敏感应用拦截、空/超长标题 fail-closed，不得称真机通过。
- **只读无法证实**：macOS 授予「辅助功能」后系统常要求退出重开，`did-become-active` 能否在干净系统上真正兑现「授权后自动开启」，须由签名 TCC 门禁验证；失败路径会落入 degraded 重试。

### 14.9 本轮合并判决

**Ready to merge? Yes（代码侧达到可合并质量基准）— 建议合并前补一个 docs-only 收口提交**

**0 Critical / 0 Important / 5 Minor / 5 Nit**，全部非阻断。§13 的唯一合并硬条件 **K3-I1 已真实闭环**（真实触发链 + 变异打红），K3-I3 / M1 / M2 / M3 亦为真闭合；**K3-I2 为 PARTIAL**，其闭合声称需收窄。全量根门禁 exit 0（6829 / 0 failed）、合并干跑无冲突、子模块零修改。

**待 Owner 裁定三项**：

1. 是否认可「代码侧可合并」，并授权补一个 docs-only 收口提交（本节 §14 + 债务表登记 R14-M1/M2/M3/M5 + `tech-debt.md:47` 的 TCC 门禁措辞）？
2. **R14-M1**（4 个自动化路由屏障 + 200 ms / 1000 ms 预算倒挂 + 持久墓碑）本轮补修，还是登记延期？
3. **R14-M2 / R14-M3** 两处测试缺口本轮补钉，还是登记延期？

发版门禁不因本节评审或后续合入 `master` 自动解除。

---

## 十五、§14 独立校准与极小收口修复（2026-12-31，基于 HEAD `d5c61ac3d8` 工作树）

**执行范围**：按 `/receiving-code-review` 逐项复核 §14（对照 worktree `.claude/worktrees/feat+auto-skill-discovery` 的全部 17 个变更文件与上下游调用链），并按用户批准执行极小收口修补 + 文档收口。**本轮未自动提交**，`$WT`（6 文件 `+77 / -20`）与 `$MAIN`（仅本评审稿）均保持待用户审阅状态。

### 15.1 对 §14 评审结论的校准修正

- **维持 §14.9 总体判决（`Yes — 0 Critical / 0 Important`）**，同时 `K3-I1` / `K3-I3` / `K3-M1` / `K3-M2` / `K3-M3` 的 `GENUINE` 判决与 `R14-M2` / `R14-M3` / `R14-M4` / `R14-N1`–`R14-N5` 事实均经代码核实成立。
- **`R14-M1`（`K3-I2 PARTIAL`）三项子指控校准**：
  1. **4 个自动化路由未等待清理（`routes.ts:1496,1659,1693,1765`）—— 生产无实际影响**：所有自动化运行会话均由 `automation-session-ids.ts:7` 铸造 `huaanwork-auto-` 前缀（且 `stores.ts:265-335` 禁止重绑已占 `sessionId`），而 `collector.ts:304-316` 的 `isExcludedSession()` 对 `AUTO_SESSION_PREFIX` / `LEGACY_CHAT_AUTO_SESSION_PREFIX` 整条父子链无条件排除采集，因此四条路由在生产中恒为 0-unit / 0-suggestion no-op。
  2. **200 ms vs 1000 ms 「预算倒挂」—— 定性失准**：`1,000 ms` 是交互式删会话路由的单次预算（`sessions.ts:1368`、`collector.ts:56`），`drainPendingRemovals(200)` 位于应用退出 `1 s` 总预算内（`host.ts:518`），刻意收紧并非倒挂；实际可改进点仅是 `runSessionRemoved` 原先串行执行 `flushIndexBestEffort()` 与 `reconcileSessionRemoval()`（本轮已改为并发）。
  3. **内存墓碑 —— 属实但按 YAGNI 延期**：仅剩 `unlink` 到清理完成毫秒级的强杀/断电窗口，持久化墓碑需新造文件/锁/损坏恢复面，已登记至 `docs/tech-debt.md`。
- **`R14-M5`（`existingSkillNames` 静默截断）—— 降级为 Nit**：`skills-host.ts:228-234` 的 `SKILL_NAME_RE` 仅允许小写 ASCII kebab-case，§14 的「中文 64 字符 ~120 名触发」不可达；真实满长 64 字符 ASCII 需 292–351 个（常见 ~20 字符名需 ~800–1,000 个）；且 `skill-discovery-tools.ts:264-267` 返回重名错误时不调用 `concludeTurn()`，模型可在 4 步硬限内直接换名重试，不会直接白烧当日配额。
- **补充 1 项低风险 Nit**：`App.tsx:2580-2581` 在 `sidecar/status` `ready` 重连对账时调用 `refreshSkillSuggestions()`，但未递增 `skillDiscoverySignal`（重连瞬间停留在「设置 → 权限」页时 OS 状态不自动刷新，已并入 `docs/tech-debt.md`）。

### 15.2 已落实的极小修补（worktree `.claude/worktrees/feat+auto-skill-discovery`，6 文件 `+77 / -20`）

| 文件 | 变更内容 |
| --- | --- |
| `dsh-plugin-huaanwork/src/huaanwork-host/skill-discovery/collector.ts` | `runSessionRemoved` 将 `flushIndexBestEffort()` 与 `suggestionStore.reconcileSessionRemoval()` 改为 `Promise.all` 并发执行（保留同步 `removeSession` 与 `drainPendingRemovals(200)` 不变）；**`R14-M4`** 将 `void task.finally(...)` 改为 `void task.then(cleanup, cleanup)` 消除派生 promise 无 rejection handler |
| `dsh-plugin-huaanwork/src/host-runtime-bridge.ts` | **`R14-N1`**：line 450 注释由「五个 handler」更正为「七个 handler」 |
| `dsh-plugin-huaanwork/tests/client-huaanwork/skill-discovery-ui.spec.tsx` | **`R14-M2`**：新增 `<App />` → 点击「仅局域网」打开权限页 → 触发 WS `skill-suggestion/changed` → 断言 `permission-required` 实时刷新为 `active` 且「前往系统设置授权」消失 |
| `dsh-plugin-huaanwork/tests/huaanwork-host/skill-discovery-routes.spec.ts` | **`R14-M3`**：重写 `K3-I2 host.dispose()` 排空用例（删除无用 fixture `h`，改为 40 ms 真实宏任务断言 `disposedDone === false`，释放后仅 `await disposePromise` 并断言磁盘零残余，`finally` 安全回收） |
| `dsh-plugin-huaanwork/tests/huaanwork-host/skill-discovery-collector.spec.ts` | 新增并发清理回归用例：阻塞 `indexStore.flush()` 期间验证 `reconcileSessionRemoval()` 仍并发完成，`drainPendingRemovals(50)` 结算后立即返回 |
| `docs/tech-debt.md` | line 47 macOS TCC 发版门禁补入 `K3-I1 post-grant reactivation auto-start without app restart`；末尾新增校准后 `K3-I2` / `R14-M5` / `R14-N2`–`N5` / `App.tsx:2581` 残余条目 |

明确跳过项（不做）：4 个自动化路由等待屏障、放大 200 ms 退场排空预算、持久化删除墓碑、`R14-M5` 截断标记、`R14-N2`–`N5`、`App.tsx:2581`。

### 15.3 独立核验与变异反证回执（本轮实跑）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| 定向 4 套件（UI / routes / collector / os-observer） | **PASS（239/239）** | UI 53 / routes 59 / collector 68 / os-observer 59（较 §14 新增 2 例） |
| 变异反证 1（`R14-M2`：注释 `App.tsx:2861` `setSkillDiscoverySignal`） | **MUT1_EXIT=1（预期打红）** | 失败用例正是新增 `K3-I1 App 收到 WS skill-suggestion/changed…`（`expected 'permission-required' to be 'active'`）；已 `git checkout --` 还原并空 diff 确认 |
| 变异反证 2（`R14-M3`：注释 `host.ts:518` `drainPendingRemovals(200)`） | **MUT2_EXIT=1（预期打红）** | 失败用例正是重写后的 `K3-I2 host.dispose()`（`expected true to be false`）；已 `git checkout --` 还原并空 diff 确认 |
| 全量根门禁 `NO_COLOR=1 corepack yarn check` | **PASS（exit 0，3m45s）** | 桌面 **6831 passed / 14 skipped / 0 failed**（397 passed、4 skipped，共 401 文件）；5 个 vitest 套件合计 **7578 passed / 0 failed**（303 + 6831 + 244 + 88 + 112）；`verify-licenses` **707 包**（10 bundled、3 个 LGPL-3.0-or-later）notices 已验 |
| `GIT_ATTR_SOURCE=d5c61ac3d8 git diff --check` | **PASS（exit 0）** | 无空白/冲突标记问题 |
| 工作树边界 | **PASS** | `$WT` 仅含上述 6 个修改文件（`App.tsx` / `host.ts` / `deepseek-harness/` 均洁净）；`$MAIN` 仅含本评审稿改动（另保留原有未跟踪文档与 `.claude/`） |

### 15.4 仍开放发版门禁（不变）

- Windows 实机全部项（OS observer / UIPI / 首次披露 / 安装包）；
- macOS 签名+公证干净系统 TCC 验收（已含 `K3-I1` 授权后不重启自动启动）；
- C.5 真实密码管理器负对照（Owner 裁定维持 `BLOCKED`）；
- 静态 `libuiohook` LGPL 正式法务书面签字（如发版流程要求）。

---

## 十六、gemini4 小修波独立复核（2026-12-31，HEAD `d5c61ac3d8` + 6 文件未提交，Qoder 控制器）

**评审对象**：gemini4 针对 §14 的一轮小修，**未提交**，6 文件 `+77 / −20`：`docs/tech-debt.md`、`src/host-runtime-bridge.ts`、`src/huaanwork-host/skill-discovery/collector.ts`、`tests/client-huaanwork/skill-discovery-ui.spec.tsx`、`tests/huaanwork-host/skill-discovery-collector.spec.ts`、`tests/huaanwork-host/skill-discovery-routes.spec.ts`。`routes.ts` / `host.ts` / `App.tsx` / `runner.ts` / `electron-runtime.ts` / `os-observer.spec.ts` **均未触碰**。§1–§14 保留为历史记录。

### 16.1 独立核验回执（控制器实跑）

| 核验项 | 结果 | 备注 |
| --- | --- | --- |
| `NO_COLOR=1 corepack yarn check`（含 gemini4 改动） | **exit 0** | 桌面 **6831 passed / 14 skipped / 0 failed**（397 passed、4 skipped，共 401 文件）；5 个 vitest 套件合计 **7578 passed / 0 failed**；`verify-licenses` 707 包（10 bundled、3 LGPL）notices 已验 |
| 用例增量 | **+2** | 6829（§14）+ 2 = 6831：新增 UI 用例与并发用例各 1；dispose 用例是**重写**非新增。按 runner 增量核算 |
| `git diff --check` | **exit 0** | 无空白问题 |
| 他方未提交改动保护 | **PASS** | 变异前 `git diff > gemini4-wave.patch` 快照；四发变异后 `diff -q` 与快照**逐字节相同**，gemini4 改动零丢失。HEAD 仍 `d5c61ac3d8`，6 文件仍未提交 |
| 真机与签名 | **本轮未验证** | 继续按发版门禁跟踪 |

### 16.2 四项声称闭合的变异实证（四发，全部命中对应用例）

| 发 | 变异 | 实测 | 判决 |
| --- | --- | --- | --- |
| **A** | 删除 `App.tsx:2861` 的 `setSkillDiscoverySignal((prev) => prev + 1)` | **exit 1，1 failed / 52 passed**；失败用例正是 gemini4 新增的 `K3-I1 App 收到 WS skill-suggestion/changed 后经 skillDiscoverySignal 实时刷新…` | **R14-M2 真闭合**（§14 的渲染器跳缺口已钉住） |
| **B** | 删除 `host.ts:518` 的 `await collector.drainPendingRemovals(200)` | **exit 1，1 failed / 58 passed**；失败用例正是重写后的 `K3-I2 host.dispose() 有界等待…磁盘零残余候选` | **R14-M3 真闭合**。重写把「一个微任务」换成真实 `setTimeout(40)`，且 gate 阻塞时 drain 不可能完成 → **确定性钉住**，不再靠时序碰运气 |
| **C** | 把 `collector.ts` 的 flush/reconcile 并发化退回串行 | **exit 1，1 failed / 67 passed**；失败用例正是新增的 `R14 concurrent removal…`，`vi.waitFor` 超时 1017 ms | 并发化**非空洞**（见 16.3） |
| **D** | 把 `task.then(cleanup, cleanup)` 退回 `void task.finally(...)` | **exit 0，127 passed 全绿** | **R14-M4 修法构造上正确但无测试钉住**。`.then(onFulfilled, onRejected)` 附了拒绝 handler，派生 promise 不再拒绝——正确性由构造保证；unhandled-rejection 形状本就难在 vitest 内钉，记 `R16-N1`，不阻断 |

`R14-N1`（`host-runtime-bridge.ts:450` 注释「五个」→「七个」）与 §14.6 的 TCC 门禁措辞（`tech-debt.md:47` 已补 `K3-I1 post-grant reactivation auto-start without app restart`）均经核对**属实闭合**。

### 16.3 夹带的项外改动：flush/reconcile 并发化（单独审）

该改动**不在 §14 任何评审项内**，是 gemini4 自行加入的行为变更，按「修复波夹带项外改动单独审」处理：

- **安全性成立**。`reconcileSessionRemoval`（`suggestion-store.ts:724`）只在 `withStoreWriteLock` 内对 `itemsDir` 候选文件做 list/lstat/read/unlink，**完全不读观测索引**；`index-store` 用自己的 `flushing` 闩（`:412,466-479`），`withStoreWriteLock` 是 suggestion-store 的**局部**函数（`:265`，未导出）。两者**锁独立、文件集互不重叠**，无竞态、无死锁、无锁争用。注释声称的 disjointness 经核实为真。
- **真实收益**：串行时 flush（自身预算 1000 ms）先跑，200 ms drain 内候选撤销可能被**完全饿死**；并发后撤销与 flush 同时推进，慢 flush 不再阻塞候选清理。变异 C 证明该收益被测试钉住。
- **但未消除 drain 超时残余**（见 16.5）。

### 16.4 对 §14 的三处正确纠正（控制器自证后接受）

1. **`R14-M1` 的「4 个自动化路由无屏障」子项 —— 定级错误，撤回**。`isExcludedSession`（`collector.ts:289-300`）无条件排除 `AUTO_SESSION_PREFIX` 与 `LEGACY_CHAT_AUTO_SESSION_PREFIX`，检查范围含 `sessionId` + 整条 `sessionChainOf` + `resolveRootSessionId`，且在**两个采集入口**（`:399-400` 回合开始、`:552-553` 活动事件）都同时查 root 与 session。自动化会话根本不进发现池，故 `routes.ts:1496,1659,1693,1765` 的 fire-and-forget **没有发现数据可清，生产不可达**。gemini4 的可达性反驳成立，§14 该子项按误报撤回（非降级）。
2. **`R14-M5` Minor → Nit 接受**。名规则权威定义为 `packages/huaanwork-skill-format/src/markdown.ts:14` 的 `/^[a-z0-9]+(?:-[a-z0-9]+)*$/u`（`skills-host.ts:156,176,230,662` 与 `skill-duplicate.ts:63` 均据此校验），**纯 ASCII kebab-case**，故 §14 给出的「中文 64 字符名约 120 个即触达」路径**不可达**。ASCII 阈值 292–351 仍成立；「重名可在 4 步预算内重试」亦有据（`huaanwork-guardrails/skill-discovery-tools.ts:7` 注释、`runner.ts:270` 第 5 步拒绝 / 3 次同参失败停止）。
3. **`R14-M5` 的影响表述过重 —— 接受 gemini4 §15.1 的纠正**。§14 原写「白烧一次配额与步数」。经核实 `huaanwork-guardrails/skill-discovery-tools.ts:259-262`：`submitProposal` 返回 `!res.ok` 时**只 throw 字段级错误、不调用 `exec.concludeTurn?.()`**（该调用仅在成功路径 `:262`），故重名被拒**不结束本轮**，模型可在同一轮 4 步硬限内换名重试。配额按轮扣减，因此被拒提案烧的是**步数**而非必然烧掉当日配额。gemini4 的 `concludeTurn` 声称成立，§14 该影响表述据此收窄。（唯一例外：模型若反复提同一名字，`runner.ts:270` 的 3 次同参失败仍会停止本轮。）

### 16.5 分歧与对 gemini4 §15 自身声称的校准

**（a）债务表「只剩窄窗口」措辞过窄 —— 已就地修正。** gemini4 新登记行原写「Only the narrow `SIGKILL`/power-loss window between `unlink` and cleanup completion remains」。**过窄**：并发化解决了候选撤销被饿死，但 `drainPendingRemovals(200)` 对 `flushIndexBestEffort` 自身 1000 ms 预算（`collector.ts:56`）的**倒挂仍在**；dispose 后续那条 `indexStore.flush()` 会经 `flushing` 闩（`index-store.ts:466-468`）await **同一个**在途慢 flush，其 100 ms race 兜不住。因此**慢盘下索引轨迹可在正常退出后残留，无需任何 kill**，且残留的是索引轨迹而非候选。已就地改写 `docs/tech-debt.md` 该句为准确口径（明列倒挂常量、`flushing` 闩、慢盘索引轨迹与候选的区别），并把触发列补上 `slow-disk index residue at exit`。有界退场取舍本身（1 s 退出预算内故意给 200 ms）**可接受**，本项属文档诚实性而非新代码缺陷。**注意 gemini4 §15.1 第 3 条在本评审稿内仍写着「仅剩 `unlink` 到清理完成毫秒级的强杀/断电窗口」，同一过窄口径在评审稿侧尚未同步修正，以本节与债务表为准。**

**（b）gemini4 §15.1 第 2 条「预算倒挂定性失准」—— 反驳瞄错了常量，部分不成立。** 它把 `1,000 ms` 说成「交互式删会话路由的单次预算」并同时引 `sessions.ts:1368` 与 `collector.ts:56`。这是**两个不同常量、不同角色**：`sessions.ts:1368` 的 `DISCOVERY_CLEANUP_WAIT_TIMEOUT_MS` 是**路由等待清理**的预算；`collector.ts:56` 的 `REMOVAL_FLUSH_TIMEOUT_MS` 是**清理任务自身 flush 腿**的预算。§14 指的倒挂是 `drainPendingRemovals(200)` < **后者**——即排空预算短于被排空任务自己合法可用的时间，故 drain 超时时任务仍在自身预算内正常运行。用路由预算来反驳并未触及该结构事实。**结论**：倒挂作为结构事实成立；它是否算缺陷属取舍判断，gemini4 的「1 s 退出预算内刻意收紧」作为**取舍理由**有效，本节（a）已按此接受其处置，但「定性失准」这一反驳本身不成立。

**（c）gemini4 §15.1 第 1 条行号错。** `isExcludedSession` 实际在 **`collector.ts:289`**（函数体至 `:300` 之后），非其声称的 `collector.ts:304-316`。其**实质结论正确**（见 16.4 第 1 条），仅行号需更正。

### 16.6 本轮新增 Nit

- **`R16-N1`**：`R14-M4` 的修法无测试钉住（变异 D 全绿）。正确性由构造保证，可接受。
- **`R16-N2`**：重写后的 dispose 用例以 40 ms 等待对 200 ms drain，仅 160 ms 余量；重负载下定时器晚点有假红风险（本仓有负载致 flake 前科，见 `tech-debt.md` 的 `readPortFile` 与 collector 并行 flake 两行）。本轮全量与定向均绿。
- **gemini4 新报 Nit 属实**：`App.tsx:2581` 的 `sidecar/status` ready 重连路径只 `void refreshSkillSuggestions()`，**不递增 `skillDiscoverySignal`**，故断连期间漏掉的 OS 状态变化在重连后不会刷新已打开的权限分区。已登记。

`R14-N2`/`N3`/`N4`/`N5` 与 `R14-M5` 本轮**未修**，按 Nit 登记延期，符合其定级。

### 16.7 仍开放（不因本节闭合）

发版门禁（Windows 实机全部项、macOS 签名+公证干净系统 TCC **含 K3-I1 授权后启动**、C.5 真实密码管理器、LGPL 法务书面签字）；Owner 已 won't-do 的 C7-2 / C9；`docs/tech-debt.md:45-63` 的既有延期项；UNIT-ONLY 两项。慢盘索引残余与持久墓碑按 YAGNI 延期，口径已在 15.5 修正。

### 16.8 本轮判决

**Ready to merge? Yes（代码侧仍达可合并质量基准）—— gemini4 这轮小修全部接受**

**0 Critical / 0 Important / 1 Minor（债务表措辞过窄，已就地修正）/ 2 Nit（`R16-N1`/`R16-N2`）**。四项声称闭合中三项经变异精确打红实证、一项构造正确但无钉住；夹带的并发化经单独审认定安全且非空洞；gemini4 对 §14 的**三处**纠正经控制器自证**成立并采纳**（`R14-M1` 自动化子项撤回、`R14-M5` 降 Nit、`R14-M5` 影响表述由「白烧配额」收窄为「烧步数」）。反向地，gemini4 §15 自身有两处需校准：「预算倒挂定性失准」瞄错了常量（两个不同的 1000 ms，见 16.5b），`isExcludedSession` 行号应为 `:289`（见 16.5c）；其 §15.1 第 3 条的窄窗口口径在评审稿侧仍未同步。根门禁 exit 0（7578 / 0 failed），他方未提交改动逐字节保全。

**编号说明**：gemini4 已先行占用 §15，故本轮复核落为 **§16**，其两项 Nit 相应记为 `R16-N1`/`R16-N2`（债务表同步）。

改动仍**未提交**（6 文件 + 本轮债务表修正，HEAD 仍 `d5c61ac3d8`）。§14.9 的三项 Owner 裁定中，第 2 项（`R14-M1`）已因可达性撤回而消解，第 3 项（两处测试缺口）已由本轮闭合；**剩第 1 项：是否授权提交并进入合并流程**。发版门禁不因本节自动解除。

---

## 十七、PR #53 CI 红的定因、修复与 Linux 复现（2026-12-31，HEAD `e6bfa25db9`）

**背景**：§16 收口后按 owner 裁定推送并建 **PR #53**（run `52939720216`，`headSha dae9e71d53`，与当时门禁 SHA 一致）。CI **红**，逐 job 结论：`changes` success、**`gitleaks` failure**、**`check` failure**、`upstream-command-windows` success、`desktop-windows` success、`desktop-macos` success。产品 job 确实运行，非 docs-only 的 hollow green。

### 17.1 两个失败的性质

- **`gitleaks`：11 处命中，全部是虚构夹具与文档**——`mask-secrets.spec.ts` 9 处、`os-observer.spec.ts:268` 1 处、计划文档 `2026-12-27-auto-skill-discovery-meta-skill.md:107` 1 处。均为分支早先提交带入，非 §16 收口新增。
- **`check`：18 个失败全部集中在 `skill-discovery-runner.spec.ts` 一个文件**（396 passed / 1 failed / 4 skipped），错误一律是 `waitFor timed out`（`:162`）。其余全部 skill-discovery 套件（routes / collector / ui / isolation / store / index / tools）在 CI 上**全绿**。本地 macOS 该文件 59 全绿。

### 17.2 定因过程（逐条排除，含一次自我撤回）

| 假设 | 处置 |
| --- | --- |
| Linux bwrap 遮 `/tmp`（本仓已登记陷阱） | **排除**：runner 与其夹具均不涉及沙箱 |
| run 管线含真实 `setTimeout` 延迟 | **排除**：除 90 s 墙钟兜底外无真实定时延迟；调度器用假时钟 |
| `writeFileAtomic` 的 fsync 在慢盘上超预算 | **提出后证伪并撤回**：上游 `@deepseek-ai/dsh-atomic-write` 明确写「Crash durability (fsync) is out of scope」，无 fsync |
| libuv 线程池饱和 / 跨文件 fs 竞争 | **排除**：本地 `UV_THREADPOOL_SIZE=1` 下单文件与全套件均仍全绿（6831 / 0 failed） |

**决定性实验（Docker Linux 复现，owner 裁定 R3）**：`git archive HEAD` 导出纯净树 + 子模块，`node:22.23.2` / `linux/arm64` 容器内 `yarn install --immutable` + 构建 market/desktop 后跑该文件 → **4 failed / 55 passed**，同为 `:162` 超时（CI 为 18 个，数量随负载浮动）。随后把 `waitFor` 的 `maxTurns` 由 2000 放大到 400000（**仅改导出副本**）→ **59 全过**。

**结论**：那些 run 在 Linux 上**本来就会结算**，不存在产品挂起。真因是 `waitFor` 把「2000 个 `setImmediate` 轮数」当作墙钟代理——同样轮数在 Linux/CI 上覆盖的真实时间远小于 macOS，于是把已会结算的 run 误判为超时。**属测试计时脆弱，修等待不是掩盖缺陷**（放大预算即证「本会结算」，这是先决条件）。

### 17.3 修复与验证

- **`c04ea084f6`**：`waitFor` 改为按**真实截止时间**（`timeoutMs = 5_000`）收敛，仍用 `setImmediate` 让出事件循环以推进真实 fs/libuv 回调。改前核实：无任何用例反向依赖「waitFor 快速失败」（那些 `rejects.toThrow` 是工具断言）、96 处调用无一传第三参、假定时器只 `toFake: ['setTimeout','clearTimeout']` 故 `Date.now()` 仍真实。
- **`e6bfa25db9`**：gitleaks 处置。用**与 CI 同版本 gitleaks 8.30.1**（darwin-arm64，sha256 校验通过）在**无 node_modules 的纯净导出树**上迭代（与 CI 扫描条件一致）：
  - 8 处改**低熵虚构 token**（JWT ×3 含文档、AWS session token ×4、`ghp_` ×1），脱敏断言**未改且仍全绿**（mask-secrets 30 / os-observer 59）。
  - 3 处 PEM **降熵实测无效**——`private-key` 规则结构匹配 `-----BEGIN ... PRIVATE KEY-----` 头，低熵体仍报（已用探针实测）。按 **owner 裁定 R4** 加**单文件 + 单规则** allowlist（`targetRules = ["private-key"]`，仅 `mask-secrets.spec.ts`），沿用 `.gitleaks.toml` 既有 `signing-vectors.json` 先例并附实测理由注释；其他文件的真私钥仍报。
  - **提交态复扫：`no leaks found`，exit 0。**
- **Linux 复验（真实修法，非诊断版）**：非 root（`uid=1000`）容器内跑**整个桌面套件** → **runner.spec ✓ 59、`waitFor timed out` 归零**。

### 17.4 复现环境产物（逐项归因，非产品缺陷）

容器全套件另有失败，已逐项归因，**均非产品缺陷**，且 CI 上对应文件本来就通过：

- **root 绕过权限检查**：默认容器 `uid=0`，实测 `chmod 000` 后仍可读，故 6 个文件里基于 EACCES/EPERM 的负向用例必然失效（失败信息全是「本应被拒绝的操作却成功了」）。改非 root 后这 6 个文件的失败全部消失。
- **`git archive` 导出不含 `.git`**：`routes.spec.ts` 的 `hasGit 识别有效 git 仓库与非 git 目录` 与 `原生 git 路由分发` 2 个用例因此失败。CI 用真实 checkout（`fetch-depth: 0`）故通过。
- 非 root 下最终仅剩上述 2 个 git 导出产物（1 文件 / 2 用例），其余 **395 文件全绿**。

### 17.5 自纠与诚实性

- 曾误认 `mask-secrets.spec.ts:366` 为 `github_pat_` 行并改了它；读 gitleaks `Finding` 原文后发现实为 **`ghp_` 行**，已**回退**那处无关改动，只改真正命中值。
- fsync 假设被上游源码证伪后**即刻撤回**，未降级保留。
- 首次声称「正在盯 CI」时 watcher **实际未运行**（脚本在 master 工作树的 `.qoder/`，feature worktree 无此路径，`WATCHER_EXIT=1`，而后台通知的 exit 0 来自复合命令末命令 `echo`）。已明说纠正并用绝对路径重启真正 watcher。

### 17.6 Owner 裁定（本轮新增）

- **R3（2026-12-31）**：`check` 失败机制未定因时，**先用 Docker Linux 复现定因**，不盲目加大等待预算（避免掩盖真实挂起）。已执行并得出结论。
- **R4（2026-12-31）**：gitleaks 命中**改低熵虚构 token、不放宽规则**；对降熵实测无效的 3 处 PEM，采用**单文件 + 单规则 allowlist**（沿用 signing-vectors 先例）。已执行。
- **R5（2026-12-31）**：门禁绿即推送，**盯 CI 到全绿再报，不合并**。合并仍需另行授权。

### 17.7 门禁回执（锚定 `e6bfa25db9`）

`env -u ELECTRON_RUN_AS_NODE NO_COLOR=1 corepack yarn check` → **GATE_EXIT=0**（取真实 `$?`）。桌面 **6831 passed / 14 skipped / 0 failed**（397 passed、4 skipped，共 401 文件）；5 个 vitest 套件合计 **7578 passed / 0 failed**；`verify-licenses` **707 包**（10 bundled、3 LGPL）notices 已验；13 腿 `&&` 链含 `verify:aa`（CI 剥掉该腿）。`git diff --check 0ba062054c..HEAD` exit 0；提交态 gitleaks exit 0。

**仍开放**：发版门禁（Windows 实机、macOS 签名+公证干净系统 TCC 含授权后启动、C.5、LGPL 法务签字）；`market:check` / `aa:check` 因上游漂移失败（dshmarket **1.89.3**、AA main **75808ff55d**），两者不在根 `check` 链内、属发版时强制项，未擅自刷新依赖。
