# 插件市场与插件设置改版验收证据报告（Task 6）

## 0. 执行元数据与源码指纹

| 字段 | 实测值 |
| --- | --- |
| 分支与仓库状态 | `feat/plugin-market-settings`（基线 `92233fb9c954689fb5cb46a3ca6583a4e25eada9`） |
| 已提交 `HEAD` | `a05a7accaf1d21707cb0016f94fb85eadd39ef8b` (`docs(market): record redesign verification and remaining platform gates`)；本表下方的门禁与真机实测均在 `556e11e4c0` 源码上取得（见下一行） |
| 实施提交链 | `087247f4cb`（规格/评审/计划）→ `2cc85691d6`（Tasks 1–3）→ `0d7e885635`（Task 4）→ `556e11e4c0`（Task 5）→ `a05a7accaf`（Task 6 证据） |
| 门禁与真机代码差异指纹 | 实测当时的未提交代码差异仅限 [`test-port-mapping.ts`](../../../dsh-plugin-huaanwork/tests/huaanwork-host/test-port-mapping.ts) 29 处行号重指（39 行替换，`git diff \| shasum -a 256` = `087899dc72e18b4be39e33be4ff528a71a67bda79d07945530023755748ddf33`），该重指与 Task 6 文档、截图均已包含在 `a05a7accaf` 中；`dsh-plugin-huaanwork/src/` 在实测时较 `556e11e4c0` 零改动。此后的 PM-I1 / PM-I2 修复，以及二轮评审校准后的修复，都晚于本表的门禁与真机实测，不把下面的数字说成覆盖了这些修复。 |
| 宿主机环境 | `macOS (darwin/arm64)`、Node `v22.23.2`、Root Yarn `4.18.0`（Corepack）、Electron `44.0.0` |
| 构建产物时间戳 | `dsh-plugin-huaanwork/lib/main.js` (`2026-12-11T05:49:03.340Z`, `270,799 B`)；`dsh-plugin-huaanwork/lib/client.js` (`2026-12-11T05:49:04.130Z`, `2,332,553 B`)；`fs-ext 2.1.1` Electron ABI 149 (`darwin-arm64`) 已就绪 |
| 隔离路径（`realpath`） | `/private/tmp/huaanwork-plugin-market-ui.XmvcU3`（验收结束后已完整清理；`DSH_HOME` 与 `--user-data-dir` 均位于其下） |
| 生产设置未污染核对 | 启动前与退出后均验证 `~/.huaanwork/profiles/desktop/huaanwork-settings.json` mtime=`2026-12-11T01:34:33.155Z`、`1,093 B`、sha256=`7aebde2f52b1790f4a3cf7b5f3c49107994c95171ded769b58a10a470a6e5a92`（完全一致） |

---

## 1. 无头自动化门禁与真实服务集成

### 1.1 定向回归（16 套件）

- **命令**：
  ```sh
  env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test \
    tests/huaanwork-host/plugins-host.spec.ts tests/huaanwork-host/routes.spec.ts \
    tests/huaanwork-host/route-contract.spec.ts tests/huaanwork-host/market-routes.spec.ts \
    tests/huaanwork-host/market-install.spec.ts tests/client-huaanwork/market.spec.ts \
    tests/client-huaanwork/marketErrors.spec.ts tests/client-huaanwork/plugin-market-controller.spec.ts \
    tests/client-huaanwork/market-view.spec.ts tests/client-huaanwork/market-source-panel.spec.ts \
    tests/client-huaanwork/plugin-confirm-dialog.spec.tsx tests/client-huaanwork/plugin-market-flow.spec.tsx \
    tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/settings-quality.spec.ts \
    tests/client-huaanwork/appWiring.spec.ts tests/client-huaanwork/styles-generated.spec.ts
  ```
- **实测结果**：`16 passed (16)` 测试文件、`548 passed (548)` 用例、0 failed，退出码 `0`。
- **边界说明**：客户端测试运行于 Vitest + jsdom（标记 `UNIT-ONLY`）；仅覆盖无头逻辑、真实控制器竞态与 DOM/modal 状态，不代替真实 Electron 窗口、OS 选择器与进程重启。

