import assert from "node:assert/strict";
import {test} from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {openChatRelayFixture} from "./fixtures/open-chat-relay.mjs";

const planet = {category: "space-location", name: "nauvis"};
const readers = new Map(await Promise.all([1, 2].map(async id =>
  [id, await openChatRelayFixture({packId: id, seed: 40 + id})])));

function hook() {
  const handlers = new Map();
  return {
    attach(name, fn) { assert.ok(!handlers.has(name)); handlers.set(name, fn); },
    detach(name) { handlers.delete(name); },
    count: () => handlers.size,
    emit: (...args) => Promise.all([...handlers.values()].map(fn => fn(...args))),
  };
}

async function setup(t) {
  const assets = {metadata: "metadata." + "a".repeat(40) + ".json", spritesheet: "spritesheet." + "b".repeat(40) + ".png"};
  const publications = new Map([...readers].map(([packId, reader]) =>
    [packId, {packId, revision: "a1", fingerprint: reader.fingerprint}]));
  const provider = {
    catalog: id => publications.get(id),
    openReader: async publication => readers.get(publication.packId),
    onCatalogChanged: () => () => {},
  };
  const plugins = {checkEnabled: () => true, waitFor: async () => provider};
  const config = {"controller.default_mod_pack_id": 1};
  const instance = {status: "running", config: {get: field => config[field]}};
  const hooks = Object.fromEntries(["modPacksUpdated", "instancesUpdated", "instanceConfigFieldChanged",
    "controllerConfigFieldChanged", "instanceStatusChanged", "shutdown"].map(key => [key, hook()]));
  const pack = {id: 1, exportManifest: {assets}};
  const controller = {hooks, instances: new Map([[20, instance]]), config: instance.config,
    modPacks: new Map([[1, pack], [2, {id: 2}]])};
  const warnings = [], logger = {warn: message => warnings.push(message)};
  const open = async (services = plugins) => {
    const connection = await AssetLibrary.connect({controller, plugins: services, logger});
    t.after(() => connection.close());
    return connection;
  };
  return {hooks, instance, controller, open, config, pack, assets, publications, provider, warnings};
}

test("unavailable providers leave reads empty even with advertised standard assets", async t => {
  const {open, hooks} = await setup(t);
  const disabled = t.mock.fn();
  for (const api of [null, {checkEnabled: () => false, waitFor: disabled},
    {checkEnabled: () => true, waitFor: async () => { throw Error("offline"); }},
    {checkEnabled: () => true, waitFor: async () => ({catalog() {}, openReader() {}, onCatalogChanged() {
      throw Error("failed provider");
    }})},
    {checkEnabled: () => true, waitFor: async () => ({
      catalog: () => ({packId: 99}), openReader() { throw Error("wrong pack"); }, onCatalogChanged: () => () => {},
    })},
    {checkEnabled: () => true, waitFor: async () => ({})}]) {
    const connection = await open(api);
    const pack = connection.forPack(1);
    const [first, second] = await Promise.all([pack.snapshot(), pack.snapshot()]);
    assert.equal(first.identity, second.identity);
    assert.equal(await first.getIcon(planet), undefined);
    assert.equal(await second.getIcon({...planet, source: "enhanced"}), undefined);
    assert.equal((await second.getInventory(["item", "space-location"])).length, 0);
    assert.equal(await connection.forInstance(999).getIcon(planet), undefined);
  }
  assert.equal(disabled.mock.callCount(), 0);
  assert.equal(hooks.shutdown.count(), 6);
  await hooks.shutdown.emit();
  for (const event of Object.values(hooks)) assert.equal(event.count(), 0);
});

