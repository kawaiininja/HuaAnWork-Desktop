# 插件市场与插件设置改版 Code Review

- **日期**：2026-12-11
- **分支**：`feat/plugin-market-settings`
- **评审工作区**：`HuaAnWork-Desktop-plugin-market-settings`（评审时 `git status` 干净）
- **基线（`master` / merge-base）**：`92233fb9c954689fb5cb46a3ca6583a4e25eada9`
- **代码 `HEAD`**：`a05a7accaf1d21707cb0016f94fb85eadd39ef8b`（`docs(market): record redesign verification and remaining platform gates`）
- **提交链**：`087247f4cb`（规格 / 评审 / 计划）→ `2cc85691d6`（Tasks 1–3）→ `0d7e885635`（Task 4）→ `556e11e4c0`（Task 5）→ `a05a7accaf`（Task 6 证据）
- **对照基准**：
  - 需求规格：[2026-12-09-plugin-market-settings-design.md](../specs/2026-12-09-plugin-market-settings-design.md)（§5–§11，尤其 A11、A15、§6.4）
  - 实施计划：[2026-12-09-plugin-market-settings.md](./2026-12-09-plugin-market-settings.md)（§3.3–§3.4、Task 6、§4–§5）
  - 规格评审：[2026-12-09-plugin-market-settings-design-review.md](../specs/2026-12-09-plugin-market-settings-design-review.md)（历史输入；不恢复已撤回的 Critical）
- **方法**：只读对照上述文档与 `a05a7accaf` 源码。未重跑 `corepack yarn check`，未启动 Electron，未改产品代码。验收报告中的 548 项定向测试与 `CHECK_EXIT=0` 保持为实施者记录，本评审不另行采信或否定。
- **校准（同日复核）**：两条 Important 的因果链已对照 `a05a7accaf` 源码逐条复核，成立；校准只收窄了影响面与措辞（见 PM-I1「规格」「影响」、PM-I2「触发条件」）。PM-I1、PM-I2、PM-M1、PM-M2 已在 `plugin_market_review_audit` 工作区修复（见「七、修复记录」）。
- **结论**：**With fixes**。主干可以进入合并讨论；`PM-I1` 与 `PM-I2` 修好之前，未达到合并质量基准。

---

## 一、已成立的主干

信息架构和安全边界与规格一致，本轮没有发现签名旁路、信任根变化或把 `bundles ∪ dependencies` 当成管理清单的问题。

- 市场只有「全部 / 可安装 / 已安装」。工具栏「管理插件」走 `onOpenPluginSettings` → `openSettings("plugins")`；目录卡片「管理」走 `controller.showInstalled()`，切到「已安装」并清空搜索。两处不共用一个回调。
- 「设置 → 插件」只保留市场开关、来源信息和「前往插件市场」，没有已安装清单、本地安装或移除。
- 「全部 / 可安装」来自同一次验签响应。`handleCatalog` 用同一个 `fetched.manifest` 带上 `revision` 与 `artifacts`；卡片按 `package.name ?? name` + `latestVersion` 对制品的 `name` + `version`。无制品项保留。较新目录版本不会变成更新入口。
- 已安装列表只来自去重后的 `bundles`。只出现在 `dependencyNames` 里的包显示「已存在，未列入插件清单」，没有无目标的「管理」，也不重新开放安装。`IMMUTABLE_BUNDLES` 仍在 `removePlugin` 里拒绝移除。
- 取消重启后的写应答只用于和重读清单做差集，界面不把它当成当前列表。待重启状态在 App 级控制器里；scope 变化会清掉。`startedBundles` 没有被当成每个插件已经加载成功的证明。
- `effective === "disabled"` 时不把缺席的市场路由画成红色网络故障。设置读取失败，或已启用却出现异常 404，仍报错并可重试。`community-market` / `dsh-market` 不会被静默改写成华安源，转换要经过确认。
- 错误区没有「忽略校验 / 改用本地安装此包」。验签失败仍在推进 revision 之前拒绝整份 `files`。`plugin.list` 的真实 HTTP 体已在 `routes.spec.ts` 断言为 `{ scope, basis, bundles, immutable, dependencyNames }`。
- `.market-grid` 使用视口断点（`>900` 三列、`≤900` 两列、`≤640` 一列），没有改 `.kb-list` / `.expert-team-list`。

---

## 二、严重度

| 级别 | 数量 | 编号 |
| --- | --- | --- |
| Critical | 0 | — |
| Important | 2 | `PM-I1`、`PM-I2` |
| Minor | 2 | `PM-M1`、`PM-M2` |

### Critical

无。未发现数据丢失、签名校验绕过、信任根放宽或把取消重启当成回滚的阻断缺陷。

### Important（合并前必须修）

#### PM-I1：写前拒绝被报成「可能已经保存」，打开中的确认框不能就地重试

- **位置**：
  - `dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts:246-252`（`assertNotRemote` 在 `runDesktopPlugin` 之前）
  - `dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts:455-458`（受保护包在 `runDesktopPlugin` 之前抛普通 `Error`）
  - `dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts:487-490`、`:507-518`、`:439-448`
  - `dsh-plugin-huaanwork/src/huaanwork-host/routes.ts:291-295`、`:838-845`
  - `dsh-plugin-huaanwork/src/huaanwork-host/route-errors.ts:28-35`
  - `dsh-plugin-huaanwork/src/client-huaanwork/api.ts:261-268`
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/marketApi.ts:62-79`、`:113-123`
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:133`、`:712-726`
  - `dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx:256-263`、`:285-293`、`:818-823`
- **规格**：A11。远程源应明确拒绝；留在弹窗里的安装失败保留路径，就地报错，允许改完重试。（校准：A06 只要求受保护包置灰移除、直接调用宿主也被拒绝，并未要求「确定失败」文案；A12 要求写入失败保留真实记录。支撑本条的规格依据是 A11，不是 A06 / A12。）
- **实际路径**：
  1. `assertNotRemote`、缺 `package.json`、缺少 `dsh.bundle`、缺版本、非法制品名，以及 `cannot remove protected package`，都在 `runDesktopPlugin` 之前抛普通 `Error`。这些路径还没有改写 profile `package.json`。
  2. `plugin.add` / `plugin.remove` 的 `rethrowPluginCommand` 只把 `PluginCommandError` 转成带原 status/code 的 `RouteError`。普通 `Error` 继续抛出。
  3. `errorRoute('plugin-error')` 把该普通 `Error` 收成 HTTP 400 `plugin-error`。
  4. `rpcCall` 看到 `plugin-error` 即设置 `uncertainOutcome = true`。`classifyArchiveMutationError` 的写前白名单不含 `plugin-error`，再次把它定为不明结果。
  5. 控制器写入 `UNCERTAIN_MESSAGE`：「请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。」
  6. 本地安装确认框在 `outcome === "unknown"` 时禁用「安装」。修改路径只清除 `failed`，不清除 `unknown`。
- **影响**：用户输入 `https://github.com/...`、选错目录、目录缺 `package.json` / `dsh.bundle` / 版本、制品名非法时，宿主没有写入清单，界面却要求按「可能已落盘」处理。（校准：受保护包的移除在 UI 中已置灰，`MarketView` 用 `immutableRemoveReason` 禁用入口，正常操作触达不到；该路径只在直接调用宿主时出现，不是用户场景。）规格要求的就地重试被关掉。取消弹窗或重新打开会清掉这条错误，所以不是整页永久锁死；打开着的确认框本身不能改完再提交。
- **测试缺口**：`tests/client-huaanwork/market-view.spec.ts:789` 把第一次本地安装拒绝桩成 `bad-request`。生产宿主对上述校验返回的是 `plugin-error`，这条绿测试没有锁住生产错误码。`plugin-market-controller.spec.ts` 的 C21a/C21b 正确要求写后 `plugin-error` 保持 `unknown`，不能用它们代替写前拒绝。
- **修复**：只把已经证明发生在 profile 写入之前的拒绝改成白名单内的 `bad-request`（在抛出处使用 `RouteError` 或 `PluginCommandError`，让 `rethrowPluginCommand` 保留该码）。写后的 `requestRestart` 失败、`pnpm` 非零退出，以及制品落盘之后的 `plugin-error`，继续保持 `unknown`。不要把全部 `plugin-error` 改判为 `failed`。补一条走真实 `plugin.add` / `plugin.remove` 响应体的用例：URL、缺 `package.json`、缺版本都应得到（受保护包移除仅作宿主直调的契约回归） `outcome === "failed"` 和「安装失败」/「移除失败」，确认框保留路径并可再次提交；C21 的写后 `plugin-error` 仍为 `unknown`。

