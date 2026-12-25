// Prompt 7 — visible discoveries on the frontier map.
//
// Draws small, readable markers for known wonders, human traces and settlements.
// Every site type has its own pictogram so a waterfall, a standing stone and a
// fishing village never read as the same icon. The pass is bounded by the
// persistent site ledger (at most 768 entries) and culls to the viewport before
// any canvas work. It never draws under unknown fog: a discovery must be found
// on the ground or by a scout, and its marker follows the real fog tier.
import { state } from "../../core/state.js";
import { CELL } from "../../core/config.js";
import { explorationFogTierAt } from "../../systems/exploration.js";
import { frontierInLegacy } from "../../world/frontier.js";

const TAU = Math.PI * 2;
// Fill colours separate the three kinds at a glance: gold wonder, cool stone
// trace, warm cream settlement. Each kind keeps a dark outline for contrast.
const KIND_STYLE = {
    wonder: { fill: "#e4bd72", stroke: "#33260f", label: "WONDER" },
    trace: { fill: "#b7c1c5", stroke: "#1f2426", label: "TRACE" },
    settlement: { fill: "#f3e2bd", stroke: "#2b2418", label: "SETTLEMENT" }
};

function fillPoly(ctx, style, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.stroke();
}

function fillBox(ctx, style, x, y, w, h) {
    ctx.fillStyle = style.fill;
    ctx.strokeStyle = style.stroke;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
}

function fillDot(ctx, style, x, y, rad) {
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.stroke();
}

function darkDot(ctx, style, x, y, rad) {
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, TAU);
    ctx.fillStyle = style.stroke;
    ctx.fill();
}

function line(ctx, style, width, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = width;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.lineCap = "butt";
    ctx.lineWidth = width * 0.6;
}

