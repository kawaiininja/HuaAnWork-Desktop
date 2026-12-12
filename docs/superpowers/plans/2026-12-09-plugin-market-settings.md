# 插件市场与插件设置改版 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将市场收敛为「全部／可安装／已安装」，集中本地安装与移除，并把来源设置迁入「设置 → 插件」，完整实现规格 A01–A28。

**Architecture:** 扩展既有 `plugin.list` 作为独立本地清单读侧，扩展既有市场 `/catalog` 返回同一次验签取得的目录与制品摘要。由 App 持有一个实例级市场控制器，页面只持有短命弹窗与焦点，操作结果、待重启事实和页面筛选不随 MarketView 卸载丢失。保留现有写接口、安全校验和原生重启链；弹窗复用已安装依赖公开导出的 `useModalLayer`，不另建全局弹窗系统。

**Tech Stack:** TypeScript、React、现有 Cordis Host／Electron、Vitest／jsdom、现有 CSS 变量与样式生成器、Yarn 4.18.0；不新增依赖。

**Spec:** [插件市场与插件设置改版需求规格](../specs/2026-12-09-plugin-market-settings-design.md)，包括 §12.1 校准处置；[首轮评审](../specs/2026-12-09-plugin-market-settings-design-review.md)仅作历史输入，不恢复已撤回的 Critical 定性。

## Global Constraints

- 本计划源码基线为 `92233fb9c954689fb5cb46a3ca6583a4e25eada9`；执行前重新核对 HEAD 和工作区，行号仅作该基线的导航锚点。
- 本次交付是计划文档，不是实施授权；不自动提交、推送、建 PR、合并或发布。
- 规格原文：「不增加插件级启用／停用、自动更新、版本升级／降级、批量安装或批量移除。」
- 规格原文：「不新增插件详情页、发布者后台、评分、排行、推荐算法或下载统计。」
- 规格原文：「不增加市场源的添加、删除、地址编辑、多源 keyring 或内网 registry 依赖分发。」
- 规格原文：「不改变签名信任根、安装预检、包管理器策略、插件执行权限或启动恢复机制。」
- 规格原文：「不把技能、智能体包、专家团、知识库或 MCP 配置混入插件清单。」
- 规格原文：「不改专家团、知识库的业务逻辑；不顺带改造所有页面或整个设置系统。」
- 规格原文：「不更改兼容模式的上游界面，不修改 `deepseek-harness/`。」
- 规格原文：「保留安装、移除、市场选择变更的现有『先保存变更、再确认重启』语义；取消重启不等于撤销变更。」
- 规格原文：「卡片由以下分区组成，卡片本身不是整张可点击的按钮」；禁止整卡 button 内嵌操作 button。
- 原样保留市场安装风险提示：「签名用于验证来源与完整性；插件代码仍以当前用户权限运行，请仅安装你信任的插件。」
- 单一 canonical 源、两槽公钥、同源制品、SHA-256、零依赖／无安装脚本预检、远程 `--offline --ignore-scripts` 均不改变；本地安装的现有风险边界也不改成远程绕过通道。
- Node.js 使用 `^22.19.0` 或 `>=24.0.0`，根 Yarn 4.18.0 经 Corepack；上游子模块只读，外层不切换到 pnpm 工作区。
- 本轮不刷新 market／AA 版本、不修改 CI、打包权限或生产 profile；root `dev/build` 有依赖刷新副作用，开发阶段使用已核实的 workspace 命令。
- 无头门禁与应用启动分离，带 AA 的门禁不并行运行；GUI 验收时不同时跑完整 `check`。
- macOS、Windows 的证据分别登记为 REAL、UNIT-ONLY、MOCK、PENDING 或 BLOCKED；CI 或 jsdom 通过不能代替原生目录选择器、重启和真实界面验收。
- 本轮覆盖全部已校准条目及相交的市场 UI 债务；无关安全硬化／版本升级不顺带纳入。

---

## 1. 执行边界、现状与技术决定

### 1.1 执行前卫生

当前工作区的两份规格／评审稿为未跟踪文件；另有三张历史任务产物 PNG 的在途删除。执行者不得把这些删除当成清理目标，不运行广域 restore、clean 或 add。

开始产品实现时使用 `superpowers:using-git-worktrees` 建立任务隔离，建议分支 `feat/plugin-market-settings`。未跟踪的规格不会自动进入 worktree：先核对并把本规格、首轮评审和本计划的当前字节带入任务树，再记录 SHA-256；未经提交授权不自行暂存或提交它们。不得拿旧规格启动子代理。

新 worktree 的初始化折入 Task 1，不另建没有产品交付的“脚手架里程碑”：

```sh
git status --short
git rev-parse HEAD
git submodule update --init --recursive
corepack yarn install --immutable
corepack yarn workspace dsh-community-market build
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build
```

仅当子模块实际使用可信本机 URL 且被 `file` transport 拒绝时，确认来源后使用单次 `git -c protocol.file.allow=always submodule update --init --recursive`；不改 Git 全局或仓库配置。基线失败先区分缺产物、环境问题与真实测试失败，不删测试或绕过门禁。

### 1.2 已核实、不能照抄错的事实

| 基线事实 | 计划处理 |
| --- | --- |
| `plugins-host.ts:78–104` 实时读取 bundles；`:202–207`、`:416–421` 取消重启返回旧 bundles。 | 保持写接口返回语义；前端完成后重读本地清单。 |
| `profile-context.ts:33/84` 已构造并注入 startedBundles。 | 不新增第二份启动快照；本轮不对组合层与盘上清单盲目求差。 |
| `market/routes.ts:180–211` catalog/installable 分别验签；installable 按名字覆盖展示信息。 | 新界面只消费扩展后的 catalog，一次响应派生全部／可安装；不再并发取两份后硬拼。 |
| `MarketView.tsx:168` pendingRestart 随组件卸载消失。 | 把操作与待重启事实移到 App 生命周期的控制器。 |
| `App.tsx:3737–3741` 的 requestViewChange 在“同页”和“拒绝离开”两种情况下都返回 false。 | 前往市场先区分已经在市场与跨页导航，保留专家团未保存守卫。 |
| 设置分类类型实际名为 `SettingsSection`，定义于 `Settings.tsx:13`。 | 不编造 SettingsTab 类型或第二个设置路由系统。 |
| 已安装的 `@deepseek-ai/dsh-client-ui-primitives` 类型与运行产物均导出 `useModalLayer(ref, open, onClose)`。 | 复用当前依赖的键盘栈和焦点机制，不只凭子模块最新源码假定 npm 能力。 |
| `route-contract.spec.ts:174/358` 两份手填表同错为 `plugins`；真实响应是 bundles。 | 增加真实 handler 响应断言，再修两表；保留双端方法／路径比对。 |
| `styles.generated.ts` 由 `gen:styles` 生成，已有新鲜度断言。 | 每次 CSS 变更生成并一并验证，不手改生成文件。 |
| CLI `runPlugin` 与 pluginManager 工具是不同入口。 | 不把工具的 no-hmr `changed:false` 结果硬套到 `plugin.add` 的 CLI 响应中。 |

### 1.3 本计划选定的方案

1. **独立本地读侧。** `plugin.list` 返回 bundles、保护名单、dependencyNames 和一次 Host 装配唯一的 `scope`。只下发依赖名字，不下发依赖解析路径、profile 绝对路径、凭据或本机配置内容。
2. **scope 所有者。** `installHuaanworkHolders` 为返回的 RouteContext 创建一次 `pluginInventoryScope = randomUUID()`；handler 消费该值。同一 Host／profile 的刷新保持相同，重新装配产生不同值。不使用模块单例、全局 WeakMap、无关专家团 generation 或 WebSocket 连接次数代替插件状态身份。
3. **待重启事实来源。** 采用当前 App 发起且得到宿主成功响应的装卸记录，以及随后读取的权威清单；记录仅在内存中。新增插件名字从本次成功响应的旧 bundles 与重读后的 bundles 差集核实，市场安装也不能只凭所点卡片凭空插入本地清单。scope 改变后旧记录失效；连接短断但 scope 相同不能清掉记录。完整 renderer 重载丢失的操作结果不能恢复成确定“已生效”，只读到配置项时不声称其当前加载状态。
4. **不新增持久化操作账本。** 页面重挂载由 App 实例保留 Promise 与状态满足；`startedBundles` 不等于盘上 bundles 或当前激活插件，故不用于自动推断所有卡片的运行状态。本轮不承诺追踪外部进程所有本地装卸的逐卡结果；外部市场 execute 继续使用既有 executing 观察，终态未知时如实说明。
5. **单次目录。** `/catalog` 在既有 CatalogSnapshot 外增加 `revision` 和 `artifacts`；二者来自同一个 `fetchVerifiedManifest` 返回对象。目录与制品在客户端按包名＋版本精确关联，保留原 item id 和无制品项。`/installable`、`/installations` 的既有路由仍存在，但改版界面不再依赖它们；这是保留已有接口消费者，不新增兼容分支。
6. **写链不重构。** 不改 addPlugin/removePlugin、market execute 的写入／校验／原生确认顺序，不新增热更新或绕过包管理器的写通道。控制器只在客户端防冲突，宿主原有并发限制继续作为最后裁决。
7. **设置呈现。** 原生 checkbox 加 `role="switch"`，checked 只对应 requested 为 huaanwork-market；点击先弹确认，保存成功才改变 checked。来源详情使用原生 details，默认折叠。legacy provider 原样标识，并提供明确的“启用华安内网市场”转换确认和“停用当前来源”确认，不新增第三个市场选项。
8. **弹窗。** 新增服务本轮四个确认流（市场安装预览、本地安装、移除确认、市场来源切换确认）的 `PluginConfirmDialog`，保留自有视觉并调用 `useModalLayer`。`Settings.tsx:734` 的外层 `<div className="settings-overlay" role="dialog" aria-label="设置">` 已有 `role="dialog"`，直接在其上接入同一个 layer（挂 `ref={dialogRef}` 并补齐 `aria-modal="true"` 与 `tabIndex={-1}`，不在 `.settings-panel` 重复声明第二个 `role="dialog"`）。本轮移除的旧 `window` Escape 监听与手写 `onKeyDown` 位于 `MarketView.tsx:315–337`（Step 5）与 `MarketSourcePanel.tsx:139–149,293–298`（Step 12）；`Settings.tsx` 本身无 `window` Escape 监听，**必须保留** `Settings.tsx:304–310` 导出并渲染在聊天输入区（`App.tsx:28`）的 `ModelChip.onMenuKeyDown`（其 `event.preventDefault()` 先于 `useModalLayer` 气泡阶段生效，负责仅关闭下拉菜单）。所有遮罩均不点击关闭，保留关闭按钮／Escape，写入忙态拒绝关闭；不把页面导航当取消。
9. **样式。** 市场使用自己的 grid/card 选择器，CSS 视口 >900／641–900／≤640 分别三／二／一列。不得改知识库与专家团既有列数，也不抽取它们的领域状态。
10. **一个里程碑。** 数据、操作状态、市场和设置互为验收依赖，不拆成不同产品阶段；任务间按依赖交付，每个任务有自己的红绿测试与审查边界。

### 1.4 相交债务处置

- 市场读失败重试、空态、token／字号／焦点与来源状态 retry：Task 4–5 同批覆盖。
- `removeBundle` 在当前基线已有 `removeInFlight`，不再报告“无守卫”；Task 3 的公共单飞替代后保留同 tick 连点回归。
- 原生取消重启／再次重启、人机目录选择：Task 6 真实验收，不能靠 jsdom 关闭债务。
- 110／7 路由数量是测试事实。本方案只扩载荷，预计数量不变；不是以冻结数字为理由拒绝必要方案调整。
- 不改预加载验收钩子、托盘 Host handover、market-server 审计历史、分发依赖和多源信任等无关登记项。

## 2. 文件职责与任务依赖

下表是预期改动集合，不要求创建通用基础设施。`styles.generated.ts` 只通过生成器改动。

| 文件 | 动作／职责 | 任务 |
| --- | --- | --- |
| `dsh-plugin-huaanwork/src/client-huaanwork/rpc-types.ts` | 增加 PluginInventoryView 类型 | 1 |
| `dsh-plugin-huaanwork/src/huaanwork-host/plugins-host.ts` | 增加只读 inventory 投影，不改变装卸函数 | 1 |
| `dsh-plugin-huaanwork/src/huaanwork-host/{holders,routes}.ts` | scope 装配及 plugin.list handler | 1 |
| `dsh-plugin-huaanwork/src/huaanwork-host/market/{catalog-client,routes,normalize}.ts` | 验签后落盘前 `files` 结构／唯一性守卫 + 单份已验签目录与制品摘要投影 | 2 |
| `dsh-plugin-huaanwork/src/client-huaanwork/logic/market.ts` | 三标签、卡片投影、搜索／数量与真实状态纯函数 | 2 |
| `dsh-plugin-huaanwork/src/client-huaanwork/api.ts` | `rpcCall` 补齐预响应传输层异常 `uncertainOutcome` 标记与非 2xx HTTP `status` 挂载，不改变既有 2xx 空体路由语义 | 3 |
| `dsh-plugin-huaanwork/src/client-huaanwork/logic/marketApi.ts` | 新建：抽出 wrapper fetch 与本地／设置 transport 适配（含统一 `uncertainOutcome` 判别） | 3 |
| `dsh-plugin-huaanwork/src/client-huaanwork/logic/pluginMarketController.ts` | 新建：实例级资源、操作、待重启与迟到响应处理 | 3 |
| `dsh-plugin-huaanwork/src/client-huaanwork/usePluginMarket.ts` | 新建：App 持有控制器并订阅、连接事件与释放 | 3 |
| `dsh-plugin-huaanwork/src/client-huaanwork/PluginConfirmDialog.tsx` | 新建：四个确认流的视觉壳与公共 modal layer 接入 | 4 |
| `dsh-plugin-huaanwork/src/client-huaanwork/MarketView.tsx` | 三标签网格、工具栏、本地／移除／市场确认 | 4 |
| `dsh-plugin-huaanwork/src/client-huaanwork/{Settings,MarketSourcePanel,App}.tsx` | 插件分类、来源模块、双向导航及 App 级状态接线 | 4 |
| `dsh-plugin-huaanwork/src/client-huaanwork/logic/marketErrors.ts` | Task 3 新增 `MarketErrorSurface = 'market' | 'settings'` 与 `'settings'` 文案（保持默认 `'market'` 向后兼容）；Task 4 更新 `'market'` 文案并保留拒绝旁路规则 | 3–4 |
| `dsh-plugin-huaanwork/src/client-huaanwork/{styles.css,styles.generated.ts}` | 市场局部布局和来源模块样式 | 4 |
| `dsh-plugin-huaanwork/tests/huaanwork-host/{plugins-host,routes,route-contract,market-routes}.spec.ts` | 本地读侧、真实 handler、目录同一快照测试；复用 market-routes 内既有 normalize 用例；Task 3 补 C21a–c 写后异常错误面 | 1–3 |
| `dsh-plugin-huaanwork/tests/client-huaanwork/{market,market-view,market-source-panel,marketErrors,settings,settings-quality,appWiring,styles-generated}.spec.ts` | 改版行为与旧断言迁移 | 2–5 |
| `dsh-plugin-huaanwork/tests/client-huaanwork/plugin-market-controller.spec.ts` | 新建：控制器竞争、跨页和代际测试，以及 C21a–c 真实 transport＋controller 对账红测 | 3 |
| `dsh-plugin-huaanwork/tests/client-huaanwork/plugin-confirm-dialog.spec.tsx` | 新建：真实 modal layer 的栈、焦点与拒绝关闭 | 4 |
| `dsh-plugin-huaanwork/tests/client-huaanwork/plugin-market-flow.spec.tsx` | 新建：真实市场＋设置组合流；不以源码正则代替导航 | 5 |
| `docs/evidence/plugin-market-settings/acceptance.md` | 执行阶段创建：逐项证据、环境限制与最终命令 receipt | 6 |
| 本计划、规格 §12、原评审追加处置、`AGENTS.md` 对应市场债务行 | 仅在实际完成后按证据更新，不预勾结果 | 6 |

RouteContext 增加必需 scope 字段时，机械补齐当前 typed fixture 的构造点；不改这些领域的行为：`tests/huaanwork-host/` 下 plugins-host（`plugins-host.spec.ts:316-334` `satisfies RouteContext`）、routes、knowledge-routes、knowledge-turn-freeze、knowledge-session-store、knowledge-m1-e2e、agent-package-creation、turn-scheduler-kb-organize、knowledge-organizer-integration、sessions、expert-team-session、expert-team-routes、automations-host、artifact-routes、artifact-lifecycle、turn-anchors、agent-package-catalog-security、automation-scheduler、workspace、subagent-routes、agent-package-routes、agent-package-legacy，以及 `tests/client-huaanwork/artifactWindow.spec.ts`。执行时以 TypeScript 找到的实际 RouteContext 构造点为准；原本依赖 `as RouteContext` 的夹具不得用更多断言绕过新字段。

依赖：`Task 1 → Task 2 → Task 3 → Task 4（A 市场 + B 设置与 App，同一任务）→ Task 5 → Task 6`。Task 4 两部分共用 props 与导航接缝，只在两部分完成后运行全任务绿测并提交，不能留一个 App 无法编译的中间提交。默认顺序执行，没有必要为省时间并发写共享文件。

## 3. 跨任务接口与不变量

### 3.1 本地读响应（Task 1 产出）

在 `rpc-types.ts` 定义，Host 只作 type import：

```ts
export interface PluginInventoryView {
  scope: string;
  basis: "manifest" | "template";
  bundles: string[];
  immutable: string[];
  dependencyNames: string[];
}
```

`scope` 是不透明装配身份，不能把它写入磁盘、当授权 token 或用作本机路径。`basis=template` 只用于当前既有 manifest `ENOENT` 回落，返回完整形态：`{ scope, basis: 'template', bundles: [...new Set(fallbackProfileBundles())], immutable: [...IMMUTABLE_BUNDLES], dependencyNames: [] }`；不是从 immutable 全集补卡片。JSON 解析／权限失败仍是读取失败。使用 `isPlainObject` 校验根对象及可选 `dsh`、`dsh.profile`、`dependencies`（显式拒绝 `null`、数组及基本类型）；普通文档缺失上述可选字段维持既有空集合语义，出现明确错误类型（如根非对象、`dsh`/`dsh.profile`/`dependencies` 非纯对象、`bundles` 非数组或包含非字符串／空白字符串项 `typeof item !== 'string' || item.trim().length === 0`，同时拒绝 `""` 与纯空白 `"   "`）时抛错给读取失败，不将畸形状态伪装为可安装或渲染出不可见空白卡片。

### 3.2 目录响应与卡片（Task 2 产出）

扩展 `logic/market.ts` 的现有目录类型：

```ts
export interface MarketArtifactSummary {
  name: string;
  version: string;
  sha256: string;
  size: number;
}

export interface MarketCatalogItem {
  id: string;
  name: string;
  displayName?: string;
  summary?: string;
  description?: string;
  categories?: string[];
  package?: { registry: "npm"; name: string };
  latestVersion?: string;
}

export type MarketBrowseTab = "all" | "installable" | "installed";
export type MarketCardState =
  | "available" | "installed" | "dependency-only"
  | "unknown" | "no-artifact";

export interface MarketCard {
  item: MarketCatalogItem;
  packageName: string;
  artifact: MarketArtifactSummary | null;
  state: MarketCardState;
}
```

现有 `MarketCatalogView` 的 `schemaVersion/source/items/page` 保留，新增必需 `revision: number`、`artifacts: MarketArtifactSummary[]`，不把上游 provider-page schema 改成自有 schema。Host normalize 的扩展投影只属于 wrapper 响应。

纯函数接口：

```ts
export function projectMarketCards(
  catalog: MarketCatalogView,
  inventory: PluginInventoryView | null,
): MarketCard[];
export function filterMarketCards(cards: readonly MarketCard[], query: string): MarketCard[];
export function filterInstalledBundles(bundles: readonly string[], query: string): string[];
```

状态优先级：inventory 不可读 → unknown；存在于 bundles → installed（即使没有制品，仍允许管理本地项）；仅在 dependencyNames → dependency-only；其余有精确制品 → available；否则 no-artifact。是否能够远程安装仅由 available 给出。管理清单只来自去重 bundles。保护集合用于拒绝移除，不能转化成存在性集合。已安装卡片本期只显示有依据的包名、保护／待重启状态，不拿远端最新版本或多版本简介填补本地资料。

### 3.3 transport（Task 3 产出）

在 `logic/marketApi.ts` 定义（复用 `logic/restartAvailability.ts` 既有的 `RestartRoute`，不在本模块重复定义同名联合类型）：

