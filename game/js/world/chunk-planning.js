// ═══════════════════════════════════════════════════════════════
//  CHUNK PLANNING — device budget, places, geometry and prefetch plan
//
//  Pure planning inputs consumed by the streamer and the chunk store.
//  The plan is derived from the current camera, view bounds, zoom, velocity,
//  expected direction, anchors and device profile; nothing here waits for a
//  throttled snapshot published by the execution loop.
// ═══════════════════════════════════════════════════════════════

import { state } from '../core/state.js';
import { TYPE } from '../core/types.js';
import {
    CHUNK_SIZE, chunkId, isChunkCoordinate, clampChunkCoordinate,
} from './coordinates.js';
import { FRONTIER_BLEND } from './frontier.js';

// ── device resources ────────────────────────────────────────────
// One bounded profile per device class. Weak phones keep one worker, fewer
// ahead chunks and a smaller durable cache; desktops can keep more ahead and
// prepare two worker jobs at once without starving the simulation.
export function detectDeviceProfile(env = {}) {
    const nav = env.navigator ?? globalThis.navigator ?? {};
    const settings = env.settings ?? state.settings ?? {};
    const cores = Math.max(1, Number(nav.hardwareConcurrency) || 4);
    const memory = Math.max(1, Number(nav.deviceMemory) || 4);
    const renderScale = Number(env.renderScale ?? state.renderScale) || 1;
    const lowSetting = Number(settings.renderScale);
    const lowEnd = settings.forestPerformance === true
        || (Number.isFinite(lowSetting) && lowSetting > 0 && lowSetting < 0.85)
        || renderScale < 0.85
        || cores <= 4 || memory <= 2;
    const high = !lowEnd && cores >= 8 && memory >= 8;
    return {
        tier: lowEnd ? 'low' : high ? 'high' : 'medium',
        workerCount: lowEnd ? 1 : high ? 2 : 1,
        nearLimit: lowEnd ? 32 : 48,
        farLimit: lowEnd ? 110 : high ? 180 : 160,
        totalLimit: lowEnd ? 140 : high ? 210 : 200,
        dataCacheLimit: lowEnd ? 36 : high ? 96 : 64,
        durableLimit: lowEnd ? 32 : high ? 96 : 64,
        recordLimit: lowEnd ? 160 : high ? 360 : 260,
        prefetchLeadChunks: lowEnd ? 2 : high ? 4 : 3,
        prefetchLeadTiles: lowEnd ? 96 : high ? 224 : 160,
        lookaheadSeconds: lowEnd ? 0.55 : high ? 1.1 : 0.8,
        maxAheadChunks: lowEnd ? 3 : high ? 8 : 5,
        maxRequestsPerUpdate: lowEnd ? 4 : high ? 16 : 8,
        maxQueue: lowEnd ? 24 : high ? 64 : 40,
        generationSliceMs: lowEnd ? 0.55 : high ? 1.5 : 1.0,
        memoryBudgetMb: lowEnd ? 48 : high ? 160 : 96,
    };
}

// ── important places and retention anchors ─────────────────────
const MOBILE_TYPES = new Set([
    TYPE.VILLAGER, TYPE.GUARD, TYPE.ARCHER, TYPE.KNIGHT, TYPE.PRIEST,
    TYPE.DRAGON, TYPE.DEER, TYPE.GOBLIN, TYPE.ORC, TYPE.TROLL,
]);

function cleanLabel(value, fallback) {
    const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 48);
    return text || fallback;
}

export function validPoint(x, y) {
    return Number.isFinite(Number(x)) && Number.isFinite(Number(y));
}

