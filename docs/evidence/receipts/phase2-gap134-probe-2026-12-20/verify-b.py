#!/usr/bin/env python3
"""Probe B: dual-blind lane analysis under option B (text-only lanes).

Usage: python3 verify-b.py <sessions-root> <member-session-id> <toc-json>
For every descendant session it prints delegationDepth, the model tool header
mcp__* count, whether the lane prompt carries inlined section text, and the
tail of the lane's final assistant text.
"""
import json
import re
import subprocess
import sys
from pathlib import Path


def load(d):
    p = Path(d) / 'session.v4.jsonl.zstd'
    if not p.exists():
        return []
    raw = subprocess.run(['zstd', '-dcq', str(p)], capture_output=True, check=True).stdout
    rows = []
    for x in raw.decode('utf8').splitlines():
        if x.strip():
            try:
                rows.append(json.loads(x))
            except json.JSONDecodeError:
                pass
    return rows


def texts(data):
    """Visible text only. Session v4 nests parts under data.message.content."""
    out = []
    msg = data.get('message')
    if isinstance(msg, dict):
        data = msg
    content = data.get('content')
    if isinstance(content, str):
        out.append(content)
    elif isinstance(content, list):
        for c in content:
            if isinstance(c, dict) and c.get('type') == 'text':
                out.append(c.get('text', ''))
            elif isinstance(c, str):
                out.append(c)
    if isinstance(data.get('text'), str):
        out.append(data['text'])
    return out


def reasoning_chars(data):
    msg = data.get('message', data)
    total = 0
    for c in (msg.get('content') or []):
        if isinstance(c, dict) and c.get('type') == 'reasoning':
            total += len(c.get('text', ''))
    return total


def tool_names(data):
    found = []

    def walk(o):
        if isinstance(o, dict):
            if isinstance(o.get('name'), str) and ('parameters' in o or 'inputSchema' in o or 'description' in o):
                found.append(o['name'])
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(data)
    return found


def main():
    root, member, toc_path = sys.argv[1], sys.argv[2], sys.argv[3]
    toc = json.load(open(toc_path))
    toc = toc.get('result', toc)
    titles = [i['title'] for i in toc['items'] if i.get('char_count', 0) > 0]

    sessions = {}
    for d in sorted(Path(root).iterdir()):
        if not d.is_dir():
            continue
        rows = load(d)
        if not rows:
            continue
        head = rows[0]
        sessions[head.get('id', d.name)] = (d, rows, head)

    print(f'## sessions_found={len(sessions)}')
    for sid, (d, rows, head) in sessions.items():
        print(f'  {sid} depth={head.get("delegationDepth")} parent={head.get("parentSession")} lines={len(rows)}')

    # member: list its subagent tool calls (lane dispatch) with prompt lengths
    if member in sessions:
        d, rows, head = sessions[member]
        print(f'\n## MEMBER {sid if False else member} depth={head.get("delegationDepth")}')
        for r in rows:
            if r.get('type') == 'tool/call' and r['data']['name'] == 'subagent':
                a = json.loads(r['data']['arguments'])
                prompt = a.get('prompt') or a.get('task') or ''
                print(f'  DISPATCH t={r["time"]} callId={r["data"]["callId"]}')
                print(f'    arg_keys={json.dumps(list(a.keys()), ensure_ascii=False)}')
                for k, v in a.items():
                    if k not in ('prompt', 'task'):
                        print(f'    {k}={json.dumps(v, ensure_ascii=False)[:200]}')
                print(f'    prompt_chars={len(prompt)}')
                hits = [t for t in titles if t and t in prompt]
                print(f'    toc_titles_inlined={len(hits)}/{len(titles)}')
                print(f'    prompt_head_300={prompt[:300]!r}')
                print(f'    prompt_tail_200={prompt[-200:]!r}')
        for r in rows:
            if r.get('type') == 'tool/result':
                for c in r['data']['message'].get('content', []):
                    if c.get('type') == 'text' and ('lane' in c['text'] or 'subagent' in c['text'].lower()):
                        print(f'  LANE_RESULT t={r["time"]} len={len(c["text"])} head={c["text"][:300]!r}')

    # every depth>=2 session = lane
    for sid, (d, rows, head) in sessions.items():
        depth = head.get('delegationDepth')
        if not isinstance(depth, int) or depth < 2:
            continue
        print(f'\n## LANE {sid} depth={depth} parent={head.get("parentSession")}')
        for r in rows:
            k = r.get('type')
            if k in ('sandbox/mode', 'approval/policy', 'subagent/descriptor'):
                print(f'  {k} {json.dumps(r.get("data"), ensure_ascii=False)[:300]}')
            if k == 'request/header':
                names = tool_names(r['data'])
                mcp = [n for n in names if n.startswith('mcp__')]
                print(f'  request/header tools_total={len(names)} mcp_count={len(mcp)} mcp={mcp}')
                print(f'    all_tools={json.dumps(names, ensure_ascii=False)}')
            if k == 'user/message':
                for t in texts(r['data']):
                    hits = [x for x in titles if x and x in t]
                    print(f'  user/message chars={len(t)} toc_titles_inlined={len(hits)}/{len(titles)}')
                    if len(t) > 500:
                        print(f'    head_240={t[:240]!r}')
                        print(f'    tail_160={t[-160:]!r}')
            if k == 'tool/call':
                print(f'  CALL {r["data"]["name"]} args={r["data"]["arguments"][:200]}')
            if k == 'turn/end':
                print(f'  turn/end {json.dumps(r.get("data"), ensure_ascii=False)[:300]}')
        last = ''
        reason_total = 0
        for r in rows:
            if r.get('type') == 'assistant/message':
                reason_total += reasoning_chars(r['data'])
                for t in texts(r['data']):
                    if t:
                        last = t
        print(f'  final_assistant_visible_chars={len(last)} reasoning_chars_total={reason_total}')
        print(f'  final_tail_1600={last[-1600:]!r}')
        m = re.search(r'"issues"\s*:\s*\[', last)
        print(f'  has_issues_key={bool(m)}')
        if m:
            try:
                start = last.index('{')
                obj = json.loads(last[start:last.rindex('}') + 1])
                iss = obj.get('issues')
                print(f'  parsed_issues_len={len(iss) if isinstance(iss, list) else "n/a"}')
                print(f'  parsed_notes={json.dumps(obj.get("notes"), ensure_ascii=False)[:400]}')
            except (ValueError, json.JSONDecodeError) as e:
                print(f'  json_parse_failed={e}')


if __name__ == '__main__':
    main()
