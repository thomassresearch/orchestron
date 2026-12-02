import { expect, it } from 'vitest';
import { defaultSequencerState } from '../../store/appStoreModel';
import { independentClips } from './clipboard';
import { placementView } from './finitePlacements';
import { QUARTER_TICKS as Q, clipWindows, resolveClip, validateArrangement, type ClipArrangement, type ContentItem } from './model';
import { updateClip } from './operations';
import { editLargePlacementRange, editTailPlacementRange } from './placementRange';
import { logicalRepeatIndex, transposePlans } from './transposeModel';
import { offsetAt } from './transposition';
import { runtimeSchedule } from './runtime';
import { applyStructure, beginStructure, prepareStructure, type StructureCommand } from './structure';

function song() {
  const state = defaultSequencerState(), track = state.tracks[0], id = track.id;
  const model: ClipArrangement = {version:1, revision:0, end:4*Q, lanes:[{id,source:'sequencer',cycleTicks:null,
    definitions:[{id:'bass',kind:'pattern',name:'Bass',source:'sequencer',revision:0,payload:{...track.pads[0],lengthBeats:4}}],
    clips:[{id:'intro',name:'Intro',mode:'once',start:0,offset:0,length:4*Q,children:[{id:'bar',definitionId:'bass'}]}]}]};
  return {model,state,id};
}
const definitionIds = (items:ContentItem[]) => items.map(i => 'definitionId' in i ? i.definitionId : null);
function edit(model:ClipArrangement, clipId:string, command:StructureCommand) {
  const draft = beginStructure(model,model.lanes[0].id,clipId,0);
  return prepareStructure(model,applyStructure(draft,command,{},model),'local',{}).model;
}

it('varies the last three linked placements of a copied bass ending and keeps the original section intact', () => {
  const {model}=song(), lane=model.lanes[0], first=lane.clips[0];
  model.version=8;
  first.children=[{id:'bar',definitionId:'bass',mode:'loop'}];
  first.length=16*Q;
  lane.clips.push({...first,id:'ending',start:first.length,children:[{id:'ending-bar',definitionId:'bass',mode:'loop'}]});
  model.clipGroups=[{id:'section',label:'Bass sections',memberIds:['intro','ending']}];
  model.end=32*Q;
  const view=placementView(model,{}), clip=view.lanes[0].clips[1];
  expect(clip.children).toHaveLength(4);
  const varied=edit(view,clip.id,{kind:'vary',parent:[],ids:clip.children.slice(1).map(n=>n.id),suffix:'variation'});
  const ending=varied.lanes[0].clips[1], refs=definitionIds(ending.children);
  expect(refs).toEqual(['bass',refs[1],refs[1],refs[1]]);
  expect(refs[1]).not.toBe('bass');
  expect(definitionIds(varied.lanes[0].clips[0].children)).toEqual(Array(4).fill('bass'));
  expect(varied.clipGroups).toEqual(model.clipGroups);
  const grouped=edit(varied,clip.id,{kind:'group',level:'group',name:'Outro',parent:[],ids:ending.children.map(n=>n.id)});
  expect(grouped.lanes[0].definitions.find(d=>d.name==='Outro')).toMatchObject({kind:'group',children:refs.map(definitionId=>({definitionId}))});
  expect(model.lanes[0].clips[1].children).toHaveLength(1);
});

it('fills a cropped final placement against the next clip and only reveals its retained ending on extension', () => {
  const {model,id}=song(), lane=model.lanes[0], clip=lane.clips[0];
  clip.length=10*Q;model.end=14*Q;
  lane.clips.push({...clip,id:'chorus',start:10*Q,length:4*Q,children:[{id:'other',definitionId:'bass'}]});
  const filled=edit(model,'intro',{kind:'repeat',parent:[],ids:['bar'],count:'fill'});
  const filledLane=filled.lanes[0], ending=filledLane.clips[0];
  expect(ending.length).toBe(10*Q);
  expect(definitionIds(ending.children)).toEqual(['bass','bass','bass']);
  expect(resolveClip(filledLane,ending,0,14*Q).map(s=>s.length/Q)).toEqual([4,4,2]);
  const moved=updateClip(filled,id,'chorus',{start:20*Q});
  const resized=updateClip(moved,id,'intro',{length:18*Q});
  expect(resolveClip(resized.lanes[0],resized.lanes[0].clips[0],12*Q,18*Q)).toEqual([]);
});

