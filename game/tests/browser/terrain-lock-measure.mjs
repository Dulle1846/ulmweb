// Shared pixel-lock measurement and acceptance rules.
//
// The proof page evaluates `evaluateTerrainLockPair` directly in the browser,
// and the evidence gate and tests call the same function with raw synthetic
// frames. One dense CSS-pixel sample grid is used for both masks. Both masks
// select and score their alignment with the same cosine score:
//   overlap / sqrt(fixed before-mask norm * after-mask count)
// The before-mask norm is counted once at zero shift. Counting it again per
// candidate shift let sparse building masks change their own denominator with
// the sampling phase and prefer a 3 px shift with fewer overlapping pixels.
export const TERRAIN_LOCK_LIMITS = Object.freeze({
    driftMaxCss: 1.6,
    crossTierDriftMaxCss: 4.5,
    terrainShiftMaxCss: 1.5,
    crossTierShiftMaxCss: 2.5,
    buildingScoreMin: 0.18,
    buildingScoreMinCrossTier: 0.12,
    terrainScoreMin: 0.20,
    buildingShareMin: 0.004,
    darkShareMax: 0.045,
    darkShareRiseMax: 0.035,
    flatTileShareMax: 0.42,
    flatTileShareRiseMax: 0.12,
});

export const TERRAIN_LOCK_MEASUREMENT = Object.freeze({
    sampleStepCss: 1,
    searchCss: 4,
    alignmentRule: "fixed-norm-cosine-max",
});