// One painter per site type. Coordinates are relative to the marker centre in
// units of the marker radius r, so every pictogram scales with zoom.
const GLYPHS = {
    // ------------------------------------------------------------- wonders
    "great-waterfall": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 1.05, y - r * 1.0, r * 2.1, r * 0.5);
        for (const dx of [-0.55, 0, 0.55]) line(ctx, s, r * 0.26, [[x + dx * r, y - r * 0.45], [x + dx * r, y + r * 0.95]]);
        fillDot(ctx, s, x, y + r * 0.98, r * 0.2);
    },
    "monumental-massif": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x + r * 0.05, y - r * 1.1], [x + r * 1.1, y + r * 0.95], [x - r * 0.5, y + r * 0.95]]);
        fillPoly(ctx, s, [[x - r * 0.25, y - r * 0.45], [x + r * 0.05, y - r * 1.1], [x + r * 0.34, y - r * 0.45]]);
        ctx.fillStyle = "#fbf4e0";
        ctx.fill();
    },
    "wondrous-lake": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.ellipse(x, y + r * 0.15, r * 1.05, r * 0.7, 0, 0, TAU);
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        for (const dy of [-0.12, 0.32]) line(ctx, s, r * 0.16, [[x - r * 0.55, y + r * dy], [x - r * 0.18, y + r * (dy - 0.14)], [x + r * 0.18, y + r * dy], [x + r * 0.55, y + r * (dy - 0.14)]]);
    },
    "vast-cave-system": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.arc(x, y + r * 0.85, r * 1.05, Math.PI, TAU);
        ctx.closePath();
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y + r * 0.85, r * 0.42, Math.PI, TAU);
        ctx.closePath();
        ctx.fillStyle = s.stroke;
        ctx.fill();
    },
    "primordial-grove": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 0.16, y + r * 0.2, r * 0.32, r * 0.75);
        fillPoly(ctx, s, [[x - r * 1.0, y], [x - r * 0.5, y - r * 0.55], [x - r * 0.6, y - r * 0.58], [x, y - r * 1.12], [x + r * 0.6, y - r * 0.58], [x + r * 0.5, y - r * 0.55], [x + r * 1.0, y]]);
    },
    "hidden-valley": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.moveTo(x - r * 1.1, y + r * 0.9);
        ctx.quadraticCurveTo(x - r * 0.85, y - r * 0.95, x - r * 0.08, y + r * 0.9);
        ctx.closePath();
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(x + r * 1.1, y + r * 0.9);
        ctx.quadraticCurveTo(x + r * 0.85, y - r * 0.95, x + r * 0.08, y + r * 0.9);
        ctx.closePath();
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.stroke();
        darkDot(ctx, s, x, y - r * 0.5, r * 0.22);
    },
    "stone-arch": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 1.05, y - r * 1.05, r * 2.1, r * 0.55);
        fillBox(ctx, s, x - r * 0.95, y - r * 0.5, r * 0.5, r * 1.45);
        fillBox(ctx, s, x + r * 0.45, y - r * 0.5, r * 0.5, r * 1.45);
    },
    "crystal-formation": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.6, y - r * 0.35], [x - r * 0.25, y + r * 0.35], [x - r * 0.5, y + r * 0.95], [x - r * 0.95, y + r * 0.35]]);
        fillPoly(ctx, s, [[x + r * 0.6, y - r * 0.35], [x + r * 0.95, y + r * 0.35], [x + r * 0.5, y + r * 0.95], [x + r * 0.25, y + r * 0.35]]);
        fillPoly(ctx, s, [[x, y - r * 1.15], [x + r * 0.42, y + r * 0.1], [x, y + r * 0.95], [x - r * 0.42, y + r * 0.1]]);
    },
    "hot-springs": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.ellipse(x, y + r * 0.6, r * 0.95, r * 0.4, 0, 0, TAU);
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        for (const dx of [-0.35, 0.35]) {
            ctx.beginPath();
            ctx.moveTo(x + dx * r, y + r * 0.05);
            ctx.quadraticCurveTo(x + (dx - 0.35) * r, y - r * 0.35, x + dx * r, y - r * 0.6);
            ctx.quadraticCurveTo(x + (dx + 0.35) * r, y - r * 0.85, x + dx * r, y - r * 1.05);
            ctx.strokeStyle = s.stroke;
            ctx.lineWidth = r * 0.18;
            ctx.lineCap = "round";
            ctx.stroke();
        }
        ctx.lineCap = "butt";
    },
    "geothermal-field": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.7, y + r * 0.95], [x - r * 0.3, y + r * 0.05], [x + r * 0.3, y + r * 0.05], [x + r * 0.7, y + r * 0.95]]);
        fillDot(ctx, s, x, y - r * 0.42, r * 0.26);
        fillDot(ctx, s, x - r * 0.48, y - r * 0.82, r * 0.17);
        fillDot(ctx, s, x + r * 0.42, y - r * 0.88, r * 0.19);
    },
    "wonder-archipelago": (ctx, x, y, r, s) => {
        line(ctx, s, r * 0.2, [[x - r * 1.05, y + r * 0.7], [x - r * 0.95, y + r * 0.55], [x - r * 0.82, y + r * 0.72], [x - r * 0.68, y + r * 0.56], [x - r * 0.52, y + r * 0.72], [x - r * 0.35, y + r * 0.56], [x - r * 0.18, y + r * 0.72], [x, y + r * 0.56], [x + r * 0.2, y + r * 0.72], [x + r * 0.42, y + r * 0.56], [x + r * 0.62, y + r * 0.72], [x + r * 0.82, y + r * 0.56], [x + r * 1.0, y + r * 0.72]]);
        for (const [dx, rad] of [[-0.62, 0.42], [0.08, 0.62], [0.72, 0.32]]) {
            ctx.beginPath();
            ctx.arc(x + dx * r, y + r * 0.55, r * rad, Math.PI, TAU);
            ctx.closePath();
            ctx.fillStyle = s.fill;
            ctx.fill();
            ctx.strokeStyle = s.stroke;
            ctx.lineWidth = r * 0.2;
            ctx.stroke();
        }
    },
    "volcano-crater": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.05, y + r * 0.95], [x - r * 0.35, y - r * 0.7], [x + r * 0.35, y - r * 0.7], [x + r * 1.05, y + r * 0.95]]);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.28, y - r * 0.88, r * 0.56, r * 0.24);
        darkDot(ctx, s, x - r * 0.38, y - r * 1.12, r * 0.15);
        darkDot(ctx, s, x + r * 0.32, y - r * 1.16, r * 0.12);
    },
    "river-delta": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.16, y - r * 0.95], [x - r * 0.9, y + r * 0.9], [x + r * 0.9, y + r * 0.9], [x + r * 0.16, y - r * 0.95]]);
        line(ctx, s, r * 0.18, [[x, y - r * 0.85], [x, y + r * 0.75]]);
        line(ctx, s, r * 0.18, [[x - r * 0.05, y - r * 0.4], [x - r * 0.62, y + r * 0.75]]);
        line(ctx, s, r * 0.18, [[x + r * 0.05, y - r * 0.4], [x + r * 0.62, y + r * 0.75]]);
    },
    "mysterious-moor": (ctx, x, y, r, s) => {
        for (const [dy, flip] of [[-0.55, 1], [0, -1], [0.55, 1]]) {
            ctx.beginPath();
            ctx.moveTo(x - r * 0.95, y + r * dy);
            ctx.quadraticCurveTo(x - r * 0.45, y + r * (dy - 0.32 * flip), x, y + r * dy);
            ctx.quadraticCurveTo(x + r * 0.45, y + r * (dy + 0.32 * flip), x + r * 0.95, y + r * dy);
            ctx.strokeStyle = s.stroke;
            ctx.lineWidth = r * 0.22;
            ctx.lineCap = "round";
            ctx.stroke();
        }
        ctx.lineCap = "butt";
        fillDot(ctx, s, x + r * 0.72, y - r * 0.88, r * 0.16);
    },
    "rare-resource-region": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x, y - r * 1.05], [x - r * 0.85, y - r * 0.35], [x - r * 0.55, y + r * 0.8], [x + r * 0.55, y + r * 0.8], [x + r * 0.85, y - r * 0.35]]);
        line(ctx, s, r * 0.16, [[x - r * 0.82, y - r * 0.35], [x + r * 0.82, y - r * 0.35]]);
        line(ctx, s, r * 0.16, [[x - r * 0.35, y - r * 0.35], [x, y + r * 0.76]]);
        line(ctx, s, r * 0.16, [[x + r * 0.35, y - r * 0.35], [x, y + r * 0.76]]);
    },
    "wildlife-habitat": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.ellipse(x, y + r * 0.34, r * 0.56, r * 0.46, 0, 0, TAU);
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        fillDot(ctx, s, x - r * 0.66, y - r * 0.22, r * 0.23);
        fillDot(ctx, s, x - r * 0.24, y - r * 0.7, r * 0.24);
        fillDot(ctx, s, x + r * 0.24, y - r * 0.7, r * 0.24);
        fillDot(ctx, s, x + r * 0.66, y - r * 0.22, r * 0.23);
    },

    // ----------------------------------------------------- human traces
    "abandoned-village": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.02, y + r * 0.9], [x - r * 1.02, y - r * 0.05], [x - r * 0.58, y - r * 0.6], [x - r * 0.14, y - r * 0.05], [x - r * 0.14, y + r * 0.9]]);
        fillPoly(ctx, s, [[x + r * 0.14, y + r * 0.9], [x + r * 0.14, y - r * 0.05], [x + r * 0.4, y - r * 0.34], [x + r * 0.56, y + r * 0.02], [x + r * 0.86, y - r * 0.18], [x + r * 0.86, y + r * 0.9]]);
    },
    "castle-ruin": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.88, y + r * 0.95], [x - r * 0.88, y - r * 0.55], [x - r * 0.55, y - r * 0.55], [x - r * 0.55, y - r * 0.95], [x - r * 0.24, y - r * 0.95], [x - r * 0.24, y - r * 0.55], [x + r * 0.04, y - r * 0.55], [x + r * 0.04, y - r * 0.2], [x + r * 0.46, y - r * 0.2], [x + r * 0.46, y + r * 0.02], [x + r * 0.88, y + r * 0.02], [x + r * 0.88, y + r * 0.95]]);
        ctx.beginPath();
        ctx.arc(x - r * 0.42, y + r * 0.95, r * 0.24, Math.PI, TAU);
        ctx.closePath();
        ctx.fillStyle = s.stroke;
        ctx.fill();
    },
    "fortress": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.02, y + r * 0.95], [x - r * 1.02, y - r * 0.35], [x - r * 0.68, y - r * 0.35], [x - r * 0.68, y - r * 0.82], [x - r * 0.36, y - r * 0.82], [x - r * 0.36, y - r * 0.35], [x + r * 0.36, y - r * 0.35], [x + r * 0.36, y - r * 0.82], [x + r * 0.68, y - r * 0.82], [x + r * 0.68, y - r * 0.35], [x + r * 1.02, y - r * 0.35], [x + r * 1.02, y + r * 0.95]]);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.24, y + r * 0.28, r * 0.48, r * 0.67);
    },
    "watchtower": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.66, y - r * 0.28], [x, y - r * 1.1], [x + r * 0.66, y - r * 0.28]]);
        fillBox(ctx, s, x - r * 0.4, y - r * 0.28, r * 0.8, r * 1.23);
        darkDot(ctx, s, x, y - r * 0.62, r * 0.14);
    },
    "trading-post": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 0.62, y - r * 0.75, r * 0.26, r * 1.7);
        fillPoly(ctx, s, [[x - r * 0.36, y - r * 0.72], [x + r * 1.0, y - r * 0.72], [x + r * 1.0, y - r * 0.02], [x - r * 0.36, y - r * 0.02]]);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.72, y + r * 0.78, r * 0.9, r * 0.2);
    },
    "forgotten-mine": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.0, y + r * 0.9], [x - r * 0.72, y - r * 0.5], [x + r * 0.72, y - r * 0.5], [x + r * 1.0, y + r * 0.9]]);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.34, y - r * 0.05, r * 0.68, r * 0.95);
        ctx.fillStyle = s.fill;
        ctx.fillRect(x - r * 0.5, y - r * 0.5, r * 0.16, r * 1.4);
        ctx.fillRect(x + r * 0.34, y - r * 0.5, r * 0.16, r * 1.4);
        ctx.fillRect(x - r * 0.5, y - r * 0.5, r * 1.0, r * 0.16);
    },
    "abandoned-quarry": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 1.02, y + r * 0.42, r * 2.04, r * 0.52);
        fillBox(ctx, s, x - r * 0.74, y - r * 0.08, r * 1.48, r * 0.5);
        fillBox(ctx, s, x - r * 0.44, y - r * 0.58, r * 0.88, r * 0.5);
    },
    "old-kingdom-ruins": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 0.95, y - r * 0.05, r * 0.38, r * 0.86);
        fillBox(ctx, s, x - r * 0.19, y - r * 0.85, r * 0.38, r * 1.66);
        fillBox(ctx, s, x + r * 0.57, y - r * 0.42, r * 0.38, r * 1.23);
        fillPoly(ctx, s, [[x - r * 0.19, y - r * 0.85], [x + r * 0.19, y - r * 0.62], [x + r * 0.19, y - r * 1.05]]);
        fillBox(ctx, s, x - r * 1.02, y + r * 0.81, r * 2.04, r * 0.24);
    },
    "old-road": (ctx, x, y, r, s) => {
        line(ctx, s, r * 0.2, [[x - r * 0.98, y + r * 0.95], [x - r * 0.3, y - r * 0.95]]);
        line(ctx, s, r * 0.2, [[x + r * 0.98, y + r * 0.95], [x + r * 0.3, y - r * 0.95]]);
        line(ctx, s, r * 0.16, [[x, y + r * 0.7], [x, y + r * 0.35]]);
        line(ctx, s, r * 0.16, [[x, y + r * 0.05], [x, y - r * 0.3]]);
        line(ctx, s, r * 0.16, [[x, y - r * 0.6], [x, y - r * 0.85]]);
    },
    "ruined-bridge": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 1.05, y - r * 0.5, r * 0.82, r * 0.34);
        fillBox(ctx, s, x + r * 0.3, y - r * 0.5, r * 0.75, r * 0.34);
        ctx.beginPath();
        ctx.arc(x, y + r * 0.95, r * 0.72, Math.PI * 1.12, Math.PI * 1.88);
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = r * 0.22;
        ctx.stroke();
        fillBox(ctx, s, x - r * 0.95, y - r * 0.16, r * 0.32, r * 1.11);
        fillBox(ctx, s, x + r * 0.63, y - r * 0.16, r * 0.32, r * 1.11);
    },
    "pilgrimage-site": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 0.66, y - r * 1.0, r * 0.2, r * 1.95);
        fillPoly(ctx, s, [[x - r * 0.46, y - r * 0.98], [x + r * 0.86, y - r * 0.58], [x - r * 0.46, y - r * 0.16]]);
        fillBox(ctx, s, x - r * 0.78, y + r * 0.74, r * 0.5, r * 0.24);
    },
    "monastery": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 0.9, y - r * 0.1, r * 1.8, r * 1.05);
        fillPoly(ctx, s, [[x - r * 1.05, y - r * 0.1], [x, y - r * 0.82], [x + r * 1.05, y - r * 0.1]]);
        fillBox(ctx, s, x - r * 0.14, y - r * 1.12, r * 0.28, r * 0.62);
        fillBox(ctx, s, x - r * 0.3, y - r * 0.94, r * 0.6, r * 0.16);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.2, y + r * 0.28, r * 0.4, r * 0.67);
    },
    "shrine": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.05, y - r * 0.98], [x + r * 1.05, y - r * 0.98], [x + r * 0.86, y - r * 0.62], [x - r * 0.86, y - r * 0.62]]);
        fillBox(ctx, s, x - r * 0.98, y - r * 0.38, r * 1.96, r * 0.24);
        fillBox(ctx, s, x - r * 0.56, y - r * 0.38, r * 0.3, r * 1.33);
        fillBox(ctx, s, x + r * 0.26, y - r * 0.38, r * 0.3, r * 1.33);
        fillDot(ctx, s, x, y + r * 0.28, r * 0.2);
    },
    "monument": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.42, y + r * 0.76], [x - r * 0.2, y - r * 0.72], [x, y - r * 1.1], [x + r * 0.2, y - r * 0.72], [x + r * 0.42, y + r * 0.76]]);
        fillBox(ctx, s, x - r * 0.72, y + r * 0.72, r * 1.44, r * 0.32);
    },
    "graveyard": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.arc(x - r * 0.45, y - r * 0.1, r * 0.36, Math.PI, TAU);
        ctx.lineTo(x - r * 0.09, y + r * 0.86);
        ctx.lineTo(x - r * 0.81, y + r * 0.86);
        ctx.closePath();
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x + r * 0.5, y + r * 0.25, r * 0.3, Math.PI, TAU);
        ctx.lineTo(x + r * 0.8, y + r * 0.86);
        ctx.lineTo(x + r * 0.2, y + r * 0.86);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        line(ctx, s, r * 0.16, [[x - r * 0.45, y - r * 0.3], [x - r * 0.45, y + r * 0.12]]);
        line(ctx, s, r * 0.16, [[x - r * 0.64, y - r * 0.1], [x - r * 0.26, y - r * 0.1]]);
    },
    "battlefield": (ctx, x, y, r, s) => {
        line(ctx, s, r * 0.26, [[x - r * 0.78, y + r * 0.66], [x + r * 0.72, y - r * 0.95]]);
        line(ctx, s, r * 0.26, [[x + r * 0.78, y + r * 0.66], [x - r * 0.72, y - r * 0.95]]);
        line(ctx, s, r * 0.2, [[x - r * 0.92, y + r * 0.34], [x - r * 0.42, y + r * 0.82]]);
        line(ctx, s, r * 0.2, [[x + r * 0.92, y + r * 0.34], [x + r * 0.42, y + r * 0.82]]);
    },
    "boundary-stone": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.56, y + r * 0.95], [x - r * 0.46, y - r * 0.45], [x - r * 0.1, y - r * 0.98], [x + r * 0.5, y - r * 0.55], [x + r * 0.6, y + r * 0.95]]);
        line(ctx, s, r * 0.2, [[x - r * 0.12, y - r * 0.45], [x + r * 0.14, y - r * 0.08], [x - r * 0.12, y + r * 0.28], [x + r * 0.14, y + r * 0.62]]);
    },
    "sunken-settlement": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.72, y + r * 0.2], [x - r * 0.22, y - r * 0.88], [x + r * 0.32, y + r * 0.2]]);
        fillBox(ctx, s, x + r * 0.16, y - r * 0.56, r * 0.24, r * 0.72);
        line(ctx, s, r * 0.2, [[x - r * 1.05, y + r * 0.48], [x - r * 0.86, y + r * 0.34], [x - r * 0.66, y + r * 0.48], [x - r * 0.46, y + r * 0.34], [x - r * 0.26, y + r * 0.48], [x - r * 0.06, y + r * 0.34], [x + r * 0.14, y + r * 0.48], [x + r * 0.34, y + r * 0.34], [x + r * 0.54, y + r * 0.48], [x + r * 0.74, y + r * 0.34], [x + r * 0.94, y + r * 0.48]]);
    },
    "hidden-camp": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x, y - r * 1.0], [x + r * 1.05, y + r * 0.9], [x - r * 1.05, y + r * 0.9]]);
        fillPoly(ctx, s, [[x, y - r * 0.12], [x + r * 0.34, y + r * 0.9], [x - r * 0.34, y + r * 0.9]]);
        ctx.fillStyle = s.stroke;
        ctx.fill();
    },
    "abandoned-harbor": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.arc(x, y - r * 0.82, r * 0.26, 0, TAU);
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = r * 0.22;
        ctx.stroke();
        line(ctx, s, r * 0.22, [[x, y - r * 0.56], [x, y + r * 0.86]]);
        line(ctx, s, r * 0.2, [[x - r * 0.46, y - r * 0.3], [x + r * 0.46, y - r * 0.3]]);
        ctx.beginPath();
        ctx.arc(x, y - r * 0.05, r * 0.9, Math.PI * 0.14, Math.PI * 0.86);
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = r * 0.24;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.lineCap = "butt";
    },

    // ------------------------------------------------------ settlements
    "small-village": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.02, y + r * 0.9], [x - r * 1.02, y + r * 0.1], [x - r * 0.6, y - r * 0.42], [x - r * 0.18, y + r * 0.1], [x - r * 0.18, y + r * 0.9]]);
        fillPoly(ctx, s, [[x + r * 0.06, y + r * 0.9], [x + r * 0.06, y + r * 0.28], [x + r * 0.48, y - r * 0.2], [x + r * 0.9, y + r * 0.28], [x + r * 0.9, y + r * 0.9]]);
    },
    "trading-town": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.05, y - r * 0.22], [x - r * 0.72, y - r * 0.92], [x + r * 0.72, y - r * 0.92], [x + r * 1.05, y - r * 0.22]]);
        line(ctx, s, r * 0.24, [[x - r * 0.82, y - r * 0.22], [x - r * 0.82, y + r * 0.92]]);
        line(ctx, s, r * 0.24, [[x + r * 0.82, y - r * 0.22], [x + r * 0.82, y + r * 0.92]]);
        fillBox(ctx, s, x - r * 0.6, y + r * 0.32, r * 1.2, r * 0.5);
        darkDot(ctx, s, x, y - r * 0.56, r * 0.18);
    },
    "fortified-city": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 1.05, y + r * 0.95], [x - r * 1.05, y - r * 0.62], [x - r * 0.82, y - r * 0.62], [x - r * 0.82, y - r * 0.95], [x - r * 0.56, y - r * 0.95], [x - r * 0.56, y - r * 0.62], [x - r * 0.34, y - r * 0.62], [x - r * 0.34, y - r * 0.22], [x - r * 0.12, y - r * 0.22], [x - r * 0.12, y - r * 0.5], [x + r * 0.12, y - r * 0.5], [x + r * 0.12, y - r * 0.22], [x + r * 0.34, y - r * 0.22], [x + r * 0.34, y - r * 0.62], [x + r * 0.56, y - r * 0.62], [x + r * 0.56, y - r * 0.95], [x + r * 0.82, y - r * 0.95], [x + r * 0.82, y - r * 0.62], [x + r * 1.05, y - r * 0.62], [x + r * 1.05, y + r * 0.95]]);
        ctx.beginPath();
        ctx.arc(x, y + r * 0.95, r * 0.3, Math.PI, TAU);
        ctx.closePath();
        ctx.fillStyle = s.stroke;
        ctx.fill();
    },
    "mining-settlement": (ctx, x, y, r, s) => {
        line(ctx, s, r * 0.24, [[x - r * 0.72, y + r * 0.92], [x + r * 0.56, y - r * 0.56]]);
        line(ctx, s, r * 0.24, [[x + r * 0.72, y + r * 0.92], [x - r * 0.56, y - r * 0.56]]);
        ctx.beginPath();
        ctx.arc(x + r * 0.5, y - r * 0.08, r * 0.62, Math.PI * 1.05, Math.PI * 1.62);
        ctx.strokeStyle = s.stroke;
        ctx.lineWidth = r * 0.24;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x - r * 0.5, y - r * 0.08, r * 0.62, Math.PI * 1.38, Math.PI * 1.95);
        ctx.stroke();
        ctx.lineCap = "butt";
    },
    "fishing-village": (ctx, x, y, r, s) => {
        line(ctx, s, r * 0.2, [[x - r * 0.12, y - r * 1.0], [x - r * 0.12, y + r * 0.3]]);
        fillPoly(ctx, s, [[x - r * 0.04, y - r * 0.96], [x - r * 0.04, y + r * 0.14], [x + r * 0.78, y + r * 0.14]]);
        fillPoly(ctx, s, [[x - r * 1.0, y + r * 0.36], [x + r * 1.0, y + r * 0.36], [x + r * 0.62, y + r * 0.92], [x - r * 0.62, y + r * 0.92]]);
    },
    "harbor-city": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.56, y + r * 0.52], [x - r * 0.36, y - r * 0.78], [x + r * 0.36, y - r * 0.78], [x + r * 0.56, y + r * 0.52]]);
        fillPoly(ctx, s, [[x - r * 0.46, y - r * 0.78], [x, y - r * 1.14], [x + r * 0.46, y - r * 0.78]]);
        fillBox(ctx, s, x - r * 1.05, y + r * 0.52, r * 2.1, r * 0.42);
        darkDot(ctx, s, x, y - r * 0.28, r * 0.2);
    },
    "border-fortress": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.72, y + r * 0.95], [x - r * 0.72, y - r * 0.52], [x - r * 0.48, y - r * 0.52], [x - r * 0.48, y - r * 0.84], [x - r * 0.2, y - r * 0.84], [x - r * 0.2, y - r * 0.52], [x + r * 0.04, y - r * 0.52], [x + r * 0.04, y - r * 0.84], [x + r * 0.32, y - r * 0.84], [x + r * 0.32, y - r * 0.52], [x + r * 0.56, y - r * 0.52], [x + r * 0.56, y + r * 0.95]]);
        line(ctx, s, r * 0.2, [[x + r * 0.56, y - r * 0.52], [x + r * 0.56, y - r * 1.1]]);
        fillPoly(ctx, s, [[x + r * 0.62, y - r * 1.08], [x + r * 1.12, y - r * 0.86], [x + r * 0.62, y - r * 0.64]]);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.2, y + r * 0.3, r * 0.4, r * 0.65);
    },
    "nomadic-community": (ctx, x, y, r, s) => {
        ctx.beginPath();
        ctx.moveTo(x - r * 0.95, y + r * 0.9);
        ctx.lineTo(x - r * 0.95, y + r * 0.12);
        ctx.arc(x, y + r * 0.12, r * 0.95, Math.PI, TAU);
        ctx.lineTo(x + r * 0.95, y + r * 0.9);
        ctx.closePath();
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        line(ctx, s, r * 0.18, [[x - r * 0.36, y - r * 0.58], [x, y - r * 1.1]]);
        line(ctx, s, r * 0.18, [[x + r * 0.36, y - r * 0.58], [x, y - r * 1.1]]);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.24, y + r * 0.24, r * 0.48, r * 0.66);
    },
    "mountain-settlement": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x + r * 0.02, y + r * 0.92], [x + r * 0.68, y - r * 0.98], [x + r * 1.12, y + r * 0.92]]);
        fillPoly(ctx, s, [[x - r * 1.02, y + r * 0.92], [x - r * 1.02, y + r * 0.32], [x - r * 0.6, y - r * 0.24], [x - r * 0.18, y + r * 0.32], [x - r * 0.18, y + r * 0.92]]);
    },
    "religious-center": (ctx, x, y, r, s) => {
        fillBox(ctx, s, x - r * 1.05, y + r * 0.58, r * 2.1, r * 0.36);
        ctx.beginPath();
        ctx.moveTo(x - r * 0.78, y + r * 0.58);
        ctx.lineTo(x - r * 0.78, y + r * 0.12);
        ctx.arc(x, y + r * 0.12, r * 0.78, Math.PI, TAU);
        ctx.lineTo(x + r * 0.78, y + r * 0.58);
        ctx.closePath();
        ctx.fillStyle = s.fill;
        ctx.fill();
        ctx.strokeStyle = s.stroke;
        ctx.stroke();
        line(ctx, s, r * 0.2, [[x, y - r * 0.66], [x, y - r * 1.1]]);
        line(ctx, s, r * 0.18, [[x - r * 0.22, y - r * 0.9], [x + r * 0.22, y - r * 0.9]]);
        ctx.fillStyle = s.stroke;
        ctx.fillRect(x - r * 0.22, y + r * 0.22, r * 0.44, r * 0.36);
    },
    "regional-capital": (ctx, x, y, r, s) => {
        fillPoly(ctx, s, [[x - r * 0.5, y + r * 0.95], [x - r * 0.5, y - r * 0.45], [x - r * 0.62, y - r * 0.98], [x - r * 0.28, y - r * 0.68], [x, y - r * 1.12], [x + r * 0.28, y - r * 0.68], [x + r * 0.62, y - r * 0.98], [x + r * 0.5, y - r * 0.45], [x + r * 0.5, y + r * 0.95]]);
        fillBox(ctx, s, x - r * 1.0, y + r * 0.05, r * 0.46, r * 0.9);
        fillBox(ctx, s, x + r * 0.54, y + r * 0.05, r * 0.46, r * 0.9);
        ctx.beginPath();
        ctx.arc(x, y + r * 0.95, r * 0.26, Math.PI, TAU);
        ctx.closePath();
        ctx.fillStyle = s.stroke;
        ctx.fill();
    }
};

