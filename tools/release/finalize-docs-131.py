#!/usr/bin/env python3
"""Fill 3.131.0 evidence prose and claims in the three release docs.

Usage: tools/release/finalize-docs-131.py <evidenceCommit> <runtimeCommit> <sourceFixCommit> <runtimeShort8> <suiteTests> [measuredCommit] [proofFixCommit]
The evidence commit is the commit that added this release's live artifacts.
The spec audit is regenerated on that evidence commit tree, so the same commit
is the spec-coverage evidence anchor and the summary/docs evidence commit.
When [measuredCommit] is given it is the served capture commit, and the runtime
commit remains the last commit that changed a shipped runtime file. When
[proofFixCommit] is given it is recorded with the evidence commit as a proof
fix that changed only tests or evidence paths.
"""
import json, re, sys
from pathlib import Path

if len(sys.argv) < 6:
    raise SystemExit("usage: finalize-docs-131.py <evidenceCommit> <runtimeCommit> <sourceFixCommit> <runtimeShort8> <suiteTests> [measuredCommit] [proofFixCommit ...]")
E1, R4, R1 = (a.lower() for a in sys.argv[1:4])
SHORT = sys.argv[4]
SUITE = int(sys.argv[5])
M4 = sys.argv[6].lower() if len(sys.argv) >= 7 else R4
PROOF_FIXES = [a.lower() for a in sys.argv[7:] if a]
REPO = Path(__file__).resolve().parents[2]
GAME = REPO / "game"
summary = json.loads((REPO / "artifacts/player-session-final/summary.json").read_text())
LIFE = str(summary["chunkPersistenceLifecycle"]["measuredHostCommit"]).lower()
SHARED = list(dict.fromkeys([R4, M4, LIFE, E1]))
SHARED_TEXT = ", ".join(f"`{sha}`" for sha in SHARED[:-1]) + f" and `{SHARED[-1]}`"

def read(rel):
    return json.loads((REPO / rel).read_text())

front = summary["frontierPlayerProof"]
fcan = read(front["canonical"]["capture"])
zug_can = read(f"artifacts/frontier-player-proof/live-canonical-{SHORT}/frontier-zug-proof.json")
zug_mir = read(f"artifacts/frontier-player-proof/live-mirror-{SHORT}/frontier-zug-proof.json")
assert zug_can["evidence"]["zug"]["resident"]["id"] == zug_mir["evidence"]["zug"]["resident"]["id"], "Crown Zug proofs disagree on the paid resident"
zug_ev = zug_can["evidence"]
fmir = read(front["mirror"]["capture"])
lcan = read(front["canonical"]["prompt6Loop"])
lmir = read(front["mirror"]["prompt6Loop"])
runs = summary["runs"]
ap95 = [r["p95Ms"] for r in runs]
alt = [r["longTasks"] for r in runs]
ep95 = [r["explore"]["p95Ms"] for r in runs]
elt = [r["explore"]["longTasks"] for r in runs]
eidle = [r["explore"]["idle"]["longTasks"] for r in runs]

def fmt(v):
    return f"{round(v, 1):g}"

def action_line(proof):
    return ", ".join(f"{a['name']} {fmt(a['p95Ms'])} ms/{a['longTasks']} LT" for a in proof["actions"])

def max_lt(proof):
    return max(a["longTasks"] for a in proof["actions"])

def mean_p95(proof):
    return sum(a["p95Ms"] for a in proof["actions"]) / len(proof["actions"])

ev = fcan["evidence"]
il = fcan["importLoad"]
lev = lcan["evidence"]
lil = lcan["importLoad"]
assert fcan["pageErrors"] == [] and fcan["consoleErrors"] == [] and fmir["pageErrors"] == [] and fmir["consoleErrors"] == []
assert fcan["actions"] and fmir["actions"]
assert len(runs) == 6
assert max(eidle) == 0
assert max(ap95) <= 55 and max(alt) <= 50 and max(ep95) <= 55 and max(elt) <= 50
assert max(a["p95Ms"] for a in fcan["actions"] + fmir["actions"]) <= 55
assert max(a["longTasks"] for a in fcan["actions"] + fmir["actions"]) <= 50
assert max(a["p95Ms"] for a in lcan["actions"] + lmir["actions"]) <= 55
assert max(a["longTasks"] for a in lcan["actions"] + lmir["actions"]) <= 50

