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
  limits: { maxChunks: 12288, maxExploredChunks: 8192 },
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
`collectChunkDeltas`, using the shapes the real serializers write: existing
buildings and construction sites (`entities`, with construction stage), fields
(`entities[].field`), roads (`roads.tiles`), tree felling/planting/establishment
counts and succession rows (`treeVegetation`, `forestSuccession`), resource
stock/capacity departures and mine/quarry works (`resourceGeography`,
`geology`), drained/restored water tiles with their sorted work ids
(`water.tiles[].works`), terraces, `reshaped` geology and biome works
(`geology`, `swampWorks`/`mountainWorks`/`volcanoWorks`/`coastWorks`), founded
seats (`settlements.seats`), herds and insects (`forestFauna`), special places
(`specialBiomes.regions`, ruins, expedition sites), local events with tile
coordinates (`water.events` floods/surges and `water.history` actions, both
carry `x`/`y`) and royal expedition sites (`exploration.royal.sites`; an active
expedition has only `siteId`, so its row is placed at the matching site's
tile).

The rows mirror the **current persisted ledger state**, not an action log:
destroyed or dead entities are absent from the building rows (absence is the
persisted result; the chronicle keeps the history). The lake ledger
(`water.lakes`) is keyed by hydrology lake id, not by tile coordinate, and lake
levels stay in the snapshot's `water` block. `eventTimeline.events` and
`eventLog` entries carry no tile coordinates in real saves, so they stay in the
global chronicle; should a future entry carry `x`/`y`, the same extractor
indexes it.

**Never stored:** generated base terrain. Heights, moisture, temperature,
biomes, hydro grids and every other seed-derived value are regenerated from
`worldId + generatorVersion + cx, cy`. A discovered chunk without any ledger
change therefore stores only its identity, discovery flag, exploration data and
checksum; chunks touched by the founding realm or player changes carry those
real delta rows. Frontier chunks keep the frontier exploration bitset as the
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

**Snapshot capture and urgent writes (3.128.0):** `persistWorldChunks` builds
the chunk records synchronously from the snapshot it was handed
(`buildWorldChunkRecords(snapshot, { savedAt, revision })`) before the first
await, so the record checksums and delta hashes always belong to the envelope
that was actually saved even when autosave/pagehide snapshots share nested
ledger objects with the live simulation. Manual and autosave writes keep the
staged protocol; `persistWorldChunks(..., { urgent: true })` uses
`commitAllAtomic`, which runs the staged rows, chunk rows, commit marker and
cleanup in **one** readwrite IndexedDB transaction started synchronously from
`pagehide`/hidden `visibilitychange`, so the browser has a single commit to
finish instead of two. A per-store sequence/urgent floor stops an older
asynchronous write from landing after a newer urgent save; later manual saves
still advance normally.

**Boot reconciliation (3.128.0):** `reconcileWorldChunks(snapshot, { profileId })`
runs during `init()` for the active profile's localStorage save (the save
authority). It flushes pending writes, reads the store's commit marker and
compares its `indexHash` with `snapshot.world.indexHash`. When the marker is
missing or behind (for example a browser cut off the page-exit IndexedDB
transaction), the snapshot is written to the chunk store before the start
screen; when the marker already matches, the store is not read or rewritten,
so an injected corrupt/missing/legacy store stays observable for the normal
restore report and the next save instead of being silently repaired at boot.

**Chunk delta coverage (3.129.0):** the world-envelope extractor now records
every player-visible change the lifecycle proof exercises, so a stored chunk
is a complete mirror of the snapshot deltas for that chunk. Farm rows keep
their field stage, growth, fertility and harvest count; special-biome rows keep
the discovered flag; expedition sites keep known and cleared; the biome atlas
keeps surveyed regions, protected area, policy and focus; fauna rows keep
species, population and discovered; geology rows keep mapped, prospected and
exhausted; active expeditions keep their phase. Discovery, survey, hunts,
reintroduction, field growth, deposit exhaustion, water works, roads, buildings,
settlements and tree changes therefore survive reload, restart, crash recovery
and legacy migration without regenerating base terrain.

**Living frontier ledger (3.130.0):** save schema 19 adds the bounded `regional`
ledger for explored and unloaded chunks. It stores only sparse chunks changed by
the annual abstract pass (at most 4096 rows), never base terrain, and mirrors
regional resource, wildlife and event deltas into the existing chunk envelope
`resources`, `animals` and `events` domains while road bridges are stored as
`structure: "bridge"` entries. Migration 18 starts older saves with `regional:
null`; the next year boundary catches discovered chunks up deterministically.
`validateRegionalSnapshot` clamps, deduplicates and bounds the restored ledger.
See [LIVING_FRONTIER.md](LIVING_FRONTIER.md).