function drawDefaultGlyph(ctx, site, x, y, r, style) {
    if (site.kind === "wonder") {
        fillPoly(ctx, style, [[x, y - r * 1.2], [x + r * 1.2, y], [x, y + r * 1.2], [x - r * 1.2, y]]);
        darkDot(ctx, style, x, y, r * 0.36);
    } else if (site.kind === "settlement") {
        fillPoly(ctx, style, [[x, y - r * 1.15], [x + r * 1.05, y - r * 0.15], [x + r * 0.72, y - r * 0.15], [x + r * 0.72, y + r * 0.9], [x - r * 0.72, y + r * 0.9], [x - r * 0.72, y - r * 0.15], [x - r * 1.05, y - r * 0.15]]);
        darkDot(ctx, style, x, y + r * 0.5, r * 0.2);
    } else {
        fillPoly(ctx, style, [[x - r * 0.6, y + r], [x - r * 0.42, y - r * 0.7], [x + r * 0.1, y - r * 1.05], [x + r * 0.62, y - r * 0.35], [x + r * 0.72, y + r]]);
    }
}

function drawMarkerGlyph(ctx, site, x, y, r) {
    const style = KIND_STYLE[site.kind] || KIND_STYLE.trace;
    ctx.lineWidth = Math.max(1, r * 0.2);
    ctx.strokeStyle = style.stroke;
    ctx.fillStyle = style.fill;
    const painter = GLYPHS[site.typeId];
    if (painter) painter(ctx, x, y, r, style);
    else drawDefaultGlyph(ctx, site, x, y, r, style);
    if (site.resolved) {
        // Resolved sites keep a darker inner ring so the player sees at a glance
        // what has already yielded its story, reward and unlock.
        ctx.beginPath();
        ctx.arc(x, y, r * 1.8, 0, TAU);
        ctx.strokeStyle = "rgba(20, 18, 12, 0.6)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
    } else {
        ctx.beginPath();
        ctx.arc(x, y, r * 1.85, 0, TAU);
        ctx.strokeStyle = "rgba(244, 228, 184, 0.6)";
        ctx.lineWidth = 1.1;
        ctx.stroke();
    }
}

