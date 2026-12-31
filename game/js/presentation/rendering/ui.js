// UI presentation: player hand, realm events, trade market and statistics.
import { SEASONS } from "../../core/config.js";
import { state } from "../../core/state.js";
import { hasResourcesFor } from "../../systems/resources.js";
import { getTradePartners,primeTradeQuoteContext,getTradePartnerQuotes,getTradeQuoteTermsSignature,MARKET_RESOURCES,MARKET_GOODS } from "../../systems/market.js";
import { GOODS } from "../../systems/city-config.js";
import { getAvailableWarehouseStock } from "../../systems/logistics.js";
import { getBiomeFrontierSupply } from "../../systems/biome-market-link.js";
import { getHousingSnapshot } from "../../systems/population.js";
import { getRoomBonusSnapshot, roomBonusSignature } from "../../systems/rooms.js";
import { getSovereign } from "../../systems/royal-dynasty.js";
import { getAmbitionSnapshot } from "../../systems/ambitions.js";
import { getCoreCounsel } from "../core-counsel.js";
import { getFirstSessionSnapshot } from "../first-session.js";
import { getRealmWarningSnapshot } from "../realm-warning-snapshot.js";
import { renderStatisticsExplorer } from "../statistics-panel.js";
import { renderWinterHud } from "../winter-panel.js";
import { getEndlessSnapshot } from "../../systems/endless.js";
import { getScenarioSnapshot } from "../../systems/scenario.js";
import { BIOME_RESOURCE_MAP_FAMILIES } from "../../world/biome-resource-data.js";
import { BIOME_SEASONAL_TINTS } from "../../world/cross-biome-data.js";

let messageTimeout=null,lastTabSignature="",lastRoomBonusSignature="",lastAmbitionSignature="",lastFirstSessionSignature="",lastRenderedIssueId=null,lastCardSprite="",lastTickTextAt=0,lastTradeDynamicSignature="";
function setText(id,value){const el=document.getElementById(id);const next=String(value);if(el&&el.textContent!==next)el.textContent=next;}
function setAttr(el,name,value){if(el&&el.getAttribute(name)!==String(value))el.setAttribute(name,String(value));}
function setHTML(el,markup){if(el&&el.innerHTML!==markup)el.innerHTML=markup;}
function esc(v){return String(v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);}
function income(v){
    const value=Number(v);
    if(!Number.isFinite(value)||value===0)return "";
    const rounded=Math.round(value*10)/10;
    return (rounded>0?"+":"")+rounded.toLocaleString("en-US",{maximumFractionDigits:1});
}
function rulerPortraitSymbol(entity){
    const person=entity?.person||{};
    const role=String(person.role||"").toLowerCase();
    const sex=String(person.sex||"").toLowerCase();
    const female=sex==="f"||sex.includes("female")||sex.includes("woman");
    if(entity?.isKing||/sovereign|monarch|ruler|king|queen/.test(role))return female?"portrait-queen":"portrait-king";
    if(/scholar|scribe|healer|cleric|priest|mage|teacher/.test(role))return "portrait-scholar";
    if(/knight|guard|soldier|marshal|captain|archer/.test(role))return "portrait-knight";
    if(/noble|lord|lady|court|consort/.test(role))return female?"portrait-noblewoman":"portrait-nobleman";
    return female?"portrait-noblewoman":"portrait-villager";
}
function personName(personId){
    const id=String(personId||"");
    const live=state.entities.find(entity=>!entity.dead&&String(entity.personId||entity.person?.id||"")===id);
    if(live?.person?.name)return live.person.name;
    const memorial=(state.personArchive||[]).find(entry=>String(entry.personId||"")===id);
    return memorial?.person?.name||("Recorded person "+id);
}
function renderTopStatus(){
    // The top bar only needs the reigning sovereign. getRoyalHouse() also
    // rebuilds the full candidate list, family snapshot and history on every
    // HUD refresh; on the low-end profile that alone cost 13-19 ms per second.
    let ruler=null;
    try{ruler=getSovereign();}catch{/* The realm has not appointed a sovereign yet. */}
    const person=ruler?.person||null;
    const personId=String(ruler?.personId||person?.id||"");
    setText("ruler-name",person?.name||"THE CROWN VACANT");
    setText("ruler-title",person?String(person.role||"sovereign").toUpperCase()+" OF "+(state.kingdomName||"ELDRIA"):"AWAITING SUCCESSION");
    const portrait=document.getElementById("ruler-portrait-use");
    if(portrait)setAttr(portrait,"href","assets/royal-portraits.svg#"+rulerPortraitSymbol(ruler));
    const button=document.getElementById("ruler-dossier-btn");
    if(button){
        button.disabled=!personId;
        if(button.dataset.personId!==personId)button.dataset.personId=personId;
        const title=person?"Open the dossier of "+person.name:"No sovereign has been recorded";
        if(button.title!==title)button.title=title;
    }
    const history=Array.isArray(state.economy?.history)?state.economy.history:[];
    const latest=history[history.length-1],previous=history[history.length-2];
    const delta=latest&&previous?Number(latest.gold)-Number(previous.gold):null;
    const debt=Math.max(0,Number(state.economy?.debt)||0);
    const settlement=delta===null?"TREASURY · AWAITING LEDGER":"TREASURY "+(delta>=0?"+":"")+Math.round(delta)+" · LAST SETTLEMENT";
    setText("treasury-trend",debt>0?settlement+" · DEBT "+Math.round(debt)+"G":settlement);
    const warnings=getRealmWarningSnapshot();
    setText("warning-count",String(warnings.count));
    const warning=document.getElementById("warning-inbox-btn");
    if(warning){
        warning.classList.toggle("has-warning",warnings.count>0);
        // Screen readers need the concrete issue, not only its category. The
        // read model already bounds every detail to DETAIL_LIMIT, so mirroring
        // its summary here stays small and matches the visible tooltip.
        const label=warnings.count
            ?warnings.count+" open warning"+(warnings.count===1?"":"s")+": "+warnings.summary
            :"No realm warnings are open";
        setAttr(warning,"aria-label",label);
        const warningTitle=warnings.count?warnings.summary:"No realm warnings are open";
        if(warning.title!==warningTitle)warning.title=warningTitle;
        // One warning keeps its direct deep link. Several warnings open the
        // archive, whose OPEN WARNINGS list names every one of them; a single
        // primary panel used to hide the rest on a touch screen, where the
        // tooltip cannot be read.
        const single=warnings.count===1;
        const target=single?(warnings.primary?.panel||"chronicle"):"chronicle";
        if(warning.dataset.kacPanel!==target)warning.dataset.kacPanel=target;
        if(single&&warnings.primary?.buildCategory)setAttr(warning,"data-kac-build-category",warnings.primary.buildCategory);
        else warning.removeAttribute("data-kac-build-category");
        const waterDeck=single?warnings.primary?.waterDeck:null;
        if(waterDeck)warning.dataset.kacWaterDeck=waterDeck;
        else warning.removeAttribute("data-kac-water-deck");
    }
}
function roomEffectValue(value){
    const rounded=Math.round(Number(value)*10)/10;
    if(!Number.isFinite(rounded)||rounded<=0)return "—";
    return "+"+(Number.isInteger(rounded)?String(rounded):rounded.toFixed(1));
}

