// Explore tab: the wild places beyond the settlement and the one party
// currently travelling there. All numbers come from the expedition snapshot;
// this module never advances travel or pays loot itself.
import { state } from "../core/state.js";
import { FRONTIER_LIMIT, frontierEnabled } from "../world/frontier.js";
import { getExpeditionSnapshot } from "../systems/expeditions.js";
import { explorationSectionParts } from "./exploration-panel.js";
import { getSpecialBiomeSnapshot } from "../systems/special-biome-state.js";
import { getTransitionSurvey, transitionAt, transitionGameplayFor } from "../world/transition-biomes.js";
import {
    getVegetationDensitySurvey, vegetationDensityAt, vegetationStructureFacets,
    VEGETATION_DENSITY_BANDS, VEGETATION_DENSITY_VERSION,
    VEGETATION_REQUIREMENTS, VEGETATION_STRUCTURE_FACETS
} from "../world/vegetation-density.js";
// Keep the shared survey available to the spec consumer and stepper refresh.
// The staged path below advances the same scan in bounded slices.
export { getVegetationDensitySurvey };
import { TREE_STUMP_LIFE_YEARS, TREE_VEGETATION_REQUIREMENTS } from "../world/tree-vegetation.js";
import { createTreeVegetationSurveySteps, groveSpecimens, treeVegetationSurvey } from "../systems/tree-vegetation.js";
import { GEOLOGY_GOODS, GEOLOGY_LIMITS, GEOLOGY_MINERALS, GEOLOGY_REQUIREMENTS } from "../world/geology.js";
import {
    geologyCompendium, geologyIndustryEffects, geologyQuestProgress,
    geologyRegionNeighboursAt, geologySurveyAt, geologyTradeOffersAt,
} from "../systems/geology.js";

