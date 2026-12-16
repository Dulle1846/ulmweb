import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {readFile, writeFile} from "node:fs/promises";
import {resolve} from "node:path";

// The Forester audit is split into one job step per seed so each step stays
// inside the original six-minute ceiling. This verifier is the aggregate gate:
// it rejects a missing, duplicated or partial seed instead of treating three
// independent greens as proof that the full three-seed audit ran.
const YEARS = 10;
const EXPECTED_SEEDS = [20261108, 7, 99];
const TIME_BUDGET_MS = 330000;
const dir = resolve(process.env.FORESTER_REPORT_DIR || "docs/forester-stewardship-longrun");
const reports = [];

for (const seed of EXPECTED_SEEDS) {
    const path = resolve(dir, String(seed), `forester-${seed}.json`);
    assert.ok(existsSync(path), `missing report for seed ${seed}: ${path}`);
    const report = JSON.parse(await readFile(path, "utf8"));
    assert.equal(report.years, YEARS, `${path} must cover ten years`);
    assert.equal(report.timeBudgetMs, TIME_BUDGET_MS, `${path} must use the original per-seed budget`);
    assert.ok(report.durationMs <= TIME_BUDGET_MS,
        `${path} took ${report.durationMs} ms, over its ${TIME_BUDGET_MS} ms budget`);
    assert.equal(report.seeds.length, 1, `${path} must contain exactly one seed`);
    const result = report.seeds[0];
    assert.equal(result.seed, seed, `${path} must contain seed ${seed}`);
    assert.equal(result.rows.length, YEARS, `seed ${seed} must record ten years`);
    assert.deepEqual(result.rows.map(row => Number(row.year)),
        Array.from({length: YEARS}, (_, index) => index + 1),
        `seed ${seed} must record years 1 through 10 in order`);
    const incompleteYears = result.rows.filter(row =>
        row.status !== "Forest is fully grown" || !(Number(row.lowestFill) > 0.6));
    assert.equal(incompleteYears.length, 0,
        `seed ${seed} must end every year fully grown above 60% fill: ${JSON.stringify(incompleteYears)}`);
    assert.equal(result.final.year, YEARS, `seed ${seed} must end in year ${YEARS}`);
    assert.equal(result.final.status, "Forest is fully grown",
        `seed ${seed} must finish with a fully grown forest`);
    const capacity = Number(result.initial?.range?.capacity) || 0;
    const harvestFloor = Math.max(YEARS * 200, Math.round(capacity * 0.4));
    assert.ok(capacity > 0, `seed ${seed} must report its starting range capacity`);
    assert.ok(result.harvestedTotal > harvestFloor,
        `seed ${seed} must harvest more than ${harvestFloor} stock from its ${capacity}-stock range, got ${result.harvestedTotal}`);
    assert.equal(result.pageErrors.length, 0, `seed ${seed} must not raise page errors`);
    assert.equal(report.pageErrors.length, 0, `seed ${seed} report must not contain page errors`);
    assert.equal(result.consoleErrors.length, 0, `seed ${seed} must not raise console errors`);
    assert.equal(report.consoleErrors.length, 0, `seed ${seed} report must not contain console errors`);
    assert.ok(result.screenshots.length > 0, `seed ${seed} must retain its visual evidence`);
    reports.push({seed, durationMs: report.durationMs, harvestedTotal: result.harvestedTotal, status: result.final.status});
}

const harvestTotals = reports.map(report => Math.round(report.harvestedTotal / 100));
assert.ok(new Set(harvestTotals).size >= 2,
    "the three seeds must not produce one identical harvest total");

const summary = {
    ok: true,
    years: YEARS,
    timeBudgetMs: TIME_BUDGET_MS,
    totalDurationMs: reports.reduce((sum, report) => sum + report.durationMs, 0),
    seeds: reports
};
await writeFile(resolve(dir, "forester-stewardship-summary.json"), JSON.stringify(summary, null, 2));

if (process.env.GITHUB_STEP_SUMMARY) {
    const rows = reports.map(report =>
        `| ${report.seed} | ${YEARS} | ${report.status} | ${(report.durationMs / 1000).toFixed(1)} s |`
    ).join("\n");
    await writeFile(process.env.GITHUB_STEP_SUMMARY,
        `## Forester stewardship audit\n\nAll three seed steps completed ten years and wrote a report.\n\n| Seed | Years | Final status | Runtime |\n| ---: | ---: | --- | ---: |\n${rows}\n\nCombined runtime: ${(summary.totalDurationMs / 1000).toFixed(1)} s\n`,
        {flag: "a"});
}

console.log(JSON.stringify(summary, null, 2));
