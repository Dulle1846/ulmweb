import test from "node:test";
import assert from "node:assert/strict";
import {
    CHUNK_SIZE, MAX_CHUNK_COORD, WORLD_COORD_LIMIT,
    chunkForTile, chunkId, chunkOrigin, isChunkCoordinate, isWorldTile,
    localTile, parseChunkId, parseTileId, tileAt, tileAtWorld,
    tileId, tileToChunk,
} from "../../js/world/coordinates.js";

test("negative tiles stay on the correct side of a chunk boundary", () => {
    assert.deepEqual(
        [tileToChunk(-1), localTile(-1), tileToChunk(-32), localTile(-32), tileToChunk(-33), localTile(-33)],
        [-1, 31, -1, 0, -2, 31],
    );
    assert.deepEqual([tileToChunk(0), localTile(0), tileToChunk(31), tileToChunk(32)], [0, 0, 0, 1]);

    const west = chunkForTile(-1, -1);
    assert.deepEqual(
        [west.cx, west.cy, west.localX, west.localY, west.bit],
        [-1, -1, 31, 31, 1023],
        "the north-west neighbour of the origin is the last bit of chunk -1,-1",
    );
    const edge = chunkForTile(-32, -32);
    assert.deepEqual([edge.cx, edge.cy, edge.localX, edge.localY, edge.bit], [-1, -1, 0, 0, 0]);
    const next = chunkForTile(-33, -33);
    assert.deepEqual([next.cx, next.cy, next.localX, next.localY, next.bit], [-2, -2, 31, 31, 1023]);
    assert.equal(chunkForTile(31, 31).bit, 1023);
    assert.equal(chunkForTile(32, 32).bit, 0);
});

test("tile and chunk IDs are canonical, unique and reversible", () => {
    const ids = new Set();
    for (const x of [-WORLD_COORD_LIMIT, -33, -32, -1, 0, 1, 31, 32, WORLD_COORD_LIMIT]) {
        for (const y of [-97, 0, 512]) {
            const id = tileId(x, y);
            assert.equal(id, x + ":" + y);
            assert.deepEqual(parseTileId(id), { x, y });
            assert.ok(!ids.has(id), "tile IDs must be unique");
            ids.add(id);
        }
    }
    assert.equal(tileId(-0, 4), "0:4", "negative zero is not a second tile");
    assert.deepEqual(parseTileId(tileId(0, 4)), { x: 0, y: 4 });
    assert.equal(parseTileId("01:4"), null, "leading zeros would duplicate a tile ID");
    assert.equal(parseTileId("-0:4"), null);
    assert.equal(parseTileId("1.5:4"), null);
    assert.equal(parseTileId("1:4:5"), null);
    assert.equal(parseTileId("0:4 "), null);

    assert.equal(chunkId(-1, 2), "-1,2");
    assert.deepEqual(parseChunkId("-1,2"), { cx: -1, cy: 2 });
    assert.equal(parseChunkId("+1,2"), null);
    assert.equal(parseChunkId("1.0,2"), null);
    assert.equal(chunkId(MAX_CHUNK_COORD + 1, 0), null);
    assert.equal(isChunkCoordinate(-MAX_CHUNK_COORD, MAX_CHUNK_COORD), true);
    assert.equal(isChunkCoordinate(0, MAX_CHUNK_COORD + 1), false);
    assert.deepEqual(chunkOrigin(-1, -1), { x: -CHUNK_SIZE, y: -CHUNK_SIZE });
});

test("fractional probes floor toward the containing tile, also below zero", () => {
    assert.deepEqual(tileAtWorld(-0.001, 3.999), { x: -1, y: 3 });
    assert.deepEqual(tileAtWorld(-32.0001, -31.9999), { x: -33, y: -32 });
    assert.equal(tileAt(-0.0001), -1);
    assert.equal(tileAt("north"), null);
    assert.equal(tileAt(Infinity), null);
    assert.equal(tileAtWorld(WORLD_COORD_LIMIT + 1.5, 0), null);
});

test("the safe coordinate range is huge and islands are still exact", () => {
    assert.equal(WORLD_COORD_LIMIT, 1_000_000);
    assert.equal(isWorldTile(-WORLD_COORD_LIMIT, WORLD_COORD_LIMIT), true);
    assert.equal(isWorldTile(WORLD_COORD_LIMIT + 1, 0), false);
    assert.equal(isWorldTile(0.5, 0), false);
    assert.equal(isWorldTile(Number.MAX_SAFE_INTEGER, 0), false);
    assert.equal(chunkForTile(WORLD_COORD_LIMIT, WORLD_COORD_LIMIT).cx, MAX_CHUNK_COORD);
    assert.equal(chunkForTile(WORLD_COORD_LIMIT + 1, 0), null);
    assert.equal(chunkId(MAX_CHUNK_COORD, MAX_CHUNK_COORD), "31250,31250");
});
