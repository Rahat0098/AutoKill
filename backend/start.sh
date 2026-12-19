#!/bin/sh
# AutoPilot clone backend with a watchdog.
# Usage: ./start.sh            (PORT=8787)
#        PORT=9000 ./start.sh  (custom port)
# Ctrl+C stops the watchdog and the server. Any server exit (even code 0)
# restarts it, so killing the node process does not take the watchdog down.
cd "$(dirname "$0")" || exit 1
export PORT="${PORT:-8787}"
trap 'echo; echo "[watchdog] stopping"; [ -n "$CHILD" ] && kill "$CHILD" 2>/dev/null; exit 0' INT TERM
while true; do
  NODE_OPTIONS=--max-old-space-size=256 node server.js &
  CHILD=$!
  wait "$CHILD"
  CODE=$?
  CHILD=
  echo "[watchdog] backend exited (code $CODE) — restarting in 2s"
  sleep 2
done
