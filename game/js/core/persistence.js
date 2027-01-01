// Local player profiles and versioned browser saves.
// This adapter is intentionally device-local. It is not server authentication.
//
// The envelope is migrated on read: a save written by an older build (or one
// without a version marker at all) is normalised to the current version instead
// of being discarded. A save from a newer build is never guessed at.
const PROFILE_KEY = "kings-and-cards:profiles:v1";
const ACTIVE_PROFILE_KEY = "kings-and-cards:active-profile:v1";
const SETTINGS_KEY = "kings-and-cards:settings:v1";
export const SAVE_VERSION = 2;
export const LEGACY_SAVE_VERSIONS = Object.freeze([1]);

function readJson(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : fallback;
    } catch {
        return fallback;
    }
}

function writeJson(key, value) {
    localStorage.setItem(key, JSON.stringify(value));
}

// The stored text that writeJson produces for a current-version envelope always
// opens with the version field, so the save writer can recognise that text and
// copy it to the backup slot without parsing a multi-megabyte realm first.
// A cut-off write can still open with the version field, so the closing brace is
// part of the test: a text that does not end there is not an envelope the writer
// may copy over the recovery slot. Writing truncated text into the backup would
// destroy the last good realm at exactly the moment the backup is needed.
function isRawCurrentEnvelope(raw) {
    return typeof raw === "string" &&
        raw.startsWith('{"version":' + SAVE_VERSION + ",") &&
        raw.endsWith("}");
}

function readRawSave(profileId) {
    try {
        return localStorage.getItem(saveKey(profileId));
    } catch {
        return null;
    }
}

export function listLocalProfiles() {
    const profiles=readJson(PROFILE_KEY, []);
    return Array.isArray(profiles)?profiles.filter(profile=>profile&&typeof profile==="object"&&typeof profile.id==="string"):[];
}

export function getActiveProfile() {
    try {
        const id = localStorage.getItem(ACTIVE_PROFILE_KEY);
        return listLocalProfiles().find(profile => profile.id === id) || null;
    } catch {
        return null;
    }
}

export function createLocalProfile(displayName, requestedProfileId = null) {
    const name = String(displayName || "").trim().slice(0, 32);
    if (!name) throw new Error("Enter a player name first.");
    const requestedId = requestedProfileId === null || requestedProfileId === undefined
        ? null
        : String(requestedProfileId).trim();
    if (requestedId !== null && !/^[A-Za-z0-9_-]{1,128}$/.test(requestedId)) {
        throw new Error("That save uses an invalid local profile id.");
    }
    const profiles = listLocalProfiles();
    // A restored backup keeps the identity it was exported with. Reuse an
    // existing slot instead of creating a duplicate with the same id.
    const existing = requestedId ? profiles.find(profile => profile.id === requestedId) : null;
    if (existing) {
        localStorage.setItem(ACTIVE_PROFILE_KEY, existing.id);
        return existing;
    }
    const profile = {
        id: requestedId || globalThis.crypto?.randomUUID?.() || "local-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
        displayName: name,
        createdAt: new Date().toISOString(),
        kind: "local"
    };
    profiles.push(profile);
    writeJson(PROFILE_KEY, profiles);
    localStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);
    return profile;
}

export function selectLocalProfile(profileId) {
    const profile = listLocalProfiles().find(item => item.id === profileId);
    if (!profile) throw new Error("That local player profile does not exist in this browser.");
    localStorage.setItem(ACTIVE_PROFILE_KEY, profile.id);
    return profile;
}

function saveKeyFor(version, profileId) {
    return "kings-and-cards:save:v" + version + ":" + profileId;
}

function backupKeyFor(version, profileId) {
    return "kings-and-cards:save-backup:v" + version + ":" + profileId;
}

function saveKey(profileId) {
    return saveKeyFor(SAVE_VERSION, profileId);
}

function backupKey(profileId) {
    return backupKeyFor(SAVE_VERSION, profileId);
}

