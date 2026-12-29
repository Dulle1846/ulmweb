// Loading a mature realm rebuilds its world in one synchronous block. Measured
// on live at 390x844 with a 4x CPU throttle, the year-34 realm takes about
// 4,500 ms there, of which 4,064 ms is the restore (world data 1,141, resources
// 1,613, prerender 835, atlas 201). The gate used to go up after that block, so
// a phone player tapped CONTINUE and looked at a frozen title screen for the
// whole time. These checks pin the order: gate up, one paint, then the rebuild.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../../", import.meta.url);
const main = await readFile(new URL("js/app/main.js", root), "utf8");

const loadStart = main.indexOf("async function loadSnapshotIntoGame(");
const loadEnd = main.indexOf("markLoadTime(\"uiMs\",renderStarted);", loadStart);
const body = loadStart >= 0 && loadEnd > loadStart ? main.slice(loadStart, loadEnd) : "";

test("the load gate is raised before the realm is rebuilt", () => {
    assert.ok(body, "loadSnapshotIntoGame must exist and still report uiMs");
    const gate = body.indexOf("setRealmTransition(true)");
    const prepare = body.indexOf("prepared=prepareSaveSnapshot(snapshot)");
    assert.ok(gate >= 0, "the load path must raise the transition gate");
    assert.ok(prepare >= 0, "the load path must prepare the snapshot");
    assert.ok(gate < prepare, "the gate must be raised before the rebuild, not after it");
});

test("the gate gets a paint before the synchronous rebuild starts", () => {
    const gateAt = body.indexOf("setRealmTransition(true)");
    const paintAt = body.indexOf("await nextPaint()", gateAt);
    const prepare = body.indexOf("prepared=prepareSaveSnapshot(snapshot)");
    assert.ok(paintAt > gateAt, "the gate must be followed by an awaited paint");
    assert.ok(paintAt < prepare, "the paint must come before the rebuild starts");
});

test("a failed preflight closes the gate again", () => {
    const prepareAt = body.indexOf("prepared=prepareSaveSnapshot(snapshot)");
    const catchAt = body.indexOf("catch(error){", prepareAt);
    const closeAt = body.indexOf("setRealmTransition(false)", catchAt);
    assert.ok(prepareAt >= 0 && catchAt > prepareAt, "prepare must keep its own catch");
    assert.ok(closeAt > catchAt && closeAt < body.indexOf("throw error;", catchAt), "the catch must release the gate before it throws");
});
