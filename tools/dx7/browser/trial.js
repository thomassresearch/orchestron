import { LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS } from "../../../frontend/src/lib/browserClockLatencyConfig";
import { BROWSER_CLOCK_STATE_LENGTH } from "../../../frontend/src/audio/browserClockWorkerProtocol";

const status = document.querySelector("#status");
const start = document.querySelector("#start");
start.onclick = async () => {
  start.disabled = true;
  let worker, context, keyboardTimer;
  try {
    context = new AudioContext({sampleRate: 48000, latencyHint: "interactive"});
    await context.resume();
    if (context.sampleRate !== 48000) throw new Error("48 kHz AudioContext required");
    await context.audioWorklet.addModule("processor.js");
    await context.audioWorklet.addModule("tap.js");
    const rate = context.sampleRate, capacityFrames = rate * 6;
    const sampleBuffer = new SharedArrayBuffer(capacityFrames * 8);
    const stateBuffer = new SharedArrayBuffer(BROWSER_CLOCK_STATE_LENGTH * 4);
    const params = new URLSearchParams(location.search);
    const long = params.get("long") === "true";
    const keyUp = long ? 64 : 16;
    const duration = long ? 80 : 18;
    const chords = (keyUp - 8) * 2;
    const capture = new SharedArrayBuffer(rate * duration * 8);
    const source = new AudioWorkletNode(context, "browser-clock-processor", {
      numberOfInputs: 0, outputChannelCount: [2],
      processorOptions: {channels: 2, capacityFrames, sampleBuffer, stateBuffer}
    });
    const tap = new AudioWorkletNode(context, "dx7-capture", {outputChannelCount: [2],
      processorOptions: {stateBuffer, capture, boundaries: [8 * rate, keyUp * rate, duration * rate]}});
    source.connect(tap).connect(context.destination);
    worker = new Worker("worker.js", {type: "module"});
    const latencySettings = {...LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS, playbackMode: "live"};
    if (params.get("manual") === "true") {
      const count = Number(params.get("keys"));
      const state = new Uint32Array(stateBuffer);
      let next = 0, held = [];
      const send = (type, note, velocity) => worker.postMessage({type: "manual_midi",
        midi: {type, channel: Number(params.get("channel") || 6), note, velocity}, eventEpochMs: performance.timeOrigin + performance.now()});
      keyboardTimer = setInterval(() => {
        const consumed = Atomics.load(state, 0);
        while (next <= chords && consumed >= (8 + next / 2) * rate) {
          for (const note of held) send("note_off", note, 0);
          held = next === chords ? [] : [0, 4, 7, 11, 14, 17, 21, 24].slice(0, count)
            .map(offset => 48 + 2 * (next % 2) + offset);
          for (const note of held) send("note_on", note, 96);
          next++;
        }
      }, 5);
    }
    const marks = await new Promise((resolve, reject) => {
      source.onprocessorerror = tap.onprocessorerror = () => reject(Error("Worklet failed"));
      worker.onerror = e => reject(Error(e.message));
      worker.onmessage = ({data}) => {
        if (data.type === "error" || data.status === "error") reject(Error(data.message || data.error));
        if (data.status === "primed") status.value = "Playing";
      };
      tap.port.onmessage = ({data}) => resolve(data);
      worker.postMessage({type: "connect", sessionId: "dx7-trial", sampleRate: rate, channels: 2,
        capacityFrames, sampleBuffer, stateBuffer, latencySettings,
        websocketUrl: "ws://" + location.host + "/pcm" + location.search});
    });
    const hash = await crypto.subtle.digest("SHA-256", new Uint8Array(capture).slice());
    const pcm = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, "0")).join("");
    const server = await (await fetch("/result", {method: "POST"})).json();
    if (marks[2].read < duration * rate || !server.pcm_sha256) throw Error("Incomplete trial");
    window.trial = {marks, browser_pcm_sha256: pcm, server, latencySettings, browser: navigator.userAgent};
    status.value = pcm === server.pcm_sha256 ? "Passed" : "PCM mismatch";
  } catch (error) {
    status.value = "Failed: " + error.message;
  } finally {
    clearInterval(keyboardTimer);
    worker?.terminate();
    if (context) await context.close();
  }
};
