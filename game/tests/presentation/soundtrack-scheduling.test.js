// The soundtrack used to create all 96 voices of an eight-bar phrase in one
// setTimeout callback. At 4x CPU that was a 400-700 ms long task competing with
// panel hydration. This proof uses a fake Web Audio context and a manually
// pumped message queue to verify that the same phrase is scheduled one bounded
// bar per task and that stopping cancels the queued remainder.
import assert from "node:assert/strict";
import { test } from "node:test";

const createdOscillators = [];
const stoppedOscillators = [];
const queuedChunks = [];

class FakeParam {
    setValueAtTime() { return this; }
    exponentialRampToValueAtTime() { return this; }
    setTargetAtTime() { return this; }
}

class FakeOscillator {
    constructor() {
        this.frequency = new FakeParam();
        this.listeners = new Map();
        createdOscillators.push(this);
    }
    connect() {}
    disconnect() {}
    addEventListener(name, listener) { this.listeners.set(name, listener); }
    start(at) { this.startedAt = at; }
    stop(at) { this.stoppedAt = at; stoppedOscillators.push(this); }
}

class FakeGain {
    constructor() { this.gain = new FakeParam(); }
    connect() {}
    disconnect() {}
}

class FakeAudioContext {
    constructor() {
        this.state = "running";
        this.currentTime = 10;
        this.sampleRate = 22050;
        this.destination = {};
    }
    createOscillator() { return new FakeOscillator(); }
    createGain() { return new FakeGain(); }
    createBuffer() { return {}; }
    createBufferSource() {
        return { buffer: null, connect() {}, start() {} };
    }
    addEventListener() {}
    resume() { return Promise.resolve(); }
}

class FakeMessageChannel {
    constructor() {
        const channel = this;
        this.port1 = { onmessage: null, close() { channel.closed = true; } };
        this.port2 = {
            postMessage() {
                queuedChunks.push(() => {
                    if (!channel.closed) channel.port1.onmessage?.();
                });
            },
            close() { channel.closed = true; }
        };
    }
}

const listeners = new Map();
globalThis.window = {
    AudioContext: FakeAudioContext,
    MessageChannel: FakeMessageChannel,
    setTimeout,
    clearTimeout,
    addEventListener(name, listener) { listeners.set(name, listener); }
};
globalThis.document = {
    hidden: false,
    addEventListener(name, listener) { listeners.set("doc:" + name, listener); }
};

const {
    startSoundtrack, stopSoundtrack, isSoundtrackEnabled,
    setSoundtrackLoadPaused, soundtrackStatus,
} = await import("../../js/core/soundtrack.js");

function runChunk() {
    const next = queuedChunks.shift();
    assert.ok(next, "the soundtrack queued another bounded scheduling chunk");
    next();
}

test("a soundtrack phrase is scheduled one bounded bar per task", async () => {
    assert.equal(isSoundtrackEnabled(), true, "music starts enabled");
    assert.equal(await startSoundtrack(), true, "a running context starts the phrase");
    assert.equal(queuedChunks.length, 1, "the first bar is queued as its own task");
    assert.equal(createdOscillators.length, 0, "no voice is created in the click task");

    runChunk();
    const firstChunk = createdOscillators.length;
    assert.ok(firstChunk > 0 && firstChunk <= 12, "one task may create at most one bar of twelve voices, got " + firstChunk);
    assert.equal(queuedChunks.length, 1, "the next bar is queued separately");

    for (let bar = 1; bar < 8; bar++) {
        runChunk();
        assert.ok(createdOscillators.length <= (bar + 1) * 12, "each task adds at most one bar");
    }
    assert.equal(createdOscillators.length, 96, "all eight bars keep their original 96 scheduled voices");
    assert.equal(queuedChunks.length, 1, "the final task closes the phrase");
    runChunk();
    assert.equal(createdOscillators.length, 96, "the closing task creates no voices");
    assert.equal(queuedChunks.length, 0, "a completed phrase only queues its next loop on the timer");

    const starts = createdOscillators.map(oscillator => oscillator.startedAt);
    assert.ok(starts.every(value => Number.isFinite(value)), "every voice keeps an absolute Web Audio start time");
    assert.ok(Math.max(...starts) - Math.min(...starts) > 20, "the phrase still spans the full eight bars");

    stopSoundtrack();
    const stopped = stoppedOscillators.length;
    while (queuedChunks.length) runChunk();
    assert.equal(createdOscillators.length, 96, "a stopped phrase creates no queued voices");
    assert.equal(stoppedOscillators.length, stopped, "a stopped phrase does not schedule more voices");

    assert.equal(await startSoundtrack(), true, "the phrase can be restarted after a stop");
    for (let chunk = 0; chunk < 9; chunk++) runChunk();
    assert.equal(createdOscillators.length, 192, "a restart schedules a fresh phrase without losing notes");
    stopSoundtrack();
});

test("a load pause stops the phrase and refuses a new one until the restore ends", async () => {
    setSoundtrackLoadPaused(true);
    assert.equal(soundtrackStatus().paused, true);
    assert.equal(soundtrackStatus().voices, 0, "stopping for a load must stop every queued voice");
    assert.equal(soundtrackStatus().loopTimer, false);
    assert.equal(await startSoundtrack(), false, "no phrase may start while a restore is in flight");
    setSoundtrackLoadPaused(false);
    assert.equal(soundtrackStatus().paused, false);
    assert.equal(await startSoundtrack(), true, "the saved theme may resume after the restore");
    stopSoundtrack();
});

test("a hidden tab stops the theme and pageshow cannot revive it", async () => {
    assert.equal(await startSoundtrack(), true, "the visible theme is running before the tab hides");
    document.hidden = true;
    listeners.get("doc:visibilitychange")();
    assert.equal(soundtrackStatus().hiddenPaused, true, "hiding the tab must latch the theme pause");
    assert.equal(soundtrackStatus().running, false, "hiding the tab must stop the phrase");
    assert.equal(soundtrackStatus().voices, 0, "hiding the tab must stop every scheduled voice");
    listeners.get("pageshow")();
    assert.equal(soundtrackStatus().running, false, "pageshow must not restart the theme while hidden");
    assert.equal(await startSoundtrack(), false, "a hidden tab may not start a phrase");
    document.hidden = false;
    listeners.get("doc:visibilitychange")();
    assert.equal(soundtrackStatus().hiddenPaused, false);
    assert.equal(soundtrackStatus().running, true, "returning to the tab may revive the theme");
    stopSoundtrack();
});
