import {fromPixels} from "./image.js";
import {limits} from "./internal.js";

// A concrete list keeps both sides of a category conflict. In priority order,
// the first source with artwork wins for each exact type and name.
function listIcons(readers, category) {
  const icons = new Map();
  for (const [source, reader] of readers) {
    for (const {type, name, available} of reader.iconRows([category])) {
      const id = JSON.stringify([type, name]);
      if (available && !icons.has(id)) icons.set(id, {category, type, name, source});
    }
  }
  return [...icons.values()];
}

// Resolve identity across both sources before picking artwork. A second row in
// the same source is ambiguous, even if one of the two rows has no artwork.
function inventory(readers, categories) {
  const names = new Map();
  for (const [source, reader] of readers) {
    for (const {category, type, name, available, digest} of reader.iconRows(categories, true)) {
      const key = JSON.stringify([category, name]);
      const match = names.get(key) ?? {type};
      if (match.type !== type || match.lastSource === source) match.ambiguous = true;
      match.lastSource = source;
      if (available && !match.icon) {
        match.icon = {category, type, name, source, digest};
      }
      names.set(key, match);
    }
  }
  const result = [];
  for (const {icon, ambiguous} of names.values()) if (icon && !ambiguous) result.push(icon);
  return result;
}

function lookup(readers, {category, type, name, source = "auto"}) {
  if ((type === undefined) === (category === undefined)) throw new TypeError("Specify either type or category");
  if (!["auto", "enhanced", "standard"].includes(source)) throw new TypeError("Unknown icon source");
  if (typeof name !== "string" || !name) return undefined;
  const candidates = source === "auto" ? readers : readers.filter(([key]) => key === source);
  if (category !== undefined) {
    if (typeof category !== "string") return undefined;
    let selected;
    for (const [key, reader] of candidates) {
      const match = reader.getCategoryMatch(category, name);
      if (!match) continue;
      if (match.ambiguous || (type !== undefined && type !== match.type)) return undefined;
      type = match.type;
      if (match.available) selected ??= key;
    }
    if (!selected) return undefined;
    source = selected;
  }
  if (typeof type !== "string" || !type) return undefined;
  for (const [key, reader] of candidates) {
    if (source !== "auto" && source !== key) continue;
    const pixels = reader.getExactPixels(type, name);
    if (pixels) return fromPixels(pixels, key);
  }
}

function signalQuery({type = "item", name}) {
  const category = type === "virtual" ? "virtual-signal" : type;
  return typeof category === "string" && Object.hasOwn(limits, category) ? {category, name} : {type, name};
}

export function createSnapshot({standard, enhanced, identity, assertCurrent}) {
  const readers = Object.entries({enhanced, standard}).filter(([, reader]) => reader);
  async function read(operation) {
    assertCurrent();
    const result = await operation();
    assertCurrent();
    return result;
  }
  return Object.freeze({
    identity, assertCurrent,
    getIcon: query => read(() => lookup(readers, query)),
    getSignalIcon: signal => read(() => lookup(readers, signalQuery(signal))),
    listIcons: category => read(() => listIcons(readers, category)),
    getInventory: categories => read(() => inventory(readers, [...new Set(categories)])),
  });
}

export function createPack(snapshot, onChange = () => () => {}) {
  async function current(source) {
    const pinned = await snapshot(source);
    pinned.assertCurrent();
    return pinned;
  }
  async function read(method, argument) {
    const pinned = await current(method === "getIcon" ? argument?.source : undefined);
    const result = await pinned[method](argument);
    pinned.assertCurrent();
    return result;
  }
  return Object.freeze({
    snapshot: () => current(), onChange,
    getIcon: query => read("getIcon", query),
    getSignalIcon: signal => read("getSignalIcon", signal),
    listIcons: category => read("listIcons", category),
    getInventory: categories => read("getInventory", categories),
  });
}
