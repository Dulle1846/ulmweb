// Original, procedural Kings & Cards theme. One calm orchestral-style loop.
let audioContext = null;
let masterGain = null;
let analyser = null;
let loopTimer = null;
let phraseToken = 0;
let phraseChannel = null;
let phraseActive = false;
let enabled = true;
let volume = 0.22;
let unlockBound = false;
let gestureBound = false;
let loadPaused = false;
let hiddenPaused = false;
let loadPauses = 0;
const activeOscillators = new Set();

const BPM = 82;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const BARS_PER_PHRASE = 8;
const CHORDS = [
    [146.83, 174.61, 220.00], // D minor
    [116.54, 146.83, 174.61], // Bb major
    [130.81, 164.81, 196.00], // C major
    [110.00, 130.81, 164.81]  // A minor
];
const MELODY = [
    [587.33, null, 440.00, 392.00, 349.23, null, 392.00, 440.00],
    [523.25, null, 440.00, 392.00, 349.23, null, 293.66, 349.23],
    [392.00, null, 440.00, 523.25, 587.33, null, 523.25, 440.00],
    [392.00, null, 349.23, 293.66, 261.63, null, 293.66, 349.23]
];

function getContext() {
    if (audioContext && audioContext.state !== "closed") return audioContext;
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return null;
    audioContext = new Context();
    masterGain = audioContext.createGain();
    masterGain.gain.value = volume;
    // The analyser sits in the master path so the browser proof measures the
    // same signal the speakers receive. It is one node, created once, and the
    // soundtrack never polls it during play.
    if (typeof audioContext.createAnalyser === "function") {
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.15;
        masterGain.connect(analyser);
        analyser.connect(audioContext.destination);
    } else {
        // A minimal test double may not implement the analyser; the music path
        // must still work, and the diagnostic probe reports no-context.
        masterGain.connect(audioContext.destination);
    }
    audioContext.addEventListener("statechange", () => {
        if (audioContext?.state === "running" && enabled && !loadPaused && !hiddenPaused
            && !loopTimer && !phraseActive) scheduleLoop();
    });
    return audioContext;
}

// A permanent, cheap capture listener. It creates the context on the first real
// gesture; if the context is already running it only makes sure the loop is
// alive. It never allocates per animation frame and never blocks the gesture.
function bindGesture() {
    if (gestureBound || typeof window === "undefined") return;
    gestureBound = true;
    const wake = () => {
        if (enabled) startSoundtrack().catch(() => {});
    };
    window.addEventListener("pointerdown", wake, true);
    window.addEventListener("keydown", wake, true);
    window.addEventListener("touchend", wake, true);
}

function primeContext(context) {
    // iOS/Safari sometimes keeps a freshly resumed context silent until one
    // real buffer has been started inside the gesture. A one-sample silent
    // source is the standard unlock and costs effectively nothing.
    try {
        const buffer = context.createBuffer(1, 1, context.sampleRate || 22050);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(0);
    } catch { /* the context may still resume from its statechange */ }
}

// Browsers that require a user gesture (notably Safari) will leave a context
// created after an awaited warm-up suspended forever. Keep one capture-phase
// listener alive until the context is actually running, so the first real
// click or key press unlocks it instead of silently losing the soundtrack.
function bindUnlock() {
    if (unlockBound || typeof window === "undefined") return;
    unlockBound = true;
    const unlock = () => {
        startSoundtrack().then(ok => {
            if (!ok) return;
            window.removeEventListener("pointerdown", unlock, true);
            window.removeEventListener("keydown", unlock, true);
            window.removeEventListener("touchend", unlock, true);
            unlockBound = false;
        }).catch(() => {});
    };
    window.addEventListener("pointerdown", unlock, true);
    window.addEventListener("keydown", unlock, true);
    window.addEventListener("touchend", unlock, true);
}

function tone(frequency, start, duration, type, gainValue, destination, attack = 0.08) {
    if (!frequency || !audioContext) return;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), start + attack);
    gain.gain.setValueAtTime(Math.max(0.0002, gainValue), Math.max(start + attack, start + duration - 0.18));
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(destination);
    activeOscillators.add(oscillator);
    oscillator.addEventListener("ended", () => {
        activeOscillators.delete(oscillator);
        try { oscillator.disconnect(); } catch { /* already disconnected */ }
        try { gain.disconnect(); } catch { /* already disconnected */ }
    });
    oscillator.start(start);
    oscillator.stop(start + duration + 0.03);
}

function closePhraseChannel() {
    if (!phraseChannel) return;
    phraseChannel.port1.onmessage = null;
    try { phraseChannel.port1.close(); } catch { /* already closed */ }
    try { phraseChannel.port2.close(); } catch { /* already closed */ }
    phraseChannel = null;
}

