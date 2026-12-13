// 1.2.23.1.256–258 — procedural forest ambience.
//
// Every regional wood gets a filtered noise bed, a deterministic bird/insect
// cue and a short motif played on instruments made from its own trees. All of
// it is synthesised in the browser: no audio files, no network requests and no
// per-frame work. The scheduler runs at a several-second cadence, not on the
// simulation tick.
//
// `forestSoundCue()` is a pure function in the presentation system; this module
// only owns the oscillators, the volume and the subtitle event.
import { forestSoundCue, forestSubtitlesEnabled } from '../systems/forest-presentation.js';
import { state } from './state.js';

let audioContext = null;
let masterGain = null;
let analyser = null;
let activeBed = null;
let bedNoise = null;
let cueTimer = 0;
let enabled = true;
let volume = 0.3;
let currentProfile = null;
let currentScene = null;
let currentMix = Object.freeze({ forest: 0, tide: 0, realm: 0 });
let currentTargets = Object.freeze({ bed: 0, tide: 0, realm: 0 });
let lastCue = null;
const cueHistory = [];
let unlockBound = false;
let lastSceneKey = '';
// Load/save restore and a hidden tab are explicit silences. They are separate
// flags so returning to a visible tab cannot override a load that is still in
// flight, and ending a load cannot make a hidden tab audible.
let loadPaused = false;
let hiddenPaused = false;
let loadPauses = 0;
const activeVoices = new Set();
const BED_FADE_IN = 0.9;
const BED_FADE_OUT = 0.75;
const clamp = (value, min, max) => Math.max(min, Math.min(max, Number(value) || 0));

// The audible balance of the three living-world layers. This is the one place
// that translates a wood, a migration band and a settled realm into numbers;
// the oscillator builder below only turns those numbers into sound. Keeping it
// pure makes the mix testable without an AudioContext and keeps audio state out
// of the simulation, which never calls this module.
export function ambienceMix(profile, scene = {}) {
    const sound = profile?.sound || {};
    const density = clamp(sound.density ?? 0.5, 0.1, 1);
    const silence = clamp(sound.silence ?? 0, 0, 1);
    const weather = String(scene?.weather || 'clear').toLowerCase();
    const weatherGain = weather === 'storm' ? 1.55 : weather === 'rain' ? 1.22
        : weather === 'snow' ? 0.74 : 1;
    const tideIntensity = clamp(scene?.tide?.intensity, 0, 1);
    const realmIntensity = clamp(scene?.realm?.intensity, 0, 1);
    const forest = profile
        ? clamp((0.62 + density * 0.38) * (1 - silence * 0.72) * weatherGain / 1.55, 0, 1)
        : 0;
    const tide = tideIntensity > 0.04 ? clamp(0.16 + tideIntensity * 0.84, 0, 1) : 0;
    const realm = realmIntensity > 0.02 ? clamp(0.18 + realmIntensity * 0.82, 0, 1) : 0;
    return { forest, tide, realm };
}

function sceneHasSound(mix = currentMix) {
    return Boolean(currentProfile) || mix.tide > 0.04 || mix.realm > 0.02;
}

function canUseAudio() {
    return typeof window !== 'undefined'
        && Boolean(window.AudioContext || window.webkitAudioContext);
}

function getContext() {
    if (!canUseAudio()) return null;
    if (audioContext && audioContext.state !== 'closed') return audioContext;
    const Context = window.AudioContext || window.webkitAudioContext;
    audioContext = new Context();
    masterGain = audioContext.createGain();
    masterGain.gain.value = enabled ? volume : 0;
    // The analyser sits inside the master path, not on a detached branch, so
    // the diagnostic probe reads exactly what reaches the speakers. It adds no
    // per-frame game work: samples are only pulled by the browser's audio
    // thread, and the probe itself is called only by the browser proof.
    if (typeof audioContext.createAnalyser === 'function') {
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.15;
        masterGain.connect(analyser);
        analyser.connect(audioContext.destination);
    } else {
        masterGain.connect(audioContext.destination);
    }
    audioContext.addEventListener('statechange', () => {
        if (audioContext?.state === 'running' && enabled && !loadPaused && !hiddenPaused
            && sceneHasSound() && !activeBed) {
            buildBed();
            if (!cueTimer) scheduleNextCue(600);
        }
    });
    return audioContext;
}

function primeContext(context) {
    // One silent sample inside the gesture is the portable iOS/Safari unlock.
    try {
        const buffer = context.createBuffer(1, 1, context.sampleRate || 22050);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.connect(context.destination);
        source.start(0);
    } catch { /* the statechange listener still owns the fallback */ }
}

