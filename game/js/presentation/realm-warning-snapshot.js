// A read-only HUD warning model. Domain systems keep their own state; this
// module only derives the small list of things a player must act on. It is
// called from renderTopStatus(), which the game loop already throttles to the
// HUD cadence, so no scan happens per frame or per simulation tick.
import { state } from "../core/state.js";
import { TYPE } from "../core/types.js";
import { getRealmDamageSnapshot } from "../systems/building-repair.js";
import { getRoadConditionSnapshot } from "../systems/roads.js";
import { getDebtPressure, getFoodCrisisSnapshot } from "../systems/economy-cycle.js";
import { getWaterCoverage } from "../systems/health.js";
import { waterRealmSnapshot } from "../systems/water.js";
import { TECHNOLOGIES, scholarCapacity } from "../systems/research.js";
import { getWarehouseSnapshot } from "../systems/logistics.js";
import { DIPLOMATIC_REALMS } from "../systems/diplomacy-config.js";

const DETAIL_LIMIT = 120;
let cachedRoadKey = "";
let cachedRoadSnapshot = null;
let cachedWaterKey = "";
let cachedWaterModel = null;
let cachedWaterCondition = null;

function limitText(value) {
    const text = String(value || "").replace(/\s+/g, " ").trim();
    return text.length > DETAIL_LIMIT ? text.slice(0, DETAIL_LIMIT - 1) + "…" : text;
}

// An heirless crown is the one state a realm cannot recover from, and nothing
// on the HUD mentioned it: the live year-35 realm had a 57 year old sovereign, no
// consort, no royal child and no designated heir, so the succession pass returns
// no-living-heir and the crown passes to no one, while the warnings badge showed
// ROAD WEAR · 1 and said nothing about the line. The scan is one bounded walk of
// the entity array, cached by the identities that can change the answer.
let cachedHeirKey = "";
let cachedHeirWatch = null;

// A worked field can slide under its own soil ceiling and keep being worked,
// and nothing on the HUD said so. The reading lives in that one farm's card, so
// a player who never opens it loses yield in silence. One bounded walk of the
// entity array, cached by the identities that can change the answer.
let cachedFieldKey = "";
let cachedFieldWatch = null;

function readTiredFields() {
    if (!state.hasStarted) return { count: 0, worstPercent: 0 };
    const entities = Array.isArray(state.entities) ? state.entities : [];
    const key = [state.worldEpoch || 0, entities.length, Number(state.year) || 0].join("|");
    if (cachedFieldKey === key) return cachedFieldWatch;
    let count = 0;
    let worst = 100;
    for (const entity of entities) {
        if (!entity || entity.dead || entity.type !== TYPE.FARM) continue;
        const field = entity.field;
        if (!field || typeof field !== "object") continue;
        // A resting or fallow field is meant to be low: that is the recovery
        // the player already chose, so it is not a warning.
        if (field.resting || field.stage === "fallow") continue;
        const ceiling = Number(field.maxFertility);
        const fertility = Number(field.fertility);
        if (!Number.isFinite(ceiling) || ceiling <= 0 || !Number.isFinite(fertility)) continue;
        const share = fertility / ceiling;
        if (share >= 0.6) continue;
        count += 1;
        worst = Math.min(worst, Math.round(share * 100));
    }
    cachedFieldKey = key;
    cachedFieldWatch = { count, worstPercent: count ? worst : 0 };
    return cachedFieldWatch;
}

function readHeirWatch() {
    const royal = state.royal;
    if (!royal || !state.hasStarted) return null;
    const entities = Array.isArray(state.entities) ? state.entities : [];
    const key = [state.worldEpoch || 0, royal.heirId || "", entities.length,
        Number(state.year) || 0].join("|");
    if (cachedHeirKey === key) return cachedHeirWatch;
    let king = null;
    let royals = 0;
    for (const entity of entities) {
        if (!entity || entity.dead) continue;
        if (entity.isKing) king = entity;
        else if (entity.isRoyalFamily) royals += 1;
    }
    const age = Math.round(Number(king?.age) || 0);
    cachedHeirKey = key;
    // A young sovereign is expected to marry and have children, so the row waits
    // for the crown to be old enough that the line is the player's next problem.
    cachedHeirWatch = king && !royal.heirId && royals === 0 && age >= 45
        ? { name: String(king.name || "The sovereign"), age }
        : null;
    return cachedHeirWatch;
}

