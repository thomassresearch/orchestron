import { LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS } from "../../frontend/src/lib/browserClockLatencyConfig";
import { BROWSER_CLOCK_STATE_LENGTH } from "../../frontend/src/audio/browserClockWorkerProtocol";

window.trial = async (seconds, vocals, trace, low) => {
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
  const traceBuffer = trace ? new SharedArrayBuffer(8 * 8 * 32000) : undefined;
  window.traceRows = () => {
    const raw = new Float64Array(traceBuffer);
    const rows = [];
    for (let i = 0; raw[i]; i += 8) rows.push(Array.from(raw.subarray(i, i + 8)));
    if (rows.length * 8 === raw.length) throw Error("trace full");
    return rows;
  };
  const worker = new Worker(trace ? "trace-worker.js" : "worker.js", { type: "module" });
  const latencySettings = {...LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS, playbackMode: "live"};
  if (low) {
    latencySettings.steadyLowWaterMs = low;
    latencySettings.steadyHighWaterMs = low * 2;
  }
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
        channels: 2, capacityFrames, sampleBuffer, stateBuffer, latencySettings, traceBuffer,
        websocketUrl: "ws://" + location.host + "/pcm?vocals=" + vocals});
      poll = setInterval(() => {
        const read = Atomics.load(counters, 0);
        if (read && !start) start = Date.now();
        if (read >= seconds * 48000)
          resolve({start, end: Date.now(), read, underruns: Atomics.load(counters, 2),
            overruns: Atomics.load(counters, 5), written: Atomics.load(counters, 1),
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
