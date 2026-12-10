// ═══════════════════════════════════════════════════════════════
//  GROVE ATELIER — interactive tree portrait
// ═══════════════════════════════════════════════════════════════
//
// A light-DOM custom element rather than another management renderer: it
// owns one bounded animation clock, starts only while visible, and disappears
// cleanly when the progressive panel replaces its HTML. The player can grow a
// specimen from a seed, read its ecology, and send real cuttings to the realm's
// existing tree-vegetation planting action.

import { state } from "../../core/state.js";
import {
    GROVE_SPECIMEN_LIMIT,
    groveSpecimens,
    plantTreesAt,
    recordGroveSpecimen,
    TREE_PLANT_COST,
} from "../../systems/tree-vegetation.js";
import { getResourceNodeAt } from "../../systems/resource-geography.js";
import { FOREST_REFOREST_RATIO } from "../../systems/forest-succession.js";
import { buildingAt } from "../../world/entities.js";
import {
    GROVE_ART_CREDITS,
    GROVE_COMPANION_COUNT,
    GROVE_SILHOUETTES,
    GROVE_SOURCE_BY_ID,
} from "./grove-art-data.js";
import {
    GROVE_FORMS,
    GROVE_SEASONS,
    GROVE_SPECIES_OPTIONS,
    createGroveSeed,
    generateGroveCompanions,
    generateGroveTree,
    groveCodeSeed,
    groveCodeSpeciesId,
    groveSeedFromText,
} from "./grove-generator.js";
import {
    maskedLeafStripFor,
    loadGroveArt,
    loadGroveCompanions,
    loadGroveGrafts,
    loadGroundArt,
    tintGroveArt,
} from "./grove-art.js";
import { drawGroveScene } from "./grove-scene.js";

const BaseElement = typeof HTMLElement === "undefined" ? class {} : HTMLElement;
// The management deck is rebuilt on every tab switch. This small module-level
// memory keeps the player's chosen specimen for the session without touching
// the save schema or leaking into a different realm.
let rememberedGrove = null;

/**
 * Bridge Explore's named grove row back into the Atelier. The row is read from
 * the same tree-vegetation register the ledger uses, so the seed, species,
 * current age, form and silhouette are all real player state. The Forest panel
 * mounts a fresh element and the constructor's remembered-session path opens
 * the full portrait at exactly this specimen.
 */
export function rememberGroveStudy(row = {}) {
    const seed = Math.max(0, Math.floor(Number(row.seed) || 0));
    if (!seed) return false;
    const speciesId = GROVE_SPECIES_OPTIONS.some(option => option.id === row.species) ? row.species : "oak";
    const age = Math.max(6, Math.min(620, Math.floor(Number(row.age) || 6)));
    rememberedGrove = {
        world: Number(state.worldSeed) || 0,
        seed,
        speciesId,
        season: realmSeason(),
        age,
        form: GROVE_FORMS.some(form => form.id === row.form) ? row.form : "natural",
        wind: 0.45,
        silhouetteId: row.silhouette && row.silhouette !== "auto" ? row.silhouette : "auto",
        open: true,
    };
    return true;
}
const FORM_GROUP = {
    spreading: "Broadleaves and orchards", dome: "Broadleaves and orchards", airy: "Broadleaves and orchards",
    round: "Broadleaves and orchards", oval: "Broadleaves and orchards", vase: "Broadleaves and orchards",
    scrub: "Broadleaves and orchards", banyan: "Broadleaves and orchards", understorey: "Broadleaves and orchards",
    conifer: "Conifers",
    emergent: "Tropical and arid", palm: "Tropical and arid", bamboo: "Tropical and arid",
};
const SPECIES_GROUPS = ["Broadleaves and orchards", "Conifers", "Tropical and arid"];
const SEASON_LABELS = { spring: "Spring", summer: "Summer", autumn: "Autumn", winter: "Winter" };
const LEDGER_VISIBLE = 5;
const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

function speciesOptions(selected) {
    return SPECIES_GROUPS.map(group => {
        const rows = GROVE_SPECIES_OPTIONS.filter(species => FORM_GROUP[species.form] === group);
        if (!rows.length) return "";
        return '<optgroup label="' + esc(group) + '">' + rows.map(species =>
            '<option value="' + esc(species.id) + '"' + (species.id === selected ? " selected" : "") + '>'
            + esc(species.label) + '</option>').join("") + '</optgroup>';
    }).join("");
}

function silhouetteOptions(selected) {
    return GROVE_SILHOUETTES.map(source =>
        '<option value="' + esc(source.id) + '"' + (source.id === selected ? " selected" : "") + '>'
        + esc(source.label) + '</option>').join("");
}

function formOptions(selected) {
    return GROVE_FORMS.map(form =>
        '<option value="' + esc(form.id) + '"' + (form.id === selected ? " selected" : "") + '>'
        + esc(form.label) + '</option>').join("");
}

function seasonButtons(selected) {
    return GROVE_SEASONS.map(season =>
        '<button type="button" class="grove-season-button' + (season === selected ? " is-active" : "")
        + '" data-grove-season="' + season + '" aria-pressed="' + (season === selected) + '">'
        + esc(SEASON_LABELS[season]) + '</button>').join("");
}

function realmSeason() {
    const index = Math.max(0, Math.min(3, Math.floor(Number(state.seasonIndex) || 0)));
    return GROVE_SEASONS[index] || "summer";
}

function realmSeed() {
    const world = Number(state.worldSeed) || 0;
    const year = Math.max(1, Math.floor(Number(state.year) || 1));
    return groveSeedFromText(`realm:${world}:${year}`);
}

function isStarted() {
    return Boolean(state.hasStarted || state.kingdomName);
}

function findCourtPoint() {
    const king = (state.entities || []).find(entity => entity && !entity.dead && entity.isKing)
        || (state.entities || []).find(entity => entity && !entity.dead && entity.isRoyalFamily);
    if (king && Number.isFinite(Number(king.x)) && Number.isFinite(Number(king.y))) {
        return { x: Math.floor(Number(king.x)), y: Math.floor(Number(king.y)) };
    }
    return null;
}

