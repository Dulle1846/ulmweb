// One owner for the exact accounting of a captured `npm test` run. Node prints
// tests/pass/fail/cancelled/skipped/todo as TAP when stdout is captured, or as
// spec on a terminal. A release may record skipped tests, but every test must
// be accounted for and the run must have no failures, cancellations or todos.

export const TEST_SUMMARY_FIELDS = Object.freeze([
    "tests",
    "pass",
    "fail",
    "skipped",
    "cancelled",
    "todo",
]);

function aggregate(text, name) {
    return [
        ...text.matchAll(new RegExp(`^(?:.*?Z )?(?:ℹ|#) ${name} (\\d+)$`, "gm"))
    ].map(match => Number(match[1]));
}

function isCount(value) {
    return Number.isInteger(value) && value >= 0;
}

export function validateTestSummary(summary, { requireGreen = true } = {}) {
    if (!summary || typeof summary !== "object") {
        throw new Error("The test summary must be a JSON object.");
    }
    for (const field of TEST_SUMMARY_FIELDS) {
        if (!isCount(summary[field])) {
            throw new Error(`The test summary has no valid ${field} count.`);
        }
    }
    if (summary.tests < 1) throw new Error("The test summary has no tests.");
    if (summary.pass < 1) throw new Error("The test summary has no passing tests.");
    const accounted = summary.pass
        + summary.fail
        + summary.skipped
        + summary.cancelled
        + summary.todo;
    if (accounted !== summary.tests) {
        throw new Error(
            `The test counts account for ${accounted} of ${summary.tests} tests.`
        );
    }
    if (requireGreen) {
        if (summary.fail !== 0) {
            throw new Error(`Full suite failed: ${summary.fail} failing test(s).`);
        }
        if (summary.cancelled !== 0) {
            throw new Error(`Full suite was cancelled: ${summary.cancelled} cancelled test(s).`);
        }
        if (summary.todo !== 0) {
            throw new Error(`Full suite has ${summary.todo} todo test(s); a release cannot claim them as passing.`);
        }
        if (summary.result !== "passed") {
            throw new Error("The full test suite did not pass.");
        }
    }
    return summary;
}

export function parseTestSummary(text, { command = "npm test" } = {}) {
    const values = {};
    for (const field of TEST_SUMMARY_FIELDS) {
        const matches = aggregate(text, field);
        if (!matches.length) {
            throw new Error(
                `The npm test log does not contain aggregate ${TEST_SUMMARY_FIELDS.join("/")} counts.`
            );
        }
        values[field] = matches.at(-1);
    }
    const summary = {
        command,
        result: values.fail === 0 && values.cancelled === 0 ? "passed" : "failed",
        ...values,
    };
    return validateTestSummary(summary);
}
