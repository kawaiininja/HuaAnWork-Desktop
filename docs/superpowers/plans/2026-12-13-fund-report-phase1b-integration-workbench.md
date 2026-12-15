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
- 2026-12-14 Owner 裁定：上传幂等以新增 `integration_upload_idempotency` 表的数据库唯一约束为真相源，不再以 Redis 记录作为防重复建档的唯一依据；**重放时以首次建档元数据为准（基金白名单检验先于幂等查询），不同元数据不新增 409**；本计划同步修订规格 §3.3 #2 与 §5 的数据库变更说明。
- 所有集成端点统一 `{"ok": true, "result": ...}` / `{"ok": false, "code": "...", "error": "中文原因"}`；认证/权限/冲突/限流分别使用 401/403/409/429。
- HTTP 列表与正文按 `JSONResponse.render(integration_ok(result))` 的**完整响应体**计 UTF-8 字节，必须 ≤24,576；MCP 按实际写入 `content[].text` 的紧凑 JSON UTF-8 字节计数。生产与测试共用同一序列化函数，禁止字符数或另一套默认 `json.dumps` 代替。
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

### 1.1 统一线上字节与复合游标契约

`app/services/integration_service.py` 产出并供 HTTP/MCP 共用。HTTP 守卫量完整成功包络；共享服务即使经 MCP 调用也沿用这一更严格预算，MCP 其它文本结果使用 `mcp_text_size()`：

```python
import base64
import binascii
import json
import uuid
from datetime import datetime, timezone
from typing import Any, Callable

from fastapi.responses import JSONResponse
from app.services.integration_http import integration_ok

MAX_PAYLOAD_BYTES = 24_576


def compact_json_bytes(value: Any) -> bytes:
    return json.dumps(
        value, ensure_ascii=False, separators=(",", ":"),
    ).encode("utf-8")


def integration_response_size(result: dict[str, Any]) -> int:
    return len(JSONResponse(content=integration_ok(result)).body)


def mcp_text_size(result: dict[str, Any]) -> int:
    return len(compact_json_bytes(result))


def _utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def encode_cursor(created_at: datetime, row_id: uuid.UUID | str) -> str:
    raw = compact_json_bytes([_utc(created_at).isoformat(), str(row_id)])
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        created_raw, id_raw = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        return _utc(datetime.fromisoformat(created_raw)), uuid.UUID(id_raw)
    except (ValueError, TypeError, UnicodeError, binascii.Error) as exc:
        raise ValueError("INVALID_CURSOR") from exc


def cap_paginated_payload(
    items: list[dict[str, Any]],
    *,
    total: int,
    next_cursor: str | None,
    cursor_for: Callable[[dict[str, Any]], str],
    max_bytes: int = MAX_PAYLOAD_BYTES,
) -> dict[str, Any]:
    kept = list(items)
    while True:
        truncated = len(kept) < len(items)
        cursor = str(cursor_for(kept[-1])) if truncated and kept else next_cursor
        payload = {
            "items": kept,
            "total": total,
            "next_cursor": cursor,
            "truncated": truncated,
        }
        if integration_response_size(payload) <= max_bytes:
            return payload
        if len(kept) <= 1:
            raise ValueError("single integration response exceeds 24576 bytes")
        kept.pop()
```

`cursor_for` 是必填项，删除生产路径的 id-only 回退。报告列表与问题列表分别传 `lambda row: encode_cursor(row["created_at"], row["report_id"])`、`lambda row: encode_cursor(row["created_at"], row["issue_id"])`（按 `(created_at, id)` 字典序并在 SQL 比较前归一到 UTC aware/naive）；**#13 confirmed 记忆导出传 `encode_memory_cursor(it["updated_at"], it["name"])`，按 `(updated_at, name)` 升序复合游标续页**；单条已落库行超预算时 `cap_paginated_payload()` 抛 `ValueError` 并由服务端显式转 HTTP 500 `RESPONSE_TOO_LARGE` / `MEMORY_ITEM_TOO_LARGE`（写路径同步通过 `payload_too_large` 拒单防毒丸行入库）。章节正文只用 `offset/next_offset`，不进入游标 API。

未发生预算截断时保留调用方传入的 `next_cursor`（末页为 `None`）；仅在截断时从 `kept[-1]` 重算，避免跳行。`ValueError` 只在**完整响应仍超预算且 `len(kept) <= 1`** 时抛出；空列表是正常末页，不得报错。单条正文由 sections 专用字符切片处理，不能丢成空响应。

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


def list_tools_for_scopes(scopes: set[str]) -> list[dict[str, Any]]:
    """入参必须是本次请求实时计算的 effective_scopes(user, api_key) 交集。"""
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

调用方在 `tools/list` 与 `tools/call` 都先执行 `effective_scopes(user, api_key)`，再把交集传入注册表；注册表不得自行从角色补 Scope。工具结果采用 `{content: [{type: "text", text: compact_json_bytes(result).decode("utf-8")}]}`；业务错误采用同结构加 `isError: true`，协议错误用 JSON-RPC error。任何文本结果均以 `mcp_text_size(result) <= 24,576` 为门禁。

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
def api_key_client(db, unauthenticated_client, monkeypatch):
    from app.models.models import IntegrationApiKey
    from app.services.api_key_service import ALL_SCOPES, generate_api_key, limiter

    # 只屏蔽鉴权自己的限流副作用；不得全局替换 get_redis，避免掩盖任务/幂等降级路径。
    monkeypatch.setattr(limiter, "hit", lambda *args, **kwargs: None)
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
    from app.models.models import IntegrationApiKey
    from app.services.api_key_service import generate_api_key

    raw_key, prefix, digest = generate_api_key()
    ro_key = IntegrationApiKey(
        user_id=api_key_client.user.id,
        name="只读集成测试",
        key_prefix=prefix,
        key_hash=digest,
        scopes=["reports:read"],
        created_by=api_key_client.user.id,
    )
    db.add(ro_key)
    db.commit()
    return raw_key
```

`@dataclass`、`TestClient`、`Session`、`User`、`IntegrationApiKey` 的导入放在 `conftest.py` 现有导入区；`IntegrationApiKey` 也可像示例一样保持在 fixture 内局部导入，避免旧测试收集阶段产生循环导入。`read_only_key` 必须新建独立 `IntegrationApiKey` 行，禁止原地改写 `api_key_client.api_key.scopes`。限流专项测试不得复用上述 no-op `limiter.hit`，应使用不挂该 fixture 的客户端与独立内存限流桶，验证第 61 次拒绝。

## 2. 文件职责与任务依赖

| 文件 | 动作 / 职责 | 任务 |
| --- | --- | --- |
| `backend/app/services/integration_service.py`、`schemas/integration.py` | 线上字节、复合游标、DTO、报告/任务/证据/简报服务 | 1–5 |
| `backend/app/models/models.py`、`backend/app/services/integration_idempotency.py`、`backend/alembic/versions/a5c2d8e4f701_add_integration_upload_idempotency.py` | 上传幂等持久化、`(user_id, idempotency_key)` 唯一约束、槽位门控行锁单飞与可回滚迁移 | 2 |
| `backend/app/routers/{integration,tasks}.py`、`backend/app/services/extraction_pipeline.py` | 10 个新增 HTTP 端点 + 扩展 health（共 13 端点）、真异步上传会话绑定与任务归属 | 1–5 |
| `backend/app/services/memory_service.py` | confirmed 目录专用只读导出与哈希 | 5 |
| `backend/app/services/mcp_tools.py`、`routers/mcp_server.py` | 工具注册、Scope 裁剪、JSON-RPC 传输 | 6 |
| `frontend/src/api/report.ts` | `IssueHighlightPos` 导出与 `highlight_pos` 完整映射 | 7 |
| `frontend/src/utils/redirect.ts`、`views/LoginView.vue`、`router/index.ts` | 同源深链接回跳与过期校验 | 7 |
| `frontend/src/stores/__tests__/audit.spec.ts`、`views/audit-workbench/__tests__/formatExtractLog.spec.ts` | 修复 AGENTS.md 债 #8（`Report.auditVerdict` 类型对齐） | 7 |
| `frontend/src/views/audit-workbench/{issuePresentation,auditPanelClassification,highlight,useAuditWorkbench}.ts`、`views/AuditWorkbenchView.vue` | 来源、TreeWalker 高亮、issueId 编排 | 7–9 |
| `backend/app/services/{channel_l_runtime,audit_pipeline,extraction_pipeline,external_issue_writer,api_key_service,memory_service,result_aggregator,text_quote_gate}.py`、`backend/app/workers/channel_l_worker.py` 及对应测试 | Phase 1a 延期 Minor：首批 M6/M7/M17a 在 Task 0，其余按普通组表分派 | 0–6 |
| `backend/tests/test_phase1b_*.py`、前端相关 `*.spec.ts` | 全行为与安全负例 | 1–10 |
| `docs/evidence/fund-report-phase1b.md` | API/MCP/浏览器全链证据 | 10 |

依赖：`Task 0 → Task 1 → Task 2 → Task 3 → Task 4 → Task 5 → Task 6`；前端 `Task 7 → Task 8 → Task 9` 可在后端任务完成后串行实施；`Task 10` 最后。不要并发编辑 `integration.py` 或 `useAuditWorkbench.ts`。

## Task 0: Phase 1a 延期 Minor 首批收口

> 2026-12-14 Owner 裁定：Phase 1a 独立评审剩余 9 项 Minor（FR-M2、FR-M6、FR-M7、FR-M8、FR-M9、FR-M12、FR-M13、FR-M17、FR-M19）延至本阶段，不阻塞 Phase 1a 本地集成；延期不等于销账。FR-M17 拆为锁边界 **FR-M17a** 与 test-only 枚举 **FR-M17b**。FR-M6、FR-M7、FR-M17a 为本 Task 首批；其余项须在 Task 10 全量门禁前关闭，或取得 Owner 再次延期的显式裁定。完整发现见 `2026-12-14-fund-report-phase1a-code-review.md` §五/§9.2。

**Files:**
- Modify: `backend/app/services/channel_l_runtime.py`（M6）、`backend/app/workers/channel_l_worker.py`（M6）、`backend/app/services/audit_pipeline.py`（M7）、`backend/app/services/extraction_pipeline.py`（M7）、`backend/app/services/external_issue_writer.py`（M17a）、`backend/app/routers/integration.py`（M17a 调用方）
- Test: `backend/tests/test_channel_l_runtime_filter.py`、`backend/tests/test_channel_l_runtime_discover.py`、`backend/tests/test_channel_l_worker.py`、`backend/tests/test_h1_h2_fix.py`、`backend/tests/test_phase1a_zero_llm_pipeline.py`、`backend/tests/test_phase1a_external_issue_writer.py`
- 普通组涉及：`backend/app/services/{api_key_service,memory_service,result_aggregator,text_quote_gate}.py`、`backend/app/routers/tasks.py` 及对应测试（含 `backend/tests/test_phase1a_quote_gate.py`、`backend/tests/test_phase1a_integration_audit.py`）

- [ ] **Step 1: M6 补 Channel L 服务入口与 worker 零 LLM 红测/守卫**

精确覆盖 5 个入口：`channel_l_runtime.start_run`（`channel_l_runtime.py:550`）、`run_filter_for_pipeline`（`:750`，调用 `_compute_one:438`，不得被 `:474` 吞成普通「[未复核] LLM 复核异常」）、**同文件** `_execute_filter_run`（`:983`；嵌套 `_review_issue:1099`，不得被 `:1160` 吞成 `item_errors`/`partial`）与 `_execute_discover_run`（`:1549`，不得被 `:1655` 吞成 `llm_error`），以及 `channel_l_worker.claim_next_run`（`channel_l_worker.py:103`）。前三个执行函数都在 `channel_l_runtime.py`，不是 worker 文件。`:131` 目前只是 on-demand 开关复读；应在该检查之后、写入 `running` 之前新增 `SERVER_ZERO_LLM_MODE is True` 终止分支，而不是声称现码已有零 LLM 守卫。`_ERROR_CODE_MESSAGES` 新增 `"zero_llm_mode"`，执行侧明确以零 LLM 状态终止并断言零 LLM 调用、无新 queued 副作用。保留 `LLMClient` 最终守卫作为防线，不以它替代服务入口语义。

注意既有测试 Mock 陷阱：`test_h1_h2_fix.py:149-331`（8 处）把 `channel_l_runtime.settings` patch 成 `MagicMock`（`bool(mock.SERVER_ZERO_LLM_MODE)` 为 `True`），`test_channel_l_runtime_filter.py:113,118` 与 `test_channel_l_runtime_discover.py:107,602` patch 成无 `SERVER_ZERO_LLM_MODE` 属性的 `SimpleNamespace`；守卫必须显式判断 `getattr(settings, "SERVER_ZERO_LLM_MODE", False) is True`，禁止使用隐式真值判断 `if settings.SERVER_ZERO_LLM_MODE:`。

至少在 `test_channel_l_worker.py` 增加以下可失败红测；其余四个入口也在各自现有测试文件增加同样明确的 `ZeroLlmModeEnabled` / `zero_llm_mode` 断言，不得只写“补零 LLM 测试”：

```python
def test_claim_zero_llm_fails_before_running(db, monkeypatch):
    skill, ver = _make_skill(db)
    report = _make_report(db)
    run = _make_run(db, skill, ver, report)
    monkeypatch.setattr(rt.settings, "SERVER_ZERO_LLM_MODE", True)

    assert wk.claim_next_run(db, "worker-zero") is None
    db.refresh(run)
    assert run.status == "failed"
    assert run.result_summary["error_code"] == "zero_llm_mode"
    assert run.worker_id is None
    assert run.lease_until is None
```

- [ ] **Step 2: M7 修正零 LLM 进度信号**

同时覆盖 `audit_pipeline.py:648-683`（`llm_extraction` 0.4→1.0 与 scan-log 子阶段）、同形态的 `audit_pipeline.py:685-723`（`content_extraction`）与 `extraction_pipeline.py:219`（`sub_stage="llm_extraction"`）：零 LLM 统一选择**不发这两个阶段及其普通 scan-log 子阶段**，不引入新的顶层 skip 标记。注意 `tasks.py:191-193` 会把 `extra` 合并到任务顶层字典，零 LLM 下不得在 Stage 2.5 传顶层 `extra={"skipped": True}` 污染后续 `parallel_audit`。标准模式保留原 `0.4/0.45 → 1.0` 顺序。红测在现有零 LLM pipeline 测试中捕获 `update_task_progress` / `update_scan_log_stage` 并断言：

```python
stage_names = [call.args[1] for call in progress_spy.call_args_list]
sub_stages = [call.kwargs.get("sub_stage") for call in scan_stage_spy.call_args_list]
assert "llm_extraction" not in stage_names
assert "content_extraction" not in stage_names
assert "llm_extraction" not in sub_stages
assert "content_extraction" not in sub_stages
assert llm_spy.call_count == 0
```

另跑同一 spy 的标准模式对照，断言两个阶段均按原顺序出现，避免用“全部阶段消失”误绿。

- [ ] **Step 3: M17a 删除不安全参数并关闭锁边界**

当前唯一生产路由传 `auto_commit=True`，本项不是 Phase 1a 回归。为从类型上消除不安全复用，**删除 `auto_commit` 参数并固定由 `write_external_issues()` 在同一 Redis 锁内 commit**，不再保留 `False` 分支；HTTP 与 MCP 调用方都不得再传该参数。更新 `_write()` 测试辅助和现有 `auto_commit=True` 调用，把 `test_auto_commit_controls_commit_boundary` 替换为：

```python
def test_commit_happens_before_lock_release(
    db, report, reviewer, request_payload, monkeypatch, fake_redis_available,
):
    events = []
    original_commit = db.commit
    monkeypatch.setattr(db, "commit", lambda: (events.append("commit"), original_commit()))
    fake_redis_available.eval = lambda *args, **kwargs: events.append("release")

    _write(db, report, reviewer, request_payload)
    assert events[0] == "commit"
    assert events[-1] == "release"
```

保留异常时 rollback + finally 放锁的既有负例；不得仅改文档或新增另一个调用方-wrapper 继续提前放锁。

- [ ] **Step 4: 跑绿首批回归**

Run: `.venv/bin/python -m pytest tests/test_channel_l_runtime_filter.py tests/test_channel_l_runtime_discover.py tests/test_channel_l_worker.py tests/test_phase1a_zero_llm_pipeline.py tests/test_phase1a_external_issue_writer.py -q && .venv/bin/python -m pytest tests/test_h1_h2_fix.py -k "not test_reports_router_line_count_reduced" -q`
Expected: PASS，全部 5 个 Channel L 入口零 LLM 守卫成立，进度不虚假上报，锁边界封闭且既有测试无回归。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/channel_l_runtime.py backend/app/workers/channel_l_worker.py backend/app/services/audit_pipeline.py backend/app/services/extraction_pipeline.py backend/app/services/external_issue_writer.py backend/app/routers/integration.py backend/tests/test_channel_l_runtime_filter.py backend/tests/test_channel_l_runtime_discover.py backend/tests/test_channel_l_worker.py backend/tests/test_phase1a_zero_llm_pipeline.py backend/tests/test_phase1a_external_issue_writer.py
git commit -m "fix: close phase1a deferred review minors batch 1"
```

