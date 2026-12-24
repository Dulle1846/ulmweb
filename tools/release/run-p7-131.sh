#!/bin/bash
# Versioned 3.131.0 live Prompt 7 player-proof runner.
# Captures the Prompt 7 world-content player proof on both public hosts.
# Usage: bash tools/release/run-p7-131.sh <40-hex-runtime-commit>
# Optional environment overrides: KAC_P7_HOSTS (canonical mirror), KAC_P7_LOG,
# KAC_P7_STATUS, KAC_P7_ATTEMPTS (default 3), E2E_CHROMIUM_EXECUTABLE,
# LD_LIBRARY_PATH, FONTCONFIG_FILE.
set -u
COMMIT="${1:-}"
if [ -z "$COMMIT" ]; then echo "usage: run-p7-131.sh <commit>"; exit 2; fi
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/game" || exit 1
SHORT="${COMMIT:0:8}"
VERSION=3.131.0
export LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-/tmp/kac-libs/root/usr/lib/x86_64-linux-gnu:/tmp/kac-libs/root/lib/x86_64-linux-gnu}"
export FONTCONFIG_FILE="${FONTCONFIG_FILE:-/tmp/kac-libs/fonts.conf}"
LOG="${KAC_P7_LOG:-/tmp/p7-131.log}"
STATUS="${KAC_P7_STATUS:-/tmp/p7-131-status}"
ATTEMPTS="${KAC_P7_ATTEMPTS:-3}"
say() { echo "[$(date -u +%H:%M:%S)] $*" >> "$LOG"; }
proof_ok() {
    node -e 'try { const j = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit(j && j.ok === true && Array.isArray(j.failures) && j.failures.length === 0 ? 0 : 1); } catch { process.exit(1); }' "$1"
}
: > "$STATUS"
HOST_LIST="${KAC_P7_HOSTS:-canonical mirror}"
for SIDE in $HOST_LIST; do
    if [ "$SIDE" = canonical ]; then HOST=https://kings-and-cards.pages.dev; else HOST=https://dulle1846.github.io/ulmweb; fi
    OUT_DIR="../artifacts/p7-world-content/live-${SIDE}-${SHORT}"
    ok=0
    for attempt in $(seq 1 "$ATTEMPTS"); do
        if [ -s "$OUT_DIR/proof.json" ] && proof_ok "$OUT_DIR/proof.json"; then
            say "SKIP p7-$SIDE ($OUT_DIR/proof.json already passed)"
            ok=1
            break
        fi
        if [ -s "$OUT_DIR/proof.json" ] && ! proof_ok "$OUT_DIR/proof.json"; then
            cp "$OUT_DIR/proof.json" "/tmp/p7-prev-$SIDE.json" 2>/dev/null || true
        fi
        rm -rf "$OUT_DIR"
        if [ -s "/tmp/p7-prev-$SIDE.json" ]; then
            mkdir -p "$OUT_DIR"
            cp "/tmp/p7-prev-$SIDE.json" "$OUT_DIR/proof-failed-attempt-$((attempt - 1)).json" 2>/dev/null || true
            rm -f "/tmp/p7-prev-$SIDE.json"
        fi
        say "START p7-$SIDE attempt=$attempt"
        P7_BASE_URL="$HOST" P7_EXPECT_COMMIT="$COMMIT" P7_EXPECT_VERSION="$VERSION" P7_OUT="$OUT_DIR" \
            node tests/browser/p7-world-content-proof.mjs >> "$LOG" 2>&1
        code=$?
        if [ $code -eq 0 ] && [ -s "$OUT_DIR/proof.json" ] && proof_ok "$OUT_DIR/proof.json"; then
            say "DONE p7-$SIDE attempt=$attempt"
            ok=1
            break
        fi
        say "RETRY p7-$SIDE attempt=$attempt exit=$code"
        cp "$OUT_DIR/proof.json" "$OUT_DIR/proof-failed-$attempt.json" 2>/dev/null || true
    done
    if [ "$ok" -ne 1 ]; then echo "FAIL p7-$SIDE" > "$STATUS"; exit 1; fi
done
if [ ! -s "$STATUS" ]; then echo "ALL_DONE" > "$STATUS"; fi
say "STATUS $(cat "$STATUS")"
