import test from "node:test";
import assert from "node:assert/strict";
import {
    createLocalProfile,getActiveProfile,selectLocalProfile,listLocalProfiles,
    writeLocalSave,readLocalSave,loadSettings,saveSettings,normalizeSettings,
    migrateSaveEnvelope,SAVE_VERSION,deleteLocalSave,localSaveUsage,getLocalSaveInfo
} from "../../js/core/persistence.js";

function installStorage() {
    const values=new Map();
    globalThis.localStorage={
        getItem:key=>values.has(key)?values.get(key):null,
        setItem:(key,value)=>values.set(key,String(value)),
        removeItem:key=>values.delete(key),
        clear:()=>values.clear(),
        get length(){return values.size;},
        key:index=>[...values.keys()][index]??null
    };
    return values;
}

function installQuotaStorage(limit) {
    const values=new Map();
    const size=()=>[...values.entries()].reduce((total,[key,value])=>total+key.length+String(value).length,0);
    globalThis.localStorage={
        getItem:key=>values.has(key)?values.get(key):null,
        setItem:(key,value)=>{
            const incoming=String(value);
            const previous=values.has(key)?key.length+String(values.get(key)).length:0;
            if(size()-previous+key.length+incoming.length>limit){
                const error=new Error("quota exceeded");
                error.name="QuotaExceededError";
                throw error;
            }
            values.set(key,incoming);
        },
        removeItem:key=>values.delete(key),
        clear:()=>values.clear(),
        get length(){return values.size;},
        key:index=>[...values.keys()][index]??null
    };
    return values;
}

function legacyEnvelope(profileId, snapshot, version) {
    return JSON.stringify({version, savedAt:"2025-01-01T00:00:00.000Z", profileId, snapshot});
}

test("tabletop atlas defaults on and persists an explicit off",()=>{
    installStorage();
    assert.equal(normalizeSettings({}).tabletopFinish,true);
    assert.equal(normalizeSettings({tabletopFinish:false}).tabletopFinish,false);
    assert.equal(loadSettings().tabletopFinish,true);
    saveSettings({...loadSettings(),tabletopFinish:false});
    assert.equal(loadSettings().tabletopFinish,false);
});

test("local profiles are separate and the active profile is selected",()=>{
    installStorage();
    const first=createLocalProfile("Realm Keeper");
    const second=createLocalProfile("Chancellor");
    assert.equal(getActiveProfile().id,second.id);
    assert.equal(selectLocalProfile(first.id).displayName,"Realm Keeper");
    assert.equal(getActiveProfile().id,first.id);
});
test("a restored save recreates or selects the exact profile id it carries",()=>{
    installStorage();
    const importedId="11111111-1111-4111-8111-111111111111";
    const restored=createLocalProfile("Restored Keeper",importedId);
    assert.equal(restored.id,importedId);
    assert.equal(getActiveProfile().id,importedId);
    createLocalProfile("Other Keeper");
    assert.notEqual(getActiveProfile().id,importedId);
    assert.equal(createLocalProfile("Ignored",importedId).displayName,"Restored Keeper");
    assert.equal(getActiveProfile().id,importedId);
    assert.equal(listLocalProfiles().length,2);
    assert.throws(()=>createLocalProfile("Bad","bad:id"),/invalid local profile id/);
    assert.equal(getActiveProfile().id,importedId,"an invalid id must not replace the active profile");
});
test("a save envelope is linked to its local profile and version",()=>{
    installStorage();
    const profile=createLocalProfile("Archivist");
    const savedAt=writeLocalSave(profile.id,{tick:42,resources:{gold:99}});
    const loaded=readLocalSave(profile.id);
    assert.equal(loaded.savedAt,savedAt);
    assert.equal(loaded.profileId,profile.id);
    assert.equal(loaded.version,SAVE_VERSION);
    assert.equal(loaded.snapshot.tick,42);
    assert.equal(readLocalSave("not-this-profile"),null);
});
test("settings are clamped and persisted with safe defaults",()=>{
    installStorage();
    saveSettings({musicEnabled:true,musicVolume:2,showTooltips:false,reduceMotion:true,highContrast:true,timeOfDay:19});
    const settings=loadSettings();
    assert.equal(settings.musicEnabled,true);
    assert.equal(settings.musicVolume,1);
    assert.equal(settings.showTooltips,false);
    assert.equal(settings.reduceMotion,true);
    assert.equal(settings.highContrast,true);
    assert.equal(settings.frameLimit,60);
    assert.equal(settings.renderScale,1);
    assert.equal(settings.showFps,false);
    assert.equal(settings.timeOfDay,19);
    assert.equal("terrainRenderer" in settings,false,"the removed renderer switch must not persist");
    assert.equal("adaptiveQuality" in settings,false,"the removed adaptive setting must not persist");

    saveSettings({frameLimit:30,renderScale:0.7,showFps:true});
    const performanceSettings=loadSettings();
    assert.equal(performanceSettings.frameLimit,30);
    assert.equal(performanceSettings.renderScale,0.7);
    assert.equal(performanceSettings.showFps,true);
    assert.equal(performanceSettings.highContrast,false);

    saveSettings({frameLimit:120,renderScale:0.33,timeOfDay:42.6});
    const sanitized=loadSettings();
    assert.equal(sanitized.frameLimit,60);
    assert.equal(sanitized.renderScale,1);
    assert.equal(sanitized.timeOfDay,23.75);

    saveSettings({timeOfDay:19.25});
    assert.equal(loadSettings().timeOfDay,19.25,
        "the quarter-hour twilight setting must survive the settings round-trip");
});

