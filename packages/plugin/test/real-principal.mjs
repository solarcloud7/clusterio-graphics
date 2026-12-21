// Optional, real offline client acceptance. No controller, game server or Discord connection.
import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {mkdtemp, readFile, rm, readdir} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {tmpdir} from "node:os";
import {setTimeout as sleep} from "node:timers/promises";
import {Address, AsyncHook, ModPack, Link, VirtualConnector, registerPluginMessages} from "@clusterio/lib";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import setupController from "../controller.js";
import {hostSession} from "../host.js";
import {GraphicsTransfer, GraphicsCommand, plugin} from "../index.js";

const [dataDir, modsDir] = process.argv.slice(2);
assert.ok(dataDir && modsDir, "Supply the matching client data/ and a staged mods/ with mod-list.json");
const game = JSON.parse(await readFile(join(dataDir, "base", "info.json"))).version;
const list = JSON.parse(await readFile(join(modsDir, "mod-list.json"))).mods.filter(m => m.enabled);
const builtin = ModPack.getBuiltinModNames(game);
for (const mod of list) {
  if (builtin.includes(mod.name)) mod.version = game;
  else {
    const bytes = await readFile(join(modsDir, mod.name + "_" + mod.version + ".zip"));
    mod.sha1 = hash("sha1", bytes);
  }
}
function make(id, mods) {
  const pack = new ModPack();
  Object.assign(pack, {id, factorioVersion: game, mods: new Map(mods.map(m => [m.name, m]))});
  Object.defineProperty(pack, "exportManifest", {get() { throw Error("Clusterio export read"); }});
  return pack;
}
const packs = new Map([[1, make(1, list.filter(m => builtin.includes(m.name)))], [2, make(2, list)]]);
const dir = await mkdtemp(join(tmpdir(), "graphics-real-"));
const fields = {"controller.database_directory": dir, "controller.default_mod_pack_id": 1, "graphics.host_id": 7,
  "graphics.data_directory": dataDir, "host.mods_directory": modsDir, "graphics.cache_directory": join(dir, "cache")};
const config = {get: key => fields[key]};
const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "hostConnectionEvent", "shutdown"]
  .map(key => [key, new AsyncHook()]));
const session = hostSession(config);
registerPluginMessages([plugin]);
const [c, h] = VirtualConnector.makePair(new Address(Address.controller, 0), new Address(Address.host, 7));
const host = new Link(h), bus = new Link(c);
host.validateSent = bus.validateSent = true;
host.handle(GraphicsTransfer, session.handle);
const builds = [];
let batches = 0, command;
const controller = {config, hooks, modPacks: packs, instances: new Map(), wsServer: {hostConnections: new Map([[7, {}]])},
  handle(type, handle) { assert.equal(type, GraphicsCommand); command = handle; },
  async sendTo(address, request) {
    const response = await bus.sendTo(address, request);
    if (request.action === "build") builds.push(JSON.parse(response.data));
    if (request.action === "batch") batches++;
    return response;
  },
};
try {
  const provider = await setupController({controller, plugin, logger: console});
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
    const until = Date.now() + 300_000;
    while (provider.status(id).state !== "ready") {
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
    assert.equal(planet.width, 128);
    const index = JSON.parse(await readFile(join(dir, "graphics", "principal", "catalog.json")));
    const pngFiles = (await readdir(join(dir, "graphics", "principal"))).filter(f => f.endsWith(".png")).length;
    console.log(JSON.stringify({operation, id, game, ...builds.at(-1), pngFiles, batches, relay: icons.length,
      nauvis: planet.width, dump: index.definitionIdentity.dumpSha256, mods: index.definitionIdentity.mods.map(m => m.name)}));
    return snap;
  }
  const first = await inspect(1, "cold stock");
  const firstReview = await checkRelay(1);
  assert.equal(builds.length, 1);
  assert.equal(provider.catalog(2), undefined);
  await hooks.modPacksUpdated.invoke([packs.get(2)]);
  first.assertCurrent();
  const before = batches;
  await command({action: "rebuild", packId: 1});
  await inspect(1, "forced warm rebuild");
  assert.equal(await checkRelay(1), firstReview);
  assert.equal(builds.at(-1).cached, true);
  assert.equal(builds.at(-1).stats.rendered, 0);
  assert.equal(batches, before);
  fields["controller.default_mod_pack_id"] = 2;
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  assert.throws(first.assertCurrent, /Stale/);
  const second = await inspect(2, "switch to mods");
  if (relay) {
    assert.equal(await relay.catalog({id: 1}), undefined);
    assert.notEqual(await checkRelay(2), firstReview);
  }
  assert.ok(builds.at(-1).stats.reused > 0);
  if (list.some(m => m.name === "maraxsis")) assert.ok(await second.getIcon({type: "planet", name: "maraxsis"}));
  assert.equal(await connection.forPack(1).getIcon({type: "planet", name: "nauvis"}), undefined);
  assert.equal(builds.length, 3);
  if (relay) await relay.close();
  else await connection.close();
  console.log("Real principal pack acceptance passed");
} finally {
  await hooks.shutdown.invoke();
  await session.close();
  await rm(dir, {recursive: true, force: true, maxRetries: 3});
}
