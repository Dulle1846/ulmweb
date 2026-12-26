// ═══════════════════════════════════════════════════════════════
//  ENTITIES — spawn, management, opening layout
// ═══════════════════════════════════════════════════════════════

import { WORLD_WIDTH, WORLD_HEIGHT, BUILDING_SIZE } from '../core/config.js';
import { TYPE, Entity } from '../core/types.js';
import { state } from '../core/state.js';
import { randInt as seededRandInt } from '../core/random.js';
import {ensurePersonProfile} from '../systems/people.js';
import {findNearestResourceNode} from '../systems/resource-geography.js';
const randInt=(min,max)=>seededRandInt(min,max,"entity");

// ── Create entity ──────────────────────────────────────────

const MAX_WORLD_ENTITIES=900;
const MAX_MOBILE_ENTITIES=420;
const MOBILE_TYPES=new Set([TYPE.VILLAGER,TYPE.GUARD,TYPE.ARCHER,TYPE.KNIGHT,TYPE.PRIEST,TYPE.DRAGON,TYPE.DEER,TYPE.GOBLIN,TYPE.ORC,TYPE.TROLL]);
export function canSpawnEntity(type, count = 1) {
    const requested = Number(count);
    if (!Number.isSafeInteger(requested) || requested < 0) return false;
    if (requested === 0) return true;
    let total=0,mobile=0;
    for(const entity of state.entities){
        if(entity.dead)continue;
        total++;
        if(MOBILE_TYPES.has(entity.type))mobile++;
    }
    return total + requested <= MAX_WORLD_ENTITIES &&
        (!MOBILE_TYPES.has(type) || mobile + requested <= MAX_MOBILE_ENTITIES);
}

export function spawnEntity(tx, ty, type, options = {}) {
    if(!canSpawnEntity(type))return null;
    const entity = new Entity(tx, ty, type);
    const serial = Number.isSafeInteger(state.nextEntityId) && state.nextEntityId > 0 ? state.nextEntityId : 1;
    state.nextEntityId = serial + 1;
    // A deterministic caller (frontier materialisation) can hand in a stable
    // identity so a save, unload and re-entry resolve to the same unit.
    const requestedId = options && typeof options.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(options.id) ? options.id : "";
    entity.id = requestedId || ("e" + (Number(state.worldSeed) || 1).toString(36) + "-" + serial.toString(36));
    if (type === TYPE.VILLAGER) { entity.personId = entity.id; ensurePersonProfile(entity); }

    if (entity.isUnit()) {
        entity.home = { x: tx, y: ty };
        entity.anchor = { x: tx, y: ty };
    }

    if (type === TYPE.KEEP) {
        entity.hp = 1200;
        entity.maxHp = 1200;
    }

    state.entities.push(entity);
    if(entity.isBuilding())state.buildingCollisionVersion=(state.buildingCollisionVersion||0)+1;
    return entity;
}

// ── Helper queries ─────────────────────────────────────────────

export function buildingAt(tx, ty) {
    return buildingOverlaps(tx, ty, null);
}

// Check the full rectangular footprint, not only the building's centre tile.
// Placement scans used to walk every building for every candidate tile and
// recompute every footprint. The building list is static between
// collision-version bumps, so build a small spatial grid and precompute the
// scaled AABBs once. Dead entries are still filtered in the query because
// deaths do not bump the collision version.
const COLLISION_CELL = 4;
// The bucket key must stay unique over the whole coordinate guard: tiles
// ±1,000,000 give ±250,000 cells, and a scaled footprint adds at most a few
// cells at the edge. The old ±2048-cell offset folded every cell past 8,192
// tiles into one shared bucket, so far-apart frontier buildings piled into one
// list and every overlap query there scanned all of them.
const COLLISION_GRID_OFFSET = 260_000;
const COLLISION_GRID_STRIDE = 520_000;
export function collisionCellKey(gx, gy) {
    return (gx + COLLISION_GRID_OFFSET) * COLLISION_GRID_STRIDE + (gy + COLLISION_GRID_OFFSET);
}
let collisionCacheEntities = null;
let collisionCacheVersion = null;
let collisionCacheLength = -1;
let collisionGrid = null;
let collisionQueryStamp = 0;

