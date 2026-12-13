// Named budget owner for the weak-pan detail copy.
//
// The old detail raster is hidden from the compositor while the camera moves.
// In the legacy core there is no frontier underlay, so the main canvas would
// otherwise show empty ground. This copy fills that gap. Scaling a quarter-size
// raster on every frame cost 70-120 ms on the software profile; scaling it
// again for every key step still cost 20-40 ms. The owner therefore builds a
// padded copy once per 320 px of camera travel and blits the same pixels 1:1.
//
// The budget is a hard rebuild cap. If it is exhausted the caller falls back to
// the existing drawDetailLayerGaps pass instead of paying an unbounded cost.

const MARGIN_PX = 160;
const MAX_REBUILDS = 120;
const MAX_TOTAL_BUILD_MS = 600;

let buffer = null;
let bufferCtx = null;
let anchorX = null;
let anchorY = null;
let rebuilds = 0;
let paintedFrames = 0;
let totalBuildMs = 0;
let buildMsMax = 0;
let generation = null;

export function panDetailBudgetStats() {
    return {
        rebuilds, paintedFrames, totalBuildMs: Math.round(totalBuildMs * 10) / 10,
        buildMsMax: Math.round(buildMsMax * 10) / 10,
        maxRebuilds: MAX_REBUILDS, maxTotalBuildMs: MAX_TOTAL_BUILD_MS,
    };
}

export function paintPanDetailWithinBudget(target, canvas, copy, rect, sourceGeneration = null) {
    if (!target || !canvas || !copy) return false;
    if (!copy.width || !copy.height || !canvas.width || !canvas.height) return false;
    if (rect.width < 8 || rect.height < 8) return false;
    if (Math.abs(rect.width) > 4000 || Math.abs(rect.height) > 4000) return false;
    if (sourceGeneration !== generation) {
        generation = sourceGeneration;
        rebuilds = 0;
        totalBuildMs = 0;
        buildMsMax = 0;
        anchorX = null;
        anchorY = null;
    }
    if (rebuilds >= MAX_REBUILDS || totalBuildMs >= MAX_TOTAL_BUILD_MS) return false;
    const width = Math.ceil(canvas.width) + MARGIN_PX * 2;
    const height = Math.ceil(canvas.height) + MARGIN_PX * 2;
    if (!buffer) {
        buffer = document.createElement("canvas");
        bufferCtx = null;
    }
    if (buffer.width !== width || buffer.height !== height) {
        buffer.width = width;
        buffer.height = height;
        bufferCtx = null;
        anchorX = null;
        anchorY = null;
    }
    if (!buffer.width || !buffer.height) return false;
    if (!bufferCtx) bufferCtx = buffer.getContext("2d");
    if (!bufferCtx) return false;
    const dx = anchorX === null ? Infinity : rect.x - anchorX;
    const dy = anchorY === null ? Infinity : rect.y - anchorY;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)
        || Math.abs(dx) > MARGIN_PX || Math.abs(dy) > MARGIN_PX) {
        const buildStarted = performance.now();
        rebuilds += 1;
        bufferCtx.clearRect(0, 0, width, height);
        bufferCtx.imageSmoothingEnabled = true;
        bufferCtx.drawImage(copy, 0, 0, copy.width, copy.height,
            MARGIN_PX + rect.x, MARGIN_PX + rect.y, rect.width, rect.height);
        anchorX = rect.x;
        anchorY = rect.y;
        const buildMs = performance.now() - buildStarted;
        totalBuildMs += buildMs;
        buildMsMax = Math.max(buildMsMax, buildMs);
    }
    // Blit only the part of the padded buffer that lands on the canvas. The
    // old full-buffer draw made the software rasteriser touch the 160 px
    // margin on every pan frame even though it was clipped away.
    const drawX = -MARGIN_PX + (rect.x - anchorX);
    const drawY = -MARGIN_PX + (rect.y - anchorY);
    const sx = Math.max(0, Math.floor(-drawX));
    const sy = Math.max(0, Math.floor(-drawY));
    const sw = Math.min(buffer.width - sx, Math.ceil(canvas.width - Math.max(0, drawX)));
    const sh = Math.min(buffer.height - sy, Math.ceil(canvas.height - Math.max(0, drawY)));
    if (sw <= 0 || sh <= 0) return false;
    target.drawImage(buffer, sx, sy, sw, sh, drawX + sx, drawY + sy, sw, sh);
    paintedFrames += 1;
    return true;
}
