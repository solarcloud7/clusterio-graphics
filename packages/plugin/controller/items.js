import {randomUUID} from "node:crypto";
import {itemCategories} from "../index.js";
import {isOutage, isRejection, isUnanswered} from "./failures.js";

// Each message reads its icons one after another, so this also bounds the requests to the service.
const perConnection = 4, inTotal = 32;
const maxPicture = 80 * 1024;

export const words = text => text.toLowerCase().split(/[\s_-]+/).filter(Boolean);
// Only for a moment, so whoever gets this for a list is told when to ask again.
export const busy = Object.freeze({error: "The library is busy. Try again shortly."});
const changed = () => ({state: "changed", error: "The selected pack changed. Load its items again."});
const key = ({type, name}) => JSON.stringify([type, name]);
const isName = value => typeof value === "string" && value.length > 0 && value.length <= 512;

// An unreadable image, or one the library fails on, says nothing about the others. An outage or a rejection affects them all.
const affectsAll = error => isUnanswered(error) || isRejection(error) || isOutage(error) && error.status !== 500;

// Explain why there is nothing to list.
export function unavailable({job, pack}) {
  if (!pack || pack.isDeleted) return {state: "no_pack", error: "No default mod pack is set in Clusterio."};
  if (!job.spec) return {error: "This pack can't be used yet. Check its version, startup settings and mod files."};
  if (job.state === "incompatible") return {error: "The Asset Library service needs an upgrade before it can show this pack."};
  if (job.error) return {error: job.detail};
  if (job.state === "failed") return {error: "The library couldn't work out this pack. Check its mods and startup settings."};
  if (job.state === "acquiring" && !job.busy) {
    return {state: "resolving", error: "The library is still waiting for a Factorio client or mod files this pack needs."};
  }
  return {state: "resolving", error: "The pack is still being prepared. Its items appear here when it's ready."};
}

// Search the current publication by name and hand out its icons. One snapshot and one
// list of names serve every request until the publication is replaced or withdrawn.
export function itemReader(current, openSnapshot, limits = {active: new Map(), total: 0}) {
  const {active} = limits;
  let view;
  const isCurrent = opened => view === opened && current().publication === opened.publication;

  async function load(publication) {
    const snapshot = await openSnapshot(publication);
    const rows = new Map(), categories = [];
    for (const category of itemCategories) {
      if (current().publication !== publication) throw new Error("Stale asset publication");
      const found = (await snapshot.listIcons(category)).filter(({type, name}) => isName(type) && isName(name))
        .sort((a, b) => a.name < b.name ? -1 : 1);
      for (const {type, name, gaps} of found) {
        rows.set(key({type, name}), {category, type, name, available: !gaps?.length, words: words(name).join(" ")});
      }
      if (found.length) categories.push({name: category, count: found.length});
    }
    return {snapshot, rows, categories};
  }

  function open(publication) {
    if (view?.publication === publication) return view;
    const opened = view = {publication, id: randomUUID(), ready: load(publication)};
    // The next request tries again after a failure.
    opened.ready.catch(() => { if (view === opened) view = undefined; });
    return opened;
  }

  // `answered` reports an answer of the library. A list that is already here is none.
  async function list({search, category, offset, limit, snapshot}, answered) {
    const {publication, pack} = current();
    if (!publication) return snapshot ? changed() : unavailable(current());
    const opened = open(publication);
    if (snapshot && snapshot !== opened.id) return changed();
    const loading = !opened.loaded;
    let ready;
    try { ready = await opened.ready; } catch (error) {
      if (current().publication !== publication) return changed();
      throw error;
    }
    opened.loaded = true;
    if (loading) answered();
    if (!isCurrent(opened)) return changed();
    const wanted = words(search);
    const found = [...ready.rows.values()].filter(row =>
      (!category || row.category === category) && wanted.every(word => row.words.includes(word)));
    return {snapshot: opened.id, pack: {name: pack.name || "Mod pack " + pack.id, revision: publication.revision},
      offset, total: found.length, categories: ready.categories,
      items: found.slice(offset, offset + limit).map(({words, ...row}) => row)};
  }

  async function read(snapshot, item) {
    const image = await snapshot.getIcon(item);
    if (!image) return {...item, state: "missing"};
    const {width, height} = image;
    if (Math.max(width, height) > 128) return {...item, state: "failed"};
    const png = await image.toPNG();
    return png.length > maxPicture ? {...item, state: "failed"} : {...item, width, height, png: png.toString("base64")};
  }

  async function pictures({snapshot, items}, answered) {
    const opened = view;
    if (!opened || opened.id !== snapshot || !isCurrent(opened)) return changed();
    const ready = await opened.ready;
    const result = [];
    let asked = false;
    for (const item of items) {
      // Only names from the list reach the service.
      let picture = {...item, state: "missing"};
      if (ready.rows.has(key(item))) {
        try {
          picture = await read(ready.snapshot, item);
          asked = true;
        } catch (error) {
          if (isCurrent(opened) && affectsAll(error)) throw error;
          picture = {...item, state: "failed"};
        }
      }
      if (!isCurrent(opened)) return changed();
      result.push(picture);
    }
    if (asked) answered();
    return {pictures: result};
  }

  return {
    clear() { view = undefined; },
    has: id => view?.id === id,
    async handle(request, src, answered = () => {}) {
      const own = active.get(src.id) ?? 0;
      if (own >= perConnection || limits.total >= inTotal) return busy;
      active.set(src.id, own + 1);
      limits.total++;
      try { return await (request.action === "items" ? list(request, answered) : pictures(request, answered)); }
      finally {
        limits.total--;
        if (active.get(src.id) > 1) active.set(src.id, active.get(src.id) - 1);
        else active.delete(src.id);
      }
    },
  };
}

// The default pack has one reader. Every other exported pair somebody opens gets its own, and the oldest is dropped.
export function itemReaders(current, openSnapshot, openPair) {
  const limits = {active: new Map(), total: 0}, main = itemReader(current, openSnapshot, limits), others = new Map();

  async function reader(pair) {
    const {publication, pack} = await openPair(pair), key = pair.version + "/" + pair.packId;
    let entry = others.get(key);
    if (entry?.shown.publication.fingerprint !== publication.fingerprint || entry.shown.publication.revision !== publication.revision) {
      const shown = {publication, pack, job: {spec: {}}};
      entry = {shown, items: itemReader(() => shown, value => value.open(), limits)};
    }
    others.delete(key);
    others.set(key, entry);
    if (others.size > 4) others.delete(others.keys().next().value);
    return entry.items;
  }

  return {
    clear: main.clear,
    reset() {
      main.clear();
      others.clear();
    },
    async handle(request, src, answered = () => {}) {
      const {action, pair, snapshot} = request;
      if (action === "items" && pair) {
        const found = await (await reader(pair)).handle(request, src);
        // Finding the export always asks the library.
        if (!found.error) answered();
        return found;
      }
      const opened = action === "pictures" && [...others.values()].find(({items}) => items.has(snapshot));
      return (opened ? opened.items : main).handle(request, src, answered);
    },
  };
}
