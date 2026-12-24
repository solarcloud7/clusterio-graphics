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

// Follow a plugin that offers the library as `assetLibrary`. One with a known name can be the library itself.
function follow(name, api, refresh) {
  const library = api?.assetLibrary ?? (names.includes(name) ? api : undefined);
  if (!library) return names.includes(name) ? {problem: "did not load"} : {};
  const missing = ["catalog", "onCatalogChanged"].filter(key => typeof library[key] !== "function");
  if (typeof library.openSnapshot !== "function" && typeof library.openReader !== "function") missing.push("openSnapshot");
  if (missing.length) return {problem: "lacks " + missing.join(" and ")};
  const unsubscribe = library.onCatalogChanged(refresh);
  if (typeof unsubscribe !== "function") return {problem: "gave no way to unsubscribe from onCatalogChanged"};
  return {library, unsubscribe};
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

export async function connect({controller, plugins, logger}) {
  const warn = error => logger?.warn("Asset Library: " + error);
  const name = "asset-library-" + randomUUID();
  // Keep generations for snapshots across removal and restoration. The connection
  // does not retain readers for these watches.
  const detach = [], watches = new Map();
  let closed = false, provider, problem;
  await discover().catch(warn);
  function check() {
    if (closed) throw failure("CLOSED", "Asset Library connection closed");
  }

  async function look(name) {
    let found;
    try {
      const api = await plugins.waitFor(name);
      if (provider || closed) return;
      found = follow(name, api, refreshAll);
    } catch (error) { found = {problem: "failed", error}; }
    if (found.library) {
      provider = found.library;
      detach.push(found.unsubscribe);
      refreshAll();
    } else if (found.problem) {
      problem = "The plugin " + name + " " + found.problem + ".";
      // A consumer can show the reason to anyone. The error of another plugin stays in the log.
      warn("Catalog provider unavailable. " + problem + (found.error ? " " + found.error : ""));
    }
  }

  // Plugins load at the same time. A plugin that waited here for every other one would also wait for itself,
  // so only the known names can hold up its start. An offer by another plugin arrives as a change.
  async function discover() {
    if (!plugins) return;
    for (const name of names) if (!provider && plugins.checkEnabled(name)) await look(name);
    if (provider) return;
    const others = (controller.pluginInfos ?? []).filter(info =>
      info.controllerEntrypoint && !names.includes(info.name) && plugins.checkEnabled(info.name));
    const search = Promise.all(others.map(info => look(info.name))).catch(warn);
    if (others.every(info => controller.loadedPlugins?.has(info))) await search;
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
  /** @returns {import("../index.js").AssetPackStatus} */
  function status(kind, id) {
    check();
    const {packId, exists, publication} = resolve(controller, kind, id, provider);
    /** @type {(reason: string) => import("../index.js").AssetPackStatus} */
    const without = reason => ({packId, state: "unavailable", available: false, reason});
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
    function refresh() {
      check();
      const next = resolve(controller, kind, id, provider);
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
      const assertCurrent = () => {
        if (refresh() !== captured) throw failure("STALE", "Stale asset snapshot");
      };
      async function answer(read) {
        try { return await read(); } catch (error) {
          // Compare without a refresh. The caller gets this error before listeners hear of a change.
          throw explain(error, !same(captured, resolve(controller, kind, id, provider)));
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
      const pictured = read => async query => picture(await read(query));
      return Object.freeze({
        packId, identity, assertCurrent,
        get definitionIdentity() { assertCurrent(); return structuredClone(source.definitionIdentity); },
        getIcon: pictured(guarded("getIcon")), getSignalIcon: pictured(guarded("getSignalIcon")),
        listIcons: guarded("listIcons"), getInventory: guarded("getInventory"),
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
