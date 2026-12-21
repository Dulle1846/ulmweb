// Construction sites: every new structure starts with a visible site, then
// receives real material deliveries and builder labour before it becomes
// operational. Cancelling is deliberately recoverable but never free.
import { state } from "../core/state.js";
import { TYPE } from "../core/types.js";
import { WORLD_W, WORLD_H, BUILDING_SIZE } from "../core/config.js";
import { addResource } from "./resources.js";
import { registerSettlementSeat } from "./settlement-owners.js";
import { recordResourceMovement } from "./goods-book.js";
import { spawnEntity, canSpawnEntity, buildingOverlaps } from "../world/entities.js";
import { isWaterAt, isExploredAt, worldWidth, worldHeight, revealArea, getHeightAt, getMoistureAt, getTemperatureAt } from "../world/world.js";
import { volcanoProfileAt } from "../world/volcano-ecology.js";
import { volcanoWorkUseAt } from "../world/volcano-works.js";
import { getResourceSiteAt } from "./resource-geography.js";
import { geologyConstructionAt, geologyIndustryEffects } from "./geology.js";
import { waterSettlementScoreAt } from "./water.js";
import { transitionGameplayAt } from "../world/transition-biomes.js";
import { frontierEnabled } from "../world/frontier.js";
import { getWorkforceSnapshot } from "./economy.js";
import { getResearchModifiers } from "./research.js";
import { getCivicModifiers } from "./civic.js";
import { getHazardWorkFactor } from "./hazard-modifiers.js";
import { isWalkable, rebuildBlockedBuildingTiles } from "../simulation/villagers.js";
import { consumeRebuildRuin, rebuildDiscountFor, REBUILD_DISCOUNT } from "./disaster-recovery.js";
import {
    BUILDING_COSTS, CONSTRUCTION_STAGES, CONSTRUCTION_SHARE, buildingLabel,
    constructionMaterialNeed, costShare, isHousingType
} from "./city-config.js";
import {
    ensureCityState, ensureInventory, requestConstructionDelivery, cancelJobsForEntity,
    markConstructionDelivered, getWarehouseStock, getWarehouses, hasOverlandRoute
} from "./logistics.js";

export const CONSTRUCTION_RESOURCE_KEYS = Object.freeze(["wood", "stone", "gold", "food"]);