test("a second save copies the stored primary text instead of parsing it again",()=>{
    // A mature realm is many megabytes. The autosave write is not sliced, so
    // re-reading the primary slot through JSON.parse put the whole previous
    // realm into one blocking task on a low-end phone. The backup must still
    // hold that previous realm, taken from the text already in storage.
    const values=installStorage();
    writeLocalSave("profile-a",{worldSeed:11,tick:120,entities:[],eventTimeline:{events:[{text:"x".repeat(4096)}]}});
    const primaryKey="kings-and-cards:save:v"+SAVE_VERSION+":profile-a";
    const storedPrimary=values.get(primaryKey);
    assert.ok(storedPrimary.length>4096);
    const realParse=JSON.parse;
    let reParsedPrimary=0;
    JSON.parse=(text,...rest)=>{
        if(text===storedPrimary) reParsedPrimary+=1;
        return realParse(text,...rest);
    };
    let savedAt;
    try {
        savedAt=writeLocalSave("profile-a",{worldSeed:11,tick:240,entities:[]});
    } finally {
        JSON.parse=realParse;
    }
    assert.ok(savedAt);
    assert.equal(reParsedPrimary,0,"the save writer must not parse the previous realm on the ordinary path");
    const backup=realParse(values.get("kings-and-cards:save-backup:v"+SAVE_VERSION+":profile-a"));
    assert.equal(backup.snapshot.tick,120,"the recovery copy still holds the realm it replaced");
});

