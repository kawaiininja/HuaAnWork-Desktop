# 《HuaAnWork 冷中性配色改版》实施计划评审意见（Plan Review）

- **日期**：2026-12-26
- **审阅目标**：[`2026-12-26-cool-neutral-palette.md`](./2026-12-26-cool-neutral-palette.md)（工作区未跟踪新文件，1121 行，Task 1–6）
- **对照基准**：
  - 设计规格（工作区校准版）：[`2026-12-26-cool-neutral-palette-design.md`](../specs/2026-12-26-cool-neutral-palette-design.md)（267 行，D1–D8、§3.1/§3.2、§3.3、§4、§5 的 37 项对比度、§6、§7）
  - 已提交规格：`2b1f1d2af4` 中的同名文件。该版本与工作区校准版不一致，差异见 `I-1`
  - 计划评审先例与严重度口径：[`2026-11-30-knowledge-base-m2-1-plan-review.md`](./2026-11-30-knowledge-base-m2-1-plan-review.md)、[`2026-12-06-knowledge-base-m2-3-plan-review.md`](./2026-12-06-knowledge-base-m2-3-plan-review.md)
  - 仓内事实：`dsh-plugin-huaanwork/src/client-huaanwork/{styles.css,AutomationsView.tsx,AuthGate.tsx}`、`src/native-ui/{shared/theme.css,components/ui/button.tsx,compatibility-chrome/style.css}`、`src/client/{onboarding.css,DesktopFrameTitlebarView.tsx}`、`src/desktop-boot-recovery.ts`、`src/{window-options.ts,auxiliary-window-options.ts}`、`tests/{client-huaanwork/styles-generated.spec.ts,native-ui-frame.spec.ts,desktop-boot-recovery.spec.ts,compatibility-chrome-ui.spec.ts,package.spec.ts,window-options.spec.ts,auxiliary-window-options.spec.ts}`、`.github/workflows/ci.yml`
  - 上游只读引用：`deepseek-harness/packages/client/ui-theme/src/styles/design-platform.css`、`deepseek-harness/packages/client/web/src/boot-page.module.css`；运行时包 `@deepseek-ai/dsh-client-ui-theme` 的 `lib/client.js`
- **代码基线**：外层仓库 `HEAD` `2b1f1d2af4`（`master`，领先 `origin/master` 1 个提交）。计划自述源码基线 `32b3194707`；`32b3194707..2b1f1d2af4` 只新增规格文档，源码一致，计划行号可直接对照当前工作区。上游子模块只读引用，本轮未改动。
- **工作树边界**：评审时已有未提交改动：校准版规格，以及 5 个与本任务无关的文件（`dsh-plugin-huaanwork/README.md`、`README.zh.md`、`package.json`、`tests/client-huaanwork/knowledgeLogic.spec.ts`、`tests/package.spec.ts`，版本号 `1.0.2` → `1.0.7` 自洽）。计划本身未跟踪。
- **评审方法**：按 `requesting-code-review` 派发只读 `general-purpose` 子代理，对照校准版规格审核计划全文，并打开计划引用的源文件与测试文件核对锚点。控制器随后独立反证全部承重结论：用 WCAG 2.1 公式复算规格 §5 的 37 项对比度；在当前基线实跑计划点名的回归测试；逐条核对 `file:line`；并校准子代理的严重度与个别过宽表述。未修改计划、规格或实现文件，未创建提交。
- **首轮判定（2026-12-26）**：**`ITERATE`（未达到可实施质量基准，暂不按 Task 1→6 执行）。** 阻断 **1** 项（`B-1`）/ 同轮应补 **2** 项（`I-1`、`I-2`）/ 不阻断 **7** 项（`N-1`～`N-7`）/ 待 Owner 拍板 **2** 项（`R-1`、`R-2`）。**0** 项要求推翻总体方向（非 NO-GO）：冷中性色板、六个新 token、四处主题块同步、原生窗口与工作台同板、兼容控制条只改变量块，这些选择与规格一致；计划给出的色值、替换片段和新增测试主体可执行。问题集中在一处错误行号区间、规格与计划尚未入库，以及收尾核查证明不了「只改颜色」。
- **当前准入**：**`GO`**（2026-12-26 §9 聚焦复审通过，首轮 `ITERATE` 全部出口条件已闭合）。该 `GO` 仅代表计划达到可实施质量，不代表代码实现、测试、构建产物或真机视觉验收已通过。

严重度口径（沿用本仓库计划评审先例，按本轮「只改颜色」的范围改写）：

