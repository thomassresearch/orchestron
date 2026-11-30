// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import fixture from '../../../../backend/tests/fixtures/clips/joined_bass_ending.json';
import { QUARTER_TICKS as Q, resolveClip, type ClipArrangement } from '../../lib/clipArranger/model';
import { definitionAt, setOccurrenceMode } from '../../lib/clipArranger/operations';
import { addOffsets, offsetAt } from '../../lib/clipArranger/transposition';
import { runtimeSchedule } from '../../lib/clipArranger/runtime';
import { sequencerTransportSubunitsPerStep } from '../../lib/sequencer';
import { useStructureDraft } from '../../lib/clipArranger/structureStore';
import { defaultSequencerState, authoredFormatVersions } from '../../store/appStoreModel';
import { useAppStore } from '../../store/useAppStore';
import { ClipPerformance } from './ClipPerformance';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('plays Group 8357 once and repeats the selected Bassline variation at beat 60 up to the chorus', () => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useStructureDraft.setState({ draft: null });
  const state = defaultSequencerState();
  state.scoreTracks = structuredClone(fixture.sequencer.scoreTracks) as typeof state.scoreTracks;
  state.clipArrangement = structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
  useAppStore.setState({ sequencer: state });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  const onLoopChange = vi.fn();
  render(<ClipPerformance language="english" renderEditor={() => null} onLoopChange={onLoopChange} />);
  fireEvent.click(screen.getByRole('button', {name: '▸ Bass'}));
  const mode = () => screen.getByRole<HTMLSelectElement>('combobox', {name: 'Loop'});
  const ending = () => document.querySelector<HTMLElement>('[data-window-part="ending"]')!;
  const select = (title: string) => fireEvent.click(ending().querySelector<HTMLElement>(`[title="${title}"]`)!);
  fireEvent.click(screen.getAllByTitle('supergroup: Supergroup 8150')[0]);
  expect(mode().value).toBe('loop');
  fireEvent.scroll(document.querySelector('[data-clip-timeline]')!.closest('.overflow-x-auto')!, {target: {scrollLeft: 1200}});
  select('group: Group 8357');
  expect(mode().value).toBe('once');
  select('pattern: Bassline variation');
  fireEvent.change(mode(), {target: {value: 'loop'}});
  expect(mode().value).toBe('loop');
  select('group: Group 8357');
  expect(mode().value).toBe('once');
  expect(ending().querySelector('[data-occurrence-repeat="1"] [title="pattern: Bassline variation"]')).toBeTruthy();
  expect(ending().querySelector('[data-occurrence-repeat="1"] [title="group: Group 8357"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', {name: 'Save'}));
  const saved = useAppStore.getState().sequencer;
  expect(authoredFormatVersions(saved, [])).toEqual({performance: 30, recovery: 12});
  const lane = saved.clipArrangement!.lanes[0];
  const [first, part, chorus] = lane.clips;
  expect(first).toEqual(state.clipArrangement.lanes[0].clips[0]);
  expect(chorus).toEqual(state.clipArrangement.lanes[0].clips[2]);
  expect(resolveClip(lane, part, 48*Q, 64*Q).map(s => [s.start / Q, s.definition?.id])).toEqual([
    [48, 'original'], [52, undefined], [56, 'variation'], [60, 'variation']
  ]);
  expect(runtimeSchedule(saved, lane).clips[1]).toMatchObject({start: 48*Q, length: 16*Q, mode: 'loop', loop_start: 8*Q});
  expect(resolveClip(lane, chorus, 64*Q, 65*Q)[0].path).toEqual(['chorus-use']);
  fireEvent.click(ending().querySelector('[data-occurrence-repeat="1"] [title="pattern: Bassline variation"]')!);
  expect(mode().value).toBe('loop');
  fireEvent.click(screen.getByTitle('Loop selected patterns'));
  const stepsPerBeat = Q / sequencerTransportSubunitsPerStep();
  expect(onLoopChange).toHaveBeenCalledWith({startStep:60*stepsPerBeat, endStep:64*stepsPerBeat});
  fireEvent.click(screen.getByRole('button', {name: 'Undo'}));
  expect(useAppStore.getState().sequencer.clipArrangement).toEqual(state.clipArrangement);
});

