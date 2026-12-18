import { afterEach, expect, it, vi } from "vitest";
import { LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS as settings } from "../lib/browserClockLatencyConfig";
import { pcmRingCapacity } from "./browserClockShared";
import type { BrowserClockMainToWorkerMessage } from "./browserClockWorkerProtocol";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

async function connect(armed = false, sampleRate = 48000, ksmps = 32) {
  vi.useFakeTimers();
  let pollDelay = 0;
  const scope = {
    onmessage: (_: { data: BrowserClockMainToWorkerMessage }) => {},
    postMessage: vi.fn(),
    setInterval(callback: () => void, ms: number) {
      return setInterval(() => {
        if (ms === 20 && pollDelay) {
          setTimeout(callback, pollDelay);
          pollDelay = 0;
        } else callback();
      }, ms);
    },
    clearInterval
  };
  const delayNextPoll = (ms: number) => { pollDelay = ms; };
  const sent: Array<Record<string, number | string>> = [];
  const renders: Array<Record<string, number | string>> = [];
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1; static CLOSING = 2;
    readyState = 1; binaryType = "";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
    send(value: string) {
      const data = JSON.parse(value);
      sent.push(data);
      if (data.type === "request_render") renders.push({ ...data, sentAt: performance.now() });
    }
    close() { this.readyState = 3; }
    constructor() { sockets.push(this); }
  }
  vi.stubGlobal("self", scope); vi.stubGlobal("WebSocket", Socket);
  await import("./browserClockWorker");
  const state = new Uint32Array(new SharedArrayBuffer(32));
  const capacityFrames = pcmRingCapacity(sampleRate);
  const samples = new Float32Array(new SharedArrayBuffer(capacityFrames * 2 * 4));
  const send = (data: BrowserClockMainToWorkerMessage) => scope.onmessage({ data });
  send({ type: "connect", sessionId: "session", websocketUrl: "ws://localhost", sampleRate, channels: 2,
    capacityFrames, stateBuffer: state.buffer as SharedArrayBuffer, sampleBuffer: samples.buffer as SharedArrayBuffer, latencySettings: settings });
  if (armed) send({ type: "live_input", source: "piano:a", action: "start" });
  sockets[0].onopen!();
  const receive = (data: object) => sockets[0].onmessage!({ data: JSON.stringify(data) });
  receive({ type: "stream_config", ksmps, engine_sample_rate: sampleRate, target_sample_rate: sampleRate,
    max_blocks_per_request: 512, sequencer_status: { transport_subunit: 7 } });
  const deliver = (renderMs = 1, waitMs = 0) => {
    const request = renders.shift()!;
    const frames = Number(request.block_count) * ksmps;
    receive({ type: "render_chunk", channels: 2, target_frame_count: frames, target_sample_rate: sampleRate,
      engine_sample_rate: sampleRate, engine_sample_start: 0, engine_sample_end: frames,
      telemetry: { request_id: request.request_id, render_service_time_ms: renderMs,
        server_received_monotonic_ns: 1e9, server_render_started_monotonic_ns: 1e9 + waitMs * 1e6 } });
    sockets[0].onmessage!({ data: new Float32Array(frames * 2).fill(0.25).buffer });
  };
  const fill = (renderMs = 1) => {
    let count = 0;
    while (renders.length) {
      expect(++count).toBeLessThan(100);
      deliver(renderMs);
    }
  };
  const diagnostics = () => {
    const messages = scope.postMessage.mock.calls.filter(([m]) => m.type === "diagnostics");
    return messages[messages.length - 1]?.[0].diagnostics;
  };
  return { send, receive, state, samples, fill, deliver, sent, renders, diagnostics, sockets, scope, delayNextPoll };
}

it("discards queued PCM and transport after an engine failure and ignores late packets", async () => {
  const h = await connect(); h.fill();
  expect(h.state[1]).toBeGreaterThan(0);
  expect(h.state[4]).toBe(1);
  h.receive({ type: "engine_error", detail: "Partition exited" });
  expect([...h.state]).toEqual(Array(8).fill(0));
  expect(h.sockets[0].readyState).toBe(3);
  expect(h.scope.postMessage).toHaveBeenCalledWith({ type: "error", message: "Partition exited" });
  h.scope.postMessage.mockClear();
  h.receive({ type: "render_chunk", target_frame_count: 32, telemetry: {} });
  h.sockets[0].onmessage!({ data: new Float32Array(64).fill(.9).buffer });
  vi.advanceTimersByTime(1000);
  expect([...h.state]).toEqual(Array(8).fill(0));
  expect(h.scope.postMessage).not.toHaveBeenCalled();
});