- **阻断（B / Blocker）**：按计划写出的行号区间或替换片段执行，会删掉规格要求保留的规则，或破坏相邻布局/文案样式；且计划列出的测试与收尾检查发现不了。
- **同轮应补（I / Important）**：规格版本、提交边界或验收证据缺失，实施后无法对照已入库规格复核，或 §7.9「不出现功能、布局、文案变化」无法被现有步骤证明。
- **不阻断（N / Minor）**：计数、锚点、清单缺项或验证命令可以更严，不改变主链路是否可按修订后的计划执行。
- **待裁定（R）**：规格色值或规格措辞需要 Owner 决定是否改值、收窄承诺。计划按当前规格实施本身不因此停工。

与会话评审用语的对应：会话中的 Critical / Important / Minor 分别落为本文的 B / I / N。会话结论「可以执行，但开工前要先修」对应本文 `ITERATE`：方向保留，`B-1` 未写入计划前不得开工。

---

## 1. 已对齐、可保留的部分

以下均经控制器读码、复算或实跑核实，修订计划时不必重做：

1. **色值与校准版规格逐项一致。** Task 1 的 `EXPECTED_LIGHT_PALETTE` / `EXPECTED_DARK_PALETTE`、`styles.css` 第 1–106 行替换块、Task 3 的 `theme.css`、Task 4 的恢复条、Task 5 的控制条，与规格 §3.1、§3.2、§4 一致，包括六个新 token（`--accent-fill`、`--accent-fill-hover`、`--approval-fill`、`--error-fill`、`--warning`、`--switch-knob`）、浅色阴影墨色 `rgba(24, 24, 27, …)` 和深色阴影透明度。
2. **规格 §5 的 37 项对比度全部复算吻合。** 按 WCAG 2.1 相对亮度公式重算，37 行均与规格表一致到两位小数，且全部达到各自的 4.5:1 或 3:1 阈值。规格正文里的 `2.25:1`（白字 / 深色 `--approval` `#D9A441`）和 `3.36:1`（`#1F1F1F` / `#4F63E8`）也吻合。
3. **规格主干在 Task 1–6 都有落点。** D1–D8、§3.3 的实心控件迁移、`.btn-dark` 保持中性反相、`AutomationsView.tsx` 的 `#B45309` 改为 `var(--warning)`、两处「纸面工作台」注释、`button.tsx` 的 hover、`onboarding.css` 只补宿主别名、恢复条去掉 `--dsh-boot-*` 中间层、控制条拆分 `--dsh-desktop-frame-fill` 与 `--dsw-alias-bg-layer-1`，计划都写了对应步骤。
4. **工作台白字实心控件没有漏网。** 当前 `styles.css` 中前景为 `#fff` 或 `var(--surface)` 的实心底是：第 616、1079、1089、1101、1288、2068、2624、2694 行。计划都改到了 fill token。其余 `background: var(--accent)` 是状态点、进度条这类非文字指示器（第 3647、3652、4669、4849、4855 行），与 §3.3「继续使用 `--accent`」一致。桌面自有 TSX/CSS 里，本次范围内唯一的硬编码状态色是 `AutomationsView.tsx:94-95`。
5. **替换片段除颜色外与现码一致。** `.btn.primary`、`.send`、`.switch`、`.market-switch`、头像渐变等片段保留了现有的尺寸、圆角、过渡和布局属性。规格明确要求的额外变化只有三处：`.send.stop` 补 `color: #fff`、登录提交钮补 hover、开关开启态滑块固定 `#FFFFFF`。
6. **新增测试的选择器在现文件上命中目标块。** `RegExp.exec` 取首次匹配：`.user-row .avatar` 命中第 611 行（第 730 行是另一条规则），`.subagent-run-dot` 命中第 4664 行的基础规则，`.btn.primary`、`.send`、`.theme-seg button.on`、`.switch.on` 均命中计划要改的那一块。
7. **回归测试在当前基线为绿。** 2026-12-26 实跑：

   ```sh
   corepack yarn workspace dsh-plugin-huaanwork test \
     tests/client-huaanwork/styles-generated.spec.ts \
     tests/client-huaanwork/automations-runs-delete.spec.ts \
     tests/client-huaanwork/appWiring.spec.ts \
     tests/native-ui-frame.spec.ts \
     tests/setup-wizard-native-ui.spec.ts \
     tests/desktop-boot-recovery.spec.ts \
     tests/compatibility-chrome-ui.spec.ts \
     tests/package.spec.ts \
     tests/window-options.spec.ts \
     tests/electron-runtime.spec.ts \
     tests/tray-icons.spec.ts
   ```

   结果：11 个文件，463 通过，1 跳过，退出码 0。现有测试没有锁定本次要替换的旧色值（`#FAFAF8`、`#5b8def`、`hover:bg-primary/80` 等在 `tests/` 中无命中）。`tests/package.spec.ts:1284` 锁定托盘 SVG 只含一处 `#3A4ED0`，与 D6 一致；`build/tray-icon.svg:3` 当前确为这一处。
