import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSpecCoverageText } from "../../scripts/runtime-identity.mjs";

const moduleText = (fields, totals = "{\"total\": 1}") => [
    "export const SPEC_COVERAGE = Object.freeze({",
    "  \"version\": 2,",
    `  \"evidenceCommit\": \"${fields.evidenceCommit}\",`,
    `  \"sourceState\": \"${fields.sourceState}\",`,
    `  \"sourceHash\": \"${fields.sourceHash}\",`,
    `  \"generatedAt\": \"${fields.generatedAt}\",`,
    `  \"baseCommitDate\": \"${fields.baseCommitDate}\",`,
    `  \"releaseCommit\": \"${fields.releaseCommit}\",`,
    `  \"totals\": ${totals}`,
    "});",
    "",
].join("\n");

test("runtime identity normalizes volatile audit metadata and keeps generated content", () => {
    const base = {
        evidenceCommit: "a".repeat(40),
        sourceState: "committed-tree",
        sourceHash: "b".repeat(64),
        generatedAt: "2026-12-22T00:00:00.000Z",
        baseCommitDate: "2026-12-22T00:00:00+00:00",
        releaseCommit: "c".repeat(40),
    };
    const newer = {
        ...base,
        evidenceCommit: "d".repeat(40),
        sourceState: "working-tree-on-base",
        sourceHash: "e".repeat(64),
        generatedAt: "2026-12-23T00:00:00.000Z",
        baseCommitDate: "2026-12-23T00:00:00+00:00",
        releaseCommit: "f".repeat(40),
    };
    const normalized = normalizeSpecCoverageText(moduleText(base));
    assert.deepEqual(normalizeSpecCoverageText(moduleText(newer)), normalized);
    assert.notDeepEqual(normalizeSpecCoverageText(moduleText({ ...newer, releaseCommit: "f".repeat(40) }, "{\"total\": 2}")), normalized);
    assert.notDeepEqual(normalizeSpecCoverageText(moduleText(newer, "{\"total\": 2}")), normalized);
});
