# 自动技能发现（Auto Skill Discovery）— Task 13 真机走查验收与证据留存

> 本文是 Task 13 的真机验收证据报告。所有 PASS 结论均来自本机真实 Electron 窗口、真实 Host 进程、真实磁盘文件核对与真实公网模型端点调用；凡未执行、受环境限制或被真实产品缺陷阻断的子项，均显式标注为 `PARTIAL` / 子项 `FAIL`（未通过）/ `BLOCKED`，绝不把桩模型、单测或预置暂存夹具写成模型归纳 PASS，也绝不把跨平台、签名公证门禁写成已通过。
>
> **最新修复波入口（2026-12-29 最终评审修复波，全修）**：修复提交 `39b7cfa02f` + `709dea629f`（产品/测试代码 HEAD `709dea629f1474bce36bcaeda37cbb3dfa067dee`；其后仅 docs 提交）完成 final whole-branch review Important #1–#4 与 5 个捆绑低风险 minor，见本文 §16 与 §16.1 总览表。摘要：全量无头门禁 `PASS`；隔离真实产品复验 `PASS`（默认 Chromium/Chrome for Testing 不加 `--force-renderer-accessibility` 经真实 worker → sanitizer → Host collector 写入 `observations.json`；无痕负对照 0 单元；本地化「文本编辑」得到稳定 `app-65d1c37c27e5`；状态诚实 `active`）；Windows 实机、macOS 签名+公证干净系统 TCC（含 `NSInputMonitoringUsageDescription` 裁决）、真实密码管理器 C.5 保持 `BLOCKED`，LGPL 合规保持 `OPEN`，C.3 保持 `PARTIAL`；§§0–15 历史逐字保留。
>
> **前一阶段复验入口（2026-12-29 Task 13C；其默认 Chromium 探针 BLOCKED 结论已由 §16 修复）**：Task 13A/13B 修复（`4017039922`、`0984f3c596`、`e534247000`；当前 HEAD `f9098aebcc16fc13d66c2391f4018593707ec226`，其上仅一个 docs-only commit）之后的全量无头回归、正式打包物理核对、真实产品 OS 正向/无痕负对照/停机退出、真实 `@agent` 根回合上卷复验，见本文 [§15](#15-2026-12-29-修复后定向真机复验task-13c) 与 §15.1 总览表。**§§0–14 原 Task 13 历史记录逐字保留（含原 `FAIL`/`PARTIAL`/`BLOCKED` 结论），不被本节覆盖**；各历史项的复验映射见 §15.1。**本轮另新发现一项产品覆盖缺陷并判 `BLOCKED`**：默认（未强制 renderer accessibility）Chromium/Electron 前景窗在 macOS 生产 `foreground-window` 探针下返回 `unavailable`，其事件被 OS worker 静默丢弃；C.4 无痕负对照的 `PASS` 仅在同加 `--force-renderer-accessibility` 的对称条件下成立（见 §15.1、§15.7）。

## 0. 基线、环境、隔离边界与启动方式

| 项目 | 实测值 |
| --- | --- |
| Task 13 BASE SHA | `b2cf5bb71ceaebf6e48748d6916be60f6440c496`（`test(skill-discovery): reconcile OS observer boundary pin and port-mapping line ref`） |
| 验收期间 HEAD | 全程保持 BASE SHA `b2cf5bb71ceaebf6e48748d6916be60f6440c496`（Task 13 未修改任何产品源码或测试源码，唯一提交为本文件） |
| 分支与工作区 | `feat/auto-skill-discovery`，git worktree `/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop/.claude/worktrees/feat+auto-skill-discovery` |
| 机器与系统 | Apple Silicon MacBook Pro 14（`arm64`），macOS `27.0.1`（Build `26A434`，Darwin `27.0.0`） |
| 工具链与原生依赖 | Node `v22.23.2`、Corepack Yarn `4.18.0`、Electron `44.0.0`（ABI `149`）、`uiohook-napi@1.5.5`（内嵌静态 `libuiohook`）、`fs-ext@2.1.1` |
| 验收时段 | UTC 2026-12-28T20:10Z 至约 2026-12-29T05:10Z（本机时间 2026-12-29 04:10–05:10，UTC+8） |
| 根脚本纪律 | 全程未运行根 `build` / `dev` / `start` / `market:prepare` / `market:refresh`。只运行 `dsh-plugin-huaanwork` workspace 本地脚本（`package:dir`、`dist:mac-smoke`、`verify:closure`、`verify:licenses`）与直接调用 workspace 已构建产物启动 Electron |
| 日常 profile 保护 | 日常 `~/.huaanwork`、`~/.dsh`、`~/Library/Application Support/HuaAnWork`、`/Applications/HuaAnWork.app` 全程未写入、日常 App 未启动（mtime 铁证见 §7） |

### 0.1 隔离 `DSH_HOME` 启动命令（brief 允许的最接近等价已构建运行时路径）

brief 给出的参考命令是：

```bash
DSH_HOME=$(mktemp -d /tmp/huaanwork-skill-discovery-accept.XXXXXX) corepack yarn workspace dsh-plugin-huaanwork dev
```

核实源码后，该命令无法携带 CDP 参数：workspace `dev` = `yarn run build && yarn run prepare:electron-native && node lib/bin.js`（`dsh-plugin-huaanwork/package.json`），而 `src/bin.ts:46-58` 拒绝除 `--export-diagnostics` / `-h` / `--help` / `-V` / `--version` 以外的一切 `-…` 参数（报 `unknown arguments: --remote-debugging-port=…` 退出 1），且 `bin.ts` 不提供额外 Chromium 参数的环境变量透传。没有 CDP 就无法在不触碰全局输入的前提下做可核对的真机 UI 走查与计时。因此按任务说明选用其**最接近等价已构建运行时路径**（也是仓库既有验收脚本 `scripts/huaanwork-accept-progress-sidebar.mjs:1125-1159` 的同一启动方式）：先完成 workspace 构建（由 `package:dir` 的 `yarn run build` 在同源码 HEAD 上完成），随后直接启动 Electron 加载 `lib/main.js`：

```text
<worktree>/dsh-plugin-huaanwork/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron \
  <worktree>/dsh-plugin-huaanwork/lib/main.js \
  --remote-debugging-port=<空闲回环端口> \
  --user-data-dir=<隔离 userData 目录> \
  --disable-gpu --no-first-run --disable-background-timer-throttling --disable-renderer-backgrounding

env（增量/清理）：
  DSH_HOME=<mktemp 隔离目录>            # 精确使用 /tmp/huaanwork-skill-discovery-accept. 前缀（Node fs.mkdtempSync，等价 mktemp -d …XXXXXX）
  DSH_TELEMETRY_DISABLED=1
  ELECTRON_ENABLE_LOGGING=1
  ELECTRON_RUN_AS_NODE=<unset>
  NODE_OPTIONS=<unset>
  # 未设置 HUAANWORK_ACCEPTANCE_HOOKS（不启用任何验收专用故障注入/钩子开关）
  cwd = <worktree>/dsh-plugin-huaanwork
```

实际使用的两套隔离根（均为新建空目录，绝不复用日常 `DSH_HOME` 或默认 `userData`，避免单实例锁互撞或覆盖日常 `~/Library/Application Support/HuaAnWork`）：

1. **Dev 构建运行时实例**：`DSH_HOME=/tmp/huaanwork-skill-discovery-accept.49646N`，`profileDir=<DSH_HOME>/profiles/desktop`，`--user-data-dir=/tmp/huaanwork-skill-discovery-extra.YtGtrY/user-data`，合成工作区 `/tmp/huaanwork-skill-discovery-extra.YtGtrY/workspace`。因每次启动均指定全新 `--user-data-dir`，`<userData>/data-directory/state.json` 不存在，Electron Main（`src/main.ts:811-827`）确定采用显式 `DSH_HOME`。
2. **无签名打包 `.app` 运行时实例（LaunchServices 独立 TCC 身份）**：对 `package:dir` 产出的 `dsh-plugin-huaanwork/dist/mac-arm64/HuaAnWork.app` 用 `open -n "<该 .app 绝对路径>" --args --user-data-dir=<隔离 userData> --remote-debugging-port=<端口> --no-first-run --disable-gpu` 启动（用完整 `.app` 路径而非应用名，避免误命中 `/Applications/HuaAnWork.app`；`pgrep` 全程核实 `/Applications/HuaAnWork.app` 进程数恒为 0）。`open` 不继承 shell 环境变量，因此在隔离 `<userData>/data-directory/state.json` 预写 v1 locator（精确 5 键 `version:1, activeHome:<隔离 DSH_HOME>, previousHome:null, generation:1, updatedAt:<ISO>`，目录 `0o700`、文件 `0o600`），由 `src/desktop-data-directory.ts:195-205` 的受支持入口将 `activeHome` 指向第二个隔离 `DSH_HOME=/tmp/huaanwork-skill-discovery-accept.HrPP4T`。LaunchServices 启动使 `.app` 以自身（而非父终端）作为 TCC 责任进程，从而在本机真实测到未授权 `permission-required`（见 §3.1）。

隔离 profile 预置原则：

- 仅把模型连接字段（`base_url`、`model`、`api_key`、`models`、`active_model_id`）从日常 `~/.huaanwork/profiles/desktop/huaanwork-settings.json` **只读复制**进隔离 `huaanwork-settings.json`（密钥只在内存中传递，日志/facts/截图全链路经正则与密钥注册表脱敏）。**故意不写入 `skill_discovery_enabled` 键**（已用磁盘 JSON 校验 `hasOwnProperty === false`），以检验真实出厂默认值。
- Dev 隔离 profile 设 `allow_network: true`（后台归纳门控对公网模型要求 `allow_network` 开启；UI 常驻说明也明确提示该情形），`guard_mode: "smart"`；`@deepseek-ai/dsh-app-boot` `initProfile` 初始化 `['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']`；本地 scrypt 账户（`account.json` + `auth-session.json`，`0o600`）与 v2 setup-wizard `outcome:"skipped"` marker（`0o700`/`0o600`）沿用仓库验收脚本同款预置。若出现登录门禁，自动回退在 `.auth-card` UI 填表登录。
- 子代理协作实验用本地回环目录服务（`127.0.0.1:54937`，临时 HTTP server，仅本机回环）提供 1 个合成只读目录代理 `legacy-reviewer`（权限 `read`/`glob`/`grep`，persona 要求先 `glob samples/*.md` 再 `read README.md` 与各样本文件，不写任何文件），在隔离 profile 中设 `agents_host`/`agents_port` 与 `agents-enabled.json: {"catalog:legacy-reviewer": true}`。无任何外部敏感数据。
- 真实模型端点核验（不含密钥值）：
  - **实际使用**：OpenAI 兼容公网 HTTPS Chat Completions 端点 `https://api.deepseek.com`（`/chat/completions`），请求模型 `deepseek-flash`（provider 名 `deepseek`）。验收前最小探针（`Reply with exactly: OK`，`max_tokens: 8`）实测 **HTTP 200，483 ms**，响应 `model="deepseek-flash"`、`content="OK"`。验收期间后台槽真实调用该端点归纳，真实用户回合真实执行了 `write`/`edit`/`read`/`glob` 工具。
  - **存在但不可用（未使用）**：同一配置文件中的 `kimi` 条目（`https://api.kimi.ai/coding/v1`，模型 `k3.1-pro`）最小探针返回 **HTTP 401**（`invalid_authentication_error`，错误信息表明凭据对应账户不存在或已失效）。shell 环境中的 `ANTHROPIC_BASE_URL`（host `api.kimi.com`）属于宿主 CLI 环境，不用于本产品验收。
  - **零桩模型**：从未把 `huaanwork-stub-llm.mjs` 或任何脚本模型接入本轮验收配置；文中凡非真实模型产物一律显式标注为「预置暂存夹具（直接写入 `skill-suggestions/items/` 的合法暂存 JSON）」，绝不声称来自模型归纳。

### 0.2 OS 钩子与隐私安全执行边界

- 默认开启的 dev 实例首次启动即检查其实际 OS 观察状态（`GET /huaanwork/skill-suggestion/list` 的 `osObserverStatus`）与前台窗口（`CGWindowList` 被动读取）：当时前台只有我们的 `Electron` 窗口与 `终端`，**无任何密码管理器/浏览器/支付类窗口在屏**。随后 `lsof` 核实 OS worker（`utilityProcess`）加载了 `uiohook-napi.node`。
- 为避免「正对照为 0、负对照恒为 0」的空洞 PASS，跨应用 OS 测试先在 `文本编辑`（TextEdit）打开自建纯合成文件 `alpha-notes.txt`（无既有用户文档），并用前台 AX `AXValue` 反查确认合成输入确实写入该文本框。发现产品层零 OS 轨迹后，未开启任何新 TCC 授权，而是用独立临时 `userData` 的隔离诊断 Electron harness 复现定位（详见 §3.2–§3.4）。
- 全程**未开启/修改**任何新的全局 Accessibility 或 Input Monitoring 授权，未触碰 TCC 数据库，未点击任何 OS 权限弹窗，未打开 System Settings 权限页（`前往系统设置授权` 按钮仅核验存在与文案，未点击）。
- 机器上装有 `1Password 7.app`，但**从未启动或触碰任何密码管理器**；浏览器无痕窗与密码管理器实测负对照在正对照失败后主动不执行（执行也只会得到无意义的恒真 0）。密钥脱盲与黑名单的原生钩子侧/Host 侧代码位置如实引用，但不冒称真机已验证（详见 §3.5）。

## 1. 规格 §11.2 六项结果总览

| §11.2 项 | 总体判定 | 子项拆分判定 | 核心证据索引 |
| --- | --- | --- | --- |
| 1. 默认开启与常驻告知 | **PASS** | 默认开启 PASS；「设置 → 权限」常驻说明 PASS；「我的技能」空队列常驻状态条与隐私文案 PASS（dev 与无签名 packaged 均复测一致） | §2；截图 01、02、03 |
| 2. macOS OS 权限优雅降级与授权生效 | **PARTIAL** | `permission-required` 静默降级与零弹窗、应用内监测正常：**PASS**；授权下 worker 启动与热重启 fork：**PASS**；授权跨应用轨迹/`os-activity` 候选产出：**BLOCKED**（被两个真实产品原生缺陷阻断，非缺权限）；密码管理器/无痕窗真机零轨迹：**BLOCKED**（正对照为 0，执行负对照必为空洞，且按安全边界不触碰真实密码管理器） | §3；截图 03、03b、03c、OS 诊断 JSONL |
| 3. 子会话上卷与双入口确认 | **PARTIAL** | 子会话根归因方向（子 `sessionId` 不作根单位）：PASS；**单次子代理协作按根回合合并计数：FAIL（未通过，真实缺陷）**（1 次根协作拆成 2 条单位，3 次根协作记 6 条单位，意图被撕碎）；真实模型归纳候选：PASS；空闲 composer 上方中性停靠卡：PASS；侧边栏角标直达「我的技能」：PASS；诚实隐私文案与 `>12` 行禁点→展开解锁：PASS | §4；截图 04a–04d、04d2 |
| 4. 未确认零正式写盘与冷却/抑制 | **PASS** | 重启、暂不保存、一键清空全程正式三件套（`skills/`、`user-skill-toggles.json`、`skill-local-state.json`）字节/sha256/mtime 零变化：PASS；不写冷却二次确认文案逐字核对：PASS；14 天 dismiss 冷却跨重启抑制再触发（`dailyRunsUsed` 零增长）：PASS；模型 `skip` 7 天冷却：PASS；已忽略计数显示与重置（含口径说明）：PASS | §5；截图 05、05b、05c、04d2 |
| 5. 直接保存、重名改名、编辑保存与默认未启用 | **PASS** | 直接保存（真实模型候选 C2）：PASS；重名冲突→「改名后保存」（标注预置夹具）：PASS；编辑后保存与取消零写入（标注预置夹具）：PASS；三条路径产物均仅单个 `SKILL.md` 且默认未启用：PASS；手动启用后 `/` 可调用（含未启用负对照）：PASS；三处「我的技能」内保存均高亮新行与「启用」按钮：PASS | §6；截图 06a–06f、06b |
| 6. 关闭开关、打包与退出预算 | **PARTIAL** | 热关闭取消在途归纳（`skill-discovery-disabled` 中止，58 ms 槽目录清理 vs 90 s 上限）：PASS；OS 观察进程停机 ≤150 ms（未卡死 worker 实测 6.12 ms / 28 ms）：PASS；关闭后不再产生新候选：PASS；已有正式技能正常可用：PASS；真实 `Cmd+Q` ≤1 s（dev 159.95 ms / 全进程清零 190.32 ms；packaged 134.82–185.14 ms）：PASS；无签名 `package:dir`、Universal `dist:mac-smoke`、`x64ArchFiles`、closure、licenses、plist usage 文案键与 entitlements 配置核验：PASS；**签名后 entitlements 实际嵌入二进制核验：BLOCKED**（无签名构建未嵌入 entitlements） | §8；截图 07、07b；打包与磁盘核对输出 |

**跨平台与签名发布硬门禁（不可省略、不可伪称已过）**：

- **Windows 实机门禁：BLOCKED**（本机为 macOS，无 Windows 机器；Windows 首次披露卡确认前零全局钩子、确认后钩子运行、UIPI 管理员提权窗口静默跳过、Windows 安装包验证均未在 Windows 实机验证）。
- **macOS 签名与公证干净系统 TCC 门禁：BLOCKED**（本轮产物明确未签名 Developer ID、未公证；干净系统上 `NSAccessibilityUsageDescription` / Input Monitoring（`ListenEvent`）授权列表呈现与实机授权体验、以及是否保留 `NSInputMonitoringUsageDescription` 的最终裁决均未验证）。详见 §9。

> **2026-12-29 修复后复验对照（Task 13C，详见 §15）**：上表 §11.2 第 2/3/6 项的历史 `PARTIAL`/子项 `FAIL`/`BLOCKED` 由 §15.4 的修复后真机复验逐项对照（§15.1 表给出每项「判定 | 复验对应历史项」）；Windows 实机、macOS 签名+公证干净系统 TCC、LGPL 合规三项硬门禁在 §15 中仍保持 `BLOCKED` / `OPEN`，未因本机复验 PASS 而解除；另新增一项 `BLOCKED` 产品覆盖缺陷（默认 Chromium/Electron 前景窗观察，见 §15.1、§15.7），C.4 的 `PASS` 仅成立于 `--force-renderer-accessibility` 对称条件。原 §§2–14 的历史事实全部保留。

---

## 2. §11.2 第 1 项 — 默认开启与常驻告知（`PASS`）

### 2.1 出厂默认开启（磁盘与 API 双重核对）

Dev 隔离 `profileDir` 启动前在 `huaanwork-settings.json` 中**不含** `skill_discovery_enabled`；启动后实测：

- 磁盘 `<profileDir>/huaanwork-settings.json`：`hasOwnProperty('skill_discovery_enabled') === false`（默认开启非预置写入）。
- `GET /huaanwork/settings`：HTTP 200，`skill_discovery_enabled === true`，`os_observer_disclosure_acked === false`，`allow_network === true`。
- `GET /huaanwork/skill-suggestion/list`：HTTP 200，`enabled === true`，`items: []`（空队列），`suppressedCount: 0`，`activeDraftSessionIds: []`。
- 无签名 `package:dir` `.app` 的全新隔离 `DSH_HOME`（`allow_network: false`）复核：磁盘同样无 `skill_discovery_enabled` 键，`settings.skill_discovery_enabled === true`，`list.enabled === true`，`list.items` 长度 `0`（即使 OS 状态为 `permission-required` 仍默认开启应用内发现）。

### 2.2 「设置 → 权限」实测（真实 UI 点击导航）

导航方式：点击侧栏底部 `.side-footer > button.user-row` → 点击菜单项「设置」→ 点击导航按钮「权限」（关闭用 Escape / 关闭按钮，均已验证可关）。

面板 `.perm-pane.skill-discovery-settings` 实测 DOM（全部可见，`getBoundingClientRect().height > 0`）：

- 标题 `<h3>`：`自动技能发现`。
- 开关 `input[type="checkbox"][aria-label="自动发现可复用技能"]`：`checked === true`（DOM 实时属性）。
- 同行描述原文开头：`默认开启：监测应用内主会话与子会话中的高频重复操作，整理为待确认技能建议；关闭后立即停止新采集并取消在途归纳，已保存技能与已有候选不受影响。`
- 计数与重置：`重置已忽略模式（当前已忽略 0 项）`、`待确认候选 0 项`。
- 常驻说明原文：`常驻说明：轨迹与候选仅存本机，确认前不写入技能库；应用内本地/局域网模型会话绝不外发公网；系统操作模式已字符脱盲并脱敏，在无可用局域网模型且公网开启时可能经当前允许的公网模型端点归纳。`
- 敏感应用硬黑名单常驻原文存在：`敏感应用硬黑名单（不可关闭）：自动跳过密码管理器（1Password、Bitwarden、KeePass 等）、系统锁屏/登录/UAC 认证窗口、浏览器无痕/隐私窗口以及 HuaAnWork 自身窗口；绝不记录明文击键或剪贴板正文。`
- 截图：`01-settings-permissions-default-on.png`（358,443 B，SHA-256 `14a5bba269f2ce995cfb2ee7e1b91bc14a91c66da8589f8eab73356c29666a22`），已逐图目视核对：勾选框、`默认开启` 描述、常驻说明与黑名单说明均清晰可读。（注：当 `osObserverStatus` 尚未刷新进 Settings 局部状态时，OS 框短暂显示 `data-os-observer-state="unknown"`/`状态暂不可用`；后续实例稳定后正确显示实际状态，见 03/05b 截图。）

### 2.3 「我的技能」空队列常驻告知实测（真实 UI 点击）

导航方式：点击侧栏 `button[aria-label="技能中心"]`，此时 `pendingCount === 0` 落在「技能中心」tab，再点击 `我的技能` tab（`button.filter-tab` 文本 `我的技能`）。

实测 `section.skill-discovery-persistent-bar`（`aria-label="自动技能发现状态"`）：

- `h1` = `我的技能`；`pendingCount === 0` 空队列下状态条仍常驻可见（`barVisible: true`），队列容器 `section.skill-suggestion-queue` 不存在（空队列不渲染空壳卡片），侧栏角标不存在。
- 粗体状态文本：`自动技能发现已开启`；开关 checkbox `checked === true`。
- `.skill-discovery-privacy-note` 原文：`轨迹与候选仅存本机，确认前不写入技能库；后台归纳使用当前允许的模型端点（应用内本地模型会话绝不外发公网；系统操作模式已脱盲并脱敏，公网开启且无局域网模型时可能经公网端点归纳）`（明确含「系统操作模式在公网开启且无局域网模型时可能经公网端点归纳」的诚实披露）。
- 右侧文本含 `已忽略 0 项`、`打开权限设置`、`一键清空`。
- 截图：`02-skills-mine-empty-default-on.png`（223,371 B，SHA-256 `63b4890207c829f9a1ac6fc56f17010ab5f67b3440c1a61037452ff4cecd3c39`），已目视核对。

---

## 3. §11.2 第 2 项 — macOS OS 权限优雅降级与授权生效（`PARTIAL`）

| 子项 | 判定 | 实测要点 |
| --- | --- | --- |
| 2a. 未授 TCC 时静默保持 `permission-required`、不循环弹窗、不启动全局钩子、应用内监测正常 | **PASS** | 无签名 packaged `.app` 经 LaunchServices 以独立 TCC 身份启动 3 次（PID 38230 / 38601 / 38873）：全程 `permission-required`，0 个 OS worker 进程，0 个权限弹窗；跨 App 重启稳定；真实 `deepseek-flash` 回合在 `permission-required` 下产出 `observations.json` 正式观察单位 |
| 2b. TCC 已具备时授权 worker 启动与热开关重启 | **PASS**（仅限进程启动与 `active` 状态，不代表轨迹捕获成功） | Dev 实例（继承宿主终端 TCC）`state: active`，worker utilityProcess PID `36527` 经 `lsof` 确认映射 `uiohook-napi.node`（84,320 B）；热关→热开 fork 出新 worker PID `38053` |
| 2c. 跨应用重复操作产出 `os-activity` 观察与候选（含禁 GUI 脚本校验） | **BLOCKED**（真实产品缺陷，非环境权限） | 活体实例在 TextEdit 真实跨应用 HID 输入正对照后，33 s 空闲 + 15 s 轮询后 `observations.json` 仍未生成、0 条 `os-activity` 单位，而状态持续谎报 `active`；独立 Electron `utilityProcess` 诊断定位出两个互相独立的真实原生/FFI 缺陷（见 §3.3–§3.4） |
| 2d. 密码管理器 / 浏览器无痕窗真机零轨迹记录 | **BLOCKED**（不伪称 PASS） | 正对照本身产出 0 条轨迹，此时跑负对照必得空洞的「0 条」（无效测试），故不执行并如实标 BLOCKED；同时按安全边界绝不启动本机 `1Password 7.app` 等真实密码管理器。代码级双层黑名单位置记录于 §3.5，单测覆盖仅作旁注 |

### 3.1 `permission-required` 静默优雅降级 PASS 证据（无签名 packaged `.app` 独立 TCC 身份）

启动方式：LaunchServices `open -n` 启动 `dist/mac-arm64/HuaAnWork.app`（`CFBundleIdentifier=app.huaanwork.desktop`，无 Developer ID 签名；其 TCC 责任主体为自身而非父终端；与 `/Applications/HuaAnWork.app` 不同路径、不同二进制）。

| 观测维度 | 第 1 次启动（PID `38230`） | 第 2 次启动（PID `38601`，重启持久性） | 第 3 次启动（PID `38873`，`permission-required` 下跑真实回合） |
| --- | --- | --- | --- |
| `skill_discovery_enabled`（API 与磁盘键） | `true` / 磁盘无该键 | `true` | 默认开启，`PUT /settings` 仅补模型字段后仍 `true` |
| `osObserverStatus.state` | `permission-required` | `permission-required` | 回合前 `permission-required`、回合后仍 `permission-required` |
| `osObserverStatus.detail` | `需要授予“辅助功能”与“输入监控”权限以启用系统级操作模式监测。` | 同上 | 同上 |
| OS worker 进程（对所有直接子进程跑 `lsof -p <pid>` 查 `uiohook-napi.node` 映射） | `[]`（4 个子进程 PID 38274/38275/38334/38354 均 0 匹配） | `[]`（4 个子进程 PID 38617/38618/38675/38691 均 0 匹配） | 回合前 `[]`、回合后 `[]` —— **全局钩子从未启动** |
| 屏幕权限弹窗（`SecurityAgent` / `System Settings` / `系统设置` / `universalAccessAuthWarn` 窗口扫描） | `[]`（0 个） | `[]`（0 个） | `[]`（0 个）—— **零 TCC 弹窗、不循环弹窗** |
| 应用内主会话监测（磁盘 `observations.json`） | 空队列、0 条 | 空队列、0 条 | **生成 1 条 `main-session` 单位**：`sessionId=huaanwork-855a09babf3e1e6e`，`sourceKind="main-session"`，`toolBackbone=["edit:.md","read:.md","edit:.md"]`（采集器仅对 `turn/end` `reason.kind==="completed"` 且无错误/草稿的回合提交单位） |

第 3 次真实模型回合细节：经真实 UI `.composer textarea` 输入合成提示 `T13-PKG-INAPP …`（要求依次对合成 `.md` 文件执行三次写入/读取类工具操作并按固定两行格式输出）并点击 `发送` 按钮；提示不含真实个人或生产数据。回合真实调用公网 `deepseek-flash` 完成并把观察单位异步刷入 `<profileDir>/skill-discovery/observations.json`（2 s 防抖落盘；本文记录时 `observations.json` 已存在且含上述 1 条单位）。这从非空磁盘事实直接证明：**未授 OS 权限时 `permission-required` 下应用内监测照常工作**。

`permission-required` 下 UI 实测文案（两张截图均已逐图目视核对）：

- **设置 → 权限**（`.skill-discovery-os-box` `data-os-observer-state="permission-required"`，勾选框仍勾选 `true`）：
  - 状态文本：`OS 采集状态：系统级操作监测：待系统授权（当前仅运行应用内主会话与子会话监测）（需要授予“辅助功能”与“输入监控”权限以启用系统级操作模式监测。）`
  - 按钮：`前往系统设置授权`（存在，未点击；代码 `src/os-observer/permissions.ts:67-82` 仅 `shell.openExternal` 打开设置 URL，被动探测使用 `isTrustedAccessibilityClient(false)` 与 `CGPreflightListenEventAccess()`，绝不调用 `CGRequestListenEventAccess` 触发弹窗）。
  - 提示：`macOS 需开启“输入监控”与“辅助功能”；未授权不影响应用内监测。`
  - 截图：`03-packaged-permission-required-settings.png`（376,056 B，SHA-256 `e3dbb8366381b45baa0d6d825dc7b3952ff06b6926bed21d4cb90bca2905d5a6`）。
- **我的技能常驻条**（`data-os-state="permission-required"`，strong 仍 `自动技能发现已开启`）：
  - OS 文本：`系统级操作监测待授权：当前仅运行应用内监测，授权后自动开启`；含 `前往系统设置授权` 按钮与 `macOS 需授予“输入监控”与“辅助功能”权限；未授权期间应用内主会话与子会话默认监测照常进行。`
  - 截图：`03b-packaged-mine-permission-required.png`（239,621 B，SHA-256 `2e0f1a6e3fed38331ddae71abeec0bb17e929e4e74c23c6e5582bcf73e1a7aaf`）。

### 3.2 已授权时 worker 启动与进程识别说明（`active`）

Dev Electron（直接从本任务终端进程 spawn）的 `probeOsPermissions` 返回 `supported: true, tccGranted: true`（koffi 实测 `AXIsProcessTrusted()` 与 `CGPreflightListenEventAccess()` 均为 `true`，因 TCC 责任进程归属宿主 `终端`）。supervisor `startWorker` fork 后立即置 `state: 'active'`（`src/os-observer/supervisor.ts:131`，注意此处**不等** worker `ready` 消息）并 `postMessage({type:'start', selfPid})`。

进程识别实测要点：Electron 44 `utilityProcess.fork` 的子进程 `ps` argv 均为 `Electron Helper --type=utility --utility-sub-type=node.mojom.NodeService ...`（脚本路径和 `serviceName` 都不在 argv 里，Host 也是 `node.mojom.NodeService`），因此不能用 `ps` 参数里的 `os-observer-worker.js` 字符串判活（会误判 0）。本验收统一用两条独立事实交叉确认：

- OS worker：在 main PID 的子进程中逐个 `lsof -p <pid>`，唯一映射了 `uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node`（`txt REG … 84320 …`）的进程即 OS worker（实测初始 PID `36527`）。
- Host 进程：另一个 `node.mojom.NodeService` 子进程（PID `36508`），交叉确认其持有 Web 服务监听套接字 `localhost:43120`（`lsof -a -iTCP -sTCP:LISTEN`）。
- 热开关 OFF→ON：UI 勾选关闭后 worker 进程退出；UI 重新开启后 fork 出**新 PID `38053`**（不同于旧 PID `36527`），`osObserverStatus.state` 回到 `active`（`hotReenable.workerPidChanged: true`）。

### 3.3 跨应用轨迹正对照失败（活体实例，非空洞负测）

> **2026-12-29 复验入口（Task 13C）**：本节为 Task 13 历史失败记录；修复后的真实产品 OS 轨迹/无痕负对照/停机退回复验见 **§15.4.1**（C.1–C.6）。

在 TextEdit 打开纯合成文件 `/tmp/skill-discovery-t13-driver/os-fixtures/alpha-notes.txt`（内容全为虚构说明文字），确认前台为 TextEdit（PID `37063`，窗口 AXTitle `alpha-notes.txt`，bounds `{x:152, y:73, w:656, h:422}`）后，通过 macOS HID 事件层（`CGEventPost(kCGHIDEventTap)`）投递合成语义动作序列：文档区点击 1 次（`os:click`）→ 键入合成字母串 `synthetic`（9 键，触发 `os:typing-burst`）→ `Cmd+C`（`os:copy`）→ `Cmd+F`（`os:find`）→ 再点击 1 次（`os:click`）。

非空洞前置证据（证明输入真实发出并送达目标应用）：

- 投递后反查前台应用：`pid` 仍为 `37063`（`文本编辑`），窗口 AXTitle 仍为 `alpha-notes.txt`（未发生焦点漂移或切到其它敏感窗口）。
- 投递后用 koffi 读取前台文本框的 AX `AXValue`：值长度增长到 137 字符，且**确实包含我们刚投递的合成子串 `synthetic`**（`focused AXValue contains "synthetic"? true`）——证明 HID 事件确实穿过 OS 到达 TextEdit，不是「测试根本没发出事件」。
- 该组动作包含 ≥2 种 `os:` 语义族（`os:click`/`os:typing-burst`/`os:copy`/`os:find`）且折叠步数 ≥2；即便剔除了非 ASCII 的 `appId`（中文应用名 `文本编辑` 经 sanitizer 归一成 `app`），按 `collector.ts:115-129` 的 retain 规则（≥2 folded steps 且 ≥2 `os:` 语义族）也应形成可留存 episode。

结果（活体主 PID `36501`）：投递前后 `GET /skill-suggestion/list` 的 `osObserverStatus` 均为 `{platform:'darwin', state:'active'}`（UI 我的技能常驻条同时显示 `系统级操作监测运行中（字符脱盲，轨迹仅存本机）`，见截图 02 后续与 05b），但等待 **33 s 真实空闲**（足够触发 30 s `OS_IDLE_GAP_MS` 结算）再轮询 **15 s** 等待 2 s index 防抖落盘后：

- `<profileDir>/skill-discovery/observations.json` **仍不存在**（`observations.json exists? False`，`skill-discovery` 目录都未创建），`sourceKind === 'os-activity'` 单位数恒为 **0**。

### 3.4 真实根因定位（两个相互独立的产品原生缺陷，均在隔离 harness 与源码层复核）

为定位 §3.3 的正对照零产出，在未改任何产品文件的前提下，另起独立临时 `userData` 的 Electron `utilityProcess` 诊断 harness（worker 内完整复刻 `foreground-window.ts` 的 koffi 调用序列与产品加载 `uiohook-napi` 的顺序；诊断结束后 harness 已退出并清理临时目录）。

#### 缺陷 OS-A：macOS 前台窗口探针 `systemWide AXFocusedApplication` 在 worker 进程内 100% 失败（`-25204`）

- 代码位置：`src/os-observer/foreground-window.ts:119` 创建 `AXFocusedApplication` 字符串常量，`:144` 执行 `axCopyAttributeValue(systemWide, attrFocusedApp, appOut)`，非 0 即返回 `{ kind: 'unavailable' }`；`os-observer-worker.ts` 的 `emitAction` 首行即 `if (win.kind !== 'ok' || win.pid === selfPid) return`——因此只要 `query()` 返回 `unavailable`，**所有事件在脱敏器之前就被全部丢弃**，不会发送任何 batch。
- 在 Electron `utilityProcess` 中的实测：
  - 未做任何预热时：worker 启动即查 `initialQuery = {"kind":"unavailable","stage":"focused-app","err":-25204}`；收到 `click` 和 `keydown` 事件时的每次 `probe.query()` 也都返回 `unavailable`（`queryStats: {"unavailable:focused-app:-25204": N}`，100% 为 `-25204`）。查阅 SDK `/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk/.../AXError.h`：`-25204` = **`kAXErrorCannotComplete`**（另一次在 Electron 自身窗口前台时返回 `-25212` = `kAXErrorNoValue`，同样非 0）。
  - 而同一 `AXIsProcessTrusted() === true`、`CGPreflightListenEventAccess() === true`（权限完全具备）。
- 在纯 Node 新进程里做的 A/B/C/D/E 控制矩阵（每个模式独立新进程，`ax-warm-matrix.txt` 原文留存）证明触发条件与 WindowServer/CGS 连接初始化顺序有关：
  - `A`（最先调用 `systemWide AXFocusedApplication`）：`raw1 err=-25204`，随后同 handle `probe1 unavailable`、`probe2 unavailable`、`raw2 err=-25204`（持续失败）。
  - `D`（先 `AXUIElementSetMessagingTimeout` 再查）：`err=-25204`、仍 `unavailable`。
  - `B`（先调用一次 `CGWindowListCopyWindowInfo`，再查同一个 `systemWide` handle）：`probe1` 立即变为 `{"kind":"ok","pid":37063,"appName":"文本编辑","title":"alpha-notes.txt"}`，`raw1 err=0`。
  - `C`（先 `AXUIElementCreateApplication(pid)`）与 `E`（先直接 app 元素 AX 查询）同样使其恢复 `kind:"ok"`。
- 交叉验证：在隔离 Electron `utilityProcess` 里只做**一次** `CGWindowListCopyWindowInfo` 预热后再建探针，`initialQuery` 和事件内 `probe.query()` 都变成了 `{"kind":"ok","appName":"文本编辑","title":"alpha-notes.txt"}`（`os-diag2-cgwarm.jsonl`）。
- 结论：生产 worker 代码路径（`os-observer-worker.ts`、`foreground-window.ts`、`sanitizer.ts`）与 `libuiohook` darwin 源码全树都不调用 `CGWindowListCopyWindowInfo`（`grep` 0 命中），因此在当前 macOS 27.0.1 环境下 worker 的 `probe.query()` 稳定返回 `unavailable`，把所有已送达的 OS 事件静默丢弃。

#### 缺陷 OS-B：内嵌 `libuiohook` 首个 `keydown` 后 native hook 线程在 Electron `utilityProcess` 中永久阻塞，且 `uIOhook.stop()` 永不返回

即使排除了缺陷 OS-A（预热 `CGWindowListCopyWindowInfo` 使 `probe.query()` 返回 `kind:"ok"` 且 1 s 定时器间隔不抖动，证明 `query()` 本身很快），`uIOhook` 仍出现更底层的阻断：

- 在两次独立 Electron `utilityProcess` 诊断运行中（预热与否结果一致）：
  - `uIOhook.start()` 成功返回（fork 后 +57～64 ms 内收到 `uio-started`）。
  - 事件计数只收到了 **`1` 次 `click`（mousedown=1/mouseup=1）和 `1` 次 `keydown`**（样本 `keycode:30`，即 `libuiohook` 虚拟码 `VC_A`，对应我们投递的第一个字母键），之后我们继续在 +2 s 再投递鼠标点击、更多按键与组合键，**此后 18 s 以上 `mousedown`/`mouseup`/`click`/`keydown` 计数全部停涨为 0**（连不带键盘路径的纯鼠标点击也不再到达，证明不是模型或 sanitizer 丢弃，而是 native 事件回调线程本身停摆）。
- C 源码根因（`node_modules/uiohook-napi/libuiohook/src/darwin/input_hook.c`）：
  - `:272-285`（`process_key_pressed`）与 `:512-516`（keyup 路径）：在 `event.reserved ^ 0x01` 成立时，调用 `(*dispatch_sync_f_f)(dispatch_main_queue_s, tis_keycode_message, &keycode_to_lookup)`（`dispatch_sync_f_f` 与 `_dispatch_main_q` 在 `:1313`、`:1323` 通过 `dlsym` 解析）。这是从 `hook_thread`（运行 `CFRunLoopRun()` 的事件 tap 线程）**同步阻塞 `dispatch_sync_f` 到主 GCD 队列**做 `keycode_to_lookup`（TIS Unicode 字符换算）；尽管 `uiohook-napi` 自己不用 `keychar`（`worker.c` 注释掉了 `EVENT_KEY_TYPED`），该阻塞换算仍会执行。
  - 实测与源码吻合：我们诊断 worker 的主线程 Node/uv 定时器（`setInterval` 每 1000 ms 准点回调）和 `uIOhook` 非阻塞 TSFN 派发的第一个 `keydown` JS 计数回调都正常运行（证明主线程没有死锁在某个互斥锁上），但 `hook_thread` 在发出第一个 `keydown` 后再未从 native `process_key_pressed` 返回——定位到 `dispatch_sync_f` 到 `_dispatch_main_q` 在 Electron `node.mojom.NodeService` utilityProcess 主消息泵下未被服务而永久阻塞。tap 端口采用 `CGEventTapCreate(kCGSessionEventTap, kCGHeadInsertEventTap, kCGEventTapOptionDefault, …)`（`:1176-1180`，**active 过滤 tap**，非 `ListenOnly`），且 tap 回调在返回前同步执行上述阻塞，期间/超时后投递到会话的合成键盘事件无法按常通过 tap 送达（见下条直接证据）。
  - **后果 1（轨迹彻底断流且状态误报）**：第一次物理或合成 `keydown` 后，worker 全局事件流永久停摆，但 `supervisor` 的 `status` 仍为 `active`（supervisor 只监听 `msg.type==='batch'` 和 `exit`，不处理 worker `{type:'error'}` 以外的健康心跳，也无活动探活），UI 一直向用户显示「系统级操作监测运行中」。
  - **后果 2（阻塞会话键盘事件，影响合成 `Cmd+Q`）**：在 OS worker `active` 且 hook 线程卡死后，用相同 HID `postCmd(12)` 发送 `Cmd+Q` 两次均未能触发 dev Electron `before-quit`（`observations` 与工作进程毫无 dispose 迹象，主进程未退出）；改用不经过键盘事件流的**原生菜单项** `退出 HuaAnWork` 的 AX `AXPress`（走 `app.quit()` → `before-quit` → `requestQuit(0)`）则立即正常退出（212.54 ms 主进程退出、242.79 ms 全进程清零）。而在关闭开关停掉 OS worker（销毁该事件 tap）后，**完全相同的 `postCmd(12)` `Cmd+Q`** 在 dev 实例立即生效（159.95 ms 退出），在未装钩子的 `permission-required` packaged 实例也每次都生效（134.82–185.14 ms）。这直接证明阻断点在卡死的会话键盘 tap 投递链路，而不是产品退出协调器。注：macOS 对真实硬件键鼠有 tap 超时旁路保护（本轮测试期间验收者自身的物理终端会话始终正常响应），我们不声称用户物理键盘被永久锁死，但会话内注入的键盘事件受阻与全局观察停摆均已实测。
  - **后果 3（`uIOhook.stop()` 卡死，`process.exit(0)` 走不到，只能靠 150 ms `SIGKILL` 兜底）**：`os-observer-worker.ts` 收到 `{type:'stop'}` 时先同步调用 `stopFn()`（其中调 `uIOhook.stop()`），之后才执行 `process.exit(0)`。而 `uiohook_worker.c` 的 `uiohook_worker_stop()` 在 `hook_stop()` 后调用 `uv_thread_join(&hook_thread)`（`:192`）——`hook_thread` 已卡在 `dispatch_sync_f`，join 永不返回。诊断 harness 两次实测：发出 `stop` 后分别等 6.0 s 和 **37.0 s** 都未收到 worker `stop-timings` 回报（worker `setInterval` 心跳在 `stop` 后也完全消失），最终都是 harness `app.exit(2)` 把子进程强杀后才出现 `worker-exit`。
  - 产品 `supervisor.stopCurrentWorker`（`src/os-observer/supervisor.ts:171-175`）的兜底逻辑是：`setTimeout(budget)` 到点后 `target.kill(); done()`——即 150 ms 到点发 SIGKILL 并**立即 resolve（不等真实 `'exit'`）**，所以 `process.exit(0)` 对卡死 worker 根本不会执行。

上述证据文件均保留在本机非敏感证据目录（`os-diag1-unwarmed.jsonl`、`os-diag2-cgwarm.jsonl`、`ax-warm-matrix.txt`、`os-p1-facts.json`），可复核每一行计数与 `queryStats`。

### 3.5 密码管理器 / 无痕窗零轨迹子项为何不判 PASS（`BLOCKED`）

1. 在 §3.3–§3.4 的正对照为 0 的前提下，做任何「黑名单窗口零轨迹」负对照都会因全局链路本身断流而恒得 0，属**空洞验证**。按纪律拒绝伪称 PASS，标为 `BLOCKED`。
2. 真实密码管理器属于明确禁碰的敏感应用（本机 `/Applications/1Password 7.app` 存在但全程未启动、无任何窗口或进程被我们唤起）；未点击任何 OS 权限弹窗或授权开关。
3. 代码与单测层面的既有保护（仅作旁注，**不计为真机 PASS**）：
   - 捕获侧 sanitizer（`src/os-observer/sanitizer.ts:20-38, 138-148`）：`SENSITIVE_APP_NAMES`（1password、bitwarden、keepass、keychain access、loginwindow、huaanwork 等）+ `SENSITIVE_TITLE_RE`（`inprivate|incognito|private browsing|无痕|隐私|password|vault|keychain|payment|…`）+ `normApp.includes('huaanwork')`；worker `emitAction` 另按 `win.pid === selfPid` 丢主进程自身窗口；事件只保留白名单语义动作（`os:copy`、`os:click`、`os:typing-burst:short|medium|long`、`os:shortcut:mod+…` 等），不读取/发送 `keychar`。
   - Host 侧第二道过滤（`skill-discovery/collector.ts:210-222` `isBlacklistedOsEvent`）：应用名与标题正则再次过滤，防御纵深独立一层。
   - `tests/os-observer/os-observer.spec.ts` 单测覆盖了这些纯逻辑黑名单分支（Task 12 全量 vitest 通过），但真机端到端黑名单行为需待 OS-A / OS-B 修复后重走正—负—正夹逼测试才能验收。

---

## 4. §11.2 第 3 项 — 子会话上卷与双入口确认（`PARTIAL`）

| 子项 | 判定 | 实测摘要 |
| --- | --- | --- |
| 子会话事件归属到根 `sessionId`（不把子会话 ID 当根单位） | PASS | 3 个子会话 ID 出现在 `contributingChildSessionIds` 与 `hasChildSessions:true`，**没有任何 `ObservedTaskUnit.sessionId` 等于子会话 ID**（`childSessionIdsAsUnitRootCount: 0`） |
| 子会话/子代理协作**按根回合合并计数未刷爆** | **FAIL（真实产品缺陷）** | 1 次 `@legacy-reviewer` 根协作产出 **2 条** `ObservedTaskUnit`；3 个不同根会话各做 1 次完全同构协作共记 **6 条**单位（每个根会话 2 条），且单位意图与 backbone 被撕成互不相似的两半 |
| 真实模型后台归纳产出候选（公网 `deepseek-flash`） | PASS | 真实归纳出多个 `pending` 候选（见下方 C1、C2 等实测记录），配额按日持久化在 `state.json` |
| 会话空闲态 composer 上方中性停靠卡 | PASS | `div.skill-suggestion-dock` 为 `form.composer` 的紧前兄弟节点（同一父节点、几何在 composer 正上方） |
| 侧边栏角标直达「我的技能」队列 | PASS | 角标 `.nav-badge` 文本 `1`；点击「技能中心」直达 `我的技能` tab 与队列卡 |
| 诚实隐私提示文案 | PASS | 停靠卡与队列卡 `.skill-suggestion-privacy` 及状态条 `.skill-discovery-privacy-note` 均明确提示公网归纳情形 |
| `>12` 行长正文未展开禁点 → 展开解锁 | PASS（在真实模型候选 43 行正文上验证） | 未展开显示 8 行、`确认保存至本地` DOM `disabled === true`、点击无效（零写盘）；展开后显示完整 43 行且逐字等于 `proposal.body`、`disabled === false` |

### 4.1 子会话上卷真实缺陷实测（`FAIL` 根因与日志时间线）

> **2026-12-29 复验入口（Task 13C）**：本节为 Task 13 历史 `FAIL` 记录；Task 13B 修复后的 3 根会话真实 `@agent` 上卷复验见 **§15.4.2**（D）。

测试动作：经 `session.new {cwd: workspaceDir, fresh:true}` 铸造 3 个不同根会话 ID（`S1=huaanwork-0c36b070a19532f4-13596144`、`S2=…-1dc785a7`、`S3=…-004885a6`，工作根均为同一合成工作区），分别通过真实 `POST /huaanwork/session/send` 发送完全同构的 `@legacy-reviewer` 提示（`text` 相同模板，提示模型按 persona 用 `glob` + `read` 读样本并做三段式汇总；不带 `skill` 字段、非显式技能调用）。每个子代理都由真实 `deepseek-flash` 驱动并真实调用工具完成（`subagent/list` 观测到每次运行最终 `phase: "completed"`、`stopReason: "completed"`）。

磁盘 `observations.json` 实测计数（`phase-b-child-rollup-summary.json`）：

- `rootSessionCount: 3`，不同子会话数 `distinctChildSessionCount: 3`；
- **`totalUnitsInObservations: 6`**，`totalUnitsAttributedToThese3Roots: 6`——3 次根协作对应 **6 条**单位，每个根 `sessionId` 名下恰有 **2 条**；
- 6 条单位只落在 **2 个** `clusterId` 中：`main-session:cc760dee3e5bd560` 与 `main-session:465c8da016e7ae3f`。

以 S1 为样本（S1 单位明细）：

- 单位 1：`turnAnchorId = "30c9ed66-7c06-4618-890c-f683e16a8ce7"`（用户消息 `clientMessageId`），`completedAt = 1798490908049`，`hasChildSessions: true`，`contributingChildSessionIds: ["4ed01de3-1f16-40ee-9cb3-e24564e53b6e"]`，`intentSummary` 为完整根提示开头，`toolBackbone: ["child:search"]`（**只有第一个 glob**，length=1），`clusterId: "main-session:cc760dee3e5bd560"`。
- 单位 2：`turnAnchorId = "turn-49ec2384-474a-4dd3-8c96-e07df83a464f"`（**随机合成的兜底锚点**），`completedAt = 1798490913236`（比单位 1 晚约 5.2 s），同样 `sessionId` 为根 S1、`hasChildSessions: true`、`contributingChildSessionIds` 含同一子会话，`intentSummary: "read read read read"`，`intentTokens: ["read"]`（根提示数十个意图 token 全部丢失），`toolBackbone: ["child:read:.md"]`（length=1），`hasStructuredConstraints: false`，`clusterId: "main-session:465c8da016e7ae3f"`。

用 `zstd -dc` 解码根 S1 与子会话 `4ed01de3` 的真实 `session.v4.jsonl.zstd` 得到精确事件时间线（相对日志首个事件 ms）：

- 根 S1：`turn/start` **turn=1**（+33 ms）→ `assistant/message`（+2771 ms）→ **`turn/end` turn=1 `reason.kind:"completed"`（+2774 ms，绝对时间 `1798490908049` = 单位 1 `completedAt`）**；随后 `agent/inbox/spliced`（+6310 ms）→ **`turn/start` turn=2（+6310 ms）** → `assistant/message`（+7960 ms）→ **`turn/end` turn=2 `completed`（+7961 ms，对应单位 2 `completedAt`）**。
- 子会话 `4ed01de3`：`turn/start`（+24 ms）→ `tool/call glob`（+2608 ms）→ `read` ×4（分别 +3324 / +3949 / +4632 / +5420 ms）→ `turn/end` `completed`（+6289 ms，与子代理 run `endedAt=1798490911587` 一致）。

产品原因（代码核对一致）：

1. HuaAnWork 的 `@agent` 运行形态是**两段根 turn**：turn 1 是分发回合（在 +2774 ms 就以 `completed` 结束，此时子代理只完成了 `glob`，4 次 `read` 和总结都还没跑），子代理完成后结果经 `agent/inbox/spliced` 投递回根会话触发 turn 2 汇总。
2. `collector.handleTurnActivity`（`src/huaanwork-host/skill-discovery/collector.ts:565-579`）遇到根 `turn/end` 时不检查该根会话是否仍有活跃子代理运行，**立即 `activeTurns.delete(rootId)` 并 `commitMainSessionTurn`**——于是在 +2774 ms 用半截子工具序列结算了单位 1。
3. 单位 1 结算后，子代理随后发出的 4 次 `read` `tool/start` 事件命中 `ensureActiveTurn` 新建空白状态（`collector.ts:340` 兜底 `turnAnchorId: \`turn-${randomUUID()}\``，`rawText` 为空），turn 2 的 `turn/end` 再把它结算为单位 2。随机兜底锚点使 `lastCommittedAnchors` 去重（`collector.ts:466`）失效（单位 2 的锚点 ≠ 用户消息锚点），随后两段单位被聚类器分进两个不同 `clusterId`（相似度门 `≥0.52` 无法把 `['child:search']` 与 `['child:read:.md']` 合一）。
4. 单测之所以没抓到：`tests/.../skill-discovery-collector.spec.ts` 的子会话用例是「子事件交错 → 单个根 `turn/end` 结束」，从未模拟真实 `@agent`「turn 1 结束早于子工具完成、turn 2 在 inbox 回来后再次 `turn/end`」的事件序列。
5. 后果与边界：本例中单位 1 那一片（`cc760` 簇，3 个不同根 `sessionId` 各 1 条、`hasStructuredConstraints: true` 满足质量门）仍跨 3 个根会话凑满了通道 1 阈值并被真实模型归纳成 C1，卡片 `evidence.hitCount=3, sessionCount=3`；但**按根回合合并计数本身已被打破**（每个根协作记了 2 个单位而非 1 个，`toolBackbone` 只剩半截，单位 2 的 `toolBackbone.length=1` 且丢失原始意图）。这属于必须在合并前修复或明确裁决的真实逻辑缺陷。按 Task 13 范围纪律未做任何补丁。

### 4.2 真实模型后台归纳与配额/落盘实测（`PASS`）

全程仅使用公网真实模型端点 `https://api.deepseek.com` / `deepseek-flash`（`allow_network: true`），后台槽 sessionId 固定为 `huaanwork-skill-discovery-slot`，中性根 `<profileDir>/workspace-skill-discovery`（实测结束后为空目录，无残留草稿）。当日配额 `DAILY_RUN_LIMIT = 5` 持久化在 `<profileDir>/skill-suggestions/state.json`（文件 mode `0o600`，`skill-suggestions/` 与 `items/` 目录 mode `0o700`）：

| 后台运行次序 | 触发簇与来源 | 真实模型动作 | 配额 `dailyRunsUsed` 变化与落盘/冷却结果 |
| --- | --- | --- | --- |
| 第 1 次 | `cc760` 簇（`cross-session`，`sessionCount=3`，`hasChildSessions=true`） | `propose` → **`review-workspace-samples`**（候选 **C1**） | `0 → 1`；写入暂存 `items/e38d38e0-d4bc-49ef-be75-33eedb09660e.json`（文件 `0o600`，大小 5,777 B；JS 字符串长 2,965 字符）；`proposal.body` **43 行**；`state.json` 无 cooldown |
| 第 2 次 | `cc760` 簇（Item 4 `reset-filters` 清掉 14 天 dismiss 冷却后，被 `filters-reset` 重评再次触发） | **`skip`** | `1 → 2`；无暂存候选落盘；`state.json.cooldowns['main-session:cc760…'] = 1799096581023`（**7 天** `MODEL_SKIP_COOLDOWN_MS` 冷却，约 `604,800,000 ms`），验证模型 `skip` 仍消耗 1 次配额并写 7 天冷却 |
| 第 3 次 | `660f` 簇（纯主会话 3 个新根会话，各 1 个「会议纪要 write→read→write」回合并真实完成；`hasChildSessions=false`） | `propose` → **`meeting-minutes-summary`**（候选 **C2**） | `2 → 3`；暂存 `items/a0f45b7b-e463-47b3-9b0c-d75d66480fa5.json`（`0o600`）；`proposal.body` **73 行**；`evidence` `cross-session / hitCount=3 / sessionCount=3`，无 `hasChildSessions`（卡片来源徽标 `来自应用内会话`） |
| 第 4 次 | `660f` 簇（C2 被接受移出 pending 后，该簇因 `pendingFingerprints` 移除且未命中 ≥0.65 既有技能相似度而再次 eligible 被触发） | `propose` → **`meeting-minutes-file-workflow`** | `3 → 4`；暂存 `items/b64661b3-00e8-4459-bb70-9c9e2aa91e3b.json`，39 行，`patternFingerprint` 同为 `main-session:660f3c83e4a855ad`（见 §10 非阻塞观察 O-3） |
| 第 5 次 | `660f` 簇（Item 6 清空 pending 后经 `queue-cleared` 重评启动，用于**在途取消**测试） | **被取消中止**（见 §8.1） | `4 → 5`；UI 关闭开关后在途模型回合 27 ms 内以 `reason.kind="aborted"`、`reason.kind="hook", reason="skill-discovery-disabled"` 终止，未产出候选 |

C1（第 1 次真实模型候选）完整字段核验：`suggestionId=e38d38e0-d4bc-49ef-be75-33eedb09660e`，`proposal.name="review-workspace-samples"`，`status="pending"`，`schemaVersion=1`，`sourceKind="main-session"`，`patternFingerprint="main-session:cc760dee3e5bd560"`，`sourceSessionId` 指向最近根会话 S3（`huaanwork-0c36b070a19532f4-004885a6`），`evidence` 为 `{"triggerKind":"cross-session","hitCount":3,"sessionCount":3,"windowDays":14,"hasChildSessions":true,…}`。暂存 JSON 内正文为结构清晰的五段式样本评审流程，无脚本命令、无 `mcpServers`（通过 `runner` 内的 `validateDiscoveryProposal` 校验才会落盘）。

C2 纯主会话 3 个根会话的观察单位均为 `hasChildSessions: false`、`hasStructuredConstraints: true`，共享 `clusterId = main-session:660f3c83e4a855ad`（三回合 `toolBackbone` 的 token 集合均折叠为 `{edit:.md, read:.md}`，`intentTokens` 各 64 个且高度重合），说明非子代理的普通多会话工作流跨会话聚类真实有效。3 次后台真实模型提案 + 1 次真实模型 `skip` 全部来自公网真实模型 `deepseek-flash`，证明「真实端点归纳 + 队列暂存 + 日配额/冷却记账」端到端可用。

### 4.3 空闲停靠卡、侧边栏角标直达、`>12` 行禁点→展开解锁（`PASS`）

1. **空闲停靠卡（在 C1 的 `sourceSessionId` = S3 对应会话内）**：
   - 点击侧栏 `.recent-item`（title 含 S3 ID `…004885a6`）进入该会话主视图（工作根 chip 显示 `workspace`），会话空闲且无活动草稿时自动出现 `div.skill-suggestion-dock`（无需手动开启）。
   - DOM 相邻与几何核验：`dock.nextElementSibling === document.querySelector('form.composer')` 为 **`true`**，`composer.previousElementSibling === dock` 为 **`true`**，两者同一 `parentElement`；`dockRect.bottom = 654`、`composerRect.top = 674`（停靠卡紧贴 composer 上方 20 px 处，不在聊天消息流 `tab.items` 内）。
   - 卡片 `aria-label="待确认技能建议：review-workspace-samples"`；来源徽标 `.skill-suggestion-source` = **`来自应用内会话 · 含子代理协作`**（因 `evidence.hasChildSessions=true`）；触发文案 `近 14 天在 3 个会话中重复出现 · 样本：…`；标题文本 `review-workspace-samples`（截图目视确认加粗标题清晰显示）。
   - `.skill-suggestion-privacy` 原文：`轨迹与候选仅存本机，确认前不写入技能库；后台归纳使用当前允许的模型端点（应用内本地模型会话绝不外发公网；系统操作模式在公网开启且无可用局域网模型时可能经公网端点归纳）。` 右侧含 `设置 → 权限` 按钮。
   - 截图 `04b-idle-dock-locked-real43lines.png`（423,059 B，SHA-256 `5c0d413077969488a895adfb492e177265cf6f5fdaebc46f296ff9efd3c635ea`）已目视核对（卡片正文操作区在容器滚动区下半部，DOM 断言与滚动截图 `04d2` 一并佐证按钮状态）。

2. **`>12` 行长正文禁点 → 展开解锁（43 行真实模型正文 C1）**：
   - 未展开态：`pre` 文本行数 **8**（折叠预览行数）；展开按钮文本 `展开完整技能正文（共 43 行）`；`确认保存至本地` 为 `button.btn-dark` 但 **`disabled === true`**；提示 `<p class="hint">` 为 `请先展开查看完整正文，或点击「编辑后保存」`。
   - 锁定期尝试点击 `确认保存至本地`：`btn.click()` 调用后（DOM 返回 `disabled: true`）验证：`skills/` 目录仍不存在（`exists: false`），`user-skill-toggles.json` 仍不存在，`skill-local-state.json` sha256 与 mtimeMs 均不变（`sha256=d41ba1ff…`），且 C1 仍在 `list` 待确认队列中——**锁定期间零正式写盘**。
   - 点击展开按钮后：`pre` 行数变为 **43**，且 `pre.textContent === C1.proposal.body`（`preFullMatchesProposal: true`，逐字完整正文，非摘要）；`确认保存至本地` **`disabled === false`**；hint 变为 `保存的指令将在手动启用后指导模型执行，请先确认内容无误。`（展开后原「展开完整技能正文」按钮不再显示）。
   - 截图 `04c-idle-dock-expanded-real43lines.png`（423,047 B，SHA-256 `327ce949fcf0b79b550f8b31db4e5ff960767afc08e7ba931049d74bcac902d8`）。
   - 队列侧同卡独立组件实例同样验证 `>12` 锁：进入「我的技能」后队列卡 `pre` 8 行、`confirmDisabled: true`、按钮 `展开完整技能正文（共 43 行）`。滚动操作区截图 `04d2-queue-actions-locked-visible.png` 供目视复核。

3. **侧边栏角标直达「我的技能」队列**：
   - C1 pending 时侧栏 `button[aria-label="技能中心"]` 内存在 `.nav-badge`（类 `nav-badge`，尺寸 18×18 px），文本 **`"1"`**（截图 `04a-sidebar-badge-pending1.png`）。
   - 点击该 `技能中心` 按钮后（`pendingCount > 0` 分支生效）：主视图 `h1` 文本 = **`我的技能`**，`section.skill-suggestion-queue` 存在，`h3` = `待确认技能建议（1）`，队列内出现卡片 `aria-label="待确认技能建议：review-workspace-samples"`；常驻条 `自动技能发现已开启` 仍在队列上方；此时 `div.skill-suggestion-dock` 不在 `skills` 视图渲染（符合仅在主会话 composer 上方停靠的设计）。
   - 截图 `04d-mine-queue-from-badge-locked.png`（568,241 B，SHA-256 `0d0af8b31abcdfaaba67ec6270ea51e43d2f2bbef9f26f33800af9c833de87a7`），已目视核对角标 `1`、`我的技能` 选中、队列卡与摘要/触发次数显示。

---

## 5. §11.2 第 4 项 — 未确认零正式写盘与冷却/抑制（`PASS`）

> 判定口径说明（与 spec D3 及 `suggestion-store.ts` 一致）：「未确认零正式写盘」核对的是正式技能三件套：`<profileDir>/skills/`、`<profileDir>/user-skill-toggles.json`、`<profileDir>/skill-local-state.json`；暂存目录 `<profileDir>/skill-suggestions/`（`state.json` 与 `items/<uuid>.json`）和观察索引 `skill-discovery/observations.json` 属于允许的本地暂存/观察写入。另注意代码口径（`suggestion-store.ts:493-500, 538-550`）：`suppressedCount`（界面「已忽略 N 项」）**只统计永久抑制 `suppressedFingerprints` 的长度**，14 天 `暂不保存`（dismiss）冷却只写入 `state.json.cooldowns`、不增加 `suppressedCount`。本验收两个机制均独立实测，绝不混淆两者。

### 5.0 正式三件套基线（item 4 全程不变量）

Item 4 开始前磁盘基线快照：

| 路径 | 基线状态 |
| --- | --- |
| `<profileDir>/skills/` | **不存在**（`exists: false`，无任何目录或文件） |
| `<profileDir>/user-skill-toggles.json` | **不存在**（`exists: false`） |
| `<profileDir>/skill-local-state.json` | 存在，`127` B，SHA-256 `d41ba1ffaaa8910f5bc726ff5417fb98ae6a77137009b94bd722ac3854bd1ca8`，`mtimeMs = 1798489676037`（首次启动迁移写入后未再动过；内容为 `schemaVersion:1, skills:{}, migration:{version:1, completedAt:…}`） |

下述每一个检查点（dismiss C1 后、整进程退出后、重启后 36 s 冷却窗后、一键清空后、suppress 后、reset-filters 后）对上述三件套做完整递归树 + sha256 + mtimeMs 比对，结果全部 **`formalUnchanged: true`**（字节、哈希、mtime、文件清单完全一致，无任何新增或改写）。

### 5.1 「暂不保存」dismiss 与 14 天冷却（作用于真实模型候选 C1）

- 对象：**真实模型归纳候选 C1**（`suggestionId=e38d38e0-d4bc-49ef-be75-33eedb09660e`，`patternFingerprint="main-session:cc760dee3e5bd560"`，`proposal.name="review-workspace-samples"`）。在「我的技能」C1 队列卡上通过真实 DOM `.click()` 点击 `暂不保存`（该按钮在正文未展开时也 `disabled === false`）。
- 点击后结果：
  - C1 从 `GET /skill-suggestion/list` 消失（`items` 不再含 C1）；暂存文件 `<profileDir>/skill-suggestions/items/e38d38e0-d4bc-49ef-be75-33eedb09660e.json` **物理删除**（磁盘 `existsSync === false`）。
  - `state.json` 写入 `cooldowns["main-session:cc760dee3e5bd560"] = 1799700850483`：与该次 `state.json` 写入 `mtime` 之差为 **`1,209,599,999 ms`**（`14 × 86,400,000 = 1,209,600,000 ms`，**精确 14.00000 天**，1 ms 整数舍入差）。
  - `state.json` `suppressedFingerprints` 仍为 `[]`；`suppressedCount` 仍为 `0`（符合上述口径）；`dailyRunsUsed` 保持 `1`（dismiss 本身不触发新模型槽）。
  - 正式三件套完全未变。

### 5.2 重启应用与冷却期内同类操作不重复触发（真实进程级重启）

- 重启前状态：C1 已被 dismiss（`cc760` 在 `state.json.cooldowns` 中，但 `observations.json` 里构成该簇的 **3 条单位（分属 3 个不同根会话）仍然完整保留**）；同时写入 2 条明确标注的**预置暂存夹具**（`fxA`/`fxB`，`proposal.name` 为 `t13-fixture-alpha`/`t13-fixture-beta`，`patternFingerprint` 为 `seed-t13-fixture-alpha-v1` / `seed-t13-fixture-beta-v1` 唯一不冲突字符串，按合法 `SkillSuggestionRecord` 结构以 `0o600` 写入 `items/`）作为「重启后仍有未确认候选存活」的观察对象。
- 退出与重开（真实进程）：
  - 第 1 轮菜单退出（PID `36501` → 菜单项 `退出 HuaAnWork` AX `AXPress`）：主进程 **212.54 ms** 退出，**242.79 ms** 内所有关联 `userData` 子进程全部清零（`leftoverUserDataProcesses` 为空串）。此处顺带记录：第一次尝试纯键盘 HID `Cmd+Q` 因卡死 OS tap 未退出（§3.4 后果 2），且我们的脚本有安全检查「若旧进程未确认退出绝不重复 spawn」，避免了双实例争抢同一 profile（期间曾 spawn 过 1 个临时实例 PID `39849`，它立即因 Electron `requestSingleInstanceLock` 自行退出，未打开窗口、未改 profile 数据，`ps` 核实早已不在）。随后改用原生菜单 `app.quit()` 路径干净退出。
  - 第 2 轮完整计时重启（PID `40395` → `AXPress` 退出 → 同 `DSH_HOME` 同 `userData` 重启为新主 PID `40499`）：主进程 **69.79 ms** 退出，自发起退出到全部残留进程清零 **100.14 ms**，退出后正式三件套立即核对 `formalUnchangedDuringQuit: true`；重启后 `profile-setup` marker 与登录态保留，直接进入已登录 UI。
- 重启后冷却窗实测（重启后 **18 次采样**覆盖 relaunch 后 **5.15 s → 39.29 s**，含启动 `triggerReevaluation('startup')` 完整重评窗口）：
  - 重启后首批 `list` 仍含全部 2 条预置待确认夹具（`pendingFixtureItemsSurvivedRestart: true`，`relaunchItemsIds` 与重启前一致）——未确认暂存候选随重启保留在暂存层而非被写入正式技能库。
  - **18/18 样本** `hasCooledFingerprint === false`（没有任何 `patternFingerprint = main-session:cc760dee3e5bd560` 的候选重新出现在队列中），`anySampleWithCooledFingerprint: false`；**18/18 样本** `cooldownStillActive === true`（14 天冷却持久化跨进程未失效）。
  - `dailyRunsUsed` 在重启前为 **`1`**、重启首次检查为 **`1`**、39.29 s 后仍为 **`1`**（`dailyRunsUsedTotalDeltaSinceBeforeRestart = 0`）：证明启动重评确实执行了过滤，并且因冷却**根本没有启动任何后台模型槽**去重复打扰/重复消耗配额（对照 §5.4：用 `reset-filters` 清掉该冷却的同一时刻，同一 `cc760` 簇立刻被重新调度并调用了模型，证明之前的零触发确由冷却拦截而非簇已消失）。
  - 重启 + 冷却窗结束后正式三件套仍 `formalUnchangedAfterRestartAndCooldown: true`。

### 5.3 「一键清空」与「不写冷却」二次确认文案逐字核对

- 在「我的技能」常驻条点击 `一键清空` 按钮（UI `.click()`），弹出二次确认对话框 `.confirm-modal.plugin-confirm-dialog[role="dialog"]`：
  - 完整可见文本（去空白拼接）：`一键清空待确认技能建议确定清空当前全部 2 条待确认技能建议吗？清空后不会保存任何技能，也不会永久屏蔽这些操作模式；若后续再次高频重复，仍可能重新生成建议。取消确认清空`。
  - 逐字断言三项全部 `true`：标题含 `一键清空待确认技能建议`；含 `确定清空当前全部 2 条待确认技能建议吗？`；**精确包含不写冷却/不永久屏蔽原句 `清空后不会保存任何技能，也不会永久屏蔽这些操作模式；若后续再次高频重复，仍可能重新生成建议。`**（按钮文案 `取消` / `确认清空`）。
  - 截图 `05-clear-pending-no-cooldown-dialog.png`（466,082 B，SHA-256 `33c0934d025752e9106e030d0559b27f67567f7f4a0fdba28a4cc24dcf6d9377`）已目视核对对话框文字一字不差。
- 点击 `确认清空` 前，`state.json` 里仍存有 C1 的 14 天冷却（`"main-session:cc760dee3e5bd560": 1799700850483`）——用这条真实冷却作为哨兵验证 `clear-pending` 是否篡改 `cooldowns`：
  - 点击后：`items/` 目录下 `.json` 文件列表为 **`[]`**（磁盘 0 个暂存卡文件）；`list.items` 长度 **`0`**。
  - `cooldownsBeforeClear` 与 `cooldownsAfterClear` **完全相等**（`cooldownsUnchangedByClear: true`，C1 的 14 天冷却时间戳原值保留）——既证明一键清空**不写新冷却**，也证明它**不清除已有冷却**（与文案「不会永久屏蔽…仍可能重新生成建议」一致；`suggestion-store.ts:585-603` 仅 unlink `items/*.json`）。
  - `suppressedFingerprints` 与 `dailyRunsUsed` 均不变；正式三件套 `formalUnchanged: true`（其后的 §4.2 `clear-pending` 单条调用也复核 `cooldownsPreserved: true`）。

### 5.4 「不再提醒此类」suppress、已忽略计数与重置

- 写入 2 条明确标注的预置暂存夹具（`fxC`=`t13-suppress-one` / `fxD`=`t13-suppress-two`，`fingerprint` 为 `seed-t13-suppress-one-v1` / `seed-t13-suppress-two-v1`），通过一次真实 `location.reload()` 让渲染进程从磁盘重新拉取 `list`（确保 React 列表加载外部写入的暂存卡，不绕过真实 `listPending` 校验）。
- 在 `t13-suppress-one` 卡上真实点击 `不再提醒此类（仅抑制这一类操作模式）`：
  - `suppressClick` 成功（按钮文案原样 `不再提醒此类（仅抑制这一类操作模式）`）；`list` 中该卡被移除（剩余 1 张），`list.suppressedCount` 变为 **`1`**。
  - `state.json.suppressedFingerprints = ["seed-t13-suppress-one-v1"]`；「我的技能」常驻条正则提取文本为 **`已忽略 1 项`**；正式三件套 `formalUnchangedAfterSuppress: true`。
- 打开「设置 → 权限」：
  - 重置按钮文本精确为 **`重置已忽略模式（当前已忽略 1 项）`**，相邻提示 **`待确认候选 1 项`**（`screenshot 05b-settings-ignored-count-1.png`，SHA-256 `594d23a8e763da92adab3949f0d07146f69df689593ed9c2e38a590117311279`，已目视核对按钮文本、`已忽略 1 项` 背景文本与隐私说明）。
- 点击重置按钮后：
  - 按钮文本变为 **`重置已忽略模式（当前已忽略 0 项）`**；底部状态 toast 文本 **`已重置已忽略模式（冷却期与永久抑制已清空）`**（目视确认于 `05c-settings-ignored-reset-to-0.png` 左下角状态条；注：该 toast 节点在 `.perm-pane` 外部，所以单查 pane 内 `textContent` 未含它，截图已完整拍到原文，截图 SHA-256 `73aaa97930dd272dafd170ee0b7d358a4476e360a15002ab1472616ae179aa43`）。
  - `list.suppressedCount` = **`0`**；`state.json` 在重置完成读取时 `suppressedFingerprints: []`、`cooldowns: {}`（连之前的 14 天 dismiss 冷却也一并清空），`dailyRunsUsed` 保持重置时的值（重置本身**不清除日配额计数**，符合预算语义）。
  - 随后 `resetFilters` 内部的 `triggerReevaluation('filters-reset')` 因冷却已清空重新触发 `cc760` 簇归纳（`dailyRunsUsed` 1→2），真实模型这次返回 **`skip`** 并写 7 天 skip 冷却（见 §4.2 第 2 次运行）——从正面动态证明 `reset-filters` 清除冷却确实恢复了模式再评估资格。
  - 全过程结束后正式三件套仍 `formalUnchangedAtEnd: true`（`skills/` 不存在、`user-skill-toggles.json` 不存在、`skill-local-state.json` sha256 `d41ba1ff…` 且 mtimeMs `1798489676037` 不变）。

暂存权限与目录纪律核对：`skill-suggestions/` mode `0700`、`items/` mode `0700`、`state.json` mode `0600`、真实模型写入的候选 `items/<uuid>.json` mode `0600`。预置夹具也都用 `0o600` 写入并通过 `listPending` 的 schema/UUID/文件名一致/有效期/未提交校验后才在 UI 出现。

---

## 6. §11.2 第 5 项 — 直接保存、重名改名、编辑保存与默认未启用（`PASS`）

> 真实/预置来源区分：**直接保存**使用真实模型归纳候选 **C2**（`meeting-minutes-summary`，`a0f45b7b-e463-47b3-9b0c-d75d66480fa5`）；为构造 100% 确定的「同名冲突」与「特定改名编辑」场景，**重名改名**与**编辑后保存**使用明确标注的预置暂存夹具（`proposal.name`/`patternFingerprint` 分别为冲突构造与 `seed-t13-edit-save-v1`），但 UI 交互、确认/改名/编辑弹窗、`accept` 路由、服务端校验、落盘写锁与状态回写全部走与真实候选完全相同的生产代码路径。

### 6.1 直接保存（真实模型候选 C2，`meeting-minutes-summary`）

- 前置确认（顺带二次复核 `>12` 门与来源徽标区分）：C2 卡 `.skill-suggestion-source` 文本 = **`来自应用内会话`**（`hasChildSessions=false` 的非子代理来源徽标，与 C1 的 `来自应用内会话 · 含子代理协作` 区分正确）；C2 正文 **73 行**，未展开时 `pre` 8 行、`确认保存至本地` `disabled: true`（`展开完整技能正文（共 73 行）`）；点击展开后 `pre` 73 行、`confirmDisabled: false`。
- 保存前基线：`skills/` 与 `user-skill-toggles.json` 均不存在，`skill-local-state.json` 为初始空表。
- 点击队列卡 `确认保存至本地`：自点击至「磁盘出现 `SKILL.md` 且候选从 `list` 移除」实测耗时 **`415 ms`**（`directElapsedMs: 415`）。

落盘与状态逐项核对：

| 核对点 | 实测值 | 判定 |
| --- | --- | --- |
| 目录内容（`treeDigest` 全量递归） | `skills/meeting-minutes-summary/` 下**仅 1 个文件** `SKILL.md`（`singleSkillMdOnly: true`；无 `scripts/`、无附属文件） | PASS |
| `SKILL.md` 字节与哈希 | `3,747` B，SHA-256 `a8c394f776cd5e16ce2ed1f900e0dfcf7abb6ac14cba90ff6575d8a79783b812`（提交前退出后复核同一 sha256） | PASS |
| frontmatter / 正文 | 开头为 `---\nname: meeting-minutes-summary\ndescription: 按固定三步把会议原文整理为规范会议纪要：…\nwhenToUse: …\n---`，正文承载模型归纳步骤 | PASS |
| 默认未启用（`mine/list`） | `GET /huaanwork/skill/mine/list` 对应条目 `enabled === false`，`origin: {kind:"created"}`，`source` 为用户技能 | PASS |
| `user-skill-toggles.json`（默认保存时） | **文件不存在**（`togglesAfterSave === null`，未写入启用表，也未遗留旧启用键） | PASS |
| `skill-local-state.json` 幂等凭证 | `skills["meeting-minutes-summary"]` 存在，含 `origin:{kind:"created"}`、`contentDigest`、`discoverySuggestionId === "a0f45b7b-e463-47b3-9b0c-d75d66480fa5"`（与 C2 `suggestionId` 完全一致） | PASS |
| 暂存清理 | `items/a0f45b7b-….json` 已物理删除，C2 不在 pending `list` | PASS |
| 「我的技能」内保存高亮行与「启用」按钮 | 行容器 `[data-skill-name="meeting-minutes-summary"]` 类名为 **`skill-card skill-row-highlight`**（高亮生效）；含 `<p class="skill-enable-guide" role="status">` 文本 `为保障安全，新沉淀技能默认未启用，确认后可一键开启`；启用按钮文本 `启用`、`aria-label="启用技能 meeting-minutes-summary"`、类名含 **`skill-enable-highlight`**、`aria-pressed="false"` | PASS |

截图 `06a-direct-save-highlight-row-default-disabled.png`（SHA-256 `54d3b25d133278afba3a9e7c1d7197ce4772112f5c4afe35dc0d790d314bd1d9`）已目视核对：蓝色高亮边框的新行、默认未启用提示文案与蓝色强调「启用」按钮清晰可读。

**幂等与参数守卫补充实测（真实 HTTP 路由）**：

- 对同一 C2 `suggestionId` 再发一次 `POST /huaanwork/skill-suggestion/accept`：HTTP 200，返回 `{"ok":true,"name":"meeting-minutes-summary","alreadyCommitted":true}`；保存前后 `SKILL.md` 的 SHA-256 与 `mtimeMs` 均不变（`skillMdUnchangedByRepeat: true`）——重复/并发确认不覆盖、不重复建技能。
- 发送 `suggestionId: "../escape-attempt"` 到 `accept`：HTTP **400**，响应 `{"error":{"code":"bad-request","message":"invalid suggestionId"}}`——UUIDv4 白名单在路由层拒绝路径穿越。

### 6.2 手动启用后 `/` 可调用（含默认未启用负对照）

- 在「我的技能」点击 C2 行内的 `启用` 按钮（`enableClickC2.clicked: true`）：
  - `mine/list` 中 `meeting-minutes-summary.enabled` 变为 **`true`**。
  - 磁盘生成/写入 `user-skill-toggles.json`，内容精确为 **`{"meeting-minutes-summary": true}`**（与默认保存时该文件不存在形成鲜明对照：启用开关只在手动开启时才写入）。
  - 按钮文本变为 `已启用`，`aria-pressed="true"`，`aria-label="禁用技能 meeting-minutes-summary"`；高亮类 `skill-row-highlight` 被清除（行类回到 `skill-card`）。
- `GET /huaanwork/skill/invocable/list`（客户端 `/` 菜单数据源 `skill.invocableList`）：
  - 返回列表名称数组精确为 **`["explore", "meeting-minutes-summary", "test-fix"]`**——手动启用的 C2 在内（`enabledSkillInInvocable: true`），而两个仍为默认未启用的已保存技能 `meeting-minutes-digest`、`edited-minutes-playbook` **均不在列表中**（`defaultDisabledSkill1NotInInvocable: true`、`defaultDisabledSkill2NotInInvocable: true`）。正负对照同时成立。
- 真实 composer `/` 菜单交互：
  - 进入主会话视图（点击侧栏 `新建任务` 按钮，`setView("main")`，`waitFor` 确认 `.composer textarea` 挂载后再输入——首次在 `/` 检查时因直接点 `recent-item` 后未等 composer 挂载就键入导致空查询超时，本项判定采用随后带显式 `waitFor` 重测的干净证据），聚焦 textarea 并输入 `/meeting-minutes-summary`。
  - 弹出菜单 `.slash-menu[role="listbox"]`（`role="listbox"`，`aria-label="已启用的技能"`）：命中 1 条 `.slash-item`，`.slash-item-name` = **`/meeting-minutes-summary`**，来源标签 `.slash-item-src` = **`我的技能`**，当前高亮选中项（`active: true`），右侧描述为 C2 描述原文。
  - 截图 `06b-slash-menu-enabled-skill.png`（239,260 B，SHA-256 `3ebefb8d71c8b50000871ee3267b8e9e4e1596db5221acbf78352002ce041275`）已目视核对：菜单在输入框正上方、显示 `/meeting-minutes-summary  我的技能` 与描述，输入框内容为 `/meeting-minutes-summary`。
  - 随后按 Escape 并清空草稿：菜单关闭（`menuPresent: false`）、输入框清空、`button.send.stop` 不存在（`turnActive: false`，未误发送任何回合）。

### 6.3 重名冲突 → 「改名后保存」（预置冲突夹具，真实冲突与 UI 路径）

- 预置夹具：`proposal.name` 故意设为已存在的 `meeting-minutes-summary`（与刚保存的 C2 同名），`proposal.body` 6 行（≤12 行）——顺带验证阈值边界是严格 `>12`：6 行卡片**无展开按钮**，`确认保存至本地` 初始 `disabled: false`（`confirmDisabledBeforeClick: false`）。
- 点击该卡 `确认保存至本地`：
  - 宿主 `accept` 返回 `fieldErrors`（`field: "name"`）导致 `ok:false`（HTTP 200 承载字段错误），UI 在卡内弹出错误槽 `.banner.error` / `[role="alert"]`：文本 **`已存在同名技能`**，并在旁边显示 **`改名后保存`** 按钮（`renameBtnPresent: true`、`renameBtnDisabled: false`）。
  - 冲突未落盘、未覆盖：原 C2 的 `meeting-minutes-summary/SKILL.md` SHA-256 保持不变；冲突候选仍保留在待确认队列（`candidateStillPendingDuringConflict: true`，「我的技能」角标仍计它）。
  - 截图 `06c-rename-conflict-card-error.png`（SHA-256 `196b0cf83d85dd51042912e85950b44a1116c9c0f713cebf5c9c7abae8ae31bb`）已目视核对粉色错误条 `已存在同名技能  改名后保存`。
- 点击卡内 `改名后保存` 按钮，打开 `SkillEditorModal`：
  - 模态 DOM：`.confirm-modal[role="dialog"]`、`aria-modal="true"`，`h3` = `审阅并保存技能`；副标题含 `取消后候选仍保留在待确认队列，未确认不会写入正式技能库。`
  - 3 个 `input.modal-input`（依次为名称、描述、何时使用）+ `textarea.modal-textarea`；名称输入值 = `meeting-minutes-summary`，`nameDisabled: false`（`accept-suggestion` 模式允许改名）；**`document.activeElement === 名称 input`**（`nameFocused: true`，`activeElementDesc = "INPUT.modal-input"`）。
  - 截图 `06d-rename-modal-name-field.png`（SHA-256 `49432c2add2d1c873eb586a5423523e35c6d8b857d2c7b40b25b6aa010a0ef1e`）已目视核对：名称输入框带蓝色焦点环与光标，显示新值 `meeting-minutes-digest`（截图在改名后拍摄）。
- 仅修改名称（正文一字不动，走「仅改名 override 仍跑完整 `validateDiscoveryProposal`」分支）为 **`meeting-minutes-digest`**，点击 `保存至本地`：

| 核对点 | 实测结果 |
| --- | --- |
| 新技能落盘 | `skills/meeting-minutes-digest/SKILL.md`（`308` B）存在；目录全量 `treeDigest` **仅 `SKILL.md` 1 个文件**（`renamedSingleSkillMdOnly: true`） |
| 原同名技能未被覆盖 | `skills/meeting-minutes-summary/SKILL.md` 保存前后 sha256 完全一致（`originalC2Unchanged: true`） |
| 默认未启用 | `mine/list` 条目 `meeting-minutes-digest.enabled === false`（`renamedDefaultDisabled: true`），`origin.kind = "created"` |
| `discoverySuggestionId` 凭证 | `skill-local-state.json` 中 `meeting-minutes-digest.discoverySuggestionId === 冲突夹具的 suggestionId`（`renamedLocalStateDiscoveryIdMatches: true`） |
| 暂存清理与弹窗关闭 | 弹窗自动关闭，冲突候选从 `list` 移除，其暂存 JSON 删除 |
| 模态保存后「我的技能」高亮与「启用」按钮 | `meeting-minutes-digest` 行类名 **`skill-card skill-row-highlight`**，带 `为保障安全，新沉淀技能默认未启用，确认后可一键开启` 与 `skill-enable-highlight` 的 `启用` 按钮（截图 `06e-rename-save-highlighted-row.png`，SHA-256 `dfccfb1852b3293f2bda70ab0331a4ca0288f4718a6ed4032ef2123694c3d173`，已目视核对） |

### 6.4 「编辑后保存」（含取消零写入与正文修改全量校验路径）

- 预置夹具：`proposal.name = "t13-edit-source-skill"`（`patternFingerprint = "seed-t13-edit-save-v1"`），正文 6 行合成流程说明。点击该卡 `编辑后保存` 打开模态：
  - 标题 `审阅并保存技能`，含取消提示副标题（`hasCancelSubtitle: true`）；名称输入初值 `t13-edit-source-skill`；`textarea.modal-textarea` 初值为夹具 `proposal.body`。
- 先点 `取消` 验证取消语义：
  - 模态关闭（`modalClosed: true`）；候选仍在 `list` 待确认（`candidateStillPending: true`）；`skills/` 全量文件相对路径集合与打开前完全一致（`formalSkillsUnchangedOnCancel: true`）；`skills/t13-edit-source-skill` **未创建**（`originalSkillDirNotCreated: true`）。
- 再次点击 `编辑后保存`，同时修改 4 个字段（使 `content` 发生变化，走规格要求的 64 KiB 标准 `validateSkillFields` + 结构禁令分支，而非未改正文的 `validateDiscoveryProposal` 分支）：
  - 名称 → `edited-minutes-playbook`；描述 → `编辑后保存：人工修改后的会议纪要整理流程`；何时使用 → `当用户要求按编辑模板整理会议纪要时调用（T13 验收）`；正文末尾追加 `## 人工复核补充` 段与 `- 编辑后新增约束：执行前必须先人工确认名单。`。
- 点击 `保存至本地` 提交：

| 核对点 | 实测结果 |
| --- | --- |
| 产物落盘 | `skills/edited-minutes-playbook/SKILL.md`（`437` B，SHA-256 `31d2fcad88b652c6505cae05bb63a6ee3a28b6c447c9ecd8cc76a309657e9286`）；目录仅 `SKILL.md` 一个文件（`editedSingleSkillMdOnly: true`） |
| 编辑内容写入正确性 | 文件包含编辑后追加句 `编辑后新增约束：执行前必须先人工确认名单`（`editedBodyMarkerPresent: true`）与编辑后的描述 frontmatter（`editedDescriptionPresentInMd: true`）；`SKILL.md` 头部实测为 `---\nname: edited-minutes-playbook\ndescription: 编辑后保存：人工修改后的会议纪要整理流程\nwhenToUse: 当用户要求按编辑模板整理会议纪要时调用（T13 验收）\n---`（无多余脏字段） |
| 默认未启用 | `mine/list` 条目 `enabled: false`（`editedDefaultDisabled: true`），`origin: {kind:"created"}`，`publishState: "not-published"` |
| `discoverySuggestionId` 凭证 | `skill-local-state.json` 中该条 `discoverySuggestionId` 等于编辑夹具 `suggestionId`（`editedLocalStateDiscoveryIdMatches: true`） |
| 旧名目录与暂存 | 旧名 `skills/t13-edit-source-skill` 未创建；编辑夹具暂存 JSON 已从磁盘移除、`list` 不再包含 |
| 模态保存后行高亮与「启用」按钮 | `edited-minutes-playbook` 行类名 **`skill-card skill-row-highlight`**，`guideText` 为默认未启用提示，`启用` 按钮类含 `skill-enable-highlight`（截图 `06f-edit-save-highlighted-row.png`，SHA-256 `8ac679c9f99873eeafa8539396a506bf388dc230849286f3745e86290b3261ac`） |

### 6.5 三条保存路径完成后的全库一致性与并排截图核对

`06f` 截图下半部分把三张已保存技能卡并排拍在同一屏，已目视核对三种状态：左侧 `edited-minutes-playbook`（蓝色高亮边框 + 默认未启用提示 + 强调 `启用`）、中间 `meeting-minutes-digest`（普通 `启用`、未启用）、右侧 `meeting-minutes-summary`（灰色 `已启用`）。最终全局审计（`finalFormalSkillsAudit`）：

- `<profileDir>/skills/` 递归所有文件仅 3 个，全部匹配 `^[^/]+/SKILL\.md$`（`everySkillDirHasOnlySingleSkillMd: true`）——**三条路径产物均严格为单个 `SKILL.md`，没有任何脚本、辅助 JSON 或多文件目录混入正式技能库**。
- 三条路径 `discoverySuggestionId` 各自独立且互不串号，幂等重复 `accept` 不会二次改写；`user-skill-toggles.json` 只包含被手动启用的 `meeting-minutes-summary: true`。

---

## 7. 日常 profile 与源码仓库未触碰铁证（mtime 与 git 核验）

为避免任何「把日常数据写成隔离或把日常写脏」的争议，在验收结束后直接 `os.stat` 复核日常路径 mtime（任务首次 Electron 启动时间为 2026-12-29 04:27:54，全部下列 mtime 均严格早于该时刻且未变）：

| 日常路径 | 验收后实测 mtime（本机时间） | 说明 |
| --- | --- | --- |
| `~/.huaanwork/profiles/desktop/huaanwork-settings.json` | `2026-12-25T21:01:24.164` | 只读复制来源，4 天未动 |
| `~/.huaanwork/profiles/desktop/skills`（日常已有技能目录） | `2026-12-21T20:31:35.318` | 8 天未动 |
| `~/.huaanwork/profiles/desktop/user-skill-toggles.json` | `2026-12-21T20:31:35.318` | 日常开关文件 611 B，8 天未动 |
| `~/.huaanwork/profiles/desktop/skill-local-state.json` | `2026-12-21T20:31:35.318` | 日常本地状态 4,305 B，8 天未动 |
| `~/.huaanwork/sessions` | `2026-12-23T16:56:11.794` | 日常会话目录未新增 |
| `~/.huaanwork`（根目录 mtime） | `2026-12-27T10:03:42.984` | 根目录未新增任何条目（日常不存在 `skill-suggestions/` 或 `skill-discovery/`） |
| `~/.dsh/settings.yaml` 与 `~/.dsh/profiles/desktop` | `2026-09-18` | 另一套旧 home 同样未动 |
| `~/.dsh/sessions`（目录 mtime） | `2026-12-29T04:07:09.937` | 该时间是 Task 12 无头门禁收尾时间，早于本任务 04:27 首次启动；本任务运行期间未向其中写入任何目录 |
| `~/Library/Application Support/HuaAnWork`（默认 userData） | `2026-12-27T11:13:59.076` | 日常 Electron userData 目录 mtime 未变（全部实例均指定隔离 `--user-data-dir`） |
| `/Applications/HuaAnWork.app` | `2026-12-24 22:17`（mtime），`pgrep -fl "/Applications/HuaAnWork.app"` 每次实测为空 | 已安装的日常正式 App 从未启动、从未修改 |
| `~/Library/Saved Application State/com.github.Electron.savedState` / `app.huaanwork.desktop.savedState` | 均不存在（`absent`） | 未产生新的 AppKit 窗口恢复状态目录 |

源码与包管理清洁核验（在生成/打包全部完成后实测）：

- `git status --short`：创建本文件前**完全为空**；`git diff` / `git diff --stat` 为空；`git diff -- deepseek-harness` 为空（子模块零改动，未碰上游 checkout）。
- `package.json`、`yarn.lock`、`THIRD_PARTY_NOTICES.md` 全部零改动（`verify:licenses` 以非写入模式核验通过；从未运行 `--notices` 重写命令）。
- `dsh-plugin-huaanwork/lib/` 与 `build/*.png`/`ico` 的刷新属于 workspace 自身构建脚本产物（均被 `.gitignore` 忽略，非 tracked 源文件变更）。
- 根 `dshmarket` 刷新脚本（`market:prepare`）从未运行：`package:dir` 与 `package-mac.ts` 内部只调 workspace 本地 `build`（图标生成 + `clean` + `tsdown` + `vite` + `tsc`）与 `dsh-community-market` workspace 构建，不触发 npm `dshmarket` 刷新或 lockfile 改写。

---

## 8. §11.2 第 6 项 — 关闭开关、打包与退出预算（`PARTIAL`）

总体为 `PARTIAL` 的原因只有一个：**「签名 entitlements 实际嵌入二进制核验」子项**在无签名构建上属于规格明示的签名门禁（`BLOCKED`）。其余所有 macOS 无签名真机与打包子项全部 **`PASS`**。

### 8.1 关闭开关立即取消在途归纳与 OS 进程停机 ≤150 ms

> **2026-12-29 复验入口（Task 13C）**：本节为 Task 13 历史实测；修复后真实 UI 关闭 → worker 真实 PID 退出的 ≤150 ms 复验见 **§15.4.1 C.6**。

#### A. 真实在途模型归纳取消（ground-truth 取自被清理前的槽会话日志）

构造方法：在 Settings → 权限面板保持打开且 `自动发现可复用技能` 勾选框已挂载且 `checked === true`（`data` 确认 mounted & checked），先用真实 `POST /skill-suggestion/clear-pending` 清空队列中的 1 条待确认项（HTTP 200，`cleared: 1`，不写冷却）——这会释放 `660f` 簇的 `pendingFingerprints` 并自动触发 `triggerReevaluation('queue-cleared')`（`skill-discovery/host.ts:356`）。然后在 Node 侧以 5 ms 间隔紧轮询磁盘 `state.json` 的 `dailyRunsUsed`：当观察到它从 **`4` 变为 `5`**（`consumeDailyQuota` 在 `followup` 发起前的最后一次落盘）的瞬间，立即通过 CDP 点击该已挂载的 UI 勾选框关闭开关。

实测时间链（`phase-e-item6-facts.json` → `toggleOffInFlightCancel`）：

| 指标 | 实测值 | 判定/解释 |
| --- | --- | --- |
| `dailyRunsBeforeSlot` → 触发后 | `4` → **`5`**（`quotaIncrementObserved: true`） | 配额在模型 `followup` 前落盘扣减 |
| 配额磁盘落盘 → UI 关闭点击发出间隔 | **`1 ms`**（`reactionLagFromQuotaDiskToClickSentMs: 1`） | 在模型响应尚未返回时即发出关闭（`slotDirAtQuota` 已存在） |
| UI 勾选框点击前状态 | `wasChecked: true`，点击后变为未勾选（见截图 07） | 真实 Settings 开关 handler 路径（非伪造内部状态） |
| 槽会话 `turn/start` → `turn/end` 间隔（会话日志 `time` 字段） | `1798492152579` → `1798492152606` = **27 ms** | 从日志本身读取到的真实回合起止时间 |
| 槽会话 `turn/end` 终止原因（`zstd -dc` 在 `finally` 删除日志前抢采） | `reason: {"kind":"aborted","reason":{"kind":"hook","reason":"skill-discovery-disabled"}}` | **铁证：取消原因为 `skill-discovery-disabled` 热开关关闭**，非用户停止或超时 |
| 从 UI 点击到槽会话日志目录被 `finally` 定向 `rm` 清理完成 | **`58 ms`**（`clickToSlotSessionDirRemovedMs: 58`） | 对比 90,000 ms（90 s）墙钟硬预算：**在途归纳 58 ms 内完成取消与目录回收**，远非等超时 |
| 点击到 `huaanwork-settings.json` 磁盘写入 `skill_discovery_enabled: false` | **`28 ms`** | 设置落盘即时 |
| 点击到 `list.enabled === false` 且 `osObserverStatus.state === 'disabled'`（经 HTTP API） | **`36 ms`** | 状态条/API 快速收敛 |
| 取消后 3 s 稳定期队列候选数 | **`0`**（`itemsInQueueImmediatelyAfterCancelSettle: 0`，`itemsInListNow: []`） | 在途槽未在取消前后发出任何 `propose` 候选落盘；`dailyRunsUsed` 保持 `5` 不再增长 |
| 正式技能与本地状态不受关闭影响 | 3 个 `SKILL.md` SHA-256 与关闭前完全一致（`formalSkillsMdUnchanged: true`），`skill-local-state.json` SHA-256 完全不变（`skillLocalStateUnchanged: true`） | 与开关文案「已保存技能与已有候选不受影响」一致 |

截图 `07-settings-discovery-off.png`（SHA-256 `9783ae519ca2d4a1628a2acc0079fb4748108fd7499dc250ce8a36f8c047702e`）已目视核对：勾选框变为未勾选，底部状态文本 `已关闭自动发现可复用技能（已保存技能与已有候选不受影响）`，`重置已忽略模式（当前已忽略 0 项）` 与 `待确认候选 0 项`。槽目录 `<DSH_HOME>/sessions/--tmp-huaanwork-skill-discovery-accept.49646N-profiles-desktop-workspace-skill-discovery--/huaanwork-skill-discovery-slot` 在取消后已被定向删除（退出清理前 `<DSH_HOME>/sessions/` 下只剩 2 个正常用户工作区目录，无 slot 目录残留）。

#### B. OS 观察进程停机时间实测（外部单调时钟轮询真实 PID 消失，而非只信内部 promise）

方法：从 `mainPid` 直接子进程中用 `lsof` 找到映射了 `uiohook-napi.node` 的真实 OS worker PID；点击真实 UI 勾选框（`.click()`）的同时在 Node 外部用 `process.hrtime.bigint()` 单调时钟 + 1 ms 间隔 `process.kill(pid, 0)`（ESRCH 判定内核已回收该 PID）+ 读取磁盘 settings 文件计时。共测得 3 组真实 worker 样本：

| 样本 | worker 状态（卡死或未卡死） | 自 UI 点击至 settings 落盘 `false` | 自 settings 落盘至真实 OS PID 消失 | 自 UI 点击至真实 OS PID 消失 | 至 API 报告 `disabled` | 停机后 3 s 未复活 | ≤150 ms 判定 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 轮次 1：PID `36527` | **卡死**（hook 线程已因早先 keydown 阻塞在 `dispatch_sync_f`） | `3.22 ms` | `155.74 ms` | **`158.96 ms`** | `163.21 ms` | 是 | **卡死态真实 PID 消失 158.96 ms，超 150 ms 8.96 ms**（见下方机制解释） |
| 轮次 2：PID `38053`（热开新 fork） | 正常未卡死（自 fork 后未见过 `keydown`） | `2.45 ms` | `3.67 ms` | **`6.12 ms`** | `8.91 ms` | 是 | **PASS（6.12 ms ≪ 150 ms）** |
| Item 6 在途取消：PID `40523` | 正常未卡死 | — | — | **`28 ms`** | 并发在 `36 ms` 时 API 已报 `disabled` | 是 | **PASS（28 ms ≪ 150 ms）** |

诚实计时解释（不掩盖卡死样本）：

- 对未卡死的 OS worker，`{type:'stop'}` 消息触发 worker 执行 `stopFn()` 与 `process.exit(0)` 干净退出：从点击到真实 PID 被内核回收仅 **6.12 ms / 28 ms**，远在 **150 ms** 预算内（`≤150 ms OS 进程停机` 在正常路径 PASS）。
- 对已被 OS-B 卡死 hook 线程的 worker，`uIOhook.stop()` 在 `uv_thread_join` 永久阻塞，`process.exit(0)` 走不到；`supervisor.stopCurrentWorker` 的 150 ms 定时器（`supervisor.ts:171-175`）调用 `target.kill()`（`utilityProcess.kill` = SIGKILL）后**立即执行 `done()` resolve，不等待子进程真实退出**。因此 supervisor 的内部 `stop()` promise 在 ~150 ms 时 resolve（预算名义内），但从外部实测**真实 OS 进程消失并被回收**是在点击后 **158.96 ms**（自 settings 落盘 `155.74 ms`），即 SIGKILL 发出后内核退出/回收还需约 5–9 ms。记录这一差异供后续修复裁决（例如预算应从 `kill` 后真实 `exit` 计，或调整预算余量），但不篡改我们的测量方式去迎合数字。关闭后 3 秒三次检查均无 worker 重生（crash 计数器与 listener 已在停机前摘除）。

### 8.2 关闭后不再产生新候选（非空正对照证明用户回合与工具照常执行）

在 `skill_discovery_enabled === false` 保持期间，通过 `session.send` 在 **2 个新建根会话**中各发送 1 个真实用户任务（要求用 `write` 在合成工作目录创建 `disabled-check-1.md` / `disabled-check-2.md` 并 `read` 读取确认）：

- 两个回合的会话日志（`zstd -dc` 读取 `session.v4.jsonl.zstd`）都含 `turn/end` 且 `reason.kind` 为 **`completed`**（`turnEndedCompletedInLog: true`）。
- 两个文件在合成工作区**真实生成在磁盘上**，内容分别为 `disabled-turn-1-ok\n` 与 `disabled-turn-2-ok\n`（证明模型与文件工具真的跑了，绝非「没发消息所以没候选」的空洞测试）。
- 采集与候选对比（运行前 → 两回合完成并再稳定 4 s 后）：
  - `observations.json` 中已记录单位数 **`9 → 9`** 不变，文件 **SHA-256 完全不变**（`observationsFileUnchangedWhileDisabled: true`）——关闭期间采集器连新观察单位都不记（`collector.ts` 在 `!deps.isEnabled()` 时直接早退）。
  - 待确认候选 `list` 仍为 **`[]`**（0 条新候选）；`dailyRunsUsed` 仍为 **`5`**（未启动任何后台槽）。

### 8.3 已有正式技能在关闭后仍正常可用

关闭开关状态下实测：

- `mine/list` 启用状态完全不变：`meeting-minutes-summary.enabled === true`，`meeting-minutes-digest.enabled === false`，`edited-minutes-playbook.enabled === false`；3 个 `SKILL.md` 的 SHA-256 与开关操作前逐字节一致。
- `GET /huaanwork/skill/invocable/list` 名称数组仍为 `["explore", "meeting-minutes-summary", "test-fix"]`（已启用技能仍可被调用，未启用技能仍未混入）。
- 真实 UI `/` 菜单复核：打开 composer 输入 `/meeting-minutes-summary`，`.slash-menu[role="listbox"]` 正常弹出且 `.slash-item-name` 包含 **`/meeting-minutes-summary`**（`slashWhileOff.menuPresent: true`）。截图 `07b-slash-skill-works-discovery-off.png`（238,697 B，SHA-256 `0e2b943b87a514fd201a44a1df787a8955944d3a15c4cbe4c8808513996366c4`）已目视核对菜单项与来源标签 `我的技能`；侧栏 `技能中心` 行同时无角标（队列 0 条，已裁剪局部放大确认无残留角标）。

### 8.4 真实 `Cmd+Q` 退出耗时（≤1 s 预算，`PASS`）

> **2026-12-29 复验入口（Task 13C）**：修复后真实 HID `Cmd+Q` ≤1 s 与零残留复验见 **§15.4.1 C.6**。

测量方法：用 koffi 调用 `CGEventCreateKeyboardEvent` / `CGEventSetFlags` / `CGEventPost(kCGHIDEventTap)` 注入一次真实 HID 级 `Cmd+Q`（硬件键码 `12` = Q + Command 修饰键 `55`），从事件注入前的 `process.hrtime.bigint()` 时刻计到主进程 PID 被 `kill(pid,0)` 判定不存在（ESRCH）的毫秒数；并继续计时到 `ps` 中匹配该隔离 `--user-data-dir` 的**全部子进程（Host、GPU、Network、renderer 等）清零**。发送前严格核验目标 App 在系统级处于前台：

- **Dev 实例（规格顺序：先关闭开关 → 再测 `Cmd+Q`）**：主 PID `40499`。发送前 `AXFrontmost` 与 `AXRaise` 均成功（错误码 0），`CGWindowList` 最前层窗口属于 `40499`，且 Apple 自带 `lsappinfo front` / `lsappinfo info` 明确输出 `"Electron" … (in front)`、`bundleID="com.github.Electron"`、`pid = 40499`。
  - 主进程退出耗时：**`159.95 ms`**（≤1,000 ms，预算内）。
  - 从 `Cmd+Q` 到**全部子进程/残留进程清零**：主进程退出后 **30.37 ms**，合计 **`190.32 ms`**（`leftoverProcessesMatchingUserDataAfterQuit` 为空串 `""`）。
  - 退出后磁盘一致性：`state.json` 正常解析（`dailyRunsUsed: 5`）；`observations.json` 存在且正常解析（`9` 条单位，无截断损坏）；3 个 `SKILL.md` 的 SHA-256 与关闭开关前完全一致；`userData/logs/dsh-2026-12-29.log` 最后一行记录 **`dsh-plugin-desktop: Host supervisor final dispose complete`**（真实 Cordis 树完成清理后再 `app.exit(0)`）。
- **无签名 `package:dir` `.app` 实例（`permission-required`、无全局钩子时，连续 3 次启动各自测一次真实 `Cmd+Q`）**：

| 启动次序 | 主 PID | 发送前前台核验 | `Cmd+Q` → 主进程退出 | 退出后匹配隔离 `userData` 的残留进程 |
| --- | --- | --- | --- | --- |
| 第 1 次 | `38230` | `isFrontBeforeQuit: true`（前台窗口 owner = `HuaAnWork`） | **`185.14 ms`** | `""`（0 个） |
| 第 2 次 | `38601` | 由 `open -n` 激活在前台 | **`134.82 ms`** | `""`（0 个） |
| 第 3 次（含真实模型回合后退出） | `38873` | `frontBeforeQuit = {pid: 38873, owner: "HuaAnWork"}` | **`162.86 ms`** | `""`（0 个） |

- 参考对照（原生菜单 `退出 HuaAnWork` `AXPress` 走同一 `app.quit()` → `before-quit` → `requestQuit(0)` 路径）：两次分别测得主进程 **212.54 ms**（全进程清零 242.79 ms）与 **69.79 ms**（全进程清零 100.14 ms）。
- 小结：所有测得的真实优雅退出主进程耗时为 **69.79–212.54 ms**，全进程清零为 **100.14–242.79 ms**，全部远在 **1 s（1,000 ms）** 预算内，且零残留进程、退出后 JSON 与正式文件完好。

### 8.5 无签名打包烟测：Universal、`x64ArchFiles`、closure、licenses、entitlements/plist（`PASS` 部分与 `BLOCKED` 子项）

> **2026-12-29 复验入口（Task 13C）**：新一轮 `package:dir` + `dist:mac-smoke` 与 patched `uiohook-napi` 物理核验见 **§15.3**。

全程只执行 workspace 本地命令，未运行根 `build` 或 `market:prepare`，也未做任何签名或公证写入。

#### 1) `corepack yarn workspace dsh-plugin-huaanwork package:dir`（真实无签名目录打包）

- 命令与耗时：exit **`0`**，墙钟耗时 **`39.638 s`**（UTC `2026-12-28T20:10:15Z` → `20:10:55Z`）。流程为 workspace `yarn run build` → `yarn run prepare:electron-native`（`prepare-fs-ext.ts` 在隔离临时目录用 `node-gyp` 针对 Electron `44.0.0` 头文件编译 `fs-ext 2.1.1` `darwin-arm64` ABI `149` 并拷入 `node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node`；安装目录自身的 `build/Release/fs_ext.node` 保留但不入包）→ `node scripts/package-dir.mjs`。
- `package-dir.mjs` 传给 electron-builder 的参数实测包含：`--dir`、`--publish never`、`--config.forceCodeSigning=false`、`--config.mac.identity=null`、`--config.mac.notarize=false`、`--config.electronDist=<node_modules/electron/dist>`，环境剥离签名密钥并置 `CSC_IDENTITY_AUTO_DISCOVERY=false`。
- electron-builder 日志关键行（原文留存于 `/tmp/skill-discovery-t13-logs/package-dir.log`）：
  - `Prepared fs-ext 2.1.1 for Electron 44.0.0 (darwin-arm64, ABI 149): …/node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node`
  - `• packaging platform=darwin arch=arm64 electron=44.0.0 appOutDir=dist/mac-arm64`（`asar: false`）
  - `dsh-plugin-desktop: packaged runtime inventory: 30617 files/917621031 bytes; …` —— `afterPack`（`package.json:482` → `./scripts/verify-packaged-runtime.ts`，含 runtime 库存校验与 `MACOS_UNIVERSAL_NATIVE_ENTRIES` / `FORBIDDEN_MACOS_UNIVERSAL_ENTRIES` 检查）真实执行且未抛错（否则 electron-builder 非 0 退出）。
  - `• executing @electron/fuses electronPath=dist/mac-arm64/HuaAnWork.app`
  - `• skipped macOS code signing reason=identity explicitly is set to null`（未签名）

产物路径：`/Users/amonmiao/Downloads/cursor/智能办公平台/HuaAnWork-Desktop/.claude/worktrees/feat+auto-skill-discovery/dsh-plugin-huaanwork/dist/mac-arm64/HuaAnWork.app`。

物理目录核对（直接 `os.walk` / `lipo` / `plutil` 检查这个未挂载、未改动的 `.app` 目录）：

- 物理普通文件总数 **`30,882`** 个，合计 **`1,226,781,875`** B（含框架与 helpers）；因 `asar: false`，应用文件直接位于 `Contents/Resources/app/`。
- `Contents/MacOS/HuaAnWork`：`lipo -info` = `arm64` 单架构可执行文件。
- `Contents/Resources/app` 下关键文件实测存在性与 `lipo` 架构：
  - `node_modules/uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node`：存在，`84,320` B，`arm64`。
  - `node_modules/uiohook-napi/prebuilds/darwin-x64/uiohook-napi.node`：存在，`58,936` B，`x86_64` —— **`x64ArchFiles` 在 arm64 包里成功保留了 x64 原生 hook 文件，不被错并进 fat 也不被剔除**。
  - `node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node`：存在，`62,312` B，`arm64`（Electron ABI 149 预编译件，非 Node ABI 件）。
  - `node_modules/fs-ext/build/Release/fs_ext.node`：**ABSENT**（不在包内，不遮蔽预编译对）。
  - `lib/os-observer/os-observer-worker.js`：存在，`14,730` B（打包 worker 入口路径 `worker-paths.ts` 指向它）。
- `x64ArchFiles`（`package.json:538`）抽样覆盖全部 brace 组的代表性文件核对（每组抽查文件在 `.app` 内均存在）：
  - `@deepseek-ai/node-addon-system-darwin-*`（arm64 + x64 `system.node` 2/2）、`node-pty/prebuilds/darwin-*`（2/2）、`fs-ext/prebuilds/darwin-*`（arm64 Electron prebuild 存在，且 arm64 包无需 `darwin-x64` fs-ext 入包的判定由 `afterPack` 清单规则核验）、`node-addon-require-builtin-darwin-*`（2/2）、`@vscode/ripgrep-darwin-*`（2/2）、`@img/sharp-darwin-*` 组样例、`@koromix/koffi-darwin-*`（2/2）、`@dataiku/uv-darwin-*`（2/2）、`uiohook-napi/prebuilds/darwin-*`（2/2）。此外 `verify-packaged-runtime.ts` 在每次 `afterPack` 已对全量清单强制核验通过（见 Universal 构建三次全过的同一钩子和 §8.5 第 2 项挂载 DMG 的 24 项全量 `lipo` 验证）。

#### 2) Universal 无签名官方烟测 `corepack yarn workspace dsh-plugin-huaanwork dist:mac-smoke`（`PASS`）

- 命令：`corepack yarn workspace dsh-plugin-huaanwork dist:mac-smoke`（调用 `scripts/package-mac.ts`，不带跳过预检环境变量，完整跑了官方 `check:mac-package` 前置门禁）。
- 结果：exit **`0`**，总墙钟耗时 **`791.367 s`**（13 分 11 秒，UTC `2026-12-28T20:11:38Z` → `20:24:49Z`）。其中大部分时间消耗在 `check:mac-package` 全量 vitest 包契约测试、两个单架构临时包的 `afterPack` 清单遍历与 `@electron/universal` 对两套约 30,878 文件目录（含 LibreOffice）的合并上；本机 `dist/mac-smoke` 完成后临时 `*-temp` 目录已由 electron-builder 自动清理。
- 预检与原生准备：
  - 内部依次运行 `corepack yarn workspace dsh-plugin-huaanwork check:mac-package`（含 `dsh-community-market` workspace build、workspace `build`、包相关 vitest 规格（含 `mac-entitlements.spec.ts`、`mac-universal.spec.ts`、`package.spec.ts` 等）与 `verify:closure`），exit 0。
  - `prepareFsExtForElectron({arch:'arm64'})` 与 `({arch:'x64'})` 均成功生成 Electron `44.0.0` ABI `149` 的 `fs-ext` 预编译文件；`prepareInstalledMacUniversalRuntime` 确认全部 24 项原生文件在源树存在并修复执行位。
- electron-builder `--mac dmg --universal` 日志关键行：
  - 三次独立 `afterPack` `dsh-plugin-desktop: packaged runtime inventory` 均打印并通过：x64 临时树 `30618 files/917661567 bytes`、arm64 临时树 `30618 files/917661567 bytes`、合并后 universal 树 `30618 files/917640285 bytes`（`lipo` 合并薄切片为 fat 后体积合理变化）。
  - `• executing @electron/fuses electronPath=dist/mac-smoke/mac-universal/HuaAnWork.app`
  - `• skipped macOS application code signing reason=, see https://electron.build/code-signing CSC_IDENTITY_AUTO_DISCOVERY=false` —— **Universal App 完全未做 Developer ID 签名**。
- 官方 `scripts/verify-mac-smoke.ts` 实跑输出（日志尾部）：
  - 用 `hdiutil attach <dmg> -mountpoint <私有临时目录> -nobrowse -readonly` 只读挂载（`/dev/disk4`、`/dev/disk4s1` Apple_HFS）；
  - `Info.plist` `plutil -lint` 返回 `OK`；
  - 对主可执行文件执行 `lipo -verify_arch x86_64` 与 `lipo -verify_arch arm64` 全过；
  - 对 `MACOS_UNIVERSAL_NATIVE_ENTRIES` **全部 24 个条目**（含 `uiohook-napi` `darwin-arm64` 与 `darwin-x64` 两份 prebuild、`fs-ext` `darwin-arm64`/`darwin-x64` 两份 `electron.abi149.node`、node-pty、koffi、sharp/libvips、uv、ripgrep 等）逐一检查存在、非空、可执行位（`spawn-helper`）并运行 `lipo -verify_arch <对应 arch>` —— **全部通过，未报缺失或架构不符**；
  - `hdiutil detach` 干净卸载（`"disk4" ejected.`），挂载点目录清理，最终打印 `macOS DMG smoke verification passed: …/HuaAnWork-1.0.7-universal.dmg`。
- 额外独立物理核对（在未挂载的 `dist/mac-smoke/mac-universal/HuaAnWork.app` 上直接跑 `lipo -info`）：
  - 主可执行文件：`Architectures in the fat file: …/Contents/MacOS/HuaAnWork are: x86_64 arm64`（**真实 Universal fat 二进制**）。
  - `node_modules/uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node`：thin `arm64`；`…/darwin-x64/uiohook-napi.node`：thin `x86_64`（两份均物理在包内，架构各自正确）。
  - `node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node`：thin `arm64`；`darwin-x64/electron.abi149.node`：thin `x86_64`；`fs-ext/build/Release/fs_ext.node`：ABSENT。
  - Universal App `codesign -dv`：`Format=app bundle with Mach-O universal (x86_64 arm64)`，`TeamIdentifier=not set`（无签名身份）。

产物路径与哈希：

- Universal DMG：`<worktree>/dsh-plugin-huaanwork/dist/mac-smoke/HuaAnWork-1.0.7-universal.dmg`，大小 **`535,394,425`** B，SHA-256 **`fdead741a7a91b3f54cd5f2adb004109fa00d0e9c92f426b631eb068faf6bc0e`**。
- Universal 目录形态 `.app`：`<worktree>/dsh-plugin-huaanwork/dist/mac-smoke/mac-universal/HuaAnWork.app`（保留在本机 gitignored `dist/` 中供复核）。

#### 3) `verify:closure` 与 `verify:licenses`（独立重跑两次均 PASS）

在打包前和打包完成后分别独立执行（另外在 `check:mac-package` 内还执行过一次 closure）：

- `corepack yarn workspace dsh-plugin-huaanwork verify:closure`：
  - exit **`0`**，首跑耗时 **`665 ms`**；`node --test scripts/runtime-closure.spec.mjs` TAP `tests 4 / pass 4 / fail 0`；随后输出 `verify-runtime-closure: 316 first-party nodes form a closed reachable runtime graph.`。打包后重跑 exit `0`，同样 316 节点闭合。
- `corepack yarn workspace dsh-plugin-huaanwork verify:licenses`：
  - exit **`0`**，首跑耗时 **`934 ms`**；`node --test scripts/verify-licenses.spec.mjs` TAP `tests 5 / pass 5 / fail 0`（含真实仓库 notices 一致性校验）；随后输出 `verify-licenses: 707 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later); notices verified`。打包后重跑 exit `0`、相同计数。
  - 注意：这里输出的「2 个 notice-required `LGPL-3.0-or-later`」指的是 `THIRD_PARTY_NOTICES.md:360-361` 的 `@img/sharp-libvips-darwin-arm64` 与 `@img/sharp-libvips-darwin-x64` 两个包，**不包含**静态内嵌进 `uiohook-napi.node` 的 `libuiohook`——这正是下一节 §11 合规复核的重点。

#### 4) `Info.plist` usage 文案键、entitlements 配置与 unsigned 实际嵌入状态

- `Info.plist`（`package.json:522-523` 的 `mac.extendInfo` 已物理写入两个 `.app`）：
  - `NSAccessibilityUsageDescription` = `HuaAnWork uses Accessibility to observe cross-app window switches and action patterns for local skill discovery.`（`plutil -extract … raw` 实测存在）。
  - `NSInputMonitoringUsageDescription` = `HuaAnWork uses Input Monitoring to observe global keyboard and mouse action patterns for local skill discovery.`（`plutil -extract … raw` 实测存在）。
- entitlements 配置（`package.json:530-531` 与 `build/macos-entitlements.plist`）：`entitlements` 与 `entitlementsInherit` 均指向 `build/macos-entitlements.plist`，内容 4 键为 `com.apple.security.cs.allow-jit=true`、`allow-unsigned-executable-memory=true`、`disable-library-validation=true`、`com.apple.security.device.audio-input=true`；`tests/mac-entitlements.spec.ts` 契约测试已在 `check:mac-package` 内通过。
- **无签名二进制实际嵌入 entitlements 与签名状态（`BLOCKED` 签名子项证据）**：
  - 对 `dist/mac-arm64/HuaAnWork.app/Contents/MacOS/HuaAnWork` 与 Universal 主可执行文件分别执行 `codesign -d --entitlements - <exe>`：**stdout 均为 0 字节（空）**——无签名构建未向二进制签名槽嵌入任何 entitlements。
  - `codesign -dv --verbose=2` 实测：`Identifier=app.huaanwork.desktop`，`Signature=adhoc`（arm64/universal Mach-O 链接器层面的 ad-hoc 签名标记 `CodeDirectory … flags=0x2(adhoc)`），`TeamIdentifier=not set`，无 Developer ID `Authority` 证书链；electron-builder 日志明确 `skipped macOS code signing` / `skipped macOS application code signing`。
  - 因此只能核验「配置正确 + 无签名包结构正确」，**不能核验签名后 entitlements 是否保留完整，更不能核验签名+公证包在干净系统的 TCC 授权列表呈现**——归入 §9.2 显式 `BLOCKED`。

---

## 9. 强制跨平台与签名发布门禁（两项均显式 `BLOCKED`，不可省略或伪称已过）

### 9.1 Windows 实机门禁 — `BLOCKED`

- **状态：`BLOCKED`（发布验收门禁，未完成）**。本机为 macOS 27.0.1（arm64），无可用 Windows 机器或 Windows VM；遵守仓库规则「Never claim cross-machine acceptance passed」。本轮未在 Windows 上运行任何代码、未运行 Windows 安装包。
- 以下规格要求的 Windows 实机核验子项**全部未执行，保持 `BLOCKED`**：
  1. **首次披露前零全局钩子**：Windows 首次启动时 `os_observer_disclosure_acked === false` 的状态必须保持 `disclosure-required`，确认前绝不 fork OS 观察进程/加载 `uiohook-napi`（macOS 上无此披露分支，属设计差异而非已验证）。「设置 → 权限」与「我的技能」的非阻塞披露卡四要点文案、「暂不开启」仅本地折叠且保持应用内监测、再从「设置 → 权限」或状态条重开触发 `ack-os-disclosure` 的 Windows 真机端到端迁移均未在 Windows 实测（jsdom 单测覆盖不升级为真机 PASS）。
  2. **确认后钩子运行**：在 Windows 上点击「开启系统级监测」完成 ack 落盘（`os_observer_disclosure_acked: true`）后，`uiohook-napi` win32-x64 钩子真正启动、跨应用重复操作生成 `os-activity` 候选以及后续开关/权限状态收敛，均未实测。
  3. **UIPI 管理员提权窗口静默跳过**：真实以管理员身份运行的高完整性目标窗口（UIPI 保护）下，Win32 `OpenProcess(PROCESS_QUERY_INFORMATION)` / `GetWindowTextW` 返回失败并走 `uipi-skipped` 静默丢弃、不弹 UAC、不泄露进程名、不影响普通权限应用监测，均未在 Windows 真机验证。macOS UI 上出现的 `管理员提权窗口受 UIPI 限制自动跳过…` 只是界面字符串（见 O-1），**不是** UIPI 行为证据。
  4. **Windows 安装包验证**：NSIS 安装包构建、`win-unpacked`、安装/升级/卸载流程、首次启动披露交互、`uiohook-napi` Windows 原生二进制与 `asar`/files 配置在 Windows 安装目录的完整性均未验证（`package:dir` 与 `dist:mac-smoke` 只构建 macOS 目标）。
- 解锁条件：提供 Windows 实机或受控 Windows 测试机，按本文件相同隔离纪律（隔离 `DSH_HOME`、独立 `userData`、合成输入）重跑上述 4 项并留存 PID/磁盘证据。

### 9.2 macOS 签名与公证干净系统 TCC 门禁 — `BLOCKED`

- **状态：`BLOCKED`（发布验收门禁，未完成）**。本轮严格按任务要求只运行**无签名** `package:dir` 与**无签名、未公证** `dist:mac-smoke`：electron-builder 日志明确 `skipped macOS code signing` / `CSC_IDENTITY_AUTO_DISCOVERY=false`，`codesign -dv` 实测 `TeamIdentifier=not set`（只有 Mach-O 链接器自带 ad-hoc `flags=0x2` 标记），从未向 Apple 公证服务提交产物，也未对产物手动补签 Developer ID。因此下述签名/公证特有行为均**未验证**：
  1. **签名后 entitlements 实嵌与 hardened runtime 兼容性**：`codesign -d --entitlements -` 对本轮 `.app` 主可执行文件返回 **0 字节**（未嵌入任何签名 entitlements）。尚未验证正式签名后 `build/macos-entitlements.plist` 的 4 项权限是否完整嵌入主程序与各 Helper、以及 hardened runtime 下 `uiohook-napi.node` / `koffi` FFI / `utilityProcess.fork` 是否受额外限制。
  2. **干净系统上 TCC 授权列表呈现与授权体验**：未在**无既有 TCC 记录、非继承父终端权限**的干净 macOS 系统（或全新测试账户/全新机器）上验证签名+公证 `.app` 启动后，「辅助功能」授权列表与「输入监控」（Input Monitoring / `ListenEvent`）列表中的名称、图标、开关项出现时机、勾选授权后是否需要重启、`isTrustedAccessibilityClient` 与 `CGPreflightListenEventAccess` 翻转、授权后跨应用 `os-activity` 捕获，以及撤销授权后的降级表现。特别注意：本产品 `probeOsPermissions` 采用纯被动 preflight（不主动弹系统权限申请框），`前往系统设置授权` 按钮只打开 System Settings 对应页面——因此用户能否在列表中看到并正确找到该 App 高度依赖正式签名包的代码身份（Designated Requirement）与 `Info.plist` 描述在真实干净系统的表现，必须在签名+公证产物上实测，绝不能用本轮「继承终端 TCC 的 dev Electron」或「未签名的 LaunchServices `.app`」替代。
  3. **TCC 身份稳定性**：正式签名包重装/升级（版本迭代、cdhash 或 Team ID 签名变更）后既有 TCC 授权是否继续有效、dev 与 release bundle id（同为 `app.huaanwork.desktop`）之间是否互相干扰，均未实测。本轮无签名 `.app` 与未签名 dev Electron 的 TCC 表现也已证明二者差异很大（前者 LaunchServices 下 `permission-required`，后者继承终端下 `active`）。
  4. **是否保留 `NSInputMonitoringUsageDescription` 的最终裁决（未决，`BLOCKED` 到签名实测后）**：
     - 已核实事实：当前 `package.json:523` 已配置且物理写入 `.app` `Info.plist`：`NSInputMonitoringUsageDescription` = `HuaAnWork uses Input Monitoring to observe global keyboard and mouse action patterns for local skill discovery.`；`package.json:522` 同样含 `NSAccessibilityUsageDescription`。底层 `libuiohook` 在 macOS 用 `CGEventTapCreate` 监听全局键盘与指针事件，属于 Input Monitoring（`ListenEvent`）范畴；而 `foreground-window.ts` 读取焦点窗口 `AXTitle` 依赖 Accessibility。因此两个权限在机制上均有用途。
     - 但任务要求包含「决定是否需保留 `NSInputMonitoringUsageDescription`」的干净系统实测裁决。由于未在签名+公证干净系统上实测 macOS 27 实际把该二进制请求归入「输入监控」列表还是「辅助功能」列表、两个权限各自是否是必要充分条件（比如只授输入监控不授辅助功能时 `foreground-window` 是否仍返回 `unavailable`，或反之），以及 `NSInputMonitoringUsageDescription` 文案在实际系统弹窗/列表提示中的显示效果，本报告**不越权作保留或删除的最终裁决**；明确保持该门禁为 `BLOCKED`，待签名公证产物与 OS-A/OS-B 修复后的干净系统走查一并定案。

---

## 10. 非阻塞观察与附带实测记录（不影响上面 PASS 子项已给出的真实证据，但供 owner 裁决）

- **O-1（macOS UI 混入 Windows UAC/UIPI 文案，轻量文案缺陷）**：在 macOS `osObserverStatus.state === 'active'` 时：
  - 「我的技能」常驻条显示 `管理员提权窗口受 UIPI 限制自动跳过`（见截图 `04d`、`05b` 背景常驻条）；
  - 「设置 → 权限」OS 框下方显示 `管理员提权窗口受 UIPI 限制自动跳过（普通权限即可运行，不弹 UAC）。`（见截图 `05b` 目视核对）。
  代码位置 `SkillsView.tsx` 与 `Settings.tsx` 的条件是 `osDisclosureAcked || state === 'active'`（未叠加 `platform === 'win32'` 判断），而 `UIPI`/`UAC` 是 Windows 概念，macOS 用户看到这条文案不准确。不影响勾选开关与停机功能本身，建议下一 UI 小修波次按平台收窄条件。
- **O-2（`已忽略 N 项` 只统计永久抑制，dismiss 14 天冷却在 UI 计数中不可见）**：已在 §5 按代码口径说明：`暂不保存`（dismiss）写 14 天 `cooldowns`，但 `suppressedCount` 只返回 `suppressedFingerprints.length`（`suggestion-store.ts:493-500`），因此点「暂不保存」后「我的技能」与「设置 → 权限」仍显示 `已忽略 0 项`（磁盘 `state.json.cooldowns` 确实有冷却且跨重启真实生效）。若产品文案希望「已忽略」涵盖冷却期模式，需要 owner 裁决改计数口径还是改按钮/说明文案；本报告如实记录现状，不把计数 0 写成「没有冷却」。
- **O-3（候选被接受后，同一簇可立即再次归纳出近似新候选，多消耗日配额）**：实测第 3 次归纳产出 C2 `meeting-minutes-summary`（`patternFingerprint = main-session:660f3c83e4a855ad`）。C2 在 6.1 被用户「确认保存至本地」接受后：
  - 暂存 `items/<C2>.json` 被删除 → `pendingFingerprints` 不再含该簇；
  - `findEligibleClusters`（`index-store.ts:528-587`）对「已提交」的唯一排除是 `existingSkills` 的 `${name} ${description}` 提取 token 与簇代表 `intentTokens` 的 Jaccard `≥0.65` 过滤，**没有记录「本簇已被确认/已提交过」的冷却或已提交 `clusterId` 标记**；
  - 实测保存后同一 `clusterId`（`660f`）再次 eligible 并触发第 4 次真实模型归纳（`dailyRunsUsed` 3→4），产出近似但名称不同的新候选 `meeting-minutes-file-workflow`（39 行，`patternFingerprint` 与 C2 完全相同，见 `06c` 截图下半部露出的这张卡）。因为原始提示 `intentTokens` 含大量「write/raw-meeting.md/read/不要创建技能」等工具与约束 token，而已存技能 `name+description` 较短，Jaccard 未到 `0.65`。
  - 影响：用户刚确认保存一类模式后可能很快又收到同类模式的另一条建议，并多消耗一次 `5/day` 的归纳配额（有 5 次/日硬上限与 `pendingCount < 10` 队列上限兜底，不会无限循环）。建议后续裁决是否为已提交簇记录 `clusterId` 提交冷却/抑制，或改用 `SKILL.md` 全文/示例标题相似度过滤。
- **O-4（后台归纳槽会话的自动标题与投影缓存收尾告警噪音）**：后台运行日志（`userData/logs/host/dsh-2026-12-29.log`）观察到 2 条非致命 `[W]` 警告：
  1. `2026-12-29 04:50:10.456 [W] [session-title-service] session "huaanwork-skill-discovery-slot": automatic title generation failed: Error: 模型只返回了思考，没有调用工具，也没有给出结果。` —— 说明内部固定的 `huaanwork-skill-discovery-slot` 会话未被排除自动标题生成，额外向模型端点发了一次标题生成请求（多一次外部模型调用；该请求本身失败但主归纳流程未中断，随后第 1 次候选正常落盘）。
  2. `2026-12-29 04:50:26.827 [W] [session-projection-cache] session projection cache: turn/end write for "huaanwork-skill-discovery-slot" failed (cache stays stale): SessionHandleClosedError: session "huaanwork-skill-discovery-slot": flush on a closed handle` —— 槽 turn 结束句柄关闭后投影缓存 flush 撞已关闭 handle；该会话目录按 `runner` `finally` 定向 `rm` 正常清理，无用户会话文件受影响（采集器明确排除 `huaanwork-skill-discovery-*` 槽会话进入正式观察）。
- **O-5（中文本地化应用名的 `appId` 归一坍缩，代码推导记录）**：`os-observer-worker.ts` 直接把 AX 读到的应用标题（如中文系统下的 `文本编辑`）作为 `win.appName` 传给 `appId`；sanitizer 将 `appId` 经 `replace(/[^a-z0-9._-]+/g, '-')` 后再 trim `-`，纯中文名称会变成空串并回退成字面量 `'app'`（`sanitizer.ts` `push`）。代码上可推导：若两个不同的纯中文本地化应用窗口都被归一成 `appId === 'app'`，则 `collector` 中按 `appId` 计算的 `distinctApps.size >= 2` 跨应用判据对这两个应用失效（只剩 `os:` 语义族判据）。本轮因 OS-A/OS-B 阻断尚未能在磁盘 episode 上实测中文双应用 episode，此项明确标注为**源码静态推导**而非真机观测结论，供修 OS-A/OS-B 时一并核对（例如优先取 `NSRunningApplication.bundleIdentifier` 作为稳定 `appId`）。

---

## 11. 发版合规复核：`uiohook-napi` 静态链接 `libuiohook`（`LGPL-3.0-or-later`）

> 本节为按任务要求记录的代码与打包产物实测合规复核记录（工程合规检查记录，非法律意见书）；**本轮没有修改生成器，也没有手改 `THIRD_PARTY_NOTICES.md`**。结论先行：**`uiohook-napi` 的 npm `MIT` manifest 与生成的 MIT-only notices 不能解除静态链接 `libuiohook`（`LGPL-3.0-or-later`）的发版义务；`verify:licenses` 绿灯不等于 LGPL 义务已满足。**

### 11.1 npm 包装层声明 MIT vs 二进制内静态链接 LGPL `libuiohook` 的实测证据

1. **npm manifest 声明**：`node_modules/uiohook-napi/package.json`（版本 `1.5.5`）写明 `"license": "MIT"`，`main` 为 `dist/index.js`；包根 `LICENSE` 文件大小 `1,073` B，为 `uiohook-napi` 的 MIT 许可证文本。其 `files` 字段打包发布：`dist`、`binding.gyp`、`libuiohook/src`、`libuiohook/include`、`src/lib`、`prebuilds`。
2. **构建方式是静态库链接而非外部动态库**：
   - `uiohook-napi/binding.gyp`：`uiohook_napi` target 声明 `'dependencies': ['libuiohook']`；`libuiohook` target（`binding.gyp:18`）声明 **`'type': 'static_library'`**，把 `libuiohook/src/logger.c` 与平台源文件（macOS 下 `libuiohook/src/darwin/{input_helper.c, input_hook.c, post_event.c, system_properties.c}`）直接编译成静态库并链接进 `uiohook_napi.node`。
   - 二进制链接与符号实测（对仓库 `node_modules` 里的预编译二进制执行 `otool -L` 和 `nm`）：
     - `prebuilds/darwin-arm64/uiohook-napi.node`：`lipo -info` 为 `arm64`（`84,320` B）。`otool -L` 仅列出系统框架（`IOKit`、`Carbon`、`ApplicationServices`、`AppKit`、`CoreFoundation`、`CoreGraphics`、`CoreServices`）与系统库（`libc++.1.dylib`、`libSystem.B.dylib`、`libobjc.A.dylib`）——**没有任何动态 `libuiohook` 共享库依赖**，所有 libuiohook 代码都被静态吸收进这一个 `.node` 文件。
     - `prebuilds/darwin-x64/uiohook-napi.node`：thin `x86_64`（`58,936` B），同样静态链接。
     - `nm` 在 `.node` 符号表内直接看到 libuiohook 自身的 C 导出/内部函数符号：`_hook_run`、`_hook_stop`、`_hook_enable`、`_hook_create_screen_info`、`_hook_event_proc` 等，以及 napi worker 封装 `_uiohook_worker_start`、`_uiohook_worker_stop`。
3. **`libuiohook` 源码头部的许可证声明（实测原文）**：`node_modules/uiohook-napi/libuiohook/include/uiohook.h` 第 1–17 行（以及 `src/logger.c` 等所有源文件头）写明：
   - `libUIOHook: Cross-platform keyboard and mouse hooking from userland.`
   - `Copyright (C) 2006-2023 Alexander Barker.`
   - `https://github.com/kwhat/libuiohook/`
   - 许可证授权句：`it under the terms of the GNU Lesser General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.` —— 即 **`LGPL-3.0-or-later`**。
   - 实测 `node_modules/uiohook-napi/libuiohook/` 目录下**只有 `include/` 与 `src/` 两个子目录，没有独立的 `LICENSE` / `COPYING` / `COPYING.LESSER` 文件**（上游 `libuiohook` 完整 LGPL/GPL 文本未随 npm 包分发）。

### 11.2 生成 notices 与实际 `.app` 物理内容的核对结果

1. **生成 notices 只把外层包列为 MIT**：
   - `THIRD_PARTY_NOTICES.md:687` 行为 `| uiohook-napi | 1.5.5 | MIT | installed |`；全文**没有 `libuiohook` 条目**，也没有把 `libuiohook` 标为 `LGPL-3.0-or-later` 的归属与许可说明。
   - `verify:licenses` 输出 `707 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later); notices verified`。那 2 个 `notice-required` LGPL 行是 `THIRD_PARTY_NOTICES.md:360-361` 的 `@img/sharp-libvips-darwin-arm64` 与 `@img/sharp-libvips-darwin-x64`。生成器（`scripts/verify-licenses.mjs`）遍历的是 npm 包依赖图并读取各包 `package.json` 的 `license` 字段，**不识别 `uiohook-napi` 包内通过 `binding.gyp` 静态编译进二进制的第三方 C 库 `libuiohook`**，因此 `uiohook-napi` 以 `MIT` 顺利落入 `ALLOWED_LICENSES` 白名单。这证明 **`verify:licenses` PASS 是 npm manifest 层面的检查，不能作为静态链接 LGPL 合规证明**。
2. **macOS `.app` 里根本没有 `THIRD_PARTY_NOTICES.md`（物理实测）**：
   - 对 `dist/mac-arm64/HuaAnWork.app` 全目录树搜索 `THIRD_PARTY_NOTICES.md`：找到 **0** 份（`count=0`）；对 Universal `.app` 同样未包含。
   - 原因：`package.json` 顶层 npm `files`（npm 包 tarball 内容）包含 `THIRD_PARTY_NOTICES.md`，Windows NSIS 也用 `build.nsis.license = THIRD_PARTY_NOTICES.md` 在 Windows 安装器许可页展示它；但 **electron-builder 的 `build.files` 列表不包含 `THIRD_PARTY_NOTICES.md`**，因此 macOS 安装包里的 `.app` 不携带这份 notices 汇总文件（连 `:717` 的 LGPL callout 也一并缺失）。
3. **`:717` 文案所称「license texts ship inside node_modules」与打包后物理事实不符（两处实测）**：
   - `THIRD_PARTY_NOTICES.md:717` 输出：`> Notice-required licenses in use: LGPL-3.0-or-later. Their license texts ship inside node_modules; see the package LICENSE files for the full terms.`（由 `scripts/verify-licenses.mjs:401` 模板生成）。
   - 实测在打包好的 `.app` 的 `Contents/Resources/app/node_modules` 内：
     - **`@img/sharp-libvips-darwin-arm64` 与 `@img/sharp-libvips-darwin-x64` 目录里根本没有 `LICENSE` 文件**：两个目录内容均只有 `['versions.json', 'package.json', 'lib']`（`lib` 内为 libvips 二进制 dylib）。因此 notices 指引用户「see the package LICENSE files for the full terms」指向的文件在这两个包里并不存在。
     - 扫描 `.app` `Contents/Resources` 下所有 1 KB–2 MB 文件中的完整标题串 `GNU LESSER GENERAL PUBLIC LICENSE`：仅命中 4 个文件，全部是 LibreOffice 包自带的第三方汇总 HTML/内置 LICENSE（`LibreOffice-third-party.html` 和 `LibreOfficeDev.app/Contents/Resources/LICENSE`，各 arch 一份），**没有任何一份随包提供的独立 LGPL-3.0 许可证全文文本**（也没有 `uiohook-napi` 或 `libuiohook` 专属的 LGPL 文本）。
4. **静态链接 `libuiohook` 在 `.app` 内的具体情况**：
   - `.app` 内 `node_modules/uiohook-napi/LICENSE` 只有包装层的 MIT 文本（1,073 B），`package.json` 也只写 MIT；
   - `.app` 内同时确实物理存在 `node_modules/uiohook-napi/libuiohook/` 下的 **18 个源/头文件**（`include/uiohook.h` 与 `src/` 下 `.c`/`.h`，均带 LGPL-3.0+ 许可头），加上 `binding.gyp` 和 `src/lib` 也在包内——即**部分对应 C 源码以源码文件形式随包在 `node_modules` 里存在**，这是事实，不能只字不提地夸大成「完全没有任何源码」；
   - 但是：没有任何文件说明「本包二进制静态链接了 `libuiohook`（LGPL-3.0-or-later）」；用户无法从 MIT `LICENSE` 读到 LGPL 条款；且静态链接把 `libuiohook` 编进了单一闭源机器码 `.node` 二进制（不是独立 `.dylib`），包内没有随附可独立重链接的 `libuiohook` `.o` 目标文件集合或现成重链接产物/说明。按 LGPL-3.0 §4（Combined Works）通常要求的合规要素逐项核对，下列各项目前均**未被满足或未被证明满足**（需 owner/法务裁决具体实现路线）：
     - **显著归属与许可告知**：在随附 notices/关于页中明确列出 `libuiohook`、版权人与 `LGPL-3.0-or-later`，并提供完整 LGPL-3.0 许可证文本（以及许可要求的配套说明）——当前 npm manifest、生成 notices、macOS `.app` 物理文件均缺失；
     - **源码与构建脚本可获取性**：虽然 `libuiohook` C 源码与 `binding.gyp` 在包内存在，但未向用户说明如何构建以重现静态链接库/组合二进制（也未提供完整构建环境说明）；
     - **用户修改并重链接 `libuiohook` 的能力**：静态链进单一 `.node` 且无独立共享库/可重链接目标文件交付方案时，如何满足用户对修改版 `libuiohook` 重链接的权利（例如改用动态链接 `libuiohook` 共享库方案、或随附可重链接 `.o`/构建产线说明与安装信息）属于必须裁决的核心设计问题；
     - **Windows 安装器许可页同样受影响**：Windows NSIS `build.nsis.license` 引用的正是这份 `THIRD_PARTY_NOTICES.md`，在 Windows 安装界面展示给用户的许可文本同样只有 `uiohook-napi` 的 MIT 行而漏掉 `libuiohook` LGPL（此处指 notices 文本本身的许可披露缺陷；Windows 实机安装运行验收本身仍保持 §9.1 的 `BLOCKED`）。
   - 附带影响：`@img/sharp-libvips-*` 两个包在 `.app` 内缺失其声明的 `LICENSE` 文件本身，也需要在 release-compliance 硬化中一并修正（与 `CLAUDE.md` 已登记的「`THIRD_PARTY_NOTICES.md` 平台差异 / Scheme B release-compliance hardening wave」条目同类，属于许可证随包分发的实质缺陷，不只是排版问题）。

### 11.3 为什么「生成的 MIT-only notices」不解除 LGPL 义务、以及「严禁手改 notices」纪律

> **2026-12-29 复验入口（Task 13C）**：含本仓库 2026-12-29 修改的静态 `libuiohook` 随包情况与合规缺口更新见 **§15.3 / §15.6**。

- **不解除义务的原因**：LGPL-3.0 约束的是**实际分发二进制组合作品的内容与方式**（静态链接代码进入最终 `.node` 二进制）。只要发布包内确实分发并执行了静态链入 `libuiohook` 的 `.node`，归属告知、许可文本、源码/重链接义务就客观存在；生成器因读取外层 npm manifest 的 `"license": "MIT"` 而生成 MIT-only notices，只是上游 npm 打包者把静态捆绑依赖的许可证「隐藏」在单一包许可字段之下的结果，不会豁免下游分发者的 LGPL 义务。因此 **`verify:licenses` 绿 + `THIRD_PARTY_NOTICES.md` 只有 `MIT` 行，绝不等于可以发版合规放行**；本项应作为对外发布前的**未解决合规阻断项（release compliance open blocker）**交由 owner/法务裁决。
- **严禁手工编辑 `THIRD_PARTY_NOTICES.md`（明确纪律）**：
  - `THIRD_PARTY_NOTICES.md` 是**生成物**，受 `scripts/verify-licenses.mjs` 严格一致性保护：`verify:licenses`（在根 `check` 链路内强制执行）会比对文件内容与生成器输出（`CALLOUT_PATTERN` 和 notice 段落正则强约束）是否一致，`--check-notices` 专门检查 drift，而 `--notices` 会从生成器整体重排重写文件。
  - 因此**任何人手工往 `THIRD_PARTY_NOTICES.md` 里插入 `libuiohook` 行、把许可证手改成 `LGPL-3.0-or-later` 或手改 `:717` 的文字，都会导致下一次 `verify:licenses` 门禁失败，或在下一次 `verify:notices` 重生成时被直接抹掉**，还会制造「看起来已加许可说明但生成器与打包内容没有同步修」的假象。
  - **正确整改路径**（须 owner 裁决后在新任务执行，Task 13 不越权修改）：
    1. 修改生成器 `scripts/verify-licenses.mjs`（例如新增经审核的「静态内嵌原生组件（native static libraries）」声明表，使 `libuiohook` 作为显式条目出现在生成图与 notices 中；修正 LGPL `NOTICE_LICENSES` 与随包许可证文本的分发逻辑），并同步修正 `sharp-libvips` LICENSE 文件随包入包与 `build.files` / macOS 资源目录让 notices 文件实际进入 `.app`；
    2. 按裁决方案补齐完整 LGPL-3.0（及许可要求的 GPL-3.0）许可证文本文件、说明静态链接关系并提供满足 LGPL-3.0 的源码与重链接/安装信息（或调整链接形态）；
    3. 通过官方命令 `corepack yarn workspace dsh-plugin-huaanwork verify:notices` 重新生成 `THIRD_PARTY_NOTICES.md`，连同生成器修改、`package.json`/lockfile（若改依赖形态）、`THIRD_PARTY_NOTICES.md` 与复核后的 `verify:licenses` 结果一起提交，再重跑无签名/签名打包物理核对。

---

## 12. 磁盘目录树、权限、PID 与截图证据汇总

### 12.1 退出后关键磁盘树与文件权限摘要（清理前快照）

清理前保存了 `<profileDir>` 全量目录/文件元数据快照（目录与文件 mode、文件字节数与 mtime，不含文件内容，因此不含模型 key）。关键事实汇总：

- `profileDir` 下 skill 相关结构：
  - `skill-suggestions/`：mode `0o700`；`state.json` mode `0o600`（`schemaVersion:1, cooldowns, suppressedFingerprints, dailyQuotaDate:"2026-12-29", dailyRunsUsed:5`）；`items/` mode `0o700`（结束时存放未确认或残留暂存 JSON，`0o600`；接受/清空/dismiss 后对应文件从该目录物理消失均已逐项验证）。
  - `skill-discovery/`：`observations.json` 存在（退出后解析成功，`schemaVersion:1`，含 **9** 条 `ObservedTaskUnit`：来自真实 `@legacy-reviewer` 子代理协作与 3 个纯主会话会议纪要根会话；2 个关闭开关后运行的真实用户回合**未**向其中新增任何单位）。
  - `skills/`：共 3 个子目录，每个目录**只有 1 个文件** `SKILL.md`：
    - `meeting-minutes-summary/SKILL.md`：`3,747` B，SHA-256 `a8c394f776cd5e16ce2ed1f900e0dfcf7abb6ac14cba90ff6575d8a79783b812`（手动启用：`user-skill-toggles.json` 为 `{"meeting-minutes-summary": true}`）。
    - `meeting-minutes-digest/SKILL.md`：`308` B，SHA-256 `c81acba193da883c7c81ad773217f984b3772bfebba9609b202ac4ac17d9dee6`（改名后保存，默认未启用）。
    - `edited-minutes-playbook/SKILL.md`：`437` B，SHA-256 `31d2fcad88b652c6505cae05bb63a6ee3a28b6c447c9ecd8cc76a309657e9286`（编辑后保存，默认未启用）。
  - `skill-local-state.json`：存在（初始 127 B 空表；三条确认保存后记录 3 个名字的 `origin.kind="created"` 与各自 `discoverySuggestionId`），SHA-256 在每次未确认操作前后对比不变。
  - `workspace-skill-discovery/`（后台归纳中性根）：`ls -la` 实测为空目录（0 个文件），证明后台归纳槽未在中性根落任何草稿或脚本；`skill-discovery-slot` 临时会话日志目录在每次槽结束 `finally` 被定向 `rm`，退出清理前 `<DSH_HOME>/sessions/` 下只剩正常用户工作区的 2 个项目目录。
- 完整的退出后目录/权限清单 JSON 留存于本机证据目录 `post-quit-directory-trees.json`（供本机复核）。

### 12.2 实测进程 PID 与退出核对汇总

| 进程角色 | 实测 PID | 生命周期与退出核对 |
| --- | --- | --- |
| Dev Electron 主进程 #1（首次全新默认启动） | `36501`（04:27:54 启动，`ppid=1`） | 期间 Host `36508`（监听 `localhost:43120`）、OS worker `36527`（初始）/ `38053`（热开 fork）/ `39316`（后续）在其下运行；最后经原生菜单 `退出 HuaAnWork`（`app.quit()`）退出：`212.54 ms` 主退出、`242.79 ms` 全关联进程清零，`leftover` 为空 |
| Dev Electron 临时单实例尝试进程 | `39849` | 在旧实例尚未退出时的一次脚本尝试中 spawn（该次脚本已在启动第二实例前中断退出），它立即因 `requestSingleInstanceLock` 自行退出，无窗口、无 profile 写入，后续 `ps` 已确认不存在 |
| Dev Electron 主进程 #2（首次菜单退出后重开） | `40395`（CDP `55295`） | 经 `phase-c-after-restart` 中原生菜单 `AXPress` 退出：`69.79 ms` 主退出、`100.14 ms` 全进程清零，`leftover` 为空 |
| Dev Electron 主进程 #3（Item 4 重开并在 Item 5/6 持续使用） | `40499` | 完成 C2 归纳、三条保存路径、`/` 菜单、Item 6 在途取消与关闭验证后，以真实 HID `Cmd+Q` 退出：**`159.95 ms`** 主退出、**`190.32 ms`** 全进程清零；`mainLogTail` 含 `Host supervisor final dispose complete` |
| Dev OS observer `utilityProcess` 样本 | `36527`、`38053`、`40523`（Item 6 停机样本）等 | 均用 `lsof` 核实 `uiohook-napi.node` 映射；每次开关停机后对应 PID 被内核回收（6.12 / 28 / 158.96 ms），3 s 后未重生 |
| 无签名 packaged `.app` 主进程（LaunchServices `open -n`） | `38230`、`38601`、`38873` | 三次均 `permission-required`、0 个 OS worker；各自以真实 `Cmd+Q` 退出（`185.14 / 134.82 / 162.86 ms`），每次 `leftover` 均为 `""` |
| 隔离诊断 Electron harness（3 次临时运行） | 临时主/子进程（含一次因脚本清理问题残留、随后被 `TaskStop` 整组终止的临时进程组 PID `37614–37618`） | 3 次临时 harness 均未改产品代码、未用日常 profile；最终 `ps` 全量核查确认没有任何 `uio-diag` / `t13-uio-diag` 进程残留 |
| 临时本地目录 HTTP server | `36442`（`127.0.0.1:54937`） | 仅绑定回环地址；清理时发 `SIGTERM`，2 s 后核实进程已退出（`aliveAfterSigterm2s: false`） |

最终全量进程核查命令 `ps -ww -axo pid,ppid,command | grep -E "Electron|TextEdit|catalog-server|HuaAnWork|os-observer" | grep -v grep` 在清理后输出：**`NO leftover Electron/TextEdit/catalog/HuaAnWork/os-observer processes`**（0 行匹配）——当前机器上没有任何本次验收遗留的 Electron、观察进程或辅助服务在运行。

### 12.3 截图证据清单（真实 Electron 渲染截图，逐张拍摄并已目视核对）

截图均通过 CDP `Page.captureScreenshot({format:'png', fromSurface:true})` 从真实 Electron 渲染窗口抓取（非 mock 图），保留在本机 `/tmp/skill-discovery-t13-evidence/screenshots/`。下表哈希与字节数为文档落盘时重新计算的实际值：

| 文件名（位于 `/tmp/skill-discovery-t13-evidence/screenshots/`） | 字节数 | SHA-256 |
| --- | --- | --- |
| `01-settings-permissions-default-on.png` | 358,443 | `14a5bba269f2ce995cfb2ee7e1b91bc14a91c66da8589f8eab73356c29666a22` |
| `02-skills-mine-empty-default-on.png` | 223,371 | `63b4890207c829f9a1ac6fc56f17010ab5f67b3440c1a61037452ff4cecd3c39` |
| `03-packaged-permission-required-settings.png` | 376,056 | `e3dbb8366381b45baa0d6d825dc7b3952ff06b6926bed21d4cb90bca2905d5a6` |
| `03-packaged-permissions-os-state.png` | 189,717 | `c721c822fb227dc45a6061c1213c5655c0d3896f6064578cb27d5f30c0319cc1` |
| `03b-packaged-mine-permission-required.png` | 239,621 | `2e0f1a6e3fed38331ddae71abeec0bb17e929e4e74c23c6e5582bcf73e1a7aaf` |
| `03c-packaged-inapp-turn-under-permission-required.png` | 291,959 | `31a4defce7cd075830c40093a079337c90bad2a935db5a46f95b8f14973a291f` |
| `04a-sidebar-badge-pending1.png` | 568,241 | `0d0af8b31abcdfaaba67ec6270ea51e43d2f2bbef9f26f33800af9c833de87a7` |
| `04b-idle-dock-locked-real43lines.png` | 423,059 | `5c0d413077969488a895adfb492e177265cf6f5fdaebc46f296ff9efd3c635ea` |
| `04c-idle-dock-expanded-real43lines.png` | 423,047 | `327ce949fcf0b79b550f8b31db4e5ff960767afc08e7ba931049d74bcac902d8` |
| `04d-mine-queue-from-badge-locked.png` | 568,241 | `0d0af8b31abcdfaaba67ec6270ea51e43d2f2bbef9f26f33800af9c833de87a7` |
| `04d2-queue-actions-locked-visible.png` | 537,680 | `6d01aa1f0b131a7accfe1e5b7d80ccab4df57ef48b7946fb446581f09d44c622` |
| `05-clear-pending-no-cooldown-dialog.png` | 466,082 | `33c0934d025752e9106e030d0559b27f67567f7f4a0fdba28a4cc24dcf6d9377` |
| `05b-settings-ignored-count-1.png` | 429,895 | `594d23a8e763da92adab3949f0d07146f69df689593ed9c2e38a590117311279` |
| `05c-settings-ignored-reset-to-0.png` | 443,129 | `73aaa97930dd272dafd170ee0b7d358a4476e360a15002ab1472616ae179aa43` |
| `06a-direct-save-highlight-row-default-disabled.png` | 268,248 | `54d3b25d133278afba3a9e7c1d7197ce4772112f5c4afe35dc0d790d314bd1d9` |
| `06a0-queue-c2-expanded-ready-save.png` | 480,018 | `223df97cb24961b60bd5eed099ddc079a8cda05003e70509f910253fc021cf4e` |
| `06b-slash-menu-enabled-skill.png` | 239,260 | `3ebefb8d71c8b50000871ee3267b8e9e4e1596db5221acbf78352002ce041275` |
| `06c-rename-conflict-card-error.png` | 417,742 | `196b0cf83d85dd51042912e85950b44a1116c9c0f713cebf5c9c7abae8ae31bb` |
| `06d-rename-modal-name-field.png` | 432,406 | `49432c2add2d1c873eb586a5423523e35c6d8b857d2c7b40b25b6aa010a0ef1e` |
| `06e-rename-save-highlighted-row.png` | 549,459 | `dfccfb1852b3293f2bda70ab0331a4ca0288f4718a6ed4032ef2123694c3d173` |
| `06e2-edit-modal-edited-values.png` | 412,499 | `b317a43c43b4c803216c20def11dd6ff297dfe36131868fee7d3a39404189f77` |
| `06f-edit-save-highlighted-row.png` | 571,192 | `8ac679c9f99873eeafa8539396a506bf388dc230849286f3745e86290b3261ac` |
| `07-settings-discovery-off.png` | 379,464 | `9783ae519ca2d4a1628a2acc0079fb4748108fd7499dc250ce8a36f8c047702e` |
| `07b-slash-skill-works-discovery-off.png` | 238,697 | `0e2b943b87a514fd201a44a1df787a8955944d3a15c4cbe4c8808513996366c4` |

---

## 13. 残留进程/环境副作用与清理记录（全量披露）

### 13.1 已完成的清理（有核对回执）

1. **进程清理**：
   - 所有 dev / packaged / 诊断 harness Electron 主进程均已退出（见 §12.2）；最终 `ps` 核查无 Electron / `os-observer` / `HuaAnWork` / `catalog-server` / `TextEdit` 残留。
   - 临时回环目录 HTTP server（PID `36442`）用 `SIGTERM` 关闭并核实退出（`aliveAfterSigterm2s: false`）。
   - 为本轮合成 OS 测试打开 `alpha-notes.txt` 的 `TextEdit` 进程（PID `37063`，`lstart` 实测 `二 12月/29 04:32:09 2026`，是本轮 `open -a TextEdit` 启动的进程，并非用户既有编辑会话）用 `SIGTERM` 关闭并核实 2 s 后已退出，未遗留保存提示窗口。
2. **含临时复制模型密钥的隔离目录全部物理删除**（杜绝真实 `api_key` 副本继续留在 `/tmp`）：
   - 删除 `/tmp/huaanwork-skill-discovery-accept.49646N`（Dev `DSH_HOME`）——`stillExistsAfterRemove: false`；
   - 删除 `/tmp/huaanwork-skill-discovery-accept.HrPP4T`（packaged `DSH_HOME`）——`false`；
   - 删除 `/tmp/huaanwork-skill-discovery-extra.YtGtrY`（Dev 隔离 `userData` 与合成工作区）——`false`；
   - 删除 `/tmp/huaanwork-skill-discovery-pkg-ud.f8wddB`（packaged 隔离 `userData`）——`false`；
   - 删除全部 3 个诊断 harness 临时 `userData` 目录 `/tmp/t13-uio-diag-ud.*`（共 3 个目录均 `stillExistsAfterRemove: false`）；
   - 官方 `verify-mac-smoke.ts` 挂载点 `/var/folders/.../T/dsh-desktop-dmg-smoke-*` 在 DMG 卸载后已由脚本自身 `rmdirSync` 删除（本轮清理复查无残留）。
   - 临时 scratch 驱动脚本目录 `/tmp/skill-discovery-t13-driver/`（含本机一次性测试账号密码字符串的 `isolated-meta.json` 与驱动脚本）在写入本报告后一并删除，不影响已内嵌全部关键数值与哈希的本文件。
   - 清理回执保存在非敏感证据目录 `cleanup-receipt.json`，目录树元数据保存在 `post-quit-directory-trees.json`。
3. **自写临时诊断脚本引发的 2 个自身崩溃报告已清理**：
   - 定位 OS 缺陷过程中，我们先前两个临时探针脚本自身的错误调用（04:30:26 一个 Python `ctypes` AX 调用参数错误导致 `python3.12` 段错误；04:34:23 一个 Node `koffi` 遍历 `AXChildren` 时向 `CFGetTypeID` 传入无效引用导致该临时 `node` 进程 `SIGTRAP`）在 `~/Library/Logs/DiagnosticReports/` 各生成了 1 个 `.ips` 崩溃报告（`python3.12-2026-12-29-043026.ips` 与 `node-2026-12-29-043423.ips`）。这两个都是**我们自写一次性探针进程的崩溃**，不是 HuaAnWork 产品主进程/Host/renderer/OS worker 的崩溃（产品 worker 的问题是逻辑死锁而非进程崩溃，上文已如实区分）。
   - 已按精确文件名与修改时间（04:30 / 04:34 两个时段）核对后**仅删除这两个 `.ips` 文件**，未触碰目录中任何既有崩溃报告（例如更早时段的既有报告）。
   - 此外 1 次临时诊断脚本里把 BigInt 指针塞进 `postMessage` 导致一次性脚本内部 `DataCloneError`（同样属于 scratch 脚本编写错误），其临时进程组已通过 `TaskStop` 终止并经 `ps` 确认 0 残留。

### 13.2 有意保留在本机的非敏感产物（未提交、可复核、无密钥）

1. **非敏感证据包 `/tmp/skill-discovery-t13-evidence/`**：`47` 个文件，共 **`9,653,154`** B（含全部脱敏 JSON facts、22+ 张真实 UI 截图、OS 诊断原始 JSONL、AX 矩阵记录、取消槽日志尾部快照、清理回执与目录树元数据）。另有其清单 `/tmp/skill-discovery-t13-evidence-manifest.json`。
   - 密钥扫描：对目录内全部非 PNG 文件做**真实生产 API key 精确串匹配 + 令牌正则扫描**，命中数为 **0**（真实密钥从未进入任何 facts 或截图；API 返回的完整 settings 对象在写盘前经 `redactDeep` 把 `api_key` 替换为 `<redacted len=…>`）。
   - 本报告按任务要求**只提交 `docs/evidence/auto-skill-discovery/acceptance.md`**，不把这些本机临时证据文件加进 git。所有关键测量值、文件大小、SHA-256 与命令退出码均已内嵌在本文中，本文自包含可读；非敏感证据目录保留在本机 `/tmp` 供本机复核（系统重启或手动清理 `/tmp` 时会自然消失）。
2. **构建日志 `/tmp/skill-discovery-t13-logs/`**：`9` 个文件，共 `375,781` B（`package-dir.log`、`package-mac-smoke.log` 及各次 Electron stdout/stderr 日志、无头门禁 `verify:closure`/`verify:licenses` 未写入文件只在前台记录退出码）。同样扫描确认无生产密钥（仅有的形如 `sk-secrets-CWhHISkr` 的字符串是 tsdown 打包 chunk 名 `mask-secrets-CWhHISkr` 的子串，与密钥无关）。
3. **无签名构建产物 `<worktree>/dsh-plugin-huaanwork/dist/`（`.gitignore` 忽略，不提交）**：保留供本机静态/启动复核：
   - `dist/mac-arm64/HuaAnWork.app`（`package:dir` 直接产物）；
   - `dist/mac-smoke/HuaAnWork-1.0.7-universal.dmg`（Universal 无签名 DMG，535,394,425 B）及 `dist/mac-smoke/mac-universal/HuaAnWork.app`（Universal 目录形态 App）；
   - 整个 `dist/` 合计约 **`3.22 GB`**（`~3,219,040,733` B 估算值），属正常仓库 gitignored 构建输出；macOS 在本地执行后给 `.app` 附加了 `com.apple.provenance` xattr（**没有** `com.apple.quarantine` 隔离属性，本地直接执行未触发 Gatekeeper 拦截）。

### 13.3 留在 gitignored 目录内的正常构建副产物

- `node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node` 与 `node_modules/fs-ext/prebuilds/darwin-x64/electron.abi149.node`：由官方 `prepare:electron-native` / `package-mac.ts` 按设计编译产出，是后续 macOS Universal 打包所需的真实 Electron ABI 149 绑定；位于 `node_modules`（gitignored），未改 tracked 源码或 lockfile。
- `dsh-plugin-huaanwork/lib/` 与 `build/` 内生成图标：workspace `build` 正常重生成，`git status` 已核实无任何 tracked 文件变更，子模块 `deepseek-harness` 指针未变。

---

## 14. 总结论与后续建议复核顺序

- **通过且有真机实证的核心能力**：
  - 默认开启与「设置 → 权限」「我的技能」（含空队列）常驻诚实告知（§11.2-1 `PASS`）；
  - macOS 未授 TCC 时 `permission-required` 静默降级、零全局钩子启动、跨重启稳定与真实模型应用内监测正常（§11.2-2 的 2a `PASS`），以及已授权环境下 OS worker 进程启动/热开关 fork（2b `PASS`）；
  - 公网真实模型 `deepseek-flash` 后台归纳产出 `pending` 候选、日配额与 `skip` 冷却记账、空闲 composer 上方停靠卡、侧栏角标直达「我的技能」、真实 43/73 行正文的 `>12` 禁点→展开解锁（§11.2-3 的 UI/归纳部分 `PASS`）；
  - 未确认状态下 `暂不保存`、整进程重启、`一键清空`（不写冷却文案逐字核对）、`suppress`/已忽略计数/重置全程对正式技能三件套 **零字节写入（sha256/mtime 不变）**，14 天 dismiss 冷却跨进程重启真实抑制重复触发（§11.2-4 `PASS`）；
  - 直接保存（真实模型候选）、重名冲突→改名后保存、编辑后保存三条路径均产出单个 `SKILL.md`、默认未启用、手动启用后 `/` 可调用（含未启用负对照）、三处保存均高亮新行和「启用」按钮，以及幂等 `alreadyCommitted` 与非 UUID 400 防护（§11.2-5 `PASS`）；
  - 关闭开关 58 ms 内以 `skill-discovery-disabled` 中止在途归纳槽并清理槽目录、正常 worker 6.12 ms / 28 ms 停机（≤150 ms）、关闭后真实用户回合不再记观察或产候选、已有正式技能可用且 `/` 可调、真实 `Cmd+Q` 主进程 134.82–185.14 ms 退出且全进程清零 ≤242.79 ms（≤1 s）、无签名 `package:dir` / Universal `dist:mac-smoke`（含 24 项 `lipo` 与 `x64ArchFiles` 实测）/ `verify:closure` / `verify:licenses` 全部通过（§11.2-6 无签名部分 `PASS`）。

- **阻断发布/合并后宣称「macOS 全量真机验收通过」的真实问题（不得粉饰）**：
  1. **§11.2-2 授权跨应用 OS 轨迹与候选（`BLOCKED`，核心阻断缺陷）**：两个独立真实产品原生缺陷——`foreground-window.ts` `systemWide AXFocusedApplication` 未预热 CGS 在 worker 中持续 `-25204` 导致 `probe.query()` 恒 `unavailable` 静默丢弃全部事件；`uiohook-napi` 内嵌 `libuiohook` 在 `process_key_pressed` 对主 GCD 队列 `dispatch_sync_f` 在 Electron `utilityProcess` 下卡死 `hook_thread`，导致首个 `keydown` 后所有全局事件断流（连鼠标也不再回调）、UI 却继续显示 `active`「运行中」、并阻塞会话内合成键盘事件流。需修复后用隔离 TCC 身份/受控权限环境重做「正对照—密码/无痕黑名单负对照—正对照」非空洞测试。
  2. **§11.2-3 子会话协作按根合并计数（`FAIL` 未通过，真实逻辑缺陷）**：真实 `@agent` 两段根 `turn/end` 使采集器在子代理尚未跑完时提前结算单位 1，随后子工具落入带随机 `turn-` 锚点的单位 2——3 次根协作记 6 个单位且意图撕裂。需让采集器在根仍有活跃子运行时不提前结算、根续接 turn 沿用正确锚点后再重测阈值合并。
  3. **§11.2-6 卡死 worker 真实 PID 停机时间（边缘超预算 8.96 ms）**：正常 worker 停机 6.12/28 ms 合格；卡死 worker 走 150 ms SIGKILL 兜底后真实 PID 在点击后 `158.96 ms` 消失（supervisor promise 在 `kill()` 时不等真实 exit 即 resolve）。随 OS-B 修复一并消除卡死根源并明确预算计时点。
  4. **两项强制发布门禁保持 `BLOCKED`**：Windows 实机门禁（§9.1）与 macOS 签名+公证干净系统 TCC 门禁（含是否保留 `NSInputMonitoringUsageDescription` 裁决与签名 entitlements 实嵌核验，§9.2）——本轮未测、未伪称通过。
  5. **发版合规未解决阻断项（§11）**：`uiohook-napi@1.5.5` npm MIT manifest 掩盖了静态内嵌 `libuiohook`（`LGPL-3.0-or-later`）；生成 notices 只列 MIT，macOS `.app` 内甚至没有 `THIRD_PARTY_NOTICES.md`，包内无完整 LGPL 文本，两个 `sharp-libvips` 包在 `.app` 内缺 `LICENSE` 文件。**严禁手改 `THIRD_PARTY_NOTICES.md`**；必须经 owner/法务裁决后修改生成器与打包配置并用 `verify:notices` 正规重生成。

---

## 15. 2026-12-29 修复后定向真机复验（Task 13C）

> 本节在 Task 13 原验收结论之后追加，**不修改、不隐藏**原 §§2–14 的历史 `FAIL` / `PARTIAL` / `BLOCKED` 记录，只记录 Task 13A / 13B 修复后的定向复验事实。
>
> - **当前 HEAD**：`f9098aebcc16fc13d66c2391f4018593707ec226`（`docs: move tech-debt inventory out of startup memory`，仅改 `.gitignore`、`AGENTS.md`、`docs/tech-debt.md`）
> - **产品/测试代码基线**：`e5342470001e1ce96ae4eb242e5bfbf73148d51c`（`fix(skill-discovery): roll up active subagent turns into one observation`）；其上恰好只有上述 docs-only 提交，产品与测试代码与 `e534247000` 完全一致。
> - 修复依据：Task 13A（`4017039922` + `0984f3c596`）解决 macOS OS observer 死锁/停机预算；Task 13B（`e534247000`）解决活跃子代理根回合提前结算。
> - 环境：与 §0 相同（macOS `27.0.1` Build `26A434` / Darwin `27.0.0`，Apple Silicon `arm64`，Node `v22.23.2`，Corepack Yarn `4.18.0`，Electron `44.0.0`，`uiohook-napi@1.5.5` Yarn patch + 本地重编）。

### 15.1 结果总览（2026-12-29 修复后复验）

| 复验项 | 判定 | 复验对应历史项 | 关键事实 |
| --- | --- | --- | --- |
| A. 全量无头回归（14 条命令 + `check:mac-package`，严格串行） | `PASS`（A4a 全量首跑 1 次既有测试并行偶发失败，已完整披露并隔离 57/57 + 全量重跑 6676/6676 复核） | §0、Task 12 旧 SHA 口径 | 见 §15.2；`verify:aa`、`check:mac-package` 单独串行 |
| B. 正式打包与物理产物（`package:dir` + `dist:mac-smoke`） | `PASS`（产物检查）；合规缺口保持 `OPEN` | §8.5、§11、§9 | 见 §15.3；patched 双臂 thin 架构、`strings` 死锁标记 0、无 `build/Release` 影子二进制；`binding.gyp`/完整 LGPL 文本随包缺口如实记录 |
| C.1/C.2 真实产品 OS 正向轨迹与 single-day 5×quality 阈值 | **`PASS`** | §3.3–§3.4 原 `BLOCKED`（OS-A/OS-B）、§3 原 `PARTIAL` | 见 §15.4.1；真实产品 `os-activity` 9 units（含 5 个 measured + warmup + 3 个负对照夹逼），5 个 measured 质量通过且相邻 `completedAt` 间隔 189,466–189,801 ms 全部 ≥3 分钟 |
| C.3 阈值后真实 `skill-discovery` 后台槽归纳 OS 候选 / 禁 GUI 脚本校验 | **`PARTIAL`** | §3 原 `BLOCKED` | 见 §15.4.1；真实后台槽确实运行并**诚实 `skip`**（配额 0→1、写入 7 天 `MODEL_SKIP_COOLDOWN_MS` 冷却、0 候选落盘）；**模型 skip 的原始 reason 文本未能捕获**（槽仅存活约 4 s，落在 34 s 空闲 settle 窗口内，C.3 watcher 启动时槽已结束并自删日志），如实判 PARTIAL，不伪造 propose/不写夹具 |
| C.4 隔离浏览器无痕负对照 | **`PASS`**（仅 `--force-renderer-accessibility` 对称条件下；默认条件另列为下方 `BLOCKED` 行） | §3.5 原 `BLOCKED` | 见 §15.4.1；无痕 CFT（标题含「无痕」、被探针读到）输入后 47.9 s 采样 0 新 units/0 tag 命中；夹逼正对照（前 6→7、后 8→9）均真实记录；同浏览器**普通非无痕窗口**同操作真实产出 1 条 `os-activity` unit（7→8）→ 干净归因成立。**限定条件**：普通/无痕两 CFT 窗口均需加 `--force-renderer-accessibility` 才能被本机生产探针读到；默认条件下探针返回 `unavailable`，该子项按 brief 判 `BLOCKED` |
| 默认（未强制 renderer accessibility）Chromium/Electron 前景窗观察 | **`BLOCKED`**（本轮新发现的产品覆盖缺陷，未修产品代码） | 本轮新发现（C.4/C.1 前置探针；关联 §3.3–§3.4 探针路径） | 见 §15.4.1、§15.7；`foreground-window.ts:174–184` darwin 探针仅对 `-25204` 做预热重试，默认 Chromium/Electron 的 `AXFocusedApplication` 返回 `-25212 = kAXErrorNoValue` → `unavailable`，OS worker 在脱敏前丢弃全部事件（真实用户默认 Chrome 窗口不被采集；产品自身 Electron 窗口同样 `unavailable`，主运行 C.6 前置 `axFocusedAppProbe={"kind":"unavailable"}`，PID `46872`，`c-os-acceptance-facts.json`）；`cft-raw-ax.json` 显示 `CGWindowList` 仍能识别这些窗口 owner/name，产品侧可做回退；C.4 的 `PASS` 只在两窗口同加 `--force-renderer-accessibility` 时成立 |
| C.5 真实密码管理器负对照 | `BLOCKED`（安全边界） | §3.5 | 见 §15.5；未触碰真实 1Password/Keychain/真实浏览器 profile |
| C.6 真实 UI 关闭开关停机 ≤150 ms + 真实 HID `Cmd+Q` ≤1 s | **`PASS`**（聚焦复跑，fresh 隔离实例） | §8.1、§8.4 | 见 §15.4.1；真实 UI 勾选关闭：设置落盘 `2.68 ms`、worker 真实 PID 退出 `7.35 ms`（≤150 ms、无 SIGKILL、3.2 s 无重生）；真实 HID `Cmd+Q`：主进程退出 `118.59 ms`、全关联进程清零 `118.59 ms`、零残留 |
| D. 真实 `@agent` 根回合上卷（3 根会话恰 3 units） | **`PASS`** | §4.1 原 `FAIL` | 见 §15.4.2；3 个根会话（真实 DeepSeek + 回环 `legacy-reviewer` catalog）最终 `observations.json` 恰 3 条 main-session units（非 6）；每条保留原 prompt 与 `clientMessageId` 锚点、完整 `["child:search","child:read:.md"]` backbone 与 contributing child id；3 条同一 cluster；真实后台判定 `cross-session / hitCount=3 / sessionCount=3` |
| Windows 实机门禁 | `BLOCKED`（未解除） | §9.1 | 本机仍为 macOS，无 Windows 机器 |
| macOS 签名+公证干净系统 TCC | `BLOCKED`（未解除） | §9.2 | 本轮仍为无签名 ad-hoc 产物，未核验签名后 entitlements/TCC 列表 |
| 发版合规：静态 `libuiohook` LGPL-3.0-or-later + 2026-12-29 修改 | `OPEN`（未解除，零手改 notices） | §11 | 见 §15.3、§15.6 |

**证据类型分层（明确区分，不混用）**：

- **代码级 / headless PASS**：§15.2 的全部命令（`verify:closure/bundled/cli/loader/profile/host/expert-team/licenses/operations/aa`、`check:mac-package`、`typecheck`、`build`、单测/collector 57/57、全量重跑 6676/6676）。
- **真实 raw native smoke PASS（Task 13A 既有，本轮引用但不替代产品验收）**：Task 13A 的 Electron 44 `utilityProcess` 合成输入烟测（9/9 keydown、`nativeStopMs 0–3 ms`、`supervisor.stop(150)` 4 ms / `killCalls 0` 等，见 `task-13a-os-report.md` §§5、R4–R6）。
- **真实产品 PASS（本轮）**：C.1、C.2、C.4（仅普通/无痕 CFT 同加 `--force-renderer-accessibility` 的对称条件）、C.6、D（真实 `lib/main.js` + 真实 worker/Host/collector/index + 真实模型 `deepseek-flash`；真实 HID 输入与真实 UI 点击；证据为产品磁盘 `observations.json`/`state.json`/日志与真实进程 PID/时延）。
- **有缺口的真机子项（`PARTIAL`）**：C.3（真实模型诚实 skip，但 skip reason 文本未捕获）。
- **未执行 / 安全边界 / 新发现产品缺陷（`BLOCKED`）**：C.5（真实密码管理器）、Windows 实机、签名+公证干净系统 TCC、默认（未强制 renderer accessibility）Chromium/Electron 前景窗观察（新发现产品覆盖缺陷，见 §15.7）。
- **发布合规（`OPEN`）**：静态 `libuiohook` LGPL 义务与 `THIRD_PARTY_NOTICES.md` 缺口（不得手改 notices）。

### 15.2 A. 全量无头回归（严格串行，未并发 AA 门禁）

执行时间：UTC `2026-12-29T05:40:08Z` 起；全部命令在工作区根顺序执行，每条命令独立日志存于 `/tmp/t13c-logs/`（非敏感、未提交）。

| # | 命令 | exit | 耗时 | 结果摘要 | 日志 |
| --- | --- | --- | --- | --- | --- |
| A1 | `corepack yarn workspace @huaanwork/policy test` | `0` | `924 ms` | TAP `tests 71 / pass 69 / fail 0 / skipped 2` | `/tmp/t13c-logs/A1-policy-test.log` |
| A2 | `corepack yarn workspace dsh-plugin-huaanwork build` | `0` | `9,193 ms` | 图标生成 + `clean` + `tsdown` + 两套 vite + 两套 d.ts；`git status` 仍 clean | `/tmp/t13c-logs/A2-build.log` |
| A3 | `corepack yarn workspace dsh-plugin-huaanwork typecheck` | `0` | `20,478 ms` | 6 个 tsconfig 全过 | `/tmp/t13c-logs/A3-typecheck.log` |
| A4a | `corepack yarn workspace dsh-plugin-huaanwork test`（第 1 次） | **`1`** | `58,897 ms` | `Test Files 1 failed \| 394 passed \| 4 skipped (399)`；`Tests 1 failed \| 6675 passed \| 14 skipped (6690)`；唯一失败 `tests/huaanwork-host/skill-discovery-collector.spec.ts:1534` `expect(h.changedMock).toHaveBeenCalled()`（既有用例 `session.remove, task.remove and project.remove all cascade collector cleanup via releaseSessionRuntime`） | `/tmp/t13c-logs/A4-test.log` |
| A4b | `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork vitest run tests/huaanwork-host/skill-discovery-collector.spec.ts`（隔离复核） | `0` | `1,498 ms` | `57 passed (57)` —— 证明 A4a 失败为全量并行负载下的偶发测试时序竞态（`changedMock` 通知断言），非产品逻辑回归；未修改任何测试/产品代码 | `/tmp/t13c-logs/A4-retry-collector.log` |
| A4c | `corepack yarn workspace dsh-plugin-huaanwork test`（重跑，作为本轮全量结果） | `0` | `57,567 ms` | `Test Files 395 passed \| 4 skipped (399)`；`Tests 6676 passed \| 14 skipped (6690)`；vitest `Duration 56.68s` | `/tmp/t13c-logs/A4-test-rerun.log` |
| A5 | `verify:closure` | `0` | `691 ms` | TAP `tests 4 / pass 4 / fail 0`；`verify-runtime-closure: 316 first-party nodes form a closed reachable runtime graph.` | `/tmp/t13c-logs/A5-closure.log` |
| A6 | `verify:bundled` | `0` | `812 ms` | TAP `tests 11 / pass 11 / fail 0`；`verify-bundled-runtime: 159 files checked; 10 bundled packages are inlined; tar is compiled into lib` | `/tmp/t13c-logs/A6-bundled.log` |
| A7 | `verify:cli` | `0` | `2,243 ms` | 成功路径无 stdout/stderr 输出（脚本只在失败时打印） | `/tmp/t13c-logs/A7-cli.log` |
| A8 | `verify:loader` | `0` | `689 ms` | 成功路径无 stdout/stderr 输出 | `/tmp/t13c-logs/A8-loader.log` |
| A9 | `verify:profile` | `0` | `4,195 ms` | `verify-profile-boot: minimal preset, plugin manager, and disabled hmr lock passed` | `/tmp/t13c-logs/A9-profile.log` |
| A10 | `verify:host` | `0` | `26,204 ms` | TAP `tests 62 / pass 62 / fail 0` | `/tmp/t13c-logs/A10-host.log` |
| A11 | `verify:expert-team` | `0` | `4,002 ms` | `expert-team smoke: tool present, list=200 (0 teams), invocable=200 (0 teams)` | `/tmp/t13c-logs/A11-expert-team.log` |
| A12 | `verify:licenses` | `0` | `1,026 ms` | TAP `tests 5 / pass 5 / fail 0`；`verify-licenses: 707 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later); notices verified` | `/tmp/t13c-logs/A12-licenses.log` |
| A13 | `verify:operations` | `0` | `482 ms` | `verify-operation-reliability: 7 operations and 18 fault contracts verified.` | `/tmp/t13c-logs/A13-operations.log` |
| A14 | `verify:aa`（单独串行） | `0` | `4,662 ms` | `verify-profile-boot: minimal preset, plugin manager, and disabled hmr lock passed` | `/tmp/t13c-logs/A14-verify-aa.log` |
| A15 | `check:mac-package`（单独串行） | `0` | `33,412 ms` | `dsh-community-market build` + workspace build + 7 个 vitest 包契约文件 `187 passed \| 1 skipped (188)` + closure `316 nodes`；随后 `typecheck` 0 | `/tmp/t13c-logs/A15-check-mac-package.log` |

- A4a 第一次全量运行失败 1 个既有 collector 测试，A4b 单文件 57/57 通过、A4c 全量重跑 6676/6676 通过；按诚实记录原则全部保留，不将 A4a 隐去。未修改任何产品/测试/构建代码去「修绿」该偶发用例。
- `git status --porcelain` 在各个门禁与打包步骤后均为空（仅本节编辑时才出现 `acceptance.md` 修改）；tracked 图标、`yarn.lock`、`THIRD_PARTY_NOTICES.md`、子模块 `deepseek-harness`（保持 `1600d8a1e140dcde43a1a0941940a0480712c011`）均无意外变化。

### 15.3 B. 正式打包与物理产物检查（`asar:false`）

- **B1 `corepack yarn workspace dsh-plugin-huaanwork package:dir`**：exit `0`，耗时 `30,358 ms`（UTC `2026-12-29T05:44:55Z` → `05:45:25Z`），日志 `/tmp/t13c-logs/B1-package-dir.log`。
  - 日志关键行：`Prepared fs-ext 2.1.1 for Electron 44.0.0 (darwin-arm64, ABI 149)`；`Prepared patched uiohook-napi 1.5.5 (darwin-arm64)`；`dsh-plugin-desktop: packaged runtime inventory: 30618 files/917687882 bytes`；`• packaging platform=darwin arch=arm64 electron=44.0.0`；`• executing @electron/fuses electronPath=dist/mac-arm64/HuaAnWork.app`；`• skipped macOS code signing reason=identity explicitly is set to null`；`• asar usage is disabled`。
- **B2 `corepack yarn workspace dsh-plugin-huaanwork dist:mac-smoke`**：exit `0`，耗时 `618,138 ms`（10 分 18 秒，UTC `2026-12-29T05:45:44Z` → `05:56:02Z`），日志 `/tmp/t13c-logs/B2-dist-mac-smoke.log`。
  - 内部 `check:mac-package` 预检 `Test Files 7 passed (7)`；x64-temp 与 arm64-temp 两个 `afterPack` 清单均为 `30618 files/917687882 bytes`，合并后 Universal 树 `30618 files/917666600 bytes`；`@electron/fuses` 执行于 `dist/mac-smoke/mac-universal/HuaAnWork.app`；`skipped macOS application code signing reason=, see … CSC_IDENTITY_AUTO_DISCOVERY=false`（**未签名、未公证**）；`building target=DMG arch=universal`；官方 `verify-mac-smoke` 以只读方式挂载 `/dev/disk4`（`Apple_HFS`），`Info.plist plutil -lint OK`、全部 `MACOS_UNIVERSAL_NATIVE_ENTRIES` 校验通过，`"disk4" ejected.` 后输出 `macOS DMG smoke verification passed: …/HuaAnWork-1.0.7-universal.dmg`；临时挂载点目录已清理。
  - DMG：`dsh-plugin-huaanwork/dist/mac-smoke/HuaAnWork-1.0.7-universal.dmg`，`535,480,068` B，SHA-256 `e483b3398cebb487f97c23271d4bd8a3e658f97cf17c734c69464b11b68360fe`（`.blockmap` 560,084 B）。
- **物理产物检查（`asar:false`；完整回执 `/tmp/t13c-verify-evidence/pkg-dir-app-inspection.json` 与 `/tmp/t13c-verify-evidence/universal-app-inspection.json`）**：

| 检查项 | `package:dir` 产物 `dist/mac-arm64/HuaAnWork.app` | Universal `dist/mac-smoke/mac-universal/HuaAnWork.app` |
| --- | --- | --- |
| 全目录普通文件 / 字节 | `30,883` / `1,226,849,062` | `30,884` / `1,456,000,684` |
| 主可执行文件架构 | `Mach-O 64-bit executable arm64`（`lipo -archs` = `arm64`） | `Mach-O universal binary with 2 architectures: x86_64 arm64`（`lipo -archs` = `x86_64 arm64`） |
| `uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node` | 存在，`83,616` B，`Mach-O 64-bit bundle arm64`，`lipo -archs` = `arm64`，SHA-256 `101de99da101c3f5c112698d7fd967d73dd54094eb5e2e265d0ade2e257b6ee8` | 存在，`83,616` B，thin `arm64`（`lipo -archs` = `arm64`），SHA-256 `b21ace26ef5e98cbd3f825815885ebd4bec85bb823957d8c7c8a57830cf15b19` |
| `uiohook-napi/prebuilds/darwin-x64/uiohook-napi.node` | 存在，`58,256` B，`Mach-O 64-bit bundle x86_64`，`lipo -archs` = `x86_64`，SHA-256 `300301b994f5df018a913039eb7453d33bbc90b6e3759c98ba99b5581a1eac63` | 存在，`58,256` B，thin `x86_64`（`lipo -archs` = `x86_64`），SHA-256 `551e34a300b2dd31ed6928bde8bff894a9ad3ed7909388018b41fc33c170e1fb` |
| `strings` 死锁标记（`Using dispatch_sync_f for key typed/system key events` / `Using CFRunLoopWakeUp for key typed events` / 任意 `dispatch_sync_f` / 任意 `CFRunLoopWakeUp`） | arm64：`0 / 0 / 0 / 0`；x64：`0 / 0 / 0 / 0` | arm64：`0 / 0 / 0 / 0`；x64：`0 / 0 / 0 / 0` |
| `node_modules/uiohook-napi/build/Release` 影子二进制 | `ABSENT`（无 `build/` 目录） | `ABSENT`（无 `build/` 目录） |
| patched C 源码（`libuiohook/` 18 个源/头文件） | 在包内；`libuiohook/src/darwin/input_hook.c`（52,947 B）含 `HuaAnWork MODIFICATION NOTICE (2026-12-29)`（头部）与 `kCGEventTapOptionListenOnly`（tap 创建处）；源码仍保留上游「system key events」受 `USE_OBJC` 条件编译保护的 `dispatch_sync_f` 文本，但 patched `binding.gyp` 已移除 `USE_OBJC`，编译后二进制 `strings` 0 命中 | 在包内；同一 patched 源（`input_hook.c` 52,947 B） |
| `binding.gyp` 随包 | **不在 `.app` 内**（electron-builder 产物未携带 `uiohook-napi/binding.gyp`；仅 `node-addon-api` 自带 `.gyp` 2 份）；源码树 `node_modules/uiohook-napi/binding.gyp`（2,388 B，patched）仍在 | **不在 `.app` 内**（同左） |
| Yarn patch 文件（`patches/uiohook-napi@1.5.5.patch`）随包 | 不在 `.app` 内（仅仓库源码树，8,000+ B；`shipsYarnPatchFile=false`） | 不在 `.app` 内 |
| `THIRD_PARTY_NOTICES.md` 随包 | **0 份**（与 Task 13 一致） | **0 份** |
| 完整 LGPL 文本扫描（1 KB–2 MB 文件含 `GNU LESSER GENERAL PUBLIC LICENSE`） | 仅 `LibreOffice-third-party.html` 2 份（各 324,873 B）——**无任何 uiohook/libuiohook 专属 LGPL 全文** | 仅 `LibreOffice-third-party.html` 2 份（各 324,873 B）——同上 |
| `codesign -dv` / entitlements | `Identifier=app.huaanwork.desktop`、`Format=app bundle with Mach-O thin (arm64)`、`Signature=adhoc`、`TeamIdentifier=not set`；`codesign -d --entitlements -` 0 字节（无签名 → 未嵌入 entitlements） | `Identifier=app.huaanwork.desktop`、`Format=app bundle with Mach-O universal (x86_64 arm64)`、`Signature=adhoc`、`TeamIdentifier=not set`；entitlements 0 字节 |
| `Info.plist` | `plutil -lint OK`；`NSAccessibilityUsageDescription` / `NSInputMonitoringUsageDescription` 文案与 Task 13 §8.5.4 一致 | `plutil -lint OK`；两键同左 |
| 独立只读挂载 DMG 复查 | — | DMG 内 `HuaAnWork.app` 的 prebuild SHA-256 与目录态一致（arm64 `b21ace26…` / x64 `551e34a3…`）、`strings` 死锁标记 `0`、`build/` ABSENT、`binding.gyp` ABSENT、modification notice 在、`THIRD_PARTY_NOTICES` 0 份、主可执行 fat `x86_64 arm64`；`hdiutil detach` 干净卸载，挂载点已删 |

- **B3 打包后复核**：打包后独立重跑 `verify:closure`（exit `0`，`1,123 ms`，TAP `4/4`，316 nodes）与 `verify:licenses`（exit `0`，`1,266 ms`，TAP `5/5`，`707 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later); notices verified`），日志 `/tmp/t13c-logs/B3-closure-after.log`、`/tmp/t13c-logs/B3-licenses-after.log`；`THIRD_PARTY_NOTICES.md` SHA-256 `5b61ee6e1d8137ef9bf3a98143a63280faee9274f8a188e348a4fb7b67de8e96`、`yarn.lock` SHA-256 `cc51a9567b2ec2c7029d10862fc273049ab6e64a3af6e4233ac101906f586c7b` 与打包前完全一致（零手改 notices / lockfile）；`git status` 仅本次 `acceptance.md` 修改。
- **合规事实（保持 `OPEN`，零手改 notices）**：`uiohook-napi@1.5.5` 外层 manifest 仍为 `MIT`（`package.json license=MIT`，`LICENSE` 1,073 B）；随包 `THIRD_PARTY_NOTICES.md` 仍不存在于 `.app`（macOS 包），生成器仅在仓库根/git 中输出 `uiohook-napi | 1.5.5 | MIT` 行；静态链接的 `libuiohook`（`LGPL-3.0-or-later`）属于 **2026-12-29 本仓库修改版**（修改说明见 `patches/uiohook-napi@1.5.5.patch` 中 `HuaAnWork MODIFICATION NOTICE (2026-12-29)` 及随包 `input_hook.c` 头部；对应 Yarn patch 由根 `package.json` `resolutions` 的 `uiohook-napi@npm:1.5.5` 与 `uiohook-napi@npm:^1.5.5` 两条解析：`patch:uiohook-napi@npm%3A1.5.5#./patches/uiohook-napi@1.5.5.patch`）。**真实随包情况**：patched C 源码（含 2026-12-29 modification notice）随包存在；`binding.gyp` 与 Yarn patch 文件不随 `.app`；完整 LGPL/GPL 文本、显著归属说明、构建/重链接说明均缺失；`sharp-libvips` 两包 `LICENSE` 缺失问题（Task 13 §11.2）未变。LGPL-3.0-or-later 义务仍需 owner/法务裁决（禁止手改 `THIRD_PARTY_NOTICES.md`），保持 **`OPEN`**。

### 15.4 C/D 真机复验

#### 15.4.1 C. 真实产品 OS 正向 + 隐私负对照 + 停机/退出（隔离 Electron 加载同一源码构建的 `lib/main.js`）

- 运行时：完成 §15.2 A 与 §15.3 B 之后，用同一源码 HEAD 的 `dsh-plugin-huaanwork/lib/main.js` 启动 workspace `node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`（`--remote-debugging-port=<free> --user-data-dir=<隔离> --disable-gpu --no-first-run --disable-background-timer-throttling --disable-renderer-backgrounding`）；环境 `DSH_HOME=<隔离 mktemp>`、`DSH_TELEMETRY_DISABLED=1`、`ELECTRON_ENABLE_LOGGING=1`，显式删除 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` / `HUAANWORK_ACCEPTANCE_HOOKS`。默认开启（隔离 `huaanwork-settings.json` 不含 `skill_discovery_enabled` 键）；真实 worker + Host + collector + index。模型连接字段仅从日常 `~/.huaanwork/profiles/desktop/huaanwork-settings.json` 只读复制（`https://api.deepseek.com` / `deepseek-flash`，密钥全程注册进内存脱敏表，不打印/不落盘/不提交）。驱动脚本位于 `/tmp/t13c-verify-driver/`（本轮新写/适配），证据 JSON 位于 `/tmp/t13c-verify-evidence/run/`，日志位于 `/tmp/t13c-verify-logs/`；temp profile 目录已全部物理删除（清理回执 `/tmp/t13c-verify-evidence/cleanup-receipt.json`）。
- 隔离根（全部 `mkdtemp` 新建；**C 主运行**）：`DSH_HOME=/tmp/t13c-verify-c-home-oX8iuY`、`userData=/tmp/t13c-verify-c-extra-2hQgf1/user-data`、合成工作区 `/tmp/t13c-verify-c-extra-2hQgf1/workspace`、合成文档 `/tmp/t13c-verify-doc-zs9Mzn/{mnotes-6c14bb.txt,mboard-6c14bb.txt}`、本地 HTML `/tmp/t13c-verify-html-HHW3AJ/nbview-6c14bb.html`；主进程 PID `46872`（CDP `58094`，启动 `05:56:25.496Z`，结束 `06:14:46.992Z`）。**C.6 聚焦复跑**：`DSH_HOME=/tmp/t13c-verify-c6-home-svvqUF`、`userData=/tmp/t13c-verify-c6-extra-AEkDbv/user-data`、主进程 PID `51186`（CDP `58641`，`06:15:42.395Z` → `06:15:54.896Z`）。C.1–C.4 使用 C 主运行；C.6 因主运行 C.6 步骤的**驱动侧缺陷**（① 纯驱动侧：`settings-menuitem` 严格等值 `'设置'` 未匹配实际文本 `'设置⌘,'`，未点击到开关；② 驱动额外要求生产探针在 Electron 前台时返回 `probe.query()=ok`，而本机该探针对默认 Electron/Chromium 前台返回 `unavailable`（`CGWindowList`/`NSWorkspace` 均已指向主进程 PID `46872`）——驱动侧不应以此作为 C.6 测时前置条件，但该默认限制本身属产品覆盖缺陷，已单列为 §15.1、§15.7 `BLOCKED` 项）未执行测时，按同一源码构建另起 fresh 隔离实例（C.6 聚焦复跑）完成，全部产品侧事实见下。
- 安全门：屏幕未锁且 `kCGSSessionOnConsoleKey=true`（`readSessionState.safeUnlocked=true`），被动 TCC preflight `axTrusted=true / listenTrusted=true`（继承父终端，不修改 TCC、不读 TCC DB、不点权限弹窗），`unsafeWindows=[]`。每个合成点击/按键前都重验：屏幕未锁 + 无敏感/权限弹窗窗口 + 产品自带 `foreground-window` 探针前台 PID/应用名/窗口标题匹配本次唯一 tag + `CGWindowList` 最前 layer-0 owner 与前景 PID 一致；仅向自建窗口内部坐标输入。全程未向终端、密码框、真实用户文档、其它应用窗口输入。**未使用 Task 13A 的 raw hook harness 代替产品验收**；C.1 的真实产品 `observations.json` 即 OS-A/OS-B 修复在真实产品链路的复验。
- 正向上下文：**两个自建应用上下文**——`open -n -a TextEdit <合成 mnotes-6c14bb.txt>`（新单窗口实例 PID `47046`）与 `open -n -a CotEditor <合成 mboard-6c14bb.txt>`（新单窗口实例 PID `47059`），与开始前进程表比对确认均为新 PID（`preExistingEditorPids: {textEdit: [], cotEditor: []}`）。每轮 SOP：激活 TextEdit → 点击文本区 → 键入 12 个普通字母（`jkluiopjklui`）→ `Cmd+C` → 点击；激活 CotEditor → 同样四步。全程使用真实 HID 事件（`CGEventPost(kCGHIDEventTap)` / `CGEventCreateKeyboardEvent` + `CGEventSetFlags(0)`）。
  - 说明：未用浏览器作为正向第二上下文，因实测本机生产 `foreground-window` 探针对未开启 renderer accessibility 的 Chromium 窗口返回 `unavailable`（`AXFocusedApplication` 原始错误 `-25212 = kAXErrorNoValue`，见 `/tmp/t13c-verify-evidence/cft-probe.json`、`cft-raw-ax.json`；这不是 C.1 的阻断项——TextEdit + CotEditor 两个真实原生应用已满足「两个自建应用上下文」；该默认缺陷按 brief「若发现新的产品缺陷，停止该子项并报告 `BLOCKED`」单列为 §15.1、§15.7 的 `BLOCKED` 项）。
  - 真实产品进程事实：OS worker PID `46894` 经 `lsof -a -p <pid> -d txt` 确认映射 `uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node`（83,616 B）；初始 `skill_discovery_enabled=true`（磁盘无键）、`list.enabled=true`、`osObserverStatus={platform:'darwin',state:'active'}`。
- **C.1/C.2 结果（`PASS`）**：
  - warm-up 轮（不计入 5 个 measured）：产出 `os-episode:2026-12-29:1`，`completedAt=1798523833514`，`osAppIds=["app","coteditor"]`，`toolBackbone=["app:-","os:click","os:typing-burst","os:shortcut:mod+3675","os:copy","os:click","app:coteditor","os:click","os:typing-burst","os:shortcut:mod+3675","os:copy","os:click"]`，`intentSummary="os: app(mnotes-6c14bb.txt) -> coteditor(mboard-6c14bb.txt)"`，`clusterId=os-activity:7673a92ee6d07b6a`。
  - 5 个 measured attempt 全部 retained（`measuredAttemptsTotal=5`、`withRetainedUnit=5`、`without=0`），全部同一 cluster `os-activity:7673a92ee6d07b6a`；`osAppIds` 均为 `["app","coteditor"]`，backbone 均与 warm-up 相同（12 token，2 个应用 + 4 类 `os:` 语义），intent 均相同。
  - 5 条 measured units（`os-episode:2026-12-29:2` … `:6`，ID 分别为 `46c5e8fd-efb1-46fc-bfe3-8c4f0e3c784e`、`3373cbb1-75b1-4e5c-bd3e-9dd8985ff790`、`4ddd5ff7-d86f-4017-8234-f35dca04f8f7`、`25d502a8-a6f5-4cc6-9696-3382cbc3142b`、`dbbc06ef-7f36-4dae-93ed-1c9fd7cae3f6`；turnAnchorId 分别为 `f5e96c27-…`、`197ba445-…`、`3c1f5f06-…`、`536f3360-…`、`56aa420c-…`）实测 `completedAt`（真实墙钟、无时钟修改、无 store 注入、无预置候选、无内部 record API）：`1798523874121`、`1798524063587`、`1798524253224`、`1798524442962`、`1798524632763`；相邻间隔 `[189466, 189637, 189738, 189801] ms`（**全部 ≥180,000 ms**）。`qualityMeasuredEpisodeCount=5`、`countSpacedEpisodesSameDay3MinEquivalent=5`（index-store 阈值：单日 5 个彼此间隔 ≥3 分钟的 quality episode），`allAdjacentCompletedAtGapsGe3Min=true`。
  - 真实等待：每轮输入结束后真实空闲 34 s（跨 30 s `OS_IDLE_GAP_MS` 会话结算）并在磁盘 `observations.json` 观察到新 unit 后才进入下一轮；轮间以真实墙钟等待至上一 `completedAt + 183 s` 才开始下一轮输入（无任何时间加速/伪造）。
- **C.3 结果（`PARTIAL`，真实模型诚实 `skip`，reason 文本未捕获）**：
  - 第 5 个 measured unit 在 30 s 空闲结算后触发真实 `skill-discovery` 单槽后台运行并真实调用公网 `deepseek-flash`。磁盘状态证据（`/tmp/t13c-verify-evidence/run/c-os-acceptance-facts.json` `osModelBackground.stateAfter`）：`{"schemaVersion":1,"cooldowns":{"os-activity:7673a92ee6d07b6a":1799129466700},"suppressedFingerprints":[],"dailyQuotaDate":"2026-12-29","dailyRunsUsed":1}`；`osModelBackground.modelPollTimeline` 首次采样 `t=1798524667027`（早于 C.3 watcher `06:11:07Z` 启动）即已见该配额消耗与冷却，`dailyRunsUsedBefore/After=1->1` 为 watcher 启动后的采样。该隔离实例的 Host 日志已随 profile 目录在清理阶段一并删除（`cleanup-receipt.json` 中 `/tmp/t13c-verify-c-extra-2hQgf1` `stillExists:false`），故此处不复引日志摘录、不声称该摘录可复现（此前草稿中的 `session-title-service`/`session-projection-cache` 告警快照无保留副本，且与 Task 13 §10 O-4 同类的非致命告警）；槽已运行并写入 7 天冷却的事实以 `stateAfter` 为准。
  - 真实模型判定为 **`skip`**（非 propose）：`<profileDir>/skill-suggestions/state.json`（运行期 mode 600；profile 已随清理删除，内容保留于 `c-os-acceptance-facts.json` `osModelBackground.stateAfter`）落盘 `dailyRunsUsed: 1`、`dailyQuotaDate: "2026-12-29"`、`cooldowns: {"os-activity:7673a92ee6d07b6a": 1799129466700}` —— 该冷却值 = 槽运行时刻（约 `1798524666700`）+ **`604,800,000 ms`（7 天，`MODEL_SKIP_COOLDOWN_MS`）**，`suppressedFingerprints: []`；`skill-suggestions/items/` 不存在（0 个暂存候选 JSON）；`list.items=[]`；无任何 `os-activity` 候选落盘。
  - **诚实缺口**：模型 `skip` 的原始 `reason` 文本未捕获。原因：槽仅存活约 4 s（`get_cluster` 调用 → skip 决策 → runner `finally` 删除槽会话日志目录），而 C.3 的槽日志 watcher 在 positive summary 之后（`06:11:07Z`）才启动；此时槽已结束、`c-os-model-and-positive-partial.json` 中 `slotSnapshotsCount=0`、`emitDecisions=[]`、`osActivityCandidateCount=0`、`dailyRunsUsedBefore/After=1->1`。按 brief「若模型依据硬规则诚实 skip，保存其真实 reason 与运行记录……最终该子项据实判 PARTIAL/FAIL 并报告」——我们保存了真实运行记录（磁盘状态/API 的配额消耗、7 天 skip 冷却、0 候选），但无法给出未捕获的 reason 文本，不伪造 propose、不写暂存夹具、不修改内部状态重跑，子项如实判 **`PARTIAL`**。
  - 禁 GUI 脚本/审阅约束校验：由于真实模型未产出 `propose`，候选正文约束检查（无 `scripts/`、无 `mcpServers`/`mcp__*`、无 curl/wget、无 shell `-c`、无 AppleScript/osascript/Automator/GUI 脚本回放、`summarySteps` 3–5、正文 ≤8 KiB、`whenToUse` 单行）**无候选可校验**（`candidateConstraintsAllPass=null`），不写成 PASS；产品自带 `validateDiscoveryProposal` 与审阅/禁 GUI 脚本硬规则由既有 headless 测试覆盖（Task 12/13B 全绿），不计为真机候选校验通过。
- **C.4 结果（`PASS`，仅 `--force-renderer-accessibility` 对称条件下；干净归因；默认条件另列 `BLOCKED`）**：
  - 浏览器：`Google Chrome for Testing 151.0.7922.34`（`/Users/amonmiao/Library/Caches/ms-playwright/chromium-1234/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`），每个窗口独立 `mkdtemp` 新 `--user-data-dir`（`/tmp/t13c-verify-cft-incog-ud-2X91fp` 与 `/tmp/t13c-verify-cft-norm-ud-TVMgTE`，均已删）、本地 `file://` 合成 HTML（标题 `nbview-6c14bb.txt`，内容为虚构会议纪要整理板，不含敏感词，`htmlTitleContainsSensitiveWord=false`）；无真实 profile/历史/凭据/网络（`--disable-extensions --disable-component-update --disable-background-networking --disable-sync --disable-default-apps --no-pings --no-first-run --no-default-browser-check`）；无痕窗口追加 `--incognito`，且两窗口均追加 `--force-renderer-accessibility`（见下说明）以使本机 macOS 生产探针能观察到 Chromium 窗口（两窗口条件相同，归因对称）。
  - 夹逼正对照（TextEdit + CotEditor SOP）：无痕窗口前 `osUnits 6 → 7`（真实记录 1 条，`os-episode:2026-12-29:7`）；无痕窗口后 `osUnits 8 → 9`（真实记录 1 条，`os-episode:2026-12-29:9`）。
  - 无痕窗口（PID `49073`）：直接 AX 标题 `nbview-6c14bb.txt - Google Chrome for Testing（无痕）`；生产 `foreground-window` 探针在输入前返回 `{kind:'ok', pid:49073, appName:'Google Chrome for Testing', title:'…（无痕）'}`（标题命中 sanitizer `SENSITIVE_TITLE_RE` 的 `无痕`）；投递同类 SOP 输入后连续 9 次采样（`7,855 ms` … `47,866 ms`）：`osUnits` 恒 `7 → 7`，期间新增 `0` units，全库无任何含本 tag 的 unit（`unitsMentioningIncogTag=0`）。
  - 普通非无痕对照窗口（PID `49189`）：直接 AX 标题 `nbview-6c14bb.txt - Google Chrome for Testing`（不命中敏感正则）；生产探针 `{kind:'ok', pid:49189, appName:'Google Chrome for Testing', title:'…'}`；同类 SOP 输入后 9 次采样（`7,833 ms` … `47,841 ms`）在 `37,839 ms` 时 `osUnits 7 → 8`：真实产出一条 `os-activity` unit `os-episode:2026-12-29:8`，`completedAt=1798524774488`，`osAppIds=["google-chrome-for-testing"]`，`intentSummary="os: google-chrome-for-testing(nbview-6c14bb.txt - Google Chrome for Testing)"`，`toolBackbone=["app:google-chrome-for-testing","os:click","os:typing-burst","os:shortcut:mod+3675","os:copy","os:click"]`，`clusterId=os-activity:bd211480c2f0c211`。
  - 断言：`sandwichNonVacuousPositivePass=true`、`zeroPrivateWindowEventsBatchesUnits=true`、`normalNonPrivateChromiumAlsoRecordedZeroUnits=false`、`incognitoIsolatedSpecificFilterAttributionClean=true`、`fullSubitemPassCleanAttribution=true`、`partialConfounded=false`；两浏览器进程树均终止（`incognitoSurvivors=[]`、`normalChromiumSurvivors=[]`）；`dailyRunsUsed` 在 C.3 后与夹逼后均为 `1`（未触发额外模型调用）。负对照零结果由产品两层隐私过滤共同保证（worker sanitizer `SENSITIVE_TITLE_RE` 标题命中 + collector `isBlacklistedOsEvent` 第二层）；同时普通非无痕窗口同条件真实记录证明捕获链路有效（非空洞）。
  - 前置探针观察：不加 `--force-renderer-accessibility` 时，生产 `foreground-window` 探针对 CFT 普通/无痕窗口均返回 `unavailable`（原始 `AXFocusedApplication` 错误 `-25212 = kAXErrorNoValue`，`cft-probe.json` / `cft-raw-ax.json`；同期 `CGWindowList` 仍给出 `owner:"Google Chrome for Testing"`、`name:"rawprobe.txt"`）；叠加该标志后两窗口均恢复 `kind:'ok'`（`cft-forceax-probe.json`）。该默认行为属**本轮新发现的产品覆盖缺陷**（`foreground-window.ts:174–184` 探针只对 `-25204` 重试），已按 brief「若发现新的产品缺陷，停止该子项并报告 `BLOCKED`」作为独立子项判 `BLOCKED`（见 §15.1、§15.7）；本轮 C.4 的 `PASS` 因此只在此对称标志条件下成立，按任务边界未修产品代码。
- **C.5**：保持 `BLOCKED`（见 §15.5）。
- **C.6 结果（`PASS`，聚焦复跑；真实 UI 点击 + 真实 HID `Cmd+Q`）**：
  - 隔离：fresh `DSH_HOME=/tmp/t13c-verify-c6-home-svvqUF`、`userData=/tmp/t13c-verify-c6-extra-AEkDbv/user-data`，主进程 PID `51186`（CDP `58641`）。初始默认开启（磁盘无 `skill_discovery_enabled` 键、API `true`、`osObserverStatus.state=active`），OS worker PID `51206`（`lsof` 映射 `uiohook-napi.node` 83,616 B）。
  - UI 导航（真实 DOM 点击）：`.side-footer > button.user-row` → `[role="menuitem"]` 文本 `设置⌘,` → 设置导航 `权限` → 复选框 `input[type="checkbox"][aria-label="自动发现可复用技能"]` `checked=true`。
  - 关闭开关（`clickEval={clicked:true, wasChecked:true, checkedAfter:true}`——`run-c6.mjs:106–112` 在同一 `evaluate` 内同步读取 `cb.checked`，此时受控组件的 state→DOM 更新尚未刷入，故 `checkedAfter` 为点击瞬间的 DOM 读值而非结算状态；结算以随后的磁盘/API 事实为准）：点击 → `huaanwork-settings.json` 落盘 `skill_discovery_enabled:false`：**`2.678 ms`**；设置落盘 → 真实 OS worker PID `51206` 消失（1 ms 轮询 `kill(pid,0)` ESRCH）：**`4.673 ms`**；点击 → 真实 PID 消失：**`7.351 ms`**（≤150 ms 预算内，远早于 100 ms kill 定时器窗口 → `pidExitedBeforeKillTimerWindow=true`）；点击 → API `list.enabled=false && osObserverStatus.state='disabled'`：**`9.788 ms`**；3.2 s 轮询无 worker 重生；真实 UI 日志/产品日志无强制结束诊断（`forceKillDiagnosticInProductLogs=false`、`stopTimeoutDiagnosticInProductLogs=false`）→ **健康 worker 优雅 stop，无 SIGKILL**。`osObserverStatusAfter={platform:'darwin',state:'disabled'}`。
  - 真实 HID `Cmd+Q`：发送前核验（多轮重试直到稳定）`screen.safeUnlocked=true`、`CGWindowList` 最前 layer-0 owner = `51186` = 主 PID、`NSWorkspace` 最前 `51186`、`unsafePromptWindows=[]`、`lsappinfo front = ASN:0x0-0x820820:`；`postCmdCombo('q')`（`CGEventCreateKeyboardEvent` + FlagsChanged Command + `CGEventPost(kCGHIDEventTap)`）后：主进程退出 **`118.586 ms`**（≤1,000 ms）、全部关联进程清零 **`118.586 ms`**、`leftoverPids=[]`。
  - 退出后磁盘一致性：`huaanwork-settings.json` 可解析且 `skill_discovery_enabled=false`；`observations.json` 可解析；`userData/logs` 末尾含 **`dsh-plugin-desktop: Host supervisor final dispose complete`**。
- 清理（C 主运行 finally）：`instanceCleanupInFinally` 终止关联 PID `[46872,46914,46894,46879,46877,46876,46875]`（`remaining=[]`）；本轮新建的 TextEdit `47046`、CotEditor `47059` 均 SIGTERM 后确认退出（`aliveAfterSigterm=false`），未触碰任何既有/用户进程；C.6 聚焦复跑实例已自行退出（`residual=[]`）。

#### 15.4.2 D. 真实 `@agent` 根回合上卷（3 个不同根会话）

- 隔离：`DSH_HOME=/tmp/t13c-verify-d-home-sQOF4O`、`userData=/tmp/t13c-verify-d-extra-vMxmwh/user-data`、合成工作区 `/tmp/t13c-verify-d-extra-vMxmwh/workspace`（自建 `README.md` 与 `samples/sample-a..c.md` 虚构读书会样本）；主进程 PID `52665`（CDP `58662`）；回环 agent catalog `127.0.0.1:58661`（本机临时 HTTP server，单一合成只读代理 `legacy-reviewer`，权限 `read`/`glob`/`grep`，enabled，`/huaanwork/agent/invocable` 实测返回该条）。初始默认开启、`allow_network=true`、模型 `deepseek-flash`（真实 DeepSeek）。
- 3 个根会话（`POST /huaanwork/session/send`，`at:{name:'legacy-reviewer', clientMessageId}`，`cwd=workspaceDir`，`sessionWritableRootMatchesWorkspace=true`，HTTP 200）：
  - **R1** `huaanwork-ceec07af2fabe1a7-921175e8`（`clientMessageId=327df55b-42f1-4113-ba88-944e52743bb8`）：根日志 `turn/start turn=1 @1798524971769` → **`turn/end turn=1 completed @1798524973824`**（此时子运行 registry 采样 `1798524973563` 仍为 `phase=generating`（非终态）→ collector 延后不结算）；子会话 `7176b3f8-64a8-447b-a235-927d39156036` 真实调用 `glob` + `read`×4，**child `turn/end completed @1798524975702`**（registry `completed`，`endedAt=1798524975723`、`stopReason=completed`）；`agent/inbox/spliced @1798524975721` 回投 → **根续接 `turn/start turn=2 @1798524975721`、`turn/end turn=2 completed @1798524976676`**（此时 registry 已终端）→ collector 结算 **唯一 unit**：`turnAnchorId=327df55b-42f1-4113-ba88-944e52743bb8`（= 原 `clientMessageId`），`completedAt=1798524976676`，`intentSummary` 为完整原 prompt（含 `T13C-AGENT-ROLLUP-SYNTH`），`toolBackbone=["child:search","child:read:.md"]`，`hasChildSessions=true`，`contributingChildSessionIds=["7176b3f8-64a8-447b-a235-927d39156036"]`，`fileExtensions=[".md"]`，`explicitRefs=["@legacy-reviewer"]`，`hasStructuredConstraints=true`，`clusterId=main-session:5ec6e8fd19dd0795`。
  - **R3** `huaanwork-ceec07af2fabe1a7-7766f3ef`（`clientMessageId=0c7dc77b-6c6e-4ed6-a4da-5e15ff56418c`）：`turn/start 1 @1798525227912` → `turn/end 1 completed @1798525229669`（registry 采样 `1798525229392` 为 `generating` 非终态 → 延后）；子会话 `085f82d3-e209-4f6b-bbb0-8fdc053a974e` `glob`+`read`×4，child `turn/end completed @1798525232578`（registry completed `endedAt=1798525232602`）；`inbox/spliced @1798525232599` → **根续接 `turn/start 2 @1798525232599`、`turn/end 2 completed @1798525233424`**（registry 已终端）→ 唯一 unit：`turnAnchorId=0c7dc77b-6c6e-4ed6-a4da-5e15ff56418c`，`completedAt=1798525233424`，完整 prompt + `["child:search","child:read:.md"]` + `contributingChildSessionIds=["085f82d3-e209-4f6b-bbb0-8fdc053a974e"]`，同一 cluster `main-session:5ec6e8fd19dd0795`。
  - **R2** `huaanwork-ceec07af2fabe1a7-4e0338d4`（`clientMessageId=e6397dd3-c3b3-4e14-98f6-cfcb6ad65302`）：`turn/start 1 @1798524982123`；子会话 `13ce6902-8ce3-4848-98c5-3619c2962ecc` `glob`+`read`×4，**child `turn/end completed @1798524986702`**（registry completed `endedAt=1798524986716`）；子结果经 `agent/inbox/spliced target=next-step @1798524986716` 在**同一根 turn 内**回投（根模型在该回合内还自行调用了 glob/read/read 兜底），**根 `turn/end 1 completed @1798524990861`**（此时 registry 已终端）→ 唯一 unit：`turnAnchorId=e6397dd3-c3b3-4e14-98f6-cfcb6ad65302`，`completedAt=1798524990861`，完整 prompt（含 marker）+ `["child:search","child:read:.md"]` + `contributingChildSessionIds=["13ce6902-8ce3-4848-98c5-3619c2962ecc"]`，同一 cluster。R2 的根续接发生在同 turn 的 `next-step`（非独立 turn 2）；按「自有完整根回合结算」仍只产出 1 条 unit。驱动脚本 `waitFor` 原预期所有根均有 2 个 `turn/end`，对 R2 等待 240 s 超时后继续解码并按同一口径纳入（未导致重复/缺失 unit）。
- 磁盘 `observations.json`（SHA-256 `b64e0acd342cb1a3987174df530ba2070bfbe838143137c683156b06a8e78b72`，mode 600）：`totalUnits=3`、`mainSessionUnitsTotal=3`、`unitsForThe3RootsCount=3`（**恰 3 条，不是 6**）；`clusterCounts={"main-session:5ec6e8fd19dd0795":3}`；`allInOneCluster=true`；`allChildSessionIdsAppearingAsUnitSessionId=[]`（0 个子会话 ID 被当作根 unit）；`contributingChildIdsFromUnits` 恰为 3 个子会话 ID。
- 真实后台判定与模型结果：第 3 条 unit 落盘后，真实 `skill-discovery` 单槽自动触发（槽日志快照 2 次，最后 19 事件）：`skill_discovery_get_cluster` 调用 `@1798525233902`、结果 `@1798525233911` 的 `<untrusted_observation>` 实测含 `clusterId="main-session:5ec6e8fd19dd0795"`, `sourceKind="main-session"`, **`triggerKind="cross-session"`, `hitCount=3`, `sessionCount=3`, `windowDays=14`**，`samples` 恰为上述 3 条合并 units（每条 `hasChildSessions=true`、`contributingChildSessionIds` 单个、`toolBackbone=["child:search","child:read:.md"]`、完整 root prompt）。以产品只读导出 `isClusterEligible` 复核：`onlyThreeMergedRootUnits='cross-session'`、`targetClusterAllMembers='cross-session'`。真实 `deepseek-flash` 随后**诚实 `skip`**：`state.json` 落盘 `dailyRunsUsed=1`、`cooldowns={"main-session:5ec6e8fd19dd0795":1799130037088}`（≈+604,800,000 ms = 7 天 `MODEL_SKIP_COOLDOWN_MS`），`pendingItemsFinal=[]`（0 候选；未预置建议、未改时间/内部状态）。`dailyRunsUsedFinal=1 ≤ 2`、pending 0 → 配额未刷爆。
- D 断言（`d-agent-rollup-facts.json` `verdicts`，全部 `true`）：`exactly3MainSessionUnitsFor3Roots`、`unitsAnchorMatchesOriginalClientMessageIdAndPromptPreserved`、`childBackboneCompleteAndChildIdsLinked`、`allInOneCluster`、`clusterJudgmentEvidenceFound`、`clusterJudgmentCrossSessionHit3Session3Found`、`candidateIfProposedDerivedOnlyFromMergedCluster`（本轮无候选，按无偏离判定）、`quotaBoundedNoFlood`、`zeroUnitsAttributedToChildSessionIds`、`productIsClusterEligibleCrossSessionOnThreeMergedUnits`。清理：主进程 `52665` 及其子进程被终止（`remaining=[]`），catalog server 关闭，`residualAssociatedProcessesAfterCleanup=[]`。
- 专家团：本轮未另做专家团真机类别（brief 允许：`@agent` 已覆盖原失败根回合路径，不冒称专家团真机另行通过）；`verify:expert-team` exit 0（§15.2）与 `expert-team-composition.spec.ts`（5 tests，含在全量 6676 中）仅为 headless 覆盖，不计作真机专家团通过。

#### 15.4.3 Task 13A 原生 `utilityProcess` smoke 引用说明

- 本轮未以 Task 13A 的 raw hook smoke 代替产品验收；C.1–C.6 全部走 Task 13A/13B 修复后的真实产品进程。C.1 的正向轨迹（真实产品 Host collector → `observations.json` 的 `os-activity` 单位）即为 OS-A/OS-B 修复在真实产品链路内的复验证据。

### 15.5 C.5 真实密码管理器负对照（保持 `BLOCKED`）

- 本机存在 `/Applications/1Password 7.app`，但全程未启动、未触碰任何真实密码管理器/Keychain/真实浏览器用户 profile；未提供专用合成保险库环境。真实密码管理器负对照保持 **`BLOCKED`**（不伪称 PASS、不以测试替身冒充）。

### 15.6 E. 合规状态（保持 `OPEN`，零手改 notices）

- `uiohook-napi@1.5.5` npm manifest 仍写 `MIT`；`THIRD_PARTY_NOTICES.md` 仍由生成器输出并在 `:687` 将 `uiohook-napi` 列为 `MIT`（未手改，SHA-256 `5b61ee6e1d8137ef9bf3a98143a63280faee9274f8a188e348a4fb7b67de8e96` 打包前后一致）。
- 静态链接 `libuiohook`（`LGPL-3.0-or-later`）现已包含本仓库 **2026-12-29 修改**；对应 Yarn patch 为根 `package.json` `resolutions` 中 `uiohook-napi@npm:1.5.5` / `uiohook-napi@npm:^1.5.5` → `patch:uiohook-napi@npm%3A1.5.5#./patches/uiohook-napi@1.5.5.patch`；修改说明（`HuaAnWork MODIFICATION NOTICE (2026-12-29)`）已写进 patched C 源并随包（`.app` 内 `libuiohook/src/darwin/input_hook.c`）。
- 随包缺口（§15.3 物理实测）：`binding.gyp` 与 Yarn patch 文件不随 `.app`；无完整 LGPL/GPL 文本、无显著归属说明、无重链接/构建说明；`THIRD_PARTY_NOTICES.md` 不在 macOS `.app`。**`verify:licenses` 绿灯不等价于 LGPL 义务已满足**；本项为 `OPEN` 发版合规阻断，须 owner/法务裁决后改生成器与打包配置并用 `verify:notices` 重生成，严禁手改。

### 15.7 未决项、新观察与清理

- **未执行 / 保持 `BLOCKED`**：Windows 实机门禁（首次披露、确认后钩子、UIPI 跳过、Windows 安装包）；macOS 签名+公证干净系统 TCC（签名 entitlements 实嵌、干净系统授权列表、`NSInputMonitoringUsageDescription` 最终裁决、TCC 身份稳定性）；真实密码管理器负对照（C.5）；**默认（未强制 renderer accessibility）Chromium/Electron 前景窗观察**（本轮新发现产品覆盖缺陷，详见下一节）。
- **`BLOCKED` 新发现产品缺陷：macOS 生产 `foreground-window` 探针对默认 Chromium/Electron 窗口返回 `unavailable`（请 owner 裁决；未修产品代码）**：探针 darwin 路径只在 `AXFocusedApplication` 返回 `-25204 = kAXErrorCannotComplete` 时做一次 `CGWindowListCopyWindowInfo` 预热重试（`dsh-plugin-huaanwork/src/os-observer/foreground-window.ts:174–184`），其余任何非 0 状态直接返回 `unavailable`；对默认 Chrome for Testing 普通/无痕窗口该调用返回 `-25212 = kAXErrorNoValue`（`cft-probe.json` / `cft-raw-ax.json`），OS worker 在脱敏前即丢弃全部事件（`os-observer-worker.ts:31–32` `emitAction` 内 `const win = probe.query(); if (win.kind !== 'ok' || win.pid === selfPid) return`）——即真实用户默认 Chrome 窗口在 macOS 上不会被 OS 观察采集；产品自身 Electron 窗口同样返回 `unavailable`（主运行 C.6 前置 `axFocusedAppProbe={"kind":"unavailable"}`，PID `46872`，`c-os-acceptance-facts.json`）。`cft-raw-ax.json` 显示 `CGWindowList` 仍能给出这些窗口的 owner/name（`owner:"Google Chrome for Testing"`、`name:"rawprobe.txt"`），故产品侧以 `CGWindowList` 判定前景窗是可行方向，属产品覆盖缺陷而非不可改变的平台限制。按 brief「若发现新的产品缺陷，停止该子项并报告 `BLOCKED`」，本项判 **`BLOCKED`**；C.4 的 `PASS` 仅在普通/无痕两 CFT 窗口同加 `--force-renderer-accessibility` 的对称条件下成立（见 §15.4.1）。是否在探针中兼容 `-25212`/Chromium bundle 或加入 `CGWindowList` 回退，请 owner 裁决；本轮按任务边界未改产品代码。
- **发版合规 `OPEN`**：静态 `libuiohook`（LGPL-3.0-or-later，含 2026-12-29 修改）的归属/许可证全文/源码与重链接义务；`sharp-libvips` 许可证文件缺失；macOS `.app` 无 `THIRD_PARTY_NOTICES.md`。
- **本轮其他新观察（非阻断、请 owner 知悉；未修产品代码）**：
  1. **C.3 模型 `skip` reason 文本未捕获**（§15.4.1）：真实模型诚实 skip 已由配额/7 天冷却/磁盘状态证实，但具体 reason 文本随槽会话日志被 runner 清理；如需完整 reason，应在下一轮验收把槽日志 watcher 提前到阈值轮开始前（不属于本轮可重试改状态的范围）。
  2. **R2 根续接形态**：真实模型在 R2 中对 `@legacy-reviewer` 派发后没有等待子结果，先自行调用了 glob/read/read，并在同一 turn 内接收子结果后完成；其 unit 仍唯一且归并正确，但与 R1/R3 的两段 turn 形态不同（见 §15.4.2）。
  3. **既有全量测试并行偶发**：A4a `skill-discovery-collector.spec.ts:1534` 的 `changedMock` 断言在并行全量下偶发失败，隔离 57/57 与全量重跑 6676/6676 通过（见 §15.2）；未改测试/产品代码，建议后续排除该测试时序竞态。
- **清理与副作用（全量披露）**：
  - 本轮创建的全部隔离临时目录已 `rm -rf` 并逐个核对 `stillExists:false`（回执 `/tmp/t13c-verify-evidence/cleanup-receipt.json`）：`/tmp/t13c-verify-c-home-oX8iuY`、`/tmp/t13c-verify-c-extra-2hQgf1`、`/tmp/t13c-verify-c6-home-svvqUF`、`/tmp/t13c-verify-c6-extra-AEkDbv`、`/tmp/t13c-verify-cft-incog-ud-2X91fp`、`/tmp/t13c-verify-cft-norm-ud-TVMgTE`、`/tmp/t13c-verify-d-home-sQOF4O`、`/tmp/t13c-verify-d-extra-vMxmwh`、`/tmp/t13c-verify-doc-zs9Mzn`、`/tmp/t13c-verify-html-HHW3AJ`（另测试探针产生的 `/tmp/t13c-verify-cfttest-*`、`/tmp/t13c-verify-cftraw-*`、`/tmp/t13c-verify-editortest-*`、`/tmp/t13c-verify-html-*` 由脚本 `finally` 删除且复查无残留；DMG 临时挂载点 `/tmp/t13c-verify-dmgmp.*` 与官方 `dsh-desktop-dmg-smoke-*` 均已卸载删除）。
  - 进程核查：无任何本轮 Electron、uiohook/OS worker、TextEdit、CotEditor、Chrome for Testing 残留（`daily-after-check.json` 各列表为空）；C 主运行自建的 2 个编辑器单窗口实例已精确 SIGTERM 退出；未用 `pkill TextEdit`/全局 `pkill Electron`；`/Applications/HuaAnWork.app` 从未启动（`installedHuaAnWorkApp=[]`；`pgrep` 恒 0）。
  - 日常未触碰铁证（`daily-baseline-mtimes.json` 与 `daily-after-check.json` 比对全部 `unchanged:true`）：`~/.huaanwork`（`2026-12-27T02:03:42.983Z`）、`~/.huaanwork/profiles/desktop/huaanwork-settings.json`（`2026-12-25T13:01:24.164Z`）、`~/Library/Application Support/HuaAnWork`（`2026-12-27T03:13:59.076Z`）、`/Applications/HuaAnWork.app`（`2026-12-24T14:17:27.045Z`）均与运行前一致；日常不存在 `skill-discovery/`、`skill-suggestions/`。
  - 保留的非敏感证据/日志（不提交）：`/tmp/t13c-verify-evidence/`（facts JSON、inspection、secret-scan、目录树快照、清理回执）、`/tmp/t13c-verify-logs/`（driver/Electron/CFT 日志）、`/tmp/t13c-logs/`（Section A/B 门禁与打包日志）；`/tmp/t13c-verify-driver/` 驱动脚本。**密钥扫描**（`secret-scan.mjs`：内存精确匹配生产 `api_key` + `sk-…`/`Bearer <long>` 正则，扫描证据/日志目录与最终 `acceptance.md`，最终回执 `/tmp/t13c-verify-evidence/secret-scan.json` 记录 `2026-12-29T06:26:36.309Z`、69 文件 / 1,657,850 B，该次同时纳入本任务报告文件；此前一次 `/tmp/t13c-verify-logs/secret-scan-final.out` 为 `2026-12-29T06:25:28.627Z`、67 文件 / 1,627,423 B）：`VERDICT=CLEAN`（0 精确命中、0 `sk-` 令牌模式命中、0 Bearer 长令牌命中）；全程无真实个人/生产内容写入证据。
  - 未删除、未引用：prior dispatch 遗留的 `/tmp/skill-discovery-t13c-*`、`/tmp/t13c-*`（非本轮创建，本轮证据全部来自新的 `/tmp/t13c-verify-*` 运行）；Task 13/13A 既有 `/tmp/skill-discovery-t13-*`、`/tmp/t13a-os-smoke` 保留。
  - 构建副产物：`dsh-plugin-huaanwork/dist/`（`mac-arm64/HuaAnWork.app`、`mac-smoke/HuaAnWork-1.0.7-universal.dmg` + `mac-universal/HuaAnWork.app`，gitignored，~3.8 GB）保留供复核；`dsh-plugin-huaanwork/lib/` 由打包/门禁重建（gitignored）；`git status` 仅 `acceptance.md` 修改。

## 16. 2026-12-29 最终评审修复波（全修）— 修复后真机复验与证据

> 本节记录 owner 2026-12-29「全修」裁定（final whole-branch review Important #1–#4 + 5 个低风险 triage minors）的修复与复验。**§§0–15 全部历史章节逐字保留**；本节取代 §15.1 中「默认（未强制 renderer accessibility）Chromium/Electron 前景窗观察 `BLOCKED`」、§15.4.1 C.4 的 `--force-renderer-accessibility` 限定条件，以及 §15.6 第 3 条记录的 `skill-discovery-collector.spec.ts:1534` 并行偶发。§15.1 的 C.3 `PARTIAL`、Windows 实机 `BLOCKED`、macOS 签名+公证干净系统 TCC `BLOCKED`、C.5 真实密码管理器负对照 `BLOCKED`、LGPL 合规 `OPEN` 全部继续有效，本节不解除任何一项。

### 16.1 后修复波总览

| 项目 | 判定 | 证据/说明 |
| --- | --- | --- |
| 代码级/无头门禁（build、typecheck、全量 test、verify:closure、verify:licenses） | **`PASS`** | 产品/测试 HEAD `709dea629f`（修复提交 `39b7cfa02f` + `709dea629f`）；build/typecheck exit 0；全量 `vitest run` 395 passed / 4 skipped 文件、6690 passed / 14 skipped 测试；closure 4/4 + 316 nodes；licenses 5/5 + 707 packages（见 §16.3） |
| 真实产品 OS 观察：默认 Chromium（未加 `--force-renderer-accessibility`） | **`PASS`** | 隔离 `lib/main.js` + 真实 worker/sanitizer/Host collector；Chrome for Testing PID `74346` 无强制 accessibility 仍产出 `observations.json` os-activity unit（`google-chrome-for-testing`，见 §16.4 P1/P2） |
| 本地化非 ASCII 应用稳定标识 | **`PASS`** | 真实 TextEdit 进程 PID `74344` 的 raw appName 为「文本编辑」；unit `osAppIds` 含稳定 `app-65d1c37c27e5`，backbone 为 `app:app-65d1c37c27e5`，无 `app`、无 `app:-`（修复前 §15 中 5/5 实测单元均为 `["app","coteditor"]` / `app:-`，已消除） |
| 无痕负对照（默认 Chromium、未加 `--force-renderer-accessibility`） | **`PASS`** | 新隔离 user-data-dir + `--incognito`，本地合成 HTML；probe/直接 AX 标题均为 `sdd-priv-d15315.txt - Google Chrome for Testing（无痕）`；9 次采样（7,051–40,665 ms）osUnits 恒为 1，无新 unit、无含私有 tag unit；前后正对照均产出（非空洞，见 §16.4） |
| 状态真实性（`osObserverStatus`） | **`active`（探针回退生效）**；`degraded` 仅无头覆盖 | 首次/每次 burst 后/最终状态均为 `{platform:'darwin', state:'active'}`；未在真机强制制造探针不可用（不改 TCC），`active ↔ degraded` 有界 detail 迁移由单元/集成测试覆盖（§16.3） |
| C.4 无痕负对照（默认条件） | **`PASS`（取代 §15.4.1 的限定条件版本）** | 本轮不依赖 `--force-renderer-accessibility`；若 fallback 无法取得非空直接 AX 窗口标题则 fail-closed（单测） |
| `skill-discovery-collector.spec.ts:1534` 并行偶发 | **FIXED** | 断言移入 `vi.waitFor`；全量并行测试 PASS（6690 passed），隔离 collector spec 60/60 |
| C.3 真实模型后台槽 | **`PARTIAL`（保持不变）** | 见 §15.4.1；本轮未重跑真实模型判定 |
| C.5 真实密码管理器负对照 | **`BLOCKED`（保持不变）** | 安全边界：不触碰真实 1Password/Keychain/真实浏览器 profile；本轮同样未触碰 |
| Windows 实机验收 | **`BLOCKED`（保持不变）** | 无 Windows 主机；本轮仅 macOS dev-host |
| macOS 签名+公证干净系统 TCC（含 `NSInputMonitoringUsageDescription` 裁决） | **`BLOCKED`（保持不变）** | 本轮为无签名 dev Electron；未改 TCC、未点权限弹窗、未读 TCC DB |
| LGPL-3.0-or-later 静态 `libuiohook` 发版合规 | **`OPEN`（保持不变，阻断发版不阻断合并）** | 未手改 `THIRD_PARTY_NOTICES.md`（SHA-256 `5b61ee6e1d8137ef9bf3a98143a63280faee9274f8a188e348a4fb7b67de8e96` 与 §15.3 一致）；合规缺口见 §15.3/§15.6 与 `docs/tech-debt.md` |

### 16.2 本轮修改（代码 + 测试 + 隐私修正）

- **I1 macOS 前景探针回退 + 真实 degraded 状态**：
  - `src/os-observer/foreground-window.ts`：保留系统级 AX 主路径（含 `-25204` 一次预热重试）；`AXFocusedApplication` 失败（含默认 Chromium/Electron 的 `-25212 = kAXErrorNoValue`）时，`CGWindowListCopyWindowInfo(OnScreenOnly, NullWindowID)` 取前到后首个 layer-0 窗口的 owner PID/名称，再以直接按 PID 的 `AXUIElementCreateApplication` → `AXFocusedWindow`/`AXTitle` 读取完整窗口标题；直接 AX 标题缺失/为空一律 fail-closed `unavailable`。**不使用 `kCGWindowName`**：首轮真机复验证明 Chromium 的 CG 窗口名只有页面标题、不含 `（无痕）` 后缀，单用会把无痕窗口记入 `observations.json`（见 §16.4.1），故修复提交 `709dea629f` 改为直接 AX 标题（详见报告）。
  - 全部 FFI 保持零抛出：每次查询 `finally` 释放 CG 数组与 app/window/title 句柄；模块级 AX 属性与惰性 CG key 仅在 `dispose()` 释放一次。
  - `protocol.ts` 新增有界 `{type:'probe-health'; available:boolean}`；`os-observer-worker.ts` 连续 3 次探针 `unavailable` 才上报 `false`（`ok`/`uipi-skipped`/自 PID 恢复即上报 `true`，仅在状态变化时发送）；`supervisor.ts` 将 `ready` 子进程的持久不可用映射为 `degraded`（有界 detail `前台窗口探针持续不可用…`，≤300 字符），恢复时仅在自身探针降级原因下回到 `active`；stop/disabled/gate/crash/restart 清理该标志，原有重启预算、≤150 ms 停机、未回收保护、ready-before-active 不变。
- **I2 稳定非空 ASCII appId**：新增 `src/os-observer/app-id.ts`（`deriveOsAppId` / `normalizeOsAppName`）；纯 ASCII 保持既有 slug（`My Editor.exe` → `my-editor`、`CotEditor` → `coteditor`），含非 ASCII 或 slug 为空时用规范化 UTF-8 名称的 `sha256` 前 12 hex 生成 `app-<hash>`；worker 的 `app:<id>` 动作与 sanitizer 落库 `appId` 调用同一派生函数（「文本编辑」→ `app-65d1c37c27e5`、「备忘录」→ `app-890e0d58781d`）；sanitizer 黑名单仍按原始规范化名称匹配，标题黑名单/脱敏/128 code point 截断/self-PID 排除不变；`collector.ts` 的 `app:` 回退不再产出 `app:` 空 token。
- **I4 collector 并行偶发**：`skill-discovery-collector.spec.ts:1534` 的 `changedMock` 断言移入 `vi.waitFor`。
- **5 个捆绑 minor**：
  1. `collector.ts` `safeEndpointTier` 异常 catch 改为 fail-closed `local-lan`（测试：resolver 抛错 → unit `endpointTier='local-lan'`）。
  2. `collector.ts` `onOsActivityBatch` 在 `sort`/`trim`/黑名单前逐项校验 wire shape（有限 number timestamp、string appId/windowTitle/action 且 action 非空），畸形项/非数组批次静默丢弃零抛出（测试覆盖 null/undefined/数字/数组/NaN/Infinity/错误字段类型/空 action/乱序有效项）。
  3. `runner.ts` `get_cluster` 以紧凑 JSON 序列化并实测最终返回 payload 字节数，超过 24 KiB 从最旧样本裁剪（测试断言围栏内实际 JSON 字节 ≤24 KiB 且无 pretty-print 膨胀；4 样本仍满足预算）。
  4. `runner.ts` `whenIdle` 拒绝置位 `turnRejected`，不再按干净成功清除瞬时退避（测试：无 `firstError` 的 `whenIdle` 拒绝调用 `noteTransientFailure` 且不调用 `clearTransientBackoff`）。
  5. `App.tsx` accept-suggestion 编辑器 `takenNames` 合并 `RESERVED_SKILL_NAMES`，与 `SkillsView.tsx` 对齐；UI 测试覆盖 `explore` / `skill-discovery` / `create-skill` 客户端拦截且零 accept RPC。

### 16.3 无头验证（精确 HEAD `709dea629f`）

- 产品/测试修复提交：`39b7cfa02f` `fix(skill-discovery): add macOS CG foreground fallback and stable localized app IDs`（14 文件，+1016/-91）；`709dea629f` `fix(skill-discovery): use direct app AX title in macOS CG foreground fallback`（2 文件，+151/-59）；两者均含 `Co-Authored-By: Kimi <noreply@anthropic.com>`。复验时工作树干净，`deepseek-harness/` submodule 零改动，`THIRD_PARTY_NOTICES.md` 零改动（SHA-256 `5b61ee6e…`，git blob `e9bac130…`）。
- 命令/退出/计数（日志保留在 `/tmp/finalfix-*.log`）：

| 命令 | exit | 结果摘要 |
| --- | --- | --- |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` | `0` | 5 个 tsconfig 全绿（`/tmp/finalfix-typecheck2.log` 为空输出） |
| `corepack yarn workspace dsh-plugin-huaanwork build` | `0` | `lib/main.js` SHA-256 `af512dda252096cd5bc889ba09e5b00de1e6e17ef10176e929a4461e26ecc90a`；`lib/os-observer/os-observer-worker.js` SHA-256 `c879ad34db079d4fcaeac5241f18e1eda2bb899f21c48f4b4b32769833c2be91` |
| `corepack yarn workspace dsh-plugin-huaanwork test` | `0` | 395 passed / 4 skipped 文件（399）；6690 passed / 14 skipped 测试（6704）；Start `15:10:15`，Duration `56.25s`（`/tmp/finalfix-test2.log`） |
| 聚焦套件 | `0` | os-observer 48/48 + worker 5/5（53/53）；collector 60/60；runner 43/43；client `skill-discovery-ui` 30/30 |
| `corepack yarn workspace dsh-plugin-huaanwork verify:closure` | `0` | TAP 4/4；`316 first-party nodes form a closed reachable runtime graph` |
| `corepack yarn workspace dsh-plugin-huaanwork verify:licenses` | `0` | TAP 5/5；`707 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later); notices verified` |

- 新增/更新的单元与集成测试：`tests/os-observer/os-observer.spec.ts`（locale appId 固定 hash/互异/黑名单、`app:<id>` 不再 `app:-`；macOS `-25212` CG 回退 owner PID/名称/直接 AX 标题、首个 layer-0 PID 无效/非层 0/无窗口/空标题 fail-closed、永久 `-25204` 回退、句柄释放与 dispose 幂等、回退结果经 sanitizer 标题黑名单/截断/本地化 appId、probe-health `active ↔ degraded` 与 stop 复位、协议新消息、目录清单）、`tests/os-observer/os-observer-worker.spec.ts`（连续 3 次 unavailable 才发 `probe-health:false`、恢复 `true`、自 PID/uipi-skipped 健康语义、本地化应用 64 事件 batch 的共享 appId/action）、`tests/huaanwork-host/skill-discovery-collector.spec.ts`（endpoint fail-closed、畸形 IPC 批次、本地化 appId backlog）、`tests/huaanwork-host/skill-discovery-runner.spec.ts`（whenIdle 拒绝退避、get_cluster 实际 JSON 字节预算）、`tests/client-huaanwork/skill-discovery-ui.spec.tsx`（保留名拦截）。

### 16.4 真机复验（隔离真实产品，`2026-12-29T07:11:18.529Z–07:13:28.212Z`）

- 环境：macOS `27.0.1` / Darwin `27.0.0` arm64，Node `v22.23.2`，Corepack Yarn `4.18.0`，Electron `44.0.0`；同一源码构建的 `dsh-plugin-huaanwork/lib/main.js`（SHA-256 `af512dda…`）与 `lib/os-observer/os-observer-worker.js`（SHA-256 `c879ad34…`）；`uiohook-napi.node` 83,616 B 经 `lsof -a -p 74217 -d txt` 确认映射。安全门：开始与每个合成输入前均 `safeUnlocked=true`（未锁屏）、被动 TCC preflight `axTrusted=true / listenTrusted=true`（继承父终端，未改 TCC、未读 TCC DB、未点弹窗）、`unsafeWindows=[]`；仅向自建唯一命名窗口输入；未向终端/密码框/真实文档/其它用户窗口输入；未使用 raw hook harness 代替产品验收。
- 隔离：全新 `mktemp` 目录 `DSH_HOME=/tmp/sdfix-verify-home-DZ2xW4`、`extraRoot=/tmp/sdfix-verify-extra-wEFUVz`（`userData`、`workspace`）、`htmlDir=/tmp/sdfix-verify-html-m3xwFx`、`docDir=/tmp/sdfix-verify-doc-SXUr4D`、浏览器独立 profile `/tmp/sdfix-verify-ud-norm-SvQVj3` 与 `/tmp/sdfix-verify-ud-priv-Rpt2I0`；全部为合成文本/本地 `file://` HTML；**未读取日常 profile**：隔离 `huaanwork-settings.json` 使用合成离线占位模型（`base_url=http://127.0.0.1:9/v1`、`model=synthetic-offline`、`api_key=""`、`allow_network=false`），本轮未发起任何真实模型调用。主进程 PID `74197`（CDP `61993`），初始默认开启（磁盘无 `skill_discovery_enabled` 键、API `true`、`list.enabled=true`、`allow_network=false`），OS worker PID `74217`；启动后与全部阶段 `osObserverStatus` 均为 `{platform:'darwin', state:'active'}`（未出现 degraded，未伪造状态）。
- **P1 正对照（本地化 TextEdit + 默认 Chromium）**：TextEdit PID `74344`（`open -n -a TextEdit <合成文档>`，非既有进程；raw appName「文本编辑」，探针 `{kind:'ok', pid:74344, appName:'文本编辑', title:'sdd-doc-d15315.txt'}`）；Chrome for Testing `151.0.7922.34` PID `74346`（全新 profile，**未加** `--force-renderer-accessibility`，spawnargs 确认；探针 `{kind:'ok', pid:74346, appName:'Google Chrome for Testing', title:'sdd-norm-d15315.txt - Google Chrome for Testing'}`，直接 AX 标题一致）。两窗口依次安全输入 burst（click、12 个普通字母、Cmd+C、click；每步前重验屏幕/无敏感窗/probe PID+标题/CG front layer-0 owner/直接 AX 标题）后等待 30 s idle + flush：新增 1 个 os-activity unit `id=438e357e-ceeb-4e07-a17b-884e2ac6aa54`、`sessionId=os-episode:2026-12-29:1`、`completedAt=1798528291856`（`2026-12-29T07:11:31.856Z`）、`osAppIds=["app-65d1c37c27e5","google-chrome-for-testing"]`、`toolBackbone=["app:app-65d1c37c27e5","os:click","os:typing-burst","os:shortcut:mod+3675","os:copy","os:click","app:google-chrome-for-testing","os:click","os:typing-burst","os:shortcut:mod+3675","os:copy","os:click"]`、`intentSummary="os: app-65d1c37c27e5(sdd-doc-d15315.txt) -> google-chrome-for-testing(sdd-norm-d15315.txt - Google Chrome for Testing)"`、`explicitRefs=["app:app-65d1c37c27e5","app:google-chrome-for-testing"]`、`fileExtensions=[".txt"]`、`clusterId=os-activity:8eace9c57e5c891f`；无 `app:-`、无 `app`、无 `app:app`；burst 后与 settle 后状态均 `active`。
- **N 无痕负对照（默认 Chromium，无强制 accessibility）**：新 profile PID `74412`，flags 含 `--incognito` 且**不含** `--force-renderer-accessibility`，本地合成 HTML `sdd-priv-d15315.txt.html`（标题本身不含敏感词）；探针与直接 AX 标题均为 `sdd-priv-d15315.txt - Google Chrome for Testing（无痕）`（命中 `SENSITIVE_TITLE_RE`）。同类 burst 后连续 9 次采样（`7,051 … 40,665 ms`）`osUnitsCount` 恒为 `1`（无新增），`newUnitsDuringPrivateWindow=[]`、`unitsMentioningPrivateTag=0`、`newOsUnitsAfterBaseline=[]`；状态 `active`；浏览器进程树清理后 `survivorsAfterKill=[]`。
- **P2 负对照后正对照（非空洞）**：再次在 TextEdit + 默认 Chromium 两窗口 burst（`07:12:47.013Z` 起）后 settle：新增 1 个 os-activity unit `id=58c25afd-9b54-4a7f-9b5c-c60ffbe287d1`、`sessionId=os-episode:2026-12-29:2`、`completedAt=1798528373153`（`2026-12-29T07:12:53.153Z`）、`osAppIds`/backbone/intent/clusterId 同 P1；`osUnitsTotalAfter=2`；状态 `active`。磁盘 `observations.json`（此刻路径 `/tmp/sdfix-verify-home-DZ2xW4/profiles/desktop/skill-discovery/observations.json`）SHA-256 `dff9b4292beb0c1971fc7320c34fbd872916a14090ba9559a9aa229f2055d900`，`totalUnits=2`、`osUnits=2`。全部断言为真，`verdict=PASS`；证据 JSON `/tmp/sdfix-verify-evidence/run/sdd-osprobe-facts.json`。
- **16.4.1 首轮真机发现并修复的隐私缺陷（保留证据）**：修复前首轮（同 HEAD 前一提交 `39b7cfa02f`）中，默认 Chromium 无痕窗口的 CG `kCGWindowName` 为 `sdd-priv-b9b748.txt`（仅页面标题、无 `（无痕）` 后缀），直接 AX 标题为 `sdd-priv-b9b748.txt - Google Chrome for Testing（无痕）`；旧回退误用 CG 名称，产出 `os-episode:2026-12-29:2`（`osAppIds=["google-chrome-for-testing"]`、`intentSummary="os: google-chrome-for-testing(sdd-priv-b9b748.txt)"`），无痕负对照 `zeroPrivate=false`。首轮证据保留于 `/tmp/sdfix-verify-evidence/run/sdd-osprobe-firstrun-privacy-finding.json`；随后提交 `709dea629f` 改为仅使用直接应用 AX 标题并在缺失时 fail-closed，重新运行得到上述 `PASS`。

