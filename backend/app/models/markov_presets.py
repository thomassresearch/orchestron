"""Optional performance editor metadata, independent of the playback schedule."""


def validate_markov_presets(banks):
    if not isinstance(banks, dict) or set(banks) != {"melody", "duration"}:
        raise ValueError("Invalid Markov preset banks.")
    for slots in banks.values():
        if not isinstance(slots, list) or len(slots) != 10:
            raise ValueError("Expected ten Markov preset slots.")
        for preset in slots:
            if preset is None:
                continue
            if not isinstance(preset, dict):
                raise ValueError("Invalid Markov preset.")
            name, keys, off, rows = (preset.get(k) for k in ("name", "keys", "off", "rows"))
            if not isinstance(name, str) or not name.strip() or len(name) > 64:
                raise ValueError("Invalid Markov preset name.")
            if (not isinstance(keys, list) or not 1 <= len(keys) <= 129
                    or not all(isinstance(k, str) and 0 < len(k) <= 2048 for k in keys)
                    or len(set(keys)) != len(keys)):
                raise ValueError("Invalid Markov states.")
            if (not isinstance(off, list) or len(off) >= len(keys)
                    or not all(isinstance(k, str) and k in keys for k in off) or len(set(off)) != len(off)):
                raise ValueError("Invalid disabled Markov states.")
            # Off keys retain their positive level for the next right-click.
            if "activity" in preset:
                levels = preset["activity"]
                if (not isinstance(levels, list) or len(levels) != len(keys)
                        or not all(type(v) in (int, float) and 0 < v <= 100 for v in levels)):
                    raise ValueError("Invalid Markov activity.")
            if not isinstance(rows, list) or len(rows) != len(keys) + 1:
                raise ValueError("Missing Markov transitions or start row.")
            for row in rows:
                if (not isinstance(row, list) or len(row) != len(keys)
                        or not all(type(v) in (int, float) and 0 <= v <= 100.000001 for v in row)
                        or abs(sum(row) - 100) >= .001):
                    raise ValueError("Invalid Markov transition percentages.")
