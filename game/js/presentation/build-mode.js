// ═══════════════════════════════════════════════════════════════
//  BUILD MODE — the realm workshop
//  Select any structure, move it, rotate it, rebuild it, and furnish
//  its interior. Everything is written back into the entity, so the
//  changes survive save/load and are visible at interior zoom.
// ═══════════════════════════════════════════════════════════════

import { state } from '../core/state.js';
import { hasResourcesFor } from '../systems/resources.js';
import { TYPE } from '../core/types.js';
import { buildingOverlaps, spawnEntity } from '../world/entities.js';
import { isWaterAt, worldWidth, worldHeight } from '../world/world.js';
import { frontierEnabled, FRONTIER_LIMIT } from '../world/frontier.js';
import {
    defaultInterior, normalizeInterior, INTERIOR_ITEMS, INTERIOR_ITEM_IDS,
    REBUILD_COST, buildingName, footprintOf,
} from './rendering/building-art.js';
import { normalizeLayout, cloneLayout, rotateLayout } from './building-layout.js';
import { renderPlanEditor, setupPlanEditor } from './plan-editor.js';
import { getBuildingRoomBreakdown } from '../systems/rooms.js';
import {
    FURNITURE_COSTS, FURNITURE_UPKEEP, MAX_FURNITURE_PER_ROOM,
    furnitureCost, getRoomFurniturePlan, normalizeRoomFurniture,
} from '../systems/furniture.js';
import { constructionSnapshot, isUnderConstruction, pauseConstruction, resumeConstruction, cancelConstruction, placeDirectBuilding } from '../systems/construction.js';
import { getInventorySummary, cancelJobsForEntity, evacuateBuildingInventory } from '../systems/logistics.js';
import { getServiceReason } from '../systems/settlement.js';
import { addResource } from '../systems/resources.js';
import { getBuildingRepairSnapshot, repairBuilding } from '../systems/building-repair.js';

const RADIUS_SEARCH = 9;

