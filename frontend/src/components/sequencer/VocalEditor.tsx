import { singerLayout,requiresGuide } from "../../lib/singerChoir";
import { LoaderCircle, Pencil } from "lucide-react";
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { singerAuthoring, singerBase, singerRequest, type Phrase } from "../../api/singer";
import { guidePayload } from "../../lib/singerReference";
import { workingSequencer, useArrangementEdits } from "../../lib/clipArranger/editSession";
import { previousScoreVocals } from "../../lib/clipArranger/history";
import { describeSingerIssue, singerNoteLocation } from "../../lib/singerReadiness";
import { readVocals, type Vocals } from "../../lib/singer";
import {
  alphabetFor,
  assignLyrics,
  audibleNotes,
  byTime,
  demoLyrics,
  demoNotes,
  links,
  lyricLine,
  previewLyrics,
  readiness,
  recoverStarts,
  singOnly,
  type Word,
} from "../../lib/singerLyrics";
import { SCORE_TICKS_PER_QUARTER, scoreTrackConfig } from "../../lib/scoreSequencer";
import { expressionParts } from "../../lib/singerExpressionCapabilities";
import { changeExpression } from "../../lib/singerExpression";
import { useAppStore } from "../../store/useAppStore";
import { rememberTakes } from "../../store/singerTakes";
import type { GuiLanguage, ScorePadState, ScoreTrackState, SequencerInstrumentBinding } from "../../types";
import { vocalCopy } from "./vocalCopy";
import { LyricStrip } from "./LyricStrip";
import { clampDock, DockDivider, DIVIDER_HEIGHT } from "./DockDivider";
import { moveAttack } from "../../lib/singerTiming";
import { useLyricTranscription } from "./useLyricTranscription";
import { SingerPronunciation } from "./SingerPronunciation";
import { VoiceMissing, useVoices } from "./SingerRack";
import { VocalExpression } from "./VocalExpression";
import type { VocalRoll } from "./VocalCurve";
import { usePerformanceEditorState } from "./PerformanceEditorState";
import { useMarkovAudition as usePatternAudition } from "./useMarkovAudition";
import "./vocals.css";

type Props = {
  track: ScoreTrackState;
  pad: ScorePadState;
  pastPads?: ScorePadState[];
  onPreview: (vocals: Vocals | undefined) => void;
  binding?: SequencerInstrumentBinding;
  language: GuiLanguage;
  position: number;
  selected: string[];
  select: (ids: string[], reveal?: boolean) => void;
  onCommit: (pad: ScorePadState) => boolean;
  beat: number;
  length: number;
  left: number;
  width: number;
  zoom: number;
  roll: VocalRoll;
  showLyrics: React.Ref<(focus?: boolean) => void>;
};
type LyricDraft = { full: boolean; whole: string; partial: string };
type Choices = NonNullable<Vocals["compatibilityChoices"]>;
type Progress = { completed: number; total: number };

function* earlierVocals(trackId: string, key: string | null, pastPads?: ScorePadState[]) {
  if (pastPads) {
    for (const pad of [...pastPads].reverse()) if (pad.vocals) yield pad.vocals;
    return;
  }
  if (!key) return;
  const { clipDrafts, sequencer } = useAppStore.getState();
  const pattern = clipDrafts[key]?.definition;
  if (pattern?.kind !== "pattern" || pattern.source !== "score") return;
  const past = useArrangementEdits.getState().session?.past ?? [];
  for (const frame of [...past].reverse()) {
    const prior = frame.drafts[key]?.definition;
    if (prior?.id === pattern.id && prior.kind === "pattern" && prior.source === "score" && prior.payload.vocals)
      yield prior.payload.vocals;
  }
  // A freshly imported Score may have a committed definition but no Undo entries yet.
  const committed = sequencer.clipArrangement?.lanes.find(l => l.id === trackId)
    ?.definitions.find(d => d.id === pattern.id);
  if (committed?.kind === "pattern" && committed.source === "score" && committed.payload.vocals)
    yield committed.payload.vocals;
  yield* previousScoreVocals(sequencer.clipHistory, trackId, pattern.id);
}

