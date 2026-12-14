// Coastal detail layer (spec 1.2.14.1–1.2.14.71).
//
// The baked terrain carries the broad sand, shingle, water and vegetation
// colours. This layer supplies the readable coast: surf-cut beaches, dunes,
// cliffs, lagoons, tidal creeks, reefs, salt marsh, beach grass, seabirds,
// seals, driftwood, boats and the works built by the realm. Every loop is
// capped and every roll comes from the deterministic ecology profile, so a
// low-end frame pays only for visible tiles.

const clamp01 = value => Math.max(0, Math.min(1, Number(value) || 0));

function colour(value, fallback) {
    return typeof value === "string" && value.startsWith("#") ? value : fallback;
}

// Coast tiles reuse the same handful of colours every frame. Parsing the hex
// strings and rebuilding the CSS colour on each tile is measurable on a
// low-end renderer, so keep a small bounded cache of the pure results.
const tintCache = new Map();
function cachedTint(key, make) {
    let value = tintCache.get(key);
    if (value === undefined) {
        if (tintCache.size >= 256) tintCache.clear();
        value = make();
        tintCache.set(key, value);
    }
    return value;
}

function rgba(hex, alpha) {
    const a = clamp01(alpha);
    return cachedTint(`r|${hex}|${a}`, () => {
        const value = colour(hex, "#000000").slice(1);
        const r = parseInt(value.slice(0, 2), 16);
        const g = parseInt(value.slice(2, 4), 16);
        const b = parseInt(value.slice(4, 6), 16);
        return `rgba(${r}, ${g}, ${b}, ${a})`;
    });
}

function darken(hex, amount) {
    const mix = clamp01(amount);
    return cachedTint(`d|${hex}|${mix}`, () => {
        const value = colour(hex, "#5e7a4a").slice(1);
        const channel = offset => Math.round(parseInt(value.slice(offset, offset + 2), 16) * (1 - mix));
        return `rgb(${channel(0)}, ${channel(2)}, ${channel(4)})`;
    });
}

function poly(ctx, points) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let index = 1; index < points.length; index++) ctx.lineTo(points[index][0], points[index][1]);
    ctx.closePath();
    ctx.fill();
}