8. **Tailwind 入口与宿主别名前提成立。** 仓库只有两个 `@import "tailwindcss"` 入口：`src/native-ui/shared/theme.css:1` 与 `src/client/onboarding.css:1`。后者用 `@source "../native-ui/components"` 编译 `button.tsx`，且 `DesktopFrameTitlebarView.tsx:8` 把该按钮带进 client 包。计划在两处都注册了 `--color-primary-hover`。恢复条改用的 5 个宿主别名，在子模块 `design-platform.css` 的 `body`（第 166 行起）和 `body[data-ds-dark-theme]`（第 284 行起）成套定义；已安装的 `dsh-client-ui-theme/lib/client.js` 中每个别名各出现 2 次。上游 `.boot` 始终定义 `--dsh-boot-label-secondary` 与 `--dsh-boot-brand`（`boot-page.module.css:5-8`），去掉这一中间层的理由成立。
9. **范围边界与仓库规则一致。** 计划禁止改 `deepseek-harness/`、托盘与应用图标、6 处 `#202124`、`.btn-dark`、`#ef4444` 状态点、`amber-*` 点缀和 `runResultRender.ts` 浅色画布；要求显式路径 `git add`，并走 workspace 命令以避免根 `market:prepare`。Windows 无真机时记 `PENDING` / `BLOCKED`，与规格 §7 一致。6 处 `backgroundColor: '#202124'` 的源码位置与计划列举一致。
10. **工作区卫生声明可用。** 5 个无关文件彼此自洽（`package.json` 与 `tests/package.spec.ts:128,897` 同为 `1.0.7`），计划点名跑 `tests/package.spec.ts` 不会因为这些未提交改动而失败。它们仍须留在 `git status` 基线里，见 `I-2`。

## 2. 阻断项（B — 必须先修订计划，否则不可开工）

### B-1【行号区间】`.auth-gate` 提交钮区间切进相邻的 `:disabled` 规则

- **位置**：计划第 32 行 Files 区间 `2690-2703`；第 413 行「原第 2690–2703 行，补齐 `:hover:not(:disabled)`」。
- **实证**：提交钮规则在第 2690–2699 行结束。第 2701–2704 行是另一条必须保留的规则：

```2690:2710:dsh-plugin-huaanwork/src/client-huaanwork/styles.css
.auth-gate button[type="submit"] {
  appearance: none;
  border: 0;
  background: var(--accent);
  color: #fff;
  border-radius: var(--radius-sm);
  padding: 10px 14px;
  font-weight: 600;
  cursor: pointer;
}

.auth-gate button[type="submit"]:disabled {
  opacity: 0.45;
  cursor: default;
}

.auth-sidecar {
  margin: 0;
  font-size: 12.5px;
  color: var(--text-muted);
}
```

- **问题**：计划第 17 行写明「行号仅作该基线的导航锚点，编辑前先核对上下文」。即便如此，第 32 行和第 413 行给出的区间本身是错的。计划第 415–428 行的替换片段在提交钮规则之后直接给出 hover 规则，没有带上 `:disabled`。执行者若把「2690–2703」理解成要换掉的旧文本，会同时碰到第 2701–2703 行。后果有两层：
  1. `:disabled` 的 `opacity: 0.45` 与 `cursor: default` 被删掉，登录提交钮在禁用时不再变灰。
  2. 若替换停在第 2703 行，第 2704 行会留下孤立的 `}`。按 CSS 解析，这个 `}` 会并进下一条规则的选择器，`.auth-sidecar` 整条失效。`AuthGate.tsx:71` 与 `:112` 使用该类显示状态文案。
- **为何现有检查发现不了**：Task 1 新增断言只检查提交钮的 `background` 和 hover 的 `background`，不检查 `:disabled`，也不检查 `.auth-sidecar`。Task 6 的定向测试、typecheck 和「非目标文件 diff 为空」同样不读这两条规则。这种损坏满足规格 D2 与 §7.9 所禁止的「布局/文案样式变化」，但计划的绿灯路径仍然成立。
- **修法**：
  1. 区间改为 `2690-2699`。
  2. 写明：在第 2699 行的 `}` 之后插入 hover 规则，完整保留第 2701–2704 行的 `:disabled` 与随后的 `.auth-sidecar`。
  3. Task 1 Step 1 增加断言：`.auth-gate button[type="submit"]:disabled` 仍包含 `opacity: 0.45`，且 `.auth-sidecar` 仍包含 `color: var(--text-muted)`。
  4. Step 3 改为按选择器定位编辑，行号只作核对。第 1–106 行整段替换之后，后续锚点会整体下移，更不能按「原第 N 行」做区间替换。

