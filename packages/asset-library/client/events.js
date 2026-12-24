import {setTimeout as delay} from "node:timers/promises";

/** @type {typeof import("../index.js").serviceParts} */
export const serviceParts = Object.freeze(["dashboard", "selections", "sources"]);

/** @type {import("./remote.js").ServiceChange} */
const everything = Object.freeze({parts: serviceParts});

// The service gives a sign of life every two seconds. One that froze or vanished closes nothing, so without this
// limit its silence would look like a service where nothing changes.
const silenceMs = 5_000;
// The wait before another attempt starts with this and doubles, up to `pollMs`.
const firstWaitMs = 100;

// An unknown part belongs to a newer service. What can't be understood could mean anything, so it counts for everything.
/** @returns {import("./remote.js").ServiceChange | undefined} */
function parse(text) {
  /** @type {any} */
  let change;
  try { change = JSON.parse(text); } catch { return everything; }
  if (!Array.isArray(change?.parts)) return everything;
  const parts = serviceParts.filter(part => change.parts.includes(part));
  if (!parts.length) return undefined;
  return Array.isArray(change.selections) && parts.includes("selections") ? {parts, selections: change.selections} : {parts};
}

// One connection for all listeners, for as long as there is one. Whenever a change could have been missed, everything
// counts as changed, so nobody needs to know how the connection is doing.
/** @param {ReturnType<typeof import("./transport.js").transport>} io @param {number} pollMs */
export function follow(io, pollMs) {
  const listeners = new Set();
  let told = false, stop = new AbortController();

  function tell(change) {
    told = true;
    for (const listener of listeners) listener(change);
  }

  async function run(signal) {
    let failures = 0;
    while (!signal.aborted) {
      const started = performance.now();
      let heard = false;
      const end = await io.stream("events", silenceMs, signal, line => {
        if (!line.startsWith("data:")) return;
        heard = true;
        const change = parse(line.slice("data:".length));
        if (change) tell(change);
      });
      if (signal.aborted) return;
      // The next connection starts with everything. Without one, reading is the only way to notice an outage. A proxy
      // can also close every connection before the first message, and then nothing would ever be heard.
      if (end !== "closed" || !heard) tell(everything);
      const lasted = performance.now() - started;
      if (lasted >= pollMs) failures = 0;
      // Nobody can announce that a service is back, so try again. Wait longer after each failure, but a service that
      // refuses is probably an older one, and that is asked every `pollMs` as before.
      const waitMs = end === "refused" ? pollMs : Math.min(pollMs, firstWaitMs * 2 ** failures++);
      await delay(Math.max(0, waitMs - lasted), undefined, {signal, ref: false}).catch(() => {});
    }
  }

  return {
    add(listener) {
      // The same function can listen twice.
      const item = change => listener(change);
      listeners.add(item);
      if (listeners.size === 1) {
        stop = new AbortController();
        told = false;
        void run(stop.signal);
      } else if (told) {
        // It comes too late for the first message.
        queueMicrotask(() => { if (listeners.has(item)) item(everything); });
      }
      return () => {
        if (listeners.delete(item) && !listeners.size) stop.abort();
      };
    },
    close() {
      listeners.clear();
      stop.abort();
    },
  };
}
