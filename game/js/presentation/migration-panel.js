// The MIGRATIONS command deck: pressure, living bands, tribe memory, scars and
// the four real exchanges the crown can make with a passing people. Every
// number is read from the saved Goblin Tide domain; the panel owns no state.

import { state } from "../core/state.js";
import { goblinTideSnapshot } from "../systems/goblin-tide.js";
import { GOBLIN_ACTION_COSTS, GOBLIN_REWARD } from "../world/goblin-tide-data.js";

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));
const number = value => String(Math.round(Number(value) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pct = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const cost = value => Object.entries(value || {}).filter(([, amount]) => Number(amount) > 0)
    .map(([key, amount]) => Math.round(Number(amount)) + " " + key.toUpperCase()).join(" · ");

function meter(label, value, tone = "") {
    const v = pct(value);
    return '<div class="tide-meter ' + (tone ? "is-" + tone : "") + '"><span>' + esc(label) + '</span>'
        + '<i><b style="width:' + v + '%"></b></i><strong>' + v + '</strong></div>';
}

function button(label, command, value, disabled = false, note = "") {
    return '<button type="button" class="ui-button command-action tide-action" data-command="' + esc(command)
        + '" data-value="' + esc(value) + '"' + (disabled ? " disabled" : "")
        + (note ? ' title="' + esc(note) + '"' : "") + '>' + esc(label) + '</button>';
}

function waveCard(wave, snapshot) {
    const actions = wave.actions || {};
    const memory = (wave.memory || []).slice(0, 3)
        .map(entry => '<li><small>Y' + esc(entry.year) + ' D' + esc(entry.day) + '</small> ' + esc(entry.text) + '</li>').join("");
    const actionButtons = [
        button("TRIBUTE · " + cost(GOBLIN_ACTION_COSTS.tribute), "tide-tribute", wave.id, !actions.tribute?.available,
            "Feed the band and open a parley."),
        button("GUIDE · " + cost(GOBLIN_ACTION_COSTS.guide), "tide-guide", wave.id, !actions.guide?.available,
            "Mark a line away from the capital."),
        button("DRIVE OFF · " + cost(GOBLIN_ACTION_COSTS.drive), "tide-drive", wave.id, !actions.drive?.available,
            "Send the garrison. Power " + (actions.drive?.power || 0) + " against " + (actions.drive?.difficulty || 0) + "."),
        button("BARTER · " + cost(GOBLIN_ACTION_COSTS.barter) + " → " + GOBLIN_REWARD.barterGold + "G", "tide-barter", wave.id,
            !actions.barter?.available, "Requires regard 20. The band trades amber and salt."),
    ].join("");
    return '<article class="tide-wave-card" style="--tide:' + esc(wave.colour) + ';--tide-accent:' + esc(wave.accent) + '">'
        + '<header><div><p class="command-eyebrow">' + esc(wave.tribeName) + ' · ' + esc(wave.stageLabel) + '</p>'
        + '<h3>' + esc(wave.name) + '</h3></div><div class="tide-wave-count"><strong>' + number(wave.population) + '</strong><span>MOUTHS</span></div></header>'
        + '<p class="tide-wave-note">' + esc(wave.lastEvent) + '</p>'
        + '<div class="tide-wave-stats">'
        + '<span><b>' + number(wave.warriors) + '</b> warriors</span>'
        + '<span><b>' + number(wave.scouts) + '</b> scouts</span>'
        + '<span><b>' + number(wave.young) + '</b> young</span>'
        + '<span><b>' + number(wave.distance) + '</b> tiles to the keep</span>'
        + '<span><b>' + pct(wave.routeProgress) + '%</b> of the road</span>'
        + '</div>'
        + '<div class="tide-meters">'
        + meter("THREAT", wave.threat, "threat")
        + meter("HUNGER", wave.hunger)
        + meter("FEAR", wave.fear)
        + meter("COHESION", wave.cohesion)
        + meter("MORALE", wave.morale)
        + meter("FATIGUE", wave.fatigue)
        + '</div>'
        + '<div class="tide-ledger"><span>Foraged <b>' + number(wave.foraged) + '</b></span>'
        + '<span>Raids <b>' + number(wave.raids) + '</b></span>'
        + '<span>Loot <b>' + number(wave.lootFood) + ' food · ' + number(wave.lootGold) + ' gold</b></span>'
        + '<span>Born / lost <b>' + number(wave.born) + ' / ' + number(wave.died) + '</b></span>'
        + (wave.tributeDays > 0 ? '<span class="is-good">Truce <b>' + number(wave.tributeDays) + ' days</b></span>' : "")
        + (wave.guided ? '<span class="is-good">Guided <b>yes</b></span>' : "")
        + '</div>'
        + '<div class="tide-actions">' + actionButtons + '</div>'
        + (memory ? '<details class="tide-memory"><summary>What this band remembers</summary><ul>' + memory + '</ul></details>' : "")
        + '</article>';
}

function tribeCard(tribe) {
    const regard = Math.max(-100, Math.min(100, Number(tribe.regard) || 0));
    return '<article class="tide-tribe-card" style="--tide:' + esc(tribe.colour) + ';--tide-accent:' + esc(tribe.accent) + '">'
        + '<header><div><p class="command-eyebrow">' + esc(tribe.temperament) + '</p><h3>' + esc(tribe.name) + '</h3></div>'
        + '<div class="tide-regard"><strong>' + (regard > 0 ? "+" : "") + regard + '</strong><span>REGARD</span></div></header>'
        + '<p class="command-note">' + esc(tribe.epithet) + ' · ' + esc(tribe.temperamentNote) + '</p>'
        + meter("REGARD", regard + 100, regard < 20 ? "warn" : "")
        + '<dl class="tide-customs"><dt>Gift</dt><dd>' + esc(tribe.gift) + '</dd>'
        + '<dt>Demand</dt><dd>' + esc(tribe.demand) + '</dd>'
        + '<dt>Taboo</dt><dd>' + esc(tribe.taboo) + '</dd>'
        + '<dt>Craft</dt><dd>' + esc(tribe.craft) + '</dd></dl>'
        + '<p class="tide-contact">' + (tribe.met ? "Last contact year " + esc(tribe.lastContactYear || "—") : "Not yet met on the road")
        + ' · ' + number(tribe.gifts) + ' gifts · ' + number(tribe.grudges) + ' grudges'
        + (tribe.activeWaves ? ' · <b>' + number(tribe.activeWaves) + ' band(s) in the realm</b>' : '') + '</p>'
        + ((tribe.memory || []).length ? '<ul class="tide-tribe-memory">' + tribe.memory.map(entry => '<li>Y' + esc(entry.year) + ' · ' + esc(entry.text) + '</li>').join("") + '</ul>' : "")
        + '</article>';
}

function scarRows(scars) {
    if (!scars.length) return '<p class="command-note">No mark of the tide has been left on explored ground.</p>';
    return '<div class="tide-scar-list">' + scars.map(scar => '<div class="tide-scar">'
        + '<span class="tide-scar-mark is-' + esc(scar.kind) + '"></span>'
        + '<div><strong>' + esc(scar.label) + '</strong><small>' + esc(scar.kind) + ' · ' + esc(scar.x) + ':' + esc(scar.y)
        + ' · age ' + esc(scar.age) + 'y · intensity ' + pct(scar.intensity * 100) + '%</small></div>'
        + '</div>').join("") + '</div>';
}

function historyRows(history) {
    if (!history.length) return '<p class="command-note">The road has no recorded crossings.</p>';
    return '<div class="command-history">' + history.map(entry => '<div class="command-history-row">'
        + '<span class="command-history-when">Y' + esc(entry.year) + ' D' + esc(entry.day) + '</span>'
        + '<span class="command-history-what">' + esc(entry.text) + '</span>'
        + '<span class="command-history-flag">' + esc(String(entry.type || "").toUpperCase()) + '</span>'
        + '</div>').join("") + '</div>';
}

export function renderMigrationPanel(prepared = null) {
    const snapshot = prepared || goblinTideSnapshot();
    const waves = snapshot.waves || [];
    const tribes = snapshot.tribes || [];
    const season = ["SPRING", "SUMMER", "AUTUMN", "WINTER"][Number(state.seasonIndex) || 0] || "SPRING";
    const quiet = !waves.length;
    return '<div class="tide-panel">'
        + '<div class="command-heading"><div><p class="command-eyebrow">LIVING WORLD · ANNUAL MIGRATION</p>'
        + '<h2>THE GOBLIN TIDE</h2>'
        + '<p class="command-lede">Three tribes remember their own roads across the same herds, fields and walls the realm uses. '
        + 'A band that forages empties a real herd; a band that camps leaves real ash; a band that is fed remembers who fed it.</p></div>'
        + '<div class="tide-pressure"><strong>' + pct(snapshot.pressure) + '</strong><span>TIDE PRESSURE</span><small>' + esc(season) + ' · YEAR ' + esc(state.year) + '</small></div></div>'
        + '<div class="tide-summary">'
        + '<div><strong>' + number(waves.length) + '</strong><span>BANDS ON THE ROAD</span></div>'
        + '<div><strong>' + number(snapshot.totalPopulation) + '</strong><span>MOUTHS IN THE REALM</span></div>'
        + '<div><strong>' + (snapshot.nearestDistance === null ? "—" : number(snapshot.nearestDistance)) + '</strong><span>TILES TO THE KEEP</span></div>'
        + '<div><strong>' + number(snapshot.threat) + '</strong><span>HIGHEST THREAT</span></div>'
        + '<div><strong>' + esc(state.military?.strengthPower ? Math.round(state.military.strengthPower) : 0) + '</strong><span>GARRISON POWER</span></div>'
        + '</div>'
        + (quiet
            ? '<section class="tide-quiet"><p class="command-eyebrow">NO BAND IN SIGHT</p><h3>The roads are quiet.</h3>'
              + '<p class="command-note">Pressure still gathers from the wider world, the herds and the years since the last crossing. '
              + 'The next band usually enters in spring or autumn, and an empty road is not an empty forest: forage and old camps remain.</p>'
              + button("PREVIEW THE TIDE AMBIENCE", "tide-ambience", "", false, "Hear the drums and the low drone the road would use.") + '</section>'
            : '<section class="tide-waves">' + waves.map(wave => waveCard(wave, snapshot)).join("") + '</section>')
        + '<section class="tide-section"><div class="command-section-heading"><h3>THE THREE PEOPLE</h3>'
        + '<p class="command-note">Regard is earned by tribute, guidance and barter, and spent by raids and the garrison. It survives the wave.</p></div>'
        + '<div class="tide-tribes">' + tribes.map(tribeCard).join("") + '</div></section>'
        + '<section class="tide-section"><div class="command-section-heading"><h3>MARKS ON THE LAND</h3>'
        + '<p class="command-note">Camps, stripped field edges, raid scars and old crossings are drawn on the map and fade over eighty years.</p></div>'
        + scarRows(snapshot.scars || []) + '</section>'
        + '<section class="tide-section"><div class="command-section-heading"><h3>THE ROAD REMEMBERS</h3>'
        + '<p class="command-note">' + number(snapshot.stats?.waves || 0) + ' crossings · ' + number(snapshot.stats?.tributes || 0)
        + ' tributes · ' + number(snapshot.stats?.guided || 0) + ' guidances · ' + number(snapshot.stats?.driven || 0)
        + ' drives · ' + number(snapshot.stats?.settled || 0) + ' settled camps.</p></div>'
        + historyRows(snapshot.history || []) + '</section>'
        + '<section class="tide-section tide-audio"><div class="command-section-heading"><h3>THE SOUND OF THE ROAD</h3>'
        + '<p class="command-note">The ambience follows the nearest band, not a script. It is quietest when the road is empty and '
        + 'grows drums, a low drone and a horn call as the band nears; the forest bed keeps its own birds and instruments.</p></div>'
        + '<div class="tide-audio-row">' + button("PREVIEW · " + (snapshot.audio?.waveName ? snapshot.audio.waveName : "EMPTY ROAD"), "tide-ambience", "", false)
        + '<span>' + (snapshot.audio?.waveName
            ? esc(snapshot.audio.waveName) + " · " + Math.round((snapshot.audio.intensity || 0) * 100) + "% audible · " + esc(snapshot.audio.stage || "")
            : "No band near the camera.") + '</span></div>'
        + '<p class="command-note">Sound follows the ambience toggle in Settings. The preview plays even when the toggle is off.</p></section>'
        + '<p class="command-footnote">Procedural bands, routes, camps and scars · bounded to six bands, twelve waypoints and ninety-six marks · '
        + 'everything on this page survives save and reload.</p>'
        + '</div>';
}

// The panel is already modest, but the opening still goes through the shared
// hydrator. These parts compute the snapshot once and then emit one section per
// frame instead of a single large parse.
export function renderMigrationPanelParts() {
    const late = {};
    return [
        () => { late.snapshot = goblinTideSnapshot(); return ""; },
        () => {
            const snapshot = late.snapshot;
            const waves = snapshot.waves || [];
            return '<div class="tide-panel"><div class="command-heading"><div>'
                + '<p class="command-eyebrow">LIVING WORLD · ANNUAL MIGRATION</p><h2>THE GOBLIN TIDE</h2>'
                + '<p class="command-lede">Three tribes remember their own roads across the same herds, fields and walls the realm uses.</p></div>'
                + '<div class="tide-pressure"><strong>' + pct(snapshot.pressure) + '</strong><span>TIDE PRESSURE</span></div></div>'
                + '<div class="tide-summary"><div><strong>' + number(waves.length) + '</strong><span>BANDS</span></div>'
                + '<div><strong>' + number(snapshot.totalPopulation) + '</strong><span>MOUTHS</span></div>'
                + '<div><strong>' + number(snapshot.threat) + '</strong><span>HIGHEST THREAT</span></div></div>';
        },
        () => {
            const waves = late.snapshot.waves || [];
            return waves.length
                ? '<section class="tide-waves">' + waves.map(wave => waveCard(wave, late.snapshot)).join("") + '</section>'
                : '<section class="tide-quiet"><h3>The roads are quiet.</h3><p class="command-note">Pressure gathers from herds and years; the next band enters in spring or autumn.</p></section>';
        },
        () => '<section class="tide-section"><h3>THE THREE PEOPLE</h3><div class="tide-tribes">'
            + (late.snapshot.tribes || []).map(tribeCard).join("") + '</div></section>',
        () => '<section class="tide-section"><h3>MARKS ON THE LAND</h3>' + scarRows(late.snapshot.scars || []) + '</section>'
            + '<section class="tide-section"><h3>THE ROAD REMEMBERS</h3>' + historyRows(late.snapshot.history || []) + '</section>',
        () => '<section class="tide-section tide-audio"><div class="tide-audio-row">'
            + button("PREVIEW THE TIDE AMBIENCE", "tide-ambience", "") + '<span>'
            + (late.snapshot.audio?.waveName ? esc(late.snapshot.audio.waveName) + ' · ' + Math.round((late.snapshot.audio.intensity || 0) * 100) + '% audible' : "No band near the camera.")
            + '</span></div></section><p class="command-footnote">Bounded to six bands, twelve waypoints and ninety-six marks. Saved with the realm.</p></div>',
    ];
}
