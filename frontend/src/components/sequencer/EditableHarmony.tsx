import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff, LockKeyhole, UnlockKeyhole, Square, Volume2 } from "lucide-react";
import { changeHarmony, ratio, spanKey, type Action } from "../../lib/harmonyEdits";
import { activeParts, readVocals, type SingerHarmony } from "../../lib/singer";
import { partKey } from "../../lib/singerChoir";
import { scorePitchLabel } from "../../lib/scoreSequencer";
import type { ScorePadState, ScoreTrackState, SequencerInstrumentBinding, GuiLanguage } from "../../types";
import { vocalCopy } from "./vocalCopy";
import { timedSpans, useHarmonyPiano, useHarmonyPreview, type TimedSpan } from "./useHarmonyPreview";

type Props = {
  binding: SequencerInstrumentBinding;
  track: ScoreTrackState;
  pad: ScorePadState;
  language: GuiLanguage;
  view: { top: number; left: number; width: number; height: number };
  row: number;
  beat: number;
  zoom: number;
  length: number;
  layer: SVGGElement | null;
  onCommit: (pad: ScorePadState) => boolean;
};
const colors = ["#67e8f9", "#5eead4", "#fbbf24", "#c4b5fd"];
const toggle = (ids: string[], id: string) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
export function EditableHarmony({
  binding,
  track,
  pad,
  language,
  view,
  row,
  beat,
  zoom,
  length,
  layer,
  onCommit,
}: Props) {
  const copy = vocalCopy(language);
  const settings = binding.singer!;
  const h = settings.harmony;
  const lineup = h?.lineupId ?? binding.id;
  const live = h ? activeParts(h, settings.count ?? 1) : [];
  const ids = live.map(partKey);
  const keyboardTarget = useRef<string>();
  const [compact, collapse] = useState(false);
  const [focused, focus] = useState("");
  const primary = ids.slice(1).includes(focused) ? focused : ids[1];
  const [hidden, hide] = useState<string[]>([]);
  const [muted, mute] = useState<string[]>([]);
  const [solo, isolate] = useState("");
  const [selection, select] = useState<string[]>([]);
  const [error, report] = useState("");
  const [cursor, setCursor] = useState<number>();
  const [delta, transpose] = useState(0);
  const [line, moveLine] = useState<number>();
  const gesture = useRef<{ key: string; y: number; offset: number; edge: boolean }>();
  const { plan, error: issue, refresh, tempo } = useHarmonyPreview(binding, track, pad, !!primary);
  const spans = useMemo(() => timedSpans(plan, pad, length), [plan, pad, length]);
  const selected = useMemo(() => new Set(selection), [selection]);
  const part = spans.filter((s) => s.partId === primary);
  const backing = spans.filter((s) => s.partId !== ids[0]);
  const picked = part.filter((s) => selected.has(spanKey(s)));
  const current = picked[0];
  const note = pad.notes.find((n) => n.id === current?.noteId);
  const split = !!current && part.some((s) => s.noteId === current.noteId && s.segmentId !== current.segmentId);
  const piano = useHarmonyPiano(track, pad, tempo, plan);
  const owner = pad.vocals?.harmonyEdits?.lineupId;
  const mismatch = !!owner && owner !== lineup;
  const svg = layer?.ownerSVGElement;
  const step = beat / track.timing.stepsPerBeat;
  useLayoutEffect(() => {
    if (!layer || !plan || !keyboardTarget.current) return;
    if (document.activeElement === document.body || layer.contains(document.activeElement)) {
      const node = Array.from(layer.querySelectorAll<SVGGElement>("[data-segment]")).find(
        (n) => n.getAttribute("data-segment") === keyboardTarget.current,
      );
      node?.focus({ preventScroll: true });
    }
    keyboardTarget.current = undefined;
  }, [layer, plan]);
  function cancel() {
    gesture.current = undefined;
    transpose(0);
    moveLine(undefined);
  }
  useEffect(() => {
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, []);
  useEffect(() => {
    cancel();
  }, [plan]);
  function name(i: number) {
    return live[i].label || (i ? copy("part") + " " + (h!.parts.indexOf(live[i]) + 1) : copy("melody"));
  }
  function color(i: number) {
    return live[i].color ?? colors[h!.parts.indexOf(live[i])];
  }
  function message(err: unknown) {
    const reason = err instanceof Error ? err.message : String(err);
    switch (reason) {
      case "empty_reference":
        return copy("guideEmpty");
      case "missing_reference":
        return copy("missingGuide");
      case "transposition_range":
        return copy("harmonyRange");
      case "choose_melody":
        return copy("chooseLine");
      case "lockedPitch":
      case "pitchLimit":
      case "edgeError":
      case "wrongLineup":
        return copy(reason);
      default:
        return /short subdivision|subdivisions/.test(reason)
          ? copy("edgeError") + " · " + reason
          : /contains no notes/.test(reason)
            ? copy("guideEmpty")
            : /reference/i.test(reason)
              ? copy("missingGuide")
              : reason;
    }
  }
  function warnings(s: TimedSpan) {
    return s.warnings
      .map((w) => {
        const [code, bank] = w.split("|");
        return [
          copy(
            code === "short"
              ? "edgeError"
              : code === "extended"
                ? "rangeSoft"
                : code === "outside"
                  ? "rangeHard"
                  : code === "crossing"
                    ? "crossingPitch"
                    : "chordPitch",
          ),
          bank,
        ]
          .filter(Boolean)
          .join(" · ");
      })
      .join(", ");
  }
  function apply(action: Action, targets = picked) {
    if (!targets.length || !plan || mismatch) return;
    if (current && layer?.contains(document.activeElement)) keyboardTarget.current = spanKey(current);
    const destructive = action === "join" || action === "whole" || action === "automatic" || action === "reset";
    const affected = action === "whole" ? part.filter((s) => s.noteId === current?.noteId) : targets;
    if (
      destructive &&
      (affected.some((s) => s.manual && !s.locked) ||
        (action === "reset" && new Set(affected.map((s) => s.noteId)).size < affected.length)) &&
      !window.confirm(copy("confirmEdit") + " · " + affected.length)
    )
      return;
    try {
      const next = changeHarmony(pad, lineup, targets, action);
      if (onCommit(next)) report("");
    } catch (e) {
      report(message(e));
    }
  }
  function position(e: PointerEvent) {
    const tick = ((e.clientX - (svg?.getBoundingClientRect().left ?? 0) + view.left - 64) * beat) / zoom;
    return Math.round(e.altKey ? tick : Math.round(tick / step) * step);
  }
  function edge(tick: number, move = false) {
    if (!note) return;
    try {
      const start = ratio(tick - note.startTicks, note.durationTicks);
      apply(move ? { move: start } : { cut: start });
    } catch (e) {
      report(message(e));
    }
  }
  function choose(id: string) {
    focus(id);
    hide(hidden.filter((k) => k !== id));
    select([]);
    report("");
    cancel();
  }
  function press(e: PointerEvent<SVGGElement>, s: TimedSpan) {
    if (e.button !== 0 || mismatch) return;
    e.preventDefault();
    e.stopPropagation();
    report("");
    const key = spanKey(s);
    if (s.partId !== primary) choose(s.partId);
    const boundary = (e.target as Element).hasAttribute("data-boundary");
    if (e.shiftKey && s.partId === primary) {
      e.currentTarget.focus();
      select(toggle(selection, key));
      return;
    }
    if (boundary || !selected.has(key)) select([key]);
    setCursor(position(e));
    gesture.current = { key, y: e.clientY, offset: 0, edge: boundary };
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    piano.tap(s.soundingPitch ?? s.pitch);
  }
  function drag(e: PointerEvent, s: TimedSpan) {
    const g = gesture.current;
    if (!g || g.key !== spanKey(s)) return;
    if (g.edge) return moveLine(position(e));
    const offset = Math.round((g.y - e.clientY) / row);
    if (offset !== g.offset && !s.locked) {
      g.offset = offset;
      transpose(offset);
      piano.tap(s.pitch + offset);
    }
  }
  function release(e: PointerEvent) {
    const g = gesture.current;
    if (!g) return;
    if (g.edge && line !== undefined) edge(position(e), true);
    else if (g.offset) apply({ delta: g.offset });
    cancel();
  }
  function numeric(start: string) {
    const [n, d] = start.split("/").map(Number);
    try {
      apply({ move: ratio(n, d) });
    } catch (e) {
      report(message(e));
    }
  }
  const audible = (s: TimedSpan) => !muted.includes(s.partId) && (!ids.includes(solo) || s.partId === solo);
  const visible = spans.filter(
    (s) =>
      s.partId !== ids[0] &&
      !hidden.includes(s.partId) &&
      (s.to * zoom) / beat >= view.left &&
      (s.from * zoom) / beat < view.left + view.width - 64 &&
      (127 - s.pitch) * row + 28 + row >= view.top &&
      (127 - s.pitch) * row + 28 <= view.top + view.height,
  );
  const short = part.some((s) => s.warnings.includes("short"));
  const ready = !!current && !mismatch;
  function freezeAll() {
    if (window.confirm(copy("freezeAll") + " · " + backing.length + "?")) apply("lock", backing);
  }
  if (!primary) return <div className="text-xs text-amber-200">{copy("rackHint")}</div>;
  return (
    <div className="harmony-editor" title={copy("singAgain")} aria-label={copy("harmony")} role="group">
      {mismatch && h && <MapParts key={owner} {...{ pad, lineup, h, onCommit, language }} />}
      <div className="harmony-bar">
        <button
          title={copy("partTools")}
          aria-label={copy("partTools")}
          aria-expanded={!compact}
          onClick={() => collapse(!compact)}
        >
          {compact ? "▸" : "▾"}
        </button>
        <button onClick={refresh}>{copy("generateParts")}</button>
        <select
          className="harmony-select"
          style={compact ? { display: "block" } : undefined}
          value={primary}
          aria-label={copy("part")}
          onChange={(e) => choose(e.target.value)}
        >
          {ids.map((id, i) =>
            i ? (
              <option key={id} value={id}>
                {name(i)}
              </option>
            ) : null,
          )}
        </select>
        {!compact &&
          ids.map((id, i) => {
            const banks = plan?.parts.find((p) => p.partId === id)?.banks ?? [];
            const problems = spans.filter((s) => s.partId === id && s.warnings.length);
            const title = name(i) + " · " + [...new Set(banks)].join(", ");
            return (
              <div key={id} className="harmony-strip" style={{ borderColor: color(i) }}>
                <button
                  style={{ color: color(i) }}
                  title={title}
                  aria-pressed={id === primary}
                  disabled={!i}
                  onClick={() => choose(id)}
                >
                  {name(i)} · {new Set(banks).size > 1 ? copy("mixed") : banks[0]} ×{banks.length}
                </button>
                {i > 0 && (
                  <button
                    title={copy("showPart")}
                    aria-label={copy("showPart") + " " + name(i)}
                    onClick={() => hide(toggle(hidden, id))}
                  >
                    {hidden.includes(id) ? <EyeOff /> : <Eye />}
                  </button>
                )}
                <button
                  aria-pressed={muted.includes(id)}
                  title={copy("mutePiano")}
                  aria-label={copy("mutePiano") + " " + name(i)}
                  onClick={() => {
                    piano.stop();
                    mute(toggle(muted, id));
                  }}
                >
                  M
                </button>
                <button
                  aria-pressed={solo === id}
                  title={copy("soloPiano")}
                  aria-label={copy("soloPiano") + " " + name(i)}
                  onClick={() => {
                    piano.stop();
                    isolate(solo === id ? "" : id);
                  }}
                >
                  S
                </button>
                {!!problems.length && (
                  <button
                    className="text-amber-200"
                    title={warnings(problems[0])}
                    onClick={() => {
                      const first = problems[0];
                      if (i) {
                        choose(id);
                        select([spanKey(first)]);
                      }
                      report(warnings(first));
                      const el = svg?.closest(".ws-score-grid");
                      if (el) {
                        el.scrollLeft = Math.max(0, (first.from * zoom) / beat - view.width / 3);
                        el.scrollTop = (127 - first.pitch) * row - view.height / 2;
                      }
                    }}
                  >
                    ⚠ {problems.length}
                  </button>
                )}
              </div>
            );
          })}
        <button
          disabled={!plan}
          onClick={() => piano.listen(spans.filter((s) => s.phrase === (current?.phrase ?? 0) && audible(s)))}
        >
          <Volume2 />
          {copy("listenParts")}
        </button>
        <button
          disabled={!current}
          title={copy("listenSelection")}
          aria-label={copy("listenSelection")}
          onClick={() => piano.listen(picked.filter(audible))}
        >
          ▶
        </button>
        <button aria-label={copy("stopPreview")} onClick={piano.stop}>
          <Square />
        </button>
        <button title={copy("layerHelp")} onClick={() => report(error ? "" : copy("layerHelp"))}>
          ?
        </button>
      </div>
      <div className="harmony-bar">
        {current && (
          <b style={{ color: color(ids.indexOf(primary)) }}>
            {scorePitchLabel(current.pitch + delta)}
            {current.soundingPitch !== undefined && " → " + scorePitchLabel(current.soundingPitch)} ·{" "}
            {current.locked ? copy("lockedState") : copy(current.manual ? "changedPitch" : "generated")}
            {picked.length > 1 ? " ×" + picked.length : ""}
          </b>
        )}
        <input
          type="number"
          min={0}
          max={127}
          aria-label="MIDI"
          key={selection.join() + current?.pitch}
          disabled={!ready}
          defaultValue={current?.pitch}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.currentTarget.blur();
          }}
          onBlur={(e) => {
            if (current && current.pitch !== e.target.valueAsNumber)
              apply({ delta: e.target.valueAsNumber - current.pitch });
          }}
        />
        {[-1, 1].map((d) => (
          <button key={d} disabled={!ready} onClick={() => apply({ delta: d })}>
            {d < 0 ? "−1" : "+1"}
          </button>
        ))}
        <span>{copy("splitParts")}</span>
        {[2, 3, 4].map((n) => (
          <button
            key={n}
            aria-label={copy("splitParts") + " " + n}
            disabled={!ready}
            onClick={() => apply({ split: n })}
          >
            {n}
          </button>
        ))}
        <button disabled={!ready || cursor === undefined || picked.length !== 1} onClick={() => edge(cursor!)}>
          {copy("cutHere")}
        </button>
        {current?.start[0] > 0 && picked.length === 1 && (
          <label>
            {copy("edge")}{" "}
            <input
              key={current.start.join()}
              defaultValue={current.start.join("/")}
              onBlur={(e) => {
                if (e.target.value !== current.start.join("/")) numeric(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
          </label>
        )}
        <button disabled={!ready || picked.length < 2} onClick={() => apply("join")}>
          {copy("joinParts")}
        </button>
        <button disabled={!ready || !split || picked.length > 1} onClick={() => apply("whole")}>
          {copy("removeCuts")}
        </button>
        <button
          disabled={!ready || (!current?.locked && plan?.provisional)}
          onClick={() => apply(current?.locked ? "unlock" : "lock")}
        >
          {current?.locked ? <UnlockKeyhole /> : <LockKeyhole />}
          {copy(current?.locked ? "unprotect" : "protect")}
        </button>
        <button disabled={!ready} onClick={() => apply("automatic")}>
          {copy("clearPitch")}
        </button>
        <button
          disabled={!part.length || plan?.provisional || mismatch || short}
          onClick={() => {
            if (window.confirm(copy("freezePart") + " · " + new Set(part.map((s) => s.noteId)).size + "?"))
              apply("lock", part);
          }}
        >
          {copy("freezePart")}
        </button>
        {h?.reference && (
          <button
            disabled={
              !backing.length ||
              plan?.provisional ||
              mismatch ||
              backing.some((s) => s.warnings.includes("short"))
            }
            onClick={freezeAll}
          >
            {copy("freezeAll")}
          </button>
        )}
        <button disabled={!part.length || mismatch} onClick={() => apply("reset", part)}>
          {copy("clearPart")}
        </button>
      </div>
      <div role="status" className="text-amber-200">
        {mismatch
          ? copy("wrongLineup")
          : issue
            ? message(issue)
            : !plan
              ? copy("updatingParts")
              : error ||
                (short
                  ? copy("edgeError")
                  : plan.provisional
                    ? copy("draftPitch")
                    : current && warnings(current))}
      </div>
      {layer &&
        createPortal(
          <g
            onPointerCancel={() => {
              cancel();
              piano.stop();
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "ArrowUp" || e.key === "ArrowDown")
                apply({ delta: (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 12 : 1) });
              else if (["2", "3", "4"].includes(e.key)) apply({ split: Number(e.key) });
              else if (e.key === " " || e.key === "Enter") {
                if (current) piano.tap(current.soundingPitch ?? current.pitch);
              } else if (e.key === "m") apply("join");
              else if (e.key === "Backspace") apply("whole");
              else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && current && current.start[0]) {
                const tick = e.altKey ? 1 : step;
                edge(Math.round(current.from + (e.key === "ArrowLeft" ? -tick : tick)), true);
              } else if (e.key === "x" && cursor !== undefined) edge(cursor);
              else if (e.key === "Escape") {
                cancel();
                piano.stop();
                select([]);
              } else if (e.key === "]") {
                const next = ids[ids.indexOf(primary) + 1] ?? ids[1];
                choose(next);
                const same = spans.find(
                  (s) =>
                    s.partId === next &&
                    s.noteId === current?.noteId &&
                    s.from <= current.from &&
                    s.to > current.from,
                );
                if (same) select([spanKey(same)]);
              } else return;
              e.preventDefault();
            }}
          >
            {visible
              .sort((a, b) => Number(a.partId === primary) - Number(b.partId === primary))
              .map((s) => {
                const i = ids.indexOf(s.partId),
                  key = spanKey(s),
                  chosen = selected.has(key),
                  active = s.partId === primary;
                const pitch = s.pitch + (chosen ? delta : 0);
                const x = 64 + (s.from * zoom) / beat,
                  w = Math.max(2, ((s.to - s.from) * zoom) / beat - 1),
                  y = (127 - pitch) * row + 29;
                const title = [
                  name(i),
                  scorePitchLabel(pitch),
                  copy(s.locked ? "lockedState" : s.manual ? "changedPitch" : "generated"),
                  warnings(s),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <g
                    key={key}
                    data-harmony={s.partId}
                    data-segment={key}
                    role="button"
                    tabIndex={active ? 0 : -1}
                    aria-label={title}
                    opacity={active ? 1 : 0.55}
                    onPointerDown={(e) => press(e, s)}
                    onPointerMove={(e) => drag(e, s)}
                    onPointerUp={release}
                    onLostPointerCapture={cancel}
                    onFocus={(e) => {
                      if (e.currentTarget.matches(":focus-visible") && !chosen && !gesture.current && active)
                        select([key]);
                    }}
                  >
                    <title>{title}</title>
                    <rect
                      x={x}
                      y={y}
                      width={w}
                      height={row - 2}
                      rx={3}
                      fill={color(i)}
                      stroke={chosen ? "white" : s.warnings.length ? "#f43f5e" : "#0f172a"}
                      strokeWidth={chosen ? 2.5 : 1}
                      strokeDasharray={s.manual ? undefined : "4 2"}
                      style={{ cursor: s.locked ? "pointer" : "ns-resize" }}
                    />
                    {w > 28 && (
                      <text
                        pointerEvents="none"
                        x={x + 8}
                        y={y + row * 0.65}
                        fontSize={11}
                        fontWeight="600"
                        fill="#0f172a"
                      >
                        {scorePitchLabel(pitch)}
                        {w > 44 && (s.locked ? " ◆" : s.manual ? " •" : "")}
                        {w > 54 && s.warnings.length > 0 ? " !" : ""}
                      </text>
                    )}
                    {active && !!s.start[0] && (
                      <rect
                        data-boundary="true"
                        x={x}
                        y={y}
                        width={Math.min(10, w / 3)}
                        height={row - 2}
                        fill="#0f172a"
                        opacity=".32"
                        style={{ cursor: "ew-resize" }}
                      />
                    )}
                  </g>
                );
              })}
            {(line ?? cursor) !== undefined && (
              <line
                pointerEvents="none"
                x1={64 + ((line ?? cursor!) * zoom) / beat}
                x2={64 + ((line ?? cursor!) * zoom) / beat}
                y1={view.top}
                y2={view.top + view.height}
                stroke="#f8fafc"
                strokeDasharray="3 5"
              />
            )}
          </g>,
          layer,
        )}
    </div>
  );
}

