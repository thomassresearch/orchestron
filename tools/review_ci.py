"""Choose the pull request test suites and summarize branches on edited lines."""

import argparse
from collections import defaultdict
from html import escape
import json
from pathlib import Path
import re
import subprocess

ROOT = Path(__file__).resolve().parents[1]
SUITES = ("backend", "frontend", "skills", "browser", "host-midi", "windows-drafts")
SHARED = {
    ".github/workflows/application.yml", "Makefile", "tools/review_ci.py", "tools/test_review_ci.py",
    "pyproject.toml", "uv.lock", "hatch_build.py", "Dockerfile", ".dockerignore",
}


def select(paths):
    """Include consumers of shared fixtures, generated sources and API contracts."""
    jobs = set()
    for path in paths:
        if path in SHARED or path.startswith(("backend/app/", "backend/tests/fixtures/", "tools/dx7/")):
            return list(SUITES)
        if path.startswith("backend/"):
            jobs.update(("backend", "skills", "browser", "host-midi"))
        if path.startswith("frontend/") or path in (".nvmrc", "examples/instruments/template/analog_drumkit.patch.json"):
            jobs.update(("frontend", "browser", "skills"))
        if path.startswith("host-midi-helper/"):
            jobs.add("host-midi")
        if path.startswith(("integrations/", "tools/sync_skill_")) or path == "LICENSE":
            jobs.add("skills")
        if path.startswith("integrations/skills/orchestron-performance-creator/") or path == "integrations/tests/test_draft_lock.py":
            jobs.add("windows-drafts")
    return [name for name in SUITES if name in jobs]


def git_diff(base, *args):
    revision = subprocess.check_output(
        ["git", "rev-parse", "--verify", "--end-of-options", base + "^{commit}"], cwd=ROOT, text=True,
    ).strip()
    return subprocess.check_output(
        ["git", "-c", "core.quotePath=false", "diff", "--no-ext-diff", "--no-renames", "--no-color",
         *args, revision, "HEAD", "--"], cwd=ROOT,
    ).decode("utf-8", errors="replace")


def edited_lines(diff):
    """New-side hunk lines only. Pure deletions have a zero-length new range."""
    edits = defaultdict(set)
    path = None
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            path = None
        elif path is None and line.startswith("+++ b/"):
            path = line[6:].rstrip("\t")
        elif path and line.startswith("@@ "):
            match = re.match(r"@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", line)
            if match:
                start, count = match.groups(default="1")
                if int(count):
                    edits[path].update(range(int(start), int(start) + int(count)))
    return edits


def branch_counts(suite, folder):
    """Keep every branch outcome, including multiple outcomes on one source line."""
    counts = {}
    if suite == "frontend":
        for line in (folder / "frontend/lcov.info").read_text(encoding="utf-8").splitlines():
            if line.startswith("SF:"):
                entries = counts.setdefault("frontend/" + line[3:], [])
            elif line.startswith("BRDA:"):
                number, _, _, hits = line[5:].split(",")
                entries.append((int(number), hits != "-" and int(hits) > 0))
    else:
        files = json.loads((folder / f"{suite}.json").read_bytes())["files"]
        for path, data in files.items():
            counts[path] = [(number, hit) for hit, key in ((True, "executed_branches"), (False, "missing_branches"))
                            for number, _ in data[key]]
    if not counts:
        raise ValueError(f"Empty {suite} coverage report")
    return counts


def measured_source(suite, path):
    if suite == "frontend":
        return (path.startswith("frontend/src/") and path.endswith((".tsx", ".ts", ".js"))
                and not path.endswith((".test.tsx", ".test.ts", ".test.js", ".d.ts", "/scope.testHelpers.ts")))
    if suite == "backend":
        return path.startswith("backend/app/") and path.endswith(".py")
    return re.match(r"integrations/skills/orchestron-(?:patch|performance)-creator/(?:src|scripts)/.*\.py$", path)


def display(path):
    return "`" + escape(path[:300]).replace("`", "&#96;").replace("|", "&#124;") + "`"


def report(suite, edits, counts):
    rows, unmeasured = [], []
    covered = total = 0
    for path, changed in edits.items():
        if path not in counts:
            if measured_source(suite, path):
                unmeasured.append(path)
            continue
        outcomes = [(line, hit) for line, hit in counts[path] if line in changed]
        if outcomes:
            missed = sorted({line for line, hit in outcomes if not hit})
            hits = sum(hit for _, hit in outcomes)
            total += len(outcomes)
            covered += hits
            rows.append((len(outcomes) - hits, path, hits, missed))

    print(f"## {suite} branch coverage on changed lines\n")
    if total:
        print(f"**{covered}/{total} ({covered / total:.1%})** measured outcomes exercised.\n")
        print("| Source | Covered | Lines with missed outcomes |\n| --- | ---: | --- |")
        for count, path, hits, missed in sorted(rows, key=lambda row: (-row[0], row[1]))[:75]:
            lines = ", ".join(map(str, missed[:20])) + (" …" if len(missed) > 20 else "")
            print(f"| {display(path)} | {hits}/{hits + count} | {lines or '—'} |")
        print()
    else:
        print("No measured branch outcomes on added or modified lines.\n")
    if unmeasured:
        print(f"Missing from coverage ({len(unmeasured)} files) —", ", ".join(map(display, sorted(unmeasured)[:20])))
    print("\nCounts use branch source lines in this suite only. See the artifact for the full report.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    choose = commands.add_parser("select")
    choose.add_argument("--base", help="Without a base, run all suites.")
    summary = commands.add_parser("report")
    summary.add_argument("--base", required=True)
    summary.add_argument("--suite", choices=("backend", "frontend", "skills"), required=True)
    args = parser.parse_args()
    if args.command == "select":
        selected = select(git_diff(args.base, "--name-only", "-z").split("\0")) if args.base else list(SUITES)
        print(json.dumps(selected, separators=(",", ":")))
    else:
        diff = git_diff(args.base, "--unified=0", "--inter-hunk-context=0")
        report(args.suite, edited_lines(diff), branch_counts(args.suite, ROOT / "output/coverage"))


if __name__ == "__main__":
    main()
