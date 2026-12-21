import {randomUUID} from "node:crypto";
import {Worker} from "node:worker_threads";
import {createReader, digest} from "./internal.js";
import {createPack, createSnapshot} from "./selection.js";

function decodeStandard(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./standard-worker.js", import.meta.url), {workerData, execArgv: []});
    worker.once("message", resolve);
    worker.once("error", reject);
    worker.once("exit", () => reject(new Error("Standard export worker exited without a reader")));
  }).then(createReader);
}

// Retain only the last standard sheet. Serialize cold decodes and share concurrent requests.
function standardCache(directory) {
  let warm, tail = Promise.resolve();
  const pending = new Map();
  return {
    open(assets) {
      if (!assets) return;
      const key = assets.metadata + assets.spritesheet;
      if (warm?.key === key) return warm.reader;
      if (!pending.has(key)) {
        const task = tail.then(async () => {
          warm = undefined;
          const reader = await decodeStandard({directory, ...assets});
          warm = {key, reader};
          return reader;
        }).finally(() => pending.delete(key));
        pending.set(key, task);
        tail = task.then(() => {}, () => {});
      }
      return pending.get(key);
    },
    async clear() {
      await tail;
      warm = undefined;
    },
  };
}

async function discover(plugins, warn, refresh, detach) {
  try {
    if (!plugins?.checkEnabled("graphics")) return;
    const api = await plugins.waitFor("graphics");
    if (["catalog", "openReader", "onCatalogChanged"].every(key => typeof api?.[key] === "function")) {
      const unsubscribe = api.onCatalogChanged(refresh);
      if (typeof unsubscribe === "function") {
        detach.push(unsubscribe);
        return api;
      }
    }
    warn("Enhanced icon provider unavailable");
  } catch (error) {
    warn(error);
  }
}

function resolve(controller, kind, id, provider) {
  let packId = id;
  if (kind === "instance") {
    const instance = controller.instances.get(id);
    if (!instance || instance.isDeleted || instance.status === "deleted") return {};
    packId = instance.config.get("factorio.mod_pack_id") ?? controller.config.get("controller.default_mod_pack_id");
  }
  if (!Number.isSafeInteger(packId)) return {};
  const pack = controller.modPacks.get(packId);
  if (!pack || pack.isDeleted) return {packId};
  const {metadata, spritesheet} = pack.exportManifest?.assets ?? {};
  const assets = typeof metadata === "string" && /^metadata\.[a-f0-9]{40}\.json$/.test(metadata)
    && typeof spritesheet === "string" && /^spritesheet\.[a-f0-9]{40}\.png$/.test(spritesheet)
    ? {metadata, spritesheet} : undefined;
  const publication = provider?.catalog(packId);
  // Refuse mismatched provider output even if the names exist in both packs.
  return {packId, exists: true, assets, publication: publication?.packId === packId ? publication : undefined};
}

function same(a, b) {
  return a.packId === b.packId && a.exists === b.exists && a.publication === b.publication
    && a.assets?.metadata === b.assets?.metadata && a.assets?.spritesheet === b.assets?.spritesheet;
}

export async function connect({controller, plugins, logger}, directory = "static") {
  const warn = error => logger?.warn("Asset Library: " + error);
  const name = "asset-library-" + randomUUID();
  const sheets = standardCache(directory);
  // Keep generations for snapshots across removal and restoration. The connection
  // does not retain readers for these watches.
  const detach = [], watches = new Map();
  let closed = false;
  const provider = await discover(plugins, warn, refreshAll, detach);
  function check() {
    if (closed) throw new Error("Asset Library connection closed");
  }

  function follow(kind, id) {
    check();
    if (!Number.isSafeInteger(id)) throw new TypeError("Invalid " + kind + " ID");
    return createPack(source => watch(kind, id).snapshot(source), listener => {
      if (typeof listener !== "function") throw new TypeError("Expected a listener");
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
      const identity = digest(JSON.stringify([key, next.packId, next.exists, next.assets,
        next.publication?.revision, next.publication?.fingerprint, randomUUID()]));
      state = {...next, identity};
      for (const listener of [...listeners]) {
        try { Promise.resolve(listener()).catch(warn); } catch (error) { warn(error); }
      }
      return state;
    }
    async function snapshot(source) {
      pinned = true;
      const captured = refresh();
      const assertCurrent = () => {
        if (refresh() !== captured) throw new Error("Stale asset snapshot");
      };
      const [standard, enhanced] = await Promise.all([
        source === "enhanced" ? undefined : sheets.open(captured.assets),
        source === "standard" || !captured.publication ? undefined : provider.openReader(captured.publication),
      ]);
      assertCurrent();
      return createSnapshot({identity: captured.identity, standard, enhanced, assertCurrent});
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
    await sheets.clear();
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
  return Object.freeze({forPack: id => follow("pack", id), forInstance: id => follow("instance", id), close});
}
