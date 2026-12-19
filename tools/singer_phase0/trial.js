import { LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS } from "../../frontend/src/lib/browserClockLatencyConfig";
import { BROWSER_CLOCK_STATE_LENGTH } from "../../frontend/src/audio/browserClockWorkerProtocol";

window.trial = async (seconds, vocals) => {
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  await ctx.resume();
  await ctx.audioWorklet.addModule("processor.js");
  const capacityFrames = 524288;
  const sampleBuffer = new SharedArrayBuffer(capacityFrames * 8);
  const stateBuffer = new SharedArrayBuffer(BROWSER_CLOCK_STATE_LENGTH * 4);
  const counters = new Uint32Array(stateBuffer);
  const source = new AudioWorkletNode(ctx, "browser-clock-processor", {
    numberOfInputs: 0, outputChannelCount: [2],
    processorOptions: { channels: 2, capacityFrames, sampleBuffer, stateBuffer }
  });
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(mute).connect(ctx.destination);
  const worker = new Worker("worker.js", { type: "module" });
  const latencySettings = {...LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS, playbackMode: "live"};
  let poll, timeout, start;
  try {
    return await new Promise((resolve, reject) => {
      timeout = setTimeout(() => reject(Error("playback stalled")), (seconds + 45) * 1000);
      source.onprocessorerror = () => reject(Error("worklet failed"));
      worker.onerror = e => reject(Error(e.message));
      worker.onmessage = ({data}) => {
        if (data.type === "error" || data.status === "error") reject(Error(data.message || data.error));
      };
      worker.postMessage({type: "connect", sessionId: "phase0", sampleRate: ctx.sampleRate,
        channels: 2, capacityFrames, sampleBuffer, stateBuffer, latencySettings,
        websocketUrl: "ws://" + location.host + "/pcm?vocals=" + vocals});
      poll = setInterval(() => {
        const read = Atomics.load(counters, 0);
        if (read && !start) start = Date.now();
        if (read >= seconds * 48000)
          resolve({start, end: Date.now(), read, underruns: Atomics.load(counters, 2),
            latencySettings, sampleRate: ctx.sampleRate, capacityFrames, vocals});
      }, 50);
    });
  } finally {
    clearTimeout(timeout);
    clearInterval(poll);
    worker.terminate();
    await ctx.close();
  }
};