```ts
import type { RestartRoute } from "./restartAvailability.ts";

export type ExecutableRestartRoute = Exclude<RestartRoute, "none">;
export interface MarketRestartResult {
  status: "restarting" | "cancelled" | "accepted";
  message?: string;
}
export interface MarketTransportError extends Error {
  code?: string;
  status?: number;
  uncertainOutcome?: boolean;
}
export function isUncertainOutcomeError(error: unknown): boolean;

export interface PluginMarketApi {
  inventory(): Promise<PluginInventoryView>;
  catalog(): Promise<MarketCatalogView>;
  state(): Promise<MarketStateView>;
  settings(): Promise<DesktopSettingsView>;
  preview(name: string, version: string): Promise<MarketPreviewView>;
  installMarket(name: string, version: string): Promise<MarketMutationResult>;
  installLocal(source: string): Promise<MarketMutationResult>;
  remove(name: string): Promise<MarketMutationResult>;
  selectMarket(provider: DesktopMarketProvider): Promise<DesktopRestartAcceptance>;
  restart(route: ExecutableRestartRoute): Promise<MarketRestartResult>;
}
export function createPluginMarketApi(): PluginMarketApi;
```

类型分别导入现有 `logic/market.ts`、`logic/restartAvailability.ts`、`rpc-types.ts` 和 `client/desktop-settings-api.ts`。`restart` 必须保留两条重启通道的真实契约：`'market-action'` 调 `POST /api/huaanwork-market/desktop/request-restart`，按 `restarting === true` 映射为 `{ status: 'restarting' }`，否则映射为 `{ status: 'cancelled', message }`；`'desktop-route'` 调 `createDesktopSettingsApi().restart()`——在普通浏览器环境中走 HTTP `202` 先行接受，在 Electron 中经 `preload.ts:32–36` / `desktop-settings-api.ts:347–349` 调 `bridge.invoke('restart')` 并等待 `electron-runtime.ts:882–915` 的 `confirmAndRestart('normal')` 原生确认框关闭（期间保持 `operation` 锁不放行并发写，用户取消仍静默 resolve `void`、不可观测），均映射为 `{ status: 'accepted' }`。写路径的 `uncertainOutcome`（支撑 C11 与 C21a–c，区分「结果不确定」与「确定失败」）按三路严格标记。**档案写操作（`installMarket`/`installLocal`/`remove`）不允许仅凭 HTTP status 断言未落盘**：现有宿主顺序是 `runDesktopPlugin` 成功后再 `requestRestart()`，写后原生窗口／IPC 异常也会经非 2xx 返回。
1. `marketFetch`（`installMarket` / `POST /api/huaanwork-market/operations/execute`）：`fetch()` 抛错（连接断开、reset、超时等未收到 HTTP 响应）时在保留 `code = 'market-unreachable'`（供读侧展示分类）的同时标记 `uncertainOutcome = true`；HTTP 2xx 但响应 JSON 截断／不可解析 **或** 非纯对象载荷（`!isPlainObject(payload)`，对齐第 2 路 `installLocal`/`remove` 校验）时在 `marketApi.ts` 中同样包装为带 `uncertainOutcome = true` 的 `Error` 抛出。非 2xx 先附 `status`/`code`，再由 `installMarket` 的 transport 适配按下面的写前失败白名单作最终分类；HTTP 502 `market-unreachable` 与 `internal` 均为 `uncertainOutcome = true`。
2. `rpcCall`（`api.ts:244–259`，供 `installLocal` / `remove`）：在 `fetch()` 的 `catch` 块（含 `AbortError`/`TimeoutError`，注意 `REQUEST_TIMEOUT_MS = 180_000` 对 `plugin.add`/`plugin.remove` 生效并按 `C11` 失败闭合为 `unknown`）将非 `Error` 或冻结的 reject 值包装为新的 `Error` 实例后标记 `uncertainOutcome = true`；在 `!response.ok` 分支额外挂载 `error.status = response.status`，通用层可先保持 `uncertainOutcome` 为假，但 `marketApi.ts` 的 `installLocal`/`remove` 适配必须重新包装并按下面的写前失败白名单给出最终值，不能让通用默认值直接到达控制器。特别地，`plugin-error` 无论 HTTP 400／500 均为 `uncertainOutcome = true`。不在 `rpcCall` 全局拒绝 2xx 空响应体，改为由 `marketApi.ts` 对 `installLocal`/`remove` 返回对象做形态校验，若非合法结果对象则以 `uncertainOutcome = true` 抛错。
3. `selectMarket`：在每次 `selectMarket(provider)` 调用内部新建局部 `let lastStatus: number | undefined` 与 `perCallFetcher` 并调用 `createDesktopSettingsApi(perCallFetcher).selectMarket(provider)`（复用 `desktop-settings-api.ts:340` 既有参数，不改该文件，且绝不在多路并发 `settings()`/`selectMarket()` 间共享 `lastStatus`）：当 `perCallFetcher` resolve 时记录本次 `lastStatus = response.status`；若 `perCallFetcher` 自身 reject（`lastStatus === undefined`）**或** 收到 2xx（`lastStatus >= 200 && lastStatus < 300`，例如 Host `desktop-settings-controller.ts:149–158` 已持久化并调度重启、返回 HTTP `202` 后 `readResponse` 发生 JSON 解析失败）仍被 reject，统一包装为带 `uncertainOutcome = true` 的 `Error`；仅当明确收到 `4xx`/`5xx`（`lastStatus >= 400`）时保持 `uncertainOutcome = false`（确定失败）。此规则只适用于来源设置的既有 `afterResponse` 重启调度契约，不得套回上述三类档案写操作。

`marketApi.ts` 内部以 `DEFINITE_PRE_WRITE_MUTATION_CODES` 和 `isDefinitePreWriteMutationError(error)` 统一判定档案写操作的非 2xx：白名单仅含当前宿主契约能保证在 `addPlugin`/`removePlugin` 调用前拒绝的 `bad-request`、`forbidden`、`pnpm-busy`、`pnpm-unavailable`、`market-config`、`market-package-not-found`、`market-artifact-url`、`market-artifact-origin`、`market-artifact-io`、`market-manifest-files`、`market-verification-unavailable`、`market-verification-failed`、`market-sha256-mismatch`、`market-invalid-tarball`、`market-install-gate`、`market-execute-busy`。仅白名单命中时 `uncertainOutcome = false`；`plugin-error`、`internal`、`market-unreachable`、未识别 code 或缺失 code 一律为 `true`，不得仅凭 4xx／5xx 或错误文案猜测写入阶段。新增错误码只有先核实其抛出点位于写前才能加入白名单；包装错误时保留原 `code`/`status` 与脱敏诊断信息。

`isUncertainOutcomeError(error)` 判定 `error instanceof Error && (error as MarketTransportError).uncertainOutcome === true`。本地 install/remove 仍调用 `rpcCall`，目录 preview/execute 仍直连表外 wrapper，desktop settings API 不新增字段。保留 HTTP code/status 和非 JSON 错误处理；读取可取消，发送后的写请求不可在页面 cleanup 中 abort 并假装取消。

### 3.4 控制器（Task 3 产出；4–6 消费）

```ts
export type Resource<T, E = string> =
  | { phase: "idle" | "loading"; value: null; error: null }
  | { phase: "ready"; value: T; error: null }
  | { phase: "error"; value: null; error: E };

export type MutationOutcome = "saved" | "restarting" | "failed" | "unknown" | "ignored";
export type PluginOperationKind = "market-install" | "local-install" | "remove" | "source" | "restart";

export interface MutationResult {
  outcome: MutationOutcome;
  message?: string;
  error?: string;
  presentation?: MarketErrorPresentation;
  restartRequired?: boolean;
}

export interface MarketPreviewState {
  displayName: string;
  detail: MarketPreviewView;
}

export interface PendingRestartState {
  saved: boolean;
  hasInstall: boolean;
  hasRemove: boolean;
  added: string[];
  removed: string[];
  uncertain: boolean;
}

export interface PluginMarketSnapshot {
  tab: MarketBrowseTab;
  search: string;
  inventory: Resource<PluginInventoryView>;
  catalog: Resource<MarketCatalogView, MarketErrorPresentation>;
  settings: Resource<DesktopSettingsView>;
  marketState: Resource<MarketStateView, MarketErrorPresentation>;
  scope: string | null;
  observingConnection: boolean;
  operation: { id: number; kind: PluginOperationKind; target: string } | null;
  remoteExecuting: boolean;
  previewLoading: boolean;
  preview: MarketPreviewState | null;
  previewError: MarketErrorPresentation | null;
  operationError: {
    kind: PluginOperationKind;
    outcome: "failed" | "unknown";
    target: string;
    message: string;
    presentation?: MarketErrorPresentation;
  } | null;
  notice: { text: string; error: boolean } | null;
  pending: PendingRestartState;
}

export interface PluginMarketController {
  getSnapshot(): PluginMarketSnapshot;
  subscribe(listener: () => void): () => void;
  setVisible(market: boolean, pluginSettings: boolean): void;
  setTab(tab: MarketBrowseTab): void;
  setSearch(search: string): void;
  showInstalled(): void;
  resetBrowse(): void;
  refresh(): Promise<void>;
  refreshInventory(): Promise<PluginInventoryView | null>;
  refreshSettings(): Promise<DesktopSettingsView | null>;
  refreshMarketState(): Promise<void>;
  requestPreview(card: MarketCard): Promise<void>;
  closePreview(): void;
  clearPreviewError(): void;
  clearOperationError(kind?: PluginOperationKind): void;
  clearNotice(): void;
  confirmMarket(): Promise<MutationResult>;
  installLocal(source: string): Promise<MutationResult>;
  remove(name: string): Promise<MutationResult>;
  selectMarket(provider: DesktopMarketProvider): Promise<MutationResult>;
  restart(preferredRoute?: ExecutableRestartRoute): Promise<MutationResult>;
  connectionLost(): void;
  connectionReady(): Promise<void>;
  dispose(): void;
}

export function createPluginMarketController(api: PluginMarketApi): PluginMarketController;
```

`subscribe/getSnapshot` 使用稳定快照引用，只有真实状态变更才替换。`observingConnection` 仅当插件领域已激活且连接断开后至 `connectionReady()` 完成对账前为 `true`，用于暂缓 `remoteExecuting` 轮询免得 WebSocket 短断耗尽 3 次失败预算（不清除 `pending`、`inventory`、`operation` 或 `scope`）。`usePluginMarket({ marketVisible, settingsVisible })` 在 App 中唯一创建实例，用 `useSyncExternalStore` 订阅，返回 `{ snapshot, controller }`；两个页面接收普通 snapshot 和 controller 回调，不分别创建实例。连接订阅只转交既有 sidecar/status 与 exit 事件，不重写 sessionChannel，不把 transient close 当 Host 重启证据。

## Task 1: 独立本地清单与真实路由契约

**Files:** 修改 `src/huaanwork-host/plugins-host.ts:78–104`、`holders.ts:259–271`、`routes.ts:157–186/860`、`src/client-huaanwork/rpc-types.ts`；测试 `tests/huaanwork-host/plugins-host.spec.ts`、`routes.spec.ts`、`route-contract.spec.ts`，以及 §2 所列 RouteContext 夹具的机械字段补齐。路径均位于 `dsh-plugin-huaanwork/`。

**Interfaces:** 消费现有 `IMMUTABLE_BUNDLES`、`fallbackProfileBundles`；产出 §3.1 的 `PluginInventoryView`、`readPluginInventory(profileDir: string, scope: string): PluginInventoryView`、必需的 `RouteContext.pluginInventoryScope: string`。

- [x] **Step 1: 完成 §1.1 初始化并运行已有定向基线。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/plugins-host.spec.ts tests/huaanwork-host/routes.spec.ts tests/huaanwork-host/route-contract.spec.ts
```

记录命令、HEAD、时间与退出码，不能引用规格中的历史 62 项当本次执行结果。

- [x] **Step 2: 在 plugins-host.spec.ts 写真实 plugin.list handler 红测。** 复用文件内 `makeHome/writeProfile/makeCtx/completedHandle` 与已导入的 `ROUTE_TABLE`、`IMMUTABLE_BUNDLES`；不跨文件导入私有 helper。

```ts
test('plugin.list reads local inventory without a market provider', async () => {
  const home = makeHome();
  writeFileSync(join(home, 'package.json'), JSON.stringify({
    dependencies: { 'dependency-only': 'file:/not-exposed/plugin.tgz' },
    dsh: { profile: { bundles: ['local-plugin', 'local-plugin'] } },
  }));
  const route = ROUTE_TABLE.find(item => item.method === 'plugin.list');
  if (!route) throw new Error('missing plugin.list');
  const ctx = {
    ...makeCtx(home, () => completedHandle()),
    dshHome: home,
    workspaceRoot: { current: home },
    emit() {},
    pluginInventoryScope: 'inventory-test-a',
  };
  const result = await route.handler({ params: {}, body: undefined, query: new URLSearchParams() }, ctx);
  expect(result).toEqual({
    scope: 'inventory-test-a', basis: 'manifest',
    bundles: ['local-plugin'], dependencyNames: ['dependency-only'],
    immutable: [...IMMUTABLE_BUNDLES],
  });
  expect(JSON.stringify(result)).not.toContain('/not-exposed/');
  expect(ctx.desktopPnpm.runPlugin).not.toHaveBeenCalled();
});
```

再以表驱动覆盖：空 bundles、缺 manifest 的 template 基础包（`basis: 'template'`, `dependencyNames: []`）、畸形 JSON、根为 `null`/数组、非纯对象 `dsh`/`dsh.profile`/`dependencies`、非数组 `bundles`、含非字符串或空白字符串（`""`、`"   "`）元素的 `bundles`、不可读文件（并断言错误消息不含 `home` 绝对路径）、仅 bundles／仅 dependencies、immutable 大于实际清单。不可读文件在 root／Windows 环境用明确的 read seam 负例或标出权限测试限制，不伪造真实权限 PASS。

- [x] **Step 3: 单独运行新增用例，确认因响应缺字段／去重要求而失败。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/plugins-host.spec.ts -t 'plugin.list reads local inventory'
```

- [x] **Step 4: 实现单次 manifest 读取的 inventory 投影，保持写函数不动。**

核心响应构造如下；manifest 解析、结构类型校验（使用 `isPlainObject` 校验根对象及可选 `dsh`/`dsh.profile`/`dependencies`，拒绝 `null`/数组/非字符串或 `item.trim().length === 0` 空白 `bundles` 元素）和 `ENOENT` 分支置于同一读函数，不先后读取两遍文件拼出不一致快照：

```ts
// ENOENT 分支（basis: 'template'）：
return {
  scope,
  basis: 'template',
  bundles: [...new Set(fallbackProfileBundles())],
  immutable: [...IMMUTABLE_BUNDLES],
  dependencyNames: [],
};

// package.json 存在且通过结构校验分支：
return {
  scope,
  basis: 'manifest',
  bundles: [...new Set(bundles)],
  dependencyNames: Object.keys(dependencies),
  immutable: [...IMMUTABLE_BUNDLES],
};
```

`listPlugins` 仍服务装卸前快照及既有 installations 路由；不是把扩展读接口的所有字段散入 mutation 响应。对 `readFileSync` 抛出的非 `ENOENT` 文件系统错误（如 `EACCES`/`EISDIR`），在 `readPluginInventory` 内显式捕获并脱敏重抛为只含 `errno` 的错误（例如 ``new Error(`plugin manifest could not be read (${errno})`)``，对齐 `plugins-host.ts:326–335`），防止 `storeRoute`（`routes.ts:860` / `route-errors.ts:34`）把含 `profileDir` 绝对路径的原始 `ErrnoException.message` 透传到 HTTP 400 响应。只读字段错误沿用 storeRoute 的错误响应，不回 HTTP 200 空数组。

- [x] **Step 5: 装配 scope 并更新调用。**

```ts
// holders.ts 返回 RouteContext 的对象中；randomUUID 从 node:crypto 导入。
pluginInventoryScope: randomUUID(),
```

```ts
// routes.ts 中 plugin.list 的 handler。
handler: storeRoute(async (_req, ctx) =>
  readPluginInventory(ctx.profileDir, ctx.pluginInventoryScope)),
```

为真正构造 RouteContext 的测试工厂补 `pluginInventoryScope: 'fixture-scope'`。增加同一装配多次 list scope 稳定、两次 holders 装配 scope 不同的断言；不要用目录名充当 generation。

- [x] **Step 6: 修正契约登记并增加非空转对照。** 两表 `plugin.list` 的必含键设为 `['scope', 'basis', 'bundles', 'immutable', 'dependencyNames']`；真实 HTTP 测试 `routes.spec.ts:1770–1774` 原 `expect(await listed.json()).toEqual({ bundles: ... })` 的精确断言更新为完整读响应（`{ scope, basis: 'template', bundles, immutable, dependencyNames }`）。新增 handler 测试必须对实际结果 keys 断言，不能只核对两个手填数组。

```ts
expect(Object.keys(result).sort()).toEqual(
  ['scope', 'basis', 'bundles', 'immutable', 'dependencyNames'].sort(),
);
```

在隔离树临时把 handler 回退到旧 `listPlugins`，只跑新增测试应转红；恢复本任务实现后转绿，保存 RED／GREEN receipt。

- [x] **Step 7: 运行本任务回归和 typecheck。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/plugins-host.spec.ts tests/huaanwork-host/routes.spec.ts tests/huaanwork-host/route-contract.spec.ts
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck
```

保留原取消重启旧 bundles、保护包直接移除拒绝、真实本地制品化测试，不修改它们来假装写契约已更新。

- [x] **Step 8: 任务审查并记录提交点。** 建议提交主题 `feat(market): decouple local plugin inventory from provider`；只有 owner 已明确授权任务提交时才精确暂存本任务文件并创建新提交，否则记录文件集合和验证结果后继续，不自行提交。

## Task 2: 同份验签目录与准确的卡片投影

**Files:** 修改 `src/huaanwork-host/market/catalog-client.ts:321–406`、`routes.ts:180–185`、`normalize.ts:35–64`、`src/client-huaanwork/logic/market.ts`；测试 `tests/huaanwork-host/market-routes.spec.ts`、`tests/client-huaanwork/market.spec.ts`。基线没有独立 market-normalize.spec.ts，normalize 用例就在 market-routes.spec.ts 中，不执行不存在的测试文件。

**Interfaces:** 消费 Task 1 的 PluginInventoryView；产出 §3.2 类型、projectMarketCards/filterMarketCards/filterInstalledBundles。`assertManifestFilesShape` 强化 `files` 条目结构与 `(name, version)` 唯一性守卫（保持在 `saveMaxRevision` 之前）；`normalizeProviderPageToSnapshot` 保持现有签名；新增纯投影 `projectCatalogArtifacts(files: readonly MarketManifestFile[]): MarketArtifactSummary[]` 用于 wrapper 响应。

- [x] **Step 1: 在 market-routes.spec.ts 添加单次清单与本地损坏隔离红测。** 复用该文件 `tempProfile/fakeCtx/callRoute/getRequest/manifestFor/activate/depsFor` 和导入的真实测试 server；所有 server 登记到现有 servers 清理数组。

```ts
test('catalog keeps a verified artifact snapshot when local manifest is corrupt', async () => {
  const server = await createMarketTestServer();
  servers.push(server);
  const home = tempProfile();
  writeFileSync(join(home, 'package.json'), '{broken');
  const manifest = manifestFor(server.origin, 7, [{
    name: 'demo-plugin', version: '1.0.0', sha256: 'a'.repeat(64),
    tarballPath: '/artifacts/demo.tgz', size: 42,
  }]);
  activate(server, manifest);
  const requests: string[] = [];
  const http = createMarketHttpClient();
  const { ctx, recorded } = fakeCtx();
  registerMarketRoutes(ctx, depsFor(home, server.origin, {
    http: {
      fetchText: async (url: string, label: string) => {
        requests.push(url);
        return http.fetchText(url, label);
      },
      fetchStream: http.fetchStream.bind(http),
    },
  }));
  const out = await callRoute(recorded, MARKET_ROUTE_PATHS.catalog, getRequest());
  expect(out.status()).toBe(200);
  expect(out.json().revision).toBe(7);
  expect(out.json().artifacts).toEqual([{
    name: 'demo-plugin', version: '1.0.0', sha256: 'a'.repeat(64), size: 42,
  }]);
  expect(requests.filter(url => new URL(url).pathname === '/v1/manifest')).toHaveLength(1);
  expect(requests.filter(url => new URL(url).pathname === '/v1/manifest/signature')).toHaveLength(1);
});
```

补两项测试：① 验签后切换 server 活跃 revision 的夹具：同次请求的 items/artifacts 必须仍来自同一个 fetched 对象，下一次 GET 才读取新清单（断言实际字段关联，不仅断言“请求次数=1”）；② **P19 反重放不变量回归**（与 `parseCatalogProviderPage` 目录 schema 用例分立，因为 `catalog-client.ts:399-406` 的 `assertManifestFilesShape` → `saveMaxRevision` 早于 `market/routes.ts:183` 的 `parseCatalogProviderPage` 执行）：构造 `catalog` 合法但 revision 推进且 `files` 含无效字段（空 `name`/`version`、非 64 位 hex `sha256`、负值或非安全整数 `size`）或重复 `(name, version)` 的已签清单，断言 `/catalog`、`/operations/preview`、`/operations/execute` 均返回 502 `market-manifest-files`，且 `revisionStore.loadMaxRevision(server.origin)` **不推进**（保持原值）；再独立保留既有非法 `catalog` provider-page（`parseCatalogProviderPage`）回归用例。保留既有跨源 `tarballPath` 测试继续走 `resolveSameOriginUrl` 报 `market-artifact-origin`。

- [x] **Step 2: 添加同包多版本、无制品和差异集合纯函数红测。** 在 market.spec.ts 定义以下新用例数据，不导入其他 spec：

```ts
const inventory: PluginInventoryView = {
  scope: 'scope-a', basis: 'manifest',
  bundles: ['installed-plugin'], immutable: ['protected-not-present'],
  dependencyNames: ['installed-plugin', 'dependency-only'],
};
const catalog: MarketCatalogView = {
  schemaVersion: '1.0.0',
  source: {
    sourceRecordId: 'test', providerId: 'huaanwork-market', adapterId: 'test',
    registrationKind: 'built-in', fetchedAt: '2026-12-09T00:00:00.000Z',
    finalUrl: 'http://127.0.0.1:1',
  },
  page: { total: 5 }, revision: 1,
  items: [
    { id: 'one', name: 'demo', latestVersion: '1.0.0', summary: 'first' },
    { id: 'two', name: 'demo', latestVersion: '2.0.0', summary: 'second' },
    { id: 'intro', name: 'intro-only', summary: 'introduction' },
    { id: 'dep', name: 'dependency-only', latestVersion: '1.0.0' },
    { id: 'local', name: 'installed-plugin', latestVersion: '3.0.0' },
  ],
  artifacts: [
    { name: 'demo', version: '2.0.0', sha256: 'b'.repeat(64), size: 80 },
    { name: 'dependency-only', version: '1.0.0', sha256: 'c'.repeat(64), size: 10 },
    { name: 'installed-plugin', version: '3.0.0', sha256: 'd'.repeat(64), size: 10 },
  ],
};

