// 1.5 — the water management deck. Every card here reads the same hydrology
// grid, the same bounded water ledger and the same works that farms, mills,
// health, trade and combat read. There is no second water economy.
import { state } from "../core/state.js";
import { WATER_GOODS, WATER_REQUIREMENT_LABELS, WATER_REQUIREMENTS, WATER_WORKS, WATER_WORK_IDS } from "../world/water.js";
import {
    buildWaterWorkAt, ensureWater, repairWaterEventAt, repairWaterWorkAt, setWaterWorkModeAt,
    upgradeWaterWorkAt, waterCompendium, waterEventList, waterNetworkSnapshot, waterPulse,
    waterRegionList, waterRealmSnapshot, waterSurveyAt, waterWorkList,
} from "../systems/water.js";

const WATER_DECKS = Object.freeze(["overview", "rivers", "lakes", "groundwater", "wetlands", "works", "trade", "compendium"]);
const MAX_LIST = 24;
let waterDeck = "overview";
let waterFocus = null;
let candidates = null;

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const pct = value => Math.round((Number(value) || 0) * 100) + "%";
const num = value => Math.round((Number(value) || 0) * 10) / 10;
const levelText = value => (Number(value) || 0).toFixed(3);
const saltText = value => (Math.max(0, Number(value) || 0) * 100).toFixed(1) + "% salt";
const bar = (value, tone = "") => '<i class="water-meter' + (tone ? " is-" + tone : "") + '"><em style="width:' +
    Math.max(1, Math.min(100, Math.round((Number(value) || 0) * 100))) + '%"></em></i>';

function tileKey(x, y) { return Math.floor(x) + ":" + Math.floor(y); }

function buildCandidates() {
    if (candidates) return candidates;
    const net = waterNetworkSnapshot();
    const rows = [];
    const seen = new Set();
    const push = (x, y, kind, label) => {
        const key = tileKey(x, y);
        if (!Number.isFinite(Number(x)) || !Number.isFinite(Number(y))) return;
        if (x < 0 || y < 0 || x >= state.worldW || y >= state.worldH || seen.has(key)) return;
        seen.add(key);
        rows.push({ x: Math.floor(x), y: Math.floor(y), kind, label });
    };
    for (const work of waterWorkList().slice(0, 6)) push(work.x, work.y, "work", work.label);
    for (const river of net.rivers.slice(0, 6)) push(river.outlet.x, river.outlet.y, "river", river.name);
    for (const lake of net.lakes.slice(0, 6)) push(lake.centre.x, lake.centre.y, "lake", lake.name);
    for (const spring of net.springs.slice(0, 4)) push(spring.x, spring.y, "spring", spring.name);
    for (const fall of net.waterfalls.slice(0, 4)) push(fall.x, fall.y, "waterfall", "Cascade");
    const hydrology = state.hydrology;
    if (hydrology) {
        let found = 0;
        for (let index = 0; index < hydrology.wet.length && found < 8; index++) {
            if (!hydrology.wet[index]) continue;
            const x = index % hydrology.width, y = Math.floor(index / hydrology.width);
            if (x <= 0 || y <= 0 || x >= state.worldW - 1 || y >= state.worldH - 1) continue;
            push(x, y, "wetland", "Wetland");
            found++;
        }
        if (!found) for (let index = 0; index < hydrology.channel.length && found < 4; index++) {
            if (!hydrology.channel[index]) continue;
            const x = index % hydrology.width, y = Math.floor(index / hydrology.width);
            push(x, y, "river", "Channel");
            found++;
        }
    }
    candidates = rows;
    return candidates;
}

function currentFocus() {
    const rows = buildCandidates();
    if (waterFocus && waterFocus.x >= 0 && waterFocus.y >= 0 && waterFocus.x < state.worldW && waterFocus.y < state.worldH) return waterFocus;
    const first = rows[0] || { x: Math.floor(state.worldW / 2), y: Math.floor(state.worldH / 2) };
    waterFocus = { x: first.x, y: first.y };
    return waterFocus;
}

export function focusWaterAt(x, y) {
    const nx = Math.floor(Number(x)), ny = Math.floor(Number(y));
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || nx < 0 || ny < 0 || nx >= state.worldW || ny >= state.worldH) return false;
    waterFocus = { x: nx, y: ny };
    return true;
}

export function stepWaterFocus(direction = 1) {
    const rows = buildCandidates();
    if (!rows.length) return false;
    const focus = currentFocus();
    const current = rows.findIndex(row => row.x === focus.x && row.y === focus.y);
    const next = ((current < 0 ? 0 : current) + (Number(direction) < 0 ? -1 : 1) + rows.length) % rows.length;
    waterFocus = { x: rows[next].x, y: rows[next].y };
    return true;
}

export function jumpWaterFocus(kind) {
    const rows = buildCandidates().filter(row => row.kind === kind);
    const target = rows[0] || buildCandidates()[0];
    if (!target) return false;
    waterFocus = { x: target.x, y: target.y };
    return true;
}

