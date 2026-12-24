// A library in memory for the tests of other programs. It takes the place of the Asset Library plugin.
// Lookup, digests, snapshots and freshness are the same code as in production.
import {coded, failure, invalid} from "./errors.js";
import {createReader, digest, layout, limits} from "./reader/internal.js";
import {createSnapshot} from "./reader/selection.js";

const game = "2.1.25";
const identity = {
  game, build: 1, edition: "full", mods: [{name: "base", version: game}], checksums: {core: "1", base: "2"},
  prototypeChecksum: "1", settingsSha256: digest(""), dumpSha256: digest("dump"), executableSha256: digest("game"),
  runtimeApiSha256: digest("api"), scriptsSha256: digest("scripts"), inputKey: digest("inputs"),
};
const other = {planet: "space-location", virtual: "virtual-signal"};

// A square in one color, which follows from the name unless the test chooses it.
function draw({type, name, category = other[type] ?? type, size = limits[category], color}) {
  if (!Object.hasOwn(limits, category)) {
    throw invalid("Set the category of " + type + "/" + name + " to one of " + Object.keys(limits).join(", "));
  }
  const pixel = Buffer.from(color ?? [...Buffer.from(digest(type + "/" + name), "hex").subarray(0, 3), 255]);
  if (pixel.length !== 4) throw invalid("color needs red, green, blue and alpha from 0 to 255");
  return {entry: {type, name, category, x: 0, y: 0, size}, image: {width: size, height: size, data: Buffer.alloc(size * size * 4, pixel)}};
}

function open(icons) {
  const drawn = icons.map(draw), images = drawn.map(({image}) => image);
  const entries = drawn.map(({entry}, sheet) => ({...entry, sheet}));
  const revision = digest(JSON.stringify(drawn.map(({entry, image}) => [entry, digest(image.data)])));
  return {reader: createReader({...layout(entries, images), images, definitionIdentity: identity}), revision};
}

function hook() {
  const handlers = new Map();
  return {
    attach(name, handler) { handlers.set(name, handler); },
    detach(name) { handlers.delete(name); },
    invoke: (...args) => Promise.all([...handlers.values()].map(handler => handler(...args))),
  };
}

/** @type {typeof import("./testing.js").createTestLibrary} */
export function createTestLibrary({icons = [], packId = 1} = {}) {
  const listeners = new Set(), warnings = [];
  let publication, reader, state, failed;

  function change(next) {
    state = next;
    failed = undefined;
    for (const listener of [...listeners]) listener(packId);
  }

  function publish(icons) {
    const next = open(icons);
    reader = next.reader;
    // A new object is a new publication, even with the same pictures.
    publication = Object.freeze({packId, revision: next.revision, fingerprint: next.revision});
    change({state: "ready", detail: ""});
  }

  function withdraw({state = "failed", reason = "Withdrawn by the test."} = {}) {
    publication = reader = undefined;
    change({state, detail: reason});
  }

  // Published artwork stays approved during an outage, but nothing new can be read.
  function interrupt(error = failure("UNREACHABLE", "fetch failed")) {
    failed = typeof error.code === "string" ? error : coded("UNREACHABLE", error);
  }

  function restore() { failed = undefined; }

  async function openSnapshot(value) {
    const snapshot = createSnapshot({reader, packId, identity: value?.revision, assertCurrent() {
      if (!value || value !== publication) throw failure("STALE", "Stale asset publication");
    }});
    const read = method => async query => {
      if (failed) throw failed;
      return snapshot[method](query);
    };
    if (failed) throw failed;
    return Object.freeze({definitionIdentity: snapshot.definitionIdentity, getIcon: read("getIcon"),
      getSignalIcon: read("getSignalIcon"), listIcons: read("listIcons"), getInventory: read("getInventory")});
  }

  const library = {
    principal: () => packId,
    catalog: id => id === packId ? publication : undefined,
    status: id => ({packId: id, ...(id !== packId ? {state: "unavailable", detail: "Only the controller default is selected"}
      : failed ? {state: "waiting", detail: failed.message} : state)}),
    onCatalogChanged(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    openSnapshot,
  };
  const plugin = {...library, assetLibraryProvider: library};

  const hooks = {modPacksUpdated: hook(), instancesUpdated: hook(), instanceStatusChanged: hook(),
    controllerConfigFieldChanged: hook(), instanceConfigFieldChanged: hook(), shutdown: hook()};
  const config = {"controller.default_mod_pack_id": packId};
  const context = {
    controller: {hooks, config: {get: field => config[field]}, instances: new Map(),
      modPacks: new Map([[packId, {id: packId, name: "Test pack"}]])},
    plugins: {checkEnabled: name => name === "asset_library", waitFor: async name => name === "asset_library" ? plugin : undefined},
    logger: {warn: message => { warnings.push(message); }},
  };

  if (icons.length) publish(icons);
  else withdraw({state: "unavailable", reason: "Nothing is published."});
  return {context, plugin, warnings, publish, withdraw, interrupt, restore, stop: async () => { await hooks.shutdown.invoke(); }};
}
