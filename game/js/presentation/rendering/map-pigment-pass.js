// Hand-inked pigment accents for the world map.
//
// This pass is deliberately procedural rather than a substitute asset pack:
// it adds irregular watercolor-like washes and sparse pen marks to the existing
// terrain raster while leaving world simulation, biome placement and the
// established Canvas/WebGL ground materials untouched.
const PALETTES = Object.freeze({
    grass: Object.freeze({
        wash: "rgba(132, 157, 91, 0.20)",
        washLight: "rgba(198, 190, 125, 0.15)",
        ink: "rgba(57, 78, 43, 0.58)",
        light: "rgba(223, 218, 163, 0.56)",
    }),
    forest: Object.freeze({
        wash: "rgba(81, 112, 67, 0.23)",
        washLight: "rgba(154, 157, 99, 0.16)",
        ink: "rgba(45, 67, 42, 0.62)",
        light: "rgba(195, 190, 129, 0.48)",
    }),
    desert: Object.freeze({
        wash: "rgba(190, 145, 83, 0.20)",
        washLight: "rgba(231, 195, 126, 0.18)",
        ink: "rgba(119, 89, 52, 0.55)",
        light: "rgba(244, 221, 169, 0.62)",
    }),
    rock: Object.freeze({
        wash: "rgba(119, 117, 105, 0.20)",
        washLight: "rgba(184, 173, 148, 0.16)",
        ink: "rgba(67, 65, 58, 0.62)",
        light: "rgba(224, 214, 188, 0.56)",
    }),
    wetland: Object.freeze({
        wash: "rgba(71, 112, 91, 0.21)",
        washLight: "rgba(145, 163, 121, 0.15)",
        ink: "rgba(43, 74, 63, 0.58)",
        light: "rgba(196, 209, 165, 0.52)",
    }),
    snow: Object.freeze({
        wash: "rgba(159, 185, 190, 0.20)",
        washLight: "rgba(239, 242, 229, 0.30)",
        ink: "rgba(90, 112, 119, 0.50)",
        light: "rgba(255, 255, 250, 0.76)",
    }),
    water: Object.freeze({
        wash: "rgba(93, 139, 143, 0.12)",
        washLight: "rgba(203, 222, 211, 0.16)",
        ink: "rgba(55, 96, 102, 0.48)",
        light: "rgba(238, 241, 220, 0.72)",
    }),
});

function unit(seed, salt) {
    let value = (Number(seed) >>> 0) ^ Math.imul((salt + 1) >>> 0, 0x9e3779b1);
    value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
    value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
    value ^= value >>> 16;
    return (value >>> 0) / 4294967296;
}

export function mapPigmentMaterial(height, moisture, temperature, seaLevel = 0.33) {
    const h = Number(height);
    const m = Number(moisture);
    const t = Number(temperature);
    const sea = Number.isFinite(Number(seaLevel)) ? Number(seaLevel) : 0.33;
    if (!Number.isFinite(h) || !Number.isFinite(m) || !Number.isFinite(t)) return "grass";
    if (h < sea) return "water";
    if (t < 0.22) return "snow";
    if (h > 0.88) return "rock";
    if (m > 0.82 && h < sea + 0.12) return "wetland";
    if (m < 0.24 && t > 0.52) return "desert";
    if (m > 0.66) return "forest";
    return "grass";
}

