# 定期报告数字员工 Phase 1b：集成网关、MCP 与精准工作台 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Phase 1a 的鉴权、零 LLM 与回写基座上交付完整 13 端点 HTTPS 集成网关、按 Scope 裁剪的无状态 `POST /mcp`，以及可登录回跳、跨 DOM 节点安全高亮的 Vue 审核工作台。

**Architecture:** Router 只负责 HTTP 包络和依赖，`integration_service.py` 复用现有报告、UFA、任务、证据与记忆能力并统一 24 KiB 守卫；MCP 传输层与工具注册表分离，工具处理直接调用同一服务层，不经过 loopback HTTP。前端先用结构化结果改造高亮引擎，再由 `useAuditWorkbench` 消费 `issueId` 并处理竞态和降级提示。

**Tech Stack:** 后端 Python ≥3.12、FastAPI、SQLAlchemy、Redis、pytest；前端 TypeScript ~6、Vue 3、Vue Router、Pinia、Vitest/jsdom；不新增第三方依赖。

**Spec:** [定期报告数字员工 × HuaAnWork 平台整合规格 v2.3](../specs/2026-12-13-fund-report-digital-employee-integration-design.md) §3.2–3.5、§4.3 D11、§5 Phase 1b、§6 #2–#4；前置计划为 `2026-12-13-fund-report-phase1a-deterministic-core.md`。

## Global Constraints

- 工作仓库为 `/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工`；相对路径均从仓库根目录开始。后端命令在 `backend/`，前端命令在 `frontend/`。
- 只有 Phase 1a 的全部行为测试、真实迁移往返和全量 pytest 通过后才开始本计划；执行时复用同一 `feat/fund-report-integration` 分支，不另建辅助 worktree。
- 当前分支既存知识库 PDF 删除不属于本功能，不得还原、暂存或提交；`backend/.env` 只读，不得覆盖。
- 集成 API 为 `/api/v1/integration/*` 共 13 个端点。Phase 1a 已交付 #3 重跑、#11 回写，以及只返回 `llm_mode` 的 #1 health。本计划新增其余 10 个端点，并扩展已有 health，不重复注册 #1、#3、#11。
- 所有集成端点统一 `{"ok": true, "result": ...}` / `{"ok": false, "code": "...", "error": "中文原因"}`；认证/权限/冲突/限流分别使用 401/403/409/429。
- 列表与正文响应的 `json.dumps(..., ensure_ascii=False).encode("utf-8")` 必须 ≤24,576 字节；不能用 Python 字符数代替 UTF-8 字节数。
- 生产 `APP_DEBUG=False` 且 `INTEGRATION_WEB_BASE_URL=""` 时，`workbench_url` / `workbench_issue_url` 必须为 `null`；不得输出 `localhost` 或相对 `/audit/...`。
- `POST /mcp` 位于根路径，不能注册成 `/api/mcp`；仅支持无状态 Streamable HTTP JSON-RPC 2.0 子集：`initialize` `2024-11-05`、`notifications/initialized` HTTP 202、`ping`、`tools/list`、`tools/call`。
- MCP 不支持 server-initiated SSE、`Mcp-Session-Id` 状态、`resources/*` 或 `prompts/*`；`tools/list` 按当前 API Key Scopes 与角色动态裁剪，越权调用必须拒绝。
- 上传仅 `.docx/.pdf`、≤50 MiB，基金权限实时校验；集成重跑 `force_rerun=true` 仍只允许 `rule_admin+`。
- 前端只能用 `document.createElement('mark')` 与 Text DOM 操作生成高亮，禁止 `innerHTML` 拼接 quote；`startOffset` 是后端 `section.full_text` 坐标，仅用于重复命中近似消歧。
- 高亮未命中但章节命中时提示精确文案「未精确定位到原句，已定位至所属章节」，不得将失败写成离线演示或模态错误。
- 不修改现有 `typo-check`、HuaAnWork 桌面运行时或上游子模块；这些属于 Phase 2。
- 每任务先红后绿并单独提交；本计划本身不授权当前会话提交、推送、建 PR 或发布。

---

## 1. 跨任务接口与数据契约

### 1.1 统一分页守卫

`app/services/integration_service.py` 产出并供 HTTP/MCP 共用：

```python
import json
from typing import Any, Callable

MAX_PAYLOAD_BYTES = 24_576


def payload_size(payload: dict[str, Any]) -> int:
    return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


def cap_paginated_payload(
    items: list[dict[str, Any]],
    *,
    total: int,
    next_cursor: str | None = None,
    max_bytes: int = MAX_PAYLOAD_BYTES,
    cursor_for: Callable[[dict[str, Any]], str] | None = None,
) -> dict[str, Any]:
    kept = list(items)
    while True:
        cursor = None
        if kept:
            if cursor_for is not None:
                cursor = str(cursor_for(kept[-1]))
            elif "id" in kept[-1]:
                cursor = str(kept[-1]["id"])
            else:
                cursor = next_cursor
        payload = {
            "items": kept,
            "total": total,
            "next_cursor": cursor,
            "truncated": len(kept) < len(items),
        }
        if payload_size(payload) <= max_bytes:
            return payload
        if len(kept) == 1:
            raise ValueError("single integration payload exceeds 24576 bytes")
        kept.pop()
```

调用方在收缩前已按稳定顺序取足候选；`next_cursor` 必须指向 `kept` 最后一项，而不是被丢弃项。实际实现时在循环内用 `cursor_for(kept[-1])` 重算，避免客户端跳过数据。单条正文超过预算由 sections 专用字符切片处理，不能丢成空响应。

### 1.2 工具注册表

`app/services/mcp_tools.py` 固定 14 个公开工具；`sections` 的一个 HTTP 端点按 `mode` 拆为 toc/content 两个 MCP 工具：

| Tool | Scope | 调用目标 |
| --- | --- | --- |
| `get_integration_health` | `metrics:read` | #1 health |
| `upload_and_audit` | `reports:audit` | #2 upload-and-audit |
| `trigger_audit` | `reports:audit` | #3 audit |
| `get_audit_status` | `reports:read` | #4 task |
| `list_reports` | `reports:read` | #5 reports |
| `get_report_summary` | `reports:read` | #6 summary |
| `get_sections_toc` | `reports:read` | #7 `mode=toc` |
| `get_sections_text` | `reports:read` | #7 `mode=content` |
| `query_audit_issues` | `reports:read` | #8 issues |
| `get_ufa_summary` | `reports:read` | #9 ufa-summary |
| `get_evidence_pack` | `evidence:read` | #10 evidence-pack |
| `write_external_issues` | `issues:write_external` | #11 external-issues |
| `get_daily_brief` | `metrics:read` | #12 daily brief |
| `export_confirmed_memory` | `memory:read` | #13 memory export |

```python
from dataclasses import dataclass
from typing import Any, Awaitable, Callable


@dataclass(frozen=True)
class McpToolSpec:
    name: str
    description: str
    input_schema: dict[str, Any]
    required_scope: str
    handler: Callable[..., Awaitable[dict[str, Any]]]


from app.services.api_key_service import effective_scopes


def list_tools_for_scopes(scopes: set[str]) -> list[dict[str, Any]]:
    return [
        {
            "name": spec.name,
            "description": spec.description,
            "inputSchema": spec.input_schema,
        }
        for spec in TOOL_REGISTRY.values()
        if spec.required_scope in scopes
    ]
```

工具结果采用 `{content: [{type: "text", text: json.dumps(result, ensure_ascii=False)}]}`；业务错误采用同结构加 `isError: true`，协议错误用 JSON-RPC error。任何文本结果同样执行 24,576 字节检查。

### 1.3 前端高亮结果

Phase 1b 用结构化结果替代旧布尔值，解决“降级返回 false”与“DOM 尚未就绪需要重试”的冲突：

```ts
export type HighlightFocusReason =
  | 'issue-not-found'
  | 'no-anchor'
  | 'quote-not-found'
  | 'superseded'

export interface HighlightFocusResult {
  ok: boolean
  containerFocused: boolean
  reason?: HighlightFocusReason
  target: Element | null
  marks: HTMLElement[]
}
```

`ok=true` 表示精确 quote 高亮或旧表格/无 quote 数据的容器定位成功；`containerFocused=false` 才表示需要等待 DOM 后重试。旧 `focusIssueHighlight` 的所有断言同步迁移，不保留模糊布尔兼容分支。

### 1.4 后端集成测试客户端

