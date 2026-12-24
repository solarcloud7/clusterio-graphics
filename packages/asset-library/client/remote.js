import {beltRuleVersion} from "../belts/index.js";
import {pipeRuleVersion} from "../pipes/index.js";
import {isDeepStrictEqual} from "node:util";
import {profileGap} from "../rails/index.js";
import {limits} from "../reader/internal.js";
import {signalQuery} from "../reader/selection.js";
import {uniqueIcons} from "../images/core.js";
import {segment, sha, transport} from "./transport.js";

// The service contradicts the pinned selection or the request. This counts as the conflict it can report itself.
const conflict = message => Object.assign(new Error(message), {status: 409});

function isAnswer(row, revision, {kind, type, name, path, state}) {
  if (row?.revision !== revision || row.kind !== kind || !Array.isArray(row.gaps)
    || !Array.isArray(row.layers)) return false;
  if (state?.columns1 && (!isDeepStrictEqual(row.state, state) || row.layers.length &&
    (!Number.isInteger(row.bodyDirection) || row.bodyDirection % 2 || row.bodyDirection < 0 || row.bodyDirection > 14))) {
    return false;
  }
  if (kind === "original") return !row.image || row.image.original === path;
  // A missing prototype has no name to compare. It cannot have artwork either.
  if (row.name === undefined) return !row.image && !row.layers.length && row.gaps.length > 0;
  return row.name === name && (type === undefined || row.type === type);
}

const incompatible = message => Object.assign(new Error(message), {code: "INCOMPATIBLE_SERVICE"});

function requireSupport(supported, feature) {
  if (!supported) throw incompatible("Upgrade the Asset Library service. It does not support " + feature);
}

// An older service ignores a size limit and returns the full image.
const requireIconLimits = supported => requireSupport(supported, "icon size limits");