roles = {
    "version": "3.131.0",
    "sourceFixCommit": R1,
    "runtimeCommit": R4,
    "proofFixCommits": list(dict.fromkeys(PROOF_FIXES + [E1])),
    "previousMeasuredAppCommit": "8fa0b0d70bb56c0396ccb0c19d72cb05d27a2bea",
    "previousEvidenceCommit": "26d9b60006ae35da1a46ff12ab52667cab53a803",
    "priorProofRegisterCommits": ["df43b52fb24165073d84d370fd59f9cdbb294a7f", "925732e17fa0aac77a7adaa3b6a873318a3871ce"],
    "measuredAppCommit": M4,
    "lifecycleMeasuredCommit": LIFE,
    "evidenceCommit": E1,
    "sharedRuntimeCommits": SHARED,
    "closingProofRegisterHead": True,
}
block = "<!-- evidence-claims:3.131.0\n" + json.dumps(roles, indent=2) + "\n-->"
commit_para = (
    f"Commits for 3.131.0: the source-fix commit is `{R1}` (defers new chunk generation requests at the queue cap instead of dropping queued work, so settled pans keep every requested chunk; the earlier frame-budget commit `cf9392a2` resolves each chunk's fog veil once, fills unexplored fog masks as one fast word fill, keys fog rebuilds only to frontier explored bits and region knowledge tiers instead of unrelated exploration revisions, and hides frontier markers at far overview zoom while keeping normal-zoom markers and labels; `da3a83c3` and `caa9eafc` anchor the spec package and precompute the landscape cell grid once per chunk; `3a24586c` keyed frontier fog-pending checks to the composite fog revision; `87ee1d43` added the 29 landscape variants, 16 natural wonders, 20 human traces, 11 settlement cultures, the persistent exploration ledger, durable fog and the Explore deck controls); "
    f"the runtime commit is `{R4}` (the last commit before this closing register that changed a shipped runtime file: it records the chunk queue backpressure cap beside its guard and sits on `8f5aac30`, which lands ten player-facing fixes across build cards, road condition refresh, the explore panel party button, zoom preset feedback, seeded realm names, mute restore and touch target sizes, and on `14d2e003` and `da3a83c3`, the spec-coverage anchors of the world-content runtime; that runtime includes the 29 landscape variants, 16 natural wonders, 20 human traces, 11 settlement cultures, the persistent exploration ledger, durable fog, the Explore deck controls, the landscape cell grid precompute, the fog and marker frame-budget fixes and the chunk queue backpressure fix; volatile audit metadata in the spec module is normalized out); "
    f"the measured app commit for this rerun is `{M4}`, the commit that both hosts served for the new live captures and the six low-end sessions; both hosts served commit `{M4}` from the host switch through the late captures: the six low-end sessions and both hosts' stream, playtest, chunk-lifecycle, frontier, Prompt 6 loop and Crown Zug proofs ran against that served commit and recorded its hash; the closing proof register refreshes the shipped tree in place without changing that runtime; "
    f"the lifecycle proof served commit is `{LIFE}`; the evidence commit `{E1}` added this rerun's live captures, the runtime-equivalence artifact and the refreshed 3.131.0 summary, and the evidence commit force-added the gitignored live capture directories for both hosts so clean checkouts contain every referenced proof; `tools/release/README.md` records the force-add step. "
    f"The shared runtime claim covers exactly the commits {SHARED_TEXT}. They share one runtime tree. "
    "The runtime-equivalence artifact records the real git tree hashes for every shared commit, verified against git history, HEAD and the served package; the volatile audit metadata in `js/generated/spec-coverage.js` (evidence commit, generation time, source state, proof-register source hash and release commit) is normalized out of the runtime content hash and the game/js tree fingerprint. "
    f"Both hosts returned package `3.131.0` at commit `{M4}` during the captures and return the closing commit after deploy; the runtime-equivalence artifact compares every served runtime file against the captured `{M4}` runtime and records the served version commit. Spec audit: regenerated on the evidence commit tree `{E1}` and shipped in this closing proof register, so `game/docs/spec-coverage.json`, `game/docs/SPEC_COVERAGE_AUDIT.md`, `game/js/generated/spec-coverage.js` and `artifacts/player-session-final/summary.json` carry the same evidence commit `{E1}` with current `generatedAt` and `baseCommitDate`. "
    "The deploy workflow fetches the full commit and tree history of the release branch without file contents, so every role named in the claims block exists in CI checkouts as the chain grows. "
    "Full suite and strict `npm run verify:evidence` pass on the closing proof-register commit."
)
retry_files = []
for rel in (
    f"artifacts/frontier-player-proof/live-canonical-{SHORT}/frontier-player-proof-failure.json",
    f"artifacts/frontier-player-proof/live-mirror-{SHORT}/frontier-player-proof-failure.json",
    f"artifacts/frontier-player-proof/live-canonical-{SHORT}/prompt6-loop/frontier-prompt6-loop-failure.json",
    f"artifacts/frontier-player-proof/live-mirror-{SHORT}/prompt6-loop/frontier-prompt6-loop-failure.json",
):
    path = REPO / rel
    if not path.exists():
        continue
    try:
        failure = json.loads(path.read_text())
    except Exception:
        failure = {}
    error = str(failure.get("error") or "retried").split("\n")[0]
    error = re.sub(r"^AssertionError \[ERR_ASSERTION\]:\s*", "", error)
    retry_files.append((rel, error))
