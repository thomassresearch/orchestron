import { chooseStructureScope, structureSaveButton } from './scope.testHelpers';
import { useStructureEditor } from './StructureEditor';
import { defaultDrummerSequencerTrack } from "../../store/appStoreModel";
import { arrangementHistoryStep, stageArrangement } from "../../store/arrangementEdits";
import { openClipEditor, updateClipDraft } from "../../store/clipActions";
import fixture from "../../../../backend/tests/fixtures/performances/device_names.json";
import { sourceKeys } from "../../lib/clipArranger/migration";
import type { SourceKind } from "../../lib/clipArranger/model";
// @vitest-environment jsdom
import { act,cleanup,fireEvent,render,renderHook,screen,within,waitFor } from '@testing-library/react';
import { afterEach,beforeEach,expect,it,vi } from 'vitest';
import { useAppStore } from '../../store/useAppStore';
import { useStructureDraft } from '../../lib/clipArranger/structureStore';
import { ClipPerformance } from './ClipPerformance';
import { migrateClipArrangement } from '../../lib/clipArranger/migration';
beforeEach(()=>{
 useAppStore.setState(useAppStore.getInitialState(),true);useStructureDraft.setState({draft:null});
 const s=structuredClone(useAppStore.getState().sequencer);const t=s.tracks[0];
 t.padLoopEnabled=true;t.padLoopPattern={groups:[],superGroups:[],rootSequence:[{type:'pad',padIndex:0},{type:'pad',padIndex:1}]};
 s.clipArrangement=migrateClipArrangement(s).model!;const l=s.clipArrangement.lanes[0];l.cycleTicks=null;l.clips[0].mode='once';
 useAppStore.setState({sequencer:s});vi.stubGlobal('ResizeObserver',class{observe(){}disconnect(){}});
 HTMLDialogElement.prototype.showModal=function(){this.open=true;};HTMLDialogElement.prototype.close=function(){this.open=false;};
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
it.each(([{source:'sequencer'},{source:'score'},{source:'drummer'},{source:'controller',mode:'step'},{source:'controller',mode:'curve'},{source:'arpeggiator'}] as {source:SourceKind;mode?:'step'|'curve'}[]).flatMap(editor=>(['local','all'] as const).map(scope=>({...editor,scope}))))('groups and reorders $source $mode with $scope save/reload',async ({source,mode,scope})=>{
 useAppStore.getState().applySequencerConfigSnapshot(fixture.config);
 const state=structuredClone(useAppStore.getState().sequencer);
 for(const key of Object.values(sourceKeys))for(const device of state[key]){device.padLoopEnabled=true;device.padLoopPattern={groups:[],superGroups:[],rootSequence:[{type:"pad",padIndex:0}]};if("playbackMode" in device)device.playbackMode="arranger";}
 const track=state[sourceKeys[source]][0];track.padLoopEnabled=true;track.padLoopPattern={groups:[],superGroups:[],rootSequence:[{type:'pad',padIndex:0},{type:'pad',padIndex:1}]};
 if(mode)state.controllerSequencers[0].controllerMode=mode;
 state.clipArrangement=migrateClipArrangement(state).model!;
 const selected=state.clipArrangement.lanes.find(l=>l.source===source)!;selected.cycleTicks=null;selected.clips[0].mode='once';
 useAppStore.setState({sequencer:state});
 const before=useAppStore.getState().sequencer;const lane=before.clipArrangement!.lanes.find(l=>l.source===source)!;
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(within(document.querySelector(`[data-clip-lane="${lane.id}"]`) as HTMLElement).getByRole('button',{expanded:false,name:/▸/}));
 const buttons=screen.getAllByRole('button').filter(b=>b.title.startsWith('pattern:'));
 expect(buttons).toHaveLength(2);
 fireEvent.click(buttons[0]);fireEvent.click(buttons[1],{shiftKey:true});
 fireEvent.click(screen.getByRole('button',{name:'Group'}));
 expect(useAppStore.getState().sequencer).toBe(before);
 expect(useStructureDraft.getState().draft?.roots[0].definition?.kind).toBe('group');
 fireEvent.click(structureSaveButton());
 await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 expect(useAppStore.getState().sequencer.clipArrangement!.lanes.find(l=>l.id===lane.id)!.clips[0].children).toHaveLength(1);
 const reordered=screen.getAllByRole('button').filter(b=>b.title.startsWith('pattern:'));
 fireEvent.click(reordered[1]);fireEvent.click(screen.getByRole('button',{name:'Move earlier'}));
 chooseStructureScope(scope);fireEvent.click(structureSaveButton());
 await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 const saved=structuredClone(useAppStore.getState().sequencer.clipArrangement);
 const snapshot=JSON.parse(JSON.stringify(useAppStore.getState().buildSequencerConfigSnapshot()));
 act(()=>useAppStore.getState().applySequencerConfigSnapshot(snapshot));
 expect(useAppStore.getState().sequencer.clipArrangement).toEqual(saved);
 act(()=>{arrangementHistoryStep(false);arrangementHistoryStep(false);});expect(useAppStore.getState().sequencer.clipArrangement!.lanes.find(l=>l.id===lane.id)!.clips[0].children).toHaveLength(2);
 act(()=>{arrangementHistoryStep(true);arrangementHistoryStep(true);});expect(useAppStore.getState().sequencer.clipArrangement).toEqual(saved);
});

it.each([0,1,2].flatMap(depth=>(depth?['local','all']:['local']).map(scope=>({depth,scope}))))('removes content at depth $depth with $scope save after reload',async({depth,scope})=>{
 const s=structuredClone(useAppStore.getState().sequencer),lane=s.clipArrangement!.lanes[0],clip=lane.clips[0];
 if(depth){lane.definitions.push({id:'remove-container',kind:depth===1?'group':'supergroup',name:'Remove container',revision:0,children:clip.children});clip.children=[{id:'container-use',definitionId:'remove-container'}];}
 lane.clips.push({...structuredClone(clip),id:'linked-copy',start:clip.length,children:clip.children.map(i=>({...i,id:'copy-'+i.id}))});s.clipArrangement!.end=clip.length*2;
 useAppStore.setState({sequencer:s});
 act(()=>useAppStore.getState().applySequencerConfigSnapshot(JSON.parse(JSON.stringify(useAppStore.getState().buildSequencerConfigSnapshot()))));
 const original=useAppStore.getState().sequencer;
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(within(document.querySelector(`[data-clip-lane="${lane.id}"]`) as HTMLElement).getByRole('button',{expanded:false,name:/▸/}));
 const buttons=screen.getAllByRole('button').filter(b=>b.title.startsWith('pattern:'));
 fireEvent.click(buttons[0]);fireEvent.click(screen.getByRole('button',{name:'Remove selected'}));
 expect(useAppStore.getState().sequencer).toBe(original);
 chooseStructureScope(scope);fireEvent.click(structureSaveButton());await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 const snapshot=JSON.parse(JSON.stringify(useAppStore.getState().buildSequencerConfigSnapshot()));
 act(()=>useAppStore.getState().applySequencerConfigSnapshot(snapshot));
 const saved=useAppStore.getState().sequencer.clipArrangement!.lanes[0];
 const count=(index:number)=>{const items=saved.clips[index].children;if(!depth)return items.length;const ref=items[0];const d=saved.definitions.find(d=>'definitionId' in ref&&d.id===ref.definitionId)!;return d.kind==='pattern'?0:d.children.length;};
 expect(count(0)).toBe(1);expect(count(1)).toBe(scope==='all'?1:2);expect(saved.clips.map(c=>c.length)).toEqual([clip.length,clip.length]);
});

it('removes the last item without closing surrounding time and retains undo',async()=>{
 const s=structuredClone(useAppStore.getState().sequencer),clip=s.clipArrangement!.lanes[0].clips[0];clip.children=clip.children.slice(0,1);
 useAppStore.setState({sequencer:s});render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 const item=screen.getAllByRole('button').find(b=>b.title.startsWith('pattern:'))!;
 fireEvent.click(item);fireEvent.keyDown(item,{key:'Delete'});
 fireEvent.click(structureSaveButton());
 await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 expect(useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips).toEqual([]);
 expect(useAppStore.getState().sequencer.clipArrangement!.end).toBe(s.clipArrangement!.end);
 act(()=>arrangementHistoryStep(false));expect(useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips).toHaveLength(1);
});

it.each(['local','all'] as const)('moves between linked groups with pointer input and %s save across reloads',async scope=>{
 const s=structuredClone(useAppStore.getState().sequencer),l=s.clipArrangement!.lanes[0],clip=l.clips[0];
 const [a,b]=clip.children;
 l.definitions.push({id:'left',kind:'group',name:'Left',revision:0,children:[{...a,id:'la'},{...b,id:'lb'}]},{id:'right',kind:'group',name:'Right',revision:0,children:[{...a,id:'ra'}]});
 clip.children=[{id:'left-use',definitionId:'left'},{id:'right-use',definitionId:'right'}];clip.length=20160*12;
 l.clips.push({...structuredClone(clip),id:'second',start:20160*16,children:[{id:'left-copy',definitionId:'left'},{id:'right-copy',definitionId:'right'}]});s.clipArrangement!.end=20160*28;
 useAppStore.setState({sequencer:s});
 act(()=>useAppStore.getState().applySequencerConfigSnapshot(JSON.parse(JSON.stringify(useAppStore.getState().buildSequencerConfigSnapshot()))));
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent);HTMLElement.prototype.setPointerCapture=vi.fn();
 const nodes=Array.from(document.querySelectorAll<HTMLElement>('[data-structure-node]'));
 const source=nodes.find(n=>{const d=JSON.parse(n.dataset.structureNode!);return d.focus.parent.join()==='left-use'&&d.index===1;})!.querySelector('button[data-structure-key]')!;
 const dest=Array.from(document.querySelectorAll<HTMLElement>('[data-structure-target]')).find(n=>{const d=JSON.parse(n.dataset.structureTarget!);return d.focus.parent.join()==='right-use'&&d.target.index===1;})!;
 Object.defineProperty(document,'elementFromPoint',{value:vi.fn(()=>dest),configurable:true});
 fireEvent.pointerDown(source,{button:0,clientX:0,clientY:0});fireEvent.pointerMove(source,{clientX:100,clientY:10});fireEvent.pointerUp(source,{clientX:100,clientY:10});
 chooseStructureScope(scope);expect(useStructureDraft.getState().draft?.roots.map(n=>n.children!.length)).toEqual([2,2]);
 chooseStructureScope(scope);fireEvent.click(structureSaveButton());await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 act(()=>useAppStore.getState().applySequencerConfigSnapshot(JSON.parse(JSON.stringify(useAppStore.getState().buildSequencerConfigSnapshot()))));
 const saved=useAppStore.getState().sequencer.clipArrangement!.lanes[0];
 const counts=(index:number)=>saved.clips[index].children.map(i=>{const d=saved.definitions.find(d=>'definitionId' in i&&d.id===i.definitionId)!;return d.kind==='pattern'?0:d.children.length;});
 expect(counts(0)).toEqual([2,2]);expect(counts(1)).toEqual(scope==='all'?[2,2]:[2,1]);
});


it('keeps dragging after scrolling unmounts the source and resolves a model-based destination',()=>{
 const s=structuredClone(useAppStore.getState().sequencer),lane=s.clipArrangement!.lanes[0],clip=lane.clips[0];
 const first=clip.children[0];clip.children=Array.from({length:40},(_,i)=>({...first,id:`item-${i}`}));clip.children[28]={id:'gap',restTicks:20160*4};clip.length=20160*160;s.clipArrangement!.end=clip.length;
 useAppStore.setState({sequencer:s});render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent);HTMLElement.prototype.setPointerCapture=vi.fn();
 const viewport=document.querySelector<HTMLElement>('[data-arranger-viewport]')!;
 const laneNode=document.querySelector<HTMLElement>('[data-clip-lane]')!;
 const timeline=laneNode.querySelector<HTMLElement>('[data-clip-timeline]')!;
 vi.spyOn(viewport,'getBoundingClientRect').mockReturnValue({left:0,right:1000,top:0,bottom:200,width:1000,height:200} as DOMRect);
 vi.spyOn(laneNode,'getBoundingClientRect').mockReturnValue({left:0,right:6592,top:0,bottom:152,width:6592,height:152} as DOMRect);
 vi.spyOn(timeline,'getBoundingClientRect').mockImplementation(()=>({left:192-viewport.scrollLeft,right:6592-viewport.scrollLeft,top:0,bottom:152,width:6400,height:152} as DOMRect));
 Object.defineProperty(document,'elementFromPoint',{value:vi.fn(()=>viewport),configurable:true});
 const source=document.querySelector<HTMLElement>('[data-structure-key]')!;
 fireEvent.pointerDown(source,{button:0,clientX:210,clientY:45});
 fireEvent.pointerMove(viewport,{clientX:400,clientY:45});
 expect(viewport.setPointerCapture).toHaveBeenCalled();
 fireEvent.scroll(viewport,{target:{scrollLeft:4000}});
 expect(source.isConnected).toBe(false);
 fireEvent.pointerMove(viewport,{clientX:672,clientY:45});fireEvent.pointerUp(viewport,{clientX:672,clientY:45});
 expect(useStructureDraft.getState().draft?.roots[28].id).toBe('item-0');
 expect(useAppStore.getState().sequencer).toBe(s);
});


