import { assignNoteDestination } from "../../store/clipActions";
import { memo, useState } from "react";
import { WorkspaceDialog } from "./WorkspaceDialog";
import { RackAddDialog } from "./RackAddDialog";
import { shellCopy } from "./WorkspacePanels";
import { channelLabel, MIDI_CHANNELS, midiChannelOptionLabel } from "../../lib/midiControllerChannels";
import { arpTarget, isNoteSource } from "../../lib/clipArranger/instrumentLanes";
import { sourceKeys } from "../../lib/clipArranger/migration";
import type { ClipLane, SourceKind } from "../../lib/clipArranger/model";
import { updateScoreTrack } from "../../store/scoreActions";
import { useAppStore } from "../../store/useAppStore";
import { arpeggiatorCopy } from "./arpeggiatorCopy";
import type { ArpeggiatorState, GuiLanguage, PatchListItem, SequencerInstrumentBinding } from "../../types";
import { clipButton } from "../clipArranger/buttonStyles";
import { MidiChannelSelector } from "./MidiChannelSelector";
import { SEQUENCER_UI_COPY } from "./sequencerUiCopy";

export function focusTrackChannel(id: string) {
  requestAnimationFrame(() => {
    const control = [...document.querySelectorAll<HTMLElement>("[data-track-channel]")].find(el => el.dataset.trackChannel === id);
    control?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    control?.focus();
  });
}

export function addArrangeInstrument(patchId: string) {
  const addedId = useAppStore.getState().addSequencerInstrument(patchId);
  return useAppStore.getState().sequencerInstruments.find(b => b.id === addedId);
}

const field = "min-w-0 truncate rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-xs text-slate-100 disabled:opacity-60";

type RoutingProps = {
  arp: ArpeggiatorState; language: GuiLanguage; bindings: SequencerInstrumentBinding[]; patches: PatchListItem[];
  running: boolean; lane?: ClipLane; change: (update: Partial<ArpeggiatorState>) => void;
};

export function ArpRouting({ arp, language, bindings, patches, running, lane, change }: RoutingProps) {
  const [adding, setAdding] = useState(false);
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const ui = SEQUENCER_UI_COPY[language], c = arpeggiatorCopy(language);
  const reserved = (ch: number) => ch === arp.inputChannel || arps.some(a => a.id !== arp.id && a.inputChannel === ch);
  const targets = bindings.filter(b => b.midiChannel > 0 && !reserved(b.midiChannel));
  const target = arpTarget(lane, arp, targets);
  const channels = [...new Set(targets.map(b => b.midiChannel))];
  const label = (ch: number) => midiChannelOptionLabel(ch, bindings, patches);
  const activity = (lit: boolean) => <span aria-hidden className={running && lit ? "text-emerald-400" : "text-slate-600"}>●</span>;
  return <>
    <label className="flex min-w-0 items-center gap-1 text-xs font-semibold text-cyan-300" title={ui.inputChannel}>
      {activity(!!arp.heldNotes.length)} IN
      <select data-track-channel={arp.id} className={field + " w-24"} disabled={running} aria-label={ui.inputChannel + " · " + arp.name}
        value={arp.inputChannel} onChange={e => change({ inputChannel: Number(e.target.value) })}>
        {MIDI_CHANNELS.map(ch => <option key={ch} value={ch} disabled={bindings.some(b => b.midiChannel === ch) || arps.some(a => a.id !== arp.id && a.inputChannel === ch)}>
          {ch === arp.inputChannel ? channelLabel(ch) : midiChannelOptionLabel(ch, bindings, patches, arps)}
        </option>)}
      </select>
    </label>
    <label className="flex min-w-0 items-center gap-1 text-xs font-semibold text-cyan-300" title={target ? label(target.midiChannel) : c.missing}>
      {activity(!!arp.runtimeStatus?.active_notes?.length || arp.activeNote != null)} OUT
      <select className={field + " max-w-56"} disabled={running} aria-label={ui.targetChannel + " · " + arp.name}
        value={target?.midiChannel ?? ""} onChange={e => e.target.value === "add" ? setAdding(true) : change({ targetChannel: Number(e.target.value) })}>
        {!target && <option value="" disabled>{c.missing}</option>}
        {channels.map(ch => <option key={ch} value={ch} disabled={targets.filter(b => b.midiChannel === ch).length > 1}>{label(ch)}</option>)}
        <option value="add">＋ {ui.addInstrument}…</option>
      </select>
    </label>
    {adding && <RackAddDialog language={language} playableOnly onClose={() => setAdding(false)} onAdd={id => {
      const added = addArrangeInstrument(id);
      if (added) change({ targetChannel: added.midiChannel });
    }} />}
  </>;
}

