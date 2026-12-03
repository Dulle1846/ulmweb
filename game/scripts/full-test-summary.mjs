// Convert the captured `npm test` output into the exact counts the deploy
// receipt will serve. The parser and exact accounting live in suite-summary.mjs
// so the deploy, validator and mirror cannot drift.
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { parseTestSummary } from "./suite-summary.mjs";

const logPath = process.argv[2] || process.env.FULL_TEST_LOG;
if (!logPath) {
    console.error("Usage: node scripts/full-test-summary.mjs <npm-test.log>");
    process.exit(1);
}

try {
    const text = await readFile(resolve(logPath), "utf8");
    const summary = parseTestSummary(text);
    process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
} catch (error) {
    console.error(error?.message || error);
    process.exit(1);
}
