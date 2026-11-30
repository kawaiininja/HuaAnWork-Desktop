# M2-1 Task 0: pre-install exact-version advisory recheck

- Date: 2026-11-30
- Query timestamp (`checkedAt`, UTC): `2026-11-30T14:03:30.778Z`
- Base commit: `0aa38d88b5` (branch `feat/knowledge-base-m2-1-legacy-office-extractors`)
- Scope: evidence-only recheck before any dependency install. No `package.json`, `yarn.lock`, or source change; nothing was installed.
- Contract: M2-0 controller adjudication B (`docs/evidence/knowledge-m2-0/controller-adjudications.md` §B) requires the exact advisory queries to be re-run before M2 adds the legacy-Office packages; if a new advisory affects `xlsx@0.20.3` on the actual read path without a fixed/mitigated version, this decision no longer applies.
- Runtime: Node.js `v22.23.2` (global `fetch`, `AbortSignal.timeout`).

## 1. Exact command

One-shot Node script, output written to `docs/evidence/knowledge-m2-1/advisory-recheck.json`:

```bash
node -e '
const { createHash } = require("node:crypto");
const { mkdirSync, writeFileSync } = require("node:fs");
(async () => {
  const pkgPayload = {
    xlsx: ["0.20.3"],
    cfb: ["1.2.2"],
    "adler-32": ["1.3.1"],
    "crc-32": ["1.2.2"],
  };
  const posPayload = { lodash: ["4.17.20"] };
  const post = async (url, body) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
    return res.json();
  };
  const npmBulkUrl = "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk";
  const osvUrl = "https://api.osv.dev/v1/query";
  const npmBulk = await post(npmBulkUrl, pkgPayload);
  const positiveControl = await post(npmBulkUrl, posPayload);
  const osv = {};
  for (const [name, versions] of Object.entries(pkgPayload)) {
    osv[`${name}@${versions[0]}`] = await post(osvUrl, {
      package: { name, ecosystem: "npm" },
      version: versions[0],
    });
  }
  mkdirSync("docs/evidence/knowledge-m2-1", { recursive: true });
  const record = {
    checkedAt: new Date().toISOString(),
    npmBulkPayload: pkgPayload,
    npmBulkPayloadSha256: createHash("sha256").update(JSON.stringify(pkgPayload)).digest("hex"),
    npmBulk,
    positiveControlCount: Object.values(positiveControl).flat().length,
    osv,
  };
  writeFileSync("docs/evidence/knowledge-m2-1/advisory-recheck.json", JSON.stringify(record, null, 2) + "\n");
  console.log("npmBulk keys:", Object.keys(npmBulk), "positiveControl:", record.positiveControlCount);
})();
'
```

Exit code `0`; stdout: `npmBulk keys: [] positiveControl: 4`.

## 2. npm bulk advisories (exact versions)

- Endpoint: `https://registry.npmjs.org/-/npm/v1/security/advisories/bulk`
- Payload (name-keyed, `{ "<name>": ["<version>"] }` as required): `{"xlsx":["0.20.3"],"cfb":["1.2.2"],"adler-32":["1.3.1"],"crc-32":["1.2.2"]}`
- Payload sha256 over `JSON.stringify(pkgPayload)`: `6b88d00b989b974c2b808d2928d0dca0baf57382c8db91e3181926962263f7cb` (independently recomputed, matches the JSON record)
- Positive control: same endpoint and payload shape, `{"lodash":["4.17.20"]}` -> **4 advisory records** (`positiveControlCount >= 4` satisfied; same shape as the M2-0 corrected positive control, which recorded 4 advisories including 2 High). The endpoint is online and the payload format is valid.
- Result for the four target versions: **`npmBulk = {}`** — zero npm bulk advisories for `xlsx@0.20.3`, `cfb@1.2.2`, `adler-32@1.3.1`, `crc-32@1.2.2`.

## 3. OSV exact-version results

Endpoint: `https://api.osv.dev/v1/query`, one query per package at the exact version.

| Package | OSV result |
| --- | --- |
| `xlsx@0.20.3` | 2 records: `GHSA-4r6h-8v6p-xvw6` (CVE-2023-30533) and `GHSA-5pgg-2g8v-p4x9` (CVE-2024-22363) — both historical, both retained conflicts under adjudication B |
| `cfb@1.2.2` | `{}` (empty) |
| `adler-32@1.3.1` | `{}` (empty) |
| `crc-32@1.2.2` | `{}` (empty) |

The two `xlsx@0.20.3` records are byte-for-byte the same IDs and metadata as the M2-0 verified evidence (same `modified` timestamps, same CVSS vectors, same `database_specific.last_known_affected_version_range`):

- `GHSA-4r6h-8v6p-xvw6` / CVE-2023-30533 (Prototype Pollution, HIGH, `CWE-1321`): raw SEMVER range contains only `introduced: 0` with no `fixed` event; `last_known_affected_version_range: "< 0.19.3"`. Official SheetJS threshold recorded in adjudication B: fixed in `0.19.3`.
- `GHSA-5pgg-2g8v-p4x9` / CVE-2024-22363 (ReDoS, HIGH, `CWE-1333`): raw SEMVER range contains only `introduced: 0` with no `fixed` event; `last_known_affected_version_range: "< 0.20.2"`. Official SheetJS threshold recorded in adjudication B: fixed in `0.20.2`.

`0.20.3` is outside both official affected ranges, so both records remain retained conflicts (not suppressions), exactly as adjudicated in M2-0 §B. No new advisory ID appeared; therefore the "new ID -> verify official announcement" branch of the brief was not triggered, and no official page changed the M2-0 thresholds.

Note: the task brief writes `GHSA-5pgg-2g8-v4x9` once and `GHSA-5pgg-2g8-p4x9` elsewhere; the actual OSV ID returned by the API and recorded in M2-0 evidence is `GHSA-5pgg-2g8v-p4x9`. It is the expected historical record, not a new ID.

## 4. Hard-block gate check

- No new High/Critical advisory affects `xlsx@0.20.3` (or its `XLSX.read` / BIFF / CFB decode read path); the only two records are the historical ones already fixed by official releases `0.19.3` / `0.20.2`.
- `cfb@1.2.2`, `adler-32@1.3.1`, `crc-32@1.2.2`: zero OSV records and zero npm bulk advisories — no unmitigated High/Critical.
- No query failed; every request returned HTTP 2xx and a parsed body. Nothing is NOT-EVALUATED.

## 5. Verdict

**PASS** — the pre-install advisory recheck for `xlsx@0.20.3` / `cfb@1.2.2` / `adler-32@1.3.1` / `crc-32@1.2.2` reproduces the M2-0 adjudication-B baseline with no new advisory, so Task 1 may proceed to install the four packages.

After Task 1 Step 3 `yarn add`, the full production closure must be re-queried against the 43-record baseline (adjudication A) and appended to this file; that closure check is not part of this pre-install evidence.
