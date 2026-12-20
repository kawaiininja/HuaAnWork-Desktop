# wave 2a item 9: read-only lane scan over zstd session logs. Prints counts/ids/labels only.
# Usage: DSH_HOME=... python3 w2a-lane-scan.py <parent-session-id-prefix>
# No report prose, no model response text, no credentials are printed.
import subprocess, json, os, sys, collections, datetime

BASE = os.path.join(os.environ['DSH_HOME'], 'sessions', '--tmp-fa-ws-lqq7DI--')
PARENT = sys.argv[1] if len(sys.argv) > 1 else 'f63fd34e'


def load(sid):
    p = os.path.join(BASE, sid, 'session.v4.jsonl.zstd')
    raw = subprocess.run(['zstd', '-dcq', p], capture_output=True).stdout.decode('utf8')
    return [json.loads(l) for l in raw.split('\n') if l.strip()]


def hhmmss(ms):
    tz = datetime.timezone(datetime.timedelta(hours=8))
    return datetime.datetime.fromtimestamp(ms / 1000, tz).strftime('%H:%M:%S.%f')[:-3]


# --- wave 2b D1 extension: call_host_tool denials + findings body shape/length ---
# Emits counts, byte lengths, JSON key names and value shapes only. Never prints
# denial prose, model response text or report prose.
DENIAL_MARKER = 'huaanwork-policy'


def host_tool_denials(L):
    """Return (call_host_tool calls, denied results, distinct denial text lengths)."""
    call_names = {}
    for o in L:
        if o['type'] == 'tool/call':
            call_names[o['data'].get('callId')] = o['data'].get('name')
    calls = sum(1 for n in call_names.values() if n == 'call_host_tool')
    denied, texts = 0, set()
    for o in L:
        if o['type'] != 'tool/result':
            continue
        m = o['data'].get('message', {})
        if call_names.get(m.get('toolCallId')) != 'call_host_tool':
            continue
        body = ''.join(c.get('text', '') for c in m.get('content', []) if isinstance(c, dict))
        if m.get('isError') is True and DENIAL_MARKER in body:
            denied += 1
            texts.add(len(body))
    return calls, denied, sorted(texts)


def reasoning_chunks(L):
    """Stream shape of the last assistant attempt/message: total chunks and
    block-start counts per blockType. Wave 2a's '7-chunk reasoning stream' is a
    TOTAL-chunk count; reasoning is one block inside it (start + deltas + end)."""
    best = (0, {})
    for o in L:
        if o['type'] not in ('assistant/message', 'assistant/attempt'):
            continue
        st = o['data'].get('stream', [])
        starts = collections.Counter(c['chunk'].get('blockType') for c in st
                                     if c.get('chunk', {}).get('type') == 'block-start')
        if len(st) >= best[0]:
            best = (len(st), starts)
    n, starts = best
    return '%d/%s' % (n, ','.join('%s=%d' % (k, v) for k, v in sorted(starts.items(), key=lambda x: str(x[0]))) or '-')


def findings_shape(L):
    """Shape/length of the last assistant visible-text body. No prose is emitted."""
    body = None
    for o in L:
        if o['type'] != 'assistant/message':
            continue
        for c in o['data'].get('message', {}).get('content', []):
            if isinstance(c, dict) and c.get('type') == 'text' and c.get('text'):
                body = c['text']
    if body is None:
        return 'NO_TEXT_BODY'
    raw = body.strip()
    n = len(raw.encode('utf8'))
    try:
        p = json.loads(raw)
    except Exception:
        return 'nonjson/bytes=%d' % n
    if isinstance(p, dict):
        parts = []
        for k, v in p.items():
            if isinstance(v, list):
                parts.append('%s:array(%d)' % (k, len(v)))
            elif isinstance(v, dict):
                parts.append('%s:object(%d)' % (k, len(v)))
            elif isinstance(v, str):
                parts.append('%s:str(%d)' % (k, len(v)))
            else:
                parts.append('%s:%s' % (k, type(v).__name__))
        return 'json/bytes=%d/keys=%d/%s' % (n, len(p), ','.join(parts))
    return 'json/bytes=%d/top=%s' % (n, type(p).__name__)


