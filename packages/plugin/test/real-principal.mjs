// Optional, real offline client acceptance. No controller, game server or Discord connection.
import assert from "node:assert/strict";
import {hash, randomUUID} from "node:crypto";
import {observeDecodes, pixelWork} from "../../../test/fixtures/processing.mjs";
import {mkdtemp, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {tmpdir} from "node:os";
import {setTimeout as sleep} from "node:timers/promises";
import {AsyncHook, ModPack, ModStore, SubscriptionController, registerPluginMessages} from "@clusterio/lib";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import setupController from "../controller/index.js";
import {describePack} from "../controller/pack.js";
import {listen, openService} from "../../service/src/index.js";
import {LibraryCommand, plugin} from "../index.js";
import {sample, sampleArchive, startupKey} from "../../../test/fixtures/startup.mjs";

const [dataDir, staged] = process.argv.slice(2);
assert.ok(dataDir, "Supply a clean full client data/ and optionally a staged mods/ with mod-list.json");
const game = JSON.parse(await readFile(join(dataDir, "base", "info.json"))).version;
const builtin = ModPack.getBuiltinModNames(game);
const list = staged ? JSON.parse(await readFile(join(staged, "mod-list.json"))).mods.filter(m => m.enabled)
  : (await readdir(dataDir)).filter(name => builtin.includes(name)).map(name => ({name, enabled: true}));
for (const mod of list) {
  if (builtin.includes(mod.name)) mod.version = game;
  else {
    const bytes = await readFile(join(staged, mod.name + "_" + mod.version + ".zip"));
    mod.sha1 = hash("sha1", bytes);
  }
}
const generated = !staged && await sampleArchive(game);
if (generated) list.push({...sample, enabled: true, sha1: hash("sha1", generated)});

function make(id, mods) {
  const pack = new ModPack();
  Object.assign(pack, {id, factorioVersion: game, mods: new Map(mods.map(m => [m.name, m]))});
  Object.defineProperty(pack, "exportManifest", {get() { throw Error("Clusterio export read"); }});
  return pack;
}
const packs = new Map([[1, make(1, list.filter(m => builtin.includes(m.name)))], [2, make(2, list)]]);
if (generated) packs.get(2).settings.startup.set(startupKey, {value: true});
const dir = await mkdtemp(join(tmpdir(), "graphics-real-"));
const modsDir = staged ?? dir;
const service = await openService({directory: join(dir, "service")});
const token = randomUUID();
const readToken = randomUUID();
const http = await listen(service, {readToken, controllerToken: token});
const direct = AssetLibrary.connectService({url: http.url, token: readToken});
const fields = {"controller.default_mod_pack_id": 1, "asset_library.service_url": http.url};
const config = {get: key => fields[key]};
const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "shutdown"]
  .map(key => [key, new AsyncHook()]));
registerPluginMessages([plugin]);
let command;
const controller = {config, hooks, modPacks: packs, instances: new Map(), subscriptions: new SubscriptionController(),
  modStore: new ModStore(modsDir, new Map(list.map(pin => [pin.name + "_" + pin.version + ".zip", pin]))),
  handle(type, handle) {
    if (type === LibraryCommand) command = handle;
    else assert.ok(plugin.messages.includes(type), type.name);
  },
  sendTo() { throw new Error("Unexpected host access"); },
};

