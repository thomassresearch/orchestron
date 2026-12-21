import { SEQUENCER_UI_COPY } from "../sequencer/sequencerUiCopy";
import { ScratchToggle } from "../sequencer/KeyboardScratchpad";
import { foldCopy, InstrumentOverview, useInstrumentFolds } from "./InstrumentOverview";
import { VolumeX } from "lucide-react";
import { placementCopy } from './placementCopy';
import { ClipGroupFrames, groupText, layoutGroupFrames } from "./ClipGroupFrames";
import { clipMemberships, createClipGroup, editClipGroup, sameMembership } from "../../lib/clipArranger/clipGroups";
import { TrackPatternMenu } from "./TrackPatternMenu";
import { TrackMove } from "./TrackDestination";
import type { TrackDestination } from "../../store/clipActions";
import { ArpTrackHeader } from "./ArpTrackHeader";
import { arpeggiatorCopy } from "../sequencer/arpeggiatorCopy";
import { arpTarget, instrumentRows, isDetached, isNoteSource } from "../../lib/clipArranger/instrumentLanes";
import { addInstrumentLane } from "../../store/clipActions";
import { InstrumentTrackHeader, instrumentLaneCopy } from "./InstrumentTrackHeader";
import { mappedControlGroups } from "../../lib/clipArranger/automation";
import { addInstrumentAutomationCurve } from "../../store/automationActions";
import { confirmDelete } from "../../lib/confirmDelete";
import { independentClips, captureClips, prepareSelectionCopy, selectionDropCheck, prepareClipTransfer, selectedClipSection, TransferError } from "../../lib/clipArranger/clipboard";
import { setClipClipboard } from "../../store/clipClipboard";
import { clipboardCopy } from "./clipboardCopy";
import { PerformanceDeviceName } from "../sequencer/PerformanceDeviceName";
import { mergeClips, splitClip } from "../../lib/clipArranger/clipWindows";
import { useRulerLoop } from "./useRulerLoop";
import { sequencerTransportSubunitsPerStep } from "../../lib/sequencer";
import { useClipMarquee } from "./useClipMarquee";
import { ClipCutSelector } from "./ClipCutSelector";
import { remapMusicalTarget } from "../../lib/clipArranger/structuralDraftResolution";
import { workingArrangement } from "../../lib/clipArranger/editSession";
import { arrangementForCopy, flushArrangementEditors, stageClipWindowEdit } from "../../store/arrangementEdits";
import type { LaneChanges } from "../../lib/clipArranger/editImpact";
import { timelineGrid } from "../../lib/clipArranger/timelineGrid";
import { editCopy } from "../../lib/clipArranger/editCopy";
import { previewPattern, type SongPatternEdit } from "../../lib/clipArranger/songDrafts";
import { clipLoopTarget, type ClipSelection } from "../../lib/clipArranger/loopTarget";
import { ArrangeTrackRouting, focusTrackChannel } from "../sequencer/ArrangeTrackRouting";
import { AddArrangeTrack } from "./AddArrangeTrack";
import { WorkspacePanels, WorkspacePanel, shellCopy } from "../sequencer/WorkspacePanels";
import { draftKey } from "../../lib/clipArranger/editorAdapter";
import { arrangeCopy } from "./arrangeCopy";
import { InspectorName } from "./InspectorName";
import { type MidiDevice } from "../../lib/midiControllerChannels";
import type { EditScope } from "../../lib/clipArranger/relationships";
import { occurrenceEditIntent } from "../../lib/clipArranger/draftResolution";
import { scopeCopy } from "../../lib/clipArranger/scopeCopy";
import { clipButton, clipButtonClass, clipButtonTone } from "./buttonStyles";
import { HelpIconButton } from "../HelpIconButton";
import { PositionInput } from "./PositionInput";
import { ArrangerFollowPlayhead, followPlayheadOffset } from "../sequencer/ArrangerFollowPlayhead";
import { structureDropLayout, structureContentAt, STRUCTURE_TREE_TOP } from '../../lib/clipArranger/structureHitTest';
import { structureCopy } from './structureCopy';
import { transposeCopy } from "./transposeCopy";
import { addOffsets } from "../../lib/clipArranger/transposition";
import { transposeLevels } from "../../lib/clipArranger/transposeDisplay";
import { AutomationGenerator } from "./AutomationControls";
import { automationCopy } from "./automationCopy";
import type { useStructureEditor } from "./StructureEditor";
import { hasStructureEdits, beginStructure, structurePreview, structureClip, isExpandedStructure, structureDisplayGeometry } from "../../lib/clipArranger/structure";
import { SongMaterials, freezeCapture, mime, type LibraryAction } from "./SongMaterials";
import { materialCopy } from "./materialCopy";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import type { GuiLanguage, HelpDocId, SequencerState } from "../../types";
import { clipWindows, windowRange, resolveClip, occurrenceLoop, sourcePassAt, localBeatTicks, patternDuration, contentLength, definitionMap, newClipId, QUARTER_TICKS as Q, type Clip, type ClipArrangement, type ClipLane, type ClipGroup, type ContentItem, type OccurrenceTarget, type PatternTiming } from "../../lib/clipArranger/model";
import { definitionAt, clipDisplayName, addClip, convertLaneCycle, editClipWindows, resolvedWindowIds, duplicateClip, fitClip, updateClip, type WindowGesture } from "../../lib/clipArranger/operations";
import { arrangementTimings, sourceKeys } from "../../lib/clipArranger/migration";
import { TimelineTimeMenu, type TimeMenuLocation } from "./TimelineTimeMenu";
import { contentColors, contentSymbols } from "./contentAppearance";
import { LYRIC_HEIGHT } from "./PatternLyrics";
import { PatternPreview } from "./PatternPreview";
import { clipCopy } from "./copy";
import { EditorDetails, usePerformanceEditorState, useRetainedScroll } from "../sequencer/PerformanceEditorState";
import { ArrangerContextMenu } from "../sequencer/ArrangerContextMenu";
import { LaneTransposeBadge, LaneTransposeDialog, type TransposeMenu } from './LaneTransposition';
import { openClipTransposition, saveInspectorDefinitionName } from '../../store/clipActions';
import { useAppStore } from '../../store/useAppStore';
import "./ClipArranger.css";

// Two 8px trim handles still need to leave a usable grab target between them.
const MIN_CLIP_CONTROL_WIDTH = 48;
const MAX_ZOOM = 100;
const MOVE_SCROLL_MAX_DISTANCE = 120; // pixels beyond the timeline edge at 10x speed
const EDGE_SCROLL_ZONE = 48; // pixels inside either edge of the visible timeline

type ClipDrag = {
  namedGroup?: string; lockLane: boolean; laneId: string; destination: string | null; copy: boolean; clipId: string; ids: Set<string>;
  mode: Exclude<WindowGesture, "delete">; pointerId: number;
  x: number; y: number; startScroll: number;
  clipStart: number; clipEnd: number; delta: number;
};

function dropMessage({ issue, track, overlap }: Pick<TransferError, "issue" | "track" | "overlap">, language: GuiLanguage) {
  const text = clipboardCopy[language];
  if (!overlap) return text[issue];
  const { clipName, start, end } = overlap;
  const target = track === clipName || track.endsWith(" · " + clipName) ? track : track + " · " + clipName;
  const locale = { english: "en", german: "de", french: "fr", spanish: "es" }[language];
  // Five decimal places keep even a one-tick intersection visible.
  const beats = ((end - start) / Q).toLocaleString(locale, { maximumFractionDigits: 5 });
  return `${target} · ${text.overlap} ${beats} ${clipCopy(language).beats}`;
}

function transferMessage(error: unknown, language: GuiLanguage) {
  if (error instanceof TransferError) return dropMessage(error, language);
  return error instanceof Error ? error.message : String(error);
}

export const clipInput = "w-24 rounded border border-slate-600 bg-slate-950 px-2 py-1 text-xs text-slate-100";
export type ClipArrangerProps = {
  projected?: ClipArrangement;
  editedNames?: ReadonlyMap<string,string>;
  impact?: Map<string, LaneChanges>;
  songEdits?: SongPatternEdit[];
  onHelpRequest?: (id: HelpDocId) => void;
  instrumentName?: (device: MidiDevice) => string;
  model: ClipArrangement; sequencer: SequencerState; language: GuiLanguage;
  onChange: (model: ClipArrangement, label: string) => void;
  structure: ReturnType<typeof useStructureEditor>;
  zoom: number; minZoom: number; setZoom: (zoom: number | null) => void;
  viewport: RefObject<HTMLDivElement>; viewportWidth: number; laneHeaderWidth: number;
  onEdit: (target: OccurrenceTarget, scope?: EditScope) => void;
  stopAudition?: () => Promise<void>;
  editingTarget?: OccurrenceTarget;
  renderAutomation?: (target: OccurrenceTarget, range: [number, number]) => ReactNode;
  position?: number; onSeek?: (step: number) => void; onLoopChange?: (range: { startStep: number; endStep: number } | null) => void;
  transport?: ReactNode; laneControls?: (id: string) => ReactNode;
  onRemoveLane?: (id: string) => void;
  onAddLane?: (source: ClipLane["source"], destination?: TrackDestination) => OccurrenceTarget | void;
  requestClose?: (finish: () => void) => void;
};

function firstVisibleTarget(lane: ClipLane, clip: Clip, timing?: PatternTiming): OccurrenceTarget | undefined {
  const cycle = contentLength(lane, clip.children, timing);
  if (!cycle) return;
  const scoped = occurrenceLoop(lane, clip, timing);
  if (scoped && clip.offset >= cycle) return {laneId: lane.id, clipId: clip.id, path: scoped.path, pass: 0, loopIteration:sourcePassAt(clip.offset,cycle,scoped.start)};
  const firstPass = clip.mode === "loop" ? Math.floor(clip.offset / cycle) : 0;
  // A cropped pass may contain only rests. The next full cycle contains every available definition.
  for (let pass = firstPass; pass <= firstPass + (clip.mode === "loop" ? 1 : 0); pass++) {
    let tick = clip.start - clip.offset + pass * cycle;
    for (const item of clip.children) {
      const end = tick + contentLength(lane, [item], timing);
      if ("definitionId" in item && end > clip.start && tick < clip.start + clip.length)
        return { laneId: lane.id, clipId: clip.id, path: [item.id], pass, loopIteration: scoped?.item === item ? 0 : undefined };
      tick = end;
    }
  }
}

// A pending variation can fork a child in a group as well as at the clip root.
// Keep the selectable path in the preview tree while projecting placement edits.
function displayChildren(original: ContentItem[], projected: ContentItem[]) {
  const byId = new Map(projected.map(item => [item.id, item]));
  return original.map(item => {
    const placed = byId.get(item.id);
    return placed && "definitionId" in placed && "definitionId" in item
      ? { ...placed, definitionId: item.definitionId } : item;
  });
}

function groupLabelSpace(height = 0): CSSProperties {
  return height ? { paddingTop: height, "--group-label-space": height + "px" } as CSSProperties : {};
}

