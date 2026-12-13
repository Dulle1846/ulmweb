// Hand-painted goblin tide layer.
//
// The simulation stores aggregate bands, not per-goblin entities. This layer
// draws a bounded cluster of little figures from that aggregate, a remembered
// route in faded ink, cold camp rings and the scars a passing band leaves in
// the ground. Nothing here mutates the model; every mark is a reading of saved
// state and therefore survives a reload unchanged.

import { CELL } from "../../core/config.js";
import { state } from "../../core/state.js";
import { goblinTribe } from "../../world/goblin-tide-data.js";

let drawnWaves = 0;
let drawnScars = 0;
let drawnFigures = 0;
let drawnTrails = 0;

export function goblinTideDrawCountForTest() {
    return { waves: drawnWaves, scars: drawnScars, figures: drawnFigures, trails: drawnTrails };
}

function exploredAt(x, y) {
    const tx = Math.floor(Number(x) || 0);
    const ty = Math.floor(Number(y) || 0);
    return state.explored?.[tx]?.[ty] === true;
}

function hashUnit(a, b, salt = 0) {
    let value = Math.imul((Number(a) | 0) + 1, 0x9e3779b1) ^ Math.imul((Number(b) | 0) + 1, 0x85ebca6b) ^ (Number(salt) >>> 0);
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
    return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
}

