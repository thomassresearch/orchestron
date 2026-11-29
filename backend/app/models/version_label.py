"""Plain-text names, unique within a performance's entire checkpoint tree."""

from collections.abc import Iterable
import unicodedata
from typing import Annotated

from pydantic import AfterValidator


def _unsafe(char: str) -> bool:
    # Joiners carry meaning in scripts and emoji. Other formatting controls can hide or reorder text.
    return (unicodedata.normalize("NFKC", char) in ("<", ">")
            or (char not in ("\u200c", "\u200d") and unicodedata.category(char) in {"Cc", "Cf", "Cs", "Zl", "Zp"}))


def version_label_key(label: str) -> str:
    key = unicodedata.normalize("NFKC", label).casefold().replace("\u200c", "").replace("\u200d", "")
    return " ".join(key.split())


def clean_version_label(value: str) -> str:
    normalized = unicodedata.normalize("NFC", value)
    if any(_unsafe(c) for c in normalized):
        raise ValueError("Use a single-line version name without control characters or angle brackets.")
    label = " ".join(normalized.split())
    if not version_label_key(label) or not 1 <= len(label) <= 128:
        raise ValueError("Use a version name of 1 to 128 characters.")
    return label


VersionLabel = Annotated[str, AfterValidator(clean_version_label)]


def unique_legacy_labels(labels: Iterable[str]) -> list[str]:
    """Keep earlier names and reserve existing numbered names before repairing collisions."""
    cleaned = []
    for value in labels:
        value = unicodedata.normalize("NFC", value)
        value = "".join(" " if c.isspace() else c for c in value if c.isspace() or not _unsafe(c))
        label = unicodedata.normalize("NFC", " ".join(value.split()))[:128].rstrip()
        cleaned.append(label if version_label_key(label) else "Version")

    reserved = {version_label_key(label) for label in cleaned}
    used = set()
    next_suffix = {}
    result = []
    for label in cleaned:
        key = version_label_key(label)
        if key in used:
            index = next_suffix.get(key, 2)
            while True:
                suffix = f" ({index})"
                candidate = label[:128 - len(suffix)].rstrip() + suffix
                index += 1
                if version_label_key(candidate) not in reserved:
                    break
            next_suffix[key] = index
            label = candidate
            reserved.add(version_label_key(label))
        used.add(version_label_key(label))
        result.append(label)
    return result
