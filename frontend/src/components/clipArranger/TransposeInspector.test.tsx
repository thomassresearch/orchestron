import { cancelArrangementEdits, saveArrangementEdits } from "../../store/arrangementEdits";
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAppStore } from '../../store/useAppStore';
import { useStructureDraft } from '../../lib/clipArranger/structureStore';
import { openClipEditor, setClipEditIntent, renameClipPattern } from '../../store/clipActions';
import { defaultSequencerState } from '../../store/appStoreModel';
import type { ClipArrangement } from '../../lib/clipArranger/model';
import fixture from '../../../../backend/tests/fixtures/clip_transposition/performance.json';
import { TransposeInspector } from './TransposeInspector';

beforeEach(()=>{
 useAppStore.setState(useAppStore.getInitialState(),true);useStructureDraft.setState({draft:null});
 const sequencer=defaultSequencerState();sequencer.clipArrangement=structuredClone(fixture.sequencer.clipArrangement) as ClipArrangement;
 sequencer.scoreTracks=structuredClone(fixture.sequencer.scoreTracks) as unknown as typeof sequencer.scoreTracks;
 useAppStore.setState({sequencer});openClipEditor({laneId:'transpose-score',clipId:'a',pass:1,path:['as','sg','gp']});
});
afterEach(cleanup);
it('preserves mixed legacy values until editing, switches units without losing the number and resets locally',()=>{
 const stop=vi.fn(async()=>{});render(<TransposeInspector language="english" stopAudition={stop}/>);
 const before=useAppStore.getState().sequencer;
 expect(screen.queryByRole('combobox')).toBeNull();
 expect(screen.getByText(/Changing the value replaces both/)).toBeTruthy();
 expect(Object.values(useAppStore.getState().clipDrafts)[0].transposeEdits).toBeUndefined();
 fireEvent.click(screen.getByRole('button',{name:'Semitones'}));
 expect(screen.getByRole('spinbutton')).toHaveProperty('value','2');
 expect(useAppStore.getState().sequencer).toBe(before);
 fireEvent.change(screen.getByRole('spinbutton'),{target:{value:'-4'}});
 fireEvent.click(screen.getByRole('button',{name:'Diatonic steps'}));
 expect(screen.getByRole('spinbutton')).toHaveProperty('value','-4');
 fireEvent.click(screen.getByRole('button',{name:'Reset'}));
 const draft=Object.values(useAppStore.getState().clipDrafts)[0];
 expect(draft.transposeEdits?.[0]).toMatchObject({scope:'placement',plan:{repetitions:[{index:1,offset:{diatonicSteps:-2,chromaticSemitones:0}}]}});
 act(() => saveArrangementEdits());
 expect(stop).not.toHaveBeenCalled();expect(useAppStore.getState().sequencer.clipArrangement?.lanes[0].clips).toHaveLength(2);
 expect(Object.values(useAppStore.getState().clipDrafts)[0].transposeEdits).toBeUndefined();
});
it('U08 discard retains authored configuration and combined musical Save commits one history action',()=>{
 render(<TransposeInspector language="english" stopAudition={async()=>{}}/>);
 const before=useAppStore.getState().sequencer;
 fireEvent.change(screen.getByRole('spinbutton'),{target:{value:'5'}});
 act(() => cancelArrangementEdits());act(() => openClipEditor({laneId:'transpose-score',clipId:'a',pass:1,path:['as','sg','gp']}));expect(useAppStore.getState().sequencer).toBe(before);
 fireEvent.change(screen.getByRole('spinbutton'),{target:{value:'4'}});
 act(() => { setClipEditIntent('all'); renameClipPattern('Renamed motif'); saveArrangementEdits(); });
 const state=useAppStore.getState();expect(state.sequencer.clipArrangement?.lanes[0].definitions.find(d=>d.id==='p')?.name).toBe('Renamed motif');
 expect(state.sequencer.clipArrangement?.lanes[0].clips[0].transposePlacements?.[0].plan.repetitions[0].offset).toEqual({diatonicSteps:2,chromaticSemitones:0});
});
