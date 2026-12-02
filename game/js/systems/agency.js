// Yearly personal needs and goal selection. Values represent satisfaction (0-100).
import { state } from "../core/state.js";
import { TYPE } from "../core/types.js";
import { ROUTINE } from "../core/config.js";
import { addLog } from "../core/event-log.js";
import { ensurePersonProfile, addPersonMemory, NEEDS } from "./people.js";

const NEED_GOALS = Object.freeze({
    food: "secure_food",
    rest: "seek_rest",
    safety: "seek_safety",
    belonging: "build_bonds",
    purpose: "find_purpose"
});
const clamp = value => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

// Household wellbeing is the realm-facing reading of the five needs every
// named resident already carries. It is published once per year by the same
// pass that updates those needs, then read O(1) by the ledger and the morale
// tick. The weights sum to one; the neutral score is the value older saves and
// a realm without residents fall back to.
export const HOUSEHOLD_WELLBEING_NEUTRAL = 60;
export const HOUSEHOLD_NEED_KEYS = Object.freeze([...NEEDS]);
export const HOUSEHOLD_NEED_WEIGHTS = Object.freeze({
    food: 0.26,
    rest: 0.16,
    safety: 0.22,
    belonging: 0.18,
    purpose: 0.18
});
export const HOUSEHOLD_WORK_FACTOR_MIN = 0.94;
export const HOUSEHOLD_WORK_FACTOR_MAX = 1.03;
export const HOUSEHOLD_MORALE_DRIFT_MIN = -0.5;
export const HOUSEHOLD_MORALE_DRIFT_MAX = 0.25;
// A healthy realm sits between these two scores. The effect deliberately has
// a wide neutral band: a mature realm should not carry a permanent modifier
// merely because its households are ordinary. Genuine strain slows the
// workshops; exceptional contentment is the only source of a bonus.
export const HOUSEHOLD_STRAINED_BELOW = 55;
export const HOUSEHOLD_CONTENT_AT = 90;
// A need below this value is a personal crisis. Food and safety are the
// survival needs: a resident at rock bottom there is hungry or in danger, and
// that reaches the realm ledger even when the average is comfortable. A crisis
// in purpose or belonging is still counted and shown, but it does not stop the
// workshops.
export const HOUSEHOLD_CRISIS_NEED = 15;

