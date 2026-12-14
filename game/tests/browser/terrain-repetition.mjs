// Tile-period pale-glyph detector for the drawn terrain raster.
//
// A pale oval stamped on every hydrology/decoration cell produced many filled,
// low-aspect pale blobs whose centres shared one relative position inside the
// tile. This detector counts those blobs and the largest population that shares
// one tile phase. It also stamps an explicit old-style pale-pad lattice and
// asserts the same detector flags it, so the gate cannot pass on a metric that
// cannot see the defect it exists to catch.

export async function paleGlyphLattice(page, terrainBuffer) {
    return page.evaluate(async ({ data }) => {
        const image = new Image();
        image.src = "data:image/png;base64," + data;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        context.drawImage(image, 0, 0);
        const { data: pixels, width, height } = context.getImageData(0, 0, canvas.width, canvas.height);

        const { state } = await import("./js/core/state.js");
        const { CELL } = await import("./js/core/config.js");
        const zoom = Number(state.zoom) || 1;
        const renderScale = Number(state.renderScale) || 1;
        // At rest the terrain screenshot is the backing store, so one world
        // cell is CELL * zoom image pixels at every device density.
        const tile = CELL * zoom * (canvas.width / Math.max(1, state.terrainCanvasEl?.width || canvas.width));

        const detect = bitmap => {
            const luma = i => 0.2126 * bitmap[i] + 0.7152 * bitmap[i + 1] + 0.0722 * bitmap[i + 2];
            const pale = i => {
                const r = bitmap[i], g = bitmap[i + 1], b = bitmap[i + 2];
                const value = luma(i);
                return value > 116 && r >= g - 8 && g >= b - 4 && r - b > 8 && r - g < 60;
            };
            const mask = new Uint8Array(width * height);
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const i = (y * width + x) * 4;
                    if (pale(i)) mask[y * width + x] = 1;
                }
            }
            const seen = new Uint8Array(width * height);
            const pads = [];
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const start = y * width + x;
                    if (!mask[start] || seen[start]) continue;
                    const stack = [start];
                    seen[start] = 1;
                    let area = 0;
                    let minX = x, maxX = x, minY = y, maxY = y;
                    while (stack.length) {
                        const index = stack.pop();
                        const bx = index % width, by = (index / width) | 0;
                        area += 1;
                        if (bx < minX) minX = bx; if (bx > maxX) maxX = bx;
                        if (by < minY) minY = by; if (by > maxY) maxY = by;
                        for (const next of [index - 1, index + 1, index - width, index + width]) {
                            if (next < 0 || next >= width * height || seen[next] || !mask[next]) continue;
                            if (Math.abs((next % width) - bx) > 1) continue;
                            seen[next] = 1;
                            stack.push(next);
                        }
                    }
                    const bw = maxX - minX + 1, bh = maxY - minY + 1;
                    const aspect = bw / Math.max(1, bh);
                    const fill = area / (bw * bh);
                    if (area >= 120 && area <= 2600 && aspect >= 1.2 && aspect <= 3.8 && fill >= 0.32) {
                        pads.push({ cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 });
                    }
                }
            }
            let phasePads = 0, phaseX = 0, phaseY = 0;
            for (let oy = 0; oy < tile; oy += tile * 0.05) {
                for (let ox = 0; ox < tile; ox += tile * 0.05) {
                    const buckets = new Map();
                    for (const pad of pads) {
                        const px = ((pad.cx - ox) % tile + tile) % tile;
                        const py = ((pad.cy - oy) % tile + tile) % tile;
                        // A lattice glyph is the same pad at one tile phase;
                        // the phase sweep and 4% bins absorb antialiasing and
                        // half-pixel rounding without merging neighbours.
                        const key = Math.floor(px / (tile * 0.04)) + ":" + Math.floor(py / (tile * 0.04));
                        buckets.set(key, (buckets.get(key) || 0) + 1);
                    }
                    for (const count of buckets.values()) {
                        if (count > phasePads) { phasePads = count; phaseX = ox; phaseY = oy; }
                    }
                }
            }
            const tileCount = Math.max(1, Math.floor(width / tile) * Math.floor(height / tile));
            return {
                tileCount,
                tilePx: Math.round(tile * 10) / 10,
                pads: pads.length,
                phasePads,
                phaseX: Math.round(phaseX * 10) / 10,
                phaseY: Math.round(phaseY * 10) / 10,
                latticePads: phasePads,
            };
        };

        const real = detect(pixels);

        // Negative fixture: the old defect shape, two soft pale ellipses at
        // the same relative position in every tile, on the same green ground.
        const fixtureCanvas = document.createElement("canvas");
        fixtureCanvas.width = width;
        fixtureCanvas.height = height;
        const fixture = fixtureCanvas.getContext("2d", { willReadFrequently: true });
        fixture.fillStyle = "#5d7c4e";
        fixture.fillRect(0, 0, width, height);
        fixture.fillStyle = "rgba(201, 185, 143, 0.8)";
        for (let y = 0; y < height; y += tile) {
            for (let x = 0; x < width; x += tile) {
                fixture.beginPath();
                fixture.ellipse(x + tile * 0.5, y + tile * 0.62, tile * 0.2, tile * 0.08, 0.1, 0, Math.PI * 2);
                fixture.ellipse(x + tile * 0.68, y + tile * 0.75, tile * 0.15, tile * 0.06, -0.1, 0, Math.PI * 2);
                fixture.fill();
            }
        }
        const fixturePixels = fixture.getImageData(0, 0, width, height).data;
        const negative = detect(fixturePixels);
        return { real, negative, threshold: Math.max(6, real.tileCount * 0.07) };
    }, { data: terrainBuffer.toString("base64") });
}
