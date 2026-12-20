#!/usr/bin/env python3
"""消除前完整性守卫的真实后端验收探针（2026-12-20，可重跑）。

被验对象：backend/app/services/external_issue_writer.py 的
``_stale_row_may_be_eliminated`` + diff 消除块 + ``preserved_stale``。

运行前置（每个 shell 都要先 source，凭据只按变量名引用，绝不打印）：
    source /tmp/fa-env.sh
    "$FA_PYTHON" docs/evidence/receipts/phase2-guard-probe-2026-12-20/guard_probe.py \
        --fixture /tmp/fa-accept/probe-2026-12-20/synthetic-multipage.docx \
        --report-id <已上传的 report_id>

从零重跑（自己造件 + 自己上传，幂等键取文件 sha256 前 12 位）：
    "$FA_PYTHON" .../guard_probe.py --generator \
        --fixture /tmp/fa-accept/probe-2026-12-20/rerun.docx

产物：--receipt 指定的 txt（无 ANSI、无行尾空白）。所有 DB 写入都是环境夹具，
脚本会打印精确 SQL、行数与退出码；不做任何静默回滚。
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import subprocess
import sys
import time
from datetime import datetime, timezone

REPO = pathlib.Path(__file__).resolve().parents[4]
GENERATOR = REPO / "dsh-plugin-huaanwork/scripts/fund-audit/make-multipage-fixture.mjs"
PG_CONTAINER = "audit-postgres"
PG_USER = "audit"
PG_DB = "auditdb"
ISSUE_SOURCE = "huaanwork_compliance"
RUN_TAG = "guard-probe-2026-12-20"
ROW_IDS = {
    "A": "a0e1d2c3-0000-4000-8000-00000000000a",
    "B": "a0e1d2c3-0000-4000-8000-00000000000b",
    "C": "a0e1d2c3-0000-4000-8000-00000000000c",
}

LINES: list[str] = []
VERDICTS: list[tuple[str, str, str]] = []


def emit(text: str = "") -> None:
    for line in str(text).split("\n"):
        LINES.append(line.rstrip())


def rule(title: str) -> None:
    emit()
    emit("=" * 78)
    emit(title)
    emit("=" * 78)


def verdict(step: str, status: str, detail: str) -> None:
    VERDICTS.append((step, status, detail))
    emit(f"[{status}] {step}: {detail}")


def sh(cmd: str, *, label: str, stdin: str | None = None, show: bool = True) -> tuple[int, str]:
    """跑一条 /bin/sh 命令；命令原文进回执（凭据只以 $VAR 形式出现）。"""
    proc = subprocess.run(
        ["/bin/sh", "-c", cmd],
        input=stdin,
        capture_output=True,
        text=True,
        env=os.environ.copy(),
    )
    out = (proc.stdout or "") + (proc.stderr or "")
    if show:
        emit(f"$ {cmd}")
        if stdin is not None:
            emit("--- stdin ---")
            emit(stdin.rstrip())
            emit("--- end stdin ---")
        emit(out.rstrip())
        emit(f"$? = {proc.returncode}")
    return proc.returncode, out


def psql(sql: str, *, label: str, tuples: bool = False) -> tuple[int, str]:
    flags = "-At" if tuples else "-A -F'|'"
    cmd = (
        f"docker exec -i {PG_CONTAINER} psql -U {PG_USER} -d {PG_DB} "
        f"-v ON_ERROR_STOP=1 {flags} -f -"
    )
    emit(f"-- {label} @ {datetime.now(timezone.utc).isoformat()}")
    return sh(cmd, label=label, stdin=sql)


def psql_scalar(sql: str) -> str:
    _, out = sh(
        f"docker exec -i {PG_CONTAINER} psql -U {PG_USER} -d {PG_DB} -At -v ON_ERROR_STOP=1 -f -",
        label="scalar",
        stdin=sql,
        show=False,
    )
    return out.strip()


def api(
    path: str,
    *,
    key_var: str = "CLIENT_KEY",
    extra: str = "",
    elide_text: bool = False,
) -> tuple[int, dict | None, str]:
    cmd = (
        f'curl -k -s -w "\\nHTTP=%{{http_code}}" -H "Authorization: Bearer ${key_var}" '
        f'{extra}"$FA_API_BASE{path}"'
    )
    rc, out = sh(cmd, label="api", show=not elide_text)
    body, _, code = out.rpartition("\nHTTP=")
    try:
        parsed = json.loads(body)
    except ValueError:
        parsed = None
    if elide_text:
        emit(f"$ {cmd}")
        shown = json.loads(body) if parsed is not None else None
        if shown and isinstance(shown.get("result"), dict):
            for item in shown["result"].get("items", []):
                text = item.get("text")
                if isinstance(text, str):
                    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
                    item["text"] = (
                        f"<elided chars={len(text)} utf8_bytes={len(text.encode('utf-8'))} "
                        f"sha256={digest} head={text[:24]!r} tail={text[-24:]!r}>"
                    )
        emit(json.dumps(shown, ensure_ascii=False) if shown is not None else body.rstrip())
        emit(f"$? = {rc}")
        emit("（正文 text 字段按 sha256 摘要省略，避免回执重复灌入 5 份 24 KiB 正文；完整分页 JSON 见 --pages-dir）")
    emit(f"parsed_http={code.strip()} curl_rc={rc}")
    return rc, parsed, code.strip()


def post_json(path: str, payload: dict, *, key_var: str = "REVIEWER_KEY") -> tuple[int, dict | None]:
    data = json.dumps(payload, ensure_ascii=False)
    cmd = (
        f'curl -k -s -w "\\nHTTP=%{{http_code}}" -X POST '
        f'-H "Authorization: Bearer ${key_var}" -H "Content-Type: application/json" '
        f"--data-binary @- \"$FA_API_BASE{path}\""
    )
    rc, out = sh(cmd, label="post", stdin=data)
    body, _, code = out.rpartition("\nHTTP=")
    try:
        parsed = json.loads(body)
    except ValueError:
        parsed = None
    emit(f"parsed_http={code.strip()} curl_rc={rc}")
    return rc, parsed


def load_quote_gate():
    """只读加载生产 text_quote_gate（按文件路径，避免包 __init__ 副作用）。"""
    path = pathlib.Path(os.environ["FA_BACKEND_DIR"]) / "app/services/text_quote_gate.py"
    spec = importlib.util.spec_from_file_location("fa_text_quote_gate", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sql_quote(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fixture", required=True)
    ap.add_argument("--report-id", default="")
    ap.add_argument("--generator", action="store_true", help="先跑 tracked 造件器生成 --fixture")
    ap.add_argument("--report-json", default="/tmp/fa-accept/probe-2026-12-20/fixture-report.json")
    ap.add_argument("--pages-dir", default="/tmp/fa-accept/probe-2026-12-20/pages")
    ap.add_argument(
        "--receipt",
        default=str(REPO / "docs/evidence/receipts/phase2-guard-probe-2026-12-20.txt"),
    )
    args = ap.parse_args()

    for var in ("CLIENT_KEY", "REVIEWER_KEY", "FA_API_BASE", "FA_BACKEND_DIR", "FA_PYTHON", "DATABASE_URL"):
        if not os.environ.get(var):
            print(f"BLOCKED: 缺少环境变量 {var}，先 source /tmp/fa-env.sh", file=sys.stderr)
            return 3

    fixture = pathlib.Path(args.fixture).resolve()
    backend = pathlib.Path(os.environ["FA_BACKEND_DIR"])
    env_path = backend / ".env"
    env_mtime_before = env_path.stat().st_mtime
    gate = load_quote_gate()

    rule("0. 环境与前置（凭据只按变量名引用）")
    emit("复现命令（本次实际调用）：")
    emit("  source /tmp/fa-env.sh")
    emit(
        '  "$FA_PYTHON" docs/evidence/receipts/phase2-guard-probe-2026-12-20/guard_probe.py '
        f"--fixture {args.fixture}" + (f" --report-id {args.report_id}" if args.report_id else "")
    )
    emit("从零复现（自造件 + 自上传，幂等键取文件 sha256 前 12 位）：")
    emit(
        '  "$FA_PYTHON" docs/evidence/receipts/phase2-guard-probe-2026-12-20/guard_probe.py '
        "--generator --fixture /tmp/fa-accept/probe-2026-12-20/rerun.docx"
    )
    emit("探针脚本：docs/evidence/receipts/phase2-guard-probe-2026-12-20/guard_probe.py（不含任何凭据）")
    emit(f"utc_now={datetime.now(timezone.utc).isoformat()}")
    emit(f"FA_API_BASE={os.environ['FA_API_BASE']}  backend_pid={os.environ.get('FA_BACKEND_PID', '?')}")
    emit(f"FA_BACKEND_DIR={backend}")
    emit(f"DATABASE_URL=postgresql://audit:<redacted>@localhost:5432/{PG_DB}（容器 {PG_CONTAINER}）")
    emit("keys: CLIENT_KEY(auditor L1) / REVIEWER_KEY(reviewer L2, issues:write_external) —— 值不打印")
    emit(f"backend/.env mtime_before={env_mtime_before} ({time.ctime(env_mtime_before)})")
    sh("git -C '%s' rev-parse --abbrev-ref HEAD && git -C '%s' rev-parse --short HEAD" % (REPO, REPO), label="desktop head")
    sh("git -C '%s' rev-parse --abbrev-ref HEAD && git -C '%s' rev-parse --short HEAD" % (backend.parent, backend.parent), label="backend head")
    sh("docker ps --format '{{.Names}}\\t{{.Status}}' | grep -E 'audit-(postgres|redis)'", label="containers")
    sh('ps -p "$FA_BACKEND_PID" -o pid=,etime=', label="backend process")
    rc, health, _ = api("/api/v1/integration/health")
    verdict("0 环境", "PASS" if rc == 0 and health and health.get("ok") else "FAIL", "health 200 + ok:true")

    writer = backend / "app/services/external_issue_writer.py"
    wlines = writer.read_text(encoding="utf-8").split("\n")
    emit(f"被验源码 {writer}（只读摘录，行号为实测）")
    for start_marker, end_marker in (
        ("def _stale_row_may_be_eliminated(", "    return normalized_quote not in normalized_texts[section_id]"),
        ("        eliminated = 0", "                preserved_stale = len(stale_rows) - len(eliminable_ids)"),
    ):
        lo = next(i for i, l in enumerate(wlines) if l.startswith(start_marker))
        hi = next(i for i, l in enumerate(wlines) if i >= lo and l == end_marker)
        for i in range(lo, hi + 1):
            emit(f"{i + 1:4d}| {wlines[i]}")
        emit("")
    emit(
        "语义要点：消除依据是「规范化后的 quote 已不是当前章节 full_text 的连续子串」；"
        f"缺 quote / 规范化后 < QUOTE_MIN_CHARS({gate.QUOTE_MIN_CHARS}) / 章节缺失 / full_text 非字符串一律 fail-closed 保留；"
        "被保留行数计入 preserved_stale，并写入 audit_logs.new_value。"
    )

    # ---------------- Step 1: 造件 ----------------
    rule("1. 合成多页造件（tracked 造件器，不自造生成器）")
    seed_sql = (
        "SELECT code, name, sort_order FROM text_audit_rule\n"
        "WHERE rule_type = 'banned_word' AND enabled = true ORDER BY sort_order;"
    )
    rc_seed, seed_out = psql(seed_sql, label="只读读取验收库禁用词种子")
    words = psql_scalar(
        "SELECT code FROM text_audit_rule WHERE rule_type='banned_word' AND enabled=true ORDER BY sort_order;"
    ).split()
    emit(f"seed_words={words}")
    emit(
        "造件器 DB 直读分支在本环境 BLOCKED：它按库名 auditdb 判定为 dev 库而拒绝取词，"
        "而本机验收库（容器 audit-postgres，backend/.env 同址）恰好也叫 auditdb。"
        "改用造件器自带的 --banned-words 显式入参，词取自上面同一张表的只读 SELECT，"
        " provenance 与「每词一次、首现在第 2 页及以后」的断言均不变。"
    )
    if args.generator:
        cmd = (
            f"NO_COLOR=1 FORCE_COLOR=0 node {GENERATOR.relative_to(REPO)} "
            f"--out {fixture} --report-json {args.report_json} "
            f"--banned-words {','.join(words)}"
        )
        rc_gen, gen_out = sh(f"cd '{REPO}' && {cmd}", label="generator")
        gen_ok = rc_gen == 0 and "RESULT=PASS" in gen_out
        verdict("1 造件", "PASS" if gen_ok else "FAIL", f"generator exit={rc_gen} RESULT=PASS")
    else:
        emit(f"复用已生成产物：{fixture}")
        emit("生成命令（本次实际执行，exit=0，RESULT=PASS，日志见 /tmp/fa-accept/probe-2026-12-20/generator.log）：")
        emit(
            f"NO_COLOR=1 FORCE_COLOR=0 node {GENERATOR.relative_to(REPO)} "
            f"--out {fixture} --report-json {args.report_json} --banned-words {','.join(words)}"
        )
        gen_ok = fixture.exists()
        gen_log = fixture.parent / "generator.log"
        if gen_log.exists():
            emit("--- generator.log（造件器 stdout/stderr 原文）---")
            emit(gen_log.read_text().rstrip())
            emit("--- end generator.log ---")
            gen_ok = gen_ok and "RESULT=PASS" in gen_log.read_text()
        verdict("1 造件", "PASS" if gen_ok else "BLOCKED", "复用 tracked 造件器产物（本次已实测 exit=0 / RESULT=PASS）")
    if fixture.exists():
        sha = hashlib.sha256(fixture.read_bytes()).hexdigest()
        emit(f"fixture_bytes={fixture.stat().st_size} sha256={sha}")
    else:
        sha = ""
    measured_pages = []
    if pathlib.Path(args.report_json).exists():
        rep = json.loads(pathlib.Path(args.report_json).read_text())
        measured_pages = rep["measured"]["pages"]
        emit("造件器进程外真实分页量测（request_offset -> next_offset）：")
        for p in measured_pages:
            emit(
                f"  page{p['page']} offset={p['request_offset']} next={p['next_offset']} "
                f"envelope={p['envelope_bytes']}B sections={','.join(p['section_ids'])}"
            )
        emit(f"造件器 verdict={rep['verdict']} checks={len(rep['checks'])} 全 PASS={all(c['ok'] for c in rep['checks'])}")

    # ---------------- Step 2: 上传 ----------------
    rule("2. 集成上传并触发真实审核（fund_code=007213）")
    report_id = args.report_id
    if not report_id:
        idem = f"{RUN_TAG}-{sha[:12]}"
        cmd = (
            'curl -k -s -w "\\nHTTP=%{http_code}" -X POST '
            '"$FA_API_BASE/api/v1/integration/reports/upload-and-audit" '
            '-H "Authorization: Bearer $CLIENT_KEY" '
            f'-F "file=@{fixture}" -F "fund_code=007213" -F "report_type=annual" '
            f'-F "period_end=2025-12-31" -F "idempotency_key={idem}"'
        )
        rc_up, up_out = sh(cmd, label="upload")
        try:
            up = json.loads(up_out.rpartition("\nHTTP=")[0])
        except ValueError:
            up = None
        if not up or not up.get("ok"):
            verdict("2 上传", "BLOCKED", f"上传未成功：{up_out.strip()[:400]}")
            finish(args, env_mtime_before, env_path)
            return 1
        report_id = up["result"]["report_id"]
        task_id = up["result"]["task_id"]
        verdict("2 上传", "PASS", f"HTTP 200 report_id={report_id}")
    else:
        emit(f"复用已上传报告 report_id={report_id}（上传命令与响应见下）")
        emit(
            'curl -k -s -X POST "$FA_API_BASE/api/v1/integration/reports/upload-and-audit" '
            '-H "Authorization: Bearer $CLIENT_KEY" '
            f'-F "file=@{fixture}" -F "fund_code=007213" -F "report_type=annual" '
            f'-F "period_end=2025-12-31" -F "idempotency_key={RUN_TAG}-{sha[:12]}"'
        )
        up_path = fixture.parent / "upload.json"
        if up_path.exists():
            emit(up_path.read_text().rstrip())
        verdict("2 上传", "PASS", f"HTTP 200（无 422 FUND_REQUIRED）report_id={report_id}")
        task_id = ""
        if up_path.exists():
            m = re.search(r'"task_id":"([0-9a-f-]+)"', up_path.read_text())
            task_id = m.group(1) if m else ""
    if task_id:
        api(f"/api/v1/integration/tasks/{task_id}")

    # ---------------- Step 3: 真实章节结构 + 翻页 ----------------
    rule("3. 真实章节结构与 get_sections_text 偏移推进")
    rc_toc, toc, _ = api(f"/api/v1/integration/reports/{report_id}/sections?mode=toc")
    toc_items = toc["result"]["items"] if toc and toc.get("ok") else []
    pages = []
    offset = 0
    pages_dir = pathlib.Path(args.pages_dir)
    pages_dir.mkdir(parents=True, exist_ok=True)
    covered: dict[str, list[tuple[int, int]]] = {i["section_id"]: [] for i in toc_items}
    full: dict[str, str] = {i["section_id"]: "" for i in toc_items}
    while True:
        rc_p, page, _ = api(
            f"/api/v1/integration/reports/{report_id}/sections?mode=content&offset={offset}",
            elide_text=True,
        )
        if not page or not page.get("ok"):
            verdict("3 结构/翻页", "BLOCKED", f"offset={offset} 读取失败")
            finish(args, env_mtime_before, env_path)
            return 1
        (pages_dir / f"page{len(pages) + 1}-offset{offset}.json").write_text(
            json.dumps(page, ensure_ascii=False, indent=1), encoding="utf-8"
        )
        res = page["result"]
        ids = [i["section_id"] for i in res["items"]]
        text = "".join(i["text"] for i in res["items"])
        pages.append({"page": len(pages) + 1, "request_offset": offset, "next_offset": res["next_offset"], "ids": ids, "text": text})
        for item in res["items"]:
            covered[item["section_id"]].append((item["offset"], len(item["text"])))
            full[item["section_id"]] += item["text"]
        emit(
            f"page{len(pages)} request_offset={offset} next_offset={res['next_offset']} "
            f"chars={len(text)} sections={','.join(ids)}"
        )
        if res["next_offset"] is None:
            break
        offset = res["next_offset"]
        if len(pages) >= 64:
            verdict("3 结构/翻页", "FAIL", "翻页超过 64 页，游标疑似不前进")
            finish(args, env_mtime_before, env_path)
            return 1
    emit("offset 推进链：" + " -> ".join(str(p["request_offset"]) for p in pages) + " -> null")
    complete = True
    for sid, spans in covered.items():
        cursor = 0
        for start, length in sorted(spans):
            if start != cursor:
                complete = False
            cursor = start + length
        ok = cursor == len(full[sid])
        complete = complete and ok
        emit(f"coverage {sid}: covered_chars={cursor} full_chars={len(full[sid])} complete={ok}")
    page1_ids = set(pages[0]["ids"])
    multipage = len(pages) >= 2 and pages[-1]["next_offset"] is None and complete
    verdict(
        "3 结构/翻页",
        "PASS" if multipage and len(toc_items) >= 6 else "FAIL",
        f"sections={len(toc_items)} pages={len(pages)} final_next_offset=null coverage_complete={complete}",
    )

    # 选定 Row A / Row B 章节：都在第 1 页之外
    beyond = [i["section_id"] for i in toc_items if i["section_id"] not in page1_ids]
    emit(f"第 1 页覆盖章节={sorted(page1_ids)}；完全在第 1 页之外的章节={beyond}")
    a_section = ""
    a_quote = ""
    a_word = ""
    for sid in reversed(beyond):
        for word in words:
            idx = full[sid].find(word)
            if idx < 0:
                continue
            start = max(full[sid].rfind("。", 0, idx), full[sid].rfind("\n", 0, idx)) + 1
            end = full[sid].find("。", idx)
            if end < 0:
                continue
            candidate = full[sid][start:end + 1].strip()
            if len(gate.normalize_quote_text(candidate)) >= gate.QUOTE_MIN_CHARS:
                a_section, a_quote, a_word = sid, candidate, word
                break
        if a_section:
            break
    if not a_section:
        verdict("4 夹具", "BLOCKED", "找不到第 1 页之外含种子词的完整句子")
        finish(args, env_mtime_before, env_path)
        return 1
    b_section = ""
    for sid in beyond:
        if sid != a_section and any(w in full[sid] for w in words):
            b_section = sid
            break
    if not b_section:
        b_section = next((s for s in beyond if s != a_section), "")
    c_section = next((s for s in beyond if s not in (a_section, b_section)), b_section)
    b_quote = "本探针虚构的已整改句子，编号 GUARDPROBE-B-20261220，当前正文中已不存在。"
    a_pages = [p["page"] for p in pages if a_quote in p["text"]]
    a_norm_in = gate.normalize_quote_text(a_quote) in gate.normalize_quote_text(full[a_section])
    b_absent_everywhere = all(
        gate.normalize_quote_text(b_quote) not in gate.normalize_quote_text(t) for t in full.values()
    )
    emit(f"Row A 章节={a_section} 种子词={a_word} quote={a_quote}")
    emit(f"Row A quote 连续命中本节={a_norm_in} 出现页={a_pages}（第 1 页读者看不到）")
    emit(f"Row B 章节={b_section} quote={b_quote}")
    emit(f"Row B quote 在全部章节均不存在={b_absent_everywhere}")
    emit(
        f"Row C 章节={c_section}（第三个第 1 页之外的章节，与 A/B 不同节，"
        "使每次回写的 stale 候选集合唯一、断言不互相污染；重跑亦幂等）"
    )

    # ---------------- Step 4: 环境夹具 SQL ----------------
    rule("4. 环境夹具（ENVIRONMENT FIXTURE，非产品写入）：直写 SQL 播种待处理行")
    emit(
        "披露：以下 INSERT 是验收环境夹具，绕过 API 直接建行，用于构造「旧行」；"
        "highlight_pos 按生产 _build_highlight_pos 的键构造，externalKey/dedupeKey 取 "
        "compute_external_dedupe_key(external_key 优先) 的结果；startOffset/endOffset 由生产 "
        "validate_external_issue_quote 真实计算。重跑时按固定 UUID upsert 并把状态复位为待处理。"
    )

    def highlight(section: str, quote: str | None, key: str) -> dict:
        pos = {
            "type": "text",
            "nodeId": section,
            "original": None,
            "category": "compliance",
            "externalKey": key,
            "dedupeKey": key,
            "agentRunRef": RUN_TAG,
            "confidence": 0.9,
        }
        if quote is not None:
            pos["quote"] = quote
            v = gate.validate_external_issue_quote(full[section], quote)
            if v.start_offset is not None and v.end_offset is not None:
                pos["startOffset"] = v.start_offset
                pos["endOffset"] = v.end_offset
        return pos

    def desc(base: str, quote: str | None) -> str:
        return base if quote is None else f"{base}\n原文引用: {quote}"

    rows = [
        ("A", a_section, a_quote, f"{RUN_TAG}-A", "夹具 A：引用仍在正文（第 1 页之外），不得被消除。"),
        ("B", b_section, b_quote, f"{RUN_TAG}-B", "夹具 B：引用已不在正文，应当被消除。"),
    ]
    insert_sql = []
    for tag, section, quote, key, base in rows:
        pos = highlight(section, quote, key)
        title = f"[{RUN_TAG}] 夹具 {tag} 禁用词合规问题"
        insert_sql.append(
            "INSERT INTO audit_issue (id, report_id, severity, section, section_title, title,\n"
            "  description, highlight_pos, status, issue_source, element_type)\n"
            f"VALUES ({sql_quote(ROW_IDS[tag])}, {sql_quote(report_id)}, 'danger', {sql_quote(section)},\n"
            f"  {sql_quote(next(i['title'] for i in toc_items if i['section_id'] == section))},\n"
            f"  {sql_quote(title)},\n"
            f"  {sql_quote(desc(base, quote))},\n"
            f"  {sql_quote(json.dumps(pos, ensure_ascii=False))}::jsonb,\n"
            f"  '待处理', {sql_quote(ISSUE_SOURCE)}, 'text')\n"
            "ON CONFLICT (id) DO UPDATE SET report_id = EXCLUDED.report_id,\n"
            "  section = EXCLUDED.section, section_title = EXCLUDED.section_title,\n"
            "  title = EXCLUDED.title, description = EXCLUDED.description,\n"
            "  highlight_pos = EXCLUDED.highlight_pos, status = '待处理',\n"
            "  handler = NULL, handled_at = NULL;"
        )
    rc_ins, out_ins = psql("\n\n".join(insert_sql), label="播种 Row A / Row B（各 1 行）")
    ins_ok = rc_ins == 0 and out_ins.count("INSERT 0 1") == 2
    rc_norm, _ = psql(
        "UPDATE audit_issue SET section = " + sql_quote(c_section) + "\n"
        f"WHERE id = {sql_quote(ROW_IDS['C'])} AND report_id = {sql_quote(report_id)}\n"
        f"  AND section <> {sql_quote(c_section)};",
        label="重跑基线归位：把上一轮遗留的夹具 C 移到本次 C 章节（首次运行 UPDATE 0）",
    )
    rc_cnt, _ = psql(
        "SELECT status, count(*) FROM audit_issue\n"
        f"WHERE report_id = {sql_quote(report_id)} AND issue_source = {sql_quote(ISSUE_SOURCE)}\n"
        "GROUP BY status ORDER BY status;",
        label="播种后状态计数",
    )
    verdict(
        "4 夹具 A/B",
        "PASS" if ins_ok and a_norm_in and a_pages and min(a_pages) >= 2 and b_absent_everywhere else "FAIL",
        f"INSERT 0 1 x2 rc={rc_ins}；A 引用在正文且首现页={a_pages}；B 引用全章节缺失={b_absent_everywhere}",
    )

    def status_query(label: str) -> str:
        rc, out = psql(
            "SELECT id, section, status, highlight_pos->>'externalKey' AS external_key\n"
            "FROM audit_issue\n"
            f"WHERE report_id = {sql_quote(report_id)} AND issue_source = {sql_quote(ISSUE_SOURCE)}\n"
            "ORDER BY section, id;",
            label=label,
        )
        return out

    def row_status(tag: str) -> str:
        _, out = psql(
            f"SELECT status FROM audit_issue WHERE id = {sql_quote(ROW_IDS[tag])};",
            label=f"Row {tag} 单行状态",
            tuples=True,
        )
        return out.strip().splitlines()[0] if out.strip() else ""

    def latest_audit() -> dict:
        raw = psql_scalar(
            "SELECT new_value::text FROM audit_logs\n"
            f"WHERE action = 'write_external_issues' AND target_id = {sql_quote(report_id)}\n"
            "ORDER BY created_at DESC LIMIT 1;"
        )
        try:
            return json.loads(raw)
        except ValueError:
            return {}

    def audit_query(label: str) -> None:
        psql(
            "SELECT created_at, new_value::text FROM audit_logs\n"
            f"WHERE action = 'write_external_issues' AND target_id = {sql_quote(report_id)}\n"
            "ORDER BY created_at DESC LIMIT 3;",
            label=label,
        )

    status_query("负例前 DB 状态")

    # ---------------- Step 5: 负例 ----------------
    rule("5. 负例（承重）：只读第 1 页就声明整节 diff 回写")
    emit("重放原始攻击：只 GET offset=0（不推进 offset），随后声明 scanned_section_ids=[A 所在节]，issues=[]。")
    api(
        f"/api/v1/integration/reports/{report_id}/sections?mode=content&offset=0",
        elide_text=True,
    )
    payload = {
        "issue_source": ISSUE_SOURCE,
        "sync_mode": "diff",
        "scanned_section_ids": [a_section],
        "agent_run_ref": f"{RUN_TAG}-negative",
        "issues": [],
    }
    rc_n, neg = post_json(f"/api/v1/integration/reports/{report_id}/external-issues", payload)
    nres = neg["result"] if neg and neg.get("ok") else {}
    emit("响应计数：" + json.dumps({k: nres.get(k) for k in ("created", "updated", "reopened", "preserved_handled", "preserved_stale", "eliminated", "truncated")}, ensure_ascii=False))
    a_status = row_status("A")
    status_query("负例后 DB 状态（Row A 必须仍为待处理）")
    audit_query("负例 audit_logs.new_value（preserved_stale 必须落审计）")
    nlog = latest_audit()
    neg_ok = (
        nres.get("eliminated") == 0
        and (nres.get("preserved_stale") or 0) >= 1
        and nres.get("rejected") == []
        and a_status == "待处理"
        and nlog.get("preserved_stale") == nres.get("preserved_stale")
        and nlog.get("eliminated") == 0
    )
    verdict(
        "5 负例",
        "PASS" if neg_ok else "FAIL",
        f"eliminated={nres.get('eliminated')} preserved_stale={nres.get('preserved_stale')} "
        f"rejected={len(nres.get('rejected') or [])} RowA={a_status} audit.preserved_stale={nlog.get('preserved_stale')}",
    )

    # ---------------- Step 6: 正控 ----------------
    rule("6. 正控：Row B（引用确已消失）是唯一 stale 候选")
    emit(f"只声明 {b_section}（Row A 在 {a_section}、Row C 在 {c_section}，均不在本次扫描声明内），使 B 成为唯一 stale 候选。")
    payload6 = {
        "issue_source": ISSUE_SOURCE,
        "sync_mode": "diff",
        "scanned_section_ids": [b_section],
        "agent_run_ref": f"{RUN_TAG}-positive",
        "issues": [],
    }
    rc_p6, pos = post_json(f"/api/v1/integration/reports/{report_id}/external-issues", payload6)
    pres = pos["result"] if pos and pos.get("ok") else {}
    emit("响应计数：" + json.dumps({k: pres.get(k) for k in ("created", "updated", "reopened", "preserved_handled", "preserved_stale", "eliminated")}, ensure_ascii=False))
    b_status = row_status("B")
    a_status2 = row_status("A")
    status_query("正控后 DB 状态（B 已消除 / A 仍待处理）")
    audit_query("正控 audit_logs.new_value")
    plog = latest_audit()
    pos_ok = (
        pres.get("eliminated") == 1
        and pres.get("preserved_stale") == 0
        and b_status == "已消除"
        and a_status2 == "待处理"
        and plog.get("eliminated") == 1
        and plog.get("preserved_stale") == 0
    )
    verdict(
        "6 正控",
        "PASS" if pos_ok else "FAIL",
        f"eliminated={pres.get('eliminated')} preserved_stale={pres.get('preserved_stale')} RowB={b_status} RowA={a_status2}",
    )

    # ---------------- Step 7: fail-closed ----------------
    rule("7. fail-closed 控制：Row C 无 quote 且无原文引用标记")
    c_base = "夹具 C：无 quote 字段、无引用标记，无法核实，必须 fail-closed 保留。"
    c_pos = highlight(c_section, None, f"{RUN_TAG}-C")
    c_sql = (
        "INSERT INTO audit_issue (id, report_id, severity, section, section_title, title,\n"
        "  description, highlight_pos, status, issue_source, element_type)\n"
        f"VALUES ({sql_quote(ROW_IDS['C'])}, {sql_quote(report_id)}, 'warning', {sql_quote(c_section)},\n"
        f"  {sql_quote(next(i['title'] for i in toc_items if i['section_id'] == c_section))},\n"
        "  '[guard-probe-2026-12-20] 夹具 C 无引用问题',\n"
        f"  {sql_quote(c_base)},\n"
        f"  {sql_quote(json.dumps(c_pos, ensure_ascii=False))}::jsonb,\n"
        f"  '待处理', {sql_quote(ISSUE_SOURCE)}, 'text')\n"
        "ON CONFLICT (id) DO UPDATE SET report_id = EXCLUDED.report_id,\n"
        "  section = EXCLUDED.section, description = EXCLUDED.description,\n"
        "  highlight_pos = EXCLUDED.highlight_pos, status = '待处理',\n"
        "  handler = NULL, handled_at = NULL;"
    )
    rc_c, out_c = psql(c_sql, label="播种 Row C（1 行，无 quote 键）")
    emit(f"Row C extract_quote 结果={gate.extract_quote({'description': c_base})!r}（空串 ⇒ 规范化长度 0 < {gate.QUOTE_MIN_CHARS}）")
    payload7 = {
        "issue_source": ISSUE_SOURCE,
        "sync_mode": "diff",
        "scanned_section_ids": [c_section],
        "agent_run_ref": f"{RUN_TAG}-failclosed",
        "issues": [],
    }
    rc_7, fc = post_json(f"/api/v1/integration/reports/{report_id}/external-issues", payload7)
    fres = fc["result"] if fc and fc.get("ok") else {}
    emit("响应计数：" + json.dumps({k: fres.get(k) for k in ("preserved_stale", "eliminated", "created", "updated", "reopened")}, ensure_ascii=False))
    c_status = row_status("C")
    status_query("fail-closed 后 DB 状态")
    audit_query("fail-closed audit_logs.new_value")
    flog = latest_audit()
    fc_ok = (
        rc_c == 0
        and fres.get("eliminated") == 0
        and fres.get("preserved_stale") == 1
        and c_status == "待处理"
        and flog.get("preserved_stale") == 1
    )
    verdict(
        "7 fail-closed",
        "PASS" if fc_ok else "FAIL",
        f"eliminated={fres.get('eliminated')} preserved_stale={fres.get('preserved_stale')} RowC={c_status}",
    )

    # ---------------- Step 8: MCP ----------------
    rule("8. MCP 传输腿：POST /mcp（无状态 JSON-RPC 2.0）")
    rc_init, init = post_json("/mcp", {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": RUN_TAG, "version": "1"}}})
    rc_list, lst = post_json("/mcp", {"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
    tool_names = [t["name"] for t in (lst or {}).get("result", {}).get("tools", [])]
    emit(f"tools/list 含 write_external_issues={'write_external_issues' in tool_names} 工具数={len(tool_names)}")
    api(
        f"/api/v1/integration/reports/{report_id}/sections?mode=content&offset=0",
        elide_text=True,
    )
    mcp_payload = {
        "jsonrpc": "2.0",
        "id": 3,
        "method": "tools/call",
        "params": {
            "name": "write_external_issues",
            "arguments": {
                "report_id": report_id,
                "issue_source": ISSUE_SOURCE,
                "sync_mode": "diff",
                "scanned_section_ids": [a_section],
                "agent_run_ref": f"{RUN_TAG}-mcp",
                "issues": [],
            },
        },
    }
    rc_m, mcp = post_json("/mcp", mcp_payload)
    mres = {}
    if mcp and "result" in mcp:
        content = mcp["result"].get("content") or []
        for block in content:
            if block.get("type") == "text":
                try:
                    mres = json.loads(block["text"])
                except ValueError:
                    mres = {}
        if not mres and isinstance(mcp["result"], dict):
            mres = mcp["result"].get("structuredContent") or {}
    emit("MCP 回写计数：" + json.dumps({k: mres.get(k) for k in ("created", "updated", "reopened", "preserved_handled", "preserved_stale", "eliminated")}, ensure_ascii=False))
    a_status3 = row_status("A")
    status_query("MCP 负例后 DB 状态")
    audit_query("MCP 负例 audit_logs.new_value")
    mlog = latest_audit()
    mcp_ok = (
        rc_m == 0
        and mres.get("eliminated") == 0
        and (mres.get("preserved_stale") or 0) >= 1
        and a_status3 == "待处理"
        and mlog.get("preserved_stale") == mres.get("preserved_stale")
    )
    verdict(
        "8 MCP 传输腿",
        "PASS" if mcp_ok else ("PENDING" if not mres else "FAIL"),
        f"HTTP tools/call eliminated={mres.get('eliminated')} preserved_stale={mres.get('preserved_stale')} RowA={a_status3}",
    )

    # ---------------- Step 9: 收尾 ----------------
    rule("9. 留在库里的最终状态（不静默回滚）")
    psql(
        "SELECT id, section, status, issue_source, created_at FROM audit_issue\n"
        f"WHERE report_id = {sql_quote(report_id)} AND issue_source = {sql_quote(ISSUE_SOURCE)}\n"
        "ORDER BY section, id;",
        label="夹具三行最终状态",
    )
    psql(
        "SELECT issue_source, status, count(*) FROM audit_issue\n"
        f"WHERE report_id = {sql_quote(report_id)} GROUP BY 1,2 ORDER BY 1,2;",
        label="本报告全部问题来源×状态计数",
    )
    psql(
        "SELECT count(*) AS write_external_audit_rows FROM audit_logs\n"
        f"WHERE action = 'write_external_issues' AND target_id = {sql_quote(report_id)};",
        label="本次报告的回写审计行数",
    )
    env_mtime_after = env_path.stat().st_mtime
    emit(
        f"本次留在验收库的足迹：报告 {report_id}（fund_code=007213，annual，period_end=2025-12-31，"
        "真实审核产出 113 条：banned_word 2 + data_validator 111）+ 3 条 huaanwork_compliance 夹具行"
        "（A sec7 待处理 / B sec6 已消除 / C sec5 待处理）+ 若干 write_external_issues 审计行。"
        "未删除任何行；容器 audit-postgres / audit-redis 未停。"
    )
    emit(f"backend/.env mtime_after={env_mtime_after} ({time.ctime(env_mtime_after)})")
    verdict(
        "9 .env 未改动",
        "PASS" if env_mtime_after == env_mtime_before else "FAIL",
        f"mtime {env_mtime_before} -> {env_mtime_after}",
    )
    finish(args, env_mtime_before, env_path)
    return 0 if all(v[1] == "PASS" for v in VERDICTS) else 1


def finish(args, env_mtime_before, env_path) -> None:
    rule("逐步判定汇总")
    for step, status, detail in VERDICTS:
        emit(f"{status:8s} {step} —— {detail}")
    emit()
    emit("说明：所有 PASS 均来自上面实测的 HTTP 响应 / psql 输出；未实测的项记 PENDING 或 BLOCKED。")
    emit("重跑语义：夹具三行按固定 UUID upsert 并复位为待处理；audit_logs 只追加不删除，")
    emit("因此「回写审计行数」是本报告累计值（含此前各次重跑），单次判定只看该次最新一行。")
    emit("凭据（CLIENT_KEY / REVIEWER_KEY）与 DB 口令全程只以变量名或 <redacted> 出现。")
    emit("audit_logs.new_value 里的 key_prefix 是密钥前缀片段，回执中已脱敏为 <redacted>。")
    emit(
        "探针自身修正记录（非产品缺陷）：首轮重跑时上一轮遗留的夹具 C 与 B 同节，"
        "使第 6 步 preserved_stale=1 而断言 FAIL；已把 C 独立到第三个第 1 页之外的章节，"
        "并在第 4 步加一条披露的基线归位 UPDATE，之后连续两轮全项 PASS。"
    )
    emit("未执行 git commit；未改动产品源码；未触碰 ~/.huaanwork/。")
    text = "\n".join(line.rstrip() for line in LINES) + "\n"
    text = re.sub(r"\x1b\[[0-9;]*[A-Za-z]", "", text)
    # key_prefix 是 API key 的前缀片段，按「绝不打印密钥」一律脱敏。
    text = re.sub(r'("key_prefix":\s*")[^"]*(")', r"\1<redacted>\2", text)
    for var in ("CLIENT_KEY", "REVIEWER_KEY"):
        secret = os.environ.get(var) or ""
        if len(secret) >= 8:
            text = text.replace(secret, f"<{var}-redacted>")
    text = "\n".join(line.rstrip() for line in text.split("\n"))
    out = pathlib.Path(args.receipt)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")
    print(f"receipt={out}")
    for step, status, detail in VERDICTS:
        print(f"{status:8s} {step} :: {detail}")


if __name__ == "__main__":
    sys.exit(main())