#!/bin/sh
set -eu
web=${1:-output/singer-phase0/web}
mkdir -p "$web"
echo '<!doctype html><script type="module" src="trial.js"></script>' > "$web/index.html"
cp frontend/src/audio/browserClockProcessor.js "$web/processor.js"
cp tools/singer_phase0/trace-worker.js "$web/"
bundler=frontend/node_modules/.bin/rolldown
"$bundler" frontend/src/audio/browserClockWorker.ts -f esm -o "$web/worker.js"
"$bundler" tools/singer_phase0/trial.js -f esm --transform.define 'import.meta.env:{}' -o "$web/trial.js"
