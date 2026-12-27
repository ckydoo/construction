#!/usr/bin/env bash
# Stops the private copy started by start.sh, and nothing else.
LAB=${READY_LAB:-/tmp/myla-ready}; PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
[ -f "$LAB/.myla-ready" ] || exit 0
for p in "$LAB"/pids/*; do [ -f "$p" ] && { pkill -P "$(cat "$p")"; kill "$(cat "$p")"; } 2>/dev/null; done
AS=(); [ "$(id -u)" = 0 ] && AS=(runuser -u postgres --)
[ -d "$LAB/db" ] && "${AS[@]}" "$PGBIN/pg_ctl" -D "$LAB/db" -m immediate stop >/dev/null
exit 0
