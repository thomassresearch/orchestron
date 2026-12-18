import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MutableRefObject } from "react";

import { api } from "../api/client";
import { BrowserClockAudioClient } from "../lib/browserClockAudio";
import { sequencerTransportSubunitsPerLocalStep, sequencerTransportSubunitsPerStep } from "../lib/sequencer";
import type {
  AudibleBrowserClockTransportEvent,
  BrowserClockWorkerDiagnostics
} from "../audio/browserClockWorkerProtocol";
import type {
  BrowserClockLatencySettings,
  RuntimeConfigResponse,
  SessionAudioOutputMode,
  SessionEvent,
  SessionSequencerStatus,
  SequencerRuntimeState,
  SequencerState
} from "../types";

type BrowserAudioStatus = "off" | "connecting" | "live" | "error";

interface UseBrowserClockAudioControllerParams {
  applyBrowserClockTransportEventsRef: MutableRefObject<(events: AudibleBrowserClockTransportEvent[]) => void>;
  applySequencerStatusRef: MutableRefObject<(status: SessionSequencerStatus) => void>;
  browserClockLatencySettings: BrowserClockLatencySettings;
  events: SessionEvent[];
  sequencer: SequencerState;
  sequencerRuntime: SequencerRuntimeState;
  setBrowserClockLatencySettings: (settings: BrowserClockLatencySettings) => void;
  visualUpdatesEnabled: boolean;
  melodicVisualsVisible?: boolean;
  drummerVisualsVisible?: boolean;
}

interface UseBrowserClockAudioControllerResult {
  browserClockClientRef: MutableRefObject<BrowserClockAudioClient>;
  browserAudioError: string | null;
  browserAudioDiagnostics: BrowserClockWorkerDiagnostics | null;
  browserAudioStatus: BrowserAudioStatus;
  browserAudioTransport: "browser_clock" | "off";
  disconnectBrowserAudio: () => void;
  disconnectBrowserClockAudio: () => void;
  displayedSequencer: SequencerState;
  displayedSequencerTransportSubunit: number;
  readPlaybackTransportSubunit: () => number | null;
  effectiveAudioOutputMode: SessionAudioOutputMode | null;
  effectiveAudioOutputModeRef: MutableRefObject<SessionAudioOutputMode | null>;
  onApplyBrowserClockLatencySettings: (settings: BrowserClockLatencySettings) => void;
  reportBrowserAudioConnectionError: (error: unknown) => void;
  resetBrowserAudioState: () => void;
  runtimeAudioOutputMode: SessionAudioOutputMode | null;
}

type VisualTrack = SequencerState["tracks"][number] | SequencerState["drummerTracks"][number];
type StepClock = Pick<VisualTrack, "id" | "timing" | "activePad" | "stepCount" | "runtimePadStartSubunit"> & {
  span: number;
  step: number;
};

function sameClock(clock: StepClock | undefined, track: VisualTrack): boolean {
  return !!clock && clock.id === track.id && clock.activePad === track.activePad &&
    clock.runtimePadStartSubunit === track.runtimePadStartSubunit && clock.stepCount === track.stepCount &&
    clock.timing.meterDenominator === track.timing.meterDenominator &&
    clock.timing.beatRateNumerator === track.timing.beatRateNumerator &&
    clock.timing.beatRateDenominator === track.timing.beatRateDenominator &&
    clock.timing.stepsPerBeat === track.timing.stepsPerBeat;
}

function transportPositionFromTransportSubunit(transportSubunit: number, stepCount: number): {
  playhead: number;
  cycle: number;
} {
  const boundedStepCount = Math.max(1, Math.round(stepCount));
  const absoluteStep = Math.max(0, Math.floor(transportSubunit / sequencerTransportSubunitsPerStep()));
  return {
    playhead: absoluteStep % boundedStepCount,
    cycle: Math.floor(absoluteStep / boundedStepCount)
  };
}