// The player reference is the crown keep when one exists, otherwise the
// camera centre stands in for the player's position. Keeping this in one
// helper lets prefetch and retention share the same player anchor.
export function playerWorldPosition(fallback = null) {
    const keep = Array.isArray(state.entities)
        ? state.entities.find(entity => entity && !entity.dead && entity.type === TYPE.KEEP)
        : null;
    if (keep && validPoint(keep.x, keep.y)) return { x: Number(keep.x) + 0.5, y: Number(keep.y) + 0.5, kind: 'keep' };
    if (fallback && validPoint(fallback.x, fallback.y)) return { x: Number(fallback.x), y: Number(fallback.y), kind: 'camera' };
    return { x: (Number(state.worldW) || 176) / 2, y: (Number(state.worldH) || 176) / 2, kind: 'realm-centre' };
}

// Every place the player must be able to find again, and the reason its
// chunk is retained. This is a presentation/streaming index, never a second
// owner for the places themselves.
export function collectImportantPlaces({ view = null, includeUnits = false } = {}) {
    const places = [];
    const seen = new Set();
    const add = place => {
        if (!place || !validPoint(place.x, place.y)) return;
        const id = String(place.id || `${place.kind}:${Math.floor(place.x)}:${Math.floor(place.y)}`);
        if (seen.has(id)) return;
        seen.add(id);
        places.push({
            id,
            kind: place.kind || 'place',
            label: cleanLabel(place.label, 'Place'),
            x: Number(place.x),
            y: Number(place.y),
            priority: Number(place.priority) || 500,
            pinReason: place.pinReason || 'important-place',
            icon: place.icon || '\u25c6',
            color: place.color || '#f2c744',
            chunkKey: chunkId(Math.floor(Number(place.x) / CHUNK_SIZE), Math.floor(Number(place.y) / CHUNK_SIZE)),
        });
    };
    const entities = Array.isArray(state.entities) ? state.entities : [];
    const viewBounds = view && validPoint(view.left, view.top) && validPoint(view.right, view.bottom)
        ? view : null;
    for (const entity of entities) {
        if (!entity || entity.dead) continue;
        if (entity.type === TYPE.KEEP) {
            add({
                id: 'place:keep:' + entity.id, kind: 'settlement', label: 'Crown Keep',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 1200,
                pinReason: 'player-settlement', icon: '\u2302', color: '#f2c744',
            });
            continue;
        }
        if (entity.type === TYPE.TOWN_HALL) {
            add({
                id: 'place:townhall:' + entity.id, kind: 'settlement', label: 'Town Hall',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 1050,
                pinReason: 'settlement', icon: '\u2302', color: '#f2c744',
            });
        }
        const construction = entity.construction;
        if (construction && !construction.complete && !construction.done
            && Number(construction.stage ?? 0) < 3) {
            add({
                id: 'place:site:' + entity.id, kind: 'construction', label: 'Building site',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 900,
                pinReason: 'construction-site', icon: '\u2692', color: '#eab308',
            });
        }
        if (entity.isEnemy?.()) {
            add({
                id: 'place:battle:' + entity.id, kind: 'battle', label: 'Battle',
                x: entity.x + 0.5, y: entity.y + 0.5, priority: 1100,
                pinReason: 'active-battle', icon: '\u2694', color: '#e11d48',
            });
        }
        if ((includeUnits || viewBounds) && !entity.isBuilding?.() && MOBILE_TYPES.has(entity.type)) {
            const inViewBounds = viewBounds
                && entity.x >= viewBounds.left - 4 && entity.x <= viewBounds.right + 4
                && entity.y >= viewBounds.top - 4 && entity.y <= viewBounds.bottom + 4;
            if (inViewBounds && entity.type !== TYPE.VILLAGER && entity.type !== TYPE.DEER) {
                add({
                    id: 'place:unit:' + entity.id, kind: 'unit', label: 'Visible unit',
                    x: entity.x + 0.5, y: entity.y + 0.5, priority: 700,
                    pinReason: 'visible-unit', icon: '\u2022', color: '#f8fafc',
                });
            }
        }
    }
    const seats = Array.isArray(state.settlements?.seats) ? state.settlements.seats : [];
    const routeSeats = new Set();
    if (Array.isArray(state.worldMap?.routes)) {
        for (const route of state.worldMap.routes) {
            if (route && route.seatId) routeSeats.add(String(route.seatId));
        }
    }
    if (routeSeats.size) {
        for (const seat of seats) {
            if (!seat || !routeSeats.has(String(seat.id))) continue;
            add({
                id: 'place:trade:' + seat.id, kind: 'trade', label: cleanLabel(seat.name, 'Trade depot'),
                x: Number(seat.x) + 0.5, y: Number(seat.y) + 0.5, priority: 850,
                pinReason: 'trade-route', icon: '\u21c4', color: '#38bdf8',
            });
        }
    }
    const royalExpeditions = state.exploration?.royal;
    const expeditionSites = Array.isArray(royalExpeditions?.sites) ? royalExpeditions.sites : [];
    for (const site of expeditionSites) {
        if (!site || !validPoint(site.x, site.y)) continue;
        if (!site.known && !site.cleared && site.id !== royalExpeditions?.active?.siteId) continue;
        add({
            id: 'place:expedition:' + (site.id || site.x + ':' + site.y),
            kind: 'expedition', label: cleanLabel(site.name || site.title, 'Expedition site'),
            x: Number(site.x) + 0.5, y: Number(site.y) + 0.5, priority: 800,
            pinReason: 'expedition', icon: '\u2726', color: '#a78bfa',
        });
    }
    // Important events can carry an explicit coordinate. They are optional
    // presentation markers; a non-spatial event never pins a chunk.
    const eventCandidates = [];
    if (state.activeEvent && typeof state.activeEvent === 'object') eventCandidates.push(state.activeEvent);
    if (Array.isArray(state.eventMarkers)) eventCandidates.push(...state.eventMarkers);
    for (const event of eventCandidates) {
        if (!event || !validPoint(event.x, event.y)) continue;
        add({
            id: 'place:event:' + (event.id || event.title || event.x + ':' + event.y),
            kind: 'event', label: cleanLabel(event.title || event.name, 'Important event'),
            x: Number(event.x), y: Number(event.y), priority: 950,
            pinReason: 'important-event', icon: '\u2691', color: '#fb923c',
        });
    }
    places.sort((a, b) => b.priority - a.priority || a.label.localeCompare(b.label));
    return places.slice(0, 96);
}