function collisionIndex() {
    const version = state.buildingCollisionVersion || 0;
    if (collisionCacheEntities !== state.entities || collisionCacheVersion !== version
        || collisionCacheLength !== state.entities.length) {
        collisionGrid = new Map();
        for (const entity of state.entities) {
            if (!entity.isBuilding()) continue;
            const size = BUILDING_SIZE[entity.type] || { w: 1, h: 1 };
            const scale = Math.max(0.25, Number(entity.footprintScale) || 1);
            const entry = {
                entity,
                left: entity.x + 0.5 - size.w * scale / 2,
                right: entity.x + 0.5 + size.w * scale / 2,
                top: entity.y + 0.5 - size.h * scale / 2,
                bottom: entity.y + 0.5 + size.h * scale / 2,
                stamp: 0,
            };
            const minX = Math.floor(entry.left / COLLISION_CELL);
            const maxX = Math.floor(entry.right / COLLISION_CELL);
            const minY = Math.floor(entry.top / COLLISION_CELL);
            const maxY = Math.floor(entry.bottom / COLLISION_CELL);
            for (let gx = minX; gx <= maxX; gx++) {
                for (let gy = minY; gy <= maxY; gy++) {
                    const key = collisionCellKey(gx, gy);
                    let bucket = collisionGrid.get(key);
                    if (!bucket) {
                        bucket = [];
                        collisionGrid.set(key, bucket);
                    }
                    bucket.push(entry);
                }
            }
        }
        collisionCacheEntities = state.entities;
        collisionCacheVersion = version;
        collisionCacheLength = state.entities.length;
    }
    return collisionGrid;
}

export function buildingOverlaps(tx, ty, type, footprintScale = 1, ignore = null) {
    const scale = Math.max(0.25, Math.min(6, Number(footprintScale) || 1));
    const baseCandidate = BUILDING_SIZE[type] || { w: 1, h: 1 };
    const candidate = { w: baseCandidate.w * scale, h: baseCandidate.h * scale };
    const left = tx + 0.5 - candidate.w / 2;
    const right = tx + 0.5 + candidate.w / 2;
    const top = ty + 0.5 - candidate.h / 2;
    const bottom = ty + 0.5 + candidate.h / 2;
    const grid = collisionIndex();
    const stamp = ++collisionQueryStamp;
    const minX = Math.floor(left / COLLISION_CELL);
    const maxX = Math.floor(right / COLLISION_CELL);
    const minY = Math.floor(top / COLLISION_CELL);
    const maxY = Math.floor(bottom / COLLISION_CELL);
    for (let gx = minX; gx <= maxX; gx++) {
        for (let gy = minY; gy <= maxY; gy++) {
            const bucket = grid.get(collisionCellKey(gx, gy));
            if (!bucket) continue;
            for (const entry of bucket) {
                if (entry.stamp === stamp) continue;
                entry.stamp = stamp;
                if (entry.entity.dead || entry.entity === ignore) continue;
                if (left < entry.right && right > entry.left
                    && top < entry.bottom && bottom > entry.top) return true;
            }
        }
    }
    return false;
}

export function getEntitiesOfType(type) {
    return state.entities.filter(e => !e.dead && e.type === type);
}

export function getNearestEnemy(x, y, maxDist = Infinity) {
    let best = null;
    let bestDist = maxDist;

    for (const e of state.entities) {
        if (e.dead || !e.isEnemy()) continue;
        const d = Math.hypot(e.x - x, e.y - y);
        if (d < bestDist) {
            bestDist = d;
            best = e;
        }
    }

    return best;
}

export function getNearestFriendlyBuilding(x, y, type, maxDist = Infinity) {
    let best = null;
    let bestDist = maxDist;

    for (const e of state.entities) {
        if (e.dead || !e.isBuilding() || e.type !== type) continue;
        const d = Math.hypot(e.x - x, e.y - y);
        if (d < bestDist) {
            bestDist = d;
            best = e;
        }
    }

    return best;
}

// ── Opening layout of the kingdom ─────────────────────────────