it('independently transposes the Ch1 melodic Bassline at 15.1 and 16.1 through one arranger Save', async () => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useStructureDraft.setState({draft:null});
  const state = defaultSequencerState();
  state.clipArrangement = structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
  state.clipArrangement.version = 6;
  const lane = state.clipArrangement.lanes[0], track = state.tracks[0];
  lane.source = 'sequencer';
  track.id = lane.id;
  track.name = 'Bass Ch1';
  lane.definitions = lane.definitions.map(def => def.kind === 'pattern'
    ? {...def, source:'sequencer', payload:structuredClone(track.pads[0])} : def);
  const part = lane.clips[1], variation = part.children[1];
  if (!('definitionId' in variation)) throw Error('Expected a Bassline placement');
  variation.mode = 'loop';
  variation.repeatIndex = 1;
  variation.transpose = {base:{diatonicSteps:0,chromaticSemitones:0},
    repetitions:[{index:1,offset:{diatonicSteps:0,chromaticSemitones:2}}]};
  useAppStore.setState({sequencer:state});
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  fireEvent.click(screen.getByRole('button', {name:'▸ Bass Ch1'}));
  fireEvent.scroll(document.querySelector('[data-clip-timeline]')!.closest('.overflow-x-auto')!, {target:{scrollLeft:2100}});
  const badges = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-window-part="ending"] [data-transpose-target]'))
    .filter(button => JSON.parse(button.dataset.transposeTarget!).path[0] === variation.id);
  expect(badges()).toHaveLength(2);
  expect(badges().map(b => b.closest('[data-structure-node]')!.querySelectorAll('[aria-label="Loop repetition"]').length))
    .toEqual([0,1]);
  const setOffset = (iteration:number, amount:number) => {
    fireEvent.click(badges()[iteration]);
    const dialog = within(screen.getByRole('dialog', {name:'Transpose in arranger'}));
    expect(dialog.getByRole<HTMLSelectElement>('combobox',{name:'Transposition scope'}).value).toBe('loop');
    expect(dialog.getByRole('option', {name:`Repetition ${iteration+1}`})).toBeTruthy();
    fireEvent.change(dialog.getByRole('combobox',{name:'Transposition component'}),{target:{value:'chromaticSemitones'}});
    fireEvent.change(dialog.getByRole('spinbutton'),{target:{value:String(amount)}});
    fireEvent.click(dialog.getByRole('button',{name:'Close'}));
  };
  setOffset(0,-1);
  setOffset(1,5);
  await act(async () => { fireEvent.click(screen.getByRole('button',{name:'Save'})); });
  expect(badges().map(b => b.getAttribute('aria-label'))).toEqual([
    expect.stringContaining('Repetition 1 · Effective offset: 0 Diatonic steps · +1 Semitones'),
    expect.stringContaining('Repetition 2 · Effective offset: 0 Diatonic steps · +7 Semitones')
  ]);
  const saved = useAppStore.getState().sequencer;
  const schedule = runtimeSchedule(saved,saved.clipArrangement!.lanes[0]), ending = schedule.clips[1];
  expect(ending.loop_transpose_by_iteration).toBe(true);
  const pitches = ending.content[ending.content.length - 1].transpose_refs!.map(ref => schedule.transpose_plans![ref]);
  expect([0,1,2].map(i => addOffsets(pitches.map(p => offsetAt(p,i))).chromaticSemitones)).toEqual([1,7,2]);
  expect(saved.clipArrangement!.lanes[0].definitions).toEqual(lane.definitions);
  fireEvent.click(screen.getByRole('button', {name:'▾ Bass Ch1'}));
  fireEvent.click(badges()[1]);
  const compact = within(screen.getByRole('dialog', {name:'Transpose in arranger'}));
  fireEvent.change(compact.getByRole('combobox',{name:'Transposition component'}),{target:{value:'chromaticSemitones'}});
  expect(compact.getByRole<HTMLInputElement>('spinbutton').value).toBe('5');
  expect(compact.getByText('Effective offset: 0 Diatonic steps · +7 Semitones')).toBeTruthy();
  fireEvent.click(compact.getByRole('button',{name:'Close'}));
  fireEvent.click(screen.getByRole('button',{name:'Undo'}));
  expect(useAppStore.getState().sequencer.clipArrangement).toEqual(state.clipArrangement);
});

it('keeps nested placement settings independent when the same group is used twice', () => {
  const model = structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
  const group = {laneId:'bass', clipId:'earlier', pass:0, path:['super-use','b']};
  const nested = {...group, path:[...group.path, 'bass-use']};
  const edit = setOccurrenceMode(model, nested, 'loop', {});
  const lane = edit.model.lanes[0];
  const editedParent = definitionAt(lane, {...edit.target, path: edit.target.path.slice(0, -1)});
  const otherParent = definitionAt(lane, {...group, path:['super-use','a']});
  expect(editedParent).toMatchObject({kind:'group', children:[{mode:'loop'}, {restTicks:4*Q}]});
  expect(otherParent).toEqual(model.lanes[0].definitions.find(d => d.id === 'group'));
  expect(lane.clips[0]).toMatchObject({mode:'loop', children:[{id:'super-use'}]});
});