// Marker opacity per real fog tier: clear while the tile is in view, softer
// when only remembered (once seen), low for far-known outline knowledge.
const TIER_ALPHA = { visible: 1, scouted: 0.96, observed: 0.92, seen: 0.82, farKnown: 0.62 };
// Zoom bands in canvas pixels per tile (CELL * zoom). Every preset a player
// uses lands in one of them: preset 1 (overview, ~8.5 px per tile), preset 2
// (landscape, ~14 px) and preset 3+ (close, >= 45 px at 0.95).
const BAND_LANDSCAPE_MIN = 12;
const BAND_CLOSE_MIN = 24;
const LABEL_LIMITS = Object.freeze({ overview: 4, landscape: 3, close: 5 });
// Marker sizes are authored in CSS pixels and multiplied by the backing-store
// scale, so a pip stays finger-legible on a DPR 2 phone and on a desktop alike.
const PIP_CSS_RADIUS = 4.4;
const BADGE_CSS_RADIUS = 5.4;
const GLYPH_CSS_MIN = 5;
const GLYPH_CSS_MAX = 9.5;
const LABEL_CSS_PX = 10.5;

function markerBandFor(cellPx) {
    return cellPx >= BAND_CLOSE_MIN ? "close" : cellPx >= BAND_LANDSCAPE_MIN ? "landscape" : "overview";
}