// A building site is dry only when every tile of its real footprint is above
// the tide line. The footprint is centred on x+0.5/y+0.5; even sizes extend
// one tile east/south of the anchor, while odd sizes extend equally.
function dryFootprintAt(x, y, type) {
    if (!state.heightMap || !state.terrainPixW || !state.terrainPixH) return true;
    const size = BUILDING_SIZE[type] || { w: 1, h: 1 };
    const minOx = -Math.floor((Math.max(1, Number(size.w) || 1) - 1) / 2);
    const maxOx = Math.floor(Math.max(1, Number(size.w) || 1) / 2);
    const minOy = -Math.floor((Math.max(1, Number(size.h) || 1) - 1) / 2);
    const maxOy = Math.floor(Math.max(1, Number(size.h) || 1) / 2);
    const sea = Number(state.seaLevel) || 0.33;
    const res = Math.max(1, Number(state.terrainResolution) || 1);
    for (let oy = minOy; oy <= maxOy; oy++) {
        for (let ox = minOx; ox <= maxOx; ox++) {
            const px = Math.min(state.terrainPixW - 1, Math.max(0, Math.floor((x + ox + 0.5) * res)));
            const py = Math.min(state.terrainPixH - 1, Math.max(0, Math.floor((y + oy + 0.5) * res)));
            const h = state.heightMap[py * state.terrainPixW + px];
            if (Number.isFinite(h) && h < sea + 0.012) return false;
        }
    }
    return true;
}

function findDryStart(cx, cy, type) {
    if (dryFootprintAt(cx, cy, type)) return { cx, cy };
    const maxRadius = Math.max(48, Math.round((Number(state.worldW) || WORLD_WIDTH) * 0.22));
    for (let radius = 1; radius <= maxRadius; radius++) {
        for (let ox = -radius; ox <= radius; ox++) {
            for (let oy = -radius; oy <= radius; oy++) {
                if (Math.max(Math.abs(ox), Math.abs(oy)) !== radius) continue;
                const x = cx + ox, y = cy + oy;
                if (x < 3 || y < 3 || x > (Number(state.worldW) || WORLD_WIDTH) - 4 || y > (Number(state.worldH) || WORLD_HEIGHT) - 4) continue;
                if (dryFootprintAt(x, y, type)) return { cx: x, cy: y };
            }
        }
    }
    return { cx, cy };
}

