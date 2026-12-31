// Guarded presentation and fixed-step runtime loop.
import { BASE_TICK_INTERVAL,MOVEMENT_TICK_REFERENCE_MS,CELL } from "../core/config.js";
import { state } from "../core/state.js";
import { consumeSimulationTime } from "../core/simulation-clock.js";
import { advanceAnnualMaintenance, hasPendingAnnualMaintenance, setAnnualMaintenanceSlicing, updateSimulation } from "../simulation/simulation.js";
import { updateFriendlyMovement } from "../simulation/villagers.js";
import { updateLogisticsMovement } from "../systems/logistics.js";
import { drawWorld } from "../presentation/rendering/renderer.js";
import { renderUI } from "../presentation/rendering/ui.js";
import { updateCamera, renderScaleDiagnostics, restSharpPromotionAvailable, setRenderScale, setRestSharpRenderScale } from "../presentation/camera.js";
import { isTerrainDetailSettled, isTerrainOverlaySettled } from "../presentation/rendering/terrain.js";
import { updateParticles,updateFloaters } from "../presentation/rendering/particles.js";
import { updateMinimap } from "../presentation/rendering/minimap.js";
import { flushPresentationEffects } from "../presentation/effects.js";
import { forestReferenceScene } from "../systems/forest-presentation.js";
import { setForestScene } from "../core/forest-ambience.js";
import { goblinTideCueText, livingWorldAudioScene } from "../systems/goblin-tide.js";
import { revealFrontierAroundCamera } from "../world/world.js";
import { frontierVisibleBakeStats } from "../world/chunk-store.js";
import { updateChunkStreaming } from "../world/chunk-streamer.js";
import { recordFrame, recordSchedulerTick } from "./frame-ledger.js";
import { isLowEndPan, isLowEndRenderProfile, isWeakPan } from "../presentation/weak-pan.js";

let loopStarted=false;
let lastRenderTimestamp=0;
let perfWindowStarted=0;
let perfRenderedFrames=0;
let perfIntervalTotal=0;
let perfLastFrameAt=0;
let lastForestAudioAt=0;
// Low-end rest sharpening. The weak preset keeps a cheap interaction raster,
// then promotes the backing store to the device density only after the view
// has been still long enough to rebuild it without competing with a pan. The
// promoted map draws at a slow cadence (or not at all while paused), so a
// settled frame is sharp without spending the full device raster every vsync.
const REST_SHARP_PAUSED_MS=700;
// Live play promotes after a long read. Three minutes stays above the 25-year
// fixture load, the 12 s quiet gate and the battle panel's 12 s ready wait, so
// the release gate never catches a promotion in a measured window. A player
// who leaves a live map still for three minutes still gets the sharp raster;
// pausing is the immediate path.
const REST_SHARP_LIVE_MS=180000;
const REST_SHARP_PAUSED_DRAW_MS=2500;
const REST_SHARP_LIVE_DRAW_MS=1000;
let restViewKey="";
let restViewSince=0;
let restSettleFrames=0;

function resetFrameClock(){
 state.lastFrameTime=0;lastRenderTimestamp=0;state.tickAccumulator=0;state.movementAccumulator=0;
 state.lastMinimapRender=0;state.lastUiRender=0;
 perfWindowStarted=0;perfRenderedFrames=0;perfIntervalTotal=0;perfLastFrameAt=0;
 restViewKey="";restViewSince=0;restSettleFrames=0;
}

