import {randomUUID} from "node:crypto";
import {digest} from "../reader/internal.js";
import {createPack, createSnapshot} from "../reader/selection.js";
import {coded, failure, invalid, statusCode} from "../errors.js";

// The plugin was called "graphics" before.
const names = ["asset_library", "graphics"];

async function discover(plugins, warn, refresh, detach) {
  try {
    const name = plugins && names.find(name => plugins.checkEnabled(name));
    if (!name) return;
    const api = await plugins.waitFor(name);
    if (["catalog", "onCatalogChanged"].every(key => typeof api?.[key] === "function")
      && (typeof api.openSnapshot === "function" || typeof api.openReader === "function")) {
      const unsubscribe = api.onCatalogChanged(refresh);
      if (typeof unsubscribe === "function") {
        detach.push(unsubscribe);
        return api;
      }
    }
    warn("Catalog provider unavailable");
  } catch (error) {
    warn(error);
  }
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
  let closed = false;
  const provider = await discover(plugins, warn, refreshAll, detach);
  function check() {
    if (closed) throw failure("CLOSED", "Asset Library connection closed");
  }

  function follow(kind, id) {
    check();
    if (kind !== "principal" && !Number.isSafeInteger(id)) throw invalid("Invalid " + kind + " ID");
    return createPack(() => watch(kind, id).snapshot(), listener => {
      if (typeof listener !== "function") throw invalid("Expected a listener");
      return watch(kind, id).onChange(listener);
    });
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
      const captured = refresh();
      const assertCurrent = () => {
        if (refresh() !== captured) throw failure("STALE", "Stale asset snapshot");
      };
      // Errors of the service arrive with their code. The plugin's own errors have none.
      async function answer(read) {
        try { return await read(); } catch (error) {
          if (typeof error?.code === "string" || !Object.isExtensible(error)) throw error;
          throw coded(closed ? "CLOSED" : refresh() === captured ? statusCode(error.status) : "STALE", error);
        }
      }
      if (captured.publication && provider.openSnapshot) {
        const remote = await answer(() => provider.openSnapshot(captured.publication));
        assertCurrent();
        // The controller-facing compatibility API protects a current approval.
        // Long-running jobs pin directly through connectService instead.
        const guarded = method => async value => {
          assertCurrent();
          const result = await answer(() => remote[method](value));
          assertCurrent();
          return result;
        };
        return Object.freeze({
          packId: captured.packId, identity: captured.identity, assertCurrent,
          get definitionIdentity() { assertCurrent(); return structuredClone(remote.definitionIdentity); },
          getIcon: guarded("getIcon"), getSignalIcon: guarded("getSignalIcon"),
          listIcons: guarded("listIcons"), getInventory: guarded("getInventory"),
        });
      }
      const reader = captured.publication && await answer(() => provider.openReader(captured.publication));
      assertCurrent();
      return createSnapshot({packId: captured.packId, identity: captured.identity, reader, assertCurrent});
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
  return Object.freeze({principal: () => follow("principal"), forPack: id => follow("pack", id), forInstance: id => follow("instance", id), close});
}