function renderRoomBonuses(){
    const grid=document.getElementById("room-bonus-grid");
    if(!grid)return;
    const signature=roomBonusSignature();
    if(signature===lastRoomBonusSignature)return;
    lastRoomBonusSignature=signature;
    const snapshot=getRoomBonusSnapshot();
    const status=document.getElementById("room-bonus-status");
    if(status){
        status.textContent=snapshot.rooms
            ? snapshot.rooms+" ROOMS"+(snapshot.sealed?" · "+snapshot.sealed+" SEALED":" · ALL REACHABLE")
            : "NO ACCESSIBLE ROOMS";
    }
    const effects=[
        {key:"gold",label:"GOLD",icon:"◉",value:snapshot.totals.gold,unit:"/ 20 DAYS",title:"Accessible treasury rooms add this much gold every 20 days."},
        {key:"legitimacy",label:"LEGITIMACY",icon:"♛",value:snapshot.totals.legitimacy,unit:"/ 20 DAYS",title:"Throne rooms and places of faith add legitimacy every 20 days."},
        {key:"morale",label:"MORALE",icon:"✦",value:snapshot.totals.morale,unit:"/ 20 DAYS",title:"Comfortable, reachable rooms lift realm morale every 20 days."},
        {key:"growth",label:"GROWTH",icon:"↑",value:snapshot.totals.growth,unit:"LESS MORALE",title:"Population growth needs this much less morale; household rooms provide it."},
        {key:"defense",label:"DEFENSE",icon:"♜",value:snapshot.totals.defense,unit:"DMG REDUCTION",title:"Guards and watch posts reduce damage from raids."}
    ].filter(entry=>entry.value>0.0001).map(entry=>({...entry,capped:Boolean(snapshot.capped[entry.key])}));
    grid.innerHTML=effects.length?effects.map(entry=>{
        const value=entry.key==="defense"?Math.round(entry.value*100)+"%":roomEffectValue(entry.value);
        const title=entry.capped?entry.title+" Realm cap reached.":entry.title;
        return '<div class="room-bonus-stat'+(entry.capped?' is-capped':'')+'" title="'+esc(title)+'">'+
            '<span class="room-bonus-icon" aria-hidden="true">'+entry.icon+'</span>'+
            '<span class="room-bonus-copy"><small>'+entry.label+(entry.capped?' · CAP':'')+'</small><strong>'+value+'</strong><em>'+entry.unit+'</em></span>'+
            '</div>';
    }).join(""):'<div class="room-bonus-empty">Build and connect rooms to earn realm bonuses.</div>';
    const roomsEl=document.getElementById("room-bonus-rooms");
    if(roomsEl){
        const chips=snapshot.roles.filter(role=>role.roomCount>0).map(role=>
            '<span class="room-bonus-room" title="'+esc(role.description)+'">'+role.icon+' '+esc(role.short)+' ×'+role.roomCount+'</span>'
        );
        if(snapshot.sealed)chips.push('<span class="room-bonus-room is-warning" title="Sealed rooms grant no bonuses until a door connects them.">⚠ '+snapshot.sealed+' SEALED</span>');
        roomsEl.innerHTML=chips.join("");
    }
}

function renderAmbition(){
    const section=document.getElementById("ambition-section");
    if(!section)return;
    const snapshot=getAmbitionSnapshot();
    const endless=getEndlessSnapshot();
    const counsel=getCoreCounsel(state);
    const signature=[snapshot.id,snapshot.completedCount,snapshot.total,Math.round(snapshot.progress*100),snapshot.progressLabel,snapshot.allComplete,snapshot.eternal,snapshot.eternalCount,snapshot.era,snapshot.agenda,snapshot.stageIndex,counsel.id,counsel.text,endless.enabled,endless.age,endless.rescues,endless.keepHolds].join("|");
    if(signature===lastAmbitionSignature)return;
    lastAmbitionSignature=signature;
    setText("ambition-count",snapshot.completedCount+" / "+snapshot.total);
    const rescueSuffix=endless.rescues?" · "+endless.rescues+" RESCUE"+(endless.rescues===1?"":"S"):"";
    setText("endless-status",endless.label+rescueSuffix);
    setText("ambition-kicker",snapshot.agenda?"ERA AGENDA · "+(snapshot.stageIndex+1)+" OF "+snapshot.stageTotal:snapshot.eternal?(snapshot.eternalLabel||"ETERNAL DEED"):snapshot.allComplete?"LEGEND COMPLETE":"NEXT CHAPTER · "+(snapshot.completedCount+1)+" OF "+snapshot.total);
    setText("ambition-title",snapshot.title);
    // A phone stacks the side dock under the whole world, which puts the only
    // goal a founding player gets (this chapter line) about 150 px below the
    // fold. The strip in the header mirrors it where it is always visible and
    // jumps to the full card on a tap.
    setText("ambition-strip-kicker",snapshot.agenda?"ERA AGENDA · "+(snapshot.stageIndex+1)+" OF "+snapshot.stageTotal:snapshot.allComplete?"LEGEND COMPLETE":snapshot.eternal?(snapshot.eternalLabel||"ETERNAL DEED"):"NEXT CHAPTER · "+(snapshot.completedCount+1)+" OF "+snapshot.total);
    setText("ambition-strip-title",snapshot.title);
    setText("ambition-description",snapshot.description);
    setText("ambition-progress-label",snapshot.progressLabel);
    setText("ambition-reward",snapshot.agenda?"STAGE REWARD · "+snapshot.rewardText:snapshot.eternal?"ETERNAL REWARD · "+snapshot.rewardText:snapshot.allComplete?"ALL AMBITIONS FULFILLED":"REWARD · "+snapshot.rewardText);
    const bar=document.getElementById("ambition-bar");
    if(bar)bar.style.width=Math.round(snapshot.progress*100)+"%";
    const progress=document.querySelector("#ambition-section .ambition-progress");
    if(progress)progress.setAttribute("aria-valuenow",String(Math.round(snapshot.progress*100)));
    setText("ambition-counsel-text",counsel.text);
    setText("ambition-counsel-evidence",counsel.evidence||"");
    const counselAction=document.getElementById("ambition-counsel-action");
    if(counselAction){
        counselAction.textContent=counsel.actionLabel;
        counselAction.hidden=!counsel.panel;
        if(counsel.panel)counselAction.dataset.kacPanel=counsel.panel;
        else delete counselAction.dataset.kacPanel;
        if(counsel.buildCategory)counselAction.dataset.kacBuildCategory=counsel.buildCategory;
        else delete counselAction.dataset.kacBuildCategory;
        if(counsel.buildType)counselAction.dataset.kacBuildType=String(counsel.buildType);
        else delete counselAction.dataset.kacBuildType;
        const label=counsel.buildCategory?counsel.actionLabel+" · OPENS "+counsel.buildCategory.toUpperCase():counsel.actionLabel;
        if(counselAction.getAttribute("aria-label")!==label)counselAction.setAttribute("aria-label",label);
    }
    section.classList.toggle("is-complete",snapshot.allComplete&&!snapshot.eternal&&!snapshot.agenda);
    section.classList.toggle("is-eternal",Boolean(snapshot.eternal||snapshot.agenda));
}