Task 1 在 `backend/tests/conftest.py` 增加以下完整测试适配器和 fixture。它只包装现有 `unauthenticated_client`，不使用会绕过真实 `get_integration_user` / `get_current_user` 的 `client/reviewer_client`：

```python
@dataclass
class IntegrationTestClient:
    client: TestClient
    db: Session
    user: User
    api_key: IntegrationApiKey
    raw_key: str

    def request(self, method: str, url: str, **kwargs):
        headers = dict(kwargs.pop("headers", {}))
        headers.setdefault("Authorization", f"Bearer {self.raw_key}")
        return self.client.request(method, url, headers=headers, **kwargs)

    def get(self, url: str, **kwargs):
        return self.request("GET", url, **kwargs)

    def post(self, url: str, **kwargs):
        return self.request("POST", url, **kwargs)


@pytest.fixture
def api_key_client(db, unauthenticated_client):
    from app.models.models import IntegrationApiKey
    from app.services.api_key_service import ALL_SCOPES, generate_api_key

    user = seed_user(db, username="integration-admin", role="admin", allowed_fund_codes=None)
    raw_key, prefix, digest = generate_api_key()
    api_key = IntegrationApiKey(
        user_id=user.id, name="集成测试", key_prefix=prefix, key_hash=digest,
        scopes=sorted(ALL_SCOPES), created_by=user.id,
    )
    db.add(api_key)
    db.commit()
    db.refresh(api_key)
    return IntegrationTestClient(unauthenticated_client, db, user, api_key, raw_key)


@pytest.fixture
def read_only_key(db, api_key_client):
    api_key_client.api_key.scopes = ["reports:read"]
    db.commit()
    return api_key_client.raw_key
```

`@dataclass`、`TestClient`、`Session`、`User`、`IntegrationApiKey` 的导入放在 `conftest.py` 现有导入区；`IntegrationApiKey` 也可像示例一样保持在 fixture 内局部导入，避免旧测试收集阶段产生循环导入。

## 2. 文件职责与任务依赖

| 文件 | 动作 / 职责 | 任务 |
| --- | --- | --- |
| `backend/app/services/integration_service.py`、`schemas/integration.py` | 分页、DTO、报告/任务/证据/简报服务 | 1–5 |
| `backend/app/routers/{integration,tasks,reports}.py`、`routers/tasks.py` | 12 个新增 HTTP 端点、真实异步任务与归属 | 1–5 |
| `backend/app/services/memory_service.py` | confirmed 目录专用只读导出与哈希 | 5 |
| `backend/app/services/mcp_tools.py`、`routers/mcp_server.py` | 工具注册、Scope 裁剪、JSON-RPC 传输 | 6 |
| `frontend/src/api/report.ts` | `highlight_pos` 完整映射 | 7 |
| `frontend/src/utils/redirect.ts`、`views/LoginView.vue`、`router/index.ts` | 同源深链接回跳 | 7 |
| `frontend/src/views/audit-workbench/{issuePresentation,auditPanelClassification,highlight,useAuditWorkbench}.ts`、`views/AuditWorkbenchView.vue` | 来源、TreeWalker 高亮、issueId 编排 | 7–9 |
| `backend/app/services/{channel_l_runtime,audit_pipeline,external_issue_writer}.py` 及对应测试 | Phase 1a 延期 Minor 首批 M6/M7/M17a | 0 |
| `backend/tests/test_phase1b_*.py`、前端相关 `*.spec.ts` | 全行为与安全负例 | 1–10 |
| `docs/evidence/fund-report-phase1b.md` | API/MCP/浏览器全链证据 | 10 |

依赖：`Task 0 → Task 1 → Task 2 → Task 3 → Task 4 → Task 5 → Task 6`；前端 `Task 7 → Task 8 → Task 9` 可在后端任务完成后串行实施；`Task 10` 最后。不要并发编辑 `integration.py` 或 `useAuditWorkbench.ts`。

## Task 0: Phase 1a 延期 Minor 首批收口

> 2026-12-14 Owner 裁定：Phase 1a 独立评审剩余 9 项 Minor（FR-M2、FR-M6、FR-M7、FR-M8、FR-M9、FR-M12、FR-M13、FR-M17、FR-M19）延至本阶段，不阻塞 Phase 1a 本地集成；延期不等于销账。FR-M17 拆为锁边界 **FR-M17a** 与 test-only 枚举 **FR-M17b**。FR-M6、FR-M7、FR-M17a 为本 Task 首批；其余项须在 Task 10 全量门禁前关闭，或取得 Owner 再次延期的显式裁定。完整发现见 `2026-12-14-fund-report-phase1a-code-review.md` §五/§9.2。

**Files:**
- Modify: `backend/app/services/channel_l_runtime.py`（M6）、`backend/app/services/audit_pipeline.py`（M7）、`backend/app/services/external_issue_writer.py`（M17a）
- Test: `backend/tests/test_channel_l_runtime_filter.py`、`backend/tests/test_phase1a_zero_llm_pipeline.py`、`backend/tests/test_phase1a_external_issue_writer.py`
- Modify: `backend/app/services/text_quote_gate.py` / 对应测试（M17b，普通组）

- [ ] **Step 1: M6 补 Channel L 服务入口与 worker 零 LLM 红测/守卫**

覆盖 `start_run` 直调与 worker 执行预排队行时翻转 `SERVER_ZERO_LLM_MODE` 两条路径；断言零 LLM 调用、无新 queued 副作用，执行侧明确以零 LLM 状态终止，不得被 `_compute_one` 吞成普通「[未复核] LLM 复核异常」。保留 `LLMClient` 最终守卫作为防线，不以它替代服务入口语义。

- [ ] **Step 2: M7 修正零 LLM 进度信号**

零 LLM 下不得发送暗示 LLM 提取实际完成的 `llm_extraction` 0.4→1.0 与普通 scan-log 子阶段；改为显式 skipped 事件或不发该阶段，并钉住标准模式行为不变。测试同时断言进度顺序、skip 标记和零 LLM 调用数。

- [ ] **Step 3: M17a 在任何新增 `auto_commit=False` 生产调用方之前关闭锁边界**

当前唯一生产路由传 `auto_commit=True`，本项不是 Phase 1a 回归。新增复用前必须让调用方 commit 仍处于同一互斥边界内，或以编译期/运行时约束禁止不安全的 `auto_commit=False` 生产调用；补并发负例证明锁不会在持久化前释放。不得仅改文档或新增另一个调用方-wrapper 继续提前放锁。

**普通组跟踪（非 Task 0 前置，随 Task 1–9 关闭）**

| 发现 | Phase 1b 承接与关闭判据 |
| --- | --- |
| FR-M2 | 吊销/过期认证失败对外口径不形成可区分 oracle；保留内部审计可辨识度并补响应测试。 |
| FR-M8 | `memory_service.propose_from_chat` 增加与兄弟入口一致的服务级零 LLM 守卫；直调负例证明不依赖 router 偶然保护。 |
| FR-M9 | `tasks.py` Redis 回填改为 CAS/等效原子方案；并发旧值不得覆盖新值。 |
| FR-M12 | 删除零调用者的 `merge_issues_to_task`，或对齐当前含 `issue_source` 的合并键与迭代消除语义；不得保留已知陷阱实现。 |
| FR-M13 | 修正 NULL-source 静默丢弃与 `saved_count` 虚高；删除不可达 `skipped_foreign` 或恢复真实可达语义，并保留 base 既有说明。 |
| FR-M17b | `QUOTE_REJECT_REASONS` 要么成为产品拒绝路径实际使用的单一枚举，要么移回测试；冻结集合不得继续只靠无生产引用的常量。 |
| FR-M19 | 删除不可达防御分支/文档化不可达不变量，或让边界真实可达并补行为测试；不得用不可测分支冒充覆盖。 |

普通组允许随相邻任务小步关闭，但每项关闭必须附行为测试与对应提交；Task 10 证据须逐项引用关闭提交，仍开放项须附 Owner 新裁定。另有 **AGENTS.md 债 #8** 的既有前端 `Report.auditVerdict` 构建错误不属于上述 9 项，须在 Task 7 前或 Task 7 首批关闭，不能以 Phase 1a 前端零差异为由判构建通过。

## Task 1: 24 KiB 守卫、游标与任务状态契约

**Files:**
- Modify: `backend/app/schemas/integration.py`
- Create: `backend/app/services/integration_service.py`
- Modify: `backend/app/routers/tasks.py:27-206`, `backend/app/routers/integration.py`
- Test: `backend/tests/test_phase1b_pagination.py`, `backend/tests/test_phase1b_tasks.py`
- Modify: `backend/tests/conftest.py`