**普通组跟踪（非 Task 0 前置，按下表在指定任务关闭）**

| 发现 | 指定任务 | Phase 1b 具体编辑与验证 |
| --- | --- | --- |
| FR-M2 | Task 1 | `authenticate_api_key` 对 revoked/expired 统一调用无参 `_invalid_api_key()`，对外响应逐字节一致；内部日志仅记 `key_prefix` 与结构化原因，不记 raw key。`test_phase1a_api_keys.py` 比较两类 401 的 status/body 并用 `caplog` 区分内部原因。 |
| FR-M9 | Task 1 | `init_task` 的 `report_id` 回填改为 Redis Lua 原子“仅缺失时写入 + `KEEPTTL`”；并发旧值不得覆盖新值。适配 `test_phase1a_integration_audit.py:113-134` 对 `_load/_save` 的 monkeypatch，增加后写 `report_id=new` 不受旧快照影响的断言。 |
| FR-M19 | Task 2 | 保留 `extraction_pipeline.py:269-272` 的历史 JSON carry-over 与 `:315-320` 的零 LLM 跳过 persist；把 `:315` 简化为 `if settings.SERVER_ZERO_LLM_MODE:`，明确零 LLM 下 `extracted_data == {}`，删除“零 LLM + 非空”不可达组合。测试证明零 LLM 保留历史表/JSON，标准模式即使空结果也走 `persist_extracted_data`。 |
| FR-M12 | Task 4 | 全仓 `rg` 证明 `merge_issues_to_task` 零 Python 调用后删除该死函数及仅它使用的 import；运行现役 `persist_pipeline_issues` 行为回归。删除项不新增 `hasattr()` 之类无意义断言。 |
| FR-M13 | Task 4 | 同键且双方 `issue_source is None` 的历史行允许原位更新，仍禁止 NULL 行被 diff 消除/replace 删除；非 pipeline-owned 入参显式拒绝，删除静默 `skipped_foreign` 路径。`saved_count` 只累计实际新增/更新，不复用 `len(issues)`；在 `test_persist_pipeline_issues.py` 覆盖 NULL-source 更新、外来来源拒绝和返回值。 |
| FR-M8 | Task 5 | `memory_service.propose_from_chat` 在获取 `_PROPOSE_IN_FLIGHT` 与打开 `SessionLocal()` 之前调用 `assert_llm_mode_allowed()`；直调负例断言不构造 LLM、不写 pending、不留下 in-flight。 |
| FR-M17b | Task 6 | 生产代码零引用，按 YAGNI 将 `QUOTE_REJECT_REASONS` 从 `text_quote_gate.py` 移至唯一使用它的 `test_phase1a_quote_gate.py`，不增加无行为价值的生产断言；七种 Quote Gate 拒绝仍由现有 Quote Gate 行为测试逐一验证（外加 BE-2 `external_issue_writer` 第 8 项 `payload_too_large` 写前拒单）。 |

Task 10 证据逐项引用上述任务的关闭提交；若某项仍未关闭，必须附 Owner 再次延期的显式裁定，不能凭本表销账。**AGENTS.md 债 #8** 的既有前端 `Report.auditVerdict` 构建错误已排入 **Task 7 Step 0** 显式关闭，不能以 Phase 1a 前端零差异为由判构建通过。

## Task 1: 24 KiB 守卫、游标与任务状态契约

**Files:**
- Modify: `backend/app/schemas/integration.py`
- Create: `backend/app/services/integration_service.py`
- Modify: `backend/app/routers/tasks.py:27-212`, `backend/app/routers/integration.py`, `backend/app/services/api_key_service.py`
- Test: `backend/tests/test_phase1b_pagination.py`, `backend/tests/test_phase1b_tasks.py`, `backend/tests/test_phase1a_api_keys.py`, `backend/tests/test_phase1a_integration_audit.py`
- Modify: `backend/tests/conftest.py`

**Interfaces:**
- Consumes: Phase 1a `init_task(..., report_id=...)`、`require_report_access()`、集成包络。
- Produces: `MAX_PAYLOAD_BYTES`、`integration_response_size()`、`mcp_text_size()`、`encode_cursor()` / `decode_cursor()`、`cap_paginated_payload()`、`get_task_status()`；端点 #4；FR-M2/FR-M9 关闭。

- [ ] **Step 1: 写 UTF-8、游标与越权红测**

```python
# backend/tests/test_phase1b_pagination.py
from app.services.integration_service import (
    MAX_PAYLOAD_BYTES, cap_paginated_payload, integration_response_size,
)


def id_cursor(item):
    return item["cursor"]


def test_paginated_payload_counts_full_http_envelope_and_rewinds_cursor():
    items = [
        {"id": str(index), "cursor": str(index), "title": "基金" * 1000}
        for index in range(20)
    ]
    result = cap_paginated_payload(
        items, total=20, next_cursor="19", cursor_for=id_cursor,
    )
    assert integration_response_size(result) <= MAX_PAYLOAD_BYTES
    assert 0 < len(result["items"]) < len(items)
    assert result["truncated"] is True
    assert result["next_cursor"] == result["items"][-1]["cursor"]


def test_non_truncated_final_page_and_empty_list_preserve_null_cursor():
    final_page = cap_paginated_payload(
        [{"id": "1", "cursor": "1", "title": "短标题"}],
        total=1, next_cursor=None, cursor_for=id_cursor,
    )
    assert final_page["truncated"] is False
    assert final_page["next_cursor"] is None

    empty_page = cap_paginated_payload([], total=0, next_cursor=None, cursor_for=id_cursor)
    assert empty_page == {"items": [], "total": 0, "next_cursor": None, "truncated": False}


def test_single_oversized_item_fails_loudly():
    try:
        cap_paginated_payload(
            [{"id": "x", "cursor": "x", "text": "汉" * 9000}],
            total=1, next_cursor=None, cursor_for=id_cursor,
        )
    except ValueError as exc:
        assert "24576" in str(exc)
    else:
        raise AssertionError("oversized single item must not silently disappear")
```

任务测试直接覆盖标准模式成功停在 `llm_review=0.8` 的 Redis 形状、跨基金 403 与 Redis 缺失的 DB 降级，不得只留散文：

```python
# backend/tests/test_phase1b_tasks.py
import uuid
from app.models.models import AuditSession
from app.routers import tasks as task_store
from tests.conftest import seed_fund, seed_report


def test_completed_status_overrides_stale_stage_progress(
    db, api_key_client, monkeypatch,
):
    fund = seed_fund(db, code="000001")
    report = seed_report(db, fund)
    task_id = str(uuid.uuid4())
    monkeypatch.setattr(task_store, "_load", lambda _task_id: {
        "task_id": task_id, "report_id": str(report.id), "status": "completed",
        "current_stage": "done", "stages": [{"name": "llm_review", "progress": 0.8}],
        "issues_found": 2, "error": None,
    })
    response = api_key_client.get(f"/api/v1/integration/tasks/{task_id}")
    assert response.status_code == 200
    assert response.json()["result"] == {
        "task_id": task_id, "report_id": str(report.id), "state": "completed",
        "current_stage": "done", "progress_pct": 100, "issues_found": 2,
        "error": None, "poll_hint_sec": 2,
    }


def test_missing_redis_falls_back_and_fund_scope_still_denies(
    db, api_key_client, monkeypatch,
):
    report = seed_report(db, seed_fund(db, code="000001"), status="待复核")
    session = AuditSession(report_id=report.id, operator=api_key_client.user.id)
    db.add(session)
    db.commit()
    monkeypatch.setattr(task_store, "_load", lambda _task_id: None)

    fallback = api_key_client.get(f"/api/v1/integration/tasks/{session.id}")
    assert fallback.status_code == 200
    assert fallback.json()["result"]["state"] == "completed"
    assert fallback.json()["result"]["progress_pct"] == 100

    api_key_client.user.role = "fund_accountant"
    api_key_client.user.allowed_fund_codes = ["999999"]
    db.commit()
    denied = api_key_client.get(f"/api/v1/integration/tasks/{session.id}")
    assert denied.status_code == 403
    assert denied.json()["code"] == "FORBIDDEN_FUND"
```

FR-M2 红测分别构造 revoked/expired Key，断言两份 401 body 完全相等且 `caplog` 只含 prefix/失效原因；FR-M9 红测用同一 task 的旧/新两个快照交错回填，断言最终 `report_id` 仍是新值且 TTL 未丢失。

- [ ] **Step 2: 确认守卫和任务归属检查失败**

Run: `pytest tests/test_phase1b_pagination.py tests/test_phase1b_tasks.py -q`
Expected: FAIL，服务函数不存在，旧任务 payload 无报告归属且集成任务路由未注册。

- [ ] **Step 3: 实现守卫、稳定游标与任务读模型**

按 §1.1 实现完整包络字节守卫与复合游标。`cursor_for` 不设 id-only 回退；报告/问题生产调用方只能使用 `encode_cursor(created_at, id)`，章节使用 `offset`。仅当预算截断时从 `kept[-1]` 重算游标，未截断末页保留 `next_cursor=None`。同步把 §1.4 的 `IntegrationTestClient`、`api_key_client`、`read_only_key` 加入 `backend/tests/conftest.py`。

`get_task_status()` 读取 `audit:task:{task_id}` 后先取 `report_id` 并调用 `require_report_access`；Redis 载荷字段 `"status"` 映射为 API `"state"`。**只要 Redis `status == "completed"`，`progress_pct` 就固定为 100**，不得被标准模式遗留的 `llm_review=0.8` 覆盖；`failed` 返回最后阶段进度与 `error`；其它状态非空阶段取 `round(stages[-1]["progress"] * 100)` 并限制到 0–100，空阶段运行态为 0。Redis 不可用或键缺失时按 `AuditSession.id == task_uuid` 查到会话后先调用 `require_report_access`，再由 `AuditSession.completed_at` 与 `Report.status` 推导持久化降级（`completed_at is not None` 或 `Report.status in ("待复核","已完成","审核完成")` → `"completed"` / `100`；`Report.status in ("待提取","审核中")` → `"running"` / `0`；其余 → `"pending"` / `0`），`poll_hint_sec=2`。Redis 缺失与无权限必须分别走降级和 403，不能混为同一路径。

`complete_task`/`fail_task`/`update_task_progress` 除原地保留已有 `report_id` 外，支持可选 `report_id: str | None = None` 避免 Redis 键淘汰后 `_empty_task()` 丢失归属。FR-M2 将 revoked/expired 的对外文案统一为 `_invalid_api_key()` 默认文案，并记录不含 raw key 的结构化内部日志；FR-M9 用 Lua 读取最新 JSON、仅在 `report_id` 缺失时写入并以 `KEEPTTL` 保存，禁止用进入函数前的旧快照整对象覆盖。

- [ ] **Step 4: 跑绿定向测试**

Run: `pytest tests/test_phase1b_pagination.py tests/test_phase1b_tasks.py tests/test_phase1a_api_keys.py tests/test_phase1a_integration_audit.py -q`
Expected: PASS，完整 HTTP 包络不越界，标准模式 completed=100，跨基金任务读取被拒绝，FR-M2/M9 关闭。

- [ ] **Step 5: 提交**

```bash
git add backend/app/schemas/integration.py backend/app/services/integration_service.py backend/app/services/api_key_service.py backend/app/routers/tasks.py backend/app/routers/integration.py backend/tests/conftest.py backend/tests/test_phase1b_pagination.py backend/tests/test_phase1b_tasks.py backend/tests/test_phase1a_api_keys.py backend/tests/test_phase1a_integration_audit.py
git commit -m "feat: add bounded integration task queries"
```

## Task 2: 数据库幂等上传与真实异步审核

**Files:**
- Modify: `backend/app/models/models.py`, `backend/app/services/integration_service.py`, `backend/app/services/extraction_pipeline.py`, `backend/app/services/report_cleanup.py`, `backend/app/routers/integration.py`
- Create: `backend/app/services/integration_idempotency.py`, `backend/alembic/versions/a5c2d8e4f701_add_integration_upload_idempotency.py`
- Test: `backend/tests/test_phase1b_upload_audit.py`, `backend/tests/test_extraction_pipeline.py`, `backend/tests/test_report_cleanup_delete.py`, `backend/tests/test_phase1a_zero_llm_pipeline.py`, `backend/tests/test_resume_pending_extractions.py`
- Create (PG integration): `backend/tests/test_phase1b_pg_singleflight.py`

**Interfaces:**
- Consumes: `parse_upload_filename()`、`save_upload_file()`、`require_fund_code_access()`、`build_workbench_url()`、`run_extraction_pipeline()`、`run_audit_with_limit()`。
- Produces: `integration_idempotency.find_idempotent_upload(db, *, user_id: uuid.UUID, key: str, file_sha256: str) -> IntegrationUploadIdempotency | None`（未命中返回 `None`；同 key 同 hash 返回行，**重放沿用首次建档元数据**；同 key 异 hash 抛 `HTTPException(409, detail={"code": "IDEMPOTENCY_CONFLICT", ...})`）、`integration_idempotency.schedule_idempotent_pipeline(report_id: str) -> Literal["scheduled", "busy"]`（非阻塞入队，同进程 `_IN_FLIGHT_IDEMPOTENT_REPORTS` 去重，0 DB 连接）、`integration_idempotency.claim_and_run_idempotent_pipeline(report_id: str) -> Literal["ran", "busy", "done", "not_found"]`（先占 `_PIPELINE_SLOT_SEMAPHORE` 再 `SessionLocal()` + PG `FOR UPDATE NOWAIT` 执行提取或 `audit_only`）、`_resolve_extraction_session(db, report, *, session_id: str | None, operator_id: str | None) -> AuditSession`、`integration_service.upload_and_audit_stream(...)`、`integration_service.upload_and_audit()`、`integration_service.schedule_extraction_pipeline(task_id, report_id, *, session_id=None, operator_id=None) -> asyncio.Task[None]`（仅用于无 key 上传）、端点 #2；FR-M19 与复审 I-11、I-12 关闭。

- [ ] **Step 1: 写数据库唯一性、重放、冲突、文件边界与秒回红测**

```python
# backend/tests/test_phase1b_upload_audit.py
from io import BytesIO
import asyncio
import uuid
from types import SimpleNamespace
from unittest.mock import MagicMock
import pytest
from docx import Document
from app.core.config import settings
from app.models.models import AuditSession, IntegrationUploadIdempotency, Report
from app.services import extraction_pipeline, integration_idempotency, integration_service
from tests.conftest import _TestingSessionLocal, seed_fund, seed_report

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
UPLOAD_URL = "/api/v1/integration/reports/upload-and-audit"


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
    integration_idempotency._IN_FLIGHT_IDEMPOTENT_REPORTS.clear()
    monkeypatch.setattr(integration_idempotency, "SessionLocal", _TestingSessionLocal)
    monkeypatch.setattr("app.core.database.SessionLocal", _TestingSessionLocal)

    def fake_idempotent_schedule(report_id: str):
        with _TestingSessionLocal() as session:
            record = (
                session.query(IntegrationUploadIdempotency)
                .filter(IntegrationUploadIdempotency.report_id == uuid.UUID(report_id))
                .one_or_none()
            )
            if record is None or record.dispatch_state != "pending":
                return "busy"
            calls.append({
                "task_id": str(record.task_id),
                "report_id": str(record.report_id),
                "session_id": str(record.task_id),
                "operator_id": str(record.user_id),
                "idempotent": True,
            })
            record.dispatch_state = "done"
            session.commit()
            return "scheduled"

    def fake_unkeyed_schedule(task_id, report_id, **kwargs):
        calls.append({"task_id": task_id, "report_id": report_id, "idempotent": False, **kwargs})
        return MagicMock()

    monkeypatch.setattr(integration_idempotency, "schedule_idempotent_pipeline", fake_idempotent_schedule)
    monkeypatch.setattr(integration_service, "schedule_extraction_pipeline", fake_unkeyed_schedule)
    yield calls
    integration_idempotency._IN_FLIGHT_IDEMPOTENT_REPORTS.clear()


def upload(client, content, *, key="client-2026-annual-v1", extra=None):
    data = {} if key is None else {"idempotency_key": key}
    data.update(extra or {})
    return client.post(
        UPLOAD_URL,
        files={"file": ("000001_年度报告.docx", content, DOCX_MIME)},
        data=data,
    )


def test_same_key_replays_committed_identity_without_duplicate(
    db, api_key_client, uploaded_docx, scheduled_pipelines,
):
    seed_fund(db, code="000001")
    first = upload(api_key_client, uploaded_docx)
    # 第一次提交后响应丢失；重试必须查询数据库身份，而不是再创建 Report。
    second = upload(api_key_client, uploaded_docx)

    assert first.status_code == second.status_code == 200
    assert first.json()["result"] == second.json()["result"]
    assert first.json()["result"]["idempotency_persisted"] is True
    assert db.query(Report).count() == 1
    assert len(scheduled_pipelines) == 1
    assert first.elapsed.total_seconds() < 2


def test_missing_key_never_shares_identity(
    db, api_key_client, uploaded_docx, scheduled_pipelines,
):
    seed_fund(db, code="000001")
    first = upload(api_key_client, uploaded_docx, key=None)
    second = upload(api_key_client, uploaded_docx, key=None)
    assert first.json()["result"]["report_id"] != second.json()["result"]["report_id"]
    assert db.query(Report).count() == 2
    assert len(scheduled_pipelines) == 2


def test_same_key_different_hash_conflicts(
    db, api_key_client, uploaded_docx, scheduled_pipelines,
):
    seed_fund(db, code="000001")
    assert upload(api_key_client, uploaded_docx).status_code == 200
    conflict = upload(api_key_client, uploaded_docx + b"different")
    assert conflict.status_code == 409
    assert conflict.json()["code"] == "IDEMPOTENCY_CONFLICT"
    assert db.query(Report).count() == 1
    assert len(scheduled_pipelines) == 1
```