### 1.2 真实市场服务集成（`REAL-SERVICE`）

- **命令**：
  ```sh
  env -u ELECTRON_RUN_AS_NODE MARKET_SMOKE_LIVE=1 corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/market-smoke-live.spec.ts
  ```
- **实测结果**：`1 passed (1)` 测试文件、`2 passed (2)` 用例（3.89s），退出码 `0`。
- **覆盖内容**：真实 `market-server` 子进程 + 两步离线签名工具链（`gen-signing-key.mjs` / `sign-manifest.mjs`）+ 应用随包 `pnpm/bin/pnpm.mjs`（密封 store/cache）+ `createFileRevisionStore` 完整执行「发布侧门 → 离线验签激活 → `--offline --ignore-scripts` 安装/移除往返 → 宕机降级 → `D16` 双证与 `notAfter` 过期负例 → `disabled` 默认兜底与本地 `plugin.add` 往返」，且记录 `0` 非 loopback HTTP 请求。
- **边界说明（`REAL-SERVICE` ≠ `A28`）**：该脚本使用测试签名密钥与本机临时 `market-server`，且无 Electron GUI，不代替 `PINS_AT_RELEASE` 部署签名源或桌面真实界面交互。

### 1.3 根工作区完整门禁（`corepack yarn check`）

- **执行前置**：先确认 `pgrep -fl "HuaAnWork|dsh-plugin-huaanwork"` 无冲突 GUI 实例，且无并发 AA 门禁运行。
- **失败修正**：首轮全量跑批因两处非产品市场逻辑的原因退出 1：
  1. 首次并发拉取 Electron 44 二进制发生提取目录竞态，二进制落盘后 `tests/huaanwork-market-provider.spec.ts`、`tests/host-process.spec.ts`、`tests/huaanwork-host/agent-package-runtime.spec.ts` 单跑全绿；
  2. Task 1 向宿主测试夹具插入 `pluginInventoryScope: 'fixture-scope'` 及扩充 `routes.spec.ts` 后，[`test-port-mapping.ts`](../../../dsh-plugin-huaanwork/tests/huaanwork-host/test-port-mapping.ts) 中 29 个历史证据行号（39 处引用）偏移，已对齐仓储先例 `8950c258c5` 完成重指，并单测 `tests/huaanwork-host/test-port-mapping.spec.ts`（`1/1`, 128ms）通过。
- **复跑命令与实测结果**：
  - 时间窗：`2026-12-11T05:45:11Z` – `2026-12-11T05:48:47Z`（历时 `3m36s`）
  - 命令：`env -u ELECTRON_RUN_AS_NODE corepack yarn check`（日志原退出码 `CHECK_EXIT=0`，无 `tail`/`tee` 掩盖）
  - 全腿清单：
    - `check:whitespace`（已提交区间 `merge-base..HEAD` 通过）
    - `check:layout`（`verify-bilingual-docs` 102 docs、`verify-market-dependency-direction` 558 files、`verify-layout`、`verify-readme-versions`、`verify-fabric-docs`、`verify-market-docs` 全部通过）
    - `test:aa-connector`（3 subtests 通过）
    - `dsh-community-market`（build / exports / loader + Vitest `13 passed (13)` / `303 passed (303)`）
    - `dsh-plugin-huaanwork`（build + typecheck + Vitest `366 passed | 4 skipped (370)` / `5956 passed | 15 skipped (5971)` + `verify:closure` + `verify:bundled` + `verify:cli` + `verify:loader` + `verify:profile` + `verify:host` + `verify:expert-team` + `verify:aa` + `verify:licenses` 705 packages + `verify:operations`）
    - `market-server`（`14 passed (14)` / `244 passed (244)`）
    - `update-server`（`5 passed (5)` / `88 passed (88)`）
    - `agent-catalog-server`（`7 passed (7)` / `112 passed (112)`）
