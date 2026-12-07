import { songPatternScale } from "../lib/clipArranger/patternScale";
import { rackRemovalUpdate } from "./appStoreSequencerTracksSlice";
import { tracksUsingRackInstrument } from "../lib/rackTrackUsage";
import { bindArpRoutes, bindInstrumentLanes } from "../lib/clipArranger/rackLaneRouting";
import { instrumentRows, arpTarget, alignInstrumentLaneChannels, applyLaneDevice, isNoteSource, laneInstrument, type NoteSource, type InstrumentSource, type LaneDeviceChange } from "../lib/clipArranger/instrumentLanes";
import { AutomationMergeConflict, reconcileAutomation } from "../lib/clipArranger/automation";
import { chooseAutomationMerge } from "../lib/clipArranger/automationMerge";
import { arrangementReplayUpdate, captureRack } from "./instrumentDeletionHistory";
import { deletedDevices, applyDeletedDevices } from "../lib/clipArranger/instrumentDeletion";
import { mapClipHistory } from "../lib/clipArranger/history";
import { defaultControllerSequencer, nextAvailableControllerSequencerNumber, defaultDrummerSequencerTrack, defaultSequencerTrack } from "./appStoreModel";
import { defaultScoreTrack } from "../lib/scoreSequencer";
import { nextPerformanceDeviceName } from "../lib/performanceDeviceNames";
import { contentFingerprint } from "../lib/clipArranger/comparison";
import { reconcileClipGroups } from "../lib/clipArranger/clipGroups";
import { workingArrangement } from "../lib/clipArranger/editSession";
import { flushArrangementEditors, stageArrangement, withTrackSetup } from "./arrangementEdits";
import { definitionRelationships, effectiveScope, uniqueVariationName, type EditScope } from "../lib/clipArranger/relationships";
import { scopeCopy } from "../lib/clipArranger/scopeCopy";
import { hasChangedClipDrafts, occurrenceEditIntent } from "../lib/clipArranger/draftResolution";
import { applyStructure, hasStructureEdits, sameStructureOccurrence, beginStructure, duplicatePattern, currentStructureDraft } from '../lib/clipArranger/structure';
import { useAppStore } from "./useAppStore";
import { arrangementTimings, migrateClipArrangement, sourceKeys } from "../lib/clipArranger/migration";
import { contentLength, validateArrangement, type ClipArrangement, type Definition, type OccurrenceTarget } from "../lib/clipArranger/model";
import { beginDraft, emptyClipHistory, recordClipEdit, saveDraft } from "../lib/clipArranger/operations";
import { draftKey } from "../lib/clipArranger/editorAdapter";
import { rebaseStructure, remapMusicalTarget, retainMusicalDrafts } from "../lib/clipArranger/structuralDraftResolution";
import { editDuplicatePattern, useStructureDraft } from "../lib/clipArranger/structureStore";
import { saveTransposeEdits } from '../lib/clipArranger/transposeEdits';

export function saveClipTransposition(resolvingKey?: string) {
  const state = useAppStore.getState(), key = resolvingKey ?? state.clipEditingKey, model = state.sequencer.clipArrangement;
  if (!key || !model || !state.clipDrafts[key]?.transposeEdits?.length) return;
  const draft = state.clipDrafts[key], timings = arrangementTimings(state.sequencer);
  const current = beginDraft(model, draft.target);
  if (draft.baseFingerprint !== current.baseFingerprint) throw Error('The musical definition changed. Resolve that draft before saving transposition.');
  const next = saveTransposeEdits(model, draft.target, draft.transposeEdits!, timings);
  const structural = useStructureDraft.getState().draft;
  const rebased = structural ? rebaseStructure(structural, next, timings) : null;
  const original = beginDraft(next, draft.target);
  const remaining = { ...draft, transposeEdits: undefined, baseRevision: original.baseRevision, baseFingerprint: original.baseFingerprint,
    definition: { ...draft.definition, transposeProfileId: original.definition.transposeProfileId } };
  commitClipArrangement(next, 'Transpose');
  useStructureDraft.setState({ draft: rebased });
  useAppStore.setState({ clipDrafts: { ...state.clipDrafts, [key]: remaining } });
}

/** Share the transposition draft without selecting or opening a musical editor. */
export function openClipTransposition(target: OccurrenceTarget) {
  const state = useAppStore.getState(), model = workingArrangement(state.sequencer);
  if (!model) return;
  const key = draftKey({ target });
  const existing = state.clipDrafts[key];
  // A closed, clean inspector may predate a shared edit or undo in another clip.
  // Refresh that snapshot while preserving unfinished musical/transposition work.
  if (!existing || (!existing.editIntent?.createVariation && !existing.transposeEdits?.length && !existing.additions?.length && existing.baseFingerprint === contentFingerprint(existing.definition))) {
    useAppStore.setState({ clipDrafts: { ...state.clipDrafts, [key]: { ...beginDraft(model,target), editIntent: existing?.editIntent } } });
  }
}

