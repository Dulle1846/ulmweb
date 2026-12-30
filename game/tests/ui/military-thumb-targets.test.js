import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const root=new URL("../../",import.meta.url);

test("the war and health panels give every action a thumb target on a phone",async()=>{
  const css=await readFile(new URL("css/comic-strategy.css",root),"utf8");
  const at=css.indexOf('html body button[data-command^="military-"]');
  assert.ok(at>0,
    "TRAIN, EQUIP, MOUNT and DEMOBILIZE measured 29 px tall on a 390 px phone, RECRUIT TO GARRISON and OPEN AIM 34, and the health remedies and quarantine steps the same 29");
  const band=css.lastIndexOf("@media",at);
  const head=css.slice(band,band+40);
  assert.ok(head.includes("(pointer: coarse)")||head.includes("(pointer:coarse)"),
    "the taller war and health action belongs to thumb devices only");
  for(const selector of [
    'button[data-command^="health-"]',
    'button[data-command="campaign-aim"]',
    'button[data-command="campaign-commit"]',
    'button[data-command="campaign-settle"]',
  ]){
    assert.ok(css.includes(selector),
      "a war or health action keeps its 29 to 34 px height without this one: "+selector);
  }
  for(const selector of [
    "html body #military-recruit-select,",
    'html body select[id^="campaign-theatre-"],',
    'html body select[id^="campaign-house-"]',
  ]){
    assert.ok(css.includes(selector),
      "the recruit and theatre pickers are how a player starts a soldier or a campaign, and each measured 34 px: "+selector);
  }
  assert.ok(css.includes("min-height:44px;padding-top:0;padding-bottom:0;font-size:9px"),
    "the 44 px box must drop the padding and the 6 px type that made the button short in the first place");
});