function cancelPhrase() {
    // A phrase can still be scheduling its remaining bars when music is turned
    // off or the context restarts. Invalidating the token stops those queued
    // chunks from layering notes over the next phrase.
    phraseToken++;
    phraseActive = false;
    closePhraseChannel();
}

function scheduleBar(bar, start, token) {
    if (token !== phraseToken || !audioContext || !masterGain || !enabled) return false;
    const chord = CHORDS[Math.floor(bar / 2)];
    chord.forEach((frequency, index) => {
        tone(frequency / 2, start + bar * BAR, BAR * 1.92, "triangle", 0.035 - index * 0.004, masterGain, 0.6);
        tone(frequency, start + bar * BAR, BAR * 1.75, "sine", 0.016, masterGain, 0.45);
    });
    const melody = MELODY[Math.floor(bar / 2)];
    melody.forEach((frequency, note) => {
        if (!frequency) return;
        tone(frequency, start + bar * BAR + note * BEAT / 2, BEAT * 0.72, "sine", 0.045, masterGain, 0.025);
    });
    return true;
}

function scheduleLoop() {
    if (!audioContext || !masterGain || !enabled || loadPaused || hiddenPaused || phraseActive) return;
    const token = ++phraseToken;
    phraseActive = true;
    const start = audioContext.currentTime + 0.12;
    let bar = 0;
    const advance = () => {
        if (token !== phraseToken || !phraseActive) return;
        if (bar >= BARS_PER_PHRASE) {
            phraseActive = false;
            closePhraseChannel();
            const loopDuration = BAR * BARS_PER_PHRASE;
            loopTimer = window.setTimeout(scheduleLoop, Math.max(100, loopDuration * 1000 - 120));
            return;
        }
        // Twelve voices used to be created for all eight bars in one task. At
        // 4x CPU that single Web Audio scheduling pass was a 400-700 ms long
        // task, long enough to stall a management panel opening. One bar per
        // task keeps the same absolute start times and the same music, but each
        // chunk is small enough to stay inside the low-end budget.
        scheduleBar(bar++, start, token);
        if (typeof window !== "undefined" && typeof window.MessageChannel === "function") {
            if (phraseChannel) phraseChannel.port2.postMessage(0);
            else window.setTimeout(advance, 0);
        } else {
            window.setTimeout(advance, 0);
        }
    };
    if (typeof window !== "undefined" && typeof window.MessageChannel === "function") {
        const channel = new window.MessageChannel();
        phraseChannel = channel;
        channel.port1.onmessage = () => {
            if (channel === phraseChannel) advance();
        };
        channel.port2.postMessage(0);
    } else {
        window.setTimeout(advance, 0);
    }
}

export function startSoundtrack() {
    if (!enabled || loadPaused || hiddenPaused) return Promise.resolve(false);
    const context = getContext();
    if (!context) return Promise.resolve(false);
    if (context.state === "running") {
        if (!loopTimer && !phraseActive) scheduleLoop();
        return Promise.resolve(true);
    }
    // Do not await resume(): a blocked context can leave that promise pending
    // forever, which used to swallow every later click and key press. Prime the
    // context, ask it to resume, and let the statechange listener schedule the
    // loop when the browser actually allows playback. Keep the gesture listener
    // installed until then so the next interaction can unlock it.
    primeContext(context);
    bindUnlock();
    context.resume().catch(() => {});
    return Promise.resolve(false);
}

export function stopSoundtrack() {
    if (loopTimer !== null) window.clearTimeout(loopTimer);
    loopTimer = null;
    cancelPhrase();
    // Re-enabling immediately used to layer a fresh eight-bar phrase over the
    // still-sounding old one. Stop the scheduled voices so the toggle is a
    // clean restart, not two soundtracks in counterpoint.
    for (const oscillator of activeOscillators) {
        try { oscillator.stop(); } catch { /* already stopped */ }
    }
    activeOscillators.clear();
}

// Hidden tabs and save restores step the master to zero now. A target ramp
// left a short audible tail and made the silence proof depend on probe timing.
function muteMasterNow() {
    if (!masterGain || !audioContext) return;
    const now = audioContext.currentTime;
    try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setValueAtTime(0, now);
    } catch { /* suspended context */ }
}

if (typeof document !== "undefined") {
    bindGesture();
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) {
            // Scheduled notes are stopped rather than left to ring into a
            // hidden tab. The context itself is retained; the next visible
            // gesture (or a context that is still running) restarts the loop.
            hiddenPaused = true;
            stopSoundtrack();
            muteMasterNow();
            return;
        }
        hiddenPaused = false;
        if (!enabled || loadPaused) return;
        if (audioContext?.state === "running") {
            if (masterGain) masterGain.gain.setTargetAtTime(volume, audioContext.currentTime, 0.2);
            if (!loopTimer && !phraseActive) scheduleLoop();
        } else if (audioContext) {
            bindUnlock();
        }
    });
    // pageshow used to construct an AudioContext outside any gesture, which is
    // exactly the blocked-autoplay warning the player saw. It now only revives
    // an already-created context, never creates one, and never restarts a
    // phrase while the document is hidden.
    window.addEventListener("pageshow", () => {
        if (document.hidden) return;
        if (audioContext?.state === "running" && enabled && !loadPaused) {
            if (!loopTimer && !phraseActive) scheduleLoop();
        } else if (audioContext) {
            bindUnlock();
        }
    });
}