export function commitClipArrangement(next: ClipArrangement, label: string) {
  const state = useAppStore.getState(), before = state.sequencer.clipArrangement;
  validateArrangement(next, arrangementTimings(state.sequencer));
  const structural=useStructureDraft.getState().draft;
  if(structural)useStructureDraft.setState({draft:currentStructureDraft(next,structural) ?? structural});
  useAppStore.setState({ sequencer: { ...state.sequencer, clipArrangement: next,
    clipHistory: before ? recordClipEdit(state.sequencer.clipHistory ?? emptyClipHistory(), before, next, label, arrangementTimings(state.sequencer)) : emptyClipHistory() }, sequencerEditRevision: state.sequencerEditRevision + 1 });
}
export function openClipEditor(target: OccurrenceTarget, scope?: EditScope): void {
  const state = useAppStore.getState(), model = workingArrangement(state.sequencer);
  if (!model) return;
  const key = draftKey({ target });
  const copy = duplicatePattern(useStructureDraft.getState().draft, target);
  // Keyboard and device shortcuts can open a newly duplicated item directly.
  // Resolve its draft path before opening the ordinary shared pattern editor.
  if (copy && scope !== 'local') {
    const resolved = flushArrangementEditors();
    const mapped = resolved.review.result?.previewPaths.find(p =>
      p.before.length === target.path.length && p.before.every((id,i) => target.path[i] === id));
    if (!mapped) throw Error('The selected pattern was removed.');
    const clip = resolved.model.lanes.find(l=>l.id===target.laneId)?.clips.find(c=>c.id===target.clipId);
    openClipEditor({...target, path:mapped.after, pass:clip?.mode==='once' ? 0 : target.pass},scope);
    return;
  }
  if (copy) {
    useAppStore.setState({ clipEditingKey: key, clipDrafts: { ...state.clipDrafts, [key]: {
      target, definition: copy, baseRevision: copy.revision, provisionalDuplicate: true, editIntent: { scope: 'local', explicit: true }
    } } });
    return;
  }
  const draft = state.clipDrafts[key] ?? beginDraft(model, target);
  const lane = model.lanes.find(l => l.id === target.laneId)!;
  const clip = lane.clips.find(c => c.id === target.clipId)!;
  const loopPass = clip.mode === "loop" ? (clip.repeatIndexBase ?? 0) + target.pass : undefined;
  const relationship = definitionRelationships(lane, arrangementTimings(state.sequencer)[lane.id]).get(draft.definition.id);
  let editIntent = scope !== undefined ? { ...draft.editIntent, scope, explicit: true, createVariation: scope === "local" }
    : draft.definition.kind === 'pattern' && relationship?.shared && !draft.editIntent?.explicit ? { ...draft.editIntent, scope: 'all' as const, explicit: true }
    : occurrenceEditIntent(model, draft, state.clipEditingKey === key, relationship, loopPass);
  editIntent = { ...editIntent, variationName: editIntent.variationName ?? uniqueVariationName(lane, draft.definition.name, scopeCopy(state.guiLanguage).variationSuffix) };
  if (draft.definition.kind !== 'pattern') {
    const existing = useStructureDraft.getState().draft;
    const matches = existing && sameStructureOccurrence(existing, target);
    if (hasStructureEdits(existing) && !matches) throw Error('Resolve the current structure before editing another container.');
    const structure = matches ? existing : beginStructure(model, target.laneId, target.clipId, target.pass);
    if (scope === undefined && structure.editIntent && (loopPass === undefined || state.clipEditingKey === key || hasStructureEdits(structure) || hasChangedClipDrafts(model, { draft }))) editIntent = structure.editIntent;
    useStructureDraft.setState({ draft: { ...structure, editIntent, editorTarget: target } });
    // The structure draft owns the container fork and its undo history.
    editIntent = { ...editIntent, createVariation: false };
  }
  useAppStore.setState({ clipEditingKey: key, clipDrafts: { ...state.clipDrafts, [key]: { ...draft, editIntent } } });
}
export function setClipEditIntent(scope: EditScope, variationName?: string, resolvingKey?: string) {
  const state = useAppStore.getState(), key = resolvingKey ?? state.clipEditingKey;
  if (!key || !state.clipDrafts[key]) return;
  const draft = state.clipDrafts[key];
  const lane = workingArrangement(state.sequencer)?.lanes.find(l => l.id === draft.target.laneId);
  const name = variationName ?? draft.editIntent?.variationName ?? (lane ? uniqueVariationName(lane, draft.definition.name, scopeCopy(state.guiLanguage).variationSuffix) : undefined);
  useAppStore.setState({ clipDrafts: { ...state.clipDrafts, [key]: { ...draft, editIntent: { ...draft.editIntent, scope, explicit: true, createVariation: scope === "local", variationName: name } } } });
}
/** Keep the local variation name separate from the linked definition. */
export function renameClipPattern(name: string) {
  const state = useAppStore.getState(), key = state.clipEditingKey;
  const draft = key && state.clipDrafts[key];
  if (!key || !draft || draft.definition.kind !== "pattern" || !draft.editIntent?.scope) return;
  if (draft.editIntent.scope === "local") {
    const lane = workingArrangement(state.sequencer)?.lanes.find(l => l.id === draft.target.laneId);
    if (!lane) return;
    const suggested = uniqueVariationName(lane, draft.definition.name, scopeCopy(state.guiLanguage).variationSuffix);
    const editIntent = { ...draft.editIntent, variationName: name, variationNameEdited: !!name.trim() && name.trim() !== suggested };
    useAppStore.setState({ clipDrafts: { ...state.clipDrafts, [key]: { ...draft, editIntent } } });
  } else updateClipDraft({ ...draft.definition, name });
}