继续在同一测试文件写以下独立红测，避免把关键负例留在“补充”里：

```python
@pytest.mark.asyncio
async def test_resume_and_retry_share_one_claim_and_original_identity(
    db, api_key_client, uploaded_docx, scheduled_pipelines, monkeypatch,
):
    seed_fund(db, code="000001")
    with monkeypatch.context() as scoped:
        # 另一 worker/后台任务正执行幂等单飞：首次响应返回原身份，但不启动第二条流水线。
        scoped.setattr(
            integration_idempotency, "schedule_idempotent_pipeline", lambda _report_id: "busy",
        )
        first = upload(api_key_client, uploaded_docx)
    record = db.query(IntegrationUploadIdempotency).one()
    assert record.dispatch_state == "pending"
    assert len(scheduled_pipelines) == 0

    # 锁释放后，启动恢复与客户端重试走同一个 helper；done 后两者都不再调度。
    await extraction_pipeline.resume_interrupted_pipelines()
    second = upload(api_key_client, uploaded_docx)
    await extraction_pipeline.resume_interrupted_pipelines()

    assert len(scheduled_pipelines) == 1
    call = scheduled_pipelines[0]
    assert call["task_id"] == str(record.task_id)
    assert call["session_id"] == str(record.task_id)
    assert call["operator_id"] == str(api_key_client.user.id)
    assert second.json()["result"]["report_id"] == first.json()["result"]["report_id"]
    assert second.json()["result"]["task_id"] == str(record.task_id)
    assert db.query(Report).count() == 1
    assert db.query(AuditSession).count() == 1


def test_redis_outage_does_not_break_durable_idempotency(
    db, api_key_client, uploaded_docx, scheduled_pipelines, monkeypatch,
):
    seed_fund(db, code="000001")
    def unavailable():
        raise RuntimeError("redis down")
    monkeypatch.setattr("app.core.redis_client.get_redis", unavailable)
    monkeypatch.setattr("app.routers.tasks.get_redis", unavailable)

    first = upload(api_key_client, uploaded_docx)
    second = upload(api_key_client, uploaded_docx)
    assert first.status_code == second.status_code == 200
    assert first.json()["result"] == second.json()["result"]
    assert first.json()["result"]["idempotency_persisted"] is True
    assert db.query(Report).count() == 1
    assert len(scheduled_pipelines) == 1


def test_oversized_file_is_413(db, api_key_client):
    seed_fund(db, code="000001")
    oversized = b"%PDF-" + b"0" * (50 * 1024 * 1024)
    response = api_key_client.post(
        UPLOAD_URL,
        files={"file": ("000001_年度报告.pdf", oversized, "application/pdf")},
    )
    assert response.status_code == 413
    assert response.json()["code"] == "FILE_TOO_LARGE"
    assert db.query(Report).count() == 0


@pytest.mark.parametrize("filename,content", [
    ("000001_年度报告.doc", b"%PDF-not-a-docx"),
    ("000001_年度报告.docx", b"not-a-zip"),
])
def test_invalid_file_type_has_no_side_effects(
    db, api_key_client, filename, content,
):
    seed_fund(db, code="000001")
    response = api_key_client.post(UPLOAD_URL, files={"file": (filename, content, DOCX_MIME)})
    assert response.status_code == 415
    assert response.json()["code"] == "UNSUPPORTED_FILE_TYPE"
    assert db.query(Report).count() == 0


def test_invalid_period_and_forbidden_fund_have_no_side_effects(
    db, api_key_client, uploaded_docx,
):
    seed_fund(db, code="000001")
    bad_period = upload(api_key_client, uploaded_docx, extra={"period_end": "2026-99-99"})
    assert bad_period.status_code == 422
    assert bad_period.json()["code"] == "INVALID_PERIOD_END"

    api_key_client.user.role = "fund_accountant"
    api_key_client.user.allowed_fund_codes = ["999999"]
    db.commit()
    denied = upload(api_key_client, uploaded_docx)
    assert denied.status_code == 403
    assert denied.json()["code"] == "FORBIDDEN_FUND"
    assert db.query(Report).count() == 0
```

```python
def test_blank_key_behaves_as_missing(db, api_key_client, uploaded_docx, scheduled_pipelines):
    seed_fund(db, code="000001")
    first = upload(api_key_client, uploaded_docx, key="   ")
    second = upload(api_key_client, uploaded_docx, key="   ")
    assert first.json()["result"]["report_id"] != second.json()["result"]["report_id"]
    assert db.query(Report).count() == 2
    assert len(scheduled_pipelines) == 2


def test_sync_schedule_failure_compensates_before_retry(
    db, api_key_client, uploaded_docx, scheduled_pipelines, monkeypatch,
):
    seed_fund(db, code="000001")
    def boom(*args, **kwargs):
        raise RuntimeError("no running loop")
    with monkeypatch.context() as scoped:
        scoped.setattr(integration_idempotency, "schedule_idempotent_pipeline", boom)
        failed = upload(api_key_client, uploaded_docx)
    assert failed.status_code == 500
    assert failed.json()["code"] == "SCHEDULE_FAILED"
    assert db.query(Report).count() == 0
    assert db.query(AuditSession).count() == 0
    assert db.query(IntegrationUploadIdempotency).count() == 0

    recovered = upload(api_key_client, uploaded_docx)
    assert recovered.status_code == 200
    assert db.query(Report).count() == 1
    assert len(scheduled_pipelines) == 1


def test_replay_schedule_failure_preserves_committed_identity(
    db, api_key_client, uploaded_docx, scheduled_pipelines, monkeypatch,
):
    seed_fund(db, code="000001")
    with monkeypatch.context() as scoped:
        scoped.setattr(integration_idempotency, "schedule_idempotent_pipeline", lambda _report_id: "busy")
        first = upload(api_key_client, uploaded_docx)
    def boom(*args, **kwargs):
        raise RuntimeError("no running loop")
    with monkeypatch.context() as scoped:
        scoped.setattr(integration_idempotency, "schedule_idempotent_pipeline", boom)
        failed = upload(api_key_client, uploaded_docx)
    assert failed.status_code == 500
    assert db.query(Report).count() == 1
    assert db.query(AuditSession).count() == 1
    assert db.query(IntegrationUploadIdempotency).one().dispatch_state == "pending"

    recovered = upload(api_key_client, uploaded_docx)
    assert recovered.json()["result"]["report_id"] == first.json()["result"]["report_id"]
    assert db.query(Report).count() == 1
    assert len(scheduled_pipelines) == 1


def test_schedule_uses_running_loop_and_keeps_strong_reference(monkeypatch):
    created = []
    task = MagicMock()
    loop = SimpleNamespace(create_task=lambda coro: (created.append(coro), task)[1])
    monkeypatch.setattr(asyncio, "get_running_loop", lambda: loop)

    integration_service.schedule_extraction_pipeline("task-1", "report-1")
    assert len(created) == 1
    assert task in integration_service._BACKGROUND_TASKS
    task.add_done_callback.assert_called_once()
    created[0].close()
    integration_service._BACKGROUND_TASKS.discard(task)


def test_upload_workbench_url_is_null_in_prod_without_base(
    db, api_key_client, uploaded_docx, scheduled_pipelines, monkeypatch,
):
    seed_fund(db, code="000001")
    monkeypatch.setattr(settings, "APP_DEBUG", False)
    monkeypatch.setattr(settings, "INTEGRATION_WEB_BASE_URL", "")
    response = upload(api_key_client, uploaded_docx, key=None)
    assert response.status_code == 200
    assert response.json()["result"]["workbench_url"] is None


def test_schedule_idempotent_pipeline_dedupes_and_cleans_on_loop_error(monkeypatch):
    integration_idempotency._IN_FLIGHT_IDEMPOTENT_REPORTS.clear()
    created = []
    task = MagicMock()
    loop = SimpleNamespace(create_task=lambda coro: (created.append(coro), task)[1])
    monkeypatch.setattr(asyncio, "get_running_loop", lambda: loop)

    assert integration_idempotency.schedule_idempotent_pipeline("report-1") == "scheduled"
    assert integration_idempotency.schedule_idempotent_pipeline("report-1") == "busy"
    assert len(created) == 1
    assert task in integration_idempotency._BACKGROUND_TASKS
    created[0].close()
    integration_idempotency._BACKGROUND_TASKS.discard(task)
    integration_idempotency._IN_FLIGHT_IDEMPOTENT_REPORTS.clear()

    def fail_create_task(coro):
        raise RuntimeError("loop stopped")

    monkeypatch.setattr(asyncio, "get_running_loop", lambda: SimpleNamespace(create_task=fail_create_task))
    with pytest.raises(RuntimeError, match="loop stopped"):
        integration_idempotency.schedule_idempotent_pipeline("report-2")
    assert "report-2" not in integration_idempotency._IN_FLIGHT_IDEMPOTENT_REPORTS


@pytest.mark.asyncio
@pytest.mark.parametrize("report_status,expected_audit_only", [("待提取", False), ("审核中", True)])
async def test_slot_exhausted_does_not_open_lock_session_for_extract_or_audit(
    db, api_key_client, monkeypatch, report_status, expected_audit_only,
):
    report = seed_report(db, seed_fund(db, code="000001"), status=report_status)
    session = AuditSession(report_id=report.id, operator=api_key_client.user.id)
    db.add(session)
    db.flush()
    record = IntegrationUploadIdempotency(
        user_id=api_key_client.user.id, idempotency_key="slot-gate", file_sha256="d" * 64,
        report_id=report.id, task_id=session.id, dispatch_state="pending",
    )
    db.add(record)
    db.commit()

    sem = asyncio.Semaphore(1)
    await sem.acquire()
    monkeypatch.setattr(integration_idempotency, "_PIPELINE_SLOT_SEMAPHORE", sem)
    opened = []

    def tracked_session():
        opened.append(1)
        return _TestingSessionLocal()

    monkeypatch.setattr(integration_idempotency, "SessionLocal", tracked_session)
    calls = []

    async def fake_execute(*, task_id, report_id, session_id, operator_id, audit_only):
        calls.append({
            "task_id": task_id, "report_id": report_id,
            "session_id": session_id, "operator_id": operator_id, "audit_only": audit_only,
        })
        with _TestingSessionLocal() as biz_db:
            row = biz_db.get(Report, uuid.UUID(report_id))
            row.status = "待复核"
            biz_db.commit()

    monkeypatch.setattr(integration_idempotency, "_execute_claimed_pipeline", fake_execute)

    task = asyncio.create_task(integration_idempotency.claim_and_run_idempotent_pipeline(str(report.id)))
    await asyncio.sleep(0)
    await asyncio.sleep(0)
    assert not task.done()
    assert opened == []
    assert calls == []

    sem.release()
    result = await task
    assert result == "ran"
    assert len(opened) == 1
    assert len(calls) == 1
    assert calls[0]["audit_only"] is expected_audit_only
    assert calls[0]["task_id"] == str(record.task_id)
    db.expire_all()
    assert db.get(IntegrationUploadIdempotency, record.id).dispatch_state == "done"
    assert not sem.locked()


@pytest.mark.asyncio
async def test_resume_yields_and_does_not_checkout_lock_sessions_in_loop(
    db, api_key_client, monkeypatch,
):
    integration_idempotency._IN_FLIGHT_IDEMPOTENT_REPORTS.clear()
    records = []
    for idx in range(5):
        status = "待提取" if idx % 2 == 0 else "审核中"
        report = seed_report(db, seed_fund(db, code=f"00000{idx}"), status=status)
        session = AuditSession(report_id=report.id, operator=api_key_client.user.id)
        db.add(session)
        db.flush()
        record = IntegrationUploadIdempotency(
            user_id=api_key_client.user.id, idempotency_key=f"resume-{idx}", file_sha256="e" * 64,
            report_id=report.id, task_id=session.id, dispatch_state="pending",
        )
        db.add(record)
        records.append(record)
    db.commit()

    sem = asyncio.Semaphore(1)
    await sem.acquire()
    monkeypatch.setattr(integration_idempotency, "_PIPELINE_SLOT_SEMAPHORE", sem)
    lock_opened = []

    def tracked_lock_session():
        lock_opened.append(1)
        return _TestingSessionLocal()

    monkeypatch.setattr(integration_idempotency, "SessionLocal", tracked_lock_session)
    monkeypatch.setattr("app.core.database.SessionLocal", _TestingSessionLocal)

    async def fake_execute(*, task_id, report_id, session_id, operator_id, audit_only):
        with _TestingSessionLocal() as biz_db:
            row = biz_db.get(Report, uuid.UUID(report_id))
            row.status = "待复核"
            biz_db.commit()

    monkeypatch.setattr(integration_idempotency, "_execute_claimed_pipeline", fake_execute)

    resumed = await extraction_pipeline.resume_interrupted_pipelines()
    assert resumed == {"extract": 3, "audit": 2}
    assert lock_opened == []

    sem.release()
    await asyncio.gather(*list(integration_idempotency._BACKGROUND_TASKS))
    db.expire_all()
    assert all(db.get(IntegrationUploadIdempotency, r.id).dispatch_state == "done" for r in records)
    assert integration_idempotency._IN_FLIGHT_IDEMPOTENT_REPORTS == set()


def test_resolve_extraction_session_reuses_id_or_preserves_legacy_creation(
    db, api_key_client,
):
    report = seed_report(db, seed_fund(db, code="000001"))
    original = AuditSession(report_id=report.id, operator=api_key_client.user.id)
    db.add(original)
    db.commit()

    reused = extraction_pipeline._resolve_extraction_session(
        db, report, session_id=str(original.id), operator_id=str(uuid.uuid4()),
    )
    assert reused.id == original.id
    assert reused.operator == api_key_client.user.id
    assert db.query(AuditSession).count() == 1

    legacy = extraction_pipeline._resolve_extraction_session(
        db, report, session_id=None, operator_id=None,
    )
    assert legacy.id != original.id
    assert legacy.operator == api_key_client.user.id  # 既有首个 admin 行为
    assert db.query(AuditSession).count() == 2


def test_idempotency_resume_ownership_does_not_capture_newer_audit(
    db, api_key_client,
):
    report = seed_report(db, seed_fund(db, code="000001"), status="审核中")
    original = AuditSession(report_id=report.id, operator=api_key_client.user.id)
    newer = AuditSession(report_id=report.id, operator=api_key_client.user.id)
    db.add_all([original, newer])
    db.flush()
    record = IntegrationUploadIdempotency(
        user_id=api_key_client.user.id, idempotency_key="initial-upload", file_sha256="c" * 64,
        report_id=report.id, task_id=original.id, dispatch_state="done",
    )
    assert extraction_pipeline._idempotency_owns_active_session(record, original) is True
    assert extraction_pipeline._idempotency_owns_active_session(record, newer) is False


# 以下加入 backend/tests/test_report_cleanup_delete.py，覆盖新增 FK 的删除顺序。
def _report_with_idempotency(db, user):
    report = seed_report(db, seed_fund(db, code=uuid.uuid4().hex[:6]))
    session = AuditSession(report_id=report.id, operator=user.id)
    db.add(session)
    db.flush()
    db.add(IntegrationUploadIdempotency(
        user_id=user.id, idempotency_key=uuid.uuid4().hex, file_sha256="b" * 64,
        report_id=report.id, task_id=session.id, dispatch_state="pending",
    ))
    db.commit()
    return report


def test_delete_report_removes_idempotency_before_session(db, api_key_client):
    from app.services.report_cleanup import delete_single_report
    report = _report_with_idempotency(db, api_key_client.user)
    delete_single_report(db, str(report.id), api_key_client.user)
    assert db.get(Report, report.id) is None
    assert db.query(IntegrationUploadIdempotency).count() == 0


def test_clear_all_removes_idempotency_before_session(db, api_key_client):
    from app.services.report_cleanup import clear_all_reports_and_issues
    _report_with_idempotency(db, api_key_client.user)
    clear_all_reports_and_issues(db, api_key_client.user)
    assert db.query(IntegrationUploadIdempotency).count() == 0
    assert db.query(Report).count() == 0
```

`test_same_key_replays_committed_identity_without_duplicate` 覆盖 done 重放不重复调度，`test_resume_and_retry_share_one_claim_and_original_identity` 覆盖 resume/retry 的单飞与原身份。新增 `test_phase1b_pg_singleflight.py` 用两个独立 PG Session 证明真实锁竞争，不以 SQLite 顺序调用冒充：

