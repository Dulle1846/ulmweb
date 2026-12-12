// Guarded presentation and fixed-step runtime loop.
import { BASE_TICK_INTERVAL,MOVEMENT_TICK_REFERENCE_MS } from "../core/config.js";
import { state } from "../core/state.js";
import { consumeSimulationTime } from "../core/simulation-clock.js";
import { advanceAnnualMaintenance, hasPendingAnnualMaintenance, setAnnualMaintenanceSlicing, updateSimulation } from "../simulation/simulation.js";
import { updateFriendlyMovement } from "../simulation/villagers.js";
import { updateLogisticsMovement } from "../systems/logistics.js";
import { drawWorld } from "../presentation/rendering/renderer.js";
import { renderUI } from "../presentation/rendering/ui.js";
import { updateCamera } from "../presentation/camera.js";
import { updateParticles,updateFloaters } from "../presentation/rendering/particles.js";
import { updateMinimap } from "../presentation/rendering/minimap.js";
import { flushPresentationEffects } from "../presentation/effects.js";
import { forestReferenceScene } from "../systems/forest-presentation.js";
import { setForestScene } from "../core/forest-ambience.js";
import { goblinTideCueText, livingWorldAudioScene } from "../systems/goblin-tide.js";
import { revealFrontierAroundCamera } from "../world/world.js";

let loopStarted=false;
let lastRenderTimestamp=0;
let perfWindowStarted=0;
let perfRenderedFrames=0;
let perfIntervalTotal=0;
let perfLastFrameAt=0;
let lastForestAudioAt=0;

function resetFrameClock(){
 state.lastFrameTime=0;lastRenderTimestamp=0;state.tickAccumulator=0;state.movementAccumulator=0;
 state.lastMinimapRender=0;state.lastUiRender=0;
 perfWindowStarted=0;perfRenderedFrames=0;perfIntervalTotal=0;perfLastFrameAt=0;
}

