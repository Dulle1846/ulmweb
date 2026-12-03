// Convert the captured `npm test` output into the exact counts the deploy
// receipt will serve. Node's test reporter prints one aggregate `ℹ pass N` and
// `ℹ fail N`; the syntax/import check follows without changing those counts.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const logPath = process.argv[2] || process.env.FULL_TEST_LOG;
if (!logPath) {
    console.error("Usage: node scripts/full-test-summary.mjs <npm-test.log>");
    process.exit(1);
}

const text = await readFile(resolve(logPath), "utf8");
const totals = [...text.matchAll(/^ℹ tests (\d+)$/gm)].map(match => Number(match[1]));
const passes = [...text.matchAll(/^ℹ pass (\d+)$/gm)].map(match => Number(match[1]));
const failures = [...text.matchAll(/^ℹ fail (\d+)$/gm)].map(match => Number(match[1]));
if (!totals.length || !passes.length || !failures.length) {
    console.error("The npm test log does not contain aggregate tests/pass/fail counts.");
    process.exit(1);
}
const tests = totals.at(-1);
const pass = passes.at(-1);
const fail = failures.at(-1);
if (!Number.isInteger(tests) || tests < 1 || !Number.isInteger(pass) || pass < 1 || !Number.isInteger(fail)) {
    console.error(`Invalid npm test counts: tests=${tests} pass=${pass} fail=${fail}`);
    process.exit(1);
}
if (pass > tests) {
    console.error(`Invalid npm test counts: ${pass} passing tests exceed the ${tests} total.`);
    process.exit(1);
}
if (fail !== 0) {
    console.error(`Full suite failed: ${fail} failing test(s).`);
    process.exit(1);
}

const summary = {
    command: "npm test",
    result: "passed",
    tests,
    pass,
    fail,
};
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