```python
# backend/tests/test_phase1b_pg_singleflight.py
import os
import uuid
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from app.models.models import AuditSession, IntegrationUploadIdempotency, Report
from app.services import integration_idempotency
from tests.conftest import seed_fund, seed_report, seed_user


@pytest.fixture
def pg_session_factory():
    dsn = os.environ.get("TEST_PG_DATABASE_URL")
    if not dsn:
        pytest.skip("TEST_PG_DATABASE_URL 未配置；Task 10 的独立 PG 门禁执行")
    engine = create_engine(dsn)
    factory = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    yield factory
    engine.dispose()


@pytest.mark.asyncio
@pytest.mark.parametrize("report_status,expected_audit_only", [("待提取", False), ("审核中", True)])
async def test_pg_lock_release_recovers_same_identity(
    pg_session_factory, monkeypatch, report_status, expected_audit_only,
):
    db = pg_session_factory()
    lock_a = pg_session_factory()
    try:
        user = seed_user(db, username=f"pg-{uuid.uuid4().hex[:8]}", role="admin")
        report = seed_report(
            db, seed_fund(db, code=uuid.uuid4().hex[:6]), status=report_status,
        )
        session = AuditSession(report_id=report.id, operator=user.id)
        db.add(session)
        db.flush()
        record = IntegrationUploadIdempotency(
            user_id=user.id, idempotency_key="pg-singleflight", file_sha256="a" * 64,
            report_id=report.id, task_id=session.id, dispatch_state="pending",
        )
        db.add(record)
        db.commit()

        # A 模拟另一 worker 正在执行：事务未提交，行锁真实持有。
        lock_a.query(IntegrationUploadIdempotency).filter_by(id=record.id).with_for_update().one()
        calls = []
        monkeypatch.setattr(integration_idempotency, "SessionLocal", pg_session_factory)

        async def fake_execute(*, task_id, report_id, session_id, operator_id, audit_only):
            calls.append({
                "task_id": task_id, "report_id": report_id,
                "session_id": session_id, "operator_id": operator_id, "audit_only": audit_only,
            })
            with pg_session_factory() as biz_db:
                row = biz_db.get(Report, uuid.UUID(report_id))
                row.status = "待复核"
                biz_db.commit()

        monkeypatch.setattr(integration_idempotency, "_execute_claimed_pipeline", fake_execute)
        assert await integration_idempotency.claim_and_run_idempotent_pipeline(str(report.id)) == "busy"
        assert calls == []

        # 不提交直接关闭，模拟进程崩溃；DB 回滚并释放锁，记录仍为 pending。
        lock_a.rollback()
        lock_a.close()
        assert await integration_idempotency.claim_and_run_idempotent_pipeline(str(report.id)) == "ran"
        assert len(calls) == 1
        assert calls[0]["task_id"] == str(record.task_id)
        assert calls[0]["session_id"] == str(record.task_id)
        assert calls[0]["operator_id"] == str(user.id)
        assert calls[0]["audit_only"] is expected_audit_only
        assert await integration_idempotency.claim_and_run_idempotent_pipeline(str(report.id)) == "done"
        assert len(calls) == 1
        db.expire_all()
        assert db.query(AuditSession).filter_by(report_id=report.id).count() == 1
        assert db.get(IntegrationUploadIdempotency, record.id).dispatch_state == "done"
    finally:
        lock_a.close()
        db.close()
```

该 PG 文件默认只在 `TEST_PG_DATABASE_URL` 存在时运行，Task 10 必须先完成迁移再执行，skip 不能记为真实并发 PASS。FR-M19 同时新增零 LLM 保留历史数据与标准模式空调用 `persist_extracted_data` 的对照红测，断言历史 JSON/表均保留且标准模式调用一次 persist。

- [ ] **Step 2: 确认旧上传无持久幂等且迁移前模型不存在**

Run: `pytest tests/test_phase1b_upload_audit.py tests/test_phase1a_zero_llm_pipeline.py -q`
Expected: FAIL，端点 #2、`IntegrationUploadIdempotency` 与新迁移均不存在。

- [ ] **Step 3: 实现持久身份、原子调度认领、流式哈希与 async 入口**

新增模型/迁移，`down_revision="f4a1c2e8b901"`。表只存身份与哈希，不存文件内容或 API Key：

```python
class IntegrationUploadIdempotency(Base):
    __tablename__ = "integration_upload_idempotency"
    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_integration_upload_user_key"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id"), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(128), nullable=False)
    file_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    report_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("report.id"), nullable=False, unique=True)
    task_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("audit_session.id"), nullable=False, unique=True)
    dispatch_state: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)
```

迁移包含该唯一约束、两个身份 FK、`user_id` 普通索引与完整 `downgrade()`；Task 10 必须做真实 PG upgrade→downgrade→upgrade 往返。`key = (idempotency_key or "").strip() or None`，非空最长 128。`integration_idempotency.find_idempotent_upload(db, *, user_id, key, file_sha256)` 全部定义在 `integration_idempotency.py`：未命中返回 `None`；同 key 不同 hash 抛 `HTTPException(409, detail={"code": "IDEMPOTENCY_CONFLICT", "message": "相同幂等键对应了不同的文件内容"})`；同 key 同 hash 返回已有记录并由调用方执行 `require_report_access()`，保证白名单收缩即时生效（**重放以首次建档的基金/类型/期末元数据为准，基金白名单检验先于幂等查询**）。无 key 完全不查询/写入幂等表，更不以 `"None"` 作为键。

不修改已超 800 行门禁的 `reports.py`。`upload_and_audit_stream(...)` 复用 `report_helpers.parse_upload_filename` 与 `file_safety.save_upload_file`，先做 `.docx/.pdf` 后缀、魔术字节（ZIP local-header `PK\x03\x04` / `%PDF-`）与 1 MiB chunk 流式读/SHA-256；累计 >`50 * 1024 * 1024` 抛 413 `FILE_TOO_LARGE`，再 `seek(0)` 落盘，不得一次性读入 50 MiB。`period_end` 经 `date.fromisoformat()` 转为 `datetime.date`，非法格式返回 422 `INVALID_PERIOD_END`。

同一 DB 事务创建 `Report(status="待提取")`、`AuditSession(operator=current_user.id)` 与上述幂等行并提交，`task_id=str(session.id)`。唯一冲突时 rollback 后按 `(user_id,key)` 复读并走同 hash 重放，不能再插入 Report。`run_extraction_pipeline` 与 `_run_extraction_pipeline_body` 扩展为 `(task_id, report_id, *, session_id=None, operator_id=None)`；`run_extraction_pipeline` 仅在 `session_id is not None or operator_id is not None` 时才向 `_run_extraction_pipeline_body` 传递关键字参数（保持既有 `test_resume_pending_extractions.py` 对 2 参 `fake_body(task_id, report_id)` 的 monkeypatch 兼容），且**不得**改动 `_extraction_semaphore` 在 `run_audit_with_limit` 之前释放的边界，也**不得**在 `run_audit_with_limit` 外层或内部增加信号量（保留 `test_resume_pending_extractions.py:150-203` 与 `test_audit_channel_semaphores.py:228` 的并发契约）。提取末尾调用以下单一解析函数，不得让集成路径再插入第二条 AuditSession，也不得删除旧调用的缺省建会话行为：

```python
def _resolve_extraction_session(
    db, report, *, session_id: str | None, operator_id: str | None,
) -> AuditSession:
    if session_id is None:
        system_user = db.query(User).filter(User.role == "admin").first()
        resolved_operator = (
            uuid.UUID(operator_id) if operator_id
            else system_user.id if system_user else uuid.uuid4()
        )
        session = AuditSession(report_id=report.id, operator=resolved_operator)
        db.add(session)
    else:
        session = db.get(AuditSession, uuid.UUID(session_id))
        if session is None or session.report_id != report.id:
            raise ValueError("EXTRACTION_SESSION_MISMATCH")
    db.commit()  # 同时持久化前面的 report.status="审核中"
    db.refresh(session)
    return session
```

**I-11/I-12 槽位门控单飞契约（N-8 单一模块归属；不恢复持久化 `scheduled`）：** `dispatch_state` 只有 `pending/done`；“正在执行”仍由 `integration_upload_idempotency` 行上的 PG `FOR UPDATE NOWAIT` 锁表示。所有幂等单飞逻辑、`_PIPELINE_SLOT_SEMAPHORE = asyncio.Semaphore(3)`、`_IN_FLIGHT_IDEMPOTENT_REPORTS: set[str]`、`_BACKGROUND_TASKS: set[asyncio.Task]` 以及它们引用的 `SessionLocal` **全部定义并保留在 `backend/app/services/integration_idempotency.py`**；`integration_service.py` 与 `extraction_pipeline.py` 必须通过模块调用 `integration_idempotency.schedule_idempotent_pipeline(...)` 与 `integration_idempotency.find_idempotent_upload(...)`，不得在 `integration_service.py` 复制重导出或另绑 `SessionLocal`。

为同时避免「先借锁连接再进信号量导致占满 `database.py:11-14` 的 30 条连接池（并堵死前 3 条业务 SQL）」与「在 HTTP 请求或 `lifespan` 启动循环内阻塞 `await` 占槽（导致 >2s 超时或卡住启动）」，幂等调度拆分为同模块两个函数：**先在后台协程 `async with _PIPELINE_SLOT_SEMAPHORE:`（同时覆盖提取 `audit_only=False` 与仅审核 `audit_only=True`）占槽，再打开 `lock_db = SessionLocal()` 拿行锁**，使锁连接峰值严格 ≤3，且锁释放与槽位归还在同一 `try/finally` + `async with` 退出路径：

```python
# backend/app/services/integration_idempotency.py
import asyncio
import uuid
from typing import Literal
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from ..core.database import SessionLocal

ACTIVE_PIPELINE_STATUSES = {"待提取", "待审核", "审核中"}
_PIPELINE_SLOT_SEMAPHORE = asyncio.Semaphore(3)
_IN_FLIGHT_IDEMPOTENT_REPORTS: set[str] = set()
_BACKGROUND_TASKS: set[asyncio.Task] = set()


def _lock_not_available(exc: OperationalError) -> bool:
    return (
        getattr(exc.orig, "pgcode", None) == "55P03"
        or getattr(getattr(exc.orig, "diag", None), "sqlstate", None) == "55P03"
    )


async def _execute_claimed_pipeline(
    *, task_id: str, report_id: str, session_id: str, operator_id: str, audit_only: bool,
) -> None:
    from .extraction_pipeline import run_audit_with_limit, run_extraction_pipeline

    if audit_only:
        await run_audit_with_limit(task_id, report_id, session_id)
    else:
        await run_extraction_pipeline(
            task_id=task_id, report_id=report_id,
            session_id=session_id, operator_id=operator_id,
        )


async def claim_and_run_idempotent_pipeline(
    report_id: str,
) -> Literal["ran", "busy", "done", "not_found"]:
    async with _PIPELINE_SLOT_SEMAPHORE:
        lock_db = SessionLocal()
        try:
            if lock_db.bind is not None and lock_db.bind.dialect.name == "postgresql":
                # 只禁用本锁事务的 idle timeout；连接死亡仍由 PG 自动释放行锁。
                lock_db.execute(text("SET LOCAL idle_in_transaction_session_timeout = 0"))
            record = (
                lock_db.query(IntegrationUploadIdempotency)
                .filter(
                    IntegrationUploadIdempotency.report_id == uuid.UUID(report_id),
                    IntegrationUploadIdempotency.dispatch_state == "pending",
                )
                .with_for_update(nowait=True)
                .one_or_none()
            )
            if record is None:
                exists = lock_db.query(IntegrationUploadIdempotency).filter(
                    IntegrationUploadIdempotency.report_id == uuid.UUID(report_id),
                ).one_or_none()
                return "done" if exists is not None else "not_found"

            report = lock_db.get(Report, record.report_id)
            if report.status not in ACTIVE_PIPELINE_STATUSES:
                record.dispatch_state = "done"
                lock_db.commit()
                return "done"

            await _execute_claimed_pipeline(
                task_id=str(record.task_id),
                report_id=str(record.report_id),
                session_id=str(record.task_id),
                operator_id=str(record.user_id),
                audit_only=report.status == "审核中",
            )
            lock_db.expire(report)
            fresh_report = lock_db.get(Report, record.report_id)
            record.dispatch_state = (
                "done" if fresh_report and fresh_report.status not in ACTIVE_PIPELINE_STATUSES else "pending"
            )
            lock_db.commit()
            return "ran"
        except OperationalError as exc:
            lock_db.rollback()
            if _lock_not_available(exc):
                return "busy"
            raise
        except BaseException:
            lock_db.rollback()  # 连接/进程异常退出时由 DB 自动等价回滚并释放行锁。
            raise
        finally:
            lock_db.close()


def schedule_idempotent_pipeline(report_id: str) -> Literal["scheduled", "busy"]:
    """非阻塞入队（0 DB 连接）；单飞执行协程先占并发槽再借锁连接。"""
    if report_id in _IN_FLIGHT_IDEMPOTENT_REPORTS:
        return "busy"

    async def _run_tracked() -> None:
        try:
            await claim_and_run_idempotent_pipeline(report_id)
        finally:
            _IN_FLIGHT_IDEMPOTENT_REPORTS.discard(report_id)

    _IN_FLIGHT_IDEMPOTENT_REPORTS.add(report_id)
    coro = _run_tracked()
    try:
        task = asyncio.get_running_loop().create_task(coro)
    except BaseException:
        coro.close()
        _IN_FLIGHT_IDEMPOTENT_REPORTS.discard(report_id)
        raise
    _BACKGROUND_TASKS.add(task)
    task.add_done_callback(_BACKGROUND_TASKS.discard)
    return "scheduled"
```

因此：同进程并发由 `_IN_FLIGHT_IDEMPOTENT_REPORTS` 先去重（不白占槽也不借连接）；跨进程锁被其它 worker 持有时在取到槽后由 `FOR UPDATE NOWAIT` 返回 `"busy"` 并立即释放槽位与连接，绝不走旧恢复分支；进程在入队前、排队中或执行中退出，锁都随连接释放且记录仍为 `pending`，恢复可用原 ID 重试；同步调度异常由 `coro.close()` 与 `_IN_FLIGHT_IDEMPOTENT_REPORTS.discard(report_id)` 清理，**仅首次创建请求**可补偿删除本次幂等行、`AuditSession`、`Report` 与上传文件；重试或 resume 调度失败必须保留既有行和报告为 `pending`，由后续重试/启动恢复接管，不得误删客户端已知的 ID。

`resume_interrupted_pipelines()` 先用一次短 `db = SessionLocal()` 批量查出 `"待提取"/"待审核"/"审核中"` 三类报告、**全部三态报告**按 `started_at` 最新的 `AuditSession`（修正现码只查 `pending_audit` 的范围）以及对应 `IntegrationUploadIdempotency` 行，随即 `db.close()`；同步更新 `backend/tests/test_resume_pending_extractions.py` 的 `_FakeSession.query` 以识别 `IntegrationUploadIdempotency` 并默认返回 `[]`。归属判定单独实现为 `_idempotency_owns_active_session(record, latest_session) -> bool`，仅在 `record is not None and latest_session is not None and latest_session.id == record.task_id` 时返回 true；返回 true 时局部导入 `integration_idempotency`，仅在 `record.dispatch_state == "pending"` 时调用非阻塞 `integration_idempotency.schedule_idempotent_pipeline(report_id)`（`done` 直接跳过，无论 `pending/done` 或 `scheduled/busy` 都绝不再进入旧的随机 `task_id` 恢复分支）。每处理一条报告执行 `await asyncio.sleep(0)` 让出事件循环，不在循环内连续借锁连接阻塞 `lifespan`。无幂等行或最新 session 不同都走现有旧逻辑，历史 `done` 幂等行不得屏蔽后续 #3 审核。旧逻辑继续保留随机 `task_id`、`session_id=None` 的缺省建会话行为。

`audit_only=True` 时使用同一 `task_id/session_id` 在 `_execute_claimed_pipeline` 走 `run_audit_with_limit`（受外层 `_PIPELINE_SLOT_SEMAPHORE` 门控，不改 `run_audit_with_limit` 自身），不得另造 `task_id`；因此初次上传在提取中或审核中崩溃都不会让客户端轮询孤儿 ID。

HTTP #2 路由和 Task 6 MCP 上传 handler 都必须是 `async def`。有幂等行时调用 `integration_idempotency.schedule_idempotent_pipeline(str(record.report_id))`；无 key（或空白 key）的普通上传仍调用 `integration_service.schedule_extraction_pipeline(task_id=..., report_id=..., session_id=..., operator_id=...)`（仅用于无 key 上传，不携带行锁参数）。响应为 `{report_id, task_id, state, workbench_url, idempotency_persisted}`；`workbench_url` 必须调用现成 `app.services.integration_urls.build_workbench_url(report.id)`（生产 `APP_DEBUG=False` 且 `INTEGRATION_WEB_BASE_URL=""` 时为 `null`）；有 key 且数据库事务提交成功时 `idempotency_persisted` 为 true，无 key 为 false。Redis 故障只影响任务进度缓存，不再把 `idempotency_persisted` 错报为 false。

`report_cleanup.py` 同步引入新模型：单报告删除在现第 4 步删除 AuditSession **之前**删除该 report 的 `IntegrationUploadIdempotency`；`clear_all_reports_and_issues()` 也在批量删除 AuditSession 之前清空幂等行，避免新 FK 阻断删除。不得依赖尚未声明的 ORM cascade。

