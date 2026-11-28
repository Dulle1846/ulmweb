# Save/load derived-view roundtrip (3.90.1)

A local load or realm import replaces live state in place. The management deck,
the world surveys and several tuning helpers also keep bounded memos at module
scope, outside `state` and outside `resetForRun()`. Without a load-time reset
those memos can describe the realm that was on screen before the load. Item 30
closes that gap without a save-schema bump.

## What changed

- `js/core/derived-views.js` exposes one idempotent, DOM-free
  `invalidateDerivedViewsForLoadedRealm()`. It clears the forest atlas survey,
  Explore survey, Item Lexicon, Statistics Explorer and timeline view state,
  the forest reference scene and visibility profile, forest presentation and
  biome tile caches, forest-model chunks and telemetry, both logistics route
  maps, villager paths, regional building sites, forest-industry sites, forest
  culture home, hazard modifiers, building forms, grassland use, forest habitat
  and movement/tactics maps, room bonuses, crown dread, biome market links and
  special-biome influences. A bounded reset counter lets the browser proof see
  that the real load path performed the invalidation before its warm-up pass
  legitimately rebuilds route memos.
- `loadSnapshotIntoGame()` calls that reset immediately after
  `restoreSaveSnapshot()` and before the existing warm-up pass. Warmers rebuild
  every memo from the loaded realm instead of filling caches that are already
  stale. The reset never touches the prepared snapshot, terrain arrays or the
  restored resource geography.
- The same load path dispatches one `kac:realm-loaded` event after `renderUI()`.
  The management UI listens for it and rebuilds only the visible panel when its
  overlay is open. A player who loads while reading a ledger sees the new realm
  without having to click another tab. No other panel or simulation task is
  scheduled by the event.
- `SAVE_SCHEMA_VERSION` stays at `15`. The optional forest-industry entity
  fields and nested campaign/contract DTOs continue through
  `createSaveSnapshot()` → `prepareSaveSnapshot()` → `restoreSaveSnapshot()`
  unchanged; legacy snapshots receive the existing bounded defaults.

## Verification

- `tests/systems/save-load-derived-views.test.js` proves the additive fields and
  nested DTOs through the real save pipeline, checks the legacy defaults without
  a version bump, and verifies that repeating the cache reset empties every
  bounded derived cache while leaving saved data and restored terrain/geography
  untouched.
- `tests/browser/save-load-derived-views.mjs` founds a real realm, populates a
  forest-model chunk, saves, mutates the realm to a visibly stale name, rebuilds
  the open ledger, loads through the real button and verifies that the panel
  resolves itself, the reset counter advanced and the forest-model cache and
  telemetry are empty after the load. It tolerates no page or console errors.
- The unchanged 25-year campaign and the full management-deck audit remain the
  release gates for this version line.
