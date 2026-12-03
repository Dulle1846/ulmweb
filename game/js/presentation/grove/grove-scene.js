// ═══════════════════════════════════════════════════════════════
//  GROVE SCENE — a small, bounded living diorama
// ═══════════════════════════════════════════════════════════════
//
// Every mark is made from the specimen seed. The scene never queries the
// simulation, allocates unbounded particles or schedules timers; the host
// element owns the single animation clock and calls this once per painted
// frame.

import { GROVE_COMPANION_SLOTS } from './grove-art-data.js';

const VW = 1000;
const VH = 560;

const SEASON_SKY = {
    spring: ["#8ebbd3", "#d8e4d6", "#f3e5c9"],
    summer: ["#6da4ca", "#b7d2d3", "#f4e3bb"],
    autumn: ["#a9a9b4", "#d8b58e", "#f4d7a2"],
    winter: ["#8da8b7", "#c8d7dd", "#edf2f2"],
};
const NIGHT_SKY = ["#0d1c2b", "#1d3042", "#38485a"];
const SEASON_GROUND = {
    spring: ["#5d7444", "#7d9558", "#435c38"],
    summer: ["#5b7438", "#849a4d", "#3e572f"],
    autumn: ["#79613a", "#a47c48", "#54452f"],
    winter: ["#a7b5b3", "#c9d3cf", "#7d8e8b"],
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;

function hash(seed, salt = 0) {
    let value = (Math.floor(number(seed, 1)) ^ Math.imul(salt + 1, 0x9e3779b1)) >>> 0;
    value ^= value >>> 16;
    value = Math.imul(value, 0x7feb352d) >>> 0;
    value ^= value >>> 15;
    value = Math.imul(value, 0x846ca68b) >>> 0;
    value ^= value >>> 16;
    return (value >>> 0) / 4294967296;
}

function seasonPalette(season, night) {
    if (night) return { sky: NIGHT_SKY, ground: ["#27362d", "#3e5037", "#17251f"], night: true };
    return { sky: SEASON_SKY[season] || SEASON_SKY.summer, ground: SEASON_GROUND[season] || SEASON_GROUND.summer, night: false };
}

function roundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
}

