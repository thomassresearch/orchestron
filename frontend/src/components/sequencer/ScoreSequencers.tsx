import { confirmTrackDelete } from "../../lib/confirmTrackDelete";
import { retainLyrics } from "../../lib/singer";
import { confirmDelete } from "../../lib/confirmDelete";
import { PatternSettings, usePatternEditor } from "./PatternEditor";
import { MarkovGenerator } from "./MarkovGenerator";
import { ClipEditingContext, useSinglePatternEditor } from "../clipArranger/context";
import { memo, useContext, useEffect, useMemo, useState } from "react";
import { ScoreTransportContext } from "./ScoreTransportContext";
import type { GuiLanguage, HelpDocId, ScorePadState, ScoreTrackState, SequencerState, SequencerTimingConfig } from "../../types";
import { useAppStore } from "../../store/useAppStore";
import { MIDI_CHANNELS, midiChannelOptionLabel } from "../../lib/midiControllerChannels";
import { noteLaneOwnerId } from "../../lib/clipArranger/instrumentLanes";
import { addScoreTrack, copyScorePad, removeScoreTrack, selectScorePad, updateScoreTrack } from "../../store/scoreActions";
import { normalizeSequencerTiming } from "../../store/appStoreModel";
import { scoreBeatTicks, scoreHasContent, scoreLengthTicks } from "../../lib/scoreSequencer";
import { arrangerTransportExtent } from "../../lib/arrangerTransport";
import { linkedModeForScaleType, linkedScaleTypeForMode, transposeSequencerNoteByScaleDegree, SEQUENCER_MODE_OPTIONS, SEQUENCER_SCALE_OPTIONS } from "../../lib/sequencer";
import { CollapsiblePanel } from "../CollapsiblePanel";
import { HelpIconButton } from "../HelpIconButton";
import { PerformanceDeviceName } from "./PerformanceDeviceName";
import { PatternWorkspace } from "./PatternWorkspace";
import { SequencerTimingControls } from "./SequencerTimingControls";
import { usePerformanceEditorState } from "./PerformanceEditorState";
import { ArrangerSpeaker } from "./ArrangerSpeaker";
import { ScoreEditor } from "./ScoreEditor";
import { scoreCopy } from "./scoreCopy";
import { MODE_LABELS, SCALE_TYPE_LABELS } from "./sequencerUiCopy";
import { ARRANGEMENT_ITEM_MIME, beginArrangementDrag, endArrangementDrag } from "../../lib/arrangementDrag";
import { sequencerEditingView } from "../../store/sequencerEdits";

const button = "rounded border border-slate-600 bg-slate-900 px-2 py-1 text-xs text-slate-200 hover:border-cyan-300 disabled:opacity-40";
const input = "rounded border border-slate-600 bg-slate-950 px-2 py-1 text-xs text-slate-200";

export function ScoreSequencers({ sequencer, language, collapsed, onCollapse, readPosition, onHelpRequest }: {
  sequencer: SequencerState; language: GuiLanguage; collapsed: boolean; onCollapse: (value: boolean) => void; readPosition?: () => number | null;
  onHelpRequest?: (id: HelpDocId) => void;
}) {
  const clipEditing = useContext(ClipEditingContext);
  const singlePattern = useSinglePatternEditor();
  const c = scoreCopy(language);
  const selections = useAppStore(s => s.sequencerEditingPads);
  const editing = clipEditing ? sequencer : sequencerEditingView(sequencer, selections);
  const compact = usePatternEditor();
  const help = onHelpRequest && <HelpIconButton guiLanguage={language} onClick={() => onHelpRequest("sequencer_score_sequencer")} />;
  const cards = editing.scoreTracks.map(track => <ScoreCard key={track.id} track={track} language={language} readPosition={readPosition}
    soundingPad={sequencer.scoreTracks.find(t => t.id === track.id)?.activePad ?? 0} running={sequencer.isPlaying && track.enabled} />);
  if (compact) return <><PatternSettings>{help}</PatternSettings>{cards}</>;
  return <CollapsiblePanel unmountOnCollapse title={c.title} collapsed={collapsed} onCollapsedChange={onCollapse}
    className="mt-4 rounded-xl border border-indigo-800/60 bg-slate-950/85 p-3" titleClassName="text-indigo-200"
    help={help}
    actions={!singlePattern && <button type="button" className="rounded-md border border-accent/60 bg-accent/15 px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-accent transition hover:bg-accent/25 disabled:cursor-not-allowed disabled:opacity-50" disabled={sequencer.scoreTracks.length >= 16} onClick={() => { addScoreTrack(c.name); onCollapse(false); }}>{c.add}</button>}>
    {cards}
  </CollapsiblePanel>;
}