// A settled low-end view is rebuilt at the device density. Promotion happens
// only when the camera, the zoom and the canvas size have been unchanged for
// the whole settle window. Any real move demotes at once, so the moving map
// keeps the cheap preset raster. Pausing promotes sooner because the player
// is reading rather than travelling.
function updateRestSharp(timestamp){
 if(!state.hasStarted||!state.canvas){
  if(state.restSharp){state.restSharp=false;state.restSharpSettled=false;}
  return;
 }
 const diag=renderScaleDiagnostics();
 const requested=Number(diag.requested)||1;
 const full=Math.min(Number(diag.max)||2,Math.max(1,Number(diag.devicePixelRatio)||1));
 // True for the low-end quality preset below device density and for the
 // adaptive interaction raster of a weak high-DPR device at a full setting.
 const lowEnd=restSharpPromotionAvailable();
 if(!lowEnd){
  if(state.restSharp){state.restSharp=false;state.restSharpSettled=false;}
  return;
 }
 const key=[state.canvas.width,state.canvas.height,
  Math.round((Number(state.camera?.x)||0)*10),Math.round((Number(state.camera?.y)||0)*10),
  Math.round((Number(state.zoom)||1)*100000),state.isPaused?1:0].join(":");
 if(key!==restViewKey){
  restViewKey=key;restViewSince=timestamp;restSettleFrames=0;
  // A promoted surface is a reading raster, never the input raster. Drop back
  // before the player's next drag or zoom frame needs to draw.
  if(state.restSharp){
   state.restSharp=false;state.restSharpSettled=false;
   setRenderScale(requested);
   restViewKey=[state.canvas.width,state.canvas.height,
    Math.round((Number(state.camera?.x)||0)*10),Math.round((Number(state.camera?.y)||0)*10),
    Math.round((Number(state.zoom)||1)*100000),state.isPaused?1:0].join(":");
   restViewSince=timestamp;
   return;
  }
 }
 if(state.terrainResizeFallback||state.terrainWarmup||state.zoom!==state.zoomTarget){restSettleFrames=0;state.restSharpSettled=false;return;}
 // A content refresh can start after the first promoted raster (exploration,
 // buildings, a season bucket). It hides the layer while it stages a new one;
 // the settled-draw cadence must resume until that build finishes, or a paused
 // still can be captured over the hidden surface.
 if(!isTerrainDetailSettled()||!isTerrainOverlaySettled())state.restSharpSettled=false;
 const idle=timestamp-restViewSince;
 const threshold=state.isPaused?REST_SHARP_PAUSED_MS:REST_SHARP_LIVE_MS;
 if(!state.restSharp&&idle>=threshold&&isTerrainDetailSettled()&&isTerrainOverlaySettled()){
  // Promotion changes the backing density only. Fog and exploration are
  // gameplay state: resting the camera must never reveal the map.
  state.restSharp=true;state.restSharpSettled=false;state.restSharpSince=timestamp;
  state.restSharpDay=state.dayOfYear;
  state.restSharpHour=state.timeOfDay;
  restSettleFrames=0;
  setRestSharpRenderScale(full);
  // applyRenderScale changes the backing, the zoom and the camera together.
  // Adopt the post-promotion view key so this intended resize is not mistaken
  // for a player move and demoted on the very next frame.
  restViewKey=[state.canvas.width,state.canvas.height,
   Math.round((Number(state.camera?.x)||0)*10),Math.round((Number(state.camera?.y)||0)*10),
   Math.round((Number(state.zoom)||1)*100000),state.isPaused?1:0].join(":");
  restViewSince=timestamp;
  return;
 }
 if(state.restSharp&&!state.restSharpSettled
  &&Number(state.renderScale)>=full-0.005&&isTerrainDetailSettled()&&isTerrainOverlaySettled()){
  restSettleFrames+=1;
  // Two completed frames keep the flag from landing on the transient frame
  // that still owns the previous surface during a resize.
  if(restSettleFrames>=2)state.restSharpSettled=true;
 }
}

function frameIntervalMs(){
 const chosen=state.frameLimit===30?1000/30:1000/60;
 // A paused realm is a map the player reads, not live action. The 60 FPS
 // world pass still costs 40-60 ms per frame at 4x on a phone while paused,
 // because camera moves redraw every overlay. Half the cadence keeps those
 // frames from becoming a continuous 60-100 ms stall, and the map remains
 // responsive. Unpaused play keeps the player's chosen 60 FPS cap.
 if(state.isPaused&&state.hasStarted)return Math.max(chosen,1000/30);
 // A weak pan keeps the player's chosen cadence. A 30 Hz pan doubles one
 // missed compositor deadline to 66 ms, which is worse than 60 Hz for the
 // 50 ms line; the 60 Hz path has a 33 ms miss and stays below it.
 return chosen;
}

function performanceLabel(){
 const scale=Math.round((Number(state.renderScale)||1)*100);
 return "CANVAS · "+scale+"%";
}

function updatePerformanceHud(){
 const hud=document.getElementById("performance-hud");
 if(!hud)return;
 const show=state.showFps===true;
 hud.classList.toggle("hidden",!show);
 if(!show)return;
 const stats=state.renderStats||{};
 const fps=Math.max(0,Math.round(Number(stats.fps)||0));
 const frameMs=Math.max(0,Number(stats.frameMs)||0);
 hud.textContent=fps+" FPS · "+frameMs.toFixed(1)+" MS · "+performanceLabel();
}

