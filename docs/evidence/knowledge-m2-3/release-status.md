# Knowledge Base M2-3 — Release Gate and Package Evidence

- Date: 2026-12-07
- Branch: `feat/knowledge-base-m2-3-embedding-hybrid-search`
- Code HEAD (headless gate): `323cc0d44d` (`test(knowledge): boot public-endpoint fallback fixture disabled`; full root gate exit `0` on this committed HEAD, Desktop 5,797 passed / 15 skipped (5,812); supersedes the `3a5bb25d56` anchor, identical counts)
- Packaged evidence SHA: `c0a513a16b` — refreshed by the Gemini 4 calibration wave (`## 2`, `## 3` rebuilt/re-run on this HEAD); the prior `cb721410f9` package delta and smoke are superseded
- Package baseline: `e1daae8403` (merge-base of `master` and HEAD; the docs commit is not on `master`)
- Host: macOS arm64 (os 27.0.0), Node `v22.23.2` (`node -v` on the shell PATH this run used), Yarn `4.18.0` via Corepack
- Status vocabulary: `PASS` / `PARTIAL` / `PENDING` / `BLOCKED` only. No item was fabricated or upgraded.

## 1. Headless gates (executed sequentially on Code HEAD `9c7348f6f3`)

| Command | Exit | Result |
| --- | --- | --- |
| 13 targeted knowledge/settings spec files (`vitest run ...`) | `TARGETED_13_EXIT=0` | 13/13 files, 351/351 tests passed, 0 failed, 0 skipped |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check` (full root gate, includes `build` + 6-project `typecheck` + `verify:*` + all workspace tests) | `YARN_CHECK_EXIT=0` | Desktop 363/367 files passed (4 skipped), 5,790 passed / 15 skipped (5,805), 0 failed; `dsh-community-market` 13/303; `market-server` 14/244; `update-server` 5/88; `agent-catalog-server` 7/112; all `node --test` suites (incl. `verify:host` 62/62, `catalog-signing` 13/13, `agent-package-format` 35/35, `skill-format` 50/50, `agent-catalog-admin` 15/15) 0 failed |
| `git diff --check` | `DIFF_CHECK_EXIT=0` | PASS (`git status --short` clean) |

Note: An earlier headless run on `cb721410f9` (347/347 targeted; 5,786/5,801 Desktop) was superseded by the `9c7348f6f3` rerun above after final-review fixes (`0b05de8d8c` +3 tests, `9c7348f6f3` +1 test). No unverified local-only log files are referenced.

## 1.1 Gemini 4 calibration wave gates (2026-12-06/07, committed HEAD `c0a513a16b`)

Closes `G4-I1`–`G4-I3` and `G4-M1`–`G4-M5` from the independent Gemini 4 re-review (code review `## 四`, calibration `## 五`). The full root gate was first run on the pre-commit fix tree and then re-run on the committed HEAD `c0a513a16b` (identical counts, exit `0`); `git diff --check` exit `0`, working tree clean at commit.

