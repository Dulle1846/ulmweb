import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {MANAGEMENT_TABS} from "../../js/presentation/management-tabs.js";

const root=new URL("../../",import.meta.url);
const [html,css,cardCss,ui,management,populationPanel,dossier,main,saveRuntime,saveValidation,economy,economyCycle,renderer,hud,gameCss,inputJs,componentsCss]=await Promise.all([
  readFile(new URL("index.html",root),"utf8"),
  readFile(new URL("css/ui-design-system.css",root),"utf8"),
  readFile(new URL("css/medieval.css",root),"utf8"),
  readFile(new URL("js/presentation/rendering/ui.js",root),"utf8"),
  readFile(new URL("js/presentation/management-ui.js",root),"utf8"),
  readFile(new URL("js/presentation/population-panel.js",root),"utf8"),
  readFile(new URL("js/presentation/character-dossier.js",root),"utf8"),
  readFile(new URL("js/app/main.js",root),"utf8"),
  readFile(new URL("js/core/save-runtime.js",root),"utf8"),
  readFile(new URL("js/core/save-validation.js",root),"utf8"),
  readFile(new URL("js/systems/economy.js",root),"utf8"),
  readFile(new URL("js/systems/economy-cycle.js",root),"utf8"),
  readFile(new URL("js/presentation/rendering/renderer.js",root),"utf8"),
  readFile(new URL("css/hud-v3.css",root),"utf8"),
  readFile(new URL("css/game.css",root),"utf8"),
  readFile(new URL("js/presentation/input.js",root),"utf8"),
  readFile(new URL("css/ui-components.css",root),"utf8")
]);
const tabIds=new Set(MANAGEMENT_TABS.map(tab=>tab.id));

test("management deck is rendered from the exported tab contract",()=>{
  assert.equal(tabIds.size,MANAGEMENT_TABS.length,"management tab ids must be unique");
  for(const tab of MANAGEMENT_TABS)assert.ok(tab.label&&tab.icon,"every management tab needs a label and an emblem");
  assert.ok(management.includes("renderManagementTabs"),"the deck must be rendered by management-ui");
  assert.ok(!html.includes('data-command-tab="'),"index.html must not keep a second copy of the tab deck");
});

test("master UI stylesheet is loaded after the legacy visual layers",()=>{
  const legacy=html.indexOf('href="css/comic-strategy.css"');
  const design=html.indexOf('href="css/ui-design-system.css"');
  assert.ok(legacy>=0&&design>legacy,"design-system overrides must load after legacy styles");
});

test("the smallest icon controls meet the WCAG 2.2 AA target size",()=>{
  assert.ok(css.includes("#help-btn{min-width:28px;min-height:28px}"));
  assert.ok(css.includes("#skip-card-btn{min-height:28px}"));
});

test("the approved royal palette is represented by central design tokens",()=>{
  for(const token of [
    "--color-royal-dark:#24221f",
    "--color-dark-wood:#403326",
    "--color-parchment:#d8c6a0",
    "--color-light-parchment:#efe3c8",
    "--color-antique-gold:#b99a59",
    "--color-bronze:#80633f",
    "--color-royal-red:#762f35",
    "--color-deep-blue:#344b65"
  ])assert.ok(css.includes(token),"missing design token "+token);
});

test("every visible royal navigation action has a real handler",()=>{
  const targets=[...html.matchAll(/data-kac-panel="([^"]+)"/g)].map(match=>match[1]);
  assert.ok(targets.length>=10,"expected the administration rail and resource shortcuts");
  const supported=new Set(["kingdom","government","people","dynasty","chronicle","politics","diplomacy","economy","resources","buildings","city","cards","creatures","build","settings"]);
  for(const target of targets)assert.ok(supported.has(target),"unwired navigation target: "+target);
  for(const target of supported)assert.ok(html.includes('data-kac-panel="'+target+'"'),"missing visible navigation target: "+target);
  assert.ok(management.includes('addEventListener("click"'),"navigation must use real click handlers");
  assert.ok(management.includes('activePanel=target'),"management navigation must select the requested panel");
});

test("resource and population mirrors are synchronized from live simulation state",()=>{
  for(const key of ["wood","stone","gold","food"])assert.ok(html.includes('data-resource-value="'+key+'"'));
  assert.ok(ui.includes('querySelectorAll("[data-resource-value]")'));
  assert.ok(ui.includes('querySelectorAll("[data-population]")'));
});

test("pre-campaign UI does not present placeholder stores as live values",()=>{
  for(const key of ["wood","stone","gold","food"])assert.ok(html.includes('data-resource-value="'+key+'">—'));
  assert.ok(html.includes("data-population>—"));
  assert.ok(management.includes("if(!state.hasStarted)"),"kingdom overview must distinguish an unfounded realm from a running campaign");
});


test("contextual action dock exposes only wired, existing game actions",()=>{
  for(const action of ["people","dynasty","cards","events","save"]){
    assert.ok(html.includes('data-kac-dock-action="'+action+'"'),"missing dock action "+action);
  }
  assert.ok(management.includes('action==="people"'));
  assert.ok(management.includes('action==="dynasty"'));
  assert.ok(management.includes('action==="cards"'));
  assert.ok(management.includes('action==="events"'));
  assert.ok(management.includes('action==="save"'));
});

