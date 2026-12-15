"""Per-invocation receipts for reporting partial writes without logging request bodies."""

from contextvars import ContextVar
from urllib.parse import urlsplit

_current = ContextVar("orchestron_changes", default=None)


def start():
    return _current.set(([], []))


def finish(token):
    _current.reset(token)


def recorded(operation, *, uncertain=False):
    changes = _current.get()
    if changes is not None:
        changes[int(uncertain)].append(operation)


def write_operation(req, base):
    method = req.get_method()
    path = urlsplit(req.full_url).path.removeprefix(urlsplit(base).path)
    if method == "GET" or path.startswith("/bundles/export/") or path in {
        "/bundles/import/stage", "/performances/validate", "/sessions/validate-instruments",
        "/patches/compile", "/performances/repair-master", "/opcodes/fm_dx7/voices",
    }:
        return None
    return f"{method} {path}"


def describe(error):
    confirmed, uncertain = _current.get()
    if confirmed:
        error.data.update(stateChanged=True, appliedSteps=confirmed)
    if uncertain:
        error.data["unconfirmedSteps"] = uncertain
        if not confirmed:
            error.data["stateChanged"] = None
    if confirmed or uncertain:
        error.retry = ["Inspect the reported steps and current state before retrying."]
