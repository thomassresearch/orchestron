import { intersectingPasses } from "./clipArranger/relationships";
import type { LivePreviews, RuntimeClipSchedule } from "./clipArranger/runtime";
import { LIVE_LAUNCH_GESTURE, livePadHasContent } from "./livePads";
import { vocalCopy, type VocalCopy } from "../components/sequencer/vocalCopy";
import type { GuiLanguage, PatchListItem, PerformanceAuditionStatus, SessionSequencerConfigRequest, SequencerInstrumentBinding, SequencerState, SequencerTimingConfig } from "../types";
import { singerCapability, scoreBinding } from "./clipArranger/instrumentLanes";
import { scoreBeatTicks, scoreLengthTicks, scorePitchLabel } from "./scoreSequencer";
import {requiresGuide} from "./singerChoir";
import { audibleNotes, readiness } from "./singerLyrics";

export function singerNoteLocation(startTicks: number, timing: SequencerTimingConfig, copy: VocalCopy) {
  const beats = startTicks / scoreBeatTicks(timing);
  const bar = Math.floor(beats / timing.meterNumerator) + 1;
  const beat = Number((beats % timing.meterNumerator + 1).toFixed(3));
  return `${copy("location")} ${bar}, ${copy("beat")} ${beat}`;
}

export function describeSingerIssue(
  problem: NonNullable<ReturnType<typeof readiness>>,
  timing: SequencerTimingConfig,
  copy: VocalCopy,
) {
  const { note } = problem;
  const word = problem.word ? " · " + problem.word.text : "";
  return `${scorePitchLabel(note.pitch)} · ${singerNoteLocation(note.startTicks, timing, copy)} · ${copy(problem.problem)}${word}`;
}

// Schedule content includes cropped leaves. Test each span once, even for long loops.
function addScheduledPads(slots: Set<number>, schedule: RuntimeClipSchedule) {
  for (const clip of schedule.clips) {
    const duration = clip.content.reduce((total, span) => total + span.length, 0);
    const loopStart = clip.loop_start ?? 0;
    const period = duration - loopStart;
    const sourceEnd = clip.placement_count === undefined ? Infinity : duration + (clip.placement_count - 1) * period;
    const length = Math.min(clip.length, sourceEnd - clip.offset, schedule.end - clip.start);
    if (length <= 0) continue;
    let start = 0;
    for (const span of clip.content) {
      const repeats = clip.mode === "loop" && start >= loopStart;
      if (span.pad !== null && intersectingPasses(clip.offset, length, start, span.length, period, repeats)) {
        slots.add(span.pad);
      }
      start += span.length;
    }
  }
}

type SingerContext = {
  guiLanguage: GuiLanguage;
  patches: Pick<PatchListItem, "id" | "has_singer" | "always_on" | "is_template">[];
  workspaces?: ReadonlyMap<string, { command: { patternId?: string } }>;
  auditions?: PerformanceAuditionStatus;
};

// The renderer prepares every submitted vocal part. Keep all runtime slots addressable,
// but omit unused vocals from the new request only. Never edit saved definitions.
export function prepareSingerPlayback(
  state: SequencerState,
  bindings: SequencerInstrumentBinding[],
  context: SingerContext,
  config: SessionSequencerConfigRequest,
  previews?: LivePreviews,
) {
  for (const track of state.scoreTracks) {
    if (!track.pads.some(p => p.vocals)) continue;
    if (singerCapability(track.id, state, bindings, context.patches, { enabled: true, available: true }) !== "ready") continue;
    const wire = config.score_tracks?.find(t => t.track_id === track.id);
    if (!wire) continue;
    const lane = state.clipArrangement?.lanes.find(l => l.id === track.id);
    const patterns = lane?.definitions.filter(d => d.kind === "pattern");
    const slots = new Set<number>();
    if (wire.clip_schedule) {
      addScheduledPads(slots, wire.clip_schedule);
      if (wire.audition_schedule) addScheduledPads(slots, wire.audition_schedule);
      if (wire.live_preview_pad !== undefined) slots.add(wire.live_preview_pad);
      // Include new launches before acknowledgement and the sounding pad until the switch.
      const launch = context.workspaces?.get(track.id)?.command.patternId;
      const preview = previews?.get(track.id)?.patternId;
      patterns?.forEach((pattern, i) => {
        if (pattern.id === launch || pattern.id === preview) slots.add(i);
      });
      const live = context.auditions?.[track.id];
      if (live?.workspace_gesture === LIVE_LAUNCH_GESTURE) {
        live.workspace_sequence?.forEach(i => slots.add(i));
        live.workspace_pending_sequence?.forEach(i => slots.add(i));
      }
    }
    const copy = vocalCopy(context.guiLanguage);
    const binding=scoreBinding(track.id,state,bindings);
    const ref=binding?.singer?.harmony?.reference;
    if (ref && wire.pads.some((p, i) => p.vocals && (!wire.clip_schedule || slots.has(i)) && requiresGuide(binding?.singer,binding!.id,p.vocals,track.pads[i].notes,scoreLengthTicks(track.pads[i],track.timing)))) {
      const guides = ref.kind === "score" ? config.score_tracks : config.tracks;
      const guide = guides?.find(t => t.track_id === ref.trackId && t.track_id !== track.id);
      const pattern = guide?.pads.find(p => ref.patternId !== undefined
        ? p.pattern_id === ref.patternId : !guide.clip_schedule && p.pad_index === ref.padIndex);
      const source = (ref.kind === "score" ? state.scoreTracks : state.tracks).find(t => t.id === ref.trackId);
      if (!pattern || !source) throw new Error([track.name, copy("missingGuide")].join(" · "));
      if (!livePadHasContent(source, pattern.pad_index)) {
        const name = ref.patternId && state.clipArrangement?.lanes.find(l => l.id === ref.trackId)
          ?.definitions.find(d => d.id === ref.patternId)?.name;
        throw new Error([track.name, source.name, name || "#" + (pattern.pad_index + 1), copy("guideEmpty")].join(" · "));
      }
    }
    for (const [i, pad] of track.pads.entries()) {
      if (!pad.vocals) continue;
      if (wire.clip_schedule && !slots.has(i)) {
        delete wire.pads[i].vocals;
        continue;
      }
      const notes = audibleNotes(pad.notes, scoreLengthTicks(pad, track.timing));
      const problem = readiness(notes, pad.vocals);
      if (!problem) continue;
      throw new Error([track.name, patterns?.[i]?.name ?? "#" + (i + 1), copy("lyrics"), describeSingerIssue(problem, track.timing, copy)].join(" · "));
    }
  }
}
