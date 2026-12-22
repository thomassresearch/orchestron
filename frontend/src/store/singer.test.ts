import { describe, it, expect } from "vitest";
import layers from "../../../backend/tests/fixtures/singer/layers.json";
import fixture from "../../../backend/tests/fixtures/singer/contract.json";
import { useAppStore } from "./useAppStore";
import {
  buildPersistedAppStateSnapshot,
  normalizePersistedSequencerInstruments,
  buildSequencerConfigSnapshot,
  parseSequencerConfigSnapshot,
  normalizeSessionInstrumentAssignments,
} from "./appStoreModel";
import { authoredFormatVersions } from "./authoredFormats";
import { singerCapability, scoreBinding } from "../lib/clipArranger/instrumentLanes";
import { beginDraft } from "../lib/clipArranger/operations";
import { attachClipSchedules, clipAuditionState } from "../lib/clipArranger/runtime";
import { compileSequencerConfig } from "../sequencerConfig";
import { readVocals, retainLyrics, pasteScoreNotes, readTakes, readSinger } from "../lib/singer";
import { toPatchListItem } from "../lib/patchCatalog";
import type { PatchListItem, Patch } from "../types";
import { validateArrangement } from "../lib/clipArranger/model";
import { recordClipEdit, emptyClipHistory } from "../lib/clipArranger/history";

const patches = ["piano", "voice"].map(
  (id) =>
    ({
      id,
      name: id,
      has_singer: id === "voice",
      always_on: false,
      is_template: false,
      instrument_type: "melody",
    }) as PatchListItem,
);
const load = () => parseSequencerConfigSnapshot(structuredClone(fixture.config), patches, null);
const pad = fixture.config.sequencer.scoreTracks[0].pads[0];