export function discardClipDraft(key: string) {
  useAppStore.setState(state => {
    const clipDrafts = { ...state.clipDrafts };
    delete clipDrafts[key];
    return { clipDrafts, clipEditingKey: state.clipEditingKey === key ? null : state.clipEditingKey };
  });
}
/** UI saves consume intent; domain callers retain their explicit scope API. */
export function saveClipDraftWithIntent(resolvingKey?: string) {
  const state = useAppStore.getState(), key = resolvingKey ?? state.clipEditingKey, model = state.sequencer.clipArrangement;
  if (!key || !model) return;
  const draft = state.clipDrafts[key]; if (!draft) return;
  const lane = model.lanes.find(l => l.id === draft.target.laneId)!;
  const scope = effectiveScope(draft.editIntent, definitionRelationships(lane, arrangementTimings(state.sequencer)[lane.id]).get(draft.definition.id));
  if (!scope) throw Error('Choose the editing scope before saving.');
  if (!hasChangedClipDrafts(model, { [key]: draft })) return;
  saveClipDraft(scope, scope === 'local' ? draft.editIntent?.variationName?.trim() || uniqueVariationName(lane, draft.definition.name, scopeCopy(state.guiLanguage).variationSuffix) : draft.definition.name, key);
}
export function updateClipDraft(definition: Definition, additions?: Definition[]) {
  const state = useAppStore.getState(), key = state.clipEditingKey;
  if (!key || !state.clipDrafts[key]) return;
  if (state.clipDrafts[key].provisionalDuplicate && definition.kind === 'pattern') {
    editDuplicatePattern(state.clipDrafts[key], definition);
    return;
  }
  useAppStore.setState({ clipDrafts: { ...state.clipDrafts, [key]: { ...state.clipDrafts[key], definition, ...(additions ? { additions } : {}) } } });
}
export function saveClipDraft(scope: "local" | "all", name: string, resolvingKey?: string) {
  const state = useAppStore.getState(), key = resolvingKey ?? state.clipEditingKey, model = state.sequencer.clipArrangement;
  if (!key || !model) return;
  let draft = state.clipDrafts[key];
  let basis = model;
  if (draft.transposeEdits?.length) {
    if (draft.baseFingerprint !== beginDraft(model,draft.target).baseFingerprint) throw Error('The musical definition changed. Reopen the draft before saving.');
    basis = saveTransposeEdits(model,draft.target,draft.transposeEdits,arrangementTimings(state.sequencer));
    const updated = beginDraft(basis,draft.target);
    draft = {...draft,baseRevision:updated.baseRevision,baseFingerprint:updated.baseFingerprint,transposeEdits:undefined,
      definition:{...draft.definition,transposeProfileId:updated.definition.transposeProfileId}};
  }
  if (draft.definition.kind !== "pattern") throw Error("Use Save structure for container edits.");
  const next = saveDraft(basis, { ...draft, definition: { ...draft.definition, name } }, scope, arrangementTimings(state.sequencer));
  commitDefinitionEdit(model, next, key, name);
}

