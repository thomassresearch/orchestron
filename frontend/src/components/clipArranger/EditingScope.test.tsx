import { arrangementHistoryStep, saveArrangementEdits } from "../../store/arrangementEdits";
import { workingArrangement } from "../../lib/clipArranger/editSession";
import { transposePlans } from "../../lib/clipArranger/transposeModel";
import { offsetAt } from "../../lib/clipArranger/transposition";
import { applyStructure } from "../../lib/clipArranger/structure";
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAppStore } from '../../store/useAppStore';
import { useStructureDraft } from '../../lib/clipArranger/structureStore';
import { migrateClipArrangement } from '../../lib/clipArranger/migration';
import { resolveClip, QUARTER_TICKS as Q } from '../../lib/clipArranger/model';
import { clipHistoryStep, openClipEditor, renameClipPattern, saveClipDraftWithIntent, setClipEditIntent } from '../../store/clipActions';
import { ClipPerformance } from './ClipPerformance';
import { WorkspacePanels } from '../sequencer/WorkspacePanels';

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true); useStructureDraft.setState({ draft: null });
  const seq = structuredClone(useAppStore.getState().sequencer), track = seq.tracks[0];
  track.padLoopEnabled = true; track.padLoopPattern = { groups: [], superGroups: [], rootSequence: [{ type: 'pad', padIndex: 0 }] };
  seq.clipArrangement = migrateClipArrangement(seq).model!;
  const l = seq.clipArrangement.lanes[0]; l.cycleTicks = null; l.definitions[0].name = 'Phrase';
  l.clips = [{ ...l.clips[0], id: 'loop', name: 'Verse', mode: 'loop', length: 16 * Q }, { ...structuredClone(l.clips[0]), id: 'other', name: 'Chorus', start: 20 * Q, length: 4 * Q, mode: 'once', children: [{ id: 'other-use', definitionId: l.definitions[0].id }] }];
  seq.clipArrangement.end = 24 * Q; useAppStore.setState({ sequencer: seq });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; }; HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const model = () => useAppStore.getState().sequencer.clipArrangement!;
const patterns = () => screen.getAllByTitle('pattern: Phrase');
const editor = () => within(screen.getByRole('region', { name: 'Editing' }));
function show() {
  render(<ClipPerformance language="english" renderEditor={(_kind,id) => <button onClick={() => useAppStore.getState().setSequencerTrackStepNote(id, 0, 73)}>Change note</button>} />);
  fireEvent.click(screen.getByRole('button', { expanded: false, name: /▸/ }));
}

function showInspector() {
  const inspector = render(<aside />).container;
  render(<WorkspacePanels.Provider value={{
    slots: { inspector, editor: null, dialogs: null, editorCommand: null, launcher: null, mixControls: null },
    patternClose: { current: null }, laneControllers: () => null, getRememberedTarget: () => undefined,
    singlePane: false, editorHidden: true, revealEditor: vi.fn(), closeDock: vi.fn()
  }}><ClipPerformance language="english" renderEditor={() => null} /></WorkspacePanels.Provider>);
  return within(inspector);
}

it.each(["clip", "pattern"] as const)("cancels the Inspector %s name on Escape and saves one history entry on blur", kind => {
  const inspector = showInspector(), before = model();
  expect(inspector.queryByRole("button", { name: "Rename pattern" })).toBeNull();
  if (kind === "pattern") {
    fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
    fireEvent.click(patterns()[0]);
  }
  const pencil = () => inspector.getByRole("button", { name: `Rename ${kind}` });
  const input = () => inspector.getByRole("textbox", { name: kind === "clip" ? "Clip name" : "Pattern name" });
  fireEvent.click(pencil());
  expect(document.activeElement).toBe(input());
  fireEvent.change(input(), { target: { value: "Canceled" } });
  fireEvent.keyDown(input(), { key: "Escape" });
  expect(model()).toBe(before);
  expect(document.activeElement).toBe(pencil());
  fireEvent.click(pencil());
  fireEvent.change(input(), { target: { value: "   " } });
  fireEvent.blur(input());
  expect(model()).toBe(before);
  fireEvent.click(pencil());
  fireEvent.change(input(), { target: { value: "  Bridge  " } });
  expect(model()).toBe(before);
  fireEvent.blur(input());
  expect(pencil().textContent).toContain("Bridge");
  expect(model()).toBe(before);
  act(() => saveArrangementEdits());
  expect(model().lanes[0].clips[0].name).toBe(kind === "clip" ? "Bridge" : "Verse");
  expect(model().lanes[0].definitions[0].name).toBe(kind === "pattern" ? "Bridge" : "Phrase");
  expect(useAppStore.getState().clipEditingKey).toBeNull();
  act(() => clipHistoryStep(false));
  expect(model().lanes).toEqual(before.lanes);
});

