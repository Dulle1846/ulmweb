// Prompt 7 — Explore deck section: world content, charting, scouting and
// persistent discovery. Every number comes from getExplorationSnapshot(); the
// panel never moves a party, pays a cost or reveals ground itself.
import { getExplorationSnapshot, ensureExploration } from "../systems/exploration.js";
import { REGION_TILES } from "../world/world-content-data.js";

const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));

function button(command, value, label, { primary = false, disabled = false, title = "" } = {}) {
    return '<button type="button" class="exploration-btn' + (primary ? " exploration-btn--primary" : "") + '" data-command="' + esc(command) + '" data-value="' + esc(value) + '"' + (disabled ? " disabled" : "") + (title ? ' title="' + esc(title) + '"' : "") + ">" + esc(label) + "</button>";
}

// The frontier is endless, so the 2,400-tile survey bar repeats as a landmark.
// The note always names the landmark the player is working toward, instead of
// reading "19,232 frontier tiles surveyed toward the 2,400-tile bar" once the
// first wide sweep has long passed it.
function surveyLandmarkNote(snapshot) {
    const target = Number(snapshot.progressTarget) || 0;
    const done = Math.max(0, Math.floor(Number(snapshot.surveyLandmarks) || 0));
    const toGo = Math.max(1, Math.floor(Number(snapshot.tilesToNextLandmark) || target));
    if (!done) return 'first survey landmark of ' + target + ' tiles, ' + toGo + ' to go';
    return done + (done === 1 ? ' survey landmark' : ' survey landmarks') + ' of ' + target + ' tiles complete, ' + toGo + ' to the next';
}

function summaryBlock(snapshot) {
    const t = snapshot.totals;
    const legend = snapshot.legend.map(tier => '<div class="exploration-legend__row" data-tier="' + esc(tier.id) + '"><b>' + esc(tier.label) + '</b><span>' + esc(tier.hint) + '</span></div>').join("");
    return '<div class="command-section-title">WORLD SURVEY &amp; EXPLORATION</div>' +
        '<p class="exploration-intro">The frontier holds ' + snapshot.worldContent.landscapes + ' regional landscapes, ' + snapshot.worldContent.wonders + ' natural wonders, ' + snapshot.worldContent.traces + ' kinds of human trace and ' + snapshot.worldContent.settlements + ' settlement cultures. Reveal ground by walking the map, then send cartographers, scouts and observation watches to turn ground into knowledge, routes, rewards and permanent unlocks.</p>' +
        '<div class="command-summary exploration-summary">' +
            '<div><small>EXPLORED TILES</small><strong>' + t.exploredTiles + '</strong></div>' +
            '<div><small>SURVEY PROGRESS</small><strong>' + snapshot.progressPercent + '%</strong></div>' +
            '<div><small>REGIONS ENTERED</small><strong>' + t.regionsSeen + '</strong></div>' +
            '<div><small>REGIONS EXPLORED</small><strong>' + t.regionsExplored + '</strong></div>' +
            '<div><small>WONDERS STUDIED</small><strong>' + t.wondersStudied + '<span class="exploration-summary__of"> of ' + t.wondersKnown + ' known</span></strong></div>' +
            '<div><small>TRACES EXPLORED</small><strong>' + t.tracesExplored + '<span class="exploration-summary__of"> of ' + t.tracesKnown + ' known</span></strong></div>' +
            '<div><small>SETTLEMENTS CONTACTED</small><strong>' + t.settlementsContacted + '<span class="exploration-summary__of"> of ' + t.settlementsKnown + ' known</span></strong></div>' +
            '<div><small>KNOWN ROUTES</small><strong>' + t.routesKnown + '</strong></div>' +
            '<div><small>KINGDOMS MET</small><strong>' + t.kingdomsKnown + '</strong></div>' +
            '<div><small>UNLOCKS</small><strong>' + t.unlocks + '</strong></div>' +
        '</div>' +
        '<div class="exploration-progress" role="img" aria-label="Survey progress ' + snapshot.progressPercent + ' percent"><span style="width:' + snapshot.progressPercent + '%"></span></div>' +
        '<p class="exploration-progress-note">' + t.frontierTiles + ' frontier tiles surveyed · ' + surveyLandmarkNote(snapshot) + ' · ' + t.legacyTiles + ' heartland tiles and ' + t.exploredTiles + ' tiles in total recorded · ' + t.activeExpeditions + ' active expeditions · ' + t.insight + ' insight gathered.</p>' +
        '<div class="command-section-title">KNOWLEDGE &amp; FOG TIERS</div><div class="exploration-legend">' + legend + '</div>' +
        '<p class="exploration-progress-note exploration-marker-key">Map markers: gold glyphs are natural wonders, cool stone glyphs are human traces and warm cream glyphs are living settlements. Close zoom draws the pictogram of each site type, landscape zoom draws round kind badges and the far overview draws small kind pips (diamond for a wonder, ring for a trace, square for a settlement); a dark ring marks a resolved site. Site names sit beside the nearest markers at every zoom.</p>';
}