export function setWaterTab(tab) {
    if (WATER_DECKS.includes(String(tab))) waterDeck = String(tab);
}

function deckButton(id, label, badge) {
    return '<button type="button" role="tab" class="water-tab' + (waterDeck === id ? " is-active" : "") +
        '" data-water-tab="' + id + '" aria-selected="' + (waterDeck === id ? "true" : "false") + '">' + esc(label) +
        (badge !== undefined ? '<small>' + esc(badge) + '</small>' : "") + "</button>";
}

function panel(id, content) {
    return '<div class="water-deck-panel" data-water-panel="' + id + '"' + (waterDeck === id ? "" : " hidden") + ">" + content + "</div>";
}

function costText(cost) {
    return Object.entries(cost || {}).filter(([, amount]) => Number(amount) > 0)
        .map(([key, amount]) => amount + " " + String(key).toUpperCase()).join(" · ");
}

function buildButton(action, kind = "build") {
    const disabled = action.ok ? "" : " disabled";
    const title = action.ok ? (action.note || action.label) : action.reason;
    return '<button type="button" class="command-choice water-action" data-water-action="' + kind +
        '" data-water-work="' + esc(action.id) + '" data-water-x="' + currentFocus().x + '" data-water-y="' + currentFocus().y + '"' +
        disabled + ' title="' + esc(title) + '">' + esc(action.label || action.id) +
        (action.costText ? ' · ' + esc(action.costText) : "") + "</button>";
}

function modeButtons(entry) {
    return (entry.modes || []).map(mode => '<button type="button" class="water-mode' + (entry.mode === mode.id ? " is-active" : "") +
        '" data-water-action="mode" data-water-work="' + esc(entry.id) + '" data-water-mode="' + esc(mode.id) +
        '" data-water-x="' + currentFocus().x + '" data-water-y="' + currentFocus().y + '" title="' + esc(mode.label) + '">' +
        esc(mode.label) + "</button>").join("");
}

function facts(sample) {
    return '<div class="water-facts">' +
        '<span data-water-fact="type" data-water-type="' + esc(sample.typeId) + '"><small>WATER TYPE</small><b>' + esc(sample.type?.label || sample.typeId) + (sample.water ? "" : " · dry") + '</b></span>' +
        '<span data-water-fact="region"><small>REGION</small><b>' + esc(sample.region.label) + ' · ' + esc(sample.region.specialty || sample.climate) + '</b></span>' +
        '<span data-water-fact="quality" data-water-quality="' + sample.quality.score + '"><small>QUALITY</small><b>' + sample.quality.score + ' · ' + esc(sample.quality.grade.label) + '</b>' + bar(sample.quality.score / 100, sample.quality.score >= 65 ? "ok" : "warn") + '</span>' +
        '<span data-water-fact="groundwater" data-water-groundwater="' + sample.groundwater.level + '" data-water-salinity="' + num(sample.groundwater.salinity || 0) + '"><small>GROUNDWATER</small><b>' + pct(sample.groundwater.level) + ' · ' + sample.groundwater.depthM + ' m table · stress ' + pct(sample.groundwater.stress) + (sample.groundwater.salinity > 0.01 ? ' · salt ' + pct(sample.groundwater.salinity) : '') + '</b>' + bar(sample.groundwater.level, sample.groundwater.stress > 0.6 || sample.groundwater.salinity > 0.1 ? "warn" : "ok") + '</span>' +
        '<span data-water-fact="flood" data-water-flood="' + sample.floodRisk + '"><small>FLOOD RISK</small><b>' + pct(sample.floodRisk) + (sample.floodplain ? " · floodplain" : "") + (sample.activeFlood > 0.02 ? " · " + pct(sample.activeFlood) + " FLOODWATER" : "") + '</b>' + bar(sample.floodRisk, sample.floodRisk > 0.55 || sample.activeFlood > 0.02 ? "warn" : "ok") + '</span>' +
        '<span data-water-fact="flow" data-water-flow="' + num(sample.flow) + '"><small>FLOW</small><b>' + num(sample.flow) + ' m³/s · width ' + num(sample.river?.width || 0) + ' · depth ' + num(sample.river?.depth || sample.depth) + '</b></span>' +
        '<span data-water-fact="season" data-water-season="' + esc(sample.season?.name || "") + '"><small>SEASON</small><b>' + esc(sample.season?.name || "—") + ' · melt ' + pct(sample.season?.melt || 0) + ' · ice ' + pct(sample.frozen) + '</b></span>' +
        '<span data-water-fact="wetland" data-water-wetland="' + esc(sample.wetland || "none") + '"><small>WETLAND</small><b>' + (sample.wetland ? esc(sample.wetland) : "none") + (sample.drained ? " · drained" : "") + (sample.restored ? " · restored" : "") + '</b></span>' +
        '<span data-water-fact="works" data-water-works="' + Object.keys(sample.works || {}).length + '"><small>WORKS</small><b>' + Object.keys(sample.works || {}).length + ' / 3 · ' + (sample.actions?.works?.filter(action => action.ok).length || 0) + ' buildable</b></span>' +
        '<span data-water-fact="crossing" data-water-crossing="' + esc(sample.crossingMode || "dry") + '"><small>CROSSING</small><b>' + esc(sample.crossingMode || "dry") + ' · speed ×' + num(sample.crossingSpeed || 1) + ' · travel ×' + num(sample.travelCost || 1) + '</b></span>' +
        '<span data-water-fact="surge" data-water-surge-depth="' + num(sample.surgeDepth || 0) + '" data-water-surge-active="' + num(sample.surgeActive || 0) + '"><small>STORM SURGE</small><b>' + (sample.surgeDepth > 0.01 ? pct(sample.surgeDepth) + ' surge water' : sample.surgeActive ? sample.surgeActive + ' active · coast draining' : 'none · coast clear') + '</b>' + bar(sample.surgeDepth || 0, sample.surgeDepth > 0.02 ? "warn" : "ok") + '</span>' +
        (sample.lake ? '<span data-water-fact="lake-level" data-water-lake-level="' + esc(sample.lakeLevel) + '"><small>LAKE LEVEL</small><b>' + levelText(sample.lakeLevel) + ' · ' + (sample.lakeClosed ? "closed basin" : sample.lakeSpilling ? "spilling outlet" : "open outlet") + ' · ' + saltText(sample.salinity) + '</b></span>' : '') +
        "</div>";
}