## 3. 同轮应补项（I — 修订计划时一并写入正文）

### I-1【规格入库】校准版规格和计划都没有提交步骤，已提交规格与计划实施值不一致

- **位置**：计划第 11 行把规格标为需求来源；第 16–18 行只要求 worktree 同步最新规格与计划。全文没有 Task 0，也没有提交文档的步骤。规格第 4 行状态仍是「设计已确认并完成评审校准，待用户审阅本文后进入实施计划。」
- **实证**：`git show 2b1f1d2af4:docs/superpowers/specs/2026-12-26-cool-neutral-palette-design.md` 中检索不到 `switch-knob`、`--warning`、`approval-fill`、`error-fill`、`primary-hover`。工作区校准版分别出现 4、6、4、4、4 次。已提交规格与计划将写入的值至少有这些差别：

  | 项目 | 已提交规格 `2b1f1d2af4` | 计划（校准版） |
  | --- | --- | --- |
  | 浅色 `--text-faint` | `#6B7078` | `#666B73` |
  | 深色 `--text-faint` | `#8A8A92` | `#8E8F98` |
  | 深色 `--error` | `#E06A5B` | `#EB7D70` |
  | 原生深色 `--secondary` / `--muted` | `#1F1F1F` | `#2A2A2A` |
  | 控制条 `--dsw-alias-bg-layer-1` | `#F3F3F3` / `#141414` | `#FFFFFF` / `#1F1F1F` |

- **影响**：按现计划做出的 5 个代码提交，实现的是 git 历史里不存在的规格。之后的代码评审无法用 `HEAD` 上的规格核对色值。规格状态行也还没有进入「可实施」。
- **修法**：在 Task 1 之前增加 Task 0，且不改产品代码：
  1. Owner 确认工作区校准版规格。`R-1`、`R-2` 若要改值或改措辞，在这一步写回规格。
  2. 更新规格状态行，使其与「已确认、可进入实施」一致。
  3. 按显式路径单独提交规格、计划和本评审文档。
  4. 建议从该文档提交新建功能分支，避免直接在 `master` 上连续做 5 个样式提交。
  5. 记录 `BASE=$(git rev-parse HEAD)` 和当时的 `git status --short`，供 Task 6 对照。

### I-2【收尾核查】Task 6 证明不了提交范围，也证明不了「只改了颜色」

- **位置**：计划第 1094–1110 行 Task 6 Step 4；第 1078–1092 行 Step 3 的定向测试列表。
- **实证与校准**：
  - **(a) `git diff -- <非目标路径>` 只看见未提交改动。** 子代理初评写成「Task 1–5 提交之后这条命令必然为空」。这一句过宽，本文不采用。各 Task 都按显式路径提交，误改且未暂存的非目标文件仍会留在工作区，这条命令仍能看见它们。真正的缺口是：它不检查 `$BASE..HEAD` 的提交内容，也没有一份允许改动的文件清单。
  - **(b) 非目标路径表不完整。** 计划第 21 行要求不改 Windows `titleBarOverlay.symbolColor: '#7f858f'`。该值同时存在于 `src/window-options.ts:142` 和 `src/auxiliary-window-options.ts:38`，分别由 `tests/window-options.spec.ts:147` 与 `tests/auxiliary-window-options.spec.ts:21` 锁定。Step 4 的路径表没有 `auxiliary-window-options.ts`，Step 3 也没有 `tests/auxiliary-window-options.spec.ts` 与规格 §6 点名的 `tests/electron-runtime.spec.ts`。
  - **(c) workspace `build` 会重写已跟踪图标。** `dsh-plugin-huaanwork/package.json:191` 的 `build` 先跑 `generate-mac-app-icon.mjs`、`generate-tray-icons.mjs`、`gen-windows-ico.mjs`，输出包括 `build/app-icon-mac.png`、`build/app-icon.ico` 和 6 个 `tray-icon*.png`。Step 4 只把 `tray-icon.svg` 列入 diff 路径。本轮没有重跑这些生成器；换机器或换 sharp 版本时，字节是否仍与仓库一致，不能从「build 退出 0」推出。
  - **(d) 「无意外改动」没有基线。** 执行时 `git status --short` 至少还会看到 `I-1` 所述的无关改动。没有 Task 0 记录的基线，Step 4 的预期无法判定。
  - **(e) 没有「只改颜色」的 diff 形状检查。** `B-1` 那种误删非颜色规则，不会让 Task 1 新测试失败。CI 在 `.github/workflows/ci.yml:55` 执行 `git diff --check "$BASE_SHA" "$HEAD_SHA"`，计划没有对应步骤。