- **卫生补充说明**：`check:whitespace` 仅覆盖已提交区间，本文档等未跟踪／未提交变更已另行完成工作区 `git diff --check`、LF 换行、零尾空白与相对链接解析验证（见 §5 与最终报告）。

---

## 2. 浏览器结构与视口布局验证（`MOCK-UI`）

- **执行阶段与环境**：Task 5 在仓外临时目录以 Vite 挂载当前任务树真实组件（`MarketView`、`MarketSourcePanel`、`Settings`、`ExpertTeamListPanel`、`KnowledgeBaseView`）与真实生成 CSS（`styles.generated.ts`），本地服务已于验证后关闭，代码与 RPC 夹具均为仓外 mock，故整体定性为 `MOCK-UI`。
- **关键实测结果**：
  - 浅色／深色双主题覆盖视口宽度 `[1280, 1000, 901, 900, 641, 640, 520] × 820`：`.market-grid` 实测列数严格对应 `3 / 3 / 3 / 2 / 2 / 1 / 1`；全视口 `htmlW === viewportW`（零横向溢出）；同排卡片等高差 `0px`。
  - 边界文本：超长包名、1000 字符 `summary` 换行受控，5000 字符 `description` 未外泄撑破卡片；工具栏「从本地安装」「管理插件」在各宽度无裁切、无重叠；`1280×820` 与 `640×820` 下「内网市场不可达」错误面板排版正常。
  - 嵌套弹窗：`Settings` + 子 `PluginConfirmDialog` 下按 `Escape` 仅关闭子确认框，双层遮罩均为实色不透明；`0` console 错误，静态资源请求全 `200 OK`。
  - 无关列表回归：`.expert-team-list`（1280/640 维持 3 列）、`.kb-list`（1280 维持 3 列）未受市场局部变量影响。

---

## 3. macOS 真实隔离 Electron 应用验收（`REAL`）

### 3.1 启动参数与隔离约束

- **构建与原生准备**：先在工作区执行 `corepack yarn workspace dsh-plugin-huaanwork build` 与 `prepare:electron-native`，不通过 `yarn dev` 启动（因 `src/bin.ts` 拒收 `--user-data-dir` 且 root dev 会触发依赖刷新）。
- **实际运行命令**：
  ```sh
  env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS DSH_HOME="/private/tmp/huaanwork-plugin-market-ui.XmvcU3/home" DSH_TELEMETRY_DISABLED=1 \
    dsh-plugin-huaanwork/node_modules/.bin/electron dsh-plugin-huaanwork/lib/main.js \
    --remote-debugging-port=9347 \
    --user-data-dir="/private/tmp/huaanwork-plugin-market-ui.XmvcU3/user-data" \
    --disable-gpu --no-first-run --disable-background-timer-throttling --disable-renderer-backgrounding
  ```
- **夹具预校验（GUI 启动前）**：仓外生成零依赖、无 lifecycle 脚本的合法 DSH bundle 目录 `huaanwork-accept-dir-plugin@1.0.0` 与压缩包 `huaanwork-accept-tgz-plugin-1.0.0.tgz`（均含 `./cordis.patch.yml` = `[]`），在独立测试 profile 中经 `pnpm pack` / `pnpm add` 与 `prepareDesktopProfile` + `composeEntries` 实证可组合（共 `214` 条入口行，无报错）。
- **测试账户**：AuthGate 界面新建隔离本地用户 `accepttester`（未触碰或复制任何生产凭据）。

### 3.2 真实交互与进程重启闭环实证