// Only a real gesture may create the ambience context. Scene ticks, pageshow
// and visibility events call bindUnlock(), which installs this listener but
// never constructs an AudioContext on its own.
function bindUnlock() {
    if (unlockBound || typeof window === 'undefined') return;
    unlockBound = true;
    const unlock = () => {
        if (!enabled || loadPaused) return;
        const context = getContext();
        if (!context) return;
        const ready = () => {
            if (context.state !== 'running') return;
            window.removeEventListener('pointerdown', unlock, true);
            window.removeEventListener('keydown', unlock, true);
            window.removeEventListener('touchend', unlock, true);
            unlockBound = false;
            if (sceneHasSound() && !loadPaused && !hiddenPaused) {
                if (!activeBed) buildBed();
                if (!cueTimer && (currentProfile || currentMix.tide > 0.04)) scheduleNextCue(500);
            }
        };
        if (context.state === 'running') {
            primeContext(context);
            ready();
            return;
        }
        primeContext(context);
        context.resume().then(ready).catch(() => {});
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    window.addEventListener('touchend', unlock, true);
}

function noiseBuffer(seconds = 2, profile = currentProfile) {
    const context = audioContext;
    const length = Math.max(1, Math.floor((context.sampleRate || 22050) * seconds));
    const buffer = context.createBuffer(1, length, context.sampleRate || 22050);
    const data = buffer.getChannelData(0);
    // A seeded LCG makes the bed's grain stable for one regional type, so the
    // same wood does not acquire a different hiss after a reload.
    let seed = 0x2f6e2b1 ^ hashText(profile?.id || 'forest');
    for (let index = 0; index < length; index++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[index] = (seed / 0x100000000) * 2 - 1;
    }
    return buffer;
}

function hashText(text) {
    let hash = 2166136261;
    for (let index = 0; index < String(text).length; index++) {
        hash ^= String(text).charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

const BED_FILTERS = Object.freeze({
    'needle-wind': { type: 'bandpass', frequency: 1350, q: 0.8, gain: 0.055 },
    'emergent-hum': { type: 'lowpass', frequency: 560, q: 0.55, gain: 0.05 },
    'broadleaf-rustle': { type: 'bandpass', frequency: 760, q: 0.55, gain: 0.06 },
    'dry-leaves': { type: 'highpass', frequency: 2200, q: 0.5, gain: 0.035 },
    'coastal-fog': { type: 'lowpass', frequency: 460, q: 0.4, gain: 0.06 },
    'river-reed': { type: 'bandpass', frequency: 1750, q: 0.45, gain: 0.04 },
    'dry-grass': { type: 'highpass', frequency: 2600, q: 0.4, gain: 0.03 },
    'savanna-hum': { type: 'bandpass', frequency: 950, q: 0.5, gain: 0.045 },
    'mangrove-water': { type: 'lowpass', frequency: 320, q: 0.5, gain: 0.055 },
    'bamboo-clatter': { type: 'bandpass', frequency: 2100, q: 0.9, gain: 0.032 },
    'bog-wind': { type: 'lowpass', frequency: 400, q: 0.5, gain: 0.06 },
    'heath-wind': { type: 'bandpass', frequency: 1200, q: 0.4, gain: 0.04 },
});

function disposeBed(bed) {
    if (!bed) return;
    for (const node of bed.nodes) {
        try { node.stop?.(); } catch { /* already stopped */ }
        try { node.disconnect?.(); } catch { /* already disconnected */ }
    }
}

// Rebuilds used to stop the old bed and start the new one in the same task,
// which was an audible cut whenever the player crossed into a new wood, a band
// came near or a settlement filled the frame. The old bus now fades on its own
// short envelope while the new one rises underneath it. Both envelopes are
// scheduled once; there is no per-frame gain writing in the game loop.
function retireBed(fade = BED_FADE_OUT) {
    const bed = activeBed;
    activeBed = null;
    if (!bed || !audioContext) return;
    const now = audioContext.currentTime;
    const stopAt = now + Math.max(0.08, fade) + 0.06;
    // The gust oscillator drives the bed gain itself. Disconnect it before
    // fading, otherwise the old layer keeps being modulated (and can invert
    // phase) through the whole fade, making a load/hide stop or crossfade
    // audibly hang around instead of going quiet.
    for (const modulator of bed.modulators) {
        try {
            modulator.gain.cancelScheduledValues(now);
            modulator.gain.setValueAtTime(0, now);
        } catch { /* suspended graph */ }
        try { modulator.disconnect(); } catch { /* already disconnected */ }
    }
    for (const gain of bed.gains) {
        try {
            gain.gain.cancelScheduledValues(now);
            gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(0.08, fade));
        } catch { /* a suspended context still has a valid graph */ }
    }
    for (const source of bed.sources) {
        try { source.stop(stopAt); } catch { /* already stopped */ }
    }
    if (typeof window !== 'undefined') {
        window.setTimeout(() => disposeBed(bed), (Math.max(0.08, fade) + 0.25) * 1000);
    }
}

function stopBed(fade = BED_FADE_OUT) {
    retireBed(fade);
    currentTargets = Object.freeze({ bed: 0, tide: 0, realm: 0 });
}

function stopActiveVoices() {
    // This set holds oscillators and buffer sources. Hush and weather cues are
    // buffer sources too; they used to outlive a hide/load because only
    // oscillators were stopped.
    for (const voice of activeVoices) {
        try { voice.stop(); } catch { /* already stopped */ }
    }
    activeVoices.clear();
}

// Hidden tabs and save restores are literal silences, not only bed fades. The
// master is stepped to zero at the current time, so the next rendered quantum
// is already silent; a target ramp here left a measurable tail on the master
// path and made the load-pause proof timing-dependent.
function silenceMaster() {
    if (!masterGain || !audioContext) return;
    const now = audioContext.currentTime;
    try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setValueAtTime(0, now);
    } catch { /* suspended context */ }
}

function restoreMaster(seconds = 0.2) {
    if (!masterGain || !audioContext) return;
    const level = enabled && !loadPaused && !hiddenPaused ? volume : 0;
    const now = audioContext.currentTime;
    try {
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(level, now, Math.max(0.001, seconds));
    } catch { /* suspended context */ }
}

function layerLevels(mix) {
    return {
        tide: mix.tide > 0.04 ? Math.max(0.0002, 0.006 + mix.tide * 0.03) : 0,
        realm: mix.realm > 0.02 ? Math.max(0.0002, 0.0025 + mix.realm * 0.012) : 0,
    };
}

function buildBed() {
    const context = audioContext;
    if (!context || !masterGain || !enabled || loadPaused || hiddenPaused) return;
    const mix = ambienceMix(currentProfile, currentScene);
    currentMix = mix;
    if (!sceneHasSound(mix)) {
        stopBed(0.2);
        return;
    }
    retireBed(BED_FADE_OUT);
    const levels = layerLevels(mix);
    const bed = { nodes: [], sources: [], gains: [], modulators: [], gain: null,
        tideGain: null, tideLevel: levels.tide,         realmGain: null, realmLevel: 0 };
    const now = context.currentTime;
    let bedTarget = 0;

    if (currentProfile) {
        const sound = currentProfile.sound || {};
        const settings = BED_FILTERS[sound.bed] || BED_FILTERS['broadleaf-rustle'];
        const silence = clamp(sound.silence, 0, 1);
        const density = clamp(sound.density || 0.5, 0.1, 1);
        const weather = String(currentScene?.weather || 'clear').toLowerCase();
        const weatherGain = weather === 'storm' ? 1.7 : weather === 'rain' ? 1.28 : weather === 'snow' ? 0.72 : 1;
        const base = settings.gain * density * weatherGain * (1 - silence * 0.82);
        bedTarget = Math.max(0.0002, base * (0.7 + mix.forest * 0.3));

        bedNoise = noiseBuffer(2);
        const source = context.createBufferSource();
        source.buffer = bedNoise;
        source.loop = true;
        const filter = context.createBiquadFilter();
        filter.type = settings.type;
        filter.frequency.value = settings.frequency;
        filter.Q.value = settings.q;
        const gain = context.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(bedTarget, now + BED_FADE_IN);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(masterGain);

        // A very slow gust modulator keeps the bed from sounding like a flat hiss.
        const gust = context.createOscillator();
        gust.type = 'sine';
        gust.frequency.value = 0.055 + (currentProfile.wind?.gust || 0.6) * 0.05;
        const gustGain = context.createGain();
        gustGain.gain.value = Math.max(0.0001, bedTarget * 0.42);
        gust.connect(gustGain);
        gustGain.connect(gain.gain);
        gust.start(now);
        source.start(now);
        bed.nodes.push(source, filter, gain, gust, gustGain);
        bed.sources.push(source, gust);
        bed.modulators.push(gustGain);
        bed.gain = gain;
        bed.gains.push(gain);
    }

    // A tide near the camera adds a low, breathing drone. It is generated once
    // when the band first arrives and then only its gain is written as the
    // tide moves; the noise buffer and oscillators stay put. A wood that never
    // sees a band never pays for the drone.
    if (levels.tide > 0) {
        const tide = currentScene?.tide;
        const intensity = clamp(tide?.intensity, 0, 1);
        const oscillator = context.createOscillator();
        oscillator.type = 'sine';
        oscillator.frequency.value = 48 + intensity * 14;
        const gain = context.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(Math.max(0.0001, levels.tide), now + BED_FADE_IN);
        oscillator.connect(gain);
        gain.connect(masterGain);
        oscillator.start(now);
        bed.nodes.push(oscillator, gain);
        bed.sources.push(oscillator);
        if (!bed.gain) bed.gain = gain;
        bed.gains.push(gain);
        bed.tideGain = gain;
    }

    // A settled realm has its own continuous layer: a warm low fifth that is
    // present near houses and fades out as the camera leaves the fields. It is
    // generated from the same nearest-building reading the tide uses, not a
    // second world scan or a saved audio state.
    if (levels.realm > 0) {
        const realm = clamp(currentScene?.realm?.intensity, 0, 1);
        const low = context.createOscillator();
        low.type = 'triangle';
        low.frequency.value = 82 + realm * 8;
        const fifth = context.createOscillator();
        fifth.type = 'sine';
        fifth.frequency.value = 123 + realm * 12;
        const gain = context.createGain();
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(Math.max(0.0001, levels.realm), now + BED_FADE_IN);
        low.connect(gain);
        fifth.connect(gain);
        gain.connect(masterGain);
        low.start(now);
        fifth.start(now);
        bed.nodes.push(low, fifth, gain);
        bed.sources.push(low, fifth);
        if (!bed.gain) bed.gain = gain;
        bed.gains.push(gain);
        bed.realmGain = gain;
    }

    activeBed = bed;
    currentTargets = Object.freeze({
        bed: Math.round(bedTarget * 10000) / 10000,
        tide: Math.round((bed.tideGain ? levels.tide : 0) * 10000) / 10000,
        realm: Math.round((bed.realmGain ? levels.realm : 0) * 10000) / 10000,
    });
}

// Tide and realm bands move on the 1.8 s scene cadence. Writing only the two
// layer gains keeps the bed continuous and avoids regenerating a two-second
// noise buffer while the player rides through a migration.
function applyLayerMix() {
    const bed = activeBed;
    if (!bed || !audioContext) return;
    const levels = layerLevels(currentMix);
    const now = audioContext.currentTime;
    if (levels.tide > 0 && !bed.tideGain) return buildBed();
    if (levels.realm > 0 && !bed.realmGain) return buildBed();
    if (bed.tideGain && Math.abs(bed.tideLevel - levels.tide) > 0.0002) {
        bed.tideGain.gain.setTargetAtTime(Math.max(0.0001, levels.tide), now, 0.35);
        bed.tideLevel = levels.tide;
    }
    if (bed.realmGain && Math.abs(bed.realmLevel - levels.realm) > 0.0002) {
        bed.realmGain.gain.setTargetAtTime(Math.max(0.0001, levels.realm), now, 0.35);
        bed.realmLevel = levels.realm;
    }
    currentTargets = Object.freeze({
        bed: currentTargets.bed,
        tide: Math.round(levels.tide * 10000) / 10000,
        realm: Math.round(levels.realm * 10000) / 10000,
    });
}

function tone(frequency, start, duration, type, gainValue, destination, glide = 0) {
    if (!frequency || !audioContext || !destination) return;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, start);
    if (glide) oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, frequency + glide), start + duration * 0.72);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    oscillator.connect(gain);
    gain.connect(destination);
    activeVoices.add(oscillator);
    oscillator.addEventListener('ended', () => {
        activeVoices.delete(oscillator);
        try { oscillator.disconnect(); } catch { /* already disconnected */ }
        try { gain.disconnect(); } catch { /* already disconnected */ }
    });
    oscillator.start(start);
    oscillator.stop(start + duration + 0.02);
}