it('seeks, varies and groups distant placements without expanding the unselected bars', () => {
  const {model,id,state}=song();
  const repeated=edit(model,'intro',{kind:'repeat',parent:[],ids:['bar'],count:100000});
  const clip=repeated.lanes[0].clips[0], root=clip.children[0].id;
  expect(clip).toMatchObject({placementCount:100000,length:400000*Q});
  expect(clip.children).toHaveLength(1);
  const repeatAgain: StructureCommand = {kind:'repeat',parent:[],ids:[root],count:3};
  const earlier = beginStructure(repeated,id,clip.id,99996);
  expect(applyStructure(earlier,repeatAgain,{},repeated)).toBe(earlier);
  const last = beginStructure(repeated,id,clip.id,99999);
  const extended = prepareStructure(repeated,applyStructure(last,repeatAgain,{},repeated),'local',{}).model;
  expect(extended.lanes[0].clips[0]).toMatchObject({placementCount:100002,length:400008*Q});
  expect(runtimeSchedule({...state,clipArrangement:repeated},repeated.lanes[0])).toMatchObject({version:4,clips:[{placement_count:100000}]});
  const range={first:{pass:99995,id:root},last:{pass:99997,id:root}};
  for(const command of [{kind:'varyRepetitions',suffix:'variation',range},{kind:'groupRepetitions',level:'group',name:'Turnaround',range}] as const){
    const changed=editLargePlacementRange(repeated,id,clip.id,command,{});
    const lane=changed.lanes[0];
    expect(clipWindows(lane)).toHaveLength(1);
    expect(lane.clips).toHaveLength(3);
    expect(lane.clips.map(c=>c.children.length)).toEqual([1,1,1]);
    const at=(pass:number)=>lane.clips.flatMap(c=>resolveClip(lane,c,pass*4*Q,pass*4*Q+1))[0].definition?.name;
    expect([at(99994),at(99998)]).toEqual(['Bass','Bass']);
    expect(at(99996)).toBe(command.kind==='varyRepetitions'?'Bass variation 1':'Bass');
    validateArrangement(changed);
  }
});

it('detaches selected clips with a single copy of their nested definitions and pitch profile', () => {
  const {model,state}=song(), lane=model.lanes[0];
  model.version=8; model.end=12*Q;
  lane.transposeProfiles=[{id:'pitch',revision:0,plan:{base:{chromaticSemitones:2,diatonicSteps:0},repetitions:[]}}];
  lane.definitions[0].transposeProfileId='pitch';
  lane.definitions.push({id:'riff',kind:'group',name:'Riff',revision:0,children:[{id:'note',definitionId:'bass'}]});
  lane.clips = [0,1,2].map(i=>({...lane.clips[0],id:'c'+i,start:i*4*Q,children:[{id:'g'+i,definitionId:'riff'}]}));
  model.clipGroups=[{id:'ending',label:'Ending',memberIds:['c1','c2']}];
  const detached=independentClips(model,state,new Set(['c1','c2'])), next=detached.lanes[0];
  const ids=next.clips.map(c=>definitionIds(c.children)[0]);
  expect(ids[0]).toBe('riff');expect(ids[1]).not.toBe('riff');expect(ids[1]).toBe(ids[2]);
  expect(next.definitions).toHaveLength(4);
  expect(next.transposeProfiles).toHaveLength(2);
  expect(detached.clipGroups).toEqual(model.clipGroups);
});

it('groups and varies a nested legacy suffix across placements without changing its timing or inherited pitch', () => {
  const {model,id}=song(), lane=model.lanes[0], clip=lane.clips[0];
  model.version=6;model.end=clip.length=24*Q;
  const pitch=(steps:number)=>({diatonicSteps:0,chromaticSemitones:steps});
  lane.definitions.push({id:'phrase',kind:'group',name:'Verse',revision:0,children:[
    {id:'lead-in',restTicks:4*Q},{id:'last-bass',definitionId:'bass',mode:'loop'}]});
  clip.children=[{id:'verse',definitionId:'phrase',transpose:{base:pitch(2),repetitions:[]}}];
  clip.transposePlacements=[{path:['verse','last-bass'],plan:{base:pitch(0),repetitions:[]},
    loopPlan:{base:pitch(1),repetitions:[{index:3,offset:pitch(4)}]}}];
  const view=placementView(model,{});
  const notes=(m:ClipArrangement)=>m.lanes[0].clips.flatMap(c=>resolveClip(m.lanes[0],c,0,m.end).filter(s=>s.definition).map(s=>[
    s.start,s.length,transposePlans(m.lanes[0],c,s.path,s.loopIteration).reduce((n,p)=>n+offsetAt(p,logicalRepeatIndex(m.lanes[0],c,s.path,s.pass)).chromaticSemitones,0)]));
  const range={first:{pass:2,id:'last-bass'},last:{pass:3,id:'last-bass'}};
  for(const action of [{kind:'varyRepetitions',suffix:'variation',range},{kind:'groupRepetitions',level:'group',name:'Break',range}] as const){
    const changed=editTailPlacementRange(view,id,clip.id,action,{});
    expect(notes(changed)).toEqual(notes(model));
    expect(clipWindows(changed.lanes[0])).toHaveLength(1);
    const which=(beat:number)=>changed.lanes[0].clips.flatMap(c=>resolveClip(changed.lanes[0],c,beat*Q,beat*Q+1))[0].definition!.name;
    expect([which(8),which(12),which(16),which(20)]).toEqual(action.kind==='varyRepetitions'?['Bass','Bass variation 1','Bass variation 1','Bass']:Array(4).fill('Bass'));
  }
});
