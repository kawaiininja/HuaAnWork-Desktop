# M2-0 Task 3 advisory evidence correction (fix round 1)

- Date: 2026-11-29
- Base evidence: `07729edba8` (Task 3 evidence) + `c0736de127` (controller adjudications)
- Scope: evidence-only correction of the npm bulk advisory gate. No candidate reinstall, no parser matrix, no `package:dir`, no unit suite, no production/package/lock/notices change.

## 1. What was wrong

The npm bulk advisories endpoint contract is:

```json
{ "<package-name>": ["<version>", "..."] }
```

The original Task 3 substitute queries instead used composite `"<package-name>@<version>"` object keys in `baseline-npm-bulk-advisories.json` and every `<candidate>/audit-npm-bulk.json`. The endpoint treats those keys as unknown package names and answers HTTP 200 with `{}`:

- `invalid-payload-shape-reproduction-corrected.json`: POST `{"lodash@4.17.20":["4.17.20"]}` -> HTTP 200 `{}`.
- `positive-control-npm-bulk-corrected.json`: POST `{"lodash":["4.17.20"]}` -> HTTP 200, 4 advisories including 2 High.

Therefore the original "baseline 721 packages = 0 advisory" and per-candidate "0 advisory" responses were **empty queries, not clean closures**. The previous claim "baseline 0 / candidate 0" and controller adjudication A wording to that effect are superseded. All original files are preserved byte-for-byte as invalid evidence; nothing was overwritten, and the original `<candidate>/audit-summary.txt` lines remain as historical (invalid) output.

## 2. Corrected method

- Closure reconstruction **without reinstalling any candidate**:
  - baseline closure: `dependency-baseline.json` (`packages[]`, 721 name@version pairs, 695 unique names);
  - candidate closure: baseline union the `introduced` JSONL lines of `<candidate>/closure-inventory.log` (6 / 3 / 1 / 3 / 3 packages; `removed 0` in all five);
  - reconstructed pair counts equal the recorded `currentPackageCount` in every candidate: 727 / 724 / 722 / 724 / 724.
- Request: POST the complete closure to `https://registry.npmjs.org/-/npm/v1/security/advisories/bulk` (the same endpoint Yarn `npm audit` uses) with the correct `{name:[versions]}` payload.
- Exact request evidence per query (`request` object in each corrected JSON): payload format, canonicalization rule, package-version pair count, unique package name count, payload sha256 over the exact UTF-8 body bytes (`JSON.stringify` with lexicographically sorted names and version arrays, no insignificant whitespace), and the full payload. `queriedAt` (UTC), `httpStatus` and the raw parsed response are recorded alongside.
- Positive control uses the same endpoint and payload shape (`lodash@4.17.20`), plus the invalid-shape reproduction above.
- OSV exact-version evidence (`<candidate>/audit-osv.json`) remains valid and unchanged. It is a separate database and is not conflated with npm bulk.

Corrected evidence files:

| File | Content |
| --- | --- |
| `baseline-npm-bulk-advisories-corrected.json` | baseline 721-pair query: request evidence, timestamp, status, raw response, attributed advisories |
| `<candidate>/audit-npm-bulk-corrected.json` | full closure query per candidate, same fields plus reconstruction and baseline comparison |
| `advisory-corrected-comparison.json` / `.log` | baseline and all candidate results, exact name@version/introduced computation, positive control |
| `positive-control-npm-bulk-corrected.json` | correct-payload positive control (lodash -> 4 advisories, 2 High) |
| `invalid-payload-shape-reproduction-corrected.json` | old `name@version` shape returns `{}` (empty query reproduction) |
| `<candidate>/audit-advisories-corrected-summary.txt` | per-candidate count summary and reachability decision |

## 3. Corrected baseline advisory risk

Baseline query: 721 package-version pairs / 695 unique names, HTTP 200, payload sha256 `279f9dc893f74ba32c31b51647f6b58d098414182cc5dc93efe0ed3015b661cc`, queried 2026-11-29T11:07:34Z.

- 10 affected package names / 12 affected name@version pairs / 43 advisory records / 42 unique advisory IDs.
- Severity: **Critical 0, High 24, Moderate 16, Low 3**.
- Affected names: `@modelcontextprotocol/client@2.2.0` (1 moderate), `adm-zip@0.6.0` (7 records, 4 High), `compression@1.8.1` (1 High), `fast-uri@3.1.5` (10 records, 5 High), `fflate@0.8.2` (1 moderate), `js-yaml@4.3.1` (1 High), `katex@0.16.47` (1 Low), `pnpm@11.8.0` (3 High), `undici@7.30.0` + `undici@8.11.2` (16 records, 8 High), `zod@4.4.3` + `zod@4.6.5` (2 records, 1 unique High ID).