function markerViewScale(canvas) {
    const cssWidth = Number(canvas?.clientWidth) || 0;
    const width = Number(canvas?.width) || 0;
    if (cssWidth > 0 && width > 0) return Math.max(0.5, Math.min(3, width / cssWidth));
    return 1;
}

// One dark kind mark sits inside every pip and badge: a diamond for a wonder,
// a stone ring for a trace, a square keep for a settlement. Kind colour plus
// shape carries the same reading as the full pictogram at close zoom.
function drawKindMark(ctx, kind, x, y, k, style) {
    ctx.fillStyle = style.stroke;
    ctx.strokeStyle = style.stroke;
    if (kind === "wonder") {
        ctx.beginPath();
        ctx.moveTo(x, y - k);
        ctx.lineTo(x + k * 0.86, y);
        ctx.lineTo(x, y + k);
        ctx.lineTo(x - k * 0.86, y);
        ctx.closePath();
        ctx.fill();
    } else if (kind === "settlement") {
        const half = k * 0.72;
        ctx.fillRect(x - half, y - half, half * 2, half * 2);
    } else {
        ctx.beginPath();
        ctx.arc(x, y, k * 0.62, 0, TAU);
        ctx.lineWidth = Math.max(1.3, k * 0.5);
        ctx.stroke();
    }
}

