#!/usr/bin/env python3
"""Session inventory for the gap1/3/4 probe. Tolerates a partially written tail frame.

Usage: python3 inventory.py <sessions-root>
"""
import datetime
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


def ts(ms):
    if not ms:
        return '-'
    return datetime.datetime.fromtimestamp(ms / 1000).strftime('%H:%M:%S.%f')[:-3]


def main():
    root = Path(sys.argv[1])
    for d in sorted(root.iterdir()):
        if not d.is_dir():
            continue
        rows = load(d)
        if not rows:
            continue
        h = rows[0]
        pol = next((r['data'] for r in rows if r.get('type') == 'approval/policy'), None)
        ends = [r for r in rows if r.get('type') == 'turn/end']
        calls = [r['data']['name'] for r in rows if r.get('type') == 'tool/call']
        appr = [(r.get('time'), r.get('type'), r.get('data')) for r in rows if str(r.get('type', '')).startswith('approval/') and r.get('type') != 'approval/policy']
        print(f'{h.get("id", d.name)}')
        print(f'  depth={h.get("delegationDepth")} parent={h.get("parentSession")} created={ts(h.get("createdAt"))} lines={len(rows)}')
        print(f'  approval/policy={json.dumps(pol, ensure_ascii=False)} turn_ends={len(ends)}')
        print(f'  tool_calls={json.dumps(calls, ensure_ascii=False)}')
        for t, k, dd in appr:
            print(f'  {ts(t)} {k} {json.dumps(dd, ensure_ascii=False)}')


if __name__ == '__main__':
    main()
