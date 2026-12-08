#!/usr/bin/env bash
set -euo pipefail

# Run this only on the unprivileged validation runner.
run() {
  printf '\nRunning %s\n' "$*"
  if "$@"; then
    printf -- '- Passed `%s`\n' "$*" >> "$GITHUB_STEP_SUMMARY"
  else
    local status=$?
    printf -- '- Failed `%s` (exit %s)\n' "$*" "$status" >> "$GITHUB_STEP_SUMMARY"
    return "$status"
  fi
}

setup_audio() {
  run sudo apt-get update
  run sudo apt-get install -y csound csound-plugins libcsound64-dev libcsnd-dev libjack-jackd2-0 stk
  export LD_PRELOAD=libjack.so.0
  export VISUALCSOUND_BUILD_CYTHON=required VISUALCSOUND_SEQUENCER_IMPLEMENTATION=cython
}

backend_checks() {
  setup_audio
  run uv sync --locked --extra dev --python 3.13
  run make backend-check
  run .venv/bin/python -m backend.tools.run_playback_tests
  run uv build
}

case "$CHECKS" in
  frontend)
    run npm --prefix frontend ci
    run make frontend-check
    ;;
  backend)
    backend_checks
    ;;
  python-skill)
    cd "$PROJECT_DIR"
    run uv sync --locked --all-extras --all-groups --python 3.13
    run uv build
    run uv run --locked --no-sync --with pytest python -m pytest
    if [[ "$PROJECT_DIR" == integrations/skills/orchestron-composition-creator ]]; then
      run node --test tests/audition.test.mjs
    fi
    ;;
  rust-worker)
    run cargo +1.90.0 build --locked --release --manifest-path "$PROJECT_DIR/Cargo.toml"
    backend_checks
    ;;
  host-midi)
    export CARGO_TARGET_DIR="$RUNNER_TEMP/host-midi-target"
    run sudo apt-get update
    run sudo apt-get install -y libasound2-dev
    run cargo +1.90.0 build --locked --manifest-path "$PROJECT_DIR/Cargo.toml"
    run cargo +1.90.0 test --locked --manifest-path "$PROJECT_DIR/Cargo.toml"
    ;;
  *)
    printf 'Unknown validation profile: %s\n' "$CHECKS" >&2
    exit 1
    ;;
esac

# Keep the audited dependency graph identical to the one that passed the build.
run git diff --exit-code
