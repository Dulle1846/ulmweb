// Original illustrated ground finish for Kings & Cards.
//
// This pass adds small, deterministic pigment washes and dry-brush marks to
// the existing terrain floor. It uses no external artwork or image textures;
// every mark is drawn by the production Canvas2D renderer and is anchored to
// the world tile so it cannot shimmer or move when the camera pans.

const clamp01 = value => Math.max(0, Math.min(1, Number(value) || 0));

function hash32(seed, salt) {
    let value = (Math.imul((seed >>> 0) ^ salt, 0x45d9f3b) + 0x27100001) >>> 0;
    value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
    value = Math.imul(value ^ (value >>> 16), 0x45d9f3b) >>> 0;
    return (value ^ (value >>> 16)) >>> 0;
}

function unit(seed, salt) {
    return hash32(seed, salt) / 0xffffffff;
}

export function illustratedGroundProfile(seed, moisture, temperature, season = null) {
    const wet = clamp01(moisture);
    const warmth = clamp01(temperature);
    const snow = clamp01(season?.snowCover);
    const seasonIndex = Number(season?.season);
    const autumn = seasonIndex === 2 && snow < 0.2;
    const winter = snow > 0.2 || (seasonIndex === 3 && warmth < 0.48);
    const dry = wet < 0.28 && !winter && !autumn;
    const palette = winter
        ? { wash: "116,132,132", shade: "76,91,88", light: "218,226,216", fleck: "238,242,230" }
        : autumn
            ? { wash: "157,111,55", shade: "103,72,37", light: "218,174,99", fleck: "183,92,42" }
            : dry
                ? { wash: "167,145,86", shade: "111,91,50", light: "221,198,135", fleck: "170,121,55" }
                : wet > 0.58
                    ? { wash: "71,111,61", shade: "34,70,42", light: "151,178,104", fleck: "197,184,113" }
                    : { wash: "105,133,72", shade: "50,83,45", light: "177,190,117", fleck: "219,193,113" };
    return {
        palette,
        patchCount: 2 + Math.floor(unit(seed, 11) * 2),
        fleckCount: 2 + Math.floor(unit(seed, 17) * 4),
        angle: (unit(seed, 23) - 0.5) * 0.7,
        scale: 0.78 + unit(seed, 29) * 0.42,
        snow,
        wet,
    };
}

