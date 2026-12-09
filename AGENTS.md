# Kings & Cards — Agent Operating Contract

## Mission

Develop **Kings & Cards** into a high-performance browser game that runs smoothly on low-end devices. The living world must stay deep and interconnected: grand strategy, city building, kingdom management, RPG, economy, diplomacy, warfare and exploration in one replayable sandbox. Every system should influence other systems.

Always deploy what you finish. Always judge the result as a player, not only as a developer.

This file is the first instruction for every human or AI contributor. Read it before changing code.

## Source of truth

- Production branch: `ulmweb-branch`
- Game root: `game/`
- Canonical host: https://kings-and-cards.pages.dev/
- Mirror: https://dulle1846.github.io/ulmweb/
- Current proof register: `game/docs/CAMPAIGN_VERIFICATION.md`
- Current proof index: `artifacts/player-session-final/summary.json`
- Studio guidance: `game/docs/STUDIO_OPERATIONS.md`
- External review rules: `game/docs/AI_REVIEW_PLAYBOOK.md`

`AGENTS.md` wins when older notes conflict with it. Update a stale doc instead of copying its claim.

## Non-negotiable player rules

1. A low-end phone player must be able to play. Test at 600x900 CSS pixels, DPR 2, 4x CPU throttle and software canvas when the change touches rendering, panels or input.
2. Keep the published budget: **p95 <= 55 ms and <= 50 long tasks** for the measured action window. Never relax it to make a change pass.
3. Do not hide a clipped, faded or unreachable control. Fix its geometry, or name the element, its residual size and the phases that cause it in both the docs and the panel.
4. A real player action must use the visible control. No evaluated clicks, direct store mutation or test-only bypasses in proof runs.
5. Measure the shipped settings path, not a test-only override. Keep the detail-setting mechanism, phase plumbing and panel layout system unless the task explicitly changes them.
6. Do not shrink the viewport to make a screenshot pass. Do not replace a real 600x900 still with an element shot or a full-page shot.

## Work loop

1. **Read before editing.** Read `AGENTS.md`, the task, the relevant docs and the exact code path. Find the current proof in `artifacts/player-session-final/`.
2. **State the player result.** One sentence: what the player will see or do differently.
3. **Make the smallest change** in the existing architecture. Do not add a second owner for state, layout or phase boundaries.
4. **Run the smallest covering check.** Unit test, focused browser proof, then build. A passing unit test does not prove browser behaviour.
5. **Measure when performance or layout changes.** Use the existing harness. Keep every artifact, including a failing one.
6. **Review the screenshots yourself** at the target viewport. Look for clipping, overlap, faded text, disabled controls and text outside its panel.
7. **Commit with evidence.** Say what changed, what you measured and what remains.
8. **Deploy and verify the served hash.** A green workflow alone is not proof of deployment.

## Evidence contract

A proof run is valid only when it records all of these:

- app commit, host, viewport, DPR, CPU throttle and detail setting
- real phase order, including `trade-clicked`, `trade-notes`, `trade-chart` and `trade-partner-mounted` for the trade proof
- frame p95, long-task count and attributed long tasks
- budget (`55` ms / `50` tasks) and a real `generatedAt`
- purchase or action receipt from the same session when the proof is interactive

Keep one summary index. Each entry must come from a run that exists on disk. Do not hand-copy numbers into docs that the artifact does not contain.

`npm test` includes negative fixtures for the evidence gate. They break the index one fact at a time and require a named failure. Do not delete or weaken them.

### Paths

Every cited path must resolve from the repository root.

- Good: `artifacts/player-session-final/final-aed03-default-1/03-trade-600x900.png`
- Bad: `03-trade-600x900.png` or `../tests/browser/README.md`

### Commit roles

Name three things when evidence spans commits:

- **runtime commit** — the last commit that changed shipped game code or assets
- **measured app commit** — the served tree the six runs loaded
- **evidence commit** — the commit that added the artifacts and summary

State that they share one runtime. Do not imply a docs commit is the app.

### Deploy proof

A release is done only when all are true:

1. Repo HEAD is the commit under test.
2. `/version.json` on both hosts returns that exact HEAD hash.
3. Canonical CI, the browser E2E matrix and both deploy jobs are green on that hash.
4. The player-facing still or live check matches the claim.

If HEAD is newer than the hosts, you are not done.

## Commands

From `game/`:

```bash
npm test
npm run spec:audit
npm run verify:evidence
node tests/browser/low-end-player-session.mjs
```

`npm test` runs the unit suite, the evidence-gate negative fixtures and the
syntax check. `verify:evidence` is the gate itself; the fixtures prove that it
fails when the index breaks.

The player proof reads:

```bash
SESSION_BASE_URL=https://kings-and-cards.pages.dev/ \
SESSION_OUT=final-<commit>-default-1 \
SESSION_DETAIL=default \
node tests/browser/low-end-player-session.mjs
```

Use the existing environment for Chromium and fonts. Do not add dependencies or paid services.

## Change discipline

- Keep save compatibility and migrations. Never mutate a live realm before validation.
- Do not add a second simulation, a duplicate layout system or a parallel state model.
- Do not put test-only coordination inside the shipped renderer.
- Keep generated audit files in sync with `npm run spec:audit`.
- Keep the runtime package free of docs, tests, package files and local artifacts.
- Prefer a guard that fails the build over a note that asks people to remember.

## Final report

Report only what you observed:

- what changed
- the player result
- the checks and measurements that ran
- the served hash on both hosts
- what could not be checked or still fails

Short sentences. Active voice. No claim without evidence.
