import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createPortal } from "react-dom";
import { Eye, EyeOff, LockKeyhole, UnlockKeyhole, Square, Volume2 } from "lucide-react";
import {
  changeHarmony,
  regenerationDraft,
  saveGenerated,
  MemberConflict,
  transferLine,
  type Resolution,
  ratio,
  spanKey,
  type Action,
} from "../../lib/harmonyEdits";
import { activeParts, packEdits, readVocals, type SingerHarmony } from "../../lib/singer";
import { activeMembers, partKey, lineup as memberLineup } from "../../lib/singerChoir";
import { scorePitchLabel } from "../../lib/scoreSequencer";
import type { ScorePadState, ScoreTrackState, SequencerInstrumentBinding, GuiLanguage } from "../../types";
import { vocalCopy } from "./vocalCopy";
import { timedSpans, useHarmonyPiano, useHarmonyPreview, type TimedSpan } from "./useHarmonyPreview";

type Props = {
  editExpression?: (partId: string, noteId?: string) => void;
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
  editExpression,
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
  const h = useMemo(() => memberLineup(settings, binding.id), [settings, binding.id]);
  const lineup = h.lineupId!;
  const live = activeParts(h, settings.count ?? 1);
  const ids = live.map(partKey);
  const keyboardTarget = useRef<string>();
  const [compact, collapse] = useState(false);
  const [focused, focus] = useState("");
  const primary = ids.includes(focused) ? focused : (ids[1] ?? ids[0]);
  const [hidden, hide] = useState<string[]>([]);
  const [muted, mute] = useState<string[]>([]);
  const [solo, isolate] = useState("");
  const [selection, select] = useState<string[]>([]);
  const [error, report] = useState("");
  const [cursor, setCursor] = useState<number>();
  const [delta, transpose] = useState(0);
  const [line, moveLine] = useState<number>();
  const gesture = useRef<{ key: string; y: number; offset: number; edge: boolean }>();
  const { plan, error: issue, refresh, previewDraft, tempo } = useHarmonyPreview(binding, track, pad, !!primary);
  const allSpans = useMemo(() => timedSpans(plan, pad, length), [plan, pad, length]);
  const spans = useMemo(() => allSpans.filter((s) => !s.memberId), [allSpans]);
  const selected = useMemo(() => new Set(selection), [selection]);
  const rows = live.map((p, i) => {
    const row = plan?.parts.find((r) => r.partId === p.partId);
    const count = Math.ceil(((settings.count ?? 1) - i) / live.length);
    return (row?.members ?? activeMembers(p, count)).map((id, j) => ({
      id,
      partId: p.partId!,
      bank: row?.banks[j],
      number: p.memberIds!.indexOf(id) + 1,
    }));
  });
  const [focusMember, setMember] = useState("");
  const [show, setShow] = useState("withPart");
  const [expanded, expand] = useState("");
  const [copying, setCopying] = useState(false);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [hiddenMembers, hideMember] = useState<string[]>([]);
  const [mutedMembers, muteMember] = useState<string[]>([]);
  const [soloMember, soloOne] = useState("");
  const [pending, request] = useState<{
    error: MemberConflict;
    pad: ScorePadState;
    plan: typeof plan;
    run: (r: Resolution) => void;
  }>();
  const activeRow = rows[ids.indexOf(primary)] ?? [];
  const singer =
    activeRow.find((m) => m.id === focusMember) ?? (primary === ids[0] ? activeRow[0] : undefined);
  const member = singer?.id;
  const dormant = new Set(
    pad.vocals?.harmonyEdits?.edits.flatMap((e) => (e.target.kind === "member" ? [e.target.memberId] : [])),
  );
  rows.flat().forEach((m) => dormant.delete(m.id));
  const byMember = useMemo(() => {
    const map = new Map<string, TimedSpan[]>();
    for (const s of allSpans)
      if (s.memberId) {
        if (!map.has(s.memberId)) map.set(s.memberId, []);
        map.get(s.memberId)!.push(s);
      }
    return map;
  }, [allSpans]);
  function memberLine(m: (typeof activeRow)[number], base: TimedSpan[]) {
    const edits = byMember.get(m.id) ?? [];
    const replaced = new Set(edits.map((s) => s.noteId));
    const result = base
      .filter((s) => !replaced.has(s.noteId))
      .map((s) => ({
        ...s,
        manual: false,
        locked: false,
        memberId: m.id,
        warnings: s.warnings.filter((w) => !w.includes("|") || w.split("|")[1] === m.bank),
      }));
    return [...result, ...edits].sort((a, b) => a.from - b.from);
  }
  const shared = spans.filter((s) => s.partId === primary);
  const part = singer ? memberLine(singer, shared) : shared;
  const backing = spans.filter((s) => s.partId !== ids[0]);
  const picked = part.filter((s) => selected.has(spanKey(s)));
  const current = picked[0];
  const note = pad.notes.find((n) => n.id === current?.noteId);
  const split =
    !!current && part.some((s) => s.noteId === current.noteId && s.segmentId !== current.segmentId);
  const piano = useHarmonyPiano(track, pad, tempo, plan);
  const owner = pad.vocals?.harmonyEdits?.lineupId ?? pad.vocals?.expressionOverrides?.lineupId;
  const mismatch =
    !!owner &&
    (owner !== lineup ||
      !!pad.vocals?.expressionOverrides?.layers.some(l => !h.parts.some(p => p.partId === l.target.partId)) ||
      !!pad.vocals?.harmonyEdits?.edits.some(({ target }) => {
        const p = h.parts.find((row) => row.partId === target.partId);
        return !p || (target.kind === "member" && !p.memberIds?.includes(target.memberId));
      }));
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
    return live[i].label || (i ? copy("part") + " " + (h.parts.indexOf(live[i]) + 1) : copy("melody"));
  }
  function color(i: number) {
    return live[i].color ?? colors[h.parts.indexOf(live[i])];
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
      case "missing_harmony_member":
        return copy("missingMember");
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
    const destructive =
      action === "join" || action === "whole" || action === "automatic" || action === "reset";
    const ids = new Set(targets.map((s) => s.noteId));
    const affected =
      action === "whole" || action === "reset" ? part.filter((s) => ids.has(s.noteId)) : targets;
    if (
      destructive &&
      (affected.some((s) => s.manual && !s.locked) ||
        (action === "reset" && new Set(affected.map((s) => s.noteId)).size < affected.length)) &&
      !window.confirm(copy("confirmEdit") + " · " + affected.length)
    )
      return;
    transaction((r) => changeHarmony(pad, lineup, targets, action, r, backing));
  }
  function transaction(run: (resolution?: Resolution) => ScorePadState, resolution?: Resolution) {
    try {
      if (onCommit(run(resolution))) report("");
      request(undefined);
    } catch (e) {
      if (e instanceof MemberConflict) request({ error: e, pad, plan, run: (r) => transaction(run, r) });
      else report(message(e));
    }
  }
  function transfer(to: (string | undefined)[]) {
    if (!picked.length || plan?.provisional || mismatch) return;
    const notes = new Set(picked.map((s) => s.noteId));
    const data = part.filter((s) => notes.has(s.noteId));
    if (pad.notes.some((n) => notes.has(n.id) && n.startTicks + n.durationTicks > length))
      return report(copy("wholeNoteOnly"));
    if (!window.confirm(copy("copyNotes") + " · " + notes.size + " × " + to.length)) return;
    transaction((r) => transferLine(pad, lineup, data, to, r, backing));
    setCopying(false);
    setRecipients([]);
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
  function choose(id: string, target?: string) {
    setMember(target ?? "");
    setRecipients([]);
    setCopying(false);
    request(undefined);
    if (target) {
      expand(id);
      hideMember(hiddenMembers.filter((v) => v !== target));
    }
    const el = svg?.closest(".ws-score-grid");
    const candidates =
      target && byMember.get(target)?.length ? byMember.get(target)! : spans.filter((s) => s.partId === id);
    const first = candidates.find(
      (s) => (s.to * zoom) / beat >= view.left && (s.from * zoom) / beat < view.left + view.width - 64,
    );
    if (el && first) {
      const y = (127 - first.pitch) * row;
      if (y < el.scrollTop || y + row > el.scrollTop + el.clientHeight - 28)
        el.scrollTop = Math.max(0, y - el.clientHeight / 2 + 28);
    }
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
    if (!activeSpan(s)) choose(s.partId, s.memberId);
    const boundary = (e.target as Element).hasAttribute("data-boundary");
    if (e.shiftKey && activeSpan(s)) {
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
  function audition() {
    const phrase = current?.phrase ?? 0;
    const notes: TimedSpan[] = [];
    const individualSolo = rows.flat().some((m) => m.id === soloMember);
    for (const group of rows) {
      const base = spans.filter((s) => s.partId === group[0]?.partId && s.phrase === phrase);
      let inherited = false;
      for (const m of group) {
        if (
          individualSolo
            ? m.id !== soloMember
            : muted.includes(m.partId) ||
              mutedMembers.includes(m.id) ||
              (ids.includes(solo) && solo !== m.partId)
        )
          continue;
        if (byMember.has(m.id)) notes.push(...memberLine(m, base).filter((s) => s.phrase === phrase));
        else if (!inherited) {
          notes.push(...base);
          inherited = true;
        }
      }
    }
    piano.listen(notes);
  }
  const activeSpan = (s: TimedSpan) => s.partId === primary && s.memberId === member;
  const displayed = member
    ? [
        ...(show === "justMember" ? [] : show === "viewAll" ? backing : shared),
        ...(show === "viewAll" ? allSpans.filter((s) => s.memberId && s.memberId !== member) : []),
        ...part,
      ]
    : backing;
  const visible = displayed.filter(
    (s) =>
      (s.partId !== ids[0] || !!s.memberId || !!member) &&
      !(s.memberId ? hiddenMembers.includes(s.memberId) : hidden.includes(s.partId)) &&
      (s.to * zoom) / beat >= view.left &&
      (s.from * zoom) / beat < view.left + view.width - 64 &&
      (127 - s.pitch) * row + 28 + row >= view.top &&
      (127 - s.pitch) * row + 28 <= view.top + view.height,
  );
  const short = part.some((s) => s.warnings.includes("short"));
  const ready = !!current && !mismatch;
  function regenerate() {
    request(undefined);
    report("");
    if (!plan || !backing.some((s) => !s.manual)) return refresh();
    const draft = regenerationDraft(pad, lineup, backing);
    void previewDraft(draft, (result) => {
      const regenerated = result.spans.filter((s) => !s.memberId && s.partId !== ids[0]);
      const next = saveGenerated(draft, lineup, regenerated);
      if (JSON.stringify(next.vocals) !== JSON.stringify(pad.vocals)) onCommit(next);
    }, (e) => report(message(e)));
  }
  function freezeAll() {
    if (window.confirm(copy("freezeAll") + " · " + backing.length + "?")) apply("lock", backing);
  }
  if (!primary) return <div className="text-xs text-amber-200">{copy("rackHint")}</div>;
  return (
    <div className="harmony-editor" title={copy("singAgain")} aria-label={copy("harmony")} role="group">
      {mismatch && <MapParts key={owner} {...{ pad, lineup, h, onCommit, language }} />}
      <div className="harmony-bar">
        <button
          title={copy("partTools")}
          aria-label={copy("partTools")}
          aria-expanded={!compact}
          onClick={() => collapse(!compact)}
        >
          {compact ? "▸" : "▾"}
        </button>
        {editExpression && <button disabled={!!mismatch} onClick={() => editExpression(primary, current?.noteId)}>{copy("editExpression")}</button>}
        <button onClick={regenerate} disabled={!!mismatch} title={copy("regenerateHint")}>{copy("generateParts")}</button>
        <select
          className="harmony-select"
          style={compact ? { display: "block" } : undefined}
          value={JSON.stringify([primary, member])}
          aria-label={copy("part")}
          onChange={(e) => {
            const [id, m] = JSON.parse(e.target.value);
            choose(id, m);
          }}
        >
          {ids.map((id, i) => (
            <optgroup key={id} label={name(i)}>
              {i > 0 && <option value={JSON.stringify([id, null])}>{name(i)}</option>}
              {rows[i].map((m) => (
                <option key={m.id} value={JSON.stringify([id, m.id])}>
                  {name(i)} · {copy("individual")} {m.number}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        {!compact &&
          ids.map((id, i) => {
            const banks = plan?.parts.find((p) => p.partId === id)?.banks ?? [];
            const problems = spans.filter((s) => s.partId === id && s.warnings.length);
            const title = name(i) + " · " + [...new Set(banks)].join(", ");
            return (
              <div key={id} className="harmony-strip" style={{ borderColor: color(i) }}>
                <button
                  aria-label={copy("expandSingers") + " " + name(i)}
                  aria-expanded={expanded === id}
                  onClick={() => expand(expanded === id ? "" : id)}
                >
                  {expanded === id ? "▾" : "▸"}
                </button>
                <button
                  style={{ color: color(i) }}
                  title={title}
                  aria-pressed={id === primary && !member}
                  onClick={() => choose(id, i ? undefined : rows[0][0].id)}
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
                    soloOne("");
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
        <button disabled={!plan} onClick={audition}>
          <Volume2 />
          {copy("listenParts")}
        </button>
        <button
          disabled={!current}
          title={copy("listenSelection")}
          aria-label={copy("listenSelection")}
          onClick={() => piano.listen(picked)}
        >
          ▶
        </button>
        <button aria-label={copy("stopPreview")} onClick={piano.stop}>
          <Square />
        </button>
        {plan?.passes?.length ? (
          <small>
            {copy("takes")} · {plan.passes[current?.phrase ?? 0]}
          </small>
        ) : null}
        <button title={copy("layerHelp")} onClick={() => report(error ? "" : copy("layerHelp"))}>
          ?
        </button>
      </div>
      {!compact &&
        rows.map(
          (group, i) =>
            expanded === ids[i] && (
              <div className="harmony-bar member-group" key={ids[i]}>
                {!!i && (
                  <button aria-pressed={primary === ids[i] && !member} onClick={() => choose(ids[i])}>
                    {copy("sharedLine")}
                  </button>
                )}
                {group.map((m) => {
                  const edits = byMember.get(m.id) ?? [];
                  const state = edits.some((s) => s.ownTiming)
                    ? "privateTiming"
                    : edits.some((s) => s.manual)
                      ? "privatePitch"
                      : "inherited";
                  const title = name(i) + " · " + copy("individual") + " " + m.number;
                  const warning = edits.find((s) => s.warnings.length);
                  return (
                    <div key={m.id} className="harmony-strip" style={{ borderColor: color(i) }}>
                      <button
                        aria-label={title}
                        aria-pressed={member === m.id}
                        onClick={() => choose(m.partId, m.id)}
                        title={warning ? warnings(warning) : title}
                      >
                        <b style={{ color: color(i) }}>
                          {copy("individual")} {m.number}
                        </b>{" "}
                        {m.bank} · {copy(state)} {warning ? "⚠" : ""}
                      </button>
                      <button
                        aria-label={copy("showPart") + " " + title}
                        onClick={() => hideMember(toggle(hiddenMembers, m.id))}
                      >
                        {hiddenMembers.includes(m.id) ? <EyeOff /> : <Eye />}
                      </button>
                      <button
                        aria-pressed={mutedMembers.includes(m.id)}
                        aria-label={copy("mutePiano") + " " + title}
                        onClick={() => {
                          piano.stop();
                          muteMember(toggle(mutedMembers, m.id));
                        }}
                      >
                        M
                      </button>
                      <button
                        aria-pressed={soloMember === m.id}
                        aria-label={copy("soloPiano") + " " + title}
                        onClick={() => {
                          piano.stop();
                          isolate("");
                          soloOne(soloMember === m.id ? "" : m.id);
                        }}
                      >
                        S
                      </button>
                    </div>
                  );
                })}
              </div>
            ),
        )}
      {dormant.size > 0 && !mismatch && (
        <details>
          <summary>
            {copy("inactivePart")} · {dormant.size}
          </summary>
          {h.parts.map((p, i) =>
            p.memberIds?.map((id, j) =>
              dormant.has(id) ? (
                <span key={id}>
                  {p.label ?? (i ? copy("part") + " " + (i + 1) : copy("melody"))} · {copy("individual")}{" "}
                  {j + 1}{" "}
                </span>
              ) : null,
            ),
          )}
        </details>
      )}
      {singer && (
        <div className="harmony-bar">
          <b style={{ color: color(ids.indexOf(primary)) }}>
            {name(ids.indexOf(primary))} › {copy("individual")} {singer.number} · {singer.bank}
          </b>
          <select value={show} aria-label={copy("showPart")} onChange={(e) => setShow(e.target.value)}>
            {(["justMember", "withPart", "viewAll"] as const).map((k) => (
              <option key={k} value={k}>
                {copy(k)}
              </option>
            ))}
          </select>
          <button
            disabled={!part.length}
            onClick={() =>
              piano.listen([...shared, ...part].filter((s) => s.phrase === (current?.phrase ?? 0)))
            }
          >
            {copy("compareLine")}
          </button>
          <button
            disabled={!ready || !picked.some((s) => s.ownTiming)}
            onClick={() => {
              if (window.confirm(copy("followWarn"))) apply("follow");
            }}
          >
            {copy("followTiming")}
          </button>
          <button disabled={!ready} onClick={() => apply("reset")}>
            {copy("followPart")}
          </button>
          <button
            disabled={!ready || activeRow.length < 2 || plan?.provisional}
            aria-pressed={copying}
            onClick={() => setCopying(!copying)}
          >
            {copy("copyMember")}
          </button>
          {primary !== ids[0] && (
            <button disabled={!ready || plan?.provisional} onClick={() => transfer([undefined])}>
              {copy("promote")}
            </button>
          )}
        </div>
      )}
      {member && copying && (
        <div className="harmony-bar">
          {activeRow
            .filter((m) => m.id !== member)
            .map((m) => (
              <button
                key={m.id}
                aria-pressed={recipients.includes(m.id)}
                onClick={() => setRecipients(toggle(recipients, m.id))}
              >
                {copy("individual")} {m.number}
              </button>
            ))}
          <button disabled={!recipients.length || !ready} onClick={() => transfer(recipients)}>
            {copy("copyMember")}
          </button>
          <button onClick={() => setCopying(false)}>{copy("cancel")}</button>
        </div>
      )}
      {pending && pending.pad === pad && pending.plan === plan && (
        <div role="alert" className="harmony-bar text-amber-200">
          {copy("conflict")} · {pending.error.members.size}
          {h.parts.map((p, i) =>
            p.memberIds?.map((id, j) => {
              const pitches = pending.error.members.get(id);
              if (!pitches) return null;
              return (
                <span key={id}>
                  {p.label ?? (i ? copy("part") + " " + (i + 1) : copy("melody"))} · {copy("individual")}{" "}
                  {j + 1} {dormant.has(id) && "(" + copy("inactivePart") + ")"} ·{" "}
                  {Array.from(pitches, scorePitchLabel).join(", ")}
                </span>
              );
            }),
          )}
          {(["preserve", "first", "last", "inherit"] as const).map((r) => (
            <button
              key={r}
              disabled={pending.error.locked && r !== "preserve"}
              onClick={() => pending.run(r)}
            >
              {copy(r)}
            </button>
          ))}
          <button onClick={() => request(undefined)}>{copy("cancel")}</button>
        </div>
      )}
      <div className="harmony-bar">
        {current && (
          <b style={{ color: color(ids.indexOf(primary)) }}>
            {scorePitchLabel(current.pitch + delta)}
            {current.soundingPitch !== undefined && " → " + scorePitchLabel(current.soundingPitch)} ·{" "}
            {current.locked
              ? copy("lockedState")
              : copy(current.manual ? "changedPitch" : member ? "inherited" : "generated")}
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
        <button
          disabled={!ready || cursor === undefined || picked.length !== 1}
          onClick={() => edge(cursor!)}
        >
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
          {copy(member ? "inheritPitch" : "clearPitch")}
        </button>
        <button
          disabled={!part.length || plan?.provisional || mismatch || short}
          onClick={() => {
            if (
              window.confirm(
                copy(member ? "freezeSinger" : "freezePart") +
                  " · " +
                  new Set(part.map((s) => s.noteId)).size +
                  "?",
              )
            )
              apply(member ? "freeze" : "lock", part);
          }}
        >
          {copy(member ? "freezeSinger" : "freezePart")}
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
          {copy(member ? "resetSinger" : "clearPart")}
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
                const sequence = rows.flatMap((group, i) => [
                  ...(i ? [{ partId: ids[i], id: undefined }] : []),
                  ...group,
                ]);
                const next =
                  sequence[
                    (sequence.findIndex((m) => m.partId === primary && m.id === member) + 1) % sequence.length
                  ];
                choose(next.partId, next.id);
                const source = spans.filter((s) => s.partId === next.partId);
                const same = (next.id ? memberLine(next, source) : source).find(
                  (s) =>
                    current && s.noteId === current.noteId && s.from <= current.from && s.to > current.from,
                );
                if (same) select([spanKey(same)]);
              } else return;
              e.preventDefault();
            }}
          >
            {visible
              .sort((a, b) => Number(activeSpan(a)) - Number(activeSpan(b)))
              .map((s) => {
                const i = ids.indexOf(s.partId),
                  key = spanKey(s),
                  chosen = selected.has(key),
                  active = activeSpan(s);
                const pitch = s.pitch + (chosen ? delta : 0);
                const x = 64 + (s.from * zoom) / beat,
                  w = Math.max(2, ((s.to - s.from) * zoom) / beat - 1),
                  y = (127 - pitch) * row + 29;
                const title = [
                  name(i),
                  s.memberId ? copy("individual") + " " + (live[i].memberIds!.indexOf(s.memberId) + 1) : "",
                  scorePitchLabel(pitch),
                  copy(
                    s.locked
                      ? "lockedState"
                      : s.manual
                        ? "changedPitch"
                        : s.memberId
                          ? "inherited"
                          : "generated",
                  ),
                  warnings(s),
                ]
                  .filter(Boolean)
                  .join(" · ");
                return (
                  <g
                    key={key}
                    data-harmony={s.partId}
                    data-member={s.memberId}
                    data-segment={key}
                    role="button"
                    tabIndex={active ? 0 : -1}
                    aria-label={title}
                    opacity={active ? (s.memberId && !s.manual ? 0.82 : 1) : member ? 0.34 : 0.55}
                    pointerEvents={member && !active ? "none" : undefined}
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
                      fillOpacity={s.memberId && !s.manual ? 0.78 : 1}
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
                        {w > 44 && (s.locked ? " ◆" : s.ownTiming ? " ∕" : s.manual ? " •" : "")}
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
  const stored = pad.vocals!.harmonyEdits;
  const expressions = pad.vocals!.expressionOverrides;
  const original = stored?.edits ?? [];
  const old = Array.from(new Set([...original, ...expressions?.layers ?? []].map((e) => e.target.partId)));
  const targets = h.parts.map(partKey);
  const [members, mapMembers] = useState(new Map<string, string>());
  const sources = new Map<string, string>();
  for (const { target } of original)
    if (target.kind === "member") sources.set(target.memberId, target.partId);
  const destinations = (part: string) => h.parts.find((p) => p.partId === mapping.get(part))?.memberIds ?? [];
  const options = (source: string) =>
    original.some((e) => e.target.kind === "part" && e.target.partId === source)
      ? targets.slice(1)
      : targets;
  const valid =
    Array.from(sources).every(([m, p]) => destinations(p).includes(members.get(m) ?? "")) &&
    new Set(members.values()).size === sources.size &&
    old.every((id) => options(id).includes(mapping.get(id) ?? "")) &&
    new Set(old.map((id) => mapping.get(id))).size === old.length;
  function adopt() {
    if (!valid) return;
    const edits = structuredClone(original);
    for (const {target} of edits) {
      target.partId = mapping.get(target.partId)!;
      if (target.kind === "member") target.memberId = members.get(target.memberId)!;
    }
    const lyrics = { ...pad.vocals! };
    if (stored) lyrics.harmonyEdits = packEdits(lineup, edits);
    if (expressions) lyrics.expressionOverrides = { ...expressions, lineupId: lineup,
      layers: expressions.layers.map(l => ({ ...l, target:{...l.target, partId:mapping.get(l.target.partId)!} })) };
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
            {options(source).map((id) => (
              <option key={id} value={id}>
                {h.parts[targets.indexOf(id)].label ??
                  (id === targets[0] ? copy("melody") : copy("part") + " " + (targets.indexOf(id) + 1))}
              </option>
            ))}
          </select>
        </label>
      ))}
      {Array.from(sources).map(([m, p]) => (
        <label key={m}>
          {m} →{" "}
          <select
            value={members.get(m) ?? ""}
            onChange={(e) => mapMembers(new Map(members).set(m, e.target.value))}
          >
            <option value="">—</option>
            {destinations(p).map((id, i) => (
              <option key={id} value={id}>
                {copy("individual")} {i + 1}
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