#### PM-I2：切离插件页后，远端「安装进行中」在状态读失败时锁住本地管理

- **位置**：
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:237-238`（`isActive` 只看市场或插件设置是否可见）
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:256-262`（`stopRemotePolling` 清掉失败计数和 10 分钟预算，不清 `remoteExecuting`）
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:284-316`（放弃预算只存在于仍在轮询的 `pollRemote`）
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:397-407`（`state()` 失败只把 `marketState` 标成 error）
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:803-816`（两侧都不可见时停止轮询）
  - `dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx:162`、`:699-702`
- **触发条件（校准）**：必须同时满足市场仍为启用、安装观察中切离、返回后 `state()` 持续失败；市场恢复可达后会自行解开，禁用市场也可解开。所以是「受限场景下的锁定」，不是无条件永久死锁；仍违反 §6.4 / A15 的「不因远端状态读失败锁死本地管理」，保留 Important。
- **规格**：§6.4 与 A15。远端状态读取失败不能形成永久禁用本地管理的界面死锁。A14 要求切离后再返回时，未知结果诚实提示并解除无法核实的锁定。
- **实际路径**：
  1. `remoteExecuting === true` 时离开市场和「设置 → 插件」，`setVisible(false, false)` 调用 `stopRemotePolling()`。定时器、连续失败次数和总预算被清零，`remoteExecuting` 仍为 `true`。
  2. 回到市场时 `refreshInternal` 会调用 `refreshMarketStateInternal`。若 `state()` 失败，该函数返回 error，不重新 `startRemotePolling()`，也不把这次失败计入 3 次 / 10 分钟预算。
  3. 横幅继续显示「市场安装正在进行中，完成后列表将自动刷新。」轮询已经停了，这句话不会自己兑现。
  4. `writeLocked` 含 `remoteExecuting`，本地安装确认和移除保持禁用。市场一直不可达时，错误面板上的重试再次失败也不会解锁。
- **不会卡住的相邻路径**：市场变为 `effective !== "huaanwork-market"` 时，`refreshSettingsInternal` 会 `setRemoteExecuting(false)`。因此禁用市场可以自行解开。死锁发生在市场仍然启用、回到页面时 `state()` 失败。留在页面上的 3 次失败放弃是有测试的（`plugin-market-controller.spec.ts` 的 M-2，以及 `market-view.spec.ts` 的 D13）；「切走再回来且状态读取失败」没有。
- **计划偏差**：计划 §3.4 把 `connectionLost()` 的未激活条件写成 `scope === null && !marketVisible && !settingsVisible && operation === null && !pending.saved && !remoteExecuting`。实现里的 `isActive()` 只看两个可见标志。视图不可见时，即使 `remoteExecuting` 仍为真，断线也不进入「暂停并在重连后续上观察」。本条死锁即使没有 WebSocket 断开也会发生，根因是 `setVisible` 停掉预算后，返回时的失败读取没有把观察接回去。
- **修复**：回到可见且 `remoteExecuting` 仍为真时，恢复同一套轮询预算，并把返回后的 `state()` 失败计入该预算。预算耗尽后走现有 `giveUpRemoteObservation()`（「无法确认远端市场安装状态，已解除界面锁定」）。补控制器测试：安装观察进行中 → `setVisible(false, false)` → `setVisible(true, false)` 且 `state()` 持续失败 → 预算耗尽后 `remoteExecuting === false`，本地安装不再被 `writeLocked` 挡住。

### Minor（不阻断合并）

（校准：PM-M1 只影响确认框一句话里的显示名，括号内仍带 `detail.name`，Minor 合适。）

#### PM-M1：预览标题没有按计划去掉空白显示名

- **位置**：`dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:856-859`
- **问题**：计划要求 `displayName: card.item.displayName?.trim() || card.packageName`。实现是 `target.item.displayName ?? target.packageName`。纯空白显示名会进入确认框标题。卡片标题本身在 `MarketView.tsx:430` 已做 `trim()`。
- **修复**：预览标题与卡片标题使用同一回落规则。

#### PM-M2：验收报告开头的提交指纹还停在 Task 5

- **位置**：`docs/evidence/plugin-market-settings/acceptance.md:8-10`
- **问题**：正文仍写已提交 `HEAD` 为 `556e11e4c0`，并写 `test-port-mapping.ts` 的行号重指和 Task 6 文档尚未提交。这些内容已经包含在 `a05a7accaf` 里。读者会以为工作区还有未提交差异。
- **修复**：把 §0 的 HEAD、提交链和「未提交差异」改成 `a05a7accaf` 的实际状态。历史命令、PID 和时间窗保留为当时的实测记录，不要改写成新的门禁。

---

## 三、计划与规格的偏差

1. **计划把全部 `plugin-error` 当成写后不明，规格 A11 在真实宿主上达不到。** 计划 §3.3 写明：`plugin-error` 无论 HTTP 400 还是 500 都是 `uncertainOutcome = true`，因为写后的 `requestRestart` 异常也是这个码（C21a/C21b）。现有 `plugins-host.ts` 又把写前校验故意抛成普通 `Error`，由 `pluginRoute` 收成同一个 400 `plugin-error`。实现按计划分类，于是 URL、非法目录和受保护包移除都进了不明结果。这是计划假设和宿主错误面不一致，不是客户端单独写错。修复应改抛出点的错误码，并保持 C21 的写后语义。
2. **连接激活门控比计划窄。** 见 `PM-I2`。计划要求只要还有 `remoteExecuting`、在飞写操作或已保存的待重启，断线也要暂停并在重连后续上观察。实现用「市场或插件设置是否可见」代替了这组领域条件。

---

## 四、证据诚实度

本评审没有把 Windows 桌面或 `PINS_AT_RELEASE` 正向在线安装说成通过。验收报告对 A14、A17 标 `UNIT-ONLY`，对 macOS `NSOpenPanel` 面板内点选标 `PARTIAL`，与叙述一致。

| 编号 | 记录问题 | 处置 |
| --- | --- | --- |
| `PM-E1` | 验收矩阵 A02 写了「`REAL (macOS)` 两入口实际导航」。当时市场处于禁用和内网不可达，没有目录卡片可以点击「管理」。卡片「管理」的证据在 `plugin-market-flow.spec.tsx`。状态列写 `PARTIAL` 是对的。 | 改 A02 的过程句，把卡片「管理」标成组件测试。不升为代码缺陷。 |
| `PM-E2` | A11 的「URL 拒绝后显示安装失败」只在桩成 `bad-request` 的组件测试里出现，不能代表生产 400 `plugin-error`。 | 并入 `PM-I1` 的测试缺口。 |
| `PM-M2` | `acceptance.md` §0 的 HEAD 与未提交声明落后于 `a05a7accaf`。 | 文档修正，不重跑门禁。 |

本评审不采信、也不否定实施者记录的 `16/16` 文件、`548/548` 用例、`MARKET_SMOKE_LIVE` `2/2`，以及 `2026-12-11T05:45:11Z–05:48:47Z` 的 `corepack yarn check` `CHECK_EXIT=0`。这些数字没有在本轮复跑。

---

## 五、合并口径

**Ready to merge?** With fixes

单份验签目录、bundles 与 dependencies 分离、取消重启后重读清单、异常 404 不吞掉、没有签名旁路，这些合并所依赖的主干是成立的。`PM-I1` 和 `PM-I2` 都是规格写明的失败路径，而且现有测试没有打到生产行为。

以下环境缺口已经诚实标出，本身不是代码缺陷：

- Windows 桌面的目录选择、`.tgz`、移除、原生重启、布局和文件锁：`BLOCKED`
- 生产部署签名内网源（`PINS_AT_RELEASE` / `http://market.intranet.lan:8787`）的正向在线安装：`BLOCKED`
- macOS `NSOpenPanel` 在无辅助功能授权时不能自动点选面板路径：`PARTIAL`（拉起与取消恢复已有 macOS 实测）

计划 §5 写明：完整无头 PASS 不自动授权带 `BLOCKED` 项合并；Windows 与真实受信源的接受或豁免由负责人在收尾时裁定，计划不预填 waiver。知识库 M2-2 `R-7` / M2-3 的先例是代码本身成立、证据没有夸大之后，再由负责人接受剩余平台缺口。本分支还没有走到那一步。`PM-I1` 与 `PM-I2` 修好之后，负责人才可以单独豁免上述环境缺口。未修好之前，豁免环境缺口不能把 `a05a7accaf` 视为达到合并标准。