export function VocalPanel(props: Props) {
  const { pad, binding, language, track } = props;
  const copy = vocalCopy(language);
  const [open, toggle] = usePerformanceEditorState<boolean | null>(
    `device:${track.id}`,
    `vocals:${track.activePad}:${binding?.id ?? "-"}`,
    null,
  );
  const panel = useRef<HTMLElement>(null);
  const panelId = useId();
  const shown = open ?? !!binding;
  const { editing, toggle: toggleExpression } = props.roll;
  useLayoutEffect(() => {
    if (editing && (!shown || !singerAuthoring())) toggleExpression(false);
  }, [editing, shown, toggleExpression]);
  const [preferred, resize] = usePerformanceEditorState<number | null>(`device:${track.id}`, "vocalsHeight", null);
  const [size, measure] = useState({ width: 0, height: 0, grip: DIVIDER_HEIGHT });
  useLayoutEffect(() => {
    const split = panel.current?.parentElement;
    if (!shown || !split) return;
    const read = () => measure({ width: split.clientWidth, height: split.clientHeight,
      grip: window.matchMedia?.("(pointer: coarse)").matches ? 24 : DIVIDER_HEIGHT });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(split);
    return () => observer.disconnect();
  }, [shown]);
  const max = Math.max(96, size.height - size.grip - 96);
  const height = clampDock(preferred ?? Math.min(340, size.height * 0.55), max, 96);
  useImperativeHandle(props.showLyrics, () => (focus = true) => {
    toggle(true);
    if (!focus) return;
    requestAnimationFrame(() => {
      const el = panel.current;
      el?.scrollIntoView?.({ block: "nearest" });
      const field = el?.querySelector<HTMLElement>("[data-edit-line], textarea");
      field?.scrollIntoView?.({ block: "nearest" });
      field?.focus({ preventScroll: true });
    });
  });
  if (!singerAuthoring()) {
    return binding || pad.vocals ? <p className="singer-panel text-xs">{copy("reader")}</p> : null;
  }
  const header = <>
    <button aria-expanded={shown} onClick={() => toggle(!shown)}>
      {shown ? "▾ " + copy("vocals") : "▸ " + copy("show")}
    </button>
    {!binding && pad.vocals && <span>{copy("stored")}</span>}
    {shown && !binding && <span>{copy("route")}</span>}
  </>;
  return (
    <>
      {shown && <DockDivider label={copy("resize")} controls={panelId} height={height} min={96} max={max}
        layoutWidth={size.width} layoutHeight={size.height} onCommit={resize} />}
      <section id={panelId} ref={panel} className="singer-panel" aria-label={copy("vocals")}
        style={shown ? { height: `var(--drag-height, ${height}px)` } : undefined}>
        {shown ? <VocalEditor key={track.activePad + ":" + (binding?.id ?? "-")} {...props} header={header} />
          : <div className="singer-row">{header}</div>}
      </section>
    </>
  );
}