function playBird(bird) {
    const context = audioContext;
    if (!context || !masterGain) return;
    const now = context.currentTime + 0.05;
    const high = /owl/.test(bird) ? 420 : /capercaillie/.test(bird) ? 190 : /toucan|macaw|hornbill/.test(bird) ? 620 : 1900;
    const notes = /owl/.test(bird) ? [2, 1, 1] : /woodpecker/.test(bird) ? [1, 1, 1, 1] : [2, 3, 2];
    for (let index = 0; index < notes.length; index++) {
        const base = high * (notes[index] === 1 ? 1 : notes[index] === 2 ? 1.18 : 0.82);
        tone(base, now + index * 0.16, 0.12, /owl/.test(bird) ? 'sine' : 'triangle', 0.035, masterGain, /owl/.test(bird) ? -60 : 240);
    }
}

function playInsect() {
    const context = audioContext;
    if (!context || !masterGain) return;
    const now = context.currentTime + 0.05;
    for (let index = 0; index < 3; index++) {
        tone(150 + index * 12, now + index * 0.11, 0.09, 'sawtooth', 0.012, masterGain, 30);
    }
}

// The tide's own cue: a low skin drum, a bone clack, a short horn/meep motif
// (three notes, one per tribe) and an optional mid drone. It is deliberately
// quiet and sparse so the existing forest bed and soundtrack stay audible.
// At most seven short voices, never a loop with its own timer.
function playTideCue(tide = currentScene?.tide) {
    const context = audioContext;
    if (!context || !masterGain) return;
    const now = context.currentTime + 0.05;
    const intensity = Math.max(0.15, Math.min(1, Number(tide?.intensity) || 0.3));
    const tribe = String(tide?.tribeId || "mossfang");
    tone(64 + intensity * 16, now, 0.34, 'sine', 0.045 * (0.75 + intensity * 0.5), masterGain, -18);
    tone(128 + intensity * 20, now + 0.045, 0.18, 'triangle', 0.02, masterGain, -12);
    if (intensity > 0.4) tone(92, now + 0.22, 0.28, 'sine', 0.026, masterGain, -22);
    const call = tribe === 'reedcackle' ? 520 : tribe === 'ashgrin' ? 360 : 440;
    // A three-note tide motif, not a random beep: each tribe has its own
    // interval shape, and a settling band bends the phrase upward. It is still
    // at most three short voices and never loops on its own timer.
    const phrase = tribe === 'reedcackle' ? [0, 4, 7] : tribe === 'ashgrin' ? [0, 3, 7] : [0, 2, 5];
    const bend = tide?.stage === 'settling' ? 1 : 0;
    phrase.forEach((step, index) => {
        const frequency = call * Math.pow(2, (step + bend) / 12);
        tone(frequency, now + 0.34 + index * 0.16, 0.12, 'triangle', 0.014, masterGain, tribe === 'reedcackle' ? 90 : -60);
    });
}

