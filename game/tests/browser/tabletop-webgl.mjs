// Tabletop Atlas WebGL finish proof.
//
// The shipped game deliberately runs Canvas 2D, so the optional WebGL ground is
// exercised by the terrain references. This proof forces that reference path,
// then asserts the atlas takes its one-cropped-draw branch on the game canvas:
// the compositor layer is never created, and the plate counter moves. Turning
// the atlas off must stop the plate immediately.
//
// It runs inside the push browser gate through tests/browser/run-e2e.mjs.

import assert from "node:assert/strict";
import {createServer} from "node:http";
import {readFile} from "node:fs/promises";
import {extname,resolve,sep} from "node:path";
import {browserLaunchOptions, checkBrowser, printBrowserHelp} from "./browser-preflight.mjs";

const root=process.cwd();
const port=Number(process.env.E2E_PORT)||4174;
const mime={
    ".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",
    ".css":"text/css; charset=utf-8",".svg":"image/svg+xml",".json":"application/json",
    ".png":"image/png",".jpg":"image/jpeg",".webp":"image/webp",".mp3":"audio/mpeg",".wav":"audio/wav"
};
const server=createServer(async(req,res)=>{
    try{
        const pathname=decodeURIComponent(new URL(req.url,"http://127.0.0.1").pathname);
        const relative=pathname==="/"?"index.html":pathname.slice(1);
        const file=resolve(root,relative);
        if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403).end("Forbidden");return;}
        const data=await readFile(file);
        res.writeHead(200,{"content-type":mime[extname(file)]||"application/octet-stream","cache-control":"no-store"});
        res.end(data);
    }catch{
        res.writeHead(404,{"content-type":"text/plain"}).end("Not found");
    }
});
await new Promise(resolveListen=>server.listen(port,"127.0.0.1",resolveListen));
const baseUrl="http://127.0.0.1:"+port;

// SwiftShader keeps the WebGL reference path available on a GPU-less CI runner.
process.env.E2E_SOFTWARE_GL="1";
const probe=await checkBrowser();
if(!probe.ok){
    printBrowserHelp(probe.error);
    await new Promise(resolveClose=>server.close(resolveClose));
    process.exit(1);
}