// Keep this function self-contained: Playwright serializes its source and runs
// it in the browser. Raw { w, h, data } frames can be passed by Node tests.
export async function evaluateTerrainLockPair(args) {
    let A = args.A;
    let B = args.B;
    if (!A || !B) {
        async function load(data) {
            const blob = await (await fetch("data:image/png;base64," + data)).blob();
            const bitmap = await createImageBitmap(blob);
            const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
            const context = canvas.getContext("2d", { willReadFrequently: true });
            context.drawImage(bitmap, 0, 0);
            return {
                w: bitmap.width, h: bitmap.height,
                data: context.getImageData(0, 0, bitmap.width, bitmap.height).data,
            };
        }
        A = await load(args.a);
        B = await load(args.b);
    }
    const { ma, mb, phase, plateauCentroid, debugGrid } = args;
    const imgPerCssA = A.w / ma.box.width;
    const imgPerCssB = B.w / mb.box.width;
    const backPerCssA = ma.canvasW / ma.box.width;
    const backPerCssB = mb.canvasW / mb.box.width;
    // Map a B-frame image pixel back into the before (A) image using the
    // exact live camera and zoom values at each capture.
    const scaleAX = (imgPerCssA / backPerCssA) * (ma.zoom / mb.zoom) * (backPerCssB / imgPerCssB);
    const offAX = (imgPerCssA / backPerCssA) * (mb.camX * ma.zoom / mb.zoom - ma.camX);
    const scaleAY = (imgPerCssA / backPerCssA) * (ma.zoom / mb.zoom) * (backPerCssB / imgPerCssB);
    const offAY = (imgPerCssA / backPerCssA) * (mb.camY * ma.zoom / mb.zoom - ma.camY);
    const masks = mb.masks.map(([x, y, w, h]) => [
        (x - 5) * imgPerCssB, (y - 5) * imgPerCssB,
        (w + 10) * imgPerCssB, (h + 10) * imgPerCssB,
    ]);
    function masked(x, y) {
        for (const [mx, my, mw, mh] of masks) {
            if (x >= mx && x <= mx + mw && y >= my && y <= my + mh) return true;
        }
        return false;
    }
    function terrain(r, g, b) { return g > r + 8 && g > b + 2 && g > 52 && g < 238; }
    function building(r, g, b) { return r > g + 14 && r > 88 && b < 190; }
    function luma(r, g, b) { return 0.2126 * r + 0.7152 * g + 0.0722 * b; }

    const searchCss = 4;
    const margin = Math.ceil(searchCss * Math.max(imgPerCssA, imgPerCssB)) + 2;
    // One CSS pixel sample spacing on both desktop and DPR 2 phone captures.
    // The previous 1.5 CSS step rounded to a coarse lattice and amplified
    // sparse-mask sampling phase.
    const stepCss = 1;
    const stepX = Math.max(1, Math.round(stepCss * imgPerCssB));
    const stepY = Math.max(1, Math.round(stepCss * imgPerCssB));
    const samples = [];
    const tileCss = 24;
    const tileSize = Math.max(8, Math.round(tileCss * imgPerCssB));
    const tiles = new Map();
    let terrainB = 0, buildingB = 0, darkB = 0, lumaSumB = 0;
    let minSampleX = Infinity, minSampleY = Infinity, maxSampleX = -1, maxSampleY = -1;
    for (let y = 0; y < B.h; y += stepY) {
        for (let x = 0; x < B.w; x += stepX) {
            const ax = scaleAX * x + offAX;
            const ay = scaleAY * y + offAY;
            if (ax < margin || ay < margin || ax > A.w - margin || ay > A.h - margin) continue;
            if (masked(x, y)) continue;
            const bi = (y * B.w + x) * 4;
            const br = B.data[bi], bg = B.data[bi + 1], bb = B.data[bi + 2];
            const bl = luma(br, bg, bb);
            const isT = terrain(br, bg, bb);
            const isW = !isT && building(br, bg, bb);
            if (isT) terrainB += 1;
            if (isW) buildingB += 1;
            if (bl < 28) darkB += 1;
            lumaSumB += bl;
            const ai = (Math.round(ay) * A.w + Math.round(ax)) * 4;
            const ar = A.data[ai], ag = A.data[ai + 1], ab = A.data[ai + 2];
            const al = luma(ar, ag, ab);
            samples.push({ x, y, ax, ay, br, bg, bb, bl, ar, ag, ab, al, isT, isW });
            if (x < minSampleX) minSampleX = x; if (x > maxSampleX) maxSampleX = x;
            if (y < minSampleY) minSampleY = y; if (y > maxSampleY) maxSampleY = y;
            const tx = Math.floor(x / tileSize), ty = Math.floor(y / tileSize);
            const key = tx + ":" + ty;
            let tile = tiles.get(key);
            if (!tile) { tile = { n: 0, sum: 0, sum2: 0 }; tiles.set(key, tile); }
            tile.n += 1; tile.sum += bl; tile.sum2 += bl * bl;
        }
    }
    if (!samples.length) {
        return {
            phase, error: "no overlapping unmasked map samples", samples: 0,
            measurement: { sampleStepCss: stepCss, searchCss, alignmentRule: "fixed-norm-cosine-max" },
        };
    }
    const aTerrainMask = new Uint8Array(A.w * A.h);
    const aBuildingMask = new Uint8Array(A.w * A.h);
    for (let p = 0, ai = 0; p < A.w * A.h; p++, ai += 4) {
        const ar = A.data[ai], ag = A.data[ai + 1], ab = A.data[ai + 2];
        const isT = terrain(ar, ag, ab);
        aTerrainMask[p] = isT ? 1 : 0;
        aBuildingMask[p] = (!isT && building(ar, ag, ab)) ? 1 : 0;
    }
    const sampleCount = samples.length;
    const sampleAx = new Float64Array(sampleCount);
    const sampleAy = new Float64Array(sampleCount);
    const sampleTerrain = new Uint8Array(sampleCount);
    const sampleBuilding = new Uint8Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
        const s = samples[i];
        sampleAx[i] = s.ax; sampleAy[i] = s.ay;
        sampleTerrain[i] = s.isT ? 1 : 0;
        sampleBuilding[i] = s.isW ? 1 : 0;
    }
    function scan(which) {
        const mask = which === "terrain" ? aTerrainMask : aBuildingMask;
        const hitB = which === "terrain" ? sampleTerrain : sampleBuilding;
        const countB = which === "terrain" ? terrainB : buildingB;
        // Fixed before-mask norm in the mapped valid region. This is the same
        // quantity a continuous cosine uses; recomputing it per candidate
        // shift turns sparse-mask sampling phase into a fake alignment signal.
        let normA = 0;
        for (let i = 0; i < sampleCount; i++) {
            const ax = Math.round(sampleAx[i]);
            const ay = Math.round(sampleAy[i]);
            if (ax < 0 || ax >= A.w || ay < 0 || ay >= A.h) continue;
            if (mask[ay * A.w + ax]) normA += 1;
        }
        let best = null, zero = null;
        const grid = [];
        for (let ky = -searchCss; ky <= searchCss; ky++) {
            for (let kx = -searchCss; kx <= searchCss; kx++) {
                const sx = Math.round(kx * imgPerCssB);
                const sy = Math.round(ky * imgPerCssB);
                const shiftX = scaleAX * sx, shiftY = scaleAY * sy;
                let countA = 0, overlap = 0;
                for (let i = 0; i < sampleCount; i++) {
                    const ax = Math.round(sampleAx[i] - shiftX);
                    if (ax < 0 || ax >= A.w) continue;
                    const ay = Math.round(sampleAy[i] - shiftY);
                    if (ay < 0 || ay >= A.h) continue;
                    const hitA = mask[ay * A.w + ax];
                    if (hitA) {
                        countA += 1;
                        if (hitB[i]) overlap += 1;
                    }
                }
                const score = overlap / Math.sqrt(Math.max(1, normA * countB));
                const entry = { x: kx, y: ky, score, overlap, countA, normA, countB };
                grid.push(entry);
                if (kx === 0 && ky === 0) zero = entry;
                const closer = best
                    && (kx * kx + ky * ky) < (best.x * best.x + best.y * best.y);
                if (!best || score > best.score || (score === best.score && closer)) best = entry;
            }
        }
        // A zoom preset that crosses an artwork tier has a wide plateau of
        // near-equal terrain peaks; a single pixel of rain can move the argmax
        // along it. Use the weighted centroid of the near-best shifts for that
        // terrain pair. The same cosine score defines the plateau.
        if (which === "terrain" && plateauCentroid) {
            const cutoff = best.score * 0.997;
            let sumW = 0, sumX = 0, sumY = 0;
            for (const entry of grid) {
                if (entry.score < cutoff) continue;
                const weight = entry.score - cutoff + 0.0001;
                sumW += weight; sumX += entry.x * weight; sumY += entry.y * weight;
            }
            if (sumW > 0) {
                best = {
                    ...best,
                    x: Math.round((sumX / sumW) * 100) / 100,
                    y: Math.round((sumY / sumW) * 100) / 100,
                };
            }
        }
        return { best, zero, grid };
    }
    const terrainScan = scan("terrain");
    const buildingScan = scan("building");
    // Measure flat, textureless tiles on both frames with the same tile grid so
    // a moving strip or floor block shows up as a rise over the sharp baseline
    // instead of a fixed absolute threshold.
    const aTiles = new Map();
    const aMasks = ma.masks.map(([x, y, w, h]) => [
        (x - 5) * imgPerCssA, (y - 5) * imgPerCssA,
        (w + 10) * imgPerCssA, (h + 10) * imgPerCssA,
    ]);
    function maskedA(x, y) {
        for (const [mx, my, mw, mh] of aMasks) {
            if (x >= mx && x <= mx + mw && y >= my && y <= my + mh) return true;
        }
        return false;
    }
    const aTileSize = Math.max(8, Math.round(tileCss * imgPerCssA));
    const aStep = Math.max(1, Math.round(stepCss * imgPerCssA));
    let darkA = 0, aCount = 0;
    for (let y = 0; y < A.h; y += aStep) {
        for (let x = 0; x < A.w; x += aStep) {
            if (maskedA(x, y)) continue;
            const ai = (y * A.w + x) * 4;
            const al = luma(A.data[ai], A.data[ai + 1], A.data[ai + 2]);
            aCount += 1;
            if (al < 28) darkA += 1;
            const key = Math.floor(x / aTileSize) + ":" + Math.floor(y / aTileSize);
            let tile = aTiles.get(key);
            if (!tile) { tile = { n: 0, sum: 0, sum2: 0 }; aTiles.set(key, tile); }
            tile.n += 1; tile.sum += al; tile.sum2 += al * al;
        }
    }
    let aFlat = 0, aMeasured = 0;
    for (const tile of aTiles.values()) {
        if (tile.n < 12) continue;
        aMeasured += 1;
        const mean = tile.sum / tile.n;
        const variance = Math.max(0, tile.sum2 / tile.n - mean * mean);
        if (Math.sqrt(variance) < 4.2 && mean > 35) aFlat += 1;
    }
    let maeLuma = 0, changed = 0;
    for (const s of samples) {
        const diff = Math.abs(s.bl - s.al);
        maeLuma += diff;
        if (diff > 35) changed += 1;
    }
    let flatTiles = 0, measuredTiles = 0;
    for (const tile of tiles.values()) {
        if (tile.n < 12) continue;
        measuredTiles += 1;
        const mean = tile.sum / tile.n;
        const variance = Math.max(0, tile.sum2 / tile.n - mean * mean);
        if (Math.sqrt(variance) < 4.2 && mean > 35) flatTiles += 1;
    }
    const count = samples.length;
    const buildingShift = (Number(ma.buildingCountInView) >= 1 && Number(mb.buildingCountInView) >= 1
        && buildingB >= 24) ? buildingScan.best : null;
    const relativeDrift = buildingShift
        ? Math.hypot(buildingShift.x - terrainScan.best.x, buildingShift.y - terrainScan.best.y)
        : null;
    const result = {
        phase,
        samples: count,
        validBox: [minSampleX, minSampleY, maxSampleX, maxSampleY],
        pixelScale: imgPerCssB,
        terrain: terrainScan.best,
        terrainZero: terrainScan.zero,
        building: buildingShift,
        buildingZero: buildingScan.zero,
        relativeDrift,
        buildingShareB: buildingB / count,
        terrainShareB: terrainB / count,
        darkShare: darkB / count,
        darkShareA: darkA / Math.max(1, aCount),
        flatTileShare: flatTiles / Math.max(1, measuredTiles),
        flatTileShareA: aFlat / Math.max(1, aMeasured),
        measuredTiles,
        maeLuma: maeLuma / count,
        changedShare: changed / count,
        measurement: { sampleStepCss: stepCss, searchCss, alignmentRule: "fixed-norm-cosine-max" },
    };
    if (debugGrid) {
        result.debug = { terrainGrid: terrainScan.grid, buildingGrid: buildingScan.grid };
    }
    return result;
}

