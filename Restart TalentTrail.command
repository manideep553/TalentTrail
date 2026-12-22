#!/bin/bash
# Double-click to stop the running TalentTrail server (if any) and start it again.
cd "$(dirname "$0")" || exit 1
PORT=$(grep -E '^PORT=' .env 2>/dev/null | tail -1 | cut -d= -f2 | tr -d '[:space:]')
PORT=${PORT:-4173}
PIDS=$(lsof -ti "tcp:$PORT" 2>/dev/null)
if [ -n "$PIDS" ]; then
  echo "Stopping the server on port $PORT..."
  kill $PIDS 2>/dev/null
  sleep 2
fi
echo "Starting TalentTrail on http://127.0.0.1:$PORT (close this window or press Ctrl+C to stop)"
(sleep 4; open "http://127.0.0.1:$PORT") &
npm start
