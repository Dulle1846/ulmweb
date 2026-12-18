import test from "node:test";
import assert from "node:assert/strict";
import { resetState, state } from "../../js/core/state.js";
import { createMarketState, getTradeBoardQuotes, MARKET_RESOURCES, MARKET_GOODS } from "../../js/systems/market.js";

// Minimal DOM surface for the open trade board. Only the nodes that
// applyTradePartnerValues patches are needed; this keeps the regression test
// in the normal Node suite while exercising the real UI refresh pipeline.
function makeNode(selectors = {}) {
    return {
        textContent: "",
        title: "",
        disabled: false,
        dataset: {},
        querySelector(selector) {
            return selectors[selector] || null;
        }
    };
}

function makeTradeDom() {
    const summary = makeNode();
    const rows = new Map();
    const articles = state.market.partners.map(partner => {
        const selectors = { ".trade-treasury": makeNode() };
        for (const resource of MARKET_RESOURCES) {
            const row = makeNode({
                "[data-trade-partner-stock]": makeNode(),
                '[data-trade="buy"]': makeNode(),
                '[data-trade="sell"]': makeNode()
            });
            selectors['[data-trade-resource="' + resource + '"]'] = row;
            rows.set(partner.id + ":" + resource, row);
        }
        for (const good of MARKET_GOODS) {
            const row = makeNode({
                "[data-trade-partner-stock]": makeNode(),
                "[data-trade-stored]": makeNode(),
                '[data-trade="buy"]': makeNode(),
                '[data-trade="sell"]': makeNode()
            });
            selectors['[data-trade-good="' + good + '"]'] = row;
            rows.set(partner.id + ":" + good, row);
        }
        const article = makeNode(selectors);
        article.dataset.tradePartner = partner.id;
        return article;
    });
    const board = {
        querySelector(selector) {
            return selector === "[data-trade-partner]" ? articles[0] || null : null;
        }
    };
    return {
        summary,
        rows,
        articles,
        document: {
            getElementById(id) {
                return id === "tab-content" ? board : null;
            },
            querySelector(selector) {
                return selector === "#tab-content .trade-summary strong" ? summary : null;
            },
            querySelectorAll(selector) {
                return selector === "#tab-content [data-trade-partner]" ? articles : [];
            }
        }
    };
}

const rafQueue = [];
let dom = null;
let previousDocument;
let previousRaf;

function flushRaf() {
    let guard = 0;
    while (rafQueue.length && guard++ < 64) {
        rafQueue.shift()(guard * 16);
    }
    assert.ok(guard < 64, "staged trade refresh must settle");
}

function expectedBuyLabel(partnerId, resource) {
    const quote = getTradeBoardQuotes()[partnerId].resources[resource].buy;
    return "BUY 5" + (quote.ok ? " · " + quote.gold + "G" : "");
}

function baseDynamicInputs() {
    return JSON.stringify({
        resources: MARKET_RESOURCES.map(resource => Number(state.resources[resource]) || 0),
        partners: state.market.partners.map(partner => [partner.id, partner.stock, partner.treasury]),
        prices: state.market.prices
    });
}

test.before(async () => {
    resetState();
    state.market = createMarketState();
    state.resources = { wood: 120, stone: 80, gold: 500, food: 90 };
    state.incomeThisTick = { wood: 0, stone: 0, gold: 0, food: 0 };
    state.selectedTab = 2;
    dom = makeTradeDom();
    previousDocument = globalThis.document;
    previousRaf = globalThis.requestAnimationFrame;
    globalThis.document = dom.document;
    globalThis.requestAnimationFrame = callback => {
        rafQueue.push(callback);
        return rafQueue.length;
    };
});

