import test from "node:test";
import assert from "node:assert/strict";
import { drawIllustratedGround, illustratedGroundProfile } from "../js/presentation/rendering/illustrated-ground.js";

test("illustrated ground profile is deterministic for a world tile", () => {
    const first = illustratedGroundProfile(123456, 0.72, 0.61, { season: 1, snowCover: 0 });
    const second = illustratedGroundProfile(123456, 0.72, 0.61, { season: 1, snowCover: 0 });
    assert.deepEqual(first, second);
});

test("illustrated ground profile changes palette with season and moisture", () => {
    const summer = illustratedGroundProfile(42, 0.7, 0.7, { season: 1, snowCover: 0 });
    const autumn = illustratedGroundProfile(42, 0.7, 0.7, { season: 2, snowCover: 0 });
    const winter = illustratedGroundProfile(42, 0.7, 0.2, { season: 3, snowCover: 0.8 });
    assert.notEqual(summer.palette.wash, autumn.palette.wash);
    assert.notEqual(autumn.palette.wash, winter.palette.wash);
});

test("illustrated ground painter stays inside the supplied canvas state", () => {
    const calls = [];
    const ctx = new Proxy({
        globalAlpha: 1,
        save() { calls.push("save"); }, restore() { calls.push("restore"); },
        translate() {}, rotate() {}, beginPath() {}, moveTo() {}, lineTo() {},
        quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {}, ellipse() {},
    }, { set(target, key, value) { target[key] = value; return true; } });
    assert.equal(drawIllustratedGround(ctx, 10, 20, 48, 987, 0.55, 0.6, { season: 1, snowCover: 0 }), true);
    assert.equal(calls.filter(call => call === "save").length, calls.filter(call => call === "restore").length);
    assert.equal(drawIllustratedGround(ctx, 10, 20, 12, 987, 0.55, 0.6, null), false);
});
