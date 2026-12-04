import { useContext } from "react";
import { WorkspacePanels } from "../sequencer/WorkspacePanels";
import { arpTarget } from "../../lib/clipArranger/instrumentLanes";
import type { ClipLane } from "../../lib/clipArranger/model";
import { MIDI_CHANNELS, midiChannelOptionLabel } from "../../lib/midiControllerChannels";
import { addChordLane, assignNoteDestination } from "../../store/clipActions";
import { useAppStore } from "../../store/useAppStore";
import type { ArpeggiatorState, GuiLanguage } from "../../types";
import { arpeggiatorCopy } from "../sequencer/arpeggiatorCopy";
import { ArpRouting } from "../sequencer/ArrangeTrackRouting";
import { clipCopy } from "./copy";
import { clipButtonClass } from "./buttonStyles";

const field = "min-w-0 max-w-full truncate rounded border border-slate-600 bg-slate-900 px-1 py-0.5 text-xs text-slate-100 disabled:opacity-60";

export function ArpTrackHeader({ arp, lane, language, collapsed, toggle, select, error }: {
  arp: ArpeggiatorState; lane: ClipLane; language: GuiLanguage; collapsed: boolean; toggle: () => void;
  select: (id: string) => void; error: (message: string) => void;
}) {
  const bindings = useAppStore(s => s.sequencerInstruments), patches = useAppStore(s => s.patches);
  const running = useAppStore(s => s.activeSessionState === "running");
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const shell = useContext(WorkspacePanels);
  const runtime = useAppStore(s => s.sequencerRuntime.arpeggiatorStatusById[arp.id]);
  const live = runtime ? { ...arp, runtimeStatus: runtime.status, heldNotes: runtime.heldNotes, activeNote: runtime.activeNote } : arp;
  const c = arpeggiatorCopy(language), kinds = clipCopy(language);
  const target = arpTarget(lane, arp, bindings);
  const conflict = bindings.some(b => b.midiChannel === arp.inputChannel) ||
    arps.some(a => (a.id !== arp.id && a.inputChannel === arp.inputChannel) || a.inputChannel === target?.midiChannel);
  const missing = !target;
  const state = running ? live.runtimeStatus?.state ?? "stopped" : "stopped";
  const status = conflict ? c.conflict : missing ? c.missing : state === "pause" ? c.gap : c[state];
  return <div data-arp-header={arp.id} className="sticky left-0 z-20 flex w-fit max-w-[85vw] flex-wrap items-center gap-x-3 gap-y-1 border-y border-cyan-900 bg-slate-900 px-2 py-1 text-xs">
    <button className="max-w-52 truncate font-semibold text-cyan-200" title={arp.name} aria-expanded={!collapsed} onClick={toggle}>
      {collapsed ? "▸" : "▾"} ARP · {arp.name}
    </button>
    <ArpRouting arp={live} {...{ language, bindings, patches, running, lane }} change={update => {
      try { useAppStore.getState().updateArpeggiator(arp.id, update); } catch (e) { error(String(e)); }
    }} />
    {shell?.laneControllers(arp.id)}
    <span role="status" className={missing || conflict ? "text-amber-300" : "text-slate-300"}>{status}</span>
    <select aria-label={c.chordLane + " · " + arp.name} className={clipButtonClass("add")} value="" disabled={running}
      onChange={e => {
        try {
          const id = addChordLane(e.target.value as "sequencer" | "score", arp.id);
          if (id) { if (collapsed) toggle(); select(id); }
        } catch (reason) { error(String(reason)); }
      }}>
      <option value="" disabled>＋ {c.chordLane}</option>
      <option value="sequencer">{kinds.melodic}</option>
      <option value="score">{kinds.score}</option>
    </select>
  </div>;
}

export function NoteDestination({ lane, channel, name, language, error }: {
  lane: ClipLane; channel: number; name: string; language: GuiLanguage; error: (message: string) => void;
}) {
  const bindings = useAppStore(s => s.sequencerInstruments), patches = useAppStore(s => s.patches);
  const arps = useAppStore(s => s.sequencer.arpeggiators);
  const running = useAppStore(s => s.activeSessionState === "running");
  const c = arpeggiatorCopy(language);
  const label = (ch: number) => midiChannelOptionLabel(ch, bindings, patches, arps);
  const arp = arps.find(a => a.inputChannel === channel);
  const missing = lane.instrumentId && !bindings.some(b => b.id === lane.instrumentId && b.midiChannel > 0);
  const arpLane = useAppStore(s => s.sequencer.clipArrangement?.lanes.find(l => l.id === arp?.id));
  const target = arp && arpTarget(arpLane, arp, bindings);
  const title = missing ? c.missing : label(channel) + (arp ? " → " + (target ? midiChannelOptionLabel(target.midiChannel, bindings, patches) : c.missing) : "");
  return <select className={field + " w-full"} title={title} data-track-channel={lane.id} aria-label={c.destination + " · " + name}
    value={missing ? "" : channel} disabled={running} onChange={e => {
      try { assignNoteDestination(lane.id, Number(e.target.value)); } catch (reason) { error(String(reason)); }
    }}>
    {missing && <option value="" disabled>{c.missing}</option>}
    {MIDI_CHANNELS.map(ch => <option key={ch} value={ch} disabled={!bindings.some(b => b.midiChannel === ch) && !arps.some(a => a.inputChannel === ch)}>{label(ch)}</option>)}
  </select>;
}
