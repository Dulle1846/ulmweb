// Far-water detail policy. A glint, a surf arc and a moving ripple are all
// close-reading marks. Divide the backing zoom by the render scale so the rule
// is the same on desktop DPR 1 and on a DPR 2 phone.
export const FAR_WATER_DETAIL_CSS_ZOOM = 1.6;
// The baked terrain cache keeps the zoom and render scale it was built with.
// For marks baked into that cache, use the drawn tile size instead: it is the
// same at rest on desktop DPR 1 and on a DPR 2 phone regardless of bake timing.
export const CLOSE_WATER_CELL_PX = 140;

export function waterDetailVisibleForCell(cellPx) {
    return Number(cellPx) >= CLOSE_WATER_CELL_PX;
}

export function waterDetailVisibleAt(zoom, renderScale) {
    const cssZoom = Number(zoom) / Math.max(1, Number(renderScale) || 1);
    return Number.isFinite(cssZoom) && cssZoom >= FAR_WATER_DETAIL_CSS_ZOOM;
}