test('catalog item identity, version matching and local membership remain distinct', () => {
  const cards = projectMarketCards(catalog, inventory);
  expect(cards.map(card => [card.item.id, card.state, card.artifact?.version ?? null])).toEqual([
    ['one', 'no-artifact', null], ['two', 'available', '2.0.0'],
    ['intro', 'no-artifact', null], ['dep', 'dependency-only', '1.0.0'],
    ['local', 'installed', '3.0.0'],
  ]);
  expect(projectMarketCards(catalog, null).every(card => card.state === 'unknown')).toBe(true);
  expect(filterMarketCards(cards, ' SECOND ').map(card => card.item.id)).toEqual(['two']);
  expect(filterInstalledBundles(inventory.bundles, 'protected')).toEqual([]);
});
```

额外表驱动：package.name 与展示 name 不同、缺 latestVersion、类别／长描述／缺展示名、同包各版本已安装后均不 available、搜索仅作用于当前视图。

- [x] **Step 3: 跑红测。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/market-routes.spec.ts tests/client-huaanwork/market.spec.ts
```

确认失败来自新响应／投影尚不存在，不把缺 lib/contracts 等初始化问题当作 RED。

- [x] **Step 4: 强化 `assertManifestFilesShape` 并扩展 `catalog` 响应，零次读取本地 profile。**

```ts
// catalog-client.ts 的 assertManifestFilesShape（位于 saveMaxRevision 之前，守住 P19）：
// 校验每条 file.name / file.version 为非空白字符串（typeof === 'string' && .trim().length > 0）、file.sha256 匹配 /^[0-9a-fA-F]{64}$/u
// （与 install.ts:400 对齐，不误拒合法大写 hex）、file.size 为非负安全整数，
// 且 (name, version) 不得重复；任一不满足抛 MarketFetchError(502, 'market-manifest-files')。
// 注意：此处不校验 tarballPath 同源（跨源 tarballPath 仍由 resolveSameOriginUrl 在 preview/execute 拒为 market-artifact-origin）。
```

```ts
// market/routes.ts handleCatalog：
const fetched = await verified(services);
const page = parseCatalogProviderPage(fetched.manifest.catalog);
const snapshot = normalizeProviderPageToSnapshot(
  page, services.deps.origin, new Date(services.deps.now()).toISOString(),
);
finishJson(res, 200, {
  ...snapshot,
  revision: fetched.manifest.envelope.revision,
  artifacts: projectCatalogArtifacts(fetched.manifest.files),
});
```

`projectCatalogArtifacts` 对已通过 `assertManifestFilesShape` 守卫的 `files` 做纯投影（只返回 `name`/`version`/小写 `sha256`/`size`），tarball URL 仍在 preview 中按既有同源规则产生。把结构与唯一性校验放在 `catalog-client.ts` 的 `saveMaxRevision` 之前，确保 `/catalog`、`/preview`、`/execute` 同口径且绝不让畸形清单污染持久化防重放 `maxRevision`。SHA 比对与零依赖预检仍在 `execute` 再次执行，展示摘要不代表安装校验已经完成。

- [x] **Step 5: 实现纯投影与独立的 MarketBrowseTab 类型，暂不移除旧页面使用的 MarketTab／MARKET_TABS。**

```ts
const packageName = item.package?.name ?? item.name;
const artifact = item.latestVersion !== undefined
  ? (catalog.artifacts.find(file =>
      file.name === packageName && file.version === item.latestVersion) ?? null)
  : null;
const state: MarketCardState = inventory === null ? 'unknown'
  : inventory.bundles.includes(packageName) ? 'installed'
  : inventory.dependencyNames.includes(packageName) ? 'dependency-only'
  : artifact !== null ? 'available' : 'no-artifact';
return { item, packageName, artifact, state };
```

用明确的 tuple 比较或嵌套 Map，不用可碰撞字符串分隔符。`filterMarketCards(cards, query)` 使用去除首尾空白后的大小写不敏感子串匹配，覆盖 `item.displayName`、`packageName`、`item.name`、`item.summary` 与已取得的 `item.description`（`description` 仅参与搜索匹配，不全文铺开在卡片正文）。新控制器使用 MarketBrowseTab，旧 MarketView 的 MarketTab／MARKET_TABS 暂不动，使本任务独立编译；Task 4 同批替换旧页面后删除旧类型和常量，不发布 discover 别名。目录线协议的 id/name 收紧后，旧的 `catalogItemLabel`／`filterCatalogItems` 是展示格式化函数，其入参改为 `Partial<MarketCatalogItem>`／对应只读数组以保留缺字段格式化测试；新 projectMarketCards 的输入仍是完整已校验目录。MarketCatalogView 的构造夹具补 revision/artifacts，不以可选字段掩盖新读协议。market.spec.ts 的新增代码同时导入 expect、PluginInventoryView、MarketCatalogView 及三个新纯函数。

- [x] **Step 6: 跑定向绿测、安全回归与 typecheck。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/market-routes.spec.ts tests/huaanwork-host/market-install.spec.ts tests/client-huaanwork/market.spec.ts
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck
```

同源、防重放、SHA、预检、409、offline flags 测试不得减少；不修改 market-server 或上游契约以迁就 UI。

- [x] **Step 7: 审查并记录提交点。** 建议主题 `feat(market): derive catalog actions from one verified snapshot`；按 §1.1 提交授权边界执行。

## Task 3: App 生命周期的操作与资源控制器

**Files:** 修改 `src/client-huaanwork/api.ts:244–259`、`src/client-huaanwork/logic/marketErrors.ts`（仅新增 `MarketErrorSurface = 'market' | 'settings'` 可选参数及 `'settings'` 上下文文案，保持默认 `'market'` 文案至 Task 4 Step 14 再迁移，确保本任务期间既有 `marketErrors.spec.ts` 保持全绿）、`MarketView.tsx` 的 transport 导入准备、`logic/market.ts` 的状态／文案辅助；新建 `src/client-huaanwork/logic/{marketApi,pluginMarketController}.ts`、`src/client-huaanwork/usePluginMarket.ts` 与 `tests/client-huaanwork/plugin-market-controller.spec.ts`；仅为 C21a–c 修改 `tests/huaanwork-host/{plugins-host,routes,market-routes}.spec.ts` 的写后异常夹具与错误面断言，不改宿主写链。App 生产挂载在 Task 4 接入。

**Interfaces:** 消费 Task 1–2 响应及既有 DesktopSettingsApi；产出 §3.3–§3.4 全部方法，Task 4 的 A／B 两部分不另起业务状态副本。

- [x] **Step 1: 创建严格有类型的 fake API 和 deferred 工装。**

```ts
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function fakeApi(initial: PluginInventoryView): PluginMarketApi {
  return {
    inventory: vi.fn(async () => initial),
    catalog: vi.fn(async () => { throw new Error('catalog not configured'); }),
    state: vi.fn(async () => { throw new Error('state not configured'); }),
    settings: vi.fn(async () => { throw new Error('settings not configured'); }),
    preview: vi.fn(async () => { throw new Error('preview not configured'); }),
    installMarket: vi.fn(async () => { throw new Error('install not configured'); }),
    installLocal: vi.fn(async () => { throw new Error('local install not configured'); }),
    remove: vi.fn(async () => { throw new Error('remove not configured'); }),
    selectMarket: vi.fn(async () => { throw new Error('selection not configured'); }),
    restart: vi.fn(async () => { throw new Error('restart not configured'); }),
  };
}
```

每个测试创建新 controller，afterEach 调 dispose、恢复假时钟；不得复用模块级业务状态。

- [x] **Step 2: 写跨卸载与旧快照红测。**

```ts
test('local install survives view exit and refreshes instead of trusting old bundles', async () => {
  const before: PluginInventoryView = {
    scope: 'scope-a', basis: 'manifest', bundles: ['base'],
    immutable: ['base'], dependencyNames: [],
  };
  const api = fakeApi(before);
  const install = deferred<MarketMutationResult>();
  vi.mocked(api.installLocal).mockReturnValue(install.promise);
  const controller = createPluginMarketController(api);
  await controller.refreshInventory();
  const pending = controller.installLocal('/local/demo.tgz');
  controller.setVisible(false, false);
  vi.mocked(api.inventory).mockResolvedValue({
    ...before, bundles: ['base', 'demo'], dependencyNames: ['demo'],
  });
  install.resolve({ bundles: ['base'], message: '已取消重启：插件已写入清单，下次启动时生效' });
  expect((await pending).outcome).toBe('saved');
  expect(controller.getSnapshot().pending.added).toEqual(['demo']);
  expect(controller.getSnapshot().pending.hasInstall).toBe(true);
  expect(controller.getSnapshot().pending.saved).toBe(true);
  expect(controller.getSnapshot().tab).toBe('installed');
  expect(controller.getSnapshot().search).toBe('');
  expect(api.installLocal).toHaveBeenCalledTimes(1);
  controller.dispose();
});
```

必须另测“写成功、inventory reject”：`outcome` 仍是 `'saved'`，`pending.saved` 为 `true`，`pending.hasInstall` 为 `true`，`pending.uncertain` 为 `true`，`inventory.phase` 为 `'error'`，不能设置安装失败或虚构 demo 卡片。

- [x] **Step 3: 写乱序与同 scope 重连红测。**

```ts
test('an older inventory response cannot overwrite a newer one', async () => {
  const a: PluginInventoryView = {
    scope: 'scope-a', basis: 'manifest', bundles: [], immutable: [], dependencyNames: [],
  };
  const api = fakeApi(a);
  const slow = deferred<PluginInventoryView>();
  vi.mocked(api.inventory).mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce({ ...a, bundles: ['newer'] });
  const controller = createPluginMarketController(api);
  const first = controller.refreshInventory();
  await controller.refreshInventory();
  slow.resolve({ ...a, bundles: ['older'] });
  await first;
  expect(controller.getSnapshot().inventory).toMatchObject({
    phase: 'ready', value: { bundles: ['newer'] },
  });
  controller.dispose();
});
```

表驱动覆盖如下，每一行都用 deferred 控制时序而不是真实 sleep：

| 编号 | 安排 | 必须断言 |
| --- | --- | --- |
| C01 | 两次同步调用 installLocal／remove／confirmMarket | API 写调用仅一次；第二次 outcome=ignored。 |
| C02a | 请求 preview A 后立即点 B；B 的预览先返回，A 后返回 | 只有一项预览在飞，过期 A 不弹窗；没有 execute。 |
| C02b | preview A 在飞时 `setVisible(false,false)`，A 随后返回，再 `setVisible(true,false)` | 切离即使取消 token 失效并清空 preview／previewLoading；A 不得写入或重弹确认框；没有 execute。 |
| C02c | 预览确认框已打开时切离市场，再重新进入 | 切离即丢弃当前 preview；重挂载不恢复旧确认框；没有 execute。 |
| C03 | 已保存后连接断开、重连 list scope 相同 | pending 保留，未知运行观察不冒充完成。 |
| C04 | 旧写 Promise 在飞，新 inventory scope-b 已接受（或 `refresh()` 与换代至 `disabled` `scope-b` 竞态），旧响应随后返回 | 旧结果不改新 scope 的列表、pending、`operation`、notice 或 tab/search（`markSaved`、`showInstalled` 及旧写 `finally` 均不得污染新 scope）；`adoptInventory` 换代递增 `refreshSequence`/`settingsOpenSequence`，确保竞态中的旧 `refresh()` 绝不对 `disabled` `scope-b` 发出 404 `catalog()`/`state()` 请求，并由新代际先 `await refreshSettingsInternal()` 再按需刷新可见资源。 |
| C05 | 同 scope 写成功、刷新失败，以及同 scope 并发刷新取代／`restarting: true` 短路 | 同 scope 刷新失败时保留 `saved` 并置 `pending.uncertain === true`，点击重试仅 GET、不重发写操作；若并发同 scope `refreshInventory()` 取代写后刷新且最终成功，应复用新 ready 清单对账，不误置 `uncertain: true`；`result.restarting === true` 直接短路返回 `restarting`，不再调 `markSaved` 或 `refreshInventory`。 |
| C06 | remote executing=true，随后连续 3 次读失败或超过 10 分钟 | 显示无法确认，结束观测型 UI 锁，本地入口恢复可用；后续冲突仍由 Host 拒绝。 |
| C07 | 市场 state executing=false，但本地 Promise 仍 pending | 本地 busy 不清除，不允许发起冲突写。 |
| C08 | source 保存成功、restart 拒绝；settings 重读 requested 已变 | `outcome === 'saved'`，显示保存成功＋手动重启，不显示保存失败。 |
| C09 | settings 已知 effective disabled | 不发 catalog/state 请求；本地 inventory 和安装可用。 |
| C10 | settings 读取失败（`settings.phase === 'error'`），market 404 或市场正常 200 | `settings` 失败时仍按预期探测 `catalog()` 与 `state()`：若市场 404 则诚实报 `not-registered`（不擅称市场被关闭），若市场正常 200 则允许继续使用目录／状态；本地清单仍独立可用。 |
| C11 | 写请求未收到确认响应、可证明写前拒绝的非 2xx、写后阶段不明非 2xx | `installMarket`/`installLocal`/`remove` 在 `uncertainOutcome === true` 时返回 `outcome === 'unknown'`、写入 `snapshot.operationError`，自动只读对账一次 inventory，不自动重试写、不伪造成功也不回滚；仅 §3.3 白名单中的写前拒绝返回 `outcome === 'failed'` 并保留原分类文案。502 `market-unreachable`、`plugin-error`、`internal` 和未识别 code 不得进入 `failed`；`selectMarket` 仍按独立契约把明确的非 2xx 判为 `failed`。 |
| C12 | dispose 后 Promise 结算 | 无 listener 通知、无新轮询；不取消已经交给宿主的写入。 |
| C13 | 首次直接打开市场（settings 初始 idle）且返回 `effective: 'disabled'`；随后本地安装取消重启并调用 `restart()` | 先并行拉 `inventory` 与 `settings`，发 0 次 `catalog`/`state` 请求、无 404 报错；`restart()` 命中 `desktop-route` 返回 `accepted`/`outcome === 'saved'` 且保留待重启横幅。 |
| C14 | 直接打开设置（`inventory` 为 `idle` 或损坏 `error`）后调 `selectMarket` | 不被无关本地清单错误或未初始化状态阻断；成功调用 `api.selectMarket` 并刷新 `settings`；当 `restartRequired === false` 时不调用 `api.restart`。 |
| C15 | `remove('demo')` 取消重启后 `inventory()` 拒绝 | `outcome === 'saved'`、`pending.saved === true`、`pending.hasRemove === true`、`pending.uncertain === true`（保留「重启后不再加载」横幅与读失败重试）。 |
| C16 | `restart(preferredRoute?)` 在 `market-action` `cancelled`／`restarting`、`desktop-route` `accepted`、以及 `none` 下的语义与优先路由 | `cancelled` 返 `{ outcome: 'saved', message }`（**`result.error === undefined`**）且 `accepted` 返 `{ outcome: 'saved' }`，均保留 `pending`；`restarting` 返 `{ outcome: 'restarting' }`；`none` 或拒绝返 `{ outcome: 'failed', error }` 并给手动重启指引；当 `marketRestartAction === true` 且传入 `preferredRoute === 'desktop-route'`（`desktopRestartRoute === true`）时必须优先走 `'desktop-route'`。 |
| C17 | `MarketView` 内发生 D5 自愈与 `refreshMarketState()` 局部重试 | `settings` 为 `idle`/`error` 时，只要任一写操作进入 `markSaved`，即一次性探测 `refreshSettings()` 自愈重启入口而不覆盖 `pending`；`refreshMarketState()` 只调用 `api.state()`（0 次 `inventory`/`catalog`/`settings`）。 |
| C18 | `connectionLost()`／`connectionReady()` 的领域激活门控、串行对账与 `observingConnection` | 领域未激活前调 `connectionReady()` 发 0 次 API 请求；激活后断连置 `observingConnection = true`、暂停 `remoteExecuting` 轮询并保留 `pending`；`connectionReady()` 先 `await fetchInventoryInternal()` 核对 `scope`——换代由 `adoptInventory` 接管不再重复发请求，同 scope 则清 `observingConnection`、保留 `pending`、恢复轮询并按已落定 `settings` 刷新当前可见页资源（含 `settingsVisible`）。 |
| C19 | 切离市场后 `installLocal`/`remove`/`confirmMarket` 返回 `failed`/`unknown` 及按 kind 精准清除错条 | 即使 `MarketView` 不可见，`snapshot.operationError` 也忠实记录 `kind`/`outcome`/`target`/`message`；`clearOperationError(kind)` 只清除对应 `kind` 不误伤其他错条，无参调用或发起下一次写操作即清除。 |
| C20 | `selectMarket` post-202／写后失败、`confirmMarket` 清除 `remoteExecuting`、无闪烁重验证、`pendingCatalogRefresh` 与并发／切标签守卫 | ① `lastStatus === 202` 时 JSON 解析失败判定为 `outcome === 'unknown'`（且与并发 `settings()` 互不污染）；`selectMarket` 失败/`unknown` 同步写 `snapshot.operationError`（`kind: 'source'`）；② `selectMarket` 落盘后若 `settings()` 瞬时 reject，期间不把已有 `ready` 覆写为 `'loading'`，保持 `ready` 与乐观更新 `market.requested = provider`，按需执行 `api.restart('desktop-route')` 且返回 `outcome === 'saved'`；`refreshSettings()` 成功返 `DesktopSettingsView`、失败返 `null`；③ 后台重验证已就绪 `ready` 资源时不倒回 `'loading'` 抹空现有列表；`catalog` 为 `'error'` 或 stale `'ready'` 时若 `refresh()` 的 `settings()` 被 `openSettingsRefresh()` 取代，后者落定后仍经 `pendingCatalogRefresh` 补发 `refreshCatalog()`；④ `confirmMarket()` 在 `remoteExecuting === true` 时以 `restarting`/`saved`/非 `market-execute-busy` `failed` 结算，同步停轮询并置 `remoteExecuting = false`（`409 market-execute-busy` 或 `'unknown'` 则探测 `refreshMarketState()`）；⑤ `operation !== null` 或 `remoteExecuting` 时 `requestPreview` 早退；`setTab` 切换页签与 `showInstalled()` 调 `invalidatePreview()`；`settings()` 在飞期间若 `marketVisible` 变 `false` 则 `refresh()` 不再发 `catalog()`/`state()`；`market-install` 返 `restarting === true` 时同步关闭 `snapshot.preview`。 |

**I-1 三条跨层红测（C21a–c，必须先观察失败）：** Host 侧分别用现有 `plugins-host.spec.ts`／`routes.spec.ts`／`market-routes.spec.ts` 工装让 `runPlugin` 桩先真实改写临时 profile 的 `package.json`，再令 `requestRestart`／`requestConfirmedRestart` reject，钉住写后异常的实际 status/code 与盘上 bundles；客户端侧在同名场景中用**真实 `createPluginMarketApi`＋fetch 桩**重放该 Host 错误响应，不以 `fakeApi` 直接注入 `uncertainOutcome = true` 代替 transport。每条客户端用例先返回写前 inventory，再返回 Host 非 2xx，最后返回写后 inventory，并共同断言：`outcome === 'unknown'`、`operationError.outcome === 'unknown'`，不出现普通 `failed`／`安装失败：`／`移除失败：` 反馈；写 API 恰好一次、无自动重发；错误后自动多发恰好一次 inventory GET，`await` 写操作结算后 `inventory.phase === 'ready'` 且内容等于写后清单；不把结果自动改报 `saved` 或伪造 pending。

| 编号 | Host 写后异常夹具与错误面 | 客户端写后 inventory 与专项断言 |
| --- | --- | --- |
| C21a 本地安装 | 初始 bundles 为 `['base']`；`runPlugin(['add', ...])` 桩先写成 `['base','demo']` 并返回 `completedHandle()`，`requestRestart` reject；真实 `plugin.add` 错误面为 HTTP 400 `plugin-error`，且盘上仍为 `['base','demo']`。 | 对账后 bundles 为 `['base','demo']`；`kind === 'local-install'`、`target` 为原路径，不出现普通安装失败或可再次确认的入口。 |
| C21b 本地移除 | 初始 bundles 为 `['base','demo']`；`runPlugin(['remove','demo'])` 桩先写成 `['base']` 并返回 `completedHandle()`，`requestRestart` reject；真实 `plugin.remove` 错误面为 HTTP 400 `plugin-error`，且盘上仍为 `['base']`。 | 对账后 bundles 为 `['base']`；`kind === 'remove'`、`target === 'demo'`，不出现普通移除失败，不重新开放盲目移除确认。 |
| C21c 市场 execute | 复用真实签名制品与 `registerMarketRoutes`；`runPlugin` 桩先写入 `@huaanwork/sample` 后成功，`desktopRuntime.requestConfirmedRestart` reject；真实 execute 错误面为 HTTP 500 `internal`，盘上保留该包且 `executing` 最终复位。 | 对账后 bundles 含 `@huaanwork/sample`；`kind === 'market-install'`，execute 恰好一次，不把 `internal` 归类普通失败；仅在 `marketVisible` 时另发一次只读 state 探测。 |

- [x] **Step 4: 跑红测。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/plugin-market-controller.spec.ts tests/huaanwork-host/plugins-host.spec.ts tests/huaanwork-host/routes.spec.ts tests/huaanwork-host/market-routes.spec.ts
```

