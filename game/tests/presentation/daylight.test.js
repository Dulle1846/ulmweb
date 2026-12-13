import test from "node:test";
import assert from "node:assert/strict";
import {
    buildingShadowFor, daylightState, drawDaylightOverlay, entityShadowFor,
    expandShadowHullInto, forestMistFactor, formatTimeOfDay, nightLightFactor,
    normalizeTimeOfDay, seasonalSunHeight, seasonalSunStrength, shadowFillStyle,
    shadowHullFor, shadowHullInto, shadowTintFor, solarHorizonFactor,
    solarShadowSoftness, solarVector, treeShadowFor,
} from "../../js/presentation/rendering/daylight.js";

test("noon is the uninstrumented default", () => {
    const noon = daylightState(12, "summer");
    assert.equal(noon.phase, "day");
    assert.equal(noon.alpha, 0);
    assert.ok(noon.daylight > 0.99);
    assert.equal(formatTimeOfDay(12), "12:00");
});

test("dawn, dusk and night have distinct regulated light", () => {
    const dawn = daylightState(6, "summer");
    const dusk = daylightState(18, "summer");
    const night = daylightState(23, "summer");
    assert.equal(dawn.phase, "dawn");
    assert.equal(dusk.phase, "dusk");
    assert.equal(night.phase, "night");
    assert.ok(dawn.alpha > 0 && dusk.alpha > 0);
    assert.ok(night.alpha > dawn.alpha);
    assert.ok(night.night > 0.9);
});

test("the dawn and dusk veil fades without a lighting pop", () => {
    // Cover the whole warm shoulder and the night phase boundary. The old
    // test stopped at 18.0 and therefore never crossed the real discontinuity
    // at altitude -0.15, around 18.6/05.4.
    for (const [start, end] of [[4.0, 8.0], [16.0, 22.0]]) {
        let previous = daylightState(start, "summer").alpha;
        let biggest = 0;
        for (let hour = start + 1 / 60; hour <= end; hour += 1 / 60) {
            const alpha = daylightState(hour, "summer").alpha;
            biggest = Math.max(biggest, Math.abs(alpha - previous));
            previous = alpha;
        }
        assert.ok(biggest < 0.01,
            `the veil jumped by ${biggest.toFixed(4)} between ${start} and ${end}`);
    }
    for (const boundary of [5.4, 5.6, 18.5, 18.6, 20.99, 21.01]) {
        const before = daylightState(boundary - 0.01, "summer");
        const after = daylightState(boundary + 0.01, "summer");
        assert.ok(Math.abs(before.alpha - after.alpha) < 0.01,
            `the veil stepped at ${boundary}: ${before.alpha} -> ${after.alpha}`);
    }
});

test("the phase boundary does not switch the overlay shape", () => {
    for (const boundary of [5.45, 18.55]) {
        const before = daylightState(boundary - 0.01, "summer");
        const after = daylightState(boundary + 0.01, "summer");
        assert.ok(Math.abs(before.gradientStrength - after.gradientStrength) < 0.02,
            `the gradient strength jumped at ${boundary}: ${before.gradientStrength} -> ${after.gradientStrength}`);
    }
    const calls = [];
    const modes = [];
    let gradients = 0;
    const ctx = {
        fillStyle: "",
        save() {}, restore() {},
        createLinearGradient() {
            gradients += 1;
            return { addColorStop(offset, colour) { calls.push([offset, colour]); } };
        },
        fillRect() { modes.push(typeof ctx.fillStyle === "string" ? "flat" : "gradient"); },
    };
    const canvas = { width: 800, height: 600 };
    for (const hour of [5.4, 5.5, 18.5, 18.6]) {
        assert.equal(drawDaylightOverlay(ctx, canvas, hour, "summer"), true);
    }
    // The gradient object is cached between frames whose opacity and strength
    // fall in the same sub-pixel bucket, so count the mode actually painted,
    // not the number of objects created.
    assert.deepEqual(modes, ["gradient", "gradient", "gradient", "gradient"],
        "every twilight frame must use the same gradient mode");
    assert.ok(gradients >= 1, "the overlay must create a gradient for the twilight shape");
    assert.ok(calls.length >= 3, "the overlay must emit its three gradient stops");
    // Deep night has zero gradient strength; a flat fill is pixel-identical to
    // the converged gradient and avoids a screen-gradient allocation per frame.
    assert.equal(daylightState(23, "summer").gradientStrength, 0);
    const beforeNight = gradients;
    assert.equal(drawDaylightOverlay(ctx, canvas, 23, "summer"), true);
    assert.equal(modes.at(-1), "flat", "deep night must paint the flat veil");
    assert.equal(gradients, beforeNight, "deep night must not allocate another gradient");
});