test("a second save preserves the previous valid realm as a recovery backup",()=>{
    const values=installStorage();
    writeLocalSave("profile-a",{worldSeed:11,tick:120,entities:[]});
    writeLocalSave("profile-a",{worldSeed:11,tick:240,entities:[]});
    const current=readLocalSave("profile-a");
    assert.equal(current.snapshot.tick,240);
    assert.equal(current.restoredFromBackup,undefined);
    assert.ok(values.has("kings-and-cards:save-backup:v"+SAVE_VERSION+":profile-a"));
});
test("a full quota evicts only the recovery backup instead of losing the new save",()=>{
    const values=installQuotaStorage(2000);
    const backup="kings-and-cards:save-backup:v"+SAVE_VERSION+":profile-a";
    writeLocalSave("profile-a",{worldSeed:11,tick:120,blob:"a".repeat(200)});
    writeLocalSave("profile-a",{worldSeed:11,tick:240,blob:"b".repeat(700)});
    assert.ok(values.has(backup),"the ordinary two-slot save still keeps a recovery copy");
    const savedAt=writeLocalSave("profile-a",{worldSeed:11,tick:360,blob:"c".repeat(1100)});
    assert.ok(savedAt);
    assert.equal(readLocalSave("profile-a").snapshot.tick,360);
    assert.equal(values.has(backup),false,"the oversized backup must be evicted, not the new save");
    assert.equal(JSON.parse(values.get("kings-and-cards:save:v"+SAVE_VERSION+":profile-a")).snapshot.tick,360);
});
test("a realm too large for two full copies still keeps a slim recovery backup",()=>{
    const values=installQuotaStorage(3000);
    const backup="kings-and-cards:save-backup:v"+SAVE_VERSION+":profile-a";
    writeLocalSave("profile-a",{worldSeed:11,tick:120,blob:"a",eventTimeline:{events:[{text:"x".repeat(2000)}]}});
    writeLocalSave("profile-a",{worldSeed:11,tick:240,blob:"b",eventTimeline:{events:[{text:"y".repeat(2000)}]}});
    assert.ok(values.has(backup),"the full second copy cannot fit here, so a slim copy must take its place");
    const stored=JSON.parse(values.get(backup));
    assert.equal(stored.snapshot.tick,120,"the slim copy must still hold the previous realm");
    assert.equal(stored.snapshot.eventTimeline,null,"the event log is the field that is left out");
    assert.equal(readLocalSave("profile-a").snapshot.tick,240);
});
test("a cut-off primary save never overwrites the last valid backup",()=>{
    // A write that stops in the middle leaves text that still opens with the
    // version field, so a prefix test alone would copy it into the recovery slot
    // and lose the last good realm. The new save must leave that backup alone.
    const values=installStorage();
    const primaryKey="kings-and-cards:save:v"+SAVE_VERSION+":profile-a";
    const backupKey="kings-and-cards:save-backup:v"+SAVE_VERSION+":profile-a";
    writeLocalSave("profile-a",{worldSeed:11,tick:120,entities:[]});
    writeLocalSave("profile-a",{worldSeed:11,tick:240,entities:[]});
    const goodBackup=JSON.parse(values.get(backupKey));
    values.set(primaryKey,values.get(primaryKey).slice(0,-10));
    writeLocalSave("profile-a",{worldSeed:11,tick:360,entities:[]});
    assert.equal(JSON.parse(values.get(backupKey)).snapshot.tick,goodBackup.snapshot.tick,
        "the cut-off primary must not replace the recovery copy");
    assert.equal(goodBackup.snapshot.tick,120);
    assert.equal(readLocalSave("profile-a").snapshot.tick,360);
});

test("a corrupted primary save falls back to the last valid backup",()=>{
    const values=installStorage();
    writeLocalSave("profile-a",{worldSeed:11,tick:120,entities:[]});
    writeLocalSave("profile-a",{worldSeed:11,tick:240,entities:[]});
    values.set("kings-and-cards:save:v"+SAVE_VERSION+":profile-a","{truncated-json");
    const recovered=readLocalSave("profile-a");
    assert.equal(recovered.snapshot.tick,120);
    assert.equal(recovered.restoredFromBackup,true);
});
test("invalid snapshot payloads are rejected before replacing a save",()=>{
    installStorage();
    writeLocalSave("profile-a",{worldSeed:11,tick:120,entities:[]});
    assert.throws(()=>writeLocalSave("profile-a",null),TypeError);
    assert.equal(readLocalSave("profile-a").snapshot.tick,120);
});

