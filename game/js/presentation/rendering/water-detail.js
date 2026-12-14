// Far-water detail policy. A glint, a surf arc and a moving ripple are all
// close-reading marks. Divide the backing zoom by the render scale so the rule
// is the same on desktop DPR 1 and on a DPR 2 phone.
export const FAR_WATER_DETAIL_CSS_ZOOM = 1.6;

export function waterDetailVisibleAt(zoom, renderScale) {
    const cssZoom = Number(zoom) / Math.max(1, Number(renderScale) || 1);
    return Number.isFinite(cssZoom) && cssZoom >= FAR_WATER_DETAIL_CSS_ZOOM;
}
