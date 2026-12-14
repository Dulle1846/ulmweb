// Real coastal tiles that carry reef, sandbank and winter ice at once.
//
// The live terrain proof frames these tiles through real wheel zoom and mouse
// drag. A new seed must add its own measured site instead of quietly skipping
// the close reef/ice capture, so the lookup is fail-closed.
export const REEF_ICE_DAY = 350;

export const REEF_ICE_SITES = Object.freeze({
    20261214: Object.freeze({ x: 87, y: 84, reef: 0.992, sandbank: 0.749, roll: 0.091 }),
});

export function reefIceSiteForSeed(seed) {
    const numeric = Number(seed);
    const site = REEF_ICE_SITES[numeric];
    if (!site) {
        throw new Error(
            `No reef/ice close site is recorded for seed ${seed}. Supported seeds: `
            + `${Object.keys(REEF_ICE_SITES).join(", ")}. Add a measured tile to `
            + "REEF_ICE_SITES before changing TERRAIN_SHARPNESS_SEED."
        );
    }
    return site;
}
