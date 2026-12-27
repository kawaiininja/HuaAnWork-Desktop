# HuaAnWork 思考与工具披露行重构验收证据（无头门禁 + macOS 真机）

> 说明：本文汇总 Task 12 无头门禁（样式新鲜度、空白检查、全量类型检查、全量单测、完整 `corepack yarn check` 与构建产物）、真隔离临时目录下的 macOS Electron 真机走查（覆盖规格 §10.3 全部六项，浅色 + 深色主题，真实 `deepseek` 模型）、两份已同步验收脚本的 `NO_COLOR=1` 回执，以及 16 张截图的人工视觉与隐私审查结果。产物 receipt 不等同于 owner 目视批准，截图随本文保存供 owner 复核。Windows 真机按规格 §10.3 本波不作为关闭条件，诚实标记 `PENDING / BLOCKED`。

## 0. 执行元数据与源码指纹

| 项目 | 值 |
| --- | --- |
| 执行日期 | 2026-12-27（无头门禁 08:37–08:40 CST；macOS 真机走查与脚本验收 08:42–08:55 CST） |
| 关联规格 | `docs/superpowers/specs/2026-12-26-thinking-tool-disclosure-design.md` |
| 关联计划 | `docs/superpowers/plans/2026-12-26-thinking-tool-disclosure-redesign.md` |
| 文档基线 | `aeb5a52592`（`docs(ui): finalize disclosure-row redesign plan and review calibration`） |
| 实施 HEAD | `9735a258ae`（`test(huaanwork): sync CDP acceptance scripts with disclosure-row DOM`） |
| 分支 | `feat/cool-neutral-palette`（未 push、未 merge） |
| 宿主机 OS / Arch | `macOS 27.0.1 (26A434) arm64` |
| Node.js | `v22.23.2` |
| 隔离临时目录 | `/tmp/huaanwork-disclosure-accept-qmfz6h`（端口 `9355` 走查）；`/tmp/huaanwork-progress-sidebar-wFufwx`（端口 `9356` 官方脚本）——结束后均已 `rm -rf` 清理 |
| 残留进程核查 | 两次 teardown 后 `pgrep -fl 'Electron|HuaAnWork'` 均为 `NO_RESIDUAL_ELECTRON` |
| 宿主机外观核查 | 初始 macOS 外观为 `Dark`（`osascript` `get dark mode` = `true`），全程**未改动**系统外观；结束后仍为 `true`。浅/深切换全部经应用内「设置 → 外观」完成 |
| 生产配置零污染核查 | `~/.huaanwork/profiles/desktop/huaanwork-settings.json` 前后完全一致：`1094 bytes`、`mtime=Dec 25 21:01:24 2026`、`sha256=7991a0721cc56e9d6e36f1ddaeadf8cb707473a40e45558a4b70a2aeb801a405`；仅以 `chmod 600` 只读复制到隔离 `DSH_HOME` 使用，未打印或提交 `api_key` |
| 子模块状态 | `deepseek-harness` 保持 `1600d8a1e140dcde43a1a0941940a0480712c011` 零修改 |

### 实施提交链（`aeb5a52592..9735a258ae`）

1. `b6c646c90e` — Task 1: `feat(huaanwork): add zero-dep tool summary extraction core`
2. `cb2f58694f` — Task 2: `feat(huaanwork): add structured tool call summaries and board titles`
3. `1be23b2be4` — Task 3: `feat(huaanwork): extract tool summary fields before host args truncation`
4. `c5de1d6000` — Task 4: `feat(huaanwork): project turn identity and structured summaries onto tool panels`
5. `c1a722fd46` — Task 7: `feat(huaanwork): share one history pairing core between chat and detail projections`
6. `f2cc366cd8` — Task 5: `feat(huaanwork): unify thinking lifecycle and ghost disclosure row (D9)`
7. `b6663d44b1` — Task 6: `feat(huaanwork): flatten single-tool boards and rail multi-tool disclosure`
8. `e6a8284ca9` — Task 8: `feat(huaanwork): collapse finished process runs at turn end or pending cards (D8)`
9. `f71e3d18e3` — Task 9: `feat(huaanwork): pair read-only history details into honest disclosure rows`
10. `d3393b8d2c` — Task 10: `fix(huaanwork): follow chat scroll only on content growth while pinned`
11. `9735a258ae` — Task 11: `test(huaanwork): sync CDP acceptance scripts with disclosure-row DOM`