const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));
const number = value => String(Math.floor(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const danger = value => "◆".repeat(Math.max(1, Math.min(3, Number(value) || 1)));
const tierLabel = tier => ({
    triumph: "TRIUMPH",
    success: "SUCCESS",
    costly: "COSTLY",
    disaster: "DISASTER"
}[tier] || "RETURN");

function intro(kicker, title, text) {
    return '<div class="command-panel-intro"><span>' + esc(kicker) + '</span><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p></div>';
}

function activeCard(active) {
    if (!active) {
        return '<div class="expedition-active expedition-active--idle"><span class="expedition-kicker">NO PARTY ON THE ROAD</span><h4>The wilds are waiting.</h4><p>Choose a landmark, a named leader and a supply level below. A party can only be away once at a time, and every journey costs food and gold before it leaves.</p></div>';
    }
    const outcome = active.outcome
        ? '<p class="expedition-active__outcome"><strong>' + esc(active.outcome.title.toUpperCase()) + '</strong> · returning with the party\'s report.</p>'
        : '<p class="expedition-active__outcome">The party is still outbound. A royal expedition resolves at the landmark, not in the settlement.</p>';
    return '<article class="expedition-active" data-expedition-active="' + esc(active.id) + '"><div class="expedition-active__head"><div><span class="expedition-kicker">ROYAL EXPEDITION · ' + esc(active.phase === "returning" ? "RETURNING" : "OUTBOUND") + '</span><h4>' + esc(active.siteGlyph) + ' ' + esc(active.siteName) + '</h4><p>' + esc(active.leaderName) + ' · ' + esc(active.supplyLabel) + ' · ' + esc(active.siteRegion) + '</p></div><strong class="expedition-active__days">' + number(active.remainingDays) + '<small>DAYS LEFT</small></strong></div><div class="expedition-progress" role="img" aria-label="Expedition progress ' + Math.round(active.progress) + ' percent"><span><i style="width:' + Math.max(0, Math.min(100, active.progress)).toFixed(1) + '%"></i></span><strong>' + Math.round(active.progress) + '%</strong></div>' + outcome + '</article>';
}

function siteCard(site, active, hasLeader) {
    const disabled = Boolean(active);
    const stage = Number(site.chainStage) || 0;
    const followUp = stage === 2 && Boolean(site.claim);
    const label = followUp ? "SURVEY FOLLOW-UP" : site.cleared ? "SURVEY AGAIN" : "SEND THE PARTY";
    const stateClass = site.cleared ? " is-cleared" : site.known ? " is-known" : " is-uncharted";
    const chainBadge = stage > 0
        ? '<div class="expedition-site__chain" data-chain-stage="' + stage + '" data-site-claim="' + esc(site.claim || "") + '"><span>FOLLOW-UP · ' + esc(site.chainLabel || "RUMOUR") + '</span>'
            + (site.claimLabel ? '<strong>' + esc(site.claimLabel) + '</strong>' : '')
            + (site.chainTitle && site.known ? '<small>' + esc(site.chainTitle) + '</small>' : '')
            + '</div>'
        : "";
    const notes = Array.isArray(site.notes) ? site.notes.slice(0, 2) : [];
    const notesMarkup = site.known && notes.length
        ? '<div class="expedition-site__notes">' + notes.map(note => '<p>' + esc(note) + '</p>').join("") + '</div>'
        : "";
    const noteText = followUp
        ? (site.claimLabel
            ? "A royal field order waits: " + site.claimLabel + ". A successful follow-up closes this chain and improves the recovered cache."
            : "A sealed royal order waits here. The first party to arrive will learn which field task the crown has set.")
        : site.cleared
            ? "The principal find is already recorded. A second visit can still map the approaches and recover a smaller cache."
            : site.known
                ? "Tracks and old reports agree on this place. The party can be sent to recover what remains."
                : "Only a direction and a rumour. The first party to arrive will put the landmark on the royal map.";
    return '<article class="expedition-site' + stateClass + (followUp ? " has-follow-up" : "") + '" data-expedition-site="' + esc(site.id) + '" data-chain-stage="' + stage + '" data-site-claim="' + esc(site.claim || "") + '"><div class="expedition-site__head"><span class="expedition-glyph" aria-hidden="true">' + esc(site.glyph) + '</span><div><span class="expedition-kicker">' + esc(site.region) + ' · ' + esc(site.known ? site.typeLabel : "UNCHARTED") + '</span><h4>' + esc(site.name) + '</h4></div><span class="expedition-danger" aria-label="Danger ' + site.danger + ' of 3">' + danger(site.danger) + '</span></div><div class="expedition-site__meta"><span>DISTANCE<b>' + number(site.distance) + ' TILES</b></span><span>DANGER<b>' + site.danger + ' / 3</b></span><span>STATUS<b>' + esc(site.cleared ? "SURVEYED" : site.known ? "RUMOURED" : "UNCHARTED") + '</b></span></div>' + chainBadge + '<p class="expedition-site__note">' + esc(noteText) + '</p>' + notesMarkup + '<button type="button" class="expedition-launch" data-command="expedition-start" data-value="' + esc(site.id) + '"' + (disabled ? " disabled" : "") + '>' + label + (active ? " · PARTY AWAY" : !hasLeader ? " · CHOOSE A LEADER" : "") + '</button></article>';
}

function rareGoodCard(good) {
    const count = Number(good.count) || 0;
    return '<article class="special-good' + (count ? " is-owned" : "") + '"><span class="special-good__glyph" aria-hidden="true">' + esc(good.glyph) + '</span><div><strong>' + esc(good.label) + '</strong><small>' + esc(good.where) + ' · ' + good.value + ' gold each</small></div><b>' + number(count) + '</b><button type="button" class="special-good__sell" data-command="special-good-sell" data-value="' + esc(good.id) + '"' + (count < 1 ? " disabled" : "") + '>SELL 1</button></article>';
}

function specialBiomeCard(region) {
    const canAttune = region.discovered && !region.attuned && region.rareGood.count >= region.attuneCost && (region.family !== "blighted-land" || region.cleansed);
    const canCleanse = region.family === "blighted-land" && region.discovered && !region.cleansed;
    const attuneLabel = region.attuned ? "ATTUNED" : (region.rareGood.count < region.attuneCost ? "NEED " + region.attuneCost + " " + region.rareGood.label.toUpperCase() : "ATTUNE · " + region.attuneCost + " " + region.rareGood.label.toUpperCase());
    const featureList = region.features.slice(0, 3).map(feature => feature.label).join(" · ");
    return '<article class="special-biome-card" data-special-biome="' + esc(region.id) + '" style="--biome-accent:' + esc(region.accent) + ';--biome-glow:' + esc(region.glow) + '"><div class="special-biome-card__head"><span class="special-biome-glyph" aria-hidden="true">' + esc(region.glyph) + '</span><div><span class="special-biome-kicker">' + esc(region.familyKicker) + ' · ' + esc(region.variantLabel) + '</span><h4>' + esc(region.name) + '</h4><p>' + esc(region.climate) + ' · ' + number(region.distance) + ' TILES FROM THE HEART · ' + esc(region.resourceLabel) + '</p></div><span class="special-biome-status">' + (region.attuned ? "ATTUNED" : region.cleansed ? "CLEANSED" : "CHARTED") + '</span></div><p class="special-biome-card__lore">' + esc(region.boon) + '</p><div class="special-biome-card__meta"><span>YIELD<b>' + (region.richness * (region.attuned ? 2 : 1)).toFixed(0) + ' / YEAR</b></span><span>FAMILY<b>' + esc(region.familyLabel) + '</b></span><span>ATLAS<b>' + esc(region.features.length + " FEATURES") + '</b></span></div>' + (featureList ? '<p class="special-biome-card__features">' + esc(featureList) + '</p>' : '') + '<div class="special-biome-card__actions"><button type="button" class="special-biome-action" data-command="special-biome-attune" data-value="' + esc(region.id) + '"' + (canAttune ? "" : " disabled") + '>' + esc(attuneLabel) + '</button>' + (canCleanse ? '<button type="button" class="special-biome-action special-biome-action--cleanse" data-command="special-biome-cleanse" data-value="' + esc(region.id) + '">CLEANSE · 3 RESIN + 12 GOLD</button>' : '') + '</div>' + (region.family === "blighted-land" && !region.cleansed ? '<p class="special-biome-warning">BLIGHT PRESSURE ' + region.spread + ' / 6 · ' + esc(region.hazard) + '</p>' : '') + '</article>';
}

const signed = (value, digits = 2) => (Number(value) >= 0 ? "+" : "") + Number(value).toFixed(digits);
const percent = value => signed(Number(value) * 100, 1) + "%";

function couplingInfluenceCard(snapshot) {
    const influence = snapshot.influence;
    const rows = [
        ["DIPLOMACY", signed(influence.diplomacy.relationDrift) + " relation / year", "Guilds " + signed(influence.diplomacy.guilds) + " · clergy " + signed(influence.diplomacy.clergy) + " · rare trade " + signed(influence.diplomacy.tradeValue)],
        ["WARFARE", "Defence +" + percent(influence.military.defenderPower - 1) + " · cover " + percent(influence.military.defenderCover), "Enemy attrition " + signed(influence.military.enemyAttrition, 1) + " · wounds prevented " + percent(influence.military.casualtyReduction)],
        ["CITY", "Harvest " + percent(influence.city.harvest) + " · production " + percent(influence.city.production), "Morale " + signed(influence.city.morale) + " / year · growth slots +" + influence.city.growthSlots],
        ["RPG / QUESTS", snapshot.quests.active + " active · " + influence.rites + " rites completed", "Omen bias " + signed(influence.quest.omenBias) + " · discoveries open survey and rite decisions"],
        ["ADMINISTRATION", "Blight unrest +" + percent(influence.administration.unrest) + " · legitimacy " + signed(influence.administration.legitimacy), "Blight pressure " + influence.blightPressure + " · " + influence.nearBlight + " near the heart"]
    ];
    return '<div class="special-couplings"><div class="special-couplings__head"><div><span class="special-biome-kicker">LIVING ATLAS · CROSS-SYSTEM COUPLINGS</span><h4>One charted world, five systems</h4></div><span class="special-couplings__count">' + influence.discovered + ' REGIONS · ' + influence.attuned + ' ATTUNED</span></div><div class="special-coupling-grid">' + rows.map(row => '<article class="special-coupling"><span>' + esc(row[0]) + '</span><strong>' + esc(row[1]) + '</strong><small>' + esc(row[2]) + '</small></article>').join("") + '</div></div>';
}

function paymentAvailable(snapshot, cost = {}, rareCost = 0, regionId = null) {
    if (rareCost > 0) {
        const region = regionId ? snapshot.regions.find(entry => entry.id === regionId) : null;
        const available = region
            ? (region.rareGood?.count || 0)
            : snapshot.regions.reduce((maximum, entry) => Math.max(maximum, entry.rareGood?.count || 0), 0);
        if (available < rareCost) return false;
    }
    for (const [key, value] of Object.entries(cost || {})) {
        if ((Number(state.resources?.[key]) || 0) < Number(value)) return false;
    }
    return true;
}

function questCard(quest, snapshot) {
    if (quest.status !== "active") {
        return '<article class="special-quest is-resolved"><div><span class="special-biome-kicker">' + esc(String(quest.kind).toUpperCase()) + ' · ' + esc(quest.regionName) + '</span><strong>' + esc(quest.status === "completed" ? "RESOLVED" : "EXPIRED") + '</strong><small>Year ' + quest.resolvedYear + ' · ' + esc(quest.choice || "unanswered") + '</small></div></article>';
    }
    const choices = (quest.choices || []).map(choice => {
        const available = paymentAvailable(snapshot, choice.cost, choice.rareCost, quest.regionId);
        return '<button type="button" class="special-quest__choice" data-command="special-biome-quest" data-value="' + esc(quest.id) + '" data-choice="' + esc(choice.id) + '"' + (available ? "" : " disabled") + '><strong>' + esc(choice.label) + '</strong><small>' + esc(choice.detail) + '</small></button>';
    }).join("");
    return '<article class="special-quest" data-special-quest="' + esc(quest.id) + '"><div class="special-quest__head"><div><span class="special-biome-kicker">' + esc(String(quest.kind).toUpperCase()) + ' QUEST · ' + esc(quest.regionName) + '</span><strong>' + (quest.kind === "rite" ? "A RITE IN THE WILD" : quest.kind === "omen" ? "AN OMEN TO READ" : "A SURVEY TO FINISH") + '</strong><small>Expires year ' + quest.expiresYear + ' · discoverer’s choice has a real cost</small></div></div><div class="special-quest__choices">' + choices + '</div></article>';
}

function followUpCard(followUp, snapshot) {
    if (followUp.stage !== "open") {
        return '<article class="special-quest is-resolved"><div><span class="special-biome-kicker">' + esc(String(followUp.kind).toUpperCase()) + ' · ' + esc(followUp.regionName) + '</span><strong>' + esc(followUp.stage === "resolved" ? "CLOSED" : "LAPSED") + '</strong><small>Year ' + followUp.resolvedYear + ' · ' + esc(followUp.choice || "unanswered") + '</small></div></article>';
    }
    const choices = (followUp.choices || []).map(choice => {
        const available = paymentAvailable(snapshot, choice.cost, choice.rareCost, followUp.regionId);
        return '<button type="button" class="special-quest__choice" data-command="special-biome-quest-followup" data-value="' + esc(followUp.id) + '" data-choice="' + esc(choice.id) + '"' + (available ? "" : " disabled") + '><strong>' + esc(choice.label) + '</strong><small>' + esc(choice.detail) + '</small></button>';
    }).join("");
    return '<article class="special-quest" data-special-follow-up="' + esc(followUp.id) + '"><div class="special-quest__head"><div><span class="special-biome-kicker">FOLLOW-UP · ' + esc(String(followUp.kind).toUpperCase()) + ' · ' + esc(followUp.regionName) + '</span><strong>' + esc(followUp.title) + '</strong><small>' + esc(followUp.detail) + '</small><small>Expires year ' + followUp.expiresYear + ' · ' + esc(followUp.note) + '</small></div></div><div class="special-quest__choices">' + choices + '</div></article>';
}

function blightDecisionCard(decision, snapshot) {
    if (!decision) {
        return '<div class="special-decree is-clear"><span class="special-biome-kicker">ROYAL BLIGHT DECREE</span><strong>No decree waits at the council table.</strong><small>Blight at pressure 2 or more forces a decision with a real treasury and food cost.</small></div>';
    }
    const choices = decision.choices.map(choice => {
        const available = paymentAvailable(snapshot, choice.cost);
        return '<button type="button" class="special-decree__choice" data-command="special-blight-choice" data-value="' + esc(choice.id) + '"' + (available ? "" : " disabled") + '><strong>' + esc(choice.label) + '</strong><small>' + esc(choice.detail) + '</small></button>';
    }).join("");
    return '<article class="special-decree" data-blight-decree="' + esc(decision.id) + '"><span class="special-biome-kicker">ROYAL BLIGHT DECREE · PRESSURE ' + decision.pressure + ' / 6</span><strong>' + esc(decision.title) + '</strong><p>' + esc(decision.demand) + '</p><div class="special-decree__choices">' + choices + '</div><small class="special-decree__deadline">Expires in year ' + decision.expiresYear + '. An unanswered decree spreads the rot.</small></article>';
}

// The Explore survey is a tile cursor, not a fixed world-centre card. It is
// transient UI state: nothing is written to the save. The candidate scan is
// bounded to one coarse grid and only runs when the panel is first painted or
// when the world/year changes, never in the render or simulation loop. The
// same strided sample is now advanced in bounded slices by the staged panel;
// a synchronous caller still gets the complete list from ensureSurveyTiles().
const SURVEY_TILE_LIMIT = 8;
// Each staged slice samples one candidate tile. The original eight-tile slice
// was 24–34 ms before the shared water profile joined the terrain read; the
// same slice measured 441 ms at 4x CPU on a mature realm. The strided order and
// result are unchanged, and each profile now owns its own bounded part.
const SURVEY_SCAN_SLICE = 1;
const GEOLOGY_SURVEY_LIMIT = 4;
let surveyTiles = null;
let surveyFocus = null;
// A named grove row deliberately points at a parcel that need not be one of the
// generated transition seams. The staged geology scan must not silently snap
// that choice back to its nearest seam while the player is reading it.
let surveyFocusPinned = false;
let surveyCacheKey = "";
let surveyScan = null;
let surveyGeologyScan = null;
export function clearExpeditionSurveyCache() {
    surveyTiles = null;
    surveyFocus = null;
    surveyFocusPinned = false;
    surveyCacheKey = "";
    // Item 29 stages the ecotone scan across markup parts. A load can land
    // mid-scan, so both in-flight cursors must be dropped with the finished list.
    surveyScan = null;
    surveyGeologyScan = null;
}
export function expeditionSurveyCacheStats() {
    return {
        tiles: surveyTiles ? surveyTiles.length : 0,
        key: surveyCacheKey ? 1 : 0,
        scan: surveyScan ? 1 : 0
    };
}

function surveyWorldKey() {
    return [state.worldSeed, state.worldW, state.worldH, state.year, state.worldOptions?.climate || ""].join(":");
}

function surveyCandidateStep(W, H) {
    return Math.max(8, Math.floor(Math.min(W, H) / 22));
}

// A colossal realm has far more candidate rows than the original fixed slice
// count assumed. Size the staged slice stream from the same step the scan uses,
// so the transition card never has to finish the scan inside its own markup
// part. The extra completed slices are a cheap cached check.
function surveyScanPartCount() {
    const W = Math.max(1, Math.floor(Number(state.worldW) || 1));
    const H = Math.max(1, Math.floor(Number(state.worldH) || 1));
    const step = surveyCandidateStep(W, H);
    return Math.ceil((W / step) * (H / step) / SURVEY_SCAN_SLICE) + 1;
}

function beginSurveyScan() {
    const key = surveyWorldKey();
    if (surveyTiles && surveyCacheKey === key) return null;
    if (surveyScan && surveyCacheKey === key) return surveyScan;
    surveyTiles = null;
    surveyGeologyScan = null;
    surveyCacheKey = key;
    const W = Math.max(1, Math.floor(Number(state.worldW) || 1));
    const H = Math.max(1, Math.floor(Number(state.worldH) || 1));
    const step = surveyCandidateStep(W, H);
    const margin = Math.max(1, Math.floor(step / 2));
    surveyScan = { W, H, step, margin, x: margin, y: margin, seen: new Set(), found: [] };
    return surveyScan;
}

function finishSurveyScan(scan) {
    const { W, H, step, margin } = scan;
    const centreX = W / 2;
    const centreY = H / 2;
    scan.found.sort((a, b) => a.distance - b.distance);
    surveyTiles = scan.found.slice(0, SURVEY_TILE_LIMIT);
    if (!surveyTiles.length) {
        surveyTiles.push({ x: Math.floor(centreX), y: Math.floor(centreY), label: "No distinct ecotone", distance: 0 });
    }
    surveyScan = null;
    // The 1.4 survey needs reachable proof of its own features. Append at most
    // one bounded candidate each for a mineral deposit, an erodible terrace
    // site, a flood plain and a cave, scanned on the same coarse grid. That
    // second world walk measured almost seven seconds at 4x CPU when it ran in
    // the survey's last part, so it now owns its own one-tile-per-part stream.
    surveyGeologyScan = {
        W, H, step, margin, x: margin, y: margin, added: 0,
        wanted: { deposit: false, terrace: false, drainage: false, cave: false }
    };
    return surveyTiles;
}

function advanceSurveyGeology(limit = 1) {
    const scan = surveyGeologyScan;
    if (!scan) return true;
    const centreX = scan.W / 2;
    const centreY = scan.H / 2;
    let processed = 0;
    while (scan.y < scan.H && scan.added < GEOLOGY_SURVEY_LIMIT && processed < limit) {
        const x = scan.x;
        const y = scan.y;
        if (!surveyTiles.some(tile => tile.x === x && tile.y === y)) {
            const sample = geologySurveyAt(x, y).sample;
            let label = "";
            if (!scan.wanted.deposit && sample.deposit?.resource) { scan.wanted.deposit = true; label = "Deposit"; }
            else if (!scan.wanted.terrace && sample.actions.terrace.ok) { scan.wanted.terrace = true; label = "Terrace slope"; }
            else if (!scan.wanted.drainage && sample.actions.drainage.ok && sample.flood.floodplain) { scan.wanted.drainage = true; label = "Floodplain"; }
            else if (!scan.wanted.cave && sample.cave) { scan.wanted.cave = true; label = "Cave"; }
            if (label) {
                surveyTiles.push({
                    x, y, label: "GEOLOGY · " + label,
                    distance: Math.hypot(x + 0.5 - centreX, y + 0.5 - centreY)
                });
                scan.added++;
            }
        }
        scan.x += scan.step;
        if (scan.x >= scan.W) {
            scan.x = scan.margin;
            scan.y += scan.step;
        }
        processed++;
    }
    if (scan.y >= scan.H || scan.added >= GEOLOGY_SURVEY_LIMIT) {
        if (!surveyFocusPinned && (!surveyFocus || !surveyTiles.some(tile => tile.x === surveyFocus.x && tile.y === surveyFocus.y))) {
            surveyFocus = { x: surveyTiles[0].x, y: surveyTiles[0].y };
        }
        surveyGeologyScan = null;
        return true;
    }
    return false;
}

function advanceSurveyScan(limit = SURVEY_SCAN_SLICE) {
    const scan = beginSurveyScan();
    if (!scan) return true;
    let processed = 0;
    while (scan.y < scan.H && processed < limit) {
        const x = scan.x;
        const y = scan.y;
        const transition = transitionAt(x + 0.5, y + 0.5);
        if (transition) {
            const gameplay = transitionGameplayFor(transition);
            if (gameplay) {
                // Different tiles can share a pair and still land on the same
                // displayed chip values. Collapse those duplicates so NEXT
                // always proves a real profile change.
                const signature = [
                    transition.pair.id, transition.landscape?.id || "",
                    Math.round(gameplay.farm * 100), Math.round(gameplay.forest * 100),
                    Math.round(gameplay.forage * 100), Math.round(gameplay.settlement * 100),
                    Math.round(gameplay.movement * 100)
                ].join("|");
                if (!scan.seen.has(signature)) {
                    scan.seen.add(signature);
                    scan.found.push({
                        x, y,
                        label: transition.label + (transition.landscape ? " · " + transition.landscape.label : ""),
                        distance: Math.hypot(x + 0.5 - scan.W / 2, y + 0.5 - scan.H / 2)
                    });
                }
            }
        }
        scan.x += scan.step;
        if (scan.x >= scan.W) {
            scan.x = scan.margin;
            scan.y += scan.step;
        }
        processed++;
    }
    if (scan.y < scan.H) return false;
    finishSurveyScan(scan);
    return true;
}

function surveyGeologyPartCount() {
    const W = Math.max(1, Math.floor(Number(state.worldW) || 1));
    const H = Math.max(1, Math.floor(Number(state.worldH) || 1));
    const step = surveyCandidateStep(W, H);
    return Math.ceil((W / step) * (H / step)) + 1;
}

function ensureSurveyTiles() {
    if (surveyTiles && surveyCacheKey === surveyWorldKey() && !surveyGeologyScan) return surveyTiles;
    while (!advanceSurveyScan(Infinity)) { /* complete the coarse transition scan */ }
    while (!advanceSurveyGeology(Infinity)) { /* complete the geology proof scan */ }
    return surveyTiles;
}

export function stepTransitionSurvey(direction = 1) {
    const tiles = ensureSurveyTiles();
    if (tiles.length < 2) return false;
    const delta = Number(direction) < 0 ? -1 : 1;
    const current = Math.max(0, tiles.findIndex(tile => tile.x === surveyFocus?.x && tile.y === surveyFocus?.y));
    const next = (current + delta + tiles.length) % tiles.length;
    surveyFocus = { x: tiles[next].x, y: tiles[next].y };
    surveyFocusPinned = false;
    return true;
}

// The survey card and its fifteen-edge atlas are prepared as separate thunks:
// the tile/sample read, the summary, the survey article and the edge atlas each
// get their own bounded part. Callers that need the whole section (the stepper
// refresh) still receive one byte-identical string.
function prepareTransitionBiomeCore() {
    const tiles = ensureSurveyTiles();
    const focus = surveyFocus || tiles[0];
    const survey = getTransitionSurvey(focus.x + 0.5, focus.y + 0.5, { exact: true });
    return { tiles, focus, survey, sample: survey.sample };
}

function transitionBiomeSectionParts() {
    const data = {};
    const ready = () => data.core || (data.core = prepareTransitionBiomeCore());
    return [
        () => { ready(); return ""; },
        () => {
            if (data.prefix) return data.prefix;
            const { survey, sample } = ready();
            const requirements = sample ? sample.requirements.length : 0;
            data.prefix = '<div class="command-section-title">1.2.17 · TRANSITION BIOMES</div>' +
                '<div class="transition-summary"><div><small>MANIFEST POINTS</small><strong>' + survey.manifestCount + '</strong></div><div><small>BIOME EDGES</small><strong>' + survey.pairCount + '</strong></div><div><small>LANDSCAPE TYPES</small><strong>' + survey.landscapeCount + '</strong></div><div><small>ACTIVE ON TILE</small><strong>' + requirements + ' / 50</strong></div></div>';
            return data.prefix;
        },
        () => {
            if (data.article) return data.article;
            const { tiles, focus, survey, sample } = ready();
            const stageLabel = sample ? (sample.stageBand === 0 ? "FIRST STAGE" : sample.stageBand === 1 ? "MIDDLE STAGE" : "FAR STAGE") : "NO EDGE";
            const dynamics = sample?.dynamics?.length
                ? sample.dynamics.map(id => {
                    const labels = {
                        "climate-change": "CLIMATE DRIFT", "forest-expansion": "WOODLAND EXPANSION",
                        "steppeification": "STEPPEIFICATION", "wetland-expansion": "WETLAND EXPANSION",
                        "post-fire": "POST-FIRE", "logging-regrowth": "LOGGING REGROWTH",
                        "grazing-change": "GRAZING", "magical-spread": "MAGICAL SPREAD"
                    };
                    return '<span>' + esc(labels[id] || id) + '</span>';
                }).join("")
                : '<span>NO ACTIVE PRESSURES</span>';
            const swatch = sample ? 'rgb(' + sample.tint.join(',') + ')' : '#8f8a69';
            const soil = sample ? 'rgb(' + sample.soil.join(',') + ')' : '#8f8a69';
            const title = sample ? sample.label + (sample.landscape ? ' · ' + sample.landscape.label : '') : survey.label;
            const play = survey.gameplay;
            const signedPercent = value => (value >= 0 ? '+' : '') + Math.round(value * 100) + '%';
            const gameplay = play ? '<div class="transition-gameplay" data-transition-farm="' + Math.round(play.farm * 100) + '" data-transition-forest="' + Math.round(play.forest * 100) + '" data-transition-forage="' + Math.round(play.forage * 100) + '" data-transition-settlement="' + Math.round(play.settlement * 100) + '" data-transition-movement="' + Math.round(play.movement * 100) + '" data-transition-harvest-factor="' + (1 + play.farm).toFixed(3) + '">' +
                '<span>FARM <b>' + signedPercent(play.farm) + '</b></span><span>FOREST <b>' + signedPercent(play.forest) + '</b></span><span>FORAGE <b>' + signedPercent(play.forage) + '</b></span><span>SETTLE <b>' + Math.round(play.settlement * 100) + '%</b></span><span>MOVE <b>' + Math.round(play.movement * 100) + '%</b></span></div>' : '';
            const focusIndex = Math.max(0, tiles.findIndex(tile => tile.x === focus.x && tile.y === focus.y));
            const stepperDisabled = tiles.length < 2 ? " disabled" : "";
            const focusControls = '<div class="transition-survey__target" data-transition-x="' + focus.x + '" data-transition-y="' + focus.y + '">' +
                '<div><small>SURVEY TILE</small><strong>' + focus.x + ' · ' + focus.y + '</strong></div>' +
                '<div class="transition-survey__steppers"><button type="button" class="transition-survey__step" data-transition-survey-step="-1"' + stepperDisabled + ' aria-label="Previous ecotone tile">◀ PREV</button><span class="transition-survey__count">' + (focusIndex + 1) + ' / ' + tiles.length + '</span><button type="button" class="transition-survey__step" data-transition-survey-step="1"' + stepperDisabled + ' aria-label="Next ecotone tile">NEXT ▶</button></div></div>';
            data.article = '<article class="transition-survey" data-transition-pair="' + esc(sample?.pair.id || 'none') + '" data-transition-x="' + focus.x + '" data-transition-y="' + focus.y + '" data-transition-index="' + focusIndex + '" data-transition-total="' + tiles.length + '" style="--ecotone-tint:' + swatch + ';--ecotone-soil:' + soil + '">' +
                '<div class="transition-survey__swatches"><i style="background:' + swatch + '"></i><i style="background:' + soil + '"></i></div>' +
                '<div class="transition-survey__body"><span class="special-biome-kicker">ROYAL ECOTONE SURVEY · ' + stageLabel + '</span><h4>' + esc(title) + '</h4>' +
                '<p>' + (sample ? 'A ' + Math.round(sample.width * 100) + '-tile-wide organic seam. Tree cover ' + Math.round(sample.treeDensity * 100) + '%, grass ' + Math.round(sample.grassDensity * 100) + '%, shrubs ' + Math.round(sample.shrubDensity * 100) + '%.' : 'This tile sits inside a single stable habitat. Use NEXT to survey another seam.') + '</p>' +
                focusControls +
                gameplay +
                '<div class="transition-survey__dynamics">' + dynamics + '</div></div></article>';
            return data.article;
        },
        () => {
            if (data.atlas) return data.atlas;
            const { survey } = ready();
            const pairRows = survey.pairs.map(pair => '<div class="transition-pair-row"><span>' + esc(pair.label) + '</span><b>1.2.17.' + pair.requirement + '</b></div>').join("");
            data.atlas = '<details class="transition-atlas"><summary>THE FIFTEEN EDGES · 1.2.17.1–15</summary><div class="transition-pair-list">' + pairRows + '</div><p class="command-note">Each seam carries intermediate stages, a warped width, mixed flora, soil mottling and a dynamic response to climate, fire, logging, grazing and the rare atlas. Rendering samples the seam only on the detail lattice; it is not a per-frame map scan.</p></details>';
            return data.atlas;
        },
    ];
}

function transitionBiomeSection() {
    return joinParts(transitionBiomeSectionParts());
}

export function refreshTransitionSurvey(root = document) {
    // The steppers live inside the transition card, but the same step also
    // moves the tree sample. Refresh every section that is actually mounted and
    // report success if any of them was. Returning false just because the
    // transition card was still being staged replaced the whole deck with a
    // fresh staged render on a step click, which emptied the player's current
    // scroll position for a moment and could interrupt an in-flight join.
    let refreshed = false;
    const section = root?.querySelector?.("[data-transition-biome-section]");
    if (section) {
        section.innerHTML = transitionBiomeSection();
        refreshed = true;
    }
    const density = root?.querySelector?.("[data-vegetation-density-section]");
    if (density) {
        density.innerHTML = vegetationDensitySection();
        refreshed = true;
    }
    const trees = root?.querySelector?.("[data-tree-vegetation-section]");
    if (trees) {
        trees.innerHTML = treeVegetationSection();
        refreshed = true;
    }
    const geology = root?.querySelector?.("[data-geology-section]");
    if (geology) {
        geology.innerHTML = geologyDeckSection();
        refreshed = true;
    }
    return refreshed;
}

export function refreshVegetationDensity(root = document) {
    const section = root?.querySelector?.("[data-vegetation-density-section]");
    if (!section) return false;
    section.innerHTML = vegetationDensitySection();
    return true;
}

// The 17×17 band scan samples expensive detail profiles once per tile. The
// staged panel advances it in small slices; the stepper refresh still completes
// it synchronously. Both paths assemble the same survey object and markup.
const VEGETATION_SURVEY_RADIUS = 8;
// One detail profile per part keeps a single sample below the long-task line
// on a loaded low-end device. Two profiles measured 15 ms at 4x CPU; the slice
// still advances the exact row-major order of the 17×17 survey.
const VEGETATION_SURVEY_SLICE = 1;

function createVegetationScan() {

    const focus = surveyFocus || {
        x: Math.floor((Number(state.worldW) || 1) / 2),
        y: Math.floor((Number(state.worldH) || 1) / 2),
    };
    const x = focus.x + 0.5;
    const y = focus.y + 0.5;
    const W = Math.max(1, Number(state.worldW) || 1);
    const H = Math.max(1, Number(state.worldH) || 1);
    const options = { exact: true, radius: VEGETATION_SURVEY_RADIUS };
    // The centre tile is sampled by the strided scan below at ox=0/oy=0. Reuse
    // that profile instead of paying for a second identical detail read here;
    // the survey object and its sample order stay exactly the same.
    const radius = Math.max(2, Math.min(12, Math.floor(Number(options.radius) || 8)));
    const step = Math.max(1, Math.floor(Number(options.step) || 1));
    return { x, y, W, H, radius, step, options, sample: null, seenBands: new Map(), oy: -radius, ox: -radius };
}
const TREE_AGE_LABEL = Object.freeze({ young: 'YOUNG', mature: 'RIPE', old: 'OLD', dead: 'DEAD' });

export function refreshTreeVegetation(root = document) {
    const section = root?.querySelector?.("[data-tree-vegetation-section]");
    if (!section) return false;
    section.innerHTML = treeVegetationSection();
    return true;
}

// A named specimen in Explore is a real map location, not just a label. The
// button moves the shared survey focus to that parcel; the tree register then
// re-reads the same deterministic tile (its owner, cohorts and soil included).
export function focusExpeditionSurvey(x, y) {
    const wx = Math.floor(Number(x));
    const wy = Math.floor(Number(y));
    if (!Number.isFinite(wx) || !Number.isFinite(wy)) return false;
    // The shared survey cursor reaches the analytic frontier as well as the
    // legacy rectangle. Without this clamp a frontier parcel snapped back to
    // the old map edge and its trees could not be surveyed or felled.
    const W = Math.max(1, Math.floor(Number(state.worldW) || 1));
    const H = Math.max(1, Math.floor(Number(state.worldH) || 1));
    const frontier = frontierEnabled();
    const minX = frontier ? -FRONTIER_LIMIT : 0, maxX = frontier ? FRONTIER_LIMIT : W - 1;
    const minY = frontier ? -FRONTIER_LIMIT : 0, maxY = frontier ? FRONTIER_LIMIT : H - 1;
    surveyFocus = {
        x: Math.max(minX, Math.min(maxX, wx)),
        y: Math.max(minY, Math.min(maxY, wy)),
    };
    surveyFocusPinned = true;
    return true;
}

export function refreshGeology(root = document) {
    const section = root?.querySelector?.("[data-geology-section]");
    if (!section) return false;
    section.innerHTML = geologyDeckSection();
    return true;
}

// 1.3 — the player's own woodland parcel. Every number comes from the shared
// stand and density profile; the actions are the only mutable part and they
// write through the existing forest-stock and reforestation paths.
// The tree survey is itself three deterministic readers: base stand/soil,
// seasonal goods and the understory/actions wrapper. The old single producer
// measured 160 ms at 4x CPU; each stage now stays inside one bounded part and
// the markup part only joins the cached survey.
function treeVegetationSectionParts() {
    const late = { steps: null, survey: null, markup: null };
    // A staged part is parsed on its own. The section opener therefore mounts
    // an empty section, and every later part must target it explicitly; plain
    // strings would be appended as siblings and the section would stay empty.
    const into = "[data-tree-vegetation-section]";
    const steps = () => late.steps || (late.steps = (() => {
        const focus = surveyFocus || {
            x: Math.floor((Number(state.worldW) || 1) / 2),
            y: Math.floor((Number(state.worldH) || 1) / 2),
        };
        return createTreeVegetationSurveySteps(focus.x, focus.y);
    })());
    return [
        { into, html: () => { steps().stepBase(); return ""; } },
        { into, html: () => { steps().stepGoods(); return ""; } },
        { into, html: () => { steps().stepUnderstory(); return ""; } },
        { into, html: () => { if (!late.survey) late.survey = steps().finish(); return ""; } },
        { into, html: () => {
            if (!late.markup) late.markup = treeVegetationSection(late.survey);
            return late.markup;
        } }
    ];
}

function treeVegetationSection(survey = null) {
    const focus = surveyFocus || {
        x: Math.floor((Number(state.worldW) || 1) / 2),
        y: Math.floor((Number(state.worldH) || 1) / 2),
    };
    const current = survey || treeVegetationSurvey(focus.x, focus.y);
    const parcel = current.sample;
    const pulse = current.pulse;
    const percent = value => Math.round((Number(value) || 0) * 100) + "%";
    const species = (parcel.canopy || []).slice(0, 6).map(entry =>
        '<span class="tree-species" data-tree-species="' + esc(entry.id) + '"><b>' + esc(entry.label) + '</b><small>' + entry.percent + '% · ' + entry.heightM + ' m · ' + esc(entry.form) + '</small></span>'
    ).join("");
    const treeRows = (parcel.individuals || []).map((tree, index) =>
        '<div class="tree-individual' + (tree.dead ? ' is-dead' : '') + (tree.cohort ? ' is-cohort' : '') + '" data-tree-individual="' + index + '" data-tree-species="' + esc(tree.species) + '">' +
        '<span class="tree-individual__mark">' + (tree.dead ? '†' : tree.conifer ? '▲' : '●') + '</span>' +
        '<div><strong>' + esc(tree.label) + '</strong><small>' + esc(tree.ageLabel) + (tree.ageYears ? ' · ' + tree.ageYears + ' yr' : '') + ' · ' + tree.heightM + ' m tall · ' + tree.crownM + ' m crown' + (tree.dead ? ' · deadwood' : '') + (tree.cohort ? ' · ' + esc(tree.origin === 'natural' ? 'Natural cohort' : 'Planted cohort') : '') + '</small></div>' +
        '<b>' + tree.heightM + '<small>m</small></b></div>'
    ).join("");
    const namedGrove = groveSpecimens();
    const namedGroveRows = namedGrove.length
        ? namedGrove.slice(0, 6).map(row => {
            const rowData = ' data-grove-code="' + esc(row.code) + '" data-grove-seed="' + Math.round(Number(row.seed) || 0) + '" data-grove-species="' + esc(row.species) + '" data-grove-age="' + Math.round(row.ageYears) + '" data-grove-form="' + esc(row.form || "natural") + '" data-grove-silhouette="' + esc(row.silhouetteId || "auto") + '"';
            return '<div class="tree-grove-row">' +
                '<button type="button" class="tree-species tree-grove-locate" data-explore-grove="' + esc(row.code) + '" data-explore-grove-x="' + esc(row.x) + '" data-explore-grove-y="' + esc(row.y) + '" data-explore-grove-age="' + Math.round(row.ageYears) + '" aria-label="' + esc(row.name) + ' on parcel ' + esc(row.x) + ', ' + esc(row.y) + ' examine"><b>' + esc(row.name) + '</b><small>' + esc(row.speciesLabel || row.species) + ' · ' + Math.round(row.ageYears) + ' yr · ' + esc(row.x) + ', ' + esc(row.y) + '</small></button>' +
                '<button type="button" class="tree-grove-study" data-explore-grove-study' + rowData + ' aria-label="' + esc(row.name) + ' study in the Grove Atelier">STUDY →</button>' +
                '</div>';
        }).join("")
        : '<span class="command-note">No named sapling yet. The Grove Atelier writes it into this register when you plant.</span>';
    const cohortRows = (parcel.cohorts || []).length
        ? parcel.cohorts.map(cohort => '<span class="tree-cohort' + (cohort.dead ? ' is-dead' : '') + ' is-' + esc(cohort.origin) + '" data-tree-cohort="' + esc(cohort.id) + '" data-tree-cohort-stage="' + esc(cohort.stage) + '"><b>' + esc(cohort.label) + '</b><small>' + esc(cohort.stageLabelDe) + ' · ' + cohort.ageYears + ' yr · ' + cohort.count + ' trunks · fit ' + Math.round(cohort.siteFit * 100) + '% · vitality ' + Math.round(cohort.health * 100) + '%' + (cohort.foreign ? ' · foreign to the site' : '') + '</small><em>' + esc(cohort.origin === 'natural' ? 'NATURAL' : 'PLAYER') + '</em></span>').join("")
        : '<span class="command-note">No cohort on this tile yet.</span>';
    const traitRows = Object.values(parcel.speciesTraits || {}).slice(0, 6).map(traits =>
        '<span class="tree-trait" data-tree-trait="' + esc(traits.id) + '"><b>' + esc(traits.label) + '</b><small>growth ' + Math.round(traits.growth * 100) + '% · life ' + traits.lifespan + ' yr · timber ' + traits.timberYield.toFixed(2) + '× · value ' + traits.timberValue.toFixed(2) + '× · drought ' + Math.round(traits.drought * 100) + '% · fire ' + Math.round(traits.fire * 100) + '%</small></span>'
    ).join("");
    const ages = ['young', 'mature', 'old', 'dead'];
    const ageCounts = ages.map(age => (parcel.individuals || []).filter(tree => tree.ageClass === age).length);
    const ageTotal = Math.max(1, ageCounts.reduce((sum, count) => sum + count, 0));
    const ageBars = ages.map((age, index) => {
        const count = ageCounts[index];
        return '<span class="tree-age" data-tree-age="' + age + '"><i style="width:' + Math.max(2, Math.round(count / ageTotal * 100)) + '%"></i><small>' + esc(TREE_AGE_LABEL[age]) + ' ' + count + '</small></span>';
    }).join("");
    const layers = (parcel.understory?.layers || []).map(layer =>
        '<span class="tree-layer' + (layer.active ? ' is-active' : '') + '" data-tree-layer="' + esc(layer.id) + '"><b>' + esc(layer.labelDe) + '</b><small>' + percent(layer.cover) + '</small></span>'
    ).join("");
    const rare = parcel.understory?.rarePlants?.length
        ? parcel.understory.rarePlants.map(plant => '<span class="tree-rare' + (plant.available ? ' is-ready' : '') + '" data-tree-rare="' + esc(plant.id) + '" data-tree-rare-ready="' + (plant.available ? "1" : "0") + '"><b>' + esc(plant.labelDe) + '</b><small>' + esc(plant.rarity) + (plant.medicinal ? ' · healing herb' : '') + ' · ' + esc(plant.note) + '</small><em>' + esc(plant.seasonLabel || (plant.available ? 'Ready to gather' : 'Out of season')) + '</em></span>').join("")
        : '<p class="command-note">No rare species on this tile. Richer soils and old stands carry more.</p>';
    const soil = parcel.soil;
    const fire = parcel.fire;
    const fell = parcel.actions?.fell || { ok: false, reason: "not available" };
    const plant = parcel.actions?.plant || { ok: false, reason: "not available" };
    const planting = [...(Array.isArray(parcel.planting) ? parcel.planting : []),
        ...(Array.isArray(parcel.plantingForeign) ? parcel.plantingForeign : [])];
    const plantPicker = planting.length
        ? '<label class="tree-plant-picker"><small>SPECIES CHOICE WHEN PLANTING</small><select data-tree-plant-species>' +
            planting.map((entry, index) => '<option value="' + esc(entry.id) + '"' + (index === 0 ? ' selected' : '') + '>' + esc(entry.label) + ' · ' + Math.round(entry.fit * 100) + '% · ' + esc(entry.note) + '</option>').join("") +
            '</select><span>Suited species thrive; foreign species can be chosen, but they languish and fail.</span></label>'
        : '';
    const hedge = parcel.hedge;
    const hedgeAction = parcel.actions?.hedge || { ok: false, reason: "not available" };
    const hedgeChoices = Array.isArray(hedgeAction.choices) ? hedgeAction.choices : [];
    const hedgePicker = hedgeChoices.length
        ? '<label class="tree-plant-picker"><small>HEDGE TYPE</small><select data-tree-hedge-species' + (hedge?.active ? ' disabled' : '') + '>' +
            hedgeChoices.map((entry, index) => '<option value="' + esc(entry.id) + '"' + (index === 0 ? ' selected' : '') + '>' + esc(entry.label) + ' · ' + esc(entry.goods.join(', ')) + '</option>').join("") +
            '</select><span>' + (hedge?.active ? 'The existing hedge is tended; its species stays.' : 'Hedges shelter seedlings, slow erosion and yield fruit or withies each year.') + '</span></label>'
        : '';
    const hedgeRows = hedge
        ? '<span class="tree-hedge' + (hedge.active ? ' is-active' : ' is-dead') + '" data-tree-hedge="' + esc(hedge.species) + '" data-tree-hedge-active="' + (hedge.active ? '1' : '0') + '"><b>' + esc(hedge.label) + '</b><small>' + esc(hedge.ageLabel) + ' · ' + hedge.age + ' yr · ' + Math.round(hedge.health * 100) + '% vitality · ' + Math.round(hedge.cover * 100) + '% cover · erosion −' + Math.round(hedge.effects.erosionProtection * 100) + '% · seedling shelter +' + Math.round(hedge.effects.seedlingShelter * 100) + '% · fire protection +' + Math.round(hedge.effects.fireBreak * 100) + '%</small><em>' + (hedge.dead ? 'DEAD' : 'ACTIVE') + '</em></span>'
        : '<span class="command-note">No player hedge. A hedge is a lasting work with a cost, care and a yearly yield.</span>';
    const establishedRows = (parcel.established || []).length
        ? parcel.established.map(entry => '<span class="tree-established" data-tree-established="' + esc(entry.species) + '"><b>' + esc(entry.label) + '</b><small>' + entry.count + ' trunks · since ' + entry.year + '</small></span>').join("")
        : '<span class="command-note">No established planting on this tile yet.</span>';
    const gather = parcel.actions?.gather || { ok: false, reason: "not available" };
    const firebreak = parcel.actions?.firebreak || { ok: false, reason: "not available" };
    const clearStump = parcel.actions?.clearStump || { ok: false, reason: "not available" };
    const soilEffect = soil.effect || { humus: 0, compaction: 0 };
    const soilEffectLabel = [
        soilEffect.humus ? 'Humus ' + (soilEffect.humus > 0 ? '+' : '') + soilEffect.humus : '',
        soilEffect.compaction ? 'Compaction ' + (soilEffect.compaction > 0 ? '+' : '') + soilEffect.compaction : '',
    ].filter(Boolean).join(' · ') || 'no local effect';
    const targetTree = (parcel.individuals || [])[0];
    const fellLabel = targetTree ? "FELL · " + targetTree.label.toUpperCase() + " · " + targetTree.heightM + " m" : "FELL TREE";
    const dynamics = parcel.dynamics || {};
    const medicineStock = Number(state.health?.medicineStock) || 0;
    const herbCount = parcel.understory?.availableGoods?.length || 0;
    const medicineCount = (parcel.understory?.medicinalGoods || []).length;
    const pointRows = TREE_VEGETATION_REQUIREMENTS.map(entry => {
        const active = parcel.requirements.includes(Number(entry.id.split(".").pop()));
        return '<span class="' + (active ? "is-active" : "") + '" data-tree-point="' + esc(entry.id) + '">' + esc(entry.id) + ' · ' + esc(entry.labelDe) + '</span>';
    }).join("");
    const last = pulse.lastResult
        ? '<p class="tree-result ' + (pulse.lastResult.ok ? "is-ok" : "is-fail") + '" data-tree-result="' + (pulse.lastResult.ok ? "ok" : "fail") + '">' + esc(pulse.lastResult.message || pulse.lastResult.reason || "Action carried out") + '</p>'
        : '';
    const headline = parcel.forest
        ? parcel.biome + ' · ' + parcel.leafPhaseLabelDe
        : (parcel.densityLabel || 'Open land');
    return '<div class="command-section-title">1.3 · TREES AND VEGETATION</div>' +
        '<div class="tree-summary"><div><small>IMPLEMENTED</small><strong>' + current.implementedCount + ' / 15</strong></div><div><small>ACTIVE ON TILE</small><strong>' + parcel.activeCount + ' / 15</strong></div><div><small>SPECIES</small><strong>' + parcel.speciesCount + '</strong></div><div><small>STUMPS</small><strong>' + parcel.stumps + '</strong></div><div><small>RARE PLANTS</small><strong>' + (parcel.understory?.rareCount || 0) + '</strong></div></div>' +
        '<article class="tree-survey" data-tree-vegetation="' + (parcel.forest ? "wood" : "open") + '" data-tree-vegetation-tile="' + focus.x + ':' + focus.y + '" data-tree-density="' + parcel.densityBand + '" data-tree-leaf="' + esc(parcel.leafPhase) + '">' +
        '<div class="tree-survey__head"><div><span class="special-biome-kicker">PLOT · TIER ' + parcel.densityBand + ' / 5 · ' + esc(parcel.seasonLabel) + '</span><h4>' + esc(headline) + '</h4><p>' + (parcel.forest
            ? parcel.speciesCount + ' tree species in the canopy, ' + parcel.individuals.length + ' named trunks on this tile, ' + percent(parcel.density.density) + ' vegetation density. Soil: ' + esc(soil.labelDe) + ' (' + soil.score + '), humus ' + soil.humusCm + ' cm.'
            : 'Open vegetation without a closed canopy. The herb, grass and shrub layers still carry the soil quality ' + esc(soil.labelDe) + '.') + '</p></div><div class="tree-survey__badge"><b>' + parcel.stumps + '</b><small>STUMPS</small></div></div>' +
        '<div class="tree-focus"><small>PARCEL</small><strong>' + focus.x + ' · ' + focus.y + '</strong><span>PREV/NEXT above also steers this sample.</span></div>' +
        '<div class="tree-species-list">' + (species || '<span class="tree-species is-empty"><b>No canopy</b><small>Open land</small></span>') + '</div>' +
        '<div class="tree-individuals">' + (treeRows || '<p class="command-note">No named tree stands on this tile.</p>') + '</div>' +
        '<div class="tree-named-grove" data-tree-named-grove="' + namedGrove.length + '"><small>GROVE ATELIER · NAMED CUTTINGS · ' + namedGrove.length + '</small><div class="tree-species-list">' + namedGroveRows + '</div>' +
        (namedGrove.length > 6 ? '<p class="command-note">' + (namedGrove.length - 6) + ' more in the Atelier.</p>' : '') + '</div>' +
        '<div class="tree-ages">' + ageBars + '</div>' +
        '<div class="tree-cohorts"><small>COHORTS · AGE AND VITALITY</small><div class="tree-cohort-list">' + cohortRows + '</div></div>' +
        '<div class="tree-traits"><small>SPECIES TRAITS · AT WORK IN YIELD, GROWTH AND RISK</small><div class="tree-trait-list">' + (traitRows || '<span class="command-note">No tree species.</span>') + '</div></div>' +
        '<div class="tree-understory"><small>SHRUBS, HEDGES AND GROUND FLORA</small><div class="tree-layers">' + layers + '</div></div>' +
        '<div class="tree-hedge-box"><small>PLAYER HEDGE</small>' + hedgeRows + '</div>' +
        '<div class="tree-rare-list"><small>RARE AND HEALING PLANTS</small>' + rare + '</div>' +
        '<div class="tree-facts">' +
        '<span data-tree-soil="' + esc(soil.id) + '"><small>SOIL</small><b>' + esc(soil.labelDe) + ' · ' + soil.score + '</b></span>' +
        '<span data-tree-humus="' + soil.humusCm + '"><small>HUMUS</small><b>' + soil.humusCm + ' cm' + (soil.humusForm ? ' · ' + esc(soil.humusForm) : '') + '</b></span>' +
        '<span data-tree-altitude="' + esc(parcel.altitude.id) + '"><small>ALTITUDE</small><b>' + esc(parcel.altitude.labelDe) + ' · ' + esc(parcel.climate) + '</b></span>' +
        '<span data-tree-fire="' + esc(fire.level) + '" data-tree-fire-risk="' + fire.risk + '"><small>FIRE RISK</small><b>' + percent(fire.risk) + ' · ' + esc(fire.levelDe) + '</b></span>' +
        '<span data-tree-phase="' + esc(parcel.leafPhase) + '"><small>LEAF CHANGE</small><b>' + esc(parcel.leafPhaseLabelDe) + ' · ' + Math.round(parcel.deciduousShare * 100) + '% broadleaf</b></span>' +
        '<span data-tree-planted="' + parcel.planted + '"><small>SAPLINGS</small><b>' + parcel.planted + ' planting' + (parcel.planted === 1 ? '' : 's') + '</b></span>' +
        '<span data-tree-established-count="' + (parcel.establishedCount || 0) + '"><small>ESTABLISHED</small><b>' + (parcel.establishedCount || 0) + ' trunks</b></span>' +
        '<span data-tree-growth="' + (dynamics.growthFactor || 0) + '"><small>GROWTH / GERMINATION</small><b>' + Math.round((dynamics.growthFactor || 0) * 100) + '% / ' + Math.round((dynamics.germination || 0) * 100) + '%</b></span>' +
        '<span data-tree-regeneration="' + (dynamics.naturalRegeneration || 0) + '"><small>NATURAL REGROWTH</small><b>' + (dynamics.naturalRegeneration || 0) + ' trunks · competition ' + Math.round((dynamics.competition || 0) * 100) + '%</b></span>' +
        '<span data-tree-hedge-effect="' + (hedge?.active ? 'active' : 'inactive') + '"><small>HEDGE</small><b>' + (hedge ? esc(hedge.label) + ' · ' + Math.round(hedge.cover * 100) + '%' : 'none') + '</b></span>' +
        '<span data-tree-herbs="' + herbCount + '"><small>GROUND FLORA</small><b>' + herbCount + ' harvestable · ' + medicineCount + ' healing plants · ' + medicineStock + ' medicine</b></span>' +
        '<span data-tree-soil-effect="' + esc(soilEffectLabel) + '"><small>SOIL EFFECT</small><b>' + esc(soilEffectLabel) + '</b></span>' +
        '<span data-tree-firebreak="' + (parcel.firebreak?.active ? 'active' : 'inactive') + '"><small>FIREBREAK</small><b>' + (parcel.firebreak?.active ? parcel.firebreak.daysLeft + ' days of shelter' : 'none') + '</b></span>' +
        '</div>' +
        '<p class="tree-fire-note">' + esc(fire.note) + ' Natural regrowth, competition and the failure of foreign species run through the existing stand; stumps stay visible for ' + TREE_STUMP_LIFE_YEARS + ' years. Hedges and herbs write into the same gathering and medicine registers.</p>' +
        '<div class="tree-established-list"><small>LASTING PLANTINGS</small>' + establishedRows + '</div>' +
        plantPicker +
        hedgePicker +
        '<div class="tree-actions">' +
        '<button type="button" class="command-choice tree-action" data-tree-vegetation-action="fell" data-tree-x="' + focus.x + '" data-tree-y="' + focus.y + '"' + (fell.ok ? '' : ' disabled') + ' title="' + esc(fell.ok ? 'Take one trunk; the stump stays.' : fell.reason) + '">' + esc(fellLabel) + '</button>' +
        '<button type="button" class="command-choice tree-action" data-tree-vegetation-action="plant" data-tree-x="' + focus.x + '" data-tree-y="' + focus.y + '"' + (plant.ok ? '' : ' disabled') + ' title="' + esc(plant.ok ? 'Plant saplings of the chosen species in a clearing in reach.' : plant.reason) + '">PLANT · ' + (plant.cost?.gold || 8) + ' GOLD + ' + (plant.cost?.food || 5) + ' FOOD</button>' +
        '<button type="button" class="command-choice tree-action" data-tree-vegetation-action="gather" data-tree-x="' + focus.x + '" data-tree-y="' + focus.y + '"' + (gather.ok ? '' : ' disabled') + ' title="' + esc(gather.ok ? 'Harvest ripe herbs, berries and forest goods through the existing gathering register.' : gather.reason) + '">' + esc(gather.label || 'GATHER') + '</button>' +
        '<button type="button" class="command-choice tree-action" data-tree-vegetation-action="firebreak" data-tree-x="' + focus.x + '" data-tree-y="' + focus.y + '"' + (firebreak.ok ? '' : ' disabled') + ' title="' + esc(firebreak.ok ? 'Lay a firebreak in the existing forest protection.' : firebreak.reason) + '">' + (firebreak.active ? 'FIREBREAK ACTIVE · ' + firebreak.daysLeft + ' T' : 'FIREBREAK') + '</button>' +
        '<button type="button" class="command-choice tree-action" data-tree-vegetation-action="clearStump" data-tree-x="' + focus.x + '" data-tree-y="' + focus.y + '"' + (clearStump.ok ? '' : ' disabled') + ' title="' + esc(clearStump.ok ? 'Clear the stump; the soil is relieved.' : clearStump.reason) + '">CLEAR STUMP' + (clearStump.count ? ' · ' + clearStump.count : '') + '</button>' +
        '<button type="button" class="command-choice tree-action" data-tree-vegetation-action="hedge" data-tree-x="' + focus.x + '" data-tree-y="' + focus.y + '"' + (hedgeAction.ok ? '' : ' disabled') + ' title="' + esc(hedgeAction.ok ? 'Plant or tend a hedge; cost, duration and condition are real.' : hedgeAction.reason) + '">' + (hedgeAction.label || 'PLANT HEDGE') + (hedgeAction.cost ? ' · ' + (hedgeAction.cost.gold || 0) + ' GOLD' + (hedgeAction.cost.wood ? ' + ' + hedgeAction.cost.wood + ' WOOD' : '') : '') + '</button>' +
        '<button type="button" class="command-choice tree-action" data-tree-vegetation-action="medicine" data-tree-x="' + focus.x + '" data-tree-y="' + focus.y + '"' + (parcel.actions?.medicine?.ok ? '' : ' disabled') + ' title="' + esc(parcel.actions?.medicine?.ok ? 'Move gathered healing herbs into the royal medicine store.' : parcel.actions?.medicine?.reason || 'Gather herbs first') + '">MEDICINE · ' + medicineStock + '</button>' +
        '</div>' +
        last +
        '<details class="tree-manifest"><summary>ALL 15 POINTS · 1.3.1–15</summary><div class="tree-point-grid">' + pointRows + '</div><p class="command-note">All 15 points are implemented; the coloured points are the ones that currently apply to this parcel. Felling, gathering, species choice, stump clearing and firebreaks write into the existing timber, gathering and forest-protection registers, not into a second economy.</p></details>' +
        '</article>';
}

const GEOLOGY_FRACTION_LABELS = Object.freeze({
    clay: "Clay", sand: "Sand", gravel: "Gravel", rock: "Rock",
    silt: "Silt", organic: "Humus", chalk: "Chalk",
});

// 1.4 — the deep geology deck. The overview keeps the original ten-point
// proof and the four field actions; the other decks expose the stratigraphy,
// soil chemistry, permanent works, cave chambers and the compendium without
// turning the panel into one endless scroll.
const GEOLOGY_DECKS = Object.freeze(["overview", "soil", "strata", "works", "caves", "trade", "compendium"]);
let geologyDeck = "overview";

export function setGeologyTab(tab) {
    if (GEOLOGY_DECKS.includes(String(tab))) geologyDeck = String(tab);
}

function geologyDeckSection() {
    const focus = surveyFocus || {
        x: Math.floor((Number(state.worldW) || 1) / 2),
        y: Math.floor((Number(state.worldH) || 1) / 2),
    };
    const survey = geologySurveyAt(focus.x, focus.y);
    const sample = survey.sample;
    const percent = value => Math.round((Number(value) || 0) * 100) + "%";
    const chemistry = sample.chemistry;
    const compendium = geologyCompendium();
    const industry = geologyIndustryEffects();
    const trade = geologyTradeOffersAt(focus.x, focus.y);
    const quests = geologyQuestProgress();
    const activeHazards = (Array.isArray(state.geology?.hazards) ? state.geology.hazards : []).filter(entry => entry.active);
    const focusHazards = activeHazards.filter(entry => entry.x === focus.x && entry.y === focus.y);
    const marks = value => "◆".repeat(Math.max(1, Math.min(5, Math.round((Number(value) || 0) / 20))));
    const money = value => Math.round((Number(value) || 0) * 10) / 10;
    const costText = cost => Object.entries(cost || {}).filter(([, amount]) => Number(amount) > 0)
        .map(([key, amount]) => amount + ' ' + String(key).toUpperCase()).join(' · ');
    const fractions = Object.entries(GEOLOGY_FRACTION_LABELS).map(([id, label]) => {
        const value = Number(sample.composition[id]) || 0;
        return '<span class="geology-fraction" data-geology-fraction="' + esc(id) + '" data-geology-fraction-value="' + value + '"><b>' + esc(label) + '</b><i><em style="width:' + Math.max(1, Math.round(value * 100)) + '%"></em></i><small>' + Math.round(value * 100) + '%</small></span>';
    }).join("");
    const points = GEOLOGY_REQUIREMENTS.map(entry => {
        const active = sample.requirements.includes(Number(entry.id.split(".").pop()));
        return '<span class="' + (active ? "is-active" : "") + '" data-geology-point="' + esc(entry.id) + '">' + esc(entry.id) + ' · ' + esc(entry.labelDe) + '</span>';
    }).join("");
    const actionButton = (action, label) => {
        const cost = action?.cost ? Object.entries(action.cost).filter(([, amount]) => Number(amount) > 0)
            .map(([key, amount]) => amount + ' ' + String(key).toUpperCase()).join(' + ') : '';
        return '<button type="button" class="command-choice geology-action" data-geology-action="' + esc(action.id) + '" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '"' + (action.ok ? '' : ' disabled') + ' title="' + esc(action.ok ? label : action.reason) + '">' + esc(action.label || label) + (cost ? ' · ' + esc(cost) : '') + '</button>';
    };
    const treatmentButton = action => {
        const cost = Object.entries(action.cost || {}).filter(([, amount]) => Number(amount) > 0)
            .map(([key, amount]) => amount + ' ' + String(key).toUpperCase()).join(' + ');
        return '<button type="button" class="command-choice geology-treatment" data-geology-treatment="' + esc(action.id) + '" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '"' + (action.ok ? '' : ' disabled') + ' title="' + esc(action.ok ? action.effectDe : action.reason) + '">' + esc(action.label) + (cost ? ' · ' + esc(cost) : '') + '</button>';
    };
    const tab = (id, label, badge) => '<button type="button" role="tab" class="geology-tab' + (geologyDeck === id ? ' is-active' : '') + '" data-geology-tab="' + id + '" aria-selected="' + (geologyDeck === id ? 'true' : 'false') + '">' + esc(label) + (badge !== undefined ? '<small>' + esc(badge) + '</small>' : '') + '</button>';
    const panel = (id, content) => '<div class="geology-deck-panel" data-geology-panel="' + id + '"' + (geologyDeck === id ? '' : ' hidden') + '>' + content + '</div>';
    const latest = state.geology?.lastResult
        ? '<p class="geology-result ' + (state.geology.lastResult.ok ? 'is-ok' : 'is-fail') + '" data-geology-result="' + (state.geology.lastResult.ok ? 'ok' : 'fail') + '">' + esc(state.geology.lastResult.message || "Action carried out") + '</p>'
        : '';
    const deposit = sample.deposit;
    const cave = sample.cave;
    const works = sample.works;
    const erosion = sample.erosion;
    const flood = sample.flood;
    const construction = sample.construction;
    const actions = sample.actions;
    const treatments = actions.treatments;

    const overview = '<div class="geology-summary"><div><small>IMPLEMENTED</small><strong>' + survey.implementedCount + ' / ' + survey.manifestCount + '</strong></div><div><small>SOIL TYPE</small><strong>' + esc(sample.soil.labelDe) + '</strong></div><div><small>FERTILITY</small><strong>' + sample.fertility + '</strong></div><div><small>EROSION</small><strong>' + percent(erosion.risk) + '</strong></div><div><small>DEPOSITS</small><strong>' + (deposit ? 1 : 0) + '</strong></div><div><small>CAVES</small><strong>' + (cave ? 1 : 0) + '</strong></div></div>' +
        '<div class="geology-survey__head"><div><span class="special-biome-kicker">REGION · ' + esc(sample.region.labelDe) + ' · ' + esc(sample.climate) + '</span><h4>' + esc(sample.soil.labelDe) + ' · ' + esc(sample.region.labelDe) + '</h4><p>' + esc(sample.soil.noteDe) + ' ' + esc(sample.region.noteDe) + '</p></div><div class="geology-survey__badge"><b>' + sample.fertility + '</b><small>FERTILITY</small></div></div>' +
        '<div class="geology-focus"><small>SOIL AREA</small><strong>' + focus.x + ' · ' + focus.y + '</strong><span>PREV/NEXT above also steers this sample.</span></div>' +
        '<div class="geology-fractions"><small>COMPOSITION · 1.4.3</small><div class="geology-fraction-grid">' + fractions + '</div></div>' +
        '<div class="geology-facts">' +
        '<span data-geology-fact="soil" data-geology-soil="' + esc(sample.soil.id) + '"><small>SOIL TYPE</small><b>' + esc(sample.soil.labelDe) + ' · area ' + sample.patch.x + ':' + sample.patch.y + ' · factor ' + sample.patch.fertilityFactor.toFixed(2) + '</b></span>' +
        '<span data-geology-fact="fertility" data-geology-fertility="' + sample.fertility + '"><small>FERTILITY</small><b>' + sample.fertility + ' / 100 · raw ' + sample.rawFertility + '</b></span>' +
        '<span data-geology-fact="erosion" data-geology-erosion="' + erosion.level + '" data-geology-erosion-risk="' + erosion.risk + '"><small>EROSION</small><b>' + percent(erosion.risk) + ' · ' + esc(erosion.levelDe) + ' · ' + erosion.soilLossCmPerYear + ' cm/yr</b></span>' +
        '<span data-geology-fact="flood" data-geology-flood="' + flood.level + '" data-geology-flood-risk="' + flood.risk + '"><small>FLOOD</small><b>' + (flood.floodplain ? 'Floodplain · ' : '') + percent(flood.risk) + ' · ' + esc(flood.levelDe) + ' · every ' + flood.returnYears + ' yr</b></span>' +
        '<span data-geology-fact="region" data-geology-region-label="' + esc(sample.region.id) + '"><small>REGION</small><b>' + esc(sample.region.labelDe) + ' · ' + esc(sample.region.specialtyDe || sample.climate) + '</b></span>' +
        '<span data-geology-fact="aquifer" data-geology-aquifer="' + (sample.aquifer ? "1" : "0") + '"><small>GROUNDWATER</small><b>' + (sample.aquifer ? 'water-bearing' + (sample.strata.aquiferDepthM ? ' · ' + sample.strata.aquiferDepthM + ' m' : '') : 'no yielding vein') + '</b></span>' +
        '<span data-geology-fact="bearing" data-geology-bearing="' + construction.bearing + '"><small>BEARING STRENGTH</small><b>' + Math.round(construction.bearing * 100) + '% · ' + esc(construction.foundationLabelDe) + '</b></span>' +
        '<span data-geology-fact="construction" data-geology-work-factor="' + construction.workFactor + '"><small>BUILDING</small><b>build time ×' + construction.workFactor.toFixed(2) + ' · cave risk ' + Math.round(construction.caveRisk * 100) + '%</b></span>' +
        '<span data-geology-fact="terrace" data-geology-terrace="' + (sample.terrace?.active ? "1" : "0") + '"><small>TERRACES</small><b>' + (sample.terrace?.active ? 'active · condition ' + Math.round(sample.terrace.condition * 100) + '%' : 'none') + '</b></span>' +
        '<span data-geology-fact="drainage" data-geology-drainage="' + (sample.drainage?.active ? "1" : "0") + '"><small>DRAINAGE</small><b>' + (sample.drainage?.active ? 'active · condition ' + Math.round(sample.drainage.condition * 100) + '%' : 'none') + '</b></span>' +
        '<span data-geology-fact="silt" data-geology-silt="' + sample.silt + '"><small>SILT</small><b>' + sample.silt + ' / 5 · ' + (sample.silt > 0 ? 'fertile floodplain deposit' : 'no deposit') + '</b></span>' +
        '<span data-geology-fact="scar" data-geology-scar="' + sample.scar + '"><small>MINING SCAR</small><b>' + Math.round(sample.scar * 100) + '% · ' + (sample.scar > 0 ? 'soil recovering' : 'intact') + '</b></span>' +
        '<span data-geology-fact="chem" data-geology-chem="' + chemistry.fertilityIndex + '"><small>SOIL CHEMISTRY</small><b>Index ' + chemistry.fertilityIndex + ' · pH ' + chemistry.ph + ' · ' + esc(chemistry.limiting === 'none' ? 'in the good range' : chemistry.limiting + ' limiting') + '</b></span>' +
        '</div>' +
        '<div class="geology-deposits"><small>MINERAL OCCURRENCES AND RAW-MATERIAL DEPOSITS · 1.4.6 / 1.4.7</small>' + (deposit
            ? '<span class="geology-deposit' + (deposit.vein ? ' is-vein' : '') + (deposit.exhausted ? ' is-exhausted' : '') + '" data-geology-deposit="' + esc(deposit.id) + '" data-geology-verified="' + (deposit.verified ? "1" : "0") + '" data-geology-remaining="' + deposit.remaining + '"><b>' + esc(deposit.labelDe) + (deposit.vein ? ' · ORE VEIN' : ' · DEPOSIT') + '</b><small>' + (deposit.verified ? deposit.remaining + ' ' + esc(deposit.unit) + ' reserve · ' + deposit.depthM + ' m deep' : 'Unsurveyed surface trace · prospecting needed') + (deposit.vein ? ' · strike ' + deposit.strikeDeg + '° / dip ' + deposit.dipDeg + '°' : '') + '</small><em>' + esc(deposit.verified ? deposit.exhausted ? 'EXHAUSTED' : 'SURVEYED' : 'UNTESTED') + '</em></span>'
            : '<span class="command-note">No deposit on this tile. Prospecting another tile can find ore, salt, coal, clay or groundwater.</span>') + '</div>' +
        '<div class="geology-caves"><small>CAVES AND HOLLOWS · 1.4.8</small>' + (cave
            ? '<span class="geology-cave" data-geology-cave="' + esc(cave.kind) + '" data-geology-cave-stability="' + cave.stability + '"><b>' + esc(cave.labelDe) + '</b><small>' + cave.lengthM + ' m long · ' + cave.depthM + ' m deep · ' + cave.chamberCount + ' chambers · stability ' + Math.round(cave.stability * 100) + '%' + (cave.surveyed ? ' · surveyed' : ' · unsurveyed') + '</small><em>' + esc(cave.noteDe) + '</em></span>'
            : '<span class="command-note">No hollow on this tile. Limestone, sandstone and volcanic rock carry most caves.</span>') + '</div>' +
        '<div class="geology-neighbours"><small>NEIGHBOURING REGIONS · 1.4.9</small><div class="geology-neighbour-list">' + (() => {
            const neighbours = geologyRegionNeighboursAt(focus.x, focus.y);
            return neighbours.length
                ? neighbours.map(entry => '<span class="geology-neighbour" data-geology-neighbour="' + esc(entry.id) + '"><b>' + esc(entry.labelDe) + '</b><small>' + esc(entry.soilLabelDe) + ' · ' + entry.distance + ' tiles away</small></span>').join("")
                : '<span class="command-note">Only this one region lies within the sample.</span>';
        })() + '</div></div>' +
        '<p class="geology-use-note">Farming reads the same fertility, chemistry and flood position: <b>Growth ×' + sample.agriculture.growthFactor.toFixed(2) + '</b>, <b>Depletion ×' + sample.agriculture.depletionFactor.toFixed(2) + '</b>. Building reads the same bearing strength and layer: <b>' + esc(construction.noteDe) + '</b></p>' +
        '<div class="geology-actions">' + actionButton(actions.map, 'MAP') + actionButton(actions.prospect, 'PROSPECT') + actionButton(actions.mine, 'MINE') + actionButton(actions.openMine, 'MINE') + actionButton(actions.explore, 'CAVE') + actionButton(actions.terrace, 'TERRACE') + actionButton(actions.drainage, 'DRAIN') + '</div>' +
        '<details class="geology-manifest"><summary>ALL 10 POINTS · 1.4.1–10</summary><div class="geology-point-grid">' + points + '</div><p class="command-note">All 10 points are implemented; the coloured points are the ones that currently apply to this soil area. Mapping, prospecting, mining, the mine, cave trips, terraces and drainage write into the bounded geology ledger; ore, stone and coal pay into the existing treasury, not into a second economy.</p></details>';

    const chemistryRow = (id, label, value, suffix, note) => '<span class="geology-chem" data-geology-chem="' + id + '" data-geology-chem-value="' + value + '"><small>' + esc(label) + '</small><b>' + value + esc(suffix || '') + '</b><i><em style="width:' + Math.max(2, Math.min(100, Number(value) || 0)) + '%"></em></i><em>' + esc(note || '') + '</em></span>';
    const soilPanel = '<div class="command-section-title">SOIL CHEMISTRY · pH, NUTRIENTS, HUMUS</div>' +
        '<div class="geology-chem-grid">' +
        chemistryRow('ph', 'pH VALUE', chemistry.ph, '', chemistry.phLabel) +
        chemistryRow('nitrogen', 'NITROGEN', chemistry.nitrogen, ' / 100', chemistry.limiting === 'Nitrogen' ? 'limiting' : '') +
        chemistryRow('phosphorus', 'PHOSPHORUS', chemistry.phosphorus, ' / 100', '') +
        chemistryRow('potassium', 'POTASSIUM', chemistry.potassium, ' / 100', '') +
        chemistryRow('humus', 'HUMUS', chemistry.humusPct, ' %', chemistry.limiting === 'Humus' ? 'limiting' : '') +
        chemistryRow('salinity', 'SALT', chemistry.salinity, ' / 100', chemistry.limiting === 'Salt' ? 'limiting' : '') +
        chemistryRow('compaction', 'COMPACTION', chemistry.compaction, ' / 100', chemistry.limiting === 'Compaction' ? 'limiting' : '') +
        chemistryRow('index', 'SOIL INDEX', chemistry.fertilityIndex, ' / 100', 'fertility from chemistry') +
        '</div>' +
        '<p class="command-note">' + esc(chemistry.noteDe) + ' lime need ' + chemistry.limeNeed + ' kg/ha. The chemistry is derived; only the treatments in the ledger are lasting.</p>' +
        '<div class="command-section-title">SOIL CARE · MEASURES WITH COST AND EFFECT</div>' +
        '<div class="geology-treatments">' + Object.values(treatments).map(treatmentButton).join('') + '</div>' +
        '<div class="geology-facts">' +
        '<span><small>EROSION</small><b>' + percent(erosion.risk) + ' · ' + esc(erosion.levelDe) + ' · ' + erosion.soilLossCmPerYear + ' cm/yr</b></span>' +
        '<span><small>FLOOD</small><b>' + (flood.floodplain ? 'Floodplain · ' : '') + percent(flood.risk) + ' · ' + esc(flood.levelDe) + ' · every ' + flood.returnYears + ' yr</b></span>' +
        '<span><small>TERRACES</small><b>' + (sample.terrace?.active ? 'active · ' + Math.round(sample.terrace.condition * 100) + '%' : 'none') + '</b></span>' +
        '<span><small>DRAINAGE</small><b>' + (sample.drainage?.active ? 'active · ' + Math.round(sample.drainage.condition * 100) + '%' : 'none') + '</b></span>' +
        '<span><small>SILT</small><b>' + sample.silt + ' / 5</b></span>' +
        '<span><small>MINING SCAR</small><b>' + Math.round(sample.scar * 100) + '%</b></span>' +
        '</div>' +
        '<p class="command-note">Treatments work for several years and age: fresh liming lifts pH more than an old one. Compost and green manure feed nitrogen and humus, gypsum lowers salt, marl binds clay and lime. All values flow into the same fertility the farm reads.</p>';

    const strataRows = sample.strata.layers.map(layer => '<div class="geology-stratum" data-geology-stratum="' + esc(layer.formationId) + '" data-geology-stratum-depth="' + layer.topM + '"><div class="geology-stratum__head"><b>' + esc(layer.labelDe) + '</b><small>' + esc(layer.age) + ' · ' + layer.topM + '–' + layer.bottomM + ' m · ' + layer.thicknessM + ' m</small></div><div class="geology-stratum__bar"><span style="width:' + Math.max(3, Math.min(100, Math.round(layer.thicknessM / Math.max(1, sample.strata.totalDepthM) * 100))) + '%"></span></div><p>' + esc(layer.lithology) + ' · hardness ' + Math.round(layer.hardness * 100) + '%' + (layer.aquifer ? ' · water-bearing' : '') + (layer.fossil ? ' · fossil: ' + esc(layer.fossil.labelDe) : '') + ' · ' + esc(layer.noteDe) + '</p></div>').join('');
    const fossilRows = sample.strata.fossils.length
        ? sample.strata.fossils.map(fossil => '<span class="geology-fossil" data-geology-fossil="' + esc(fossil.id) + '"><b>' + esc(fossil.labelDe) + '</b><small>' + esc(fossil.kind) + ' · ' + esc(fossil.noteDe) + '</small></span>').join('')
        : '<span class="command-note">No fossil is preserved in these layers. Mapping other regions fills the compendium.</span>';
    const strataPanel = '<div class="command-section-title">STRATA · ' + sample.strata.formationCount + ' FORMATIONS TO ' + sample.strata.totalDepthM + ' m</div>' +
        '<div class="geology-strata">' + strataRows + '</div>' +
        '<div class="geology-facts"><span><small>BEDROCK</small><b>' + esc(sample.strata.bedrock) + ' · from ' + sample.strata.bedrockDepthM + ' m</b></span><span><small>AQUIFER</small><b>' + (sample.strata.aquifer ? 'from ' + sample.strata.aquiferDepthM + ' m' : 'no yielding horizon') + '</b></span><span><small>FOSSILS</small><b>' + sample.strata.fossils.length + ' species' + '</b></span></div>' +
        '<div class="command-section-title">FOSSILS AND INDEX FINDS</div><div class="geology-fossils">' + fossilRows + '</div>' +
        '<div class="command-section-title">DEPOSIT IN THE STRATA</div>' +
        (deposit ? '<div class="geology-facts"><span><small>RAW MATERIAL</small><b>' + esc(deposit.labelDe) + ' · ' + esc(deposit.kind) + (deposit.vein ? ' · ore vein' : '') + '</b></span><span><small>RESERVE</small><b>' + deposit.remaining + ' ' + esc(deposit.unit) + (deposit.verified ? '' : ' · unsurveyed trace') + '</b></span><span><small>DEPTH</small><b>' + deposit.depthM + ' m</b></span><span><small>VALUE</small><b>' + deposit.value.toFixed(2) + ' × ' + esc(deposit.resource || '—') + '</b></span></div>' : '<p class="command-note">No deposit in the strata of this tile.</p>') +
        '<p class="command-note">The sequence is derived from province, tile hash and formation catalogue; it is not a second map. Every formation carries an age, lithology, hardness, water yield and possible fossils that pass into the compendium.</p>';

    const worksPanel = '<div class="command-section-title">LASTING MINES AND QUARRIES</div>' +
        (works ? '<article class="geology-works" data-geology-works="' + esc(works.kind) + '" data-geology-works-level="' + works.level + '" data-geology-works-condition="' + works.condition + '" data-geology-works-sealed="' + (works.sealed ? '1' : '0') + '"><div class="geology-works__head"><div><span class="special-biome-kicker">' + (works.kind === 'mine' ? 'MINE' : 'QUARRY') + ' · SINCE ' + works.openedYear + '</span><h4>' + (works.kind === 'mine' ? 'Shaft' : 'Quarry') + ' · ' + esc(works.mineral || deposit?.labelDe || 'deposit') + '</h4><p>' + (works.sealed ? 'The works are closed; the deposit no longer yields.' : 'Output once a year from the same finite deposit. Upgrades raise yearly output, wear lowers it.') + '</p></div><b class="geology-works__output">' + (works.sealed ? 0 : works.annualOutput) + '<small>' + esc(deposit?.unit || 't') + ' / YEAR</small></b></div><div class="geology-facts"><span><small>TIER</small><b>' + works.level + ' / 3</b></span><span><small>CONDITION</small><b>' + Math.round(works.condition * 100) + '%</b></span><span><small>RAISED</small><b>' + works.produced + ' ' + esc(deposit?.unit || 't') + '</b></span><span><small>REMAINING</small><b>' + (deposit ? deposit.remaining : 0) + ' ' + esc(deposit?.unit || 't') + '</b></span></div><div class="geology-actions">' + actionButton(actions.openMine, 'MINE') + actionButton(actions.upgradeMine, 'UPGRADE') + '<button type="button" class="command-choice geology-action" data-geology-action="repairMine" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '"' + (works.sealed || works.condition >= 0.9 ? ' disabled' : '') + ' title="' + esc(works.sealed ? 'Buried' : works.condition >= 0.9 ? 'In good condition' : 'Repair shaft and galleries') + '">REPAIR</button></div></article>'
            : '<article class="geology-works is-empty"><p class="command-note">No works stand on this tile. Prospect a deposit, then open a mine or a quarry; yearly output runs through the existing treasury.</p><div class="geology-actions">' + actionButton(actions.openMine, 'OPEN MINE') + '</div></article>') +
        (Array.isArray(state.geology?.history) ? (() => {
            const rows = state.geology.history.filter(entry => entry.action === 'work').slice(-6).reverse().map(entry => '<div class="geology-history-row"><span>Year ' + entry.year + '</span><p>' + esc(entry.note || entry.label) + '</p></div>').join('');
            return rows ? '<div class="command-section-title">WORKS CHRONICLE</div><div class="geology-history">' + rows + '</div>' : '';
        })() : '') +
        '<p class="command-note">A works consumes the reserve of the same deposit as hand mining. When the reserve is spent it closes; unmaintained works can collapse. There is no second raw-material economy: output pays stone or gold into the existing treasury.</p>';

    const chamberRows = cave ? cave.chambers.map(chamber => '<span class="geology-chamber' + (chamber.mapped ? ' is-mapped' : '') + '" data-geology-chamber="' + chamber.index + '" data-geology-chamber-depth="' + chamber.depthM + '" data-geology-chamber-mapped="' + (chamber.mapped ? '1' : '0') + '"><b>' + chamber.index + 1 + ' · ' + esc(chamber.labelDe) + '</b><small>' + chamber.depthM + ' m deep · ' + chamber.lengthM + ' m gallery · risk ' + Math.round(chamber.hazard * 100) + '%</small><em>' + (chamber.mapped ? 'MAPPED' : chamber.findLabelDe ? 'Find: ' + esc(chamber.findLabelDe) : 'unknown') + '</em></span>').join('') : '';
    const caveFinds = cave && cave.finds.length
        ? cave.finds.map(find => '<span class="geology-find"><b>' + esc(find.labelDe) + '</b><small>' + (Number(find.chamber) < 0 ? 'depth level ' + Math.abs(Number(find.chamber)) : 'chamber ' + (Number(find.chamber) + 1)) + ' · ' + find.amount + ' · year ' + find.year + '</small></span>').join('')
        : '<span class="command-note">No find recovered yet. Every chamber can carry a mineral, groundwater or a fossil.</span>';
    const cavePanel = '<div class="command-section-title">CAVE EXPEDITION · CHAMBER BY CHAMBER</div>' +
        (cave ? '<article class="geology-cave-deck" data-geology-cave-kind="' + esc(cave.kind) + '" data-geology-cave-mapped="' + cave.mapped + '" data-geology-cave-chambers="' + cave.chamberCount + '"><div class="geology-cave__head"><div><span class="special-biome-kicker">' + esc(cave.labelDe) + ' · ' + cave.lengthM + ' m · STABILITY ' + Math.round(cave.stability * 100) + '%</span><h4>' + esc(cave.labelDe) + ' · ' + cave.chamberCount + ' chambers</h4><p>' + esc(cave.noteDe) + '</p></div><b class="geology-cave__progress">' + cave.mapped + ' / ' + cave.chamberCount + '<small>MAPPED</small></b></div><div class="geology-chambers">' + chamberRows + '</div><div class="geology-actions">' + actionButton(actions.explore, 'EXPLORE CAVE') + '</div><div class="geology-finds"><small>RECOVERED FINDS</small>' + caveFinds + '</div></article>'
            : '<p class="command-note">No hollow on this tile. Caves form in limestone, sandstone and volcanic rock; prospecting another tile can open a run of chambers.</p>') +
        '<p class="command-note">A cave trip costs food, gold and wood and maps exactly one chamber. Every chamber has depth, length, its own risk and a possible find. Rockfall costs the load, not the life; the chamber stays surveyed.</p>';

    const chain = works ? works.chain : 1;
    const workMode = works ? works.mode : 'sell';
    const stockChip = (id, value) => '<span class="geology-good" data-geology-industry="' + esc(id) + '" data-geology-industry-value="' + Math.floor(Number(value) || 0) + '"><small>' + esc(GEOLOGY_GOODS[id]?.labelDe || id) + '</small><b>' + number(value) + '</b></span>';
    const industryRow = stockChip('metal', industry.metal) + stockChip('materials', industry.materials)
        + stockChip('fuel', industry.fuel) + stockChip('tools', industry.tools)
        + stockChip('arms', industry.arms) + stockChip('luxury', industry.luxury)
        + stockChip('knowledge', industry.knowledge);
    const oreRows = Object.entries(state.geology?.industry?.ore || {}).filter(([, value]) => Number(value) > 0)
        .map(([id, value]) => '<span class="geology-ore" data-geology-ore="' + esc(id) + '" data-geology-ore-value="' + value + '"><b>' + esc(GEOLOGY_MINERALS[id]?.labelDe || id) + '</b><small>' + esc(GEOLOGY_GOODS.ore.labelDe) + ' · ' + number(value) + ' units</small></span>').join('');
    const industryBlock = '<div class="command-section-title">REFINING · RAW MATERIAL, WORKSHOP, EFFECT</div>' +
        '<div class="geology-industry" data-geology-industry-total="' + (industry.tools + industry.materials + industry.arms) + '"><div class="geology-industry-grid">' + industryRow + '</div>' +
        (oreRows ? '<div class="geology-ore-list">' + oreRows + '</div>' : '<p class="command-note">No raw ore stored yet. Works in REFINE mode gather output here instead of selling it at once.</p>') +
        '<p class="command-note">Tools <b>build time ×' + industry.buildSpeed.toFixed(2) + '</b> · materials <b>build cost −' + Math.round(industry.buildDiscount * 100) + '%</b> · field growth <b>×' + industry.farmGrowth.toFixed(2) + '</b> · garrison <b>+' + Math.round(industry.militaryBonus * 100) + '%</b> · expeditions <b>+' + Math.round(industry.expeditionBonus * 100) + '%</b>. Stores wear each year; the chain must keep running.</p></div>';
    const chainAction = (action, label, enabled, reason, cost, extra = '') => '<button type="button" class="command-choice geology-action" data-geology-action="' + esc(action) + '" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '" ' + extra + (enabled ? '' : ' disabled') + ' title="' + esc(enabled ? label : reason) + '">' + esc(label) + (cost ? ' · ' + esc(costText(cost)) : '') + '</button>';
    const chainBlock = works && !works.restored ? '<article class="geology-chain" data-geology-works-chain="' + chain + '" data-geology-works-mode="' + esc(workMode) + '" data-geology-works-restored="' + (works.restored ? '1' : '0') + '"><div class="geology-chain__head"><div><span class="special-biome-kicker">CHAIN · TIER ' + chain + ' / 3</span><h4>' + (chain >= 3 ? 'Workshop' : chain >= 2 ? 'Smelter / stone saw' : 'Raw works') + ' · ' + (workMode === 'refine' ? 'REFINE' : 'SELL') + '</h4><p>' + (works.sealed ? 'The works are closed. Restoration returns the ground for the next use.' : chain >= 3 ? 'The workshop turns metal into tools and weapons; gems or salt become luxury goods. Without fuel the last stage stalls.' : chain >= 2 ? 'The smelter turns the finite output into metal, building material or fuel. A workshop is still missing.' : 'Output goes to the treasury as before. A smelter or stone saw opens refining without enlarging the deposit.') + '</p></div><b class="geology-works__output">' + (works.sealed ? 0 : works.annualOutput) + '<small>' + esc(deposit?.unit || 't') + ' / YEAR</small></b></div>' +
        '<div class="geology-facts"><span><small>SOLD</small><b>' + number(works.produced) + ' ' + esc(deposit?.unit || 't') + '</b></span><span><small>REFINED</small><b>' + number(works.refined) + ' units</b></span><span><small>SECURITY</small><b>' + Math.round((sample.security || 0) * 100) + '%</b></span><span><small>EVENTS</small><b>' + focusHazards.length + ' active</b></span></div>' +
        '<div class="geology-actions">' + chainAction('buildSmelter', 'BUILD SMELTER / SAW', !works.sealed && chain < 2, works.sealed ? 'Closed' : chain >= 2 ? 'Already built' : 'Build tier 2', GEOLOGY_LIMITS.smelterCost) +
        chainAction('buildWorkshop', 'BUILD WORKSHOP', !works.sealed && chain >= 2 && chain < 3, chain < 2 ? 'Tier 2 first' : 'Already built', GEOLOGY_LIMITS.workshopCost) +
        chainAction('setMode', 'SELL', !works.sealed && workMode !== 'sell', 'Mode already active', null, 'data-geology-mode="sell" ') +
        chainAction('setMode', 'REFINE', !works.sealed && chain >= 2 && workMode !== 'refine', chain < 2 ? 'Build the smelter first' : 'Mode already active', null, 'data-geology-mode="refine" ') +
        chainAction('restoreWorks', 'RESTORE', works.sealed, 'Works still running', { wood: 8, food: 6, gold: 5 }) +
        chainAction('secure', 'SECURE', sample.security < 0.75, 'Already well secured', GEOLOGY_LIMITS.securityCost) + '</div></article>'
        : works ? '<p class="command-note">These works are restored. Ground and soil recover; a new works needs a new prospect and a new decision.</p>' : '';
    const focusHazardBlock = focusHazards.length ? '<div class="geology-active-hazard" data-geology-active-hazard="' + esc(focusHazards[0].kind) + '"><b>' + esc(focusHazards[0].label) + ' · ACTIVE</b><small>' + esc(focusHazards[0].effectDe || focusHazards[0].note) + '</small><span>Restoration: ' + esc(costText(focusHazards[0].repairCost)) + '</span><div class="geology-actions">' + chainAction('repairHazard', 'RESTORE', true, '', focusHazards[0].repairCost) + chainAction('secure', 'SECURE PRECAUTIONS', sample.security < 0.75, 'Already well secured', GEOLOGY_LIMITS.securityCost) + '</div></div>' : '<p class="command-note">No active geological event on this ground. Precautions lower the risk before the next shock.</p>';

    const worksPanelV2 = chainBlock + industryBlock + focusHazardBlock + worksPanel;

    const caveDepth = cave ? sample.cave.depth : 0;
    const discoveries = Array.isArray(state.geology?.discoveries) ? state.geology.discoveries : [];
    const discoveryRows = discoveries.length ? discoveries.slice().reverse().map(entry => '<span class="geology-discovery" data-geology-discovery="' + esc(entry.id) + '"><b>' + esc(entry.labelDe) + '</b><small>Year ' + entry.year + ' · ' + entry.x + ':' + entry.y + (entry.chamber < 0 ? ' · depth level ' + (-entry.chamber) : ' · chamber ' + (entry.chamber + 1)) + '</small><em>' + esc(entry.noteDe) + '</em></span>').join('') : '<span class="command-note">No underground find yet. Every mapped chamber and every depth level can carry a find; the compendium keeps it for good.</span>';
    const depthBlock = cave ? '<div class="geology-deep" data-geology-cave-depth="' + caveDepth + '" data-geology-cave-max-depth="' + cave.maxDepth + '"><div class="geology-deep__head"><div><span class="special-biome-kicker">DEEP RESEARCH · LEVEL ' + caveDepth + ' / ' + cave.maxDepth + '</span><h4>Below the last chamber</h4><p>Only when all ' + cave.chamberCount + ' chambers are mapped can you dig deeper. Every level costs equipment and can bring a find, but also a collapse.</p></div><b class="geology-works__output">' + caveDepth + '<small>OF ' + cave.maxDepth + '</small></b></div><div class="geology-actions">' + chainAction('deepen', 'DIG DEEPER', cave.mapped >= cave.chamberCount && caveDepth < cave.maxDepth, cave.mapped < cave.chamberCount ? 'Map all chambers first' : 'Deepest level reached', GEOLOGY_LIMITS.deepCaveCost) + '</div></div>' : '';
    const discoveryBlock = '<div class="command-section-title">FINDS UNDER THE EARTH · ' + discoveries.length + ' / ' + compendium.manifest.discoveries + '</div>' +
        '<div class="geology-discoveries" data-geology-discoveries="' + discoveries.length + '">' + discoveryRows + '</div>';
    const cavePanelV2 = depthBlock + cavePanel + discoveryBlock;

    const tradeOfferRows = trade.offers.length ? trade.offers.map(offer => '<article class="geology-trade-offer' + (offer.local ? ' is-local' : '') + '" data-geology-offer="' + esc(offer.regionId + ':' + offer.mineralId) + '" data-geology-offer-local="' + (offer.local ? '1' : '0') + '"><div class="geology-trade-offer__head"><div><span class="special-biome-kicker">' + esc(offer.labelDe) + ' · ' + offer.distance + ' TILES</span><h4>' + esc(offer.mineralLabelDe) + (offer.local ? ' · HERE TOO' : ' · THERE ONLY') + '</h4><p>' + esc(offer.noteDe) + '</p></div></div><div class="geology-trade-prices"><span><small>IMPORT</small><b>' + money(offer.importPrice) + ' G / UNIT</b></span><span><small>EXPORT</small><b>' + money(offer.exportPrice) + ' G / UNIT</b></span></div><div class="geology-actions"><button type="button" class="command-choice geology-action" data-geology-action="trade" data-geology-region="' + esc(offer.regionId) + '" data-geology-mineral="' + esc(offer.mineralId) + '" data-geology-direction="import" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '">IMPORT · ' + money(offer.importPrice * 5) + ' G / 5</button><button type="button" class="command-choice geology-action" data-geology-action="trade" data-geology-region="' + esc(offer.regionId) + '" data-geology-mineral="' + esc(offer.mineralId) + '" data-geology-direction="export" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '">EXPORT · ' + money(offer.exportPrice * 5) + ' G / 5</button></div></article>').join('') : '<p class="command-note">No neighbouring region in reach. Another soil area may lie closer to a trade road.</p>';
    const contractRows = trade.contracts.filter(entry => entry.status === 'active').map(entry => '<div class="geology-contract" data-geology-contract="' + esc(entry.id) + '" data-geology-contract-status="' + esc(entry.status) + '"><div><b>' + esc(entry.direction === 'import' ? 'IMPORT · ' : 'EXPORT · ') + esc(entry.regionLabelDe) + '</b><small>' + esc(entry.labelDe) + ' · ' + entry.amount + ' / YEAR · ' + money(entry.price) + ' G · UNTIL ' + entry.endYear + ' · DELIVERED ' + entry.delivered + '</small><em>' + esc(entry.lastNote) + '</em></div><button type="button" class="command-choice geology-action" data-geology-action="cancelTrade" data-geology-contract="' + esc(entry.id) + '" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '">CANCEL</button></div>').join('');
    const tradeHistory = trade.history.length ? trade.history.map(entry => '<div class="geology-history-row"><span>Year ' + entry.year + '</span><p>' + esc(entry.note || entry.label) + '</p></div>').join('') : '<p class="command-note">No delivery yet. A contract delivers once a year; two missed years end it.</p>';
    const tradePanel = '<div class="command-section-title">FAR TRADE · ' + esc(trade.currentRegion.labelDe) + ' · ' + trade.active + ' / ' + trade.limit + ' CONTRACTS</div>' +
        '<p class="command-note">Your works must stand on <b>REFINE</b> so raw ore exists for exports. Imports fill gaps your own region cannot cover; the price drifts each year. A contract binds gold, but no second currency.</p>' +
        '<div class="geology-trade-offers">' + tradeOfferRows + '</div>' +
        '<div class="command-section-title">RUNNING CONTRACTS</div><div class="geology-contracts">' + (contractRows || '<p class="command-note">No running contract. At most ' + trade.limit + ' at once; imports cost gold per year, exports need the raw material in store.</p>') + '</div>' +
        industryBlock + '<div class="command-section-title">TRADE CHRONICLE</div><div class="geology-history">' + tradeHistory + '</div>' +
        '<p class="command-note">The regions are the same provinces as in the soil and strata decks. This deck is not a second map and not a second economy: it moves the same bounded deposits through gold and the existing ledger.</p>';

    const compendiumGroups = [
        ['soils', 'SOILS'], ['regions', 'REGIONS'], ['formations', 'FORMATIONS'],
        ['minerals', 'MINERALS'], ['fossils', 'FOSSILS'], ['caves', 'CAVES'],
        ['discoveries', 'DEEP FINDS'],
    ].map(([id, label]) => {
        const entries = compendium[id] || [];
        const chips = entries.length ? entries.map(entry => '<span class="geology-compendium-entry" data-geology-compendium-entry="' + esc(entry.id) + '"><b>' + esc(entry.labelDe) + '</b></span>').join('') : '<span class="command-note">Nothing mapped yet.</span>';
        return '<div class="geology-compendium-group" data-geology-compendium="' + id + '"><div class="geology-compendium-group__head"><small>' + label + '</small><b>' + entries.length + ' / ' + compendium.manifest[id] + '</b></div><div class="geology-compendium-list">' + chips + '</div></div>';
    }).join('');
    const hazards = Array.isArray(state.geology?.hazards) ? state.geology.hazards.slice().reverse().map(entry => '<div class="geology-hazard' + (entry.active ? ' is-active' : '') + '" data-geology-hazard="' + esc(entry.kind) + '" data-geology-hazard-active="' + (entry.active ? '1' : '0') + '"><span>Year ' + entry.year + ' · ' + entry.x + ':' + entry.y + (entry.active ? ' · ACTIVE' : ' · restored ' + (entry.repairedYear || '')) + '</span><p><b>' + esc(entry.label) + '</b> ' + esc(entry.note) + '</p><small>' + esc(entry.preventionDe || '') + '</small>' + (entry.active ? '<div class="geology-actions"><button type="button" class="command-choice geology-action" data-geology-action="repairHazard" data-geology-x="' + entry.x + '" data-geology-y="' + entry.y + '">RESTORE · ' + esc(costText(entry.repairCost)) + '</button></div>' : '') + '</div>').join('') : '';
    const questRows = quests.map(entry => '<article class="geology-quest' + (entry.status === 'resolved' ? ' is-resolved' : entry.status === 'available' ? ' is-available' : '') + '" data-geology-quest="' + esc(entry.id) + '" data-geology-quest-status="' + esc(entry.status) + '"><div class="geology-quest__head"><div><span class="special-biome-kicker">CONTRACT · ' + esc(entry.targetKind === 'discoveries' ? 'FINDS' : entry.targetKind === 'workshops' ? 'WORKSHOPS' : 'CONTRACTS') + ' · ' + Math.min(entry.target, entry.progress) + ' / ' + entry.target + '</span><h4>' + esc(entry.labelDe) + '</h4><p>' + esc(entry.descriptionDe) + '</p></div><b class="geology-works__output">' + Math.min(entry.target, entry.progress) + '<small>OF ' + entry.target + '</small></b></div>' +
        (entry.status === 'resolved' ? '<p class="geology-result is-ok">Decided in year ' + (entry.resolvedYear || entry.year) + ' · ' + esc(entry.choices.find(choice => choice.id === entry.choice)?.labelDe || entry.choice || '') + '</p>' : '<div class="geology-actions">' + entry.choices.map(choice => '<button type="button" class="command-choice geology-action" data-geology-action="quest" data-geology-quest-id="' + esc(entry.id) + '" data-geology-choice="' + esc(choice.id) + '" data-geology-x="' + focus.x + '" data-geology-y="' + focus.y + '"' + (entry.status === 'available' ? '' : ' disabled') + ' title="' + esc(choice.noteDe) + '">' + esc(choice.labelDe) + '</button>').join('') + '</div>') + '</article>').join('');
    const discoveryPanel = '<div class="command-section-title">FINDS UNDER THE EARTH · ' + compendium.counts.discoveries + ' / ' + compendium.manifest.discoveries + '</div><div class="geology-discoveries" data-geology-discoveries="' + compendium.counts.discoveries + '">' + discoveryRows + '</div>' +
        '<div class="command-section-title">CONTRACTS · DECISIONS WITH CONSEQUENCES</div><div class="geology-quests">' + (questRows || '<p class="command-note">No contract yet. Two finds, three workshops or two contracts open the first.</p>') + '</div>';
    const compendiumPanel = '<div class="command-section-title">COMPENDIUM · ' + compendium.total + ' / ' + compendium.manifestTotal + ' ENTRIES</div>' +
        '<div class="geology-compendium-summary"><div><small>GATHERED</small><strong>' + compendium.total + '</strong></div><div><small>SOILS</small><strong>' + compendium.counts.soils + ' / ' + compendium.manifest.soils + '</strong></div><div><small>FORMATIONS</small><strong>' + compendium.counts.formations + ' / ' + compendium.manifest.formations + '</strong></div><div><small>FOSSILS</small><strong>' + compendium.counts.fossils + ' / ' + compendium.manifest.fossils + '</strong></div><div><small>DEEP FINDS</small><strong>' + compendium.counts.discoveries + ' / ' + compendium.manifest.discoveries + '</strong></div></div>' +
        '<div class="geology-compendium">' + compendiumGroups + '</div>' + discoveryPanel +
        '<div class="command-section-title">HAZARDS AND MINING CHRONICLE</div><div class="geology-hazards">' + (hazards || '<p class="command-note">No geological hazard in the ledger. Unmaintained mines and unstable slopes remain the two real risks.</p>') + '</div>' +
        '<p class="command-note">The compendium gathers soils, regions, formations, fossils, minerals, cave types and deep finds. It is capped at 64 entries per group and grows only through mapping, prospecting, works, cave trips and deep research — no passive map scan.</p>';

    return '<div class="command-section-title">1.4 · GEOLOGY AND SOIL</div>' +
        '<div class="geology-tabs" role="tablist" aria-label="Geology decks">' +
        tab('overview', 'OVERVIEW', survey.implementedCount + '/10') +
        tab('soil', 'SOIL', chemistry.fertilityIndex) +
        tab('strata', 'LAYERS', sample.strata.formationCount) +
        tab('works', 'MINES', works ? (works.chain + '/3') : '—') +
        tab('caves', 'CAVES', cave ? cave.mapped + '/' + cave.chamberCount : '—') +
        tab('trade', 'TRADE', trade.active + '/' + trade.limit) +
        tab('compendium', 'COMPENDIUM', compendium.total) +
        '</div>' +
        '<article class="geology-survey" data-geology="' + esc(sample.soil.id) + '" data-geology-region="' + esc(sample.region.id) + '" data-geology-tile="' + focus.x + ':' + focus.y + '" data-geology-floodplain="' + (flood.floodplain ? "1" : "0") + '" data-geology-chem="' + chemistry.fertilityIndex + '">' +
        panel('overview', overview) +
        panel('soil', soilPanel) +
        panel('strata', strataPanel) +
        panel('works', worksPanelV2) +
        panel('caves', cavePanelV2) +
        panel('trade', tradePanel) +
        panel('compendium', compendiumPanel) +
        latest +
        '</article>';
}

function advanceVegetationScan(scan, limit = VEGETATION_SURVEY_SLICE) {
    let processed = 0;
    while (scan.oy <= scan.radius && processed < limit) {
        const tx = Math.floor(scan.x) + scan.ox;
        const ty = Math.floor(scan.y) + scan.oy;
        if (tx >= 0 && ty >= 0 && tx < scan.W && ty < scan.H) {
            const profile = vegetationDensityAt(tx + 0.5, ty + 0.5, scan.options);
            if (scan.ox === 0 && scan.oy === 0) scan.sample = profile;
            if (!scan.seenBands.has(profile.band)) {
                scan.seenBands.set(profile.band, {
                    x: tx, y: ty, band: profile.band, label: profile.label,
                    labelDe: profile.labelDe, density: profile.density,
                    habitat: profile.habitat, habitatLabel: profile.habitatLabel,
                    colour: profile.palette
                });
            }
        }
        scan.ox += scan.step;
        if (scan.ox > scan.radius) {
            scan.ox = -scan.radius;
            scan.oy += scan.step;
        }
        processed++;
    }
    return scan.oy > scan.radius;
}

function finishVegetationScan(scan) {
    // The strided scan always includes the centre tile. The fallback keeps an
    // unusual out-of-bounds focus coherent without publishing a partial read.
    const sample = scan.sample || vegetationDensityAt(scan.x, scan.y, scan.options);
    return {
        version: VEGETATION_DENSITY_VERSION,
        manifestCount: VEGETATION_REQUIREMENTS.length,
        implementedCount: VEGETATION_REQUIREMENTS.length,
        structureFacetCount: VEGETATION_STRUCTURE_FACETS.length,
        bandCount: VEGETATION_DENSITY_BANDS.length,
        active: true,
        tile: { x: Math.floor(scan.x), y: Math.floor(scan.y) },
        sample,
        bands: VEGETATION_DENSITY_BANDS.map((entry, index) => scan.seenBands.get(index) || null),
        requirements: sample.requirements,
        requirementIds: sample.requirementIds,
        structure: sample.structure,
        microhabitats: sample.microhabitats,
        microhabitatLabels: sample.microhabitatLabels,
        label: sample.label + " · " + sample.habitatLabel,
        labelDe: sample.labelDe + " · " + sample.habitatLabelDe
    };
}

// The stepper refresh still needs one string, while the staged panel consumes
// the same markup as separate thunks. The summary, survey bands, live readings
// and manifest get their own parts so neither generation nor parsing lands in
// one long task on a low-end device.
function vegetationDensitySectionParts(survey = null) {
    const data = { supplied: survey };
    const resolved = () => {
        if (data.current) return data.current;
        if (data.supplied) {
            data.current = data.supplied;
            return data.current;
        }
        const scan = createVegetationScan();
        while (!advanceVegetationScan(scan, Infinity)) { /* complete the strided sample */ }
        data.current = finishVegetationScan(scan);
        return data.current;
    };
    const focus = surveyFocus || {
        x: Math.floor((Number(state.worldW) || 1) / 2),
        y: Math.floor((Number(state.worldH) || 1) / 2),
    };
    return [
        () => { resolved(); return ""; },
        () => {
            if (data.prefix) return data.prefix;
            const current = resolved();
            const sample = current.sample;
            data.prefix = '<div class="command-section-title">1.2.18 · VEGETATION DENSITY IN THE BIOME</div>' +
                '<div class="vegetation-summary"><div><small>IMPLEMENTED</small><strong>' + current.implementedCount + ' / 70</strong></div><div><small>DENSITY TIERS</small><strong>' + current.bandCount + '</strong></div><div><small>ACTIVE ON TILE</small><strong>' + (sample?.activeCount || 0) + ' / 70</strong></div><div><small>HABITAT</small><strong>' + esc(sample?.habitatLabelDe || "—") + '</strong></div></div>';
            return data.prefix;
        },
        () => {
            if (data.survey) return data.survey;
            const current = resolved();
            const sample = current.sample;
            const bandCells = current.bands.map((entry, index) => entry
                ? '<span class="vegetation-band is-present" style="--veg-band:' + esc(entry.colour) + '" data-vegetation-band="' + index + '"><b>' + (index + 1) + '</b><small>' + esc(entry.labelDe || entry.label) + '</small><em>' + Math.round(entry.density * 100) + '%</em></span>'
                : '<span class="vegetation-band is-empty" data-vegetation-band="' + index + '"><b>' + (index + 1) + '</b><small>not nearby</small><em>—</em></span>').join("");
            const focusLabel = sample ? sample.labelDe + ' · ' + sample.habitatLabelDe : 'No vegetation';
            data.survey = '<article class="vegetation-survey" data-vegetation-density="' + (sample?.band ?? 0) + '" data-vegetation-tile="' + focus.x + ':' + focus.y + '">' +
                '<div class="vegetation-survey__head"><div><span class="special-biome-kicker">LOCAL DENSITY · TIER ' + ((sample?.band ?? 0) + 1) + ' / 5</span><h4>' + esc(focusLabel) + '</h4><p>' + (sample ? 'Connected groups, gaps and islands at ' + Math.round(sample.density * 100) + '% density. Canopy ' + Math.round(sample.canopy * 100) + '%, understory ' + Math.round(sample.understory * 100) + '%, light ' + Math.round(Number(sample.drivers?.find(driver => driver.id === "sunlight")?.value || 0) * 100) + '%.' : 'No vegetation density on this tile.') + '</p></div><div class="vegetation-survey__density"><b>' + Math.round((sample?.density || 0) * 100) + '%</b><small>DENSITY</small></div></div>' +
                '<div class="vegetation-bands">' + bandCells + '</div>' +
                '<div class="vegetation-focus"><small>SURVEY TILE</small><strong>' + focus.x + ' · ' + focus.y + '</strong><span>PREV/NEXT above also steers this sample.</span></div>';
            return data.survey;
        },
        () => {
            if (data.structure) return data.structure;
            const current = resolved();
            const sample = current.sample;
            const percent = value => Math.round((Number(value) || 0) * 100) + "%";
            const facets = sample ? vegetationStructureFacets(sample) : [];
            data.structure = '<div class="vegetation-structure"><small>STRUKTUR & MIKROHABITATE · 18 ZUSATZMASSE</small><div class="vegetation-facets">' +
                facets.map(facet => '<span data-vegetation-facet="' + esc(facet.id) + '"><small>' + esc(facet.labelDe || facet.label) + '</small><b>' + percent(facet.value) + '</b></span>').join("");
            return data.structure;
        },
        () => {
            if (data.microhabitats !== undefined) return data.microhabitats;
            const sample = resolved().sample;
            const labels = (sample?.microhabitatLabels || []).map(label => '<span data-vegetation-microhabitat>' + esc(label) + '</span>').join("");
            data.microhabitats = (labels ? '<div class="vegetation-microhabitats">' + labels + '</div>' : '') + '</div>';
            return data.microhabitats;
        },
        () => {
            if (data.drivers) return data.drivers;
            const sample = resolved().sample;
            const percent = value => Math.round((Number(value) || 0) * 100) + "%";
            data.drivers = '<div class="vegetation-drivers">' + (sample ? sample.drivers.map(driver => '<span data-vegetation-driver="' + esc(driver.id) + '">' + esc(driver.labelDe || driver.label) + ' <b>' + (typeof driver.value === "number" ? percent(driver.value) : esc(driver.value)) + '</b></span>').join("") : "") + '</div>';
            return data.drivers;
        },
        () => {
            if (data.effects) return data.effects;
            const sample = resolved().sample;
            const percent = value => Math.round((Number(value) || 0) * 100) + "%";
            data.effects = '<div class="vegetation-effects">' + (sample ? sample.effects.map(effect => '<span data-vegetation-effect="' + esc(effect.id) + '">' + esc(effect.labelDe || effect.label) + ' <b>' + percent(effect.value) + '</b></span>').join("") : "") + '</div>';
            return data.effects;
        },
        () => {
            if (data.samples) return data.samples;
            const current = resolved();
            data.samples = '<div class="vegetation-samples">' + current.bands.filter(Boolean).slice(0, 5).map(entry => '<span data-vegetation-sample="' + entry.x + ':' + entry.y + '"><b>' + esc(entry.labelDe || entry.label) + '</b><small>' + entry.x + ' · ' + entry.y + ' · ' + Math.round(entry.density * 100) + '%</small></span>').join("") + '</div>';
            return data.samples;
        },
        () => '<details class="vegetation-manifest"><summary>ALLE 70 PUNKTE · 1.2.18.1–70</summary><div class="vegetation-point-grid">',
        ...Array.from({ length: Math.ceil(VEGETATION_REQUIREMENTS.length / 18) }, (_, chunk) => () => {
            const sample = resolved().sample;
            return VEGETATION_REQUIREMENTS.slice(chunk * 18, chunk * 18 + 18).map(entry => '<span class="' + (sample?.requirements?.includes(Number(entry.id.split(".").pop())) ? "is-active" : "") + '" data-vegetation-point="' + esc(entry.id) + '">' + esc(entry.id) + ' · ' + esc(entry.labelDe || entry.label) + '</span>').join("");
        }),
        () => '</div><p class="command-note">All 70 points are implemented; the coloured points are the ones that currently apply to the chosen tile. Above them stand 18 extra structural measures and the detected microhabitats, drawn from the same relief, forest and moisture profile.</p></details>' +
            '</article>',
    ];
}

function vegetationDensitySection(survey = null) {
    return joinParts(vegetationDensitySectionParts(survey));
}

// The rare-biome atlas carries a snapshot build plus five independent blocks.
// The plain renderer joins them; the staged panel gives each block its own
// prepared part so no single task builds the summary, decisions, goods, wonders
// and journal together.
function specialBiomeSectionParts() {
    const late = { snapshot: null };
    const ready = () => late.snapshot || (late.snapshot = getSpecialBiomeSnapshot());
    return [
        () => {
            ready();
            return "";
        },
        () => {
            const snapshot = ready();
            return '<div class="command-section-title">1.2.16 · FANTASTIC &amp; RARE BIOMES</div>' +
                '<div class="special-biome-summary"><div><small>ATLAS WONDERS</small><strong>' + snapshot.manifestCount + '</strong></div><div><small>FAMILIES CHARTED</small><strong>' + snapshot.knownFamilies.length + ' / 9</strong></div><div><small>REGIONS FOUND</small><strong>' + snapshot.summary.discovered + ' / ' + snapshot.summary.total + '</strong></div><div><small>ATTUNED</small><strong>' + snapshot.summary.attuned + '</strong></div><div><small>RARE GOODS YIELDED</small><strong>' + number(snapshot.totalYield) + '</strong></div></div>' +
                couplingInfluenceCard(snapshot);
        },
        () => {
            const snapshot = ready();
            return '<div class="command-section-title">ROYAL ATLAS DECISIONS</div><div class="special-decisions"><div><div class="special-decisions__label">QUEST HOOKS</div>' + (snapshot.quests.quests.length ? snapshot.quests.quests.slice(0, 4).map(quest => questCard(quest, snapshot)).join("") : '<p class="command-note">A discovery opens a survey; attuning a region opens its rite.</p>') + '</div><div><div class="special-decisions__label">QUEST FOLLOW-UPS · ' + (snapshot.quests.followUps?.open || 0) + ' OPEN / ' + (snapshot.quests.followUps?.armed || 0) + ' ARMED</div>' + (snapshot.quests.followUps?.followUps.length ? snapshot.quests.followUps.followUps.slice(0, 4).map(followUp => followUpCard(followUp, snapshot)).join("") : '<p class="command-note">Completing a survey, rite or omen opens one authored follow-up. Answer it before its annual deadline.</p>') + '</div><div><div class="special-decisions__label">BLIGHT ADMINISTRATION</div>' + blightDecisionCard(snapshot.blightDecision, snapshot) + '</div></div>';
        },
        () => {
            const snapshot = ready();
            const familyRows = Object.values(snapshot.regions.reduce((families, region) => {
                if (!families[region.family]) families[region.family] = { label: region.familyLabel, total: 0, found: 0 };
                families[region.family].total++;
                if (region.discovered) families[region.family].found++;
                return families;
            }, {})).map(family => '<div class="special-family-row"><span>' + esc(family.label) + '</span><b>' + family.found + ' / ' + family.total + '</b></div>').join("");
            const goods = snapshot.rareGoods.map(rareGoodCard).join("");
            return '<div class="special-biome-layout"><div><div class="command-section-title">RARE GOODS &amp; CROWN TRADE</div><div class="special-goods">' + goods + '</div><p class="command-note">Three units of a region\'s rare good permanently attune it. Goods can also be sold for gold; the price is real income, not a cosmetic counter.</p></div><div><div class="command-section-title">THE NINE FAMILIES</div><div class="special-family-list">' + familyRows + '</div><p class="command-note">Every family has its own terrain tint, landmarks, rare good, boon and hazard. Discovery is driven by exploring the map, not by a menu purchase.</p></div></div>';
        },
        () => {
            const snapshot = ready();
            const regions = snapshot.regions.filter(region => region.discovered);
            const cards = regions.length
                ? regions.slice(0, 12).map(specialBiomeCard).join("")
                : '<p class="command-note">No rare biome has entered the royal survey. Explore farther from the heart: the atlas hides nine families and one hundred distinct wonders in total.</p>';
            return '<div class="command-section-title">CHARTED WONDERS</div><div class="special-biome-grid">' + cards + '</div>';
        },
        () => {
            const snapshot = ready();
            const history = snapshot.history.length
                ? snapshot.history.slice(0, 6).map(entry => '<div class="special-history-row"><span>YEAR ' + entry.year + '</span><p>' + esc(entry.text) + '</p></div>').join("")
                : '<p class="command-note">No rare-good trade or attunement has been recorded yet.</p>';
            return '<div class="command-section-title">ROYAL ATLAS JOURNAL</div><div class="special-history">' + history + '</div>' +
                '<p class="command-note">The atlas is bounded to twelve regions, a one-byte tile map and at most ten landmark anchors per region. Yields and hazards settle once a year; discovery checks every two hundred ticks. Blighted regions must be cleansed before they can be attuned.</p>';
        }
    ];
}

function specialBiomeSection() {
    return specialBiomeSectionParts().map(part => part()).join("");
}



function chunkRows(rows, size) {
    const chunks = [];
    for (let index = 0; index < rows.length; index += size) chunks.push(rows.slice(index, index + size));
    return chunks;
}

// The staged hydrator understands continuations; synchronous callers still need
// one byte-identical string. Expand a part, its html thunk and any continued
// parts in the same order the hydrator mounts them.
function expandPart(part) {
    const value = typeof part === "function" ? part() : part;
    const html = typeof value === "string" ? value
        : typeof value?.html === "function" ? value.html() : value?.html || "";
    const more = Array.isArray(value?.more) ? value.more : [];
    return html + (more.length ? more.map(expandPart).join("") : "");
}

function joinParts(parts) {
    return parts.map(expandPart).join("");
}

// The Explore deck combines eight landmark cards with three independent
// surveys. Building the whole markup in the click task measured too long on a
// low-end phone, so the same content is exposed as bounded parts: each part is
// one small card slice or one reference block. The plain renderer joins them
// for callers that still expect one string; the management deck hands the
// functions to the staged hydrator instead.
export function renderExpeditionsPanelParts() {
    if (!state.hasStarted) {
        return [() => intro("THE WILDS BEYOND THE WALLS", "Awaiting the realm", "Landmarks, leaders and supplies become available when a campaign begins.") +
            '<div class="command-note">Found a realm and let its first day pass. The survey then seeds eight landmarks across the world.</div>'];
    }
    const late = { snapshot: null, transitionParts: null, vegetationScan: null, vegetationParts: null, treeParts: null };
    // The snapshot is taken once, in the first prepared part, so every later
    // part reads the same survey even when they are spread across frames.
    const ready = () => late.snapshot || (late.snapshot = getExpeditionSnapshot());
    const transitionParts = () => late.transitionParts || (late.transitionParts = transitionBiomeSectionParts());
    return [
        // Snapshot acquisition, the intro and the summary each get their own
        // prepared part: the old opening part built all three in one 22 ms task.
        () => { ready(); return ""; },
        () => intro("THE WILDS BEYOND THE WALLS", "Royal expeditions", "Eight seeded landmarks lie outside the settlement. A named resident leads one party at a time; their command, learning, care and trade skills, the supply level and the site's danger decide what returns. Studying or quarantining a blight decree places one bounded follow-up order on a landmark; the next successful visit closes that chain. The party reveals the map when it arrives, can be wounded, and feeds real resources, prestige, memories and the chronicle."),
        () => {
            const snapshot = late.snapshot;
            return '<div class="command-summary"><div><small>LANDMARKS</small><strong>' + snapshot.stats.sites + '</strong></div><div><small>SURVEYED</small><strong>' + snapshot.stats.known + '</strong></div><div><small>FOLLOW-UPS READY</small><strong>' + snapshot.stats.chainReady + '</strong></div><div><small>CHAINS CLOSED</small><strong>' + snapshot.stats.chainClosed + '</strong></div><div><small>PARTIES RETURNED</small><strong>' + snapshot.stats.completed + '</strong></div><div><small>FRAGMENTS RECOVERED</small><strong>' + snapshot.stats.discoveries + '</strong></div></div>';
        },
        // Prompt 7 world survey sits right under the intro and the landmark
        // summary: a player opening Explore must meet the charting, scouting
        // and discovery deck without scrolling past the older survey tools.
        ...explorationSectionParts(),
        () => '<div class="command-section-title">THE ROYAL SURVEY</div>' + activeCard(ready().active),
        () => {
            const snapshot = ready();
            const leaderOptions = snapshot.candidates.map(candidate => '<option value="' + esc(candidate.personId) + '">' + esc(candidate.name) + ' · ' + esc(candidate.role) + ' · skill ' + candidate.skill + '</option>').join("");
            const supplyOptions = snapshot.supplies.map(supply => '<option value="' + esc(supply.id) + '">' + esc(supply.label) + ' · ' + supply.food + ' food + ' + supply.gold + ' gold</option>').join("");
            return '<div class="command-section-title">EQUIP THE NEXT PARTY</div><div class="expedition-controls"><label>NAMED LEADER<select id="expedition-leader-select" aria-label="Choose the expedition leader"><option value="">Choose an adult resident…</option>' + leaderOptions + '</select></label><label>SUPPLY LEVEL<select id="expedition-supply-select" aria-label="Choose expedition supplies">' + supplyOptions + '</select></label><p>Food and gold are paid on departure; distance adds a small food surcharge. A light pack is cheaper but riskier. A grand equipage carries rope, medicine, mules and a surveyor.</p></div>' +
                (snapshot.candidates.length ? "" : '<p class="command-note"><strong>NO LEADER AVAILABLE.</strong> Every named adult is already away, deceased or serving as the sovereign. A royal expedition needs a living resident, not an anonymous unit.</p>');
        },
        '<div class="command-section-title">THE EIGHT LANDMARKS</div><div class="expedition-grid">',
        // Eight landmark cards are a single bounded section. Four smaller
        // inserts changed the grid's scroll extent four times and forced a
        // repeated whole-dialog layout at 4x CPU; one insert keeps the exact
        // markup and gives Chromium one size invalidation to settle.
        ...chunkRows(Array.from({ length: 8 }), 8).map((_, index) => () => {
            const snapshot = ready();
            return {
                into: ".expedition-grid",
                html: snapshot.sites.slice(index * 8, index * 8 + 8).map(site => siteCard(site, snapshot.active, snapshot.candidates.length > 0)).join("")
            };
        }),
        // Discovered frontier atlas landmarks (the exploration ledger's site
        // roster) are royal targets too: the same card, leader and supply path
        // sends the party to the frontier coordinates and records the find in
        // the one exploration ledger.
        () => '<div class="command-section-title">FRONTIER LANDMARKS</div><p class="exploration-progress-note">Discovered frontier sites from the world survey are royal targets too. A party sent to one travels to its frontier coordinates, reveals the ground on arrival and records the find with the eight heartland landmarks.</p><div class="expedition-grid expedition-grid--frontier" data-frontier-landmarks></div>',
        ...chunkRows(Array.from({ length: 8 }), 4).map((_, index) => () => {
            const snapshot = ready();
            const targets = snapshot.frontierTargets || [];
            return {
                into: ".expedition-grid--frontier",
                html: index === 0 && !targets.length
                    ? '<p class="command-note">No frontier landmark is known yet. Chart regions or walk the frontier map to discover frontier sites; they appear here as royal targets.</p>'
                    : targets.slice(index * 4, index * 4 + 4).map(site => siteCard(site, snapshot.active, snapshot.candidates.length > 0)).join("")
            };
        }),
        () => {
            const snapshot = ready();
            const history = snapshot.history.length
                ? snapshot.history.slice(0, 10).map(entry => '<div class="expedition-history__row" data-expedition-history="' + esc(entry.id) + '"><span class="expedition-history__year">YEAR ' + entry.year + '</span><div><strong>' + esc(entry.title) + '</strong><small>' + esc(entry.leaderName) + ' · ' + esc(entry.siteName) + ' · ' + tierLabel(entry.tier) + (Object.keys(entry.loot).length ? ' · ' + esc(Object.entries(entry.loot).map(([key, value]) => value + " " + key).join(" · ")) : " · no recovered goods") + '</small></div></div>').join("")
                : '<p class="command-note">No expedition has returned yet. The first report will appear here.</p>';
            return '</div><div class="command-section-title">RETURNED REPORTS</div><div class="expedition-history">' + history + '</div>';
        },
        () => {
            const snapshot = ready();
            const lore = snapshot.lore.length
                ? snapshot.lore.slice(0, 5).map(entry => '<article class="expedition-lore" data-expedition-lore="' + esc(entry.id) + '"><span class="expedition-kicker">' + esc(entry.siteName) + ' · YEAR ' + entry.year + '</span><h4>' + esc(entry.title) + '</h4><p>' + esc(entry.text) + '</p></article>').join("")
                : '<p class="command-note">No written discovery has been recovered. Successful expeditions bring back a fragment for the royal archive.</p>';
            return '<div class="command-section-title">FRAGMENTS & MAPS</div><div class="expedition-lore-list">' + lore + '</div>';
        },
        // Both surveys sample many expensive terrain profiles. The scan start,
        // each slice and each markup block get their own prepared part so the
        // staged panel never samples, joins or parses a large block at once.
        ...Array.from({ length: surveyScanPartCount() }, () => () => {
            advanceSurveyScan();
            return "";
        }),
        // The geology proof walk is a second coarse-grid pass. It now advances
        // one candidate per part, so its expensive detail profile never lands
        // in the transition card's producer.
        ...Array.from({ length: surveyGeologyPartCount() }, () => () => {
            advanceSurveyGeology();
            return "";
        }),
        () => { transitionParts()[0](); return ""; },
        () => '<section class="transition-biome-section" data-transition-biome-section>',
        { into: "[data-transition-biome-section]", html: () => transitionParts()[1]() },
        { into: "[data-transition-biome-section]", html: () => transitionParts()[2]() },
        { into: "[data-transition-biome-section]", html: () => transitionParts()[3]() },
        () => {
            if (!late.vegetationScan) late.vegetationScan = createVegetationScan();
            return "";
        },
        ...Array.from({ length: Math.ceil(((VEGETATION_SURVEY_RADIUS * 2 + 1) ** 2) / VEGETATION_SURVEY_SLICE) }, () => () => {
            if (!late.vegetationScan) late.vegetationScan = createVegetationScan();
            advanceVegetationScan(late.vegetationScan);
            return "";
        }),
        () => {
            if (!late.vegetationScan) late.vegetationScan = createVegetationScan();
            while (!advanceVegetationScan(late.vegetationScan, Infinity)) { /* complete the strided sample */ }
            if (!late.vegetationParts) late.vegetationParts = vegetationDensitySectionParts(finishVegetationScan(late.vegetationScan));
            const parts = late.vegetationParts.slice(1);
            const value = part => typeof part === "function" ? part() : part;
            // The density section now exposes all thirteen markup blocks, not
            // just the first four. Continuations keep the exact joined string
            // while every block stays its own bounded producer.
            return {
                html: "",
                more: [
                    () => '<section class="vegetation-density-section" data-vegetation-density-section>',
                    ...parts.map(part => ({
                        into: "[data-vegetation-density-section]",
                        html: () => value(part),
                    }))
                ]
            };
        },
        () => '<section class="tree-vegetation-section" data-tree-vegetation-section>',
        ...(late.treeParts || (late.treeParts = treeVegetationSectionParts())),
        () => '<section class="geology-section" data-geology-section>' + geologyDeckSection() + '</section>',
        ...specialBiomeSectionParts(),
        '<p class="command-note">Expeditions are deliberately bounded: eight heartland landmarks, up to eight offered frontier landmarks (24 stored), one active party, 24 reports and 40 fragments. The royal survey and the frontier survey share one exploration ledger. Each heartland landmark carries at most one four-stage chain with eight short field notes. A cleared site can be surveyed again for a smaller cache, but its principal discovery is recorded only once.</p>'
    ];
}

export function renderExpeditionsPanel() {
    return joinParts(renderExpeditionsPanelParts());
}
