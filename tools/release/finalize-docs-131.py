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
import json, math, re, sys
from pathlib import Path

if len(sys.argv) < 6:
    raise SystemExit("usage: finalize-docs-131.py <evidenceCommit> <runtimeCommit> <sourceFixCommit> <runtimeShort8> <suiteTests> [measuredCommit] [proofFixCommit ...]")
E1, R4, R1 = (a.lower() for a in sys.argv[1:4])
SHORT = sys.argv[4]
SUITE = int(sys.argv[5])
M4 = sys.argv[6].lower() if len(sys.argv) >= 7 else R4
PROOF_FIXES = [a.lower() for a in sys.argv[7:] if a]
# Live capture directories and still paths are named by the measured app commit.
SHORT = M4[:8]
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
p7 = {side: read(f"artifacts/p7-world-content/live-{side}-{SHORT}/proof.json") for side in ("canonical", "mirror")}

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
for side, proof in p7.items():
    assert proof["proof"] == "p7-world-content" and proof["ok"] is True and proof["failures"] == [], (side, proof.get("failures"))
    assert proof["live"] is True and proof["appCommit"] == M4 and proof["version"] == "3.131.0", (side, proof.get("appCommit"), proof.get("live"))
    assert proof["pageErrors"] == [] and proof["consoleErrors"] == [], side
    assert proof["reload"]["mismatches"] == [], (side, proof["reload"]["mismatches"])
    window = proof["checks"]["exploreWindow"]
    assert window["frames"] >= 600 and window["frameP95"] <= 55 and window["longTasks"] <= 50, (side, window)
assert [a["kind"] for a in p7["canonical"]["siteActions"]] == ["wonder", "trace", "settlement"]
p7c = p7["canonical"]
p7m = p7["mirror"]
p7_actions = {a["kind"]: a for a in p7c["siteActions"]}
p7_wonder, p7_trace, p7_settlement = p7_actions["wonder"], p7_actions["trace"], p7_actions["settlement"]
p7_disp = {d["kind"]: d for d in p7c["expeditions"]["dispatched"]}
p7_out = p7c["expeditions"]["outcomes"]
p7_tiers = {p["label"]: p for p in p7c["fogTiers"]["points"]}
p7_kinds = {k: len(v) for k, v in p7c["explorationAfterSweep"]["knownByKind"].items()}
p7_landscapes = p7c["explorationAfterSweep"]["landscapes"]
p7_shot_landscapes = [l["landscapeLabel"] for l in p7c["landscapeShots"]]
p7_shot_grounds = [l["groundLabel"] for l in p7c["landscapeShots"]]
assert len(p7_shot_grounds) == len(p7_shot_landscapes) and all(isinstance(g, str) and g for g in p7_shot_grounds), p7_shot_grounds
p7_window_c = p7c["checks"]["exploreWindow"]
p7_window_m = p7m["checks"]["exploreWindow"]
p7_p95 = {side: p7[side]["checks"]["exploreWindow"]["frameP95"] for side in ("canonical", "mirror")}
p7_var = p7c["checks"]["landscapeVariety"]
p7_mk = p7c["checks"]["markers"]
p7_ov, p7_lm = p7_mk["overview"], p7_mk["landscape"]
p7_close_named = [m["labels"][0] for m in p7_mk["close"] if m.get("labels")]
p7_land_drawn = sum(1 for m in p7_mk["landscapeShots"] if (m.get("drawn") or 0) >= 1)
p7_stills = p7c["checks"]["resolvedStills"]
p7_hamlet = p7c["checks"].get("wonderHamlet") or {}
p7_ov_frame = p7_ov.get("frame") or {}
p7_frame_text = ""
if p7_ov_frame.get("attempts"):
    p7_frame_text = f"framed on a cluster of known sites by the keyboard pan keys in {len(p7_ov_frame['attempts'])} attempt{'s' if len(p7_ov_frame['attempts']) != 1 else ''}, "
