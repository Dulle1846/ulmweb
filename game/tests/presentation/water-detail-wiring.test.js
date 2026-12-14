import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { drawCoastWater } from "../../js/presentation/rendering/coast-render.js";
import { reefIceSiteForSeed } from "../browser/terrain-reef-ice-site.mjs";

const source = readFileSync(
    new URL("../../js/presentation/rendering/terrain.js", import.meta.url),
    "utf8",
);
const optical = readFileSync(
    new URL("../../js/presentation/rendering/optical-atmosphere.js", import.meta.url),
    "utf8",
);
const coast = readFileSync(
    new URL("../../js/presentation/rendering/coast-render.js", import.meta.url),
    "utf8",
);

function functionBody(file, name) {
    const start = file.indexOf(`function ${name}(`);
    if (start < 0) return "";
    const open = file.indexOf("{", start);
    if (open < 0) return "";
    let depth = 0;
    for (let index = open; index < file.length; index++) {
        if (file[index] === "{") depth += 1;
        else if (file[index] === "}") {
            depth -= 1;
            if (depth === 0) return file.slice(open + 1, index);
        }
    }
    return "";
}

test("the live water painters keep the far-zoom policy and carry no dead painter", () => {
    // These two painters were deleted after the lattice fix. A future edit that
    // restores them must also restore a live call site and a proof that they
    // cannot stamp the far tile grid again.
    assert.doesNotMatch(source, /\bdrawWaterGlint\b|\bdrawShoreFoam\b|\blandWithinTiles\b/,
        "the dead glint, foam and land-within helpers must stay deleted");
    assert.doesNotMatch(coast, /\bwavePath\b|\bwaterVisible\b/,
        "the coast pass must not carry a conditional wave/surf path");

    // The moving ripple is the remaining live pale painter. Its gate is in the
    // function that actually draws the arcs, not in a helper that nothing calls.
    const motion = functionBody(optical, "drawWaterMotion");
    assert.ok(motion.length > 200, "drawWaterMotion must stay in the live optical pass");
    assert.match(motion, /waterDetailVisibleAt\(zoom, state\.renderScale\)/,
        "the live ripple pass must use the shared CSS zoom gate");

    // Reefs, sandbanks and ice are place-shaped ecology. They must be drawn
    // unconditionally when their profile is present, not hidden by the far
    // lattice gate. Only the per-tile surf/wave marks are gone.
    const coastWater = functionBody(coast, "drawCoastWater");
    assert.ok(coastWater.length > 300, "drawCoastWater must stay in the live coast pass");
    for (const mark of ["profile.landform.reef", "profile.landform.sandbank", "profile.climate.ice"]) {
        assert.match(coastWater, new RegExp(mark.replace(".", "\\.")),
            `${mark} must stay visible on coastal water`);
    }
    assert.match(source, /drawCoastWater\(ctx, px, py, cellPx, coast, s1, s2, s3, tick\);/,
        "the terrain pass must call the restored coast water painter");
    assert.match(source, /coastalShore, waterDetailVisibleForCell\(cellPx\)\)/,
        "baked coastal wildlife must receive the drawn-cell decision");

    const details = functionBody(coast, "drawCoastDetails");
    assert.match(details, /fauna\.length && faunaVisible/,
        "coast wildlife must obey the live detail flag");
});

test("the real coast painter draws reefs, sandbanks and ice at far cell size", () => {
    const operations = [];
    const ctx = {
        save() {}, restore() {}, beginPath() {},
        ellipse(...args) { operations.push(["ellipse", ...args]); },
        fill() { operations.push(["fill"]); },
        stroke() { operations.push(["stroke"]); },
        moveTo() {}, quadraticCurveTo() { operations.push(["quadratic"]); },
        set fillStyle(value) {}, set strokeStyle(value) {}, set lineWidth(value) {},
    };
    const profile = {
        coastal: true, water: { sea: true },
        visual: { rockHex: "#556655", sandHex: "#c9b483", iceHex: "#dcecf2" },
        landform: { reef: 1, sandbank: 1 },
        climate: { ice: 1 },
    };
    // 70 px is the desktop far coast cell that used to skip the whole pass.
    drawCoastWater(ctx, 100, 100, 70, profile, 0.1, 0.1, 0.1, 120);
    assert.equal(operations.filter(op => op[0] === "ellipse").length, 5,
        "three reef ellipses and two ice ellipses must reach the canvas");
    assert.equal(operations.filter(op => op[0] === "fill").length, 5,
        "reef and ice marks must be filled");
    assert.equal(operations.filter(op => op[0] === "quadratic").length, 2,
        "the sandbank ridge and its under-edge must reach the canvas");
    assert.equal(operations.filter(op => op[0] === "stroke").length, 7,
        "three reef outlines, two sandbank strokes and two ice rims must be painted");
});

