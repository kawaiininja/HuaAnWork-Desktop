# 自动技能发现 — 校准修复波定向真机复验 brief（2026-12-29）

- 分支 `feat/auto-skill-discovery`，worktree `.claude/worktrees/feat+auto-skill-discovery`
- 复验 HEAD：自行 `git rev-parse HEAD`（本波已多次提交，不要假设 SHA）
- 上游真机基线：`docs/evidence/auto-skill-discovery/acceptance.md` **§16.4**（`8dc14524fd`，修复前）。该轮 P1 正对照的 `toolBackbone` 逐字含 `"os:shortcut:mod+3675","os:copy"` —— 本轮要证明它**消失**。

## 目标（只验这三项，不要扩大范围）

1. **A1 / C4-b**：真实产品里单次 `Cmd+C` 的 OS 主干**不再出现** `os:shortcut:mod+3675`（或任何 `os:shortcut:mod+<纯修饰键码>`），只出现 `os:copy`。
2. **非空洞正对照**：同一轮合成输入确实产出 ≥1 个 `os-activity` 单元（证明"没有 mod+3675"不是因为整条 OS 通道没工作）。
3. **无痕负对照不回归**：默认 Chromium（**不加** `--force-renderer-accessibility`）无痕窗口同类输入后 `osUnitsCount` 不增长、无单元提及无痕标记。

## 明确不得声称的（UNIT-ONLY，已有控制器模块级实证）

- **本地化敏感应用拦截**（`密码`/`钥匙串访问`/`凭据管理器`/`1Password 7` 等）：需要真实密码管理器 → **C.5 仍 BLOCKED，绝不触碰**。控制器已用真实 `sanitizer.ts` 模块实证 28 敏感名拦截 / 23 正常名放行。
- **空标题 / 超长标题 fail-closed**：需要标题不可读的应用，无法自然构造。控制器已用单测覆盖。
- 任何 Windows 行为、签名+公证干净系统 TCC、真实密码管理器负对照。

## 隔离纪律（硬性，逐条遵守）

1. 全新 `mktemp -d` 作为 `DSH_HOME`；独立 `--user-data-dir`；浏览器用独立临时 profile。**绝不读取日常 `~/.huaanwork` profile 的任何内容**（本轮不需要真实模型：用合成离线占位模型 `base_url=http://127.0.0.1:9/v1`、`model=synthetic-offline`、`api_key=""`、`allow_network=false`，**不发起任何真实模型调用**）。
2. 启动 workspace `node_modules/electron/dist/Electron.app/Contents/MacOS/Electron`，加载**同一源码 HEAD 构建的** `dsh-plugin-huaanwork/lib/main.js`；参数 `--remote-debugging-port=<空闲端口> --user-data-dir=<隔离> --disable-gpu --no-first-run --disable-background-timer-throttling --disable-renderer-backgrounding`；环境 `DSH_TELEMETRY_DISABLED=1`、`ELECTRON_ENABLE_LOGGING=1`；**显式删除 `ELECTRON_RUN_AS_NODE` / `NODE_OPTIONS` / `HUAANWORK_ACCEPTANCE_HOOKS`**。
3. 合成输入用 **koffi 调 `CGEventCreateKeyboardEvent` / `CGEventSetFlags` / `CGEventPost(kCGHIDEventTap)`**（§16.4 与 §15 的既有方法）。**不要用 CDP 派发键盘事件冒充 OS 级输入** —— CDP 事件不经全局钩子，验不到 OS 通道。
4. 每次合成输入前核验：屏幕未锁、目标窗口在系统级前台、探针 PID/标题与预期一致、无敏感窗口在场。**只向自建唯一命名窗口输入**；绝不向终端、密码框、真实用户文档或其它用户窗口输入。
5. TCC 只做**被动 preflight**（`isTrustedAccessibilityClient(false)` / `CGPreflightListenEventAccess`）。**绝不改 TCC、绝不读 TCC DB、绝不点授权弹窗**。若权限不足 → 如实记 BLOCKED，不要绕过。
6. 正对照用自建纯合成文本文件（TextEdit）+ 自建本地 `file://` HTML（默认 Chromium 全新 profile）。负对照用另一全新 profile 加 `--incognito`、**不含** `--force-renderer-accessibility`，页面标题本身不含敏感词（无痕标记只来自浏览器后缀）。
7. 每阶段等待 ≥30 s idle 让 OS 集结算，再读磁盘 `observations.json` 与产品 API 事实。**不要只读 UI**。
8. 结束前物理删除本轮创建的全部临时目录，留清理回执（逐个 `stillExists:false`）；浏览器进程树清理后确认无残留进程。
9. 证据/日志目录做密钥扫描（本轮不加载任何生产密钥），留回执。**不提交 `/tmp` 证据、`lib/`、`dist/`**。

## 交付

- 把结果作为**新章节 §17** 追加到 `docs/evidence/auto-skill-discovery/acceptance.md`（不要改写既有 §15/§16 的历史结论，包括其中修复前的 `mod+3675` 证据——那是本轮的对照基线，必须保留）。
- 章节内必须含：HEAD SHA、`lib/main.js` 与 `lib/os-observer/os-observer-worker.js` 的 SHA-256、真实主进程/OS worker PID、每阶段时间戳、`toolBackbone` 逐字数组、`osUnitsCount` 前后值、探针返回的 `{kind,pid,appName,title}`、状态机 `osObserverStatus`、清理回执与密钥扫描判定。
- 每项给 **PASS / PARTIAL / BLOCKED / UNIT-ONLY** 明确判定；非默认条件下通过的必须在 PASS 行写明限定条件。
- 只提交 `acceptance.md`（docs-only）。**不要 push、不要开 PR、不要改产品源码**。若发现产品缺陷，**停下来如实记 BLOCKED 并报告**，不要自行修产品代码。
- 回报：三项判定 + 真实观测数值 + 你**没有**验证的东西。绝不声称跑了你没跑的门禁。