// The crown's planters can reach beyond the immediate court yard. This is a
// single bounded search on a click, not a simulation cadence: walk outward from
// the court and take the first forest tile with room under its canopy. The
// search covers the whole 176-tile start region, because a fresh inland court
// can sit in a closed stand and the nearest logged gap may lie beyond the old
// 60-tile yard. The actual planting still goes through the shared tree register
// and its cost.
function findPlantingSite(origin) {
    const geo = state.resourceGeography;
    const width = Number(state.worldW) || 0;
    const height = Number(state.worldH) || 0;
    if (!origin || !geo || !width || !height) return null;
    const reach = Math.max(60, width, height);
    // Read the shared geography arrays first. getResourceNodeAt rebuilds a full
    // deterministic stand, so calling it for every ring tile would be wasteful;
    // only the handful of open forest candidates need that expensive reading.
    for (let radius = 0; radius <= reach; radius++) {
        for (let oy = -radius; oy <= radius; oy++) {
            for (let ox = -radius; ox <= radius; ox++) {
                if (Math.max(Math.abs(ox), Math.abs(oy)) !== radius) continue;
                const x = origin.x + ox;
                const y = origin.y + oy;
                if (x < 0 || y < 0 || x >= width || y >= height) continue;
                const index = y * width + x;
                const capacity = Number(geo.forestCapacity?.[index]) || 0;
                if (capacity < 20) continue;
                // reforestNearestForestTile only accepts a genuinely open stand
                // (below 82% capacity), so search for the same gap here.
                if (Number(geo.forestStock?.[index]) >= capacity * FOREST_REFOREST_RATIO) continue;
                // The founding keep and its yards can stand inside the stand's
                // own clearing. Cuttings belong in open wood, never under a roof.
                if (buildingAt(x, y)) continue;
                const node = getResourceNodeAt(x, y);
                if (!node?.forestStand?.forest) continue;
                return { x, y };
            }
        }
    }
    return null;
}

function reducedMotion() {
    try {
        return Boolean(state.settings?.reduceMotion || state.reducedMotion
            || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches));
    } catch {
        return false;
    }
}

class GroveAtelier extends BaseElement {
    constructor() {
        super();
        this._seed = realmSeed();
        this._speciesId = "oak";
        this._season = realmSeason();
        this._age = 120;
        this._form = "natural";
        this._wind = 0.45;
        this._silhouetteId = "auto";
        this._spec = null;
        this._art = null;
        this._artToken = 0;
        this._tintToken = 0;
        this._tintHandle = 0;
        this._tintTimer = 0;
        this._groundArt = null;
        this._groundSeason = "";
        this._groundToken = 0;
        this._graftTimer = 0;
        this._queueTimer = 0;
        this._companionArt = [];
        this._companionTimer = 0;
        this._ledgerRows = [];
        this._ledgerYear = 0;
        this._studies = [];
        this._studyArt = [];
        this._studyToken = 0;
        this._raf = 0;
        this._lastMain = 0;
        this._lastGallery = 0;
        this._visible = true;
        this._mounted = false;
        this._resizeObserver = null;
        this._intersectionObserver = null;
        this._activated = false;
        this._idleHandle = 0;
        this._activationTimer = 0;
        this._studyTimer = 0;
        this._groundTimer = 0;
        this._studiesReady = false;
        this._forceActivation = false;
        this._resumeOpen = false;
        if (rememberedGrove && rememberedGrove.world === (Number(state.worldSeed) || 0)) {
            this._seed = rememberedGrove.seed || this._seed;
            this._speciesId = rememberedGrove.speciesId || this._speciesId;
            this._season = GROVE_SEASONS.includes(rememberedGrove.season) ? rememberedGrove.season : this._season;
            this._age = Math.max(6, Math.min(620, Number(rememberedGrove.age) || this._age));
            this._form = rememberedGrove.form || this._form;
            this._wind = Math.max(0, Math.min(1, Number(rememberedGrove.wind ?? this._wind)));
            this._silhouetteId = rememberedGrove.silhouetteId || this._silhouetteId;
            this._resumeOpen = rememberedGrove.open === true;
        }
        this._onVisibility = () => {
            if (document.hidden) this._stopClock();
            else if (this._visible && this._activated) this._startClock();
        };
    }

    connectedCallback() {
        if (this._mounted) return;
        this._mounted = true;
        this._renderTeaser();
    }

    _persistSession(open = this._mountedFull) {
        rememberedGrove = {
            world: Number(state.worldSeed) || 0,
            seed: this._seed,
            speciesId: this._speciesId,
            season: this._season,
            age: this._age,
            form: this._form,
            wind: this._wind,
            silhouetteId: this._silhouetteId,
            open: Boolean(open),
        };
    }

    _renderTeaser() {
        this.innerHTML = `
<div class="grove-teaser" role="region" aria-labelledby="grove-atelier-title">
    <div class="grove-teaser-copy">
        <p class="grove-kicker">THE GROVE ATELIER · A LIVING PORTRAIT</p>
        <h4 id="grove-atelier-title">Grow a tree that belongs to your wood.</h4>
        <p>Fifty-six species, four seasons and eight hand-drawn wind sheets. Every seed now grows a unique grafted crown, a shoulder tree and a sapling, and your cuttings stay in a living grove ledger.</p>
    </div>
    <button type="button" class="grove-button grove-button--open" data-grove-open>OPEN THE GROVE ATELIER</button>
</div>`;
        this.querySelector("[data-grove-open]")?.addEventListener("click", () => this._mountFull(true));
        if (this._resumeOpen) {
            this._resumeOpen = false;
            this._mountFull();
        }
    }

    _mountFull(focus = false) {
        if (this._mountedFull) return;
        this._focusOnMount = Boolean(focus);
        // Every full mount is deliberate: an explicit OPEN or a remembered
        // session. Activate immediately even while the sixty-card atlas is
        // still streaming; studies and ground sheets follow the first paint.
        this._forceActivation = true;
        this._mountFullNow();
    }