function pinned(io, info, current, onError, {capped} = {}) {
  const {name, revision, generation, packId} = info;
  if (!sha(revision)) throw conflict("Asset selection unavailable");
  if (capped) requireIconLimits(info.iconLimits === true);
  const base = "revisions/" + revision, selection = {revision, generation, opened: io.next()};

  async function batch(queries, categories = []) {
    if (!Array.isArray(queries)) throw new TypeError("Expected an asset batch");
    const output = [];
    for (let i = 0; i < queries.length; i += 256) {
      const slice = queries.slice(i, i + 256);
      const rows = await io.request(base + "/batch", "POST", slice);
      if (!Array.isArray(rows) || rows.length !== slice.length
        || !rows.every((row, index) => isAnswer(row, revision, slice[index]))) throw conflict("Unexpected asset response");
      for (const [index, row] of rows.entries()) {
        const query = slice[index];
        if (query.capped) {
          // Most types share their category's name. The limit for any other type depends on the caller.
          const category = categories[i + index] ?? query.category ?? query.type;
          const limit = Object.hasOwn(limits, category) ? limits[category] : Infinity;
          requireIconLimits(row.capped === true
            && (!row.image || row.image.width === row.image.height && row.image.width <= limit));
        }
        output.push({...row, image: io.image(selection, row.image, row.kind === "original" ? "original" : "enhanced"),
          layers: row.layers.map(layer => ({...layer, image: io.image(selection, layer.image, "enhanced")}))});
      }
    }
    return output;
  }

  async function railProfile() {
    const profile = await io.request(base + "/rail-profile", "POST");
    // A revision identifies the retained mod trees. The selection additionally
    // knows the ZIP pins that supplied those trees, which may be repacked.
    const pinned = info.definitionIdentity;
    const mods = pinned?.mods?.map(({name, version}) => ({name, version}));
    if (profileGap(profile) || profile.revision !== revision ||
      !isDeepStrictEqual(profile.definitionIdentity, {...pinned, mods}) ||
      (profile.rows.length && !sha(profile.captureDigest))) throw conflict("Unexpected rail profile");
    return {...profile, definitionIdentity: structuredClone(pinned)};
  }

  async function table(kind, ruleVersion, attach) {
    const {rows, gaps, ...answer} = await io.request(base + "/" + kind).catch(error => {
      // An unknown revision is a 404 too, but only an older service doesn't know the address.
      requireSupport(!(error.status === 404 && error.message === "Unknown service request"), kind);
      throw error;
    });
    if (answer.ruleVersion !== ruleVersion) throw incompatible("The Asset Library service has other rules for " + kind
      + " than this package. Use the same version of both");
    if (answer.revision !== revision) throw conflict("Unexpected " + kind + " answer");
    // The library shares the download when several layers use one sheet.
    const withImages = layers => layers.map(({source: {path, ...source}, ...layer}) => ({...layer, source: {path, ...source},
      image: io.image(selection, {...source, original: path}, "original")}));
    return {rows: rows.map(row => attach(row, withImages)), gaps};
  }
  const getBelts = () => table("belts", beltRuleVersion, (belt, withImages) => ({...belt, layers: withImages(belt.layers)}));
  const getPipes = () => table("pipes", pipeRuleVersion, (pipe, withImages) => ({...pipe, pictures: Object.fromEntries(
    Object.entries(pipe.pictures).map(([name, layers]) => [name, withImages(layers)]))}));

  async function getIcon(query) {
    if (query.source !== undefined && query.source !== "enhanced") throw new TypeError("Unknown icon source");
    return (await batch([{...query, kind: "icon", capped}]))[0].image;
  }

  async function listIcons(category) {
    const rows = await io.request(base + "/icons/" + segment(category) + (capped ? "?capped=true" : ""));
    return rows.map(row => ({...row, source: "enhanced"}));
  }

  // Legacy inventory explicitly asks for visible digests. Ordinary discovery
  // uses listIcons and never triggers preparation of the whole category.
  async function getInventory(categories) {
    const entries = [];
    for (const category of new Set(categories)) {
      for (const row of uniqueIcons(await listIcons(category))) {
        if (!row.gaps.length) entries.push(row);
      }
    }
    const results = await batch(entries.map(({type, name}) => ({kind: "icon", type, name, digest: true, capped})),
      entries.map(entry => entry.category));
    const inventory = [], icons = [];
    for (const [index, {digest, gaps}] of results.entries()) {
      const {type, name, category, source} = entries[index];
      if (sha(digest)) inventory.push({type, name, category, source, digest});
      else icons.push({type, name, category, gaps});
    }
    // Without a digest nobody can approve the icon. Report it, so it does not look absent.
    if (icons.length) {
      const names = icons.slice(0, 5).map(icon => icon.type + "/" + icon.name).join(", ");
      onError(Object.assign(new Error("Inventory omits " + icons.length +
        (icons.length === 1 ? " icon" : " icons") + " without a visual digest: " + names), {icons}));
    }
    return inventory;
  }

  async function isCurrent() {
    const pointer = await current();
    return pointer.name === name && pointer.generation === generation && pointer.revision === revision;
  }
  return Object.freeze({
    name, revision, identity: generation, packId, definitionIdentity: info.definitionIdentity,
    batch: queries => batch(queries), railProfile, getBelts, getPipes, getIcon, listIcons, getInventory, isCurrent,
    async assertCurrent() { if (!await isCurrent()) throw new Error("Stale asset snapshot"); },
    getSignalIcon: signal => getIcon(signalQuery(signal)),
    async getLayers(query) { return (await batch([{...query, kind: "sprite"}]))[0]; },
    async getOriginal(path) { return (await batch([{kind: "original", path}]))[0].image; },
  });
}

// An unchanged revision can lose or regain a required file. Share a coverage
// check across the session's subscribers instead of polling just the pointer.
function monitor(status, pollMs, onError) {
  const listeners = new Set();
  let last, busy = false;
  async function poll() {
    if (busy || !listeners.size) return;
    busy = true;
    try {
      const value = await status();
      const key = JSON.stringify([value.generation, value.revision, value.phase, value.requirementsKey,
        value.missing, value.gaps, value.error]);
      if (last !== undefined && last !== key) {
        await Promise.all([...listeners].map(async item => {
          try { if (listeners.has(item)) await item.listener(structuredClone(value)); }
          catch (error) { if (listeners.has(item)) onError(error); }
        }));
      }
      last = key;
    } catch (error) {
      if (listeners.size) onError(error);
    } finally { busy = false; }
  }
  const timer = setInterval(poll, pollMs);
  timer.unref();
  return {listeners, poll, close() { clearInterval(timer); listeners.clear(); }};
}

