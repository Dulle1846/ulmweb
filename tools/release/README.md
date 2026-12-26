# Versioned 3.131.0 release tooling

These scripts regenerate the 3.131.0 evidence chain from a clean checkout. They
replace the former git-ignored copies under `game/artifacts/p4-tools/`.

## Role definitions

Current state (26 December 2026): the roles below describe the last closed
3.131.0 register (evidence `caca2e82`, closing `4ea77579`). After that register
the branch merged `3b12bc25` (ageing-year household repair and the 44 px notice
close) with `fa60eca2`, re-anchored the spec audit at `2c3bbb7b` and staged the
live-capture gate at `d3ec3fa4`. On top of that sit the save-format commits
`8449271b` and `995c0714`, the save chip grace window `65bf1a6d` with the building
filter empty state recorded at `c1a70a7b`, the committed-tree audit `b2060dbd`,
the Prompt 8 audit commit `af147849`, the climate stress test and audit
regeneration `a6abf34b`, the committed-tree audit `ded9f7a8` and the Prompt 8
live-run record `eb2e2711`.

On top of `eb2e2711` sits the Prompt 8 follow-up commit `a56e8930` and its
pixel-lock fix `fec2909f` (building art and the gap-strip preview stay drawn
during a low-end pan; the first pass cut both and the phone pixel-lock proof
rejected it):

- **Single expedition ledger (save schema 20, migration 19).** The legacy
  top-level `state.expeditions` block is folded into `state.exploration.royal`
  and removed from state defaults, snapshot, restore and validation; a save that
  carried both blocks keeps the more advanced copy of every site, frontier site,
  history report and lore fragment. The royal survey panel now also offers
  known, unresolved frontier atlas sites (`frontier:<siteKey>`) and runs them
  through the same expedition path. `validateExplorationSnapshot` validates the
  royal block through `validateExpeditionsState`.
