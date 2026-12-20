// The Score keyboard can play a pitch before a Singer has lyrics, audio or a session.
// Higher partials fade sooner than the fundamental, like a damped piano string.
const partials = [
  // Frequency ratio, peak gain, decay in seconds
  [1, 0.16, 5],
  [2.003, 0.068, 2.2],
  [3.009, 0.034, 1.5],
  [4.02, 0.017, 0.8]
];

export class PianoPreview {
  private context?: AudioContext;

  async play(pitch: number, released: Promise<void>) {
    if (!this.context || this.context.state === "closed") {
      this.context = new AudioContext({ latencyHint: "interactive" });
    }
    const context = this.context;
    if (context.state !== "running") {
      // Never play a key later if it was released while audio was blocked.
      const ready = await Promise.race([context.resume().then(() => true), released.then(() => false)]);
      if (!ready) return;
    }

    const output = context.createGain();
    output.connect(context.destination);
    const start = context.currentTime;
    const fundamental = 440 * 2 ** ((pitch - 69) / 12);
    const strings: OscillatorNode[] = [];
    for (const [ratio, level, decay] of partials) {
      const frequency = fundamental * ratio;
      if (frequency >= context.sampleRate / 2) break;
      const tone = context.createOscillator();
      tone.frequency.value = frequency;
      const amplitude = context.createGain();
      amplitude.gain.setValueAtTime(0, start);
      amplitude.gain.linearRampToValueAtTime(level, start + 0.005);
      amplitude.gain.exponentialRampToValueAtTime(0.00001, start + decay);
      tone.connect(amplitude).connect(output);
      tone.start(start);
      tone.stop(start + decay);
      strings.push(tone);
    }

    await released;
    // Let even a quick tap finish its attack. Fade on a separate gain to leave
    // each partial's natural decay intact and avoid discontinuities at key-up.
    const damp = Math.max(start + 0.025, context.currentTime);
    output.gain.setTargetAtTime(0, damp, 0.016);
    for (const tone of strings) tone.stop(damp + 0.12);
  }

  close() {
    void this.context?.close().catch(() => undefined);
    this.context = undefined;
  }
}
