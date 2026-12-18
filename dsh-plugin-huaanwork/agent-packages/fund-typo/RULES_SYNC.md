# fund-typo 与内置 typo-check 规则同步清单

本文件记录 `dsh-plugin-huaanwork/agent-packages/fund-typo/` 与内置 `dsh-plugin-huaanwork/agent-packages/typo-check/` 的人工对齐基线。内置 `typo-check` 保持字节不变；`fund-typo` 是其独立副本（主路径改为 `report_id → toc → content`，输出加入 15–40 字 `quote` 与 `original`）。两包任一侧改动规则时，必须人工逐项比对并更新本表「人工对齐日期」栏。

- 同步源：`agent-packages/typo-check/skill/SKILL.md`（以及同目录 `persona.md`、`agent.json`）
- 同步目标：`agent-packages/fund-typo/skill/SKILL.md`（以及同目录 `persona.md`）
- 本次人工对齐日期：2026-12-18

| 同步项 | 源锚点（`agent-packages/typo-check/skill/SKILL.md`） | fund-typo 对齐位置 | 人工对齐日期 |
| --- | --- | --- | --- |
| 规则 1：别字 | `### 类别 1：别字（音近/形近误用，含简体中混入零星繁体字）` | `fund-typo/skill/SKILL.md` 检测规则（逐字复制） | 2026-12-18 |
| 规则 2：高频易混字 | `### 类别 2：高频易混字（的/地/得、在/再、做/作、帐/账）` | 同上 | 2026-12-18 |
| 规则 3：多字漏字倒字 | `### 类别 3：多字漏字倒字` | 同上 | 2026-12-18 |
| 规则 4：字词重复 | `### 类别 4：字词重复` | 同上 | 2026-12-18 |
| 规则 5：专名前后不一致 | `### 类别 5：专名前后不一致（含专名大小写不一致）` | 同上 | 2026-12-18 |
| 规则 6a：全角半角混用 | `### 类别 6a：全角半角混用（中文句中半角标点、全角数字）` | 同上 | 2026-12-18 |
| 规则 8：英文拼写错误 | `### 类别 8：英文拼写错误（不含大小写）` | 同上 | 2026-12-18 |
| 明确不报 | `## 明确不报（一律不报）`（含原类别 7 已移除、原类别 6b 默认关闭说明） | 同名小节（逐字复制） | 2026-12-18 |
| 两可词 | `## 两可词（两种写法均正确，不报）`（其他/其它、唯一/惟一；帐/账不是两可词） | 同名小节（逐字复制） | 2026-12-18 |
| lane JSON 输出格式 | `## 输出格式（lane 严格 JSON，不要多余文字）` 的 `findings` JSON 与 canonical 中文标签清单 | 同名小节（逐字复制），主会话另加输出契约 | 2026-12-18 |
| R8 深度降级 | 「边界与降级声明」的 `**深度降级（R8）**` 与第 4 步 `**深度依赖（R8）**` | 同名段（补充 `subagent.maxDepth` 须为 2、报「深度不足」） | 2026-12-18 |
| R9 档位降级 | 「边界与降级声明」的 `**档位降级（R9）**` 与第 2 步 `**命令约束（R9）**` | 同名段（明确主路径 `ask` 可用、本地 DOCX 仅 `smart/full`） | 2026-12-18 |
| Windows pwsh 提取处方 | 第 2 步 Windows 段：`pwsh -EncodedCommand <base64>`、UTF-16LE base64、`System.IO.Compression` 脚本块 | 「本地 DOCX 回退（仅 `smart/full` 档）」完整保留脚本块 | 2026-12-18 |