it.each(['pattern', 'group', 'supergroup'] as const)('selects adjacent %s boxes through full pointer clicks', kind => {
 const state = structuredClone(useAppStore.getState().sequencer);
 const lane = state.clipArrangement!.lanes[0], clip = lane.clips[0];
 if (kind !== 'pattern') {
  const children = clip.children;
  lane.definitions.push({id:'selection-container',kind,name:'Selection container',revision:0,children});
  clip.children = [{id:'selection-first',definitionId:'selection-container'}, {id:'selection-second',definitionId:'selection-container'}];
  clip.length *= 2; state.clipArrangement!.end = clip.length;
 }
 useAppStore.setState({sequencer:state});
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent); HTMLElement.prototype.setPointerCapture=vi.fn();
 const buttons = screen.getAllByRole('button').filter(b=>b.title.startsWith(`${kind}:`));
 const click = (button: HTMLElement, shiftKey=false) => {
  fireEvent.pointerDown(button,{button:0,shiftKey});
  fireEvent.pointerUp(button,{button:0,shiftKey});
  fireEvent.click(button,{shiftKey});
 };
 click(buttons[0]); click(buttons[1],true);
 const selected = () => buttons.filter(b=>(b.closest('[data-structure-node]') as HTMLElement).style.outline.startsWith('2px'));
 expect(selected()).toHaveLength(2);
 click(buttons[0]); expect(selected()).toHaveLength(1);
});