test("principal follows the default, unrelated packs stay unsupported, and past reviews stay revoked", async t => {
  const {open, hooks, config, instance, pack} = await setup(t);
  const connection = await open();
  const handle = connection.principal();
  const first = await handle.snapshot();
  const pinned = await connection.forPack(1).snapshot();
  assert.equal(first.packId, 1);
  assert.equal((await first.getIcon(planet)).width, 128);
  assert.deepEqual(await connection.forPack(2).getInventory(["item"]), []);
  config["factorio.mod_pack_id"] = 2;
  const instanceView = connection.forInstance(20);
  assert.equal(await instanceView.getIcon(planet), undefined);
  first.assertCurrent();
  config["controller.default_mod_pack_id"] = 2;
  await hooks.controllerConfigFieldChanged.emit("controller.default_mod_pack_id");
  assert.throws(first.assertCurrent, /Stale/);
  assert.throws(pinned.assertCurrent, /Stale/);
  assert.equal((await handle.snapshot()).packId, 2);
  assert.equal((await instanceView.getIcon(planet)).width, 128);
  const loaded = await instanceView.snapshot();
  instance.status = "deleted";
  await hooks.instanceStatusChanged.emit(instance);
  assert.throws(loaded.assertCurrent, /Stale/);
  assert.equal(await instanceView.getIcon(planet), undefined);
  config["controller.default_mod_pack_id"] = null;
  await hooks.controllerConfigFieldChanged.emit("controller.default_mod_pack_id");
  assert.equal(await handle.getIcon(planet), undefined);
  config["controller.default_mod_pack_id"] = 1;
  await hooks.controllerConfigFieldChanged.emit("controller.default_mod_pack_id");
  assert.notEqual((await handle.snapshot()).identity, first.identity);
  assert.throws(first.assertCurrent, /Stale/);
  pack.isDeleted = true;
  await hooks.modPacksUpdated.emit([pack]);
  assert.deepEqual(await handle.getInventory(["item"]), []);
});

test("no lookup path opens standard files or uses them for snapshot identity", async t => {
  const {pack, open, hooks, publications} = await setup(t);
  assert.equal("openStandard" in AssetLibrary, false);
  let reads = 0;
  Object.defineProperty(pack, "exportManifest", {get() { reads++; throw Error("Unexpected manifest read"); }});
  const handle = (await open()).forPack(1);
  const changed = t.mock.fn();
  handle.onChange(changed);
  const snap = await handle.snapshot();
  assert.equal((await handle.getIcon(planet)).width, 128);
  assert.equal((await handle.getSignalIcon({name: "iron-plate"})).width, 64);
  assert.equal((await handle.listIcons("item")).length, 3);
  assert.equal((await handle.getInventory(["item"])).length, 3);
  await hooks.modPacksUpdated.emit([pack]);
  snap.assertCurrent();
  assert.equal(changed.mock.callCount(), 0);
  publications.delete(1);
  await hooks.modPacksUpdated.emit([pack]);
  assert.throws(snap.assertCurrent, /Stale/);
  assert.equal(await handle.getIcon(planet), undefined);
  assert.deepEqual(await handle.getInventory(["item"]), []);
  assert.equal(reads, 0);
});

test("unsubscribed watches stop polling while previously issued snapshots still notice restoration", async t => {
  const {controller, hooks, open, pack} = await setup(t);
  const connection = await open();
  for (let id = 10; id < 1010; id++) connection.forPack(id).onChange(() => {})();
  const get = t.mock.method(controller.modPacks, "get");
  await hooks.modPacksUpdated.emit([pack]);
  assert.equal(get.mock.callCount(), 0);
  const handle = connection.forPack(1);
  handle.onChange(() => {})();
  const off = connection.forPack(1).onChange(() => {});
  const before = await handle.snapshot();
  off();
  pack.isDeleted = true;
  await hooks.modPacksUpdated.emit([pack]);
  pack.isDeleted = false;
  await hooks.modPacksUpdated.emit([pack]);
  assert.throws(before.assertCurrent, /Stale/);
  assert.notEqual((await connection.forPack(1).snapshot()).identity, before.identity);
});