function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
function cleanCost(cost) {
    const result = {};
    for (const key of CONSTRUCTION_RESOURCE_KEYS) {
        const value = Number(cost?.[key]);
        if (Number.isFinite(value) && value > 0) result[key] = value;
    }
    return result;
}
function affordable(cost) {
    return Object.entries(cleanCost(cost)).every(([key, amount]) => (Number(state.resources?.[key]) || 0) + 1e-9 >= amount);
}
function chargeResources(cost) {
    if (!affordable(cost)) return false;
    const charge = cleanCost(cost);
    for (const [key, amount] of Object.entries(charge)) addResource(key, -amount);
    if (charge.food > 0) recordResourceMovement("food", -charge.food, "construction-cost", { from: { kind: "realm", id: "royal-stores" } });
    return true;
}
function refundResources(cost, ratio) {
    const refund = cleanCost(cost);
    for (const [key, amount] of Object.entries(refund)) addResource(key, amount * ratio);
    if (refund.food > 0) recordResourceMovement("food", refund.food * ratio, "construction-refund", { to: { kind: "realm", id: "royal-stores" } });
}
function entityById(id) { return state.entities.find(entity => !entity.dead && entity.id === id) || null; }
function distanceTo(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

export function getBuildingCost(type, tx = null, ty = null) {
    const base = BUILDING_COSTS[type] || {};
    // Completed craft technologies lower the material bill of every new site.
    // The discount is read from the same modifier block the rest of the realm
    // uses, so a displayed price is exactly what the treasury is charged.
    const researchDiscount = Math.min(0.30, Math.max(0, Number(getResearchModifiers().buildDiscount) || 0)
        + Math.max(0, Number(getCivicModifiers().buildDiscount) || 0));
    const industryDiscount = Math.max(0, Number(geologyIndustryEffects().buildDiscount) || 0);
    // Industry stock is a separate saving, so a fully researched realm still
    // feels the quarry and sawmill instead of both bonuses collapsing into the
    // same 30% cap.
    const discount = 1 - (1 - researchDiscount) * (1 - industryDiscount);
    const ruin = Number.isFinite(Number(tx)) && Number.isFinite(Number(ty))
        ? rebuildDiscountFor(type, Number(tx), Number(ty)) : null;
    const totalDiscount = Math.min(0.65, discount + (ruin ? REBUILD_DISCOUNT : 0));
    if (totalDiscount <= 0) return { ...base };
    const cost = {};
    for (const [key, value] of Object.entries(base)) {
        const amount = Number(value);
        if (!Number.isFinite(amount) || amount <= 0) { cost[key] = value; continue; }
        cost[key] = Math.max(1, Math.round(amount * (1 - totalDiscount)));
    }
    return cost;
}

// Volcanic ground has a real settlement frontier. Fresh lava and lahar aprons
// cannot carry a permanent structure; older, weathered ground with developed
// usability can. This is the same profile the survey, renderer and works read,
// not a second suitability table.
export function volcanicSiteVerdictAt(type, tx, ty) {
    if ((state.worldOptions?.climate || "temperate") !== "volcanic") return { ok: true, reason: null };
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: true, reason: null };
    const profile = volcanoProfileAt(x + 0.5, y + 0.5, {
        seed: Number(state.worldSeed) || 1, climate: "volcanic",
        height: getHeightAt(x + 0.5, y + 0.5), moisture: getMoistureAt(x + 0.5, y + 0.5),
        temperature: getTemperatureAt(x + 0.5, y + 0.5), seaLevel: Number(state.seaLevel) || 0.33,
        dayOfYear: Number(state.dayOfYear) || 0, year: Math.max(1, Number(state.year) || 1),
        hour: Number(state.timeOfDay) || 12, weather: state.weather || "clear", wind: 1,
        use: { settlement: true, ...volcanoWorkUseAt(x, y) },
    });
    // The keep and wonder are the realm's protected core. They are exempt from
    // the settlement frontier (and from volcanic destruction) so a valid new
    // volcanic realm cannot be founded on an impossible building site.
    if (type === TYPE.KEEP || type === TYPE.WONDER) {
        return { ok: true, reason: null, profile };
    }
    if (profile.hazards.uninhabitable > 0.7) {
        return { ok: false, reason: "UNINHABITABLE VOLCANIC GROUND", profile };
    }
    // Long-term usability is the positive side of the same rule: young lava
    // cannot host a household, while weathered ground can. Terraces and an
    // observatory raise usability through their real work flags.
    if (isHousingType(type) && profile.economy.usability < 0.3) {
        return { ok: false, reason: "YOUNG LAVA HAS NOT YET BECOME SETTLEMENT GROUND", profile };
    }
    return { ok: true, reason: null, profile };
}

