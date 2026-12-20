import {createReader, unchanged} from "@solarcloud7/graphics-catalog/internal";
import {runWorker} from "./util.js";

function bind(reader, current) {
  return Object.freeze({
    getIcon: (type, name) => current() ? reader.getIcon(type, name) : undefined,
    getCategoryIcon: (category, name) => current() ? reader.getCategoryIcon(category, name) : undefined,
    getPixels: (type, name) => current() ? reader.getPixels(type, name) : undefined,
    getSignalIcon: signal => current() ? reader.getSignalIcon(signal) : undefined,
    inventoryV1(categories) {
      if (!current()) throw new Error("Stale graphics catalog");
      const rows = reader.inventoryV1(categories);
      if (!current()) throw new Error("Stale graphics catalog");
      return rows;
    },
    *listIcons(category) {
      for (const icon of reader.listIcons(category)) {
        if (!current()) return;
        yield icon;
      }
    },
  });
}

// Limit the provider to one warm publication and one decode at a time.
// Consumers may retain readers for other packs while they are using them.
export function createReaders(queue) {
  const pending = new Map();
  let warm, tail = Promise.resolve();
  const current = snapshot => queue.catalog(snapshot.packId) === snapshot;

  function prune() {
    if (warm && !current(warm.snapshot)) warm = undefined;
  }

  async function load(snapshot) {
    if (!current(snapshot)) throw new Error("Stale graphics catalog");
    try {
      if (warm?.snapshot === snapshot) {
        const cached = warm;
        const valid = await unchanged(cached.files);
        if (!current(snapshot)) throw new Error("Stale graphics catalog");
        if (valid) return cached.reader;
      }
      warm = undefined;
      const catalog = await runWorker({openReader: true, directory: snapshot.directory, spec: snapshot});
      if (!current(snapshot)) throw new Error("Stale graphics catalog");
      const reader = bind(createReader(catalog), () => current(snapshot));
      warm = {snapshot, files: catalog.files, reader};
      return reader;
    } catch (error) {
      // A late failure must never evict a newer publication.
      queue.invalidate(snapshot);
      prune();
      throw error;
    }
  }

  async function openReader(snapshot) {
    const active = queue.catalog(snapshot?.packId);
    if (!active || active.revision !== snapshot.revision || active.fingerprint !== snapshot.fingerprint
      || active.directory !== snapshot.directory) throw new Error("Stale graphics catalog");
    if (!pending.has(active)) {
      const opening = tail.then(() => load(active)).finally(() => pending.delete(active));
      pending.set(active, opening);
      // Do not retain the returned reader or propagate a failure to the next pack.
      tail = opening.then(() => {}, () => {});
    }
    const reader = await pending.get(active);
    if (!current(active)) throw new Error("Stale graphics catalog");
    return reader;
  }
  return {openReader, prune};
}
