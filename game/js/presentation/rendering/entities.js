// ═══════════════════════════════════════════════════════════════
//  ENTITY DRAWING — Four detail levels: landscape, districts, rooftops, interiors
// ═══════════════════════════════════════════════════════════════

import {
    CELL, ICON_RADIUS, ROLE_COLORS,
    BUILDING_SIZE, BUILDING_ROOF_COLOR,
} from '../../core/config.js';
import { TYPE, JOB_ICONS } from '../../core/types.js';
import { state } from '../../core/state.js';
import {
    ENTITY_LOD_BOUNDARIES, ENTITY_LOD_SCALE, ENTITY_LOD_WINDOW_FRACTION, entityLodAt,
} from '../../core/entity-lod.js';
import { drawAuthoredBuilding, drawBuildingSolarShadow } from './building-art.js';
import { buildingShadowHeightFor } from './building-shadow-height.js';
import { buildingShadowFor, entityShadowFor, shadowFillStyle } from './daylight.js';
import { seasonPhase } from '../../world/season.js';
import { appearanceForEntity, appearanceColors } from '../../systems/appearance.js';
import { TABLETOP, tabletopEnabled } from './tabletop-palette.js';
import { isLowEndPan, isLowEndThriftView } from '../weak-pan.js';

// A resident's palette is pure for one appearance record. The renderer asks
// for it on every frame for each visible person; cache the normalized record
// and colour strings on the stable person object instead of rebuilding two
// objects per body per frame.
const appearanceRecordCache = new WeakMap();
function appearanceRecordFor(entity) {
    if (!entity?.person) return null;
    const person = entity.person;
    const hit = appearanceRecordCache.get(person);
    if (hit && hit.appearanceRef === person.appearance
        && hit.personId === entity.personId && hit.id === entity.id
        && hit.species === person.species && hit.sex === person.sex && hit.role === person.role) {
        return hit.record;
    }
    const appearance = appearanceForEntity(entity);
    const record = { appearance, palette: appearanceColors(appearance) };
    appearanceRecordCache.set(person, {
        appearanceRef: person.appearance, personId: entity.personId, id: entity.id,
        species: person.species, sex: person.sex, role: person.role, record,
    });
    return record;
}

// ═══════════════════════════════════════════════════════════════
//  MAIN ENTRY
// ═══════════════════════════════════════════════════════════════

// ── Continuous entity LOD handoff ─────────────────────────────────
// The tier itself still comes from resolveZoomLevel(), but the visual art no
// longer switches on the threshold frame. Each LOD boundary owns a small
// symmetric window in continuous effective zoom; inside it the outgoing tier
// and the incoming tier are both painted with complementary alpha and a slight
// centre-anchored scale. The window is a fixed fraction of the threshold, so it
// is a few wheel notches at every level and the five normal presets (0.09, 0.3,
// 0.95, 2.4, 5.4) sit well outside every band. Only entities inside that band
// pay the second draw, and only while zooming through it; a dense district at a
// resting preset pays exactly what it paid before.
// One scratch result shared by every entity in a frame; drawEntity() reads the
// module scalars below, so the transition path creates no object per caster.
const lodProbe = { active: false, lower: 0, upper: 0, weight: 0 };

let lodCacheZoom = NaN;
let lodCacheScale = NaN;
let lodActive = false;
let lodLower = 0;
let lodUpper = 0;
let lodWeight = 0;
let entityLodBlends = 0;

function updateEntityLod(zoom, renderScale) {
    if (zoom === lodCacheZoom && renderScale === lodCacheScale) return;
    lodCacheZoom = zoom;
    lodCacheScale = renderScale;
    const effective = zoom / (Number(renderScale) > 0 ? Number(renderScale) : 1);
    entityLodAt(effective, lodProbe);
    lodActive = lodProbe.active;
    lodLower = lodProbe.lower;
    lodUpper = lodProbe.upper;
    lodWeight = lodProbe.weight;
}

// Read-only diagnostics: the count of entities that actually painted two LOD
// tiers on the last presented frame, and the window edges for the proof.
export function resetEntityLodBlends() { entityLodBlends = 0; }
export function entityLodBlendsForTest() { return entityLodBlends; }
export function entityLodBlendForTest(zoom, renderScale = 1) {
    const effective = zoom / (Number(renderScale) > 0 ? Number(renderScale) : 1);
    const result = entityLodAt(effective, { active: false, lower: 0, upper: 0, weight: 0 });
    return { ...result };
}
export function entityLodBoundariesForTest() {
    return ENTITY_LOD_BOUNDARIES.map(boundary => {
        const half = boundary.zoom * ENTITY_LOD_WINDOW_FRACTION;
        return {
            ...boundary,
            start: boundary.zoom - half,
            end: boundary.zoom + half,
        };
    });
}

// Paint exactly one tier. The caller owns global alpha and the centre-anchored
// scale so both halves of a handoff agree about the pivot. Building tier 1 has
// no building art (the terrain carries settlements at landscape zoom), which
// makes the 1→2 handoff a fade-in of the district bars rather than a pop.
function drawThriftToken(ctx, e, sx, sy, cellPx, color) {
    const scale = cellPx / CELL;
    const px = sx + cellPx / 2;
    const py = sy + cellPx / 2;
    const radius = Math.max(1.6, 2.8 * scale);
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = Math.max(0.7, radius * 0.45);
    ctx.strokeStyle = "rgba(24, 20, 15, 0.85)";
    ctx.stroke();
}

function drawEntityTier(ctx, e, tier, tick, cellPx, sx, sy, alpha, scale, options = null) {
    if (!(alpha > 0.002)) return false;
    // The steady state adds no save/restore pair: only a blended tier pays the
    // wrapper. That keeps a dense district at a resting preset on the old path.
    const wrapped = alpha < 0.999 || scale !== 1;
    if (wrapped) ctx.save();
    if (alpha < 0.999) ctx.globalAlpha *= alpha;
    if (scale !== 1) {
        const cx = sx + cellPx / 2;
        const cy = sy + cellPx / 2;
        ctx.translate(cx, cy);
        ctx.scale(scale, scale);
        ctx.translate(-cx, -cy);
    }

    // A live low-end settle frame draws from the reduced backing. Buildings
    // collapse to flat parcels and residents to role tokens, so a zoom step or
    // a panel frame does not sprite-cache or rasterise every emoji badge.
    // Panning keeps its authored building pass and rest-sharp frames restore
    // the full district and people art.
    const thrift = state.mapPanning !== true && isLowEndThriftView();
    let painted = false;
    if (tier === 1) {
        if (e.isFriendly()) {
            if (thrift) drawThriftToken(ctx, e, sx, sy, cellPx, ROLE_COLORS[e.type] || "#7a8f75");
            else drawPersonMiniature(ctx, e, sx, sy, cellPx);
            painted = true;
        } else if (e.isEnemy()) {
            if (thrift) drawThriftToken(ctx, e, sx, sy, cellPx, "#b84a43");
            else drawPersonMiniature(ctx, e, sx, sy, cellPx, "#b84a43");
            painted = true;
        } else if (e.type === TYPE.DEER) {
            if (thrift) drawThriftToken(ctx, e, sx, sy, cellPx, "#a8865a");
            else drawPersonMiniature(ctx, e, sx, sy, cellPx, "#a8865a");
            painted = true;
        }
    } else if (e.isBuilding()) {
        if (tier === 2 || thrift) {
            drawBuildingZone(ctx, e, sx, sy, cellPx);
            painted = true;
        } else {
            drawAuthoredBuilding(ctx, e, sx, sy, cellPx, tick, {
                interior: tier >= 4,
                shadow: options?.shadow !== false,
            });
            painted = true;
        }
    } else if (e.isFriendly()) {
        if (thrift) drawThriftToken(ctx, e, sx, sy, cellPx, ROLE_COLORS[e.type] || "#7a8f75");
        else if (tier === 2) drawPersonRoleIcon(ctx, e, sx, sy, cellPx);
        else drawPersonIcon(ctx, e, sx, sy, cellPx, tick, tier >= 4);
        painted = true;
    } else if (e.isEnemy()) {
        if (thrift) drawThriftToken(ctx, e, sx, sy, cellPx, "#b84a43");
        else drawEnemyIcon(ctx, e, sx, sy, cellPx, tick);
        painted = true;
    } else if (e.type === TYPE.DEER) {
        if (thrift) drawThriftToken(ctx, e, sx, sy, cellPx, "#a8865a");
        else drawPersonDot(ctx, e, sx, sy, cellPx, "#a8865a");
        painted = true;
    }
    if (wrapped) ctx.restore();
    return painted;
}

export function drawEntity(ctx, e, tick, zoom, cam) {
    if (e.dead) return;

    const zl = state.zoomLevel;
    const cellPx = CELL * zoom;

    const sx = e.x * cellPx - cam.x;
    const sy = e.y * cellPx - cam.y;

    // Frustum-Culling
    if (sx < -cellPx * 4 || sx > state.canvas.width + cellPx * 4) return;
    if (sy < -cellPx * 4 || sy > state.canvas.height + cellPx * 4) return;

    updateEntityLod(zoom, state.renderScale);
    // A manually driven zoomLevel (tests, saved odd states) stays authoritative
    // unless it is one of the two tiers this window actually joins.
    const blend = lodActive && (zl === lodLower || zl === lodUpper);
    const lowerAlpha = blend ? 1 - lodWeight : 1;
    const upperAlpha = lodWeight;
    // Enemies and deer share one silhouette on tiers 2–4; painting that twice
    // at half alpha would dirty the colour, so only the boundaries where the
    // art really changes draw both. Buildings and people change at all three.
    const twoTierArt = e.isBuilding() || e.isFriendly() || lodLower === 1;

    if (blend && twoTierArt) {
        // Both authored tiers would otherwise paint the same solar hull and
        // selection ring at half alpha. One hull is enough for this handoff.
        const authoredHandoff = e.isBuilding() && lodLower === 3 && lodUpper === 4;
        if (authoredHandoff) drawBuildingSolarShadow(ctx, e, sx, sy, cellPx);
        const lowerPainted = drawEntityTier(ctx, e, lodLower, tick, cellPx, sx, sy,
            lowerAlpha, 1 - ENTITY_LOD_SCALE * lodWeight,
            authoredHandoff ? { shadow: false } : null);
        const upperPainted = drawEntityTier(ctx, e, lodUpper, tick, cellPx, sx, sy,
            upperAlpha, 1 + ENTITY_LOD_SCALE * (1 - lodWeight),
            authoredHandoff ? { shadow: false } : null);
        if (lowerPainted && upperPainted) entityLodBlends += 1;
    } else {
        drawEntityTier(ctx, e, zl, tick, cellPx, sx, sy, 1, 1);
    }

    // Health bars used to appear on the exact tier-3 frame. They now fade with
    // the same handoff instead of popping while the badge becomes a body.
    const healthAlpha = blend
        ? (lodLower >= 3 ? lowerAlpha : 0) + (lodUpper >= 3 ? upperAlpha : 0)
        : (zl >= 3 ? 1 : 0);
    if (healthAlpha > 0.002 && e.hp < e.maxHp && e.hp > 0) {
        const pct = e.hp / e.maxHp;
        const scale = cellPx / CELL;
        const bw = 30 * scale;
        const bh = 3 * scale;
        const bx = sx + cellPx / 2 - bw / 2;
        const by = sy - 10 * scale;

        const wrapped = healthAlpha < 0.999;
        if (wrapped) {
            ctx.save();
            ctx.globalAlpha *= healthAlpha;
        }
        ctx.fillStyle = "#111";
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = pct > 0.4 ? "#22cc44" : "#ee2222";
        ctx.fillRect(bx + 0.5, by + 0.5, (bw - 1) * pct, bh - 1);
        if (wrapped) ctx.restore();
    }
}

