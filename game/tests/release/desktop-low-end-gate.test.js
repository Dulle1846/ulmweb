import test from "node:test";
import assert from "node:assert/strict";
import {
    DESKTOP_LOW_END_BUDGET,
    DESKTOP_LOW_END_PROFILE,
    DESKTOP_LOW_END_SETTINGS,
    desktopLowEndNegativeControlsPass,
    evaluateDesktopLowEndGate,
    runDesktopLowEndNegativeControls,
} from "../browser/desktop-low-end-gate-rules.mjs";

function windowAt(overrides = {}) {
    return { frames: 420, frameP95: 42.5, longTaskCount: 18, ...overrides };
}

test("desktop low-end gate profile and budget stay at the published settings and unchanged limits", () => {
    assert.deepEqual(DESKTOP_LOW_END_BUDGET, { p95Ms: 55, longTasks: 50, minFrames: 120 });
    assert.deepEqual(DESKTOP_LOW_END_PROFILE.viewport, { width: 600, height: 900 });
    assert.equal(DESKTOP_LOW_END_PROFILE.dpr, 2);
    assert.equal(DESKTOP_LOW_END_PROFILE.cpuThrottle, 4);
    assert.equal(DESKTOP_LOW_END_PROFILE.softwareCanvas, true);
    assert.equal(DESKTOP_LOW_END_PROFILE.renderScaleSetting, 100);
    assert.equal(DESKTOP_LOW_END_PROFILE.context, "desktop");
    assert.deepEqual(DESKTOP_LOW_END_SETTINGS, { renderScale: 1, effectiveRenderScale: 1, frameLimit: 60, forestPerformance: false });
});

test("desktop low-end gate accepts a real window under budget and exactly at the budget", () => {
    const under = evaluateDesktopLowEndGate(windowAt());
    assert.equal(under.ok, true, under.failures.join("; "));
    assert.deepEqual(under.failures, []);
    const atBudget = evaluateDesktopLowEndGate(windowAt({ frameP95: 55, longTaskCount: 50 }));
    assert.equal(atBudget.ok, true, atBudget.failures.join("; "));
});

test("desktop low-end gate rejects the previously observed 66.7 ms frame p95", () => {
    const result = evaluateDesktopLowEndGate(windowAt({ frameP95: 66.7 }));
    assert.equal(result.ok, false);
    assert.equal(result.failures.length, 1);
    assert.match(result.failures[0], /p95 66\.7 ms exceeds the 55 ms budget/);
});

test("desktop low-end gate rejects 51 long tasks", () => {
    const result = evaluateDesktopLowEndGate(windowAt({ longTaskCount: 51 }));
    assert.equal(result.ok, false);
    assert.equal(result.failures.length, 1);
    assert.match(result.failures[0], /51 long tasks, exceeds the 50 long-task budget/);
});

test("desktop low-end gate rejects a window without metrics or with too few frames", () => {
    const missing = evaluateDesktopLowEndGate({});
    assert.equal(missing.ok, false);
    assert.ok(missing.failures.some(line => /frame p95 is missing/.test(line)));
    assert.ok(missing.failures.some(line => /long-task count is missing/.test(line)));
    const short = evaluateDesktopLowEndGate(windowAt({ frames: 40 }));
    assert.equal(short.ok, false);
    assert.ok(short.failures.some(line => /at least 120 frames/.test(line)));
    // An array of long-task entries is not a count; the gate must not coerce it.
    const listOnly = evaluateDesktopLowEndGate({ frames: 420, frameP95: 42, longTasks: [{ duration: 60 }] });
    assert.equal(listOnly.ok, false);
    assert.ok(listOnly.failures.some(line => /long-task count is missing/.test(line)));
});

test("desktop low-end gate negative controls reject every over-budget fixture", () => {
    const controls = runDesktopLowEndNegativeControls();
    assert.equal(desktopLowEndNegativeControlsPass(controls), true, JSON.stringify(controls));
    assert.equal(controls.atBudgetAccepted, true);
    assert.equal(controls.underBudgetAccepted, true);
    assert.equal(controls.overP95Rejected, true);
    assert.equal(controls.overLongTasksRejected, true);
    assert.equal(controls.tooFewFramesRejected, true);
    assert.equal(controls.missingMetricsRejected, true);
    assert.equal(controls.details.overP95.ok, false);
    assert.equal(controls.details.overLongTasks.ok, false);
    // A gate that accepts everything can never pass the negative controls.
    assert.equal(desktopLowEndNegativeControlsPass({ ...controls, overP95Rejected: false }), false);
});
