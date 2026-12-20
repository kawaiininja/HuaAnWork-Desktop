#!/usr/bin/env python3
"""Compact probe extraction from a HuaAnWork session.v4.jsonl.zstd log.

Usage: python3 probe-extract.py <session-dir> [tail_text_chars]
Prints session meta, sandbox/approval policy, the model request header tool list,
tool/call + tool/result pairs, turn ends, and the tail of the last assistant text.
Secrets are redacted; report body text is only counted, never dumped in full.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

SECRET_KEY = re.compile(r'api[_-]?key|authorization|token|secret|password', re.I)


def redact(o):
    if isinstance(o, dict):
        return {k: ('***REDACTED***' if SECRET_KEY.search(k) else redact(v)) for k, v in o.items()}
    if isinstance(o, list):
        return [redact(v) for v in o]
    if isinstance(o, str) and (o.startswith('haw_ak_') or o.startswith('sk-') or o.startswith('Bearer ')):
        return '***REDACTED***'
    return o


def load(session_dir):
    p = Path(session_dir) / 'session.v4.jsonl.zstd'
    raw = subprocess.run(['zstd', '-dcq', str(p)], capture_output=True, check=True).stdout
    rows = []
    for line in raw.decode('utf8').splitlines():
        line = line.strip()
        if line:
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError:
                rows.append({'type': '_unparsed', 'raw': line[:200]})
    return rows


def tool_names(data):
    """Collect tool names from any request/header shape."""
    found = []

    def walk(o):
        if isinstance(o, dict):
            if 'name' in o and isinstance(o['name'], str) and ('parameters' in o or 'inputSchema' in o or 'description' in o):
                found.append(o['name'])
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)
    walk(data)
    return found


def main():
    d = sys.argv[1]
    tail = int(sys.argv[2]) if len(sys.argv) > 2 else 1500
    rows = load(d)
    print(f'## session_dir={d}')
    print(f'## lines={len(rows)}')
    kinds = {}
    for r in rows:
        k = r.get('type', '?')
        kinds[k] = kinds.get(k, 0) + 1
    print(f'## kinds={json.dumps(kinds, ensure_ascii=False)}')
    last_text = ''
    for i, r in enumerate(rows):
        k = r.get('type', '?')
        data = r.get('data', {})
        t = r.get('time', '')
        if k == 'session':
            print(f'[{i}] SESSION {json.dumps(redact(r), ensure_ascii=False)}')
        elif k in ('subagent/descriptor', 'sandbox/mode', 'approval/policy', 'working-directory/change'):
            print(f'[{i}] {t} {k} {json.dumps(redact(data), ensure_ascii=False)[:900]}')
        elif k == 'request/header':
            names = tool_names(data)
            mcp = [n for n in names if n.startswith('mcp__')]
            print(f'[{i}] {t} request/header model={data.get("model")!r} base_url={data.get("base_url") or data.get("baseURL")!r}')
            print(f'      tools_total={len(names)} mcp_count={len(mcp)}')
            print(f'      all_tools={json.dumps(names, ensure_ascii=False)}')
            hdr = json.dumps(redact(data), ensure_ascii=False)
            print(f'      header_keys={json.dumps(list(data.keys()), ensure_ascii=False)} header_len={len(hdr)}')
        elif k == 'tool/call':
            print(f'[{i}] {t} CALL {json.dumps(redact(data), ensure_ascii=False)[:900]}')
        elif k == 'tool/result':
            s = json.dumps(redact(data), ensure_ascii=False)
            print(f'[{i}] {t} RESULT len={len(s)} {s[:700]}')
        elif k in ('turn/start', 'turn/end', 'step/end'):
            print(f'[{i}] {t} {k} {json.dumps(redact(data), ensure_ascii=False)[:400]}')
        elif k == 'assistant/message':
            txt = json.dumps(redact(data), ensure_ascii=False)
            print(f'[{i}] {t} assistant/message len={len(txt)}')
            for part in (data.get('content') or []):
                if isinstance(part, dict) and part.get('type') == 'text':
                    last_text = part.get('text', '')
        elif k in ('user/message', 'developer/message', 'system/message'):
            s = json.dumps(redact(data), ensure_ascii=False)
            print(f'[{i}] {t} {k} len={len(s)}')
        elif 'approval' in k or 'policy' in k:
            print(f'[{i}] {t} {k} {json.dumps(redact(data), ensure_ascii=False)[:900]}')
    if last_text:
        print(f'## last_assistant_text_chars={len(last_text)}')
        print('## last_assistant_text_tail:')
        print(last_text[-tail:])


if __name__ == '__main__':
    main()