本文件只记录评审结论，不修改产品代码，也不授予合并或豁免。

---

## 七、修复记录（PM-I1 / PM-I2 / PM-M1 / PM-M2）

- **PM-I1**：`plugins-host.ts` 新增 `preWriteRejection`（`PluginCommandError(400, 'bad-request')`），用于确定发生在 profile 写入之前的拒绝：缺 source / name、远程源、`.tgz` 不可用或不可读、缺 name / version / `dsh.bundle`、制品名或版本不合法、本地路径不是包、受保护包移除。`pnpm` 非零退出、`requestRestart` 失败等写后 `plugin-error` 不变，C21a/C21b 仍为 `unknown`。测试：`plugins-host.spec.ts` 断言 `status 400 / code bad-request`；`plugin-market-controller.spec.ts` 新增两条走真实 `plugin/add`、`plugin/remove` 响应体的用例，均得到 `failed`。
- **PM-I2**：`pluginMarketController.ts` 的 `setVisible` 在重新可见且 `remoteExecuting` 仍为真时调用 `startRemotePolling()`，恢复同一套 3 次失败 / 10 分钟预算，耗尽后走 `giveUpRemoteObservation()`。新增回归用例（回退源码后该用例失败，已验证）。
- **PM-M1**：预览标题改为 `displayName?.trim() || packageName`，与卡片标题同一回落规则；新增回归用例。
- **PM-M2**：`acceptance.md` §0 的 HEAD、提交链与未提交差异说明改为 `a05a7accaf` 的实际状态，并注明 PM-I1 / PM-I2 修复晚于实测、未被其门禁覆盖；历史命令、PID、时间窗未改动。
- 验证：定向 5 个测试文件 242 项通过（含新增）；`corepack yarn check` 与真机验收未重跑。
- 未做：`PM-E1`（A02 过程句）、计划 §3.4 `connectionLost()` 激活门控的收窄偏差（`isActive()` 仍只看可见标志）。

---

## 八、二轮独立评审（Gemini 4 审核，HEAD 08a2013803）

- **审核方**：Gemini 4
- **日期**：2026-12-11
- **评审范围**：`92233fb9c9..08a2013803`（`feat/plugin-market-settings`，共 6 个提交、72 个文件变更）
- **对照基准**：
  - 需求规格：[2026-12-09-plugin-market-settings-design.md](../specs/2026-12-09-plugin-market-settings-design.md)
  - 实施计划：[2026-12-09-plugin-market-settings.md](./2026-12-09-plugin-market-settings.md)
- **方法**：只读对照上述文档与 `08a2013803` 全量变更源码、核心测试、`vendor/` 内打包的 `useModalLayer` 实现、5 张实机验收截图（`01`/`03`/`08`/`09`/`10`），并复核 `git diff --check`（零问题）、`styles.generated.ts` 与 `styles.css` 字节一致、`test-port-mapping.ts` 50/50 行号有效、`deepseek-harness/` 与 `package.json` / `yarn.lock` 零变更。本工作区无 `node_modules`，未在本轮重跑 Vitest 或 `corepack yarn check`。
- **结论**：**No — With fixes**（尚未达到合并质量基准；`Critical 0 / Important 4 / Minor 5`）
- **校准（同日复核，对照 `08a2013803` 源码）**：见「九」。G4-I1、G4-I2、G4-I3 的因果链成立。G4-I4 的门禁缺口与 `invalid-package-identity`、非法 JSON、不可读 `package.json`、JSON `null` 成立；`[]` 并不会抛 `TypeError`。`openConfirm` 当时只有 `anyBusy` 守卫，没有评审所写的 `confirming !== null`。

### 1. 已成立的主干

