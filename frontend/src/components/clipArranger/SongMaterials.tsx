import { HelpIconButton } from "../HelpIconButton";
import type { HelpDocId } from "../../types";
import { useMaterialAudition } from "../../hooks/useMaterialAudition";
import { confirmDelete } from "../../lib/confirmDelete";
import { Play, Square, LoaderCircle, Volume2 } from "lucide-react";
import { useEffect, useRef, useState, useMemo } from "react";
import { createPortal } from "react-dom";
import { api, request } from "../../api/client";
import { useAppStore } from "../../store/useAppStore";
import type { AppStore } from "../../store/appStoreTypes";
import { buildSequencerConfigSnapshot, parseEmbeddedPerformancePatchDefinition } from "../../store/appStoreModel";
import { toPatchListItem } from "../../lib/patchCatalog";
import { MASTER } from "../../lib/audioRouting";
import { audioCopy } from "../../lib/audioCopy";
import { arrangementForCopy, saveArrangementEdits } from "../../store/arrangementEdits";
import { useArrangementEdits, sameArrangement } from "../../lib/clipArranger/editSession";
import { captureClips } from "../../lib/clipArranger/clipboard";
import { copyClipRange } from "../../lib/clipArranger/operations";
import { sourceKeys } from "../../lib/clipArranger/migration";
import { QUARTER_TICKS as Q, type ClipArrangement } from "../../lib/clipArranger/model";
import {
  candidates,
  collect,
  mixerInputs,
  receiverInputs,
  plan,
  type Choices,
  type Material,
  type Matches,
  type Summary,
  type Content,
} from "../../lib/songMaterials/material";
import type { GuiLanguage } from "../../types";
import { materialCopy } from "./materialCopy";
import { clipButton } from "./buttonStyles";
import "./songMaterials.css";

function timeLabel(seconds: number) {
  return Math.floor(seconds / 60) + ":" + String(Math.floor(seconds % 60)).padStart(2, "0");
}

export const mime = "application/x-orchestron-material";
const path = "/song-materials";
const post = (value: unknown) => ({ method: "POST", body: JSON.stringify(value) });
const resolve = (m: Material, register: string[] = []) =>
  request<Matches>(path + "/" + m.id + "/resolve", post({ revision: m.revision, register }));
type Capture = { state: AppStore; model: ClipArrangement; content: Content; start: number; checkpoint?: string };
export function freezeCapture(
  state: AppStore,
  model: ClipArrangement,
  content: Content,
  start?: number,
  checkpoint?: string,
): Capture {
  const ids = new Set(content.lanes.flatMap((l) => l.clips.map((c) => c.id)));
  const origin =
    start ?? Math.min(...model.lanes.flatMap((l) => l.clips.filter((c) => ids.has(c.id)).map((c) => c.start)));
  return { state, model, content, start: origin, checkpoint };
}
type Review = { item: Material; matches: Matches; at: number; basis: AppStore };
export type LibraryAction = { capture?: Capture; drop?: { id: string; at: number; lane?: string } };
const defaults: Choices = { sound: "original", mode: "place", tracks: {}, owners: {} };
function check(state: AppStore) {
  const model = state.sequencer.clipArrangement;
  if (state.activeSessionState === "running" || !model || !sameArrangement(model, arrangementForCopy()))
    throw Error(materialCopy[state.guiLanguage].stop);
}
function stable(a: AppStore, b: AppStore) {
  return (
    a.performanceWorkspaceGeneration === b.performanceWorkspaceGeneration &&
    a.sequencer === b.sequencer &&
    a.sequencerInstruments === b.sequencerInstruments &&
    a.audioGraph === b.audioGraph &&
    a.mixer === b.mixer &&
    a.patches === b.patches
  );
}
function controlInfo(state: AppStore, binding: AppStore["sequencerInstruments"][number]) {
  return receiverInputs(binding, state.patches.find((patch) => patch.id === binding.patchId), state);
}
function related(c: Capture, dry: boolean) {
  const { state, model, content, start } = c;
  const racks = collect(state, model, content, false, dry).racks.flatMap((r) => r.bindings.map((b) => b.binding));
  const inputs = racks.flatMap((binding) => controlInfo(state, binding));
  for (const { owner, pair } of mixerInputs(state)) {
    if (racks.some(b => b.id === owner)) inputs.push(pair);
  }
  return state.sequencer.controllerSequencers
    .filter(
      (t) =>
        !content.lanes.some((l) => l.id === t.id) &&
        model.lanes.some(
          (l) =>
            l.id === t.id &&
            l.cycleTicks === null &&
            l.clips.some((w) => w.start < start + content.length && w.start + w.length > start),
        ),
    )
    .map((t) => ({
      id: t.id,
      label: t.name + " · " + (t.automationTarget ? "FX" : t.targetChannels.join(",") + "/CC" + t.controllerNumber),
      match: t.automationTarget
        ? racks.some((b) => b.id === t.automationTarget?.instrumentId)
        : t.targetChannels.some((n) => inputs.includes(n + "/" + t.controllerNumber)),
    }))
    .sort((a, b) => Number(b.match) - Number(a.match));
}