const needValue = value => {
    const numeric = finiteScore(value);
    return Number.isFinite(numeric) ? Math.max(0, Math.min(100, numeric)) : 50;
};
const round1 = value => Math.round((Number(value) || 0) * 10) / 10;
const round3 = value => Math.round((Number(value) || 0) * 1000) / 1000;
// Stored save fields must be a number or a numeric string. Arrays, booleans
// and objects are malformed, not clever ways to write 5 or 1.
const finiteScore = value => {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (typeof value !== "string") return NaN;
    const text = value.trim();
    if (text === "") return NaN;
    const numeric = Number(text);
    return Number.isFinite(numeric) ? numeric : NaN;
};
// One predicate owns what counts as a measured snapshot. The panel getter and
// the two hot readers share it, so a malformed save cannot show an empty panel
// while the ledger and morale tick still apply a stored bonus.
function hasMeasuredHouseholdWellbeing(stored) {
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return false;
    if (!Number.isFinite(finiteScore(stored.score))) return false;
    const sample = Math.floor(finiteScore(stored.sample) || 0);
    if (sample <= 0) return false;
    const needs = stored.needs;
    if (!needs || typeof needs !== "object" || Array.isArray(needs)) return false;
    for (const key of HOUSEHOLD_NEED_KEYS) {
        if (!Number.isFinite(finiteScore(needs[key]))) return false;
    }
    let crisis = 0;
    if (stored.crisis !== undefined) {
        const count = finiteScore(stored.crisis);
        if (!Number.isInteger(count) || count < 0 || count > sample) return false;
        crisis = count;
    }
    let survivalCrisis = 0;
    if (stored.survivalCrisis !== undefined) {
        const count = finiteScore(stored.survivalCrisis);
        if (!Number.isInteger(count) || count < 0 || count > sample || count > crisis) return false;
        survivalCrisis = count;
    }
    if (survivalCrisis > 0) {
        const worst = finiteScore(stored.survivalWorst);
        if (!Number.isFinite(worst) || worst < 0 || worst >= HOUSEHOLD_CRISIS_NEED) return false;
    }
    // A claimed crisis must name a genuine worst need below 15. Without this,
    // a corrupt save can show "1 resident in crisis (worst food 100/100)" while
    // still granting the contentment bonus.
    if (stored.worst !== undefined) {
        const worst = stored.worst;
        if (!worst || typeof worst !== "object" || Array.isArray(worst)) return false;
        if (!HOUSEHOLD_NEED_KEYS.includes(worst.key)) return false;
        const value = finiteScore(worst.value);
        if (!Number.isFinite(value) || value < 0 || value > 100) return false;
        if (value < HOUSEHOLD_CRISIS_NEED) {
            if (crisis <= 0) return false;
            if ((worst.key === "food" || worst.key === "safety") && survivalCrisis <= 0) return false;
        } else if (crisis > 0) {
            return false;
        }
    } else if (crisis > 0) {
        return false;
    }
    return true;
}
function survivalShareFor(survivalCrisis, sample) {
    const boundedSample = Math.max(0, Math.floor(finiteScore(sample) || 0));
    if (!boundedSample) return 0;
    const boundedSurvival = Math.min(boundedSample, Math.max(0, Math.floor(finiteScore(survivalCrisis) || 0)));
    return round3(boundedSurvival / boundedSample);
}
const clampShare = value => Math.max(0, Math.min(1, Number.isFinite(Number(value)) ? Number(value) : 0));
const crisisWeight = share => share > 0 ? Math.max(0.01, Math.min(0.06, share * 0.1)) : 0;
const survivalSeverity = worstValue => worstValue < HOUSEHOLD_CRISIS_NEED
    ? 1 - worstValue / HOUSEHOLD_CRISIS_NEED : 0;

// A resident with a fully met set of needs scores 100; a resident with none
// met scores 0. The score is deliberately a weighted mean, not a minimum, so
// one missing need visibly lowers the realm average without erasing the rest.
export function householdWellbeingScore(person) {
    const needs = person?.needs && typeof person.needs === "object" ? person.needs : {};
    let score = 0;
    for (const key of HOUSEHOLD_NEED_KEYS) score += needValue(needs[key]) * HOUSEHOLD_NEED_WEIGHTS[key];
    return clamp(score);
}

// The average score sets a wide neutral band: ordinary realms carry no
// permanent modifier. A survival crisis in any resident adds a bounded strain
// on top, so one hungry or threatened resident cannot be averaged away.
function workFactorFor(score, survivalShare = 0, survivalWorst = 100) {
    const value = needValue(score);
    let factor = 1;
    if (value < HOUSEHOLD_STRAINED_BELOW) {
        factor = HOUSEHOLD_WORK_FACTOR_MIN +
            (value / HOUSEHOLD_STRAINED_BELOW) * (1 - HOUSEHOLD_WORK_FACTOR_MIN);
    } else if (value > HOUSEHOLD_CONTENT_AT) {
        factor = 1 + ((value - HOUSEHOLD_CONTENT_AT) / (100 - HOUSEHOLD_CONTENT_AT)) *
            (HOUSEHOLD_WORK_FACTOR_MAX - 1);
    }
    const share = clampShare(survivalShare);
    const severity = survivalSeverity(needValue(survivalWorst));
    // A survival crisis cancels any average-score bonus; the realm cannot be
    // "content" while a resident is hungry or in danger.
    if (share > 0 && severity > 0) factor = Math.min(factor, 1 - crisisWeight(share) * severity);
    return round3(Math.max(HOUSEHOLD_WORK_FACTOR_MIN, Math.min(HOUSEHOLD_WORK_FACTOR_MAX, factor)));
}

