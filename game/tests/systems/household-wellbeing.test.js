import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { TYPE } from "../../js/core/types.js";
import { spawnEntity } from "../../js/world/entities.js";
import { ensurePersonProfile } from "../../js/systems/people.js";
import {
    HOUSEHOLD_MORALE_DRIFT_MAX,
    HOUSEHOLD_MORALE_DRIFT_MIN,
    HOUSEHOLD_WELLBEING_NEUTRAL,
    HOUSEHOLD_WORK_FACTOR_MAX,
    HOUSEHOLD_WORK_FACTOR_MIN,
    getHouseholdWellbeing,
    householdMoraleDrift,
    householdWellbeingScore,
    householdWorkFactor,
    updatePersonalAgency
} from "../../js/systems/agency.js";
import { getBuildingEfficiency } from "../../js/systems/economy.js";
import { updateMorale } from "../../js/systems/morale.js";
import { restoreEconomyCycleState } from "../../js/systems/economy-cycle.js";

import { getPopulationSnapshot } from "../../js/systems/population-register.js";
import { buildStatisticsCatalog } from "../../js/systems/statistics.js";
import { renderPopulationPanel } from "../../js/presentation/population-panel.js";

const NEED_KEYS = ["food", "rest", "safety", "belonging", "purpose"];
const ALL_GOOD = { food: 100, rest: 100, safety: 100, belonging: 100, purpose: 100 };

beforeEach(() => {
    resetState();
    state.year = 2;
    state.tick = 400;
    state.morale = 72;
    state.resources.food = 100;
});

function personWith(needs, x = 20, y = 20) {
    const villager = spawnEntity(x, y, TYPE.VILLAGER);
    const person = ensurePersonProfile(villager);
    for (const key of NEED_KEYS) person.needs[key] = needs[key];
    // Keep the fixture exact: the agency pass still summarizes, but it does not
    // apply its yearly need deltas before measuring.
    person.lastNeedsYear = state.year;
    return { villager, person };
}

function publishAtYear(year) {
    state.year = year;
    state.economy.lastAgencyYear = year - 1;
    return updatePersonalAgency();
}

test("household wellbeing is the weighted five-need score", () => {
    assert.equal(householdWellbeingScore({ needs: ALL_GOOD }), 100);
    assert.equal(householdWellbeingScore({ needs: { food: 0, rest: 0, safety: 0, belonging: 0, purpose: 0 } }), 0);
    const mixed = { food: 100, rest: 50, safety: 60, belonging: 40, purpose: 80 };
    assert.equal(householdWellbeingScore({ needs: mixed }), Math.round(100 * 0.26 + 50 * 0.16 + 60 * 0.22 + 40 * 0.18 + 80 * 0.18));
});

test("an older or malformed save reads neutral with no effect", () => {
    assert.equal(getHouseholdWellbeing().score, HOUSEHOLD_WELLBEING_NEUTRAL);
    assert.equal(getHouseholdWellbeing().sample, 0);
    assert.equal(getHouseholdWellbeing().band, "steady");
    assert.equal(householdWorkFactor(), 1);
    assert.equal(householdMoraleDrift(), 0);
    for (const malformed of ["broken", null, "", "  "]) {
        state.economy.householdWellbeing = { score: malformed };
        assert.equal(getHouseholdWellbeing().score, HOUSEHOLD_WELLBEING_NEUTRAL,
            "a malformed score (" + JSON.stringify(malformed) + ") must read neutral, not maximum strain");
        assert.equal(householdWorkFactor(), 1);
        assert.equal(householdMoraleDrift(), 0);
    }
});

test("a snapshot without a measured sample cannot affect the realm", () => {
    state.economy.householdWellbeing = { score: 20, sample: 0 };
    assert.equal(getHouseholdWellbeing().sample, 0);
    assert.equal(getHouseholdWellbeing().score, HOUSEHOLD_WELLBEING_NEUTRAL);
    assert.equal(getHouseholdWellbeing().survivalWorst, 100);
    assert.equal(householdWorkFactor(), 1);
    assert.equal(householdMoraleDrift(), 0);
    state.economy.householdWellbeing = { score: 20, sample: [3] };
    assert.equal(householdWorkFactor(), 1);
    state.economy.householdWellbeing = { score: [5], sample: 3 };
    assert.equal(getHouseholdWellbeing().score, HOUSEHOLD_WELLBEING_NEUTRAL);
    assert.equal(householdWorkFactor(), 1);
});

