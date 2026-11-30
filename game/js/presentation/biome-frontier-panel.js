// Player-facing frontier biome register. Pure reader plus real action buttons;
// every annual consequence lives in the shared biome-frontier system module.
import { biomeFrontierSummary, createBiomeFrontierSummaryStream } from "../systems/biome-frontiers.js";
import { BIOME_FRONTIER_FAMILIES, BIOME_FRONTIER_SITE_LIMIT } from "../world/biome-frontiers.js";

const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));
const number = value => String(Math.floor(Number(value) || 0)).replace(/\B(?=(?:\d{3})+(?!\d))/g, ",");
const pct = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
const signed = value => {
    const rounded = Math.round((Number(value) || 0) * 100);
    return (rounded > 0 ? "+" : "") + rounded + "%";
};
const costLabel = cost => [cost.gold ? cost.gold + "G" : "", cost.wood ? cost.wood + "W" : "", cost.stone ? cost.stone + "S" : ""]
    .filter(Boolean).join(" · ") || "FREE";

function meter(label, value, tone = "") {
    return '<span class="biome-frontier__meter' + (tone ? " is-" + esc(tone) : "") + '"><small>' + esc(label) + '</small>'
        + '<i><b style="width:' + pct(value) + '%"></b></i><em>' + pct(value) + '</em></span>';
}

function chip(label, value) {
    return '<span class="biome-badge"><small>' + esc(label) + '</small> ' + esc(value) + '</span>';
}

function hazardRow(row) {
    const known = row.year > 0;
    return '<div class="biome-frontier__hazard" data-frontier-hazard="' + esc(row.id) + '" data-frontier-hazard-year="' + number(row.year) + '">'
        + '<b>' + esc(row.label) + '</b><small>' + esc(row.trigger) + '</small>'
        + '<em>' + (known ? "YEAR " + number(row.year) + " · SEVERITY " + Math.round(row.severity * 100) + "%" : "NO EVENT RECORDED") + '</em>'
        + '<p>' + esc(row.effect) + '</p></div>';
}

function speciesRow(row) {
    const vanished = row.status === "vanished";
    return '<div class="biome-frontier__species' + (vanished ? " is-vanished" : "") + '" data-frontier-species="' + esc(row.id) + '" data-frontier-species-status="' + esc(row.status) + '">'
        + '<span>' + esc(row.kind.toUpperCase()) + '</span><b>' + esc(row.label) + '</b>'
        + '<small>' + (vanished ? "VANISHED" : Math.round(row.cover) + "% cover") + (row.note ? " · " + esc(row.note) : "") + '</small></div>';
}

function specialistRow(row) {
    const vanished = row.status === "vanished";
    return '<div class="biome-frontier__specialist' + (vanished ? " is-vanished" : "") + '" data-frontier-specialist="' + esc(row.id) + '" data-frontier-specialist-status="' + esc(row.status) + '">'
        + '<span>' + (vanished ? "◇" : "✦") + '</span><b>' + esc(row.label) + '</b>'
        + '<small>' + (vanished ? "LOST FROM THE SITE" : "LIVING") + ' · ' + esc(row.note) + '</small></div>';
}

function rewardText(reward = {}) {
    return [
        reward.gold ? "+" + number(reward.gold) + "G" : "",
        reward.food ? "+" + number(reward.food) + " food" : "",
        reward.wood ? "+" + number(reward.wood) + " wood" : "",
        reward.stone ? "+" + number(reward.stone) + " stone" : "",
        reward.morale ? "+" + reward.morale + " morale" : "",
        reward.legitimacy ? "+" + reward.legitimacy + " legitimacy" : "",
        reward.relation ? "+" + reward.relation + " relations" : "",
        reward.military ? "+" + reward.military + " soldier morale" : "",
        reward.magic ? (reward.magic > 0 ? "+" : "") + reward.magic + " magic" : "",
        reward.corruption ? (reward.corruption > 0 ? "+" : "") + reward.corruption + " corruption" : "",
        reward.goods ? "+" + reward.goods + " goods" : "",
        reward.prestige ? "+" + reward.prestige + " prestige" : "",
        reward.condition ? (reward.condition > 0 ? "+" : "") + reward.condition + " condition" : "",
        reward.extent ? (reward.extent > 0 ? "+" : "") + reward.extent + " extent" : "",
        reward.charter ? "CROWN CHARTER" : "",
    ].filter(Boolean).join(" · ");
}

function journalRow(entry) {
    const gate = entry.tierAccessible ? "LOCKED · " + entry.goalLabel : "LOCKED · COMPLETE TIER " + (entry.tier - 1);
    return '<div class="biome-frontier__journal-entry' + (entry.unlocked ? " is-found" : "") + (entry.tierAccessible ? "" : " is-gated") + '" data-frontier-journal="' + esc(entry.id) + '" data-frontier-journal-unlocked="' + (entry.unlocked ? "1" : "0") + '" data-frontier-journal-tier="' + entry.tier + '">'
        + '<span>' + (entry.unlocked ? "✦" : "T" + entry.tier) + '</span><div><b>' + esc(entry.label) + '</b><small>'
        + (entry.unlocked ? esc(entry.detail) : gate) + '</small>'
        + '<em class="biome-frontier__journal-reward">' + esc(rewardText(entry.reward)) + '</em>'
        + '</div></div>';
}

const TIER_LABELS = ["SURVEY", "STEWARDSHIP", "CHARTER", "DEEP TIME", "LEGACY", "APEX"];

function journalTierBlock(site, group) {
    const rows = site.journal.filter(entry => entry.tier === group.tier);
    const state = group.complete ? "complete" : group.unlocked > 0 ? "active" : "locked";
    const gate = group.complete ? "COMPLETE" : group.unlocked > 0 ? "IN PROGRESS" : group.tier === 1 ? "OPEN FROM THE START" : "LOCKED UNTIL TIER " + (group.tier - 1) + " COMPLETES";
    return '<div class="biome-frontier__journal-tier" data-frontier-journal-tier-block="' + group.tier + '" data-frontier-journal-tier="' + group.tier + '" data-frontier-journal-tier-state="' + state + '" data-frontier-journal-tier-unlocked="' + group.unlocked + '" data-frontier-journal-tier-total="' + group.total + '">'
        + '<header><b>TIER ' + group.tier + ' · ' + (TIER_LABELS[group.tier - 1] || "CHARTER") + '</b><span>' + group.unlocked + ' / ' + group.total + ' · ' + gate + '</span></header>'
        + '<div class="biome-frontier__journal">' + rows.map(journalRow).join("") + '</div></div>';
}

function commissionCard(site) {
    const commission = site.commission;
    if (!commission) {
        return '<div class="biome-frontier__commission is-idle" data-frontier-commission="none"><b>NO FIELD COMMISSION OPEN</b><p>Survey this site to receive a six-year rotating commission. Commissions are issued only after the first survey, so a long campaign is never rebalanced before the crown can see the site.</p></div>';
    }
    const done = commission.paid || commission.progress >= commission.at;
    const width = Math.max(0, Math.min(100, Math.round(commission.progress / Math.max(1, commission.at) * 100)));
    return '<article class="biome-frontier__commission' + (done ? " is-paid" : "") + '" data-frontier-commission="' + esc(commission.id) + '" data-frontier-commission-period="' + commission.period + '" data-frontier-commission-progress="' + commission.progress + '" data-frontier-commission-paid="' + (commission.paid ? "1" : "0") + '">'
        + '<header><div><small>ROTATING FIELD COMMISSION · ' + commission.remainingYears + (commission.remainingYears === 1 ? " YEAR" : " YEARS") + ' LEFT</small><b>' + esc(commission.label) + '</b></div><span>' + (commission.paid ? "PAID" : commission.progress + " / " + commission.at) + '</span></header>'
        + '<p>' + esc(commission.detail) + '</p>'
        + '<div class="biome-frontier__commission-track"><i style="width:' + width + '%"></i></div>'
        + '<div class="biome-frontier__commission-meta"><span>' + esc(commission.goalLabel || "FIELD WORK") + '</span><span>REWARD · ' + esc(commission.rewardSummary) + '</span></div>'
        + '<small>' + (commission.paid ? "This commission has paid exactly once. A new one is issued next period." : "Progress counts only work completed after the commission was issued.") + '</small>'
        + '</article>';
}