it("preserves queued samples, counters, playback and transport through Auto and forced transitions", async () => {
  const h = await connect();
  h.fill();
  expect(h.state[4]).toBe(1);
  expect(h.state[1]).toBe(86400); // Listening primes 1.8 seconds.
  const queued = h.samples.slice(0, h.state[1] * 2);
  h.send({ type: "live_input", source: "piano:a", action: "start" });
  expect(h.diagnostics().playbackState).toBe("switching_to_live");
  expect(h.renders).toHaveLength(0);
  expect([...h.state.slice(0, 5)]).toEqual([0, 86400, 0, 0, 1]);
  expect(h.state[6]).toBe(7);
  expect(h.samples.slice(0, queued.length)).toEqual(queued);
  vi.advanceTimersByTime(10020);
  expect(h.diagnostics().playbackState).toBe("listening");
  h.send({ type: "latency_settings", latencySettings: { ...settings, playbackMode: "live" } });
  expect(h.sent.filter(m => m.type === "claim_controller")).toHaveLength(1);
  expect(h.state[1]).toBe(86400);
  // Consume naturally, then verify smaller Live requests resume without rewinding.
  h.state[0] = 86400 - 4000;
  vi.advanceTimersByTime(20);
  expect(h.renders.length).toBeGreaterThan(0);
  expect(h.renders.every(r => Number(r.block_count) <= settings.maxBlocksPerRequest)).toBe(true);
  h.send({ type: "disconnect" });
});

it("ignores initialization and sequencer commands, but detects external input and manual CCs", async () => {
  const h = await connect(); h.fill();
  const midi = { type: "control_change", channel: 1, controller: 74, value: 90 } as const;
  h.send({ type: "manual_midi", midi, activity: { activity: false }, eventEpochMs: 0 });
  expect(h.diagnostics().playbackState).toBe("listening");
  h.send({ type: "sequencer_request", request: { type: "sequencer_start", request_id: "start" } });
  vi.advanceTimersByTime(500);
  expect(h.diagnostics().playbackState).toBe("listening");
  h.receive({ type: "live_input_activity", activity: true, held: true });
  vi.advanceTimersByTime(20000);
  expect(h.diagnostics().playbackState).toBe("switching_to_live");
  h.receive({ type: "live_input_activity", activity: false, held: false });
  expect(h.diagnostics().playbackState).toBe("listening");
  h.send({ type: "manual_midi", midi, activity: { source: "controller:a" }, eventEpochMs: 0 });
  expect(h.diagnostics().playbackState).toBe("switching_to_live");
  h.receive({ type: "live_input_activity", activity: false, held: false, reset: true });
  expect(h.diagnostics().playbackState).toBe("listening");
  h.send({ type: "disconnect" });
});

it("primes the Live target when a keyboard is armed before the stream starts", async () => {
  const h = await connect(true);
  h.fill();
  expect(h.state[1]).toBe(15360);
  expect(h.state[4]).toBe(1);
  h.send({ type: "disconnect" });
});

async function primeLive() {
  const h = await connect(true, 48000, 16);
  h.fill();
  function pollAt(ms: number) {
    h.state[0] = h.state[1] - ms * 48;
    vi.advanceTimersByTime(20);
  }
  // Vary only server render time for 32 ms of audio, keeping delivery immediate.
  function settle(renderMs: number) {
    for (let i = 0; i < 12; i++) {
      pollAt(80);
      h.fill(renderMs);
    }
  }
  return { ...h, pollAt, settle };
}

it("uses turnaround through PCM delivery and budgets in-flight pulls against high water", async () => {
  const h = await primeLive();
  h.pollAt(146);
  expect(h.renders).toHaveLength(0);
  h.pollAt(140);
  expect(h.renders).toHaveLength(1);
  vi.advanceTimersByTime(44);
  h.state[0] = h.state[1] - 114 * 48;
  h.deliver(12); // 146 ms again, but the last request took 44 ms end to end.
  expect(h.renders.map(r => r.block_count)).toEqual([96]);
  h.pollAt(116);
  // 116 ms playable + two 32 ms pulls fill the configured 180 ms window.
  expect(h.renders.map(r => r.block_count)).toEqual([96, 96]);
  h.pollAt(80);
  expect(h.renders).toHaveLength(settings.steadyMaxParallelRequests);
  h.send({ type: "disconnect" });
});