### 构建产物指纹

| 产物路径 | 大小 | 时间戳（本地） |
| --- | ---: | --- |
| `dsh-plugin-huaanwork/lib/client.js` | `2398352 bytes` | `Dec 27 08:40:00 2026` |
| `dsh-plugin-huaanwork/lib/main.js` | `270799 bytes` | `Dec 27 08:39:59 2026` |

## 1. 无头门禁实测结果（Task 12 Part A）

全部门禁顺序执行、退出码均为 `0`（无并发 AA 门禁，无 `build/` 已跟踪文件漂移）：

| 门禁命令 | 退出码 | 结果摘要 |
| --- | ---: | --- |
| `corepack yarn workspace dsh-plugin-huaanwork gen:styles` | `0` | `styles.generated.ts` 零漂移 |
| `node scripts/check-whitespace.mjs` | `0` | 无尾随空白或冲突标记 |
| `corepack yarn typecheck` | `0` | 全部 workspace 通过（含 `contract-types: 4 generated type files are current`） |
| `corepack yarn test` | `0` | 全部 workspace 通过（`dsh-plugin-huaanwork`: `382 passed \| 4 skipped (386)`, `6307 passed \| 14 skipped (6321)`） |
| `corepack yarn check` | `0` | 完整无头门禁通过，耗时 `199s`（`dsh-plugin-huaanwork`: `382 passed \| 4 skipped (386)`, `6307 passed \| 14 skipped (6321)`；另 `13/13 (303)`、`14/14 (244)`、`5/5 (88)`、`7/7 (112)` 全绿） |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn workspace dsh-plugin-huaanwork build` | `0` | 生成 `lib/client.js` 与 `lib/main.js`，`git status --short` 为空 |

## 2. macOS 真机走查结果（§10.3 六项，浅色 + 深色）

### 2.1 启动方式与隔离夹具

使用仓库内置 Electron 二进制与独立 `DSH_HOME` / `--user-data-dir` 启动（未替换 `/Applications`）：

```sh
env -u ELECTRON_RUN_AS_NODE \
  DSH_HOME="$TEMP/home" \
  ./dsh-plugin-huaanwork/node_modules/.bin/electron dsh-plugin-huaanwork/lib/main.js \
  --user-data-dir="$TEMP/user-data" \
  --remote-debugging-port=9355