export function siteSuitability(type, tx, ty) {
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, reason: "INVALID SITE" };
    let node = null;
    try {
        node = getResourceSiteAt(x, y);
    } catch {
        // Unit fixtures may build before a world geography exists. The live
        // game always has one, so this only keeps pure placement tests usable.
        return { ok: true, reason: null };
    }
    if (!node) return { ok: false, reason: "NO SURVEYED LAND" };
    // The named ecotone is a placement input, but only at the low-frequency
    // survey/click boundary. It never runs in a render or simulation loop.
    let ecotone = null;
    try {
        if (state.heightMap && Number(state.terrainPixW) && Number(state.terrainPixH)) {
            ecotone = transitionGameplayAt(x + 0.5, y + 0.5);
        }
    } catch { /* unit fixtures may not have a generated terrain */ }
    const volcanic = volcanicSiteVerdictAt(type, x, y);
    if (!volcanic.ok) return volcanic;
    // A bog or floodplain seam is real ground for reeds, pasture and fishing,
    // but not for a permanent household. Keep the rule extreme so ordinary wet
    // margins remain buildable and a swamp realm still has its hummocks.
    if (isHousingType(type) && ecotone && ecotone.settlement < 0.14
        && (ecotone.tags.includes("bog") || ecotone.tags.includes("floodplain"))) {
        return { ok: false, reason: "WATERY ECOTONE HAS NO FIRM HOUSE FOOTING", transition: ecotone };
    }
    // 1.5: a household needs a viable water site, not a flood channel. The
    // score is built from the same water table, flood band and levee lattice
    // the water panel reports, so a protected bank stays attractive.
    if (isHousingType(type)) {
        try {
            const waterScore = waterSettlementScoreAt(x, y);
            if (waterScore < -0.12) return { ok: false, reason: "FLOOD-PRONE GROUND HAS NO SAFE HOUSE FOOTING", waterScore, transition: ecotone };
        } catch { /* pure placement fixtures without hydrology */ }
    }
    if (type === TYPE.LUMBER || type === TYPE.FORESTER) {
        if (!node.forest || node.forest <= 0) return { ok: false, reason: "NO FOREST WITHIN WORKING RANGE" };
    } else if (type === TYPE.QUARRY) {
        if (!node.stone || node.stone <= 0) return { ok: false, reason: "NO STONE DEPOSIT WITHIN WORKING RANGE" };
    } else if (type === TYPE.WELL) {
        if (!node.water) return { ok: false, reason: "NO WATER WITHIN WELL RANGE" };
    } else if (type === TYPE.BREWERY || type === TYPE.BATHHOUSE) {
        if (!node.water) return { ok: false, reason: "THIS TRADE NEEDS WATER WITHIN WORKING RANGE" };
    } else if (type === TYPE.FARM) {
        // A fertile floodplain or humid meadow can carry a field on thinner
        // soil than the old universal threshold; a dry, thin seam needs better
        // ground to justify the same work.
        const soilThreshold = ecotone && ecotone.farm >= 0.08 ? 24
            : ecotone && ecotone.farm <= -0.08 ? 36 : 30;
        if (node.fertility < soilThreshold) return { ok: false, reason: "SOIL TOO POOR FOR A FIELD", transition: ecotone };
    }
    return { ok: true, reason: null, node, transition: ecotone };
}



export function isOperational(entity) {
    return Boolean(entity && !entity.dead && (!entity.construction || entity.construction.stage >= 3));
}

export function isUnderConstruction(entity) {
    return Boolean(entity && !entity.dead && entity.construction && entity.construction.stage < 3);
}

export function constructionPercentage(entity) {
    const construction = entity?.construction;
    if (!construction) return 100;
    if (construction.stage >= 3) return 100;
    return clamp(Math.round(((construction.stage || 0) * 100 + (Number(construction.progress) || 0)) / 3), 0, 99);
}

export function constructionStatus(entity) {
    const construction = entity?.construction;
    if (!construction) return "COMPLETE";
    if (construction.stage >= 3) return "COMPLETE";
    if (construction.paused) return "PAUSED";
    return construction.reason || CONSTRUCTION_STAGES[construction.stage]?.label || "SITE PREPARATION";
}

export function beginConstruction(entity, cost, { source = "build" } = {}) {
    if (!entity || entity.dead) return { ok: false, reason: "Structure is no longer present" };
    const total = cleanCost(cost);
    if (!Object.keys(total).length) return { ok: false, reason: "No construction cost is recorded" };
    const first = costShare(total, CONSTRUCTION_SHARE);
    if (!affordable(first)) return { ok: false, reason: "Not enough materials to open the site" };
    if (!chargeResources(first)) return { ok: false, reason: "Not enough materials to open the site" };
    const materialNeed = constructionMaterialNeed(total);
    // The ground under the foundation is a real site condition: soft clay or
    // peat needs a broader footing and more builder-days, solid rock is slower
    // to cut but needs less preparation, and a cave makes the site cautious.
    const geology = geologyConstructionAt(entity.x, entity.y);
    entity.construction = {
        version: 1, stage: 0, progress: 0, paused: false, source,
        totalCost: total, paid: { ...first }, delivered: {}, materialNeed,
        startedTick: state.tick || 0, completedTick: null,
        foundation: {
            soil: geology.soilId, soilLabelDe: geology.soilLabelDe,
            bearing: geology.bearing, workFactor: geology.workFactor,
            kind: geology.foundation, labelDe: geology.foundationLabelDe,
            caveRisk: geology.caveRisk, floodRisk: geology.floodRisk,
            noteDe: geology.noteDe,
        },
        reason: CONSTRUCTION_STAGES[0].label, lastMaterial: null
    };
    entity.hp = Math.max(1, Math.round((Number(entity.maxHp) || 100) * 0.12));
    entity.inventory = null;
    state.city.constructionVersion = (state.city.constructionVersion || 0) + 1;
    state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
    if (isHousingType(entity.type)) state.statistics.totalHousesBuilt = (state.statistics.totalHousesBuilt || 0) + 1;
    return { ok: true, construction: entity.construction };
}