function drawBadgeMarker(ctx, site, x, y, radius, style) {
    // Resolved sites keep the dark ring; unresolved sites wear the cream ring,
    // the same language as the close-zoom glyph ring.
    ctx.beginPath();
    ctx.arc(x, y, radius * 1.5, 0, TAU);
    ctx.strokeStyle = site.resolved ? "rgba(20, 18, 12, 0.78)" : "rgba(244, 228, 184, 0.8)";
    ctx.lineWidth = site.resolved ? Math.max(1.6, radius * 0.26) : Math.max(1.2, radius * 0.2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fillStyle = style.fill;
    ctx.fill();
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = Math.max(1.4, radius * 0.26);
    ctx.stroke();
    drawKindMark(ctx, site.kind, x, y, radius * 0.46, style);
}

// ── one layout pass for the painter and the summary ────────────────────────
// The canvas painter and worldContentMarkerSummary both call the layout below,
// so a marker or label the summary reports is exactly what the player sees:
// the same view cull, the same ink radii, the same text measurement and the
// same placement rules.
//
// Opaque UI plates sit over the map canvas. A marker or label under one of
// them is not "on screen" for the player, so the layout keeps every label
// plate clear of them and the summary never counts what they hide.
const MARKER_OVERLAY_SELECTORS = [
    ".zoom-panel", ".minimap-frame", ".stage-topline", ".stage-compass",
    ".atlas-cartouche", ".atlas-legend", "#map-layer-legend", "#placement-status",
    "#hint-box", "#performance-hud", "#event-notification", ".big-message",
    ".event-overlay", "#realm-event", ".realm-event-panel"
].join(",");
const OVERLAY_CACHE_MS = 160;
const EMPTY_RECTS = Object.freeze([]);
let overlayCache = { canvas: null, key: "", at: -Infinity, rects: EMPTY_RECTS };
let labelMeasureCanvas = null;

/**
 * Opaque DOM plates over the map canvas, as rectangles in canvas backing
 * pixels. The settled paint path reuses a short cache on the same canvas; a
 * caller that passes `allowStale` (the pan frame, which places no labels and
 * so needs no overlay geometry) reuses the last entry for this canvas however
 * old it is and never forces a style or layout read inside the pan; the
 * summary asks for a fresh read so its counts always match the frame the
 * player is looking at.
 */
function markerOverlayRects(canvas, fresh = false, allowStale = false) {
    if (typeof document === "undefined" || !canvas || typeof canvas.getBoundingClientRect !== "function") return EMPTY_RECTS;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    const key = `${canvas.width}x${canvas.height}:${canvas.clientWidth}x${canvas.clientHeight}`;
    if (overlayCache.canvas === canvas && overlayCache.key === key
        && (allowStale || (!fresh && now - overlayCache.at < OVERLAY_CACHE_MS))) return overlayCache.rects;
    const box = canvas.getBoundingClientRect();
    const rects = [];
    if (box.width > 0 && box.height > 0 && canvas.width > 0 && canvas.height > 0) {
        const kx = canvas.width / box.width, ky = canvas.height / box.height;
        const win = canvas.ownerDocument?.defaultView || (typeof window !== "undefined" ? window : null);
        for (const el of document.querySelectorAll(MARKER_OVERLAY_SELECTORS)) {
            if (el.hidden) continue;
            const style = win?.getComputedStyle ? win.getComputedStyle(el) : null;
            if (style && (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) < 0.05)) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            const l = (rect.left - box.left) * kx, t = (rect.top - box.top) * ky;
            const r = (rect.right - box.left) * kx, b = (rect.bottom - box.top) * ky;
            if (r <= 0 || b <= 0 || l >= canvas.width || t >= canvas.height) continue;
            rects.push({ l: Math.max(0, l), t: Math.max(0, t), r: Math.min(canvas.width, r), b: Math.min(canvas.height, b) });
        }
    }
    const frozen = rects.length ? Object.freeze(rects.map(rect => Object.freeze(rect))) : EMPTY_RECTS;
    overlayCache = { canvas, key, at: now, rects: frozen };
    return frozen;
}

function markerLabelFont(scale) {
    const px = Math.max(9, Math.round(LABEL_CSS_PX * scale));
    return { px, font: `600 ${px}px system-ui, sans-serif` };
}