it.each([
  {kind: 'pattern', id: 'variation', repeatAt: 52},
  {kind: 'group', id: 'group', repeatAt: 56},
  {kind: 'supergroup', id: 'super', repeatAt: 64}
])('retains the $kind placement’s mode when another item is placed after it', ({id, repeatAt}) => {
  const model = structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
  const lane = model.lanes[0], clip = lane.clips[1];
  lane.clips.pop();
  clip.length = 32 * Q;
  clip.children = [{id: 'placed', definitionId: id}];
  const target = {laneId: lane.id, clipId: clip.id, pass: 0, path: ['placed']};
  const saved = setOccurrenceMode(model, target, 'loop', {}).model.lanes[0], ending = saved.clips[1];
  expect(ending.children[0]).toMatchObject({mode: 'loop'});
  const at = (beat: number) => resolveClip(saved, ending, beat * Q, beat * Q + 1)[0]?.definition?.id;
  expect(at(repeatAt)).toBe(at(48));
  ending.children.push({id:'new-ending',definitionId:'variation'});
  expect(ending.children[1]).not.toHaveProperty('mode');
  expect(at(repeatAt)).toBe('variation');
  expect(at(repeatAt + 4)).toBeUndefined();
});

it.each(['once', 'loop'] as const)('preserves preceding whole passes when a later ending switches to %s', mode => {
  const model = structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
  const clip = model.lanes[0].clips[1];
  clip.mode = 'loop'; clip.start = 0; clip.length = 32 * Q;
  model.lanes[0].clips.shift();
  const target = {laneId:'bass', clipId:clip.id, pass:1, path:['variation-use']};
  const {model: saved, target: next} = setOccurrenceMode(model, target, mode, {});
  const [prefix, ending] = saved.lanes[0].clips;
  expect(prefix).toMatchObject({start:0,length:12*Q,mode:'loop'});
  expect(ending).toMatchObject({start:12*Q,length:20*Q,repeatIndexBase:4,mode:'once'});
  expect(next.pass).toBe(0);
  expect(resolveClip(saved.lanes[0], ending, 24*Q, 32*Q).map(s => s.definition?.id))
    .toEqual(mode === 'loop' ? ['variation','variation'] : []);
});

it.each([0, 1])('deletes only ending occurrence %i and restores it with committed Undo', async iteration => {
  useAppStore.setState(useAppStore.getInitialState(), true);
  useStructureDraft.setState({ draft: null });
  const state = defaultSequencerState();
  state.scoreTracks = structuredClone(fixture.sequencer.scoreTracks) as typeof state.scoreTracks;
  const original = structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
  const target = { laneId: 'bass', clipId: 'ending', path: ['variation-use'], pass: 0 };
  state.clipArrangement = setOccurrenceMode(original, target, 'loop', {}).model;
  useAppStore.setState({ sequencer: state });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  render(<ClipPerformance language="english" renderEditor={() => null} />);
  fireEvent.click(screen.getByRole('button', { name: '▸ Bass' }));
  fireEvent.scroll(document.querySelector('[data-arranger-viewport]')!, { target: { scrollLeft: 1200 } });
  const ending = document.querySelector('[data-window-part="ending"]')!;
  const title = '[title="pattern: Bassline variation"]';
  const repetitions = ending.querySelectorAll(title);
  expect(repetitions).toHaveLength(2);
  fireEvent.keyDown(repetitions[iteration], { key: 'Delete' });
  expect(ending.querySelectorAll(title)).toHaveLength(1);
  expect(Boolean(ending.querySelector(`[data-occurrence-repeat="1"] ${title}`))).toBe(iteration === 0);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
  const lane = useAppStore.getState().sequencer.clipArrangement!.lanes[0];
  const endingNotes = lane.clips.flatMap(c => resolveClip(lane, c, 48 * Q, 64 * Q))
    .filter(event => event.definition).map(event => [event.start / Q, event.definition!.id]);
  expect(endingNotes).toEqual([[48, 'original'], [iteration === 0 ? 60 : 56, 'variation']]);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(useAppStore.getState().sequencer.clipArrangement).toEqual(state.clipArrangement);
});