function playInstrument(instrument, profile = currentProfile, scene = currentScene) {
    const context = audioContext;
    if (!context || !masterGain) return;
    const now = context.currentTime + 0.05;
    // The regional mode is real: a spruce wood improvises in Dorian, an oak
    // wood in Ionian, a savanna wood on a pentatonic. The motif is a stable
    // three-note phrase, not a fresh random walk every time it is heard.
    const degrees = profile?.sound?.scale?.degrees || [0, 2, 4, 5, 7, 9, 11];
    const motif = profile?.sound?.motif || [0, 2, 4];
    const seed = hashText((profile?.id || 'wood') + ':' + (scene?.season || 'summer'));
    const rootIndex = seed % degrees.length;
    const root = 196 * Math.pow(2, (degrees[rootIndex] || 0) / 12);
    const brightness = Number(instrument?.brightness) || 0.6;
    const decay = 0.8 + (Number(instrument?.decay) || 0.5) * 1.2;
    const overtone = Number(instrument?.overtone) || 0.5;
    const wave = instrument?.timbre === 'struck' ? 'triangle'
        : instrument?.timbre === 'breathy' ? 'sine' : 'triangle';
    motif.forEach((step, index) => {
        const degree = degrees[(rootIndex + step) % degrees.length] || 0;
        const frequency = root * Math.pow(2, degree / 12);
        const at = now + index * (0.22 + (Number(profile?.sound?.tempo) || 60) / 600);
        tone(frequency, at, decay * (1 - index * 0.12), wave, 0.026 - index * 0.004, masterGain, 0);
        tone(frequency * 2.01, at + 0.02, decay * 0.72, 'sine', 0.01 * brightness + 0.004, masterGain, 0);
        if (overtone > 0.55 && index === 0) tone(frequency * 2.98, at + 0.04, decay * 0.5, 'sine', 0.005, masterGain, 0);
    });
}

