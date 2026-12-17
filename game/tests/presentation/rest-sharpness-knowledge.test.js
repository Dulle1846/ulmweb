import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { state, resetState } from "../../js/core/state.js";
import { isLowEndPan, isWeakPan } from "../../js/presentation/weak-pan.js";

// The paused-view sharpening path changes backing density only. This guard
// reads the shipped modules directly so a future revealArea() call cannot
// quietly reopen fog when the camera settles or the player pauses.
const GAME_ROOT = new URL("../../", import.meta.url);

function read(relativePath) {
    return readFileSync(new URL(relativePath, GAME_ROOT), "utf8");
}

function stripComments(source) {
    return source
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function functionBody(source, name) {
    const start = source.indexOf(`function ${name}(`);
    if (start < 0) return "";
    const open = source.indexOf("{", start);
    if (open < 0) return "";
    let depth = 0;
    for (let index = open; index < source.length; index++) {
        if (source[index] === "{") depth += 1;
        else if (source[index] === "}") {
            depth -= 1;
            if (depth === 0) return source.slice(open + 1, index);
        }
    }
    return "";
}

test("a full-DPR phone pan keeps the sharp terrain layer", () => {
    resetState();
    state.mapPanning = true;
    state.settings = { renderScale: 0.7 };
    state.renderScale = 0.98;
    assert.equal(isWeakPan(), false, "the sharp DPR 2 moving view must not use the weak pan copy");
    assert.equal(isLowEndPan(), true, "the low-end pan shortcuts must stay active during that full-DPR move");
    state.renderScale = 0.7;
    assert.equal(isWeakPan(), true, "a reduced moving backing store still uses the weak pan path");
    assert.equal(isLowEndPan(), true, "a reduced low-end move keeps both the sharp-layer fallback and pan shortcuts");
    state.settings = { renderScale: 1 };
    state.renderScale = 1;
    assert.equal(isWeakPan(), false, "a full-resolution pan keeps the sharp layer");
    assert.equal(isLowEndPan(), false, "a full-resolution desktop pan keeps simulation and detail passes live");
    state.settings = { renderScale: 1, forestPerformance: true };
    state.mapPanning = true;
    assert.equal(isLowEndPan(), true, "the Performance setting opts into low-end pan thrift");
    state.mapPanning = false;
    state.renderScale = 0.98;
    assert.equal(isWeakPan(), false, "a resting sharp view never uses the weak pan path");
    assert.equal(isLowEndPan(), false, "a resting view never pauses simulation or detail work");
});

test("the paused rest-sharp path cannot reveal world knowledge", () => {
    const loop = stripComments(read("js/app/game-loop.js"));
    const rest = functionBody(loop, "updateRestSharp");
    assert.ok(rest.length > 400, "updateRestSharp must stay in the game loop");
    assert.doesNotMatch(rest, /\breveal(?:Area|Frontier)/,
        "becoming sharp must change resolution only");
    assert.doesNotMatch(rest, /\bexplor(?:ed|e|ation)\b/i,
        "becoming sharp must not touch exploration state");
    assert.doesNotMatch(loop, /\brevealArea\s*\(/,
        "the game loop must not call revealArea()");

    // Frontier survey is the player's look at the map and now keeps working
    // while paused or panning. It must stay a separate gesture in the loop and
    // must never move into the paused rest-sharp function above.
    assert.match(loop, /!worldOccluded&&state\.hasStarted[\s\S]{0,220}revealFrontierAroundCamera\(\)/,
        "frontier survey must remain an explicit camera gesture outside rest-sharp");
});

test("the shipped rest-sharp modules carry no revealArea call", () => {
    for (const relativePath of [
        "js/app/game-loop.js",
        "js/presentation/camera.js",
        "js/presentation/rendering/terrain.js",
    ]) {
        const source = stripComments(read(relativePath));
        assert.doesNotMatch(source, /\brevealArea\s*\(/,
            `${relativePath} must not reopen fog while the view sharpens`);
    }
});
