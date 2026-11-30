#!/usr/bin/env bash
# Watchdog for a running forge-loop workflow: exit once nothing under <dir> has
# changed for <idle_seconds>. Point it at the run's transcript directory (the
# Workflow launch result prints it) and run it as a background Bash task; its
# exit means no engine agent has written anything for that long.
# usage: watch_idle.sh <dir> [idle_seconds=1500] [interval=60]
set -u
d="$1"; idle="${2:-1500}"; step="${3:-60}"
[ -d "$d" ] || { echo "NO_DIR $d"; exit 2; }
fp() { ls -lR "$d" 2>/dev/null | shasum -a 256 | cut -d' ' -f1; }
last="$(fp)"; quiet=0
while :; do
  sleep "$step"
  now="$(fp)"
  if [ "$now" = "$last" ]; then quiet=$((quiet + step)); else quiet=0; last="$now"; fi
  if [ "$quiet" -ge "$idle" ]; then echo "IDLE ${quiet}s: nothing changed under $d"; exit 0; fi
done
