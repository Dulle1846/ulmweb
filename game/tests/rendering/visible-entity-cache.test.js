import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(
    new URL("../../js/presentation/rendering/renderer.js", import.meta.url),
    "utf8",
);

function entityCacheBlock() {
    const start = source.indexOf("if(!mapZoomLod&&state.mapPanning!==true&&now>=visibleEntitiesUntil)");
    assert.ok(start >= 0, "the visible entity cache guard must stay in place");
    const end = source.indexOf("phase(\"entityFilter\")", start);
    assert.ok(end > start, "the entity filter phase marker must follow the cache guard");
    return source.slice(start, end);
}

test("the visible entity cache re-arms its deadline on every check", () => {
    const block = entityCacheBlock();
    const arm = block.indexOf("visibleEntitiesUntil=now+100;");
    const keyBuild = block.indexOf("const cacheKey=");
    assert.ok(arm >= 0, "the cache must set its 100 ms deadline");
    assert.ok(keyBuild > arm, "the deadline must be armed before the key string is built");
});

test("the key string is not rebuilt while an unchanged view is still inside the deadline", () => {
    const block = entityCacheBlock();
    const guard = block.indexOf("now>=visibleEntitiesUntil");
    const keyBuild = block.indexOf("const cacheKey=");
    const changeBranch = block.indexOf("if(cacheKey!==visibleEntitiesKey)");
    assert.ok(guard >= 0 && keyBuild > guard, "the deadline guard must wrap the key build");
    // A rebuild stays tied to a real key change; the deadline only limits how
    // often the key is compared, so a settled camera reuses the cached list.
    assert.ok(changeBranch > keyBuild, "a rebuild must still require a changed key");
    const filter = block.indexOf("visibleEntitiesCache=state.entities.filter(");
    assert.ok(filter > changeBranch, "the list must only be rebuilt inside the change branch");
});

test("the carrier cache already uses the same unconditionally armed deadline", () => {
    const start = source.indexOf("function drawCarriers(");
    const end = source.indexOf("const tile=CELL*zoom;", start);
    const block = source.slice(start, end);
    assert.match(block, /if\(now>=visibleCarrierIdsUntil\)\{\s*visibleCarrierIdsUntil=now\+250;/);
});