### 16.5 清理、日常未触碰与密钥扫描

- 隔离进程全部按精确 PID 清理（未用全局 `pkill`，未触碰 `/Applications/HuaAnWork.app`）：Electron/adopted 进程 `killedPids=[74197,74224,74217,74204,74201,74200,74199]`、`remaining=[]`、`elapsedMs=294`；普通 Chrome for Testing PID `74346` 清理 `survivors=[]`；无痕 PID `74412` `survivorsAfterKill=[]`；TextEdit PID `74344` `commandBeforeKill=/System/Applications/TextEdit.app/Contents/MacOS/TextEdit`、`aliveAfterSigterm=false`。清理后 `ps` 检查 `installedHuaAnWorkApp=0`、`ourElectronInstances=0`、`osObserverWorkers=0`、`textEdit=0`、`chromeForTesting=0`、`anySdfixVerify=0`。
- 清理回执 `/tmp/sdfix-verify-evidence/cleanup-receipt.json`（`2026-12-29T07:14:00.763Z`）：本轮创建的 6 个隔离目录（home、extra、html、doc、norm ud、priv ud）全部 `stillExists:false`；`remainingSdfixVerifyTmpDirs=[]`；仅保留非提交审计目录 `/tmp/sdfix-verify-driver`、`/tmp/sdfix-verify-evidence`、`/tmp/sdfix-verify-logs`。
- 日常未触碰（`daily-after-check.json`，`allDailyUnchanged=true`）：`~/.huaanwork`（mtime `2026-12-27T02:03:42.983Z`）、`~/.huaanwork/profiles/desktop/huaanwork-settings.json`（`2026-12-25T13:01:24.164Z`）、`~/Library/Application Support/HuaAnWork`（`2026-12-27T03:13:59.076Z`）、`/Applications/HuaAnWork.app`（`2026-12-24T14:17:27.045Z`）及 `Info.plist` 均与运行前逐字段一致；日常仍不存在 `skill-discovery/`、`skill-suggestions/`；`/Applications/HuaAnWork.app` 从未启动。
- 密钥扫描：扫描 `/tmp/sdfix-verify-evidence`、`/tmp/sdfix-verify-logs`、`/tmp/sdfix-verify-driver` 与本 `acceptance.md`（`sk-…` 令牌模式、`Bearer <长令牌>`、高熵 `api_key`/token 赋值模式；本轮未加载任何生产密钥），回执 `/tmp/sdfix-verify-evidence/secret-scan.json`，判定 `CLEAN`（无真实密钥、无真实个人/生产内容）；`/tmp/sdfix-verify-logs/` 中 Electron/CFT 日志仅为合成运行记录。提交仅包含产品源码/测试、`docs/tech-debt.md`、本文件；不提交 `lib/`、`dist/`、`/tmp` 证据或 SDD 工作区。