test("a delayed open cannot return art after the selected pack changes", async t => {
  const {controller, hooks, config} = await setup(t);
  controller.modPacks.get(1).exportManifest = undefined;
  const delayed = Promise.withResolvers();
  const publication = {packId: 1, revision: "rev", fingerprint: "one"};
  const provider = {catalog: id => id === 1 ? publication : undefined, openReader: () => delayed.promise,
    onCatalogChanged: () => () => {}};
  const connection = await AssetLibrary.connect({controller,
    plugins: {checkEnabled: name => name === "graphics", waitFor: async () => provider}});
  const route = connection.forInstance(20);
  const pending = route.getIcon(planet);
  config["factorio.mod_pack_id"] = 3;
  await hooks.instanceConfigFieldChanged.emit(controller.instances.get(20), "factorio.mod_pack_id");
  delayed.resolve(readers.get(1));
  await assert.rejects(pending, /Stale/);
  assert.equal(await route.getIcon(planet), undefined);
  await connection.close();
});

test("catalog failures are visible and retryable without changing source", async t => {
  const {open, provider} = await setup(t);
  const handle = (await open()).forPack(1);
  const original = provider.openReader;
  provider.openReader = async () => { throw Error("corrupt catalog"); };
  await assert.rejects(handle.getIcon(planet), /corrupt catalog/);
  await assert.rejects(handle.snapshot(), /corrupt catalog/);
  provider.openReader = original;
  assert.equal((await handle.getIcon(planet)).width, 128);
  assert.equal(await handle.getIcon({type: "item", name: "absent"}), undefined);
});

test("errors of a controller connection have codes, also those that the plugin raised without one", async t => {
  const {open, provider, publications} = await setup(t);
  const connection = await open();
  const pack = connection.forPack(1);
  const {openReader} = provider;
  provider.openReader = async () => { throw Object.assign(Error("Restarting"), {status: 503}); };
  await assert.rejects(pack.snapshot(), {code: "SERVICE_UNAVAILABLE", status: 503, message: "Restarting"});
  provider.openReader = async () => { throw Error("Broken"); };
  await assert.rejects(pack.snapshot(), {code: "SERVICE_FAILED", message: "Broken"});
  provider.openReader = async () => { throw Object.assign(Error("Denied"), {code: "FORBIDDEN"}); };
  await assert.rejects(pack.snapshot(), {code: "FORBIDDEN"});
  const changed = t.mock.fn();
  pack.onChange(changed);
  provider.openReader = async () => { publications.delete(1); throw Error("Withdrawn"); };
  await assert.rejects(pack.snapshot(), {code: "STALE", message: "Withdrawn"});
  assert.equal(changed.mock.callCount(), 0);
  publications.set(1, {packId: 1, revision: "a2"});
  provider.openReader = openReader;
  const snapshot = await pack.snapshot();
  publications.delete(1);
  assert.throws(snapshot.assertCurrent, {code: "STALE", message: "Stale asset snapshot"});
  assert.throws(() => connection.forPack("1"), {code: "INVALID_ARGUMENT", name: "TypeError"});
  assert.throws(() => pack.onChange(), {code: "INVALID_ARGUMENT"});
  await assert.rejects(pack.getIcon({name: "iron-plate"}), {code: "INVALID_ARGUMENT"});
  await connection.close();
  await assert.rejects(pack.snapshot(), {code: "CLOSED"});
});

test("a catalog that fails during a read never hides the error of the read", async t => {
  const {open, provider} = await setup(t);
  const pack = (await open()).forPack(1), {catalog, openReader} = provider;
  const snapshot = await pack.snapshot();
  const breaks = () => { throw Error("Synthetic catalog"); };
  provider.openReader = async () => { provider.catalog = breaks; throw Object.assign(Error("Busy"), {status: 503}); };
  await assert.rejects(pack.snapshot(), {code: "SERVICE_UNAVAILABLE", message: "Busy"});
  assert.throws(snapshot.assertCurrent, {code: "SERVICE_FAILED", message: "Synthetic catalog"});
  Object.assign(provider, {catalog, openReader});
  snapshot.assertCurrent();
});

