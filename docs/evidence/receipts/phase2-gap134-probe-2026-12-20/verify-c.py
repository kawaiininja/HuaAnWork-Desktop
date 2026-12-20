#!/usr/bin/env python3
"""Probe C: DOCX local-fallback tier mechanism.

Usage: python3 verify-c.py <sessions-root> <parent-session-id>
Prints the child's delegation policy events, every attempted tool call, every
approval/* event verbatim, the tool error text, and the user-visible reply.
"""
import json
import subprocess
import sys
from pathlib import Path


def load(d):
    p = Path(d) / 'session.v4.jsonl.zstd'
    if not p.exists():
        return []
    raw = subprocess.run(['zstd', '-dcq', str(p)], capture_output=True).stdout
    rows = []
    for x in raw.decode('utf8', 'replace').splitlines():
        if x.strip():
            try:
                rows.append(json.loads(x))
            except json.JSONDecodeError:
                pass
    return rows


def visible(data):
    msg = data.get('message', data)
    out = []
    for c in (msg.get('content') or []):
        if isinstance(c, dict) and c.get('type') == 'text' and c.get('text'):
            out.append(c['text'])
    return out


def main():
    root, parent = sys.argv[1], sys.argv[2]
    for d in sorted(Path(root).iterdir()):
        if not d.is_dir():
            continue
        rows = load(d)
        if not rows or rows[0].get('parentSession') != parent:
            continue
        head = rows[0]
        print(f'\n=== CHILD {head.get("id")} depth={head.get("delegationDepth")} lines={len(rows)} ===')
        for i, r in enumerate(rows):
            k = r.get('type')
            data = r.get('data', {})
            t = r.get('time', '')
            if k in ('sandbox/mode', 'approval/policy', 'permission/preset', 'subagent/descriptor'):
                print(f'[{i}] {t} {k} {json.dumps(data, ensure_ascii=False)}')
            elif k == 'tool/call':
                print(f'[{i}] {t} CALL name={data.get("name")} callId={data.get("callId")}')
                print(f'      arguments={data.get("arguments", "")[:700]}')
            elif k and k.startswith('approval/'):
                print(f'[{i}] {t} {k} {json.dumps(data, ensure_ascii=False)}')
            elif k == 'tool/result':
                msg = data.get('message', {})
                for c in msg.get('content', []):
                    if isinstance(c, dict) and c.get('type') == 'text':
                        print(f'[{i}] {t} RESULT isError={msg.get("isError")} text={c["text"][:600]!r}')
            elif k == 'turn/end':
                print(f'[{i}] {t} turn/end {json.dumps(data, ensure_ascii=False)[:400]}')
        last = ''
        for r in rows:
            if r.get('type') == 'assistant/message':
                for x in visible(r['data']):
                    last = x
        print(f'--- child final visible chars={len(last)} ---')
        print(last[:2000])
    prows = load(Path(root) / parent)
    last = ''
    for r in prows:
        if r.get('type') == 'assistant/message':
            for x in visible(r['data']):
                last = x
    print(f'\n=== PARENT {parent} final visible chars={len(last)} ===')
    print(last[:2000])


if __name__ == '__main__':
    main()