function staffAndTargetsBlock(snapshot) {
    const staff = snapshot.staff;
    const cartographer = '<div class="exploration-staff-card"><div><strong>COURT CARTOGRAPHER</strong><small>' + (staff.cartographer ? "APPOINTED · charting expeditions reach 4 tiles further and travel 25% faster" : "Not appointed · " + staff.cartographerCost.gold + " gold · extends charting radius and speeds charting travel") + '</small></div>' +
        (staff.cartographer ? '<span class="exploration-badge exploration-badge--done">APPOINTED</span>' : button("exploration-appoint-cartographer", "", "APPOINT · " + staff.cartographerCost.gold + " GOLD", { primary: true })) + '</div>';
    const scoutCost = staff.scoutCost;
    const scout = '<div class="exploration-staff-card"><div><strong>FRONTIER SCOUT</strong><small>' + (staff.scout ? "APPOINTED · scout patrols cover more ground and observation watches cost less time" : "Not appointed · " + scoutCost.gold + " gold + " + scoutCost.food + " food · scout patrols reveal every site in a region") + '</small></div>' +
        (staff.scout ? '<span class="exploration-badge exploration-badge--done">APPOINTED</span>' : button("exploration-appoint-scout", "", "APPOINT · " + scoutCost.gold + "g " + scoutCost.food + "f", { primary: true })) + '</div>';
    const targets = snapshot.nearby.map(target => {
        const active = target.activeKinds || [];
        return '<div class="exploration-target" data-region="' + esc(target.key) + '">' +
            '<div class="exploration-target__head"><strong>' + esc(target.name) + '</strong><small>REGION ' + target.rx + ', ' + target.ry + ' · ' + esc(String(target.status).replace(/([A-Z])/g, " $1").toUpperCase()) + (target.focus ? " · HERE" : "") + '</small></div>' +
            '<div class="exploration-btn-row">' +
                button("exploration-chart", target.key, "CHART · " + target.travelDays.chart + "d", { disabled: active.includes("chart"), title: "Charting expedition: 18 gold + 10 food. Reveals and charts the ground; a scout patrol is what names the sites in a region." }) +
                button("exploration-scout", target.key, "SCOUT · " + target.travelDays.scout + "d", { disabled: active.includes("scout") || target.status === "scouted", title: "Scout patrol: 10 gold + 14 food. Reveals all sites and routes in the region." }) +
                button("exploration-observe", target.key, "WATCH · " + target.travelDays.observe + "d", { disabled: active.includes("observe") || target.status === "observed", title: "Observation watch: 8 gold + 6 food. Long-term watch reveals sites and keeps a tier on the map." }) +
                button("exploration-travel-region", target.key, "TRAVEL", { title: "Move the camera to this region and survey its landing circle." }) +
            '</div></div>';
    }).join("");
    return '<div class="command-section-title">SURVEY STAFF</div><div class="exploration-staff">' + cartographer + scout + '</div>' +
        '<div class="command-section-title">NEARBY REGIONS TO SURVEY</div><div class="exploration-targets">' + targets + '</div>' +
        '<p class="command-note">Costs are paid on dispatch: chart 18 gold + 10 food, scout 10 gold + 14 food, watch 8 gold + 6 food. Parties travel one day per tick and report when they arrive; up to ' + 4 + ' parties can be away at once.</p>';
}

function activeBlock(snapshot) {
    if (!snapshot.expeditions.length) {
        return '<div class="command-section-title">ACTIVE EXPEDITIONS</div><p class="exploration-empty">No party is in the field. Dispatch a charting expedition, scout patrol or observation watch above.</p>';
    }
    const rows = snapshot.expeditions.map(entry => '<div class="exploration-active-row"><span class="exploration-badge">' + esc(entry.kind.toUpperCase()) + '</span><div><strong>' + esc(entry.regionName) + '</strong><small>' + esc(entry.label) + ' · ' + esc(entry.regionKey) + ' · ' + (entry.remainingDays <= 0 ? "ARRIVING TODAY" : "ARRIVES IN " + entry.remainingDays + (entry.remainingDays === 1 ? " DAY" : " DAYS")) + '</small></div></div>').join("");
    return '<div class="command-section-title">ACTIVE EXPEDITIONS</div><div class="exploration-active">' + rows + '</div>';
}

