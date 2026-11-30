# M2-0 Task 3 controller adjudications

- Date: 2026-11-29
- Base evidence commit: `07729edba8`
- Scope: static gate only; no parser matrix, packaged Worker, or production dependency is approved by this file.

## A. Advisory gate substitution: ACCEPTED (only on corrected full-closure evidence)

The literal command `corepack yarn npm audit --recursive --environment production --severity high --json` is not a valid gate in this workspace:

- repository root declares no production dependency, so Yarn posts an empty `{}` payload and exits 0;
- workspace-scoped and `--all` forms abort on a Yarn 4.18 internal assertion caused by the existing `file:` + root `resolutions` bridge;
- a synthetic `lodash@4.17.20` positive control with the same CLI and flags reports two High advisories, proving the client itself works.

Evidence: `audit-tooling-trace.log` (§C/§D hold the workspace and `--all` assertion output; `baseline-production-audit.log` holds only the root baseline command).

**Supersession — the previous baseline-zero claim is false.** The first substitute implementation, and the first draft of this adjudication, used `"<name>@<version>"` object keys. The npm bulk endpoint contract is `{ "<name>": ["<version>", ...] }`; composite keys are unknown package names and receive HTTP 200 `{}`. The earlier statements "baseline 0 advisory / candidate 0 advisory" were therefore empty-query artefacts, not clean closures. They are explicitly retracted. Original responses stay archived unmodified as invalid evidence (`baseline-npm-bulk-advisories.json`, `<candidate>/audit-npm-bulk.json`, `<candidate>/audit-summary.txt`).

Corrected re-verification (queried 2026-11-29T11:07:34Z–11:07:37Z, no candidate reinstalled; closures reconstructed from `dependency-baseline.json` plus each `closure-inventory.log`; pair counts match the recorded 727/724/722/724/724):

- baseline closure (721 name@version pairs / 695 names): **10 affected package names / 12 name@version pairs / 43 advisory records — Critical 0, High 24, Moderate 16, Low 3**;
- every candidate closure returns the same 43 records; **zero introduced or upgraded advisories** in all five candidates;
- positive control on the same endpoint and payload shape (`{"lodash":["4.17.20"]}`) returns 4 advisories including 2 High; the original composite-key shape (`{"lodash@4.17.20":["4.17.20"]}`) returns `{}`.

Accepted substitute for this gate: POST the complete production closure with the correct name-keyed payload to the same npm bulk advisories endpoint that Yarn uses, query every introduced package at its exact version through OSV, retain exact request evidence (canonical payload, package-version pair count, unique name count, payload sha256, timestamp), raw responses/status, a correct-payload positive control, and compare against the baseline closure by exact `name@version` plus advisory ID. Fetch/query failure remains NOT-EVALUATED. This is a tooling workaround, not a waiver of high/critical advisories. Baseline advisories are pre-existing repository risk and must be tracked separately; they are not candidate-introduced. The empty root command must never be cited as a clean audit.

Corrected evidence: `baseline-npm-bulk-advisories-corrected.json`, `<candidate>/audit-npm-bulk-corrected.json`, `<candidate>/audit-advisories-corrected-summary.txt`, `advisory-corrected-comparison.{json,log}`, `positive-control-npm-bulk-corrected.json`, `invalid-payload-shape-reproduction-corrected.json`, `advisory-correction-note.md`.

## B. SheetJS 0.20.3 advisory conflict: PASS WITH RETAINED CONFLICT

- npm bulk endpoint, corrected name-keyed payload (re-verified 2026-11-29; the original empty-query response is not used as evidence): no advisory for `xlsx@0.20.3`.
- OSV exact query: GHSA-4r6h-8v6p-xvw6 / CVE-2023-30533 and GHSA-5pgg-2g8v-p4x9 / CVE-2024-22363; raw ranges contain only `introduced: 0` and no `fixed` event.
- Official SheetJS advisories: GHSA-4r6h / CVE-2023-30533 affects CE through 0.19.2 and is fixed in 0.19.3; GHSA-5pgg / CVE-2024-22363 affects CE through 0.20.1 and is fixed in 0.20.2. Version 0.20.3 is outside both official affected ranges and remediation thresholds.

Adjudication: the two named advisories do not affect the exact 0.20.3 package, so the static candidate is **PASS**, not NEEDS-ADJUDICATION. The original OSV and official-page evidence remains unchanged and must stay in the report (the original npm bulk response is retained only as invalid evidence). Before M2 adds the dependency, re-run the exact advisory queries; if a new advisory affects 0.20.3 on the actual read path without a fixed/mitigated version, this decision no longer applies. This is an exact-version applicability ruling, not a suppression.

## C. `verify:notices` name-only dedupe: DEFECT, NOT A LICENSE-GATE FAILURE

`verify-licenses.mjs` dedupes by package name rather than name@version. Introducing nested `saxes@5.0.1` rewrites the generated notices row from the existing 6.0.0 to 5.0.1 although both ship. Both declare ISC, which is on the allowlist, so Task 3's license gate is not failed. If `doc-word-extractor` is selected for M2, the notices generator must be fixed to report versions before production dependency commit; otherwise notices are incomplete.

**Correction (fix round 1):** the earlier statement "each installed package retains its own license file" is **false for `saxes@5.0.1`**. `doc-word-extractor/closure-inventory.log` records `licenseFile:false`, and `doc-word-extractor/native.json` lists no LICENSE/NOTICE/COPYING file in that tarball. The declared SPDX ISC keeps `verify:licenses` green, but if `doc-word-extractor` is selected, M2 must add ISC copyright/permission notice handling for `saxes@5.0.1` (license text or equivalent notice) **before** the dependency commit. This is an M2 notice obligation, not a current gate failure. No silent waiver of either the generator defect or the missing notice.

## D. Static outcome consumed by later tasks

- `doc-word-extractor`: PASS, with C's notices fix and `saxes@5.0.1` ISC notice handling as M2 prerequisites if selected.
- `doc-cfb-clx-pcd`: PASS.
- `xls-sheetjs-0-20-3`: PASS under B, with exact advisory recheck required before dependency commit.
- `xls-cfb-biff`: PASS.
- `ppt-cfb-current-persist`: PASS.
- Three parser:none targets remain uninstalled and require independent detector/matrix evidence in Task 4.

The corrected advisory pass introduces no candidate-level change: all five closures return the same 43 advisory records as the 721-pair baseline (Critical 0 / High 24 / Moderate 16 / Low 3; 10 affected package names), and zero advisories are introduced or upgraded by any candidate. Those baseline High/Critical records are **pre-existing repository risk**, not waived by this file and not attributed to any candidate; they require separate remediation tracking outside Task 3.

Task 4 may now test the five real candidates and three fail-closed targets. Static PASS does not assert that a parser can satisfy any sample row.
