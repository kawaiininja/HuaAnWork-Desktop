# 定期报告数字员工 Phase 1a：纯规则底座、Scoped API Key 与外部回写 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `数字员工` 中交付彻底零 LLM 的确定性审核、独立禁用词扫描、实时 Scoped API Key 鉴权，以及带 Quote Gate、并发保护和状态保护的 HuaAnWork 外部问题回写闭环。

**Architecture:** 保留 FastAPI 同步 SQLAlchemy 分层与现有 JWT，新增 `haw_ak_` 双轨认证和唯一一张 `integration_api_keys` 表。审核流水线在总开关下跳过 Stage 2.5、Stage 3、通道 B/C/L，只执行 DOCX/PDF 解析、通道 U 与独立正则禁用词扫描；聚合按实际执行作用域消除旧问题。外部回写先过共享 Quote Gate，再在 Redis 锁和 PG 父行锁内做 Per-Source Scoped Diff。

**Tech Stack:** Python ≥3.12、FastAPI、Pydantic Settings、SQLAlchemy 2.0、PostgreSQL 16、Redis 7、Alembic、pytest/pytest-asyncio；不新增第三方依赖。

**Spec:** [定期报告数字员工 × HuaAnWork 平台整合规格 v2.3](../specs/2026-12-13-fund-report-digital-employee-integration-design.md) §1 D1–D8、§3.1–3.4、§5 Phase 1a、§6 #1–#3。

## Global Constraints

- 工作仓库为 `/Users/amonmiao/Downloads/cursor/智能办公平台/数字员工`；本计划所有相对路径均从该仓库根目录开始，执行目录除特别说明外均为 `backend/`。
- 源码核对基线为 `a03563a0eab6a0c08ea3d0a917cb5e2411950a4d`，当前 Alembic 唯一 head 为 `70ee48107e18`；执行前重新核对 HEAD 与迁移 head，行号只作导航。
- 当前分支有既存提交与四个知识库 PDF 的在途删除；不得还原、删除、暂存或提交这些无关改动，不运行广域 `git clean`、`git restore` 或 `git add .`。
- 不主动创建辅助 worktree；实施、评审、修复、复验在同一功能分支串行进行。开始实现前从已核对基线创建 `feat/fund-report-integration`。
- 本计划是实施说明，不授权当前会话提交、推送、建 PR 或发布；下列提交命令由后续执行者按任务完成并通过评审后运行。
- `SERVER_ZERO_LLM_MODE: bool = False`；为 `True` 时即使 `LLM_API_KEY` 非空也跳过 Stage 2.5、Stage 3、通道 B/C/L，不依赖 `channel_l_worker`。
- `INTEGRATION_WEB_BASE_URL: str = ""`；`APP_DEBUG=False` 且未配置时深链接为 `null`，仅 `APP_DEBUG=True` 时允许回落 `http://localhost:5173`。
- `ALLOW_SELF_SERVICE_API_KEYS: bool = False`；自助 Scope 仅 `metrics:read`、`reports:audit`、`reports:read`、`evidence:read`，最长 90 天；`issues:write_external` 与 `memory:read` 永不可自助签发。
- 唯一数据库结构变更新增 `integration_api_keys`；不得给 `Report` 或 `AuditIssue` 加列。`issue_source` 继续使用现有 `String(32)`。
- 禁用词缺省开启，只有 `SystemConfig` 中 `audit_channel_banned_words_enabled` 的值精确为 `"false"` 时关闭；标准模式和零 LLM 模式都只能在主管线统一执行一次。
- 旧 `quote_gate(issue, section_full_text) -> tuple[bool, str | None]` 签名与返回语义不得改变。
- 回写来源仅 `huaanwork_compliance` / `huaanwork_typo`，`element_type="text"`；人工状态 `{已确认, 已驳回, 已忽略, 已修订, 已关闭}` 永不覆写。
- 系统复活 `已消除 → 待处理` 由回写引擎直写，不调用用户态 `validate_status_transition()`；用户态 `STATUS_TRANSITIONS` 不改。
- 列表与正文载荷的 UTF-8 上限为 24,576 字节；集成端点统一返回 `{"ok": true, "result": ...}` 或 `{"ok": false, "code": "...", "error": "中文原因"}`。
- 不修改 `backend/.env`，不读取真实密钥到计划或测试输出；测试使用假 Key、临时目录和内存 Redis 替身。
- 每个任务先写红测、确认失败原因，再写最小实现；不得删除或放宽既有失败测试。

---

## 1. 实施前已锁定契约

### 1.1 Phase 边界与双轨权限

规格 §6 #2 要在 Phase 1a 验证集成 `force_rerun` 门禁，因此 Task 7 同时交付 `POST /api/v1/integration/reports/{report_id}/audit`。Phase 1b 只扩展其余端点，不重复实现该路由。

纯 JWT 与 API Key 都可调用集成端点（`/api/v1/integration/*` 与 `POST /mcp`）。既有非集成 `/api/*` 路由（含 `/api/admin/api-keys`、`/api/auth/api-keys`、`/api/reports/clear-all` 等）继续严格使用只接受 JWT 的 `get_current_user()`，**绝不识别 `haw_ak_` API Key**，防止受窄 Scope 约束的 API Key 绕过 Scope 门禁访问全站管理或变更端点。集成路由统一通过 `require_scope()` 依赖专用的 `get_integration_user()`：`request.state.api_key` 存在时，权限为 `User.role ∩ User.allowed_fund_codes ∩ ApiKey.scopes`；纯 JWT 没有 Key 维度，按角色获得其最低等级允许的全部 Scope。这样保留规格的双轨认证，同时不绕过 `memory:read >= rule_admin`、`issues:write_external >= reviewer` 和报告基金白名单。

**相对 D7 的显式裁定：** 架构图把双轨写成 `JWT ∥ Scoped API Key`，D7 与 §3.2 的权限公式却是 `role ∩ allowed_fund_codes ∩ ApiKey.scopes`，鉴权步骤只写了 `haw_ak_`。本计划采用架构图：没有 Key 不是 401，有效 Scope 为该角色等级允许的全部 Scope。同一用户的浏览器 JWT 因此宽于其被收窄的 API Key。由 Phase 1a `app/services/api_key_service.py` 导出单一权威的 `effective_scopes(user, api_key)` 供 `require_scope()` 与 Phase 1b `mcp_tools.py` 共用。Task 6 用直接单测锁住：reviewer 的纯 JWT 具备 `issues:write_external`，auditor / `fund_accountant` 的纯 JWT 不具备 `memory:read` 与 `issues:write_external`。

### 1.2 集成错误包络

新增 `app/services/integration_http.py` 作为唯一包络实现：

```python
from typing import Any
from fastapi import APIRouter
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from starlette.exceptions import HTTPException as StarletteHTTPException


def integration_ok(result: Any) -> dict[str, Any]:
    return {"ok": True, "result": result}


def integration_error(status_code: int, code: str, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content={"ok": False, "code": code, "error": message},
    )


def integration_http_error(exc: StarletteHTTPException) -> JSONResponse:
    detail = exc.detail
    if isinstance(detail, dict):
        code = str(detail.get("code", "INTEGRATION_ERROR"))
        message = str(detail.get("message", detail.get("error", "集成请求失败")))
    else:
        default_codes = {
            401: "NOT_AUTHENTICATED",
            403: "FORBIDDEN",
            404: "NOT_FOUND",
            429: "RATE_LIMITED",
        }
        code = default_codes.get(exc.status_code, "INTEGRATION_ERROR")
        message = "缺少或无效的认证凭据" if exc.status_code == 401 else str(detail)
    response = integration_error(exc.status_code, code, message)
    for key, value in (exc.headers or {}).items():
        response.headers[key] = value
    return response
```

`integration.py` 用下列 **`APIRoute` 子类**（注意：FastAPI 中 `get_route_handler()` 定义在 `APIRoute` 而非 `APIRouter` 上）包装路由和依赖抛出的错误，不让 `{"detail": ...}` 泄露到集成契约。缺失 Bearer 时返回 `401 NOT_AUTHENTICATED`，Key 无效/吊销/过期返回 `401 INVALID_API_KEY`，Scope 不足返回 `403 FORBIDDEN_SCOPE`。

```python
class IntegrationAPIRoute(APIRoute):
    def get_route_handler(self):
        original = super().get_route_handler()

        async def handle(request):
            from ..core.llm_client import ZeroLlmModeEnabled

            try:
                return await original(request)
            except ZeroLlmModeEnabled as exc:
                return integration_error(503, "ZERO_LLM_MODE_ENABLED", str(exc))
            except StarletteHTTPException as exc:
                return integration_http_error(exc)
            except RequestValidationError:
                return integration_error(422, "INVALID_REQUEST", "请求字段或格式不正确")

        return handle


router = APIRouter(prefix="/v1/integration", route_class=IntegrationAPIRoute)
```

并在 `IntegrationAPIRoute` 中兜底捕获 `ZeroLlmModeEnabled` 返回 `503 ZERO_LLM_MODE_ENABLED`，防止集成路径意外触碰 LLM 工厂时泄露非统一包络。`POST /mcp` 使用同一个 `IntegrationAPIRoute`（`APIRouter(route_class=IntegrationAPIRoute)`，不设 `/api` 前缀）和 `get_integration_user()`。不得只在每个端点函数内捕获异常，因为 OAuth 与 Scope 依赖发生在端点函数之前。

### 1.3 外部问题字段落位

`AuditIssue` 不加列。`description` 末尾追加原文引用以兼容旧 `extract_quote()`：先对原始 `description` 执行 `base = description.rstrip()`；若 `base` 为空直接写入 `f"原文引用: {quote}"`（不留前导 `\n`）；若 `base` 非空且末尾未以 `原文引用: {quote}` 或 `原文引用：{quote}` 结尾再写入 `f"{base}\n原文引用: {quote}"`，已含则保持 `base` 不重复追加。`ai_suggestion` 存 `suggestion`，`section` 存 `section_id`，**`section_title` 从 `report.parsed_structure["sections"]` 中命中章节的 `title` 截断 `[:500] or None` 同步写入**（在新建、更新与复活时均更新，确保工作台列表展示、CSV 导出与 Phase 1b `highlight.ts` 的 `sectionTitle` 回退正常工作）。其余数据放 `highlight_pos`：

```python
highlight_pos = {
    "type": "text",
    "nodeId": item["section_id"],
    "quote": item["quote"],
    "original": item.get("original"),
    "category": item.get("category", ""),
    "externalKey": dedupe_key,
    "dedupeKey": dedupe_key,
    "agentRunRef": request.agent_run_ref,
    "confidence": item.get("confidence"),
}
if validation.start_offset is not None and validation.end_offset is not None:
    highlight_pos["startOffset"] = validation.start_offset
    highlight_pos["endOffset"] = validation.end_offset
```

系统复活时清空 `handler` 和 `handled_at`，因为新状态重新成为未处理；人工状态行连正文也不改。

### 1.4 聚合与禁用词不变量

- `result_aggregator.persist_pipeline_issues` 的合并键改为 `(issue_source, section, title, severity, description)`。`issue_source is None` 保持 `None`，禁止用 `or "ai_audit"` 把空来源编进 `ai_audit`。来源不同的同形行不再互相覆盖。`tests/test_persist_pipeline_issues.py` 的 `test_merge_hit_on_foreign_issue_preserves_provenance` 必须改成：外来 `channel_l` 行不被覆盖，同形 `ai_audit` 另插一行。不能再要求 `len(rows) == 1`，也不能把该文件的其余既有断言原样保留后还指望全绿。
- 旧禁用词只在同时满足这些条件时消除：待处理、`issue_source == "ai_audit"`、`title.startswith("禁用词：")`、`description.startswith("命中禁用词「")`、本次 `banned_words` 已执行，且该行自己的合并键不在 `new_keys`。来源进入键之后，新 `banned_word` 键不可能挡住旧 `ai_audit`。禁止「即使键已在 `new_keys` 里也消除」：标准模式下通道 C 若写出同形 `ai_audit`，应更新该行，不能先更新再打成「已消除」。
- `executed_scopes=None` 时，自有来源里未再检出的待处理行仍消除，NULL 来源仍不消除、`replace` 仍删不掉（`IN` 不含 NULL）。主管线必须显式传入实际成功返回的 `u/b/banned_words/c`。显式 scopes 下 `rule` 不归属任一通道，diff 不消除；`replace` 仍物理删除全部 `_PIPELINE_OWNED_SOURCES`（含 `rule` 与 `banned_word`），仅限 `rule_admin+`。这个 `rule` 行为要写成测试，避免执行者把 `return False` 当成漏分支补上。
- `executed_scopes["u"]` 判据为 `channel_u is not None`（非 DOCX 返回 `None` 或抛异常时为 `False`；不得写成 `isinstance(channel_u, ChannelUResult)`，以免与 Task 3/4 测试中返回 `SimpleNamespace` 的 `fake_u` 冲突），避免 PDF 重跑把历史 U 行清掉。`run_channel_u` 内部的 `eliminate_stale_channel_u_issues` 仍只碰带 U 标题标记的 `data_validator`，不替代这里的 Scoped Diff。`merge_issues_to_task` 无生产调用方，本阶段不改。
- `banned_word` 候选由独立扫描器自己调用 `quote_gate()`，并显式携带 `node_id`、`quote`、映射成功时的偏移；`pipeline_c_l.is_channel_c_candidate()` 首行排除 `banned_word`，避免正则 `TEXT-` 前缀把它误当 LLM 通道 C。
- `startOffset/endOffset` 的坐标系是 `section.full_text`；Phase 1b 前端只把它作为重复文本的近似消歧提示，不能直接当 DOM Text 节点偏移。

