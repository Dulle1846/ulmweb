import { state } from "../core/state.js";

// One definition for the low-end moving view. The shipped weak profile is a
// reduced render scale; the same camera move on a full-resolution desktop keeps
// the richer passes. Keeping this in one place stops the renderer, terrain and
// world layers from drifting into different definitions of "weak pan".
export function isWeakPan() {
    // Follow the backing store that is actually on screen. The low-end render
    // setting (for example 70%) also raises the phone raster to full DPR 2
    // when the camera rests; hiding the sharp DOM layer for that full-density
    // moving view replaced textured ground with the blurry pan copy and broke
    // the phone terrain/building lock. A reduced moving backing store keeps
    // the cheap weak-pan path. Only the sharp ground layer follows this rule.
    return state.mapPanning === true && (Number(state.renderScale) || 1) < 0.85;
}

// Low-end pan thrift is separate from the sharp ground layer. On the shipped
// 70% phone preset the moving raster is full DPR 2, so the sharp DOM layer must
// stay visible. The simulation hold, minimap/audio cadence and detail-pass
// skips still protect low-end frames while that sharp layer moves.
export function isLowEndPan() {
    return state.mapPanning === true && isLowEndRenderProfile();
}

// A reduced-density live frame is still a movement or settle frame on the
// low-end preset: zoom steps, panel opens and the frames between pan-end and
// the promoted rest raster draw from the same low-resolution backing. Building
// detail reduction follows that raster instead of the pan flag so a zoom or
// panel frame does not pay full district-art cost at 4x CPU. Settled reading
// frames (restSharp) keep the full district plan and the sharp proofs are
// captured there.
export function isLowEndThriftView() {
    return isLowEndRenderProfile() && state.restSharp !== true;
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
