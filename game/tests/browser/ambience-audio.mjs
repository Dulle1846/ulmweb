// Player-perspective proof for the living-world ambience.
//
// This is deliberately not a code-path smoke test. It founds a real realm
// through a real click, proves the browser created no AudioContext before that
// gesture, reads the master-path analyser for actual non-silent RMS, moves the
// camera to a different wood, brings a migration band to the camera, walks out
// of and back into the settled fields, and round-trips a saved volume/mute
// through a reload. It also fails on the exact "AudioContext was not allowed to
// start" warning the previous release left in the console.
//
// Run from game/:
//   node tests/browser/ambience-audio.mjs
// Or against the deployed build:
//   AUDIO_BASE_URL=https://kings-and-cards.pages.dev node tests/browser/ambience-audio.mjs

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { chromium } from "playwright";

const root = process.cwd();
const port = Number(process.env.AUDIO_PORT) || 4191;
const remoteBase = process.env.AUDIO_BASE_URL || process.env.E2E_BASE_URL || "";
const outDir = resolve(root, process.env.AUDIO_OUT || "artifacts/ambience-audio");
await mkdir(outDir, { recursive: true });

const mime = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
};
const server = remoteBase ? null : createServer(async (request, response) => {
    try {
        const pathname = decodeURIComponent(new URL(request.url, "http://127.0.0.1").pathname);
        const relative = pathname === "/" ? "index.html" : pathname.slice(1);
        const file = resolve(root, relative);
        if (file !== root && !file.startsWith(root + sep)) {
            response.writeHead(403).end("Forbidden");
            return;
        }
        const data = await readFile(file);
        response.writeHead(200, { "content-type": mime[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
        response.end(data);
    } catch {
        response.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    }
});
if (server) await new Promise(done => server.listen(port, "127.0.0.1", done));
const baseUrl = remoteBase || ("http://127.0.0.1:" + port);
let sourceVersion = null;
if (remoteBase) {
    const response = await fetch(new URL("/version.json", remoteBase), { cache: "no-store" });
    assert.equal(response.ok, true, "the deployed origin must serve version.json");
    sourceVersion = await response.json();
    assert.match(String(sourceVersion.commit || ""), /^[0-9a-f]{40}$/, "version.json must name the deployed commit");
}

const browser = await chromium.launch({
    headless: process.env.E2E_HEADED !== "1",
    // Keep ordinary Chrome's autoplay policy. The proof must unlock audio with
    // a real click, not with a permissive test flag, and it must not silence
    // the graph with the default headless mute switch.
    ignoreDefaultArgs: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
    args: [
        "--no-sandbox",
        "--disable-dev-shm-usage",
        "--autoplay-policy=document-user-activation-required",
    ],
});

const errors = [];
const consoleErrors = [];
const consoleWarnings = [];
const report = {
    source: { mode: remoteBase ? "deployed" : "local", baseUrl, version: sourceVersion },
    baseUrl,
    found: false,
    contextsBeforeGesture: null,
    contextCount: null,
    forestProbe: null,
    soundtrackProbe: null,
    biome: null,
    tide: null,
    realm: null,
    persistence: null,
    hidden: null,
    loadPause: null,
    warnings: consoleWarnings,
    errors,
    consoleErrors,
};

const waitForStatus = async (page, predicate, timeout = 12000, arg = null) => {
    const deadline = Date.now() + timeout;
    let latest = null;
    while (Date.now() < deadline) {
        latest = await page.evaluate(async () => (await import("./js/core/forest-ambience.js")).forestAmbienceStatus());
        if (predicate(latest, arg)) return latest;
        await new Promise(done => setTimeout(done, 120));
    }
    throw new Error("ambience status did not reach the expected state; latest=" + JSON.stringify(latest));
};

const dismissRealmEvent = async page => {
    if (await page.locator("#realm-event-modal").isVisible().catch(() => false)) {
        await page.locator("#realm-event-dismiss").click().catch(() => {});
    }
};

try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {
        const entry = { type: message.type(), text: message.text() };
        if (entry.type === "error") consoleErrors.push(entry.text);
        if (entry.type === "warning" || entry.type === "error") consoleWarnings.push(entry);
    });
    await page.addInitScript(() => {
        const Native = window.AudioContext;
        if (!Native) return;
        const created = [];
        const Wrapped = function (...args) {
            const context = new Native(...args);
            created.push(context);
            return context;
        };
        Wrapped.prototype = Native.prototype;
        Object.setPrototypeOf(Wrapped, Native);
        window.AudioContext = Wrapped;
        if (window.webkitAudioContext === Native) window.webkitAudioContext = Wrapped;
        window.__KAC_AUDIO_CONTEXTS__ = created;
    });

    await page.goto(baseUrl + "/", { waitUntil: "networkidle" });
    assert.equal(await page.title(), "KINGS & CARDS • Eternal Realm");
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 10000 });
    // pageshow and a restored tab previously constructed a context here. Give
    // those paths a full second to misbehave before the player touches anything.
    await page.waitForTimeout(1200);
    const before = await page.evaluate(() => ({
        contexts: window.__KAC_AUDIO_CONTEXTS__?.length || 0,
        states: (window.__KAC_AUDIO_CONTEXTS__ || []).map(context => context.state),
    }));
    report.contextsBeforeGesture = before;
    assert.equal(before.contexts, 0, "no AudioContext may exist before the first real gesture");

    await page.locator("#world-seed-input").fill("20261207");
    await page.locator("#player-name-input").fill("Audio-Watcher");
    // A real trusted pointer activation, not evaluate() or a synthetic event.
    await page.locator("#start-new-game-btn").click();
    await page.waitForFunction(() => (window.__KAC_AUDIO_CONTEXTS__?.length || 0) > 0, null, { timeout: 5000 });
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 30000 });
    await dismissRealmEvent(page);

    const contextState = await page.evaluate(() => ({
        count: window.__KAC_AUDIO_CONTEXTS__?.length || 0,
        states: (window.__KAC_AUDIO_CONTEXTS__ || []).map(context => context.state),
        currents: (window.__KAC_AUDIO_CONTEXTS__ || []).map(context => context.currentTime),
    }));
    report.contextCount = contextState;
    assert.ok(contextState.count >= 2, "music and forest ambience each need one gesture-created context");
    assert.equal(contextState.count, 2, "a normal founding session must create exactly two audio contexts");
    assert.ok(contextState.states.every(state => state === "running"),
        "both gesture-created contexts must be running: " + JSON.stringify(contextState.states));

    // Let the bed's scheduled fade-in finish before measuring the master path.
    await waitForStatus(page, status => status.running && status.contextState === "running" && status.targets.bed > 0, 15000);
    await page.waitForTimeout(1500);
    const forestProbe = await page.evaluate(async () => {
        const ambience = await import("./js/core/forest-ambience.js");
        return ambience.forestAmbienceProbe(260);
    });
    report.forestProbe = forestProbe;
    assert.equal(forestProbe.ok, true, "the forest analyser must be connected and running");
    assert.ok(forestProbe.samples >= 5, "the probe must collect real analyser frames");
    assert.ok(forestProbe.rms > 0.0005,
        "the forest master path must be non-silent, got RMS " + forestProbe.rms);
    assert.ok(forestProbe.status.mix.forest > 0,
        "the wood must own a non-zero forest bus: " + JSON.stringify(forestProbe.status.mix));

    const soundtrackProbe = await page.evaluate(async () => {
        const soundtrack = await import("./js/core/soundtrack.js");
        return soundtrack.soundtrackProbe(420);
    });
    report.soundtrackProbe = soundtrackProbe;
    assert.equal(soundtrackProbe.ok, true, "the soundtrack analyser must be running");
    assert.ok(soundtrackProbe.rms > 0.0002, "the music master path must be non-silent, got RMS " + soundtrackProbe.rms);

    // ── Biome mix ────────────────────────────────────────────────────
    const initialForest = forestProbe.status;
    const differentWood = await page.evaluate(async () => {
        const [{ state }, presentation] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/systems/forest-presentation.js"),
        ]);
        const start = presentation.forestReferenceScene();
        const currentId = start.profile?.id || null;
        let checked = 0;
        // Stay away from the map edge: clampCamera() would otherwise move the
        // centre away from the tile we just chose and the comparison would be
        // measuring the old wood again.
        for (let y = 12; y < state.worldH - 12 && checked < 900; y += 2) {
            for (let x = 12; x < state.worldW - 12 && checked < 900; x += 2) {
                if (!state.explored?.[x]?.[y]) continue;
                checked++;
                const scene = presentation.forestSceneAtTile(x, y);
                if (!scene?.profile?.id || scene.profile.id === currentId) continue;
                state.camera.x = x * 48 * state.zoom - state.canvas.width / 2;
                state.camera.y = y * 48 * state.zoom - state.canvas.height / 2;
                return { x, y, profileId: scene.profile.id, bed: scene.profile.sound?.bed || null, checked };
            }
        }
        return null;
    });
    assert.ok(differentWood, "the founding realm must contain a second regional wood to compare");
    const biomeStatus = await waitForStatus(page, (status, target) => status.profileId === target.profileId, 15000, differentWood);
    const cameraDebug = await page.evaluate(async () => {
        const [{ state }, presentation] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/systems/forest-presentation.js"),
        ]);
        return {
            camera: { x: state.camera.x, y: state.camera.y },
            zoom: state.zoom,
            canvas: { width: state.canvas.width, height: state.canvas.height },
            world: { w: state.worldW, h: state.worldH },
            scene: presentation.forestReferenceScene().profile?.id || null,
            modal: document.body.classList.contains("ui-modal-open"),
        };
    });
    await page.waitForTimeout(1500);
    const biomeProbe = await page.evaluate(async () => {
        const ambience = await import("./js/core/forest-ambience.js");
        return ambience.forestAmbienceProbe(220);
    });
    report.biome = {
        from: { profileId: initialForest.profileId, bed: initialForest.bed, mix: initialForest.mix, targets: initialForest.targets },
        to: { profileId: biomeStatus.profileId, bed: biomeStatus.bed, mix: biomeStatus.mix, targets: biomeStatus.targets },
        target: differentWood,
        camera: cameraDebug,
        probe: { rms: biomeProbe.rms, ok: biomeProbe.ok },
    };
    console.log("AUDIO BIOME", JSON.stringify({ initial: initialForest.profileId, target: differentWood, sampled: biomeStatus.profileId }));
    assert.notEqual(initialForest.profileId, biomeStatus.profileId, "camera movement must change the sampled regional wood");
    assert.ok(biomeStatus.targets.bed > 0, "the new wood must build a real bed");
    assert.ok(Math.abs(biomeStatus.mix.forest - initialForest.mix.forest) > 0.002,
        "the biome change must move the forest mix: " + JSON.stringify(report.biome));
    assert.ok(Math.abs(biomeStatus.targets.bed - initialForest.targets.bed) > 0.00005,
        "the biome change must move the real bed gain, not only the derived mix: " + JSON.stringify(report.biome));
    assert.equal(biomeProbe.ok, true);
    assert.ok(biomeProbe.rms > 0.0005, "the new wood must still be non-silent");

    // ── Migration tide mix ───────────────────────────────────────────
    // Pause the calendar so the band stays at the camera for the measurement;
    // the real game loop still samples the scene while the realm is paused.
    if (!(await page.evaluate(async () => (await import("./js/core/state.js")).state.isPaused))) {
        await page.locator("#pause-btn").click();
    }
    const spawnedTide = await page.evaluate(async () => {
        const [{ state }, tide] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/systems/goblin-tide.js"),
        ]);
        const zoom = Number(state.zoom) || 1;
        const center = {
            x: (state.camera.x + state.canvas.width / 2) / (48 * zoom),
            y: (state.camera.y + state.canvas.height / 2) / (48 * zoom),
        };
        const result = tide.spawnGoblinWave({ tribeId: "mossfang", start: center });
        if (!result?.ok || !result.wave) throw new Error("Could not spawn a real migration band");
        result.wave.x = center.x;
        result.wave.y = center.y;
        result.wave.actionDay = 0;
        result.wave.pauseDays = 99;
        return { center, wave: { x: result.wave.x, y: result.wave.y, population: result.wave.population } };
    });
    const tideStatus = await waitForStatus(page, status => status.mix.tide > 0.45 && status.targets.tide > 0, 15000);
    const beforeTide = biomeProbe;
    await page.waitForTimeout(1800);
    const tideProbe = await page.evaluate(async () => {
        const ambience = await import("./js/core/forest-ambience.js");
        return ambience.forestAmbienceProbe(300);
    });
    report.tide = {
        spawn: spawnedTide,
        status: { mix: tideStatus.mix, targets: tideStatus.targets, profileId: tideStatus.profileId },
        beforeRms: beforeTide.rms,
        afterRms: tideProbe.rms,
        probe: { ok: tideProbe.ok, durationMs: tideProbe.durationMs },
    };
    assert.ok(tideStatus.mix.tide > 0.45, "a band at the camera must raise the tide bus: " + JSON.stringify(tideStatus.mix));
    assert.ok(tideStatus.targets.tide > 0, "the tide must have a real gain target, not just a numeric scene");
    assert.equal(tideProbe.ok, true);
    assert.ok(tideProbe.rms > beforeTide.rms * 1.01,
        "the tide drone must measurably add energy: " + beforeTide.rms + " -> " + tideProbe.rms);

    // ── Settled realm mix ────────────────────────────────────────────
    const wilderness = await page.evaluate(async () => {
        const [{ state }, tide] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/systems/goblin-tide.js"),
        ]);
        // Keep the spawned band where it is; find a camera tile far from every
        // completed building. This is the real distance reading the hearth bus
        // uses, not a test-only override.
        const buildings = state.entities.filter(entity => !entity.dead && !entity.construction
            && typeof entity.isBuilding === "function" && entity.isBuilding());
        let best = { x: 2, y: 2, distance: -1 };
        for (let y = 4; y < state.worldH - 4; y += 4) {
            for (let x = 4; x < state.worldW - 4; x += 4) {
                let nearest = Infinity;
                for (const building of buildings) nearest = Math.min(nearest, Math.hypot(building.x - x, building.y - y));
                if (nearest > best.distance) best = { x, y, distance: nearest };
            }
        }
        state.camera.x = best.x * 48 * state.zoom - state.canvas.width / 2;
        state.camera.y = best.y * 48 * state.zoom - state.canvas.height / 2;
        return { ...best, buildings: buildings.length };
    });
    const wildStatus = await waitForStatus(page, status => status.mix.realm === 0 && status.targets.realm === 0, 15000);
    await page.waitForTimeout(1200);
    const wildProbe = await page.evaluate(async () => {
        const ambience = await import("./js/core/forest-ambience.js");
        return ambience.forestAmbienceProbe(220);
    });
    const home = await page.evaluate(async () => {
        const { state } = await import("./js/core/state.js");
        const building = state.entities.find(entity => !entity.dead && !entity.construction
            && typeof entity.isBuilding === "function" && entity.isBuilding());
        if (!building) throw new Error("The founded realm has no completed building to return to");
        state.camera.x = building.x * 48 * state.zoom - state.canvas.width / 2;
        state.camera.y = building.y * 48 * state.zoom - state.canvas.height / 2;
        return { id: building.id, type: building.type, x: building.x, y: building.y };
    });
    const homeStatus = await waitForStatus(page, status => status.mix.realm > 0.5 && status.targets.realm > 0, 15000);
    await page.waitForTimeout(1500);
    const homeProbe = await page.evaluate(async () => {
        const ambience = await import("./js/core/forest-ambience.js");
        return ambience.forestAmbienceProbe(260);
    });
    report.realm = {
        wilderness,
        wild: { mix: wildStatus.mix, targets: wildStatus.targets, rms: wildProbe.rms },
        home,
        home: { mix: homeStatus.mix, targets: homeStatus.targets, rms: homeProbe.rms },
    };
    assert.ok(wildStatus.mix.realm === 0, "open country must fade the realm layer completely");
    assert.ok(homeStatus.mix.realm > 0.5, "the settled fields must raise the hearth bus: " + JSON.stringify(homeStatus.mix));
    assert.ok(homeStatus.targets.realm >= wildStatus.targets.realm + 0.002,
        "the settled realm must add a real hearth gain, not only a scene number: " + JSON.stringify(report.realm));
    assert.equal(wildProbe.ok, true);
    assert.equal(homeProbe.ok, true);
    assert.ok(homeProbe.rms > 0.0005, "the combined realm mix must remain non-silent");
    assert.ok(Math.abs(homeProbe.rms - wildProbe.rms) > 0.0001,
        "moving from wilderness to a settled realm must change measured output energy: "
        + wildProbe.rms + " -> " + homeProbe.rms);

    // ── Persisted mute and volume ────────────────────────────────────
    await page.locator("#settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
    await page.locator("#settings-forest-ambience-volume").evaluate(element => {
        element.value = "65";
        element.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const volumeStatus = await waitForStatus(page, status => Math.abs(status.volume - 0.65) < 0.001
        && Math.abs(status.master - 0.65) < 0.05, 5000);
    assert.ok(Math.abs(volumeStatus.master - 0.65) < 0.05, "the volume slider must reach the live master gain");
    await page.locator("#settings-forest-ambience-toggle").uncheck({ force: true });
    await waitForStatus(page, status => status.enabled === false, 5000);
    const savedSettings = await page.evaluate(() => JSON.parse(localStorage.getItem("kings-and-cards:settings:v1") || "{}"));
    assert.equal(savedSettings.forestAmbience, false, "muting must use the existing persisted settings path");
    assert.ok(Math.abs(savedSettings.forestAmbienceVolume - 0.65) < 0.001, "volume must be saved as a real preference");
    await page.screenshot({ path: resolve(outDir, "ambience-audio-settings.png") });
    await page.locator("#settings-close").click();
    await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 5000 });

    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(1200);
    const afterReload = await page.evaluate(() => ({
        contexts: window.__KAC_AUDIO_CONTEXTS__?.length || 0,
        settings: JSON.parse(localStorage.getItem("kings-and-cards:settings:v1") || "{}"),
        continueEnabled: !document.querySelector("#continue-game-btn")?.disabled,
    }));
    report.persistence = { savedSettings, afterReload, liveVolume: { volume: volumeStatus.volume, master: volumeStatus.master } };
    assert.equal(afterReload.contexts, 0, "a reload with a saved realm must not create audio before a gesture");
    assert.equal(afterReload.settings.forestAmbience, false, "mute must survive a reload");
    assert.ok(Math.abs(afterReload.settings.forestAmbienceVolume - 0.65) < 0.001, "volume must survive a reload");
    assert.equal(afterReload.continueEnabled, true, "the founding autosave must offer a continue button");

    // A real click continues the realm. This is also the gesture that creates
    // the two contexts again.
    await page.locator("#continue-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 30000 });
    await dismissRealmEvent(page);
    // Ambience is still muted from the saved preference, so only the
    // soundtrack context should exist at this point.
    await page.waitForFunction(() => (window.__KAC_AUDIO_CONTEXTS__?.length || 0) >= 1, null, { timeout: 5000 });
    const continued = await page.evaluate(async () => {
        const ambience = await import("./js/core/forest-ambience.js");
        return {
            status: ambience.forestAmbienceStatus(),
            contexts: (window.__KAC_AUDIO_CONTEXTS__ || []).map(context => context.state),
        };
    });
    report.persistence.continued = continued;
    assert.equal(continued.status.enabled, false, "the restored mute must keep the bed stopped after continue");
    assert.equal(continued.status.running, false);
    assert.ok(continued.contexts.every(state => state === "running"), "continue must unlock the soundtrack context");

    // Re-enable through the visible settings control, then prove the saved
    // volume is the one reaching the master path.
    await page.locator("#settings-btn").click();
    await page.locator("#settings-modal").waitFor({ state: "visible", timeout: 5000 });
    assert.equal(await page.locator("#settings-forest-ambience-toggle").isChecked(), false);
    assert.equal(await page.locator("#settings-forest-ambience-volume").inputValue(), "65");
    await page.locator("#settings-forest-ambience-toggle").check({ force: true });
    await page.locator("#settings-close").click();
    await page.locator("#settings-modal").waitFor({ state: "hidden", timeout: 5000 });
    const restored = await waitForStatus(page, status => status.enabled && status.running && status.targets.bed > 0, 15000);
    await page.waitForTimeout(1400);
    const restoredProbe = await page.evaluate(async () => {
        const ambience = await import("./js/core/forest-ambience.js");
        return ambience.forestAmbienceProbe(260);
    });
    report.persistence.restored = {
        status: { enabled: restored.enabled, volume: restored.volume, running: restored.running, mix: restored.mix },
        probe: { ok: restoredProbe.ok, rms: restoredProbe.rms },
    };
    assert.ok(Math.abs(restored.volume - 0.65) < 0.001, "the restored volume must be 65%");
    assert.equal(restoredProbe.ok, true);
    assert.ok(restoredProbe.rms > 0.0005, "unmuting after reload must produce real audio, got RMS " + restoredProbe.rms);

    // ── Real save restore and hidden tab ────────────────────────────
    // The HUD Load button runs the shipped restore path, not a test-only
    // pause. Its own pause counter must move, and the restored realm must
    // resume audible ambience afterwards.
    const beforeLoad = await page.evaluate(async () => {
        const [{ forestAmbienceStatus }, { soundtrackStatus }] = await Promise.all([
            import("./js/core/forest-ambience.js"),
            import("./js/core/soundtrack.js"),
        ]);
        return { forest: forestAmbienceStatus().loadPauses, soundtrack: soundtrackStatus().loadPauses };
    });
    await page.locator("#load-btn").click();
    const duringLoad = await waitForStatus(page, (status, before) => status.loadPauses > before, 15000, beforeLoad.forest);
    const soundtrackDuringLoad = await page.evaluate(async () => (await import("./js/core/soundtrack.js")).soundtrackStatus());
    const afterLoad = await waitForStatus(page, status => !status.paused && status.running && status.targets.bed > 0, 20000);
    report.loadPause = {
        before: beforeLoad,
        during: { loadPauses: duringLoad.loadPauses, paused: duringLoad.paused, running: duringLoad.running, voices: duringLoad.voices },
        soundtrack: { loadPauses: soundtrackDuringLoad.loadPauses, paused: soundtrackDuringLoad.paused, voices: soundtrackDuringLoad.voices },
        after: { paused: afterLoad.paused, running: afterLoad.running, targets: afterLoad.targets },
    };
    assert.ok(duringLoad.loadPauses > beforeLoad.forest, "the HUD Load path must invoke the forest load pause");
    assert.ok(soundtrackDuringLoad.loadPauses > beforeLoad.soundtrack, "the HUD Load path must invoke the music load pause");
    assert.equal(afterLoad.paused, false, "the restore must release the load pause");
    assert.equal(afterLoad.running, true, "the restored realm must resume a real ambience bed");
    assert.ok(afterLoad.targets.bed > 0);

    // Directly exercise the same pause the restore uses, so the test can see
    // the voices are actually stopped, not merely skipped by a timing window.
    // Start a real buffer-source cue first: a hush source used to outlive both
    // hide and load because only oscillators were tracked.
    const cueBeforeHide = await page.evaluate(async () => {
        const [ambience, presentation] = await Promise.all([
            import("./js/core/forest-ambience.js"),
            import("./js/systems/forest-presentation.js"),
        ]);
        const scene = presentation.forestReferenceScene();
        return ambience.previewForestAmbience(scene.profile, scene, "hush");
    });
    report.hidden = { cue: { ok: cueBeforeHide.ok, kind: cueBeforeHide.cue?.kind || null } };
    assert.equal(cueBeforeHide.ok, true, "the hush cue must start before the silence test");
    assert.equal(cueBeforeHide.cue?.kind, "hush");
    await page.evaluate(async () => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await page.waitForTimeout(300);
    const hidden = await page.evaluate(async () => {
        const [{ forestAmbienceStatus, forestAmbienceProbe }, { soundtrackStatus, soundtrackProbe }] = await Promise.all([
            import("./js/core/forest-ambience.js"),
            import("./js/core/soundtrack.js"),
        ]);
        return {
            forest: forestAmbienceStatus(),
            soundtrack: soundtrackStatus(),
            silence: await forestAmbienceProbe(240),
            musicSilence: await soundtrackProbe(240),
        };
    });
    report.hidden.forest = { paused: hidden.forest.hiddenPaused, running: hidden.forest.running, voices: hidden.forest.voices };
    report.hidden.soundtrack = { paused: hidden.soundtrack.hiddenPaused, running: hidden.soundtrack.running, voices: hidden.soundtrack.voices };
    report.hidden.silence = { ok: hidden.silence.ok, rms: hidden.silence.rms, samples: hidden.silence.samples };
    report.hidden.musicSilence = { ok: hidden.musicSilence.ok, rms: hidden.musicSilence.rms, samples: hidden.musicSilence.samples };
    assert.equal(hidden.forest.hiddenPaused, true, "a hidden tab must latch the ambience pause");
    assert.equal(hidden.forest.running, false, "a hidden tab must stop the bed rather than keep scheduling");
    assert.equal(hidden.forest.voices, 0, "a hidden tab must stop the buffer cue and every other voice");
    assert.equal(hidden.soundtrack.hiddenPaused, true, "a hidden tab must latch the soundtrack pause too");
    assert.equal(hidden.soundtrack.running, false, "a hidden tab must stop the theme rather than restart it");
    assert.equal(hidden.silence.ok, true, "the master path must stay measurable while hidden");
    assert.ok(hidden.silence.rms < 0.0001,
        "a hidden tab must be silent on the real master path, got RMS " + hidden.silence.rms);
    assert.equal(hidden.musicSilence.ok, true, "the music master path must stay measurable while hidden");
    assert.ok(hidden.musicSilence.rms < 0.0001,
        "a hidden tab must be silent on the music master path, got RMS " + hidden.musicSilence.rms);
    // pageshow must not revive either bus while the tab is hidden; this is the
    // exact path that previously restarted the theme outside a visible tab.
    await page.evaluate(() => window.dispatchEvent(new Event("pageshow")));
    await page.waitForTimeout(300);
    const hiddenAfterPageShow = await page.evaluate(async () => {
        const [{ forestAmbienceStatus }, { soundtrackStatus }] = await Promise.all([
            import("./js/core/forest-ambience.js"),
            import("./js/core/soundtrack.js"),
        ]);
        return { forest: forestAmbienceStatus(), soundtrack: soundtrackStatus() };
    });
    report.hidden.afterPageShow = {
        forest: { running: hiddenAfterPageShow.forest.running, voices: hiddenAfterPageShow.forest.voices },
        soundtrack: { running: hiddenAfterPageShow.soundtrack.running, voices: hiddenAfterPageShow.soundtrack.voices },
    };
    assert.equal(hiddenAfterPageShow.forest.running, false, "pageshow must not revive the bed in a hidden tab");
    assert.equal(hiddenAfterPageShow.soundtrack.running, false, "pageshow must not revive the theme in a hidden tab");
    await page.evaluate(async () => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
        document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitForStatus(page, status => status.hiddenPaused === false && status.running && status.targets.bed > 0, 15000);
    await page.waitForFunction(async () => (await import("./js/core/soundtrack.js")).soundtrackStatus().running,
        null, { timeout: 15000 });

    const loadCue = await page.evaluate(async () => {
        const [ambience, presentation] = await Promise.all([
            import("./js/core/forest-ambience.js"),
            import("./js/systems/forest-presentation.js"),
        ]);
        const scene = presentation.forestReferenceScene();
        return ambience.previewForestAmbience(scene.profile, scene, "hush");
    });
    assert.equal(loadCue.ok, true, "the hush cue must start before the direct load silence test");
    const loadPause = await page.evaluate(async () => {
        const [ambience, soundtrack] = await Promise.all([
            import("./js/core/forest-ambience.js"),
            import("./js/core/soundtrack.js"),
        ]);
        ambience.setForestAmbienceLoadPaused(true);
        soundtrack.setSoundtrackLoadPaused(true);
        // The master is stepped to zero synchronously; one render quantum is
        // enough for the analyser and the status read to see the new value.
        await new Promise(resolve => setTimeout(resolve, 40));
        const paused = ambience.forestAmbienceStatus();
        const musicPaused = soundtrack.soundtrackStatus();
        const silence = await ambience.forestAmbienceProbe(240);
        const musicSilence = await soundtrack.soundtrackProbe(240);
        ambience.setForestAmbienceLoadPaused(false);
        soundtrack.setSoundtrackLoadPaused(false);
        return {
            paused: { paused: paused.paused, running: paused.running, voices: paused.voices, master: paused.master },
            musicPaused: { paused: musicPaused.paused, running: musicPaused.running, voices: musicPaused.voices, master: musicPaused.master },
            silence: { ok: silence.ok, rms: silence.rms },
            musicSilence: { ok: musicSilence.ok, rms: musicSilence.rms },
            resumed: ambience.forestAmbienceStatus(),
            musicResumed: soundtrack.soundtrackStatus(),
        };
    });
    report.loadPause.direct = loadPause;
    assert.equal(loadPause.paused.paused, true);
    assert.equal(loadPause.paused.running, false, "a load pause must stop the bed");
    assert.equal(loadPause.paused.voices, 0, "a load pause must stop scheduled cue voices");
    assert.equal(loadPause.paused.master, 0, "a load pause must step the forest master to zero immediately");
    assert.equal(loadPause.musicPaused.paused, true);
    assert.equal(loadPause.musicPaused.running, false, "a load pause must stop the theme");
    assert.equal(loadPause.musicPaused.master, 0, "a load pause must step the music master to zero immediately");
    assert.equal(loadPause.silence.ok, true);
    assert.ok(loadPause.silence.rms < 0.0001,
        "a load pause must silence the master path, got RMS " + loadPause.silence.rms);
    assert.equal(loadPause.musicSilence.ok, true);
    assert.ok(loadPause.musicSilence.rms < 0.0001,
        "a load pause must silence the music master path, got RMS " + loadPause.musicSilence.rms);
    assert.equal(loadPause.resumed.paused, false);
    assert.equal(loadPause.musicResumed.paused, false);

    // ── Reload with ambience enabled, continue as the first gesture ──
    // This is the ordinary returning-player path: no context may exist on the
    // start screen, then one real Continue click must unlock both buses and the
    // restored realm's bed must become audible.
    await page.reload({ waitUntil: "networkidle" });
    await page.locator("#start-screen").waitFor({ state: "visible", timeout: 10000 });
    await page.waitForTimeout(900);
    const beforeContinue = await page.evaluate(() => ({
        contexts: window.__KAC_AUDIO_CONTEXTS__?.length || 0,
        ambience: JSON.parse(localStorage.getItem("kings-and-cards:settings:v1") || "{}").forestAmbience,
    }));
    assert.equal(beforeContinue.contexts, 0, "an enabled ambience must still wait for the first gesture after reload");
    assert.equal(beforeContinue.ambience, true, "the re-enabled ambience preference must persist");
    await page.locator("#continue-game-btn").click();
    await page.locator("#start-screen").waitFor({ state: "hidden", timeout: 30000 });
    await dismissRealmEvent(page);
    const started = await waitForStatus(page, status => status.enabled && status.running && status.targets.bed > 0, 20000);
    await page.waitForTimeout(1200);
    const reloadProbe = await page.evaluate(async () => ({
        probe: await (await import("./js/core/forest-ambience.js")).forestAmbienceProbe(260),
        contexts: (window.__KAC_AUDIO_CONTEXTS__ || []).map(context => context.state),
    }));
    report.reloadStart = {
        beforeContinue,
        status: { enabled: started.enabled, running: started.running, targets: started.targets, mix: started.mix },
        probe: { ok: reloadProbe.probe.ok, rms: reloadProbe.probe.rms },
        contexts: reloadProbe.contexts,
    };
    assert.ok(reloadProbe.contexts.filter(state => state === "running").length >= 2,
        "continue must unlock both the music and ambience contexts");
    assert.equal(reloadProbe.probe.ok, true);
    assert.ok(reloadProbe.probe.rms > 0.0005,
        "continue must start a non-silent ambience bed, got RMS " + reloadProbe.probe.rms
        + " " + JSON.stringify({
            master: reloadProbe.probe.status?.master,
            volume: reloadProbe.probe.status?.volume,
            loadPaused: reloadProbe.probe.status?.loadPaused,
            hiddenPaused: reloadProbe.probe.status?.hiddenPaused,
            running: reloadProbe.probe.status?.running,
            targets: reloadProbe.probe.status?.targets,
        }));

    const autoplay = [...consoleWarnings, ...errors].filter(entry => {
        const text = typeof entry === "string" ? entry : entry.text;
        return /AudioContext was not allowed to start|autoplay|NotAllowedError|play\(\) failed/i.test(text);
    });
    report.autoplay = autoplay;
    assert.equal(autoplay.length, 0, "no autoplay warning or blocked play may remain: " + JSON.stringify(autoplay));
    assert.equal(errors.length, 0, "no page errors may occur: " + JSON.stringify(errors));
    assert.equal(consoleErrors.length, 0, "no console errors may occur: " + JSON.stringify(consoleErrors));
    assert.equal(consoleWarnings.length, 0, "no console warnings may occur in a normal session: " + JSON.stringify(consoleWarnings));

    const expectedCommit = process.env.AUDIO_EXPECT_COMMIT || "";
    if (expectedCommit) {
        assert.equal(report.source?.version?.commit, expectedCommit,
            "the live ambience proof must be bound to the exact deployed runtime");
    }

    // A final player-visible frame after the settings round-trip.
    await page.screenshot({ path: resolve(outDir, "ambience-audio-realm.png") });
    report.screenshots = ["ambience-audio-settings.png", "ambience-audio-realm.png"];
    await writeFile(resolve(outDir, "ambience-audio.json"), JSON.stringify(report, null, 2) + "\n");
    console.log("AMBIENCE AUDIO PROOF", JSON.stringify({
        contexts: report.contextCount,
        forestRms: report.forestProbe.rms,
        soundtrackRms: report.soundtrackProbe.rms,
        biome: { from: report.biome.from.profileId, to: report.biome.to.profileId, mix: report.biome.to.mix },
        tide: { before: report.tide.beforeRms, after: report.tide.afterRms, mix: report.tide.status.mix },
        realm: { wild: report.realm.wild.mix, home: report.realm.home.mix },
        persistedVolume: report.persistence.restored.status.volume,
        warnings: report.autoplay.length,
    }));
} finally {
    await browser.close();
    if (server) await new Promise(done => server.close(done));
}
