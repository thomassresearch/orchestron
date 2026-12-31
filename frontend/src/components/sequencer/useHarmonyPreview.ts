import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { singerRequest } from "../../api/singer";
import { guidePayload } from "../../lib/singerReference";
import { workingSequencer, useArrangementEdits } from "../../lib/clipArranger/editSession";
import { transposePlans } from "../../lib/clipArranger/transposeModel";
import { addOffsets, offsetAt } from "../../lib/clipArranger/transposition";
import { SCORE_TICKS_PER_QUARTER, scoreLengthTicks, scoreTrackConfig } from "../../lib/scoreSequencer";
import { requiresGuide } from "../../lib/singerChoir";
import { value, type Plan, type Span } from "../../lib/harmonyEdits";
import { useAppStore } from "../../store/useAppStore";
import type { ScorePadState, ScoreTrackState, SequencerInstrumentBinding } from "../../types";
import { ScoreTransportContext } from "./ScoreTransportContext";

export function useHarmonyPreview(
  binding: SequencerInstrumentBinding,
  track: ScoreTrackState,
  pad: ScorePadState,
  enabled: boolean,
) {
  const song = useAppStore((s) => s.sequencer);
  const rack = useAppStore((s) => s.sequencerInstruments);
  const session = useArrangementEdits((s) => s.session);
  const draft = useAppStore((s) => (s.clipEditingKey ? s.clipDrafts[s.clipEditingKey]?.target : undefined));
  const [refresh, generate] = useState(0);
  const revision = useRef(0);
  const [response, accept] = useState<{ key: string; plan?: Plan; error?: string }>();
  const tempo = song.timing.tempoBPM;
  const requestKey = useCallback((pad: ScorePadState) => {
    if (!enabled) return "";
    const current = workingSequencer(song, session);
    const h = binding.singer!.harmony;
    const reference =
      h?.reference &&
      requiresGuide(binding.singer, binding.id, pad.vocals, pad.notes, scoreLengthTicks(pad, track.timing))
        ? guidePayload(current, rack, binding.id, h.reference)
        : undefined;
    const lane = current.clipArrangement?.lanes.find((l) => l.id === draft?.laneId && l.id === track.id);
    const clip = lane?.clips.find((c) => c.id === draft?.clipId);
    const shift =
      draft &&
      clip &&
      lane &&
      addOffsets(
        transposePlans(lane, clip, draft.path, draft.loopIteration).map((plan) =>
          offsetAt(plan, (clip.repeatIndexBase ?? 0) + draft.pass),
        ),
      );
    const source = scoreTrackConfig(
      { ...track, enabled: true, pads: [pad], activePad: 0, padLoopEnabled: false },
      true,
    );
    const body = {
      track: { ...source, instrument_id: binding.id, midi_channel: binding.midiChannel },
      singer: binding.singer,
      tempo,
      ...reference,
      transpose: shift ? [shift.diatonicSteps, shift.chromaticSemitones] : [0, 0],
    };
    return JSON.stringify({ body, draft, refresh }, (name, v) =>
      ["label", "color", "track_name"].includes(name) ? undefined : v,
    );
  }, [song, session, binding, rack, track, draft, tempo, enabled, refresh]);
  const key = useMemo(() => requestKey(pad), [requestKey, pad]);
  const pending = useRef<AbortController>();
  // Validate regenerated lines before replacing a playable draft. A later edit,
  // pattern change or new request invalidates the pending result.
  useEffect(() => () => pending.current?.abort(), [key, pad]);
  async function previewDraft(next: ScorePadState, apply: (plan: Plan) => void, fail: (e: unknown) => void) {
    pending.current?.abort();
    const abort = new AbortController();
    pending.current = abort;
    const id = ++revision.current;
    try {
      const body = JSON.parse(requestKey(next)).body;
      const plan = await singerRequest<Plan>("harmony/preview", { ...body, revision: id }, abort.signal);
      if (!abort.signal.aborted && plan.revision === id) apply(plan);
    } catch (e) {
      if (!abort.signal.aborted) fail(e);
    }
  }
  useEffect(() => {
    if (!key) return;
    const id = ++revision.current;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      singerRequest<Plan>("harmony/preview", { ...JSON.parse(key).body, revision: id }, abort.signal)
        .then((plan) => {
          if (!abort.signal.aborted && plan.revision === id) accept({ key, plan });
        })
        .catch((e) => {
          if (!abort.signal.aborted) accept({ key, error: e.message });
        });
    }, 120);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [key]);
  const result = response?.key === key ? response : undefined;
  return { previewDraft, plan: result?.plan, error: result?.error, refresh: () => generate((x) => x + 1), tempo };
}