- **修法**：Task 6 Step 4 改为在 Task 1–5 均已提交后执行，并以 `$BASE` 为准：
  1. `git diff --name-only "$BASE" HEAD` 的结果必须恰好是本计划的目标文件（工作台 CSS 与生成物、`AutomationsView.tsx`、原生 `theme.css` / `button.tsx` / `onboarding.css`、恢复条、兼容控制条，以及对应测试）。
  2. `git diff "$BASE" HEAD --` 加上完整非目标路径：规格 §6 的窗口构造器、`auxiliary-window-options.ts`、`deepseek-harness`、`build/tray-icon.svg` 与生成 PNG、应用图标。结果必须为空。
  3. `git diff -U0 "$BASE" HEAD --` 各 CSS/TS 源文件中，被删除的行在去掉颜色、token、渐变和「纸面工作台」注释之后应为空。允许的新增仅限规格点名的 hover 规则、`color: #fff`、开启态滑块 `#FFFFFF` 和新 token。
  4. 运行 `git diff --check "$BASE" HEAD`。
  5. `git status --short` 与 Task 0 基线逐行一致；`build/` 下图标若出现改动，先核对生成器输出，再决定是否纳入本次提交。本次改色不应改这些文件。
  6. Step 3 补上 `tests/electron-runtime.spec.ts` 与 `tests/auxiliary-window-options.spec.ts`。更稳妥的做法是再跑一次 `corepack yarn workspace dsh-plugin-huaanwork test`。另有测试读取 `styles.css`：`settings.spec.ts`、`market-view.spec.ts`、`market-source-panel.spec.ts`、`market.spec.ts`、`SubagentRunCard.spec.ts`、`ToolPanelComponent.spec.ts`。本轮没有逐条重读这些断言；全量 workspace 测试可以覆盖这个缺口。

## 4. 待 Owner 拍板（R）

> 这两项不改变「按当前校准版规格改色」的实施路径。它们影响验收能不能按计划原文签署。裁定后写回规格对应段落，并改计划 Goal 或 Task 6 清单。

### R-1 浅色 `--warning` 与 `--error` 的可区分度

- **规格与计划**：规格 D8 与 §3.1 规定浅色 `--warning: #C2410C`，`--error` 保持 `#B3382C`。计划 Task 6 第 1116 行要求自动化记录里的警示橙与失败红「区分清楚」。
- **实测**：OKLab 色差如下。

  | 组合 | ΔE_ok | 色相 |
  | --- | --- | --- |
  | 浅色新 `--warning` `#C2410C` 对 `--error` `#B3382C` | 0.045 | 38° 对 29° |
  | 浅色旧 `#B45309` 对 `--error` `#B3382C` | 0.065 | 49° 对 29° |
  | 深色 `--warning` `#FB923C` 对 `--approval` `#D9A441` | 0.067 | 56° 对 80° |

  「失败」使用 `--error`（`styles.css:3173-3174`），「已错过 / 超时」将改为 `--warning`，三者在运行记录同一列。两边都有文字标签，因此这不是 §5 的对比度失败。
- **选项 A**：保持 `#C2410C`，把 Task 6 的「区分清楚」改成「标签可区分；颜色允许接近」。
- **选项 B**：在仍满足 §5 已列对比度的前提下，由 Owner 另定一个与 `#B3382C` 距离更大的浅色警示值，并重算 §5 中 `--warning` 的三行。
- **建议**：实施前选定 A 或 B。未选定前，真机清单不要把「区分清楚」写成必须通过的观感结论。

### R-2 「非文字 UI 控件边界不低于 3:1」的承诺范围

- **规格与计划**：规格 §5 第 194 行写「大号文字与非文字 UI 控件边界不低于 3:1」。计划第 5 行 Goal 写「满足全部 WCAG AA（>= 4.5:1）与 UI 边界（>= 3:1）约束」。规格 §4 第 152 行还写：`--input` 与 `--border` 分离，是为了「保证未选中 `Switch` / `RadioGroupItem` 在卡片上可辨识」。
- **实测**：§5 表内列出的 UI 边界组合（深色批准钮填充对审批卡 3.14、深色危险钮填充对卡片 3.22、深色开关滑块对侧栏轨道 15.06）复算成立。表外的既有控件边界明显低于 3:1：
  - 工作台开关关闭态：轨道 `--sidebar-bg` `#F3F3F3` 上的边框 `--border-strong` `#D4D4D8`，约 1.48:1；浅色滑块 `#FFFFFF` 对轨道 `#F3F3F3` 约 1.11:1。
  - 原生未选中单选/开关使用 `bg-input/90`（`radio-group.tsx:19`、`switch.tsx:14`）。浅色 `--input` `#D4D4D8` 对卡片 `#FFFFFF` 约 1.48:1；深色 `#3A3A3A` 对卡片 `#1F1F1F` 约 1.45:1。
  - 这些是改版前就存在的边界，不是本次新引入的失败。深色原生 `--input` 从当前半透明白改为 `#3A3A3A` 后，相对卡片的边界没有升到 3:1。