sessions = {}
for name in sorted(os.listdir(BASE)):
    if not os.path.exists(os.path.join(BASE, name, 'session.v4.jsonl.zstd')):
        continue
    L = load(name)
    head = next((o for o in L if o.get('type') == 'session'), {})
    sessions[name] = (L, head)

print('total_sessions=%d depth_histogram=%s' % (
    len(sessions), dict(collections.Counter(h.get('delegationDepth') for _, h in sessions.values()))))

lanes = [(n, L, h) for n, (L, h) in sessions.items()
         if (h.get('parentSession') or '').startswith(PARENT)]
lanes.sort(key=lambda x: x[2]['createdAt'])
print('parent_prefix=%s lane_count=%d' % (PARENT, len(lanes)))
print('lane8 | depth | parent8 | label | created+0800 | lines | finish | bridge_calls | mcp_in_header | host_tool_calls | cht_calls | cht_denials | denial_text_lens | stream_chunks/blocks | findings_shape')
for name, L, h in lanes:
    label = next((o['data'].get('label') for o in L if o['type'] == 'subagent/descriptor'), '-')
    fin = []
    for o in L:
        if o['type'] in ('assistant/message', 'assistant/attempt'):
            for c in o['data'].get('stream', []):
                r = c.get('chunk', {}).get('reason')
                if r:
                    fin.append(r.get('kind') + ('/' + r['failure']['code'] if r.get('failure') else ''))
    calls = [o['data'].get('name') for o in L if o['type'] == 'tool/call']
    bridge = sum(1 for n in calls if n and 'section' in n)
    mcp = sum(1 for o in L if o['type'] == 'request/header'
              for t in o['data']['header'].get('tools', []) if t['name'].startswith('mcp__'))
    cht, denied, dlens = host_tool_denials(L)
    print('%s | %s | %s | %s | %s | %d | %s | %d | %d | %d | %d | %d | %s | %s | %s' % (
        name[:8], h['delegationDepth'], h['parentSession'][:8], label, hhmmss(h['createdAt']),
        len(L), ','.join(fin) or 'NONE', bridge, mcp, len(calls),
        cht, denied, ','.join(str(x) for x in dlens) or '-', reasoning_chunks(L), findings_shape(L)))

tot_cht = sum(host_tool_denials(L)[0] for _, L, _ in lanes)
tot_den = sum(host_tool_denials(L)[1] for _, L, _ in lanes)
den_lanes = sum(1 for _, L, _ in lanes if host_tool_denials(L)[1] > 0)
print('D1_totals: call_host_tool_calls=%d call_host_tool_denials=%d lanes_with_denials=%d' % (
    tot_cht, tot_den, den_lanes))

noact = sum(1 for _, L, _ in lanes if any(
    c.get('chunk', {}).get('reason', {}).get('failure', {}).get('code') == 'NO_ACTION'
    for o in L if o['type'] in ('assistant/message', 'assistant/attempt')
    for c in o['data'].get('stream', [])))
print('lanes_ending_NO_ACTION=%d lanes_not_NO_ACTION=%d' % (noact, len(lanes) - noact))

for name, (L, h) in sessions.items():
    if name.startswith(PARENT):
        hdr = next(o for o in L if o['type'] == 'request/header')
        names = [t['name'] for t in hdr['data']['header']['tools']]
        print('parent=%s depth=%s parent_of_parent=%s header_tools=%d bridge_tools=%s subagent_tool=%s catalog=%d' % (
            name[:8], h['delegationDepth'], (h.get('parentSession') or '')[:32], len(names),
            [n for n in names if 'section' in n], 'subagent' in names,
            sum(1 for o in L if o['type'] == 'subagent/catalog')))

hits = []
for name, (L, _) in sessions.items():
    raw = json.dumps(L, ensure_ascii=False)
    for pat in ('SubagentDepthError', 'depth exceeded'):
        if pat in raw:
            hits.append((name[:8], pat, raw.count(pat)))
print('depth_error_hits=%s' % hits)
