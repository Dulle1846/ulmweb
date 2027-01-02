import test from "node:test";
import assert from "node:assert/strict";
import {
    clearIllustratedTreeAssetCacheForTest,
    drawIllustratedTreeSprite,
    illustratedSeasonForDay,
    illustratedGroundAssetSpec,
    illustratedTreeAssetSpec,
    illustratedTreeAssetStatsForTest,
} from "../../js/presentation/rendering/illustrated-tree-sprites.js";

test("illustrated tree seasons follow the four anchored 400-day seasons", () => {
    assert.equal(illustratedSeasonForDay(0), "spring");
    assert.equal(illustratedSeasonForDay(99), "spring");
    assert.equal(illustratedSeasonForDay(100), "summer");
    assert.equal(illustratedSeasonForDay(200), "autumn");
    assert.equal(illustratedSeasonForDay(300), "winter");
    assert.equal(illustratedSeasonForDay(400), "spring");
    assert.equal(illustratedSeasonForDay(-1), "winter");
});

test("illustrated tree specs select season-specific local artwork", () => {
    const summerOak = illustratedTreeAssetSpec("oak", 150);
    const winterOak = illustratedTreeAssetSpec("oak", 350);
    const pine = illustratedTreeAssetSpec("pine", 150);
    const spruceAlias = illustratedTreeAssetSpec("fir", 150);

    assert.equal(summerOak.file, "assets/grove/nature/oak_wind-summer.png");
    assert.equal(summerOak.frameW, 329);
    assert.equal(summerOak.frames, 8);
    assert.equal(winterOak.file, "assets/grove/nature/oak_wind-winter.png");
    assert.equal(winterOak.frameW, 291);
    assert.equal(pine.frames, 1);
    assert.equal(spruceAlias.file, "assets/grove/nature/spruce-summer.png");
    assert.equal(illustratedTreeAssetSpec("birch", 150), null);
    assert.equal(illustratedGroundAssetSpec("grass", 150).file, "assets/grove/ground/grass-summer.png");
    assert.equal(illustratedGroundAssetSpec("daisies", 350).frameW, 28);
    assert.equal(illustratedGroundAssetSpec("lavender", 50).frames, 8);
    assert.equal(illustratedGroundAssetSpec("unknown", 150), null);
});

test("tree sprite rendering safely falls back when browser image decoding is unavailable", () => {
    clearIllustratedTreeAssetCacheForTest();
    const calls = [];
    const ctx = {
        save() { calls.push("save"); },
        restore() { calls.push("restore"); },
        drawImage() { calls.push("draw"); },
    };
    const drawn = drawIllustratedTreeSprite(ctx, {
        species: "oak", px: 40, py: 50, size: 1, ageScale: 1,
        dayOfYear: 150, seed: 7,
    });
    assert.equal(drawn, false);
    assert.deepEqual(calls, []);
    assert.deepEqual(illustratedTreeAssetStatsForTest(), {
        revision: 0, loaded: 0, failed: 0, requested: 0,
    });
});

test("decoded local artwork is drawn from deterministic sprite-sheet frames", () => {
    const previousImage = globalThis.Image;
    class FakeImage {
        constructor() { this.complete = false; this.naturalWidth = 0; this.naturalHeight = 0; }
        set src(value) {
            this._src = value;
            this.complete = true;
            this.naturalWidth = 4096;
            this.naturalHeight = 512;
            this.onload?.();
        }
        get src() { return this._src; }
    }
    globalThis.Image = FakeImage;
    try {
        clearIllustratedTreeAssetCacheForTest();
        const calls = [];
        const ctx = {
            globalAlpha: 1,
            save() {},
            restore() {},
            drawImage(...args) { calls.push(args); },
        };
        assert.equal(drawIllustratedTreeSprite(ctx, {
            species: "oak", px: 40, py: 50, size: 1, ageScale: 1,
            dayOfYear: 150, seed: 7,
        }), true);
        assert.equal(drawIllustratedGroundSprite(ctx, {
            kind: "daisies", px: 60, py: 70, size: 0.7,
            dayOfYear: 50, seed: 3,
        }), true);
        assert.equal(calls.length, 2);
        assert.equal(calls[0].length, 9);
        assert.equal(calls[0][3], 329);
        assert.equal(calls[0][4], 254);
        assert.equal(calls[1][3], 28);
        assert.equal(calls[1][4], 24);
        assert.equal(illustratedTreeAssetStatsForTest().loaded, 2);
        assert.equal(illustratedTreeAssetStatsForTest().revision, 2);
    } finally {
        clearIllustratedTreeAssetCacheForTest();
        if (previousImage === undefined) delete globalThis.Image;
        else globalThis.Image = previousImage;
    }
});
