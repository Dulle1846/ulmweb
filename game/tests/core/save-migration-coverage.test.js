import test from "node:test";
import assert from "node:assert/strict";

import { SAVE_SCHEMA_MIGRATIONS, migrateSaveSnapshot } from "../../js/core/save-migrations.js";
import { SAVE_SCHEMA_VERSION } from "../../js/core/save-validation.js";

// Every stored realm below the current schema has to pass through one step per
// version. migrateSaveSnapshot silently skips a missing step, so a new schema
// number without a migration would only show up as an unloadable save on a
// player's device. This guard runs in milliseconds and catches that.
test("every schema version below the current one has a migration step", () => {
    const missing = [];
    for (let version = 0; version < SAVE_SCHEMA_VERSION; version++) {
        if (typeof SAVE_SCHEMA_MIGRATIONS[version] !== "function") missing.push(version);
    }
    assert.deepEqual(missing, [], "schema versions without a migration step: " + missing.join(", "));
});

test("no migration step is declared at or above the current schema", () => {
    const stale = Object.keys(SAVE_SCHEMA_MIGRATIONS)
        .map(Number)
        .filter(version => !Number.isInteger(version) || version < 0 || version >= SAVE_SCHEMA_VERSION);
    assert.deepEqual(stale, [], "migration steps outside 0.." + (SAVE_SCHEMA_VERSION - 1) + ": " + stale.join(", "));
});

test("a legacy snapshot reaches the current schema and is stamped with it", () => {
    const legacy = { saveSchemaVersion: 0, worldSeed: 7, entities: [], year: 1 };
    const migrated = migrateSaveSnapshot(legacy);
    assert.equal(migrated.saveSchemaVersion, SAVE_SCHEMA_VERSION, "the chain must stamp the current schema");
    assert.ok(migrated.identity && typeof migrated.identity === "object",
        "a schema 0 save must gain the realm identity the later schema requires");
    assert.ok(Array.isArray(migrated.entities), "the entity list must survive the chain");
});

test("a save from a newer build is refused instead of being migrated", () => {
    assert.throws(
        () => migrateSaveSnapshot({ saveSchemaVersion: SAVE_SCHEMA_VERSION + 1 }),
        /newer game build/,
        "a newer schema must keep its explicit error"
    );
});