// ═══════════════════════════════════════════════════════════════
//  LEVEL 2 — District view: building zones, no individual people
// ═══════════════════════════════════════════════════════════════

const DISTRICT_LABELS = {
    [TYPE.KEEP]: "KEEP",
    [TYPE.HOUSE]: "RESIDENTIAL",
    [TYPE.FARM]: "FARMLAND",
    [TYPE.LUMBER]: "TIMBER",
    [TYPE.QUARRY]: "QUARRY",
    [TYPE.GOLDMINE]: "GOLD MINE",
    [TYPE.BARREL]: "SUPPLIES",
    [TYPE.TOWER]: "DEFENCE",
    [TYPE.WALL]: "WALL",
    [TYPE.TAVERN]: "TRADE",
    [TYPE.TEMPLE]: "TEMPLE",
    [TYPE.BARRACKS]: "MILITARY",
    [TYPE.MILL]: "MILL",
    [TYPE.STABLE]: "STABLE",
    [TYPE.SMITHY]: "FORGE",
    [TYPE.SCRIPTORIUM]: "SCRIPTORIUM",
    [TYPE.WONDER]: "LANDMARK"
};

function getBuildingSize(entity) {
    const base = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
    const scale = Math.max(0.25, Math.min(6, Number(entity.footprintScale) || 1));
    return { w: base.w * scale, h: base.h * scale };
}

// District footprints are darker than rooftop shadows, but their extra
// contrast must fade with the same horizon factor. The old unconditional
// +0.15 left a visible black block at 18:20 while the roof shadow was gone.
export function districtShadowAlpha(shadow) {
    if (!shadow || !(Number(shadow.alpha) > 0.002)) return 0;
    const boost = 0.15 * Math.min(1, Number(shadow.alpha) / 0.25);
    return Math.min(0.5, Number(shadow.alpha) + boost);
}

// One sun reading per frame: every visible person and district shares the same
// hour, season and weather, so the shadow pose is solved once per scale and
// height instead of once per caster. Body and district used to carry identical
// comparison blocks; this factory keeps that comparison in one place, and the
// caller supplies the scale and height its caster needs. Plain scalars rather
// than a joined string key: this runs for every person and building in view,
// and a string key allocated on each call.
const SHADOW_SEASONS = ["spring", "summer", "autumn", "winter"];
let entityShadowPaints = 0;

function createShadowPoseCache(build) {
    let hour = NaN;
    let day = NaN;
    let season = -1;
    let weather = "";
    let scale = -1;
    let height = -1;
    let pose = null;
    return function currentShadow(scaleValue, heightValue) {
        const rawHour = Number(state.timeOfDay);
        const nextHour = Number.isFinite(rawHour) ? rawHour : 12;
        const nextDay = Number(state.dayOfYear) || 0;
        const nextSeason = Math.max(0, Math.min(3, Number(state.seasonIndex) || 0));
        const nextWeather = String(state.weather || "clear");
        const nextScale = Number(scaleValue) || 1;
        const nextHeight = Number(heightValue) || 1;
        if (pose
            && nextHour === hour
            && nextDay === day
            && nextSeason === season
            && nextWeather === weather
            && nextScale === scale
            && nextHeight === height) {
            return pose;
        }
        hour = nextHour;
        day = nextDay;
        season = nextSeason;
        weather = nextWeather;
        scale = nextScale;
        height = nextHeight;
        pose = build({
            hour,
            seasonName: SHADOW_SEASONS[season],
            weather,
            scale,
            height,
            phase: seasonPhase(day, season),
        });
        return pose;
    };
}

// Read-only diagnostics for the browser proof: the count of ground shadows
// that actually reached the canvas on the last presented frame.
export function resetEntityShadowPaints() { entityShadowPaints = 0; }
export function entityShadowPaintsForTest() { return entityShadowPaints; }

const currentEntityShadow = createShadowPoseCache(({ hour, seasonName, weather, scale, phase }) =>
    entityShadowFor(hour, seasonName, scale, weather, phase));

// The ground pool under a person or animal. It follows the same solar vector as
// the rooftops and the woods, so sunrise moves every shadow in the realm
// together and a fog bank softens all of them instead of only the buildings.
// One ellipse per visible body, capped by the existing entity culling; there is
// no extra world scan and no per-frame allocation. The fill colour is cached by
// its quantised alpha and carries that alpha itself, so a pool costs one style
// assignment and one fill instead of a save/restore pair around every body on
// the cold-start path.
let poolStyleAlpha = -1;
let poolStyleTint = -1;
let poolStyleFill = "";
export function paintEntityShadow(ctx, px, py, scale, radius, alphaScale = 1) {
    if (!ctx) return 0;
    const pose = currentEntityShadow(scale, 1);
    if (!pose || pose.alpha <= 0.004) return 0;
    const body = Math.max(0, Number(radius) || 0);
    // The pool is deliberately wider than the body. A same-size ellipse hides
    // underneath the sprite at rooftop zoom, which made the shadow exist in the
    // draw calls but not in the player's picture. The low-sun reach stretches
    // it and the offset below pushes it past the feet.
    const rx = Math.max(1.1, body * 1.3 + pose.reach * 0.18);
    const ry = Math.max(0.8, body * 0.46 + pose.reach * 0.08);
    // A caller may fade the pool to zero with zoom. The old 0.2 floor kept a
    // full-strength shadow after its zoom tier had already dropped the layer,
    // which is exactly the kind of hard visual switch 1.6.10 forbids.
    const fade = Number(alphaScale);
    if (!(fade > 0)) return 0;
    const alpha = Math.round(Math.min(0.42, pose.alpha * Math.min(1.2, fade)) * 100) / 100;
    if (alpha <= 0) return 0;
    // Sky shadow, not soot: the same tint owner as the rooftop hull. A low sun
    // adds blue to the pool instead of leaving the body shadow black at dusk.
    const tint = Math.round((Number(pose.altitude) || 0) * 40);
    if (alpha !== poolStyleAlpha || tint !== poolStyleTint) {
        poolStyleAlpha = alpha;
        poolStyleTint = tint;
        poolStyleFill = shadowFillStyle(pose.altitude, alpha);
    }
    ctx.fillStyle = poolStyleFill;
    ctx.beginPath();
    ctx.ellipse(px + pose.x * 0.8, py + pose.y * 0.8, rx, ry, pose.angle, 0, Math.PI * 2);
    ctx.fill();
    entityShadowPaints += 1;
    return 1;
}

// The district band can hold fifty structures. They all share one hour, one
// season, one weather state and one cell scale, so solving the sun per building
// paid for fifty identical trig passes. The shared cache holds the pose and its
// projection basis; the projected bar below still runs per building because its
// width is the building's own footprint.
// A district mixes heights (a wall, a house and a keep share the band), so a
// one-slot pose cache rebuilt the same solar vector for nearly every building
// after the shared-height change. Key the pose by caster height instead. The
// map is bounded by the small authored height table and cleared on overflow;
// a static mixed district solves each distinct height once, not once per bar.
let districtShadowPoseBuilds = 0;
function createKeyedShadowPoseCache(build, limit = 32) {
    const entries = new Map();
    // A homogeneous street repeats one height. Keep that lookup on the same
    // fast path as the old single-slot cache; only a genuinely mixed street
    // falls through to the bounded height map.
    let last = null;
    return function currentShadow(scaleValue, heightValue) {
        const rawHour = Number(state.timeOfDay);
        const nextHour = Number.isFinite(rawHour) ? rawHour : 12;
        const nextDay = Number(state.dayOfYear) || 0;
        const nextSeason = Math.max(0, Math.min(3, Number(state.seasonIndex) || 0));
        const nextWeather = String(state.weather || "clear");
        const nextScale = Number(scaleValue) || 1;
        const nextHeight = Number(heightValue) || 1;
        if (last
            && last.height === nextHeight
            && last.hour === nextHour
            && last.day === nextDay
            && last.season === nextSeason
            && last.weather === nextWeather
            && last.scale === nextScale) {
            return last.pose;
        }
        const cached = entries.get(nextHeight);
        if (cached
            && cached.hour === nextHour
            && cached.day === nextDay
            && cached.season === nextSeason
            && cached.weather === nextWeather
            && cached.scale === nextScale) {
            return cached.pose;
        }
        const pose = build({
            hour: nextHour,
            seasonName: SHADOW_SEASONS[nextSeason],
            weather: nextWeather,
            scale: nextScale,
            height: nextHeight,
            phase: seasonPhase(nextDay, nextSeason),
        });
        if (entries.size >= limit) entries.clear();
        last = {
            height: nextHeight,
            hour: nextHour,
            day: nextDay,
            season: nextSeason,
            weather: nextWeather,
            scale: nextScale,
            pose,
        };
        entries.set(nextHeight, last);
        districtShadowPoseBuilds += 1;
        return pose;
    };
}

const currentDistrictShadow = createKeyedShadowPoseCache(({ hour, seasonName, weather, scale, height, phase }) => {
    const shadow = buildingShadowFor(hour, seasonName, scale, height, weather, phase);
    const dirX = Number(shadow.x) || 0;
    const dirY = Number(shadow.y) || 0;
    const angle = Math.atan2(dirY, dirX);
    return {
        shadow,
        angle,
        absCos: Math.abs(Math.cos(angle)),
        absSin: Math.abs(Math.sin(angle)),
        travel: Math.hypot(dirX, dirY) * 0.6,
    };
});