function drawScar(ctx, scar, px, py, size, night) {
    const age = Math.max(0, Number(scar.age) || 0);
    const fade = Math.max(0.12, 1 - age / 82);
    const intensity = Math.max(0.1, Math.min(1, Number(scar.intensity) || 0.5));
    ctx.save();
    ctx.translate(px, py);
    if (scar.kind === "camp") {
        ctx.globalAlpha = 0.2 * fade;
        ctx.fillStyle = "#3f3a27";
        ctx.beginPath();
        ctx.ellipse(0, 0, size * 0.42, size * 0.3, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.4 * fade;
        ctx.strokeStyle = "#2c2a1e";
        ctx.lineWidth = Math.max(0.7, size * 0.06);
        ctx.beginPath();
        ctx.arc(0, 0, size * 0.28, 0, Math.PI * 2);
        ctx.stroke();
        for (let index = 0; index < 3; index++) {
            const angle = index * 2.1 + 0.4;
            ctx.globalAlpha = 0.28 * fade;
            ctx.fillStyle = "#5b4c33";
            ctx.beginPath();
            ctx.moveTo(Math.cos(angle) * size * 0.34, Math.sin(angle) * size * 0.34);
            ctx.lineTo(Math.cos(angle + 0.7) * size * 0.5, Math.sin(angle + 0.7) * size * 0.5);
            ctx.lineTo(Math.cos(angle - 0.7) * size * 0.5, Math.sin(angle - 0.7) * size * 0.5);
            ctx.closePath();
            ctx.fill();
        }
    } else if (scar.kind === "field") {
        ctx.globalAlpha = 0.22 * fade * intensity;
        ctx.fillStyle = "#73643b";
        for (let index = 0; index < 4; index++) {
            ctx.beginPath();
            ctx.ellipse((index % 2 ? 1 : -1) * size * 0.14, (index - 1.5) * size * 0.08, size * 0.24, size * 0.07, 0.1, 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (scar.kind === "raid" || scar.kind === "battle") {
        ctx.globalAlpha = 0.28 * fade * intensity;
        ctx.strokeStyle = scar.kind === "battle" ? "#653d32" : "#4b4030";
        ctx.lineWidth = Math.max(0.8, size * 0.07);
        for (let index = 0; index < 3; index++) {
            ctx.beginPath();
            ctx.moveTo(-size * 0.3, (index - 1) * size * 0.12);
            ctx.lineTo(size * 0.3, (index - 1) * size * 0.06);
            ctx.stroke();
        }
    } else {
        ctx.globalAlpha = 0.2 * fade * intensity;
        ctx.fillStyle = "#4a4531";
        ctx.beginPath();
        ctx.ellipse(0, 0, size * 0.32, size * 0.22, 0.3, 0, Math.PI * 2);
        ctx.fill();
    }
    if (night && scar.kind === "camp") {
        ctx.globalAlpha = 0.45 * fade;
        ctx.fillStyle = "#d29a58";
        ctx.beginPath();
        ctx.arc(size * 0.18, -size * 0.1, Math.max(0.8, size * 0.055), 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}

function drawRoute(ctx, wave, camera, zoom, night) {
    const route = Array.isArray(wave.route) ? wave.route : [];
    if (route.length < 2) return;
    const tilePx = CELL * zoom;
    ctx.save();
    ctx.strokeStyle = night ? "rgba(216, 197, 140, 0.22)" : "rgba(90, 76, 46, 0.26)";
    ctx.lineWidth = Math.max(0.7, tilePx * 0.035);
    ctx.setLineDash([Math.max(2, tilePx * 0.18), Math.max(3, tilePx * 0.24)]);
    ctx.beginPath();
    let open = false;
    for (const node of route) {
        if (!exploredAt(node.x, node.y)) {
            open = false;
            continue;
        }
        const px = node.x * tilePx - camera.x + tilePx * 0.5;
        const py = node.y * tilePx - camera.y + tilePx * 0.5;
        if (!open) {
            ctx.moveTo(px, py);
            open = true;
        } else {
            ctx.lineTo(px, py);
        }
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
}

function drawFord(ctx, node, camera, zoom, night) {
    const tilePx = CELL * zoom;
    const px = Number(node.x) * tilePx - camera.x + tilePx * 0.5;
    const py = Number(node.y) * tilePx - camera.y + tilePx * 0.5;
    ctx.save();
    ctx.globalAlpha = night ? 0.22 : 0.18;
    ctx.fillStyle = "#76928b";
    ctx.beginPath();
    ctx.ellipse(px, py, tilePx * 0.48, tilePx * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = night ? 0.4 : 0.3;
    ctx.strokeStyle = "#e4d7aa";
    ctx.lineWidth = Math.max(0.7, Math.min(2, tilePx * 0.045));
    for (let index = -1; index <= 1; index++) {
        ctx.beginPath();
        ctx.moveTo(px - tilePx * 0.22, py + index * tilePx * 0.09);
        ctx.lineTo(px + tilePx * 0.2, py + index * tilePx * 0.09 - tilePx * 0.03);
        ctx.stroke();
    }
    ctx.restore();
}

function drawTrail(ctx, wave, camera, zoom, night) {
    const trail = Array.isArray(wave.trail) ? wave.trail.slice(-14) : [];
    if (trail.length < 2) return 0;
    const tilePx = CELL * zoom;
    const points = [];
    for (const point of trail) {
        if (!exploredAt(point.x, point.y)) {
            points.length = 0;
            continue;
        }
        points.push({
            x: Number(point.x) * tilePx - camera.x + tilePx * 0.5,
            y: Number(point.y) * tilePx - camera.y + tilePx * 0.5,
        });
    }
    if (points.length < 2) return 0;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.strokeStyle = night ? "rgba(190, 171, 123, 0.30)" : "rgba(92, 78, 53, 0.30)";
    ctx.lineWidth = Math.min(4, Math.max(1, tilePx * 0.2));
    ctx.beginPath();
    points.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
    });
    ctx.stroke();
    // A thinner dry line down the middle reads as pressed grass rather than a
    // drawn UI route. It is the saved trail, not the planned future road.
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = night ? "rgba(229, 206, 151, 0.26)" : "rgba(120, 100, 62, 0.28)";
    ctx.lineWidth = Math.min(1.6, Math.max(0.6, tilePx * 0.06));
    ctx.stroke();
    ctx.restore();
    return trail.length;
}

function drawGoblinFigure(ctx, x, y, size, tribe, index, tick) {
    const lean = Math.sin(tick * 0.002 + index * 1.7) * size * 0.08;
    ctx.save();
    ctx.translate(x + lean, y);
    ctx.fillStyle = tribe.colour;
    ctx.strokeStyle = "rgba(28, 32, 20, 0.65)";
    ctx.lineWidth = Math.max(0.5, size * 0.08);
    // A tiny cloak and head, two ears, one spear. At this scale the silhouette
    // is the whole character; the reader supplies the rest.
    ctx.beginPath();
    ctx.ellipse(0, size * 0.1, size * 0.22, size * 0.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = tribe.accent;
    ctx.beginPath();
    ctx.arc(0, -size * 0.24, size * 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-size * 0.12, -size * 0.3);
    ctx.lineTo(-size * 0.32, -size * 0.45);
    ctx.lineTo(-size * 0.08, -size * 0.36);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(size * 0.12, -size * 0.3);
    ctx.lineTo(size * 0.32, -size * 0.45);
    ctx.lineTo(size * 0.08, -size * 0.36);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(35, 30, 20, 0.72)";
    ctx.beginPath();
    ctx.moveTo(size * 0.26, size * 0.14);
    ctx.lineTo(size * 0.52, -size * 0.38);
    ctx.stroke();
    ctx.restore();
}

function drawBanner(ctx, wave, px, py, size, tribe, zoom) {
    // A small painted totem makes the band readable above the canopy and
    // building sprites. The figures are deliberately tiny; the pennant is
    // what a player first sees, and it is still only a few strokes. Clamp the
    // marker at high zoom so the flag does not dwarf its eight-pixel column.
    size = Math.min(32, Math.max(5, Number(size) || 5));
    const poleHeight = Math.min(34, Math.max(9, size * (zoom >= 1.25 ? 0.95 : 0.7)));
    const flagWidth = Math.min(16, Math.max(5, size * 0.42));
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = "#1f2418";
    ctx.beginPath();
    ctx.ellipse(px, py + size * 0.22, size * 0.34, size * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = "rgba(41, 33, 21, 0.9)";
    ctx.lineWidth = Math.max(1, size * 0.055);
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(px, py - poleHeight);
    ctx.stroke();
    ctx.fillStyle = tribe.accent;
    ctx.strokeStyle = "rgba(41, 33, 21, 0.78)";
    ctx.beginPath();
    ctx.moveTo(px, py - poleHeight);
    ctx.lineTo(px + flagWidth, py - poleHeight + size * 0.13);
    ctx.lineTo(px, py - poleHeight + size * 0.27);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = tribe.colour;
    ctx.beginPath();
    ctx.arc(px, py - poleHeight - Math.max(1.4, size * 0.1), Math.max(1.4, size * 0.09), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawCamp(ctx, wave, px, py, size, tribe, night, tick) {
    ctx.save();
    ctx.translate(px, py);
    ctx.globalAlpha = 0.75;
    ctx.fillStyle = "rgba(54, 48, 32, 0.48)";
    for (let index = 0; index < 5; index++) {
        const angle = index * 1.31 + Number(wave.serial) * 0.4;
        const radius = size * (0.72 + (index % 2) * 0.18);
        ctx.beginPath();
        ctx.ellipse(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.68, size * 0.24, size * 0.2, angle, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = tribe.accent;
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(Math.cos(angle) * radius - size * 0.08, Math.sin(angle) * radius * 0.68);
        ctx.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.68 - size * 0.22);
        ctx.lineTo(Math.cos(angle) * radius + size * 0.1, Math.sin(angle) * radius * 0.68);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "rgba(54, 48, 32, 0.48)";
        ctx.globalAlpha = 0.75;
    }
    const flicker = 0.55 + Math.sin(tick * 0.006 + Number(wave.serial)) * 0.15;
    ctx.globalAlpha = night ? 0.95 : 0.4;
    ctx.fillStyle = "#e1a35e";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1, size * 0.1), 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = night ? 0.22 : 0.1;
    ctx.fillStyle = "#e8b56b";
    ctx.beginPath();
    ctx.arc(0, 0, size * 0.34 * flicker, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

export function drawGoblinTide(ctx, canvas, camera, zoom, tick) {
    drawnWaves = 0;
    drawnScars = 0;
    drawnFigures = 0;
    drawnTrails = 0;
    const model = state.goblinTide;
    if (!ctx || !canvas || !model || !Array.isArray(model.waves)) return 0;
    const tilePx = CELL * Number(zoom || 1);
    if (!(tilePx > 0)) return 0;
    const night = (Number(state.timeOfDay) || 12) < 6.2 || (Number(state.timeOfDay) || 12) > 20.2;
    const margin = tilePx * 2;
    ctx.save();
    const scars = model.scars || [];
    const scarLimit = Math.min(96, scars.length);
    for (let scarIndex = 0; scarIndex < scarLimit; scarIndex++) {
        const scar = scars[scarIndex];
        if (!exploredAt(scar.x, scar.y)) continue;
        const px = scar.x * tilePx - camera.x + tilePx * 0.5;
        const py = scar.y * tilePx - camera.y + tilePx * 0.5;
        if (px < -margin || py < -margin || px > canvas.width + margin || py > canvas.height + margin) continue;
        drawScar(ctx, scar, px, py, Math.max(3, tilePx * 0.8), night);
        drawnScars += 1;
    }
    for (const wave of model.waves) {
        if (!wave || wave.stage === "broken") continue;
        const px = Number(wave.x) * tilePx - camera.x + tilePx * 0.5;
        const py = Number(wave.y) * tilePx - camera.y + tilePx * 0.5;
        if (px < -margin * 3 || py < -margin * 3 || px > canvas.width + margin * 3 || py > canvas.height + margin * 3) continue;
        if (!exploredAt(wave.x, wave.y)) continue;
        const trailPoints = drawTrail(ctx, wave, camera, zoom, night);
        if (trailPoints > 0) drawnTrails += 1;
        for (const node of wave.route || []) {
            if (node.kind === "ford" && exploredAt(node.x, node.y)) drawFord(ctx, node, camera, zoom, night);
        }
        drawRoute(ctx, wave, camera, zoom, night);
        drawnWaves += 1;
        const tribe = goblinTribe(wave.tribeId);
        if (wave.stage === "camped" || wave.stage === "settling") {
            drawCamp(ctx, wave, px, py - tilePx * 0.12, Math.max(5, tilePx * 0.9), tribe, night, tick);
        }
        drawBanner(ctx, wave, px, py, Math.max(5, tilePx), tribe, zoom);
        // A little trampled ground under the column; the figures themselves
        // are tiny silhouettes, so the patch gives the eye a place to land.
        ctx.save();
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = "#6b5a3d";
        ctx.beginPath();
        ctx.ellipse(px, py + tilePx * 0.08, tilePx * 0.5, tilePx * 0.27, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        const figures = Math.min(24, Math.max(6, Math.round(wave.population / 6)));
        for (let index = 0; index < figures; index++) {
            const angle = index * 2.399 + Number(wave.serial) * 0.8;
            const radius = tilePx * (0.16 + hashUnit(index, wave.serial, 0x484f5244) * 0.42);
            const figureSize = Math.max(2.4, Math.min(8, tilePx * (0.24 + hashUnit(index, 3, 0x53495a45) * 0.13)));
            drawGoblinFigure(
                ctx,
                px + Math.cos(angle) * radius,
                py + Math.sin(angle) * radius * 0.55,
                figureSize,
                tribe,
                index,
                tick
            );
            drawnFigures += 1;
        }
        if (zoom >= 0.9) {
            const labelX = px + Math.max(8, tilePx * 0.34);
            const labelY = py - Math.max(14, tilePx * 0.76);
            ctx.globalAlpha = 0.96;
            ctx.font = "700 9px Georgia, serif";
            ctx.lineWidth = 3;
            ctx.strokeStyle = "rgba(238, 225, 190, 0.86)";
            ctx.strokeText(String(wave.name || "Goblin tide").toUpperCase(), labelX, labelY);
            ctx.fillStyle = "rgba(38, 31, 20, 0.94)";
            ctx.fillText(String(wave.name || "Goblin tide").toUpperCase(), labelX, labelY);
            ctx.globalAlpha = 0.9;
            ctx.font = "700 8px ui-monospace, monospace";
            ctx.strokeStyle = "rgba(238, 225, 190, 0.8)";
            ctx.strokeText(Math.round(wave.population) + " · " + String(wave.stage || "").toUpperCase(), labelX, labelY + 10);
            ctx.fillStyle = tribe.colour;
            ctx.fillText(Math.round(wave.population) + " · " + String(wave.stage || "").toUpperCase(), labelX, labelY + 10);
        }
    }
    ctx.restore();
    return drawnWaves;
}
