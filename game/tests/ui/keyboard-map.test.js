import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
    KEYBOARD_PAN_STEP, KEYBOARD_ZOOM_DELTA, mapKeyboardIntent, mapModifiedKeyboardIntent,
    isTextEntryTarget, isInteractiveTarget, mapInputBlockedFor, roadModePaintsOnDrag
} from "../../js/presentation/keyboard-map.js";

test("arrow keys and WASD pan the camera in the pressed direction", () => {
    for (const key of ["ArrowLeft", "a", "A"]) {
        assert.deepEqual(mapKeyboardIntent(key), { panX: -KEYBOARD_PAN_STEP, panY: 0 });
    }
    for (const key of ["ArrowRight", "d", "D"]) {
        assert.deepEqual(mapKeyboardIntent(key), { panX: KEYBOARD_PAN_STEP, panY: 0 });
    }
    for (const key of ["ArrowUp", "w", "W"]) {
        assert.deepEqual(mapKeyboardIntent(key), { panX: 0, panY: -KEYBOARD_PAN_STEP });
    }
    for (const key of ["ArrowDown", "s", "S"]) {
        assert.deepEqual(mapKeyboardIntent(key), { panX: 0, panY: KEYBOARD_PAN_STEP });
    }
});

test("card placement, pause, zoom and help match the advertised shortcuts", () => {
    assert.deepEqual(mapKeyboardIntent("Enter"), { place: true });
    assert.deepEqual(mapKeyboardIntent(" "), { place: true });
    assert.deepEqual(mapKeyboardIntent("p"), { togglePause: true });
    assert.deepEqual(mapKeyboardIntent("P"), { togglePause: true });
    assert.deepEqual(mapKeyboardIntent("1"), { zoomLevel: 1 });
    assert.deepEqual(mapKeyboardIntent("4"), { zoomLevel: 4 });
    assert.deepEqual(mapKeyboardIntent("5"), { zoomLevel: 5 });
    assert.deepEqual(mapKeyboardIntent("+"), { zoomDelta: -KEYBOARD_ZOOM_DELTA });
    assert.deepEqual(mapKeyboardIntent("-"), { zoomDelta: KEYBOARD_ZOOM_DELTA });
    assert.deepEqual(mapKeyboardIntent("?"), { help: true });
    assert.equal(mapKeyboardIntent("x"), null);
    assert.equal(mapKeyboardIntent("Escape"), null);
    assert.equal(mapKeyboardIntent("Tab"), null);
});

test("save and load shortcuts use modifier keys without stealing plain typing", () => {
    assert.deepEqual(mapModifiedKeyboardIntent("s", { ctrlKey: true }), { save: true });
    assert.deepEqual(mapModifiedKeyboardIntent("O", { metaKey: true }), { load: true });
    assert.equal(mapModifiedKeyboardIntent("s", {}), null);
    assert.equal(mapModifiedKeyboardIntent("o", { ctrlKey: true, altKey: true }), null);
    assert.equal(mapModifiedKeyboardIntent("x", { ctrlKey: true }), null);
});

test("text entry targets never receive map keyboard controls", () => {
    assert.equal(isTextEntryTarget({ tagName: "INPUT" }), true);
    assert.equal(isTextEntryTarget({ tagName: "TEXTAREA" }), true);
    assert.equal(isTextEntryTarget({ tagName: "SELECT" }), true);
    assert.equal(isTextEntryTarget({ tagName: "DIV", isContentEditable: true }), true);
    assert.equal(isTextEntryTarget({ tagName: "BUTTON" }), false);
    assert.equal(isTextEntryTarget(null), false);
});

test("focused controls never double-fire with card placement", () => {
    assert.equal(isInteractiveTarget({ tagName: "BUTTON" }), true);
    assert.equal(isInteractiveTarget({ tagName: "A" }), true);
    assert.equal(isInteractiveTarget({ tagName: "DIV", getAttribute: () => "button" }), true);
    assert.equal(isInteractiveTarget({ tagName: "INPUT" }), true);
    assert.equal(isInteractiveTarget({ tagName: "MAIN", getAttribute: () => null }), false);
    assert.equal(isInteractiveTarget(null), false);
});

test("pointer and touch drags share the route-mode pan gate", () => {
    const source = readFileSync(new URL("../../js/presentation/input.js", import.meta.url), "utf8");
    const pointerStart = source.indexOf('canvas.addEventListener("pointerdown"');
    const touchStart = source.indexOf('canvas.addEventListener("touchstart"');
    const touchMove = source.indexOf('canvas.addEventListener("touchmove"');
    const touchEnd = source.indexOf('canvas.addEventListener("touchend"');
    assert.ok(pointerStart > 0 && touchStart > pointerStart && touchMove > touchStart && touchEnd > touchMove);
    const pointerSlice = source.slice(pointerStart, touchStart);
    const touchStartSlice = source.slice(touchStart, touchMove);
    const touchMoveSlice = source.slice(touchMove, touchEnd);
    assert.match(pointerSlice, /roadModePaintsOnDrag\(getRoadBuildMode\(\)\)/);
    assert.match(touchStartSlice, /roadModePaintsOnDrag\(getRoadBuildMode\(\)\)/);
    assert.match(touchMoveSlice, /roadModePaintsOnDrag\(getRoadBuildMode\(\)\)/);
    assert.doesNotMatch(touchMoveSlice, /if\(getRoadBuildMode\(\)\)/);
});

test("road route mode keeps map panning available while paint modes keep the brush guard", () => {
    assert.equal(roadModePaintsOnDrag("route"), false, "route mode must not paint on drag");
    assert.equal(roadModePaintsOnDrag("dirt"), true, "dirt road mode paints on drag");
    assert.equal(roadModePaintsOnDrag("remove"), true, "remove mode paints on drag");
    assert.equal(mapInputBlockedFor({ roadMode: "route" }), false, "route mode must allow drag, keyboard and edge panning");
    assert.equal(mapInputBlockedFor({ roadMode: "dirt" }), true, "paint mode keeps the brush input guard");
    assert.equal(mapInputBlockedFor({ directBuildType: 60 }), true, "direct building placement keeps its guard");
    assert.equal(mapInputBlockedFor({ overlayOpen: true }), true, "an open screen overlay still blocks map input");
});
