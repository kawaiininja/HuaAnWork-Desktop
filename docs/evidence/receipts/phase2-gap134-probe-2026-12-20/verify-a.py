#!/usr/bin/env python3
"""Probe A verification: compare reviewer-declared scanned_section_ids against the
authoritative TOC and against the sections actually paged to next_offset === null.

Usage: python3 verify-a.py <child-session-dir> <toc-json>
"""
import json
import subprocess
import sys
from pathlib import Path


def load(d):
    raw = subprocess.run(['zstd', '-dcq', str(Path(d) / 'session.v4.jsonl.zstd')],
                         capture_output=True, check=True).stdout
    return [json.loads(x) for x in raw.decode('utf8').splitlines() if x.strip()]


def main():
    rows = load(sys.argv[1])
    toc = json.load(open(sys.argv[2]))
    toc = toc.get('result', toc)
    items = toc['items']
    toc_ids = [i['section_id'] for i in items]
    nonzero = {i['section_id'] for i in items if i.get('char_count', 0) > 0}
    zero = {i['section_id'] for i in items if i.get('char_count', 0) == 0}
    print(f'TOC total={toc.get("total")} items={len(items)} truncated={toc.get("truncated")}')
    print(f'TOC char_count>0 = {len(nonzero)}; char_count==0 = {len(zero)}')
    print(f'TOC zero_ids={sorted(zero, key=toc_ids.index)}')

    toc_calls = []
    declared = []
    paged = {}
    offsets_null = []
    for r in rows:
        if r.get('type') == 'tool/call':
            d = r['data']
            n = d['name']
            a = json.loads(d['arguments'])
            if n.endswith('get_sections_toc'):
                toc_calls.append((r['time'], d['callId'], a))
            if n.endswith('write_external_issues'):
                declared.append((d['callId'], a['issue_source'], a['scanned_section_ids'], len(a['issues'])))
        if r.get('type') == 'tool/result':
            d = r['data']
            for c in d['message'].get('content', []):
                if c.get('type') != 'text':
                    continue
                try:
                    payload = json.loads(c['text'])
                except (json.JSONDecodeError, TypeError):
                    continue
                if isinstance(payload, dict) and payload.get('mode') == 'content':
                    offsets_null.append((d['message']['toolCallId'], payload.get('next_offset'), payload.get('truncated')))
                    for it in payload.get('items', []):
                        paged.setdefault(it['section_id'], 0)
                        paged[it['section_id']] += len(it.get('text', ''))

    print(f'\nTOC tool calls = {len(toc_calls)}')
    for t, cid, a in toc_calls:
        print(f'  t={t} callId={cid} args={json.dumps(a, ensure_ascii=False)}')
    print(f'\ncontent-result envelopes = {len(offsets_null)}; all next_offset null = {all(o[1] is None for o in offsets_null)}')
    print(f'paged_sections = {len(paged)}')
    print(f'paged_ids = {json.dumps(sorted(paged, key=toc_ids.index), ensure_ascii=False)}')

    for cid, src, ids, niss in declared:
        s = set(ids)
        print(f'\nwriteback callId={cid} issue_source={src} issues_len={niss}')
        print(f'  declared_count={len(ids)} unique={len(s)}')
        print(f'  declared == TOC-nonzero-set : {s == nonzero}')
        print(f'  declared == actually-paged-set : {s == set(paged)}')
        print(f'  declared not in TOC (fabricated) : {sorted(s - set(toc_ids))}')
        print(f'  declared but zero char_count : {sorted(s & zero)}')
        print(f'  declared but never paged : {sorted(s - set(paged))}')
        print(f'  paged but not declared : {sorted(set(paged) - s)}')
        print(f'  TOC-nonzero not declared : {sorted(nonzero - s, key=toc_ids.index)}')


if __name__ == '__main__':
    main()
