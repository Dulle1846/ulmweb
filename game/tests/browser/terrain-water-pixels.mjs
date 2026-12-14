// Drawn-pixel measurements for the live river and its banks.
//
// The proof reads the exact flow chain drawRiverNetwork() strokes, finds the
// water run around each chain centre in the screenshot, then measures the dark
// bank immediately outside that run on both sides. Nothing here trusts the
// hydrology mask as evidence that water was painted.

export async function riverDrawnPixelProof(page, buffer, terrainBuffer) {
    const points = await page.evaluate(async () => {
        const [{ state }, { CELL, BUILDING_SIZE }, { waterCrossingModeAt }, { getRoadAt }] = await Promise.all([
            import("./js/core/state.js"),
            import("./js/core/config.js"),
            import("./js/systems/water.js"),
            import("./js/systems/roads.js"),
        ]);
        const hydrology = state.hydrology;
        if (!hydrology) throw new Error("the realm has no hydrology grid");
        const W = hydrology.width, H = hydrology.height;
        const zoom = Number(state.zoom) || 1;
        const cell = CELL * zoom;
        const camera = state.camera;
        const canvas = state.canvas;
        const wrap = document.querySelector("#canvas-wrapper");
        if (!canvas || !wrap) throw new Error("the map canvas is missing");
        const minX = Math.max(0, Math.floor(camera.x / cell) - 1);
        const maxX = Math.min(W - 1, Math.ceil((camera.x + canvas.width) / cell) + 1);
        const minY = Math.max(0, Math.floor(camera.y / cell) - 1);
        const maxY = Math.min(H - 1, Math.ceil((camera.y + canvas.height) / cell) + 1);
        const explored = (x, y) => Boolean(state.explored?.[x]?.[y]);
        const inside = (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY;
        const flow = new Map();
        const incoming = new Set();
        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const index = y * W + x;
                if (!hydrology.channel[index] || !explored(x, y)) continue;
                const next = hydrology.flowTarget?.[index];
                if (next === undefined || next === index) continue;
                const nx = next % W, ny = (next / W) | 0;
                if (!inside(nx, ny) || !explored(nx, ny) || !hydrology.channel[next]) continue;
                flow.set(index, next);
                incoming.add(next);
            }
        }
        const chains = [];
        const used = new Set();
        const starts = [...flow.keys()].filter(index => !incoming.has(index));
        if (!starts.length) starts.push(...flow.keys());
        for (const start of starts) {
            if (used.has(start)) continue;
            let index = start;
            const chain = [];
            for (let step = 0; step < 96; step++) {
                if (used.has(index) || !flow.has(index)) break;
                used.add(index);
                const x = index % W, y = (index / W) | 0;
                chain.push([x, y]);
                index = flow.get(index);
            }
            if (chain.length >= 2) chains.push(chain);
        }
        const main = canvas.getBoundingClientRect();
        const wrapper = wrap.getBoundingClientRect();
        const scale = Number(state.renderScale) || 1;
        // A centre within half a cell of the screenshot edge can have its
        // water run clipped by the capture itself, not by the renderer. Keep
        // the proof on water that has a full cell of drawn map around it.
        const margin = Math.max(16, cell / Math.max(1, scale) * 0.55);
        const visible = [];
        for (let chainId = 0; chainId < chains.length; chainId++) {
            const chain = chains[chainId];
            const points = chain.map(([x, y], index) => {
                const before = chain[Math.max(0, index - 1)];
                const after = chain[Math.min(chain.length - 1, index + 1)];
                let dx = (after[0] - before[0]) * cell;
                let dy = (after[1] - before[1]) * cell;
                const length = Math.hypot(dx, dy) || 1;
                dx /= length; dy /= length;
                const viewX = (x + 0.5) * cell - camera.x;
                const viewY = (y + 0.5) * cell - camera.y;
                let degree = 0;
                for (let oy = -1; oy <= 1; oy++) {
                    for (let ox = -1; ox <= 1; ox++) {
                        if (!ox && !oy) continue;
                        const nx = x + ox, ny = y + oy;
                        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
                        if (hydrology.channel[ny * W + nx] && explored(nx, ny)) degree += 1;
                    }
                }
                const waterMode = waterCrossingModeAt(x, y);
                // A road stroke that reaches the water is a bridge or ford even
                // when the hydrology has no explicit crossing work. The road is
                // drawn from tile centres, so the stroke can cover a sample in
                // the next tile; look at the 3x3 neighbourhood and accept only
                // a road centre within 0.72 tile of this sample. A road running
                // parallel one full tile away stays a road, not a crossing.
                // Measure the road stroke, not only its tile centres. A road
                // is a line between centres, so a segment two tiles away can
                // still cross this water sample. A 5x5 sweep with a point-to-
                // segment distance catches that bridge without treating a road
                // one full tile away as a crossing.
                const sampleX = x + 0.5, sampleY = y + 0.5;
                const segmentDistance = (ax, ay, bx, by) => {
                    const dx = bx - ax, dy = by - ay;
                    const length = dx * dx + dy * dy;
                    const t = length > 0
                        ? Math.max(0, Math.min(1, ((sampleX - ax) * dx + (sampleY - ay) * dy) / length)) : 0;
                    return Math.hypot(sampleX - (ax + dx * t), sampleY - (ay + dy * t));
                };
                // The Water survey paints no roads or building cards. Its
                // channel is the clean read of the ribbon owner, so do not
                // exclude an occluder that this layer does not draw.
                const drawsOccluders = state.mapLayer === "terrain";
                let roadNear = false;
                for (let oy = -2; drawsOccluders && oy <= 2 && !roadNear; oy++) {
                    for (let ox = -2; ox <= 2 && !roadNear; ox++) {
                        if (!getRoadAt(x + ox, y + oy)) continue;
                        const rx = x + ox + 0.5, ry = y + oy + 0.5;
                        if (segmentDistance(rx, ry, rx, ry) <= 0.3) { roadNear = true; break; }
                        for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
                            if (!getRoadAt(x + ox + dx, y + oy + dy)) continue;
                            if (segmentDistance(rx, ry, rx + dx, ry + dy) <= 0.3) { roadNear = true; break; }
                        }
                    }
                }
                // A complete building card is drawn over its footprint and can
                // cover the water edge at the bank. That is an occluder, not a
                // missing channel, so keep it out of the water-continuity
                // denominator. The building itself still has to sit on land.
                const building = drawsOccluders && (state.entities || []).some(entity => {
                    if (!entity || entity.dead || typeof entity.isBuilding !== "function" || !entity.isBuilding()) return false;
                    const base = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
                    const scale = Math.max(0.25, Math.min(6, Number(entity.footprintScale) || 1));
                    // Roof, wall and card overhang extend past the footprint.
                    const halfW = base.w * scale / 2 + 0.45;
                    const halfH = base.h * scale / 2 + 0.45;
                    const centerX = (Number(entity.x) || 0) + 0.5;
                    const centerY = (Number(entity.y) || 0) + 0.5;
                    return sampleX >= centerX - halfW && sampleX <= centerX + halfW
                        && sampleY >= centerY - halfH && sampleY <= centerY + halfH;
                });
                // The Water survey paints a work marker over its tile (a bridge,
                // sluice or well). A live work is a crossing/occluder on this
                // layer, not a missing channel.
                let waterWork = false;
                if (state.mapLayer === "water") {
                    for (let oy = -1; oy <= 1 && !waterWork; oy++) {
                        for (let ox = -1; ox <= 1; ox++) {
                            const work = state.water?.tiles?.[`${x + ox}:${y + oy}`];
                            if (work?.works && Object.values(work.works)
                                .some(entry => entry && Number(entry.condition) > 0.05)) {
                                waterWork = true;
                                break;
                            }
                        }
                    }
                }
                const crossing = (roadNear || waterWork) && waterMode !== "dry" ? "bridge" : waterMode;
                return {
                    index, position: index, chain: chainId, x, y, degree,
                    crossing, building,
                    viewX, viewY, dx, dy,
                    cssX: viewX / scale + (main.left - wrapper.left),
                    cssY: viewY / scale + (main.top - wrapper.top),
                };
            });
            // Keep only centres with a full bank margin inside the captured
            // map. The renderer also strokes cells one tile outside the
            // viewport; those have no drawn bank to sample and must not count
            // as a missed shore.
            visible.push(...points.filter(point => point.cssX >= margin
                && point.cssX <= wrapper.width - margin
                && point.cssY >= margin
                && point.cssY <= wrapper.height - margin));
        }
        return {
            chainSize: visible.length,
            chainCount: chains.length,
            samples: visible,
            cell,
            scale,
            canvas: { width: canvas.width, height: canvas.height },
            wrap: { width: wrapper.width, height: wrapper.height },
        };
    });
    // A bridge is a real player-visible crossing, not a break in the river.
    // Its deck covers the water at that cell, so exclude only those samples
    // from the water-continuity denominator and keep the reach on both sides.
    const buildings = points.samples.filter(point => point.building).length;
    const samples = points.samples.filter(point => !point.building && point.crossing !== "bridge");
    const bridges = points.samples.filter(point => !point.building && point.crossing === "bridge").length;
    if (samples.length < 2) return { chainSize: points.chainSize, bridges, buildings, samples: 0 };

    // Read the map canvas itself, not a page screenshot. The wrapper screenshot
    // also contains the minimap, legend and cards, and a panel over the river
    // would otherwise count as a missing channel. The canvas bitmap is the
    // exact drawn water the player sees under those panels.
    const canvasData = await page.evaluate(() => {
        const canvas = document.querySelector("#canvas");
        if (!canvas) throw new Error("the interactive map canvas is missing");
        return canvas.toDataURL("image/png");
    });
    const pixels = await page.evaluate(async ({ data, width, height, samples, cell, scale }) => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const bitmap = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const scaleX = canvas.width / width;
        const scaleY = canvas.height / height;
        const cellImage = cell / scale * scaleX;
        const sampleAt = (x, y, radius = 1) => {
            let r = 0, g = 0, b = 0, count = 0;
            for (let oy = -radius; oy <= radius; oy++) {
                for (let ox = -radius; ox <= radius; ox++) {
                    const px = Math.max(0, Math.min(canvas.width - 1, Math.round(x + ox)));
                    const py = Math.max(0, Math.min(canvas.height - 1, Math.round(y + oy)));
                    const i = (py * canvas.width + px) * 4;
                    r += bitmap[i]; g += bitmap[i + 1]; b += bitmap[i + 2]; count++;
                }
            }
            return [r / count, g / count, b / count];
        };
        const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const isWater = ([r, g, b]) => b > r + 10 && b > g - 38;
        const isBank = (colour, waterLuma) => {
            const value = luma(colour);
            return value < 100 && value < waterLuma - 22 && colour[1] >= colour[2] - 14;
        };
        const measured = [];
        for (const point of samples) {
            let cx = point.cssX * scaleX;
            let cy = point.cssY * scaleY;
            // The Catmull-Rom stroke passes through every cell centre, but the
            // screenshot's nearest pixel can sit one or two pixels off after a
            // diagonal step. Find the nearest wet pixel before scanning the
            // perpendicular run; a centre farther than a third of a cell is a
            // real miss, not rounding.
            if (!isWater(sampleAt(cx, cy, 0))) {
                let bestNear = null;
                const nearReach = Math.max(3, Math.round(cellImage * 0.28));
                for (let oy = -nearReach; oy <= nearReach; oy += 1) {
                    for (let ox = -nearReach; ox <= nearReach; ox += 1) {
                        const distance = Math.hypot(ox, oy);
                        if (distance > nearReach || (bestNear && distance >= bestNear.distance)) continue;
                        if (isWater(sampleAt(cx + ox, cy + oy, 0))) bestNear = { ox, oy, distance };
                    }
                }
                if (bestNear && bestNear.distance <= cellImage * 0.32) {
                    cx += bestNear.ox;
                    cy += bestNear.oy;
                }
            }
            const nx = -point.dy, ny = point.dx;
            const reach = Math.max(4, Math.round(cellImage * 0.62));
            const run = [];
            for (let offset = -reach; offset <= reach; offset += 1) {
                const colour = sampleAt(cx + nx * offset, cy + ny * offset, 1);
                run.push({ offset, water: isWater(colour), colour });
            }
            let best = null;
            for (let start = 0; start < run.length; start++) {
                if (!run[start].water) continue;
                let end = start;
                while (end + 1 < run.length && run[end + 1].water) end++;
                const length = end - start + 1;
                if (length < Math.max(3, cellImage * 0.045)) { start = end; continue; }
                const midpoint = Math.abs((run[start].offset + run[end].offset) / 2);
                if (!best || midpoint < best.midpoint || (midpoint === best.midpoint && length > best.length)) {
                    best = { start, end, midpoint, length };
                }
                start = end;
            }
            if (!best) {
                const centreColour = sampleAt(cx, cy, 1);
                measured.push({
                    point, water: false, leftBankPx: null, rightBankPx: null,
                    miss: { cssX: point.cssX, cssY: point.cssY, centre: [Math.round(cx), Math.round(cy)],
                        colour: centreColour.map(Math.round) },
                });
                continue;
            }
            const centreOffset = (run[best.start].offset + run[best.end].offset) / 2;
            const centreX = cx + nx * centreOffset;
            const centreY = cy + ny * centreOffset;
            const centreColour = sampleAt(centreX, centreY, 1);
            const waterLuma = luma(centreColour);
            const bankScan = direction => {
                let runLength = 0;
                let first = null;
                // Start outside the damp rim: at coast/river zoom the dark bank
                // ribbon begins roughly two pixels beyond the water edge. A
                // sample on the first pixel would land on the rim, not the bank.
                for (let distance = 2; distance <= 6; distance += 1) {
                    const offset = direction < 0 ? run[best.start].offset - distance : run[best.end].offset + distance;
                    const colour = sampleAt(cx + nx * offset, cy + ny * offset, 0);
                    if (isBank(colour, waterLuma)) {
                        if (first === null) first = distance;
                        runLength += 1;
                    } else {
                        runLength = 0;
                        first = null;
                    }
                    if (runLength >= 2) return first;
                }
                return null;
            };
            measured.push({
                point,
                water: true,
                centre: [centreX, centreY],
                leftBankPx: bankScan(-1),
                rightBankPx: bankScan(1),
                waterWidthPx: best.length,
                css: [Math.round(point.cssX), Math.round(point.cssY)],
            });
        }
        // Consecutive coverage on the drawn water region: label the connected
        // wet pixels once, then require every adjacent drawn centre pair to sit
        // in that same component. A straight chord can clip a rounded corner;
        // a shared connected component cannot, so this is the stricter
        // continuity test for a smoothed channel.
        const waterMask = new Uint8Array(canvas.width * canvas.height);
        for (let y = 0; y < canvas.height; y += 1) {
            for (let x = 0; x < canvas.width; x += 1) {
                const i = (y * canvas.width + x) * 4;
                if (isWater([bitmap[i], bitmap[i + 1], bitmap[i + 2]])) waterMask[y * canvas.width + x] = 1;
            }
        }
        const labels = new Int32Array(canvas.width * canvas.height);
        let nextLabel = 0;
        for (const item of measured) {
            if (!item.water) continue;
            const x = Math.max(0, Math.min(canvas.width - 1, Math.round(item.centre[0])));
            const y = Math.max(0, Math.min(canvas.height - 1, Math.round(item.centre[1])));
            const start = y * canvas.width + x;
            if (!waterMask[start] || labels[start]) { item.label = labels[start] || 0; continue; }
            nextLabel += 1;
            const stack = [start];
            labels[start] = nextLabel;
            while (stack.length) {
                const index = stack.pop();
                const bx = index % canvas.width;
                for (const next of [index - 1, index + 1, index - canvas.width, index + canvas.width]) {
                    if (next < 0 || next >= labels.length || !waterMask[next] || labels[next]) continue;
                    if (Math.abs((next % canvas.width) - bx) > 1) continue;
                    labels[next] = nextLabel;
                    stack.push(next);
                }
            }
            item.label = nextLabel;
        }
        let pairs = 0, covered = 0, maxPairPx = 0;
        for (let index = 1; index < measured.length; index++) {
            const a = measured[index - 1], b = measured[index];
            if (a.point.chain !== b.point.chain) continue;
            if (!a.water || !b.water) continue;
            const distance = Math.hypot(b.centre[0] - a.centre[0], b.centre[1] - a.centre[1]);
            // Only adjacent drawn samples form a continuity pair. A removed
            // building or road crossing leaves a positional gap and must not
            // count as an uncovered water pair.
            if (distance > cellImage * 1.8) continue;
            pairs += 1;
            maxPairPx = Math.max(maxPairPx, distance);
            if (a.label && a.label === b.label) covered += 1;
        }
        const waterSamples = measured.filter(item => item.water);
        // A tributary mouth has open water where the bank would be, so it
        // interrupts the ribbon for one sample. The player-facing claim is a
        // continuous shore along a reach: require a run of adjacent centreline
        // samples with a bank on each side, plus high overall coverage. A real
        // missing bank lowers both the run and the ratio; a junction gap does
        // not create a five-sample run on its own.
        const reachSamples = waterSamples;
        const left = reachSamples.filter(item => item.leftBankPx !== null);
        const right = reachSamples.filter(item => item.rightBankPx !== null);
        let leftRun = 0, rightRun = 0, leftBest = 0, rightBest = 0;
        for (let index = 0; index < measured.length; index++) {
            const item = measured[index];
            const previous = measured[index - 1];
            const joined = item.water && previous?.water && previous.point.chain === item.point.chain;
            leftRun = joined && item.leftBankPx !== null ? leftRun + 1 : (item.leftBankPx !== null ? 1 : 0);
            rightRun = joined && item.rightBankPx !== null ? rightRun + 1 : (item.rightBankPx !== null ? 1 : 0);
            leftBest = Math.max(leftBest, leftRun);
            rightBest = Math.max(rightBest, rightRun);
        }
        const median = list => {
            if (!list.length) return null;
            const sorted = [...list].sort((a, b) => a - b);
            return sorted[Math.floor(sorted.length / 2)];
        };
        return {
            samples: measured.length,
            centreWaterRatio: Math.round(waterSamples.length / Math.max(1, measured.length) * 1000) / 1000,
            consecutivePairs: pairs,
            consecutiveCoverage: Math.round(covered / Math.max(1, pairs) * 1000) / 1000,
            bankReachSamples: reachSamples.length,
            leftBankRatio: Math.round(left.length / Math.max(1, reachSamples.length) * 1000) / 1000,
            rightBankRatio: Math.round(right.length / Math.max(1, reachSamples.length) * 1000) / 1000,
            leftBankLongestRun: leftBest,
            rightBankLongestRun: rightBest,
            waterComponentLabels: nextLabel,
            medianLeftBankPx: median(left.map(item => item.leftBankPx)),
            medianRightBankPx: median(right.map(item => item.rightBankPx)),
            medianWaterWidthPx: median(waterSamples.map(item => item.waterWidthPx)),
            maxConsecutiveGapPx: Math.round(maxPairPx * 10) / 10,
            cellImagePx: Math.round(cellImage * 10) / 10,
            misses: measured.filter(item => !item.water).map(item => item.miss),
            bankMisses: measured.filter(item => item.water && (item.leftBankPx === null || item.rightBankPx === null))
                .map(item => ({ css: item.css, degree: item.point.degree, left: item.leftBankPx, right: item.rightBankPx })),
            degrees: measured.map(item => item.point.degree),
        };
    }, {
        data: canvasData.slice(canvasData.indexOf(",") + 1),
        width: points.wrap.width,
        height: points.wrap.height,
        samples,
        cell: points.cell,
        scale: points.scale,
    });
    return { chainSize: points.chainSize, bridges, buildings, ...pixels };
}