const decodes = observeDecodes();
async function plate(snapshot, name = "iron-plate") {
  const icon = await snapshot.getIcon({type: "item", name});
  return icon.toPNG();
}
try {
  if (generated) await writeFile(join(dir, sample.name + "_" + sample.version + ".zip"), generated);
  await service.importInstallation({game, directory: resolve(dataDir, "..")});
  const provider = await setupController({controller, plugin, logger: {...console, audit: console.log, verbose: console.debug}}, {token});
  const connection = await AssetLibrary.connect({controller, plugins: {
    checkEnabled: () => true, waitFor: async () => provider,
  }});
  const principal = connection.principal();
  // Optional integration with a trusted, locally built Relay checkout.
  const relayPath = process.env.CHAT_RELAY_CHECKOUT;
  const relay = relayPath && (await import(pathToFileURL(join(relayPath, "dist/node/lib/exportedIcons.js"))))
    .exportedIconLookup(join(dir, "no-static-files"), connection);
  async function checkRelay(id) {
    if (!relay) return;
    const pack = {id, updatedAtMs: 1};
    const {achievementIcon, researchIcon, ironPlateIcon, achievements, research} = await relay.preview(pack);
    for (const icon of [achievementIcon, researchIcon, ironPlateIcon]) {
      assert.equal(Buffer.from(icon, "base64").toString("hex", 0, 8), "89504e470d0a1a0a");
    }
    const {entries, revision} = await relay.catalog(pack);
    const planet = id === 2 && list.some(m => m.name === "maraxsis") ? "maraxsis" : "nauvis";
    const location = entries.find(row => row.ref.category === "space-location" && row.ref.id === planet);
    assert.ok(location);
    const [thumb] = await relay.thumbnails(pack, [location.ref], revision);
    assert.ok(thumb);
    console.log("Chat Relay without static exports", {id, achievements, research, review: entries.length, planet});
    return revision;
  }
  async function inspect(id, operation) {
    const until = Date.now() + 600_000;
    while (!["resolved", "ready"].includes(provider.status(id).state)) {
      const status = provider.status(id);
      if (Date.now() > until || ["failed", "unavailable"].includes(status.state)) throw Error(JSON.stringify(status));
      await sleep(100);
    }
    const snap = await principal.snapshot();
    assert.equal(snap.packId, id);
    const identity = snap.definitionIdentity;
    assert.equal(identity.game, game);
    assert.deepEqual(identity.mods.map(mod => mod.name).sort(), [...packs.get(id).mods.keys()].sort());
    identity.mods.length = 0;
    assert.ok(snap.definitionIdentity.mods.length);
    const icons = await snap.getInventory(["item","quality","space-location","technology","achievement"]);
    const planet = await snap.getIcon({type: "planet", name: "nauvis"});
    assert.ok(planet.width >= 128);
    assert.equal((await planet.toPNG()).readUInt32BE(16), planet.width);
    const stats = service.stats();
    const {distinct, repeated} = decodes.report(stats);
    console.log(JSON.stringify({operation, id, game, build: identity.build, stats, distinct, repeated,
      downloads: http.stats.downloads,
      relay: icons.length, nauvis: planet.width, dump: identity.dumpSha256, mods: snap.definitionIdentity.mods.map(m => m.name)}));
    return snap;
  }
  const first = await inspect(1, "cold stock");
  const firstReview = await checkRelay(1);
  const pinned = await direct.forPack("clusterio.default").snapshot();
  const iron = await plate(first);
  const copper = await plate(first, "copper-plate");
  if (generated) assert.ok(!iron.equals(copper));
  assert.equal(service.stats().definitions.runs, 1);
  assert.equal(provider.catalog(2), undefined);
  await hooks.modPacksUpdated.invoke([packs.get(2)]);
  first.assertCurrent();
  const before = service.stats();
  await command({action: "rebuild", packId: 1});
  await inspect(1, "forced warm rebuild");
  assert.equal(await checkRelay(1), firstReview);
  assert.equal(service.stats().definitions.runs, 1);
  assert.deepEqual(pixelWork(service.stats()), pixelWork(before));
  assert.equal(service.stats().acquisition.archives, before.acquisition.archives);
  fields["controller.default_mod_pack_id"] = 2;
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  assert.throws(first.assertCurrent, /Stale/);
  const second = await inspect(2, "switch to mods");
  if (generated) {
    assert.ok((await plate(second)).equals(copper), "startup override must return copper");
    assert.ok((await plate(pinned)).equals(iron), "a pinned reader must finish with the original iron");
    const source = await pinned.getOriginal("__base__/graphics/icons/iron-plate.png");
    assert.ok((await source.toPNG()).equals(await readFile(join(dataDir, "base/graphics/icons/iron-plate.png"))));
    assert.deepEqual(pixelWork(service.stats()), pixelWork(before));
    assert.equal(service.stats().storage.integrityReads, before.storage.integrityReads);
    assert.equal(service.stats().acquisition.archives, 1);
  }
  if (relay) {
    assert.equal(await relay.catalog({id: 1}), undefined);
    assert.notEqual(await checkRelay(2), firstReview);
  }
  assert.ok(service.stats().definitions.runs <= 2);
  if (list.some(m => m.name === "maraxsis")) assert.ok(await second.getIcon({type: "planet", name: "maraxsis"}));
  assert.equal(await connection.forPack(1).getIcon({type: "planet", name: "nauvis"}), undefined);
  // Independent parity check. Run against the original ZIPs only in this test.
  const spec = describePack(packs.get(2));
  const roots = {core: join(dataDir, "core")};
  for (const pin of spec.mods) roots[pin.name] = pin.sha1 ?
    join(modsDir, pin.name + "_" + pin.version + ".zip") : join(dataDir, pin.name);
  const reference = await AssetLibrary.resolveDefinitions({game, mods: spec.mods,
    settings: spec.settings && Buffer.from(spec.settings, "base64"), roots, directory: join(dir, "zip-reference")});
  assert.equal(reference.definitionIdentity.dumpSha256, second.definitionIdentity.dumpSha256);
  assert.deepEqual(reference.definitionIdentity.checksums, second.definitionIdentity.checksums);
  assert.equal(reference.definitionIdentity.prototypeChecksum, second.definitionIdentity.prototypeChecksum);
  if (relay) await relay.close();
  else await connection.close();
  console.log("Real principal pack acceptance passed");
} finally {
  decodes.close();
  await direct.close();
  await hooks.shutdown.invoke();
  await http.close();
  await service.close();
  await rm(dir, {recursive: true, force: true, maxRetries: 3});
}
