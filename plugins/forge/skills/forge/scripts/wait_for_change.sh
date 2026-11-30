#!/usr/bin/env bash
# Block until <file> changes content, or until <max_seconds> pass.
# Run it as a background Bash task: when it exits, Claude is re-invoked,
# which is what keeps an idle autodev run alive without burning tokens.
# usage: wait_for_change.sh <file> [max_seconds=1200] [interval=20]
set -u
f="$1"; max="${2:-1200}"; step="${3:-20}"
h() { shasum -a 256 "$f" 2>/dev/null | cut -d' ' -f1; }
start="$(h)"; t=0
while [ "$t" -lt "$max" ]; do
  sleep "$step"; t=$((t + step))
  if [ "$(h)" != "$start" ]; then echo "CHANGED after ${t}s"; exit 0; fi
done
echo "TIMEOUT after ${max}s"