describe("Singer format", () => {
  it("promotes edited definitions and the roster together on save and recovery",()=>{
    const {sequencer,instruments}=load();
    const singer=instruments[0].singer!;
    singer.harmony={version:1,method:"diatonic",parts:[0,2,-2].map(interval=>({interval,levelDb:0}))};
    const source=sequencer.scoreTracks[0].pads[0];
    const harmonyEdits={...layers,edits:layers.edits.map(edit=>({...edit,noteId:"n0"}))};
    source.vocals=readVocals({...source.vocals,harmonyEdits},source.notes).vocals;
    const saved=buildSequencerConfigSnapshot(sequencer,instruments);
    expect(saved.version).toBe(42);
    expect(saved.instruments[0].singer?.harmony?.lineupId).toBe("lead");
    expect(singer.harmony?.version).toBe(1);
    const reopened=parseSequencerConfigSnapshot(JSON.parse(JSON.stringify(saved)),patches,null);
    expect(reopened.sequencer.scoreTracks[0].pads[0].vocals?.harmonyEdits).toEqual(harmonyEdits);
    const state=buildPersistedAppStateSnapshot({...useAppStore.getState(),sequencer,sequencerInstruments:instruments});
    expect(state.version).toBe(24);
    expect(state.sequencerInstruments[0].singer?.harmony).toEqual(saved.instruments[0].singer?.harmony);
    const model=structuredClone(fixture.clip) as unknown as import("../lib/clipArranger/model").ClipArrangement;
    const lane=model.lanes[0];
    lane.definitions.push({...lane.definitions[0],id:"edited",name:"Edited",kind:"pattern",source:"score",payload:source});
    const timings={[lane.id]:sequencer.scoreTracks[0].timing};
    expect(()=>validateArrangement(model,timings)).toThrow("singer_clip_version");
    model.version=14;
    validateArrangement(model,timings);
    expect(authoredFormatVersions({...sequencer,clipArrangement:model},[])).toEqual({performance:42,recovery:24});
  });
  it("survives a piano save, velocity edit and return to the same binding", () => {
    let { sequencer, instruments } = load();
    for (const id of ["voice", "piano", "voice"]) {
      instruments[0].patchId = id;
      if (id === "piano") sequencer.scoreTracks[0].pads[0].notes[1].velocity = 70;
      const snapshot = buildSequencerConfigSnapshot(sequencer, instruments);
      expect(snapshot.version).toBe(41);
      expect(snapshot.singerTakes).toEqual(fixture.config.singerTakes);
      ({ sequencer, instruments } = parseSequencerConfigSnapshot(
        JSON.parse(JSON.stringify(snapshot)),
        patches,
        null,
      ));
      expect(instruments[0].singer).toEqual(fixture.config.instruments[0].singer);
      expect(sequencer.scoreTracks[0].pads[0].vocals).toEqual(pad.vocals);
    }
    expect(normalizeSessionInstrumentAssignments(instruments)[0].singer).toEqual(instruments[0].singer);
    for (const mode of ["runtime", "export"] as const) {
      const wire = compileSequencerConfig(sequencer, instruments, mode, false, () => "limit");
      expect(wire.singer_takes).toEqual(fixture.config.singerTakes);
      const score = wire.score_tracks![0];
      expect(score.instrument_id).toBe("lead");
      expect(score.pads[0].vocals).toEqual(pad.vocals);
      expect(score.pads[0].notes[1].velocity).toBe(70);
    }
  });
  it("retains the warm voice references and selected takes through recovery", () => {
    const { sequencer, instruments } = load();
    const state = buildPersistedAppStateSnapshot({
      ...useAppStore.getState(),
      sequencer,
      sequencerInstruments: instruments,
    });
    expect(state.version).toBe(23);
    expect(state.singerTakes).toEqual(fixture.config.singerTakes);
    expect(state.sequencer).not.toHaveProperty("singerTakes");
    expect(normalizePersistedSequencerInstruments(state.sequencerInstruments, patches, null)[0].singer).toEqual(
      instruments[0].singer,
    );
    expect(state.sequencer.scoreTracks[0].pads[0].vocals).toEqual(pad.vocals);
  });
  it("projects the reusable definition even when the shadow contains no lyrics", () => {
    const doc = structuredClone(fixture.config);
    const seq = { ...doc.sequencer, clipArrangement: fixture.clip };
    Reflect.deleteProperty(seq.scoreTracks[0].pads[0], "vocals");
    const { sequencer, instruments } = parseSequencerConfigSnapshot({ ...doc, sequencer: seq }, patches, null);
    const wire = compileSequencerConfig(sequencer, instruments, "export", true, () => "limit");
    const score = wire.score_tracks![0];
    expect(score.instrument_id).toBe("lead");
    expect(score.pads[0].vocals).toEqual(pad.vocals);
    expect(score.clip_schedule?.clips).toHaveLength(1);
    const saved = buildSequencerConfigSnapshot(sequencer, instruments);
    expect(saved.version).toBe(41);
    expect(saved.sequencer.clipArrangement?.version).toBe(13);
  });
  it("requires current versions for reversible vocal data", () => {
    const { sequencer } = load();
    const [track] = sequencer.scoreTracks;
    const payload = structuredClone(track.pads[0]);
    delete track.pads[0].vocals;
    delete sequencer.singerTakes;
    expect(authoredFormatVersions(sequencer, [])).toEqual({ performance: 22, recovery: 4 });
    const model: import("../lib/clipArranger/model").ClipArrangement = {
      version: 13,
      revision: 1,
      end: 20160,
      lanes: [
        {
          id: track.id,
          source: "score",
          cycleTicks: null,
          clips: [],
          definitions: [{ kind: "pattern", id: "verse", name: "Verse", revision: 0, source: "score", payload }],
        },
      ],
    };
    validateArrangement(model, { [track.id]: track.timing });
    expect(() => validateArrangement({ ...model, version: 12 }, { [track.id]: track.timing })).toThrow(
      "singer_clip_version",
    );
    sequencer.clipHistory = recordClipEdit(
      emptyClipHistory(),
      model,
      { ...model, version: 1, lanes: [] },
      "remove",
    );
    expect(authoredFormatVersions(sequencer, [])).toEqual({ performance: 41, recovery: 23 });
    delete sequencer.clipHistory;
    expect(
      authoredFormatVersions(sequencer, [], undefined, { entries: [{ before: { pads: { 0: payload } } }] })
        .performance,
    ).toBe(41);
  });
  it("distinguishes graph presence, routing, disabled, broken and dormant settings", () => {
    const { sequencer, instruments } = load();
    const state = (enabled = true, broken = false, available = true) =>
      singerCapability("score", sequencer, instruments, patches, { enabled, broken, available });
    expect(state()).toBe("dormant");
    instruments[0].patchId = "voice";
    expect(state(false)).toBe("disabled");
    expect(state(true, true)).toBe("broken");
    expect(state(true, false, false)).toBe("unavailable");
    expect(state()).toBe("ready");
    expect(scoreBinding("score", sequencer, [...instruments, ...instruments])).toBeUndefined();
    const bound = compileSequencerConfig(sequencer, instruments, "runtime", false, () => "limit");
    const ambiguous = attachClipSchedules(sequencer, bound, [...instruments, ...instruments]);
    expect(ambiguous.score_tracks![0].instrument_id).toBeUndefined();
    expect(ambiguous.score_tracks![0].pads[0].vocals).toEqual(pad.vocals);
    const restored = attachClipSchedules(sequencer, ambiguous, instruments);
    expect(restored.score_tracks![0].instrument_id).toBe("lead");
    const lane = {
      id: "score",
      source: "score" as const,
      instrumentId: "gone",
      cycleTicks: null,
      definitions: [],
      clips: [],
    };
    sequencer.clipArrangement = { version: 13, revision: 0, end: 20160, lanes: [lane] };
    expect(state()).toBe("unresolved");
    lane.instrumentId = "lead";
    expect(state()).toBe("ready");
    const graph = { nodes: [{ opcode: "singer" }], connections: [] };
    expect(toPatchListItem({ graph, performance_controllers: [] } as unknown as Patch).has_singer).toBe(true);
  });
  it("keeps words after deletion and remaps partial clipboard contents", () => {
    const p = load().sequencer.scoreTracks[0].pads[0];
    const cleared = retainLyrics({ ...p, notes: [] });
    expect(cleared.vocals?.words[0].syllables[0].noteIds).toEqual([]);
    expect(cleared.vocals?.expression).toEqual([]);
    expect(cleared.vocals?.silentNoteIds).toEqual([]);
    expect(() =>
      pasteScoreNotes(p, { notes: p.notes, vocals: { ...p.vocals!, language: "en" } }, 0, 20160),
    ).toThrow("singer_language_mismatch");
    const partial = retainLyrics({ ...p, notes: p.notes.slice(1) });
    expect(partial.vocals?.words[0].syllables[0].needsAttack).toBe(true);
    const result = pasteScoreNotes(p, { notes: [p.notes[1]], vocals: p.vocals }, 0, 20160);
    expect(result.vocals?.words[1].syllables[0]).toMatchObject({
      needsAttack: true,
      noteIds: [result.notes[3].id],
    });
    expect(result.vocals?.expression?.[1].noteId).toBe(result.notes[3].id);
    expect(p.vocals).toEqual(pad.vocals);
  });
  it("rejects broken references, unsupported versions, readiness and PCM", () => {
    for (const [key, value, code] of fixture.invalid)
      expect(() => readVocals({ ...pad.vocals, [String(key)]: value }, pad.notes)).toThrow(String(code));
    expect(() => readSinger({ ...fixture.config.instruments[0].singer, ready: true })).toThrow();
    expect(() => readTakes({ ...fixture.config.singerTakes, pcm: [] })).toThrow();
    expect(() => parseSequencerConfigSnapshot({ ...fixture.config, version: 40 }, patches, null)).toThrow();
  });
});