**Interfaces:**
- Consumes: Phase 1a `init_task(..., report_id=...)`、`require_report_access()`、集成包络。
- Produces: `MAX_PAYLOAD_BYTES`、`payload_size()`、`cap_paginated_payload()`、`get_task_status()`；端点 #4。

- [ ] **Step 1: 写 UTF-8、游标与越权红测**

```python
# backend/tests/test_phase1b_pagination.py
from app.services.integration_service import MAX_PAYLOAD_BYTES, cap_paginated_payload, payload_size


def test_paginated_payload_counts_utf8_bytes_and_rewinds_cursor():
    items = [{"id": str(index), "title": "基金" * 1000} for index in range(20)]
    result = cap_paginated_payload(items, total=20, next_cursor="19")
    assert payload_size(result) <= MAX_PAYLOAD_BYTES
    assert 0 < len(result["items"]) < len(items)
    assert result["truncated"] is True
    assert result["next_cursor"] == result["items"][-1]["id"]


def test_single_oversized_item_fails_loudly():
    try:
        cap_paginated_payload([{"id": "x", "text": "汉" * 9000}], total=1)
    except ValueError as exc:
        assert "24576" in str(exc)
    else:
        raise AssertionError("oversized single item must not silently disappear")
```

任务测试预置两个用户的报告与任务：有权限响应含 `task_id/report_id/state/current_stage/progress_pct/issues_found/error/poll_hint_sec=2`，无权限 403 `FORBIDDEN_FUND`，Redis 缺失记录从 `AuditSession/Report` 返回最后持久化状态而不是无权限公开。

- [ ] **Step 2: 确认守卫和任务归属检查失败**

Run: `pytest tests/test_phase1b_pagination.py tests/test_phase1b_tasks.py -q`
Expected: FAIL，服务函数不存在，旧任务 payload 无报告归属且集成任务路由未注册。

- [ ] **Step 3: 实现守卫、稳定游标与任务读模型**

按 §1.1 实现守卫。报告、问题、章节调用方分别传入返回 `report_id`、`issue_id`、`section_id` 的 `cursor_for`；测试中的通用 `id` 项使用内置回退。每当预算收缩时都从 `kept[-1]` 重算游标，不得继续返回被裁掉最后一项的游标。同步把 §1.4 的 `IntegrationTestClient`、`api_key_client`、`read_only_key` 加入 `backend/tests/conftest.py`。

`get_task_status()` 读取 `audit:task:{task_id}` 后先取 `report_id` 并调用 `require_report_access`；`progress_pct = round(latest_stage.progress * 100)`，限制到 0–100。Redis 不可用时用 `AuditSession.id/report_id/status/created_at` 和 `Report.status` 构造持久化降级，`poll_hint_sec=2`。`complete_task/fail_task` 保留 `report_id`，不得在更新字典时丢掉。

- [ ] **Step 4: 跑绿定向测试**

Run: `pytest tests/test_phase1b_pagination.py tests/test_phase1b_tasks.py tests/test_phase1a_integration_audit.py -q`
Expected: PASS，中文多字节载荷不越界，跨基金任务读取被拒绝。

- [ ] **Step 5: 提交**

```bash
git add backend/app/schemas/integration.py backend/app/services/integration_service.py backend/app/routers/tasks.py backend/app/routers/integration.py backend/tests/conftest.py backend/tests/test_phase1b_pagination.py backend/tests/test_phase1b_tasks.py
git commit -m "feat: add bounded integration task queries"
```

## Task 2: 幂等上传与真实异步审核

**Files:**
- Modify: `backend/app/services/integration_service.py`, `backend/app/routers/integration.py`, `backend/app/routers/reports.py:466-620`
- Create: `backend/app/services/integration_idempotency.py`
- Test: `backend/tests/test_phase1b_upload_audit.py`

**Interfaces:**
- Consumes: `save_upload_file()`、`DocumentClassifier`、`require_fund_code_access()`、Phase 1a `schedule_audit_pipeline()`。
- Produces: `upload_and_audit()`、Redis 幂等记录、端点 #2；`schedule_extraction_pipeline()` 真异步上传审核。

- [ ] **Step 1: 写幂等冲突、文件边界与秒回红测**

```python
# backend/tests/test_phase1b_upload_audit.py
from io import BytesIO
import pytest
from docx import Document
from app.services import integration_service

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@pytest.fixture
def uploaded_docx():
    buffer = BytesIO()
    document = Document()
    document.add_heading("年度报告", level=1)
    document.add_paragraph("本基金力争稳健收益，过往业绩不预示未来表现。")
    document.save(buffer)
    return buffer.getvalue()


@pytest.fixture
def scheduled_pipelines(monkeypatch):
    calls = []

    def fake_schedule(task_id, report_id):
        calls.append({"task_id": task_id, "report_id": report_id})

    monkeypatch.setattr(integration_service, "schedule_extraction_pipeline", fake_schedule)
    return calls


def test_same_idempotency_key_and_hash_returns_original_report(
    api_key_client, uploaded_docx, scheduled_pipelines
):
    headers = {"Authorization": f"Bearer {api_key_client.raw_key}"}
    first = api_key_client.post(
        "/api/v1/integration/reports/upload-and-audit",
        headers=headers,
        files={"file": ("000001_年度报告.docx", uploaded_docx, DOCX_MIME)},
        data={"idempotency_key": "client-2026-annual-v1"},
    )
    second = api_key_client.post(
        "/api/v1/integration/reports/upload-and-audit",
        headers=headers,
        files={"file": ("000001_年度报告.docx", uploaded_docx, DOCX_MIME)},
        data={"idempotency_key": "client-2026-annual-v1"},
    )
    assert first.status_code == second.status_code == 200
    assert first.json()["result"] == second.json()["result"]
    assert len(scheduled_pipelines) == 1
    assert first.elapsed.total_seconds() < 2
```

补充：同 key 不同字节返回 409 `IDEMPOTENCY_CONFLICT`；`.doc`、非 DOCX/PDF、>50 MiB、基金白名单外均拒绝；Redis 宕机响应包含 `idempotency_persisted=false` 并写 warning；测试调度函数只记录 coroutine 并主动关闭，验证业务函数未被 HTTP 响应等待。

- [ ] **Step 2: 确认旧上传不审核且无幂等**

Run: `pytest tests/test_phase1b_upload_audit.py -q`
Expected: FAIL，旧上传接受 `.doc`、不触发审核、无幂等冲突。

- [ ] **Step 3: 实现流式哈希、Redis 幂等与调度**

上传先以 1 MiB chunk 读 `UploadFile` 并同步计算 SHA-256，累计 >`50 * 1024 * 1024` 即 413 `FILE_TOO_LARGE`，再把流 seek 回 0 交给现有安全保存；不得一次性读入 50 MiB 到内存。先用随机 token 写入 pending 预约，防止并发请求都启动审核：

```python
reservation = json.dumps({"file_sha256": digest, "idempotency_state": "pending", "token": token}, ensure_ascii=False)
reserved = redis.set(
    f"integration:idem:{user.id}:{idempotency_key}",
    reservation, nx=True, px=86_400_000,
)
```

未抢到预约时读取既有值：同 hash 且含 `report_id/task_id` 的 final 记录直接返回原结果；同 hash pending 返回 409 `IDEMPOTENCY_IN_PROGRESS`；不同 hash 无论状态都返回 409 `IDEMPOTENCY_CONFLICT`。文件保存、Report 持久化与任务调度全部成功后，用以下条件覆盖 final，不能让其它请求的占位被误改：

```python
record = json.dumps({
    "file_sha256": digest, "idempotency_state": "done", "token": token,
    "report_id": str(report.id), "task_id": task_id,
    "state": "审核中", "workbench_url": build_workbench_url(report.id),
}, ensure_ascii=False)
updated = redis.eval(
    """
    local current = redis.call('get', KEYS[1])
    if not current then return 0 end
    local owner = cjson.decode(current)
    if owner.token ~= ARGV[2] then return 0 end
    redis.call('set', KEYS[1], ARGV[1], 'PX', 86400000)
    return 1
    """,
    1, f"integration:idem:{user.id}:{idempotency_key}", record, token,
)
if updated != 1:
    raise RuntimeError("idempotency reservation lost before completion")
```

业务失败时只用 compare-token-and-delete Lua 释放自己的 pending；调度已成功但 final 覆盖失败时保留 Report/task_id 并在审计错误中标记结果不确定，不得再创建一个补偿 Report。Redis 不可用走明确无幂等降级，不宣称已去重。