it("adapts Live reserve to steady render cost and ignores interactive pulls", async () => {
  const h = await primeLive();
  h.settle(12);
  h.pollAt(100);
  expect(h.renders).toHaveLength(0);
  h.pollAt(80);
  expect(h.renders.map(r => r.block_count)).toEqual([96]);
  h.fill(12);
  h.settle(19);
  h.pollAt(130);
  expect(h.renders).toHaveLength(0);
  h.pollAt(114);
  expect(h.renders).toHaveLength(1);
  h.fill(19);
  h.settle(20);
  h.pollAt(130);
  expect(h.renders).toHaveLength(1);
  h.fill(20);
  h.settle(12);
  h.pollAt(100);
  expect(h.renders).toHaveLength(0);
  // An urgent 8 ms pull has different costs and must not raise steady reserve.
  h.send({ type: "manual_midi", midi: { type: "note_on", channel: 6, note: 60, velocity: 96 }, eventEpochMs: Date.now() });
  expect(h.renders[0].priority).toBe("interactive");
  h.deliver(20);
  expect(h.renders).toHaveLength(0);
  h.send({ type: "disconnect" });
});

it("keeps a steady refill slot when a short keyboard pull overlaps rising render load", async () => {
  const h = await primeLive();
  for (let i = 0; i < 5; i++) h.settle(15);
  h.pollAt(80);
  vi.advanceTimersByTime(16);
  h.deliver(15);
  vi.advanceTimersByTime(4);
  h.pollAt(77);
  vi.advanceTimersByTime(5);
  h.send({ type: "manual_midi", midi: { type: "note_on", channel: 6, note: 60, velocity: 96 }, eventEpochMs: Date.now() });
  expect(h.renders.map(r => r.priority)).toEqual(["steady", "interactive"]);
  vi.advanceTimersByTime(14);
  // At 55.576 s a 32 ms delivery left 88 ms playable. Counting the
  // pending 8 ms keyboard pull put projected audio above low water.
  h.state[0] = h.state[1] - 56 * 48;
  h.deliver(18);
  expect(h.renders.map(r => r.priority)).toEqual(["interactive", "steady"]);
  h.send({ type: "disconnect" });
});

it("includes transit only on the first crossing into delivery pressure", async () => {
  const h = await primeLive();
  for (let i = 0; i < 5; i++) h.settle(15);
  h.pollAt(80);
  vi.advanceTimersByTime(16);
  h.deliver(15);
  vi.advanceTimersByTime(4);
  h.pollAt(85);
  vi.advanceTimersByTime(19);
  h.state[0] = h.state[1] - 64 * 48;
  h.deliver(16); // 16 ms render + 3 ms transit crosses 55%.
  expect(h.renders).toHaveLength(2);
  vi.advanceTimersByTime(19);
  h.deliver(16);
  vi.advanceTimersByTime(19);
  h.deliver(16, 19);
  h.pollAt(96);
  expect(h.renders).toHaveLength(0);
  h.send({ type: "disconnect" });
});

it("keeps reserve through a brief lull after a single expensive render", async () => {
  const h = await primeLive();
  h.settle(12);
  // One 24 ms render and two quicker pulls preceded the 45.216 s stall.
  h.pollAt(80);
  h.deliver(24);
  expect(h.renders).toHaveLength(2);
  h.deliver(16);
  h.deliver(17);
  h.pollAt(130);
  expect(h.renders).toHaveLength(1);
  h.send({ type: "disconnect" });
});

it("uses a single chunk of lead across brief lulls after two costly deliveries", async () => {
  const h = await primeLive();
  h.settle(12);
  h.pollAt(80);
  vi.advanceTimersByTime(20);
  h.deliver(20);
  vi.advanceTimersByTime(20);
  h.deliver(20);
  h.deliver(14, 20);
  h.pollAt(120);
  h.deliver(14);
  // Both fast pulls would normally clear the reserve. Keep the trigger
  // at 90 + 32 ms during the lull, and let it expire on a quiet stream.
  h.pollAt(126);
  expect(h.renders).toHaveLength(0);
  h.pollAt(120);
  expect(h.renders).toHaveLength(1);
  h.fill(12);
  h.settle(12);
  vi.advanceTimersByTime(100); // Past the 350 ms hold.
  h.pollAt(120);
  expect(h.renders).toHaveLength(0);
  h.send({ type: "disconnect" });
});

