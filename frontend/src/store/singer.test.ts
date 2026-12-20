import { describe, it, expect } from "vitest";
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
import { attachClipSchedules } from "../lib/clipArranger/runtime";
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