export function terrainLockCheckFailures(result, {
    expectBuildings = true,
    label = "",
    shiftMax = null,
    crossTier = false,
    limits = TERRAIN_LOCK_LIMITS,
} = {}) {
    const failures = [];
    const name = label || (result?.from + " -> " + result?.to);
    const shiftLimit = shiftMax ?? limits.terrainShiftMaxCss;
    if (result?.error) return [`${name}: ${result.error}`];
    if (!(result.samples >= 400)) failures.push(`${name}: too few comparison samples (${result.samples})`);
    if (result.terrain) {
        if (!(result.terrain.score >= limits.terrainScoreMin)) {
            failures.push(`${name}: terrain features did not align with the camera transform (score ${result.terrain.score?.toFixed(3)})`);
        }
        if (!(Math.abs(result.terrain.x) <= shiftLimit && Math.abs(result.terrain.y) <= shiftLimit)) {
            failures.push(`${name}: terrain feature shift ${result.terrain.x},${result.terrain.y} px exceeds ${shiftLimit} CSS px`);
        }
    }
    if (expectBuildings) {
        if (!result.building) {
            failures.push(`${name}: building drift was not measured (building mask missing)`);
        }
        if (!(result.buildingShareB >= limits.buildingShareMin)) {
            failures.push(`${name}: building pixels vanished or collapsed (${(result.buildingShareB * 100).toFixed(2)}% of map)`);
        }
        if (result.building) {
            // A preset zoom that crosses an artwork tier changes roof/interior
            // silhouettes, so its building mask score is lower. It must still
            // pass a real alignment score and a bounded shift/drift; skipping
            // the building check entirely would let a tier-crossing zoom slide.
            const buildingScoreMin = crossTier ? limits.buildingScoreMinCrossTier : limits.buildingScoreMin;
            const buildingShiftMax = Math.max(crossTier ? 3.0 : limits.driftMaxCss, shiftLimit);
            const buildingDriftMax = crossTier ? limits.crossTierDriftMaxCss : limits.driftMaxCss;
            if (!(result.building.score >= buildingScoreMin)) {
                failures.push(`${name}: building pixels did not align with the camera transform (score ${result.building.score?.toFixed(3)})`);
            }
            if (!(Math.abs(result.building.x) <= buildingShiftMax && Math.abs(result.building.y) <= buildingShiftMax)) {
                failures.push(`${name}: building shift ${result.building.x},${result.building.y} px exceeds ${buildingShiftMax} CSS px`);
            }
            if (!(result.relativeDrift <= buildingDriftMax)) {
                failures.push(`${name}: building-vs-terrain relative drift ${result.relativeDrift} px exceeds ${buildingDriftMax} CSS px`);
            }
        }
    }
    // Dark fog or page chrome can be present in the baseline; a cut-out ground
    // layer shows up as a rise from the before frame, not a fixed absolute.
    if (!(result.darkShare <= Math.max(limits.darkShareMax, result.darkShareA + limits.darkShareRiseMax))) {
        failures.push(`${name}: dark cut-out ground rose from ${(result.darkShareA * 100).toFixed(2)}% to ${(result.darkShare * 100).toFixed(2)}% of the map`);
    }
    if (!(result.flatTileShare <= result.flatTileShareA + limits.flatTileShareRiseMax)) {
        failures.push(`${name}: flat textureless tiles rose from ${(result.flatTileShareA * 100).toFixed(1)}% to ${(result.flatTileShare * 100).toFixed(1)}%`);
    }
    if (!(result.flatTileShare <= limits.flatTileShareMax)) {
        failures.push(`${name}: flat textureless tiles cover ${(result.flatTileShare * 100).toFixed(1)}% of the map`);
    }
    return failures;
}