function playDrip(profile = currentProfile) {
    const context = audioContext;
    if (!context || !masterGain) return;
    const now = context.currentTime + 0.05;
    const seed = hashText((profile?.id || 'wood') + ':drip');
    for (let index = 0; index < 4; index++) {
        const frequency = 860 + ((seed >> (index * 5)) & 31) * 42;
        tone(frequency, now + index * 0.11, 0.07, 'sine', 0.018, masterGain, -240);
    }
}

function playCreak(profile = currentProfile) {
    const context = audioContext;
    if (!context || !masterGain) return;
    const now = context.currentTime + 0.05;
    const seed = hashText((profile?.id || 'wood') + ':creak');
    const base = 74 + (seed % 24);
    tone(base, now, 1.35, 'sawtooth', 0.012, masterGain, -26);
    tone(base * 1.5, now + 0.18, 0.95, 'triangle', 0.007, masterGain, -18);
}

function playHush(profile = currentProfile) {
    const context = audioContext;
    if (!context || !masterGain) return;
    const source = context.createBufferSource();
    source.buffer = noiseBuffer(1.2, profile);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;
    filter.Q.value = 0.4;
    const gain = context.createGain();
    const now = context.currentTime + 0.05;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.018, now + 0.8);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 3.0);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    activeVoices.add(source);
    source.start(now);
    source.stop(now + 3.1);
    source.addEventListener('ended', () => {
        activeVoices.delete(source);
        try { source.disconnect(); } catch { /* already disconnected */ }
        try { filter.disconnect(); } catch { /* already disconnected */ }
        try { gain.disconnect(); } catch { /* already disconnected */ }
    });
}

function playCue(cue, profile = currentProfile, scene = currentScene) {
    if (!cue) return;
    if (cue.kind === 'bird') playBird(cue.bird);
    else if (cue.kind === 'insect') playInsect();
    else if (cue.kind === 'instrument') playInstrument(cue.instrument, profile, scene);
    else if (cue.kind === 'drip') playDrip(profile);
    else if (cue.kind === 'creak') playCreak(profile);
    else if (cue.kind === 'hush') playHush(profile);
    else if (cue.kind === 'weather') playWeather(profile);
}