function workGrid(sample) {
    const actions = sample.actions?.works || [];
    return '<div class="water-work-grid">' + actions.map(action => {
        const def = WATER_WORKS[action.id];
        return '<article class="water-work' + (action.ok ? " is-ok" : " is-locked") + '" data-water-work-card="' + esc(action.id) + '">' +
            '<div class="water-work__head"><b>' + esc(action.label || def?.label || action.id) + '</b><small>' + esc(def?.kind || "") + ' · ' + esc(action.costText || "") + '</small></div>' +
            '<p>' + esc(action.ok ? def?.effectDe || def?.note || "" : action.reason) + '</p>' +
            buildButton(action) + "</article>";
    }).join("") + "</div>";
}

function focusCard(focus, sample) {
    const hydrology = state.hydrology;
    const surgeFlooded = Number(sample.surgeDepth) > 0.01;
    const title = surgeFlooded ? "Storm-surge shore"
        : sample.river?.name || sample.lake?.name || sample.spring?.name || sample.type?.label || "Water survey";
    const sub = surgeFlooded ? " · Salt water inland · " + pct(sample.surgeDepth) + " deep"
        : sample.waterfall ? " · Cascade" : sample.channel ? " · Channel" : sample.water ? " · Water body" : " · Dry ground";
    return '<article class="water-survey" data-water-survey="' + esc(sample.typeId) + '" data-water-x="' + focus.x + '" data-water-y="' + focus.y + '">' +
        '<div class="water-survey__head"><div><span class="special-biome-kicker">SURVEY TILE · ' + esc(sample.region.label) + ' · ' + esc(sample.habitat || "land") + '</span>' +
        "<h4>" + esc(title) + esc(sub) + "</h4><p>" + esc(surgeFlooded
            ? "Marine water is standing here after the coastal storm; the province groundwater and the fields stay salted until it drains."
            : sample.type?.note || "A derived hydrology cell from the same terrain, climate and carved river network the world already uses.") + "</p></div>" +
        '<div class="water-survey__badge"><b>' + sample.quality.score + '</b><small>WATER QUALITY</small></div></div>' +
        '<div class="water-focus"><small>WATER TILE</small><strong>' + focus.x + ' · ' + focus.y + '</strong>' +
        '<span class="water-focus__steps"><button type="button" class="transition-survey__step" data-water-step="-1" aria-label="Previous water tile">◀ PREV</button>' +
        '<span>' + (buildCandidates().findIndex(row => row.x === focus.x && row.y === focus.y) + 1 || 1) + ' / ' + buildCandidates().length + '</span>' +
        '<button type="button" class="transition-survey__step" data-water-step="1" aria-label="Next water tile">NEXT ▶</button></span></div>' +
        '<div class="water-jumps">' +
        [["river", "RIVER"], ["lake", "LAKE"], ["spring", "SPRING"], ["waterfall", "CASCADE"], ["wetland", "WETLAND"], ["work", "MY WORKS"]]
            .map(([id, label]) => '<button type="button" class="water-jump" data-water-jump="' + id + '">' + label + "</button>").join("") +
        "</div>" + facts(sample) +
        '<div class="water-navigation"><small>CONNECTED WATER</small><b>' +
        (sample.river ? "River " + esc(sample.river.name) + " · flow " + num(sample.river.maxFlow || sample.flow) + " · " + num(sample.river.cells) + " cells" : sample.lake ? "Lake " + esc(sample.lake.name) + " · " + num(sample.lake.area) + " cells · level " + levelText(sample.lakeLevel) + (sample.lakeClosed ? " · closed basin" : sample.lakeSpilling ? " · spilling" : " · open outlet") : sample.spring ? "Spring " + esc(sample.spring.name) : "No named water body") +
        '</b><span>Catchment ' + num(sample.catchment) + ' · navigable ' + (sample.navigable ? "yes" : "no") + ' · ' + (hydrology ? hydrology.counts.riverCells + " channel cells" : "no grid") + "</span></div>" +
        "</article>";
}