| 阶段 | 执行步骤 | 关键实测证据与状态跃迁 | 截图证据 |
| --- | --- | --- | --- |
| Phase A（禁用基线与目录安装） | 侧栏进入「插件市场」，核对默认「全部」、切至「可安装」与「已安装」 | 默认「全部」为中性「插件市场未启用」及「前往设置 → 插件」，工具栏并列「从本地安装」「管理插件」；「可安装」同为中性提示而非「暂无可安装插件」；「已安装」2 个内置包 `@deepseek-ai/dsh-base`、`@deepseek-ai/dsh-web-app` 显示「应用内置」、移除按钮禁用且 `aria-describedby` 指向「随应用分发，不能移除」。 | [01-market-disabled-all.png](./screenshots/01-market-disabled-all.png)<br>[02-market-installed-builtin.png](./screenshots/02-market-installed-builtin.png) |
| Phase A（目录选择器探测） | 打开「从本地安装插件」，点击「浏览目录…」 | 宿主 `/_dsh/desktop/pick-directory` 真实拉起 macOS `osascript -l JavaScript` `$.NSOpenPanel`（实测子进程 `PID 17034`、`Select Workspace Directory`）；因 headless/非交互环境下系统 Accessibility 未向脚本开放 Accessory 进程 `NSOpenPanel` 窗口控件交互，自动化点击面板选目录未完成（`filledByPicker=false`）；发送取消后按钮稳定恢复为「浏览目录…」、无报错，随后由受控输入框路径继续后续本地安装验收（**诚实标为 `PARTIAL`：原生拉起/取消恢复 REAL，面板内手选回填未全自动**）。 | — |
| Phase A（取消零写入与目录安装+取消重启+真重启） | 点「取消」关闭目录安装窗 → 重开填入 `local-dir-plugin` 点「安装」→ 原生弹窗点「取消」→ 切走「知识库」再回「插件市场」→ 点「立即重启」并在原生弹窗点「重启应用」 | 取消前/后 `package.json` sha256 均为 `eafc5b4ebc...`（零写入）；安装取消重启后 `package.json` 变更为 `544ed86371...` 且 `dsh.profile.bundles` 含 `huaanwork-accept-dir-plugin`，UI 显示「待重启」与「已取消重启：插件已写入清单，下次启动时生效」+「立即重启」横幅；切至知识库再返回，待重启横幅与卡片「待重启」均保留；确认重启后主进程 **`PID 16976` → `PID 17097`** 真实退出重起，新代宿主读取显示 `huaanwork-accept-dir-plugin` 状态为「已安装」且待重启横幅消除。 | [03-local-dir-installed-pending.png](./screenshots/03-local-dir-installed-pending.png)<br>[04-after-relaunch-dir-installed.png](./screenshots/04-after-relaunch-dir-installed.png) |
| Phase B（`.tgz` 安装、移除确认与二次真重启） | 安装 `.tgz`（取消重启）→ 点目录插件「移除」按 `Escape` → 再次点「移除」确认后取消原生重启 → 移除 `.tgz` 并接受「重启应用」 | `.tgz` 安装取消重启后 `.market-artifacts/` 落盘 `huaanwork-accept-dir-plugin-1.0.0-fa9a76c9ea10.tgz` 与 `huaanwork-accept-tgz-plugin-1.0.0-df0dd3e2f88e.tgz`，卡片显示「待重启」；移除弹窗初始焦点落「取消」、显示目标包名与重启停止加载说明，`Escape` 关闭零写入；确认移除并取消原生重启后目录插件卡片立即从「已安装」移出、`package.json` 不再含该包、保留待重启横幅；移除 `.tgz` 并接受重启后 **`PID 17097` → `PID 17215`**，`package.json`（`3415072844...`）与 UI 均不再存在两个测试包。 | [05-after-remove-cancel-restart.png](./screenshots/05-after-remove-cancel-restart.png) |
| Phase C（设置分类、嵌套 `Escape`、`PINS_AT_RELEASE`、不可达引导与深色主题） | 点「管理插件」进「设置 → 插件」→ 展开校验详情 → 开开关触发确认框按 `Escape` → 开开关「保存并重启」并取消原生重启、关重开设置核验 → 接受重启 → 切市场与「设置 → 插件」查看 `PINS_AT_RELEASE` → 点「前往插件市场」→ 常规用户菜单重开设置关闭开关（取消重启）→ 切深色主题测遮罩忽略与 `Escape` 关闭 | 左侧 6 分类顺序严格为 `['账户','外观','模型','插件','质检','权限']`，无已安装列表/本地安装/移除控件，switch 未勾选、`<details>` 默认折叠，展开显示中性禁用文案且不泄露发布公钥；子确认框按 `Escape` 仅关子框、`Settings` 保持开启且未保存；开开关取消原生重启后保持 `requested=huaanwork-market`/`effective=disabled` 与 `[data-testid="restart-pending-banner"]` 跨设置关重开持久化；接受重启 **`PID 17215` → `PID 17321`**，新代宿主加载 `huaanwork-market`：市场页报「内网市场不可达」带「重试」、无任何错误区绕过按钮、工具栏及「已安装」正常可用；设置展开读出真实配置源 `http://market.intranet.lan:8787`、「信任锚已配置」与 `PINS_AT_RELEASE` 公钥指纹 `f34f6afeb6d36759dafeb218d1b70a851ac08e9cdcc4ae6d9cbc12c2860fb531`；点击「前往插件市场」关闭设置并留在市场页；通过左下用户菜单再开设置并关开关（取消重启）显示「华安内网市场当前仍运行，重启后停用」；深色主题渲染清晰，点击 `.settings-overlay` 遮罩不关闭、`Escape` 正常关闭设置。 | [06-settings-plugin-disabled.png](./screenshots/06-settings-plugin-disabled.png)<br>[07-market-enabled-unreachable.png](./screenshots/07-market-enabled-unreachable.png)<br>[08-settings-plugin-enabled-details.png](./screenshots/08-settings-plugin-enabled-details.png)<br>[09-market-dark.png](./screenshots/09-market-dark.png)<br>[10-settings-plugin-dark.png](./screenshots/10-settings-plugin-dark.png) |

