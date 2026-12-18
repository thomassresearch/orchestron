SHELL := /bin/bash
.DEFAULT_GOAL := frontend-build

.PHONY: docs-check
docs-check:
	node tools/build_user_docs_pdf.mjs --check
	node --test tools/manual.test.mjs tools/sync_github_wiki.test.mjs
	python3 -m unittest discover -s .codex/hooks/tests

MIDI_PULSE_BIN := tools/midi_pulse
MIDI_PULSE_SRC := tools/midi_pulse.c
MIDI_PULSE_CFLAGS := -O2 -Wall -Wextra -std=c11
MIDI_PULSE_LDFLAGS := -framework CoreMIDI -framework CoreFoundation
MIDI_STATS_BIN := tools/midi_stats
MIDI_STATS_SRC := tools/midi_stats.c

.PHONY: frontend-install frontend-build frontend-test frontend-check backend-test backend-check check benchmark-runtime benchmark-playback benchmark-render-loop build test run run-debug midi-pulse-build midi-pulse midi-stats-build midi-stats

PATCH_SKILL := integrations/skills/orchestron-patch-creator
PERFORMANCE_SKILL := integrations/skills/orchestron-performance-creator

.PHONY: skill-deps skill-contracts skill-parity skill-test skill-acceptance skill-coverage backend-coverage frontend-coverage check-fast browser-test host-midi-test
FRONTEND_TARGETS := frontend-install frontend-build frontend-test frontend-check frontend-coverage check-fast browser-test skill-test skill-coverage skill-parity
NODE_VERSION := $(shell cat .nvmrc)
NVM_NODE_BIN := $(or $(NVM_DIR),$(HOME)/.nvm)/versions/node/v$(NODE_VERSION)/bin

# Noninteractive callers such as the stop hook do not run nvm use.
$(FRONTEND_TARGETS) check-node: export PATH := $(NVM_NODE_BIN):$(PATH)
$(FRONTEND_TARGETS): check-node

.PHONY: check-node
check-node:
	@test "$$(node -v)" = "v$(NODE_VERSION)" || { echo "Use Node $(NODE_VERSION) for this project (nvm install && nvm use)." >&2; exit 1; }

frontend-install:
	cd frontend && npm ci

frontend-build:
	cd frontend && npm run build

frontend-test:
	cd frontend && npm test

frontend-check:
	cd frontend && npm run check

browser-test:
	uv run --locked --extra dev python -m backend.tools.check_browser

host-midi-test:
	cargo test --locked --manifest-path host-midi-helper/Cargo.toml
	uv run --locked --extra dev python -m backend.tools.check_host_midi_bridge

frontend-coverage:
	cd frontend && npm run coverage

backend-test:
	uv run --locked --extra dev python -m backend.tools.run_playback_tests

backend-coverage:
	uv run --locked --extra dev python -m backend.tools.run_coverage backend

backend-check:
	uv run --locked --extra dev ruff check backend/app backend/tests backend/tools hatch_build.py tools/sync_skill_contracts.py tools/sync_skill_commands.py tools/review_ci.py tools/test_review_ci.py
	uv run --locked --extra dev python -m unittest tools.test_review_ci

skill-deps:
	uv sync --locked --project $(PATCH_SKILL) --extra audio --extra test
	uv lock --check --project $(PERFORMANCE_SKILL)

skill-contracts:
	uv run --locked --extra dev python tools/sync_skill_contracts.py --check
	uv run --locked --extra dev python tools/sync_skill_commands.py --check

skill-parity: skill-contracts
	uv run --locked --extra dev python -m backend.tools.run_playback_tests \
		backend/tests/test_skill_contracts.py backend/tests/test_sequencer_meter_timing.py \
		backend/tests/test_controller_steps.py backend/tests/test_performance_controller_midi.py
	cd frontend && npm test -- src/store/authoredFormats.test.ts src/store/controllerSteps.test.ts \
		src/store/automationActions.test.ts src/lib/sequencerMeterTiming.test.ts

skill-acceptance:
	uv run --locked --extra dev python -m backend.tools.check_skill_package

skill-test: skill-contracts skill-deps skill-acceptance
	uv run --locked --project $(PATCH_SKILL) --extra audio --extra test python -m unittest discover -s $(PATCH_SKILL)/tests
	uv run --locked --extra dev pytest -q -rs $(PERFORMANCE_SKILL)/tests
	uv run --locked --extra dev python -m unittest discover -s integrations/tests

skill-coverage: skill-contracts skill-deps
	uv run --locked --extra dev python -m backend.tools.run_coverage skills

check-fast: backend-check skill-contracts
	uv run --locked --extra dev pytest -q backend/tests/test_skill_contracts.py $(PATCH_SKILL)/tests/test_generator.py $(PERFORMANCE_SKILL)/tests/test_song_contracts.py $(PERFORMANCE_SKILL)/tests/test_step_timing.py
	cd frontend && npm run lint

check: backend-check backend-test frontend-check skill-test

benchmark-runtime:
	uv run --extra dev python -m backend.tools.benchmark_browser_clock_render
	uv run --extra dev python -m backend.tools.benchmark_sequencer_boundary
	uv run --extra dev python -m backend.tools.benchmark_score_sequencer

# Longer native Csound/API comparison; keeps raw paired samples and output hashes.
benchmark-playback:
	uv run --extra dev python -m backend.tools.benchmark_cython_playback --output output/playback-comparison

benchmark-render-loop:
	uv run --extra dev python -m backend.tools.benchmark_render_loop --output output/render-loop-ksmps1/current.json

build: frontend-build

test: backend-test frontend-test

run:
	uv run uvicorn backend.app.main:app --reload --log-level error --no-access-log --ws-per-message-deflate false

run-debug:
	VISUALCSOUND_DEBUG=1 uv run uvicorn backend.app.main:app --reload --log-level info --ws-per-message-deflate false

midi-pulse-build: $(MIDI_PULSE_BIN)

$(MIDI_PULSE_BIN): $(MIDI_PULSE_SRC)
	clang $(MIDI_PULSE_CFLAGS) -o $(MIDI_PULSE_BIN) $(MIDI_PULSE_SRC) $(MIDI_PULSE_LDFLAGS)

midi-pulse: midi-pulse-build
	@echo "Built $(MIDI_PULSE_BIN)"
	@echo "List destinations: ./$(MIDI_PULSE_BIN) --list"
	@echo "Example send: ./$(MIDI_PULSE_BIN) --dest 0 --channel 1 --interval-ms 10 --count 1000"

midi-stats-build: $(MIDI_STATS_BIN)

$(MIDI_STATS_BIN): $(MIDI_STATS_SRC)
	clang $(MIDI_PULSE_CFLAGS) -o $(MIDI_STATS_BIN) $(MIDI_STATS_SRC) $(MIDI_PULSE_LDFLAGS)

midi-stats: midi-stats-build
	@echo "Built $(MIDI_STATS_BIN)"
	@echo "List sources: ./$(MIDI_STATS_BIN) --list"
	@echo "Example receive: ./$(MIDI_STATS_BIN) --dest 0 --channel 1 --report-every 200"
