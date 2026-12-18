import { controllerChannel } from "../lib/effectMidi";
import { clipWindows } from "../lib/clipArranger/model";
import { withTrackSetup } from "./arrangementEdits";
import { useAppStore } from "./useAppStore";
import { defaultControllerSequencer, defaultControllerSequencerPad } from "./appStoreModel";
import type { SequencerInstrumentBinding } from "../types";
import { mapClipHistory, recordClipEdit } from "../lib/clipArranger/history";
import { mappedControlGroups, automationCandidates, controllerToMidi, readAutomationTarget } from "../lib/clipArranger/automation";
import { arrangementTimings } from "../lib/clipArranger/migration";
import { validateArrangement, QUARTER_TICKS, type ClipArrangement, type ClipLane, type PatternDefinition } from "../lib/clipArranger/model";
import { updateClipDraft, commitClipArrangement } from "./clipActions";

export interface LaneSelection {
  ccs: number[];
  initial?: Record<number, number>;
}

export function addControllerLanes(instrumentId: string, selection: LaneSelection, empty: boolean) {
  const state = useAppStore.getState();
  const binding = state.sequencerInstruments.find(b => b.id === instrumentId);
  if (!binding) throw Error("Missing instrument.");
  const affected = state.sequencer.controllerSequencers.filter(t => !empty && t.automationTarget?.instrumentId === instrumentId &&
    selection.ccs.includes(t.controllerNumber)).map(t => t.id);
  return withTrackSetup(affected, () => writeAutomation(binding, { start: 0, length: empty ? 0 : 4 * QUARTER_TICKS }, selection));
}

export function generateAutomation(laneId: string, clipId: string, instrumentId: string, selection?: LaneSelection) {
  const lanes = useAppStore.getState().sequencer.controllerSequencers.filter(t => t.automationTarget?.instrumentId === instrumentId && (!selection || selection.ccs.includes(t.controllerNumber))).map(t => t.id);
  return withTrackSetup([laneId, ...lanes], () => {
    const state = useAppStore.getState();
    const source = state.sequencer.clipArrangement?.lanes.find(l => l.id === laneId);
    const window = source && clipWindows(source).find(w => w.parts.some(c => c.id === clipId));
    const binding = automationCandidates(state.sequencer, laneId, state.sequencerInstruments, state.patches, state).find(b => b.id === instrumentId);
    if (!window || !binding) throw Error("No mapped instrument for this clip.");
    return writeAutomation(binding, { start: window.clip.start, length: window.end - window.clip.start }, selection);
  });
}

export function addInstrumentAutomationCurve(instrumentId: string, cc: number, start: number) {
  const state = useAppStore.getState();
  const binding = state.sequencerInstruments.find(b => b.id === instrumentId);
  if (!binding || !mappedControlGroups(binding, state.patches).has(cc)) throw Error("No mapped controller for this curve.");
  const track = state.sequencer.controllerSequencers.find(t => t.automationTarget?.instrumentId === instrumentId && !t.automationSuspended && t.controllerNumber === cc);
  return withTrackSetup(track ? [track.id] : [], () => writeAutomation(binding, { start, length: 4 * QUARTER_TICKS }, { ccs: [cc] }));
}