function cycleRow(cycle) {
    const harvest = cycle.harvestOpen ? "OPEN NOW" : "IN " + cycle.yearsToHarvest + (cycle.yearsToHarvest === 1 ? " YEAR" : " YEARS");
    const regeneration = cycle.regenerationOpen ? "OPEN NOW" : "IN " + cycle.yearsToRegeneration + (cycle.yearsToRegeneration === 1 ? " YEAR" : " YEARS");
    return '<article class="biome-frontier__cycle" data-frontier-cycle="' + esc(cycle.id) + '" data-frontier-cycle-phase="' + cycle.phase + '" data-frontier-cycle-rhythm="' + esc(cycle.rhythm || "") + '" data-frontier-cycle-identity="' + (cycle.identity ? "1" : "0") + '" data-frontier-cycle-harvests="' + cycle.harvests + '" data-frontier-cycle-regenerations="' + cycle.regenerations + '" data-frontier-cycle-completions="' + cycle.completions + '">'
        + '<header><b>' + esc(cycle.label) + '</b><span>' + esc(cycle.phaseLabel.toUpperCase()) + ' · ' + cycle.period + 'Y</span></header>'
        + (cycle.rhythm ? '<small class="biome-frontier__cycle-rhythm">' + esc(cycle.rhythm) + '</small>' : '')
        + '<p>' + esc(cycle.detail) + '</p>'
        + '<div class="biome-frontier__cycle-track">' + cycle.phaseLabels.map((label, index) => '<span' + (index === cycle.phase ? ' class="is-now"' : '') + '>' + esc(label) + '</span>').join("") + '</div>'
        + '<div class="biome-frontier__cycle-meta"><span>HARVEST ' + harvest + '</span><span>REGENERATION ' + regeneration + '</span><span>ROTATIONS ' + cycle.completions + '</span><span>HARVESTS ' + cycle.harvests + '</span></div>'
        + '<small class="biome-frontier__cycle-reward">HARVEST PAYS · ' + esc(cycle.rewardSummary) + '</small>'
        + '</article>';
}

function goodRow(site, good) {
    return '<div class="biome-frontier__good" data-frontier-good-row="' + esc(good.id) + '">'
        + '<span><b>' + esc(good.label) + '</b><small>' + esc(good.note) + ' · ' + number(good.value) + 'G each · +' + number(good.annual) + ' a year</small></span>'
        + '<strong>' + number(good.stock) + '</strong>'
        + (good.stock > 0 ? '<button type="button" class="command-choice biome-frontier__button" data-command="frontier-sell" data-value="' + esc(site.id) + '" data-frontier-good="' + esc(good.id) + '">SELL · ' + number(good.stock) + '</button>' : '<em>NO STOCK</em>')
        + '</div>';
}

function identitySpecialistRow(row) {
    const bonus = Object.entries(row.bonus || {}).map(([key, value]) => "+" + value + " " + key).join(" · ");
    return '<div class="biome-frontier__identity-specialist" data-frontier-identity-specialist="' + esc(row.id) + '">'
        + '<span>✦</span><b>' + esc(row.label) + '</b><small>' + esc(row.ability) + ' · ' + esc(row.effect) + (bonus ? ' · SIGNATURE BONUS ' + esc(bonus) : '') + '</small></div>';
}

function identityDisturbanceRow(row) {
    const known = row.year > 0;
    return '<div class="biome-frontier__identity-hazard" data-frontier-identity-hazard="' + esc(row.id) + '">'
        + '<b>' + esc(row.label) + '</b><small>' + esc(row.trigger) + '</small>'
        + '<em>' + (known ? 'YEAR ' + number(row.year) + ' · SEVERITY ' + Math.round(row.severity * 100) + '% · ' + row.count + ' RECORDED' : 'NO EVENT RECORDED') + '</em>'
        + '<p>' + esc(row.effect) + ' <strong>Mitigate:</strong> ' + esc(row.mitigation) + '.</p></div>';
}

function signatureBlock(identity) {
    const signature = identity.signature;
    return '<div class="biome-frontier__signature" data-frontier-signature="' + esc(signature.id) + '" data-frontier-signature-stage="' + signature.stage + '" data-frontier-signature-total="' + signature.total + '">'
        + '<header><div><small>SIGNATURE PROCESS · ' + signature.stage + ' / ' + signature.total + '</small><b>' + esc(signature.label) + '</b></div><span>' + (signature.complete ? 'COMPLETE' : 'NEXT · ' + esc(signature.nextLabel)) + '</span></header>'
        + '<p>' + esc(signature.detail) + '</p>'
        + '<div class="biome-frontier__signature-steps">' + signature.steps.map(step => '<div class="biome-frontier__signature-step' + (step.complete ? ' is-done' : '') + (step.current ? ' is-now' : '') + '" data-frontier-signature-step="' + step.index + '" data-frontier-signature-step-state="' + (step.complete ? 'done' : step.current ? 'current' : 'locked') + '">'
            + '<span>' + step.index + '</span><b>' + esc(step.label) + '</b><small>' + esc(step.rewardSummary) + '</small></div>').join("") + '</div>'
        + (signature.complete ? '<small class="biome-frontier__signature-complete">' + esc(signature.completion.label) + ' · ' + esc(rewardText(signature.completion.reward)) + '</small>' : '')
        + '</div>';
}

function formBoard(identity) {
    return '<div class="biome-frontier__section">MAGICAL FORMS · PERMANENT REWRITE AND RETURN</div>'
        + '<div class="biome-frontier__forms">' + identity.forms.map(form => '<article class="biome-frontier__form' + (form.active ? ' is-active' : '') + '" data-frontier-form="' + esc(form.id) + '" data-frontier-form-active="' + (form.active ? '1' : '0') + '">'
            + '<header><b>' + esc(form.label) + '</b><span>' + form.index + ' / ' + identity.forms.length + (form.active ? ' · ACTIVE' : '') + '</span></header>'
            + '<p>' + esc(form.detail) + '</p>'
            + '<div class="biome-frontier__form-community">' + form.species.map(species => '<span class="biome-badge">' + esc(species) + '</span>').join("") + '</div>'
            + '<small>SPECIALIST · ' + esc(form.specialist) + ' · GOOD · ' + esc(form.good) + '</small></article>').join("") + '</div>';
}

function climateBoard(identity) {
    return '<div class="biome-frontier__section">CLIMATE SUCCESSORS · DECADES, NOT A LABEL</div>'
        + '<div class="biome-frontier__successors">' + identity.climate.map(successor => '<article class="biome-frontier__successor' + (successor.active ? ' is-active' : '') + '" data-frontier-climate-successor="' + esc(successor.id) + '" data-frontier-climate-active="' + (successor.active ? '1' : '0') + '">'
            + '<header><b>' + esc(successor.label) + '</b><span>' + (successor.active ? 'VISIBLE NOW' : 'STAGE ' + successor.index) + '</span></header>'
            + '<p>' + esc(successor.detail) + '</p>'
            + '<small>' + esc(rewardText(successor.effect)) + '</small></article>').join("") + '</div>';
}

