# Singer release rehearsal

Run from the repository root on a dedicated machine with Docker Compose supporting `!override` and `!reset`, the [development dependencies](../../DEVELOPMENT.md), Chrome and Csound. Use reviewed local image pairs and [voice archives](../../INSTALL.docker.md#private-singer-service). Never mount the app's working volume. Record the Git revision, local image IDs, host, Docker Desktop VM resources and app defaults with each run.

## Fresh install and upgrade

The [driver](rehearse.py) loads the [standalone release file](../../docker-compose.release.yaml) first. It then applies [disposable storage and ports](../../singer/qualification.yaml) and [local image names](images.yaml). Keep these overrides last so the rehearsal never uses the live `orchestron_data` volume.

Stage three local pairs under the same repository name. The companion name adds `-singer` before the tag. Use a previous release known to read Singer selections, a candidate built with `--build-arg SINGER_AUTHORING=0` and the same candidate with authoring enabled. For example, with the previous pair already tagged `orch-check:previous` and `orch-check-singer:previous`, run

```sh
docker build --build-arg SINGER_AUTHORING=0 -t orch-check:reader .
docker build -t orch-check:candidate .
docker build -f singer/Dockerfile -t orch-check-singer:candidate .
docker tag orch-check-singer:candidate orch-check-singer:reader
uv run --locked --extra dev python -m tools.singer_qualification.rehearse \
  --repository orch-check --archives archives --previous previous --reader reader \
  --candidate candidate --output output/singer-rehearsal
```

Choose a new output directory for each run. [The driver](rehearse.py) never pulls or publishes an image. It creates two randomly named projects with loopback-only app ports and removes only its own volumes. It rejects a damaged archive, installs with the network disabled, restarts, prepares both languages, repeats installation, forces a stale socket, stops the renderer and exports the selected takes. Once the app has exited it renders moved CSDs, changes the exchange MIDI pitches and compares float PCM with audio jobs. On the second store, it imports the ZIPs without models, installs the matching revision and checks both selections across a reader upgrade, authoring upgrade and compatible rollback.

Keep captures local. Do not commit models, WAV files, project ZIPs or logs with sensitive data. Test the tagged pairs separately when available. A local tag proves no registry behavior.

## CPU and transport

The [measurement script](measure.sh) reserves projects `orch-singer7` and `orch-singer7-transport`. Ensure both names and `output/singer-phase7` are unused. Use a clean checkout and default buffering. This harness does not need the prototype. Put only the three reviewed archives in `archives/`.

```sh
qualification() {
  docker compose -p orch-singer7 -f docker-compose.yaml -f singer/qualification.yaml \
    -f tools/singer_qualification/images.yaml "$@"
}
qualification build orchestron singer
qualification up -d --wait orchestron singer
qualification run --rm --no-deps -v "$PWD/archives:/archives:ro" singer-install python -m singer.install --offline
qualification restart singer
qualification up -d --wait singer
qualification exec -T singer python - < singer/tests/check_cpu.py
qualification exec -T orchestron .venv/bin/python - < singer/tests/limits.py
out=output/singer-phase7
sh tools/singer_phase0/assets.sh "$out/web"
probe() {
  qualification exec -T orchestron .venv/bin/python -m backend.tools.singer_playback_qualification "$@"
}
probe --save-takes /tmp/takes > "$out/replay.jsonl"
qualification cp orchestron:/tmp/takes "$out/takes"
probe --passage > "$out/passage.jsonl"
for kernel in python cython; do
  qualification exec -T -e VISUALCSOUND_SEQUENCER_IMPLEMENTATION="$kernel" orchestron \
    .venv/bin/python -m backend.tools.singer_playback_qualification --clock > "$out/clock-$kernel.jsonl"
done
for stage in faults idle-cpu choir durations choir-loaded backing idle prepared loaded; do
  sh tools/singer_qualification/measure.sh "$stage" || exit 1
done
```

The `faults` stage fills the queue and deliberately kills the spawned inference child inside the dedicated renderer. Use it only on this disposable stack. It checks recovery, a slow result read and lease expiry. The `choir-loaded` stage starts with an empty member cache and runs the same sizes with a Csound mix. Each case gets one timing in each condition.

Use the same VM resources for a complete series. The solo tests restart the service three times per language and run 20 fresh inferences in the final process. The choir uses separate seeds to avoid reusing members across sizes and modes. The duration sweep stretches complete words to 1.5, 4.5, 10 and 20 seconds. For loaded measurements it then repeats both demos to cover the browser window. Time the first preparations separately from cache hits.

[Transport](transport.py) reuses the phase 0 backing workload and test WebSocket adapter. Both app containers run Cython, production Csound, the Score sequencer and the real page reader at 48 kHz and 32 samples per block. A fifth source plays a verified German take every ten seconds in the vocal conditions. Chrome uses the real worker and muted worklet with the local live settings. Do not run builds during timing. Compare the server refill distributions, active seconds, exact start sequence, misses, errors, written and consumed frames and browser under/overruns. Include any prefetch beyond 600 seconds when counting starts. Repeat with `sh tools/singer_qualification/measure.sh paused` to leave the loaded model resident without submitting new inference. Run `sh tools/singer_qualification/measure.sh limited` for another ten-minute concurrent trial with the test companion capped at two CPUs. That trial stops the load after the sweep and browser window even when fewer than 20 full demos fit.

Run `.venv/bin/python tools/singer_qualification/report.py output/singer-phase7` for a JSON summary. Each four-value duration or ratio lists minimum, median, linearly interpolated p95 and maximum. Refills list p50, p95, p99 and maximum. The report checks coverage and retains failure counters. Review them before making a release decision. A fast-as-possible clock probe can encounter the normal admission cooldown after a slow block. Preserve the rejected result and run the affected cell alone in a fresh process.

After archiving the observations, use `qualification down --volumes` and `docker compose -p orch-singer7-transport -f tools/singer_qualification/transport.yaml down` only for these disposable projects. See the [release checklist](../../documentation/docker_images.md#qualify-singer-before-tagging).