const ScoreCard = memo(function ScoreCard({ track, language, readPosition, soundingPad, running }: {
  track: ScoreTrackState; language: GuiLanguage; readPosition?: () => number | null; soundingPad: number; running: boolean;
}) {
  const clipEditing = useContext(ClipEditingContext);
  const singlePattern = useSinglePatternEditor();
  const compact = usePatternEditor();
  const bindings = useAppStore(s => s.sequencerInstruments);
  const patches = useAppStore(s => s.patches);
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const engineRunning = useAppStore(s => s.activeSessionState === "running");
  const instrumentId = useAppStore(s => noteLaneOwnerId(track.id, s.sequencer, s.sequencerInstruments));
  const c = scoreCopy(language), transport = useContext(ScoreTransportContext);
  const [error, setError] = useState<string | null>(null);
  const clipKey = useAppStore(s => s.clipEditingKey);
  const padIndex = track.activePad, pad = track.pads[padIndex];
  const signature = (p: ScorePadState) => JSON.stringify([p.notes, p.lengthBeats, p.scaleRoot, p.scaleType, p.mode, p.vocals]);
  const basis = useMemo(() => signature(pad), [pad]);
  const [history, setHistory] = usePerformanceEditorState<{ past: ScorePadState[]; future: ScorePadState[]; basis?: string }>(`device:${track.id}`, `scoreHistory:${clipEditing ? clipKey : padIndex}`, { past: [], future: [] });
  useEffect(() => { if (history.basis && history.basis !== basis) setHistory({ past: [], future: [], basis }); }, [basis, history.basis, setHistory]);
  const attempt = (fn: () => void) => { try { fn(); setError(null); return true; } catch (e) { setError(`${c.error}: ${String(e)}`); return false; } };
  const changePad = (next: ScorePadState) => attempt(() => {
    if (next === pad) return;
    updateScoreTrack(track.id, t => ({ ...t, pads: t.pads.map((p, i) => i === padIndex ? next : p) }));
    if (!clipEditing) setHistory(h => ({ past: [...h.past, pad].slice(-25), future: [], basis: signature(next) }));
  });
  const historyStep = (redo = false) => attempt(() => {
    const source = redo ? history.future : history.past, next = source[source.length - 1]; if (!next) return;
    updateScoreTrack(track.id, t => ({ ...t, pads: t.pads.map((p, i) => i === padIndex ? next : p) }));
    setHistory(redo ? { past: [...history.past, pad].slice(-25), future: source.slice(0, -1), basis: signature(next) }
      : { past: source.slice(0, -1), future: [...history.future, pad].slice(-25), basis: signature(next) });
  });
  const timing = (value: Partial<SequencerTimingConfig>) => attempt(() => updateScoreTrack(track.id, t => {
    const next = normalizeSequencerTiming({ ...t.timing, ...value });
    return { ...t, timing: next, pads: t.pads.map(p => ({ ...p, stepCount: p.lengthBeats * next.stepsPerBeat })) };
  }));
  const setSubdivision = (stepsPerBeat: number) => timing({ stepsPerBeat: stepsPerBeat as SequencerTimingConfig["stepsPerBeat"] });
  const duration = scoreLengthTicks(pad, track.timing);
  const hidden = pad.notes.filter(n => n.startTicks >= duration || n.startTicks + n.durationTicks > duration).length;
  const transpose = (direction: -1 | 1, octave: boolean) => changePad({ ...pad, notes: pad.notes.map(n => {
    let pitch = n.pitch;
    if (octave) pitch += direction * 12;
    else pitch = transposeSequencerNoteByScaleDegree(pitch, pad.scaleRoot, pad.mode, direction);
    return { ...n, pitch: Math.max(0, Math.min(127, pitch)) };
  }) });
  return <article className="mb-3 space-y-3 rounded-lg border border-slate-700 bg-slate-900/60 p-3" data-score-track={track.id}
    onKeyDown={e => { if ((e.target as Element).closest("input,select,textarea")) return;
      if (!clipEditing && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); e.stopPropagation(); historyStep(e.shiftKey); }
    }}>
    <PatternSettings>
    <div className="flex flex-wrap items-center gap-3">
      <PerformanceDeviceName kind="scoreTracks" device={track} fallback={c.name} sequencer={useAppStore.getState().sequencer} guiLanguage={language} onRename={useAppStore.getState().renamePerformanceDevice} />
      <button hidden={singlePattern} className={`${button} ${running ? "!border-amber-500" : "!border-cyan-500"}`} onClick={() => void transport?.play(track.id, !running).catch(e => setError(String(e)))}>{running ? c.stop : c.play}</button>
      <button hidden={singlePattern} type="button" onClick={() => confirmTrackDelete(track.id, c.remove, track.name, () => removeScoreTrack(track.id))}
        className="ml-auto rounded-md border border-rose-500/60 bg-rose-500/15 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50">{c.remove}</button>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      {!instrumentId && <label className="text-xs text-slate-400">{c.channel} <select className={input} disabled={engineRunning} value={track.midiChannel} onChange={e => attempt(() => updateScoreTrack(track.id, t => ({ ...t, midiChannel: Number(e.target.value) })))}>{MIDI_CHANNELS.map(ch => <option key={ch} value={ch}>{midiChannelOptionLabel(ch, bindings, patches, arps)}</option>)}</select></label>}
      <label className="text-xs text-slate-400">{c.scale} <select className={input} value={`${pad.scaleRoot}:${pad.scaleType}`} onChange={e => {
        const option = SEQUENCER_SCALE_OPTIONS.find(o => o.value === e.target.value); if (option) changePad({ ...pad, scaleRoot: option.root, scaleType: option.type, mode: linkedModeForScaleType(option.type) ?? pad.mode });
      }}>{SEQUENCER_SCALE_OPTIONS.map(o => <option key={o.value} value={o.value}>{`${o.root} ${SCALE_TYPE_LABELS[language][o.type]}`.trim()}</option>)}</select></label>
      <label className="text-xs text-slate-400">{c.mode} <select className={input} value={pad.mode} onChange={e => { const mode = e.target.value as ScorePadState["mode"]; changePad({ ...pad, mode, scaleType: linkedScaleTypeForMode(mode) }); }}>{SEQUENCER_MODE_OPTIONS.map(o => <option key={o.value} value={o.value}>{MODE_LABELS[language][o.value]}</option>)}</select></label>
      <label className="text-xs text-slate-400">{c.launch} <select className={input} value={track.launchQuantization} onChange={e => attempt(() => updateScoreTrack(track.id, t => ({ ...t, launchQuantization: e.target.value as "bar" | "score" })))}><option value="bar">{c.bar}</option><option value="score">{c.end}</option></select></label>
    </div>
    <SequencerTimingControls score id={track.id} language={language} timing={track.timing} pads={track.pads} lengthBeats={pad.lengthBeats}
      onMeterNumerator={n => timing({ meterNumerator: n as SequencerTimingConfig["meterNumerator"] })}
      onMeterDenominator={n => timing({ meterDenominator: n as 4 | 8 })} onSubdivision={compact ? undefined : setSubdivision}
      onSpeed={(n, d) => timing({ beatRateNumerator: n as SequencerTimingConfig["beatRateNumerator"], beatRateDenominator: d as SequencerTimingConfig["beatRateDenominator"] })}
      onLength={lengthBeats => changePad({ ...pad, lengthBeats, stepCount: lengthBeats * track.timing.stepsPerBeat })} />
    <div className="flex flex-wrap items-center gap-2">
      <button className={button} onClick={() => attempt(() => { const s = useAppStore.getState().sequencer;
        const beats = Math.ceil(arrangerTransportExtent({ ...s, scoreTracks: s.scoreTracks.filter(t => t.id !== track.id) }) * 2520 / scoreBeatTicks(track.timing) * track.timing.beatRateNumerator / track.timing.beatRateDenominator);
        if (beats > 8192) throw new Error("Score capacity exceeded (8192 beats).");
        changePad({ ...pad, lengthBeats: Math.max(1, beats), stepCount: Math.max(1, beats) * track.timing.stepsPerBeat });
      })}>{c.match}</button>
      <MarkovGenerator id={track.id} name={track.name} language={language} timing={track.timing} padIndex={padIndex}
        pattern={{source: "score", payload: pad}} onScoreApply={next => changePad(pad.vocals ? retainLyrics({ ...next, vocals: pad.vocals }) : next)} />
      {!clipEditing && <><button className={button} onClick={() => historyStep()} disabled={!history.past.length}>{c.undo}</button><button className={button} onClick={() => historyStep(true)} disabled={!history.future.length}>{c.redo}</button></>}
      <button className={button} onClick={() => { if (pad.notes.length) confirmDelete(c.clear, pad.notes.length, () => changePad(retainLyrics({ ...pad, notes: [] }))); }}>{c.clear}</button>
      <button className={button} onClick={e => transpose(-1, e.shiftKey)} title={`${c.transpose} − / Shift: −12`}>− ♪</button><button className={button} onClick={e => transpose(1, e.shiftKey)} title={`${c.transpose} + / Shift: +12`}>+ ♪</button>
      {hidden > 0 && <><span className="text-xs text-amber-300">{c.hidden}: {hidden}</span><button className={button} onClick={() => changePad(retainLyrics({ ...pad, notes: pad.notes.filter(n => n.startTicks < duration).map(n => ({ ...n, durationTicks: Math.min(n.durationTicks, duration - n.startTicks) })) }))}>{c.trim}</button></>}
    </div>
    <div className={singlePattern ? "hidden" : "flex flex-wrap items-center gap-2"}>{track.pads.map((p, i) => <div key={i} className="flex items-center gap-1">
      <button className={`${button} ${i === padIndex ? "!ring-1 ring-indigo-300" : ""} ${i === track.queuedPad ? "!border-orange-400" : running && i === soundingPad ? "!border-cyan-300" : ""} ${scoreHasContent(p, track.timing) ? "!bg-emerald-950 !text-emerald-200" : ""}`}
        draggable onDragStart={e => { const item = { type: "pad" as const, padIndex: i }; beginArrangementDrag(track.id, item); e.dataTransfer.setData(ARRANGEMENT_ITEM_MIME, JSON.stringify({ trackId: track.id, item })); e.dataTransfer.effectAllowed = "copy"; }} onDragEnd={endArrangementDrag}
        aria-pressed={i === padIndex} onClick={() => { selectScorePad(track.id, i); if (running && !track.padLoopEnabled) void transport?.queue(track.id, i === soundingPad ? null : i).catch(e => setError(String(e))); }}>#{i + 1}</button>
      <ArrangerSpeaker id={track.id} item={{ type: "pad", padIndex: i }} label={`#${i + 1}`} language={language} />
    </div>)}
      <label className="text-xs text-slate-400">{c.copyPad} <select className={input} value="" onChange={e => { const target = Number(e.target.value); attempt(() => copyScorePad(track.id, padIndex, target)); }}><option value="">—</option>{track.pads.map((_, i) => i !== padIndex && <option key={i} value={i}>#{i + 1}</option>)}</select></label>
    </div>
    <PatternWorkspace track={track} language={language} padHasContent={i => scoreHasContent(track.pads[i], track.timing)}
      onPatternChange={padLoopPattern => attempt(() => updateScoreTrack(track.id, t => ({ ...t, padLoopPattern })))}
      onSourceChange={source => attempt(() => useAppStore.getState().commitArrangerEdit("source", [{ id: track.id, kind: "score", source }]))} />
    </PatternSettings>
    {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
    <ScoreEditor onSubdivision={compact ? setSubdivision : undefined} track={track} padIndex={padIndex} pad={pad} language={language} onCommit={changePad} onError={setError} readPosition={readPosition} soundingPad={soundingPad}
      pastPads={!clipEditing && history.basis === basis ? history.past : undefined} />
  </article>;
});