// The summary measures with a scratch 2D context that carries the exact font
// string of the painter, so plate widths match to the pixel. Node unit tests
// have no DOM: the painter never runs there and a stable estimate keeps the
// fitting rules testable.
function offscreenLabelMeasure(font, px) {
    if (typeof document !== "undefined") {
        if (!labelMeasureCanvas) labelMeasureCanvas = document.createElement("canvas");
        const measureCtx = labelMeasureCanvas.getContext("2d");
        if (measureCtx) {
            measureCtx.font = font;
            return text => measureCtx.measureText(text).width;
        }
    }
    return text => text.length * px * 0.58;
}

// Every known site that has left the unknown fog, nearest to the view centre
// first so labels always land on what the player is looking at.
function collectWorldContentMarkers(zoom, cam, canvas) {
    const ex = state.exploration;
    if (!ex || !ex.sites || !state.frontier?.enabled) return null;
    const cellPx = CELL * Number(zoom);
    if (!(cellPx > 0)) return null;
    const viewW = Number(canvas?.width) || 1;
    const viewH = Number(canvas?.height) || 1;
    const camX = Number(cam?.x) || 0;
    const camY = Number(cam?.y) || 0;
    const marginTiles = 2;
    const left = camX / cellPx - marginTiles;
    const top = camY / cellPx - marginTiles;
    const right = (camX + viewW) / cellPx + marginTiles;
    const bottom = (camY + viewH) / cellPx + marginTiles;
    const cx = viewW / 2, cy = viewH / 2;
    const markers = [];
    for (const site of Object.values(ex.sites)) {
        if (!site.known) continue;
        if (site.x < left || site.x > right || site.y < top || site.y > bottom) continue;
        if (frontierInLegacy(site.x, site.y)) continue;
        const tier = explorationFogTierAt(site.x, site.y);
        if (tier === "unknown") continue;
        const sx = (site.x + 0.5) * cellPx - camX;
        const sy = (site.y + 0.5) * cellPx - camY;
        markers.push({ site, tier, sx, sy, distance: Math.hypot(sx - cx, sy - cy) });
    }
    markers.sort((a, b) => (a.distance - b.distance) || String(a.site.key).localeCompare(String(b.site.key)));
    return { cellPx, band: markerBandFor(cellPx), viewW, viewH, markers };
}

// The single layout pass. For each collected marker it records the exact ink
// position and radius, whether the whole marker sits inside the canvas
// (`onScreen`) and whether an overlay plate hides it (`covered`). Labels are
// placed nearest-first for `visible` markers only, and a plate is accepted
// only when it lies whole inside the canvas, clear of every overlay and clear
// of every plate already placed.
function layoutMarkerPass(view, scale, measure, overlays, showLabels) {
    const { cellPx, band, viewW, viewH, markers } = view;
    const { px: labelFont, font } = markerLabelFont(scale);
    const pipRadius = PIP_CSS_RADIUS * scale;
    const badgeRadius = BADGE_CSS_RADIUS * scale;
    const glyphRadius = Math.max(GLYPH_CSS_MIN, Math.min(GLYPH_CSS_MAX, cellPx * 0.26)) * scale;
    const padX = 5 * scale;
    const plateH = Math.round(labelFont + 7 * scale);
    const labelLimit = LABEL_LIMITS[band];
    const edge = 2 * scale;
    const rects = overlays || EMPTY_RECTS;
    const hitsOverlay = box => rects.some(o => box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t);
    const rows = [];
    for (const entry of markers) {
        const { site, tier, sx, sy } = entry;
        // Ring radius plus its stroke: close glyphs draw their ring at 1.85r,
        // badges draw their ring at 1.5r with a stroke.
        const radius = band === "close" ? glyphRadius * 1.95 : (band === "landscape" ? badgeRadius : pipRadius) * 1.65;
        const disc = { l: sx - radius, t: sy - radius, r: sx + radius, b: sy + radius };
        const onScreen = disc.l >= 0 && disc.r <= viewW && disc.t >= 0 && disc.b <= viewH;
        const covered = rects.some(o => disc.l < o.r && disc.r > o.l && disc.t < o.b && disc.b > o.t);
        rows.push({
            site, key: site.key, kind: site.kind, typeId: site.typeId,
            name: String(site.name || site.label || ""),
            x: site.x, y: site.y, px: sx, py: sy,
            sx: Math.round(sx * 10) / 10, sy: Math.round(sy * 10) / 10,
            radius: Math.round(radius * 100) / 100,
            resolved: site.resolved === true, tier,
            onScreen, covered, visible: onScreen && !covered, label: null
        });
    }
    const labels = [];
    const placed = [];
    if (showLabels) {
        const gap = (band === "close" ? glyphRadius * 1.9 : (band === "landscape" ? badgeRadius : pipRadius) * 1.5) + 6 * scale;
        const clamp = (value, low, high) => Math.max(low, Math.min(value, high));
        const maxLeft = viewW - edge, maxTop = viewH - edge;
        for (const row of rows) {
            if (labels.length >= labelLimit) break;
            if (!row.visible) continue;
            // Only a name too long for most of the map width is shortened,
            // and then only as far as needed: a long site name keeps every
            // letter that fits instead of hitting a fixed character cap.
            const maxPlateW = Math.max(1, (viewW - edge * 2) * 0.82);
            let text = row.name;
            let width = Math.max(1, measure(text)) + padX * 2;
            for (let cut = row.name.length; cut > 6 && width > maxPlateW; cut--) {
                text = row.name.slice(0, cut - 1).trimEnd() + "\u2026";
                width = Math.max(1, measure(text)) + padX * 2;
            }
            if (width > viewW - edge * 2 || plateH > viewH - edge * 2) continue;
            const midY = row.py - plateH / 2;
            // Beside the marker first (right, then left), then above and below;
            // each candidate is clamped inside the canvas so a plate that sits
            // near an edge is moved inward instead of being clipped.
            const candidates = [
                [row.px + gap, midY], [row.px - gap - width, midY],
                [row.px - width / 2, row.py - gap - plateH], [row.px - width / 2, row.py + gap],
                [row.px + gap, row.py - gap - plateH], [row.px - gap - width, row.py - gap - plateH],
                [row.px + gap, row.py + gap], [row.px - gap - width, row.py + gap]
            ];
            let box = null;
            for (const [cx, cy] of candidates) {
                const l = clamp(cx, edge, Math.max(edge, maxLeft - width));
                const t = clamp(cy, edge, Math.max(edge, maxTop - plateH));
                const candidate = { l, t, r: l + width, b: t + plateH };
                // A clamped plate must never slide across its own marker.
                if (row.px + row.radius > candidate.l - 1 && row.px - row.radius < candidate.r + 1
                    && row.py + row.radius > candidate.t - 1 && row.py - row.radius < candidate.b + 1) continue;
                if (hitsOverlay(candidate)) continue;
                if (placed.some(rect => candidate.l < rect.r && candidate.r > rect.l && candidate.t < rect.b && candidate.b > rect.t)) continue;
                box = candidate;
                break;
            }
            if (!box) continue;
            placed.push(box);
            row.label = text;
            labels.push({ key: row.key, name: row.name, text, box, tier: row.tier, kind: row.kind, resolved: row.resolved });
        }
    }
    return {
        band, cellPx, viewW, viewH, scale, labelFont, font, padX, plateH, labelLimit,
        pipRadius, badgeRadius, glyphRadius, showLabels: Boolean(showLabels), rows, labels, overlays: rects
    };
}

