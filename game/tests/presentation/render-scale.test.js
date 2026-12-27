import test from "node:test";
import assert from "node:assert/strict";
import { MAX_RENDER_SCALE, adaptiveRenderScaleForSetting, renderScaleForSetting } from "../../js/presentation/camera.js";

test("render scale follows device pixels and keeps the low-end throttle real", () => {
    // Desktop and browser zoom-out must keep their old CSS resolution.
    assert.equal(renderScaleForSetting(1, 1), 1);
    assert.equal(renderScaleForSetting(0.7, 1), 0.7);
    assert.equal(renderScaleForSetting(1, 0.8), 1);

    // A DPR 2 phone at 100% gets one backing pixel per device pixel.
    assert.equal(renderScaleForSetting(1, 2), 2);
    // The device multiplier ramps in above 50%. The 70% low-end setting keeps
    // this 0.98 interaction raster, while 100% is a full device-pixel raster.
    // At rest the game loop promotes the low-end layer to the capped DPR and
    // holds it without rewriting this saved setting.
    assert.ok(Math.abs(renderScaleForSetting(0.7, 2) - 0.98) < 1e-9);
    assert.ok(Math.abs(renderScaleForSetting(0.85, 2) - 1.445) < 1e-9);
    assert.equal(renderScaleForSetting(0.5, 2), 0.5);
    assert.equal(renderScaleForSetting(0.25, 2), 0.25);
});

test("a weak high-DPR device interacts at CSS density while strong devices keep their full raster", () => {
    const weak = { hardwareConcurrency: 4, deviceMemory: 8 };
    const tiny = { hardwareConcurrency: 8, deviceMemory: 2 };
    const strong = { hardwareConcurrency: 8, deviceMemory: 8 };
    // 100 % on DPR 2 keeps the 2x device raster as the rest target for the game
    // loop promotion, while the moving interaction raster is capped at 1x CSS.
    assert.equal(adaptiveRenderScaleForSetting(1, 2, weak), 1);
    assert.equal(adaptiveRenderScaleForSetting(1, 2, tiny), 1);
    assert.equal(adaptiveRenderScaleForSetting(1, 2, strong), 2);
    // DPR 1 desktops never change and the low-end preset keeps its 0.98 raster.
    assert.equal(adaptiveRenderScaleForSetting(1, 1, weak), 1);
    assert.ok(Math.abs(adaptiveRenderScaleForSetting(0.7, 2, weak) - 0.98) < 1e-9);
    assert.ok(Math.abs(adaptiveRenderScaleForSetting(0.85, 2, weak) - 1.445) < 1e-9);
    assert.ok(Math.abs(adaptiveRenderScaleForSetting(0.9, 2, weak) - 1) < 1e-9);
    assert.ok(Math.abs(adaptiveRenderScaleForSetting(0.9, 2, strong) - 1.62) < 1e-9);
    for (const dpr of [1, 1.5, 2, 3]) {
        for (const setting of [0.25, 0.5, 0.7, 0.85, 1]) {
            const scale = adaptiveRenderScaleForSetting(setting, dpr, weak);
            assert.ok(scale <= renderScaleForSetting(setting, dpr) + 1e-9, `${setting}/${dpr} -> ${scale}`);
            assert.ok(scale >= 0.25, `${setting}/${dpr} -> ${scale}`);
        }
    }
});

test("the device multiplier is capped and settings stay bounded", () => {
    assert.equal(renderScaleForSetting(1, 3), MAX_RENDER_SCALE);
    assert.equal(renderScaleForSetting(1, 4), MAX_RENDER_SCALE);
    assert.equal(renderScaleForSetting(5, 2), MAX_RENDER_SCALE);
    assert.equal(renderScaleForSetting(0, 2), 2);
    assert.equal(renderScaleForSetting(Number.NaN, 2), 2);
    assert.equal(renderScaleForSetting(0.25, Number.NaN), 0.25);
    // A capped DPR 3 device must match a DPR 2 device at every setting.
    for (const setting of [0.25, 0.5, 0.7, 0.85, 1]) {
        assert.equal(renderScaleForSetting(setting, 3), renderScaleForSetting(setting, 2));
    }
    assert.equal(renderScaleForSetting(0.25, 0), 0.25);
    for (const setting of [0.25, 0.5, 0.7, 0.85, 1]) {
        for (const dpr of [1, 1.5, 2, 3]) {
            const scale = renderScaleForSetting(setting, dpr);
            assert.ok(scale >= 0.25 && scale <= MAX_RENDER_SCALE, `${setting}/${dpr} -> ${scale}`);
        }
    }
});