**Single expedition ledger (3.131.0):** save schema 20 (migration 19) folds
the legacy top-level `expeditions` block into `state.exploration.royal` and
removes the old key; a save that carried both blocks keeps the more advanced
copy of every site, history report and lore fragment. A road or bridge placed
through the player UI in a resident frontier chunk now marks its chunk dirty
(`notifyTileChanged` in `js/world/chunk-persistence.js`), so the debounced
chunk-change batch save persists the edit without waiting for an eviction or
the page-exit save.

**Lifecycle proof expansion (3.129.0):** the real-browser proof now also builds
and completes a farm (field delta), harvests and sells seasonal goods through
visible commands to fund two far tents that reveal a biome region, discovers a
special biome, surveys the region twice, hunts the giant-elk population to zero
and reintroduces it from a surviving wild source while paused. It proves a
simulated crash mid-save by staging a real IndexedDB journal and staging rows
for the next revision, crashing the renderer with CDP `Page.crash` (no unload
handler), reopening the same persistent profile and confirming that recovery
rolls the journal back to the last confirmed baseline with no lost chunks, then
repairs through Save and reloads. A legacy finite-world fixture (schema 16,
`world` and `frontier` removed) is injected into a fresh persistent profile and
must migrate to schema 18 / legacy generator 1, preserve the exact old terrain
hash, buildings, units, resources, inventory, camera/zoom, roads and trade
routes, and keep that terrain hash while exploring and saving new outer chunks
before a clean reload.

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
  records are validated against `snapshot.world`, corrupt records are
  quarantined and the restore report (matched commit, missing, corrupt, stale)
  is kept for the save status; gameplay state is restored from the snapshot
  ledgers, which stay the one central authority. The store mirrors records and
  offers the validated per-chunk `hydrate`/records API; it is not a second save
  path.
- **Regular autosave:** every 120 s (checked every 15 s) an unsaved realm
  (`tick - lastSavedTick > 5`) is saved through the same path. The interval
  starts at the last founding, manual, import or automatic save, so loading a
  realm never triggers an immediate save. Automatic saves wait for a **3 s
  quiet moment** after the last pointer, key, wheel or touch input, so held
  camera pans never pay for a synchronous save inside a measured frame.
- **Unload batching:** the streamer's evicted hook calls
  `notifyChunkUnloaded(cx, cy)` and marks the evicted chunk as an unload
  candidate for the next deferred batch. One deferred save (3.5 s debounce)
  waits for the same 3 s quiet moment and then keeps the 30 s minimum gap; the
  write itself compares records and reuses every unchanged chunk by checksum,
  so only changed chunks are rewritten. Realm switching (load, import, founding)
  suspends unload tracking and clears pending keys, because chunks evicted
  while the streamer switches realms are not changes of the new realm; tracking
  resumes for real play.
- **Key actions / leaving the page:** road surveys (`kac:road-survey`),
  special-biome changes (`kac:special-biome-change`), manual save, `pagehide`
  and a hidden tab request the same save immediately (no quiet wait); the
  `pagehide` and hidden-tab path also passes `urgent: true` so its chunk
  commit is one atomic IndexedDB transaction, and the next boot reconciles
  the chunk store to the landed localStorage save if the browser closed
  before that transaction finished. `beforeunload` keeps the unsaved warning.
  Other ongoing play is covered by the 120 s autosave and the unload batch.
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
| Real-browser lifecycle on one persistent Chromium profile: frontier discovery, tree cut/plant, deposit exhaustion, water redirection, building place/destroy, settlement founding, farm field, biome-region/special-biome discovery, surveys, hunts and reintroduction, then (a) save/reload, (b) leave the changed chunk out of view and reload on unload autosave, (c) close the browser context and reopen the same storage, (d) multi-chunk edits and reload, (e) many-chunk travel/save/reload with streamer evictions and identical terrain, (f) corrupt/legacy/missing-neighbour/orphan/crashed-journal recovery and repair save, (g) renderer crash mid-save with staged journal rollback and repair save, and (h) schema-16 legacy finite-world migration preserving old land, entities, camera/zoom, roads and trade routes while new outer chunks persist | `tests/browser/chunk-persistence-lifecycle.mjs` |

Limits: at most **8,192** explored frontier chunks (`maxExploredChunks`) and at
most **12,288** indexed chunks (`maxChunks` = 8,192 + 4,096 headroom for the
legacy finite region, its explored grid and far tile-keyed deltas). A full
frontier at the explored cap plus the legacy region therefore still saves,
migrates and loads. The writer refuses more with `WorldEnvelopeLimitError`
(`WORLD_ENVELOPE_LIMIT`) instead of writing a save the loader would reject.
Record delta rows are capped at 50,000 rows / 16 primitives per record row.