function siteRow(site) {
    const kindLabel = site.kind === "wonder" ? "WONDER" : site.kind === "trace" ? "TRACE" : "SETTLEMENT";
    const action = site.kind === "wonder" ? "STUDY" : site.kind === "trace" ? "EXPLORE" : "CONTACT";
    const cost = site.cost ? [site.cost.gold ? site.cost.gold + " gold" : "", site.cost.food ? site.cost.food + " food" : ""].filter(Boolean).join(" + ") : "";
    const reward = site.reward && Object.keys(site.reward).length ? Object.entries(site.reward).map(([key, value]) => "+" + value + " " + key).join(" · ") : "";
    const status = site.resolved ? (site.status || "resolved").toUpperCase() : (site.known ? "KNOWN" : "UNSEEN");
    const command = site.kind === "wonder" ? "exploration-study" : site.kind === "trace" ? "exploration-explore" : "exploration-contact";
    return '<div class="exploration-site" data-site="' + esc(site.key) + '" data-kind="' + esc(site.kind) + '">' +
        '<div class="exploration-site__main"><span class="exploration-badge exploration-badge--' + esc(site.kind) + '">' + kindLabel + '</span>' +
        '<div><strong>' + esc(site.name) + '</strong><small>' + esc(status) + ' · ' + esc(site.label) + (reward ? ' · ' + esc(reward) : '') + (site.unlock ? ' · unlocks ' + esc(site.unlock.label) : '') + '</small>' +
        (site.lore ? '<p>' + esc(site.lore) + '</p>' : '') + '</div></div>' +
        '<div class="exploration-btn-row">' +
            (site.resolved
                ? '<span class="exploration-badge exploration-badge--done">' + esc(status) + '</span>'
                : button(command, site.key, action + (cost ? " · " + cost : ""), { primary: true, disabled: !site.canResolve })) +
            button("exploration-travel-site", site.key, "GO") +
        '</div></div>';
}

function regionCard(region) {
    const status = String(region.status || "unknown");
    const statusText = status === "farKnown" ? "FAR-KNOWN" : status.toUpperCase();
    const sites = region.sites.length
        ? region.sites.map(siteRow).join("")
        : '<p class="exploration-empty">' + (region.percent > 0 ? "No site charted yet. More ground or a survey party will reveal what lies here." : "Only the outline is known. Send a party or walk the map to learn more.") + '</p>';
    const canChart = !region.charted;
    const canScout = !region.scouted;
    const canObserve = !region.observed;
    return '<article class="exploration-region" data-region="' + esc(region.id) + '" data-tier="' + esc(region.tier) + '">' +
        '<header class="exploration-region__head"><div><h4>' + esc(region.name) + '</h4><small>REGION ' + region.rx + ', ' + region.ry + ' · ' + esc(statusText) + ' · ' + esc(region.tierLabel.toUpperCase()) + '</small></div><span class="exploration-region__pct">' + region.percent + '%</span></header>' +
        '<div class="exploration-region__bar"><span style="width:' + region.percent + '%"></span></div>' +
        '<p class="exploration-region__meta">' + (region.landscapeLabel ? '<b>' + esc(region.landscapeLabel) + '</b> · ' : '') + (region.ecologyTrait ? esc(region.ecologyTrait) + ' ' : '') + (region.culture ? '· ' + esc(region.culture) : '') + (region.kingdom ? ' · ' + esc(region.kingdom) : '') + '</p>' +
        '<div class="exploration-btn-row">' +
            button("exploration-chart", region.id, "CHART", { disabled: !canChart, title: "18 gold + 10 food. Reveals ground and charts sites." }) +
            button("exploration-scout", region.id, "SCOUT", { disabled: !canScout, title: "10 gold + 14 food. Reveals every site and route." }) +
            button("exploration-observe", region.id, "OBSERVE", { disabled: !canObserve, title: "8 gold + 6 food. Keeps a long observation watch." }) +
            button("exploration-travel-region", region.id, "TRAVEL") +
        '</div>' +
        '<div class="exploration-sites">' + sites + '</div>' +
    '</article>';
}

function regionCards(regions) {
    return regions.map(regionCard).join("");
}

