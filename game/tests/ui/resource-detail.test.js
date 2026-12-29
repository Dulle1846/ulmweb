// The live resource panel used to reference `cycle` from a neighbouring
// function without defining it. Opening STORES therefore threw
// "cycle is not defined" and left the command panel empty in the browser.
// Render the real panel function against a minimal live state so that missing
// bindings fail in the normal suite, not only in the long browser audit.
import test from "node:test";
import assert from "node:assert/strict";
import {resetState, state} from "../../js/core/state.js";
import {resources} from "../../js/presentation/management-ui.js";

test("the resource detail panel renders the live economy cycle", () => {
    resetState();
    state.hasStarted = true;
    state.resources = {wood: 180, stone: 95, gold: 75, food: 120};
    state.incomeThisTick = {wood: 2, stone: -1, gold: 3, food: 0};
    state.economy = {...state.economy, history: [], lastLedger: null};
    state.entities = [];

    const html = resources();

    assert.match(html, /THE ROYAL STORES/);
    assert.match(html, /GOLD/);
    assert.match(html, /75/);
    assert.match(html, /FOOD BALANCE \/ LEDGER/);
    assert.match(html, /STORAGE CAP/);
    assert.match(html, /CRISIS/);
    assert.match(html, /PHYSICAL GOODS/, "the stores panel must expose the named-goods overview");
    assert.match(html, /data-good="grain"/, "physical goods must be inspectable per good");
    assert.match(html, /NOTHING URGENT/, "an empty audit must report a clear shortage board, not invent a need");
});

test("every tab that opens with the economy strip names the figures the same way", async () => {
    // The stores tab said STORAGE CAP, DEBT and CRISIS while the treasury tab
    // said STORAGE CAPACITY, CROWN DEBT and FOOD CRISIS for the same four
    // numbers, and printed the debt once as 1402G and once as 1402 G. A player
    // moving between the tabs read the same figures under new names.
    const management = await import("../../js/presentation/management-ui.js");
    resetState();
    state.hasStarted = true;
    state.resources = {wood: 180, stone: 95, gold: 1402, food: 120};
    state.incomeThisTick = {wood: 2, stone: -1, gold: 3, food: 0};
    state.economy = {...state.economy, history: [], lastLedger: null};
    state.entities = [];
    const panels = [management.resources, management.treasury].filter(fn => typeof fn === "function");
    assert.ok(panels.length >= 1, "the economy tabs must still be exported");
    for (const panel of panels) {
        const html = panel();
        assert.match(html, /FOOD BALANCE \/ LEDGER/, "every strip carries the balance");
        assert.match(html, /STORAGE CAPACITY/, "storage capacity is named the same way everywhere");
        assert.match(html, /CROWN DEBT/, "the debt is called CROWN DEBT, never plain DEBT");
        assert.match(html, /FOOD CRISIS/, "the crisis figure is named the same way everywhere");
        assert.doesNotMatch(html, /<small>DEBT<\/small>/, "a second name for the debt must not return");
        assert.doesNotMatch(html, /<small>CRISIS<\/small>/, "a second name for the crisis must not return");
    }
});