test("crisis shares are derived from counts, never trusted from disk", () => {
    state.economy.householdWellbeing = {
        score: 80,
        sample: 10,
        needs: ALL_GOOD,
        survivalCrisis: 1,
        survivalShare: 0,
        survivalWorst: 0,
        crisis: 1,
        crisisShare: 0,
        worst: { key: "food", value: 0 }
    };
    const snapshot = getHouseholdWellbeing();
    assert.equal(snapshot.survivalShare, 0.1);
    assert.equal(snapshot.crisisShare, 0.1);
    assert.equal(snapshot.band, "strained");
    assert.equal(snapshot.workFactor, 0.99);
    assert.equal(snapshot.moraleDrift, -0.06);
});

test("the work factor and morale drift stay inside their bounds", () => {
    state.economy.householdWellbeing = { score: 0, sample: 1, needs: ALL_GOOD };
    assert.equal(householdWorkFactor(), HOUSEHOLD_WORK_FACTOR_MIN);
    assert.equal(householdMoraleDrift(), HOUSEHOLD_MORALE_DRIFT_MIN);
    state.economy.householdWellbeing = { score: 100, sample: 1, needs: ALL_GOOD };
    assert.equal(householdWorkFactor(), HOUSEHOLD_WORK_FACTOR_MAX);
    assert.equal(householdMoraleDrift(), HOUSEHOLD_MORALE_DRIFT_MAX);
});

test("ordinary wellbeing is neutral and 90 is still steady", () => {
    for (const score of [55, 60, 70, 80, 87, 90]) {
        state.economy.householdWellbeing = { score, sample: 1, needs: ALL_GOOD };
        assert.equal(householdWorkFactor(), 1, "score " + score + " must not change building output");
        assert.equal(householdMoraleDrift(), 0, "score " + score + " must not change morale");
        assert.equal(getHouseholdWellbeing().band, "steady");
    }
    state.economy.householdWellbeing = { score: 54, sample: 1, needs: ALL_GOOD };
    assert.ok(householdWorkFactor() < 1);
    assert.ok(householdMoraleDrift() < 0);
    state.economy.householdWellbeing = { score: 91, sample: 1, needs: ALL_GOOD };
    assert.ok(householdWorkFactor() > 1);
    assert.ok(householdMoraleDrift() > 0);
    assert.equal(getHouseholdWellbeing().band, "content");
});

test("one resident's survival crisis cancels the realm bonus", () => {
    personWith({ ...ALL_GOOD, food: 0 });
    for (let index = 0; index < 3; index++) personWith(ALL_GOOD, 21 + index, 20);
    state.year = 2;
    state.economy.lastAgencyYear = 1;
    updatePersonalAgency();
    const snapshot = getHouseholdWellbeing();
    assert.equal(snapshot.score, 94);
    assert.equal(snapshot.sample, 4);
    assert.equal(snapshot.crisis, 1);
    assert.equal(snapshot.survivalCrisis, 1);
    assert.equal(snapshot.survivalShare, 0.25);
    assert.equal(snapshot.survivalWorst, 0);
    assert.equal(snapshot.worst.key, "food");
    assert.equal(snapshot.worst.value, 0);
    assert.equal(snapshot.band, "strained");
    assert.ok(snapshot.workFactor < 1);
    assert.ok(snapshot.moraleDrift < 0);
    assert.equal(snapshot.workFactor, householdWorkFactor());
    assert.equal(snapshot.moraleDrift, householdMoraleDrift());
});

