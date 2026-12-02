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

---

# M2-1 Task 1 Step 3.1: post-install full production-closure recheck (adjudication A)

- Date: 2026-11-30
- Query timestamp (`queriedAt`, UTC): `2026-11-30T14:07:26.521Z`
- Base commit before Task 1 commit: `b9a91ba848` (branch `feat/knowledge-base-m2-1-legacy-office-extractors`)
- Precondition: `cfb@1.2.2` and `xlsx@0.20.3` installed via the pinned tarballs (`cfb@https://registry.npmjs.org/cfb/-/cfb-1.2.2.tgz`, `xlsx@https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`), which also pulled `adler-32@1.3.1` and `crc-32@1.2.2`.
- Scope: full production dependency closure of `dsh-plugin-huaanwork` including workspace packages (`dsh-community-market`, `dshmarket` are present in the payload), enumerated with `snapshotDependencies({ workspaceRoot: "dsh-plugin-huaanwork" })` — the same enumeration as the M2-0 baseline (721 `name@version` pairs / 695 names). No exclusion of workspace packages.
- Runtime: Node.js `v22.23.2` (global `fetch`, `AbortSignal.timeout`).

## 6.1 Exact command

One-off Node module script executed from the repository root; it writes `docs/evidence/knowledge-m2-1/advisory-recheck-closure.json`:

```bash
node --input-type=module -e '
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { snapshotDependencies } from "./dsh-plugin-huaanwork/scripts/legacy-office-spike/audit.mjs";
const require = createRequire(resolve("dsh-plugin-huaanwork/package.json"));
const semver = require("semver");
const baseline = JSON.parse(readFileSync("docs/evidence/knowledge-m2-0/baseline-npm-bulk-advisories-corrected.json", "utf8"));
const snapshot = await snapshotDependencies({ workspaceRoot: "dsh-plugin-huaanwork" });
const grouped = new Map();
for (const { name, version } of snapshot.packages) {
  const versions = grouped.get(name) ?? [];
  if (!versions.includes(version)) versions.push(version);
  grouped.set(name, versions);
}
const payload = Object.fromEntries([...grouped].sort(([a], [b]) => a.localeCompare(b)).map(([name, versions]) => [name, versions.sort()]));
const post = async (body) => {
  const response = await fetch("https://registry.npmjs.org/-/npm/v1/security/advisories/bulk", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(30000),
  });
  return { status: response.status, body: await response.json() };
};
const queried = await post(payload);
if (queried.status !== 200) throw new Error(`npm bulk HTTP ${queried.status}`);
const positiveControl = await post({ lodash: ["4.17.20"] });
const positiveRecords = positiveControl.status === 200 ? Object.values(positiveControl.body).flat() : [];
if (positiveRecords.length < 4 || positiveRecords.filter(record => record.severity === "high").length < 2) {
  throw new Error("npm bulk positive control failed");
}
const current = Object.entries(queried.body).flatMap(([name, advisories]) => advisories.flatMap(advisory =>
  payload[name].filter(version => semver.satisfies(version, advisory.vulnerable_versions, { includePrerelease: true })).map(version => ({
    key: `${name}@${version}#${advisory.id}`, name, version, advisoryId: advisory.id,
    severity: advisory.severity, advisoryUrl: advisory.url,
  })),
));
const baselineByKey = new Map(baseline.attributedAdvisories.map(record => [record.key, record]));
const rank = { unknown: 0, low: 1, moderate: 2, high: 3, critical: 4 };
const introduced = current.filter(record => !baselineByKey.has(record.key));
const upgraded = current.filter(record => baselineByKey.has(record.key) && rank[record.severity] > rank[baselineByKey.get(record.key).severity]);
const high = records => records.filter(record => record.severity === "high" || record.severity === "critical");
const record = {
  schema: "legacy-office-advisory-closure-recheck-v1", queriedAt: new Date().toISOString(),
  endpoint: "https://registry.npmjs.org/-/npm/v1/security/advisories/bulk",
  request: { packageVersionPairCount: Object.values(payload).flat().length, uniquePackageNameCount: Object.keys(payload).length,
    payloadSha256: createHash("sha256").update(JSON.stringify(payload)).digest("hex"), payload },
  httpStatus: queried.status, response: queried.body,
  positiveControl: { httpStatus: positiveControl.status, response: positiveControl.body },
  baseline: { packageVersionPairCount: baseline.request.packageVersionPairCount,
    uniquePackageNameCount: baseline.request.uniquePackageNameCount, payloadSha256: baseline.request.payloadSha256 },
  introduced, upgraded, introducedHighOrCritical: high(introduced), upgradedHighOrCritical: high(upgraded),
};
record.ok = record.introducedHighOrCritical.length === 0 && record.upgradedHighOrCritical.length === 0;
writeFileSync("docs/evidence/knowledge-m2-1/advisory-recheck-closure.json", JSON.stringify(record, null, 2) + "\n");
console.log(JSON.stringify({ pairs: record.request.packageVersionPairCount, names: record.request.uniquePackageNameCount,
  introduced: introduced.length, upgraded: upgraded.length, highOrCriticalBlocks: record.introducedHighOrCritical.length + record.upgradedHighOrCritical.length, ok: record.ok }));