test("a version 1 envelope is migrated on read and can be saved again",()=>{
    const values=installStorage();
    values.set("kings-and-cards:save:v1:legacy",legacyEnvelope("legacy",{worldSeed:7,tick:99,entities:[]},1));
    const migrated=readLocalSave("legacy");
    assert.equal(migrated.version,SAVE_VERSION);
    assert.equal(migrated.migratedFrom,1);
    assert.equal(migrated.snapshot.tick,99);
    writeLocalSave("legacy",{worldSeed:7,tick:120,entities:[]});
    const current=readLocalSave("legacy");
    assert.equal(current.snapshot.tick,120);
    assert.equal(current.migratedFrom,null);
    // The migrated legacy realm survives as the recovery backup.
    assert.equal(JSON.parse(values.get("kings-and-cards:save-backup:v"+SAVE_VERSION+":legacy")).snapshot.tick,99);
});

test("an envelope without a version field is treated as the oldest format",()=>{
    const values=installStorage();
    values.set("kings-and-cards:save:v1:old",JSON.stringify({profileId:"old",savedAt:"2024-05-05T00:00:00.000Z",snapshot:{worldSeed:3,tick:8,entities:[]}}));
    const migrated=readLocalSave("old");
    assert.equal(migrated.version,SAVE_VERSION);
    assert.equal(migrated.migratedFrom,0);
    assert.equal(migrated.snapshot.worldSeed,3);
    assert.equal(migrateSaveEnvelope({version:0,profileId:"old",snapshot:{}}, "old").migratedFrom,0);
});

test("a save envelope from a newer build is never loaded",()=>{
    const values=installStorage();
    values.set("kings-and-cards:save:v1:future",legacyEnvelope("future",{worldSeed:9,tick:3,entities:[]},99));
    assert.equal(readLocalSave("future"),null);
    assert.equal(migrateSaveEnvelope({version:99,profileId:"future",snapshot:{}},"future"),null);
});

test("a legacy envelope belonging to another profile is ignored",()=>{
    const values=installStorage();
    values.set("kings-and-cards:save:v1:owner",legacyEnvelope("someone-else",{worldSeed:5,tick:1,entities:[]},1));
    assert.equal(readLocalSave("owner"),null);
});

test("a full device reports a plain message instead of the browser quota text",()=>{
    installQuotaStorage(600);
    assert.throws(
        ()=>writeLocalSave("profile-a",{worldSeed:11,tick:120,blob:"x".repeat(4000)}),
        error=>{
            assert.equal(error.name,"SaveQuotaError");
            assert.match(error.message,/out of space for saves/);
            assert.match(error.message,/free some browser space for this site/);
            assert.doesNotMatch(error.message,/quota exceeded/i);
            return true;
        }
    );
});

test("an unset motion preference follows the system and a set one overrides it", () => {
    const stored = normalizeSettings({ musicEnabled: true });
    assert.equal(stored.reduceMotion, false, "no system preference under the test runner means motion stays on");
    assert.equal(normalizeSettings({ reduceMotion: false }).reduceMotion, false, "an explicit choice of motion stays on");
    assert.equal(normalizeSettings({}).reduceMotion, false);
    globalThis.matchMedia = query => ({ matches: query === "(prefers-reduced-motion: reduce)" });
    try {
        assert.equal(normalizeSettings({}).reduceMotion, true, "an unset choice takes the system preference");
        assert.equal(normalizeSettings({ reduceMotion: false }).reduceMotion, false, "an explicit choice still wins");
    } finally {
        delete globalThis.matchMedia;
    }
});

