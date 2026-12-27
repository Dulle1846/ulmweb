// Decision rules for the desktop low-end player action gate.
//
// The gate runs the real game in a desktop browser context at the published
// low-end conditions: 600x900 CSS pixels, DPR 2, 4x CPU throttle, software
// canvas and the published default settings (no test-only override). It
// measures the action window of a real player playthrough and enforces the
// unchanged project budget: frame p95 <= 55 ms and <= 50 long tasks.
//
// This module is pure so the unit suite can prove that the same decision
// function that the CI proof uses rejects an over-budget measurement.
export const DESKTOP_LOW_END_GATE_ID = "desktop-low-end-gate";
export const DESKTOP_LOW_END_BUDGET = Object.freeze({ p95Ms: 55, longTasks: 50, minFrames: 120 });
export const DESKTOP_LOW_END_PROFILE = Object.freeze({
    name: "desktop-low",
    context: "desktop",
    viewport: { width: 600, height: 900 },
    dpr: 2,
    cpuThrottle: 4,
    softwareCanvas: true,
    renderScaleSetting: 100,
    settings: "published-default",
});
// The shipped default settings (js/core/persistence.js DEFAULT_SETTINGS):
// 100 % render scale, 60 fps frame limit and the full forest detail. On the
// low-end device class at DPR 2 the 100 % setting keeps the 2x device raster
// for the settled rest still and interacts at CSS density (effective 1x).
export const DESKTOP_LOW_END_SETTINGS = Object.freeze({ renderScale: 1, effectiveRenderScale: 1, frameLimit: 60, forestPerformance: false });

function finite(value) {
    return value !== null && value !== undefined && Number.isFinite(Number(value));
}

export function evaluateDesktopLowEndGate(measurement, budget = DESKTOP_LOW_END_BUDGET) {
    const failures = [];
    const frames = Number(measurement?.frames);
    const p95 = Number(measurement?.frameP95 ?? measurement?.p95Ms);
    const longTaskSource = measurement?.longTaskCount !== undefined ? measurement.longTaskCount
        : (typeof measurement?.longTasks === "number" ? measurement.longTasks : undefined);
    const longTasks = Number(longTaskSource);
    if (!finite(frames) || frames < budget.minFrames) {
        failures.push(`action window must record at least ${budget.minFrames} frames, got ${measurement?.frames}`);
    }
    if (longTaskSource === undefined || longTaskSource === null) {
        failures.push("action window long-task count is missing");
    }
    if (!finite(p95)) {
        failures.push("action window frame p95 is missing");
    } else if (p95 > budget.p95Ms) {
        failures.push(`action window frame p95 ${p95} ms exceeds the ${budget.p95Ms} ms budget`);
    }
    if (!finite(longTasks)) {
        failures.push("action window long-task count is missing");
    } else if (longTasks > budget.longTasks) {
        failures.push(`action window has ${longTasks} long tasks, exceeds the ${budget.longTasks} long-task budget`);
    }
    return {
        gate: DESKTOP_LOW_END_GATE_ID,
        ok: failures.length === 0,
        failures,
        budget: { p95Ms: budget.p95Ms, longTasks: budget.longTasks, minFrames: budget.minFrames },
        measurement: { frames: finite(frames) ? frames : null, p95Ms: finite(p95) ? p95 : null, longTasks: finite(longTasks) ? longTasks : null },
    };
}

// Negative and boundary controls for the gate decision. A green gate is only
// meaningful when a real over-budget window is rejected by the same function:
// the previously measured 66.7 ms frame p95 and 51 long tasks must both fail,
// while a window exactly at the 55 ms / 50 task budget must pass.
export function runDesktopLowEndNegativeControls() {
    const atBudget = evaluateDesktopLowEndGate({ frames: 400, frameP95: 55, longTasks: 50 });
    const underBudget = evaluateDesktopLowEndGate({ frames: 400, frameP95: 33.4, longTasks: 12 });
    const overP95 = evaluateDesktopLowEndGate({ frames: 400, frameP95: 66.7, longTasks: 20 });
    const overLongTasks = evaluateDesktopLowEndGate({ frames: 400, frameP95: 50, longTasks: 51 });
    const tooFewFrames = evaluateDesktopLowEndGate({ frames: 60, frameP95: 50, longTasks: 20 });
    const missingMetrics = evaluateDesktopLowEndGate({});
    return {
        atBudgetAccepted: atBudget.ok === true,
        underBudgetAccepted: underBudget.ok === true,
        overP95Rejected: overP95.ok === false && overP95.failures.some(line => /p95/.test(line)),
        overLongTasksRejected: overLongTasks.ok === false && overLongTasks.failures.some(line => /long tasks/.test(line)),
        tooFewFramesRejected: tooFewFrames.ok === false,
        missingMetricsRejected: missingMetrics.ok === false,
        details: { atBudget, overP95, overLongTasks, tooFewFrames, missingMetrics },
    };
}

export function desktopLowEndNegativeControlsPass(result) {
    return Boolean(result)
        && result.atBudgetAccepted === true
        && result.underBudgetAccepted === true
        && result.overP95Rejected === true
        && result.overLongTasksRejected === true
        && result.tooFewFramesRejected === true
        && result.missingMetricsRejected === true;
}