function successionBlock(site, identity) {
    if (!identity.succession) return '';
    const vanished = site.phase === "vanished";
    return '<div class="biome-frontier__succession" data-frontier-succession="' + esc(identity.succession.id) + '">'
        + '<header><small>CATASTROPHE SUCCESSOR · YEAR ' + number(identity.succession.year) + ' · SEVERITY ' + Math.round(identity.succession.severity * 100) + '%</small><b>' + esc(identity.succession.label) + '</b></header>'
        + '<p>' + esc(identity.succession.detail) + '</p>'
        + '<small>' + esc(rewardText(identity.succession.effect)) + ' · ' + (vanished ? 'REVIVE THE SITE FIRST; RECOVER NATIVE BIOME follows in the action bar.' : 'RECOVER NATIVE BIOME is available in the action bar.') + '</small></div>';
}

function heritageBlock(identity) {
    if (!identity.works.length) return '';
    return '<div class="biome-frontier__section">HISTORIC LANDSCAPE · READ, RECONSTRUCT, OPEN</div>'
        + '<div class="biome-frontier__works">' + identity.works.map(work => '<div class="biome-frontier__work' + (work.complete ? ' is-done' : '') + (work.current ? ' is-now' : '') + '" data-frontier-heritage-work="' + esc(work.id) + '" data-frontier-heritage-state="' + (work.complete ? 'done' : work.current ? 'current' : 'locked') + '">'
            + '<span>' + work.stage + '</span><div><b>' + esc(work.label) + '</b><small>' + esc(work.detail) + '</small><em>' + esc(work.rewardSummary) + '</em></div></div>').join("") + '</div>';
}

function chainRow(site, good, identity) {
    const crafted = Boolean(good.recipe);
    const stock = number(good.stock);
    const canCraft = crafted && good.canCraft && !identity.craftedThisYear;
    const craftReason = !crafted ? '' : identity.craftedThisYear ? 'One workshop batch per site each year.' : good.canCraft ? 'Craft one batch.' : 'Needs the raw good and the recipe cost.';
    return '<div class="biome-frontier__chain-row' + (crafted ? ' is-crafted' : '') + '" data-frontier-identity-good="' + esc(good.id) + '">'
        + '<span><b>' + esc(good.label) + '</b><small>' + esc(good.note) + (crafted ? ' · PROCESSED' : ' · RAW') + ' · ' + number(good.value) + 'G each</small>'
        + (good.recipe ? '<em>RECIPE · ' + good.recipe.amount + '× ' + esc((identity.chain.find(entry => entry.id === good.recipe.from) || {}).label || good.recipe.from) + ' + ' + esc(costLabel(good.recipe.cost)) + '</em>' : '') + '</span>'
        + '<strong>' + stock + '</strong>'
        + '<div class="biome-frontier__chain-actions">'
        + (crafted ? '<button type="button" class="command-choice biome-frontier__button" data-command="frontier-craft" data-value="' + esc(site.id) + '" data-frontier-identity-good="' + esc(good.id) + '"' + (canCraft ? '' : ' disabled title="' + esc(craftReason) + '"') + '>CRAFT</button>' : '')
        + (good.stock > 0 ? '<button type="button" class="command-choice biome-frontier__button" data-command="frontier-identity-sell" data-value="' + esc(site.id) + '" data-frontier-identity-good="' + esc(good.id) + '">SELL · ' + stock + '</button>' : '<em>NO STOCK</em>')
        + '</div></div>';
}

function identityBlock(site) {
    const identity = site.identity;
    if (!identity) return '';
    return '<div class="biome-frontier__identity" data-frontier-identity="' + esc(site.family) + '" data-frontier-form-stage="' + identity.formStage + '" data-frontier-heritage="' + identity.heritage + '" data-frontier-identity-relics="' + identity.identityRelics + '" data-frontier-identity-goods="' + identity.chain.reduce((sum, good) => sum + good.stock, 0) + '">'
        + signatureBlock(identity)
        + '<div class="biome-frontier__identity-head"><small>LIVE COMMUNITY · KEYSTONES, SPECIALISTS, DISTURBANCES</small><b>' + esc(identity.label || 'Native form') + '</b></div>'
        + '<div class="biome-frontier__keystones">' + identity.keystones.map(row => '<div class="biome-frontier__keystone" data-frontier-keystone="' + esc(row.id) + '"><span>' + esc(row.kind.toUpperCase()) + '</span><b>' + esc(row.label) + '</b><small>' + esc(row.role) + '</small></div>').join("") + '</div>'
        + '<div class="biome-frontier__identity-specialists">' + identity.specialists.map(identitySpecialistRow).join("") + '</div>'
        + '<div class="biome-frontier__identity-hazards">' + identity.disturbances.map(identityDisturbanceRow).join("") + '</div>'
        + formBoard(identity)
        + climateBoard(identity)
        + successionBlock(site, identity)
        + heritageBlock(identity)
        + '<div class="biome-frontier__section">FRONTIER RELICS · READ BY SIGNATURE WORK</div>'
        + '<div class="biome-frontier__layers">' + identity.relics.map(relic => '<span class="biome-badge' + (relic.unlocked ? ' is-rare' : '') + '" data-frontier-identity-relic="' + esc(relic.label) + '" data-frontier-identity-relic-unlocked="' + (relic.unlocked ? '1' : '0') + '">' + (relic.unlocked ? '✦ ' : '◇ ') + esc(relic.label) + '</span>').join("") + '</div>'
        + '<div class="biome-frontier__section">PROCESSING CHAINS · RAW TO CRAFTED</div>'
        + '<div class="biome-frontier__chain">' + identity.chain.map(good => chainRow(site, good, identity)).join("") + '</div>'
        + '</div>';
}

function fieldNoteRow(site, note) {
    const state = note.collected ? "done" : note.available ? "current" : "locked";
    return '<article class="biome-frontier__field-note ' + state + '" data-frontier-field-note="' + esc(note.id) + '" data-frontier-field-note-stage="' + note.stage + '" data-frontier-field-note-state="' + state + '" data-frontier-field-note-available="' + (note.available ? "1" : "0") + '">'
        + '<header><small>STUFE ' + note.stage + ' · ' + esc(note.stageLabel.toUpperCase()) + '</small><span>' + (note.collected ? 'AUFGENOMMEN' : note.available ? 'BEREIT' : 'GESPERRT') + '</span></header>'
        + '<b>' + esc(note.label) + '</b>'
        + '<p>' + esc(note.detail) + '</p>'
        + '<small class="biome-frontier__field-requirement">VORAUSSETZUNG · ' + esc(note.requiresLabel || 'keine') + '</small>'
        + '<em class="biome-frontier__field-reward">' + esc(note.rewardSummary) + '</em>'
        + (note.collected ? '<span class="biome-frontier__field-done">✦ NOTIZ GESICHERT</span>'
            : '<button type="button" class="command-choice biome-frontier__button" data-command="frontier-note" data-value="' + esc(site.id) + '" data-frontier-field-note-id="' + esc(note.id) + '"' + (note.available ? '' : ' disabled') + ' title="' + esc(note.reason) + '">NOTIZ AUFNEHMEN</button>')
        + '</article>';
}

