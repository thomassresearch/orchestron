import { VocalTransfer, type VocalEstimate } from "./VocalTransfer";
import { useEffect, useState, useRef } from "react";
import { renderCapabilities, startRender, type AudioOptions } from "../api/renderJobs";
import { trackAudio } from "../api/audioTasks";
import { finished, useTasks } from "../store/backgroundTasks";
import type { GuiLanguage } from "../types";
import type { PerformanceCsdExportRequestPayload } from "../lib/bundleImportExport";
import type { CsdExportOptions } from "../lib/bundleImportExport";
import { CsdExportOptionsDialog } from "./CsdExportOptionsDialog";
import { ModalFrame } from "./ModalFrame";
import { exportCopy } from "./exportCopy";

const defaults = { format: "wav", sampleRate: "48000", bits: "32", bitrate: "320", normalize: false };
const prefsKey = "orchestron.export";
const button = "rounded-lg border border-slate-600 px-3 py-2 text-sm hover:bg-slate-800 disabled:opacity-40";
const primary = button + " border-cyan-500/60 bg-cyan-500/15 text-cyan-200";
const grid = "grid grid-cols-2 items-center gap-3 text-sm";
const selector = "rounded-lg border border-slate-600 bg-slate-950 p-2 text-slate-100";
const clock = (n: number) => Math.floor(n / 60) + ":" + String(Math.floor(n % 60)).padStart(2, "0");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
function read<T>(storage: Storage, key: string, fallback: T): T {
  try {
    return JSON.parse(storage.getItem(key) ?? "null") ?? fallback;
  } catch {
    return fallback;
  }
}

type Props = {
  open: boolean;
  setOpen: (show: boolean) => void;
  language: GuiLanguage;
  name: string;
  vocals?: VocalEstimate;
  native: (editable?: boolean) => Promise<void>;
  csd: (source: "score" | "midiFile", options: CsdExportOptions, signal?: AbortSignal) => Promise<void>;
  prepare: () => Promise<{ payload: PerformanceCsdExportRequestPayload; filename: string }>;
  duration: () => number;
  controllers: boolean;
};