export function saveInspectorDefinitionName(target: OccurrenceTarget, name: string, scope: EditScope) {
  const { sequencer } = useAppStore.getState();
  const model = workingArrangement(sequencer);
  if (!model) return;
  const timings = arrangementTimings(sequencer);
  const structure = useStructureDraft.getState().draft;
  if (structure?.editorTarget && draftKey({ target: structure.editorTarget }) === draftKey({ target })) {
    // The open group editor owns this occurrence and any pending changes to its children.
    const next = applyStructure(structure, { kind: "rename", path: target.path, name }, timings, model);
    useStructureDraft.setState({ draft: { ...next, editIntent: {
      ...structure.editIntent, scope, explicit: true, ...(scope === "local" && { variationName: name })
    } } });
    return target;
  }
  const draft = beginDraft(model, target);
  const next = saveDraft(model, { ...draft, definition: { ...draft.definition, name } }, scope, timings);
  const renamed = remapMusicalTarget(model, next, target, timings);
  commitDefinitionEdit(model, next, draftKey(draft), name, true);
  return renamed;
}

function commitDefinitionEdit(model: ClipArrangement, next: ClipArrangement, key: string, name: string, nameOnly = false) {
  const state = useAppStore.getState(), timings = arrangementTimings(state.sequencer);
  const structural = useStructureDraft.getState().draft;
  const current = structural && currentStructureDraft(model, structural);
  if (structural && !current) throw Error("The track changed. Resolve the structure draft before saving.");
  const rebased = current ? rebaseStructure(current, next, timings) : null;
  const retained = retainMusicalDrafts(model, next, state.clipDrafts, key, timings, nameOnly);
  if (nameOnly) stageArrangement(next);
  else commitClipArrangement(next, name);
  useStructureDraft.setState({ draft: rebased });
  useAppStore.setState({ clipDrafts: retained.drafts, clipEditingKey: state.clipEditingKey ? retained.keys.get(state.clipEditingKey) ?? null : null });
}
export function clipHistoryStep(forward: boolean) {
  const state = useAppStore.getState(), model = state.sequencer.clipArrangement;
  if (!model) return;
  const update = arrangementReplayUpdate(state, forward);
  const { sequencer } = update;
  const structural=useStructureDraft.getState().draft;
  if(structural)useStructureDraft.setState({draft:currentStructureDraft(sequencer.clipArrangement!,structural) ?? structural});
  useAppStore.setState({ ...update, sequencerEditRevision: state.sequencerEditRevision + 1 });
}

function revealInstrument(model: ClipArrangement, id?: string) {
  if (!id || !model.hiddenInstrumentIds?.includes(id)) return;
  model.hiddenInstrumentIds = model.hiddenInstrumentIds.filter(hidden => hidden !== id);
  if (!model.hiddenInstrumentIds.length) delete model.hiddenInstrumentIds;
}

export type NoteDestination = { channel: number } | { instrumentId: string } | { arpeggiatorId: string } | { unassigned: true };
export type TrackDestination = NoteDestination | { patchId: string };

function withDestination<T>(target: TrackDestination | undefined, apply: (route?: NoteDestination) => T | undefined) {
  const state = useAppStore.getState();
  if (target && state.activeSessionState === "running") return;
  if (!target || !("patchId" in target)) return apply(target);
  const id = state.addSequencerInstrument(target.patchId);
  if (!id) return;
  let result: T | undefined;
  try {
    result = apply({ instrumentId: id });
    return result;
  } finally {
    if (!result) useAppStore.setState({ sequencerInstruments: state.sequencerInstruments, audioGraph: state.audioGraph, mixer: state.mixer });
  }
}

function resolveRoute(target: NoteDestination, source: NoteSource, laneId: string) {
  const state = useAppStore.getState();
  if ("channel" in target) {
    const channel = target.channel;
    if (Number.isInteger(channel) && channel >= 1 && channel <= 16 &&
        !state.sequencerInstruments.some(b => b.midiChannel === channel) &&
        !state.sequencer.arpeggiators.some(a => a.inputChannel === channel)) return { channel };
    throw Error("MIDI channel unavailable");
  }
  if ("unassigned" in target) return { instrumentId: laneId };
  if ("arpeggiatorId" in target) {
    const arp = state.sequencer.arpeggiators.find(a => a.id === target.arpeggiatorId);
    if (arp && source !== "drummer") return { arpeggiatorId: arp.id, channel: arp.inputChannel };
  } else {
    const binding = state.sequencerInstruments.find(b => b.id === target.instrumentId && b.midiChannel > 0);
    if (binding) return { instrumentId: binding.id, channel: binding.midiChannel };
  }
  throw Error("Destination unavailable");
}

