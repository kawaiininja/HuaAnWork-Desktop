# 插件市场与插件设置改版需求规格评审报告

- 日期：2026-12-09
- 评审对象：[`docs/superpowers/specs/2026-12-09-plugin-market-settings-design.md`](./2026-12-09-plugin-market-settings-design.md)（第三版需求整理稿）
- 源码基线：`92233fb9c954689fb5cb46a3ca6583a4e25eada9`（核验与当前仓库 `HEAD` 一致）
- 评审方法：对照仓内客户端页面/逻辑、宿主路由/服务、市场服务端、上游契约 Schema 及现有测试门禁的源码级逐条核验（仅文档审阅，不改动产品代码或规格正文）
- 首轮评审结论：**`REVISE / With fixes`**（须补齐 **3 项 Critical** 裁定与相关 **Important** 边界后，再进入实施计划）
- 发现汇总：
  - **Critical（必须裁定并回填规格）**：3 项（`C-1`–`C-3`）
  - **Important（建议在编写实施计划前补齐）**：6 项（`I-1`–`I-6`）
  - **Minor（顺手打磨）**：3 项（`M-1`–`M-3`）

---

## 1. 总体评价与应保留的基线（Strengths）

1. **源码基线核实扎实，无幻觉声称**：[规格 §3](./2026-12-09-plugin-market-settings-design.md#L68-L82) 的 8 条现况对比与 [§13](./2026-12-09-plugin-market-settings-design.md#L371-L392) 的 16 个索引路径经逐一核验全部存在且语义准确；对“不可移除集合（`IMMUTABLE_BUNDLES`）大于实际清单（`dsh.profile.bundles`）”、“`plugin.list` 缺 `immutable` 字段”、“市场目录含无制品项”、“市场安装 `installed` 读 `dependencies` 而本地清单读 `bundles`”等关键架构差异均已准确识别。
2. **安全边界与防绕过纪律清晰**：[§6](./2026-12-09-plugin-market-settings-design.md#L198-L234) 与 [§8](./2026-12-09-plugin-market-settings-design.md#L269-L286) 严格守住了零依赖/无脚本预检、同源钉扎、`--offline --ignore-scripts`、单一受信任内网源与两槽公钥信任根，以及“验签/SHA-256/预检失败禁止提供旁路”（R23）的既有安全基线，同时明确禁止将原型静态示例数据带入产品。
3. **范围收敛与验收诚实度高**：[§2.3 非目标](./2026-12-09-plugin-market-settings-design.md#L58-L67) 明确排除不相关域与单插件启停/自动更新等扩张项；[§11 验收矩阵（A01–A28）](./2026-12-09-plugin-market-settings-design.md#L324-L358) 与 [§12 验证现状](./2026-12-09-plugin-market-settings-design.md#L359-L370) 严格区分“待实现后验证”、原型结构验证及 macOS/Windows 真机证据边界。

---

## 2. Critical（进入实施计划前必须裁定并回填规格）

### C-1：规格“自包含”声明与「市场设置」模块“对照第三版原型不变”存在根本矛盾，且缺失关键状态语义

- **位置**：
  - 规格：[§1](./2026-12-09-plugin-market-settings-design.md#L11-L28)、[§7.1–§7.2](./2026-12-09-plugin-market-settings-design.md#L246-L268)、[A19](./2026-12-09-plugin-market-settings-design.md#L348)、[§12](./2026-12-09-plugin-market-settings-design.md#L365)
  - 源码对照：[`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L41-L46)（[#L193-L286](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L193-L286)）、[`desktop-market.ts`](../../../dsh-plugin-huaanwork/src/desktop-market.ts#L25)、[`market-source-panel.spec.ts`](../../../dsh-plugin-huaanwork/tests/client-huaanwork/market-source-panel.spec.ts#L112-L118)、[`market-view.spec.ts`](../../../dsh-plugin-huaanwork/tests/client-huaanwork/market-view.spec.ts#L580-L618)
- **问题详情**：
  1. 规格 §1 明确要求“本文独立描述全部需求，不要求实现者能够访问该本机文件”，但 R4、§7.1、§7.2、A19 与 §12 又将「市场设置」模块的形态、控件与验收直接锚定在仓外不可访问的本机 Canvas 原型（`huaanwork-plugin-design.canvas.tsx`）上，要求“对照第三版……不被迁移改写”。
  2. 现行产品 [`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L193-L286) 采用的是**常展来源信息卡 + 二选一 `role="radiogroup"`（`禁用插件市场` / `华安内网市场`）+ 虚线禁用「添加更多市场源」占位块**；而 §7.2 描述的是**「启用内网插件市场」开关 + 居中来源信息块 + 可展开「查看来源与校验信息」**，两者并非同一 UI 结构。脱离原型后，文档缺少以下硬性规定：
     - **开关控件与确认流语义**：启用控件是 `checkbox` 样式开关还是 `role="switch"`？点击后是保持旧状态等待确认框保存，还是即时拨动并在取消时回退？启用与关闭两种方向确认弹窗的标题、影响说明、按钮文案分别是什么？
     - **折叠信息与状态矩阵**：「查看来源与校验信息」默认折叠还是展开？“信任状态”在 5 种真实组合（未启用 / 加载中 / 读取失败 / 信任锚未配置 / 信任锚已配置）下的精确文案、标签/状态色是什么？
     - **非华安 provider 值的兜底语义**：[`desktop-market.ts`](../../../dsh-plugin-huaanwork/src/desktop-market.ts#L25) 的 `DesktopMarketProvider` 联合类型为 `'disabled' | 'community-market' | 'dsh-market' | 'huaanwork-market'`。现行二选一 `radiogroup` 下，若本机 `state.json` 持久值为 `community-market` 或 `dsh-market`，两个单选按钮均不选中；改成单个布尔开关「启用内网插件市场」后，这两类历史/手工配置应显示为关闭态、非标准来源提示，还是不可切换状态，以及点击切换的目标值是什么，均未定义。
     - **既有测试锁死冲突**：[`market-source-panel.spec.ts`](../../../dsh-plugin-huaanwork/tests/client-huaanwork/market-source-panel.spec.ts#L112-L118) 与 [`market-view.spec.ts`](../../../dsh-plugin-huaanwork/tests/client-huaanwork/market-view.spec.ts#L580-L618) 严格断言了 `data-market-provider`、`<div className="market-source-disabled" aria-disabled="true">` 以及精确字符串 `"当前版本仅支持内网单一受信任源"`，而 §7.2 给出的是 `"当前仅支持企业统一配置的单一受信任源。"`。
- **影响**：在不访问本机 Canvas 文件的前提下，实施者无法无歧义地实现 §7.2 与通过 A19，必然导致实施计划返工或自行猜测界面结构。
- **修复建议**：
  - 将第三版「市场设置」模块的精确组件结构、控件角色、启/停确认框文案、折叠默认态、5 态信任展示规则及 `community-market`/`dsh-market` 兜底规则完整书面化写入 §7.2；
  - 将 A19 改为“对照本规格 §7.2 条款验收”，不再把仓外不可访问原型作为门禁基线，并明确既有旧版单选测试在迁移后应同步更新/替换的边界。

---

### C-2：取消重启后的列表更新与“逐卡待重启 / 跨重挂载待重启”状态在宿主侧无事实支撑，且与 `plugins-host` 返回契约冲突

- **位置**：
  - 规格：[§5.4](./2026-12-09-plugin-market-settings-design.md#L181-L183)、[§6.2](./2026-12-09-plugin-market-settings-design.md#L215)、[§6.3](./2026-12-09-plugin-market-settings-design.md#L223)、[§6.4](./2026-12-09-plugin-market-settings-design.md#L231)、[§9.2 #5](./2026-12-09-plugin-market-settings-design.md#L309)、[A13](./2026-12-09-plugin-market-settings-design.md#L342)
  - 源码对照：[`plugins-host.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts#L78-L84)（[#L197-L207](../../../dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts#L197-L207)、[#L399-L421](../../../dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts#L399-L421)）、[`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L168-L169)（[#L427-L436](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L427-L436)、[#L478-L486](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L478-L486)）、[`App.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/App.tsx#L5124-L5125)、[`desktop-settings-controller.ts`](../../../dsh-plugin-huaanwork/src/desktop-settings-controller.ts#L73-L82)
- **问题详情**：
  1. **`plugins-host` 取消重启分支返回变更前快照**：在 [`plugins-host.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts#L202-L207) 与 [`#L416-L421`](../../../dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts#L416-L421) 中，`addPlugin` 与 `removePlugin` 在 `dsh plugin` 已改写 `package.json` 后调用 `requestRestart()`；当用户取消重启时，函数刻意返回变更前的 `bundles: [...before]`（且 `market/routes.ts` 的 `execute` 直接复用 `addPlugin` 返回该快照）。现行 [`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L478-L486) 的 `confirmLocalAdd` 仅消费 `listed.bundles` 且不刷新列表，[`removeBundle`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L427-L436) 亦然——因此取消重启后直接依赖该返回值无法看到新装插件，也无法按盘上真实清单更新。
  2. **缺少宿主级“启动生效清单 vs 盘上清单”真相源**：市场开关之所以能跨页面/刷新保持“待重启”，是因为 [`DesktopSettingsController`](../../../dsh-plugin-huaanwork/src/desktop-settings-controller.ts#L91-L96) 持久化了 `requested` 并固定了本代启动时的 `effective`。反观插件装卸，**宿主侧没有任何启动快照或待重启差集记录**，`MarketView.tsx:168` 的 `pendingRestart` 只是组件局部 `useState`。由于 [`App.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/App.tsx#L5124-L5125) 在切离 `view === "market"` 时会直接卸载 `<MarketView />`，若仅保留组件局部状态，根本无法满足 §5.4 逐卡「待重启」标签、§6.4/A13 离开重进不丢失待重启态、以及 §9.2 #5“基于宿主事实而非本地假状态”。
  3. **移除并取消重启后的卡片形态未裁定**：用户移除用户插件并取消重启后，盘上 `dsh.profile.bundles` 已不含该插件，但运行中的 Host generation 仍加载着它。此时在「已安装」网格中，是**按盘上清单立即移出该卡片、仅保留页面级「重启后不再加载」横幅**，还是**在网格中保留一张带「待重启（将移除）」状态的卡片**？§5.4 与 §6.3 对此描述存在歧义。
- **影响**：决定是否需要在宿主读侧记录本代启动时的生效插件集合（或待重启差集），以及取消重启分支的客户端刷新协议；若不在规格层裁定，实施阶段会在宿主接口与 UI 状态持久化上产生根本分歧。
- **修复建议**：
  - 在 §5.4 / §6.2–§6.4 / §9.2 明确裁定：
    1. 宿主是否在本代启动时记录生效 `bundles` 快照（通过只读列表响应暴露 `loadedBundles` 或 `pendingRestart` 差异），使逐卡「待重启」与跨页面/重挂载横幅真正有宿主事实源（并在市场安装切走后台完成再返回时也能准确亮起「待重启」）；
    2. 明确“移除并取消重启”的卡片规则（建议：卡片按当前权威清单移出或标明“待移除（重启后不再加载）”，两者择一写死——若选保留卡片则必须依赖宿主提供启动快照）；
    3. 明确 `plugin.add`/`plugin.remove` 取消重启后前端必须重拉权威本地清单（或明确 `plugins-host` 返回值的消费契约）。

---

### C-3：统一目录（「全部」/「可安装」）的数据拼装契约与 `dependencies` vs `bundles` 判定存在实质性裂口

- **位置**：
  - 规格：[§5.2](./2026-12-09-plugin-market-settings-design.md#L147-L157)、[§8](./2026-12-09-plugin-market-settings-design.md#L278)、[§9.2 #4](./2026-12-09-plugin-market-settings-design.md#L308)、[A03–A04](./2026-12-09-plugin-market-settings-design.md#L332-L333)、[A17](./2026-12-09-plugin-market-settings-design.md#L346)
  - 源码对照：[`market/routes.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts#L149-L151)（[#L180-L211](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts#L180-L211)）、[`catalog-client.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/catalog-client.ts#L9-L10)、[`manifest-prepare.ts`](../../../market-server/src/manifest-prepare.ts#L219-L237)、[`logic/market.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/market.ts#L47-L79)
- **问题详情**：
  1. **双接口无缓存拼装撕裂与字段缺失**：[`catalog-client.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/catalog-client.ts#L9-L10) 规定无 catalog 缓存，每次请求均拉取并验签。现行 [`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L180-L183) 并发请求 `/catalog` 与 `/installable`：两者会触发两次远程拉取与验签，极端情况下可能一次命中旧 revision、另一次命中新 revision 或一成一败；同时现行 [`handleInstallable`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts#L191-L209) 按 `item.name` 覆盖映射且**未透传 `categories`**（而 `/catalog` 透传了完整 `item`，却没有 `files` 中的 `size`/`sha256`）。
  2. **同包名多版本关联粒度未定义**：§5.2 规定“目录项与制品按明确身份关联……涉及版本时保留版本标识，不把同名不同版本的摘要、制品或校验值拼到一起”。但 [`manifest-prepare.ts`](../../../market-server/src/manifest-prepare.ts#L219-L237) 中每个 `CatalogEntry` 有唯一 `id`，允许同一 `packageName` 在目录中有多条不同版本的记录，而 `files` 只有 `(name, version)` 没有 `id`。当目录中出现同 `name` 不同版本时，「全部」/「可安装」是以 `(name, version)` 为键还是以包聚合？「已安装」若按包名去重、同包存在另一版本制品时是判为已安装还是仍可安装？未在规格中写明。
  3. **本地清单损坏会连带击穿目录读取，导致 A17 不可达**：现行 [`handleInstallable`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts#L189) 在服务端直接调用 `readProfileDependencies(profileDir)`。一旦 `package.json` 损坏导致本地清单不可读，`readProfileDependencies` 抛出的语法错误会让 `handleInstallable` 返回 `500 internal`，前端 `loadCatalogSide` 的 `Promise.all` 整体落入 error，导致目录也打不开——与 A17“本地清单读取失败但目录可读”直接矛盾。相反，当 `package.json` `ENOENT` 时，`readProfileDependencies` 返回 `{}`（全判未安装），而 `listPlugins` 返回 2 个 `fallbackProfileBundles()`（如果目录刚好含这两个内置包，两边判定会冲突）。
  4. **`dependencies` vs `bundles` 不一致导致「管理」跳转断链**：[`installedNames`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts#L150) 读 `dependencies`，而「已安装」页读 `dsh.profile.bundles`。若某个包在 `dependencies` 中但不在 `bundles` 中，「全部」卡片显示「已安装 / 管理」，点击后跳到「已安装」并清空搜索却找不到对应卡片；若某内置包在 `bundles` 中且出现在目录里但不在 `dependencies` 中，则会被误判为可安装。
- **影响**：直接决定统一目录的数据流形态、卡片关联规则、防重复安装口径和 A03/A04/A17 的正确性。
- **修复建议**：
  - 在 §5.2 和 §9.2 明确：
    1. 统一目录与可安装态应基于**单次验签清单视图**派生，不依赖前端并发调两次无缓存接口再硬拼；明确 `catalog.items` 与 `manifest.files` 的精确关联键（`package.name ?? item.name` + `latestVersion` 与 `file.name + file.version`）及同包多版本的展示/安装判定规则；
    2. 明确统一已安装判定的权威集合口径（例如对宿主可见 `bundles ∪ dependencies` 阻断重复安装，并定义异常差异条目的提示方式）；
    3. 明确当本地清单读取失败（如 `package.json` 损坏）时，目录接口必须保持可读并显式标出本地状态不可用/未知，前端不得把未知安装态伪装为“可安装”。

---

## 3. Important（建议在编写实施计划前补齐）

### I-1：市场禁用态与“待重启开启”态下「设置 → 插件」来源信息块的数据源与展示边界未界定

- **位置**：[§7.2](./2026-12-09-plugin-market-settings-design.md#L259-L267)、[§8](./2026-12-09-plugin-market-settings-design.md#L274)、[A20](./2026-12-09-plugin-market-settings-design.md#L349)；对照 [`market/index.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/index.ts#L53-L91)、[`desktop-settings-controller.ts`](../../../dsh-plugin-huaanwork/src/desktop-settings-controller.ts#L99-L120)、[`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L181-L208)
- **问题**：出厂默认 `market.effective === "disabled"` 时，`huaanwork-market` wrapper 未加载，`/api/huaanwork-market/state` 恒返回 `404`，而 `/api/desktop/settings` 不包含 `origin`、`currentKeyId` 与 `maxAcceptedRevision`。现行 `MarketSourcePanel` 会把该 404 渲染为红色 `ErrorPanel` 并隐去来源块；在“用户刚开启开关但尚未重启（`requested = "huaanwork-market", effective = "disabled"`）”时，`/state` 同样 404。
- **影响**：若不规定 `effective === "disabled"` 时设置页的预期展示与取数条件，禁用态下设置页会错误呈现红色故障提示，或诱导实现者硬编码默认地址。
- **修复建议**：在 §7.2 明确：`effective === "disabled"` 时不将未注册路由视为错误（不触发红色 `ErrorPanel`），来源块以中性状态显示「市场未启用」（或「已开启，重启后生效并读取来源信息」），展开校验信息时各只读字段诚实显示“未启用，暂不可读”，不硬编码默认地址或公钥。

### I-2：既有路由总数（110 / 7）与契约测试锁死面未在 §9.2 标明边界

- **位置**：[§9.2 #3](./2026-12-09-plugin-market-settings-design.md#L307)；对照 [`huaanwork-host/routes.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/routes.ts#L860)、[`route-contract.spec.ts`](../../../dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts#L174)（[#L358](../../../dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts#L358)、[#L530](../../../dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts#L530)）、[`market-routes.spec.ts`](../../../dsh-plugin-huaanwork/tests/huaanwork-host/market-routes.spec.ts#L223)、[`market-view.spec.ts`](../../../dsh-plugin-huaanwork/tests/client-huaanwork/market-view.spec.ts#L923)
- **问题**：仓内门禁测试锁死了两处硬指标：① 表内 `ROUTE_TABLE` 恒 `110` 条，且核查发现 [`route-contract.spec.ts`](../../../dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts#L174) 将 `plugin.list` 的返回键错登记为历史残留 `['plugins']`（实际服务端返回 `{ bundles }`）；② 表外 `HUAANWORK_MARKET_ROUTES` 恒 `7` 条（且 [`market-view.spec.ts:923`](../../../dsh-plugin-huaanwork/tests/client-huaanwork/market-view.spec.ts#L923) 通过源码正则扫描 `MARKET_ROUTE_PATHS`）。§9.2 #3 允许“必要的桌面自有读侧补齐”，但未声明应优先通过扩展既有接口负载实现还是允许新增路由。
- **修复建议**：在 §9.2 注明路由契约约束——优先通过向后兼容地扩展 `plugin.list` / 市场读接口返回字段补齐 `immutable` 与目录合并数据（保持 `110` / `7` 路由面与 `desktop-settings` 契约稳定），并注明实施时需同步修正 `route-contract.spec.ts` 中 `plugin.list` 的历史键名登记。

### I-3：“切换 profile”（§9.2 #6 / A27）与高级壳运行模型不匹配，而真正的客户端并发竞态点未明确

- **位置**：[§9.2 #6](./2026-12-09-plugin-market-settings-design.md#L310)、[A27](./2026-12-09-plugin-market-settings-design.md#L356)；对照 [`profile-service.ts`](../../../dsh-plugin-huaanwork/src/profile-service.ts#L125-L160)、[`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L176-L224)
- **问题**：HuaAnWork 高级壳（`client-huaanwork`）没有渲染期切换 profile 的入口，桌面端 [`selectProfile`](../../../dsh-plugin-huaanwork/src/profile-service.ts#L125-L160) 必须通过重启整个 Host generation 生效，不存在进程内热切 profile 的场景。相反，现行 [`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L176-L208) 中的 `loadCatalogSide` 和 `loadInstallations` 均没有 `mountedRef` 与单调请求序号守卫，连点重试或卸载后迟到响应仍会覆盖最新状态。
- **修复建议**：将 §9.2 #6 与 A27 拆实为两条可测要求：① 宿主侧以当前 generation 的 `profileDir` 为界隔离持久化清单、制品与 revision 状态（切 profile 重启后不读取旧档案缓存）；② 客户端侧对并发刷新、重试防抖与重新挂载加单调请求序号/卸载守卫，拒绝迟到响应覆盖新态。

### I-4：Settings 弹窗 Escape 嵌套冲突、「本地安装」弹窗流及「移除确认」细节未定型

- **位置**：[§4.1](./2026-12-09-plugin-market-settings-design.md#L122-L128)、[§6.2](./2026-12-09-plugin-market-settings-design.md#L211-L216)、[§6.3](./2026-12-09-plugin-market-settings-design.md#L221-L224)、[§10](./2026-12-09-plugin-market-settings-design.md#L319-L320)；对照 [`Settings.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx#L734-L741)、[`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L139-L149)、[`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L450-L493)（[#L713-L722](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L713-L722)）
- **问题**：
  1. **Escape 与遮罩关闭冲突**：现行 [`Settings.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx#L734-L741) 没有 Escape 关闭、焦点陷阱或遮罩点击关闭；而 [`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L139-L149) 的确认弹窗挂了 `window` 级 `keydown` 监听（C1）。若给 `Settings` 同步加 `window` 级监听，按注册顺序设置父层会同时或先于子确认框响应 Escape，甚至在保存中直接卸载确认框。另 §10 提及“不允许因 Escape 或背景点击而表现为已取消”，但未明确查看态弹窗/设置层是否要求支持点击背景遮罩关闭。
  2. **「本地安装」是一步单弹窗还是两步确认**：现行产品是“页签内选/填路径 → 弹出确认框”。改为工具栏直接弹「本地安装」弹窗后，弹窗内点击「浏览目录…」是**回填输入框、由用户点弹窗主按钮确认安装**，还是选完再叠第二层确认？且安装失败时（§6.2 “留在可恢复状态”）是否**留在弹窗内保留输入路径并就地报错**（现行 `confirmLocalAdd` 是在关闭弹窗后通过顶部 `notice` 报错，若沿用会导致路径丢失），初始焦点应在路径输入框还是「取消」？
  3. **新增「移除确认弹窗」缺少规格要素**：现行 [`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L719) 点击「移除」无二次确认；规格新增确认弹窗后，应明确其必须展示的包名、重启后停止加载说明、按钮文案及初始安全焦点。
- **修复建议**：在 §6.2、§6.3 与 §10 中明确单层「本地安装」弹窗的回填与原地失败留窗语义、「移除确认」弹窗必含内容、以及“顶层确认框存在或写操作进行中时，屏蔽下层弹窗与设置层的 Escape/遮罩关闭”。

### I-5：安装预览请求无防重入守卫；本地操作跨切页观察边界与「可安装」原地落点需说明

- **位置**：[§6.1](./2026-12-09-plugin-market-settings-design.md#L202-L206)、[§6.4](./2026-12-09-plugin-market-settings-design.md#L232-L233)、[A14](./2026-12-09-plugin-market-settings-design.md#L343)；对照 [`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L351-L394)、[`market/routes.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts#L168)
- **问题**：
  1. 现行 [`startInstall`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L351-L364) 调 `POST /operations/preview` 没有任何加载态或单飞守卫，快速连点不同插件卡片的「安装」会发出多个并发 preview 请求并互相覆盖弹窗；§6.1 仅约束了 confirm 后的 execute 阶段。
  2. §6.4 要求“安装进行中切离页面后再返回，需要恢复对进行中操作的观察”。宿主侧目前仅市场安装暴露了 `/state.executing` 标志，**本地安装（`plugin.add`）和移除（`plugin.remove`）在宿主侧没有对应的在飞状态查询端点**（仅能通过 `pnpm-busy` 409 拒冲突）。规格未区分市场安装与本地安装/移除在切离重进时的观察能力要求。
  3. 在「可安装」标签页完成市场安装并取消重启后，该条目因已安装按 §5.2 规则会从「可安装」消失（而在「全部」页则原地变为「待重启 / 管理」），§6.1 应明示此视图表现以免测试/验收误判。
- **修复建议**：在 §6.1 补全预览阶段的忙态与防重入约束（含“安装并暂不重启后在「可安装」vs「全部」的卡片表现”），并在 §6.4 明确跨切页恢复观察究竟仅针对市场安装（或需由宿主/应用层对称补齐本地安装与移除的在飞观察态）。

### I-6：过时文案、旧页签指引清理清单存在遗漏，且需防 `ErrorPanel` 复用产生自指循环

- **位置**：[§3](./2026-12-09-plugin-market-settings-design.md#L80)、[§8](./2026-12-09-plugin-market-settings-design.md#L274-L275)、[A23](./2026-12-09-plugin-market-settings-design.md#L352)；对照 [`logic/marketErrors.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/marketErrors.ts#L48)（[#L85](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/marketErrors.ts#L85)）、[`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L378)、[`logic/market.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/market.ts#L279)、[`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L489)（[#L668](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L668)）、[`Settings.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx#L8-L11)
- **问题**：
  1. 除了规格提到的 `Settings.tsx` 模型页底部说明外，以下位置仍硬编码指向已撤销的「本地安装」或「来源」页签：[`logic/marketErrors.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/marketErrors.ts#L48)（`unreachable` 指向“切换到「本地安装」页签”）、[`logic/marketErrors.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/marketErrors.ts#L85)（`not-registered` 指向“在本页「来源」页签……”）、[`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx#L378)（`ErrorPanel` 硬编码旁路提示）、[`logic/market.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/market.ts#L279)、[`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L668)。
  2. [`Settings.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx#L8-L11) 中的 `PLUGIN_CONFIRM` 仍包含历史术语 `sidecar`，`PLUGIN_APPLY_FAIL = "禁用后装插件并重启"` 目前被 [`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx#L489) 直接用作本地安装失败前缀，语义极易误导。
  3. 如果 `not-registered` 文案改为提示“前往设置 → 插件（或点击管理插件）启用”，而「设置 → 插件」内部复用同一个 `ErrorPanel`，则在设置页内会出现“请前往设置 → 插件”的自指死循环提示（且 `I-1` 中禁用态原本不应直接弹红色故障卡）。
- **修复建议**：在 §6.2、§7.1、§8 补齐受影响文案的替换规则（消除“本地安装/来源页签”、“禁用后装插件并重启”与 `sidecar` 过时术语），并明确市场页与设置页错误引导的上下文隔离。

---

## 4. Minor（建议顺手打磨）

1. **卡片“描述”与“分类”字段的 Schema 口径对齐**（[§5.3–§5.4](./2026-12-09-plugin-market-settings-design.md#L161-L186)）：[`catalog-provider-page.schema.json`](../../../dsh-community-market/docs/schemas/catalog-provider-page.schema.json#L276-L319) 同时定义了必填 `summary`（≤ 1000 字符）和可选长文 `description`（≤ 5000 字符），以及小写 slug 数组 `categories`（且现行 `/installable` 未透传 `categories`）。建议在 §5.3–§5.4 明确卡片正文采用 `summary`（避免超长 `description` 撑破三列网格），并说明 `categories` 是原样展示 slug 还是做数量截断、是否参与搜索匹配。
2. **断点测量基准明确（视口 `@media` vs 容器 `@container`）**（[§5.1](./2026-12-09-plugin-market-settings-design.md#L140)、[A24](./2026-12-09-plugin-market-settings-design.md#L353)）：当前知识库在 [`styles.css`](../../../dsh-plugin-huaanwork/src/client-huaanwork/styles.css#L5405-L5434) 使用视口 `@media (max-width: 900px)` / `(max-width: 640px)`。桌面窗口含 ~240 px 左侧栏时，若仅按视口宽度 920–1000 px 排三列，主内容区实际不足 760 px，单列仅有 ~220 px 极易挤压标题与操作按钮。建议明确该断点是以“整个窗口宽度”还是“市场内容容器宽度”为准。
3. **加载中/失败态左侧计数位与「全部」/「已安装」真实空态文案**（[§5.3](./2026-12-09-plugin-market-settings-design.md#L164-L167)）：规格已明确「可安装」真空文案为「暂无可安装插件」，建议补齐加载中/读取失败时左侧计数位的占位规则（隐藏或显示占位符，不显示可信的 `0`），以及「全部」目录真空（市场已启用但未发布任何插件）与「已安装」真空时的标准提示。

---

## 5. 进入实施计划前的准入裁定汇总表

| 序号 | 待裁定 / 修订事项 | 对应发现 | 建议回填位置 |
| --- | --- | --- | --- |
| 1 | 补全「市场设置」控件形态、开关确认流、折叠默认态、5 态信任展示及 `community-market`/`dsh-market` 兜底，消除对仓外原型的测试/验收依赖 | `C-1`、`I-1` | §1、§7.2、A19–A21 |
| 2 | 裁定宿主是否暴露本代启动 `bundles` 快照（作为逐卡「待重启」与跨重挂载横幅事实源），规定移除取消重启后的卡片形态与本地安装/移除重拉权威清单规则 | `C-2`、`I-5` | §5.4、§6.2–§6.4、§9.2 #5、A13–A14 |
| 3 | 统一目录与可安装态的单次清单数据源、明确同包多版本关联键与 `bundles ∪ dependencies` 一致性口径，并隔离本地 `package.json` 损坏对目录可读性的破坏 | `C-3`、`I-2` | §5.2、§8、§9.2 #3–#4、A03–A04、A17 |
| 4 | 补清 Settings 与子确认框的 Escape/遮罩分层、单弹窗「本地安装」回填与失败留窗、新增「移除确认」要素，以及全量过时文案替换清单 | `I-3`、`I-4`、`I-6`、`M-1`–`M-3` | §5.1、§5.3、§6.1–§6.3、§8、§9.2 #6、§10、A23–A24、A27 |

---

## 6. 实施后处置追踪（2026-12-11）

本节按最终代码与[验收证据报告](../../evidence/plugin-market-settings/acceptance.md)追加回填处置状态；第 1–5 节首轮评审历史原文保持不变。

| 原编号 | 最终落实提交与源码位置 | 验证方式与状态 |
| --- | --- | --- |
| C-1 | `0d7e885635` / `556e11e4c0`：[`MarketSourcePanel.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketSourcePanel.tsx)、[`Settings.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/Settings.tsx)、[`pluginMarketController.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts) | 单测（`market-source-panel.spec.ts`）+ `REAL (macOS)` 验证 switch/折叠详情/双态提示与 legacy 显式转换 |
| C-2 | `2cc85691d6` / `0d7e885635`：[`plugins-host.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts)（只读 inventory + `scope`）、`pluginMarketController.ts`（App 级单飞与 pending 状态）、[`MarketView.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx) | `plugins-host.spec.ts` + `plugin-market-controller.spec.ts` + `REAL (macOS)` 取消重启跨页保留与多轮 `PID` 真重启 |
| C-3 | `2cc85691d6`：[`catalog-client.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/catalog-client.ts) + [`market/routes.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/market/routes.ts)（单次目录响应附 `revision` / `artifacts`）、[`market.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/market.ts) | `market-routes.spec.ts` + `market.spec.ts` + `REAL-SERVICE` 离线签名；`PINS_AT_RELEASE` 在线正装在真实 Electron 因环境/私钥 `BLOCKED` |
| I-1 | `2cc85691d6` / `0d7e885635`：`shouldProbeMarketRemote` 门控 + `MarketSourcePanel.tsx`（区分 `disabled` 中性与 `effective=huaanwork-market` 故障） | `plugin-market-controller.spec.ts` + `REAL (macOS)` 禁用→开启待重启→开启不可达完整三态切换 |
| I-2 | `2cc85691d6`：保持 110 / 7 路由面扩展载荷；修正 [`route-contract.spec.ts`](../../../dsh-plugin-huaanwork/tests/huaanwork-host/route-contract.spec.ts) `plugin.list` 契约键并补 `routes.spec.ts` 真响应断言 | 完整 `corepack yarn check`（`CHECK_EXIT=0`） |
| I-3 | `2cc85691d6`：[`holders.ts`](../../../dsh-plugin-huaanwork/src/huaanwork-host/holders.ts) 每代装配独立 `pluginInventoryScope` + `pluginMarketController.ts` 序号/epoch/disposed 守卫 | 控制器竞态单测与变异校准 + `REAL (macOS)` 换代重启 |
| I-4 | `0d7e885635`：[`PluginConfirmDialog.tsx`](../../../dsh-plugin-huaanwork/src/client-huaanwork/PluginConfirmDialog.tsx) + `Settings.tsx` 统一接入 `@deepseek-ai/dsh-client-ui-primitives` 的 `useModalLayer`，移除旧 `window` Escape；单弹窗回填留窗与移除确认落实 | `plugin-confirm-dialog.spec.tsx` + `MOCK-UI` + `REAL (macOS)` 嵌套 `Escape`/遮罩忽略/焦点安全 |
| I-5 | `2cc85691d6` / `0d7e885635`：`requestPreview` 预览单飞、切离失效、install/remove/source 共用单飞锁与安装退场表现 | 控制器与组合单测；远端缓慢操作切页仅 `UNIT-ONLY`（真实服务/桌面远端受环境与耗时约束） |
| I-6 | `0d7e885635`：[`marketErrors.ts`](../../../dsh-plugin-huaanwork/src/client-huaanwork/logic/marketErrors.ts) 双 surface（`'market'`/`'settings'`）及清理 `PLUGIN_APPLY_FAIL`/`PLUGIN_CONFIRM`/旧提示 | `marketErrors.spec.ts` + `REAL (macOS)` 无自指或误导文案 |
| M-1–M-3 | `2cc85691d6` / `0d7e885635` / `556e11e4c0`：卡片正文取 `summary`、视口 `@media` 三/二/一列局部选择器、四态计数与三类空态文案 | `MOCK-UI`（1280/1000/901/900/641/640/520 实测）+ `settings.spec.ts` / `market-view.spec.ts` |