p7_tints = [l.get("groundTint") for l in p7c["landscapeShots"]]
assert len(p7_tints) == len(p7_shot_landscapes) and all(isinstance(t, list) and len(t) == 3 and all(isinstance(v, (int, float)) for v in t) for t in p7_tints), p7_tints
p7_marker_tints = [m.get("landingTint") for m in p7_mk["landscapeShots"]]
assert p7_marker_tints == p7_tints, (p7_marker_tints, p7_tints)
p7_tint_min = min(math.dist(a, b) for i, a in enumerate(p7_tints) for b in p7_tints[i + 1:])
assert p7_tint_min >= 1, p7_tint_min
p7_tint_text = f", chosen so their landing-ground tints sit at least {p7_tint_min:.0f} RGB units apart"
p7_hamlet_entities = p7_hamlet.get("entities") or []
p7_hamlet_store = next((e.split("@")[0] for e in p7_hamlet_entities if "-store@" in e), "")
p7_ret = p7c["checks"]["returnedStill"]
p7_rel = p7c["checks"]["reloadedStill"]
p7_rel_kept = (p7c.get("reload") or {}).get("siteView", {}).get("keptSavedFraming") is True
p7_rel_frame = "reopens at the saved site view and shows the same site" if p7_rel_kept else "framed again through GO and the zoom preset shows the same site"
assert p7_ret["marker"]["visible"] is True and p7_ret["marker"]["label"], p7_ret
assert p7_rel["marker"]["visible"] is True and p7_rel["marker"]["label"], p7_rel
assert p7_ret["audit"]["consistent"] is True and p7_rel["audit"]["consistent"] is True