export const ArrangeTrackRouting = memo(function ArrangeTrackRouting({ id, kind, language, moved }: {
  id: string; kind: SourceKind; language: GuiLanguage; moved?: (lane: ClipLane) => void;
}) {
  const track = useAppStore(s => s.sequencer[sourceKeys[kind]].find(t => t.id === id));
  const patches = useAppStore(s => s.patches);
  const bindings = useAppStore(s => s.sequencerInstruments);
  const arpeggiators = useAppStore(s => s.sequencer.arpeggiators);
  const running = useAppStore(s => s.activeSessionState === "running");
  const clipTrack = useAppStore(s => isNoteSource(kind) && s.sequencer.clipArrangement?.lanes.some(l => l.id === id));
  const [open, setOpen] = useState<"channels" | "add" | null>(null);
  const ui = SEQUENCER_UI_COPY[language];
  if (!track) return null;
  if ("inputChannel" in track) return <ArpRouting arp={track} {...{ language, bindings, patches, running }}
    change={update => useAppStore.getState().updateArpeggiator(id, update)} />;
  const assign = (value: number) => {
    const state = useAppStore.getState();
    if ("targetChannels" in track && !track.automationTarget && !track.targetChannels.includes(value)) {
      state.setControllerSequencerTargetChannels(id, [...track.targetChannels, value].sort((a, b) => a - b));
    }
    if (clipTrack &&
        (kind !== "drummer" && arpeggiators.some(a => a.inputChannel === value) || bindings.some(b => b.midiChannel === value))) {
      const next = assignNoteDestination(id, value);
      if (next) moved?.(next);
      return;
    }
    if (kind === "sequencer") state.setSequencerTrackMidiChannel(id, value);
    if (kind === "drummer") state.setDrummerSequencerTrackMidiChannel(id, value);
    if (kind === "score") updateScoreTrack(id, t => ({ ...t, midiChannel: value }));
  };
  const add = (patchId: string) => {
    if (!useAppStore.getState().sequencer[sourceKeys[kind]].some(t => t.id === id)) return;
    if (clipTrack) {
      const next = assignNoteDestination(id, { patchId });
      if (next) moved?.(next);
      return;
    }
    const binding = addArrangeInstrument(patchId);
    if (binding) assign(binding.midiChannel);
  };
  const optionLabel = (ch: number) => midiChannelOptionLabel(ch, bindings, patches, arpeggiators);
  const browser = open === "add" && <RackAddDialog language={language} playableOnly onAdd={add} onClose={() => setOpen(null)} />;
  if ("targetChannels" in track) {
    const automation = track.automationTarget;
    const binding = automation && bindings.find(row => row.id === automation.instrumentId);
    const patch = binding && patches.find(p => p.id === binding.patchId);
    const controls = patch?.performance_controllers?.filter(d => automation?.controllerNodeIds.includes(d.node_id));
    const label = track.targetChannels.length === 16 ? "CH01–16" : track.targetChannels.map(channelLabel).join(", ");
    if (automation) return <span className="ws-channel-label" title={[patch?.name, controls?.map(c => c.label).join(", ")].filter(Boolean).join(" · ")}>{label} · CC {track.controllerNumber}</span>;
    return <>
      <button className="ws-channel-trigger" data-track-channel={id} title={label} aria-label={`${ui.midiChannels} · ${track.name}`} aria-haspopup="dialog" aria-expanded={open !== null} onClick={() => setOpen("channels")}>{label} ▾</button>
      {open === "channels" && <WorkspaceDialog title={ui.midiChannels} onClose={() => setOpen(null)}>
        <MidiChannelSelector optionLabel={optionLabel} rows={2} ui={ui} channels={track.targetChannels} onChange={channels => useAppStore.getState().setControllerSequencerTargetChannels(id, channels)} />
        <button className={clipButton} disabled={running} onClick={() => setOpen("add")}>＋ {ui.addInstrument}…</button>
        <button className={clipButton} onClick={() => setOpen(null)}>{shellCopy[language].close}</button>
      </WorkspaceDialog>}
      {browser}
    </>;
  }
  const channel = track.midiChannel;
  const label = channelLabel(channel);
  return <>
    <label className="ws-channel-trigger">
      <span aria-hidden="true">{label} ▾</span>
      <select disabled={running && (clipTrack || kind === "sequencer" || kind === "score")} data-track-channel={id} aria-label={`${ui.midiChannel} · ${track.name}`} value={channel}
        onChange={e => e.target.value === "add" ? setOpen("add") : assign(Number(e.target.value))}>
        {MIDI_CHANNELS.map(ch => <option key={ch} value={ch} disabled={clipTrack && kind === "drummer" && arpeggiators.some(a => a.inputChannel === ch)}>{optionLabel(ch)}</option>)}
        <option value="add" disabled={running}>＋ {ui.addInstrument}…</option>
      </select>
    </label>
    {browser}
  </>;
});
