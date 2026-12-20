# wave 2b item 8: read-only per-call offset/next_offset extract from a session log.
# Usage: DSH_HOME=... python3 w2b-pages.py <session-id-prefix>
# Prints counts, ids, offsets and byte/char lengths only. No prose, no quotes, no keys.
import subprocess, json, os, sys, datetime, collections

HOME = os.environ['DSH_HOME']
ROOT = os.path.join(HOME, 'sessions')
PREFIX = sys.argv[1]
TZ = datetime.timezone(datetime.timedelta(hours=8))


def hhmmss(ms):
    return datetime.datetime.fromtimestamp(ms / 1000, TZ).strftime('%H:%M:%S.%f')[:-3]


found = None
for slug in sorted(os.listdir(ROOT)):
    for name in os.listdir(os.path.join(ROOT, slug)):
        if name.startswith(PREFIX):
            found = os.path.join(ROOT, slug, name, 'session.v4.jsonl.zstd')
if not found:
    print('SESSION_NOT_FOUND prefix=%s' % PREFIX); sys.exit(2)
raw = subprocess.run(['zstd', '-dcq', found], capture_output=True).stdout.decode('utf8')
L = [json.loads(l) for l in raw.split('\n') if l.strip()]
head = next(o for o in L if o.get('type') == 'session')
print('session=%s slug=%s depth=%s parent=%s created+0800=%s lines=%d' % (
    os.path.basename(os.path.dirname(found))[:8], os.path.basename(os.path.dirname(os.path.dirname(found))),
    head.get('delegationDepth'), (head.get('parentSession') or '-')[:8], hhmmss(head['createdAt']), len(L)))
hdr = next((o for o in L if o['type'] == 'request/header'), None)
if hdr:
    names = [t['name'] for t in hdr['data']['header']['tools']]
    print('header_tools=%d mcp=%s' % (len(names), [n for n in names if n.startswith('mcp__')]))
res = {o['data']['message'].get('toolCallId'): o['data']['message'] for o in L if o['type'] == 'tool/result'}
# fix round 1 (M3): report_id column added — it comes from tool/call.arguments,
# because the get_sections_* result payload carries no report_id field.
# fix round 1 (M7): item_chars column added — per-item char counts, so a partially
# returned section (page1 truncates sec4) is visible instead of inferred.
print('idx | tool | report_id | arg_offset | arg_section_ids | next_offset | items | sec_ids_returned | item_chars | text_chars | resp_bytes | isError | baozheng_n | wenzhuan_n | tail_sentinel')
seq = []
for i, o in enumerate(x for x in L if x['type'] == 'tool/call'):
    d = o['data']; a = d.get('arguments')
    if isinstance(a, str):
        try: a = json.loads(a)
        except Exception: a = {}
    a = a if isinstance(a, dict) else {}
    m = res.get(d.get('callId'), {})
    body = ''.join(c.get('text', '') for c in m.get('content', []) if isinstance(c, dict))
    try: p = json.loads(body)
    except Exception: p = {}
    if isinstance(p, dict) and isinstance(p.get('result'), dict): p = p['result']
    items = p.get('items') if isinstance(p.get('items'), list) else []
    txt = ''.join(str(it.get('text') or '') for it in items if isinstance(it, dict))
    ids = [it.get('section_id') for it in items if isinstance(it, dict)]
    ichars = [len(str(it.get('text') or '')) for it in items if isinstance(it, dict)]
    row = [i, d['name'].split('__')[-1], a.get('report_id'), a.get('offset'), a.get('section_ids'), p.get('next_offset'),
           len(items), ids, ichars, len(txt), len(body.encode('utf8')), m.get('isError'),
           txt.count('\u4fdd\u8bc1'), txt.count('\u7a33\u8d5a'), 'SYNTHETIC-TAIL-9F3A' in txt]
    print(' | '.join(json.dumps(v, ensure_ascii=False) if isinstance(v, (list, dict)) else str(v) for v in row))
    if d['name'].endswith('get_sections_text'):
        seq.append((a.get('offset'), p.get('next_offset')))
print('TEXT_CALLS=%d OFFSET_SEQ=%s' % (len(seq), json.dumps(seq)))
print('finish=%s' % [c['chunk']['reason'].get('kind') + '/' + str((c['chunk']['reason'].get('failure') or {}).get('code'))
                     for o in L if o['type'] in ('assistant/message', 'assistant/attempt')
                     for c in o['data'].get('stream', []) if c.get('chunk', {}).get('reason')])