- **选项 A**：把规格 §5 和计划 Goal 收窄为「§5 表内 37 项组合满足所列阈值」。§4 的「可辨识」改为「相对改版前，`--input` 与 `--border` 分离，避免未选中控件与卡片同色」，不承诺 3:1。
- **选项 B**：Owner 要求本次把上述控件边界做到 3:1，并为此改 `--border-strong` / `--input` 或控件样式。这会超出当前「只换 token、不改控件形态」的计划。
- **建议**：选 A。当前计划没有改开关或单选的结构，按选项 B 执行会扩大范围。

## 5. 不阻断项（N）

### N-1 测试计数与 token 计数不准

- **位置**：计划第 37 行「25 个色板/阴影 token」；第 190 行「现有 5 条断言绿灯」。
- **实证**：`EXPECTED_LIGHT_PALETTE` 含 23 个颜色 token 和 3 个阴影 token，合计 26。`styles-generated.spec.ts` 当前有 7 个 `test(`（第 10、18、30、47、59、84、90 行）。
- **修法**：改成 26 与 7。不影响红绿判定。

### N-2 另外两处锚点偏差

- **Task 2**：计划第 501、524 行写 `AutomationsView.tsx:90-98`。第 90 行是 JSDoc，替换片段从第 91 行的 `const RUN_STATUS_META` 开始。按 90–98 整段替换会删掉注释。应改为 `91-97`，并写明保留第 90 行注释。
- **Task 5**：计划第 1008 行写 `.dshDesktopFrameTitlebar {` 在第 31 行。该规则实际从第 32 行开始；第 31 行是上一规则的结束 `}`。第 1–24 行的变量块替换范围本身正确，这处锚点偏差不改变「不得改第 32 行及之后」的要求。
- **格式**：计划第 430 行的开关区间 `3103-3123` 含第 3123 行之后的空行边界，按选择器替换即可，不必保留这个区间。

### N-3 真机清单缺项，且没写启动与记录方式

- **位置**：计划第 1112–1121 行，对照规格 §7 第 1–9 条。
- **缺口**：
  - 没有启动命令，也没有说明是否使用隔离 profile。
  - 原生窗口只跟随系统 `prefers-color-scheme`（规格 §4），清单没有写明要切换 macOS 外观，而不是只切换工作台 `data-theme`。
  - 未列出 §7.3 的插件市场和设置浮层、§7.7 的浅色浮层 `#FFFFFF`、以及本次新加 hover 的登录提交钮。
  - 没有写证据文件路径，也没有写该证据是否随文档提交。
- **修法**：按规格 §7 把上述表面补进清单；写明 `corepack yarn dev` 或当次实际使用的启动方式；macOS 记 `REAL`，Windows 无真机记 `PENDING` / `BLOCKED`；证据落到单独的验收记录，不把未跑项写成通过。

### N-4 构建成功不能证明 `bg-primary-hover` 已生成

- **位置**：计划第 1063–1068 行 Task 6 Step 1。
- **问题**：Tailwind 对未注册的工具类会静默不生成规则。`build` 退出 0 只能说明编译没有报错。若某一入口漏写 `--color-primary-hover`，`hover:bg-primary-hover` 不会出现在产物里，主按钮 hover 会保持常态色。
- **修法**：build 之后在 client 与 native-ui 产物中检索 `bg-primary-hover` 或 `--primary-hover`，两处都要命中。本轮没有实际执行 build，这一步留到实施时取证。

### N-5 标题注释删掉了「（见 DESIGN.md）」

- **位置**：计划第 197 行把文件头改成 `/* HuaAnWork — 冷中性工程台 Cool-Neutral Workbench */`。现文件头是 `styles.css:1` 的「纸面工作台 Paper Workbench（见 DESIGN.md）」。
- **校准**：子代理将此列为应保留的指针。本文不采纳为缺陷。规格 §6 写明仓外 `HuaAnWork/DESIGN.md` 不在本仓库实施范围内，本仓库以规格和 `styles.css` 为准。规格 §3.3 只要求把「纸面工作台」改成「冷中性工程台」。删掉指向仓外文件的注释与规格一致。若 Owner 希望保留「见规格」之类的指针，可以另加，但不构成返工项。

### N-6 使用独立 worktree 时，计划只写了同步规格和计划