function VocalEditor({
  header,
  pad,
  pastPads,
  onPreview,
  track,
  language,
  binding,
  position,
  selected,
  select,
  onCommit,
  beat,
  length,
  left,
  width,
  zoom,
  roll,
}: Props & { header: ReactNode }) {
  const copy = vocalCopy(language);
  const clipKey = useAppStore((s) => s.clipEditingKey);
  const patternName = useAppStore((s) => clipKey && s.clipDrafts[clipKey]?.definition.name);
  const field = clipKey ?? track.activePad;
  const [fallback, changeLanguage] = usePerformanceEditorState<Vocals["language"]>(
    `device:${track.id}`,
    `lyricLanguage:${field}`,
    "en",
  );
  const v: Vocals = useMemo(
    () => pad.vocals ?? { version: 1, language: fallback, words: [] },
    [pad.vocals, fallback],
  );
  const { voices, refresh } = useVoices(!!binding);
  const requested = binding?.singer?.count ?? 1;
  const roster = singerLayout(binding?.singer).active;
  const pin = roster[0];
  const [progress, report] = useState<Progress>();
  const voice = voices?.find((p) => !pin || pin.digest === p.digest);
  const layout = useMemo(() => binding?.singer ? expressionParts(binding.singer, binding.id, voices) : undefined,
    [binding, voices]);
  const alphabet = voice?.languages[v.language] ?? alphabetFor(v.language);
  const tempo = useAppStore((s) => s.sequencer.timing.tempoBPM);
  const secondsPerTick = 60 * track.timing.beatRateDenominator / (tempo * SCORE_TICKS_PER_QUARTER * track.timing.beatRateNumerator);
  const committed = useAppStore((s) => s.sequencer.singerTakes);
  const stored = useArrangementEdits((s) => s.vocalDraft) ?? committed;
  const unrouted = useAppStore(
    (s) =>
      !!binding &&
      !s.audioGraph.routes.some((r) => r.sourceId === binding.id) &&
      !s.patches.find((p) => p.id === binding.patchId)?.has_direct_output,
  );
  const [draft, setDraft] = usePerformanceEditorState<LyricDraft | null>(`device:${track.id}`, `lyrics:${field}`, null);
  const full = draft?.full ?? false;
  const line = draft ? (full ? draft.whole : draft.partial) : "";
  function type(text: string) {
    if (draft) setDraft({ ...draft, [full ? "whole" : "partial"]: text });
  }
  const input = useRef<HTMLTextAreaElement>(null);
  const pencil = useRef<HTMLButtonElement>(null);
  const [partId, inspect] = useState("");
  const [error, setError] = useState("");
  const [errorNote, focusError] = useState<string>();
  const audio = usePatternAudition(track.id, clipKey, track.activePad, setError);
  const [review, setReview] = useState<Choices>();
  const [busy, setBusy] = useState(false);
  const progressRow = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (busy) progressRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [busy, progress?.total]);
  const [phrases, show] = useState<Phrase[]>([]);
  const [phrase, index] = useState(0);
  const request = useRef<AbortController>();
  const notes = useMemo(() => audibleNotes(pad.notes, length), [pad.notes, length]);
  const problem = useMemo(() => readiness(notes, v), [notes, v]);
  const ref = binding && requiresGuide(binding.singer,binding.id,pad.vocals,pad.notes,length)? binding.singer?.harmony?.reference : undefined;
  const song = useAppStore((s) => ref ? s.sequencer : undefined);
  const bindings = useAppStore((s) => ref ? s.sequencerInstruments : undefined);
  const session = useArrangementEdits((s) => ref ? s.session : null);
  // A rename or transport update leaves the musical guide unchanged.
  const guide = useMemo(() => {
    if (!song || !bindings || !binding || !ref) return undefined;
    return guidePayload(workingSequencer(song, session), bindings, binding.id, ref);
  }, [song, bindings, binding, ref, session]);
  const guideKey = useMemo(() => JSON.stringify(guide), [guide]);
  const wire = useMemo(
    () =>
      !binding || !pad.vocals || guide === null
        ? undefined
        : {
            track: {
              ...scoreTrackConfig({ ...track, pads: [pad], activePad: 0, padLoopEnabled: false }, true,
                [patternName || "#" + (track.activePad + 1)]),
              instrument_id: binding.id,
              midi_channel: binding.midiChannel,
            },
            tempo,
            patch: binding.patchId,
            singer: binding.singer,
            ...guide,
          },
    [binding, pad, tempo, track, patternName, guide],
  );
  useEffect(() => {
    if (!wire || problem || !stored?.selections.length || busy || phrases.length) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      singerRequest<{ phrases: Phrase[] }>(
        "prepare",
        { ...wire, takes: stored, saved_only: true },
        controller.signal,
      )
        .then((result) => {
          if (!controller.signal.aborted && result.phrases.length) show(result.phrases);
        })
        .catch(() => {
          /* An offline draft stays editable. Explicit preparation reports diagnostics. */
        });
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [wire, problem, stored, busy, phrases.length]);

  useEffect(() => {
    setError("");
    show([]);
    index(0);
    setBusy(false);
    setReview(undefined);
    return () => request.current?.abort();
  }, [pad, tempo, binding?.singer, track.timing, guideKey]);

  const all = useMemo(() => [...pad.notes].sort(byTime), [pad.notes]);
  const choice = useMemo(() => {
    const ids = new Set(selected);
    return notes.filter((n) => ids.has(n.id));
  }, [notes, selected]);
  const silent = useMemo(() => new Set(v.silentNoteIds), [v.silentNoteIds]);
  const target = useMemo(
    () =>
      full
        ? notes.filter((n) => !silent.has(n.id))
        : choice.length
          ? choice
          : notes.filter((n) => n.startTicks >= position),
    [notes, position, choice, full, silent],
  );
  const map = useMemo(() => links(v), [v]);
  const linkedWords = useMemo(() => {
    const ids = new Set(notes.map((n) => n.id));
    return v.words.filter((w) => w.syllables.some((s) => s.noteIds.some((id) => ids.has(id))));
  }, [v, notes]);
  const transcription = useLyricTranscription(line, v.language, voice);
  const recovered = useMemo(() => full ? recoverStarts(linkedWords, earlierVocals(track.id, clipKey, pastPads)) : undefined,
    [full, linkedWords, track.id, clipKey, pastPads]);
  const [queued, queue] = useState<{ line: string; target: typeof target; vocals: Vocals }>();
  const [fit, setFit] = usePerformanceEditorState(`device:${track.id}`, `lyricFit:${field}`, true);
  const preview = useMemo(
    () =>
      previewLyrics(line, target, alphabet, {
        existing: full ? linkedWords : undefined,
        recovered,
        counts: transcription.counts,
        fit,
      }),
    [line, target, alphabet, full, linkedWords, transcription.counts, fit, recovered],
  );
  const parts = useMemo(() => v.words.flatMap((word) => word.syllables.map((part) => ({ word, part }))), [v]);
  const selectedLabels = choice.length ? map.get(choice[0].id) : undefined;
  const selectedLink = selectedLabels?.find((l) => l.part.id === partId) ?? selectedLabels?.[0];
  const current = Math.max(
    0,
    parts.findIndex((row) => row.part.id === (selectedLink?.part.id ?? partId)),
  );
  const row = parts[current];
  const attack = row && notes.find((n) => n.id === row.part.noteIds[0]);
  const noteId = choice[0]?.id ?? row?.part.noteIds[0];
  const unsung = parts.filter((p) => !p.part.noteIds.length);
  const incompatible = parts.filter(
    (p) => p.part.overrides?.length && !p.part.overrides.some((o) => o.alphabet === alphabet),
  );
  const proposed = useMemo(
    () =>
      preview.words?.length && !transcription.pending
        ? assignLyrics(v, all, target, preview.words, full ? target.length : preview.offset, full)
        : undefined,
    [preview, all, target, v, full, transcription.pending],
  );
  const stripLabels = useMemo(() => (proposed ? links(proposed) : map), [map, proposed]);
  useLayoutEffect(() => {
    if (!proposed) return;
    onPreview(proposed);
    return () => onPreview(undefined);
  }, [proposed, onPreview]);
  const issue = useMemo(() => proposed ? readiness(notes, proposed) : problem, [proposed, notes, problem]);
  const replacing = target.slice(0, preview.offset).some((n) => map.has(n.id));
  const canRelink =
    choice.length && row && choice.every((n) => !map.get(n.id)?.some((l) => l.part.id !== row.part.id));
  function editLine() {
    setDraft({ full: !!linkedWords.length, whole: lyricLine(linkedWords), partial: "" });
    requestAnimationFrame(() => input.current?.scrollIntoView?.({ block: "nearest" }));
  }
  function finishLine() {
    setDraft(null);
    queue(undefined);
    requestAnimationFrame(() => pencil.current?.focus({ preventScroll: true }));
  }
  function openPronunciation() {
    requestAnimationFrame(() => {
      const inspector = pencil.current
        ?.closest("section")
        ?.querySelector<HTMLDetailsElement>(".singer-pronunciation");
      if (inspector) {
        inspector.open = true;
        inspector.querySelector("input")?.focus();
        inspector.scrollIntoView?.({ block: "nearest" });
      }
    });
  }
  const navigate = (i: number) => {
    const part = parts[i].part;
    inspect(part.id);
    select(part.noteIds.slice(0, 1));
  };
  const save = (value: Vocals) => {
    try {
      return onCommit({ ...pad, ...readVocals(value, pad.notes) });
    } catch (e) {
      setError(String(e));
      return false;
    }
  };
  function updateWord(next: Word) {
    save({ ...v, words: v.words.map((w) => (w.id === next.id ? next : w)) });
  }
  function relink() {
    if (!canRelink) return;
    const next = structuredClone(v),
      ids = choice.map((n) => n.id);
    const s = next.words.flatMap((w) => w.syllables).find((p) => p.id === row.part.id)!;
    s.noteIds = ids;
    delete s.startPosition;
    delete s.needsAttack;
    if (next.silentNoteIds) next.silentNoteIds = next.silentNoteIds.filter((id) => !ids.includes(id));
    save(next);
  }
  function apply() {
    if (transcription.pending) {
      queue({ line, target, vocals: v });
      return;
    }
    if (proposed && save(proposed)) {
      finishLine();
      inspect(stripLabels.get(target[0]?.id)?.[0].part.id ?? "");
      select([]);
    }
  }
  // A fast Ctrl+Enter waits for the dictionary, but never submits a different draft.
  useEffect(() => {
    if (!queued) return;
    const same = queued.line === line && queued.target === target && queued.vocals === v;
    if (same && transcription.pending) return;
    queue(undefined);
    if (same && !transcription.error) apply();
  }, [queued, line, target, v, transcription.pending, transcription.error]);
  async function prepare(check = false) {
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    report(check ? undefined : { completed: 0, total: 0 });
    let poll: number | undefined;
    setBusy(true);
    setError("");
    focusError(undefined);
    try {
      if (!wire) return;
      if (check) {
        const reviews = await Promise.all(
          (roster.length ? roster : [voice!]).map((p) =>
            singerRequest<{ choices: Choices }>(
              "review",
              { pad: wire.track.pads[0], voice: p.digest },
              controller.signal,
            ),
          ),
        );
        if (!controller.signal.aborted) setReview(reviews.flatMap((r) => r.choices));
      } else {
        const token = crypto.randomUUID().replace(/-/g, "");
        async function refreshProgress() {
          if (controller.signal.aborted) return;
          try {
            const p = await singerRequest<Progress>("progress/" + token, undefined, controller.signal);
            if (!controller.signal.aborted && p.total > 0) {
              report(last => last?.total === p.total && last.completed === p.completed ? last : p);
            }
          } catch {
            /* The prepare request owns errors and cancellation. */
          }
          if (!controller.signal.aborted) poll = window.setTimeout(refreshProgress, 650);
        }
        poll = window.setTimeout(refreshProgress, 650);
        const result = await singerRequest<{ phrases: Phrase[] }>(
          "prepare",
          { ...wire, takes: stored, progress_token: token },
          controller.signal,
        );
        if (controller.signal.aborted) return;
        if (!result.phrases.length) throw new Error(copy("missing"));
        rememberTakes(result.phrases.map((p) => p.selection));
        show(result.phrases);
        index(0);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        let message = e instanceof Error && e.message === "harmony_renderer_update_required"
          ? copy("rendererUpdate") : String(e);
        if (e instanceof Error && e.message.includes("reference pattern contains no notes")) message = copy("guideEmpty");
        if (e instanceof Error && "note" in e && typeof e.note === "string") {
          focusError(e.note);
          const source = notes.find(n => n.id === e.note);
          if (source && "part" in e && typeof e.part === "number" && "target" in e && typeof e.target === "number") {
            message = [track.name, patternName, singerNoteLocation(source.startTicks, track.timing, copy),
              copy("part") + " " + e.part, "MIDI " + source.pitch + " → " + e.target, copy("harmonyRange")].filter(Boolean).join(" · ");
          }
        }
        setError(message);
      }
    } finally {
      window.clearTimeout(poll);
      if (!controller.signal.aborted) setBusy(false);
      controller.abort();
    }
  }
  const playing = phrases[phrase];
  const revision = v.takeRevision ?? 0;
  function selectExpression(id: string) {
    if (choice[0]?.id === id) return;
    select([id], false);
    inspect(map.get(id)?.[0].part.id ?? "");
  }
  const lyricInput = (
    <textarea
      ref={input}
      autoFocus
      className="singer-line"
      rows={2}
      aria-label={copy("lyrics")}
      value={line}
      placeholder={full ? copy("editLine") : copy("hint")}
      maxLength={65536}
      onChange={(e) => type(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          finishLine();
        }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          apply();
        }
      }}
    />
  );
  return (
    <>
      <VocalExpression saveVocals={save} header={header} trackId={track.id} layout={layout} controls={voice?.controls} disabled={!!draft || busy}
        notes={notes} vocals={v} noteId={noteId} selected={selected} labels={stripLabels} copy={copy} left={left} width={width}
        pixels={zoom / beat} roll={roll} selectNote={selectExpression}
        secondsPerTick={secondsPerTick}
        save={(entry, control, noteIds) => {
          if (save(changeExpression(v, entry, control, noteIds)) && !noteIds) selectExpression(entry.noteId);
        }}>
        <LyricStrip
          secondsPerTick={secondsPerTick}
          notes={notes}
          vocals={v}
          labels={stripLabels}
          copy={copy}
          left={left}
          width={width}
          pixels={zoom / beat}
          active={row?.part.id}
          disabled={!!draft}
          save={save}
          select={(id, part) => {
            select([id]);
            inspect(part);
          }}
          edit={editLine}
          inspect={openPronunciation}
        />
      </VocalExpression>
      {draft ? lyricInput : (
        <div className="singer-row singer-line-row">
          <span className="singer-line">{linkedWords.length ? linkedWords.map((w) => w.text).join(" ") : copy("lyrics")}</span>
          <button
            ref={pencil}
            type="button"
            data-edit-line
            className="singer-action shrink-0"
            aria-label={copy(linkedWords.length ? "editLine" : "addLyrics")}
            title={copy(linkedWords.length ? "editLine" : "addLyrics")}
            onClick={editLine}
          >
            <Pencil size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {issue ? (
        <div className="singer-row" role="status">
          <button className="singer-warn" onClick={() => {
            select([issue.note.id]);
            (input.current ?? pencil.current)?.focus({ preventScroll: true });
          }}>
            {describeSingerIssue(issue, track.timing, copy)} · #{notes.indexOf(issue.note) + 1}
          </button>
          {!draft && linkedWords.length > 0 && issue.problem !== "overlap" &&
            <button className="singer-action" onClick={editLine}>{copy("repair")}</button>}
        </div>
      ) : full && problem && proposed ? <p role="status" className="text-teal-200">
        {copy("repaired")}
        {preview.words?.flatMap(w => w.syllables).filter(s => s.startPosition).slice(0, 8)
          .map(s => <span key={s.id}> · {s.text} {s.startPosition! / 100}%</span>)}
      </p>
        : !draft && <p className="text-slate-300">{copy("dragHelp")}</p>}
      <div className="singer-row">
        <label>
          {copy("language")}{" "}
          <select
            value={v.language}
            onChange={(e) => {
              const value = e.target.value as Vocals["language"];
              changeLanguage(value);
              if (pad.vocals) save({ ...v, language: value });
            }}
          >
            <option value="en">English</option>
            <option value="de">Deutsch</option>
          </select>
        </label>
        {!notes.length && !pad.notes.length && (
          <button
            onClick={() => {
              if (onCommit(demoNotes(pad, v.language, beat, track.timing.stepsPerBeat))) {
                setDraft({ full: false, whole: "", partial: demoLyrics[v.language] });
                select([]);
              }
            }}
          >
            {copy("demo")}
          </button>
        )}
        <span>
          {copy("notes")} · {target.length}/{notes.length}
        </span>
        <span>
          {playing?.selection.credit ??
            (roster.length
              ? roster.map((p) => voices?.find((v) => v.digest === p.digest)?.credit ?? p.bankId).join(" · ")
              : voice?.credit)}
        </span>
        {requested > 1 && (
          <span className="text-teal-200" aria-live="polite">
            {copy("target")} {requested} · {copy("ready")} {playing?.members ?? 0}
            {playing && (
              <>
                {" "}
                · {copy("takes")} {playing.neural}
              </>
            )}
          </span>
        )}
        {playing?.warnings.includes("duplicate_members") && <span role="alert">{copy("duplicates")}</span>}
        {voice && !voice.languages[v.language] && <span role="alert">{copy("unavailable")}</span>}
        <span className="ml-auto text-teal-200" aria-live="polite">
          {busy ? copy("preparing") : playing ? copy("ready") : copy("draft")}
        </span>
      </div>
      {unrouted && <p className="text-amber-200">{copy("connect")}</p>}
      {binding && voices && !voice && <VoiceMissing copy={copy} refresh={refresh} />}
      {transcription.pending && <span role="status">{copy("transcribing")}</span>}
      {transcription.error && (
        <span role="alert" className="text-amber-200">
          {copy("manualSplit")} · {transcription.error}
        </span>
      )}
      {line && (
        <div aria-live="polite" className="singer-row">
          {preview.problem ? (
            <button
              className="text-amber-200"
              onClick={() => {
                input.current?.focus();
                input.current?.setSelectionRange(preview.at, preview.at + 1);
              }}
            >
              {copy(preview.problem)} · {preview.at + 1}
            </button>
          ) : (
            <>
              <span>
                {copy("words")} {preview.words.length} · {copy("syllables")}{" "}
                {preview.words.reduce((a, w) => a + w.syllables.length, 0)} · {copy("notes")} {preview.offset}/
                {target.length}
              </span>
              <span className="break-words text-cyan-200">
                {preview.words
                  .slice(0, 48)
                  .map((w) =>
                    w.syllables.map((s) => s.text + " +".repeat(Math.max(0, s.noteIds.length - 1))).join("·"),
                  )
                  .join("  ")}
              </span>
              {preview.canShare && (
                <label>
                  <input type="checkbox" checked={fit} onChange={(e) => setFit(e.target.checked)} /> {copy("share")}
                </label>
              )}
              {!proposed && !transcription.pending && <span>{copy(full ? "outside" : "invalid")}</span>}
              {replacing && proposed && <span className="text-amber-300">{copy("replace")}</span>}
            </>
          )}
        </div>
      )}
      <div className="singer-row">
        {draft ? <>
          <button className="singer-action" disabled={!proposed} onClick={apply}>{copy("apply")}</button>
          <button onClick={finishLine}>{copy("cancel")}</button>
          <button disabled={!target.length} onClick={() => type(target.map(() => "la").join(" "))}>
            {copy("la")}
          </button>
          {linkedWords.length > 0 && <div className="singer-scope" role="group" aria-label={copy("lyrics")}>
            {[true, false].map(whole => (
              <button key={String(whole)} aria-pressed={full === whole} onClick={() => {
                setDraft({ ...draft, full: whole });
                input.current?.focus();
              }}>
                {copy(whole ? "wholeLine" : choice.length ? "selectedNotes" : "fromCursor")}
              </button>
            ))}
          </div>}
        </> : <button disabled={!choice.length} onClick={() => save(singOnly(v, notes, selected))}>
          {copy("solo")}
        </button>}
      </div>
      {!draft && unsung.length > 0 && (
        <div className="singer-row">
          {copy("unused")} · {unsung.length}{" "}
          {unsung.slice(0, 32).map(({ part }) => (
            <button
              key={part.id}
              onClick={() => {
                inspect(part.id);
                if (selectedLink) select([]);
              }}
            >
              {part.text}
            </button>
          ))}
        </div>
      )}
      {!draft && row && (
        <>
          <div className="singer-row">
            <button aria-label={copy("prev")} disabled={!current} onClick={() => navigate(current - 1)}>
              ←
            </button>
            <strong className="text-teal-200">
              {row.word.text}
              {row.word.syllables.length > 1 && " · " + row.part.text}
            </strong>{" "}
            {current + 1}/{parts.length}
            <button
              aria-label={copy("next")}
              disabled={current + 1 === parts.length}
              onClick={() => navigate(current + 1)}
            >
              →
            </button>
            <button disabled={!canRelink} onClick={relink}>
              {copy("relink")}
            </button>
            {attack && (
              <label>
                {copy("startInNote")}{" "}
                <input
                  key={JSON.stringify([row.part.id, attack.id, row.part.startPosition])}
                  type="number"
                  min={0}
                  max={99.99}
                  step={0.01}
                  defaultValue={(row.part.startPosition ?? 0) / 100}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      e.currentTarget.value = e.currentTarget.defaultValue;
                    }
                    if (e.key === "Enter" || e.key === "Escape") {
                      e.preventDefault();
                      e.currentTarget.blur();
                    }
                  }}
                  onBlur={(e) => {
                    const field = e.currentTarget;
                    const position = Math.round(field.valueAsNumber * 100);
                    const next = moveAttack(v, notes, row.part.id, { note: attack, position }, secondsPerTick);
                    if (next === v) {
                      field.value = field.defaultValue;
                      return;
                    }
                    if (!next) setError(copy("moveError"));
                    if (!next || !save(next)) field.value = field.defaultValue;
                  }}
                />
              </label>
            )}
          </div>
          <SingerPronunciation
            key={JSON.stringify([row, alphabet, voice?.digest])}
            {...row}
            copy={copy}
            alphabet={alphabet}
            patch={binding?.patchId}
            voice={voice}
            language={v.language}
            save={updateWord}
          />
        </>
      )}
      {(incompatible.length > 0 || (roster.length > 1 && parts.some(p => p.part.overrides?.length))) && (
        <div className="singer-row">
          {incompatible
            .slice(0, 24)
            .map((p) => p.part.text)
            .join(" ")}
          <button disabled={!voice || busy} onClick={() => void prepare(true)}>
            {copy("review")}
          </button>
          {review &&
            (review.length ? (
              <button
                onClick={() => {
                  const remaining = (v.compatibilityChoices ?? []).filter(
                    (c) =>
                      !review.some(
                        (r) =>
                          r.targetId === c.targetId &&
                          r.profileDigest === c.profileDigest &&
                          r.control === c.control,
                      ),
                  );
                  save({ ...v, compatibilityChoices: [...remaining, ...review] });
                }}
              >
                {copy("dormant")} · {review.length}
              </button>
            ) : (
              copy("ready")
            ))}
        </div>
      )}
      {binding && (
        <div className="singer-row">
          <label>
            {copy("take")}{" "}
            <input
              type="number"
              min={1}
              max={2147483648}
              value={revision + 1}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isInteger(n) && n > 0) save({ ...v, takeRevision: n - 1 });
              }}
            />
          </label>
          <button disabled={busy} onClick={() => save({ ...v, takeRevision: revision + 1 })}>
            {copy("newTake")}
          </button>
          {guide === null && <span role="alert" className="text-amber-200">{copy("missingGuide")}</span>}
          <button
            className="singer-action"
            disabled={busy || !wire || !!problem || !v.words.length || !!draft}
            onClick={() => void prepare()}
          >
            {copy("prepare")}
          </button>
          {busy && (
            <div ref={progressRow} className="flex max-w-full items-center gap-2">
              {progress && (
                <span role="status" className="flex min-w-0 items-center gap-2 tabular-nums text-teal-200">
                  <LoaderCircle aria-hidden="true" size={15} className="shrink-0 motion-safe:animate-spin" />
                  <span>{copy("rendering")}</span>
                  <progress
                    className="singer-progress h-2 w-28 min-w-12 overflow-hidden rounded-full accent-teal-400"
                    aria-label={copy("rendering")}
                    max={progress.total || undefined}
                    value={progress.total > 1 || progress.completed > 0 ? progress.completed : undefined}
                  />
                  {progress.total > 0 && <span className="whitespace-nowrap">{progress.completed} / {progress.total}</span>}
                </span>
              )}
              <button
                className="shrink-0 whitespace-nowrap"
                onClick={() => {
                  request.current?.abort();
                  setBusy(false);
                }}
              >
                {copy("cancel")}
              </button>
            </div>
          )}
          <button
            disabled={!audio.playing && (!audio.available || guide === null || busy || !!problem || !v.words.length || !!draft)}
            aria-pressed={audio.playing}
            onClick={() => (audio.playing ? void audio.stop() : void audio.send({ source: "score", payload: pad }))}
          >
            {copy(audio.playing ? "end" : "play")}
          </button>
          {stored && (
            <span>
              {copy("prepared")} · {stored.selections.length}
            </span>
          )}
        </div>
      )}
      {playing && (
        <>
          <div className="singer-row">
            <label>
              {copy("audition")}{" "}
              <select value={phrase} onChange={(e) => index(Number(e.target.value))}>
                {phrases.map(({ selection: s }, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {(s.frames / 48000).toFixed(2)} s · {s.digest.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <audio
              controls
              preload="none"
              aria-label={copy("audition")}
              src={`${singerBase}/takes/${playing.selection.inputKey}/${playing.selection.digest}`}
            />
          </div>
          <details>
            <summary>{copy("phones")} · ms</summary>
            <div className="singer-row">
              {playing.alignment.map(([p, a, b], i) => (
                <span key={i}>
                  {p} {Math.round(a / 48)}–{Math.round(b / 48)}
                </span>
              ))}
            </div>
          </details>
        </>
      )}
      {error && (
        <button
          className="singer-warn"
          role="alert"
          onClick={() => {
            if (errorNote && map.has(errorNote)) {
              select([errorNote]);
              openPronunciation();
            } else (input.current ?? pencil.current)?.focus();
          }}
        >
          {copy("problem")} · {error}
        </button>
      )}
    </>
  );
}