/** Keep source creation atomic with its first clip; existing factories own musical defaults. */
export function addClipLane(source: import("../lib/clipArranger/model").SourceKind, create: () => void, target?: TrackDestination) {
  return withTrackSetup([], () => withDestination(target, route => createClipLane(source, create, route)));
}
function createClipLane(source: import("../lib/clipArranger/model").SourceKind, create: () => void, target?: NoteDestination) {
  const before = useAppStore.getState();
  if (!before.sequencer.clipArrangement) return;
  try {
    create();
    const current = useAppStore.getState();
    const key = sourceKeys[source];
    const track = current.sequencer[key].find(t => !before.sequencer[key].some(old => old.id === t.id));
    if (!track) return;
    const isolated = { ...current.sequencer, tracks: [], scoreTracks: [], drummerTracks: [], controllerSequencers: [], arpeggiators: [], pianoRolls: [] } as typeof current.sequencer;
    Object.assign(isolated, { [key]: [{ ...track, padLoopEnabled: true, padLoopRepeat: false, ...(source === "arpeggiator" ? { playbackMode: "arranger" } : {}) }] });
    const report = migrateClipArrangement(isolated);
    if (!report.model) throw new Error(report.reasons.join(", "));
    const lane = report.model.lanes[0];
    const first = lane.definitions[0];
    if (first.kind === "pattern" && first.source === "sequencer")
      first.payload = { ...first.payload, ...songPatternScale(before.sequencer.clipArrangement) };
    // Fresh tracks start with one definition. No eight-slot navigation/storage constraint.
    lane.definitions = [first];
    lane.clips = [{ id: crypto.randomUUID(), name: first.name, start: 0,
      length: contentLength(lane, [{ id: "length", definitionId: first.id }], arrangementTimings(current.sequencer)[lane.id]),
      offset: 0, mode: "loop", children: [{ id: crypto.randomUUID(), definitionId: first.id }] }];
    if (target && isNoteSource(source)) {
      const route = resolveRoute(target, source, lane.id);
      if (route.arpeggiatorId) lane.arpeggiatorId = route.arpeggiatorId;
      else if (route.instrumentId) lane.instrumentId = route.instrumentId;
      if (route.channel) Object.assign(isolated[key][0], { midiChannel: route.channel });
    }
    const owner = laneInstrument(lane, current.sequencer, current.sequencerInstruments);
    if (owner && current.activeSessionState === "running") throw Error("Stop the engine before changing instrument lanes.");
    const base = owner ? bindInstrumentLanes(current.sequencer, current.sequencerInstruments, new Set([owner.id])) : current.sequencer;
    const model = base.clipArrangement!;
    if (owner) lane.instrumentId = owner.id;
    if (source === "arpeggiator" && "inputChannel" in track)
      lane.targetInstrumentId = arpTarget(lane, track, current.sequencerInstruments)?.id ?? null;
    const next = { ...model, version: (source === "arpeggiator" || lane.arpeggiatorId) && model.version < 11 ? 11 as const : lane.instrumentId && model.version < 7 ? 7 as const : model.version, revision: model.revision + 1,
      end: Math.max(model.end, lane.clips[0].length), lanes: [...model.lanes, lane] };
    revealInstrument(next, owner?.id);
    const device = isolated[key][0];
    const devices = base[key].map(t => t.id === track.id ? device : t);
    const change = source === "arpeggiator" && "inputChannel" in device
      ? { action: "add" as const, source, device, index: devices.indexOf(device), syncIds: [] }
      : (owner || target) && isNoteSource(source) && "midiChannel" in device
      ? { action: "add" as const, source, device, index: devices.indexOf(device), syncIds: [] } : undefined;
    validateArrangement(next, arrangementTimings(base));
    useAppStore.setState({ sequencer: { ...base, [key]: devices, clipArrangement: next,
      clipHistory: change ? recordClipEdit(base.clipHistory ?? emptyClipHistory(), model, next, source === "arpeggiator" ? "Add arpeggiator" : "Add instrument lane", arrangementTimings(base), change) : emptyClipHistory() },
      sequencerEditRevision: current.sequencerEditRevision + 1 });
    return { laneId: lane.id, clipId: lane.clips[0].id, path: [lane.clips[0].children[0].id], pass: 0 };
  } catch (error) { useAppStore.setState({ sequencer: before.sequencer }); throw error; }
}

export function addInstrumentLane(source: InstrumentSource, instrumentId: string) {
  return addBoundLane(source, instrumentId, false);
}

export function addChordLane(source: "score" | "sequencer", arpId: string) {
  return addBoundLane(source, arpId, true);
}