// Accepts every known envelope version, including a missing version field.
export function migrateSaveEnvelope(value, profileId) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (!value.snapshot || typeof value.snapshot !== "object" || Array.isArray(value.snapshot)) return null;
    if (value.profileId !== profileId) return null;
    const declared = Number(value.version);
    const version = Number.isFinite(declared) ? Math.max(0, Math.floor(declared)) : 0;
    if (version > SAVE_VERSION) return null;
    return {
        ...value,
        version: SAVE_VERSION,
        savedAt: typeof value.savedAt === "string" && value.savedAt ? value.savedAt : new Date(0).toISOString(),
        migratedFrom: version < SAVE_VERSION ? version : null,
        snapshot: value.snapshot
    };
}

// A full browser storage throws a DOMException whose text names the storage
// key and the quota. Players cannot act on that, so the save path reports the
// one thing they can do: make room.
function describeSaveFailure(error) {
    const name = String(error?.name || "");
    const message = String(error?.message || "");
    if (name === "QuotaExceededError" || name === "NS_ERROR_DOM_QUOTA_REACHED" ||
        Number(error?.code) === 22 || Number(error?.code) === 1014 || /quota/i.test(message)) {
        const friendly = new Error("This device is out of space for saves. Delete an old realm in LOAD, or free some browser space for this site, then save again.");
        friendly.name = "SaveQuotaError";
        friendly.cause = error;
        return friendly;
    }
    return error;
}

export function writeLocalSave(profileId, snapshot) {
    if (!profileId) throw new Error("Create a local player profile before saving.");
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) {
        throw new TypeError("A valid realm snapshot is required.");
    }
    const envelope = {
        version: SAVE_VERSION,
        savedAt: new Date().toISOString(),
        profileId,
        snapshot
    };
    // Preserve the last readable save (current or legacy) before replacing the
    // primary slot. A quota failure on the backup never blocks the new save.
    //
    // The stored primary text of a current-version envelope IS the envelope the
    // backup must hold, so the common path copies that text straight across and
    // never parses the old realm. JSON.parse of a multi-megabyte mature save was
    // the largest single task of the autosave write on a low-end device: the
    // frame ledger timed the sliced bake but not this blocking read. Only a
    // missing, legacy, recovered or unreadable primary is parsed and rebuilt.
    const rawPrimary = readRawSave(profileId);
    const fastBackup = isRawCurrentEnvelope(rawPrimary);
    const current = fastBackup ? null : readLocalSave(profileId);
    if (fastBackup || current) {
        const { restoredFromBackup, ...previous } = current || {};
        try {
            localStorage.setItem(backupKey(profileId), fastBackup ? rawPrimary : JSON.stringify(previous));
        } catch {
            // A large realm can fill the origin on its own, so the full second
            // copy is refused. Keep a slim recovery copy instead of leaving the
            // player with no safety net at all: the event log is the largest
            // optional field and is rebuilt on load. This path does parse the
            // previous realm, because the slim copy needs the envelope itself.
            try {
                const source = fastBackup ? readLocalSave(profileId) : current;
                const { restoredFromBackup: slimRestored, ...slimPrevious } = source || {};
                localStorage.setItem(backupKey(profileId), JSON.stringify(slimEnvelope(slimPrevious)));
            } catch { /* storage genuinely full */ }
        }
    }
    try {
        writeJson(saveKey(profileId), envelope);
    } catch (error) {
        // The backup can itself consume the quota that the authoritative save
        // needs. Drop only the recovery copy and retry the primary slot; if the
        // primary still cannot fit, keep the original failure so the UI can
        // report it instead of pretending the realm was saved.
        try { localStorage.removeItem(backupKey(profileId)); } catch { /* storage unavailable */ }
        pruneForeignBackups(profileId);
        try {
            writeJson(saveKey(profileId), envelope);
        } catch {
            throw describeSaveFailure(error);
        }
    }
    return envelope.savedAt;
}

// A recovery copy only has to restore the realm, not its reading history.
function slimEnvelope(envelope) {
    const snapshot = envelope?.snapshot;
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return envelope;
    return { ...envelope, snapshot: { ...snapshot, eventTimeline: null } };
}