- **退出与隐私审计**：全部 10 张截图已逐张人工审查图像内容——均未含真实个人主目录路径、邮箱、凭据或 Token（测试账号固定为 `accepttester`）；脚本退出后 `pgrep` 确认无任何残留 Electron/helper 进程，隔离 `/private/tmp/huaanwork-plugin-market-ui.XmvcU3` 已清理。

---

## 4. A01–A28 全量逐项验收矩阵

> 状态口径说明：`UNIT-ONLY`（仅 Node/jsdom 单元或组件测试）、`MOCK-UI`（仓外 Vite 真实组件浏览器布局/交互预览）、`REAL-SERVICE`（真实 `market-server` + 离线签名 + `pnpm` 无 GUI 冒烟）、`REAL (macOS)`（macOS 真实隔离 Electron + CDP + 原生进程重起）、`PARTIAL`（部分层级已有 `REAL` / `REAL-SERVICE` / `MOCK-UI` 证据，但存在明确平台或环境缺口）、`BLOCKED`（当前环境条件缺失，未通过且不以低阶测试替代）。

| ID | 自动化证据（`UNIT-ONLY` / `REAL-SERVICE`） | 浏览器 / 真实应用证据（`MOCK-UI` / `REAL` / 缺口） | 当前状态 |
| --- | --- | --- | --- |
| A01 | `market-view.spec.ts` / `plugin-market-flow.spec.tsx`（3 标签、默认 all、并列工具栏） | `MOCK-UI` 多视口核对 + `REAL (macOS)` 侧栏进入与工具栏实测（[01](./screenshots/01-market-disabled-all.png)）；Windows 真实窗口未测 | PARTIAL |
| A02 | `plugin-market-flow.spec.tsx` / `appWiring.spec.ts`（管理插件 vs 卡片管理不同目的地） | `REAL (macOS)` 只覆盖工具栏「管理插件」进入设置。当时市场禁用且内网不可达，没有目录卡片可点「管理」；卡片「管理」由 `plugin-market-flow.spec.tsx` 验证。Windows 真实应用未测 | PARTIAL |
| A03 | `market-routes.spec.ts` / `market.spec.ts`（单次验签、`revision`、`no-artifact` 多版本关联） | `REAL-SERVICE` 真实 server 两步离线签名目录 + 制品关联通过；**生产 `PINS_AT_RELEASE` 部署签名源 `BLOCKED`**，UI 卡片由 `MOCK-UI` 覆盖 | PARTIAL |
| A04 | `market.spec.ts` / `market-view.spec.ts`（installed 过滤与成功后条目退场） | `REAL-SERVICE` 装 A/B 过滤语义 + `MOCK-UI` 退场交互通过；真实 Electron 正向远程市场安装因 **部署签名源缺失 `BLOCKED`** | PARTIAL |
| A05 | `plugins-host.spec.ts` / `market.spec.ts` / `market-view.spec.ts`（统一清单、去重、无内置补卡） | `REAL (macOS)` 已安装展示 `应用内置` + 本地 dir/`.tgz` 统一网格（[02](./screenshots/02-market-installed-builtin.png), [03](./screenshots/03-local-dir-installed-pending.png)）；下架/在架混排远端卡片由 `MOCK-UI` 覆盖，真实远程市场 `BLOCKED` | PARTIAL |
| A06 | `plugins-host.spec.ts` / `market-view.spec.ts`（宿主拒绝 + `aria-describedby`） | `REAL (macOS)` 内置包移除按钮禁用及键盘可读描述实测（[02](./screenshots/02-market-installed-builtin.png)）；Windows 未测 | PARTIAL |
| A07 | `market.spec.ts` / `market-view.spec.ts` / `plugin-market-flow.spec.tsx`（搜索、四态、计数、三类真空） | `REAL (macOS)` 禁用提示、已安装计数/搜索 + `MOCK-UI` 全空态与加载/失败计数占位通过 | PARTIAL |
| A08 | `market.spec.ts` / `market-view.spec.ts`（缺省字段、`summary` 投影、可安装版本/大小） | `MOCK-UI` 1000 字 `summary` / 5000 字 `description` / 多分类全宽度实测；生产签名远端目录卡片 `BLOCKED` | PARTIAL |
| A09 | `plugin-market-controller.spec.ts` / `market-view.spec.ts` / `market-smoke-live.spec.ts`（preview 单飞、切离失效、风险提示） | `REAL-SERVICE` 完整远程预览→装→取消重启通过；真实 Electron 远程预览/安装因 **部署签名源 `BLOCKED`** | PARTIAL |
| A10 | `plugins-host.spec.ts` / `routes.spec.ts` / `market-view.spec.ts`（dir/`.tgz` 安装、重读权威清单） | `REAL (macOS)` dir & `.tgz` 真实安装、原生重启取消/确认、`PID` 切换及持久化通过（[03](./screenshots/03-local-dir-installed-pending.png), [04](./screenshots/04-after-relaunch-dir-installed.png)）；macOS `NSOpenPanel` 自动点选回填与 Windows 桌面 `BLOCKED` | PARTIAL |
| A11 | `plugin-market-controller.spec.ts` / `market-view.spec.ts`（空路径、URL 拒绝、picker 状态、失败保留） | `REAL (macOS)` 证实 `浏览目录…` 拉起真实 `osascript NSOpenPanel` 并能取消恢复、本地安装取消零写入；`NSOpenPanel` 弹窗内自动化选目录及 Windows 文件锁/原生选择器 `BLOCKED` | PARTIAL |
| A12 | `plugins-host.spec.ts` / `market-view.spec.ts`（二次确认、Escape 零写入、同 tick 连点、失败/移出） | `REAL (macOS)` 确认窗安全焦点、`Escape` 零写入、移除后取消重启立即移出与二次重启不加载通过（[05](./screenshots/05-after-remove-cancel-restart.png)）；Windows 未测 | PARTIAL |
| A13 | `plugin-market-controller.spec.ts` / `plugin-market-flow.spec.tsx`（跨页待重启、读写错分离） | `REAL (macOS)` 本地安装/移除取消重启后切往知识库返回，待重启横幅与状态持久通过（[03](./screenshots/03-local-dir-installed-pending.png), [05](./screenshots/05-after-remove-cancel-restart.png)） | REAL (macOS) |
| A14 | `plugin-market-controller.spec.ts` / `plugin-market-flow.spec.tsx`（deferred 在飞操作后台结束、未知终态、冲突 409） | 由组合单测及控制器异步竞态覆盖；真实缓慢安装时切页返回仅以可控异步单测覆盖（真实本地/远端安装耗时短或远端 `BLOCKED`） | UNIT-ONLY |
| A15 | `market-view.spec.ts` / `market-smoke-live.spec.ts`（disabled/502 独立局部管理） | `REAL (macOS)` 市场禁用态及 `http://market.intranet.lan:8787` 不可达态下「从本地安装」与「已安装」管理全程可用（[01](./screenshots/01-market-disabled-all.png), [07](./screenshots/07-market-enabled-unreachable.png)） | REAL (macOS) |
| A16 | `market-install.spec.ts` / `market-smoke-live.spec.ts` / `marketErrors.spec.ts`（验签/SHA/预检拒绝、`canBypass=false`、`verify-market-dependency-direction`） | `REAL-SERVICE` 负例实测拒绝，源码无旁路通道；Electron 内无法连部署签名恶意包（env `BLOCKED`） | REAL-SERVICE + UNIT-ONLY |
| A17 | `plugins-host.spec.ts` / `market-routes.spec.ts` / `plugin-market-flow.spec.tsx`（本地 `package.json` 损坏隔离、未知态与重试） | `REAL-SERVICE` 源码级无损坏干扰 + 组合单测真实故障注入通过；Electron 未人工破坏 profile 测试文件重试 | UNIT-ONLY |
| A18 | `settings.spec.ts` / `settings-quality.spec.ts`（6 分类顺序、禁止重复内置/本地控件） | `REAL (macOS)` 验证 `账户 / 外观 / 模型 / 插件 / 质检 / 权限` 严格顺序及无重复列表/安装控件（[06](./screenshots/06-settings-plugin-disabled.png)） | REAL (macOS) |
| A19 | `market-source-panel.spec.ts`（switch / collapsed details / 只读字段 / 单源文案） | `REAL (macOS)` 与 `MOCK-UI` 均核对控件结构、默认折叠、文案与单源只读边界（[06](./screenshots/06-settings-plugin-disabled.png), [08](./screenshots/08-settings-plugin-enabled-details.png)） | REAL (macOS) |
| A20 | `plugin-market-controller.spec.ts` / `market-source-panel.spec.ts` / `marketErrors.spec.ts`（disabled vs effective 404/不可达及独立重试） | `REAL (macOS)` 验证禁用中性展示，及启用不可达时展示真实 origin、`PINS_AT_RELEASE` keyId、信任锚已配置与重试（[06](./screenshots/06-settings-plugin-disabled.png), [08](./screenshots/08-settings-plugin-enabled-details.png)） | REAL (macOS) |
| A21 | `market-source-panel.spec.ts` / `plugin-market-controller.spec.ts`（requested/effective 分离、legacy 显式转换） | `REAL (macOS)` 开/关 switch 确认、`Escape` 取消保留旧值、取消原生重启后重开设置保留状态、真重启生效及停用提示（[08](./screenshots/08-settings-plugin-enabled-details.png), [10](./screenshots/10-settings-plugin-dark.png)）；legacy UI 由 `UNIT-ONLY` 覆盖 | PARTIAL (REAL macOS 核心流) |
| A22 | `plugin-market-controller.spec.ts` / `routes.spec.ts` / `market-source-panel.spec.ts`（restart 失败与 C21a–c 写后异常不错报写失败） | 正常确认与原生重启 `REAL (macOS)` 全通过（`16976→17097→17215→17321`）；重启失败与能力缺席为故障注入 `UNIT-ONLY (MOCK)`；Windows 原生重启 `BLOCKED` | PARTIAL (正常 REAL macOS / 异常 MOCK / Win BLOCKED) |
| A23 | `marketErrors.spec.ts` / `settings.spec.ts` / `market-source-panel.spec.ts`（旧文案清空与双 surface 防自指） | `REAL (macOS)` 检查设置页错误/不可达与市场错误区无「禁用后装插件并重启」「sidecar」「本地安装页签」与设置内自指文案 | REAL (macOS) |
| A24 | `styles-generated.spec.ts` / `market-view.spec.ts`（局部选择器与样式产物新鲜度） | `MOCK-UI` 完成 `1280/1000/901/900/641/640/520` 浅/深双主题列数与溢出测量；`REAL (macOS)` 在 `1280×820` 验证无裁切无溢出 | MOCK-UI + REAL (1280 macOS) |
| A25 | `plugin-confirm-dialog.spec.tsx` / `settings.spec.ts` / `market-source-panel.spec.ts`（真 `useModalLayer`、Tab/Escape/焦点恢复、禁用描述） | `REAL (macOS)` + `MOCK-UI` 实测嵌套 `Escape` 仅关子框、移除安全焦点、遮罩点击忽略、深色主题、禁用按钮 `aria-describedby`（[09](./screenshots/09-market-dark.png), [10](./screenshots/10-settings-plugin-dark.png)） | REAL (macOS) + MOCK-UI |
| A26 | `settings.spec.ts` / `settings-quality.spec.ts` / `knowledge-view` / `expert-team` 既有单测 | `MOCK-UI` 复测 `.expert-team-list`（1280/640 仍 3 列）与 `.kb-list`（1280 仍 3 列）；全部 `corepack yarn check` 回归绿 | MOCK-UI + UNIT-ONLY |
| A27 | `plugins-host.spec.ts` / `plugin-market-controller.spec.ts` / `plugin-market-flow.spec.tsx`（scope 换代、乱序、切离预览失效、短断保留 pending、重挂无重复实例） | `REAL (macOS)` 多次重启换代后清单与待重启状态干净重算、跨页面切离返回状态不丢失 | REAL (macOS) + UNIT-ONLY |
| A28 | `market-smoke-live.spec.ts`（`REAL-SERVICE` 辅助） | **macOS 核心链（安装 dir/`.tgz`、移除、取消重启、真重启 `PID` 变更、开关启用/停用、PINS 展示、`http://market.intranet.lan:8787` 不可达）`REAL (macOS)` 通过**；**Windows 全链路与生产部署签名源 `BLOCKED`**，macOS `NSOpenPanel` 自动点选受 TCC 限制为 `PARTIAL` | PARTIAL (macOS 核心 REAL / Windows & 部署签名源 BLOCKED) |

