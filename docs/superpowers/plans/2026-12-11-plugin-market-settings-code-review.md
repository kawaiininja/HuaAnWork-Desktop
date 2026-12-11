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
