#!/bin/sh
# Run at repository root. Only disposable qualification projects are addressed.
set -eu
dir=tools/singer_qualification
out=output/singer-phase7
fixture=backend/tests/fixtures/singer/phrases.json
mkdir -p "$out"
stack() {
  docker compose -p orch-singer7 -f docker-compose.yaml -f singer/qualification.yaml -f "$dir/images.yaml" "$@"
}
engine() { docker compose -p orch-singer7-transport -f "$dir/transport.yaml" "$@"; }
app_python() { stack exec -T orchestron .venv/bin/python "$@"; }
restart() {
  stack restart singer
  stack up --no-build --pull never -d --wait singer
}
solo() {
  app_python -m backend.tools.singer_qualification "$@" < "$fixture"
}
choir() {
  app_python -m backend.tools.singer_choir_qualification --seed "$1" --cases "$2:$3:$4" < "$fixture"
}
transport() {
  stage=$1
  vocals=$2
  engine up -d --force-recreate --pull never
  sleep 4
  single=$(engine port single 8000 | cut -d: -f2)
  parallel=$(engine port parallel 8000 | cut -d: -f2)
  client=
  if [ "$stage" = loaded ] || [ "$stage" = limited ]; then
    set -- - 630
    if [ "$stage" = limited ]; then set -- "$@" --soak-only; fi
    app_python "$@" < "$dir/durations.py" > "$out/$stage-cpu.jsonl" &
    client=$!
  fi
  date -u
  node tools/singer_phase0/browser.mjs 600 "$vocals" "$single" "$parallel" > "$out/$stage-browser.json"
  sleep 3
  engine logs --no-log-prefix | sed -n 's/^TRIAL //p' > "$out/$stage-render.jsonl"
  test "$(wc -l < "$out/$stage-render.jsonl")" -eq 2
  engine down
  if [ -n "$client" ]; then wait "$client"; fi
  date -u
}
faults() {
  # Kill only the spawned inference child of this dedicated Compose service.
  : > "$out/faults.log"
  stack exec -T orchestron .venv/bin/python - <"$dir/pressure.py" >"$out/faults.log" 2>&1 &
  pressure=$!
  i=0
  until grep -q '^worker ready' "$out/faults.log"; do
   i=$((i+1))
   if [ "$i" -gt 320 ] || ! kill -0 "$pressure"; then tail -10 "$out/faults.log"; exit 1; fi
   sleep 0.2
  done
  stack exec -T singer python - <<'PY'
import os,signal
from pathlib import Path
children=[p for p in Path('/proc').glob('[0-9]*/cmdline') if b'--multiprocessing-fork' in p.read_bytes().split(b'\x00')]
assert len(children)==1
os.kill(int(children[0].parent.name),signal.SIGKILL)
PY
  wait "$pressure" || { tail -10 "$out/faults.log"; exit 1; }
  tail -3 "$out/faults.log"
}
case "$1" in
  faults) faults ;;
  idle-cpu)
    for language in en de; do
      for i in 1 2 3; do
        restart
        runs=1
        if [ "$i" = 3 ]; then runs=21; fi
        solo --language "$language" --runs "$runs" > "$out/cold-$language-$i.jsonl"
      done
    done
    ;;
  choir)
    # Vary the seed between modes to exclude prefix-cache hits.
    for language in en de; do
      choir 74 "$language" hybrid 1:4:16:32 > "$out/$language-hybrid.jsonl"
      choir 180 "$language" doubled 4:16:32 > "$out/$language-doubled.jsonl"
      choir 880 "$language" independent 4:16:32 > "$out/$language-independent.jsonl"
    done
    stack cp orchestron:/tmp/choir "$out/choir"
    ;;
  choir-loaded)
    restart
    for source in tools/singer_phase0/backing.py tools/singer_phase0/reader.py tools/singer_phase0/pull_trace.py singer/tests/with_csound.py; do
      stack cp "$source" orchestron:/tmp/
    done
    for language in en de; do
      for mode in hybrid doubled independent; do
        sizes=4:16:32
        if [ "$mode" = hybrid ]; then sizes=1:4:16:32; fi
        case "$mode" in
          hybrid) seed=74 ;;
          doubled) seed=180 ;;
          independent) seed=880 ;;
        esac
        stack exec -T -e PYTHONPATH=/app -e VISUALCSOUND_SEQUENCER_IMPLEMENTATION=cython orchestron \
          .venv/bin/python /tmp/with_csound.py --choir --seed "$seed" --cases "$language:$mode:$sizes" \
          --output /tmp/choir-load < "$fixture" > "$out/load-$language-$mode.jsonl"
      done
    done
    ;;
  durations)
    app_python - 0 < "$dir/durations.py" > "$out/idle-cpu.jsonl"
    ;;
  backing|prepared)
    stack stop singer
    if [ "$1" = backing ]; then transport backing no; else transport prepared yes; fi
    ;;
  idle|loaded|paused|limited)
    if [ "$1" = limited ]; then export SINGER_CPUS=2; fi
    stack up -d --no-build --pull never --wait singer
    solo --language de --runs 1 > "$out/$1-warmup.jsonl"
    if [ "$1" = idle ]; then transport idle no; else transport "$1" yes; fi
    ;;
  *)
    echo "Choose faults, idle-cpu, choir, choir-loaded, durations, backing, idle, prepared, loaded, limited or paused." >&2
    exit 2
    ;;
esac