| Command | Exit | Result |
| --- | --- | --- |
| 27 knowledge/settings spec files (`vitest run tests/huaanwork-host/knowledge-*.spec.ts tests/client-huaanwork/settings.spec.ts`; superset of the 13 targeted and Gemini's 16 suites) | `0` | 27/27 files, 740/740 tests passed, 0 failed, 0 skipped; two consecutive clean runs |
| `corepack yarn workspace dsh-plugin-huaanwork typecheck` (6 tsc projects) | `0` | all green |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check` (full root gate) | `YARN_CHECK_EXIT=0` | Desktop 363/367 files passed (4 skipped), 5,796 passed / 15 skipped (5,811), 0 failed (+6 tests vs `9c7348f6f3`: hybrid restore/continuation 2, redirect-blocked 1, create compensation 1, embedder trim 1, settings LAN gate 1); `dsh-community-market` 13/303; `market-server` 14/244; `update-server` 5/88; `agent-catalog-server` 7/112; `verify:closure` 316 nodes, `verify:bundled` 156 files / 10 bundled, `verify:licenses` 705 packages / 10 bundled, `verify:operations` 7/18, `check:whitespace`, `check:layout` all pass |
| `git diff --check` | `DIFF_CHECK_EXIT=0` | 0 whitespace/conflict errors |

Honesty note: one intermediate 27-suite run showed a single uncaptured timing failure (output tail only); two subsequent full runs and isolated reruns were clean, and the full root gate passed on the same tree. macOS packaged evidence (`## 2`, `## 3`) was refreshed on `c0a513a16b` below.

## 1.2 Post-review backoff-guard gate (2026-12-07, committed HEAD `ed742d23bc`)

Closes the deferred task-review minor "requeue-vs-backoff": a `scheduleKb` requeue recorded while a batch is in flight no
longer bypasses backoff after that batch fails, and no orphaned retry timer survives (`clearBackoffTimer` on
`enqueue`/`clearFailure`; the requeue fast-path is skipped while the entry is in `backoff`).

| Command | Exit | Result |
| --- | --- | --- |
| 2 affected spec files (`vitest run tests/huaanwork-host/knowledge-embedder.spec.ts tests/huaanwork-host/knowledge-embedding-storage.spec.ts`) | `0` | 2/2 files, 52/52 tests passed (embedder 44 incl. the new fake-timer backoff spec; storage 8 with the idle assertion moved inside `waitFor`) |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check` (full root gate) | `GATE_EXIT=0` | Desktop 363/367 files passed (4 skipped), 5,797 passed / 15 skipped (5,812), 0 failed (+1 test vs `c0a513a16b`: the requeue-vs-backoff spec); `dsh-community-market` 13/303; `market-server` 14/244; `update-server` 5/88; `agent-catalog-server` 7/112; `verify:host` 62/62, `catalog-signing` 13/13, `agent-package-format` 35/35, `skill-format` 50/50, `agent-catalog-admin` 15/15; `verify:closure` 316 nodes, `verify:bundled` 156 files / 10 bundled, `verify:licenses` 705 packages / 10 bundled, `verify:operations` 7/18, `check:whitespace`, `check:layout` all pass |
| `git diff --check` | `DIFF_CHECK_EXIT=0` | 0 whitespace/conflict errors; `git status --short` clean after the gate |

Packaged evidence (`## 2`–`## 4`) was not rebuilt on this HEAD; it remains anchored on `c0a513a16b` and predates this
product fix (see `## 8`).

## 1.3 CI gitleaks fixture-entropy fix gate (2026-12-07, committed HEAD `3a5bb25d56`)

PR #42's first CI run failed only the `gitleaks` job (all product jobs passed): `generic-api-key` flagged the
high-entropy fictional fixture keys `sk-test-abcdef123456` (line 507) and `rotated-key-123456` (line 1380) in
`knowledge-embedder.spec.ts`. Fixed at the trigger source per repo convention (no rule/allowlist relaxation):
`sk-test-key` / `rotated-key` (Bearer assertion updated in lockstep; rotation semantics unchanged — the initial
config key is empty).

| Command | Exit | Result |
| --- | --- | --- |
| `gitleaks detect --no-git --redact --config .gitleaks.toml --verbose` (CI-pinned `8.30.1` darwin-arm64 binary, tracked working tree exported without the `deepseek-harness` submodule, matching the CI checkout scope) | `GITLEAKS_EXIT=0` | `no leaks found` (124.05 MB scanned); the pre-fix tree reproduced exactly the 2 CI findings |
| `vitest run tests/huaanwork-host/knowledge-embedder.spec.ts` | `0` | 44/44 passed |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check` (full root gate) | `GATE_EXIT=0` | Desktop 363/367 files, 5,797 passed / 15 skipped (5,812) — identical to `ed742d23bc`; all other workspace/verify legs unchanged and passing |
| `git diff --check` | `DIFF_CHECK_EXIT=0` | 0 errors; working tree clean after the gate |

## 1.4 Linux CI backfill-race fix gate (2026-12-07, committed HEAD `323cc0d44d`)

PR #42's second CI run (gitleaks now green) failed only the Linux `check` job: one test,
`knowledge-hybrid-search.spec.ts > marks fts-fallback when allow_network=false blocks a public endpoint without
sending a request`, asserted `requestCount()===0` but saw `1`. Root cause (test fixture race, product correct):
the fixture boots `enabled=true` against the local fake server, so `host.create`'s G4-I3 compensation
`scheduleEmbedding` queues a backfill pump whose async `listMissing` Worker round-trip can resolve after the
fixture's direct `upsertDocument` adds the 4 un-embedded chunks; on Linux CI timing the pump then legitimately
fetches the local server, and the zero-request assertion miscounts that backfill batch as a query leak. macOS
timing consistently lets the pump see 0 chunks during the create/sync awaits (20/20 local stress passes pre-fix).
Fix: boot the fixture `enabled=false` (the sibling disabled-config test's pattern) so `completeEmbeddingContext`
returns null and no local pump is scheduled; the test still enables the public config for the search itself.

| Command | Exit | Result |
| --- | --- | --- |
| `vitest run tests/huaanwork-host/knowledge-hybrid-search.spec.ts` (full file) | `0` | 21/21 passed |
| same test `-t` filter ×10 local stress | `0` | 10/10 passed |
| `env -u ELECTRON_RUN_AS_NODE corepack yarn check` (full root gate) | `GATE_EXIT=0` | Desktop 363/367 files, 5,797 passed / 15 skipped (5,812) — identical to `3a5bb25d56`; all other legs unchanged and passing |
| `git diff --check` | `DIFF_CHECK_EXIT=0` | 0 errors; working tree clean after the gate |

Linux-specific timing was not reproducible on macOS; the fix removes the race structurally (disabled boot ⇒ no
create-scheduled local pump) rather than relying on timing. PR CI re-runs the Linux `check` job on the final SHA.

## 2. Package size delta — macOS arm64 (refreshed on `c0a513a16b`, Gemini 4 calibration wave)

Baseline inventory `30,561` files / `915,563,996` B; candidate `30,563` files / `915,742,177` B
(`fileCount`/`totalBytes` of the two inventory JSONs below; the packaged smoke independently reports the same candidate totals).

| Gate | Threshold | Measured | Result |
| --- | --- | --- | --- |
| `addedFiles` | ≤ 1,500 | 12 | PASS |
| `addedBytes` | ≤ 134,217,728 | 3,614,665 | PASS |
| `removedFiles` | = 0 | 10 | **FAIL as strictly worded** — all 10 are content-hashed tsdown chunk renames (`lib/{routes,sessions,settings,skills,storage-client}-<hash>.js` plus their `.js.map`); each removed path is replaced by a newly hashed chunk, and the `sessions`/`skills` pairs have identical byte sizes. No source, asset, or dependency deletion; this is bundler hash churn inherent to any code change. |
| `nativeViolations` | = [] | raw 1 → 0 with the tool's documented allowance | Raw measurement flags `node_modules/fs-ext/prebuilds/darwin-arm64/electron.abi149.node` (rebuilt, identical 62,312-byte size, different hash). With `--allow-rebuilt-preexisting-native` (measure.mjs flag; M2-0 precedent in `docs/evidence/knowledge-m2-0/package-delta.json`) it is classified as an allowed identical-size rebuild and `nativeViolations` is empty. |

- `budgetViolations`: `[]`; `changedFiles`: 16; `changedBytes`: +144,635; `netBytes`: +178,181.
- Added payload is the new `lib/embedding-math-<hash>.js` module (+`.map`) and the renamed chunks; changed files include
  `lib/client.js` (+19,804 B), `lib/huaanwork-host/index.js` (+31,571 B), `lib/huaanwork-host/knowledge/storage-worker.js` (+10,288 B),
  and four `skills/nuwa-skill/*` text deltas totaling +971 B. Those four are local line-ending residue, not source change and
  not dependency movement: the main worktree's tracked `skills/nuwa-skill/{SKILL.md,LICENSE,assets/banner.svg,scripts/download_subtitles.sh}`
  are CRLF on disk (Git-clean because `.gitattributes` `* text=auto eol=lf` normalizes them), while the baseline worktree's fresh
  checkout is LF. The four byte deltas equal the CRLF line counts exactly (+663/+21/+232/+55 = +971 B), the baseline inventory
  hash equals the `e1daae8403` LF blob (`29cbfe1f…`), and the candidate hash equals the CRLF working-tree file (`904d0438…`).
  The candidate build packaged them from the main worktree as-is. `dshmarket` is `1.85.2` at both SHAs, and no branch commit
  touches `dsh-plugin-huaanwork/skills` or any manifest/lockfile; a clean-worktree candidate rebuild would drop these four entries.
- Build hygiene note: the first candidate build accidentally packaged a stale `darwin-x64` fs-ext prebuild left in local
  `node_modules` (dated 2026-11-29; `prepare-fs-ext` does not cross-compile). It was removed and the candidate rebuilt, so that
  residue is not in the recorded delta. The four `skills/nuwa-skill/*` CRLF entries above remain in the delta as disclosed local
  line-ending residue; packaging from a clean worktree would drop them.
- Evidence JSON: `package-baseline-darwin-arm64.json`, `package-candidate-darwin-arm64.json`,
  `package-delta-darwin-arm64.json` (raw, `ok=false`), `package-delta-darwin-arm64-allowed-rebuild.json`
  (allowance applied; still `ok=false` solely from the removal gate above).

Package delta status: **PARTIAL** — file/byte budgets PASS; the strict `removedFiles=0` gate is not met due to hashed chunk
renames, and `nativeViolations=[]` holds only under the documented identical-size rebuilt-prebinary allowance.

Windows x64 package-size delta: **`PACKAGED-PENDING`** — no Windows host in this run, so the same
`addedFiles<=1500` / `addedBytes<=134217728` / `removedFiles=0` / `nativeViolations=[]` gates were not measured on a
Windows package (Task 6 step 3.2). This row changes no other status.

## 3. Packaged runtime smoke — PASS on `c0a513a16b` (Gemini 4 calibration wave refresh)

Command (against the freshly built candidate, `asar:false` directory layout):

```
env -u ELECTRON_RUN_AS_NODE ELECTRON_RUN_AS_NODE=1 \
  dsh-plugin-huaanwork/dist/mac-arm64/HuaAnWork.app/Contents/MacOS/HuaAnWork \
  dsh-plugin-huaanwork/dist/mac-arm64/HuaAnWork.app/Contents/Resources/app/lib/packaged-runtime-smoke.js
```

Exit `0`; output ends with `[knowledge-smoke] package files=30563 bytes=915742177 canvasBytes=0 disposeMs=1.3` and
`DSH_PACKAGED_RUNTIME_OK`. Full log: `packaged-smoke.log` (trailing whitespace scrubbed for `check:whitespace`). This covers packaged knowledge worker extraction (corrupt `.asar`
isolation, Chinese CID PDF), storage open/upsert, zero `@napi-rs/canvas` bytes, and knowledge-worker dispose `1.3 ms` < 1,000 ms.

Additional packaged probe (same candidate): `.sdd/knowledge-m2-3-probe/packaged-embedding-probe.mjs` (git-excluded evidence tooling)
exercised the packaged storage-worker embedding ops (openKb schema v2, upsert, resolve, putBatch, listMissing, vector Top-K,
dims selection/switch-back) through the sealed bundle: `M23_PACKAGED_EMBEDDING_PROBE_OK checks=10 shutdownMs=0.4`, exit `0`.

## 4. Real-app acceptance matrix

Executed 2026-12-07 on the packaged candidate `c0a513a16b` (macOS arm64), isolated temp `DSH_HOME`/`--user-data-dir` + CDP 9333.
Evidence: `acceptance/facts.json` + cropped screenshots in `acceptance/` (sidebar removed; no api_key shown).
Chat turns used the real public `deepseek-flash` endpoint (`allow_network=true`); the embedding endpoint was a controllable
local fake `/v1/embeddings` on `127.0.0.1` (LAN loopback, switchable dims/mode/autoSwitch) — **not** a physical LAN
Ollama/vLLM nor a real embedding model, so semantic recall quality is not claimed; the vector-arm participation, four-state
machine, drift/drain/capacity mechanics are exercised in the real packaged app. Single-chunk backfill batches send a string
`input` per the OpenAI spec (the fake server counts those as queries).

| Item | macOS arm64 | Windows x64 |
| --- | --- | --- |
| 启停与门禁 (default `enabled=false` keeps config with zero requests; incomplete fields zero requests; `allow_network=false` local/`127.0.0.1`/`*.local` reachable, public/`.internal` blocked with permission jump) | **PASS** — A1 disabled default zero requests; A2 enabled-incomplete `配置未完整` zero requests; A3 loopback test `连接成功：维度 1024 · 延迟 6 ms`; A4 public endpoint `网络被拦截` + LAN warning + permission jump navigates to 权限 | BLOCKED — no Windows host in this run; Windows packaged gates remain blocked since M1-3/M2-2 |
| 四态检索与引用芯片/预览 (`<95%` → `fts-backfilling`, ≥95% → `hybrid` with non-literal recall, model stopped → `fts-fallback`, disabled → `fts`; chips and preview show the four Chinese states) | **PASS** — session-log `searchMode` hybrid×4 / fts-backfilling / fts-fallback / fts; preview badges 混合检索 / 全文检索 · 向量回填中 / 全文检索 · 向量不可用 / 全文检索; disabled turn issued zero endpoint requests; non-literal query recalled via the vector arm (fake unit vectors — mechanism, not semantic quality) | BLOCKED — no Windows host |
| dims 漂移与历史切回 (same model 1024→1536 re-embeds only missing rows and never fakes `hybrid`; switching back to 1024 reuses old vectors) | **PASS** — 1024 full coverage → 1536 targeted backfill; **G4-I1 masking state reproduced** (1536 16/20 newer + 1024 20/20 older) → switch-back immediate `hybrid` with zero re-backfill writes (batches constant); both dims rows retained | BLOCKED — no Windows host |
| 维护排空 (rebind/rebuild/retrySkipped/remove drain in-flight backfill first; Windows file-lock residue after delete/rebuild) | **PASS (rebuild + remove)** — rebuild completed <1 s with a hung batch in flight (old vectors cascade-cleared, hang aborted+drained); remove completed <3 s with in-flight backfill (registry + directory gone). rebind/retrySkipped drain covered by headless specs, not GUI-exercised this run | BLOCKED — no Windows host; file-lock check is Windows-only |
| 退场 1 秒预算 | **PASS** — full-app `Cmd+Q` with 100k vectors: 691 ms (run 1) / 487 ms (run 2, relaunched with same data), both < 1,000 ms; knowledge-worker dispose 1.3 ms inside packaged smoke | BLOCKED — no Windows host |
| 容量与性能 (`index.sqlite`/WAL bytes, scan timing, serialized FTS, RSS; 50k×1024 reference) | **PASS** — 2000 files → exactly 50,000 chunks, 50k×1024 backfill ~105 s; `index.sqlite` 959,750,144 B / WAL 6,044,072 B; `kb_search` scan 592 ms (hybrid); Host RSS 472.4 MB; model switch bge-m3→bge-m3-v2 adds second 50k (100k rows), sqlite → 1,200,918,528 B (+241,168,384 B old-row retention), RSS 445.1 MB | BLOCKED — no Windows host |

Native directory picker (M1-3 unverified observation): **PASS** in packaged launch — the macOS chooser is an
`osascript -l JavaScript` JXA `NSOpenPanel` owned by the `osascript` process (Accessory policy); drive by setting process
`"osascript"` frontmost then ⌘⇧G / paste / Return / Return. Create flow verified (`acceptance/KB-created.png`).

## 5. Referenced prior evidence (statuses unchanged)

- M2-1 advisory re-check and boundary closure: `docs/evidence/knowledge-m2-1/advisory-recheck.md`,
  `advisory-recheck.json`, `advisory-recheck-closure.json`, `boundary-audit.md`. This cycle has zero dependency changes, so
  these were cited, not rerun as a new feature task.
- The 30 synthetic Office samples are the M2-1 headless regression, not `E2E-REAL`; real Microsoft Office VM multi-version,
  real encryption, and complex headers/footers/text boxes remain `BLOCKED/PENDING`.
- M2-2 macOS packaging/off-screen-zero-egress/public VLM/restart/exit evidence:
  `docs/superpowers/plans/2026-12-04-knowledge-base-m2-2-code-review.md` §§8, 10.7, 11. Physical-LAN VLM stays `PARTIAL`; all
  Windows packaged/UI/size/endpoint/release gates stay `BLOCKED/PENDING`. Nothing here upgrades those statuses.

## 6. R-4 capacity debt (explicit statement)

- No automatic GC of embedding rows whose `model_key` no longer matches the active model: switching models leaves old rows in
  place (dims drift is handled by targeted re-embedding, not cleanup).
- `index.sqlite` (and its `-wal`) lives in the user profile, not in the installer; installer size is measured separately above.
- Rebuild reclaims derived vectors for the active model. No LRU eviction and no size-alert/quota behavior is claimed in this
  release.

## 7. Known platform-conditional skips

- Step 1 targeted M2-3 suites: 0 skipped — every new M2-3 test ran.
- Step 2 full gate (`## 1.2`, post-review backoff guard): 4 skipped files / 15 skipped tests out of 367 files / 5,812 tests (`windows-console-host.spec.ts` 2,
  `host-liveness-win.spec.ts` 1, `huaanwork-migration-smoke.spec.ts` 1, `market-smoke-live.spec.ts` 2 — Windows-only suites
  and opt-in live smokes; plus in-file platform-conditional skips in `shell-environment` 1, `desktop-runtime-environment` 4,
  `package` 1, `safe-mode` 1, `typo-check-pwsh-extract` 1, `windows-volume-diagnostics` 1 — Windows/root semantics on macOS).
  None of the skipped items is an M2-3 test.

## 8. Status statement

- Merging with remaining `PENDING`/`BLOCKED` items (Windows x64, real Office VM `E2E-REAL`, physical-LAN real embedding) requires explicit Owner confirmation (following M2-2 precedent) and is not a release `PASS`. This document records the evaluated evidence only; macOS packaged evidence (`## 2`–`## 4`) is anchored on `c0a513a16b` (predating only the post-review `embedder.ts` `requeued`-vs-`backoff` guard fix), and pre-release re-packaging and re-verification on the final commit remain mandatory.
- `Waived` was not granted; no Owner ruling was made in this task, so no waiver is claimed.
- The baseline worktree `.sdd/knowledge-m2-3-baseline` (at `e1daae8403`) is a local temporary artifact, ignored via
  `.git/info/exclude` on this machine, and was removed after the inventories were captured. Cross-machine reruns must ignore
  or remove it themselves.
