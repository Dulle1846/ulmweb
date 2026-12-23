// Prompt 7 — visible discoveries on the frontier map.
//
// Draws small, readable markers for known wonders, human traces and settlements.
// The pass is bounded by the persistent site ledger (at most 768 entries) and
// culls to the viewport before any canvas work. It never draws under unknown
// or far-known fog: a discovery must be found on the ground or by a scout.
import { state } from "../../core/state.js";
import { CELL } from "../../core/config.js";
import { explorationFogTierAt } from "../../systems/exploration.js";
import { frontierInLegacy } from "../../world/frontier.js";

const TAU = Math.PI * 2;
const KIND_STYLE = {
    wonder: { fill: "#e4bd72", stroke: "#3a2c12", label: "WONDER" },
    trace: { fill: "#c9c4b4", stroke: "#2d2c28", label: "TRACE" },
    settlement: { fill: "#e6dcc3", stroke: "#2b2418", label: "SETTLEMENT" }
};

function drawDiamond(ctx, x, y, r) {
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r, y);
    ctx.closePath();
}

function drawMarkerGlyph(ctx, site, x, y, r) {
    const style = KIND_STYLE[site.kind] || KIND_STYLE.trace;
    ctx.lineWidth = Math.max(1, r * 0.22);
    ctx.strokeStyle = style.stroke;
    ctx.fillStyle = style.fill;
    if (site.kind === "wonder") {
        drawDiamond(ctx, x, y, r * 1.25);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, r * 0.36, 0, TAU);
        ctx.fillStyle = style.stroke;
        ctx.fill();
    } else if (site.kind === "settlement") {
        // A small roofed house reads as a place people live.
        ctx.beginPath();
        ctx.moveTo(x, y - r * 1.15);
        ctx.lineTo(x + r * 1.05, y - r * 0.15);
        ctx.lineTo(x + r * 0.72, y - r * 0.15);
        ctx.lineTo(x + r * 0.72, y + r * 0.9);
        ctx.lineTo(x - r * 0.72, y + r * 0.9);
        ctx.lineTo(x - r * 0.72, y - r * 0.15);
        ctx.lineTo(x - r * 1.05, y - r * 0.15);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    } else {
        // A weathered standing stone for human traces.
        ctx.beginPath();
        ctx.moveTo(x - r * 0.6, y + r);
        ctx.lineTo(x - r * 0.42, y - r * 0.7);
        ctx.lineTo(x + r * 0.1, y - r * 1.05);
        ctx.lineTo(x + r * 0.62, y - r * 0.35);
        ctx.lineTo(x + r * 0.72, y + r);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }
    if (site.resolved) {
        // Resolved sites keep a darker inner ring so the player sees at a glance
        // what has already yielded its story, reward and unlock.
        ctx.beginPath();
        ctx.arc(x, y, r * 1.7, 0, TAU);
        ctx.strokeStyle = "rgba(20, 18, 12, 0.55)";
        ctx.lineWidth = 1.2;
        ctx.stroke();
    } else {
        ctx.beginPath();
        ctx.arc(x, y, r * 1.75, 0, TAU);
        ctx.strokeStyle = "rgba(244, 228, 184, 0.55)";
        ctx.lineWidth = 1;
        ctx.stroke();
    }
}

export function drawWorldContentMarkers(ctx, zoom, cam, canvas) {
    const ex = state.exploration;
    if (!ex || !ex.sites || !state.frontier?.enabled) return 0;
    const cellPx = CELL * Number(zoom);
    // Far overview zoom packs dozens of markers into a few pixels; skipping
    // them there keeps the low-end frame budget while normal play zoom shows
    // every discovery clearly.
    // Marker cutoff: below 24 px per cell the draw pass returns 0 markers.
    if (!(cellPx >= 24) || !ctx) return 0;
    const viewW = Number(canvas?.width) || 1;
    const viewH = Number(canvas?.height) || 1;
    const camX = Number(cam?.x) || 0;
    const camY = Number(cam?.y) || 0;
    const marginTiles = 2;
    const left = camX / cellPx - marginTiles;
    const top = camY / cellPx - marginTiles;
    const right = (camX + viewW) / cellPx + marginTiles;
    const bottom = (camY + viewH) / cellPx + marginTiles;
    const showLabels = cellPx >= 40 && state.mapPanning !== true;
    const maxLabels = 5;
    let drawn = 0;
    ctx.save();
    ctx.textBaseline = "middle";
    ctx.font = "600 11px system-ui, sans-serif";
    for (const site of Object.values(ex.sites)) {
        if (!site.known) continue;
        if (site.x < left || site.x > right || site.y < top || site.y > bottom) continue;
        if (frontierInLegacy(site.x, site.y)) continue;
        const tier = explorationFogTierAt(site.x, site.y, { visible: true });
        if (tier === "unknown" || tier === "farKnown") continue;
        const sx = (site.x + 0.5) * cellPx - camX;
        const sy = (site.y + 0.5) * cellPx - camY;
        const inView = tier === "visible";
        const radius = Math.max(4.2, Math.min(7.5, cellPx * 0.24));
        ctx.globalAlpha = site.resolved ? 0.68 : inView ? 1 : 0.86;
        drawMarkerGlyph(ctx, site, sx, sy, radius);
        drawn++;
        if (showLabels && drawn <= maxLabels) {
            const style = KIND_STYLE[site.kind] || KIND_STYLE.trace;
            const name = String(site.name || site.label || "");
            const text = name.length > 26 ? name.slice(0, 25) + "…" : name;
            const width = ctx.measureText(text).width;
            const lx = sx + radius + 6;
            const ly = sy;
            ctx.globalAlpha = inView ? 0.94 : 0.78;
            ctx.fillStyle = "rgba(14, 16, 12, 0.72)";
            ctx.fillRect(lx - 4, ly - 8, width + 8, 16);
            ctx.strokeStyle = site.resolved ? "rgba(160, 150, 120, 0.45)" : "rgba(228, 189, 114, 0.62)";
            ctx.lineWidth = 1;
            ctx.strokeRect(lx - 4, ly - 8, width + 8, 16);
            ctx.fillStyle = style.fill;
            ctx.fillText(text, lx, ly + 0.5);
        }
    }
    ctx.restore();
    return drawn;
}
