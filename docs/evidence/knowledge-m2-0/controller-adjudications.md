# M2-0 Task 3 controller adjudications

- Date: 2026-11-29
- Base evidence commit: `07729edba8`
- Scope: static gate only; no parser matrix, packaged Worker, or production dependency is approved by this file.

## A. Advisory gate substitution: ACCEPTED

The literal command `corepack yarn npm audit --recursive --environment production --severity high --json` is not a valid gate in this workspace:

- repository root declares no production dependency, so Yarn posts an empty `{}` payload and exits 0;
- workspace-scoped and `--all` forms abort on a Yarn 4.18 internal assertion caused by the existing `file:` + root `resolutions` bridge;
- a synthetic `lodash@4.17.20` positive control with the same CLI and flags reports two High advisories, proving the client itself works.

Evidence: `audit-tooling-trace.log`, `baseline-production-audit.log`.

Accepted substitute for this gate: POST the complete production closure to the same npm bulk advisories endpoint that Yarn uses, query every introduced package at its exact version through OSV, retain raw responses/status, and compare against the baseline closure. Fetch/query failure remains NOT-EVALUATED. This is a tooling workaround, not a waiver of high/critical advisories. The empty root command must never be cited as a clean audit.

## B. SheetJS 0.20.3 advisory conflict: PASS WITH RETAINED CONFLICT

- npm bulk endpoint: no advisory for `xlsx@0.20.3`.
- OSV exact query: GHSA-4r6h-8v6p-xvw6 / CVE-2023-30533 and GHSA-5pgg-2g8v-p4x9 / CVE-2024-22363; raw ranges contain only `introduced: 0` and no `fixed` event.
- Official SheetJS advisories: GHSA-4r6h / CVE-2023-30533 affects CE through 0.19.2 and is fixed in 0.19.3; GHSA-5pgg / CVE-2024-22363 affects CE through 0.20.1 and is fixed in 0.20.2. Version 0.20.3 is outside both official affected ranges and remediation thresholds.

Adjudication: the two named advisories do not affect the exact 0.20.3 package, so the static candidate is **PASS**, not NEEDS-ADJUDICATION. The original OSV/npm/official evidence remains unchanged and must stay in the report. Before M2 adds the dependency, re-run the exact advisory queries; if a new advisory affects 0.20.3 on the actual read path without a fixed/mitigated version, this decision no longer applies. This is an exact-version applicability ruling, not a suppression.

## C. `verify:notices` name-only dedupe: DEFECT, NOT A LICENSE FAILURE

`verify-licenses.mjs` dedupes by package name rather than name@version. Introducing nested `saxes@5.0.1` rewrites the generated notices row from the existing 6.0.0 to 5.0.1 although both ship. Both are ISC and each installed package retains its own license file, so Task 3's license gate is not failed. If `doc-word-extractor` is selected for M2, the notices generator must be fixed to report versions before production dependency commit; otherwise notices are incomplete. No silent waiver of the reporting defect.

## D. Static outcome consumed by later tasks

- `doc-word-extractor`: PASS, with C's notices fix as an M2 prerequisite if selected.
- `doc-cfb-clx-pcd`: PASS.
- `xls-sheetjs-0-20-3`: PASS under B, with exact advisory recheck required before dependency commit.
- `xls-cfb-biff`: PASS.
- `ppt-cfb-current-persist`: PASS.
- Three parser:none targets remain uninstalled and require independent detector/matrix evidence in Task 4.

Task 4 may now test the five real candidates and three fail-closed targets. Static PASS does not assert that a parser can satisfy any sample row.
