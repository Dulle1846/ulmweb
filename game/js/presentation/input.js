// Pointer camera, card placement and modal interaction bindings.
import { WORLD_W,WORLD_H,CELL } from "../core/config.js";
import { state } from "../core/state.js";
import { clampCamera,centerCamera,applyZoomDelta,screenToWorld,setZoomLevel,setZoomTarget,jumpCameraToTile,jumpCameraToKnownPlace,returnToSettlement,worldMinZoom } from "./camera.js";
import { ZOOM_PRESETS } from "../core/zoom-model.js";
import { updateMinimap,toggleMinimapViewMode,minimapPlaceAtFraction,minimapTileAtFraction,syncMinimapControlLabels } from "./rendering/minimap.js";
import { placeCurrentCard,skipCard,getCardPlacementPreview,selectCard,resolveCardPlacement,cardPlacementReasonText } from "../systems/cards.js";
import { resolveEventChoice } from "../systems/events.js";
import { executeTrade, executeGoodTrade } from "../systems/market.js";
import { createParticle } from "./rendering/particles.js";
import { showBigMessage,renderUI,syncOpenTradeQuotes } from "./rendering/ui.js";
import { distance } from "../core/utils.js";
import { getRoadBuildMode,getRoadCount,getRoadRouteStart,setRoadRouteStart,clearRoadRouteStart,placeBridge,placeRoad,removeRoad } from "../systems/roads.js";
import { buildRoadNetwork } from "../systems/road-network.js";
import { isWorkshopOpen,handleWorkshopClick,cancelWorkshopTool,closeWorkshop } from "./build-mode.js";
import { placeDirectBuilding,constructionStatus,canPlaceBuilding } from "../systems/construction.js";
import { buildingName } from "./rendering/building-art.js";
import { cancelBuildPlacement } from "./build-ui.js";
import { mapKeyboardIntent, mapModifiedKeyboardIntent, isInteractiveTarget, isTextEntryTarget, mapInputBlockedFor, roadModePaintsOnDrag } from "./keyboard-map.js";
import { frontierEnabled, FRONTIER_LIMIT } from "../world/frontier.js";

