import { AutomationControl } from "./AutomationControl";
import { mixKey } from "../lib/liveAutomation";
import { confirmDelete } from "../lib/confirmDelete";
import { useRackSelection } from "./sequencer/useRackSelection";
import { EditorDetails, EditorScope, RetainedScroll, usePerformanceEditorState } from "./sequencer/PerformanceEditorState";
import { RoutingCanvas } from "./RoutingCanvas";
import { MixerFeedbackDiagnostics } from "./MixerFeedbackDiagnostics";
import { HelpIconButton } from "./HelpIconButton";
import { MixerKnob } from "./MixerKnob";
import { SEQUENCER_UI_COPY } from "./sequencer/sequencerUiCopy";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { hasSampleMaps, sampleManifest } from "../lib/samplePlayer";
import { api, isApiError } from "../api/client";
import { audioCopy } from "../lib/audioCopy";
import { groupRackInstruments, type RackInstrumentBindingRow } from "../lib/rackOrdering";
import { MASTER, masterEndpoint, audioGraphDiagnostics, previewAudioFeedback, defaultStrip, mainPorts, mixerMidiChannel, newRoute, outputPorts, stripDestinations, suggestedInterface } from "../lib/audioRouting";
import { editableInsertChain, wireInsertChain } from "../lib/insertRouting";
import { AudioOutputMeter, Gain, InsertBypass, Meter, MixerNumberInput, StripControls, VisibleMeter } from "./MixerStripControls";
import { buildSequencerConfigSnapshot, normalizeSessionInstrumentAssignments } from "../store/appStoreModel";
import { useAppStore } from "../store/useAppStore";
import type { AudioDiagnostic, AudioGraph, AudioRoute, HelpDocId, MixerState, PatchListItem, SequencerInstrumentBinding } from "../types";

type RoutingValidation = {
  graph: AudioGraph;
  mixer: MixerState;
  bindings: SequencerInstrumentBinding[];
  patches: PatchListItem[];
  diagnostics: AudioDiagnostic[];
  error: string | null;
  checking: boolean;
};

const field = "min-w-0 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-xs text-slate-100";
const diagnosticKeys: Record<string, Parameters<ReturnType<typeof audioCopy>>[0]> = { missing_patch: "missing", missing_master: "missing", broken_route: "brokenRoute", feedback: "feedback", no_output_path: "noOutput", no_audio_source: "noInput", parallel_output: "parallelOutput", incomplete_stereo: "incompleteStereo", unconnected_input: "unusedInput", unconnected_output: "unusedOutput" };
const button = "rounded border border-slate-600 px-2 py-1 text-xs hover:bg-slate-700 disabled:opacity-40";
export async function editMixerPatch(patchId: string) {
  await useAppStore.getState().loadPatch(patchId);
  const state = useAppStore.getState();
  if (state.currentPatch.id === patchId && !state.error) state.setActivePage("instrument");
}

