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
print('lane8 | depth | parent8 | label | created+0800 | lines | finish | bridge_calls | mcp_in_header | host_tool_calls')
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
    print('%s | %s | %s | %s | %s | %d | %s | %d | %d | %d' % (
        name[:8], h['delegationDepth'], h['parentSession'][:8], label, hhmmss(h['createdAt']),
        len(L), ','.join(fin) or 'NONE', bridge, mcp, len(calls)))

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