function moraleDriftFor(score, survivalShare = 0, survivalWorst = 100) {
    const value = needValue(score);
    let drift = 0;
    if (value < HOUSEHOLD_STRAINED_BELOW) {
        drift = HOUSEHOLD_MORALE_DRIFT_MIN * (1 - value / HOUSEHOLD_STRAINED_BELOW);
    } else if (value > HOUSEHOLD_CONTENT_AT) {
        drift = ((value - HOUSEHOLD_CONTENT_AT) / (100 - HOUSEHOLD_CONTENT_AT)) * HOUSEHOLD_MORALE_DRIFT_MAX;
    }
    const share = clampShare(survivalShare);
    const severity = survivalSeverity(needValue(survivalWorst));
    if (share > 0 && severity > 0) {
        drift = Math.min(drift, -Math.max(0.05, Math.min(0.5, share * 0.6)) * severity);
    }
    return round3(Math.max(HOUSEHOLD_MORALE_DRIFT_MIN, Math.min(HOUSEHOLD_MORALE_DRIFT_MAX, drift)));
}

function bandFor(score, survivalShare = 0, survivalWorst = 100, crisisShare = 0) {
    const value = needValue(score);
    if (value < HOUSEHOLD_STRAINED_BELOW) return "strained";
    if (clampShare(survivalShare) > 0 && survivalSeverity(needValue(survivalWorst)) > 0) return "strained";
    if (value > HOUSEHOLD_CONTENT_AT && clampShare(crisisShare) === 0) return "content";
    return "steady";
}

function lowestNeed(needs) {
    let key = HOUSEHOLD_NEED_KEYS[0];
    for (const candidate of HOUSEHOLD_NEED_KEYS) {
        if (needs[candidate] < needs[key]) key = candidate;
    }
    return { key, value: needs[key] };
}

function normalizeWorst(stored, fallback) {
    if (!stored || typeof stored !== "object" || Array.isArray(stored)) return fallback;
    const key = HOUSEHOLD_NEED_KEYS.includes(stored.key) ? stored.key : fallback.key;
    const value = finiteScore(stored.value);
    return { key, value: Number.isFinite(value) ? needValue(value) : fallback.value };
}

// One builder owns the published shape. Defaults, a loaded save and the annual
// pass all pass through it, so a snapshot with sample 0 cannot keep a score or
// an effect from an unmeasured save, and crisis shares are always derived from
// the counts rather than trusted from disk.
function buildHouseholdWellbeing({ score, sample, needs, worst, crisis, survivalCrisis, survivalWorst, year }) {
    const normalizedSample = Math.max(0, Math.floor(finiteScore(sample) || 0));
    const normalizedNeeds = {};
    for (const key of HOUSEHOLD_NEED_KEYS) normalizedNeeds[key] = needValue(needs?.[key]);
    const lowest = lowestNeed(normalizedNeeds);
    const normalizedCrisis = Math.min(normalizedSample, Math.max(0, Math.floor(finiteScore(crisis) || 0)));
    const normalizedSurvival = Math.min(normalizedCrisis, Math.max(0, Math.floor(finiteScore(survivalCrisis) || 0)));
    const crisisShare = normalizedSample ? round3(normalizedCrisis / normalizedSample) : 0;
    const survivalShare = survivalShareFor(normalizedSurvival, normalizedSample);
    const normalizedScore = clamp(score);
    // No survival crisis means the sentinel is 100, never an arbitrary stored
    // value. The empty default, a content realm and a purpose-only crisis all
    // publish the same sentinel.
    const normalizedSurvivalWorst = normalizedSurvival > 0 ? needValue(survivalWorst) : 100;
    return {
        score: normalizedScore,
        sample: normalizedSample,
        needs: normalizedNeeds,
        lowest,
        worst: normalizeWorst(worst, lowest),
        crisis: normalizedCrisis,
        survivalCrisis: normalizedSurvival,
        crisisShare,
        survivalShare,
        survivalWorst: normalizedSurvivalWorst,
        workFactor: workFactorFor(normalizedScore, survivalShare, normalizedSurvivalWorst),
        moraleDrift: moraleDriftFor(normalizedScore, survivalShare, normalizedSurvivalWorst),
        band: bandFor(normalizedScore, survivalShare, normalizedSurvivalWorst, crisisShare),
        year: Math.max(0, Math.floor(finiteScore(year) || 0))
    };
}