### 1.5 测试环境与基线

后端测试使用 SQLite in-memory，不得用 SQLite 证明 PG 行锁互斥。Redis 锁冲突、限流桶和幂等均用纯 Python fake。编写新增测试须遵守两项仓库约束：
1. 仓库存在 `tests/__init__.py`（`pytest.ini` 配置 `testpaths = tests`），所有测试辅助导入必须使用 `from tests.conftest import ...` / `from tests.test_audit_pipeline_c_gate import ...`（禁止裸 `from conftest import ...`）。
2. 新增流水线测试须 monkeypatch `router_tasks._save` 与 `router_tasks._load`（不能只 patch `router_tasks.init_task`，因 `extraction_pipeline.py:14` 为按值导入），同时 monkeypatch `text_audit_config_service.SessionLocal` 为 `tests.conftest._TestingSessionLocal`（与 `tests/test_text_audit_integration.py` 一致；不要使用 `lambda: db`，因为 `_load_snapshot()` 会在 `finally:` 调用 `db.close()`，脱离 `bind_pipeline_db` 时会提前关闭共享测试会话）并在测试前后调用 `invalidate()`，避免测试依赖本地 Redis 或命中本地 PostgreSQL 污染快照缓存。真实迁移 upgrade/downgrade 与 50 页 DOCX 基线在 Task 8 用本地 PG/Redis 做，不伪造结果。

先在改动前运行（`tests/test_audit_pipeline_c_gate.py` 会直接调用真实 Redis 的 `init_task -> _save`，需保证本地 Redis 可连；若尚未启动 Redis，该文件 8 条流水线用例会以 Redis `ConnectionRefusedError` 失败，属于环境前置而非代码回归，需如实记录）：

```bash
pytest tests/test_persist_pipeline_issues.py tests/test_audit_channel_flags.py tests/test_text_banned_word_hits.py tests/test_text_quote_gate.py tests/test_text_auditor_snapshot.py tests/test_audit_pipeline_c_gate.py tests/test_channel_u_stale_elimination.py tests/test_analytics.py tests/test_docx_html_converter.py tests/test_auth.py --tb=short -q
```

预期：本地 Redis 就绪时上述回归全部通过。同时记录已核实的仓库基线既有失败：基线 `a03563a0` 上 `tests/test_h1_h2_fix.py::TestH1_ArchitectureRefactor::test_reports_router_line_count_reduced` 因既有 `reports.py` 已达 866 行（阈值 `< 800`）而失败；按 Global Constraints 不得删除或放宽该测试，也不在 Phase 1a 越界拆分 `reports.py`。后续 Task 8 全量验收须同时记录完整 `pytest --tb=short -q` 原样输出（含该唯一既有失败），并以 `pytest -k "not test_reports_router_line_count_reduced" --tb=short -q` 退出码 0 证明零新增回归。

## 2. 文件职责与任务依赖

| 文件 | 动作 / 单一职责 | 任务 |
| --- | --- | --- |
| `backend/app/core/config.py` | 三个集成配置与 URL 开发回落 | 1 |
| `backend/app/models/models.py`、`backend/alembic/env.py`、`backend/alembic/versions/f4a1c2e8b901_add_integration_api_keys.py` | API Key 持久化与可逆迁移 | 1 |
| `backend/app/services/text_quote_gate.py`、`text_banned_word_hits.py`、`banned_word_service.py` | 规范化映射、确定性禁用词候选 | 2、5 |
| `backend/app/services/{extraction_pipeline,audit_pipeline,text_auditor,pipeline_c_l,channel_l_runtime,result_aggregator,memory_service}.py` | 零 LLM 主管线、通道 L 旁路与 Scoped Diff | 2、3、4 |
| `backend/app/core/llm_client.py`、`app/routers/{robot,channel_l,memory,issues,reports,admin}.py`、`app/main.py` | 零 LLM 硬熔断与 HTTP 降级 | 3 |
| `backend/app/services/{api_key_service,integration_http,integration_urls}.py`、`backend/app/schemas/api_key.py`、`backend/app/core/security.py`、`backend/app/routers/api_keys.py` | Key 签发、鉴权、限流、Scope 与 URL | 6 |
| `backend/app/schemas/integration.py`、`services/external_issue_writer.py`、`routers/{integration,tasks}.py` | 外部回写和集成重跑最小切片 | 7 |
| `backend/tests/test_phase1a_*.py` | 新行为与安全负例 | 1–8 |
| `docs/evidence/fund-report-phase1a.md` | 迁移、全量测试、50 页基线与残余边界证据 | 8 |

依赖：`Task 1 → Task 2 → Task 3 → Task 4 → Task 5 → Task 6 → Task 7 → Task 8`。Task 5 的共享映射在 Task 2 已落地，Task 5 只扩展结构化校验；Task 6 可与 Task 3–5 阅读上并行，但实际提交保持顺序，避免共享 `main.py` 和测试夹具冲突。

## Task 1: 配置、IntegrationApiKey 模型与可逆迁移

**Files:**
- Modify: `backend/app/core/config.py:13-103`
- Modify: `backend/app/models/models.py:1-178`
- Modify: `backend/alembic/env.py:10-50`
- Create: `backend/alembic/versions/f4a1c2e8b901_add_integration_api_keys.py`
- Test: `backend/tests/test_phase1a_config.py`, `backend/tests/test_phase1a_api_key_model.py`

**Interfaces:**
- Consumes: 现有 `Base`、`User.id`、Alembic head `70ee48107e18`。
- Produces: `settings.SERVER_ZERO_LLM_MODE`、`settings.INTEGRATION_WEB_BASE_URL`、`settings.ALLOW_SELF_SERVICE_API_KEYS`；`IntegrationApiKey` ORM，字段与 §3.2 完全一致。

- [ ] **Step 1: 写配置与模型红测**

```python
# backend/tests/test_phase1a_config.py
from app.core.config import Settings


def test_integration_settings_defaults(monkeypatch):
    for key in ("SERVER_ZERO_LLM_MODE", "ALLOW_SELF_SERVICE_API_KEYS", "INTEGRATION_WEB_BASE_URL"):
        monkeypatch.delenv(key, raising=False)
    settings = Settings(_env_file=None, JWT_SECRET="test-secret", APP_DEBUG=False)
    assert settings.SERVER_ZERO_LLM_MODE is False
    assert settings.ALLOW_SELF_SERVICE_API_KEYS is False
    assert settings.INTEGRATION_WEB_BASE_URL == ""


def test_zero_llm_boolean_ignores_configured_llm_key():
    settings = Settings(
        _env_file=None,
        JWT_SECRET="test-secret",
        SERVER_ZERO_LLM_MODE="true",
        LLM_API_KEY="sk-configured-but-must-be-ignored",
        APP_DEBUG=True,
    )
    assert settings.SERVER_ZERO_LLM_MODE is True
    assert settings.LLM_API_KEY == "sk-configured-but-must-be-ignored"
```

```python
# backend/tests/test_phase1a_api_key_model.py
from sqlalchemy import inspect
from app.models.models import IntegrationApiKey


def test_integration_api_key_columns_match_contract():
    columns = {column.name: column for column in inspect(IntegrationApiKey).columns}
    assert set(columns) == {
        "id", "user_id", "name", "key_prefix", "key_hash", "scopes",
        "expires_at", "revoked_at", "last_used_at", "last_used_ip",
        "created_by", "created_at",
    }
    assert columns["user_id"].nullable is False
    assert columns["key_hash"].unique is True
    assert columns["key_prefix"].type.length == 16
    assert columns["last_used_ip"].type.length == 64
```

- [ ] **Step 2: 运行并确认红测原因**

Run: `pytest tests/test_phase1a_config.py tests/test_phase1a_api_key_model.py -q`
Expected: FAIL，配置字段与 `IntegrationApiKey` 尚不存在。

- [ ] **Step 3: 添加三个配置、完整 ORM 和迁移**

在 `Settings` 添加：

```python
SERVER_ZERO_LLM_MODE: bool = False
INTEGRATION_WEB_BASE_URL: str = ""
ALLOW_SELF_SERVICE_API_KEYS: bool = False
```

为两个布尔字段复用现有 `mode="before"` 字符串布尔解析器风格，并对字符串先去首尾空白再小写（`v.strip().lower() in ("true", "1", "yes")`），容忍 `.env` 尾随空白。ORM 使用现有项目的 `UUID(as_uuid=True)` 与 `JSONB` 风格：

```python
class IntegrationApiKey(Base):
    __tablename__ = "integration_api_keys"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    key_prefix: Mapped[str] = mapped_column(String(16), nullable=False, index=True)
    key_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    scopes: Mapped[list[str]] = mapped_column(JSONB, nullable=False)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_used_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    user = relationship("User", foreign_keys=[user_id])
```

把 `IntegrationApiKey` 加入 `alembic/env.py` 显式导入。迁移文件固定 `revision = "f4a1c2e8b901"`、`down_revision = "70ee48107e18"`。`key_hash` 的唯一性只放在列上：`create_table` 对该列设 `unique=True`，不要再 `create_index("ix_integration_api_keys_key_hash", ..., unique=True)`。SQLAlchemy 对 `index=True` 的默认索引名就是这个 `ix_` 名字，列唯一约束再加同名唯一索引会在 upgrade 时撞名，或留下两套唯一索引。`create_table` 的列参数不要再写 `index=True`。ORM 上 `user_id` / `key_prefix` 的 `index=True` 只作为模型元数据；迁移里的索引只来自下面两次 `create_index`。`user_id` 与 `key_prefix` 各建一个非唯一索引：

```python
op.create_index("ix_integration_api_keys_user_id", "integration_api_keys", ["user_id"])
op.create_index("ix_integration_api_keys_key_prefix", "integration_api_keys", ["key_prefix"])
```

`downgrade()` 先删这两个非唯一索引，再删表。唯一约束随 `drop_table` 消失：

```python
def downgrade() -> None:
    op.drop_index("ix_integration_api_keys_key_prefix", table_name="integration_api_keys")
    op.drop_index("ix_integration_api_keys_user_id", table_name="integration_api_keys")
    op.drop_table("integration_api_keys")
```

- [ ] **Step 4: 跑绿模型与配置测试**

Run: `pytest tests/test_phase1a_config.py tests/test_phase1a_api_key_model.py -q`
Expected: PASS；`alembic heads` 显示 `f4a1c2e8b901 (head)`。

- [ ] **Step 5: 提交**

```bash
git add backend/app/core/config.py backend/app/models/models.py backend/alembic/env.py backend/alembic/versions/f4a1c2e8b901_add_integration_api_keys.py backend/tests/test_phase1a_config.py backend/tests/test_phase1a_api_key_model.py
git commit -m "feat: add integration api key persistence"
```

## Task 2: 独立禁用词扫描与来源映射

**Files:**
- Modify: `backend/app/services/text_quote_gate.py:1-69`
- Modify: `backend/app/services/text_banned_word_hits.py:14-133`
- Create: `backend/app/services/banned_word_service.py`
- Modify: `backend/app/services/text_auditor.py:89-252`
- Modify: `backend/app/services/rule_models.py:153-166`
- Modify: `backend/app/services/pipeline_c_l.py:13-112`
- Modify: `backend/app/services/channel_l_runtime.py:438-452, 731-741, 833-855, 1000-1011`
- Modify: `backend/app/services/analytics_classification.py:8-13`
- Modify: `backend/app/services/analytics_metrics.py:23-31`
- Test: `backend/tests/test_phase1a_banned_words.py`, `backend/tests/test_text_auditor_snapshot.py`, `backend/tests/test_analytics.py`, `backend/tests/test_audit_pipeline_c_gate.py`

**Interfaces:**
- Consumes: `TextAuditSnapshot.banned_words`、`iter_banned_word_hits()`、`IssueCandidate`。
- Produces: `normalize_with_map(text) -> tuple[str, list[int]]`；`run_banned_word_scan(sections, *, banned_words) -> list[IssueCandidate]`，每项含 `issue_source="banned_word"`、`element_type="text"`、`node_id`、`quote` 和可用的偏移。

- [ ] **Step 1: 写独立扫描、映射和分类红测**

```python
# backend/tests/test_phase1a_banned_words.py
from types import SimpleNamespace
from app.services.banned_word_service import run_banned_word_scan
from app.services.text_quote_gate import normalize_with_map


def test_normalize_with_map_preserves_original_offsets():
    normalized, mapping = normalize_with_map("本基金\n  力争稳健收益")
    assert normalized == "本基金 力争稳健收益"
    assert mapping[0] == 0
    assert "本基金\n  力争稳健收益"[mapping[3]].isspace()
    assert "本基金\n  力争稳健收益"[mapping[4]] == "力"


def test_banned_word_scan_is_deterministic_and_carries_highlight():
    words = (SimpleNamespace(code="保本", name="保本", content="不得承诺保本"),)
    sections = [{
        "id": "sec_3",
        "title": "管理人报告",
        "full_text": "本基金力争为投资者实现稳健保本收益的目标，但任何收益均不构成承诺。基金管理人提醒投资者，过往业绩不预示未来表现，投资需谨慎。",
    }]
    first = run_banned_word_scan(sections, banned_words=words)
    second = run_banned_word_scan(sections, banned_words=words)
    assert len(first) == 1
    assert first[0].issue_source == "banned_word"
    assert first[0].element_type == "text"
    assert first[0].node_id == "sec_3"
    assert first[0].quote == second[0].quote
    assert "保本" in first[0].quote
    assert len(first[0].quote) >= 8
    assert first[0].highlight_pos["type"] == "text"
    assert first[0].highlight_pos["nodeId"] == "sec_3"
```