function fieldOrderRow(site, order) {
    return '<article class="biome-frontier__field-order' + (order.complete ? ' is-complete' : '') + '" data-frontier-field-order="' + esc(order.id) + '" data-frontier-field-order-stage="' + order.stage + '" data-frontier-field-order-complete="' + (order.complete ? "1" : "0") + '">'
        + '<header><div><small>AUFTRAG ' + order.index + ' · ' + order.stage + ' / ' + order.total + ' SCHRITTE</small><b>' + esc(order.label) + '</b></div><span>' + (order.complete ? 'ABGESCHLOSSEN' : 'OFFEN') + '</span></header>'
        + '<p>' + esc(order.detail) + '</p>'
        + '<div class="biome-frontier__field-steps">' + order.steps.map(step => '<div class="biome-frontier__field-step' + (step.complete ? ' is-done' : '') + (step.current ? ' is-now' : '') + '" data-frontier-field-step="' + esc(step.id) + '" data-frontier-field-step-state="' + (step.complete ? 'done' : step.current ? 'current' : 'locked') + '">'
            + '<span>' + step.index + '</span><div><b>' + esc(step.label) + '</b><small>' + esc(step.detail) + '</small><em>' + esc(step.requiresLabel || 'keine Voraussetzung') + ' · ' + (step.costLabel || 'kostenlos') + ' · ' + esc(step.rewardSummary) + '</em></div></div>').join('') + '</div>'
        + '<div class="biome-frontier__field-order-footer">'
        + (order.complete ? '<span class="biome-frontier__field-done">✓ ALLE SCHRITTE BEZAHLT · ' + esc(order.completionRewardSummary) + '</span>'
            : '<button type="button" class="command-choice biome-frontier__button" data-command="frontier-order" data-value="' + esc(site.id) + '" data-frontier-field-order-id="' + esc(order.id) + '"' + (order.available ? '' : ' disabled') + ' title="' + esc(order.reason) + '">' + (order.currentStep ? esc(order.currentStep.label.toUpperCase()) : 'AUFTRAGSSCHRITT') + '</button>')
        + '<small>ABSCHLUSS · ' + esc(order.completionRewardSummary) + '</small></div>'
        + '</article>';
}

// The journal keeps its tier wrapper for layout, but each tier is a child
// part: one unlock reparses and relays out its own tier, not all six.
function journalParts(site) {
    const children = site.journalTiers.map(group => part("journal-" + group.tier, journalTierBlock(site, group)));
    return { html: '<div class="biome-frontier__journal-tiers">' + children.map(child => child.html).join("") + '</div>', children };
}

// The fieldwork section keeps one wrapper but is patched child by child: a
// survey unlocks a note and a reward line, not the whole 9 KB section, so only
// the changed rows are parsed, diffed and laid out.
function fieldworkParts(site) {
    const fieldwork = site.identity?.fieldwork || site.fieldwork;
    if (!fieldwork) return null;
    const head = part("fw-head", '<div class="biome-frontier__section">FELDFORSCHUNG · 5 NOTIZSTUFEN · 2 AUFTRÄGE · 2 ZUSATZZYKLEN</div>');
    const intro = part("fw-intro", '<p class="biome-frontier__field-intro">Eine Notiz und ein Auftragsschritt pro Site und Jahr. Die Kette verlangt Vermessung, Tiefenvermessung, Signaturstufe, Relikt und je nach Biom Form, Nachfolger, Klimastufe oder Heritage. Jede Stufe zahlt sofort; die letzte Stufe und jeder Auftrag schließen mit einer eigenen Belohnung ab.</p>');
    const notes = part("fw-notes", '<div class="biome-frontier__field-note-chain">' + fieldwork.notes.map(note => fieldNoteRow(site, note)).join('') + '</div>');
    const orders = part("fw-orders", '<div class="biome-frontier__field-order-list">' + fieldwork.orders.map(order => fieldOrderRow(site, order)).join('') + '</div>');
    const summary = part("fw-summary", '<div class="biome-frontier__field-summary"><span>NOTIZEN ' + number(fieldwork.notesCollected) + ' / ' + number(fieldwork.notesTotal) + (fieldwork.notesComplete ? ' · KETTE KOMPLETT' : '') + '</span><span>AUFTRÄGE ' + number(fieldwork.ordersComplete) + ' / ' + number(fieldwork.ordersTotal) + '</span><span>KETTENBELOHNUNG · ' + esc(fieldwork.chainRewardSummary) + '</span></div>');
    const children = [head, intro, notes, orders, summary];
    const html = '<section class="biome-frontier__fieldwork" data-frontier-fieldwork="' + esc(site.family) + '" data-frontier-field-notes="' + number(fieldwork.notesCollected) + '" data-frontier-field-notes-total="' + number(fieldwork.notesTotal) + '" data-frontier-field-orders="' + number(fieldwork.ordersComplete) + '" data-frontier-field-orders-total="' + number(fieldwork.ordersTotal) + '" data-frontier-field-note-complete="' + (fieldwork.notesComplete ? "1" : "0") + '">' + children.map(child => child.html).join('') + '</section>';
    return { html, children };
}

function patchChildParts(parent, children, previousChildren) {
    const previous = new Map(previousChildren.map(child => [child.key, child.html]));
    const live = new Map();
    for (const node of parent.children) {
        if (node.dataset.frontierPart) live.set(node.dataset.frontierPart, node);
    }
    for (const child of children) {
        const node = live.get(child.key);
        if (!node) {
            const holder = document.createElement("div");
            holder.innerHTML = child.html;
            parent.appendChild(holder.firstElementChild);
        } else if (previous.get(child.key) !== child.html) {
            const holder = document.createElement("div");
            holder.innerHTML = child.html;
            syncNode(node, holder.firstElementChild);
        }
        live.delete(child.key);
    }
    for (const stale of live.values()) stale.remove();
}

function fieldworkBlock(site) {
    const fieldwork = site.identity?.fieldwork || site.fieldwork;
    if (!fieldwork) return '';
    return '<section class="biome-frontier__fieldwork" data-frontier-fieldwork="' + esc(site.family) + '" data-frontier-field-notes="' + number(fieldwork.notesCollected) + '" data-frontier-field-notes-total="' + number(fieldwork.notesTotal) + '" data-frontier-field-orders="' + number(fieldwork.ordersComplete) + '" data-frontier-field-orders-total="' + number(fieldwork.ordersTotal) + '" data-frontier-field-note-complete="' + (fieldwork.notesComplete ? "1" : "0") + '">'
        + '<div class="biome-frontier__section">FELDFORSCHUNG · 5 NOTIZSTUFEN · 2 AUFTRÄGE · 2 ZUSATZZYKLEN</div>'
        + '<p class="biome-frontier__field-intro">Eine Notiz und ein Auftragsschritt pro Site und Jahr. Die Kette verlangt Vermessung, Tiefenvermessung, Signaturstufe, Relikt und je nach Biom Form, Nachfolger, Klimastufe oder Heritage. Jede Stufe zahlt sofort; die letzte Stufe und jeder Auftrag schließen mit einer eigenen Belohnung ab.</p>'
        + '<div class="biome-frontier__field-note-chain">' + fieldwork.notes.map(note => fieldNoteRow(site, note)).join('') + '</div>'
        + '<div class="biome-frontier__field-order-list">' + fieldwork.orders.map(order => fieldOrderRow(site, order)).join('') + '</div>'
        + '<div class="biome-frontier__field-summary"><span>NOTIZEN ' + number(fieldwork.notesCollected) + ' / ' + number(fieldwork.notesTotal) + (fieldwork.notesComplete ? ' · KETTE KOMPLETT' : '') + '</span><span>AUFTRÄGE ' + number(fieldwork.ordersComplete) + ' / ' + number(fieldwork.ordersTotal) + '</span><span>KETTENBELOHNUNG · ' + esc(fieldwork.chainRewardSummary) + '</span></div>'
        + '</section>';
}

function actionRow(site, action) {
    return '<button type="button" class="command-choice biome-frontier__button" data-command="frontier-action" data-value="' + esc(site.id) + '" data-frontier-action="' + esc(action.id) + '"'
        + (action.enabled ? '' : ' disabled title="' + esc(action.reason) + '"') + '>'
        + esc(action.label) + ' · ' + esc(costLabel(action.cost)) + '</button>';
}

let openFrontierFamily = null;
let frontierOpenTracking = false;
// Closed site cards are the bulk of this register: fifteen bodies carried more
// than 13,000 DOM nodes and 800 KB of markup even though a closed <details>
// never lays its body out. Keep only the summaries mounted and fill a card's
// body from the freshest snapshot the first time the player opens it.
let frontierSitesByFamily = new Map();

const frontierPartCache = new Map();

function part(key, html, children) {
    if (!html) return null;
    const markup = html.replace(/^<([a-z0-9]+)/i, '<$1 data-frontier-part="' + key + '"');
    return children ? { key, html: markup, children } : { key, html: markup };
}

