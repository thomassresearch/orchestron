#!/bin/sh
# From the repository root: sh tools/dx7/browser/build.sh /tmp/dx7-browser-assets
set -eu
assets=${1:?Provide an output directory}
mkdir -p "$assets"
cp tools/dx7/browser/index.html tools/dx7/browser/tap.js "$assets/"
cp frontend/src/audio/browserClockProcessor.js "$assets/processor.js"
bundler=frontend/node_modules/.bin/rolldown
"$bundler" frontend/src/audio/browserClockWorker.ts -f esm -o "$assets/worker.js"
"$bundler" tools/dx7/browser/trial.js -f esm --transform.define 'import.meta.env:{}' -o "$assets/trial.js"
