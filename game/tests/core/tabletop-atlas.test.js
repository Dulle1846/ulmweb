import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { TABLETOP, tabletopEnabled } from "../../js/presentation/rendering/tabletop-palette.js";
import { TABLETOP_PLATE_LIMITS, legacyPlateView } from "../../js/presentation/rendering/tabletop-finish.js";

test("tabletop finish defaults on, switches off, and survives a realm reset",()=>{
    const previous=state.settings;
    try{
        state.settings={};
        assert.equal(tabletopEnabled(),true,"an absent value must open on the atlas sheet");
        state.settings={tabletopFinish:false};
        assert.equal(tabletopEnabled(),false);
        // A start or load calls resetState. The renderer reads this mirror, so
        // deleting it made the frame and plate disagree after Continue.
        resetState();
        assert.equal(state.settings?.tabletopFinish,false,"resetState must preserve display settings");
        assert.equal(tabletopEnabled(),false);
        state.settings={tabletopFinish:true};
        assert.equal(tabletopEnabled(),true);
        assert.equal(TABLETOP.paper,"#f0e2c4");
        assert.deepEqual(TABLETOP.plate.land,[232,216,181],"the shared palette must own the plate land tone");
        assert.equal(TABLETOP.plate.landAlpha,156,"the shared palette must own the plate land alpha");
        assert.deepEqual(TABLETOP_PLATE_LIMITS,{maxPixels:1024,minRenderScale:0.85,maxZoom:0.88,fadeSpan:0.33,opacity:0.82},"the Canvas and WebGL finish paths must read one exported plate contract");
    }finally{
        state.settings=previous;
    }
});

test("the legacy atlas plate never stretches over frontier ground",()=>{
    const canvas={width:600,height:400,clientWidth:600,clientHeight:400};
    assert.equal(legacyPlateView({x:100,y:100},canvas,0.18),true,"a view inside the founded map keeps the plate");
    assert.equal(legacyPlateView({x:2675,y:-1208},canvas,0.18),false,"a frontier view must not stretch the legacy plate");
    assert.equal(legacyPlateView({x:7000,y:100},canvas,0.18),false,"a view crossing the legacy east edge must hide the plate");
});