function syntheticFrame({ width, height, terrainAt, buildingAt, boxWidth, boxHeight, canvasWidth, canvasHeight, masks = [] }) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
            const i = (y * width + x) * 4;
            let r, g, b;
            if (buildingAt(x, y)) {
                r = 188; g = 78; b = 58;
            } else if (terrainAt(x, y)) {
                // Textured green terrain avoids flat-tile and dark-ground noise.
                const wave = (x * 17 + y * 29 + ((x * y) % 23) * 7) % 71;
                r = 43 + (wave % 25);
                g = 82 + wave;
                b = 52 + (wave % 17);
            } else {
                r = 70; g = 70; b = 70;
            }
            data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
    }
    return {
        w: width, h: height, data,
        meta: {
            box: { x: 0, y: 0, width: boxWidth, height: boxHeight },
            canvasW: canvasWidth, canvasH: canvasHeight,
            zoom: 1, camX: 0, camY: 0, masks, buildingCountInView: 1,
        },
    };
}

let syntheticPromise = null;
// Focused controls for the evidence gate and tests:
// 1. A sparse building mask where the old per-shift before-count normalisation
//    preferred a 3 px shift with fewer overlapping building pixels. The shared
//    fixed-norm cosine rule must resolve it to zero drift and pass acceptance.
// 2. A real 3 CSS px building-layer slip. The same rule must measure the slip
//    and the unchanged acceptance rules must reject it.
export function runTerrainLockSyntheticChecks() {
    if (syntheticPromise) return syntheticPromise;
    syntheticPromise = (async () => {
        const width = 140, height = 110;
        const boxWidth = 70, boxHeight = 55;
        // 2 image px per CSS px; a moving canvas at 0.98 of full density gives
        // the sub-pixel A/B sampling scale of a throttled phone moving frame.
        const beforeCanvasW = width, beforeCanvasH = height;
        const afterCanvasW = 137, afterCanvasH = 108;
        const scaleX = (afterCanvasW / boxWidth) / (width / boxWidth);
        const scaleY = (afterCanvasH / boxHeight) / (height / boxHeight);
        // Sparse roof-like patches: solid before-mask regions, with a much
        // sparser after-mask subset of warm pixels in their interiors.
        const inBeforeBuilding = (x, y) => {
            const cellX = 50, cellY = 36;
            const bx = Math.floor(x / cellX), by = Math.floor(y / cellY);
            if (((bx * 7 + by * 11) % 4) > 1) return false;
            const ox = x % cellX, oy = y % cellY;
            const marginX = Math.round(cellX * 0.1), marginY = Math.round(cellY * 0.1);
            return ox >= marginX && ox < cellX - marginX
                && oy >= marginY && oy < cellY - marginY;
        };
        const inAfterBuilding = (x, y) => {
            if (!inBeforeBuilding(x, y)) return false;
            const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
            return (hash % 4) === 0;
        };
        // Unmatched before-mask pixels near the right sample-window edge drop
        // the old per-shift before-count at +3 px while matched interior
        // building pixels stay nearly equal: the old CI sparse-mask failure.
        const sparseBeforeBuilding = (x, y) => inBeforeBuilding(x, y)
            || (x >= 100 && ((y * 13) % 5) !== 0);
        const alignedAfterBuilding = (x, y) => {
            const ax = Math.round(scaleX * x), ay = Math.round(scaleY * y);
            return inAfterBuilding(ax, ay);
        };
        const before = syntheticFrame({
            width, height, terrainAt: (x, y) => !sparseBeforeBuilding(x, y),
            buildingAt: sparseBeforeBuilding,
            boxWidth, boxHeight, canvasWidth: beforeCanvasW, canvasHeight: beforeCanvasH,
        });
        const afterTerrainAt = (x, y) => !sparseBeforeBuilding(
            Math.round(scaleX * x), Math.round(scaleY * y));
        const alignedAfter = syntheticFrame({
            width, height, terrainAt: afterTerrainAt,
            buildingAt: alignedAfterBuilding,
            boxWidth, boxHeight,
            canvasWidth: afterCanvasW, canvasHeight: afterCanvasH,
        });
        const sparseAligned = await evaluateTerrainLockPair({
            A: before, B: alignedAfter, ma: before.meta, mb: alignedAfter.meta,
            phase: "synthetic-sparse-mask", debugGrid: true,
        });
        const debugBuilding = sparseAligned.debug.buildingGrid;
        const legacyEntry = entry => ({
            ...entry,
            score: entry.overlap / Math.sqrt(Math.max(1, entry.countA * entry.countB)),
        });
        const legacyBest = debugBuilding.map(legacyEntry).reduce((best, entry) => (
            !best || entry.score > best.score ? entry : best
        ), null);
        delete sparseAligned.debug;
        sparseAligned.from = "synthetic-before";
        sparseAligned.to = "synthetic-after";
        const sparseFailures = terrainLockCheckFailures(sparseAligned, {
            label: "synthetic sparse mask", expectBuildings: true,
        });

        const slipCss = 3;
        const slipPixels = slipCss * 2;
        const slippedAfter = syntheticFrame({
            width, height, terrainAt: afterTerrainAt,
            buildingAt: (x, y) => alignedAfterBuilding(x - slipPixels, y),
            boxWidth, boxHeight,
            canvasWidth: afterCanvasW, canvasHeight: afterCanvasH,
        });
        const realSlip = await evaluateTerrainLockPair({
            A: before, B: slippedAfter, ma: before.meta, mb: slippedAfter.meta,
            phase: "synthetic-building-slip-3px",
        });
        realSlip.from = "synthetic-before";
        realSlip.to = "synthetic-slip-3px";
        const slipFailures = terrainLockCheckFailures(realSlip, {
            label: "synthetic building slip", expectBuildings: true,
        });
        return {
            limits: TERRAIN_LOCK_LIMITS,
            measurement: TERRAIN_LOCK_MEASUREMENT,
            sparseMask: {
                buildingShift: sparseAligned.building ? [sparseAligned.building.x, sparseAligned.building.y] : null,
                terrainShift: sparseAligned.terrain ? [sparseAligned.terrain.x, sparseAligned.terrain.y] : null,
                relativeDrift: sparseAligned.relativeDrift,
                buildingScore: sparseAligned.building?.score ?? null,
                failures: sparseFailures,
                // The historical per-shift denominator choice would have moved
                // the sparse mask off zero; the fixed-norm rule keeps it at zero.
                legacyShiftChoice: legacyBest ? [legacyBest.x, legacyBest.y] : null,
                legacyOverlap: legacyBest?.overlap ?? null,
                resolvedZeroDrift: Boolean(sparseAligned.building
                    && sparseAligned.terrain
                    && sparseAligned.building.x === 0 && sparseAligned.building.y === 0
                    && sparseAligned.terrain.x === 0 && sparseAligned.terrain.y === 0
                    && sparseAligned.relativeDrift === 0
                    && sparseFailures.length === 0
                    && legacyBest && (legacyBest.x !== 0 || legacyBest.y !== 0)),
                legacyRejectedZero: Boolean(legacyBest && (legacyBest.x !== 0 || legacyBest.y !== 0)),
            },
            realBuildingSlip: {
                buildingShift: realSlip.building ? [realSlip.building.x, realSlip.building.y] : null,
                terrainShift: realSlip.terrain ? [realSlip.terrain.x, realSlip.terrain.y] : null,
                relativeDrift: realSlip.relativeDrift,
                buildingScore: realSlip.building?.score ?? null,
                failures: slipFailures,
                rejected: slipFailures.some(message => /building shift|relative drift/.test(message)),
                measuredSlip: Boolean(realSlip.building && realSlip.terrain
                    && Math.abs(Math.abs(realSlip.building.x) - slipCss) <= 0.6
                    && Math.abs(realSlip.building.y - realSlip.terrain.y) <= 0.6
                    && Math.abs(realSlip.relativeDrift) >= 2.4),
            },
        };
    })();
    return syntheticPromise;
}