- **位置**：计划第 18 行。
- **问题**：`AGENTS.md` 要求先 `git submodule update --init --recursive` 和 `corepack yarn install --immutable`。workspace 的 typecheck / build 还依赖已构建的本地包产物。计划没有把这些写成 worktree 的前置步骤。
- **修法**：若走 worktree，补上子模块初始化、不可变安装，以及实施前确认依赖产物已存在。在当前主检出实施则不必新增步骤。

### N-7 深色 `--error` 白字对比度的规格数字与复算不一致

- **位置**：规格 §3 第 57 行：「白字对比度分别为不足、`2.25:1` 与 `3.29:1`」。
- **实证**：白字对深色 `--approval` `#D9A441` 复算为 2.25，与原文一致。白字对深色 `--error` `#EB7D70` 复算为 2.73，原文 3.29 不成立。两者都低于 4.5:1，所以「深色必须把白字底拆到 `--error-fill`」的结论仍然成立。`#1F1F1F` 对 `#4F63E8` 复算为 3.36，与 §3.3 一致。
- **修法**：这是规格数字问题，不是计划漏改。建议在 `I-1` 的规格确认步骤里把 `3.29:1` 改成 `2.73:1`。不改计划中的 `--error-fill: #C53E31`。

## 6. 出口条件

计划可以进入 Task 1 之前，必须同时满足：

1. `B-1` 已写入计划：正确区间、保留 `:disabled` 与 `.auth-sidecar`、补上对应断言、改为按选择器编辑。
2. `I-1` 已完成：Owner 确认校准版规格（含 `R-1`、`R-2` 的裁定或明确维持现状），规格与计划已按显式路径提交，`BASE` 与 `git status --short` 基线已记录。
3. `I-2` 的 Task 6 核查已改成基于 `$BASE..HEAD` 的文件清单、非目标 diff、颜色-only diff 形状和 `git diff --check`。
4. `N-1`～`N-4` 建议一并改掉。它们不单独阻断，但 `N-3` 不补的话，§7 真机验收无法按清单复核。

`R-1`、`R-2` 若维持当前规格值与当前控件形态，实施可以继续；计划 Goal 和 Task 6 第 1116 行的验收措辞仍须按裁定改写，否则不能签署「全部 UI 边界 >= 3:1」和「警示色与失败红区分清楚」。

聚焦复审只核对上述写入是否与本文修法一致，不重开 §1 已核实的色值、37 项对比度和基线测试结论。计划修订完成且复审通过之前，准入保持 `ITERATE`。

## 7. 子代理意见的采纳与驳回

| 子代理意见 | 本文处理 |
| --- | --- |
| `.auth-gate` 区间 `2690-2703` 会切进 `:disabled`，且现有测试发现不了 | 采纳为 `B-1`。控制器复核了 `styles.css:2690-2710` 与 `AuthGate.tsx:71,112` |
| 校准版规格与计划未安排提交 | 采纳为 `I-1`。控制器复核了 `2b1f1d2af4` 与工作区规格的检索差异 |
| Task 6 非目标核查在提交后是空检查 | 部分采纳为 `I-2`。驳回「提交后 `git diff` 必然为空」：未提交的误改仍可见。保留的缺口是它不核对 `$BASE..HEAD` |
| 缺少只改颜色的 diff 护栏 | 采纳，并入 `I-2` |
| 测试计数、`AutomationsView` 锚点、控制条第 31 行、真机清单、hover 产物检索、worktree 前置 | 采纳为 `N-1`～`N-4`、`N-6` |
| 标题注释删掉「（见 DESIGN.md）」应视为问题 | 驳回，见 `N-5` |
| 浅色警示色与错误红过近；「UI 边界 >= 3:1」说过头 | 采纳为待裁定 `R-1`、`R-2`，不升为阻断 |
| 恢复条在「系统深色且主题未加载」时次要文字对比度不足 | 不单列。子代理自己的判断是改后优于改前；本轮未复现该运行时路径 |
| 色值、37 项对比度、测试正则、Tailwind 双入口、宿主别名成套定义 | 采纳，写入 §1。对比度由控制器复算；回归测试由控制器在基线实跑 |

## 8. 本轮未做的事

- 未修改计划、规格或任何实现文件。
- 未创建 git commit。
- 未运行 `gen:styles`、workspace `build` 或根目录 `check`。
- 未做真机视觉核验。
- 未在内存里重放 Tailwind 编译；`N-4` 只依据「未注册工具类不会生成规则」这一构建行为，实施时仍须用产物检索取证。

## 9. 修订后聚焦复审与最终准入（2026-12-26）

