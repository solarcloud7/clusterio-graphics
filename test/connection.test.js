import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {PNG} from "pngjs";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {connect} from "../packages/asset-library/connection.js";
import {openStandard} from "../packages/asset-library/catalog.js";

const {legacy} = JSON.parse(await readFile(new URL("./fixtures/chat-relay-v1.json", import.meta.url)));
const sheet = Buffer.from(legacy.png, "base64");
const planet = {category: "space-location", name: "nauvis"};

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
  const directory = await mkdtemp(join(tmpdir(), "asset-controller-"));
  t.after(() => rm(directory, {recursive: true, force: true}));
  async function asset(key, data, ext) {
    const name = key + "." + createHash("sha1").update(data).digest("hex") + ext;
    await writeFile(join(directory, name), data);
    return name;
  }
  const assets = {
    metadata: await asset("metadata", JSON.stringify(legacy.metadata), ".json"),
    spritesheet: await asset("spritesheet", sheet, ".png"),
  };
  const other = PNG.sync.read(sheet);
  other.data.fill(61);
  const changed = await asset("spritesheet", PNG.sync.write(other), ".png");
  const config = {"controller.default_mod_pack_id": 1};
  const instance = {status: "running", config: {get: field => config[field]}};
  const hooks = Object.fromEntries(["modPacksUpdated", "instancesUpdated", "instanceConfigFieldChanged",
    "controllerConfigFieldChanged", "instanceStatusChanged", "shutdown"].map(key => [key, hook()]));
  const pack = {id: 1, exportManifest: {assets}};
  const controller = {hooks, instances: new Map([[20, instance]]), config: instance.config,
    modPacks: new Map([[1, pack], [2, {id: 2, exportManifest: {assets: {...assets, spritesheet: changed}}}]])};
  const open = async plugins => {
    const connection = await connect({controller, plugins}, directory);
    t.after(() => connection.close());
    return connection;
  };
  return {hooks, instance, directory, controller, open, config, pack, assets, changed};
}

test("standard-only discovery works without optional services, native rendering or a client", async t => {
  const {open, hooks} = await setup(t);
  const disabled = t.mock.fn();
  for (const api of [undefined, {checkEnabled: () => false, waitFor: disabled},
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
    assert.equal((await first.getIcon(planet)).source, "standard");
    assert.equal(await second.getIcon({...planet, source: "enhanced"}), undefined);
    assert.equal((await second.getInventory(["item", "space-location"])).length, 2);
    assert.equal(await connection.forInstance(999).getIcon(planet), undefined);
  }
  assert.equal(disabled.mock.callCount(), 0);
  assert.equal(hooks.shutdown.count(), 6);
  await hooks.shutdown.emit();
  for (const event of Object.values(hooks)) assert.equal(event.count(), 0);
});

test("Surface Export follows configured packs and rejects stale snapshots even after identical restoration", async t => {
  const {open, hooks, config, instance, pack, controller, assets, changed} = await setup(t);
  const connection = await open();
  const route = connection.forInstance(20);
  const pinned = connection.forPack(1);
  const first = await route.snapshot();
  const fixed = await pinned.snapshot();
  const image = await first.getIcon(planet);
  const before = await image.toPNG();
  const changes = t.mock.fn();
  const off = route.onChange(changes);
  config["controller.default_mod_pack_id"] = 2;
  await hooks.controllerConfigFieldChanged.emit("controller.default_mod_pack_id");
  assert.throws(first.assertCurrent, /Stale/);
  await assert.rejects(first.getIcon(planet), /Stale/);
  fixed.assertCurrent();
  assert.notDeepEqual(await (await route.getIcon(planet)).toPNG(), before);
  config["factorio.mod_pack_id"] = 1;
  await hooks.instanceConfigFieldChanged.emit(instance, "factorio.mod_pack_id");
  config["controller.default_mod_pack_id"] = 999;
  await hooks.controllerConfigFieldChanged.emit("controller.default_mod_pack_id");
  assert.equal(changes.mock.callCount(), 2);
  const restored = await route.snapshot();
  assert.notEqual(restored.identity, first.identity);
  assert.deepEqual(await (await restored.getIcon(planet)).toPNG(), before);
  assets.spritesheet = changed;
  await hooks.modPacksUpdated.emit([pack]);
  assert.throws(restored.assertCurrent, /Stale/);
  assert.throws(fixed.assertCurrent, /Stale/);
  pack.isDeleted = true;
  await hooks.modPacksUpdated.emit([pack]);
  assert.equal(await route.getIcon(planet), undefined);
  pack.isDeleted = false;
  await hooks.modPacksUpdated.emit([pack]);
  off();
  const last = await route.snapshot();
  instance.status = "deleted";
  await hooks.instanceStatusChanged.emit(instance);
  assert.throws(last.assertCurrent, /Stale/);
  assert.equal(await route.getIcon(planet), undefined);
  controller.instances.delete(20);
  assert.equal(await route.getIcon(planet), undefined);
  assert.equal(changes.mock.callCount(), 5);
  await connection.close();
  await assert.rejects(route.snapshot(), /closed/);
  assert.deepEqual(await image.toPNG(), before);
});

test("unsafe or corrupt standard inputs cannot be served, and failures are retryable", async t => {
  const {directory, assets, open} = await setup(t);
  const pack = (await open()).forPack(1);
  const saved = assets.spritesheet;
  assets.spritesheet = "../" + saved;
  assert.equal(await pack.getIcon(planet), undefined);
  assets.spritesheet = saved;
  await writeFile(join(directory, saved), "bad");
  await assert.rejects(pack.getIcon(planet), /checksum/);
  await writeFile(join(directory, saved), sheet);
  assert.equal((await pack.getIcon(planet)).width, 32);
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
  delayed.resolve(openStandard(legacy.metadata, sheet));
  await assert.rejects(pending, /Stale/);
  assert.equal(await route.getIcon(planet), undefined);
  await connection.close();
});

test("forced sources open independently and automatic reads use only this pack", async t => {
  const {directory, assets, open} = await setup(t);
  const publication = {packId: 1, revision: "rev", fingerprint: "one"};
  const enhanced = openStandard({"space-location": legacy.metadata["space-location"]}, sheet);
  const provider = {catalog: () => publication, onCatalogChanged: () => () => {},
    openReader: async () => { throw Error("corrupt catalog"); }};
  const connection = await open({checkEnabled: () => true, waitFor: async () => provider});
  const pack = connection.forPack(1);
  assert.equal((await pack.getIcon({...planet, source: "standard"})).source, "standard");
  await assert.rejects(pack.getIcon(planet), /corrupt catalog/);
  provider.openReader = async () => enhanced;
  await writeFile(join(directory, assets.spritesheet), "bad");
  assert.equal((await pack.getIcon({...planet, source: "enhanced"})).source, "enhanced");
  assert.equal((await pack.getIcon(planet)).source, "enhanced");
  assert.equal((await pack.getIcon({type: "item", name: "iron-plate"})).source, "standard");
  const cold = (await open({checkEnabled: () => true, waitFor: async () => provider})).forPack(1);
  assert.equal((await cold.getIcon({...planet, source: "enhanced"})).source, "enhanced");
  await assert.rejects(cold.snapshot(), /checksum/);
});
