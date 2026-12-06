"""Drive actual insert controls at render boundaries, using a supplied graph."""

from backend.tools.stereo_delay_audio import compile_probe, render_probe


def render_clouds(patch, source, events=(), *, ksmps=32, mode="midi", **settings):
    artifact = compile_probe(patch, values={"cloud_" + key: value for key, value in settings.items()},
                             ksmps=ksmps, mode=mode)
    bindings = artifact.manifest["performanceControllers"]["delay"]
    updates = [(time, "vcs_cloud_bpm" if key == "bpm" else bindings["cloud_" + key]["channel"], value)
               for time, key, value in events]
    return render_probe(artifact, source, len(source) / 48000, control_events=updates)