function addBoundLane(source: InstrumentSource, instrumentId: string, chord: boolean) {
  return withTrackSetup([], () => {
    const state = useAppStore.getState();
    const arp = state.sequencer.arpeggiators.find(a => a.id === instrumentId);
    const owner = chord ? arp && { midiChannel: arp.inputChannel }
      : state.sequencerInstruments.find(b => b.id === instrumentId && b.midiChannel > 0);
    if (!state.sequencer.clipArrangement || !owner || state.activeSessionState === "running") return;
    const base = chord ? bindArpRoutes(state.sequencer, state.sequencerInstruments)
      : bindInstrumentLanes(state.sequencer, state.sequencerInstruments, new Set([instrumentId]));
    const model = base.clipArrangement!;
    const devices = state.sequencer[sourceKeys[source]], n = devices.length + 1;
    const timing = state.sequencer.timing;
    const common = { action: "add" as const, index: devices.length, syncIds: [] };
    let change: LaneDeviceChange;
    if (source === "controller") {
      change = { ...common, source, device: { ...defaultControllerSequencer(n, timing),
        targetChannels: [owner.midiChannel], controllerNumber: nextAvailableControllerSequencerNumber(base.controllerSequencers) } };
    } else {
      const device = source === "score" ? defaultScoreTrack(n, timing)
        : source === "drummer" ? defaultDrummerSequencerTrack(n, owner.midiChannel, timing)
        : defaultSequencerTrack(n, owner.midiChannel, timing);
      device.midiChannel = owner.midiChannel;
      change = { ...common, source, device };
    }
    const { device } = change;
    device.id = crypto.randomUUID();
    device.name = nextPerformanceDeviceName(state.sequencer, { score: "Score", drummer: "Drummer Sequencer", sequencer: "Melodic Sequencer", controller: "Controller Sequencer" }[source], n);
    device.padLoopEnabled = true;
    device.padLoopRepeat = false;
    const sequencer = applyLaneDevice(base, change, true);
    const first = { id: crypto.randomUUID(), name: "#1", kind: "pattern", revision: 0, source,
      payload: structuredClone(device.pads[0]) } as import("../lib/clipArranger/model").PatternDefinition;
    if (first.source === "sequencer") Object.assign(first.payload, songPatternScale(model));
    const lane: ClipArrangement["lanes"][number] = { id: device.id, source,
      ...(chord ? { arpeggiatorId: instrumentId } : { instrumentId }), cycleTicks: null, definitions: [first], clips: [] };
    const window = chord && model.lanes.find(l => l.id === instrumentId)?.clips[0];
    if (window) lane.clips.push({ id: crypto.randomUUID(), name: first.name, start: window.start, length: window.length,
      offset: 0, mode: "loop", children: [{ id: crypto.randomUUID(), definitionId: first.id }] });
    const next: ClipArrangement = { ...model, version: chord && model.version < 11 ? 11 : model.version < 7 ? 7 : model.version, revision: model.revision + 1, lanes: [...model.lanes, lane] };
    revealInstrument(next, lane.instrumentId);
    validateArrangement(next, arrangementTimings(sequencer));
    useAppStore.setState({ sequencer: { ...sequencer, clipArrangement: next, clipHistory: recordClipEdit(
      sequencer.clipHistory ?? emptyClipHistory(), model, next, chord ? "Add chord lane" : "Add instrument lane", arrangementTimings(sequencer), change) },
      sequencerEditRevision: state.sequencerEditRevision + 1 });
    return device.id;
  });
}

export function assignNoteDestination(laneId: string, target: TrackDestination | number) {
  const state = useAppStore.getState();
  let destination: TrackDestination;
  if (typeof target === "number") {
    const arp = state.sequencer.arpeggiators.find(a => a.inputChannel === target);
    const binding = state.sequencerInstruments.find(b => b.midiChannel === target);
    if (arp) destination = { arpeggiatorId: arp.id };
    else if (binding) destination = { instrumentId: binding.id };
    else return;
  } else destination = target;
  return withTrackSetup([], () => withDestination(destination, route => {
    const { sequencer, sequencerInstruments: bindings } = useAppStore.getState();
    if (!route || !sequencer.clipArrangement) return;
    const previousBindings = state.sequencerInstruments;
    const base = bindArpRoutes(bindInstrumentLanes(sequencer, previousBindings, new Set(previousBindings.map(b => b.id))), previousBindings);
    const model = base.clipArrangement!, lane = model.lanes.find(l => l.id === laneId);
    if (!lane || !isNoteSource(lane.source)) return;
    if ("channel" in route && lane.instrumentId !== lane.id) return;
    const { instrumentId, arpeggiatorId } = resolveRoute(route, lane.source, laneId);
    if (instrumentId === lane.instrumentId && arpeggiatorId === lane.arpeggiatorId) return;
    const updated = { ...lane };
    delete updated.instrumentId;
    delete updated.arpeggiatorId;
    if (arpeggiatorId) updated.arpeggiatorId = arpeggiatorId;
    else if (instrumentId) updated.instrumentId = instrumentId;
    const next: ClipArrangement = { ...model, revision: model.revision + 1, version: arpeggiatorId && model.version < 11 ? 11 : model.version < 7 ? 7 : model.version,
      lanes: model.lanes.map(l => l === lane ? updated : l) };
    revealInstrument(next, updated.instrumentId);
    validateArrangement(next, arrangementTimings(base));
    const clipHistory = recordClipEdit(base.clipHistory ?? emptyClipHistory(), model, next, "Change destination", arrangementTimings(base));
    // A free channel has no owner ID in the arrangement diff. Retain it for Undo.
    if (!lane.instrumentId && !lane.arpeggiatorId) {
      const previous = base[sourceKeys[lane.source]].find(t => t.id === laneId);
      if (previous) clipHistory.entries[clipHistory.cursor - 1].previousChannel = { laneId, channel: previous.midiChannel };
    }
    let result = alignInstrumentLaneChannels({ ...base, clipArrangement: next, clipHistory }, bindings);
    if ("channel" in route) {
      const key = sourceKeys[lane.source];
      clipHistory.entries[clipHistory.cursor - 1].nextChannel = { laneId, channel: route.channel };
      result = { ...result, [key]: result[key].map(t => t.id === laneId ? { ...t, midiChannel: route.channel } : t) };
    }
    useAppStore.setState({ sequencer: result });
    return updated;
  }));
}

