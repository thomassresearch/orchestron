/// <reference lib="webworker" />

import { BrowserPlaybackPolicy, playbackLatencySettings } from "./browserPlaybackPolicy";

import type {
  BrowserClockClockSyncMessage,
  BrowserClockLatencySettings,
  BrowserClockRenderChunkMessage,
  BrowserClockServerMessage,
  BrowserClockStreamConfigMessage
} from "../types";
import {
  BROWSER_CLOCK_STATE_LENGTH,
  BROWSER_CLOCK_STATE_OVERRUN_COUNT,
  BROWSER_CLOCK_STATE_PLAYBACK_ENABLED,
  BROWSER_CLOCK_STATE_READ_FRAME,
  BROWSER_CLOCK_STATE_REFILL_EPOCH,
  BROWSER_CLOCK_STATE_TRANSPORT_SUBUNIT,
  BROWSER_CLOCK_STATE_TRANSPORT_VERSION,
  BROWSER_CLOCK_STATE_UNDERRUN_COUNT,
  BROWSER_CLOCK_STATE_WRITE_FRAME,
  type AudibleBrowserClockTransportEvent,
  type BrowserClockMainToWorkerMessage,
  type BrowserClockWorkerDiagnostics,
  type BrowserClockWorkerToMainMessage
} from "./browserClockWorkerProtocol";
import {
  availableRingFrames,
  coalesceAudibleTransportEvents,
  translateEpochTimestampToPerformanceTime,
  unsignedCounterDistance
} from "./browserClockShared";

const CHANNELS = 2;
const REFILL_INTERVAL_MS = 20;
// In arranger traces, 32 ms pulls costing 18–20 ms preceded stalls.
const LIVE_RESERVE_START_RATIO = 0.55;
const LIVE_RESERVE_FULL_RATIO = 0.625;
const TIMING_REPORT_INTERVAL_MS = 100;
const CLOCK_SYNC_INTERVAL_MS = 500;
const CLOCK_SYNC_MAX_AGE_MS = 2_000;
const REFILL_RECOVERY_WINDOW_MS = 5_000;
const MAX_READY_VISUAL_EVENTS = 512;

type RenderPriority = "steady" | "interactive";

type PendingRenderRequest = {
  estimatedFrames: number;
  priority: RenderPriority;
  requestId: string;
  sentAt: number;
};

type PendingChunk = {
  metadata: BrowserClockRenderChunkMessage;
  request: PendingRenderRequest;
};

type AbsoluteTimelineSegment = {
  targetFrameStart: number;
  targetFrameEnd: number;
  transportSubunitStart: number;
  transportSubunitEnd: number;
};

function nextRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `worker-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isServerMessage(value: unknown): value is BrowserClockServerMessage {
  return typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string";
}

function latencyMsToFrames(sampleRate: number, milliseconds: number): number {
  return Math.round((Math.max(1, sampleRate) * Math.max(0, milliseconds)) / 1000);
}

function liveRefillReserve(renderLoad: number, settled = false): number {
  const start = settled ? LIVE_RESERVE_FULL_RATIO : LIVE_RESERVE_START_RATIO;
  const full = settled ? 0.75 : LIVE_RESERVE_FULL_RATIO;
  return Math.min(1, Math.max(0, (renderLoad - start) / (full - start)));
}

// Transient Live headroom. A late timer alone says nothing about whether the
// audio clock stopped, and a queued request alone says nothing about wire cost.
class LiveStallGuard {
  private lastPollMs: number | null = null;
  private lastLatePollMs = -Infinity;
  private latePollUntil = 0;
  private lagMs = 0;
  private clockSlipUntil = 0;
  private slowPullUntil = 0;
  private lastSlowPullMs = -Infinity;
  private lastLongDeliveryMs = -Infinity;
  private lastDeliveryMs = -Infinity;
  private previousCostRatio = 0;
  private previousCostDoubled = false;
  private enteringPressure = false;
  private pressuredAudioMs = 0;
  private sustainedUntil = 0;
  private deliveryReserveUntil = 0;
  private lastRise = -Infinity;
  private stallReserveUntil = 0;
  private clusterReserveUntil = 0;

  observeClock(now: number, consumedMs: number, supplied: boolean): void {
    const elapsed = this.lastPollMs === null ? 0 : now - this.lastPollMs;
    this.lastPollMs = now;
    // A pair of late polls is a warning even when the worklet kept up.
    if (supplied && elapsed > REFILL_INTERVAL_MS * 4 / 3 && elapsed < 250) {
      if (now - this.lastLatePollMs < 1_000) this.latePollUntil = now + REFILL_RECOVERY_WINDOW_MS;
      this.lastLatePollMs = now;
    }
    // Compare progress over multiple ticks, allowing for drift and callback
    // quantization. Ignore a suspended context and actual ring starvation.
    this.lagMs = supplied ? Math.max(0, this.lagMs + elapsed * 0.9 - consumedMs) : 0;
    if (consumedMs > 0) {
      if (this.lagMs >= 2 * REFILL_INTERVAL_MS && this.lagMs < 250) {
        this.clockSlipUntil = now + 15_000;
      }
      if (this.lagMs >= 2 * REFILL_INTERVAL_MS) this.lagMs = 0;
    }
  }

  observeDelivery(now: number, turnaroundMs: number, chunk: BrowserClockRenderChunkMessage,
    settings: BrowserClockLatencySettings): void {
    const audioMs = 1000 * chunk.target_frame_count / chunk.target_sample_rate;
    const t = chunk.telemetry;
    // Only subtract durations on the same server clock. Waiting behind the
    // preceding request is already covered by the turnaround estimate.
    const waitMs = (t.server_render_started_monotonic_ns - t.server_received_monotonic_ns) / 1e6;
    const costMs = turnaroundMs - Math.max(0, waitMs);
    const ratio = audioMs > 0 ? costMs / audioMs : 0;
    this.pressuredAudioMs = ratio >= LIVE_RESERVE_FULL_RATIO ? this.pressuredAudioMs + audioMs : 0;
    const latePolls = now < this.latePollUntil;
    const idleMs = now - turnaroundMs - this.lastDeliveryMs;
    this.lastDeliveryMs = now;
    const previous = this.previousCostRatio;
    this.previousCostRatio = audioMs >= REFILL_INTERVAL_MS ? ratio : 0;
    this.enteringPressure = previous > 0 && previous < LIVE_RESERVE_START_RATIO &&
      this.previousCostRatio >= LIVE_RESERVE_START_RATIO;

    const increase = ratio - previous;
    const jump = previous > 0 && previous < 0.5 && increase >= 0.1 && liveRefillReserve(this.previousCostRatio) >= 0.5;
    // A late poll is often followed by a short one. After surplus PCM drains,
    // the first pull can cost more than one sent before a long idle gap.
    // Only amplify modest jumps on closely spaced pulls or during a warning.
    const busy = idleMs <= audioMs / 4 || now < this.deliveryReserveUntil;
    const sharp = increase >= 0.2 && idleMs <= 2 * REFILL_INTERVAL_MS;
    const rising = jump && (sharp || (latePolls && busy)) && now - this.lastRise > 850;
    // A second delivery at 60% confirms pressure. During a light passage
    // a doubling followed by another costly delivery can warn us earlier.
    const transitDelayed = costMs - t.render_service_time_ms >= 2;
    const elevated = transitDelayed && this.previousCostRatio >= 0.4;
    const paired = (previous >= LIVE_RESERVE_START_RATIO && this.previousCostRatio >= 0.6) ||
      (this.previousCostDoubled && elevated);
    this.previousCostDoubled = elevated && previous > 0 && ratio >= 2 * previous;
    // A new pair interrupts steady playback. Repeated pairs during the
    // same hold must still be able to settle at a stable render cost.
    if (paired && now >= this.sustainedUntil) this.lastRise = now;
    if (paired || rising) {
      const slowTransit = transitDelayed && (ratio >= 0.8 || t.render_service_time_ms < 0.6 * audioMs);
      const delayed = rising || slowTransit;
      this.sustainedUntil = Math.max(this.sustainedUntil, now + (delayed ? 1_000 : 350));
      // An early warning can precede a stall by most of a second. Once
      // several renders exceed their budget, a larger target is too late.
      if (delayed) this.deliveryReserveUntil = now + (latePolls ? 1_000 : 350);
    }
    if (jump) this.lastRise = now;

    // Sustained near-real-time demand after a previous stall merits
    // the largest reserve. Ignore isolated peaks.
    const sinceSlowPull = now - this.lastSlowPullMs;
    const clusterRatio = latePolls && sinceSlowPull < 15_000 ? 0.75 : 0.9;
    if (sinceSlowPull < 60_000 && this.pressuredAudioMs >= 250 &&
        previous >= clusterRatio && ratio >= clusterRatio) {
      this.clusterReserveUntil = now + 2_000;
    }
    // A sudden over-budget pull can give us half a second of warning.
    // Two long deliveries, including one that would drain low water, can
    // recur after the normal five-second recovery window has elapsed.
    if (previous > 0 && previous < LIVE_RESERVE_FULL_RATIO &&
        audioMs >= REFILL_INTERVAL_MS && t.render_service_time_ms >= audioMs) {
      this.stallReserveUntil = Math.max(this.stallReserveUntil, now + 650);
    }
    if (costMs >= settings.steadyLowWaterMs / 2) {
      // A pair can use the whole budget even if the second request
      // was sent too late to observe all of the first render's cost.
      if (now - this.lastLongDeliveryMs < 1_000) {
        this.lastSlowPullMs = now;
        if (costMs >= settings.steadyLowWaterMs) this.stallReserveUntil = now + 2 * REFILL_RECOVERY_WINDOW_MS;
      }
      this.lastLongDeliveryMs = now;
    }
    if (turnaroundMs >= settings.steadyLowWaterMs) this.lastSlowPullMs = now;

    // A complete window lost in transit or rendering can recur much later.
    // Remember the risk, but only build reserve while pulls are expensive.
    if (turnaroundMs >= settings.steadyHighWaterMs) this.slowPullUntil = now + 60_000;
    if ((now < this.clockSlipUntil && ratio >= LIVE_RESERVE_FULL_RATIO) ||
        (now < this.slowPullUntil && ratio >= 0.9)) {
      this.stallReserveUntil = Math.max(this.stallReserveUntil, now + 1_000);
    }
  }

  sustained(now: number): boolean {
    return now < this.sustainedUntil;
  }

  settledReserve(now: number, renderLoad: number): number | null {
    // Let the delivery allowance drain before dropping the refill lead.
    if (this.previousCostRatio <= 0 || now - Math.max(this.lastRise, this.deliveryReserveUntil) <= 1_000) return null;
    // At the first crossing, include transit for one pull. Even a short
    // keyboard request can otherwise defer the next steady pull by a poll.
    if (this.enteringPressure) return liveRefillReserve(Math.max(renderLoad, this.previousCostRatio));
    return liveRefillReserve(renderLoad, true);
  }

  recovering(now: number): boolean {
    return now - this.lastSlowPullMs < REFILL_RECOVERY_WINDOW_MS;
  }

  extraMs(now: number, settings: BrowserClockLatencySettings): number {
    const step = settings.underrunRecoveryBoostMs;
    if (now < this.clusterReserveUntil) {
      return Math.min(3 * step, settings.maxUnderrunBoostMs);
    }
    if (now < this.stallReserveUntil) return Math.min(2 * step, settings.maxUnderrunBoostMs);
    if (now >= this.deliveryReserveUntil) return 0;
    const allowance = now < this.latePollUntil ? step : REFILL_INTERVAL_MS;
    return Math.min(allowance, step, settings.maxUnderrunBoostMs);
  }
}

class BrowserClockWorkerRuntime {
  private playbackPolicy = new BrowserPlaybackPolicy();
  private previousPlaybackMode: "live" | "listening" | null = null;
  private drainingToLive = false;
  private socket: WebSocket | null = null;
  private sessionId: string | null = null;
  private sampleRate = 48_000;
  private capacityFrames = 0;
  private sampleBuffer: Float32Array | null = null;
  private stateBuffer: Uint32Array | null = null;
  private latencySettings: BrowserClockLatencySettings | null = null;
  private streamConfig: BrowserClockStreamConfigMessage | null = null;
  private pendingChunk: PendingChunk | null = null;
  private pendingRequests: PendingRenderRequest[] = [];
  private inFlightRequests = 0;
  private inFlightInteractiveRequests = 0;
  private pendingRenderFrames = 0;
  private refillTurnaroundMs = 0;
  private renderLoad = 1;
  private stallGuard = new LiveStallGuard();
  private startupPrimed = false;
  private lastUnderrunCount = 0;
  private underrunBoostFrames = 0;
  private underrunRecoveryUntil = 0;
  private refillTimer: number | null = null;
  private timingTimer: number | null = null;
  private clockSyncTimer: number | null = null;
  private diagnosticTimer: number | null = null;
  private lastRefillEpoch = 0;
  private writeFrameTotal = 0;
  private pendingMeters: Array<{ target: number; levels: Record<string, import("../lib/mixerRuntime").MeterValue> }> = [];
  private lastMeterPost = 0;
  private readFrameTotal = 0;
  private lastReadCounter = 0;
  private timeline: AbsoluteTimelineSegment[] = [];
  private pendingAudibleEvents: AudibleBrowserClockTransportEvent[] = [];
  private readyVisualEvents: AudibleBrowserClockTransportEvent[] = [];
  private visualUpdateInFlight = false;
  private pendingClockSync = new Set<string>();
  private latestClockOffsetNs: number | null = null;
  private latestClockRttMs: number | null = null;
  private latestClockSyncAt = 0;
  private lastImmediateRenderAt = 0;
  private latestRenderTimeRatio: number | null = null;

  handleMessage(message: BrowserClockMainToWorkerMessage): void {
    switch (message.type) {
      case "mixer_request":
        if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify({ type: "mixer_update", request_id: message.requestId, controls: { ...message.mixer, revision: message.revision } }));
        else this.post({ type: "mixer_error", requestId: message.requestId, detail: "Browser controller disconnected" });
        return;
      case "connect":
        this.connect(message);
        return;
      case "disconnect":
        this.disconnect(true);
        return;
      case "latency_settings":
        this.latencySettings = message.latencySettings;
        this.requestRefill();
        this.sendDiagnostics();
        return;
      case "sequencer_request":
        this.sendJson(message.request);
        return;
      case "manual_midi":
        // A release already in the message queue can arrive after its session's socket closed.
        if (this.socket?.readyState !== WebSocket.OPEN) return;
        if (message.activity?.activity !== false) {
          const source = message.activity?.source ?? ("source_id" in message.midi && message.midi.source_id
            ? `piano:${message.midi.source_id}` : "browser");
          this.playbackPolicy.midi(message.midi, source, performance.now());
        }
        this.sendJson({
          type: "manual_midi",
          midi: message.midi,
          event_perf_ms: translateEpochTimestampToPerformanceTime(message.eventEpochMs, performance.timeOrigin)
        });
        if (message.midi.type === "note_on") {
          this.requestImmediateRender();
        }
        this.sendDiagnostics();
        return;
      case "live_input":
        this.playbackPolicy.control(message.source, message.action, performance.now());
        this.requestRefill();
        if (this.latencySettings) this.sendDiagnostics();
        return;
      case "visual_ack":
        this.visualUpdateInFlight = false;
        this.flushVisualEvents();
    }
  }

  private connect(message: Extract<BrowserClockMainToWorkerMessage, { type: "connect" }>): void {
    this.disconnect(false);
    if (message.channels !== CHANNELS) {
      this.fail(`Expected ${CHANNELS} browser audio channels.`);
      return;
    }
    const stateBuffer = new Uint32Array(message.stateBuffer);
    if (stateBuffer.length < BROWSER_CLOCK_STATE_LENGTH) {
      this.fail("Browser-clock shared state buffer is too small.");
      return;
    }

    this.sessionId = message.sessionId;
    this.sampleRate = Math.max(1, Math.round(message.sampleRate));
    this.capacityFrames = Math.max(1, Math.round(message.capacityFrames));
    this.sampleBuffer = new Float32Array(message.sampleBuffer);
    this.stateBuffer = stateBuffer;
    this.latencySettings = message.latencySettings;
    this.resetPipeline();
    this.post({ type: "status", status: "connecting", error: null });

    const socket = new WebSocket(message.websocketUrl);
    socket.binaryType = "arraybuffer";
    this.socket = socket;
    socket.onopen = () => { if (this.socket === socket) this.sendClaim(); };
    socket.onmessage = (event) => this.handleSocketPayload(socket, event.data);
    socket.onerror = () => { if (this.socket === socket) this.fail("Browser-clock websocket error."); };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.sessionId !== null) {
        this.fail(event.reason?.trim() || "Browser-clock connection closed.");
      }
    };
  }

  private disconnect(notify: boolean): void {
    this.stopTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: "release_controller" }));
      } catch {
        // Best-effort release.
      }
    }
    if (socket && socket.readyState < WebSocket.CLOSING) {
      socket.close(1000, "worker_disconnect");
    }
    this.sessionId = null;
    this.streamConfig = null;
    this.resetPipeline();
    if (notify) {
      this.post({ type: "status", status: "off", error: null });
    }
  }

  private resetPipeline(): void {
    this.playbackPolicy.reset();
    this.previousPlaybackMode = null;
    this.drainingToLive = false;
    if (this.stateBuffer) {
      for (let index = 0; index < BROWSER_CLOCK_STATE_LENGTH; index += 1) {
        Atomics.store(this.stateBuffer, index, 0);
      }
    }
    this.pendingChunk = null;
    this.pendingRequests = [];
    this.inFlightRequests = 0;
    this.inFlightInteractiveRequests = 0;
    this.pendingRenderFrames = 0;
    this.refillTurnaroundMs = 0;
    this.renderLoad = 1;
    this.stallGuard = new LiveStallGuard();
    this.startupPrimed = false;
    this.lastUnderrunCount = 0;
    this.underrunBoostFrames = 0;
    this.underrunRecoveryUntil = 0;
    this.lastRefillEpoch = 0;
    this.writeFrameTotal = 0;
    this.pendingMeters = [];
    this.readFrameTotal = 0;
    this.lastReadCounter = 0;
    this.timeline = [];
    this.pendingAudibleEvents = [];
    this.readyVisualEvents = [];
    this.visualUpdateInFlight = false;
    this.pendingClockSync.clear();
    this.latestClockOffsetNs = null;
    this.latestClockRttMs = null;
    this.latestClockSyncAt = 0;
    this.lastImmediateRenderAt = 0;
    this.latestRenderTimeRatio = null;
  }

  private sendClaim(): void {
    if (!this.latencySettings || this.socket?.readyState !== WebSocket.OPEN) {
      return;
    }
    // Negotiate enough headroom for either mode once. Automatic transitions
    // never replace the controller lease, pending renders or queued PCM.
    const targets = this.claimTargets(playbackLatencySettings(this.latencySettings, "listening"));
    this.sendJson({
      type: "claim_controller",
      audio_context_sample_rate: this.sampleRate,
      queue_low_water_frames: targets.low,
      queue_high_water_frames: targets.high,
      max_blocks_per_request: 512
    });
  }

  private handleSocketPayload(socket: WebSocket, payload: string | ArrayBuffer | Blob): void {
    if (this.socket !== socket) {
      return;
    }
    if (typeof payload === "string") {
      let parsed: unknown;
      try {
        parsed = JSON.parse(payload);
      } catch {
        this.fail("Browser-clock server sent invalid JSON.");
        return;
      }
      if (!isServerMessage(parsed)) {
        this.fail("Browser-clock server sent an unsupported message.");
        return;
      }
      this.handleServerMessage(parsed);
      return;
    }
    if (payload instanceof Blob) {
      void payload.arrayBuffer().then((buffer) => {
        if (this.socket === socket) this.handlePcm(buffer);
      }).catch(() => {
        if (this.socket === socket) this.fail("Failed to decode PCM.");
      });
      return;
    }
    this.handlePcm(payload);
  }

  private handleServerMessage(message: BrowserClockServerMessage): void {
    switch (message.type) {
      case "live_input_activity":
        if (message.reset) this.playbackPolicy.reset();
        this.playbackPolicy.external(message.activity, message.held, performance.now());
        this.requestRefill();
        this.sendDiagnostics();
        return;
      case "mixer_ack":
        this.post({ type: "mixer_ack", requestId: message.request_id, result: { mixer: message.mixer, revision: message.revision, automation: message.automation, configuration_generation: message.configuration_generation } });
        return;
      case "mixer_error":
        this.post({ type: "mixer_error", requestId: message.request_id, detail: message.detail });
        return;
      case "stream_config":
        if (message.live_input_held) this.playbackPolicy.external(false, true, performance.now());
        this.streamConfig = message;
        this.lastUnderrunCount = this.underrunCount();
        Atomics.store(
          this.requireState(),
          BROWSER_CLOCK_STATE_TRANSPORT_SUBUNIT,
          Math.max(0, Math.floor(message.sequencer_status.transport_subunit)) >>> 0
        );
        this.post({
          type: "connected",
          sessionId: this.sessionId ?? "",
          sequencerStatus: message.sequencer_status
        });
        this.startTimers();
        this.requestRefill();
        return;
      case "render_chunk": {
        const fallback: PendingRenderRequest = {
          estimatedFrames: message.target_frame_count,
          priority: "steady",
          sentAt: performance.now(),
          requestId: message.telemetry.request_id ?? nextRequestId()
        };
        this.pendingChunk = { metadata: message, request: this.pendingRequests.shift() ?? fallback };
        return;
      }
      case "sequencer_error":
        this.post({ type: "sequencer_error", requestId: message.request_id, detail: message.detail });
        return;
      case "sequencer_status":
        this.post({
          type: "sequencer_status",
          requestId: message.request_id,
          sequencerStatus: message.sequencer_status
        });
        return;
      case "clock_sync":
        this.handleClockSync(message);
        return;
      case "controller_revoked":
        this.fail(message.reason);
        return;
      case "engine_error":
        this.fail(message.detail);
    }
  }

  private handlePcm(buffer: ArrayBuffer): void {
    const pending = this.pendingChunk;
    this.pendingChunk = null;
    if (!pending) {
      this.fail("Received PCM without matching metadata.");
      return;
    }
    this.inFlightRequests = Math.max(0, this.inFlightRequests - 1);
    this.pendingRenderFrames = Math.max(0, this.pendingRenderFrames - pending.request.estimatedFrames);
    if (pending.request.priority === "interactive") {
      this.inFlightInteractiveRequests = Math.max(0, this.inFlightInteractiveRequests - 1);
    }
    const steadyPlayback = this.startupPrimed && pending.request.priority === "steady";
    try {
      this.enqueueChunk(pending.metadata, buffer);
      if (steadyPlayback) {
        // React to one expensive render, then ease back on cheaper pulls.
        const ratio = this.latestRenderTimeRatio;
        if (ratio !== null && Number.isFinite(ratio)) {
          const load = Math.min(1, Math.max(0, ratio));
          this.renderLoad = Math.max(load, this.renderLoad + (load - this.renderLoad) / 4);
        }
        const now = performance.now();
        const turnaroundMs = now - pending.request.sentAt;
        this.refillTurnaroundMs = Math.max(turnaroundMs, this.refillTurnaroundMs * 0.875);
        // A pull that would exhaust low water can precede more stalls seconds later.
        if (this.previousPlaybackMode === "live") {
          this.stallGuard.observeDelivery(now, turnaroundMs, pending.metadata, this.requireSettings());
        }
      }
      this.requestRefill();
    } catch (error) {
      this.fail(error instanceof Error ? error.message : "Failed to buffer browser-clock PCM.");
    }
  }

  private enqueueChunk(metadata: BrowserClockRenderChunkMessage, buffer: ArrayBuffer): void {
    if (metadata.channels !== CHANNELS) {
      throw new Error(`Expected ${CHANNELS} channels, received ${metadata.channels}.`);
    }
    const samples = new Float32Array(buffer);
    if (samples.length !== metadata.target_frame_count * CHANNELS) {
      throw new Error("PCM payload length does not match render metadata.");
    }
    const state = this.requireState();
    const sampleBuffer = this.requireSamples();
    const available = this.availableFrames();
    const free = this.capacityFrames - available;
    if (metadata.target_frame_count > free) {
      Atomics.add(state, BROWSER_CLOCK_STATE_OVERRUN_COUNT, 1);
      throw new Error("Browser-clock ring buffer overflowed.");
    }

    const writeCounter = Atomics.load(state, BROWSER_CLOCK_STATE_WRITE_FRAME) >>> 0;
    const writeOffset = writeCounter % this.capacityFrames;
    const firstFrames = Math.min(metadata.target_frame_count, this.capacityFrames - writeOffset);
    const firstSamples = firstFrames * CHANNELS;
    sampleBuffer.set(samples.subarray(0, firstSamples), writeOffset * CHANNELS);
    if (firstFrames < metadata.target_frame_count) {
      sampleBuffer.set(samples.subarray(firstSamples), 0);
    }

    const absoluteWriteStart = this.writeFrameTotal;
    this.writeFrameTotal += metadata.target_frame_count;
    Atomics.store(
      state,
      BROWSER_CLOCK_STATE_WRITE_FRAME,
      (writeCounter + metadata.target_frame_count) >>> 0
    );

    for (const meter of metadata.mixer_meters ?? []) {
      this.pendingMeters.push({ target: absoluteWriteStart + Math.max(0, Math.round((meter.engineSample - metadata.engine_sample_start) * metadata.target_sample_rate / metadata.engine_sample_rate)), levels: meter.levels });
    }
    for (const segment of metadata.timeline_segments ?? []) {
      const start = Math.max(0, Math.min(metadata.target_frame_count, Math.round(segment.target_frame_start)));
      const end = Math.max(start, Math.min(metadata.target_frame_count, Math.round(segment.target_frame_end)));
      if (end <= start) {
        continue;
      }
      this.timeline.push({
        targetFrameStart: absoluteWriteStart + start,
        targetFrameEnd: absoluteWriteStart + end,
        transportSubunitStart: segment.transport_subunit_start,
        transportSubunitEnd: segment.transport_subunit_end
      });
    }
    for (const event of metadata.transport_events ?? []) {
      this.pendingAudibleEvents.push({
        ...event,
        target_frame: absoluteWriteStart + Math.max(0, Math.round(event.target_frame_offset))
      });
    }
    const chunkDurationMs = (metadata.target_frame_count / Math.max(1, metadata.target_sample_rate)) * 1000;
    this.latestRenderTimeRatio =
      chunkDurationMs > 0 ? metadata.telemetry.render_service_time_ms / chunkDurationMs : null;

    const startupHigh = this.claimTargets().high;
    if (!this.startupPrimed && this.availableFrames() >= startupHigh) {
      this.startupPrimed = true;
      Atomics.store(state, BROWSER_CLOCK_STATE_PLAYBACK_ENABLED, 1);
      this.post({ type: "status", status: "primed", error: null });
    }
  }

  private requestRefill(): void {
    const stream = this.streamConfig;
    const settings = this.latencySettings ? this.effectiveSettings() : null;
    if (!stream || !settings || this.socket?.readyState !== WebSocket.OPEN) {
      return;
    }
    this.observeUnderruns();
    const targets = this.queueTargets();
    const available = this.availableFrames();
    let projected = available + this.pendingRenderFrames;
    const framesPerBlock = Math.max(
      1,
      Math.round((stream.ksmps * stream.target_sample_rate) / stream.engine_sample_rate)
    );
    const maxBlocks = Math.min(stream.max_blocks_per_request, settings.maxBlocksPerRequest);
    const requestFrames = maxBlocks * framesPerBlock;
    let refillTarget = targets.high;
    if (this.startupPrimed) {
      const turnaround = latencyMsToFrames(this.sampleRate, this.refillTurnaroundMs);
      const now = performance.now();
      const normalLive = this.previousPlaybackMode === "live" && targets.boost === 0 && !this.stallGuard.recovering(now);
      const adaptive = normalLive && turnaround <= requestFrames;
      const sustained = adaptive && this.stallGuard.sustained(now);
      // Steady pulls can tolerate overlap. Taper their reserve so a small
      // drop in load cannot drain a full queue just before the next burst.
      const settled = normalLive && turnaround < 2 * requestFrames
        ? this.stallGuard.settledReserve(now, this.renderLoad) : null;
      const reserve = settled ?? (adaptive && !sustained ? liveRefillReserve(this.renderLoad) : 1);
      // Start from playable PCM, but count outstanding requests toward the
      // target. Under moderate sustained load a single chunk spans the poll.
      const poll = latencyMsToFrames(this.sampleRate, REFILL_INTERVAL_MS);
      const lead = sustained && this.renderLoad < 0.75
        ? Math.max(poll, requestFrames)
        : poll + Math.max(requestFrames, turnaround);
      if (available >= targets.low + reserve * lead) return;
      refillTarget = targets.low + reserve * (targets.high - targets.low);
    }
    while (projected < refillTarget && this.inFlightRequests < targets.parallel) {
      // Don't turn early refills into a stream of tiny partial requests.
      if (this.startupPrimed && projected >= targets.low && targets.high - projected < requestFrames) {
        return;
      }
      const freeProjected = Math.max(0, this.capacityFrames - projected);
      if (freeProjected < framesPerBlock) {
        return;
      }
      const deficit = Math.max(1, Math.min(targets.high - projected, freeProjected));
      const blocks = Math.max(1, Math.min(maxBlocks, Math.ceil(deficit / framesPerBlock)));
      const estimated = this.dispatchRender(blocks, "steady");
      if (estimated === null) {
        return;
      }
      projected += estimated;
    }
  }

  private requestImmediateRender(): void {
    const stream = this.streamConfig;
    const settings = this.latencySettings ? this.effectiveSettings() : null;
    if (!stream || !settings || this.inFlightInteractiveRequests > 0) {
      return;
    }
    if (this.playbackPolicy.mode(settings, performance.now()) !== "live" ||
        this.availableFrames() + this.pendingRenderFrames >= this.queueTargets().high) return;
    const now = Date.now();
    if (now - this.lastImmediateRenderAt < settings.immediateRenderCooldownMs) {
      return;
    }
    const framesPerBlock = Math.max(1, Math.round((stream.ksmps * stream.target_sample_rate) / stream.engine_sample_rate));
    const freeProjected = this.capacityFrames - this.availableFrames() - this.pendingRenderFrames;
    const blocks = Math.max(
      0,
      Math.min(
        stream.max_blocks_per_request,
        settings.immediateRenderBlocks,
        Math.floor(freeProjected / framesPerBlock)
      )
    );
    if (blocks < 1) {
      return;
    }
    if (this.dispatchRender(blocks, "interactive") !== null) {
      this.inFlightInteractiveRequests += 1;
      this.lastImmediateRenderAt = now;
    }
  }

  private dispatchRender(blockCount: number, priority: RenderPriority): number | null {
    const stream = this.streamConfig;
    if (!stream) {
      return null;
    }
    const requestId = nextRequestId();
    const sentAt = performance.now();
    const estimatedFrames = blockCount * Math.max(
      1,
      Math.round((stream.ksmps * stream.target_sample_rate) / stream.engine_sample_rate)
    );
    try {
      this.sendJson({
        type: "request_render",
        block_count: blockCount,
        request_id: requestId,
        client_perf_ms: sentAt,
        priority
      });
    } catch (error) {
      this.fail(error instanceof Error ? error.message : "Failed to request browser-clock audio.");
      return null;
    }
    this.inFlightRequests += 1;
    this.pendingRenderFrames += estimatedFrames;
    this.pendingRequests.push({ estimatedFrames, priority, requestId, sentAt });
    return estimatedFrames;
  }

  private startTimers(): void {
    this.stopTimers();
    this.refillTimer = self.setInterval(() => this.tick(), REFILL_INTERVAL_MS);
    this.timingTimer = self.setInterval(() => this.sendTimingReport(), TIMING_REPORT_INTERVAL_MS);
    this.clockSyncTimer = self.setInterval(() => this.requestClockSync(), CLOCK_SYNC_INTERVAL_MS);
    this.diagnosticTimer = self.setInterval(() => this.sendDiagnostics(), 500);
    this.requestClockSync();
  }

  private stopTimers(): void {
    for (const timer of [this.refillTimer, this.timingTimer, this.clockSyncTimer, this.diagnosticTimer]) {
      if (timer !== null) {
        self.clearInterval(timer);
      }
    }
    this.refillTimer = null;
    this.timingTimer = null;
    this.clockSyncTimer = null;
    this.diagnosticTimer = null;
  }

  private tick(): void {
    const state = this.stateBuffer;
    if (!state) {
      return;
    }
    const refillEpoch = Atomics.load(state, BROWSER_CLOCK_STATE_REFILL_EPOCH) >>> 0;
    if (refillEpoch !== this.lastRefillEpoch) {
      this.lastRefillEpoch = refillEpoch;
    }
    const previousRead = this.readFrameTotal;
    this.updateReadFrameTotal();
    if (this.previousPlaybackMode === "live" && previousRead > 0) {
      const consumedMs = (this.readFrameTotal - previousRead) * 1000 / this.sampleRate;
      this.stallGuard.observeClock(performance.now(), consumedMs,
        this.availableFrames() > 0 && this.underrunCount() === this.lastUnderrunCount);
    }
    this.updatePlaybackTransport();
    this.drainAudibleEvents();
    if (performance.now() - this.lastMeterPost >= 1000 / 15) {
      let latest: typeof this.pendingMeters[number] | undefined;
      while (this.pendingMeters[0]?.target <= this.readFrameTotal) latest = this.pendingMeters.shift();
      if (latest) { this.post({ type: "mixer_meters", levels: latest.levels }); this.lastMeterPost = performance.now(); }
    }
    this.requestRefill();
  }

  private updateReadFrameTotal(): void {
    const current = Atomics.load(this.requireState(), BROWSER_CLOCK_STATE_READ_FRAME) >>> 0;
    const delta = unsignedCounterDistance(current, this.lastReadCounter);
    if (delta <= this.capacityFrames) {
      this.readFrameTotal += delta;
    }
    this.lastReadCounter = current;
  }

  private updatePlaybackTransport(): void {
    while (this.timeline.length > 0 && this.readFrameTotal >= this.timeline[0].targetFrameEnd) {
      const consumed = this.timeline.shift();
      if (consumed) {
        Atomics.store(
          this.requireState(),
          BROWSER_CLOCK_STATE_TRANSPORT_SUBUNIT,
          Math.max(0, Math.floor(consumed.transportSubunitEnd)) >>> 0
        );
      }
    }
    const segment = this.timeline[0];
    if (!segment) {
      return;
    }
    const span = Math.max(1, segment.targetFrameEnd - segment.targetFrameStart);
    const progress = Math.max(0, Math.min(1, (this.readFrameTotal - segment.targetFrameStart) / span));
    const transport = segment.transportSubunitStart + progress * (segment.transportSubunitEnd - segment.transportSubunitStart);
    Atomics.store(
      this.requireState(),
      BROWSER_CLOCK_STATE_TRANSPORT_SUBUNIT,
      Math.max(0, Math.floor(transport)) >>> 0
    );
    Atomics.add(this.requireState(), BROWSER_CLOCK_STATE_TRANSPORT_VERSION, 1);
  }

  private drainAudibleEvents(): void {
    while (this.pendingAudibleEvents.length > 0 && this.pendingAudibleEvents[0].target_frame <= this.readFrameTotal + 1) {
      const event = this.pendingAudibleEvents.shift();
      if (event) {
        this.readyVisualEvents.push(event);
      }
    }
    if (this.readyVisualEvents.length > MAX_READY_VISUAL_EVENTS) {
      this.readyVisualEvents = coalesceAudibleTransportEvents(this.readyVisualEvents).slice(
        -MAX_READY_VISUAL_EVENTS
      );
    }
    this.flushVisualEvents();
  }

  private flushVisualEvents(): void {
    if (this.visualUpdateInFlight || this.readyVisualEvents.length === 0) {
      return;
    }
    const events = this.readyVisualEvents;
    this.readyVisualEvents = [];
    const delivered = coalesceAudibleTransportEvents(events);
    this.visualUpdateInFlight = true;
    this.post({ type: "audible_events", events: delivered });
  }

  private sendTimingReport(): void {
    if (!this.streamConfig) {
      return;
    }
    const syncFresh = performance.now() - this.latestClockSyncAt <= CLOCK_SYNC_MAX_AGE_MS;
    this.sendJson({
      type: "timing_report",
      client_perf_ms: performance.now(),
      audio_context_time_s: this.readFrameTotal / Math.max(1, this.sampleRate),
      queued_frames: this.availableFrames(),
      sample_rate: this.sampleRate,
      pending_render_frames: this.pendingRenderFrames,
      underrun_count: this.underrunCount(),
      clock_sync_offset_ns: syncFresh ? this.latestClockOffsetNs : null,
      clock_sync_rtt_ms: syncFresh ? this.latestClockRttMs : null
    });
  }

  private requestClockSync(): void {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return;
    }
    const requestId = nextRequestId();
    this.pendingClockSync.add(requestId);
    this.sendJson({
      type: "clock_sync",
      request_id: requestId,
      client_send_perf_ms: performance.now()
    });
  }

  private handleClockSync(message: BrowserClockClockSyncMessage): void {
    if (!this.pendingClockSync.delete(message.request_id)) {
      return;
    }
    const receiveMs = performance.now();
    const clientSendNs = Math.round(message.client_send_perf_ms * 1_000_000);
    const clientReceiveNs = Math.round(receiveMs * 1_000_000);
    const processingNs = Math.max(0, message.server_sent_monotonic_ns - message.server_received_monotonic_ns);
    const roundTripNs = Math.max(0, clientReceiveNs - clientSendNs - processingNs);
    this.latestClockOffsetNs = Math.round(
      ((message.server_received_monotonic_ns - clientSendNs) +
        (message.server_sent_monotonic_ns - clientReceiveNs)) /
        2
    );
    this.latestClockRttMs = roundTripNs / 1_000_000;
    this.latestClockSyncAt = receiveMs;
  }

  private sendDiagnostics(): void {
    const settings = this.requireSettings();
    const mode = this.playbackPolicy.mode(settings, performance.now());
    const targets = this.queueTargets();
    const blockFrames = this.streamConfig
      ? Math.ceil(this.streamConfig.ksmps * this.sampleRate / this.streamConfig.engine_sample_rate) : 128;
    if (this.availableFrames() + this.pendingRenderFrames <= targets.high + blockFrames) this.drainingToLive = false;
    const diagnostics: BrowserClockWorkerDiagnostics = {
      playbackMode: settings.playbackMode,
      playbackState: this.drainingToLive ? "switching_to_live" : mode,
      sampleRate: this.sampleRate,
      queuedFrames: this.availableFrames(),
      lowWaterFrames: targets.low,
      highWaterFrames: targets.high,
      pendingRenderFrames: this.pendingRenderFrames,
      underrunCount: this.underrunCount(),
      overrunCount: this.stateBuffer
        ? Atomics.load(this.stateBuffer, BROWSER_CLOCK_STATE_OVERRUN_COUNT) >>> 0
        : 0,
      renderTimeRatio: this.latestRenderTimeRatio
    };
    this.post({ type: "diagnostics", diagnostics });
  }

  private observeUnderruns(): void {
    const settings = this.latencySettings;
    if (!settings) {
      return;
    }
    const current = this.underrunCount();
    if (current > this.lastUnderrunCount) {
      const delta = current - this.lastUnderrunCount;
      const perUnderrun = latencyMsToFrames(this.sampleRate, settings.underrunRecoveryBoostMs);
      const maximum = latencyMsToFrames(this.sampleRate, settings.maxUnderrunBoostMs);
      this.underrunBoostFrames = Math.min(maximum, this.underrunBoostFrames + delta * perUnderrun);
      this.underrunRecoveryUntil = Date.now() + REFILL_RECOVERY_WINDOW_MS;
      this.lastUnderrunCount = current;
      return;
    }
    if (this.underrunBoostFrames > 0 && Date.now() >= this.underrunRecoveryUntil) {
      this.underrunBoostFrames = 0;
    }
  }

  private effectiveSettings(): BrowserClockLatencySettings {
    const settings = this.requireSettings();
    const mode = this.playbackPolicy.mode(settings, performance.now());
    if (mode !== this.previousPlaybackMode) {
      this.drainingToLive = mode === "live" && this.previousPlaybackMode === "listening";
      this.stallGuard = new LiveStallGuard();
      this.previousPlaybackMode = mode;
    }
    return playbackLatencySettings(settings, mode);
  }

  private claimTargets(settings = this.effectiveSettings()): { low: number; high: number } {
    const requestedLow = this.clampFrames(latencyMsToFrames(this.sampleRate, settings.startupLowWaterMs));
    const high = this.clampFrames(Math.min(latencyMsToFrames(this.sampleRate, 2000),
      Math.max(requestedLow + 2048, latencyMsToFrames(this.sampleRate, settings.startupHighWaterMs))));
    const low = Math.min(requestedLow, high - 1);
    return { low, high };
  }

  private queueTargets(): { low: number; high: number; parallel: number; boost: number } {
    const settings = this.effectiveSettings();
    if (!this.startupPrimed) {
      const startup = this.claimTargets();
      return {
        boost: this.underrunBoostFrames,
        low: this.clampFrames(startup.low + this.underrunBoostFrames),
        high: this.clampFrames(startup.high + this.underrunBoostFrames),
        parallel: this.underrunBoostFrames > 0
          ? settings.recoveryMaxParallelRequests
          : settings.startupMaxParallelRequests
      };
    }
    const extra = this.stallGuard.extraMs(performance.now(), settings);
    const boost = Math.max(this.underrunBoostFrames, latencyMsToFrames(this.sampleRate, extra));
    const low = this.clampFrames(latencyMsToFrames(this.sampleRate, settings.steadyLowWaterMs) + boost);
    const high = this.clampFrames(
      Math.max(low + 1024, latencyMsToFrames(this.sampleRate, settings.steadyHighWaterMs) + boost)
    );
    return {
      low,
      high,
      boost,
      parallel: this.underrunBoostFrames > 0
        ? settings.recoveryMaxParallelRequests
        : settings.steadyMaxParallelRequests
    };
  }

  private clampFrames(frames: number): number {
    return Math.max(1024, Math.min(Math.max(1024, this.capacityFrames - 4096), Math.round(frames)));
  }

  private availableFrames(): number {
    if (!this.stateBuffer) {
      return 0;
    }
    const read = Atomics.load(this.stateBuffer, BROWSER_CLOCK_STATE_READ_FRAME) >>> 0;
    const write = Atomics.load(this.stateBuffer, BROWSER_CLOCK_STATE_WRITE_FRAME) >>> 0;
    return availableRingFrames(read, write, this.capacityFrames);
  }

  private underrunCount(): number {
    return this.stateBuffer
      ? Atomics.load(this.stateBuffer, BROWSER_CLOCK_STATE_UNDERRUN_COUNT) >>> 0
      : 0;
  }

  private sendJson(payload: object): void {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      throw new Error("Browser-clock controller socket is not connected.");
    }
    this.socket.send(JSON.stringify(payload));
  }

  private fail(message: string): void {
    // Tear down the socket before reporting the failure.  Clearing sessionId
    // first also prevents the resulting close event from recursively failing.
    this.disconnect(false);
    this.post({ type: "error", message });
    this.post({ type: "status", status: "error", error: message });
  }

  private post(message: BrowserClockWorkerToMainMessage): void {
    self.postMessage(message);
  }

  private requireState(): Uint32Array {
    if (!this.stateBuffer) {
      throw new Error("Browser-clock state buffer is not initialized.");
    }
    return this.stateBuffer;
  }

  private requireSamples(): Float32Array {
    if (!this.sampleBuffer) {
      throw new Error("Browser-clock sample buffer is not initialized.");
    }
    return this.sampleBuffer;
  }

  private requireSettings(): BrowserClockLatencySettings {
    if (!this.latencySettings) {
      throw new Error("Browser-clock latency settings are not initialized.");
    }
    return this.latencySettings;
  }
}

const runtime = new BrowserClockWorkerRuntime();

self.onmessage = (event: MessageEvent<BrowserClockMainToWorkerMessage>) => {
  runtime.handleMessage(event.data);
};
