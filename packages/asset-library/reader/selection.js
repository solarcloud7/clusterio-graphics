import {fromPixels} from "../images/image.js";
import {invalid} from "../errors.js";
import {limits} from "./internal.js";

/**
 * @param {any} reader
 * @param {{category?: string, type?: string, name?: string, source?: string}} query
 */
function lookup(reader, query) {
  const {category, name} = iconQuery(query);
  let {type} = query;
  if ((type === undefined) === (category === undefined)) throw invalid("Specify either type or category");
  if (!reader || typeof name !== "string" || !name) return undefined;
  if (category !== undefined) {
    if (typeof category !== "string") return undefined;
    type = reader.getCategoryMatch(category, name)?.type;
  }
  if (typeof type !== "string" || !type) return undefined;
  const pixels = reader.getExactPixels(type, name);
  if (pixels) return fromPixels(pixels, "enhanced");
}

function checked(query) {
  if (!query || typeof query !== "object") throw invalid("Expected a query with a name");
  return query;
}

export function iconQuery(query) {
  const {source} = checked(query);
  if (source !== undefined && source !== "enhanced") throw invalid("Unknown icon source");
  return query;
}

export function signalQuery(signal) {
  const {type = "item", name} = checked(signal);
  const category = type === "virtual" ? "virtual-signal" : type;
  return typeof category === "string" && Object.hasOwn(limits, category) ? {category, name} : {type, name};
}

export function createSnapshot({reader, packId, identity, assertCurrent}) {
  async function read(operation) {
    assertCurrent();
    const result = await operation();
    assertCurrent();
    return result;
  }
  return Object.freeze({
    identity, packId, assertCurrent,
    get definitionIdentity() { assertCurrent(); return structuredClone(reader?.definitionIdentity); },
    getIcon: query => read(() => lookup(reader, query)),
    getSignalIcon: signal => read(() => lookup(reader, signalQuery(signal))),
    listIcons: category => read(() => reader ? Array.from(reader.listIcons(category), row =>
      ({...row, category, source: "enhanced"})) : []),
    getInventory: categories => read(() => reader ? reader.inventoryV1(categories).map(row =>
      ({...row, source: "enhanced"})) : []),
  });
}

export function createPack(snapshot, onChange = () => () => {}) {
  async function current() {
    const pinned = await snapshot();
    pinned.assertCurrent();
    return pinned;
  }
  async function read(method, argument) {
    const pinned = await current();
    const result = await pinned[method](argument);
    pinned.assertCurrent();
    return result;
  }
  return Object.freeze({
    snapshot: current, onChange,
    getIcon: query => read("getIcon", query),
    getSignalIcon: signal => read("getSignalIcon", signal),
    listIcons: category => read("listIcons", category),
    getInventory: categories => read("getInventory", categories),
  });
}
