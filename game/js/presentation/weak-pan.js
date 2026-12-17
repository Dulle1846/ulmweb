import { state } from "../core/state.js";

// One definition for the low-end moving view. The shipped weak profile is a
// reduced render scale; the same camera move on a full-resolution desktop keeps
// the richer passes. Keeping this in one place stops the renderer, terrain and
// world layers from drifting into different definitions of "weak pan".
export function isWeakPan() {
    return state.mapPanning === true && (Number(state.renderScale) || 1) < 0.85;
}

// The shipped low-end presentation profile. A reduced backing scale (70% or
// less) or the player's Performance mode opts out of full-screen atmosphere
// passes that force a software compositor to blend the whole frame.
export function isLowEndRenderProfile() {
    const settingScale = Number(state.settings?.renderScale);
    return state.settings?.forestPerformance === true
        || (Number.isFinite(settingScale) && settingScale > 0 && settingScale < 0.85)
        || (Number(state.renderScale) || 1) < 0.85;
}