it("remaps a whole vocal pad without pointing back at the source", async () => {
  const {copyScorePad} = await import("./scoreActions");
  const {sequencer,instruments}=load();
  const track=sequencer.scoreTracks[0];
  const original=track.pads[0];
  const before=useAppStore.getState();
  try {
    useAppStore.setState({sequencer,sequencerInstruments:instruments});
    copyScorePad(track.id,0,1);
    const next=useAppStore.getState().sequencer.scoreTracks[0].pads[1];
    const ids=new Set(original.notes.map(n=>n.id));
    expect(next.notes.every(n=>!ids.has(n.id))).toBe(true);
    expect(next.vocals?.words[0].text).toBe(original.vocals?.words[0].text);
    expect(readVocals(next.vocals,next.notes).vocals).toEqual(next.vocals);
  } finally { useAppStore.setState(before,true); }
});

it("stages selected takes until the arrangement is applied and avoids playback revisions",async()=>{
  const {useArrangementEdits}=await import("../lib/clipArranger/editSession");
  const {rememberTakes}=await import("./singerTakes");
  const {arrangementPlayback, cancelArrangementEdits}=await import("./arrangementEdits");
  const initial=useAppStore.getState();
  const {sequencer}=load();
  const model=structuredClone(fixture.clip) as unknown as NonNullable<typeof sequencer.clipArrangement>;
  const selection=sequencer.singerTakes!.selections[0];
  try {
    useAppStore.setState({sequencer:{...sequencer,clipArrangement:model}});
    const revision=useAppStore.getState().sequencerEditRevision;
    useArrangementEdits.setState({session:{model,basis:model,past:[],future:[]}});
    rememberTakes([{...selection,inputKey:"e".repeat(64)}]);
    const preview = () => arrangementPlayback(useAppStore.getState().sequencer, {}, null, null).state.singerTakes;
    expect(preview()?.selections.length).toBe(2);
    expect(useArrangementEdits.getState().vocalDraft?.selections.length).toBe(2);
    expect(useAppStore.getState().sequencer.singerTakes?.selections.length).toBe(1);
    expect(useAppStore.getState().sequencerEditRevision).toBe(revision);
    cancelArrangementEdits();
    expect(useArrangementEdits.getState().vocalDraft).toBeUndefined();
    expect(preview()?.selections).toEqual([selection]);
    expect(useAppStore.getState().sequencer.singerTakes?.selections).toEqual([selection]);
  } finally {useArrangementEdits.setState({session:null,vocalDraft:undefined}); useAppStore.setState(initial,true);}
});