function entry(id, label, detail, panel, extra = {}) {
    return { id, label, detail: limitText(detail), panel, ...extra };
}

// getRoadConditionSnapshot() walks roads and settlement obligations. Cache it
// by the existing revision and annual survey year; building/placing a road and
// running a wear survey both change that key. worldEpoch keeps a loaded save
// from reusing the previous realm's cached row.
function readRoadCondition() {
    const key = [state.worldEpoch || 0, Number(state.roads?.revision) || 0,
        Number(state.roads?.lastWearYear) || 0].join("|");
    if (!cachedRoadSnapshot || cachedRoadKey !== key) {
        cachedRoadKey = key;
        cachedRoadSnapshot = getRoadConditionSnapshot();
    }
    return cachedRoadSnapshot;
}

// Water quality and well coverage change on construction, population and the
// annual water pass, not on every frame. Cache the derived risk by those
// identities so the HUD cadence pays for one bounded snapshot per real change.
// A missing water model (start screen, unit fixture) stays silent instead of
// creating a realm-sized province ledger just to paint a warning.
function readWaterCondition() {
    if (!state.water) return null;
    const activeEvents = (Array.isArray(state.water.events) ? state.water.events : [])
        .filter(event => event && event.active);
    // Living residents and completed wells both change the health coverage
    // without changing the entity array length (a death or a ruined well is a
    // flag, not a removal). Count them in the same bounded pass so a cleared
    // warning cannot outlive the well it described until the next annual tick.
    const entities = Array.isArray(state.entities) ? state.entities : [];
    let population = 0;
    let wells = 0;
    for (const entity of entities) {
        if (!entity || entity.dead) continue;
        if (entity.type === TYPE.VILLAGER) population += 1;
        else if (entity.type === TYPE.WELL
            && !(entity.construction && Number(entity.construction.stage) < 3)) wells += 1;
    }
    const key = [state.worldEpoch || 0, state.worldSeed || 0, state.year || 0,
        state.seasonIndex || 0, Number(state.water.revision) || 0,
        entities.length, Number(state.city?.constructionVersion) || 0,
        Number(state.buildingCollisionVersion) || 0, population, wells,
        activeEvents.length,
        // The recession rewrites an event's effect during the year without
        // necessarily bumping the water revision; the tooltip must follow it.
        activeEvents.map(event => (event.id || "") + ":" + (event.effect || "")).join(",")].join("|");
    // A fresh game or a loaded realm can start again at the same revision,
    // calendar and entity counts. The model identity keeps the previous realm's
    // cached condition from answering for the new water ledger.
    if (cachedWaterCondition && cachedWaterModel === state.water && cachedWaterKey === key) {
        return cachedWaterCondition;
    }
    const realm = waterRealmSnapshot();
    cachedWaterModel = state.water;
    cachedWaterKey = key;
    cachedWaterCondition = {
        quality: Math.max(0, Math.min(100, Math.round(Number(realm.quality) || 0))),
        coverage: getWaterCoverage(),
        stress: Math.max(0, Math.min(1, Number(realm.groundwaterStress) || 0)),
        drought: Math.max(0, Math.min(1, Number(realm.drought) || 0)),
        population,
        events: activeEvents
    };
    return cachedWaterCondition;
}

