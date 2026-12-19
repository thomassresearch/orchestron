#!/bin/sh
# Invoke from the repository root. This benchmark uses only dedicated Compose projects.
set -eu
proof=tools/singer_phase0
out=output/singer-phase0
if [ -n "${TRACE_DIR:-}" ]; then out=$TRACE_DIR; fi
duration=${TRIAL_SECONDS:-600}
mkdir -p "$out"

singer_compose() { docker compose -f "$proof/compose.yaml" "$@"; }
backing_compose() {
    if [ -n "${TRACE_DIR:-}" ]; then
        docker compose -f "$proof/backing.yaml" -f "$proof/trace.yaml" "$@"
    else
        docker compose -f "$proof/backing.yaml" "$@"
    fi
}
client() { singer_compose run --rm -T client "$@"; }
browser_trial() {
    name=$1
    backing_compose up -d --force-recreate
    sleep 4
    node "$proof/browser.mjs" "$duration" "$2" 18871 18872 > "$out/$name-browser.json"
    sleep 3
    backing_compose logs --no-log-prefix | sed -n 's/^TRIAL //p' > "$out/$name-render.jsonl"
    test "$(wc -l < "$out/$name-render.jsonl")" -eq 2
    backing_compose down
}
case "$1" in
    baseline)
        singer_compose run --rm -T install
        singer_compose up -d --force-recreate singer
        for lang in en de; do client bench "$lang" 20 > "$out/solo-$lang.jsonl"; done
        client check de > "$out/cancel.json"
        client take de /results/take.f32 > "$out/take.json"
        ;;
    loaded|limited)
        # One client per language and a final set of repeated demo requests to keep inference busy.
        label=$1
        if [ "$label" = limited ]; then export THREADS=2; fi
        singer_compose up -d --force-recreate singer
        (
            deadline=$(($(date +%s) + duration + 20))
            if [ "$label" = limited ]; then
                client sustain en 22 > "$out/limited-en.jsonl"
                client sustain de 1 "$deadline" > "$out/limited-de.jsonl"
            else
                client bench en 20 > "$out/loaded-en.jsonl"
                client bench de 20 "$deadline" > "$out/loaded-de.jsonl"
            fi
        ) &
        client_pid=$!
        browser_trial "$label" yes
        wait "$client_pid"
        ;;
    prepared)
        singer_compose stop singer
        browser_trial prepared yes
        ;;
    backing)
        singer_compose stop singer
        browser_trial backing no
        ;;
    idle|paused|resident)
        singer_compose up -d --force-recreate singer
        client warmup > "$out/idle-warmup.jsonl"
        client status > "$out/before.json"
        if [ "$1" = paused ]; then
            singer_compose pause singer
            trap 'singer_compose unpause singer' EXIT
        fi
        vocals=no
        if [ "$1" = resident ]; then vocals=yes; fi
        browser_trial "$1" "$vocals"
        if [ "$1" = paused ]; then
            singer_compose unpause singer
            trap - EXIT
        fi
        client status > "$out/after.json"
        ;;
    cold)
        for n in 1 2 3; do
            singer_compose up -d --force-recreate singer
            client warmup > "$out/cold-$n.jsonl"
        done
        ;;
    amd64)
        export ARCH=amd64
        singer_compose up -d --force-recreate singer
        client smoke > "$out/amd64.jsonl"
        ;;
    cleanup)
        backing_compose down
        singer_compose down
        ;;
    *) echo "Expected baseline, loaded, limited, prepared, backing, idle, paused, resident, cold, amd64 or cleanup" >&2; exit 2 ;;
esac