### 16.6 仍保留的 `BLOCKED` / `OPEN` / `PARTIAL` 门禁（不得因本轮 PASS 解除）

1. **Windows 实机验收**：`BLOCKED`（无 Windows 主机；UIPI 跳过、首次披露、Windows 安装包/真实 host、跨机边界未跑）。
2. **macOS 签名+公证干净系统 TCC**：`BLOCKED`（签名 entitlements、全新系统授权列表/TCC 身份稳定性、`NSInputMonitoringUsageDescription` 是否保留的最终裁决仍待干净系统走查；本轮为 unsigned dev Electron）。
3. **C.5 真实密码管理器负对照**：`BLOCKED`（安全边界，未触碰真实密码管理器/真实浏览器 profile；需专用合成保险库环境才可执行）。
4. **C.3 真实模型后台槽**：`PARTIAL`（§15.4.1 历史证据保持；本轮未重跑真实模型）。
5. **LGPL-3.0-or-later 静态 `libuiohook` 发版合规**：`OPEN`（阻断发版不阻断合并；见 §15.3/§15.6 与 `docs/tech-debt.md`；`THIRD_PARTY_NOTICES.md` 未手改）。
6. **已验证的产品限制（如实记录）**：macOS 回退依赖直接应用 AX 读取完整窗口标题；若某应用不暴露 `AXFocusedWindow`/`AXTitle` 或标题为空，探针 fail-closed 返回 `unavailable`，worker 连续 3 次不可用后 supervisor 会诚实显示 `degraded`（有界 detail）而非假报 `active`。本轮真机仅验证 TextEdit 与 Chrome for Testing 两个应用上下文；其它 Chromium/Electron 应用（VS Code/Slack 等）由单元测试的 `-25212` 回退路径覆盖，未逐应用真机验证。