function renderFirstSession(){
    const section=document.getElementById("first-session-section");
    if(!section)return;
    const snapshot=getFirstSessionSnapshot();
    const signature=snapshot.items.map(item=>item.done?1:0).join("")+"|"+snapshot.completed+"|"+snapshot.currentId+"|"+(snapshot.currentDetail||"")+"|"+(snapshot.needText||"")+"|"+(snapshot.continuationText||"")+"|"+(snapshot.ledgerBrief||"");
    if(signature===lastFirstSessionSignature)return;
    lastFirstSessionSignature=signature;
    setText("first-session-heading",snapshot.allComplete?"FIRST SESSION COMPLETE":"FIRST SESSION");
    setText("first-session-count",snapshot.completed+" / "+snapshot.total);
    section.classList.toggle("is-complete",snapshot.allComplete);
    const list=document.getElementById("first-session-list");
    const complete=document.getElementById("first-session-complete");
    const need=document.getElementById("first-session-need");
    if(complete){
        complete.hidden=!snapshot.allComplete;
        setText("first-session-complete",snapshot.continuationText||"All five first steps are complete. The realm is ready for its next chapter.");
    }
    if(need){
        need.hidden=!snapshot.needText;
        setText("first-session-need",snapshot.needText?"REALM NEED · "+snapshot.needText:"");
    }
    // The latest settlement stays visible even after the checklist completes;
    // it is a factual ledger line, not another progress step.
    const ledger=document.getElementById("first-session-ledger");
    if(ledger){
        ledger.hidden=!snapshot.ledgerBrief;
        setText("first-session-ledger",snapshot.ledgerBrief||"");
    }
    if(!list)return;
    list.hidden=snapshot.allComplete;
    if(snapshot.allComplete)return;
    list.innerHTML=snapshot.items.map((item,index)=>{
        const done=item.done,current=!done&&item.id===snapshot.currentId;
        return '<li class="first-session-step'+(done?' is-done':'')+(current?' is-current':'')+'"'+(current?' aria-current="step"':'')+'>'+
            '<span class="first-session-mark" aria-hidden="true">'+(done?'✓':index+1)+'</span>'+
            '<span class="first-session-label" title="'+esc(item.detail||item.label)+'">'+esc(item.label)+'</span>'+
            '<span class="first-session-status">'+(done?'DONE':current?'NEXT':'OPEN')+'</span>'+
            (current&&snapshot.currentDetail?'<span class="first-session-detail">'+esc(snapshot.currentDetail)+'</span>':'')+
            '</li>';
    }).join("");
}

function updateCost(id,amount){
    const el=document.getElementById(id);if(!el)return;
    el.style.display=amount>0?"inline-flex":"none";
    const value=el.querySelector("span:nth-child(2)");if(value)value.textContent=String(amount||0);
}
export function showBigMessage(title,subtitle,timeout=1800){
    const overlay=document.getElementById("big-message");if(!overlay)return;
    document.getElementById("big-title").innerHTML=title;
    document.getElementById("big-subtitle").innerHTML=subtitle;
    overlay.classList.remove("hidden");
    if(messageTimeout!==null)clearTimeout(messageTimeout);
    if(timeout>0)messageTimeout=setTimeout(()=>overlay.classList.add("hidden"),timeout);
}

const GROUP_SPRITES={
 settlement:"icon-keep",agriculture:"icon-wheat",husbandry:"icon-horse",forestry:"icon-tree",industry:"icon-anvil",
 mining:"icon-pick",craft:"icon-hammer",civic:"icon-townhall",trade:"icon-coins",education:"icon-book",faith:"icon-chalice",
 defense:"icon-shield",military:"icon-sword",nature:"icon-leaf",animals:"icon-stag",people:"icon-bust",court:"icon-crown",
 travel:"icon-compass",magic:"icon-rune",mysteries:"icon-eye",events:"icon-scroll",law:"icon-scales",maritime:"icon-anchor",
 infrastructure:"icon-bridge",medicine:"icon-herb",diplomacy:"icon-dove",culture:"icon-lyre",engineering:"icon-gear",
 fishing:"icon-fish",alchemy:"icon-flask",cuisine:"icon-bowl",textiles:"icon-spool",architecture:"icon-arch",
 finance:"icon-coins",communication:"icon-raven",music:"icon-lyre",warfare:"icon-sword",politics:"icon-scroll",
 monsters:"icon-dragon",seasons:"icon-sun",weather:"icon-weather",underworld:"icon-underworld",
 spirits:"icon-spirit",relics:"icon-relic",botany:"icon-botany",geology:"icon-geology",
 administration:"icon-admin",frontier:"icon-frontier",urbanism:"icon-urban",scholarship:"icon-scholar"
};
export function cardSprite(group){return GROUP_SPRITES[group]||"icon-scroll";}
function tabSignature(){
    if(state.selectedTab===0)return "events:"+state.eventLog.slice(0,40).map(e=>e.id).join(",");
    if(state.selectedTab===1)return ["stats",state.tick,state.entities.length,state.totalRaidsSurvived,state.statistics.totalTrades,
        state.statistics.totalBuildingsBuilt,state.statistics.totalUnitsRecruited,Math.floor(state.morale),
        Math.round(Number(state.politics?.legitimacy)||0),state.buildingLayoutVersion||0,state.buildingInteriorVersion||0,state.buildingCollisionVersion||0,state.nextEntityId||0,
        state.economy?.daysElapsed,state.economy?.foodConsumed,state.economy?.taxesCollected,state.economy?.wagesPaid,state.economy?.upkeepPaid,state.economy?.furnitureUpkeepPaid,
        state.health?.cases,state.health?.recovered,state.health?.outbreakActive,
        JSON.stringify(state.hiddenRealm?.activeThreads||[]),state.hiddenRealm?.completedThreads?.length,
        ...Object.values(state.resources)].join("|");
    // The board does not print the tick. Rebuilding all partner rows on every
    // simulation tick was the remaining low-end trade-panel hitch; the
    // summary gold is patched in place below instead.
    return "trade:"+JSON.stringify(state.market?.prices||{})+":"+JSON.stringify(state.market?.priceHistory||{})+
        // Partner stock and treasury are patched into the existing rows below.
        // Including them here rebuilt the whole board on every purchase, which
        // was the post-buy long task; only a market price rollover rebuilds now.
        // Warehouse stock is patched into the existing rows below. Including
        // it here rebuilt every partner row whenever a store accepted goods.
        ":frontier:"+Number(state.biomeAtlas?.stats?.harvests||0)+":"+Number(state.biomeAtlas?.stats?.crafts||0);
}