export function initStartingKingdom() {
    const center = findDryStart(
        Math.floor((Number(state.worldW) || WORLD_WIDTH) / 2),
        Math.floor((Number(state.worldH) || WORLD_HEIGHT) / 2),
        TYPE.KEEP
    );
    const cx = center.cx, cy = center.cy;

    // Keep
    const keep = spawnEntity(cx, cy, TYPE.KEEP);

    // Houses and production buildings use the same dry footprint search as
    // the later additions. A coastal keep sits near the shore, so a fixed
    // offset that landed in the sea used to leave a house or farm afloat.
    const h1 = placeExtra(TYPE.HOUSE, -5, -3);
    const h2 = placeExtra(TYPE.HOUSE, 6, -6);
    const h3 = placeExtra(TYPE.HOUSE, -3, 7);

    // Production buildings
    const farm1 = placeExtra(TYPE.FARM, 8, 4);
    const farm2 = placeExtra(TYPE.FARM, 9, 5);
    const goldmine = placeExtra(TYPE.GOLDMINE, 12, -10);
    const temple = placeExtra(TYPE.TEMPLE, -10, 2);
    // The opening realm already keeps a wayside shrine and a court of law. They
    // are complete structures, but clergy and judges remain paid appointments
    // the crown must make; the shrine is a real branch of the temple, not a
    // second free temple.
    const shrine = placeExtra(TYPE.SHRINE, -12, 3);
    const court = placeExtra(TYPE.COURT, -10, -6);

    // The starting settlement already owns the physical infrastructure its
    // first production chains need. These are complete buildings, not free
    // construction placeholders; the crown must still staff and supply them.
    function placeExtra(type, ox, oy) {
        // A coastal keep can sit within a few tiles of the shore. The old
        // five-tile search stayed inside the water for the western buildings
        // and silently returned null; widen it and reject wet footprints.
        for (let radius = 0; radius <= 18; radius++) {
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
                    const x = cx + ox + dx, y = cy + oy + dy;
                    if (!dryFootprintAt(x, y, type)) continue;
                    if (!buildingOverlaps(x, y, type)) return spawnEntity(x, y, type);
                }
            }
        }
        return null;
    }
    function placeNearResource(type, kind, fallbackOx, fallbackOy) {
        let node = null;
        try { node = findNearestResourceNode(kind, cx, cy, 36); } catch { /* unit fixtures may not build geography */ }
        return placeExtra(type, node ? node.x - cx : fallbackOx, node ? node.y - cy : fallbackOy);
    }
    const lumber = placeNearResource(TYPE.LUMBER, "forest", -8, -8);
    const quarry = placeNearResource(TYPE.QUARRY, "stone", 2, 10);

    // The first campaign must open with a complete food chain. A bakery
    // without a mill cannot turn the fields' grain into bread, and a realm
    // with two farms for fifteen residents starves before its first harvest.
    const h4 = placeExtra(TYPE.HOUSE, -7, -6);
    const farm3 = placeExtra(TYPE.FARM, 10, 3);
    const mill = placeExtra(TYPE.MILL, 9, 8);
    const warehouse = placeExtra(TYPE.WAREHOUSE, -14, -3);
    // The old royal store sits far from the fields. A second working store
    // beside the mill keeps grain, flour and bread close to the chain instead
    // of asking one carrier to cross the whole settlement between every batch.
    const granary = placeExtra(TYPE.WAREHOUSE, 11, 10);
    if (granary) {
        granary.warehouse = granary.warehouse && typeof granary.warehouse === "object" ? granary.warehouse : {};
        // The east store is the settlement's granary. While it accepted every
        // good, water and stone filled it and grain had nowhere to go, which
        // halted the mill even when the fields were ripe.
        granary.warehouse.profile = "food";
        granary.warehouse.filters = ["grain", "flour", "bread"];
    }
    const sawmill = placeExtra(TYPE.SAWMILL, 13, 2);
    const bakery = placeExtra(TYPE.BAKERY, 7, 9);
    const well = placeExtra(TYPE.WELL, -4, 1);
    // A single well cannot reach both the western cottages and the eastern
    // stone house. Uncovered households blocked immigration on water alone.
    const well2 = placeExtra(TYPE.WELL, 4, -3);
    const mason = placeExtra(TYPE.MASON, -6, 11);
    const forester = placeExtra(TYPE.FORESTER, -16, -7);
    const market = placeExtra(TYPE.MARKET, 15, -4);
    const stoneHouse = placeExtra(TYPE.STONE_HOUSE, 7, -10);
    // A functioning barracks and stable make the opening realm's military
    // system playable from year one instead of asking the crown to build the
    // very structures the new garrison system depends on. The buildings are
    // empty of recruits and horses; those remain real, paid decisions.
    const barracks = placeExtra(TYPE.BARRACKS, -12, -4);
    const stable = placeExtra(TYPE.STABLE, 4, 10);
    // The opening realm keeps a working forge and a writing room. Both are
    // complete buildings but still need named staff, physical inputs and the
    // treasury's import money before their first unique work is recorded.
    // Keep the artisan quarter off the reserved north housing corridor. The
    // campaign and the city builder both rely on that three-tile street to
    // reach new cottages; a forge placed beside it can silently cut the
    // settlement in half even though every building is individually valid.
    const artisanHouse = placeExtra(TYPE.HOUSE, 14, -22) || placeExtra(TYPE.TENT, 16, -22);
    const smithy = placeExtra(TYPE.SMITHY, 18, -16);
    const scriptorium = placeExtra(TYPE.SCRIPTORIUM, 22, -22);

    // King — marked as king, stays close to the keep
    const king = spawnEntity(cx + 1, cy - 2, TYPE.KNIGHT);
    king.hp = 300;
    king.maxHp = 300;
    king.isKing = true;
    king.isRoyalFamily = true;
    king.personId = king.id;
    ensurePersonProfile(king,{role:"king"});
    king.home = { x: cx, y: cy };
    king.anchor = { x: cx, y: cy };

    // Villagers — later assigned automatically by job
    const villagerSpawns = [
        { x: cx - 4, y: cy - 5,  home: h1 },
        { x: cx + 5, y: cy - 7,  home: h2 },
        { x: cx - 2, y: cy + 6,  home: h3 },
        { x: cx + 7, y: cy + 3,  home: farm1 },
        { x: cx + 10, y: cy + 6, home: farm2 },
        // The woodcutter starts at the lumber yard. Leaving this to the generic
        // nearest-job scan put them in the nearby forester instead, so the only
        // lumber yard stayed empty and royal construction ran out of wood.
        lumber
            ? { x: cx - 9, y: cy - 7, home: lumber, workplace: lumber, job: "woodcutter" }
            : { x: cx - 9, y: cy - 7, home: h1 },
        { x: cx + 1, y: cy + 9,  home: quarry },
        { x: cx + 11, y: cy - 9, home: goldmine },
        { x: cx - 11, y: cy + 3, home: temple },
        { x: cx - 13, y: cy - 2, home: stoneHouse || h2, workplace: warehouse, job: "hauler" },
        { x: cx + 12, y: cy + 3, home: stoneHouse || h2, workplace: sawmill, job: "sawyer" },
        { x: cx + 8, y: cy + 9, home: stoneHouse || h3, workplace: bakery, job: "baker" },
        { x: cx - 2, y: cy + 5, home: stoneHouse || h1, workplace: well, job: "wellkeeper" },
        { x: cx - 7, y: cy + 11, home: stoneHouse || h3, workplace: mason, job: "mason" },
        { x: cx + 14, y: cy - 4, home: stoneHouse || h2, workplace: market, job: "merchant" },
    ];

    // Staff the additional farm, mill and bakery. These residents fit in the
    // fourth cottage (22 total capacity), so the opening realm is not born
    // homeless while still leaving room for one or two newcomers.
    if (farm3) villagerSpawns.push({ x: cx + 10, y: cy + 3, home: farm3, workplace: farm3, job: "farmer" });
    if (mill) {
        villagerSpawns.push({ x: cx + 9, y: cy + 8, home: stoneHouse || h4 || h2, workplace: mill, job: "miller" });
        villagerSpawns.push({ x: cx + 8, y: cy + 9, home: stoneHouse || h4 || h3, workplace: mill, job: "miller" });
    }
    if (bakery) villagerSpawns.push({ x: cx + 6, y: cy + 9, home: stoneHouse || h4 || h2, workplace: bakery, job: "baker" });
    if (granary) villagerSpawns.push({ x: cx + 11, y: cy + 10, home: stoneHouse || h4 || h3, workplace: granary, job: "hauler" });
    if (well2) villagerSpawns.push({ x: cx + 4, y: cy - 3, home: stoneHouse || h2, workplace: well2, job: "wellkeeper" });
    if (smithy) villagerSpawns.push({ x: smithy.x + 1, y: smithy.y + 1, home: artisanHouse || stoneHouse || h4 || h2, workplace: smithy, job: "smith" });
    if (scriptorium) villagerSpawns.push({ x: scriptorium.x + 1, y: scriptorium.y + 1, home: artisanHouse || stoneHouse || h4 || h3, workplace: scriptorium, job: "scribe" });

    villagerSpawns.forEach(s => {
        const v = spawnEntity(
            s.x + randInt(-1, 2),
            s.y + randInt(-1, 2),
            TYPE.VILLAGER
        );
        v.home = { x: s.home.x, y: s.home.y };
        v.anchor = { x: s.home.x, y: s.home.y };
        if (s.workplace) {
            v.workplace = s.workplace;
            v.job = s.job;
            v.anchor = { x: s.workplace.x, y: s.workplace.y };
            v.jobRefreshTimer = 220;
        } else {
            v.jobRefreshTimer = 0; // sofort Job zuweisen
        }
    });

    // Wachen
    const g1 = spawnEntity(cx - 4, cy - 1, TYPE.GUARD);
    g1.anchor = { x: cx - 4, y: cy - 1 };

    const g2 = spawnEntity(cx + 4, cy + 1, TYPE.GUARD);
    g2.anchor = { x: cx + 4, y: cy + 1 };
}
