// Observe the production worklet downstream. Only consumed frames enter the PCM comparison.
// The production underrun counter independently includes partial and empty callbacks.
class Capture extends AudioWorkletProcessor {
  constructor({processorOptions: {stateBuffer, capture, boundaries}}) {
    super();
    this.state = new Uint32Array(stateBuffer);
    this.capture = new Float32Array(capture);
    this.boundaries = boundaries;
    this.cursor = 0;
    this.marks = [];
    this.missing = 0;
  }

  process(inputs) {
    if (!Atomics.load(this.state, 4)) return true;
    const read = Atomics.load(this.state, 0);
    const frames = read - this.cursor;
    const [left, right] = inputs[0];
    const end = this.capture.length / 2;
    this.missing += left.length - frames;
    for (let i = 0; i < Math.min(frames, end - this.cursor); ++i) {
      this.capture[2 * (this.cursor + i)] = left[i];
      this.capture[2 * (this.cursor + i) + 1] = right[i];
    }
    this.cursor = read;
    if (this.cursor >= this.boundaries[this.marks.length]) {
      this.marks.push({read, underruns: Atomics.load(this.state, 2),
        overruns: Atomics.load(this.state, 5), missingFrames: this.missing});
      if (this.cursor >= end) {
        this.port.postMessage(this.marks);
        return false;
      }
    }
    return true;
  }
}
registerProcessor("dx7-capture", Capture);