// The open site body is patched from the post-action view model, not rebuilt.
// Every part is a single root element stamped with its key and the markup it
// was rendered from. A refresh compares the fresh part strings with that cache
// and parses/merges only the parts whose values changed, so the 56 KB card is
// never parsed and walked as a whole on a yearly action.
function cardParts(site) {
    const fieldwork = fieldworkParts(site);
    const journal = journalParts(site);
    const actions = site.actions.length
        ? site.actions.map(action => actionRow(site, action)).join("")
        : '<span class="biome-badge">NO ACTION AVAILABLE THIS YEAR</span>';
    const parts = [
        part("profile", '<p class="biome-frontier__profile">' + esc(site.profile) + '</p>'),
        part("chips", '<div class="biome-chip-line"><small>' + esc(site.requirementPoint) + '</small>'
            + chip("BAND", site.band) + chip("SOIL", site.soil) + chip("WATER", site.water) + chip("SEASON", site.seasonality)
            + (site.originBiome ? chip("ORIGINAL BIOME", site.originBiome) : "") + '</div>'),
        part("formation", '<p class="command-note">' + esc(site.formation) + '</p>'),
        part("meters", '<div class="biome-frontier__meters">'
            + meter("CONDITION", site.condition) + meter("EXTENT", site.extent)
            + meter("WILD MAGIC", site.magic, "magic") + meter("CORRUPTION", site.corruption, "curse") + '</div>'),
        part("climate", '<div class="biome-chip-line"><small>CLIMATE</small>' + chip("ANALOGUE", site.climateAnalog)
            + chip("PRESSURE", site.climatePressure + " / 100") + chip("AGE", number(site.ageYears) + " years")
            + chip("PHASE", site.phaseLabel) + (site.vanishedYear ? chip("VANISHED", "year " + site.vanishedYear) : "")
            + (site.transfiguredYear ? chip("TRANSFIGURED", "year " + site.transfiguredYear) : "") + '</div>'),
        part("phase", '<p class="command-note">' + esc(site.phaseDetail) + ' ' + esc(site.aspectDetail) + '</p>'),
        part("last", site.history.length ? '<p class="command-note biome-frontier__last"><b>LAST DECISION · YEAR ' + number(site.history[site.history.length - 1].year) + ' · ' + esc(site.history[site.history.length - 1].kind.toUpperCase()) + '</b> ' + esc(site.history[site.history.length - 1].text) + '</p>' : ""),
        part("actions", '<div class="biome-frontier__actions">' + actions + '</div>'),
        part("acted", '<p class="command-note">' + (site.actedThisYear
            ? "One frontier action per site each year. The next annual pass reopens it."
            : site.protected
                ? "A warden's agreement is in force: annual decline is halved and the rare community has priority."
                : "Open site: harvest is cheaper now, but every take lowers condition and can cost a specialist.") + '</p>'),
        part("commissionHead", '<div class="biome-frontier__section">ROTATING FIELD COMMISSION · SIX-YEAR WORK ORDER</div>'),
        part("commission", commissionCard(site)),
        part("cyclesHead", '<div class="biome-frontier__section">ZYKLEN · 6 RHYTHMEN · ERNTE- UND REGENERATIONSFENSTER</div>'),
        part("cycles", '<div class="biome-frontier__cycles">' + site.cycles.map(cycleRow).join("") + '</div>'),
        part("hazards", '<div class="biome-frontier__hazards">' + site.hazards.map(hazardRow).join("") + '</div>'),
        part("speciesHead", '<div class="biome-frontier__section">SPECIES COHORTS · ' + number(site.livingSpecies) + ' LIVING</div>'),
        part("species", '<div class="biome-frontier__species-list">' + site.species.map(speciesRow).join("") + '</div>'),
        part("specialistsHead", '<div class="biome-frontier__section">RARE COMMUNITY · ' + number(site.livingSpecialists) + ' / ' + number(site.specialists.length) + ' LIVING</div>'),
        part("specialists", '<div class="biome-frontier__specialists">' + site.specialists.map(specialistRow).join("") + '</div>'),
        part("journalHead", '<div class="biome-frontier__section">FIELD JOURNAL · ' + number(site.journalUnlocked) + ' / ' + number(site.journalTotal) + ' RECORDED · TIER ' + site.journalTier + ' OPEN</div>'),
        part("journal", journal.html, journal.children),
        part("layersHead", site.layers.length ? '<div class="biome-frontier__section">RELICT &amp; HISTORICAL LAYERS</div>' : ""),
        part("layers", site.layers.length ? '<div class="biome-frontier__layers">' + site.layers.map(layer => '<span class="biome-badge">' + esc(layer) + '</span>').join("") + '</div>' : ""),
        part("magic", site.magicShift ? '<div class="biome-frontier__magic"><b>MAGICAL SHIFT · ' + esc(site.magicShift.label) + '</b><p>' + esc(site.magicShift.detail) + '</p></div>' : ""),
        part("identity", identityBlock(site)),
        fieldwork && part("fieldwork", fieldwork.html, fieldwork.children),
        part("goodsHead", '<div class="biome-frontier__section">RARE GOODS</div>'),
        part("goods", '<div class="biome-frontier__goods">' + site.goods.map(good => goodRow(site, good)).join("") + '</div>'),
        part("historyHead", site.history.length ? '<div class="biome-frontier__section">SITE RECORD</div>' : ""),
        part("history", site.history.length ? '<div class="biome-frontier__history">'
            + site.history.slice().reverse().map(row => '<div><b>YEAR ' + number(row.year) + ' · ' + esc(row.kind.toUpperCase()) + '</b><span>' + esc(row.text) + '</span></div>').join("") + '</div>' : ""),
    ].filter(Boolean);
    frontierPartCache.set(site.family, new Map(parts.map(entry => [entry.key, entry])));
    return parts;
}

function cardBody(site) {
    return cardParts(site).map(entry => entry.html).join("");
}

function cardSummary(site) {
    const aspectBadge = site.aspect === "natural" ? "" : '<span class="biome-badge is-rare">' + esc(site.aspectLabel.toUpperCase()) + '</span>';
    const phaseBadge = '<span class="biome-frontier__phase is-' + esc(site.phase) + '">' + esc(site.phaseLabel.toUpperCase()) + ' · ' + Math.round(site.condition) + '%</span>';
    return '<summary><span class="biome-frontier__glyph" style="--frontier-accent:' + esc(site.palette[1] || "#9fc08e") + '">' + esc(site.glyph) + '</span>'
        + '<span class="biome-frontier__title"><b>' + esc(site.name) + '</b><small>' + esc(site.label) + ' · ' + esc(site.climateAnalog) + (site.identityLabel ? ' · ' + esc(site.identityLabel) : '') + '</small></span>'
        + '<span class="biome-frontier__state">' + aspectBadge + (site.charter ? '<span class="biome-badge is-rare">CROWN CHARTER</span>' : '') + phaseBadge + '<small>' + (site.protected ? "CONSERVED" : "OPEN SITE") + ' · ' + number(site.goodsStock) + ' GOODS</small></span></summary>';
}

