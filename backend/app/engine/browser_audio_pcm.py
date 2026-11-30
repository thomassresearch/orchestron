from __future__ import annotations

from typing import Any, Callable

DEFAULT_BROWSER_AUDIO_SAMPLE_RATE = 48_000


def create_csound_spout_copier(*, source_channels: int, block_frames: int) -> Callable[[Any, Any], None]:
    """Copy fixed-size native blocks, reusing borrowed views within one render request.

    Csound owns the samples; only the layout view is cached, never their values.
    A binding returning a new array gets a new view. Nonstandard layouts retain
    the general normalizer's validation and conversion behavior.
    """
    import numpy as np  # type: ignore

    channels = max(1, int(source_channels))
    source = None
    stereo = None

    def copy(spout: Any, out: Any) -> None:
        nonlocal source, stereo
        if spout is not source:
            source, stereo = spout, None
            if isinstance(spout, np.ndarray):
                if spout.shape == (block_frames * channels,):
                    stereo = spout.reshape(block_frames, channels)[:, :2]
                elif spout.shape == (block_frames, channels):
                    stereo = spout[:, :2]
                elif spout.shape == (channels, block_frames):
                    stereo = spout.T[:, :2]
        if stereo is None:
            normalize_csound_spout_to_stereo(spout, source_channels=channels, out=out)
        else:
            # One-channel views broadcast to stereo; copyto preserves the
            # original float conversion and copies before Csound reuses spout.
            np.copyto(out, stereo, casting="unsafe")

    return copy


def normalize_csound_spout_to_stereo(spout: Any, *, source_channels: int, out: Any = None) -> Any:
    """Normalize spout, optionally copying/casting directly into caller-owned storage."""
    import numpy as np  # type: ignore

    raw = np.asarray(spout, dtype=np.float32 if out is None else None)
    if raw.size == 0:
        if out is not None:
            raise ValueError("Csound spout is empty.")
        return np.zeros((0, 2), dtype=np.float32)

    channels = max(1, int(source_channels))
    if raw.ndim == 2:
        if raw.shape[-1] == channels:
            frames = raw.reshape(-1, channels)
        elif raw.shape[0] == channels:
            frames = raw.T
        else:
            flattened = raw.reshape(-1)
            frame_count = flattened.size // channels
            frames = flattened[: frame_count * channels].reshape(frame_count, channels)
    else:
        flattened = raw.reshape(-1)
        frame_count = flattened.size // channels
        if frame_count == 0:
            if out is not None:
                raise ValueError("Csound spout has no complete frames.")
            return np.zeros((0, 2), dtype=np.float32)
        frames = flattened[: frame_count * channels].reshape(frame_count, channels)

    if out is not None:
        if out.shape != (frames.shape[0], 2):
            raise ValueError("PCM output buffer must match the spout frame count and have two channels.")
        # Broadcasting duplicates mono; copyto casts Csound's doubles without
        # allocating a temporary float32 block. Copy before performKsmps reuses spout.
        np.copyto(out, frames[:, :2], casting="unsafe")
        return out

    if frames.shape[1] == 1:
        mono = frames[:, 0:1]
        return np.repeat(mono, 2, axis=1)
    if frames.shape[1] >= 2:
        return np.ascontiguousarray(frames[:, :2], dtype=np.float32)

    return np.zeros((0, 2), dtype=np.float32)


class StreamingStereoResampler:
    """Linear interpolation on one rational sample clock across render requests."""

    def __init__(self):
        self.rates = None
        self.remainder = 0
        self.previous = None

    def process(self, block, *, source_sample_rate, target_sample_rate):
        import numpy as np

        rates = (source_sample_rate, target_sample_rate)
        if self.rates != rates:
            self.rates, self.remainder, self.previous = rates, 0, None
        if source_sample_rate == target_sample_rate or not len(block):
            return np.ascontiguousarray(block, dtype=np.float32)

        # Index 0 is the last frame of the previous request. The last output
        # can use the final input frame without looking into the next request.
        previous = self.previous if self.previous is not None else block[0]
        history = np.vstack((previous, block))
        self.previous = block[-1].copy()
        phase = self.remainder
        count, self.remainder = divmod(phase + len(block) * target_sample_rate, source_sample_rate)
        numerators = np.arange(1, count + 1, dtype=np.int64) * source_sample_rate - phase
        indices, fractions = np.divmod(numerators, target_sample_rate)
        left = history[indices].astype(np.float64)
        right = history[np.minimum(indices + 1, len(block))].astype(np.float64)
        return (left + (right - left) * (fractions / target_sample_rate)[:, None]).astype(np.float32)


def resample_stereo_block_linear(block: Any, *, source_sample_rate: int, target_sample_rate: int) -> Any:
    return StreamingStereoResampler().process(block, source_sample_rate=source_sample_rate, target_sample_rate=target_sample_rate)


def csound_spout_to_pcm_block(
    spout: Any,
    *,
    source_channels: int,
    source_sample_rate: int,
    target_sample_rate: int,
) -> Any:
    block = normalize_csound_spout_to_stereo(spout, source_channels=source_channels)
    if getattr(block, "size", 0) == 0:
        return block
    if source_sample_rate != target_sample_rate:
        return resample_stereo_block_linear(
            block,
            source_sample_rate=source_sample_rate,
            target_sample_rate=target_sample_rate,
        )
    return block