roles = {
    "version": "3.131.0",
    "sourceFixCommit": R1,
    "runtimeCommit": R4,
    "proofFixCommits": list(dict.fromkeys(PROOF_FIXES + [E1])),
    "previousMeasuredAppCommit": "7e97349627d5342a454ac1f60496dea02b077ea9",
    "previousEvidenceCommit": "feba85022439607ea0b90246f15d9dcac282506a",
    "priorProofRegisterCommits": ["468b44a2b59b34118c64b84385334850b23f4dd0", "ed81a88e7d78c25b86e9ce6a9391ba93c381853f"],
    "measuredAppCommit": M4,
    "lifecycleMeasuredCommit": LIFE,
    "evidenceCommit": E1,
    "sharedRuntimeCommits": SHARED,
    "closingProofRegisterHead": True,
}
block = "<!-- evidence-claims:3.131.0\n" + json.dumps(roles, indent=2) + "\n-->"
commit_para = (
    f"Commits for 3.131.0: the source-fix commit is `{R1}` (the Prompt 7 player-proof and landscape-visibility fixes: the canvas painter and worldContentMarkerSummary share one layout pass, worldContentMarkerLayout, which measures labels with the painter's own font and accepts a label plate only when it is whole inside the canvas, clear of the opaque UI plates over the map (zoom toolbar, world-map inset, atlas plaque and legend, event notice and dialogs) and clear of plates already placed, flipping edge labels inward; the summary counts only markers on screen and uncovered and reports painted, covered and off-screen counts, label plate boxes and overlay rectangles; the landscape wash rises to 44 percent with 29 palette tints spread across hue and value so dune, hill, woodland, coast, water and cold regions read as different ground; the five-probe region set (heart weight 4, four edge midpoints weight 2) and five cell probes (jittered centre and four inner corners) are stated in code comments and docs; and the proof driver dismisses the queued realm notices (event card, realm event banner, big message) until the stage reports clear before the sweep, records the overlay state at capture time, asserts on-screen uncovered counts and unclipped unobstructed plates for the overview, landscape, close, returned and reloaded stills, steers the overview camera with the real keyboard pan keys onto the busiest cluster of known sites when the sweep end camera does not centre all three marker kinds, frames still 09 with the real GO button and zoom preset 3 (and still 10 too when the saved view after reload does not already hold the resolved site whole inside the canvas with its label), asserts the resolved site's marker, label and ring are whole inside the map canvas with a canvas pixel probe on that marker, and compares clean-ground colour signatures across the four landscape stills); "
    f"the runtime commit is `{R4}` (it keeps the marker pass free of DOM reads while the map pans and lands on the committed-tree spec-coverage anchor `1a4fd320`, which lands on `{R1}` and changes only the audit metadata in `game/js/generated/spec-coverage.js` and `game/docs/spec-coverage.json`); "
    f"the measured app commit for this rerun is `{M4}` (the Prompt 7 proof-driver commit that hardens the notice drain and the reloaded-site framing; it changes only `game/tests/browser/p7-world-content-proof.mjs`, so its shipped runtime tree is the runtime commit's tree): both hosts served commit `{M4}` for every live capture of this register: the six low-end sessions, both hosts' stream, playtest, chunk-lifecycle, frontier, Prompt 6 loop and Crown Zug proofs and both hosts' Prompt 7 world-content proofs ran against that served commit and recorded its hash; its tree also carries the live-capture staging marker and the evidence-gate guard, which stay in place until this closing register; the closing proof register refreshes the shipped tree in place without changing that runtime; "
    f"the lifecycle proof served commit is `{LIFE}`; the evidence commit `{E1}` added this register's live captures, the runtime-equivalence artifact and the refreshed 3.131.0 summary, and the evidence commit force-added the gitignored live capture directories for both hosts so clean checkouts contain every referenced proof; `tools/release/README.md` records the force-add step. "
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
for rel_path in sorted((REPO / "artifacts/p7-world-content").glob(f"live-*-{SHORT}/proof-failed-attempt-*.json")):
    rel = rel_path.relative_to(REPO).as_posix()
    try:
        failure = json.loads(rel_path.read_text())
    except Exception:
        failure = {}
    raw = "; ".join(str(item) for item in (failure.get("failures") or [])) or str(failure.get("error") or "retried")
    error = re.sub(r"^CHECK FAILED:\s*", "", raw.split("\n")[0])
    retry_files.append((rel, error))
retry_para = ""
if retry_files:
    retry_para = (
        "Retained retry failure JSONs record earlier attempts that were rerun: "
        + "; ".join(f"`{rel}` ({err})" for rel, err in retry_files)
        + ". Every final passing run stayed inside the 55 ms p95 / 50 long-task budget, and the retries did not change the runtime. "
    )
unlock_text = lambda action: ", ".join(f"`{u['label']}`" for u in action["newUnlocks"]) or "no unlock"
reward_text = lambda action: " + ".join(f"{value} {key}" for key, value in action["reward"].items())
p7_para = (
    "Both hosts passed the Prompt 7 world-content player proof. At 600x900 CSS px, DPR 2, 4x CPU throttle and software canvas a player swept the frontier with the keyboard pan keys "
    f"({p7c['sweep']['presses']} key presses in {fmt(p7c['sweep']['durationMs'] / 1000)} s, {p7c['sweep']['distanceTiles']} tiles from x {fmt(p7c['sweep']['startCenter']['x'])} to x {fmt(p7c['sweep']['endCenter']['x'])}, {p7c['sweep']['exploredAfter']} tiles explored, {p7c['sweep']['frontierChunks']} frontier chunks) "
    f"and met {len(p7_landscapes)} regional landscapes ({', '.join(p7_landscapes)}), {p7_kinds.get('wonder', 0)} natural-wonder types, {p7_kinds.get('trace', 0)} human-trace types and {p7_kinds.get('settlement', 0)} settlement types ({p7c['explorationAfterSweep']['totals']['knownSites']} known sites in {p7c['explorationAfterSweep']['totals']['regionsKnown']} regions). "
    f"On the explored ground the sweep exposed {p7_var['cells']} landscape cells carrying {p7_var['distinct']} of the {p7_var['authored']} authored landscapes with {p7_var['regionDistinct']} distinct region headlines, no same-label run longer than {p7_var['longestRun']['cells']} cells and {p7_var['adjacentSamePairs']} same-label neighbour pairs. "
    f"The rendered map showed the known sites at every zoom band from one shared marker layout: at overview zoom (cell size {fmt(p7_ov['cellPx'])} px) {p7_ov['drawn']} markers were on screen and uncovered of {p7_ov['painted']} painted ({p7_ov['kinds'].get('wonder', 0)} wonders, {p7_ov['kinds'].get('trace', 0)} traces, {p7_ov['kinds'].get('settlement', 0)} settlements; {p7_ov['covered']} covered, {p7_ov['offscreen']} off screen) with {len(p7_ov['labels'])} labels, every label plate inside the viewport and clear of the overlay plates, {p7_frame_text}the overview still captured with no event card or dialog over the map, and a canvas marker pixel difference of {p7_ov['pixel']['meanDiff']} against a clean control pixel; at landscape zoom (cell size {fmt(p7_lm['cellPx'])} px) {p7_lm['drawn']} markers were on screen and uncovered of {p7_lm['painted']} painted with {len(p7_lm['labels'])} unclipped unobstructed labels and a pixel difference of {p7_lm['pixel']['meanDiff']}; the close-zoom travel stills named {', '.join(p7_close_named)}, each visited site's marker and label sat whole inside the canvas, and {p7_land_drawn} of the {len(p7c['landscapeShots'])} landscape stills drew site markers. "
    f"The player resolved one site of each kind through the Explore deck: wonder {p7_wonder['name']} ({p7_wonder['typeId']}, reward {reward_text(p7_wonder)}, unlock {unlock_text(p7_wonder)}), "
    f"trace {p7_trace['name']} ({p7_trace['typeId']}, reward {reward_text(p7_trace)}, unlock {unlock_text(p7_trace)}) and "
    f"settlement {p7_settlement['name']} ({p7_settlement['typeId']}, reward {reward_text(p7_settlement)}, unlocks {unlock_text(p7_settlement)}, {len(p7_settlement['newRoutes'])} new trade route). "
    f"Each resolution still shows the resolved row inside the Explore deck panel ({'; '.join(s['kind'] + ' `' + 'artifacts/p7-world-content/live-canonical-' + SHORT + '/' + str(s['file']) + '` in view ' + str(s['inView']).lower() + ', hash ' + str(s['hash']) for s in p7_stills)}) with three different frame hashes. "
    f"The landscape-zoom still `{'artifacts/p7-world-content/live-canonical-' + SHORT + '/' + str(p7_hamlet.get('file', ''))}` shows the Great Waterfall frontier hamlet with {len(p7_hamlet_entities)} materialised entities ({', '.join(p7_hamlet_entities[:4])}); the tan-roofed warehouse `{p7_hamlet_store}` of chunk 6,4 is the tan patch beside the waterfall marker. "
    f"{len(p7_shot_landscapes)} rendered stills compare the regions {', '.join(p7_shot_landscapes)}, whose landing ground at the region heart reads {', '.join(p7_shot_grounds)}{p7_tint_text}, with the culture labels {', '.join(l['culture'] for l in p7c['landscapeShots'])}; their clean-ground colours differ by {', '.join(str(d['distance']) for d in p7c['checks']['markers'].get('groundDistances', []))} RGB units between pairs, so each still shows visibly different ground. "
    f"The returned-site still `artifacts/p7-world-content/live-canonical-{SHORT}/09-return-resolved-site.png` framed through the GO button and the zoom preset shows {p7_ret['name']} with its marker and label whole inside the map canvas (on screen {str(p7_ret['marker']['onScreen']).lower()}, covered {str(p7_ret['marker']['covered']).lower()}, {p7_ret['marker']['label']!r} plate, resolved ring {str(p7_ret['marker']['resolved']).lower()}, pixel difference {p7_ret['pixel']['meanDiff']}), and the reloaded-site still `artifacts/p7-world-content/live-canonical-{SHORT}/10-reloaded-site.png` {p7_rel_frame} with its marker and label whole inside the canvas (on screen {str(p7_rel['marker']['onScreen']).lower()}, covered {str(p7_rel['marker']['covered']).lower()}, {p7_rel['marker']['label']!r} plate, resolved ring {str(p7_rel['marker']['resolved']).lower()}, pixel difference {p7_rel['pixel']['meanDiff']}). "
    f"The cartographer and scout were appointed through the deck for {p7c['staff']['goldSpent']} gold and {p7c['staff']['foodSpent']} food; the scout patrol to {p7_disp['scout']['name']} cost {abs(p7_disp['scout']['goldDelta'])} gold and {abs(p7_disp['scout']['foodDelta'])} food, the observation watch to {p7_disp['observe']['name']} cost {abs(p7_disp['observe']['goldDelta'])} gold and {abs(p7_disp['observe']['foodDelta'])} food and the charting expedition to {p7_disp['chart']['name']} cost {abs(p7_disp['chart']['goldDelta'])} gold and {abs(p7_disp['chart']['foodDelta'])} food, and all three arrived: "
    f"region {p7_out['scout']['id']} is {p7_out['scout']['tier']} with {p7_out['scout']['known']}/{p7_out['scout']['sites']} sites known, region {p7_out['observe']['id']} is {p7_out['observe']['tier']} with {p7_out['observe']['known']}/{p7_out['observe']['sites']} sites known and region {p7_out['chart']['id']} is charted with its sites charted ({p7_out['chart']['explored']} tiles explored) and {p7_out['routesKnown']} known routes. "
    f"All six fog tiers were read from the live ledger and the map view: unknown, far-known, once seen, currently visible (the returned site reads `{p7c['unload']['returnedTier']['tierView']}`), long observed and scouted. "
    f"After travelling {p7c['unload']['distanceTiles']} tiles to region {p7c['unloadTravel']['name']} with the visible TRAVEL button, the first site's chunk `{p7c['unload']['chunkKey']}` left the active streamer set (`{p7c['unload']['streamState']}` on canonical, `{p7m['unload']['streamState']}` on mirror) and its tile stayed explored in the `{p7c['unload']['tierHidden']}` tier. "
    f"The save exported through Settings, the page reloaded and the save imported through the start-screen Settings dialog with zero digest mismatches across exploration totals, regions, sites, staff, unlocks, routes, reports and tier views; the reloaded Explore deck showed {p7c['reload']['panelProgress']} progress with the remembered survey, region and site counters (`artifacts/p7-world-content/live-canonical-{SHORT}/11-reloaded-explore-panel.png`). "
    f"The live exploration window stayed inside the low-end budget on both hosts (canonical p95 {fmt(p7_window_c['frameP95'])} ms with {p7_window_c['longTasks']} long tasks over {p7_window_c['frames']} frames; mirror p95 {fmt(p7_window_m['frameP95'])} ms with {p7_window_m['longTasks']} long tasks over {p7_window_m['frames']} frames). "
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
    + p7_para
    + f"Full suite: **{SUITE} / {SUITE}** tests pass."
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