export function getStageNeed(entity) {
    const construction = entity?.construction;
    if (!construction || construction.stage >= 3) return null;
    const definition = CONSTRUCTION_STAGES[construction.stage];
    if (!definition?.material) return null;
    return { good: definition.material, quantity: Math.max(1, Number(construction.materialNeed?.[definition.material]) || 1) };
}

function stagePaid(construction) {
    return Object.values(construction.paid || {}).reduce((sum, value) => sum + (Number(value) || 0), 0);
}

function assignBuilder(site) {
    const workforce = getWorkforceSnapshot();
    const existing = workforce.workersByBuilding.get(site) || 0;
    if (existing > 0) return existing;
    // Construction cannot wait for an unemployed resident: a mature realm
    // fills every production job, so the old filter left the first tower at
    // "WAITING FOR BUILDERS" forever. Prefer idle residents, then borrow from
    // the largest crew, and never strip another construction site.
    const candidates = state.entities
        .filter(entity => !entity.dead && entity.type === TYPE.VILLAGER &&
            entity.workplace !== site && (entity.illnessUntilTick || 0) <= state.tick &&
            !(entity.workplace?.construction && entity.workplace.construction.stage < 3) &&
            // Never strip the last fuel worker to staff a foundation. The
            // opening build-out used to borrow both woodcutters and leave the
            // camp empty for twenty years, which emptied every hearth and
            // stalled the whole settlement. One spare fuel hand remains a
            // valid builder, and every other crew keeps its normal rotation.
            !([TYPE.LUMBER, TYPE.SAWMILL].includes(entity.workplace?.type)
                && (workforce.workersByBuilding.get(entity.workplace) || 0) <= 1))
        .sort((a, b) => {
            const idleA = a.workplace ? 0 : 1;
            const idleB = b.workplace ? 0 : 1;
            if (idleA !== idleB) return idleB - idleA;
            const crewA = a.workplace ? (workforce.workersByBuilding.get(a.workplace) || 0) : 0;
            const crewB = b.workplace ? (workforce.workersByBuilding.get(b.workplace) || 0) : 0;
            if (crewA !== crewB) return crewB - crewA;
            return distanceTo(a, site) - distanceTo(b, site) || String(a.id).localeCompare(String(b.id));
        });
    for (const villager of candidates) {
        if (distanceTo(villager, site) > 40) continue;
        villager.workplace = site;
        villager.job = "builder";
        villager.anchor = { x: site.x, y: site.y };
        villager.routinePhase = 4;
        villager.routineTimer = 1;
        return 1;
    }
    return assignFrontierResidentBuilder(site);
}

