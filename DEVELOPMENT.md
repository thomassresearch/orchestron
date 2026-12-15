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
| Full local code gate | `make check` runs backend lint, isolated backend tests, frontend checks, both creator skill suites and plugin tests. |
| Fast checks without Csound playback | `make check-fast` covers backend and browser lint, the portable source mirror and selected model and CLI contracts. |
| Portable contracts and plugin | `make skill-test` runs the generator and audio tests, both clients against a temporary API and the packaged plugin tests. Use `make skill-contracts` to check generated sources alone and `make skill-parity` for the app tests shared with these clients. |
| Extracted creator workflows | `make skill-acceptance` exercises the packaged commands over HTTP against two temporary libraries. It covers authoring, playback control with mock audio, all three exports, reimport, Undo and conditional graph edits. |
| Production browser and API | `make browser-test` runs the real build and workspace in headless Chromium against a disposable library. |
| Rust MIDI helper and Python socket | `make host-midi-test` runs the helper tests and delivers fixture MIDI through the real bridge. |
| Branch coverage | `make backend-coverage`, `make frontend-coverage`, `make skill-coverage` |
| Backend lint | `make backend-check` |
| Backend tests | `make backend-test` |
| Frontend lint, Vitest, TypeScript and production build | `make frontend-check` |
| Frontend tests or build alone | `make frontend-test` or `make frontend-build` |
| Manual structure, links and documentation hook tests | `make docs-check` |
| Markdown edits | Check relative links and fragments in the edited files and run `git diff --check`. |

Coverage uses the Python sequencer with isolated per-module processes, including
multiprocessing workers, and the pinned V8 provider for browser tests. JSON reports
land under `output/coverage/`. The backend and skills reports use statement and branch
counts, and the frontend report also lists lines and functions. Browser integration
and native parity checks run separately. Do not pool their denominators. The
skill targets prepare the Patch Creator audio environment using its locked extras
and run Performance Creator integration tests with the backend development extras.

The browser suite uses the shared drumkit test fixture, a temporary SQLite database
and the mock realtime audio engine. Run `cd frontend && npx playwright install chromium`
if neither Playwright Chromium nor Google Chrome is installed. On Linux, install Chromium's
system libraries with Playwright's `--with-deps` option. Set `ORCHESTRON_SCREENSHOTS` to
an absolute directory to capture the revision-conflict walkthrough. The host test needs
Rust and Cargo plus the helper's platform dependencies. Both suites use loopback only.
Neither opens a user library or requires a physical MIDI device.