function cardAttributes(site, isOpen) {
    return {
        class: "biome-frontier__card",
        "data-frontier-site": site.id,
        "data-frontier-family": site.family,
        "data-frontier-phase": site.phase,
        "data-frontier-aspect": site.aspect,
        "data-frontier-condition": pct(site.condition),
        "data-frontier-extent": pct(site.extent),
        "data-frontier-magic": pct(site.magic),
        "data-frontier-corruption": pct(site.corruption),
        "data-frontier-surveyed": site.surveyed ? "1" : "0",
        "data-frontier-deep-surveyed": site.deepSurveyed ? "1" : "0",
        "data-frontier-species-count": number(site.livingSpecies),
        "data-frontier-specialist-count": number(site.livingSpecialists),
        "data-frontier-goods": number(site.goodsStock),
        "data-frontier-journal-count": number(site.journalUnlocked),
        "data-frontier-journal-total": number(site.journalTotal),
        "data-frontier-journal-tier": site.journalTier,
        "data-frontier-charter": site.charter ? "1" : "0",
        "data-frontier-cycle-harvests": site.cycleHarvests,
        "data-frontier-cycle-completions": site.cycleCompletions,
        "data-frontier-sold": number(site.sold),
        "data-frontier-commissions": number(site.commissions),
        "data-frontier-identity-stage": site.identity?.signature.stage || 0,
        "data-frontier-identity-total": site.identity?.signature.total || 0,
        "data-frontier-form-stage": site.identity?.formStage || 0,
        "data-frontier-heritage": site.identity?.heritage || 0,
        "data-frontier-field-notes": number(site.fieldwork?.notesCollected || 0),
        "data-frontier-field-orders": number(site.fieldwork?.ordersComplete || 0),
        ...(site.protected ? { "data-frontier-protected": "1" } : {}),
        ...(isOpen ? { open: "", "data-frontier-body-ready": "1" } : {}),
    };
}

function attributeMarkup(attributes) {
    return Object.entries(attributes).map(([name, value]) => value === "" ? name : name + '="' + esc(value) + '"').join(" ");
}

function card(site, index) {
    const isOpen = openFrontierFamily ? site.family === openFrontierFamily : index === 0;
    return '<details ' + attributeMarkup(cardAttributes(site, isOpen)) + '>'
        + cardSummary(site)
        + '<div class="biome-frontier__body"' + (isOpen ? ' data-frontier-body-ready="1"' : '') + '>'
        + (isOpen ? cardBody(site) : '') + '</div></details>';
}

function patchCardAttributes(card, site) {
    const wanted = cardAttributes(site, true);
    for (const [name, value] of Object.entries(wanted)) {
        if (card.getAttribute(name) !== String(value)) card.setAttribute(name, String(value));
    }
    for (const attribute of Array.from(card.attributes)) {
        if (!(attribute.name in wanted)) card.removeAttribute(attribute.name);
    }
}

// Merge the freshly built parts into the mounted body. Parts whose markup did
// not change are not parsed or touched at all; changed parts are merged leaf by
// leaf by syncNode, so untouched rows inside them keep their nodes too.
function patchFrontierCard(card, site) {
    const body = card.querySelector(".biome-frontier__body");
    if (!body) return { changed: 0, bytes: 0 };
    const previous = frontierPartCache.get(site.family);
    const parts = cardParts(site);
    const live = new Map();
    for (const child of Array.from(body.children)) {
        if (child.dataset.frontierPart) live.set(child.dataset.frontierPart, child);
    }
    let anchor = body.firstChild;
    let changed = 0;
    let bytes = 0;
    for (const entry of parts) {
        const node = live.get(entry.key);
        if (!node) {
            const holder = document.createElement("div");
            holder.innerHTML = entry.html;
            body.insertBefore(holder.firstElementChild, anchor);
            changed++;
            bytes += entry.html.length;
            continue;
        }
        const before = previous?.get(entry.key);
        if (before?.html !== entry.html) {
            const holder = document.createElement("div");
            holder.innerHTML = entry.html;
            const next = holder.firstElementChild;
            if (entry.children && before?.children) {
                syncAttributes(node, next);
                patchChildParts(node, entry.children, before.children);
            } else {
                syncNode(node, next);
            }
            changed++;
            bytes += entry.html.length;
        }
        anchor = node.nextSibling;
        live.delete(entry.key);
    }
    for (const stale of live.values()) stale.remove();
    return { changed, bytes };
}

// Click, Enter and Space all arrive as a click on the summary; capturing it
// fills the body before the browser shows the card, so the opened panel is
// never an empty frame. Hydration is idempotent and reads the latest snapshot.
function hydrateFrontierCard(card) {
    if (!card || card.dataset.frontierBodyReady === "1") return false;
    const site = frontierSitesByFamily.get(card.dataset.frontierFamily);
    const body = card.querySelector(".biome-frontier__body");
    if (!site || !body) return false;
    body.innerHTML = cardBody(site);
    body.dataset.frontierBodyReady = "1";
    card.dataset.frontierBodyReady = "1";
    return true;
}

function guide(summary) {
    const rows = summary.groups.map(group => {
        const entries = summary.requirements.filter(entry => group.ids.includes(entry.id));
        return '<div class="biome-frontier__guide-group"><h4>' + esc(group.label) + '</h4>'
            + entries.map(entry => '<article data-frontier-point="' + esc(entry.id) + '"><b>' + esc(entry.family) + ' ·</b>'
                + '<div><strong>' + esc(entry.title) + '</strong><small>' + esc(entry.point) + '</small>'
                + '<p>' + esc(entry.detail) + '</p><em>LIVE: ' + esc(entry.consumer) + '</em></div></article>').join("")
            + '</div>';
    }).join("");
    return '<details class="biome-frontier__details" data-frontier-guide="15"><summary><span>FIELD GUIDE · 15 POINTS</span><strong>1.2.23.2–16</strong><em>Every point names its live consumer</em></summary>'
        + '<div class="biome-frontier__guide">' + rows + '</div></details>';
}

function frontierSummary(summary) {
    const sites = summary.sites;
    const stats = summary.stats;
    return (''
        + '<div class="command-summary biome-frontier__summary">'
        + '<div><small>SITES</small><strong>' + number(sites.length) + ' / 15</strong></div>'
        + '<div><small>SURVEYED</small><strong>' + number(stats.surveyed) + ' / ' + number(sites.length) + '</strong></div>'
        + '<div><small>CONSERVED</small><strong>' + number(stats.conserved) + '</strong></div>'
        + '<div><small>VANISHED</small><strong>' + number(stats.vanished) + '</strong></div>'
        + '<div><small>AVERAGE CONDITION</small><strong>' + number(stats.averageCondition) + ' / 100</strong></div>'
        + '<div><small>RARE GOODS</small><strong>' + number(stats.goods) + '</strong></div>'
        + '<div><small>FIELD NOTES</small><strong>' + number(stats.discoveries) + ' / ' + number(stats.journal) + '</strong></div>'
        + '<div><small>NEUE FELDNOTIZEN</small><strong>' + number(stats.fieldNotes) + ' / ' + number(stats.fieldNotesTotal) + '</strong></div>'
        + '<div><small>FELDAUFTRÄGE</small><strong>' + number(stats.fieldOrders) + ' / 30</strong></div>'
        + '<div><small>CHARTERS</small><strong>' + number(stats.charters) + ' / ' + number(sites.length) + '</strong></div>'
        + '<div><small>COMMISSIONS</small><strong>' + number(stats.commissions) + '</strong></div>'
        + '<div><small>SIGNATURES</small><strong>' + number(stats.signatureSites) + ' / ' + number(sites.length) + '</strong></div>'
        + '<div><small>ACTIVE FORMS</small><strong>' + number(stats.activeForms) + '</strong></div>'
        + '<div><small>SUCCESSIONS</small><strong>' + number(stats.activeSuccessions) + '</strong></div>'
        + '<div><small>IDENTITY GOODS</small><strong>' + number(stats.identityStock) + ' · ' + number(stats.processedStock) + ' crafted</strong></div>'
        + '</div>'
        + '<div class="biome-frontier__climate"><div><small>SHARED CLIMATE SIGNAL</small><b>Warming ' + signed(summary.climate.warming) + ' · drift ' + number(summary.climate.drift) + '</b><p>The same drift that moves the province woods shifts these analogue labels. Cold sites lose condition; warm and dry sites may gain it until drought or fire takes the difference.</p></div>'
        + '<div><small>RARE COMMUNITIES</small><b>' + number(stats.livingSpecialists) + ' / ' + number(stats.specialists) + ' specialist species living</b><p>A specialist vanishes below 30 condition and returns at 65. Conservation halves annual decline; stabilisation holds wild magic and corruption at a workable level.</p></div></div>'
    );
}