### 16.7 与历史章节的关系

- 本节不删除、不改写 §0–§15 的任何历史结论；§15.1 的「默认 Chromium/Electron 前景窗观察 `BLOCKED`」与 §15.4.1 C.4 的 `--force-renderer-accessibility` 限定已被 §16.4 的真实产品复验取代，§15.6 第 3 条 collector 并行偶发已被 §16.2/§16.3 修复。
- §15.1 其余条目（C.3 `PARTIAL`、Windows/signed-TCC/C.5 `BLOCKED`、LGPL `OPEN`）与 §15.3/§15.6 的打包/合规事实继续作为当前门禁记录；`docs/tech-debt.md` 已同步登记本轮修复后的探针/标识行为、collector flake 关闭、Windows/TCC/C.5 阻塞与 LGPL OPEN。完整修复报告（命令、输出、设计决策、证据路径与清理）见 SDD 工作区 `.superpowers/sdd/2026-12-27-auto-skill-discovery-meta-skill/final-fix-report.md`（不提交）。
## 17. 2026-12-29 校准修复波定向真机复验（A1 / 非空洞正对照 / 无痕负对照）

> 本节按 `docs/superpowers/plans/2026-12-29-auto-skill-discovery-targeted-reverify-brief.md` 只验三项，不扩大范围。**§§0–16 全部历史章节逐字保留**，其中 §16.4 修复前 P1 主干里的 `"os:shortcut:mod+3675"` 正是本轮的对照基线，未被改写。本节不解除任何既有 `BLOCKED` / `OPEN` / `PARTIAL`。