- [x] **Step 5: 实现 transport 与资源读取。** 从 `MarketView` 原 `marketFetch` 搬出原语义并按 §3.3 在 `marketApi.ts` 与 `api.ts:244–259` 落实 `uncertainOutcome` 标记（不把 Settings 导入进 transport）。读取四种资源分别 catch，禁止 `Promise.all` 一个失败把另三项全改为 error。`catalog` 与 `marketState` 的错误直接写入各自 `Resource<..., MarketErrorPresentation>`，互不覆盖：`catalog` 使用 `presentMarketError(error, 'market')`，`marketState` 使用 `presentMarketError(error, 'settings')`。

**无损重验证不变量（保留已有 `ready` 数据，防止重入／重验证闪白，`C1`）：**
- `fetchInventoryInternal`、`refreshSettingsInternal`、`refreshCatalog` 与 `refreshMarketState` **仅当目标资源当前处于 `'idle'` 或 `'error'`** 时，才将其置为 `{ phase: 'loading', value: null, error: null }`；
- 若目标资源当前已为 `'ready'`，后台重验证发起时**保持 `phase: 'ready'` 与现有 `value` 不变**（绝不先擦回 `'loading'` 导致 `MarketView` 网格闪白、`selectMarket` 乐观 `requested` 丢失、`desktopRestartRoute` 瞬间变假，或写后刷新抹掉已安装清单），直至新请求落定后替换为新 `'ready'`（或失败时转为 `'error'`——`preserveReadyOnError: true` 例外）。仅在 `adoptInventory` 换 scope 时把领域资源重置为 `'idle'`，或在 `refreshSettingsInternal` 确认 `effective !== 'huaanwork-market'` 时将 `catalog`/`marketState` 重置为 `'idle'`。

**远端探测准入谓词（统一覆盖 C09/C10 及换代竞态 `C1`）：**
- 定义共享纯判据 `shouldProbeMarketRemote(res)`：`res.phase === 'error' || (res.phase === 'ready' && res.value.market.effective === 'huaanwork-market')`。
  - 仅当 `settings` 已落定且满足 `shouldProbeMarketRemote(snapshot.settings)` 时，才允许发起 `catalog()` 与 `state()`——当 `settings.phase === 'idle' | 'loading'`（尚未落定或刚被换代重置）或 `settings.phase === 'ready' && effective !== 'huaanwork-market'` 时，一律发 **0 次**远端请求；
  - 当 `settings.phase === 'ready' && effective !== 'huaanwork-market'` 时，`refreshSettingsInternal` 同步将 `catalog`/`marketState` 置回 `idle` 并置 `remoteExecuting = false`（停轮询），呈中性非运行展示；
  - 当 `settings.phase === 'error'` 时 `shouldProbeMarketRemote` 为 `true`，仍探测 `catalog()`/`state()`，确保 `settings` 瞬时失败不阻断健康市场，且市场 404 时诚实落入 `C10` 异常报错而非假中性禁用；
  - `settings.phase === 'idle' | 'loading'` 时，两处视图均将市场可用性视为加载中，不得提前渲染中性禁用或 `0` 条。

控制器除 `operationEpoch` 与四类资源序号外，另维护 `refreshSequence`、`settingsOpenSequence` 与私有布尔位 `pendingCatalogRefresh`（在 `adoptInventory` 换代、`dispose()` 及 `marketVisible` 变为 `false` 时清零）：
- 私有 `refreshSettingsInternal(options?: { preserveReadyOnError?: boolean })` 返回判别联合 `{ status: 'ready'; value: DesktopSettingsView } | { status: 'error' } | { status: 'superseded' } | { status: 'disposed' }`；传入 `{ preserveReadyOnError: true }` 且当前 `snapshot.settings.phase === 'ready'` 时瞬时失败保留已有 `ready` 设定（供 `selectMarket` 写后对账使用）。公开 `refreshSettings(): Promise<DesktopSettingsView | null>` 委托它并在 `'ready'` 时返回 `outcome.value`，否则返回 `null`。
- `setVisible(market, pluginSettings)`：若 `market` 变为 `false`，同步置 `pendingCatalogRefresh = false` 并调 `invalidatePreview()`；若 `market` 由 `false` 变 `true`，调 `void refresh()`；否则若 `pluginSettings` 由 `false` 变 `true`，调 `void openSettingsRefresh()`（避免同时翻真时双发 `settings()`）。两者均 `false` 时停止轮询并保留已保存事实。
- `refresh()`：置 `pendingCatalogRefresh = true`，捕获 `capturedEpoch = operationEpoch` 与 `refreshSeq = ++refreshSequence`，并行发起 `fetchInventoryInternal()` 与 `settingsPromise = refreshSettingsInternal()`（互不阻塞）；`const settingsOutcome = await settingsPromise` 后：若 `settingsOutcome.status === 'superseded'` 直接 return（故意保留 `pendingCatalogRefresh = true`，交由胜出的 `openSettingsRefresh()` 落定后接管补发）；再校验 `if (disposed || !marketVisible || refreshSeq !== refreshSequence || capturedEpoch !== operationEpoch)` return；随后清 `pendingCatalogRefresh = false`，且仅当 `shouldProbeMarketRemote(snapshot.settings)` 为 `true` 时并行拉取 `catalog()` 与 `state()`（同时保证 `desktopRestartRoute` 在首进市场即确定，延续 D5）。
- `openSettingsRefresh()`：捕获 `capturedEpoch = operationEpoch` 与 `openSeq = ++settingsOpenSequence`，先 `const settingsOutcome = await refreshSettingsInternal()`；若 `settingsOutcome.status === 'superseded' || disposed || !settingsVisible || openSeq !== settingsOpenSequence || capturedEpoch !== operationEpoch` 返回；若 `shouldProbeMarketRemote(snapshot.settings)` 为 `true`，调 `refreshMarketState()`，且当 `marketVisible && (snapshot.catalog.phase === 'idle' || pendingCatalogRefresh)` 时清 `pendingCatalogRefresh = false` 并补拉 `catalog()`（不再因 `catalog` 处于 `'error'` 或 stale `'ready'` 而吞掉重拉）；若 `shouldProbeMarketRemote(snapshot.settings)` 为 `false` 则同步清 `pendingCatalogRefresh = false`。
- `refreshMarketState()` 维护独立的 `marketStateSequence`，只调用 `api.state()` 更新 `marketState` 与 `remoteExecuting`，供 `MarketSourcePanel` 故障面板局部重试，不触发多余的 `inventory`/`catalog`/`settings` 请求。

内部 `fetchInventoryInternal()` 区分 `'superseded'` 与 `'error'`，消除同 scope 并发刷新下的误判；公开 `refreshInventory()` 封装它，仅在 `'ready'` 时返回 `PluginInventoryView`：

```ts
type InventoryFetchOutcome =
  | { status: 'ready'; value: PluginInventoryView }
  | { status: 'superseded' }
  | { status: 'error' }
  | { status: 'disposed' };

let inFlightInventory: Promise<InventoryFetchOutcome> | null = null;

function fetchInventoryInternal(): Promise<InventoryFetchOutcome> {
  const request = ++inventorySequence;
  const run = (async (): Promise<InventoryFetchOutcome> => {
    try {
      const value = await api.inventory();
      if (disposed) return { status: 'disposed' };
      if (request !== inventorySequence) return { status: 'superseded' };
      adoptInventory(value);
      return { status: 'ready', value };
    } catch (error) {
      if (disposed) return { status: 'disposed' };
      if (request !== inventorySequence) return { status: 'superseded' };
      setInventoryError(error instanceof Error ? error.message : String(error));
      return { status: 'error' };
    } finally {
      if (request === inventorySequence) inFlightInventory = null;
    }
  })();
  inFlightInventory = run;
  return run;
}
```

私有 `adoptInventory(value)` 区分首次采集（`scope === null`）与跨装配换代（`scope !== null && value.scope !== scope`）：
- **首次采集**：写入 `scope = value.scope` 与 `inventory`，保留已并发发起的 `settings`/`catalog` 状态；
- **换代换 scope**：递增 `operationEpoch`，同步递增 `refreshSequence`/`settingsOpenSequence`/`catalogSequence`/`settingsSequence`/`marketStateSequence`，置 `pendingCatalogRefresh = false`，调用 `invalidatePreview()`，显式重置全部领域字段（`catalog`/`settings`/`marketState` 重回 `idle`，`pending` 清空且 `pendingRestartSelfHealAttempted = false`，`operation = null`，`operationError = null`，`notice = null`，停止轮询定时器并置 `remoteExecuting = false`），随后接受新 `inventory`；捕获新 `newEpoch = operationEpoch`，若 `marketVisible || settingsVisible` 为真，先 `await refreshSettingsInternal()` 落定，再核验 `!disposed && operationEpoch === newEpoch` 且 `shouldProbeMarketRemote(snapshot.settings)` 后按当前可见性重拉 `catalog()`／`state()`（不再重发 `inventory`，且确保新 scope 若为 `disabled`/legacy 绝不误发 `404` 远端请求）；
- **相同 scope**：保留 `pending` 与 `pendingRestartSelfHealAttempted`，只更新 `inventory`。

`setInventoryError(message)` 只改变 `inventory` 资源，不清已核实保存事实。**写操作前置条件按领域严格分区**：仅档案写操作（`market-install`、`local-install`、`remove`）在启动前必须取得当前有效 `inventory`/`scope`（若本地事实不可读，保留可恢复错误态，不发送写入）；`source`（`selectMarket`）与 `restart` 共享同一单飞 `operation` 互斥锁，但**不要求** `inventory`/`scope` 可读（`package.json` 损坏或未访问过市场时仍可从设置启停市场或重启）。

连接生命周期方法严格接入激活门控、串行对账与预算保护：
- `connectionLost()`：若插件领域未激活（`scope === null && !marketVisible && !settingsVisible && operation === null && !pending.saved && !remoteExecuting`）则 no-op；否则置 `observingConnection = true` 并暂缓 `remoteExecuting` 轮询定时器（不清除 `scope`/`inventory`/`pending`/`operation`/`notice`）；
- `connectionReady()`：同步清 `observingConnection = false`；若领域未激活则立即返回且发 **0 次 API 请求**；若已激活，捕获 `connEpoch = operationEpoch` 并**先** `await fetchInventoryInternal()` 核对 `scope`——若 `disposed` 或发生换代（`operationEpoch !== connEpoch`，此时 `adoptInventory` 已接管串行 `refreshSettingsInternal` + 远端刷新）则直接返回不重复发包；若同 scope（或 `inventory` 读失败且 `operationEpoch === connEpoch`），保留全部 `pending`，若 `remoteExecuting` 仍为 `true` 则恢复轮询，并按当前可见性触发 `marketVisible ? void refresh() : settingsVisible ? void openSettingsRefresh() : undefined`（先落定 `settings` 再有条件刷远端）。

- [x] **Step 6: 实现单飞、预览生命周期、写后对账与 D5 自愈。** 同步设好 `operation` 后才 await，所有写共用该字段（同一时刻最多一条在飞写操作）；开始任意新写操作（`confirmMarket`/`installLocal`/`remove`/`selectMarket`/`restart`）时同步清空 `operationError = null`、`previewError = null` 与 `notice = null`；每条写路径的 `finally` 均必须校验 `!disposed && operationEpoch === capturedEpoch && snapshot.operation?.id === capturedOpId` 后才清 `operation = null`，防止旧写晚归误解锁新 scope 的写锁。

`preview` 另有单飞和取消 token，不把只读预览当安装已开始：`requestPreview(card)` 若在 `disposed || snapshot.operation !== null || snapshot.remoteExecuting` 时立即早退，正常触发时先同步清空 `previewError = null` 并递增取消 token；`closePreview()`、新预览目标、市场不可见与 scope 换代共用同一个 `invalidatePreview()`：递增取消 token 并清空 `preview`/`previewLoading`/`previewError`，任何旧回调都不得重建预览；`clearPreviewError()` 置 `previewError = null`，`clearNotice()` 置 `notice = null`。`requestPreview(card)` 成功且取消 token 有效时写入 `preview: { displayName: card.item.displayName?.trim() || card.packageName, detail }`；失败写入 `previewError`。`confirmMarket()` 执行期间保持 `snapshot.preview` 打开以在弹窗内渲染 `busy={true}`（禁止 Escape/关闭）；`saved`/`restarting` 后关闭 `preview`，`failed`/`unknown` 后关闭 `preview` 并将结构化错误写入 `operationError`（切离后返回仍可见且无绕过入口）。

私有 `markSaved(operation)` 只置 `pending.saved = true` 及 `hasInstall`（`market-install`/`local-install`）或 `hasRemove`（`remove`），不猜测或虚构卡片；并承担 **D5 一次性桌面重启入口自愈**——控制器按当前 scope 维护 `pendingRestartSelfHealAttempted`（仅在换 scope 或 `settings` 成功变为 `ready` 后重置），当 `markSaved` 触发且 `settings.phase === 'idle' | 'error'` 且 `!pendingRestartSelfHealAttempted` 时，置 `pendingRestartSelfHealAttempted = true` 并异步发起 `void refreshSettings()`（不阻塞返回，也不覆盖 `pending`）。

档案写操作（`market-install`/`local-install`/`remove`）响应结算与重读严格按以下顺序守卫：

```ts
if (disposed || operationEpoch !== capturedEpoch) return { outcome: 'ignored' };
if (operation.kind === 'market-install') clearRemoteExecutingAndStopPoll();
if (result.restarting === true) {
  if (operation.kind === 'market-install') invalidatePreview();
  return { outcome: 'restarting' };
}
markSaved(operation);
let refresh = await fetchInventoryInternal();
while (refresh.status === 'superseded' && !disposed && operationEpoch === capturedEpoch) {
  if (inFlightInventory === null) {
    refresh = snapshot.inventory.phase === 'ready'
      ? { status: 'ready', value: snapshot.inventory.value }
      : { status: 'error' };
    break;
  }
  refresh = await inFlightInventory;
}
if (disposed || operationEpoch !== capturedEpoch) return { outcome: 'ignored' };
const canReconcile = refresh.status === 'ready'
  && refresh.value.scope === capturedScope
  && (operation.kind === 'remove' || Array.isArray(result.bundles));
if (canReconcile) {
  reconcileSavedOperation(operation, result.bundles ?? [], refresh.value);
} else {
  setPendingUncertain(true);
}
if (operation.kind === 'local-install') showInstalled();
return { outcome: 'saved' };
```

`reconcileSavedOperation` 对新增使用旧 bundles 与当前 bundles 差集、对移除核实 `!refresh.value.bundles.includes(operation.target)`，只给确知名字加标记；若重读失败，因为 `markSaved` 已同步置位 `hasInstall`/`hasRemove`，移除取消重启仍能保留「重启后不再加载」横幅与读失败重试，不猜 tarball 包名。安装后又移除的条目不保留卡片；不能仅凭 added/removed 集合净空认定运行状态已生效，因为同名制品内容也可能变过。

写路径 `catch` 在校验 `if (disposed || operationEpoch !== capturedEpoch) return { outcome: 'ignored' }` 后，统一用 `isUncertainOutcomeError(error)` 判定：
- 若为 `true`：`confirmMarket`/`installLocal`/`remove` 同步写入 `snapshot.operationError = { kind, outcome: 'unknown', target, message }`，其中 `message = UNKNOWN_OUTCOME_MESSAGE`（`"请求结果无法确认，变更可能已经保存。请先刷新本地清单核对，不要盲目重复提交。"`）；`confirmMarket` 同关 `preview`，且不盲目清除 `remoteExecuting`。三类档案写操作随后必须**只读对账一次**：`await refreshInventory()`，`confirmMarket` 且 `marketVisible` 时并行补调 `refreshMarketState()` 探测宿主真态；对账后再次校验 `!disposed && operationEpoch === capturedEpoch`，再返回 `{ outcome: 'unknown', error: UNKNOWN_OUTCOME_MESSAGE }`。重读成功只更新权威 inventory／卡片，不把 `unknown` 自动改报 `saved`、不伪造 `pending`；重读失败保留原 `unknown` 错条与 inventory 读失败，仍不自动重试写。`selectMarket` 的 `unknown` 走其独立设置刷新流程，不触发 inventory 对账。
- 若为 `false`：此时只允许是 §3.3 已证明写前拒绝的错误，或 `selectMarket` 既有契约下的确定失败，返回 `{ outcome: 'failed', ... }`：`confirmMarket` 用 `presentMarketError(error, 'market')` 并关 `preview`（当错误码不是 `market-execute-busy` 时同步停轮询并置 `remoteExecuting = false`，确保原「安装」按钮在同一次 React commit 恢复可聚焦供 `useModalLayer` 归还焦点；若是 `409 market-execute-busy` 且 `marketVisible` 则补调 `void refreshMarketState()` 观察真实在飞执行）、`installLocal`/`remove` 使用本地专属错误格式化（仅当 `code === 'pnpm-busy'` 提示 `"已有插件操作正在进行，请等待完成后再试"`，其余直接给出 `"安装失败：..."`／`"移除失败：..."` 及脱敏后原文，绝不回落 `presentMarketError` 的 `"市场操作失败／联系市场管理员"`），均写入 `snapshot.operationError`。提供 `clearOperationError(kind?)`：无参时无条件置回 `null`，传入 `kind` 时仅当 `snapshot.operationError?.kind === kind` 才清零，避免打开或取消某一弹窗时误删无关错误横幅。