上传创建 `Report` 后调用 `schedule_extraction_pipeline(task_id: str, report_id: str)`；该包装内部用 `asyncio.create_task(run_extraction_pipeline(task_id, report_id))` 调度，捕获异常并 `fail_task`。HTTP 返回 `{report_id, task_id, state, workbench_url, idempotency_persisted}`；测试用 Step 1 的同名 spy 替代包装，不依赖 Starlette `BackgroundTasks`。

- [ ] **Step 4: 跑绿上传测试与旧上传回归**

Run: `pytest tests/test_phase1b_upload_audit.py tests/test_reports.py -q`
Expected: PASS，同 key 不重复建报告，非法文件和越权基金被拒绝，调度在响应后独立运行。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/integration_service.py backend/app/services/integration_idempotency.py backend/app/routers/integration.py backend/app/routers/reports.py backend/tests/test_phase1b_upload_audit.py
git commit -m "feat: add idempotent upload and audit integration"
```

## Task 3: 报告列表与摘要

**Files:**
- Modify: `backend/app/services/integration_service.py`, `backend/app/routers/integration.py`
- Test: `backend/tests/test_phase1b_reports.py`

**Interfaces:**
- Consumes: `filter_reports_query()`、Task 1 游标守卫、Phase 1a URL 构造。
- Produces: `list_reports()`、`get_report_summary()`；端点 #5/#6。

- [ ] **Step 1: 写筛选、白名单与来源聚合红测**

```python
# backend/tests/test_phase1b_reports.py
from datetime import date
from types import SimpleNamespace
import pytest
from tests.conftest import seed_fund, seed_issue, seed_report
from app.core.config import settings


@pytest.fixture
def seeded_integration_reports(db, monkeypatch):
    monkeypatch.setattr(settings, "INTEGRATION_WEB_BASE_URL", "https://fund.internal")
    fund = seed_fund(db, code="000001")
    report = seed_report(db, fund, report_type="年报")
    report.period_end = date(2026, 12, 31)
    seed_issue(db, report, issue_source="banned_word", severity="danger", title="禁用词：保本")
    seed_issue(db, report, issue_source="huaanwork_compliance", severity="warning", title="收益承诺表述")
    db.commit()
    return SimpleNamespace(report_id=str(report.id), fund_id=str(fund.id))


def test_report_list_filters_and_summary_groups_new_sources(api_key_client, seeded_integration_reports):
    response = api_key_client.get(
        "/api/v1/integration/reports?fund_code=000001&report_type=annual&period=2026&issue_level=danger"
    )
    assert response.status_code == 200
    result = response.json()["result"]
    assert result["total"] == 1
    assert result["items"][0]["fund_code"] == "000001"
    assert set(result["items"][0]) <= {
        "report_id", "fund_code", "report_type", "period_end", "status",
        "issue_counts", "created_at", "workbench_url",
    }

    summary = api_key_client.get(
        f"/api/v1/integration/reports/{seeded_integration_reports.report_id}/summary"
    ).json()["result"]
    assert summary["issues_by_source"]["banned_word"]["danger"] == 1
    assert summary["issues_by_source"]["huaanwork_compliance"]["warning"] == 1
    assert summary["workbench_url"].startswith("https://fund.internal/audit/")
```

增加 `fund_accountant` 白名单收缩后列表立刻为空/摘要 403、生产空 URL 为 `None`、列表 24 KiB 游标翻页无重复无遗漏测试。

- [ ] **Step 2: 运行并确认端点缺失**

Run: `pytest tests/test_phase1b_reports.py -q`
Expected: FAIL，#5/#6 返回 404 或缺新来源聚合。

- [ ] **Step 3: 实现瘦身列表与二维聚合**

列表从 `filter_reports_query(db.query(Report), user)` 开始，复用 `REPORT_TYPE_GROUPS` 的映射但不让 Router 手写过时 join。`issue_level` 用 `EXISTS` 子查询过滤；排序固定 `created_at DESC, id DESC`，游标为 `(created_at.isoformat(), id)` 的 URL-safe base64 JSON，下一页严格 `<` 该排序键。列表不返回 `raw_text/content_html/parsed_structure`。

摘要使用一次 `GROUP BY issue_source, severity, status` 查询构造：

```python
issues_by_source: dict[str, dict[str, int]] = {}
for source, severity, status, count in rows:
    if status == "已消除":
        continue
    by_severity = issues_by_source.setdefault(source, {})
    by_severity[severity] = by_severity.get(severity, 0) + count
```

实际实现只调用一次 `setdefault` 取得 `by_severity`，再累加当前行。结果含报告元数据、状态、UFA 章节摘要、来源×严重度计数和 `workbench_url`。

- [ ] **Step 4: 跑绿报告测试**

Run: `pytest tests/test_phase1b_reports.py tests/test_phase1b_pagination.py -q`
Expected: PASS，筛选与白名单实时生效，新来源计数准确，连续游标页完整。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/integration_service.py backend/app/routers/integration.py backend/tests/test_phase1b_reports.py
git commit -m "feat: add scoped integration report views"
```

## Task 4: 章节目录/正文、问题游标与 UFA 摘要

**Files:**
- Modify: `backend/app/services/integration_service.py`, `backend/app/routers/integration.py`
- Create: `backend/app/services/integration_sections.py`
- Test: `backend/tests/test_phase1b_sections_issues.py`, `backend/tests/test_phase1b_ufa_summary.py`

**Interfaces:**
- Consumes: `report.parsed_structure["sections"]`、`filter_issues_query()`、现有 UFA 结果模型与 `build_passed_chapter_distribution()`。
- Produces: `get_sections()`、`query_issues()`、`get_ufa_summary()`；端点 #7/#8/#9。

- [ ] **Step 1: 写目录提示、正文切片、问题深链与 Top 规则红测**

```python
# backend/tests/test_phase1b_sections_issues.py
import json
import pytest
from tests.conftest import seed_fund, seed_issue, seed_report
from app.core.config import settings


@pytest.fixture
def report_with_sections(db, monkeypatch):
    monkeypatch.setattr(settings, "INTEGRATION_WEB_BASE_URL", "https://fund.internal")
    report = seed_report(db, seed_fund(db), report_type="年报")
    report.parsed_structure = {"sections": [
        {
            "id": "sec_1", "title": "管理人报告", "level": 1,
            "full_text": "本基金力争稳健收益。" * 6000,
            "paragraphs": [{"type": "text", "text": "本基金力争稳健收益。" * 6000}],
        },
        {
            "id": "sec_2", "title": "财务报表附注", "level": 1,
            "full_text": "项目 金额 净值 1000000",
            "paragraphs": [
                {"type": "table", "text": "项目 金额"},
                {"type": "table", "text": "净值 1000000"},
                {"type": "table", "text": "资产 2000000"},
                {"type": "text", "text": "附注"},
            ],
        },
    ]}
    seed_issue(db, report, issue_source="huaanwork_typo", title="稳健收溢", description="错别字")
    db.commit()
    return report


def test_sections_content_respects_utf8_budget_and_issue_urls(api_key_client, report_with_sections):
    toc = api_key_client.get(
        f"/api/v1/integration/reports/{report_with_sections.id}/sections?mode=toc"
    ).json()["result"]
    assert toc["items"][0]["content_hint"] in {"text", "table_heavy"}
    assert set(toc["items"][0]) == {"section_id", "title", "level", "char_count", "content_hint"}

    content = api_key_client.get(
        f"/api/v1/integration/reports/{report_with_sections.id}/sections?mode=content&section_ids=sec_1&offset=0"
    ).json()["result"]
    assert content["items"][0]["section_id"] == "sec_1"
    assert content["next_offset"] > 0
    assert len(json.dumps(content, ensure_ascii=False).encode()) <= 24_576

    issues = api_key_client.get(
        f"/api/v1/integration/reports/{report_with_sections.id}/issues?issue_source=huaanwork_typo"
    ).json()["result"]
    assert issues["items"][0]["workbench_issue_url"].endswith("?issueId=" + issues["items"][0]["issue_id"])
```

`content_hint` 的确定性规则固定为：章节的 `paragraphs` 中 `type="table"` 的字符数占全部 `full_text` ≥60%，或表格段落数 ≥3 且占总段落数 ≥50%，即 `table_heavy`，否则 `text`；测试各写一个边界。UFA 测试断言 `rules_total/passed/failed/skipped/status_counts/top_failed_rules/chapter_distribution`，Top 按失败数降序、rule_code 升序，最多 10 个。