test("time of day wraps deterministically", () => {
    assert.equal(normalizeTimeOfDay(24), 0);
    assert.equal(normalizeTimeOfDay(-1), 23);
    assert.equal(normalizeTimeOfDay("bad"), 12);
    assert.equal(formatTimeOfDay(6.5), "06:30");
    assert.equal(daylightState(0).phase, "night");
});

test("winter nights are deeper than summer nights", () => {
    const summer = daylightState(23, "summer");
    const winter = daylightState(23, "winter");
    assert.ok(winter.alpha > summer.alpha);
    // A bright summer map needs a real moonlit veil, not late dusk. Keep the
    // tuned floor so a quiet return to the old 0.34 wash fails the suite.
    assert.ok(summer.alpha >= 0.39, `summer night veil is too shallow: ${summer.alpha}`);
    assert.ok(winter.alpha >= 0.51, `winter night veil is too shallow: ${winter.alpha}`);
    assert.ok(summer.alpha <= 0.45 && winter.alpha <= 0.6,
        "the night veil must stay readable, not turn into a black screen");
});

test("the solar vector carries the daily azimuth and the seasonal height", () => {
    const dawn = solarVector(6, "summer");
    const noon = solarVector(12, "summer");
    const dusk = solarVector(18, "summer");
    assert.ok(dawn.shadowX < 0, "morning shadows fall away from an eastern sun");
    assert.ok(dusk.shadowX > 0, "evening shadows fall away from a western sun");
    assert.ok(noon.shadowY < 0, "noon shadows point north of a southern sun");
    assert.ok(dawn.elevation < noon.elevation && dusk.elevation < noon.elevation);
    assert.ok(solarVector(12, "winter").elevation < solarVector(12, "summer").elevation);
    for (const hour of [0, 6, 12, 18, 23.5]) {
        const sun = solarVector(hour, "autumn");
        assert.ok(Math.abs(Math.hypot(...sun.direction) - 1) < 1e-6, "the solar direction is a unit vector");
        assert.ok(sun.step >= 0.55 && sun.step <= 3);
        assert.equal(sun.hour, normalizeTimeOfDay(hour));
    }
});

test("the sun really is low at dawn and set at night", () => {
    // The old model kept a seasonal base, so a summer sunrise was already 47
    // degrees up and its shadow barely differed from noon. The daily arc must
    // reach the horizon at 06:00/18:00 and go below it after sunset.
    for (const season of ["spring", "summer", "autumn", "winter"]) {
        const dawn = solarVector(6, season);
        const dusk = solarVector(18, season);
        const noon = solarVector(12, season);
        assert.ok(dawn.elevation <= 0.03, `${season} dawn sun is still high: ${dawn.elevation}`);
        assert.ok(dusk.elevation <= 0.03, `${season} dusk sun is still high: ${dusk.elevation}`);
        assert.ok(noon.elevation > 0.48, `${season} noon sun is too low: ${noon.elevation}`);
        assert.ok(solarVector(23, season).altitude < -0.5,
            `${season} midnight sun must be below the horizon`);
        assert.equal(solarVector(23, season).horizon, 0);
    }
    assert.ok(solarVector(12, "summer").elevation > solarVector(12, "autumn").elevation);
    assert.ok(solarVector(12, "autumn").elevation > solarVector(12, "winter").elevation);
    // The horizon ramp is continuous and reaches zero only below the horizon.
    assert.ok(solarHorizonFactor(0) > 0 && solarHorizonFactor(0) < 0.2,
        "sunrise starts the fade from a faint footprint, not a hard edge");
    assert.ok(solarHorizonFactor(0.03) > 0.3 && solarHorizonFactor(0.03) < 0.6);
    assert.ok(solarHorizonFactor(-0.02) === 0);
    assert.equal(solarHorizonFactor(0.2), 1);
});

