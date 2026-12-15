"""Refresh portable skill modules from the app, or check them without writing."""

import argparse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "backend/app"
SKILLS = ROOT / "integrations/skills"
PATCH = SKILLS / "orchestron-patch-creator/src/orchestron_patch"
PERFORMANCE = SKILLS / "orchestron-performance-creator/src/orchestron"
COPIES = (
    (APP / "models/instrument_type.py", PATCH / "cli/instrument_type.py"),
    (APP / "services/formula_language.py", PATCH / "cli/formula_language.py"),
    (APP / "services/formula_language.py", PERFORMANCE / "cli/formula_language.py"),
    (APP / "services/sequencer_timing_migration.py", PERFORMANCE / "timing_migration.py"),
    (APP / "models/clip_transposition_validation.py", PERFORMANCE / "clip_transposition.py"),
    (APP / "models/authored_formats.py", PERFORMANCE / "authored_formats.py"),
)


def synchronize(*, check):
    differences = []
    for source, target in COPIES:
        data = source.read_bytes()
        if target.exists() and target.read_bytes() == data:
            continue
        differences.append(str(target.relative_to(ROOT)))
        if not check:
            target.write_bytes(data)
    return differences


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Fail if the standalone copies differ.")
    args = parser.parse_args()
    changed = synchronize(check=args.check)
    if changed:
        print(*changed, sep="\n")
        if args.check:
            raise SystemExit("Run python3 tools/sync_skill_contracts.py to refresh the standalone copies.")