function defaultHouseholdWellbeing() {
    const needs = {};
    for (const key of HOUSEHOLD_NEED_KEYS) needs[key] = HOUSEHOLD_WELLBEING_NEUTRAL;
    return buildHouseholdWellbeing({
        score: HOUSEHOLD_WELLBEING_NEUTRAL,
        sample: 0,
        needs,
        worst: { key: HOUSEHOLD_NEED_KEYS[0], value: HOUSEHOLD_WELLBEING_NEUTRAL },
        crisis: 0,
        survivalCrisis: 0,
        survivalWorst: HOUSEHOLD_WELLBEING_NEUTRAL,
        year: 0
    });
}

export function getHouseholdWellbeing() {
    const stored = state.economy && typeof state.economy === "object" ? state.economy.householdWellbeing : null;
    // There is no measured reading without a sample, complete needs and a
    // usable survival-worst value when a survival crisis is claimed. Anything
    // incomplete reads as the empty neutral state everywhere.
    if (!hasMeasuredHouseholdWellbeing(stored)) return defaultHouseholdWellbeing();
    const score = finiteScore(stored.score);
    const sample = Math.floor(finiteScore(stored.sample) || 0);
    const needs = {};
    for (const key of HOUSEHOLD_NEED_KEYS) needs[key] = stored.needs[key];
    return buildHouseholdWellbeing({
        score,
        sample,
        needs,
        worst: stored.worst,
        crisis: stored.crisis,
        survivalCrisis: stored.survivalCrisis,
        survivalWorst: stored.survivalWorst,
        year: stored.year
    });
}

// Hot-path readers used by the ledger and the morale tick. Both are scalar
// reads and arithmetic only; they allocate nothing, share the measured guard
// with the panel and use the same rounded share as the published snapshot, so
// the displayed factors and the applied factors cannot drift apart.
export function householdWorkFactor() {
    const stored = state.economy?.householdWellbeing;
    if (!hasMeasuredHouseholdWellbeing(stored)) return 1;
    const score = clamp(stored.score);
    const sample = Math.floor(finiteScore(stored.sample) || 0);
    const crisis = Math.max(0, Math.floor(finiteScore(stored.crisis) || 0));
    const survivalCrisis = Math.min(crisis, Math.max(0, Math.floor(finiteScore(stored.survivalCrisis) || 0)));
    return workFactorFor(score, survivalShareFor(survivalCrisis, sample), stored.survivalWorst);
}

export function householdMoraleDrift() {
    const stored = state.economy?.householdWellbeing;
    if (!hasMeasuredHouseholdWellbeing(stored)) return 0;
    const score = clamp(stored.score);
    const sample = Math.floor(finiteScore(stored.sample) || 0);
    const crisis = Math.max(0, Math.floor(finiteScore(stored.crisis) || 0));
    const survivalCrisis = Math.min(crisis, Math.max(0, Math.floor(finiteScore(stored.survivalCrisis) || 0)));
    return moraleDriftFor(score, survivalShareFor(survivalCrisis, sample), stored.survivalWorst);
}