export function ClipArranger({ editedNames, projected, impact, songEdits = [], onHelpRequest, instrumentName, model, sequencer, language, onChange, onEdit, structure, zoom, minZoom, setZoom, viewport, viewportWidth, laneHeaderWidth, editingTarget, transport, laneControls, onAddLane, renderAutomation, position = 0, onSeek, onLoopChange, onRemoveLane, requestClose, stopAudition = async () => {} }: ClipArrangerProps) {
  const c = clipCopy(language), t = structureCopy(language), timings = useMemo(() => arrangementTimings(sequencer), [sequencer]);
  const displayDraft = structure.previewDraft ?? structure.draft;
  const displayModel = useMemo(() => {
    const preview = displayDraft ? structurePreview(model, displayDraft, timings) : model;
    if (!projected || projected === model) return preview;
    // Keep selectable occurrence paths while a local fork is pending. Linked definitions
    // and transposition profiles can be displayed directly using their original identities.
    return { ...preview, lanes: preview.lanes.map(lane => {
      const resolved = projected.lanes.find(l => l.id === lane.id);
      if (!resolved || displayDraft?.cursor && displayDraft.laneId === lane.id) return lane;
      const definitions = definitionMap(resolved);
      const windows = new Map(resolved.clips.map(c => [c.id, c]));
      // A local container fork has its own display IDs. Keep its profiles alongside projected pitch edits.
      const projectedProfileIds = new Set(resolved.transposeProfiles?.map(profile => profile.id));
      const previewOnlyProfiles = lane.transposeProfiles?.filter(profile => !projectedProfileIds.has(profile.id));
      const transposeProfiles = previewOnlyProfiles?.length
        ? [...(resolved.transposeProfiles ?? []), ...previewOnlyProfiles] : resolved.transposeProfiles;
      return { ...lane, transposeProfiles,
        definitions: lane.definitions.map(d => {
          const updated = definitions.get(d.id);
          if (updated && updated !== d && updated.kind !== "pattern" && d.kind !== "pattern") {
            return { ...updated, children: displayChildren(d.children, updated.children) };
          }
          return updated ?? d;
        }),
        clips: lane.clips.map(clip => {
          const updated = windows.get(clip.id);
          if (!updated || updated.mode !== clip.mode) return clip;
          return { ...clip, transposePlacements: updated.transposePlacements,
            children: displayChildren(clip.children, updated.children) };
        }) };
    }) };
  }, [model, projected, displayDraft, timings]);
  const bindings = useAppStore(s => s.sequencerInstruments);
  const patches = useAppStore(s => s.patches);
  const engineRunning = useAppStore(s => s.activeSessionState === "running");
  const insertOwners = useAppStore(s => s.audioGraph.insertOwners);
  const rows = useMemo(() => instrumentRows(displayModel.lanes, sequencer, bindings, insertOwners).map(row => {
    const owner = row.instrument;
    const patch = owner && patches.find(p => p.id === owner.patchId);
    const mapped = owner && mappedControlGroups(owner, patches);
    return { ...row, patch, hasMappings: !!mapped?.size && owner?.controllerMidiChannel !== "off" };
  }), [displayModel.lanes, sequencer, bindings, patches, insertOwners]);
  const lyricLanes = useMemo(() => {
    const ids = new Set<string>();
    for (const { patch, lanes } of rows) {
      if (!patch?.has_singer || patch.is_template || patch.always_on) continue;
      for (const lane of lanes) {
        if (lane.source !== "score") continue;
        const saved = lane.definitions.some(d => d.kind === "pattern" && d.source === "score" && d.payload.vocals?.words.length);
        const edited = songEdits.some(e => e.draft.target.laneId === lane.id && e.pattern.source === "score" && e.pattern.payload.vocals?.words.length);
        if (saved || edited) ids.add(lane.id);
      }
    }
    return ids;
  }, [rows, songEdits]);
  const [automationOpen, setAutomationOpen] = usePerformanceEditorState<Record<string, boolean>>("arranger", "instrumentAutomationOpen", {});
  const [collapsedArps, setCollapsedArps] = usePerformanceEditorState<Record<string, boolean>>("arranger", "collapsedArps", {});
  const [drag, setDrag] = useState<ClipDrag | null>(null);
  const instrumentIds = rows.flatMap(row => row.ownerId ? [row.ownerId] : []);
  const { folded, toggle, foldAll, hoverRow, expand } = useInstrumentFolds(instrumentIds, viewport, drag?.mode === "move");
  const automationVisible = (row: typeof rows[number]) => !!row.ownerId && (automationOpen[row.ownerId] ?? row.automation.length > 0);
  const visibleRows = rows.reduce((count, row) => {
    if (row.ownerId && folded.has(row.ownerId) || row.arp && collapsedArps[row.arp.id]) return count + 1;
    return count + row.lanes.length + Number(!!row.ownerId || !!row.arp)
      + (automationVisible(row) ? row.automation.length : 0);
  }, 0);
  const frameRows = useMemo(() => {
    const order: string[] = [], forLane = new Map<string, string>();
    for (const row of rows) {
      const header = row.arp ? "arp:" + row.arp.id : "instrument:" + row.ownerId;
      if (row.arp) {
        order.push(header);
        if (collapsedArps[row.arp.id]) {
          for (const lane of row.lanes) forLane.set(lane.id, header);
          continue;
        }
      }
      if (row.ownerId) order.push(header);
      if (row.ownerId && folded.has(row.ownerId)) {
        for (const lane of [...row.lanes, ...row.automation]) forLane.set(lane.id, header);
        continue;
      }
      const open = row.ownerId && (automationOpen[row.ownerId] ?? row.automation.length > 0);
      for (const lane of [...row.lanes, ...(open ? row.automation : [])]) {
        const key = "lane:" + lane.id;
        order.push(key);
        forLane.set(lane.id, key);
      }
      if (!open && row.ownerId) for (const lane of row.automation) forLane.set(lane.id, header);
    }
    return { order, forLane };
  }, [rows, automationOpen, collapsedArps, folded]);
  const [hoveredGroup, hoverGroup] = useState<string | null>(null);
  const [focusedGroup, focusGroup] = useState<string | null>(null);
  const shell = useContext(WorkspacePanels);
  const [fitTracks, setFitTracks] = usePerformanceEditorState("arranger", "fitTracks", false);
  const [followPlayhead, setFollowPlayhead] = usePerformanceEditorState("arranger", "followPlayhead", false);
  const following = useAppStore(state => followPlayhead && state.sequencerRuntime.arrangerActive === true);
  const [expanded, setExpanded] = usePerformanceEditorState<string | null>("arranger", "clipExpandedLane", null);
  const [transposeMenu,setTransposeMenu] = useState<TransposeMenu | null>(null);
  const [transposing,setTransposing] = useState<{target:OccurrenceTarget;trigger:HTMLButtonElement}|null>(null);
  const generation = useAppStore(s=>s.performanceWorkspaceGeneration);
  useEffect(()=>setTransposing(null),[generation,expanded]);
  const [selected, select] = usePerformanceEditorState<ClipSelection | null | undefined>("arranger", "clipSelection", undefined);
  const editingLane = editingTarget?.laneId, editingClip = editingTarget?.clipId;
  const [lastEditor, rememberEditor] = usePerformanceEditorState<string | null>("arranger", "lastClipEditor", null);
  useEffect(() => {
    const identity = editingLane && editingClip ? JSON.stringify([editingLane, editingClip]) : null;
    if (lastEditor === identity) return;
    rememberEditor(identity);
    if (editingLane && editingClip) { select({ laneId: editingLane, clipId: editingClip }); setExpanded(editingLane); }
  }, [editingLane, editingClip, lastEditor, rememberEditor, select, setExpanded]);
  const [scroll, setScroll] = useState(0);
  const followOffset = useRef(0);
  const retainScroll = useRetainedScroll(viewport, "arranger", "clipViewport", followOffset);
  const [error, setError] = useState<string | null>(null);
  const suppressClipClick = useRef(false);
  const marquee = useClipMarquee(laneHeaderWidth, hits => {
    structure.clearSelection();
    setCut(null);
    setClipMenu(null);
    const first = hits[0];
    select(first ? { laneId: first.laneId, clipId: first.clipId,
      windowIds: hits.length > 1 ? hits.map(hit => hit.clipId) : undefined } : null);
    viewport.current?.focus({ preventScroll: true });
  }, () => { suppressClipClick.current = true; });
  const canvas = marquee.canvas;
  const trackWindow = useRef<HTMLDivElement>(null);
  // Put the displayed position back into native coordinates for editing and manual navigation.
  const restoreNativeScroll = useCallback(() => {
    const node = viewport.current;
    if (!node || !canvas.current || !trackWindow.current?.style.overflowX) return;
    const left = node.scrollLeft + followOffset.current;
    followOffset.current = 0;
    trackWindow.current.style.overflowX = "";
    canvas.current.style.marginLeft = "";
    node.scrollLeft = left;
    setScroll(node.scrollLeft);
  }, [canvas, viewport]);
  useLayoutEffect(() => {
    if (!following) restoreNativeScroll();
  }, [following, restoreNativeScroll]);
  const dragRef = useRef(drag);
  const pointerX = useRef(0);
  const pointerY = useRef(0);
  const moveStarted = useRef(false);
  const copy = drag?.copy ?? false;
  const destination = drag && (drag.destination !== drag.laneId || (copy && drag.delta !== 0)) ? drag.destination : null;
  const dragIds = drag?.ids;
  const groupCopy = copy && !!dragIds && dragIds.size > 1;
  const transfer = useMemo(() => {
    if (!destination || !dragIds) return;
    try {
      if (groupCopy) return { group: prepareSelectionCopy(model, sequencer, dragIds) };
      return { placement: prepareClipTransfer(model, sequencer, dragIds, destination, copy) };
    }
    catch (cause) { return { error: transferMessage(cause, language) }; }
  }, [model, sequencer, dragIds, destination, copy, groupCopy, language]);
  const moveCheck = useMemo(() => drag?.namedGroup && dragIds && !copy ? selectionDropCheck(model, sequencer, dragIds, false) : undefined,
    [model, sequencer, dragIds, drag?.namedGroup, copy]);
  const conflict = drag && (transfer?.group?.conflictAt(drag.delta) ?? moveCheck?.(drag.delta));
  const overlap = conflict?.overlap;
  const visibleOverlap = overlap && frameRows.forLane.get(overlap.laneId) === "lane:" + overlap.laneId;
  const dropIssue = drag && transfer?.placement?.issueAt(drag.delta);
  const dropError = transfer?.error ?? (conflict ? dropMessage(conflict, language) : dropIssue && clipboardCopy[language][dropIssue]);
  const canScroll = drag?.mode === "right" || drag?.mode === "move";
  const timelineWidth = viewportWidth - laneHeaderWidth;
  const songEnd = projected?.end ?? model.end;
  const unit = zoom / Q;
  const rulerLoop = useRulerLoop(unit, songEnd, onLoopChange, () => { suppressClipClick.current = true; });
  const rulerRange = rulerLoop.preview ?? sequencer.arrangerLoopSelection;
  const pixelsPerStep = sequencerTransportSubunitsPerStep() * unit;
  const width = Math.max(timelineWidth, structure.repeatScrollWidth, (songEnd / Q + 4) * zoom,
    // Reversing a move beyond Song end must leave the current viewport in bounds.
    canScroll ? scroll + timelineWidth : 0,
    canScroll ? (drag.clipEnd + drag.delta) * unit + EDGE_SCROLL_ZONE + zoom : 0);
  const renderAhead = Math.max(1800, timelineWidth);
  const zoomRatio = MAX_ZOOM / minZoom;
  const sliderValue = Math.round(100 * Math.log(zoom / minZoom) / Math.log(zoomRatio));
  const pendingZoom = useRef<{ beat: number; offset: number; scale: number } | null>(null);
  const lastZoomAnchor = useRef<{ beat: number; pixel: number; zoom: number } | null>(null);
  const resumeFollowAt = useRef(0);
  const zoomAt = useCallback((scale: number, offset: number | null) => {
    const node = viewport.current;
    pendingZoom.current = null;
    if (node && offset !== null && scale !== zoom) {
      const pixel = node.scrollLeft + followOffset.current + offset;
      const last = lastZoomAnchor.current;
      // Retain the precise beat across zoom steps even if the browser rounds scrollLeft.
      const beat = last?.pixel === pixel && last.zoom === zoom ? last.beat : pixel / zoom;
      pendingZoom.current = { beat, offset, scale };
    }
    setZoom(scale === minZoom ? null : scale);
  }, [minZoom, setZoom, viewport, zoom]);
  const changeZoom = (value: number) => {
    resumeFollowAt.current = 0;
    zoomAt(minZoom * zoomRatio ** (value / 100), following ? null : timelineWidth / 2);
  };
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const mac = /Mac/.test(navigator.platform);
    const wheel = (event: WheelEvent) => {
      const target = event.target;
      if (event.defaultPrevented || event.shiftKey || event.altKey || event.metaKey) return;
      if (!event.ctrlKey && target instanceof Element && target.closest("input, select, textarea")) return;
      const mode = event.deltaMode;
      // Follow owns horizontal movement. Leave vertical scrolling native and keep Ctrl+wheel (pinch) for zoom.
      if (!event.ctrlKey && (following || mac || !event.deltaY || Math.abs(event.deltaX) >= Math.abs(event.deltaY))) return;
      const timelineX = event.clientX - node.getBoundingClientRect().left - node.clientLeft - laneHeaderWidth;
      const offset = Math.max(0, Math.min(timelineWidth, timelineX));
      event.preventDefault();
      if (!event.deltaY) return;
      const unit = mode === WheelEvent.DOM_DELTA_LINE ? 16 : mode === WheelEvent.DOM_DELTA_PAGE ? node.clientHeight : 1;
      const factor = Math.exp(-event.deltaY * unit / (event.ctrlKey ? 100 : 500));
      const scale = Math.max(minZoom, Math.min(MAX_ZOOM, (pendingZoom.current?.scale ?? zoom) * factor));
      // Let the pointer own the view through a burst of wheel events, including during playback.
      if (following) resumeFollowAt.current = performance.now() + 180;
      zoomAt(scale, offset);
    };
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [viewport, laneHeaderWidth, timelineWidth, minZoom, zoom, zoomAt, following]);
  useLayoutEffect(() => {
    const node = viewport.current, anchor = pendingZoom.current;
    if (!node || !anchor) return;
    pendingZoom.current = null;
    // The new canvas width must be in the DOM before assigning its scroll offset.
    const { beat, offset } = anchor;
    const target = beat * zoom - offset;
    const left = Math.max(0, Math.min(width - timelineWidth, target));
    restoreNativeScroll();
    node.scrollLeft = left;
    lastZoomAnchor.current = left === target ? { beat, pixel: node.scrollLeft + offset, zoom } : null;
    setScroll(node.scrollLeft);
    retainScroll();
  }, [zoom, width, timelineWidth, viewport, retainScroll, restoreNativeScroll]);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (rulerLoop.gesture.current || canScroll || marquee.preview || !following || !node?.clientWidth || !canvas.current || !trackWindow.current || performance.now() < resumeFollowAt.current) return;
    // Writing scrollLeft on a vertically scrolling element can interrupt WebKit's momentum.
    // Shift the canvas instead. A layout offset keeps the sticky track headers pinned.
    const left = followPlayheadOffset(position * unit, songEnd * unit, timelineWidth);
    // WebKit can apply diagonal wheel deltas even with overflow-x hidden. Clip the
    // wide canvas inside the viewport so it has no horizontal scroll range.
    if (!trackWindow.current.style.overflowX) {
      if (node.scrollLeft) node.scrollLeft = 0;
      trackWindow.current.style.overflowX = "clip";
    }
    followOffset.current = left - node.scrollLeft;
    canvas.current.style.marginLeft = followOffset.current ? `${-followOffset.current}px` : "";
    setScroll(left);
  }, [rulerLoop.gesture, canScroll, marquee.preview, following, position, unit, songEnd, timelineWidth, viewport, canvas]);
  const beatsPerBar = sequencer.timing.meterNumerator;
  const fromTick = Math.max(0, scroll / unit), toTick = Math.min(width, scroll + timelineWidth) / unit;
  const grid = useMemo(() => timelineGrid(Q, beatsPerBar, zoom, fromTick, toTick), [beatsPerBar, zoom, fromTick, toTick]);
  const labelsEdit = editCopy(language);
  const [playheadHover, setPlayheadHover] = useState(false);
  const [timeMenu, setTimeMenu] = useState<TimeMenuLocation | null>(null);
  function playheadLane(event: React.MouseEvent) {
    if ((event.target as Element).closest("[data-transpose-target]")) return;
    const timeline = (event.target as Element).closest<HTMLElement>("[data-clip-timeline]");
    if (!timeline) return;
    const bounds = timeline.getBoundingClientRect();
    if (!bounds.width || event.clientY < bounds.top || event.clientY >= bounds.bottom ||
        Math.abs(event.clientX - bounds.left - position * unit) > 5) return;
    return timeline.closest<HTMLElement>("[data-clip-lane]")?.dataset.clipLane;
  }
  const [clipMenu, setClipMenu] = useState<{ laneId: string; clipId: string; x: number; y: number } | null>(null);
  const [outlineColor, setOutlineColor] = useState("#fbbf24");
  const [cut, setCut] = useState<{ laneId: string; clipId: string; initial: number; revision: number } | null>(null);
  useEffect(() => { setCut(null); setClipMenu(null); setTimeMenu(null); setTransposeMenu(null); }, [generation, model.revision]);
  useEffect(() => { setCut(null); }, [selected?.clipId, selected?.laneId]);
  function openRangeMenu(x: number, y: number) {
    const range = sequencer.arrangerLoopSelection;
    if (!range) return;
    const step = sequencerTransportSubunitsPerStep();
    setClipMenu(null);
    setTimeMenu({ kind: "range", tick: Math.round(range.startStep * step), end: Math.round(range.endStep * step),
      laneId: selected?.laneId, x, y });
  }
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!clipMenu) return;
    menuRef.current?.querySelector('button')?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => { if (!menuRef.current?.contains(e.target as Node)) setClipMenu(null); };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setClipMenu(null);
        viewport.current?.querySelector<HTMLButtonElement>(`[data-arranger-clip="${CSS.escape(clipMenu.clipId)}"] > button`)?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [clipMenu, viewport]);
  const attempt = (action: () => ClipArrangement, label: string) => { try { const next = action(); onChange(next, label); setError(null); return next; } catch (e) { setError(e instanceof Error ? e.message : String(e)); } };
  const changeWindow = (laneId: string, clipId: string, field: "mode" | "start" | "length" | "offset", edit: (base: ClipArrangement) => ClipArrangement) => {
    // Structure depends on the repeat mode. Transposition also depends on the source offset.
    // Resolve those edits in gesture order, while ordinary trims can still repair a pending collision.
    const resolve = field === "mode" || field === "offset" && Object.values(useAppStore.getState().clipDrafts).some(
      draft => draft.target.laneId === laneId && draft.target.clipId === clipId && draft.transposeEdits?.length);
    if (!resolve) {
      attempt(() => edit(model), c.edit);
      return;
    }
    try {
      stageClipWindowEdit(base => ({model: edit(base), selected: clipId}));
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const focusStructureOccurrence = (lane: ClipLane, clip: Clip, pass: number, path: string[], repeatOffset?: number) => {
    const node = viewport.current;
    if (!node) return;
    restoreNativeScroll();
    const key = JSON.stringify([lane.id,clip.id,pass,...path]);
    const find = () => Array.from(node.querySelectorAll<HTMLButtonElement>('[data-structure-key]'))
      .find(button => button.dataset.structureKey === key && Number(button.dataset.repeatOffset ?? 0) === (repeatOffset ?? 0));
    const visible = find();
    if (visible) { visible.focus(); return; }
    let start = clip.start - clip.offset + (repeatOffset ?? 0) + pass * contentLength(lane,clip.children,timings[lane.id]);
    let children = clip.children;
    for (const id of path) {
      const index = children.findIndex(item => item.id === id), item = children[index];
      if (!item) return;
      start += contentLength(lane,children.slice(0,index),timings[lane.id]);
      const definition = 'definitionId' in item ? lane.definitions.find(d => d.id === item.definitionId) : undefined;
      children = definition && definition.kind !== 'pattern' ? definition.children : [];
    }
    node.scrollLeft = Math.max(0,start * unit);
    setScroll(node.scrollLeft);
    requestAnimationFrame(() => find()?.focus());
  };
  const pick = (lane: ClipLane, clip: Clip) => {
    structure.setFocus({ laneId: lane.id, clipId: clip.id, pass: 0, parent: [] });
    select({ laneId: lane.id, clipId: clip.id });
  };
  const addCurve = (ownerId: string, cc: number, start: number) => {
    try {
      addInstrumentAutomationCurve(ownerId, cc, start);
      const current = useAppStore.getState().sequencer;
      const track = current.controllerSequencers.find(t => t.automationTarget?.instrumentId === ownerId && !t.automationSuspended && t.controllerNumber === cc);
      const clip = current.clipArrangement?.lanes.find(l => l.id === track?.id)?.clips.find(c => c.start === start);
      if (track && clip) select({ laneId: track.id, clipId: clip.id });
      setError(null);
    } catch (error) { setError(String(error)); }
  };
  const snappedStart = (x: number) => Math.max(0, Math.round(x / zoom * 4) * Q / 4);
  const createEmpty = (lane:ClipLane,start:number) => structure.guard((saved) => {
    const track = sequencer.controllerSequencers.find(t => t.id === lane.id);
    if (track?.automationTarget && track.controllerMode === "curve") {
      if (!track.automationSuspended) addCurve(track.automationTarget.instrumentId, track.controllerNumber, start);
      return;
    }
    const clip:Clip={id:newClipId(),name:c.window,start,length:4*Q,offset:0,mode:'once',children:[{id:newClipId(),restTicks:4*Q}]};
    try { onChange(addClip(saved??model,lane.id,clip,timings),c.add); select({laneId:lane.id,clipId:clip.id});structure.setFocus({laneId:lane.id,clipId:clip.id,pass:0,parent:[]});setError(null); } catch(e){setError(String(e));}
  });
  const selectedLane = model.lanes.find(l => l.id === selected?.laneId), selectedClip = selectedLane?.clips.find(cl => cl.id === selected?.clipId);
  useEffect(() => {
    // Undo, redo and cancel can move the selected window back across tracks.
    if (!selected?.clipId || selectedClip || selected.windowIds) return;
    const owner = model.lanes.find(lane => lane.clips.some(clip => clip.id === selected.clipId));
    if (owner) select({ laneId: owner.id, clipId: selected.clipId });
  }, [model.lanes, selected, selectedClip, select]);
  const windowsByLane = useMemo(() => new Map(displayModel.lanes.map(l => [l.id, clipWindows(l)])), [displayModel]);
  useEffect(() => {
    if (!selected?.windowIds) return;
    const ids = new Set(selected.windowIds);
    const surviving = Array.from(windowsByLane, ([laneId, windows]) =>
      windows.filter(w => ids.has(w.clip.id)).map(w => ({ laneId, clipId: w.clip.id }))).flat();
    if (surviving.length !== ids.size) select(surviving.length ? {
      ...surviving[0], windowIds: surviving.length > 1 ? surviving.map(w => w.clipId) : undefined
    } : null);
  }, [windowsByLane, selected, select]);
  const windows = selectedLane ? windowsByLane.get(selectedLane.id) ?? [] : [];
  const selectedWindow = windows.find(w => w.parts.some(p => p.id === selected?.clipId));
  const compoundSelected = selectedWindow && selectedWindow.parts.length > 1;
  const range = selectedWindow && selected?.anchor
    ? windowRange(windows, selected.anchor, selectedWindow.clip.id) : [];
  const rangeIds = new Set(selected?.windowIds ?? range.map(w => w.clip.id));
  const multiple = rangeIds.size > 1;
  const previewIds = marquee.preview && new Set(marquee.preview.hits.map(hit => hit.clipId));
  const gestureIds = (id: string) => multiple && rangeIds.has(id) ? rangeIds : new Set([id]);
  const groupedWindows = useMemo(() => clipMemberships(model.clipGroups), [model.clipGroups]);
  const mergeCrossesGroup = range.some(w => !sameMembership(groupedWindows.get(w.clip.id), groupedWindows.get(range[0].clip.id)));
  const groupMembers = useMemo(() => new Map([...windowsByLane].flatMap(([laneId, windows]) =>
    windows.filter(w => groupedWindows.has(w.clip.id)).map(window => [window.clip.id, { laneId, window }] as const))), [windowsByLane, groupedWindows]);
  const groupLabels = useMemo(() => layoutGroupFrames(model.clipGroups ?? [], groupMembers, frameRows.forLane, frameRows.order, unit,
    drag?.mode === "move" ? { ids: drag.ids, delta: drag.delta, copy, blocked: !!dropError } : null),
    [model.clipGroups, groupMembers, frameRows, unit, drag, copy, dropError]);
  const detachWindows = (ids: Set<string>) => {
    try {
      stageClipWindowEdit(base => ({model: independentClips(base, sequencer, resolvedWindowIds(model, base, ids, 'delete'))}));
      setClipMenu(null);
      setError(null);
    } catch (cause) { setError(String(cause)); }
  };
  const [materials,setMaterials] = useState<LibraryAction>();
  const [ghost,setGhost] = useState<number>();
  const [dragMaterial,setDragMaterial]=useState<import("../../lib/songMaterials/material").Summary>();
  useEffect(()=>{setMaterials(undefined);setGhost(undefined)},[generation]);
  const copyWindows = (ids: Set<string>, material=false) => {
    try {
      const base = arrangementForCopy();
      const section = selectedClipSection(base, resolvedWindowIds(model, base, ids, "delete"));
      const content=captureClips(base,sequencer,section);
      if(material) setMaterials({capture:freezeCapture(useAppStore.getState(),base,content)});
      else setClipClipboard(content);
      setError(null);
    } catch (cause) { setError(String(cause)); }
  };
  const editWindows = (ids: Set<string>, mode: WindowGesture, delta = 0) => {
    // Left trims change the first part's source offset, which pending transposition edits depend on.
    const resolve = mode === "delete" || mode === "left" && Object.values(useAppStore.getState().clipDrafts)
      .some(draft => ids.has(draft.target.clipId) && draft.transposeEdits?.length);
    if (!resolve) return attempt(() => editClipWindows(model, ids, mode, delta, timings), c.edit);
    try {
      stageClipWindowEdit(base => {
        const targets = resolvedWindowIds(model, base, ids, mode);
        return { model: editClipWindows(base, targets, mode, delta, timings) };
      });
      if (mode === "delete") {
        structure.clearSelection();
        select(null);
        setClipMenu(null);
      }
      setError(null);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const removeWindows = (ids: Set<string>) => {
    if (!ids.size) return;
    let description = labels.selectedItems(ids.size);
    if (ids.size === 1) {
      const lane = displayModel.lanes.find(l => l.clips.some(clip => ids.has(clip.id)));
      const clip = lane?.clips.find(item => ids.has(item.id));
      if (!lane || !clip) return;
      description = `${c.window} “${clipDisplayName(lane, clip)}”`;
    }
    confirmDelete(ids.size > 1 ? labelsEdit.removeSelected : c.remove, undefined, () => editWindows(ids, "delete"), description);
  };
  const selectedTrack = selectedLane && sequencer[sourceKeys[selectedLane.source]].find(track => track.id === selectedLane.id);
  const loopStart = sequencer.arrangerLoopSelection?.startStep, loopEnd = sequencer.arrangerLoopSelection?.endStep;
  useEffect(() => {
    // Selection is session-only. Give loaded performances a usable loop target
    // even when looping was saved off, without opening or expanding an editor.
    // null is an explicit deselection; undefined means this session has not selected yet.
    if (selected === null || selectedLane || editingClip) return;
    if (selected) { select(null); return; }
    const candidates = model.lanes.flatMap(lane => lane.clips.map(clip => ({ lane, clip })))
      .sort((a, b) => a.clip.start - b.clip.start);
    const target = candidates.find(({ clip }) => loopStart !== undefined && loopEnd !== undefined &&
      clip.start === Math.round(loopStart * 2520) && clip.start + clip.length === Math.round(loopEnd * 2520))
      ?? candidates.find(({ clip }) => clip.start <= position && position < clip.start + clip.length)
      ?? candidates[0];
    if (target) select({ laneId: target.lane.id, clipId: target.clip.id });
  }, [selected, selectedLane, editingClip, loopStart, loopEnd, model.lanes, position, select]);
  const lastClipEnd = Math.max(Q / 4, ...(projected ?? model).lanes.flatMap(lane => lane.clips.map(clip => clip.start + clip.length)));
  const setSongEnd = (end: number) => attempt(() => { const base = flushArrangementEditors().model; return { ...base, revision: base.revision + 1, end }; }, c.songEnd);
  const open = (lane: ClipLane, clip: Clip, path: string[], pass: number, selectItem = true, loopIteration?: number, repeatOffset?: number) => {
    structure.openEditor({ laneId: lane.id, clipId: clip.id, path, pass, loopIteration }, undefined, target => {
      shell?.revealEditor();
      select({ laneId: target.laneId, clipId: target.clipId });
      setExpanded(target.laneId);
      if (selectItem) structure.select({ laneId: target.laneId, clipId: target.clipId, pass: target.pass, parent: target.path.slice(0, -1), loopIteration, repeatOffset }, target.path[target.path.length - 1], false);
      else structure.clearSelection();
      onEdit(target);
    });
  };
  const compatible = (lane: ClipLane, target: OccurrenceTarget) => {
    if (!shell || !editingTarget || draftKey({ target }) === draftKey({ target: editingTarget })) return false;
    const previous = model.lanes.find(l => l.id === editingTarget.laneId);
    if (!previous) return false;
    try {
      const before = definitionAt(previous, editingTarget), after = definitionAt(lane, target);
      return before.kind === "pattern" ? after.kind === "pattern" && before.source === after.source : after.kind !== "pattern";
    } catch { return false; } // Unsaved structural additions have no authored editor target yet.
  };
  const selectContent = (lane: ClipLane, clip: Clip, pass: number, parent: string[], id: string, shift: boolean, repeatOffset?: number, loopIteration?: number) => {
    const target = { laneId: lane.id, clipId: clip.id, path: [...parent, id], pass, loopIteration };
    if (!shift && compatible(lane, target)) { open(lane, clip, target.path, pass, true, loopIteration, repeatOffset); return; }
    structure.select({ laneId: lane.id, clipId: clip.id, parent, pass, repeatOffset, loopIteration }, id, shift, () => {
      select({ laneId: lane.id, clipId: clip.id }); setExpanded(lane.id);
    });
  };
  const contentMenu = (lane: ClipLane, clip: Clip, pass: number, path: string[], x: number, y: number, repeatOffset?: number, loopIteration?: number) => {
    const focus = { laneId: lane.id, clipId: clip.id, pass, parent: path.slice(0, -1), repeatOffset, loopIteration };
    structure.contextMenu(focus, path[path.length - 1], x, y, () => select({ laneId: lane.id, clipId: clip.id }));
  };
  const selectHeader = (lane: ClipLane, clip: Clip, extend = false) => {
    const anchor = extend && selected?.laneId === lane.id ? selected.anchor ?? selectedWindow?.clip.id : undefined;
    structure.clearSelection();
    pick(lane, clip);
    if (anchor) select({ laneId: lane.id, clipId: clip.id, anchor });
    setCut(null);
  };
  const focusHeader = (id: string) => requestAnimationFrame(() =>
    viewport.current?.querySelector<HTMLButtonElement>(`[data-arranger-clip="${CSS.escape(id)}"] > [data-clip-header]`)?.focus({ preventScroll: true }));
  const extendHeader = (e: React.KeyboardEvent, lane: ClipLane, clip: Clip) => {
    if (!e.shiftKey || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    const windows = windowsByLane.get(lane.id) ?? [];
    const adjacent = windows[windows.findIndex(w => w.clip.id === clip.id) + (e.key === "ArrowLeft" ? -1 : 1)];
    if (adjacent) {
      const anchor = selected?.laneId === lane.id ? selected.anchor ?? clip.id : clip.id;
      structure.clearSelection();
      select({ laneId: lane.id, clipId: adjacent.clip.id, anchor });
      const node = viewport.current;
      if (node) {
        const left = adjacent.clip.start * unit;
        if (left < node.scrollLeft || left >= node.scrollLeft + timelineWidth) {
          node.scrollLeft = left;
          setScroll(node.scrollLeft);
          retainScroll();
        }
      }
      focusHeader(adjacent.clip.id);
    }
  };
  const handleHeaderKey = (e: React.KeyboardEvent<HTMLButtonElement>, lane: ClipLane, clip: Clip) => {
    if (e.key === "Delete" || e.key === "Backspace") {
      e.preventDefault();
      removeWindows(gestureIds(clip.id));
    } else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      showClipMenu(lane, clip, rect.left, rect.bottom);
    } else {
      extendHeader(e, lane, clip);
    }
  };
  const finishWindowEdit = (lane: ClipLane, action: Parameters<typeof stageClipWindowEdit>[0]) => {
    try {
      const id = stageClipWindowEdit(action);
      structure.clearSelection(); select({ laneId: lane.id, clipId: id });
      setClipMenu(null); setCut(null); setError(null); focusHeader(id);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  const showClipMenu = (lane: ClipLane, clip: Clip, x: number, y: number) => {
    if (!rangeIds.has(clip.id)) selectHeader(lane, clip);
    setOutlineColor(clip.outlineColor ?? "#fbbf24");
    setClipMenu({ laneId: lane.id, clipId: clip.id, x, y });
  };
  const applyOutlineColor = (color?: string) => {
    if (!clipMenu) return;
    const targets = gestureIds(clipMenu.clipId);
    const parts = new Set<string>();
    for (const windows of windowsByLane.values()) {
      for (const window of windows) {
        if (targets.has(window.clip.id)) window.parts.forEach(part => parts.add(part.id));
      }
    }
    attempt(() => ({ ...model, revision: model.revision + 1,
      lanes: model.lanes.map(lane => ({ ...lane, clips: lane.clips.map(clip =>
        parts.has(clip.id) ? { ...clip, outlineColor: color } : clip) }))
    }), labelsEdit.outlineColor);
    focusHeader(clipMenu.clipId);
    setClipMenu(null);
  };
  const duplicateWindow = (lane: ClipLane, clip: Clip) => {
    setClipMenu(null);
    try {
      const base = flushArrangementEditors().model;
      const result = duplicateClip(base, lane.id, clip.id, timings);
      onChange(result.model, labelsEdit.duplicate);
      selectHeader(lane, result.clip);
      requestAnimationFrame(() => {
        const node = viewport.current;
        if (!node) return;
        restoreNativeScroll();
        if (result.clip.start * unit < node.scrollLeft || (result.clip.start + result.clip.length) * unit > node.scrollLeft + timelineWidth)
          node.scrollLeft = result.clip.start * unit;
        node.querySelector<HTMLButtonElement>(`[data-arranger-clip="${CSS.escape(result.clip.id)}"] > button`)?.focus({ preventScroll: true });
      });
      setError(null);
    } catch (e) { setError(String(e)); }
  };
  const selectedOccurrence = structure.selectedTarget?.laneId === selectedLane?.id && structure.selectedTarget?.clipId === selectedClip?.id ? structure.selectedTarget : undefined;
  const hasContentSelection = structure.selection && structure.focus?.laneId === selectedLane?.id && structure.focus?.clipId === selectedClip?.id;
  const loopTarget = useMemo(() => shell ? null : clipLoopTarget(sequencer, selected, structure.focus, structure.selection),
    [shell, sequencer, selected, structure.focus, structure.selection]);
  const selectedTiming = selectedLane && timings[selectedLane.id];
  const firstTarget = useMemo(() => shell && selectedLane && selectedClip ? firstVisibleTarget(selectedLane, selectedClip, selectedTiming) : undefined, [!!shell, selectedLane, selectedClip, selectedTiming]);
  const editorTarget = shell && (hasContentSelection ? selectedOccurrence : shell.getRememberedTarget() ?? firstTarget);
  const namedDefinition = selectedOccurrence && structure.selectedDefinition;
  const nameKey = selectedOccurrence && draftKey({ target: selectedOccurrence });
  const nameDraft = useAppStore(s => nameKey ? s.clipDrafts[nameKey] : undefined);
  const nameRelationship = namedDefinition && structure.selectedRelationship;
  const namePass = selectedClip?.mode === "loop" && selectedOccurrence ? (selectedClip.repeatIndexBase ?? 0) + selectedOccurrence.pass : undefined;
  const containerDraft = structure.draft?.editorTarget && draftKey({ target: structure.draft.editorTarget }) === nameKey ? structure.draft : undefined;
  const nameScope = containerDraft?.editIntent ? containerDraft.editIntent.scope
    : occurrenceEditIntent(model, nameDraft, !!nameDraft && nameDraft.target === editingTarget, nameRelationship, namePass).scope;
  const labels = arrangeCopy(language);
  const nameLabels = {
    pattern: { label: labels.patternName, renameLabel: labels.renamePattern },
    group: { label: labels.groupName, renameLabel: labels.renameGroup },
    supergroup: { label: labels.supergroupName, renameLabel: labels.renameSupergroup }
  };
  const draftName = namedDefinition?.kind === "pattern" && nameKey
    ? editedNames?.get(nameKey) ?? projected?.lanes.find(l => l.id === selectedLane?.id)?.definitions.find(d => d.id === namedDefinition.id)?.name
    : hasStructureEdits(containerDraft) && nameScope === "local" ? containerDraft.editIntent?.variationName?.trim() : undefined;
  const selectedPass = selectedOccurrence && `${labels.pass} ${(selectedOccurrence.loopIteration ?? (selectedClip?.repeatIndexBase ?? 0) + selectedOccurrence.pass) + 1}`;
  const showTransposeMenu = (menu: TransposeMenu) => {
    structure.cancelDrag();
    setClipMenu(null);
    setTimeMenu(null);
    setTransposeMenu(menu);
  };
  const openTranspose = (requested:OccurrenceTarget,trigger:HTMLButtonElement) => {
    structure.cancelDrag();
    structure.guardEdit(requested, requestedTarget => {
      const current = useAppStore.getState(), key = draftKey({target: requestedTarget});
      let target = requestedTarget;
      if (Object.entries(current.clipDrafts).some(([other, d]) => other !== key && d.transposeEdits?.length)) {
        const before = workingArrangement(current.sequencer)!;
        const resolved = flushArrangementEditors();
        target = resolved.targets.get(key) ?? remapMusicalTarget(before, resolved.model, target, timings);
      }
      openClipTransposition(target);setTransposing({target,trigger});
    });
  };
  const startDrag = (event: React.PointerEvent, lane: ClipLane, clip: Clip, mode: "move" | "left" | "right", clipEnd = clip.start + clip.length, group?: ClipGroup) => {
    if (event.button !== 0 || dragRef.current) return;
    event.stopPropagation();
    setError(null);
    // Capture on the original hit so a plain click or double-click still reaches its content.
    (event.target as Element).setPointerCapture(event.pointerId);
    const copy = mode === "move" && event.altKey;
    const ids = group ? new Set(group.memberIds) : gestureIds(clip.id);
    if (group) { structure.clearSelection(); select(null); }
    if (!shell && !event.shiftKey && ids.size === 1) pick(lane, clip);
    let clipStart = clip.start;
    if (ids.size > 1) for (const windows of windowsByLane.values()) for (const window of windows) {
      if (!ids.has(window.clip.id)) continue;
      clipStart = Math.min(clipStart, window.clip.start);
      clipEnd = Math.max(clipEnd, window.end);
    }
    pointerX.current = event.clientX;
    pointerY.current = event.clientY;
    moveStarted.current = false;
    dragRef.current = { namedGroup: group?.id, lockLane: !!group || groupedWindows.has(clip.id), laneId: lane.id, destination: lane.id, copy, clipId: clip.id, mode, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      startScroll: viewport.current?.scrollLeft ?? 0, clipStart, clipEnd, ids, delta: 0 };
    setDrag(dragRef.current);
  };
  const updateDrag = useCallback(() => {
    const old = dragRef.current;
    if (!old) return;
    const node = viewport.current;
    let pixels = pointerX.current - old.x;
    if (old.mode !== "left" && node?.clientWidth) {
      const left = node.getBoundingClientRect().left;
      const x = old.mode === "move" ? Math.max(left + laneHeaderWidth, pointerX.current) : pointerX.current;
      pixels = Math.min(x, left + node.clientWidth) - old.x + node.scrollLeft - old.startScroll;
    }
    const snapped = Math.round(pixels / zoom * 4) * Q / 4;
    const delta = old.mode === "move" ? (moveStarted.current ? Math.max(-old.clipStart, snapped) : 0) : snapped;
    let destination: string | null = old.laneId;
    if (old.mode === "move" && old.ids.size === 1 && !old.lockLane && Math.abs(pointerY.current - old.y) >= 3) {
      const hit = document.elementFromPoint(pointerX.current, pointerY.current);
      hoverRow(hit);
      const row = hit?.closest<HTMLElement>("[data-clip-lane]");
      destination = row && node?.contains(row) ? row.dataset.clipLane ?? null : null;
    } else hoverRow(null);
    if (delta !== old.delta || destination !== old.destination) {
      dragRef.current = { ...old, delta, destination };
      setDrag(dragRef.current);
    }
  }, [viewport, zoom, laneHeaderWidth, hoverRow]);
  const moveDrag = (event: React.PointerEvent) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== event.pointerId) return;
    if (Math.abs(event.clientX - active.x) >= 3) moveStarted.current = true;
    pointerX.current = event.clientX;
    pointerY.current = event.clientY;
    updateDrag();
  };
  useEffect(() => {
    const node = viewport.current;
    if (!canScroll || !node) return;
    let previous = performance.now(), remainder = 0;
    const advance = (now: number) => {
      const active = dragRef.current;
      if (!active || active.mode === "left") return;
      const left = node.getBoundingClientRect().left;
      const rightDistance = left + node.clientWidth - pointerX.current;
      const leftDistance = pointerX.current - (left + laneHeaderWidth);
      const zone = Math.min(EDGE_SCROLL_ZONE, (node.clientWidth - laneHeaderWidth) / 2);
      const edgeSpeed = (distance: number) => zone > 0 ? Math.min(1, Math.max(0, 1 - distance / zone)) : 0;
      // A quadratic ramp keeps small overshoots close to one measure per second.
      const moveSpeed = (distance: number) => distance < 0 && zone > 0
        ? 1 + 9 * Math.min(1, -distance / MOVE_SCROLL_MAX_DISTANCE) ** 2
        : edgeSpeed(distance);
      const speed = active.mode === "move"
        ? (moveStarted.current ? moveSpeed(rightDistance) - moveSpeed(leftDistance) : 0)
        : (pointerX.current > active.x ? edgeSpeed(rightDistance) : 0);
      if (speed) {
        // Carry fractional pixels across frames, including at overview zoom.
        remainder += speed * beatsPerBar * zoom * Math.min(64, now - previous) / 1000;
        const pixels = Math.trunc(remainder);
        if (pixels !== 0) {
          remainder -= pixels;
          node.scrollLeft += pixels;
          setScroll(node.scrollLeft);
          updateDrag();
        }
      } else remainder = 0;
      previous = now;
      frame = requestAnimationFrame(advance);
    };
    let frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [canScroll, viewport, laneHeaderWidth, beatsPerBar, zoom, updateDrag]);
  const endDrag = (event: React.PointerEvent) => {
    moveDrag(event);
    const current = dragRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    dragRef.current = null;
    setDrag(null);
    if (current.destination !== current.laneId || (current.copy && current.delta !== 0)) {
      suppressClipClick.current = true;
      const target = current.destination;
      if (!target) return;
      try {
        if (current.copy && current.ids.size > 1) {
          let selection: { laneId: string; clipId: string }[] = [];
          stageClipWindowEdit(base => {
            const placement = base === model && transfer?.group ? transfer.group :
              prepareSelectionCopy(base, sequencer, resolvedWindowIds(model, base, current.ids, "delete"));
            const result = placement.place(current.delta);
            selection = result.selection;
            return { model: result.model };
          });
          structure.clearSelection();
          select(current.namedGroup ? null : { ...selection[0], windowIds: selection.map(hit => hit.clipId) });
          setCut(null);
          setError(null);
          if (!current.namedGroup) focusHeader(selection[0].clipId);
          return;
        }
        const id = stageClipWindowEdit(base => {
          // Resolving a local edit can split a loop into several windows. Transfer all its resulting parts together.
          const ids = resolvedWindowIds(model, base, current.ids, "delete");
          const placement = base === model && destination === target && transfer?.placement
            ? transfer.placement : prepareClipTransfer(base, sequencer, ids, target, current.copy);
          return placement.place(current.delta);
        });
        structure.clearSelection();
        select({ laneId: target, clipId: id });
        setCut(null);
        setError(null);
        focusHeader(id);
      } catch (cause) { setError(transferMessage(cause, language)); }
      return;
    }
    if (!current.delta) {
      if (moveStarted.current) suppressClipClick.current = true;
      return;
    }
    suppressClipClick.current = true;
    const lane = model.lanes.find(l => l.id === current.laneId);
    const clip = lane?.clips.find(cl => cl.id === current.clipId);
    if (!lane || !clip) return;
    if (current.ids.size > 1) viewport.current?.focus({ preventScroll: true });
    else if (current.mode === "move") selectHeader(lane, clip);
    const issue = moveCheck?.(current.delta);
    if (issue) { setError(dropMessage(issue, language)); return; }
    editWindows(current.ids, current.mode, current.delta);
  };
  const cancelDrag = (event: React.PointerEvent) => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setDrag(null);
    }
  };
  const dragHandlers = { onPointerMove: moveDrag, onPointerUp: endDrag, onPointerCancel: cancelDrag, onLostPointerCapture: cancelDrag };
  const tree = (lane: ClipLane, clip: Clip, items: ContentItem[], path: string[], pass: number, depth = 0, origin = 0, repeatOffset?: number, onlyId?: string, loopPath?: string[], iteration = 0, inheritedMute = false): ReactNode => {
    const defs = definitionMap(lane); let cursor = 0;
    if (!items.length) return structure.boundary({ laneId: lane.id, clipId: clip.id, pass, parent: path }, 0);
    return items.map((item, itemIndex) => {
      if (onlyId && item.id !== onlyId) return null;
      const duration = contentLength(lane, [item], timings[lane.id]);
      const left = cursor * unit; cursor += duration;
      if (origin + left + duration * unit < scroll - laneHeaderWidth || origin + left > scroll + renderAhead) return null;
      const def = "definitionId" in item ? defs.get(item.definitionId)! : null;
      const itemPath = [...path, item.id];
      const muted = inheritedMute || ("muted" in item && item.muted);
      const loopIteration = loopPath?.every((part, i) => itemPath[i] === part) ? iteration : undefined;
      const occurrence = { laneId: lane.id, clipId: clip.id, path: itemPath, pass, loopIteration };
      const preview = def?.kind === "pattern" ? previewPattern(songEdits, occurrence, def) : null;
      const editDefinition = def ? (event: React.MouseEvent) => {
        event.stopPropagation();
        open(lane, clip, itemPath, pass, true, loopIteration, repeatOffset);
      } : undefined;
      const color = contentColors[def?.kind ?? "rest"];
      const target = { laneId: lane.id, clipId: clip.id, pass, parent: path, repeatOffset, loopIteration };
      const boundCurve = sequencer.controllerSequencers.some(t => t.id === lane.id && t.automationTarget && t.controllerMode === "curve");
      const visibleLeft = Math.max(0, scroll - laneHeaderWidth - origin - left, clip.start * unit - origin - left);
      const previewWidth = preview && preview !== def ? patternDuration(preview, timings[lane.id]) * unit : duration * unit;
      const visibleRight = Math.min(previewWidth, duration * unit, scroll + viewportWidth - origin - left, (clip.start + clip.length) * unit - origin - left);
      const lyrics = lyricLanes.has(lane.id) ? {
        width: previewWidth,
        start: Math.max(0, clip.start * unit - origin - left),
        end: Math.min(previewWidth, duration * unit, (clip.start + clip.length) * unit - origin - left),
      } : undefined;
      const restEnd = Math.min(duration, ((clip.start + clip.length) * unit - origin - left) / unit);
      const headerLeft = Math.max(0, scroll - origin - left, clip.start * unit - origin - left);
      const headerRight = Math.min(duration * unit, scroll + viewportWidth - laneHeaderWidth - origin - left, (clip.start + clip.length) * unit - origin - left);
      const itemWidth = headerRight - headerLeft;
      const grabItem = itemWidth < MIN_CLIP_CONTROL_WIDTH;
      // Each insertion button with its gap takes 23px. Reserve room for the name and transpose button.
      const crowdedHeader = itemWidth < (itemIndex === items.length - 1 ? 46 : 23) + MIN_CLIP_CONTROL_WIDTH;
      const editedName = editedNames?.get(draftKey({ target: occurrence }));
      const itemChanged = !!def && (editedName !== undefined || impact?.get(lane.id)?.definitions.has(def.id));
      const selectedItem = structure.isSelected(target,item.id);
      const related = !!def && structure.selectedTarget?.laneId === lane.id && structure.selectedDefinition?.id === def.id && !selectedItem;
      const relationship = def ? structure.relationships.get(lane.id)?.get(def.id) : undefined;
      const repeated = !!repeatOffset || clip.mode === 'loop' && (clip.repeatIndexBase ?? 0) + pass > 0;
      const sc = scopeCopy(language);
      const levels = def ? transposeLevels(lane, clip, occurrence) : [];
      const offset = addOffsets(levels);
      return <div data-content-muted={muted || undefined} data-arranger-grab-body={grabItem || undefined}
        onPointerDown={grabItem ? e => structure.pointerDown(e, target, item.id) : undefined}
        data-structure-node={JSON.stringify({ focus: target, index: itemIndex })} key={item.id} onContextMenu={event => {
        event.preventDefault(); event.stopPropagation(); contentMenu(lane, clip, pass, itemPath, event.clientX, event.clientY, repeatOffset, loopIteration);
      }} data-arrangement-edited={itemChanged || undefined} data-linked-highlight={related || undefined} data-loop-repetition={repeated || undefined} className={`absolute top-0 overflow-hidden rounded border ${color}`} style={{ outline: selectedItem ? "2px solid #67e8f9" : undefined, outlineOffset: -2, left, width: duration * unit, height: (boundCurve ? 108 : 46) + (lyrics ? LYRIC_HEIGHT : 0) + (def && def.kind !== "pattern" ? (2 - depth) * 22 : 0) }}>
        <div data-arranger-crowded-header={crowdedHeader || undefined} onDoubleClick={editDefinition} className="flex h-5 min-w-0 items-center gap-0.5 overflow-hidden" style={{marginLeft:headerLeft,width:Math.max(0,headerRight-headerLeft-2)}}>
        {structure.boundary(target, itemIndex)}
        {itemChanged && <span aria-hidden className="text-amber-300">✎</span>}
        {"muted" in item && item.muted && <VolumeX aria-hidden size={14} className="shrink-0 text-white" />}
        {relationship?.shared && <span className="shrink-0 text-[10px]" title={sc.linked} aria-label={sc.linked}>↔</span>}
        <button aria-description={muted ? t.muted : undefined} data-repeat-offset={repeatOffset} data-structure-key={JSON.stringify([lane.id, clip.id, pass, ...path, item.id])} onPointerDown={e => structure.pointerDown(e, target, item.id)} className="block h-5 min-w-0 flex-1 cursor-grab touch-none truncate px-1 text-left text-[10px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300" title={def ? `${def.kind}: ${editedName ?? def.name}` : c.rest}
          onClick={e => { e.stopPropagation(); selectContent(lane, clip, pass, path, item.id, e.shiftKey, repeatOffset, loopIteration); }}
          onKeyDown={e => { if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
            e.preventDefault(); const rect = e.currentTarget.getBoundingClientRect();
            contentMenu(lane, clip, pass, itemPath, rect.left, rect.bottom, repeatOffset, loopIteration); return;
          } if (!e.shiftKey && ["ArrowLeft","ArrowRight"].includes(e.key)) {e.preventDefault();e.stopPropagation();structure.nudge(target,item.id,(e.key==="ArrowLeft"?-1:1)*Q/4);} if (["Delete", "Backspace"].includes(e.key)) { e.preventDefault(); e.stopPropagation(); structure.remove(target, item.id); } if (e.shiftKey && ["ArrowLeft", "ArrowRight"].includes(e.key)) { e.preventDefault(); const next = structure.extendSelection(target,item.id,e.key === "ArrowLeft" ? -1 : 1); if(next)focusStructureOccurrence(lane,clip,next.focus.pass,[...next.focus.parent,next.id],next.focus.repeatOffset); } if (e.key === "Enter" && def) { e.stopPropagation(); open(lane, clip, itemPath, pass, true, loopIteration, repeatOffset); } }}>{def ? `${contentSymbols[def.kind]} ${editedName ?? def.name}` : c.rest}</button>
        {def && !crowdedHeader && structure.repeatHandle(target, item.id)}
        {def && ['sequencer','score','arpeggiator'].includes(lane.source) && headerRight>headerLeft && <LaneTransposeBadge target={occurrence} definition={def} levels={levels} width={Math.max(0,headerRight-headerLeft-(itemIndex===items.length-1?46:23))} language={language} onMenu={def.kind === "pattern" && lane.source !== "arpeggiator" ? showTransposeMenu : undefined} onOpen={openTranspose}/>}
        {itemIndex===items.length-1 && structure.boundary(target, items.length)}</div>
        {def?.kind==='pattern' && (['left','right'] as const).map(edge=><div key={edge} role="separator" aria-label={`${c.length}: ${def.name} ${edge==='left'?t.leftEdge:t.rightEdge}`} aria-orientation="vertical" tabIndex={0} className={`absolute bottom-0 top-5 z-20 w-2 cursor-ew-resize ${edge==='left'?'left-0':'right-0'} hover:bg-cyan-300/50 focus:bg-cyan-300/50`} onPointerDown={e=>structure.resizeDown(e,target,item.id,edge)} onKeyDown={e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();e.stopPropagation();structure.resize(target,item.id,edge,(e.key==='ArrowLeft'?-1:1)*localBeatTicks(timings[lane.id]));}}}/>)}
        {!def && itemIndex===items.length-1 && visibleRight>visibleLeft && <div role="separator" aria-label={`${c.length}: ${c.rest}`} title={t.restResize} aria-orientation="vertical" tabIndex={0} aria-valuenow={duration/Q} aria-valuetext={`${duration/Q} ${c.beats}`} className="absolute bottom-0 top-5 z-20 w-2 cursor-ew-resize bg-slate-500/40 hover:bg-cyan-300/50 focus:bg-cyan-300/50" style={{left:restEnd*unit-10}} onPointerDown={e=>structure.resizeDown(e,target,item.id,'right',restEnd)} onKeyDown={e=>{if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();e.stopPropagation();structure.resize(target,item.id,'right',(e.key==='ArrowLeft'?-1:1)*Q/4,restEnd);}}}/>}
        {def?.kind === "pattern" ? boundCurve && !grabItem ? visibleRight > visibleLeft && <div style={{ marginLeft: visibleLeft, width: visibleRight - visibleLeft }} onPointerDown={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
          {renderAutomation?.(occurrence, [visibleLeft / previewWidth, visibleRight / previewWidth]) ??
            <button className="block w-full" aria-label={`${c.edit}: ${def.name}`} onClick={() => open(lane, clip, itemPath, pass, true, loopIteration, repeatOffset)}><PatternPreview definition={preview ?? def} timing={timings[lane.id]} height={72} visibleRange={[visibleLeft / previewWidth, visibleRight / previewWidth]} /></button>}
        </div> : <div style={{ width: previewWidth }} onClick={e => { e.stopPropagation(); selectContent(lane, clip, pass, path, item.id, e.shiftKey, repeatOffset, loopIteration); }} onDoubleClick={editDefinition}><PatternPreview definition={preview ?? def} lyrics={lyrics} offset={offset} timing={timings[lane.id]} controller={sequencer.controllerSequencers.find(t => t.id === lane.id)} /></div>
          : def ? <div className="relative mt-px">{tree(lane, clip, def.children, itemPath, pass, depth + 1, origin + left, repeatOffset, undefined, loopPath, iteration, muted)}</div> : null}
        {muted && (!inheritedMute || onlyId) && <span aria-hidden className="arranger-mute-overlay" />}
      </div>;
    });
  };
  const revealTrack = (lane: ClipLane) => {
    if (lane.instrumentId) expand(lane.instrumentId);
    if (lane.arpeggiatorId) setCollapsedArps(prev => ({ ...prev, [lane.arpeggiatorId!]: false }));
    focusTrackChannel(lane.id);
  };
  const selectMovedTrack = (lane: ClipLane) => {
    structure.clearSelection();
    select({ laneId: lane.id });
    setError(null);
    revealTrack(lane);
  };
  const addTrack = (kind: ClipLane["source"], destination?: TrackDestination) => {
    const create = () => {
      const target = onAddLane?.(kind, destination);
      if (!target) return;
      useAppStore.setState({ clipEditingKey: null });
      shell?.revealEditor();
      structure.clearSelection();
      select({ laneId: target.laneId, clipId: target.clipId });
      const lane = useAppStore.getState().sequencer.clipArrangement?.lanes.find(l => l.id === target.laneId);
      if (lane) revealTrack(lane);
    };
    if (requestClose && editingTarget) requestClose(create);
    else create();
  };
  const selectedRow = selectedLane && rows.find(row => [...row.lanes, ...row.automation].some(l => l.id === selectedLane.id));
  const selectedOwner = selectedRow?.instrument;
  const selectedTarget = selectedLane?.source === "arpeggiator" && selectedRow?.arp
    ? arpTarget(selectedLane, selectedRow.arp, bindings) : selectedOwner;
  const selectedInstrument = selectedTarget ? patches.find(p => p.id === selectedTarget.patchId)?.name ?? selectedTarget.patchId
    : selectedLane?.source === "arpeggiator" ? arpeggiatorCopy(language).missing
    : selectedLane?.instrumentId ? instrumentLaneCopy[language].unassigned : selectedTrack && instrumentName?.(selectedTrack);
  const laneActions = selectedLane && (
    <div className={shell ? "ws-lane-actions" : "flex w-full flex-col items-start gap-2"}>
      {shell && selectedClip && selectedTrack && <strong>{selectedTrack.name}</strong>}
      <div className="grid w-full grid-cols-2 gap-1.5">
        {([-1, 1] as const).map(direction => {
          const groups = rows.map(r => [...r.lanes, ...r.automation].map(l => l.id)).filter(ids => ids.length);
          const group = groups.findIndex(ids => ids.includes(selectedLane.id));
          const siblings = groups[group];
          const index = siblings.indexOf(selectedLane.id);
          const sameLevel = selectedRow?.automation.some(l => l.id === siblings[index + direction]) === selectedRow?.automation.some(l => l.id === selectedLane.id);
          const within = sameLevel && (!selectedRow?.arp || index > 0 && index + direction > 0) && index + direction >= 0 && index + direction < siblings.length;
          const adjacent = group + direction;
          return <button key={direction} className={clipButton} disabled={!within && (adjacent < 0 || adjacent >= groups.length)}
            onClick={() => {
              const moved = attempt(() => {
                if (within) [siblings[index], siblings[index + direction]] = [siblings[index + direction], siblings[index]];
                else [groups[group], groups[adjacent]] = [groups[adjacent], groups[group]];
                const byId = new Map(model.lanes.map(l => [l.id, l]));
                const lanes = groups.flat().map(id => byId.get(id)!);
                return { ...model, revision: model.revision + 1, lanes };
              }, c.edit);
              if (moved) structure.keepSelectionAt(moved.revision);
            }}>
            <span aria-hidden="true">{direction < 0 ? "↑" : "↓"}</span> {direction < 0 ? labels.moveTrackUp : labels.moveTrackDown}
          </button>;
        })}
      </div>
      {selectedClip && !selectedRow?.ownerId && <AutomationGenerator laneId={selectedLane.id} clipId={selectedClip.id} language={language} />}
    </div>
  );
  const removeLaneAction = selectedLane && onRemoveLane && (
    <div className="arranger-remove-actions">
      <button className={clipButtonClass("remove")} disabled={engineRunning && !!(selectedOwner || selectedLane.instrumentId || selectedRow?.arp)} onClick={() => {
        const copy = arpeggiatorCopy(language);
        const warning = selectedRow?.arp && selectedLane.source === "arpeggiator" && selectedRow.lanes.length > 1
          ? " " + (arpTarget(selectedLane, selectedRow.arp, bindings) ? copy.direct : copy.orphan) : "";
        confirmDelete(c.removeTrack, selectedTrack?.name, () => onRemoveLane(selectedLane.id), labels.confirmRemoveTrack(selectedTrack?.name ?? selectedLane.id) + warning);
      }}>{c.removeTrack}</button>
    </div>
  );
  const timelineMarkers = <>
    <span className="pointer-events-none absolute inset-y-0 z-10 border-l border-dashed border-amber-400/80" title={c.songEnd} style={{ left: songEnd * unit }} />
    {position * unit + 1 <= width && <span data-arranger-playhead className={"pointer-events-none absolute inset-y-0 z-10 bg-cyan-300 " + (playheadHover ? "w-[3px] shadow-[0_0_5px_cyan]" : "w-px")} style={{ left: position * unit }} />}
  </>;
  return <section data-clip-performance data-workspace-arranger={shell ? "" : undefined} data-fit-tracks={shell && fitTracks || undefined} className="relative mt-4 min-w-0 rounded-xl border border-slate-700 bg-slate-950/85 p-3" aria-label={c.title}>
    {shell && <WorkspacePanel name="editorCommand"><button aria-pressed={!!editingTarget && !shell.editorHidden} onClick={() => {
      if (shell.editorHidden && editingTarget) { shell.revealEditor(); return; }
      if (editingTarget) { shell.closeDock(); return; }
      if (selectedLane && selectedClip && editorTarget) open(selectedLane, selectedClip, editorTarget.path, editorTarget.pass, true, editorTarget.loopIteration, structure.focus?.repeatOffset);
    }} disabled={!editingTarget && !editorTarget}>{shellCopy[language].editor}</button></WorkspacePanel>}
    {onHelpRequest && <HelpIconButton guiLanguage={language} onClick={() => onHelpRequest("sequencer_clip_arranger")} />}
    <div className={`mb-3 flex flex-wrap items-center gap-2 ${onHelpRequest ? "pr-8" : ""}`}><h2 className="mr-auto text-sm font-semibold text-cyan-100">{c.title}</h2>{transport}
      <SongMaterials onHelpRequest={onHelpRequest} drag={item=>{setDragMaterial(item);if(!item)setGhost(undefined)}} key={generation} language={language} position={position} action={materials} clear={()=>setMaterials(undefined)}
        selected={ids=>{const lane=useAppStore.getState().sequencer.clipArrangement?.lanes.find(l=>l.clips.some(w=>w.id===ids[0]));
          if(lane)select({laneId:lane.id,clipId:ids[0],windowIds:ids})}}/>
    {shell && <ScratchToggle language={language} />}
      {!shell && onSeek && <label className="text-xs text-slate-400">{c.position} <PositionInput key={generation} className={clipInput} beats={position / Q} onSeek={onSeek} /></label>}
      {loopTarget && onLoopChange && <button className={clipButton + (sequencer.arrangerLoopSelection ? " !border-amber-300 !bg-amber-300 !text-slate-950 ring-2 ring-amber-300" : "")} aria-pressed={!!sequencer.arrangerLoopSelection} title={sequencer.arrangerLoopSelection ? c.clearLoop : c[loopTarget.label]} onClick={() => onLoopChange(sequencer.arrangerLoopSelection ? null : loopTarget.range)}>{c.loop}</button>}
      <label className="flex items-center gap-2 text-xs text-slate-400">{c.zoom}<input aria-label={c.zoom} type="range" min="0" max="100" value={sliderValue} onChange={e => changeZoom(Number(e.target.value))} /></label>
      <ArrangerFollowPlayhead language={language} checked={followPlayhead} onChange={setFollowPlayhead} />
      {instrumentIds.length > 0 && <>
        <button type="button" className={clipButton} disabled={instrumentIds.every(id => folded.has(id))} onClick={() => foldAll(true)}>{foldCopy[language].collapse}</button>
        <button type="button" className={clipButton} disabled={!instrumentIds.some(id => folded.has(id))} onClick={() => foldAll(false)}>{foldCopy[language].expand}</button>
      </>}
      {shell && <button className={clipButton} aria-pressed={fitTracks} onClick={() => setFitTracks(!fitTracks)}>{shellCopy[language].fit}</button>}
    </div>
    <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-slate-400">
      <label>{c.songEnd} · {c.beats} <input className={clipInput} aria-label={c.songEnd} type="number" min={lastClipEnd / Q} step="0.25" key={songEnd} defaultValue={songEnd / Q} onBlur={e => { const end = Number(e.target.value) * Q; if (end !== songEnd) setSongEnd(end); }} /></label>
      <button className={clipButtonClass("edit")} disabled={songEnd === lastClipEnd} onClick={() => setSongEnd(lastClipEnd)}>{c.fitSong}</button>
    </div>
    <div data-arranger-viewport tabIndex={-1} style={{
      ...(shell && { "--tracks": Math.max(1, visibleRows), "--beat-width": zoom + "px", "--header-width": laneHeaderWidth + "px" }),
      // Ignore horizontal drift during vertical swipes.
      overflowX: following ? "hidden" : undefined
    } as CSSProperties}
      onDragOver={e=>{if(e.dataTransfer.types.includes(mime)){
        e.preventDefault();e.dataTransfer.dropEffect="copy";
        setGhost(snappedStart(e.clientX-e.currentTarget.getBoundingClientRect().left+e.currentTarget.scrollLeft+followOffset.current-laneHeaderWidth));
      }}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))setGhost(undefined)}}
      onDrop={e=>{const id=e.dataTransfer.getData(mime);if(!id)return;e.preventDefault();setGhost(undefined);
        const at=snappedStart(e.clientX-e.currentTarget.getBoundingClientRect().left+e.currentTarget.scrollLeft+followOffset.current-laneHeaderWidth);
        setMaterials({drop:{id,at,lane:(e.target as HTMLElement).closest<HTMLElement>("[data-clip-lane]")?.dataset.clipLane}});
      }} onKeyDownCapture={restoreNativeScroll} onKeyDown={e => {
      if (e.key === "Escape") {
        rulerLoop.cancel();
        marquee.cancel();
        if (dragRef.current) { suppressClipClick.current = true; dragRef.current = null; setDrag(null); }
      }
      if (e.target === e.currentTarget && selectedClip && (e.key === "Delete" || e.key === "Backspace")) {
        e.preventDefault(); removeWindows(gestureIds(selectedClip.id));
      }
    }} onPointerDown={marquee.start} onPointerDownCapture={e => {
      if (e.target !== e.currentTarget) restoreNativeScroll();
      suppressClipClick.current = false;
      structure.startPointer();
    }} onClickCapture={e => {
      const dragged = suppressClipClick.current && e.detail > 0;
      suppressClipClick.current = false;
      if(dragged || structure.consumeGestureClick()){e.stopPropagation();return;}
      const target = e.target as Element;
      if (target.closest("dialog, [data-track-menu], [role=menu]")) return;
      if (e.detail === 0 && target.closest("[data-ruler-range]")) return;
      if (!target.closest("[data-clip-group], [data-playhead-handle], [data-arranger-cut], [data-arranger-clip], [data-instrument-header], [data-instrument-overview], [data-lane-controllers], [data-track-routing]")) { select(null); structure.clearSelection(); }
    }} onContextMenuCapture={e => {
      if ((e.target as Element).closest("[data-clip-group]")) return;
      const laneId = playheadLane(e);
      if (!laneId) return;
      e.preventDefault(); e.stopPropagation();
      setClipMenu(null);
      setTimeMenu({ kind: "playhead", tick: Math.round(position), laneId, x: e.clientX, y: e.clientY });
    }} onPointerLeave={() => setPlayheadHover(false)} onPointerMove={event => {
      setPlayheadHover(!event.buttons && (!!(event.target as Element).closest("[data-playhead-handle]") || !!playheadLane(event)));
      marquee.move(event);
      structure.pointerMove(event);
      const destination = structure.dragDestinationLane(event);
      if (destination) setExpanded(destination);
    }} onPointerUp={e => { marquee.end(e); structure.pointerUp(e); }} onPointerCancel={e => { marquee.lost(e); structure.cancelDrag(); }} onLostPointerCapture={e => { marquee.lost(e); if (e.target === e.currentTarget) structure.lostCapture(); }} ref={viewport} className="overflow-x-auto" onScroll={e => {
      retainScroll();
      setScroll(e.currentTarget.scrollLeft + followOffset.current);
    }}>
      <div ref={trackWindow} className="grid min-h-full grid-cols-[minmax(0,1fr)]">
      <div data-arranger-canvas ref={canvas} style={{ position: "relative", width: width + laneHeaderWidth, minWidth: "100%", minHeight: "100%", paddingBottom: 16 }}>
        {ghost!==undefined&&<span className="absolute inset-y-0 z-30 pointer-events-none border-l-2 border-amber-300 text-amber-200" style={{left:laneHeaderWidth+ghost*unit}}>{ghost/Q} ♩
          {dragMaterial?.preview?.map((lane,i)=><span key={i} className="absolute left-0" style={{top:30+i*21}}>
            {lane.map(([start,length],j)=><span key={j} className="absolute h-4 rounded border border-amber-300 bg-amber-300/30" style={{left:start*unit,width:length*unit}}/>)}
          </span>)}</span>}
        <div data-arranger-ruler {...rulerLoop.handlers} title={c.rulerHint} style={{ marginLeft: laneHeaderWidth }}
          className="relative h-6 touch-none select-none cursor-crosshair overflow-hidden border-b border-slate-800"
          onClick={e => onSeek?.(Math.max(0, Math.round((e.clientX - e.currentTarget.getBoundingClientRect().left) / zoom * 4) * 2))}>
          {rulerRange && <button type="button" data-ruler-range aria-label={c.rangeActions} title={c.rangeActions}
            className="absolute inset-y-0 cursor-crosshair border-x border-amber-300 bg-amber-400/20 focus-visible:outline focus-visible:outline-amber-300"
            onContextMenu={e => { e.preventDefault(); openRangeMenu(e.clientX, e.clientY); }}
            onClick={e => {
              if (e.detail !== 0) return;
              e.stopPropagation();
              const box = e.currentTarget.getBoundingClientRect();
              openRangeMenu(box.left, box.bottom);
            }}
            style={{ left: rulerRange.startStep * pixelsPerStep, width: (rulerRange.endStep - rulerRange.startStep) * pixelsPerStep }} />}
          {grid.filter(mark => mark.label).map(mark => <span aria-hidden key={mark.tick} className={"arranger-grid-label pointer-events-none " + mark.level} style={{ left: mark.tick * unit }}>{mark.label}</span>)}
          <button data-playhead-handle className="arranger-playhead-handle" title={c.playheadActions}
            aria-label={c.playheadActions} style={{ left: position * unit }}
            onPointerDown={e => e.stopPropagation()}
            onPointerEnter={() => setPlayheadHover(true)} onPointerLeave={() => setPlayheadHover(false)}
            onClick={e => {
              e.stopPropagation();
              const box = e.currentTarget.getBoundingClientRect();
              setTimeMenu({ kind: "playhead", tick: Math.round(position), x: box.left, y: box.bottom, laneId: selectedLane?.id });
            }} onContextMenu={e => { e.preventDefault(); e.currentTarget.click(); }} />
        </div>
        <div aria-hidden className="arranger-grid-lines" style={{ left: laneHeaderWidth }}>{grid.map(mark => <i key={mark.tick} data-level={mark.level} style={{ left: mark.tick * unit }} />)}</div>
        {rows.flatMap(row => {
          const owner = row.instrument;
          const ownerName = owner ? row.patch?.name ?? owner.patchId : instrumentLaneCopy[language].unassigned;
          const showAutomation = automationVisible(row);
          const isFolded = !!row.ownerId && folded.has(row.ownerId);
          const onFold = (only: boolean, target: HTMLElement) => toggle(row.ownerId!, only, target);
          const arp = row.arp;
          const header = arp ? <div key={"arp:" + arp.id} data-arp-row={arp.id}
            style={{ paddingTop: groupLabels.padding.get("arp:" + arp.id) }} className="bg-slate-900">
            <ArpTrackHeader arp={arp} lane={row.lanes[0]} language={language} error={setError}
              collapsed={!!collapsedArps[arp.id]} toggle={() => setCollapsedArps(prev => ({ ...prev, [arp.id]: !prev[arp.id] }))}
              select={laneId => select({ laneId })} />
          </div> : row.ownerId && <div key={"instrument:" + row.ownerId} data-instrument-row={row.ownerId} data-folded-instrument={isFolded || undefined} style={groupLabelSpace(groupLabels.padding.get("instrument:" + row.ownerId))}
            className={`relative flex border-t border-t-slate-500 border-b border-b-slate-700 ${isFolded ? "" : "bg-[#05080c]"}`}>
            <div className="sticky left-0 z-20 shrink-0 border-r border-slate-700 bg-[#05080c] px-2 py-1" style={{ width: laneHeaderWidth }}>
              <InstrumentTrackHeader folded={isFolded} onFold={onFold}
                changed={[...row.lanes, ...row.automation].some(lane => impact?.has(lane.id))}
                laneIds={[...row.lanes, ...row.automation].map(l => l.id)} ownerId={row.ownerId} owner={owner} name={ownerName}
                language={language} error={setError} hasAutomation={!!row.automation.length} open={showAutomation}
                toggle={() => setAutomationOpen(previous => ({ ...previous, [row.ownerId!]: !showAutomation }))}
                canAdd={row.hasMappings}
                reveal={() => setAutomationOpen(previous => ({ ...previous, [row.ownerId!]: true }))}
                sourceClip={selectedClip && selectedLane && (row.lanes.some(l => l.id === selectedLane.id) || owner && insertOwners[owner.id] === selectedRow?.ownerId && !!selectedRow?.lanes.includes(selectedLane))
                  ? { laneId: selectedLane.id, clipId: selectedClip.id } : undefined}
                add={source => {
                  if (!owner) return;
                  try {
                    const id = addInstrumentLane(source, owner.id);
                    if (id) {
                      select({ laneId: id }); setError(null);
                      requestAnimationFrame(() => viewport.current?.querySelector<HTMLElement>(`[data-clip-lane="${CSS.escape(id)}"] [data-clip-timeline]`)?.focus({ preventScroll: true }));
                    }
                  } catch (e) { setError(String(e)); }
                }} />
            </div>
            {isFolded && <InstrumentOverview lanes={row.lanes} automation={row.automation} unit={unit} name={ownerName}
              onExpand={target => onFold(false, target)}>{timelineMarkers}</InstrumentOverview>}
          </div>;
          if (isFolded || arp && collapsedArps[arp.id]) return [header];
          return [header, ...[...row.lanes, ...(showAutomation ? row.automation : [])].map(trackLane => {
          const lane = trackLane;
          const labelPadding = groupLabels.padding.get("lane:" + lane.id) ?? 0;
          const track = sequencer[sourceKeys[lane.source]].find(t => t.id === lane.id);
          const automation = track && "automationTarget" in track && track.automationTarget ? track : undefined;
          const controls = automation?.automationTarget?.controllerNodeIds;
          const savedLabel = automation?.name.match(/ · (CC \d+ · .*)$/)?.[1];
          const controlNames = controls?.map(id => row.patch?.performance_controllers?.find(c => c.node_id === id)?.label ?? id);
          const laneName = automation ? savedLabel ?? `CC ${automation.controllerNumber} · ${controlNames?.join(", ")}` : track?.name ?? lane.id;
          const instrument = row.ownerId || isDetached(lane) ? undefined : track && instrumentName?.(track);
          const detailed = expanded === lane.id;
          const showLyrics = lyricLanes.has(lane.id);
          const lyricHeight = showLyrics ? LYRIC_HEIGHT : 0;
          const expandedHeight = track && "automationTarget" in track && track.automationTarget && track.controllerMode === "curve"
            ? lane.clips.some(cl => cl.children.some(item => "definitionId" in item && lane.definitions.find(d => d.id === item.definitionId)?.kind !== "pattern")) ? 198 : 154 : 152 + lyricHeight;
          const windowHeight = detailed ? expandedHeight - 14 : 40 + lyricHeight;
          const timing = timings[lane.id], localBeat = localBeatTicks(timing);
          const localGrid = detailed && timing && (localBeat !== Q || timing.meterNumerator !== beatsPerBar || timing.meterDenominator !== sequencer.timing.meterDenominator || timing.beatRateNumerator !== timing.beatRateDenominator)
            ? timelineGrid(localBeat, timing.meterNumerator, zoom, fromTick, toTick, timing.stepsPerBeat) : null;
          const titleButton = <button className="truncate text-left text-xs font-semibold text-slate-200" aria-expanded={detailed} aria-description={instrument} onClick={() => { structure.cancelDrag(); setExpanded(detailed ? null : lane.id); if (shell) { structure.clearSelection(); select({ laneId: lane.id }); } }}>{detailed ? "▾" : "▸"} {laneName}{impact?.has(lane.id) && <span className="text-amber-300" aria-label={c.unsaved}> ✎</span>}</button>;
          return <div key={lane.id}><div className="relative flex border-b border-slate-800 data-[expanded=true]:bg-cyan-400/15" data-clip-lane={lane.id} data-window-height={windowHeight} data-lyric-height={lyricHeight || undefined} data-instrument-id={row.ownerId} data-child-lane={row.ownerId || arp ? true : undefined} data-expanded={detailed} style={{ ...groupLabelSpace(labelPadding), minHeight: detailed ? expandedHeight + (localGrid ? 18 : 0) + labelPadding : shell && fitTracks && !labelPadding && !showLyrics ? undefined : windowHeight + 8 + labelPadding }}>
            <div style={{ width: laneHeaderWidth }} className={`sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r border-slate-700 px-2 py-1 ${detailed ? "bg-cyan-950" : "bg-slate-950"}`}>
              <TrackPatternMenu key={generation} lane={model.lanes.find(item => item.id === lane.id)!} name={laneName}
                language={language} timing={timing} addClip={automation?.automationSuspended ? undefined : () =>
                  createEmpty(lane, Math.max(0, ...lane.clips.map(cl => cl.start + cl.length)))}>
                {track && !automation ? <PerformanceDeviceName kind={sourceKeys[lane.source]} device={track} fallback={lane.id}
                  sequencer={sequencer} guiLanguage={language} onRename={useAppStore.getState().renamePerformanceDevice}>
                  {titleButton}
                </PerformanceDeviceName> : titleButton}
              </TrackPatternMenu>
              {!row.ownerId && !arp && !isDetached(lane) && <div data-track-routing className="flex min-w-0 items-center gap-1">
                <ArrangeTrackRouting id={lane.id} kind={lane.source} language={language} moved={selectMovedTrack} />
                {instrument && <div className="truncate text-[11px] leading-tight text-slate-300" title={instrument}>{instrument}</div>}
              </div>}
              <div className="text-[10px] text-slate-400">{c[lane.source === "sequencer" ? "melodic" : lane.source]}
                {lane.instrumentId && track && "controllerNumber" in track && <label className="ml-2 text-slate-300">CC{" "}
                  <input type="number" min={0} max={127} aria-label={SEQUENCER_UI_COPY[language].controllerNumber + " · " + laneName}
                    className="w-12 rounded border border-slate-600 bg-slate-900 px-1 text-xs text-slate-100"
                    value={track.controllerNumber} onChange={e => useAppStore.getState().setControllerSequencerNumber(lane.id, Number(e.target.value))} />
                </label>}
                {track && "automationSuspended" in track && track.automationSuspended && <span title={automationCopy(language).suspended} aria-label={automationCopy(language).suspended} className="text-amber-300">⚠</span>}</div>
              <div className="flex flex-wrap items-center gap-1 text-[10px] text-slate-500">{laneControls?.(lane.id)}
                {track && isNoteSource(lane.source) && <TrackMove lane={lane} name={track.name} language={language} error={setError}
                  current={arp ? "arp:" + arp.id : row.ownerId ? "instrument:" + row.ownerId : undefined}
                  moved={selectMovedTrack} />}
                {!row.ownerId && !arp && !isDetached(lane) && shell?.laneControllers(lane.id)}<button disabled={automation?.automationSuspended} className={`ml-auto rounded border px-2 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${clipButtonTone.add}`} aria-label={`${c.add}: ${track?.name}`} onClick={() => { createEmpty(lane,Math.max(0,...lane.clips.map(cl=>cl.start+cl.length))); }}>+</button></div>
            </div>
            <div data-clip-timeline tabIndex={-1} className="relative flex-1 select-none" onDoubleClick={e => {
              if (e.target === e.currentTarget) { createEmpty(lane,snappedStart(e.clientX - e.currentTarget.getBoundingClientRect().left)); }
            }}>
              {Array.from(impact?.get(lane.id)?.clips.values() ?? []).map(change => {
                const old = change.before;
                return old && (change.kind === "deleted" || change.kind === "moved") && <div key={old.id} aria-hidden className="arranger-old-window" style={{ left: old.start * unit, width: old.length * unit, height: windowHeight }} />;
              })}
              {localGrid && timing && <div className="arranger-local-grid" aria-label={labelsEdit.localGrid}>
                {localGrid.map(mark => <i key={mark.tick} data-level={mark.level} style={{ left: mark.tick * unit }}>{mark.label}</i>)}
                <span style={{ left: scroll }}>{labelsEdit.localGrid} · {timing.meterNumerator}/{timing.meterDenominator} · {timing.beatRateNumerator}/{timing.beatRateDenominator}×</span>
              </div>}
              {timelineMarkers}
              {overlap?.laneId === lane.id && <div aria-hidden className="arranger-clip-overlap"
                style={{ left: overlap.start * unit, width: (overlap.end - overlap.start) * unit, height: windowHeight }}>
                <span>{dropError}</span>
              </div>}
              {drag && !groupCopy && destination === lane.id && <div className="arranger-clip-drop" data-blocked={!!dropError}
                style={{ left: (drag.clipStart + drag.delta) * unit, width: Math.max(2, (drag.clipEnd - drag.clipStart) * unit), height: windowHeight }}>
                <span>{drag.copy && !dropError && "＋ "}{dropError ?? `${track?.name ?? lane.id} · ${c.start} ${(drag.clipStart + drag.delta) / Q}`}</span>
              </div>}
              {groupCopy && drag.delta !== 0 && windowsByLane.get(lane.id)?.filter(w => drag.ids.has(w.clip.id)).map(w =>
                <div key={w.clip.id} className="arranger-clip-drop" data-blocked={!!dropError}
                  style={{ left: (w.clip.start + drag.delta) * unit, width: (w.end - w.clip.start) * unit, height: windowHeight }}>
                  <span>{dropError && !visibleOverlap ? dropError : "＋ " + clipDisplayName(lane, w.clip)}</span>
                </div>)}
              {(windowsByLane.get(lane.id) ?? []).map(window => {
                const moving = drag?.ids.has(window.clip.id) ? drag : null;
                if (!moving && (window.end * unit <= scroll - laneHeaderWidth || window.clip.start * unit >= scroll + renderAhead)) return null;
                const compound = window.parts.length > 1;
                const whole = window.clip;
                const colourStyle = whole.outlineColor
                  ? { borderColor: whole.outlineColor, "--clip-tint": whole.outlineColor + "33" } as CSSProperties
                  : undefined;
                const groupHighlight = groupedWindows.get(whole.id)?.includes(hoveredGroup ?? focusedGroup ?? "");
                const highlighted = previewIds ? previewIds.has(whole.id) : !hasContentSelection && (selectedWindow?.clip.id === whole.id || rangeIds.has(whole.id));
                const moveDelta = moving?.mode === "move" && !moving.copy && (moving.ids.size > 1 || moving.destination === lane.id) ? moving.delta : 0;
                const leftTrim = moving?.mode === "left" ? moving.delta : 0;
                const rightTrim = moving?.mode === "right" ? moving.delta : 0;
                const windowStart = whole.start + moveDelta + leftTrim;
                const resizeHandles = (["left", "right"] as const).map(edge => <div key={edge} role="separator"
                  aria-label={`${c.length}: ${edge === "left" ? t.leftEdge : t.rightEdge}`} aria-orientation="vertical" tabIndex={0}
                  className={`absolute inset-y-0 ${compound ? "z-[13]" : "z-10"} w-2 cursor-ew-resize touch-none hover:bg-cyan-300/30 focus-visible:bg-cyan-300/30 ${edge === "left" ? "left-0" : "right-0"}`}
                  onPointerDown={e => startDrag(e, lane, whole, edge, window.end)}
                  onKeyDown={e => { if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                    e.preventDefault(); editWindows(gestureIds(whole.id), edge, e.key === "ArrowLeft" ? -Q / 4 : Q / 4);
                  } }} />);
                return <div key={whole.id} className={compound ? "arranger-compound" : "contents"}
                  data-group-highlight={compound && groupHighlight || undefined} data-arranger-clip={compound ? whole.id : undefined} data-selected-window={compound && highlighted || undefined}
                  data-colored-window={compound && !!whole.outlineColor || undefined}
                  style={compound ? {...colourStyle, left: windowStart * unit, width: Math.max(2, (window.end - whole.start + rightTrim - leftTrim) * unit),
                    height: windowHeight} : undefined}
                  {...(compound ? dragHandlers : {})} onContextMenuCapture={compound ? e => {
                    if ((e.target as Element).closest("[data-transpose-target]") ||
                        (!multiple && (e.target as Element).closest("[data-content-muted]"))) return;
                    if (highlighted || (e.target as Element).closest("[data-clip-header]")) {
                      e.preventDefault(); e.stopPropagation(); showClipMenu(lane, whole, e.clientX, e.clientY);
                    }
                  } : undefined}>
                {compound && <button data-clip-header title={c.boundary} aria-pressed={highlighted} className="arranger-compound-header"
                  onClick={e => selectHeader(lane, whole, e.shiftKey)} onPointerDown={e => startDrag(e, lane, whole, "move", window.end)}
                  onDoubleClick={e => {
                    const tick = whole.start + (e.clientX - e.currentTarget.getBoundingClientRect().left) / unit;
                    const part = window.parts.find(p => p.start + p.length > tick) ?? whole;
                    const at = Math.floor(tick);
                    const hit = resolveClip(lane, part, at, at + 1, timing)[0];
                    const loop = hit?.loopIteration === undefined ? undefined : occurrenceLoop(lane, part, timing);
                    const target = hit?.definition ? {path:loop?.path ?? hit.path.slice(0,1), pass:hit.pass, loopIteration:hit.loopIteration} : firstVisibleTarget(lane, part, timing);
                    if (target) open(lane, part, target.path, target.pass, true, target.loopIteration);
                  }}
                  onKeyDown={e => handleHeaderKey(e, lane, whole)}>{clipDisplayName(lane, whole)}</button>}
                {window.parts.map(sourceClip => {
                // The active tree retains its editable placement IDs. Other windows of a
                // linked structural edit can draw their validated content and geometry directly.
                const linkedLane = displayDraft?.cursor && displayDraft.editIntent?.scope === "all" &&
                  displayDraft.laneId === trackLane.id && displayDraft.clipId !== sourceClip.id
                  ? projected?.lanes.find(l => l.id === trackLane.id) : undefined;
                const placed = linkedLane ? linkedLane.clips.find(c => c.id === sourceClip.id) : sourceClip;
                const clip = placed && moveDelta ? { ...placed, start: placed.start + moveDelta } : placed;
                if (!clip || (!moving && ((clip.start + clip.length) * unit <= scroll - laneHeaderWidth || clip.start * unit >= scroll + renderAhead))) return null;
                const lane = linkedLane ?? trackLane;
                const editingStructure = displayDraft?.laneId === lane.id && displayDraft.clipId === clip.id ? displayDraft : null;
                // A structural draft addresses its pass directly. The projected split
                // window has a new source offset relative to that pass.
                const projectedPart = !editingStructure && projected !== model && clip.mode === 'loop'
                  ? projected?.lanes.find(l => l.id === lane.id)?.clips.find(part => part.id === clip.id) : undefined;
                const originalClip = editingStructure ? structureClip(editingStructure, timings) : clip;
                const duration = Math.max(1, contentLength(lane, originalClip.children, timings[lane.id]));
                const draftDuration = contentLength(lane, clip.children, timings[lane.id]);
                const geometry = editingStructure ? structureDisplayGeometry(originalClip, isExpandedStructure(editingStructure)?editingStructure.expanded!.contentTicks:duration, draftDuration, editingStructure.pass) : {length: clip.length, left: (pass: number) => pass * duration - clip.offset};
                const partTrim = sourceClip.id === whole.id ? leftTrim : 0;
                const left = clip.start + partTrim;
                const lastEdit = editingStructure?.commands[editingStructure.cursor - 1];
                const displayLength = lastEdit?.kind === 'repeat' && lastEdit.count === 'fill' ? originalClip.length : geometry.length;
                const length = displayLength - partTrim + (sourceClip === window.parts[window.parts.length - 1] ? rightTrim : 0);
                const editedIteration = editingStructure?.editIntent?.scope === "local" ? editingStructure.editorTarget?.loopIteration : undefined;
                const draftLoop = occurrenceLoop(lane, clip, timing);
                // Untouched iterations retain their authored content and time while the local edit is pending.
                const scopedLoop = editedIteration === undefined ? draftLoop : occurrenceLoop(lane, originalClip, timing);
                const loopStart = scopedLoop?.start ?? 0;
                const sourceLength = scopedLoop && editedIteration === undefined ? draftDuration : duration;
                const period = sourceLength - loopStart;
                const loops = scopedLoop || clip.mode === "loop";
                const firstPass = loops ? sourcePassAt(clip.offset + Math.max(0, (scroll - laneHeaderWidth) / unit - clip.start), sourceLength, loopStart) : 0;
                const lastPass = loops ? Math.min(sourcePassAt(clip.offset + length - 1, sourceLength, loopStart) + 1, clip.placementCount ?? Infinity,
                  firstPass + (period * unit < 1 ? 1 : Math.ceil(renderAhead / unit / period) + 1)) : 1;
                const title = clipDisplayName(lane, clip);
                // Use the window before the current trim gesture so its captured handle stays active.
                const grabClip = !compound && geometry.length * unit < MIN_CLIP_CONTROL_WIDTH;
                const contentAt = (clientX: number, timeline: Element, row: number) => {
                  const tick = (clientX - timeline.getBoundingClientRect().left) / unit;
                  if (tick < clip.start || tick >= clip.start + length) return;
                  if (clip.placementCount !== undefined && sourcePassAt(clip.offset + tick - clip.start, sourceLength, loopStart) >= clip.placementCount) return;
                  if (scopedLoop && tick - clip.start + clip.offset >= sourceLength) {
                    const loopIteration = sourcePassAt(tick - clip.start + clip.offset, sourceLength, loopStart);
                    return {pass: 0, loopIteration, hit: {path: scopedLoop.path}};
                  }
                  // A structural preview can stretch its edited pass and shift the following ones.
                  const passAtTick = clip.mode === "loop" ? Math.floor((tick - clip.start + clip.offset) / duration) : 0;
                  const from = editingStructure ? firstPass : passAtTick;
                  const to = editingStructure ? lastPass : passAtTick + 1;
                  for (let pass = from; pass < to; pass++) {
                    const origin = clip.start + geometry.left(pass);
                    const end = clip.mode === "once" ? clip.start + length : origin + (editingStructure?.pass === pass ? draftDuration : duration);
                    if (tick < origin || tick >= end) continue;
                    const hitModel = linkedLane && projected ? projected : model;
                    const current = editingStructure?.pass === pass ? editingStructure : beginStructure(hitModel, lane.id, clip.id, pass);
                    const layout = structureDropLayout(hitModel, current, timings);
                    const hit = structureContentAt(layout, tick - origin + layout.origin, row);
                    if (hit) return {pass, hit, loopIteration: scopedLoop?.path.every((id,i) => hit.path[i] === id) ? 0 : undefined};
                  }
                };
                const headerTarget = (event: React.MouseEvent<HTMLButtonElement>) => {
                  const timeline = event.currentTarget.closest("[data-clip-timeline]")!;
                  const at = contentAt(event.clientX, timeline, 0);
                  if (at && !("index" in at.hit)) return { laneId: lane.id, clipId: clip.id, pass: at.pass, path: at.hit.path, loopIteration: at.loopIteration };
                  return firstVisibleTarget(lane, clip, timings[lane.id]);
                };
                return <div key={clip.id} data-group-highlight={!compound && groupHighlight || undefined} data-arranger-clip={compound ? undefined : clip.id} data-window-part={compound ? clip.id : undefined} data-colored-window={!compound && !!clip.outlineColor || undefined} data-selected-window={!compound && highlighted || undefined} data-arranger-grab-body={grabClip || undefined} {...dragHandlers} data-arrangement-edited={impact?.get(lane.id)?.clips.has(clip.id) || undefined}
                  onContextMenuCapture={e => {
                    if ((e.target as Element).closest("[data-transpose-target]") ||
                        (!multiple && (e.target as Element).closest("[data-content-muted]"))) return;
                    if (!compound && (highlighted || e.target === e.currentTarget || (e.target as Element).closest('[data-clip-header]'))) {
                      e.preventDefault(); e.stopPropagation(); showClipMenu(lane, clip, e.clientX, e.clientY);
                    }
                  }}
                  onPointerDownCapture={event => {
                    if (!shell && !rangeIds.has(whole.id) && !event.shiftKey && event.button === 0) select({ laneId: lane.id, clipId: clip.id });
                    if (grabClip) startDrag(event, lane, clip, "move");
                  }} onClickCapture={e => { if (!e.shiftKey && (!shell || !(e.target as Element).closest("button, [role=separator]"))) select({ laneId: lane.id, clipId: clip.id }); }} className={`absolute isolate top-1 overflow-hidden rounded border ${!compound && highlighted ? "border-cyan-300 ring-1 ring-cyan-900" : "border-slate-500"} bg-slate-900/90`} style={{ ...(compound ? undefined : colourStyle), left: (left - (compound ? windowStart : 0)) * unit, width: Math.max(2, length * unit), height: windowHeight }}>
                  <button className="relative z-10 block h-4 w-full cursor-grab active:cursor-grabbing truncate bg-slate-800/90 px-2 text-left text-[10px] font-semibold text-slate-200 touch-none" title={`${title} · ${grabClip ? c.grabClip : c.boundary}`} data-clip-header={!compound || undefined} aria-pressed={highlighted} onKeyDown={e => handleHeaderKey(e, lane, whole)} tabIndex={compound ? -1 : undefined} aria-hidden={compound || undefined} onClick={e => selectHeader(lane, clip, e.shiftKey)}
                    onDoubleClick={event => {
                      const target = headerTarget(event);
                      if (target) open(lane, clip, target.path, target.pass, true, target.loopIteration);
                    }} onPointerDown={e => startDrag(e, lane, clip, "move")}>{impact?.get(lane.id)?.clips.has(clip.id) && <span aria-label={c.unsaved} className="text-amber-300">{impact.get(lane.id)?.clips.get(clip.id)?.kind === "added" ? "+ " : "✎ "}</span>}{title}</button>
                  <div data-clip-content className="relative" style={{ height: "calc(100% - 1rem)" }} onDoubleClick={e => {
                    e.stopPropagation();
                    if ((e.target as Element).closest('button, input, select, [role="separator"]')) return;
                    const timeline = e.currentTarget.closest("[data-clip-timeline]")!;
                    const row = detailed ? e.clientY - timeline.getBoundingClientRect().top - STRUCTURE_TREE_TOP : Infinity;
                    const at = contentAt(e.clientX, timeline, row);
                    if (!at) return;
                    if ("index" in at.hit) structure.add({ laneId: lane.id, clipId: clip.id, pass: at.pass, parent: at.hit.path }, at.hit.index, at.hit.ticks);
                    else open(lane, clip, at.hit.path, at.pass, true, at.loopIteration);
                  }}>
                    {clip.children.every(i=>'restTicks' in i) && <button data-clip-add aria-label={structureCopy(language).add} className={`absolute z-20 rounded border text-lg transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-300 ${clipButtonTone.add} ${detailed?'bottom-1':'top-0'} left-1/2 -translate-x-1/2 px-4`} onPointerDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();structure.add({laneId:lane.id,clipId:clip.id,pass:0,parent:[]},0,0);}}>+</button>}{(detailed||scopedLoop||clip.children.some(i=>'definitionId' in i)) && Array.from({ length: Math.max(0, lastPass - firstPass) }, (_, index) => firstPass + index).map(iteration => {
                      const tail = iteration > 0 ? scopedLoop : undefined;
                      const pass = tail ? 0 : iteration;
                      const repeatOffset = tail ? iteration * period : undefined;
                      const itemFocus = (path: string[]) => ({laneId: lane.id, clipId: clip.id, parent: path.slice(0, -1), pass, repeatOffset, loopIteration: scopedLoop?.path.every((id,i) => path[i] === id) ? iteration : undefined});
                      const left = tail ? loopStart + iteration * period - clip.offset : geometry.left(pass);
                      const otherIteration = editedIteration !== undefined && editedIteration !== iteration;
                      const outsidePart = projectedPart && projectedPart.length < clip.length &&
                        ((pass + 1) * duration <= projectedPart.offset || pass * duration >= projectedPart.offset + projectedPart.length);
                      const source = outsidePart
                        ? model.lanes.find(l => l.id === lane.id)?.clips.find(part => part.id === clip.id) ?? clip
                        : editingStructure && (pass !== editingStructure.pass || otherIteration) ? originalClip : clip;
                      const drawnTail = tail && editedIteration === iteration ? draftLoop : tail;
                      if (tail && !drawnTail) return null;
                      const parent = drawnTail?.path.slice(0, -1) ?? [];
                      const origin = (clip.start + left) * unit;
                      return <div key={iteration} data-occurrence-repeat={tail ? iteration : undefined} className={`absolute top-0 ${iteration > 0 ? "border-l border-dashed border-slate-400" : ""}`} style={{ left: left * unit, width: (tail ? period : editingStructure && pass === editingStructure.pass ? draftDuration : duration) * unit }}>
                      {detailed ? <><span className="block h-4 px-1 text-[9px] text-slate-500">{c.content} · {tail ? iteration + 1 : (clip.repeatIndexBase ?? 0) + pass + 1}</span><div data-clip-tree className="relative">{tree(lane, { ...source, length }, drawnTail?.siblings ?? source.children, parent, pass, parent.length, origin, repeatOffset, drawnTail?.item.id, scopedLoop?.path, iteration, parentMuted(lane, source, parent))}</div></>
                        : <CompactContent showLyrics={showLyrics} linkedDefinitionId={structure.selectedTarget?.laneId === lane.id ? structure.selectedDefinition?.id : undefined} loopPath={scopedLoop?.path} iteration={iteration} editedNames={editedNames} changedDefinitions={impact?.get(lane.id)?.definitions} songEdits={songEdits} pass={pass} lane={lane} clip={source} items={drawnTail ? [drawnTail.item] : source.children} parent={parent} windowStart={-left * unit} sequencer={sequencer} unit={unit} from={scroll - origin} to={scroll + viewportWidth - laneHeaderWidth - origin} language={language} onTranspose={openTranspose} onTransposeMenu={showTransposeMenu} onOpen={path => open(lane, clip, path, pass, true, itemFocus(path).loopIteration, repeatOffset)}
                          onDragPattern={(event, path) => structure.pointerDown(event, itemFocus(path), path[path.length - 1])}
                          onMenu={(path, x, y) => contentMenu(lane, clip, pass, path, x, y, repeatOffset, itemFocus(path).loopIteration)}
                          onSelect={(path, shift) => structure.select(itemFocus(path), path[path.length-1], shift, () => select({ laneId: lane.id, clipId: clip.id }))}
                          onRemove={path => structure.remove(itemFocus(path), path[path.length-1])}
                          isSelected={path => structure.isSelected(itemFocus(path), path[path.length-1])} />}
                    </div>; })}
                  </div>
                  {!compound && resizeHandles}
                </div>;
              })}{compound && multiple && rangeIds.has(whole.id) && resizeHandles}</div>;
              })}
              {cut && cut.revision === model.revision && selectedWindow && selectedLane?.id === lane.id && cut.laneId === lane.id && cut.clipId === selectedWindow.clip.id &&
                <ClipCutSelector key={cut.clipId} start={selectedWindow.clip.start} end={selectedWindow.end} unit={unit} initial={cut.initial} language={language}
                  onCancel={() => { setCut(null); focusHeader(cut.clipId); }}
                  onCut={at => finishWindowEdit(lane, base => splitClip(base, lane.id, cut.clipId, at, timings))} />}
            </div>
          </div></div>;
          })];
        })}
        {!!model.clipGroups?.length && <ClipGroupFrames frames={groupLabels.frames} rowOrder={frameRows.order}
          headerWidth={laneHeaderWidth} language={language} handlers={dragHandlers} hover={hoverGroup} focus={focusGroup}
          start={(e, group) => {
            const member = groupMembers.get(group.memberIds[0]);
            const lane = member && model.lanes.find(l => l.id === member.laneId);
            if (member && lane) startDrag(e, lane, member.window.clip, "move", member.window.end, group);
          }}
          edit={(group, label) => attempt(() => editClipGroup(model, group.id, label, timings), label === null ? groupText[language].ungroup : groupText[language].rename)}
          nudge={(group, direction) => editWindows(new Set(group.memberIds), "move", direction * Q / 4)}
          detach={group => detachWindows(new Set(group.memberIds))} copy={group => copyWindows(new Set(group.memberIds))} copyLabel={clipboardCopy[language].copy} collect={group=>copyWindows(new Set(group.memberIds),true)} />}
        {marquee.preview && <div aria-hidden className="arranger-marquee" style={marquee.preview.box} />}
        {onAddLane && <div data-track-routing className="sticky left-0 w-fit px-2 pt-2"><AddArrangeTrack selected={selectedRow?.ownerId} language={language} add={addTrack} running={engineRunning} /></div>}
      </div>
      </div>
    </div>
    {timeMenu && <TimelineTimeMenu collect={(base,content,start)=>setMaterials({capture:freezeCapture(useAppStore.getState(),base,content,start)})} location={timeMenu} language={language} defaultLength={beatsPerBar}
      model={model} sequencer={sequencer} timings={timings} onError={setError} onClose={() => setTimeMenu(null)} />}
    {clipMenu && selectedClip && selectedLane && (clipMenu.clipId === selectedClip.id || rangeIds.has(clipMenu.clipId)) && <div ref={menuRef} role="menu" aria-label={multiple ? labelsEdit.selectedClips : labelsEdit.clip + " · " + clipDisplayName(selectedLane, selectedClip)} className="arranger-clip-menu" onKeyDown={e => {
      const items = Array.from(e.currentTarget.querySelectorAll("button"));
      const index = items.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();items[(index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
      }
    }} style={{ left: Math.max(4, Math.min(clipMenu.x, window.innerWidth - 224)), top: Math.max(4, Math.min(clipMenu.y, window.innerHeight - 285)) }}>
      <button role="menuitem" className={clipButtonClass("edit")} onClick={() => detachWindows(gestureIds(clipMenu.clipId))}>{placementCopy[language].independent}</button>
      <strong>{multiple ? rangeIds.size + " · " + labelsEdit.selectedClips : labelsEdit.clip + " · " + clipDisplayName(selectedLane, selectedClip)}</strong>
      <button role="menuitem" className={clipButtonClass("add")} onClick={() => {
        copyWindows(gestureIds(clipMenu.clipId));
        setClipMenu(null);
      }}>{clipboardCopy[language].copy}</button>
      <button role="menuitem" className={clipButtonClass("add")} onClick={()=>{copyWindows(gestureIds(clipMenu.clipId),true);setClipMenu(null)}}>{materialCopy[language].add}</button>
      {multiple && <button role="menuitem" className={clipButtonClass("add")}
        onClick={() => {
          const next = attempt(() => createClipGroup(model, rangeIds, timings), groupText[language].create);
          if (next) { select(null); structure.clearSelection(); }
          setClipMenu(null);
        }}>{groupText[language].create}</button>}
      {multiple ? range.length > 1 && <button role="menuitem" className={clipButtonClass("edit")}
        disabled={mergeCrossesGroup} title={mergeCrossesGroup ? groupText[language].boundary : undefined}
        onClick={() => finishWindowEdit(selectedLane, base => mergeClips(base, selectedLane.id, range.map(w => w.clip.id), timings))}>{labelsEdit.merge}</button> : <>
      <button role="menuitem" className={clipButtonClass("add")} onClick={() => duplicateWindow(selectedLane, selectedClip)}>{labelsEdit.duplicate}</button>
      <button role="menuitem" className={clipButtonClass("edit")} disabled={!selectedWindow || selectedWindow.end - selectedWindow.clip.start <= 1}
        onClick={() => {
          if (!selectedWindow) return;
          const timeline = viewport.current?.querySelector(`[data-clip-lane="${CSS.escape(selectedLane.id)}"] [data-clip-timeline]`);
          const tick = timeline ? (clipMenu.x - timeline.getBoundingClientRect().left) / unit : NaN;
          const initial = tick > selectedWindow.clip.start && tick < selectedWindow.end ? tick : (selectedWindow.clip.start + selectedWindow.end) / 2;
          setClipMenu(null); setCut({ laneId: selectedLane.id, clipId: selectedWindow.clip.id, initial, revision: model.revision });
        }}>{labelsEdit.split}</button></>}
      <label className="flex items-center justify-between gap-2 border-t border-slate-600 pt-1">
        {labelsEdit.outlineColor}
        <input type="color" value={outlineColor} onChange={event => setOutlineColor(event.target.value)} />
      </label>
      <div className="flex gap-1">
        <button role="menuitem" className={clipButtonClass("edit")} onClick={() => applyOutlineColor(outlineColor)}>{labelsEdit.applyColor}</button>
        <button role="menuitem" className={clipButtonClass("edit")} onClick={() => applyOutlineColor()}>{labelsEdit.resetColor}</button>
      </div>
      <div className="arranger-remove-actions">
        <button role="menuitem" className={clipButtonClass("remove")} onClick={() => removeWindows(multiple ? rangeIds : gestureIds(clipMenu.clipId))}>
          {multiple ? labelsEdit.removeSelected : labelsEdit.remove}
        </button>
      </div>
    </div>}
    {!shell && <>{structure.toolbar}{structure.inspectorControls}</>}
    <WorkspacePanel name="inspector">
      {multiple && <div className="flex items-center gap-3 py-2 text-xs"><span>{rangeIds.size} · {labelsEdit.selectedClips}</span><button className={clipButtonClass("remove")} onClick={() => removeWindows(rangeIds)}>{labelsEdit.removeSelected}</button></div>}
      {shell && selectedLane && !selectedClip && !multiple && <div className="ws-track-properties"><h3>{selectedTrack?.name}</h3>
        {selectedInstrument && <p>{selectedInstrument}</p>}
      </div>}
      {shell && selectedLane && !selectedClip && <>{laneActions}{removeLaneAction}</>}
      {selectedClip && selectedLane && !multiple && <div data-clip-properties className="mt-3 flex flex-wrap items-end gap-3 border-t border-slate-700 pt-3 text-xs text-slate-400">
      <div className="ws-clip-heading">
        <InspectorName key={JSON.stringify([selectedLane.id, selectedClip.id])} label={labels.clipName} renameLabel={labels.renameClip}
          name={clipDisplayName(selectedLane, selectedClip)} onSave={name => {
            const saved = attempt(() => updateClip(model, selectedLane.id, selectedClip.id, { name, nameIsExplicit: true }, timings), labels.renameClip);
            if (saved) structure.keepSelectionAt(saved.revision);
          }} />
        {shell && selectedInstrument && <span title={selectedInstrument}>{selectedInstrument}</span>}
      </div>
      {laneActions}
      {shell && namedDefinition && selectedOccurrence && <InspectorName key={nameKey}
        {...nameLabels[namedDefinition.kind]} name={draftName || namedDefinition.name} detail={selectedPass}
        onSave={name => structure.guardEdit(selectedOccurrence, target => {
          const renamed = saveInspectorDefinitionName(target, name, nameScope ?? "all");
          if (renamed) {
            const { path, ...focus } = renamed;
            structure.select({ ...focus, parent: path.slice(0, -1) }, path[path.length - 1], false);
          }
        })} />}
      {shell && structure.focus?.laneId === selectedLane.id && structure.focus.clipId === selectedClip.id && structure.inspectorControls}
      {compoundSelected && !hasContentSelection ? <>
        <label className="flex flex-col gap-1">{c.start} · {c.beats}
          <input key={selectedWindow.clip.start} className={clipInput} type="number" step=".25" min={0} defaultValue={selectedWindow.clip.start / Q}
            onBlur={e => { const delta = Number(e.target.value) * Q - selectedWindow.clip.start;
              if (delta) attempt(() => updateClip(model, selectedLane.id, selectedWindow.clip.id, {start: selectedWindow.clip.start + delta}, timings), c.edit); }} />
        </label>
        <span>{c.length} · {(selectedWindow.end - selectedWindow.clip.start) / Q} {c.beats}</span>
      </> : <>{(["start", "length", "offset"] as const).map(field => <label key={`${selectedClip.id}:${field}:${selectedClip[field]}`} className="flex flex-col gap-1">{field === "offset" ? c.offset : c[field]} · {c.beats}
        <input className={clipInput} type="number" step="0.25" min={field === "length" ? .25 : 0} defaultValue={selectedClip[field] / Q} onBlur={e => { const value = Number(e.target.value) * Q; if (value !== selectedClip[field]) changeWindow(selectedLane.id, selectedClip.id, field, base => updateClip(base, selectedLane.id, selectedClip.id, { [field]: value }, timings)); }} /></label>)}
      <span className="self-center">{c.content}: {contentLength(selectedLane, selectedClip.children, timings[selectedLane.id]) / Q} {c.beats}</span>
      <button className={clipButtonClass("edit")} onClick={() => attempt(() => fitClip(flushArrangementEditors().model, selectedLane.id, selectedClip.id, timings), c.fit)}>{c.fit}</button></>}
      {selectedLane.cycleTicks !== null && <span>{c.localLoop}: {selectedLane.cycleTicks / Q} {c.beats} <button className={clipButtonClass("edit")} onClick={() => attempt(() => convertLaneCycle(flushArrangementEditors().model, selectedLane.id, timings), c.convertCycle)}>{c.convertCycle}</button></span>}
      <EditorDetails owner="arranger" field="clipContents" className="w-full" summary={c.content}>{() => <div className="flex flex-wrap gap-2">{(selectedWindow?.parts ?? [selectedClip]).flatMap(part => part.children.map(item => <button key={item.id} className={clipButton} onClick={e => selectContent(selectedLane, part, selectedOccurrence?.clipId === part.id ? selectedOccurrence.pass : firstVisibleTarget(selectedLane, part, selectedTiming)?.pass ?? 0, [], item.id, e.shiftKey)}>{"definitionId" in item ? selectedLane.definitions.find(d => d.id === item.definitionId)?.name : c.rest}</button>))}</div>}</EditorDetails>
      <div className="arranger-remove-actions">
        <button className={clipButtonClass("remove")} onClick={() => removeWindows(gestureIds(selectedWindow!.clip.id))}>{c.remove}</button>
      </div>
      {removeLaneAction}
    </div>}
    </WorkspacePanel>
    {shell && structure.toolbar}
    {!shell && !model.lanes.length && <p className="py-8 text-center text-sm text-slate-500">{c.empty}</p>}
    {error && <p role="alert" className="mt-2 text-xs text-rose-300">{c.error}: {error}</p>}
    {transposeMenu && <ArrangerContextMenu target={transposeMenu.location} title={transposeCopy(language).title} onClose={() => setTransposeMenu(null)}>
      <button role="menuitem" disabled={!transposeMenu.active} className={clipButtonClass("edit")} onClick={() => {
        structure.applyTranspose(transposeMenu.target);
        setTransposeMenu(null);
      }}>{t.applyTranspose}</button>
    </ArrangerContextMenu>}
    <WorkspacePanel name="dialogs">{transposing && model.lanes.some(l=>l.id===transposing.target.laneId&&l.clips.some(cl=>cl.id===transposing.target.clipId)) && <LaneTransposeDialog key={JSON.stringify(transposing.target)} {...transposing} language={language} stopAudition={stopAudition} onClose={()=>setTransposing(null)}/>}</WorkspacePanel>

  </section>;
}