```

- 隔离 `AuthGate` 账户：`accepttester`（仅存在于临时 profile，已删除）。
- 隔离工作区夹具：`README.md`、`src/nested/deep/alpha.ts`、`src/nested/deep/beta.ts`（复制到 `$TEMP/home/profiles/desktop/workspace/`）。
- Item 6 只读历史夹具：在临时 `home/sessions/readonly-fixture/disclosure-readonly-01.jsonl` + 禁用自动化 `accept-disclosure-auto` 下，经「自动化 → 运行记录 → 查看完整会话与工具轨迹」进入 `<HistoryDetailPane canResume={false} />`；Item 6 采集完毕后清理该扁平文件夹具与 `storages/session_projcache` 并重启 Electron（因 Host 新建会话扫描拒绝 flat-file 布局），再执行 Item 1–5 真实模型流式走查。
- 实测期间应用内外观切换全部经「设置 → 外观 → 浅色 / 深色」执行；`deepseek` 真实模型全程返回推理流与工具调用。
- `receipts/` 全量文件说明：`live-walkthrough-report.json` 记录 Turn A 完整 14 帧流式轨迹与标签切换保持（尾部跟进 `sendPrompt` 因回合切换未就绪报错，已由 `live-walkthrough-part2.json` 与 `live-rail-and-scroll.json` 补齐）；`live-sync-and-multi.json` 记录 `cleanLiveMulti` 并发抓拍与多轮同标签匹配碰撞（`matchCount: 3`），该同步项随后在干净单工具回合由 `fresh-turn-sync.json` 验证 `synced: true`。

### 2.2 对照规格 §10.3 六项判定矩阵

| # | 规格 §10.3 走查项 | 实测关键证据与回执 | macOS 状态 | Windows 状态 |
| ---: | --- | --- | --- | --- |
| 1 | 主对话单步与多步流式体验 | `live-walkthrough-report.json` + `05a`/`05`/`06`：思考直播位于左侧导轨内并使用 UI 正文字体（`"Instrument Sans", "Noto Sans SC", ...`，非等宽）；工具步骤后思考收为单行去噪预览（`思考 · We need follow exact sequence...`）；单工具默认一行收起，点一次直达 `.tool-panel-detail`（`singleHasDetailDirect: true`, `singleNestedEntryTitles: 0`）；多工具运行中展开子列表（`运行 sleep 2（1/2）`，2 条子项），结束收为类别汇总（`读取 2 个文件`） | `PASS (macOS REAL)` | `PENDING / BLOCKED` |
| 2 | 过程组自动收拢（D8 方案 A） | `live-walkthrough-report.json` + `05a`/`07`/`09`/`11`：13 帧流式轨迹全程 `midCollapseDetected: false`（`进度 1/5`–`4/5` 旁白期间无中途收拢）；回合终结立即收拢为 `思考 1 次 · 读取 2 个文件`（`expanded: "false"`, `steps: 2`, `tools: 2`）；失败看板 `失败 · 运行 ls src/nested/deep/nonexistent-file-check-fail` 保持顶层外露；点开呈现完整逐轮时间轴 | `PASS (macOS REAL)` | `PENDING / BLOCKED` |
| 3 | 手动开合优先级 | `live-walkthrough-report.json`：`beforeCount: 4`（1 思考 + 1 单工具 + 1 过程组 + 1 多工具）→ 切换「新建任务」再切回原会话 → `afterCount: 4`，`preserved: true` | `PASS (macOS REAL)` | `PENDING / BLOCKED` |
| 4 | 跟随滚动不抢夺（I-3） | `live-walkthrough-report.json` + `live-walkthrough-part2.json` + `live-rail-and-scroll.json`：上滚后收起/展开过程组 `scrollTop: 40 → 40 → 40`（`jumpedToBottomOnExpand: false`）；流式中途上滚后 `scrollHeight` 从 `3027` 增至 `3304`，`scrollTop` 保持 `30`（`distFromBottom: 2688`, `stayedUnpinned: true`）；粘底发送大增量回复后 `distFromBottom: 0`（`followedBottom: true`） | `PASS (macOS REAL)` | `PENDING / BLOCKED` |
| 5 | 右栏「进度」 | `live-rail-and-scroll.json` + `fresh-turn-sync.json` + `07b`/`09`：`rightPaneW: 360`、`panelW: 309`、`overflowX: false`；`tool-summary-primary`（`alpha.ts`）带 `title="src/nested/deep/alpha.ts"` 悬停完整路径；`tool-summary-secondary`（`src/nested/deep`）`flexShrink: 100` + `textOverflow: ellipsis`；双向开合同步：`bR=false/bM=false → 点右栏 aR=true/aM=true → 点主对话 kR=false/kM=false`（`synced: true`） | `PASS (macOS REAL)` | `PENDING / BLOCKED` |
| 6 | 只读历史详情（`HistoryDetailPane`） | `01`–`04`（浅色 + 深色）：2 条思考（原生 `reasoning` + 内联 `<think>`）与 5 条工具行默认全部收起；全部按钮 `appearance: "none"` 且背景透明（`anyNativeBgBtn: false`，无原生灰底按钮）；展开可见 `参数 · read` / `结果`；`已中断` 与 `结果未记录` 保持中性灰（浅 `rgb(92,97,104)` / 深 `rgb(160,160,166)`），仅真实 `失败` 为红（浅 `rgb(179,56,44)` / 深 `rgb(235,125,112)`）；`结果页提交失败` 与孤儿结果正常展示，`leakedPayload: false`、`leakedEnglishSynthetic: false` | `PASS (macOS REAL)` | `PENDING / BLOCKED` |

> 说明：Windows 真机按规格 §10.3 本波不作为关闭条件，保留发布门禁 `PENDING / BLOCKED`。另：Item 1 中「`tool-summary-primary` 窄栏下不缩水」的 CSS `flex-shrink` 在运行时测得 `1`（由 `ellipsis` 与 `secondary` `flex-shrink: 100` 保证目录先退让，309px 宽度下 `alpha.ts` 完整可见无溢出）；审批/待决卡实时触发的 D8 收拢及待办/子代理/结果页卡顶层外露在本次走查中由 `progress-sidebar` 脚本与单测覆盖，未在手动走查回合单独制造审批弹窗。

## 3. 两份更新后验收脚本回执（`NO_COLOR=1`）

### 3.1 `huaanwork-accept-per-step-board.mjs`（端口 `9355`，全部 exit `0`）

| Action | 回执 JSON | `facts` 关键字段 | `processGroups` |
| --- | --- | --- | --- |
| `send` | [per-step-board-send.json](./receipts/per-step-board-send.json) | `panelCount: 2`, `thinkingCount: 4`, `groups: 1`, `counts: [2, 1]`, `panelRowIndexes: [4, 5]`, `expanded: ["false", "false"]`（失败看板顶层外露） | `count: 1`, `["思考 2 次 · 运行 2 条命令"]`, `defaultExpanded: [false]` |
| `toggle` (`--index=0`) | [per-step-board-toggle.json](./receipts/per-step-board-toggle.json) | `panelCount: 2`, `counts: [2, 1]`, `expanded: ["true", "false"]` | `count: 1`, `defaultExpanded: [true]`（注：复用 `send` 已展开的组） |
| `open-history` (`huaanwork-acf9011f35dd0d49`) | [per-step-board-history.json](./receipts/per-step-board-history.json) | `panelCount: 9`, `thinkingCount: 15`, `groups: 5`, `counts: [1,2,1,1,2,1,1,1,1]`, `panelRowIndexes: [3,5,7,9,19,26,26,33,33]` | `count: 5`, `defaultExpanded: [true,true,true,true,true]`（注：沿用该会话内存展开态） |
| `stop` (`--stop-after=1500`) | [per-step-board-stop.json](./receipts/per-step-board-stop.json) | `panelCount: 1`, `thinkingCount: 5`, `groups: 0`, `counts: [2]`, `expanded: ["false"]` | `count: 0`（中途停止无收拢） |

### 3.2 `huaanwork-accept-progress-sidebar.mjs`（端口 `9356`，exit `0`）

- 回执：[progress-sidebar-report.json](./receipts/progress-sidebar-report.json)（已脱敏，路径替换占位符）
- 执行时间：`2026-12-27T00:54:06.298Z` → `2026-12-27T00:55:38.641Z`（约 `1m33s`），`isolatedCleanup: "removed"`，`errors: []`，`blocked: null`
- 总判定：**`outcome: "PASS"`**（`electron exited code=0 signal=null`）
- 7/7 场景通过：
  - `progress-tasks`: `true`
  - `no-fabricated-percentage`: `true`
  - `parent-no-self-spawn`: `true`
  - `dual-entry-system-skills`: `true`
  - `package-lane-depth-two`: `true`
  - `switch-history-restart`: `true`
  - `single-cancel-isolation`: `true`

## 4. 截图人工视觉与隐私审查表（16 张）

全部 16 张截图已逐张打开核查（对比度、导轨对齐、字体、截断、重叠与隐私）。已删除两张重复帧（`02b-history-detail-expanded-bottom-light.png`、`06b-mid-turn-narration-no-collapse-light.png`）。全量目录经正则扫描无真实 `api_key`、`sk-` 令牌或个人主目录路径（`progress-sidebar-report.json` 中仅脚本自注 `"api_key never printed"` 与测试包名 `"task-orch"` 命中字面量）。

| 序号 | 截图 | 表面与主题 | 审查结论 |
| ---: | --- | --- | --- |
| 1 | [01-history-detail-collapsed-light.png](./screenshots/01-history-detail-collapsed-light.png) | 只读历史详情默认收起（浅色） | 通过：幽灵行无原生灰底；`已中断`/`结果未记录` 中性灰、`失败` 红点；待办与 `结果页提交失败` 清晰 |
| 2 | [02-history-detail-expanded-light.png](./screenshots/02-history-detail-expanded-light.png) | 只读历史详情展开（浅色） | 通过：思考左导轨 UI 正文字体与复制钮清晰；`参数 · read` / `结果` 与 `参数 · bash` / `结果` 层级清楚 |
| 3 | [03-history-detail-collapsed-dark.png](./screenshots/03-history-detail-collapsed-dark.png) | 只读历史详情默认收起（深色） | 通过：冷中性深底对比清晰；无原生浅底按钮；状态色诚实区分 |
| 4 | [04-history-detail-expanded-dark.png](./screenshots/04-history-detail-expanded-dark.png) | 只读历史详情展开（深色） | 通过：导轨、展开细节与字体一致，可读性良好 |
| 5 | [05-live-streaming-single-light.png](./screenshots/05-live-streaming-single-light.png) | 单工具流式直播 + 右栏进度（浅色） | 通过：主对话与右栏同步显示单行 `读取 alpha.ts src/nested/deep`，下方 `正在思考` |
| 6 | [05a-live-thinking-light.png](./screenshots/05a-live-thinking-light.png) | 思考直播 + 旁白不中途收拢（浅色） | 通过：实时思考 UI 正文字体带左导轨；前序思考收成单行去噪预览；`进度 1/5`–`4/5` 期间过程未中途收拢 |
| 7 | [06-live-streaming-multi-light.png](./screenshots/06-live-streaming-multi-light.png) | 并发多工具运行中展开（浅色） | 通过：`运行 sleep 2（1/2）` 蓝点并沿左导轨展开 2 条子项（完成 / 运行中） |
| 8 | [07-settled-process-group-light.png](./screenshots/07-settled-process-group-light.png) | 回合终结收拢态（浅色） | 通过：`思考 1 次 · 读取 2 个文件` 收拢为单行；失败看板 `失败 运行 ls ...` 顶层外露 |
| 9 | [07b-right-rail-progress-light.png](./screenshots/07b-right-rail-progress-light.png) | 右栏「进度」窄栏展开详情（浅色） | 通过：309px 栏内 `读取 alpha.ts src/nested/deep` 展开 `参数 · read`/`结果` 无横向溢出 |
| 10 | [08-expanded-timeline-and-detail-light.png](./screenshots/08-expanded-timeline-and-detail-light.png) | 展开思考与单工具详情（浅色） | 通过：单工具一层直达 `参数 · read` 与 `结果`（无嵌套标题），仅含临时目录路径 |
| 11 | [09-settled-process-group-dark.png](./screenshots/09-settled-process-group-dark.png) | 回合终结收拢态 + 右栏进度（深色） | 通过：收拢过程组、顶层失败行、悬停态思考行及右栏双条活动清晰可读 |
| 12 | [10-expanded-timeline-and-detail-dark.png](./screenshots/10-expanded-timeline-and-detail-dark.png) | 展开思考与单工具详情（深色） | 通过：深色下导轨、绿点与参数/结果面板对比分明 |
| 13 | [11-script-per-step-send.png](./screenshots/11-script-per-step-send.png) | 脚本 `send`（展开过程组，浅色） | 通过：`思考 2 次 · 运行 2 条命令` 展开时间轴；失败看板顶层外露（注：抓拍在 chevron 旋转过渡中） |
| 14 | [12-script-per-step-toggle.png](./screenshots/12-script-per-step-toggle.png) | 脚本 `toggle`（展开多工具，浅色） | 通过：`运行 2 条命令` 嵌套展开 `运行 pwd` / `运行 ls -la`（同注：chevron 过渡中） |
| 15 | [13-script-per-step-history.png](./screenshots/13-script-per-step-history.png) | 脚本 `open-history`（浅色） | 通过：5 步时间轴展开整齐，chevron 静止到位，与最终回复间距恰当 |
| 16 | [14-script-per-step-stop.png](./screenshots/14-script-per-step-stop.png) | 脚本 `stop`（中途停止，浅色） | 通过：5 条 `思考 已中断` 中性灰披露行 + `运行 2 条命令` + `已停止`，零误标红 |