// Materialised frontier courts have residents in their regional ledger but no
// legacy villager entities within 40 tiles of the old realm. Without a local
// hand, every new frontier site delivered its planks and then waited forever
// for builders. A nearby completed house lends one resident as the site's
// builder; the resident stays in the world as a normal villager afterwards.
function assignFrontierResidentBuilder(site) {
    if (!frontierEnabled()) return 0;
    const legacy = (Number(site.x) || 0) >= 0 && (Number(site.y) || 0) >= 0 &&
        (Number(site.x) || 0) < (Number(state.worldW) || 0) && (Number(site.y) || 0) < (Number(state.worldH) || 0);
    if (legacy) return 0;
    const homes = state.entities
        .filter(entity => !entity.dead && entity !== site && entity.isBuilding() &&
            !(entity.construction && entity.construction.stage < 3) && distanceTo(entity, site) <= 28)
        .sort((a, b) => {
            const roleA = a.materializedRole === "house" || a.materializedRole === "house-2" ? 0 : (a.materializedRole === "seat" ? 1 : 2);
            const roleB = b.materializedRole === "house" || b.materializedRole === "house-2" ? 0 : (b.materializedRole === "seat" ? 1 : 2);
            return roleA - roleB || distanceTo(a, site) - distanceTo(b, site) || String(a.id).localeCompare(String(b.id));
        });
    const home = homes[0] || null;
    const centerX = Math.floor(Number(site.x) || 0), centerY = Math.floor(Number(site.y) || 0);
    let spot = null;
    for (let radius = 1; radius <= 6 && !spot; radius++) {
        for (let oy = -radius; oy <= radius && !spot; oy++) {
            for (let ox = -radius; ox <= radius; ox++) {
                if (Math.max(Math.abs(ox), Math.abs(oy)) !== radius) continue;
                const tx = centerX + ox, ty = centerY + oy;
                if (!isWalkable(tx + 0.5, ty + 0.5)) continue;
                if (state.entities.some(entity => !entity.dead && entity.type === TYPE.VILLAGER && Math.floor(entity.x) === tx && Math.floor(entity.y) === ty)) continue;
                spot = { x: tx, y: ty };
                break;
            }
        }
    }
    if (!spot) return 0;
    const villager = spawnEntity(spot.x, spot.y, TYPE.VILLAGER);
    if (!villager) return 0;
    if (home) villager.home = { x: home.x, y: home.y };
    villager.workplace = site;
    villager.job = "builder";
    villager.anchor = { x: site.x, y: site.y };
    villager.routinePhase = 4;
    villager.routineTimer = 1;
    return 1;
}

function advanceStage(site) {
    const construction = site.construction;
    if (!construction || construction.stage >= 3) return false;
    if (!chargeResources(costShare(construction.totalCost, CONSTRUCTION_SHARE))) {
        construction.reason = "TREASURY CANNOT FUND THE NEXT STAGE";
        return false;
    }
    for (const [key, amount] of Object.entries(costShare(construction.totalCost, CONSTRUCTION_SHARE))) {
        construction.paid[key] = (Number(construction.paid[key]) || 0) + amount;
    }
    construction.stage += 1;
    construction.progress = 0;
    construction.delivered = {};
    construction.reason = CONSTRUCTION_STAGES[construction.stage]?.label || "COMPLETED";
    const maxHp = Math.max(1, Number(site.maxHp) || 100);
    site.hp = Math.max(1, Math.round(maxHp * (0.12 + construction.stage * 0.29)));
    if (construction.stage >= 3) {
        construction.completedTick = state.tick || 0;
        construction.reason = "COMPLETED";
        site.hp = maxHp;
        ensureInventory(site);
        state.statistics.totalBuildingsBuilt = (state.statistics.totalBuildingsBuilt || 0) + 1;
        state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
        state.city.constructionVersion = (state.city.constructionVersion || 0) + 1;
        // A completed keep or town hall becomes a maintenance seat immediately,
        // so the Roads panel never waits for the next year boundary.
        registerSettlementSeat(site);
        return true;
    }
    return false;
}