function overview(focus, sample, pulse, realm) {
    const result = state.water?.lastResult
        ? '<p class="water-result ' + (state.water.lastResult.ok ? "is-ok" : "is-fail") + '" data-water-result="' + (state.water.lastResult.ok ? "ok" : "fail") + '">' + esc(state.water.lastResult.message || "Action complete") + "</p>"
        : "";
    const surges = waterEventList({ active: true }).filter(event => event.kind === "storm-surge");
    const surgeWarning = surges.length
        ? '<div class="water-event water-surge" data-water-surge-banner="active" data-water-surge-event="' + esc(surges[0].id) + '" data-water-surge-phase="' + num(surges[0].phase) + '" data-water-surge-peak="' + num(surges[0].peakM) + '"><div><b>STORM SURGE · COAST DRAINING</b><small>Year ' + surges[0].year + ' · ' + num(surges[0].peakM) + ' m peak · ' + pct(surges[0].phase) + ' of the surge remains · ' + num(surges[0].durationDays) + ' day event · ' + esc(surges[0].effect || "") + '</small></div>' +
            '<button type="button" class="command-choice water-action" data-water-action="event" data-water-event="' + esc(surges[0].id) + '"' + (surges[0].recoveryFunded ? " disabled" : "") + '>' + (surges[0].recoveryFunded ? "RECOVERY FUNDED" : "FUND RECOVERY · " + esc(costText(surges[0].repairCost))) + "</button></div>"
        : "";
    const active = (sample.activeEvents || []).map(event => '<div class="water-event" data-water-event="' + esc(event.id) + '"><div><b>' + esc(event.definition?.label || event.kind) + '</b><small>Year ' + event.year + ' · severity ' + pct(event.severity) + ' · ' + esc(event.effect || event.message || "") + '</small></div><button type="button" class="command-choice water-action" data-water-action="event" data-water-event="' + esc(event.id) + '"' + (event.repairCost ? "" : " disabled") + '>REPAIR DAMAGE · ' + esc(costText(event.repairCost)) + "</button></div>").join("");
    return surgeWarning + focusCard(focus, sample) +
        '<div class="water-section-title">BUILD WATER WORKS ON THIS TILE</div>' + workGrid(sample) +
        (active ? '<div class="water-section-title">ACTIVE WATER EVENTS HERE</div><div class="water-events">' + active + "</div>" : "") +
        '<div class="water-actions"><button type="button" class="command-choice water-action" data-water-action="survey" data-water-x="' + focus.x + '" data-water-y="' + focus.y + '">SURVEY AGAIN</button>' +
        '<span class="command-note">Works are limited to three per tile. Each has a real cost, upkeep, condition, radius and effect; the derived effect lattice is rebuilt only when the ledger revision changes.</span></div>' + result;
}

function rows(list, render, empty) {
    return list.length ? list.slice(0, MAX_LIST).map(render).join("") : '<p class="command-note">' + esc(empty) + "</p>";
}

function jumpButton(row, label) {
    return '<button type="button" class="water-row-jump" data-water-jump-tile="' + row.x + ":" + row.y + '" title="Survey ' + esc(label) + '">SURVEY</button>';
}

function rivers(focus, sample, net) {
    const list = net.rivers.slice(0, 14).map(river =>
        '<div class="water-row" data-water-river-entry="' + esc(river.id) + '"><div><b>' + esc(river.name) + '</b><small>' + esc(river.grade) + " · " + river.cells + " cells · flow " + num(river.maxFlow) + " m³/s · width " + num(river.width) + " tiles · depth " + num(river.depth) + " m · " + (river.navigable ? "navigable" : "not navigable") + '</small></div><span class="water-chip">' + esc(river.mouthKind || "MOUTH") + '</span>' + jumpButton(river.outlet, river.name) + "</div>").join("");
    const falls = net.waterfalls.length ? net.waterfalls.slice(0, 10).map(fall =>
        '<div class="water-row" data-water-waterfall="' + fall.x + ":" + fall.y + '"><div><b>Cascade at ' + fall.x + " · " + fall.y + '</b><small>Drop ' + pct(fall.drop) + " · flow " + num(fall.flow) + " · " + esc(fall.note || "steep reach") + '</small></div>' + jumpButton(fall, "cascade") + "</div>").join("") : '<p class="command-note">No steep reach in this world. Waterfalls need a real gradient under a flowing channel.</p>';
    const crossings = (sample.actions?.works || []).filter(action => ["bridge", "ferry", "millrace", "reservoir"].includes(action.id));
    return '<div class="water-section-title">RIVER NETWORK · ' + net.rivers.length + ' SYSTEMS · ' + net.counts.riverCells + " CHANNEL CELLS</div>" +
        '<div class="water-list">' + (list || '<p class="command-note">No river channel reached the sea in this seed. Streams still feed wetlands and springs.</p>') + "</div>" +
        '<div class="water-section-title">CASCADES AND FALLS</div><div class="water-list">' + falls + "</div>" +
        '<div class="water-section-title">CROSSINGS AND WATER POWER AT THIS TILE</div><div class="water-actions">' +
        crossings.map(action => buildButton(action)).join("") + "</div>" +
        '<p class="command-note">Rivers follow strict downhill drainage from the carved terrain. Confluences add catchment flow, mouths end in sea, lake or wetland, and every crossing or mill race uses the same effect lattice combat and production read. Ice and floods can close a crossing without deleting it.</p>';
}