- **信息架构与导航分流**：市场收敛为「全部 / 可安装 / 已安装」，工具栏并列「从本地安装」「管理插件」（`MarketView.tsx:663-692`），工具栏「管理插件」与目录卡片「管理」严格分流（`App.tsx:4826-4838`）；「设置 → 插件」位于「模型」之后、「质检」之前，无重复已安装清单或本地安装控件（`Settings.tsx:443-449,1043-1063`）。
- **独立本地清单与单次验签目录**：`readPluginInventory` 独立于市场 provider，单次读取 `package.json` 做严格结构校验并脱敏 fs 错误，不外泄依赖路径（`plugins-host.ts:83-137`），`route-contract.spec.ts` 与 `routes.spec.ts` 已补齐 `plugin.list` 真实契约；`/catalog` 来自单次 `fetchVerifiedManifest`，`assertManifestFilesShape` 仍在 `saveMaxRevision` 之前（守住 P19 反重放不变量，`catalog-client.ts:318-427`），客户端按 `(packageName, latestVersion)` 精确匹配制品，严守 `bundles` / `dependencyNames` / `immutable` 语义分离（`market.ts:86-123`）。
- **安全边界与文案卫生**：市场安装风险提示逐字保留，校验/SHA/预检失败无旁路，旧文案与设置页自指循环已清理（`marketErrors.ts:44-112`）。
- **样式与平台边界诚实**：`.market-grid` 视口断点（`>900` / `641–900` / `≤640`）置于专家团窄屏规则之后，不影响 `.kb-list` / `.expert-team-list`（`styles.css:5551-5650`）；实机截图浅/深主题无溢出；[acceptance.md](../../evidence/plugin-market-settings/acceptance.md#L147-L154) 对 Windows、`PINS_AT_RELEASE` 在线正装标 `BLOCKED`，对 macOS `NSOpenPanel` 点选标 `PARTIAL`，未用单测冒充真机通过。

### 2. 严重度

| 级别 | 数量 | 编号 |
| --- | --- | --- |
| Critical | 0 | — |
| Important | 4 | `G4-I1`、`G4-I2`、`G4-I3`、`G4-I4` |
| Minor | 5 | `G4-M1`、`G4-M2`、`G4-M3`、`G4-M4`、`G4-M5` |

#### Critical（Must Fix）

无。未发现数据丢失、签名/信任根旁路、`bundles ∪ dependencies` 混同或将取消重启当回滚的阻断缺陷。

#### Important（合并前必须修复）

##### G4-I1：`installMarket` 新增 30 秒客户端硬超时，会主动掐断下载或原生重启确认弹窗中的正常远程安装

- **位置**：
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/marketApi.ts:60,158-163,247-253`（对比 `:282-283` `ROUTE_REQUEST_RESTART` 传 `timeoutMs = false`）
  - `dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts:262-277` → `market/install.ts:541-550` → `plugins-host.ts:264-265`
  - `dsh-plugin-huaanwork/src/client-huaanwork/api.ts:6`（本地 `plugin.add` 超时为 180 秒）
  - `dsh-plugin-huaanwork/tests/client-huaanwork/plugin-market-controller.spec.ts:1557-1593`
- **问题**：相比基线 `92233fb9c9` 无超时的 `marketFetch`，`installMarket` 调用 `marketFetch(ROUTE_EXECUTE, postJson({ name, version }), true)` 时未传第 4 参数 `timeoutMs`，落入默认 `MARKET_HTTP_TIMEOUT_MS = 30_000`。但宿主 `POST /api/huaanwork-market/operations/execute` 同步顺序执行：拉清单/签名（各 15s）→ 最大 2 GiB 制品流式下载与预检 → `pnpm add` → **阻塞等待 `requestConfirmedRestart()` 原生重启确认弹窗用户点击**。`:282-283` 已注记原生重启确认不能套用普通 HTTP deadline，但 `installMarket` 遗漏该约束。
- **影响（规格 §6.1 #4–#5、§6.4、A09、A13）**：真实安装耗时或用户阅读弹窗超过 30 秒时，客户端会 `abort()` 并报 `unknown`（「请求结果无法确认，变更可能已经保存…」），同时宿主仍停留在弹窗且 `executing === true`。用户随后点「取消重启」的正常 200 应答被丢弃，`pending.saved` / `pending.added` 与待重启横幅丢失。因 Task 6 在线安装 `BLOCKED`，该回归未被真机暴露，反而被单测 `:1557-1593` 固化为 30 秒中止行为。
- **修复**：取消 `installMarket` 请求阶段的 30 秒硬超时（对齐 `ROUTE_REQUEST_RESTART` 传 `timeoutMs = false`，或仅对收到响应头后的响应体解析保留时限），并更新 `plugin-market-controller.spec.ts:1557-1593` 对应断言。

##### G4-I2：`MarketSourcePanel` 在弹出确认框同次提交中禁用触发控件，真实浏览器下破坏 `useModalLayer` 焦点捕获与恢复

- **位置**：
  - `dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx:88,220,246`（`disabled={anyBusy || confirming !== null}`）
  - `dsh-plugin-huaanwork/src/client-huaanwork/PluginConfirmDialog.tsx:36,61-74`
- **问题**：用户点击或键盘操作开关 /「停用当前来源」触发 `setConfirming(target)` 时，React 在同一次 commit 中将当前聚焦控件置为 `disabled = true`。在真实 Chromium/Electron 中，禁用当前聚焦控件会立即 blur 并使 `document.activeElement` 退回 `document.body`；随后执行的 `useModalLayer` `useLayoutEffect` 捕获到的 `previous` 是 `document.body` 而非原触发控件。取消或按 `Escape` 关闭子确认框时，`useModalLayer` 将焦点退回 `document.body`（落出父层 Settings），而 `PluginConfirmDialog.tsx:67` 因父层 Settings 仍存在 `[role="dialog"][aria-modal="true"]` 会跳过 `fallbackFocusRef` 兜底。
- **影响（规格 §10、A25；计划 Task 4 Step 12 `line 1207`）**：违反「关闭后回到可用的触发入口」与模态焦点不丢失要求；计划原文写的正是 `disabled={busy}`。现有测试未断言取消确认框后 `document.activeElement === switchInput`。
- **修复**：`MarketSourcePanel.tsx:220,246` 改为 `disabled={anyBusy}`，并在 `openConfirm`（`:88`）保持 `if (anyBusy || confirming !== null) return` 防重入守卫；在 `market-source-panel.spec.ts` / `plugin-market-flow.spec.tsx` 补取消/Escape 后焦点回到原触发器的断言。

##### G4-I3：连接生命周期门控收窄为 `isActive()`，切离市场后宿主重启再进「设置 → 插件」会残留旧代待重启横幅

- **位置**：
  - `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts:237-239,977-998`
  - `dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx:284-299`
- **问题**：`connectionLost()` 与 `connectionReady()` 使用 `isActive()`（仅检查 `marketVisible || settingsVisible`），而非计划 §3.4 / C18 / Task 3 Step 5 规定的领域激活谓词（`scope !== null || marketVisible || settingsVisible || operation !== null || pending.saved || remoteExecuting`）。当用户在市场装/卸并取消重启（`scope = "scope-a"`、`pending.saved = true`）→ 切回聊天页（`setVisible(false, false)`）→ 宿主发生重启/handover（`onSidecarExit` → `sidecar/status ready`，新宿主 `scope = "scope-b"`）→ 因 `!isActive()`，重连不拉 `inventory` 核对 `scope` → 用户打开「设置 → 插件」（`setVisible(false, true)`）时，`openSettingsRefresh()` 只拉 `settings` / `marketState` 不读 `inventory`，`MarketSourcePanel` 继续展示旧宿主的「已取消重启：插件已写入清单…」与「立即重启」横幅。
- **影响（规格 §6.4、§9.2 #6、A27；计划 C18）**：跨宿主重启换代后残留上一代待重启状态。上轮评审仅将其记为未做的口径偏差，未收口该实际故障链。
- **修复**：拆分 `isVisible()`（`marketVisible || settingsVisible`，控制轮询与可见页远端刷新）和 `isDomainActivated()`（`snapshot.scope !== null || marketVisible || settingsVisible || snapshot.operation !== null || snapshot.pending.saved || snapshot.remoteExecuting`），供 `connectionLost()` / `connectionReady()` 使用：未激活会话仍发 0 请求；已激活但不可见会话重连时先 `fetchInventoryInternal(generation)` 核对 `scope`（换代则 `adoptInventory` 清空旧 `pending` / `operation` / `remoteExecuting` 且不发远端请求）。补控制器回归测试。

##### G4-I4：`08a2013803` 修改生产代码后未重跑完整无头门禁 `corepack yarn check`，且 PM-I1 写前拒绝仍有遗漏路径

- **位置**：
  - 门禁锚点：`docs/evidence/plugin-market-settings/acceptance.md:8-10`、`docs/superpowers/plans/2026-12-11-plugin-market-settings-code-review.md:155`
  - 写前拒绝漏点：
    - `dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts:528-533`（`readManifest`）与 `:382-387`（`localArchiveIdentity`）
    - `dsh-plugin-huaanwork/src/client-huaanwork/logic/marketApi.ts:62-79`（`DEFINITE_PRE_WRITE_MUTATION_CODES`）与 `dsh-plugin-huaanwork/src/client-huaanwork/logic/marketErrors.ts:133-138`（对应 `market/install.ts:264,269,502`）
- **问题**：
  1. **门禁未锚定最新代码 `HEAD`**：`08a2013803` 修改了 `plugins-host.ts` 与 `pluginMarketController.ts`，但仅跑 5 个定向文件，未重跑 `corepack yarn check`（含 `build`、`typecheck`、全量单测、`verify:*`）与 `MARKET_SMOKE_LIVE=1`，不符合计划 Task 6 Step 7 与仓库合并前门禁基线。
  2. **写前拒绝漏点（规格 A11）**：本地目录源 `package.json` 为非法 JSON、不可读或非纯对象（如 `null` / `[]`）时，`readManifest` 抛原始 `SyntaxError` / `ErrnoException` / `TypeError`；`.tgz` 内 `package.json` 为 JSON `null` 时，`localArchiveIdentity` 解构抛 `TypeError`，均落入 400 `plugin-error` → 客户端判成 `unknown` 并禁用确认提交；此外，远程安装写前预检拒绝码 `invalid-package-identity`（`market/install.ts:264,269,502`）未列入 `DEFINITE_PRE_WRITE_MUTATION_CODES`（也未在 `marketErrors.ts` 归类 `install-gate`），会被误判为 `unknown`。
- **修复**：在 `readManifest` 捕获读取/解析异常并校验纯对象、在 `localArchiveIdentity` 校验纯对象，统一走 `preWriteRejection`；将 `invalid-package-identity` 加入 `DEFINITE_PRE_WRITE_MUTATION_CODES` 与 `classifyMarketError` 的 `install-gate`；全部修复落地后，在最终代码 `HEAD` 上重跑完整 `env -u ELECTRON_RUN_AS_NODE corepack yarn check`、16 套件定向回归与 `MARKET_SMOKE_LIVE=1`，并将新 `HEAD` 与实测收据回填至 `acceptance.md` 与规格 §12.2。

#### Minor（Nice to Have）

1. **`G4-M1` — 普通 `.banner` 缺少 flex 间距，且取消重启后与待重启横幅同屏重复文案**：`styles.css:763-767` 的 `.banner` 非 flex 容器，导致 `MarketView.tsx:705-712` 与 `MarketSourcePanel.tsx:171-181` 中文案 `<span>` 与「关闭提示」按钮 0px 紧贴；且本地装/卸取消重启后，`snapshot.notice` 与 `snapshot.pending`（`MarketView.tsx:748-764`）连续呈现两行完全相同文案（实机截图 `03` / `10` 可见）。
2. **`G4-M2` — 市场预览确认框未传入 `confirmDisabled`**：`MarketView.tsx:770-782` 打开预览弹窗期间若 `inventory` 变为 `error` 或出现外部并发写，点击「安装」会因 `beginOperation` 返回 `null` 而静默无响应；可补 `confirmDisabled={inventoryReady === null || (writeLocked && snapshot.operation?.kind !== "market-install")}`。
3. **`G4-M3` — 本地目录源 `pnpm pack` 失败仍按 `plugin-error` 报「可能已保存」**：`plugins-host.ts:410-431` `packLocalDirectory` 在私有临时目录执行，尚未触及 profile `package.json`，若 `prepack`/打包失败却抛 `500 plugin-error`，客户端会进入 `unknown`。后续可为写前 `pack` 失败分配独立错误码并入白名单（不影响写后 `runDesktopPlugin` 的 `plugin-error`）。
4. **`G4-M4` — 文档与证据细节同步（含上轮遗留 `PM-E1`）**：`acceptance.md:117` A02 过程句仍写「`REAL (macOS)` 两入口实际导航」（当时市场禁用/不可达，卡片「管理」由 `plugin-market-flow.spec.tsx` 验证）；规格 §12.2（`2026-12-09-plugin-market-settings-design.md:410-413`）仍称「未提交闭环补丁」；本评审文档上轮章节号从「五」跳至「七」（`:131-149`）。
5. **`G4-M5` — `remoteExecuting` 观察期间未联动禁用市场页「立即重启」与设置来源开关**：`MarketView.tsx:755` 与 `MarketSourcePanel.tsx:52` 仅检查 `snapshot.operation`，未检查 `snapshot.remoteExecuting`；后台市场 `pnpm add` 进行中仍可点「立即重启」（虽有原生确认兜底）。

### 3. 合并准入路径

1. 先修闭 `G4-I1`–`G4-I4` 及其对应回归单测（顺手收口 `G4-M1` / `G4-M4`）。
2. 在最终代码 `HEAD` 上无 GUI 重跑完整 `corepack yarn check`、16 套件定向回归与 `MARKET_SMOKE_LIVE=1`，回填 [acceptance.md](../../evidence/plugin-market-settings/acceptance.md) 与规格 §12.2 收据。
3. 门禁锚定后，再由负责人按计划 §5 显式裁定或补验剩余非代码缺陷的平台阻塞项：Windows 桌面全链路（`BLOCKED`）、生产 `PINS_AT_RELEASE` 部署签名内网市场在线正装（`BLOCKED`）、macOS `NSOpenPanel` 面板内点选回填自动化（`PARTIAL`）。

---

## 九、校准与修复（对照 `08a2013803`）

复核只读对照 `08a2013803` 的源码、计划 §3.4 / C18、规格 A11 / A13 / A25 / A27，以及 `useModalLayer` 的焦点捕获。下面按校准后的结论改代码。未改写「八」里 Gemini 的原始段落，只在节首加了指针。

### 成立，并已修

- **G4-I1**：`installMarket` 走默认 30 秒，而 `POST /operations/execute` 在同一次请求里下载制品、执行 `pnpm add`，再阻塞在 `requestConfirmedRestart()`。`restart()` 已经对这条原生确认传 `timeoutMs = false`。30 秒一到，客户端中止并把结果标成 `unknown`，宿主对话框里稍后的取消重启应答到不了客户端，待重启横幅不会留下。这是常见路径，不是只在大文件下载时出现。修复：`installMarket` 同样传 `timeoutMs = false`。代价是宿主接受连接后一直不应答时，这次安装操作会停在进行中；目录拉取在服务端仍有 15 秒上限。本地 `plugin.add` 的 180 秒超时没有改，用户把原生确认放超过 3 分钟仍可能被标成不明，那不在本条范围内。
- **G4-I2**：设置层是 `role="dialog"` 且 `aria-modal="true"`。确认框打开的同一次提交把当前焦点控件设为 `disabled`，浏览器会立刻把焦点退到 `document.body`，`useModalLayer` 捕获到的就不是开关。关闭时父层对话框还在，`PluginConfirmDialog` 的 `fallbackFocusRef` 被跳过。计划 Task 4 写的是 `disabled={busy}`。校准：`openConfirm` 当时只有 `if (anyBusy) return`，并没有评审写的 `confirming !== null` 守卫。修复：开关和「停用当前来源」只在 `anyBusy` 时禁用，并补上确认框已开时的重入守卫。
- **G4-I3**：`pluginInventoryScope` 每次宿主装配都是新的 `randomUUID()`。页面不可见时 `connectionLost` / `connectionReady` 直接返回，不读清单；之后只打开「设置 → 插件」又只拉 settings / market state。于是取消重启留下的 `pending.saved` 和提示会跨宿主代留在设置页。修复：连接生命周期改用领域激活（`scope`、可见、在飞写、`pending.saved`、`remoteExecuting` 任一为真）。轮询、目录和设置刷新仍只在页面可见时发生。同 scope 重连保留待重启横幅；换 scope 时清掉上一代横幅，隐藏状态下不发远端目录请求。从未进入插件域时仍然是 0 次请求。
- **G4-I4 的写前漏点**：非法 JSON、读失败、JSON `null` 会在 `runDesktopPlugin` 之前变成普通异常，再被收成 400 `plugin-error`，客户端当成结果不明。`.tgz` 里 `package.json` 为 JSON `null` 时，`localArchiveIdentity` 解构抛 `TypeError`，同样在写 profile 之前。`invalid-package-identity` 在制品提交和 `pnpm add` 之前抛出，但不在写前白名单里，也不进 `install-gate`。这些已分别收成 `bad-request`，或把 `invalid-package-identity` 列入白名单和 `install-gate`。写后的 `plugin-error`（含 `runPlugin` 非零退出、`requestRestart` 失败）仍是 `unknown`。
- **G4-M1**：宿主取消重启的安装文案与待重启横幅是同一句，市场页和设置页会各画一行。带按钮的普通 `.banner` 也没有间距。重复句只保留带「立即重启」的待重启横幅；带按钮的 `.banner` 用 flex 和 12px 间距，纯文本横幅不动。
- **G4-M3**：目录源的 `pnpm pack` 在私有临时目录里、经 `pnpm -C` 执行，此时还没跑 `runDesktopPlugin`。失败却是 500 `plugin-error`。已改成 `plugin-pack-failed` 并列入写前白名单。`runPlugin` 非零退出仍是 `plugin-error`。
- **G4-M4**：A02 过程句改成工具栏导航为 macOS 实测、卡片「管理」为组件测试。规格 §12.2 不再写「未提交闭环补丁」。评审章节从「五」跳到「七」只是编号空档，没有重排。

### 成立，但这次不改

- **G4-M2**：预览确认框没传 `confirmDisabled`。清单变成 error 或已有别的写操作时，`beginOperation` 返回 `null`，点击「安装」没有反馈。点击本身不会发出第二次安装。留作后续。
- **G4-M5**：「立即重启」只看 `snapshot.operation`，不看 `remoteExecuting`。原生确认框仍在。把它并进锁定会在远端安装观察期间关掉重启入口，和「远端状态读失败不得锁死本地管理」不是同一件事，这次不扩。

### 不成立的说法

- **`package.json` 为 `[]` 会在 `readManifest` 抛 `TypeError`**：数组没有 `name`，原来就走「缺少 name」的 `bad-request`。JSON `null` 才会在读 `.name` 时抛 `TypeError`。现在两种非对象都明确拒绝为 `bad-request`。
- **G4-I4 把「未重跑 `yarn check`」写成和写前漏点同级的代码缺陷**：这是 `08a2013803` 当时的过程缺口，不是另一条运行时故障。修复落地后补跑门禁，不把它当成产品逻辑缺陷。

### 验证

定向测试在修复前按预期失败（超时仍会结算、隐藏重连不读清单、`invalid-package-identity` 为 `unknown`、开关在确认框打开时被禁用、重复横幅出现两次、非法 JSON 为 `SyntaxError`、pack 失败为 `plugin-error`）。

这些命令跑在 `2950fc5337` 之上的未提交工作区，不是新的提交指纹。原验收报告 `2026-12-11T05:45:11Z–05:48:47Z` 的 `CHECK_EXIT=0` 和 `548/548` 不覆盖这次改动。

- 16 套定向回归：`16 passed` / `558 passed`，退出码 `0`（`2026-12-11T14:24:21Z` 起，7.79s）。这比 Task 6 记录的 `548` 多 10，差额里同时有已提交的 PM-I1 回归和这一轮新增的用例。
- `MARKET_SMOKE_LIVE=1`：`1 passed` / `2 passed`，退出码 `0`（`2026-12-11T14:24:07Z` 起，4.31s）。仍是测试密钥和临时 `market-server`，不是生产签名源。
- `env -u ELECTRON_RUN_AS_NODE corepack yarn check`：`2026-12-11T14:19:52Z–14:23:28Z`，退出码 `0`，历时 216s。Desktop 为 `366 passed | 4 skipped (370)` 文件、`5966 passed | 15 skipped (5981)` 用例。

Windows 桌面、生产 `PINS_AT_RELEASE` 在线安装、macOS `NSOpenPanel` 面板内点选仍是原报告的 `BLOCKED` / `PARTIAL`。这次没有补真机。

---

## 十、三轮独立复核（控制器派发 4 席 + 亲跑门禁，当前 worktree 状态）

- **复核方**：控制器（本会话），派发 4 个只读评审席位按文件面拆分，并亲自重跑全量门禁。
- **日期**：2026-12-11。
- **评审对象**：**当前 worktree 状态 = 已提交 HEAD `2950fc5337` + §九 的未提交 G4 校准/修复 wave**。这不是新的提交指纹；已提交 HEAD 的源码仍等于 `08a2013803`，其上的 4 条 G4 Important 在提交层面尚未闭合。
- **方法**：4 席各自读真实 worktree 源码（含未提交改动），独立反证 G4 修复是否正确闭合、有无新引入缺陷，不采信「八」「九」的结论。席位 2/3 另自跑受影响套件（135 / 146+24 用例全绿）。控制器亲跑 `env -u ELECTRON_RUN_AS_NODE corepack yarn check` 取退出码，并核 `git diff --check` 与受跟踪文件零改动。本轮未启动 Electron、未补真机。
- **结论**：**代码本身基本达到合并质量基准（0 Critical / 1 Important / 10 Minor），但分支尚未处于「可合并」状态**——修复未提交、1 条 Important 待负责人裁定、平台 `BLOCKED` 项待显式豁免、门禁需锚定最终提交。

### 1. 独立证实已闭合（非采信）

- **G4-I1**：`installMarket` 传 `timeoutMs=false`（`marketApi.ts:254`），`withMarketTimeout` 短路无 signal/无 timer；旧「冻结 30s 中止」测试改写为断言 `signal` undefined、60s 后 `settled===false`、`getTimerCount()===0`，重引超时三条断言皆红（抗变异）。
- **G4-I2**：`MarketSourcePanel.tsx:222,248` 仅 `disabled={anyBusy}`，`openConfirm:88` 补 `confirming !== null` 重入守卫。席位 3 同时读子模块源码与打包进 `node_modules` 的 `useModalLayer` 副本，逻辑一致：触发控件不再在同提交被禁用，`previous` 捕获到触发器而非 `body`；新测试用真实 hook 断言取消后 `activeElement===toggle`。
- **G4-I3**：`pluginMarketController.ts:243-249` 领域激活谓词与计划 §3.4/C18 一致；`connectionLost/Ready` 用之，轮询/目录/设置刷新仍只走 `isVisible()`。隐藏已激活重连先读 inventory 核 scope；换 scope 经 `adoptInventory` 清旧代 `pending/operation/remoteExecuting` 且隐藏不发远端请求；同 scope 保留横幅；从未激活 0 请求。generation+epoch 双守卫，迟到预览不复活确认目标。
- **G4-I4 写前漏点 / PM-I1 / G4-M3**：`readManifest`（`plugins-host.ts:552-573`）捕获读/解析错误并通过 `isJsonObject` 拒非对象，errno-only 不泄路径；`localArchiveIdentity:382-389` 安全拒 `null`/`[]`；`invalid-package-identity` 入 `DEFINITE_PRE_WRITE_MUTATION_CODES`（`marketApi.ts:78`）与 `install-gate`（`marketErrors.ts:135`）；`definitePackFailure:440-451` 把 pack 阶段 `plugin-error`→`plugin-pack-failed`（白名单），写后 `runPlugin` 非零退出 / `requestRestart` 失败仍 `plugin-error`→`unknown`（C21a/C21b 仍断言 unknown）。测试走真实 `addPlugin`/`createPluginMarketApi`+控制器，仅桩 `fetch`，非空转。「`[]` 抛 TypeError」反证成立（`[].name` 为 undefined，原走缺 name 的 bad-request；仅 JSON `null` 抛）。
- **G4-M1/M4**：`MarketView.tsx:705-707` 去重只抑制与 `pendingMessage` 同文的非错误 notice，待重启横幅恒渲染该句，不隐藏真正不同的 notice；A02 过程句、规格 §12.2、§0 指纹均已诚实区分 `556e11e4c0`（548/5956）与未提交工作区（558/5966）。
- **安全/反重放边界完好**：单次 `verified()` 取目录（无跨 revision 拼接），`assertManifestFilesShape` 在 `saveMaxRevision` 之前（`catalog-client.ts:420<424`），`bundles`/`dependencyNames`/`immutable` 分离，IMMUTABLE 拒移除，sha256+预检+`--offline --ignore-scripts` 不变，`canBypass=false`，`plugin.list` 真实契约 `{ scope, basis, bundles, immutable, dependencyNames }`。
- **样式不变量**：`.market-grid` 视口断点置于专家团/知识库窄屏规则之后，diff 未触碰 `.kb-list`/`.expert-team-list`；`styles.generated.ts` 与 `styles.css` 字节一致（席位 3 在内存复刻 `renderStylesModule` 核对）。

### 2. 严重度

| 级别 | 数量 | 编号 |
| --- | --- | --- |
| Critical | 0 | — |
| Important | 1 | `R3-I1` |
| Minor | 10 | `R3-M1`–`R3-M10` |

#### Important（需负责人裁定）

##### R3-I1：G4-I1 去客户端超时后，市场写两侧均无界，宿主写前卡死会永久锁死本地管理且确认框不可关闭

- **位置**：`marketApi.ts:254`（客户端无超时）；`plugins-host.ts:606-631`（`awaitPnpm` 等 `handle.done`，无 timeout/AbortSignal）、`:637-646`（`runDesktopPlugin`）；`market/install.ts:541-551`（`executeMarketInstall`→`addPlugin`→pnpm add）→ `electron-runtime.ts:926`（`requestConfirmedRestart` 原生弹窗本就无限等）；`MarketView.tsx:162`（`writeLocked = operation || remoteExecuting`）、`PluginConfirmDialog.tsx:33`（`if (!busy) onClose()`）。
- **因果链（控制器亲自反证成立）**：宿主在原生确认弹窗**之前**卡死（制品下载 TCP 黑洞、或 pnpm 进程挂起 / Windows 文件锁）时，`installMarket` 永不结算 → `operation` 常驻 → 本地安装/移除/重启全被 `writeLocked` 禁用，且 busy 态确认框拒绝 Escape/关闭。`connectionLost` 与同 scope 重连都刻意保留 `operation`，唯一逃逸是重启宿主或退出。§九「operation 停在进行中」低估了它——这是完整的本地管理锁 + 不可关闭模态，不是 spinner。
- **校准**：触发面窄。pnpm 走 `--offline`，最常见于 Windows 文件锁（Windows 本就 `BLOCKED`）或下载连接黑洞；并非常见路径 bug。G4-I1 修复对常见路径（安装 > 30s、用户读弹窗）是净正向，本条是其残留可靠性权衡。不对称：本地 `plugin.add` 保留 180s，市场路径做更多工作却两侧无界。
- **裁定选项**：(A) 推荐——在**宿主侧给确认前阶段加时限/AbortSignal**（下载 + pnpm add），保留原生确认无界，既保 G4-I1 意图又消除永久锁；跨面小改 + 回归。(B) 接受并记录该无界写权衡为已知可靠性债，留待宿主硬化 wave。属产品/可靠性裁定，控制器不代决。

#### Minor（不阻断合并；多为继承债 / 罕见边界 / 已缓议）

- **R3-M1（宿主）**：`stageLocalBytes` 写前 IO 失败（`plugins-host.ts:344-348`，`MarketArtifactIoError`→500 `plugin-error`）仍报 `unknown`，与_market 路径 `market-artifact-io` 已白名单不对称；罕见 ENOSPC/EACCES，保守安全。宜给本地 staging IO 独立白名单码。
- **R3-M2（宿主）**：`mkdtempSync`（`plugins-host.ts:413`）在 pack 守卫 `try` 之外，tmpdir 创建失败逃逸为裸 `ErrnoException`→400 `plugin-error`→`unknown`，绕过 errno-only 脱敏。写前，宜移入守卫区。
- **R3-M3（宿主）**：`rmSync` finally（`plugins-host.ts:434-436`）`force:true` 仅忽略 ENOENT；Windows EBUSY/EPERM 清理抛出会掩盖在飞的 `plugin-pack-failed`（或成功返回）→`unknown`，在锁文件清理上回归 G4-M3。宜 try/catch 包裹清理（记日志不重抛）。
- **R3-M4（控制器）**：10 分钟总预算在每次 WS 抖动 / 可见切换时重置（`stopRemotePolling:266-272` 清 `remotePollStartedAt`，`connectionLost:991` 调之，`api.ts:291-296` 每次 socket close 发 exit）。3 次失败逃逸仍在，只弱化上限非死锁。宜仅在 `setRemoteExecuting(false)`/`adoptInventory` 重置。
- **R3-M5（控制器，测试缺口）**：G4-I3 新测试只走 `pending.saved` 腿（均经 `installLocal` 激活）；缺 `remoteExecuting` 单独、`operation` 单独、纯 `scope !== null` 无 pending 的隐藏激活腿，及隐藏 `remoteExecuting` 重连不起轮询 + 后可见恢复的断言。
- **R3-M6（UI，跨特性视觉漂移）**：全局 `.banner:has(> button)`（`styles.css:769-778`，特异度 0,1,1）压过 `.kb-banner`（0,1,0）：gap 10→12px，`> span {flex:1}` 使知识库双 span 横幅等宽分裂、按钮换行，并波及 `AutomationsView`/`App.tsx`。纯视觉无裁切，但规格 §9.1/A26 明确「插件市场尺寸变化不得意外改变知识库/专家团」。**宜合并前限定选择器作用域**（如 `.market-sources .banner:has(> button)`）并真实浏览器反证。
- **R3-M7（UI）**：来源面板去重（`MarketSourcePanel.tsx:171-173`）在 `requested !== effective` 时仍抑制等于 `pendingPluginMessage` 的 notice，误吞「已取消重启」确认句（实质由源变更横幅保留）。宜加 `requested === effective` 条件。
- **R3-M8（测试，继承）**：`test-port-mapping.ts` 证据语义误指——映射 spec 只查行号在范围内/非空，「50/50 行号有效」仅范围有效；多处指针落错测试（如 `routes.spec.ts:894` 落在 project-domain 测试内，真实覆盖在 1044–1098）。基线 `92233fb9c9` 即误指，本轮重指为机械非语义。覆盖在别处存在，非阻断；宜语义重指 + 收紧 spec 断言所在测试。
- **R3-M9（测试）**：G4-I2 Escape 焦点未断言——C1 Escape 测试只查框关闭，焦点回触发器仅在取消路径断言。宜补 Escape 后 `activeElement===toggle`。
- **R3-M10（测试，已登记债）**：`route-contract.spec.ts` 键集自证——`CLIENT_REQUIRED_KEYS`/`SERVER_EXPECTED_KEYS` 同文件手填，双向严格相等比较两份手填表非运行时形状（verb/path 已对真实 `ROUTES`/`ROUTE_TABLE` 校验）。`plugin.list` 已经真实 handler 键断言满足规格 §322/§432；其余方法键集仍手镜像。
- **已缓议可接受**：G4-M2（预览 `confirmDisabled`，`beginOperation` fail-closed 无二次安装）、G4-M5（`remoteExecuting` 重启锁，原生确认兜底，扩锁与「远端读失败不得锁死本地管理」裁定冲突）。

### 3. 控制器亲跑门禁收据（独立取证，非采信 §九）

- **命令**：`env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS corepack yarn check`（worktree，无冲突 GUI/dev/AA 进程，`ELECTRON_RUN_AS_NODE` 未设）。
- **退出码**：`CHECK_EXIT=0`（日志原值，无 tail/tee 掩盖）。
- **全腿**：Desktop `366 passed | 4 skipped (370)` 文件、`5966 passed | 15 skipped (5981)` 用例；`market-server` `14/244`、`update-server` `5/88`、`agent-catalog-server` `7/112`；`verify:*` 全过。日志中 `Error:` 行为负路径测试夹具预期 stderr，落在通过套件内。
- **空白卫生**：worktree 未提交 `git diff --check` 与已提交区间 `92233fb9c9..2950fc5337` 均 exit 0。
- **零副作用**：跑前/跑后受跟踪 `git diff` sha256 与 `status --porcelain` sha256 完全一致（`c701eaa4…` / `ad790c22…`），build 未改动任何受跟踪文件，§九 未提交工作完好。
- **范围诚实**：本收据锚定**当前 worktree 状态（含未提交修复）**，非新提交指纹；与 §九 记录的 `5966`/`558` 一致，独立证实实现者门禁记录属实。

### 4. 合并准入路径（在 §八「3」基础上校准）

1. **提交在途修复**：G4 修复目前未提交，已提交 HEAD `2950fc5337` 仍带 4 条 G4 Important。合并须先落提交，并把门禁收据锚定到最终提交指纹（代码不变，本收据结果仍成立）。
2. **裁定 R3-I1**：负责人选 (A) 宿主写前时限 或 (B) 接受并记录无界写权衡；控制器不代决。
3. **平台豁免**：Windows 桌面全链路、生产 `PINS_AT_RELEASE` 在线正装、macOS `NSOpenPanel` 面板内点选仍 `BLOCKED`/`PARTIAL`。按计划 §5 与知识库 M2-2 `R-7`/M2-3 先例，全量无头 PASS 不自动授权带 `BLOCKED` 合并，需负责人显式接受/豁免。
4. **建议合并前顺手收的 cheap Minor**：R3-M6（跨特性横幅漂移，规格明确禁止）、R3-M2/R3-M3（宿主 pack 守卫边界，Windows 相关）。其余 Minor 可留后续硬化 wave。

本节只记录独立复核结论，不修改产品代码，不授予合并或豁免；§八（Gemini 4 原文）、§九（实现者校准/修复）原文未改动。

---

## 十一、三轮复核的再校准与修复（本轮，对照当前 worktree）

- **性质**：负责人要求复核 §十 R3-I1 的推荐处理方式是否合理，再据校准结论修代码。本节先反证 R3-I1 的处方，再按 TDD 修正确认成立且安全的 Minor。原文 §十 各条编号保留，此处标注处置。
- **方法**：`/receiving-code-review`（对自开处方先反证再落实）+ `/test-driven-development`（先写失败测试、看它失败、最小实现、变异反证）。

### 1. R3-I1 复核：原推荐 (A) 不合理，降级 Minor，按 (B) 记录债，不做代码修复

四条独立反证（均亲读源码）：

1. **「下载 TCP 黑洞无限挂」不成立**：`catalog-client.ts:176-177` `requestStream` 有 `request.setTimeout(MARKET_HTTP_TIMEOUT_MS=15_000, () => request.destroy(...))`——制品下载流有 **15s 空闲超时**，对端停发即 destroy→502 结算。§十 R3-I1 的下载分论点误判。
2. **掐断 pnpm add 留半成品**：`plugins-host.ts:219-220` 不变量明记「CLI 未结束就被掐会留下半成品」。pnpm 虽支持 `AbortSignal`（`pnpm.ts:51-52`），但 kill 写 profile 的 pnpm add 会产生半成品 profile——(A) 的「加时限掐断」恰是宿主明令禁止的。
3. **busy 模态不可关是规格 §10 合规**，非缺陷：「写操作执行中不得由下层 Escape/关闭按钮/遮罩间接卸载确认框并表现为已取消」。§十 把它算作缺陷是误判。
4. **真实无界点只剩 pnpm add 极罕见病理挂起**：`--offline` 本地制品安装，正常要么完成、要么非零退出→`plugin-error`→unknown 结算；无限挂几乎无真实场景。

**校准结论**：R3-I1 从 Important 降为 Minor。任何代码修复要么危险（kill pnpm 留半成品）、要么重引入 G4-I1（客户端超时 abort 致宿主后续应答丢失、pending 丢）、要么为罕见场景过度工程。按 YAGNI 与风险权衡，正确裁定是 **(B) 接受并记录为已知可靠性债**，不做代码修复。若未来有真实用户报告，再评估「不 abort 宿主、仅客户端放弃等待并保留后台监听恢复」的复杂出口。这是对 §十 自开处方的反证修正。

### 2. 已修（TDD，RED→GREEN + 变异反证）

- **R3-M1（宿主 staging IO 误报 unknown → 写前确定失败）**：`stageLocalBytes`（`plugins-host.ts:344`）的 `MarketArtifactIoError` 映射由 500 `plugin-error` 改为 500 **`plugin-stage-failed`**（仍 errno-only 不泄路径），`marketApi.ts` `DEFINITE_PRE_WRITE_MUTATION_CODES` 加该码，`artifacts.ts:87` 注释同步。这是 G4-I4/M3 同类「写前拒绝误报 unknown」的遗漏：本地源制品化发生在 profile 写入之前，须为确定的写前拒绝（客户端判 failed、确认框可就地重试，规格 A11），与写后 `plugin-error`→unknown 区分。测试：`plugins-host.spec.ts` 真实 ENOTDIR（`.market-artifacts` 占位成文件 → `stageMarketArtifact` `writeFileSync` 抛错）+ controller 传输层（500 `plugin-stage-failed`→`uncertainOutcome:false`）+ C11 参数化（该码→failed）。变异反证：临时从白名单移除该码，相关测试转红，恢复后回绿。
- **R3-M6（跨特性横幅漂移）**：全局 `.banner:has(> button)`（特异度 0,1,1）压过 `.kb-banner`/`.missed-banner`（0,1,0），跨特性改变知识库/自动化/App 横幅的 gap 与 `>span` 布局，违反规格 §9.1/A26。修复：规则限定为 `.market-page .banner:has(> button), .market-sources .banner:has(> button)`；`MarketView.tsx:657` 根加 `market-page` 类（对齐既有 `kb-page`/`expert-team-page` 约定）；`styles.generated.ts` 经 `yarn gen:styles` 重新生成。测试：`styles-generated.spec.ts` 断言不存在行首未限定的全局 `.banner:has(> button)`、且市场/设置作用域内保留 flex。**视觉已真实 Chromium 反证（见 §十一.6）**。

### 3. 留后续硬化 wave（本轮不修，成本高于罕见场景收益）

- **R3-M2 / R3-M3**：修复需对 `node:fs` 做文件级 mock（`mkdtempSync`/`rmSync` 注入失败），且 R3-M3 是 Windows-only 锁文件清理、本机 macOS 无法真测 EBUSY；测试成本高于这些罕见边界的收益。保留 §十 记录，留后续硬化 wave 一并处理。
- 其余 §十 Minor（R3-M4 预算重置、R3-M5 测试补腿、R3-M7 去重误吞、R3-M8/M9/M10）本轮不扩范围，留后续。

### 4. 验证（已提交，锚定最终提交指纹）

- **提交**：`654bf98371`（`fix(market): close G4 review findings and R3 staging/banner defects`，源码+测试 15 文件）+ `7b6ee1c121`（`docs(market): record third-round review calibration and fixes`，3 文档）。§九 G4 修复与本节 R3-M1/M6 修复均已落入 `654bf98371`。
- **全量门禁（提交前 `654bf98371` 状态，控制器亲跑）**：`env -u ELECTRON_RUN_AS_NODE corepack yarn check` `CHECK_EXIT=0`；Desktop `366 passed | 4 skipped (370)` 文件、`5969 passed | 15 skipped (5984)` 用例（较 §九 的 5966 多 3 = 本轮 R3 新增测试）；`dsh-community-market` `13/303`、`market-server` `14/244`、`update-server` `5/88`、`agent-catalog-server` `7/112` 全绿。零受跟踪文件 mutation，`git diff --check` exit `0`。
- 受影响 16 套定向回归：`16 passed` / `561 passed`；`typecheck` exit `0`。
- Windows 桌面 / 生产 `PINS_AT_RELEASE` 在线正装 / macOS `NSOpenPanel` 面板内点选仍 `BLOCKED`/`PARTIAL`，本轮未补真机；R3-M6 视觉已真实 Chromium 反证（§十一.6）。

### 5. 对合并口径的影响

§十 的「1 Important 待裁定」经再校准**撤销**：R3-I1 降为 Minor 记录债，不再是合并前必须裁定的阻断项。当前代码（HEAD `7b6ee1c121`）为 **0 Critical / 0 Important / 若干 Minor**（多数为继承债/罕见边界/已缓议）。修复已全部提交、全量门禁在提交前状态绿、R3-M6 视觉已核对。合并仍需：负责人对平台 `BLOCKED` 项（Windows 桌面全链路、生产 `PINS_AT_RELEASE` 在线正装、macOS `NSOpenPanel` 面板内点选）显式豁免。本节只记录校准与修复，不授予合并或豁免。

### 6. R3-M6 视觉真实浏览器反证（Playwright Chromium，真实 styles.css）

- **方法**：以隔离 HTTP 服务挂载复刻真实 DOM 的页面（市场 `.market-page`、设置 `.market-sources`、知识库 `.kb-banner`、自动化 `.missed-banner`，均含 `> button`），link **提交后的真实 `styles.css`**，用 Playwright Chromium 读计算样式；再以「旧全局规则 CSS」（把 `.market-page/.market-sources .banner:has(> button)` 还原为全局 `.banner:has(> button)`）渲染同一页面做变异对比。
- **修复后（限定作用域）计算样式**：
  - `.market-page .banner.market-pending` / `.market-sources .banner.market-pending`：`display:flex`、`column-gap:12px`、`>span flex-grow:1`（市场/设置横幅 flex + 间距正常）。
  - 知识库 `.kb-banner`（双 span）：`column-gap:10px`、两个 `>span flex-grow:[0,0]`——恢复 `.kb-banner` 自身 10px，双 span **不再被 flex:1 等宽分裂**。
  - 自动化 `.missed-banner`：`>span flex-grow:0`（`>span flex:1` 未泄漏；其 `gap:12px` 来自 `.missed-banner` 自身定义 `:786`，非全局污染）。
- **旧全局规则（变异对比）计算样式**：知识库 `.kb-banner` 双 span `flex-grow:[1,1]`、`gap:12px`；`.missed-banner` `>span flex-grow:1`——证实旧全局规则确实跨特性覆盖知识库/自动化横幅，本修复精确消除了该泄漏。
- **截图证据（随分支提交）**：[11-r3m6-banner-scoped-fixed.png](../../evidence/plugin-market-settings/screenshots/11-r3m6-banner-scoped-fixed.png)（修复后）、[12-r3m6-banner-global-before.png](../../evidence/plugin-market-settings/screenshots/12-r3m6-banner-global-before.png)（旧全局规则对比）。截图内容为本构造的中文示例文案，无真实路径/凭据。
- **边界**：此为真实 Chromium 渲染真实 CSS 的选择器/计算样式核对（强于单测、直接证伪跨特性泄漏），非真实 Electron 应用窗口走查；真实应用内市场/知识库/自动化横幅的目视回归可在合并前真机验收一并复核。

---

## 十二、合并判定与负责人裁定（2026-12-12）

- **判定方式**：控制器派发 1 席独立评审复核 `654bf98371` 修复波（三轮评审均未覆盖该提交的代码），并亲跑全量门禁。评审席逐条反证六项声称闭合的修复，不采信「八」–「十一」结论。
- **独立复核结论**：`G4-I1` / `G4-I2` / `G4-I3` / `G4-I4` / `R3-M1` / `R3-M6` 全部闭合成立。测试走真实响应体 / 真实文件系统错误（仅桩 `fetch`），断言为真行为且抗变异（源码级反证；测试执行由下方门禁覆盖）。信任根、签名、`--offline --ignore-scripts`、`bundles` / `dependencyNames` / `immutable` 分离零触碰；写前白名单对照宿主全部抛出点核对无过度归类，C21a / C21b 写后 `plugin-error` 仍 `unknown`；`R3-I1` 降级依据（`catalog-client.ts` 15s socket 空闲超时）属实。
- **新发现 Minor（本轮 `R4-M1` / `R4-M2`，记债留后续硬化 wave，不阻断合并）**：
  - `R4-M1`（控制器）：隐藏态已激活重连若 inventory 读取失败，`observingConnection` 被清除，后续 `openSettingsRefresh` 与 `MarketSourcePanel` 不再重查 scope；跨代待重启横幅会残留到打开市场页或下一次写。触发面窄（需 hidden 重连 + `plugin.list` 持续失败 + 宿主换代），主链路已由 G4-I3 闭合。修复方向：设置页打开且 `inventory.phase === "error"` 时重跑 `fetchInventoryInternal`。
  - `R4-M2`（测试精度）：jsdom 29.1.1 不对禁用的聚焦元素执行 blur（评审席实测），G4-I2 的焦点断言单独不足以捕获旧缺陷，决定性断言是 `expect(toggle.disabled).toBe(false)`（已存在，闭合结论不变）；与 R3-M9 一并补 Escape 后焦点断言。
- **门禁收据（控制器亲跑）**：`env -u ELECTRON_RUN_AS_NODE corepack yarn check` 在 `9fa0af2931` 上 `CHECK_EXIT=0`；Desktop `366 passed | 4 skipped (370)` 文件、`5969 passed | 15 skipped (5984)` 用例；`market-server` `14/244`、`update-server` `5/88`、`agent-catalog-server` `7/112` 全绿；跑前后受跟踪文件零改动；区间 `git diff --check` exit `0`。
- **负责人裁定（2026-12-12）**：
  1. **平台缺口豁免**：Windows 桌面全链路（`BLOCKED`）、生产 `PINS_AT_RELEASE` 部署签名内网市场在线正装（`BLOCKED`）、macOS `NSOpenPanel` 面板内点选（`PARTIAL`）——按计划 §5 由负责人显式接受，延续知识库 M2-2 `R-7` / M2-3 先例；三项列入发布门禁真机验收时补验。
  2. **`R4-M1` / `R4-M2` 记债**，随 R3-M2 / M3 / M4 / M5 / M7–M10 留后续硬化 wave。
- **代码层面判定**：达到可合并质量基准（0 Critical / 0 Important）。合并以 PR CI 与 master CI 全绿为门禁；本文件仍只记录结论与裁定，不执行合并。
