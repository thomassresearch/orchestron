// Optional probe around the unmodified worker. Replies arrive in render order.
import "./worker.js";

let rows, state, sent = 0, received = 0;
self.addEventListener("message", ({ data }) => {
  if (data.type === "connect") {
    rows = new Float64Array(data.traceBuffer);
    state = new Uint32Array(data.stateBuffer);
  }
});

function sample(offset) {
  rows[offset] = performance.timeOrigin + performance.now();
  for (let i = 0; i < 3; i++) rows[offset + i + 1] = Atomics.load(state, i);
}

const send = WebSocket.prototype.send;
let listening = false;
WebSocket.prototype.send = function (payload) {
  if (!listening) {
    listening = true;
    // Production onmessage is registered first and publishes PCM synchronously.
    this.addEventListener("message", ({ data }) => {
      if (data instanceof ArrayBuffer) sample(8 * received++ + 4);
    });
  }
  if (typeof payload === "string" && JSON.parse(payload).type === "request_render") {
    sample(8 * sent++);
  }
  return send.call(this, payload);
};
