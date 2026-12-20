import { vocalCopy, type VocalCopy } from "../components/sequencer/vocalCopy";
import type { GuiLanguage, PatchListItem, SequencerInstrumentBinding, SequencerState, SequencerTimingConfig } from "../types";
import { singerCapability } from "./clipArranger/instrumentLanes";
import { scoreBeatTicks, scoreLengthTicks, scorePitchLabel } from "./scoreSequencer";
import { audibleNotes, readiness } from "./singerLyrics";

export function describeSingerIssue(
  problem: NonNullable<ReturnType<typeof readiness>>,
  timing: SequencerTimingConfig,
  copy: VocalCopy,
) {
  const { note } = problem;
  const beats = note.startTicks / scoreBeatTicks(timing);
  const bar = Math.floor(beats / timing.meterNumerator) + 1;
  const beat = Number((beats % timing.meterNumerator + 1).toFixed(3));
  const word = problem.word ? " · " + problem.word.text : "";
  return `${scorePitchLabel(note.pitch)} · ${copy("location")} ${bar}, ${copy("beat")} ${beat} · ${copy(problem.problem)}${word}`;
}

// Use the same expanded set of patterns and audition pads the session will prepare.
// Dormant lyrics on a piano and pads with no authored vocals must remain playable.
export function validateSingerPlayback(
  state: SequencerState,
  bindings: SequencerInstrumentBinding[],
  context: { guiLanguage: GuiLanguage; patches: Pick<PatchListItem, "id" | "has_singer" | "always_on" | "is_template">[] },
) {
  for (const track of state.scoreTracks) {
    if (!track.pads.some(p => p.vocals)) continue;
    if (singerCapability(track.id, state, bindings, context.patches, { enabled: true, available: true }) !== "ready") continue;
    const copy = vocalCopy(context.guiLanguage);
    for (const [i, pad] of track.pads.entries()) {
      if (!pad.vocals) continue;
      const notes = audibleNotes(pad.notes, scoreLengthTicks(pad, track.timing));
      const problem = readiness(notes, pad.vocals);
      if (!problem) continue;
      const lane = state.clipArrangement?.lanes.find(l => l.id === track.id);
      const pattern = lane?.definitions.find(d => d.kind === "pattern" && d.source === "score" && d.payload === pad);
      throw new Error([track.name, pattern?.name ?? "#" + (i + 1), copy("lyrics"), describeSingerIssue(problem, track.timing, copy)].join(" · "));
    }
  }
}