// Repeated tails are rendered outside their original container.
function parentMuted(lane: ClipLane, clip: Clip, path: string[]) {
  let items = clip.children;
  for (const id of path) {
    const item = items.find(child => child.id === id);
    if (!item || "restTicks" in item) break;
    if (item.muted) return true;
    const def = lane.definitions.find(d => d.id === item.definitionId);
    if (!def || def.kind === "pattern") break;
    items = def.children;
  }
  return false;
}

function CompactContent({
  showLyrics, editedNames, changedDefinitions, songEdits, lane, clip, items, parent, windowStart, sequencer, unit, from, to, pass, language,
  onTranspose, onTransposeMenu, onOpen, onMenu, onSelect, onRemove, isSelected, onDragPattern, loopPath, iteration, linkedDefinitionId
}: {
  editedNames?: ReadonlyMap<string, string>;
  changedDefinitions?: Set<string>;
  showLyrics: boolean;
  linkedDefinitionId?: string;
  songEdits: SongPatternEdit[];
  lane: ClipLane;
  clip: Clip;
  items: ContentItem[];
  loopPath?: string[];
  iteration: number;
  parent: string[];
  windowStart: number;
  sequencer: SequencerState;
  unit: number;
  from: number;
  to: number;
  pass: number;
  language: GuiLanguage;
  onTransposeMenu: (menu: TransposeMenu) => void;
  onTranspose: (target: OccurrenceTarget, trigger: HTMLButtonElement) => void;
  onOpen: (path: string[]) => void;
  onMenu: (path: string[], x: number, y: number) => void;
  onSelect: (path: string[], shift: boolean) => void;
  onRemove: (path: string[]) => void;
  isSelected: (path: string[]) => boolean;
  onDragPattern: (event: React.PointerEvent, path: string[]) => void;
}) {
  const timing = arrangementTimings(sequencer)[lane.id], defs = definitionMap(lane);
  let cursor = 0;
  const render = (items: ContentItem[], path: string[] = [], inheritedMute = false): ReactNode[] => items.flatMap<ReactNode>(item => {
    if ("restTicks" in item) { cursor += item.restTicks; return []; }
    const def = defs.get(item.definitionId)!;
    const muted = inheritedMute || item.muted;
    if (def.kind !== "pattern") return render(def.children,[...path,item.id], muted);
    const duration = contentLength(lane, [item], timing), left = cursor * unit; cursor += duration;
    if (left + duration * unit < from || left > to) return [];
    const itemPath = [...path, item.id];
    const loopIteration = loopPath?.every((part, i) => itemPath[i] === part) ? iteration : undefined;
    const occurrence = { laneId: lane.id, clipId: clip.id, path: itemPath, pass, loopIteration };
    const levels = transposeLevels(lane, clip, occurrence);
    const offset = addOffsets(levels);
    const visibleLeft=Math.max(0,from-left,windowStart-left), visibleWidth=Math.max(0,Math.min(duration*unit,to-left,windowStart+clip.length*unit-left)-visibleLeft);
    const preview = previewPattern(songEdits, occurrence, def);
    const previewWidth = (preview === def ? duration : patternDuration(preview, timing)) * unit;
    const lyrics = showLyrics ? {
      width: previewWidth,
      start: Math.max(0, windowStart - left),
      end: Math.min(previewWidth, duration * unit, windowStart + clip.length * unit - left),
    } : undefined;
    const editedName = editedNames?.get(draftKey({ target: occurrence }));
    const itemChanged = editedName !== undefined || changedDefinitions?.has(def.id);
    const name = editedName ?? def.name;
    const grabPattern = visibleWidth < MIN_CLIP_CONTROL_WIDTH;
    const selected = isSelected(itemPath);
    return [<div data-content-muted={muted || undefined} aria-description={muted ? structureCopy(language).muted : undefined} data-linked-highlight={(!selected && linkedDefinitionId === def.id) || undefined} data-arranger-grab-body={grabPattern || undefined} onPointerDown={grabPattern ? event => onDragPattern(event, itemPath) : undefined} data-arrangement-edited={itemChanged || undefined} key={`${item.id}:${left}`} tabIndex={0} role="group" aria-label={name}
      onKeyDown={e => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "ContextMenu" || e.shiftKey && e.key === "F10") {
          e.preventDefault(); const box = e.currentTarget.getBoundingClientRect(); onMenu(itemPath, box.left, box.bottom);
        } else if (e.key === "Delete" || e.key === "Backspace") {
          e.preventDefault(); onRemove(itemPath);
        } else if (e.key === "Enter") { e.preventDefault(); onOpen(itemPath); }
        else if (e.key === " ") { e.preventDefault(); onSelect(itemPath,e.shiftKey); }
      }} className={`absolute top-0 overflow-hidden ${selected ? "ring-2 ring-inset ring-cyan-300" : ""}`}
      onClick={event => { event.stopPropagation(); onSelect(itemPath, event.shiftKey); }}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation(); onMenu(itemPath, event.clientX, event.clientY); }} style={{ left, width: duration * unit }}
      onDoubleClick={event => { event.stopPropagation(); onOpen([...path, item.id]); }}>
      <div style={{ width: previewWidth }}><PatternPreview definition={preview} lyrics={lyrics} offset={offset} timing={timing} controller={sequencer.controllerSequencers.find(t => t.id === lane.id)} /></div>
      {muted && <span aria-hidden className="arranger-mute-overlay">
        <VolumeX size={14} className="absolute top-0 rounded bg-slate-900 text-white" style={{left:visibleLeft}} />
      </span>}
      {visibleWidth > 0 && (clip.children.length > 1 || clip.length > duration || clipDisplayName(lane, clip) !== def.name) && <span className={`pointer-events-none absolute truncate rounded bg-slate-950/80 px-1 text-[10px] text-slate-100 ${lyrics ? "top-0 leading-none" : "bottom-0 leading-tight"}`} style={{ left: visibleLeft, maxWidth: visibleWidth }} title={name}>{itemChanged && <span aria-hidden className="text-amber-300">✎ </span>}{name}</span>}
      {['sequencer','score','arpeggiator'].includes(lane.source) && visibleWidth>0 && <div className="pointer-events-none absolute top-0 flex justify-end" style={{left:visibleLeft,width:visibleWidth}}><LaneTransposeBadge compact target={occurrence} definition={def} levels={levels} width={visibleWidth} language={language} onMenu={lane.source !== "arpeggiator" ? onTransposeMenu : undefined} onOpen={onTranspose}/></div>}
    </div>];
  });
  return <>{render(items, parent, parentMuted(lane, clip, parent))}</>;
}