test("a non-survival crisis stays visible without slowing building output", () => {
    personWith({ ...ALL_GOOD, purpose: 0 });
    personWith(ALL_GOOD, 21, 20);
    state.year = 2;
    state.economy.lastAgencyYear = 1;
    updatePersonalAgency();
    const snapshot = getHouseholdWellbeing();
    assert.equal(snapshot.crisis, 1);
    assert.equal(snapshot.survivalCrisis, 0);
    assert.equal(snapshot.worst.key, "purpose");
    assert.equal(snapshot.band, "steady", "contentment cannot be claimed while a resident is in crisis");
    assert.ok(snapshot.workFactor >= 1, "a non-survival crisis must not penalize building output");
    assert.ok(snapshot.moraleDrift >= 0, "a non-survival crisis must not poison the realm mood");
});

test("the crisis boundary is below 15: 14 counts, 15 does not", () => {
    personWith({ ...ALL_GOOD, food: 14 });
    publishAtYear(2);
    const atFourteen = getHouseholdWellbeing();
    assert.equal(atFourteen.crisis, 1);
    assert.equal(atFourteen.survivalCrisis, 1);
    assert.equal(atFourteen.band, "strained");
    assert.ok(atFourteen.workFactor < 1);

    resetState();
    state.year = 2;
    state.tick = 400;
    personWith({ ...ALL_GOOD, food: 15 });
    publishAtYear(2);
    const atFifteen = getHouseholdWellbeing();
    assert.equal(atFifteen.crisis, 0);
    assert.equal(atFifteen.survivalCrisis, 0);
    assert.equal(atFifteen.band, "steady");
    assert.equal(atFifteen.workFactor, 1);
});

test("an incomplete measured snapshot reads empty instead of inventing needs", () => {
    state.economy.householdWellbeing = { score: 80, sample: 3 };
    assert.equal(getHouseholdWellbeing().sample, 0);
    assert.equal(getHouseholdWellbeing().score, HOUSEHOLD_WELLBEING_NEUTRAL);
    state.economy.householdWellbeing = { score: 80, sample: 3, needs: ALL_GOOD, survivalCrisis: 1 };
    assert.equal(getHouseholdWellbeing().sample, 0);
    assert.equal(householdWorkFactor(), 1);
});

test("a malformed high score cannot grant a hidden bonus", () => {
    for (const malformed of [
        { score: 95, sample: 3 },
        { score: 95, sample: 3, needs: {} },
        { score: 95, sample: 3, needs: { food: 90, rest: 90, safety: 90, belonging: 90 } },
        { score: 95, sample: 3, needs: ALL_GOOD, survivalCrisis: 1 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 0, survivalCrisis: 1, survivalWorst: 0 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 1, survivalCrisis: 1, survivalWorst: 80 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: "bad" },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 5 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 1, survivalCrisis: 2, survivalWorst: 0 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 1.5 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 1, survivalCrisis: 0 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 1, survivalCrisis: 0, worst: { key: "food", value: 0 } },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 1, survivalCrisis: 0, worst: { key: "food", value: 20 } }
    ]) {
        state.economy.householdWellbeing = malformed;
        const snapshot = getHouseholdWellbeing();
        assert.equal(snapshot.sample, 0, JSON.stringify(malformed));
        assert.equal(snapshot.score, HOUSEHOLD_WELLBEING_NEUTRAL);
        assert.equal(snapshot.workFactor, 1);
        assert.equal(snapshot.moraleDrift, 0);
        assert.equal(householdWorkFactor(), 1);
        assert.equal(householdMoraleDrift(), 0);
    }
});

test("impossible crisis counts read empty instead of awarding contentment", () => {
    state.economy.householdWellbeing = {
        score: 95,
        sample: 3,
        needs: ALL_GOOD,
        crisis: 0,
        survivalCrisis: 1,
        survivalWorst: 0
    };
    const snapshot = getHouseholdWellbeing();
    assert.equal(snapshot.sample, 0);
    assert.equal(snapshot.score, HOUSEHOLD_WELLBEING_NEUTRAL);
    assert.equal(snapshot.crisis, 0);
    assert.equal(snapshot.survivalCrisis, 0);
    assert.equal(snapshot.survivalWorst, 100);
    assert.equal(snapshot.band, "steady");
    assert.equal(snapshot.workFactor, 1);
    assert.equal(snapshot.moraleDrift, 0);
    assert.equal(householdWorkFactor(), 1);
    assert.equal(householdMoraleDrift(), 0);
});