// Moving content never implicitly transfers musical edits to a different rack.
function MapParts({
  pad,
  h,
  lineup,
  language,
  onCommit,
}: Pick<Props, "pad" | "language" | "onCommit"> & { h: SingerHarmony; lineup: string }) {
  const copy = vocalCopy(language);
  const [mapping, setMapping] = useState(new Map<string, string>());
  const stored = pad.vocals!.harmonyEdits!;
  const old = Array.from(new Set(stored.edits.map((e) => e.target.partId)));
  const targets = h.parts.map(partKey).slice(1);
  const valid =
    old.every((id) => targets.includes(mapping.get(id) ?? "")) &&
    new Set(old.map((id) => mapping.get(id))).size === old.length;
  function adopt() {
    if (!valid) return;
    const edits = stored.edits.map((e) => ({
      ...e,
      target: { ...e.target, partId: mapping.get(e.target.partId)! },
    }));
    const lyrics = { ...pad.vocals, harmonyEdits: { ...stored, lineupId: lineup, edits } };
    onCommit({ ...pad, ...readVocals(lyrics, pad.notes) });
  }
  return (
    <div className="harmony-bar">
      {old.map((source) => (
        <label key={source}>
          {source} →{" "}
          <select
            value={mapping.get(source) ?? ""}
            onChange={(e) => setMapping(new Map(mapping).set(source, e.target.value))}
          >
            <option value="">—</option>
            {targets.map((id, i) => (
              <option key={id} value={id}>
                {h.parts[i + 1].label ?? copy("part") + " " + (i + 2)}
              </option>
            ))}
          </select>
        </label>
      ))}
      <button disabled={!valid} onClick={adopt}>
        {copy("assignEdits")}
      </button>
    </div>
  );
}