### 17.1 三项判定总览

| # | 项目 | 判定 | 限定条件 / 依据 |
| --- | --- | --- | --- |
| 1 | **A1 / C4-b：单次 `Cmd+C` 不再产生 `os:shortcut:mod+<纯修饰键码>`** | **`PASS`** | **限定条件：macOS 27.0.1 dev-host 上的无签名 dev Electron 44.0.0；仅 TextEdit + Chrome for Testing 两个应用上下文；合成离线占位模型、无真实模型回合。** 本轮 2 个 os-activity 单元共 20 个 backbone token 中 `os:shortcut:*` 出现 **0** 次（`os:shortcut:mod+3675` 亦为 0），`os:copy` 恰为 **4** 次（每阶段 2 次 `Cmd+C` × 2 阶段），见 §17.4/§17.6 逐字数组 |
| 2 | **非空洞正对照：同轮合成输入确实产出 ≥1 个 `os-activity` 单元** | **`PASS`** | **限定条件同上（无签名 dev Electron、两个应用上下文、默认 Chromium 未加 `--force-renderer-accessibility`）。** P1 新增 1 单元、P2（负对照之后）新增 1 单元；`osUnitsCount` 0 → 1 → 2；两次 `--force-renderer-accessibility` 均未出现在 spawnargs |
| 3 | **无痕负对照不回归（默认 Chromium，无强制 accessibility）** | **`PASS`** | **限定条件同上；无痕标记仅来自浏览器后缀 `（无痕）`，页面标题本身不含敏感词。** 同类 burst 后 9 次采样（7,080–40,693 ms）`osUnitsCount` 恒为 `1`，再等 30 s idle 仍为 `1`；`newUnitsDuringPrivateWindow=[]`、`unitsMentioningPrivateTag=0`、`newOsUnitsAfterBaseline=[]` |

