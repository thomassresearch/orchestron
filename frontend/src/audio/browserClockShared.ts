import type { AudibleBrowserClockTransportEvent } from "./browserClockWorkerProtocol";

// The producer and consumer address frames by counter % capacity. Capacity must
// divide 2**32 so the next frame has the same address when a Uint32 wraps.
export function pcmRingCapacity(sampleRate: number): number {
  const minimumFrames = Math.max(16_384, Math.ceil(sampleRate * 6));
  return 2 ** Math.ceil(Math.log2(minimumFrames));
}

export function unsignedCounterDistance(current: number, previous: number): number {
  return (current - previous) >>> 0;
}

export function availableRingFrames(readCounter: number, writeCounter: number, capacityFrames: number): number {
  const available = unsignedCounterDistance(writeCounter >>> 0, readCounter >>> 0);
  return available <= Math.max(0, capacityFrames) ? available : 0;
}

export function mapSourceSampleToTargetFrame(
  engineSample: number,
  engineSampleStart: number,
  engineSampleEnd: number,
  targetFrameCount: number
): number {
  const sourceFrames = Math.max(1, Math.round(engineSampleEnd) - Math.round(engineSampleStart));
  const targetFrames = Math.max(1, Math.round(targetFrameCount));
  const sourceOffset = Math.max(0, Math.min(sourceFrames, Math.round(engineSample) - Math.round(engineSampleStart)));
  return Math.max(0, Math.min(targetFrames, Math.round((sourceOffset * targetFrames) / sourceFrames)));
}

export function translateEpochTimestampToPerformanceTime(
  epochTimestampMs: number,
  targetTimeOriginMs: number
): number {
  return epochTimestampMs - targetTimeOriginMs;
}

export function coalesceAudibleTransportEvents(
  events: AudibleBrowserClockTransportEvent[]
): AudibleBrowserClockTransportEvent[] {
  let lastStepIndex = -1;
  let lastArpeggiatorIndex = -1;
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].kind === "step" && lastStepIndex < 0) {
      lastStepIndex = index;
    }
    if (events[index].kind === "arpeggiators" && lastArpeggiatorIndex < 0) {
      lastArpeggiatorIndex = index;
    }
  }
  return events.filter((event, index) => (
    (event.kind !== "step" || index === lastStepIndex) &&
    (event.kind !== "arpeggiators" || index === lastArpeggiatorIndex)
  ));
}