`selectMarket(provider)` 分三步严格隔离异常处理（保存、刷新、重启独立 `try/catch`）：
1. `try { acceptance = await api.selectMarket(provider) } catch (error)`：若在等待前换代/销毁返 `{ outcome: 'ignored' }`；否则按 `isUncertainOutcomeError(error)` 分化出 `outcome`（`'unknown'` 含 `lastStatus === 202` JSON 解析失败，或确定 `'failed'`），同步写入 `snapshot.operationError = { kind: 'source', outcome, target: provider, message }` 并返回 `{ outcome, error: message }`，不触碰 `api.restart`；
2. 保存成功后若已有 `snapshot.settings.phase === 'ready'` 先乐观更新 `market.requested = provider`（匹配既有 `MarketSourcePanel.tsx:159–161`），再在独立 `try/catch` 内执行 `await refreshSettingsInternal({ preserveReadyOnError: true })`——即使因 Host 正在 `scheduleRestart()` 导致读 `/api/desktop/settings` 瞬时失败，也绝不把已保存操作改报成 `'failed'`/`'unknown'`，也不覆盖既有 `ready` 设置而让 `desktopRestartRoute` 变假；
3. 当 `acceptance.restartRequired === false` 时不调 `api.restart`，写入 `snapshot.notice = { text: '选择已保存，与当前生效来源一致，无需重启。', error: false }` 并返 `{ outcome: 'saved', restartRequired: false }`；当 `acceptance.restartRequired === true` 时在独立 `try/catch` 内调 `api.restart('desktop-route')`：成功则写入 `snapshot.notice = { text: '选择已保存，已请求重启应用；若取消重启，选择不会回滚，下次启动时生效。', error: false }` 并返 `{ outcome: 'saved', restartRequired: true }`；失败则写入 `snapshot.operationError = { kind: 'restart', outcome: 'failed', target: provider, message: ...（说明选择已保存、重启请求失败原因及手动退出重开指引） }` 并返 `{ outcome: 'saved', restartRequired: true, error }`。

`restart(preferredRoute?)` 先判定两条通道可用性（`marketRestartAction = marketState.phase === 'ready' && marketState.value.desktopActions.requestRestart === true`，`desktopRestartRoute = settings.phase === 'ready'`）：**若调用方显式传入 `preferredRoute` 且该通道可用，优先走该通道**（例如 `preferredRoute === 'desktop-route' && desktopRestartRoute` 直接选 `'desktop-route'`，保证 `MarketSourcePanel` 的 `[data-testid="restart-pending-banner"]` 即使在 `effective === 'huaanwork-market'` 时仍命中 `/api/desktop/restart`；`preferredRoute === 'market-action' && marketRestartAction` 直接选 `'market-action'`）；否则回落 `resolveRestartAvailability({ marketRestartAction, desktopRestartRoute })`。按 C16 分化写态与返回：`market-action` 返 `restarting` → 写 `snapshot.notice = { text: '正在重启应用…', error: false }`、返 `{ outcome: 'restarting' }`，返 `cancelled` → 保留 `pending` 并写 `snapshot.notice = { text: result.message || RESTART_CANCELLED_PENDING_NOTICE, error: false }`、返 `{ outcome: 'saved', ...(result.message ? { message: result.message } : {}) }`（**不设 `error` 字段**）；`desktop-route` 返 `accepted` → 保留 `pending` 并写 `snapshot.notice = { text: '已请求重启应用；若取消重启，变更已保存，下次启动时生效。', error: false }`、返 `{ outcome: 'saved' }`；`none` 或请求抛错 → 保留 `pending` 并写 `snapshot.operationError = { kind: 'restart', outcome: 'failed', target: 'restart', message: ...（含手动退出重开指引） }`、返 `{ outcome: 'failed', error }`。

remote executing 的预算沿用 2 秒／3 次失败／10 分钟（`observingConnection` 为真时暂缓发包，不耗尽失败计数）；预算耗尽终止观察时写入 `snapshot.notice = { text: '无法确认远端市场安装状态，已解除界面锁定；请刷新状态确认。', error: true }` 并刷新清单，不生成伪造的安装成功通知。已知本地写仍在飞时，远程观察预算耗尽不清本地 operation。`setTab(next)` 若 `next !== snapshot.tab` 则先调 `invalidatePreview()` 再切标签（保留 `search`）；`showInstalled()` 同调 `invalidatePreview()` 后切到 `installed` 并清空 `search`，避免在飞预览在切换到「已安装」后才弹确认框（`I3`）。

- [x] **Step 7: 实现 App hook 生命周期。**

```ts
const [controller] = useState(() => createPluginMarketController(createPluginMarketApi()));
const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
useEffect(() => {
  controller.setVisible(marketVisible, settingsVisible);
}, [controller, marketVisible, settingsVisible]);
```

分别订阅 `onSidecarExit`（触发 `controller.connectionLost()`）与 `onSidecarEvent`（收到 `event === 'sidecar/status' && ready === true` 时触发 `void controller.connectionReady()`），异步获得 disposer 时检查 effect 是否已清理；若已清理，立即调用 disposer。由 Step 5 的 `connectionReady()` 激活门控确保 App 首屏未进入市场域前发 **0 次请求**；已激活域断连/重连换代时自动按当前 `marketVisible`/`settingsVisible` 对账刷新，避免无需求拉取内网目录。连接监听立即解绑，controller 的最终 dispose 延迟一个 microtask 并用 effect 生命周期序号判定，避免 StrictMode 同轮 cleanup/setup 永久关闭同一实例；这是明确的 owner 清理策略，不取消已发出的宿主写入。

```ts
const ownerEpoch = useRef(0);
useEffect(() => {
  const epoch = ++ownerEpoch.current;
  return () => {
    queueMicrotask(() => {
      if (ownerEpoch.current === epoch) controller.dispose();
    });
  };
}, [controller]);
```

为 `<StrictMode>` mount→effect replay→真实操作→unmount 增加 hook 测试；真实卸载后一个 microtask 内 timer/listener 全释放，旧 Promise 结算不得再通知。对连接订阅的 cleanup 使用上述立即解绑规则，不能把所有资源都留到写 Promise 结束。

- [x] **Step 8: 跑绿测并做三项变异校准。** 临时去掉“请求序号检查”和“保存后重读”各一次，并把白名单外的 `plugin-error`／`internal` 非 2xx 重新判为 `failed` 一次；对应用例必须变红（最后一项由 C21a–c 捕获），再恢复。

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/plugin-market-controller.spec.ts tests/client-huaanwork/market.spec.ts tests/huaanwork-host/plugins-host.spec.ts tests/huaanwork-host/routes.spec.ts tests/huaanwork-host/market-routes.spec.ts
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck
```

- [x] **Step 9: 审查并记录提交点。** 建议主题 `feat(market): retain plugin operations across page remounts`；未获提交授权只记录。

## Task 4: 市场、插件设置与 App 入口的一体迁移

本任务分 A／B 两部分，步骤连续编号 1–16。执行顺序为先写 Step 1–3 与 Step 9–10 的红测，运行 Step 4 与 Step 11 的红测命令，再实现 Step 5–7 与 Step 12–14，最后在 Step 15 一起运行两部分绿测／typecheck。只在完整接线后审查与提交（Step 16），不把半套 props 接入留给后续任务。

### A. 三标签市场、安装管理与可访问确认框

**Files:** 修改 `MarketView.tsx`、`logic/market.ts`、`styles.css`、生成 `styles.generated.ts`；新建 `PluginConfirmDialog.tsx`、`tests/client-huaanwork/plugin-confirm-dialog.spec.tsx`；修改并同步迁移 `tests/client-huaanwork/{market,market-view,styles-generated}.spec.ts`（在删除旧 `MarketTab`/`MARKET_TABS`/旧页签行为同任务内完成旧测试迁移，保证本任务 Step 7 绿测与 Step 15 `typecheck` 通过，不把编译断链留到 Task 5）。

**Interfaces:** `MarketView` 改为必需 props `{ snapshot: PluginMarketSnapshot; controller: PluginMarketController; onOpenPluginSettings: () => void }`。`PluginConfirmDialog` 服务四个确认流（市场安装预览、本地安装、移除确认、市场来源切换确认），props 为 `{ title: string; confirmLabel: string; busy: boolean; confirmDisabled?: boolean; onClose: () => void; onConfirm: () => void; children: ReactNode; fallbackFocusRef?: RefObject<HTMLElement | null> }`，取消文字固定为「取消」，只用于本产品中文确认流。

- [x] **Step 1: 迁移测试 mount 工装，先写布局／独立本地红测。** `mountMarket` 改接收 controller 和导航 spy，传真实 snapshot；测试 harness 用 useSyncExternalStore 订阅同一 controller。保留原 createRoot／act／cleanup，不用整份静态 DOM 伪装状态更新。本步起同步把 `market-view.spec.ts` 中全部依赖旧五标签／旧路由结构的测试分段迁齐：① `:127–146,276–288,353–366,440–452,483–495,1168–1180` 目录夹具补必需 `revision`/`artifacts` 并撤掉已退役的 `ROUTES.installable`/`ROUTES.installations`；② `:215–257`（`D13`）、`:458–506`（`P27`）、`:711–838`（`P24` `[role="tablist"]`/`[role="tab"]`/`aria-selected` → filter button `aria-pressed`、`D11`、`[role="dialog"][aria-label=...]` → `[role="dialog"][aria-labelledby]`）、`:888–899,1023–1130,1263–1329,1426–1449,1520–1617,1736`（helpers、`D5`、`C1` Escape、`openTab`、`.market-item`/`.recent-title`、`P3-1`、工具栏「从本地安装」与二次确认 `plugin.remove`）；③ `:509–677`（`D10`/`M6` 来源页签 `optionButton` 测试）与 `:1618–1684`（`P3-2` `.banner` 圆角 `var(--radius-md)`）迁往 `market-source-panel.spec.ts`（在 Part B Step 10 同步落绿，`:679–684` `P23` `--error-border` 保留于 `market-view.spec.ts`）；④ 同步迁移 `market.spec.ts:18–19,91–99,156–177` 至 `MarketBrowseTab` 与 §5.3 新空态/读失败口径。

```tsx
function MarketHarness({ controller, onOpenPluginSettings }: {
  controller: PluginMarketController;
  onOpenPluginSettings: () => void;
}) {
  const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  return <MarketView snapshot={snapshot} controller={controller}
    onOpenPluginSettings={onOpenPluginSettings} />;
}
```

用 Task 3 的 fake API 形态在本测试文件定义自己的夹具，给 catalog ready／error、inventory ready 各组合。核心断言：

```ts
expect([...view.querySelectorAll('[aria-pressed="true"]')]
  .some(button => button.textContent === '全部')).toBe(true);
expect(buttonByText(view, '从本地安装').disabled).toBe(false);
expect(buttonByText(view, '管理插件').disabled).toBe(false);
await act(async () => { buttonByText(view, '已安装').click(); });
expect(view.textContent).toContain('local-only-plugin');
expect(view.querySelector('button button')).toBeNull();
```

分别覆盖远程 disabled、502、signature 拒绝；都不能替换整页或清空本地清单。为 available 卡片增加「可安装版本」与 `formatMarketSize(artifact.size)` 文本断言；无精确制品时不得显示可安装版本或大小，installed 卡片不得用目录 `latestVersion` 冒充本地已安装版本。

- [x] **Step 2: 写真实 modal layer 行为测试。** 导入依赖的真实 useModalLayer，不 mock 成空函数；先在测试中挂父设置样式 dialog，再由点击挂子 PluginConfirmDialog，避免同时挂载父子的人造顺序。

```ts
await act(async () => { childOpenButton.click(); });
expect(document.activeElement?.textContent).toBe('取消');
await act(async () => {
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});
expect(closeChild).toHaveBeenCalledTimes(1);
expect(closeParent).not.toHaveBeenCalled();
```

补 Tab／Shift+Tab 循环、busy 时 Escape／取消／关闭不生效且 **busy 结束归位聚焦到「取消」（`busy: false -> true` 留在框内、`true -> false` 失败/`unknown` 回到「取消」而不失焦到 `document.body`，`I4`）**、遮罩不关闭、异步预览聚焦保护（点击「安装」→ `previewLoading` 期间按钮保持可聚焦、`aria-disabled="true"` → 弹窗打开→「取消」／`Escape` 焦点精确回到原「安装」按钮；预览失败 `previewError` 时同样保持／恢复焦点到原「安装」按钮且页内弹出可关闭错误横幅，覆盖 `market-unreachable` 与 fail-closed 的 `market-verification-failed`/`market-artifact-origin`）、触发按钮消失后回列表（同时覆盖 **「可安装」安装成功导致卡片移除 `A04`** 与 **「已安装」移除成功导致卡片移除** 两种触发器消失场景）、普通取消回触发器。使用 DOM 元素的 focus，不仅检查 autoFocus 字符串。

在 `plugin-confirm-dialog.spec.tsx` 用市场安装预览的真实 children 夹具增加内容断言：目标 displayName／包名、版本、`formatMarketSize(size)`、sha256、「安装后重启生效」，以及原句「签名用于验证来源与完整性；插件代码仍以当前用户权限运行，请仅安装你信任的插件。」。逐项读取渲染后的 `dialog.textContent`，不得只检查 fixture 或全局常量。

- [x] **Step 3: 写本地／移除完整交互红测。** 原受控输入测试继续使用 HTMLInputElement 原型 value setter＋input 事件。

```ts
const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
if (!setter) throw new Error('input value setter unavailable');
await act(async () => {
  setter.call(pathInput, '/local/demo.tgz');
  pathInput.dispatchEvent(new Event('input', { bubbles: true }));
});
```

测试清单：本地安装复用 `PluginConfirmDialog`，断言弹窗内包含 §6.2 风险说明（不经过市场签名与制品完整性校验链、插件以当前本机用户权限运行、模型工具护栏不等于插件代码沙箱，且不含 `sidecar`）；写入 `busy` 时路径输入框禁用且「浏览目录…」`disabled={busy}`（目录选择 `picking` 期间「浏览目录…」保持 `aria-disabled="true"` 可聚焦，取消／失败不丢焦点到 `document.body`）；浏览只回填且不调用 installLocal、reject/取消保持原输入、弹窗关闭后迟到的选择器回调被忽略；不可用提示手输；`inventory` 损坏或加载中时弹窗内显示原因与重试（`A17`）；空白／`inventoryNotReady`／`opUnknown`／`remoteExecuting`／在飞操作期间禁用确认且输入框按 `Enter` 同等受阻；URL/GitHub 不进入成功态且宿主拒绝仍测；安装失败留窗保留路径（修改输入只清除 `failed` 错条，而 `unknown` 保持禁用重发直到点「刷新本地清单核对」结算或取消）；成功旧 bundles 不被渲染为最新清单；移除先确认（含真实包名与「移除后重启不再加载」）、取消零调用且清除 `'remove'` 错条、失败留卡片、成功（含末项移出网格变成真空态 `A04`/`A12`）后焦点稳定回到外层常驻容器 `listRegionRef`；`P2-3` `removeInFlight` 同 tick 双击守卫迁至确认框「移除」按钮双连点（`:1523–1577`）；`unknown` 状态卡片显示「安装状态未知」并提供「重试读取本地状态」按钮。

- [x] **Step 4: 跑 Task 4 红测。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/market-view.spec.ts tests/client-huaanwork/plugin-confirm-dialog.spec.tsx
```

- [x] **Step 5: 实现确认框并移除 `MarketView.tsx` 旧 `window` Escape 逻辑。** 删除 `MarketView.tsx:315–337` 两处旧 `window` Escape 监听（`Settings.tsx` 本身没有 `window` Escape 监听；`MarketSourcePanel.tsx:139–149,293–298` 在 Step 12 统一移除）。

```tsx
const dialogRef = useRef<HTMLDivElement>(null);
const cancelButtonRef = useRef<HTMLButtonElement>(null);
const close = () => { if (!busy) onClose(); };
useModalLayer(dialogRef, true, close);
return <div className="settings-overlay">
  <div ref={dialogRef} className="confirm-modal plugin-confirm-dialog"
    role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
    <h2 id={titleId}>{title}</h2>
    {children}
    <div className="row">
      <button ref={cancelButtonRef} type="button" className="btn" data-modal-autofocus
        disabled={busy} onClick={close}>取消</button>
      <button type="button" className="btn primary" disabled={busy || confirmDisabled === true}
        onClick={onConfirm}>{busy ? '处理中…' : confirmLabel}</button>
    </div>
  </div>
</div>;
```

遮罩与框体直接复用现有 `.settings-overlay`／`.confirm-modal` 的 fixed 定位、层叠、宽度、背景、圆角与阴影，Step 7 不再另造一套弹窗样式。`titleId` 用 useId 生成；组件增加所需 imports。**触发器与忙碌态焦点不丢失三层守卫**：
1. 预览异步期（`I1`）：卡片「安装」按钮点击时把 `previewTriggerRef.current = event.currentTarget` 存入 `MarketView` ref；在 `snapshot.previewLoading === true`（且尚未进入写操作 `operation === null && !remoteExecuting`）期间，卡片「安装」按钮使用 `aria-disabled="true"` 配合点击早退守卫（不用原生 HTML `disabled` 把焦点打落回 `document.body`），确保 `<PluginConfirmDialog>` 挂载时 `useModalLayer` 能捕获到真实的「安装」按钮作为 `previous`（取消／`Escape` 原路返回）；若 `requestPreview` 失败写入 `previewError`（弹窗未打开），同样通过 `queueMicrotask` 在 `previewTriggerRef.current?.isConnected && !previewTriggerRef.current.disabled` 时稳住／恢复焦点，仅当 `snapshot.operation !== null || snapshot.remoteExecuting` 时才设原生 `disabled={true}`（兼容 `P2-3`/`remoteExecuting` 禁用测试）。
2. 弹框内 `busy` 与目录选择 `picking` 往返期（`I3`/`I4`）：因为 `busy={true}` 会同时禁用「取消」与主确认按钮并把活跃按钮焦点丢给 `document.body`，在 `PluginConfirmDialog` 增加追踪 `[busy]` 变化的 `useEffect`（用 `wasBusyRef` 记录前态）：当 `busy` 由 `false -> true` 且 `!dialogRef.current?.contains(document.activeElement)` 时将焦点移至 `dialogRef.current`；当 `busy` 由 `true -> false`（写操作失败／`unknown` 留在窗内）且 `!dialogRef.current?.contains(document.activeElement) || document.activeElement === dialogRef.current` 时将焦点归位至 `cancelButtonRef.current ?? dialogRef.current`，绝不把焦点滞留在 `document.body`。同理，本地安装窗的「浏览目录…」仅设 `disabled={busy}`，选择目录 `picking` 期间使用 `aria-disabled="true"` + 点击早退守卫保持可聚焦（并在 `[picking]` 由 `true -> false` 且焦点不在窗内时回到 `pathInputRef`/`pickButtonRef`/`cancelButtonRef`）。
3. 卡片消失回落（`A04`/`A12`）：对于任意 `PluginConfirmDialog` 关闭后触发器可能已从 DOM 移除的场景（包括**「可安装」安装成功后该卡片（含最后一张卡）移出网格 `A04`**、**「已安装」移除成功后该卡片（含最后一张卡）移出网格**，以及**独立 `MarketSourcePanel` 停用 legacy 来源按钮消失**），不能在 `useModalLayer` 的同步 `useLayoutEffect` cleanup 中抢焦点，也不得把 `fallbackFocusRef` 绑在会在空态时卸载的条件 `.market-grid` 上：改为在 `PluginConfirmDialog` 统一通过 `useEffect` cleanup 配合 `queueMicrotask` 做提交后兜底焦点恢复（确认当前无打开的 `[role="dialog"][aria-modal="true"]`、触发器未接管焦点即 `document.activeElement === document.body || document.activeElement === null || !document.activeElement.isConnected`，且 `fallbackFocusRef?.current?.isConnected` 后再调用 `.focus()`），`MarketView` 对所有 `PluginConfirmDialog` 实例传入包住加载／失败／空态／网格的**始终挂载**外层 `<div ref={listRegionRef} tabIndex={-1} className="market-list-region">`（或当前标签按钮）作为 `fallbackFocusRef`，不得在用户已离开市场后抢焦点。取消按钮用 `data-modal-autofocus`，不混用 React autoFocus 破坏触发器捕获。