function summarizeHouseholdWellbeing(entities, year) {
    const totals = {};
    for (const key of HOUSEHOLD_NEED_KEYS) totals[key] = 0;
    let scoreTotal = 0;
    let sample = 0;
    let crisis = 0;
    let survivalCrisis = 0;
    let worst = { key: HOUSEHOLD_NEED_KEYS[0], value: 100 };
    let survivalWorst = 100;
    for (const entity of entities) {
        const person = entity.person;
        if (!person?.needs) continue;
        sample++;
        let personCrisis = false;
        let personSurvival = false;
        for (const key of HOUSEHOLD_NEED_KEYS) {
            const value = needValue(person.needs[key]);
            totals[key] += value;
            if (value < worst.value) worst = { key, value: round1(value) };
            if (value < HOUSEHOLD_CRISIS_NEED) {
                personCrisis = true;
                if ((key === "food" || key === "safety") && value < survivalWorst) survivalWorst = value;
            }
            if ((key === "food" || key === "safety") && value < HOUSEHOLD_CRISIS_NEED) personSurvival = true;
        }
        if (personCrisis) crisis++;
        if (personSurvival) survivalCrisis++;
        scoreTotal += householdWellbeingScore(person);
    }
    const needs = {};
    for (const key of HOUSEHOLD_NEED_KEYS) needs[key] = sample ? round1(totals[key] / sample) : HOUSEHOLD_WELLBEING_NEUTRAL;
    const score = sample ? clamp(scoreTotal / sample) : HOUSEHOLD_WELLBEING_NEUTRAL;
    return buildHouseholdWellbeing({
        score,
        sample,
        needs,
        worst: sample ? worst : { key: HOUSEHOLD_NEED_KEYS[0], value: HOUSEHOLD_WELLBEING_NEUTRAL },
        crisis,
        survivalCrisis,
        survivalWorst: sample ? round1(survivalWorst) : HOUSEHOLD_WELLBEING_NEUTRAL,
        year
    });
}

function hasNearbyThreat(entity, enemies) {
    for (const enemy of enemies) {
        if (Math.hypot(entity.x - enemy.x, entity.y - enemy.y) <= 14) return true;
    }
    return false;
}

function updateNeeds(entity, person, population, foodPerResident, enemies) {
    const needs = person.needs;
    const traits = person.traits;
    const foodDelta = foodPerResident >= 1.25 ? 3 : foodPerResident >= 0.75 ? 1 :
        foodPerResident >= 0.4 ? -4 : -9;
    const phase = Number(entity.routinePhase);
    const restDelta = phase === ROUTINE.RESTING ? 4 : phase === ROUTINE.WORKING ? -2 : 1;
    const threatened = hasNearbyThreat(entity, enemies);
    const safetyDelta = threatened ? -Math.max(4, 10 - Math.round((traits.courage - 50) / 20)) :
        state.morale < 35 ? -5 : state.morale < 55 ? -2 : 1;
    const recentSocial = person.relationships.some(link => link.lastInteractionTick >= Math.max(0, state.tick - 400));
    const familyLinks = person.kinship.parents.length + person.kinship.children.length +
        person.kinship.partners.filter(link => ["partner", "married"].includes(link.status)).length;
    const belongingDelta = recentSocial ? 3 + Math.round(traits.sociability / 50) :
        familyLinks > 0 ? 1 : traits.sociability >= 70 ? -3 : -1;
    const employed = Boolean(entity.isKing || (entity.workplace && !entity.workplace.dead) ||
        (entity.job && entity.job !== "wanderer"));
    const purposeDelta = employed ? 2 + Math.round(traits.discipline / 70) : -2;

    needs.food = clamp(needs.food + foodDelta);
    needs.rest = clamp(needs.rest + restDelta);
    needs.safety = clamp(needs.safety + safetyDelta);
    needs.belonging = clamp(needs.belonging + belongingDelta);
    needs.purpose = clamp(needs.purpose + purposeDelta);
}

function chooseGoal(person) {
    const needs = Object.entries(person.needs).sort((a, b) => a[1] - b[1]);
    const mostUrgent = needs[0];
    if (mostUrgent && mostUrgent[1] < 35) {
        return {
            id: NEED_GOALS[mostUrgent[0]],
            priority: clamp(100 - mostUrgent[1]),
            reason: mostUrgent[0]
        };
    }
    const longTerm = String(person.goals[0] || "security").slice(0, 32);
    return { id: "pursue_" + longTerm, priority: 50, reason: "long-term ambition" };
}

