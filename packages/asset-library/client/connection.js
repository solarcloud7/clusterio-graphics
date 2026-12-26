import {randomUUID} from "node:crypto";
import {digest} from "../reader/internal.js";
import {createPack, createSnapshot} from "../reader/selection.js";
import {coded, failure, hasCode, invalid, networkCode, statusCode} from "../errors.js";

/** @type {typeof import("../index.js").packStates} */
export const packStates = Object.freeze([
  "unavailable", "checking", "waiting", "acquiring", "resolving", "resolved", "ready", "incomplete", "failed",
  "incompatible", "unknown",
]);

// These two work without an offer. The plugin was called "graphics" before.
const names = ["asset_library", "graphics"];
const reads = ["openSnapshot", "openReader"], methods = ["catalog", "onCatalogChanged", ...reads];
const has = (library, key) => typeof library?.[key] === "function";

// Hold up the start of the consumer only this long. A library that takes longer to load arrives as a change.
const startMs = 30_000, loadMs = 10 * 60_000;

// A plugin offers the library as `assetLibraryProvider`. One with a known name can be the library itself.
function offered(name, api) {
  const offer = api?.assetLibraryProvider;
  if (methods.some(key => has(offer, key))) return offer;
  if (names.includes(name)) return api;
}

function flaw(library) {
  if (!library) return "did not load";
  const missing = ["catalog", "onCatalogChanged"].filter(key => !has(library, key));
  if (!reads.some(key => has(library, key))) missing.push("openSnapshot");
  return missing.length ? "lacks " + missing.join(" and ") : undefined;
}

// Says whether the task was done in time. It goes on in any case.
async function within(ms, task) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(resolve, ms, false); });
  try { return await Promise.race([task.then(() => true), late]); } finally { clearTimeout(timer); }
}

function resolve(controller, kind, id, provider) {
  const principal = controller.config.get("controller.default_mod_pack_id");
  let packId = kind === "principal" ? principal : id;
  if (kind === "instance") {
    const instance = controller.instances.get(id);
    if (!instance || instance.isDeleted || instance.status === "deleted") return {};
    packId = instance.config.get("factorio.mod_pack_id") ?? principal;
  }
  if (!Number.isSafeInteger(packId)) return {};
  if (packId !== principal) return {packId};
  const pack = controller.modPacks.get(packId);
  if (!pack || pack.isDeleted) return {packId};
  const publication = provider?.catalog(packId);
  // Refuse mismatched provider output even if the names exist in both packs.
  return {packId, exists: true, publication: publication?.packId === packId ? publication : undefined};
}

function same(a, b) {
  return a.packId === b.packId && a.exists === b.exists && a.publication === b.publication;
}

