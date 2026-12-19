# Durable chunk storage and save integrity

Release **3.127.0** ships schema **18**: every save carries a **world envelope**
(`snapshot.world`) and a subordinate **IndexedDB chunk store** mirrors compact
per-chunk delta records beneath it. The existing save snapshot stays the one
central authority for the realm; there is no second, independent save system.

## 1. Global chunk identity

A chunk is identified by `worldId + "cx,cy"`. `worldId` is a pure function of
the saved world seed, the resolved terrain version, the frontier generator
version, the original finite region (`legacyBounds`) and the world options:

```
w1-<seed>-t<terrainVersion>-g<generatorVersion>-<w>x<h>-<optionsDigest>
```

`js/world/world-envelope.js` (`deriveWorldIdentity`, `worldIdOf`) builds it.
Tiles use the existing `"x:y"` grammar; chunk coordinates use `Math.floor`
(negative tiles stay west/north of the origin). Validation recomputes the
identity and rejects a tampered `world.worldId` with `INVALID_WORLD_ID`.

## 2. What a chunk record stores

`buildWorldEnvelope(snapshot)` derives a compact `chunkIndex` from the snapshot
DTO itself (seed, versions, frontier discovery bitsets, legacy explored grid
and the coordinate ledgers):

```js
world: {
  version: 1, worldId, mode: "legacy" | "endless",
  seed, chunkSize: 32, terrainVersion, generatorVersion,
  legacyBounds: { w, h }, start: { x, y }, keyGrammar: "^-?\\d+:-?\\d+$",
  limits: { maxChunks: 8192, maxExploredChunks: 8192 },
  revision, indexHash,
  chunkIndex: [ { cx, cy, domains: ["buildings", ...], deltaHash, discovered } ],
  counts: { chunks, withDeltas, discovered, deltas }
}
```

Each indexed chunk has one compact record:

```js
{
  recordVersion: 1, dataVersion: 1, worldId, key: "cx,cy", cx, cy,
  generatorVersion, terrainVersion, discovered,
  deltas: { buildings, roads, fields, vegetation, resources, water, land,
            settlements, animals, places, events, expeditions }, // primitive rows only
  simulation: { exploredBits?: "<256 hex>", exploredTiles },       // frontier bitset + legacy count
  deltaHash, checksum, savedAt, revision
}
```

Deltas are extracted from the authoritative ledgers of the snapshot in
`collectChunkDeltas`: building raise/destroy and construction stage
(`entities`), fields (`entities[].field`), roads (`roads.tiles`), felled and
planted trees and succession (`treeVegetation`, `forestSuccession`), resource
stock/capacity departures and mine/quarry works (`resourceGeography`,
`geology`), drained tiles, lakes and flood events (`water`), terraces and
biome works (`geology`, `swampWorks`/`mountainWorks`/`volcanoWorks`/`coastWorks`),
founded seats (`settlements.seats`), herds and insects (`forestFauna`),
special places (`specialBiomes.regions`, ruins, expedition sites), local events
with tile coordinates (`water.events`, `eventTimeline`, `eventLog`) and
expeditions (`expeditions.sites`, active site).

**Never stored:** generated base terrain. Heights, moisture, temperature,
biomes, hydro grids and every other seed-derived value are regenerated from
`worldId + generatorVersion + cx, cy`. A discovered chunk without changes
therefore stores only its identity, discovery flag, exploration data and
checksum. Frontier chunks keep the frontier exploration bitset as the
exploration authority; the envelope does not duplicate it.

Equal worlds always produce one canonical `indexHash` and one `deltaHash` per
chunk (rows are sorted with canonical JSON before hashing). Unknown record
fields and unknown delta domains are kept, reported and never applied.

## 3. Storage layer

`js/world/chunk-persistence.js` owns the store. The browser uses
`createIndexedDbChunkDriver` (database `kings-and-cards-chunks`, stores
`chunks`, `staging`, `journal`, `meta`); when IndexedDB is unavailable or fails
to open it falls back to `createMemoryChunkDriver`, which has the identical
contract and is the driver used by the Node tests.

Write protocol (one save = one revision):

1. **Dedupe** — if the commit marker already has the same `indexHash` and every
   promised chunk key is present, the write is skipped. Per chunk, an unchanged
   `checksum`/`deltaHash` reuses the stored record (its original `savedAt` and
   `revision` survive), so an incremental save rewrites only changed chunks.
2. **Stage (phase 1)** — `stageWrite` writes the journal entry and every staged
   record in one transaction.
3. **Commit (phase 2)** — `commitStaged` copies staged records into `chunks`,
   writes the commit marker `meta`, deletes the journal and staging rows and
   removes chunks no longer referenced by the marker in **one atomic
   transaction**.
4. **Cleanup** — superseded worlds of the same profile are deleted (old realm
   replaced in that profile); `pruneOrphans` removes stray chunks/staging rows.

All operations run through one serialised promise queue, so parallel save
requests commit in order and the last revision wins. A crash before the commit
leaves the previous commit untouched; `recoverIncomplete` (called on every
persist, hydrate and after restart) rolls the staged revision back, or rolls it
forward when the commit token already matches the marker. A crashed rollback
that never ran leaves journal + staging on disk, which is exactly what the next
start recovers.