---

## 5. 明确未覆盖边界与 `BLOCKED` 项清单

1. **Windows 桌面端原生/UI/打包/文件锁全链路（Task 6 Step 6）— `BLOCKED`**：
   - 本验收仅在 macOS (`darwin/arm64`) 完成，当前无真实 Windows 桌面主机；Windows CI 不能替代桌面窗口交互、原生 `IFileOpenDialog` 目录选择、Windows 路径规范、文件锁冲突及原生重启行为。
2. **生产部署签名内网市场（`PINS_AT_RELEASE`）正向在线安装 — `BLOCKED`**：
   - 源码中 `PINS_AT_RELEASE`（[`config.ts:114-119`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/config.ts#L114-L119)）配置了真实发布公钥指纹 `f34f6afeb6d36759...`，默认地址 `http://market.intranet.lan:8787` 在当前开发网络不可达且对应签名私钥不进仓库（符合 fail-closed 安全基线）。因此 Electron 内启用市场后正真实测到「内网市场不可达」降级与可读只读指纹信息；正向在线验签/下载/离线包安装依赖部署方在可达内网环境用匹配密钥签发目录，当前标 `BLOCKED`。
3. **macOS 原生目录选择器（`NSOpenPanel`）弹窗内自动化选目录 — `PARTIAL`**：
   - 点击「从本地安装插件」的「浏览目录…」已实证触发宿主 `/_dsh/desktop/pick-directory` 并启动真实 `osascript -l JavaScript` `NSOpenPanel`（`PID 17034`），取消面板可干净恢复输入框焦点与按钮态；在无 macOS Accessibility 授权的自动化执行中无法由脚本点选面板内路径（路径回填 UI 逻辑由 `market-view.spec.ts` `D11` 覆盖，人工点击面板「选取」操作须真机人工发布前核验）。
