"""Preflight and add Granular Clouds without replacing an existing instrument."""
import argparse

import httpx

from examples.instruments.granular_clouds.build import build


def save(client):
    def call(method, path, **kwargs):
        response = client.request(method, path, **kwargs)
        response.raise_for_status()
        return response.json() if response.content else None

    patch = build()
    payload = patch.model_dump(mode="json", by_alias=True)
    session = dict(instruments=[dict(id="clouds-preview", patch_id=patch.id, midi_channel=0)])
    preview = call("POST", "/sessions/preview", json=dict(patches=[payload], session=session))
    path = "/sessions/" + preview["session_id"]
    try:
        if "opcode vcs_granular_clouds," not in call("POST", path + "/compile")["orc"]:
            raise RuntimeError("Backend lacks Granular Clouds support")
    finally:
        call("DELETE", path)
    for item in call("GET", "/patches"):
        if item["name"] == patch.name:
            existing = call("GET", "/patches/" + item["id"])
            if existing["graph"] != payload["graph"]:
                raise RuntimeError("A different Granular Clouds already exists. Nothing was overwritten.")
            return existing["id"]
    created = call("POST", "/patches", json=patch.model_dump(mode="json", exclude={"id", "created_at", "updated_at"}))
    return created["id"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-url", default="http://localhost:8000/api")
    with httpx.Client(base_url=parser.parse_args().api_url, timeout=60) as api:
        print(save(api))