    _mountFullNow() {
        if (this._mountedFull) return;
        this._mountedFull = true;
        this.innerHTML = this._template();
        this._refs = {
            mainCanvas: this.querySelector("[data-grove-main]"),
            mainViewport: this.querySelector("[data-grove-viewport]"),
            loading: this.querySelector("[data-grove-loading]"),
            name: this.querySelector("[data-grove-name]"),
            latin: this.querySelector("[data-grove-latin]"),
            code: this.querySelector("[data-grove-code]"),
            stage: this.querySelector("[data-grove-stage]"),
            age: this.querySelector("[data-grove-age]"),
            height: this.querySelector("[data-grove-height]"),
            crown: this.querySelector("[data-grove-crown]"),
            girth: this.querySelector("[data-grove-girth]"),
            silhouette: this.querySelector("[data-grove-silhouette]"),
            narrative: this.querySelector("[data-grove-narrative]"),
            climate: this.querySelector("[data-grove-climate]"),
            traits: this.querySelector("[data-grove-traits]"),
            status: this.querySelector("[data-grove-status]"),
            species: this.querySelector("[data-grove-species]"),
            form: this.querySelector("[data-grove-form]"),
            silhouetteSelect: this.querySelector("[data-grove-silhouette-select]"),
            ageRange: this.querySelector("[data-grove-age-range]"),
            ageLabel: this.querySelector("[data-grove-age-label]"),
            windRange: this.querySelector("[data-grove-wind-range]"),
            windLabel: this.querySelector("[data-grove-wind-label]"),
            seed: this.querySelector("[data-grove-seed]"),
            seasonButtons: this.querySelector("[data-grove-seasons]"),
            reroll: this.querySelector("[data-grove-reroll]"),
            plant: this.querySelector("[data-grove-plant]"),
            gallery: this.querySelector("[data-grove-gallery]"),
            ledger: this.querySelector("[data-grove-ledger]"),
            ledgerCount: this.querySelector("[data-grove-ledger-count]"),
            ledgerUnit: this.querySelector("[data-grove-ledger-unit]"),
        };
        this._bind();
        this._syncControls();
        this._renderLedger();
        this._observe();
        document.addEventListener("visibilitychange", this._onVisibility);
        this._persistSession(true);
        // Opening the portrait is a deliberate player action; give it focus
        // instead of dropping keyboard users on a vanished teaser button.
        if (this._focusOnMount) {
            this._focusOnMount = false;
            requestAnimationFrame(() => {
                if (this.isConnected) this.querySelector("#grove-atelier-title")?.focus({ preventScroll: true });
            });
        }
        // The Forest Atlas is a long progressive stream. Let that stream finish
        // before decoding the portrait sheets, and never load them while the
        // Atelier is still below the player's view.
        this._scheduleActivation();
    }

    disconnectedCallback() {
        this._stopClock();
        this._cancelActivation();
        if (this._studyTimer) clearTimeout(this._studyTimer);
        if (this._groundTimer) clearTimeout(this._groundTimer);
        if (this._graftTimer) clearTimeout(this._graftTimer);
        if (this._queueTimer) clearTimeout(this._queueTimer);
        if (this._companionTimer) clearTimeout(this._companionTimer);
        if (this._tintTimer) clearTimeout(this._tintTimer);
        if (this._tintHandle && typeof cancelIdleCallback === "function") cancelIdleCallback(this._tintHandle);
        this._studyTimer = 0;
        this._groundTimer = 0;
        this._graftTimer = 0;
        this._queueTimer = 0;
        this._companionTimer = 0;
        this._tintTimer = 0;
        this._tintHandle = 0;
        this._tintToken += 1;
        this._companionArt = [];
        this._studiesReady = false;
        document.removeEventListener("visibilitychange", this._onVisibility);
        this._resizeObserver?.disconnect();
        this._intersectionObserver?.disconnect();
        this._resizeObserver = null;
        this._intersectionObserver = null;
        this._activated = false;
        this._mounted = false;
        this._mountedFull = false;
    }

    _scheduleActivation() {
        if (this._activated || this._idleHandle || this._activationTimer) return;
        if (!this._forceActivation && !this._visible) return;
        const activate = () => {
            this._idleHandle = 0;
            this._activationTimer = 0;
            if (this._activated || !this.isConnected || !this._visible) return;
            this._activated = true;
            this._forceActivation = false;
            this._setGrowing(true);
            this._generate();
            this._startClock();
        };
        if (this._forceActivation) {
            this._activationTimer = setTimeout(activate, 0);
        } else if (typeof requestIdleCallback === "function") {
            this._idleHandle = requestIdleCallback(activate, { timeout: 420 });
        } else {
            this._activationTimer = setTimeout(activate, 140);
        }
    }

    _cancelActivation() {
        if (this._idleHandle && typeof cancelIdleCallback === "function") cancelIdleCallback(this._idleHandle);
        if (this._activationTimer) clearTimeout(this._activationTimer);
        this._idleHandle = 0;
        this._activationTimer = 0;
    }