function frameIntervalMs(){
 const chosen=state.frameLimit===30?1000/30:1000/60;
 // A paused realm is a map the player reads, not live action. The 60 FPS
 // world pass still costs 40-60 ms per frame at 4x on a phone while paused,
 // because camera moves redraw every overlay. Half the cadence keeps those
 // frames from becoming a continuous 60-100 ms stall, and the map remains
 // responsive. Unpaused play keeps the player's chosen 60 FPS cap.
 if(state.isPaused&&state.hasStarted)return Math.max(chosen,1000/30);
 // A weak pan keeps the player's chosen cadence. Simulation, HUD, minimap,
 // fog, ambience and bake work are suspended during the move, so the world
 // pass costs about 2 ms at 4x and a full 60 Hz cadence stays well below the
 // 50 ms line. An earlier 30 Hz pan cap gave only one 60 Hz slot of headroom:
 // one late paint crossed 50 ms even with no work in the draw.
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
 try{
  if(document.hidden){
   resetFrameClock();
  }else{
   if(state.lastFrameTime===0)state.lastFrameTime=timestamp;
   const deltaTime=Math.max(0,Math.min(100,timestamp-state.lastFrameTime));
   state.lastFrameTime=timestamp;
   const deltaSeconds=Math.min(deltaTime,50)/1000;
   updateCamera(deltaSeconds);
   let simulationMs=0;
   const lowEndPan=state.mapPanning===true&&(Number(state.renderScale)||1)<0.85;
   // The weak preset already draws at 50% resolution. While the camera is
   // moving, hold the simulation for the same short settle window as the HUD:
   // one simulation tick plus movement was an 86 ms spike at 4x, and a player
   // cannot read simulation changes while dragging the map. It resumes on the
   // settled frame.
   if(!state.isPaused&&!state.gameOver&&!lowEndPan){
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
   if(!worldOccluded&&state.hasStarted&&!state.isPaused&&state.mapPanning!==true&&timestamp-(state.lastFrontierSurvey||0)>=240){
    state.lastFrontierSurvey=timestamp;
    revealFrontierAroundCamera();
   }
   // The minimap and the ambience scene are presentation work outside the
   // world draw. On the weak profile both yield while the camera moves; a
   // 4 s minimap refresh could land between two 30 FPS pan frames and push
   // the presented interval past 50 ms even when the draw itself was short.
   if(!worldOccluded&&!lowEndPan&&timestamp-state.lastMinimapRender>=4000){updateMinimap();state.lastMinimapRender=timestamp;}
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
   if(!worldOccluded&&timestamp-lastRenderTimestamp>=interval-0.75){
    const {ctx,canvas}=state;
    if(ctx&&canvas){
     // The terrain now lives on its own surface behind this canvas. Keep the
     // gameplay/overlay canvas transparent so the surface shows through.
     const drawStarted=performance.now();
     if(lowEndPan){
      // The detail layer is hidden during the move, so the main canvas owns
      // every pixel. An opaque base lets the software compositor skip blending
      // a transparent full-screen layer; the settled frame returns to alpha.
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
     if(state.mapPanning!==true&&timestamp-state.lastUiRender>=1500){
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
     // Optional bounded probe for browser performance audits. It is disabled
     // by default and never allocates unless the test explicitly enables it.
     const probe=state.performanceProbe;
     // The frontier pan proof opts into a compact typed ledger. It stores one
     // number per field instead of one short-lived object per frame, so the
     // measurement itself no longer feeds the collector it is measuring.
     if(probe&&probe.accepting!==false&&probe.compact===true&&probe.samples instanceof Float64Array
      &&Number(probe.count||0)<(Number(probe.limit)||600)){
      const presentedAt=performance.now();
      const stride=Number(probe.stride)||16;
      const offset=(Number(probe.count)||0)*stride;
      const renderedGap=probe.lastPresentedAt?Math.max(0,presentedAt-probe.lastPresentedAt):deltaTime;
      const rafGap=probe.lastRenderedAt?Math.max(0,timestamp-probe.lastRenderedAt):deltaTime;
      probe.lastPresentedAt=presentedAt;
      probe.lastRenderedAt=timestamp;
      const samples=probe.samples;
      samples[offset]=timestamp;
      samples[offset+1]=Math.round(presentedAt*1000)/1000;
      samples[offset+2]=Math.round(renderedGap*1000)/1000;
      samples[offset+3]=Math.round(rafGap*1000)/1000;
      samples[offset+4]=Math.round((Number(state.lastDrawMs)||0)*1000)/1000;
      samples[offset+5]=Math.round((Number(state.lastWorldDrawMs)||0)*1000)/1000;
      samples[offset+6]=Math.round((Number(state.lastSimulationMs)||0)*1000)/1000;
      samples[offset+7]=Math.round((Number(state.lastUiRenderMs)||0)*1000)/1000;
      samples[offset+8]=Math.round((Number(state.terrainBuildThisFrame)||0)*1000)/1000;
      samples[offset+9]=Number(state.tick)||0;
      samples[offset+10]=Number(state.dayOfYear)||0;
      samples[offset+11]=Number(state.seasonIndex)||0;
      samples[offset+12]=Math.round((Number(state.zoom)||0)*1000)/1000;
      samples[offset+13]=document.body.classList.contains("ui-modal-open")?1:0;
      samples[offset+14]=state.isPaused===true?1:0;
      samples[offset+15]=state.mapPanning===true?1:0;
      probe.count=(Number(probe.count)||0)+1;
      // Diagnostic only: keep the named passes for the rare slow frame without
      // allocating a phase object for every frame.
      if(probe.breakdown&&Number(state.lastDrawMs)>40&&Array.isArray(probe.slowPhases)&&probe.slowPhases.length<8){
       probe.slowPhases.push({tick:Number(state.tick)||0,draw:Math.round((Number(state.lastDrawMs)||0)*10)/10,
        world:state.lastWorldDrawPhases||null,terrain:state.lastTerrainPhases||null});
      }
     }else if(probe&&probe.accepting!==false&&Array.isArray(probe.frames)&&probe.frames.length<(Number(probe.limit)||600)){
      // Measure time between rendered frames, not the raw rAF delta: under a
      // 30 FPS cap the browser still calls rAF at 60 Hz, which made the old
      // probe report 16.7 ms even though a frame was only presented every
      // 33.3 ms. Keep the raw cadence as a separate diagnostic.
      // A presented frame is timestamped twice: with the rAF clock for the
      // scheduler, and with performance.now() for the actual wall-clock gap.
      // The wall gap is the budget metric; the rAF gap is kept as a diagnostic
      // so an external browser pause can be separated from a slow draw.
      const presentedAt=performance.now();
      const renderedGap=probe.lastPresentedAt?Math.max(0,presentedAt-probe.lastPresentedAt):deltaTime;
      const rafGap=probe.lastRenderedAt?Math.max(0,timestamp-probe.lastRenderedAt):deltaTime;
      probe.lastPresentedAt=presentedAt;
      probe.lastRenderedAt=timestamp;
      probe.frames.push({
       timestamp:Math.round(timestamp),presentedAt:Math.round(presentedAt*1000)/1000,
       intervalMs:Math.round(renderedGap*1000)/1000,
       rafIntervalMs:Math.round(rafGap*1000)/1000,
       drawMs:Math.round((Number(state.lastDrawMs)||0)*1000)/1000,
       worldDrawMs:Math.round((Number(state.lastWorldDrawMs)||0)*1000)/1000,
       simMs:Math.round((Number(state.lastSimulationMs)||0)*1000)/1000,
       uiMs:Math.round((Number(state.lastUiRenderMs)||0)*1000)/1000,
       terrainBuildMs:Math.round((Number(state.terrainBuildThisFrame)||0)*1000)/1000,
       tick:Number(state.tick)||0,
       day:Number(state.dayOfYear)||0,season:Number(state.seasonIndex)||0,
       zoom:Math.round((Number(state.zoom)||0)*1000)/1000,
       modalOpen:document.body.classList.contains("ui-modal-open"),
       paused:state.isPaused===true,
       phases:state.lastWorldDrawPhases||null,
       terrainPhases:state.lastTerrainPhases||null,
      });
     }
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