export function updateConstruction() {
    const city = ensureCityState();
    if (!city.enabled || state.tick <= 0 || state.isPaused || state.gameOver) return null;
    // Extreme seasons cost builder-days. Read the one bounded scalar once per
    // construction pass; it is exactly 1 in calm weather.
    const hazardWork = getHazardWorkFactor();
    // Tools and sawn stone from the geology chain are consumed as real stocks;
    // their bonus is read once per construction pass, never per frame.
    const industryWork = Math.max(0.75, Math.min(1.25, Number(geologyIndustryEffects().buildSpeed) || 1));
    const sites = state.entities.filter(entity => !entity.dead && entity.isBuilding() && entity.construction && entity.construction.stage < 3);
    for (const site of sites) {
        const construction = site.construction;
        if (construction.paused) {
            construction.reason = "PAUSED BY THE CROWN";
            continue;
        }
        const need = getStageNeed(site);
        const delivered = Math.max(0, Number(construction.delivered?.[need?.good] || 0));
        if (need && delivered < need.quantity) {
            const active = requestConstructionDelivery(site, need.good, need.quantity - delivered);
            construction.reason = active ? "WAITING FOR " + need.good.toUpperCase() : "WAITING FOR " + need.good.toUpperCase() + " IN STORE";
            construction.lastMaterial = need.good;
            continue;
        }
        const builders = assignBuilder(site);
        if (builders <= 0) {
            construction.reason = "WAITING FOR BUILDERS";
            continue;
        }
        const definition = CONSTRUCTION_STAGES[construction.stage] || CONSTRUCTION_STAGES[0];
        const requiredDays = Math.max(1, definition.days || 1);
        const winterWorkFactor = Math.max(0.8, 1 - (Number(state.winter?.values?.clearancePenalty) || 0) * 0.5);
        const foundationWork = clamp(1 / Math.max(0.5, Number(construction.foundation?.workFactor) || 1), 0.75, 1.22);
        construction.progress = Math.min(100, (Number(construction.progress) || 0) + (100 / requiredDays) * Math.min(2, builders) * winterWorkFactor * hazardWork * foundationWork * industryWork);
        construction.reason = definition.label;
        if (construction.progress >= 100) advanceStage(site);
    }
    return sites.length;
}

export function pauseConstruction(entity) {
    if (!isUnderConstruction(entity)) return { ok: false, reason: "This structure is not under construction" };
    entity.construction.paused = true;
    entity.construction.reason = "PAUSED BY THE CROWN";
    state.city.constructionVersion = (state.city.constructionVersion || 0) + 1;
    return { ok: true };
}

export function resumeConstruction(entity) {
    if (!isUnderConstruction(entity)) return { ok: false, reason: "This structure is not under construction" };
    entity.construction.paused = false;
    entity.construction.reason = "SITE RESUMED";
    state.city.constructionVersion = (state.city.constructionVersion || 0) + 1;
    return { ok: true };
}

export function cancelConstruction(entity) {
    if (!entity || entity.dead || !entity.construction) return { ok: false, reason: "No construction site selected" };
    const paid = { ...(entity.construction.paid || {}) };
    const refund = Object.fromEntries(Object.entries(paid).map(([key, value]) => [key, value * 0.35]));
    refundResources(refund, 1);
    cancelJobsForEntity(entity.id);
    entity.dead = true;
    state.selectedBuildingId = null;
    state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
    state.city.constructionVersion = (state.city.constructionVersion || 0) + 1;
    return { ok: true, refund };
}

export function constructionSnapshot(entity) {
    if (!entity) return null;
    const construction = entity.construction;
    if (!construction) return { stage: 3, status: "COMPLETE", percent: 100 };
    return {
        stage: construction.stage,
        status: constructionStatus(entity),
        percent: constructionPercentage(entity),
        paused: Boolean(construction.paused),
        totalCost: { ...construction.totalCost },
        paid: { ...construction.paid },
        delivered: { ...construction.delivered },
        materialNeed: { ...construction.materialNeed },
        reason: construction.reason || null,
        startedTick: construction.startedTick,
        completedTick: construction.completedTick
    };
}

function footprintHasApproach(type, x, y) {
    const base = BUILDING_SIZE[type] || { w: 1, h: 1 };
    const left = x + 0.5 - base.w / 2;
    const right = x + 0.5 + base.w / 2;
    const top = y + 0.5 - base.h / 2;
    const bottom = y + 0.5 + base.h / 2;
    const minX = Math.floor(left), maxX = Math.ceil(right) - 1;
    const minY = Math.floor(top), maxY = Math.ceil(bottom) - 1;
    rebuildBlockedBuildingTiles();
    for (let py = minY - 1; py <= maxY + 1; py++) {
        for (let px = minX - 1; px <= maxX + 1; px++) {
            if (px >= minX && px <= maxX && py >= minY && py <= maxY) continue;
            if (isWalkable(px + 0.5, py + 0.5)) return true;
        }
    }
    return false;
}