function writeAutomation(binding: SequencerInstrumentBinding, clip: { start: number; length: number }, selection?: LaneSelection) {
  const state = useAppStore.getState(), model = state.sequencer.clipArrangement;
  if (!model) throw Error("Instrument automation requires a clip arrangement.");
  const next = structuredClone(state.sequencer), arrangement = next.clipArrangement!;
  if (arrangement.version < 2) arrangement.version = 2;
  arrangement.revision++;
  arrangement.end = Math.max(arrangement.end, clip.start + clip.length);
  const channel = controllerChannel(binding, state.sequencerInstruments, state);
  if (!channel) throw Error("Select an effect MIDI channel before adding a curve.");
  const groups = mappedControlGroups(binding, state.patches);
  const patch = state.patches.find(p => p.id === binding.patchId)!;
  let created = 0;
  const added: ClipLane[] = [];
  for (const [cc, controls] of groups) {
    if (selection && !selection.ccs.includes(cc)) continue;
    let track = next.controllerSequencers.find(t => t.automationTarget?.instrumentId === binding.id && !t.automationSuspended && t.controllerNumber === cc);
    const label = `CC ${cc} · ${controls.map(d => d.label).join(", ")}`.slice(0, 128);
    let lane: ClipLane | undefined;
    if (!track) {
      track = { ...defaultControllerSequencer(next.controllerSequencers.length, next.timing), id: crypto.randomUUID(), name: `${patch.name} · ${label}`.slice(0, 128),
        controllerNumber: cc, targetChannels: [channel], automationTarget: { instrumentId: binding.id, controllerNodeIds: controls.map(d => d.node_id) },
        automationSuspended: false, padLoopEnabled: true, padLoopRepeat: false, enabled: true };
      next.controllerSequencers.push(track);
      lane = { id: track.id, source: "controller", definitions: [], clips: [], cycleTicks: null };
      arrangement.lanes.push(lane);
      added.push({ ...lane, clips: [], definitions: [] });
    } else { const id = track.id; lane = arrangement.lanes.find(l => l.id === id); }
    if (!lane) throw new Error("Missing automation lane.");
    if (!clip.length) continue;
    if (clipWindows(lane).some(w => w.clip.start === clip.start && w.end === clip.start + clip.length)) continue;
    if (track.controllerMode !== "curve") throw new Error("Switch this automation lane to Curve Mode before generating another curve.");
    if (lane.clips.some(c => c.start < clip.start + clip.length && c.start + c.length > clip.start)) throw new Error("Automation overlaps an existing clip. Move or trim it before generating.");
    const first = controls[0], value = selection?.initial?.[cc] ?? controllerToMidi(binding.performanceControllerValues?.[first.node_id] ?? first.default, first);
    if (!Number.isInteger(value) || value < 0 || value > 127) throw Error("Invalid MIDI value.");
    const payload = { ...defaultControllerSequencerPad(4, track.timing), curveDurationTicks: clip.length,
      keypoints: [{ id: crypto.randomUUID(), position: 0, value }, { id: crypto.randomUUID(), position: 1, value }] };
    const definition: PatternDefinition = { kind: "pattern", source: "controller", id: crypto.randomUUID(), name: label, revision: 0, payload };
    lane.definitions.push(definition);
    lane.clips.push({ id: crypto.randomUUID(), name: label, start: clip.start, length: clip.length, offset: 0, mode: "once", children: [{ id: crypto.randomUUID(), definitionId: definition.id }] });
    created++;
  }
  if (!created && !added.length) return;
  next.controllerSequencers.forEach(t => readAutomationTarget(t.automationTarget));
  validateArrangement(arrangement, arrangementTimings(next));
  if (added.length) {
    // Device setup persists. Undo removes the curves and keeps earlier musical edits reversible.
    const withDevices = (snapshot: ClipArrangement): ClipArrangement => ({
      ...snapshot, revision: snapshot.revision + (created ? 0 : 1), version: snapshot.version < 2 ? 2 : snapshot.version, lanes: [...snapshot.lanes, ...added]
    });
    next.clipHistory = mapClipHistory(next.clipHistory, model, withDevices);
    if (created) next.clipHistory = recordClipEdit(next.clipHistory, withDevices(model),
      arrangement, "Generate automation", arrangementTimings(next));
    useAppStore.setState({ sequencer: next, sequencerEditRevision: state.sequencerEditRevision + 1 });
  } else commitClipArrangement(arrangement, "Generate automation");
}

export function setAutomationCurveDuration(ticks: number) {
  const state = useAppStore.getState(), key = state.clipEditingKey, draft = key ? state.clipDrafts[key] : undefined;
  if (!key || !draft || draft.definition.kind !== "pattern" || draft.definition.source !== "controller") return;
  if (!state.sequencer.controllerSequencers.find(t => t.id === draft.target.laneId)?.automationTarget) return;
  if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > 20160000000) return;
  const definition = { ...draft.definition, payload: { ...draft.definition.payload, curveDurationTicks: ticks } };
  updateClipDraft(definition);
}
