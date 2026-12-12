// ═══════════════════════════════════════════════════════════════
//  WORLD COORDINATES — one contract for tiles, chunks and IDs
//
//  A world position is a signed tile pair (x, y). The founded realm is
//  only a start region inside that space; it is not the coordinate
//  origin or a border. Chunks are a cache and save unit, never a second
//  world: every tile maps to exactly one chunk and one local bit.
//
//  JavaScript stores signed coordinates exactly up to 2^53. The guard
//  below is a numeric safety range, not a visible wall. All chunk math
//  uses Math.floor, so negative tiles stay on the west/north side:
//    -1 -> chunk -1, local 31;  -32 -> chunk -1, local 0;
//    -33 -> chunk -2, local 31.
// ═══════════════════════════════════════════════════════════════

export const CHUNK_SIZE = 32;
export const CHUNK_BITS = CHUNK_SIZE * CHUNK_SIZE;
export const WORLD_COORD_LIMIT = 1_000_000;
export const MAX_CHUNK_COORD = Math.ceil(WORLD_COORD_LIMIT / CHUNK_SIZE);

const INTEGER_ID = /^(?:0|-?[1-9]\d*)$/;

export function isWorldTile(x, y) {
    return Number.isSafeInteger(x) && Number.isSafeInteger(y)
        && Math.abs(x) <= WORLD_COORD_LIMIT
        && Math.abs(y) <= WORLD_COORD_LIMIT;
}

export function isChunkCoordinate(cx, cy) {
    return Number.isSafeInteger(cx) && Number.isSafeInteger(cy)
        && Math.abs(cx) <= MAX_CHUNK_COORD
        && Math.abs(cy) <= MAX_CHUNK_COORD;
}

// Floor, never truncate: negative fractions belong to the tile west/north of
// zero. Returns null for a value outside the exact-integer range.
export function tileAt(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const tile = Math.floor(number);
    return Number.isSafeInteger(tile) ? tile : null;
}

export function tileToChunk(value) {
    const tile = tileAt(value);
    if (tile === null) return null;
    const chunk = Math.floor(tile / CHUNK_SIZE);
    return Number.isSafeInteger(chunk) ? chunk : null;
}

export function localTile(value) {
    const tile = tileAt(value);
    const chunk = tileToChunk(tile);
    if (tile === null || chunk === null) return null;
    return tile - chunk * CHUNK_SIZE;
}

export function chunkOrigin(cx, cy) {
    if (!isChunkCoordinate(cx, cy)) return null;
    const x = cx * CHUNK_SIZE, y = cy * CHUNK_SIZE;
    return Number.isSafeInteger(x) && Number.isSafeInteger(y) ? { x, y } : null;
}

// The last positive chunk can extend past the tile guard. Its bits are valid
// only where the global tile is inside the guard; the save writer masks the
// rest and the validator names any crafted out-of-world bit.
export function isChunkBitInWorld(cx, cy, bit) {
    if (!isChunkCoordinate(cx, cy) || !Number.isInteger(bit) || bit < 0 || bit >= CHUNK_BITS) return false;
    const x = cx * CHUNK_SIZE + (bit & (CHUNK_SIZE - 1));
    const y = cy * CHUNK_SIZE + Math.floor(bit / CHUNK_SIZE);
    return isWorldTile(x, y);
}

export function clampChunkCoordinate(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return null;
    const chunk = Math.floor(number);
    if (!Number.isSafeInteger(chunk)) return null;
    return Math.max(-MAX_CHUNK_COORD, Math.min(MAX_CHUNK_COORD, chunk));
}

// The durable tile identity. The format is canonical: no whitespace, no
// leading zeros and no "-0", so one tile can never have two persisted IDs.
export function tileId(x, y) {
    if (!isWorldTile(x, y)) return null;
    return x + ':' + y;
}

// Chunk keys are read several times per frame by fog, bake and draw passes.
// Building the same "cx,cy" string on every lookup was hundreds of kilobytes
// of short-lived strings in one pan. A bounded two-level cache keeps the
// canonical string and looks it up by number, so the hot path allocates
// nothing after the chunk has been named once.
const chunkIdCache = new Map();
let chunkIdCacheSize = 0;
export function chunkId(cx, cy) {
    if (!isChunkCoordinate(cx, cy)) return null;
    let row = chunkIdCache.get(cx);
    if (!row) {
        row = new Map();
        chunkIdCache.set(cx, row);
    }
    let key = row.get(cy);
    if (key === undefined) {
        key = cx + ',' + cy;
        row.set(cy, key);
        chunkIdCacheSize += 1;
        if (chunkIdCacheSize > 4096) {
            chunkIdCache.clear();
            chunkIdCacheSize = 0;
        }
    }
    return key;
}

export function parseTileId(value) {
    if (typeof value !== 'string') return null;
    const parts = value.split(':');
    if (parts.length !== 2 || !INTEGER_ID.test(parts[0]) || !INTEGER_ID.test(parts[1])) return null;
    const x = Number(parts[0]), y = Number(parts[1]);
    return isWorldTile(x, y) ? { x, y } : null;
}

export function parseChunkId(value) {
    if (typeof value !== 'string') return null;
    const parts = value.split(',');
    if (parts.length !== 2 || !INTEGER_ID.test(parts[0]) || !INTEGER_ID.test(parts[1])) return null;
    const cx = Number(parts[0]), cy = Number(parts[1]);
    return isChunkCoordinate(cx, cy) ? { cx, cy } : null;
}

// A fractional world probe is mapped to the tile that contains it. This is
// the only conversion gameplay needs; render code keeps the fraction for
// smooth movement.
export function tileAtWorld(wx, wy) {
    const x = tileAt(wx), y = tileAt(wy);
    if (x === null || y === null || !isWorldTile(x, y)) return null;
    return { x, y };
}

// Allocation-free variant for per-tile hot paths. The caller supplies a
// scratch object and gets the numeric cell coordinates without the two ID
// strings; explored lookups run thousands of times per frame and the string
// pair was most of the render loop's short-lived garbage.
export function chunkCellForTile(tx, ty, target) {
    const x = tileAt(tx), y = tileAt(ty);
    if (x === null || y === null || !isWorldTile(x, y)) return null;
    const cx = tileToChunk(x), cy = tileToChunk(y);
    if (cx === null || cy === null) return null;
    const cell = target || {};
    cell.x = x;
    cell.y = y;
    cell.cx = cx;
    cell.cy = cy;
    cell.localX = x - cx * CHUNK_SIZE;
    cell.localY = y - cy * CHUNK_SIZE;
    cell.bit = cell.localY * CHUNK_SIZE + cell.localX;
    return cell;
}

export function chunkForTile(tx, ty) {
    const cell = chunkCellForTile(tx, ty);
    if (!cell) return null;
    cell.tileId = tileId(cell.x, cell.y);
    cell.chunkId = chunkId(cell.cx, cell.cy);
    return cell;
}