test("golden hour throws a clearly longer footprint than noon", () => {
    const summerNoonRoof = buildingShadowFor(12, "summer", 1.45, 1.15, "clear");
    const summerNoonBody = entityShadowFor(12, "summer", 1, "clear");
    for (const season of ["summer", "winter"]) {
        const dawnRoof = buildingShadowFor(6.25, season, 1.45, 1.15, "clear");
        const noonRoof = buildingShadowFor(12, season, 1.45, 1.15, "clear");
        const dawnBody = entityShadowFor(6.25, season, 1, "clear");
        const noonBody = entityShadowFor(12, season, 1, "clear");
        assert.ok(dawnRoof.reach > noonRoof.reach,
            `${season} dawn roof must reach past its noon shadow: ${dawnRoof.reach} vs ${noonRoof.reach}`);
        assert.ok(dawnBody.reach > noonBody.reach,
            `${season} dawn body must reach past its noon shadow: ${dawnBody.reach} vs ${noonBody.reach}`);
        // A summer dawn is the sharpest comparison: the sun was forced high in
        // the old model and the two shadows were nearly the same shape.
        if (season === "summer") {
            assert.ok(dawnRoof.reach > noonRoof.reach * 1.8,
                `summer dawn roof reach is not visibly longer: ${dawnRoof.reach} vs ${noonRoof.reach}`);
            assert.ok(dawnBody.reach > noonBody.reach * 1.8,
                `summer dawn body reach is not visibly longer: ${dawnBody.reach} vs ${noonBody.reach}`);
        }
        // Winter noon is already a low sun, so its shadow is long too; the
        // winter dawn must still clear the shortest noon by a wide margin. Its
        // roof ties the summer dawn at the reach cap rather than exceeding it.
        assert.ok(dawnRoof.reach >= summerNoonRoof.reach * 1.5
            && dawnBody.reach >= summerNoonBody.reach * 1.2,
            `winter dawn must stay far longer than the shortest noon: ${dawnRoof.reach}/${summerNoonRoof.reach}`);
        // A 06:15 footprint must be strong enough to read on the map, not a
        // two-percent ghost that only a pixel-diff test can find.
        assert.ok(dawnRoof.alpha >= 0.1, `${season} dawn roof shadow is too faint: ${dawnRoof.alpha}`);
        assert.ok(dawnBody.alpha >= 0.15, `${season} dawn body shadow is too faint: ${dawnBody.alpha}`);
    }
});

test("the seasonal sun height is continuous and anchored at mid-season", () => {
    // The palette blends the seasons; the sun must blend with it. A name-only
    // sun snapped every roof, body, canopy pool and ground shadow at each
    // season boundary even while the ground colours were still mixing.
    assert.ok(Math.abs(seasonalSunHeight(0.5) - 0.78) < 1e-9, "mid-spring height");
    assert.ok(Math.abs(seasonalSunHeight(1.5) - 1.02) < 1e-9, "midsummer height");
    assert.ok(Math.abs(seasonalSunHeight(2.5) - 0.72) < 1e-9, "mid-autumn height");
    assert.ok(Math.abs(seasonalSunHeight(3.5) - 0.5) < 1e-9, "midwinter height");
    assert.ok(Math.abs(seasonalSunStrength(1.5) - 0.80) < 1e-9);
    for (const boundary of [0, 1, 2, 3, 4, 5]) {
        const before = seasonalSunHeight(boundary - 0.001);
        const after = seasonalSunHeight(boundary + 0.001);
        assert.ok(Math.abs(before - after) < 0.003,
            `the seasonal sun height jumped at ${boundary}: ${before} -> ${after}`);
        const roofBefore = buildingShadowFor(12, "summer", 1.45, 1.15, "clear", boundary - 0.001);
        const roofAfter = buildingShadowFor(12, "summer", 1.45, 1.15, "clear", boundary + 0.001);
        assert.ok(Math.abs(roofBefore.reach - roofAfter.reach) < 1,
            `a roof shadow jumped at the season boundary ${boundary}: ${roofBefore.reach} -> ${roofAfter.reach}`);
    }
    // The curve really moves over a season: midsummer noon is much shorter
    // than the spring/summer shoulder, not a flat table step.
    const shoulder = buildingShadowFor(12, "summer", 1.45, 1.15, "clear", 0.999);
    const midsummer = buildingShadowFor(12, "summer", 1.45, 1.15, "clear", 1.5);
    assert.ok(midsummer.reach < shoulder.reach - 8,
        `the sun must climb through the season: ${shoulder.reach} -> ${midsummer.reach}`);
});

