import test from "node:test";
import assert from "node:assert/strict";
import { state } from "../../js/core/state.js";
import { CELL } from "../../js/core/config.js";
import { createFrontierState } from "../../js/world/frontier.js";
import { WORLD_COORD_LIMIT } from "../../js/world/coordinates.js";
import {
    cameraCenterWorld, clampCamera, screenToTile, screenToWorld,
    tileCenterToScreen, tileToScreen, viewToWorld, worldToScreen, worldToView,
} from "../../js/presentation/camera.js";

function seedCamera({ width = 1200, height = 800, zoom = 1, cameraX = 0, cameraY = 0 } = {}) {
    state.canvas = { width, height };
    state.zoom = zoom;
    state.zoomTarget = zoom;
    state.renderScale = 1;
    state.camera = { x: cameraX, y: cameraY };
    state.frontier = createFrontierState({ mode: "endless" });
}

test("screen pixels become signed tiles at every edge", () => {
    seedCamera();
    assert.deepEqual(screenToTile(0, 0), { x: 0, y: 0 });
    assert.deepEqual(screenToTile(CELL - 0.01, CELL - 0.01), { x: 0, y: 0 });
    assert.deepEqual(screenToTile(CELL, CELL), { x: 1, y: 1 });
    assert.deepEqual(screenToTile(-0.01, -0.01), { x: -1, y: -1 });
    assert.deepEqual(screenToTile(-CELL, -CELL), { x: -1, y: -1 });
    assert.deepEqual(screenToTile(-CELL - 0.01, 0), { x: -2, y: 0 });
});

test("camera movement changes the screen tile, never the stored tile", () => {
    seedCamera({ cameraX: 100 * CELL, cameraY: -50 * CELL });
    assert.deepEqual(screenToTile(0, 0), { x: 100, y: -50 });
    const world = screenToWorld(24, 24);
    assert.ok(Math.abs(world.x - 100.5) < 1e-9 && Math.abs(world.y + 49.5) < 1e-9);
    const stored = { x: -4500, y: 4500 };
    state.camera.x = -52;
    state.camera.y = 18;
    assert.deepEqual(screenToTile(0, 0), { x: -2, y: 0 });
    assert.deepEqual(stored, { x: -4500, y: 4500 }, "the durable tile must not follow the camera");
});

test("tile and screen conversion round-trips at the safe-range edge", () => {
    seedCamera({ zoom: 0.18, cameraX: 0, cameraY: 0 });
    const tile = { x: 999999.25, y: -999999.25 };
    state.camera.x = 999900 * CELL * state.zoom;
    state.camera.y = -999900 * CELL * state.zoom;
    const screen = tileToScreen(tile.x, tile.y);
    const back = screenToWorld(screen.x, screen.y);
    assert.ok(Math.abs(back.x - tile.x) < 1e-9, back.x + " != " + tile.x);
    assert.ok(Math.abs(back.y - tile.y) < 1e-9, back.y + " != " + tile.y);

    const view = worldToView(tile.x, tile.y);
    assert.ok(Math.abs(view.x) < 1e6 && Math.abs(view.y) < 1e6,
        "canvas maths receives a small camera-local offset, not a world-scale number");
    const fromView = viewToWorld(view.x, view.y);
    assert.ok(Math.abs(fromView.x - tile.x) < 1e-9 && Math.abs(fromView.y - tile.y) < 1e-9);

    const centre = tileCenterToScreen(999999, -999999);
    assert.ok(Math.abs(centre.x - tileToScreen(999999.5, -999999.5).x) < 1e-9);
});

test("camera clamp is a numeric guard, not the old world rectangle", () => {
    seedCamera({ zoom: 0.18 });
    const limit = WORLD_COORD_LIMIT * CELL * state.zoom;
    for (const [x, y] of [[1e15, -1e15], [-1e15, 1e15]]) {
        state.camera = { x, y };
        clampCamera();
        assert.ok(state.camera.x >= -limit && state.camera.x <= limit - state.canvas.width);
        assert.ok(state.camera.y >= -limit && state.camera.y <= limit - state.canvas.height);
    }
    assert.ok(limit > 8_000_000, "the safe range is millions of pixels wider than the start island");
});

test("the view centre is a durable world position in every direction", () => {
    seedCamera({ cameraX: -1234 * CELL, cameraY: 5678 * CELL });
    const northWest = cameraCenterWorld();
    assert.ok(Math.abs(northWest.x + 1221.5) < 1e-9, northWest.x);
    assert.ok(Math.abs(northWest.y - (5678 + 400 / CELL)) < 1e-9, northWest.y);

    state.camera = { x: 999000 * CELL, y: -999000 * CELL };
    const southEast = cameraCenterWorld();
    assert.ok(Math.abs(southEast.x - (999000 + state.canvas.width / 2 / CELL)) < 1e-9, southEast.x);
    assert.ok(Math.abs(southEast.y - (-999000 + state.canvas.height / 2 / CELL)) < 1e-9, southEast.y);
    const screen = worldToScreen(southEast.x, southEast.y);
    assert.ok(Math.abs(screen.x - state.canvas.width / 2) < 1e-6);
    assert.ok(Math.abs(screen.y - state.canvas.height / 2) < 1e-6);
});
