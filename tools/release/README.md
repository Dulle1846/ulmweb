# Versioned 3.131.0 release tooling

These scripts regenerate the 3.131.0 evidence chain from a clean checkout. They
replace the former git-ignored copies under `game/artifacts/p4-tools/`.

## Role definitions

- **source-fix commit**: `35c4eaf0e65364e7621e53867fba5a368f5ded38`, the
  resident-frontier fix. Resident-roster readiness now counts the living
  residents in each frontier chunk, and the stored roster count and flag stay
  in step, so a resident killed during the same year is replaced on
  re-materialisation without sharing a tile.
- **proof-fix commit**: `2b8694e1a04714ba07cb952fb116540381fe1ce1`, a
  test-only commit. The chunk-lifecycle flow H settles pending maintenance
  before it samples the legacy migration fixture.
- **runtime commit** (`RT`): `8fa0b0d70bb56c0396ccb0c19d72cb05d27a2bea`, the
  last commit before the closing proof register that changed a shipped runtime
  file. It ships the regenerated spec-coverage package anchored to the
  7bd27005 runtime tree. That tree includes the resident-frontier fix, the
  road-survey autosave deferral and annual-save guard, the phone tap-target,
  save-quota, hazard-tile-key and courtship-pairing fixes, and the
  chronicle-cap-label and phone card-draw tap-target fixes. Its gameplay
  runtime tree is shared by the measured app commit, the evidence commit and
  the closing proof register.
- **measured app commit** (`R`) and **lifecycle measured commit**:
  `8fa0b0d70bb56c0396ccb0c19d72cb05d27a2bea`, the runtime-equivalent preview
  anchor that both hosts served during every live capture and low-end session.
- **evidence commit** (`E`): `26d9b60006ae35da1a46ff12ab52667cab53a803`, the
  commit that first adds this rerun's six low-end sessions, the live captures
  under `live-*-8fa0b0d7/`, `runtime-equivalence-8fa0b0d7.json` and the
  refreshed summary. `summary.evidenceCommit`, `summary.auditRecordCommit`, the
  spec-coverage metadata and all three release documents name `E`. The new
  live capture directories are gitignored under `/artifacts/*`; this rerun's
  captures were force-added by the evidence commit `E`, so clean checkouts
  contain every proof file.
- **spec audit anchor**: the evidence commit tree `E`. `npm run spec:audit`
  runs on the clean `E` tree, stamps `evidenceCommit = E`, current `generatedAt`
  and `baseCommitDate = E` commit date, and the closing proof register commits
  the generated `docs/spec-coverage.json`, `docs/SPEC_COVERAGE_AUDIT.md` and
  `js/generated/spec-coverage.js`.
- **closing proof register** (`C`): the closing commit after `E` updates the
  three release documents, the refreshed runtime-equivalence artifact with `E`
  in `sharedRuntimeCommits`, `summary.json` roles, the generated spec audit
  outputs, this README and the restored strict evidence gate. It does not
  change gameplay runtime behaviour or the captured proof results.
- **previous anchors**: measured app commit
  `ca5838f55c8a9a55c59ae2e3370e269a6d37d291` and evidence commit
  `74974669d63cb0bd7b16e58d4688f5384cb2b8b6` from the prior 3.131.0 closing
  register.

`js/generated/spec-coverage.js` records the audit of the runtime. Its volatile
audit metadata (`releaseCommit`, `evidenceCommit`, `generatedAt`,
`baseCommitDate`) is normalized out of the runtime content hash and the
`game/js` runtime-tree fingerprint by `game/scripts/runtime-identity.mjs`; the
rest of the module and every other shipped runtime file must match byte for
byte. Both hosts serve 595 / 595 files matching the source runtime.

## Reproduction sequence

All commands run from the repository root unless noted.

1. Regenerate the spec audit on the clean preview tree and commit the preview
   runtime anchor `R` (push and wait for its first-attempt browser matrix and
   deployment):

   ```sh
   cd game && npm run spec:audit && cd ..
   git add game/docs/spec-coverage.json game/docs/SPEC_COVERAGE_AUDIT.md game/js/generated/spec-coverage.js
   git commit -m "Record committed-tree spec coverage on the 3.131.0 runtime"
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

4. Build the runtime-equivalence artifact and commit the evidence `E`:

   ```sh
   KAC_RUNTIME_CODE_COMMIT=<RT> KAC_SERVED_VERSION_COMMIT=<R> \
     node tools/release/build-runtime-equivalence.mjs <R> 3.131.0 artifacts/player-session-final/runtime-equivalence-<R8>.json
   # The summary evidence commit is refreshed by sync-summary-audit.mjs after E exists;
   # use any full hash placeholder for the first build, then commit all new artifacts as E.
   node tools/release/build-summary-131.mjs <R> <R> <suiteTests>
   # Live capture directories are gitignored under /artifacts/*, so force-add the
   # new per-release directories or clean checkouts will miss every proof file.
   git add -f artifacts/p4-chunk-streaming/live-*-<R8> artifacts/p4-playtest/live-*-<R8> \
     artifacts/chunk-persistence-lifecycle/live-*-<R8> artifacts/frontier-player-proof/live-*-<R8>
   git add -A
   git commit -m "Add 3.131.0 live captures, runtime equivalence and low-end sessions for the re-anchored runtime"
   # Record the new evidence commit hash for the next step.
   ```

5. Regenerate the spec audit on the clean `E` tree, then refresh the
   runtime-equivalence artifact with `E` in its shared commit list and stamp the
   final roles. The hosts still serve `R` while this runs.

   ```sh
   cd game && npm run spec:audit && cd ..
   KAC_RUNTIME_CODE_COMMIT=<RT> KAC_SERVED_VERSION_COMMIT=<R> \
     node tools/release/build-runtime-equivalence.mjs <R> 3.131.0 artifacts/player-session-final/runtime-equivalence-<R8>.json <E>
   node tools/release/sync-summary-audit.mjs <E> <suiteTests>
   python3 tools/release/finalize-docs-131.py <E> <RT> 35c4eaf0e65364e7621e53867fba5a368f5ded38 <R8> <suiteTests> <R> 2b8694e1a04714ba07cb952fb116540381fe1ce1
   ```

6. Run the full local suite and the strict evidence gate, then commit the
   closing proof register `C` and push `E` and `C` together as the final head:

   ```sh
   cd game && npm test && npm run verify:evidence && npm run spec:audit -- --check && cd ..
   git add -A
   git commit -m "Close the 3.131.0 evidence register on the re-anchored spec audit"
   git push origin ulmweb-branch
   ```

7. Wait for the first-attempt `Game Browser E2E` matrix and both deploys, then
   verify `/version.json` and all 595 files on both hosts:

   ```sh
   KAC_RUNTIME_CODE_COMMIT=<RT> KAC_SERVED_VERSION_COMMIT=<HEAD> \
     node tools/release/build-runtime-equivalence.mjs <HEAD> 3.131.0 /tmp/runtime-equivalence-final.json <R> <E>
   ```