function waterWarning(condition) {
    if (!condition) return null;
    if (condition.events.length) {
        const event = condition.events[condition.events.length - 1];
        const effect = String(event.effect || event.message || "").replace(/\s+/g, " ").trim();
        return entry("water-event", "WATER EVENT · " + String(event.label || event.kind || "FLOOD").toUpperCase(),
            condition.events.length + " active · " + (effect || "repair the affected waterworks"), "water",
            { waterDeck: "overview" });
    }
    if (condition.quality < 45) {
        const detail = ["source quality " + condition.quality];
        if (condition.population >= 4) detail.push("drinking coverage " + Math.round(condition.coverage * 100) + "%");
        if (condition.stress >= 0.6) detail.push("groundwater " + Math.round(condition.stress * 100) + "% stressed");
        return entry("water-quality", "WATER QUALITY · " + condition.quality,
            detail.join(" · ") + " · filters and clean water restore it", "water",
            { waterDeck: "rivers" });
    }
    if (condition.population >= 6 && condition.coverage < 0.45) {
        return entry("water-supply", "WATER SUPPLY · " + Math.round(condition.coverage * 100) + "%",
            condition.population + " residents · build wells or cisterns before sickness spreads", "water",
            { waterDeck: "works" });
    }
    if (condition.stress >= 0.7 || condition.drought >= 0.6) {
        const pressure = Math.round(Math.max(condition.stress, condition.drought) * 100);
        return entry("water-stress", "WATER STRESS · " + pressure + "%",
            "Aquifer depletion · irrigation and filters reduce the draw", "water",
            { waterDeck: "groundwater" });
    }
    return null;
}

// A sick resident is dropped from the workforce ledger (getWorkforceSnapshot
// skips anyone whose illnessUntilTick is still ahead), so their workplace loses
// real output. The HUD only said OUTBREAK for a spreading disease, so a realm
// with a handful of wounded, poisoned or feverish people lost a fifth of its
// labour in silence: the live year-46 realm ran with four of 54 sick and no
// warning at all, and an expedition wound lands here too. One bounded walk over
// the entity array, the same cost the water reader already pays per HUD tick.
function readSickHands() {
    const entities = Array.isArray(state.entities) ? state.entities : [];
    let population = 0;
    let sick = 0;
    for (const entity of entities) {
        if (!entity || entity.dead || entity.type !== TYPE.VILLAGER) continue;
        population += 1;
        if (Number(entity.illnessUntilTick) > state.tick) sick += 1;
    }
    return { population, sick };
}

// Store space is read fresh, because a single delivery can fill a warehouse
// between two HUD ticks. The guard only skips the walk on a realm with no store
// at all, so a fresh realm pays one pass over its entities, not a ledger.
function readStoreSpace() {
    if (!state.hasStarted) return null;
    const entities = state.entities || [];
    let stores = 0;
    for (const entity of entities) {
        if (entity && !entity.dead && entity.warehouse) stores += 1;
        if (stores > 0) break;
    }
    return stores ? getWarehouseSnapshot() : null;
}