export function SongMaterials({
  onHelpRequest,
  language,
  position,
  action,
  clear,
  selected,
  drag,
}: {
  onHelpRequest?: (id: HelpDocId) => void;
  language: GuiLanguage;
  position: number;
  drag?: (item?: Summary) => void;
  action?: LibraryAction;
  clear: () => void;
  selected?: (ids: string[]) => void;
}) {
  const t = materialCopy[language],
    dialog = useRef<HTMLDialogElement>(null);
  const [open, show] = useState(false),
    [rows, list] = useState<Summary[]>([]),
    [q, search] = useState(""),
    [revision, reload] = useState(0);
  const [review, setReview] = useState<Review>(),
    [choices, choose] = useState<Choices>(defaults),
    [edit, setEdit] = useState<Summary>();
  const [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [extra, include] = useState<string[]>([]),
    [patterns, only] = useState(false);
  const [dry, setDry] = useState(false),
    [offset, setOffset] = useState(0);
  const trigger = useRef<HTMLElement | null>(null),
    toggle = useRef<HTMLButtonElement>(null),
    pending = useRef(false);
  const [registered, notice] = useState(false);
  const limit = 40;
  const op = useRef(""),
    capture = action?.capture;
  const modal = !!(capture || review || edit);
  const audition = useMaterialAudition(open && !modal, t.playFailed);
  function close() {
    dialog.current?.close();
    const target = trigger.current;
    trigger.current = null;
    requestAnimationFrame(() => {
      (target?.isConnected ? target : toggle.current)?.focus();
    });
    notice(false);
    setReview(undefined);
    setEdit(undefined);
    clear();
    fail("");
    include([]);
    only(false);
    setDry(false);
  }
  useEffect(() => {
    if (modal) dialog.current?.showModal();
  }, [modal]);
  useEffect(() => {
    if (capture) op.current = crypto.randomUUID();
  }, [capture]);
  useEffect(() => {
    if (!open) return;
    let active = true;
    request<Summary[]>(path + "?q=" + encodeURIComponent(q) + "&limit=" + limit + "&offset=" + offset)
      .then((r) => {
        if (active) list(r);
      })
      .catch((e) => {
        if (active) fail(String(e));
      });
    return () => {
      active = false;
    };
  }, [open, q, revision, offset]);
  async function run(fn: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    wait(true);
    fail("");
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : String(e));
    } finally {
      pending.current = false;
      wait(false);
    }
  }
  function inspect(id: string, at: number, lane?: string) {
    audition.stop();
    trigger.current = document.activeElement as HTMLElement;
    show(true);
    void run(async () => {
      const initial = useAppStore.getState();
      if (initial.activeSessionState === "running") {
        if (!confirm(t.stopReview)) return;
        await initial.stopSession();
        if (useAppStore.getState().activeSessionState === "error") throw Error(t.stop);
      }
      const latest = useAppStore.getState();
      if (initial.performanceWorkspaceGeneration !== latest.performanceWorkspaceGeneration) throw Error(t.changed);
      if (
        latest.sequencer.clipArrangement &&
        !sameArrangement(latest.sequencer.clipArrangement, arrangementForCopy())
      ) {
        if (!confirm(t.draftReview)) return;
        saveArrangementEdits();
      }
      const basis = useAppStore.getState();
      check(basis);
      const item = await request<Material>(path + "/" + id);
      const matches = await resolve(item);
      const dest = basis.sequencer.clipArrangement!.lanes.find((l) => l.id === lane);
      const src = item.devices.find(({ lane }) => {
        if (!dest || lane.source !== dest.source) return false;
        if (item.patterns) return true;
        const rack = item.racks.find((r) => r.ownerId === lane.instrumentId);
        return rack && candidates(basis, rack, matches, false).some((b) => b.id === dest.instrumentId);
      });
      choose({
        ...defaults,
        sound: item.patterns ? "patterns" : "original",
        tracks: src && dest ? { [src.lane.id]: dest.id } : {},
        owners: src?.lane.instrumentId && dest?.instrumentId ? { [src.lane.instrumentId]: dest.instrumentId } : {},
      });
      setReview({ item, matches, at, basis });
    });
  }
  useEffect(() => {
    if (action?.drop) {
      const { id, at, lane } = action.drop;
      inspect(id, at, lane);
      clear();
    }
  }, [action?.drop]);
  const message = error && (
    <div role="alert" className="text-rose-300">
      {error}
    </div>
  );
  const c = capture;
  const { fragment, problem, proposal, suggestions } = useMemo(() => {
    let fragment: ReturnType<typeof collect> | undefined,
      problem = "",
      proposal: ReturnType<typeof plan> | undefined;
    let suggestions: ReturnType<typeof related> = [];
    try {
      if (c) {
        const content = structuredClone(c.content);
        if (extra.length)
          content.lanes.push(
            ...captureClips(c.model, c.state.sequencer, copyClipRange(c.model, extra, c.start, content.length)).lanes,
          );
        fragment = collect(c.state, c.model, content, patterns, dry);
        if (!patterns) suggestions = related(c, dry);
      }
      if (review) proposal = plan(review.basis, review.item, review.matches, review.at, choices);
    } catch (e) {
      problem = String(e);
    }
    return { fragment, problem, proposal, suggestions };
  }, [c, extra, patterns, dry, review, choices]);
  const patchLabel = (state: AppStore, id: string) => state.patches.find((p) => p.id === id)?.name ?? id;
  const submit = async () => {
    if (!review || !proposal) return;
    const { item, basis, at } = review;
    check(useAppStore.getState());
    if (!stable(basis, useAppStore.getState())) throw Error(t.changed);
    const matches = await resolve(item, proposal.required);
    if (proposal.required.length) notice(true);
    const patches = proposal.required.length ? await api.listPatches() : basis.patches;
    for (const [key, values] of Object.entries(review.matches))
      if (values.length && JSON.stringify(values) !== JSON.stringify(matches[key])) throw Error(t.changed);
    const { update } = plan({ ...basis, patches }, item, matches, at, choices);
    const config = buildSequencerConfigSnapshot(
      update.sequencer,
      update.sequencerInstruments,
      update.audioGraph,
      update.mixer,
      basis.arrangerHistory,
      update.routingLayout,
      basis.engineConfig,
    );
    await request("/performances/validate", post({ config }));
    const current = useAppStore.getState();
    check(current);
    if (!stable(basis, current)) throw Error(t.changed);
    if (JSON.stringify(await resolve(item)) !== JSON.stringify(matches)) throw Error(t.changed);
    if (!stable(basis, useAppStore.getState())) throw Error(t.changed);
    check(useAppStore.getState());
    const old = new Set(basis.sequencer.clipArrangement!.lanes.flatMap((l) => l.clips.map((w) => w.id)));
    useArrangementEdits.setState({ session: null });
    useAppStore.setState({ ...update, patches });
    selected?.(
      update.sequencer.clipArrangement.lanes.flatMap((l) =>
        l.clips.filter((w) => !old.has(w.id) && w.start >= at && w.start < at + item.length).map((w) => w.id),
      ),
    );
    close();
  };
  return (
    <>
      <button
        ref={toggle}
        type="button"
        className={clipButton}
        aria-expanded={open}
        title={t.help}
        onClick={() => show(!open)}
      >
        {t.title}
      </button>
      {open && (
        <aside className="sm-library">
          <header>
            <strong>{t.title}</strong>
            {onHelpRequest && <HelpIconButton guiLanguage={language} topic={t.title}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-slate-500 text-xs font-bold hover:border-accent"
              onClick={() => onHelpRequest("sequencer_song_materials")} />}
            <input
              type="search"
              aria-label={t.search}
              placeholder={t.search}
              value={q}
              onChange={(e) => {
                setOffset(0);
                audition.stop();
                search(e.target.value);
              }}
            />
            <button onClick={() => show(false)}>{t.close}</button>
          </header>
          <div className="sm-listen">
            <select
              aria-label={t.originalTempo + " / " + t.songTempo}
              value={audition.songTempo ? "song" : "original"}
              onChange={(e) => audition.changeOptions(rows, audition.loop, e.target.value === "song")}
            >
              <option value="original">{t.originalTempo}</option>
              <option value="song">{t.songTempo}</option>
            </select>
            <label>
              <input
                type="checkbox"
                checked={audition.loop}
                onChange={(e) => audition.changeOptions(rows, e.target.checked, audition.songTempo)}
              />
              {t.loop}
            </label>
            <Volume2 size={15} aria-hidden="true" />
            <input
              type="range"
              aria-label={t.volume}
              title={t.volume}
              min="0"
              max="100"
              value={Math.round(audition.volume * 100)}
              onChange={(e) => audition.changeVolume(Number(e.target.value) / 100)}
            />
          </div>
          {audition.error && <p role="alert">{audition.error}</p>}
          <p>{rows.length ? t.help : t.empty}</p>
          {!modal && message}
          {rows.map((r) => {
            const playing = audition.active?.id === r.id ? audition.active : undefined;
            const duration = playing ? (60 * r.length) / Q / playing.bpm : 0;
            const silent = !r.sounds.length || r.playable === false;
            const label = (playing ? t.halt : t.play) + " · " + r.name;
            return (
              <article
                draggable
                key={r.id}
                onDragEnd={(e) => {
                  drag?.();
                  e.currentTarget.closest("aside")?.removeAttribute("data-dragging");
                }}
                onDragStart={(e) => {
                  drag?.(r);
                  e.currentTarget.closest("aside")?.setAttribute("data-dragging", "");
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData(mime, r.id);
                }}
              >
                <div className="sm-track">
                  <button
                    type="button"
                    className="sm-play"
                    aria-label={label}
                    aria-pressed={!!playing}
                    title={silent ? t.silent : label}
                    disabled={silent}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => (playing ? audition.stop() : audition.play(r))}
                  >
                    {playing?.loading ? (
                      <LoaderCircle className="animate-spin" size={15} />
                    ) : playing ? (
                      <Square size={13} fill="currentColor" />
                    ) : (
                      <Play size={15} fill="currentColor" />
                    )}
                  </button>
                  <strong>{r.name}</strong>
                  {playing && (
                    <small>
                      {playing.loading
                        ? t.loading
                        : timeLabel(playing.position * duration) +
                          " / " +
                          timeLabel(duration) +
                          " · " +
                          playing.bpm +
                          " BPM"}
                    </small>
                  )}
                </div>
                <small>
                  {r.source} · {r.bpm} BPM · {r.length / Q} ♩ · {r.tracks} ≡
                </small>
                {(r.preview ?? (playing ? [[[0, r.length]]] : [])).map((lane, i) => (
                  <div aria-hidden="true" key={i} className="sm-preview">
                    {lane.map(([start, length], j) => (
                      <span
                        key={j}
                        style={{ left: (100 * start) / r.length + "%", width: (100 * length) / r.length + "%" }}
                      />
                    ))}
                    {playing && <i style={{ left: 100 * playing.position + "%" }} />}
                  </div>
                ))}
                <small>
                  {r.sounds.join(" · ")} {r.tags.map((x) => "#" + x).join(" ")}
                </small>
                <div>
                  <button disabled={busy} onClick={() => inspect(r.id, Math.round(position))}>
                    {t.apply}
                  </button>{" "}
                  <button
                    onClick={(e) => {
                      trigger.current = e.currentTarget;
                      setEdit(r);
                    }}
                  >
                    {t.edit}
                  </button>
                </div>
              </article>
            );
          })}
          {offset > 0 && (
            <button
              onClick={() => {
                audition.stop();
                setOffset(offset - limit);
              }}
            >
              {t.previous}
            </button>
          )}
          {rows.length === limit && (
            <button
              onClick={() => {
                audition.stop();
                setOffset(offset + limit);
              }}
            >
              {t.more}
            </button>
          )}
        </aside>
      )}
      {modal &&
        createPortal(
          <dialog
            ref={dialog}
            aria-label={t.title}
            className="sm-dialog"
            onCancel={(e) => {
              e.preventDefault();
              if (!busy) close();
            }}
          >
            <header>
              <strong>{c ? t.add : t.title}</strong>
              <button disabled={busy} onClick={close}>
                {t.close}
              </button>
            </header>
            {(c || edit) && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  const meta = {
                    name: String(form.get("name")).trim(),
                    notes: form.get("notes"),
                    tags: String(form.get("tags"))
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  };
                  void run(async () => {
                    if (edit)
                      await request(path + "/" + edit.id + "?revision=" + edit.revision, {
                        ...post(meta),
                        method: "PATCH",
                      });
                    else if (c && fragment)
                      await request(
                        path,
                        post({ ...fragment, ...meta, operationId: op.current, checkpoint: c.checkpoint }),
                      );
                    reload((n) => n + 1);
                    close();
                    show(true);
                  });
                }}
              >
                <label>
                  {t.name}
                  <input
                    autoFocus
                    name="name"
                    required
                    maxLength={128}
                    defaultValue={edit?.name ?? c?.content.clipGroups?.[0]?.label ?? c?.content.lanes[0].context.name}
                  />
                </label>
                <label>
                  {t.tags}
                  <input name="tags" defaultValue={edit?.tags.join(", ")} />
                </label>
                <label>
                  {t.notes}
                  <textarea name="notes" defaultValue={edit?.notes} />
                </label>
                {c && (
                  <>
                    <label>
                      <input type="checkbox" checked={patterns} onChange={(e) => only(e.target.checked)} />
                      {t.patterns}
                    </label>
                    {!patterns && (
                      <label>
                        <input type="checkbox" checked={!dry} onChange={(e) => setDry(!e.target.checked)} />
                        {t.inserts}
                      </label>
                    )}
                    <p>
                      {c.state.performanceName} · {c.state.sequencer.timing.tempoBPM} BPM · {fragment?.meter.join("/")}{" "}
                      · {c.content.length / Q} ♩
                    </p>
                    {fragment?.content.lanes.map((l) => (
                      <div key={l.id}>
                        {l.context.name} · {l.clips.length} ▰
                      </div>
                    ))}
                    {fragment?.racks.map((r) => (
                      <small key={r.ownerId}>
                        {r.bindings.map((b) => patchLabel(c.state, b.binding.patchId)).join(" → ")}
                      </small>
                    ))}
                    {!!suggestions.length && (
                      <fieldset>
                        <legend>{t.related}</legend>
                        {suggestions.map((s) => (
                          <label key={s.id}>
                            <input
                              type="checkbox"
                              checked={extra.includes(s.id)}
                              onChange={(e) =>
                                include(e.target.checked ? [...extra, s.id] : extra.filter((id) => id !== s.id))
                              }
                            />
                            {s.match ? "★ " : ""}
                            {s.label}
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {!!fragment?.warnings.length && (
                      <p>
                        {t.omitted} · {fragment.warnings.join(", ")}
                      </p>
                    )}
                    {fragment?.devices.some((d) => d.lane.source === "controller") && <p>{t.boundary}</p>}
                  </>
                )}
                <footer>
                  {edit && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        confirmDelete(t.remove, edit.name, () => {
                          void run(async () => {
                            await request(path + "/" + edit.id + "?revision=" + edit.revision, { method: "DELETE" });
                            reload((n) => n + 1);
                            close();
                          });
                        })
                      }
                    >
                      {t.remove}
                    </button>
                  )}
                  <button className="primary" disabled={busy || !!problem}>
                    {t.save}
                  </button>
                </footer>
              </form>
            )}
            {review && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(submit);
                }}
              >
                <ReviewPanel {...{ review, proposal, choices, choose, language }} />
                <footer>
                  <button className="primary" disabled={busy || !proposal}>
                    {t.confirm}
                  </button>
                </footer>
              </form>
            )}
            {problem && (
              <p role="alert">
                {/overlap|occupied/i.test(problem) ? t.collision : t.incompatible}{" "}
                {language === "english" ? problem : ""}
              </p>
            )}
            {registered && error && <p>{t.registered}</p>}
            {message}
          </dialog>,
          document.body,
        )}
    </>
  );
}
export function ReviewPanel({
  review,
  proposal,
  choices,
  choose,
  language,
}: {
  review: Review;
  proposal?: ReturnType<typeof plan>;
  choices: Choices;
  choose: (c: Choices) => void;
  language: GuiLanguage;
}) {
  const { item: m, basis: s, at } = review,
    t = materialCopy[language];
  const receivers = s.sequencerInstruments.map((binding) => ({
    binding,
    inputs: controlInfo(s, binding),
  }));
  const added =
    proposal?.update.sequencerInstruments.filter((b) => !s.sequencerInstruments.some((x) => x.id === b.id)) ?? [];
  const addedIds = new Set(added.map(b => b.id));
  const mix = mixerInputs(proposal?.update ?? s);
  const incoming = added.flatMap((b) => {
    const saved = m.patchDefinitions.find((d) => d.sourcePatchId === b.patchId && !review.matches[b.patchId]?.length);
    const definition = parseEmbeddedPerformancePatchDefinition(saved);
    const inputs = receiverInputs(
      b,
      definition
        ? toPatchListItem({ ...definition, id: b.patchId, created_at: "", updated_at: "" })
        : s.patches.find((p) => p.id === b.patchId),
      s,
    );
    // Stereo sends can have two route IDs for one control on the same strip.
    return [...new Set([...inputs, ...mix.filter(input => input.owner === b.id).map(input => input.pair)])];
  });
  const writeTargets =
    proposal?.update.sequencer.controllerSequencers.filter((d) =>
      Array.from(proposal.tracks.values()).includes(d.id),
    ) ?? [];
  const writers = [...s.sequencer.controllerSequencers, ...s.sequencer.midiControllers.filter((d) => d.enabled)];
  const pairs = (d: (typeof writers)[number]) => d.targetChannels.map((n) => n + "/" + d.controllerNumber);
  const destination = new Set([...receivers.flatMap((r) => r.inputs), ...writers.flatMap(pairs)]);
  for (const { owner, pair } of mix) if (!addedIds.has(owner)) destination.add(pair);
  const controls = new Set([...incoming, ...writeTargets.flatMap(pairs)]);
  const shared = [...controls].filter((p) => destination.has(p) || incoming.filter((i) => i === p).length > 1);
  const reusedAutomation = writeTargets.filter(
    (d) => d.automationTarget && s.sequencerInstruments.some((b) => b.id === d.automationTarget?.instrumentId),
  );
  const label = (b: (typeof added)[number]) =>
    (s.patches.find((p) => p.id === b.patchId)?.name ?? b.patchId) + " · " + (b.midiChannel || "FX");
  const audio = audioCopy(language);
  const mixerLabels = new Set(mix.filter(input => shared.includes(input.pair)).map(input => {
    const binding = (proposal?.update ?? s).sequencerInstruments.find(b => b.id === input.owner);
    const name = input.owner === MASTER ? audio("master") : s.patches.find(p => p.id === binding?.patchId)?.name
      ?? m.patchDefinitions.find(p => p.sourcePatchId === binding?.patchId)?.name ?? input.owner;
    return name + " · " + audio(input.parameter) + " · " + input.pair;
  }));
  return (
    <>
      <h3>
        {m.name} · {at / Q} ♩ · {m.bpm} → {s.sequencer.timing.tempoBPM} BPM
      </h3>
      <div className="flex gap-2">
        <select
          aria-label={t.original}
          value={choices.sound}
          onChange={(e) => choose({ ...defaults, sound: e.target.value as Choices["sound"] })}
        >
          {(m.patterns ? (["patterns"] as const) : (["original", "adapt", "patterns"] as const)).map((k) => (
            <option key={k} value={k}>
              {t[k]}
            </option>
          ))}
        </select>
        <select
          aria-label={t.place}
          value={choices.mode}
          onChange={(e) => choose({ ...choices, mode: e.target.value as Choices["mode"] })}
        >
          {(["place", "insert", "overwrite"] as const).map((k) => (
            <option key={k} value={k}>
              {t[k]}
            </option>
          ))}
        </select>
      </div>
      {choices.sound !== "patterns" &&
        m.racks.map((r) => {
          const owner = r.bindings.find((b) => b.binding.id === r.ownerId)!.binding;
          const target = proposal?.ids.get(r.ownerId);
          const b = s.sequencerInstruments.find((b) => b.id === target);
          return (
            <label key={r.ownerId}>
              {m.patchDefinitions.find((p) => p.sourcePatchId === owner.patchId)?.name} →
              <select
                value={choices.owners[r.ownerId] ?? ""}
                onChange={(e) => {
                  const tracks = { ...choices.tracks };
                  for (const { lane } of m.devices) if (lane.instrumentId === r.ownerId) delete tracks[lane.id];
                  choose({ ...choices, tracks, owners: { ...choices.owners, [r.ownerId]: e.target.value } });
                }}
              >
                <option value="">
                  {t.auto}
                  {target ? " · " + (b ? label(b) : t.new) : ""}
                </option>
                <option value="+">{t.new}</option>
                {(choices.sound === "original" ? candidates(s, r, review.matches, false) : s.sequencerInstruments)
                  .filter((b) => b.midiChannel > 0)
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {label(b)}
                    </option>
                  ))}
              </select>
            </label>
          );
        })}
      {m.content.lanes.map((l) => {
        const lanes = s.sequencer.clipArrangement!.lanes.filter((a) => a.source === l.source);
        const name = (id?: string) => s.sequencer[sourceKeys[l.source]].find((d) => d.id === id)?.name;
        return (
          <label key={l.id}>
            {l.context.name} →{" "}
            <select
              value={choices.tracks[l.id] ?? ""}
              onChange={(e) => choose({ ...choices, tracks: { ...choices.tracks, [l.id]: e.target.value } })}
            >
              <option value="">
                {t.auto} · {name(proposal?.tracks.get(l.id)) ?? (proposal ? t.new : "—")}
              </option>
              {choices.sound !== "patterns" && <option value="+">{t.new}</option>}
              {lanes.map((a) => (
                <option key={a.id} value={a.id}>
                  {name(a.id)}
                </option>
              ))}
            </select>
          </label>
        );
      })}
      {!!added.length && (
        <label>
          <input
            type="checkbox"
            checked={!choices.resetMix}
            onChange={(e) => choose({ ...choices, resetMix: !e.target.checked })}
          />
          {t.mix}
        </label>
      )}
      {added.map((b) => (
        <small key={b.id}>+ {label(b)}</small>
      ))}
      {!!proposal?.required.length && (
        <p>
          {t.register} ·{" "}
          {m.patchDefinitions
            .filter((d) => proposal.required.includes(d.sourcePatchId))
            .map((d) => d.name)
            .join(", ")}
          . {t.retained}
        </p>
      )}
      {!!m.warnings.length && (
        <p>
          {t.omitted} · {m.warnings.join(", ")}
        </p>
      )}
      {!!controls.size && (
        <p>
          MIDI · {[...controls].join(", ")} · {t.boundary}
        </p>
      )}
      {(!!shared.length || !!reusedAutomation.length) && (
        <div key={JSON.stringify(choices)}>
          <small>{reusedAutomation.map((d) => d.name).join(" · ")}</small>
          <p role="alert">
            {t.shared} · {shared.join(", ")}. {t.review}
          </p>
          <small>
            {[
              ...receivers.filter((r) => r.inputs.some((p) => shared.includes(p))).map((r) => label(r.binding)),
              ...mixerLabels,
              ...writers.filter((w) => pairs(w).some((p) => shared.includes(p))).map((w) => w.name),
            ].join(" · ")}
          </small>
          <label>
            <input type="checkbox" required />
            {t.accept}
          </label>
        </div>
      )}
    </>
  );
}