- **Chunk-change autosave for resident chunks.** `js/world/chunk-persistence.js`
  exports `notifyChunkChanged` and `notifyTileChanged`; `placeRoad`,
  `placeBridge` and `removeRoad` call it after `bumpRevision()`. A road built
  through the player UI in a frontier chunk that stays resident is now persisted
  by the existing debounced batch save (`queueChunkSave`, 3.5 s debounce, then
  the shell's idle autosave) instead of waiting for an eviction or the page-exit
  save. The lifecycle proof flow (b) records the chunk state and residency at
  the moment the save lands (`roadChunk`) and keeps the `indexHashMatched`
  check; failure output prints a structured `waitDetail` instead of a duplicate
  hash text.
- **Low-end frame thrift (budgets unchanged).** Prefetch planning, the
  planned-chunk prefetch, the local builder slice and the bake slice of newly
  entered chunks are deferred during a low-end pan; low-end chunk bakes use
  smaller batches; the local builder's forward-progress floor is 8 samples;
  materialisation slices (0.7 ms), the detail build frame budget (3 ms) and
  overlay slice (1.4 ms), annual-maintenance land/economy slices (1.4 / 1.2 ms),
  the diagnostic streaming snapshot (420 ms), the minimap refresh (6 s) and the
  HUD rebuild (2.5 s) are throttled on low-end; world-content markers are
  skipped on moving and thrift frames; carrier `walkableCandidates` builds the
  villager-occupied tile set once and caps its list at twelve ring tiles on
  every profile and every caller (the carrier rejoin path passes
  `maxEnds: 18` and still receives at most those twelve collected tiles).
  Building art
  and the gap-strip preview stay drawn on every profile: the pixel-lock proof
  rejects cutting them. The p4 playtest now records `performance.phaseStats` per
  action phase. `tests/browser/p4-player-playtest.mjs` budgets are unchanged
  (55 ms p95; 50 long tasks on `mobile-low`, 100 on `desktop`).

The runtime tree is 600 files with runtime hash
`40b57be9c037768ff078d14f56423ffc23ab723db4cc1e591bb057c8a145db22`. The
committed-tree spec audit generated at `6566aa7c` (source hash `55ea1c3c…`)
reports 1916 of 1916 points implemented. The scoped live-capture marker names
`stagedCommit` `6566aa7c` and that runtime hash, so staging stays on only while
the current source runtime matches the hash. Against the `991ca126…` tree the
only shipped-file change is the `walkableCandidates` code comment in
`js/systems/logistics.js` (the twelve-tile cap applies to every profile and
to the carrier rejoin path that passes `maxEnds: 18`); the behaviour is
unchanged. On the previous deployed build `4317f417` (served by both hosts at
capture time, deployment receipt `success`: 2,373 tests, 2,372 pass, 0 fail,
1 skipped) the live chunk-persistence-lifecycle proof passes all 11 phases
(`artifacts/chunk-persistence-lifecycle/live-canonical-4317f417/proof.json`;
flow (b) `landed: true`, `indexHashMatched: true`, road chunk resident at save,
58 chunks restored) and the live p4 mobile-low player playtest passes the
unchanged budget (frame p95 50.1 ms <= 55, 48 long tasks <= 50, draw p95
11.3 ms; `artifacts/p4-playtest/live-canonical-4317f417/mobile-low.json`). The
live desktop playtest keeps the long-task budget (64 <= 100, draw p95 7.9 ms)
but its frame p95 was 66.7 ms against the 55 ms budget on the best of four
attempts on the shared VM (66.7-100 ms across attempts); that budget stays
open (best of four attempts; the four attempts measured p95 66.7-100 ms and
64-187 long tasks). The kept runs are in
`artifacts/p4-playtest/live-canonical-4317f417/`, the other attempts in
`artifacts/p8-audit/live-attempts-4317f417/`, and the measured numbers are in
`game/docs/PROMPT8_AUDIT.md` ("Follow-up measurements"). CI on `026b2392` (the
complete harness fix set, run 52013723999) passes all three browser jobs: the
Chromium job log shows all eight scripts passing (lifecycle `RESULT PASS` at
687.7 s, rare landmark settled after 10.8 s and 1.6 s). CI on `a10cf93b`
(artifacts-only record commit, same runtime tree and test code, run 52017828698)
fails its Chromium job: the unchanged `Rare landmark visible-bake guard` prints
no output and is stopped at `run-e2e.mjs`'s 720 s per-script limit, while the
frontier guard and the lifecycle proof (`RESULT PASS` at 702.2 s, flow (h)
`storeClean: true`) pass in the same job. The CI frontier failure (`bce2474d`
before and `e582e324` after the harness fixes) is the same
`landscape-0.18-diagonal` leg: a synchronous save long task in `main.js`
(`saveBakeMs` 333.1 / 238.7, 809 / 746 ms at 4x CPU throttle) inside the
measured pan, which the proof does not excuse; the lifecycle proof runs
688-702 s against the 720 s watchdog. Local proofs on `026b2392` pass (frontier
p95 19.5-24.8 ms, max at most 43.3 ms; lifecycle 11 phases). The pipeline
stopped there: HEAD `a10cf93b` is pushed but not deployed, both hosts still
serve `4317f417` (`991ca126…`), and the live captures, the live numbers and the
closing register for the `40b57be9…` tree are not recorded (see
`game/docs/PROMPT8_AUDIT.md`, "Runtime tree `40b57be9…`").

- **source-fix commit**: `c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95`, the Prompt 7
  marker-layout, landscape-ground and proof-still fixes. The canvas painter and
  `worldContentMarkerSummary` share one layout pass (`worldContentMarkerLayout`)
  that measures labels with the painter's own font, accepts a label plate only
  when it lies whole inside the canvas, clear of the opaque UI plates over the
  map (zoom toolbar, world-map inset, atlas plaque and legend, event notice,
  dialogs) and clear of plates already placed, flips edge labels inward and
  counts only on-screen uncovered markers; the 29 landscape tints are spread
  across hue and value with a 44 percent wash so dune, hill, woodland, coast and
  valley ground read as visibly different regions; the proof driver dismisses
  the queued realm notices until the stage reports clear before sweeping,
  steers the overview camera with the real pan keys onto the busiest cluster of
  known sites, frames still 09 through the GO button and the zoom preset (and
  still 10 too only when the saved view after reload does not already hold the
  resolved site whole inside the canvas with its label), asserts on-screen
  containment and compares four clean-ground signatures. It keeps the bounded
  landscape rule (tolerant
  probes, five-probe region headlines, repeating priority tile, lazy chunk cell
  grid) and the 47-type pictograms in three zoom bands.
- **runtime commit** (`RT`): `9c18d3775db5d08c59a6eae09c637a965c03af17`, the
  Prompt 7 pan-frame marker fix, on top of the committed-tree spec-coverage
  anchor `1a4fd3205091ee65a296cd631644fcb95539d477` (which lands on `c5e8ea5a`
  and changes only the audit metadata in `js/generated/spec-coverage.js` and
  `docs/spec-coverage.json`). During a map pan the shared marker layout places
  no labels, so the paint path now skips the measuring context and reuses the
  last cached overlay rectangles for the canvas instead of reading computed
  styles and bounding rectangles inside the pan frame; the settled frame and
  `worldContentMarkerSummary` still measure with the painter's font and read
  the overlay plates fresh. `summary.runtimeCodeCommit` names `9c18d377`, the
  last commit that changed shipped game code or assets before the closing
  register.
- **proof-fix commits**: `a03a4c7af4a6e51362281accff83189ca02746b5` and
  `e539e19b4bd26fc7d9e22e80da4029a457050258` harden the Prompt 7 proof driver
  (drain the queued realm notices until the stage reports clear, keep the saved
  reloaded-site framing when the resolved site is already whole inside the
  canvas, confirm the GO landing before zooming). They change only
  `game/tests/browser/p7-world-content-proof.mjs`.
- **measured app commit** (`R`): `e539e19b4bd26fc7d9e22e80da4029a457050258`, the
  second proof-driver commit; its shipped runtime tree is the runtime commit's
  tree. Its tree also carries the live-capture staging marker and the
  evidence-gate guard (added in `d273841e4e67c387398ed2d5812a6753063c5085`)
  that stay in place until the closing register. Both hosts served `e539e19b`
  during every live capture and low-end session of this register.
- **evidence commit** (`E`): recorded in `summary.evidenceCommit`, the commit
  that first adds this register's six low-end sessions, the live captures under
  `live-*-e539e19b/`, both Prompt 7 world-content proofs under
  `artifacts/p7-world-content/live-*-e539e19b/`,
  `runtime-equivalence-e539e19b.json` and the refreshed summary.
  `summary.evidenceCommit`, `summary.auditRecordCommit`, the spec-coverage
  metadata and all three release documents name `E`. The new live capture
  directories are gitignored under `/artifacts/*`; this register's captures were
  force-added by the evidence commit `E`, so clean checkouts contain every proof
  file.
- **spec audit anchor**: the evidence commit tree `E`. `npm run spec:audit`
  runs immediately after `E` is committed, on the clean `E` tree, so it stamps
  `sourceState = committed-tree`, `evidenceCommit = E`, current `generatedAt`
  and `baseCommitDate = E` commit date; the closing proof register commits the
  generated `docs/spec-coverage.json`, `docs/SPEC_COVERAGE_AUDIT.md` and
  `js/generated/spec-coverage.js`.
- **closing proof register** (`C`): the closing commit after `E` updates the
  three release documents, the refreshed runtime-equivalence artifact with `E`
  in its shared commits, `summary.json` roles, the generated spec audit
  outputs and removes the live-capture staging marker so the strict evidence
  gate runs again. It does not change gameplay runtime behaviour or the captured
  proof results.
- **previous anchors**: measured app commit
  `7e97349627d5342a454ac1f60496dea02b077ea9` and evidence commit
  `feba85022439607ea0b90246f15d9dcac282506a` from the prior 3.131.0 closing
  register, with its prior proof fixes
  `468b44a2b59b34118c64b84385334850b23f4dd0` and
  `ed81a88e7d78c25b86e9ce6a9391ba93c381853f`.

`js/generated/spec-coverage.js` records the audit of the runtime. Its volatile
audit metadata (`releaseCommit`, `evidenceCommit`, `generatedAt`,
`baseCommitDate`) is normalized out of the runtime content hash and the
`game/js` runtime-tree fingerprint by `game/scripts/runtime-identity.mjs`; the
rest of the module and every other shipped runtime file must match byte for
byte. Both hosts serve every runtime file byte-identical to the source runtime.

## Reproduction sequence

All commands run from the repository root unless noted.

1. Regenerate the spec audit on the clean preview tree, commit the preview
   runtime anchor, push it and wait for its first-attempt browser matrix and
   deployment. `npm run build:runtime` in CI requires
   `sourceState = committed-tree`, so when the working tree still holds the
   commit's own edits set the explicit release override once:

   ```sh
   cd game && SPEC_AUDIT_SOURCE_STATE=committed-tree npm run spec:audit && cd ..
   git add -A && git commit -m "Anchor the committed-tree spec coverage for the Prompt 7 runtime"
   ```

2. After both hosts serve `R` (`version.json` commit equals `R`), capture the
   live proofs. Run the two hosts one after the other (sequentially), not in
   parallel: parallel Chromium captures contend for CPU and can fail the timing
   and stream proofs. Use separate logs/status files:

   ```sh
   KAC_LIVE_HOSTS=canonical KAC_LIVE_LOG=/tmp/live-canon.log KAC_LIVE_STATUS=/tmp/live-canon-status \
     bash tools/release/run-live-131.sh <R>
   KAC_LIVE_HOSTS=mirror KAC_LIVE_LOG=/tmp/live-mirror.log KAC_LIVE_STATUS=/tmp/live-mirror-status \
     bash tools/release/run-live-131.sh <R>
   ```

   Existing non-empty proof files are skipped, so an interrupted runner resumes
   without overwriting completed captures. A failed timing attempt is deleted
   before the retry; frontier, Prompt 6 loop and Crown Zug keep their failure
   JSON when a later attempt passes.

3. Run the six low-end sessions on canonical:

   ```sh
   bash tools/release/run-low-131.sh <R>
   ```

4. Run the Prompt 7 world-content player proof on both hosts:

   ```sh
   bash tools/release/run-p7-131.sh <R>
   ```

   Each host writes `artifacts/p7-world-content/live-<side>-<R8>/proof.json`
   with its screenshots. The runner skips a host whose proof already passed
   and retries a failed attempt up to three times. When a failed attempt wrote
   a proof, the runner keeps it beside the passing proof as
   `proof-failed-attempt-<n>.json`; the docs retry paragraph lists it.

5. Build the runtime-equivalence artifact and committed-tree spec audit, then
   commit the evidence `E` locally:

   ```sh
   KAC_RUNTIME_CODE_COMMIT=<RT> KAC_SERVED_VERSION_COMMIT=<R> \
     node tools/release/build-runtime-equivalence.mjs <R> 3.131.0 artifacts/player-session-final/runtime-equivalence-<R8>.json
   node tools/release/build-summary-131.mjs <R> <R> <suiteTests>
   node tools/release/summarize-p7-131.mjs <R>
   git add -f artifacts/p4-chunk-streaming/live-*-<R8> artifacts/p4-playtest/live-*-<R8> \
     artifacts/chunk-persistence-lifecycle/live-*-<R8> artifacts/frontier-player-proof/live-*-<R8> \
     artifacts/p7-world-content/live-*-<R8>
   git add -A
   git commit -m "Add the 3.131.0 Prompt 7 live captures, runtime equivalence and low-end sessions"
   # Record the new evidence commit hash for the next step.
   ```

6. Regenerate the spec audit at `E` with a clean tree, then refresh the
   runtime-equivalence artifact with `E` in its shared commit list and stamp the
   final roles. The hosts still serve `R` while this runs because `E` is not
   pushed alone:

   ```sh
   cd game && npm run spec:audit && cd ..
   node tools/release/sync-summary-audit.mjs <E> <suiteTests>
   KAC_RUNTIME_CODE_COMMIT=<RT> KAC_SERVED_VERSION_COMMIT=<R> \
     node tools/release/build-runtime-equivalence.mjs <R> 3.131.0 artifacts/player-session-final/runtime-equivalence-<R8>.json <E>
   python3 tools/release/finalize-docs-131.py <E> <RT> c5e8ea5a97e1fa90e1a69bff700669dffcdd6f95 <R8> <suiteTests> <R> a03a4c7af4a6e51362281accff83189ca02746b5
   ```

7. Commit the closing proof register `C` locally, then run the full local suite
   and the strict evidence gate on `C` (the gate validates HEAD as the closing
   register), amend `C` if a check fails and push `C` so `E` and `C` land
   together:

   ```sh
   git add -A
   git commit -m "Close the 3.131.0 Prompt 7 proof register"
   cd game && npm test && npm run verify:evidence && node scripts/spec-audit.mjs --check && cd ..
   ```

8. Wait for the first-attempt `Game Browser E2E` matrix and both deploys, then
   verify `/version.json` and every runtime file on both hosts:

   ```sh
   KAC_RUNTIME_CODE_COMMIT=<RT> KAC_SERVED_VERSION_COMMIT=<HEAD> \
     node tools/release/build-runtime-equivalence.mjs <HEAD> 3.131.0 /tmp/runtime-equivalence-final.json <R> <E>
   ```