**Corrupt data:** `validateChunkRecord` checks structure, world id, key,
coordinate, versions, delta rows, delta hash and checksum without throwing. A
record that fails is **quarantined** (deleted from `chunks`, listed in
`meta.quarantined`, capped at 32 entries) and reported; the load still succeeds
because the save ledgers are authoritative and the next save rewrites the
chunk. Missing chunks are reported as `missing` and rebuilt. Duplicate chunk
ids are dropped on save and during load (and rejected by save validation with
`DUPLICATE_WORLD_CHUNK`). Records with an outdated supported generator version
keep their deltas and record `generatorStatus.baseGeneratorVersion`; an unknown
generator is flagged `staleGenerator` and its base is regenerated with the
save's generator.

**Storage monitoring:** `monitor()` reports driver, worlds, usage, quota,
ratio and level (`ok` / `warn` ≥ 0.8 / `critical` ≥ 0.95 / `unknown` when the
driver has no quota) plus counters. `QuotaExceededError` triggers one cleanup
of superseded worlds and orphan records and one retry; a persistent quota error
returns `{ ok: false, code: "QUOTA_EXCEEDED" }` and never breaks the save.

## 4. Autosave and safety

`js/app/main.js` wires the store to the save authority:

- `saveCurrentGame`, `persistFoundingRealm` and import call `writeLocalSave` and
  then `persistWorldChunks(snapshot, { profileId })` (fire-and-forget, errors
  contained).
- `loadSnapshotIntoGame` calls `restoreWorldChunks(prepared)` after restore:
  records are validated against `snapshot.world`; the save was already
  validated before restore.
- **Regular autosave:** every 120 s (checked every 15 s) an unsaved realm
  (`tick - lastSavedTick > 5`) is saved through the same path. The interval
  starts at the last founding, manual, import or automatic save, so loading a
  realm never triggers an immediate save. Automatic saves wait for a **3 s
  quiet moment** after the last pointer, key, wheel or touch input, so held
  camera pans never pay for a synchronous save inside a measured frame.
- **Unload of changed chunks:** the streamer's evicted hook calls
  `notifyChunkUnloaded(cx, cy)`. Dirty chunk keys are batched; one deferred
  save (3.5 s debounce) waits for the same 3 s quiet moment and then keeps the
  30 s minimum gap. Realm switching (load, import, founding) suspends unload
  tracking and clears pending dirty keys, because chunks evicted while the
  streamer switches realms are not changes of the new realm; tracking resumes
  for real play.
- **Key actions / leaving the page:** `kac:road-survey`,
  `kac:special-biome-change`, `pagehide` and a hidden tab request the same
  save immediately (no quiet wait); `beforeunload` keeps the unsaved warning.
- **Duplicate-write guard:** identical snapshots skip the IDB batch; the
  localStorage save keeps slot + backup semantics from `persistence.js`.

Autosave status uses the existing save-status chip ("AUTOSAVED · time"); the
start screen and save button behaviour are unchanged.

## 5. Save migration (schema 17 → 18)

`SAVE_SCHEMA_VERSION` is 18. `save-migrations.js` step 17 calls
`migrateWorldEnvelope(snapshot)`:

- Schema 17 and older saves had no envelope. The migration derives the index
  from the saved seed, options, terrain version, frontier and ledgers and
  records the existing finite world as the **original region**
  (`legacyBounds: { w, h }`). New land opens outside it through the existing
  frontier.
- Saves without a frontier record (old finite realms) become `mode: "legacy"`
  with `generatorVersion: 1`; their terrain version is kept and regenerated by
  that old generator, never by the current one.
- Existing exploration (frontier bitsets and the legacy explored grid),
  buildings, units, resources and inventories, camera and zoom, roads, trade
  routes and world map data are not rewritten. `save-runtime.js` rebuilds the
  envelope purely from the snapshot DTO on every save, and `save-validation.js`
  validates the envelope (version, caps, coordinates, domains, hashes, counts,
  duplicate ids, identity match).
- An unsupported future record/envelope/data version is rejected before
  restore. An older supported terrain version, generator version or record
  version keeps working.

## 6. Tests

| Proof | File |
| --- | --- |
| Identity, delta extraction, canonical hashing, record validation, limits, migration | `tests/world/world-envelope.test.js` |
| Save + immediate load, unload/reload, browser restart, parallel changed chunks, 400 stored chunks, corrupt records, outdated generators, missing neighbours, duplicate ids, parallel saves, crash recovery, quota, safe deletion, monitoring, unload batching, runtime bridge | `tests/core/chunk-persistence.test.js` |
| Schema 18 round trip, far frontier changes through store + restore + re-save, corrupt chunk never breaks the realm, schema 17/16 migration, old terrain versions 1/2/3, validation errors, index limit | `tests/core/save-infinite.test.js` |

Limits: at most **8,192** indexed chunks (same count as the frontier explored
chunk cap); the writer refuses more with `WorldEnvelopeLimitError`
(`WORLD_ENVELOPE_LIMIT`) instead of writing a save the loader would reject.
Record delta rows are capped at 50,000 rows / 16 primitives per record row.