function lakes(focus, sample, net) {
    const list = net.lakes.slice(0, 14).map(lake => {
        const status = lake.dried ? "DRY" : lake.spilling ? "SPILLING" : lake.closed ? "CLOSED BASIN" : "OPEN";
        const tone = lake.dried ? "warn" : lake.spilling ? "ok" : "";
        return '<div class="water-row" data-water-lake-entry="' + esc(lake.id) + '" data-water-lake-level="' + esc(lake.level) + '" data-water-lake-status="' + esc(status) + '" data-water-lake-closed="' + (lake.closed ? "true" : "false") + '" data-water-lake-spill="' + esc(lake.spill) + '" data-water-lake-salinity="' + esc(lake.salinity) + '" data-water-lake-area="' + esc(lake.area) + '"><div><b>' + esc(lake.name) + '</b><small>' + num(lake.area) + " cells · level " + levelText(lake.level) + " · depth " + levelText(lake.maxDepth) + " · " + saltText(lake.salinity) + " · " + num(lake.pollution) + " load · fish " + pct(lake.fish) + (lake.spilling ? " · spills " + levelText(lake.spill) : lake.closed ? " · no outlet" : "") + '</small></div><span class="water-chip' + (tone ? " is-" + tone : "") + '">' + status + '</span>' + jumpButton(lake.centre, lake.name) + "</div>";
    }).join("");
    const fisheries = (sample.actions?.works || []).filter(action => ["fishery", "reservoir", "irrigation", "ferry"].includes(action.id));
    return '<div class="water-section-title">LAKES AND INLAND BASINS · ' + net.lakes.length + " · " + net.counts.lakeCells + " CELLS</div>" +
        '<div class="water-list">' + (list || '<p class="command-note">No closed basin in this seed; rivers reach the sea directly.</p>') + "</div>" +
        '<div class="water-section-title">LAKE USE AT THIS TILE</div><div class="water-actions">' + fisheries.map(action => buildButton(action)).join("") + "</div>" +
        '<p class="command-note">Depth, salinity, inflow, outflow and fish stock vary per basin. A shallow lake freezes and warms faster; a deep lake holds a bigger fishery but is harder to drain. Lakes feed the same drinking water, irrigation and navigation values as rivers.</p>';
}

function groundwater(focus, sample) {
    const regions = waterRegionList().sort((left, right) => Number(right.stress || 0) - Number(left.stress || 0)).slice(0, 14);
    const list = regions.map(region => '<div class="water-row" data-water-region="' + esc(region.id) + '"><div><b>' + esc(region.label || region.id) + '</b><small>level ' + pct(region.level) + " · recharge " + pct(region.recharge) + " · extraction " + pct(region.extraction) + " · drought " + pct(region.drought) + " · shortage " + pct(region.shortage) + " · pollution " + pct(region.pollution) + '</small></div><span class="water-chip' + (Number(region.stress) > 0.6 || Number(region.shortage) > 0.5 ? " is-warn" : "") + '">' + pct(Math.max(Number(region.stress) || 0, Number(region.shortage) || 0)) + " STRESS</span></div>").join("");
    const actions = (sample.actions?.works || []).filter(action => ["well", "cistern", "irrigation", "drainage", "filter"].includes(action.id));
    return '<div class="water-section-title">GROUNDWATER BY REGION · ' + regions.length + " AUDITED</div><div class=\"water-list\">" + list + "</div>" +
        '<div class="water-section-title">LOCAL WATER TABLE AND SUPPLY</div>' + facts(sample) +
        '<div class="water-actions">' + actions.map(action => buildButton(action)).join("") + "</div>" +
        '<p class="command-note">Recharge follows rain, snowmelt and infiltration; wells, irrigation and industry extract from the same regional store. Over-extraction lowers the table and makes droughts harsher, but a cistern or filter bed reduces the pressure. These values are annual, bounded and deterministic.</p>';
}