FR-M19 保留 `extraction_pipeline.py:269-272` 的历史 JSON carry-over 与 `:315-320` 的零 LLM 跳过 persist，仅把 `:315` 改为 `if settings.SERVER_ZERO_LLM_MODE:`，删除不可达的“零 LLM + 非空 extracted_data”组合；不得误删跨期数据保留逻辑。

- [ ] **Step 4: 跑绿上传与旧上传回归**

Run: `pytest tests/test_phase1b_upload_audit.py tests/test_reports.py tests/test_extraction_pipeline.py tests/test_report_cleanup_delete.py tests/test_phase1a_zero_llm_pipeline.py tests/test_resume_pending_extractions.py tests/test_audit_channel_semaphores.py -q`
Run (PG): `TEST_PG_DATABASE_URL="$DATABASE_URL" pytest tests/test_phase1b_pg_singleflight.py -q`
Expected: PASS，无 key 各自建档，同 key 重放/冲突不重复；槽位门控单飞在槽位占满时不提前借出锁连接，resume 在事件循环内不连续借锁；锁释放后复用原 task/session，审核中恢复不换 ID，既有信号量测试无回归；Redis 故障不影响数据库幂等，非法文件与越权基金零副作用。

- [ ] **Step 5: 提交**

```bash
git add backend/app/models/models.py backend/alembic/versions/a5c2d8e4f701_add_integration_upload_idempotency.py backend/app/services/integration_service.py backend/app/services/integration_idempotency.py backend/app/services/extraction_pipeline.py backend/app/services/report_cleanup.py backend/app/routers/integration.py backend/tests/test_phase1b_upload_audit.py backend/tests/test_phase1b_pg_singleflight.py backend/tests/test_extraction_pipeline.py backend/tests/test_report_cleanup_delete.py backend/tests/test_phase1a_zero_llm_pipeline.py backend/tests/test_resume_pending_extractions.py
git commit -m "feat: add durable idempotent upload and audit integration"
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
from datetime import date, datetime
from types import SimpleNamespace
import uuid
import pytest
from app.models.models import Report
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
    seed_issue(db, report, issue_source=None, severity="info", title="存量无来源问题")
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
    assert summary["issues_by_source"]["unknown"]["info"] == 1
    assert summary["workbench_url"].startswith("https://fund.internal/audit/")
```

把白名单、双 JOIN、空 URL 与同秒两页游标写成独立断言，而非“增加测试”：

```python
def test_summary_forbidden_after_scope_shrink_but_list_is_empty(
    db, api_key_client, seeded_integration_reports,
):
    api_key_client.user.role = "fund_accountant"
    api_key_client.user.allowed_fund_codes = ["000001"]
    db.commit()
    allowed = api_key_client.get("/api/v1/integration/reports?fund_code=000001&limit=1")
    assert allowed.status_code == 200  # 已 JOIN 的白名单不得再 JOIN Fund。
    assert api_key_client.get(
        f"/api/v1/integration/reports/{seeded_integration_reports.report_id}/summary"
    ).status_code == 200

    api_key_client.user.allowed_fund_codes = []
    db.commit()
    listed = api_key_client.get("/api/v1/integration/reports?fund_code=000001")
    assert listed.status_code == 200
    assert listed.json()["result"]["items"] == []
    denied = api_key_client.get(
        f"/api/v1/integration/reports/{seeded_integration_reports.report_id}/summary"
    )
    assert denied.status_code == 403
    assert denied.json()["code"] == "FORBIDDEN_FUND"
    assert "full_text" not in denied.text


def test_same_second_composite_cursor_pages_without_overlap(
    db, api_key_client, seeded_integration_reports,
):
    first = db.get(Report, uuid.UUID(seeded_integration_reports.report_id))
    second = seed_report(db, first.fund, report_type="年报")
    same_time = datetime(2026, 12, 14, 8, 0, 0)
    first.created_at = same_time
    second.created_at = same_time
    db.commit()

    page1 = api_key_client.get("/api/v1/integration/reports?fund_code=000001&limit=1").json()["result"]
    page2 = api_key_client.get(
        f"/api/v1/integration/reports?fund_code=000001&limit=1&cursor={page1['next_cursor']}"
    ).json()["result"]
    ids1 = {item["report_id"] for item in page1["items"]}
    ids2 = {item["report_id"] for item in page2["items"]}
    assert ids1.isdisjoint(ids2)
    assert ids1 | ids2 == {str(first.id), str(second.id)}
    assert page2["next_cursor"] is None


@pytest.mark.parametrize("path_kind", ["list", "summary"])
def test_workbench_url_is_null_when_base_empty_in_prod(
    api_key_client, seeded_integration_reports, monkeypatch, path_kind,
):
    monkeypatch.setattr(settings, "APP_DEBUG", False)
    monkeypatch.setattr(settings, "INTEGRATION_WEB_BASE_URL", "")
    if path_kind == "list":
        items = api_key_client.get(
            "/api/v1/integration/reports?fund_code=000001"
        ).json()["result"]["items"]
        assert items[0]["workbench_url"] is None
    else:
        summary = api_key_client.get(
            f"/api/v1/integration/reports/{seeded_integration_reports.report_id}/summary"
        ).json()["result"]
        assert summary["workbench_url"] is None
```

- [ ] **Step 2: 运行并确认端点缺失**

Run: `pytest tests/test_phase1b_reports.py -q`
Expected: FAIL，#5/#6 返回 404 或缺新来源聚合。

- [ ] **Step 3: 实现瘦身列表与二维聚合**

列表从 `filter_reports_query(db.query(Report), user)` 开始，按 `allowed_fund_codes_for(user)` 选择加载策略：`fund_load_opt = contains_eager(Report.fund) if allowed_fund_codes_for(user) else joinedload(Report.fund)`（非空白名单时 `filter_reports_query` 已 `.join(Fund)`，用 `contains_eager` 消除额外 `LEFT OUTER JOIN`；`None` 与空列表 `[]` 均未 join `Fund`，必须回退 `joinedload` 以防笛卡尔积），再附加 `options(fund_load_opt, defer(Report.raw_text), defer(Report.content_html), defer(Report.parsed_structure))` 避免加载大字段；`fund_code` 精确过滤必须使用 `Report.fund.has(Fund.code == fund_code)`，禁止再次 `.join(Fund, ...)`。`REPORT_TYPE_GROUPS` 若需复用可移至 `report_helpers.py`（`reports.py` 保持 re-export），避免 services→routers 反向依赖。`issue_level` 使用 `EXISTS` 子查询过滤（`issue_level="none"` 走 `~EXISTS`）且与列表 `issue_counts` 均显式排除 `AuditIssue.status == "已消除"`。列表不返回 `raw_text/content_html/parsed_structure`，每项 `workbench_url` 统一调用现成 `app.services.integration_urls.build_workbench_url(report.id)`。

`limit` 默认 20、范围 1–100；按 `created_at DESC,id DESC` 取 `limit+1` 候选判断是否有下一页。`cursor_for` 必须调用 `encode_cursor(row["created_at"], row["report_id"])`，下一页使用 `or_(Report.created_at < cursor_dt, and_(Report.created_at == cursor_dt, Report.id < cursor_uuid))`，再经 §1.1 的完整 HTTP 包络守卫收缩；不得回退为 id-only。游标解析失败统一 422 `INVALID_CURSOR`。

`get_report_summary()` 的第一条数据访问语句之前必须是 `report = require_report_access(db, current_user, report_id)`；后续元数据、UFA 与问题聚合都使用该已授权 report。摘要聚合使用一次 `GROUP BY issue_source,severity,status` 查询：

```python
issues_by_source: dict[str, dict[str, int]] = {}
for source, severity, status, count in rows:
    if status == "已消除":
        continue
    source_key = source or "unknown"
    by_severity = issues_by_source.setdefault(source_key, {})
    by_severity[severity] = by_severity.get(severity, 0) + count
```

实际实现只调用一次 `setdefault` 取得 `by_severity`，对 `issue_source=None` 的存量问题显式归一化为 `"unknown"`，再累加当前行。结果含报告元数据、状态、UFA 章节摘要、来源×严重度计数与调用 `app.services.integration_urls.build_workbench_url(report.id)` 生成的 `workbench_url`。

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
- Modify: `backend/app/services/integration_service.py`, `backend/app/routers/integration.py`, `backend/app/services/result_aggregator.py`
- Create: `backend/app/services/integration_sections.py`
- Test: `backend/tests/test_phase1b_sections_issues.py`, `backend/tests/test_phase1b_ufa_summary.py`, `backend/tests/test_persist_pipeline_issues.py`

**Interfaces:**
- Consumes: `report.parsed_structure["sections"]`、`require_report_access()`、`filter_issues_query()`、现有 UFA 结果模型与 `build_passed_chapter_distribution()`。
- Produces: `get_sections()`、`query_issues()`、`get_ufa_summary()`；端点 #7/#8/#9；FR-M12/FR-M13 关闭。

- [ ] **Step 1: 写目录提示、正文切片、问题深链与 Top 规则红测**

```python
# backend/tests/test_phase1b_sections_issues.py
from datetime import datetime
import pytest
from app.models.models import AuditIssue
from tests.conftest import seed_fund, seed_issue, seed_report
from app.core.config import settings
from app.services.integration_service import integration_response_size


@pytest.fixture
def report_with_sections(db, monkeypatch):
    monkeypatch.setattr(settings, "INTEGRATION_WEB_BASE_URL", "https://fund.internal")
    report = seed_report(db, seed_fund(db), report_type="年报")
    table_text = "\n".join([
        "| 项目 | 金额 |",
        "| --- | --- |",
        "| 净值 | 1000000 |",
        "| 资产 | 2000000 |",
        "| 负债 | 500000 |",
        "附注说明。",
    ])
    report.parsed_structure = {"sections": [
        {
            "id": "sec_1", "title": "管理人报告", "level": 1,
            "full_text": "本基金力争稳健收益。" * 6000,
            "paragraphs": [{"id": "p0", "text": "本基金力争稳健收益。" * 6000, "source_lines": [0], "page_number": 1, "start_offset": 0, "end_offset": 60000}],
        },
        {
            "id": "sec_2", "title": "财务报表附注", "level": 1,
            "full_text": table_text,
            "paragraphs": [{"id": "p1", "text": "附注说明。", "source_lines": [1], "page_number": 1, "start_offset": 0, "end_offset": 5}],
        },
    ]}
    seed_issue(db, report, issue_source="huaanwork_typo", title="稳健收溢", description="错别字")
    db.commit()
    return report


def test_sections_content_respects_utf8_budget_and_issue_urls(api_key_client, report_with_sections):
    toc = api_key_client.get(
        f"/api/v1/integration/reports/{report_with_sections.id}/sections?mode=toc"
    ).json()["result"]
    assert toc["items"][0]["content_hint"] == "text"
    assert toc["items"][1]["content_hint"] == "table_heavy"
    assert set(toc["items"][0]) == {"section_id", "title", "level", "char_count", "content_hint"}

    content = api_key_client.get(
        f"/api/v1/integration/reports/{report_with_sections.id}/sections?mode=content&section_ids=sec_1&offset=0"
    ).json()["result"]
    assert content["items"][0]["section_id"] == "sec_1"
    assert content["next_offset"] > 0
    assert integration_response_size(content) <= 24_576

    issues = api_key_client.get(
        f"/api/v1/integration/reports/{report_with_sections.id}/issues?issue_source=huaanwork_typo"
    ).json()["result"]
    assert issues["items"][0]["workbench_issue_url"].endswith("?issueId=" + issues["items"][0]["issue_id"])
```

白名单收缩必须同时封住目录、正文、问题与 UFA；问题同秒游标另测两页并集/交集：

```python
def test_all_report_reads_forbidden_after_scope_shrink(
    db, api_key_client, report_with_sections,
):
    api_key_client.user.role = "fund_accountant"
    api_key_client.user.allowed_fund_codes = [report_with_sections.fund.code]
    db.commit()
    base = f"/api/v1/integration/reports/{report_with_sections.id}"
    assert api_key_client.get(f"{base}/sections?mode=content&section_ids=sec_1").status_code == 200

    api_key_client.user.allowed_fund_codes = []
    db.commit()
    for path in (
        f"{base}/sections?mode=toc",
        f"{base}/sections?mode=content&section_ids=sec_1",
        f"{base}/issues",
        f"{base}/ufa-summary",
    ):
        denied = api_key_client.get(path)
        assert denied.status_code == 403
        assert denied.json()["code"] == "FORBIDDEN_FUND"
        assert "full_text" not in denied.text


def test_issue_cursor_uses_created_at_and_id(db, api_key_client, report_with_sections):
    seed_issue(db, report_with_sections, issue_source="huaanwork_typo", title="第二处")
    rows = db.query(AuditIssue).filter_by(report_id=report_with_sections.id).all()
    for row in rows:
        row.created_at = datetime(2026, 12, 14, 8, 0, 0)
    db.commit()
    base = f"/api/v1/integration/reports/{report_with_sections.id}/issues?limit=1"
    page1 = api_key_client.get(base).json()["result"]
    page2 = api_key_client.get(f"{base}&cursor={page1['next_cursor']}").json()["result"]
    ids1 = {item["issue_id"] for item in page1["items"]}
    ids2 = {item["issue_id"] for item in page2["items"]}
    assert ids1.isdisjoint(ids2)
    assert ids1 | ids2 == {str(row.id) for row in rows}
    assert page2["next_cursor"] is None


def test_issue_workbench_url_is_null_when_base_empty_in_prod(
    api_key_client, report_with_sections, monkeypatch,
):
    monkeypatch.setattr(settings, "APP_DEBUG", False)
    monkeypatch.setattr(settings, "INTEGRATION_WEB_BASE_URL", "")
    issues = api_key_client.get(
        f"/api/v1/integration/reports/{report_with_sections.id}/issues?issue_source=huaanwork_typo"
    ).json()["result"]
    assert issues["items"][0]["workbench_issue_url"] is None
```

`content_hint` 的确定性规则依据真实生产者契约（`LogicalParagraph` 无 `type` 字段，DOCX 表格经 `docx_preprocessor._format_tables` 转成 Markdown 管道表追加到 `full_text`，PDF `parse_pdf` 仅提纯文本）：对 `full_text` 统计 Markdown 管道表行（`line.strip().startswith("|") and line.strip().endswith("|")`），管道表行字符数占非空 `full_text` 字符数 ≥60%，或管道表行数 ≥4 且占总非空行数 ≥50%，即 `table_heavy`，否则 `text`（PDF 无管道表时保守判 `text`，fail-open 不误跳过文字章节；同时兼容测试结构中显式提供的 `p.get("type") == "table"`）。补充用真实 `preprocess_docx` 解析含表合成 DOCX 断言 `content_hint == "table_heavy"` 的测试，以及边界阈值用例。UFA 测试断言 `rules_total/passed/failed/skipped/status_counts/top_failed_rules/chapter_distribution`（含多轮 `UFAExtractionRun` 重跑不双计旧 run、无 `UFAExtractionRun` 时返回 `available=False`），Top 按失败数降序、rule_code 升序，最多 10 个；分别放入 `failed/evaluation_failed/sub_table_ambiguous/precision_exceeded`，明确前三者进入 Top、`precision_exceeded` 只留在 `status_counts`，与 `engine.py:372-386` 的 `rules_failed` 口径一致。

- [ ] **Step 2: 确认章节与扩展查询未实现**

Run: `pytest tests/test_phase1b_sections_issues.py tests/test_phase1b_ufa_summary.py -q`
Expected: FAIL，目录无 hint、正文无分页、问题无 cursor/source 过滤、UFA 无 Top。

- [ ] **Step 3: 实现三个只读服务**

三个服务入口都先执行 `report = require_report_access(db, current_user, report_id)`，再读取 `parsed_structure`、问题或 UFA；`filter_issues_query` 是第二道过滤，不能代替报告级 403。目录仅从已授权 report 的 `parsed_structure.sections` 取字段，不回传 `full_text/paragraphs`。正文按 `section_ids` 白名单与 `offset` 字符位置切片，循环扩大结束位置并用 `integration_response_size()` 量完整 HTTP 包络；`next_offset` 是原文 Python 字符索引，响应明确 `offset_encoding="unicode_codepoint"`，不得按 UTF-8 字节位置切半个字符。

问题先过报告级访问检查，再按 `severity/issue_source/status/section` 过滤并套 `filter_issues_query`。`limit` 默认 20、范围 1–100，固定 `created_at DESC,id DESC`，`cursor_for=lambda row: encode_cursor(row["created_at"], row["issue_id"])`；下一页显式使用 `or_(AuditIssue.created_at < cursor_dt, and_(AuditIssue.created_at == cursor_dt, AuditIssue.id < cursor_uuid))` 与 UTC 归一，禁止 id-only。DTO 含 `issue_id/report_id/section/section_title/title/severity/status/issue_source/element_type/description/ai_suggestion/highlight_pos/workbench_issue_url`（其中 `workbench_issue_url` 统一调用 `app.services.integration_urls.build_workbench_url(report.id, issue.id)`），不返回其它内部字段（`AuditIssue` 无人工备注列）。