export function collectRetentionAnchors({ view = null } = {}) {
    const places = collectImportantPlaces({ view, includeUnits: true });
    if (!view || !validPoint(view.left, view.top) || !validPoint(view.right, view.bottom)) return places;
    const worldW = Math.max(1, Number(state.worldW) || 1);
    const worldH = Math.max(1, Number(state.worldH) || 1);
    // Legacy settlements always stay pinned. Frontier courts, sites and
    // markers are anchored only while their chunk is near the player's view;
    // once the camera leaves, their chunk unloads so the regional simulation
    // resumes from the synced ledger instead of staying resident forever.
    return places.filter(place => {
        const inLegacy = place.x >= 0 && place.y >= 0 && place.x < worldW && place.y < worldH;
        if (inLegacy) return true;
        return place.x >= view.left - CHUNK_SIZE && place.x <= view.right + CHUNK_SIZE
            && place.y >= view.top - CHUNK_SIZE && place.y <= view.bottom + CHUNK_SIZE;
    });
}

export function chunkRectDistanceToLegacy(cx, cy, worldW, worldH) {
    const x0 = cx * CHUNK_SIZE, y0 = cy * CHUNK_SIZE;
    const x1 = x0 + CHUNK_SIZE, y1 = y0 + CHUNK_SIZE;
    const dx = x1 <= 0 ? -x1 : x0 >= worldW ? x0 - worldW : 0;
    const dy = y1 <= 0 ? -y1 : y0 >= worldH ? y0 - worldH : 0;
    return Math.hypot(dx, dy);
}

export function chunkFullyInLegacy(cx, cy, worldW = Number(state.worldW) || 1, worldH = Number(state.worldH) || 1) {
    return cx >= 0 && cy >= 0
        && (cx + 1) * CHUNK_SIZE <= worldW
        && (cy + 1) * CHUNK_SIZE <= worldH;
}