// A direct service session has no controller dependencies. A pinned read
// remains valid across selection changes. Freshness is an explicit round trip.
export function connectService(options) {
  const {pollMs = 5000, onError = () => {}} = options;
  if (!Number.isSafeInteger(pollMs) || pollMs <= 0) throw new Error("Invalid poll interval");
  const io = transport(options);
  const subscriptions = new Map();
  const selection = name => "selections/" + segment(name);
  const application = name => "applications/" + segment(name);
  const pointer = name => io.request(selection(name));

  function forPack(name) {
    io.check();
    const status = () => io.request(selection(name) + "/status");
    const snapshot = async options => pinned(io, await pointer(name), () => pointer(name), onError, options);
    const read = method => async query => (await snapshot())[method](query);
    function onChange(listener) {
      io.check();
      if (!subscriptions.has(name)) subscriptions.set(name, monitor(status, pollMs, onError));
      const group = subscriptions.get(name);
      const item = {listener};
      group.listeners.add(item);
      if (group.listeners.size === 1) void group.poll();
      return () => {
        if (!group.listeners.delete(item) || group.listeners.size) return;
        group.close();
        subscriptions.delete(name);
      };
    }
    return Object.freeze({status, snapshot, onChange,
      getIcon: read("getIcon"), getSignalIcon: read("getSignalIcon"), getLayers: read("getLayers"),
      getOriginal: read("getOriginal"), batch: read("batch"), listIcons: read("listIcons"),
      getInventory: read("getInventory")});
  }

  return Object.freeze({
    forPack, principal: () => forPack("default"), pointer,
    // A revision never changes, so it stays readable after its selection moved on.
    // It has no selection, so there is nothing to compare for freshness or a rail profile.
    openRevision(revision, options) {
      const {batch, getIcon, getSignalIcon, listIcons, getInventory, getLayers, getOriginal} =
        pinned(io, {revision, generation: revision, iconLimits: true}, undefined, onError, options);
      return Object.freeze({revision, batch, getIcon, getSignalIcon, listIcons, getInventory, getLayers, getOriginal});
    },
    list: () => io.request("selections"),
    dashboard: () => io.request("dashboard"),
    downloadClient: ({version, edition, username, token}) =>
      io.request("clients", "POST", {version, edition, username, token}),
    checkAccount: ({version, edition, username, token}) =>
      io.request("account", "POST", {version, edition, username, token}),
    listSources: () => io.request("sources"),
    async listArtwork(id, {search = "", offset = 0, limit = 100} = {}) {
      if (!sha(id)) throw new Error("Invalid source identity");
      const query = new URLSearchParams({search, offset, limit});
      const page = await io.request("sources/" + id + "/artwork?" + query);
      if (page.id !== id || page.offset !== offset || !Array.isArray(page.files) || page.files.length > limit) {
        throw new Error("Unexpected artwork page");
      }
      return page;
    },
    getSourceOriginal: io.getSourceOriginal,
    declare: (name, value) => value === null ? io.request(application(name), "DELETE") :
      io.request(application(name), "PUT", value),
    inspect: spec => io.request("inspect", "POST", spec),
    select: (name, spec, {packId, expected} = {}) => io.request(selection(name), "POST", {spec, packId, expected}),
    retry: (name, generation) => io.request(selection(name) + "/retry", "POST", {generation}),
    remove: (name, expected) => io.request(selection(name) +
      (expected === undefined ? "" : "?" + new URLSearchParams({expected})), "DELETE"),
    upload: ({name, version, sha1}, stream) => io.request("archives/" + segment(sha1) + "?" +
      new URLSearchParams({name, version}), "PUT", stream, true),
    stats: () => ({...io.stats}),
    async close() {
      for (const group of subscriptions.values()) group.close();
      subscriptions.clear();
      io.close();
    },
  });
}