These advisories are **pre-existing baseline repository risk**. They are reported as baseline risk and are not attributed to any candidate; this evidence does not waive or remediate them.

## 4. Corrected per-candidate results

Each candidate closure was queried once with the correct payload; every returned advisory also exists in the baseline closure at the same name@version.

| Candidate | Closure pairs / names | Payload sha256 | Records (High) | Introduced/upgraded | Final static result |
| --- | --- | --- | --- | --- | --- |
| `doc-word-extractor` | 727 / 700 | `c811ef2df1bd4bc4d6f4afa9d018ee17280900b6560bb4ea29c41f175e156dd8` | 43 (24) | 0 | PASS |
| `doc-cfb-clx-pcd` | 724 / 698 | `9dfc721acb179d9e62657be0a98126069fcbaf0826c159cff5efa770b300b9ce` | 43 (24) | 0 | PASS |
| `xls-sheetjs-0-20-3` | 722 / 696 | `11fd5da4cd3c698dd00feb7f62197779e2c88512b1c1c2e5044501a215c03a47` | 43 (24) | 0 | PASS (controller adjudication B) |
| `xls-cfb-biff` | 724 / 698 | `9dfc721acb179d9e62657be0a98126069fcbaf0826c159cff5efa770b300b9ce` | 43 (24) | 0 | PASS |
| `ppt-cfb-current-persist` | 724 / 698 | `9dfc721acb179d9e62657be0a98126069fcbaf0826c159cff5efa770b300b9ce` | 43 (24) | 0 | PASS |

- `doc-word-extractor` queries `saxes` as `["5.0.1","6.0.0"]` because the candidate tree contains both versions; neither version returned an advisory. The other candidates query `saxes@6.0.0` only.
- `xls-sheetjs-0-20-3`: with the correct payload, npm bulk returns **no advisory for `xlsx@0.20.3`**. The recorded OSV exact-version result (2 High: GHSA-4r6h-8v6p-xvw6 / CVE-2023-30533 and GHSA-5pgg-2g8v-p4x9 / CVE-2024-22363) is unchanged and not suppressed. Final static outcome is **PASS** under controller adjudication B (official SheetJS fixed thresholds 0.19.3 / 0.20.2; 0.20.3 is outside both). The original `NEEDS-ADJUDICATION` implementation result is preserved in `verdict.json`.

## 5. Rule applied

A candidate rejects only for a newly introduced or upgraded high/critical advisory affecting its actual read path without a fixed/mitigated version. Comparison is by exact `name@version` plus advisory ID between the baseline and candidate closures. Pre-existing baseline advisories are reported as baseline risk, not attributed as candidate-new.

Result: every candidate introduces/upgrades **zero** advisories (High or otherwise); all 43 records already affect the baseline closure. No reachability exception or suppression is applied.

## 6. Verdict, adjudication and report supersession

- `<candidate>/verdict.json`: original `checks.advisory` is retained and marked `supersededBy: advisoryCorrection` with `originalEvidenceValidity: INVALID`; a new `checks.advisoryCorrection` carries the corrected baseline/closure counts, introduced list, reachability decision and corrected evidence index; the top-level `result` is preserved.
- `xls-sheetjs-0-20-3/verdict.json`: `result` still records `NEEDS-ADJUDICATION`; `finalControllerDecision: "PASS"` and `finalDecisionReference` point at adjudication B.
- `doc-word-extractor/verdict.json`: the false "every introduced package ships a LICENSE file" note is marked corrected; `correction.licenseCorrection` records that `saxes@5.0.1` ships **no** LICENSE file (`closure-inventory.log` `licenseFile:false`; `native.json` lists no LICENSE/NOTICE/COPYING entry). ISC is allowlisted so `verify:licenses` still passes, but M2 must add ISC copyright/permission notice handling for `saxes@5.0.1` if this candidate is selected.
- `controller-adjudications.md`: A is rewritten to the real baseline and corrected methodology; the previous baseline-zero claim is explicitly superseded. C is corrected for the `saxes@5.0.1` license-file fact.
- `task-3-report.md` (controller directory, not committed): correction section appended; original text preserved; §1/§4 evidence-index errors corrected.

## 7. Limits

- The results are a query snapshot at `2026-11-29T11:07:34Z`–`2026-11-29T11:07:37Z`; advisory databases change. Re-query before any dependency commit, especially for SheetJS (adjudication B requirement).
- Baseline High/Critical advisories are pre-existing repository risk and remain unwaived; they need separate remediation tracking.
- This correction re-queried advisories only. It did not reinstall candidates, rerun licenses/notices/native/rollback, run the matrix, `package:dir`, or any unit suite, and makes no new claim about those dimensions.