- [x] **Step 6: 实现市场渲染与局部弹窗状态。** 页头使用 `page-head`（标题「插件市场」，副标题「浏览企业插件，安装后重启生效」）；工具栏左搜索＋三个 filter button（`aria-pressed`），右并列动作左次「从本地安装」、右主「管理插件」。数量与市场状态 `.market-state-hint` 位于 `.market-list-bar` 左右两侧（右端状态口径：`settingsPending` 或 `marketState.phase === 'loading'` 时留空；`effective === 'disabled'` 时显示 `"市场未启用"`；legacy `effective` 显示 `"来源：${effective}"`；`marketState.phase === 'ready'` 显示 `describeMarketSourceHint(marketState.value, 'ready')`；`marketState.phase === 'error'` 显示 `"市场状态不可读"`；切在 `'installed'` 标签且市场未启用／不可达时省略该右侧提示，避免本地管理显出故障感，`M1`）。错误在列表区内，不替换整页。`.market-grid` 直接包裹 `<article className="market-card">` 子元素（不套多余 `<ul>/<li>`，保证同排等高直接生效，`M3`），目录 item 用 `item.id` 作为 key，本地清单按包名 key；外层由始终挂载的 `<div ref={listRegionRef} tabIndex={-1} className="market-list-region">` 承接所有列表态与 `fallbackFocusRef`。

```tsx
<article className="market-card">
  <div className="market-card-head">
    <h3>{card.item.displayName?.trim() || card.packageName}</h3>
    {statusLabel ? <span className="market-card-status">{statusLabel}</span> : null}
    <div className="market-card-actions">{action}</div>
  </div>
  <div className="market-card-body">
    <p className="market-package-name">{card.packageName}</p>
    {card.item.summary ? <p>{card.item.summary}</p> : null}
    {card.item.categories?.length ? <p>{card.item.categories.join(' · ')}</p> : null}
    {card.state === 'available' && card.artifact ? (
      <p className="market-card-meta">
        可安装版本 {card.artifact.version}
        {typeof card.artifact.size === 'number'
          ? ` · 安装包大小 ${formatMarketSize(card.artifact.size)}`
          : null}
      </p>
    ) : null}
  </div>
</article>
```

卡片严格按 §5.4 全部 8 种场景渲染状态标签与操作（不能用简单 boolean `installed` 覆盖区分）；其中「安装」／「移除」动作在 `snapshot.operation !== null || snapshot.remoteExecuting` 时原生 `disabled={true}`，「安装」在 `snapshot.previewLoading` 时置 `aria-disabled="true"` 并早退点击（`I1`/`I3`）：
- `available`：无冗余标签，主按钮「安装」调用 `controller.requestPreview(card)`；
- `installed`（在「全部」视图）：包名命中 `snapshot.pending.added` 时标「待重启」，否则标「已安装」，次按钮「管理」调用 `controller.showInstalled()`；
- `dependency-only`：标「已存在，未列入插件清单」，不提供「管理」；
- `unknown`：标「安装状态未知」，提供「重试读取本地状态」按钮调用 `controller.refreshInventory()`，不开放安装或「管理」；
- `no-artifact`：标「暂无安装包」，禁用「安装」并以 `aria-describedby` 关联禁用原因；
- 「已安装」视图用户插件：命中 `snapshot.pending.added` 时标「待重启」，否则标「已安装」，提供「移除」进入确认弹窗；
- 「已安装」视图内置／受保护项：标「应用内置」，禁用「移除」并以 `aria-describedby` 关联 `IMMUTABLE_REMOVE_REASON`（同步统一为 `"随应用分发，不能移除"`，满足规格 §5.4 逐字口径与现有 `market.spec.ts` / `market-view.spec.ts` 正则断言）。

四个确认流统一使用 `PluginConfirmDialog`：
- **市场预览确认**：由 `snapshot.preview` 驱动，`children` 渲染 `snapshot.preview.displayName`／`detail.name`、`detail.version`、`formatMarketSize(detail.size)`、`detail.sha256`、「安装后重启生效」及原句「签名用于验证来源与完整性；插件代码仍以当前用户权限运行，请仅安装你信任的插件。」；执行中 `busy={snapshot.operation?.kind === 'market-install'}`，取消调 `controller.closePreview()`，确认调 `controller.confirmMarket()`。
- **本地安装确认**：工具栏点击「从本地安装」在市场页直接打开 `PluginConfirmDialog`（显式 `confirmLabel="安装"`，`busy={snapshot.operation?.kind === 'local-install'}`，区分 `inventoryNotReady = snapshot.inventory.phase !== 'ready'` 与 `opUnknown = snapshot.operationError?.kind === 'local-install' && snapshot.operationError.outcome === 'unknown'`，令 `confirmDisabled={trimmed === '' || inventoryNotReady || opUnknown || busy || snapshot.operation !== null || snapshot.remoteExecuting}`；打开前调用 `controller.clearOperationError('local-install')` 并递增 `pickerSessionRef`）；路径 `<input ref={pathInputRef}>` 置 `disabled={busy}` 且 `onKeyDown` 响应 `Enter` 必须复用完全同源的 `!confirmDisabled` 守卫（绝不在 `inventoryNotReady`/`opUnknown`/`remoteExecuting`/其他写操作在飞时经回车绕过禁用）；「浏览目录…」按钮（`ref={pickButtonRef}`）仅置 `disabled={busy}` 并在 `picking` 期间用 `aria-disabled="true"` ＋点击早退守卫保持可聚焦（取消或失败时焦点留在窗内不落到 `document.body`，同时包住 `pickDirectoryDetailed()` 异常并拒绝在 `pickerSessionRef` 变更后把迟到路径写回）；当 `inventoryNotReady` 时在弹窗内明示说明与动作（`idle`/`loading` 提示 `"正在读取本地插件清单，请稍候…"`；`error` 展示读取失败原因及只读「重试读取本地状态」调 `void controller.refreshInventory()`）；就地展示 `snapshot.operationError`（当 `kind === 'local-install'` 时）：`saved`/`restarting` 关闭弹窗，确定失败（`outcome === 'failed'`）保留输入允许修改重试（仅当 `operationError?.kind === 'local-install' && operationError.outcome === 'failed'` 时修改输入调用 `controller.clearOperationError('local-install')`，不得在用户按键时抹掉 `'unknown'` 提示），`opUnknown` 时保持 `confirmDisabled={true}` 阻止盲目重发并展示只读「刷新本地清单核对」（点击执行 `const refreshed = await controller.refreshInventory();`：若为 `null` 则保留弹窗与报错，若非 `null` 则调 `controller.clearOperationError('local-install')`、置可关闭中性结果通知 `"已刷新本地清单，请核对目标插件是否已列入清单"` 并关闭弹窗，避免永久锁死），用户点「取消」同时递增 `pickerSessionRef`、调 `controller.clearOperationError('local-install')` 并关闭弹窗。
- **移除确认**：点击「移除」先调 `controller.clearOperationError('remove')` 再打开 `PluginConfirmDialog`（`busy={snapshot.operation?.kind === 'remove'}`，令 `inventoryNotReady = snapshot.inventory.phase !== 'ready'` 与 `opUnknown = snapshot.operationError?.kind === 'remove' && snapshot.operationError.target === removeTarget && snapshot.operationError.outcome === 'unknown'`，设 `confirmDisabled={busy || inventoryNotReady || opUnknown || snapshot.operation !== null || snapshot.remoteExecuting}`），展示真实包名及「移除后重启不再加载」；`inventoryNotReady` 时窗内显示加载中或 `inventory.error`＋「重试读取本地状态」；确认调 `controller.remove(name)`；仅当 `snapshot.operationError?.kind === 'remove' && snapshot.operationError.target === removeTarget` 时在弹窗内就地展示错误并保留卡片，`opUnknown` 时保持 `confirmDisabled={true}` 禁用再次确认并提供只读「刷新本地清单核对」（点击执行 `const refreshed = await controller.refreshInventory();`：若为 `null` 则保留弹窗与报错；若非 `null` 则先调 `controller.clearOperationError('remove')`，再判断若 `!refreshed.bundles.includes(removeTarget)` 则关闭弹窗并给出可关闭中性通知 `"经核对，${removeTarget} 已从清单移除，下次启动时不再加载"`，若仍在清单则保持弹窗开放并恢复「移除」按钮可用让用户明确决策）；取消／关闭弹窗时同样调用 `controller.clearOperationError('remove')`（避免被弹窗抑制的旧错误泄漏到页面横幅）。

档案写操作的弹窗重试边界必须直接消费 §3.3 的最终分类：只有写前白名单拒绝才进入上述 `failed` 普通重试分支；`plugin-error`、`internal`、502 `market-unreachable` 和其他写后阶段不明响应全部进入 `unknown`，不得以用户已收到 HTTP 响应为理由恢复普通「安装」／「移除」提交。控制器的自动 inventory 对账只更新清单与卡片，保留 `unknown` 错条供用户核对；弹窗内既有只读刷新按钮仍是重读失败后的手动恢复路径，任何输入修改、关闭再打开或迟到响应都不得把该错误静默改成可重试 `failed`。

**页面级反馈与错误回显（完整覆盖 `notice` / `previewError` / `operationError`）：**
1. **`snapshot.notice`**：不为空时在网格上方展示可关闭提示条（按 `notice.error` 区分 `.banner` / `.banner.error`），关闭调用 `controller.clearNotice()`；
2. **`snapshot.previewError`（`C1`）**：不为空时在网格上方展示可关闭 `ErrorPanel` / 错误横幅（调用 `controller.clearPreviewError()`），沿用 `marketErrors.ts` `'market'` 上下文文案并严守 `canBypass` 语义（校验失败不出现旁路入口）；
3. **`snapshot.operationError`（§6.4 跨卸载恢复）**：只要 `snapshot.operationError !== null` 且当前没有打开对应弹窗承接该错误（即仅排除「本地安装窗开且 `kind === 'local-install'`」或「移除窗开且 `kind === 'remove' && target === removeTarget`」，从而覆盖**市场安装/`restart` 失败／`unknown`** 以及 **本地安装／移除在飞切离市场后再返回时已结束的失败／`unknown`**），在网格上方渲染可关闭错误横幅（含对应错误信息、`controller.clearOperationError()` 关闭按钮；若 `outcome === 'unknown'`，附只读「刷新本地清单」调 `controller.refreshInventory()`，绝不自动重发写请求）。
同时删除共享组件 `MarketSourcePanel.tsx:377–379`（`ErrorPanel` 底部硬编码的 `"旁路：切换到「本地安装」页签..."` 段落），统一由 `marketErrors.ts` 双 surface 正文提供唯一、准确的引导文案。

待重启横幅根据 `snapshot.pending`（`hasRemove` / `hasInstall` / `uncertain`）展示对应诚实文案（仅移除用「已取消重启：插件已从清单移除，下次启动时不再加载」，仅安装用「已取消重启：插件已写入清单，下次启动时生效」，混合或不确定用「变更已保存，重启后生效」），并通过 `resolveRestartAvailability` 渲染「立即重启」（调 `controller.restart()`）或手动退出指引。

**三阶段（`settings × catalog × inventory`）计数与列表渲染矩阵（禁止加载期闪出「可安装 (0)」或假空态）：**
- 令 `settingsPending = settings.phase === 'idle' || settings.phase === 'loading'`，`marketKnownDisabled = settings.phase === 'ready' && settings.value.market.effective !== 'huaanwork-market'`：
  - **「全部」（`all`）**：`settingsPending` → 计数位「加载中…」、网格显示加载提示；`marketKnownDisabled` → 若 `effective === 'disabled'` 显示中性「插件市场未启用」说明块（当 `requested === 'huaanwork-market'` 时同时明确显示「已保存启用华安内网市场，重启后生效」，`M1`）与「前往设置 → 插件」，若 `effective` 为 legacy 值（`'community-market'` / `'dsh-market'`）则标明真实 `effective` 标识（例如「当前生效来源为 `{effective}`（非华安内网市场）」，绝不误报「市场已禁用」），均不显示伪造 `0`；`catalog` `idle`/`loading` → 「加载中…」／加载提示；`catalog` `error` → 「读取失败」／`ErrorPanel`（`catalog.error` + 重试 `controller.refresh()`）；`catalog` `ready` → 真实过滤计数（`inventory` 为 `idle`/`loading` 时卡片标中性「读取本地状态中…」、禁用安装且不闪错误重试；`inventory` 为 `error` 时标「安装状态未知」+「重试读取本地状态」；`inventory` 为 `ready` 时按上述 8 态规则渲染；原始空列表显示「市场暂无插件」，搜索无匹配显示「没有匹配的插件」＋「清空搜索」）。
  - **「可安装」（`installable`）**：`settingsPending` → 「加载中…」／加载提示；`marketKnownDisabled` → 与「全部」同口径渲染对应 `effective` 中性未启用／待生效启用／legacy 说明块（绝不显示 `0` 或「暂无可安装插件」）；`catalog` `idle`/`loading` → 「加载中…」／加载提示；`catalog` `error` → 「读取失败」／`ErrorPanel`；**`inventory` `idle`/`loading` → 「加载中…」／加载提示（不得闪现 `0` 或「暂无可安装插件」）**；**`inventory` `error` → 计数位「读取失败」、网格区显示未知状态与「重试读取本地状态」（调 `controller.refreshInventory()`）**；**仅当 `catalog.phase === 'ready' && inventory.phase === 'ready'` 时**显示过滤后 `available` 数量，空列表显示「暂无可安装插件」，搜索无匹配显示「没有匹配的插件」＋「清空搜索」。
  - **「已安装」（`installed`）**：完全独立于 `settings`/`catalog`，只看 `inventory`：`idle`/`loading` → 「加载中…」／加载提示；`error` → 「读取失败」＋「重试读取本地状态」（`controller.refreshInventory()`）；`ready` → 包含内置项在内的真实过滤总数，原始空列表显示「当前档案暂无插件」，搜索无匹配显示「没有匹配的插件」＋「清空搜索」。

卡片只在 `available` 且存在精确匹配 artifact 时显示「可安装版本」及已知大小；缺 size 时省略大小，`installed` 卡片不拿远端 `latestVersion` 冒充本地版本。`market-view.spec.ts` 中对 Settings 常量的 `vi.mock` 随导入删除一并移除，不留死 mock。`pending.added` 只装饰实际存在的本地项。

删除 `LocalPanel` 与 sources/local tab JSX，删除 `logic/market.ts` 中已废弃的 `MarketTab`/`MARKET_TABS`/`MARKET_TAB_LABELS`/`describeInstalledEmptyMessage` 及过期注释（`:278`）并同步完成 `market.spec.ts` 迁移；删除从 `Settings` 导入 `PLUGIN_CONFIRM`／`PLUGIN_APPLY_FAIL` 的循环依赖。卡片「管理」仅调 `controller.showInstalled()`，工具栏「管理插件」仅调 `onOpenPluginSettings()`。

- [x] **Step 7: 写市场局部 CSS 并生成样式。** 必须将 `.market-grid` 的 `@media (max-width: 900px)` 与 `@media (max-width: 640px)` 规则放在 `styles.css:3944`（`.expert-team-list` 的 `@media` 规则）**之后**，防止命中 `styles-generated.spec.ts:49` 只匹配首个 `@media (max-width: 640px)` 块的正则而破坏专家团测试；同时在 `styles-generated.spec.ts` 新增 `.market-grid` 900px／640px 断点断言以及 `.market-switch:focus-visible` 样式回归断言。注意现有 `.switch` 面向 `<button><span className="knob">` 且 `styles.css:2062` 排除了 `input[type="checkbox"]`，因此为 `<input type="checkbox" role="switch">` 显式新增独立的 `.market-switch` 规则并覆盖 `:focus-visible`：

```css
.market-toolbar-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-left: auto; }
.market-list-bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
.market-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  align-items: stretch;
  align-content: start;
  gap: 12px;
}
.market-card {
  min-width: 0;
  padding: 14px 16px;
  border: 1px solid var(--border);
  border-radius: var(--radius-md);
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.market-card-head { display: flex; flex-wrap: wrap; gap: 10px; align-items: start; }
.market-card-head h3 { margin: 0; font-size: 13.5px; font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
.market-card-status {
  font-size: 11px;
  padding: 2px 6px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border);
  color: var(--text-muted);
  background: var(--bg);
}
.market-card-body { min-width: 0; display: flex; flex-direction: column; gap: 6px; overflow-wrap: anywhere; }
.market-package-name,
.market-card-meta {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
}
.market-card-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-left: auto; }
.plugin-confirm-dialog {
  max-height: min(80vh, 600px);
  overflow-y: auto;
  overflow-wrap: anywhere;
}
.plugin-confirm-dialog .banner {
  border-radius: var(--radius-md);
}
.plugin-confirm-dialog code,
.plugin-confirm-dialog .market-meta {
  word-break: break-all;
}
.settings-panel .market-switch-row,
.market-switch-row { display: flex; flex-direction: row; align-items: center; justify-content: space-between; gap: 12px; }
.settings-panel .market-switch-row label { flex-direction: row; margin: 0; }
.market-switch {
  appearance: none;
  position: relative;
  width: 30px;
  height: 17px;
  border: 1px solid var(--border-strong);
  border-radius: 999px;
  background: var(--sidebar-bg);
  cursor: pointer;
  flex-shrink: 0;
  transition: background 140ms ease-out, border-color 140ms ease-out;
}
.market-switch::before {
  content: "";
  position: absolute;
  top: 1px;
  left: 1px;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--surface);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
  transition: transform 140ms ease-out;
}
.market-switch:checked { background: var(--accent); border-color: transparent; }
.market-switch:checked::before { transform: translateX(13px); }
.market-switch:focus-visible,
.market-tabs .filter-tab:focus-visible,
.market-card .btn:focus-visible,
.market-details summary:focus-visible,
.plugin-confirm-dialog .btn:focus-visible,
.settings-nav button:focus-visible,
.pane-header button:focus-visible {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-soft);
  outline: none;
}
.market-switch:disabled { opacity: 0.5; cursor: default; }
.market-details dl { margin: 8px 0 0; display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 6px 12px; font-size: 12.5px; }
.market-details dd { margin: 0; font-family: var(--font-mono); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
@media (max-width: 900px) {
  .market-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
}
@media (max-width: 640px) {
  .market-grid { grid-template-columns: minmax(0, 1fr); gap: 6px; }
}
```

边框、背景、文字、圆角继续引用现有变量（保留 `styles.css:3447–3454` `.market-version` 以满足 `P3-3`，以及 `.market-state-hint`／`.market-meta`／`.market-error` 等复用项；`.market-provider*`／`.market-source-disabled`（`styles.css:3498–3585`）随 B 部分旧 DOM 与测试迁移完毕后清理）；不改 `.kb-list`／`.expert-team-list`。不使用固定卡片 min-height，不隐藏重要操作。具体共享 btn/page classes 直接复用，不新建主题。

```sh
corepack yarn workspace dsh-plugin-huaanwork gen:styles
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/market.spec.ts tests/client-huaanwork/market-view.spec.ts tests/client-huaanwork/plugin-confirm-dialog.spec.tsx tests/client-huaanwork/styles-generated.spec.ts
```

此时 App 尚未传新 props，全仓 typecheck 预期仍红；typecheck 与组合绿测统一在 Step 15 运行，不在 A 中途声称全绿。

- [x] **Step 8: 核对 A 部分交付后继续 B，不单独提交。** 生产 App props 与 plugins 分类须在 B 一并接通；浏览器真实布局与原生验收在 Task 5/6，此时不得称完整 UI 验收通过。

### B. 设置插件模块与 App 导航接线

**Files:** 修改 `Settings.tsx:13/228–241/385–434/436/734/1014`、`MarketSourcePanel.tsx`、`App.tsx:27/702/2738/3737/4819/5124/5750`、`logic/marketErrors.ts`、市场局部 CSS 与生成物；测试 `settings.spec.ts`、`settings-quality.spec.ts`（更新导航长度断言 5 → 6）、`market-source-panel.spec.ts`、`marketErrors.spec.ts`、`appWiring.spec.ts`。

**Interfaces:** `SettingsSection` 加 `plugins`。Settings 增加必需 `pluginMarket: { snapshot: PluginMarketSnapshot; controller: PluginMarketController }` 与 `onOpenPluginMarket: () => void`。`MarketSourcePanel` 接收 `{ snapshot: PluginMarketSnapshot; controller: PluginMarketController; onConfirmingChange?: (open: boolean) => void }`，不自己发起另一套 provider 请求。App 是 controller 的唯一 owner。

- [x] **Step 9: 先写分类与禁止重复清单红测。** 同时更新 `settings.spec.ts` 的 `settingsProps` 与 `settings-quality.spec.ts` 的 `mountSettings` 工装以传入最小真实 `pluginMarket`（`snapshot` + `controller`）和 `onOpenPluginMarket`（原其他 props 不变），并将 `settings-quality.spec.ts:117` 的 `expect(navButtons).toHaveLength(5)` 同步更新为 `6`。