it.each(['forward','backward','keyboard'] as const)('groups across repetitions using %s selection and saves one clip', async gesture => {
 const state = structuredClone(useAppStore.getState().sequencer);
 const clip = state.clipArrangement!.lanes[0].clips[0];
 clip.children = clip.children.slice(0,1); clip.mode = 'loop'; clip.length=20160*16;state.clipArrangement!.end=clip.length;
 useAppStore.setState({sequencer:state});
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent); HTMLElement.prototype.setPointerCapture=vi.fn();
 const buttons = screen.getAllByRole('button').filter(b=>b.title.startsWith('pattern:'));
 expect(buttons).toHaveLength(4);
 const click = (button:HTMLElement, shiftKey=false) => {
  fireEvent.pointerDown(button,{button:0,shiftKey}); fireEvent.pointerUp(button,{button:0,shiftKey}); fireEvent.click(button,{shiftKey});
 };
 if(gesture==='backward'){click(buttons[2]);click(buttons[1],true);}else {click(buttons[1]);if(gesture==='keyboard')fireEvent.keyDown(buttons[1],{key:'ArrowRight',shiftKey:true});else click(buttons[2],true);}
 expect(buttons.map(b=>!!(b.closest('[data-structure-node]') as HTMLElement).style.outline.startsWith('2px'))).toEqual([false,true,true,false]);
 expect(screen.getByRole('button',{name:'Remove selected'}).hasAttribute('disabled')).toBe(true);
 expect(useAppStore.getState().sequencer).toBe(state);expect(useStructureDraft.getState().draft).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Group'}));
 expect(useStructureDraft.getState().draft?.roots).toHaveLength(3);
 expect(screen.getByRole('button',{name:/^▣ Group /})).toBeTruthy();
 expect(useAppStore.getState().sequencer).toBe(state);
 expect(document.querySelector('[data-edit-scope=structure]')?.textContent).toContain('only this clip');
 fireEvent.click(structureSaveButton());await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 const saved=structuredClone(useAppStore.getState().sequencer.clipArrangement!);
 expect(saved.lanes[0].clips).toHaveLength(1);expect(saved.lanes[0].clips[0]).toMatchObject({id:clip.id,start:0,length:clip.length,mode:'once'});
 const snapshot=useAppStore.getState().buildSequencerConfigSnapshot();expect(snapshot.version).toBe(26);
 act(()=>useAppStore.getState().applySequencerConfigSnapshot(JSON.parse(JSON.stringify(snapshot))));
 expect(useAppStore.getState().sequencer.clipArrangement).toEqual(saved);
 act(()=>arrangementHistoryStep(false));expect(useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips[0]).toEqual(clip);
 act(()=>arrangementHistoryStep(true));expect(useAppStore.getState().sequencer.clipArrangement).toEqual(saved);
});