UFA 汇总在访问检查后参考 `reports.py:401-427` 锚定最新一条 `UFAExtractionRun`（`order_by(UFAExtractionRun.created_at.desc()).first()`），不得从 :401 开始照抄而漏掉 :399 的门禁。缺失时返回 `available=False` 与零值统计/空列表（不双计历史重跑）。存在时查 `recon_runs` 并映射 `rules_total/passed/failed/skipped`，保留 `status_counts` 和 `chapter_distribution`。`UFAReconciliationResult` 通过 `run_id` 外键关联（模型无 `report_id` 列）。

Top 失败规则必须与 `backend/src/fund_extractor/reconciliation/engine.py:372-386` 的 `rules_failed` 同一来源：包含 `failed/evaluation_failed/sub_table_ambiguous`，**不包含** `precision_exceeded`。后者虽被 `pg_sink._severity_for_status` 标为 danger，但现有 `rules_failed` 不计它；本阶段不扩大 UFA 统计语义，只在 `status_counts` 保留。排除 `UFA-EXTRACT-%` 诊断码：

```python
FAILED_RECON_STATUSES = ("failed", "evaluation_failed", "sub_table_ambiguous")
top_failed_rules = (
    db.query(UFAReconciliationResult.rule_code, func.count().label("failed"))
    .filter(
        UFAReconciliationResult.run_id.in_(recon_run_ids),
        UFAReconciliationResult.status.in_(FAILED_RECON_STATUSES),
        ~UFAReconciliationResult.rule_code.ilike("UFA-EXTRACT-%"),
    )
    .group_by(UFAReconciliationResult.rule_code)
    .order_by(func.count().desc(), UFAReconciliationResult.rule_code.asc())
    .limit(10)
    .all()
)
```

FR-M12 先用 `rg -n 'merge_issues_to_task' backend/app backend/tests` 确认只有定义/历史引用，再删除函数及仅它使用的 import；运行 `test_persist_pipeline_issues.py` 证明现役合并路径无回归。FR-M13 在 `persist_pipeline_issues` 中增加实际新增/更新计数，NULL-source 同键命中允许更新但保持 NULL 行的防消除/防替换语义；非 `_PIPELINE_OWNED_SOURCES` 且非 None 的入参直接 `ValueError`，不再静默 `skipped_foreign`。红测至少断言 `NULL + NULL` 后仍只有一行、返回 1、元数据已更新，以及 `manual` 入参被拒绝且 DB 不变。

- [ ] **Step 4: 跑绿只读端点测试**

Run: `pytest tests/test_phase1b_sections_issues.py tests/test_phase1b_ufa_summary.py tests/test_phase1b_pagination.py tests/test_persist_pipeline_issues.py -q`
Expected: PASS，正文与问题均不超 24 KiB，深链接在生产配置为空时为 `null`，Top 排序稳定。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/integration_service.py backend/app/services/integration_sections.py backend/app/services/result_aggregator.py backend/app/routers/integration.py backend/tests/test_phase1b_sections_issues.py backend/tests/test_phase1b_ufa_summary.py backend/tests/test_persist_pipeline_issues.py
git commit -m "feat: expose bounded report sections and findings"
```

## Task 5: 健康、证据包、每日简报与 confirmed 记忆导出

**Files:**
- Modify: `backend/app/services/integration_service.py`, `backend/app/services/memory_service.py`, `backend/app/services/audit_metrics.py`, `backend/app/routers/integration.py`, `backend/app/routers/analytics.py`
- Create: `backend/app/services/disclosure_service.py`
- Test: `backend/tests/test_phase1b_health_evidence_brief.py`, `backend/tests/test_phase1b_memory_export.py`

**Interfaces:**
- Consumes: `UFARulesManager.status()`、`get_current_ruleset_revision()`、`assemble_evidence_pack()`、`assemble_recon_only_pack()`、`compute_recent_audit_quality()`。
- Produces: 端点 #1/#10/#12/#13；`export_confirmed_memories()` 只读 confirmed 文件并返回 `content_sha256`，`export_confirmed_memories_page()` 提供 `(updated_at, name)` 游标分页与 24 KiB 包络守卫；FR-M8 关闭。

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


def test_export_refuses_symlink_escaping_confirmed_root(tmp_path, monkeypatch):
    root = tmp_path / "docs" / "knowledge_base" / "memory" / "confirmed"
    root.mkdir(parents=True)
    outside = tmp_path / "outside.md"
    outside.write_text("must not escape", encoding="utf-8")
    (root / "escape.md").symlink_to(outside)
    monkeypatch.setattr(Settings, "repo_root", property(lambda self: tmp_path))

    assert export_confirmed_memories() == []


@pytest.mark.asyncio
async def test_propose_from_chat_zero_llm_guard_precedes_lock_and_db(monkeypatch):
    from app.core.config import settings
    from app.core.llm_client import ZeroLlmModeEnabled
    from app.services import memory_service

    monkeypatch.setattr(settings, "SERVER_ZERO_LLM_MODE", True)
    monkeypatch.setattr(
        memory_service, "SessionLocal",
        lambda: (_ for _ in ()).throw(AssertionError("must not open DB")),
    )
    with pytest.raises(ZeroLlmModeEnabled):
        await memory_service.propose_from_chat("session-zero")
    assert "session-zero" not in memory_service._PROPOSE_IN_FLIGHT
```

`pytest` 需加入该测试文件导入；FR-M8 的直调红测就是上面的 `test_propose_from_chat_zero_llm_guard_precedes_lock_and_db`。

健康响应断言 `llm_mode/ufa_rules_count/ruleset_revision/banned_words_count/banned_words_enabled/scanner_configured/scanner_running`；`ufa_rules_count` 显式汇总 `UFARulesManager.status()` 中 `reconciliation_current + reconciliation_cross + reconciliation_audit_report + reconciliation_accounting` 4 项（兼容未加载态 `.get(..., 0)`）；禁用词计数固定为 `annual/semi/quarterly` 三快照按 `(code,name,content)` 去重后的总数，避免重复配置虚增。`scanner_configured` 综合 `bool((settings.SCAN_WATCH_DIR or "").strip()) or get_scanner() is not None`，`scanner_running` 表示 `_scan_task` 存活；未配置不属于停滞。证据测试覆盖 `issue_id` 与 `rule_code` 两种输入（含同空 422 与跨报告 `issue_id` 拒绝）、`recon_results<=10`、`field_values<=20`、无界 `rule_version_snapshot` 的 24 KiB 裁剪。简报测试覆盖工作日披露窗口、近 3 工作日、按当前用户基金白名单过滤的高危待处理 Top 10 和扫描器状态；level-1 调 memory 返回 403。

- [ ] **Step 2: 运行并确认导出/聚合缺口**

Run: `pytest tests/test_phase1b_health_evidence_brief.py tests/test_phase1b_memory_export.py -q`
Expected: FAIL，健康字段不全，记忆专用导出与简报服务不存在。

- [ ] **Step 3: 实现四个端点与 confirmed 专用读取**

`export_confirmed_memories()` 直接计算 `confirmed_dir = (settings.repo_root / _MEMORY_SUBDIR / "confirmed").resolve()`（目录不存在即返回 `[]`；禁止调用会 `mkdir` 的 `_memory_root()`/`_state_dir()`、`._locate()` 或 `read_memory()`），遍历 `confirmed/*.md`（排除 `MEMORY_INDEX.md`）。先用 `path.is_symlink()` 跳过链接，再对 `path.resolve()` 强制 `relative_to(confirmed_dir)`；解析或读取异常 fail-closed 跳过并记 warning，绝不读取目录外内容。每个文件单次 `raw_bytes = path.read_bytes()`，计算 `content_sha256` 并令 **`content = raw_bytes.decode("utf-8")`**（保留完整原始 frontmatter，与测试断言及 Phase 2 `export-kb-corpus.mjs` 直接落盘契约一致；不得调用仅返回正文并剥离 frontmatter 的 `_parse(path)["content"]`），再从同一文本解析 YAML frontmatter 构造 `{name, title, content, metadata, content_sha256, updated_at}`，按 `(updated_at, name)` 升序全序排序；HTTP #13 与 MCP `export_confirmed_memory` 统一委托 `export_confirmed_memories_page(limit, cursor)` 返回 `{items, total, next_cursor, truncated}` 并由 `cap_paginated_payload()` 保证单次响应 ≤24,576 B（单条超限返回 500 / MCP `MEMORY_ITEM_TOO_LARGE`，不截断原文；Phase 2 `export-kb-corpus.mjs` 须按 `next_cursor` 翻页拉取）。

FR-M8 在 `propose_from_chat` 第一行调用 `assert_llm_mode_allowed()`，先于 `_PROPOSE_LOCK`、`_PROPOSE_IN_FLIGHT` 和 `SessionLocal()`，与兄弟入口保持服务级防线。

健康检查路由 `integration_health` 补充 `db: Session = Depends(get_db)` 依赖；禁用词快照不得调用会另开 `SessionLocal()` 且写入全局 `_snapshot_cache` 的 `get_snapshot()`，改为直接以当前 `db` 调用 `_build_snapshot(db, rt)`（无维度时兜底 `get_builtin_snapshot()`）。

披露窗口计算从 `routers/analytics.py` 原 `compute_disclosure_progress` 提取到 `disclosure_service.py`，`routers/analytics.py` 委托并**保留 `compute_disclosure_progress` re-export**，避免破坏 `tests/test_analytics.py`。`compute_recent_audit_quality(db, workdays=3, now=None, user=None)` 参数为 `workdays`（非 `days`），其底层仅查询 `AuditSession` 与 `AuditIssue`（无 `db.query(Report)`）：当 `user is not None` 时，对 `AuditSession` 查询先 `.join(Report, AuditSession.report_id == Report.id)` 再套 `filter_reports_query`，并对 `issue_q` 套 `filter_issues_query(issue_q, user)`；原调用方不传 `user` 保持原行为。

证据包先调用 `require_report_access(db, current_user, report_id)`；`issue_id` 与 `rule_code` 同空返回 422 `INVALID_REQUEST`；`issue_id` 校验 UUID 语法后经 `filter_issues_query` 且过滤 `AuditIssue.report_id == report.id`（防跨报告混查），`rule_code` 走 `assemble_recon_only_pack(db, report_id, [rule_code])`，空结果返回 404 `EVIDENCE_NOT_FOUND`。健康、简报与证据包响应均用 `integration_response_size()` 量完整 HTTP 包络（证据包超 24,576 B 时优先省略/裁剪无界的 `rule_version_snapshot`，再缩减 `field_values`/`recon_results`，最后按比例裁剪 `issue` 与 `rule` 无界自由文本并标记 `truncated=True`，仍超限则返回 500 `RESPONSE_TOO_LARGE`；简报超限时缩减 Top 列表而非删核心状态字段）。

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
- Modify: `backend/app/main.py:13-32,218-254`, `backend/app/routers/integration.py`, `backend/app/services/integration_service.py`, `backend/app/services/text_quote_gate.py`
- Test: `backend/tests/test_phase1b_mcp_server.py`, `backend/tests/test_phase1a_quote_gate.py`

**Interfaces:**
- Consumes: Task 1–5 服务、从 `routers/integration.py` 抽出的 `integration_service.trigger_audit()`、Task 0 固定锁内 commit 的 `write_external_issues`、`effective_scopes()`。
- Produces: §1.2 的 14 工具注册表、`handle_jsonrpc()`、根路径 `POST /mcp`；FR-M17b 关闭。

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

补充 `ping -> result={}`、无效 JSON 返回 HTTP 200 JSON-RPC `-32700`（而非 `IntegrationAPIRoute` HTTP 422）、batch 数组返回 `-32600`、未知方法 `-32601`、`resources/list` `-32601`、无 `/api/mcp`、`tools/call` 业务异常（403 `FORBIDDEN_FUND`/404/409/503）返回 `isError=true` 而非 HTTP 4xx/5xx、24,576 B 工具文本上限和实际 `get_sections_toc` handler 被调用而非 loopback HTTP。

Scope 降级和 schema/handler 正例必须有以下断言，不能只用 admin 的只读 Key 让两种实现都变绿：

```python
def test_tools_list_and_call_both_use_effective_scopes(db, api_key_client):
    api_key_client.user.role = "fund_accountant"  # level 1；Key JSON 仍有 memory:read
    db.commit()
    tools = rpc(api_key_client, api_key_client.raw_key, "tools/list").json()["result"]["tools"]
    assert "export_confirmed_memory" not in {tool["name"] for tool in tools}

    denied = rpc(api_key_client, api_key_client.raw_key, "tools/call", {
        "name": "export_confirmed_memory", "arguments": {},
    })
    assert denied.json()["error"]["code"] == -32602
    assert denied.json()["error"]["data"]["code"] == "FORBIDDEN_SCOPE"


def test_tool_schemas_require_report_id_and_toc_reaches_handler(
    api_key_client, monkeypatch,
):
    for name in ("write_external_issues", "trigger_audit", "get_sections_toc"):
        assert "report_id" in TOOL_REGISTRY[name].input_schema["required"]

    spy = AsyncMock(return_value={"items": [], "total": 0, "next_cursor": None, "truncated": False})
    monkeypatch.setattr(integration_service, "get_sections", spy)
    called = rpc(api_key_client, api_key_client.raw_key, "tools/call", {
        "name": "get_sections_toc", "arguments": {"report_id": str(uuid.uuid4())},
    })
    assert "error" not in called.json()
    spy.assert_awaited_once()

    missing = rpc(api_key_client, api_key_client.raw_key, "tools/call", {
        "name": "get_sections_toc", "arguments": {},
    })
    assert missing.json()["error"]["code"] == -32602
    assert spy.await_count == 1
```

该文件显式导入 `json`、`uuid`、`AsyncMock`、`TOOL_REGISTRY` 与 `integration_service`；schema 成功路径必须经 TestClient 覆盖真实 async handler。

- [ ] **Step 2: 运行并确认路由缺失**

Run: `pytest tests/test_phase1b_mcp_server.py -q`
Expected: FAIL，`/mcp` 404。

- [ ] **Step 3: 实现传输层与注册表**

先将当前内联于 `routers/integration.py:65-150` 的端点 #3 重跑逻辑抽为 `integration_service.trigger_audit(...)`（保留 FR-I3 孤儿 session 清理与 `audit_logs` 记录），供 HTTP #3 与 MCP `trigger_audit` 共用；Task 0 已删除 `write_external_issues` 的 `auto_commit` 参数，MCP 直接调用固定锁内 commit 的函数并透传 `api_key/ip_address/user_agent`，不得恢复该参数。`trigger_audit` 与 `upload_and_audit` 的 handler 必须是 `async def` 并直接在事件循环执行（`schedule_*` 依赖 `asyncio.get_running_loop()`，不得丢进 `asyncio.to_thread`）。

`tools/list` 和 `tools/call` 都在本次请求内实时计算 `scopes = effective_scopes(user, request.state.api_key)`；列表调用 `list_tools_for_scopes(scopes)`，调用用同一 `scopes` 检查 `required_scope`，禁止一个走 Key 原始 scopes、另一个走交集。

`POST /mcp` 不声明 Pydantic/dict 请求体参数（否则畸形 JSON 会先触发 FastAPI `RequestValidationError` 被 `IntegrationAPIRoute` 拦成 HTTP 422），而是直接读取 `raw = await request.body()` 并用 `json.loads(raw)` 解析：JSON 语法错误返回 HTTP 200 `{"jsonrpc":"2.0","id":None,"error":{"code":-32700,"message":"Parse error"}}`；非 `dict`（含 batch `list`）或缺失合法 `method` 返回 `-32600`。`handle_jsonrpc()` 成功响应：

```python
def rpc_result(request_id, result):
    return {"jsonrpc": "2.0", "id": request_id, "result": result}
```

错误响应固定 `{jsonrpc,id,error:{code,message,data?}}`。`initialize` 返回 `serverInfo={"name":"fund-report-integration","version":"1.0.0"}`；`notifications/initialized` 返回 `None` 并由 Router 发送 `Response(status_code=202)` 空体；`ping` 返回 `{}`。`tools/call` 先按上述实时交集检查注册表（越权返回 `-32602` + `data.code="FORBIDDEN_SCOPE"`），再在内部 `try/except` 中捕获 `HTTPException`、`ConcurrentWriteError`、`ZeroLlmModeEnabled`、`ValidationError`、`ValueError`，脱敏映射为 JSON-RPC `result` + `isError=True`（文本内容为 `{"ok":false,"code":...,"error":...}`），绝不让业务异常逃逸到 `IntegrationAPIRoute` 转成 HTTP 4xx/5xx，也不泄露密钥/SQL/堆栈。

`TOOL_REGISTRY` 的 inputSchema 使用 JSON Schema object，所有 schema `additionalProperties=false`。`get_sections_toc` 与 `get_sections_text` 都必填 `report_id`，后者可选 `section_ids/offset`；`write_external_issues` 是 **`report_id` + HTTP #11 body 的全部字段**（`issue_source/sync_mode/scanned_section_ids/agent_run_ref/issues`），`trigger_audit` 是 **`report_id` + `force_rerun`**，不得照抄不含路径参数的 HTTP body。schema 校验先于 handler，缺 `report_id` 返回 -32602 `INVALID_PARAMS`。