export function resetDistrictShadowPoseBuilds() { districtShadowPoseBuilds = 0; }
export function districtShadowPoseBuildsForTest() { return districtShadowPoseBuilds; }

function drawBuildingZone(ctx, e, sx, sy, cellPx) {
    const size = getBuildingSize(e);
    const width = size.w * cellPx;
    const height = size.h * cellPx;
    const centerX = sx + cellPx / 2;
    const centerY = sy + cellPx / 2;
    const left = centerX - width / 2;
    const top = centerY - height / 2;
    const color = BUILDING_ROOF_COLOR[e.type] || "#8b8172";

    if (isLowEndPan() || isLowEndThriftView()) {
        // A reduced-density low-end frame is navigation or settle: one flat
        // parcel and one roof block keep every building anchored to its tile
        // without paying for shadows, tile courses, labels and clips. The
        // promoted rest frame restores the full district plan.
        const inset = Math.max(1.4, cellPx * 0.07);
        ctx.fillStyle = TABLETOP.paper;
        ctx.fillRect(left, top, width, height);
        ctx.fillStyle = color;
        ctx.fillRect(left + inset, top + inset, Math.max(0, width - inset * 2), Math.max(0, height - inset * 2));
        ctx.strokeStyle = TABLETOP.inkSoft;
        ctx.lineWidth = Math.max(1, Math.min(2.2, cellPx * 0.045));
        ctx.strokeRect(left + 0.5, top + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
        return;
    }

    ctx.save();
    // District footprints use the same solar direction as rooftop buildings.
    // At this zoom the shadow is only a few pixels, but a zoom step must not
    // flip it back to a fixed south-east stamp.
    const pose = currentDistrictShadow(Math.max(0.8, cellPx / CELL), buildingShadowHeightFor(e.type));
    const footprintAlpha = districtShadowAlpha(pose.shadow);
    if (footprintAlpha > 0.002) {
        // A cast shadow is a smear, not a second block. The old same-size
        // rectangle offset by the sun read as a duplicate building at golden
        // hour. Project the footprint along the light instead: the bar starts
        // at the near edge, keeps the building's cross-width and lengthens
        // with the solar reach. The shared angle and basis come from the cached
        // pose, so only this building's own width and height are projected.
        const along = pose.absCos * width + pose.absSin * height;
        const across = pose.absSin * width + pose.absCos * height;
        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.rotate(pose.angle);
        // One tint owner for the district bar, every body and the rooftop hull.
        ctx.fillStyle = shadowFillStyle(pose.shadow.altitude, footprintAlpha);
        ctx.fillRect(-along * 0.5, -across * 0.42, along + pose.travel, across * 0.84);
        ctx.restore();
    }
    if (tabletopEnabled()) {
        // District footprint as a building plan on parchment: cream parcel,
        // ink keyline, tinted roof block and a clipped set of tile courses.
        ctx.fillStyle = TABLETOP.paper;
        ctx.fillRect(left, top, width, height);
        ctx.strokeStyle = TABLETOP.inkSoft;
        ctx.lineWidth = Math.max(1, Math.min(2.2, cellPx * 0.045));
        ctx.strokeRect(left + 0.5, top + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));

        const inset = Math.max(1.7, cellPx * 0.07);
        const rx = left + inset, ry = top + inset;
        const rw = Math.max(0, width - inset * 2), rh = Math.max(0, height - inset * 2);
        ctx.fillStyle = hexWithAlpha(color, 0.84);
        ctx.fillRect(rx, ry, rw, rh);
        // A warm roof-tile wash keeps grey civic stores from reading as blank
        // stone counters on the parchment sheet.
        ctx.fillStyle = "rgba(166, 91, 69, 0.3)";
        ctx.fillRect(rx, ry, rw, rh);
        ctx.strokeStyle = hexWithAlpha(TABLETOP.roofInk, 0.65);
        ctx.lineWidth = Math.max(0.7, cellPx * 0.022);
        ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(0, rw - 1), Math.max(0, rh - 1));

        if (rw > 8 && rh > 6) {
            ctx.save();
            ctx.beginPath();
            ctx.rect(rx, ry, rw, rh);
            ctx.clip();
            ctx.strokeStyle = "rgba(60, 43, 28, 0.24)";
            ctx.lineWidth = Math.max(0.6, cellPx * 0.018);
            const course = Math.max(4, cellPx * 0.12);
            ctx.beginPath();
            for (let d = -rh; d < rw; d += course) {
                ctx.moveTo(rx + d, ry);
                ctx.lineTo(rx + d + rh, ry + rh);
            }
            ctx.stroke();
            ctx.restore();
            ctx.strokeStyle = hexWithAlpha(TABLETOP.roofInk, 0.5);
            ctx.lineWidth = Math.max(0.7, cellPx * 0.02);
            ctx.beginPath();
            ctx.moveTo(rx + rw * 0.18, ry + rh * 0.5);
            ctx.lineTo(rx + rw * 0.82, ry + rh * 0.5);
            ctx.stroke();
        }
    } else {
        ctx.fillStyle = hexWithAlpha(color, 0.5);
        ctx.fillRect(left, top, width, height);
        ctx.strokeStyle = hexWithAlpha(color, 0.98);
        ctx.lineWidth = Math.max(1, Math.min(2.2, cellPx * 0.045));
        ctx.strokeRect(left + 0.5, top + 0.5, Math.max(0, width - 1), Math.max(0, height - 1));
    }

    if (width >= 28 && height >= 16) {
        const label = DISTRICT_LABELS[e.type] || "BUILDING";
        const fontSize = Math.max(6, Math.min(9, cellPx * 0.18));
        ctx.font = `700 ${fontSize}px "Trebuchet MS", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (tabletopEnabled()) {
            ctx.fillStyle = TABLETOP.paper;
            ctx.fillRect(left + 2, centerY - fontSize * 0.8, width - 4, fontSize * 1.7);
            ctx.strokeStyle = TABLETOP.inkFaint;
            ctx.lineWidth = 0.7;
            ctx.strokeRect(left + 2.5, centerY - fontSize * 0.8 + 0.5, width - 5, fontSize * 1.7 - 1);
            ctx.fillStyle = TABLETOP.ink;
        } else {
            ctx.fillStyle = "rgba(12, 18, 17, 0.78)";
            ctx.fillRect(left + 2, centerY - fontSize * 0.8, width - 4, fontSize * 1.7);
            ctx.fillStyle = "#f4ead5";
        }
        ctx.fillText(label, centerX, centerY, width - 8);
    }
    ctx.restore();
}

// ═══════════════════════════════════════════════════════════════
//  LEVEL 3 — Rooftop view with readable activity icons
// ═══════════════════════════════════════════════════════════════

function drawBuildingLevel2(ctx, e, sx, sy, cellPx, tick) {
    const bs = getBuildingSize(e);
    const roofColor = BUILDING_ROOF_COLOR[e.type] || "#666";
    const scale = cellPx / CELL;

    const w = bs.w * cellPx;
    const h = bs.h * cellPx;
    const cx = sx + cellPx / 2;
    const cy = sy + cellPx / 2;
    const left = cx - w / 2;
    const top = cy - h / 2;
    // Details fade out rather than collapsing into noise on tiny footprints.
    const detail = Math.max(0, Math.min(1, (Math.min(w, h) - 20) / 46));

    ctx.save();

    // Ground shadow in two offsets for a softer edge.
    ctx.fillStyle = "rgba(0,0,0,0.16)";
    ctx.fillRect(left + 5 * scale, top + 5 * scale, w, h);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.fillRect(left + 2.5 * scale, top + 2.5 * scale, w, h);

    // Walls / plinth.
    ctx.fillStyle = lightenColor(roofColor, 0.42);
    ctx.fillRect(left, top, w, h);
    ctx.strokeStyle = darkenColor(roofColor, 0.45);
    ctx.lineWidth = Math.max(1, 1.4 * scale);
    ctx.strokeRect(left + 0.5, top + 0.5, Math.max(0, w - 1), Math.max(0, h - 1));

    // Roof slab with a north-west highlight and a south-east shade bevel.
    const inset = Math.max(1.6, 3.2 * scale);
    const rx = left + inset, ry = top + inset;
    const rw = Math.max(0, w - inset * 2), rh = Math.max(0, h - inset * 2);
    ctx.fillStyle = roofColor;
    ctx.fillRect(rx, ry, rw, rh);
    const bevel = Math.max(1, Math.min(rw, rh) * 0.09);
    ctx.fillStyle = "rgba(255,246,220,0.16)";
    ctx.fillRect(rx, ry, rw, bevel);
    ctx.fillRect(rx, ry, bevel, rh);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.fillRect(rx, ry + rh - bevel, rw, bevel);
    ctx.fillRect(rx + rw - bevel, ry, bevel, rh);

    // Tile courses, only where they remain legible.
    if (detail > 0.2) {
        ctx.globalAlpha = 0.14 * detail;
        ctx.strokeStyle = "#1c130d";
        ctx.lineWidth = Math.max(0.6, 0.8 * scale);
        const course = Math.max(4, 6.5 * scale);
        for (let y = ry + course; y < ry + rh - 1; y += course) {
            ctx.beginPath();
            ctx.moveTo(rx + 1, y);
            ctx.lineTo(rx + rw - 1, y);
            ctx.stroke();
        }
        ctx.globalAlpha = 1;
    }

    drawRoofDetail(ctx, e, {
        left, top, cx, cy, w, h, rx, ry, rw, rh, scale, tick, detail, roofColor
    });

    ctx.restore();
}

// Roof silhouettes and small props that make each structure type readable
// from above without loading a raster sprite for every building.
function drawRoofDetail(ctx, e, m) {
    const { cx, cy, rx, ry, rw, rh, scale, tick, detail, roofColor, w, h } = m;
    ctx.lineWidth = Math.max(1, 1.2 * scale);

    switch (e.type) {
        case TYPE.KEEP: {
            // A castle plan rather than a single roof slab: curtain wall,
            // courtyard, four corner towers and the central keep.
            const tower = Math.min(rw, rh) * 0.22;
            const wall = tower * 0.62;
            ctx.fillStyle = lightenColor(roofColor, 0.36);
            ctx.fillRect(rx, ry, rw, wall);
            ctx.fillRect(rx, ry + rh - wall, rw, wall);
            ctx.fillRect(rx, ry, wall, rh);
            ctx.fillRect(rx + rw - wall, ry, wall, rh);
            // Courtyard
            ctx.fillStyle = "rgba(96,83,60,0.62)";
            ctx.fillRect(rx + wall, ry + wall, rw - wall * 2, rh - wall * 2);
            ctx.fillStyle = "rgba(255,246,220,0.1)";
            ctx.fillRect(rx + wall, ry + wall, rw - wall * 2, Math.max(1, rh * 0.06));
            // Corner towers with conical slate roofs
            for (const [tx, ty] of [
                [rx + tower * 0.4, ry + tower * 0.4],
                [rx + rw - tower * 0.4, ry + tower * 0.4],
                [rx + tower * 0.4, ry + rh - tower * 0.4],
                [rx + rw - tower * 0.4, ry + rh - tower * 0.4]
            ]) {
                ctx.fillStyle = darkenColor(roofColor, 0.1);
                ctx.beginPath();
                ctx.arc(tx, ty, tower * 0.44, 0, Math.PI * 2);
                ctx.fill();
                ctx.fillStyle = "#8f7448";
                ctx.beginPath();
                ctx.arc(tx, ty, tower * 0.19, 0, Math.PI * 2);
                ctx.fill();
            }
            // Central keep with a pitched red roof and gold finial.
            const kw = rw * 0.42, kh = rh * 0.46;
            ctx.fillStyle = lightenColor(roofColor, 0.2);
            ctx.fillRect(cx - kw / 2, cy - kh / 2, kw, kh);
            ctx.fillStyle = "#7f3a2d";
            ctx.beginPath();
            ctx.moveTo(cx - kw * 0.62, cy - kh * 0.34);
            ctx.lineTo(cx, cy - kh * 0.08);
            ctx.lineTo(cx + kw * 0.62, cy - kh * 0.34);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = "rgba(255,226,170,0.4)";
            ctx.beginPath();
            ctx.moveTo(cx - kw * 0.62, cy - kh * 0.34);
            ctx.lineTo(cx, cy - kh * 0.08);
            ctx.lineTo(cx + kw * 0.62, cy - kh * 0.34);
            ctx.stroke();
            ctx.fillStyle = "#e8c46a";
            ctx.beginPath();
            ctx.arc(cx, cy - kh * 0.36, Math.max(1.4, 2 * scale), 0, Math.PI * 2);
            ctx.fill();
            // Royal banner above the gate
            const flag = Math.sin(tick * 0.15) * 2 * scale;
            ctx.fillStyle = "#6e695c";
            ctx.fillRect(cx - 1, ry - 15 * scale, 2 * scale, 17 * scale);
            ctx.fillStyle = "#8f2f30";
            ctx.beginPath();
            ctx.moveTo(cx + 1, ry - 15 * scale);
            ctx.lineTo(cx + 11 * scale + flag, ry - 11 * scale);
            ctx.lineTo(cx + 1, ry - 7 * scale);
            ctx.closePath();
            ctx.fill();
            break;
        }
        case TYPE.HOUSE:
        case TYPE.TAVERN:
        case TYPE.BARRACKS:
        case TYPE.STABLE: {
            // Gable ridge and sunlit eave.
            ctx.strokeStyle = darkenColor(roofColor, 0.42);
            ctx.beginPath();
            ctx.moveTo(rx, cy);
            ctx.lineTo(rx + rw, cy);
            ctx.stroke();
            ctx.strokeStyle = "rgba(255,244,214,0.3)";
            ctx.beginPath();
            ctx.moveTo(rx, cy - 1.4 * scale);
            ctx.lineTo(rx + rw, cy - 1.4 * scale);
            ctx.stroke();
            if (e.type === TYPE.HOUSE && detail > 0.35) {
                const chx = rx + rw * 0.72, chy = ry + rh * 0.1;
                ctx.fillStyle = "#54402e";
                ctx.fillRect(chx, chy, 5 * scale, 8 * scale);
                const puff = (tick * 0.02) % 1;
                ctx.fillStyle = "rgba(214,205,190,0.2)";
                ctx.beginPath();
                ctx.arc(chx + 2.5 * scale, chy - 4 * scale - puff * 10 * scale, (2 + puff * 3) * scale, 0, Math.PI * 2);
                ctx.fill();
            }
            if (e.type === TYPE.TAVERN) {
                ctx.fillStyle = "#7a5a32";
                ctx.fillRect(rx + rw * 0.14, ry + rh * 0.16, 2 * scale, 7 * scale);
                ctx.fillStyle = "#a9854f";
                ctx.fillRect(rx + rw * 0.14 - 3 * scale, ry + rh * 0.16 + 7 * scale, 9 * scale, 6 * scale);
            }
            if (e.type === TYPE.BARRACKS) {
                ctx.fillStyle = "#b8b2a4";
                ctx.beginPath();
                ctx.moveTo(cx, ry + rh * 0.3);
                ctx.lineTo(cx + 6 * scale, ry + rh * 0.42);
                ctx.lineTo(cx, ry + rh * 0.68);
                ctx.lineTo(cx - 6 * scale, ry + rh * 0.42);
                ctx.closePath();
                ctx.fill();
            }
            break;
        }
        case TYPE.FARM: {
            ctx.strokeStyle = "rgba(60,40,22,0.42)";
            ctx.lineWidth = Math.max(1, 1.3 * scale);
            for (let i = 0; i < 5; i++) {
                const y = ry + rh * (0.14 + i * 0.18);
                ctx.beginPath();
                ctx.moveTo(rx + 1, y);
                ctx.lineTo(rx + rw - 1, y);
                ctx.stroke();
            }
            if (detail > 0.3) {
                ctx.fillStyle = "rgba(240,214,140,0.45)";
                for (let i = 0; i < 4; i++) {
                    ctx.beginPath();
                    ctx.arc(rx + rw * (0.2 + i * 0.2), ry + rh * 0.5, 1.6 * scale, 0, Math.PI * 2);
                    ctx.fill();
                }
            }
            break;
        }
        case TYPE.LUMBER: {
            ctx.strokeStyle = "rgba(50,32,18,0.5)";
            for (let i = 0; i < 4; i++) {
                const x = rx + rw * (0.16 + i * 0.22);
                ctx.beginPath();
                ctx.moveTo(x, ry + 2);
                ctx.lineTo(x, ry + rh - 2);
                ctx.stroke();
            }
            break;
        }
        case TYPE.QUARRY: {
            ctx.fillStyle = "rgba(30,26,22,0.5)";
            ctx.beginPath();
            ctx.ellipse(cx, cy, rw * 0.3, rh * 0.28, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = "rgba(220,214,200,0.35)";
            ctx.beginPath();
            ctx.arc(cx - rw * 0.26, cy - rh * 0.2, 2.4 * scale, 0, Math.PI * 2);
            ctx.fill();
            break;
        }
        case TYPE.GOLDMINE: {
            ctx.fillStyle = "rgba(30,24,16,0.46)";
            ctx.fillRect(rx + rw * 0.2, ry + rh * 0.32, rw * 0.6, rh * 0.42);
            ctx.fillStyle = "#e8c46a";
            for (let i = 0; i < 5; i++) {
                ctx.beginPath();
                ctx.arc(rx + rw * (0.26 + (i % 3) * 0.2), ry + rh * (0.4 + Math.floor(i / 3) * 0.22), 1.8 * scale, 0, Math.PI * 2);
                ctx.fill();
            }
            break;
        }
        case TYPE.TEMPLE: {
            // Stone cross plan with a gold rosette at the crossing.
            ctx.fillStyle = "rgba(255,250,236,0.78)";
            ctx.fillRect(rx + rw * 0.43, ry + rh * 0.14, rw * 0.14, rh * 0.72);
            ctx.fillRect(rx + rw * 0.18, ry + rh * 0.41, rw * 0.64, rh * 0.14);
            ctx.strokeStyle = "rgba(120,98,64,0.55)";
            ctx.lineWidth = Math.max(1, 1 * scale);
            ctx.strokeRect(rx + rw * 0.43, ry + rh * 0.14, rw * 0.14, rh * 0.72);
            ctx.strokeRect(rx + rw * 0.18, ry + rh * 0.41, rw * 0.64, rh * 0.14);
            ctx.fillStyle = "rgba(212,170,74,0.9)";
            ctx.beginPath();
            ctx.arc(cx, cy, Math.min(rw, rh) * 0.1, 0, Math.PI * 2);
            ctx.fill();
            break;
        }
        case TYPE.TOWER: {
            ctx.fillStyle = lightenColor(roofColor, 0.18);
            const merlon = Math.max(2.5, rw * 0.16);
            for (let x = rx; x < rx + rw - merlon * 0.5; x += merlon * 2) {
                ctx.fillRect(x, ry - merlon * 0.5, merlon, merlon);
            }
            ctx.fillStyle = "rgba(20,16,12,0.6)";
            ctx.fillRect(cx - 1.5 * scale, cy - rh * 0.15, 3 * scale, rh * 0.3);
            break;
        }
        case TYPE.WALL: {
            ctx.fillStyle = lightenColor(roofColor, 0.22);
            const merlon = Math.max(2, rw * 0.09);
            for (let x = rx; x < rx + rw - merlon; x += merlon * 1.9) {
                ctx.fillRect(x, ry, merlon, rh * 0.42);
            }
            break;
        }
        case TYPE.MILL: {
            const angle = tick * 0.04;
            const arm = Math.min(w, h) * 0.42;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(angle);
            ctx.strokeStyle = "#4a3524";
            ctx.lineWidth = Math.max(1.2, 2 * scale);
            for (let i = 0; i < 4; i++) {
                ctx.beginPath();
                ctx.moveTo(0, 0);
                ctx.lineTo(0, -arm);
                ctx.stroke();
                ctx.fillStyle = "rgba(238,224,193,0.6)";
                ctx.fillRect(-2.4 * scale, -arm, 4.8 * scale, arm * 0.5);
                ctx.rotate(Math.PI / 2);
            }
            ctx.restore();
            break;
        }
        case TYPE.WONDER: {
            const radius = Math.min(rw, rh) * 0.26;
            ctx.fillStyle = "rgba(250,226,150,0.85)";
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
                const r = i % 2 ? radius * 0.4 : radius;
                const angle = -Math.PI / 2 + i * Math.PI / 5;
                const x = cx + Math.cos(angle) * r, y = cy + Math.sin(angle) * r;
                if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.fill();
            break;
        }
        case TYPE.BARREL: {
            ctx.strokeStyle = "rgba(30,22,14,0.55)";
            ctx.lineWidth = Math.max(1, 1.4 * scale);
            for (let i = 0; i < 3; i++) {
                ctx.beginPath();
                ctx.arc(cx, cy, Math.min(rw, rh) * (0.18 + i * 0.12), 0, Math.PI * 2);
                ctx.stroke();
            }
            break;
        }
        default:
            break;
    }

    // A warm window light reads as a lived-in settlement at close zoom.
    if (detail > 0.4 && ![TYPE.WALL, TYPE.FARM, TYPE.QUARRY, TYPE.BARREL, TYPE.WONDER].includes(e.type)) {
        const phase = (Number(e.x) || 0) * 0.7 + (Number(e.y) || 0) * 0.9;
        const glow = 1 + Math.sin(tick * 0.05 + phase) * 0.15;
        ctx.fillStyle = "rgba(250,206,120,0.66)";
        ctx.fillRect(cx - 2 * scale, cy + rh * 0.18, 4 * scale * glow, 3 * scale);
    }
}

// ═══════════════════════════════════════════════════════════════
//  LEVEL 4 — buildings with visible interiors
// ═══════════════════════════════════════════════════════════════

function drawBuildingLevel3(ctx, e, sx, sy, cellPx, tick) {
    const bs = getBuildingSize(e);
    const roofColor = BUILDING_ROOF_COLOR[e.type] || "#666";
    const scale = cellPx / CELL;

    const w = bs.w * cellPx;
    const h = bs.h * cellPx;
    const cx = sx + cellPx / 2;
    const cy = sy + cellPx / 2;
    const left = cx - w / 2;
    const top = cy - h / 2;

    // Schatten
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.fillRect(left + 4 * scale, top + 4 * scale, w, h);

    // Floor / interior surface
    ctx.fillStyle = "#d4c4a0";
    ctx.fillRect(left, top, w, h);

    // Outer walls (thick edge)
    ctx.strokeStyle = "#3a3020";
    ctx.lineWidth = 3 * scale;
    ctx.strokeRect(left, top, w, h);

    // Inner walls + fittings per building type
    drawInterior(ctx, e, left, top, w, h, scale, tick);

    // Roof overlay (semi-transparent, so the interior shows through)
    ctx.fillStyle = hexWithAlpha(roofColor, 0.25);
    ctx.fillRect(left + 2 * scale, top + 2 * scale, w - 4 * scale, h - 4 * scale);

    // Door
    ctx.fillStyle = "#5d4028";
    ctx.fillRect(cx - 4 * scale, top + h - 2 * scale, 8 * scale, 2 * scale);
}

function drawInterior(ctx, e, left, top, w, h, scale, tick) {
    const wallColor = "#6e5a3a";
    const furnColor = "#8a7a5a";

    switch (e.type) {
        case TYPE.KEEP: {
            // Throne room
            ctx.fillStyle = "#b5432e";
            ctx.fillRect(left + w * 0.35, top + h * 0.1, w * 0.3, h * 0.3);
            // Throne
            ctx.fillStyle = "#f2c744";
            ctx.fillRect(left + w * 0.42, top + h * 0.15, w * 0.16, h * 0.12);
            // Inner wall
            ctx.strokeStyle = wallColor;
            ctx.lineWidth = 2 * scale;
            ctx.beginPath();
            ctx.moveTo(left, top + h * 0.45);
            ctx.lineTo(left + w * 0.3, top + h * 0.45);
            ctx.moveTo(left + w * 0.7, top + h * 0.45);
            ctx.lineTo(left + w, top + h * 0.45);
            ctx.stroke();
            // Table
            ctx.fillStyle = furnColor;
            ctx.fillRect(left + w * 0.2, top + h * 0.55, w * 0.6, h * 0.15);
            break;
        }
        case TYPE.HOUSE: {
            // Inner wall (sleeping area / living area)
            ctx.strokeStyle = wallColor;
            ctx.lineWidth = 2 * scale;
            ctx.beginPath();
            ctx.moveTo(left + w * 0.55, top);
            ctx.lineTo(left + w * 0.55, top + h * 0.6);
            ctx.stroke();
            // Bed
            ctx.fillStyle = "#8a5a3a";
            ctx.fillRect(left + w * 0.65, top + h * 0.1, w * 0.25, h * 0.35);
            ctx.fillStyle = "#c9b28a";
            ctx.fillRect(left + w * 0.67, top + h * 0.12, w * 0.21, h * 0.15);
            // Table
            ctx.fillStyle = furnColor;
            ctx.fillRect(left + w * 0.1, top + h * 0.15, w * 0.3, h * 0.2);
            // Hearth
            ctx.fillStyle = "#4a3826";
            ctx.fillRect(left + w * 0.1, top + h * 0.65, w * 0.2, h * 0.2);
            ctx.fillStyle = "#d92626";
            ctx.beginPath();
            ctx.arc(left + w * 0.2, top + h * 0.75, 3 * scale, 0, Math.PI * 2);
            ctx.fill();
            break;
        }
        case TYPE.FARM: {
            // Furrows
            ctx.strokeStyle = "#5a3f25";
            ctx.lineWidth = 1.5 * scale;
            for (let i = 0; i < 5; i++) {
                const fy = top + h * (0.15 + i * 0.15);
                ctx.beginPath();
                ctx.moveTo(left + w * 0.05, fy);
                ctx.lineTo(left + w * 0.95, fy);
                ctx.stroke();
            }
            // Plants
            ctx.fillStyle = "#4a9e4e";
            for (let i = 0; i < 5; i++) {
                for (let j = 0; j < 4; j++) {
                    ctx.beginPath();
                    ctx.arc(
                        left + w * (0.15 + j * 0.22),
                        top + h * (0.12 + i * 0.15) + Math.sin(tick * 0.06 + i + j) * scale,
                        2 * scale, 0, Math.PI * 2
                    );
                    ctx.fill();
                }
            }
            break;
        }
        case TYPE.TAVERN: {
            // Bar
            ctx.fillStyle = "#5d4028";
            ctx.fillRect(left + w * 0.1, top + h * 0.15, w * 0.8, h * 0.1);
            // Tables
            ctx.fillStyle = furnColor;
            ctx.fillRect(left + w * 0.15, top + h * 0.45, w * 0.25, h * 0.2);
            ctx.fillRect(left + w * 0.55, top + h * 0.45, w * 0.25, h * 0.2);
            // Barrels
            ctx.fillStyle = "#6e4f30";
            ctx.beginPath();
            ctx.arc(left + w * 0.85, top + h * 0.2, 3 * scale, 0, Math.PI * 2);
            ctx.arc(left + w * 0.85, top + h * 0.35, 3 * scale, 0, Math.PI * 2);
            ctx.fill();
            break;
        }
        case TYPE.TEMPLE: {
            // Altar area
            ctx.fillStyle = "#e8e2d2";
            ctx.fillRect(left + w * 0.3, top + h * 0.1, w * 0.4, h * 0.25);
            // Golden altar
            ctx.fillStyle = "#f2c744";
            ctx.fillRect(left + w * 0.4, top + h * 0.15, w * 0.2, h * 0.1);
            // Glow
            const glow = 0.3 + Math.sin(tick * 0.08) * 0.2;
            ctx.fillStyle = `rgba(250,200,50,${glow})`;
            ctx.beginPath();
            ctx.arc(left + w * 0.5, top + h * 0.2, 8 * scale, 0, Math.PI * 2);
            ctx.fill();
            // Benches
            ctx.fillStyle = furnColor;
            for (let i = 0; i < 3; i++) {
                ctx.fillRect(left + w * 0.15, top + h * (0.5 + i * 0.13), w * 0.7, h * 0.06);
            }
            break;
        }
        case TYPE.BARRACKS: {
            // Weapon racks
            ctx.fillStyle = "#8a8578";
            ctx.fillRect(left + w * 0.05, top + h * 0.1, w * 0.15, h * 0.8);
            // Weapons
            ctx.strokeStyle = "#b8b2a4";
            ctx.lineWidth = 1.5 * scale;
            for (let i = 0; i < 4; i++) {
                ctx.beginPath();
                ctx.moveTo(left + w * 0.12, top + h * (0.15 + i * 0.18));
                ctx.lineTo(left + w * 0.12, top + h * (0.28 + i * 0.18));
                ctx.stroke();
            }
            // Training yard
            ctx.fillStyle = "#a08060";
            ctx.fillRect(left + w * 0.3, top + h * 0.2, w * 0.55, h * 0.6);
            // Straw dummy
            ctx.fillStyle = "#c9a83c";
            ctx.beginPath();
            ctx.arc(left + w * 0.58, top + h * 0.45, 4 * scale, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillRect(left + w * 0.56, top + h * 0.5, 4 * scale, 10 * scale);
            break;
        }
        case TYPE.LUMBER: {
            // Woodpile
            ctx.fillStyle = "#8a6238";
            for (let i = 0; i < 3; i++) {
                ctx.fillRect(left + w * 0.1, top + h * (0.15 + i * 0.22), w * 0.35, h * 0.14);
            }
            // Sawhorse
            ctx.strokeStyle = "#5d4028";
            ctx.lineWidth = 2 * scale;
            ctx.beginPath();
            ctx.moveTo(left + w * 0.65, top + h * 0.2);
            ctx.lineTo(left + w * 0.8, top + h * 0.5);
            ctx.moveTo(left + w * 0.8, top + h * 0.2);
            ctx.lineTo(left + w * 0.65, top + h * 0.5);
            ctx.stroke();
            break;
        }
        case TYPE.QUARRY: {
            // Pit
            ctx.fillStyle = "#3d3a34";
            ctx.beginPath();
            ctx.ellipse(left + w * 0.5, top + h * 0.5, w * 0.3, h * 0.25, 0, 0, Math.PI * 2);
            ctx.fill();
            // Stone pile
            ctx.fillStyle = "#8a867c";
            ctx.beginPath();
            ctx.arc(left + w * 0.2, top + h * 0.3, 3 * scale, 0, Math.PI * 2);
            ctx.arc(left + w * 0.15, top + h * 0.4, 2.5 * scale, 0, Math.PI * 2);
            ctx.fill();
            break;
        }
        case TYPE.MILL: {
            // Millstone
            ctx.fillStyle = "#8a867c";
            ctx.beginPath();
            ctx.arc(left + w * 0.5, top + h * 0.5, w * 0.2, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = "#5d4028";
            ctx.lineWidth = 2 * scale;
            ctx.stroke();
            // Flour sacks
            ctx.fillStyle = "#e8dcc0";
            ctx.fillRect(left + w * 0.1, top + h * 0.7, w * 0.2, h * 0.15);
            ctx.fillRect(left + w * 0.35, top + h * 0.7, w * 0.2, h * 0.15);
            break;
        }
        case TYPE.STABLE: {
            // Stalls
            ctx.strokeStyle = wallColor;
            ctx.lineWidth = 2 * scale;
            ctx.beginPath();
            ctx.moveTo(left + w * 0.5, top);
            ctx.lineTo(left + w * 0.5, top + h);
            ctx.stroke();
            // Hay
            ctx.fillStyle = "#e0c050";
            ctx.fillRect(left + w * 0.05, top + h * 0.6, w * 0.4, h * 0.2);
            ctx.fillRect(left + w * 0.55, top + h * 0.6, w * 0.4, h * 0.2);
            break;
        }
        case TYPE.TOWER: {
            // Compact guard platform, ladder and parapet.
            ctx.fillStyle = "#817b70";
            ctx.fillRect(left + w * 0.18, top + h * 0.12, w * 0.64, h * 0.76);
            ctx.strokeStyle = "#423d34";
            ctx.lineWidth = 2 * scale;
            ctx.strokeRect(left + w * 0.18, top + h * 0.12, w * 0.64, h * 0.76);
            ctx.strokeStyle = "#d6c8a6";
            ctx.lineWidth = 1.2 * scale;
            for (let i = 0; i < 4; i++) {
                const x = left + w * (0.29 + i * 0.14);
                ctx.beginPath();
                ctx.moveTo(x, top + h * 0.18);
                ctx.lineTo(x, top + h * 0.34);
                ctx.stroke();
            }
            ctx.fillStyle = "#b94c3e";
            ctx.fillRect(left + w * 0.46, top + h * 0.48, w * 0.08, h * 0.25);
            break;
        }
        case TYPE.WALL: {
            // Stone walkway and evenly spaced crenellations.
            ctx.fillStyle = "#938b7d";
            ctx.fillRect(left, top + h * 0.26, w, h * 0.48);
            ctx.fillStyle = "#c1b8a7";
            for (let i = 0; i < 5; i++) {
                ctx.fillRect(left + w * (0.04 + i * 0.2), top + h * 0.12, w * 0.12, h * 0.26);
            }
            ctx.fillStyle = "#554e44";
            ctx.fillRect(left + w * 0.04, top + h * 0.68, w * 0.92, h * 0.07);
            break;
        }
        case TYPE.WONDER: {
            // Monument chamber and central relic.
            ctx.fillStyle = "#b9a16b";
            ctx.fillRect(left + w * 0.24, top + h * 0.2, w * 0.52, h * 0.62);
            ctx.fillStyle = "#f1d17d";
            ctx.beginPath();
            ctx.moveTo(left + w * 0.5, top + h * 0.27);
            ctx.lineTo(left + w * 0.68, top + h * 0.55);
            ctx.lineTo(left + w * 0.5, top + h * 0.76);
            ctx.lineTo(left + w * 0.32, top + h * 0.55);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = "#fff0c0";
            ctx.lineWidth = 2 * scale;
            ctx.stroke();
            break;
        }
        default: {
            // Generic interior
            ctx.fillStyle = furnColor;
            ctx.fillRect(left + w * 0.2, top + h * 0.3, w * 0.6, h * 0.15);
            break;
        }
    }
}

// ═══════════════════════════════════════════════════════════════
//  PEOPLE — activity icons at zoom levels 3 and 4
// ═══════════════════════════════════════════════════════════════

function drawPersonDot(ctx, e, sx, sy, cellPx, overrideColor) {
    const scale = cellPx / CELL;
    const color = overrideColor || ROLE_COLORS[e.type] || "#aaa";
    const radius = Math.max(2, 3.5 * scale);

    const px = sx + cellPx / 2;
    const py = sy + cellPx / 2;

    paintEntityShadow(ctx, px, py + radius + 1, scale, radius * 1.15, 1.1);
    ctx.fillStyle = "#111";
    ctx.beginPath();
    ctx.arc(px, py, radius + 1, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
}

function drawPersonMiniature(ctx, entity, sx, sy, cellPx, overrideColor) {
    const scale = cellPx / CELL;
    const px = sx + cellPx / 2;
    const py = sy + cellPx / 2;
    // A tiny atlas token keeps a resident readable on the ink-and-paper field:
    // cream disc, dark keyline, then the existing body silhouette on top.
    if (tabletopEnabled()) {
        const tokenR = Math.max(1.6, 2.2 * scale);
        ctx.save();
        ctx.fillStyle = TABLETOP.paper;
        ctx.strokeStyle = TABLETOP.inkSoft;
        ctx.lineWidth = Math.max(0.6, 0.45 * scale);
        ctx.beginPath();
        ctx.ellipse(px, py + 1.2 * scale, tokenR * 1.35, tokenR * 2.05, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
    }
    const palette = appearanceRecordFor(entity)?.palette || null;
    const color = overrideColor || (palette ? palette.outfit : ROLE_COLORS[entity.type] || "#91a58f");
    const radius = Math.max(1.1, 2.2 * scale);
    ctx.save();
    // At landscape distance a cell is a few pixels and hundreds of extra fills
    // would hit the cold-start path for sub-pixel footprints. The fade is
    // continuous instead of a `cellPx >= 6` switch, so a wheel zoom cannot pop
    // every miniature's shadow off in one frame. The readable bands keep the
    // full pool; the far map keeps its readable dots.
    const shadowFade = Math.max(0, Math.min(1, (cellPx - 4.5) / 3.5));
    if (shadowFade > 0) paintEntityShadow(ctx, px, py + 2 * scale, scale, radius * 1.15, 1.1 * shadowFade);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(px, py + 1.2 * scale, radius * 0.8, radius * 1.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette ? palette.skin : "#e1c9a0";
    ctx.beginPath();
    ctx.arc(px, py - radius * 0.9, Math.max(0.9, radius * 0.42), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette ? palette.hair : "#513c2c";
    ctx.beginPath();
    ctx.arc(px, py - radius * 1.08, Math.max(0.8, radius * 0.34), Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawPersonRoleIcon(ctx, e, sx, sy, cellPx) {
    const px = sx + cellPx / 2;
    const py = sy + cellPx / 2;
    const radius = Math.max(5, Math.min(10, cellPx * 0.34));
    const palette = appearanceRecordFor(e)?.palette || null;
    // The district band is the cold-start view: up to fifty badges per frame.
    // A live sun pool there is a few pixels under a badge that already carries
    // a dark rim, and those fifty fills were the difference between a 16.7 ms
    // frame and a missed vsync while a terrain bake was slicing. Rooftop and
    // interior bodies keep the pool, where a person is actually readable.
    ctx.save();
    if (tabletopEnabled()) {
        ctx.fillStyle = TABLETOP.paper;
        ctx.beginPath(); ctx.arc(px, py, radius + 3.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = TABLETOP.inkSoft;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(px, py, radius + 3.5, 0, Math.PI * 2); ctx.stroke();
    } else {
        ctx.fillStyle = "rgba(9,15,17,0.92)";
        ctx.beginPath(); ctx.arc(px, py, radius + 2, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = palette ? palette.outfit : ROLE_COLORS[e.type] || "#65756b";
    ctx.beginPath(); ctx.arc(px, py, radius, 0, Math.PI * 2); ctx.fill();
    if (palette) {
        ctx.fillStyle = palette.accent;
        ctx.beginPath(); ctx.arc(px, py, radius - 2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = palette.outfit;
        ctx.beginPath(); ctx.arc(px, py, radius - 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.font = Math.max(8, Math.min(13, cellPx * 0.54)) + "px \"Apple Color Emoji\",\"Segoe UI Emoji\",sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(getEmoji(e), px, py + 0.5);
    ctx.restore();
}

// The district-view badge is pure glyph work: ring, badge, gloss, emoji and
// crown are identical for every resident with the same profession/status and
// zoom. Rasterising the colour emoji for every person on every frame is
// expensive on a software canvas. Cache that small static badge once; bob,
// lean, walk feet and draw order stay per entity around the same transform.
const PERSON_ICON_CACHE_LIMIT = 320;
let personIconSprites = new Map();

function personIconSpriteFor(emoji, badgeColor, statusColor, baseRadius, scale, isKing, isWorking) {
    const key = emoji + "|" + badgeColor + "|" + statusColor + "|" + baseRadius.toFixed(2) + "|" + (isKing ? 1 : 0) + "|" + (isWorking ? 1 : 0);
    let sprite = personIconSprites.get(key);
    if (sprite) return sprite;
    if (personIconSprites.size >= PERSON_ICON_CACHE_LIMIT) personIconSprites.clear();
    const margin = Math.ceil(8 * scale);
    const size = Math.max(8, Math.ceil(baseRadius * 2 + margin * 2 + 4 * scale));
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const sctx = canvas.getContext("2d");
    if (!sctx) return null;
    sctx.translate(size / 2, size / 2);

    // No ground shadow belongs in this cached badge. The old sprite baked a
    // fixed south-pointing pill under every resident, which survived midnight
    // and doubled with the live sun pool at noon. paintEntityShadow() is the
    // single owner of a body's ground shadow now.
    sctx.fillStyle = "#111";
    sctx.beginPath();
    sctx.arc(0, 0, baseRadius + 2 * scale, 0, Math.PI * 2);
    sctx.fill();
    sctx.fillStyle = statusColor;
    sctx.beginPath();
    sctx.arc(0, 0, baseRadius, 0, Math.PI * 2);
    sctx.fill();

    sctx.fillStyle = isWorking ? lightenColor(badgeColor, 0.25) : badgeColor;
    sctx.beginPath();
    sctx.arc(0, 0, baseRadius - 1.5 * scale, 0, Math.PI * 2);
    sctx.fill();

    sctx.fillStyle = "rgba(255,255,255,0.14)";
    sctx.beginPath();
    sctx.ellipse(-baseRadius * 0.25, -baseRadius * 0.35, baseRadius * 0.45, baseRadius * 0.3, -0.4, 0, Math.PI * 2);
    sctx.fill();

    const fontSize = Math.max(8, Math.round(baseRadius * 1.2));
    sctx.font = `${fontSize}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    sctx.textAlign = "center";
    sctx.textBaseline = "middle";
    sctx.fillText(emoji, 0, 1 * scale);

    if (isKing) {
        sctx.fillStyle = "#f2c744";
        const crownY = -baseRadius - 6 * scale;
        sctx.beginPath();
        sctx.moveTo(-5 * scale, crownY + 4 * scale);
        sctx.lineTo(-5 * scale, crownY);
        sctx.lineTo(-2 * scale, crownY + 3 * scale);
        sctx.lineTo(0, crownY - 2 * scale);
        sctx.lineTo(2 * scale, crownY + 3 * scale);
        sctx.lineTo(5 * scale, crownY);
        sctx.lineTo(5 * scale, crownY + 4 * scale);
        sctx.closePath();
        sctx.fill();
    }
    sprite = { canvas, offset: size / 2 };
    personIconSprites.set(key, sprite);
    return sprite;
}