在 `test_analytics.py` 增加三个来源的分类断言：`banned_word` 同时进入「文字表述」标签和「规则引擎」雷达，`huaanwork_compliance/huaanwork_typo` 进入「文字表述」与「文字审核」。将 `test_text_auditor_snapshot.py` 原禁用词用例迁到本文件，保留 `run_text_audit` 不再自行扫禁用词的断言。

- [ ] **Step 2: 运行并确认失败**

Run: `pytest tests/test_phase1a_banned_words.py tests/test_text_auditor_snapshot.py -q`
Expected: FAIL，`banned_word_service` 与 `normalize_with_map` 不存在。

- [ ] **Step 3: 提升映射并实现独立扫描器**

将 `text_banned_word_hits._normalize_with_map` 的现有实现原样移动到 `text_quote_gate.normalize_with_map`，旧模块改为导入使用，不保留第二份算法。`banned_word_service.py` 新增完整入口：

```python
from app.services.prompt_assembler import BannedWordItem
from app.services.text_banned_word_hits import iter_banned_word_hits
from app.services.text_quote_gate import normalize_quote_text, normalize_with_map, quote_gate
from app.services.rule_models import IssueCandidate


def run_banned_word_scan(sections: list[dict], *, banned_words: tuple[BannedWordItem, ...]) -> list[IssueCandidate]:
    results: list[IssueCandidate] = []
    for section in sections:
        full_text = str(section.get("full_text") or "")
        if len(full_text.strip()) < 50:
            continue
        section_id = str(section.get("id") or "")
        normalized_section, char_map = normalize_with_map(full_text)
        for hit in iter_banned_word_hits(normalized_section, full_text, banned_words):
            quote = hit["quote"]
            passed, _ = quote_gate({"quote": quote}, full_text)
            if not passed:
                continue
            highlight = {"type": "text", "nodeId": section_id, "quote": quote}
            normalized_quote = normalize_quote_text(quote)
            start = normalized_section.find(normalized_quote)
            if start >= 0 and len(char_map) == len(normalized_section) and start + len(normalized_quote) <= len(char_map):
                end = start + len(normalized_quote) - 1
                highlight["startOffset"] = char_map[start]
                highlight["endOffset"] = char_map[end] + 1
            results.append(IssueCandidate(
                rule_code=hit["rule_code"], severity=hit["severity"],
                section_id=section_id, title=hit["title"],
                description=hit["description"].rsplit(" [置信度:", 1)[0],
                node_id=section_id, issue_source="banned_word", element_type="text",
                quote=quote, highlight_pos=highlight,
            ))
    return results
```

在 `rule_models.IssueCandidate`（Pydantic `BaseModel`，不是 dataclass）增加 `quote: str | None = None` 与 `highlight_pos: dict | None = None`，不改其它构造方。空引用不要用 `""`。`extract_quote`（`text_quote_gate.py:26-27`）在 `quote` 键存在时直接返回该值，空字符串不会再读 description 里的「原文引用」。通道 C 今天只把引用写在 description（`test_audit_pipeline_c_gate.py`）。`apply_quote_gate` 传给 `quote_gate` 的 dict 必须丢掉 `None` 和空白 `quote`，可用 `model_dump(exclude_none=True)` 后再 `pop` 空白值。删除 `text_auditor.py:124-150` 内嵌扫描与不再使用的 import。`is_channel_c_candidate` 的参数名是 `candidate`，没有 `issue`。在 `TEXT-` 前缀判断之前写成：

```python
def is_channel_c_candidate(candidate) -> bool:
    if getattr(candidate, "issue_source", None) == "banned_word":
        return False
    issue_source = getattr(candidate, "issue_source", None)
    rule_code = getattr(candidate, "rule_code", None) or ""
    return issue_source == "ai_audit" or str(rule_code).startswith("TEXT-")
```

`should_persist_after_review` 开头对 `banned_word` 直接 `return True, ""`。否则标准模式打开通道 L 时，非 C 分支会在 `review_result is None`（明确否决）时丢掉确定性禁用词。同时在 `app/services/channel_l_runtime.py` 锁定四处 `banned_word` 绕过：
1. `run_filter_for_pipeline`（`833-855` 行）：在调用 `_truncate_candidates` **之前**将 `issue_source == "banned_word"` 候选索引分流（结果槽直接填 `{"ai_suggestion": None, "skip": False}`），仅对剩余候选执行 `_truncate_candidates` 与 `_review_candidates` 并按原索引回填；确保高危（`danger`）确定性 `banned_word` 不挤占标准模式下通道 C 候选的 `max_candidates` 配额，也不会自身被截断打成 `"[未复核] 超出本次复核条数上限"`。
2. `_compute_one`（`441` 行，紧邻 `is_ufa_rule_code` 判断）：加 `if getattr(candidate, "issue_source", None) == "banned_word": return {"ai_suggestion": None, "skip": False}`，保护直接调用 `_review_candidates` 的路径。
3. `_circuit_open_entry`（`731` 行，紧邻 `is_ufa_rule_code` 判断）：加同等 `banned_word` 绕过，避免熔断开启且 `word.code` 碰巧命中 `rule_map` 时被误标为 `unreviewed`。
4. `_execute_filter_run`（`1006-1010` 行，标准模式按需复核；零 LLM 下 `/api/channel-l/runs` 已返回 503）：在 `_truncate_candidates` 之前于 Python 侧过滤 `[i for i in issues if getattr(i, "issue_source", None) != "banned_word"]`（避免 SQL `!=` 误滤 `NULL` 来源行，且绝不把禁用词计入 `counts["bypassed_ufa"]` 污染既有统计），`result_summary` 保留 `total: len(issues)`、`reviewed_scope: len(kept)`。

补三条测试：只有 description「原文引用」且 `quote is None` 的 C 候选仍通过闸门；`issue_source="banned_word"` 且 `rule_code` 以 `TEXT-` 开头时不是 C 候选，且 L 明确否决/绕过后仍然保留；`run_filter_for_pipeline` 在 `max_candidates=1` 且同时含 `banned_word` 与通道 C 候选时 `banned_word` 不挤占通道 C 配额，且熔断器打开时 `_circuit_open_entry` 不把 `banned_word` 标为 `unreviewed`。

直接就地更新分类常量字面量（不采用模块末尾追加 `.update()` 或 `for` 循环修改），在 `analytics_classification.py` 的 `SOURCE_LABEL_MAP` 字面量补充：

```python
    "banned_word": "文字表述",
    "huaanwork_compliance": "文字表述",
    "huaanwork_typo": "文字表述",
```

在 `analytics_metrics.py` 的 `ROBOT_DIMENSIONS` 列表字面量更新对应两项的 `issue_sources`：

```python
    {"label": "文字审核", "issue_sources": ["ai_audit", "huaanwork_compliance", "huaanwork_typo"]},
    {"label": "规则引擎", "issue_sources": ["rule", "banned_word"]},
```

保持其他维度和列表顺序不变。

- [ ] **Step 4: 跑绿定向测试**

Run: `pytest tests/test_phase1a_banned_words.py tests/test_text_banned_word_hits.py tests/test_text_quote_gate.py tests/test_text_auditor_snapshot.py tests/test_analytics.py -q`
Expected: PASS，标准 `run_text_audit` 不再产出禁用词，共享映射结果与旧测试一致。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/text_quote_gate.py backend/app/services/text_banned_word_hits.py backend/app/services/banned_word_service.py backend/app/services/text_auditor.py backend/app/services/rule_models.py backend/app/services/pipeline_c_l.py backend/app/services/channel_l_runtime.py backend/app/services/analytics_classification.py backend/app/services/analytics_metrics.py backend/tests/test_phase1a_banned_words.py backend/tests/test_text_auditor_snapshot.py backend/tests/test_analytics.py backend/tests/test_audit_pipeline_c_gate.py
git commit -m "feat: isolate deterministic banned word scanning"
```

## Task 3: 彻底零 LLM 主管线与统一禁用词开关

**Files:**
- Modify: `backend/app/services/extraction_pipeline.py:159-336`
- Modify: `backend/app/services/audit_pipeline.py:44-975`
- Modify: `backend/app/services/text_auditor.py:152-221`
- Modify: `backend/app/services/memory_service.py:351-372`
- Modify: `backend/app/core/llm_client.py:85-130, 225-260, 463-490`
- Modify: `backend/app/routers/robot.py:171-178`, `channel_l.py:373-415`, `memory.py:47-59`, `issues.py:272-276`, `reports.py:623-640`, `admin.py:213-236`
- Modify: `backend/app/main.py:177-278`
- Test: `backend/tests/test_phase1a_zero_llm_pipeline.py`, `backend/tests/test_phase1a_zero_llm_endpoints.py`, `backend/tests/test_audit_channel_flags.py`, `backend/tests/test_text_audit_integration.py`, `backend/tests/test_text_auditor_snapshot.py`

**Interfaces:**
- Consumes: Task 1 总开关、Task 2 `run_banned_word_scan()`。
- Produces: `_AUDIT_CHANNEL_FLAG_KEYS["banned_words"] = "audit_channel_banned_words_enabled"`；两条主管线的实际执行作用域；零 LLM 下 `503 ZERO_LLM_MODE_ENABLED` 与 `/api/health.llm_mode`。

- [ ] **Step 1: 写两条路径的无 LLM 外发红测**

```python
# backend/tests/test_phase1a_zero_llm_pipeline.py
from types import SimpleNamespace
import httpx
import pytest
from docx import Document
from app.core import file_safety
from app.core.llm_client import LLMClient
from app.routers import tasks as router_tasks
from app.services import audit_pipeline, channel_u_service, db_validator, text_audit_config_service
from tests.conftest import _TestingSessionLocal
from tests.test_audit_pipeline_c_gate import _make_report_with_session, bind_pipeline_db


@pytest.fixture
def prepared_report(db, tmp_path, monkeypatch):
    report, _session = _make_report_with_session(db)
    docx_path = tmp_path / "annual.docx"
    document = Document()
    document.add_heading("重要提示", level=1)
    document.add_paragraph("本基金基金管理人保证本报告所载资料不存在虚假记载、误导性陈述或重大遗漏。")
    document.add_heading("管理人报告", level=1)
    document.add_paragraph("本基金力争为投资者实现稳健保证保本收益的目标，但任何收益均不构成承诺。基金管理人提醒投资者，过往业绩不预示未来表现，投资需谨慎。")
    document.save(docx_path)
    report.file_url = str(docx_path)
    db.commit()
    monkeypatch.setattr(file_safety, "safe_resolve_upload_path", lambda _url: docx_path)
    monkeypatch.setattr(text_audit_config_service, "SessionLocal", _TestingSessionLocal)
    text_audit_config_service.invalidate()
    for name in ("init_task", "update_task_progress", "complete_task", "fail_task", "_save"):
        monkeypatch.setattr(router_tasks, name, lambda *args, **kwargs: None)
    monkeypatch.setattr(router_tasks, "_load", lambda *args, **kwargs: None)
    yield report
    text_audit_config_service.invalidate()


@pytest.fixture
def stub_numeric_channels(monkeypatch):
    calls = {"u": 0, "b": 0}

    def fake_u(**kwargs):
        calls["u"] += 1
        return SimpleNamespace(issues=[], summary={"rules_total": 0})

    def fake_b(*args, **kwargs):
        calls["b"] += 1
        return SimpleNamespace(issues=[], checked_fields=0)

    monkeypatch.setattr(channel_u_service, "run_channel_u", fake_u)
    monkeypatch.setattr(db_validator, "run_db_validation", fake_b)
    return calls


@pytest.mark.parametrize("audit_only", [False, True])
async def test_zero_llm_pipeline_never_calls_llm_or_channel_b(
    audit_only, db, monkeypatch, prepared_report, bind_pipeline_db, stub_numeric_channels
):
    async def forbidden(*args, **kwargs):
        raise AssertionError("zero-LLM mode attempted an external call")

    monkeypatch.setattr(httpx.AsyncClient, "send", forbidden)
    for name in ("chat", "chat_json", "chat_stream"):
        monkeypatch.setattr(LLMClient, name, forbidden, raising=False)
    monkeypatch.setattr(audit_pipeline.settings, "SERVER_ZERO_LLM_MODE", True)
    monkeypatch.setattr(audit_pipeline.settings, "LLM_API_KEY", "sk-nonempty")
    if audit_only:
        prepared_report.parsed_structure = {
            **prepared_report.parsed_structure,
            "source_format": "docx",
            "extracted_data": {"legacy": "must-not-run-channel-b"},
        }
    else:
        prepared_report.parsed_structure = None
    db.commit()

    await audit_pipeline.run_audit_pipeline(
        "task-zero", str(prepared_report.id), str(prepared_report.sessions[0].id), audit_only=audit_only
    )
    db.refresh(prepared_report)
    assert prepared_report.parsed_structure["sections"]
    if not audit_only:
        assert any("管理人报告" in (s.get("title") or "") for s in prepared_report.parsed_structure["sections"])
    assert stub_numeric_channels["u"] == 1
    assert stub_numeric_channels["b"] == 0