- [ ] **Step 2: 确认章节与扩展查询未实现**

Run: `pytest tests/test_phase1b_sections_issues.py tests/test_phase1b_ufa_summary.py -q`
Expected: FAIL，目录无 hint、正文无分页、问题无 cursor/source 过滤、UFA 无 Top。

- [ ] **Step 3: 实现三个只读服务**

目录仅从 `parsed_structure.sections` 取字段，不回传 `full_text/paragraphs`。正文按 `section_ids` 白名单与 `offset` 字符位置切片，使用循环扩大结束位置直到 UTF-8 包装接近但未超过 24,576；`next_offset` 是原文 Python 字符索引，响应明确 `offset_encoding="unicode_codepoint"`，不得按 UTF-8 字节位置切半个字符。

问题按 `severity/issue_source/status/section` 过滤，经 `filter_issues_query` 后固定 `created_at DESC, id DESC` 游标；DTO 含 `issue_id/report_id/section/title/severity/status/issue_source/element_type/description/ai_suggestion/highlight_pos/workbench_issue_url`，但不返回人工备注以外的内部字段。

UFA 汇总复用现有结果行与通过章节分布，集成 DTO 显式映射为 `rules_total=sum(rules_total)`、`passed=sum(rules_passed)`、`failed=sum(rules_failed)`、`skipped=sum(rules_skipped)`，并保留 `status_counts` 和 `chapter_distribution=passed_chapter_distribution`。Top 失败规则新增：

```python
top_failed_rules = (
    db.query(UFAReconciliationResult.rule_code, func.count().label("failed"))
    .filter(UFAReconciliationResult.report_id == report.id, UFAReconciliationResult.status == "failed")
    .group_by(UFAReconciliationResult.rule_code)
    .order_by(func.count().desc(), UFAReconciliationResult.rule_code.asc())
    .limit(10)
    .all()
)
```

执行时按模型真实状态值校准 `"failed"`，若既有汇总使用 `"失败"`，复用其常量而不另造第二套映射。

- [ ] **Step 4: 跑绿只读端点测试**

Run: `pytest tests/test_phase1b_sections_issues.py tests/test_phase1b_ufa_summary.py tests/test_phase1b_pagination.py -q`
Expected: PASS，正文与问题均不超 24 KiB，深链接在生产配置为空时为 `null`，Top 排序稳定。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/integration_service.py backend/app/services/integration_sections.py backend/app/routers/integration.py backend/tests/test_phase1b_sections_issues.py backend/tests/test_phase1b_ufa_summary.py
git commit -m "feat: expose bounded report sections and findings"
```

## Task 5: 健康、证据包、每日简报与 confirmed 记忆导出

**Files:**
- Modify: `backend/app/services/integration_service.py`, `backend/app/services/memory_service.py`, `backend/app/services/audit_metrics.py`, `backend/app/routers/integration.py`, `backend/app/routers/analytics.py`
- Create: `backend/app/services/disclosure_service.py`
- Test: `backend/tests/test_phase1b_health_evidence_brief.py`, `backend/tests/test_phase1b_memory_export.py`

**Interfaces:**
- Consumes: `UFARulesManager.status()`、`get_current_ruleset_revision()`、`assemble_evidence_pack()`、`assemble_recon_only_pack()`、`compute_recent_audit_quality()`。
- Produces: 端点 #1/#10/#12/#13；`export_confirmed_memories()` 只读 confirmed 文件并返回 `content_sha256`。

- [ ] **Step 1: 写证据上限、简报权限与记忆同名红测**

```python
# backend/tests/test_phase1b_memory_export.py
import hashlib
from app.core.config import Settings
from app.services.memory_service import export_confirmed_memories


def test_export_reads_only_confirmed_file_when_pending_has_same_name(tmp_path, monkeypatch):
    root = tmp_path / "docs" / "knowledge_base" / "memory"
    (root / "pending").mkdir(parents=True)
    (root / "confirmed").mkdir(parents=True)
    (root / "pending" / "same.md").write_text("pending secret", encoding="utf-8")
    confirmed_bytes = "---\nname: same\n---\nconfirmed public corpus".encode()
    (root / "confirmed" / "same.md").write_bytes(confirmed_bytes)
    monkeypatch.setattr(Settings, "repo_root", property(lambda self: tmp_path))

    items = export_confirmed_memories()
    assert len(items) == 1
    assert items[0]["content"] == confirmed_bytes.decode()
    assert items[0]["content_sha256"] == hashlib.sha256(confirmed_bytes).hexdigest()
    assert "pending secret" not in items[0]["content"]
