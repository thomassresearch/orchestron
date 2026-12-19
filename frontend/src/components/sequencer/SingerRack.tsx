import { useEffect, useState } from "react";
import { singerRequest, type Profile } from "../../api/singer";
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
        <code className="block break-words">
          docker compose build singer
          <br />
          docker compose run --rm singer-install
          <br />
          docker compose up -d --force-recreate singer
        </code>
        <a
          className="underline"
          href="https://chiaki.ch/en/character/chiaki#chiaki-terms"
          target="_blank"
          rel="noreferrer"
        >
          CHiAKi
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
  const { voices, refresh } = useVoices(true);
  const copy = vocalCopy(language),
    pin = binding.singer?.voices[0];
  const missing = pin && !voices?.some((v) => v.digest === pin.digest);
  return (
    <section className="my-1 space-y-1 p-1 text-xs text-slate-200">
      <label>
        {copy("voice")}{" "}
        <select
          className="max-w-full rounded border border-slate-600 bg-slate-950 p-1"
          value={pin?.digest ?? ""}
          disabled={running}
          onChange={(e) => {
            const state = useAppStore.getState();
            if (state.activeSessionState === "running") return;
            const voice = voices?.find((v) => v.digest === e.target.value);
            const singer = voice
              ? {
                  version: 1 as const,
                  voices: [
                    {
                      bankId: voice.bankId,
                      version: voice.version,
                      digest: voice.digest,
                      adapterRevision: voice.adapterRevision,
                    },
                  ],
                }
              : undefined;
            useAppStore.setState({
              sequencerInstruments: state.sequencerInstruments.map((b) =>
                b.id === binding.id ? { ...b, singer } : b,
              ),
            });
          }}
        >
          <option value="">
            {copy("auto")} {voices?.[0]?.bankId}
          </option>
          {missing && (
            <option value={pin.digest}>
              {pin.bankId} {pin.version} · {pin.digest.slice(0, 8)}
            </option>
          )}
          {voices?.map((v) => (
            <option key={v.digest} value={v.digest}>
              {v.bankId} {v.version} · {Object.keys(v.languages).join(" / ").toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      {running && <p>{copy("stop")}</p>}
      {voices && (missing || !voices.length) && <VoiceMissing copy={copy} refresh={refresh} />}
    </section>
  );
}
