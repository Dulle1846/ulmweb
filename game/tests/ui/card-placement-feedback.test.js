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

test("a release that the simulation refuses still reports a reason",()=>{
  assert.ok(input.includes('showToast("THE CARD COULD NOT BE PLACED THERE")'));
  assert.ok(input.includes("showToast(String(preview.reason).toUpperCase())"));
  assert.ok(input.includes('placementStatus.dataset.valid="false"'));
});

test("a refused release never reaches placeCurrentCard",()=>{
  const start=input.indexOf("if(inside&&releasedOnMap&&!isWorkshopOpen()){");
  const block=input.slice(start,input.indexOf("endCardDrag();",start));
  assert.ok(block.indexOf("preview?.valid")<block.indexOf("placeCurrentCard"),"the validity check must guard the placement");
  assert.ok(block.includes("else if(preview&&preview.reason)"),"the refusal branch must be explicit");
});
