import "./vocals.css";
import { affectedPatterns } from "./lineupScope";
import { HarmonyControls } from "./SingerHarmony";
import { LoaderCircle } from "lucide-react";
import { createPortal } from "react-dom";
import { useSingerWait } from "../../lib/singerWait";
import { lineup, neuralPasses, singerLayout, sizeChange, voicePin } from "../../lib/singerChoir";
import type { SingerConfig } from "../../lib/singer";
import { useEffect, useState } from "react";
import { singerAuthoring, singerRequest, type Profile } from "../../api/singer";
import type { GuiLanguage, SequencerInstrumentBinding } from "../../types";
import { useAppStore } from "../../store/useAppStore";
import { vocalCopy, type VocalCopy } from "./vocalCopy";

export function useVoices(enabled: boolean) {
  const [attempt, retry] = useState(0);
  const [voices, setVoices] = useState<Profile[]>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    singerRequest<{ voices: Profile[] }>("voices", undefined, controller.signal)
      .then((r) => {
        if (!controller.signal.aborted) setVoices(r.voices);
      })
      .catch(() => {
        if (!controller.signal.aborted) setVoices([]);
      });
    return () => controller.abort();
  }, [enabled, attempt]);
  return { voices, refresh: () => retry((n) => n + 1) };
}

export function VoiceMissing({ copy, refresh }: { copy: VocalCopy; refresh: () => void }) {
  return (
    <div className="text-xs text-amber-200">
      {copy("offline")}{" "}
      <button type="button" className="underline" onClick={refresh}>
        {copy("retry")}
      </button>
      <details>
        <summary className="cursor-pointer">{copy("install")}</summary>
        <p>{copy("paired")}</p>
        <code className="block break-words">
          docker compose run --rm singer-install
          <br />
          docker compose restart singer
        </code>
        <a
          className="underline"
          href="https://chiaki.ch/en/character/chiaki#chiaki-terms"
          target="_blank"
          rel="noreferrer"
        >
          Vocal: CHiAKi (DiffSinger) v1.8.1
        </a>
      </details>
    </div>
  );
}