it("marks a newly prepared choir take as saveable without a musical edit", async () => {
  const { hasPerformanceChanges, performanceBaseline } = await import("./performanceChanges");
  const { rememberTakes } = await import("./singerTakes");
  const initial = useAppStore.getState();
  const { sequencer } = load();
  try {
    useAppStore.setState({ sequencer, currentPerformanceId: "ensemble" });
    useAppStore.setState({ savedPerformanceBaseline: performanceBaseline(useAppStore.getState()) });
    expect(hasPerformanceChanges(useAppStore.getState())).toBe(false);
    const revision = useAppStore.getState().sequencerEditRevision;
    rememberTakes([{ ...sequencer.singerTakes!.selections[0], inputKey: "e".repeat(64) }]);
    expect(hasPerformanceChanges(useAppStore.getState())).toBe(true);
    expect(useAppStore.getState().sequencerEditRevision).toBe(revision);
  } finally {
    useAppStore.setState(initial, true);
  }
});

it("checks the actual arranged Singer pattern before playback and names its pitch and beat", () => {
  const doc = structuredClone(fixture.config);
  const { sequencer, instruments } = parseSequencerConfigSnapshot(
    { ...doc, sequencer: { ...doc.sequencer, clipArrangement: structuredClone(fixture.clip) } }, patches, null);
  const def = sequencer.clipArrangement!.lanes[0].definitions[0];
  if (def.kind !== "pattern" || def.source !== "score") throw new Error("Expected a Score");
  const track = sequencer.scoreTracks[0];
  track.name = "Lead";
  const extra = { id: "unlinked", startTicks: 0, durationTicks: 100, velocity: 100, pitch: 56 };
  def.payload.notes = [extra];
  def.payload.vocals = { version: 1, language: "en", words: [] };
  const compile = (guiLanguage: "english" | "german" = "english") =>
    compileSequencerConfig(sequencer, instruments, "runtime", true, () => "limit", undefined, null, { patches, guiLanguage });
  instruments[0].patchId = "piano";
  expect(compile().score_tracks![0].pads[0].notes).toHaveLength(1);
  instruments[0].patchId = "voice";
  expect(() => compile()).toThrow("Lead · Verse · Lyrics · G♯3 · Bar 1, beat 1 · Assign a syllable or silence");
  expect(() => compile("german")).toThrow(/G♯3 · Takt 1, Schlag 1 · Silbe oder Pause zuweisen/);
  def.payload.vocals.silentNoteIds = ["unlinked"];
  def.payload.notes.push({ ...extra, id: "muted", velocity: 0 }, { ...extra, id: "hidden", startTicks: 999999 });
  expect(compile().score_tracks![0].pads[0].notes).toHaveLength(3);
});