// A backup slot is a recovery copy, never the only copy of a realm. When the
// origin is full because a player has left other realms behind, their recovery
// copies are dead weight: drop those before refusing the realm being played. A
// primary save slot is never touched here.
function pruneForeignBackups(profileId) {
    const prefixes = ["kings-and-cards:save-backup:v" + SAVE_VERSION + ":", ...LEGACY_SAVE_VERSIONS.map(version => "kings-and-cards:save-backup:v" + version + ":")];
    const own = backupKey(profileId);
    try {
        const doomed = [];
        for (let index = 0; index < localStorage.length; index += 1) {
            const key = localStorage.key(index);
            if (!key || key === own) continue;
            if (prefixes.some(prefix => key.startsWith(prefix))) doomed.push(key);
        }
        for (const key of doomed) localStorage.removeItem(key);
        return doomed.length;
    } catch {
        return 0;
    }
}

export function readLocalSave(profileId) {
    if (!profileId) return null;
    const candidates = [
        { key: saveKey(profileId), backup: false },
        ...LEGACY_SAVE_VERSIONS.map(version => ({ key: saveKeyFor(version, profileId), backup: false })),
        { key: backupKey(profileId), backup: true },
        ...LEGACY_SAVE_VERSIONS.map(version => ({ key: backupKeyFor(version, profileId), backup: true }))
    ];
    for (const candidate of candidates) {
        const envelope = migrateSaveEnvelope(readJson(candidate.key, null), profileId);
        if (!envelope) continue;
        return candidate.backup ? { ...envelope, restoredFromBackup: true } : envelope;
    }
    return null;
}

// Two realms in one browser carry the same profile name, so the archive list
// could not tell them apart: the only difference a player saw was the save
// time, and the row next to it was the one with DELETE on it. The envelope
// already holds the realm name and its year, so report them with the rest of
// the save info. `realm` is empty when an old save has no name to give.
export function getLocalSaveInfo(profileId) {
    const value = readLocalSave(profileId);
    if (!value) return null;
    const snapshot = value.snapshot && typeof value.snapshot === "object" ? value.snapshot : {};
    const realm = typeof snapshot.kingdomName === "string" ? snapshot.kingdomName.trim() : "";
    const year = Number(snapshot.year);
    return {
        savedAt: value.savedAt,
        version: value.version,
        migratedFrom: value.migratedFrom ?? null,
        restoredFromBackup: Boolean(value.restoredFromBackup),
        realm,
        year: Number.isFinite(year) && year > 0 ? Math.floor(year) : 0
    };
}

// Realm saves are the only large thing this origin stores, and a player who
// founds a few realms fills the whole browser budget with his own old saves.
// The quota message points at LOAD, so LOAD has to be able to delete one:
// this removes every stored copy of one realm, current and legacy, and not one
// byte of any other realm.
export function deleteLocalSave(profileId) {
    const id = String(profileId || "").trim();
    if (!id) throw new Error("Pick a realm to delete.");
    const removed = [];
    for (const version of [...LEGACY_SAVE_VERSIONS, SAVE_VERSION]) {
        for (const key of [saveKeyFor(version, id), backupKeyFor(version, id)]) {
            try {
                if (localStorage.getItem(key) !== null) {
                    localStorage.removeItem(key);
                    removed.push(key);
                }
            } catch { /* storage unavailable */ }
        }
    }
    return removed;
}

// How much room the saved realms take in this browser, so the LOAD list and the
// quota message can say it in the player's own numbers instead of "out of
// space".
export function localSaveUsage() {
    const usage = { chars: 0, realms: [] };
    const prefixes = [
        ...LEGACY_SAVE_VERSIONS.flatMap(version => ["kings-and-cards:save:v" + version + ":", "kings-and-cards:save-backup:v" + version + ":"]),
        "kings-and-cards:save:v" + SAVE_VERSION + ":",
        "kings-and-cards:save-backup:v" + SAVE_VERSION + ":"
    ];
    try {
        for (let index = 0; index < localStorage.length; index += 1) {
            const key = localStorage.key(index);
            if (!key) continue;
            const prefix = prefixes.find(candidate => key.startsWith(candidate));
            if (!prefix) continue;
            const chars = key.length + (localStorage.getItem(key) || "").length;
            const profileId = key.slice(prefix.length);
            const realm = usage.realms.find(entry => entry.profileId === profileId);
            usage.chars += chars;
            if (realm) realm.chars += chars;
            else usage.realms.push({ profileId, chars });
        }
    } catch { /* storage unavailable */ }
    usage.realms.sort((left, right) => right.chars - left.chars);
    return usage;
}