function renderEvents(container){
    const rows=state.eventLog.slice(0,40).map(entry=>
        '<div class="event-row" style="--event-color:'+esc(entry.color||"#9c947e")+'">'+
        '<span class="event-tick">'+Number(entry.tick).toLocaleString("en-US")+'</span>'+
        '<span>'+esc(entry.text)+'</span></div>'
    ).join("");
    container.innerHTML=rows?'<div class="event-list">'+rows+'</div>':'<div class="empty-state">Your realm has not recorded an event yet.</div>';
}

function renderStatistics(container){
    renderStatisticsExplorer(container);
}

function tradePartnerMarkup(partner,prices){
    const partnerQuotes=getTradePartnerQuotes(partner.id)||{};
    const offers=partnerQuotes.resources||{};
    const rows=MARKET_RESOURCES.map(resource=>{
        const buyQuote=offers[resource]?.buy||{ok:false};
        const sellQuote=offers[resource]?.sell||{ok:false};
        const sellAmount=sellQuote.ok?String(Number.isInteger(sellQuote.amount)?sellQuote.amount:Number(sellQuote.amount.toFixed(1))):"5";
        const buyLabel=buyQuote.ok?'BUY 5 · '+buyQuote.gold+'G':'BUY 5';
        const sellLabel=sellQuote.ok?'SELL '+sellAmount+' · '+sellQuote.gold+'G':'SELL 5';
        return '<div class="trade-resource" data-trade-resource="'+resource+'"><div><strong>'+resource.toUpperCase()+'</strong><small>'+
        'BASE '+Number(prices[resource]||1).toFixed(2)+' GOLD · STOCK <span data-trade-partner-stock>'+(partner.stock[resource]||0)+'</span></small></div>'+
        '<div class="trade-actions"><button data-trade="buy" data-partner="'+partner.id+'" data-resource="'+resource+'" data-quantity="5"'+(buyQuote.ok?'':' disabled')+' title="'+(buyQuote.ok?'Buy 5 '+resource+' for '+buyQuote.gold+' gold':'Buy 5 '+resource)+'">'+buyLabel+'</button>'+
        '<button data-trade="sell" data-partner="'+partner.id+'" data-resource="'+resource+'" data-quantity="5"'+(sellQuote.ok?'':' disabled')+' title="'+(sellQuote.ok?'Sell '+sellAmount+' '+resource+' for '+sellQuote.gold+' gold':'Sell '+resource)+'">'+sellLabel+'</button></div></div>';
    }).join("");
    const goodOffers=partnerQuotes.goods||{};
    const goodRows=MARKET_GOODS.map(good=>{
        const buyQuote=goodOffers[good]?.buy||{ok:false};
        const sellQuote=goodOffers[good]?.sell||{ok:false};
        const goodLabel=String(GOODS[good]?.label||good);
        const sellAmount=sellQuote.ok?String(Number.isInteger(sellQuote.amount)?sellQuote.amount:Number(sellQuote.amount.toFixed(1))):"5";
        const store=getAvailableWarehouseStock(good);
        return '<div class="trade-resource goods-market-row" data-trade-good="'+good+'" data-trade-stock="'+store+'"><div><strong>'+esc(goodLabel.toUpperCase())+'</strong><small>'+
        'BASE '+Number(prices[good]||1).toFixed(2)+' GOLD · PARTNER <span data-trade-partner-stock>'+(partner.stock[good]||0)+'</span> · STORED <span data-trade-stored>'+store+'</span></small></div>'+
        '<div class="trade-actions"><button data-trade="buy" data-good="'+good+'" data-partner="'+partner.id+'" data-quantity="5"'+(buyQuote.ok?'':' disabled')+' title="'+(buyQuote.ok?'Buy 5 '+esc(goodLabel)+' for '+buyQuote.gold+' gold':'Buy 5 '+esc(goodLabel))+'">BUY 5'+(buyQuote.ok?' · '+buyQuote.gold+'G':'')+'</button>'+
        '<button data-trade="sell" data-good="'+good+'" data-partner="'+partner.id+'" data-quantity="5"'+(sellQuote.ok?'':' disabled')+' title="'+(sellQuote.ok?'Sell '+sellAmount+' '+esc(goodLabel)+' for '+sellQuote.gold+' gold':'Sell '+esc(goodLabel))+'">SELL '+sellAmount+(sellQuote.ok?' · '+sellQuote.gold+'G':'')+'</button></div></div>';
    }).join("");
    return '<article class="trade-partner" data-trade-partner="'+esc(partner.id)+'"><div class="trade-partner-head"><div><strong>'+esc(partner.name)+'</strong>'+
        '<small>'+esc(partner.region)+' · '+esc(partner.specialty)+'</small></div><span class="trade-treasury">✦ '+partner.treasury+' gold</span></div>'+
        '<div class="goods-market-head">GENERAL GOODS · PHYSICAL STOCK</div>'+goodRows+
        '<div class="goods-market-head">ROYAL RESOURCES</div>'+rows+'</article>';
}