function singerVariations() {
  const doc = structuredClone(fixture.config);
  const { sequencer, instruments } = parseSequencerConfigSnapshot(
    { ...doc, sequencer: { ...doc.sequencer, clipArrangement: structuredClone(fixture.clip) } }, patches, null);
  instruments[0].patchId = "voice";
  const lane = sequencer.clipArrangement!.lanes[0];
  const verse = lane.definitions[0];
  if (verse.kind !== "pattern" || verse.source !== "score") throw new Error("Expected a Score");
  const unused = { ...structuredClone(verse), id: "unused", name: "Variation 1" };
  unused.payload.notes.push({ id: "extra", pitch: 70, startTicks: 60480, durationTicks: 10080, velocity: 100 });
  lane.definitions.unshift(unused);
  const context = { patches, guiLanguage: "english" as const };
  return { sequencer, instruments, lane, unused, verse, context };
}

it("blocks a missing guide only when its vocal part is requested and allows explicit detachment", () => {
  const { sequencer, instruments, lane, context } = singerVariations();
  const singer = instruments[0].singer!;
  singer.harmony = {
    version: 1,
    method: "diatonic",
    voiceLeading: "smooth",
    reference: { trackId: "removed", kind: "sequencer", patternId: "bass", interpretation: "bass" },
    parts: [{ interval: 0, levelDb: 0 }, { interval: 2, levelDb: -3 }],
  };
  const compile = () =>
    compileSequencerConfig(sequencer, instruments, "runtime", true, () => "limit", undefined, null, context);
  expect(compile).toThrow("Reference missing");
  const clips = lane.clips;
  lane.clips = [];
  expect(compile().score_tracks![0].pads.every(p => !p.vocals)).toBe(true);
  lane.clips = clips;
  expect(compile).toThrow("Reference missing");
  delete singer.harmony.reference;
  expect(compile().score_tracks![0].pads[1].vocals).toBeDefined();
});

it("reports the selected empty guide by name and plays once it has a single late note", () => {
  const { sequencer, instruments, lane, verse, context } = singerVariations();
  const track = { ...sequencer.scoreTracks[0], id: "bass", midiChannel: 2, name: "Bass" };
  const payload = { ...verse.payload, notes: [] as typeof verse.payload.notes };
  delete payload.vocals;
  const empty = { ...verse, id: "empty", name: "#1", payload };
  const note = { id: "bass-note", pitch: 43, startTicks: 60480, durationTicks: 5040, velocity: 80 };
  const sparse = { ...verse, id: "sparse", name: "Sparse", payload: { ...payload, notes: [note] } };
  sequencer.scoreTracks.push(track);
  sequencer.clipArrangement!.lanes.push({
    ...lane, id: track.id, instrumentId: undefined, definitions: [empty, sparse], clips: [],
  });
  instruments[0].singer!.harmony = {
    version: 1, method: "diatonic",
    reference: { trackId: track.id, kind: "score", patternId: empty.id, interpretation: "bass" },
    parts: [{ interval: 0, levelDb: 0 }, { interval: 2, levelDb: -3 }],
  };
  const compile = () =>
    compileSequencerConfig(sequencer, instruments, "runtime", true, () => "limit", undefined, null, context);
  expect(compile).toThrow("Bass · #1 · Add a playable note");
  payload.notes.push(note);
  const guide = compile().score_tracks!.find(t => t.track_id === track.id)!;
  expect(guide.pads[0].pattern_id).toBe(empty.id);
  expect(guide.pads[0].notes[0].start_ticks).toBe(note.startTicks);
  payload.notes[0].velocity = 0;
  expect(compile).toThrow("Bass · #1 · Add a playable note");
});