export type TimedSpan = Span & { from: number; to: number };
export function timedSpans(plan: Plan | undefined, pad: ScorePadState, length: number) {
  const notes = new Map(pad.notes.map((n) => [n.id, n]));
  const spans: TimedSpan[] = [];
  for (const s of plan?.spans ?? []) {
    const n = notes.get(s.noteId);
    if (!n) continue;
    const from = n.startTicks + n.durationTicks * value(s.start);
    const to = Math.min(length, n.startTicks + n.durationTicks * value(s.end ?? [1, 1]));
    if (to > from) spans.push({ ...s, from, to });
  }
  return spans;
}
export function useHarmonyPiano(track: ScoreTrackState, pad: ScorePadState, tempo: number, plan?: Plan) {
  // App recreates the transport object on status updates. Only a change of
  // piano provider should cancel an otherwise unchanged preview.
  const previewNote = useContext(ScoreTransportContext)?.previewNote;
  const state = useAppStore((s) => s.activeSessionState);
  const stops = useRef(new Set<() => void>());
  const stop = useCallback(() => {
    for (const f of stops.current) f();
    stops.current.clear();
  }, []);
  useEffect(() => {
    window.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", stop);
    return () => {
      window.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", stop);
      stop();
    };
  }, [stop, state, plan, track.enabled, track.id, track.midiChannel, previewNote]);
  function delay(f: () => void, ms: number) {
    const timer = setTimeout(() => {
      stops.current.delete(cancel);
      f();
    }, ms);
    const cancel = () => clearTimeout(timer);
    stops.current.add(cancel);
  }
  function play(pitch: number, ms = 320) {
    if (!previewNote || pitch < 0 || pitch > 127) return;
    let release = () => {};
    release = previewNote(
      {
        trackId: track.id,
        pitch,
        midiChannel: track.midiChannel,
        piano: true,
        scaleRoot: pad.scaleRoot,
        scaleType: pad.scaleType,
        mode: pad.mode,
      },
      () => stops.current.delete(release),
    );
    stops.current.add(release);
    delay(() => {
      if (stops.current.delete(release)) release();
    }, ms);
  }
  function listen(spans: TimedSpan[]) {
    stop();
    const first = spans.reduce((a, s) => Math.min(a, s.from), Infinity);
    const ms =
      ((60000 / tempo / SCORE_TICKS_PER_QUARTER) * track.timing.beatRateDenominator) /
      track.timing.beatRateNumerator;
    const heard = new Set<string>();
    for (const s of spans) {
      const pitch = s.soundingPitch ?? s.pitch;
      const key = JSON.stringify([s.from, s.to, pitch]);
      if (heard.has(key)) continue;
      heard.add(key);
      // Starting or resuming Web Audio must happen in the user gesture.
      // Keep the entire opening chord synchronous, even for a late selection.
      const duration = (s.to - s.from) * ms;
      if (s.from === first) play(pitch, duration);
      else delay(() => play(pitch, duration), (s.from - first) * ms);
    }
  }
  return {
    listen,
    stop,
    tap: (pitch: number) => {
      stop();
      play(pitch);
    },
  };
}
