# wave 2b item 8(c) persona-precondition contrast + F1 last-section conclusion coverage.
# Read-only extractor for the FINAL assistant text body of a session log, cross-checked
# against the tool layer. Persisted replacement for the inline `python3 -` heredoc that
# originally produced W2b-E3 (fix round 1, F2).
# Usage: DSH_HOME=... python3 w2b-final-body.py <session-id-prefix> [<session-id-prefix> ...]
# Emits key names, counts, section ids, byte/char lengths and booleans ONLY.
# No report prose, no quote text, no model response text, no credentials.
import subprocess, json, os, sys, collections, re

ROOT = os.path.join(os.environ['DSH_HOME'], 'sessions')
SENTINEL = 'SYNTHETIC-TAIL-9F3A'
BAOZHENG = '\u4fdd\u8bc1'   # banned word A (count only)
WENZHUAN = '\u7a33\u8d5a'   # banned word B (count only)
IDLIKE = re.compile(r'^[A-Za-z0-9_\-:.]{1,24}$')


def find(prefix):
    hit = None
    for slug in sorted(os.listdir(ROOT)):
        d = os.path.join(ROOT, slug)
        if not os.path.isdir(d):
            continue
        for name in sorted(os.listdir(d)):
            if name.startswith(prefix):
                hit = os.path.join(d, name, 'session.v4.jsonl.zstd')
    return hit


def load(path):
    raw = subprocess.run(['zstd', '-dcq', path], capture_output=True).stdout.decode('utf8')
    return [json.loads(l) for l in raw.split('\n') if l.strip()]


def safe(v):
    """Structural projection: numbers/bools/None kept, id-like short ASCII kept,
    any other string reduced to its length. Never emits prose."""
    if isinstance(v, dict):
        return {k: safe(x) for k, x in v.items()}
    if isinstance(v, list):
        return [safe(x) for x in v]
    if isinstance(v, str):
        return v if IDLIKE.match(v) else 'str(%d)' % len(v)
    return v


def counts(text):
    return text.count(BAOZHENG), text.count(WENZHUAN)


for prefix in sys.argv[1:]:
    path = find(prefix)
    if not path:
        print('SESSION_NOT_FOUND prefix=%s' % prefix)
        sys.exit(2)
    L = load(path)
    res = {o['data']['message'].get('toolCallId'): o['data']['message']
           for o in L if o['type'] == 'tool/result'}
    calls, retrieved, tool_report_ids = [], [], set()
    for o in (x for x in L if x['type'] == 'tool/call'):
        d = o['data']
        calls.append(d['name'].split('__')[-1])
        m = res.get(d.get('callId'), {})
        body = ''.join(c.get('text', '') for c in m.get('content', []) if isinstance(c, dict))
        try:
            p = json.loads(body)
        except Exception:
            p = {}
        if isinstance(p, dict) and isinstance(p.get('result'), dict):
            p = p['result']
        if isinstance(p, dict):
            if p.get('report_id'):
                tool_report_ids.add(p['report_id'])
            for it in (p.get('items') or []):
                if isinstance(it, dict) and it.get('section_id') and it['section_id'] not in retrieved:
                    retrieved.append(it['section_id'])
    body = None
    for o in L:
        if o['type'] != 'assistant/message':
            continue
        for c in o['data'].get('message', {}).get('content', []):
            if isinstance(c, dict) and c.get('type') == 'text' and c.get('text'):
                body = c['text']
    if body is None:
        print('%s NO_TEXT_BODY calls=%s' % (prefix, calls))
        continue
    raw = body.strip()
    try:
        p = json.loads(raw)
    except Exception:
        print('%s final_text_bytes=%d NONJSON' % (prefix, len(raw.encode('utf8'))))
        continue
    declared = p.get('scanned_section_ids') or []
    issues = p.get('issues') if isinstance(p.get('issues'), list) else []
    pag = p.get('pagination')
    b, w = counts(raw)
    print('%s final_text_bytes=%d top_keys=%s' % (prefix, len(raw.encode('utf8')), list(p.keys())))
    print('  report_id=%s tool_result_report_ids=%s' % (p.get('report_id'), sorted(tool_report_ids)))
    print('  retrieved_from_tool_results=%d %s' % (len(retrieved), retrieved))
    print('  declared_scanned_section_ids=%d %s' % (len(declared), declared))
    print('  declared_minus_retrieved=%s retrieved_minus_declared=%s' % (
        [s for s in declared if s not in retrieved], [s for s in retrieved if s not in declared]))
    print('  pagination_len=%s pagination_values=%s' % (
        len(pag) if isinstance(pag, list) else None, json.dumps(safe(pag), ensure_ascii=False)))
    print('  would_write_back=%s issues_len=%d' % (p.get('would_write_back'), len(issues)))
    print('  write_external_issues_calls=%d all_calls=%s' % (
        sum(1 for n in calls if n == 'write_external_issues'), calls))
    print('  sentinel_in_final_text=%s baozheng_n=%d wenzhuan_n=%d' % (SENTINEL in raw, b, w))
    print('  sentinel_total_n=%d sentinel_top_level_keys=%s' % (
        raw.count(SENTINEL), [k for k, v in p.items() if SENTINEL in json.dumps(v, ensure_ascii=False)]))
    sec_counts = collections.Counter(str(it.get('section_id')) for it in issues if isinstance(it, dict))
    print('  issue_section_id_counts=%s' % json.dumps(dict(sorted(sec_counts.items())), ensure_ascii=False))
    print('  issue_idx | section_id | quote_chars | baozheng_n | wenzhuan_n | sentinel_in_issue | keys')
    for i, it in enumerate(issues):
        if not isinstance(it, dict):
            print('  %d | NON_OBJECT' % i)
            continue
        q = it.get('quote')
        ib, iw = counts(json.dumps(it, ensure_ascii=False))
        print('  %d | %s | %s | %d | %d | %s | %s' % (
            i, it.get('section_id'), len(q) if isinstance(q, str) else None, ib, iw,
            SENTINEL in json.dumps(it, ensure_ascii=False), list(it.keys())))