it.each(['pattern','group'] as const)('uses the context menu for %s ranges and contracts a keyboard selection',async kind=>{
 const state=structuredClone(useAppStore.getState().sequencer),lane=state.clipArrangement!.lanes[0],clip=lane.clips[0];
 clip.children=clip.children.slice(0,1);clip.mode='loop';clip.length=20160*16;state.clipArrangement!.end=clip.length;
 if(kind==='group'){lane.definitions.push({id:'repeated-group',kind:'group',name:'Repeated',revision:0,children:clip.children});clip.children=[{id:'group-use',definitionId:'repeated-group'}];}
 useAppStore.setState({sequencer:state});render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 const boxes=()=>screen.getAllByRole('button').filter(b=>b.title.startsWith(`${kind}:`));const buttons=boxes();
 fireEvent.click(buttons[1]);fireEvent.keyDown(buttons[1],{key:'ArrowRight',shiftKey:true});fireEvent.keyDown(buttons[2],{key:'ArrowRight',shiftKey:true});fireEvent.keyDown(buttons[3],{key:'ArrowLeft',shiftKey:true});
 expect(boxes().map(b=>!!(b.closest('[data-structure-node]') as HTMLElement).style.outline.startsWith('2px'))).toEqual([false,true,true,false]);
 fireEvent.contextMenu(buttons[2]);fireEvent.click(screen.getByRole('menuitem',{name:'Group'}));
 const draft=useStructureDraft.getState().draft!;expect(draft.roots).toHaveLength(3);expect(draft.roots[1].definition?.kind).toBe(kind==='group'?'supergroup':'group');
 expect(screen.getByRole('button',{name:'Remove selected'}).hasAttribute('disabled')).toBe(false);
});
it('groups two placements inside a long sequence while preserving one visible clip',()=>{
 const state=structuredClone(useAppStore.getState().sequencer),clip=state.clipArrangement!.lanes[0].clips[0];
 clip.children=clip.children.slice(0,1);clip.mode='loop';clip.length=20160*4*300;state.clipArrangement!.end=clip.length;
 useAppStore.setState({sequencer:state});render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 const buttons=screen.getAllByRole('button').filter(b=>b.title.startsWith('pattern:'));
 fireEvent.click(buttons[1]);fireEvent.click(buttons[2],{shiftKey:true});fireEvent.click(screen.getByRole('button',{name:'Group'}));
 expect(screen.queryByRole('alert')?.textContent).toBeFalsy();
 expect(useAppStore.getState().sequencer).toBe(state);
 fireEvent.click(screen.getByRole('button',{name:'Apply'}));
 const saved=useAppStore.getState().sequencer.clipArrangement!.lanes[0];
 expect(saved.clips.map(c=>c.length/20160)).toEqual([4,8,1188]);
 expect(new Set(saved.clips.map(c=>c.windowGroupId)).size).toBe(1);
 expect(saved.clips[2].children).toHaveLength(1);

});
it.each(['discard','save'])('resolves a dirty single-pass structure and revalidates after %s',async choice=>{
 const state=structuredClone(useAppStore.getState().sequencer),clip=state.clipArrangement!.lanes[0].clips[0];
 clip.children=clip.children.slice(0,1);clip.mode='loop';clip.length=20160*16;state.clipArrangement!.end=clip.length;
 useAppStore.setState({sequencer:state});render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 const buttons=()=>screen.getAllByRole('button').filter(b=>b.title.startsWith('pattern:'));
 fireEvent.click(buttons()[1]);fireEvent.click(screen.getByRole('button',{name:'Add content'}));
 fireEvent.click(within(screen.getByRole('dialog',{name:'Add content'})).getByRole('button',{name:'Rest +1'}));
 fireEvent.click(buttons()[1]);fireEvent.click(buttons()[2],{shiftKey:true});
 expect(screen.getByRole('alert').textContent).toContain('Select the range again');
 expect(useAppStore.getState().sequencer).toBe(state);
 fireEvent.click(screen.getByRole('button',{name:choice==='save'?'Apply':'Cancel'}));
 expect(useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips).toHaveLength(choice==='save'?3:1);
});