本轮总判定 `verdict=PASS`（三项全 PASS 且状态机诚实）。**未发现新的产品缺陷**，故无新增 `BLOCKED` 项。

### 17.2 被测产物、进程与隔离（全部为实测值）

- 复验 HEAD：**`c768bd206ddd6c2188af0c06a9a1c944b403fdea`**（分支 `feat/auto-skill-discovery`，worktree `.claude/worktrees/feat+auto-skill-discovery`；运行前后 `git status --short` 均为空，`deepseek-harness/` submodule 零改动）。
- 被测构建产物 SHA-256（本轮实测，未重新构建）：
  - `dsh-plugin-huaanwork/lib/main.js` → `4df444ee14098d44fd58e209dbd5f9254018c4545319fc52d7241d86172c30a5`（270,799 B）
  - `dsh-plugin-huaanwork/lib/os-observer/os-observer-worker.js` → `556df2beba59d1e92dcdc9ec3622a155c1889f3e62be339e00f89c3b1934f2ca`（27,076 B）
  - 静态确认被测 worker 含 A1 修复：`lib/os-observer/os-observer-worker.js:618` 构造 `modifierKeycodes`、`:632` `if (modifierKeycodes.has(ev.keycode)) return;`。
- 环境：macOS `27.0.1`（Build `26A434`）/ Darwin `27.0.0` arm64，Node `v22.23.2`，Electron `44.0.0`，desktop `1.0.7`；`THIRD_PARTY_NOTICES.md` SHA-256 `5b61ee6e1d8137ef9bf3a98143a63280faee9274f8a188e348a4fb7b67de8e96`（与 §15.3/§16.1 一致，本轮零手改）。
- 真实进程：Electron 主进程 **PID `69521`**（CDP 端口 `55722`），OS observer worker **PID `69554`**；worker 身份由 `lsof -a -p 69554 -d txt` 实证映射 `dsh-plugin-huaanwork/node_modules/uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node`（`83,616 B`）。合成应用进程：TextEdit **PID `69714`**（`open -n -a TextEdit`，`preExistingTextEditPids=[]`，非既有进程）、普通 Chrome for Testing **PID `69716`**、无痕 Chrome for Testing **PID `69910`**。
- 隔离：`DSH_HOME=/tmp/sdrev-home-l1sTro`（全新 `mktemp`）、`extraRoot=/tmp/sdrev-extra-e4DV15`（`user-data`、`workspace`）、`htmlDir=/tmp/sdrev-html-0xQv0a`、`docDir=/tmp/sdrev-doc-cmgmn9`、浏览器独立 profile `/tmp/sdrev-ud-norm-RtxIhL` 与 `/tmp/sdrev-ud-priv-I0kR1K`。启动 workspace `dsh-plugin-huaanwork/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron` 加载同一 HEAD 的 `lib/main.js`，参数 `--remote-debugging-port=55722 --user-data-dir=<隔离> --disable-gpu --no-first-run --disable-background-timer-throttling --disable-renderer-backgrounding`；环境 `DSH_TELEMETRY_DISABLED=1`、`ELECTRON_ENABLE_LOGGING=1`，**显式删除 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` / `HUAANWORK_ACCEPTANCE_HOOKS`**（驱动进程与子进程环境双侧删除）。
- **未读取日常 `~/.huaanwork` profile 的任何内容**：隔离 `huaanwork-settings.json` 使用合成离线占位模型 `base_url=http://127.0.0.1:9/v1`、`model=synthetic-offline`、`api_key=""`、`allow_network=false`（API 回读一致：`model=synthetic-offline`、`baseUrl=http://127.0.0.1:9/v1`、`allow_network=false`）。**本轮未发起任何真实模型调用**，未加载任何生产密钥。
- 默认开启：磁盘 `huaanwork-settings.json` 不含 `skill_discovery_enabled` 键（`diskHasSkillDiscoveryEnabledKey=false`），API `skill_discovery_enabled=true`、`list.enabled=true`；`sawWizard=false`。
- 合成输入通道：**koffi 调 `CGEventCreateKeyboardEvent` / `CGEventSetFlags` / `CGEventPost(0 = kCGHIDEventTap)`**，修饰键用 `CGEventSetType(ev, 12)`（`kCGEventFlagsChanged`）模拟真实硬件 Cmd 按下/抬起；鼠标用 `CGEventCreateMouseEvent` + `CGEventPost`。**CDP 仅用于只读读取产品 API（`Runtime.evaluate` 内 `fetch('/huaanwork/...')`）与登录，绝不用 CDP 派发键盘事件冒充 OS 级输入。**
- 驱动与证据（均不提交）：驱动 `/tmp/sdrev-driver/`（本轮唯一新驱动脚本 `run-reverify.mjs`，复用上一波已验证的 `lib.mjs` / `osNative.mjs` helper（仅替换隔离路径前缀），未新建其它基础设施）；事实 JSON `/tmp/sdrev-evidence/run/sdrev-facts.json`；磁盘观测副本 `/tmp/sdrev-evidence/run/observations-final.json`；日志 `/tmp/sdrev-logs/`。

