// Independent 1.5 water benchmark. Measures the derived hydrology grid, the
// bounded flood footprint, the downstream pollution walk and a 25-year water
// ledger on the sizes the game actually generates. This is an audit tool, not
// a gate: timings are reported, not asserted.
import { performance } from "node:perf_hooks";
import { state, resetState } from "../js/core/state.js";
import { initWorld } from "../js/world/world.js";
import { resolveWorldDimensions } from "../js/world/terrain-model.js";
import {
    ensureHydrology, ensureWater, restoreWater, serializeWater, updateWater,
    waterEffectsAt, waterFloodExtent, waterRiverQualityAt, waterSurveyAt,
} from "../js/systems/water.js";

function makeCanvas() {
    const context = {
        createImageData(width, height) { return { width, height, data: new Uint8ClampedArray(width * height * 4) }; },
        putImageData() {}, clearRect() {}, fillRect() {}, drawImage() {}, save() {}, restore() {},
    };
    return { width: 1, height: 1, style: {}, getContext() { return context; } };
}
globalThis.document = { createElement: () => makeCanvas() };
globalThis.__KAC_LOAD_TIMES = {};

const BASE = {
    shape: "continent", water: 48, landmass: 52, fertility: 55, forests: 52,
    mountains: 55, ruggedness: 55, rivers: 55, lakes: 55, coastline: 50,
    snow: 50, wetlands: 55, aridity: 50,
};
const round = value => Math.round(value * 100) / 100;

function setup(seed, size, climate) {
    resetState();
    const started = performance.now();
    initWorld(seed, { ...BASE, size, climate });
    const worldMs = performance.now() - started;
    state.hasStarted = true;
    state.year = 1;
    state.dayOfYear = 0;
    state.seasonIndex = 0;
    state.resources = { wood: 900, stone: 900, gold: 900, food: 400 };
    state.entities = [];
    ensureWater();
    return {
        worldMs,
        hydrologyMs: Number(globalThis.__KAC_LOAD_TIMES?.hydrologyMs) || 0,
        hydrology: state.hydrology,
        dims: resolveWorldDimensions({ ...BASE, size, climate }),
    };
}

function floodCell(hydrology) {
    for (let index = 0; index < hydrology.channel.length; index++) {
        if (hydrology.channel[index] && hydrology.riverId[index] >= 0 && !hydrology.water[index]) {
            return { x: index % hydrology.width, y: (index / hydrology.width) | 0, index };
        }
    }
    return null;
}

const report = { generatedAt: new Date().toISOString(), seeds: [], sizes: [], ledger: null, save: null };

for (const [seed, climate] of [[20261129, "temperate"], [20261201, "arid"], [20261215, "snow"]]) {
    const world = setup(seed, "standard", climate);
    const hydrology = world.hydrology;
    const entry = {
        seed, climate, size: "standard",
        worldMs: round(world.worldMs), hydrologyMs: round(world.hydrologyMs),
        counts: { ...hydrology.counts },
    };
    // Cold derived pass with no flood.
    state.water.revision += 1;
    let started = performance.now();
    waterEffectsAt(0, 0);
    entry.derivedColdMs = round(performance.now() - started);

    // Same pass with a severe flood on a land channel.
    const origin = floodCell(hydrology);
    if (origin) {
        state.water.events = [{
            id: "flood:1:" + origin.x + ":" + origin.y, kind: "flood", year: 1,
            x: origin.x, y: origin.y, label: "River flood", note: "audit", severity: 0.95,
            active: true, resolvedYear: 0, repairCost: { gold: 6, wood: 5, stone: 2 }, effect: "audit",
        }];
        state.water.revision += 1;
        started = performance.now();
        waterEffectsAt(0, 0);
        entry.floodDerivedMs = round(performance.now() - started);
        entry.flood = waterFloodExtent();
        entry.surveyMs = round((() => { const at = performance.now(); waterSurveyAt(origin.x, origin.y); return performance.now() - at; })());
        let head = null, mouth = null, headFlow = Infinity, mouthFlow = -Infinity;
        for (let index = 0; index < hydrology.channel.length; index++) {
            if (!hydrology.channel[index] || hydrology.riverId[index] < 0) continue;
            const flow = hydrology.flowAccum[index];
            if (flow < headFlow) { headFlow = flow; head = index; }
            if (flow > mouthFlow) { mouthFlow = flow; mouth = index; }
        }
        if (head !== null && mouth !== null) {
            entry.riverLoad = {
                head: waterRiverQualityAt(head % hydrology.width, (head / hydrology.width) | 0),
                mouth: waterRiverQualityAt(mouth % hydrology.width, (mouth / hydrology.width) | 0),
            };
        }
    }
    report.seeds.push(entry);
}

for (const size of ["compact", "standard", "grand", "colossal"]) {
    const world = setup(20261129, size, "temperate");
    report.sizes.push({
        size, worldMs: round(world.worldMs), hydrologyMs: round(world.hydrologyMs),
        cells: world.hydrology.width * world.hydrology.height,
        counts: { ...world.hydrology.counts },
    });
}

// The 25-year ledger pass on a standard world, in one sitting.
const world = setup(20261129, "standard", "temperate");
const ledgerStarted = performance.now();
let worstYearMs = 0;
for (let year = 1; year <= 25; year++) {
    state.year = year;
    state.dayOfYear = ((year - 1) * 4) % 360;
    state.seasonIndex = year % 4;
    const at = performance.now();
    updateWater({ force: true });
    worstYearMs = Math.max(worstYearMs, performance.now() - at);
}
report.ledger = {
    years: 25,
    totalMs: round(performance.now() - ledgerStarted),
    worstYearMs: round(worstYearMs),
    events: state.water.events.length,
    history: state.water.history.length,
    tiles: Object.keys(state.water.tiles).length,
};
const saveStarted = performance.now();
const snapshot = serializeWater();
const text = JSON.stringify(snapshot);
const saveMs = performance.now() - saveStarted;
const loadStarted = performance.now();
restoreWater(JSON.parse(text));
report.save = { bytes: Buffer.byteLength(text), saveMs: round(saveMs), loadMs: round(performance.now() - loadStarted) };

console.log(JSON.stringify(report, null, 2));
