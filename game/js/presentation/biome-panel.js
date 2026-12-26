// Management panel for the 1.2.19 biome atlas.
//
// The panel is a pure reader over getBiomeAtlasSnapshot(). Every button names
// one real action; no label is a decorative promise. Region cards stay
// collapsed by default so a late-game atlas remains a bounded DOM cost.
import { state } from "../core/state.js";
import { createBiomeEconomySnapshotStream, getBiomeEconomySnapshot } from "../systems/biome-resource-state.js";
import { getBiomeFrontierSupply } from "../systems/biome-market-link.js";
import { BIOME_FOCUSES, BIOME_MARKET_CATEGORIES, BIOME_POLICIES, BIOME_RESOURCE_CATEGORIES } from "../world/biome-resource-data.js";
import { BIOME_PLANTS } from "../world/biome-generation-data.js";
import { biomeFrontierBlock, createPreparedBiomeFrontierSummary, refreshBiomeFrontierBlock, renderBiomeFrontierParts } from "./biome-frontier-panel.js";

const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));
const number = value => String(Math.floor(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pct = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const seasonNames = ["Spring", "Summer", "Autumn", "Winter"];

function intro(kicker, title, copy) {
    return '<div class="command-panel-intro"><span>' + esc(kicker) + '</span><h3>' + esc(title) + '</h3><p>' + esc(copy) + '</p></div>';
}
function meter(label, value, note = "") {
    const amount = pct(value);
    return '<div class="command-meter"><span>' + esc(label) + '</span><i><b style="width:' + amount + '%"></b></i><strong>' + amount + (note ? " " + esc(note) : "") + '</strong></div>';
}
function sizeClass(value) {
    return pct(value) >= 66 ? "is-high" : pct(value) >= 30 ? "is-mid" : "is-low";
}
function resourceRow(region, row) {
    const season = row.seasonal ? "IN SEASON" : "DORMANT";
    const rare = row.rare ? '<span class="biome-badge is-rare">' + (row.strategic ? "STRATEGIC" : "RARE") + '</span>' : "";
    const focus = row.focusMatch ? '<span class="biome-badge">FOCUS</span>' : "";
    const stored = row.stored > 0 ? '<b class="biome-store">' + number(row.stored) + ' stored</b>' : "";
    const disabled = row.locallyExtinct || row.stock <= 0 || !row.seasonal ? " disabled" : "";
    return '<div class="biome-resource-row" data-biome-resource-row="' + esc(row.id) + '">' +
        '<div class="biome-resource-name"><strong>' + esc(row.label) + '</strong><small>' + esc(row.categoryLabel) + ' · quality ' + row.quality + '/100 ' + rare + focus + '</small></div>' +
        '<div class="biome-stock"><span><i class="' + sizeClass(row.capacity ? row.stock / row.capacity * 100 : 0) + '" style="width:' + pct(row.capacity ? row.stock / row.capacity * 100 : 0) + '%"></i></span><small>' + number(row.stock) + ' / ' + number(row.capacity) + ' stock · ' + season + ' ' + stored + '</small></div>' +
        '<div class="biome-row-actions">' +
        '<button type="button" data-command="biome-harvest" data-value="' + esc(region.id) + '" data-biome-resource="' + esc(row.id) + '"' + disabled + '>HARVEST · ' + number(row.actionCost || 3) + 'G</button>' +
        (row.stored > 0 ? '<button type="button" data-command="biome-sell" data-value="' + esc(region.id) + '" data-biome-resource="' + esc(row.id) + '">SELL · ' + number(row.stored) + '</button>' : "") +
        '</div></div>';
}
function faunaRow(region, row) {
    const share = row.capacity ? row.population / row.capacity * 100 : 0;
    const badges = [
        row.rare ? "RARE" : "", row.fantastic ? "FANTASTIC" : "",
        row.endangered ? "ENDANGERED" : "", row.breeding ? "BREEDING" : "",
        row.migrating ? "MIGRATING" : "", row.focusMatch ? "FOCUS" : ""
    ].filter(Boolean).map(value => '<span class="biome-badge' + (value === "ENDANGERED" ? " is-danger" : value === "RARE" || value === "FANTASTIC" ? " is-rare" : "") + '">' + value + '</span>').join("");
    return '<div class="biome-fauna-row" data-biome-fauna-row="' + esc(row.id) + '">' +
        '<div class="biome-fauna-name"><strong>' + esc(row.label) + '</strong><small>' + esc(row.role) + ' · ' + esc(row.refuge) + '</small><div class="biome-badges">' + badges + '</div></div>' +
        '<div class="biome-stock"><span><i class="' + sizeClass(share) + '" style="width:' + pct(share) + '%"></i></span><small>' + number(row.population) + ' / ' + number(row.capacity) + ' population · health ' + row.health + '/100</small></div>' +
        '<div class="biome-row-actions"><button type="button" data-command="biome-hunt" data-value="' + esc(region.id) + '" data-biome-species="' + esc(row.id) + '"' + (row.population <= 0 ? " disabled" : "") + '>HUNT · ' + number(row.actionCost || 4) + 'G</button>' + (row.population <= 0 && (row.rare || row.endangered) ? '<button type="button" data-command="biome-reintroduce" data-value="' + esc(region.id) + '" data-biome-species="' + esc(row.id) + '">REINTRODUCE · 20G</button>' : '') + '</div></div>';
}
const SYSTEM_GROUPS = [
    ["climate", "CLIMATE & LOCAL FORM"],
    ["soil", "SOIL"],
    ["water", "WATER"],
    ["season", "SEASONS"],
    ["land-use", "LAND USE"],
    ["recovery", "RECOVERY"],
    ["display", "PLAYER READOUT"]
];
const READOUT = [
    ["57", "PREVAILING BIOME"], ["58", "BIOME VARIANTS"],
    ["59", "VEGETATION DENSITY"], ["60", "TYPICAL RESOURCES"],
    ["61", "KEY ANIMALS"], ["62", "CLIMATE"],
    ["63", "SPECIAL HAZARDS"], ["64", "FARM SUITABILITY"],
    ["65", "MOVEMENT"], ["66", "ECOLOGICAL CHANGE"]
];

function systemMeter(label, value, requirements, note = "") {
    const amount = pct(value);
    return '<div class="command-meter" data-biome-requirements="' + esc(requirements) + '"><span>' + esc(label) + '</span><i><b style="width:' + amount + '%"></b></i><strong>' + amount + (note ? ' ' + esc(note) : '') + '</strong></div>';
}

function systemLedger(region) {
    const systems = region.systems;
    if (!systems?.requirements?.length) return "";
    const rows = SYSTEM_GROUPS.map(([group, label]) => {
        const groupRows = systems.requirements.filter(row => row.group === group).map(row =>
            '<div class="biome-system-row" data-biome-requirement="' + esc(row.id) + '" data-biome-value="' + esc(row.value) + '"><span><b>' + esc(row.label) + '</b><small>' + esc(row.detail) + '</small></span><strong>' + esc(row.value) + '</strong></div>');
        return '<div class="biome-system-group">' + esc(label) + '</div>' + groupRows.join("");
    }).join("");
    return '<details class="biome-system-ledger"><summary>FULL ECOLOGY LEDGER · 66 PARAMETERS</summary><div class="biome-system-grid">' + rows + '</div></details>';
}

function systemsSection(region) {
    const systems = region.systems;
    if (!systems) return "";
    const readout = READOUT.map(([id, label]) => {
        const key = id === "57" ? "biome" : id === "58" ? "variants" : id === "59" ? "density"
            : id === "60" ? "resources" : id === "61" ? "fauna" : id === "62" ? "climate"
            : id === "63" ? "hazards" : id === "64" ? "agriculture" : id === "65" ? "movement" : "changes";
        return '<span data-biome-requirement="1.2.21.' + id + '"><small>' + label + '</small><strong>' + esc(systems.display[key]) + '</strong></span>';
    }).join("");
    const pressure = systems.ecology.pressure || {};
    // The pressure hazard is the one the seasonal bridge can actually mature;
    // the badge must name that hazard, not merely the first sorted severity.
    const topHazard = systems.ecology.hazards.find(row => row.id === pressure.hazard)
        || systems.ecology.hazards[0];
    const lastHazard = systems.ecology.lastHazard;
    return '<div class="command-section-title">BIOME SYSTEM · ' + esc(systems.zone.toUpperCase()) + ' · ' + esc(systems.variant.toUpperCase()) + '</div>' +
        '<div class="biome-chip-line"><small>CLIMATE ENVELOPE</small><span class="biome-badge">' + esc(systems.climate.tempC + ' °C · ' + systems.climate.precipitation + ' mm') + '</span><span class="biome-badge">' + esc(systems.climate.label.toUpperCase()) + '</span><span class="biome-badge">HUMIDITY ' + systems.climate.humidity + '%</span><span class="biome-badge">SUN ' + systems.climate.insolation + '%</span><span class="biome-badge">WIND ' + systems.climate.wind + '%</span><span class="biome-badge">' + systems.climate.elevationM + ' M</span></div>' +
        '<div class="biome-chip-line" data-biome-coupling="1.2.21"><small>WORLD EFFECT</small>' +
        '<span class="biome-badge" data-biome-world-effect="movement" data-biome-world-value="' + esc(systems.ecology.movement.toFixed(2)) + '">ROUTE ×' + esc(systems.ecology.movement.toFixed(2)) + '</span>' +
        '<span class="biome-badge" data-biome-world-effect="agriculture" data-biome-world-value="' + esc(systems.ecology.agricultureFactor.toFixed(2)) + '">HARVEST ×' + esc(systems.ecology.agricultureFactor.toFixed(2)) + '</span>' +
        '<span class="biome-badge" data-biome-world-effect="water" data-biome-world-value="' + esc(pressure.waterLevel ?? 0) + '">WATER ' + esc(pressure.waterLevel ?? 0) + '%</span>' +
        '<span class="biome-badge" data-biome-world-effect="scarcity" data-biome-world-value="' + esc(pressure.waterScarcity ?? 0) + '">SCARCITY ' + esc(pressure.waterScarcity ?? 0) + '%</span>' +
        '<span class="biome-badge" data-biome-world-effect="floodplain" data-biome-world-value="' + esc(pressure.floodplain ?? 0) + '">FLOODPLAIN ' + esc(pressure.floodplain ?? 0) + '%</span>' +
        '<span class="biome-badge" data-biome-world-effect="frost" data-biome-world-value="' + esc(pressure.frostRisk ?? 0) + '">FROST ' + esc(pressure.frostRisk ?? 0) + '%</span>' +
        '<span class="biome-badge" data-biome-world-effect="hazard" data-biome-world-value="' + esc(topHazard?.id || "none") + '">HAZARD ' + esc(topHazard?.label?.toUpperCase() || "NONE PRESSING") + '</span>' +
        (lastHazard ? '<span class="biome-badge" data-biome-world-effect="last-hazard" data-biome-world-value="' + esc(lastHazard.id) + '">LAST ' + esc(lastHazard.label.toUpperCase()) + ' · ' + esc(lastHazard.year) + '</span>' : '') +
        '</div>' +
        '<div class="biome-system-readout">' + readout + '</div>' +
        '<div class="hazard-work-grid">' +
        systemMeter("SOIL NUTRIENTS", systems.soil.nutrients, "1.2.21.10") +
        systemMeter("SOIL WATER CAPACITY", systems.soil.waterCapacity, "1.2.21.11") +
        systemMeter("COMPACTION", systems.soil.compaction, "1.2.21.12") +
        systemMeter("EROSION", systems.soil.erosion, "1.2.21.13") +
        systemMeter("HUMUS", systems.soil.humus, "1.2.21.14") +
        systemMeter("SOIL ORGANISMS", systems.soil.organisms, "1.2.21.15") +
        systemMeter("SALINITY", systems.soil.salinity, "1.2.21.16") +
        systemMeter("SOIL REGENERATION", systems.soil.regeneration, "1.2.21.18") +
        systemMeter("GROUNDWATER", systems.water.groundwater, "1.2.21.21") +
        systemMeter("WATER QUALITY", systems.water.quality, "1.2.21.25") +
        systemMeter("WATER SCARCITY", systems.water.scarcity, "1.2.21.26") +
        systemMeter("FLOODPLAIN", systems.water.floodplain, "1.2.21.23") +
        systemMeter("VEGETATION RECOVERY", systems.recovery.vegetation, "1.2.21.49") +
        systemMeter("FOREST REGROWTH", systems.recovery.forest, "1.2.21.50") +
        systemMeter("FAUNA RETURN", systems.recovery.fauna, "1.2.21.52") +
        systemMeter("IRREVERSIBLE LOSS", systems.recovery.irreversible, "1.2.21.56") +
        '</div>' +
        '<div class="biome-chip-line"><small>SEASON</small><span class="biome-badge">' + esc(systems.season.look.toUpperCase()) + '</span><span class="biome-badge">SNOW ' + systems.season.snowLineM + ' M</span><span class="biome-badge">WATER ' + systems.season.waterLevel + '%</span><span class="biome-badge">FARM ' + systems.season.farmUse + '%</span><span class="biome-badge">ANIMAL ACTIVITY ' + systems.season.animalActivity + '%</span></div>' +
        '<div class="biome-actions">' +
        '<button type="button" data-command="biome-irrigate" data-value="' + esc(region.id) + '">IRRIGATE · 8G</button>' +
        '<button type="button" data-command="biome-drain" data-value="' + esc(region.id) + '">DRAIN · 8G</button>' +
        '<button type="button" data-command="biome-reforest" data-value="' + esc(region.id) + '">REFOREST · 10G · 6 WOOD</button>' +
        '<button type="button" data-command="biome-clean-water" data-value="' + esc(region.id) + '">CLEAN WATER · 10G</button>' +
        '<button type="button" data-command="biome-slash-burn" data-value="' + esc(region.id) + '">BURN & SOW · 4G</button></div>' +
        systemLedger(region);
}

function generationSection(region) {
    const generation = region.generation;
    if (!generation?.requirements?.length) return "";
    const readout = [
        ["DOMINANT BIOME", generation.label + " · " + generation.family],
        ["PATCH STRUCTURE", generation.field.patches + " patches · " + generation.field.minPatch + "–" + generation.field.maxPatch + " cells"],
        ["BOUNDARY", Math.round((1 - generation.field.straightness) * 100) + "% organic · " + (generation.field.checkerRatio * 100).toFixed(2) + "% chequer"],
        ["PLANT MIX", generation.vegetation.species.length + " species · " + generation.vegetation.variants.length + " variants seen"],
        ["HABITAT", generation.habitat.label + " · " + generation.habitat.match + "% fauna match"],
        ["LOD CONTRACT", "≥" + generation.lod.detail + "× detail · ≥" + generation.lod.simplified + "× simple · ≤" + generation.lod.maxParticles + " particles"]
    ].map(([label, value]) => '<span><small>' + label + '</small><strong>' + esc(value) + '</strong></span>').join("");
    const rows = generation.requirements.map(row =>
        '<div class="biome-system-row biome-generation-row" data-biome-generation-requirement="' + esc(row.id) + '" data-biome-generation-value="' + esc(row.value) + '"><span><b>' + esc(row.label) + '</b><small>' + esc(row.detail) + '</small></span><strong>' + esc(row.value) + '</strong></div>').join("");
    const palette = generation.palette;
    const seasonFaces = generation.identity.seasons.map((face, index) =>
        '<span class="biome-season-swatch" data-biome-season-swatch="' + esc(face.id) + '" data-biome-season-index="' + index + '" style="--season-base:' + esc(face.base) + ';--season-accent:' + esc(face.accent) + '"><i></i><small>' + esc(face.label.toUpperCase()) + '</small><b>' + esc(face.note) + '</b></span>').join("");
    const plantChips = generation.vegetation.speciesIds.slice(0, 8).map(id => {
        const plant = BIOME_PLANTS[id];
        if (!plant) return "";
        return '<span class="biome-plant-chip" data-biome-plant-chip="' + esc(id) + '" style="--plant-color:' + esc(plant.color) + '"><i></i>' + esc(plant.label) + ' <small>' + plant.variants.length + ' var · ' + esc(plant.form) + '</small></span>';
    }).join("");
    return '<div class="command-section-title">BIOME GENERATION · 1.2.22</div>' +
        '<div class="biome-chip-line" data-biome-generation="catalog"><small>IDENTITY</small>' +
        '<span class="biome-badge" data-biome-generation-id="' + esc(generation.biomeId) + '">' + esc(generation.label.toUpperCase()) + '</span>' +
        '<span class="biome-badge">' + esc(palette.base.toUpperCase()) + ' / ' + esc(palette.accent.toUpperCase()) + ' / ' + esc(palette.water.toUpperCase()) + '</span>' +
        '<span class="biome-badge">' + esc(generation.identity.texture.toUpperCase()) + '</span>' +
        '<span class="biome-badge">' + esc(generation.identity.atmosphere.toUpperCase()) + '</span>' +
        '<span class="biome-badge">LANDMARK · ' + esc(generation.identity.landmark.label.toUpperCase()) + '</span></div>' +
        '<div class="biome-season-strip" data-biome-season-strip="' + esc(generation.biomeId) + '">' + seasonFaces + '</div>' +
        '<div class="biome-chip-line" data-biome-plant-palette><small>PLANT PALETTE</small>' + plantChips + '</div>' +
        '<div class="biome-system-readout" data-biome-generation-readout> ' + readout + '</div>' +
        '<details class="biome-system-ledger"><summary>FULL GENERATION LEDGER · 54 PARAMETERS</summary><div class="biome-system-grid">' + rows + '</div></details>';
}

// A closed region card does not need its body in the DOM: thirty-six bodies
// made every yearly action rebuild more than three hundred kilobytes and six
// thousand nodes even though the player can read one region at a time. Keep the
// summaries mounted and fill a body from the current snapshot on first open.
let openBiomeRegions = new Set();
let biomePanelFresh = true;
let biomeRegionsById = new Map();
let biomeRegionTracking = false;

function regionBody(region) {
    const resourceRows = region.resources.filter(row => row.discovered).map(row => resourceRow(region, row)).join("");
    const faunaRows = region.fauna.filter(row => row.discovered).map(row => faunaRow(region, row)).join("");
    const rareCount = region.resources.filter(row => row.discovered && row.rare).length;
    const policyButtons = Object.values(BIOME_POLICIES).map(policy =>
        '<button type="button" class="biome-choice' + (region.policy === policy.id ? " is-current" : "") + '" data-command="biome-policy" data-value="' + esc(region.id) + '" data-biome-policy="' + esc(policy.id) + '"><strong>' + esc(policy.short) + '</strong><small>' + esc(policy.label) + '</small></button>'
    ).join("");
    const craftRows = (region.recipes || []).map(recipe => {
        const inputText = recipe.inputs.map(input => input.amount + ' ' + input.label).join(' · ');
        const missing = recipe.missing.length ? '<small class="is-low">Missing: ' + recipe.missing.map(value => esc(value)).join(', ') + '</small>' : '';
        return '<div class="biome-resource-row biome-craft-row">' +
            '<div class="biome-resource-name"><strong>' + esc(recipe.label) + '</strong><small>' + esc(inputText) + ' → ' + esc(recipe.label) + (recipe.focusMatch ? ' · FOCUS' : '') + '</small>' + missing + '</div>' +
            '<div class="biome-store">' + (recipe.stored > 0 ? number(recipe.stored) + ' stored' : '') + '</div>' +
            '<div class="biome-row-actions"><button type="button" data-command="biome-craft" data-value="' + esc(region.id) + '" data-biome-recipe="' + esc(recipe.id) + '"' + (recipe.available ? '' : ' disabled') + '>CRAFT · ' + number(recipe.cost) + 'G</button>' +
            (recipe.stored > 0 ? '<button type="button" data-command="biome-sell-craft" data-value="' + esc(region.id) + '" data-biome-recipe="' + esc(recipe.id) + '">SELL · ' + number(recipe.stored) + '</button>' : '') +
            '</div></div>';
    }).join('');
    const focusButtons = Object.entries(BIOME_FOCUSES).map(([id, focus]) =>
        '<button type="button" class="biome-choice' + (region.focus === id ? " is-current" : "") + '" data-command="biome-focus" data-value="' + esc(region.id) + '" data-biome-focus="' + esc(id) + '"><strong>' + esc(focus.label.toUpperCase()) + '</strong><small>' + esc(focus.description) + '</small></button>'
    ).join("");
    return (
        '<div class="biome-region-summary"><span><small>PRODUCTION</small><strong>' + esc(region.productionLabel) + '</strong></span><span><small>SPECIALISATION</small><strong>' + esc(region.focusLabel) + '</strong></span><span><small>POLICY</small><strong>' + esc(region.policyLabel) + '</strong></span><span><small>PRODUCTION COST</small><strong>×' + region.economy.productionCost.toFixed(2) + '</strong></span><span><small>SUPPLY BONUS</small><strong>+' + region.economy.supplyBonus + '</strong></span><span><small>IMPORT COVERAGE</small><strong>' + (region.economy.importCoverage.length ? region.economy.importCoverage.join(", ").toUpperCase() : "NONE") + '</strong></span></div>' +
        meter("VEGETATION", region.vegetation) + meter("SOIL HEALTH", region.soilHealth) + meter("FRESH WATER", region.water) +
        (region.discovered ? systemsSection(region) + generationSection(region) : '') +
        '<div class="biome-chip-line"><small>LOCAL CRAFTS</small>' + region.crafts.map(craft => '<span class="biome-badge">' + esc(String(craft).toUpperCase()) + '</span>').join("") + '</div>' +
        '<div class="command-section-title">LOCAL CRAFT RECIPES</div><div class="biome-table">' + (craftRows || '<p class="command-note">No local recipe is available in this region.</p>') + '</div>' +
        '<p class="command-note">' + esc(region.policyDescription) + ' ' + esc(region.focusDescription) + '</p>' +
        '<div class="biome-chip-line"><small>LANDSCAPE</small><span class="biome-badge">DISEASE ' + region.economy.diseasePressure + '%</span><span class="biome-badge">CLEAR-CUT ' + region.economy.clearCut + '%</span><span class="biome-badge">EROSION ' + region.economy.erosion + '%</span><span class="biome-badge">CARAVAN ' + region.economy.caravanImports + '</span><span class="biome-badge">' + (region.protectedArea ? 'PROTECTED HABITAT' : 'OPEN TO HARVEST') + '</span></div>' +
        '<div class="biome-actions"><button type="button" data-command="biome-restore" data-value="' + esc(region.id) + '">RESTORE HABITAT · 12G / 8 WOOD</button><button type="button" data-command="biome-protect" data-value="' + esc(region.id) + '" data-biome-protected="' + (region.protectedArea ? '0' : '1') + '">' + (region.protectedArea ? 'LIFT PROTECTION' : 'PROTECT HABITAT') + '</button>' + (region.surveyLevel < 2 ? '<button type="button" data-command="biome-survey" data-value="' + esc(region.id) + '">' + (region.surveyLevel > 0 ? 'SURVEY RARE SITES' : 'SURVEY REGION') + ' · 10G</button>' : '<span class="biome-badge">FULLY SURVEYED</span>') + '</div>' +
        '<div class="command-section-title">LAND-USE POLICY</div><div class="biome-choice-grid">' + policyButtons + '</div>' +
        '<div class="command-section-title">PRODUCTION FOCUS</div><div class="biome-choice-grid">' + focusButtons + '</div>' +
        '<div class="command-section-title">KNOWN RESOURCES · ' + region.resources.filter(row => row.discovered).length + '</div><div class="biome-table">' + (resourceRows || '<p class="command-note">No resource has been recorded here. Survey the region to reveal its wealth.</p>') + '</div>' +
        '<div class="command-section-title">WILDLIFE · ' + region.fauna.filter(row => row.discovered).length + '</div><div class="biome-table">' + (faunaRows || '<p class="command-note">No species has been recorded here yet.</p>') + '</div>' +
        '<p class="command-note">Rare deposits remain hidden until a survey. Extraction raises pressure and can exhaust a stock; non-renewable minerals never return. Hunting and logging change vegetation, soil and the predator–prey balance in later years.</p>'
    );
}

function regionSummary(region) {
    const rareCount = region.resources.filter(row => row.discovered && row.rare).length;
    return '<span class="biome-region-mark" style="background:' + esc(region.color) + '"></span>'
        + '<span class="biome-region-title"><strong>' + esc(region.name) + '</strong><small>' + esc(region.biomeLabel) + ' · quality ' + region.quality + '/100'
        + (region.engineered ? " · engineered wetland" : "") + (region.protectedArea ? " · PROTECTED" : "") + '</small></span>'
        + '<span class="biome-region-stats"><b>' + region.economy.health + '</b><small>ECOLOGY</small></span>'
        + '<span class="biome-region-stats"><b>' + rareCount + '</b><small>RARE</small></span>'
        + '<span class="biome-region-stats"><b>' + region.economy.importDependency + '%</b><small>IMPORTS</small></span>';
}

function regionCard(region, index) {
    const isOpen = biomePanelFresh ? index === 0 : openBiomeRegions.has(region.id);
    return '<details class="biome-region" data-biome-region="' + esc(region.id) + '"' + (isOpen ? ' open data-biome-body-ready="1"' : '') + '>' +
        '<summary>' + regionSummary(region) + '</summary>' +
        '<div class="biome-region-body"' + (isOpen ? ' data-biome-body-ready="1"' : '') + '>' + (isOpen ? regionBody(region) : '') +
        '</div></details>';
}

function hydrateBiomeRegion(card) {
    if (!card || card.dataset.biomeBodyReady === "1") return false;
    const region = biomeRegionsById.get(card.dataset.biomeRegion);
    const body = card.querySelector(".biome-region-body");
    if (!region || !body) return false;
    body.innerHTML = regionBody(region);
    card.dataset.biomeBodyReady = "1";
    body.dataset.biomeBodyReady = "1";
    return true;
}

function trackBiomeRegions() {
    if (biomeRegionTracking || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    biomeRegionTracking = true;
    // Capture fills the body before the browser toggles the card open, so a
    // reader never sees an empty frame; toggle covers keyboard and scripted opens.
    document.addEventListener("click", event => {
        const summary = event.target?.closest?.("[data-biome-region] > summary");
        if (summary) hydrateBiomeRegion(summary.parentElement);
    }, true);
    document.addEventListener("toggle", event => {
        const card = event.target;
        if (card?.matches?.("[data-biome-region]") && card.open) hydrateBiomeRegion(card);
    }, true);
}

function historyEntry(entry) {
    return '<article class="command-history"><strong>YEAR ' + number(entry.year) + ' · ' + esc(String(entry.kind || "note").toUpperCase()) + '</strong><p>' + esc(entry.text) + '</p></article>';
}

function frontierMarketChips() {
    const frontier = getBiomeFrontierSupply();
    return BIOME_MARKET_CATEGORIES.map(category => {
        const row = frontier.categories?.[category];
        if (!row?.known) return '<span class="biome-badge">' + category.toUpperCase() + ' · UNCHARTED</span>';
        const effect = Math.round((Number(row.priceFactor || 1) - 1) * 100);
        return '<span class="biome-badge' + (effect > 0 ? ' is-rare' : '') + '">' + category.toUpperCase() + ' '
            + Math.round(Number(row.cover || 0) * 100) + '% STOCK · ' + (effect > 0 ? '+' : '') + effect + '% QUOTE</span>';
    }).join("");
}

function panelHeader(atlas, season) {
    const regions = atlas.regions.slice().sort((a, b) => a.index - b.index);
    const importList = atlas.imports.length ? atlas.imports.map(value => '<span class="biome-badge is-danger">' + esc(value.toUpperCase()) + '</span>').join("") : '<span class="biome-badge">SELF-SUFFICIENT</span>';
    const exportList = atlas.exports.length ? atlas.exports.slice(0, 10).map(value => '<span class="biome-badge is-rare">' + esc(value.toUpperCase()) + '</span>').join("") : '<span class="command-note">No export good is known yet.</span>';
    const frontierList = frontierMarketChips();
    const specialisations = atlas.specialisations.length ? atlas.specialisations.map(value => '<span class="biome-badge">' + esc(value.toUpperCase()) + '</span>').join("") : '<span class="command-note">No regional specialisation has emerged.</span>';
    const stats = atlas.stats || {};
    const systemRegions = regions.filter(region => region.systems);
    const systemZones = new Set(systemRegions.map(region => region.systems.zone));
    const systemSoils = new Set(systemRegions.map(region => region.systems.soil.id));
    const systemVariants = new Set(systemRegions.map(region => region.systems.variant));
    const waterStressed = systemRegions.filter(region => region.systems.water.scarcity >= 55).length;
    const legacyScarred = systemRegions.filter(region => region.systems.recovery.irreversible >= 40).length;
    const regenerating = systemRegions.filter(region => region.systems.recovery.vegetation >= 50 && (region.clearCut > 0.08 || region.systems.legacy > 0.12)).length;
    return intro("THE LIVING LAND", "Biome resources & wildlife", "Every discovered region has its own soil, climate, timber, minerals, plants and animal populations. Production, hunting, rare deposits and ecological recovery are simulated together; the map overlay draws the same saved atlas.") +
        '<div class="command-summary"><div><small>REGIONS SURVEYED</small><strong>' + atlas.surveyed + ' / ' + atlas.total + '</strong></div><div><small>RARE SITES KNOWN</small><strong>' + atlas.rareKnown + '</strong></div><div><small>SPECIES RECORDED</small><strong>' + atlas.speciesKnown + '</strong></div><div><small>RARE SPECIES</small><strong>' + atlas.rareSpecies + '</strong></div><div><small>STORED GOODS</small><strong>' + number(atlas.stores) + '</strong></div><div><small>ECOLOGICAL HEALTH</small><strong>' + atlas.health + ' / 100</strong></div></div>' +
        '<div class="biome-season"><span class="command-ribbon">' + esc(season.toUpperCase()) + ' SURVEY · YEAR ' + number(state.year) + '</span><p>Seasonal resources are marked in season or dormant. Annual regeneration, breeding, migration, predation, pollination and erosion settle at the year boundary; player actions affect the following year.</p></div>' +
        '<div class="command-section-title">BIOME SYSTEMS · 1.2.21</div><div class="command-summary biome-system-summary"><div><small>CLIMATE ZONES</small><strong>' + systemZones.size + ' / 8</strong></div><div><small>SOIL TYPES</small><strong>' + systemSoils.size + ' / 14</strong></div><div><small>LOCAL VARIANTS</small><strong>' + systemVariants.size + '</strong></div><div><small>WATER-STRESSED</small><strong>' + waterStressed + '</strong></div><div><small>IRREVERSIBLE SCARS</small><strong>' + legacyScarred + '</strong></div><div><small>REGENERATING</small><strong>' + regenerating + '</strong></div></div>' +
        '<div class="command-section-title">REGIONAL ECONOMY</div><div class="biome-economy-grid"><div><small>PRODUCTION COST</small><strong>×' + Number(atlas.productionCost || 1).toFixed(2) + '</strong><span>Average of surveyed policies</span></div><div><small>TRADE REVENUE</small><strong>' + number(atlas.trade?.gold || 0) + ' G</strong><span>Goods actually sold</span></div><div><small>IMPORT DEPENDENCE</small><strong>' + (100 - Number(atlas.supplySecurity || 0)) + '%</strong><span>Core categories not found locally</span></div><div><small>POTENTIAL OUTPUT</small><strong>' + number(stats.potentialYield || 0) + '</strong><span>Raw goods available per year</span></div><div><small>CARAVAN SPEND</small><strong>' + number(atlas.trade?.caravanSpend || 0) + ' G</strong><span>Import substitution paid for</span></div></div>' +
        '<div class="biome-chip-line"><small>IMPORTED RAW MATERIALS</small>' + importList + '</div><div class="biome-chip-line"><small>REGIONAL EXPORTS</small>' + exportList + '</div><div class="biome-chip-line"><small>SPECIALISATIONS</small>' + specialisations + '</div>' +
        '<div class="biome-chip-line" data-biome-market><small>FRONTIER MARKET</small>' + frontierList + '</div>' +
        '<p class="command-note">The Regional Exchange reads these surveyed stocks on its next 90-day quote. Harvesting lowers stock and raises the quote; protection, fallow years and annual regrowth ease it. Stored frontier goods sell at the current market quote.</p>';
}

function panelHistory(atlas) {
    return '<div class="command-section-title">ECOLOGICAL RECORD</div><div class="command-history-list">' + ((atlas.history || []).map(historyEntry).join("") || '<p class="command-note">No ecological event has been recorded yet.</p>') + '</div>';
}

function captureOpenBiomeRegions(panel) {
    // Read the live deck before its nodes are replaced. A staged part runs after
    // replacement, so the open-card state has to be captured in the click task.
    const liveRegions = typeof document === "undefined" ? []
        : Array.from((panel || document).querySelectorAll("#command-panel-content [data-biome-region]"));
    return liveRegions.length
        ? { fresh: false, ids: new Set(liveRegions.filter(node => node.open).map(node => node.dataset.biomeRegion)) }
        : { fresh: true, ids: new Set() };
}

function prepareBiomePanel(captured = captureOpenBiomeRegions()) {
    const atlas = getBiomeEconomySnapshot();
    return finalizeBiomePanel(atlas, captured);
}

function finalizeBiomePanel(atlas, captured) {
    if (!atlas.available) return null;
    // The captured panel still names exactly which bodies belong inline. A
    // freshly opened tab (no live cards) starts with its first region open.
    trackBiomeRegions();
    biomePanelFresh = captured.fresh;
    openBiomeRegions = new Set(captured.ids);
    const season = seasonNames[state.seasonIndex] || "Spring";
    const regions = atlas.regions.slice().sort((a, b) => a.index - b.index);
    biomeRegionsById = new Map(regions.map(region => [region.id, region]));
    return { atlas, season, regions };
}

// A realm in its founding moment has no atlas yet, but the panel used to tell
// that player to start or load a realm, which reads as a broken panel. Say what
// is actually true in either state: the atlas comes with the realm map.
const BIOME_ATLAS_PENDING_NOTE = '<p class="command-note">No biome atlas yet. It is drawn with the realm map when a realm is founded or loaded.</p>';

export function renderBiomePanel() {
    const prepared = prepareBiomePanel();
    if (!prepared) {
        return intro("THE LIVING LAND", "Biome atlas", "The atlas is generated with the realm. It appears as soon as the realm has its first map, and then it records its resources and wildlife.") +
            BIOME_ATLAS_PENDING_NOTE;
    }
    const { atlas, season, regions } = prepared;
    return '<div data-biome-header>' + panelHeader(atlas, season) + '</div>' +
        '<div data-biome-frontier-slot>' + biomeFrontierBlock() + '</div>' +
        '<div class="command-section-title">DISCOVERED REGIONS · ' + regions.length + '</div><div class="biome-region-list">' + (regions.map(regionCard).join("") || '<p class="command-note">No region has been explored yet. Send expeditions or reveal the map to discover the first biome.</p>') + '</div>' +
        '<div data-biome-history>' + panelHistory(atlas) + '</div>' +
        '<p class="command-note">The atlas is bounded to 36 regions and is saved with the realm. Rare deposits are not shown until explored and surveyed; every stock, population and policy survives a save and reload.</p>';
}

// The same atlas is also exposed as bounded producers for the staged panel
// hydrator. Closed region cards stay as summaries; their bodies and the
// frontier register hydrate from the same caches the in-place refresh uses.
export function renderBiomePanelParts(panel) {
    // The region snapshots and the frontier register are the two heaviest
    // readers in this panel. Building either in the click task measured
    // 200-330 ms at 4x CPU on a mature realm, so each region snapshot and
    // each open frontier body now runs as its own bounded producer. Open
    // cards are captured before the hydrator replaces the old deck.
    const captured = captureOpenBiomeRegions(panel);
    const late = { prepared: undefined, frontier: null, frontierSummary: null };
    const stream = createBiomeEconomySnapshotStream();
    const frontierSummaryStream = createPreparedBiomeFrontierSummary();
    const prepared = () => {
        if (late.prepared === undefined) {
            for (let index = 0; index < stream.count; index++) stream.step(index);
            late.prepared = finalizeBiomePanel(stream.result(), captured);
        }
        return late.prepared;
    };
    const frontierParts = () => {
        if (!late.frontier) {
            late.frontier = renderBiomeFrontierParts(late.frontierSummary);
            late.frontier[0] = { into: ".biome-frontier-slot", html: late.frontier[0], atomic: true };
        }
        return late.frontier;
    };
    const note = '<p class="command-note">The atlas is bounded to 36 regions and is saved with the realm. Rare deposits are not shown until explored and surveyed; every stock, population and policy survives a save and reload.</p>';
    return [
        ...Array.from({ length: stream.count }, (_, index) => () => {
            stream.step(index);
            return "";
        }),
        ...Array.from({ length: stream.assembleCount }, (_, index) => () => {
            stream.assembleStep(index);
            return "";
        }),
        () => { prepared(); return ""; },
        () => {
            const data = late.prepared;
            return data
                ? '<div data-biome-header>' + panelHeader(data.atlas, data.season) + '</div>'
                : intro("THE LIVING LAND", "Biome atlas", "The atlas is generated with the realm. It appears as soon as the realm has its first map, and then it records its resources and wildlife.") +
                    BIOME_ATLAS_PENDING_NOTE;
        },
        ...Array.from({ length: frontierSummaryStream.count }, (_, index) => () => {
            frontierSummaryStream.step(index);
            return "";
        }),
        () => {
            if (!late.frontierSummary) late.frontierSummary = frontierSummaryStream.result();
            return "";
        },
        () => '<div data-biome-frontier-slot>',
        () => late.prepared ? { html: "", more: frontierParts() } : "",
        () => '</div>',
        () => {
            const data = late.prepared;
            return data
                ? '<div class="command-section-title">DISCOVERED REGIONS · ' + data.regions.length + '</div><div class="biome-region-list">'
                : "";
        },
        ...Array.from({ length: 36 }, (_, index) => ({
            into: ".biome-region-list",
            html: () => {
                const data = late.prepared;
                const region = data?.regions[index];
                return region ? regionCard(region, index) : "";
            },
            atomic: true,
            card: true
        })),
        () => {
            const data = late.prepared;
            return data ? '</div><div data-biome-history>' + panelHistory(data.atlas) + '</div>' : "";
        },
        () => late.prepared ? note : ""
    ];
}

// A yearly atlas action changes one region and a handful of aggregate numbers.
// Rebuilding all thirty-six summaries, the frontier register and the scroll
// state on the click task froze the UI on a throttled phone, so refresh the
// same builders in place. The frontier register does not read the atlas
// economy, so it keeps its DOM (and any open card) untouched.
export function refreshBiomePanel(command, regionId) {
    if (typeof document === "undefined") return false;
    const panel = document.getElementById("command-panel-content");
    if (!panel) return false;
    const isAtlas = typeof command === "string" && command.startsWith("biome-");
    const isFrontier = typeof command === "string" && command.startsWith("frontier-");
    if (!isAtlas && !isFrontier) return false;
    const started = performance.now();
    // A frontier action never reads the atlas economy: its own register and
    // the market quote are the only changing pieces.
    if (isFrontier) {
        const market = panel.querySelector("[data-biome-market]");
        if (!market || !refreshBiomeFrontierBlock(regionId)) return false;
        market.innerHTML = '<small>FRONTIER MARKET</small>' + frontierMarketChips();
        window.__panelTiming = { panel: "biome", renderMs: Math.round((performance.now() - started) * 10) / 10, refresh: true };
        return true;
    }
    const header = panel.querySelector("[data-biome-header]");
    const history = panel.querySelector("[data-biome-history]");
    const list = panel.querySelector(".biome-region-list");
    if (!header || !history || !list) return false;
    const atlas = getBiomeEconomySnapshot();
    if (!atlas.available) return false;
    const regions = atlas.regions.slice().sort((a, b) => a.index - b.index);
    const cards = Array.from(list.querySelectorAll("[data-biome-region]"));
    if (!regions.length || cards.length !== regions.length) return false;
    const byId = new Map(regions.map(region => [region.id, region]));
    for (const card of cards) if (!byId.has(card.dataset.biomeRegion)) return false;
    const season = seasonNames[state.seasonIndex] || "Spring";
    const changed = regionId ? byId.get(regionId) : null;
    biomeRegionsById = byId;
    header.innerHTML = panelHeader(atlas, season);
    for (const card of cards) {
        const region = byId.get(card.dataset.biomeRegion);
        // Every atlas action names its region; only that card and the open
        // body can differ, so leave the other thirty-five summaries alone.
        if (changed && region.id !== changed.id) continue;
        const summary = card.querySelector("summary");
        if (summary) summary.innerHTML = regionSummary(region);
        if (!card.open) continue;
        const body = card.querySelector(".biome-region-body");
        if (!body) continue;
        const ledgers = Array.from(body.querySelectorAll("details")).map(node => node.open);
        body.innerHTML = regionBody(region);
        Array.from(body.querySelectorAll("details")).forEach((node, index) => {
            if (ledgers[index]) node.open = true;
        });
        card.dataset.biomeBodyReady = "1";
        body.dataset.biomeBodyReady = "1";
    }
    history.innerHTML = panelHistory(atlas);
    window.__panelTiming = { panel: "biome", renderMs: Math.round((performance.now() - started) * 10) / 10, refresh: true };
    return true;
}
