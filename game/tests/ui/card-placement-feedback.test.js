import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const root=new URL("../../",import.meta.url);
const input=await readFile(new URL("js/presentation/input.js",root),"utf8");

// A release on the map either places the card or says why it did not. The
// second half used to be missing: an illegal drop snapped the card back in
// silence, so a player could only guess what was wrong with the tile.
test("a legal release places the card and reports it",()=>{
  assert.ok(input.includes('if(placeCurrentCard(preview.tx,preview.ty))showToast("CARD PLACED")'));
});

test("a crowded release moves the card to the nearest free site",()=>{
  assert.ok(input.includes('const nearby=preview.reason==="SPACE OCCUPIED"?resolveCardPlacement(preview.tx,preview.ty):null;'));
  assert.ok(input.includes('showToast("SPACE TAKEN · CARD PLACED NEARBY")'));
  assert.ok(input.includes("placeCurrentCard(nearby.tx,nearby.ty)"));
});

test("a release that the simulation refuses still reports a plain reason",()=>{
  assert.ok(input.includes('showToast("THE CARD COULD NOT BE PLACED THERE")'));
  assert.ok(input.includes("cardPlacementReasonText(preview.reason)"));
  assert.ok(input.includes('placementStatus.dataset.valid="false"'));
});

test("a refused release never reaches placeCurrentCard",()=>{
  const start=input.indexOf("if(inside&&releasedOnMap&&!isWorkshopOpen()){");
  const block=input.slice(start,input.indexOf("endCardDrag();",start));
  assert.ok(block.indexOf("preview?.valid")<block.indexOf("placeCurrentCard"),"the validity check must guard the placement");
  assert.ok(block.includes("else if(preview&&preview.reason)"),"the refusal branch must be explicit");
});

test("a refusal points the player at the DISCARD control",()=>{
  assert.ok(input.includes('const refusal=state.currentCard?reason+" · DISCARD TO CLEAR IT":reason;'));
  assert.ok(input.includes('"THE CARD COULD NOT BE PLACED · TRY ANOTHER SPOT"'));
});

test("a touch tap resolves a nearby free site before it refuses",()=>{
  assert.ok(input.includes("const resolved=resolveCardPlacement(tx,ty);"));
  assert.ok(input.includes('showToast(resolved.adjusted?"SPACE TAKEN · CARD PLACED NEARBY":"CARD PLACED")'));
});
