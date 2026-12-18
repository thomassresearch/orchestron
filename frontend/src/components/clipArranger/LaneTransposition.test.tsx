import { arrangementHistoryStep } from "../../store/arrangementEdits";
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import fixture from '../../../../backend/tests/fixtures/clip_transposition/performance.json';
import { defaultSequencerState } from '../../store/appStoreModel';
import { useAppStore } from '../../store/useAppStore';
import { useStructureDraft } from '../../lib/clipArranger/structureStore';
import { openClipEditor, updateClipDraft } from '../../store/clipActions';
import { contentLength, resolveContent, type ClipArrangement, type OccurrenceTarget } from '../../lib/clipArranger/model';
import { runtimeSchedule } from '../../lib/clipArranger/runtime';
import { addOffsets, offsetAt } from '../../lib/clipArranger/transposition';
import { ClipPerformance } from './ClipPerformance';

const target=(path=['as','sg','gp'],pass=1,clipId='a'):OccurrenceTarget=>({laneId:'transpose-score',clipId,path,pass});
function badge(t:OccurrenceTarget) {
 return Array.from(document.querySelectorAll<HTMLButtonElement>('[data-transpose-target]')).find(b=>b.dataset.transposeTarget===JSON.stringify(t))!;
}
function panel(){return within(screen.getByRole('dialog',{name:'Transpose in arranger'}));}
beforeEach(()=>{
 useAppStore.setState(useAppStore.getInitialState(),true);useStructureDraft.setState({draft:null});
 const sequencer=defaultSequencerState();sequencer.clipArrangement=structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
 sequencer.scoreTracks=structuredClone(fixture.sequencer.scoreTracks) as unknown as typeof sequencer.scoreTracks;
 useAppStore.setState({sequencer});
 vi.stubGlobal('ResizeObserver',class {observe(){}disconnect(){}});
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};HTMLDialogElement.prototype.close=function(){this.open=false;};
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
function show(expand=true){render(<ClipPerformance language="english" renderEditor={()=> <p>Musical editor</p>}/>);if(expand)fireEvent.click(screen.getByRole('button',{name:'▸ Long Score'}));}

it('shows local group offsets and root-relative pattern totals and opens directly without editing music',()=>{
 show();
 expect(badge(target(['as'])).getAttribute('aria-label')).toContain('This level: +1 Diatonic step');
 expect(badge(target(['as','sg'])).getAttribute('aria-label')).toContain('This level: +12 Semitones');
 const b=badge(target());expect(b.getAttribute('aria-label')).toContain('+3 Diatonic steps · +24 Semitones');expect(b.dataset.transposeActive).toBe('true');
 expect(b.textContent).toContain('Σ+17');
 const state=useAppStore.getState();fireEvent.pointerDown(b,{button:0});fireEvent.click(b);
 expect(panel().getByRole('spinbutton',{name:'Diatonic steps'})).toHaveProperty('value','2');
 expect(useAppStore.getState().clipEditingKey).toBeNull();expect(screen.queryByText('Musical editor')).toBeNull();
 expect(useAppStore.getState().sequencer).toBe(state.sequencer);expect(useAppStore.getState().sequencerEditRevision).toBe(state.sequencerEditRevision);expect(useStructureDraft.getState().draft).toBeNull();
});

it.each([true, false])('keeps both children at pitch through two Ungroups and Create Variation (fixed group: %s)', async fixedGroup => {
  const sequencer = useAppStore.getState().sequencer;
  const model = sequencer.clipArrangement!;
  model.version = 4;
  const lane = model.lanes[0], clip = lane.clips[0];
  const pattern = lane.definitions.find(d => d.kind === 'pattern')!;
  // Leave enough room on each header to exercise the visible badge numbers too.
  pattern.payload.lengthBeats = 4;
  const passLength = contentLength(lane, clip.children);
  clip.length = 3 * passLength;
  lane.clips[1].start = clip.length;
  model.end = clip.length + lane.clips[1].length;
  const neighbor = structuredClone(lane.clips[1]);
  const [group, supergroup] = lane.definitions.filter(d => d.kind !== 'pattern');
  if (fixedGroup) Object.assign(supergroup.children[0], {repeatIndex: 0});
  Object.assign(group.children[0], {repeatIndex: 0});
  Object.assign(group.children[1], {repeatIndex: 2});
  const onSecondPass = (semitones: number) => ({
    base: {diatonicSteps: 0, chromaticSemitones: 0},
    repetitions: [{index: 1, offset: {diatonicSteps: 0, chromaticSemitones: semitones}}]
  });
  lane.transposeProfiles!.find(p => p.id === supergroup.transposeProfileId)!.plan = onSecondPass(5);
  lane.transposeProfiles!.find(p => p.id === group.transposeProfileId)!.plan = {
    base: {diatonicSteps: 0, chromaticSemitones: 0},
    repetitions: [{index: fixedGroup ? 0 : 1, offset: {diatonicSteps: 1, chromaticSemitones: 0}}]
  };
  clip.children[0] = {id: 'as', definitionId: supergroup.id, transpose: onSecondPass(-1)};
  clip.transposePlacements = [{path: ['as'], plan: onSecondPass(-2)}];
  show();

  const savedLane = () => useAppStore.getState().sequencer.clipArrangement!.lanes[0];
  const selectedClip = () => savedLane().clips.find(c => c.id === clip.id)!;
  const pathAt = (leaf: number) => resolveContent(savedLane(), selectedClip().children)[leaf].path;
  const contentMenu = (path: string[], pass: number) => {
    const item = badge(target(path, pass)).closest('[data-structure-node]')!;
    const name = item.querySelector('[data-structure-key]')!;
    fireEvent.click(name);
    fireEvent.contextMenu(name);
    return within(screen.getByRole('menu'));
  };
  const save = () => act(async () => { fireEvent.click(screen.getByRole('button', {name: 'Apply'})); });
  const checkPitches = (pass: number) => {
    const current = selectedClip();
    const schedule = runtimeSchedule(useAppStore.getState().sequencer, savedLane());
    const window = schedule.clips.find(c => c.id === current.id)!;
    const index = (window.repeat_index_base ?? 0) + pass;
    const expectedSteps = [1, 6];
    expect(window.content.map(span => addOffsets(span.transpose_refs!.map(ref => offsetAt(schedule.transpose_plans![ref], index)))))
      .toEqual(expectedSteps.map(diatonicSteps => ({diatonicSteps, chromaticSemitones: 2})));
    for (const i of expectedSteps.keys()) {
      const button = badge(target(pathAt(i), pass));
      const effective = i === 0 ? '+2 Diatonic steps' : '+13 Semitones';
      expect(button.dataset.transposeActive).toBe('true');
      expect(button.textContent).toContain(i === 0 ? '+2' : '+13');
      expect(button.getAttribute('aria-label')).toContain(effective);
      fireEvent.click(button);
      expect(panel().getAllByText(effective).length).toBeGreaterThan(0);
      fireEvent.click(panel().getByRole('button', {name: 'Close'}));
    }
  };

  checkPitches(1);
  for (const pass of [1, 0]) {
    fireEvent.click(contentMenu([selectedClip().children[0].id], pass).getByRole('menuitem', {name: 'Ungroup'}));
    await save();
    expect(selectedClip()).toMatchObject({start: passLength, length: passLength, mode: 'once', repeatIndexBase: 1});
    expect(savedLane().clips.find(c => c.id === neighbor.id)).toEqual(neighbor);
    checkPitches(0);
  }
  fireEvent.click(contentMenu(pathAt(0), 0).getByRole('menuitem', {name: 'Create variation here'}));
  act(() => {
    const state = useAppStore.getState(), draft = state.clipDrafts[state.clipEditingKey!];
    updateClipDraft({...draft.definition, name: 'Bass variation'});
  });
  await save();
  expect(resolveContent(savedLane(), selectedClip().children)[0].definition!.id).not.toBe('p');
  checkPitches(0);
});
it('saves the chosen level locally, preserves linked clips and supports one undo/redo',async()=>{
 show();const before=structuredClone(useAppStore.getState().sequencer.clipArrangement);
 fireEvent.click(badge(target()));fireEvent.change(panel().getByRole('spinbutton'),{target:{value:'5'}});
 fireEvent.click(panel().getByRole('button',{name:'Close'}));
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Apply'})));
 expect(screen.queryByRole('dialog',{name:'Transpose in arranger'})).toBeNull();
 expect(badge(target()).getAttribute('aria-label')).toContain('+6 Diatonic steps · +12 Semitones');expect(badge(target(['bs','sg','gp'],1,'b')).getAttribute('aria-label')).toContain('+3 Diatonic steps · +12 Semitones');
 const after=useAppStore.getState().sequencer.clipArrangement!;expect(after.lanes[0].clips[1]).toEqual(before!.lanes[0].clips[1]);
 act(()=>arrangementHistoryStep(false));expect(useAppStore.getState().sequencer.clipArrangement).toEqual(before);
 act(()=>arrangementHistoryStep(true));expect(useAppStore.getState().sequencer.clipArrangement).toEqual(after);
});
it.each(["offset", "left trim"])("keeps a pending transposition when changing the clip's %s", action => {
  show();
  const clip = document.querySelector<HTMLElement>('[data-arranger-clip="a"]')!;
  fireEvent.click(clip.querySelector('[data-clip-header]')!);
  fireEvent.click(badge(target()));
  fireEvent.change(panel().getByRole('spinbutton'), {target:{value:'5'}});
  fireEvent.click(panel().getByRole('button', {name:'Close'}));
  const before = useAppStore.getState().sequencer.clipArrangement!;
  const original = before.lanes[0].clips[0];
  if (action === "offset") {
    const offset = screen.getByRole('spinbutton', {name:/Source offset/});
    fireEvent.change(offset, {target:{value:String(original.offset / 20160 + 0.25)}});
    fireEvent.blur(offset);
  } else {
    fireEvent.keyDown(within(clip).getByRole('separator', {name:'Length: left'}), {key:'ArrowRight'});
  }
  const save = screen.getByRole('button', {name:'Apply'});
  expect(save.hasAttribute('disabled')).toBe(false);
  fireEvent.click(save);
  const after = useAppStore.getState().sequencer.clipArrangement!;
  expect(after.lanes[0].clips[0].offset).toBe(original.offset + 5040);
  expect(after.lanes[0].transposeProfiles).toEqual(before.lanes[0].transposeProfiles);
  expect(after.lanes[0].clips[0].transposePlacements).not.toEqual(original.transposePlacements);
  act(() => arrangementHistoryStep(false));
  expect(useAppStore.getState().sequencer.clipArrangement).toEqual(before);
});
it.each([{path:['as']},{path:['as','sg']}])('edits a container placement directly and keeps the linked clip independent ($path)',async({path})=>{
 show();fireEvent.click(badge(target(path)));
 expect(panel().queryByRole('combobox')).toBeNull();
 fireEvent.click(panel().getByRole('button',{name:'Semitones'}));
 fireEvent.change(panel().getByRole('spinbutton'),{target:{value:'7'}});
 fireEvent.click(panel().getByRole('button',{name:'Close'}));
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Apply'})));
 expect(badge(target()).getAttribute('aria-label')).toContain(path.length===1?'+31 Semitones':'+19 Semitones');
 expect(badge(target(['bs','sg','gp'],1,'b')).getAttribute('aria-label')).toContain('+12 Semitones');
});
it('compact lanes allow editing, closing retains the draft, and discard leaves music unchanged',async()=>{
 show(false);const before=useAppStore.getState().sequencer;
 const b=badge(target());fireEvent.click(b);fireEvent.change(panel().getByRole('spinbutton'),{target:{value:'6'}});
 fireEvent(screen.getByRole('dialog',{name:'Transpose in arranger'}),new Event('cancel',{cancelable:true}));
 expect(useAppStore.getState().sequencer).toBe(before);expect(badge(target()).textContent).toContain('*');expect(document.activeElement).toBe(b);
 fireEvent.click(badge(target()));expect(panel().getByRole('spinbutton')).toHaveProperty('value','6');
 fireEvent.click(panel().getByRole('button',{name:'Close'}));await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Cancel'})));expect(badge(target()).textContent).not.toContain('*');expect(useAppStore.getState().sequencer).toBe(before);
});
it('editing another lane occurrence preserves the open musical editor and its notes draft',async()=>{
 openClipEditor(target(['bs','sg','gp'],0,'b'));
 const key=useAppStore.getState().clipEditingKey!;const draft=useAppStore.getState().clipDrafts[key];updateClipDraft({...draft.definition,name:'Unfinished music'});
 show(false);fireEvent.click(badge(target()));fireEvent.change(panel().getByRole('spinbutton'),{target:{value:'4'}});
 fireEvent.click(panel().getByRole('button',{name:'Close'}));
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Apply'})));
 expect(useAppStore.getState().clipEditingKey).toBe(key);expect(useAppStore.getState().clipDrafts[key].definition.name).toBe('Unfinished music');
});
it('refreshes a closed clean inspector after a shared musical edit',async()=>{
 show(false);fireEvent.click(badge(target()));fireEvent.click(panel().getByRole('button',{name:'Close'}));
 act(()=>{
   const state=useAppStore.getState(), model=structuredClone(state.sequencer.clipArrangement!);
   const definition=model.lanes[0].definitions.find(d=>d.id==='p')!;
   definition.name='Updated motif';definition.revision++;
   useAppStore.setState({sequencer:{...state.sequencer,clipArrangement:model}});
 });
 fireEvent.click(badge(target()));fireEvent.change(panel().getByRole('spinbutton'),{target:{value:'3'}});
 fireEvent.click(panel().getByRole('button',{name:'Close'}));
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Apply'})));
 expect(screen.queryByRole('dialog',{name:'Transpose in arranger'})).toBeNull();
 expect(badge(target()).getAttribute('aria-label')).toContain('Updated motif');
});

it('applies the pending offset from the compact badge and saves an independent pattern in one undoable batch', async () => {
  show(false);
  const original = useAppStore.getState().sequencer.clipArrangement!;
  fireEvent.click(badge(target()));
  fireEvent.change(panel().getByRole('spinbutton'), {target:{value:'5'}});
  fireEvent.click(panel().getByRole('button', {name:'Close'}));
  fireEvent.keyDown(badge(target()), {key:'F10', shiftKey:true});
  fireEvent.click(screen.getByRole('menuitem', {name:'Apply transposition'}));
  expect(useAppStore.getState().sequencer.clipArrangement).toBe(original);
  await act(async () => fireEvent.click(screen.getByRole('button', {name:'Apply'})));
  const saved = useAppStore.getState().sequencer.clipArrangement!;
  const lane = saved.lanes[0], clip = lane.clips.find(c => c.id === 'a')!;
  const leaf = resolveContent(lane, clip.children)[0];
  expect(leaf.definition?.name).toBe('Motif trans +6D +12');
  expect(badge(target(leaf.path, 0)).dataset.transposeActive).toBe('false');
  act(() => arrangementHistoryStep(false));
  expect(useAppStore.getState().sequencer.clipArrangement).toEqual(original);
  act(() => arrangementHistoryStep(true));
  expect(useAppStore.getState().sequencer.clipArrangement).toEqual(saved);
});

it('opens an existing parent offset directly and preserves linked notes and other passes',async()=>{
 const model=useAppStore.getState().sequencer.clipArrangement!;
 const lane=model.lanes[0], clip=lane.clips[0];
 const pattern=lane.definitions.find(d=>d.kind==='pattern')!;
 delete pattern.transposeProfileId;
 lane.transposeProfiles=lane.transposeProfiles!.filter(p=>p.id!=='pp');
 clip.children=[{id:'bass',definitionId:pattern.id,transpose:{base:{diatonicSteps:0,chromaticSemitones:-4},repetitions:[]}}];
 delete clip.transposePlacements;
 const before=structuredClone(model);
 show();
 const handle=badge(target(['bass'],0));
 expect(handle.textContent).toContain('-4');
 expect(handle.textContent).not.toContain('Σ');
 fireEvent.click(handle);
 expect(panel().getByRole('spinbutton',{name:'Semitones'})).toHaveProperty('value','-4');
 expect(model).toEqual(before);
 fireEvent.click(panel().getByRole('button',{name:'Diatonic steps'}));
 expect(panel().getByRole('spinbutton')).toHaveProperty('value','-4');
 fireEvent.click(panel().getByRole('button',{name:'Close'}));
 await act(async()=>fireEvent.click(screen.getByRole('button',{name:'Apply'})));
 const saved=useAppStore.getState().sequencer.clipArrangement!.lanes[0];
 expect(saved.definitions).toEqual(before.lanes[0].definitions);
 const schedule=runtimeSchedule(useAppStore.getState().sequencer,saved);
 const refs=schedule.clips[0].content[0].transpose_refs!;
 expect([0,1].map(pass=>addOffsets(refs.map(ref=>offsetAt(schedule.transpose_plans![ref],pass)))))
   .toEqual([{diatonicSteps:-4,chromaticSemitones:0},{diatonicSteps:0,chromaticSemitones:-4}]);
});