- **复审基线**：外层仓库 `HEAD` `315c22f3cb087b7989b4205719b44adaf0be59a4`（`master`，Task 0 显式入库 3 份文档，5 个无关既改文件未受污染）。
- **复审方法**：派发独立只读子代理（`Focused Plan Re-Reviewer`，`af020615-06ff-4188-8b14-947db30665bf`）对照 §2–§6 出口条件逐项核验 `HEAD` 上的规格、计划及对应源码/测试/产物；控制器随后交叉实盘反证关键新发现（`src/main.ts:1653`、`src/bin.ts:48-137`、`src/desktop-channel-home.ts:71`、`spec:56`）。
- **首轮意见闭合核验**：
  - **`B-1`（闭合）**：`.auth-gate button[type="submit"]` 锚点已修正为 `2690-2699`，明确保留 `:disabled`（`2701-2704`）与 `.auth-sidecar`（`2706-2710`），补齐对应静态护栏断言（在现 `styles.css` 上唯一命中），并改为按选择器定位编辑。
  - **`I-1`（闭合）**：校准版规格、计划与首轮评审已按显式路径入库 `315c22f3cb`；状态行已更新为「已确认，进入实施」，无关文件未被污染。
  - **`I-2`（闭合）**：Task 6 Step 3 补齐 `tests/auxiliary-window-options.spec.ts`、`tests/electron-runtime.spec.ts`、全部真实读 `styles.css` 的单测及全量 workspace `test`；Step 4 改为基于 `$BASE..HEAD` 的 12 文件精确白名单（经核对与 Task 1–5 `git add` 并集 1:1 吻合）、9 条非目标路径（含 `auxiliary-window-options.ts` 与 `build/`）、`git diff --check`、`git diff --word-diff` 颜色-only 核查及 `build/` 图标环境漂移还原指引。
  - **`R-1`（选项 A，闭合）** 与 **`R-2`（选项 A，闭合）**：规格 §3.3、§4、§5 与计划 Goal、Task 0、Task 6 Step 5 措辞已同步收口，彼此无矛盾。
  - **`N-1` / `N-2` / `N-4` / `N-6` / `N-7`（闭合）**：26 token / 7 条测试计数、`AutomationsView.tsx:91-97`（保第 90 行 JSDoc）、`compatibility-chrome/style.css` 第 32 行与第 25–31 行保护、worktree 前置、规格 `2.73:1` 勘误均已准确落地；Task 6 Step 1 Tailwind 产物校验脚本经语法检查并按 `vite.client.config.ts` / `vite.native-ui.config.ts` 与真实产物转义格式核验无假阳/假阴性。
  - **`N-3`（主体闭合，残余见下 `N-new-1` / `N-new-4a`）**：已改为不触发 `market:prepare` 的启动方式，补充切换 macOS 系统外观、插件市场、设置浮层、兼容浅色 `#FFFFFF` 浮层、`.auth-gate` hover/disabled 与证据路径 `docs/evidence/cool-neutral-palette/acceptance.md`。
- **聚焦复审新发现的 4 项非阻断微瑕（0 B / 0 I / 4 N，均已在计划正文同步收口）**：
  1. **`N-new-1`**：原 Task 6 Step 5 误写 `start:isolated` 可隔离生产/日常 host 状态。控制器核验 `src/main.ts:1653`（默认即 `DSH_DESKTOP_ISOLATED_HOST !== '0'`）、`src/bin.ts:48-137`（不透传未知参数）与 `src/desktop-channel-home.ts:71`（支持 `DSH_HOME`）确认两者共用默认 `DSH_HOME` 与 `userData`。计划已更正为：常规核验先退出日常实例运行 `start`；需真隔离配置/触发向导或未登录门时使用 `DSH_HOME=<tmp>` + Electron `--user-data-dir=<tmp>`。
  2. **`N-new-2`**：Global Constraints 第 18 行残留「待 Task 0 入库」时态，已改为「已在 Task 0 入库」。
  3. **`N-new-3`**：Task 6 Step 4 补充跨 shell / 子代理分步执行时先显式赋值 `BASE=<Task 0 文档基线 SHA>`（变量为空时 git 会 fail-closed 报错）。
  4. **`N-new-4`**：补充 `docs/evidence/cool-neutral-palette/acceptance.md` 落在 Step 4 白名单核查之后且如需入库应单独显式提交；修正 Task 0 引用的 N-7 实际行号（`spec:56`）；精修 Task 3 Step 1 描述为「规格 §4 14 组冷中性变量〔浅色 18 个含 `--radius` / 深色 17 个〕」。
- **最终计划准入**：**`GO`**。首轮 `ITERATE` 出口条件全部闭合，修订后无阻断或同轮应补项，可按 Task 1 → Task 6 启动实施。
- **复审边界声明**：本轮复审未修改规格或产品代码，未运行 `build`、`gen:styles` 或全量单测，未重算首轮 §1 已复算的 37 项对比度，未做真机视觉核验；Windows 原生窗口无真机时继续如实记为 `PENDING / BLOCKED`。