function routesBlock(snapshot) {
    const known = snapshot.routes.known.length
        ? snapshot.routes.known.map(route => '<div class="exploration-route exploration-route--known"><b>' + esc(route.name) + '</b><small>' + esc(route.from?.label || "?") + ' → ' + esc(route.to?.label || "?") + ' · ' + esc(route.regionKey) + '</small></div>').join("")
        : '<p class="exploration-empty">No trade route is charted yet. Contact a settlement or scout its region to learn the roads.</p>';
    const unknown = snapshot.routes.unknown.length
        ? snapshot.routes.unknown.map(route => '<div class="exploration-route exploration-route--unknown"><b>? ? ?</b><small>Rumoured road in region ' + esc(route.regionKey) + ' · scout or contact to reveal</small></div>').join("")
        : '<p class="exploration-empty">No rumoured route is left uncharted in the known regions.</p>';
    return '<div class="command-section-title">TRADE ROUTES · KNOWN &amp; UNKNOWN</div><div class="exploration-routes"><div><div class="exploration-sublabel">KNOWN ROUTES · ' + snapshot.totals.routesKnown + '</div>' + known + '</div><div><div class="exploration-sublabel">UNKNOWN ROUTES</div>' + unknown + '</div></div>';
}

function reportsBlock(snapshot) {
    const reports = snapshot.reports.length
        ? snapshot.reports.map(report => '<div class="exploration-report"><span class="exploration-badge">' + esc(String(report.kind || "report").toUpperCase()) + '</span><div><strong>' + esc(report.title) + '</strong><small>YEAR ' + report.year + (report.regionKey ? ' · REGION ' + esc(report.regionKey) : '') + '</small><p>' + esc(report.text) + '</p></div></div>').join("")
        : '<p class="exploration-empty">No discovery report has been written yet. Explore the frontier or send a party to open the log.</p>';
    return '<div class="command-section-title">DISCOVERY REPORTS</div><div class="exploration-reports">' + reports + '</div>';
}

function recordsBlock(snapshot) {
    const records = snapshot.records;
    const list = (title, rows, empty) => '<div><div class="exploration-sublabel">' + title + '</div>' + (rows.length ? rows.map(row => '<div class="exploration-record"><b>' + esc(row.name) + '</b><small>' + esc(row.label || "") + (row.region ? ' · ' + esc(row.region) : '') + ' · YEAR ' + row.year + '</small></div>').join("") : '<p class="exploration-empty">' + empty + '</p>') + '</div>';
    const unlocks = snapshot.unlocks.length
        ? snapshot.unlocks.map(unlock => '<span class="exploration-unlock" title="' + esc(unlock.source) + '">' + esc(unlock.label) + '</span>').join("")
        : '<p class="exploration-empty">No building, trade or alliance unlock has been earned yet.</p>';
    return '<div class="command-section-title">GEOGRAPHIC RECORDS</div><div class="exploration-records">' +
        list("DISCOVERIES", records.discoveries, "Nothing recorded yet.") +
        list("KINGDOMS &amp; CULTURES", records.kingdoms, "No foreign culture met yet.") +
        list("REGIONAL RECORD", records.regions, "No region logged yet.") +
        '</div><div class="command-section-title">UNLOCKED BY DISCOVERY</div><div class="exploration-unlocks">' + unlocks + '</div>';
}

export function explorationSectionParts() {
    const late = { snapshot: null };
    const ready = () => late.snapshot || (late.snapshot = getExplorationSnapshot());
    return [
        () => { ready(); return ""; },
        () => summaryBlock(ready()),
        () => staffAndTargetsBlock(ready()),
        () => activeBlock(ready()),
        () => '<div class="command-section-title">CHARTED REGIONS</div><div class="exploration-regions" data-exploration-regions>',
        { into: ".exploration-regions", html: () => regionCards(ready().regions.slice(0, 6)) },
        { into: ".exploration-regions", html: () => regionCards(ready().regions.slice(6, 12)) },
        () => routesBlock(ready()),
        () => reportsBlock(ready()),
        () => recordsBlock(ready()),
        () => '<p class="command-note">Exploration is persistent: once seen, ground never returns to fog when its chunk unloads. The six knowledge tiers are Unknown, Far-Known, Once Seen, Currently Visible, Long Observed and Scouted. Every wonder, trace and settlement resolves once; its reward, unlock, route and report are then permanent.</p>'
    ];
}

// Site helper for the management command deck.
export function findExplorationSite(ref) {
    const ex = ensureExploration();
    if (!ref) return null;
    if (ex.sites[ref]) return ex.sites[ref];
    for (const site of Object.values(ex.sites)) if (site.id === ref) return site;
    return null;
}

export function explorationRegionCenter(key) {
    const [rx, ry] = String(key || "").split(",").map(Number);
    if (!Number.isFinite(rx) || !Number.isFinite(ry)) return null;
    return { rx, ry, x: rx * REGION_TILES + REGION_TILES / 2, y: ry * REGION_TILES + REGION_TILES / 2 };
}
