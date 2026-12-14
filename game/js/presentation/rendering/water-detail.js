// Far-water detail policy. A moving ripple is a close-reading mark. Divide the
// backing zoom by the render scale so the rule is the same on desktop DPR 1
// and on a DPR 2 phone. Coast reefs, sandbanks and ice are ecology, not a
// repeated tile stamp, so they do not use this gate.
export const FAR_WATER_DETAIL_CSS_ZOOM = 1.6;
// Coastal wildlife is baked into the terrain cache. Use the drawn tile size
// instead of the build-time zoom: it is the same at rest on desktop DPR 1 and
// on a DPR 2 phone regardless of bake timing.
export const CLOSE_WATER_CELL_PX = 140;

export function waterDetailVisibleForCell(cellPx) {
    return Number(cellPx) >= CLOSE_WATER_CELL_PX;
}

export function waterDetailVisibleAt(zoom, renderScale) {
    const cssZoom = Number(zoom) / Math.max(1, Number(renderScale) || 1);
    return Number.isFinite(cssZoom) && cssZoom >= FAR_WATER_DETAIL_CSS_ZOOM;
}
