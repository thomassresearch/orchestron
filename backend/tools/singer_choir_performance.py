"""Print an editable browser qualification performance from the versioned Score fixtures."""

import argparse
import json
from copy import deepcopy

from backend.tools.singer_playback_qualification import FIXTURES, score

# Five syllables, four independent melodic contours. Timing comes from the English Score.
SATB = {
    "Soprano": [72, 71, 69, 71, 72],
    "Alto": [67, 67, 65, 67, 67],
    "Tenor": [64, 62, 60, 62, 64],
    "Bass": [48, 55, 53, 55, 48],
}


def performance(patch, pin, language, *, size=1, mode="hybrid", seed=0):
    fixture = json.loads((FIXTURES / "singer/contract.json").read_text())
    model = fixture["clip"]
    lane = model["lanes"].pop()
    satb = language == "satb"
    length = 10 if satb else 20
    model["end"] = 20160 * length
    routes = []
    strips = {}
    rack = []
    tracks = []
    for channel, part in enumerate(SATB if satb else [language.upper()], 1):
        identity = f"choir-{channel}"
        track = f"score-{channel}"
        config = dict(version=1, voices=[pin], count=size, mode=mode if size > 1 else "solo", seed=seed)
        rack.append(dict(id=identity, patchId=patch, midiChannel=channel, singer=config))
        source = score("en" if satb else language).pads[0]
        lyrics = deepcopy(source.vocals)
        if satb:
            lyrics["words"] = lyrics["words"][:5]
        notes = [
            dict(
                id=n.id,
                pitch=SATB[part][i] if satb else n.pitch,
                startTicks=n.start_ticks,
                durationTicks=n.duration_ticks,
                velocity=n.velocity,
            )
            for i, n in enumerate(source.notes[:5] if satb else source.notes)
        ]
        pad = dict(
            scaleRoot="C",
            scaleType="major",
            mode="ionian",
            stepCount=length * 4,
            steps=[],
            lengthBeats=length,
            notes=notes,
            vocals=lyrics,
        )
        definition = dict(id=f"verse-{channel}", kind="pattern", source="score", revision=1, name=part, payload=pad)
        clip = dict(
            id=f"clip-{channel}",
            name=part,
            start=0,
            length=model["end"],
            offset=0,
            mode="once",
            children=[dict(id=f"child-{channel}", definitionId=definition["id"])],
        )
        model["lanes"].append(dict(lane, id=track, instrumentId=identity, definitions=[definition], clips=[clip]))
        tracks.append(
            dict(id=track, name=part, midiChannel=channel, instrumentId=identity, lengthBeats=length, pads=[pad])
        )
        strips[identity] = dict(gainDb=-8 if satb else 0, balance=0, mute=False, solo=False)
        for side in ["left", "right"]:
            routes.append(
                dict(
                    id=f"{identity}-{side}",
                    sourceId=identity,
                    sourcePort=side,
                    targetId="$master",
                    targetPort=side,
                    sourceStage="strip",
                    targetStage="input",
                    kind="main",
                )
            )
    return dict(
        version=41,
        instruments=rack,
        audioGraph=dict(masterId="$master", insertOwners={}, routes=routes),
        mixer=dict(strips=strips, sends={}),
        sequencer=dict(scoreTracks=tracks, clipArrangement=model),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("language", choices=["en", "de", "satb"])
    parser.add_argument("patch")
    parser.add_argument("profile", help="JSON object with the installed profile")
    parser.add_argument("--size", type=int, default=1, choices=range(1, 33))
    args = parser.parse_args()
    voice = json.loads(args.profile)
    pin = {k: voice[k] for k in ("bankId", "version", "digest", "adapterRevision")}
    print(json.dumps(performance(args.patch, pin, args.language, size=args.size)))