/**
 * The marker layout at one view, as a plain object. Both the canvas painter
 * and worldContentMarkerSummary call this function. `options.measure(text)`
 * returns the label width in canvas pixels for the label font; without it the
 * layout measures with an offscreen 2D context that carries the same font.
 * `options.overlays` (canvas-pixel rectangles) replaces the DOM overlay read
 * for tests; otherwise the opaque UI plates over the canvas are read live,
 * except while the map pans, when no label is placed and the last cached
 * rectangles are reused without touching the DOM.
 */
export function worldContentMarkerLayout(zoom = state.zoom, cam = state.camera, canvas = state.canvas, options = {}) {
    const view = collectWorldContentMarkers(zoom, cam, canvas);
    if (!view) return null;
    const scale = markerViewScale(canvas);
    const { px: labelFont, font } = markerLabelFont(scale);
    const panning = options.panning === undefined ? state.mapPanning === true : options.panning === true;
    const fresh = options.freshOverlays === true;
    // No label is placed while the map moves, so the pan frame needs neither
    // label widths nor live overlay plates: it skips the measuring context and
    // reuses the last cached overlay rectangles without reading computed styles
    // or layout in the middle of the pan. The settled frame and the summary
    // measure with the painter's font again and read the overlay plates fresh.
    const measure = typeof options.measure === "function" ? options.measure
        : panning ? null : offscreenLabelMeasure(font, labelFont);
    const overlays = Array.isArray(options.overlays) ? options.overlays
        : panning && !fresh ? markerOverlayRects(canvas, false, true)
        : markerOverlayRects(canvas, fresh);
    return layoutMarkerPass(view, scale, measure, overlays, !panning);
}

/**
 * What the marker pass paints at the current view: band, the markers counted
 * on screen (inside the canvas and clear of overlay plates), kinds, resolved
 * split and the label plates that fit. The player proof reads this next to
 * the rendered frame, and it comes from the same layout pass as the painter.
 */
export function worldContentMarkerSummary(zoom = state.zoom, cam = state.camera, canvas = state.canvas) {
    const layout = worldContentMarkerLayout(zoom, cam, canvas, { freshOverlays: true });
    if (!layout) return null;
    const kinds = { wonder: 0, trace: 0, settlement: 0 };
    let resolved = 0, offscreen = 0, covered = 0;
    for (const row of layout.rows) {
        if (!row.onScreen) { offscreen++; continue; }
        if (row.covered) { covered++; continue; }
        kinds[row.kind] = (kinds[row.kind] || 0) + 1;
        if (row.resolved) resolved++;
    }
    const drawn = layout.rows.length - offscreen - covered;
    const round2 = value => Math.round(value * 100) / 100;
    return {
        band: layout.band, cellPx: Math.round(layout.cellPx * 100) / 100, renderScale: Math.round(layout.scale * 100) / 100,
        viewport: { w: layout.viewW, h: layout.viewH },
        drawn, painted: layout.rows.length, offscreen, covered,
        kinds, resolved, unresolved: drawn - resolved,
        labelLimit: layout.labelLimit, labels: layout.labels.map(entry => entry.name),
        labelBoxes: layout.labels.map(entry => ({
            key: entry.key, name: entry.name, l: round2(entry.box.l), t: round2(entry.box.t), r: round2(entry.box.r), b: round2(entry.box.b)
        })),
        overlays: layout.overlays.map(rect => ({ left: round2(rect.l), top: round2(rect.t), right: round2(rect.r), bottom: round2(rect.b) })),
        panning: !layout.showLabels,
        markers: layout.rows.map(row => ({
            key: row.key, kind: row.kind, typeId: row.typeId, name: row.name, x: row.x, y: row.y,
            sx: row.sx, sy: row.sy, px: Math.round(row.px * 100) / 100, py: Math.round(row.py * 100) / 100, radius: row.radius,
            resolved: row.resolved, tier: row.tier, onScreen: row.onScreen, covered: row.covered, visible: row.visible, label: row.label
        }))
    };
}

export function drawWorldContentMarkers(ctx, zoom, cam, canvas) {
    if (!ctx) return 0;
    const scale = markerViewScale(canvas);
    ctx.save();
    // Measure with the exact context and font that paint the plates, so the
    // shared layout places labels at the widths the player sees.
    ctx.font = markerLabelFont(scale).font;
    const layout = worldContentMarkerLayout(zoom, cam, canvas, { measure: text => ctx.measureText(text).width });
    if (!layout) { ctx.restore(); return 0; }
    const { band, rows, labels, glyphRadius, badgeRadius, pipRadius, plateH, padX } = layout;
    ctx.textBaseline = "middle";
    // Paint farthest markers first so the nearest one sits on top.
    for (let i = rows.length - 1; i >= 0; i--) {
        const row = rows[i];
        const style = KIND_STYLE[row.kind] || KIND_STYLE.trace;
        const alpha = TIER_ALPHA[row.tier] ?? 0.8;
        ctx.globalAlpha = row.resolved ? Math.min(alpha, 0.9) : alpha;
        if (band === "close") drawMarkerGlyph(ctx, row.site, row.px, row.py, glyphRadius);
        else drawBadgeMarker(ctx, row.site, row.px, row.py, band === "landscape" ? badgeRadius : pipRadius, style);
    }
    for (const entry of labels) {
        const { box } = entry;
        const style = KIND_STYLE[entry.kind] || KIND_STYLE.trace;
        const width = box.r - box.l;
        ctx.globalAlpha = entry.tier === "visible" ? 0.95 : 0.84;
        ctx.fillStyle = "rgba(14, 16, 12, 0.82)";
        ctx.fillRect(box.l, box.t, width, plateH);
        ctx.strokeStyle = entry.resolved ? "rgba(160, 150, 120, 0.5)" : "rgba(228, 189, 114, 0.7)";
        ctx.lineWidth = Math.max(1, 1.1 * layout.scale);
        ctx.strokeRect(box.l, box.t, width, plateH);
        ctx.fillStyle = style.fill;
        ctx.fillText(entry.text, box.l + padX, box.t + plateH / 2 + 0.5);
    }
    ctx.restore();
    return rows.length;
}