it('extends and contracts across unmounted repetitions without changing authored state',()=>{
 const state=structuredClone(useAppStore.getState().sequencer),model=state.clipArrangement!,lane=model.lanes[0],clip=lane.clips[0];
 clip.children=clip.children.slice(0,1);clip.mode='loop';clip.length=20160*4*80;model.end=clip.length;
 useAppStore.setState({sequencer:state});
 const {result}=renderHook(()=>useStructureEditor(model,state,{},'english',40/20160,new Map(),vi.fn()));
 const at=(pass:number)=>({laneId:lane.id,clipId:clip.id,pass,parent:[]});
 act(()=>result.current.select(at(0),clip.children[0].id,false));
 for(let pass=0;pass<60;pass++)act(()=>{result.current.extendSelection(at(pass),clip.children[0].id,1);});
 expect(result.current.selection?.range).toEqual({first:0,last:60});
 expect(result.current.isSelected(at(45),clip.children[0].id)).toBe(true);
 act(()=>{result.current.extendSelection(at(60),clip.children[0].id,-1);});
 expect(result.current.selection?.range).toEqual({first:0,last:59});
 expect(useAppStore.getState().sequencer).toBe(state);expect(useStructureDraft.getState().draft).toBeNull();
});

it.each(['left','right'] as const)('previews the %s pattern edge and total duration without committing until release',edge=>{
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent);HTMLElement.prototype.setPointerCapture=vi.fn();
 const handle=screen.getAllByRole('separator').find(el=>el.getAttribute('aria-label')?.endsWith(` ${edge}`))!;
 const node=handle.closest<HTMLElement>('[data-structure-node]')!;
 const width=parseFloat(node.style.width),delta=(edge==='left'?1:-1)*width/4;
 const viewport=document.querySelector<HTMLElement>('[data-arranger-viewport]')!;
 const before=useAppStore.getState().sequencer;
 fireEvent.pointerDown(handle,{button:0,clientX:300});fireEvent.pointerMove(viewport,{clientX:300+delta});
 expect(parseFloat(node.style.width)).toBe(width*3/4);
 expect(parseFloat(node.style.left)).toBe(edge==='left'?width/4:0);
 expect(screen.getByRole('status').textContent).toBe('Length: 3 master beats');
 expect(useStructureDraft.getState().draft).toBeNull();expect(useAppStore.getState().sequencer).toBe(before);
 fireEvent.pointerUp(viewport,{clientX:300+delta});fireEvent.click(viewport);
 expect(screen.getByRole('spinbutton',{name:'Length · master beats'})).toBeTruthy();
 expect(useStructureDraft.getState().draft?.cursor).toBe(1);
 expect(useStructureDraft.getState().draft?.commands).toHaveLength(1);
 expect(parseFloat(node.style.width)).toBe(width*3/4);
 expect(useAppStore.getState().sequencer).toBe(before);
});