export function setupInput(){
    const canvas=state.canvas;
    const cardContainer=document.getElementById("card-container");
    const dragGhost=document.getElementById("card-drag-ghost");
    const placementStatus=document.getElementById("placement-status");
    // The placement banner is hidden below 560 px (css/hud-v3.css), so on a
    // phone the outcome of a road or building tap reached the player only as a
    // small tile change. Write the banner as before, and repeat the same words
    // as a toast whenever the banner is not on screen.
    function announcePlacement(text,valid){
        if(placementStatus){
            placementStatus.textContent=text;
            if(valid===undefined)delete placementStatus.dataset.valid;
            else placementStatus.dataset.valid=String(Boolean(valid));
        }
        if(!placementStatus||placementStatus.offsetParent===null)showToast(text);
    }
    let isPanning=false,pointerMoved=false,lastX=0,lastY=0,startX=0,startY=0;
    let cardPointerId=null,lastPinchDistance=0,cardPreviewFrame=0,pendingCardPointer=null,lastRoadTileKey=null;
    // Keyboard panning ends after the last key, not on pointerup. One timer
    // owns the settle window so repeated keys do not leave the map in pan LOD.
    let keyboardPanSettle=0;
    // Hovering the mouse inside the viewport edge band pans on the same camera
    // path as wheel, drag and keyboard. The band is measured from the viewport
    // edges in CSS pixels, so HUD overlays and the margin around the canvas
    // participate wherever the pointer rests. The camera delta uses the active
    // render scale so DPR 1 and DPR 2 profiles move by the same CSS distance.
    const EDGE_PAN_BAND_PX=26;
    const EDGE_PAN_SPEED_CSS=420;
    const edgePan={pointer:null,frame:0,lastTime:0,active:false};
    function isEdgePanAllowed(){
        if(!state.hasStarted||state.gameOver)return false;
        if(isPanning||cardPointerId!==null||document.hidden)return false;
        if(document.body.classList.contains("ui-modal-open"))return false;
        return !isMapInputBlocked();
    }
    function edgePanVector(){
        const pointer=edgePan.pointer;
        if(!pointer||!isEdgePanAllowed())return null;
        const width=Number(window.innerWidth)||0,height=Number(window.innerHeight)||0;
        if(width<=0||height<=0)return null;
        const x=pointer.x,y=pointer.y;
        if(x<0||x>width||y<0||y>height)return null;
        const strengthAt=distance=>distance<EDGE_PAN_BAND_PX?(EDGE_PAN_BAND_PX-distance)/EDGE_PAN_BAND_PX:0;
        const rawX=strengthAt(width-x)-strengthAt(x);
        const rawY=strengthAt(height-y)-strengthAt(y);
        const magnitude=Math.hypot(rawX,rawY);
        if(magnitude<=0.001)return null;
        // Normalize the diagonal so corner pans are not faster than edge pans.
        const strength=Math.min(1,magnitude);
        return {x:rawX/magnitude*strength,y:rawY/magnitude*strength};
    }
    function stopEdgePan(releasePan=true){
        if(edgePan.frame){cancelAnimationFrame(edgePan.frame);edgePan.frame=0;}
        edgePan.lastTime=0;
        if(edgePan.active){
            edgePan.active=false;
            if(releasePan&&!isPanning)state.mapPanning=false;
        }
    }
    function edgePanTick(timestamp){
        edgePan.frame=0;
        const vector=edgePanVector();
        if(!vector){stopEdgePan();return;}
        if(!edgePan.active){
            edgePan.active=true;
            state.mapPanning=true;
            edgePan.lastTime=timestamp;
        }
        const dt=Math.min(50,Math.max(0,timestamp-edgePan.lastTime))/1000;
        edgePan.lastTime=timestamp;
        if(dt>0){
            const scale=state.renderScale||1;
            state.zoomAnchor=null;
            state.camera.x+=vector.x*EDGE_PAN_SPEED_CSS*dt*scale;
            state.camera.y+=vector.y*EDGE_PAN_SPEED_CSS*dt*scale;
            clampCamera();
        }
        edgePan.frame=requestAnimationFrame(edgePanTick);
    }
    function updateEdgePan(){
        if(!edgePanVector()){stopEdgePan();return;}
        if(!edgePan.frame){
            edgePan.lastTime=0;
            edgePan.frame=requestAnimationFrame(edgePanTick);
        }
    }
    function clearEdgePointer(){
        edgePan.pointer=null;
        stopEdgePan();
    }
    window.addEventListener("pointermove",event=>{
        if(event.pointerType==="touch")return;
        // The minimap is an interactive control, not a camera edge zone.
        // Hovering or clicking its markers must never start an edge pan.
        if(event.target instanceof Element&&event.target.closest(".minimap-frame")){
            clearEdgePointer();
            return;
        }
        edgePan.pointer={x:event.clientX,y:event.clientY};
        updateEdgePan();
    });
    window.addEventListener("pointerleave",clearEdgePointer);
    window.addEventListener("blur",clearEdgePointer);
    document.documentElement.addEventListener("mouseleave",clearEdgePointer);
    document.addEventListener("visibilitychange",()=>{if(document.hidden)clearEdgePointer();});

    canvas.addEventListener("wheel",event=>{
        event.preventDefault();
        const rect=canvas.getBoundingClientRect();
        applyZoomDelta(event.deltaY,event.clientX-rect.left,event.clientY-rect.top);
    },{passive:false});

    // Pointer capture keeps a drag alive when the cursor leaves the canvas or
    // passes over a HUD plaque, which plain mousemove listeners did not.
    canvas.addEventListener("pointerdown",event=>{
        if(event.pointerType==="touch"||event.button!==0)return;
        stopEdgePan(false);
        isPanning=true;state.mapPanning=true;pointerMoved=false;lastRoadTileKey=null;
        lastX=startX=event.clientX;lastY=startY=event.clientY;
        try{canvas.setPointerCapture(event.pointerId);}catch{}
        if(roadModePaintsOnDrag(getRoadBuildMode()))paintRoadAtScreen(event);
    });
    canvas.addEventListener("pointermove",event=>{
        if(!isPanning||event.pointerType==="touch")return;
        const dx=event.clientX-lastX,dy=event.clientY-lastY;
        if(Math.hypot(event.clientX-startX,event.clientY-startY)>4)pointerMoved=true;
        // Route mode is click-start/click-destination, not a brush. Dragging
        // pans the map so a long cross-chunk destination can be reached while
        // the route start stays armed. Paint and remove modes are unchanged.
        if(roadModePaintsOnDrag(getRoadBuildMode())){
            if(pointerMoved)paintRoadAtScreen(event);
            lastX=event.clientX;lastY=event.clientY;
            return;
        }
        if(dx||dy){const scale=state.renderScale||1;state.zoomAnchor=null;state.camera.x-=dx*scale;state.camera.y-=dy*scale;clampCamera();}
        lastX=event.clientX;lastY=event.clientY;
    });
    const endPointerPan=event=>{
        if(event.pointerType==="touch")return;
        if(isPanning&&!pointerMoved&&event.button===0)clickOnCanvas(event);
        isPanning=false;state.mapPanning=false;lastRoadTileKey=null;
        try{if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);}catch{}
    };
    canvas.addEventListener("pointerup",endPointerPan);
    canvas.addEventListener("pointercancel",event=>{
        isPanning=false;state.mapPanning=false;lastRoadTileKey=null;
        try{if(canvas.hasPointerCapture(event.pointerId))canvas.releasePointerCapture(event.pointerId);}catch{}
    });
    canvas.addEventListener("contextmenu",event=>{event.preventDefault();clickOnCanvas(event);});

    canvas.addEventListener("touchstart",event=>{
        event.preventDefault();
        clearEdgePointer();
        if(event.touches.length===1){
            const touch=event.touches[0];isPanning=true;state.mapPanning=true;pointerMoved=false;lastRoadTileKey=null;
            lastX=startX=touch.clientX;lastY=startY=touch.clientY;lastPinchDistance=0;
            if(roadModePaintsOnDrag(getRoadBuildMode()))paintRoadAtScreen(touch);
        }else if(event.touches.length===2){
            const [a,b]=event.touches;
            lastPinchDistance=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);isPanning=false;state.mapPanning=false;
            // A pinch is a gesture, never a tap. Without this the final
            // touchend would click the map and could start a direct build.
            pointerMoved=true;
        }
    },{passive:false});
    canvas.addEventListener("touchmove",event=>{
        event.preventDefault();
        if(event.touches.length===1&&isPanning){
            const touch=event.touches[0],dx=touch.clientX-lastX,dy=touch.clientY-lastY;
            if(Math.hypot(touch.clientX-startX,touch.clientY-startY)>5)pointerMoved=true;
            if(roadModePaintsOnDrag(getRoadBuildMode())){
                if(pointerMoved)paintRoadAtScreen(touch);
                lastX=touch.clientX;lastY=touch.clientY;
                return;
            }
            const scale=state.renderScale||1;
            state.zoomAnchor=null;state.camera.x-=dx*scale;state.camera.y-=dy*scale;clampCamera();
            lastX=touch.clientX;lastY=touch.clientY;
        }else if(event.touches.length===2){
            const [a,b]=event.touches;
            const distanceNow=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
            if(lastPinchDistance>0&&distanceNow>0){
                const rect=canvas.getBoundingClientRect();
                // Scale with the gesture, not with wheel delta: doubling the
                // finger distance doubles the zoom target.
                const scale=state.renderScale||1;
                setZoomTarget((state.zoomTarget/scale)*(distanceNow/lastPinchDistance),(a.clientX+b.clientX)/2-rect.left,(a.clientY+b.clientY)/2-rect.top);
            }
            lastPinchDistance=distanceNow;
        }
    },{passive:false});
    canvas.addEventListener("touchend",event=>{
        if(event.touches.length===0){
            if(isPanning&&!pointerMoved)clickOnCanvas({clientX:lastX,clientY:lastY});
            isPanning=false;state.mapPanning=false;lastPinchDistance=0;lastRoadTileKey=null;
        }else if(event.touches.length===1){
            const touch=event.touches[0];lastX=startX=touch.clientX;lastY=startY=touch.clientY;isPanning=true;state.mapPanning=true;lastPinchDistance=0;
        }
    });
    canvas.addEventListener("touchcancel",()=>{
        // A cancelled gesture must not keep a stale pan or pinch anchor.
        isPanning=false;state.mapPanning=false;lastPinchDistance=0;lastRoadTileKey=null;
    });

    function beginCardDrag(event,cardId){
        if(event.button!==0||!cardId||state.gameOver||state.isPaused||isWorkshopOpen()||state.directBuildType)return;
        if(!selectCard(cardId))return;
        event.preventDefault();
        clearEdgePointer();
        cardPointerId=event.pointerId;
        cardContainer?.classList.add("is-dragging");
        document.body.classList.add("card-dragging");
        dragGhost?.classList.add("is-visible");
        const card=state.currentCard;
        document.getElementById("drag-ghost-icon").textContent=card.icon;
        document.getElementById("drag-ghost-name").textContent=card.name;
        updateCardDrag(event);
        renderUI();
    }
    cardContainer?.addEventListener("pointerdown",event=>beginCardDrag(event,state.selectedCardInstanceId));

    window.addEventListener("pointermove",event=>{
        if(cardPointerId!==event.pointerId)return;
        pendingCardPointer={pointerId:event.pointerId,clientX:event.clientX,clientY:event.clientY};
        if(!cardPreviewFrame){
            cardPreviewFrame=requestAnimationFrame(()=>{
                cardPreviewFrame=0;
                const latest=pendingCardPointer;pendingCardPointer=null;
                if(latest&&cardPointerId===latest.pointerId)updateCardDrag(latest);
            });
        }
    });
    window.addEventListener("pointerup",event=>{
        if(cardPointerId!==event.pointerId)return;
        if(cardPreviewFrame)cancelAnimationFrame(cardPreviewFrame);
        cardPreviewFrame=0;pendingCardPointer=null;
        updateCardDrag(event);
        const rect=canvas.getBoundingClientRect();
        const inside=event.clientX>=rect.left&&event.clientX<=rect.right&&event.clientY>=rect.top&&event.clientY<=rect.bottom;
        // The hand dock and zoom/minimap controls overlay the canvas rectangle.
        // Releasing on one of those controls must never place the selected card.
        const releasedOnMap=document.elementFromPoint(event.clientX,event.clientY)===canvas;
        if(inside&&releasedOnMap&&!isWorkshopOpen()){
            const preview=state.cardPreview;
            if(preview?.valid){
                // The preview can be legal and the placement still fail, for
                // example when the stores moved while the card was dragging.
                if(placeCurrentCard(preview.tx,preview.ty))showToast("CARD PLACED");
                else showToast("THE CARD COULD NOT BE PLACED THERE");
            }else if(preview&&preview.reason){
                // A crowded release is not a dead end: the nearest free site in
                // reach is used, and the player is told that the card moved.
                const nearby=preview.reason==="SPACE OCCUPIED"?resolveCardPlacement(preview.tx,preview.ty):null;
                if(nearby?.ok&&placeCurrentCard(nearby.tx,nearby.ty)){
                    showToast("SPACE TAKEN · CARD PLACED NEARBY");
                    if(placementStatus){placementStatus.textContent="CARD PLACED NEARBY";delete placementStatus.dataset.valid;}
                }else{
                    // A refused release must name the problem in plain words,
                    // and point at the DISCARD control that ends the attempt.
                    const reason=nearby?.ok?"THE CARD COULD NOT BE PLACED THERE":(nearby?.reason||cardPlacementReasonText(preview.reason));
                    const refusal=state.currentCard?reason+" · DISCARD TO CLEAR IT":reason;
                    showToast(refusal);
                    if(placementStatus){placementStatus.textContent=refusal;placementStatus.dataset.valid="false";}
                }
            }
        }
        endCardDrag();
        renderUI();
    });
    window.addEventListener("pointercancel",event=>{if(cardPointerId===event.pointerId)endCardDrag();});

    function updateCardDrag(event){
        if(!canvas)return;
        const rect=canvas.getBoundingClientRect();
        const inside=event.clientX>=rect.left&&event.clientX<=rect.right&&event.clientY>=rect.top&&event.clientY<=rect.bottom;
        if(dragGhost){dragGhost.style.left=(event.clientX+18)+"px";dragGhost.style.top=(event.clientY+18)+"px";}
        if(inside){
            const world=screenToWorld(event.clientX-rect.left,event.clientY-rect.top);
            state.cardPreview=getCardPlacementPreview(Math.floor(world.x),Math.floor(world.y));
        }else state.cardPreview=null;
        if(placementStatus){
            placementStatus.textContent=state.cardPreview?(state.cardPreview.valid?"RELEASE TO BUILD":cardPlacementReasonText(state.cardPreview.reason)):"DROP ON THE WORLD MAP";
            if(state.cardPreview)placementStatus.dataset.valid=String(state.cardPreview.valid);
            else delete placementStatus.dataset.valid;
        }
    }
    function endCardDrag(){
        if(cardPreviewFrame)cancelAnimationFrame(cardPreviewFrame);
        cardPreviewFrame=0;pendingCardPointer=null;
        cardPointerId=null;state.cardPreview=null;
        cardContainer?.classList.remove("is-dragging");
        document.body.classList.remove("card-dragging");
        dragGhost?.classList.remove("is-visible");
        if(placementStatus){
            placementStatus.textContent=state.currentCard
                ?"DRAG OR TAP THE SELECTED CARD ONTO THE MAP"
                :"CARD PLACED · SELECT ANOTHER CARD TO PLACE";
            delete placementStatus.dataset.valid;
        }
    }

    // Escape cancels a drag or closes the topmost dialog. The other shortcuts
    // mirror the visible controls so keyboard and switch users can play without
    // a pointer. Text entry, open dialogs and focused controls keep their own
    // key handling.
    // Capture before any document-level handler: the gate is modal, so M must
    // not toggle music and Escape must not close a panel underneath it.
    document.addEventListener("keydown",event=>{
        if(realmGateOpen()){
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    },true);
    window.addEventListener("keydown",event=>{
        // A load holds a full-screen gate while the first raster settles. No
        // shortcut, pause toggle or load request may reach the realm under it.
        if(realmGateOpen()){
            event.preventDefault();
            return;
        }
        if(event.key==="Escape"){
            if(cardPointerId!==null)endCardDrag();
            if(state.buildTool){cancelWorkshopTool();return;}
            if(isWorkshopOpen()){closeWorkshop();return;}
            if(state.directBuildType||getRoadBuildMode()){cancelBuildPlacement();return;}
            closeTopModal();
            return;
        }
        // Home returns the camera to the player's settlement from anywhere on
        // the endless map, mirroring the visible minimap home control.
        if(event.key==="Home"&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.repeat&&!isInteractiveTarget(event.target)&&!isMapInputBlocked()){
            event.preventDefault();
            returnToSettlement({source:'home-key'});
            updateMinimap();
            return;
        }
        // Pause must remain reachable while a control owns focus. A keyboard
        // player lands on buttons constantly; hiding P behind the interactive
        // guard made the world impossible to stop without tabbing to the header.
        // Text entry and modifier shortcuts keep their own handling.
        const pauseIntent=mapKeyboardIntent(event.key);
        if(pauseIntent?.togglePause&&!event.ctrlKey&&!event.metaKey&&!event.altKey&&!event.repeat&&!isTextEntryTarget(event.target)){
            event.preventDefault();
            togglePause();
            return;
        }
        if(isInteractiveTarget(event.target))return;
        const modifiedIntent=mapModifiedKeyboardIntent(event.key,event);
        if(modifiedIntent){
            event.preventDefault();
            if(event.repeat||isMapInputBlocked())return;
            if(modifiedIntent.save)document.getElementById("save-btn")?.click();
            else if(modifiedIntent.load)document.getElementById("load-btn")?.click();
            return;
        }
        if(event.ctrlKey||event.metaKey||event.altKey)return;
        if(isMapInputBlocked())return;
        const intent=mapKeyboardIntent(event.key);
        if(!intent)return;
        if(intent.place){
            if(event.repeat||!state.currentCard)return;
            event.preventDefault();
            const centerX=canvas.clientWidth/2||canvas.width/((state.renderScale||1)*2);
            const centerY=canvas.clientHeight/2||canvas.height/((state.renderScale||1)*2);
            const world=screenToWorld(centerX,centerY);
            if(placeCurrentCard(Math.floor(world.x),Math.floor(world.y)))renderUI();
            return;
        }
        if(intent.togglePause||intent.help){
            if(event.repeat)return;
            event.preventDefault();
            if(intent.togglePause)togglePause();else showHelp();
            return;
        }
        if(intent.zoomLevel||intent.zoomDelta){
            if(event.repeat)return;
            event.preventDefault();
            if(intent.zoomLevel)setZoomLevel(intent.zoomLevel);
            else applyZoomDelta(intent.zoomDelta,canvas.clientWidth/2,canvas.clientHeight/2);
            return;
        }
        event.preventDefault();
        state.zoomAnchor=null;
        state.camera.x+=intent.panX;
        state.camera.y+=intent.panY;
        clampCamera();
        // Keyboard panning is a real camera move. Mark it so the renderer can
        // keep its cached detail and skip entities while the view moves, the
        // same way it already does for pointer drags. Pointer drags set the
        // flag on pointerdown; keyboard input had no owner for it.
        state.mapPanning=true;
        clearTimeout(keyboardPanSettle);
        // Keep the moving path while a movement key is held. The old 350 ms
        // timeout started from the last keydown, so one slow frame or a GC on
        // the weak profile could expire it between two auto-repeat events. The
        // next frame then started the full settled path (overlay build,
        // carriers, minimap) in the middle of the pan and made the hitch worse.
        // Key-up arms the real settle; this long fallback only covers a lost
        // key-up.
        keyboardPanSettle=setTimeout(()=>{ state.mapPanning=false; },5000);
    });
    // A released movement key ends the move after the same short settle used
    // by pointer input. Without this the 1200 ms fallback would leave the map
    // in its moving path for over a second after a tap.
    window.addEventListener("keyup",event=>{
        const intent=mapKeyboardIntent(event.key);
        if(!intent||(!intent.panX&&!intent.panY))return;
        clearTimeout(keyboardPanSettle);
        keyboardPanSettle=setTimeout(()=>{ state.mapPanning=false; },350);
    });

    document.getElementById("pause-btn")?.addEventListener("click",togglePause);
    document.getElementById("speed-0-5")?.addEventListener("click",()=>setSpeed(0.5));
    document.getElementById("speed-1")?.addEventListener("click",()=>setSpeed(1));
    document.getElementById("speed-2")?.addEventListener("click",()=>setSpeed(2));
    document.getElementById("speed-4")?.addEventListener("click",()=>setSpeed(4));
    const zoomCenterX=()=>canvas.clientWidth/2||canvas.width/((state.renderScale||1)*2);
    const zoomCenterY=()=>canvas.clientHeight/2||canvas.height/((state.renderScale||1)*2);
    // The endless frontier lets a player pan thousands of tiles from the
    // settlement and the camera position is saved with the realm. Cards,
    // buildings and roads all live in the realm grid, so without one way back
    // every placement click answered "that ground is outside your realm" with
    // no road home. This is that road, one click, no new system.
    document.getElementById("center-realm")?.addEventListener("click",()=>{
        centerCamera();
        renderUI();
        document.dispatchEvent(new CustomEvent("kac:center-realm"));
    });
    // Minimap navigation: clicking a marker jumps to that known place; clicking
    // open map ground moves the camera to the picked tile (also in the regional
    // overview, so far-away known places are one click away).
    const minimapCanvas=document.getElementById("minimap");
    function minimapFraction(event){
        if(!minimapCanvas)return null;
        const rect=minimapCanvas.getBoundingClientRect();
        if(rect.width<=0||rect.height<=0)return null;
        return {fx:(event.clientX-rect.left)/rect.width,fy:(event.clientY-rect.top)/rect.height};
    }
    function jumpFromMinimap(event){
        if(realmGateOpen()||document.body.classList.contains("ui-modal-open"))return;
        const fraction=minimapFraction(event);
        if(!fraction||fraction.fx<0||fraction.fx>1||fraction.fy<0||fraction.fy>1)return;
        const place=minimapPlaceAtFraction(fraction.fx,fraction.fy);
        let moved=false;
        if(place){
            moved=jumpCameraToKnownPlace(place.id,{source:'minimap-place'});
            if(moved)showToast("JUMPED TO "+String(place.label||'PLACE').toUpperCase());
        }else{
            const tile=minimapTileAtFraction(fraction.fx,fraction.fy);
            if(tile){
                moved=jumpCameraToTile(tile.tx,tile.ty,{source:'minimap'});
                if(moved)showToast("CAMERA TO "+tile.tx+", "+tile.ty);
            }
        }
        if(moved){updateMinimap();renderUI();}
    }
    minimapCanvas?.addEventListener("pointerdown",event=>{event.stopPropagation();});
    minimapCanvas?.addEventListener("click",jumpFromMinimap);
    document.getElementById("minimap-view-toggle")?.addEventListener("click",()=>{
        toggleMinimapViewMode();
        renderUI();
    });
    document.getElementById("minimap-home")?.addEventListener("click",()=>{
        returnToSettlement({source:'minimap-home'});
        updateMinimap();
        renderUI();
    });
    syncMinimapControlLabels();
    document.getElementById("zoom-in")?.addEventListener("click",()=>applyZoomDelta(-100,zoomCenterX(),zoomCenterY()));
    document.getElementById("zoom-out")?.addEventListener("click",()=>applyZoomDelta(100,zoomCenterX(),zoomCenterY()));
    document.querySelectorAll(".zoom-preset").forEach(button=>button.addEventListener("click",()=>{
        const level=Number(button.dataset.zoomLevel);
        setZoomLevel(level);
        // The endless world stops the camera short of the landscape preset, so a
        // press on "1" looked like a dead button: the view stayed on districts
        // and nothing said why. Say it.
        if(frontierEnabled()&&(ZOOM_PRESETS[level-1]||0)<worldMinZoom()){
            const note="WIDEST VIEW · THE ENDLESS WORLD STOPS AT DISTRICTS";
            showToast(note);
            const status=document.getElementById("placement-status");
            if(status)status.textContent=note;
        }
    }));
    document.getElementById("skip-card-btn")?.addEventListener("click",()=>{skipCard();renderUI();});
    document.getElementById("help-btn")?.addEventListener("click",showHelp);
    document.getElementById("tab-0")?.addEventListener("click",()=>switchTab(0));
    document.getElementById("tab-1")?.addEventListener("click",()=>switchTab(1));
    document.getElementById("tab-2")?.addEventListener("click",()=>switchTab(2));
    // Arrow/Home/End move between the three information tabs as a real tablist.
    // Only three buttons are ever scanned, so this stays cheaper than one frame.
    document.querySelector(".tabs")?.addEventListener("keydown",event=>{
        const tabs=[...document.querySelectorAll(".tabs [role='tab']")];
        const current=tabs.indexOf(document.activeElement);
        if(current<0||event.ctrlKey||event.metaKey||event.altKey)return;
        let next=-1;
        if(event.key==="Home")next=0;
        else if(event.key==="End")next=tabs.length-1;
        else if(event.key==="ArrowRight")next=(current+1)%tabs.length;
        else if(event.key==="ArrowLeft")next=(current-1+tabs.length)%tabs.length;
        if(next<0||!tabs[next])return;
        event.preventDefault();
        tabs[next].focus({preventScroll:true});
        switchTab(next);
    });
    document.getElementById("big-message")?.addEventListener("click",()=>document.getElementById("big-message").classList.add("hidden"));
    document.getElementById("big-message-close")?.addEventListener("click",event=>{event.stopImmediatePropagation();document.getElementById("big-message").classList.add("hidden");});

    document.getElementById("tab-content")?.addEventListener("click",event=>{
        const trade=event.target.closest("[data-trade]");
        if(trade){
            const result=trade.dataset.good
                ? executeGoodTrade(trade.dataset.partner,trade.dataset.good,trade.dataset.trade,Number(trade.dataset.quantity))
                : executeTrade(trade.dataset.partner,trade.dataset.resource,trade.dataset.trade,Number(trade.dataset.quantity));
            showToast(result.ok?(trade.dataset.good?"GOODS TRADE COMPLETED":"TRADE COMPLETED"):result.reason);
            // renderUI() rebuilds the market rows. Restore the same trade button
            // so Enter does not silently drop a keyboard player back to <body>.
            const signature={trade:trade.dataset.trade,good:trade.dataset.good||"",resource:trade.dataset.resource||"",partner:trade.dataset.partner||"",quantity:trade.dataset.quantity||""};
            renderUI();
            const row=[...document.querySelectorAll("#tab-content [data-trade]")].find(button=>
                button.dataset.trade===signature.trade&&(button.dataset.good||"")===signature.good&&
                (button.dataset.resource||"")===signature.resource&&(button.dataset.partner||"")===signature.partner&&
                (button.dataset.quantity||"")===signature.quantity);
            (row||document.getElementById("tab-0"))?.focus({preventScroll:true});
        }
    });
    document.getElementById("realm-event-choices")?.addEventListener("click",event=>{
        const button=event.target.closest("[data-event-choice]");
        if(!button)return;
        const resolved=resolveEventChoice(Number(button.dataset.eventChoice));
        if(resolved){
            // Resolving clears the blocking event immediately. Do not wait for
            // the chunked HUD queue to reach renderRealmEvent: on a slow frame
            // the stale modal would otherwise stay over the realm for several
            // frames after the decision has already been applied.
            document.getElementById("realm-event-modal")?.classList.add("hidden");
            showToast("REALM ISSUE RESOLVED");
        }
        renderUI();
    });

    function roadTileFromScreen(event){
        const rect=canvas.getBoundingClientRect();
        const world=screenToWorld(event.clientX-rect.left,event.clientY-rect.top);
        return {x:Math.floor(world.x),y:Math.floor(world.y)};
    }
    function paintRoadAtScreen(event){
        const type=getRoadBuildMode();
        if(!type||type==="route"||state.gameOver||!state.hasStarted)return;
        if(state.isPaused){
            // Dragging while paused must not read as a broken road tool.
            if(placementStatus&&!/RESUME THE REALM/.test(placementStatus.textContent)){
                placementStatus.textContent="RESUME THE REALM TO LAY ROADS";
                showToast("RESUME THE REALM TO LAY ROADS");
            }
            return;
        }
        const {x,y}=roadTileFromScreen(event),key=x+":"+y;
        if(key===lastRoadTileKey)return;
        lastRoadTileKey=key;
        let result=type==="remove"?removeRoad(x,y):placeRoad(x,y,type);
        if(!result.ok&&type!=="remove"&&/deep water/i.test(String(result.reason||""))){
            // A road click on a river or lake shore places a real bridge when
            // the crossing is valid; open sea still explains why it refuses.
            result=placeBridge(x,y,type);
        }
        if(result.ok){
            const count=document.getElementById("road-count");
            if(count&&!result.upgraded)count.textContent=String(Math.max(0,Number(count.textContent||0)+(type==="remove"?-1:1)));
            announcePlacement(type==="remove"?"ROAD REMOVED · "+x+", "+y:result.structure==="bridge"?"BRIDGE PLACED · "+x+", "+y:type.toUpperCase()+" ROAD PLACED · "+x+", "+y);
            renderUI();
            // The road condition block is built with the road category, so it
            // kept saying NO ROADS after the first tile until the panel was
            // reopened. Tell it the network changed.
            window.dispatchEvent(new CustomEvent("kac:roads-changed"));
        }else if(result.reason!=="Road already exists here"){
            announcePlacement(String(result.reason||"THE ROAD COULD NOT BE LAID THERE").toUpperCase(),false);
        }
    }
    function planRoadRouteAt(tx,ty){
        const start=getRoadRouteStart();
        if(!start){
            setRoadRouteStart(tx,ty);
            if(placementStatus)placementStatus.textContent="ROUTE START · "+tx+", "+ty+" · CLICK DESTINATION · ESC TO CANCEL";
            showToast("ROUTE START SET · CLICK DESTINATION");
            return;
        }
        if(start.x===tx&&start.y===ty){
            if(placementStatus)placementStatus.textContent="ROUTE START AND DESTINATION ARE THE SAME TILE · CLICK ANOTHER TILE";
            return;
        }
        clearRoadRouteStart();
        const result=buildRoadNetwork(start.x+0.5,start.y+0.5,tx+0.5,ty+0.5,{type:"gravel"});
        const count=document.getElementById("road-count");
        if(count)count.textContent=String(getRoadCount());
        if(result.ok){
            if(placementStatus)placementStatus.textContent="ROUTE BUILT · "+result.built+" TILES · "+result.bridges+" BRIDGES · "+result.mountainPasses+" PASSES · "+result.forestPaths+" FOREST PATHS · CLICK NEW START · ESC TO CANCEL";
            showToast("ROUTE BUILT · "+result.tiles+" TILES");
        }else{
            const laid=(result.built||0)+(result.upgraded||0);
            const partial=laid?" · "+laid+" TILES BUILT":"";
            if(placementStatus)placementStatus.textContent="ROUTE FAILED · "+String(result.reason||"NO ROUTE").toUpperCase()+partial+" · CLICK NEW START · ESC TO CANCEL";
            showToast("ROUTE FAILED · "+String(result.reason||"NO ROUTE").toUpperCase());
        }
        renderUI();
    }
    function clickOnCanvas(event){
        if(state.gameOver||!state.hasStarted)return;
        const rect=canvas.getBoundingClientRect();
        const world=screenToWorld(event.clientX-rect.left,event.clientY-rect.top);
        let tx=Math.floor(world.x),ty=Math.floor(world.y);
        const boundsW=Number(state.worldW)||WORLD_W,boundsH=Number(state.worldH)||WORLD_H;
        if(frontierEnabled()){
            if(tx<-FRONTIER_LIMIT||ty<-FRONTIER_LIMIT||tx>FRONTIER_LIMIT||ty>FRONTIER_LIMIT)return;
        }else if(tx<0||ty<0||tx>=boundsW||ty>=boundsH)return;
        // A paused realm must explain why a touch placement tap did nothing.
        // Desktop keeps its established behavior of ignoring map clicks while
        // paused because the Selected Card panel remains visible there.
        if(state.isPaused){
            // Inspecting a structure is not simulation work, so the workshop
            // stays usable while the realm is paused. Placement and combat are
            // still gated below.
            if(isWorkshopOpen()){handleWorkshopClick(tx,ty);return;}
            // A build order stays armed while the realm is paused. A map click
            // must say why no site opened instead of silently doing nothing.
            if(state.directBuildType){
                showToast("RESUME THE REALM TO PLACE THE BUILDING");
                announcePlacement("RESUME THE REALM TO PLACE THE BUILDING");
                return;
            }
            if(state.currentCard&&window.matchMedia?.("(max-width: 640px), (pointer: coarse)").matches){
                showToast("RESUME THE REALM TO PLACE THE SELECTED CARD");
                if(placementStatus){placementStatus.textContent="RESUME THE REALM TO PLACE THE SELECTED CARD";delete placementStatus.dataset.valid;}
            }
            return;
        }
        if(isWorkshopOpen()){handleWorkshopClick(tx,ty);return;}
        if(state.directBuildType){
            let result=placeDirectBuilding(state.directBuildType,tx,ty);
            // Card placement reaches for the nearest free tile when a release
            // lands on a taken one; a building from the BUILD panel used to just
            // refuse. A new player aims at the village, where every tile is
            // taken, so give the build the same courtesy and say where it went.
            let nearby=false;
            if(!result.ok&&/SITE|OCCUPIED|TERRAIN/i.test(String(result.reason||""))){
                for(let ring=1;ring<=8&&!result.ok;ring++){
                    for(let ox=-ring;ox<=ring&&!result.ok;ox++)for(let oy=-ring;oy<=ring&&!result.ok;oy++){
                        if(Math.abs(ox)!==ring&&Math.abs(oy)!==ring)continue;
                        if(!canPlaceBuilding(state.directBuildType,tx+ox,ty+oy).ok)continue;
                        const attempt=placeDirectBuilding(state.directBuildType,tx+ox,ty+oy);
                        if(attempt.ok){result=attempt;nearby=true;tx+=ox;ty+=oy;}
                    }
                }
            }
            announcePlacement(result.ok
                ?(nearby?"SITE TAKEN · BUILT NEARBY · ":"")+constructionStatus(result.entity)+" · SITE AT "+tx+", "+ty+" · CLICK ANOTHER DRY SITE"
                :String(result.reason||"SITE REJECTED").toUpperCase(),result.ok);
            if(result.ok){addBuildFeedback(result.entity);renderUI();}
            return;
        }
        const roadType=getRoadBuildMode();
        if(roadType){
            if(roadType==="route")planRoadRouteAt(tx,ty);else paintRoadAtScreen(event);
            return;
        }
        // A touch player cannot hold the Selected Card panel and the map on
        // screen at once: the panel lives below the map on a phone, so a drag
        // has no possible gesture. On a narrow or coarse-pointer viewport the
        // same tap that would pan or inspect can place the armed card. Desktop
        // keeps drag-only placement, where both surfaces are visible together.
        if(state.currentCard&&window.matchMedia?.("(max-width: 640px), (pointer: coarse)").matches){
            const resolved=resolveCardPlacement(tx,ty);
            if(!resolved?.ok){
                const reason=resolved?.reason||"CANNOT BUILD HERE";
                showToast(reason);
                if(placementStatus){placementStatus.textContent=reason;placementStatus.dataset.valid="false";}
                return;
            }
            if(placeCurrentCard(resolved.tx,resolved.ty)){
                showToast(resolved.adjusted?"SPACE TAKEN · CARD PLACED NEARBY":"CARD PLACED");
                if(placementStatus){placementStatus.textContent=(resolved.adjusted?"CARD PLACED NEARBY":"CARD PLACED")+" · SELECT ANOTHER CARD TO PLACE";delete placementStatus.dataset.valid;}
                renderUI();
            }else{
                // A legal tile can still be refused, for example when the stores
                // moved between the tap and the charge. Say so instead of silence.
                const refused="THE CARD COULD NOT BE PLACED · TRY ANOTHER SPOT";
                showToast(refused);
                if(placementStatus){placementStatus.textContent=refused+" · DISCARD TO CLEAR IT";placementStatus.dataset.valid="false";}
                renderUI();
            }
            return;
        }
        const enemy=state.entities.find(entity=>!entity.dead&&entity.isEnemy()&&distance(entity.x,entity.y,world.x,world.y)<0.8);
        if(enemy){
            enemy.hp-=60;
            createParticle(enemy.x*CELL+24,enemy.y*CELL+12,"#ec4899",30);
            if(enemy.hp<=0){enemy.dead=true;}
            return;
        }
    }
    function addBuildFeedback(entity){
        if(!entity)return;
        createParticle(entity.x*CELL+CELL/2,entity.y*CELL+CELL/2,"#e4bd72",18);
        // Name the building, as the REBUILD path does. Raw coordinates told the
        // player nothing about what had just been placed.
        showToast("CONSTRUCTION SITE OPENED · "+buildingName(entity.type));
    }
}