`upload_and_audit` 的服务端 MCP 入参固定为 `{filename, content_base64, fund_code?, report_type?, period_end?, idempotency_key?}`，上限与 HTTP 共用单一配置源 `settings.MAX_UPLOAD_SIZE_MB`（413 统一返回 `FILE_TOO_LARGE`），先校验 Base64 字符数与解码后字节数，再以 `BytesIO` 委托 Task 2 的 `upload_and_audit_stream()`；`export_confirmed_memory` 与 HTTP #13 统一返回 `{items, total, next_cursor, truncated}`（接受 `limit`/`cursor`）；它不接受服务端本地路径。桌面 Bridge 的同名工具是另一边界，使用 `file_path` 并在 Phase 2 做工作区 realpath 校验后走 multipart。FR-M17b 将生产零引用的 `QUOTE_REJECT_REASONS` 移入 `test_phase1a_quote_gate.py`，保留七种 Quote Gate 拒绝原因的行为断言（外加写路径第 8 项 `payload_too_large`）。注册路由必须是：

```python
app.include_router(mcp_server.router)
```

不能添加 `/api` 前缀。`mcp_server.py` 使用 `APIRouter(route_class=IntegrationAPIRoute)` 并依赖 `get_integration_user`，让认证/限流错误（401/403/429）统一走 `integration_http_error`，不返回 HTML 或默认 `detail` 包络。

- [ ] **Step 4: 跑绿协议与集成回归**

Run: `pytest tests/test_phase1b_mcp_server.py tests/test_phase1a_api_keys.py tests/test_phase1b_sections_issues.py tests/test_phase1a_integration_audit.py tests/test_phase1a_quote_gate.py -q`
Expected: PASS，Scope 裁剪和实际 handler 一致，通知 202，Parse error -32700，业务错误 `isError=true`，响应 ≤24,576 B。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/mcp_tools.py backend/app/services/text_quote_gate.py backend/app/routers/mcp_server.py backend/app/routers/integration.py backend/app/services/integration_service.py backend/app/main.py backend/tests/test_phase1b_mcp_server.py backend/tests/test_phase1a_quote_gate.py
git commit -m "feat: expose scoped integration tools over mcp"
```

## Task 7: 债 #8 修复、新来源、`highlight_pos` 数据链与安全登录回跳

**Files:**
- Modify: `frontend/src/stores/__tests__/audit.spec.ts:244-262,289-307,332-350`（起始行为 `vue-tsc` TS2352 报错行，结束行为 `} as Report`）、`frontend/src/views/audit-workbench/__tests__/formatExtractLog.spec.ts:11`（AGENTS.md 债 #8）
- Modify: `frontend/src/views/audit-workbench/issuePresentation.ts:11-28`, `auditPanelClassification.ts:145-160`, `frontend/src/api/report.ts:53-80,195-214`, `frontend/src/views/LoginView.vue:64-83`, `frontend/src/router/index.ts:120-173`
- Create: `frontend/src/utils/redirect.ts`
- Create (Test): `frontend/src/api/__tests__/reportIssueHighlight.spec.ts`, `frontend/src/utils/__tests__/redirect.spec.ts`, `frontend/src/views/__tests__/LoginView.spec.ts`, `frontend/src/router/__tests__/routerRedirect.spec.ts`
- Modify (Test · 追加，勿覆写): `frontend/src/views/audit-workbench/__tests__/issuePresentation.spec.ts`, `frontend/src/views/audit-workbench/__tests__/auditPanelClassification.spec.ts`

**Interfaces:**
- Consumes: Phase 1a `highlight_pos`、现有 `route.query.redirect`。
- Produces: 债 #8 构建绿、`IssueHighlightPos` 导出（含 `quote/externalKey`）、`sanitizeInternalRedirect()`、三个新来源的中文标签与 text 分类。

- [ ] **Step 0: 关闭 AGENTS.md 债 #8（`Report.auditVerdict` 类型对齐）**

为 `frontend/src/stores/__tests__/audit.spec.ts` 第 244–262、289–307、332–350 行三处 `as Report` 测试对象（起始行即 `vue-tsc` 报错定位行，结束行为 `} as Report`）以及 `frontend/src/views/audit-workbench/__tests__/formatExtractLog.spec.ts:11` 的 `baseReport()` 显式补齐 `auditVerdict: null`（置于 `...overrides` 前），运行 `npx vue-tsc --noEmit -p tsconfig.app.json` 确认既有 4 处构建类型报错清零。

- [ ] **Step 1: 写映射、分类和开放重定向负例红测**

注：`frontend/tsconfig.app.json` 仅配置 `"types": ["vite/client"]` 且 `include` 覆盖 `src/**/*.ts`，所有新建 `.spec.ts` 必须显式 `import { ... } from 'vitest'`（不得依赖隐式全局，否则 `vue-tsc` 报 TS2304）。

```ts
// frontend/src/utils/__tests__/redirect.spec.ts
import { describe, it, expect } from 'vitest'
import { sanitizeInternalRedirect } from '../redirect'

describe('sanitizeInternalRedirect', () => {
  it.each([
    ['/audit/r1?issueId=i1', '/audit/r1?issueId=i1'],
    ['https://evil.com', '/dashboard'],
    ['//evil.com', '/dashboard'],
    ['/\\evil.com', '/dashboard'],
    ['/%5cevil.com', '/dashboard'],
    ['/a/..//evil.com', '/dashboard'],
    ['/%2e%2e//evil.com', '/dashboard'],
    ['/login?redirect=/audit/r1', '/dashboard'],
    ['/login/', '/dashboard'],
    [['/audit/r1', '/audit/r2'], '/dashboard'],
  ])('maps %j safely', (input, expected) => {
    expect(sanitizeInternalRedirect(input)).toBe(expected)
  })
})
```

```ts
// frontend/src/views/__tests__/LoginView.spec.ts
import { beforeEach, expect, it, vi } from 'vitest'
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
  ['/a/..//evil.com', '/dashboard'],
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
// 追加到 frontend/src/views/audit-workbench/__tests__/issuePresentation.spec.ts
it.each([
  ['banned_word', '禁用词扫描'],
  ['huaanwork_compliance', 'HuaAnWork · 文字合规'],
  ['huaanwork_typo', 'HuaAnWork · 错别字'],
])('labels %s', (source, label) => {
  expect(getIssueSourceLabel(source)).toBe(label)
})
```

在既有 `auditPanelClassification.spec.ts` 追加三个来源在缺 `elementType` 时均为 `'text'` 且 `elementType:'data'` 优先；新增 `routerRedirect.spec.ts` 覆盖已登录态（有效 token）访问 `/login?redirect=...` 经 `sanitizeInternalRedirect` 回跳及过期 token 走未登录路径。API 测试通过公开 `getAllIssues()` 验证私有 `mapIssue`，不为测试新增导出：

```ts
// frontend/src/api/__tests__/reportIssueHighlight.spec.ts
import { expect, it, vi } from 'vitest'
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

Run: `npx vitest run src/utils/__tests__/redirect.spec.ts src/api/__tests__/reportIssueHighlight.spec.ts src/views/audit-workbench/__tests__/issuePresentation.spec.ts src/views/audit-workbench/__tests__/auditPanelClassification.spec.ts src/views/__tests__/LoginView.spec.ts src/router/__tests__/routerRedirect.spec.ts`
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
    if (url.origin !== base) return fallback
    if (!url.pathname.startsWith('/') || url.pathname.startsWith('//')) return fallback
    if (url.pathname === '/login' || url.pathname.startsWith('/login/')) return fallback
    return `${url.pathname}${url.search}${url.hash}`
  } catch {
    return fallback
  }
}
```

`LoginView.vue` 登录成功使用 `router.push(sanitizeInternalRedirect(route.query.redirect))`；`router/index.ts:126` 改为 `if (to.path === '/login' && token && !isTokenExpired(token)) { next(sanitizeInternalRedirect(to.query.redirect)); return }`，四处未登录 `redirect: to.fullPath` 原样保留（不改 `api/client.ts` 全局 401 拦截器）。在 `frontend/src/api/report.ts` 导出具名 `IssueHighlightPos`（含 `quote?: string; externalKey?: string; recon?: ReconciliationDetail`）供 `Issue.highlightPos` 与 Task 8 `highlight.ts` 单一来源复用，`mapIssue` 显式映射：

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

- [ ] **Step 4: 跑绿前端定向测试与类型门禁**

Run: `npx vitest run src/utils/__tests__/redirect.spec.ts src/api/__tests__/reportIssueHighlight.spec.ts src/views/audit-workbench/__tests__/issuePresentation.spec.ts src/views/audit-workbench/__tests__/auditPanelClassification.spec.ts src/views/__tests__/LoginView.spec.ts src/router/__tests__/routerRedirect.spec.ts src/stores/__tests__/audit.spec.ts src/views/audit-workbench/__tests__/formatExtractLog.spec.ts && npx vue-tsc --noEmit -p tsconfig.app.json`
Expected: PASS，债 #8 清除、类型检查退出码 0、恶意回跳（含 `/a/..//evil.com`）全部进入 `/dashboard`，合法 `?issueId=` 完整保留。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/stores/__tests__/audit.spec.ts frontend/src/views/audit-workbench/__tests__/formatExtractLog.spec.ts frontend/src/views/audit-workbench/issuePresentation.ts frontend/src/views/audit-workbench/auditPanelClassification.ts frontend/src/api/report.ts frontend/src/utils/redirect.ts frontend/src/views/LoginView.vue frontend/src/router/index.ts frontend/src/views/audit-workbench/__tests__/issuePresentation.spec.ts frontend/src/views/audit-workbench/__tests__/auditPanelClassification.spec.ts frontend/src/api/__tests__/reportIssueHighlight.spec.ts frontend/src/utils/__tests__/redirect.spec.ts frontend/src/views/__tests__/LoginView.spec.ts frontend/src/router/__tests__/routerRedirect.spec.ts
git commit -m "feat: preserve issue deep links and source metadata"
```

## Task 8: TreeWalker 跨节点安全高亮与降级

**Files:**
- Modify: `frontend/src/views/audit-workbench/highlight.ts:1-157`, `frontend/src/views/audit-workbench/useAuditWorkbench.ts:648`, `frontend/src/views/AuditWorkbenchView.vue:859-878`
- Create: `frontend/src/views/audit-workbench/__tests__/highlight.quote.spec.ts`
- Modify: `frontend/src/views/audit-workbench/__tests__/highlight.spec.ts`, `title_fallback.spec.ts`, `frontend/src/utils/__tests__/sanitize.spec.ts`

**Interfaces:**
- Consumes: Task 7 导出的 `IssueHighlightPos`（`quote/startOffset/externalKey`）与现有 `scrollToHighlightTarget()`、`flashIssueTarget()`；保留 `highlight.ts:116-156` 的 `findTableCell`/`findCellByText`/`focusReconLeftItem` 不变。
- Produces: §1.3 `HighlightFocusResult`、`focusIssueHighlight()`、`clearIssueHighlights()`；`.agent-quote-mark` 样式。

- [ ] **Step 1: 写跨节点、重复命中、清理、失败与 XSS 红测**

```ts
// frontend/src/views/audit-workbench/__tests__/highlight.quote.spec.ts
import { describe, it, expect } from 'vitest'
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

```ts
it.each([
  [null, 'no-anchor', false],
  [document.createElement('div'), 'no-anchor', false],
])('distinguishes DOM-not-ready and missing anchors', (container, reason, focused) => {
  expect(focusIssueHighlight(container, issue('稳健保本收益'))).toMatchObject({
    ok: false, containerFocused: focused, reason,
  })
})

it('keeps container focus when only the exact quote misses', () => {
  const container = document.createElement('div')
  const section = document.createElement('div')
  section.dataset.nodeId = 'sec_1'
  section.textContent = '基金管理报告'
  container.append(section)
  expect(focusIssueHighlight(container, issue('不存在的原句'))).toMatchObject({
    ok: false, containerFocused: true, reason: 'quote-not-found',
  })
})
```

同文件必须有独立用例覆盖：跨 `<p>` 边界及 `<p>` 内 `<br/>` 虚拟空白、多空白折叠、同章节重复 quote 无 offset 取首次/有 offset 取最近、空 `nodeId` 但带 `quote` 与 `issue.section` 正常高亮、恶意 `<script>` 与 `<img onerror>` 只作为文本不创建节点。既有 `highlight.spec.ts` 与 `title_fallback.spec.ts` 的 `focusIssueHighlight` 返回断言迁移为结构化结果；`sanitize.spec.ts` 新增断言 `sanitizeReportHtml` 保留 `<mark class="agent-quote-mark" data-issue-ids="i1">` 与 `<div data-node-id="sec_1">`，同时剔除 `<script>` 与 `onerror`。

- [ ] **Step 2: 运行并确认旧引擎不能精确高亮**

Run: `npx vitest run src/views/audit-workbench/__tests__/highlight.quote.spec.ts src/views/audit-workbench/__tests__/highlight.spec.ts src/views/audit-workbench/__tests__/title_fallback.spec.ts`
Expected: FAIL，旧函数只返回布尔且不创建 `<mark>`。

- [ ] **Step 3: 实现规范化索引、逆序切片与清理**

1. `scrollToHighlightTarget` 必须先判断 `if (typeof container.scrollTo === 'function') container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })` 否则回退 `container.scrollTop = Math.max(0, top)`，避免 jsdom 无 `scrollTo` 抛 `TypeError`。
2. `normalizeHighlightPos` 在 `nodeId` 为空但存在 `quote` 时不得丢弃整个 `highlightPos`（仅当 `nodeId` 与 `quote` 均为空时返回 `null`），并同步归一化 `start_offset`/`end_offset`/`external_key`。
3. 保持 2 参 `findHighlightTarget(container, nodeId)` 导出签名不变（内部改为遍历 `[data-node-id]` 后 `getAttribute('data-node-id') === nodeId` 避免 CSS 选择器注入，兼容 `highlight.spec.ts:100-118`）；候选顺序（`highlightPos.nodeId → issue.section → fallbackNodeId`，以及对 `.pN` 段落 ID 追加章节 ID、最后 `findHighlightTargetByText`）由 `focusIssueHighlight` 内部辅助函数解析。
4. TreeWalker 接受文本节点时排除 `script/style/noscript/textarea` 和已有 `mark.agent-quote-mark`；逐字符构造 `IndexedChar`/`TextIndex`。空白用 `/\s/u` 折叠；不同块级祖先 `P,DIV,H1-H6,LI,TR,TD,TH,SECTION,BLOCKQUOTE,TABLE` 之间、**以及同块内遇到 `<br>` 元素**（`docx_html_converter.py:152`）时插入一个虚拟空格，其映射指向后一个文本节点 offset 0。重复 quote 用 `indexOf` 收集，选择 `Math.abs(normStart - startOffset)` 最小者，无有效 offset 取首个。
5. 对每个命中文本切片按节点逆序执行 `splitText` + `document.createElement('mark')`（仅当 `issue?.id != null` 时写入 `data-issue-ids`），包裹完毕后将 `marks` 反序回文档顺序再返回（确保 `marks.map(m => m.textContent).join('')` 按正序拼接），不使用 `innerHTML` 或 `Range.surroundContents()`。精确高亮时滚动至 `marks[0]`（非跨页章节 `<div>`）；未命中仍滚动/闪烁章节并返回 `quote-not-found`。
6. `clearIssueHighlights()` 将 mark 的子节点移回父节点、移除 mark，并对每个父节点 `normalize()`。
7. 同步把 `useAuditWorkbench.ts:648` 临时更新为 `if (focusIssueHighlight(contentRef.value, issue, targetNodeId).containerFocused) return`，避免 Task 8→9 中间提交使 120ms 重试分支成为死代码。
8. 既有限制注记（不扩大本阶段范围）：① 后端 `startOffset` 基于不含标题的 `section.full_text`，而 DOM `<div data-node-id>` 内含 `<h1>/<h2>`，DOM 偏移整体右移约 `len(title)+1`（仅供多处重复命中近似消歧）；② DOCX 合成封面 `sec_front_matter` 在既有 `docx_html_converter.py` 中无 `<div data-node-id>` 包裹，本阶段不动转换器，按 `no-anchor` 降级。

CSS 添加：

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

- [ ] **Step 4: 跑绿高亮、消毒与类型回归**

