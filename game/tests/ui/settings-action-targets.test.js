// Measured on the live build at 390x844 with a coarse pointer and the settings
// sheet open: RUN BENCHMARK was 310x27 and EXPORT REALM and IMPORT REALM were
// 113x34, while every other control in the sheet already gave a thumb 44 px.
// The archive buttons in the same sheet grew years ago; these three did not.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const css = await readFile(new URL("css/hud-v3.css", root), "utf8");

function coarseBlocks(source) {
    const blocks = [];
    const open = /@media\s*\(pointer:\s*coarse\)\s*\{/g;
    let match;
    while ((match = open.exec(source))) {
        let depth = 1;
        let index = match.index + match[0].length;
        const start = index;
        while (index < source.length && depth > 0) {
            const char = source[index];
            if (char === "{") depth += 1;
            else if (char === "}") depth -= 1;
            index += 1;
        }
        blocks.push(source.slice(start, index - 1));
    }
    return blocks;
}

test("the benchmark and archive actions are thumb targets on a coarse pointer", () => {
    const blocks = coarseBlocks(css);
    assert.ok(blocks.length > 0, "hud-v3.css must keep a coarse-pointer block");
    const joined = blocks.join("\n");
    assert.match(
        joined,
        /#settings-modal #run-performance-benchmark\{min-height:44px/,
        "RUN BENCHMARK must reach 44 px inside a coarse-pointer block"
    );
    assert.match(
        joined,
        /#settings-modal \.settings-action-row \.ui-button\{min-height:44px/,
        "EXPORT and IMPORT must reach 44 px inside a coarse-pointer block"
    );
});

test("the rule sits above the sheet's own 25 and 34 px sizing", () => {
    // The desktop sizes stay where they are; only the coarse block lifts them,
    // so a keyboard and mouse player keeps the compact sheet.
    assert.match(css, /\.save-slot button\{margin-left:auto;flex:0 0 auto;min-height:25px/, "desktop archive sizing must stay");
    assert.match(css, /#export-save-btn|\.settings-action-row/, "the archive row must still exist in the sheet styles");
});