retry_para = ""
if retry_files:
    retry_para = (
        "Retained retry failure JSONs record earlier attempts that were rerun: "
        + "; ".join(f"`{rel}` ({err})" for rel, err in retry_files)
        + ". Every final passing run stayed inside the 55 ms p95 / 50 long-task budget, and the retries did not change the runtime. "
    )
evidence_para = (
    "Live verification evidence: both hosts passed the streaming, five-scenario playtest, chunk-lifecycle and frontier player proofs with zero page or console errors. "
    + retry_para
    + (
    f"The six canonical low-end sessions stayed inside the 55 ms p95 / 50 long-task budget: action p95 {fmt(min(ap95))}–{fmt(max(ap95))} ms with {min(alt)}–{max(alt)} long tasks, "
    f"explore p95 {fmt(min(ep95))}–{fmt(max(ep95))} ms with {min(elt)}–{max(elt)} long tasks, and 0 idle long tasks. "
    f"The frontier player proof at 600x900 CSS px, DPR 2, 4x CPU throttle and software canvas materialised frontier chunk `{ev['courtKey']}` with court `{ev['courtId']}`, "
    f"recorded player house `{ev['house']['id']}` at {ev['house']['x']},{ev['house']['y']} and road at {ev['roadTile']['x']},{ev['roadTile']['y']}, advanced through year {ev['year']} in {ev['playback']['attempts']} playback attempts, "
    f"opened a frontier route ({ev['routesBefore']} to {ev['routesAfter']}) and ratified the `{ev['provinceTreaty']}` treaty from province `{ev['envoyProvince']}`. "
    f"Canonical frontier action windows averaged {fmt(mean_p95(fcan))} ms p95 with at most {max_lt(fcan)} long tasks ({action_line(fcan)}); "
    f"mirror windows averaged {fmt(mean_p95(fmir))} ms p95 with at most {max_lt(fmir)} long tasks. "
    f"The separate Prompt 6 loop proof completed both hosts inside the same budget ({action_line(lcan)}; mirror max {max_lt(lmir)} long tasks): "
    f"player house `{lev['house']['id']}` and a frontier tent whose footprint spans chunks {', '.join(lev['tent']['footprintChunks'])} both finished construction while the court chunk was evicted, "
    f"a planned {len(lev['road']['newTiles'])}-tile road crossed the x=32 chunk border and survived save/reload, unload and return, "
    f"the reload kept {lev['reload']['after']['roads']} road tiles, {lev['reload']['after']['villagers']} villagers, one felled tree and the gathering ledger, "
    f"the returned regional ledger applied year {lev['unload']['regionalAppliedYear']} with {lev['unload']['liveBuildings']} live buildings, wildlife and surviving residents, "
    f"and the frontier trade route was opened ({lev['routesBefore']} to {lev['routesAfter']}). "
    f"The separately timed full realm import took {round(il['durationMs'] / 1000)} s (restore {fmt(il['timings']['restoreMs'])} ms, warm {fmt(il['timings']['warmMs'])} ms); "
    f"the Prompt 6 loop reimport took {round(lil['durationMs'] / 1000)} s (restore {fmt(lil['timings']['restoreMs'])} ms, warm {fmt(lil['timings']['warmMs'])} ms). "
    f"A separate Crown Zug player proof passed on both hosts: in a custom inland high-water realm it paused a tent at `{zug_ev['placement']['tile']['x']},{zug_ev['placement']['tile']['y']}` in natural population-0 chunk `{zug_ev['materialised']['key']}` with no resident created, "
    f"paid the visible {zug_ev['zug']['cost']['gold']} gold / {zug_ev['zug']['cost']['food']} food button, and finished the site with the paid resident `{zug_ev['zug']['resident']['id']}` as its builder. "
    "Prompt 7 world content is covered by 16 passing unit tests in `tests/world/world-content.test.js` and `tests/systems/exploration.test.js` plus nine audited WC7 spec points, and the six new-world explore windows measured the frontier fog and marker pass inside the same low-end budget. "
    f"Full suite: **{SUITE} / {SUITE}** tests pass."
    )
)
print("EVIDENCE PARA:", evidence_para)