function transitionGoal(person, next, year, tick) {
    const previous = person.activeGoal;
    if (previous?.id === next.id) {
        previous.priority = next.priority;
        previous.reason = next.reason;
        return false;
    }
    if (previous?.id) {
        person.goalHistory.unshift({
            id: previous.id,
            startedYear: Math.max(1, Number(previous.sinceYear) || year),
            endedYear: year,
            completed: !next.id.startsWith("seek_") && !next.id.startsWith("secure_") &&
                !next.id.startsWith("build_") && !next.id.startsWith("find_"),
            priority: clamp(previous.priority)
        });
        if (person.goalHistory.length > 12) person.goalHistory.length = 12;
    }
    person.activeGoal = {
        id: next.id,
        sinceYear: year,
        priority: next.priority,
        reason: next.reason
    };
    addPersonMemory(personEntity(person), {
        id: "goal:" + person.id + ":" + year + ":" + next.id,
        type: "goal",
        text: "My current priority became " + next.id.replaceAll("_", " ") + ".",
        tick,
        importance: next.priority >= 75 ? 62 : 42
    });
    return true;
}

// The memory helper needs an entity wrapper; profile references are replaced by
// normalization, so locate the owning entity by stable person ID.
function personEntity(person) {
    return state.entities.find(entity => String(entity.personId || "") === String(person.id)) || null;
}

export function updatePersonalAgency() {
    const year = Math.max(1, Math.floor(Number(state.year) || 1));
    const economy = state.economy || (state.economy = {});
    if (year <= (Number(economy.lastAgencyYear) || 1)) return { updated: 0, goalChanges: 0 };
    economy.lastAgencyYear = year;

    const residents = state.entities.filter(entity => !entity.dead && entity.personId && entity.person);
    const population = Math.max(1, residents.filter(entity => entity.type === TYPE.VILLAGER).length);
    const foodPerResident = Math.max(0, Number(state.resources?.food) || 0) / population;
    const enemies = state.entities.filter(entity => !entity.dead &&
        typeof entity.isEnemy === "function" && entity.isEnemy());
    let updated = 0, goalChanges = 0;
    const tick = Math.max(0, Math.floor(Number(state.tick) || 0));

    for (const entity of residents) {
        const person = ensurePersonProfile(entity);
        if (person.lastNeedsYear >= year) continue;
        updateNeeds(entity, person, population, foodPerResident, enemies);
        person.lastNeedsYear = year;
        if (transitionGoal(person, chooseGoal(person), year, tick)) goalChanges++;
        updated++;
    }
    // The same bounded resident list now publishes one realm-level reading.
    // A band change is a player-visible event; repeating the same band every
    // year would only fill the log, so the notice fires on the transition.
    const wellbeing = summarizeHouseholdWellbeing(residents, year);
    const previous = economy.householdWellbeing;
    economy.householdWellbeing = wellbeing;
    if (previous && previous.band !== wellbeing.band) {
        const detail = wellbeing.band === "strained"
            ? (wellbeing.survivalCrisis > 0
                ? wellbeing.survivalCrisis + " in survival crisis · weakest survival need " + wellbeing.survivalWorst + "/100 · work spirit ×" + wellbeing.workFactor
                : "weakest average: " + wellbeing.lowest.key + " " + wellbeing.lowest.value + "/100")
            : "work spirit ×" + wellbeing.workFactor + " · morale " + (wellbeing.moraleDrift >= 0 ? "+" : "") + wellbeing.moraleDrift + " per morale check";
        addLog("Household wellbeing is " + wellbeing.band + " (" + wellbeing.score + "/100) · " + detail,
            wellbeing.band === "strained" ? "#d08b5b" : wellbeing.band === "content" ? "#8fb573" : "#a3a3a3",
            "population");
    }
    return { updated, goalChanges };
}
