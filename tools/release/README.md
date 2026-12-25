# Versioned 3.131.0 release tooling

These scripts regenerate the 3.131.0 evidence chain from a clean checkout. They
replace the former git-ignored copies under `game/artifacts/p4-tools/`.

## Role definitions

- **source-fix commit**: `01a99a7ede8292087ad618134ac3972de49188bf`, the Prompt 7
  world-content player fixes. The landscape rule resolves each cell and region
  headline on a repeating 2x2 priority tile (at most 17 cells, four deep) with
  an 8-neighbour repeat discount, five-probe region pools and a lazy chunk cell
  grid, so the frontier sweep shows 16 of the 29 landscapes across 46 visited
  cells with no run longer than 2 cells and 10 region headlines; each cold
  chunk resolves at most 17 cell choices, four levels deep, inside the sliced
  bake, and the live exploration window stayed inside the 55 ms p95 / 50
  long-task budget on both hosts. Walking onto a hidden site reveals it
  on its own bounded ground pass, natural wonders draw by landscape affinity in
  wider placement windows, each of the 47 site types has a distinct pictogram
  in three zoom bands with resolved rings, and the Explore deck section sits
  under the Royal expeditions intro with a marker key, N of M known counters and
  a REGIONS EXPLORED counter.
- **runtime commit** (`RT`): `7e97349627d5342a454ac1f60496dea02b077ea9`, the
  committed-tree spec-coverage anchor that both hosts served. It lands on
  `01a99a7e` and changes only the audit metadata in
  `js/generated/spec-coverage.js` plus release tooling, so it shares the
  `01a99a7e` runtime tree. `summary.runtimeCodeCommit` names `01a99a7e`, the
  last commit that changed shipped game code or assets.
- **measured app commit** (`R`): `7e97349627d5342a454ac1f60496dea02b077ea9`, the
  runtime-equivalent anchor that both hosts served during every live capture
  and low-end session.
- **evidence commit** (`E`): `feba85022439607ea0b90246f15d9dcac282506a`, the commit that first adds this register's
  six low-end sessions, the live captures under `live-*-7e973496/`, both Prompt 7
  world-content proofs under `artifacts/p7-world-content/live-*-7e973496/`,
  `runtime-equivalence-7e973496.json` and the refreshed summary.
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
  outputs, this README and the restored strict evidence gate. It does not
  change gameplay runtime behaviour or the captured proof results.
- **previous anchors**: measured app commit
  `08f280ade0ea87fd6f6c1876918f0c6c67fecdb9` and evidence commit
  `54c8812a4d347066702755982f10717eadcac150` from the prior 3.131.0 closing
  register, with its follow-up proof fix
  `468b44a2b59b34118c64b84385334850b23f4dd0`.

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
   node tools/release/sync-summary-audit.mjs feba85022439607ea0b90246f15d9dcac282506a <suiteTests>
   KAC_RUNTIME_CODE_COMMIT=<RT> KAC_SERVED_VERSION_COMMIT=<R> \
     node tools/release/build-runtime-equivalence.mjs <R> 3.131.0 artifacts/player-session-final/runtime-equivalence-<R8>.json feba85022439607ea0b90246f15d9dcac282506a
   python3 tools/release/finalize-docs-131.py feba85022439607ea0b90246f15d9dcac282506a <RT> 01a99a7ede8292087ad618134ac3972de49188bf <R8> <suiteTests> <R>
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
     node tools/release/build-runtime-equivalence.mjs <HEAD> 3.131.0 /tmp/runtime-equivalence-final.json <R> feba85022439607ea0b90246f15d9dcac282506a
   ```
