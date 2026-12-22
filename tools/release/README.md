# Versioned 3.131.0 release tooling

These scripts regenerate the 3.131.0 evidence chain from a clean checkout. They
replace the former git-ignored copies under `game/artifacts/p4-tools/`.

## Role definitions

- **runtime commit** (`RT`): `1d756310e265c2120979e15d0d04939b635a8b5e`, the
  last commit before the closing proof register that changed a shipped runtime
  file. It ships the regenerated spec-coverage package. Its gameplay runtime
  tree is shared by the measured app commit, the evidence commit and the
  closing proof register.
- **measured app commit** (`R`) and **lifecycle measured commit**:
  `ca5838f55c8a9a55c59ae2e3370e269a6d37d291`, the runtime-equivalent preview
  anchor that both hosts served during every live capture and low-end session.
- **evidence commit** (`E`): `74974669d63cb0bd7b16e58d4688f5384cb2b8b6`, the
  commit that first adds this rerun's six low-end sessions,
  `runtime-equivalence-<R8>.json` and the refreshed summary.
  `summary.evidenceCommit`, `summary.auditRecordCommit`, the spec-coverage
  metadata and all three release documents name `E`. The new live capture
  directories are gitignored under `/artifacts/*`; this rerun's captures were
  force-added by the evidence commit `E`, so clean checkouts contain every
  proof file.
- **spec audit anchor**: the evidence commit tree `E`. `npm run spec:audit`
  runs on the clean `E` tree, stamps `evidenceCommit = E`, current `generatedAt`
  and `baseCommitDate = E` commit date, and the closing proof register commits
  the generated `docs/spec-coverage.json`, `docs/SPEC_COVERAGE_AUDIT.md` and
  `js/generated/spec-coverage.js`.
- **closing proof register** (`C`): `b7f2417b682d7f00166b46103881d08800693a84`
  updates the three release documents, the refreshed runtime-equivalence
  artifact with `E` in `sharedRuntimeCommits`, `summary.json` roles and the
  generated spec audit outputs. A later documentation-correction closing commit
  refreshes the same documents and artifact with the same evidence commit,
  measured app commit and runtime commit. Neither closing commit changes
  gameplay runtime behaviour or the captured proof results.

`js/generated/spec-coverage.js` records the audit of the runtime. Its volatile
audit metadata (`releaseCommit`, `evidenceCommit`, `generatedAt`,
`baseCommitDate`) is normalized out of the runtime content hash and the
`game/js` runtime-tree fingerprint by `game/scripts/runtime-identity.mjs`; the
rest of the module and every other shipped runtime file must match byte for
byte. Both hosts still serve 595 / 595 files matching the source runtime.

## Reproduction sequence

All commands run from the repository root unless noted.

1. Regenerate the spec audit on the clean anchor tree and commit the preview
   runtime anchor `R` (push and wait for its first-attempt browser matrix and
   deployment):

   ```sh
   cd game && npm run spec:audit && cd ..
   git add game/docs/spec-coverage.json game/docs/SPEC_COVERAGE_AUDIT.md game/js/generated/spec-coverage.js
   git commit -m "Record committed-tree spec coverage on the re-anchored 3.131.0 runtime"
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
   without overwriting completed captures.

3. Run the six low-end sessions on canonical:

   ```sh
   bash tools/release/run-low-131.sh <R>
   ```

4. Build the runtime-equivalence artifact and commit the evidence `E`:

   ```sh
   node tools/release/build-runtime-equivalence.mjs <R> 3.131.0 artifacts/player-session-final/runtime-equivalence-<R8>.json
   # The summary commit stamp is filled in by sync-summary-audit.mjs after E exists;
   # use any placeholder for the first build, then commit all new artifacts as E.
   node tools/release/build-summary-131.mjs <R> <R> <suiteTests>
   # Live capture directories are gitignored under /artifacts/*, so force-add the
   # new per-release directories or clean checkouts will miss every proof file.
   git add -f artifacts/p4-chunk-streaming/live-*-<R8> artifacts/p4-playtest/live-*-<R8> \
     artifacts/chunk-persistence-lifecycle/live-*-<R8> artifacts/frontier-player-proof/live-*-<R8>
   git add artifacts game/docs/spec-coverage.json
   git commit -m "Add 3.131.0 live captures, runtime equivalence and low-end sessions for the re-anchored runtime"
   # Record the new evidence commit hash for the next step.
   ```

5. Regenerate the spec audit on the clean `E` tree, then refresh the
   runtime-equivalence artifact with `E` in its shared commit list and stamp the
   final roles. The hosts still serve `R` while this runs. When the served
   measured commit differs from the runtime commit, set
   `KAC_RUNTIME_CODE_COMMIT=<RT>` for the runtime-equivalence build.

   ```sh
   cd game && npm run spec:audit && cd ..
   KAC_RUNTIME_CODE_COMMIT=<RT> node tools/release/build-runtime-equivalence.mjs <R> 3.131.0 artifacts/player-session-final/runtime-equivalence-<R8>.json <E>
   node tools/release/sync-summary-audit.mjs <E> <suiteTests>
   python3 tools/release/finalize-docs-131.py <E> <RT> 517bfb699b6795bc5879ef81ad5037b6a36e15db <R8> <suiteTests> <R>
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
   KAC_RUNTIME_CODE_COMMIT=<RT> node tools/release/build-runtime-equivalence.mjs <C> 3.131.0 /tmp/runtime-equivalence-final.json <R> <E> <RT>
   ```