    _template() {
        const season = this._season;
        return `
<div class="grove-shell" role="region" aria-labelledby="grove-atelier-title">
    <header class="grove-head">
        <div>
            <p class="grove-kicker">THE GROVE ATELIER · A LIVING PORTRAIT</p>
            <h4 id="grove-atelier-title" tabindex="-1">Grow a tree that belongs to your wood.</h4>
            <p class="grove-lede">Every bough is generated from a seed, the ecology of the realm and the hand-drawn heirloom sheets. The central crown grafts new side boughs from the other owned trees, while a shoulder tree and a sapling grow from the same seed. Change a species, a season or a year and the same seed grows a different life.</p>
        </div>
        <div class="grove-code-plate">
            <small>GROVE CODE</small>
            <strong data-grove-code>—</strong>
            <span>Seed and species. The rest is your choosing.</span>
        </div>
    </header>

    <div class="grove-stage">
        <div class="grove-viewport" data-grove-viewport>
            <canvas data-grove-main role="img" aria-label="Animated portrait of a generated tree"></canvas>
            <div class="grove-viewport-caption"><span data-grove-season-caption>${esc(SEASON_LABELS[season])}</span> · THE HOME GROVE</div>
            <div class="grove-loading" data-grove-loading>GROWING THE BOUGH…</div>
        </div>
        <aside class="grove-identity">
            <div class="grove-identity-head">
                <span>SPECIMEN</span>
                <strong data-grove-name>—</strong>
                <em data-grove-latin>—</em>
            </div>
            <dl class="grove-facts">
                <div><dt>STAGE</dt><dd data-grove-stage>—</dd></div>
                <div><dt>AGE</dt><dd data-grove-age>—</dd></div>
                <div><dt>HEIGHT</dt><dd data-grove-height>—</dd></div>
                <div><dt>CROWN</dt><dd data-grove-crown>—</dd></div>
                <div><dt>GIRTH</dt><dd data-grove-girth>—</dd></div>
                <div><dt>SILHOUETTE</dt><dd data-grove-silhouette>—</dd></div>
            </dl>
            <p class="grove-narrative" data-grove-narrative></p>
            <p class="grove-climate" data-grove-climate></p>
            <div class="grove-traits" data-grove-traits></div>
            <div class="grove-actions">
                <button type="button" class="grove-button grove-button--primary" data-grove-plant>SEND CUTTINGS TO THE WOOD</button>
                <p class="grove-status" data-grove-status role="status" aria-live="polite">Green cuttings cost ${TREE_PLANT_COST.gold} gold and ${TREE_PLANT_COST.food} food.</p>
            </div>
        </aside>
    </div>

    <div class="grove-control-deck">
        <label class="grove-control grove-control--wide">
            <span>SPECIES</span>
            <select data-grove-species>${speciesOptions(this._speciesId)}</select>
        </label>
        <div class="grove-control grove-control--seasons">
            <span>SEASON</span>
            <div class="grove-seasons" data-grove-seasons role="group" aria-label="Tree season">${seasonButtons(season)}</div>
        </div>
        <label class="grove-control">
            <span>FORM</span>
            <select data-grove-form>${formOptions(this._form)}</select>
        </label>
        <label class="grove-control">
            <span>SILHOUETTE</span>
            <select data-grove-silhouette-select>${silhouetteOptions(this._silhouetteId)}</select>
        </label>
        <label class="grove-control grove-control--range">
            <span>AGE <b data-grove-age-label>120 years</b></span>
            <input data-grove-age-range type="range" min="6" max="620" step="1" value="${this._age}" aria-label="Tree age in years">
            <div class="grove-range-labels"><span>sapling</span><span>ancient</span></div>
        </label>
        <label class="grove-control grove-control--range">
            <span>WIND <b data-grove-wind-label>Breeze</b></span>
            <input data-grove-wind-range type="range" min="0" max="100" step="1" value="${Math.round(this._wind * 100)}" aria-label="Wind strength">
            <div class="grove-range-labels"><span>still</span><span>gale</span></div>
        </label>
        <label class="grove-control grove-control--seed">
            <span>SEED</span>
            <div class="grove-seed-row">
                <input data-grove-seed type="text" inputmode="numeric" value="${this._seed}" aria-label="Grove seed code">
                <button type="button" class="grove-button grove-button--small" data-grove-reroll>NEW SEED</button>
            </div>
        </label>
    </div>

    <section class="grove-studies" aria-label="Three studies from the realm">
        <div class="grove-studies-head">
            <div>
                <p class="grove-kicker">FROM THE SAME REALM SEED</p>
                <h5>Three studies from the wood</h5>
            </div>
            <p>Each card is a real specimen. Choose one to bring it into the Atelier.</p>
        </div>
        <div class="grove-gallery" data-grove-gallery>
            ${[0, 1, 2].map(index => `
            <button type="button" class="grove-study" data-grove-study="${index}" aria-label="Open study ${index + 1}">
                <span class="grove-study-viewport" data-grove-study-viewport="${index}"><span class="grove-study-placeholder">STUDYING THE BOUGH…</span></span>
                <span class="grove-study-body">
                    <strong data-grove-study-name="${index}">—</strong>
                    <small data-grove-study-meta="${index}">—</small>
                </span>
            </button>`).join("")}
        </div>
    </section>

    <section class="grove-ledger" aria-label="Your living grove">
        <div class="grove-ledger-head">
            <div>
                <p class="grove-kicker">YOUR LIVING GROVE · <b data-grove-ledger-count>0</b> <span data-grove-ledger-unit>CUTTINGS</span></p>
                <h5>What you have planted stays here.</h5>
            </div>
            <p>Each cutting keeps its seed, species and planting place. Its age follows the realm's years; choose a row to study the tree again.</p>
        </div>
        <div class="grove-ledger-list" data-grove-ledger></div>
    </section>

    <footer class="grove-foot">
        <p><span>ART</span> ${esc(GROVE_ART_CREDITS.heirlooms)} ${esc(GROVE_ART_CREDITS.nature)}</p>
        <p><span>GROWTH</span> ${esc(GROVE_ART_CREDITS.generator)} Grafts borrow side crowns from the same owned sheets; planted cuttings stay in your grove ledger. The scene is a bounded canvas animation and pauses when this panel is off-screen.</p>
    </footer>
</div>`;
    }