const FRAME_LIMITS = new Set([30, 60]);
const RENDER_SCALES = new Set([0.5, 0.7, 0.85, 1]);
const DEFAULT_SETTINGS = Object.freeze({
    musicEnabled: true,
    musicVolume: 0.22,
    showTooltips: true,
    showDeltas: true,
    // The atlas sheet is the shipped look. Existing players can switch it off
    // in Options and get the exact previous palette and map chrome back.
    tabletopFinish: true,
    reduceMotion: false,
    highContrast: false,
    frameLimit: 60,
    renderScale: 1,
    showFps: false,
    timeOfDay: 12,
    forestAmbience: true,
    forestAmbienceVolume: 0.3,
    forestSubtitles: false,
    forestColorblind: false,
    forestCanopyContrast: false,
    forestFontScale: "normal",
    forestPerformance: false,
    forestReducedParticles: false,
    forestMapView: "detailed",
});
const FOREST_FONT_SCALES = new Set(["normal", "large", "xlarge"]);
const FOREST_MAP_VIEWS = new Set(["detailed", "symbolic"]);

// matchMedia is absent when this module runs under the test runner, which is
// what keeps the default deterministic there.
function systemPrefersReducedMotion() {
    return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches === true;
}

export function normalizeSettings(rawSettings = {}) {
    const settings = rawSettings && typeof rawSettings === "object" ? rawSettings : {};
    const musicVolume = Number(settings.musicVolume);
    const forestAmbienceVolume = Number(settings.forestAmbienceVolume);
    const frameLimit = Number(settings.frameLimit);
    const renderScale = Number(settings.renderScale);
    const timeOfDay = Number(settings.timeOfDay);
    return {
        musicEnabled: settings.musicEnabled !== false,
        musicVolume: Number.isFinite(musicVolume) ? Math.max(0, Math.min(1, musicVolume)) : DEFAULT_SETTINGS.musicVolume,
        showTooltips: settings.showTooltips !== false,
        showDeltas: settings.showDeltas !== false,
        tabletopFinish: settings.tabletopFinish !== false,
        // A player whose system asks for less motion should not have to hunt for
        // the toggle: an unset choice follows the operating system, and an
        // explicit choice in Settings always wins over it.
        reduceMotion: settings.reduceMotion === true || (settings.reduceMotion === undefined && systemPrefersReducedMotion()),
        highContrast: settings.highContrast === true,
        frameLimit: FRAME_LIMITS.has(frameLimit) ? frameLimit : DEFAULT_SETTINGS.frameLimit,
        renderScale: RENDER_SCALES.has(renderScale) ? renderScale : DEFAULT_SETTINGS.renderScale,
        showFps: settings.showFps === true,
        // Quarter-hour control: twilight is continuous, so the saved setting
        // keeps its minutes instead of snapping to an hourly step.
        timeOfDay: Number.isFinite(timeOfDay) ? Math.max(0, Math.min(23.75, Math.round(timeOfDay * 4) / 4)) : DEFAULT_SETTINGS.timeOfDay,
        forestAmbience: settings.forestAmbience !== false,
        forestAmbienceVolume: Number.isFinite(forestAmbienceVolume) ? Math.max(0, Math.min(1, forestAmbienceVolume)) : DEFAULT_SETTINGS.forestAmbienceVolume,
        forestSubtitles: settings.forestSubtitles === true,
        forestColorblind: settings.forestColorblind === true,
        forestCanopyContrast: settings.forestCanopyContrast === true,
        forestFontScale: FOREST_FONT_SCALES.has(settings.forestFontScale) ? settings.forestFontScale : DEFAULT_SETTINGS.forestFontScale,
        forestPerformance: settings.forestPerformance === true,
        forestReducedParticles: settings.forestReducedParticles === true,
        forestMapView: FOREST_MAP_VIEWS.has(settings.forestMapView) ? settings.forestMapView : DEFAULT_SETTINGS.forestMapView,
    };
}

export function loadSettings() {
    return normalizeSettings(readJson(SETTINGS_KEY, {}));
}

export function saveSettings(settings) {
    writeJson(SETTINGS_KEY, normalizeSettings(settings));
}
