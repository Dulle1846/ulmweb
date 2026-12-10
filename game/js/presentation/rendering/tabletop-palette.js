// ═══════════════════════════════════════════════════════════════
//  TABLETOP ATLAS PALETTE — inked paper, watercolour and roof ink
//  Shared by the finish plate, roads, fields and unit tokens so the
//  hand-drawn map reads as one sheet rather than five overlays.
// ═══════════════════════════════════════════════════════════════

import { state } from '../../core/state.js';

export const TABLETOP = Object.freeze({
    paper: "#f0e2c4",
    ink: "#3c3122",
    inkSoft: "rgba(60, 49, 34, 0.55)",
    inkFaint: "rgba(60, 49, 34, 0.28)",
    roadDirt: "#d8bb8c",
    roadGravel: "#d2c3a4",
    roadStone: "#bab09a",
    roadEdge: "#5b4932",
    roofInk: "#5a382b",
    // The cached contour plate is the one place that mixes parchment, sea,
    // contour ink, hatch ink and coast ink per pixel. Keep those tones here so
    // the shared palette, not a second literal table, owns the sheet.
    plate: Object.freeze({
        land: Object.freeze([232, 216, 181]),
        sea: Object.freeze([172, 194, 188]),
        contour: Object.freeze([94, 78, 55]),
        hatch: Object.freeze([108, 88, 61]),
        coastLand: Object.freeze([58, 48, 34]),
        coastSea: Object.freeze([52, 58, 55]),
        wave: Object.freeze([96, 122, 121]),
        landAlpha: 156,
        seaAlpha: 148,
        contourAlpha: 208,
        hatchAlpha: 58,
        coastAlpha: 238,
        waveAlpha: 104,
    }),
});

// Presentation-only switch. The setting is persisted with the rest of the
// player's options; an absent value means on, so a new realm opens on the
// atlas sheet while an existing player can switch back in one click.
export function tabletopEnabled() {
    return state.settings?.tabletopFinish !== false;
}