For instrument or example changes also verify the raw drumkit template and run the
frontend and Docker build checks in the [agent guide](AGENTS.md#working-rules).

## Pull request checks

The [application workflow](.github/workflows/application.yml) always reports a
single **Application checks** result. Select it in branch protection to require
all applicable jobs. The [selector](tools/review_ci.py) checks the merge against
the base commit, including both paths of a rename. Shared contracts and fixtures
run the full set. Frontend changes also exercise the browser and the skill
round trip. Changes limited to the host helper run the Rust and Python socket
test. Plugin changes run both skills and extract the package. Performance Creator
changes also exercise draft contention, replacement and recovery between processes
on Windows. Run `python -IB integrations/tests/test_draft_lock.py` with the skill's
Python 3.13 environment to repeat this test on the current platform. Manual dispatch
runs every suite. The native playback matrix and manual checks are independent.

To reproduce the selection locally, use `python3 tools/review_ci.py select --base BASE_COMMIT`.
After the coverage targets, run `python3 tools/review_ci.py report --suite backend --base BASE_COMMIT`
and repeat for `frontend` and `skills`. Both commands compare committed changes to
`HEAD`. The report counts measured outcomes whose branch source line was added or
modified. It lists missing outcomes and unmeasured source files for review. A file
without a changed branch does not add to the denominator. The workflow retains each
suite's raw coverage artifact for 14 days. The gate checks successful execution,
with changed-line coverage reported separately.

## Playback CI and benchmarks

The [playback workflow](.github/workflows/backend-playback.yml) checks the Csound 6
binding, DSP, native PCM and Rust worker parity, sequencer fingerprints in both
modes, and wheel loading on Linux AMD64/ARM64 and Apple Silicon/Intel macOS. Pull
requests run the full Cython suite on Ubuntu AMD64 and Apple Silicon, with focused
Python fallback and transport tests on Ubuntu AMD64. Before a release or after a
native build change, run the workflow manually with **Run the full Cython suite on
all four platforms** enabled.

Linux checks preload `libjack.so.0` so Csound plugin reloads cannot exhaust
thread-local storage keys by repeatedly unloading JACK. The
[CI test runner](backend/tools/run_playback_tests.py) isolates backend modules in
fresh processes because native Csound state can survive engine cleanup. Trance Gate
stress cases run in separate processes as well. Failed or crashed processes fail
the suite.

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

### Performance controller render cost

Pass a native instrument export and its live controller node IDs to the benchmark.
The first ID selects the representative single-control run.

```bash
uv run python -m backend.tools.benchmark_performance_controls "Feral Wire.orch.instrument.json" memory wander ratio coupling grain speed
```

The benchmark exports an eight-note, four-second chord and renders it in Csound
at 48 kHz with `ksmps=1`. It routes both outputs through Master and checks for
a nonzero peak on each channel during warmup. Six unused assignments must
produce a byte-identical CSD. The benchmark rotates the render order and reports
the median of seven child-process CPU times, including Csound startup and the
instrument release, with disk audio output disabled.

Feral Wire on Apple Silicon with double-precision Csound 6.18 produced these
medians. Small differences between identical static CSDs reflect run-to-run variation.

| Eight-voice workload | Median CPU seconds | Change from baseline |
| --- | ---: | ---: |
| Unassigned baseline | 1.8801 | — |
| Six static assignments | 1.8881 | +0.43% |
| Memory curve | 1.8466 | −1.78% |
| Six simultaneous curves | 1.9997 | +6.36% |

## Dependabot remediation

[Remediate Dependabot alerts](.github/workflows/dependabot-remediation.yml) runs
Mondays at 04:37 UTC. You can also run it from **Actions** on the default branch.
Leave the alert number blank to select the highest-severity eligible alert, or
enter an open alert number to prioritize it. Each run attempts one alert.
The job summaries show outstanding alerts, patch eligibility, audit findings,
build and test results, and any resulting draft PR.

- `DEPENDABOT_TOKEN` needs repository **Dependabot alerts: read** permission.
- `OPENAI_API_KEY` must have access to `gpt-6.1-terra`. The workflow checks
  access through the Models API and uses the Codex CLI with low reasoning effort.
  [OpenAI model reference](https://developers.openai.com/api/docs/models/gpt-6.1-terra)
- The default publisher uses `GITHUB_TOKEN`. Enable **Allow GitHub Actions to
  create and approve pull requests** in the repository's Actions settings.
  A maintainer must then approve the PR's workflow runs. For unattended CI, add
  `REMEDIATION_PR_TOKEN` as a repository-scoped fine-grained PAT with
  **Contents: read/write** and **Pull requests: read/write**. A GitHub App
  installation token with those permissions can also be supplied by minting it
  in the publish job. Existing CI path filters still apply.
  [GitHub token and workflow triggers](https://docs.github.com/en/actions/concepts/security/github_token)

The [project map](.github/dependabot-remediation/projects.json) pairs tracked
manifests and lockfiles for npm, uv/PyPI and Cargo. The workflow prefers the first
compatible patched release. It leaves unsupported version ranges, missing fixes
and major upgrades for manual review. The validation runner compares OSV audits
of the original and candidate lockfiles. Pre-existing findings appear in the
summary. The selected advisory and newly reported findings block publishing.

Selection and publication get their own credentials. Codex receives the OpenAI
key and the selected alert metadata. Validation runs on a separate runner with
no repository secrets. The publisher checks the artifact hash and dependency
file scope against the selected revision before committing. GitHub reevaluates
alerts after the usual merge and dependency graph update.

To extract a reusable workflow, move the workflow, prompt, setup and remediation
helper together. Retain the project map and validation commands as caller-specific
inputs. Keep the publish job independent of project commands.

## Refactoring rules

- Preserve REST, WebSocket, persisted-state and export contracts across structural moves.
- Separate moves from algorithm changes, mass formatting and dependency upgrades.
- Add characterization tests before splitting a module with many callers.
- Keep user-visible labels synchronized across English, German, French and Spanish.