export function togglePause(){
    state.isPaused=!state.isPaused;
    const button=document.getElementById("pause-btn");
    button?.classList.toggle("is-paused",state.isPaused);
    button?.setAttribute("aria-pressed",String(state.isPaused));
    const label=state.isPaused?"Resume simulation · P":"Pause simulation · P";
    button?.setAttribute("aria-label",label);
    if(button)button.title=label;
    const text=document.getElementById("pause-text");if(text)text.textContent=state.isPaused?"RESUME":"PAUSE";
    // Pausing freezes the book the player is reading. Refresh an open trade
    // board immediately on pause and resume so its labels can never describe
    // terms from before the pause boundary.
    syncOpenTradeQuotes(true);
    showToast(state.isPaused?"SIMULATION PAUSED":"SIMULATION RESUMED");
}
function setSpeed(speed){state.gameSpeed=speed;document.querySelectorAll(".speed-button").forEach(button=>button.classList.toggle("is-active",Number(button.dataset.speed)===speed));}
function switchTab(tab){
    state.selectedTab=tab;
    const tabs=[...document.querySelectorAll(".tabs [role='tab']")];
    tabs.forEach((button,index)=>{
        const active=index===tab;
        button.classList.toggle("is-active",active);
        button.setAttribute("aria-selected",String(active));
        button.tabIndex=active?0:-1;
    });
    document.getElementById("tab-content")?.setAttribute("aria-labelledby","tab-"+tab);
    renderUI();
}
function showHelp(){
    showBigMessage("HOW TO PLAY",
        "• Drag anywhere on the map to pan; move the pointer to any viewport edge to edge-pan; scroll to change detail level<br>• Arrow keys or WASD pan; Enter or Space places a selected card on the centre tile; Home returns to your settlement<br>• The minimap follows the camera: click it to move, use REGION for the regional overview and LOCAL to return, or click a marker to jump to that known place<br>• P pauses, 1–4 and +/− change detail level, ? opens this sheet and Esc closes dialogs<br>• Open the Cards tab and draw a card when you want one<br>• Select it, then drag it from the Selected Card panel onto the map, or tap a map tile on a touch device<br><br><strong>Build. Protect. Prosper.</strong>",0);
}
function showToast(message){
    const el=document.getElementById("action-toast");if(!el)return;
    el.textContent=message;el.classList.add("is-visible");
    window.clearTimeout(showToast.timer);showToast.timer=window.setTimeout(()=>el.classList.remove("is-visible"),1800);
}
function closeTopModal(){
    const realmEvent=document.getElementById("realm-event-modal");
    if(realmEvent&&!realmEvent.classList.contains("hidden")){
        if(state.activeEvent)state.activeEvent.dismissed=true;
        realmEvent.classList.add("hidden");
        renderUI();
        return;
    }
    for(const id of ["settings-modal","people-modal","big-message"]){
        const el=document.getElementById(id);
        if(el&&!el.classList.contains("hidden")){
            el.classList.add("hidden");
            if(id==="settings-modal")document.dispatchEvent(new CustomEvent("kac:settings-dismissed"));
            return;
        }
    }
}
// The gate is hidden with the `hidden` attribute, not the `.hidden` class.
// One predicate owns that rule so the capture blocker, the shortcut guard and
// the map-input guard cannot drift apart again.
function realmGateOpen(){
    return document.getElementById("realm-transition")?.hidden===false;
}
function isMapInputBlocked(){
    let overlayOpen=false;
    for(const el of document.querySelectorAll(".screen-overlay")){
        if(!el.classList.contains("hidden")){overlayOpen=true;break;}
    }
    return mapInputBlockedFor({
        buildTool:Boolean(state.buildTool),workshopOpen:Boolean(isWorkshopOpen()),directBuildType:state.directBuildType,
        roadMode:getRoadBuildMode(),overlayOpen,gateOpen:realmGateOpen(),
    });
}