function playWeather(profile = currentProfile) {
    const context = audioContext;
    if (!context || !masterGain) return;
    const source = context.createBufferSource();
    // A requested cue must work before the bed has ever been built (for example
    // with ambience switched off), so fall back to a short local noise buffer.
    source.buffer = bedNoise || noiseBuffer(1.8, profile);
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 900;
    filter.Q.value = 0.4;
    const gain = context.createGain();
    const now = context.currentTime + 0.05;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.02, now + 0.6);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 2.4);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    activeVoices.add(source);
    source.start(now);
    source.stop(now + 2.5);
    source.addEventListener('ended', () => {
        activeVoices.delete(source);
        try { source.disconnect(); } catch { /* already disconnected */ }
        try { filter.disconnect(); } catch { /* already disconnected */ }
        try { gain.disconnect(); } catch { /* already disconnected */ }
    });
}

function emitCue(cue) {
    lastCue = { ...cue, at: Date.now() };
    cueHistory.unshift({ ...lastCue });
    if (cueHistory.length > 8) cueHistory.length = 8;
    if (typeof document === 'undefined' || !forestSubtitlesEnabled() || !cue?.text) return;
    try {
        document.dispatchEvent(new CustomEvent('kac:forest-ambience', {
            detail: { kind: cue.kind, text: cue.text, at: lastCue.at },
        }));
    } catch { /* CustomEvent unavailable in a non-browser test */ }
}

function scheduleNextCue(delayMs = null) {
    const tideHere = currentMix.tide > 0.04;
    if (typeof window === 'undefined' || !enabled || loadPaused || hiddenPaused) return;
    if (!currentProfile && !tideHere) return;
    if (cueTimer) window.clearTimeout(cueTimer);
    const sound = currentProfile?.sound;
    const density = clamp(sound?.density || 0.5, 0.1, 1);
    const silence = clamp(sound?.silence, 0, 1);
    const wait = delayMs ?? (4200 + (1 - density) * 6200 + silence * 9000 + Math.random() * 2200);
    cueTimer = window.setTimeout(() => {
        cueTimer = 0;
        const tide = currentScene?.tide;
        const tideIntensity = clamp(tide?.intensity, 0, 1);
        if (!enabled || loadPaused || hiddenPaused || !audioContext || audioContext.state !== 'running'
            || !sceneHasSound()) return;
        // A cue builds several Web Audio nodes. One already-queued cue fired
        // inside the weak pan and its timer task took 133 ms at 4x. The wood
        // keeps its bed; the next cue waits for the settled map.
        if (state.mapPanning === true) {
            scheduleNextCue(1200);
            return;
        }
        // Near a band the forest still speaks, but the tide takes some of the
        // turns. The probability is the audible reading of distance and size.
        if (tideIntensity > 0.12 && (!currentProfile || Math.random() < 0.28 + tideIntensity * 0.42)) {
            const text = String(tide?.text || (tide?.waveName ? tide.waveName + ' moves through the trees.' : 'A goblin tide is near.'));
            emitCue({ kind: 'tide', text });
            playTideCue(tide);
        } else if (currentProfile) {
            const cue = forestSoundCue(currentProfile, currentScene || {}, Math.random(), Math.random());
            if (cue.kind === 'silence') {
                emitCue({ ...cue, text: cue.text || 'The old wood holds its silence.' });
            } else {
                emitCue(cue);
                playCue(cue);
            }
        }
        scheduleNextCue();
    }, Math.max(900, wait));
}

export function setForestScene(profile, scene = {}) {
    currentProfile = profile || null;
    currentScene = scene || {};
    currentMix = ambienceMix(currentProfile, currentScene);
    const tideBucket = Math.round(currentMix.tide * 4) / 4;
    const realmBucket = Math.round(currentMix.realm * 4) / 4;
    if (!enabled || loadPaused || hiddenPaused || !sceneHasSound()) {
        if (lastSceneKey) {
            stopBed();
            lastSceneKey = '';
            if (cueTimer) { clearTimeout(cueTimer); cueTimer = 0; }
        }
        return;
    }
    // Tide and realm buckets are deliberately not part of the rebuild key:
    // they are continuous layers whose gain is retargeted below. Including
    // them regenerated the wood's noise buffer every time a band crossed a
    // bucket boundary, which was audible work the player never asked for.
    const key = [currentProfile?.id || 'tide-road', currentScene.weather, currentScene.season,
        Math.floor((Number(currentScene.hour) || 0) / 6)].join('|');
    if (audioContext?.state !== 'running') {
        // A scene tick may ask for audio, but only the player's gesture may
        // create or resume the context. Keep the listener armed and wait.
        bindUnlock();
        return;
    }
    if (key !== lastSceneKey || !activeBed) {
        lastSceneKey = key;
        buildBed();
    } else {
        applyLayerMix();
    }
    if (!cueTimer && (currentProfile || tideBucket > 0.04)) {
        scheduleNextCue(currentProfile ? 900 : 1200);
    }
}

export function startForestAmbience() {
    if (!enabled || loadPaused || hiddenPaused) return false;
    if (!audioContext) {
        bindUnlock();
        return false;
    }
    if (audioContext.state !== 'running') {
        bindUnlock();
        return false;
    }
    if (sceneHasSound()) {
        if (!activeBed) buildBed();
        if (!cueTimer && currentProfile) scheduleNextCue(800);
    }
    return true;
}