export function PerformanceExport({
  open,
  setOpen,
  language,
  name,
  native,
  vocals,
  csd,
  prepare,
  duration,
  controllers
}: Props) {
  const t = exportCopy(language);
  const hasVocals = vocals && (vocals.bytes > 0 || vocals.voices.length > 0);
  const [editable, setEditable] = useState(false);
  const cancel = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!open) setEditable(false);
    return () => cancel.current?.abort();
  }, [open]);
  const [prefs, setPrefs] = useState(() =>
    read(localStorage, prefsKey, { tab: "native", audio: defaults })
  );
  const { tab, audio } = prefs;
  const active = useTasks(
    (s) => s.tasks.filter((task) => task.provider.type === "audio" && !finished(task)).length
  );
  const limit = useTasks((s) => s.limit);
  const [formats, setFormats] = useState<string[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => {
    if (busy) return;
    setOpen(false);
    setError("");
  };
  useEffect(() => {
    localStorage.setItem(prefsKey, JSON.stringify({ tab, audio }));
  }, [tab, audio]);
  useEffect(() => {
    if (open && tab === "audio")
      void renderCapabilities()
        .then((c) => {
          setFormats(c.formats);
          useTasks.setState({ limit: c.clientLimit ?? 5 });
        })
        .catch(() => setFormats([]));
  }, [open, tab]);

  async function submit(source: "score" | "midiFile" = "score", options?: CsdExportOptions) {
    setBusy(true);
    setError("");
    try {
      if (tab === "audio") {
        const { payload, filename } = await prepare();
        const next = await startRender(payload, audio, filename);
        trackAudio(next);
        setOpen(false);
      } else {
        if (tab === "native") await native(Boolean(hasVocals && editable));
        else if (hasVocals) {
          cancel.current = new AbortController();
          await csd(source, options ?? {}, cancel.current.signal);
        } else await csd(source, options ?? {});
        setOpen(false);
      }
    } catch (e) {
      if (!cancel.current?.signal.aborted) setError(message(e));
    } finally {
      cancel.current = null;
      setBusy(false);
    }
  }
  const update = (change: Partial<AudioOptions>) => setPrefs({ ...prefs, audio: { ...audio, ...change } });
  if (!open) return null;
  const warning = error && (
    <p role="alert" className="mt-3 break-words text-sm text-rose-300">
      {error}
    </p>
  );
  const mp3 = audio.format === "mp3";
  let seconds = 0;
  if (tab === "audio") {
    try {
      seconds = duration();
    } catch {
      /* Validation is reported on submit. */
    }
  }
  const bytes =
    seconds * (mp3 ? Number(audio.bitrate) * 125 : (Number(audio.sampleRate) * 2 * Number(audio.bits)) / 8);
  return (
    <ModalFrame
      title={t.title}
      ariaLabel={t.title}
      subtitle={name}
      onClose={close}
      closeOnEscape
      maxWidthClassName="max-w-lg"
    >
      <fieldset disabled={busy} className="space-y-5 text-slate-200">
        <div className="flex rounded-lg bg-slate-950 p-1">
          {(["native", "audio", "csd"] as const).map((key) => (
            <button
              key={key}
              aria-pressed={tab === key}
              className={
                "flex-1 rounded-md py-2 text-sm font-semibold " +
                (tab === key ? "bg-cyan-500/20 text-cyan-200" : "text-slate-400 hover:text-white")
              }
              onClick={() => {
                setError("");
                setPrefs({ ...prefs, tab: key });
              }}
            >
              {key === "csd" ? "Csound" : t[key]}
            </button>
          ))}
        </div>
        {tab === "native" && (
          <div className="space-y-3 text-sm">
            <p>{t.backup}</p>
            <p className="font-mono text-cyan-200">.orch.json / .orch.zip</p>
            <p className="text-slate-400">{t.history}</p>
            {hasVocals && <VocalTransfer language={language} estimate={vocals} editable={editable} change={setEditable} />}
          </div>
        )}
        {tab === "csd" && hasVocals && <p className="text-sm text-slate-300">{t.baked}</p>}
        {tab === "csd" && (
          <CsoundOptions hasVocals={Boolean(hasVocals)} language={language} controllers={controllers} submit={submit} close={close} />
        )}
        {tab === "audio" && (
          <div className="space-y-3">
            <label className={grid}>
              {t.format}
              <select
                className={selector}
                value={audio.format}
                onChange={(e) => update({ format: e.target.value, bits: e.target.value === "wav" ? "32" : "24" })}
              >
                {["wav", "aiff", "flac", "mp3"].map((f) => (
                  <option key={f} value={f} disabled={!!formats && !formats.includes(f)}>
                    {f.toUpperCase()}
                  </option>
                ))}
              </select>
            </label>
            <label className={grid}>
              {t.rate}
              <select
                className={selector}
                value={audio.sampleRate}
                onChange={(e) => update({ sampleRate: e.target.value })}
              >
                <option value="48000">48 kHz</option>
                <option value="44100">44.1 kHz</option>
              </select>
            </label>
            <label className={grid}>
              {mp3 ? t.bitrate : t.bits}
              <select
                className={selector}
                value={mp3 ? audio.bitrate : audio.bits}
                onChange={(e) => update(mp3 ? { bitrate: e.target.value } : { bits: e.target.value })}
              >
                {(mp3 ? [128, 192, 256, 320] : audio.format === "wav" ? [16, 24, 32] : [16, 24]).map((n) => (
                  <option key={n} value={n}>
                    {n}
                    {mp3 ? " kbps" : n === 32 ? "-bit float" : "-bit PCM"}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 py-2 text-sm">
              <input
                className="accent-cyan-400"
                type="checkbox"
                checked={audio.normalize}
                onChange={(e) => update({ normalize: e.target.checked })}
              />
              {t.normalize}
            </label>
            <div className="rounded-lg bg-slate-950/60 p-3 text-sm text-slate-400">
              Stereo · ksmps = 1
              {seconds > 0 && (
                <span className="block text-cyan-200">
                  {t.estimate} · {clock(seconds)} · {audio.format === "flac" && "≤ "}
                  {(bytes / 1e6).toFixed(1)} MB
                </span>
              )}
            </div>
            {active >= limit && <p role="status">{t.limit}</p>}
            {formats && !formats.includes(audio.format) && <p role="alert">{t.unavailable}</p>}
          </div>
        )}
        {tab !== "csd" && (
          <div className="flex justify-end gap-2 border-t border-slate-700 pt-4">
            <button className={button} onClick={close}>
              {t.cancel}
            </button>
            <button
              className={primary}
              disabled={tab === "audio" && (active >= limit || !formats?.includes(audio.format))}
              onClick={() => void submit()}
            >
              {busy ? t.preparing : tab === "audio" ? t.render : t.title}
            </button>
          </div>
        )}
      </fieldset>
      {busy && tab === "csd" && hasVocals && (
        <div className="mt-3 flex items-center justify-between text-sm">
          <span role="status">{t.preparing}</span>
          <button className={button} onClick={() => cancel.current?.abort()}>{t.cancel}</button>
        </div>
      )}
      {warning}
    </ModalFrame>
  );
}

function CsoundOptions({ language, controllers, submit, close, hasVocals }: Pick<Props, "language" | "controllers"> & {
  hasVocals: boolean;
  submit: Props["csd"];
  close: () => void;
}) {
  const t = exportCopy(language);
  type SingerFormat = NonNullable<CsdExportOptions["singerAudioFormat"]>;
  const [singerAudioFormat, setSingerAudioFormat] = useState<SingerFormat>("wav");
  const [source, setSource] = useState<"score" | "midiFile">("score");
  return (
    <>
      <label className={grid}>
        {t.source}
        <select
          className={selector}
          value={source}
          onChange={(e) => setSource(e.target.value === "midiFile" ? "midiFile" : "score")}
        >
          <option value="score">SCORE (.csd)</option>
          <option value="midiFile">MIDI (.mid)</option>
        </select>
      </label>
      {hasVocals && <div className="space-y-2">
        <label className={grid}>
          {t.singerFormat}
          <select className={selector} value={singerAudioFormat}
            onChange={(e) => setSingerAudioFormat(e.target.value as SingerFormat)}>
            <option value="wav">{t.floatWav}</option>
            <option value="flac">{t.flac24}</option>
            <option value="opus">Opus · 160 kbps</option>
            <option value="mp3">MP3 · 256 kbps</option>
          </select>
        </label>
        <p className="text-sm text-slate-300">{t.codecHelp}</p>
      </div>}
      <CsdExportOptionsDialog
        guiLanguage={language}
        score={source === "score"}
        showCurveAccuracy={source === "score" && controllers}
        onClose={(options) => {
          if (!options) return close();
          void submit(source, hasVocals ? { ...options, singerAudioFormat } : options);
        }}
      />
    </>
  );
}
