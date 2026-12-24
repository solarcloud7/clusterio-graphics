// A library in memory for the tests of other programs. It takes the place of the Asset Library plugin.
// Lookup, digests, snapshots and freshness are the same code as in production. What the service and the plugin add is
// repeated here in short. test/contracts/kit.test.js compares both with the real ones.
import {segment} from "./client/transport.js";
import {coded, failure, hasCode, invalid, networkCode, statusCode} from "./errors.js";
import {createReader, digest, layout, limits} from "./reader/internal.js";
import {createSnapshot, iconQuery, signalQuery} from "./reader/selection.js";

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

// The service refuses these before it looks for the icon.
function accept({type, category, name}) {
  const valid = text => typeof text === "string" && !!text && text.length <= 512;
  const refuse = message => failure("REQUEST_REFUSED", message, {status: 400});
  if (!(type === undefined ? valid(category) : category === undefined && valid(type))) throw refuse("Specify either type or category");
  if (!valid(name)) throw refuse("Expected asset name");
}

/** @type {Set<unknown>} */
const outages = new Set(["UNREACHABLE", "TIMEOUT", "SERVICE_UNAVAILABLE", "SERVICE_FAILED"]);
/** @type {Set<unknown>} */
const refusals = new Set(["UNAUTHORIZED", "FORBIDDEN", "CONFLICT", "INCOMPATIBLE_SERVICE"]);
const failureStates = {INCOMPATIBLE_SERVICE: "incompatible", FORBIDDEN: "failed"};
// The plugin keeps the words of the service in its log and says this instead.
const reasons = {
  UNREACHABLE: "The controller could not reach the Asset Library.",
  TIMEOUT: "The Asset Library took too long to answer.",
  UNAUTHORIZED: "The Asset Library doesn't accept the controller's token.",
  FORBIDDEN: "The Asset Library doesn't allow this controller to do that.",
  CONFLICT: "The Asset Library has something else than this controller selected.",
  SERVICE_FAILED: "The Asset Library failed. Its log says why.",
  SERVICE_UNAVAILABLE: "The Asset Library couldn't do this right now.",
};
const explain = ({code, message}) => code === "INCOMPATIBLE_SERVICE" ? message
  : reasons[code] ?? "The Asset Library gave an unexpected answer. The controller's log says more.";

/** @type {typeof import("./testing.js").createTestLibrary} */
export function createTestLibrary({icons = [], packId = 1} = {}) {
  const listeners = new Set(), warnings = [], downloaded = new Set();
  let catalog, publication, state, failed;

  // A new object is a new publication, even with the same pictures.
  function set(next, available) {
    state = next;
    publication = available ? Object.freeze({packId, revision: catalog.revision, fingerprint: catalog.revision}) : undefined;
  }
  const announce = () => { for (const listener of [...listeners]) listener(packId); };

  function change(next, available) {
    set(next, available);
    announce();
  }

  function publish(icons) {
    catalog = open(icons);
    failed = undefined;
    change({state: "resolved", detail: ""}, true);
  }

  function withdraw({state = "failed", reason = "Withdrawn by the test."} = {}) {
    catalog = failed = undefined;
    change({state, detail: reason}, false);
  }

  function interrupt(error = failure("UNREACHABLE", "fetch failed")) {
    failed = hasCode(error) ? error : coded(error.status ? statusCode(error.status) : networkCode(error) ?? "UNREACHABLE", error);
  }

  function restore() {
    failed = undefined;
    if (catalog && !publication) change({state: "resolved", detail: ""}, true);
  }

  async function openSnapshot(value) {
    // Artwork stays approved during an outage. A refusal withdraws it.
    function reach(withdraws = refusals.has(failed?.code) || failed?.status === 409) {
      if (!failed) return;
      if (withdraws && value === publication) {
        set({state: failureStates[failed.code] ?? "waiting", detail: explain(failed)}, false);
        // The caller learns from its own error first.
        setImmediate(announce);
      }
      throw failed;
    }
    const snapshot = createSnapshot({reader: catalog?.reader, packId, identity: value?.revision, assertCurrent() {
      if (!value || value !== publication) throw failure("STALE", "Stale asset publication");
    }});
    snapshot.assertCurrent();
    reach(!outages.has(failed?.code));

    // The pixels are downloaded when they are first used, and kept from then on.
    function picture(image) {
      const download = read => async () => {
        const key = digest(image.width + ":" + digest(await image.toRGBA()));
        if (!downloaded.has(key)) reach();
        downloaded.add(key);
        return read();
      };
      return image && Object.freeze({...image, toPNG: download(image.toPNG), toRGBA: download(image.toRGBA)});
    }
    async function getIcon(query) {
      iconQuery(query);
      reach();
      accept(query);
      return picture(await snapshot.getIcon(query));
    }
    return Object.freeze({definitionIdentity: snapshot.definitionIdentity, getIcon,
      getSignalIcon: async signal => getIcon(signalQuery(signal)),
      async listIcons(category) {
        segment(category);
        reach();
        return snapshot.listIcons(category);
      },
      async getInventory(categories) {
        for (const category of new Set(categories)) {
          segment(category);
          reach();
        }
        return snapshot.getInventory(categories);
      }});
  }

  const library = {
    principal: () => packId,
    catalog: id => id === packId ? publication : undefined,
    status: id => ({packId: id, ...(id !== packId ? {state: "unavailable", detail: "Only the controller default is selected"}
      : outages.has(failed?.code) ? {state: "waiting", detail: explain(failed)} : state)}),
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