export function stopForestAmbience() {
    if (typeof window !== 'undefined' && cueTimer) window.clearTimeout(cueTimer);
    cueTimer = 0;
    stopActiveVoices();
    stopBed(0.25);
    lastSceneKey = '';
}

// The load path calls this before a snapshot replaces the realm and clears it
// after the restore. No cue is scheduled and no oscillator is created while a
// save is being read or restored; if the restore fails, the old realm's sound
// returns because its scene is still the current one.
export function setForestAmbienceLoadPaused(paused) {
    const next = Boolean(paused);
    if (loadPaused === next) return;
    loadPaused = next;
    if (loadPaused) {
        loadPauses += 1;
        if (typeof window !== 'undefined' && cueTimer) window.clearTimeout(cueTimer);
        cueTimer = 0;
        stopActiveVoices();
        stopBed(0.2);
        silenceMaster();
        return;
    }
    if (enabled && !hiddenPaused) {
        // Restore even before the 1.8 s scene sampler publishes the loaded
        // wood. The restore path clears the scene in its finally block, so
        // waiting for sceneHasSound() here left the master at zero until some
        // later unrelated setting change.
        restoreMaster();
    }
    if (enabled && !hiddenPaused && audioContext?.state === 'running' && sceneHasSound()) {
        lastSceneKey = '';
        buildBed();
        if (!cueTimer && currentProfile) scheduleNextCue(900);
    } else if (enabled && !hiddenPaused) {
        bindUnlock();
    }
}

export function applyForestAmbienceSettings(settings = {}) {
    const wasEnabled = enabled;
    enabled = settings.forestAmbience !== false;
    volume = Math.max(0, Math.min(1, Number(settings.forestAmbienceVolume ?? 0.3)));
    if (masterGain && audioContext) {
        masterGain.gain.setTargetAtTime(enabled && !loadPaused && !hiddenPaused ? volume : 0, audioContext.currentTime, 0.08);
    }
    if (!enabled) {
        stopForestAmbience();
        return;
    }
    // The click that turns ambience back on is itself a gesture. Creating the
    // context here means unmuting is audible immediately instead of waiting for
    // an unrelated later click. A normal startup applies settings with
    // wasEnabled still true, so it cannot construct a context before a gesture.
    if (!wasEnabled && !audioContext) {
        const context = getContext();
        if (context) {
            primeContext(context);
            context.resume?.().catch(() => {});
            bindUnlock();
        }
    }
    if (audioContext?.state === 'running') {
        if (sceneHasSound() && !activeBed) buildBed();
        if (!cueTimer && sceneHasSound() && (currentProfile || currentMix.tide > 0.04)) scheduleNextCue(800);
    } else {
        bindUnlock();
    }
}

export function forestAmbienceStatus() {
    return {
        enabled,
        paused: loadPaused || hiddenPaused,
        loadPaused,
        hiddenPaused,
        loadPauses,
        contextState: audioContext?.state || 'none',
        // A bed behind a muted master is not running audio. Reporting it as
        // running hid the load-clears-scene race during player checks.
        running: Boolean(audioContext && audioContext.state === 'running' && activeBed
            && masterGain && masterGain.gain.value > 0.0001),
        profileId: currentProfile?.id || null,
        bed: currentProfile?.sound?.bed || null,
        volume,
        master: masterGain ? Math.round(masterGain.gain.value * 10000) / 10000 : 0,
        mix: { ...currentMix },
        targets: { ...currentTargets },
        voices: activeVoices.size,
        lastCue,
    };
}

// Diagnostic-only audible proof. The analyser lives in the master path, so a
// silent context, a muted master gain or a stopped bed reads as silence rather
// than as a successful code path. The game loop never calls this.
export function forestAmbienceProbe(durationMs = 140) {
    if (!audioContext || !analyser) {
        return Promise.resolve({ ok: false, reason: 'no-context', rms: 0, peak: 0, samples: 0, status: forestAmbienceStatus() });
    }
    if (audioContext.state !== 'running') {
        return Promise.resolve({ ok: false, reason: 'not-running', rms: 0, peak: 0, samples: 0, status: forestAmbienceStatus() });
    }
    const data = new Float32Array(analyser.fftSize);
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const duration = Math.max(48, Math.min(1000, Number(durationMs) || 140));
    return new Promise(resolve => {
        let sum = 0;
        let peak = 0;
        let samples = 0;
        let peakAt = 0;
        const read = () => {
            analyser.getFloatTimeDomainData(data);
            for (let index = 0; index < data.length; index++) {
                const value = data[index];
                sum += value * value;
                if (Math.abs(value) > peak) peak = Math.abs(value);
                if (Math.abs(value) > Math.abs(peakAt)) peakAt = value;
            }
            samples++;
            const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - startedAt;
            if (elapsed < duration) {
                setTimeout(read, 16);
                return;
            }
            resolve({
                ok: true,
                reason: null,
                rms: Math.round(Math.sqrt(sum / Math.max(1, samples * data.length)) * 1e6) / 1e6,
                peak: Math.round(peak * 1e6) / 1e6,
                peakAt: Math.round(peakAt * 1e6) / 1e6,
                samples,
                durationMs: Math.round(elapsed),
                status: forestAmbienceStatus(),
            });
        };
        read();
    });
}