```

健康响应断言 `llm_mode/ufa_rules_count/ruleset_revision/banned_words_count/banned_words_enabled/scanner_configured/scanner_running`；禁用词计数固定为 `annual/semi/quarterly` 三快照按 `(code,name,content)` 去重后的总数，避免重复配置虚增。`scanner_configured` 表示扫描目录已配置，`scanner_running` 表示扫描循环存活；未配置不属于停滞。证据测试覆盖 `issue_id` 与 `rule_code` 两种输入、`recon_results<=10`、`field_values<=20`、24 KiB。简报测试覆盖工作日披露窗口、近 3 工作日、按当前用户基金白名单过滤的高危待处理 Top 10 和扫描器状态；level-1 调 memory 返回 403。

- [ ] **Step 2: 运行并确认导出/聚合缺口**

Run: `pytest tests/test_phase1b_health_evidence_brief.py tests/test_phase1b_memory_export.py -q`
Expected: FAIL，健康字段不全，记忆专用导出与简报服务不存在。

- [ ] **Step 3: 实现四个端点与 confirmed 专用读取**

`export_confirmed_memories()` 直接遍历 `root/confirmed/*.md`，排除 `MEMORY_INDEX.md`，用 `Path.read_bytes()` 计算 SHA-256，再调用现有 `_parse(path)` 取 frontmatter；不得调用 `_locate()` 或 `read_memory()`，不得创建 pending/confirmed 目录。返回 `{name,title,content,metadata,content_sha256,updated_at}`，按 name 排序。

披露窗口计算从 `routers/analytics.py` 原 `compute_disclosure_progress` 提取到 `disclosure_service.py`，原路由委托同一函数，避免两套工作日算法。`compute_recent_audit_quality` 增加可选 `user=None` 参数，集成传入用户并给底层 Report 查询套 `filter_reports_query`，原 analytics 不传保持原行为。

证据包 `issue_id` 先经 `filter_issues_query` 找到当前用户可见 issue，`rule_code` 走 `assemble_recon_only_pack(db, report_id, [rule_code])`，空结果返回 404 `EVIDENCE_NOT_FOUND`。健康与简报响应也过统一 `payload_size`，超过时缩减 Top 列表而非删核心状态字段。

- [ ] **Step 4: 跑绿四个端点与记忆回归**

Run: `pytest tests/test_phase1b_health_evidence_brief.py tests/test_phase1b_memory_export.py tests/test_memory_api.py tests/test_analytics.py -q`
Expected: PASS，confirmed 同名文件不串读，证据确定性上限和白名单过滤成立。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/integration_service.py backend/app/services/memory_service.py backend/app/services/audit_metrics.py backend/app/services/disclosure_service.py backend/app/routers/integration.py backend/app/routers/analytics.py backend/tests/test_phase1b_health_evidence_brief.py backend/tests/test_phase1b_memory_export.py
git commit -m "feat: complete deterministic integration services"
```

## Task 6: 无状态 Streamable HTTP MCP 与 Scope 裁剪

**Files:**
- Create: `backend/app/services/mcp_tools.py`, `backend/app/routers/mcp_server.py`
- Modify: `backend/app/main.py:200-234`
- Test: `backend/tests/test_phase1b_mcp_server.py`

**Interfaces:**
- Consumes: Task 1–5 服务、Phase 1a 回写/重跑、`effective_scopes()`。
- Produces: §1.2 的 14 工具注册表、`handle_jsonrpc()`、根路径 `POST /mcp`。

- [ ] **Step 1: 写协议握手、通知、越权与分页红测**

```python
# backend/tests/test_phase1b_mcp_server.py

def rpc(client, raw_key, method, params=None, request_id=1):
    return client.post("/mcp", headers={"Authorization": f"Bearer {raw_key}"}, json={
        "jsonrpc": "2.0", "id": request_id, "method": method, "params": params or {},
    })


def test_initialize_list_and_scope_rejection(api_key_client, read_only_key, monkeypatch):
    initialized = rpc(api_key_client, read_only_key, "initialize", {"protocolVersion": "2024-11-05"})
    assert initialized.status_code == 200
    assert initialized.json()["result"]["protocolVersion"] == "2024-11-05"
    assert initialized.json()["result"]["capabilities"] == {"tools": {}}

    tools = rpc(api_key_client, read_only_key, "tools/list").json()["result"]["tools"]
    names = {tool["name"] for tool in tools}
    assert "get_report_summary" in names
    assert "write_external_issues" not in names
    denied = rpc(api_key_client, read_only_key, "tools/call", {
        "name": "write_external_issues", "arguments": {"report_id": "r1", "issues": []},
    })
    assert denied.json()["error"]["code"] == -32602
    assert denied.json()["error"]["data"]["code"] == "FORBIDDEN_SCOPE"

    notification = api_key_client.post("/mcp", headers={"Authorization": f"Bearer {read_only_key}"}, json={
        "jsonrpc": "2.0", "method": "notifications/initialized",
    })
    assert notification.status_code == 202
    assert notification.content == b""
```

补充 `ping -> result={}`、无效 JSON -32700、未知方法 -32601、`resources/list` -32601、无 `/api/mcp`、24,576 B 工具文本上限和实际 `get_sections_toc` handler 被调用而非 loopback HTTP。

- [ ] **Step 2: 运行并确认路由缺失**

Run: `pytest tests/test_phase1b_mcp_server.py -q`
Expected: FAIL，`/mcp` 404。

- [ ] **Step 3: 实现传输层与注册表**

`handle_jsonrpc()` 只接收单条 JSON 对象，不实现 batch。成功响应：

```python
def rpc_result(request_id, result):
    return {"jsonrpc": "2.0", "id": request_id, "result": result}
```

错误响应固定 `{jsonrpc,id,error:{code,message,data?}}`。`initialize` 返回 `serverInfo={"name":"fund-report-integration","version":"1.0.0"}`；`notifications/initialized` 返回 `None` 并由 Router 发送 202 空体；`ping` 返回 `{}`。`tools/call` 先按 `effective_scopes()` 检查注册表，再调用 handler，业务异常映射 `isError=true` 且不泄露密钥/SQL/堆栈。

`TOOL_REGISTRY` 的 inputSchema 使用 JSON Schema object；`get_sections_text` 必填 `report_id`，可选 `section_ids/offset`；`write_external_issues` 与 HTTP #11 请求字段一致。`upload_and_audit` 的服务端 MCP 入参固定为 `{filename, content_base64, fund_code?, report_type?, period_end?, idempotency_key?}`，解码前检查 base64 长度、解码后仍不得超过 50 MiB；它不接受服务端本地路径。桌面 Bridge 的同名工具是另一边界，使用 `file_path` 并在 Phase 2 做工作区 realpath 校验后走 multipart。注册路由必须是：

```python
app.include_router(mcp_server.router)
```

不能添加 `/api` 前缀。`mcp_server.py` 使用 `APIRouter(route_class=IntegrationAPIRoute)` 并依赖 `get_integration_user`，认证错误同样用 `integration_http_error`，不返回 HTML 或默认 `detail` 包络。

- [ ] **Step 4: 跑绿协议与集成回归**

Run: `pytest tests/test_phase1b_mcp_server.py tests/test_phase1a_api_keys.py tests/test_phase1b_sections_issues.py -q`
Expected: PASS，Scope 裁剪和实际 handler 一致，通知 202，响应 ≤24,576 B。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/mcp_tools.py backend/app/routers/mcp_server.py backend/app/main.py backend/tests/test_phase1b_mcp_server.py
git commit -m "feat: expose scoped integration tools over mcp"
```

## Task 7: 新来源、highlight_pos 数据链与安全登录回跳

**Files:**
- Modify: `frontend/src/views/audit-workbench/issuePresentation.ts:11-28`, `auditPanelClassification.ts:145-160`, `frontend/src/api/report.ts:62-69,195-214`, `frontend/src/views/LoginView.vue:64-83`, `frontend/src/router/index.ts:120-173`
- Create: `frontend/src/utils/redirect.ts`
- Test: `frontend/src/views/audit-workbench/__tests__/issuePresentation.spec.ts`, `auditPanelClassification.spec.ts`, `frontend/src/api/__tests__/reportIssueHighlight.spec.ts`, `frontend/src/utils/__tests__/redirect.spec.ts`, `frontend/src/views/__tests__/LoginView.spec.ts`

**Interfaces:**
- Consumes: Phase 1a `highlight_pos`、现有 `route.query.redirect`。
- Produces: `IssueHighlightPos.quote/externalKey`、`sanitizeInternalRedirect()`、三个新来源的中文标签与 text 分类。

- [ ] **Step 1: 写映射、分类和开放重定向负例红测**

```ts
// frontend/src/utils/__tests__/redirect.spec.ts
import { sanitizeInternalRedirect } from '../redirect'

describe('sanitizeInternalRedirect', () => {
  it.each([
    ['/audit/r1?issueId=i1', '/audit/r1?issueId=i1'],
    ['https://evil.com', '/dashboard'],
    ['//evil.com', '/dashboard'],
    ['/\\evil.com', '/dashboard'],
    ['/%5cevil.com', '/dashboard'],
    ['/login?redirect=/audit/r1', '/dashboard'],
    [['/audit/r1', '/audit/r2'], '/dashboard'],
  ])('maps %j safely', (input, expected) => {
    expect(sanitizeInternalRedirect(input)).toBe(expected)
  })
})
```

```ts
// frontend/src/views/__tests__/LoginView.spec.ts
import { flushPromises, mount } from '@vue/test-utils'
import LoginView from '../LoginView.vue'

const { login, push, route } = vi.hoisted(() => ({
  login: vi.fn(), push: vi.fn(), route: { query: { redirect: '' } },
}))
vi.mock('@/stores/app', () => ({ useAppStore: () => ({ login }) }))
vi.mock('vue-router', () => ({
  useRoute: () => route,
  useRouter: () => ({ push }),
}))
beforeEach(() => {
  login.mockReset()
  push.mockReset()
})

it.each([
  ['/audit/r1?issueId=i1', '/audit/r1?issueId=i1'],
  ['//evil.com', '/dashboard'],
  ['/%5cevil.com', '/dashboard'],
])('redirects after real form login from %s', async (redirect, expected) => {
  route.query.redirect = redirect
  login.mockResolvedValue(undefined)
  const wrapper = mount(LoginView)
  await wrapper.find('input[type="text"]').setValue('reviewer')
  await wrapper.find('input[type="password"]').setValue('secret')
  await wrapper.find('form').trigger('submit.prevent')
  await flushPromises()
  expect(login).toHaveBeenCalledWith('reviewer', 'secret')
  expect(push).toHaveBeenCalledWith(expected)
})
```

```ts
// frontend/src/views/audit-workbench/__tests__/issuePresentation.spec.ts
it.each([
  ['banned_word', '禁用词扫描'],
  ['huaanwork_compliance', 'HuaAnWork · 文字合规'],
  ['huaanwork_typo', 'HuaAnWork · 错别字'],
])('labels %s', (source, label) => {
  expect(getIssueSourceLabel(source)).toBe(label)
})
```

分类测试补三个来源在缺 `elementType` 时均为 `text`，且 `elementType:'data'` 优先。API 测试通过公开 `getAllIssues()` 验证私有 `mapIssue`，不为测试新增导出：

```ts
// frontend/src/api/__tests__/reportIssueHighlight.spec.ts
import { getAllIssues } from '../report'
import client from '../client'

vi.mock('../client', () => ({ default: { get: vi.fn() } }))

it('preserves quote offsets and external key through the public issue API', async () => {
  vi.mocked(client.get)
    .mockResolvedValueOnce({ data: {
      total: 1, page: 1, page_size: 100,
      items: [{
        id: 'i1', report_id: 'r1', severity: 'warning', section: 'sec_1',
        title: '保本表述', description: '问题描述', status: '待处理',
        highlight_pos: {
          type: 'text', nodeId: 'sec_1', quote: '稳健保本收益',
          startOffset: 4, endOffset: 12, externalKey: 'k1',
        },
      }],
    } })
    .mockResolvedValueOnce({ data: { total: 1, page: 2, page_size: 100, items: [] } })
  const result = await getAllIssues('r1')
  expect(result.items[0].highlightPos).toMatchObject({
    nodeId: 'sec_1', quote: '稳健保本收益', startOffset: 4, endOffset: 12, externalKey: 'k1',
  })
})
```

- [ ] **Step 2: 运行并确认失败**

Run: `npx vitest run src/utils/__tests__/redirect.spec.ts src/api/__tests__/reportIssueHighlight.spec.ts src/views/audit-workbench/__tests__/issuePresentation.spec.ts src/views/audit-workbench/__tests__/auditPanelClassification.spec.ts src/views/__tests__/LoginView.spec.ts`
Expected: FAIL，redirect/helper 与新映射不存在。

- [ ] **Step 3: 实现显式映射、分类与共用 redirect 守卫**

```ts
export function sanitizeInternalRedirect(raw: unknown, fallback = '/dashboard'): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return fallback
  try {
    const decoded = decodeURIComponent(raw)
    if (!decoded.startsWith('/') || decoded.startsWith('//')) return fallback
    if (/[\u0000-\u001f\u007f\\]/.test(decoded)) return fallback
    const base = 'http://huaanwork.internal'
    const url = new URL(raw, base)
    if (url.origin !== base || url.pathname === '/login') return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}
```

`LoginView.vue` 登录成功使用 `router.push(sanitizeInternalRedirect(route.query.redirect))`；`router/index.ts` 已登录访问 `/login` 时使用同一函数，四处未登录 `redirect: to.fullPath` 原样保留。`mapIssue` 显式映射：

```ts
quote: typeof data.highlight_pos.quote === 'string' ? data.highlight_pos.quote : undefined,
externalKey: data.highlight_pos.externalKey ?? data.highlight_pos.external_key ?? undefined,
```

来源常量追加：

```ts
banned_word: '禁用词扫描',
huaanwork_compliance: 'HuaAnWork · 文字合规',
huaanwork_typo: 'HuaAnWork · 错别字',
```

分类在 `elementType` 判断之后增加三个来源的 `return 'text'`，不改动 data 优先级。

- [ ] **Step 4: 跑绿前端定向测试**

Run: 同 Step 2。
Expected: PASS，恶意回跳全部进入 `/dashboard`，合法 `?issueId=` 完整保留。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/views/audit-workbench/issuePresentation.ts frontend/src/views/audit-workbench/auditPanelClassification.ts frontend/src/api/report.ts frontend/src/utils/redirect.ts frontend/src/views/LoginView.vue frontend/src/router/index.ts frontend/src/views/audit-workbench/__tests__/issuePresentation.spec.ts frontend/src/views/audit-workbench/__tests__/auditPanelClassification.spec.ts frontend/src/api/__tests__/reportIssueHighlight.spec.ts frontend/src/utils/__tests__/redirect.spec.ts frontend/src/views/__tests__/LoginView.spec.ts
git commit -m "feat: preserve issue deep links and source metadata"
```

## Task 8: TreeWalker 跨节点安全高亮与降级

**Files:**
- Modify: `frontend/src/views/audit-workbench/highlight.ts:1-128`, `frontend/src/views/AuditWorkbenchView.vue:859-878`
- Create: `frontend/src/views/audit-workbench/__tests__/highlight.quote.spec.ts`
- Modify: `frontend/src/views/audit-workbench/__tests__/highlight.spec.ts`, `title_fallback.spec.ts`, `frontend/src/utils/__tests__/sanitize.spec.ts`

**Interfaces:**
- Consumes: Task 7 quote/offset 类型与现有 `scrollToHighlightTarget()`、`flashIssueTarget()`。
- Produces: §1.3 `HighlightFocusResult`、`focusIssueHighlight()`、`clearIssueHighlights()`；`.agent-quote-mark` 样式。

- [ ] **Step 1: 写跨节点、重复命中、清理、失败与 XSS 红测**

```ts
// frontend/src/views/audit-workbench/__tests__/highlight.quote.spec.ts
import { clearIssueHighlights, focusIssueHighlight } from '../highlight'

function issue(quote: string, startOffset?: number) {
  return {
    id: 'i1', section: 'sec_1',
    highlightPos: { type: 'text', nodeId: 'sec_1', quote, startOffset },
  }
}

it('highlights a quote across inline nodes without interpreting markup', () => {
  const container = document.createElement('div')
  const section = document.createElement('div')
  section.dataset.nodeId = 'sec_1'
  section.innerHTML = '<p>本基金<b>力争稳健</b><span>保本收益</span>的目标</p>'
  container.append(section)

  const result = focusIssueHighlight(container, issue('本基金力争稳健保本收益'))
  expect(result.ok).toBe(true)
  expect(result.containerFocused).toBe(true)
  expect(result.marks.length).toBeGreaterThan(1)
  expect(result.marks.map(mark => mark.textContent).join('')).toBe('本基金力争稳健保本收益')
  expect(section.querySelectorAll('script, img')).toHaveLength(0)

  clearIssueHighlights(container)
  expect(section.querySelectorAll('mark.agent-quote-mark')).toHaveLength(0)
})
```

同文件必须有独立用例覆盖：跨 `<p>` 边界虚拟空白、多空白折叠、同章节重复 quote 无 offset 取首次/有 offset 取最近、未命中返回 `{ok:false,containerFocused:true,reason:'quote-not-found'}`、恶意 `<script>` 与 `<img onerror>` 只作为文本不创建节点。既有表格和 `sectionTitle` 回退测试迁移为结构化结果。

- [ ] **Step 2: 运行并确认旧引擎不能精确高亮**

Run: `npx vitest run src/views/audit-workbench/__tests__/highlight.quote.spec.ts src/views/audit-workbench/__tests__/highlight.spec.ts src/views/audit-workbench/__tests__/title_fallback.spec.ts`
Expected: FAIL，旧函数只返回布尔且不创建 `<mark>`。

- [ ] **Step 3: 实现规范化索引、逆序切片与清理**

`findHighlightTarget` 改为遍历 `[data-node-id]` 后比较 `getAttribute`，候选顺序为 `highlightPos.nodeId → issue.section → fallbackNodeId`，并对 `.pN` 段落 ID 追加章节 ID，最后才走 `findHighlightTargetByText`。

TreeWalker 接受文本节点时排除 `script/style/noscript/textarea` 和已有 `mark.agent-quote-mark`；逐字符构造：

```ts
interface IndexedChar { node: Text; offset: number }
interface TextIndex { normalized: string; chars: IndexedChar[] }
```

空白用 `/\s/u` 折叠；不同块级祖先 `P,DIV,H1-H6,LI,TR,TD,TH,SECTION,BLOCKQUOTE,TABLE` 之间插入一个虚拟空格，其映射指向后一个文本节点 offset 0。重复 quote 用 `indexOf` 收集，选择 `Math.abs(normStart - startOffset)` 最小者，无有效 offset 取首个。

对每个命中文本切片按节点逆序执行：

```ts
const middle = textNode.splitText(start)
middle.splitText(end - start)
const mark = document.createElement('mark')
mark.className = 'agent-quote-mark'
mark.setAttribute('data-issue-ids', String(issue.id))
middle.parentNode?.replaceChild(mark, middle)
mark.appendChild(middle)
```

不使用 `innerHTML` 或 `Range.surroundContents()`。`clearIssueHighlights()` 将 mark 的子节点移回父节点、移除 mark，并对每个父节点 `normalize()`。未命中仍滚动/闪烁章节并返回 `quote-not-found`。CSS 添加：

```css
:deep(.agent-quote-mark) {
  background: #FEF08A;
  border-bottom: 2px solid var(--warning);
  color: inherit;
  padding: 0 1px;
  border-radius: 2px;
  cursor: pointer;
}
```

- [ ] **Step 4: 跑绿高亮与消毒回归**

Run: `npx vitest run src/views/audit-workbench/__tests__/highlight.quote.spec.ts src/views/audit-workbench/__tests__/highlight.spec.ts src/views/audit-workbench/__tests__/title_fallback.spec.ts src/utils/__tests__/sanitize.spec.ts`
Expected: PASS，所有精确/降级/XSS 用例通过，旧表格定位不回归。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/views/audit-workbench/highlight.ts frontend/src/views/AuditWorkbenchView.vue frontend/src/views/audit-workbench/__tests__/highlight.quote.spec.ts frontend/src/views/audit-workbench/__tests__/highlight.spec.ts frontend/src/views/audit-workbench/__tests__/title_fallback.spec.ts frontend/src/utils/__tests__/sanitize.spec.ts
git commit -m "feat: add safe cross node issue highlighting"
```

## Task 9: `issueId` 自动选中、竞态防护与非阻塞提示

**Files:**
- Modify: `frontend/src/views/audit-workbench/useAuditWorkbench.ts:189-777`, `frontend/src/views/AuditWorkbenchView.vue:225,699`
- Modify: `frontend/src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts:1-81`

**Interfaces:**
- Consumes: Task 8 结构化高亮结果与清理、现有 `toast.warning`。
- Produces: `selectIssue(id): Promise<HighlightFocusResult>`、路由 `issueId` 冷启动/同报告变化消费、三类提示。

- [ ] **Step 1: 写冷启动、同路由切换、过期响应与提示红测**

```ts
// 追加到 frontend/src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts
it('selects the route issue after report content and issues are ready', async () => {
  routeQuery.reportId = 'r1'
  routeQuery.issueId = 'i-text'
  auditStore.issues = [{ id: 'i-text', section: 'sec_1', highlightPos: { nodeId: 'sec_1' } }]
  const wrapper = await mountWorkbench()
  await nextTick()
  expect(auditStore.selectIssue).toHaveBeenCalledWith('i-text')
  expect(focusIssueHighlight).toHaveBeenCalledWith(
    expect.anything(), expect.objectContaining({ id: 'i-text' }), expect.anything(),
  )
  expect(wrapper.vm.workbench.viewMode).toBe('original')
})

it('warns when the section is found but the exact quote is not', async () => {
  auditStore.issues = [{ id: 'i-text', section: 'sec_1', highlightPos: { nodeId: 'sec_1' } }]
  vi.mocked(focusIssueHighlight).mockReturnValue({
    ok: false, containerFocused: true, reason: 'quote-not-found', target: null, marks: [],
  })
  const wrapper = await mountWorkbench()
  await wrapper.vm.workbench.selectIssue('i-text')
  expect(toast.warning).toHaveBeenCalledWith('未精确定位到原句，已定位至所属章节')
})
```

在该现有测试文件做三项脚手架改造：把 `routeQuery` 改成 `reactive<Record<string,string>>()`；把内联 audit store 提为 `const auditStore = { ... }` 并增加 `selectIssue: vi.fn()`；定义 `const toast = { warning: vi.fn() }` 并通过 `config.global.provide.toast = toast` 注入。补充同报告 `issueId=A→B`、快速连续选择时旧 Promise 不覆盖新选择、无效 ID、无锚点、`issuesError` 非空不误报不存在。highlight mock 必须包含 `clearIssueHighlights: vi.fn()` 和结构化默认返回，`focusIssueHighlight` 从 `../highlight` 导入后用 `vi.mocked()` 控制。

- [ ] **Step 2: 运行并确认 issueId 当前被忽略**

Run: `npx vitest run src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts`
Expected: FAIL，旧加载链不消费 query，布尔 mock 与结构化接口不匹配。

- [ ] **Step 3: 实现序号守卫、路由 watcher 与提示**

在 composable 内：

```ts
const toast = inject('toast', null) as { warning?: (message: string) => void } | null
let selectIssueSeq = 0
let lastConsumedRouteIssueId = ''

async function selectIssue(id: string): Promise<HighlightFocusResult> {
  const seq = ++selectIssueSeq
  clearIssueHighlights(contentRef.value)
  auditStore.selectIssue(id)
  const issue = auditStore.issues.find(item => item.id === id)
  if (!issue) {
    if (!auditStore.issuesError) toast?.warning?.('未找到指定的问题，可能已删除或不属于当前报告')
    return { ok: false, containerFocused: false, reason: 'issue-not-found', target: null, marks: [] }
  }
  viewMode.value = 'original'
  await nextTick()
  if (seq !== selectIssueSeq) return { ok: false, containerFocused: false, reason: 'superseded', target: null, marks: [] }
  let result = focusIssueHighlight(contentRef.value, issue, issue.section)
  if (!result.containerFocused) {
    await new Promise(resolve => window.setTimeout(resolve, 120))
    await nextTick()
    if (seq !== selectIssueSeq) return { ok: false, containerFocused: false, reason: 'superseded', target: null, marks: [] }
    result = focusIssueHighlight(contentRef.value, issue, issue.section)
  }
  if (result.reason === 'quote-not-found') toast?.warning?.('未精确定位到原句，已定位至所属章节')
  if (result.reason === 'no-anchor') toast?.warning?.('未在原文中找到该问题所属章节')
  return result
}
```

`consumeRouteIssueId()` 仅接受非空字符串并记录已消费值；每次 `openWorkbenchReport` 开始加载新报告时先将 `lastConsumedRouteIssueId = ''`，避免跨报告同 ID 被误去重。报告与问题就绪并完成 `nextTick` 后调用，并新增 `watch(() => route.query.issueId, ...)` 覆盖同报告切换。`onUnmounted` 增加序号并清理 marks。文字页签新增 `getIssueSourceLabel(check.issueSource)` 标签，`textChecks` 映射补 `issueSource/elementType`。

- [ ] **Step 4: 跑绿编排与全量前端测试**

Run: `npx vitest run src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts && npm test && npx vue-tsc --noEmit -p tsconfig.app.json`
Expected: 三条命令退出码均 0；没有工厂 mock 缺 export 或类型错误。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/views/audit-workbench/useAuditWorkbench.ts frontend/src/views/AuditWorkbenchView.vue frontend/src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts
git commit -m "feat: activate issue deep links in audit workbench"
```

## Task 10: 全量门禁与真实浏览器/API 验收

**Files:**
- Create: `docs/evidence/fund-report-phase1b.md`

**Interfaces:**
- Consumes: Task 0–9 全部公开面。
- Produces: 13 端点清单、MCP 协议、24 KiB、登录深链接和高亮的真实表面证据。

- [ ] **Step 1: 运行后端完整门禁**

```bash
cd backend
pytest --tb=short -q
```

Expected: 退出码 0。随后启动本地 PG/Redis 和 uvicorn，使用一次性测试 Key 实际 `curl` 13 个端点；记录每个 HTTP 状态和响应字节数，上传/重跑测试使用合成 DOCX，完成后吊销测试 Key。

- [ ] **Step 2: 运行前端完整门禁和真实浏览器路径**

```bash
cd frontend
npm test
npm run build
```

Expected: 两条命令退出码 0。启动 `npm run dev`，在真实浏览器执行：
1. 未登录访问 `/audit/{reportId}?issueId={issueId}`；
2. 登录后回到相同报告与问题并自动切原文；
3. 验证跨 `<b>/<span>` quote 出现 `<mark>`；
4. 构造未命中 quote，看到非阻塞「未精确定位到原句，已定位至所属章节」；
5. 用 `//evil.com`、`/\evil.com` 作为 redirect 均回 `/dashboard`；
6. 检查 Console 无 XSS/未处理 Promise 错误。

不得仅用 jsdom 结果宣称真实浏览器通过；无法启动浏览器时在证据标 `BLOCKED` 并记录原因。

- [ ] **Step 3: 验证 MCP 真实握手和权限**

用真实 HTTP 请求依次发送 `initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`，记录状态、协议版本、工具名、越权 -32602 和最大 UTF-8 响应字节。确认 `/api/mcp` 为 404、`/mcp` 无 session 头依赖。

- [ ] **Step 4: 写证据与最终卫生检查**

`docs/evidence/fund-report-phase1b.md` 记录 HEAD、命令、退出码、13 端点表、浏览器步骤与截图路径、MCP 请求/响应摘要、所有 BLOCKED 项。运行：

```bash
git diff --check
git status --short
```

Expected: 无 whitespace 错误，无构建产物或真实 Key 被暂存，四个既有 PDF 删除未被触碰。

- [ ] **Step 5: 提交**

```bash
git add docs/evidence/fund-report-phase1b.md
git commit -m "test: verify integration gateway and workbench"
```

---

## Phase 1b 完成判据

- [ ] Phase 1a 延期的 9 个原始 Minor 均已按 Task 0 逐项关闭；任何仍开放项都有 Owner 再次延期的显式裁定，M17a 未关闭前不存在新增 `auto_commit=False` 生产调用方。
- [ ] 13 个端点全部可用且权限/白名单/force_rerun 语义一致；列表与正文实测 ≤24,576 B。
- [ ] `POST /mcp` 握手、202 通知、ping、动态工具、越权和分页全部通过真实 HTTP 验证。
- [ ] 三个新来源在后端统计、前端标签和文字页签一致。
- [ ] 未登录深链接可回跳；恶意 redirect 被拦截；跨节点、重复文本、未命中与 XSS 负例均有自动测试和真实浏览器证据。
- [ ] 后端全量 pytest、前端全量 Vitest、`npm run build` 均通过；任何真实环境未验证项在证据中明确标出。