it("skips an unplaced Singer variation without changing saved lyrics, slot numbers or export", () => {
  const { sequencer, instruments, lane, unused, verse, context } = singerVariations();
  const snapshot = structuredClone(lane);
  const compile = (mode: "runtime" | "export" = "runtime") =>
    compileSequencerConfig(sequencer, instruments, mode, true, () => "limit", undefined, null, context).score_tracks![0];
  const wire = compile();
  expect(wire.track_name).toBe(sequencer.scoreTracks[0].name);
  expect(wire.pads[1].pattern_name).toBe(verse.name);
  expect(compile("export").pads[0].pattern_name).toBe(unused.name);
  expect(wire.pads[0].vocals).toBeUndefined();
  expect(wire.pads[1].vocals).toEqual(verse.payload.vocals);
  expect(wire.clip_schedule!.clips[0].content[0].pad).toBe(1);
  expect(compile("export").pads[0].vocals).toEqual(unused.payload.vocals);
  expect(lane).toEqual(snapshot);

  lane.definitions.push({ kind: "group", id: "group", name: "Group", revision: 0,
    children: [{ id: "nested", definitionId: unused.id }] });
  expect(compile().pads[0].vocals).toBeUndefined();
  const clip = lane.clips[0];
  clip.children.push({ id: "second", definitionId: "group" });
  expect(compile().pads[0].vocals).toBeUndefined(); // Cropped out
  clip.offset = clip.length;
  expect(() => compile()).toThrow("Variation 1 · Lyrics · A♯4 · Bar 1, beat 4");
  clip.children[1] = { id: "second", definitionId: "group", muted: true };
  expect(compile().pads[0].vocals).toBeUndefined();
});

it("checks repeated Singer content only while a placement intersects the clip", () => {
  const { sequencer, instruments, lane, unused, context } = singerVariations();
  const clip = lane.clips[0];
  clip.children.push({ id: "second", definitionId: unused.id });
  clip.mode = "loop";
  clip.offset = 3 * clip.length;
  clip.placementCount = 1;
  const compile = () => compileSequencerConfig(sequencer, instruments, "runtime", true, () => "limit", undefined, null, context);
  expect(compile().score_tracks![0].pads[0].vocals).toBeUndefined();
  clip.placementCount = 2;
  expect(compile).toThrow("Variation 1 · Lyrics");
});

it("checks a temporary clip audition while the arranged original stays valid", () => {
  const { sequencer, instruments, lane, unused, context } = singerVariations();
  const clip = lane.clips[0];
  const draft = beginDraft(sequencer.clipArrangement!, {
    laneId: lane.id, clipId: clip.id, pass: 0, path: [clip.children[0].id],
  });
  draft.definition = { ...unused, id: draft.definition.id, name: "Edit" };
  const { state } = clipAuditionState(sequencer, draft);
  expect(() => compileSequencerConfig(state, instruments, "runtime", true, () => "limit", undefined, null, context))
    .toThrow("Edit · Lyrics · A♯4");
});

it("checks Singer lyrics on named Live launches, speaker previews and temporary audition pads", () => {
  const { sequencer, instruments, lane, unused, context } = singerVariations();
  const compile = (previews?: Parameters<typeof compileSequencerConfig>[5],
    pad?: Parameters<typeof compileSequencerConfig>[6], extra = {}) =>
    compileSequencerConfig(sequencer, instruments, "runtime", false, () => "limit", previews, pad, { ...context, ...extra });
  const pattern = { patternId: unused.id };
  const workspaces = new Map([[lane.id, { command: pattern }]]);
  expect(() => compile(undefined, null, { workspaces })).toThrow("Variation 1 · Lyrics");
  expect(() => compile(new Map([[lane.id, pattern]]))).toThrow("Variation 1 · Lyrics");
  expect(() => compile(undefined, { deviceId: lane.id, pattern: unused })).toThrow("A♯4 · Bar 1, beat 4");
  sequencer.scoreTracks[0].pads[0] = unused.payload;
  expect(() => compile(new Map([[lane.id, { padIndex: 0 }]]))).toThrow("A♯4 · Bar 1, beat 4");
  unused.payload.vocals!.silentNoteIds!.push("extra");
  expect(compile().score_tracks![0].pads[0].vocals).toBeUndefined();
  expect(compile(undefined, null, { workspaces }).score_tracks![0].pads[0].vocals).toEqual(unused.payload.vocals);
  for (const key of ["workspace_sequence", "workspace_pending_sequence"]) {
    const auditions = { [lane.id]: { active: true, queued: null, workspace_gesture: "live-launcher", [key]: [0] } };
    expect(compile(undefined, null, { auditions }).score_tracks![0].pads[0].vocals).toEqual(unused.payload.vocals);
  }
});

