import {describePack} from "./pack.js";
import {transfer} from "./transfer.js";
import {runWorker} from "./util.js";

// A single render slot per controller. A newer revision invalidates an in-flight job.
export function createQueue({getPack, getInputs, hostId, connected, directory, send, warn,
  build = transfer, onPublish, onChange}) {
  const describe = id => describePack(getPack(id), getInputs?.());
  const deferred = new Set();
  const published = new Map();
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
    try { spec = describe(id); } catch (e) { error = e.message; }
    const revision = spec?.revision ?? "";
    const key = host + ":" + revision;
    const blocked = error || (!spec ? "Only the controller default mod pack is supported" :
      !Number.isSafeInteger(host) ? "No catalog build host selected" : "");
    const same = previous.revision === revision;
    // Keep explicit rebuilds across an offline interval, even if a cached index is valid.
    if (!same || blocked) deferred.delete(id);
    force ||= deferred.has(id);
    const existing = waiting.get(id) ?? (running?.state === previous ? running : undefined);
    if (!blocked && same && existing?.key === key && !existing.finished) {
      existing.force ||= force;
      return previous;
    }
    if (!blocked && same && !force && previous.state === "ready") return previous;

    if ((blocked || !same) && published.delete(id)) onChange?.(id);
    const state = {packId: id, revision, available: published.has(id),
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
      const current = () => !stopped && states.get(id) === state && hostId() === host
        && describe(id)?.revision === spec.revision;
      function publish(fingerprint, finished = true) {
        if (!current()) return;
        const previous = published.get(id);
        const snapshot = previous?.fingerprint === fingerprint ? previous :
          Object.freeze({packId: id, revision: spec.revision, directory, fingerprint});
        published.set(id, snapshot);
        state.available = true;
        if (finished) {
          job.finished = true;
          state.state = "ready";
          state.detail = "";
        }
        if (snapshot !== previous) onChange?.(id);
        onPublish?.(snapshot);
      }
      try {
        state.state = "checking";
        if (!state.available) {
          let verified;
          try {
            verified = await runWorker({verify: true, directory, spec});
          } catch { /* Missing or invalid catalogs are rebuilt. */ }
          if (verified) publish(verified.fingerprint, !job.force);
        }
        if (!current()) continue;
        if (job.force || !state.available) {
          if (!connected(host)) {
            if (job.force) deferred.add(id);
            state.state = "waiting";
            state.detail = "Catalog build host offline";
            continue;
          }
          deferred.delete(id);
          state.state = "building";
          await build({spec, directory, current, publish, send: req => send(host, req)});
        }
      } catch (error) {
        if (job.finished) {
          warn("Pack " + id + " catalog cleanup failed. " + error.message);
        } else if (!stopped && states.get(id) === state) {
          Object.assign(state, {state: "failed", detail: error.message.slice(0, 300)});
          warn("Pack " + id + " catalog build failed. " + state.detail);
        }
      } finally {
        running = undefined;
      }
    }
  }
  function catalog(id) {
    const snapshot = published.get(id);
    if (!snapshot || !Number.isSafeInteger(hostId())) return undefined;
    // Pack, startup settings and mod changes enter through the controller hooks.
    // Keep freshness checks independent of the number of enabled mods.
    const pack = getPack(id);
    if (pack && !pack.isDeleted && states.get(id)?.revision === snapshot.revision) return snapshot;
  }
  function invalidate(snapshot) {
    const id = snapshot.packId;
    if (published.get(id) !== snapshot) return;
    published.delete(id);
    const state = status(id);
    state.available = false;
    if (state.state === "ready") state.state = "failed";
    state.detail = "Published catalog failed validation";
    onChange?.(id);
  }
  return {enqueue, status, catalog, invalidate, stop() {
    stopped = true;
    waiting.clear();
    for (const id of published.keys()) {
      published.delete(id);
      onChange?.(id);
    }
  }};
}
