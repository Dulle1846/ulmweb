import test from "node:test";
import assert from "node:assert/strict";
import { state, resetState } from "../../js/core/state.js";
import { TABLETOP, tabletopEnabled } from "../../js/presentation/rendering/tabletop-palette.js";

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
    }finally{
        state.settings=previous;
    }
});
