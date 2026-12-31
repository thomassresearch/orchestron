import { confirmTrackDelete } from "../../lib/confirmTrackDelete";
import { PatternEditor } from "./PatternEditor";
import { useSongPlaybackState } from "../../hooks/useSongPlaybackState";
import { useContext, useMemo } from "react";
import { playingClipPattern, clipAuditionDefinitions } from "../../lib/clipArranger/runtime";
import { sourceKeys } from "../../lib/clipArranger/migration";
import type { SourceKind } from "../../lib/clipArranger/model";
import { arrangementCopy } from "../../lib/arrangementCopy";
import { laneMidiLabel } from "../../lib/midiControllerChannels";
import { copyScorePad, removeScoreTrack } from "../../store/scoreActions";
import { useAppStore } from "../../store/useAppStore";
import type { GuiLanguage, SequencerState } from "../../types";
import { clipButtonClass } from "../clipArranger/buttonStyles";
import { clipCopy } from "../clipArranger/copy";
import { LivePadEditorContext } from "../clipArranger/context";
import { arpeggiatorCopy } from "./arpeggiatorCopy";
import { scoreCopy } from "./scoreCopy";
import { LivePadBank } from "./LivePadBank";
import { useLiveDeviceReorder } from "./useLiveDeviceReorder";
import { copyArpeggiatorPad, LIVE_LAUNCH_GESTURE, livePadLabel, livePatternNames } from "../../lib/livePads";
import { usePerformanceAudition } from "./PerformanceAudition";
import { SEQUENCER_UI_COPY } from "./sequencerUiCopy";
import { liveCopy } from "./liveCopy";
import { WorkspacePanel } from "./WorkspacePanels";
import { PlaybackSourceToggle } from "./PlaybackSourceToggle";
import { usePerformanceEditorState, type PerformViewLayout } from "./PerformanceEditorState";
import type { DeviceEditorRenderer } from "./PerformWorkspace";
import { ScoreTransportContext } from "./ScoreTransportContext";
import type { SequencerPageArpeggiatorActions, SequencerPageControllerSequencerActions, SequencerPageDrummerTrackActions, SequencerPageMelodicTrackActions } from "./sequencerPageContracts";

type Actions = Pick<SequencerPageMelodicTrackActions, "onSequencerTrackSyncTargetChange" | "onSequencerTrackReorder" | "onRemoveSequencerTrack" | "onSequencerPadPress" | "onSequencerPadCopy" | "onSequencerPadTransposeShort" | "onSequencerPadTransposeLong" | "onSequencerTrackEnabledChange" | "onSequencerTrackPadLoopEnabledChange">
  & Pick<SequencerPageDrummerTrackActions, "onRemoveDrummerSequencerTrack" | "onDrummerSequencerPadPress" | "onDrummerSequencerPadCopy" | "onDrummerSequencerTrackEnabledChange" | "onDrummerSequencerTrackPadLoopEnabledChange">
  & Pick<SequencerPageControllerSequencerActions, "onRemoveControllerSequencer" | "onControllerSequencerPadPress" | "onControllerSequencerPadCopy" | "onControllerSequencerEnabledChange" | "onControllerSequencerPadLoopEnabledChange">
  & Pick<SequencerPageArpeggiatorActions, "onRemoveArpeggiator" | "onArpeggiatorCommand" | "onArpeggiatorEnabledChange" | "onArpeggiatorChange">;
const kinds = Object.keys(sourceKeys) as SourceKind[];
type Device = SequencerState[(typeof sourceKeys)[SourceKind]][number];

function PadSaveStatus({ kind, id, pad, language }: { kind: SourceKind; id: string; pad: number; language: GuiLanguage }) {
  const device = useAppStore(s => s.sequencer[sourceKeys[kind]].find(t => t.id === id));
  const baseline = useAppStore(s => s.savedPerformanceBaseline?.sequencer);
  const savedDevice = baseline?.[sourceKeys[kind]].find(t => t.id === id);
  const current = device?.pads[pad], saved = savedDevice?.pads[pad];
  const samePreset = device && savedDevice && "padPresetIds" in device && "padPresetIds" in savedDevice
    ? device.padPresetIds[pad] === savedDevice.padPresetIds[pad] : true;
  const matches = useMemo(() => !!saved && (saved === current || JSON.stringify(saved) === JSON.stringify(current)), [saved, current]);
  const status = baseline ? matches && samePreset ? "saved" : "unsaved" : "saveHint";
  return <span className="ws-pad-save">{liveCopy(language)(status)}</span>;
}

