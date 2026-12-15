"""Collect Python branch coverage across the same isolated processes as the normal code gate."""

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from coverage import Coverage

ROOT = Path(__file__).resolve().parents[2]
SKILLS = ROOT / "integrations/skills"
PATCH = SKILLS / "orchestron-patch-creator"
PERFORMANCE = SKILLS / "orchestron-performance-creator"


def collect(suite, destination, work, paths):
    backend = suite == "backend"
    sources = [ROOT / "backend/app"] if backend else [
        skill / directory for skill in (PATCH, PERFORMANCE) for directory in ("src", "scripts")
    ]
    config = work / "coverage.ini"
    config.write_text(
        "[run]\nbranch = True\nparallel = True\n"
        f"data_file = {work / 'results'}\n"
        f"source = {', '.join(map(str, sources))}\n"
        + ("concurrency = thread, multiprocessing\n" if backend else ""),
        encoding="utf-8",
    )
    # Limit instrumentation to these children, including workers launched by Csound tests.
    (work / "sitecustomize.py").write_text("import coverage\ncoverage.process_startup()\n", encoding="utf-8")
    env = os.environ.copy()
    env.update(COVERAGE_PROCESS_START=str(config), VISUALCSOUND_SEQUENCER_IMPLEMENTATION="python",
               PYTHONPATH=os.pathsep.join(filter(None, [str(work), str(ROOT), env.get("PYTHONPATH")])))
    if backend:
        commands = [[sys.executable, "-m", "backend.tools.run_playback_tests", *paths]]
    else:
        patch_python = PATCH / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
        if not patch_python.exists():
            raise SystemExit("Prepare the locked Patch Creator audio environment with make skill-deps.")
        commands = [
            [str(patch_python), "-m", "unittest", "discover", "-s", str(PATCH / "tests")],
            [sys.executable, "-m", "pytest", "-q", "-rs", str(PERFORMANCE / "tests")],
        ]
    result = 0
    for command in commands:
        code = subprocess.run(command, cwd=ROOT, env=env, check=False).returncode
        result = result or code
    cov = Coverage(config_file=str(config))
    cov.combine(strict=True)
    destination.mkdir(parents=True, exist_ok=True)
    output = destination / f"{suite}.json"
    cov.json_report(outfile=str(output))
    totals = json.loads(output.read_bytes())["totals"]
    print(f"{suite} coverage in {output}\n"
          f'{totals["covered_lines"]}/{totals["num_statements"]} statements, '
          f'{totals["covered_branches"]}/{totals["num_branches"]} branches')
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("suite", choices=("backend", "skills"))
    parser.add_argument("--output", type=Path, default=ROOT / "output/coverage")
    parser.add_argument("paths", nargs="*", help="Optional list of backend modules for focused checks.")
    args = parser.parse_args()
    if args.suite == "skills" and args.paths:
        parser.error("Module filters are available for the backend suite only.")
    with TemporaryDirectory(prefix="orchestron-coverage-") as directory:
        return collect(args.suite, args.output.resolve(), Path(directory).resolve(), args.paths)


if __name__ == "__main__":
    raise SystemExit(main())