test("dynasty view follows explicit kinship links and limits rendered depth",()=>{
  assert.ok(management.includes('import { getFamilySnapshot } from "../systems/families.js"'));
  assert.ok(management.includes("getFamilySnapshot(id)"),"tree must read the authoritative kinship graph");
  assert.ok(management.includes("depth<4"),"tree must cap depth to avoid unbounded DOM growth");
  assert.ok(management.includes('data-open-person="'),"family cards must expose a person id for dossier navigation");
  assert.ok(management.includes('window.dispatchEvent(new CustomEvent("kac:open-person"'));
  assert.ok(dossier.includes('window.addEventListener("kac:open-person"'));
});

test("save status reflects actual save/load outcomes, not an autosave promise",()=>{
  assert.ok(html.includes('id="save-status"'));
  assert.ok(main.includes('setSaveStatus("LAST SAVED'));
  assert.ok(main.includes('setSaveStatus("SAVE FAILED'));
  assert.ok(main.includes('setSaveStatus("LOADED'));
  assert.ok(main.includes('setSaveStatus("FOUNDING REALM SAVED'));
  assert.ok(main.includes("persistFoundingRealm()"),"a founded realm must be resumable without a Save click");
  assert.ok(!html.toLowerCase().includes("autosave"));
});


test("economy panel distinguishes stock, current-tick flow and the actual latest ledger",()=>{
  assert.ok(management.includes("state.incomeThisTick"));
  assert.ok(management.includes("state.economy?.lastLedger"));
  assert.ok(management.includes("daysElapsed"));
  assert.ok(management.includes("latest completed ledger"));
  assert.ok(management.includes("historical time series"));
  assert.ok(management.includes("No forecasts are inferred"));
  assert.ok(management.includes("state.economy?.history"));
  assert.ok(management.includes("treasuryCharts(history)"));
  assert.ok(economy.includes("ECONOMY_HISTORY_LIMIT"));
  assert.ok(economy.includes("totals.history.push"));
  assert.ok(economy.includes("netGold: Number(ledger.netGold)"));
});

test("the sovereign banner exposes identity, treasury trend and a live warning inbox",()=>{
  assert.ok(html.includes('id="ruler-dossier-btn"'));
  assert.ok(html.includes('id="ruler-portrait-use"'));
  assert.ok(html.includes('id="ruler-name"'));
  assert.ok(html.includes('id="treasury-trend"'));
  assert.ok(html.includes('id="warning-inbox-btn"'));
  assert.ok(html.includes('id="warning-count"'));
  assert.ok(ui.includes("getRoyalHouse"));
  assert.ok(ui.includes("renderTopStatus"));
  assert.ok(ui.includes("state.economy?.history"));
  assert.ok(ui.includes("warning-count"));
  assert.ok(ui.includes("getRealmWarningSnapshot"));
  assert.ok(ui.includes("data-kac-build-category"));
  assert.ok(dossier.includes("ruler-dossier-btn"));
  assert.ok(hud.includes(".ruler-status"));
  assert.ok(hud.includes(".warning-inbox"));
});

test("resource details expose real stocks, flows, related buildings and bounded history",()=>{
  assert.ok(html.includes('data-kac-panel="resources"'));
  assert.ok(tabIds.has("resources"));
  assert.ok(html.includes('id="map-layer-select"'));
  assert.ok(management.includes("function resources()"));
  assert.ok(management.includes("function resourceCard("));
  assert.ok(management.includes("RESOURCE_ORDER"));
  assert.ok(management.includes("state.economy?.history"));
  assert.ok(management.includes("At least two completed settlements"));
  assert.ok(management.includes("Latest settlement:"));
  assert.ok(hud.includes(".resource-detail-grid"));
  assert.ok(hud.includes(".goods-detail-grid"));
  assert.ok(hud.includes(".goods-shortage-board"));
  assert.ok(hud.includes(".command-trend"));
  assert.ok(management.includes("function goodsOverviewPanel("));
  assert.ok(management.includes("getPhysicalStockMap()"));
  assert.ok(management.includes("getGoodsAudit()"));
});

test("the item lexicon exposes base definitions and player-made records",()=>{
  assert.ok(tabIds.has("items"));
  assert.ok(management.includes("renderItemLexicon"));
  assert.ok(management.includes('if(activePanel==="items"&&!itemsStaged){')
    && management.includes("renderItemLexicon(panel)"), "the lexicon keeps its dedicated renderer on the plain path");
  assert.ok(gameCss.includes(".item-lexicon"));
  assert.ok(gameCss.includes(".item-lexicon__total{") && gameCss.includes("color:#3a2b1d"), "lexicon headings must use the dark parchment palette");
  assert.ok(gameCss.includes(".item-lexicon__search input{") && gameCss.includes("color:#33261a"), "lexicon search text must remain legible");
});

test("diplomacy exposes persistent neighbours, treaties and trade consequences",()=>{
  assert.ok(tabIds.has("diplomacy"));
  assert.ok(html.includes('data-kac-panel="diplomacy"'));
  assert.ok(management.includes("function diplomacy(collect=null)")
    && management.includes("function diplomacyParts()"), "diplomacy keeps its data reader and gains bounded part producers");
  assert.ok(management.includes("data-diplomacy-realm"));
  assert.ok(management.includes('data-command="diplomacy-gift"'));
  assert.ok(management.includes('data-command="diplomacy-pact"'));
  assert.ok(management.includes('data-command="diplomacy-alliance"'));
  assert.ok(management.includes('data-command="diplomacy-war"'));
  assert.ok(management.includes('data-command="diplomacy-peace"'));
  assert.ok(management.includes('data-command="diplomacy-guarantee"'));
  assert.ok(management.includes('data-command="diplomacy-withdraw"'));
  assert.ok(management.includes('data-command="diplomacy-honor"'));
  assert.ok(management.includes('data-command="diplomacy-refuse"'));
  assert.ok(management.includes("GUARANTEE STANDING"));
  for(const command of ["diplomacy-mission-send","diplomacy-mission-negotiate","diplomacy-mission-report","diplomacy-mission-ratify"]) {
    assert.ok(management.includes('data-command="'+command+'"'),"envoy mission command is missing: "+command);
  }
  assert.ok(management.includes("data-diplomacy-mission"));
  assert.ok(management.includes('id="mission-goal-'));
  assert.ok(management.includes("ENVOY MISSIONS · "));
  assert.ok(management.includes("Send → Negotiate → Report → Ratify"));
  const compactSaveRuntime = saveRuntime.replace(/\s+/g, "");
  assert.ok(saveRuntime.includes("normalizeDiplomacySnapshot(snapshot.diplomacy)"));
  assert.ok(compactSaveRuntime.includes("diplomacy:JSON.parse(JSON.stringify(state.diplomacy"));
});