export function LiveLauncher({ sequencer, language, engineRunning, actions, add, canRemove, renderEditor, instrumentName }: {
  sequencer: SequencerState; language: GuiLanguage; engineRunning: boolean; actions: Actions; canRemove: boolean;
  add: (kind: SourceKind) => void; renderEditor: DeviceEditorRenderer;
  instrumentName: (device: Device) => string;
}) {
  const [id, select] = usePerformanceEditorState("page", "liveDevice", "");
  const [layout, setLayout] = usePerformanceEditorState<PerformViewLayout>("page", "layout", {});
  const pads = useAppStore(s => s.sequencerEditingPads);
  const score = useContext(ScoreTransportContext);
  const audition = usePerformanceAudition();
  const [selectedPatterns, setSelectedPatterns] = usePerformanceEditorState<Record<string, string>>("page", "livePatterns", {});
  const authored = useAppStore(s => s.sequencer);
  const song = useSongPlaybackState();
  const names = useMemo(() => new Map(authored.clipArrangement?.lanes.map(lane =>
    [lane.id, livePatternNames(lane, song.clipArrangement?.lanes.find(l => l.id === lane.id))])),
    [authored.clipArrangement, song.clipArrangement]);
  const runtime = useAppStore(s => s.sequencerRuntime);
  const auditions = useAppStore(s => s.performanceAuditions);
  const draft = useAppStore(s => s.clipAuditionDraft);
  const selectPad = useAppStore(s => s.selectSequencerEditingPad);
  const c = liveCopy(language), a = arpeggiatorCopy(language), sc = scoreCopy(language), source = arrangementCopy(language), types = clipCopy(language);
  const devices = kinds.flatMap(kind => sequencer[sourceKeys[kind]].map(track => ({ kind, track })));
  const selected = devices.find(d => d.track.id === id) ?? devices[0];
  const reorder = useLiveDeviceReorder((from, to, position) => {
    if (!id && selected) select(selected.track.id);
    actions.onSequencerTrackReorder(from, to, position);
  });
  const fail = (error: unknown) => useAppStore.setState({ error: String(error) });
  const editing = ({ kind, track }: { kind: SourceKind; track: Device }) => pads[track.id] ?? authored[sourceKeys[kind]].find(t => t.id === track.id)?.activePad ?? 0;

  const play = (kind: SourceKind, track: Device, enabled: boolean, pad: number) => {
    const id = track.id;
    switch (kind) {
      case "sequencer": return actions.onSequencerTrackEnabledChange(id, enabled, true);
      case "drummer": return actions.onDrummerSequencerTrackEnabledChange(id, enabled);
      case "controller": return actions.onControllerSequencerEnabledChange(id, enabled);
      case "score": return void score?.play(id, enabled).catch(fail);
      case "arpeggiator":
        if (enabled && "playbackMode" in track && track.playbackMode === "live" && track.activePad !== pad) {
          actions.onArpeggiatorChange(id, { activePad: pad });
        }
        return actions.onArpeggiatorEnabledChange(id, enabled);
    }
  };
  const changeSource = (kind: SourceKind, id: string, enabled: boolean) => {
    switch (kind) {
      case "sequencer": return actions.onSequencerTrackPadLoopEnabledChange(id, enabled);
      case "drummer": return actions.onDrummerSequencerTrackPadLoopEnabledChange(id, enabled);
      case "controller": return actions.onControllerSequencerPadLoopEnabledChange(id, enabled);
      case "score": {
        const state = useAppStore.getState();
        state.commitArrangerEdit("source", [{ id, kind, source: enabled }]);
        if (sequencer.isPlaying && sequencer.scoreTracks.find(t => t.id === id)?.enabled) void score?.play(id, true).catch(fail);
        return;
      }
      case "arpeggiator": return actions.onArpeggiatorChange(id, { padLoopEnabled: enabled });
    }
  };
  const row = ({ kind, track }: { kind: SourceKind; track: Device }, compact: boolean) => {
    const lane = song.clipArrangement?.lanes.find(l => l.id === track.id);
    const arp = "playbackMode" in track ? track : undefined;
    const liveArp = !lane && arp?.playbackMode === "live";
    const manual = !lane && (liveArp || !track.padLoopEnabled);
    const preview = auditions[track.id];
    const deviceRunning = arp ? liveArp ? arp.enabled : !!arp.runtimeStatus?.enabled : sequencer.isPlaying && track.enabled;
    const liveLaunch = engineRunning && preview?.workspace_gesture === LIVE_LAUNCH_GESTURE;
    const running = engineRunning && (liveLaunch || (preview?.preview_source_running ?? deviceRunning));
    const active = preview?.manual_active_pad ?? (arp ? arp.runtimeStatus?.active_pad : track.activePad);
    const deviceQueue = arp ? arp.runtimeStatus?.queued_pad : "queuedPad" in track ? track.queuedPad : null;
    const manualQueue = preview?.manual_active_pad !== undefined ? preview.manual_queued_pad : deviceQueue;
    const queued = liveLaunch ? preview.workspace_pending_sequence?.[0] : running && manual ? manualQueue : null;
    const rest = !manual && "padLoopSequence" in track && track.padLoopPosition != null && track.padLoopSequence[track.padLoopPosition] < 0;
    const arpWaiting = arp?.runtimeStatus?.state && arp.runtimeStatus.state !== "playing";
    const patterns = names.get(track.id);
    const definitions = patterns?.definitions;
    const selectedSlot = definitions?.findIndex(entry => entry.pattern.id === selectedPatterns[track.id]) ?? -1;
    const clipSelection = selectedSlot >= 0 ? selectedSlot : 0;
    let sounding = running && !rest && !arpWaiting ? active : null;
    let playingLabel: string | number = sounding == null ? "—" : sounding + 1;
    if (liveLaunch && preview.workspace_active) {
      sounding = preview.preview_active ? null : preview.workspace_sequence?.[0];
      playingLabel = sounding == null ? "—" : definitions?.[sounding]?.label ?? sounding + 1;
    } else if (lane && running) {
      const audition = auditions[track.id];
      if (audition?.workspace_active && draft?.target.laneId === track.id) {
        const definitions = clipAuditionDefinitions(lane, draft).filter(d => d.kind === "pattern");
        playingLabel = sounding == null ? "—" : definitions[sounding]?.name ?? "—";
        sounding = null;
      } else {
        const timing = "automationTarget" in track && track.automationTarget
          ? { ...track.timing, controllerMode: track.controllerMode, automation: true } : "timing" in track ? track.timing : undefined;
        const playing = playingClipPattern(lane, sequencer.clipArrangement!.end, runtime, timing);
        sounding = playing ? definitions?.findIndex(entry => entry.pattern.id === playing.id) : null;
        playingLabel = playing && sounding != null ? definitions?.[sounding]?.label ?? playing.name : "—";
      }
    }
    const current = editing({ kind, track });
    const launchPattern = (slot: number) => {
      const pattern = definitions?.[slot]?.pattern;
      if (definitions && !pattern) return;
      void audition?.(track.id, { action: "workspace_start", gestureId: LIVE_LAUNCH_GESTURE,
        ...(pattern ? { patternId: pattern.id } : { items: [{ type: "pad", padIndex: slot }] }) }).catch(fail);
    };
    const choosePattern = (slot: number) => {
      const entry = definitions?.[slot];
      if (!entry) return;
      select(track.id);
      setSelectedPatterns(previous => ({ ...previous, [track.id]: entry.pattern.id }));
      if (entry.physicalPad !== undefined) selectPad(track.id, entry.physicalPad);
      if (running) launchPattern(slot);
    };
    const togglePlayback = () => {
      select(track.id);
      if (liveLaunch) {
        void audition?.(track.id, { action: "workspace_end", gestureId: LIVE_LAUNCH_GESTURE })
          .then(() => score?.play(track.id, false)).catch(fail);
      } else if (!running && !manual) {
        launchPattern(definitions ? clipSelection : current);
      } else play(kind, track, !running, current);
    };
    const choosePad = (pad: number) => {
      select(track.id);
      selectPad(track.id, pad);
      if (!running || definitions) return;
      if (!manual) return launchPattern(pad);
      switch (kind) {
        case "sequencer": return actions.onSequencerPadPress(track.id, pad);
        case "drummer": return actions.onDrummerSequencerPadPress(track.id, pad);
        case "controller": return actions.onControllerSequencerPadPress(track.id, pad);
        case "score": return void score?.queue(track.id, pad === active ? null : pad).catch(fail);
        case "arpeggiator": return actions.onArpeggiatorCommand?.(track.id, pad === active ? { command: "cancel" } : { command: "launch", pad_index: pad });
      }
    };
    const boundary = arp ? arp.launchQuantize === "bar" ? a.nextBar : a.nextCycle : "launchQuantization" in track ? track.launchQuantization === "bar" ? sc.bar : sc.end : c("boundary");
    const melodicIndex = kind === "sequencer" ? sequencer.tracks.findIndex(t => t.id === track.id) : -1;
    const midi = laneMidiLabel(track);
    const instrument = instrumentName(track);
    return <div key={track.id} className="ws-live-row" data-live-device={track.id} data-drop-position={!compact && reorder.marker?.id === track.id ? reorder.marker.position : undefined} data-selected={selected?.track.id === track.id || undefined} role="group" aria-label={track.name}>
      <div className="ws-live-device">
        <div className="ws-live-heading">
          {compact ? <select aria-label={c("device")} aria-description={instrument} title={`${track.name} · ${midi}`} value={track.id} onChange={e => select(e.target.value)}>
            {devices.map(d => <option key={d.track.id} value={d.track.id}>{laneMidiLabel(d.track)} · {d.track.name}</option>)}
          </select> : <>
            <button className="ws-live-name" aria-description={`${midi} · ${instrument}`} aria-pressed={selected?.track.id === track.id} onClick={() => select(track.id)}>{track.name}</button>
            <span className="ws-live-midi">{midi}</span>
          </>}
        </div>
        <span className="ws-live-instrument" title={instrument}>{instrument}</span>
        <span>{liveArp ? a.live : manual ? source.manual : source.arrangement}{manual && <> · {boundary}</>}</span>
        {melodicIndex >= 0 && sequencer.tracks.length > 1 && <div className="ws-device-order">
          <label className="flex min-w-0 flex-[1_1_10rem] items-center gap-2 text-xs text-slate-300">
            {SEQUENCER_UI_COPY[language].syncToSequencer}
            <select className="min-w-0 flex-1 rounded border border-slate-600 bg-slate-950 px-1 py-1"
              value={sequencer.tracks[melodicIndex].syncToTrackId ?? ""}
              onChange={event => actions.onSequencerTrackSyncTargetChange(track.id, event.target.value || null)}>
              <option value="">{SEQUENCER_UI_COPY[language].none}</option>
              {authored.tracks.filter(t => t.id !== track.id).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {!compact && <span draggable onDragStart={e => reorder.start(e, track.id)} title={c("reorder")} aria-label={c("reorder")} role="img">⠿</span>}
          {([-1, 1] as const).map(direction => {
            const neighbor = sequencer.tracks[melodicIndex + direction];
            const label = c(direction < 0 ? "moveUp" : "moveDown");
            return <button key={direction} type="button" disabled={!neighbor} title={label} aria-label={label}
              onClick={e => reorder.moveRow(track.id, neighbor.id, direction < 0 ? "before" : "after", e.currentTarget.closest<HTMLElement>("[data-live-device]")!, e.currentTarget)}>{direction < 0 ? "↑" : "↓"}</button>;
          })}
        </div>}
      </div>
      <LivePadBank device={authored[sourceKeys[kind]].find(t => t.id === track.id) ?? track} language={language} patterns={patterns} compact={compact}
        editing={current} sounding={sounding} queued={queued} onLaunch={choosePad}
        clipSelection={clipSelection} onPattern={choosePattern}
        onCopy={(from, to) => {
          switch (kind) {
            case "sequencer": return actions.onSequencerPadCopy(track.id, from, to);
            case "drummer": return actions.onDrummerSequencerPadCopy(track.id, from, to);
            case "controller": return actions.onControllerSequencerPadCopy(track.id, from, to);
            case "score": return copyScorePad(track.id, from, to);
            case "arpeggiator": if (arp) actions.onArpeggiatorChange(track.id, copyArpeggiatorPad(arp, from, to)); break;
          }
        }}
        onTranspose={kind === "sequencer" ? (pad, direction, keyStep) =>
          (keyStep ? actions.onSequencerPadTransposeLong : actions.onSequencerPadTransposeShort)(track.id, pad, direction) : undefined} />
      <div className="ws-live-actions"><button type="button" aria-pressed={running} disabled={!running && definitions?.length === 0} onClick={togglePlayback}>{running ? sc.stop : sc.play}</button>
        <button data-pad-editor-toggle aria-expanded={layout.dock === "editor" && selected?.track.id === track.id} onClick={() => { select(track.id); selectPad(track.id, current); setLayout(previous => ({ ...previous, dock: "editor" })); }}>{definitions && definitions[clipSelection]?.physicalPad === undefined ? c("physical") : c("edit")}</button></div>
      <div className="ws-live-state"><span>{definitions ? c("selected") : a.editing} <b>{definitions ? definitions[clipSelection]?.label ?? "—" : current + 1}</b></span><span>{a.playing} <b>{playingLabel}</b></span><span>{a.queued} <b>{queued == null ? "—" : definitions?.[queued]?.label ?? queued + 1}</b></span></div>
    </div>;
  };
  const addDevice = (kind: SourceKind) => {
    const key = sourceKeys[kind];
    const before = useAppStore.getState().sequencer[key];
    try {
      add(kind);
      const created = useAppStore.getState().sequencer[key].find(t => !before.some(old => t.id === old.id));
      if (!created) return;
      if (created.padLoopEnabled) changeSource(kind, created.id, false);
      select(created.id);
    } catch (error) {
      fail(error);
    }
  };
  const removeDevice = {
    sequencer: actions.onRemoveSequencerTrack, drummer: actions.onRemoveDrummerSequencerTrack,
    controller: actions.onRemoveControllerSequencer, score: removeScoreTrack, arpeggiator: actions.onRemoveArpeggiator
  };
  const selectedLane = sequencer.clipArrangement?.lanes.find(lane => lane.id === selected?.track.id);
  const selectedPadLabel = selected && livePadLabel(editing(selected), names.get(selected.track.id)?.pads[editing(selected)]);
  return <>
    <section className="ws-launcher" aria-label={c("launcher")} {...reorder.launcherEvents}>
      <header><h2>{c("launcher")}</h2><label>{c("add")} <select value="" onChange={e => addDevice(e.target.value as SourceKind)}><option value="">＋</option>{kinds.map(k => <option key={k} value={k} disabled={engineRunning && k === "arpeggiator"}>{types[k === "sequencer" ? "melodic" : k]}</option>)}</select></label></header>
      <div className="ws-live-rows">{devices.map(d => row(d, false))}</div>
    </section>
    {selected && <>
      <WorkspacePanel name="launcher">{row(selected, true)}</WorkspacePanel>
      <WorkspacePanel name="inspector"><h3>{selected.track.name}</h3>
        <p>{types[selected.kind === "sequencer" ? "melodic" : selected.kind]} · {laneMidiLabel(selected.track)}</p>
        <p className="break-words">{instrumentName(selected.track)}</p>
        {selectedLane ? <p>{source.source} · {source.arrangement}</p>
          : "playbackMode" in selected.track && selected.track.playbackMode === "live" ? <p>{source.source} · {a.live}</p>
          : <PlaybackSourceToggle language={language} arrangement={selected.track.padLoopEnabled} hasArrangement={!!selected.track.padLoopPattern.rootSequence.length} onChange={value => changeSource(selected.kind, selected.track.id, value)} />}
        <p className="ws-live-pad-detail">{a.editing} · {selectedPadLabel}</p>
        {!selectedLane && <div className="arranger-remove-actions">
          <button type="button" className={clipButtonClass("remove")} disabled={!canRemove && selected.kind !== "score" || engineRunning && selected.kind === "arpeggiator"}
            onClick={() => {
              confirmTrackDelete(selected.track.id, c("remove"), selected.track.name, () => removeDevice[selected.kind](selected.track.id));
            }}>{c("remove")}</button>
        </div>}
      </WorkspacePanel>
      {layout.dock === "editor" && <WorkspacePanel name="editor"><PatternEditor key={selected.track.id + ":" + editing(selected)} language={language}
        title={selected.track.name + " / " + selectedPadLabel} owner={`device:${selected.track.id}`} scrollField={`padEditor:${editing(selected)}`}
        actions={<PadSaveStatus kind={selected.kind} id={selected.track.id} pad={editing(selected)} language={language} />}>
        <LivePadEditorContext.Provider value>{renderEditor(selected.kind, selected.track.id, sequencer)}</LivePadEditorContext.Provider>
      </PatternEditor></WorkspacePanel>}
    </>}
  </>;
}