test("the published effects exactly match the applied effects", () => {
    const cases = [
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 3, survivalCrisis: 3, survivalWorst: 0, worst: { key: "food", value: 0 } },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 2, survivalCrisis: 1, survivalWorst: 1, worst: { key: "food", value: 1 } },
        { score: 54, sample: 7, needs: ALL_GOOD, crisis: 0, survivalCrisis: 0, survivalWorst: 100 },
        { score: 20, sample: 3, needs: ALL_GOOD, crisis: 3, survivalCrisis: 3, survivalWorst: 14, worst: { key: "food", value: 14 } },
        { score: 91, sample: 3, needs: ALL_GOOD, crisis: 0, survivalCrisis: 0, survivalWorst: 100 },
        { score: 95, sample: 3, needs: ALL_GOOD, crisis: 1, survivalCrisis: 0, worst: { key: "purpose", value: 0 } }
    ];
    for (const reading of cases) {
        state.economy.householdWellbeing = reading;
        const snapshot = getHouseholdWellbeing();
        assert.equal(snapshot.workFactor, householdWorkFactor(), JSON.stringify(reading));
        assert.equal(snapshot.moraleDrift, householdMoraleDrift(), JSON.stringify(reading));
    }
});

test("the statistics catalogue does not expose the raw empty counter", () => {
    state.hasStarted = true;
    state.economy.householdWellbeing = {
        score: HOUSEHOLD_WELLBEING_NEUTRAL,
        sample: 0,
        needs: { food: 60, rest: 60, safety: 60, belonging: 60, purpose: 60 }
    };
    const catalog = buildStatisticsCatalog();
    assert.ok(catalog.rows.some(row => row.display.includes("Awaiting the first wellbeing survey")));
    assert.ok(!catalog.rows.some(row => row.group === "ROYAL LEDGER" && /household wellbeing/i.test(row.label)),
        "the raw ledger must not contradict the empty census state");
});

test("the statistics catalogue exposes the measured wellbeing rows", () => {
    state.hasStarted = true;
    state.economy.householdWellbeing = {
        score: 73,
        sample: 4,
        needs: { food: 80, rest: 67, safety: 75, belonging: 70, purpose: 73 },
        lowest: { key: "rest", value: 67 },
        worst: { key: "food", value: 14 },
        crisis: 1,
        survivalCrisis: 1,
        survivalWorst: 14,
        year: 3
    };
    const rows = buildStatisticsCatalog().rows.filter(row => row.group === "HOUSEHOLD WELLBEING");
    assert.equal(rows.length, 8);
    assert.ok(rows.some(row => row.label === "Annual household wellbeing" && row.value === 73));
    assert.ok(rows.some(row => row.label === "Work spirit"));
    assert.ok(rows.some(row => row.label === "Residents in crisis" && row.value === 1));
    assert.ok(rows.some(row => row.label === "Worst single need" && row.display.includes("14")));
});

test("the yearly agency pass publishes the resident average and its weakest need", () => {
    const first = personWith({ food: 80, rest: 70, safety: 60, belonging: 50, purpose: 40 });
    const second = personWith({ food: 60, rest: 50, safety: 40, belonging: 30, purpose: 20 }, 21, 20);
    const result = publishAtYear(2);
    assert.equal(result.updated, 0);
    const snapshot = getHouseholdWellbeing();
    assert.equal(snapshot.sample, 2);
    assert.equal(snapshot.year, 2);
    assert.equal(snapshot.score, Math.round((householdWellbeingScore(first.person) + householdWellbeingScore(second.person)) / 2));
    assert.equal(snapshot.workFactor, householdWorkFactor());
    assert.equal(snapshot.moraleDrift, householdMoraleDrift());
    assert.equal(snapshot.lowest.key, "purpose");
    assert.deepEqual(snapshot.needs, {
        food: 70,
        rest: 60,
        safety: 50,
        belonging: 40,
        purpose: 30
    });
});