test("an error of a plugin without codes gets the code that its cause deserves", async t => {
  const {open, provider, publications} = await setup(t);
  const connection = await open(), pack = connection.forPack(1);
  const refused = Object.assign(Error("connect"), {code: "ECONNREFUSED"});
  for (const [error, expected] of [
    [new TypeError("fetch failed", {cause: refused}), {code: "UNREACHABLE", cause: refused}],
    [new TypeError("terminated"), {code: "UNREACHABLE"}],
    [new DOMException("Too slow", "TimeoutError"), {code: "TIMEOUT", name: "TimeoutError"}],
    [Object.assign(Error("Denied"), {status: 403}), {code: "FORBIDDEN", status: 403}],
    // Its own code is none of ours. A consumer could not look it up.
    [Object.assign(Error("Disk"), {code: "ENOENT"}), {code: "SERVICE_FAILED", message: "Disk"}],
    [Object.freeze(Error("Frozen")), {code: "SERVICE_FAILED", message: "Frozen"}],
    ["Only text", {code: "SERVICE_FAILED", message: "Only text"}],
  ]) {
    provider.openReader = async () => { throw error; };
    await assert.rejects(pack.snapshot(), expected);
    provider.status = () => { throw error; };
    await assert.rejects(pack.status(), expected);
  }
  provider.catalog = () => { throw Error("Synthetic catalog"); };
  await assert.rejects(pack.snapshot(), {code: "SERVICE_FAILED", message: "Synthetic catalog"});
  await assert.rejects(pack.status(), {code: "SERVICE_FAILED"});
  provider.catalog = id => publications.get(id);
});

test("a read that the plugin cut off is never blamed on the open connection", async t => {
  const {open, provider, publications} = await setup(t);
  const connection = await open(), pack = connection.forPack(1);
  const cut = [Object.assign(Error("Asset Library connection closed"), {code: "CLOSED"}), new DOMException("This operation was aborted", "AbortError")];
  let error;
  const read = async () => { throw error; };
  provider.openSnapshot = async () => ({getIcon: async () => ({width: 1, height: 1, toPNG: read, toRGBA: read}), listIcons: read});
  for (error of cut) {
    publications.set(1, {packId: 1});
    const snapshot = await pack.snapshot(), image = await snapshot.getIcon(planet);
    for (const call of [() => snapshot.listIcons("item"), image.toPNG, image.toRGBA]) {
      await assert.rejects(call(), {code: "SERVICE_UNAVAILABLE", message: "The plugin closed its connection to the service", cause: error});
    }
    // The address of the service changed, so its artwork is withdrawn as well.
    publications.delete(1);
    await assert.rejects(image.toPNG(), {code: "STALE"});
  }
  publications.set(1, {packId: 1});
  const image = await pack.getIcon(planet);
  await connection.close();
  await assert.rejects(image.toPNG(), {code: "CLOSED"});
});

test("a pack without artwork says its state and the reason, and asks the plugin each time", async t => {
  const {open, provider, publications, config, controller} = await setup(t);
  const alone = await (await open(null)).principal().status();
  assert.deepEqual(alone, {packId: 1, state: "unavailable", available: false, reason: "No plugin offers the Asset Library."});
  const connection = await open();
  const pack = connection.principal();
  assert.deepEqual(await pack.status(), {packId: 1, state: "unknown", available: true, reason: "The plugin does not report its state."});
  let answer = {state: "waiting", detail: "Synthetic outage"};
  provider.status = packId => ({packId, ...answer});
  assert.deepEqual(await pack.status(), {packId: 1, state: "waiting", available: true, reason: "Synthetic outage"});
  publications.delete(1);
  answer = {state: "failed", detail: "Synthetic refusal"};
  assert.deepEqual(await pack.status(), {packId: 1, state: "failed", available: false, reason: "Synthetic refusal"});
  answer = {state: "from a later plugin", detail: "Synthetic news"};
  assert.deepEqual(await pack.status(), {packId: 1, state: "unknown", available: false, reason: "Synthetic news"});
  answer = {state: "ready", detail: ""};
  assert.equal((await connection.forPack(2).status()).available, false);
  assert.equal((await pack.status()).reason, undefined);
  controller.modPacks.get(1).isDeleted = true;
  for (const [subject, reason] of [[pack, /mod pack does not exist/], [connection.forInstance(999), /instance does not exist/]]) {
    const status = await subject.status();
    assert.equal(status.state, "unavailable");
    assert.match(status.reason, reason);
  }
  config["controller.default_mod_pack_id"] = null;
  assert.match((await pack.status()).reason, /No mod pack is selected/);
  await connection.close();
  await assert.rejects(pack.status(), {code: "CLOSED"});
});