function renderTrade(container){
    primeTradeQuoteContext();
    const partners=getTradePartners(),prices=state.market?.prices||{wood:2,stone:3,food:2};
    const boardVersion=++tradeBoardVersion;
    const header='<div class="trade-summary"><span>REGIONAL EXCHANGE</span><strong>YOUR GOLD: '+Math.floor(state.resources.gold)+'</strong></div>';
    container.innerHTML=header+'<div class="trade-loading">OPENING EXCHANGE…</div>';
    tradeRefreshVersion++;
    lastTradeDynamicSignature=tradeDynamicSignature();
    // Mount the compact frontier summary on the next frame, then append one
    // partner per frame. A cold panel open at 4x cost more than one frame when
    // the full chart, notes and partner book mounted together; the player now
    // sees a short loading line and the exchange fills in without one large task.
    requestAnimationFrame(()=>{
        if(boardVersion!==tradeBoardVersion)return;
        // The exchange opens with the compact frontier summary, then the
        // partner book. The three note paragraphs and full history chart used
        // to mount above it in the same task; that layout, not the quote math,
        // was the cold-open hitch. The summary still names every surveyed
        // frontier resource and its stock band.
        const frontier=getBiomeFrontierSupply();
        const frontierRows=MARKET_RESOURCES.map(resource=>{
            const row=frontier.categories?.[resource];
            if(!row?.known){
                return '<div class="price-chart-row"><strong>'+resource.toUpperCase()+'</strong><small>NO SURVEYED SUPPLY</small><b>—</b></div>';
            }
            const effect=Math.round((Number(row.priceFactor||1)-1)*100);
            const stock=Math.round(Number(row.cover||0)*100);
            return '<div class="price-chart-row"><strong>'+resource.toUpperCase()+'</strong><small>'+stock+'% STOCK · '+row.regions+' REGION'+(row.regions===1?'':'S')+' · '+esc(row.band)+'</small><b class="'+(effect>0?'is-up':'')+'">'+(effect>0?'+':'')+effect+'%</b></div>';
        }).join("");
        // The default forest detail carries the full chart and all three
        // quote notes. The shipped low-end setting skips them and shows one
        // short note instead. Both variants keep the same partner book and
        // the same real buy/sell controls.
        const fullTradeDetail=state.settings?.forestPerformance!==true;
        const notesMarkup=fullTradeDetail
            ?'<div class="trade-note">Harvesting lowers a region\'s stock and extraction health, so the next 90-day quote rises; protection and regrowth ease it. Stored frontier goods sell at the current quote.</div>'+
            '<div class="trade-note">Buttons quote the gold actually settled for this partner now; row prices are base quotes before pacts, health, court, debt and weather terms.</div>'+
            '<div class="trade-note">GENERAL GOODS are physical stock: buying deposits into an accepting store, selling withdraws only unreserved goods. The goods book records both sides.</div>'
            :'<div class="trade-note">PRICE HISTORY AND QUOTE NOTES ARE HIDDEN ON THIS LOW-END BOARD TO KEEP THE EXCHANGE FAST. EACH BUTTON STILL SHOWS THE GOLD THAT SETTLES NOW.</div>';
        const chartMarkup=MARKET_RESOURCES.map(resource=>{
            const values=state.market?.priceHistory?.[resource]||[prices[resource]];
            const max=Math.max(...values,1),min=Math.min(...values,0);
            const bars=values.map(value=>{
                const height=14+((value-min)/Math.max(0.01,max-min))*34;
                return '<span class="price-bar" style="height:'+height+'px" title="'+Number(value).toFixed(2)+' gold"></span>';
            }).join("");
            return '<div class="price-chart-row"><strong>'+resource.toUpperCase()+'</strong><div class="price-bars">'+bars+'</div><b>'+Number(prices[resource]).toFixed(2)+'</b></div>';
        }).join("");
        // The default detail mounts the notes and the full price history in
        // the same board frame as the frontier summary. They are real DOM,
        // not a placeholder. Partners still append one per frame; the chart
        // and notes must not be canceled by a later board signature refresh.
        container.innerHTML=header+
            '<div class="trade-summary"><span>FRONTIER SUPPLY</span><strong>CHARTED BIOMES → NEXT QUOTE</strong></div>'+
            '<div class="price-chart frontier-supply">'+frontierRows+'</div>'+
            notesMarkup+
            (fullTradeDetail?'<div class="price-chart">'+chartMarkup+'</div>':'')+
            '<div class="trade-partners" data-trade-partner-list></div>';
        if(fullTradeDetail&&!globalThis.__KAC_TRADE_DETAIL_MARKED){
            globalThis.__KAC_TRADE_DETAIL_MARKED=true;
            window.dispatchEvent(new Event("kac:trade-notes"));
            window.dispatchEvent(new Event("kac:trade-chart"));
        }
        let index=0;
        const appendPartner=()=>{
            if(boardVersion!==tradeBoardVersion)return;
            const partner=partners[index++];
            if(!partner)return;
            const list=container.querySelector("[data-trade-partner-list]");
            if(list)list.insertAdjacentHTML("beforeend",tradePartnerMarkup(partner,prices));
            if(index<partners.length)requestAnimationFrame(appendPartner);
        };
        requestAnimationFrame(appendPartner);
    });
}

function tradeDynamicSignature(){
    return MARKET_RESOURCES.map(resource=>Number(state.resources?.[resource])||0).join(",")
        +"|"+MARKET_GOODS.map(good=>getAvailableWarehouseStock(good)).join(",")
        // Partner restocks and treasury changes are patched in place too. Keep
        // them in the dynamic signature so a restock cannot leave stale rows.
        +"|"+(state.market?.partners||[]).map(partner=>partner.id+":"+JSON.stringify(partner.stock)+":"+partner.treasury).join("|")
        // Quotes also move when realm terms or diplomacy change without any
        // stock, store or price movement. Include those terms and the pause
        // flag so an open panel refreshes on the next HUD pass or pause toggle.
        +"|terms:"+getTradeQuoteTermsSignature()
        +"|paused:"+(state.isPaused?1:0);
}

function setTradeButton(button,label,title,enabled=true){
    if(!button)return;
    if(button.textContent!==label)button.textContent=label;
    if(button.title!==title)button.title=title;
    // Availability is part of the quote: a disabled buy must not keep the
    // previous render's clickable state when gold or partner stock changes.
    if(button.disabled!==!enabled)button.disabled=!enabled;
}

let tradeRefreshVersion=0;
let tradeBoardVersion=0;
function applyTradePartnerValues(article,entry){
        if(!entry)return;
        const treasury=article.querySelector(".trade-treasury");
        const treasuryLabel="✦ "+Math.floor(Number(entry.treasury)||0)+" gold";
        if(treasury&&treasury.textContent!==treasuryLabel)treasury.textContent=treasuryLabel;
        for(const resource of MARKET_RESOURCES){
            const quote=entry.resources?.[resource];
            const row=article.querySelector('[data-trade-resource="'+resource+'"]');
            if(!quote||!row)continue;
            const stock=row.querySelector("[data-trade-partner-stock]");
            const stockLabel=String(Number(entry.stock?.[resource] ?? NaN));
            if(stock&&!Number.isNaN(Number(stockLabel)))stock.textContent=stockLabel;
            const buy=quote.buy||{ok:false};
            const sell=quote.sell||{ok:false};
            const sellAmount=sell.ok?String(Number.isInteger(sell.amount)?sell.amount:Number(sell.amount.toFixed(1))):"5";
            setTradeButton(row.querySelector('[data-trade="buy"]'),
                "BUY 5"+(buy.ok?" · "+buy.gold+"G":""),
                buy.ok?"Buy 5 "+resource+" for "+buy.gold+" gold":"Buy 5 "+resource, buy.ok);
            setTradeButton(row.querySelector('[data-trade="sell"]'),
                "SELL "+sellAmount+(sell.ok?" · "+sell.gold+"G":""),
                sell.ok?"Sell "+sellAmount+" "+resource+" for "+sell.gold+" gold":"Sell "+resource, sell.ok);
        }
        for(const good of MARKET_GOODS){
            const quote=entry.goods?.[good];
            const row=article.querySelector('[data-trade-good="'+good+'"]');
            if(!quote||!row)continue;
            const partnerStock=row.querySelector("[data-trade-partner-stock]");
            const partnerStockLabel=String(Number(entry.stock?.[good] ?? NaN));
            if(partnerStock&&!Number.isNaN(Number(partnerStockLabel)))partnerStock.textContent=partnerStockLabel;
            const storeLabel=row.querySelector("[data-trade-stored]");
            const storeValue=String(getAvailableWarehouseStock(good));
            if(storeLabel&&storeLabel.textContent!==storeValue)storeLabel.textContent=storeValue;
            if(row.dataset.tradeStock!==storeValue)row.dataset.tradeStock=storeValue;
            const buy=quote.buy||{ok:false};
            const sell=quote.sell||{ok:false};
            const goodLabel=String(GOODS[good]?.label||good);
            const sellAmount=sell.ok?String(Number.isInteger(sell.amount)?sell.amount:Number(sell.amount.toFixed(1))):"5";
            setTradeButton(row.querySelector('[data-trade="buy"]'),
                "BUY 5"+(buy.ok?" · "+buy.gold+"G":""),
                buy.ok?"Buy 5 "+goodLabel+" for "+buy.gold+" gold":"Buy 5 "+goodLabel, buy.ok);
            setTradeButton(row.querySelector('[data-trade="sell"]'),
                "SELL "+sellAmount+(sell.ok?" · "+sell.gold+"G":""),
                sell.ok?"Sell "+sellAmount+" "+goodLabel+" for "+sell.gold+" gold":"Sell "+goodLabel, sell.ok);
        }
}