it.each(['Escape','pointerCancel','lostPointerCapture'])('cancels live resize with %s',cancel=>{
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent);HTMLElement.prototype.setPointerCapture=vi.fn();
 const handle=screen.getAllByRole('separator').find(el=>el.getAttribute('aria-label')?.endsWith(' right'))!;
 const node=handle.closest<HTMLElement>('[data-structure-node]')!,width=parseFloat(node.style.width),viewport=document.querySelector<HTMLElement>('[data-arranger-viewport]')!;
 fireEvent.pointerDown(handle,{button:0,clientX:300});fireEvent.pointerMove(viewport,{clientX:300-width/4});
 expect(parseFloat(node.style.width)).toBe(width*3/4);
 if(cancel==='Escape')fireEvent.keyDown(window,{key:'Escape'});else if(cancel==='pointerCancel')fireEvent.pointerCancel(viewport);else fireEvent.lostPointerCapture(viewport);
 fireEvent.pointerUp(viewport,{clientX:300-width/4});
 expect(parseFloat(node.style.width)).toBe(width);expect(useStructureDraft.getState().draft).toBeNull();expect(screen.queryByRole('status')).toBeNull();
});

it('resizes the visible trailing rest after trimming, then saves without losing the trimmed window',async()=>{
 const s=structuredClone(useAppStore.getState().sequencer),lane=s.clipArrangement!.lanes[0],clip=lane.clips[0];
 clip.children=[clip.children[0],{id:'tail',restTicks:20160*4}];useAppStore.setState({sequencer:s});
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 // Start a structural draft, then independently trim the playback window by a beat.
 const patternHandle=screen.getAllByRole('separator').find(el=>el.getAttribute('aria-label')?.endsWith(' right'))!;
 fireEvent.keyDown(patternHandle,{key:'ArrowLeft'});
 fireEvent.click(screen.getAllByRole('button').find(b=>b.title.includes('Drag clip border'))!);
 const length=screen.getByRole('spinbutton',{name:'Length · master beats'});
 fireEvent.change(length,{target:{value:'7'}});fireEvent.blur(length);
 expect(useStructureDraft.getState().draft?.basis.clips[0].length).toBe(20160*7);
 // The saved rest remains four beats; shortening the pattern made the draft tail five.
 expect(clip.children[1]).toEqual({id:'tail',restTicks:20160*4});
 const restHandle=screen.getByRole('separator',{name:'Length: Rest'}),restNode=restHandle.closest<HTMLElement>('[data-structure-node]')!;
 expect(parseFloat(restHandle.style.left)).toBeLessThan(parseFloat(restNode.style.width)-10);
 fireEvent.keyDown(restHandle,{key:'ArrowLeft'});
 expect(useStructureDraft.getState().draft?.roots.slice(-1)[0]?.restTicks).toBe(20160*3.75);
 fireEvent.click(structureSaveButton());
 await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 const saved=useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips[0];
 expect(saved.length).toBe(20160*7);expect(saved.children.slice(-1)[0]).toMatchObject({restTicks:20160*3.75});
 act(()=>arrangementHistoryStep(false));expect(useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips[0].length).toBe(clip.length);
 act(()=>arrangementHistoryStep(true));expect(useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips[0]).toEqual(saved);
});