it("restores Live headroom on slow delivery even when rendering is cheap", async () => {
  const h = await primeLive();
  h.settle(12);
  h.pollAt(110);
  expect(h.renders).toHaveLength(0);
  h.pollAt(80);
  vi.advanceTimersByTime(40);
  h.deliver(12);
  expect(h.renders).toHaveLength(2);
  h.fill(12);
  h.pollAt(110);
  expect(h.renders).toHaveLength(0);
  h.send({ type: "disconnect" });
});

it("holds steady reserve across clustered delivery stalls without entering underrun recovery", async () => {
  const h = await primeLive();
  // In the arranger trace a 99 ms pull preceded another stall by 1.9 s.
  h.pollAt(140);
  vi.advanceTimersByTime(99);
  h.deliver(76);
  h.fill(12);
  h.settle(12); // Enough cheap pulls to clear both short-term estimates.
  vi.advanceTimersByTime(1600);
  h.pollAt(130);
  expect(h.renders.map(r => r.block_count)).toEqual([96]);
  h.fill(12);
  vi.advanceTimersByTime(3200);
  h.pollAt(110);
  expect(h.renders).toHaveLength(0);
  expect(h.state[2]).toBe(0);
  h.send({ type: "disconnect" });
});

it("keeps the full reserve during underrun recovery and Listening", async () => {
  const h = await primeLive();
  h.settle(12);
  h.state[2]++; // One worklet underrun raises low water from 90 to 210 ms.
  h.pollAt(0);
  expect(h.renders).toHaveLength(settings.recoveryMaxParallelRequests);
  h.fill(12);
  h.pollAt(240);
  expect(h.renders.map(r => r.block_count)).toEqual([96]);
  h.fill(12);
  vi.advanceTimersByTime(5020);
  h.pollAt(110);
  expect(h.renders).toHaveLength(0);
  h.send({ type: "latency_settings", latencySettings: { ...settings, playbackMode: "listening" } });
  h.fill(12);
  h.pollAt(850); // Above Listening low water, within a full pull of it.
  expect(h.renders[0].block_count).toBe(512);
  h.send({ type: "disconnect" });
});

it("drops a late keyboard release when its session has disconnected", async () => {
  const h = await connect();
  h.send({ type: "disconnect" });
  const count = h.sent.length;
  h.send({ type: "manual_midi", midi: { type: "note_off", note: 60, channel: 2, source_id: "piano" }, eventEpochMs: 0 });
  expect(h.sent).toHaveLength(count);
});

type Player = new (options: { processorOptions: object }) => {
  process(inputs: never[], outputs: Float32Array[][]): boolean;
};

async function createPlayer(h: Awaited<ReturnType<typeof connect>>) {
  let Worklet!: Player;
  vi.stubGlobal("registerProcessor", (_name: string, ctor: Player) => { Worklet = ctor; });
  vi.stubGlobal("AudioWorkletProcessor", class { port = { postMessage: vi.fn() }; });
  // @ts-expect-error The actual AudioWorklet is a standalone JavaScript asset.
  await import("./browserClockProcessor.js");
  return new Worklet({ processorOptions: { channels: 2, capacityFrames: h.samples.length / 2,
    stateBuffer: h.state.buffer, sampleBuffer: h.samples.buffer } });
}

async function playingLive() {
  const h = await connect(true, 48000, 16);
  h.send({ type: "latency_settings", latencySettings: { ...settings, playbackMode: "live" } });
  const player = await createPlayer(h);
  h.fill();
  const output = [new Float32Array(128), new Float32Array(128)];
  let elapsedMs = 0;
  let framesDue = 0;
  const queueMs: number[] = [];
  function play(ms: number) {
    for (let i = 0; i < ms; ++i) {
      elapsedMs++;
      framesDue += 48;
      if (framesDue >= 128) {
        player.process([], [output]);
        queueMs.push((h.state[1] - h.state[0]) / 48);
        framesDue -= 128;
      }
      vi.advanceTimersByTime(1);
    }
  }
  function nextPull() {
    const deadline = elapsedMs + Math.max(settings.startupHighWaterMs, (h.state[1] - h.state[0]) / 48);
    while (!h.renders.length && elapsedMs < deadline) play(1);
    expect(h.renders[0].block_count).toBe(96);
  }
  function runPulls(count: number, renderMs: number, deliveryMs = 0, waitMs = 0) {
    for (let i = 0; i < count; i++) {
      nextPull();
      const overlapMs = performance.now() - Number(h.renders[0].sentAt);
      play(renderMs + deliveryMs + waitMs);
      h.deliver(renderMs, overlapMs + waitMs);
    }
  }
  function verifyPlayback() {
    expect(h.state[2]).toBe(0);
    expect(h.state[0]).toBe(Math.floor(elapsedMs * 48 / 128) * 128);
    expect(h.state[5]).toBe(0);
    h.send({ type: "disconnect" });
  }
  return { h, queueMs, play, nextPull, runPulls, verifyPlayback };
}

