// The chronicle opens with an OPEN WARNINGS list. Each row used to end with the
// words OPEN RESEARCH and do nothing when tapped, which is a dead end on a
// phone: the badge named six warnings and the player still had to hunt for the
// tab by hand. The row is a button now, so these checks pin that it stays one
// and that every panel it can name is a panel the deck really has.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { MANAGEMENT_TABS } from "../../js/presentation/management-tabs.js";

const root = new URL("../../", import.meta.url);
const [ui, css, snapshot] = await Promise.all([
    readFile(new URL("js/presentation/management-ui.js", root), "utf8"),
    readFile(new URL("css/comic-strategy.css", root), "utf8"),
    readFile(new URL("js/presentation/realm-warning-snapshot.js", root), "utf8")
]);

const tabIds = new Set(MANAGEMENT_TABS.map(tab => tab.id));

test("a warning row is a button that asks the deck to open its panel", () => {
    assert.match(ui, /data-command="warning-open"/, "the row must carry the warning-open command");
    assert.doesNotMatch(
        ui,
        /<article class="command-history" data-warning-panel=/,
        "the read-only warning article must be gone"
    );
    assert.match(
        ui,
        /a==="warning-open"\)\{if\(MANAGEMENT_TAB_IDS\.has/,
        "the command must check the panel against the real tab list"
    );
});

test("the badge brings the warning list into view, above the fold", () => {
    // The list sits under the whole living timeline, roughly 1,500 px down a
    // phone screen, so opening the archive is still a dead end without a scroll.
    assert.match(ui, /let warningSectionScrollPending=false/, "the pending flag must exist");
    assert.match(
        ui,
        /warningSectionScrollPending=target==="chronicle"&&button\.id==="warning-inbox-btn"/,
        "only the warnings badge may ask for the scroll"
    );
    assert.match(ui, /^ scrollToWarningSection\(\);$/m, "the sections renderer must run the scroll");
});

test("the warning row is tall enough to tap on a phone", () => {
    assert.match(css, /\.command-history-list \.warning-row\{[^}]*min-height:44px/, "44 px minimum");
    assert.match(css, /\.command-history-list \.warning-row\{[^}]*cursor:pointer/, "it must read as tappable");
});

test("every panel a warning can name exists in the deck", () => {
    // The snapshot builds its entries as entry("id", label, detail, "panel").
    const panels = [...snapshot.matchAll(/entry\((?:[^()]*?),\s*"([a-z-]+)"\)/g)].map(match => match[1]);
    const mapped = { build: "buildings" };
    const named = new Set(panels.map(panel => mapped[panel] || panel));
    assert.ok(named.size >= 4, "the snapshot must still name several panels");
    for (const panel of named) {
        assert.ok(tabIds.has(panel), "warning panel " + panel + " is not a management tab");
    }
    for (const [from, to] of Object.entries(mapped)) {
        assert.ok(tabIds.has(to), "mapped panel " + to + " is not a management tab");
        assert.ok(!tabIds.has(from), "the map is only needed while " + from + " is not a tab id");
    }
});