function drawCloud(ctx, x, y, scale, alpha) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = "#fff6e3";
    ctx.beginPath();
    ctx.ellipse(x, y, 58 * scale, 17 * scale, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 38 * scale, y + 5 * scale, 36 * scale, 13 * scale, 0, 0, Math.PI * 2);
    ctx.ellipse(x + 34 * scale, y + 3 * scale, 42 * scale, 12 * scale, 0, 0, Math.PI * 2);
    ctx.ellipse(x - 6 * scale, y - 12 * scale, 30 * scale, 18 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawSky(ctx, width, height, specimen, time, night) {
    const palette = seasonPalette(specimen.season, night);
    const sky = ctx.createLinearGradient(0, 0, 0, height);
    sky.addColorStop(0, palette.sky[0]);
    sky.addColorStop(0.58, palette.sky[1]);
    sky.addColorStop(1, palette.sky[2]);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    const seed = specimen.seed;
    if (night) {
        for (let i = 0; i < 42; i++) {
            const x = hash(seed, i * 3 + 1) * width;
            const y = hash(seed, i * 3 + 2) * height * 0.58;
            const twinkle = 0.46 + 0.4 * Math.sin(time * 1.5 + i * 1.7);
            ctx.globalAlpha = 0.35 + twinkle * 0.55;
            ctx.fillStyle = i % 5 === 0 ? "#f4dfae" : "#dfeaf2";
            ctx.fillRect(x, y, i % 7 === 0 ? 2.4 : 1.4, i % 7 === 0 ? 2.4 : 1.4);
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = "#f1e5c4";
        ctx.beginPath();
        ctx.arc(width * 0.76, height * 0.16, 28, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = palette.sky[0];
        ctx.beginPath();
        ctx.arc(width * 0.76 + 13, height * 0.16 - 9, 26, 0, Math.PI * 2);
        ctx.fill();
    } else {
        const hour = clamp(number(specimen.hour, 10), 5, 21);
        const sunX = width * (0.13 + (hour - 5) / 16 * 0.74);
        const sunY = height * (0.48 - Math.sin((hour - 5) / 16 * Math.PI) * 0.31);
        const glow = ctx.createRadialGradient(sunX, sunY, 3, sunX, sunY, 145);
        glow.addColorStop(0, "rgba(255,246,207,0.94)");
        glow.addColorStop(0.18, "rgba(255,233,167,0.42)");
        glow.addColorStop(1, "rgba(255,233,167,0)");
        ctx.fillStyle = glow;
        ctx.fillRect(sunX - 150, sunY - 150, 300, 300);
        ctx.fillStyle = "#fff3c9";
        ctx.beginPath();
        ctx.arc(sunX, sunY, 20, 0, Math.PI * 2);
        ctx.fill();
    }

    for (let i = 0; i < 4; i++) {
        const speed = 2.1 + i * 0.7;
        const x = ((time * speed + hash(seed, i + 40) * width * 1.6) % (width + 280)) - 140;
        drawCloud(ctx, x, height * (0.17 + i * 0.055), 0.55 + hash(seed, i + 50) * 0.7,
            night ? 0.08 : 0.24 + hash(seed, i + 60) * 0.18);
    }
}

function hillPath(ctx, width, height, baseY, amplitude, seed, salt) {
    ctx.beginPath();
    ctx.moveTo(-20, height);
    ctx.lineTo(-20, baseY);
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
        const x = (i / steps) * (width + 40) - 20;
        const y = baseY - (hash(seed, salt + i) - 0.5) * amplitude
            - Math.sin(i * 0.9 + hash(seed, salt) * Math.PI) * amplitude * 0.45;
        ctx.lineTo(x, y);
    }
    ctx.lineTo(width + 20, height);
    ctx.closePath();
}

function drawHills(ctx, width, height, specimen, time, night) {
    const seed = specimen.seed;
    const far = night ? "#1b2b32" : "#71847a";
    const mid = night ? "#22382f" : "#556c54";
    const near = night ? "#2b4031" : "#415b3c";
    ctx.globalAlpha = night ? 0.72 : 0.42;
    hillPath(ctx, width, height, 312, 42, seed, 2);
    ctx.fillStyle = far;
    ctx.fill();
    ctx.globalAlpha = night ? 0.8 : 0.55;
    hillPath(ctx, width, height, 342, 32, seed, 9);
    ctx.fillStyle = mid;
    ctx.fill();
    ctx.globalAlpha = 1;
    hillPath(ctx, width, height, 376, 22, seed, 17);
    ctx.fillStyle = near;
    ctx.fill();

    // A distant treeline is drawn as a sparse silhouette, not another image
    // pass. It gives the horizon depth without competing with the hero tree.
    ctx.globalAlpha = night ? 0.85 : 0.5;
    ctx.fillStyle = night ? "#12231d" : "#314b37";
    for (let i = 0; i < 38; i++) {
        const x = hash(seed, i + 90) * width;
        const base = 374 - hash(seed, i + 120) * 12;
        const h = 14 + hash(seed, i + 150) * 24;
        const w = 7 + hash(seed, i + 180) * 13;
        ctx.beginPath();
        ctx.moveTo(x, base - h);
        ctx.lineTo(x + w * 0.5, base);
        ctx.lineTo(x - w * 0.5, base);
        ctx.closePath();
        ctx.fill();
    }
    ctx.globalAlpha = 1;
}

function drawGround(ctx, width, height, specimen, time, night) {
    const palette = seasonPalette(specimen.season, night);
    const ground = ctx.createLinearGradient(0, 376, 0, height);
    ground.addColorStop(0, palette.ground[0]);
    ground.addColorStop(0.58, palette.ground[1]);
    ground.addColorStop(1, palette.ground[2]);
    ctx.fillStyle = ground;
    ctx.beginPath();
    ctx.moveTo(0, 392);
    ctx.quadraticCurveTo(width * 0.42, 376, width, 388);
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    ctx.fill();

    ctx.globalAlpha = night ? 0.18 : 0.34;
    ctx.fillStyle = "#d9c58e";
    ctx.beginPath();
    ctx.ellipse(width * 0.53, 447, 338, 42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;

    // Deterministic tussocks give the clearing a sense of scale and catch the
    // eye with slow motion even while the tree's eight-frame loop is resting.
    ctx.strokeStyle = night ? "#5f7354" : "#3c5833";
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 48; i++) {
        const x = hash(specimen.seed, i + 220) * width;
        const y = 438 + hash(specimen.seed, i + 250) * 92;
        const h = 4 + hash(specimen.seed, i + 280) * 11;
        const wander = Math.sin(time * 1.8 + i * 2.3) * (1.4 + specimen.wind * 2.6);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + wander * 0.35, y - h * 0.55, x + wander, y - h);
        ctx.stroke();
    }
}

function drawGroundArt(ctx, groundArt, specimen, time, frame, compact) {
    if (!groundArt?.length) return;
    const anchorY = 505;
    const scale = compact ? 1.5 : 2.75;
    const placements = compact
        ? [{ id: 0, x: 120 }, { id: 1, x: 880 }]
        : [{ id: 0, x: 125 }, { id: 1, x: 785 }, { id: 2, x: 900 }, { id: 3, x: 300 }, { id: 0, x: 670 }];
    ctx.save();
    try {
        for (let p = 0; p < placements.length; p++) {
            const source = groundArt[placements[p].id % groundArt.length];
            if (!source?.image) continue;
            const frameWidth = Math.max(1, Number(source.frameW) || source.w);
            const current = (frame + p * 2) % Math.max(1, Number(source.frames) || 1);
            ctx.save();
            try {
                ctx.globalAlpha = 0.82;
                ctx.imageSmoothingEnabled = false;
                ctx.translate(placements[p].x, anchorY + (p % 2) * 12);
                ctx.scale(scale, scale);
                ctx.drawImage(source.image, current * frameWidth, 0, frameWidth, source.h,
                    -source.pivotX, -source.pivotY, frameWidth, source.h);
            } finally {
                ctx.restore();
            }
        }
    } finally {
        ctx.restore();
    }
}

function drawArtShadow(ctx, art, specimen, anchorX, anchorY, frame, scaleX, scaleY, time) {
    if (!art?.shadow) return;
    ctx.save();
    ctx.globalAlpha = 0.22;
    ctx.imageSmoothingEnabled = false;
    ctx.translate(anchorX + 10 + Math.sin(time * 0.7) * 1.5, anchorY + 2);
    ctx.scale(scaleX * 0.94, scaleY * 0.46);
    ctx.rotate(-0.015);
    const fw = art.width;
    ctx.drawImage(art.shadow, (frame % art.frames) * fw, 0, fw, art.height,
        -art.pivotX, -art.pivotY, fw, art.height);
    ctx.restore();
}

function drawTopologyBranch(ctx, startX, startY, controlX, controlY, endX, endY, width1, width2, fill, highlight, texture = null) {
    const dx = endX - startX;
    const dy = endY - startY;
    const length = Math.max(0.001, Math.hypot(dx, dy));
    const nx = -dy / length;
    const ny = dx / length;
    const half1 = Math.max(0.2, width1 * 0.5);
    const half2 = Math.max(0.16, width2 * 0.5);
    ctx.beginPath();
    ctx.moveTo(startX + nx * half1, startY + ny * half1);
    ctx.quadraticCurveTo(controlX + nx * (half1 + half2) * 0.5, controlY + ny * (half1 + half2) * 0.5,
        endX + nx * half2, endY + ny * half2);
    ctx.lineTo(endX - nx * half2, endY - ny * half2);
    ctx.quadraticCurveTo(controlX - nx * (half1 + half2) * 0.5, controlY - ny * (half1 + half2) * 0.5,
        startX - nx * half1, startY - ny * half1);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (texture) {
        ctx.save();
        ctx.globalAlpha *= 0.52;
        ctx.fillStyle = texture;
        ctx.fill();
        ctx.restore();
    }
    if (highlight) {
        ctx.globalAlpha *= 0.34;
        ctx.strokeStyle = highlight;
        ctx.lineWidth = Math.max(0.35, Math.min(half1, half2) * 0.42);
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(controlX, controlY, endX, endY);
        ctx.stroke();
        ctx.globalAlpha /= 0.34;
    }
}

function drawTopologyLeaves(ctx, art, specimen, offsets, time, frame) {
    const topology = specimen.topology;
    const clusters = topology?.clusters;
    const sourceImage = art.leaves || art.tree;
    // The loader pre-masks the authored strip once. Until a deferred seasonal
    // tint finishes, the source strip is still usable through the old clip.
    const image = art.leafMask || sourceImage;
    const patches = art.leafPatches;
    if (!clusters?.length || !image || !patches?.length) return;
    const winter = specimen.season === "winter";
    if (winter && topology.habit !== "conifer") return;
    const wind = clamp(specimen.wind, 0, 1);
    const frames = Math.max(1, art.frames);
    const season = specimen.season;
    const spring = season === "spring";
    // Authored cells are rectangular crops of a hand-drawn canopy. A soft oval
    // clip removes the tile edge while leaving every leaf pixel authored and
    // every cluster free to move with its twig.
    const patchScale = spring ? 1.16 : season === "autumn" ? 1.36 : 1.34;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (const cluster of clusters) {
        const offset = offsets[cluster.branch] || { x: 0, y: 0 };
        const flutter = Math.sin(time * (0.72 + wind * 1.25) + cluster.phase) * wind * 2.8 * (0.45 + cluster.depth * 0.12);
        const lift = Math.cos(time * (0.61 + wind * 0.8) + cluster.phase * 1.4) * wind * 1.25;
        const x = cluster.x + offset.x + flutter;
        const y = cluster.y + offset.y + lift;
        const patch = patches[cluster.variant % patches.length];
        const size = cluster.size * patchScale * (0.92 + cluster.tone * 0.18);
        const sw = patch.sw * size;
        const sh = patch.sh * size;
        const sourceFrame = (frame + cluster.frameOffset) % frames;
        const sx = Math.min(patch.sx, Math.max(0, art.frameW - patch.sw));
        ctx.globalAlpha = (winter ? 0.72 : spring ? 0.84 : 0.95) * (0.88 + cluster.tone * 0.12);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(cluster.angle * 0.18 + Math.sin(time * 0.55 + cluster.phase) * wind * 0.055);
        if (cluster.tone > 0.52) ctx.scale(-1, 1);
        if (!art.leafMask) {
            ctx.beginPath();
            ctx.ellipse(0, 0, sw * 0.56, sh * 0.56, 0, 0, Math.PI * 2);
            ctx.clip();
        }
        ctx.drawImage(
            image,
            sourceFrame * art.frameW + sx,
            patch.sy,
            patch.sw,
            patch.sh,
            -sw * 0.5,
            -sh * 0.62,
            sw,
            sh,
        );
        ctx.restore();
    }
    ctx.restore();

    if (spring) {
        const blossom = specimen.palette?.blossom;
        if (!blossom) return;
        ctx.save();
        ctx.fillStyle = blossom;
        ctx.globalAlpha = 0.82;
        for (const cluster of clusters) {
            if (cluster.tone > 0.34) continue;
            const offset = offsets[cluster.branch] || { x: 0, y: 0 };
            const x = cluster.x + offset.x + Math.sin(time * 0.8 + cluster.phase) * 1.2;
            const y = cluster.y + offset.y - 2.5;
            ctx.beginPath();
            ctx.arc(x, y, 1.5 + cluster.tone * 3.0, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    } else if (season === "autumn") {
        const accent = specimen.palette?.accent;
        if (!accent) return;
        ctx.save();
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.7;
        for (const cluster of clusters) {
            if (cluster.tone < 0.82) continue;
            const offset = offsets[cluster.branch] || { x: 0, y: 0 };
            ctx.beginPath();
            ctx.arc(cluster.x + offset.x + 1.5, cluster.y + offset.y + 1, 1.2, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    }
}

function drawTopology(ctx, art, specimen, time, frame) {
    const topology = specimen.topology;
    if (!topology?.segments?.length) return;
    const wind = clamp(specimen.wind, 0, 1);
    const offsets = new Array(topology.segments.length);
    for (let index = 0; index < topology.segments.length; index++) {
        const segment = topology.segments[index];
        const parentOffset = segment.parent >= 0 ? offsets[segment.parent] : { x: 0, y: 0 };
        const breeze = Math.sin(time * (0.52 + wind * 1.08) + segment.phase)
            * wind * segment.flex * (1.2 + segment.depth * 0.34);
        offsets[index] = {
            x: parentOffset.x * 0.78 + breeze,
            y: parentOffset.y * 0.72 + Math.cos(time * (0.47 + wind * 0.84) + segment.phase * 1.3)
                * wind * segment.flex * 0.34,
        };
    }
    ctx.save();
    // Seasonal sheets keep slightly different pivots. Re-anchor the stable
    // topology to the sheet that is actually on screen so the trunk always
    // meets its shadow and graft limbs, without moving the branches between
    // seasons.
    ctx.translate(art.pivotX - topology.frame.pivotX, art.pivotY - topology.frame.pivotY);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const bark = specimen.palette?.bark || "#4a3828";
    const barkLight = specimen.palette?.barkLight || "#80613e";
    const winter = specimen.season === "winter";
    for (let index = 0; index < topology.segments.length; index++) {
        const segment = topology.segments[index];
        const parentOffset = segment.parent >= 0 ? offsets[segment.parent] : { x: 0, y: 0 };
        const ownOffset = offsets[index];
        const startX = segment.x1 + parentOffset.x;
        const startY = segment.y1 + parentOffset.y;
        const endX = segment.x2 + ownOffset.x;
        const endY = segment.y2 + ownOffset.y;
        const controlX = segment.cx + (parentOffset.x + ownOffset.x) * 0.5;
        const controlY = segment.cy + (parentOffset.y + ownOffset.y) * 0.5;
        // Bark grain and the pale highlight are most of the cost of a branch.
        // Keep them on the trunk and major forks where the player reads them;
        // twig tips stay flat wood, which also keeps the 4x open task small.
        const detailed = segment.kind === "trunk" || segment.depth >= 2;
        drawTopologyBranch(ctx, startX, startY, controlX, controlY, endX, endY,
            segment.w1, segment.w2, bark, detailed ? barkLight : null,
            detailed ? art.barkPattern || null : null);
        if (winter) {
            const horizontal = Math.abs(endX - startX) > Math.abs(endY - startY) * 1.15;
            if (segment.depth <= 1 || horizontal) {
                ctx.save();
                ctx.globalAlpha = horizontal ? 0.82 : 0.64;
                ctx.fillStyle = "#f4fbff";
                ctx.beginPath();
                ctx.ellipse(endX, endY - segment.w2 * 0.34,
                    Math.max(1.3, segment.w2 * 1.10), Math.max(0.6, segment.w2 * 0.32),
                    -0.08, 0, Math.PI * 2);
                ctx.fill();
                ctx.restore();
            }
            if (horizontal && segment.w2 > 0.9) {
                ctx.save();
                ctx.globalAlpha = 0.76;
                ctx.strokeStyle = "#ffffff";
                ctx.lineWidth = Math.max(1.0, segment.w2 * 0.55);
                ctx.beginPath();
                ctx.moveTo(startX, startY - segment.w1 * 0.30);
                ctx.quadraticCurveTo(controlX, controlY - segment.w2 * 0.40, endX, endY - segment.w2 * 0.34);
                ctx.stroke();
                ctx.restore();
            }
        }
    }
    drawTopologyLeaves(ctx, art, specimen, offsets, time, frame);
    ctx.restore();
}

function drawSkeleton(ctx, specimen, grafts) {
    const skeleton = specimen.skeleton;
    if (!skeleton) return;
    const loadedGrafts = new Set((grafts || []).map(graft => Number(graft.graftIndex)).filter(index => index >= 0));
    // Shaded scaffold wood, not the sheet's highlight bark. A pale birch bark
    // colour turns two root flares into white cracks on snow.
    const bark = "#4a3828";
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = bark;
    // Roots sit behind the authored trunk and give a grown base instead of a
    // sprite placed on the clearing. Limbs run behind the trunk to each graft
    // canopy, so the borrowed crown is carried by wood rather than floating.
    for (const root of skeleton.roots || []) {
        ctx.globalAlpha = 0.18;
        ctx.lineWidth = Math.max(0.8, Number(root.width) || 1);
        ctx.beginPath();
        ctx.moveTo(root.startX, root.startY);
        ctx.quadraticCurveTo(root.controlX, root.controlY, root.endX, root.endY);
        ctx.stroke();
    }
    for (const limb of skeleton.limbs || []) {
        // A graft limb is wood for a donor canopy. Withhold it until that
        // canopy exists, otherwise a failed decode leaves a bare line in leaf.
        if (limb.kind === "graft" && !loadedGrafts.has(Number(limb.graftIndex))) continue;
        ctx.globalAlpha = 0.44;
        ctx.lineWidth = Math.max(1, Number(limb.width) || 1);
        ctx.beginPath();
        ctx.moveTo(limb.startX, limb.startY);
        ctx.quadraticCurveTo(limb.controlX, limb.controlY, limb.endX, limb.endY);
        ctx.stroke();
        for (const fork of limb.forks || []) {
            ctx.lineWidth = Math.max(0.8, Number(fork.width) || 1);
            ctx.beginPath();
            ctx.moveTo(fork.startX, fork.startY);
            ctx.quadraticCurveTo(fork.controlX, fork.controlY, fork.endX, fork.endY);
            ctx.stroke();
        }
    }
    ctx.restore();
}

function drawGrafts(ctx, art, specimen, grafts, time, frame) {
    if (!grafts?.length) return;
    const fw = art.frameW;
    const h = art.height;
    const wind = clamp(specimen.wind, 0, 1);
    for (const graft of grafts) {
        if (!graft.leaves) continue;
        const originX = art.pivotX + graft.x * fw;
        const originY = art.pivotY + graft.y * h;
        const phase = Number(graft.phase) || 0;
        const sway = Math.sin(time * (0.52 + wind * 0.9) + phase) * (0.004 + wind * 0.018);
        const drift = Math.sin(time * (0.44 + wind * 0.7) + phase * 1.7) * wind * fw * 0.004;
        const donorFrames = Math.max(1, Number(graft.frames) || 8);
        const donorFrame = (frame + (Number(graft.frameOffset) || 0)) % donorFrames;
        const donorWidth = Math.max(1, Number(graft.width) || graft.leaves.naturalWidth);
        const donorHeight = Math.max(1, Number(graft.height) || graft.leaves.naturalHeight);
        ctx.save();
        try {
            ctx.globalAlpha = clamp(Number(graft.alpha) || 0.88, 0, 1);
            ctx.imageSmoothingEnabled = false;
            ctx.translate(originX + drift, originY);
            ctx.rotate(sway);
            ctx.scale((Number(graft.scale) || 0.5) * (graft.flip ? -1 : 1), Number(graft.scale) || 0.5);
            ctx.drawImage(graft.leaves, donorFrame * donorWidth, 0, donorWidth, donorHeight,
                -Number(graft.pivotX || 0), -Number(graft.pivotY || 0), donorWidth, donorHeight);
        } finally {
            ctx.restore();
        }
    }
}

function drawSpecimen(ctx, art, specimen, anchorX, anchorY, time, frame, compact, options = {}) {
    if (!art) return;
    const virtualHeight = compact ? 280 : 380;
    const artScale = Number(art.artScale) || 1;
    const base = Math.min(compact ? 0.86 : 1.62, virtualHeight / Math.max(1, art.height)) * artScale;
    const ageProgress = clamp((specimen.age - 6) / 300, 0, 1);
    const ageScale = 0.62 + ageProgress * 0.48;
    const scaleMul = Number(options.scaleMul) || 1;
    const scaleX = base * specimen.scale.x * ageScale * scaleMul;
    const scaleY = base * specimen.scale.y * ageScale * scaleMul;
    const wind = clamp(specimen.wind, 0, 1);
    const sway = Math.sin(time * (0.55 + wind * 0.9) + hash(specimen.seed, 700) * 6.28)
        * (0.004 + wind * 0.024);
    const lean = specimen.lean + sway;
    const fw = art.frameW;
    const current = frame % Math.max(1, art.frames);

    drawArtShadow(ctx, art, specimen, anchorX, anchorY, current, scaleX, scaleY, time);
    ctx.save();
    try {
        ctx.globalAlpha = clamp(Number(options.alpha) || 1, 0, 1);
        ctx.imageSmoothingEnabled = false;
        ctx.translate(anchorX, anchorY);
        ctx.rotate(lean);
        ctx.scale(scaleX, scaleY);
        ctx.translate(-art.pivotX, -art.pivotY);
        // The owner's sheets remain the source of every leaf and graft, but
        // the silhouette is now the specimen's own seed-grown topology. The
        // authored trunk strip is retained in the loader as bark reference; it
        // is no longer stamped over the generated wood.
        const grafts = art.type === "heirloom" && !options.skipGrafts ? art.grafts : null;
        drawSkeleton(ctx, specimen, grafts);
        drawTopology(ctx, art, specimen, time, current);
        if (grafts?.length) drawGrafts(ctx, art, specimen, grafts, time, current);
    } finally {
        ctx.restore();
    }
}

function drawParticles(ctx, width, height, specimen, time, night) {
    const season = specimen.season;
    const count = season === "winter" ? 32 : season === "autumn" ? 24 : 16;
    const seed = specimen.seed;
    const nightMote = night && (season === "summer" || season === "spring");
    ctx.save();
    for (let i = 0; i < count; i++) {
        const phase = (time * (0.012 + specimen.wind * 0.012) + hash(seed, i + 800)) % 1;
        const x = hash(seed, i + 820) * width + Math.sin(time * 0.7 + i) * 18;
        const y = height * (0.18 + phase * 0.72);
        const size = 1.2 + hash(seed, i + 840) * 2.8;
        ctx.globalAlpha = 0.22 + hash(seed, i + 860) * 0.42;
        if (season === "winter") {
            ctx.fillStyle = "#f4fbff";
            ctx.beginPath();
            ctx.arc(x, y, size, 0, Math.PI * 2);
            ctx.fill();
        } else if (season === "autumn") {
            ctx.fillStyle = i % 3 === 0 ? "#d8a242" : i % 3 === 1 ? "#a95f32" : "#8b4d2d";
            ctx.beginPath();
            ctx.ellipse(x, y, size * 1.4, size * 0.55, time * 1.2 + i, 0, Math.PI * 2);
            ctx.fill();
        } else if (nightMote) {
            ctx.fillStyle = "#f8e39a";
            ctx.beginPath();
            ctx.arc(x, y, size * 0.7, 0, Math.PI * 2);
            ctx.fill();
        } else {
            ctx.fillStyle = specimen.season === "spring" ? "#f4d9df" : "#f0dfaa";
            ctx.beginPath();
            ctx.ellipse(x, y, size, size * 0.45, time + i, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    ctx.restore();
}

function drawBirds(ctx, width, height, specimen, time, night) {
    if (night || !["spring", "summer"].includes(specimen.season)) return;
    ctx.save();
    ctx.strokeStyle = "rgba(42, 58, 47, 0.55)";
    ctx.lineWidth = 1.4;
    const seed = specimen.seed;
    for (let i = 0; i < 3; i++) {
        const x = ((time * (6 + i * 2) + hash(seed, i + 900) * width) % (width + 100)) - 50;
        const y = 112 + i * 26 + Math.sin(time * 0.6 + i) * 6;
        const flap = Math.sin(time * 5 + i * 2) * 3;
        ctx.beginPath();
        ctx.moveTo(x - 7, y);
        ctx.quadraticCurveTo(x - 2, y - flap, x, y);
        ctx.quadraticCurveTo(x + 2, y - flap, x + 7, y);
        ctx.stroke();
    }
    ctx.restore();
}

function drawForeground(ctx, width, height, specimen, time) {
    ctx.save();
    const palette = seasonPalette(specimen.season, false);
    ctx.strokeStyle = palette.ground[2];
    ctx.globalAlpha = 0.78;
    ctx.lineWidth = 2;
    for (let i = 0; i < 26; i++) {
        const x = hash(specimen.seed, i + 1000) * width;
        const base = height + 2;
        const h = 10 + hash(specimen.seed, i + 1030) * 28;
        const sway = Math.sin(time * 1.7 + i) * (2 + specimen.wind * 5);
        ctx.beginPath();
        ctx.moveTo(x, base);
        ctx.quadraticCurveTo(x + sway * 0.4, base - h * 0.6, x + sway, base - h);
        ctx.stroke();
    }
    ctx.restore();
}

function drawVignette(ctx, width, height, night) {
    const vignette = ctx.createRadialGradient(width * 0.52, height * 0.44, height * 0.24,
        width * 0.52, height * 0.52, width * 0.76);
    vignette.addColorStop(0, "rgba(0,0,0,0)");
    vignette.addColorStop(1, night ? "rgba(2,8,12,0.52)" : "rgba(30,22,12,0.28)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
}

/**
 * Paint one frame of the diorama. `time` is seconds; `frame` selects the
 * eight-frame authored wind loop. The host owns scheduling.
 */
export function drawGroveScene(ctx, width, height, specimen, art, options = {}) {
    if (!ctx || !width || !height || !specimen) return;
    const time = number(options.time, 0);
    const frame = Math.max(0, Math.floor(number(options.frame, 0)));
    const compact = options.compact === true;
    const night = options.night === true;
    ctx.save();
    try {
        ctx.clearRect(0, 0, width, height);
        ctx.scale(width / VW, height / VH);
        drawSky(ctx, VW, VH, { ...specimen, hour: options.hour ?? 10 }, time, night);
        drawHills(ctx, VW, VH, specimen, time, night);
        drawGround(ctx, VW, VH, specimen, time, night);
        drawGroundArt(ctx, options.groundArt, specimen, time, frame, compact);
        if (!compact) drawBirds(ctx, VW, VH, specimen, time, night);
        // A grove, not a specimen floating alone. The shoulder tree and the
        // sapling are generated from the same realm seed and use their own
        // authored sheets; the hero still owns the central clearing.
        const companions = compact ? [] : (options.companions || []);
        const drawCompanion = (companion, index) => {
            const slot = GROVE_COMPANION_SLOTS[index];
            if (!companion || !slot) return;
            drawSpecimen(ctx, companion.art, companion.spec, VW * slot.x, slot.y,
                time + slot.timeOffset, frame + slot.frameOffset, false,
                { scaleMul: slot.scale, alpha: slot.alpha, skipGrafts: true });
        };
        // Keep the back companion behind the hero and the sapling in front,
        // while placement stays in the shared catalog data.
        for (let index = 0; index < companions.length - 1; index++) drawCompanion(companions[index], index);
        drawSpecimen(ctx, art, specimen, VW * 0.52, 444, time, frame, compact);
        if (companions.length) drawCompanion(companions[companions.length - 1], companions.length - 1);
        drawParticles(ctx, VW, VH, specimen, time, night);
        if (!compact) drawForeground(ctx, VW, VH, specimen, time);
        drawVignette(ctx, VW, VH, night);
        if (!compact) {
            ctx.save();
            try {
                const fog = ctx.createLinearGradient(0, 300, 0, 420);
                fog.addColorStop(0, "rgba(255,246,226,0)");
                fog.addColorStop(0.52, night ? "rgba(141,169,183,0.10)" : "rgba(255,246,226,0.18)");
                fog.addColorStop(1, "rgba(255,246,226,0)");
                ctx.fillStyle = fog;
                ctx.fillRect(0, 300, VW, 120);
            } finally {
                ctx.restore();
            }
        }
    } finally {
        ctx.restore();
    }
}