```ts
expect([...view.querySelectorAll('.settings-nav button')].map(node => node.textContent))
  .toEqual(['账户', '外观', '模型', '插件', '质检', '权限']);
expect(view.textContent).toContain('管理插件市场的开关与来源');
expect(view.textContent).toContain('前往插件市场');
expect(view.textContent).not.toContain('已安装插件');
expect(view.textContent).not.toContain('从本地安装');
expect(view.querySelector('[role="switch"]')).not.toBeNull();
// 切到模型分类断言已删除旧「本地安装」页签残余提示（Settings.tsx:1014-1017）
expect(modelPaneText).not.toContain('本地安装');
```

上述按钮 `textContent` 断言依赖 Step 12 同步去除导航装饰 SVG 内的重复 `<title>`；以按钮顺序与可访问名称作主要断言，不为通过测试添加仅测试使用的生产标识。

- [x] **Step 10: 写来源状态与确认流红测。** 对下表逐项渲染实际组件、触发确认，并断言 API 调用／UI；旧 data-market-provider 单选结构与虚线占位源码断言不再保留。本步同步完成两份测件升级，保证 Step 15 所有受影响客户端测试与 `typecheck` 同任务全绿：① 更新 `market-source-panel.spec.ts:31–84`（`mountSourcePanel()` 构造传入真实 `PluginMarketController`（调 `setVisible(false, true)`）并驱动 stubbed `PluginMarketApi` / `marketApi.ts`，保留 `:147–172` 对真组件的测试），迁移 `:106–119,141` 及由 `market-view.spec.ts:509–677,1618–1684` 迁入的 `D10`/`M6`/`P3-2`（`.plugin-confirm-dialog .banner` 使用 `var(--radius-md)`）；② 更新 `marketErrors.spec.ts:38–45`（`unreachable`）与 `:59–73`（`not-registered`，含 `doesNotMatch(/→/)`）验证双 surface `'market'`/`'settings'` 文案。

| requested / effective 或错误 | 展示／动作 |
| --- | --- |
| disabled / disabled | switch 关闭、市场未启用；不读华安 state；字段未启用暂不可读。 |
| huaanwork-market / disabled | switch 开启、选择已保存重启后生效；不声称运行或验签成功。 |
| disabled / huaanwork-market | switch 关闭，显示当前仍运行、重启后停用；允许读取当前来源事实。 |
| huaanwork-market / huaanwork-market | 读取 state；ready 只写“信任锚已配置”，不写“当前目录已验签”。 |
| settings 加载／失败 | 不呈现假开关状态；失败可重试。 |
| effective huaanwork-market，state 404 | 异常读取失败，不变成中性未启用。 |
| legacy provider | 显示真实 provider 标识，switch 不冒充开启；启用／停用均先确认。 |
| 保存失败 | requested 不变，确认框可重试。 |
| 保存成功但重启取消／失败 | requested 更新，effective 保持，提示已保存与手动重启。 |

- [x] **Step 11: 跑红测。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/settings-quality.spec.ts tests/client-huaanwork/market-source-panel.spec.ts tests/client-huaanwork/marketErrors.spec.ts
```

- [x] **Step 12: 实现来源模块，清理 Settings/ErrorPanel 旧逻辑与 Escape 监听，不增加配置能力。** `Settings.tsx:385-434` 中 6 个装饰性导航 SVG 图标（含新增插件图标）均设 `aria-hidden="true"` 并移除重复 `<title>`（按钮已有明确可见标签，同时避免读屏双读）。删除 `Settings.tsx:1014–1017`（`section === "model"` 末尾旧的 `<h3>插件</h3><p className="hint">...「本地安装」页签...</p>`）。删除 `MarketSourcePanel.tsx:377–379`（`ErrorPanel` 底部旧 `"旁路：切换到「本地安装」页签..."`）以及 `MarketSourcePanel.tsx:139–149,293–298` 的旧 `window` Escape 监听和内联 `onKeyDown`（统一交由 `PluginConfirmDialog` 的 `useModalLayer` 管理）。

`MarketSourcePanel` 通过 `onConfirmingChange?.(confirming !== null)` 向 `Settings` 上报确认框开闭状态；在面板顶部按需渲染可关闭的 `snapshot.notice`（关闭调 `controller.clearNotice()`）以及弹窗关闭态下的 `snapshot.operationError`（当 `kind === 'source' || kind === 'restart'` 且 `confirming === null` 时渲染，关闭调 `controller.clearOperationError()`）。`settings.phase === 'idle' | 'loading'` 时渲染加载态（不呈现假开关状态）；`settings.phase === 'error'` 时展示读取失败并提供重试（调 `controller.refreshSettings()`）；仅 `settings.phase === 'ready'` 时按 `requested`/`effective` 渲染开关控制块。**`marketState` 块严格对齐 `shouldProbeMarketRemote`（覆盖 `C10`/`A20`，`I1`）**：只要 `settings.phase === 'error' || (settings.phase === 'ready' && settings.value.market.effective === 'huaanwork-market')`，均渲染 `marketState` 块（`idle`/`loading` 显示读取来源状态中，`ready` 显示「信任锚已配置／未配置」及 `<details>` 只读字段，`error` 展示已按 `'settings'` 上下文格式化的 `marketState.error` 且重试按钮严格调用 **`controller.refreshMarketState()`**）；仅当 `settings.phase === 'ready' && settings.value.market.effective !== 'huaanwork-market'` 时折叠为中性未启用／legacy 来源状态提示。

确认弹窗复用 `PluginConfirmDialog`（`busy={snapshot.operation?.kind === 'source'}`，传入 `fallbackFocusRef={switchRef}` 说明：`fallbackFocusRef={switchRef}` 保障**独立挂载 `MarketSourcePanel` 测试**在停用 legacy 来源并移除次按钮时焦点回到 `switchRef`；而在 `<Settings>` 内嵌打开时，`useModalLayer` 的父层栈清理 `[ui-primitives/lib/index.js:3822]` 会同步把焦点交回 `.settings-overlay`，`I3`/`I4`）。switch 点击或点击「停用当前来源」前先调 `controller.clearOperationError('source')` 再设 local confirming target（并清空上一条确认框错误），确认才调 `await controller.selectMarket(confirming)`：
- 若 `outcome === 'restarting'` 或 `outcome === 'saved' && !result.error` 则关闭确认框（反馈已写入 `snapshot.notice`，当 `result.restartRequired === false` 时提示「选择已保存，与当前生效来源一致，无需重启」）；
- 若 `outcome === 'failed'` 则保留确认框、保持确认按钮可重试，并就地展示 `result.error`；
- 若 `outcome === 'unknown'` 则保留确认框、**禁用再次提交（`confirmDisabled={true}`，禁止盲目重发 `selectMarket`）**、就地展示 `result.error` 与只读「刷新设置状态」按钮（调 `if ((await controller.refreshSettings()) !== null)` 后再调用 `controller.clearOperationError('source')` 并关闭确认框让面板反映当前真值；若返回 `null` 说明刷新仍失败，就地保留确认框与报错）；
- 若 `outcome === 'saved'` 且 `result.error`（重启拒绝/失败）则关闭确认框，同时已在控制器写入 `snapshot.operationError`（`kind: 'restart'`）展示已保存＋重启失败原因与手动退出重开指引；
- 用户通过取消／Escape 关闭确认框时同步调用 `controller.clearOperationError('source')`（防止弹窗内失败／`unknown` 提示泄漏到面板顶部的 `operationError` 横幅）。
details 默认 closed；保存前说明分别为“启用后重启加载企业内网市场”和“关闭后不加载市场，仍可管理与安装本地插件”。确认按钮「保存并重启」，取消「取消」。展示保存和运行的差异时，不把 selectMarket 的 accepted 当成已重启。

```tsx
<div className="market-switch-row">
  <label htmlFor={switchId}>启用内网插件市场</label>
  <input ref={switchRef} id={switchId} type="checkbox" role="switch" className="market-switch"
    checked={requested === 'huaanwork-market'} disabled={busy}
    onChange={() => {
      controller.clearOperationError('source');
      setConfirming(requested === 'huaanwork-market' ? 'disabled' : 'huaanwork-market');
    }} />
</div>
<details className="market-details">
  <summary tabIndex={0}>查看来源与校验信息</summary>
  <dl>{sourceFields}</dl>
</details>
```

`<summary tabIndex={0}>` 确保纳入 `useModalLayer` 的焦点循环队列（`ui-primitives/lib/index.js:3765` 原 `focusable` 选择器未包含 `<summary>`），同时保持「前往插件市场」`<button>` 位于 `<details>` 之后。`sourceFields` 仅由当前 ready 的 state 生成；无数据时用未启用／不可读取文字，不塞默认地址。legacy requested 值旁提供「停用当前来源」次动作，设置 confirming=disabled；它只取消当前选择，不添加来源列表、地址编辑或其他 provider 选项。在设置「插件」页对「立即重启」横幅做合并展示（同页最多出现一条待重启横幅）：当 `requested !== effective` 时渲染 `[data-testid="restart-pending-banner"]` 并严格走 `controller.restart('desktop-route')`（命中 `market-source-panel.spec.ts:165–170`；若此时 `snapshot.pending.saved` 也为真，则在同横幅内并列说明来源变更与插件增删均需重启后生效）；仅当 `requested === effective && snapshot.pending.saved` 时展示插件待重启横幅并走 `controller.restart()`。

`Settings.tsx:734` 的 `<div className="settings-overlay" role="dialog" aria-label="设置">` 已有 `role="dialog"`：直接在其上挂 `ref={dialogRef}` 并补齐 `aria-modal="true"` 与 `tabIndex={-1}` 以接入 `useModalLayer(dialogRef, true, closeSettings)`（不在内层 `.settings-panel` 重复加第二个 `role="dialog"`）。计算 `const sourceLocked = sourceConfirming || pluginMarket.snapshot.operation?.kind === 'source' || pluginMarket.snapshot.operation?.kind === 'restart'`：`sourceLocked` 为真时，`closeSettings` 拒绝关闭、「关闭」按钮禁用、左侧分类切换按钮禁用、「前往插件市场」按钮禁用，防止切换来源或点击待重启条触发 `restart('desktop-route')` 原生确认期间通过卸载父层伪装成取消（`M3`）。普通已保存状态可关闭。其他分类现有保存语义保持不变，不重构其业务。

- [x] **Step 13: 接入 App 唯一控制器和两个不同管理入口。** 两个可见性标志均须门控 `authPhase === 'logged-in'`，防止在市场页登出（`logout()` 不重置 `view`）后仍维持 `marketVisible=true` 并继续后台轮询：

```tsx
const authed = authPhase === 'logged-in';
const pluginMarket = usePluginMarket({
  marketVisible: authed && view === 'market',
  settingsVisible: authed && settingsOpen && settingsSection === 'plugins',
});

function openPluginMarketFromSettings() {
  if (view !== 'market') {
    if (!requestViewChange('market')) return;
    pluginMarket.controller.resetBrowse();
  }
  setSettingsOpen(false);
  void refreshModelLabel();
}
```

MarketView 传 `onOpenPluginSettings={() => openSettings('plugins')}`；Settings 传 pluginMarket 和 onOpenPluginMarket。原本就在市场时不 resetBrowse；其他页面进入时 all＋空搜索。requestViewChange 拒绝专家团离开时保留设置弹层，不绕过草稿保护（注意：若设置是从会话视图内触发器如 `⌘,` 打开，之后点击「前往插件市场」卸载了原会话触发器，`useModalLayer` 因 `previous.isConnected === false` 会把焦点中性留回 `document.body`，属正常行为，测试不额外强迫断言聚焦 `<MarketView>` 内某个控件）。侧栏首次市场打开仍为 all；设置右上关闭保留原 view、原标签搜索，不触发安装。同步在 `App.tsx:3156–3174` 全局快捷键监听（`⌘B`/`⌘K`/`⌘,`）中补一行 `if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;` 模态守卫，防止打开设置或插件确认框期间快捷键穿透切换侧栏、新建任务或重设设置焦点（确认既有键盘测试不退化）。

- [x] **Step 14: 清理上下文文案、双 surface 呈现、旧注释与旧导入。** 显式删除 `Settings.tsx:8-11` 的 `PLUGIN_CONFIRM` 与 `PLUGIN_APPLY_FAIL`、删除 `Settings.tsx:1014–1017` 的旧模型页提示、删除 `MarketSourcePanel.tsx:377–379` 的旧 `ErrorPanel` 旁路段落，同步移除 `App.tsx:27` 对 `PLUGIN_APPLY_FAIL` 的导入，并将 `App.tsx:2738` 的启动前宿主异常退出横幅替换为 `App.tsx` 本地准确文案（如 `"启动失败：请检查插件或配置后重启应用"`，不保留 `"禁用后装插件并重启"`）。同步清理 `MarketView.tsx:50,124`、`MarketSourcePanel.tsx:60`（以及 `:9–32` 历史注释若涉及旧页签说明）、`logic/market.ts:278` 与 `marketErrors.ts:10,18,20,83` 中指向旧「来源」／「本地安装」页签的过期注释。

`marketErrors.ts` 导出 `MarketErrorSurface = 'market' | 'settings'`，为 `marketErrorPresentation(kind, surface = 'market')` 与 `presentMarketError(error, surface = 'market')` 提供双页面上下文（校验 fail-closed `verification`/`sha256`/`install-gate` 在两侧均保持 `canBypass = false` 与原固定正文）：
- `not-registered`：
  - `'market'`：`title: "市场接口暂不可用"`，`body: "市场接口暂不可用，请前往「设置 → 插件」检查市场开关，或稍后重试。"`，`canBypass: false`；
  - `'settings'`：`title: "市场接口暂不可用"`，`body: "市场接口暂不可用，请核对当前市场开关状态、点击重试，或联系管理员检查部署配置。"`，`canBypass: false`（不在设置内自指 `"前往设置 → 插件"`）。
- `unreachable`：
  - `'market'`：`title: "内网市场不可达"`，`body: "无法连接内网市场服务（宕机或网络不可达），远程安装暂不可用。可稍后重试，或点击工具栏「从本地安装」安装本地目录或 .tgz 插件（不经签名与 sha256 校验，风险披露见确认框）。"`，`canBypass: true`；
  - `'settings'`：`title: "内网市场不可达"`，`body: "无法连接内网市场服务（宕机或网络不可达），来源与校验信息暂不可读取。请稍后重试，或前往插件市场使用「从本地安装」。"`，`canBypass: true`。
只有 settings 已确认禁用才显示中性未启用块。同步更新 `marketErrors.spec.ts` 验证双 surface 文案及无旧页签提示。

```ts
expect(presentMarketError(Object.assign(new Error('bad signature'), {
  code: 'market-verification-failed',
})).canBypass).toBe(false);
```

源码检索范围覆盖本轮受影响插件 UI／logic 文件（`Settings.tsx` 模型与插件段、`MarketView.tsx`、`MarketSourcePanel.tsx`、`PluginConfirmDialog.tsx`、`logic/market.ts`、`logic/marketErrors.ts` 及 `App.tsx:2738` 插件失败提示），使用正则 `(「?来源」?|「?本地安装」?)页签|sidecar|禁用后装插件并重启` 检查（含中文直角引号变体；仅排除 `Settings.tsx:555` 自动化无关注释及 `App.tsx` 既有内部事件识别符 `sidecar/status` 与会话题）。

- [x] **Step 15: 跑分类／API／样式回归与全任务 typecheck。**

```sh
corepack yarn workspace dsh-plugin-huaanwork gen:styles
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/settings-quality.spec.ts tests/client-huaanwork/market-source-panel.spec.ts tests/client-huaanwork/marketErrors.spec.ts tests/client-huaanwork/appWiring.spec.ts tests/client-desktop-settings.spec.ts tests/client-huaanwork/styles-generated.spec.ts
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork typecheck
```

- [x] **Step 16: 审查并记录提交点。** 统一审查 A／B 两部分；建议主题 `feat(market): consolidate management and move source controls to settings`。

## Task 5: 组合行为、浏览器布局与回归闭环

**Files:** 新建 `tests/client-huaanwork/plugin-market-flow.spec.tsx`；修改相关现有测试的旧布局断言，不改安全反例；必要的修复只落 Tasks 1–4 的文件。`appWiring.spec.ts` 只作接线补证，不能作为主行为证据。

**Interfaces:** 消费真实 MarketView、MarketSourcePanel、Settings、同一 PluginMarketController；浏览器和真实应用分别验证实际 App 的 requestViewChange／openSettings 接线。

- [x] **Step 1: 建立最小真实组合 harness。** 复用实际三个组件，不复制它们的业务逻辑；可在测试内维护 view/settingsOpen/settingsSection，其回调严格按 Task 4 接线。点击按钮驱动状态，不能只直接调用 controller 验证导航。

```tsx
const [view, setView] = useState<'main' | 'market'>('market');
const [settingsOpen, setSettingsOpen] = useState(false);
const [section, setSection] = useState<SettingsSection>('account');
const snapshot = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
const goToMarket = () => {
  if (view !== 'market') controller.resetBrowse();
  setView('market');
  setSettingsOpen(false);
};
```

harness 中 Settings 的主题／账户／密码 props 用现有 settings.spec.ts 的合法 fixture；函数内完整声明，不从其他 spec import。生产 App 的专家团拒绝离开路径另以真实 App／浏览器覆盖，不能宣称此简化 harness 已验证它。

- [x] **Step 2: 新组合用例逐个红绿。**

| 场景 | 断言 |
| --- | --- |
| 市场输入搜索→工具栏管理→关闭设置 | 标签和搜索保留，既未导航又未写入。 |
| 市场项管理 | 切 installed＋清搜索，不打开设置。 |
| 其他页设置→前往市场 | 默认 all＋空搜索；真实 App 拒绝离开专家团时不强切。 |
| 本地安装飞行中卸载市场，操作在后台结束后返回 | 新条目来自重读；saved／pending 恢复，API 调用一次。 |
| 移除取消重启→离开返回 | 卡片不复活，横幅仍说明重启不再加载。 |
| settings source 确认→Escape | 只关闭最上层；父 Settings 保留；saving 时不关闭。 |
| 同一 App 两次卸载／重挂市场 | 不产生第二个 controller、重复轮询或自动写入。 |
| 本地清单坏、目录正常 | all 显示真实介绍项和未知，installable 不显示可信零，installed 显示读失败。 |
| 请求乱序、scope 切换后旧写结算 | 当前界面不被旧清单／旧 notice／旧跳转覆盖。 |

- [x] **Step 3: 核对已迁旧测试映射并补充缺失回归，保留全部仍有价值的行为钉。** Task 4 Step 1–3/6 与 Step 10/14 已完成编译与行为断点迁移；本步核对并补齐全部 8 类旧断言到新用例的 1:1 映射清单（列出被替代断言与新用例对应表，不能以整段删旧 suite 代替迁移；将保护名单、读失败非空态、取消零调用、忙态、重启失败、网络错误分类逐项核验无遗漏）：① `market-view.spec.ts:679-684`（P23 `--error-border` 检查）保留；② `market-view.spec.ts:1695-1717`（P3-3 `.market-state-hint`/`.market-version`、P3-4 `.market-provider-option:focus-visible`）随新 DOM 迁至 `.market-switch:focus-visible` 及新增焦点环样式钉；③ `market-source-panel.spec.ts:141` 与 `market-view.spec.ts:1263` 旧的 `window.dispatchEvent(Escape)` 随 `useModalLayer` 迁为 `document.dispatchEvent(Escape)`；④ `market.spec.ts:18–19,91–99`（旧五标签 `MARKET_TABS`/`MARKET_TAB_LABELS` 断言）迁至三标签 `MarketBrowseTab`；⑤ `market.spec.ts:156-177`（旧 `describeInstalledEmptyMessage` 「请到『本地安装』页签」断言）迁至 §5.3 新空态文案「当前档案暂无插件」及加载/读取失败口径；⑥ `marketErrors.spec.ts:38–45,59–73`（旧 `unreachable`/`not-registered` 中「本地安装页签」「来源页签」与 `doesNotMatch(/→/)` 断言）迁至 `'market'`/`'settings'` 双 surface 断言（验证市场错误可指向「设置 → 插件」与工具栏「从本地安装」，而设置错误不自指「设置 → 插件」）；⑦ `market-source-panel.spec.ts:31–84,106–119`（`mountSourcePanel()` 改接 `PluginMarketController`＋stubbed `PluginMarketApi`，旧源码正则断言 `"当前版本仅支持内网单一受信任源"` 与 `<div className="market-source-disabled" aria-disabled="true">`）迁至 §7.2 文案 `"当前仅支持企业统一配置的单一受信任源。"` 与实际开关／详情渲染断言；⑧ `market-view.spec.ts` 完整改造片区（`:127–146,276–288,353–366,440–452,483–495,1168–1180` 目录夹具补 `revision`/`artifacts` 并去 `installable`/`installations` 路由；`:215–257` `D13`；`:458–506` `P27`；`:509–677` `D10`/`M6` 与 `:1618–1684` `P3-2` `.plugin-confirm-dialog .banner` 迁入 `market-source-panel.spec.ts`；`:711–838` `P24`/`D11`/`aria-labelledby`；`:888–899,1023–1180,1263–1329,1426–1449,1520–1617,1736` 中 `:1126–1130` 卡片「移除」经 `PluginConfirmDialog` 二次确认、`:1523–1577` `P2-3 removeInFlight` 双击确认框「移除」按钮、`:1426–1435` `removeButtonFor` 从 `.market-item`/`.recent-title` 迁 `.market-card` + `h3`/`.market-package-name`，以及旧「本地安装」／「来源」tab 点击迁工具栏与 `Settings`）。测试变少时必须补齐映射说明后全量运行：

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/client-huaanwork/plugin-market-flow.spec.tsx tests/client-huaanwork/market-view.spec.ts tests/client-huaanwork/market-source-panel.spec.ts tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/settings-quality.spec.ts tests/client-huaanwork/plugin-market-controller.spec.ts tests/client-huaanwork/plugin-confirm-dialog.spec.tsx
```