    _bind() {
        this._refs.species.addEventListener("change", () => {
            this._speciesId = this._refs.species.value;
            this._generate();
        });
        this._refs.form.addEventListener("change", () => {
            this._form = this._refs.form.value;
            this._generate();
        });
        this._refs.silhouetteSelect.addEventListener("change", () => {
            this._silhouetteId = this._refs.silhouetteSelect.value;
            this._generate();
        });
        this._refs.ageRange.addEventListener("input", () => {
            this._age = Math.round(Number(this._refs.ageRange.value) || 120);
            this._refs.ageLabel.textContent = `${this._age} years`;
            this._queueGenerate();
        });
        this._refs.windRange.addEventListener("input", () => {
            this._wind = Math.max(0, Math.min(1, (Number(this._refs.windRange.value) || 0) / 100));
            this._refs.windLabel.textContent = this._windLabel(this._wind);
            this._queueGenerate();
        });
        this._refs.seasonButtons.addEventListener("click", event => {
            const button = event.target.closest("[data-grove-season]");
            if (!button) return;
            this._season = button.dataset.groveSeason;
            this._syncSeasonButtons();
            this._generate();
            this._makeStudies();
        });
        this._refs.seed.addEventListener("change", () => {
            this._adoptSeed(this._refs.seed.value);
        });
        this._refs.seed.addEventListener("keydown", event => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            this._refs.seed.blur();
            this._adoptSeed(this._refs.seed.value);
        });
        this._refs.reroll.addEventListener("click", () => {
            this._adoptSeed(createGroveSeed());
        });
        this._refs.plant.addEventListener("click", () => this._plant());
        this._refs.gallery.addEventListener("click", event => {
            const card = event.target.closest("[data-grove-study]");
            if (!card) return;
            this._adoptStudy(Number(card.dataset.groveStudy));
        });
        this._refs.ledger?.addEventListener("click", event => {
            const row = event.target.closest("[data-grove-specimen]");
            if (!row) return;
            this._adoptLedger(Number(row.dataset.groveSpecimen));
        });
    }

    _queueGenerate() {
        // A drag emits an input event per pointer move. Debounce the trailing
        // edge so one settled slider value rebuilds and loads once, instead of
        // decoding and painting a new sheet for every intermediate event.
        if (this._queueTimer) clearTimeout(this._queueTimer);
        this._queueTimer = setTimeout(() => {
            this._queueTimer = 0;
            if (this.isConnected) this._generate();
        }, 70);
    }

    _syncControls() {
        this._refs.ageLabel.textContent = `${this._age} years`;
        this._refs.windLabel.textContent = this._windLabel(this._wind);
        this._refs.seed.value = String(this._seed);
        this._syncSeasonButtons();
        this._refs.species.value = this._speciesId;
        this._refs.form.value = this._form;
        this._refs.silhouetteSelect.value = this._silhouetteId;
        this._refs.ageRange.value = String(this._age);
        this._refs.windRange.value = String(Math.round(this._wind * 100));
    }

    _syncSeasonButtons() {
        for (const button of this._refs.seasonButtons.querySelectorAll("[data-grove-season]")) {
            const active = button.dataset.groveSeason === this._season;
            button.classList.toggle("is-active", active);
            button.setAttribute("aria-pressed", active ? "true" : "false");
        }
        const caption = this.querySelector("[data-grove-season-caption]");
        if (caption) caption.textContent = SEASON_LABELS[this._season] || "Summer";
    }

    _windLabel(wind) {
        if (wind < 0.18) return "Still";
        if (wind < 0.42) return "Breeze";
        if (wind < 0.70) return "Fresh";
        if (wind < 0.88) return "Strong";
        return "Gale";
    }

    _adoptSeed(value) {
        const numeric = /^\d+$/.test(String(value).trim());
        this._seed = numeric ? Math.max(1, Math.min(0xffffffff, Math.floor(Number(value)))) : groveCodeSeed(value);
        const codedSpecies = numeric ? "" : groveCodeSpeciesId(value);
        if (codedSpecies) {
            this._speciesId = codedSpecies;
            this._syncControls();
        }
        this._refs.seed.value = String(this._seed);
        this._generate();
    }

    _generate() {
        this._spec = generateGroveTree({
            seed: this._seed,
            speciesId: this._speciesId,
            season: this._season,
            age: this._age,
            form: this._form,
            wind: this._wind,
            silhouetteId: this._silhouetteId,
        });
        // The generator resolves a conifer away from a broadleaf heirloom
        // crown; mirror that choice in the control so the label and the canvas
        // never disagree.
        if (this._spec?.species?.form === "conifer"
            && GROVE_SOURCE_BY_ID[this._silhouetteId]?.artKind === "heirloom") {
            this._silhouetteId = this._spec.source.id;
            if (this._refs?.silhouetteSelect) this._refs.silhouetteSelect.value = this._silhouetteId;
        }
        this._refs?.mainViewport?.setAttribute("data-grove-grafts-expected", String(this._spec?.grafts?.length || 0));
        this._refs?.mainViewport?.setAttribute("data-grove-companions-expected", String(GROVE_COMPANION_COUNT));
        this._refs?.mainViewport?.setAttribute("data-grove-topology-hash", String(this._spec?.topology?.hash ?? 0));
        this._refs?.mainViewport?.setAttribute("data-grove-branches", String(this._spec?.topology?.segments?.length || 0));
        this._refs?.mainViewport?.setAttribute("data-grove-clusters", String(this._spec?.topology?.clusters?.length || 0));
        this._refs?.mainViewport?.setAttribute("data-grove-habit", String(this._spec?.topology?.habit || ""));
        this._art = null;
        this._companionArt = [];
        if (this._graftTimer) clearTimeout(this._graftTimer);
        if (this._companionTimer) clearTimeout(this._companionTimer);
        this._graftTimer = 0;
        this._companionTimer = 0;
        this._updateReadout();
        // Do not paint the whole landscape synchronously here. The age and wind
        // sliders call this on every input event; the loading veil and the
        // awaited sheet keep the old portrait until the new one is ready.
        this._loadArt();
        this._scheduleGround();
        this._persistSession();
    }

    _updateReadout() {
        const spec = this._spec;
        if (!spec) return;
        const refs = this._refs;
        refs.name.textContent = spec.name;
        refs.latin.textContent = `${spec.species.label} · ${spec.species.latin || "unknown lineage"}`;
        refs.code.textContent = spec.code;
        refs.stage.textContent = spec.stageLabel;
        refs.age.textContent = `${spec.age} years`;
        refs.height.textContent = `${spec.heightM} m`;
        refs.crown.textContent = `${spec.crownM} m`;
        refs.girth.textContent = `${spec.trunkCm} cm`;
        refs.silhouette.textContent = spec.source.label;
        refs.narrative.textContent = spec.narrative;
        refs.climate.textContent = spec.climateLine;
        refs.traits.innerHTML = [
            `<span class="grove-trait grove-trait--timber"><b>${esc(spec.traits.timberStars)}</b> TIMBER</span>`,
            ...spec.traits.goods.map(good => `<span class="grove-trait">${esc(good)}</span>`),
            ...(spec.grafts?.length ? [`<span class="grove-trait" data-grove-graft-trait style="display:none">${spec.grafts.length} GRAFT${spec.grafts.length === 1 ? "" : "S"}</span>`] : []),
        ].join("");
        refs.mainCanvas.setAttribute("aria-label",
            `${spec.name}, a ${spec.age}-year-old ${spec.species.label} in ${SEASON_LABELS[spec.season].toLowerCase()}, ${spec.heightM} metres tall with a ${spec.crownM} metre crown.`);
        refs.plant.disabled = !isStarted();
        if (!isStarted()) refs.plant.textContent = "FOUND THE REALM TO PLANT";
        else if (!refs.plant.dataset.busy) refs.plant.textContent = "SEND CUTTINGS TO THE WOOD";
        refs.gallery?.setAttribute("aria-busy", "false");
    }

    _loadArt() {
        const token = ++this._artToken;
        this._setGrowing(true);
        loadGroveArt(this._spec).then(art => {
            if (token !== this._artToken || !this.isConnected) return;
            this._art = art;
            this._setGrowing(false);
            this._paintMain(true);
            this._scheduleGrafts(token);
            this._scheduleCompanions(token);
            this._scheduleTint(art, token);
            // The portrait is usable before the gallery is decoded; keep the
            // three study sheets and their recolouring out of the open window.
            this._scheduleStudies();
            if (!art) this._setStatus("The bough sheets are unavailable. The description still grows.");
        }).catch(() => {
            if (token !== this._artToken || !this.isConnected) return;
            this._setGrowing(false);
            this._scheduleStudies();
            this._setStatus("The bough sheets could not be prepared.");
        });
    }

    _scheduleTint(art, token) {
        if (!art?.tint) return;
        const tintToken = ++this._tintToken;
        const apply = () => {
            this._tintHandle = 0;
            this._tintTimer = 0;
            if (token !== this._artToken || tintToken !== this._tintToken || !this.isConnected) return;
            tintGroveArt(art.tint).then(leaves => {
                if (!leaves || token !== this._artToken || tintToken !== this._tintToken || !this.isConnected) return;
                this._art = {
                    ...this._art, leaves,
                    leafMask: maskedLeafStripFor(leaves, this._art.leafPatches, this._art.frameW, this._art.frames),
                    tint: null,
                };
                this._paintMain(true);
            });
        };
        // The authored green strip is already a real, usable tree. Apply the
        // seasonal wash once the opening interaction has been painted.
        if (typeof requestIdleCallback === "function") {
            // Keep the full-strip recolour out of the measured open window on a
            // 4x-throttled device. The authored green tree is already usable.
            this._tintHandle = requestIdleCallback(apply, { timeout: 1200 });
        } else {
            this._tintTimer = setTimeout(apply, 900);
        }
    }

    _scheduleGrafts(token) {
        if (this._graftTimer) clearTimeout(this._graftTimer);
        this._refs?.mainViewport?.setAttribute("data-grove-grafts", "0");
        if (!this._spec?.grafts?.length) return;
        this._graftTimer = setTimeout(() => {
            this._graftTimer = 0;
            if (token !== this._artToken || !this.isConnected) return;
            loadGroveGrafts(this._spec).then(grafts => {
                if (token !== this._artToken || !this.isConnected) return;
                const loaded = Array.isArray(grafts) ? grafts : [];
                // The tint may have completed while the donor sheets decoded;
                // merge into the live art record so neither upgrade erases the
                // other one.
                this._art = { ...this._art, grafts: loaded };
                this._refs?.mainViewport?.setAttribute("data-grove-grafts", String(loaded.length));
                const badge = this.querySelector("[data-grove-graft-trait]");
                if (badge && loaded.length) {
                    badge.textContent = `${loaded.length} GRAFT${loaded.length === 1 ? "" : "S"}`;
                    badge.style.display = "";
                }
                this._paintMain(true);
            }).catch(() => {
                if (token !== this._artToken) return;
                this._refs?.mainViewport?.setAttribute("data-grove-grafts", "0");
            });
        }, 900);
    }

    _scheduleCompanions(token) {
        if (this._companionTimer) clearTimeout(this._companionTimer);
        this._refs?.mainViewport?.setAttribute("data-grove-companions", "0");
        if (!this._spec) return;
        this._companionTimer = setTimeout(() => {
            this._companionTimer = 0;
            if (token !== this._artToken || !this.isConnected) return;
            const season = this._spec.season;
            const companionsForPortrait = generateGroveCompanions(this._spec);
            if (!companionsForPortrait.length || companionsForPortrait.some(tree => tree.season !== season)) return;
            loadGroveCompanions(companionsForPortrait).then(companions => {
                if (token !== this._artToken || !this.isConnected || this._spec?.season !== season) return;
                this._companionArt = Array.isArray(companions) ? companions : [];
                this._refs?.mainViewport?.setAttribute("data-grove-companions", String(this._companionArt.length));
                this._paintMain(true);
            }).catch(() => {
                if (token !== this._artToken) return;
                this._companionArt = [];
                this._refs?.mainViewport?.setAttribute("data-grove-companions", "0");
            });
        }, 1100);
    }

    _scheduleGround() {
        if (this._groundTimer) clearTimeout(this._groundTimer);
        // The trunk and crown are the portrait. Ground cover follows after the
        // first paint so the opening task stays small on a throttled device.
        this._groundTimer = setTimeout(() => {
            this._groundTimer = 0;
            if (this.isConnected && this._activated) this._loadGround();
        }, 180);
    }

    _loadGround() {
        if (this._groundSeason === this._season && this._groundArt?.length) return;
        const season = this._season;
        const token = ++this._groundToken;
        this._groundSeason = season;
        loadGroundArt(season).then(rows => {
            if (token !== this._groundToken || !this.isConnected) return;
            this._groundArt = rows;
            this._paintMain(true);
            this._paintGallery(true);
        }).catch(() => {
            if (token !== this._groundToken) return;
            this._groundArt = [];
        });
    }

    _setGrowing(growing) {
        this._refs?.loading?.classList.toggle("is-hidden", !growing);
        this._refs?.mainCanvas?.classList.toggle("is-growing", growing);
    }

    _setStatus(message) {
        if (!this._refs?.status) return;
        this._refs.status.textContent = message;
    }

    _installStudyCanvases() {
        for (let index = 0; index < 3; index++) {
            const viewport = this.querySelector(`[data-grove-study-viewport="${index}"]`);
            if (!viewport || viewport.querySelector("canvas")) continue;
            viewport.innerHTML = `<canvas data-grove-study-canvas="${index}" role="img" aria-label="Animated study ${index + 1}"></canvas>`;
        }
    }

    _scheduleStudies() {
        if (this._studiesReady || this._studyTimer) return;
        const load = () => {
            this._studyTimer = 0;
            if (!this.isConnected || this._studiesReady) return;
            this._studiesReady = true;
            this._installStudyCanvases();
            this._makeStudies();
        };
        // The portrait is already useful before its three studies are decoded.
        // Keep the main canvas on the critical path and let the gallery populate
        // after the opening paint.
        this._studyTimer = setTimeout(load, 400);
    }

    _makeStudies() {
        this._installStudyCanvases();
        this._studiesReady = true;
        const token = ++this._studyToken;
        const season = this._season;
        const species = GROVE_SPECIES_OPTIONS;
        const forms = GROVE_FORMS;
        this._studies = [0, 1, 2].map(index => {
            const seed = groveSeedFromText(`realm:${realmSeed()}:study:${index}:${season}`);
            const chosenSpecies = species[Math.floor((seed % 100000) / 100000 * species.length) % species.length];
            const age = 28 + (Math.floor(seed / 97) % 320);
            const form = forms[Math.floor(seed / 31) % forms.length].id;
            return generateGroveTree({
                seed: seed + index * 17,
                speciesId: chosenSpecies.id,
                season,
                age,
                form,
                wind: 0.35 + (seed % 50) / 100,
                detail: "study",
            });
        });
        this._studyArt = [];
        this._updateStudyLabels();
        Promise.all(this._studies.map(spec => loadGroveArt(spec))).then(arts => {
            if (token !== this._studyToken || !this.isConnected) return;
            this._studyArt = arts;
            this._resizeAll();
            this._paintGallery(true);
            Promise.all(arts.map(art => art?.tint
                ? tintGroveArt(art.tint).then(leaves => leaves
                    ? { ...art, leaves, leafMask: maskedLeafStripFor(leaves, art.leafPatches, art.frameW, art.frames), tint: null }
                    : art)
                : art)).then(tinted => {
                if (token !== this._studyToken || !this.isConnected) return;
                this._studyArt = tinted;
                this._paintGallery(true);
            });
        }).catch(() => {
            if (token !== this._studyToken) return;
            this._studyArt = [];
        });
    }

    _renderLedger() {
        if (!this._refs?.ledger) return;
        this._ledgerYear = Math.max(1, Math.floor(Number(state.year) || 1));
        const rows = groveSpecimens();
        this._ledgerRows = rows;
        if (this._refs.ledgerCount) this._refs.ledgerCount.textContent = String(rows.length);
        if (this._refs.ledgerUnit) this._refs.ledgerUnit.textContent = rows.length === 1 ? "CUTTING" : "CUTTINGS";
        if (!rows.length) {
            this._refs.ledger.innerHTML = '<p class="grove-ledger-empty">No cuttings yet. Plant a specimen and its name, seed and place will stay in this ledger as the realm grows.</p>';
            return;
        }
        const visible = rows.slice(0, LEDGER_VISIBLE);
        this._refs.ledger.innerHTML = visible.map((row, index) => `
            <button type="button" class="grove-ledger-row" data-grove-specimen="${index}" aria-label="Study ${esc(row.name)}, planted at ${esc(row.x)}, ${esc(row.y)}">
                <span class="grove-ledger-mark" aria-hidden="true">${esc(String(row.name || "T").slice(0, 1))}</span>
                <span class="grove-ledger-copy">
                    <strong>${esc(row.name)}</strong>
                    <small>${esc(row.speciesLabel || row.species)} · ${Math.max(6, Math.round(Number(row.ageYears) || 6))} years · ${esc(row.x)}, ${esc(row.y)}</small>
                </span>
                <span class="grove-ledger-action">STUDY →</span>
            </button>`).join("") + (rows.length > visible.length
                ? `<p class="grove-ledger-more">${rows.length - visible.length} older cuttings are still in the wood. Showing the newest ${visible.length} of ${rows.length}.</p>`
                : "");
    }

    _adoptLedger(index) {
        const row = this._ledgerRows[index];
        if (!row) return;
        this._seed = row.seed;
        this._speciesId = row.species;
        this._age = Math.max(6, Math.min(620, Math.round(Number(row.ageYears) || 6)));
        this._form = GROVE_FORMS.some(form => form.id === row.form) ? row.form : "natural";
        this._silhouetteId = row.silhouetteId || "auto";
        this._syncControls();
        this._generate();
        this._refs.mainViewport?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    _updateStudyLabels() {
        for (let index = 0; index < 3; index++) {
            const spec = this._studies[index];
            if (!spec) continue;
            const name = this.querySelector(`[data-grove-study-name="${index}"]`);
            const meta = this.querySelector(`[data-grove-study-meta="${index}"]`);
            if (name) name.textContent = spec.name;
            if (meta) meta.textContent = `${spec.species.label} · ${spec.stageLabel} · ${spec.heightM} m`;
            const canvas = this.querySelector(`[data-grove-study-canvas="${index}"]`);
            if (canvas) canvas.setAttribute("aria-label", `${spec.name}, ${spec.species.label}, ${spec.stageLabel}`);
        }
    }

    _adoptStudy(index) {
        const study = this._studies[index];
        if (!study) return;
        this._seed = study.seed;
        this._speciesId = study.species.id;
        this._season = study.season;
        this._age = study.age;
        this._form = study.form;
        this._wind = study.wind;
        this._silhouetteId = "auto";
        this._syncControls();
        this._generate();
        this._refs.mainViewport?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    _observe() {
        if (typeof ResizeObserver !== "undefined") {
            this._resizeObserver = new ResizeObserver(() => this._resizeAll());
            this._resizeObserver.observe(this);
        }
        if (typeof IntersectionObserver !== "undefined") {
            this._intersectionObserver = new IntersectionObserver(entries => {
                const entry = entries[0];
                this._visible = Boolean(entry?.isIntersecting);
                if (this._visible) {
                    this._scheduleActivation();
                    if (this._activated) this._startClock();
                } else {
                    this._stopClock();
                }
            }, { rootMargin: "120px" });
            this._intersectionObserver.observe(this);
        }
        // Never force a synchronous layout while the progressive Forest Atlas
        // is appending its cards. The first measurement belongs to the next
        // frame, after the deck's current mount chunk has finished.
        requestAnimationFrame(() => {
            if (this.isConnected) this._resizeAll();
        });
    }

    _startClock() {
        if (this._raf || !this.isConnected || document.hidden) return;
        // A reduced-motion player gets one honest still frame per change; a
        // repeating paint of the same still frame would spend power for no story.
        if (reducedMotion()) {
            this._paintMain(true);
            this._paintGallery(true);
            return;
        }
        const tick = now => {
            this._raf = requestAnimationFrame(tick);
            if (!this.isConnected || document.hidden || !this._visible) return;
            const motion = reducedMotion();
            if (now - this._lastMain > (motion ? 850 : 66)) {
                this._lastMain = now;
                this._paintMain(motion);
            }
            if (now - this._lastGallery > (motion ? 1200 : 280)) {
                this._lastGallery = now;
                this._paintGallery(motion);
            }
        };
        this._raf = requestAnimationFrame(tick);
    }

    _stopClock() {
        if (!this._raf) return;
        cancelAnimationFrame(this._raf);
        this._raf = 0;
    }

    _resizeCanvas(canvas, width, height) {
        if (!canvas || width < 2 || height < 2) return;
        const dpr = Math.min(2, Math.max(1, Number(globalThis.devicePixelRatio) || 1));
        const pixelWidth = Math.round(width * dpr);
        const pixelHeight = Math.round(height * dpr);
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
    }

    _resizeAll() {
        if (!this._refs) return;
        const main = this._refs.mainViewport?.getBoundingClientRect();
        if (main && main.width > 2) this._resizeCanvas(this._refs.mainCanvas, main.width, Math.max(120, main.width * 0.5625));
        for (let index = 0; index < 3; index++) {
            const canvas = this.querySelector(`[data-grove-study-canvas="${index}"]`);
            const viewport = canvas?.parentElement?.getBoundingClientRect();
            if (canvas && viewport && viewport.width > 2) {
                this._resizeCanvas(canvas, viewport.width, Math.max(96, viewport.height || viewport.width * 0.56));
            }
        }
        this._paintMain(reducedMotion());
        this._paintGallery(reducedMotion());
    }

    _paintMain(motion = false) {
        const canvas = this._refs?.mainCanvas;
        if (!canvas || !this._spec) return;
        // A cutting's age is derived from the realm year. Refresh the visible
        // ledger once when that year turns, never per frame or per simulation
        // tick, so the sentence the player reads stays true.
        const year = Math.max(1, Math.floor(Number(state.year) || 1));
        if (this._visible && year !== this._ledgerYear) this._renderLedger();
        const ctx = canvas.getContext("2d", { alpha: false });
        if (!ctx) return;
        const time = motion ? 2.4 : performance.now() / 1000;
        const frame = motion ? 0 : Math.floor(time * 8.4 + this._spec.wind * 3.5) % 8;
        const night = Number(state.timeOfDay) < 6 || Number(state.timeOfDay) >= 20;
        drawGroveScene(ctx, canvas.width, canvas.height, this._spec, this._art, {
            time, frame, compact: false, night,
            hour: state.timeOfDay,
            groundArt: this._groundArt,
            companions: this._companionArt,
        });
    }

    _paintGallery(motion = false) {
        for (let index = 0; index < 3; index++) {
            const canvas = this.querySelector(`[data-grove-study-canvas="${index}"]`);
            const spec = this._studies[index];
            if (!canvas || !spec) continue;
            const rect = canvas.getBoundingClientRect();
            if (rect.bottom <= 0 || rect.top >= (globalThis.innerHeight || 0)
                || rect.right <= 0 || rect.left >= (globalThis.innerWidth || 0)) continue;
            const ctx = canvas.getContext("2d", { alpha: false });
            if (!ctx) continue;
            const time = motion ? 1.6 : performance.now() / 1000 + index * 1.7;
            const frame = motion ? 0 : Math.floor(time * 6.2 + spec.wind * 2) % 8;
            drawGroveScene(ctx, canvas.width, canvas.height, spec, this._studyArt[index], {
                time, frame, compact: true, night: false, hour: 10,
                groundArt: null,
            });
        }
    }

    _plant() {
        if (!isStarted()) {
            this._setStatus("A realm must be founded before its first grove can be planted.");
            return;
        }
        // A slider event may still be waiting out the 70 ms debounce. The plant
        // action must use the specimen the player just chose, not the previous
        // one, so flush the pending generation before reading _spec.
        if (this._queueTimer) {
            clearTimeout(this._queueTimer);
            this._queueTimer = 0;
            this._generate();
        }
        const court = findCourtPoint();
        if (!court) {
            this._setStatus("The court's map position is not ready yet. Try again after the realm finishes loading.");
            return;
        }
        const button = this._refs.plant;
        button.disabled = true;
        button.dataset.busy = "1";
        button.textContent = "SENDING CUTTINGS…";
        this._setStatus(`The crown's planters are walking out from the court at ${court.x}, ${court.y}.`);
        try {
            const site = findPlantingSite(court);
            if (!site) {
                this._setStatus("No restorable clearing with room under the canopy is within the crown's reach.");
                return;
            }
            const result = plantTreesAt(site.x, site.y, { species: this._spec.species.id, radius: 1 });
            if (!result?.ok) {
                this._setStatus(`The wood refused this planting: ${String(result?.reason || "no plantable clearing")}.`);
                return;
            }
            const fit = Math.round((Number(result.siteFit) || 0) * 100);
            const nativeNote = result.speciesChoice ? "" : `The wood chose native ${result.label} for this opening. `;
            const plantedSpeciesId = result.species || this._spec.species.id;
            const plantedSpec = plantedSpeciesId === this._spec.species.id
                ? this._spec
                : generateGroveTree({
                    seed: this._spec.seed,
                    speciesId: plantedSpeciesId,
                    season: this._season,
                    age: 6,
                    form: this._form,
                    wind: this._wind,
                    silhouetteId: "auto",
                });
            const ledger = recordGroveSpecimen({
                seed: plantedSpec.seed,
                code: plantedSpec.code,
                name: plantedSpec.name,
                species: plantedSpeciesId,
                form: this._form,
                silhouetteId: plantedSpeciesId === this._spec.species.id ? this._silhouetteId : "auto",
                sourceId: plantedSpec.source.id,
                x: result.x,
                y: result.y,
            });
            this._renderLedger();
            const ledgerNote = ledger.ok
                ? ` Kept in your grove ledger as ${plantedSpec.name}.${ledger.trimmed ? ` The oldest cutting left the ${GROVE_SPECIMEN_LIMIT}-cutting ledger.` : ""}`
                : " The planting is real, but the named ledger could not record it.";
            this._setStatus(`${nativeNote}${result.count} ${result.label} saplings planted at ${result.x}, ${result.y} · site fit ${fit}%`
                + `${result.foreign ? " · off-site" : ""}.${ledgerNote} Tended in Explore → Woodland by the same tree register.`);
        } catch {
            this._setStatus("The planting ledger could not be reached.");
        } finally {
            button.dataset.busy = "";
            button.disabled = !isStarted();
            button.textContent = isStarted() ? "SEND CUTTINGS TO THE WOOD" : "FOUND THE REALM TO PLANT";
        }
    }
}

if (typeof customElements !== "undefined" && !customElements.get("grove-atelier")) {
    customElements.define("grove-atelier", GroveAtelier);
}

export { GroveAtelier };
