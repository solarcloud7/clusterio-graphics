import {randomUUID} from "node:crypto";
import {itemCategories} from "../index.js";

// Each message reads its icons one after another, so this also bounds the requests to the service.
const perConnection = 4, inTotal = 32;
const maxPicture = 80 * 1024;

export const words = text => text.toLowerCase().split(/[\s_-]+/).filter(Boolean);
const changed = () => ({state: "changed", error: "The selected pack changed. Load its items again."});
const key = ({type, name}) => JSON.stringify([type, name]);
const isName = value => typeof value === "string" && value.length > 0 && value.length <= 512;

// An unreadable image says nothing about the others. An outage or a rejection affects them all.
const affectsAll = ({status, name, cause}) =>
  name === "TimeoutError" || !!cause || status !== undefined && ![400, 404].includes(status);

// Explain why there is nothing to list. A service failure is explained where every other one is.
function unavailable({job, pack}) {
  if (!pack || pack.isDeleted) return {state: "no_pack", error: "No default mod pack is set in Clusterio."};
  if (!job.spec) return {error: "This pack can't be used yet. Check its version, startup settings and mod files."};
  if (job.state === "incompatible") return {error: "The Asset Library service needs an upgrade before it can show this pack."};
  if (job.error?.local) return {error: "A mod file this pack needs is missing from the controller."};
  if (job.error) throw job.error;
  if (job.state === "failed") return {error: "The library couldn't work out this pack. Check its mods and startup settings."};
  if (job.state === "acquiring" && !job.busy) {
    return {state: "resolving", error: "The library is still waiting for a Factorio client or mod files this pack needs."};
  }
  return {state: "resolving", error: "The pack is still being prepared. Its items appear here when it's ready."};
}

// Search the current publication by name and hand out its icons. One snapshot and one
// list of names serve every request until the publication is replaced or withdrawn.
export function itemReader(current, openSnapshot) {
  const active = new Map();
  let view, total = 0;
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

  async function list({search, category, offset, limit, snapshot}) {
    const {publication, pack} = current();
    if (!publication) return snapshot ? changed() : unavailable(current());
    const opened = open(publication);
    if (snapshot && snapshot !== opened.id) return changed();
    let ready;
    try { ready = await opened.ready; } catch (error) {
      if (current().publication !== publication) return changed();
      throw error;
    }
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

  async function pictures({snapshot, items}) {
    const opened = view;
    if (!opened || opened.id !== snapshot || !isCurrent(opened)) return changed();
    const ready = await opened.ready;
    const result = [];
    for (const item of items) {
      // Only names from the list reach the service.
      let picture = {...item, state: "missing"};
      if (ready.rows.has(key(item))) {
        try { picture = await read(ready.snapshot, item); } catch (error) {
          if (isCurrent(opened) && affectsAll(error)) throw error;
          picture = {...item, state: "failed"};
        }
      }
      if (!isCurrent(opened)) return changed();
      result.push(picture);
    }
    return {pictures: result};
  }

  return {
    clear() { view = undefined; },
    async handle(request, src) {
      const own = active.get(src.id) ?? 0;
      if (own >= perConnection || total >= inTotal) return {error: "The library is busy. Try again shortly."};
      active.set(src.id, own + 1);
      total++;
      try { return await (request.action === "items" ? list(request) : pictures(request)); }
      finally {
        total--;
        if (active.get(src.id) > 1) active.set(src.id, active.get(src.id) - 1);
        else active.delete(src.id);
      }
    },
  };
}
