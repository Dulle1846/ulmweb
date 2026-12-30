import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const root=new URL("../../",import.meta.url);

test("the neighbouring courts give every diplomacy action a thumb target on a phone",async()=>{
  const css=await readFile(new URL("css/game.css",root),"utf8");
  const at=css.indexOf("html body .diplomacy-actions button,");
  assert.ok(at>0,
    "SEND GIFT, GUARANTEE and DECLARE WAR measured 30 px tall on a 390 px phone, the trade agreement SIGN 32, and the envoy APPOINT 41 with its picker at 30");
  const band=css.lastIndexOf("@media",at);
  const head=css.slice(band,band+40);
  assert.ok(head.includes("(pointer: coarse)")||head.includes("(pointer:coarse)"),
    "the taller diplomacy action belongs to thumb devices only");
  for(const selector of [
    "html body .diplomacy-envoy button,",
    "html body .diplomacy-guarantee button,",
    "html body .diplomacy-trade-agreement button,",
    "html body .court-actions button,",
    "html body .court-demand button,",
    "html body .diplomacy-realm .command-inline button",
  ]){
    assert.ok(css.includes(selector),
      "a court action keeps its 28 to 30 px height without this one: "+selector);
  }
  for(const selector of [
    "html body .diplomacy-actions select,",
    "html body .diplomacy-trade-agreement select,",
    "html body .diplomacy-realm .command-inline select",
  ]){
    assert.ok(css.includes(selector),
      "the envoy picker is the only way to appoint one, and it measured 30 px: "+selector);
  }
  assert.ok(css.includes("min-height: 44px;\n        padding-top: 0;"),
    "the 44 px box must not keep the 5 px padding that made the button short in the first place");
});

test("the diplomacy buttons stay readable at the taller target",async()=>{
  const css=await readFile(new URL("css/game.css",root),"utf8");
  const band=css.slice(css.indexOf("html body .diplomacy-actions button,"));
  assert.ok(band.includes("font-size: 9px"),
    "7 px type in a 44 px button is still unreadable for the player the rule is for");
});

test("the diplomacy panel does not grow by a thousand pixels while a player scrolls it",async()=>{
  const css=await readFile(new URL("css/comic-strategy.css",root),"utf8");
  const rules=css.slice(css.indexOf("#command-panel-content .diplomacy-realm {"));
  assert.ok(css.includes("#command-panel-content .diplomacy-realm {\n    contain-intrinsic-size: auto 340px;"),
    "the court card kept the 64 px placeholder, so the panel opened at 1,340 px and grew to 2,353 px on the first scroll");
  assert.ok(!rules.slice(0,120).includes("64px"),
    "the placeholder must be the measured card height, not the shared register default");
});