// Draw only at the close terrain-detail tier. The few Bézier shapes are
// deliberately irregular: soft pigment underprints, a broken dry-brush edge
// and sparse flecks, rather than a repeating tile stamp or a noisy full-screen
// texture. All random-looking choices come from the stable world-tile seed.
export function drawIllustratedGround(ctx, px, py, cellPx, seed, moisture, temperature, season = null) {
    if (!ctx || !(cellPx >= 18)) return false;
    const profile = illustratedGroundProfile(seed, moisture, temperature, season);
    const { palette } = profile;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    for (let i = 0; i < profile.patchCount; i++) {
        const x = px + cellPx * (0.18 + unit(seed, 101 + i * 7) * 0.64);
        const y = py + cellPx * (0.22 + unit(seed, 103 + i * 7) * 0.60);
        const rx = cellPx * (0.09 + unit(seed, 107 + i * 7) * 0.08) * profile.scale;
        const ry = cellPx * (0.035 + unit(seed, 109 + i * 7) * 0.035) * profile.scale;
        const tilt = profile.angle + (unit(seed, 113 + i * 7) - 0.5) * 0.55;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(tilt);
        ctx.beginPath();
        ctx.moveTo(-rx, 0);
        ctx.quadraticCurveTo(-rx * 0.72, -ry * 1.25, -rx * 0.08, -ry * 0.72);
        ctx.quadraticCurveTo(rx * 0.72, -ry * 1.35, rx, -ry * 0.05);
        ctx.quadraticCurveTo(rx * 0.48, ry * 1.05, -rx * 0.28, ry * 0.72);
        ctx.quadraticCurveTo(-rx * 0.86, ry * 0.72, -rx, 0);
        ctx.closePath();
        ctx.fillStyle = `rgba(${palette.wash},${0.10 + profile.wet * 0.045})`;
        ctx.fill();
        ctx.strokeStyle = `rgba(${palette.light},0.24)`;
        ctx.lineWidth = Math.max(0.7, cellPx * 0.014);
        ctx.beginPath();
        ctx.moveTo(-rx * 0.56, -ry * 0.22);
        ctx.quadraticCurveTo(-rx * 0.05, -ry * 0.82, rx * 0.52, -ry * 0.30);
        ctx.stroke();
        ctx.restore();
    }

    // Broken short strokes add a dry-brush edge and a little pigment pooling.
    for (let i = 0; i < 2; i++) {
        const x = px + cellPx * (0.18 + unit(seed, 151 + i * 13) * 0.62);
        const y = py + cellPx * (0.25 + unit(seed, 157 + i * 13) * 0.55);
        const length = cellPx * (0.10 + unit(seed, 163 + i * 13) * 0.12);
        const bend = (unit(seed, 167 + i * 13) - 0.5) * cellPx * 0.07;
        ctx.strokeStyle = `rgba(${palette.shade},0.22)`;
        ctx.lineWidth = Math.max(0.75, cellPx * 0.018);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + length * 0.48, y + bend, x + length, y + bend * 0.35);
        ctx.stroke();
    }

    if (!profile.snow) {
        for (let i = 0; i < profile.fleckCount; i++) {
            const x = px + cellPx * (0.12 + unit(seed, 181 + i * 5) * 0.76);
            const y = py + cellPx * (0.14 + unit(seed, 191 + i * 5) * 0.72);
            const radius = Math.max(0.45, cellPx * (0.008 + unit(seed, 197 + i * 5) * 0.009));
            ctx.fillStyle = `rgba(${palette.fleck},0.40)`;
            ctx.beginPath();
            ctx.ellipse(x, y, radius * 1.35, radius * 0.72, profile.angle, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    ctx.restore();
    return true;
}


// Fine crown accents bring the existing species silhouettes into the same
// illustrated atlas language without replacing their ecology-specific shapes.
// This pass is limited to close and mid zoom; the far canopy mottle keeps its
// own cheaper LOD. All accents are derived from the tree's stable point seeds.
export function drawIllustratedTreeFinish(ctx, px, py, cellPx, s1, s2, s3, zoom, stand = null) {
    if (!ctx || !(cellPx >= 22) || !(zoom >= 0.58)) return false;
    const seed = hash32(Math.floor((Number(s1) || 0) * 0x7fffffff), Math.floor((Number(s2) || 0) * 0x7fffffff));
    const scale = cellPx / 48;
    const crownX = px;
    const crownY = py - 4.0 * scale;
    const radiusX = (4.4 + unit(seed, 31) * 1.4) * scale;
    const radiusY = (3.5 + unit(seed, 37) * 1.2) * scale;
    const hue = stand?.forest ? (unit(seed, 41) > 0.5 ? "221,211,145" : "177,194,111") : "214,194,125";
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Broken rim marks suggest a hand-inked crown edge, not a closed vector
    // outline. Their sparse placement leaves the existing leaf painting clear.
    for (let i = 0; i < 3; i++) {
        const angle = unit(seed, 47 + i * 7) * Math.PI * 2;
        const start = 0.78 + unit(seed, 53 + i * 7) * 0.08;
        const end = start + 0.08 + unit(seed, 59 + i * 7) * 0.06;
        const x1 = crownX + Math.cos(angle) * radiusX * start;
        const y1 = crownY + Math.sin(angle) * radiusY * start;
        const x2 = crownX + Math.cos(angle + 0.11) * radiusX * end;
        const y2 = crownY + Math.sin(angle + 0.11) * radiusY * end;
        ctx.strokeStyle = "rgba(48,63,38,0.28)";
        ctx.lineWidth = Math.max(0.65, 0.55 * scale);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo((x1 + x2) * 0.5, (y1 + y2) * 0.5 - scale * 0.35, x2, y2);
        ctx.stroke();
    }
    // Two tiny pigment glints add leaf variation without becoming a repeated
    // dot texture. The world point seed makes them stable across camera pans.
    for (let i = 0; i < 2; i++) {
        const angle = unit(seed, 67 + i * 11) * Math.PI * 2;
        const distance = 0.22 + unit(seed, 71 + i * 11) * 0.34;
        const x = crownX + Math.cos(angle) * radiusX * distance;
        const y = crownY + Math.sin(angle) * radiusY * distance;
        ctx.fillStyle = `rgba(${hue},0.34)`;
        ctx.beginPath();
        ctx.ellipse(x, y, Math.max(0.65, scale * 0.72), Math.max(0.45, scale * 0.42), angle, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
    return true;
}


// A restrained ink facet and a few mineral flecks make rock silhouettes read
// like painted map symbols while preserving the original geology colours.
export function drawIllustratedRockFinish(ctx, px, py, cellPx, zoom, snowy, seed = 0) {
    if (!ctx || !(cellPx >= 20) || !(zoom >= 0.62)) return false;
    const scale = cellPx / 48;
    const h = hash32(seed >>> 0, 83);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = snowy ? "rgba(54,68,72,0.44)" : "rgba(42,43,38,0.46)";
    ctx.lineWidth = Math.max(0.65, 0.62 * scale);
    ctx.beginPath();
    ctx.moveTo(px - 5.2 * scale, py - 4.1 * scale);
    ctx.lineTo(px - 1.0 * scale, py - 7.0 * scale);
    ctx.lineTo(px + 3.8 * scale, py - 4.6 * scale);
    ctx.stroke();
    ctx.strokeStyle = snowy ? "rgba(239,245,242,0.54)" : "rgba(204,199,177,0.42)";
    ctx.beginPath();
    ctx.moveTo(px - 5.6 * scale, py + 1.4 * scale);
    ctx.quadraticCurveTo(px - 2.8 * scale, py - 1.5 * scale, px - 0.8 * scale, py - 3.2 * scale);
    ctx.stroke();
    for (let i = 0; i < 2; i++) {
        const x = px + (unit(h, 89 + i * 5) - 0.5) * 9 * scale;
        const y = py + (unit(h, 97 + i * 5) - 0.5) * 6 * scale;
        ctx.fillStyle = snowy ? "rgba(245,248,244,0.42)" : "rgba(224,216,190,0.38)";
        ctx.beginPath();
        ctx.ellipse(x, y, Math.max(0.5, 0.55 * scale), Math.max(0.4, 0.35 * scale), 0.3, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
    return true;
}


// Broken shoreline hatching ties the coast into the same ink-and-pigment
// language as the ground, without changing the underlying water geometry.
export function drawIllustratedCoastFinish(ctx, points, cellPx, seed = 0) {
    if (!ctx || !Array.isArray(points) || points.length < 2 || !(cellPx >= 10)) return false;
    const a = points[0], b = points[1];
    const dx = b.x - a.x, dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    if (!(length > 1)) return false;
    const nx = -dy / length, ny = dx / length;
    const count = Math.max(2, Math.min(7, Math.floor(length / Math.max(8, cellPx * 0.7))));
    ctx.save();
    ctx.lineCap = "round";
    for (let i = 0; i < count; i++) {
        const t = (i + 0.35 + unit(seed, 211 + i * 7) * 0.3) / count;
        const x = a.x + dx * t, y = a.y + dy * t;
        const span = cellPx * (0.055 + unit(seed, 223 + i * 7) * 0.045);
        ctx.strokeStyle = i % 2 ? "rgba(238,222,177,0.42)" : "rgba(38,53,43,0.30)";
        ctx.lineWidth = Math.max(0.65, cellPx * 0.012);
        ctx.beginPath();
        ctx.moveTo(x - nx * span * 0.25, y - ny * span * 0.25);
        ctx.lineTo(x + nx * span, y + ny * span);
        ctx.stroke();
    }
    ctx.restore();
    return true;
}
