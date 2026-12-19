import {join} from "node:path";
import {describePack} from "./pack.js";
import {transfer} from "./transfer.js";
import {runWorker} from "./util.js";

// A single render slot per controller. A newer revision invalidates an in-flight job.
export function createQueue({getPack, hostId, connected, root, staticDir, send, warn, build = transfer}) {
  const deferred = new Set();
  const states = new Map(), waiting = new Map();
  let running, stopped = false;
  const status = id => states.get(id) ?? {
    packId: id, state: "idle", revision: "", available: false, detail: "",
  };
  function enqueue(id, force = false) {
    if (stopped) return status(id);
    const previous = status(id);
    const host = hostId();
    let spec, error;
    try { spec = describePack(getPack(id)); } catch (e) { error = e.message; }
    const revision = spec?.revision ?? "";
    const key = host + ":" + revision;
    const blocked = error || (!spec ? "No exported prototypes" :
      !Number.isSafeInteger(host) ? "No graphics host selected" : "");
    const same = previous.revision === revision;
    // Keep explicit rebuilds across an offline interval, even if a cached index is valid.
    if (!same || blocked) deferred.delete(id);
    force ||= deferred.has(id);
    const existing = waiting.get(id) ?? (running?.state === previous ? running : undefined);
    if (!blocked && same && existing?.key === key) {
      existing.force ||= force;
      return previous;
    }
    if (!blocked && same && !force && previous.state === "ready") return previous;

    const state = {packId: id, revision, available: same && previous.available,
      state: blocked ? "unavailable" : "queued", detail: blocked};
    states.set(id, state);
    waiting.delete(id);
    if (!blocked) {
      waiting.set(id, {host, spec, state, key, force});
      if (!running) void drain();
    }
    return state;
  }
  async function drain() {
    while (!stopped && waiting.size) {
      const [id, job] = waiting.entries().next().value;
      waiting.delete(id);
      running = job;
      const {state, spec, host} = job;
      const directory = join(root, String(id));
      const current = () => !stopped && states.get(id) === state && hostId() === host
        && describePack(getPack(id))?.revision === spec.revision;
      try {
        state.state = "checking";
        if (!state.available) {
          try {
            await runWorker({verify: true, directory, spec});
            state.available = true;
          } catch { /* Missing or invalid catalogs are rebuilt. */ }
        }
        if (!current()) continue;
        if (job.force || !state.available) {
          if (!connected(host)) {
            if (job.force) deferred.add(id);
            state.state = "waiting";
            state.detail = "Graphics host offline";
            continue;
          }
          deferred.delete(id);
          state.state = "building";
          await build({spec, directory, staticDir, current, send: req => send(host, req)});
        }
        if (current()) Object.assign(state, {state: "ready", available: true});
      } catch (error) {
        if (!stopped && states.get(id) === state) {
          Object.assign(state, {state: "failed", detail: error.message.slice(0, 300)});
          warn("Pack " + id + " graphics build failed. " + state.detail);
        }
      } finally {
        running = undefined;
      }
    }
  }
  return {enqueue, status, stop() { stopped = true; waiting.clear(); }};
}