export function deleteInstrumentGroup(ownerId: string, expectedIds: string[]) {
  const state = useAppStore.getState(), { sequencer, sequencerInstruments } = state;
  const model = sequencer.clipArrangement;
  if (!model || state.activeSessionState === "running") return;
  const row = instrumentRows(model.lanes, sequencer, sequencerInstruments).find(r => r.ownerId === ownerId);
  if (!row) return;
  const ids = new Set([...row.lanes, ...row.automation].map(l => l.id));
  if (ids.size !== expectedIds.length || expectedIds.some(id => !ids.has(id))) return;
  const shared = row.instrument && tracksUsingRackInstrument(sequencer, sequencerInstruments, state.audioGraph.insertOwners, ownerId).length > 0;
  const removeRack = row.instrument && !shared;
  withTrackSetup([...ids], () => {
    const update = removeRack ? rackRemovalUpdate(state, ownerId) : { sequencer };
    const devices = deletedDevices(sequencer, ids);
    const base = update.sequencer;
    const arrangement = { ...base.clipArrangement!, revision: model.revision + 1, lanes: base.clipArrangement!.lanes.filter(l => !ids.has(l.id)) };
    if (shared) {
      const live = new Set(sequencerInstruments.map(b => b.id));
      const hidden = new Set(model.hiddenInstrumentIds?.filter(id => live.has(id)));
      hidden.add(ownerId);
      arrangement.hiddenInstrumentIds = [...hidden];
    }
    const next = { ...applyDeletedDevices(base, devices, true), clipArrangement: arrangement };
    const timings = arrangementTimings(next);
    reconcileClipGroups(model, arrangement, undefined, timings);
    validateArrangement(arrangement, timings);
    next.clipHistory = recordClipEdit(sequencer.clipHistory ?? emptyClipHistory(), model, arrangement,
      "Delete instrument lane", arrangementTimings(sequencer));
    // An empty shared row only changes visibility, already captured by the arrangement diff.
    if (devices.length || removeRack) next.clipHistory.entries[next.clipHistory.cursor - 1].instrumentDeletion = {
      ownerId, devices, ...(removeRack && { rack: captureRack(state, ownerId) })
    };
    const clipDrafts = Object.fromEntries(Object.entries(state.clipDrafts).filter(([, d]) => !ids.has(d.target.laneId)));
    useAppStore.setState({ ...update, sequencer: next, sequencerEditRevision: state.sequencerEditRevision + 1,
      clipDrafts, clipEditingKey: state.clipEditingKey && clipDrafts[state.clipEditingKey] ? state.clipEditingKey : null });
  });
}