test("the seasonal night, window and mist factors blend across the calendar", () => {
    // The geometric sun is continuous, but the veil, the winter window boost
    // and the morning mist were still discrete season branches. At 23:00 the
    // veil stepped 0.079 alpha in one frame at the winter boundary; at dawn the
    // mist dropped 37%. All three now read the same mid-season weight.
    for (const boundary of [0, 1, 2, 3, 4]) {
        const before = daylightState(23, "summer", boundary - 0.001).alpha;
        const after = daylightState(23, "summer", boundary + 0.001).alpha;
        assert.ok(Math.abs(before - after) < 0.003,
            `the night veil jumped at season boundary ${boundary}: ${before} -> ${after}`);
    }
    const midsummer = daylightState(23, "summer", 1.5);
    const midwinter = daylightState(23, "winter", 3.5);
    assert.ok(midwinter.alpha > midsummer.alpha + 0.05,
        `winter nights must still read deeper: ${midsummer.alpha} vs ${midwinter.alpha}`);
    // Exact mid-season equality with the old name-only table: the continuous
    // path must not drift the winter/summer endpoints while blending between
    // them. Otherwise the boundary test above would still pass.
    assert.equal(midwinter.alpha, daylightState(23, "winter").alpha);
    assert.equal(midsummer.alpha, daylightState(23, "summer").alpha);
    assert.equal(forestMistFactor(7.2, 0.8, "winter", "clear", 3.5),
        forestMistFactor(7.2, 0.8, "winter", "clear"));
    assert.equal(forestMistFactor(7.2, 0.8, "summer", "clear", 1.5),
        forestMistFactor(7.2, 0.8, "summer", "clear"));
    // 18:30 is the useful window-glow shoulder; 21:00 clamps to 1 on both
    // sides, so a boundary check there could never fail.
    const glowBefore = nightLightFactor(18.5, "autumn", 2.999);
    const glowAfter = nightLightFactor(18.5, "winter", 3.001);
    assert.ok(glowBefore < 1 && glowAfter < 1,
        `the glow shoulder must stay below its clamp: ${glowBefore}/${glowAfter}`);
    assert.ok(Math.abs(glowBefore - glowAfter) < 0.003,
        `the window glow jumped at the winter boundary: ${glowBefore} -> ${glowAfter}`);
    assert.equal(nightLightFactor(18.5, "winter", 3.5), nightLightFactor(18.5, "winter"));
    const mistBefore = forestMistFactor(7.2, 0.8, "autumn", "clear", 2.999);
    const mistAfter = forestMistFactor(7.2, 0.8, "winter", "clear", 3.001);
    assert.ok(Math.abs(mistBefore - mistAfter) < 0.003,
        `the morning mist jumped at the winter boundary: ${mistBefore} -> ${mistAfter}`);
});

test("a tree pool stretches with the low sun and stays under the trunk", () => {
    const noon = treeShadowFor(solarVector(12, "summer"), daylightState(12, "summer"), 1, 1);
    const dawn = treeShadowFor(solarVector(6.25, "summer"), daylightState(6.25, "summer"), 1, 1);
    assert.ok(dawn.radiusX > noon.radiusX * 1.6,
        `the dawn pool must stretch along the crown: ${dawn.radiusX} vs ${noon.radiusX}`);
    // The near edge of the pool has to stay under the tree. A full-length
    // offset detached it and read as a second tree stump at golden hour.
    assert.ok(dawn.offsetX + dawn.radiusX > 0,
        "the stretched pool must still touch the trunk");
    assert.ok(dawn.offsetX < 0, "a morning pool must point west");
});

test("morning mist follows moisture, season and weather", () => {
    assert.ok(forestMistFactor(7.2, 0.75, "autumn", "clear") > 0.4);
    assert.equal(forestMistFactor(12, 0.75, "autumn", "clear"), 0);
    assert.equal(forestMistFactor(2, 0.75, "autumn", "clear"), 0);
    assert.ok(forestMistFactor(7.2, 0.9, "autumn", "clear") > forestMistFactor(7.2, 0.3, "autumn", "clear"));
    assert.ok(forestMistFactor(7.2, 0.6, "autumn", "fog") > forestMistFactor(7.2, 0.6, "autumn", "clear"));
    assert.ok(forestMistFactor(7.2, 0.6, "autumn", "clear") > forestMistFactor(7.2, 0.6, "summer", "clear"));
    assert.equal(forestMistFactor("bad", 0.75), 0);
});