function wetlands(focus, sample, net) {
    const wetRows = buildCandidates().filter(row => row.kind === "wetland").slice(0, 14).map(row => {
        const probe = waterSurveyAt(row.x, row.y).sample;
        return '<div class="water-row" data-water-wetland-entry="' + row.x + ":" + row.y + '"><div><b>' + esc(probe.wetland || "Wetland") + '</b><small>' + row.x + " · " + row.y + " · flood " + pct(probe.floodRisk) + " · health " + pct(probe.wetlandHealth) + " · " + (probe.drained ? "drained" : "intact") + '</small></div>' + jumpButton(row, "wetland") + "</div>";
    }).join("");
    const actions = (sample.actions?.works || []).filter(action => ["drainage", "restoration", "levee", "fishery"].includes(action.id));
    return '<div class="water-section-title">WETLANDS · ' + net.counts.wetlandCells + " CELLS</div>" +
        '<div class="water-list">' + (wetRows || '<p class="command-note">No wetland formed. Low, poorly drained ground beside water is the usual place.</p>') + "</div>" +
        '<div class="water-section-title">MARSH, SWAMP, BOG AND FLOODPLAIN AT THIS TILE</div>' + facts(sample) +
        '<div class="water-actions">' + actions.map(action => buildButton(action)).join("") + "</div>" +
        '<p class="command-note">Wetlands are a trade-off, not a free bonus: they slow movement and complicate building, but they store floodwater, filter pollution and carry fish, reeds and peat. Drainage buys dry ground and loses the filter; restoration buys the filter back and raises flood protection.</p>';
}

function works(focus, sample) {
    const list = waterWorkList();
    const rows = list.slice(0, 40).map(work => {
        const def = WATER_WORKS[work.id];
        return '<div class="water-work-row" data-water-works="' + esc(work.id) + '" data-water-work-condition="' + num(work.condition) + '">' +
            '<div><b>' + esc(def?.label || work.id) + ' · ' + work.x + " · " + work.y + '</b><small>Level ' + work.level + " · condition " + pct(work.condition) + " · mode " + esc(work.mode || "—") + " · built " + work.year + " · yield " + num(work.output) + '</small></div>' +
            '<span class="water-chip' + (work.condition < 0.4 ? " is-warn" : "") + '">' + (work.condition < 0.4 ? "DAMAGED" : "WORKING") + '</span>' +
            '<div class="water-row-actions"><button type="button" class="water-mini" data-water-jump-tile="' + work.x + ":" + work.y + '">SURVEY</button>' +
            '<button type="button" class="water-mini" data-water-action="repair" data-water-work="' + esc(work.id) + '" data-water-x="' + work.x + '" data-water-y="' + work.y + '"' + (work.condition >= 0.82 ? " disabled" : "") + ">REPAIR</button>" +
            '<button type="button" class="water-mini" data-water-action="upgrade" data-water-work="' + esc(work.id) + '" data-water-x="' + work.x + '" data-water-y="' + work.y + '"' + (work.level >= (def?.maxLevel || 3) ? " disabled" : "") + ">UPGRADE</button></div></div>";
    }).join("");
    return '<div class="water-section-title">WATER WORKS LEDGER · ' + list.length + " STRUCTURES</div>" +
        '<div class="water-list water-works-list">' + (rows || '<p class="command-note">No water works yet. Build a well, irrigation channel or bridge from the survey deck.</p>') + "</div>" +
        '<div class="water-section-title">MODES</div>' +
        ((sample.actions?.modes || []).length ? '<div class="water-modes">' + sample.actions.modes.map(entry => '<div class="water-mode-row"><span>' + esc(WATER_WORKS[entry.id]?.label || entry.id) + '</span>' + modeButtons(entry) + "</div>").join("") + "</div>" :
            '<p class="command-note">A reservoir, irrigation channel or fishery at this tile exposes a management mode.</p>') +
        '<p class="command-note">Works age every year. Unmaintained works lose condition, output and flood protection; a damaged levee or bridge is a real failure, not a cosmetic warning. Upgrades cost the same goods the treasury already tracks.</p>';
}

function trade(focus, sample, realm) {
    const goods = Object.entries(WATER_GOODS).map(([id, def]) => '<span class="water-good" data-water-good="' + esc(id) + '"><small>' + esc(def.label) + '</small><b>' + esc(def.note) + '</b></span>').join("");
    const ferries = waterWorkList().filter(work => work.id === "ferry" || work.id === "bridge");
    return '<div class="water-section-title">NAVIGATION AND WATER TRADE</div>' +
        '<div class="water-summary water-summary--trade"><div><small>NAVIGATION</small><strong>' + pct(realm.navigation) + '</strong></div><div><small>ICE EXTENT</small><strong>' + pct(realm.iceExtent) + '</strong></div><div><small>FISHERY STOCK</small><strong>' + num(realm.fisheryStock) + '</strong></div><div><small>RESERVOIR STORAGE</small><strong>' + num(realm.reservoirStorage) + '</strong></div><div><small>IRRIGATION AREA</small><strong>' + num(realm.irrigationArea) + '</strong></div><div><small>FLOOD PROTECTION</small><strong>' + pct(realm.floodProtection) + '</strong></div></div>' +
        facts(sample) +
        '<div class="water-section-title">CROSSINGS AND PORTS</div><div class="water-list">' + (ferries.length ? ferries.map(work => '<div class="water-row"><div><b>' + esc(WATER_WORKS[work.id]?.label || work.id) + ' · ' + work.x + " · " + work.y + '</b><small>condition ' + pct(work.condition) + " · level " + work.level + '</small></div><span class="water-chip">TRADE</span></div>').join("") : '<p class="command-note">No bridge or ferry. Trade routes still run by road, but a navigable reach pays a higher lot value.</p>') + "</div>" +
        '<div class="water-section-title">AQUATIC GOODS</div><div class="water-goods">' + goods + "</div>" +
        '<p class="command-note">Navigation raises the existing trade lot payout by up to 15%, while ice and low water reduce it. Fish, reeds, salt, peat and water itself feed the existing food, wood, stone and gold stores and the existing warehouse chain — no parallel market.</p>';
}

