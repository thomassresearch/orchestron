import { workingArrangement, useArrangementEdits } from "../../lib/clipArranger/editSession";
import { useState } from 'react';
import type { GuiLanguage } from '../../types';
import { useAppStore } from '../../store/useAppStore';
import { definitionAt } from '../../lib/clipArranger/operations';
import { readTransposePlan, transposeFingerprint } from '../../lib/clipArranger/transposeEdits';
import { addOffsets, offsetAt, ZERO_OFFSET, type PitchOffset } from '../../lib/clipArranger/transposition';
import { logicalRepeatIndex } from '../../lib/clipArranger/transposeModel';
import { arrangementTimings } from '../../lib/clipArranger/migration';
import { clipInput } from "./ClipArranger";
import { clipButtonClass } from "./buttonStyles";
import { hasPitch, rootDisplay, transposeLevels } from "../../lib/clipArranger/transposeDisplay";
import { transposeCopy, pitchLabel } from './transposeCopy';
import { useTransposeStatus } from '../../lib/clipArranger/transposeStatus';
import { buildSequencerStepChordMidiNotes } from '../../lib/sequencer';
import { transposePitch } from '../../lib/clipArranger/transposition';
import { resolveContent, type OccurrenceTarget } from '../../lib/clipArranger/model';
import { draftKey } from '../../lib/clipArranger/editorAdapter';

function PendingTranspose({laneId,language}:{laneId:string;language:GuiLanguage}) {
  const pending=useTransposeStatus(s=>s.byLane[laneId]);
  const at=useAppStore(s=>s.sequencerRuntime.transportSubunit),running=useAppStore(s=>s.sequencerRuntime.isPlaying);
  const c=transposeCopy(language);
  const sequencer=useAppStore(s=>s.sequencer),model=useArrangementEdits(s=>s.session?.model) ?? sequencer.clipArrangement;
  const lane=model?.lanes.find(l=>l.id===laneId),clip=lane?.clips.find(clip=>clip.id===pending?.clip_id);
  const leaf=lane&&clip&&pending?resolveContent(lane,clip.children,arrangementTimings(sequencer)[lane.id])[pending.leaf_index]:undefined;
  const index=pending?.loop_iteration ?? (lane&&clip&&leaf?.definition&&pending?logicalRepeatIndex(lane,clip,leaf.path,pending.logical_pass-(clip.repeatIndexBase??0)):pending?.logical_pass??0);
  return pending&&running&&at<pending.at_subunit?<p role="status" className="text-amber-200">{c.pending}: {clip?.name??''} · {c.repeat} {index+1} · #{pending.leaf_index+1}</p>:null;
}