test("the overlay is a no-op at noon and paints at night", () => {
    const calls = [];
    const ctx = {
        save() {}, restore() {},
        createLinearGradient() { return { addColorStop() {} }; },
        fillRect(...args) { calls.push(args); },
    };
    const canvas = { width: 800, height: 600 };
    assert.equal(drawDaylightOverlay(ctx, canvas, 12, "summer"), false);
    assert.equal(calls.length, 0);
    assert.equal(drawDaylightOverlay(ctx, canvas, 23, "summer"), true);
    assert.deepEqual(calls[0], [0, 0, 800, 600]);
    assert.equal(drawDaylightOverlay(ctx, canvas, 6, "summer"), true);
    assert.equal(calls.length, 2);
});

function polygonArea(points) {
    let area = 0;
    for (let i = 0; i < points.length; i++) {
        const [x1, y1] = points[i];
        const [x2, y2] = points[(i + 1) % points.length];
        area += x1 * y2 - x2 * y1;
    }
    return Math.abs(area) / 2;
}

// Convex containment: a point inside the hull has the same turn sign against
// every edge. Points on an edge (zero cross) count as inside.
function containsPoint(points, x, y) {
    let sign = 0;
    for (let i = 0; i < points.length; i++) {
        const [ax, ay] = points[i];
        const [bx, by] = points[(i + 1) % points.length];
        const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
        if (Math.abs(cross) < 1e-9) continue;
        const next = Math.sign(cross);
        if (sign === 0) sign = next;
        else if (next !== sign) return false;
    }
    return true;
}

test("a building shadow is a projected hull, not a translated roof", () => {
    const footprint = shadowHullFor(40, 30, 0, 0);
    assert.equal(footprint.length, 4, "a zero offset stays the footprint itself");
    assert.equal(polygonArea(footprint), 1200);
    for (const hours of [6.25, 9, 12, 15, 17.75]) {
        const sun = solarVector(hours, "summer");
        const shadow = buildingShadowFor(hours, "summer", 2, 1, "clear");
        const hull = shadowHullFor(40, 30, shadow.x, shadow.y);
        assert.ok(hull.length >= 4 && hull.length <= 8,
            `a hull must stay a small polygon: ${hull.length}`);
        // Every footprint corner is inside the hull's bounding box, and the
        // hull reaches the swept far corner. An offset duplicate would fail
        // the area/attachment assertion at a diagonal sun.
        for (const [x, y] of [[0, 0], [40, 0], [40, 30], [0, 30]]) {
            assert.ok(x >= Math.min(...hull.map(point => point[0])) - 1e-6);
            assert.ok(x <= Math.max(...hull.map(point => point[0])) + 1e-6);
            assert.ok(y >= Math.min(...hull.map(point => point[1])) - 1e-6);
            assert.ok(y <= Math.max(...hull.map(point => point[1])) + 1e-6);
        }
        assert.ok(Math.max(...hull.map(point => point[0])) >= Math.max(40, 40 + shadow.x) - 1e-6);
        assert.ok(Math.min(...hull.map(point => point[1])) <= Math.min(0, shadow.y) + 1e-6);
        if (shadow.alpha > 0.01) {
            assert.ok(polygonArea(hull) > polygonArea(footprint),
                `a lit ${hours}:00 shadow must cover more than the footprint`);
        }
        // Convexity: every turn has the same sign.
        let sign = 0;
        for (let i = 0; i < hull.length; i++) {
            const [ax, ay] = hull[i];
            const [bx, by] = hull[(i + 1) % hull.length];
            const [cx, cy] = hull[(i + 2) % hull.length];
            const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
            if (Math.abs(cross) < 1e-9) continue;
            const next = Math.sign(cross);
            if (sign === 0) sign = next;
            else assert.equal(next, sign, "the shadow hull must stay convex");
        }
        // The near edge stays attached: every footprint corner must actually
        // lie inside the hull, so there is no gap between wall base and shadow
        // and no displaced duplicate can pass as a projection.
        for (const [x, y] of [[0, 0], [40, 0], [40, 30], [0, 30]]) {
            assert.ok(containsPoint(hull, x, y),
                `the ${hours}:00 hull must contain the footprint corner ${x},${y}`);
        }
    }
});

test("the penumbra grows the hull without moving its centre", () => {
    const hull = new Float64Array(16);
    const count = shadowHullInto(hull, 60, 40, 32, -8);
    assert.ok(count >= 4);
    const grown = new Float64Array(16);
    assert.equal(expandShadowHullInto(grown, hull, count, 6), count);
    const originalPoints = [];
    const grownPoints = [];
    for (let i = 0; i < count; i++) {
        originalPoints.push([hull[i * 2], hull[i * 2 + 1]]);
        grownPoints.push([grown[i * 2], grown[i * 2 + 1]]);
    }
    assert.ok(polygonArea(grownPoints) > polygonArea(originalPoints),
        "the soft pass must be visibly wider than the hard footprint");
    assert.equal(expandShadowHullInto(grown, hull, count, 0), 0,
        "a hard clear noon must not request an empty penumbra");
    assert.equal(shadowHullInto(new Float64Array(16), 0, 0, 4, 4), 0);
});