it('removes a trailing rest and saves after trimming an existing structure draft',async()=>{
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 const patternHandle=screen.getAllByRole('separator').find(el=>el.getAttribute('aria-label')?.endsWith(' right'))!;
 fireEvent.keyDown(patternHandle,{key:'ArrowLeft'});
 fireEvent.keyDown(screen.getByRole('separator',{name:'Length: right'}),{key:'ArrowLeft'});
 const rest=screen.getAllByRole('button').find(b=>b.title==='Rest')!;
 fireEvent.keyDown(rest,{key:'Delete'});
 fireEvent.click(structureSaveButton());
 await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 expect(screen.queryByRole('alert')).toBeNull();
 expect(useAppStore.getState().sequencer.clipArrangement!.lanes[0].clips[0].length).toBe(20160*7.75);
});

it('accounts for scrolling during resize and keeps one undo step',()=>{
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent);HTMLElement.prototype.setPointerCapture=vi.fn();
 const handle=screen.getAllByRole('separator').find(el=>el.getAttribute('aria-label')?.endsWith(' right'))!;
 const node=handle.closest<HTMLElement>('[data-structure-node]')!,viewport=document.querySelector<HTMLElement>('[data-arranger-viewport]')!;
 const width=parseFloat(node.style.width);
 fireEvent.pointerDown(handle,{button:0,clientX:300});
 fireEvent.scroll(viewport,{target:{scrollLeft:width/8}});
 fireEvent.pointerMove(viewport,{clientX:300-width*3/8});
 expect(parseFloat(node.style.width)).toBe(width*3/4);expect(screen.getByRole('status').textContent).toBe('Length: 3 master beats');
 fireEvent.pointerUp(viewport,{clientX:300-width*3/8});expect(useStructureDraft.getState().draft?.cursor).toBe(1);
});

it('does not crop an oversized rest from a simple handle click',()=>{
 const s=structuredClone(useAppStore.getState().sequencer),clip=s.clipArrangement!.lanes[0].clips[0];
 clip.children=[clip.children[0],{id:'tail',restTicks:20160*4}];clip.length=20160*6;useAppStore.setState({sequencer:s});
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);fireEvent.click(screen.getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent);HTMLElement.prototype.setPointerCapture=vi.fn();
 const handle=screen.getByRole('separator',{name:'Length: Rest'}),viewport=document.querySelector<HTMLElement>('[data-arranger-viewport]')!;
 fireEvent.pointerDown(handle,{button:0,clientX:300});fireEvent.pointerUp(viewport,{clientX:300});fireEvent.click(viewport);
 expect(useStructureDraft.getState().draft).toBeNull();expect(useAppStore.getState().sequencer).toBe(s);
});