export function forestAmbienceLastCue() {
    return lastCue ? { ...lastCue } : null;
}

export function forestAmbienceHistory() {
    return cueHistory.map(entry => ({ ...entry }));
}

// On-demand atlas preview. It is a real user gesture, so it may resume a
// suspended context. With the ambience switched off it still plays this one
// requested cue at the saved volume, then restores silence; the printed cue is
// returned either way, so the feature works with sound muted or unavailable.
// A user-gesture preview for the migration panel. It deliberately does not
// require the forest ambience toggle: the player asked to hear this cue.
// Both atlas previews temporarily open the master when the ambience toggle is
// off, then return to silence. Keep that restore in one place so the two
// preview paths cannot drift apart.
function restorePreviewMasterLater() {
    window.setTimeout(() => {
        if (enabled) return;
        try { masterGain?.gain.setTargetAtTime(0, audioContext.currentTime, 0.12); } catch { /* context closed */ }
    }, 3600);
}

export function previewGoblinTideAmbience(scene = {}, seedText = '') {
    if (loadPaused || hiddenPaused) return { kind: 'tide', text: 'Audio is paused while the realm loads.' };
    const context = getContext();
    if (!context) return { kind: 'tide', text: 'Audio is unavailable in this browser.' };
    primeContext(context);
    context.resume?.().catch(() => {});
    const tide = scene || {};
    const text = String(tide.text || (tide.waveName ? tide.waveName + ' moves through the trees.' : 'A goblin tide is near.'));
    // The ambience toggle can be off while the player asks for this one cue.
    // Raise the master gain for the preview and restore silence afterwards,
    // exactly like the forest preview; otherwise the button would be a no-op
    // for the common muted-ambience configuration.
    const restore = !enabled;
    if (restore && masterGain) {
        masterGain.gain.setTargetAtTime(Math.max(0.0001, volume), context.currentTime, 0.02);
    }
    playTideCue(tide);
    const cue = { kind: 'tide', text, seedText };
    emitCue(cue);
    if (enabled) scheduleNextCue(6500);
    if (restore) restorePreviewMasterLater();
    return cue;
}

export function previewForestAmbience(profile, scene = {}, kind = 'bird') {
    if (!profile) return { ok: false, reason: 'no-wood', cue: null, text: '' };
    if (loadPaused || hiddenPaused) return { ok: false, reason: 'paused', cue: null, text: '' };
    const cue = forestSoundCue(profile, scene, 0.5, 0.5, kind);
    const spoken = {
        ...cue,
        text: cue.text || (cue.kind === 'silence' ? 'The old wood holds its silence.' : 'The wood is still.'),
    };
    const context = getContext();
    if (!context) return { ok: false, reason: 'no-audio', cue: spoken, text: spoken.text };
    const start = () => {
        if (!masterGain || !audioContext) return false;
        const restore = !enabled;
        if (restore) masterGain.gain.setTargetAtTime(Math.max(0.0001, volume), audioContext.currentTime, 0.02);
        emitCue(spoken);
        playCue(spoken, profile, scene);
        // A requested cue must be readable and audible before the next automatic
        // one; otherwise a scheduled bird or instrument can cut it off mid-line.
        if (enabled) scheduleNextCue(6500);
        if (restore) restorePreviewMasterLater();
        return true;
    };
    if (context.state === 'running') return { ok: start(), reason: null, cue: spoken, text: spoken.text };
    primeContext(context);
    context.resume().then(() => {
        if (audioContext?.state === 'running') start();
    }).catch(() => {});
    return { ok: false, reason: 'suspended', cue: spoken, text: spoken.text };
}

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
            hiddenPaused = true;
            if (typeof window !== 'undefined' && cueTimer) window.clearTimeout(cueTimer);
            cueTimer = 0;
            stopActiveVoices();
            stopBed(0.18);
            silenceMaster();
            return;
        }
        hiddenPaused = false;
        if (!enabled || loadPaused) return;
        restoreMaster();
        if (audioContext?.state === 'running') {
            lastSceneKey = '';
            if (sceneHasSound()) {
                buildBed();
                if (!cueTimer && (currentProfile || currentMix.tide > 0.04)) scheduleNextCue(1200);
            }
        } else {
            bindUnlock();
        }
    });
}

// The first real gesture arms both the context and the saved scene. Installing
// this at module load means a player who has never touched the game yet creates
// no AudioContext while the start screen, pageshow or a restored tab is idle.
if (typeof window !== 'undefined') bindUnlock();