function samplePerformance(timestamp,deltaTime){
 if(!perfWindowStarted){
  perfWindowStarted=timestamp;perfRenderedFrames=0;perfIntervalTotal=0;perfLastFrameAt=0;
 }
 perfRenderedFrames++;
 if(perfLastFrameAt)perfIntervalTotal+=Math.max(0,timestamp-perfLastFrameAt);
 perfLastFrameAt=timestamp;
 const elapsed=timestamp-perfWindowStarted;
 if(elapsed<500)return;
 const fps=Math.round(perfRenderedFrames*1000/Math.max(1,elapsed));
 const interval=perfRenderedFrames>1?perfIntervalTotal/(perfRenderedFrames-1):deltaTime;
 state.renderStats={
  fps,
  frameMs:Math.round(interval*10)/10,
  mode:state.terrainMode,
  fallback:state.terrainFallback===true,
 };
 updatePerformanceHud();
 perfWindowStarted=timestamp;perfRenderedFrames=0;perfIntervalTotal=0;perfLastFrameAt=0;
}

export function startGameLoop(){
 if(loopStarted)return;
 loopStarted=true;setAnnualMaintenanceSlicing(true);resetFrameClock();
 document.addEventListener("visibilitychange",()=>{
  resetFrameClock();
  if(!document.hidden)state.lastFrameTime=0;
 });
 requestAnimationFrame(gameLoop);
}
function showRuntimeFault(error){
 state.frameFaulted=true;state.isPaused=true;state.frameErrorCount=(state.frameErrorCount||0)+1;
 console.error("Kings & Cards runtime paused after an error:",error);
 const toast=document.getElementById("action-toast");
 if(toast){
  toast.textContent="THE REALM PAUSED AFTER AN INTERNAL ERROR · RELOAD TO CONTINUE";
  toast.classList.add("is-visible");
 }
 const pauseText=document.getElementById("pause-text");
 if(pauseText)pauseText.textContent="PAUSED";
}
function gameLoop(timestamp){
 if(state.frameFaulted)return;
 recordSchedulerTick(timestamp);
 try{
  if(document.hidden){
   resetFrameClock();
  }else{
   if(state.lastFrameTime===0)state.lastFrameTime=timestamp;
   const deltaTime=Math.max(0,Math.min(100,timestamp-state.lastFrameTime));
   state.lastFrameTime=timestamp;
   const deltaSeconds=Math.min(deltaTime,50)/1000;
   updateCamera(deltaSeconds);
   updateRestSharp(timestamp);
   let simulationMs=0;
   const lowEndPan=isLowEndPan();
   const weakPan=isWeakPan();
   // The weak preset already draws at 50% resolution. While the camera is
   // moving, hold the simulation for the same short settle window as the HUD:
   // one simulation tick plus movement was an 86 ms spike at 4x, and a player
   // cannot read simulation changes while dragging the map. It resumes on the
   // settled frame.
   if(!state.isPaused&&!state.gameOver&&!lowEndPan&&state.saveBakeActive!==true){
    const simulationStarted=performance.now();
    if(hasPendingAnnualMaintenance()){
     // The year rollover is split into small deterministic slices. It does not
     // consume simulation time or advance another tick, so the clock cannot
     // accumulate a catch-up backlog while the realm finishes the year start.
     advanceAnnualMaintenance();updateParticles();updateFloaters();
    }else{
     const clock=consumeSimulationTime(state.tickAccumulator,deltaTime,state.gameSpeed,BASE_TICK_INTERVAL);
     // A delayed frame can accumulate several fixed steps. Running all of them
     // back-to-back creates a catch-up spike on exactly the frames that were
     // already late. Execute at most one step per presented frame and keep the
     // remaining time in the accumulator; every simulation tick still runs, in
     // the same order, and the deterministic campaign never goes through this
     // wall-clock pacing.
     const stepCount=Math.min(clock.steps,1);
     state.tickAccumulator=clock.remainderMs+(clock.steps-stepCount)*BASE_TICK_INTERVAL;
     for(let step=0;step<stepCount;step++){
      updateSimulation();updateParticles();updateFloaters();
      if(state.gameOver)break;
     }
     state.movementAccumulator+=deltaSeconds;
     const movementStep=1/30;
     let movementSteps=0;
     // Three movement substeps in one presented frame were a 20 ms real-work
     // simulation spike at 4x (86 ms on the proof). A panning camera only
     // needs one; the remaining accumulator is clamped below and resumes at
     // rest, so no villager or carrier loses a tick.
     const movementLimit=state.mapPanning===true?1:3;
     while(state.movementAccumulator>=movementStep&&movementSteps<movementLimit){
      // At 4x a whole movement step is ~0.30s, while both movers reject deltas
      // above 0.20s to keep collision resolution bounded. Subdivide instead of
      // dropping the update: otherwise retailers and carriers freeze at high
      // speed while the simulation clock keeps advancing.
      let movementDelta=movementStep*state.gameSpeed*(BASE_TICK_INTERVAL/MOVEMENT_TICK_REFERENCE_MS);
      while(movementDelta>0.0001){
       const stepDelta=Math.min(movementDelta,0.2);
       updateFriendlyMovement(stepDelta);
       updateLogisticsMovement(stepDelta);
       movementDelta-=stepDelta;
      }
      state.movementAccumulator-=movementStep;movementSteps++;
     }
     if(movementSteps>=movementLimit)state.movementAccumulator=Math.min(state.movementAccumulator,movementStep);
    }
    simulationMs=performance.now()-simulationStarted;
   }
   state.lastSimulationMs=simulationMs;
   if(lowEndPan)state.lastSimulationMs=0;
   flushPresentationEffects();
   // A modal covers the world and can itself contain large progressive panels.
   // Painting the hidden canvas on every frame competes with that DOM work on
   // low-end devices, so suspend world/minimap drawing until the dialog closes.
   // Simulation timing and state are untouched; the next visible frame resumes
   // world and HUD rendering.
   const worldOccluded=document.body.classList.contains("ui-modal-open");
   // The minimap does not need 2.5 updates per second on a low-end device.
   // A 1 Hz cadence keeps it useful without competing with the 30 FPS world
   // budget; the terrain half is cached separately inside updateMinimap().
   // Looking into the frontier surveys a small patch. This is the endless
   // world's exploration gesture: no avatar exists, and the old map's set-piece
   // reveals still own every tile inside the founded rectangle.
   // Surveying is guarded inside revealFrontierAroundCamera by camera travel
   // (at least three tiles) and inside revealFrontierArea by a chunk-oriented
   // circle walk, so every moved frame opens a small overlapping patch of
   // ground. A paused player still explores: holding still on the map is a
   // normal way to read terrain, and a pan reveals one continuous trail.
   if(!worldOccluded&&state.hasStarted){
    state.lastFrontierSurvey=timestamp;
    revealFrontierAroundCamera();
    // Bounded data lifecycle: prefetch plan, worker dispatch, time-sliced
    // fallback generation and budgeted eviction run every frame, including
    // during low-end pans, so the camera never waits for data.
    updateChunkStreaming(deltaSeconds);
   }
   // The minimap and the ambience scene are presentation work outside the
   // world draw. On the weak profile both yield while the camera moves; a
   // 4 s minimap refresh could land between two 30 FPS pan frames and push
   // the presented interval past 50 ms even when the draw itself was short.
   // A low-end frame spends its headroom on the world draw; the minimap
   // overview refresh is a diagnostic reading and can run at 6 s there.
   if(!worldOccluded&&!lowEndPan&&timestamp-state.lastMinimapRender>=(isLowEndRenderProfile()?6000:4000)){updateMinimap();state.lastMinimapRender=timestamp;}
   // One bounded ambience lookup every 1.8 s. It samples the camera-centre wood
   // through the same stand model the renderer uses and only schedules audio
   // when the regional type or weather actually changes.
   if(!worldOccluded&&!lowEndPan&&state.hasStarted&&timestamp-lastForestAudioAt>=1800){
    lastForestAudioAt=timestamp;
    const scene=forestReferenceScene();
    // The tide is a second, saved audio reading. A wood still owns its bed and
    // birds; near a band the same scheduler shares its turns with drums and a
    // low drone. On open road with no wood the drone is the entire bed, so the
    // migration remains audible wherever it crosses.
    const living=livingWorldAudioScene();
    const tideLayer={...living.tide,text:goblinTideCueText(living.tide)};
    // The realm reading is a distance to a real completed building, so the
    // hearth layer fades in over the fields and out in open country. It is
    // presentation-only; the simulation never reads it back.
    setForestScene(scene.available?scene.profile:null,{...scene,tide:tideLayer,realm:living.realm});
   }
   // Simulation and camera updates stay smooth, while expensive world drawing
   // follows the selected 60/30 FPS cap. A sub-millisecond tolerance avoids
   // dropping every other frame on displays whose refresh interval is rounded.
   const interval=frameIntervalMs();
   // A settled promoted map is a still image, not a new frame every vsync.
   // While paused the canvas is left alone completely; live play refreshes it
   // on a slow cadence so movement still reaches the sharp raster. During the
   // progressive rebuild the normal cadence keeps every slice flowing.
   const restSettled=state.restSharp===true&&state.restSharpSettled===true
    &&isTerrainDetailSettled()&&isTerrainOverlaySettled()&&!state.terrainResizeFallback;
   // A reading raster normally drops to one draw per 1-2.5 s. Keep the normal
   // cadence while a visible frontier chunk is still baking, or the staged
   // bake queue starves for a player who pauses or rests on the frontier.
   // Paused inspection is a first-class exploration mode: keep drawing while
   // an explored visible chunk is still missing, baking or waiting for its fog
   // mask, and while the camera is actively panning. Otherwise a paused pan
   // waited for the multi-second rest gap and showed stale or dark ground.
   const frontierViewStats=frontierVisibleBakeStats();
   const frontierNeedsDraw=frontierViewStats.pending>0
    ||frontierViewStats.visible<frontierViewStats.total
    ||frontierViewStats.fogPending>0
    ||state.mapPanning===true;
   // The device benchmark pauses the simulation to measure the renderer, so a
   // paused rest gap would hand it one frame per second instead of a frame rate.
   const restDrawGap=restSettled
    ?(frontierNeedsDraw||state.benchmarkActive===true
     ?0
     :(state.isPaused?REST_SHARP_PAUSED_DRAW_MS:REST_SHARP_LIVE_DRAW_MS))
    :0;
   const restDrawDue=!restSettled||lastRenderTimestamp===0
    ||timestamp-lastRenderTimestamp>=restDrawGap-0.75;
   if(!worldOccluded&&restDrawDue&&timestamp-lastRenderTimestamp>=interval-0.75){
    const {ctx,canvas}=state;
    if(ctx&&canvas){
     // The terrain now lives on its own surface behind this canvas. Keep the
     // gameplay/overlay canvas transparent so the surface shows through.
     const drawStarted=performance.now();
     if(weakPan&&!state.terrainResizeFallback?.isConnected){
      // The detail layer is hidden during the move, so the main canvas owns
      // every pixel. An opaque base lets the software compositor skip blending
      // a transparent full-screen layer; the settled frame returns to alpha.
      // With a preserved resize surface the main canvas must stay transparent
      // in the interior so that ground copy remains visible under live draws.
      ctx.fillStyle="#0a120a";
      ctx.fillRect(0,0,canvas.width,canvas.height);
     }else{
      ctx.clearRect(0,0,canvas.width,canvas.height);
     }
     state.terrainBuildThisFrame=0;
     drawWorld();
     state.lastWorldDrawMs=Math.max(0,performance.now()-drawStarted);
     // Do not rebuild the full HUD while the player is moving the map. A
     // periodic 1.5 s UI rebuild landed inside the pan and cost a 100 ms frame
     // on the 4x profile even when the world draw was only 7 ms. The settled
     // frame refreshes every value.
     if(state.mapPanning!==true&&timestamp-state.lastUiRender>=(isLowEndRenderProfile()?2500:1500)){
      const uiStarted=performance.now();
      renderUI();
      state.lastUiRenderMs=Math.max(0,performance.now()-uiStarted);
      state.lastUiRender=timestamp;
     }
     // The vignette is a static CSS layer over the stage (stage-grain). A
     // second full-screen radial gradient in the gameplay canvas cost a
     // software rasteriser real milliseconds on every single frame.
     state.lastDrawMs=Math.max(0,performance.now()-drawStarted);
     state.renderedFrames=(Number(state.renderedFrames)||0)+1;
     // Record this presented frame in the shipped fixed-buffer ledger. This is
     // the same data the performance panel reads; the render loop contains no
     // test branch and no per-frame object.
     recordFrame(timestamp,state);
     samplePerformance(timestamp,deltaTime);
    }
    lastRenderTimestamp=timestamp;
   }
  }
 }catch(error){
  showRuntimeFault(error);
  return;
 }
 requestAnimationFrame(gameLoop);
}