export function TransposeInspector({ language, target }: { language: GuiLanguage; stopAudition: () => Promise<void>; target?: OccurrenceTarget; onSaved?: () => void }) {
  const sequencer = useAppStore(s => s.sequencer), clipDrafts = useAppStore(s => s.clipDrafts), editingKey = useAppStore(s => s.clipEditingKey);
  const key = target ? draftKey({target}) : editingKey;
  const state = { sequencer, clipDrafts }, model = useArrangementEdits(s=>s.session?.model) ?? workingArrangement(sequencer);
  const draft = key ? state.clipDrafts[key] : undefined, lane = model?.lanes.find(l => l.id === draft?.target.laneId);
  const loopIteration = (target ?? draft?.target)?.loopIteration;
  const [zeroUnit, setZeroUnit] = useState<keyof PitchOffset>('chromaticSemitones');
  const [empty, setEmpty] = useState(false);
  const [error, setError] = useState('');
  if (!draft || !key || !lane || !model || !['sequencer','score','arpeggiator'].includes(lane.source)) return null;
  const clip = lane.clips.find(c => c.id === draft.target.clipId);
  if (!clip) return null;
  const c = transposeCopy(language), definition = draft.definition;
  const scope = loopIteration === undefined ? 'placement' : 'loop';
  let saved, levels, index;
  // A provisional duplicate can be visible before its path exists in the working model.
  try {
    index = loopIteration ?? logicalRepeatIndex(lane, clip, draft.target.path, draft.target.pass);
    saved = readTransposePlan(model, draft.target, scope);
    levels = transposeLevels(lane, clip, draft.target);
  } catch { return null; }
  const existing = draft.transposeEdits?.find(e => e.scope === scope);
  const original = levels[levels.length - 1];
  const prior = offsetAt(saved, index);
  // Keep shared and parent plans intact. The occurrence stores just the difference
  // needed to reach the requested level total, including for imported projects.
  const fixed = {
    diatonicSteps: original.diatonicSteps - prior.diatonicSteps,
    chromaticSemitones: original.chromaticSemitones - prior.chromaticSemitones
  };
  const local = addOffsets([fixed, offsetAt(existing?.plan ?? saved, index)]);
  levels[levels.length - 1] = local;
  const effective = addOffsets(levels);
  const display = rootDisplay(effective, definition);
  const mixed = !!(local.diatonicSteps && local.chromaticSemitones);
  const component = local.diatonicSteps ? 'diatonicSteps' : local.chromaticSemitones ? 'chromaticSemitones' : zeroUnit;
  const value = local[component];
  const setValue = (amount: number, unit = component) => {
    const requested = {...ZERO_OFFSET, [unit]: amount};
    const offset = {
      diatonicSteps: requested.diatonicSteps - fixed.diatonicSteps,
      chromaticSemitones: requested.chromaticSemitones - fixed.chromaticSemitones
    };
    if (!Number.isInteger(amount) || Math.abs(amount) > 127 || Object.values(offset).some(n => Math.abs(n) > 127)) {
      setError(c.limit);
      return;
    }
    setEmpty(false);
    setError('');
    setZeroUnit(unit);
    const edits = (draft.transposeEdits ?? []).filter(e => e.scope !== scope);
    if (offset.diatonicSteps !== prior.diatonicSteps || offset.chromaticSemitones !== prior.chromaticSemitones) {
      const repetitions = saved.repetitions.filter(e => e.index !== index);
      if (offset.diatonicSteps !== saved.base.diatonicSteps || offset.chromaticSemitones !== saved.base.chromaticSemitones) {
        repetitions.push({index, offset});
        repetitions.sort((a,b) => a.index - b.index);
      }
      edits.push({scope, occurrenceOnly:true, plan: {...saved, repetitions}, fingerprint: existing?.fingerprint ?? transposeFingerprint(model, draft.target)});
    } else if (!existing) return;
    useAppStore.setState({clipDrafts: {...clipDrafts, [key]: {...draft, transposeEdits: edits}}});
  };
  const pitches = definition.kind==='pattern' && definition.source==='score' ? definition.payload.notes.map(n=>n.pitch)
    : definition.kind==='pattern' && definition.source==='sequencer' ? definition.payload.steps.flatMap(s=>s.hold?[]:buildSequencerStepChordMidiNotes(s.note,s.chord,definition.payload.scaleRoot,definition.payload.mode)) : [];
  const theory = definition.kind==='pattern' && 'scaleRoot' in definition.payload ? definition.payload : null;
  const omitted = theory ? pitches.filter(p=>transposePitch(p,theory.scaleRoot,theory.mode,effective)===null).length : 0;
  const units = {chromaticSemitones: c.chromatic, diatonicSteps: c.diatonic};
  const inherited = levels.slice(0,-1).some(hasPitch);
  return <fieldset className="mb-3 min-w-0 max-w-full space-y-3 break-words rounded-lg border border-indigo-700 bg-indigo-950/20 p-3 text-xs">
    <legend className="max-w-full px-1 font-semibold text-indigo-200">{c.title} · {definition.name}</legend>
    <div className="flex flex-wrap items-center justify-center gap-2">
      <button type="button" className={clipButtonClass("edit")} aria-label="−1" onClick={()=>setValue(value-1)}>−</button>
      <input type="number" min={-127} max={127} step={1} className={clipInput+" w-20 text-center"} aria-label={units[component]} value={empty ? '' : value}
        onBlur={()=>setEmpty(false)}
        onChange={e=>{if (!e.currentTarget.value) setEmpty(true); else setValue(e.currentTarget.valueAsNumber);}} />
      <button type="button" className={clipButtonClass("edit")} aria-label="+1" onClick={()=>setValue(value+1)}>+</button>
      <button type="button" className={clipButtonClass("edit")} onClick={()=>setValue(0)}>{c.reset}</button>
    </div>
    <div className="flex flex-wrap justify-center gap-1">
      {(['chromaticSemitones','diatonicSteps'] as const).map(unit =>
        <button key={unit} type="button" aria-pressed={unit===component} className="rounded border border-indigo-400/50 px-3 py-1.5 text-indigo-100 hover:bg-indigo-800 aria-pressed:border-indigo-300 aria-pressed:bg-indigo-600"
          onClick={()=>{if(unit!==component)setValue(value, unit);}}>{units[unit]}</button>)}
    </div>
    {mixed && <p className="text-amber-200">{pitchLabel(local,c)}. {c.mixed}</p>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    <dl className="space-y-1 tabular-nums">
      {levels.length > 1 && levels.map((pair,i)=>{
        const selected = i===levels.length-1;
        const owner = selected ? definition : definitionAt(lane,{...draft.target,path:draft.target.path.slice(0,i+1)});
        return <div key={i} className={'flex justify-between gap-2 '+(selected?'text-indigo-200':'text-slate-300')}>
          <dt>{owner.name}</dt><dd className="shrink-0">{pitchLabel(pair,c)}</dd>
        </div>;
      })}
      <div className="flex flex-wrap justify-between gap-1 border-t border-indigo-700 pt-2 font-semibold text-indigo-100">
        <dt>{inherited && 'Σ '}{c.effective}</dt><dd aria-live="polite">{pitchLabel(display,c)}</dd>
      </div>
    </dl>
    {theory && <p className="text-slate-400">{c.root} · {theory.scaleRoot} {theory.mode}</p>}
    {omitted>0 && <p className="text-amber-200">{c.omitted}: {omitted}</p>}
    <PendingTranspose laneId={lane.id} language={language}/>
    <p className="text-slate-400">{c.help} {lane.source==='arpeggiator'?c.arp:''}</p>
    {existing && <p className="text-amber-200">{c.draft}</p>}
  </fieldset>;
}