test("one failing consumer never stops the others, and an unsubscribed one hears nothing more", async t => {
  const {open, hooks, pack, publications, warnings} = await setup(t);
  const connection = await open(), handle = connection.principal();
  const calls = {first: 0, last: 0, left: 0, elsewhere: 0};
  handle.onChange(() => { calls.first++; });
  handle.onChange(() => { throw Error("Synthetic listener"); });
  handle.onChange(async () => { throw Error("Synthetic promise"); });
  const leave = handle.onChange(() => { calls.left++; });
  handle.onChange(() => { calls.last++; });
  (await open()).forPack(1).onChange(() => { calls.elsewhere++; });
  const change = async revision => {
    if (revision) publications.set(1, {packId: 1, revision, fingerprint: revision});
    else publications.delete(1);
    await hooks.modPacksUpdated.emit([pack]);
  };
  await change("a2");
  assert.deepEqual(calls, {first: 1, last: 1, left: 1, elsewhere: 1});
  await t.waitFor(() => assert.deepEqual(warnings.toSorted(), ["Asset Library: Error: Synthetic listener", "Asset Library: Error: Synthetic promise"]));
  leave();
  leave();
  await change();
  assert.deepEqual(calls, {first: 2, last: 2, left: 1, elsewhere: 2});
  await connection.close();
  await change("a3");
  assert.deepEqual(calls, {first: 2, last: 2, left: 1, elsewhere: 3});
});

test("a failed lookup of the plugin reaches the log and leaves an empty library", async t => {
  const {open, warnings} = await setup(t);
  for (const [waitFor, expected] of [
    [async () => { throw Error("Synthetic lookup"); }, /Synthetic lookup/],
    [async () => undefined, /Catalog provider unavailable/],
    [async () => ({catalog() {}, openReader() {}, onCatalogChanged() { throw Error("Synthetic subscription"); }}), /Synthetic subscription/],
  ]) {
    warnings.length = 0;
    const connection = await open({checkEnabled: name => name === "graphics", waitFor});
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^Asset Library: .*plugin graphics/);
    assert.match(warnings[0], expected);
    assert.deepEqual(await connection.principal().getInventory(["item"]), []);
  }
  warnings.length = 0;
  await open({checkEnabled: () => false});
  assert.deepEqual(warnings, []);
  await open({checkEnabled() { throw Error("Synthetic registry"); }});
  assert.deepEqual(warnings, ["Asset Library: Error: Synthetic registry"]);
});

// Load plugins as Clusterio does. All start together, and each can wait for what another one returns.
function load(controller, entrypoints) {
  const settled = new Map(Object.keys(entrypoints).map(name => [name, Promise.withResolvers()]));
  controller.pluginInfos = [...settled.keys()].map(name => ({name, controllerEntrypoint: "controller.js"}));
  controller.loadedPlugins = new Set();
  const asked = [];
  // The real loader stops waiting after 30 seconds unless it is told otherwise.
  const plugins = {checkEnabled: name => settled.has(name), waitFor(name, timeoutMs = 30_000) {
    asked.push(name);
    const late = new Promise(resolve => { setTimeout(resolve, timeoutMs).unref(); });
    return Promise.race([settled.get(name).promise, late]);
  }};
  const loaded = Promise.all(controller.pluginInfos.map(async ({name}) => settled.get(name).resolve(await entrypoints[name](plugins))))
    .then(() => { controller.loadedPlugins = new Set(controller.pluginInfos); });
  return {plugins, asked, loaded};
}