test("the real coast painter spends outline strokes only at close cell size", () => {
    const operations = [];
    const ctx = {
        save() {}, restore() {}, beginPath() {},
        ellipse(...args) { operations.push(["ellipse", ...args]); },
        fill() { operations.push(["fill"]); },
        stroke() { operations.push(["stroke"]); },
        moveTo() {}, quadraticCurveTo() { operations.push(["quadratic"]); },
        set fillStyle(value) {}, set strokeStyle(value) {}, set lineWidth(value) {}
    };
    const profile = {
        coastal: true, water: { sea: true },
        visual: { rockHex: "#556655", sandHex: "#c9b483", iceHex: "#dcecf2" },
        landform: { reef: 1, sandbank: 1 },
        climate: { ice: 1 }
    };
    // A far coast cell is too small to show an outline. The fills stay, but the
    // close-zoom edges must not spend strokes across a whole distant coast.
    drawCoastWater(ctx, 100, 100, 24, profile, 0.1, 0.1, 0.1, 120);
    assert.equal(operations.filter(op => op[0] === "ellipse").length, 5,
        "the reef and ice fills must still reach the canvas");
    assert.equal(operations.filter(op => op[0] === "fill").length, 5,
        "the far coast keeps the filled detail");
    assert.equal(operations.filter(op => op[0] === "quadratic").length, 1,
        "the far coast keeps only the pale sandbank ridge");
    assert.equal(operations.filter(op => op[0] === "stroke").length, 1,
        "only the pale sandbank ridge may stroke at far cell size");
});

test("the reef/ice close site map fails loudly and uses the painter gates", () => {
    const site = reefIceSiteForSeed(20261214);
    assert.equal(site.x, 87, "seed 20261214 must keep its measured reef/ice tile");
    assert.equal(site.y, 84, "seed 20261214 must keep its measured reef/ice tile");
    assert.throws(() => reefIceSiteForSeed(7),
        /No reef\/ice close site is recorded for seed 7/,
        "a changed seed must fail loudly instead of skipping the close capture");
    for (const constant of [
        "COAST_DETAIL_REEF_MIN", "COAST_DETAIL_SANDBANK_MIN",
        "COAST_DETAIL_ICE_MIN", "COAST_DETAIL_ROLL_MAX",
    ]) {
        assert.match(coast, new RegExp(`export const ${constant} =`),
            `${constant} must stay the single painter gate for close-target selection`);
    }
    assert.match(functionBody(coast, "drawCoastWater"), /profile\.climate\.ice > COAST_DETAIL_ICE_MIN/,
        "the painter must use the shared ice gate");
    const harness = readFileSync(
        new URL("../browser/terrain-sharpness-proof.mjs", import.meta.url), "utf8");
    assert.match(harness, /COAST_DETAIL_ICE_MIN/,
        "the close-target selector must use the shared ice gate");
    assert.doesNotMatch(harness, /climate\?\.ice > 0\.25/,
        "the close-target selector must not drift back to the old 0.25 ice gate");
});

test("coast ecology is sparse instead of one stamp on every tile", () => {
    const profile = {
        coastal: true, water: { sea: true },
        visual: { rockHex: "#556655", sandHex: "#c9b483", iceHex: "#dcecf2" },
        landform: { reef: 1, sandbank: 1 },
        climate: { ice: 1 },
    };
    let marked = 0;
    for (let index = 0; index < 100; index++) {
        let fills = 0;
        const ctx = {
            save() {}, restore() {}, beginPath() {},
            ellipse() {}, moveTo() {}, quadraticCurveTo() {},
            fill() { fills += 1; }, stroke() {},
            set fillStyle(value) {}, set strokeStyle(value) {}, set lineWidth(value) {},
        };
        drawCoastWater(ctx, 100, 100, 70, profile,
            (index * 0.37) % 1, (index * 0.61) % 1, (index * 0.83) % 1, 120);
        if (fills > 0) marked += 1;
    }
    // The old painter stamped all three marks on every water tile. A sparse
    // hash keeps the same ecology visible without rebuilding a tile grid.
    assert.ok(marked >= 5 && marked <= 40,
        `coast ecology must stay sparse, got ${marked} of 100 tiles marked`);
});