// The first yearly action of a session used to pay V8 compilation for the
// part parser, syncNode and the attribute/header patch. Warm those exact
// functions against a detached copy once the panel has painted: the idle work
// touches no mounted node, yet the player's first click finds warm code.
// Nothing here runs unless the biome panel is actually rendered, so the
// measured cold start of the kingdom screen is untouched.
let frontierWarmToken = 0;

function warmFrontierPatch(site) {
    if (!site || typeof document === "undefined") return false;

    const holder = document.createElement("div");
    const previousOpen = openFrontierFamily;
    openFrontierFamily = site.family;
    const markup = card(site, 0);
    openFrontierFamily = previousOpen;
    holder.innerHTML = markup;
    const clone = holder.firstElementChild;
    if (!clone) return false;
    patchCardAttributes(clone, site);
    const summaryNode = clone.querySelector("summary");
    if (summaryNode) syncMarkup(summaryNode, cardSummary(site));
    const parts = cardParts(site);
    const fake = parts.map(entry => {
        if (entry.children?.length) {
            return { ...entry, html: entry.html + " ", children: entry.children.map((child, index) => index === 0 ? { ...child, html: child.html + " " } : child) };
        }
        return entry.key === "actions" ? { ...entry, html: entry.html + " " } : entry;
    });
    frontierPartCache.set(site.family, new Map(fake.map(entry => [entry.key, entry])));
    patchFrontierCard(clone, site);
    return true;
}

function scheduleFrontierWarmup(site) {
    if (!site || typeof window === "undefined") return;
    const token = ++frontierWarmToken;
    const run = () => {
        if (token !== frontierWarmToken) return;
        warmFrontierPatch(site);
    };
    const afterPaint = () => {
        if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 1500 });
        else setTimeout(run, 900);
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(afterPaint));
    else afterPaint();
}