test("a plugin with any name is found by its offer, and no two consumers wait for each other", {timeout: 5000}, async t => {
  const {open, provider, controller, warnings} = await setup(t);
  const changed = t.mock.fn(), packs = [];
  const consumer = async plugins => {
    const pack = (await open(plugins)).principal();
    pack.onChange(changed);
    packs.push(pack);
    return {};
  };
  const slow = Promise.withResolvers();
  const {plugins, loaded} = load(controller, {first: consumer, second: consumer, artwork: () => slow.promise});
  // Both consumers finish loading while the library still starts.
  await Promise.all(["first", "second"].map(plugins.waitFor));
  assert.deepEqual(await Promise.all(packs.map(async pack => (await pack.status()).available)), [false, false]);
  slow.resolve({assetLibraryProvider: provider});
  await loaded;
  await t.waitFor(() => assert.equal(changed.mock.callCount(), 2));
  for (const pack of packs) assert.equal((await pack.getIcon(planet)).width, 128);
  // Once every plugin has loaded, the library is there at once.
  assert.equal((await (await open(plugins)).principal().getIcon(planet)).width, 128);
  assert.deepEqual(warnings, []);
});

test("a plugin with a known name can offer the library too, and then no other plugin is asked", async t => {
  const {open, provider, controller} = await setup(t);
  const {plugins, asked, loaded} = load(controller, {asset_library: async () => ({assetLibraryProvider: provider}), other: async () => ({})});
  await loaded;
  assert.equal((await (await open(plugins)).principal().getIcon(planet)).width, 128);
  assert.deepEqual(asked, ["asset_library"]);
});

test("the log and the status name the plugin that can't be used and what it lacks", async t => {
  const {open, controller, provider, warnings} = await setup(t);
  for (const [entrypoints, reason, logged = ""] of [
    [{graphics: async () => ({catalog() {}})}, "The plugin graphics lacks onCatalogChanged and openSnapshot."],
    [{asset_library: async () => undefined}, "The plugin asset_library did not load."],
    [{artwork: async () => ({assetLibraryProvider: {...provider, openReader: undefined}}), other: async () => ({})}, "The plugin artwork lacks openSnapshot."],
    [{artwork: async () => ({assetLibraryProvider: {...provider, onCatalogChanged() {}}})},
      "The plugin artwork gave no way to unsubscribe from onCatalogChanged."],
    [{artwork: async () => ({get assetLibraryProvider() { throw Error("Synthetic offer"); }})}, "The plugin artwork failed.", " Error: Synthetic offer"],
  ]) {
    warnings.length = 0;
    const {plugins, loaded} = load(controller, entrypoints);
    await loaded;
    const connection = await open(plugins);
    assert.deepEqual(warnings, ["Asset Library: Catalog provider unavailable. " + reason + logged]);
    assert.deepEqual(await connection.principal().status(), {packId: 1, state: "unavailable", available: false, reason});
  }
  // A plugin that offers nothing is not worth a warning.
  warnings.length = 0;
  const {plugins, loaded} = load(controller, {other: async () => ({}), silent: async () => undefined});
  await loaded;
  await open(plugins);
  assert.deepEqual(warnings, []);
});

test("a late offer whose catalog fails is logged and does not end the process", async t => {
  const {open, provider, controller, warnings} = await setup(t);
  const late = Promise.withResolvers();
  const {plugins, loaded} = load(controller, {artwork: () => late.promise});
  (await open(plugins)).principal().onChange(() => {});
  late.resolve({assetLibraryProvider: {...provider, catalog() { throw Error("Synthetic catalog"); }}});
  await loaded;
  await t.waitFor(() => assert.deepEqual(warnings, ["Asset Library: Error: Synthetic catalog"]));
});

test("an offer that arrives after the connection closed is ignored", async t => {
  const {open, provider, controller} = await setup(t);
  const late = Promise.withResolvers(), subscribe = t.mock.method(provider, "onCatalogChanged");
  const {plugins, loaded} = load(controller, {artwork: () => late.promise});
  await (await open(plugins)).close();
  late.resolve({assetLibraryProvider: provider});
  await loaded;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(subscribe.mock.callCount(), 0);
});