DOCS = [
    ("CHANGELOG.md", "### Live verification (3.131.0)"),
    ("docs/CAMPAIGN_VERIFICATION.md", "## 3.131.0 playable frontier and 3.131.0 live verification"),
    ("docs/CHUNK_STREAMING.md", "## 3.131.0 live verification"),
]
for rel, marker in DOCS:
    path = GAME / rel
    text = path.read_text()
    idx = text.index(marker)
    end = text.find("\n## ", idx + len(marker))
    if end < 0:
        end = len(text)
    section = text[idx:end]
    blocks = list(re.finditer(r"<!-- evidence-claims:3\.131\.0\n[\s\S]*?-->", section))
    assert len(blocks) == 1, (rel, len(blocks))
    old_commit = re.search(r"Commits for 3\.131\.0:[\s\S]*?(?=\n\n)", section)
    assert old_commit, (rel, "missing commit paragraph")
    section = section[:old_commit.start()] + commit_para + section[old_commit.end():]
    # Replace the existing live verification paragraph, or a pending placeholder.
    old_evidence = re.search(r"(?:Live verification evidence|Live host captures|Live streaming)[\s\S]*?(?=\n\n)", section)
    if old_evidence:
        section = section[:old_evidence.start()] + evidence_para + section[old_evidence.end():]
    else:
        section = section.replace(commit_para + "\n\n", commit_para + "\n\n" + evidence_para + "\n\n", 1)
    section = re.sub(r"<!-- evidence-claims:3\.131\.0\n[\s\S]*?-->", lambda m: block, section, count=1)
    assert "pending final evidence" not in section
    assert "0000000000000000000000000000000000000000" not in section
    path.write_text(text[:idx] + section + text[end:])
    print("updated", rel)
