// Pure, shared rules for the entity detail handoff.
//
// The renderer and the camera must agree about the same windows. The renderer
// blends two tiers inside them; the camera paces a fast preset change so it
// cannot jump over a window in one frame. Keeping the boundaries here means a
// future threshold change cannot silently desynchronise the two.

import {
    ZOOM_THRESHOLD_DISTRICTS, ZOOM_THRESHOLD_ROOFTOPS, ZOOM_THRESHOLD_INTERIORS,
} from './config.js';

export const ENTITY_LOD_BOUNDARIES = Object.freeze([
    { zoom: ZOOM_THRESHOLD_DISTRICTS, lower: 1, upper: 2 },
    { zoom: ZOOM_THRESHOLD_ROOFTOPS, lower: 2, upper: 3 },
    { zoom: ZOOM_THRESHOLD_INTERIORS, lower: 3, upper: 4 },
]);

// A symmetric fraction of the threshold. The five normal presets sit outside
// every band, so a resting player never pays a second draw.
export const ENTITY_LOD_WINDOW_FRACTION = 0.06;
export const ENTITY_LOD_SCALE = 0.035;
// Eight gates keep the largest smoothstep weight step below 0.2. A paced fast
// preset change therefore spends at least seven presented frames inside each
// window, even if the raw interpolation would cross it in one frame.
export const ENTITY_LOD_GATES = 8;

export function entityLodWindow(boundary) {
    const half = boundary.zoom * ENTITY_LOD_WINDOW_FRACTION;
    return { start: boundary.zoom - half, end: boundary.zoom + half };
}

export function entityLodAt(effectiveZoom, out) {
    out.active = false;
    out.lower = 0;
    out.upper = 0;
    out.weight = 0;
    if (!(effectiveZoom > 0)) return out;
    for (let index = 0; index < ENTITY_LOD_BOUNDARIES.length; index++) {
        const boundary = ENTITY_LOD_BOUNDARIES[index];
        const { start, end } = entityLodWindow(boundary);
        if (effectiveZoom <= start || effectiveZoom >= end) continue;
        const t = (effectiveZoom - start) / (end - start);
        out.active = true;
        out.lower = boundary.lower;
        out.upper = boundary.upper;
        // Cubic smoothstep, the same easing the daylight ramp uses.
        out.weight = t * t * (3 - 2 * t);
        return out;
    }
    return out;
}

// The camera's fallback. If the raw exponential step would pass a window gate,
// stop on the gate instead. Gates run in the direction of travel, and a gate
// beyond the requested target is never used, so pacing can never overshoot.
export function paceEntityLodZoom(current, next, target, renderScale = 1) {
    // The resting camera is the overwhelming majority of frames. Avoid the
    // validation and boundary walk entirely when interpolation has settled.
    if (next === target) return next;
    if (![current, next, target, renderScale].every(Number.isFinite)
        || current <= 0 || next <= 0 || target <= 0 || renderScale <= 0) {
        return next;
    }
    if (next === target) return next;
    const scale = renderScale;
    const direction = next > current ? 1 : -1;
    let paced = next;
    for (let index = 0; index < ENTITY_LOD_BOUNDARIES.length; index++) {
        const boundary = ENTITY_LOD_BOUNDARIES[index];
        const { start, end } = entityLodWindow(boundary);
        const windowStart = start * scale;
        const windowEnd = end * scale;
        const width = windowEnd - windowStart;
        if (width <= 0) continue;
        if (direction > 0) {
            if (current >= windowEnd || paced <= current) continue;
            for (let gate = 1; gate <= ENTITY_LOD_GATES; gate++) {
                const at = windowStart + width * (gate / ENTITY_LOD_GATES);
                if (at <= current + width * 1e-4) continue;
                if (at >= Math.min(target, next) - width * 1e-4) break;
                if (paced > at) {
                    paced = at;
                    break;
                }
            }
        } else {
            if (current <= windowStart || paced >= current) continue;
            for (let gate = ENTITY_LOD_GATES - 1; gate >= 0; gate--) {
                const at = windowStart + width * (gate / ENTITY_LOD_GATES);
                if (at >= current - width * 1e-4) continue;
                if (at <= Math.max(target, next) + width * 1e-4) break;
                if (paced < at) {
                    paced = at;
                    break;
                }
            }
        }
    }
    return paced;
}