export function setMusicEnabled(value) {
    enabled = Boolean(value);
    if (enabled) {
        if (masterGain && audioContext) masterGain.gain.setTargetAtTime(loadPaused || hiddenPaused ? 0 : volume, audioContext.currentTime, 0.12);
        startSoundtrack().catch(() => {});
    } else {
        stopSoundtrack();
        if (masterGain && audioContext) masterGain.gain.setTargetAtTime(0, audioContext.currentTime, 0.12);
    }
}

export function setMusicVolume(value) {
    volume = Math.max(0, Math.min(1, Number(value) || 0));
    if (masterGain && audioContext) {
        masterGain.gain.setTargetAtTime(enabled && !loadPaused && !hiddenPaused ? volume : 0, audioContext.currentTime, 0.08);
    }
}

export function applySoundtrackSettings(settings) {
    enabled = settings.musicEnabled !== false;
    volume = Math.max(0, Math.min(1, Number(settings.musicVolume ?? 0.22)));
    if (masterGain && audioContext) masterGain.gain.setTargetAtTime(enabled && !loadPaused && !hiddenPaused ? volume : 0, audioContext.currentTime, 0.08);
}

// A saved-realm restore is a silent operation. The old theme is faded out and
// every scheduled note is stopped before the snapshot is read; the next visible
// frame restores the saved volume if music is enabled. This is deliberately
// separate from the enabled toggle, so turning music back on during a load
// cannot leak a phrase into the restore.
export function setSoundtrackLoadPaused(paused) {
    const next = Boolean(paused);
    if (loadPaused === next) return;
    loadPaused = next;
    if (loadPaused) {
        loadPauses += 1;
        stopSoundtrack();
        muteMasterNow();
        return;
    }
    if (!enabled || hiddenPaused) return;
    if (masterGain && audioContext) masterGain.gain.setTargetAtTime(volume, audioContext.currentTime, 0.2);
    if (audioContext?.state === "running") {
        if (!loopTimer && !phraseActive) scheduleLoop();
    } else if (audioContext) {
        bindUnlock();
    }
}

export function toggleSoundtrack() {
    setMusicEnabled(!enabled);
    return enabled;
}

export function isSoundtrackEnabled() {
    return enabled;
}

export function soundtrackStatus() {
    return {
        enabled,
        paused: loadPaused || hiddenPaused,
        loadPaused,
        hiddenPaused,
        loadPauses,
        volume,
        contextState: audioContext?.state || "none",
        running: Boolean(audioContext && audioContext.state === "running" && masterGain
            && (phraseActive || loopTimer !== null || activeOscillators.size > 0)),
        loopTimer: Boolean(loopTimer),
        phraseActive,
        voices: activeOscillators.size,
        master: masterGain ? Math.round(masterGain.gain.value * 10000) / 10000 : 0,
    };
}

// Diagnostic-only audible proof for the browser test; the game never polls it.
export function soundtrackProbe(durationMs = 140) {
    if (!audioContext || !analyser) {
        return Promise.resolve({ ok: false, reason: "no-context", rms: 0, peak: 0, samples: 0, status: soundtrackStatus() });
    }
    if (audioContext.state !== "running") {
        return Promise.resolve({ ok: false, reason: "not-running", rms: 0, peak: 0, samples: 0, status: soundtrackStatus() });
    }
    const data = new Float32Array(analyser.fftSize);
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const duration = Math.max(48, Math.min(1000, Number(durationMs) || 140));
    return new Promise(resolve => {
        let sum = 0;
        let peak = 0;
        let samples = 0;
        const read = () => {
            analyser.getFloatTimeDomainData(data);
            for (let index = 0; index < data.length; index++) {
                const value = data[index];
                sum += value * value;
                if (Math.abs(value) > peak) peak = Math.abs(value);
            }
            samples++;
            const elapsed = (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt;
            if (elapsed < duration) {
                setTimeout(read, 16);
                return;
            }
            resolve({
                ok: true,
                reason: null,
                rms: Math.round(Math.sqrt(sum / Math.max(1, samples * data.length)) * 1e6) / 1e6,
                peak: Math.round(peak * 1e6) / 1e6,
                samples,
                durationMs: Math.round(elapsed),
                status: soundtrackStatus(),
            });
        };
        read();
    });
}