function compendium(focus, sample, compendiumData) {
    const counts = compendiumData.counts;
    const entries = Object.entries(compendiumData.entries).filter(([, list]) => list.length).map(([kind, list]) =>
        '<div class="water-compendium-group"><small>' + esc(kind) + ' · ' + list.length + '</small><div class="water-compendium-list">' +
        list.slice(0, 18).map(entry => '<span data-water-discovery="' + esc(entry.id) + '">' + esc(entry.label) + '</span>').join("") + "</div></div>").join("");
    const points = WATER_REQUIREMENTS.map(entry => {
        const id = typeof entry === "string" ? entry : entry.id;
        const active = sample.requirements.includes(id);
        return '<span class="' + (active ? "is-active" : "") + '" data-water-point="' + esc(id) + '">' + esc(id) + " · " + esc(WATER_REQUIREMENT_LABELS[id] || entry.label || id) + "</span>";
    }).join("");
    const history = (state.water?.history || []).slice(-10).reverse().map(entry =>
        '<div class="water-history-row"><span>Year ' + entry.year + '</span><p>' + esc(entry.note || entry.label) + "</p></div>").join("");
    return '<div class="water-section-title">COMPENDIUM · ' + compendiumData.total + " DISCOVERIES</div>" +
        '<div class="water-summary water-summary--trade">' + Object.entries(counts).map(([kind, count]) => '<div><small>' + esc(kind.toUpperCase()) + '</small><strong>' + count + "</strong></div>").join("") + "</div>" +
        (entries || '<p class="command-note">Survey water bodies and build works to fill the compendium.</p>') +
        '<details class="water-manifest" open><summary>ALL 12 POINTS · 1.5.1–1.5.12</summary><div class="water-point-grid">' + points + '</div><p class="command-note">All twelve points are implemented; the highlighted points apply at this tile. The audit is generated from the same survey the panel shows.</p></details>' +
        (history ? '<div class="water-section-title">LEDGER HISTORY</div><div class="water-history">' + history + "</div>" : "") +
        '<p class="command-note">Named rivers, lakes, springs, falls and wetland types are deterministic for the seed. A save stores only the bounded ledger of works, regions, events and discoveries; the hydrology grid is rebuilt from terrain on load.</p>';
}

export function renderWaterPanel() {
    ensureWater();
    const focus = currentFocus();
    const survey = waterSurveyAt(focus.x, focus.y);
    const sample = survey.sample;
    const net = waterNetworkSnapshot();
    const realm = waterRealmSnapshot();
    const pulse = waterPulse();
    const compendiumData = waterCompendium();
    const tabs = deckButton("overview", "OVERVIEW") + deckButton("rivers", "RIVERS", net.rivers.length) +
        deckButton("lakes", "LAKES", net.lakes.length) + deckButton("groundwater", "GROUND", Object.keys(state.water.regions).length) +
        deckButton("wetlands", "WETLANDS", net.counts.wetlandCells) + deckButton("works", "WORKS", pulse.works) +
        deckButton("trade", "TRADE", pct(realm.navigation)) + deckButton("compendium", "CODEX", compendiumData.total);
    return '<div class="water-panel" data-water-section>' +
        '<div class="command-section-title">1.5 · WATER, HYDROLOGY AND AQUATIC LAND</div>' +
        '<div class="water-summary"><div><small>IMPLEMENTED</small><strong>12 / 12</strong></div><div><small>QUALITY</small><strong>' + realm.quality + '</strong></div><div><small>DRINKING COVERAGE</small><strong>' + pct(realm.drinkingCoverage) + '</strong></div><div><small>WORKS</small><strong>' + pulse.works + '</strong></div><div><small>GROUNDWATER STRESS</small><strong>' + pct(realm.groundwaterStress) + '</strong></div><div><small>ACTIVE EVENTS</small><strong>' + pulse.events + '</strong></div></div>' +
        '<div class="water-deck"><div class="water-tabs" role="tablist">' + tabs + "</div>" +
        panel("overview", overview(focus, sample, pulse, realm)) +
        panel("rivers", rivers(focus, sample, net)) +
        panel("lakes", lakes(focus, sample, net)) +
        panel("groundwater", groundwater(focus, sample)) +
        panel("wetlands", wetlands(focus, sample, net)) +
        panel("works", works(focus, sample)) +
        panel("trade", trade(focus, sample, realm)) +
        panel("compendium", compendium(focus, sample, compendiumData)) +
        "</div></div>";
}