function trackFrontierOpenCard() {
    // The panel is re-rendered after every action. Remember the card the player
    // opened last so the new DOM opens exactly that card and shows the result.
    if (frontierOpenTracking || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    frontierOpenTracking = true;
    document.addEventListener("click", event => {
        const summary = event.target?.closest?.("[data-frontier-site] > summary");
        if (summary) hydrateFrontierCard(summary.parentElement);
        // Keep the site the player last worked in open across the re-render
        // that follows an action, so its result stays beside the button.
        const site = event.target?.closest?.("[data-frontier-site]");
        if (site?.dataset.frontierFamily) openFrontierFamily = site.dataset.frontierFamily;
    }, true);
    document.addEventListener("toggle", event => {
        const card = event.target;
        if (card?.matches?.("[data-frontier-site]") && card.open) {
            openFrontierFamily = card.dataset.frontierFamily || null;
            hydrateFrontierCard(card);
        }
    }, true);
}

export function biomeFrontierBlock() {
    trackFrontierOpenCard();
    const summary = biomeFrontierSummary();
    const sites = summary.sites;
    frontierSitesByFamily = new Map(sites.map(site => [site.family, site]));
    const stats = summary.stats;
    const cards = sites.map(card).join("");
    scheduleFrontierWarmup(sites.find(entry => entry.family === openFrontierFamily) || sites[0]);
    return '<section class="biome-frontier" data-biome-frontier="15" data-frontier-sites="' + number(sites.length) + '"'
        + ' data-frontier-vanished="' + number(stats.vanished) + '" data-frontier-conserved="' + number(stats.conserved) + '">'
        + '<div class="command-section-title">FRONTIER ECOSYSTEMS · SAVANNA, COAST, ICE, DEEP, MAGIC AND MEMORY</div>'
        + '<p class="command-note biome-frontier__intro">Fifteen extreme and changing ecosystems are bound to the ordinary province atlas: savanna and dry woodland, mangrove, coral coast, alpine grassland, subarctic shrubland, ice desert, underground lakes, magical primeval forest, cursed wasteland, fungal and crystal ground, magically transfigured biomes, rare endemic communities, historical landforms, climate-shifted ecotones and catastrophe belts. Each site now carries thirty core cohorts plus three keystone species and six form species, fifteen rare specialists plus two identity specialists and two form specialists, fifteen named disturbances plus two signature disturbances, ten rare goods plus two raw and two processed chain goods, fifteen relict layers plus three identity relics, twenty-four field notes in six tiers, five linked fieldwork notes, two three-step field orders, four core recurring cycles plus two identity cycles, and three rotating six-year field commissions. A four-step signature process, two magical forms, two climate successors, two catastrophe successors and (for historical landscapes) six reconstruction works give every family its own visible arc. The short cycles open harvest windows every few years; the long cycles return across decades with trade, diplomacy, garrison morale and magic. Signature work is deliberate: one site action per year, processing once per year, and the ecological pass remains a single bounded yearly loop. Nothing here runs per frame or replaces the 36-region atlas.</p>'
        + '<div data-frontier-summary>' + frontierSummary(summary) + '</div>'
        + '<div class="biome-frontier__list">' + cards + '</div>'
        + guide(summary)
        + '<p class="command-note biome-frontier__guardrail">Guardrail: one bounded site per family, one yearly pass after the ordinary biome atlas, deterministic hashes instead of the shared RNG stream, an additive ledger under state.biomeFrontiers and save schema 15 unchanged.</p>'
        + '</section>';
}

// The register is also exposed as bounded producers for the staged panel
// hydrator. The production card already owns a lazy, keyed body cache; reusing
// those exact parts keeps one hydration path for a tab opening and a yearly
// action, so a staged mount cannot drift from the in-place refresh markup.
// The frontier summary walks all fifteen sites. A staged caller advances one
// site per part through the shared stream and hands the finished snapshot over;
// the single-string path still asks the renderer to make one on demand.
export function createPreparedBiomeFrontierSummary() {
    return createBiomeFrontierSummaryStream();
}

export function prepareBiomeFrontierSummary() {
    return biomeFrontierSummary();
}

export function renderBiomeFrontierParts(prepared = null) {
    trackFrontierOpenCard();
    const late = { summary: prepared, body: null };
    const summary = () => late.summary || (late.summary = biomeFrontierSummary());
    // Site ids come from the bounded family catalogue, so the shell and slot
    // descriptors can be registered before the heavier summary is prepared.
    const siteIds = BIOME_FRONTIER_FAMILIES.slice(0, BIOME_FRONTIER_SITE_LIMIT).map(def => "frontier-" + def.id);
    const shells = siteIds.map((siteId, index) => ({
        into: ".biome-frontier__list",
        html: () => {
            const site = summary().sites[index];
            if (!site) return "";
            const open = openFrontierFamily ? site.family === openFrontierFamily : index === 0;
            return '<details ' + attributeMarkup(cardAttributes(site, open)) + '>'
                + cardSummary(site)
                + '<div class="biome-frontier__body"' + (open ? ' data-frontier-body-ready="1"' : '') + '></div></details>';
        },
        atomic: true,
        card: true
    }));
    // Every card keeps ten bounded body slots. A closed card fills them
    // from the shared cache on click; the open card receives its full body
    // from a continuation after the shells have mounted.
    const slots = siteIds.flatMap(siteId => Array.from({ length: 10 }, () => ({
        into: '[data-frontier-site="' + esc(siteId) + '"] > .biome-frontier__body',
        html: () => "",
        atomic: true
    })));
    return [
        () => {
            const data = summary();
            const sites = data.sites;
            const stats = data.stats;
            frontierSitesByFamily = new Map(sites.map(site => [site.family, site]));
            scheduleFrontierWarmup(sites.find(entry => entry.family === openFrontierFamily) || sites[0]);
            return '<section class="biome-frontier" data-biome-frontier="15" data-frontier-sites="' + number(sites.length) + '"'
                + ' data-frontier-vanished="' + number(stats.vanished) + '" data-frontier-conserved="' + number(stats.conserved) + '">'
                + '<div class="command-section-title">FRONTIER ECOSYSTEMS · SAVANNA, COAST, ICE, DEEP, MAGIC AND MEMORY</div>'
                + '<p class="command-note biome-frontier__intro">Fifteen extreme and changing ecosystems are bound to the ordinary province atlas: savanna and dry woodland, mangrove, coral coast, alpine grassland, subarctic shrubland, ice desert, underground lakes, magical primeval forest, cursed wasteland, fungal and crystal ground, magically transfigured biomes, rare endemic communities, historical landforms, climate-shifted ecotones and catastrophe belts. Each site now carries thirty core cohorts plus three keystone species and six form species, fifteen rare specialists plus two identity specialists and two form specialists, fifteen named disturbances plus two signature disturbances, ten rare goods plus two raw and two processed chain goods, fifteen relict layers plus three identity relics, twenty-four field notes in six tiers, five linked fieldwork notes, two three-step field orders, four core recurring cycles plus two identity cycles, and three rotating six-year field commissions. A four-step signature process, two magical forms, two climate successors, two catastrophe successors and (for historical landscapes) six reconstruction works give every family its own visible arc. The short cycles open harvest windows every few years; the long cycles return across decades with trade, diplomacy, garrison morale and magic. Signature work is deliberate: one site action per year, processing once per year, and the ecological pass remains a single bounded yearly loop. Nothing here runs per frame or replaces the 36-region atlas.</p>'
                + '<div data-frontier-summary>' + frontierSummary(data) + '</div>'
                + '<div class="biome-frontier__list">';
        },
        ...shells,
        ...slots,
        () => {
            const sites = summary().sites;
            const site = sites.find((entry, index) => openFrontierFamily ? entry.family === openFrontierFamily : index === 0);
            if (!site) return "";
            if (!late.body) {
                const into = '[data-frontier-site="' + esc(site.id) + '"] > .biome-frontier__body';
                late.body = cardParts(site).filter(Boolean).map(value => ({ into, html: () => value.html, atomic: true }));
            }
            return late.body.length ? { html: "", more: late.body } : "";
        },
        { into: ".biome-frontier", html: () => guide(summary()), atomic: true },
        { into: ".biome-frontier", atomic: true,
            html: () => '<p class="command-note biome-frontier__guardrail">Guardrail: one bounded site per family, one yearly pass after the ordinary biome atlas, deterministic hashes instead of the shared RNG stream, an additive ledger under state.biomeFrontiers and save schema 15 unchanged.</p>' },
    ];
}


// A frontier action changes its own site and the shared summary, never the
// thirty-six atlas cards. Replace those two pieces in place so the register
// and the atlas keep their DOM, open card and scroll position.
// Patch a live card against freshly built markup: only text and attribute
// nodes whose value actually changed are touched. Replacing the whole ~900-node
// open body forced a full layout pass inside the yearly action (~150 ms at 4x
// CPU); walking the existing tree keeps untouched rows, focus and scroll.
function syncKey(node) {
    if (!node || node.nodeType !== 1) return "#" + (node?.nodeType ?? 0);
    return node.tagName + "|" + (typeof node.className === "string" ? node.className : "");
}

function syncAttributes(current, next) {
    // Walk attributes without allocating a NamedNodeMap copy; this card is
    // rebuilt on every yearly action and the walk must stay in single digits.
    const attributes = next.attributes;
    for (let index = 0; index < attributes.length; index++) {
        const attribute = attributes[index];
        if (current.getAttribute(attribute.name) !== attribute.value) current.setAttribute(attribute.name, attribute.value);
    }
    const currentAttributes = current.attributes;
    for (let index = currentAttributes.length - 1; index >= 0; index--) {
        const name = currentAttributes[index].name;
        if (!next.hasAttribute(name)) current.removeAttribute(name);
    }
}

function syncNode(current, next) {
    if (!current || !next) return;
    if (current.nodeType !== next.nodeType) {
        current.replaceWith(next.cloneNode(true));
        return;
    }
    if (current.nodeType === 3 || current.nodeType === 8) {
        if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
        return;
    }
    if (current.nodeType !== 1) return;
    if (current.tagName !== next.tagName) {
        current.replaceWith(next.cloneNode(true));
        return;
    }
    syncAttributes(current, next);
    const currentCount = current.childNodes.length;
    const nextCount = next.childNodes.length;
    if (currentCount === nextCount) {
        for (let index = 0; index < currentCount; index++) syncNode(current.childNodes[index], next.childNodes[index]);
        return;
    }
    const currentChildren = Array.from(current.childNodes);
    const nextChildren = Array.from(next.childNodes);
    // A section that gains or loses a row must not shift every following
    // sibling: align by tag and class instead of position so one inserted
    // paragraph does not re-materialise the whole open site body.
    const currentKeys = currentChildren.map(syncKey);
    const nextKeys = nextChildren.map(syncKey);
    const rows = currentChildren.length;
    const columns = nextChildren.length;
    const table = Array.from({ length: rows + 1 }, () => new Uint16Array(columns + 1));
    for (let row = rows - 1; row >= 0; row--) {
        for (let column = columns - 1; column >= 0; column--) {
            table[row][column] = currentKeys[row] === nextKeys[column]
                ? table[row + 1][column + 1] + 1
                : Math.max(table[row + 1][column], table[row][column + 1]);
        }
    }
    let row = 0;
    let column = 0;
    while (row < rows && column < columns) {
        if (currentKeys[row] === nextKeys[column]) {
            syncNode(currentChildren[row], nextChildren[column]);
            row++;
            column++;
        } else if (table[row + 1][column] >= table[row][column + 1]) {
            currentChildren[row].remove();
            row++;
        } else {
            current.insertBefore(nextChildren[column].cloneNode(true), currentChildren[row] || null);
            column++;
        }
    }
    while (row < rows) {
        currentChildren[row].remove();
        row++;
    }
    while (column < columns) {
        current.appendChild(nextChildren[column].cloneNode(true));
        column++;
    }
}

function syncMarkup(node, markup) {
    if (!node) return false;
    const holder = document.createElement("div");
    holder.innerHTML = markup;
    const next = holder.firstElementChild;
    if (!next) return false;
    syncNode(node, next);
    return true;
}

export function refreshBiomeFrontierBlock(family) {
    if (typeof document === "undefined") return false;
    frontierWarmToken++;
    const block = document.querySelector("[data-biome-frontier]");
    const list = block?.querySelector(".biome-frontier__list");
    if (!block || !list) return false;
    const summary = biomeFrontierSummary(family);
    const sites = summary.sites;
    const site = sites.find(entry => entry.family === family) || sites.find(entry => entry.family === openFrontierFamily);
    if (!site) return false;
    const old = block.querySelector('[data-frontier-family="' + site.family + '"]');
    if (!old) return false;
    frontierSitesByFamily = new Map(sites.map(entry => [entry.family, entry]));
    const summaryNode = block.querySelector("[data-frontier-summary]");
    if (summaryNode) syncMarkup(summaryNode, '<div data-frontier-summary>' + frontierSummary(summary) + '</div>');
    openFrontierFamily = site.family;
    if (old.dataset.frontierBodyReady === "1") {
        // The player's card is mounted: merge the new snapshot into it instead
        // of parsing a fresh 56 KB card and diffing the whole tree.
        patchCardAttributes(old, site);
        const cardSummaryNode = old.querySelector("summary");
        if (cardSummaryNode) syncMarkup(cardSummaryNode, cardSummary(site));
        patchFrontierCard(old, site);
        return true;
    }
    const index = sites.indexOf(site);
    syncMarkup(old, card(site, index));
    return true;
}

export const __internals = Object.freeze({ card, guide, actionRow, goodRow, journalRow, meter, commissionCard, TIER_LABELS });