test("a full origin drops the recovery copies of realms that are not being played",()=>{
    const values=installQuotaStorage(1700);
    // Two realms, as a player who founded a second one has. Each keeps a save
    // and a recovery backup, which together fill the origin.
    writeLocalSave("profile-a",{worldSeed:11,tick:120,blob:"a".repeat(300)});
    writeLocalSave("profile-a",{worldSeed:11,tick:240,blob:"b".repeat(300)});
    writeLocalSave("profile-b",{worldSeed:12,tick:60,blob:"c".repeat(300)});
    const foreignSave="kings-and-cards:save:v"+SAVE_VERSION+":profile-a";
    const foreignBackup="kings-and-cards:save-backup:v"+SAVE_VERSION+":profile-a";
    assert.ok(values.has(foreignBackup),"the other realm starts with its own recovery copy");
    // Growing the realm being played no longer fits next to the other realm's
    // recovery copy, but it must still save.
    const savedAt=writeLocalSave("profile-b",{worldSeed:12,tick:180,blob:"d".repeat(900)});
    assert.ok(savedAt);
    assert.equal(readLocalSave("profile-b").snapshot.tick,180);
    assert.equal(values.has(foreignBackup),false,"only the idle realm's recovery copy is dropped");
    assert.ok(values.has(foreignSave),"the idle realm's own save is never touched");
    assert.equal(readLocalSave("profile-a").snapshot.tick,240);
});

test("deleting an old realm frees that realm only and leaves the others readable",()=>{
    const values=installStorage();
    writeLocalSave("profile-a",{worldSeed:11,tick:120,blob:"a".repeat(400)});
    writeLocalSave("profile-a",{worldSeed:11,tick:240,blob:"b".repeat(400)});
    writeLocalSave("profile-b",{worldSeed:12,tick:60,blob:"c".repeat(400)});
    const oldSave="kings-and-cards:save:v"+SAVE_VERSION+":profile-a";
    const oldBackup="kings-and-cards:save-backup:v"+SAVE_VERSION+":profile-a";
    assert.ok(values.has(oldSave)&&values.has(oldBackup),"the old realm has a save and a recovery copy");
    const removed=deleteLocalSave("profile-a");
    assert.equal(removed.length,2);
    assert.equal(values.has(oldSave),false);
    assert.equal(values.has(oldBackup),false);
    assert.equal(readLocalSave("profile-a"),null,"the deleted realm is gone");
    assert.ok(readLocalSave("profile-b"),"the other realm is untouched");
    assert.equal(readLocalSave("profile-b").snapshot.tick,60);
    const usage=localSaveUsage();
    assert.equal(usage.realms.length,1,"only one realm still uses storage");
    assert.equal(usage.realms[0].profileId,"profile-b");
});

test("the quota message and the usage report both name the delete path",()=>{
    const values=installQuotaStorage(1200);
    writeLocalSave("profile-a",{worldSeed:11,tick:120,blob:"a".repeat(300)});
    let failure=null;
    try{
        writeLocalSave("profile-b",{worldSeed:12,tick:60,blob:"c".repeat(2000)});
    }catch(error){
        failure=error;
    }
    assert.ok(failure,"a save that cannot fit throws instead of pretending to succeed");
    assert.match(failure.message,/Delete an old realm in LOAD/,"the message tells the player where the room comes from");
    const usage=localSaveUsage();
    assert.ok(usage.chars>=300,"usage counts the realm saves in this browser");
    assert.equal(usage.realms.length,1);
    deleteLocalSave(usage.realms[0].profileId);
    assert.ok(values.size>=0);
    const savedAt=writeLocalSave("profile-b",{worldSeed:12,tick:60,blob:"c".repeat(200)});
    assert.ok(savedAt,"after deleting the old realm the new one saves");
    assert.equal(readLocalSave("profile-b").snapshot.tick,60);
});

test("save info names the realm and its year so the archive can tell two realms apart",()=>{
  installStorage();
  const profile=createLocalProfile("Keeper");
  writeLocalSave(profile.id,{kingdomName:"Testfold",year:9,tick:12});
  const info=getLocalSaveInfo(profile.id);
  assert.equal(info.realm,"Testfold");
  assert.equal(info.year,9);
  writeLocalSave(profile.id,{kingdomName:"",year:0});
  const unnamed=getLocalSaveInfo(profile.id);
  assert.equal(unnamed.realm,"","an old save without a realm name reports an empty label, never undefined");
  assert.equal(unnamed.year,0);
});