function toast(message) {
    const el = document.getElementById('action-toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('is-visible');
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(() => el.classList.remove('is-visible'), 2200);
}

function cloneRoomFurniture(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return JSON.parse(JSON.stringify(value));
}

// The selected room is resolved against the current layout, so changing a plan
// can never leave the workshop pointing at a room that no longer exists.
function activeRoom(entity, breakdown) {
    if (!breakdown) return null;
    return breakdown.rooms.find(room => room.name === state.selectedRoom) ||
        breakdown.rooms.find(room => room.accessible) ||
        breakdown.rooms[0] || null;
}

// Auto-distributed legacy furniture is materialised before the first purchase,
// so buying a chair never discards the beds the realm already owned.
function roomFurnitureMap(entity, breakdown) {
    if (entity.roomFurniture && typeof entity.roomFurniture === 'object' && !Array.isArray(entity.roomFurniture)) {
        return normalizeRoomFurniture(entity.roomFurniture);
    }
    const plan = getRoomFurniturePlan({
        rooms: breakdown.rooms,
        interior: normalizeInterior(entity.type, entity.interior),
        roomFurniture: null,
    });
    return normalizeRoomFurniture(plan.byRoom);
}

export function isWorkshopOpen() {
    return Boolean(state.workshopOpen);
}

export function selectedBuilding() {
    if (!state.selectedBuildingId) return null;
    return state.entities.find(entity => entity.id === state.selectedBuildingId && !entity.dead && entity.isBuilding()) || null;
}

export function buildingAtTile(tx, ty) {
    for (const entity of state.entities) {
        if (entity.dead || !entity.isBuilding()) continue;
        const size = footprintOf(entity);
        const left = entity.x + 0.5 - size.w / 2;
        const right = entity.x + 0.5 + size.w / 2;
        const top = entity.y + 0.5 - size.h / 2;
        const bottom = entity.y + 0.5 + size.h / 2;
        if (tx + 0.5 >= left && tx + 0.5 <= right && ty + 0.5 >= top && ty + 0.5 <= bottom) return entity;
    }
    return null;
}

function validPlacement(tx, ty, entity) {
    const W = worldWidth(), H = worldHeight();
    const size = footprintOf(entity);
    if (frontierEnabled()) {
        if (tx - size.w / 2 < -FRONTIER_LIMIT || ty - size.h / 2 < -FRONTIER_LIMIT) return 'Outside the realm';
        if (tx + size.w / 2 > FRONTIER_LIMIT || ty + size.h / 2 > FRONTIER_LIMIT) return 'Outside the realm';
    } else {
        if (tx - size.w / 2 < 0 || ty - size.h / 2 < 0) return 'Outside the realm';
        if (tx + size.w / 2 > W || ty + size.h / 2 > H) return 'Outside the realm';
    }
    for (const [ox, oy] of [[0, 0], [-size.w / 2, -size.h / 2], [size.w / 2, size.h / 2], [-size.w / 2, size.h / 2], [size.w / 2, -size.h / 2]]) {
        if (isWaterAt(tx + ox, ty + oy)) return 'Needs dry ground';
    }
    if (buildingOverlaps(tx, ty, entity.type, entity.footprintScale, entity)) return 'Another structure is in the way';
    return null;
}

function pushUndo(entity) {
    state.buildUndo = state.buildUndo || [];
    const dims = footprintOf(entity);
    state.buildUndo.push({
        id: entity.id,
        x: entity.x,
        y: entity.y,
        rotation: entity.rotation || 0,
        interior: { ...normalizeInterior(entity.type, entity.interior) },
        roomFurniture: cloneRoomFurniture(entity.roomFurniture),
        layout: cloneLayout(normalizeLayout(entity.type, entity.layout, dims.w, dims.h)),
    });
    if (state.buildUndo.length > 30) state.buildUndo.shift();
}

export function undoBuildAction() {
    const entry = state.buildUndo?.pop();
    if (!entry) { toast('NOTHING TO UNDO'); return false; }
    const entity = state.entities.find(candidate => candidate.id === entry.id && !candidate.dead);
    if (!entity) { toast('THAT STRUCTURE IS GONE'); return false; }
    entity.x = entry.x;
    entity.y = entry.y;
    entity.rotation = entry.rotation;
    entity.interior = { ...entry.interior };
    entity.roomFurniture = cloneRoomFurniture(entry.roomFurniture);
    state.buildingInteriorVersion = (state.buildingInteriorVersion || 0) + 1;
    if (entry.layout) {
        const dims = footprintOf(entity);
        entity.layout = normalizeLayout(entity.type, entry.layout, dims.w, dims.h);
    }
    state.buildingLayoutVersion = (state.buildingLayoutVersion || 0) + 1;
    state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
    renderWorkshop();
    toast('CHANGE REVERTED');
    return true;
}

export function selectBuilding(entity) {
    state.selectedBuildingId = entity ? entity.id : null;
    state.selectedRoom = null;
    state.buildTool = null;
    if (!entity) state.buildMoveFrom = null;
    renderWorkshop();
}

// On a phone the expanded workshop panel covers the map. Collapsing back to
// the picker row is a real mode, not a second selection path: the same map tap
// that selects a structure on desktop clears the selection here.
export function beginPickFromMap() {
    if (!state.workshopOpen) return;
    selectBuilding(null);
    toast('TAP A STRUCTURE ON THE MAP');
}

export function openWorkshop() {
    state.workshopOpen = true;
    document.getElementById('workshop-panel')?.classList.remove('hidden');
    document.getElementById('workshop-open-btn')?.classList.add('is-active');
    document.body.classList.add('workshop-open');
    renderWorkshop();
}

export function closeWorkshop() {
    state.workshopOpen = false;
    state.buildTool = null;
    state.buildMoveFrom = null;
    document.getElementById('workshop-panel')?.classList.add('hidden');
    document.getElementById('workshop-open-btn')?.classList.remove('is-active');
    document.body.classList.remove('workshop-open');
}

export function toggleWorkshop() {
    if (isWorkshopOpen()) closeWorkshop(); else openWorkshop();
}

export function cancelWorkshopTool() {
    state.buildTool = null;
    state.buildMoveFrom = null;
    renderWorkshop();
}

export function handleWorkshopClick(tx, ty) {
    if (!isWorkshopOpen()) return false;
    const selected = selectedBuilding();

    if (state.buildTool === 'move' && selected) {
        const fromX = state.buildMoveFrom?.x ?? selected.x;
        const fromY = state.buildMoveFrom?.y ?? selected.y;
        const reason = validPlacement(tx, ty, selected);
        if (reason) { toast(reason.toUpperCase()); return true; }
        pushUndo(selected);
        selected.x = fromX;
        selected.y = fromY;
        selected.x = tx;
        selected.y = ty;
        selected.footprintScale = Number(selected.footprintScale) || 1;
        state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
        state.buildTool = null;
        state.buildMoveFrom = null;
        renderWorkshop();
        toast('STRUCTURE MOVED · ' + tx + ', ' + ty);
        return true;
    }

    const building = buildingAtTile(tx, ty);
    if (building) {
        selectBuilding(building);
    } else {
        selectBuilding(null);
        toast('NO STRUCTURE HERE · TAP A BUILDING');
    }
    return true;
}

// Unavailable actions stay pressable so the player gets the reason. A natively
// disabled button silently swallows the tap, which on a phone is indistinguishable
// from a broken control.
function actionReason(action, entity) {
    if (!entity) return 'SELECT A STRUCTURE FIRST';
    if (action === 'pause' || action === 'resume') {
        if (!isUnderConstruction(entity)) return 'SITE CONTROLS APPLY TO CONSTRUCTION SITES';
        if (action === 'pause' && entity.construction?.paused) return 'THIS SITE IS ALREADY PAUSED';
        if (action === 'resume' && !entity.construction?.paused) return 'THIS SITE IS NOT PAUSED';
    }
    return 'THAT ACTION IS UNAVAILABLE';
}

export function rotateSelected() {
    const entity = selectedBuilding();
    if (!entity) return;
    pushUndo(entity);
    entity.rotation = ((Number(entity.rotation) || 0) + 1) % 4;
    const dims = footprintOf(entity);
    entity.layout = rotateLayout(normalizeLayout(entity.type, entity.layout, dims.w, dims.h));
    state.buildingLayoutVersion = (state.buildingLayoutVersion || 0) + 1;
    renderWorkshop();
    toast('ROTATED · ' + entity.rotation * 90 + '°');
}

export function beginMoveSelected() {
    const entity = selectedBuilding();
    if (!entity) return;
    state.buildTool = state.buildTool === 'move' ? null : 'move';
    state.buildMoveFrom = { x: entity.x, y: entity.y };
    renderWorkshop();
}

function findFreeTileAround(entity) {
    for (let radius = 1; radius <= RADIUS_SEARCH; radius++) {
        for (let oy = -radius; oy <= radius; oy++) {
            for (let ox = -radius; ox <= radius; ox++) {
                if (Math.max(Math.abs(ox), Math.abs(oy)) !== radius) continue;
                const tx = Math.round(entity.x + ox), ty = Math.round(entity.y + oy);
                if (!validPlacement(tx, ty, entity)) return { x: tx, y: ty };
            }
        }
    }
    return null;
}

export function duplicateSelected() {
    const entity = selectedBuilding();
    if (!entity) return;
    const spot = findFreeTileAround(entity);
    if (!spot) { toast('NO FREE GROUND NEARBY'); return; }
    const result = placeDirectBuilding(entity.type, spot.x, spot.y);
    if (!result.ok) {
        // REBUILD picks a nearby tile, and in a dense town a large structure
        // (a keep, a hall) can still be refused after the search said the spot
        // was clear. "SPACE OCCUPIED" alone leaves the player tapping again.
        const reason = String(result.reason || 'SITE REJECTED').toUpperCase();
        toast(reason === 'SPACE OCCUPIED' ? 'NO FREE SITE NEARBY · MOVE OR DEMOLISH A STRUCTURE FIRST' : reason);
        return;
    }
    selectBuilding(result.entity);
    toast('CONSTRUCTION SITE OPENED · ' + buildingName(entity.type));
}

export function demolishSelected() {
    const entity = selectedBuilding();
    if (!entity) return;
    if (isUnderConstruction(entity)) {
        const result = cancelConstruction(entity);
        selectBuilding(null);
        toast(result.ok ? 'SITE CANCELLED · 35% OF PAID MATERIALS RECOVERED' : result.reason);
        return;
    }
    // A store is more than a sprite: cancel its deliveries and evacuate every
    // physically stored good before the structure is removed. If the nearby
    // stores have no room, demolition is refused instead of destroying goods.
    cancelJobsForEntity(entity.id);
    const evacuation = evacuateBuildingInventory(entity);
    if (!evacuation.ok) {
        toast('CANNOT DEMOLISH · STORE FULL · ' + Object.entries(evacuation.remaining).map(([good, value]) => value + ' ' + good).join(' · '));
        renderWorkshop();
        return;
    }
    pushUndo(entity);
    const cost = REBUILD_COST[entity.type] || REBUILD_COST[TYPE.HOUSE];
    for (const [resource, amount] of Object.entries(cost)) addResource(resource, Math.round(amount * 0.3));
    entity.dead = true;
    state.buildingCollisionVersion = (state.buildingCollisionVersion || 0) + 1;
    state.selectedBuildingId = null;
    state.buildTool = null;
    renderWorkshop();
    toast('DEMOLISHED · MATERIALS RECOVERED');
}
export function pauseSelectedSite() {
    const entity = selectedBuilding();
    if (!entity || !isUnderConstruction(entity)) { toast('SELECT A CONSTRUCTION SITE'); return; }
    const result = entity.construction.paused ? resumeConstruction(entity) : pauseConstruction(entity);
    renderWorkshop();
    toast(result.ok ? (entity.construction.paused ? 'SITE PAUSED' : 'SITE RESUMED') : result.reason);
}
export function resumeSelectedSite() {
    const entity = selectedBuilding();
    if (!entity || !isUnderConstruction(entity)) { toast('SELECT A CONSTRUCTION SITE'); return; }
    const result = resumeConstruction(entity);
    renderWorkshop();
    toast(result.ok ? 'SITE RESUMED' : result.reason);
}

export function selectedRoomName(entity = selectedBuilding()) {
    if (!entity) return null;
    const room = activeRoom(entity, getBuildingRoomBreakdown(entity));
    if (room) state.selectedRoom = room.name;
    return room ? room.name : null;
}

// Buying furniture is a real cost: materials leave the stores immediately and
// the item then draws upkeep every settlement period. Removing it is free but
// refunds nothing; it only ends the upkeep.
export function adjustFurniture(itemId, delta, roomName = null) {
    const entity = selectedBuilding();
    if (!entity) return false;
    const breakdown = getBuildingRoomBreakdown(entity);
    const room = breakdown?.rooms.find(entry => entry.name === (roomName || state.selectedRoom)) || activeRoom(entity, breakdown);
    if (!room) { toast('THIS STRUCTURE HAS NO INTERIOR'); return false; }
    state.selectedRoom = room.name;
    const cost = furnitureCost(itemId);
    if (!cost) return false;

    if (delta > 0) {
        if (!room.accessible) { toast('SEALED ROOM · ADD A DOOR FIRST'); return false; }
        if (room.furnitureCount >= MAX_FURNITURE_PER_ROOM) { toast('ROOM FULL · ' + MAX_FURNITURE_PER_ROOM + ' ITEMS'); return false; }
        for (const [resource, amount] of Object.entries(cost)) {
            if ((state.resources[resource] || 0) < amount) { toast('CANNOT AFFORD · ' + resource.toUpperCase()); return false; }
        }
        const map = roomFurnitureMap(entity, breakdown);
        pushUndo(entity);
        for (const [resource, amount] of Object.entries(cost)) addResource(resource, -amount);
        const assigned = map[room.name] || (map[room.name] = {});
        assigned[itemId] = (assigned[itemId] || 0) + 1;
        entity.roomFurniture = map;
        state.buildingInteriorVersion = (state.buildingInteriorVersion || 0) + 1;
        renderWorkshop();
        toast(INTERIOR_ITEMS[itemId].label.toUpperCase() + ' PLACED · ' + room.name);
        return true;
    }

    if (delta < 0) {
        const map = roomFurnitureMap(entity, breakdown);
        const assigned = map[room.name];
        if (!assigned || !(assigned[itemId] > 0)) { toast('NONE IN ' + room.name); return false; }
        pushUndo(entity);
        assigned[itemId] -= 1;
        if (assigned[itemId] <= 0) delete assigned[itemId];
        if (!Object.keys(assigned).length) delete map[room.name];
        entity.roomFurniture = map;
        state.buildingInteriorVersion = (state.buildingInteriorVersion || 0) + 1;
        renderWorkshop();
        toast('REMOVED · NO REFUND · UPKEEP −' + (FURNITURE_UPKEEP[itemId] || 0).toFixed(3));
        return true;
    }
    return false;
}

export function adjustInterior(itemId, delta) {
    return adjustFurniture(itemId, delta);
}

export function interiorSummary(entity) {
    const breakdown = getBuildingRoomBreakdown(entity);
    if (!breakdown) return '';
    const totals = {};
    for (const room of breakdown.rooms) {
        for (const [id, count] of Object.entries(room.furnitureItems)) totals[id] = (totals[id] || 0) + count;
    }
    return INTERIOR_ITEM_IDS
        .filter(id => totals[id] > 0)
        .map(id => `${INTERIOR_ITEMS[id].label} ${totals[id]}`)
        .join(' · ');
}

// ── UI ────────────────────────────────────────────────────────

function repairMarkup(entity) {
    const repair = getBuildingRepairSnapshot(entity);
    if (repair.reason === 'no-building') return '';
    if (repair.reason === 'under-construction') {
        return '<div class="workshop-upkeep"><span>STRUCTURE REPAIR</span><strong>FINISH THE SITE FIRST</strong></div>';
    }
    const cost = Object.entries(repair.cost)
        .map(([resource, amount]) => amount + ' ' + resource.toUpperCase())
        .join(' + ') || 'NO MATERIALS';
    const label = repair.reason === 'sound' ? 'SOUND' : repair.reason === 'short-resources' ? 'STORES SHORT' : 'REPAIR · ' + cost;
    return '<div class="workshop-upkeep"><span>STRUCTURE HP</span><strong>' + Math.round(repair.hp) + ' / ' + Math.round(repair.maxHp) + '</strong></div>' +
        '<div class="workshop-upkeep"><span>BUILDING REPAIR</span>' +
        '<button type="button" data-repair-building' + (repair.ok ? '' : ' disabled') + '>' + label + '</button></div>';
}

export function renderWorkshop() {
    const panel = document.getElementById('workshop-panel');
    if (!panel) return;
    const entity = selectedBuilding();
    const title = document.getElementById('workshop-title');
    const meta = document.getElementById('workshop-meta');
    const actions = document.getElementById('workshop-actions');
    const items = document.getElementById('workshop-items');
    const hint = document.getElementById('workshop-hint');

    if (title) title.textContent = entity ? buildingName(entity.type) : 'REALM WORKSHOP';
    if (meta) {
        if (entity) {
            const site = constructionSnapshot(entity);
            const inventory = getInventorySummary(entity);
            const stored = !inventory ? 'no local store' : inventory.kind === 'warehouse'
                ? inventory.used + ' / ' + inventory.capacity + ' warehouse space'
                : [...Object.entries(inventory.input || {}).map(([good, value]) => value + ' ' + good + ' in'), ...Object.entries(inventory.output || {}).map(([good, value]) => value + ' ' + good + ' out')].join(' · ') || 'local store empty';
            const hp = getBuildingRepairSnapshot(entity);
            const hpLabel = hp.entity ? ` · HP ${Math.round(hp.hp)}/${Math.round(hp.maxHp)}` : '';
            meta.textContent = `TILE ${entity.x}, ${entity.y} · ${site.status.toUpperCase()}${site.percent < 100 ? ' · ' + site.percent + '%' : ''}${hpLabel} · ${stored}`;
        } else {
            meta.textContent = 'Select any structure on the map to inspect and reshape it.';
        }
    }
    if (actions) actions.classList.toggle('is-disabled', !entity);
    if (items) {
        if (!entity) {
            items.innerHTML = '<div class="workshop-empty">No structure selected.</div>';
        } else {
            const breakdown = getBuildingRoomBreakdown(entity);
            if (isUnderConstruction(entity)) {
                const site = constructionSnapshot(entity);
                items.innerHTML = `<div class="workshop-construction"><strong>${site.status} · ${site.percent}%</strong><p>This is a construction site, not an operating building. It needs builder labour and physical material deliveries before rooms, production or furniture become active.</p><div class="workshop-upkeep"><span>DELIVERED</span><strong>${Object.entries(site.delivered || {}).map(([good, value]) => value + ' ' + good).join(' · ') || 'No materials delivered yet'}</strong></div></div>${repairMarkup(entity)}`;
            } else if (!breakdown) {
                items.innerHTML = '<div class="workshop-empty">This structure has no interior.</div>' + repairMarkup(entity);
            } else {
                const room = activeRoom(entity, breakdown);
                if (room) state.selectedRoom = room.name;
                const assigned = room?.furnitureItems || {};
                const percent = room ? Math.round((room.furnitureMultiplier - 1) * 100) : 0;
                const tabs = breakdown.rooms.map(entry =>
                    `<button type="button" class="workshop-room${entry.name === room?.name ? ' is-active' : ''}${entry.accessible ? '' : ' is-sealed'}" data-room="${entry.name}" aria-pressed="${entry.name === room?.name}" title="${entry.roleLabel}${entry.accessible ? ' · +' + Math.round((entry.furnitureMultiplier - 1) * 100) + '% furniture' : ' · sealed, no bonus'}">${entry.roleIcon} ${entry.name}</button>`
                ).join('');
                const rows = INTERIOR_ITEM_IDS.map(id => {
                    const item = INTERIOR_ITEMS[id];
                    const count = assigned[id] || 0;
                    const cost = FURNITURE_COSTS[id] || {};
                    const price = Object.entries(cost).map(([resource, amount]) => amount + ' ' + resource.toUpperCase()).join(' + ');
                    const upkeep = (FURNITURE_UPKEEP[id] || 0).toFixed(3);
                    const canAdd = Boolean(room?.accessible) && (room?.furnitureCount || 0) < MAX_FURNITURE_PER_ROOM;
                    const affordable = hasResourcesFor(cost);
                    return `<div class="workshop-item">
                        <span class="workshop-item-icon" aria-hidden="true">${item.icon}</span>
                        <span class="workshop-item-label">${item.label}<small>${price} · ${upkeep} G / 20D</small></span>
                        <span class="workshop-stepper">
                            <button type="button" data-furniture="${id}" data-delta="-1" aria-label="Remove ${item.label}"${count > 0 ? '' : ' disabled'}>−</button>
                            <strong>${count}</strong>
                            <button type="button" data-furniture="${id}" data-delta="1" aria-label="Buy ${item.label}"${canAdd && affordable ? '' : ' disabled'}>+</button>
                        </span>
                    </div>`;
                }).join('');
                items.innerHTML = `<div class="workshop-rooms" role="tablist" aria-label="Rooms">${tabs}</div>
                    <div class="workshop-room-head"><span>${room ? room.roleIcon + ' ' + room.roleShort : 'NO ROOM'}</span><span>${room ? '+' + percent + '% ROOM BONUS · ' + room.furnitureCount + '/' + MAX_FURNITURE_PER_ROOM : ''}</span></div>
                    ${rows}
                    <div class="workshop-upkeep"><span>FURNITURE UPKEEP</span><strong>${breakdown.furnitureUpkeep.toFixed(3)} GOLD / 20 DAYS</strong></div>${repairMarkup(entity)}`;
            }
        }
    }
    if (hint) {
        hint.textContent = state.buildTool === 'move'
            ? 'MOVE MODE · CLICK ANY DRY TILE TO PLACE · ESC TO CANCEL'
            : entity ? 'MOVE, ROTATE, REBUILD OR FURNISH THIS STRUCTURE' : 'SELECT A STRUCTURE TO BEGIN';
    }
    panel.classList.toggle('is-moving', state.buildTool === 'move');
    // With no selection the phone panel is a compact picker row so the map
    // stays tappable; a selected structure expands it into the full editor.
    panel.classList.toggle('is-picking', !entity);
    document.querySelectorAll('[data-build-action]').forEach(button => {
        const action = button.dataset.buildAction;
        let disabled = !entity && action !== 'undo' && action !== 'close';
        if (action === 'pause') disabled = !entity || !isUnderConstruction(entity) || Boolean(entity.construction?.paused);
        if (action === 'resume') disabled = !entity || !isUnderConstruction(entity) || !entity.construction?.paused;
        button.removeAttribute('disabled');
        button.dataset.unavailable = String(disabled);
        button.setAttribute('aria-disabled', String(disabled));
        button.classList.toggle('is-unavailable', disabled);
        button.classList.toggle('is-active', action === 'move' && state.buildTool === 'move');
    });
    renderPlanEditor();
}

export function setupWorkshopUI() {
    if (state.workshopUiBound) return;
    state.workshopUiBound = true;

    document.getElementById('workshop-open-btn')?.addEventListener('click', toggleWorkshop);
    document.getElementById('workshop-close')?.addEventListener('click', closeWorkshop);
    document.getElementById('workshop-pick')?.addEventListener('click', beginPickFromMap);

    document.getElementById('workshop-actions')?.addEventListener('click', event => {
        const button = event.target.closest('[data-build-action]');
        if (!button) return;
        if (button.dataset.unavailable === 'true') {
            toast(actionReason(button.dataset.buildAction, selectedBuilding()));
            return;
        }
        switch (button.dataset.buildAction) {
            case 'move': beginMoveSelected(); break;
            case 'rotate': rotateSelected(); break;
            case 'duplicate': duplicateSelected(); break;
            case 'demolish': demolishSelected(); break;
            case 'pause': pauseSelectedSite(); break;
            case 'resume': resumeSelectedSite(); break;
            case 'undo': undoBuildAction(); break;
            case 'close': closeWorkshop(); break;
            default: break;
        }
    });

    document.getElementById('workshop-items')?.addEventListener('click', event => {
        const repairButton = event.target.closest('[data-repair-building]');
        if (repairButton) {
            if (!repairButton.disabled) {
                const result = repairBuilding(selectedBuilding());
                toast(result.ok
                    ? 'REPAIRED · ' + Math.round(result.restored) + ' HP RESTORED'
                    : String(result.reason || 'repair failed').replace(/-/g, ' ').toUpperCase());
            }
            renderWorkshop();
            return;
        }
        const roomButton = event.target.closest('[data-room]');
        if (roomButton) {
            state.selectedRoom = roomButton.dataset.room;
            renderWorkshop();
            return;
        }
        const button = event.target.closest('[data-furniture]');
        if (!button || button.disabled) return;
        adjustFurniture(button.dataset.furniture, Number(button.dataset.delta) || 0);
    });

    setupPlanEditor({ beforeChange: entity => pushUndo(entity), toast });
    renderWorkshop();
}