test("the yearly agency pass is idempotent within a year", () => {
    personWith({ food: 70, rest: 70, safety: 70, belonging: 70, purpose: 70 });
    publishAtYear(2);
    const first = { ...getHouseholdWellbeing() };
    const again = updatePersonalAgency();
    assert.equal(again.updated, 0);
    assert.deepEqual(getHouseholdWellbeing(), first);
});

test("a real needs crisis reaches building efficiency and morale", () => {
    const farm = spawnEntity(30, 30, TYPE.FARM);
    const { person, villager } = personWith({ food: 60, rest: 60, safety: 60, belonging: 60, purpose: 60 });
    villager.workplace = farm;
    villager.illnessUntilTick = 0;
    person.jobExperience = 30;
    publishAtYear(2);
    assert.equal(getHouseholdWellbeing().score, 60);
    const neutral = getBuildingEfficiency(farm);

    for (const key of NEED_KEYS) person.needs[key] = 0;
    person.lastNeedsYear = 3;
    publishAtYear(3);
    assert.equal(getHouseholdWellbeing().score, 0);
    const strained = getBuildingEfficiency(farm);
    assert.ok(strained < neutral);
    assert.ok(neutral / strained > 1.05);

    state.tick = 45;
    state.morale = 72;
    updateMorale();
    assert.ok(state.morale < 72);
});

test("the snapshot survives the economy save contract", () => {
    restoreEconomyCycleState({
        economy: {
            householdWellbeing: {
                score: 33,
                needs: { food: 20, rest: 30, safety: 40, belonging: 50, purpose: 60 },
                sample: 4,
                year: 3
            }
        }
    });
    const snapshot = getHouseholdWellbeing();
    assert.equal(snapshot.score, 33);
    assert.equal(snapshot.sample, 4);
    assert.equal(snapshot.year, 3);
    assert.equal(snapshot.needs.food, 20);
    assert.equal(snapshot.band, "strained");
    assert.equal(snapshot.lowest.key, "food");
});

test("the population register exposes the same wellbeing snapshot", () => {
    state.economy.householdWellbeing = { score: 78, sample: 1, needs: { food: 80, rest: 70, safety: 90, belonging: 70, purpose: 80 } };
    const snapshot = getPopulationSnapshot();
    assert.equal(snapshot.wellbeing.score, 78);
    assert.equal(snapshot.wellbeing.workFactor, householdWorkFactor());
});

test("the PEOPLE panel shows no fabricated value before the first wellbeing survey", () => {
    state.hasStarted = true;
    state.economy.householdWellbeing = {
        score: HOUSEHOLD_WELLBEING_NEUTRAL,
        sample: 0,
        needs: { food: 60, rest: 60, safety: 60, belonging: 60, purpose: 60 }
    };
    const html = renderPopulationPanel();
    assert.ok(html.includes("first wellbeing survey has not run yet"));
    assert.ok(!html.includes("HOUSEHOLD WELLBEING 60 / 100"));
});

test("the PEOPLE panel names the crisis, its worst need and the morale check", () => {
    state.hasStarted = true;
    state.economy.householdWellbeing = {
        score: 42,
        sample: 3,
        needs: { food: 30, rest: 50, safety: 40, belonging: 45, purpose: 44 },
        lowest: { key: "food", value: 30 },
        worst: { key: "food", value: 0 },
        crisis: 1,
        survivalCrisis: 1,
        survivalShare: 0.333,
        survivalWorst: 0,
        year: 2
    };
    const html = renderPopulationPanel();
    assert.ok(html.includes("HOUSEHOLD WELLBEING 42 / 100"));
    assert.ok(html.includes("per morale check"));
    assert.ok(html.includes("1 resident in crisis (worst food 0/100)"));
    assert.ok(html.includes("A critical need is unmet"));
});