export function removeClipLane(laneId: string) {
  withTrackSetup([laneId], () => removeClipSource(laneId));
}
function removeClipSource(laneId: string) {
  const state = useAppStore.getState();
  const lane = state.sequencer.clipArrangement?.lanes.find(l => l.id === laneId);
  if (!lane) return;
  const child = lane.arpeggiatorId ?? lane.instrumentId ?? laneInstrument(lane, state.sequencer, state.sequencerInstruments)?.id;
  const base = lane.source === "arpeggiator" ? bindArpRoutes(state.sequencer, state.sequencerInstruments)
    : child ? bindInstrumentLanes(state.sequencer, state.sequencerInstruments, new Set([child])) : state.sequencer;
  const model = base.clipArrangement!;
  if ((child || lane.source === "arpeggiator") && state.activeSessionState === "running") return;
  const key = sourceKeys[lane.source];
  const sequencer = { ...state.sequencer, [key]: state.sequencer[key].filter(t => t.id !== laneId),
    clipArrangement: { ...model, revision: model.revision + 1, lanes: model.lanes.filter(l => l.id !== laneId) } };
  reconcileClipGroups(model, sequencer.clipArrangement, undefined, arrangementTimings(sequencer));
  sequencer.tracks = sequencer.tracks.map(track => track.syncToTrackId === laneId ? { ...track, syncToTrackId: null } : track);
  if (lane.source === "arpeggiator") {
    if (sequencer.clipArrangement.version < 11) sequencer.clipArrangement.version = 11;
    const index = base.arpeggiators.findIndex(a => a.id === laneId);
    const device = base.arpeggiators[index];
    const target = model.lanes.find(l => l.id === laneId)?.targetInstrumentId;
    sequencer.clipArrangement.lanes = sequencer.clipArrangement.lanes.map(l => {
      if (l.arpeggiatorId !== laneId) return l;
      const direct = { ...l, instrumentId: target ?? laneId };
      delete direct.arpeggiatorId;
      return direct;
    });
    sequencer.clipHistory = recordClipEdit(base.clipHistory ?? emptyClipHistory(), model, sequencer.clipArrangement,
      "Remove arpeggiator", arrangementTimings(base), { action: "delete", source: "arpeggiator", device, index, syncIds: [] });
  } else {
    const [change] = deletedDevices(base, new Set([laneId]));
    if (sequencer.clipArrangement.version < 7) sequencer.clipArrangement.version = 7;
    sequencer.clipHistory = recordClipEdit(base.clipHistory ?? emptyClipHistory(), model, sequencer.clipArrangement,
      child ? "Remove instrument lane" : "Remove track", arrangementTimings(base), change);
  }
  validateArrangement(sequencer.clipArrangement, arrangementTimings(sequencer));
  useAppStore.setState({ sequencer: alignInstrumentLaneChannels(sequencer, state.sequencerInstruments), sequencerEditRevision: state.sequencerEditRevision + 1,
    clipDrafts: Object.fromEntries(Object.entries(state.clipDrafts).filter(([, d]) => d.target.laneId !== laneId)),
    clipEditingKey: state.clipEditingKey && state.clipDrafts[state.clipEditingKey]?.target.laneId === laneId ? null : state.clipEditingKey });
}

/** Restore an orphaned rack group, including automation identified by controller node IDs. */
export async function assignInstrumentGroup(previousId: string, instrumentId: string) {
  const initial = useAppStore.getState();
  const choices: Record<string, string> = {};
  while (true) {
    const state = useAppStore.getState(), seq = state.sequencer, model = seq.clipArrangement;
    if (state.activeSessionState === "running" || !model || seq !== initial.sequencer ||
        state.sequencerInstruments !== initial.sequencerInstruments || state.patches !== initial.patches ||
        state.sequencerInstruments.some(b => b.id === previousId && b.midiChannel > 0) ||
        !state.sequencerInstruments.some(b => b.id === instrumentId && b.midiChannel > 0)) return;
    const changes = (snapshot: ClipArrangement): ClipArrangement => ({ ...snapshot, revision: snapshot.revision + 1, lanes: snapshot.lanes.map(l =>
      l.instrumentId === previousId ? { ...l, instrumentId } : l) });
    const affected = [...model.lanes.filter(l => l.instrumentId === previousId).map(l => l.id),
      ...seq.controllerSequencers.filter(t => t.automationTarget && [previousId, instrumentId].includes(t.automationTarget.instrumentId)).map(t => t.id)];
    try {
      withTrackSetup(affected, () => {
        const assigned = changes(model);
        const controllers = seq.controllerSequencers.map(t => t.automationTarget?.instrumentId === previousId
          ? { ...t, automationTarget: { ...t.automationTarget, instrumentId } } : t);
        const movingAutomation = controllers.some((t, i) => t !== seq.controllerSequencers[i]);
        // Controller targets live on rack-bound devices. Carry the whole group through previous
        // musical history so replay cannot split its curves from its notes.
        const clipHistory = movingAutomation ? mapClipHistory(seq.clipHistory, model, changes)
          : recordClipEdit(seq.clipHistory ?? emptyClipHistory(), model, assigned, "Assign instrument");
        const routed = alignInstrumentLaneChannels({ ...seq, controllerSequencers: controllers,
          clipArrangement: assigned, clipHistory }, state.sequencerInstruments);
        const next = movingAutomation ? reconcileAutomation(routed, state.sequencerInstruments, state.patches, choices) : routed;
        useAppStore.setState({ sequencer: next, sequencerEditRevision: state.sequencerEditRevision + 1 });
      });
      return;
    } catch (error) {
      if (!(error instanceof AutomationMergeConflict)) throw error;
      const keep = await chooseAutomationMerge(error);
      if (!keep) return;
      choices[error.key] = keep;
    }
  }
}
