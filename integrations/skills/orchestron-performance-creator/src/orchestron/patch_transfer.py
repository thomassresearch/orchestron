"""Build portable definitions once per referenced library ID, including Undo and Redo."""

from urllib.parse import quote

from .instrument_type import infer_instrument_type
from .rack_bindings import rack_bindings
from .song_model import fail


def collect_definitions(config, client):
    definitions = {}
    for binding in rack_bindings(config):
        identity = binding.get("patchId")
        if not isinstance(identity, str) or not identity.strip():
            fail("A rack binding is missing its instrument ID.", "instruments.patchId")
        if identity not in definitions:
            patch = client.get("/patches/" + quote(identity, safe=""))
            name = patch["name"]
            description = patch.get("description", "")
            kind = patch.get("instrument_type") or infer_instrument_type(name, description, patch.get("always_on", False))
            definitions[identity] = {
                "sourcePatchId": identity,
                "name": name,
                "description": description,
                "isTemplate": patch.get("is_template", False),
                "alwaysOn": kind == "continuous",
                "instrumentType": kind,
                "schema_version": patch.get("schema_version", 1),
                "graph": patch["graph"],
            }
        if "patchName" in binding:
            binding["patchName"] = definitions[identity]["name"]
    for binding in config.get("instruments", []):
        binding["patchName"] = definitions[binding["patchId"]]["name"]
    return list(definitions.values())
