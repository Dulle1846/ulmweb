import { state } from "../core/state.js";

// One definition for the low-end moving view. The shipped weak profile is a
// reduced render scale; the same camera move on a full-resolution desktop keeps
// the richer passes. Keeping this in one place stops the renderer, terrain and
// world layers from drifting into different definitions of "weak pan".
export function isWeakPan() {
    return state.mapPanning === true && (Number(state.renderScale) || 1) < 0.85;
}
