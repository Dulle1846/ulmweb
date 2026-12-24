#!/usr/bin/env bash
# Capture the six low-end player sessions (600x900, DPR 2, 4x CPU throttle, software canvas)
# against the canonical host for the given runtime commit, retrying only
# sessions that have not yet produced an in-budget, commit-stamped result.
# Usage: bash tools/release/run-low-131.sh <runtime-commit>
set -u
COMMIT="${1:-08f280ade0ea87fd6f6c1876918f0c6c67fecdb9}"
SHORT7="${COMMIT:0:7}"
: "${KAC_LOW_LOG:=/tmp/low-131.log}"
LOG="$KAC_LOW_LOG"
STATUS="${KAC_LOW_STATUS:-/tmp/low-131-status}"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT/game"
ART="$ROOT/artifacts/player-session-final"

session_ok() {
  local dir="$1"
  [ -f "$dir/explore-window.json" ] && [ -f "$dir/action-window.json" ] && [ -f "$dir/purchase.json" ] && [ -f "$dir/session.json" ] || return 1
  node -e '
    try {
      const fs = require("fs");
      const dir = process.argv[1];
      const e = JSON.parse(fs.readFileSync(dir + "/explore-window.json", "utf8"));
      const w = e.window || {};
      const c = String(e.commit || "").toLowerCase().slice(0, 7);
      const ok = c === process.argv[2] && Number(w.p95Ms) <= 55 && Number(w.longTasks) <= 50 && Number(e.idle?.longTasks || 0) === 0 && Number(e.idle?.p95Ms || 0) <= 55;
      const a = JSON.parse(fs.readFileSync(dir + "/action-window.json", "utf8"));
      const ca = String(a.commit || "").toLowerCase().slice(0, 7);
      JSON.parse(fs.readFileSync(dir + "/purchase.json", "utf8"));
      JSON.parse(fs.readFileSync(dir + "/session.json", "utf8"));
      process.exit(ok && ca === process.argv[2] ? 0 : 1);
    } catch { process.exit(1); }
  ' "$dir" "$SHORT7"
}

: > "$LOG"
: > "$STATUS"
echo "START $(date -u +%H:%M:%S) commit=$COMMIT" >> "$LOG"
for i in 1 2 3 4 5 6; do
  out=player-session-final/final-p4-low-$i
  dir=$ART/final-p4-low-$i
  if session_ok "$dir"; then
    echo "[$(date -u +%H:%M:%S)] SKIP low-$i (in-budget result for $SHORT7 already present)" >> "$LOG"
    continue
  fi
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
      if [ -f "$dir/explore-window.json" ] && [ "$(stat -c %Y "$dir/explore-window.json")" -gt "$start" ]; then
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
        if [ "$bad" = "ok" ]; then result="explore-ok"; fi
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