export function chunkNeedsLegacyBlend(cx, cy, worldW = Number(state.worldW) || 1, worldH = Number(state.worldH) || 1) {
    if (chunkFullyInLegacy(cx, cy, worldW, worldH)) return true;
    return chunkRectDistanceToLegacy(cx, cy, worldW, worldH) <= FRONTIER_BLEND + 2;
}

export function chunkKeyFor(cx, cy) {
    const c = clampChunkCoordinate(cx);
    const r = clampChunkCoordinate(cy);
    if (c === null || r === null) return null;
    return chunkId(c, r);
}

export function finiteOr(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
}

export function inView(x, y, view) {
    if (!view) return false;
    return x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
}

// Build the desired chunk set from the live frame input. The result is pure
// data: viewport chunks, ahead-of-camera candidates derived from velocity and
// direction, pinned places, the player's chunk and its neighbours. The device
// profile bounds every prefetch budget in this call.
export function buildDesiredPlan(input, profileNow, context, { anchors = [] } = {}) {
    const centerX = Number.isFinite(input.centerX) ? input.centerX : (Number(input.center?.x) || 0);
    const centerY = Number.isFinite(input.centerY) ? input.centerY : (Number(input.center?.y) || 0);
    const left = Number.isFinite(input.left) ? input.left : centerX - (Number(input.halfW) || 64);
    const top = Number.isFinite(input.top) ? input.top : centerY - (Number(input.halfH) || 64);
    const right = Number.isFinite(input.right) ? input.right : centerX + (Number(input.halfW) || 64);
    const bottom = Number.isFinite(input.bottom) ? input.bottom : centerY + (Number(input.halfH) || 64);
    const zoom = finiteOr(input.zoom, 1);
    const tier = Number(input.renderZoomScale) > 0 && zoom / Number(input.renderZoomScale) < 0.34 ? 'far' : 'near';
    const desired = new Map();
    const add = (cx, cy, priority, active, render, reason) => {
        if (!isChunkCoordinate(cx, cy)) return;
        if (chunkFullyInLegacy(cx, cy, context.worldW, context.worldH)) return;
        const key = chunkId(cx, cy);
        const existing = desired.get(key);
        if (existing) {
            if (priority > existing.priority) {
                existing.priority = priority;
                existing.reason = reason;
            }
            if (active) existing.active = true;
            if (render) existing.render = true;
            return;
        }
        desired.set(key, { cx, cy, key, priority, active, render, reason, tier });
    };
    const pad = Number(input.chunkPad) || 0;
    const cx0 = clampChunkCoordinate(Math.floor(left / CHUNK_SIZE) - pad);
    const cx1 = clampChunkCoordinate(Math.ceil(right / CHUNK_SIZE) + pad);
    const cy0 = clampChunkCoordinate(Math.floor(top / CHUNK_SIZE) - pad);
    const cy1 = clampChunkCoordinate(Math.ceil(bottom / CHUNK_SIZE) + pad);
    for (let cy = cy0; cy <= cy1; cy++) {
        for (let cx = cx0; cx <= cx1; cx++) {
            const dx = (cx + 0.5) * CHUNK_SIZE - centerX;
            const dy = (cy + 0.5) * CHUNK_SIZE - centerY;
            const distance = Math.hypot(dx, dy);
            add(cx, cy, 1000 - distance * 0.05, true, true, 'viewport');
        }
    }
    // Velocity and expected direction drive the ahead-of-camera window.
    let dirX = finiteOr(input.expectedX, 0);
    let dirY = finiteOr(input.expectedY, 0);
    let speed = Math.hypot(finiteOr(input.velocityX, 0), finiteOr(input.velocityY, 0));
    if (speed > 0.05 && (Math.abs(dirX) + Math.abs(dirY) < 0.01)) {
        dirX = finiteOr(input.velocityX, 0) / speed;
        dirY = finiteOr(input.velocityY, 0) / speed;
    }
    const dirLength = Math.hypot(dirX, dirY);
    if (dirLength > 0.05) { dirX /= dirLength; dirY /= dirLength; }
    const moving = dirLength > 0.05 || speed > 0.5;
    if (moving) {
        const lead = Math.max(profileNow.prefetchLeadChunks * CHUNK_SIZE,
            Math.min(profileNow.prefetchLeadTiles * 1.8,
                Math.max(profileNow.prefetchLeadTiles, speed * profileNow.lookaheadSeconds)));
        const aheadX = centerX + dirX * lead;
        const aheadY = centerY + dirY * lead;
        const reachX = Math.max(32, (right - left) * 0.5 + 32);
        const reachY = Math.max(32, (bottom - top) * 0.5 + 32);
        const ax0 = clampChunkCoordinate(Math.floor((aheadX - reachX) / CHUNK_SIZE));
        const ax1 = clampChunkCoordinate(Math.ceil((aheadX + reachX) / CHUNK_SIZE));
        const ay0 = clampChunkCoordinate(Math.floor((aheadY - reachY) / CHUNK_SIZE));
        const ay1 = clampChunkCoordinate(Math.ceil((aheadY + reachY) / CHUNK_SIZE));
        const candidates = [];
        for (let cy = ay0; cy <= ay1; cy++) {
            for (let cx = ax0; cx <= ax1; cx++) {
                // The viewport already owns these chunks; spending the
                // ahead budget on them would prefetch nothing new.
                if (desired.has(chunkId(cx, cy))) continue;
                const wx = (cx + 0.5) * CHUNK_SIZE;
                const wy = (cy + 0.5) * CHUNK_SIZE;
                const toX = wx - centerX, toY = wy - centerY;
                const along = toX * dirX + toY * dirY;
                if (along <= 8) continue;
                const lateral = Math.abs(-toX * dirY + toY * dirX);
                if (lateral > Math.max(reachX, reachY) * 1.35) continue;
                const alignment = Math.max(0, 1 - lateral / Math.max(96, lead));
                const priority = 500 + alignment * 320 + Math.max(0, 1 - along / Math.max(lead, 160)) * 120;
                const legacy = chunkNeedsLegacyBlend(cx, cy, context.worldW, context.worldH);
                candidates.push({ cx, cy, priority: priority - (legacy ? 180 : 0) });
            }
        }
        candidates.sort((a, b) => b.priority - a.priority);
        for (const candidate of candidates.slice(0, profileNow.maxAheadChunks)) {
            add(candidate.cx, candidate.cy, candidate.priority, false, false, 'ahead');
        }
    }
    // Pinned places are prepared ahead of raw movement even when the
    // player jumps across the world to one of them.
    const placeList = Array.isArray(input.places) && input.places.length
        ? input.places
        : Array.isArray(input.anchors) && input.anchors.length
            ? input.anchors : anchors;
    for (const place of placeList || []) {
        if (!place || !validPoint(place.x, place.y)) continue;
        const cx = Math.floor(Number(place.x) / CHUNK_SIZE);
        const cy = Math.floor(Number(place.y) / CHUNK_SIZE);
        add(cx, cy, 760 + Math.min(240, Number(place.priority) || 0) * 0.1, true,
            inView(place.x, place.y, { left, top, right, bottom }), place.kind || 'anchor');
    }
    const player = input.player && validPoint(input.player.x, input.player.y)
        ? input.player : playerWorldPosition();
    if (player) {
        const px = Math.floor(player.x / CHUNK_SIZE);
        const py = Math.floor(player.y / CHUNK_SIZE);
        add(px, py, 900, true, false, 'player-position');
        for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
                if (!dx && !dy) continue;
                add(px + dx, py + dy, 620, false, false, 'player-neighbour');
            }
        }
    }
    const ordered = [...desired.values()].sort((a, b) => b.priority - a.priority);
    return { ordered, bounds: { left, top, right, bottom }, tier, centerX, centerY };
}