// The water deck is another large command archive. Its plain renderer still
// returns one string for callers that expect it, while the staged path exposes
// one bounded producer per tab and per deck panel. The survey snapshots are
// taken once and shared by every producer, so both paths show identical data.
export function renderWaterPanelParts() {
    // The water survey, network, realm and compendium each walk a different
    // slice of the hydrology model. Building them together in one producer
    // measured 67 ms at 4x CPU before a single deck was mounted, so every
    // snapshot now owns one bounded part and the shared view model is built
    // only after all four are ready.
    const late = {};
    const focus = () => {
        if (!late.focus) { ensureWater(); late.focus = currentFocus(); }
        return late.focus;
    };
    const survey = () => late.survey || (late.survey = waterSurveyAt(focus().x, focus().y));
    const net = () => late.net || (late.net = waterNetworkSnapshot());
    const realm = () => late.realm || (late.realm = waterRealmSnapshot());
    const compendium = () => late.compendium || (late.compendium = waterCompendium());
    const pulse = () => late.pulse || (late.pulse = waterPulse());
    const prepare = () => {
        if (late.final) return late.final;
        const at = focus();
        const sample = survey().sample;
        const network = net();
        const realmData = realm();
        const codex = compendium();
        const badge = {
            rivers: network.rivers.length,
            lakes: network.lakes.length,
            groundwater: Object.keys(state.water.regions).length,
            wetlands: network.counts.wetlandCells,
            works: pulse().works,
            trade: pct(realmData.navigation),
            compendium: codex.total,
        };
        late.final = {
            focus: at,
            sample,
            data: { focus: at, sample, net: network, realm: realmData, pulse: pulse(), compendiumData: codex },
            badge,
        };
        return late.final;
    };
    const decks = [
        ["overview", overview], ["rivers", rivers], ["lakes", lakes],
        ["groundwater", groundwater], ["wetlands", wetlands], ["works", works],
        ["trade", trade], ["compendium", (focus, sample, _net, _realm, compendiumData) => compendium(focus, sample, compendiumData)],
    ];
    return [
        () => { focus(); return ""; },
        () => { survey(); return ""; },
        () => { net(); return ""; },
        () => { realm(); return ""; },
        () => { compendium(); return ""; },
        () => { pulse(); return ""; },
        () => {
            const { data, badge } = prepare();
            const tabs = deckButton("overview", "OVERVIEW") +
                deckButton("rivers", "RIVERS", badge.rivers) +
                deckButton("lakes", "LAKES", badge.lakes) +
                deckButton("groundwater", "GROUND", badge.groundwater) +
                deckButton("wetlands", "WETLANDS", badge.wetlands) +
                deckButton("works", "WORKS", badge.works) +
                deckButton("trade", "TRADE", badge.trade) +
                deckButton("compendium", "CODEX", badge.compendium);
            return '<div class="water-panel" data-water-section>' +
                '<div class="command-section-title">1.5 · WATER, HYDROLOGY AND AQUATIC LAND</div>' +
                '<div class="water-summary"><div><small>IMPLEMENTED</small><strong>12 / 12</strong></div><div><small>QUALITY</small><strong>' + data.realm.quality + '</strong></div><div><small>DRINKING COVERAGE</small><strong>' + pct(data.realm.drinkingCoverage) + '</strong></div><div><small>WORKS</small><strong>' + data.pulse.works + '</strong></div><div><small>GROUNDWATER STRESS</small><strong>' + pct(data.realm.groundwaterStress) + '</strong></div><div><small>ACTIVE EVENTS</small><strong>' + data.pulse.events + '</strong></div></div>' +
                '<div class="water-deck"><div class="water-tabs" role="tablist">' + tabs + '</div>';
        },
        ...decks.map(([id, render]) => ({
            into: ".water-deck",
            html: () => {
                const { data } = prepare();
                return panel(id, render(data.focus, data.sample, data.net, data.realm, data.compendiumData));
            }
        })),
        () => '</div></div>',
    ];
}

// Refresh just the water section after a step, jump or action so the open deck
// and its scroll position survive. Returns false when the panel is not mounted.
export function refreshWater(root = document) {
    const section = root?.querySelector?.("[data-water-section]");
    if (!section) return false;
    const scroll = root.querySelector("#command-panel-content")?.scrollTop || 0;
    section.outerHTML = renderWaterPanel();
    const panel = root.querySelector?.("#command-panel-content");
    if (panel) panel.scrollTop = scroll;
    return true;
}

export function waterFocusTile() {
    return { ...currentFocus() };
}