test("a plugin that keeps its own connection under the name of the offer is no offer", async t => {
  const {provider, controller, warnings} = await setup(t);
  const {plugins, loaded} = load(controller, {bystander: async () => ({assetLibraryProvider: {principal() {}, close() {}}}),
    consumer: async () => ({assetLibraryProvider: provider}), text: async () => ({assetLibraryProvider: "soon"})});
  await loaded;
  const connection = await AssetLibrary.connect({controller, plugins, plugin: {name: "consumer"}, logger: {warn: message => warnings.push(message)}});
  assert.equal((await connection.principal().status()).available, false);
  assert.deepEqual(warnings, []);
  await connection.close();
});

test("with two offers the log says which one is used", async t => {
  const {open, provider, controller, warnings} = await setup(t);
  const second = {...provider, onCatalogChanged: t.mock.fn(() => () => {})};
  const {plugins, loaded} = load(controller, {artwork: async () => ({assetLibraryProvider: provider}),
    copy: async () => ({assetLibraryProvider: second}), broken: async () => ({assetLibraryProvider: {catalog() {}}})});
  await loaded;
  assert.equal((await (await open(plugins)).principal().getIcon(planet)).width, 128);
  assert.deepEqual(warnings, ["Asset Library: Two plugins offer the Asset Library. Using artwork and not copy."]);
  assert.equal(second.onCatalogChanged.mock.callCount(), 0);
});

test("while plugins load, the status says that the search goes on", async t => {
  const {open, controller} = await setup(t);
  const other = Promise.withResolvers();
  const {plugins, loaded} = load(controller, {other: () => other.promise});
  const pack = (await open(plugins)).principal();
  assert.deepEqual(await pack.status(), {packId: 1, state: "checking", available: false, reason: "The plugins of the controller are still loading."});
  other.resolve({});
  await loaded;
  await t.waitFor(async () => assert.deepEqual(await pack.status(),
    {packId: 1, state: "unavailable", available: false, reason: "No plugin offers the Asset Library."}));
});

test("a library that takes longer than half a minute to load holds nobody up and is still found", async t => {
  const {open, provider, controller, warnings} = await setup(t);
  const slow = Promise.withResolvers(), changed = t.mock.fn();
  const {plugins, asked} = load(controller, {asset_library: () => slow.promise});
  t.mock.timers.enable({apis: ["setTimeout"]});
  const opening = open(plugins);
  t.mock.timers.tick(30_000);
  const pack = (await opening).principal();
  pack.onChange(changed);
  const reason = "The plugin asset_library is still loading. Its artwork appears when it is ready.";
  assert.deepEqual(await pack.status(), {packId: 1, state: "checking", available: false, reason});
  assert.deepEqual(warnings, ["Asset Library: Catalog provider unavailable. " + reason]);
  t.mock.timers.reset();
  slow.resolve({assetLibraryProvider: provider});
  await t.waitFor(() => assert.equal(changed.mock.callCount(), 1));
  assert.equal((await pack.getIcon(planet)).width, 128);
  assert.deepEqual(asked, ["asset_library"]);
});

test("without an offer the plugin is found by its name, or by its earlier one", async t => {
  const {open, provider, warnings} = await setup(t);
  for (const [enabled, expected] of [[["asset_library"], "asset_library"], [["graphics"], "graphics"], [["graphics", "asset_library"], "asset_library"]]) {
    const asked = [];
    const connection = await open({checkEnabled: name => enabled.includes(name), waitFor: async name => { asked.push(name); return provider; }});
    assert.ok((await connection.principal().snapshot()).identity);
    assert.deepEqual(asked, [expected]);
    await connection.close();
  }
  // Only one name is ever waited for. A second one would double the wait and the warnings.
  const waitFor = t.mock.fn(async () => undefined);
  await open({checkEnabled: () => true, waitFor});
  assert.equal(waitFor.mock.callCount(), 1);
  assert.deepEqual(warnings, ["Asset Library: Catalog provider unavailable. The plugin asset_library did not load."]);
});
