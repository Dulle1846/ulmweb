// ═══════════════════════════════════════════════════════════════
//  CHUNK LIFECYCLE — explicit states, allowed transitions and counters
//
//  Pure lifecycle vocabulary shared by the streamer execution engine and
//  tests. Keeping the transition table in one module makes every state change
//  auditable and prevents the planner/cache from inventing their own states.
// ═══════════════════════════════════════════════════════════════

export const CHUNK_STATE = Object.freeze({
    NOT_GENERATED: 'not-generated',
    QUEUED: 'queued',
    GENERATING: 'generating',
    GENERATED: 'generated',
    LOADING: 'loading',
    LOADED: 'loaded',
    ACTIVE_SIMULATED: 'active-simulated',
    PARTIAL_SIMULATED: 'partial-simulated',
    UNLOADING: 'unloading',
    SAVED: 'saved',
    DURABLE: 'durable',
    FAILED_RECOVERABLE: 'failed-recoverable',
});

export const CHUNK_STATES = Object.freeze(Object.values(CHUNK_STATE));

export const CHUNK_TRANSITIONS = Object.freeze({
    [CHUNK_STATE.NOT_GENERATED]: Object.freeze([
        CHUNK_STATE.QUEUED, CHUNK_STATE.LOADING, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.QUEUED]: Object.freeze([
        CHUNK_STATE.GENERATING, CHUNK_STATE.NOT_GENERATED, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.GENERATING]: Object.freeze([
        CHUNK_STATE.GENERATED, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.GENERATED]: Object.freeze([
        CHUNK_STATE.LOADING, CHUNK_STATE.PARTIAL_SIMULATED, CHUNK_STATE.UNLOADING,
        CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.LOADING]: Object.freeze([
        CHUNK_STATE.LOADED, CHUNK_STATE.UNLOADING, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.LOADED]: Object.freeze([
        CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.PARTIAL_SIMULATED,
        CHUNK_STATE.LOADING, CHUNK_STATE.UNLOADING, CHUNK_STATE.FAILED_RECOVERABLE,
    ]),
    [CHUNK_STATE.ACTIVE_SIMULATED]: Object.freeze([
        CHUNK_STATE.PARTIAL_SIMULATED, CHUNK_STATE.LOADING, CHUNK_STATE.UNLOADING,
    ]),
    [CHUNK_STATE.PARTIAL_SIMULATED]: Object.freeze([
        CHUNK_STATE.ACTIVE_SIMULATED, CHUNK_STATE.LOADING, CHUNK_STATE.UNLOADING,
    ]),
    [CHUNK_STATE.UNLOADING]: Object.freeze([
        CHUNK_STATE.SAVED, CHUNK_STATE.DURABLE, CHUNK_STATE.NOT_GENERATED,
        CHUNK_STATE.QUEUED, CHUNK_STATE.LOADING,
    ]),
    [CHUNK_STATE.SAVED]: Object.freeze([
        CHUNK_STATE.DURABLE, CHUNK_STATE.LOADING, CHUNK_STATE.QUEUED,
    ]),
    [CHUNK_STATE.DURABLE]: Object.freeze([
        CHUNK_STATE.LOADING, CHUNK_STATE.QUEUED, CHUNK_STATE.UNLOADING,
        CHUNK_STATE.NOT_GENERATED,
    ]),
    [CHUNK_STATE.FAILED_RECOVERABLE]: Object.freeze([
        CHUNK_STATE.QUEUED, CHUNK_STATE.LOADING, CHUNK_STATE.NOT_GENERATED,
    ]),
});

export const RESIDENT_CHUNK_STATES = Object.freeze([
    CHUNK_STATE.GENERATED,
    CHUNK_STATE.LOADED,
    CHUNK_STATE.ACTIVE_SIMULATED,
    CHUNK_STATE.PARTIAL_SIMULATED,
]);

export const TERMINAL_CHUNK_STATES = Object.freeze([
    CHUNK_STATE.DURABLE,
    CHUNK_STATE.SAVED,
]);

export function chunkTransitionAllowed(from, to) {
    return Boolean((CHUNK_TRANSITIONS[from] || []).includes(to));
}

export function assertChunkTransition(from, to, key = 'chunk', reason = '') {
    if (from === to) return false;
    if (!chunkTransitionAllowed(from, to)) {
        throw new Error(`Invalid chunk transition ${from} -> ${to} for ${key} (${reason || 'no reason'})`);
    }
    return true;
}

export function createChunkCounters() {
    return Object.fromEntries(CHUNK_STATES.map(state => [state, 0]));
}