if (!record.ok) process.exitCode = 1;
'
```

## 6.2 Execution result

- Exit code: `0`
- stdout (single line):

```text
{"pairs":725,"names":699,"introduced":0,"upgraded":0,"highOrCriticalBlocks":0,"ok":true}
```

- stderr: empty
- `advisory-recheck-closure.json` SHA-256 (`shasum -a 256`): `b525dc9f158f2260f47b0686b22e6b0297dfd3050b28ec29e2b0a4e603a62850` (67,803 bytes)

## 6.3 Closure comparison against the M2-0 corrected baseline

| Field | M2-0 baseline | M2-1 closure recheck |
| --- | --- | --- |
| `packageVersionPairCount` | 721 | **725** (721 + 4 new: `adler-32@1.3.1`, `cfb@1.2.2`, `crc-32@1.2.2`, `xlsx@0.20.3`) |
| `uniquePackageNameCount` | 695 | **699** (695 + the same 4 new names) |
| `payloadSha256` | `279f9dc893f74ba32c31b51647f6b58d098414182cc5dc93efe0ed3015b661cc` | `02e6527d2931da9aa1949d14ce72136fb01a8333ebbdde00a292b31e335b73b9` |
| `introduced` | — | **0** |
| `upgraded` | — | **0** |
| `introducedHighOrCritical` | — | **0 (empty array in the JSON record)** |
| `upgradedHighOrCritical` | — | **0 (empty array in the JSON record)** |
| `ok` | — | **`true`** |

- Query HTTP status `200`; response body contains advisory records for 10 names (`@modelcontextprotocol/client`, `adm-zip`, `compression`, `fast-uri`, `fflate`, `js-yaml`, `katex`, `pnpm`, `undici`, `zod`) — none of them are `cfb`/`xlsx`/`adler-32`/`crc-32`.
- Positive control: HTTP `200`, `{"lodash":["4.17.20"]}` -> 4 records including 2 High; the endpoint is online and the payload format is valid.
- Every one of the 43 baseline-attributed records is still reproduced (43/43 `name@version + advisory ID` keys present); the response still carries no advisory for any of the four newly installed packages. The `introduced`/`upgraded` arrays are both empty, and no other new/upgraded records exist to retain.
- The workspace packages `dsh-community-market` and `dshmarket` are present in the payload (verified in the JSON record), so the enumeration scope matches the M2-0 baseline.

## 6.4 Verdict

**PASS** — after installing the four legacy-Office packages, the full production dependency closure has 0 newly introduced and 0 upgraded advisories versus the M2-0 corrected baseline; both High/Critical block lists are empty and the recorded `ok` is `true`. The hard gate for Task 1 Step 3 is satisfied.