it("retains dedicated harmony, preset edits and a custom scale in dormant rack and recovery snapshots", () => {
  const { sequencer, instruments } = load();
  const singer = instruments[0].singer!;
  singer.harmony = {
    version: 1,
    method: "diatonic",
    scale: { root: "D", mode: "dorian" },
    voiceLeading: "adaptive",
    reference: { trackId: "unavailable", kind: "score", patternId: "verse", interpretation: "bass" },
    parts: [
      { interval: 0, levelDb: 0, voiceDigest: singer.voices[0].digest },
      { interval: -2, levelDb: -4.5 },
    ],
  };
  const expected = structuredClone(singer);
  for (const patchId of ["piano", "voice"]) {
    instruments[0].patchId = patchId;
    const snapshot = buildSequencerConfigSnapshot(sequencer, instruments);
    const restored = parseSequencerConfigSnapshot(JSON.parse(JSON.stringify(snapshot)), patches, null);
    expect(restored.instruments[0].singer).toEqual(expected);
    expect(normalizeSessionInstrumentAssignments(restored.instruments)[0].singer).toEqual(expected);
    const state = buildPersistedAppStateSnapshot({
      ...useAppStore.getState(), sequencer, sequencerInstruments: restored.instruments,
    });
    expect(normalizePersistedSequencerInstruments(state.sequencerInstruments, patches, null)[0].singer).toEqual(expected);
  }
});

it("tags selected Score definitions by ID across clip reordering and removes deleted guide data", async () => {
  const { guidePayload } = await import("../lib/singerReference");
  const { sequencer, instruments, lane, unused, verse } = singerVariations();
  const singer = instruments[0].singer!;
  const reference = {
    trackId: lane.id,
    kind: "score",
    patternId: verse.id,
    interpretation: "chords",
  } as const;
  // This second binding consumes the Score as notes, independent of the Score's own voice.
  const guideBinding = {
    ...instruments[0],
    id: "consumer",
    midiChannel: 15,
    singer: {
      ...singer,
      harmony: {
        version: 1 as const,
        method: "diatonic" as const,
        reference,
        parts: [
          { interval: 0, levelDb: 0 },
          { interval: 2, levelDb: -3 },
        ],
      },
    },
  };
  const all = [...instruments, guideBinding];
  const config = () => compileSequencerConfig(sequencer, all, "export", true, () => "limit").score_tracks![0];
  const payload = () => guidePayload(sequencer, all, guideBinding.id, reference);
  expect(config().pads[1].pattern_id).toBe(verse.id);
  expect(payload()?.reference_score?.pads[0].notes).toEqual(config().pads[1].notes);
  lane.definitions.reverse();
  expect(config().pads[0].pattern_id).toBe(verse.id);
  expect(config().pads[1].pattern_id).toBeUndefined();
  lane.definitions = [unused];
  lane.clips = [];
  expect(payload()).toBeNull();
  expect(config().pads[0].pattern_id).toBeUndefined();
});

it("promotes a unison member to a melody-only lineup without changing the rack draft",()=>{
  const {sequencer,instruments}=load();
  const source=sequencer.scoreTracks[0].pads[0];
  const rack=instruments[0].singer!;
  delete rack.harmony;
  const harmonyEdits={version:2,lineupId:"lead",edits:[{target:{kind:"member",partId:"part-0",memberId:"part-0-0"},noteId:"n0",overrides:[{segmentId:"whole",pitch:67}]}]};
  source.vocals=readVocals({...source.vocals,harmonyEdits},source.notes).vocals;
  const saved=buildSequencerConfigSnapshot(sequencer,instruments);
  expect(saved.version).toBe(43);
  expect(rack.harmony).toBeUndefined();
  expect(saved.instruments[0].singer?.harmony?.parts).toHaveLength(1);
  const reopened=parseSequencerConfigSnapshot(JSON.parse(JSON.stringify(saved)),patches,null);
  expect(reopened.sequencer.scoreTracks[0].pads[0].vocals?.harmonyEdits).toEqual(harmonyEdits);
  expect(buildPersistedAppStateSnapshot({...useAppStore.getState(),sequencer,sequencerInstruments:instruments}).version).toBe(25);
  expect(authoredFormatVersions(load().sequencer,[],undefined,[{before:{harmonyEdits}}])).toEqual({performance:43,recovery:25});
});