function drawPersonIcon(ctx, e, sx, sy, cellPx, tick, topDown = false) {
    if (topDown) {
        drawPersonTopDown(ctx, e, sx, sy, cellPx);
        return;
    }

    const scale = cellPx / CELL;
    const now = performance.now() / 1000;
    const speed = Math.hypot(e.velocityX || 0, e.velocityY || 0);
    const isMoving = speed > 0.05;
    const isWorking = e.visualState === "work";
    const isFleeing = e.visualState === "flee";

    const baseRadius = (ICON_RADIUS[e.type] || 13) * scale;
    const palette = appearanceRecordFor(e)?.palette || null;
    const badgeColor = palette ? palette.outfit : ROLE_COLORS[e.type] || "#52525b";
    const emoji = getEmoji(e);

    const walkCycle = Math.sin(now * 10 + e.anim);
    const bobAmount = isMoving ? walkCycle * 2.5 * scale : Math.sin(now * 2 + e.anim) * 0.6 * scale;
    const lean = isMoving ? Math.max(-0.15, Math.min(0.15, (e.velocityX || 0) * 0.06)) : 0;

    const px = sx + cellPx / 2;
    const py = sy + cellPx / 2;

    const statusColor = isFleeing ? "#ef4444" : isWorking ? (palette ? palette.accent : "#f59e0b") : badgeColor;
    const sprite = personIconSpriteFor(emoji, badgeColor, statusColor, baseRadius, scale, e.isKing, isWorking);

    // The badge floats; the sun-facing pool under it keeps the person on the
    // ground at every hour instead of gluing a fixed blob under the feet.
    paintEntityShadow(ctx, px, py + baseRadius * 1.02, scale, baseRadius * 0.95, 1);
    ctx.save();
    ctx.translate(px, py - 4 * scale + bobAmount);
    ctx.rotate(lean);

    if (sprite) {
        ctx.drawImage(sprite.canvas, -sprite.offset, -sprite.offset);
    } else {
        // A minimal 2D shim without canvas support still gets the readable badge.
        ctx.fillStyle = statusColor;
        ctx.beginPath();
        ctx.arc(0, 0, baseRadius, 0, Math.PI * 2);
        ctx.fill();
    }

    // Feet
    if (isMoving) {
        ctx.fillStyle = "#1a1410";
        ctx.beginPath();
        ctx.ellipse(-3 * scale + walkCycle * 2.5 * scale, baseRadius + 2 * scale, 3 * scale, 1.8 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(3 * scale - walkCycle * 2.5 * scale, baseRadius + 2 * scale, 3 * scale, 1.8 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.restore();
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
}

function drawHeldTool(ctx, entity, palette, scale) {
    const job = String(entity.job || "").toLowerCase();
    const isFarm = /farmer|forester/.test(job);
    const isAxe = /woodcutter|sawyer/.test(job);
    const isPick = /miner|mason/.test(job);
    const isHammer = /builder|miller|baker/.test(job);
    const isBow = job === "archer";
    const isSpear = /guard|soldier|knight/.test(job);
    const isStaff = /healer|acolyte|scholar|priest/.test(job);
    const isPouch = /merchant|innkeeper|hauler/.test(job);
    if (!isFarm && !isAxe && !isPick && !isHammer && !isBow && !isSpear && !isStaff && !isPouch) return;
    ctx.save();
    ctx.translate(5.1 * scale, 0.8 * scale);
    ctx.lineCap = "round";
    ctx.strokeStyle = "#5b3d24";
    ctx.fillStyle = "#b9a88a";
    ctx.lineWidth = Math.max(1, 1.15 * scale);
    if (isFarm) {
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -9 * scale); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(-2.4 * scale, -8 * scale); ctx.lineTo(2.8 * scale, -8.6 * scale); ctx.stroke();
    } else if (isAxe) {
        ctx.beginPath(); ctx.moveTo(0, 1 * scale); ctx.lineTo(0, -8 * scale); ctx.stroke();
        ctx.fillStyle = "#aeb5b0";
        ctx.beginPath(); ctx.moveTo(0, -8 * scale); ctx.lineTo(4.2 * scale, -7 * scale); ctx.lineTo(1 * scale, -4.5 * scale); ctx.closePath(); ctx.fill();
    } else if (isPick) {
        ctx.beginPath(); ctx.moveTo(0, 1 * scale); ctx.lineTo(0, -9 * scale); ctx.stroke();
        ctx.strokeStyle = "#aeb5b0";
        ctx.beginPath(); ctx.moveTo(-3.5 * scale, -8.2 * scale); ctx.lineTo(3.5 * scale, -9.4 * scale); ctx.stroke();
    } else if (isHammer) {
        ctx.beginPath(); ctx.moveTo(0, 1 * scale); ctx.lineTo(0, -7.5 * scale); ctx.stroke();
        ctx.fillStyle = "#9a9b91";
        ctx.fillRect(-2.4 * scale, -9.2 * scale, 4.8 * scale, 2.4 * scale);
    } else if (isBow) {
        ctx.strokeStyle = "#7b522d";
        ctx.beginPath(); ctx.arc(-1 * scale, -2 * scale, 6 * scale, -1.2, 1.2); ctx.stroke();
        ctx.strokeStyle = "#d8c9a1";
        ctx.beginPath(); ctx.moveTo(1.2 * scale, -7.7 * scale); ctx.lineTo(1.2 * scale, 3.7 * scale); ctx.stroke();
    } else if (isSpear) {
        ctx.beginPath(); ctx.moveTo(0, 1 * scale); ctx.lineTo(0, -11 * scale); ctx.stroke();
        ctx.fillStyle = "#aeb5b0";
        ctx.beginPath(); ctx.moveTo(0, -13 * scale); ctx.lineTo(2 * scale, -9.5 * scale); ctx.lineTo(-2 * scale, -9.5 * scale); ctx.closePath(); ctx.fill();
    } else if (isStaff) {
        ctx.beginPath(); ctx.moveTo(0, 1 * scale); ctx.lineTo(0, -9.5 * scale); ctx.stroke();
        ctx.fillStyle = palette.accent;
        ctx.beginPath(); ctx.arc(0, -10.2 * scale, 2 * scale, 0, Math.PI * 2); ctx.fill();
    } else {
        ctx.fillStyle = palette.accent;
        ctx.fillRect(-2 * scale, -2 * scale, 4.2 * scale, 5 * scale);
        ctx.strokeStyle = "#6b4a2d";
        ctx.strokeRect(-2 * scale, -2 * scale, 4.2 * scale, 5 * scale);
    }
    ctx.restore();
}

function drawPersonTopDown(ctx, entity, sx, sy, cellPx) {
    const scale = cellPx / CELL;
    const speed = Math.hypot(entity.velocityX || 0, entity.velocityY || 0);
    const moving = speed > 0.05;
    const now = performance.now() / 1000;
    const gait = moving ? Math.sin(now * 13 + entity.anim) : 0;
    const appearanceRecord = appearanceRecordFor(entity);
    const appearance = appearanceRecord?.appearance || null;
    const palette = appearanceRecord?.palette || {
        skin: "#e4c7a1", skinShade: "#c9a47d", hair: "#513c2c",
        outfit: ROLE_COLORS[entity.type] || "#647b68", outfitShade: "#394a35",
        accent: "#c5a35d", accessory: "#8d7754"
    };
    const build = appearance ? [0.9, 1, 1.1][appearance.build] : 1;
    const working = entity.visualState === "work" || entity.routinePhase === 1;
    const rotation = moving ? Math.atan2(entity.velocityY, entity.velocityX) + Math.PI / 2 : 0;
    const px = sx + cellPx / 2;
    const py = sy + cellPx / 2;

    // Ground contact first, in world space: a rotated body must not rotate its
    // own shadow, because the light does not turn with the walk direction.
    paintEntityShadow(ctx, px, py + 4 * scale, scale, 8.2 * scale, 1.05);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rotation);
    ctx.lineCap = "round";

    // Boots and legs remain visible around the tunic.
    ctx.strokeStyle = "#2b2119";
    ctx.lineWidth = Math.max(1.4, 2.2 * scale);
    ctx.beginPath();
    ctx.moveTo(-2.1 * scale, 2.8 * scale);
    ctx.lineTo(-2.4 * scale, 6.2 * scale + gait * 0.9 * scale);
    ctx.moveTo(2.1 * scale, 2.8 * scale);
    ctx.lineTo(2.4 * scale, 6.2 * scale - gait * 0.9 * scale);
    ctx.stroke();
    ctx.strokeStyle = "#6b4c30";
    ctx.lineWidth = Math.max(1, 1.5 * scale);
    ctx.beginPath();
    ctx.moveTo(-3.4 * scale, 6.2 * scale + gait * 0.9 * scale);
    ctx.lineTo(-1.7 * scale, 6.2 * scale + gait * 0.9 * scale);
    ctx.moveTo(1.7 * scale, 6.2 * scale - gait * 0.9 * scale);
    ctx.lineTo(3.4 * scale, 6.2 * scale - gait * 0.9 * scale);
    ctx.stroke();

    // Cloak, torso and a bright belt read as tailored clothing rather than a dot.
    ctx.fillStyle = palette.outfitShade;
    ctx.beginPath();
    ctx.ellipse(0, 0.9 * scale, 5.1 * build * scale, 6.8 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.outfit;
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.15 * build * scale, 6.05 * scale, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = lightenColor(palette.outfit, 0.16);
    ctx.beginPath();
    ctx.ellipse(-1.2 * scale, -1.4 * scale, 1.5 * scale, 2.7 * scale, -0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = Math.max(1, 1.25 * scale);
    ctx.beginPath();
    ctx.moveTo(-3.1 * scale, 2.1 * scale);
    ctx.lineTo(3.1 * scale, 2.1 * scale);
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.beginPath();
    ctx.arc(0, 2.1 * scale, 1.1 * scale, 0, Math.PI * 2);
    ctx.fill();

    // Arms and hands: the working pose reaches forward toward the tool.
    ctx.strokeStyle = palette.outfit;
    ctx.lineWidth = Math.max(1.2, 1.8 * scale);
    const armY = working ? -3.2 * scale : 1.3 * scale;
    ctx.beginPath();
    ctx.moveTo(-3.4 * scale, -1.3 * scale);
    ctx.lineTo(-5.8 * scale, armY + gait * 0.25 * scale);
    ctx.moveTo(3.4 * scale, -1.3 * scale);
    ctx.lineTo(5.8 * scale, armY - gait * 0.25 * scale);
    ctx.stroke();
    ctx.fillStyle = palette.skin;
    ctx.beginPath();
    ctx.arc(-5.9 * scale, armY + gait * 0.25 * scale, 1.25 * scale, 0, Math.PI * 2);
    ctx.arc(5.9 * scale, armY - gait * 0.25 * scale, 1.25 * scale, 0, Math.PI * 2);
    ctx.fill();

    // Neck, head and species/sex-specific hair.
    ctx.fillStyle = palette.skinShade;
    ctx.fillRect(-1.5 * scale, -4.6 * scale, 3 * scale, 2.2 * scale);
    ctx.fillStyle = palette.skin;
    ctx.beginPath();
    ctx.arc(0, -6.2 * scale, 3.55 * scale, 0, Math.PI * 2);
    ctx.fill();
    if (appearance && entity.person?.species === "elf") {
        ctx.fillStyle = palette.skin;
        ctx.beginPath();
        ctx.moveTo(-3.2 * scale, -6.4 * scale);
        ctx.lineTo(-5.1 * scale, -8.1 * scale);
        ctx.lineTo(-3.1 * scale, -7.4 * scale);
        ctx.moveTo(3.2 * scale, -6.4 * scale);
        ctx.lineTo(5.1 * scale, -8.1 * scale);
        ctx.lineTo(3.1 * scale, -7.4 * scale);
        ctx.fill();
    }
    ctx.fillStyle = palette.hair;
    ctx.beginPath();
    ctx.arc(0, -6.5 * scale, 3.45 * scale, Math.PI, Math.PI * 2);
    ctx.fill();
    if (appearance?.hair === 2) {
        ctx.beginPath();
        ctx.ellipse(2.5 * scale, -5.3 * scale, 1.1 * scale, 3.1 * scale, 0.18, 0, Math.PI * 2);
        ctx.fill();
    } else if (appearance?.hair === 3) {
        ctx.beginPath();
        ctx.ellipse(-2.7 * scale, -5 * scale, 1.1 * scale, 2.9 * scale, -0.18, 0, Math.PI * 2);
        ctx.ellipse(2.7 * scale, -5 * scale, 1.1 * scale, 2.9 * scale, 0.18, 0, Math.PI * 2);
        ctx.fill();
    } else if (appearance?.hair === 4) {
        ctx.beginPath();
        ctx.arc(-2.5 * scale, -8.5 * scale, 1.15 * scale, 0, Math.PI * 2);
        ctx.arc(0, -9.1 * scale, 1.2 * scale, 0, Math.PI * 2);
        ctx.arc(2.5 * scale, -8.5 * scale, 1.15 * scale, 0, Math.PI * 2);
        ctx.fill();
    }
    if (appearance?.beard === 2) {
        ctx.fillStyle = palette.hair;
        ctx.beginPath();
        ctx.ellipse(0, -4.4 * scale, 2.5 * scale, 2.1 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
    } else if (appearance?.beard === 1) {
        ctx.strokeStyle = palette.hair;
        ctx.globalAlpha = 0.55;
        ctx.lineWidth = 1.2 * scale;
        ctx.beginPath();
        ctx.arc(0, -5.2 * scale, 2.1 * scale, 0.25, Math.PI - 0.25);
        ctx.stroke();
        ctx.globalAlpha = 1;
    } else if (appearance?.beard === 3) {
        ctx.strokeStyle = palette.hair;
        ctx.lineWidth = 1.3 * scale;
        ctx.beginPath();
        ctx.moveTo(-1.3 * scale, -5.1 * scale);
        ctx.lineTo(1.3 * scale, -5.1 * scale);
        ctx.stroke();
    }
    ctx.fillStyle = palette.skinShade;
    ctx.beginPath();
    ctx.arc(0, -7.8 * scale, 0.8 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(27, 21, 16, 0.82)";
    ctx.beginPath();
    ctx.arc(-1.15 * scale, -7.2 * scale, 0.45 * scale, 0, Math.PI * 2);
    ctx.arc(1.15 * scale, -7.2 * scale, 0.45 * scale, 0, Math.PI * 2);
    ctx.fill();

    // Accessories are the final visual distinction between two similar outfits.
    if (appearance?.accessory === 1) {
        ctx.fillStyle = palette.accessory;
        ctx.fillRect(3.4 * scale, 0.3 * scale, 3.1 * scale, 4.6 * scale);
        ctx.strokeStyle = darkenColor(palette.accessory, 0.35);
        ctx.lineWidth = 1.1 * scale;
        ctx.beginPath();
        ctx.moveTo(-2.2 * scale, -3.7 * scale);
        ctx.lineTo(4.2 * scale, 2.1 * scale);
        ctx.stroke();
    } else if (appearance?.accessory === 2) {
        ctx.strokeStyle = palette.accessory;
        ctx.lineWidth = 1.5 * scale;
        ctx.beginPath();
        ctx.arc(0, -3.7 * scale, 2.4 * scale, 0.2, Math.PI - 0.2);
        ctx.stroke();
    } else if (appearance?.accessory === 3) {
        ctx.fillStyle = palette.accessory;
        ctx.beginPath();
        ctx.arc(0, -2.3 * scale, 1.1 * scale, 0, Math.PI * 2);
        ctx.fill();
    } else if (appearance?.accessory === 4) {
        ctx.strokeStyle = palette.accessory;
        ctx.lineWidth = 1.2 * scale;
        ctx.beginPath();
        ctx.moveTo(-2.2 * scale, -8.1 * scale);
        ctx.lineTo(-5 * scale, -11 * scale);
        ctx.stroke();
    }

    if (working) drawHeldTool(ctx, entity, palette, scale);

    // A small profession badge keeps jobs legible without covering the portrait.
    ctx.fillStyle = "rgba(13, 20, 20, 0.82)";
    ctx.beginPath();
    ctx.arc(7.3 * scale, -8.2 * scale, 3.3 * scale, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `${Math.max(6, 7 * scale)}px "Apple Color Emoji","Segoe UI Emoji",sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(getEmoji(entity), 7.3 * scale, -8.2 * scale);

    if (entity.isKing) {
        ctx.fillStyle = "#f2c744";
        ctx.beginPath();
        ctx.moveTo(-3.2 * scale, -10.1 * scale);
        ctx.lineTo(-2.6 * scale, -13.6 * scale);
        ctx.lineTo(0, -11.2 * scale);
        ctx.lineTo(2.6 * scale, -13.6 * scale);
        ctx.lineTo(3.2 * scale, -10.1 * scale);
        ctx.closePath();
        ctx.fill();
    }

    ctx.restore();
}

function drawEnemyIcon(ctx, e, sx, sy, cellPx, tick) {
    const emoji = e.type === TYPE.GOBLIN ? "👺" : e.type === TYPE.ORC ? "👹" : "🧌";
    const color = ROLE_COLORS[e.type] || "#6b2c2c";
    drawPersonIconGeneric(ctx, e, sx, sy, cellPx, tick, emoji, color);
}

function drawPersonIconGeneric(ctx, e, sx, sy, cellPx, tick, emoji, color) {
    const scale = cellPx / CELL;
    const now = performance.now() / 1000;
    const speed = Math.hypot(e.velocityX || 0, e.velocityY || 0);
    const isMoving = speed > 0.05;

    const baseRadius = (ICON_RADIUS[e.type] || 12) * scale;
    const bob = isMoving ? Math.sin(now * 9 + e.anim) * 2.5 * scale : Math.sin(now * 2 + e.anim) * 0.7 * scale;

    const px = sx + cellPx / 2;
    const py = sy + cellPx / 2;

    paintEntityShadow(ctx, px, py + baseRadius * 1.05, scale, baseRadius, 1);
    ctx.save();
    ctx.translate(px, py - 4 * scale + bob);

    if (tabletopEnabled()) {
        ctx.fillStyle = TABLETOP.paper;
        ctx.beginPath();
        ctx.arc(0, 0, baseRadius + 3.5 * scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = TABLETOP.inkSoft;
        ctx.lineWidth = Math.max(0.8, 0.8 * scale);
        ctx.beginPath();
        ctx.arc(0, 0, baseRadius + 3.5 * scale, 0, Math.PI * 2);
        ctx.stroke();
    } else {
        ctx.fillStyle = "#111";
        ctx.beginPath();
        ctx.arc(0, 0, baseRadius + 2 * scale, 0, Math.PI * 2);
        ctx.fill();
    }
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, baseRadius, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = lightenColor(color, 0.2);
    ctx.beginPath();
    ctx.arc(0, 0, baseRadius - 1.5 * scale, 0, Math.PI * 2);
    ctx.fill();

    const fontSize = Math.max(8, Math.round(baseRadius * 1.15));
    ctx.font = `${fontSize}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(emoji, 0, 1 * scale);

    if (isMoving) {
        const step = Math.sin(now * 10 + e.anim);
        ctx.fillStyle = "#1a1410";
        ctx.beginPath();
        ctx.ellipse(-2 * scale + step * 2 * scale, baseRadius + 1.5 * scale, 2.5 * scale, 1.5 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(2 * scale - step * 2 * scale, baseRadius + 1.5 * scale, 2.5 * scale, 1.5 * scale, 0, 0, Math.PI * 2);
        ctx.fill();
    }

    ctx.restore();
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
}

// ═══════════════════════════════════════════════════════════════
//  EMOJI & COLOUR HELPERS
// ═══════════════════════════════════════════════════════════════

function getEmoji(entity) {
    if (entity.isKing) return JOB_ICONS.king;
    if (entity.isRoyalCreature) return entity.creature?.icon || "🐉";
    if (entity.isDragon) return "🐉";
    if (entity.type === TYPE.GUARD)  return JOB_ICONS.guard;
    if (entity.type === TYPE.ARCHER) return JOB_ICONS.archer;
    if (entity.type === TYPE.KNIGHT) return JOB_ICONS.knight;
    if (entity.type === TYPE.PRIEST) return JOB_ICONS.priest;
    if (entity.type === TYPE.VILLAGER) return JOB_ICONS[entity.job] || JOB_ICONS.wanderer;
    return JOB_ICONS.idle;
}

function lightenColor(hex, amount) {
    if (hex.startsWith("rgb")) return hex;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgb(${Math.min(255, r + Math.floor((255 - r) * amount))},${Math.min(255, g + Math.floor((255 - g) * amount))},${Math.min(255, b + Math.floor((255 - b) * amount))})`;
}

function darkenColor(hex, amount) {
    if (hex.startsWith("rgb")) return hex;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgb(${Math.max(0, Math.floor(r * (1 - amount)))},${Math.max(0, Math.floor(g * (1 - amount)))},${Math.max(0, Math.floor(b * (1 - amount)))})`;
}

function hexWithAlpha(hex, alpha) {
    if (hex.startsWith("rgb")) return hex.replace("rgb", "rgba").replace(")", `,${alpha})`);
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r},${g},${b},${alpha})`;
}