it('previews and applies repeats at the unsaved Drummer length in a new clip', async () => {
 const state=structuredClone(useAppStore.getState().sequencer);
 const drum=defaultDrummerSequencerTrack();
 drum.padLoopEnabled=true;
 drum.padLoopPattern={groups:[],superGroups:[],rootSequence:[{type:'pad',padIndex:0}]};
 state.drummerTracks=[drum];
 state.clipArrangement=migrateClipArrangement(state).model!;
 const model=state.clipArrangement, lane=model.lanes.find(l=>l.source==='drummer')!;
 lane.cycleTicks=null;
 const [clip]=lane.clips.splice(0);
 clip.mode='once';
 clip.start=16*20160;
 clip.length=16*20160;
 clip.children.push({id:'tail',restTicks:12*20160});
 model.end=32*20160;
 useAppStore.setState({sequencer:state});
 stageArrangement({...model,lanes:model.lanes.map(l=>l===lane?{...lane,clips:[clip]}:l)});
 render(<ClipPerformance language="english" renderEditor={()=>null}/>);
 const row=document.querySelector<HTMLElement>(`[data-clip-lane="${lane.id}"]`)!;
 fireEvent.click(within(row).getByRole('button',{expanded:false,name:/▸/}));
 vi.stubGlobal('PointerEvent',MouseEvent);
 HTMLElement.prototype.setPointerCapture=vi.fn();
 const viewport=document.querySelector<HTMLElement>('[data-arranger-viewport]')!;
 const handle=()=>within(row).getByRole('button',{name:'Drag to repeat'});
 const widths=()=>Array.from(row.querySelectorAll<HTMLElement>('[data-structure-node]')).map(n=>parseFloat(n.style.width));
 expect(widths()[0]).toBe(160);
 fireEvent.pointerDown(handle(),{button:0,clientX:100});
 fireEvent.pointerMove(viewport,{clientX:260});
 expect(widths().slice(0,2)).toEqual([160,160]);
 fireEvent.pointerCancel(viewport);
 act(()=>{
   openClipEditor({laneId:lane.id,clipId:clip.id,pass:0,path:[clip.children[0].id]});
   const app=useAppStore.getState(), pattern=app.clipDrafts[app.clipEditingKey!].definition;
   if(pattern.kind!=='pattern'||pattern.source!=='drummer')throw Error('Expected drum pattern');
   updateClipDraft({...pattern,payload:{...pattern.payload,lengthBeats:2,stepCount:8}});
 });
 const drafts=useAppStore.getState().clipDrafts;
 expect(widths()[0]).toBe(80);
 fireEvent.pointerDown(handle(),{button:0,clientX:100});
 fireEvent.pointerMove(viewport,{clientX:180});
 expect(widths().slice(0,2)).toEqual([80,80]);
 fireEvent.pointerCancel(viewport);
 expect(useAppStore.getState().clipDrafts).toBe(drafts);
 expect(widths()).toEqual([80,480]);
 fireEvent.pointerDown(handle(),{button:0,clientX:100});
 fireEvent.pointerMove(viewport,{clientX:260});
 expect(widths().slice(0,3)).toEqual([80,80,80]);
 fireEvent.pointerUp(viewport,{clientX:260});
 expect(widths().slice(0,3)).toEqual([80,80,80]);
 expect(useAppStore.getState().sequencer.clipArrangement).toBe(model);
 act(()=>arrangementHistoryStep(false));
 expect(widths()).toEqual([80,480]);
 act(()=>arrangementHistoryStep(true));
 fireEvent.click(structureSaveButton());
 await waitFor(()=>expect(useStructureDraft.getState().draft).toBeNull());
 const saved=useAppStore.getState().sequencer.clipArrangement!.lanes.find(l=>l.id===lane.id)!;
 expect(saved.clips[0].children.filter(item=>'definitionId' in item)).toHaveLength(3);
 expect(widths().slice(0,3)).toEqual([80,80,80]);
});