### 17.3 每阶段时间戳与安全门（UTC）

| 阶段 | 时间戳 | 说明 |
| --- | --- | --- |
| 运行开始 | `2026-12-29T15:34:29.856Z` | 被动 preflight 通过后才继续 |
| Electron 启动 | `2026-12-29T15:34:29.953Z` | 主进程 PID `69521` |
| 就绪（登录 + 状态 settle + worker 识别） | `2026-12-29T15:34:35.350Z` | `osObserverStatus={platform:'darwin',state:'active'}`；worker PID `69554` |
| P1 开始 | `2026-12-29T15:34:37.577Z` | TextEdit burst `15:34:37.809Z–15:34:40.735Z`；普通 Chromium burst `15:34:40.987Z–15:34:43.867Z` |
| P1 结算完成 | `2026-12-29T15:35:46.468Z` | 单元落盘后再等 30 s idle 才读磁盘事实 |
| N（无痕）开始 | `2026-12-29T15:35:47.710Z` | burst `15:35:47.710Z–15:35:50.589Z` |
| N 结算完成 | `2026-12-29T15:36:58.414Z` | 9 次采样后再等 30 s idle |
| P2 开始 | `2026-12-29T15:36:58.837Z` | TextEdit burst `15:36:59.075Z–15:37:02.059Z`；普通 Chromium burst `15:37:02.311Z–15:37:05.156Z` |
| P2 结算完成 | `2026-12-29T15:38:07.755Z` | 同样 30 s idle 后读磁盘 |
| 运行结束（清理后） | `2026-12-29T15:38:09.855Z` | 进程清理见 §17.9 |

