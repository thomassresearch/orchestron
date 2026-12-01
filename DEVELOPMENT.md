# Development checks

Run these commands from the repository root. The [Makefile](Makefile) defines the
targets and the [frontend scripts](frontend/package.json) define the browser checks.

For a local frontend build, run `nvm install` from the repository root, then
`make frontend-install frontend-build`. Frontend Make targets select the installed
nvm version pinned in [.nvmrc](.nvmrc), including when run by the stop hook.
If you use another Node version manager, put the pinned version on your PATH. Keep that version
in sync with the frontend build stage in the [Dockerfile](Dockerfile).

| Change or check | Command |
| --- | --- |
| Full local code gate | `make check` runs backend lint, backend tests and frontend checks. |
| Backend lint | `make backend-check` |
| Backend tests | `make backend-test` |
| Frontend lint, Vitest, TypeScript and production build | `make frontend-check` |
| Frontend tests or build alone | `make frontend-test` or `make frontend-build` |
| Manual structure, links and documentation hook tests | `make docs-check` |
| Markdown edits | Check relative links and fragments in the edited files and run `git diff --check`. |

For instrument or example changes also verify the raw drumkit template and run the
frontend and Docker build checks in the [agent guide](AGENTS.md#working-rules).

## Playback CI and benchmarks

The [playback workflow](.github/workflows/backend-playback.yml) runs the Python and
Cython sequencer implementations on Linux and macOS. It checks the native Csound 6
binding before testing. The [CI test runner](backend/tools/run_playback_tests.py)
runs each backend test module in a fresh process because native Csound state can
survive engine cleanup. Trance Gate stress cases run in separate processes as well.
Failed or crashed processes fail the suite.

| Measurement | Command |
| --- | --- |
| Browser render, pad boundaries and sparse Score sequencing | `make benchmark-runtime` |
| Cold, cached and one-pad preparation using the TB303 fixture | `uv run --extra dev python -m backend.tools.benchmark_sequencer_preparation` |
| Native playback comparison and fingerprints | `make benchmark-playback` |
| Native single-sample control-period render loop | `make benchmark-render-loop` |

Compare timing on the same machine with the same engine, fixtures and settings.
Run benchmarks separately from builds and tests. The August 2026 same-machine
refactor measurements below are historical context. They were diagnostic runs.

| Refactor point | Median render/audio ratio, 128 tracks | Median simultaneous pad boundary, 128 tracks |
| --- | ---: | ---: |
| Before refactoring | 0.010 | 0.485 ms |
| After caching sync-master IDs | 0.010 | 0.451 ms |
| After UI and session-service extraction | 0.009 | 0.435 ms |
| After store and runtime-service extraction | 0.009 | 0.441 ms |

See [compiled playback](BACKEND.md#compiled-sequencer-playback) for implementation
selection, build modes and parity checks.

## Refactoring rules

- Preserve REST, WebSocket, persisted-state and export contracts across structural moves.
- Separate moves from algorithm changes, mass formatting and dependency upgrades.
- Add characterization tests before splitting a module with many callers.
- Keep user-visible labels synchronized across English, German, French and Spanish.