function organicWash(ctx, cx, cy, rx, ry, seed, fill, outline, lineWidth) {
    ctx.beginPath();
    const firstRadius = 0.76 + unit(seed, 31) * 0.42;
    const secondRadius = 0.76 + unit(seed, 32) * 0.42;
    const firstX = cx + rx * firstRadius;
    const firstY = cy;
    const secondAngle = Math.PI * 2 / 8;
    const secondX = cx + Math.cos(secondAngle) * rx * secondRadius;
    const secondY = cy + Math.sin(secondAngle) * ry * secondRadius;
    ctx.moveTo((firstX + secondX) * 0.5, (firstY + secondY) * 0.5);
    for (let i = 0; i < 8; i++) {
        const angle = Math.PI * 2 * i / 8;
        const nextAngle = Math.PI * 2 * ((i + 1) % 8) / 8;
        const currentRadius = 0.76 + unit(seed, i + 31) * 0.42;
        const nextRadius = 0.76 + unit(seed, ((i + 1) % 8) + 31) * 0.42;
        const x = cx + Math.cos(angle) * rx * currentRadius;
        const y = cy + Math.sin(angle) * ry * currentRadius;
        const nextX = cx + Math.cos(nextAngle) * rx * nextRadius;
        const nextY = cy + Math.sin(nextAngle) * ry * nextRadius;
        ctx.quadraticCurveTo(x, y, (x + nextX) * 0.5, (y + nextY) * 0.5);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (outline) {
        ctx.strokeStyle = outline;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
    }
}

export function drawMapPigment(ctx, px, py, cellPx, seed, material, zoom = 1) {
    const palette = PALETTES[material] || PALETTES.grass;
    if (!ctx || !(cellPx >= 14) || !(zoom >= 0.72)) return false;
    const cx = px + cellPx * (0.22 + unit(seed,1) * 0.56);
    const cy = py + cellPx * (0.24 + unit(seed,2) * 0.50);
    const rx = cellPx * (0.16 + unit(seed,3) * 0.10);
    const ry = cellPx * (0.09 + unit(seed,4) * 0.08);
    const line = Math.max(0.55, cellPx * 0.012);
    ctx.save();
    try {
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (material === "water") {
            // Water stays open and quiet: only fine hand-drawn ripples, never
            // land pigment blobs or a per-cell outline.
            ctx.strokeStyle = palette.light;
            ctx.lineWidth = Math.max(0.65, cellPx * 0.018);
            for (let i = 0; i < 2; i++) {
                const x = px + cellPx * (0.18 + unit(seed,10 + i) * 0.50);
                const y = py + cellPx * (0.28 + unit(seed,12 + i) * 0.46);
                const w = cellPx * (0.12 + unit(seed,14 + i) * 0.12);
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.quadraticCurveTo(x + w * 0.45, y - cellPx * 0.025, x + w, y);
                ctx.stroke();
            }
            return true;
        }

        // Two translucent, offset washes create a pigment edge rather than a
        // repeated oval stamp. Their control points are world-seed stable.
        organicWash(ctx, cx, cy, rx, ry, seed, palette.wash, palette.ink, line);
        organicWash(ctx, cx - rx * 0.12, cy - ry * 0.18, rx * 0.58, ry * 0.54,
            seed ^ 0x45d9f3b, palette.washLight, null, line);

        if (material === "desert") {
            ctx.strokeStyle = palette.light;
            ctx.lineWidth = Math.max(0.55, cellPx * 0.014);
            for (let i = 0; i < 3; i++) {
                const x = cx - rx * 0.55 + i * rx * 0.36;
                const y = cy + ry * (0.18 + i * 0.08);
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.quadraticCurveTo(x + rx * 0.25, y - ry * 0.14, x + rx * 0.55, y + ry * 0.03);
                ctx.stroke();
            }
        } else if (material === "rock") {
            ctx.strokeStyle = palette.ink;
            ctx.lineWidth = Math.max(0.65, cellPx * 0.016);
            ctx.beginPath();
            ctx.moveTo(cx - rx * 0.35, cy - ry * 0.12);
            ctx.lineTo(cx - rx * 0.05, cy + ry * 0.10);
            ctx.lineTo(cx + rx * 0.10, cy - ry * 0.30);
            ctx.moveTo(cx + rx * 0.20, cy + ry * 0.12);
            ctx.lineTo(cx + rx * 0.44, cy + ry * 0.28);
            ctx.stroke();
            for (let i = 0; i < 2; i++) {
                const hx = cx + (unit(seed,20 + i) - 0.5) * rx;
                const hy = cy + (unit(seed,22 + i) - 0.5) * ry;
                ctx.beginPath();
                ctx.moveTo(hx, hy);
                ctx.lineTo(hx + rx * 0.16, hy - ry * 0.12);
                ctx.stroke();
            }
        } else if (material === "wetland") {
            ctx.strokeStyle = palette.ink;
            ctx.lineWidth = Math.max(0.65, cellPx * 0.014);
            for (let i = 0; i < 3; i++) {
                const x = cx + (unit(seed,30 + i) - 0.5) * rx * 1.2;
                const y = cy + ry * 0.35;
                const h = ry * (0.5 + unit(seed,34 + i) * 0.55);
                ctx.beginPath();
                ctx.moveTo(x, y);
                ctx.quadraticCurveTo(x - cellPx * 0.025, y - h * 0.6, x + cellPx * 0.025, y - h);
                ctx.stroke();
            }
        } else if (material === "snow") {
            ctx.strokeStyle = palette.light;
            ctx.lineWidth = Math.max(0.8, cellPx * 0.022);
            ctx.beginPath();
            ctx.moveTo(cx - rx * 0.72, cy + ry * 0.15);
            ctx.quadraticCurveTo(cx - rx * 0.08, cy - ry * 0.35, cx + rx * 0.68, cy - ry * 0.02);
            ctx.stroke();
            ctx.strokeStyle = palette.ink;
            ctx.lineWidth = Math.max(0.5, cellPx * 0.010);
            ctx.beginPath();
            ctx.moveTo(cx - rx * 0.25, cy + ry * 0.42);
            ctx.quadraticCurveTo(cx + rx * 0.10, cy + ry * 0.25, cx + rx * 0.48, cy + ry * 0.37);
            ctx.stroke();
        } else {
            // Small leaf/grass marks are deliberately grouped around the wash;
            // this reads as an illustrated patch, not a regular per-tile grid.
            ctx.strokeStyle = palette.ink;
            ctx.lineWidth = Math.max(0.65, cellPx * 0.018);
            for (let i = 0; i < 3; i++) {
                const x = cx + (unit(seed,40 + i) - 0.5) * rx * 1.2;
                const y = cy + (unit(seed,44 + i) - 0.5) * ry * 1.1;
                const h = cellPx * (0.035 + unit(seed,48 + i) * 0.045);
                ctx.beginPath();
                ctx.moveTo(x, y + h);
                ctx.quadraticCurveTo(x + (unit(seed,52 + i) - 0.5) * h, y + h * 0.25, x + (unit(seed,56 + i) - 0.5) * h * 2, y - h);
                ctx.stroke();
            }
            ctx.fillStyle = palette.light;
            for (let i = 0; i < 2; i++) {
                const x = cx + (unit(seed,60 + i) - 0.5) * rx * 1.4;
                const y = cy + (unit(seed,62 + i) - 0.5) * ry * 1.4;
                ctx.beginPath();
                ctx.ellipse(x, y, Math.max(0.7, cellPx * 0.018), Math.max(0.45, cellPx * 0.012), unit(seed,64 + i), 0, Math.PI * 2);
                ctx.fill();
            }
        }
    } finally {
        ctx.restore();
    }
    return true;
}

export function mapPigmentPaletteNames() {
    return Object.keys(PALETTES);
}
