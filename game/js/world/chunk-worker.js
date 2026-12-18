// Off-thread deterministic chunk generation for the open frontier.
//
// Only chunks fully outside the founded realm's 32-tile blend ring are sent
// here: those samples are a pure function of seed, options, sea and world
// coordinate, so the worker needs no legacy height arrays. Chunks that touch
// the blend ring stay on the main thread's time-sliced builder, which keeps
// their byte-exact legacy join.

import { state } from '../core/state.js';
import { generateFrontierChunk } from './frontier.js';

function finish(message, transfer = []) {
    self.postMessage(message, transfer);
}

self.onmessage = event => {
    const message = event.data || {};
    if (message.type === 'init') {
        state.worldSeed = Number(message.seed) || 1;
        state.worldOptions = message.worldOptions || state.worldOptions;
        state.seaLevel = Number(message.sea) || 0.33;
        state.worldW = Number(message.worldW) || 176;
        state.worldH = Number(message.worldH) || 176;
        state.frontier = {
            version: 2,
            generatorVersion: Number(message.generatorVersion) || 2,
            enabled: true,
            mode: 'endless',
            chunks: new Map(),
            exploredCount: 0,
            revision: 0,
            pruned: 0,
        };
        finish({ type: 'ready', epoch: message.epoch });
        return;
    }
    if (message.type !== 'generate') return;
    try {
        const chunk = generateFrontierChunk(message.cx, message.cy, state.worldOptions);
        const transfer = [];
        for (const array of Object.values(chunk.arrays || {})) {
            if (array?.buffer) transfer.push(array.buffer);
        }
        finish({ type: 'result', id: message.id, epoch: message.epoch, key: message.key, chunk }, transfer);
    } catch (error) {
        finish({
            type: 'error', id: message.id, epoch: message.epoch, key: message.key,
            message: error?.message || String(error),
        });
    }
};