export function SingerRack({
  binding,
  language,
  running,
}: {
  binding: SequencerInstrumentBinding;
  language: GuiLanguage;
  running: boolean;
}) {
  const { voices, refresh } = useVoices(singerAuthoring());

  const copy = vocalCopy(language);
  const config = binding.singer;
  const pins = config?.voices ?? [];
  const voicesInUse = new Set(pins.map((p) => p.digest));
  const missing = singerLayout(config).active.some((p) => !voices?.some((v) => v.digest === p.digest));
  const available = voices?.find((v) => !voicesInUse.has(v.digest));
  const [draft, setDraft] = useState<number>();
  const count = config?.count ?? 1;
  const target = draft ?? count;
  const [undo,setUndo]=useState<{before:SingerConfig;after:SingerConfig}>();
  const minimum = 1;
  const base: SingerConfig = config ?? { version: 1, voices: voices?.[0] ? [voicePin(voices[0])] : [] };
  const projected = sizeChange(base, Number.isInteger(target) && target <= 32 ? target : count,binding.id);
  function save(singer?: SingerConfig) {
    const state = useAppStore.getState();
    if (running || state.activeSessionState === "running") return;
    if(config && !config.harmony && singer && affectedPatterns(binding.id,"part-0").length){
      const previous=lineup(config,binding.id);
      const next=lineup(singer,binding.id);
      if(previous.parts[0].memberIds!.length>next.parts[0].memberIds!.length)
        next.parts[0].memberIds=previous.parts[0].memberIds;
      singer={...singer,harmony:next};
    }
    if(config&&singer)setUndo({before:config,after:singer});
    useAppStore.setState({
      sequencerInstruments: state.sequencerInstruments.map((b) => (b.id === binding.id ? { ...b, singer } : b)),
    });
  }
  function changeVoice(index: number, replacement?: typeof pins[number]) {
    const voices = pins.slice();
    if (replacement) voices[index] = replacement;
    else voices.splice(index, 1);
    const old = pins[index]?.digest;
    const harmony = base.harmony;
    if (!old || !harmony || !harmony.parts.some(p => p.voiceDigest === old)) return save({ ...base, voices });
    if (!window.confirm(copy(replacement ? "replaceBank" : "unassign"))) return;
    const parts = harmony.parts.map(part => {
      if (part.voiceDigest !== old) return part;
      const updated = { ...part };
      if (replacement) updated.voiceDigest = replacement.digest;
      else delete updated.voiceDigest;
      return updated;
    });
    save({ ...base, voices, harmony: { ...harmony, parts } });
  }
  function commit(n: number) {
    setDraft(undefined);
    if (n !== count && Number.isInteger(n) && n >= minimum && n <= 32 && base.voices.length) save(sizeChange(base, n,binding.id));
  }
  if (!singerAuthoring()) return <p className="text-xs">{copy("reader")}</p>;
  return (
    <section className="singer-rack my-2 min-w-0 w-full max-w-md flex-[1_1_18rem] space-y-1 rounded-md border border-slate-600 bg-slate-950/50 p-2 text-xs text-slate-200">
      <fieldset disabled={running} className="min-w-0 space-y-2">
        {(pins.length ? pins : [undefined]).map((p, i) => (
          <div key={i} className="flex min-w-0 items-center gap-1">
            <label className="min-w-0 flex-1">
              {count === 1 && !i && !config?.harmony ? copy("voice") : copy("roster") + " " + (i + 1)}
              <select
                className="mt-1 block w-full min-w-0 rounded border border-slate-600 bg-slate-950 p-1"
                value={p?.digest ?? ""}
                onChange={(e) => {
                  const v = voices?.find((v) => v.digest === e.target.value);
                  if (!v) return save();
                  changeVoice(i, voicePin(v));
                }}
              >
                {pins.length <= 1 && count === 1 && !config?.harmony && (
                  <option value="">
                    {copy("auto")} {voices?.[0]?.bankId}
                  </option>
                )}
                {p && !voices?.some((v) => v.digest === p.digest) && (
                  <option value={p.digest}>
                    {p.bankId} {p.version} · {p.digest.slice(0, 8)}
                  </option>
                )}
                {voices?.map((v) => (
                  <option
                    key={v.digest}
                    value={v.digest}
                    disabled={p?.digest !== v.digest && voicesInUse.has(v.digest)}
                  >
                    {v.bankId} {v.version} · {Object.keys(v.languages).join(" / ").toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
            {i > 0 && (
              <button
                aria-label={copy("up")}
                onClick={() => {
                  const next = [...pins];
                  [next[i - 1], next[i]] = [next[i], next[i - 1]];
                  save({ ...base, voices: next });
                }}
              >
                ↑
              </button>
            )}
            {pins.length > 1 && (
              <button
                aria-label={copy("remove")}
                onClick={() => changeVoice(i)}
              >
                ×
              </button>
            )}
          </div>
        ))}
        {available && pins.length > 0 && pins.length < 4 && (
          <button onClick={() => save({ ...base, voices: [...pins, voicePin(available)] })}>+ {copy("add")}</button>
        )}
        <label className="block">
          {copy("count")}
          <input
            aria-label={copy("count")}
            className="mt-1 block w-full accent-teal-400"
            type="range"
            min={minimum}
            max={32}
            value={Number.isFinite(target) ? target : count}
            disabled={!base.voices.length}
            onChange={(e) => setDraft(e.currentTarget.valueAsNumber)}
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerUp={(e) => commit(e.currentTarget.valueAsNumber)}
            onPointerCancel={() => setDraft(undefined)}
            onKeyUp={(e) => commit(e.currentTarget.valueAsNumber)}
            onBlur={(e) => commit(e.currentTarget.valueAsNumber)}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="number"
            min={minimum}
            max={32}
            step={1}
            aria-label={copy("count")}
            className="w-14 rounded bg-slate-800 px-1 py-1"
            value={Number.isNaN(target) ? "" : target}
            disabled={!base.voices.length}
            onChange={(e) => setDraft(e.currentTarget.valueAsNumber)}
            onBlur={(e) => commit(e.currentTarget.valueAsNumber)}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setDraft(undefined);
            }}
          />
          {count > 1 && (
            <select
              aria-label={copy("mode")}
              className="max-w-full rounded border border-slate-600 bg-slate-950 p-1"
              value={config?.mode ?? "hybrid"}
              onChange={(e) => save({ ...base, mode: e.target.value as SingerConfig["mode"] })}
            >
              {(["hybrid", "doubled", "independent"] as const).map((m) => (
                <option key={m} value={m}>
                  {copy(m)}
                </option>
              ))}
            </select>
          )}
        </div>
        {undo&&undo.after===config&&<button type="button" onClick={()=>{save(undo.before);setUndo(undefined)}}>↶ {copy("undoRack")}</button>}
        <HarmonyControls owner={binding.id} key={binding.id} config={base} count={projected.count!} copy={copy} save={save} />
        {Number.isInteger(target) && target >= minimum && target <= 32 && (
          <p className="text-teal-300" aria-live="polite">
            {copy("takes")} · {neuralPasses(projected)} <small>({copy("baseline")})</small>
          </p>
        )}
        {count > 1 && (
          <details>
            <summary>{copy("spread")}</summary>
            {(
              [
                ["timingSpreadMs", 40, 12],
                ["pitchSpreadCents", 25, 6],
                ["levelSpreadDb", 3, 1],
              ] as const
            ).map(([key, max, initial]) => (
              <label key={key} className="my-2 block">
                {copy(key)} · {base[key] ?? initial}
                <input
                  type="range"
                  className="block w-full accent-teal-400"
                  min={0}
                  max={max}
                  step={key === "levelSpreadDb" ? 0.1 : 1}
                  value={base[key] ?? initial}
                  onChange={(e) => save({ ...base, [key]: e.currentTarget.valueAsNumber })}
                />
              </label>
            ))}
            <button
              className="rounded bg-slate-700 px-2 py-1"
              onClick={() => save({ ...base, seed: ((base.seed ?? 0) + 1) % 2147483648 })}
            >
              {copy("shuffle")} · {base.seed ?? 0}
            </button>
          </details>
        )}
      </fieldset>
      <p className="text-slate-400">{copy("rehearse")}</p>
      {running && <p>{copy("stop")}</p>}
      {voices && (missing || !voices.length) && <VoiceMissing copy={copy} refresh={refresh} />}
    </section>
  );
}

export function SingerWait({ language }: { language: GuiLanguage }) {
  const session = useAppStore((s) => s.activeSessionId);
  const job = useSingerWait((s) => s.current);
  if (!job || job.session !== session) return null;
  const copy = vocalCopy(language);
  const label = copy("rendering");
  return createPortal(
    <div
      role="status"
      className="pointer-events-none fixed left-1/2 top-1/2 z-[1300] w-[min(23rem,92vw)] -translate-x-1/2 -translate-y-1/2 rounded-xl border border-teal-400/50 bg-slate-900 p-4 text-sm text-slate-100 shadow-2xl shadow-black/70"
    >
      <div className="flex items-center gap-2 font-semibold">
        <LoaderCircle aria-hidden="true" size={18} className="shrink-0 text-teal-300 motion-safe:animate-spin" />
        {label}
        {job.total > 0 && <span className="ml-auto tabular-nums text-teal-200">{job.done} / {job.total}</span>}
      </div>
      <progress
        className="singer-progress my-3 block h-2 w-full overflow-hidden rounded-full accent-teal-400"
        aria-label={label}
        max={job.total > 0 ? job.total : undefined}
        value={job.total > 0 ? job.done : undefined}
      />
      <p className="text-slate-300">{copy("autoPlay")}</p>
    </div>,
    document.body,
  );
}
