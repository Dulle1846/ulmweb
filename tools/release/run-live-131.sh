#!/bin/bash
# Versioned 3.131.0 live-capture runner. Captures all live streaming, playtest,
# lifecycle, frontier and full Prompt 6 frontier-loop proofs for both hosts sequentially.
# Usage: bash tools/release/run-live-131.sh <40-hex-runtime-commit>
# Optional environment overrides used by parallel host runners:
#   KAC_LIVE_HOSTS (space separated canonical/mirror), KAC_LIVE_LOG, KAC_LIVE_STATUS,
#   E2E_CHROMIUM_EXECUTABLE, LD_LIBRARY_PATH, FONTCONFIG_FILE.
set -u
COMMIT="${1:-}"
if [ -z "$COMMIT" ]; then echo "usage: run-live-131.sh <commit>"; exit 2; fi
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/game" || exit 1
SHORT="${COMMIT:0:8}"
VERSION=3.131.0
export LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-/tmp/kac-libs/root/usr/lib/x86_64-linux-gnu:/tmp/kac-libs/root/lib/x86_64-linux-gnu}"
export E2E_CHROMIUM_EXECUTABLE="${E2E_CHROMIUM_EXECUTABLE:-/workspace/homes/a019768b488b9aafe97c7e18/.cache/ms-playwright/chromium_headless_shell-1194/chrome-linux/headless_shell}"
export FONTCONFIG_FILE="${FONTCONFIG_FILE:-/tmp/kac-libs/fonts.conf}"
LOG="${KAC_LIVE_LOG:-/tmp/live-131.log}"
STATUS="${KAC_LIVE_STATUS:-/tmp/live-131-status}"
say() { echo "[$(date -u +%H:%M:%S)] $*" >> "$LOG"; }
run_step() {
    local label="$1" target="$2"; shift 2
    if [ -s "$target" ]; then say "SKIP $label ($target exists)"; return 0; fi
    say "START $label"
    "$@" >> "$LOG" 2>&1
    local code=$?
    if [ $code -ne 0 ] || [ ! -s "$target" ]; then
        say "FAIL $label exit=$code"
        echo "FAIL $label exit=$code" > "$STATUS"
        return 1
    fi
    say "DONE $label"
    return 0
}
: > "$STATUS"
HOST_LIST="${KAC_LIVE_HOSTS:-canonical mirror}"
for SIDE in $HOST_LIST; do
    if [ "$SIDE" = canonical ]; then HOST=https://kings-and-cards.pages.dev; else HOST=https://dulle1846.github.io/ulmweb; fi
    STREAM_DIR="../artifacts/p4-chunk-streaming/live-${SIDE}-${SHORT}"
    PLAY_DIR="../artifacts/p4-playtest/live-${SIDE}-${SHORT}"
    LIFE_DIR="../artifacts/chunk-persistence-lifecycle/live-${SIDE}-${SHORT}"
    FRONT_DIR="../artifacts/frontier-player-proof/live-${SIDE}-${SHORT}"
    P4_BASE_URL="$HOST" P4_EXPECT_COMMIT="$COMMIT" P4_EXPECT_VERSION="$VERSION" P4_OUT="$STREAM_DIR" \
        run_step "stream-$SIDE" "$STREAM_DIR/proof.json" node tests/browser/p4-chunk-streaming-proof.mjs || break
    for SCENARIO in desktop mobile-low fail-crash fail-error fail-block; do
        P4_BASE_URL="$HOST" P4_EXPECT_COMMIT="$COMMIT" P4_EXPECT_VERSION="$VERSION" P4_SCENARIO="$SCENARIO" P4_OUT="$PLAY_DIR" \
            run_step "play-$SIDE-$SCENARIO" "$PLAY_DIR/$SCENARIO.json" node tests/browser/p4-player-playtest.mjs || break 2
    done
    CHUNK_PROOF_BASE_URL="$HOST" CHUNK_PROOF_EXPECT_COMMIT="$COMMIT" CHUNK_PROOF_EXPECT_VERSION="$VERSION" CHUNK_PROOF_OUT="$LIFE_DIR" \
        run_step "lifecycle-$SIDE" "$LIFE_DIR/proof.json" node tests/browser/chunk-persistence-lifecycle.mjs || break
    FRONTIER_BASE_URL="$HOST" FRONTIER_COMMIT="$COMMIT" FRONTIER_VERSION="$VERSION" FRONTIER_OUT="$FRONT_DIR" \
        run_step "frontier-$SIDE" "$FRONT_DIR/frontier-player-proof.json" node tests/browser/frontier-player-proof.mjs || break
    LOOP_DIR="$FRONT_DIR/prompt6-loop"
    FRONTIER_BASE_URL="$HOST" FRONTIER_COMMIT="$COMMIT" FRONTIER_VERSION="$VERSION" FRONTIER_OUT="$LOOP_DIR" \
        run_step "prompt6-loop-$SIDE" "$LOOP_DIR/frontier-prompt6-loop.json" node tests/browser/frontier-prompt6-loop.mjs || break
    ZUG_BASE_URL="$HOST" ZUG_COMMIT="$COMMIT" ZUG_VERSION="$VERSION" ZUG_OUT="frontier-player-proof/live-${SIDE}-${SHORT}" \
        run_step "frontier-zug-$SIDE" "$FRONT_DIR/frontier-zug-proof.json" node tests/browser/frontier-zug-proof.mjs || break
done
if [ ! -s "$STATUS" ]; then echo "ALL_DONE" > "$STATUS"; fi
say "STATUS $(cat "$STATUS")"