function refreshTradeBoardValues(){
    // A buy changes gold and stores, and some quote factors (debt, demand) read
    // those live values. Re-prime the terms before the staged partner pass so
    // the audit and the visible labels use the same current book.
    primeTradeQuoteContext();
    // Staged one partner per frame: the full four-partner quote set costs
    // about 50 ms on the throttled profile and must not become one task.
    const version=++tradeRefreshVersion;
    let index=0;
    const step=()=>{
        if(version!==tradeRefreshVersion)return;
        // Query the live board on each frame. A buy can rebuild the board while
        // this pass is staged; a snapshot of the old articles would patch nodes
        // that are no longer visible and leave the audit reading stale labels.
        const article=document.querySelectorAll("#tab-content [data-trade-partner]")[index++];
        if(!article)return;
        applyTradePartnerValues(article,getTradePartnerQuotes(article.dataset.tradePartner));
        requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
}

// Refresh the labels of the trade panel that is already on screen. The
// periodic HUD pass calls this without forcing; pause/resume calls it with
// force so the frozen quote is always the current book, even when a staged
// refresh from an earlier frame is still in flight or terms changed silently.
export function syncOpenTradeQuotes(force=false){
    if(state.selectedTab!==2)return false;
    const board=document.getElementById("tab-content");
    if(!board||!board.querySelector("[data-trade-partner]"))return false;
    const dynamic=tradeDynamicSignature();
    if(!force&&dynamic===lastTradeDynamicSignature)return false;
    lastTradeDynamicSignature=dynamic;
    refreshTradeBoardValues();
    return true;
}

function renderTradeSummary(){
    if(state.selectedTab!==2)return;
    const node=document.querySelector("#tab-content .trade-summary strong");
    const next="YOUR GOLD: "+Math.floor(state.resources.gold);
    if(node&&node.textContent!==next)node.textContent=next;
    // The staged partner pass owns every stored-stock label and data attribute.
    // Scanning all goods rows on every HUD refresh cost 4-6 ms on the low-end
    // profile even when nothing changed; the dynamic signature covers stores,
    // partner stock, treasuries and the live quote terms, so only rebuild the
    // labels when it actually moves.
    syncOpenTradeQuotes();
}

function renderTabContent(){
    const container=document.getElementById("tab-content");if(!container)return;
    const signature=tabSignature();if(signature===lastTabSignature){renderTradeSummary();return;}
    lastTabSignature=signature;
    if(state.selectedTab===0)renderEvents(container);
    else if(state.selectedTab===1)renderStatistics(container);
    else renderTrade(container);
}

function renderRealmEvent(){
    const modal=document.getElementById("realm-event-modal");if(!modal)return;
    const issue=state.activeEvent;
    if(!issue){modal.classList.add("hidden");lastRenderedIssueId=null;return;}
    if(issue.dismissed){modal.classList.add("hidden");return;}
    if(lastRenderedIssueId===issue.id){modal.classList.remove("hidden");return;}
    lastRenderedIssueId=issue.id;
    const kind=String(issue.family||"realm");
    if(modal.dataset.eventKind!==kind)modal.dataset.eventKind=kind;
    setText("realm-event-kicker","REALM ISSUE · "+kind.toUpperCase()+" · YEAR "+state.year);
    setText("realm-event-title",issue.title);
    setText("realm-event-description",issue.description);
    const participants=Array.isArray(issue.participants)?issue.participants:[];
    const participantBox=document.getElementById("realm-event-participants");
    if(participantBox){
        participantBox.innerHTML=participants.length
            ? '<span>PEOPLE INVOLVED</span>'+participants.map(participant=>'<button type="button" data-event-person="'+esc(participant.personId)+'">'+esc(personName(participant.personId))+' · '+esc(participant.role||"participant")+'</button>').join("")
            : '<span>PEOPLE INVOLVED</span><em>No named participant is recorded for this issue.</em>';
    }
    const choices=document.getElementById("realm-event-choices");
    if(choices)choices.innerHTML=issue.choices.map((choice,index)=>
        '<button type="button" class="event-choice" data-event-choice="'+index+'"><strong>'+esc(choice.label)+'</strong><span>'+esc(choice.description)+'</span></button>'
    ).join("");
    modal.classList.remove("hidden");
}

function renderResourceValues(){
    setText("res-wood",Math.floor(state.resources.wood||0).toLocaleString("en-US"));
    setText("res-stone",Math.floor(state.resources.stone||0).toLocaleString("en-US"));
    setText("res-gold",Math.floor(state.resources.gold||0).toLocaleString("en-US"));
    setText("res-food",Math.floor(state.resources.food||0).toLocaleString("en-US"));
    document.querySelectorAll("[data-resource-value]").forEach(node=>{const key=node.dataset.resourceValue;if(key in state.resources){const next=Math.floor(state.resources[key]||0).toLocaleString("en-US");if(node.textContent!==next)node.textContent=next;}});
}
function renderResourceIncome(){
    setText("wood-income",income(state.incomeThisTick.wood));
    setText("stone-income",income(state.incomeThisTick.stone));
    setText("gold-income",income(state.incomeThisTick.gold));
    setText("food-income",income(state.incomeThisTick.food));
    document.querySelectorAll("[data-resource-income]").forEach(node=>{
        const value=Number(state.incomeThisTick?.[node.dataset.resourceIncome]||0);
        // One tick's income is zero between most payouts, so a printed "±0"
        // here claimed "level" about a resource that was plainly rising. The
        // steady case is told by the ambition hint instead; a zero flow stays
        // quiet, exactly as it did before 12:00.
        if(node.textContent!==income(value))node.textContent=income(value);
        node.classList.toggle("is-positive",value>0);
        node.classList.toggle("is-negative",value<0);
    });
}
let lastMoraleWidth="";
function renderMoraleHud(){
    const bar=document.getElementById("morale-bar");
    if(bar){
        const width=Math.max(0,Math.min(100,state.morale))+"%";
        if(width!==lastMoraleWidth){lastMoraleWidth=width;bar.style.width=width;}
        bar.classList.toggle("is-low",state.morale<30);
    }
    setText("morale-value",Math.floor(state.morale));
}
function renderScenarioHud(){
    const hud=document.getElementById("scenario-hud");
    if(!hud)return;
    const scenario=getScenarioSnapshot();
    hud.classList.toggle("hidden",!scenario.visible);
    if(!scenario.visible){
        setText("scenario-hud-name","FREE REALM");
        setText("scenario-hud-progress","");
        hud.removeAttribute("data-status");
        return;
    }
    hud.dataset.status=scenario.status;
    setText("scenario-hud-name",scenario.name.toUpperCase());
    // The header calendar already shows the current season and year. Name this
    // one as the deadline, otherwise "16 / 150 food · SPRING · YEAR 2" reads like
    // the date the player is in and contradicts the calendar beside it.
    setText("scenario-hud-progress",(scenario.status==="won"?"COMPLETE":scenario.status==="failed"?"FAILED":scenario.progressLabel)+" · DUE "+scenario.deadlineShort);
    const label="Scenario "+scenario.name+": "+scenario.objectiveLabel+" Current "+scenario.progressLabel+", "+scenario.statusLabel+". Open the realm panel.";
    if(hud.getAttribute("aria-label")!==label)hud.setAttribute("aria-label",label);
}
function renderWorldLabels(){
    setText("season",SEASONS[state.seasonIndex]||SEASONS[0]);setText("year","YEAR "+state.year);
    const now=performance.now();
    if(now-lastTickTextAt>=1000){lastTickTextAt=now;setText("tick-count",state.tick.toLocaleString("en-US"));}
    setText("kingdom-name","THE REALM OF "+state.kingdomName);
    setText("stage-realm",state.kingdomName||"ELDRIA");setText("minimap-realm",state.kingdomName||"ELDRIA");
    setText("player-name",state.playerName||"GUEST");
}
function renderHousingHud(){
    const housing=getHousingSnapshot();
    document.querySelectorAll("[data-population]").forEach(node=>{const next=String(housing.population);if(node.textContent!==next)node.textContent=next;});
    const pop=document.getElementById("population");if(pop)setHTML(pop,"POP <strong>"+housing.population+"</strong> / "+housing.capacity+" · "+housing.available+" FREE");
    setText("population-capacity",housing.capacity?" / "+housing.capacity:"");
}
function renderCardHud(){
    const card=state.currentCard,cardPanel=document.getElementById("card-container");
    if(card){
        cardPanel?.classList.remove("is-empty");
        const cardArt=document.getElementById("card-icon");
        if(cardArt){
            const sprite=cardSprite(card.group);
            if(sprite!==lastCardSprite){
                lastCardSprite=sprite;
                cardArt.innerHTML='<svg viewBox="0 0 64 64" aria-hidden="true"><use href="assets/royal-card-atlas.svg#'+sprite+'"></use></svg>';
            }
        }
        setText("card-name",card.name);setText("card-desc",card.desc);
        ["wood","stone","gold","food"].forEach(key=>updateCost("card-cost-"+key,card.cost?.[key]||0));
        const affordable=hasResourcesFor(card.cost);
        cardPanel?.classList.toggle("is-unavailable",!affordable);
        if(cardPanel&&cardPanel.getAttribute("aria-label")!=="Drag or tap "+card.name+" onto a valid map tile")cardPanel.setAttribute("aria-label","Drag or tap "+card.name+" onto a valid map tile");
    }else{
        cardPanel?.classList.add("is-empty");
        cardPanel?.classList.remove("is-unavailable");
        if(cardPanel&&cardPanel.getAttribute("aria-label")!=="No card selected yet")cardPanel.setAttribute("aria-label","No card selected yet");
        lastCardSprite="";
        setText("card-icon","—");setText("card-name","NO CARD SELECTED");setText("card-desc","Open the Cards tab to draw a card when you want one.");const handCount=Array.isArray(state.hand)?state.hand.length:0;setText("card-empty-hint",handCount>0?"Select a card in your hand to inspect its cost, then drag or tap it onto the map.":"Open the Cards tab to draw a card when you want one, then select it to inspect its cost.");
        ["wood","stone","gold","food"].forEach(key=>updateCost("card-cost-"+key,0));
    }
}
function renderViewHud(){
    const labels=["","LANDSCAPE","DISTRICTS","ROOFTOPS","INTERIORS","GROUND"];
    setText("zoom-level-name",labels[state.zoomLevel]||"ROOFTOPS");setText("zoom-value","×"+(state.zoom/(Number(state.renderScale)||1)).toFixed(2));
    const layerSelect=document.getElementById("map-layer-select");
    if(layerSelect&&layerSelect.value!==state.mapLayer)layerSelect.value=state.mapLayer||"terrain";
    renderMapLayerLegend();
    // The active tier was only a CSS class, so a screen reader could not tell
    // which zoom level the realm was showing. Publish it as a toggle state too.
    document.querySelectorAll(".zoom-preset").forEach(button=>{
        const active=Number(button.dataset.zoomLevel)===state.zoomLevel;
        button.classList.toggle("is-active",active);
        button.setAttribute("aria-pressed",String(active));
    });
    document.querySelectorAll(".speed-button").forEach(button=>button.classList.toggle("is-active",Number(button.dataset.speed)===state.gameSpeed));
    document.getElementById("pause-btn")?.classList.toggle("is-paused",state.isPaused);
    setText("pause-text",state.isPaused?"RESUME":"PAUSE");
}
function renderDynamicPanels(){
    renderTabContent();
    renderRealmEvent();
}
const UI_HUD_CHUNKS=Object.freeze([renderResourceValues,renderResourceIncome,renderMoraleHud,renderWorldLabels,renderScenarioHud,renderTopStatus,renderHousingHud,renderCardHud,renderRoomBonuses,renderAmbition,renderFirstSession,renderWinterHud,renderViewHud,renderDynamicPanels]);
let uiHudFrame=0,uiHudIndex=0,uiHudPending=false;
function runHudRefresh() {
    uiHudFrame = 0;
    const chunk = UI_HUD_CHUNKS[uiHudIndex++];
    try{chunk();}catch(error){console.error(error);}
    if (uiHudIndex < UI_HUD_CHUNKS.length) {
        uiHudFrame = setTimeout(runHudRefresh, 0);
        return;
    }
    if (uiHudPending) {
        uiHudPending = false;
        uiHudIndex = 0;
        uiHudFrame = setTimeout(runHudRefresh, 0);
    }
}
// The first HUD pass is deterministic setup for the realm that is already
// loaded. Run it while the start overlay still covers the stage instead of
// letting a dozen setTimeout chunks compete with the first gameplay frames.
export function renderInitialUI() {
    if (!state.hasStarted) return;
    for (const chunk of UI_HUD_CHUNKS) {
        try { chunk(); } catch (error) { console.error(error); }
    }
}

export function renderUI() {
    if (!state.hasStarted) return;
    if (uiHudFrame) { uiHudPending = true; return; }
    uiHudIndex = 0;
    // HUD chunks used to share the animation frame with drawWorld. A heavy
    // chunk (inventory, trade, event panels) then extended the frame by up to
    // its full DOM cost. Run one chunk per task between frames instead; the
    // visible refresh cadence is unchanged, but the world frame keeps its
    // budget and Long Task attribution stops at the chunk itself.
    uiHudFrame = setTimeout(runHudRefresh, 0);
}
const resourceFamilyLegendItems=Object.values(BIOME_RESOURCE_MAP_FAMILIES).map(family=>["map-swatch--res-"+family.id,family.label]);
const HAZARD_MAP_LEGEND=Object.freeze({
    label:"HAZARD TERRAIN",
    items:[["map-swatch--hazard-burnt","Burnt woodland"],["map-swatch--hazard-flooded","Flooded ground"],["map-swatch--hazard-lava","Lava field"],["map-swatch--hazard-lost","Lost ground"],["map-swatch--hazard-corruption","Corrupted ground"]],
    note:"Saved terrain conversion. Lava and lost ground are permanently impassable; floodwater blocks for the year and cuts roads; burnt tiles lose timber capacity. The same marks drive movement, gathering and the resource survey."
});
const MAP_LAYER_LEGENDS=Object.freeze({
    resources:{
        label:"RESOURCE SURVEY",
        items:[["map-swatch--forest","Forest stock"],["map-swatch--stone","Stone stock"],["map-swatch--fertile","Fertile land"]],
        note:"Sampled from explored map tiles. Squares show relative forest stock, diamonds show stone, and gold points mark fertile land."
    },
    fertility:{
        label:"FERTILITY SURVEY",
        items:[["map-swatch--low","Low"],["map-swatch--mid","Moderate"],["map-swatch--high","High"]],
        note:"Shading reads the generated fertility value of each explored map tile. It is not a crop forecast."
    },
    roads:{
        label:"ROAD NETWORK",
        items:[["map-swatch--dirt","Dirt road"],["map-swatch--gravel","Gravel road"],["map-swatch--stone-road","Stone road"]],
        note:"Highlights every explored road tile in the real road network. The same routes are used by resident pathfinding."
    },
    services:{
        label:"SERVICE COVERAGE",
        items:[["map-swatch--water","Water"],["map-swatch--social","Social life"],["map-swatch--safety","Safety"],["map-swatch--health","Health"]],
        note:"Circles are drawn from operating service buildings only. A building under construction, without staff or without supplies covers no households."
    },
    logistics:{
        label:"LOGISTICS ROUTES",
        items:[["map-swatch--carrier","Carrier"],["map-swatch--warehouse","Warehouse"],["map-swatch--job","Delivery job"]],
        note:"Routes are drawn from the current delivery jobs. Dashed segments are blocked or waiting; moving carriers show the goods they actually haul."
    },
    fields:{
        label:"FIELD SEASONS",
        items:[["map-swatch--fallow","Fallow"],["map-swatch--sown","Sown"],["map-swatch--growing","Growing"],["map-swatch--ripe","Ripe"]],
        note:"Field colours read the persisted field stage. Harvest depends on the current season and farm labour."
    },
    water:{
        label:"WATER AND FLOOD",
        items:[["map-swatch--hydro-water","Water body"],["map-swatch--hydro-wet","Wetland"],["map-swatch--hydro-flood","Seasonal flood-risk band"],["map-swatch--hydro-active","Active floodwater"],["map-swatch--hydro-surge","Coastal storm surge"],["map-swatch--hydro-ice","Ice"],["map-swatch--hydro-work","Water work"]],
        note:"Reads the derived hydrology grid: current lake and river water, wetland, the ochre seasonal flood-risk band, the blue active-floodwater depth footprint, the cold-blue coastal storm-surge layer and ice, plus a dot for every standing water work. A spilling lake feeds the same active footprint as a river flood. Surge water drains over its bounded duration and leaves salt in the province ledger. No simulation state is changed by the overlay."
    },
    biomes:{
        label:"BIOME ATLAS",
        items:[["map-swatch--biome","Surveyed region"],["map-swatch--forest-point","Forest point"],["map-swatch--rare","Rare deposit"],...resourceFamilyLegendItems],
        note:"Region colour is washed with the current season. Survey bars, resources, refuges, units, cities and selection rings stay above the wash. Forest points and rare deposits obey survey visibility."
    }
});
let lastMapLayerLegend="";
function renderMapLayerLegend(){
    const legend=document.getElementById("map-layer-legend");
    if(!legend)return;
    const season=Math.max(0,Math.min(3,Number(state.seasonIndex)||0));
    const key=(state.hazardOverlay?"hazard|":"")+state.mapLayer+(state.mapLayer==="biomes"?"|"+season:"");
    if(lastMapLayerLegend===key)return;
    lastMapLayerLegend=key;
    const data=state.hazardOverlay?HAZARD_MAP_LEGEND:MAP_LAYER_LEGENDS[state.mapLayer];
    if(!data){legend.classList.add("hidden");legend.innerHTML="";return;}
    legend.classList.remove("hidden");
    const seasonItem=state.mapLayer==="biomes"&&!state.hazardOverlay
        ?'<span class="map-legend-item map-legend-season" title="The whole atlas takes this seasonal tint; markers and selection stay above it"><i class="map-swatch" style="background:'+esc((BIOME_SEASONAL_TINTS.meadow||[])[season]||"#8fbf6a")+'"></i>'+esc(SEASONS[season])+' SEASONAL FACE</span>'
        :"";
    legend.innerHTML='<strong>'+esc(data.label)+'</strong>'+seasonItem+data.items.map(([swatch,label])=>'<span class="map-legend-item"><i class="map-swatch '+swatch+'"></i>'+esc(label)+'</span>').join("")+'<small>'+esc(data.note)+'</small>';
}
export function setupMapViewControls(){
    const select=document.getElementById("map-layer-select");
    if(!select)return;
    if(!select.value)select.value=state.mapLayer||"terrain";
    state.mapLayer=select.value;
    select.addEventListener("change",()=>{
        state.mapLayer=select.value||"terrain";
        renderMapLayerLegend();
    });
    renderMapLayerLegend();
}
