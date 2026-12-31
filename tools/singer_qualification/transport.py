"""D4. Run the phase 0 backing mix with production Score, Singer bus and verified takes."""

from dataclasses import replace
from pathlib import Path

from fastapi.staticfiles import StaticFiles
import uvicorn

from backing import K, Mix, app, build_workload_inputs
from backend.app.models.audio import AudioRoute
from backend.app.models.patch import PatchDocument
from backend.app.services.sequencer_preparation import _prepare
from backend.app.services.singer_playback import SoloPlayback
from backend.tools.singer_playback_qualification import FIXTURES, INSTRUMENT, Replay, score


class ScoreMix(Mix):
    solo = None

    def workload(self, case, vocals):
        targets, graph, mixer, request = build_workload_inputs(case, K)
        # Keep the original 240 BPM backing rhythm against the 120 BPM test Score.
        request.timing.tempo_bpm = 120
        for track in request.tracks:
            track.timing.beat_rate_numerator = 2
        if vocals:
            patch = PatchDocument.model_validate_json((FIXTURES / "patches/solo_singer.patch.json").read_text())
            patch.graph.engine_config = targets[0].patch.graph.engine_config
            self.binding = INSTRUMENT.model_copy(update={"id": "lead", "midi_channel": case.sources + 1})
            targets.append(
                replace(targets[0], assignment_id="lead", midi_channel=self.binding.midi_channel, patch=patch)
            )
            for side in ("left", "right"):
                graph.routes.append(
                    AudioRoute(id=f"lead-{side}", sourceId="lead", sourcePort=side, targetId="$master", targetPort=side)
                )
            track = score("de")
            track.instrument_id = "lead"
            track.midi_channel = self.binding.midi_channel
            request.score_tracks = [track]
        return targets, graph, mixer, request

    def configure(self, request, vocals):
        self.starts = []
        if not vocals:
            return super().configure(request, False)
        self.seq.singer_bus = self.worker.singer_bus
        self.solo = SoloPlayback("d4", self.seq.singer_bus, Replay(Path("/results/takes")))
        config = _prepare(request, tuple(range(1, self.binding.midi_channel + 1)))
        self.seq.apply_prepared(self.solo.prepare(config, request, [self.binding]))

    def before(self, index, sample):
        super().before(index, sample)
        if self.solo and any(cmd.velocity for cmd in self.seq.singer_bus.commands):
            self.starts.append(sample)

    def summary(self):
        row = super().summary()
        if self.solo:
            pages = self.solo.pages
            row.update(
                vocals=True,
                misses=pages.misses,
                errors=pages.errors,
                starts=self.starts,
                pages=pages.loaded,
                events=self.seq.singer_bus.starts,
            )
        return row

    def close(self):
        if self.solo:
            self.solo.close()
        super().close()


if __name__ == "__main__":
    app.state.mix = ScoreMix
    app.mount("/", StaticFiles(directory="/results/web", html=True))
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="warning", ws_per_message_deflate=False)