export function useBrowserClockAudioController({
  applyBrowserClockTransportEventsRef,
  applySequencerStatusRef,
  browserClockLatencySettings,
  events,
  sequencer,
  sequencerRuntime,
  setBrowserClockLatencySettings,
  visualUpdatesEnabled,
  melodicVisualsVisible = true,
  drummerVisualsVisible = true
}: UseBrowserClockAudioControllerParams): UseBrowserClockAudioControllerResult {
  const runtimeConfigRef = useRef<RuntimeConfigResponse | null>(null);
  const runtimeConfigPromiseRef = useRef<Promise<RuntimeConfigResponse> | null>(null);
  const browserClockLatencySettingsRef = useRef(browserClockLatencySettings);
  const [browserClockPlaybackTransportSubunit, setBrowserClockPlaybackTransportSubunit] = useState<number | null>(null);
  const [browserAudioStatus, setBrowserAudioStatus] = useState<BrowserAudioStatus>("off");
  const [browserAudioError, setBrowserAudioError] = useState<string | null>(null);
  const [browserAudioDiagnostics, setBrowserAudioDiagnostics] = useState<BrowserClockWorkerDiagnostics | null>(null);
  const [runtimeAudioOutputMode, setRuntimeAudioOutputMode] = useState<SessionAudioOutputMode | null>(null);

  useEffect(() => {
    browserClockLatencySettingsRef.current = browserClockLatencySettings;
  }, [browserClockLatencySettings]);

  const browserClockClient = useMemo(
    () =>
      new BrowserClockAudioClient({
        onStatusChange: setBrowserAudioStatus,
        onErrorChange: setBrowserAudioError,
        onSequencerStatus: (status) => {
          applySequencerStatusRef.current(status);
        },
        onTransportEvents: (transportEvents) => {
          applyBrowserClockTransportEventsRef.current(transportEvents);
        },
        onDiagnostics: setBrowserAudioDiagnostics,
        getLatencySettings: () => browserClockLatencySettingsRef.current
      }),
    [applyBrowserClockTransportEventsRef, applySequencerStatusRef]
  );
  const browserClockClientRef = useRef(browserClockClient);
  const previousManualSources = useRef(new Set<string>());
  useEffect(() => {
    const sources = new Set([
      ...sequencer.pianoRolls.filter(roll => roll.enabled).map(roll => `piano:${roll.id}`),
      ...sequencer.midiControllers.filter(controller => controller.enabled).map(controller => `controller:${controller.id}`)
    ]);
    for (const source of previousManualSources.current) {
      if (!sources.has(source)) browserClockClient.setLiveInput(source, "stop");
    }
    previousManualSources.current = sources;
  }, [browserClockClient, sequencer.pianoRolls, sequencer.midiControllers]);

  const onApplyBrowserClockLatencySettings = useCallback(
    (settings: BrowserClockLatencySettings) => {
      browserClockLatencySettingsRef.current = settings;
      setBrowserClockLatencySettings(settings);
      if (runtimeAudioOutputMode === "browser_clock") {
        browserClockClientRef.current.refreshLatencySettings();
      }
    },
    [runtimeAudioOutputMode, setBrowserClockLatencySettings]
  );

  const latestStartedEvent = useMemo<SessionEvent | null>(() => {
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (event.type === "started") {
        return event;
      }
    }
    return null;
  }, [events]);

  const latestStartedAudioMode = useMemo<SessionAudioOutputMode | null>(() => {
    const raw = latestStartedEvent?.payload?.audio_mode;
    return raw === "browser_clock" ? raw : null;
  }, [latestStartedEvent]);

  const effectiveAudioOutputMode = latestStartedAudioMode ?? runtimeAudioOutputMode;
  const browserAudioTransport = effectiveAudioOutputMode === "browser_clock" ? "browser_clock" : "off";
  const effectiveAudioOutputModeRef = useRef<SessionAudioOutputMode | null>(effectiveAudioOutputMode);

  useEffect(() => {
    effectiveAudioOutputModeRef.current = effectiveAudioOutputMode;
  }, [effectiveAudioOutputMode]);

  const readPlaybackTransportSubunit = useCallback(() =>
    effectiveAudioOutputModeRef.current === "browser_clock"
      ? browserClockClientRef.current.getPlaybackTransportSubunit() : null, []);

  const displayedSequencerTransportSubunit = useMemo(() => {
    if (effectiveAudioOutputMode !== "browser_clock" || !sequencer.isPlaying) {
      return sequencerRuntime.transportSubunit;
    }
    return browserClockPlaybackTransportSubunit ?? sequencerRuntime.transportSubunit;
  }, [
    browserClockPlaybackTransportSubunit,
    effectiveAudioOutputMode,
    sequencer.isPlaying,
    sequencerRuntime.transportSubunit
  ]);

  const displayedSequencer = useMemo(() => {
    if (effectiveAudioOutputMode !== "browser_clock" || !sequencer.isPlaying) {
      return sequencer;
    }

    const { playhead, cycle } = transportPositionFromTransportSubunit(
      displayedSequencerTransportSubunit,
      sequencer.stepCount
    );
    if (playhead === sequencer.playhead && cycle === sequencer.cycle) {
      return sequencer;
    }

    return {
      ...sequencer,
      playhead,
      cycle
    };
  }, [displayedSequencerTransportSubunit, effectiveAudioOutputMode, sequencer]);

  const tracking = effectiveAudioOutputMode === "browser_clock" && sequencer.isPlaying && visualUpdatesEnabled;
  const clocks = useRef<StepClock[]>([]);
  // A merged track can be new on every position update. Invalidate a local
  // clock only when the inputs to its position calculation actually change.
  useLayoutEffect(() => {
    if (!tracking) return;
    let index = 0;
    const update = (track: VisualTrack) => {
      if (!sameClock(clocks.current[index], track)) {
        const { id, timing, activePad, stepCount, runtimePadStartSubunit } = track;
        clocks.current[index] = { id, timing, activePad, stepCount, runtimePadStartSubunit,
          span: Math.max(1, Math.round(sequencerTransportSubunitsPerLocalStep(timing))), step: -1 };
      }
      index++;
    };
    if (melodicVisualsVisible) sequencer.tracks.forEach(update);
    if (drummerVisualsVisible) sequencer.drummerTracks.forEach(update);
    clocks.current.length = index;
  }, [tracking, sequencer.tracks, sequencer.drummerTracks, melodicVisualsVisible, drummerVisualsVisible]);

  useEffect(() => {
    if (!tracking) {
      setBrowserClockPlaybackTransportSubunit(null);
      return;
    }

    let frameId: number | undefined;
    let previousStep = -1;
    let previousPosition = -1;
    const sync = () => {
      frameId = undefined;
      if (document.visibilityState !== "visible") return;
      const position = browserClockClientRef.current.getPlaybackTransportSubunit();
      if (position != null) {
        const step = Math.floor(position / sequencerTransportSubunitsPerStep());
        let changed = previousStep !== step || position < previousPosition;
        for (const clock of clocks.current) {
          const offset = Math.max(0, position - (clock.runtimePadStartSubunit ?? 0));
          const local = Math.floor(offset / clock.span) % Math.max(1, clock.stepCount);
          if (local !== clock.step) {
            clock.step = local;
            changed = true;
          }
        }
        if (changed) setBrowserClockPlaybackTransportSubunit(position);
        previousStep = step;
        previousPosition = position;
      }
      frameId = window.requestAnimationFrame(sync);
    };
    const cancel = () => {
      if (frameId !== undefined) window.cancelAnimationFrame(frameId);
      frameId = undefined;
    };
    const visibility = () => {
      cancel();
      previousStep = -1;
      sync();
    };
    document.addEventListener("visibilitychange", visibility);
    sync();
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      cancel();
    };
  }, [tracking]);

  const disconnectBrowserClockAudio = useCallback(() => {
    void browserClockClientRef.current.disconnect();
  }, []);

  const disconnectBrowserAudio = useCallback(() => {
    disconnectBrowserClockAudio();
  }, [disconnectBrowserClockAudio]);

  const resetBrowserAudioState = useCallback(() => {
    setBrowserAudioStatus("off");
    setBrowserAudioError(null);
    setBrowserAudioDiagnostics(null);
  }, []);

  const reportBrowserAudioConnectionError = useCallback((error: unknown) => {
    setBrowserAudioStatus("error");
    setBrowserAudioError(error instanceof Error ? error.message : "Failed to connect browser PCM runtime.");
  }, []);

  const loadRuntimeConfig = useCallback(async (): Promise<RuntimeConfigResponse> => {
    if (runtimeConfigRef.current) {
      return runtimeConfigRef.current;
    }
    if (runtimeConfigPromiseRef.current) {
      return runtimeConfigPromiseRef.current;
    }

    const pending = api
      .getRuntimeConfig()
      .then((runtimeConfig) => {
        runtimeConfigRef.current = runtimeConfig;
        runtimeConfigPromiseRef.current = null;
        setRuntimeAudioOutputMode(runtimeConfig.audio_output_mode);
        return runtimeConfig;
      })
      .catch((error) => {
        runtimeConfigPromiseRef.current = null;
        throw error;
      });

    runtimeConfigPromiseRef.current = pending;
    return pending;
  }, []);

  useEffect(() => {
    void loadRuntimeConfig().catch(() => {
      // Runtime mode discovery is best-effort here; the session "started" event remains authoritative.
    });
  }, [loadRuntimeConfig]);

  useEffect(() => {
    return () => {
      void browserClockClient.disconnect();
    };
  }, [browserClockClient]);

  return {
    browserClockClientRef,
    browserAudioError,
    browserAudioDiagnostics,
    browserAudioStatus,
    browserAudioTransport,
    disconnectBrowserAudio,
    disconnectBrowserClockAudio,
    displayedSequencer,
    displayedSequencerTransportSubunit,
    readPlaybackTransportSubunit,
    effectiveAudioOutputMode,
    effectiveAudioOutputModeRef,
    onApplyBrowserClockLatencySettings,
    reportBrowserAudioConnectionError,
    resetBrowserAudioState,
    runtimeAudioOutputMode
  };
}
