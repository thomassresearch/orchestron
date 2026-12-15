import { afterEach, expect, it, vi } from "vitest";
import { LOCAL_BROWSER_CLOCK_LATENCY_SETTINGS as settings } from "../lib/browserClockLatencyConfig";
import { pcmRingCapacity } from "./browserClockShared";
import type { BrowserClockMainToWorkerMessage } from "./browserClockWorkerProtocol";

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.resetModules(); });

async function connect(armed = false, sampleRate = 48000) {
  vi.useFakeTimers();
  const scope = { onmessage: (_: { data: BrowserClockMainToWorkerMessage }) => {}, postMessage: vi.fn(), setInterval, clearInterval };
  const sent: Array<Record<string, number | string>> = [];
  const renders: Array<Record<string, number | string>> = [];
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1; static CLOSING = 2;
    readyState = 1; binaryType = "";
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string | ArrayBuffer }) => void) | null = null;
    send(value: string) { const data = JSON.parse(value); sent.push(data); if (data.type === "request_render") renders.push(data); }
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
  receive({ type: "stream_config", ksmps: 32, engine_sample_rate: sampleRate, target_sample_rate: sampleRate,
    max_blocks_per_request: 512, sequencer_status: { transport_subunit: 7 } });
  const fill = () => {
    let count = 0;
    while (renders.length) {
      expect(++count).toBeLessThan(100);
      const request = renders.shift()!;
      const frames = Number(request.block_count) * 32;
      receive({ type: "render_chunk", channels: 2, target_frame_count: frames, target_sample_rate: sampleRate,
        engine_sample_rate: sampleRate, engine_sample_start: 0, engine_sample_end: frames,
        telemetry: { request_id: request.request_id, render_service_time_ms: 1 } });
      sockets[0].onmessage!({ data: new Float32Array(frames * 2).fill(0.25).buffer });
    }
  };
  const diagnostics = () => {
    const messages = scope.postMessage.mock.calls.filter(([m]) => m.type === "diagnostics");
    return messages[messages.length - 1]?.[0].diagnostics;
  };
  return { send, receive, state, samples, fill, sent, renders, diagnostics, sockets, scope };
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

it.each([44100, 48000, 96000])("keeps every stereo frame and event across counter wrap at %i Hz", async sampleRate => {
  const h = await connect(false, sampleRate);
  const capacityFrames = h.samples.length / 2;
  expect(capacityFrames).toBeGreaterThanOrEqual(6 * sampleRate);
  expect(capacityFrames).toBeLessThan(12 * sampleRate);
  expect(2 ** 32 % capacityFrames).toBe(0);
  let Worklet!: Player;
  vi.stubGlobal("registerProcessor", (_name: string, ctor: Player) => { Worklet = ctor; });
  vi.stubGlobal("AudioWorkletProcessor", class { port = { postMessage: vi.fn() }; });
  // @ts-expect-error The actual AudioWorklet is a standalone JavaScript asset.
  await import("./browserClockProcessor.js");
  const player = new Worklet({ processorOptions: { channels: 2, capacityFrames,
    stateBuffer: h.state.buffer, sampleBuffer: h.samples.buffer } });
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