- [x] **Step 4: 启动明确标注 MOCK 的浏览器开发预览。** 不直接运行 `vite.client.config.ts` 期待得到 App 页面：它是 Loader library 构建配置，不是独立开发页面。临时预览根放仓外，单独 HTML 挂真实组件／真实 CSS，Vite alias 指向当前任务树，RPC 仅使用本轮测试夹具；使用内置 Browser 技能操作。临时 harness 不进入产品入口、不含真实凭据。

浏览器至少测 1280、1000、901、900、641、640 与更窄可用宽度，浅色／深色各一轮；量 grid 列数、scrollWidth/clientWidth、按钮 bounding box 和同排等高。保留截图及 DOM／尺寸 receipt，标 MOCK-UI，不把它当 Electron 真实安装。

```js
const widths = [1280, 1000, 901, 900, 641, 640];
const expectedColumns = width => width > 900 ? 3 : width > 640 ? 2 : 1;
```

使用浏览器实际 viewport 尺寸与 `getComputedStyle(grid).gridTemplateColumns` 对照 expectedColumns；每个宽度检查长包名、1000 字符 summary、5000 字符 description 数据、多个分类、错误文案和两个工具栏动作。对专家团与知识库使用实际页面或独立真实组件预览检查既有三列规则未被市场选择器改变。Console／network 错误按预期故障注入和非预期回归分开记录。

- [x] **Step 5: 进行实现终审与反证。** 重点检查真实 handler、字段真实性、跨页单飞、modal layer 只有一套、scope 识别不依赖短断、无 URL／签名绕过、没有新增源编辑。修复后重跑受影响 suite；测试输出与源码变更时间对应。

- [x] **Step 6: 审查并记录提交点。** 建议主题 `test(market): cover navigation and async management flows`；真实应用尚未跑完时状态保持待验收。

## Task 6: 完整门禁、真实应用验收与文档闭环

**Files:** 执行时创建 `docs/evidence/plugin-market-settings/acceptance.md` 与必要经审查截图／结果文件；按真实处置更新本计划复选框、规格 §12 的验证现状、原评审报告追加处置说明、`AGENTS.md` 对应市场 UI 债务。只修改本轮实际关闭的条目，不把 Windows／原生 BLOCKED 代填 PASS。

**Interfaces:** 消费 Tasks 1–5 的当前最终源码、构建产物和 A01–A28；产出逐平台、逐场景证据与可复核命令记录。

- [x] **Step 1: 运行最终定向回归和真实服务集成。**

```sh
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/plugins-host.spec.ts tests/huaanwork-host/routes.spec.ts tests/huaanwork-host/route-contract.spec.ts tests/huaanwork-host/market-routes.spec.ts tests/huaanwork-host/market-install.spec.ts tests/client-huaanwork/market.spec.ts tests/client-huaanwork/marketErrors.spec.ts tests/client-huaanwork/plugin-market-controller.spec.ts tests/client-huaanwork/market-view.spec.ts tests/client-huaanwork/market-source-panel.spec.ts tests/client-huaanwork/plugin-confirm-dialog.spec.tsx tests/client-huaanwork/plugin-market-flow.spec.tsx tests/client-huaanwork/settings.spec.ts tests/client-huaanwork/settings-quality.spec.ts tests/client-huaanwork/appWiring.spec.ts tests/client-huaanwork/styles-generated.spec.ts
env -u ELECTRON_RUN_AS_NODE MARKET_SMOKE_LIVE=1 corepack yarn workspace dsh-plugin-huaanwork test tests/huaanwork-host/market-smoke-live.spec.ts
```

live smoke 使用真实市场 server／签名／pnpm，但没有 Electron UI，登记为 REAL-SERVICE，不代替 A28。该既有脚本的端口范围可能冲突，失败先诊断并停掉自己拥有的服务，不杀陌生进程、不循环重试掩盖原因。

- [x] **Step 2: 无 GUI 实例运行时执行根完整门禁。** 不接 tail／tee 管道采信末命令退出码；日志落盘并记录原命令退出码。以下示例先验证父目录，再创建本任务专用日志目录：

```sh
ls /tmp
LOG_DIR="$(mktemp -d /tmp/huaanwork-plugin-market-gate.XXXXXX)"
env -u ELECTRON_RUN_AS_NODE corepack yarn check > "$LOG_DIR/check.log" 2>&1
CHECK_EXIT=$?
printf 'CHECK_EXIT=%s\n' "$CHECK_EXIT" >> "$LOG_DIR/check.log"
printf 'LOG_DIR=%s CHECK_EXIT=%s\n' "$LOG_DIR" "$CHECK_EXIT"
exit "$CHECK_EXIT"
```

记录是否包含 typecheck、workspace tests、verify:loader/profile/host/aa/licenses/operations 等实际腿；不把 root check 的提交区间 whitespace 当成对未跟踪文档的验证。对本轮未跟踪计划、规格、证据另检查尾空白／本地链接；获得提交授权并提交后再检查提交区间，不设置 BASE_SHA=HEAD 绕过。

- [x] **Step 3: 显式启动隔离的最新源码应用，不污染生产数据。** 先确认当前任务树产物、无冲突实例（单实例锁会让重复启动只唤醒旧窗口）。已核实 `src/bin.ts` 的 `parseDesktopCliRequest` 只接受 folder／export-diagnostics／help／version，**不接受 `--user-data-dir`**，因此不能经 `yarn dev` 传隔离参数；root dev 还会刷新 market／AA，同样不使用。正确路径是 workspace build＋prepare:electron-native 后直接以 Electron 启动 `lib/main.js`：

```sh
ls /tmp
ACCEPT_ROOT="$(mktemp -d /tmp/huaanwork-plugin-market-ui.XXXXXX)"
mkdir -p "$ACCEPT_ROOT/home" "$ACCEPT_ROOT/user-data"
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build
env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork prepare:electron-native
env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS DSH_HOME="$ACCEPT_ROOT/home" \
  ./dsh-plugin-huaanwork/node_modules/.bin/electron dsh-plugin-huaanwork/lib/main.js \
  --user-data-dir="$ACCEPT_ROOT/user-data"
```

记录真实 executable／argv／DSH_HOME／userData（macOS 上记录隔离路径前同时用 `realpath` 规范化 `/tmp` → `/private/tmp`）与构建产物时间，证明跑的是当前任务树；首启原生模块重建可能数分钟并访问 electronjs.org，属正常过程。应用首启可能需要正常初始化／登录，使用隔离测试账户，不复制或打印生产密钥。此步骤只改验收启动命令，不改生产启动逻辑。

- [x] **Step 4: 真实 local 安装／移除／原生重启闭环。**（注：macOS 核心闭环已以 `REAL` 通过，见 `acceptance.md` §3；「浏览目录…」实证触发 `osascript` `NSOpenPanel`，但无 Accessibility 下未自动点选面板路径，记 `PARTIAL`；Windows 见 Step 6。） 在仓外创建无依赖、无脚本、明确测试身份的合法 dsh.bundle 目录和 .tgz；可以复用 market-pnpm-fixture 的真实打包形态，但不得安装不明第三方包。先在测试 profile 验证 fixture 可加载，再用于 GUI。记录：原生浏览选目录只回填→取消确认零写入→安装后取消重启→离开返回→真实清单和横幅→立即重启→重新读取→移除确认取消／接受→取消重启卡片已移出→再次重启不再加载。

用 package.json 前后字节／bundles、实际显示、原生确认结果、进程退出／新启动分别作证据，不能只看通知文案。重启失败注入留在测试能力 seam，明确标 MOCK；正常原生确认必须 REAL。只结束自己创建的实例与清理自己的临时数据；保留已有用户应用和三张历史 PNG 的状态。

- [x] **Step 5: 真实市场与设置流。**（注：macOS 禁用/开关/取消重启/真实重启/不可达引导/`PINS_AT_RELEASE` 只读指纹/深色/键盘已以 `REAL` 通过；生产部署签名源正向在线安装因环境不可达与私钥出仓仍 `BLOCKED`。） 当前 `PINS_AT_RELEASE` 已配置实际公钥，不能把源码注释中的空默认误认为发布槽为空。正向真实市场安装需要部署方提供与现有公钥匹配的清单／制品及可达环境；缺此环境标 BLOCKED，不能把 throwaway 私钥或测试 pins 写进产品，也不能新增环境公钥旁路。已有测试签名 server 可供 handler 集成测试，不自动成为生产信任根。

真实应用至少执行：disabled 状态本地管理、启用保存且取消重启、重启后有效来源、只读展开、关闭保存、网络不可达与恢复、切标签／打开关闭设置、两个管理入口、深色主题、键盘与焦点。具备真实受信源时补 A03/A04/A09 正向与安装结果；签名／SHA／预检失败以受控测试环境提供，记录是否 REAL-SERVICE 或 MOCK-UI，不混标。

- [ ] **Step 6: Windows 独立执行相同本地目录／.tgz／移除／重启／布局流程。**（**BLOCKED**：当前无 Windows 桌面主机，未执行且不以 macOS 或 Windows CI 替代。） `env -u` 命令为 macOS／POSIX 写法，Windows 用 PowerShell 清除对应进程环境后调用 Corepack，不照抄 POSIX 命令报成功。没有 Windows 桌面时逐项 BLOCKED；普通 Windows CI 不能代替窗口、路径选择和文件锁证据。已知别的里程碑 waiver 不自动授权本轮豁免。

- [x] **Step 7: 回填证据、残余项与复审。** acceptance.md 每项写源码 SHA／未提交 diff 指纹、平台、执行时间、步骤、观察值、证据路径、状态、未覆盖边界；截图先检查账户／目录／地址敏感信息。日志不含 token／私钥，私有临时 profile 不入库。原评审追加校准后处置，不覆盖首轮历史；规格 §12 只更新真实已执行结果。

若真实验收修过代码，重跑相关定向测试，再在 GUI 退出后重跑完整 check；最后文档修订至少重新检查工作树与提交区间 whitespace 范围。按实际证据决定是否关闭 AGENTS 市场 UI 残余，不把未执行原生项目关闭。

- [x] **Step 8: 最终独立审查与提交授权检查。**（全量差异自查、链接与空白卫生已通过；当前保留工作区改动，等待用户明确授权后执行收尾提交。） 审查必须覆盖完整差异而非只看最后补丁；按校准严重度处置，实测反证不可达推论。建议收尾主题 `docs(market): record redesign verification and remaining platform gates`。提交、推送、PR、合并均另获授权；完整 headless PASS 不自动授权带 BLOCKED 合并。

## 4. A01–A28 全量映射与最终验收状态（2026-12-11）

详细实测过程、日志与截图见[验收证据报告](../../evidence/plugin-market-settings/acceptance.md)。本表按最高实证层级如实登记 `UNIT-ONLY`／`MOCK-UI`／`REAL-SERVICE`／`REAL (macOS)`／`PARTIAL`／`BLOCKED`；未获 Windows 桌面与生产签名源环境时绝不将未测项虚填为全平台 PASS。

| ID | 实施任务 | 自动证据 | 浏览器／真实应用证据 | 当前状态 |
| --- | --- | --- | --- | --- |
| A01 | 2/4 | `market-view.spec.ts` / `plugin-market-flow.spec.tsx` | `MOCK-UI` + `REAL (macOS)` 侧栏与工具栏实测；Windows 未测 | PARTIAL |
| A02 | 4/5 | `plugin-market-flow.spec.tsx` / `appWiring.spec.ts` | `REAL (macOS)` 两入口实测 + `UNIT-ONLY` 卡片管理清搜索 | PARTIAL |
| A03 | 2/4 | `market-routes.spec.ts` / `market.spec.ts` / `REAL-SERVICE` | `MOCK-UI` 覆盖多版本与无制品卡片；**生产 `PINS_AT_RELEASE` 在线正源 `BLOCKED`** | PARTIAL |
| A04 | 2/3/4 | `market.spec.ts` / `market-view.spec.ts` / `REAL-SERVICE` | `MOCK-UI` 退场交互 + `REAL-SERVICE`；Electron 正向远程安装因签名源 `BLOCKED` | PARTIAL |
| A05 | 1/2/4 | `plugins-host.spec.ts` / `market.spec.ts` / `market-view.spec.ts` | `REAL (macOS)` 内置与本地清单统一网格；远端下架混排由 `MOCK-UI` 覆盖 | PARTIAL |
| A06 | 1/4 | `plugins-host.spec.ts` / `market-view.spec.ts` | `REAL (macOS)` 内置移除禁用与 `aria-describedby` 可读；Windows 未测 | PARTIAL |
| A07 | 2/4 | `market.spec.ts` / `market-view.spec.ts` / `plugin-market-flow.spec.tsx` | `REAL (macOS)` + `MOCK-UI` 搜索、计数与三类空态通过 | PARTIAL |
| A08 | 2/4/5 | `market.spec.ts` / `market-view.spec.ts` | `MOCK-UI` 1000/5000 长文本全视口无溢出；生产签名远端目录 `BLOCKED` | PARTIAL |
| A09 | 2/3/4 | `plugin-market-controller.spec.ts` / `market-view.spec.ts` / `REAL-SERVICE` | `REAL-SERVICE` 离线签名预览安装通过；Electron 在线安装因签名源 `BLOCKED` | PARTIAL |
| A10 | 1/3/4/6 | `plugins-host.spec.ts` / `routes.spec.ts` / `market-view.spec.ts` | `REAL (macOS)` dir/`.tgz` 安装、原生重启取消/确认与新 `PID` 持久化；macOS `NSOpenPanel` 选径回填与 Windows `BLOCKED` | PARTIAL |
| A11 | 3/4 | `plugin-market-controller.spec.ts` / `market-view.spec.ts` | `REAL (macOS)` 证实拉起 `osascript` `NSOpenPanel` 并取消恢复、取消确认零写入；自动点选与 Windows `BLOCKED` | PARTIAL |
| A12 | 1/3/4 | `plugins-host.spec.ts` / `market-view.spec.ts` | `REAL (macOS)` 确认安全焦点、`Escape` 零写入、取消重启移出与二次重启不加载；Windows 未测 | PARTIAL |
| A13 | 3/5/6 | `plugin-market-controller.spec.ts` / `plugin-market-flow.spec.tsx` | `REAL (macOS)` 安装/移除取消重启跨页切离返回持久保留 | REAL (macOS) |
| A14 | 3/5 | `plugin-market-controller.spec.ts` / `plugin-market-flow.spec.tsx` | 控制器与组合异步竞态单测通过（真实远端/缓慢安装切页未实测） | UNIT-ONLY |
| A15 | 1/3/4 | `market-view.spec.ts` / `REAL-SERVICE` | `REAL (macOS)` 禁用及不可达态均保持「已安装」与「从本地安装」可用 | REAL (macOS) |
| A16 | 2/4/6 | `market-install.spec.ts` / `marketErrors.spec.ts` / `REAL-SERVICE` | `REAL-SERVICE` 校验拒绝；Electron 内无签名故障源可直测，源码无旁路 | REAL-SERVICE + UNIT-ONLY |
| A17 | 1/2/3/4 | `plugins-host.spec.ts` / `market-routes.spec.ts` / `plugin-market-flow.spec.tsx` | 组合与单测故障注入通过 | UNIT-ONLY |
| A18 | 4/5 | `settings.spec.ts` / `settings-quality.spec.ts` | `REAL (macOS)` 6 分类顺序及无重复本地/内置控件通过 | REAL (macOS) |
| A19 | 4/5 | `market-source-panel.spec.ts` | `REAL (macOS)` 与 `MOCK-UI` 符合 §7.2 控件、默认折叠与文案 | REAL (macOS) |
| A20 | 3/4 | `plugin-market-controller.spec.ts` / `market-source-panel.spec.ts` / `marketErrors.spec.ts` | `REAL (macOS)` 中性禁用态、启用 `PINS_AT_RELEASE` 只读字段及不可达重试通过 | REAL (macOS) |
| A21 | 3/4 | `market-source-panel.spec.ts` / `plugin-market-controller.spec.ts` | `REAL (macOS)` switch 开关确认、`Escape`、`requested`/`effective` 分离与真重启生效（legacy 由 `UNIT-ONLY` 覆盖） | PARTIAL (REAL macOS 核心流) |
| A22 | 3/4/6 | `plugin-market-controller.spec.ts` / `routes.spec.ts` / `market-source-panel.spec.ts` | `REAL (macOS)` 正常重启通过；restart 故障注入为 `UNIT-ONLY (MOCK)`；Windows `BLOCKED` | PARTIAL (正常 REAL macOS / 异常 MOCK / Win BLOCKED) |
| A23 | 4/5 | `marketErrors.spec.ts` / `settings.spec.ts` / `market-source-panel.spec.ts` | `REAL (macOS)` 无旧文案与设置页自指循环 | REAL (macOS) |
| A24 | 4/5 | `styles-generated.spec.ts` / `market-view.spec.ts` | `MOCK-UI` 浅/深 `1280`–`520` px 全视口实测 + `REAL (macOS)` `1280×820` 通过 | MOCK-UI + REAL (1280 macOS) |
| A25 | 4/5 | `plugin-confirm-dialog.spec.tsx` / `settings.spec.ts` / `market-source-panel.spec.ts` | `REAL (macOS)` + `MOCK-UI` 嵌套 `Escape`、遮罩不关、焦点恢复、深色与禁用描述通过 | REAL (macOS) + MOCK-UI |
| A26 | 4/5/6 | `settings.spec.ts` / `settings-quality.spec.ts` / 完整 `corepack yarn check` | `MOCK-UI` 核对 `.expert-team-list` 与 `.kb-list` 3 列布局未变 | MOCK-UI + UNIT-ONLY |
| A27 | 1/3/4/5 | `plugins-host.spec.ts` / `plugin-market-controller.spec.ts` / `plugin-market-flow.spec.tsx` | `REAL (macOS)` 多代重启换代重算与跨页保持待重启通过 | REAL (macOS) + UNIT-ONLY |
| A28 | 6 | `market-smoke-live.spec.ts`（`REAL-SERVICE` 辅助） | `REAL (macOS)` 核心本地/设置/重启闭环通过；**Windows 全链路与部署签名源 `BLOCKED`**，macOS `NSOpenPanel` 自动选径为 `PARTIAL` | PARTIAL |

## 5. 执行与交付纪律

- 每个代码任务执行 TDD：先观察新增行为红测，再实现最小改动，再运行本任务绿测；只改测试预期不能代替实现。
- 任务审查区分规格一致性与代码质量；失败、截断或未完成的代理不计审查通过，交接必须带当前文件状态与已执行证据。
- 不通过“缩小验收矩阵”“把未知变成功”“屏蔽异常 404”“关闭校验”换取绿色结果。
- 技术方案因新证据调整时先更新本计划对应接口与消费者，保持类型／方法名字一致；不能只在子代理提示词临时换签名。
- 本计划不新增产品裁定点：§1.3 的技术选择均属规格 §9.2 授权给实施计划的范围；若执行中发现与规格冲突的新事实，先回填规格／计划再改实现，不得静默扩权。
- 合并／发布仍受既有 owner 门禁约束：Windows 与真实受信源等 BLOCKED 项的接受或豁免由 owner 在收尾时亲裁，计划不预填 waiver。
- 本计划完成不代表产品完成；下一步由 owner 选择子代理驱动执行或当前会话分批执行。未获实施授权前停止在文档交付。