export function drawCoastGround(ctx, px, py, cellPx, profile, s1, s2, s3, shore = true) {
    // Beach, cliff, marsh and dune forms belong to the shore band. The old
    // renderer stamped them on every low coastal tile, which read as a field
    // of identical painted cliffs and ponds in the middle of the realm.
    if (!profile?.coastal || profile.water?.sea || !shore) return;
    const land = profile.landform;
    const visual = profile.visual;
    ctx.save();
    if (land.sand > 0.28) {
        // Sand is a grain and a scoured edge, not two pale ovals on every
        // beach tile. Filled ellipses here repeated into a water-pad lattice
        // at coast and river zoom, so the accent is now two short dry scours
        // that never close into a stamp.
        ctx.strokeStyle = rgba(visual.sandHex, 0.16 + land.sand * 0.1);
        ctx.lineWidth = Math.max(0.6, cellPx * 0.02);
        ctx.lineCap = "round";
        for (let index = 0; index < 2; index++) {
            const x = px + (s1 - 0.5) * cellPx * 0.4 + (index ? cellPx * 0.2 : -cellPx * 0.1);
            const y = py + (s2 - 0.34) * cellPx * 0.34 + index * cellPx * 0.13;
            ctx.beginPath();
            ctx.moveTo(x - cellPx * 0.13, y + cellPx * 0.02);
            ctx.quadraticCurveTo(x, y - cellPx * 0.035, x + cellPx * (0.13 + s3 * 0.05), y + cellPx * 0.01);
            ctx.stroke();
        }
        ctx.lineCap = "butt";
    }
    if (land.shingle > 0.34) {
        ctx.fillStyle = rgba(visual.shingleHex, 0.2 + land.shingle * 0.12);
        const count = 3 + Math.floor(s3 * 3);
        for (let index = 0; index < count; index++) {
            const x = px + (s1 - 0.5) * cellPx * (0.62 + index * 0.04);
            const y = py + (s2 - 0.5) * cellPx * (0.42 + index * 0.03);
            ctx.beginPath();
            ctx.ellipse(x, y, cellPx * (0.02 + s3 * 0.02), cellPx * 0.012, s1 * 3, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    if (land.cliff > 0.42) {
        ctx.globalAlpha = 0.28 + land.cliff * 0.18;
        ctx.fillStyle = colour(visual.rockHex, "#77746b");
        poly(ctx, [
            [px - cellPx * 0.46, py + cellPx * 0.3],
            [px - cellPx * 0.34, py - cellPx * (0.3 + land.cliff * 0.2)],
            [px - cellPx * 0.1, py - cellPx * (0.18 + s1 * 0.12)],
            [px + cellPx * 0.06, py + cellPx * 0.3],
        ]);
        ctx.fillStyle = "#4d514f";
        poly(ctx, [
            [px - cellPx * 0.1, py - cellPx * (0.18 + s1 * 0.12)],
            [px + cellPx * 0.38, py - cellPx * (0.28 + land.cliff * 0.18)],
            [px + cellPx * 0.46, py + cellPx * 0.3],
            [px + cellPx * 0.06, py + cellPx * 0.3],
        ]);
    }
    if (land.marsh > 0.38 || land.tidal > 0.34) {
        // Tapered channels instead of four full-width rectangles. The old
        // strips ended exactly on the tile edge and stacked into dark bands.
        ctx.globalAlpha = 0.14 + land.marsh * 0.12;
        ctx.strokeStyle = rgba(visual.marshHex, 0.6);
        ctx.lineWidth = Math.max(0.5, cellPx * 0.018);
        ctx.lineCap = "round";
        for (let index = 0; index < 3; index++) {
            const y = py + (index - 1) * cellPx * 0.09 + (s1 - 0.5) * cellPx * 0.05;
            const x = px + (s2 - 0.5) * cellPx * 0.08;
            ctx.beginPath();
            ctx.moveTo(x - cellPx * 0.27, y);
            ctx.quadraticCurveTo(x - cellPx * 0.08, y - cellPx * 0.045,
                x + cellPx * 0.13, y + cellPx * 0.01);
            ctx.lineTo(x + cellPx * 0.27, y - cellPx * 0.012);
            ctx.stroke();
        }
        ctx.globalAlpha = 0.24;
        ctx.strokeStyle = rgba(visual.waterHex, 0.55);
        ctx.lineWidth = Math.max(0.4, cellPx * 0.014);
        ctx.beginPath();
        ctx.moveTo(px - cellPx * 0.46, py + cellPx * 0.34);
        ctx.bezierCurveTo(px - cellPx * 0.1, py - cellPx * 0.05, px + cellPx * 0.12, py + cellPx * 0.3, px + cellPx * 0.46, py - cellPx * 0.08);
        ctx.stroke();
    }
    if (land.dune > 0.36) {
        // Two broad filled ellipses per dune tile were the pale pads that
        // repeated on the coast and river lattice. Wind-carved dunes read as
        // paired crescents: a windward crest and a short slip face.
        ctx.strokeStyle = rgba(visual.sandHex, 0.28 + land.dune * 0.12);
        ctx.lineWidth = Math.max(0.7, cellPx * 0.026);
        ctx.lineCap = "round";
        for (let index = 0; index < 2; index++) {
            const x = px + (s1 - 0.5) * cellPx * 0.38 + index * cellPx * 0.26;
            const y = py - cellPx * (0.04 + s2 * 0.12);
            ctx.beginPath();
            ctx.arc(x, y, cellPx * (0.16 + s3 * 0.055), Math.PI * 1.08, Math.PI * 1.9);
            ctx.stroke();
        }
        ctx.lineCap = "butt";
    }
    ctx.restore();
}

export function drawCoastWater(ctx, px, py, cellPx, profile, s1, s2, s3, tick = 0) {
    if (!profile?.coastal || !profile.water?.sea) return;
    const visual = profile.visual;
    const water = profile.water;
    ctx.save();
    // No per-tile surf arc or wave stroke belongs here. Even at close range
    // the same two strokes repeated on every shallow tile and, once the DPR 2
    // raster was scaled, read as a pale V-glyph lattice across the bay. The
    // dark bank ink and watercolour wash carry the shore instead. Reefs,
    // sandbanks and ice are place-shaped ecology: only one water tile in five
    // carries a cluster, so they stay visible without rebuilding the grid.
    const detailRoll = (s1 * 7 + s2 * 11 + s3 * 13) % 1;
    const showDetail = detailRoll < 0.22;
    // The edges that make a reef, sandbar and ice floe readable at close zoom
    // are wasted work when a whole coast is only a few pixels wide. Keep the
    // fills at every scale, but spend outline strokes only when the cell is
    // large enough to show them.
    const detailEdges = cellPx >= 44;
    if (profile.landform.reef > 0.46 && showDetail) {
        // A reef is a dark rock lobe, not a pale wash. The old 0.26 rock ink
        // sat within a few luma steps of the water and disappeared at close
        // zoom. A darker fill and a thin outline keep the coral patch distinct
        // without turning it into a repeated pale glyph.
        ctx.save();
        ctx.globalAlpha = 0.52;
        ctx.fillStyle = darken(visual.rockHex, 0.42);
        ctx.strokeStyle = darken(visual.rockHex, 0.62);
        ctx.lineWidth = Math.max(0.6, cellPx * 0.012);
        // Three overlapping lobes read as one coral patch. Separated ellipses
        // read as a pale three-prong glyph on the water even when only one
        // tile in five carries them.
        for (let index = 0; index < 3; index++) {
            const angle = s1 * Math.PI * 2 + index * 2.1;
            const reach = cellPx * (0.018 + s2 * 0.025);
            const x = px + Math.cos(angle) * reach;
            const y = py + Math.sin(angle) * reach * 0.55;
            ctx.beginPath();
            ctx.ellipse(x, y, cellPx * (0.085 + s3 * 0.02), cellPx * (0.052 + s1 * 0.012),
                angle, 0, Math.PI * 2);
            ctx.fill();
            if (detailEdges) ctx.stroke();
        }
        ctx.restore();
    }
    if (profile.landform.sandbank > 0.48 && showDetail) {
        // A sandbank is a low broken ridge, not another pale oval. Two short
        // strokes keep it readable without adding to the water-pad lattice.
        // The dark under-edge gives the pale ridge a bank at close zoom, where
        // a flat 0.24 wash otherwise reads as a soft pad.
        ctx.save();
        if (detailEdges) {
            ctx.globalAlpha = 0.2;
            ctx.strokeStyle = darken(visual.sandHex, 0.34);
            ctx.lineWidth = Math.max(0.6, cellPx * 0.014);
            ctx.beginPath();
            ctx.moveTo(px - cellPx * 0.24, py + cellPx * 0.145);
            ctx.quadraticCurveTo(px, py + cellPx * 0.085, px + cellPx * 0.22, py + cellPx * 0.125);
            ctx.stroke();
            ctx.globalAlpha = 1;
        }
        ctx.strokeStyle = rgba(visual.sandHex, 0.32);
        ctx.lineWidth = Math.max(0.7, cellPx * 0.025);
        ctx.beginPath();
        ctx.moveTo(px - cellPx * 0.24, py + cellPx * 0.12);
        ctx.quadraticCurveTo(px, py + cellPx * 0.06, px + cellPx * 0.22, py + cellPx * 0.1);
        ctx.stroke();
        ctx.restore();
    }
    // Coastlands sea temperature bottoms out near 0.365, so the winter ice
    // term is 0.20: the old 0.25 gate could never draw an ice floe even where
    // the ecology reports 1.2.14.53. Match the feature threshold (0.15) so the
    // winter coast actually shows the ice its profile carries.
    if (profile.climate.ice > 0.15 && showDetail) {
        // Winter Coastlands ice is a pale floe, not a soft white pad. A thin
        // darker rim keeps each stroke legible on the smooth winter water and
        // gives the low-end close frame real local edges.
        ctx.save();
        for (let index = 0; index < 2; index++) {
            ctx.beginPath();
            ctx.ellipse(px + (s1 - 0.5) * cellPx * 0.4 + index * cellPx * 0.2, py + (s2 - 0.5) * cellPx * 0.25,
                cellPx * (0.18 + s3 * 0.05), cellPx * 0.035, 0.2, 0, Math.PI * 2);
            ctx.fillStyle = rgba(visual.iceHex, 0.38);
            ctx.fill();
            if (detailEdges) {
                ctx.strokeStyle = darken(visual.iceHex, 0.32);
                ctx.globalAlpha = 0.42;
                ctx.lineWidth = Math.max(0.5, cellPx * 0.009);
                ctx.stroke();
                ctx.globalAlpha = 1;
            }
        }
        ctx.restore();
    }
    ctx.restore();
}

function drawGrassTuft(ctx, x, y, size, colourValue, alpha = 0.5, blades = 4) {
    ctx.save();
    ctx.strokeStyle = rgba(colourValue, alpha);
    ctx.lineWidth = Math.max(0.4, size * 0.045);
    for (let index = 0; index < blades; index++) {
        const offset = (index - (blades - 1) / 2) * size * 0.12;
        ctx.beginPath();
        ctx.moveTo(x + offset, y);
        ctx.quadraticCurveTo(x + offset + size * 0.08, y - size * 0.55, x + offset - size * 0.1, y - size);
        ctx.stroke();
    }
    ctx.restore();
}

function drawWader(ctx, x, y, size, colourValue) {
    ctx.save();
    ctx.strokeStyle = colourValue;
    ctx.fillStyle = colourValue;
    ctx.lineWidth = Math.max(0.4, size * 0.045);
    ctx.beginPath();
    ctx.ellipse(x, y, size * 0.12, size * 0.06, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x + size * 0.08, y - size * 0.02);
    ctx.lineTo(x + size * 0.18, y - size * 0.16);
    ctx.moveTo(x, y + size * 0.05);
    ctx.lineTo(x - size * 0.03, y + size * 0.2);
    ctx.moveTo(x + size * 0.03, y + size * 0.05);
    ctx.lineTo(x + size * 0.07, y + size * 0.2);
    ctx.stroke();
    ctx.restore();
}

export function drawCoastDetails(ctx, px, py, cellPx, profile, s1, s2, s3, tick = 0, zoom = 1, shore = true, faunaVisible = true) {
    if (!profile?.coastal || profile.water?.sea || !shore) return;
    const visual = profile.visual;
    const veg = profile.vegetation;
    const land = profile.landform;
    const level = Math.max(0, Math.min(1, zoom / 1.2));
    ctx.save();
    // Beach grass and dune plants are the first readable edge of land.
    if (veg.beachGrass || veg.dunePlants || (land.sand > 0.32 && s1 > 0.36)) {
        const count = 3 + Math.floor(s2 * 3);
        for (let index = 0; index < count; index++) {
            const x = px + (s1 + index * 0.21 - 0.45) * cellPx * 0.6;
            const y = py + (s3 + index * 0.13 - 0.35) * cellPx * 0.24;
            drawGrassTuft(ctx, x, y, cellPx * (0.16 + s2 * 0.08), visual.grassHex, 0.34 + s3 * 0.22, 3 + (index % 2));
        }
    }
    if (veg.reeds) {
        const count = 3 + Math.floor(s1 * 4);
        for (let index = 0; index < count; index++) {
            const x = px + (s2 + index * 0.17 - 0.46) * cellPx * 0.7;
            const y = py + (s3 + index * 0.1 - 0.32) * cellPx * 0.2;
            drawGrassTuft(ctx, x, y, cellPx * (0.24 + s1 * 0.1), visual.marshHex, 0.42, 4);
        }
    }
    // A marsh is mostly wet ground, not one identical pond stamped on every
    // marsh tile. The old opaque-ish ellipse repeated on the tile lattice and
    // read as pale water pads from the coast, river and far map zoom. Only a
    // third of marsh tiles now owns a pool, and the pool is two uneven lobes
    // rather than one soft glyph.
    const marshRoll = (s1 * 7 + s2 * 13 + s3 * 29) % 1;
    const marshPool = land.marsh > 0.45 && marshRoll < 0.34;
    if (marshPool) {
        const cx = px + (s1 - 0.5) * cellPx * 0.5;
        const cy = py + cellPx * (0.12 + s3 * 0.08);
        ctx.fillStyle = rgba(visual.waterHex, 0.34);
        ctx.beginPath();
        ctx.ellipse(cx - cellPx * 0.07, cy, cellPx * (0.11 + s2 * 0.04), cellPx * 0.055, -0.18 + s1 * 0.2, 0, Math.PI * 2);
        ctx.ellipse(cx + cellPx * 0.08, cy + cellPx * 0.015, cellPx * (0.08 + s1 * 0.03), cellPx * 0.04, 0.22, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = rgba(visual.marshHex, 0.34);
        ctx.lineWidth = Math.max(0.45, cellPx * 0.018);
        ctx.beginPath();
        ctx.moveTo(cx - cellPx * 0.17, cy + cellPx * 0.04);
        ctx.quadraticCurveTo(cx, cy - cellPx * 0.075, cx + cellPx * 0.17, cy + cellPx * 0.035);
        ctx.stroke();
        if (s1 > 0.55 && marshRoll < 0.09) {
            drawWader(ctx, cx + cellPx * 0.03, cy - cellPx * 0.03,
                cellPx * (0.38 + s3 * 0.1), "#e6e2cf");
        }
    }
    // Shells, pebbles and driftwood keep the beach from reading as a flat fill.
    if (land.sand > 0.4 && s2 > 0.42) {
        ctx.fillStyle = rgba("#f0e6cf", 0.55);
        for (let index = 0; index < 3; index++) {
            const x = px + (s1 + index * 0.31 - 0.4) * cellPx * 0.65;
            const y = py + (s3 + index * 0.19 - 0.28) * cellPx * 0.3;
            ctx.beginPath();
            ctx.arc(x, y, cellPx * (0.012 + s2 * 0.008), 0, Math.PI * 2);
            ctx.fill();
        }
    }
    if (profile.goods.some(good => good.id === "driftwood") && s3 > 0.58) {
        ctx.strokeStyle = rgba("#8c7758", 0.55);
        ctx.lineWidth = Math.max(0.5, cellPx * 0.04 * level);
        ctx.beginPath();
        ctx.moveTo(px - cellPx * 0.2, py + cellPx * 0.1);
        ctx.lineTo(px + cellPx * 0.16, py - cellPx * 0.02);
        ctx.stroke();
    }
    if (land.outcrop > 0.45) {
        ctx.fillStyle = rgba(visual.rockHex, 0.34);
        for (let index = 0; index < 2; index++) {
            ctx.beginPath();
            ctx.ellipse(px + (s1 + index * 0.2 - 0.32) * cellPx * 0.5, py + (s2 - 0.5) * cellPx * 0.28,
                cellPx * 0.1, cellPx * 0.05, 0.4, 0, Math.PI * 2);
            ctx.fill();
        }
    }
    // Wildlife silhouettes are intentionally sparse; they are observations,
    // not a second agent simulation. The old loop picked one mark from every
    // fauna entry on every single coastal tile, so the same wader and gull
    // repeated in a visible lattice. A deterministic per-tile roll now draws
    // at most one animal from the regional list, on roughly a fifth of tiles.
    const faunaRoll = (s1 * 7 + s2 * 13 + s3 * 29) % 1;
    const fauna = Array.isArray(profile.fauna) ? profile.fauna : [];
    if (fauna.length && faunaVisible && faunaRoll < 0.2) {
        const entry = fauna[Math.floor(faunaRoll * 97) % fauna.length];
        const x = px + (s2 - 0.5) * cellPx * 0.5;
        const y = py + (s3 - 0.5) * cellPx * 0.24;
        if (entry.group === "seabird") {
            ctx.strokeStyle = rgba("#35464b", 0.65);
            ctx.lineWidth = Math.max(0.5, cellPx * 0.018);
            const wing = cellPx * (0.05 + s1 * 0.025);
            ctx.beginPath();
            ctx.moveTo(x - wing, y);
            ctx.quadraticCurveTo(x - wing * 0.16, y - wing * 1.1, x, y);
            ctx.quadraticCurveTo(x + wing * 0.16, y - wing * 1.1, x + wing, y);
            ctx.stroke();
        } else if (entry.group === "marine-mammal") {
            ctx.fillStyle = rgba("#4b5353", 0.55);
            ctx.beginPath();
            ctx.ellipse(x, y + cellPx * 0.12, cellPx * (0.08 + s1 * 0.04), cellPx * 0.03, -0.1, 0, Math.PI * 2);
            ctx.fill();
        } else if (entry.group === "wader") {
            drawWader(ctx, x, y + cellPx * 0.05, cellPx * 0.34, "#e1ddc9");
        }
    }
    // A small work marker on the shore makes a built harbour or lighthouse
    // visible at rooftop distance without drawing a second building sprite.
    const works = profile.use || {};
    if (works.lighthouse) {
        ctx.fillStyle = "#e9dfc2";
        ctx.fillRect(px + cellPx * 0.18, py - cellPx * 0.34, cellPx * 0.08, cellPx * 0.2);
        ctx.fillStyle = "#9c6045";
        ctx.fillRect(px + cellPx * 0.17, py - cellPx * 0.36, cellPx * 0.1, cellPx * 0.035);
        ctx.fillStyle = rgba("#f4d27a", 0.7);
        ctx.beginPath();
        ctx.arc(px + cellPx * 0.22, py - cellPx * 0.37, cellPx * 0.035, 0, Math.PI * 2);
        ctx.fill();
    } else if (works.harbour || works.navalBase) {
        ctx.strokeStyle = rgba("#6b5740", 0.55);
        ctx.lineWidth = Math.max(0.5, cellPx * 0.04);
        ctx.beginPath();
        ctx.moveTo(px - cellPx * 0.12, py + cellPx * 0.08);
        ctx.lineTo(px + cellPx * 0.28, py + cellPx * 0.08);
        ctx.moveTo(px + cellPx * 0.02, py + cellPx * 0.08);
        ctx.lineTo(px + cellPx * 0.08, py - cellPx * 0.06);
        ctx.stroke();
    } else if (works.fishingVillage || works.saltworks) {
        ctx.fillStyle = rgba("#8b7a5d", 0.45);
        ctx.fillRect(px - cellPx * 0.16, py - cellPx * 0.02, cellPx * 0.12, cellPx * 0.08);
    }
    ctx.restore();
}

export function drawCoastTree(ctx, px, py, cellPx, tree, profile, roll = 0.5) {
    if (!tree) return;
    const x = px + (Number(tree.offsetX) || 0) * cellPx;
    const y = py + (Number(tree.offsetY) || 0) * cellPx;
    const scale = Math.max(0.35, Number(tree.scale) || 0.7);
    const height = cellPx * (0.5 + scale * 0.35) * (tree.kind === "conifer" ? 1.2 : 1);
    const crown = cellPx * (0.18 + scale * 0.12);
    const sway = Math.sin((Number(profile?.visual?.wind) || 0.3) * 3 + roll * 6) * cellPx * 0.04;
    ctx.save();
    ctx.strokeStyle = "#5a4735";
    ctx.lineWidth = Math.max(0.6, cellPx * 0.045 * scale);
    ctx.beginPath();
    ctx.moveTo(x, y + cellPx * 0.08);
    ctx.quadraticCurveTo(x + sway * 0.6, y - height * 0.45, x + sway, y - height);
    ctx.stroke();
    const leaf = tree.seasonColour || "#5e7a4a";
    // One pale filled ellipse per shore tree read as a stamped water-pad
    // glyph at coast/river zoom. A dark under-crown and several uneven leaf
    // clusters keep the tree a tree without repeating one soft pad on every
    // meadow-tree tile.
    const light = rgba(leaf, 0.18);
    if (tree.kind === "conifer") {
        ctx.fillStyle = rgba(leaf, 0.58);
        for (let index = 0; index < 3; index++) {
            const t = index / 3;
            poly(ctx, [
                [x + sway - crown * (0.9 - t * 0.45), y - height * (0.36 + t * 0.2)],
                [x + sway, y - height * (1.02 - t * 0.06)],
                [x + sway + crown * (0.9 - t * 0.45), y - height * (0.36 + t * 0.2)],
            ]);
        }
    } else {
        ctx.fillStyle = rgba("#263a26", 0.42);
        ctx.beginPath();
        ctx.ellipse(x + sway + crown * 0.08, y - height * 0.7, crown * 1.05, crown * 0.64, 0.1, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = darken(leaf, 0.26);
        for (let index = 0; index < 4; index++) {
            const angle = index * 2.399 + roll * 5.1;
            const ox = Math.cos(angle) * crown * 0.58;
            const oy = Math.sin(angle) * crown * 0.3 - height * 0.78;
            ctx.beginPath();
            ctx.ellipse(x + sway + ox, y + oy,
                crown * (0.36 + (index % 2) * 0.08), crown * (0.25 + (index % 3) * 0.05),
                angle * 0.3, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.fillStyle = rgba(leaf, 0.3);
        ctx.beginPath();
        ctx.ellipse(x + sway - crown * 0.2, y - height * 0.78,
            crown * 0.34, crown * 0.2, -0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = light;
        ctx.beginPath();
        ctx.ellipse(x + sway - crown * 0.24, y - height * 0.86,
            crown * 0.42, crown * 0.2, -0.2, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.restore();
}