test("royal education exposes the visible Tutor, enrolment and audience commands",()=>{
  assert.ok(tabIds.has("decisions"));
  assert.ok(management.includes("function royalEducationPanel()"));
  assert.ok(management.includes("ROYAL EDUCATION · TUTOR & TUTELAGE"));
  assert.ok(management.includes("AUTHORED CURRICULA"));
  assert.ok(management.includes("data-education-student="));
  assert.ok(management.includes('id="royal-tutor-select"'));
  assert.ok(management.includes('id="royal-curriculum-'));
  for(const command of ["royal-education-tutor","royal-education-enroll","royal-education-audience","royal-education-dismiss"]) {
    assert.ok(management.includes('data-command="'+command+'"'),"royal education command is missing: "+command);
  }
  assert.ok(saveRuntime.includes("royal: JSON.parse(JSON.stringify(state.royal || {}))"));
  assert.ok(saveValidation.includes("INVALID_ROYAL_EDUCATION"));
});

test("the population panel explains a stalled growth gate and its recovery hint",()=>{
  assert.ok(populationPanel.includes("population-growth-gate"));
  assert.ok(populationPanel.includes("GROWTH GATE · BLOCKED"));
  assert.ok(populationPanel.includes("Local safety is too low"));
  assert.ok(populationPanel.includes("Build a watchtower covering occupied homes."));
  assert.ok(populationPanel.includes("getPopulationGrowthGate"));
  assert.ok(populationPanel.includes("getPopulationGrowthAllowance"));
  assert.ok(populationPanel.includes('data-command="crown-relief"'));
  assert.ok(management.includes("applyCrownRelief"));
});

test("the start screen exposes local data packs through the existing scenario and world-map consumers",()=>{
  for(const id of ["data-pack-forge","data-pack-file","data-pack-import","data-pack-status","data-pack-list"]){
    assert.ok(html.includes('id="'+id+'"'),"data-pack UI is missing "+id);
  }
  assert.ok(main.includes("installDataPack"),"the start screen must install validated data packs");
  assert.ok(main.includes("getDataPackScenarios"),"pack scenarios must flow into the existing scenario picker");
  assert.ok(main.includes("removeInstalledDataPack"),"installed packs must be removable from the start screen");
  assert.ok(main.includes("dataPackScenarios"),"pack scenarios must be a bounded picker source");
});

test("map layer selector and legend are wired to real geography overlays",()=>{
  assert.ok(html.includes('id="map-layer-select"'));
  assert.ok(html.includes('id="map-layer-legend"'));
  assert.ok(renderer.includes("drawMapLayer"));
  assert.ok(renderer.includes("getResourceNodeAt"));
  assert.ok(renderer.includes("state.mapLayer"));
  assert.ok(ui.includes("MAP_LAYER_LEGENDS"));
  assert.ok(ui.includes("setupMapViewControls"));
  assert.ok(hud.includes(".map-layer-legend"));
});