export function MixerBody({ onStop, surface, onShowRouting }: {
  onStop: () => void; surface?: "mixer" | "routing"; onShowRouting?: () => void;
}) {
  const stripArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const area = stripArea.current;
    if (!area || typeof ResizeObserver === "undefined") return;
    // Use the laid-out height so intrinsic grid sizing cannot hide a fader mid-drag.
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.contentRect.height;
      area.toggleAttribute("data-short-strips", height <= 130);
      area.toggleAttribute("data-shortest-strips", height <= 75);
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [surface]);
  const graph = useAppStore((s) => s.audioGraph);
  const mixer = useAppStore((s) => s.mixer);
  const bindings = useAppStore((s) => s.sequencerInstruments);
  const patches = useAppStore((s) => s.patches);
  const language = useAppStore((s) => s.guiLanguage);
  const running = useAppStore((s) => s.activeSessionState === "running");
  const notice = useAppStore((s) => s.migrationNotice);
  const syncError = useAppStore((s) => s.mixerSyncError);
  const t = audioCopy(language);
  const { ids, primary: selected, select, picker } = useRackSelection();
  const [target, setTarget] = usePerformanceEditorState("mixer", "target", "");
  const [sourcePort, setSourcePort] = usePerformanceEditorState("mixer", "sourcePort", "");
  const [targetPort, setTargetPort] = usePerformanceEditorState("mixer", "targetPort", "");
  const [purpose, setPurpose] = usePerformanceEditorState<"main" | "send" | "custom">("mixer", "purpose", "main");
  const [stereo, setStereo] = usePerformanceEditorState("mixer", "stereo", true);
  const [processor, setProcessor] = usePerformanceEditorState("mixer", "processor", "");
  const [validation, setValidation] = usePerformanceEditorState<RoutingValidation | null>("mixer", "validation", null);
  const currentValidation = validation?.graph === graph && validation.bindings === bindings &&
    validation.patches === patches && validation.mixer === mixer ? validation : null;
  const diagnostics = currentValidation?.diagnostics ?? [];
  const [diagramOpen, setDiagramOpen] = usePerformanceEditorState("mixer", "details:diagram", surface === "routing");
  const [diagnosticsOpen] = usePerformanceEditorState("mixer", "details:diagnostics", false);
  const inspectRouting = surface === "routing" ? diagramOpen : diagnosticsOpen;
  const localDiagnostics = useMemo(() => inspectRouting ? audioGraphDiagnostics(bindings, patches, graph) :
    previewAudioFeedback(bindings, patches, graph), [inspectRouting, bindings, patches, graph]);
  const localFeedback = localDiagnostics.filter(d => d.code === "feedback");
  const feedback = (diagnostics.some(d => d.code === "feedback") ? diagnostics : localFeedback).filter(d => d.code === "feedback");
  const feedbackRoutes = new Set(feedback.flatMap(d => d.routeIds ?? []));
  const feedbackInstances = new Set(feedback.flatMap(d => d.instanceIds ?? []));
  const [onlyFeedback, setOnlyFeedback] = usePerformanceEditorState("mixer", "onlyFeedback", false);
  const [, setRoutingOpen] = usePerformanceEditorState("mixer", "details:routing", true);
  const diagramRef = useRef<HTMLDivElement>(null);
  const [reveal, setReveal] = usePerformanceEditorState("mixer", "revealFeedback", false);
  useEffect(() => {
    if (!reveal || !diagramRef.current) return;
    diagramRef.current.scrollIntoView?.({ behavior: "smooth", block: "center" });
    setReveal(false);
  }, [reveal, setReveal, surface]);
  const showFeedback = () => { onShowRouting?.(); setRoutingOpen(true); setDiagramOpen(true); setOnlyFeedback(true); setReveal(true); };
  const affected = (routes: AudioRoute[]) => routes.some(r => feedbackRoutes.has(r.id));
  const feedbackBadge = <span className="block text-[10px] font-semibold text-rose-300">{t("feedbackBadge")}</span>;
  const [error, setError] = usePerformanceEditorState<string | null>("mixer", "error", null);
  const byId = useMemo(() => new Map([[MASTER, masterEndpoint], ...bindings.map((b) => [b.id, patches.find((p) => p.id === b.patchId)] as const)]), [bindings, patches]);
  const endpoints = [...bindings, { id: MASTER }];
  const rackGroups = groupRackInstruments(bindings, new Map(patches.map(patch => [patch.id, patch])));
  const stripRows = [...rackGroups.standard, ...rackGroups.alwaysOn].filter(row => !graph.insertOwners[row.binding.id]);
  const missingMaster = graph.masterId && graph.masterId !== MASTER && !byId.get(graph.masterId);
  const repairMaster = async () => {
    if (running) return;
    try {
      const state = useAppStore.getState();
      const fixed = await api.repairPerformanceMaster(buildSequencerConfigSnapshot(state.sequencer, bindings, graph, mixer));
      const current = useAppStore.getState();
      if (current.activeSessionState === "running" || current.audioGraph !== graph || current.mixer !== mixer || current.sequencerInstruments !== bindings || current.performanceWorkspaceGeneration !== state.performanceWorkspaceGeneration) return;
      const retained = new Set(fixed.instruments.map(b => b.id));
      useAppStore.setState({ audioGraph: fixed.audioGraph!, mixer: fixed.mixer!, sequencerInstruments: current.sequencerInstruments.filter(b => retained.has(b.id)) });
      setError(null);
    } catch (e) { setError(String(e)); }
  };
  const name = (id: string) => id === MASTER ? t("master") : id === "$output" ? t("audioOutput") : byId.get(id)?.name ?? `${t("missing")}: ${id}`;
  const bindingChannels = new Map(bindings.map(b => [b.id, b.midiChannel]));
  const routingName = (id: string) => {
    const channel = bindingChannels.get(id);
    if (channel === undefined) return name(id);
    const midi = channel > 0 && !byId.get(id)?.always_on ? ` · ${t("midiChannelShort")} ${channel}` : "";
    return `${name(id)}${midi} · ${id.slice(0, 4)}`;
  };
  const routingGroup = (id: string, direction: "input" | "output") => {
    const patch = byId.get(id);
    const info = patch?.audio_interface ?? (patch ? suggestedInterface(patch) : undefined);
    const mainId = direction === "input" ? info?.mainInput : info?.mainOutput;
    return info?.groups.find((g) => g.id === mainId) ?? info?.groups.find((g) => g.direction === direction);
  };
  const applyGraph = useAppStore((s) => s.setAudioGraph);
  const setStrip = useAppStore((s) => s.setMixerStrip);
  const setSend = useAppStore((s) => s.setMixerSend);
  const flush = () => { void useAppStore.getState().flushMixer().catch((e: unknown) => setError(String(e))); };
  const open = (id: string) => { const binding = bindings.find((b) => b.id === id); if (binding) void editMixerPatch(binding.patchId); };
  const groups = useMemo(() => {
    const result = new Map<string, AudioRoute[]>();
    for (const r of graph.routes) {
      const patch = byId.get(r.sourceId);
      const group = (patch?.audio_interface ?? (patch ? suggestedInterface(patch) : undefined))?.groups.find((g) => g.direction === "output" && g.layout === "stereo" && g.ports.includes(r.sourcePort));
      const controls = mixer.sends[r.id];
      const key = [r.sourceId, r.targetId, r.kind, r.sourceStage, r.targetStage, group?.id ?? r.sourcePort, controls?.gainDb ?? "silent", controls?.gainCC ?? "off", controls?.tap ?? "post"].join("\0");
      result.set(key, [...result.get(key) ?? [], r]);
    }
    return [...result.values()];
  }, [graph, byId, mixer.sends]);
  const removeRoutes = (routes: AudioRoute[]) => {
    if (!routes.length) return;
    confirmDelete(t("remove"), routingName(routes[0].sourceId) + " → " + routingName(routes[0].targetId) + " (" + routes.length + ")", () => {
      const ids = new Set(routes.map((r) => r.id));
      applyGraph({ ...graph, routes: graph.routes.filter((r) => !ids.has(r.id)) });
    });
  };
  const check = useCallback(async () => {
    const request: RoutingValidation = { graph, mixer, bindings, patches, diagnostics: [], error: null, checking: true };
    setValidation(request);
    try {
      const result = await api.validateAudio(normalizeSessionInstrumentAssignments(bindings), graph, mixer, hasSampleMaps(bindings) ? sampleManifest(bindings) : undefined);
      setValidation(current => current === request ? { ...request, checking: false, diagnostics: result.diagnostics } : current);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      setValidation(current => current === request ? { ...request, checking: false, error, diagnostics: isApiError(e) ? e.audioDiagnostics : [] } : current);
    }
  }, [graph, mixer, bindings, patches, setValidation]);
  useEffect(() => {
    if (surface !== "routing" || !inspectRouting || !bindings.length) return;
    const timer = window.setTimeout(() => { void check(); }, 400);
    return () => window.clearTimeout(timer);
  }, [surface, inspectRouting, check, bindings.length]);
  useEffect(() => {
    if (selected && !byId.has(selected)) { select(""); setSourcePort(""); }
    if (sourcePort && !outputPorts(byId.get(selected)).includes(sourcePort)) setSourcePort("");
    if (target && target !== "$output" && !byId.has(target)) { setTarget(""); setTargetPort(""); }
    if (processor && !patches.some(patch => patch.id === processor)) setProcessor("");
  }, [byId, patches, selected, sourcePort, target, processor, select, setSourcePort, setTarget, setTargetPort, setProcessor]);
  const add = () => {
    const sourceGroup = routingGroup(selected, "output");
    const targetGroup = routingGroup(target, "input");
    const outputs = stereo ? sourceGroup?.ports ?? [] : [sourcePort];
    const inputs = stereo ? target === "$output" ? ["left", "right"] : targetGroup?.ports ?? [] : [targetPort];
    if (!outputs.length || outputs.length !== inputs.length || outputs.some((p) => !p) || inputs.some((p) => !p)) { setError(t("mapping")); return; }
    const routes = outputs.map((port, i) => newRoute({ sourceId: selected, sourcePort: port, targetId: target, targetPort: inputs[i], kind: purpose, sourceStage: "strip", targetStage: "input" }));
    if (graph.routes.length + routes.length > 1024) { setError(t("routeLimit")); return; }
    applyGraph({ ...graph, routes: [...graph.routes, ...routes] }, purpose === "send" ? routes.map(r => r.id) : []);
    setError(null);
  };
  const effects = patches.filter(p => !p.is_template && p.always_on && p.audio_inlet_names.length && p.audio_outlet_names.length);
  const chainFor = (owner: string) => editableInsertChain(graph, bindings, patches, owner);
  const insert = (owner: string, patchId = processor, index?: number) => {
    const chain = chainFor(owner);
    if (running || !byId.get(owner) || !effects.some(p => p.id === patchId) || !chain) return;
    if (bindings.length >= 64) { setError(t("instanceLimit")); return; }
    try {
      const id = crypto.randomUUID();
      const next = [...bindings, { id, patchId, midiChannel: 0, level: 10, effectRoutes: [], effectSourceIds: [] }];
      const order = [...chain];
      order.splice(index ?? order.length, 0, id);
      const audioGraph = wireInsertChain(graph, next, patches, owner, order);
      if (audioGraph.routes.length > 1024) { setError(t("routeLimit")); return; }
      useAppStore.setState({ sequencerInstruments: next, audioGraph });
      setError(null);
    } catch { setError(t("insertChannels")); }
  };
  const moveInsert = (owner: string, chain: string[], from: number, to: number) => {
    if (running || to < 0 || to >= chain.length) return;
    const next = [...chain];
    next.splice(to, 0, ...next.splice(from, 1));
    try {
      applyGraph(wireInsertChain(graph, bindings, patches, owner, next));
      setError(null);
    } catch { setError(t("insertChannels")); }
  };
  const throughMaster = (id: string) => {
    const current = useAppStore.getState();
    if (current.activeSessionState === "running") return;
    const graph = current.audioGraph;
    if (graph.masterId && graph.masterId !== MASTER) { setError(t("repairMaster")); return; }
    const outputs = mainPorts(byId.get(id), "output");
    const inputs = mainPorts(masterEndpoint, "input");
    if (id === MASTER || outputs.length !== 2 || inputs.length !== 2) { setError(t("mapping")); return; }
    const retained = graph.routes.filter(route => route.sourceId !== id || route.kind !== "main");
    if (retained.length + outputs.length > 1024) { setError(t("routeLimit")); return; }
    const mainRoutes = outputs.map((sourcePort, i) => newRoute({
      sourceId: id, sourcePort, sourceStage: "strip", targetId: MASTER, targetPort: inputs[i], targetStage: "input", kind: "main"
    }));
    applyGraph({ ...graph, masterId: MASTER, routes: [...retained, ...mainRoutes] });
    setError(null);
  };
  const insertRows = (owner: string, ancestors: string[] = []): ReactNode => {
    if (ancestors.includes(owner)) return null;
    const chain = chainFor(owner);
    const processors = chain ?? Object.keys(graph.insertOwners).filter((id) => graph.insertOwners[id] === owner);
    return processors.map((processorId, i) => {
      const patch = byId.get(processorId);
      return <div key={processorId} data-feedback-instance={feedbackInstances.has(processorId) ? processorId : undefined} className={`my-2 rounded border p-1.5 ${feedbackInstances.has(processorId) ? "border-rose-500 bg-rose-950/30" : "border-slate-700"}`}>
        {feedbackInstances.has(processorId) && feedbackBadge}
        <div className="flex items-center gap-1">
          <button className="min-w-0 flex-1 truncate text-left" title={name(processorId)} onClick={() => open(processorId)}>{name(processorId)}</button>
          <button disabled={running || !chain || !i} className={button} onClick={() => chain && moveInsert(owner, chain, i, i - 1)}>↑</button>
          <button disabled={running} className={button} onClick={() => confirmDelete(t("removeInsert"), name(processorId), () => useAppStore.getState().removeSequencerInstrument(processorId))}>×</button>
        </div>
        {patch?.always_on && <div className="mt-1 flex flex-wrap items-center justify-between gap-1">
          <InsertBypass id={processorId} name={name(processorId)} patch={patch} language={language} showStatus />
        </div>}
        {insertRows(processorId, [...ancestors, owner])}
      </div>;
    });
  };
  const strip = (id: string, row?: RackInstrumentBindingRow) => {
    const state = mixer.strips[id] ?? defaultStrip(); const patch = byId.get(id); const master = id === MASTER;
    const owner = master ? "mixer" : `binding:${id}` as const;
    const assignment = row ? `${SEQUENCER_UI_COPY[language].patch(row.index + 1)} · ${patch?.always_on ? t("continuous") : `${t("midiChannelShort")} ${row.binding.midiChannel}`}` : undefined;
    const destinations = stripDestinations(id, patch, graph);
    const direct = !master && destinations.includes("$output");
    const otherDestinations = destinations.filter(target => !direct || target !== "$output").map(name);
    const chain = chainFor(id);
    const title = <>
      {feedbackInstances.has(id) && feedbackBadge}
      <div className="ws-strip-assignment min-h-[15px] text-[10px] leading-[15px] text-slate-400">{assignment}</div>
      <button className="w-full truncate text-left text-sm font-semibold" {...picker(id, surface === "mixer")}>{name(id)}</button>
    </>;
    const destination = <div className="my-1 min-h-8 text-[10px] text-slate-400">{direct && <span className="mr-1 rounded border border-amber-600 px-1 text-amber-200">{t("direct")}</span>}{otherDestinations.join(", ") || (!direct && "—")}</div>;
    const midiChannel = mixerMidiChannel(mixer, patch?.always_on ? undefined : row?.binding.midiChannel);
    const ccSelector = (label: string, cc: number | null | undefined, change: (cc: number | null) => void) =>
      <label className="flex items-center justify-between gap-1 text-xs">{label}
        <select className={field} aria-label={`${name(id)} · ${label} MIDI CC`} value={cc ?? ""}
          onChange={event => change(event.target.value === "" ? null : Number(event.target.value))}>
          <option value="">{t("ccOff")}</option>
          {Array.from({ length: 120 }, (_, value) => <option key={value} value={value}>CC {value}</option>)}
        </select>
      </label>;
    const settings = <>
      <AutomationControl control={mixKey(id, "balance")} initial={state.balance} channel={midiChannel}
        cc={state.balanceCC} language={language} format={v => String(Number(v.toFixed(3)))}
        capture={balance => { setStrip(id, { balance }); flush(); }}>
        {({ value, active, menu }) =>
      <div className="flex flex-col text-[10px] text-slate-400"><span className="flex h-5 items-center gap-1">{t("balance")} {menu}</span><span className="self-center"><MixerKnob initial={state.balanceCC != null ? state.balance : undefined} label={`${name(id)} ${t("balance")}`} min={-1} max={1} step={0.01} value={value} onChange={(balance) => setStrip(id, { balance })} onFinal={flush} /></span>
        <MixerNumberInput aria-label={`${name(id)} ${t("balance")} value`} className={`${field} my-1 w-20 self-center text-center`} min={-1} max={1} step={0.01} value={active ? Number(value.toFixed(3)) : value} onChange={(e) => setStrip(id, { balance: Math.max(-1, Math.min(1, Number(e.target.value))) })} onBlur={flush} /></div>}
      </AutomationControl>
      {!surface && <>
        <Gain id={id} channel={midiChannel} cc={state.gainCC} value={state.gainDb} label={t("gain")} vertical language={language} onChange={(gainDb) => setStrip(id, { gainDb })} onFinal={flush} />
        <div className="my-3 flex justify-center gap-2"><button className={`${button} ${state.mute ? "bg-rose-800" : ""}`} aria-pressed={state.mute} onClick={() => { setStrip(id, { mute: !state.mute }); flush(); }}>{t("mute")}</button>{!master && <button className={`${button} ${state.solo ? "bg-amber-700" : ""}`} aria-pressed={state.solo} onClick={() => { setStrip(id, { solo: !state.solo }); flush(); }}>{t("solo")}</button>}</div>
      </>}
      <EditorDetails owner={owner} field="midiAutomation" className="my-2 text-xs" summary={t("midiAutomation")}>{() =>
        <div className="grid gap-1">
          {master ? <label>{t("mixerChannel")} <select className={field} value={midiChannel}
            onChange={event => useAppStore.getState().setMixerMidiChannel(Number(event.target.value))}>
            {Array.from({ length: 16 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select></label> : <span>{t("midiChannelShort")} {midiChannel}</span>}
          {ccSelector(t("gain"), state.gainCC, gainCC => setStrip(id, { gainCC }))}
          {ccSelector(t("balance"), state.balanceCC, balanceCC => setStrip(id, { balanceCC }))}
          {groups.filter(rs => rs[0].sourceId === id && rs[0].kind === "send").map(rs =>
            <div key={rs[0].id}>{ccSelector(`${t("send")} → ${name(rs[0].targetId)}`, mixer.sends[rs[0].id]?.gainCC,
              gainCC => setSend(rs.map(r => r.id), { gainCC }))}</div>)}
        </div>}</EditorDetails>
      <EditorDetails owner={owner} field="inserts" className="text-xs" summary={<>{t("inserts")} · {chain?.length ?? t("custom")}</>}>{() => <>{insertRows(id)}</>}</EditorDetails>
      {groups.filter((rs) => rs[0].sourceId === id && rs[0].kind === "send").map((routes) => <div key={routes[0].id} data-feedback-routes={affected(routes) ? routes.filter(r => feedbackRoutes.has(r.id)).map(r => r.id).join(" ") : undefined} className={`mt-2 border-t pt-2 ${affected(routes) ? "border-rose-500 bg-rose-950/30" : "border-slate-700"}`}>{affected(routes) && feedbackBadge}<span className="text-xs">{t("send")} → {name(routes[0].targetId)}</span><Gain id={routes[0].id} channel={midiChannel} cc={mixer.sends[routes[0].id]?.gainCC} language={language} value={mixer.sends[routes[0].id]?.gainDb ?? null} max={6} label={t("gain")} onChange={(gainDb) => setSend(routes.map((r) => r.id), { gainDb })} onFinal={flush} /><select className={`${field} mt-1 w-full`} value={mixer.sends[routes[0].id]?.tap ?? "post"} onChange={(e) => { setSend(routes.map((r) => r.id), { tap: e.target.value as "pre" | "post" }); flush(); }}><option value="pre">{t("pre")}</option><option value="post">{t("post")}</option></select></div>)}
      <EditorDetails owner={owner} field="additional" className="mt-2 text-[10px]" summary={<>{t("additional")}</>}>{() => <>{patch?.audio_interface?.groups.filter((g) => g.direction === "output").map((g) => <div key={g.id}>{g.name}: {g.ports.join(" / ")}</div>)}<div>{outputPorts(patch).join(" / ")}</div></>}</EditorDetails>
      {!master && <button className={`${button} mt-2`} onClick={() => { select(id); open(id); }}>{t("edit")}</button>}
      {!master && <button disabled={running} className={`${button} mt-1`} onClick={() => throughMaster(id)}>{t("routeMaster")}</button>}
    </>;
    const stripProps = {
      "data-mixer-strip": id, "data-selected": ids.includes(id) || undefined,
      "data-feedback-instance": feedbackInstances.has(id) ? id : undefined,
      className: `w-52 shrink-0 rounded-lg border p-3 ${master && !surface ? "sticky right-0 z-10 ml-auto shadow-[-8px_0_16px_#020617]" : ""} ${feedbackInstances.has(id) ? "border-rose-500 bg-rose-950/20" : master ? "border-cyan-600 bg-slate-900" : ids.includes(id) ? "border-cyan-500 bg-slate-800" : "border-slate-700 bg-slate-900"}`
    };
    if (surface === "mixer") {
      return <RetainedScroll as="article" key={id} owner={owner} field="compactStripScroll" {...stripProps}>
        <div className="ws-strip-main">{title}<VisibleMeter id={id} name={name(id)} />
          <StripControls id={id} language={language} preferredInsert={selected} />
        </div>
        <RetainedScroll owner={owner} field="stripSettingsScroll" className="ws-strip-settings" aria-label={`${name(id)} · ${t("additional")}`}>
          {destination}{settings}
        </RetainedScroll>
      </RetainedScroll>;
    }
    return <article key={id} {...stripProps}>{title}{destination}<Meter id={id} name={name(id)} />{settings}</article>;
  };
  const warnings = <>{notice && <div className="my-2 rounded border border-amber-800 p-2 text-xs text-amber-100">{t("migration")} <button className={button} onClick={() => useAppStore.setState({ migrationNotice: false })}>{t("dismiss")}</button></div>}{(error || syncError) && <div role="alert" className="my-2 text-xs text-rose-300">{error || syncError}</div>}{surface !== "routing" && <MixerFeedbackDiagnostics diagnostics={feedback} language={language} onShow={showFeedback} />}</>;
  const diagnosticText = (d: AudioDiagnostic) => {
    if (d.code === "silent") return t("silent");
    if (d.code === "invalid_insert_owner") return t("invalidInsertOwner") + " · " + d.message;
    const key = diagnosticKeys[d.code];
    if (!key) return d.message;
    const detail = d.ports?.length ? d.ports.join(" / ") : d.code === "broken_route" ? d.message : "";
    return detail ? t(key) + " · " + detail : t(key);
  };
  const insertControls = (owner: string, chain = chainFor(owner)) => {
    const effect = effects.find(p => p.id === processor);
    const last = chain?.[chain.length - 1] ?? owner;
    const mismatch = owner && effect && (mainPorts(effect, "input").length !== mainPorts(byId.get(last), "output").length ||
      mainPorts(effect, "output").length !== mainPorts(byId.get(owner), "output").length);
    return <><label>{t("continuousEffect")}<select className={field} value={effect?.id ?? ""} disabled={running || !effects.length}
      onChange={e => setProcessor(e.target.value)}><option value="">{t("chooseEffect")}</option>
      {effects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <button className={button} disabled={running || !owner || !effect || !chain || !!mismatch} onClick={() => insert(owner)}>{t("addInsert")}</button>
      {!effects.length ? <p className="rc-insert-note">{t("noEffects")}</p> : mismatch && chain ? <p className="rc-insert-note">{t("insertChannels")}</p> : null}</>;
  };
  const routes = () => <>{missingMaster && <button className={button} disabled={running} onClick={() => void repairMaster()}>{t("repairMaster")}</button>}<div className="my-2 flex flex-wrap items-end gap-2">
    <label className="flex min-w-0 max-w-full flex-col text-xs">{t("source")}<select className={field} value={selected} disabled={running} onChange={(e) => { select(e.target.value); setSourcePort(""); }}><option value="">—</option>{endpoints.map((b) => <option key={b.id} value={b.id}>{routingName(b.id)}</option>)}</select></label>
    <label className="flex min-w-0 max-w-full flex-col text-xs">{t("destination")}<select className={field} value={target} disabled={running} onChange={(e) => { setTarget(e.target.value); setTargetPort(""); }}><option value="">—</option><option value="$output">{t("audioOutput")}</option>{endpoints.filter((b) => b.id !== selected && byId.get(b.id)?.audio_inlet_names.length).map((b) => <option key={b.id} value={b.id}>{routingName(b.id)}</option>)}</select></label>
    <label className="text-xs"><input type="checkbox" checked={stereo} disabled={running} onChange={(e) => setStereo(e.target.checked)} /> Stereo</label>
    {!stereo && <><select aria-label={t("source")} className={field} value={sourcePort} disabled={running} onChange={(e) => setSourcePort(e.target.value)}><option value="">—</option>{outputPorts(byId.get(selected)).map((p) => <option key={p}>{p}</option>)}</select><span>→</span><select aria-label={t("destination")} className={field} value={targetPort} disabled={running} onChange={(e) => setTargetPort(e.target.value)}><option value="">—</option>{(target === "$output" ? ["left", "right"] : byId.get(target)?.audio_inlet_names ?? []).map((p) => <option key={p}>{p}</option>)}</select></>}
    <select aria-label={t("route")} className={field} disabled={running} value={purpose} onChange={(e) => setPurpose(e.target.value as typeof purpose)}><option value="main">{t("main")}</option><option value="send">{t("send")}</option><option value="custom">{t("custom")}</option></select>
    <button className={button} disabled={running || !selected || !target} onClick={add}>{t("add")}</button>
  </div>{stereo && selected && target && <p className="mb-2 font-mono text-xs text-cyan-200">{t("mapping")}: {routingGroup(selected, "output")?.ports.join(" / ") ?? "?"} → {target === "$output" ? "left / right" : routingGroup(target, "input")?.ports.join(" / ") ?? "?"}</p>}<div className="rc-insert-fields">{insertControls(selected)}</div><EditorDetails owner={"mixer"} field="matrix" className="mt-3" summary={<>{t("matrix")}</>}>{() => <>{[...new Set([...endpoints.map((b) => b.id), ...graph.routes.map((r) => r.targetId)])].map((id) => ({ id })).map((b) => <div key={b.id} className={`my-2 rounded border p-2 text-xs ${groups.some(rs => rs[0].targetId === b.id && affected(rs)) ? "border-rose-500" : "border-slate-800"}`}><button onClick={() => { setTarget(b.id); }}>{routingName(b.id)}</button>{groups.filter((rs) => rs[0].targetId === b.id).map((routes) => <EditorDetails owner={`route:${routes[0].id}`} field="matrix-channels" key={routes[0].id} className={`ml-3 ${affected(routes) ? "rounded border border-rose-500 p-1 text-rose-200" : ""}`} summary={<>{affected(routes) && feedbackBadge}{routingName(routes[0].sourceId)} → {routingName(b.id)} · {routes[0].kind} · {routes.length} ch <button className={button} disabled={running} onClick={() => removeRoutes(routes)}>{t("remove")}</button></>}>{() => <>{routes.map((r) => <div key={r.id} data-matrix-route={r.id} data-feedback-route={feedbackRoutes.has(r.id) ? r.id : undefined} className={`my-1 font-mono ${feedbackRoutes.has(r.id) ? "bg-rose-950/50" : ""}`}><select aria-label={t("source")} disabled={running} className={field} value={r.sourcePort} onChange={(e) => applyGraph({ ...graph, routes: graph.routes.map((row) => row.id === r.id ? { ...row, sourcePort: e.target.value } : row) })}>{[...new Set([r.sourcePort, ...outputPorts(byId.get(r.sourceId))])].map((p) => <option key={p}>{p}</option>)}</select> → <select aria-label={t("destination")} disabled={running} className={field} value={r.targetId} onChange={(e) => applyGraph({ ...graph, routes: graph.routes.map((row) => row.id === r.id ? { ...row, targetId: e.target.value } : row) })}>{[...new Set([r.targetId, "$output", ...endpoints.map((b) => b.id)])].map((id) => <option key={id} value={id}>{routingName(id)}</option>)}</select> <select aria-label={t("mapping")} disabled={running} className={field} value={r.targetPort} onChange={(e) => applyGraph({ ...graph, routes: graph.routes.map((row) => row.id === r.id ? { ...row, targetPort: e.target.value } : row) })}>{[...new Set([r.targetPort, ...(b.id === "$output" ? ["left", "right"] : r.targetStage === "strip" ? outputPorts(byId.get(b.id)) : byId.get(b.id)?.audio_inlet_names ?? [])])].map((p) => <option key={p}>{p}</option>)}</select></div>)}</>}</EditorDetails>)}</div>)}</>}</EditorDetails><EditorDetails owner={"mixer"} field="diagram" className="mt-3" summary={<>{t("diagram")}</>}>{() => <><div ref={diagramRef}>{feedback.length > 0 && <label className="my-2 block text-xs"><input type="checkbox" checked={onlyFeedback} onChange={e => setOnlyFeedback(e.target.checked)} /> {t("onlyFeedback")}</label>}<div className="flex flex-wrap gap-2 py-2">{groups.filter(routes => !onlyFeedback || !feedback.length || affected(routes)).map((routes) => <div key={routes[0].id} data-feedback-routes={affected(routes) ? routes.filter(r => feedbackRoutes.has(r.id)).map(r => r.id).join(" ") : undefined} className={`rounded border p-2 text-xs ${affected(routes) ? "border-rose-500 bg-rose-950/30 text-rose-100" : "border-slate-700"}`}>{affected(routes) && feedbackBadge}<button onClick={() => select(routes[0].sourceId)}>{routingName(routes[0].sourceId)}</button> → <button onClick={() => { select(routes[0].targetId); setTarget(routes[0].targetId); }}>{routingName(routes[0].targetId)}</button><EditorDetails owner={`route:${routes[0].id}`} field="diagram-channels" summary={<>{t("mapping")}</>}>{() => <>{routes.map((r) => <div key={r.id} data-feedback-route={feedbackRoutes.has(r.id) ? r.id : undefined}>{r.sourceStage}:{r.sourcePort} → {r.targetStage}:{r.targetPort} <button disabled={running} className={button} onClick={() => removeRoutes([r])}>×</button></div>)}</>}</EditorDetails></div>)}</div></div></>}</EditorDetails></>;
  const diagnosticsPanel = <EditorDetails owner={"mixer"} field="diagnostics" className="mt-3 border-t border-slate-800 pt-2" summary={<>{t("diagnostics")}</>}>{() => <><p className="my-2 text-xs text-slate-400">{t("structural")}</p><button className={button} onClick={() => void check()}>{t("validate")}</button>{currentValidation?.error && <div role="alert" className="my-2 text-xs text-rose-300">{currentValidation.error}</div>}{[...localDiagnostics, ...diagnostics].filter(d => d.code !== "feedback").map((d, i) => <button key={i} className={`my-1 block text-left text-xs ${d.severity === "error" ? "text-rose-300" : "text-amber-200"}`} onClick={() => { select(d.instanceId ?? ""); if (d.instanceId) open(d.instanceId); }}>{t(d.code === "invalid_insert_owner" ? "invalidInsertOwner" : d.code in diagnosticKeys ? diagnosticKeys[d.code] : "diagnostics")}: {d.code in diagnosticKeys ? d.instanceId ? name(d.instanceId) : "" : d.message}</button>)}{Object.entries(mixer.strips).filter(([, s]) => s.mute || s.gainDb === null).map(([id]) => <button key={id} className="my-1 block text-xs text-amber-200" onClick={() => select(id)}>{name(id)}: {t("silent")}</button>)}</>}</EditorDetails>;
  if (surface === "routing") return <div className="ws-routing-body" ref={diagramRef}>
    <div className="ws-mix-notices">{warnings}</div>
    <EditorDetails owner="mixer" field="diagram" initiallyOpen className="rc-section" summary={t("diagram")}>{() =>
      <RoutingCanvas {...{ bindings, patches, graph, mixer, language, running, selected, select, onlyFeedback, setOnlyFeedback }}
        onInsert={insert} onMove={moveInsert} onEdit={open} exact={!stereo} setExact={v => setStereo(!v)}
        onCheck={check} checking={currentValidation?.checking} repairMaster={missingMaster ? repairMaster : undefined} routeGroups={groups}
        validationError={currentValidation?.error ?? null} onRemove={removeRoutes} onError={setError}
        diagnostics={[...localDiagnostics.filter(d => d.code !== "feedback"), ...diagnostics.filter(d => d.code !== "feedback"), ...feedback,
          ...Object.entries(mixer.strips).filter(([, strip]) => strip.mute || strip.gainDb === null).map(([id]) => ({ code: "silent", severity: "warning" as const, instanceId: id, message: t("silent") }))]}
        diagnosticText={diagnosticText} nodeActions={id => <>
          {byId.get(id) && <>{id !== MASTER && <><button onClick={() => open(id)}>{t("edit")}</button>
            <button disabled={running} onClick={() => throughMaster(id)}>{t("routeMaster")}</button></>}
            {graph.insertOwners[id] && <InsertBypass id={id} name={name(id)} patch={byId.get(id)} language={language} showStatus />}
          </>}
          {localDiagnostics.some(d => d.code === "invalid_insert_owner" && d.instanceId === id) && <button disabled={running} onClick={() => {
            const insertOwners = { ...graph.insertOwners }; delete insertOwners[id]; applyGraph({ ...graph, insertOwners });
          }}>{t("detachOwner")}</button>}
        </>} />}
    </EditorDetails>
  </div>;
  if (surface === "mixer") return <div className="ws-console">
    <div className="ws-mix-notices">{warnings}</div>
    <div ref={stripArea} className="ws-strip-area">
      <RetainedScroll owner="mixer" field="stripsScroll" className="ws-strip-bank" role="region" aria-label={t("mixer")} tabIndex={0}>
        {stripRows.map(row => strip(row.binding.id, row))}
      </RetainedScroll>
      <RetainedScroll owner="mixer" field="masterScroll" className="ws-master" role="region" aria-label={t("master")} tabIndex={0}>
        {strip(MASTER)}
      </RetainedScroll>
    </div>
    <AudioOutputMeter language={language} />
  </div>;
  return <>{warnings}<RetainedScroll owner="mixer" field="stripsScroll" className="my-3 flex gap-2 overflow-x-auto pb-2">{stripRows.map(row => strip(row.binding.id, row))}{strip(MASTER)}</RetainedScroll><div className="max-w-md text-xs">{t("audioOutput")}<Meter id="$output" name={t("audioOutput")} /></div>{running && <button className={button} onClick={onStop}>{t("stop")}</button>}<EditorDetails owner="mixer" field="routing" initiallyOpen className="mt-3 border-t border-slate-800 pt-2" summary={t("routing")}>{routes}</EditorDetails>{diagnosticsPanel}</>;
}

type PerformMixerProps = { onStop: () => void; onHelpRequest?: (id: HelpDocId) => void };

export function PerformMixer(props: PerformMixerProps) {
  return <EditorScope><MixerShell {...props} /></EditorScope>;
}
function MixerShell(props: PerformMixerProps) {
  const language = useAppStore(state => state.guiLanguage);
  return <div className="relative">
    {props.onHelpRequest && <HelpIconButton guiLanguage={language} onClick={() => props.onHelpRequest?.("sequencer_mixer")} className="absolute right-3 top-3 z-20 inline-flex h-6 w-6 items-center justify-center rounded-full border border-slate-500 bg-slate-950/90 text-xs font-bold text-slate-100 transition hover:border-accent hover:text-accent" />}
    <EditorDetails owner="mixer" field="mixer" initiallyOpen className="mt-4 rounded-xl border border-slate-700 bg-slate-950/90 p-3 text-slate-200" summaryClassName="cursor-pointer pr-8 text-sm font-semibold tracking-wide" summary={audioCopy(language)("mixer")}>{() => <MixerBody {...props} />}</EditorDetails>
  </div>;
}