const {chromium}=await import("playwright");
const browser=await chromium.launch(browserLaunchOptions());
const errors=[],consoleErrors=[];
try{
    const context=await browser.newContext({viewport:{width:1600,height:1000},reducedMotion:"reduce"});
    const page=await context.newPage();
    page.on("pageerror",error=>errors.push(error.message));
    page.on("console",message=>{if(message.type()==="error")consoleErrors.push(message.text());});

    await page.goto(baseUrl+"/",{waitUntil:"networkidle"});
    await page.locator("#player-name-input").fill("Tabletop WebGL Proof");
    await page.locator("#start-new-game-btn").click();
    // A cold runner can take longer than 15 s to grow the first realm; the
    // proof is the atlas finish after it opens, not this setup deadline.
    await page.locator("#start-screen").waitFor({state:"hidden",timeout:60000});
    await page.waitForTimeout(800);
    await page.evaluate(()=>document.getElementById("realm-event-dismiss")?.click());
    await page.locator("#pause-btn").click().catch(()=>{});

    // Force the optional WebGL ground exactly as the terrain references do.
    const surface=await page.evaluate(async()=>{
        const {state}=await import("./js/core/state.js");
        const {resetTerrainWebGL,terrainRendererInfo}=await import("./js/presentation/rendering/terrain-webgl.js");
        resetTerrainWebGL();
        const previous=document.getElementById("terrain-canvas");
        const canvas=previous.cloneNode(false);
        canvas.width=state.canvas.width;
        canvas.height=state.canvas.height;
        canvas.style.opacity="";
        canvas.style.transform="";
        previous.replaceWith(canvas);
        state.terrainCanvasEl=canvas;
        state.terrainRenderer="webgl";
        state.terrainAutoMode="webgl";
        state.terrainMode="webgl";
        state.terrainFallback=false;
        state.zoom=0.5;
        state.zoomTarget=0.5;
        state.zoomLevel=2;
        state.zoomAnchor=null;
        state.terrainCacheRevision=(Number(state.terrainCacheRevision)||0)+1;
        const gl=canvas.getContext("webgl2");
        return {hasSurface:Boolean(gl),name:gl?terrainRendererInfo(canvas).name:""};
    });
    assert.equal(surface.hasSurface,true,"the proof needs a WebGL2 surface; the browser gate supplies SwiftShader");
    await page.waitForFunction(async()=>{
        const {state}=await import("./js/core/state.js");
        return state.terrainMode==="webgl";
    },null,{timeout:15000});

    // The game loop may be paused for a deterministic probe; drive the shipped
    // renderer directly so the WebGL ground and the finish both settle.
    const atlasOn=await page.evaluate(async()=>{
        const {drawWorld}=await import("./js/presentation/rendering/renderer.js");
        for(let frame=0;frame<30;frame++){
            drawWorld();
            await new Promise(resolveFrame=>requestAnimationFrame(resolveFrame));
        }
        const {state}=await import("./js/core/state.js");
        const {tabletopFinishStatsForTest}=await import("./js/presentation/rendering/tabletop-finish.js");
        const {tabletopChromeForTest}=await import("./js/presentation/map-chrome.js");
        const layer=document.querySelector(".tabletop-plate-layer");
        return {
            mode:state.terrainMode,
            setting:state.settings?.tabletopFinish,
            chrome:tabletopChromeForTest(),
            stats:tabletopFinishStatsForTest(),
            layer:layer?{display:layer.style.display,opacity:layer.style.opacity}:null
        };
    });
    assert.equal(atlasOn.mode,"webgl","the proof must run on the WebGL renderer");
    assert.notEqual(atlasOn.setting,false,"the atlas must be on for the WebGL branch");
    assert.equal(atlasOn.chrome?.visible,true,"the WebGL path must keep the atlas frame");
    assert.ok(atlasOn.stats.builds>=1,"the WebGL path must build the bounded plate: "+JSON.stringify(atlasOn.stats));
    assert.ok(atlasOn.stats.width>0&&atlasOn.stats.width<=1024,"the WebGL plate width must be bounded: "+JSON.stringify(atlasOn.stats));
    assert.ok(atlasOn.stats.height>0&&atlasOn.stats.height<=1024,"the WebGL plate height must be bounded: "+JSON.stringify(atlasOn.stats));
    assert.ok(atlasOn.stats.plateDraws>0,"the WebGL path must draw the cropped plate");
    assert.equal(atlasOn.layer,null,"the WebGL path must not create or use the Canvas compositor layer");

    await page.locator("#settings-btn").click();
    await page.locator("#settings-modal").waitFor({state:"visible",timeout:5000});
    const toggle=page.locator("#settings-tabletop-toggle");
    assert.equal(await toggle.isChecked(),true,"the atlas must open on by default");
    await page.locator("label.toggle").filter({has:toggle}).click();
    assert.equal(await toggle.isChecked(),false,"the visible Options control must turn the atlas off");
    await page.locator("#settings-close").click();
    await page.locator("#settings-modal").waitFor({state:"hidden",timeout:5000});
    await page.waitForTimeout(300);
    const atlasOff=await page.evaluate(async()=>{
        const {drawWorld}=await import("./js/presentation/rendering/renderer.js");
        // The live game loop keeps drawing between the on probe and this one, so
        // compare the plate counter across these three frames instead of against
        // the earlier snapshot: what matters is that an off atlas stops adding.
        const {tabletopFinishStatsForTest}=await import("./js/presentation/rendering/tabletop-finish.js");
        const before=tabletopFinishStatsForTest().plateDraws;
        for(let frame=0;frame<3;frame++){
            drawWorld();
            await new Promise(resolveFrame=>requestAnimationFrame(resolveFrame));
        }
        const plateDrawsDelta=tabletopFinishStatsForTest().plateDraws-before;
        const {tabletopChromeForTest}=await import("./js/presentation/map-chrome.js");
        const layer=document.querySelector(".tabletop-plate-layer");
        return {
            chrome:tabletopChromeForTest(),
            stats:tabletopFinishStatsForTest(),
            plateDrawsDelta,
            layer:layer?{display:layer.style.display,opacity:layer.style.opacity}:null
        };
    });
    assert.equal(atlasOff.chrome?.visible,false,"turning the atlas off must hide the frame on the WebGL path");
    assert.equal(atlasOff.plateDrawsDelta,0,"turning the atlas off must stop the cropped plate");
    assert.equal(atlasOff.layer,null,"the WebGL path must never create the Canvas compositor layer");
    console.log("Tabletop Atlas WebGL proof:",JSON.stringify({surface,on:atlasOn,off:atlasOff}));

    assert.deepEqual(errors,[],"the WebGL finish proof must not emit uncaught page errors");
    assert.deepEqual(consoleErrors,[],"the WebGL finish proof must not emit console errors");
    await context.close();
}finally{
    await browser.close().catch(()=>{});
    await new Promise(resolveClose=>server.close(resolveClose));
}
