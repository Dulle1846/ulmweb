import test from "node:test";
import assert from "node:assert/strict";
import { biomeFrontierBlock, renderBiomeFrontierParts } from "../../js/presentation/biome-frontier-panel.js";

// The frontier register is generated as bounded parts. A part that opens a
// container in one template and closes it in another is parsed independently:
// the browser auto-closes the container, so records without an explicit `into`
// target land on the panel root instead of inside their section. This contract
// keeps every card inside .biome-frontier__list and the guide inside the
// section, which is also what the joined single-string renderer produces.
test("the staged frontier register mounts every card inside its own containers", () => {
    const parts = renderBiomeFrontierParts();
    const header = parts[0];
    assert.equal(typeof header, "function");
    assert.ok(header().includes('class="biome-frontier__list"'), "the header must open the card list");

    const cardShells = parts.filter(part => part && typeof part === "object" && part.card === true);
    assert.equal(cardShells.length, 15, "fifteen sites must each own one atomic card shell");
    for (const shell of cardShells) {
        assert.equal(shell.into, ".biome-frontier__list", "a card must target the list, not the panel root");
        assert.equal(shell.atomic, true, "a card shell must mount as one bounded subtree");
        assert.equal(typeof shell.html, "function");
        assert.ok(shell.html().startsWith("<details"), "the shell must stay a closed details card");
    }

    const bodyParts = parts.filter(part => part && typeof part === "object"
        && typeof part.into === "string" && part.into.endsWith("> .biome-frontier__body"));
    assert.ok(bodyParts.length >= 15 * 10, "every card keeps its bounded body blocks");
    assert.ok(bodyParts.every(part => part.atomic === true), "body blocks mount as one subtree each");

    const sectionParts = parts.filter(part => part && typeof part === "object" && part.into === ".biome-frontier");
    assert.equal(sectionParts.length, 2, "the field guide and the guardrail stay inside the section");
});

test("the staged frontier register keeps the single-string markup unchanged", () => {
    const block = biomeFrontierBlock();
    assert.equal((block.match(/class="biome-frontier__card/g) || []).length, 15);
    assert.ok(block.indexOf("biome-frontier__list") < block.indexOf("biome-frontier__card"));
    assert.ok(block.indexOf("biome-frontier__guardrail") > block.lastIndexOf("biome-frontier__card"));
    assert.ok(block.lastIndexOf("</section>") > block.lastIndexOf("biome-frontier__card"));
});