// A store with no room turns real work into nothing: a harvest or a field
// delivery that finds every warehouse full is refused, and the goods are gone.
// Nothing else in the HUD said so, and the production register only names the
// blocked building after the player opens it.
export function getRealmWarningSnapshot() {
    const entries = [];
    const activeEvent = state.activeEvent;
    if (activeEvent) {
        entries.push(entry(
            activeEvent.dismissed ? "issue-deferred" : "issue",
            activeEvent.dismissed ? "REALM ISSUE DEFERRED" : "REALM ISSUE",
            activeEvent.title || "An unresolved issue awaits the crown",
            // The live OPEN ISSUE control is in the Chronicle panel; the
            // Decisions tab is the royal-house screen and cannot resolve it.
            "chronicle"
        ));
    }
    const outbreakActive = Boolean(state.health?.outbreakActive);
    if (outbreakActive) {
        entries.push(entry("outbreak", "OUTBREAK",
            (state.health.disease && state.health.disease !== "none"
                ? String(state.health.disease).toUpperCase()
                : "A sickness is spreading"), "health"));
    } else if (state.hasStarted) {
        // Not an outbreak, just people who are ill: two or more, or one in a
        // small realm where one pair of hands is a real share of the labour.
        const hands = readSickHands();
        if (hands.sick >= 2 || (hands.sick >= 1 && hands.population > 0 && hands.sick / hands.population >= 0.15)) {
            entries.push(entry("sick-hands", "SICK HANDS · " + hands.sick,
                hands.sick + " of " + hands.population + " residents cannot work · healers, medicine or herbs shorten it",
                "health"));
        }
    }
    if (state.raidActive) {
        entries.push(entry("raid", "RAID", "Hostiles are inside the realm", "military"));
    }
    const tideWaves = (state.goblinTide?.waves || []).filter(wave => wave && wave.stage !== "broken");
    if (tideWaves.length) {
        const king = (state.entities || []).find(entity => entity && !entity.dead && entity.isKing);
        const nearest = tideWaves.reduce((best, wave) => {
            if (!best) return wave;
            const dx = (Number(wave.x) || 0) - Number(king?.x ?? state.worldW / 2);
            const dy = (Number(wave.y) || 0) - Number(king?.y ?? state.worldH / 2);
            const bx = (Number(best.x) || 0) - Number(king?.x ?? state.worldW / 2);
            const by = (Number(best.y) || 0) - Number(king?.y ?? state.worldH / 2);
            return Math.hypot(dx, dy) < Math.hypot(bx, by) ? wave : best;
        }, null);
        const distance = Math.round(Math.hypot(
            (Number(nearest.x) || 0) - Number(king?.x ?? state.worldW / 2),
            (Number(nearest.y) || 0) - Number(king?.y ?? state.worldH / 2)
        ));
        const mouths = tideWaves.reduce((sum, wave) => sum + Math.max(0, Math.round(Number(wave.population) || 0)), 0);
        entries.push(entry("goblin-tide", "GOBLIN TIDE · " + String(nearest.name || "A band").toUpperCase(),
            tideWaves.length + " band" + (tideWaves.length === 1 ? "" : "s") + " · nearest " + distance + " tiles · " + mouths + " mouths",
            "migrations"));
    }

    const damage = getRealmDamageSnapshot();
    if (damage.damaged > 0) {
        const worst = damage.worst
            ? damage.worst.name + " " + Math.max(0, Math.round(damage.worst.ratio * 100)) + "%"
            : "damaged structure";
        entries.push(entry("structure-damage", "STRUCTURE DAMAGE · " + damage.damaged,
            worst + " · " + damage.missingHp + " HP missing", "buildings"));
    }

    const tired = readTiredFields();
    if (tired.count) {
        entries.push(entry("tired-soil", "TIRED SOIL · " + tired.count,
            "Lowest field at " + tired.worstPercent + "% of its soil ceiling · let it rest or rotate crops",
            "build", { buildCategory: "production" }));
    }

    const water = waterWarning(readWaterCondition());
    if (water) entries.push(water);

    const roads = readRoadCondition();
    if (roads.worn > 0) {
        entries.push(entry("road-wear", "ROAD WEAR · " + roads.worn,
            "Worst " + roads.worst + "% · " + (roads.obligation?.owed?.wood || 0) + " wood owed",
            "build", { buildCategory: "roads" }));
    }

    const activeHazards = Array.isArray(state.environmentalHazards?.active)
        ? state.environmentalHazards.active
        : [];
    if (activeHazards.length) {
        entries.push(entry("hazards", "HAZARDS ACTIVE · " + activeHazards.length,
            activeHazards.slice(0, 3).map(hazard => String(hazard.label || hazard.mechanic || "hazard")).join(", "),
            "hazards"));
    }

    // A drawn card waits until the player places or discards it, and nothing
    // else in the HUD says so. On the live year-30 realm a single Sea Charts
    // card had sat in the hand unseen.
    const hand = Array.isArray(state.hand) ? state.hand : [];
    if (state.hasStarted && hand.length) {
        const card = hand[0];
        const name = String(card?.baseName || card?.name || "A card").toUpperCase();
        entries.push(entry("card-waiting", "CARD WAITING · " + name,
            hand.length === 1 ? "Place it on the map or discard it" : hand.length + " cards wait in your hand",
            "cards"));
    }

    // Points can pile up with nothing being studied. A player who never opens
    // a project sees no progress at all, so the banked reserve itself is the
    // warning, and it names the cheapest next study.
    const research = state.research;
    if (research && !research.activeTech) {
        const reserve = Math.max(0, Math.round(Number(research.reserve) || 0));
        const completed = research.completed || {};
        const next = TECHNOLOGIES
            .filter(tech => !completed[tech.id])
            .sort((a, b) => a.cost - b.cost)[0];
        if (next && reserve >= next.cost) {
            entries.push(entry("research-idle", "RESEARCH IDLE · " + reserve + " POINTS",
                "Nothing is being studied · " + next.label + " costs " + next.cost, "research"));
        }
    }

    // A realm that builds a temple or a court opens a research post and can
    // then leave it empty for years: the live realm ran to year 14 with 0 of 29
    // technologies and an empty post, and nothing on the HUD said so. Every
    // other empty thing has a warning, so the empty post gets one too. A fresh
    // realm has no post at all, so it stays quiet until a research building
    // stands, and the row names the post count it could fill.
    const scholarsAppointed = Array.isArray(state.research?.scholars) ? state.research.scholars.length : 0;
    if (scholarsAppointed === 0) {
        const posts = scholarCapacity();
        if (posts >= 2) {
            entries.push(entry("research-post", "RESEARCH POST EMPTY",
                "No scholar is appointed · " + posts + " posts stand open in temples and courts", "research"));
        }
    }

    const stores = readStoreSpace();
    if (stores && stores.capacity > 0 && stores.used > 0) {
        const freeShare = stores.free / stores.capacity;
        if (freeShare <= 0.1) {
            const fullest = stores.rows.reduce((best, row) => {
                if (!best) return row;
                const share = row.capacity > 0 ? row.used / row.capacity : 0;
                return share > (best.capacity > 0 ? best.used / best.capacity : 0) ? row : best;
            }, null);
            const detail = freeShare <= 0
                ? "No free space in " + stores.rows.length + " store" + (stores.rows.length === 1 ? "" : "s")
                    + " · harvests and deliveries are refused"
                : Math.round(freeShare * 100) + "% free of " + Math.round(stores.capacity)
                    + (fullest ? " · fullest " + String(fullest.profileLabel || "store") + " "
                        + Math.round(fullest.used) + "/" + Math.round(fullest.capacity) : "");
            entries.push(entry("storage-full",
                "STORAGE · " + Math.round(100 - freeShare * 100) + "% FULL",
                detail + " · build or extend a warehouse", "economy"));
        }
    }

    // Neighbouring courts slide in silence. The live year-33 realm carried every
    // relation between 31 and 39, no envoy and no treaty, while a border incident
    // only needs the relation under about 21 (20 plus the crown's dread relief),
    // and nothing in this list mentioned diplomacy at all. A court still admits a
    // gift, an envoy or a trade agreement, so a court with none of the three and a
    // relation under 35 is the one row a player can still turn around by choice.
    const courts = Array.isArray(state.diplomacy?.realms) ? state.diplomacy.realms : [];
    const drifting = courts
        .filter(court => court && court.treaty !== "war" && !court.envoyId
            && Number(court.relation) < 35)
        .sort((a, b) => Number(a.relation) - Number(b.relation));
    if (drifting.length) {
        const worst = drifting[0];
        const definition = DIPLOMATIC_REALMS.find(row => row.id === worst.id);
        const name = String(definition?.name || worst.id || "A neighbouring court").toUpperCase();
        entries.push(entry("diplomacy-drift", "COURT DRIFTING · " + name,
            "Relation " + Math.round(Number(worst.relation) || 0) + " · no envoy, no treaty"
                + (drifting.length > 1 ? " · " + (drifting.length - 1) + " more court" + (drifting.length > 2 ? "s" : "") : "")
                + " · send a gift or appoint an envoy",
            "diplomacy"));
    }

    const heirWatch = readHeirWatch();
    if (heirWatch) {
        entries.push(entry("no-heir", "NO HEIR · " + heirWatch.name.toUpperCase(),
            (heirWatch.age > 0 ? "The sovereign is " + heirWatch.age + " · " : "")
                + "the crown passes to no one · a royal marriage or a royal child under DECISIONS keeps the line alive",
            "dynasty"));
    }

    const crisis = getFoodCrisisSnapshot();
    const debtPressure = getDebtPressure();
    const severity = Number(crisis.severity) || 0;
    if (severity >= 0.25 || debtPressure >= 0.75) {
        const pieces = [];
        if (severity >= 0.25) pieces.push("food crisis " + Math.round(severity * 100) + "%");
        if (debtPressure >= 0.75) pieces.push("debt pressure " + Math.round(debtPressure * 100) + "%");
        entries.push(entry("economy", "ECONOMY", pieces.join(" · "), "economy"));
    }

    return {
        count: entries.length,
        entries,
        labels: entries.map(item => item.label),
        summary: entries.map(item => item.detail ? item.label + " — " + item.detail : item.label).join(" · "),
        primary: entries[0] || null
    };
}