it("drains the early refill allowance once moderately expensive pulls settle", async () => {
  const { queueMs, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  runPulls(80, 20, 1); // Every pair exceeds 60% of a 32 ms request.
  const lastSecond = queueMs.slice(-375).sort((a, b) => a - b);
  expect(lastSecond[Math.floor(lastSecond.length / 2)]).toBeLessThanOrEqual(settings.steadyLowWaterMs);
  verifyPlayback();
});

it("covers a stall after both render and delivery costs rise during a light passage", async () => {
  const { runPulls, verifyPlayback } = await playingLive();
  runPulls(48, 5, 1);
  // At 76.8 s two deliveries more than doubled in cost but still took
  // less than half of a 32 ms chunk. The next burst took 141 ms.
  for (const [render, transit] of [[12, 3], [11, 3], [6, 1], [12, 3], [12, 2], [13, 2], [137, 4]]) {
    runPulls(1, render, transit);
  }
  verifyPlayback();
});

it("keeps partial reserve as render load falls through 70% before a burst", async () => {
  const { runPulls, verifyPlayback } = await playingLive();
  runPulls(48, 21, 1);
  // Rounded 32 ms requests from 50.64 s of the live stress capture.
  // Each 25–26 ms render was followed by five cheaper pulls, which used
  // to drain the reserve just before the 69 and 55 ms renders.
  for (const ms of [26, 20, 20, 20, 20, 19, 25, 22, 20, 20, 20, 21, 26, 69, 55]) {
    runPulls(1, ms, 1);
  }
  verifyPlayback();
});

it.each([0, 2])("refills on the first costly pair after a steady passage with %i ms of server wait", async waitMs => {
  const h = await primeLive();
  for (let i = 0; i < 5; i++) h.settle(15);
  h.pollAt(80);
  vi.advanceTimersByTime(16);
  h.deliver(15);
  vi.advanceTimersByTime(4); // Align the next request with the poll timer.
  // At 19.2 s both deliveries cost over 60% of the audio. At 42.048 s
  // an 18 ms delivery followed by a 20 ms one preceded a 93 ms stall.
  // In both cases the first pull crossed 55% and the next confirmed it.
  h.pollAt(64);
  h.pollAt(48);
  h.deliver(18.1 - waitMs, waitMs);
  vi.advanceTimersByTime(21);
  h.state[0] = h.state[1] - 22 * 128;
  h.deliver(19.7);
  expect(h.state[1] - h.state[0]).toBe(34 * 128);
  expect(h.renders).toHaveLength(settings.steadyMaxParallelRequests);
  h.send({ type: "disconnect" });
});

it.each(["after priming", "after a light passage"])("survives a burst of slow arranger pulls %s", async phase => {
  const { h, queueMs, play, nextPull, runPulls, verifyPlayback } = await playingLive();
  if (phase === "after a light passage") {
    runPulls(48, 12);
    const light = queueMs.slice(-375).sort((a, b) => a - b); // Last second, 128-frame callbacks.
    expect(light[Math.floor(light.length / 2)]).toBeLessThanOrEqual(settings.steadyLowWaterMs);
    runPulls(24, 20);
  }
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(110);
  // Rounded consecutive server times at 29.04 s of the nine-CPU DX7 trace.
  // A 32 ms request, another 32 ms, an 8 ms interactive pull, then 32 ms.
  play(36);
  const noteOn = () => h.send({ type: "manual_midi", midi: { type: "note_on", channel: 3, note: 60, velocity: 96 }, eventEpochMs: Date.now() });
  const bothSent = h.renders.length === 2;
  if (bothSent) noteOn();
  h.deliver(35);
  if (!bothSent) noteOn();
  expect(h.renders.map(r => r.block_count)).toEqual([96, 24]);
  play(82);
  h.deliver(82);
  play(25);
  h.deliver(25);
  play(43);
  h.deliver(43);
  verifyPlayback();
});

it("covers the fixed-input delivery burst and releases the reserve after the cluster", async () => {
  const { h, play, nextPull, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  // Two 32 ms pulls with ~17 ms service and >2 ms of delivery overhead.
  runPulls(2, 17, 3);
  runPulls(9, 16);
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(133);
  // At 21.312 s the first publication trailed render completion by 25 ms.
  // The second render was already in progress when the first PCM arrived.
  play(93);
  h.deliver(66);
  play(72);
  h.deliver(96, 10);
  runPulls(220, 12); // A second burst in a stress trace arrived nearly seven seconds later.
  expect(h.diagnostics().highWaterFrames).toBe(48 * (settings.steadyHighWaterMs + 2 * settings.underrunRecoveryBoostMs));
  runPulls(130, 12);
  expect(h.diagnostics().highWaterFrames).toBe(48 * settings.steadyHighWaterMs);
  verifyPlayback();
});

it("excludes time waiting behind another render from delivery pressure", async () => {
  const { queueMs, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  runPulls(2, 17, 1, 2);
  runPulls(9, 16);
  expect(Math.max(...queueMs.slice(-75))).toBeLessThan(125);
  verifyPlayback();
});

it("caps precautionary buffering, respects opt-out and clears it on a mode change", async () => {
  const { h, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  vi.advanceTimersByTime(70);
  runPulls(4, 22);
  const tune = (maxUnderrunBoostMs: number, playbackMode: "live" | "listening" = "live") => {
    h.send({ type: "latency_settings", latencySettings: { ...settings, playbackMode, maxUnderrunBoostMs } });
    return h.diagnostics().highWaterFrames / 48;
  };
  expect(tune(50)).toBe(settings.steadyHighWaterMs + 50);
  expect(tune(0)).toBe(settings.steadyHighWaterMs);
  expect(tune(50, "listening")).toBe(1500);
  expect(tune(50)).toBe(settings.steadyHighWaterMs);
  verifyPlayback();
});

it("keeps enough reserve through the short lulls before a cluster of slow renders", async () => {
  const { runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  // The second stress capture alternated pairs of costly and cheap pulls.
  for (const serviceMs of [21, 19, 15, 15, 20, 18, 15, 15, 20, 14, 14]) {
    runPulls(1, serviceMs, 1);
  }
  // Four serial renders starting at 15.192 s. Overlapping requests wait
  // on the server, so play only the additional time to each publication.
  for (const serviceMs of [26, 63, 71, 37]) runPulls(1, serviceMs, 1);
  verifyPlayback();
});

it("responds to a render over budget after a light passage before the next slow batch", async () => {
  const { h, runPulls, nextPull, verifyPlayback } = await playingLive();
  runPulls(32, 15);
  runPulls(1, 33, 2); // 37.696 s in the stress capture.
  runPulls(11, 16);
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(215);
  for (const ms of [30, 38, 57, 184, 45]) runPulls(1, ms);
  verifyPlayback();
});

it("protects a sustained passage after an earlier slow pull without requiring late polls", async () => {
  const { h, runPulls, nextPull, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  runPulls(12, 24);
  runPulls(1, 96);
  runPulls(900, 12);
  runPulls(20, 21);
  // The two costly pulls around 50 s were followed by a long run of
  // smaller ones before the fixed-input renderer stalled at 51.544 s.
  runPulls(2, 29, 1);
  runPulls(46, 21);
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(430);
  for (const ms of [62, 37, 79, 167, 30, 68, 30, 45, 54, 48, 66, 24, 77, 31, 71, 36]) {
    runPulls(1, ms);
  }
  verifyPlayback();
});

it("bridges the stress trace's socket delay and later render stall after the worklet clock slips", async () => {
  const { h, queueMs, play, nextPull, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  // Wall time advances without worklet callbacks while playable PCM remains.
  vi.advanceTimersByTime(40);
  play(4);
  vi.advanceTimersByTime(30);
  runPulls(280, 12);
  expect(Math.max(...queueMs.slice(-75))).toBeLessThan(125);
  runPulls(1, 20, 2);
  runPulls(19, 16);
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(320);
  play(286); // 217 ms before server receipt, 67 ms rendering, then publication.
  expect(h.renders).toHaveLength(settings.steadyMaxParallelRequests);
  h.deliver(67);
  runPulls(1, 47);
  runPulls(1, 46);
  runPulls(1250, 12); // About 40 s apart, with low latency between clusters.
  expect(Math.max(...queueMs.slice(-75))).toBeLessThan(125);
  runPulls(1, 30, 1);
  runPulls(26, 21);
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(334);
  play(334);
  h.deliver(320, 12);
  runPulls(1, 44);
  verifyPlayback();
});

it("keeps a light Live queue when repeated late polls coincide with stable delivery costs", async () => {
  const { h, queueMs, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  for (let i = 0; i < 10; ++i) {
    h.delayNextPoll(10);
    // This cost used to renew a 650 ms hold after every 32 ms pull.
    runPulls(8, 17, 1);
  }
  const lastSecond = queueMs.slice(-375).sort((a, b) => a - b);
  expect(lastSecond[Math.floor(lastSecond.length / 2)]).toBeLessThanOrEqual(settings.steadyLowWaterMs);
  verifyPlayback();
});

it("does not keep raising Live watermarks for isolated spikes on a late timer", async () => {
  const { h, queueMs, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  for (let i = 0; i < 12; i++) {
    h.delayNextPoll(10);
    runPulls(10, 14);
    runPulls(1, 19, 1);
  }
  const lastSecond = queueMs.slice(-375).sort((a, b) => a - b);
  expect(lastSecond[Math.floor(lastSecond.length / 2)]).toBeLessThanOrEqual(settings.steadyLowWaterMs);
  verifyPlayback();
});

it("keeps a light queue through recurring late polls when steady pulls still have slack", async () => {
  const { h, queueMs, runPulls, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  // A 15 to 19 ms cost increase every ~1.2 s used to arm a one-second
  // allowance even with time left between the two requests.
  for (let i = 0; i < 8; i++) {
    h.delayNextPoll(10);
    runPulls(18, 14, 1);
    h.delayNextPoll(10);
    runPulls(18, 14, 1);
    runPulls(1, 17, 2);
  }
  const steady = queueMs.slice(375).sort((a, b) => a - b);
  expect(steady[Math.floor(steady.length / 2)]).toBeLessThanOrEqual(settings.steadyLowWaterMs);
  verifyPlayback();
});

it("does not restart the late-poll allowance on the first pull after the surplus drains", async () => {
  const { h, queueMs, runPulls, nextPull, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  for (let i = 0; i < 2; i++) {
    h.delayNextPoll(10); // A 30 ms interval followed by a 10 ms catch-up.
    runPulls(3, 12);
  }
  runPulls(1, 17, 2);
  runPulls(16, 14, 1);
  expect(queueMs[queueMs.length - 1]).toBeGreaterThan(settings.steadyHighWaterMs);
  // The fixed-input trace had repeated ~200 ms idle gaps. The first
  // 22 ms pull after each gap used to start another second of buffering.
  let idleMs = 0;
  for (let i = 0; i < 32 && idleMs < 100; i++) {
    runPulls(1, 14, 1);
    const delivered = performance.now();
    nextPull();
    idleMs = Number(h.renders[0].sentAt) - delivered;
  }
  expect(idleMs).toBeGreaterThanOrEqual(100);
  runPulls(1, 20, 2);
  runPulls(18, 14, 1);
  expect(Math.max(...queueMs.slice(-150))).toBeLessThanOrEqual(settings.steadyHighWaterMs);
  verifyPlayback();
});

it("lets isolated delivery spikes pass without renewing a large reserve after a delayed pair", async () => {
  const { h, queueMs, runPulls, play, nextPull, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  for (let i = 0; i < 2; ++i) {
    h.delayNextPoll(10);
    runPulls(3, 12);
  }
  runPulls(12, 21);
  nextPull();
  // The fixed-input trace had a 64 ms delivery followed by a 36 ms
  // render. Occasional slower pulls then lasted a minute.
  play(64);
  h.deliver(60);
  runPulls(1, 36);
  for (let i = 0; i < 14; ++i) {
    runPulls(9, 16);
    runPulls(1, 25);
  }
  expect(Math.max(...queueMs.slice(-375))).toBeLessThanOrEqual(settings.steadyHighWaterMs);
  verifyPlayback();
});

it("keeps the early warning through the lull before a burst of late batches", async () => {
  const { h, runPulls, nextPull, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  for (let i = 0; i < 2; i++) {
    h.delayNextPoll(10);
    runPulls(3, 12);
  }
  // At 38.568 s a 19 ms delivery followed light pulls on an irregular
  // timer. The server slowed half a second later, after the old hold ended.
  runPulls(1, 17, 2);
  runPulls(16, 14, 1);
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(settings.steadyHighWaterMs);
  for (const ms of [52, 27, 19, 43, 47, 21, 149, 16, 24, 49, 25]) runPulls(1, ms, 1);
  verifyPlayback();
});

it("builds extra reserve for recurring stalls when the poll timer slips but playback keeps up", async () => {
  const { h, queueMs, runPulls, nextPull, play, verifyPlayback } = await playingLive();
  runPulls(32, 12);
  function latePolls() {
    for (let i = 0; i < 2; ++i) {
      h.delayNextPoll(10);
      runPulls(3, 12);
    }
  }
  latePolls();
  // Timer jitter alone leaves light playback at low water.
  expect(Math.max(...queueMs.slice(-60))).toBeLessThan(125);
  runPulls(1, 19, 1);
  runPulls(16, 15);
  nextPull();
  play(74);
  h.deliver(71);
  runPulls(1, 48);
  runPulls(350, 12);
  expect(Math.max(...queueMs.slice(-60))).toBeLessThan(125);
  latePolls();
  runPulls(60, 25);
  nextPull();
  expect((h.state[1] - h.state[0]) / 48).toBeGreaterThan(440);
  // From 59.008 s. Include the 11 ms interactive render in the wait for
  // the following steady pull without counting any extra playable PCM.
  for (const ms of [35, 61, 28, 94, 156, 42, 70, 29, 54, 43, 33, 69, 27, 59, 34, 41, 73]) {
    runPulls(1, ms);
  }
  verifyPlayback();
});

it.each([44100, 48000, 96000])("keeps every stereo frame and event across counter wrap at %i Hz", async sampleRate => {
  const h = await connect(false, sampleRate);
  const capacityFrames = h.samples.length / 2;
  expect(capacityFrames).toBeGreaterThanOrEqual(6 * sampleRate);
  expect(capacityFrames).toBeLessThan(12 * sampleRate);
  expect(2 ** 32 % capacityFrames).toBe(0);
  const player = await createPlayer(h);
  // A discontinuous jump primes the worker's read counter without simulating
  // a day of audio. The boundary falls inside both the first write and second read.
  const start = 2 ** 32 - 173;
  h.state[0] = h.state[1] = start;
  vi.advanceTimersByTime(20);
  const pcm = Float32Array.from({ length: 1024 }, (_, i) => (i % 2 ? -1 : 1) * (i + 1) / 1024);
  for (const [from, to] of [[0, 320], [320, 512]]) {
    const frames = to - from;
    h.receive({ type: "render_chunk", channels: 2, target_frame_count: frames, target_sample_rate: sampleRate,
      engine_sample_rate: sampleRate, engine_sample_start: from, engine_sample_end: to,
      timeline_segments: [{ target_frame_start: 0, target_frame_end: frames,
        transport_subunit_start: from * 4, transport_subunit_end: to * 4 }],
      transport_events: [{ target_frame_offset: from ? 88 : 173, kind: "step", step: from ? 2 : 1 }],
      telemetry: { request_id: h.renders.shift()!.request_id, render_service_time_ms: 1 } });
    h.sockets[0].onmessage!({ data: pcm.slice(2 * from, 2 * to).buffer });
  }
  h.state[4] = 1;
  for (let block = 0; block < 4; block++) {
    const output = [new Float32Array(128), new Float32Array(128)];
    expect(player.process([], [output])).toBe(true);
    for (const channel of [0, 1]) {
      expect(output[channel]).toEqual(Float32Array.from({ length: 128 }, (_, i) => pcm[(block * 128 + i) * 2 + channel]));
    }
    vi.advanceTimersByTime(20);
    expect(h.state[6]).toBe(512 * (block + 1));
    const events = h.scope.postMessage.mock.calls.flatMap(([m]) => m.type === "audible_events" ? m.events : []);
    expect(events.map(e => e.target_frame)).toEqual([[], [173], [173], [173, 408]][block]);
    h.send({ type: "visual_ack" });
  }
  expect(h.state[0]).toBe(512 - 173);
  expect(h.state[0]).toBe(h.state[1]);
  expect([h.state[2], h.state[5]]).toEqual([0, 0]);
  h.send({ type: "disconnect" });
});