```

在同一测试文件增加高亮贯通断言，防止主管线重建 `highlight_pos` 时丢掉 quote：

```python
def test_banned_candidate_highlight_survives_pipeline_builder():
    from app.services.audit_pipeline import _build_highlight_pos
    from app.services.banned_word_service import run_banned_word_scan

    words = (SimpleNamespace(code="保本", name="保本", content="不得承诺保本"),)
    sections = [{
        "id": "sec_1", "title": "管理人报告",
        "full_text": "本基金力争稳健保本收益，但过往业绩不预示未来表现，投资者应仔细阅读完整报告并充分认识投资风险。",
    }]
    candidate = run_banned_word_scan(sections, banned_words=words)[0]
    pos = _build_highlight_pos(candidate)
    assert pos["nodeId"] == "sec_1"
    assert pos["quote"] == candidate.quote
    assert "保本" in pos["quote"]
```

测试夹具 `prepared_report` 使用 `python-docx` 在 `tmp_path` 创建**至少两个一级标题**的真实 DOCX（确保 `len(docx_sections) > 1` 命中 `docx_preprocessor` 样式切分分支，不被单标题回退折叠为 `"一、全文"`；且 `docx_preprocessor` 会对无编号标题自动补充 `"二、"` 前缀，故用 `"管理人报告" in (s.get("title") or "")` 断言）；`bind_pipeline_db` 复用 `tests/test_audit_pipeline_c_gate.py` 的 `SessionLocal` 绑定模式（`text_audit_config_service.SessionLocal` 统一重定向为 `tests.conftest._TestingSessionLocal` 并前后清空快照缓存）；正文同时含 `"保证"` 与 `"保本"` 以便空库回退内置快照也能产出禁用词。`stub_numeric_channels` 只替换 U/B 调用，不替换解析与禁用词。`audit_only=True` 的用例必须保留 `parsed_structure["sections"]` 并设 `"source_format": "docx"`，再写入旧 `extracted_data` 并重新赋值提交；`audit_only=False` 必须先清空 `prepared_report.parsed_structure = None` 并提交（否则 `_make_report_with_session` 预设的无 `source_format` 字典会让 `audit_pipeline.py:442-456` 误判成 `pdf` 并跳过 `detect_file_type`），再断言真实 DOCX 解析落库的 `parsed_structure["sections"]` 含「管理人报告」。另加 `run_extraction_pipeline` 测试：`SERVER_ZERO_LLM_MODE=True` 且 `LLM_API_KEY` 非空时，不调用 `extract_structured_data` 与 `ExtractionDispatcher.dispatch`（注意同时 monkeypatch `router_tasks._save/_load` 或 `extraction_pipeline.init_task/update_task_progress/fail_task`，避免按值导入触网）。另写参数化端点测试，覆盖 `/api/robot/chat`、`/api/channel-l/runs`、`/api/memory/propose/chat`（含空会话与非空会话）、`/api/reports/{id}/extract`（含 `LLM_API_KEY=""` 与非空两种情况）及 `/api/admin/llm/reset`（验证 503 且未提前重置连接池）均返回一致的 `503 ZERO_LLM_MODE_ENABLED`，且 `issues` 状态更新与直接调用 `memory_service.propose_from_issue()` 均不触发记忆 LLM。

- [ ] **Step 2: 运行并确认当前会进入 LLM/旧通道 B**

Run: `pytest tests/test_phase1a_zero_llm_pipeline.py tests/test_phase1a_zero_llm_endpoints.py -q`
Expected: FAIL，当前 Stage 3 仍执行、`audit_only=True` 会读旧 `extracted_data`，额外 LLM 端点未受总开关约束。

- [ ] **Step 3: 实现总开关、统一扫描和硬熔断**

在 `_AUDIT_CHANNEL_FLAG_KEYS` 添加：

```python
_AUDIT_CHANNEL_FLAG_KEYS["banned_words"] = "audit_channel_banned_words_enabled"
```

同步更新 `tests/test_audit_channel_flags.py:14, 62` 的默认通道开关预期字典以纳入 `"banned_words": True`，并补充 `audit_channel_banned_words_enabled="false"` 用例。

`audit_pipeline.py` 里有两处都叫 Stage 2.5。528 行的「文本提取与结构化」（DOCX/PDF 解析、HTML、章节）在零 LLM 下必须执行。两条流水线（`audit_pipeline.py` 638/681 行与 `extraction_pipeline.py` 268/285 行）均须区分 Stage 2.5 与 Stage 3 门禁：
- Stage 2.5 LLM 结构化提取仅在 `llm_extraction_enabled = bool(settings.LLM_API_KEY and not settings.SERVER_ZERO_LLM_MODE)` 为真时执行；
- Stage 3 `ExtractionDispatcher.dispatch` 改为 `if not settings.SERVER_ZERO_LLM_MODE:`（内部传入 `llm_for_extraction = get_audit_client() if llm_extraction_enabled else None`），确保零 LLM 模式彻底跳过 Stage 3，同时不破坏标准模式（`SERVER_ZERO_LLM_MODE=False` 且 `LLM_API_KEY=""`）既有的纯规则启发式路径。

614 行赋值必须在现有键上增加 `"sections"`，不能换成只含 `sections` 的新字典。`audit_only=True` 能否跳过重解析取决于这个键（360–362 行）。通道 B 条件必须同时包含：

```python
channel_b_enabled = bool(
    not settings.SERVER_ZERO_LLM_MODE and channel_flags["b"] and extracted_data
)
```

`text_auditor.py:153` 同步增加 `and not settings.SERVER_ZERO_LLM_MODE`；通道 C 增加 `or settings.SERVER_ZERO_LLM_MODE` 的早退；通道 L 保持**单行写法**（维持 `tests/test_audit_channel_flags.py:91` 子串断言兼容），把 Stage 4 进度跳变分支（`audit_pipeline.py:857`）从 `if not channel_flags["l"]:` 改为 `if not effective_llm_review:`，并同步删除 `audit_pipeline.py:899-900` 的 `if channel_flags["l"]: update_task_progress(..., extra={"skipped": True})`（避免在 `channel_flags["l"]=True` 且零 LLM 或 `llm_review=False` 时重复写两次 `skipped=True`）：

```python
effective_llm_review = channel_flags["l"] and llm_review and not settings.SERVER_ZERO_LLM_MODE
```

614 行现有赋值保留 `document_tree`、`total_chars`、`total_sections`、`source_format` 与模板字段，只追加：

```python
"sections": [section.model_dump() for section in structured.sections],
```

删除 632 行重复 `_cached_sections_dict/_get_sections_dict` 定义，统一使用 368 行版本。

**关键作用域与单次快照约束**：`executed_scopes` 与 `snapshot` 必须在定义 `_run_numeric_subtask` / `_run_text_subtask` 与 `asyncio.gather` **之前**初始化和按需加载（保持外层变量名为 `snapshot` 及 `run_text_audit(..., snapshot=snapshot)` 调用形式，同时维持 `tests/test_text_auditor_snapshot.py:279` `assert "snapshot=snapshot" in source` 与 `tests/test_text_audit_integration.py:341-349` 单次 `get_snapshot(` 两项源码级回归锁）：

```python
executed_scopes = {"u": False, "b": False, "banned_words": False, "c": False}
snapshot = None
if channel_flags["banned_words"] or (
    channel_flags["c"] and settings.LLM_API_KEY and not settings.SERVER_ZERO_LLM_MODE
):
    rt = normalize_report_type(getattr(report, "report_type", None), strict=False)
    snapshot = get_snapshot(rt)
```

`_run_text_subtask` 直接复用该 `snapshot`（删除内层重复 `get_snapshot`）；`asyncio.gather` 后、聚合前执行一次确定性禁用词扫描并包 `try/except` 软失败，绝不把 `executed_scopes` 在 `gather` 后重设：

```python
if channel_flags["banned_words"] and snapshot is not None:
    try:
        issue_candidates.extend(run_banned_word_scan(
            sections_dict_for_audit, banned_words=snapshot.banned_words
        ))
        executed_scopes["banned_words"] = True
    except Exception as e:
        logger.error(f"[Pipeline] 禁用词扫描异常（不阻塞）: {e}", exc_info=True)
```

U/B/C 只在调用成功返回后将 `executed_scopes` 相应键设 `True`（禁止在 `gather` 后重新初始化）。其中通道 U 判据明确为 `if channel_u is not None: executed_scopes["u"] = True`（不得写成 `isinstance(channel_u, ChannelUResult)`）。`run_channel_u` 返回 `None`（非 DOCX）或抛异常都不算 U 已执行；通道 B/C 的异常软失败同样不能误标。`_build_highlight_pos()` 必须合并独立扫描器已经写入的 quote/offset，不能在重建时丢失：

```python
if not candidate.node_id and not candidate.recon_detail and not candidate.highlight_pos:
    return None
pos = dict(candidate.highlight_pos or {})
if candidate.node_id:
    pos.setdefault("type", "table" if candidate.node_id.startswith("table_") else "text")
    pos.setdefault("nodeId", candidate.node_id)
elif candidate.recon_detail:
    pos.setdefault("type", "recon")
    pos.setdefault("nodeId", "")
if candidate.recon_detail:
    pos["recon"] = candidate.recon_detail
return pos or None
```

`class ZeroLlmModeEnabled(RuntimeError): pass`（**明确不得继承 `LLMClientError`**，否则会被 `LLMClient.chat_json():207` 捕获并触发非 503 自动重试）。在三个 LLM client 工厂入口（`get_audit_client`、`get_chat_client`、`get_llm_client`）**以及** `LLMClient.chat()`、`LLMClient.chat_stream()` 方法入口顶部（进入 `try:` 与熔断器前）统一调用：

```python
def assert_llm_mode_allowed() -> None:
    if settings.SERVER_ZERO_LLM_MODE:
        raise ZeroLlmModeEnabled(
            "服务端已切换为纯规则模式，文字与智能对话审核请通过 HuaAnWork 平台执行"
        )
```

`ZeroLlmModeEnabled` 的 `@app.exception_handler(ZeroLlmModeEnabled)` 统一返回 HTTP 503 顶层 JSON：

```python
{
    "code": "ZERO_LLM_MODE_ENABLED",
    "message": "服务端已切换为纯规则模式，文字与智能对话审核请通过 HuaAnWork 平台执行",
}
```

以下路由与钩子入口均须显式前置守卫（直接调 `assert_llm_mode_allowed()` 交由同一异常处理器返回 503，确保与 `response_model` 和既有 `LLM_API_KEY` 判空不冲突）：
- `robot_chat`（`routers/robot.py:178`）：在创建 SSE 生成器前调用 `assert_llm_mode_allowed()`（显式裁定：因 SSE 流启动后无法回退 HTTP 503，此处统一熔断会一并阻断确定性的「报告问题统计」子分支，符合规格 §3.1 对 `/api/robot/chat` 整体返回 503 的契约）；
- `channel_l.create_run`（`routers/channel_l.py:389`）：在权限与写 queued 台账前调用 `assert_llm_mode_allowed()`；
- `memory.propose_chat`（`routers/memory.py:52`）：在进 `propose_from_chat()` 空会话早退前调用 `assert_llm_mode_allowed()`；
- `reports.extract_report_data`（`routers/reports.py:631`）：在 `if not settings.LLM_API_KEY:` 判断**之前**调用 `assert_llm_mode_allowed()`；
- `admin.reset_llm_circuit`（`routers/admin.py:225`）：在 `await reset_llm_clients()` **之前**前置调用 `assert_llm_mode_allowed()`，避免零 LLM 下产生重置连接池半副作用后再因 `get_chat_client()` 抛 503；
- `routers/issues.py:272` 与 `memory_service.propose_from_issue()` 入口：当 `settings.SERVER_ZERO_LLM_MODE` 为真时直接跳过 / `return`，不创建后台记忆提炼任务也不调用 LLM。

`/api/health` 增加：

```python
llm_mode = "zero_llm" if settings.SERVER_ZERO_LLM_MODE else "standard"
```

- [ ] **Step 4: 跑绿零 LLM 与开关回归**

Run: `pytest tests/test_phase1a_zero_llm_pipeline.py tests/test_phase1a_zero_llm_endpoints.py tests/test_audit_channel_flags.py tests/test_text_audit_integration.py tests/test_text_auditor_snapshot.py tests/test_phase1a_banned_words.py -q`
Expected: PASS；`audit_channel_banned_words_enabled=false` 时扫描次数为 0，通道 C 开关不改变禁用词执行，标准模式同一命中只出现一条 `banned_word`，`test_text_audit_integration.py` 快照单次加载回归与 `test_text_auditor_snapshot.py:279` 均通过。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/extraction_pipeline.py backend/app/services/audit_pipeline.py backend/app/services/text_auditor.py backend/app/services/memory_service.py backend/app/core/llm_client.py backend/app/routers/robot.py backend/app/routers/channel_l.py backend/app/routers/memory.py backend/app/routers/issues.py backend/app/routers/reports.py backend/app/routers/admin.py backend/app/main.py backend/tests/test_phase1a_zero_llm_pipeline.py backend/tests/test_phase1a_zero_llm_endpoints.py backend/tests/test_audit_channel_flags.py
git commit -m "feat: enforce deterministic zero llm pipeline"
```

## Task 4: Scoped Diff 与来源隔离聚合

**Files:**
- Modify: `backend/app/services/result_aggregator.py:21-122`
- Modify: `backend/app/services/audit_pipeline.py:946-947`
- Test: `backend/tests/test_phase1a_scoped_diff.py`, `backend/tests/test_persist_pipeline_issues.py`, `backend/tests/test_channel_u_stale_elimination.py`

**Interfaces:**
- Consumes: Task 3 `executed_scopes`。
- Produces: `persist_pipeline_issues(..., executed_scopes: dict[str, bool] | None = None)`；来源隔离 merge key；`banned_word` 纳入 `_PIPELINE_OWNED_SOURCES`，外部来源永不删除。

- [ ] **Step 1: 写完整存量保护红测**

```python
# backend/tests/test_phase1a_scoped_diff.py
from app.services.result_aggregator import persist_pipeline_issues
from tests.conftest import seed_fund, seed_issue, seed_report


def test_zero_llm_scoped_diff_preserves_skipped_channels_and_splits_legacy_banned(db):
    report = seed_report(db, seed_fund(db))
    legacy_text = seed_issue(db, report, issue_source="ai_audit", title="文字表述不当", description="普通 LLM 问题", status="待处理")
    legacy_banned = seed_issue(db, report, issue_source="ai_audit", title="禁用词：保本", description="命中禁用词「保本」：旧扫描", status="待处理")
    channel_b = seed_issue(db, report, issue_source="data_validator", title="DB 跨期校验失败", description="旧通道 B", status="待处理")
    external = seed_issue(db, report, issue_source="huaanwork_compliance", title="禁用词：保本", description="命中禁用词「保本」：旧扫描", status="已确认")

    persist_pipeline_issues(
        db, report.id,
        [{
            "issue_source": "banned_word", "element_type": "text", "section": "sec_1",
            "title": "禁用词：保本", "severity": "danger",
            "description": "命中禁用词「保本」：旧扫描", "status": "待处理",
        }],
        mode="diff", executed_scopes={"u": False, "b": False, "banned_words": True, "c": False},
    )
    db.flush()
    assert legacy_text.status == "待处理"
    assert legacy_banned.status == "已消除"
    assert channel_b.status == "待处理"
    assert external.status == "已确认"
    assert external.issue_source == "huaanwork_compliance"
    rows = db.query(type(legacy_banned)).filter_by(report_id=report.id, issue_source="banned_word").all()
    assert len(rows) == 1
    assert rows[0].id != legacy_banned.id
```

另加 `mode="replace"` 测试：`rule_admin` 重跑只重建自有来源（含 `rule` 与 `banned_word`），已确认 `huaanwork_*` 保持。显式 scopes 下待处理 `rule` 行保持「待处理」。`executed_scopes=None` 时 NULL 来源与外来来源的既有保护不变，但同形外来行不再与新 `ai_audit` 合并，见下面的测试改写。

再写一条走 `run_audit_pipeline` 的留存测试，不能只调 `persist_pipeline_issues`。复用 Task 3 的双标题 DOCX 夹具与 U/B stub（正文需 ≥ 50 字且含命中禁用词如「保本」，配置或 mock `get_snapshot` 返回含 `保本` 的 `banned_words`，并将 `text_audit_config_service.SessionLocal` 重定向为 `tests.conftest._TestingSessionLocal`），在报告上预置规格 §6 #1 的三行：待处理非禁用词 `ai_audit`、待处理旧禁用词形态 `ai_audit`、待处理且标题不含 U 标记的通道 B `data_validator`，并保留旧 `extracted_data`。`audit_only=True` 与 `False` 各跑一次。`audit_only=True` 同样要先有 `sections` 与 `"source_format": "docx"`，否则重解析会换掉 `parsed_structure`；`audit_only=False` 则先置 `parsed_structure=None`。同时预置一条「已确认」的 `data_validator` 和一条「已确认」的非禁用词 `ai_audit`。断言：旧禁用词变为「已消除」且新增一条 `banned_word`；待处理的非禁用词 `ai_audit` 与通道 B 行仍为「待处理」；两条「已确认」行状态不变；通道 B stub 调用次数为 0。

- [ ] **Step 2: 确认旧聚合误消除/误合并**

Run: `pytest tests/test_phase1a_scoped_diff.py tests/test_persist_pipeline_issues.py -q`
Expected: FAIL，旧实现跨来源合并并消除跳过通道行。

- [ ] **Step 3: 实现来源复合键与收窄消除**

常量改为：

```python
_PIPELINE_OWNED_SOURCES = ("ai_audit", "data_validator", "rule", "banned_word")
```

`existing_map` 和 `new_keys` 使用同一把键。`issue_source` 缺失时保留 `None`，不要默认成 `ai_audit`：

```python
def merge_key(issue):
    return (
        issue.get("issue_source"),
        issue.get("section") or "",
        issue.get("title") or "",
        issue.get("severity") or "warning",
        issue.get("description") or "",
    )
```

ORM 行转成含 `issue_source` 的同一组字段，不跨来源匹配。消除条件：

```python
def is_legacy_banned(row):
    return (
        row.issue_source == "ai_audit"
        and (row.title or "").startswith("禁用词：")
        and (row.description or "").startswith("命中禁用词「")
    )

def in_executed_scope(row, scopes):
    if scopes is None:
        return row.issue_source in _PIPELINE_OWNED_SOURCES
    if row.issue_source == "banned_word" or is_legacy_banned(row):
        return bool(scopes.get("banned_words"))
    if row.issue_source == "ai_audit":
        return bool(scopes.get("c"))
    if row.issue_source == "data_validator":
        from app.services.channel_u_service import _CHANNEL_U_TITLE_MARKERS
        is_u = any(marker in (row.title or "") for marker in _CHANNEL_U_TITLE_MARKERS)
        return bool(scopes.get("u") if is_u else scopes.get("b"))
    return False
```

消除循环**遍历完整 `existing_issues` 列表**（而不是 `existing_map.items()`，避免历史库同键重复待处理行漏网），只消除待处理、`in_executed_scope` 为真、且 `merge_key` 不在 `new_keys` 的行。旧禁用词没有「无视 `new_keys`」的例外。延迟导入 U 常量，避免顶层加载 `fund_extractor`。主管线传入 Task 3 的 `executed_scopes`。

同步改写 `test_merge_hit_on_foreign_issue_preserves_provenance`：同形 `channel_l` 与新 `ai_audit` 并存，外来行的 `issue_source` 与 `highlight_pos` 不变，`len(rows) == 2`。`test_null_issue_source_survives_diff_and_replace` 保持原断言。

- [ ] **Step 4: 跑绿聚合回归**

Run: `pytest tests/test_phase1a_scoped_diff.py tests/test_persist_pipeline_issues.py tests/test_channel_u_stale_elimination.py tests/test_phase1a_zero_llm_pipeline.py -q`
Expected: PASS。直接调用 `persist_pipeline_issues` 与 `run_audit_pipeline` 两条留存测试都通过：旧非禁用词 `ai_audit` 与通道 B 保持待处理，外来行不被同形自有来源覆盖，显式 scopes 下 `rule` 仍待处理，NULL 来源在 diff 与 replace 后仍在。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/result_aggregator.py backend/app/services/audit_pipeline.py backend/tests/test_phase1a_scoped_diff.py backend/tests/test_persist_pipeline_issues.py backend/tests/test_channel_u_stale_elimination.py
git commit -m "fix: scope pipeline issue elimination by channel"
```

## Task 5: 外部 Quote Gate 七类拒绝与偏移降级

**Files:**
- Modify: `backend/app/services/text_quote_gate.py:1-90`
- Test: `backend/tests/test_phase1a_quote_gate.py`, `backend/tests/test_text_quote_gate.py`

**Interfaces:**
- Consumes: Task 2 `normalize_with_map()`、既有 `normalize_quote_text()`。
- Produces: `QuoteValidationResult`、`QUOTE_REJECT_REASONS`、`validate_external_issue_quote(section_full_text, quote, *, original=None, require_original=False)`；旧 `quote_gate` 不变。

- [ ] **Step 1: 写七原因与 Unicode 降级参数化红测**

```python
# backend/tests/test_phase1a_quote_gate.py
import pytest
from app.services.text_quote_gate import validate_external_issue_quote

TEXT = "第一段：本基金力争稳健收益。\n第二段：过往业绩不预示未来表现。"

@pytest.mark.parametrize("section,quote,original,required,reason", [
    (None, "本基金力争稳健收益", None, False, "section_not_found"),
    (TEXT, "太短", None, False, "quote_too_short"),
    (TEXT, "本基金保证绝对收益", None, False, "dropped_quote_mismatch"),
    (TEXT, "本基金力争稳健收益", None, True, "original_missing"),
    (TEXT, "本基金力争稳健收益", "绝对收益", False, "original_not_in_quote"),
])
def test_external_quote_reject_reasons(section, quote, original, required, reason):
    result = validate_external_issue_quote(section, quote, original=original, require_original=required)
    assert result.ok is False
    assert result.reason == reason


def test_external_quote_maps_newline_to_concrete_offsets():
    result = validate_external_issue_quote(
        TEXT, "第一段：本基金力争稳健收益。 第二段：过往业绩", original="稳健收益",
    )
    assert result.ok is True
    assert result.start_offset == 0
    assert TEXT[result.start_offset:result.end_offset] == "第一段：本基金力争稳健收益。\n第二段：过往业绩"


def test_offset_mapping_failure_degrades_without_rejection(monkeypatch):
    monkeypatch.setattr(
        "app.services.text_quote_gate.normalize_with_map",
        lambda text: ("x", []),
    )
    result = validate_external_issue_quote(TEXT, "本基金力争稳健收益")
    assert result.ok is True
    assert result.start_offset is None
    assert result.end_offset is None
```

`invalid_field` 与 `duplicate_in_batch` 在 Task 7 批次层产生；本任务在 `QUOTE_REJECT_REASONS` 冻结七值，并加集合精确断言，避免遗漏。

- [ ] **Step 2: 确认校验器不存在**

Run: `pytest tests/test_phase1a_quote_gate.py tests/test_text_quote_gate.py -q`
Expected: FAIL，新增函数不存在，旧 `quote_gate` 测试仍通过。

- [ ] **Step 3: 实现固定顺序校验与安全降级**

```python
QUOTE_REJECT_REASONS = frozenset({
    "invalid_field", "section_not_found", "quote_too_short", "dropped_quote_mismatch",
    "original_missing", "original_not_in_quote", "duplicate_in_batch",
})

@dataclass(frozen=True)
class QuoteValidationResult:
    ok: bool
    reason: str | None = None
    start_offset: int | None = None
    end_offset: int | None = None


def validate_external_issue_quote(section_full_text, quote, *, original=None, require_original=False):
    if section_full_text is None:
        return QuoteValidationResult(False, "section_not_found")
    if not isinstance(quote, str):
        return QuoteValidationResult(False, "invalid_field")
    if original is not None and not isinstance(original, str):
        return QuoteValidationResult(False, "invalid_field")
    normalized_quote = normalize_quote_text(quote)
    if len(normalized_quote) < QUOTE_MIN_CHARS:
        return QuoteValidationResult(False, "quote_too_short")
    if normalized_quote not in normalize_quote_text(section_full_text):
        return QuoteValidationResult(False, "dropped_quote_mismatch")
    if require_original and not (isinstance(original, str) and original.strip()):
        return QuoteValidationResult(False, "original_missing")
    if original and normalize_quote_text(original) not in normalized_quote:
        return QuoteValidationResult(False, "original_not_in_quote")
    try:
        normalized_section, char_map = normalize_with_map(section_full_text)
        start = normalized_section.find(normalized_quote)
        last = start + len(normalized_quote) - 1
        if start < 0 or len(char_map) != len(normalized_section) or last >= len(char_map):
            raise IndexError("invalid normalized offset")
        start_offset = char_map[start]
        end_offset = char_map[last] + 1
        if start_offset < 0 or end_offset <= start_offset or end_offset > len(section_full_text):
            raise IndexError("invalid normalized offset")
        return QuoteValidationResult(True, None, start_offset, end_offset)
    except (IndexError, TypeError, ValueError):
        return QuoteValidationResult(True)
```

不得把其它真实编程异常吞成降级；若极端 Unicode 组合字符需要更宽降级，只为该映射步骤加明确测试后处理，不包裹内容校验。`test_phase1a_quote_gate.py` 另补非字符串 `original` 返回 `invalid_field` 以及 `char_map` 长度与规范化文本错位时优雅降级（`ok=True`、偏移为 `None`）两项用例。

- [ ] **Step 4: 跑绿 Quote Gate 全部测试**

Run: `pytest tests/test_phase1a_quote_gate.py tests/test_text_quote_gate.py tests/test_text_banned_word_hits.py -q`
Expected: PASS，七枚举完整，偏移失败不拒单，旧函数签名和原因不变。

- [ ] **Step 5: 提交**

```bash
git add backend/app/services/text_quote_gate.py backend/tests/test_phase1a_quote_gate.py backend/tests/test_text_quote_gate.py
git commit -m "feat: add structured external quote validation"
```

## Task 6: Scoped API Key 双轨鉴权、管理路由与实时失效

**Files:**
- Create: `backend/app/schemas/api_key.py`, `backend/app/services/api_key_service.py`, `backend/app/services/integration_http.py`, `backend/app/services/integration_urls.py`, `backend/app/routers/api_keys.py`, `backend/app/routers/integration.py`
- Modify: `backend/app/core/security.py:18-97`, `backend/app/core/rate_limiter.py:46-85`, `backend/app/main.py:200-234`
- Test: `backend/tests/test_phase1a_api_keys.py`, `backend/tests/test_auth.py`

**Interfaces:**
- Consumes: Task 1 ORM、`limiter.hit()`、`ROLE_HIERARCHY`。
- Produces: `generate_api_key()`、`authenticate_api_key()`、`effective_scopes()`、`get_integration_user()`、`require_scope()`、`assert_force_rerun_allowed()`、`build_workbench_url()`；管理路由 `/api/admin/api-keys` 与受限自助 `/api/auth/api-keys`。

- [ ] **Step 1: 写真实认证链红测**

```python
# backend/tests/test_phase1a_api_keys.py
from datetime import datetime, timedelta, timezone
from app.services.api_key_service import generate_api_key, hash_api_key
from app.models.models import IntegrationApiKey
from tests.conftest import seed_user


def test_revocation_user_disable_and_scope_changes_take_effect_next_request(
    db, unauthenticated_client
):
    user = seed_user(db, username="scoped-reviewer", role="reviewer", allowed_fund_codes=None)
    raw, prefix, digest = generate_api_key()
    key = IntegrationApiKey(
        user_id=user.id, name="本机复核", key_prefix=prefix, key_hash=digest,
        scopes=["reports:read"], expires_at=datetime.now(timezone.utc) + timedelta(days=30),
        created_by=user.id,
    )
    db.add(key)
    db.commit()
    headers = {"Authorization": f"Bearer {raw}"}
    assert unauthenticated_client.get("/api/v1/integration/health", headers=headers).status_code == 403
    key.scopes = ["metrics:read", "reports:read"]
    db.commit()
    assert unauthenticated_client.get("/api/v1/integration/health", headers=headers).status_code == 200
    key.revoked_at = datetime.now(timezone.utc)
    db.commit()
    denied = unauthenticated_client.get("/api/v1/integration/health", headers=headers)
    assert denied.status_code == 401
    assert denied.json()["code"] == "INVALID_API_KEY"
```

本任务的 HTTP 用例只打已注册的 `GET /api/v1/integration/health`、`/api/admin/api-keys`、`/api/auth/api-keys` 与隔离负例路由：缺 Bearer 为 `401 NOT_AUTHENTICATED`；Key 无效、吊销、过期为 `401 INVALID_API_KEY`；Scope 不足为 `403 FORBIDDEN_SCOPE`；停用用户下一请求 `403 USER_INACTIVE`；**绑定 `admin` 且仅含 `metrics:read` 的 `haw_ak_` Key 调用 `/api/auth/me`、`/api/admin/api-keys`、`/api/reports/clear-all` 等非集成路由均返回 `401`**；两个 Key 各 60 次通过、第 61 次 429 且互不影响；`last_used_at` 300 秒内不更新、超过后更新；自助默认 403，开启后写回/记忆 Scope、空 `scopes`、`expires_in_days=None`/`True` 或超过 90 天均拒绝；管理端创建响应只在创建时含 `raw_key`，数据库只存 64 位 SHA-256，创建与吊销均写入 `audit_logs`（仅含 `key_prefix` 不含 `raw_key`），且创建时拒绝超出目标用户当前 `ROLE_HIERARCHY` 的 Scope、非法 `user_id`/`key_id` UUID 返回 422、传入 `expires_in_days=True` 被拒绝。注意：`rate_limiter.py:48` 在 `hit()` 内懒导入 `from .redis_client import get_redis`（无模块级 `rate_limiter.get_redis`），`test_phase1a_api_keys.py` 及 `test_auth.py` 新增登录限流测试必须 monkeypatch `app.core.redis_client.get_redis`，防止 `AttributeError` 或在 Task 8 污染本地真实 Redis。

`memory:read`、`issues:write_external` 和 `FORBIDDEN_FUND` 不要打尚未存在的报告/记忆路由，否则 Step 4 得到的是 404。它们写成 `effective_scopes` / `require_scope` 与基金访问函数的直接单测：`fund_accountant` 可拥有四个 level-1 Scope；`auditor` / `fund_accountant` / `reviewer` 请求 `memory:read` 被拒绝；level-1 请求 `issues:write_external` 被拒绝；reviewer 可以；纯 JWT 的 Scope 裁定与 §1.1 一致。**集成报告路由上的 HTTP 级 `403 FORBIDDEN_FUND` 与实时白名单收缩验证随 `POST /api/v1/integration/reports/{report_id}/audit` 在 Task 7 闭环**（Phase 1b 再覆盖其余只读报告/记忆端点）。

本任务先在 `routers/integration.py` 放最小 `GET /v1/integration/health`。返回 `integration_ok({"llm_mode": "zero_llm" if settings.SERVER_ZERO_LLM_MODE else "standard"})`。Phase 1b 扩展这个 handler 的字段，禁止再注册第二条 health。

- [ ] **Step 2: 运行并确认 haw_ak_ 尚未被识别**

Run: `pytest tests/test_phase1a_api_keys.py tests/test_auth.py -q`
Expected: FAIL，API Key 被当 JWT 解码，管理路由与统一错误包络不存在。

- [ ] **Step 3: 实现 Key 服务、双轨依赖和管理路由**

`api_key_service.py` 固定：

```python
API_KEY_PREFIX = "haw_ak_"
ALL_SCOPES = frozenset({
    "metrics:read", "reports:audit", "reports:read", "evidence:read",
    "issues:write_external", "memory:read",
})
SELF_SERVICE_SCOPES = frozenset({
    "metrics:read", "reports:audit", "reports:read", "evidence:read",
})
SCOPE_MIN_LEVEL = {
    "metrics:read": 1, "reports:audit": 1, "reports:read": 1,
    "evidence:read": 1, "issues:write_external": 2, "memory:read": 3,
}


def generate_api_key() -> tuple[str, str, str]:
    raw_key = API_KEY_PREFIX + secrets.token_urlsafe(32)
    return raw_key, raw_key[:12], hash_api_key(raw_key)


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()
```

锁定 `authenticate_api_key` 检查顺序（与规格 §3.2 鉴权链路一致）：按 `key_hash` 查唯一行并用 `hmac.compare_digest(row.key_hash, digest)` 校验 → 检查 `revoked_at` 与 UTC `expires_at`（通过 `_aware_utc(row.expires_at)` 将 SQLite 剥离了 `tzinfo` 的 naive datetime 统一补齐为 `timezone.utc`，避免测试中触发 `TypeError`；未通过抛 `401 INVALID_API_KEY`）→ 检查关联 `user.is_active`（未通过抛 `403 USER_INACTIVE`）→ 全部通过后由 `get_integration_user` 挂载 `request.state.api_key`、执行限流与 300 秒节流 `last_used_at` 更新（不使用权限缓存）。`effective_scopes(user: User, api_key: IntegrationApiKey | None) -> set[str]` 在 `api_key_service.py` 导出并成为 Phase 1a 与 Phase 1b `mcp_tools.py` 的唯一权限交集实现。限流调用：

```python
limiter.hit(str(api_key.id), "integration", max_requests=60, window_seconds=60)
```

现有 Lua（`rate_limiter.py:35-41`）在桶已满时不写入，返回的 `ZCARD` 最大就是 `max_requests`。只把 Python 的 `count >= max_requests` 改成 `count > max_requests` 会恒为假，第 61 次及以后全部放行，登录 IP 与登录失败限额一起失效。超限分支要在不写入时返回 `max_requests + 1`，Python 再用 `count > max_requests` 拒绝。这样第 60 次写入并放行，第 61 次拒绝。现有 `>=` 会把刚填满桶的那一次也拒绝，实际只放行 `max_requests - 1` 次；改完后登录 IP 从 9 次变为 10 次、登录失败从 4 次变为 5 次，与参数字面值一致。补一条登录限流测试锁住新语义，不能只测集成桶。`last_used_at` 用单条条件 UPDATE，仅当实际命中更新行（`updated > 0`）时才 `db.commit()`：

```python
cutoff = datetime.now(timezone.utc) - timedelta(seconds=300)
updated = (
    db.query(IntegrationApiKey)
    .filter(
        IntegrationApiKey.id == api_key.id,
        or_(IntegrationApiKey.last_used_at.is_(None), IntegrationApiKey.last_used_at < cutoff),
    )
    .update({"last_used_at": now, "last_used_ip": client_ip}, synchronize_session=False)
)
if updated:
    db.commit()
```

**认证隔离设计**：`get_current_user()` 与 `get_current_user_optional()` 保持**纯 JWT 语义与原签名不变**（既不接受 `haw_ak_`，也不破坏既有路由与 `test_auth.py` / `conftest.py` 覆盖）。在 `security.py` 新增专供集成路由使用的 `integration_oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login", auto_error=False)` 与 `get_integration_user(request: Request, token: str | None = Depends(integration_oauth2_scheme), db: Session = Depends(get_db)) -> User`：
- 缺 Bearer Token 时直接抛出 `HTTPException(401, detail={"code": "NOT_AUTHENTICATED", "message": "缺少认证凭据"}, headers={"WWW-Authenticate": "Bearer"})`；
- `token.startswith("haw_ak_")` 时调用 `authenticate_api_key()` 并设置 `request.state.api_key = key_row`；
- 否则按 JWT 解码与查库并设置 `request.state.api_key = None`。
`require_scope(scope)` 依赖 `get_integration_user()`，并经 `getattr(request.state, "api_key", None)` 与 `effective_scopes(user, api_key)` 校验权限（既防 `haw_ak_` 越权调用非集成端点，又兼容测试中的依赖注入覆盖）。`assert_force_rerun_allowed()` 对 `force_rerun=True and ROLE_HIERARCHY[user.role] < 3` 抛 `403 FORCE_RERUN_FORBIDDEN`。

管理端仅 `admin`（走 `require_role("admin")`，即强制 JWT 认证，拒绝 `haw_ak_`）：`POST /api/admin/api-keys`、`GET /api/admin/api-keys`、`POST /api/admin/api-keys/{key_id}/revoke`。自助 `POST /api/auth/api-keys`（走 `get_current_user`，同样仅限 JWT）默认 `403 SELF_SERVICE_DISABLED`；开启后只允许非空且 `⊆ SELF_SERVICE_SCOPES`、本人、`expires_in_days` 为必填整数 `1..90`（拒绝 `None` / `bool` / `<=0` / `>90`）。Schema 与参数校验须显式补锁四项约束：
1. 路径参数 `key_id` 与请求体 `user_id` 使用 `uuid.UUID` 校验，防止非法 UUID 字符串在 PostgreSQL 触发 `DataError` 500；
2. 两个签发 Schema 的 `expires_in_days` 均须使用 `StrictInt` 或 `mode="before"` 校验拒绝 `isinstance(v, bool)`（因 Pydantic v2 普通 `int` 会把 JSON `true` 静默强转为 `1`）；
3. 管理端创建校验：非空且 `scopes ⊆ ALL_SCOPES`、目标 `user_id` 存在且 `is_active=True`、**且请求 `scopes` 均满足 `SCOPE_MIN_LEVEL[s] <= ROLE_HIERARCHY[target_user.role]`**（显式对齐规格 §3.2 最低关联角色约束，超出拒绝签发；运行时仍以 `effective_scopes(user, api_key)` 动态取交集应对后续角色降级）、缺省 `expires_in_days=90`、仅当显式传 `null` 时允许无过期时间、非空值限制 `1..365`；
4. 签发与吊销路由均须在 `db.commit()` **之前**调用 `log_action(..., target_type="api_key")`（`audit_logger.log_action` 只 `db.add` 不提交；仅记 `key_prefix` 与 `scopes`，绝不记录 `raw_key`）。

`integration_urls.py` 实现：

```python
from urllib.parse import urlparse


def build_workbench_url(report_id, issue_id=None):
    configured = settings.INTEGRATION_WEB_BASE_URL.strip().rstrip("/")
    if configured:
        parsed = urlparse(configured)
        if parsed.scheme not in ("http", "https") or not parsed.netloc:
            return None
    base = configured or ("http://localhost:5173" if settings.APP_DEBUG else None)
    if base is None:
        return None
    path = f"{base}/audit/{report_id}"
    return f"{path}?issueId={issue_id}" if issue_id is not None else path
```

- [ ] **Step 4: 跑绿认证与既有 JWT 回归**

Run: `pytest tests/test_phase1a_api_keys.py tests/test_auth.py -q`
Expected: PASS；原有 JWT 登录/刷新/角色测试不变，API Key 限流隔离和实时失效全部通过，生产空 URL 返回 `None`。

- [ ] **Step 5: 提交**

```bash
git add backend/app/schemas/api_key.py backend/app/services/api_key_service.py backend/app/services/integration_http.py backend/app/services/integration_urls.py backend/app/routers/api_keys.py backend/app/routers/integration.py backend/app/core/security.py backend/app/core/rate_limiter.py backend/app/main.py backend/tests/test_phase1a_api_keys.py backend/tests/test_auth.py
git commit -m "feat: add scoped integration api key authentication"
```

## Task 7: 外部回写引擎与集成重跑最小闭环

**Files:**
- Create: `backend/app/schemas/integration.py`, `backend/app/services/external_issue_writer.py`
- Modify: `backend/app/routers/integration.py`, `backend/app/routers/tasks.py:27-165`, `backend/app/services/audit_pipeline.py:340-355, 965-974`, `backend/app/services/extraction_pipeline.py:170-179, 320-335`
- Test: `backend/tests/test_phase1a_external_issue_writer.py`, `backend/tests/test_phase1a_integration_audit.py`

**Interfaces:**
- Consumes: Task 5 校验器、Task 6 Scope/URL/包络、现有 `require_report_access()`、`run_audit_pipeline()`。
- Produces: `write_external_issues(..., auto_commit=False)`、`ConcurrentWriteError`、端点 #11 和 #3（端点 #3 锁定 `task_id = str(session.id)`）；`app/services/audit_pipeline.py` 导出 `schedule_audit_pipeline(*, task_id: str, report_id: str, session_id: str, force_rerun: bool = False, rule_scope: str | None = None, llm_review: bool = True, audit_only: bool = False) -> asyncio.Task`；`init_task(task_id, *, report_id=None)` 写入并回填任务归属。

- [ ] **Step 1: 写并发、复活、人工保护与门禁红测**

```python
# backend/tests/test_phase1a_external_issue_writer.py
from datetime import datetime, timezone
from types import SimpleNamespace
import pytest
from tests.conftest import seed_fund, seed_issue, seed_report, seed_user
from app.schemas.integration import ExternalIssuesWriteRequest
from app.services.external_issue_writer import (
    ConcurrentWriteError, compute_external_dedupe_key, write_external_issues,
)


@pytest.fixture
def report(db):
    report = seed_report(db, seed_fund(db), report_type="年报")
    report.parsed_structure = {"sections": [{
        "id": "sec_1", "title": "管理人报告", "level": 1,
        "full_text": "本基金力争为投资者实现稳健收溢的目标，过往业绩不预示未来表现。",
    }]}
    db.commit()
    return report


@pytest.fixture
def reviewer(db):
    return seed_user(db, username="external-reviewer", role="reviewer", allowed_fund_codes=None)


@pytest.fixture
def request_payload():
    return ExternalIssuesWriteRequest(
        issue_source="huaanwork_typo", sync_mode="diff", scanned_section_ids=["sec_1"],
        agent_run_ref="team-test",
        issues=[{
            "external_key": "typo-sec1-001", "section_id": "sec_1", "severity": "warning",
            "category": "错别字", "title": "稳健收溢",
            "quote": "本基金力争为投资者实现稳健收溢的目标", "original": "收溢",
            "suggestion": "将收溢改为收益", "description": "收益误写为收溢", "confidence": 0.98,
        }],
    )


@pytest.fixture
def eliminated_issue(db, report, reviewer, request_payload):
    item = request_payload.issues[0]
    issue = seed_issue(
        db, report, issue_source="huaanwork_typo", title=item["title"],
        description="旧问题", status="已消除",
    )
    issue.section = "sec_1"
    issue.highlight_pos = {"externalKey": compute_external_dedupe_key(
        item["section_id"], item["quote"], item["title"], item["external_key"],
    )}
    issue.handler = reviewer.id
    issue.handled_at = datetime.now(timezone.utc)
    db.commit()
    return issue


@pytest.fixture(autouse=True)
def fake_redis_available(monkeypatch):
    fake = SimpleNamespace(set=lambda *args, **kwargs: "OK", eval=lambda *args, **kwargs: 1)
    monkeypatch.setattr("app.services.external_issue_writer.get_redis", lambda: fake)
    return fake


@pytest.fixture
def fake_redis_busy(monkeypatch):
    fake = SimpleNamespace(set=lambda *args, **kwargs: None)
    monkeypatch.setattr("app.services.external_issue_writer.get_redis", lambda: fake)
    return fake


def test_eliminated_external_issue_reopens_in_place_without_user_state_machine(
    db, report, reviewer, eliminated_issue, request_payload, monkeypatch
):
    monkeypatch.setattr(
        "app.routers.issues.validate_status_transition",
        lambda *args: (_ for _ in ()).throw(AssertionError("user state machine must not be called")),
    )
    result = write_external_issues(
        db, report=report, user=reviewer, api_key=None,
        req=request_payload, ip_address="127.0.0.1",
    )
    assert result.reopened == 1
    assert result.created == 0
    assert eliminated_issue.status == "待处理"
    assert eliminated_issue.handler is None
    assert eliminated_issue.handled_at is None
    assert eliminated_issue.highlight_pos["quote"] == request_payload.issues[0]["quote"]


def test_redis_lock_conflict_returns_domain_error(db, report, reviewer, request_payload, fake_redis_busy):
    with pytest.raises(ConcurrentWriteError):
        write_external_issues(
            db, report=report, user=reviewer, api_key=None,
            req=request_payload, ip_address="127.0.0.1",
        )
```

再覆盖：人工已处置行不改正文；待处理行更新；同批重复 `duplicate_in_batch`；缺失/错误类型/`confidence=true`/长度越界 `invalid_field`；新建行 `issues[].issue_id` 为有效 UUID（绝非 `"None"`）；原子 UPDATE 只含 `status == "待处理"`（注意 `synchronize_session=False` 后断言前先 `db.refresh(stale)`），且同批复活行不被随后原子消除；`AuditIssue.section_title` 按命中章节标题落库；Redis 不可用时走 DB 行锁；成功响应含 `reopened` 和绝对/空 `workbench_issue_url`（含 `preserved_handled` 项深链接）；审计日志只含 `key_prefix` 不含 raw Key。端点测试对 `auditor`、`fund_accountant`、`reviewer` 的 `force_rerun=true` 均断言 `403 FORCE_RERUN_FORBIDDEN`，对 level-1 `force_rerun=false` 放行，`rule_admin=true` 放行，报告已处于 `"审核中"` 且 `force_rerun=false` 返回 `409 AUDIT_IN_PROGRESS`，返回 `task_id == str(session.id)`，验证**收缩受限用户的 `allowed_fund_codes` 后下一请求即返回 `403 FORBIDDEN_FUND`**（闭环规格 §6 #3）；另测 `audit_pipeline` 在 Redis 不可用（`init_task` 抛异常）时必须回滚报告状态为 `"待审核"` 而非永久卡死 `"审核中"`。

- [ ] **Step 2: 运行并确认新引擎与门禁缺失**

Run: `pytest tests/test_phase1a_external_issue_writer.py tests/test_phase1a_integration_audit.py -q`
Expected: FAIL，外部回写模块不存在，集成重跑未按 level-1/3 分流。

- [ ] **Step 3: 实现 Schema、锁、Per-Source Diff 和重跑调度**

请求 envelope 用 Pydantic 校验 `issue_source/sync_mode/scanned_section_ids/agent_run_ref`；`issues` 保持 `list[dict[str, Any]]`，逐条进入 `validate_issue_fields()`，使字段缺失、类型或长度错误进入 `rejected[].reason="invalid_field"` 而非 FastAPI 全局 422。逐条校验规则（显式区分必填与可选，保证 `huaanwork_typo` 缺 `original` 落入 Quote Gate 的 `original_missing`）：
- **必填字段**：`section_id`（非空 `str`，≤100 字符）、`severity`（仅 `"danger" | "warning" | "info"`）、`title`（非空 `str`，≤500 字符）、`quote`（`str` 类型且 ≤5000 字符；缺失或非 `str` 判 `invalid_field`，空串或不足 8 字交由 Quote Gate 判 `quote_too_short`）、`description`（`str` 类型，≤10000 字符）；
- **可选字段**（允许字段缺失或显式传 JSON `null`）：`category`（`str | None`，≤50 字符）、`external_key`（`str | None`，≤128 字符）、`suggestion`（`str | None`，≤5000 字符）、`original`（`str | None`，≤2000 字符；`None` 或空串交 Quote Gate 决定）、`confidence`（`int | float | None` 且明确拒绝 `bool`，范围 `[0, 1]`）；
- 批次契约：单批 `issues` ≤ 500 条，`agent_run_ref` ≤ 128 字符，`sync_mode` 本阶段仅接受 `"diff"`。

```python
class ExternalIssuesWriteRequest(BaseModel):
    issue_source: Literal["huaanwork_compliance", "huaanwork_typo"]
    sync_mode: Literal["diff"] = "diff"
    scanned_section_ids: list[str] = Field(default_factory=list)
    agent_run_ref: str | None = Field(default=None, max_length=128)
    issues: list[dict[str, Any]] = Field(default_factory=list, max_length=500)


class ExternalIssuesWriteResult(BaseModel):
    created: int = 0
    updated: int = 0
    reopened: int = 0
    preserved_handled: int = 0
    eliminated: int = 0
    issues: list[dict[str, Any]] = Field(default_factory=list)
    rejected: list[dict[str, Any]] = Field(default_factory=list)
```

`BaseModel/Field/Any/Literal` 在 `schemas/integration.py` 顶部导入。锁与去重接口为：

```python
from app.routers.issues import VALID_STATUSES


class ConcurrentWriteError(Exception):
    pass


HUMAN_PRESERVED_STATUSES = frozenset(VALID_STATUSES).difference({"待处理", "已消除"})


def compute_external_dedupe_key(section_id, quote, title, external_key=None):
    cleaned = external_key.strip() if isinstance(external_key, str) else ""
    if cleaned:
        return cleaned
    raw = f"{section_id}|{normalize_quote_text(quote)}|{title}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]
```

写入器只 `from app.routers.issues import VALID_STATUSES`，不要把 `validate_status_transition` 导入成本地名字。复活测试继续 patch `app.routers.issues.validate_status_transition`；本地绑定不会被这个 patch 打到。

逐条回写前用章节 `full_text` 调用 Task 5 的校验器。只有 `issue_source == "huaanwork_typo"` 传 `require_original=True`。合规来源缺 `original` 仍可入库。七种 `rejected[].reason` 都不插入 `AuditIssue`。`section_id` 未命中 `parsed_structure["sections"]` 为 `section_not_found`。同批 `dedupe_key` 先到先得，重复项为 `duplicate_in_batch`。

`write_external_issues(..., auto_commit: bool = False)` 用 `uuid4().hex` 作 token，锁键严格为：

```python
lock_key = f"lock:integration:ext_issues:{report.id}:{req.issue_source}"
acquired = redis.set(lock_key, token, nx=True, ex=30)
```

`if not acquired: raise ConcurrentWriteError(...)` 必须位于 Redis 异常捕获的 `else:` 分支或捕获块之外（绝不允许将 `ConcurrentWriteError` 放进 Redis 降级 `try/except` 块内被吞掉）；仅 `get_redis()` / `redis.set()` 网络或连接失败时记录脱敏 warning 并继续 DB 行锁。释放只用 compare-token-and-delete Lua，不能直接 `delete()`。**事务与锁边界**：Router 传 `auto_commit=True`（Phase 1b `mcp_tools.py` 调用 `write_external_issues()` 时同样必须传 `auto_commit=True`），由 `write_external_issues` 在 Redis 锁 `try/finally` 内按「写入/更新 + `db.flush()` → `log_action(...)` → `if auto_commit: db.commit()`」（异常时 `db.rollback()`）顺序完成后再释放 Redis 锁，消除解锁后到提交前的并发窗口与审计日志丢写风险。进入事务后仅在非 SQLite 方言执行行锁（`if db.get_bind().dialect.name != "sqlite": db.query(Report.id).filter(Report.id == report.id).with_for_update().first()`），禁止吞掉 PostgreSQL `OperationalError`。

批次先校验、算 dedupe，重复先到先得；查询仅限当前 `report_id + issue_source`，以 `highlight_pos.externalKey` 优先、`dedupeKey`/重算键兜底。实现五项防错约束：
1. **新建行显式 UUID**：新建 `AuditIssue` 时显式传 `id=uuid.uuid4()`，并在构造 `issues[]` / `workbench_issue_url` 返回前执行 `db.flush()`，避免 ORM `default` 未 flush 前 `issue.id` 为 `None` 导致响应出现 `"issue_id": "None"`；
2. **字段同步与历史状态兜底**：按 §1.3 更新或插入（同时更新 `section`、`title`、`section_title`、`severity`、`description`、`ai_suggestion`、`highlight_pos`，不重复追加末尾 `原文引用`）；状态分支写成 `if existing.status == "待处理": ... elif existing.status == "已消除": ... else:`，使 `HUMAN_PRESERVED_STATUSES` 与历史遗留的 `"已处理"` 状态均 fail-safe 保护不改正文与状态；
3. **防复活行被同批消除**：`matched_existing_ids` 必须收录本次命中的全部既有行 ID（涵盖 `updated`、`reopened` 与 `preserved_handled`）；`sync_mode="diff" and scanned_section_ids` 时仅收集本次已扫描章节内 `AuditIssue.id.notin_(matched_existing_ids)` 且 `status == "待处理"` 的旧行进入 `stale_ids`，防止刚复活成 `"待处理"` 的行立刻被随后的原子 UPDATE 重新打回 `"已消除"`；
4. 仅在 `stale_ids` 非空时执行原子消除：

```python
if stale_ids:
    eliminated = db.query(AuditIssue).filter(
        AuditIssue.id.in_(stale_ids),
        AuditIssue.status == "待处理",
    ).update({"status": "已消除"}, synchronize_session=False)
```

5. 审计动作固定 `write_external_issues`，`target_type="report"`，`new_value` 记录 `key_prefix/issue_source/created/updated/reopened/preserved_handled/eliminated`。响应结果字段为 `created/updated/reopened/preserved_handled/eliminated/issues/rejected`；`issues[]` 涵盖本次 `created`、`updated`、`reopened` 与 `preserved_handled` 的条目（每项 `{index, issue_id, external_key, action, workbench_issue_url}`，让复核员也能拿到既有已确认问题的绝对深链接），`rejected[]` 每项为 `{index, external_key, reason, message}`。锁冲突返回：

```python
integration_error(409, "CONCURRENT_WRITE", "相同报告与来源正在回写，请稍后重试")
```

重跑端点 #3（`POST /api/v1/integration/reports/{report_id}/audit`，`body: IntegrationAuditRequest | None = None`，默认 `force_rerun=False`）：
- 延续 `reports.py:587-588` 冲突保护：当 `r.status == "审核中" and not force_rerun` 时返回 `409 AUDIT_IN_PROGRESS`；
- 先调用 `assert_force_rerun_allowed()` 与 `require_report_access()`，创建 `AuditSession` 并以 **`task_id = str(session.id)`** 绑定同一主键（对齐 `tasks.py:105` 与 Phase 1b Task 1 的 `AuditSession` 降级查询），置 `r.status = "审核中"` 并写 `log_action(..., action="trigger_audit", target_type="report", new_value={"key_prefix": ..., "force_rerun": ...})` 后 `db.commit()`；
- `init_task(task_id, *, report_id=None)` 在既有条目缺少 `report_id` 时补全该字段（并在 `audit_pipeline.py` 与 `extraction_pipeline.py` 传入 `report_id=str(report_id)`）；路由内以 best-effort `try/except` 调 `init_task(task_id, report_id=str(report.id))`，避免 Redis 临时不可用时在已置 `"审核中"` 后返回 500 导致报告卡死；
- 修复 `audit_pipeline.py:340-355, 965-974` 与 `extraction_pipeline.py:170-179, 320-335` 的 Redis 故障卡死漏口：先设 `db = None`，将 `init_task(...)`、`update_scan_log_stage(...)` 与 `db = SessionLocal()` 全部移入 `try:` 内；`except Exception:` 中先 `if db is not None: db.rollback()`，将 `fail_task(task_id, str(e))` 包入独立 `try/except`（仅记 warning），再执行 `_rollback_report_status()`（`extraction_pipeline` 回滚 `"待提取"`），`finally:` 中 `if db is not None: db.close()`；同样把 `db.commit()` 之后的 `complete_task(...)` 包成 best-effort `try/except`，确保无论 Redis 是否存活都不将报告卡死在 `"审核中"`；
- 在 **`app/services/audit_pipeline.py`** 定义并导出 `schedule_audit_pipeline(*, task_id: str, report_id: str, session_id: str, force_rerun: bool = False, rule_scope: str | None = None, llm_review: bool = True, audit_only: bool = False) -> asyncio.Task`（供本阶段 `routers/integration.py` 与 Phase 1b `integration_service.py` / `mcp_tools.py` 共用），维护模块级 `_BACKGROUND_TASKS: set[asyncio.Task]`（`add_done_callback(_BACKGROUND_TASKS.discard)`）防 GC 回收，不在 `BackgroundTasks` 中同步等待完整流水线；coroutine wrapper 内捕获异常时以 best-effort `try/except` 调 `fail_task`，并兜底检查确保报告不残留在 `"审核中"`。端点返回 `integration_ok({"report_id": str(report.id), "task_id": task_id, "state": "审核中"})`。测试通过 `monkeypatch.setattr(audit_pipeline, "schedule_audit_pipeline", ...)`（路由经模块属性调用 `audit_pipeline.schedule_audit_pipeline(...)`）确认响应先于审核完成返回。

- [ ] **Step 4: 跑绿回写与重跑闭环**

Run: `pytest tests/test_phase1a_external_issue_writer.py tests/test_phase1a_integration_audit.py tests/test_phase1a_quote_gate.py tests/test_phase1a_api_keys.py tests/test_persist_pipeline_issues.py -q`
Expected: PASS，七类拒绝均不入库；并发 409；复活不新增行；`force_rerun` 403/放行矩阵与 replace/diff 保护全部通过。

- [ ] **Step 5: 提交**

```bash
git add backend/app/schemas/integration.py backend/app/services/external_issue_writer.py backend/app/routers/integration.py backend/app/routers/tasks.py backend/app/services/audit_pipeline.py backend/app/services/extraction_pipeline.py backend/tests/test_phase1a_external_issue_writer.py backend/tests/test_phase1a_integration_audit.py
git commit -m "feat: add guarded external issue writeback"
```

## Task 8: Phase 1a 全量验证、迁移回滚与 50 页基线

**Files:**
- Create: `backend/scripts/verify_zero_llm_baseline.py`
- Create: `docs/evidence/fund-report-phase1a.md`
- Modify: `backend/.env.example`

**Interfaces:**
- Consumes: Task 1–7 全部公开行为。
- Produces: 可复核的命令、退出码、迁移回滚、零外发和耗时证据；不伪造性能结论。

- [ ] **Step 1: 写真实 PG/Redis 基线脚本与环境模板**

```python
# backend/scripts/verify_zero_llm_baseline.py
import argparse
import asyncio
import json
import sys
import time
import uuid
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from docx import Document
from app.core.config import settings
from app.core.database import SessionLocal
from app.core.file_safety import register_allowed_dir
from app.models.models import AuditIssue, AuditSession, Fund, Report, User
from app.services.audit_pipeline import run_audit_pipeline
from app.services.ufa.fund_extractor_bridge import ensure_fund_extractor_path
from app.services.ufa.rules_manager import get_ufa_rules_manager


def build_fifty_page_docx(path: Path) -> None:
    document = Document()
    for page in range(50):
        document.add_heading(f"第 {page + 1} 节 管理人报告", level=1)
        text = (
            "本基金保证稳健收益，过往业绩不预示未来表现。"
            if page == 0
            else "本基金力争稳健收益，过往业绩不预示未来表现。"
        )
        document.add_paragraph(text * 12)
        table = document.add_table(rows=2, cols=2)
        table.rows[0].cells[0].text = "项目"
        table.rows[0].cells[1].text = "本期金额"
        table.rows[1].cells[0].text = "基金资产净值"
        table.rows[1].cells[1].text = "1000000.00"
        if page < 49:
            document.add_page_break()
    document.save(path)


async def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--docx", type=Path, required=True)
    parser.add_argument("--fund-code", required=False, default=None)
    parser.add_argument("--generate", action="store_true")
    args = parser.parse_args()
    if not settings.SERVER_ZERO_LLM_MODE or settings.LLM_API_KEY or settings.LLM_CHAT_API_KEY:
        raise RuntimeError("必须先设置 SERVER_ZERO_LLM_MODE=true 并清空两个 LLM Key")

    ensure_fund_extractor_path()
    ufa_manager = get_ufa_rules_manager()
    ufa_manager.load_at_startup(fail_fast=False)
    ufa_status = ufa_manager.status()

    docx = args.docx.resolve()
    docx.parent.mkdir(parents=True, exist_ok=True)
    if args.generate:
        build_fifty_page_docx(docx)
    if not docx.is_file():
        raise FileNotFoundError(docx)
    register_allowed_dir(docx.parent)

    db = SessionLocal()
    try:
        fund = (
            db.query(Fund).filter(Fund.code == args.fund_code).one()
            if args.fund_code
            else db.query(Fund).order_by(Fund.code.asc()).first()
        )
        if fund is None:
            raise RuntimeError("本地测试库缺少 Fund 记录")
        operator = db.query(User).filter(User.role == "admin", User.is_active.is_(True)).first()
        if operator is None:
            raise RuntimeError("本地测试库缺少启用的 admin 用户")
        report = Report(
            id=uuid.uuid4(), fund_id=fund.id, report_type="年报",
            period_end=date(2026, 12, 31), status="审核中", file_url=str(docx),
        )
        session = AuditSession(
            id=uuid.uuid4(), report_id=report.id, operator=operator.id,
        )
        db.add_all([report, session])
        db.commit()
        started = time.perf_counter()
        await run_audit_pipeline(
            task_id=str(session.id), report_id=str(report.id),
            session_id=str(session.id), audit_only=False,
        )
        elapsed = time.perf_counter() - started
        db.refresh(report)
        issues_found = db.query(AuditIssue).filter(AuditIssue.report_id == report.id).count()
        result = {
            "report_id": str(report.id), "seconds": round(elapsed, 3),
            "status": report.status, "issues_found": issues_found,
            "sections": len((report.parsed_structure or {}).get("sections", [])),
            "rules_loaded": ufa_status.get("loaded", False),
            "warnings": ufa_status.get("warnings", []),
            "reconciliation_current": ufa_status.get("reconciliation_current", 0),
            "reconciliation_cross": ufa_status.get("reconciliation_cross", 0),
            "llm_mode": "zero_llm",
        }
        print(json.dumps(result, ensure_ascii=False))
        return 0 if (
            report.status == "待复核"
            and result["sections"] > 0
            and result["rules_loaded"]
            and not result["warnings"]
            and elapsed < 30
        ) else 1
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
```

脚本使用真实 `SessionLocal`、由 `get_ufa_rules_manager().load_at_startup()` 加载的真实 DB UFA 规则与真实 `run_audit_pipeline`（若本地测试库未种入任何 UFA 规则，在证据中如实注明），不得 mock 解析、通道 U 或禁用词；只在隔离的本地测试库新建一份基线报告并打印其 ID，不删除既有数据。`.env.example` 仅添加：

```dotenv
SERVER_ZERO_LLM_MODE=false
INTEGRATION_WEB_BASE_URL=
ALLOW_SELF_SERVICE_API_KEYS=false
```

- [ ] **Step 2: 启动本地依赖并运行真实迁移往返**

```bash
docker start audit-postgres audit-redis
cd backend
alembic upgrade head
alembic downgrade -1
alembic upgrade head
alembic heads
```

Expected: 每条退出码 0；最终仅 `f4a1c2e8b901 (head)`；降级只删除 `integration_api_keys`，既有报告与问题表行数不变。Docker 不可用时不得把 SQLite 模型测试写成迁移通过，证据中如实标 `BLOCKED` 并保留后续人工执行命令。

- [ ] **Step 3: 运行基线和全量回归**

```bash
SERVER_ZERO_LLM_MODE=true LLM_API_KEY="" LLM_CHAT_API_KEY="" \
  python scripts/verify_zero_llm_baseline.py --docx "$HOME/.audit-uploads/baseline-50.docx" --fund-code 000312 --generate
pytest --tb=short -q
pytest -k "not test_reports_router_line_count_reduced" --tb=short -q
```

Expected: 基线输出 JSON，`status="待复核"`、`sections>0`、`rules_loaded=true`、`warnings=[]`、`seconds<30.0` 且退出码 0（按本地库实际存在的基金代码传入 `--fund-code`，或省略以选取首只基金）。若不达 30 秒，保留实测值并先优化确定性热点，不放宽断言。全量 `pytest --tb=short -q` 原样记录唯一既有基线失败 `tests/test_h1_h2_fix.py::TestH1_ArchitectureRefactor::test_reports_router_line_count_reduced`（`reports.py` 基线 866 行 ≥ 800）；第二条排除命令退出码必须为 0，证明零新增回归。

- [ ] **Step 4: 记录证据并核对工作区**

在 `docs/evidence/fund-report-phase1a.md` 写入实际 HEAD、日期、机器、两条 pytest 命令及完整退出码（区分既有基线失败 `test_reports_router_line_count_reduced` 与零新增回归）、测试总数、迁移前后行数、50 页耗时、`warnings` 状态、未启动 `channel_l_worker` 的事实、Redis/PG 版本、任何未能执行的项目。运行：

```bash
git diff --check
git status --short
```

Expected: 无 whitespace 错误；四个既有 PDF 删除仍保持原状且未进入本功能提交。

- [ ] **Step 5: 提交**

```bash
git add backend/scripts/verify_zero_llm_baseline.py backend/.env.example docs/evidence/fund-report-phase1a.md
git commit -m "test: verify deterministic integration core"
```

---

## Phase 1a 完成判据

- [ ] 两条审核路径在 `SERVER_ZERO_LLM_MODE=True` 且非空 `LLM_API_KEY` 下均无 LLM/HTTP 外发，通道 B/C/L 不执行，`sections` 完整落库。
- [ ] 禁用词独立开关 fail-open，标准模式不重复；Scoped Diff 精确保留跳过通道和人工状态。
- [ ] Key 停用/吊销/角色与基金白名单变化下一请求生效；60 req/min 按 UUID 隔离，300 秒节流有据。
- [ ] Quote Gate 七原因、并发 409、原子消除、原位复活、审计日志和生产空深链接均通过测试。
- [ ] Alembic 往返、全量与零新增回归 pytest（明确区分既有 `test_reports_router_line_count_reduced` 基线失败）、50 页 <30 秒实测（`warnings=[]`）及证据文件均完成；未通过的项目明确记录，不以单元测试替代真实 PG/性能证据。