安全门（每次合成输入前逐条重验，任一条不满足即 `ABORT_NO_INPUT` 抛错停止输入）：

- 开始前被动 preflight：`screen={onConsole:true,locked:false,loginDone:true,safeUnlocked:true}`、TCC **被动** `AXIsProcessTrusted()=true` / `CGPreflightListenEventAccess()=true`（继承父终端授权；**未改 TCC、未读 TCC DB、未点任何授权弹窗**）、`unsafeWindows=[]`；worker 启动后复验 `unsafeWindowsAfterWorkerStart=[]`。
- 每个 burst 的每一步（click / 12 个普通字母 / `Cmd+C` / click）前均重验：屏幕未锁 → 无敏感/授权弹窗在场 → 产品同源探针 `kind:'ok'` 且 `pid` 与预期一致且标题含本轮唯一 tag → `CGWindowListCopyWindowInfo` 前到后首个 layer-0 窗口 owner PID 一致 → 按 PID 的 `AXUIElementCreateApplication` → `AXFocusedWindow`/`AXTitle` 直接标题一致 → 窗口 bounds 足够大。
- 输入对象只有本轮自建唯一命名窗口：`sdrev-doc-c7c9bf.txt`（TextEdit）、`sdrev-norm-c7c9bf.txt`（普通 CfT）、`sdrev-priv-c7c9bf.txt`（无痕 CfT）。**未向终端、密码框、真实用户文档或其它用户窗口输入；未触碰任何真实密码管理器 / 真实浏览器 profile。**
- 每次 burst 的固定动作序列：`click-1` → 12 个普通字母（`j k l u i o p j k l u i`，间隔 28 ms）→ 1.5 s 后 **单次 `Cmd+C`** → `click-2`。

### 17.4 P1 正对照（本地化 TextEdit + 默认 Chromium）— A1 的直接证据

探针返回（`{kind,pid,appName,title}` 逐字）：

- TextEdit：`{"kind":"ok","pid":69714,"appName":"文本编辑","title":"sdrev-doc-c7c9bf.txt"}`（raw appName 为非 ASCII 本地化名，派生稳定标识 `app-65d1c37c27e5`，与 §16.4 一致）。
- 普通 Chrome for Testing：`{"kind":"ok","pid":69716,"appName":"Google Chrome for Testing","title":"sdrev-norm-c7c9bf.txt - Google Chrome for Testing"}`；直接 AX 标题 `{err:0,title:"sdrev-norm-c7c9bf.txt - Google Chrome for Testing"}`；spawnargs **不含** `--force-renderer-accessibility`（`forcedAccessibilityFlagPresent=false`）。

新增单元（`osUnitsCount` **0 → 1**）：`id=8b16b0cf-2509-4f4b-b0d9-8bd6186386d0`、`sessionId=os-episode:2026-12-29:1`、`completedAt=1798558483662`（`2026-12-29T15:34:43.662Z`）、`osAppIds=["app-65d1c37c27e5","google-chrome-for-testing"]`、`clusterId=os-activity:12adaef3979ce7dc`、`fileExtensions=[".txt"]`、`explicitRefs=["app:app-65d1c37c27e5","app:google-chrome-for-testing"]`、`intentSummary="os: app-65d1c37c27e5(sdrev-doc-c7c9bf.txt) -> google-chrome-for-testing(sdrev-norm-c7c9bf.txt - Google Chrome for Testing)"`。

`toolBackbone` 逐字数组（10 token）：

```json
["app:app-65d1c37c27e5","os:click","os:typing-burst","os:copy","os:click","app:google-chrome-for-testing","os:click","os:typing-burst","os:copy","os:click"]
```

与 §16.4 修复前基线（`8dc14524fd`，12 token）逐 token 对照：

```json
["app:app-65d1c37c27e5","os:click","os:typing-burst","os:shortcut:mod+3675","os:copy","os:click","app:google-chrome-for-testing","os:click","os:typing-burst","os:shortcut:mod+3675","os:copy","os:click"]
```

**差集恰为两处 `"os:shortcut:mod+3675"`，其余 10 个 token 的顺序与内容逐一相同**（`app:` 稳定本地化标识、`os:click` ×4、`os:typing-burst` ×2、`os:copy` ×2 全部保留）。这说明消失的是虚假纯修饰键 shortcut，而不是整条 OS 通道或真实 `os:copy` 语义。

纯修饰键判据取自真实 `uiohook-napi` 模块（非硬编码猜测）：`{CapsLock:58, Ctrl:29, CtrlRight:3613, Alt:56, AltRight:3640, Shift:42, ShiftRight:54, Meta:3675, MetaRight:3676}`。本轮两个单元合计：`shortcutTokens=[]`、`pureModifierShortcutTokens=[]`、`hasMod3675=false`、`osCopyCount=4`、`osClickCount=8`、`typingBurstCount=4`。

burst 后与 settle 后 `osObserverStatus` 均为 `{platform:'darwin',state:'active'}`。

### 17.5 N 无痕负对照（默认 Chromium，未加 `--force-renderer-accessibility`）

- 全新独立 profile `/tmp/sdrev-ud-priv-I0kR1K`，PID `69910`，flags 含 `--incognito` 且 **不含** `--force-renderer-accessibility`（`forcedAccessibilityFlagPresent=false`）；页面为本轮自建本地 `file:///tmp/sdrev-html-0xQv0a/sdrev-priv-c7c9bf.txt.html`，**页面标题本身不含敏感词**（`htmlTitleContainsSensitiveWord=false`），无痕标记只来自浏览器后缀。
- 探针：`{"kind":"ok","pid":69910,"appName":"Google Chrome for Testing","title":"sdrev-priv-c7c9bf.txt - Google Chrome for Testing（无痕）"}`；直接 AX 标题 `{err:0,title:"sdrev-priv-c7c9bf.txt - Google Chrome for Testing（无痕）"}`；两者均命中敏感标题正则（`probeTitleMatchesSensitiveRe=true`、`directTitleMatchesSensitiveRe=true`）。
- 同类 burst 确实执行（`steps=["click-1","typed-12-plain-letters","cmd-c-copy","click-2"]`，每步安全门通过，末次 gate PID `69910` + `（无痕）` 标题），因此这是**非空洞负对照**。
- 采样（burst 起点起算）：`7,080 / 11,282 / 15,484 / 19,685 / 23,887 / 28,089 / 32,290 / 36,492 / 40,693 ms` 九次 `osUnitsCount` **恒为 1**；再等 30 s idle 后仍为 `1`（`osUnitsCountBefore=1`、`osUnitsCountAfter=1`、`countDidNotGrow=true`）。
- `newUnitsDuringPrivateWindow=[]`、`newOsUnitsAfterBaseline=[]`、`unitsMentioningPrivateTag=0`、`zeroPrivateEventsBatchesUnits=true`；状态 `active`。
- 附带观察（非缺陷）：本轮无痕窗口的 CG `kCGWindowName` 为 `无标题`（§16.4.1 那次为页面标题）。两者都不含 `（无痕）`，再次印证 §16.4.1 的结论——**只有直接应用 AX 标题携带无痕后缀**，CG 窗口名不可用于隐私判定。

### 17.6 P2 负对照之后的正对照（证明通道仍活）

`osUnitsCount` **1 → 2**；新增单元 `id=b5c4bb7f-f606-4a4f-86c4-197b4b49582f`、`sessionId=os-episode:2026-12-29:2`、`completedAt=1798558624952`（`2026-12-29T15:37:04.952Z`）、`osAppIds=["app-65d1c37c27e5","google-chrome-for-testing"]`、`clusterId=os-activity:12adaef3979ce7dc`、`intentSummary`/`explicitRefs`/`fileExtensions` 与 P1 同形。

`toolBackbone` 逐字数组（10 token，与 P1 完全一致）：

```json
["app:app-65d1c37c27e5","os:click","os:typing-burst","os:copy","os:click","app:google-chrome-for-testing","os:click","os:typing-burst","os:copy","os:click"]
```

`shortcutTokens=[]`、`osCopyCount=2`；burst 后与 settle 后状态均 `active`。

### 17.7 磁盘事实与状态机

- 磁盘 `observations.json`（此刻路径 `/tmp/sdrev-home-l1sTro/profiles/desktop/skill-discovery/observations.json`，清理前复制到 `/tmp/sdrev-evidence/run/observations-final.json`）：SHA-256 `cf3d9b37a75627a373022e184c9ae14c2a2b2549d2b9bbfe888621e3e73845c3`，`totalUnits=2`、`osUnits=2`，两条 backbone 逐字相同且均为 §17.4 的 10 token 数组。**判定同时取自磁盘与产品 API，不只读 UI。**
- `osObserverStatus`：启动后、P1 burst 后、P1 settle 后、无痕 burst 后、P2 burst 后、P2 settle 后、最终读取 **全部**为 `{platform:'darwin',state:'active'}`；本轮未出现 `degraded`（未人为制造探针不可用，未改 TCC）。`active ↔ degraded` 的有界迁移仍只有单元/集成覆盖。
- `osUnitsCount` 全轨迹：`0`（启动）→ `1`（P1）→ `1`（无痕全程 9 采样 + 30 s idle）→ `2`（P2）。

### 17.8 明确未验证 / UNIT-ONLY（不得因本节 PASS 而声称）

1. **本地化敏感应用拦截（`密码`/`钥匙串访问`/`凭据管理器`/`1Password 7` 等）：`UNIT-ONLY`，C.5 真实密码管理器负对照仍 `BLOCKED`。** 需要真实密码管理器，本轮**绝不触碰**；只有控制器用真实 `sanitizer.ts` 模块的模块级实证（28 敏感名拦截 / 23 正常名放行），**本节不声称其为真机验证**。
2. **空标题 / 超长标题 fail-closed：`UNIT-ONLY`。** 需要标题不可读的应用，无法自然构造；本轮两个应用上下文均能读到非空标题，未真机触发该分支。
3. **A2 win32 AltGr、A12 高层敏感窗 fail-closed 的 Windows 侧行为：未验证**（无 Windows 主机；本轮仅 macOS）。
4. **Windows 实机验收**：`BLOCKED`（保持不变）。
5. **macOS 签名 + 公证干净系统 TCC（含 `NSInputMonitoringUsageDescription` 裁决）**：`BLOCKED`（保持不变；本轮为无签名 dev Electron，授权继承父终端）。
6. **C.3 真实模型后台槽**：`PARTIAL`（保持不变；本轮用合成离线占位模型，未跑真实模型回合）。
7. **LGPL-3.0-or-later 静态 `libuiohook` 发版合规**：`OPEN`（保持不变，阻断发版不阻断合并）。
8. **其它 Chromium/Electron 应用（VS Code/Slack 等）逐应用真机上下文**：未验证，仍由单元测试的 `-25212` 回退路径覆盖。
9. **无头门禁本轮未重跑**：按 brief 禁止与真机实例并发，本轮**没有**运行 `corepack yarn check`、`check:mac-package`、`package:dir`、`typecheck`、`test` 中的任何一个；派发说明中这些门禁在本 HEAD 通过属控制器陈述，**本节不为其背书**。
10. 本轮只覆盖 brief 三项，**未**复验 §16 的其它子项（稳定 appId 只作为顺带一致观察、collector 并行偶发、UI 面修复、提案/接受守卫、脱敏回归等）。

### 17.9 清理、日常未触碰与密钥扫描

- 进程按精确 PID 清理（未用全局 `pkill`，未触碰 `/Applications/HuaAnWork.app`）：Electron/adopted `killedPids=[69521,69558,69554,69528,69525,69524,69523]`、`remaining=[]`、`elapsedMs=158`；普通 CfT `69716` `survivors=[]`；无痕 CfT `69910` `survivorsAfterKill=[]`；TextEdit `69714` `commandBeforeKill=/System/Applications/TextEdit.app/Contents/MacOS/TextEdit`、`aliveAfterSigterm=false`。
- 残留核验：`residualProcesses.ourElectronAssociatedAlive=[]`、`anyProcessWithOurDirs=[]`；清理后 `ps` 快照 `installedHuaAnWorkApp=[]`、`ourElectronInstances=[]`、`osObserverWorkers=[]`、`textEdit=[]`、`chromeForTesting=[]`、`anySdrevTmp=[]`（`/tmp/sdrev-evidence/daily-after-check.json`）。
- 清理回执 `/tmp/sdrev-evidence/cleanup-receipt.json`（`2026-12-29T15:39:19.340Z`）：本轮创建的 6 个隔离目录逐个 `stillExists:false` —— `/tmp/sdrev-home-l1sTro`、`/tmp/sdrev-extra-e4DV15`、`/tmp/sdrev-html-0xQv0a`、`/tmp/sdrev-doc-cmgmn9`、`/tmp/sdrev-ud-norm-RtxIhL`、`/tmp/sdrev-ud-priv-I0kR1K`；`remainingSdrevTmpDirs=[]`。仅保留非提交审计目录 `/tmp/sdrev-driver`、`/tmp/sdrev-evidence`、`/tmp/sdrev-logs`。
- 日常未触碰（`allDailyUnchanged=true`，运行前后逐字段一致）：`~/.huaanwork`（mtime `2026-12-27T02:03:42.983Z`）、`~/.huaanwork/profiles/desktop/huaanwork-settings.json`（`2026-12-25T13:01:24.164Z`，1,094 B）、`~/Library/Application Support/HuaAnWork`（`2026-12-27T03:13:59.076Z`）、`/Applications/HuaAnWork.app`（`2026-12-24T14:17:27.045Z`）及其 `Info.plist`（4,092 B）；日常仍不存在 `skill-discovery/`、`skill-suggestions/`；`/Applications/HuaAnWork.app` 从未启动。**全程未读取日常 profile 内容，只做 `stat` 级 mtime/size 核对。**
- **密钥扫描判定 `CLEAN`**：`/tmp/sdrev-evidence/secret-scan.json`（追加本节前一次 `2026-12-29T15:39:23.421Z`，16 文件 / 346,523 B；追加本节后再扫一次，回执被最终版覆盖）。扫描面为 `/tmp/sdrev-evidence`、`/tmp/sdrev-logs`、`/tmp/sdrev-driver` 与本 `acceptance.md`，模式为 `sk-…` 令牌、`Bearer <长令牌>`、高熵 `api_key`/token 赋值；三类命中均为 `0`。本轮未加载任何生产密钥，证据/日志只含合成运行记录与虚构文本。具体计数以回执为准（不在本节重复以免自指）。
- 提交面：本次仅提交本 `acceptance.md`（docs-only）。**未提交 `/tmp` 证据、`lib/`、`dist/`**（两者均在 `.gitignore` 内，`git check-ignore` 已核）；未 push、未开 PR、未改任何产品源码。

### 17.10 与历史章节的关系

- 本节不改写 §0–§16 的任何历史结论。**§16.4 中修复前的 `"os:shortcut:mod+3675"` 证据原样保留**，作为本轮 A1 的对照基线。
- 本节新增的唯一结论是：在 §17.1 写明的限定条件下，A1 在真实产品里生效（虚假纯修饰键 shortcut 消失、真实 `os:copy` 保留），且正对照非空洞、无痕负对照不回归。
- §15/§16 的 `BLOCKED` / `OPEN` / `PARTIAL`（Windows、签名+公证干净系统 TCC、C.5 真实密码管理器、C.3 真实模型槽、LGPL 合规）与 §17.8 的 `UNIT-ONLY` 项**全部继续有效**。

## 18. 2026-12-30 §11.6 修复波后 `package:dir` 重打包物理复验（关闭 `PENDING`）

> 本节仅记录选项 1（`C7-2`/`C9` Owner 裁定不做 + `package:dir` 重打包物理复验），**§§0–17 历史章节逐字保留**。

### 18.1 基线与命令结果

- **基线**：worktree `.claude/worktrees/feat+auto-skill-discovery`（分支 `feat/auto-skill-discovery`，`HEAD bd42ec5d3f` + 未提交 §11.6 修复工作树；未提交、未推送）。
- **Owner 裁定闭环（已落盘 `docs/tech-debt.md:50-51`）**：`C7-2`（不扩展 §7.3 冻结外联正则表）与 `C9`（不引入代际令牌改造 `runner.dispose()`，接受 `DESKTOP_SHUTDOWN_TIMEOUT_MS = 5_000` 硬退出兜底）已于 `2026-12-30` 裁定不做。

| 命令 | 结果 | 关键事实 |
| --- | --- | --- |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork package:dir` | **PASS**（exit 0，33 s） | `Prepared fs-ext 2.1.1 for Electron 44.0.0 (darwin-arm64, ABI 149)`；`Prepared patched uiohook-napi 1.5.5 (darwin-arm64)`；`packaged runtime inventory: 30620 files / 917,789,099 bytes`；`@electron/fuses` 已执行于 `dist/mac-arm64/HuaAnWork.app`；无签名（`identity explicitly is set to null`） |
| `node /tmp/t13c-verify-driver/inspect-app.mjs dist/mac-arm64/HuaAnWork.app /tmp/sd-pkg-reverify-2026-12-30.json` | **PASS** | 见 §18.2 物理核验表 |
| `workspace dsh-plugin-huaanwork verify:closure`（打包后） | **PASS**（exit 0） | TAP `4/4`；`316 first-party nodes form a closed reachable runtime graph.` |
| `workspace dsh-plugin-huaanwork verify:licenses`（打包后） | **PASS**（exit 0） | TAP `5/5`；`707 packages checked (10 bundled); 2 use notice-required licenses (LGPL-3.0-or-later); notices verified` |

### 18.2 `dist/mac-arm64/HuaAnWork.app` 物理产物实测（`asar:false`）

| 检查项 | 实测结果 |
| --- | --- |
| 全目录普通文件 / 字节 | `30,885` / `1,226,950,815` |
| 主可执行文件架构 | `Mach-O 64-bit executable arm64`（`lipo -archs` = `arm64`） |
| `uiohook-napi/prebuilds/darwin-arm64/uiohook-napi.node` | 存在，`83,616` B，`mode 755`，`arm64`，SHA-256 `3b45b266ec1aded89d523b43e3d73702a4e36ec5dc26b035c3bd180fb4f27a59`；`strings` 四项死锁标记 `0 / 0 / 0 / 0` |
| `uiohook-napi/prebuilds/darwin-x64/uiohook-napi.node` | 存在，`58,256` B，`mode 755`，`x86_64`，SHA-256 `551e34a300b2dd31ed6928bde8bff894a9ad3ed7909388018b41fc33c170e1fb`；`strings` 四项死锁标记 `0 / 0 / 0 / 0` |
| `uiohook-napi/build/` 与 `build/Release/` 影子二进制 | 均不存在（`false` / `false`） |
| `libuiohook/src/darwin/input_hook.c` | 存在（`52,947` B），含 `HuaAnWork MODIFICATION NOTICE (2026-12-29)` 与 `kCGEventTapOptionListenOnly` |
| `Info.plist` | `plutil -lint OK`；`NSAccessibilityUsageDescription` 与 `NSInputMonitoringUsageDescription` 均非空 |
| §11.6 修复代码入包核验（`.app/Contents/Resources/app/lib/`） | `maskLongToken`（`client.js`, `mask-secrets-lex3WkIO.js`）、繁体键 `密碼/密鑰/私鑰`（`client.js`, `mask-secrets-lex3WkIO.js`）、`reserved-session-id` + `sessionExitPlanMode` 守卫（`sessions-Croj3N31.js`）、收紧后的 ASCII `HTTP_URL_STRIP_RE`（`routes-BvrBukoD.js`）、共享 OS 状态文案（`client.js`）均已命中 |
| LGPL 缺口现状（诚实记录，未变） | `bindingGypExists: false`、`thirdPartyNoticesInApp: 0`、`shipsYarnPatchFile: false`；`lgplFullTextMatches` 仅命中 `libreoffice-kit` 两份 `LibreOffice-third-party.html` |

### 18.3 门禁变更声明

- **已关闭**：`C7-2` / `C9`（2026-12-30 Owner 裁定不做）；`package:dir` 重打包物理复验（`PENDING` → **`PASS`**，本轮未重跑 `dist:mac-smoke` Universal DMG）。
- **维持开放（未解除）**：Windows 实机验收（`BLOCKED`）、macOS 签名+公证干净系统 TCC（`BLOCKED`）、C.5 真实密码管理器负对照（`BLOCKED`）、C.3 真实模型后台槽 `skip` reason 文本（`PARTIAL`）、静态 `libuiohook` LGPL 合规（`OPEN`，阻断发版）。

## 19. 2026-12-30 选项 2 闭环：LGPL Route A 合规打包与 C.3 真实模型后台槽复验

> 本节仅记录 Owner 2026-12-30 裁定后的选项 2 执行结果（1. LGPL **路线 A**；2. 立即启动隔离 **C.3** 真实模型后台槽验证；3. **C.5** 继续维持 `BLOCKED`），**§§0–18 历史章节逐字保留**。

### 19.1 Stage A — LGPL Route A 合规实现、重打包与无头门禁

- **方案与根因说明**：维持 `uiohook-napi@1.5.5` 静态链接修改版 `libuiohook`（`LGPL-3.0-or-later`，含 `2026-12-29` 修改），随包交付完整归属/修改/重链接说明、LGPL-3.0 与 GPL-3.0 全文、匹配补丁与 `binding.gyp`。打包验证中发现 `electron-builder` 的 `app-builder-lib/out/util/NodeModuleCopyHelper.js:20` 在应用用户 `build.files` 过滤前无条件剔除 `node_modules/**` 内的 `binding.gyp`，因此将与 `node_modules/uiohook-napi/binding.gyp` 逐字节一致的副本置于 `dsh-plugin-huaanwork/licenses/uiohook-napi-binding.gyp` 随包交付，并由 `verify-licenses.mjs` Pass 4 `hostFileMirrors` 强制校验字节一致。
- **实现文件**：
  - 新增 `dsh-plugin-huaanwork/licenses/{LGPL-3.0.txt,GPL-3.0.txt,libuiohook-NOTICE.md,uiohook-napi@1.5.5.patch,uiohook-napi-binding.gyp}`（其中 LGPL-3.0/GPL-3.0 全文取自本机 Homebrew 安装包 `/opt/homebrew/Cellar/ffmpeg/9.0.2_1/COPYING.LGPLv3` 与 `/opt/homebrew/Cellar/coreutils/9.11/COPYING` 的原版 FSF 文本，零尾随空格；`libuiohook-NOTICE.md` 使用 4 空格缩进命令块，不含独立 ` ``` ` 围栏行）。
  - 更新 `dsh-plugin-huaanwork/scripts/verify-licenses.mjs`（新增 `STATIC_NATIVE_LIBRARIES`、Pass 4 合规文件/文本断言/围栏校验/补丁与 `binding.gyp` 镜像字节校验、`'static-native'` 类别与附录 freshness 检查）及 `scripts/verify-licenses.spec.mjs`。
  - 通过 `verify:notices` 重新生成 `dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md`（未手改）。
  - 更新 `dsh-plugin-huaanwork/package.json`（`files` 与 `build.files` 纳入 `THIRD_PARTY_NOTICES.md` 与 `licenses/**`）、`scripts/verify-packaged-runtime.ts`（`REQUIRED_PACKAGED_RUNTIME_ENTRIES` 强制校验 6 个合规条目）、`tests/package.spec.ts`、`tests/verify-packaged-runtime.spec.ts`。
- **打包与物理检查（`asar:false`，回执 `/tmp/sd-lgpl-pkg-2026-12-30.json`）**：
  - `verify:notices`、`check:whitespace`、`check:layout`、`workspace dsh-plugin-huaanwork package:dir`（exit 0，42 s）均通过。
  - `HuaAnWork.app` 物理核验：`totalFiles: 30,891`、`totalBytes: 1,227,063,192`；主可执行 `Mach-O 64-bit executable arm64`；`prebuilds/darwin-arm64/uiohook-napi.node`（`83,616` B，`mode 755`，SHA-256 `6912c34416bcf4eee3d691c1922f6cdaea6835191774092afb89067cb97a6604`）与 `darwin-x64`（`58,256` B，`mode 755`，SHA-256 `551e34a300b2dd31ed6928bde8bff894a9ad3ed7909388018b41fc33c170e1fb`）四项 `staleMarkers` 全为 `0`；`buildDirExists: false`、`buildReleaseDirExists: false`；`thirdPartyNoticesInApp: 1`；`lgplFullTextMatches` 包含 `Contents/Resources/app/licenses/LGPL-3.0.txt`（`7,651` B）及两份 `LibreOffice-third-party.html`（`324,873` B）；`bindingGypFilesInApp` 包含 `Contents/Resources/app/licenses/uiohook-napi-binding.gyp`；`Info.plist` `plutil -lint OK`。

| 包内路径（`Contents/Resources/app/`） | 对照源 | 字节 | 字节一致 | SHA-256 |
| --- | --- | --- | --- | --- |
| `THIRD_PARTY_NOTICES.md` | `dsh-plugin-huaanwork/THIRD_PARTY_NOTICES.md` | `55,217` | `true` | `89be53f762a50f001b3d3df857cb61f9ba806908c71b7d7bfab9e48bbbf2d95d` |
| `licenses/libuiohook-NOTICE.md` | `dsh-plugin-huaanwork/licenses/libuiohook-NOTICE.md` | `3,960` | `true` | `ebb85c788e4e90ebae336025b75ea046fdb19efbccb4829997b44354a8d0aca1` |
| `licenses/LGPL-3.0.txt` | `dsh-plugin-huaanwork/licenses/LGPL-3.0.txt` | `7,651` | `true` | `da7eabb7bafdf7d3ae5e9f223aa5bdc1eece45ac569dc21b3b037520b4464768` |
| `licenses/GPL-3.0.txt` | `dsh-plugin-huaanwork/licenses/GPL-3.0.txt` | `35,149` | `true` | `3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986` |
| `licenses/uiohook-napi@1.5.5.patch` | `patches/uiohook-napi@1.5.5.patch` | `6,393` | `true` | `c9412505c52eee0cace0b368c9b67e1cefda51ac93dbe06c56bb8e0261078a74` |
| `licenses/uiohook-napi-binding.gyp` | `dsh-plugin-huaanwork/node_modules/uiohook-napi/binding.gyp` | `2,388` | `true` | `760dedc66f0f0ce9ee18ea569cf8f5a6a562496117de1fc78e02eeadc47aeef6` |

- **串行无头门禁结果（Stage A 完成后）**：
  - `verify:licenses`：**PASS**（6/6 测试；`707 packages checked (10 bundled); 3 use notice-required licenses (LGPL-3.0-or-later); notices verified`）
  - `verify:closure`：**PASS**（4/4 测试；`316 first-party nodes form a closed reachable runtime graph.`）
  - `verify:bundled`：**PASS**（11/11 测试；`160 files checked; 10 bundled packages are inlined; tar is compiled into lib`）
  - `typecheck`：**PASS**（exit 0）
  - `test`（全量）：**PASS**（`397 passed | 4 skipped (401)` 文件；`6818 passed | 14 skipped (6832)` 测试，0 failed，`57.31 s`）
- **边界声明**：本节闭环为 LGPL Route A **工程与打包交付层**闭环；如发版流程要求正式公司法务/合规书面签字，仍属代码外流程门禁；`sharp-libvips` 上游包内 `LICENSE` 现状未变。

### 19.2 Stage B — C.3 隔离真实模型后台槽复验（`PASS`）

- **第 1 次 50 ms 轮询运行（诊断归档 `/tmp/sd-c3-evidence-run1/c3-facts.json`）**：UTC `2026-12-30T13:22:05.096Z`–`13:37:01.167Z`（14m57s），隔离主 PID `78561` / OS worker PID `78588`；5 个间隔 ≥3 min 合格单元（`[189314, 196275, 189930, 189695]` ms，`observationsSha256: cdd18186e105f89dde993b9cac2d8a0fd2e4df375ce21646e4e16365536cd5e0`），真实模型触发后台槽（`dailyRunsUsed=1`、7 天冷却 `os-activity:2e55efdf4dc74265 → 1799242611014`）；50 ms 轮询抓到 4 份快照（到 event 19 = step 2 start，`13:36:49.375Z`），但错过上游 `session-persistence-jsonl` 在 `handle.dispose() -> close() -> appendLines()` 追加最终 zstd frame 并 `fsync` 后立即 `rm(slotSessionDir)` 的 <10 ms 窗口，未抓到 `emit_candidate` 事件。清理干净（`tempDirsRemaining=[]`、`dailyUnchanged=true`、`secretScan=CLEAN`）。
- **第 2 次 POSIX hardlink inode 捕获运行（权威回执 `/tmp/sd-c3-evidence/c3-facts.json`，零产品代码改动）**：在同 APFS 卷的 `/tmp/sd-c3-evidence/` 对 `session.v4.jsonl.zstd` 首次出现时建立硬链接 `captured-slot-inode-0.zst`，保留同一 inode 直至 `appendLines() + fsync + rm(slotSessionDir)` 完成后读回全部事件，随后 unlink 硬链接并执行密钥扫描。

| 项目 | 实测值 |
| --- | --- |
| 运行时段（UTC） | `2026-12-30T13:40:14.501Z` – `2026-12-30T13:55:03.608Z`（14m50s） |
| 隔离实例与自建编辑窗 | 主 PID `79494`，OS worker PID `79522`，TextEdit PID `79677`（`c3notes-da792a.txt`），CotEditor PID `79692`（`c3board-da792a.txt`）；`skillDiscoveryKeyOnDisk=false`（默认开启） |
| 合格跨应用单元与间距 | `totalOsUnits=6`（含 warm-up），`countedMeasuredCount=5`，簇 `os-activity:63e9a7ec1a996577`，相邻间距 `[189303, 189415, 189566, 189685]` ms（`allGapsGe180s=true`），`observationsSha256: 8f01316ace8e3eb7603782869436044e1cd7429af9e8bfa4787bc9f9636fba63` |
| 后台槽状态变迁 | `dailyRunsUsed=1`（`dailyQuotaDate: "2026-12-30"`）→ `cooldowns: {"os-activity:63e9a7ec1a996577": 1799243692145}`（精确 +7 天 = `604,800,000` ms）；`osCandidates=[]` |
| hardlink 读回完整会话日志 | `hardlinkCount=1`，`slotDirsRemoved=true`（产品清理未受影响），post-rm 读取 **24 条事件**，完整止于 `turn/end`（`reason: { kind: "completed" }`，`1798638892148`） |
| `skill_discovery_get_cluster` | `clusterId="os-activity:63e9a7ec1a996577"`，`sourceKind="os-activity"`，`triggerKind="single-session"`，`hitCount=6`，`sessionCount=5`，`windowDays=14`，`samplesCount=5` |
| `skill_discovery_emit_candidate`（逐字） | `{"decision":"skip","reason":"not-mappable-to-huaanwork-skill"}`；工具返回文本：`已跳过候选：not-mappable-to-huaanwork-skill` |
| 模型推理摘要（逐字） | 「样本是 os-activity：从一个应用（app-65d1c37c27e5，读 c3notes-da792a.txt）点击、打字、复制，然后切到 coteditor 打开 c3board-da792a.txt，再点击、打字、复制、点击。这只是纯 GUI 点击/打字序列，无输入输出结构，无明确文件路径操作可映射到 HuaAnWork 工具。按硬规则必须 skip。」 |
| 清理、隔离与密钥扫描 | `cleanupElectron.remaining=[]`（`164 ms`），TextEdit/CotEditor/caffeinate 均已退出，`tempDirsRemaining=[]`，`dailyUnchanged=true`，`/tmp/sd-c3-evidence/secret-scan.json` `verdict="CLEAN"`（8 文件 / 0 命中），残留进程 0 |
| **C.3 判定** | **`PASS`**（真实 OS 轨迹 → 聚类 → 后台单槽 → 真实模型 `get_cluster` → 按硬规则诚实 `skip` 并逐字给出 `not-mappable-to-huaanwork-skill` → 7 天冷却落盘 → 0 候选 → 槽目录干净销毁） |

### 19.3 更新后总门禁台账（2026-12-30）

| 门禁 | 当前状态 | 依据 |
| --- | --- | --- |
| §11.6 代码修复 + 全量无头回归 | **PASS** | `test` 397 passed / 4 skipped（6818 passed / 0 failed）、`typecheck` 0、`verify:closure` / `verify:bundled` / `verify:licenses` 全绿 |
| `C7-2` / `C9` | **CLOSED（won't-do）** | 2026-12-30 Owner 裁定不做（`docs/tech-debt.md:50-51`） |
| 静态 `libuiohook` LGPL 合规（Route A） | **工程与打包 CLOSED** | §19.1 6 文件字节一致入包 + `verify:licenses` Pass 4 + `verify-packaged-runtime.ts` fail-closed（正式法务书面签字属流程项） |
| C.3 真实模型后台槽（含逐字 `skip` reason） | **PASS** | §19.2 第 2 次 hardlink 实测捕获（`not-mappable-to-huaanwork-skill`） |
| C.5 真实密码管理器负对照 | **BLOCKED** | 2026-12-30 Owner 裁定继续维持 `BLOCKED`（不触碰真实保险库） |
| Windows 实机 OS observer 与安装包验收 | **BLOCKED** | 无 Windows 主机 |
| macOS 签名+公证干净系统 TCC 验收（含 `NSInputMonitoringUsageDescription` 裁决） | **BLOCKED** | 无签名证书与干净测试机 |