Run: `npx vitest run src/views/audit-workbench/__tests__/highlight.quote.spec.ts src/views/audit-workbench/__tests__/highlight.spec.ts src/views/audit-workbench/__tests__/title_fallback.spec.ts src/utils/__tests__/sanitize.spec.ts && npx vue-tsc --noEmit -p tsconfig.app.json`
Expected: PASS，所有精确/降级/XSS/jsdom/sanitize 用例及类型检查通过，旧表格定位不回归。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/views/audit-workbench/highlight.ts frontend/src/views/audit-workbench/useAuditWorkbench.ts frontend/src/views/AuditWorkbenchView.vue frontend/src/views/audit-workbench/__tests__/highlight.quote.spec.ts frontend/src/views/audit-workbench/__tests__/highlight.spec.ts frontend/src/views/audit-workbench/__tests__/title_fallback.spec.ts frontend/src/utils/__tests__/sanitize.spec.ts
git commit -m "feat: add safe cross node issue highlighting"
```

## Task 9: `issueId` 自动选中、竞态防护与非阻塞提示

**Files:**
- Modify: `frontend/src/views/audit-workbench/useAuditWorkbench.ts:5,24,189-777`, `frontend/src/views/AuditWorkbenchView.vue:699`
- Modify: `frontend/src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts:1-244`

**Interfaces:**
- Consumes: Task 8 结构化高亮结果与清理、现有 `toast.warning`。
- Produces: `selectIssue(id): Promise<HighlightFocusResult>`、路由 `issueId` 冷启动/同报告变化消费、三类提示。

- [ ] **Step 1: 写冷启动、同路由切换、跨报告竞态与提示红测**

```ts
// 追加到 frontend/src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts
it('selects the route issue on /audit/:reportId?issueId= after content and issues are ready', async () => {
  routeParams.reportId = 'r1'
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

it('retries only when the container is not focused', async () => {
  auditStore.issues = [{ id: 'i-text', section: 'sec_1', highlightPos: { nodeId: 'sec_1' } }]
  vi.useFakeTimers()
  try {
    vi.mocked(focusIssueHighlight)
      .mockReturnValueOnce({ ok: false, containerFocused: false, reason: 'no-anchor', target: null, marks: [] })
      .mockReturnValueOnce({ ok: true, containerFocused: true, target: null, marks: [] })
    const wrapper = await mountWorkbench()
    const pending = wrapper.vm.workbench.selectIssue('i-text')
    await vi.advanceTimersByTimeAsync(120)
    await pending
    expect(focusIssueHighlight).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

it('warns without treating a persistent no-anchor as quote-not-found', async () => {
  auditStore.issues = [{ id: 'i-text', section: 'sec_1', highlightPos: { nodeId: 'sec_1' } }]
  vi.mocked(focusIssueHighlight).mockReturnValue({
    ok: false, containerFocused: true, reason: 'no-anchor', target: null, marks: [],
  })
  const wrapper = await mountWorkbench()
  await wrapper.vm.workbench.selectIssue('i-text')
  expect(toast.warning).toHaveBeenCalledWith('未在原文中找到该问题所属章节')
  expect(toast.warning).not.toHaveBeenCalledWith('未精确定位到原句，已定位至所属章节')
})
```

在该现有测试文件做四项脚手架改造：
1. 修正既有错误 mock 路径（`inbox.spec.ts:75,83,88,92,97` 由 `'./highlight'` 等改为 `'../highlight'`、`../reconLocate`、`../mockData`、`../formatExtractLog`、`../auditPanelClassification`），`highlight` mock 补充 `clearIssueHighlights: vi.fn()` 与默认结构化返回值 `{ ok: true, containerFocused: true, target: null, marks: [] }`，`focusIssueHighlight` 从 `'../highlight'` 导入后用 `vi.mocked()` 控制；
2. 把 `routeQuery` 与 `routeParams` 均改为 `reactive<Record<string, string>>({})`（覆盖真实深链接 `/audit/:reportId?issueId=...` 与 `/audit?reportId=...&issueId=...` 两种路由形态）；
3. 把内联 audit store 提为带显式类型注解的 `const auditStore = { ..., issues: [] as any[], issuesError: null as string | null, selectIssue: vi.fn() }`（避免 `vue-tsc` 推断为 `never[]`/`null` 报 TS2322）；
4. 定义 `const toast = { warning: vi.fn() }` 并通过 `config.global.provide.toast = toast` 注入，在 `beforeEach` 重置 `auditStore.issues = []`、`auditStore.issuesError = null`、`routeParams`、`routeQuery` 及 `focusIssueHighlight` 默认返回值。

补充同报告 `issueId=A→B`、跨报告 `/audit/r1?issueId=A` → `/audit/r2?issueId=B`（等待新报告就绪后再消费 `B`，不误报「未找到指定的问题」）、快速连续选择时旧 Promise 不覆盖新选择、无效 ID（不污染 `selectedIssueId`）、无锚点、`issuesError` 非空不误报不存在。

- [ ] **Step 2: 运行并确认 issueId 当前被忽略**

Run: `npx vitest run src/views/audit-workbench/__tests__/useAuditWorkbench.inbox.spec.ts`
Expected: FAIL，旧加载链不消费 query，布尔 mock 与结构化接口不匹配。

- [ ] **Step 3: 实现序号守卫、报告加载门闩、路由 watcher 与提示**

在 `useAuditWorkbench.ts` 顶部：`import { ..., inject }`、`import { clearIssueHighlights, ..., type HighlightFocusResult } from './highlight'`，并**删除不再使用的 `getIssueHighlightPos` 导入**（`tsconfig.app.json` 启用 `noUnusedLocals: true`，保留会触发 TS6133）。在 composable 内：

```ts
const toast = inject('toast', null) as { warning?: (message: string) => void } | null
let selectIssueSeq = 0
let lastConsumedRouteIssueId = ''
let isOpeningReport = false

async function selectIssue(id: string): Promise<HighlightFocusResult> {
  const seq = ++selectIssueSeq
  clearIssueHighlights(contentRef.value)
  const issue = auditStore.issues.find(item => item.id === id)
  if (!issue) {
    if (!auditStore.issuesError) toast?.warning?.('未找到指定的问题，可能已删除或不属于当前报告')
    return { ok: false, containerFocused: false, reason: 'issue-not-found', target: null, marks: [] }
  }
  auditStore.selectIssue(id)
  viewMode.value = 'original'
  if (!auditStore.contentHtml && reportId.value) {
    await auditStore.loadContent(reportId.value)
    if (seq !== selectIssueSeq) return { ok: false, containerFocused: false, reason: 'superseded', target: null, marks: [] }
  }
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

`openWorkbenchReport` 开始加载新报告时设 `isOpeningReport = true` 并清空 `lastConsumedRouteIssueId = ''`（避免跨报告同 ID 被误去重），`finally` 复位 `isOpeningReport = false`；报告与问题就绪并完成 `nextTick` 后调用 `consumeRouteIssueId()`（仅接受非空字符串并记录已消费值）。`watch(() => route.query.issueId, ...)` 在 `isOpeningReport || resolveRouteReportId() !== reportId.value` 时跳过，待新报告就绪后由 `openWorkbenchReport` 统一消费，消除跨报告导航竞态。`onUnmounted` 递增 `selectIssueSeq` 并调用 `clearIssueHighlights(contentRef.value)`。`AuditWorkbenchView.vue:699` 文字页签新增 `getIssueSourceLabel(check.issueSource)` 标签，`textChecks` 映射补 `issueSource/elementType`。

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
.venv/bin/python -m pytest -k "not test_reports_router_line_count_reduced and not test_detail_followup_without_marker_falls_through" --tb=short -q
```

Expected: 双排除门禁退出码 0（对齐 Phase 1a `docs/evidence/fund-report-phase1a.md` §3.1–3.4）；同时单独执行并如实记录未排除全量 `.venv/bin/python -m pytest --tb=short -q` 结果（登记既有基线失败 `test_reports_router_line_count_reduced` 与 `test_detail_followup_without_marker_falls_through`）。

随后在**独立验收 PG**执行迁移往返和真实行锁测试，再启动 Redis 和 uvicorn：

```bash
: "${TEST_PG_DATABASE_URL:?必须显式设置独立验收 PG DSN}"
export DATABASE_URL="$TEST_PG_DATABASE_URL"
alembic upgrade head && alembic downgrade f4a1c2e8b901 && alembic upgrade head
.venv/bin/python -m pytest tests/test_phase1b_pg_singleflight.py -q
```

Expected: 新幂等表/唯一约束可回滚重建；PG 文件两项参数化用例均 PASS，`busy` 时不调度、锁释放后以原 ID 恢复。若文件被 skip，I-11 真实锁门禁为 `BLOCKED`，不得记 PASS。签发一次性 Key（`ADMIN_JWT` 与 `TARGET_ADMIN_USER_ID` 仅存在当前 shell，不写证据）：

```bash
export BASE_URL=http://127.0.0.1:8000
export EVIDENCE_DIR=/tmp/fund-report-phase1b
mkdir -p "$EVIDENCE_DIR"
curl -sS -X POST "$BASE_URL/api/admin/api-keys" \
  -H "Authorization: Bearer $ADMIN_JWT" -H 'Content-Type: application/json' \
  -d "{\"user_id\":\"$TARGET_ADMIN_USER_ID\",\"name\":\"phase1b-acceptance\",\"scopes\":[\"metrics:read\",\"reports:audit\",\"reports:read\",\"evidence:read\",\"issues:write_external\",\"memory:read\"],\"expires_in_days\":1}" \
  > "$EVIDENCE_DIR/key-create.json"
export INTEGRATION_KEY="$(python -c 'import json,sys; print(json.load(open(sys.argv[1]))["raw_key"])' "$EVIDENCE_DIR/key-create.json")"
export INTEGRATION_KEY_ID="$(python -c 'import json,sys; print(json.load(open(sys.argv[1]))["id"])' "$EVIDENCE_DIR/key-create.json")"
rm -f "$EVIDENCE_DIR/key-create.json"
revoke_key() {
  curl -sS -X POST "$BASE_URL/api/admin/api-keys/$INTEGRATION_KEY_ID/revoke" \
    -H "Authorization: Bearer $ADMIN_JWT" -o "$EVIDENCE_DIR/key-revoke.json"
}
trap revoke_key EXIT
```

使用下面的 `probe` 记录**原始响应体**字节；JSON 解析只用于提取 ID/错误码，不能用重序列化后的长度代替：

```bash
probe() {
  local name="$1" method="$2" path="$3" data="${4:-}"
  local body="$EVIDENCE_DIR/$name.json" status bytes
  if [ "$method" = GET ]; then
    status="$(curl -sS -o "$body" -w '%{http_code}' -X GET \
      -H "Authorization: Bearer $INTEGRATION_KEY" "$BASE_URL$path")"
  else
    status="$(curl -sS -o "$body" -w '%{http_code}' -X "$method" \
      -H "Authorization: Bearer $INTEGRATION_KEY" -H 'Content-Type: application/json' \
      --data "$data" "$BASE_URL$path")"
  fi
  bytes="$(wc -c < "$body" | tr -d ' ')"
  printf '%s\t%s %s\tHTTP %s\t%s bytes\n' "$name" "$method" "$path" "$status" "$bytes"
}
```

| # | 验收调用（`$REPORT_ID` / `$TASK_ID` 从实际上传响应提取） | 请求体/额外检查 |
| --- | --- | --- |
| 1 | `probe 01-health GET /api/v1/integration/health` | 200 |
| 2 | multipart `POST /api/v1/integration/reports/upload-and-audit` | `-F file=@$EVIDENCE_DIR/合成年报.docx -F idempotency_key=phase1b-real-v1`；保存原始 body 并提取 `$REPORT_ID/$TASK_ID`；同请求重放比较 ID |
| 3 | 等 #4 完成后 `probe 03-audit POST /api/v1/integration/reports/$REPORT_ID/audit '{"force_rerun":false}'` | 200；不得与上传进行中的 409 混淆 |
| 4 | `probe 04-task GET /api/v1/integration/tasks/$TASK_ID` | 轮询至 completed，progress_pct=100 |
| 5 | `probe 05-reports GET '/api/v1/integration/reports?limit=20'` | body ≤24,576 B |
| 6 | `probe 06-summary GET /api/v1/integration/reports/$REPORT_ID/summary` | 200 |
| 7 | `probe 07-sections-toc GET '/api/v1/integration/reports/$REPORT_ID/sections?mode=toc'`；再以 `mode=content&offset=0` 调一次 | toc/content 两次 body 均 ≤24,576 B |
| 8 | `probe 08-issues GET '/api/v1/integration/reports/$REPORT_ID/issues?limit=20'` | body ≤24,576 B；提取 `$ISSUE_ID` |
| 9 | `probe 09-ufa GET /api/v1/integration/reports/$REPORT_ID/ufa-summary` | 200 |
| 10 | `probe 10-evidence POST /api/v1/integration/evidence-pack "{\"report_id\":\"$REPORT_ID\",\"issue_id\":\"$ISSUE_ID\"}"` | 200；合成 DOCX 必含确定性「保证」禁用词以确保 issue |
| 11 | `probe 11-external POST /api/v1/integration/reports/$REPORT_ID/external-issues '{"issue_source":"huaanwork_compliance","sync_mode":"diff","scanned_section_ids":[],"issues":[]}'` | 200 |
| 12 | `probe 12-brief GET /api/v1/integration/brief/daily` | 200 |
| 13 | `probe 13-memory GET /api/v1/integration/memory/export` | 200，返回 `{items, total, next_cursor, truncated}` 且 body ≤24,576 B（按 `next_cursor` 翻页遍历） |

在真实 PG 再执行一次独立 key 的并行上传；这里只证明数据库收敛，不把 spy 的调度次数结论伪装成生产日志证据：

```bash
curl -sS -o "$EVIDENCE_DIR/parallel-1.json" -X POST \
  -H "Authorization: Bearer $INTEGRATION_KEY" \
  -F "file=@$EVIDENCE_DIR/合成年报.docx" -F 'idempotency_key=phase1b-parallel-v1' \
  "$BASE_URL/api/v1/integration/reports/upload-and-audit" &
curl -sS -o "$EVIDENCE_DIR/parallel-2.json" -X POST \
  -H "Authorization: Bearer $INTEGRATION_KEY" \
  -F "file=@$EVIDENCE_DIR/合成年报.docx" -F 'idempotency_key=phase1b-parallel-v1' \
  "$BASE_URL/api/v1/integration/reports/upload-and-audit" &
wait
python - "$EVIDENCE_DIR/parallel-1.json" "$EVIDENCE_DIR/parallel-2.json" <<'PY'
import json, sys
first, second = (json.load(open(path))["result"] for path in sys.argv[1:])
assert first["report_id"] == second["report_id"]
assert first["task_id"] == second["task_id"]
PY
psql "$DATABASE_URL" -Atc "SELECT (SELECT count(*) FROM integration_upload_idempotency WHERE idempotency_key='phase1b-parallel-v1'), (SELECT count(*) FROM report r JOIN integration_upload_idempotency i ON i.report_id=r.id WHERE i.idempotency_key='phase1b-parallel-v1');"
# Expected: 1|1
```

最后执行 `revoke_key && trap - EXIT`，再用已吊销 Key 请求 #1 并记录 401；删除 shell 中的 `INTEGRATION_KEY/ADMIN_JWT`。任何未实际执行的 curl 都在证据标 `BLOCKED`，不得以自动测试代替真实请求。

- [ ] **Step 2: 运行前端完整门禁和真实浏览器路径**

```bash
cd frontend
npm test
npm run build
```

Expected: 两条命令（含 `vue-tsc -b`）退出码均 0。启动 `npm run dev`，在真实浏览器执行：
1. 未登录访问 `/audit/{reportId}?issueId={issueId}`；
2. 登录后回到相同报告与问题并自动切原文；
3. 验证跨 `<b>/<span>` quote 出现 `<mark>`；
4. 构造未命中 quote，看到非阻塞「未精确定位到原句，已定位至所属章节」；
5. 用 `//evil.com`、`/\evil.com`、`/a/..//evil.com` 作为 redirect 均回 `/dashboard`；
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

- [ ] Phase 1a 延期的 9 个原始 Minor 已按 Task 0 普通组分派表在 Task 0–6 各自关闭；证据逐项引用提交，任何仍开放项都有 Owner 再次延期的显式裁定。M17a 的 `auto_commit` 参数已删除，回写固定在锁内 commit。
- [ ] AGENTS.md 债 #8 已关闭，前端全量 Vitest、`npm run build`（含 `vue-tsc -b`）退出码 0；后端双排除门禁退出码 0（全量两条既有基线失败如实登记）；新幂等迁移在独立 PG 完成 upgrade→downgrade→upgrade。
- [ ] 13 个端点全部可用且权限/白名单/force_rerun 语义一致；摘要/目录/正文/问题/UFA 在白名单收缩后均为 403，列表为空 200；无 key 上传各自建档，同 key 重放与 Redis 故障均不重复建档。
- [ ] **I-11 与 I-12 已闭合**：幂等调度拆分为 `integration_idempotency` 模块内的非阻塞入队（`schedule_idempotent_pipeline`，0 DB 连接）与槽位门控认领执行（`claim_and_run_idempotent_pipeline`，先占覆盖提取与 `audit_only` 的 `_PIPELINE_SLOT_SEMAPHORE` 再 `SessionLocal()`，锁连接与槽位同一 `finally`/`async with` 退出路径释放，槽位占满时不增借连接）；`resume_interrupted_pipelines()` 用一次短会话批量查询后在循环内不借锁连接并让出事件循环；崩溃释放后以原 `task_id/session_id` 恢复，`AuditSession` 不增加，`session_id=None` 的扫描器/旧调用行为与既有信号量测试不回归，PG 锁竞争测试实际通过而非 skip。
- [ ] HTTP 列表与正文的**完整原始响应体**实测 ≤24,576 B；MCP `content[].text` ≤24,576 B；报告/问题同秒复合游标跨页无重复无遗漏，UFA Top 与 `rules_failed` 状态口径一致。
- [ ] `POST /mcp` 握手、202 通知、ping、动态工具、越权和分页全部通过真实 HTTP 验证。
- [ ] 三个新来源在后端统计、前端标签和文字页签一致。
- [ ] 未登录深链接可回跳；恶意 redirect（含路径归一化绕过）被拦截；跨节点、重复文本、未命中与 XSS 负例均有自动测试和真实浏览器证据（任何真实环境未验证项在证据中明确标出）。