export function canPlaceBuilding(type, tx, ty) {
    const x = Math.floor(Number(tx)), y = Math.floor(Number(ty));
    if (!Number.isInteger(x) || !Number.isInteger(y)) return { ok: false, reason: "INVALID SITE" };
    const base = BUILDING_SIZE[type] || { w: 1, h: 1 };
    const W = worldWidth() || WORLD_W, H = worldHeight() || WORLD_H;
    // The legacy rectangle is no longer the edge of the world. Inside it the
    // old rules are byte-for-byte unchanged; a footprint that reaches into the
    // frontier may only use ground the player has actually explored.
    const minX = Math.floor(x + 0.5 - base.w / 2), maxX = Math.ceil(x + 0.5 + base.w / 2) - 1;
    const minY = Math.floor(y + 0.5 - base.h / 2), maxY = Math.ceil(y + 0.5 + base.h / 2) - 1;
    for (let py = minY; py <= maxY; py++) {
        for (let px = minX; px <= maxX; px++) {
            if ((px < 0 || py < 0 || px >= W || py >= H) && !isExploredAt(px + 0.5, py + 0.5)) {
                return { ok: false, reason: "UNEXPLORED FRONTIER" };
            }
        }
    }
    if (isWaterAt(x + 0.5, y + 0.5)) return { ok: false, reason: "NEEDS DRY GROUND" };
    if (buildingOverlaps(x, y, type)) return { ok: false, reason: "SPACE OCCUPIED" };
    // A site walled in by other buildings can never receive planks or builders.
    // Reject it at placement instead of charging an opening share for a site
    // that would wait forever and then be cancelled.
    if (!footprintHasApproach(type, x, y)) return { ok: false, reason: "NO WALKABLE APPROACH" };
    return siteSuitability(type, x, y);
}

export function placeDirectBuilding(type, tx, ty) {
    if (!Number.isInteger(type)) return { ok: false, reason: "UNKNOWN STRUCTURE" };
    const site = canPlaceBuilding(type, tx, ty);
    if (!site.ok) return site;
    const cost = getBuildingCost(type, tx, ty);
    if (!affordable(costShare(cost, CONSTRUCTION_SHARE))) return { ok: false, reason: "CANNOT AFFORD OPENING SHARE" };
    if (!canSpawnEntity(type)) return { ok: false, reason: "REALM CAPACITY REACHED" };
    const entity = spawnEntity(tx, ty, type);
    if (!entity) return { ok: false, reason: "REALM CAPACITY REACHED" };
    entity.footprintScale = 1;
    const started = beginConstruction(entity, cost, { source: "build" });
    if (!started.ok) {
        entity.dead = true;
        state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
        return started;
    }
    ensureInventory(entity);
    // The site now blocks its own footprint, so this is the exact route a
    // carrier must use. A site that cannot be reached from any store would
    // wait forever for its first planks; reject it and return the full opening
    // share instead of leaving the player with an unrecoverable stall. Check
    // the nearest stocked warehouse first: in the frontier that is the local
    // court store, not the legacy capital across the map, so placement does
    // not pay a long cross-world route search on a low-end CPU.
    const warehouses = getWarehouses().filter(warehouse => !warehouse.dead)
        .map(warehouse => ({ warehouse, distance: Math.hypot(Number(warehouse.x) - Number(tx), Number(warehouse.y) - Number(ty)) }))
        .sort((a, b) => a.distance - b.distance || String(a.warehouse.id).localeCompare(String(b.warehouse.id)));
    if (!warehouses.some(({ warehouse }) => hasOverlandRoute(entity, warehouse))) {
        refundResources(started.construction.paid, 1);
        entity.dead = true;
        state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
        state.city.constructionVersion = (state.city.constructionVersion || 0) + 1;
        return { ok: false, reason: "NO DELIVERY ROUTE" };
    }
    revealArea(tx, ty, 7);
    consumeRebuildRuin(type, tx, ty);
    return { ok: true, entity, construction: started.construction, cost };
}

export function isHousingUnderConstruction(type) {
    return isHousingType(type);
}
