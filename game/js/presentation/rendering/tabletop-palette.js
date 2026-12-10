// ═══════════════════════════════════════════════════════════════
//  TABLETOP ATLAS PALETTE — inked paper, watercolour and roof ink
//  Shared by the finish plate, roads, fields and unit tokens so the
//  hand-drawn map reads as one sheet rather than five overlays.
// ═══════════════════════════════════════════════════════════════

import { state } from '../../core/state.js';

export const TABLETOP = Object.freeze({
    paper: "#f0e2c4",
    paperDeep: "#ddc79e",
    paperShade: "#c7ad80",
    ink: "#3c3122",
    inkSoft: "rgba(60, 49, 34, 0.55)",
    inkFaint: "rgba(60, 49, 34, 0.28)",
    coastInk: "#4a4130",
    water: "#a9c1bb",
    waterInk: "#557170",
    forest: "#6f8755",
    highland: "#8a7657",
    field: "#c9a95e",
    fieldInk: "#5c4a2c",
    roadDirt: "#d8bb8c",
    roadGravel: "#d2c3a4",
    roadStone: "#bab09a",
    roadEdge: "#5b4932",
    roofInk: "#5a382b",
});

// Presentation-only switch. The setting is persisted with the rest of the
// player's options; an absent value means on, so a new realm opens on the
// atlas sheet while an existing player can switch back in one click.
export function tabletopEnabled() {
    return state.settings?.tabletopFinish !== false;
}
