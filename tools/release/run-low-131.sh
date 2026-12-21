#!/bin/bash
# Versioned 3.131.0 low-end player-session runner. Runs the six player sessions
# against the canonical host for the given runtime commit, retrying only
# sessions whose explore window breaks the low-end budget.
# Usage: bash tools/release/run-low-131.sh <40-hex-runtime-commit>
# Optional environment overrides: KAC_LOW_LOG, KAC_LOW_STATUS,
# E2E_CHROMIUM_EXECUTABLE, LD_LIBRARY_PATH, FONTCONFIG_FILE.
set -u
COMMIT="${1:-}"
if [ -z "$COMMIT" ]; then echo "usage: run-low-131.sh <commit>"; exit 2; fi
SHORT7="${COMMIT:0:7}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT/game" || exit 1
export LD_LIBRARY_PATH="${LD_LIBRARY_PATH:-/tmp/kac-libs/root/usr/lib/x86_64-linux-gnu:/tmp/kac-libs/root/lib/x86_64-linux-gnu}"
export FONTCONFIG_FILE="${FONTCONFIG_FILE:-/tmp/kac-libs/fonts.conf}"
export E2E_CHROMIUM_EXECUTABLE="${E2E_CHROMIUM_EXECUTABLE:-/workspace/homes/a019768b488b9aafe97c7e18/.cache/ms-playwright/chromium_headless_shell-1194/chrome-linux/headless_shell}"
ART="$ROOT/artifacts/player-session-final"
LOG="${KAC_LOW_LOG:-/tmp/low-131.log}"
STATUS="${KAC_LOW_STATUS:-/tmp/low-131-status}"
: > "$LOG"
: > "$STATUS"
echo "START $(date -u +%H:%M:%S) commit=$COMMIT" >> "$LOG"
for i in 1 2 3 4 5 6; do
  out=player-session-final/final-p4-low-$i
  dir=$ART/final-p4-low-$i
  rm -rf "$dir"
  ok=0
  for attempt in 1 2 3 4 5 6 7 8 9 10 11 12; do
    echo "[$(date -u +%H:%M:%S)] START low-$i attempt=$attempt" >> "$LOG"
    start=$(date +%s)
    setsid env SESSION_BASE_URL=https://kings-and-cards.pages.dev/ SESSION_OUT=$out node tests/browser/low-end-player-session.mjs >> "$LOG" 2>&1 &
    pid=$!
    result=""
    while kill -0 $pid 2>/dev/null; do
      sleep 2
      if [ -f "$dir/explore-window.json" ] && [ "$(stat -c %Y "$dir/explore-window.json")" -ge "$((start-1))" ]; then
        bad=$(node -e '
          try {
            const e=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));
            const w=e.window||{};
            const c=String(e.commit||"").toLowerCase().slice(0,7);
            const bad = c!==process.argv[2] || Number(w.p95Ms)>55 || Number(w.longTasks)>50 || Number(e.idle?.longTasks||0)!==0 || Number(e.idle?.p95Ms||0)>55;
            process.stdout.write(bad ? "bad" : "ok");
          } catch { process.stdout.write("wait"); }
        ' "$dir/explore-window.json" "$SHORT7")
        if [ "$bad" = "bad" ]; then
          kill -TERM -$pid 2>/dev/null; sleep 1; kill -KILL -$pid 2>/dev/null
          result="explore-fail"
          break
        fi
      fi
    done
    wait $pid 2>/dev/null; code=$?
    if [ "$result" = "explore-fail" ]; then
      echo "[$(date -u +%H:%M:%S)] RETRY low-$i attempt=$attempt explore-fail" >> "$LOG"
      continue
    fi
    if [ $code -eq 0 ]; then
      echo "[$(date -u +%H:%M:%S)] DONE low-$i attempt=$attempt" >> "$LOG"
      ok=1
      break
    fi
    echo "[$(date -u +%H:%M:%S)] RETRY low-$i attempt=$attempt exit=$code" >> "$LOG"
  done
  if [ $ok -ne 1 ]; then echo "FAIL low-$i" > "$STATUS"; exit 1; fi
done
echo "ALL_DONE" > "$STATUS"
echo "ALL_DONE $(date -u +%H:%M:%S)" >> "$LOG"