test.after(() => {
    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
    if (previousRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = previousRaf;
});

test("an open trade board refreshes quotes when market terms change without changing the old dynamic signature", async () => {
    const { syncOpenTradeQuotes } = await import("../../js/presentation/rendering/ui.js");
    state.isPaused = false;
    state.ambitions = { ...(state.ambitions || {}), era: { agenda: { modifiers: { tradeFactor: 1 } } } };
    syncOpenTradeQuotes(true);
    flushRaf();

    const partnerId = state.market.partners[0].id;
    const buy = dom.rows.get(partnerId + ":wood").querySelector('[data-trade="buy"]');
    const sell = dom.rows.get(partnerId + ":wood").querySelector('[data-trade="sell"]');
    const beforeBuy = buy.textContent;
    const beforeSell = sell.textContent;
    const beforeBase = baseDynamicInputs();

    // Era trade terms move every quote while resources, stores, partner stock,
    // treasuries and market prices stay byte-for-byte identical. The pre-fix
    // tradeDynamicSignature() did not include these terms and returned early.
    state.ambitions.era.agenda.modifiers.tradeFactor = 1.2;
    assert.equal(baseDynamicInputs(), beforeBase,
        "the test must move quotes without moving the old dynamic signature");
    const expectedBuy = expectedBuyLabel(partnerId, "wood");
    const expectedSell = "SELL 5" + (getTradeBoardQuotes()[partnerId].resources.wood.sell.ok
        ? " · " + getTradeBoardQuotes()[partnerId].resources.wood.sell.gold + "G" : "");
    assert.notEqual(expectedBuy, beforeBuy, "changed terms must produce a different visible quote");
    assert.notEqual(expectedSell, beforeSell, "changed terms must produce a different sell quote");

    assert.equal(syncOpenTradeQuotes(), true,
        "the open panel must detect a quote-term change even when the old signature is unchanged");
    flushRaf();
    assert.equal(buy.textContent, expectedBuy);
    assert.equal(sell.textContent, expectedSell);
    assert.equal(buy.title, "Buy 5 wood for " + getTradeBoardQuotes()[partnerId].resources.wood.buy.gold + " gold");
    assert.equal(sell.title, "Sell 5 wood for " + getTradeBoardQuotes()[partnerId].resources.wood.sell.gold + " gold");
});

test("pause and resume refresh an open trade board immediately through togglePause", async () => {
    const [{ syncOpenTradeQuotes }, { togglePause }] = await Promise.all([
        import("../../js/presentation/rendering/ui.js"),
        import("../../js/presentation/input.js")
    ]);
    state.isPaused = false;
    state.ambitions = { ...(state.ambitions || {}), era: { agenda: { modifiers: { tradeFactor: 1.2 } } } };
    syncOpenTradeQuotes(true);
    flushRaf();

    const partnerId = state.market.partners[0].id;
    const buy = dom.rows.get(partnerId + ":wood").querySelector('[data-trade="buy"]');
    const sell = dom.rows.get(partnerId + ":wood").querySelector('[data-trade="sell"]');
    const beforePause = { buy: buy.textContent, sell: sell.textContent };

    // Change terms while paused without touching stock or prices; pausing must
    // force the frozen board to the current book.
    state.ambitions.era.agenda.modifiers.tradeFactor = 1;
    togglePause();
    assert.equal(state.isPaused, true);
    flushRaf();
    const pausedBook = getTradeBoardQuotes()[partnerId].resources.wood;
    assert.equal(buy.textContent, "BUY 5" + (pausedBook.buy.ok ? " · " + pausedBook.buy.gold + "G" : ""));
    assert.equal(sell.textContent, "SELL 5" + (pausedBook.sell.ok ? " · " + pausedBook.sell.gold + "G" : ""));
    assert.notEqual(buy.textContent, beforePause.buy);

    // Resume after another term change: the same forced refresh must land the
    // live labels without waiting for the next periodic HUD chunk.
    state.ambitions.era.agenda.modifiers.tradeFactor = 1.2;
    togglePause();
    assert.equal(state.isPaused, false);
    flushRaf();
    const resumedBook = getTradeBoardQuotes()[partnerId].resources.wood;
    assert.equal(buy.textContent, "BUY 5" + (resumedBook.buy.ok ? " · " + resumedBook.buy.gold + "G" : ""));
    assert.equal(sell.textContent, "SELL 5" + (resumedBook.sell.ok ? " · " + resumedBook.sell.gold + "G" : ""));
    assert.notEqual(buy.textContent, "BUY 5" + (pausedBook.buy.ok ? " · " + pausedBook.buy.gold + "G" : ""));
});