it.each(["group", "supergroup"] as const)("renames a selected %s below the clip name across all linked uses", kind => {
  const lane = model().lanes[0], clip = lane.clips[0];
  lane.definitions.push({ id: "container", kind, name: "Intro", revision: 0, children: clip.children });
  clip.children = [{ id: "section", definitionId: "container" }];
  const before = structuredClone(model());
  const inspector = showInspector();
  fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
  fireEvent.click(screen.getAllByTitle(`${kind}: Intro`)[1]);
  const header = document.querySelector<HTMLButtonElement>('[data-arranger-clip="loop"] [data-clip-header]')!;
  fireEvent.click(header);
  expect(inspector.getByRole("button", { name: "Rename clip" })).toBeTruthy();
  expect(inspector.queryByRole("button", { name: `Rename ${kind}` })).toBeNull();
  expect(inspector.queryByRole("combobox", { name: /Move selection/ })).toBeNull();
  fireEvent.click(screen.getAllByTitle(`${kind}: Intro`)[1]);
  expect(inspector.getByRole("combobox", { name: /Move selection/ }).hasAttribute("disabled")).toBe(true);
  const pencil = () => inspector.getByRole("button", { name: `Rename ${kind}` });
  const label = kind === "group" ? "Group name" : "Supergroup name";
  expect(inspector.queryByRole("textbox", { name: label })).toBeNull();
  expect(inspector.getByRole("button", { name: "Rename clip" }).compareDocumentPosition(pencil()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const edit = () => {
    fireEvent.click(pencil());
    expect(inspector.queryByRole("dialog")).toBeNull();
    return inspector.getByRole("textbox", { name: label });
  };
  const canceled = edit();
  fireEvent.change(canceled, { target: { value: "Canceled" } });
  fireEvent.keyDown(canceled, { key: "Escape" });
  expect(document.activeElement).toBe(pencil());
  const input = edit();
  fireEvent.change(input, { target: { value: "  Refrain  " } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(pencil().textContent).toContain("Refrain");
  expect(model()).toEqual(before);
  act(() => saveArrangementEdits());
  expect(screen.getAllByTitle(`${kind}: Refrain`)).toHaveLength(4);
  expect(model().lanes[0].clips[0].name).toBe("Verse");
  expect(model().lanes[0].definitions[0].name).toBe("Phrase");
  act(() => clipHistoryStep(false));
  expect(model().lanes).toEqual(before.lanes);
});

it("keeps a group's pending child edits and the scope chosen in its open editor", () => {
  const lane = model().lanes[0], clip = lane.clips[0];
  lane.definitions.push({ id: "intro", kind: "group", name: "Intro", revision: 0, children: clip.children });
  clip.children = [{ id: "section", definitionId: "intro" }];
  const target = { laneId: lane.id, clipId: clip.id, path: ["section"], pass: 1 };
  const inspector = showInspector();
  fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
  fireEvent.click(screen.getAllByTitle("group: Intro")[1]);
  act(() => openClipEditor(target, "all"));
  const structure = useStructureDraft.getState().draft!;
  act(() => useStructureDraft.setState({ draft: {
    ...applyStructure(structure, { kind: "rest", target: { path: target.path, index: 1 }, ticks: Q }),
    editIntent: { scope: "local", explicit: true, variationName: "Intro variation" }
  } }));
  fireEvent.click(screen.getAllByTitle(/group: Intro/)[1]);
  fireEvent.click(inspector.getByRole("button", { name: "Rename group" }));
  const input = inspector.getByRole("textbox", { name: "Group name" });
  fireEvent.change(input, { target: { value: "Fill" } });
  fireEvent.blur(input);
  expect(inspector.getByRole("button", { name: "Rename group" }).textContent).toContain("Fill");
  act(() => saveArrangementEdits());
  const definitions = model().lanes[0].definitions;
  expect(definitions.find(d => d.name === "Fill")).toMatchObject({ kind: "group", children: [expect.anything(), { id: expect.any(String), restTicks: Q }] });
  expect(definitions.find(d => d.id === "intro")).toEqual(lane.definitions.find(d => d.id === "intro"));
});

it("names a newly created group before saving the arrangement", () => {
  const before = model(), inspector = showInspector();
  fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
  fireEvent.click(patterns()[1]);
  fireEvent.click(patterns()[2], { shiftKey: true });
  expect(inspector.queryByRole("textbox", { name: "Group name" })).toBeNull();
  fireEvent.click(inspector.getByRole("button", { name: "Group" }));
  fireEvent.click(inspector.getByRole("button", { name: "Rename group" }));
  const input = inspector.getByRole("textbox", { name: "Group name" });
  fireEvent.change(input, { target: { value: "Middle eight" } });
  fireEvent.blur(input);
  expect(inspector.getByRole("button", { name: "Rename group" }).textContent).toContain("Middle eight");
  expect(model()).toBe(before);
  act(() => saveArrangementEdits());
  expect(model().lanes[0].definitions.find(d => d.kind === "group")?.name).toBe("Middle eight");
  act(() => clipHistoryStep(false));
  expect(model().lanes).toEqual(before.lanes);
});

it("distinguishes an inherited pattern title from an explicitly numbered clip name", () => {
  const lane = model().lanes[0];
  lane.clips[0].name = "#1";
  const inspector = showInspector(), pencil = () => inspector.getByRole("button", { name: "Rename clip" });
  expect(pencil().textContent).toContain("Phrase");
  fireEvent.click(pencil());
  const input = inspector.getByRole("textbox", { name: "Clip name" });
  fireEvent.change(input, { target: { value: "#2" } });
  fireEvent.blur(input);
  expect(pencil().textContent).toContain("#2");
  expect(model().lanes[0].definitions[0].name).toBe("Phrase");
  act(() => arrangementHistoryStep(false));
  expect(pencil().textContent).toContain("Phrase");
});

it("renames a repeated pattern directly across loops and clips without detaching it", () => {
  const inspector = showInspector(), before = structuredClone(model().lanes[0]);
  fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
  fireEvent.click(patterns()[1]);
  fireEvent.click(inspector.getByRole("button", { name: "Rename pattern" }));
  expect(inspector.queryByRole("dialog")).toBeNull();
  const input = inspector.getByRole("textbox", { name: "Pattern name" });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "Backbeat" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getAllByTitle("pattern: Backbeat")).toHaveLength(5);
  act(() => saveArrangementEdits());
  const lane = model().lanes[0];
  expect(lane.clips).toEqual(before.clips);
  expect(lane.definitions.map(d => d.id)).toEqual(before.definitions.map(d => d.id));
  expect(lane.definitions[0].name).toBe("Backbeat");
  expect(useAppStore.getState().clipEditingKey).toBeNull();
});

it("renames an explicitly chosen variation without losing its pending notes", () => {
  const inspector = showInspector();
  fireEvent.click(screen.getByRole("button", { expanded: false, name: /▸/ }));
  fireEvent.click(patterns()[1]);
  const lane = model().lanes[0], clip = lane.clips[0];
  const target = { laneId: lane.id, clipId: clip.id, pass: 1, path: [clip.children[0].id] };
  act(() => {
    openClipEditor(target, "local");
    useAppStore.getState().setSequencerTrackStepNote(lane.id, 0, 79);
  });
  fireEvent.click(inspector.getByRole("button", { name: "Rename pattern" }));
  const input = inspector.getByRole("textbox", { name: "Pattern name" });
  fireEvent.change(input, { target: { value: "Turnaround" } });
  fireEvent.blur(input);
  const saved = workingArrangement(useAppStore.getState().sequencer)!.lanes[0], variation = saved.definitions.find(d => d.name === "Turnaround");
  expect(saved.clips.find(c => c.start === 4 * Q)?.children[0]).toMatchObject({ definitionId: variation?.id });
  expect(variation?.kind === "pattern" && variation.source === "sequencer" && variation.payload.steps[0].note).not.toBe(79);
  expect(saved.definitions[0].name).toBe("Phrase");
  expect(inspector.getByRole("button", { name: "Rename pattern" }).textContent).toContain("Turnaround");
  act(() => saveArrangementEdits());
  const edited = model().lanes[0].definitions.find(d => d.id === variation?.id);
  expect(edited?.kind === "pattern" && edited.source === "sequencer" && edited.payload.steps[0].note).toBe(79);
  expect(model().lanes[0].definitions).toHaveLength(saved.definitions.length);
});
it('separates relationship highlighting from selection and shows repetition indicators', () => {
  show(); fireEvent.click(patterns()[1]);
  expect(document.querySelectorAll('[data-linked-highlight=true]')).toHaveLength(4);
  expect(document.querySelectorAll('[data-structure-node][style*="outline: 2px"]')).toHaveLength(1);
  expect(document.querySelectorAll('[data-loop-repetition=true]')).toHaveLength(3);
  expect(screen.getByText(/5 arranged occurrences · 2 clips/)).toBeTruthy();
  fireEvent.click(patterns()[2], { shiftKey: true });
  expect(document.querySelectorAll('[data-linked-highlight=true]')).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Create variation here' }).hasAttribute('disabled')).toBe(true);
});
it('opens the original loop pass directly and saves its edit to the linked definition', async () => {
  show();
  fireEvent.doubleClick(patterns()[0]);
  fireEvent.click(editor().getByRole('button', { name: 'Change note' }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  const lane = model().lanes[0], phrase = lane.definitions[0];
  expect(phrase.kind === 'pattern' && phrase.source === 'sequencer' && phrase.payload.steps[0].note).toBe(73);
  expect(lane.clips.map(c => c.id)).toEqual(['loop', 'other']);
  expect(lane.definitions.filter(d => d.name.startsWith('Phrase'))).toEqual([phrase]);
});
it('returns to editing the shared pattern after canceling a variation', async () => {
  show();
  fireEvent.doubleClick(patterns()[1]);
  fireEvent.click(editor().getByRole('button', { name: 'Shared content (5)' }));
  fireEvent.click(editor().getByRole('button', { name: 'Create variation here' }));
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
  expect(patterns()).toHaveLength(5);
  fireEvent.doubleClick(patterns()[1]);
  expect(editor().getByRole('button', { name: 'Shared content (5)', expanded: false })).toBeTruthy();
  expect(editor().queryByRole('button', { name: 'Create variation here' })).toBeNull();
  expect(editor().getByRole('button', { name: 'Change note' })).toBeTruthy();
});
it.each(['doubleClick','keyboard'] as const)('opens shared content directly through %s', method => {
  show(); const before = model();
  if (method === 'doubleClick') fireEvent.doubleClick(patterns()[1]); else fireEvent.keyDown(patterns()[1], { key: 'Enter' });
  expect(editor().getByRole('button', { name: 'Change note' })).toBeTruthy();
  fireEvent.click(editor().getByRole('button', { name: 'Shared content (5)' }));
  fireEvent.click(editor().getByRole('button', { name: 'Create variation here' }));
  expect(editor().getByRole('button', { name: 'Change note' })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Apply" }).hasAttribute('disabled')).toBe(false);
  expect(model()).toBe(before);
});
it.each(['local','all'] as const)('saves the established %s scope without another dialog and undoes atomically', async scope => {
  show(); const before = structuredClone(model()); fireEvent.doubleClick(patterns()[1]);
  fireEvent.click(editor().getByRole('button', { name: 'Shared content (5)' }));
  fireEvent.click(editor().getByRole('button', { name: scope === 'local' ? 'Create variation here' : 'Edit linked pattern (5)' }));
  fireEvent.click(editor().getByRole('button', { name: 'Change note' }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(model().lanes[0].clips).toHaveLength(scope === 'local' ? 4 : 2);
  expect(model().lanes[0].definitions.length).toBe(before.lanes[0].definitions.length + (scope === 'local' ? 1 : 0));
  if (scope === 'local') expect(model().lanes[0].definitions[model().lanes[0].definitions.length-1]?.name).toBe('Phrase variation 1');
  expect(JSON.stringify(useAppStore.getState().buildSequencerConfigSnapshot())).not.toContain('editIntent');
  act(() => clipHistoryStep(false)); expect(model().lanes).toEqual(before.lanes);
});
it('keeps note edits and scope when continuing from Close, and does not apply a variation name to shared content', () => {
  show(); fireEvent.doubleClick(patterns()[1]); fireEvent.click(editor().getByRole('button', { name: 'Shared content (5)' }));
  fireEvent.click(editor().getByRole('button', { name: 'Create variation here' }));
  fireEvent.change(editor().getByRole('textbox', { name: 'Variation name' }), { target: { value: 'Fill' } });
  fireEvent.click(editor().getByRole('button', { name: 'Change note' }));
  fireEvent.click(editor().getByRole('button', { name: 'Close editor' }));
  fireEvent.doubleClick(screen.getByTitle('pattern: Fill'));
  expect((editor().getByRole('textbox', { name: 'Variation name' }) as HTMLInputElement).value).toBe('Fill');
  fireEvent.click(editor().getByRole('button', { name: 'Editing this occurrence only' })); fireEvent.click(editor().getByRole('button', { name: 'Edit linked pattern (5)' }));
  act(() => saveClipDraftWithIntent()); expect(model().lanes[0].definitions[0].name).toBe('Phrase');
  const d=model().lanes[0].definitions[0]; expect(d.kind==='pattern'&&d.source==='sequencer'&&d.payload.steps[0].note).toBe(73);
});
it('restores the same dirty draft when a second editor command constructs the occurrence in a different field order', () => {
  const lane = model().lanes[0], clip = lane.clips[0], path = [clip.children[0].id];
  openClipEditor({ laneId: lane.id, clipId: clip.id, pass: 1, path }, 'local');
  const key = useAppStore.getState().clipEditingKey!;
  useAppStore.getState().setSequencerTrackStepNote(lane.id, 0, 73);
  const changed = useAppStore.getState().clipDrafts[key];
  openClipEditor({ laneId: lane.id, clipId: clip.id, path, pass: 1 });
  const reopened = useAppStore.getState();
  expect(Object.keys(reopened.clipDrafts)).toEqual([key]);
  expect(reopened.clipEditingKey).toBe(key);
  expect(reopened.clipDrafts[key].definition).toBe(changed.definition);
  expect(reopened.clipDrafts[key].editIntent?.scope).toBe('local');
});
it.each(["pattern", "group", "supergroup"] as const)("saves an identical %s variation on just one generated repeat and restores its link on Undo", async kind => {
  const original = model(), lane = original.lanes[0], clip = lane.clips[0], phrase = lane.definitions[0];
  original.version = 6;
  clip.mode = "once";
  const source = kind === "pattern" ? phrase : {
    id: "container", kind, name: "Section", revision: 0, children: clip.children
  };
  if (source !== phrase) lane.definitions.push(source);
  clip.children = [{ id: "intro-rest", restTicks: Q }, { id: "tail", definitionId: source.id, mode: "loop" }];
  const zero = { diatonicSteps: 0, chromaticSemitones: 0 };
  clip.transposePlacements = [{ path: ["tail"], plan: { base: zero, repetitions: [] },
    loopPlan: { base: zero, repetitions: [{ index: 1, offset: { ...zero, chromaticSemitones: 3 } }] } }];
  const before = structuredClone(original);
  show();
  const repeated = screen.getAllByTitle(`${kind}: ${source.name}`)[1];
  fireEvent.click(repeated);
  fireEvent.contextMenu(repeated);
  fireEvent.click(screen.getByRole("menuitem", { name: "Create variation here" }));
  const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });
  expect(button("Apply").disabled).toBe(false);
  expect(button("Apply").closest("[data-pending=true]")).toBeTruthy();
  expect(model()).toEqual(before);
  fireEvent.click(button("Undo"));
  expect(button("Apply").disabled).toBe(true);
  fireEvent.click(button("Redo"));
  await act(async () => fireEvent.click(button("Apply")));
  expect(button("Apply").disabled).toBe(true);
  const saved = model().lanes[0];
  const variation = saved.definitions.find(d => d.name === `${source.name} variation 1`)!;
  expect(variation.id).not.toBe(source.id);
  if ("payload" in source) expect(variation).toMatchObject({ payload: source.payload });
  else expect(variation).toMatchObject({ children: source.children.map(child => ({
    ...child, id: expect.any(String)
  })) });
  expect(saved.clips.map(c => [c.start / Q, c.length / Q])).toEqual([[0,16],[20,4]]);
  expect(saved.clips[0].children.slice(1).map(item => 'definitionId' in item && item.definitionId))
    .toEqual([source.id,variation.id,source.id,source.id]);
  const rendered = (l: typeof lane) => l.clips.flatMap(c => resolveClip(l, c, c.start, c.start + c.length).map(s => [
    s.start, s.length, s.sourceOffset,
    s.definition && transposePlans(l, c, s.path, s.loopIteration).reduce((n, plan) => n + offsetAt(plan, 0).chromaticSemitones, 0)
  ]));
  expect(rendered(saved)).toEqual(rendered(before.lanes[0]));
  expect(saved.clips[1]).toEqual(before.lanes[0].clips[1]);
  fireEvent.click(button("Undo"));
  expect(model().lanes).toEqual(before.lanes);
  fireEvent.click(button("Redo"));
  expect(model().lanes[0]).toEqual(saved);
});

it("keeps the original pass linked when opening it after staging a group variation", async () => {
  const lane = model().lanes[0], clip = lane.clips[0];
  lane.definitions.push({ id: "group", name: "Intro", kind: "group", revision: 0, children: clip.children });
  clip.children = [{ id: "section", definitionId: "group" }];
  const before = structuredClone(model());
  show();
  const groups = () => screen.getAllByTitle("group: Intro");
  fireEvent.doubleClick(groups()[1]);
  fireEvent.click(editor().getByRole("button", { name: "Create variation here" }));
  fireEvent.doubleClick(groups()[0]);
  const state = useAppStore.getState();
  expect(state.clipDrafts[state.clipEditingKey!].definition.id).toBe("group");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  const saved = model().lanes[0];
  const variation = saved.definitions.find(d => d.name === "Intro variation 1")!;
  expect(saved.clips.slice(0, 3).map(c => c.children[0])).toMatchObject([
    { definitionId: "group" }, { definitionId: variation.id }, { definitionId: "group" }
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(model().lanes).toEqual(before.lanes);
});

it("creates a variation from the toolbar without editing a whole-clip loop pass", async () => {
  show();
  const before = model().lanes;
  fireEvent.click(patterns()[1]);
  fireEvent.click(screen.getByRole("button", { name: "Create variation here" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  const lane = model().lanes[0], variation = lane.definitions.find(d => d.name === "Phrase variation 1")!;
  expect(lane.clips.find(c => c.start === 4 * Q)?.children[0]).toMatchObject({definitionId: variation.id});
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(model().lanes).toEqual(before);
});
it('updates independent content in place and rejects stale inferred scope', () => {
  const l=model().lanes[0]; l.clips=[{...l.clips[0],mode:'once',length:4*Q}];
  const target={laneId:l.id,clipId:l.clips[0].id,pass:0,path:[l.clips[0].children[0].id]};
  openClipEditor(target);const before=model();saveClipDraftWithIntent();expect(model()).toBe(before);
  useAppStore.getState().setSequencerTrackStepNote(l.id,0,73);
  l.clips.push({...l.clips[0],id:'linked',start:8*Q,children:[{id:'linked-use',definitionId:l.definitions[0].id}]});
  expect(()=>saveClipDraftWithIntent()).toThrow('Choose');
  setClipEditIntent('all');saveClipDraftWithIntent();expect(model().lanes[0].definitions).toHaveLength(l.definitions.length);
});
it('holds the first structural action, cancels without changing selection, and reuses its chosen scope', () => {
  const l=model().lanes[0],p=l.definitions[0]; l.definitions.push({id:'g',name:'Group',kind:'group',revision:0,children:[{id:'child1',definitionId:p.id},{id:'child2',definitionId:p.id}]});
  l.clips.forEach((c,i)=>{c.children=[{id:`group${i}`,definitionId:'g'}];}); show(); fireEvent.click(patterns()[0]);
  const before=model();fireEvent.click(screen.getByRole('button',{name:'Remove selected'}));
  expect(useStructureDraft.getState().draft).toBeNull(); const dialog=screen.getByRole('dialog',{name:'Choose editing scope'});
  fireEvent(dialog,new Event('cancel',{bubbles:true,cancelable:true}));expect(model()).toBe(before);
  expect(document.querySelectorAll('[data-structure-node][style*="outline: 2px"]')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button',{name:'Remove selected'}));fireEvent.click(within(screen.getByRole('dialog',{name:'Choose editing scope'})).getByRole('button',{name:'Only this occurrence'}));
  expect(useStructureDraft.getState().draft?.cursor).toBe(1);expect(useStructureDraft.getState().draft?.editIntent).toMatchObject({scope:'local',explicit:true});
  fireEvent.click(patterns()[0]);fireEvent.click(screen.getByRole('button',{name:'Remove selected'}));
  expect(screen.queryByRole('dialog',{name:'Choose editing scope'})).toBeNull();expect(useStructureDraft.getState().draft?.cursor).toBe(2);
});
it('holds an incompatible later command until the whole draft is explicitly switched to local scope',()=>{
  const l=model().lanes[0],p=l.definitions[0];l.definitions.push({id:'g',name:'Group',kind:'group',revision:0,children:[{id:'child',definitionId:p.id}]});
  l.clips.forEach((c,i)=>{c.children=[{id:`group${i}`,definitionId:'g'}];});show();
  fireEvent.doubleClick(screen.getAllByTitle('group: Group')[0]);
  expect(editor().getByText('Editing shared content')).toBeTruthy();
  fireEvent.blur(editor().getByRole('textbox',{name:'Name'}),{target:{value:'Renamed'}});
  fireEvent.click(editor().getByRole('button',{name:'Close editor'}));
  fireEvent.click(screen.getAllByTitle('group: Renamed')[0]);const previous=useStructureDraft.getState().draft;
  fireEvent.click(screen.getByRole('button',{name:'Remove selected'}));
  let dialog=within(screen.getByRole('dialog',{name:'Choose editing scope'}));
  expect(dialog.getByText(/Change the whole draft to local scope/)).toBeTruthy();
  fireEvent.click(dialog.getByRole('button',{name:'Cancel'}));expect(useStructureDraft.getState().draft).toBe(previous);
  fireEvent.click(screen.getByRole('button',{name:'Remove selected'}));dialog=within(screen.getByRole('dialog',{name:'Choose editing scope'}));
  fireEvent.click(dialog.getByRole('button',{name:'Only this occurrence'}));
  expect(useStructureDraft.getState().draft?.cursor).toBe(2);expect(useStructureDraft.getState().draft?.editIntent?.scope).toBe('local');
  fireEvent.click(screen.getByRole('button',{name:'Undo'}));
  expect(useStructureDraft.getState().draft?.editIntent?.scope).toBe('all');
});

it("saves a linked name-only edit and restores its previous name through Undo", () => {
  const lane = model().lanes[0], clip = lane.clips[0];
  const target = { laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 };
  openClipEditor(target, "all");
  renameClipPattern("Chorus");
  saveClipDraftWithIntent();
  expect(model().lanes[0].definitions.find(d => d.id === lane.definitions[0].id)?.name).toBe("Chorus");
  expect(model().lanes[0].clips).toEqual(lane.clips);
  clipHistoryStep(false);
  expect(model().lanes[0].definitions).toEqual(lane.definitions);
});

it("renames a later occurrence from its menu using the chosen local scope", async () => {
  show();
  const lane = model().lanes[0], trackName = useAppStore.getState().sequencer.tracks[0].name;
  fireEvent.click(patterns()[2]);
  fireEvent.contextMenu(patterns()[2]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Rename pattern" }));
  fireEvent.click(editor().getByRole('button', { name: 'Shared content (5)' }));
  fireEvent.click(editor().getByRole("button", { name: "Create variation here" }));
  const input = editor().getByRole("textbox", { name: "Variation name" });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "Bridge" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Apply" })));
  const saved = model().lanes[0];
  expect(saved.clips.find(c => c.start === 8 * Q)?.children[0]).toMatchObject({
    definitionId: saved.definitions.find(d => d.name === "Bridge")?.id
  });
  expect(saved.definitions.find(d => d.id === lane.definitions[0].id)?.name).toBe("Phrase");
  expect(useAppStore.getState().sequencer.tracks[0].name).toBe(trackName);
});

it("cancels all pending occurrence edits", async () => {
  const lane = model().lanes[0], clip = lane.clips[0];
  const target = { laneId: lane.id, clipId: clip.id, path: [clip.children[0].id], pass: 0 };
  const original = model();
  openClipEditor(target, "all");
  renameClipPattern("Unfinished linked name");
  openClipEditor({ ...target, pass: 1 }, "local");
  renameClipPattern("Unfinished variation");
  useAppStore.getState().setSequencerTrackStepNote(lane.id, 0, 79);
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
  const state = useAppStore.getState();
  expect(state.clipEditingKey).toBeNull();
  expect(state.clipDrafts).toEqual({});
  expect(model()).toBe(original);
});

it("resolves an overlapping linked edit before opening another occurrence", async () => {
  show();
  fireEvent.doubleClick(patterns()[1]);
  fireEvent.click(editor().getByRole('button', { name: 'Shared content (5)' }));
  fireEvent.click(editor().getByRole('button', { name: 'Create variation here' }));
  fireEvent.click(editor().getByRole('button', { name: 'Change note' }));
  const original = model();
  fireEvent.doubleClick(patterns()[0]);
  expect(model()).toBe(original);
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => saveArrangementEdits());
  const state = useAppStore.getState();
  const target = state.clipDrafts[state.clipEditingKey!].target;
  const reopened = model().lanes[0].clips.find(c => c.id === target.clipId)!;
  expect(reopened.start).toBe(0);
  expect(state.clipDrafts[state.clipEditingKey!].editIntent?.scope).toBe('all');
  expect(model().lanes[0].clips.some(c => c.mode === 'once' && c.start === 4 * Q)).toBe(true);
});

it("keeps nested patterns editable when switching scope and dismisses choices with Escape", () => {
  const lane = model().lanes[0], clip = lane.clips[0];
  clip.mode = "once";
  clip.length = 8 * Q;
  lane.definitions.push(
    { id: "a", name: "A", kind: "group", revision: 0, children: clip.children },
    { id: "i", name: "I", kind: "supergroup", revision: 0, children: [
      { id: "first", definitionId: "a" }, { id: "second", definitionId: "a" },
    ] },
  );
  clip.children = [{ id: "intro", definitionId: "i" }];
  show();
  fireEvent.doubleClick(patterns()[0]);
  const shared = editor().getByRole("button", { name: "Shared content (3)", expanded: false });
  expect(editor().queryByText("Editing shared content")).toBeNull();
  expect(editor().queryByRole("button", { name: "Create variation here" })).toBeNull();
  fireEvent.click(shared);
  const variation = editor().getByRole("button", { name: "Create variation here" });
  fireEvent.keyDown(variation, { key: "Escape" });
  expect(document.activeElement).toBe(shared);
  expect(shared.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(shared);
  fireEvent.click(editor().getByRole("button", { name: "Create variation here" }));
  fireEvent.click(editor().getByRole("button", { name: "Change note" }));
  fireEvent.click(editor().getByRole("button", { name: "Editing this occurrence only", expanded: false }));
  fireEvent.click(editor().getByRole("button", { name: "Edit linked pattern (3)" }));
  expect(shared.getAttribute("aria-expanded")).toBe("false");
  const state = useAppStore.getState(), draft = state.clipDrafts[state.clipEditingKey!];
  expect(draft.definition).toMatchObject({ kind: "pattern", payload: { steps: expect.arrayContaining([expect.objectContaining({ note: 73 })]) } });
  expect(draft.editIntent?.scope).toBe("all");
});