test("golden-hour shadows pick up the cool sky and soften continuously", () => {
    const noon = shadowTintFor(1.02);
    const horizon = shadowTintFor(0.03);
    assert.ok(horizon[2] >= noon[2] + 8,
        `a low sun must add blue to the shadow: ${noon} -> ${horizon}`);
    assert.ok(horizon[0] >= noon[0] && horizon[1] <= noon[1]);
    assert.ok(/^rgba\(\d+,\d+,\d+,0\.\d{3}\)$/.test(shadowFillStyle(0.03, 0.27)),
        "the painter must receive a complete rgba fill: " + shadowFillStyle(0.03, 0.27));
    let previous = shadowTintFor(solarVector(0, "summer").altitude);
    for (let step = 1; step <= 1440; step++) {
        const tint = shadowTintFor(solarVector(step / 60, "summer").altitude);
        for (let channel = 0; channel < 3; channel++) {
            assert.ok(Math.abs(tint[channel] - previous[channel]) <= 2,
                `the shadow tint jumped at ${step / 60}:00`);
        }
        previous = tint;
    }
    assert.equal(solarShadowSoftness(1.02), 0, "a high summer sun keeps a crisp edge");
    assert.ok(solarShadowSoftness(0.03) > 0.25, "the horizon must request a soft edge");
    assert.equal(buildingShadowFor(12, "summer", 10, 1).softness, 0,
        "the clear noon footprint must stay hard");
    assert.ok(buildingShadowFor(17.75, "summer", 10, 1).softness > 0.25,
        "golden hour must soften the same clear footprint");
});

test("every shadow value stays continuous across a whole day", () => {
    const original = buildingShadowFor(0, "summer", 10, 1);
    let previous = original;
    for (let minute = 1; minute <= 1440; minute++) {
        const hour = minute / 60;
        const shadow = buildingShadowFor(hour, "summer", 10, 1);
        assert.ok(Number.isFinite(shadow.x) && Number.isFinite(shadow.y)
            && Number.isFinite(shadow.alpha) && Number.isFinite(shadow.reach));
        assert.ok(Math.abs(shadow.reach - previous.reach) < 4,
            `the roof reach jumped at ${hour}: ${previous.reach} -> ${shadow.reach}`);
        assert.ok(Math.abs(shadow.x - previous.x) < 4,
            `the shadow x jumped at ${hour}: ${previous.x} -> ${shadow.x}`);
        assert.ok(Math.abs(shadow.y - previous.y) < 4,
            `the shadow y jumped at ${hour}: ${previous.y} -> ${shadow.y}`);
        assert.ok(Math.abs(shadow.alpha - previous.alpha) < 0.031,
            `the shadow alpha jumped at ${hour}: ${previous.alpha} -> ${shadow.alpha}`);
        previous = shadow;
    }
    // The tallest caster keeps a longer footprint than a low wall at the same
    // hour, so a tower does not throw a cottage-sized shadow.
    const tower = buildingShadowFor(15, "summer", 10, 1.9);
    const house = buildingShadowFor(15, "summer", 10, 0.95);
    const wall = buildingShadowFor(15, "summer", 10, 0.45);
    assert.ok(tower.reach > house.reach && house.reach > wall.reach);
});

test("a canopy pool turns with the sun instead of keeping one angle", () => {
    const dawn = treeShadowFor(solarVector(6.25, "summer"), daylightState(6.25, "summer"), 1, 1);
    const noon = treeShadowFor(solarVector(12, "summer"), daylightState(12, "summer"), 1, 1);
    const dusk = treeShadowFor(solarVector(17.75, "summer"), daylightState(17.75, "summer"), 1, 1);
    assert.ok(Math.abs(Math.abs(dawn.angle) - Math.PI) < 0.12,
        `a dawn pool must point west: ${dawn.angle}`);
    assert.ok(Math.abs(noon.angle + Math.PI / 2) < 0.12,
        `a noon pool must point north: ${noon.angle}`);
    assert.ok(Math.abs(dusk.angle) < 0.12, `a dusk pool must point east: ${dusk.angle}`);
});