test("settings expose local save slots, import/export and version/credits metadata",()=>{
  assert.ok(html.includes('id="save-slot-list"'));
  assert.ok(html.includes('id="export-save-btn"'));
  assert.ok(html.includes('id="import-save-input"'));
  assert.ok(html.includes('id="save-archive-status"'));
  assert.ok(html.includes("KINGS &amp; CARDS · <b>v3.119.9</b>"));
  assert.ok(management.includes('data-command="crown-grain"'));
  assert.ok(management.includes('data-command="crown-water"'));
  assert.ok(management.includes('data-command="crown-housing"'));
  assert.ok(management.includes('data-command="crown-provision"'));
  assert.ok(management.includes("WAR GRANARY"));
  assert.ok(main.includes("function renderSaveSlots()"));
  assert.ok(main.includes("function exportRealm()"));
  assert.ok(main.includes("async function importRealm(file)"));
  assert.ok(html.includes('id="realm-transition"'),"loading a realm needs a transition gate");
  assert.ok(main.includes("async function loadSnapshotIntoGame"),"loading must be able to wait for the first raster");
  assert.ok(main.includes("await warmTerrainDetailForStart()"),"load must warm the terrain layer before showing it");
  assert.ok(main.includes("setRealmTransition(true)"),"load must hold the transition gate");
  assert.ok(main.includes("await loadSnapshotIntoGame"),"load callers must await the gated path");
  assert.ok(main.includes("function runExclusiveLoad"),"the load lock must have one owner");
  assert.ok((main.match(/runExclusiveLoad\(/g)||[]).length>=2,"the archive import and the load path must share the exclusive load helper");
  assert.ok((main.match(/loadInFlight/g)||[]).length>=4,"the exclusive load helper must hold and release the in-flight lock");
  assert.ok(inputJs.includes('querySelectorAll(".screen-overlay")'),"overlays must be read by their visible class");
  assert.ok(inputJs.includes("function realmGateOpen()"),"one predicate must own the realm gate visibility rule");
  assert.ok((inputJs.match(/realmGateOpen\(\)/g)||[]).length>=3,"every keyboard guard must use the shared gate predicate");
  assert.ok(inputJs.includes('getElementById("realm-transition")?.hidden===false'),"the realm gate is hidden by its hidden attribute, not the class");
  assert.ok(inputJs.includes("stopImmediatePropagation"),"the realm gate must block document-level shortcuts while visible");
  assert.ok(main.includes("restoreEconomyCycleState"));
  assert.ok(economyCycle.includes("ECONOMY_HISTORY_LIMIT"));
  assert.ok(hud.includes(".save-slot"));
  for(const label of ["Original soundtrack enabled","Music volume","Show resource change badges","Reduce interface motion"]){
    assert.ok(html.includes('aria-label="'+label+'"'),"settings control needs an accessible name: "+label);
  }
});

test("advertised keyboard shortcuts match the wired commands",()=>{
  const shortcutStart=html.indexOf('<div class="shortcut-list">');
  const shortcutEnd=html.indexOf('<div class="profile-note">',shortcutStart);
  assert.ok(shortcutStart>=0&&shortcutEnd>shortcutStart);
  const shortcuts=html.slice(shortcutStart,shortcutEnd);
  assert.ok(!shortcuts.includes("<kbd>SPACE</kbd>"),"Space places a card, it must not be advertised as pause");
  for(const binding of ["<kbd>P</kbd>","<kbd>ENTER / SPACE</kbd>","<kbd>1–4</kbd>","<kbd>+ / −</kbd>","<kbd>W A S D / ARROWS</kbd>","<kbd>CTRL+S / CTRL+O</kbd>","<kbd>? / ESC</kbd>","<kbd>TAB / ← →</kbd>"]){
    assert.ok(shortcuts.includes(binding),"shortcut list is missing "+binding);
  }
});

test("settings expose a live device benchmark with visible results and safe restoration",()=>{
  for(const id of ["run-performance-benchmark","performance-benchmark-status","performance-benchmark-progress","performance-benchmark-results","performance-benchmark-body","performance-benchmark-live","performance-benchmark-live-status","performance-benchmark-live-progress","performance-benchmark-cancel"]){
    assert.ok(html.includes('id="'+id+'"'),"benchmark UI is missing "+id);
  }
  assert.ok(html.includes('aria-label="Benchmark progress"'));
  assert.ok(html.includes('id="settings-modal" class="screen-overlay hidden"'));
  assert.ok(main.includes("async function runPerformanceBenchmark()"));
  assert.ok(main.includes("summarizeBenchmarkSamples"));
  assert.ok(main.includes("Object.assign(settings,originalSettings)"),"benchmark must restore the player's settings");
  assert.ok(main.includes("BENCHMARK_MIN_FRAMES"));
  assert.ok(main.includes("setBenchmarkLiveVisible(true)"));
  assert.ok(main.includes("setBenchmarkLiveVisible(false)"));
  assert.ok(html.includes('id="performance-benchmark-status" class="performance-benchmark__status" role="status" aria-live="polite">Start or load a realm first.'),"disabled benchmark must not claim it found a realm");
  assert.ok(main.includes("function benchmarkUnavailableMessage()"));
  assert.ok(main.includes('"Start or load a realm first."'));
  assert.ok(main.includes('"Renderer unavailable after an internal error."'));
  assert.ok(main.includes('"Live scene ready · measure your device below."'),"a live realm must replace the stale blocked hint");
  assert.ok(main.includes("benchmarkSettingsWasOpen"));
  assert.ok(main.includes("benchmarkSettingsDismissed"));
  assert.ok(main.includes('addEventListener("kac:settings-dismissed"'));
  assert.ok(hud.includes(".performance-benchmark__table"));
  assert.ok(hud.includes(".benchmark-live__panel"));
});

test("realm issue presentation exposes real participants and the chronicle record",()=>{
  assert.ok(html.includes('id="realm-event-participants"'));
  assert.ok(html.includes('id="realm-event-chronicle"'));
  assert.ok(ui.includes("issue.family"));
  assert.ok(ui.includes("data-event-person"));
  assert.ok(main.includes("realm-event-participants"));
  assert.ok(main.includes("realm-event-chronicle"));
  assert.ok(hud.includes(".event-participants"));
});

test("building register uses live entities, staffing, footprint and site data without inventing output",()=>{
  assert.ok(html.includes('data-kac-panel="buildings"'));
  assert.ok(tabIds.has("buildings"));
  assert.ok(management.includes('state.entities.filter(entity=>!entity.dead&&entity.isBuilding())'));
  assert.ok(management.includes("getBuildingEfficiency(building,workforce)"));
  assert.ok(management.includes("BUILDING_SIZE[building.type]"));
  assert.ok(management.includes("getResourceNodeAt(building.x,building.y)"));
  assert.ok(management.includes("constructionSnapshot(building)"));
  assert.ok(management.includes("getInventorySummary(building)"));
  assert.ok(management.includes("Local store"));
  assert.ok(management.includes("getBuildingLogisticsStatus(building)"));
  assert.ok(management.includes('id="building-search"'));
});


test("kingdom overview reports the real seat network without inventing a capital",()=>{
  assert.ok(management.includes("getSettlementSeats()"));
  assert.ok(management.includes("SETTLEMENT_SEAT_LIMIT"));
  assert.ok(management.includes("SETTLEMENT_TERRITORY_RADIUS"));
  assert.ok(management.includes("firstSeat.foundedYear"));
  assert.ok(management.includes("SEAT NETWORK"));
  assert.ok(management.includes("No separate capital field is recorded"));
  assert.ok(!management.includes("Territory and capital are not displayed"));
});

test("creature dossiers use actual living and memorial records",()=>{
  assert.ok(management.includes("getCreatureSnapshot()"));
  assert.ok(management.includes("d.memories"));
  assert.ok(management.includes("d.abilities"));
  assert.ok(management.includes("d.goals"));
  assert.ok(management.includes("c.archive"));
  assert.ok(management.includes('assets/dragon-companion.svg'));
  assert.ok(management.includes("CREATURE MEMORIALS"));
});

test("chronicle inbox uses stored event log data and opens the existing active issue",()=>{
  assert.ok(html.includes('data-kac-panel="chronicle"'));
  assert.ok(tabIds.has("chronicle"));
  assert.ok(tabIds.has("atelier"));
  assert.ok(management.includes("state.eventLog"));
  assert.ok(management.includes("entry.tick"));
  assert.ok(management.includes("entry.kind"));
  assert.ok(management.includes('id="chronicle-search"'));
  assert.ok(management.includes('id="chronicle-kind-filter"'));
  assert.ok(management.includes('data-command="show-active-event"'));
  assert.ok(management.includes("renderUI()"));
  assert.ok(management.includes("does not claim unread tracking"));
  assert.ok(!main.includes("command-chronicles-btn"),"obsolete chronicle-to-people shortcut must be removed");
});


test("active realm issues can be dismissed without resolving and reopened from the chronicle",()=>{
  assert.ok(html.includes('id="realm-event-dismiss"'));
  assert.ok(html.includes('aria-labelledby="realm-event-title"'));
  assert.ok(html.includes('aria-describedby="realm-event-description"'));
  assert.ok(main.includes('state.activeEvent.dismissed=true'));
  assert.ok(ui.includes("if(issue.dismissed)"));
  assert.ok(management.includes("state.activeEvent.dismissed=false"));
  assert.ok(management.includes('data-command="show-active-event"'));
  // The simulation can clear activeEvent between the last render and the
  // click. The hide must not sit inside the activeEvent guard, or a stale
  // blocking modal stays over the realm.
  const dismissStart=main.indexOf('document.getElementById("realm-event-dismiss")');
  const dismissEnd=main.indexOf('setupBuildUI();',dismissStart);
  const dismissHandler=main.slice(dismissStart,dismissEnd);
  assert.ok(dismissHandler.includes('if(state.activeEvent)state.activeEvent.dismissed=true;'));
  assert.ok(!dismissHandler.includes('if(state.activeEvent){'));
  assert.ok(dismissHandler.includes('classList.add("hidden")'));
});


test("original royal portrait sprite is wired into roster, dossiers and dynasty cards",async()=>{
  const portraits=await readFile(new URL("assets/royal-portraits.svg",root),"utf8");
  for(const id of ["portrait-king","portrait-queen","portrait-nobleman","portrait-noblewoman","portrait-scholar","portrait-knight","portrait-villager"]){
    assert.ok(portraits.includes('id="'+id+'"'),"missing original portrait symbol "+id);
  }
  assert.ok(dossier.includes("portraitSymbol(entity)"));
  assert.ok(dossier.includes("assets/royal-portraits.svg#"));
  assert.ok(dossier.includes("person-list-portrait"));
  assert.ok(dossier.includes("dossier-portrait"));
  assert.ok(management.includes("assets/royal-portraits.svg#"));
  assert.ok(management.includes("dynasty-person-portrait"));
});

test("character relationship links navigate to real dossiers and dynasty uses verified collateral kin",()=>{
  assert.ok(dossier.includes("dossier-related-person"));
  assert.ok(dossier.includes('getElementById("person-dossier")?.addEventListener("click"'));
  assert.ok(dossier.includes('data-dossier-action="locate"'));
  assert.ok(dossier.includes('data-dossier-action="dynasty"'));
  assert.ok(main.includes('window.addEventListener("kac:focus-map"'));
  assert.ok(hud.includes(".dossier-actions"));
  assert.ok(management.includes("rootFamily.parents"));
  assert.ok(management.includes("rootFamily.siblings"));
  assert.ok(management.includes("getFamilySnapshot(auntId)?.children"));
  assert.ok(management.includes("No cousin links can be verified"));
});

test("building register uses existing illustrated building sprites",()=>{
  assert.ok(management.includes("buildingSprite(building.type)"));
  assert.ok(management.includes("assets/royal-building-atlas.svg#"));
  assert.ok(css.includes(".building-record-art"));
});

test("original royal building atlas covers every building type with dedicated art",async()=>{
  const atlas=await readFile(new URL("assets/royal-building-atlas.svg",root),"utf8");
  for(const id of ["keep","cottage","farm","lumber-yard","quarry","watchtower","wall","tavern","temple","barracks","windmill","stable","wonder","goldmine","storehouse"]){
    assert.ok(atlas.includes('id="'+id+'"'),"missing dedicated building illustration "+id);
  }
  assert.ok(management.includes("assets/royal-building-atlas.svg#"));
  assert.ok(management.includes('[TYPE.KEEP]:"keep"'));
  assert.ok(management.includes('[TYPE.WONDER]:"wonder"'));
});

test("main menu uses the original muted royal title illustration",async()=>{
  const art=await readFile(new URL("assets/royal-title-illustration.svg",root),"utf8");
  assert.ok(art.includes("The Crownlands at dusk"));
  assert.ok(html.includes('src="assets/royal-title-illustration.svg"'));
  assert.ok(!html.includes('src="assets/kingdom-illustration.svg"'));
  assert.ok(css.includes(".start-hero-art{display:block"));
});

test("card hand uses the original royal illustration atlas without emoji duplication",async()=>{
 const atlas=await readFile(new URL("assets/royal-card-atlas.svg",root),"utf8");
 for(const id of ["card-settlement","card-agriculture","card-industry","card-defense","card-military","card-nature","card-people","card-court","card-travel","card-magic","card-event","card-law","card-maritime","card-knowledge","card-faith","card-diplomacy","card-culture","card-monster","card-relic","card-weather","card-cuisine","card-communication","card-architecture","card-craft","card-husbandry","card-trade","card-engineering","card-medicine","card-mysteries"]){
  assert.ok(atlas.includes('id="'+id+'"'),"missing card illustration "+id);
 }
 assert.ok(ui.includes("assets/royal-card-atlas.svg#"));
 assert.ok(!ui.includes("esc(card.icon)"));
});

test("card frames use the restrained royal frame asset and rarity treatments",async()=>{
 const frame=await readFile(new URL("assets/royal-card-frame.svg",root),"utf8");
 assert.ok(frame.includes('viewBox="0 0 132 176"'));
 assert.ok(cardCss.includes("royal-card-frame.svg"));
 assert.ok(cardCss.includes(".rarity-legendary"));
});

test("dragon dossiers use original art for every persisted life stage",async()=>{
 const atlas=await readFile(new URL("assets/royal-dragon-atlas.svg",root),"utf8");
 for(const stage of ["hatchling","juvenile","adult","elder","ancient"])assert.ok(atlas.includes('id="dragon-'+stage+'"'));
 assert.ok(management.includes("assets/royal-dragon-atlas.svg#"));
 assert.ok(management.includes('dragonPortraitSymbol(d.lifeStage)'));
 assert.ok(management.includes("data-life-stage="));
});

test("reusable royal control primitives define variants, states, panels and tooltips",async()=>{
 const components=await readFile(new URL("css/ui-components.css",root),"utf8");
 for(const token of [".ui-button{",".ui-button--primary",".ui-button--secondary",".ui-button--tab",".ui-button--icon",":disabled",".ui-button:focus-visible",".ui-button[aria-pressed=",".ui-panel{",".ui-panel__header","[data-ui-tooltip]::after","prefers-reduced-motion"]){
  assert.ok(components.includes(token),"missing reusable UI primitive "+token);
 }
 assert.ok(html.includes('href="css/ui-components.css"'));
 assert.ok(html.includes('class="ui-button ui-button--primary primary-button"'));
 assert.ok(html.includes('class="ui-panel ui-window ui-window--large modal-panel command-panel"'));
 assert.ok(html.includes('data-ui-tooltip="Open character dossiers"'));
});

test("all principal overlays use the shared window sizing and scroll primitives",async()=>{
 const windowCss=await readFile(new URL("css/ui-components.css",root),"utf8");
 for(const size of ["ui-window--small","ui-window--medium","ui-window--large","ui-window--founding"])assert.ok(windowCss.includes("."+size));
 for(const part of [".ui-window{",".ui-window__header{",".ui-window__body{",".ui-window__footer{","@media(max-height:700px)"])assert.ok(windowCss.includes(part));
 for(const id of ["settings-panel","people-panel","command-panel","build-panel","event-panel"]){
  assert.ok(html.includes("ui-window "+(id==="settings-panel"?"ui-window--small":id==="build-panel"||id==="event-panel"?"ui-window--medium":"ui-window--large"))||html.includes("ui-window ui-window--"+(id==="settings-panel"?"small":id==="build-panel"||id==="event-panel"?"medium":"large")));
 }
 assert.ok(html.includes('class="ui-window__body people-browser"'));
 assert.ok(html.includes('class="ui-window__body command-panel-content"'));
});

test("character roster filters are data-driven and expose living, role and species selectors",async()=>{
 const html=await readFile(new URL("index.html",root),"utf8");
 const dossier=await readFile(new URL("js/presentation/character-dossier.js",root),"utf8");
 const css=await readFile(new URL("css/medieval.css",root),"utf8");
 for(const id of ["people-status-filter","people-role-filter","people-species-filter"])assert.ok(html.includes('id="'+id+'"'));
 assert.ok(dossier.includes("syncPeopleFilterOptions(all)"));
 assert.ok(dossier.includes('data-person-status='));
 assert.ok(dossier.includes('data-person-role='));
 assert.ok(dossier.includes('data-person-species='));
 assert.ok(css.includes(".people-filter-grid"));
});


test("royal administration navigation exposes current-page semantics, not toggle semantics",()=>{
  assert.ok(management.includes('button.setAttribute("aria-current","page")'));
  assert.ok(management.includes('button.removeAttribute("aria-current")'));
  assert.ok(!management.includes('button.setAttribute("aria-pressed"'),"navigation links must not be announced as toggle buttons");
  for(const target of ["kingdom","government","people","dynasty","chronicle","politics","economy","resources","buildings","cards","creatures","build","settings"]){
    assert.ok(html.includes('data-kac-panel="'+target+'"'),"missing navigation target "+target);
  }
});


test("accessibility preferences are visible, persistent and applied as document modes",async()=>{
  const persistence=await readFile(new URL("js/core/persistence.js",root),"utf8");
  for(const id of ["settings-tooltips-toggle","settings-motion-toggle","settings-high-contrast-toggle"]){
    assert.ok(html.includes('id="'+id+'"'),"missing accessibility control "+id);
  }
  for(const key of ["showTooltips","reduceMotion","highContrast"]){
    assert.ok(persistence.includes(key),"settings persistence must retain "+key);
  }
  for(const id of ["settings-tooltips-toggle","settings-motion-toggle","settings-high-contrast-toggle"]){
    assert.ok(main.includes('getElementById("'+id+'")'),"settings binding missing "+id);
  }
  assert.ok(main.includes("applyInterfaceSettings()"));
  for(const mode of ["ui-hide-tooltips","ui-reduced-motion","ui-high-contrast"]){
    assert.ok(css.includes("html."+mode),"missing document mode "+mode);
  }
  assert.ok(css.includes("html.ui-hide-tooltips [data-tooltip]::after"));
  assert.ok(css.includes("html.ui-hide-tooltips [data-ui-tooltip]::after"));
  assert.ok(css.includes(".settings-accessibility"));
});

test("tabletop atlas has one persisted switch and a reload-safe apply path",async()=>{
  const persistence=await readFile(new URL("js/core/persistence.js",root),"utf8");
  const mapChrome=await readFile(new URL("js/presentation/map-chrome.js",root),"utf8");
  assert.ok(html.includes('id="settings-tabletop-toggle"'),"the atlas needs a visible Options control");
  assert.ok(persistence.includes("tabletopFinish: settings.tabletopFinish !== false"),"the setting must default on and persist an off value");
  assert.ok(main.includes('getElementById("settings-tabletop-toggle")'),"the Options control must be bound");
  assert.ok(mapChrome.includes("tabletopEnabled()"),"the chrome must use the shared switch, not a second predicate");
  const resetForRun=main.match(/function resetForRun\(profile\)\{[\s\S]*?\n\}/)?.[0]||"";
  assert.ok(resetForRun.includes("state.settings=settings"),"a new realm or load must publish display settings to the renderers");
  assert.ok(resetForRun.includes("syncTabletopChrome()"),"a new realm or load must re-sync the atlas chrome");
});

test("panel navigation is a real tablist with arrow keys and restored focus",()=>{
  assert.ok(html.includes('<nav class="tabs" role="tablist"'),"information tabs need tablist semantics");
  for(const id of [0,1,2])assert.ok(html.includes('id="tab-'+id+'"')&&html.includes('role="tab"'),"tab "+id+" needs tab semantics");
  assert.ok(html.includes('id="tab-content" class="tab-content" role="tabpanel"'),"the panel needs tabpanel semantics");
  assert.ok(html.includes('<nav class="command-deck command-modal-tabs" role="tablist"'),"the command deck needs tablist semantics");
  assert.ok(html.includes('id="command-panel-content" class="ui-window__body command-panel-content" role="tabpanel" tabindex="-1"'),"command panel must be programmatically focusable");
  assert.ok(management.includes('button.setAttribute("role","tab")'));
  assert.ok(management.includes('button.setAttribute("aria-controls","command-panel-content")'));
  assert.ok(management.includes('b.setAttribute("aria-selected",String(active))'));
  assert.ok(management.includes("if(b.tabIndex!==tabIndex)b.tabIndex=tabIndex;"));
  assert.ok(management.includes('event.key==="ArrowRight"')&&management.includes('event.key==="Home"'));
  assert.ok(management.includes("function captureCommandFocus(button)")&&management.includes("function restoreCommandFocus(saved)"));
  assert.ok(management.includes("data-command=\"repair-all\"")&&management.includes("data-command=\"repair-building\"")&&management.includes("data-command=\"timber-sell\""));
  assert.ok(inputJs.includes('const tabs=[...document.querySelectorAll(".tabs [role=\'tab\']")]'));
  assert.ok(inputJs.includes('document.querySelector("#tab-content [data-trade]")')||inputJs.includes('"#tab-content [data-trade]"'));
});

test("pause is announced and reachable while a control has focus",()=>{
  assert.ok(html.includes('id="pause-btn" class="control-button" type="button" aria-label="Pause simulation · P" aria-pressed="false"'));
  assert.ok(inputJs.includes('button?.setAttribute("aria-pressed",String(state.isPaused))'));
  assert.ok(inputJs.includes('showToast(state.isPaused?"SIMULATION PAUSED":"SIMULATION RESUMED")'));
  assert.ok(inputJs.includes('pauseIntent?.togglePause&&!event.ctrlKey'));
  assert.ok(inputJs.includes('!isTextEntryTarget(event.target)'));
});

test("keyboard focus rings survive legacy outline resets and high contrast",()=>{
  assert.ok(componentsCss.includes(":is(button,a[href],summary,select,input,[role=\"button\"],[role=\"tab\"]):focus-visible"));
  assert.ok(componentsCss.includes("outline:2px solid var(--ui-control-focus)"));
  assert.ok(componentsCss.includes("html.ui-high-contrast body :is(.game-shell,.screen-overlay)"));
  assert.ok(componentsCss.includes("outline-width:3px"));
  assert.ok(componentsCss.includes("#command-panel-content:focus-visible{outline-offset:-2px}"));
});
test("dynasty states the heir situation in plain words before listing descendants",()=>{
  const start=management.indexOf("DESCENDANTS & SUCCESSION");
  assert.ok(start>0);
  const section=management.slice(start,start+260);
  assert.match(section,/data-heir-status="/);
  assert.match(management,/NO HEIR · /);
  assert.match(management,/no heir is designated, so the crown passes to no one/);
  assert.match(management,/A royal marriage or a royal birth under DECISIONS keeps the line alive\./);
  const designated=management.indexOf("is the designated heir");
  assert.ok(designated>0);
});

test("the founding form fields are readable and tappable on a phone",async()=>{
  const comic=await readFile(new URL("css/comic-strategy.css",root),"utf8");
  assert.ok(comic.includes(".identity-field input{min-height:44px;font-size:16px}"),
    "a phone player types into 8 px text in a 36 px box until the coarse-pointer rule lands");
  const at=comic.indexOf(".identity-field input{min-height:44px;font-size:16px}");
  const band=comic.lastIndexOf("@media",at);
  assert.ok(comic.slice(band,band+30).includes("@media(pointer:coarse)"),
    "the taller field belongs to thumb devices only");
  assert.ok(comic.includes("min-height:2.25rem"),
    "the desktop field keeps its compact height");
});

test("the realm archive actions are thumb targets on a phone",async()=>{
  const css=await readFile(new URL("css/hud-v3.css",root),"utf8");
  const at=css.indexOf(".save-slot button{min-height:44px;padding:0 12px;font-size:10px;letter-spacing:0}");
  assert.ok(at>0,"the archive DELETE measured 49x25 in 7 px type on a 390 px phone");
  const band=css.lastIndexOf("@media",at);
  assert.ok(css.slice(band,band+30).includes("@media(pointer:coarse)"),
    "the taller archive action belongs to thumb devices only");
  assert.ok(css.includes(".save-slot__delete{min-width:76px}"),
    "the destructive action needs a width a thumb can hit, not only a height");
  const main=await readFile(new URL("js/app/main.js",root),"utf8");
  assert.ok(main.includes("realm+(info?.year>0?\" · YEAR \"+info.year:\"\")"),
    "two realms in one browser were listed under the same profile name, so the row a player deletes is a guess");
  assert.ok(main.includes("Saved realms use "),"the list never says how much room the saved realms take");
});

test("the housing gate says that a full realm has no births either",async()=>{
  const panel=await readFile(new URL("js/presentation/population-panel.js",root),"utf8");
  assert.ok(panel.includes("Births need a free bed too"),
    "the growth gate named only newcomers while chooseBirthHome also refuses every birth when every bed is taken");
  const births=await readFile(new URL("js/systems/births.js",root),"utf8");
  assert.ok(births.includes("if (!available.length) return null"),
    "the panel's warning must match the rule that actually stops births");
});

test("the growth gate counts a realm over its beds as overcrowded, not as zero free beds",async()=>{
  const panel=await readFile(new URL("js/presentation/population-panel.js",root),"utf8");
  assert.ok(panel.includes("Overcrowded by"),
    "a realm pushed over its bed count by a lost house must read as overcrowded, not as 0 free beds");
  assert.ok(panel.includes("gate.housing.overcrowded"),
    "the note must read the overcrowded flag the housing snapshot already carries");
});

test("the action on a drawn card is a thumb target on a phone",async()=>{
  const at=gameCss.indexOf("html body .command-card button,");
  assert.ok(at>0,"the SELECT button on a drawn card measured 54 x 34 in a 390 px phone window");
  const band=gameCss.lastIndexOf("@media",at);
  assert.ok(gameCss.slice(band,band+30).includes("pointer: coarse"),
    "the taller card action belongs to thumb devices only, not to the desktop deck");
  assert.ok(gameCss.slice(at,at+300).includes("min-height: 44px"),
    "the card action needs a 44 px floor");
  assert.ok(gameCss.slice(at,at+300).includes("html body .command-policy button"),
    "the policy rows in the same deck share the same action buttons");
});

test("a drawn building card names the structure it will place",()=>{
  // A card's own name is a variant title ("GRAND SHIPYARDS OF THE HIGHLANDS")
  // while the placed structure carries the catalog label ("Water Mill"), so the
  // hand must say which kind the player is paying for.
  assert.ok(/BUILDING_LABELS\[c\.type\]/.test(management),"the card face reads the placed label from the one building table");
  assert.ok(management.includes("command-card-places"),"the card face needs its own places line");
  assert.ok(/placesLine\(c\)/.test(management),"every hand card renders the places line");
});

test("hand cards are readable on a coarse pointer",()=>{
  // The legacy layers set a card's small line to 8px and its description to 9px.
  // On a phone that is a caption, so the design system raises both.
  assert.ok(css.includes("html body .command-card small { font-size: 11px"),"coarse pointers need a readable card caption");
  assert.ok(css.includes("html body .command-card p { font-size: 11px"),"coarse pointers need a readable card description");
});

test("the save chip warns about save space before the autosave fails",()=>{
  // PASS 2280: a live realm kept running while its autosave failed, because the
  // origin holds about 5 MB of saves and two mature realms plus one recovery
  // copy pass that. The success line must warn while there is still room.
  assert.ok(main.includes("SAVE_SPACE_WARN_CHARS"),"the save path needs a named space budget");
  assert.ok(/localSaveUsage\(\)/.test(main),"the warning must read the real usage in this browser");
  assert.ok(/SAVE SPACE LOW/.test(main),"the player needs the words that name the problem");
  const calls=(main.match(/setSaveStatus\("AUTOSAVED · "\+lastSaveLabel\+saveSpaceNote\(\),"saved"\)/g)||[]).length;
  assert.equal(calls,2,"both autosave paths must carry the space note");
  assert.ok(/showStatus\("Realm saved · "\+lastSaveLabel\+spaceNote\)/.test(main),
    "a manual save must carry the same note in its toast");
});