export async function connect({controller, plugin, plugins, logger}) {
  const warn = error => logger?.warn("Asset Library: " + error);
  const name = "asset-library-" + randomUUID();
  // Keep generations for snapshots across removal and restoration. The connection
  // does not retain readers for these watches.
  const detach = [], watches = new Map();
  let closed = false, searching = false, provider, chosen, problem;
  await discover().catch(warn);
  function check() {
    if (closed) throw failure("CLOSED", "Asset Library connection closed");
  }

  async function look(name) {
    try {
      const library = offered(name, await plugins.waitFor(name, loadMs));
      if (closed || !library && !names.includes(name)) return;
      const wrong = flaw(library);
      if (!provider) return wrong ? refuse(name, wrong) : follow(name, library);
      if (!wrong) warn("Two plugins offer the Asset Library. Using " + chosen + " and not " + name + ".");
    } catch (error) { if (!provider && !closed) refuse(name, "failed", error); }
  }

  function follow(name, library) {
    const unsubscribe = library.onCatalogChanged(refreshAll);
    if (typeof unsubscribe !== "function") return refuse(name, "gave no way to unsubscribe from onCatalogChanged");
    provider = library;
    chosen = name;
    detach.push(unsubscribe);
    try { refreshAll(); } catch (error) { warn(error); }
  }

  // A consumer can show the reason to anyone. The error of another plugin stays in the log.
  function refuse(name, wrong, error) {
    problem = "The plugin " + name + " " + wrong + ".";
    warn("Catalog provider unavailable. " + problem + (error ? " " + error : ""));
  }

  // Plugins load at the same time. A plugin that waited here for every other one would also wait for itself,
  // so only a known name can hold up its start. An offer by another plugin arrives as a change.
  async function discover() {
    if (!plugins) return;
    const known = names.find(name => plugins.checkEnabled(name));
    const others = (controller.pluginInfos ?? []).filter(({name, controllerEntrypoint}) =>
      controllerEntrypoint && !names.includes(name) && name !== plugin?.name && plugins.checkEnabled(name));
    searching = true;
    const first = known ? look(known) : Promise.resolve();
    const search = first.then(() => provider || closed ? undefined : Promise.all(others.map(({name}) => look(name))))
      .finally(() => { searching = false; });
    const done = await within(startMs, others.every(info => controller.loadedPlugins?.has(info)) ? search : first);
    if (!done && known) refuse(known, "is still loading. Its artwork appears when it is ready");
  }

  function open(kind, id) {
    check();
    if (kind !== "principal" && !Number.isSafeInteger(id)) throw invalid("Invalid " + kind + " ID");
    const pack = createPack(() => watch(kind, id).snapshot(), listener => {
      if (typeof listener !== "function") throw invalid("Expected a listener");
      return watch(kind, id).onChange(listener);
    });
    return Object.freeze({...pack, async status() {
      try { return status(kind, id); } catch (error) { throw explain(error); }
    }});
  }

  // Ask the plugin each time. Its state can change while the artwork stays the same.
  /** @returns {import("../index.js").PackAvailability} */
  function status(kind, id) {
    check();
    const {packId, exists, publication} = resolve(controller, kind, id, provider);
    /** @type {(reason: string) => import("../index.js").PackAvailability} */
    const without = reason => ({packId, state: "unavailable", available: false, reason});
    if (!provider && searching) return {...without(problem ?? "The plugins of the controller are still loading."), state: "checking"};
    if (!provider) return without(problem ?? "No plugin offers the Asset Library.");
    if (packId === undefined) return without(kind === "instance" ? "This instance does not exist or has no mod pack." : "No mod pack is selected.");
    if (!exists && packId === controller.config.get("controller.default_mod_pack_id")) return without("This mod pack does not exist.");
    const {state, detail} = provider.status?.(packId) ?? {state: "unknown", detail: "The plugin does not report its state."};
    return {packId, state: packStates.includes(state) ? state : "unknown", available: !!publication, reason: detail || undefined};
  }

  // The service client gives each error a code. The plugin's own errors have none, and neither has a plugin
  // from before there were codes.
  function explain(error, replaced = false) {
    // The plugin ends its session when the address of the service changes. This connection stays open.
    const ended = !closed && (error?.code === "CLOSED" || error?.name === "AbortError");
    if (hasCode(error) && !ended) return error;
    const code = closed ? "CLOSED" : replaced ? "STALE" : ended ? "SERVICE_UNAVAILABLE"
      : networkCode(error) ?? statusCode(error?.status);
    if (!ended && Object.isExtensible(error)) return coded(code, error);
    return failure(code, ended ? "The plugin closed its connection to the service" : String(error?.message ?? error), {cause: error});
  }

  function watch(kind, id) {
    check();
    const key = kind + ":" + id;
    const existing = watches.get(key);
    if (existing) return existing;

    const listeners = new Set();
    let state, pinned = false;
    function read() {
      try { return resolve(controller, kind, id, provider); } catch (error) { throw explain(error); }
    }
    function refresh() {
      check();
      const next = read();
      if (state && same(state, next)) return state;
      // A generation distinguishes removal and restoration of identical bytes.
      const identity = digest(JSON.stringify([key, next.packId, next.exists,
        next.publication?.revision, next.publication?.fingerprint, randomUUID()]));
      state = {...next, identity};
      for (const listener of [...listeners]) {
        try { Promise.resolve(listener()).catch(warn); } catch (error) { warn(error); }
      }
      return state;
    }
    async function snapshot() {
      pinned = true;
      let captured;
      try { captured = refresh(); } catch (error) { throw explain(error); }
      const isReplaced = () => {
        // Without an answer, the caller still gets the error of the read and not this one.
        try { return !same(captured, read()); } catch { return false; }
      };
      const assertCurrent = () => {
        if (refresh() !== captured) throw failure("STALE", "Stale asset snapshot");
      };
      async function answer(ask) {
        try { return await ask(); } catch (error) {
          // Compare without a refresh. The caller gets this error before listeners hear of a change.
          throw explain(error, isReplaced());
        }
      }
      // An image downloads its pixels later, so it can fail later too.
      const picture = image => image && Object.freeze({...image,
        toPNG: () => answer(image.toPNG), toRGBA: () => answer(image.toRGBA)});
      const {packId, identity, publication} = captured;
      const source = await answer(async () => publication && provider.openSnapshot ? provider.openSnapshot(publication)
        : createSnapshot({packId, identity, assertCurrent, reader: publication && await provider.openReader(publication)}));
      assertCurrent();
      // The controller-facing compatibility API protects a current approval.
      // Long-running jobs pin directly through connectService instead.
      const guarded = method => async value => {
        assertCurrent();
        const result = await answer(() => source[method](value));
        assertCurrent();
        return result;
      };
      const pictured = ask => async query => picture(await ask(query));
      const icons = guarded("getIcons");
      return Object.freeze({
        packId, identity, assertCurrent,
        get definitionIdentity() { assertCurrent(); return structuredClone(source.definitionIdentity); },
        getIcon: pictured(guarded("getIcon")), getSignalIcon: pictured(guarded("getSignalIcon")),
        listIcons: guarded("listIcons"), getInventory: guarded("getInventory"),
        ...(has(source, "getIconMenu") && {getIconMenu: guarded("getIconMenu")}),
        ...(has(source, "getIcons") && {getIcons: async queries => (await icons(queries)).map(picture)}),
      });
    }
    function onChange(listener) {
      refresh();
      listeners.add(listener);
      return () => {
        if (listeners.delete(listener) && !listeners.size && !pinned) watches.delete(key);
      };
    }
    const entry = {refresh, snapshot, onChange, listeners};
    watches.set(key, entry);
    return entry;
  }

  function refreshAll() {
    if (closed) return;
    for (const watch of watches.values()) watch.refresh();
  }

  async function close() {
    if (closed) return;
    closed = true;
    for (const remove of detach.splice(0)) remove();
    for (const watch of watches.values()) watch.listeners.clear();
    watches.clear();
  }
  try {
    function attach(event, listener) {
      const hook = controller.hooks?.[event];
      if (!hook) return;
      hook.attach(name, listener);
      detach.push(() => hook.detach(name));
    }
    attach("modPacksUpdated", refreshAll);
    attach("instancesUpdated", refreshAll);
    attach("instanceStatusChanged", refreshAll);
    attach("controllerConfigFieldChanged", field => {
      if (field === "controller.default_mod_pack_id") refreshAll();
    });
    attach("instanceConfigFieldChanged", (_, field) => {
      if (field === "factorio.mod_pack_id") refreshAll();
    });
    attach("shutdown", close);
  } catch (error) {
    await close();
    throw error;
  }
  return Object.freeze({principal: () => open("principal"), forPack: id => open("pack", id), forInstance: id => open("instance", id), close});
}
