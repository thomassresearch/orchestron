import { useEffect, useRef, useState } from "react";
import { api, request } from "../api/client";
import { BrowserClockAudioClient } from "../lib/browserClockAudio";
import { auditionSetup } from "../lib/songMaterials/audition";
import type { Material, Summary } from "../lib/songMaterials/material";
import { useAppStore } from "../store/useAppStore";

type Run = {
  id: string;
  client: BrowserClockAudioClient;
  abort: AbortController;
  work: Promise<void>;
  session?: string;
  timer?: ReturnType<typeof setTimeout>;
  progress?: ReturnType<typeof setInterval>;
};

export function useMaterialAudition(visible: boolean, failed: string) {
  const [active, setActive] = useState<{ id: string; loading: boolean; position: number; bpm: number }>();
  const [volume, setVolume] = useState(0.7);
  const [loop, setLoop] = useState(false);
  const [songTempo, setSongTempo] = useState(false);
  const [error, setError] = useState("");
  const current = useRef<Run | undefined>(undefined);
  const released = useRef(Promise.resolve());
  function stop() {
    const run = current.current;
    if (!run) return;
    current.current = undefined;
    setActive(undefined);
    run.abort.abort();
    clearInterval(run.progress);
    clearTimeout(run.timer);
    run.client.setVolume(0);
    const previous = released.current;
    released.current = (async () => {
      await new Promise((resolve) => setTimeout(resolve, 35));
      await run.client.disconnect();
      // A cancelled create may still return a session. Always wait for its ID.
      await Promise.all([previous, run.work]);
      if (run.session) await api.deleteSession(run.session);
    })().catch((e) => console.warn("Material audition cleanup", e));
  }
  useEffect(() => {
    if (!visible) {
      stop();
      setError("");
    }
    return stop;
  }, [visible]);

  function play(row: Summary, repeat = loop, follow = songTempo) {
    stop();
    setError("");
    const prior = released.current;
    const bpm = follow ? useAppStore.getState().sequencer.timing.tempoBPM : row.bpm;
    function fail(reason: unknown) {
      if (current.current !== run) return;
      console.warn("Material audition", reason);
      setError(failed);
      stop();
    }
    const client = new BrowserClockAudioClient({
      privateOutput: true,
      onStatusChange: () => undefined,
      onSequencerStatus: () => undefined,
      getLatencySettings: () => useAppStore.getState().browserClockLatencySettings,
      onErrorChange: (msg) => {
        if (msg) fail(msg);
      },
      onTransportEvents: (events) => {
        if (current.current !== run || !events.some((e) => e.kind === "stopped")) return;
        clearInterval(run.progress);
        setActive({ id: row.id, loading: false, position: 1, bpm });
        if (!run.timer) run.timer = setTimeout(stop, 2000);
      },
    });
    const run: Run = { id: row.id, client, abort: new AbortController(), work: Promise.resolve() };
    current.current = run;
    setActive({ id: row.id, loading: true, position: 0, bpm });
    client.setVolume(volume);
    const signal = run.abort.signal;
    run.work = (async () => {
      // Prime Web Audio inside the click, before waiting for the previous session.
      const [, item] = await Promise.all([
        client.prime(),
        request<Material>("/song-materials/" + row.id, { signal }),
        prior,
      ]);
      if (signal.aborted) return;
      if (item.revision !== row.revision) throw Error("Material changed");
      const { payload, config } = auditionSetup(item, bpm, repeat);
      const session = await api.createPreview(payload);
      run.session = session.session_id;
      if (signal.aborted) return;
      await api.startSession(run.session);
      if (signal.aborted) return;
      await client.connect(run.session);
      if (signal.aborted) return;
      await client.startSequencer(run.session, { config, arrangerActive: true, positionStep: 0 });
      if (signal.aborted || run.timer) return;
      const progress = () => {
        const position = Math.min(1, (client.getPlaybackTransportSubunit() ?? 0) / item.length);
        setActive({ id: row.id, loading: false, position, bpm });
      };
      progress();
      run.progress = setInterval(progress, 75);
    })().catch(fail);
  }
  return {
    active,
    stop,
    play,
    volume,
    loop,
    songTempo,
    error,
    changeVolume(value: number) {
      setVolume(value);
      current.current?.client.setVolume(value);
    },
    changeOptions(rows: Summary[], repeat: boolean, follow: boolean) {
      setLoop(repeat);
      setSongTempo(follow);
      const row = rows.find((r) => r.id === current.current?.id);
      if (row) play(row, repeat, follow);
    },
  };
}
