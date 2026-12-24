import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {PNG} from "pngjs";
import {AssetLibrary, pixelDigestV1} from "@solarcloud7/clusterio-asset-library";
import setupController from "../../packages/plugin/controller/index.js";
import {listen, openService} from "../../packages/service/src/index.js";
import {deepTile, fixtureSources} from "../fixtures/open-chat-relay.mjs";
import {emitDump, installation} from "../fixtures/installation.mjs";

async function open(t, options) {
  const f = await installation(t);
  const {path, prototypes, categories} = await fixtureSources(f.dir, undefined, options);
  const bytes = await readFile(path);
  const sample = {name: "sample", version: "1.0.0", sha1: hash("sha1", bytes)};
  const subkeys = Object.entries(categories).map(([name, group]) =>
    ({name, values: Object.keys(group).map(name => ({name}))}));
  await writeFile(join(f.client, "doc-html/runtime-api.json"), JSON.stringify({
    application_version: f.game, defines: [{name: "prototypes", subkeys}],
  }));
  const service = await openService({directory: join(f.dir, "store"),
    run: (_, args, {cwd}) => emitDump(cwd, prototypes)});
  const http = await listen(service, {readToken: "reader", controllerToken: "controller"});
  const connection = AssetLibrary.connectService({url: http.url, token: "reader"});
  t.after(async () => { await connection.close(); await http.close(); await service.close(); });
  await service.importInstallation({game: f.game, directory: f.client, executable: f.executable});
  return {...f, path, prototypes, categories, bytes, sample, service, http, connection};
}

test("the service matches every visible icon in the existing Chat Relay contract", async t => {
  const fixture = JSON.parse(await readFile(new URL("../fixtures/chat-relay-v1.json", import.meta.url)));
  const {path, categories, bytes, sample, service, http, connection, ...f} = await open(t);
  await service.importMod(sample, [bytes]);
  await rm(path);
  await service.select("default", {game: f.game, mods: [f.mods[0], sample]});
  const snapshot = await connection.principal().snapshot();
  const inventory = await snapshot.getInventory(Object.keys(categories));
  assert.equal(inventory.length, fixture.icons.length);
  assert.equal(http.stats.downloads, 0);
  for (const {type, name, png, width, height, category} of fixture.icons) {
    const digest = pixelDigestV1(PNG.sync.read(Buffer.from(png, "base64")));
    const image = await snapshot.getIcon({category, name});
    assert.equal(image.width, width, name);
    assert.equal(image.height, height, name);
    const actual = pixelDigestV1({width, height, data: await image.toRGBA()});
    assert.equal(actual, digest, type + "/" + name);
    assert.equal(inventory.find(row => row.type === type && row.name === name).digest, digest, name);
  }
  assert.equal(http.stats.downloads, 11); // the two plate aliases share one transfer
  const before = service.stats().processing;
  assert.deepEqual(await snapshot.getInventory(Object.keys(categories)), inventory);
  assert.equal(service.stats().processing.decodes, before.decodes);
  assert.equal(service.stats().processing.encodes, before.encodes);
  assert.equal(service.stats().processing.visualDigests, before.visualDigests);
});

// The acceptance rules of readImage in Chat Relay's lib/graphics.ts.
async function readImage(snapshot, {type, name, source, digest}) {
  const asset = await snapshot.getIcon({type, name, source});
  if (!asset || asset.source !== source || !Number.isInteger(asset.width)
    || asset.width < 1 || asset.width > 128 || asset.width !== asset.height) return;
  const data = await asset.toRGBA();
  snapshot.assertCurrent();
  if (!Buffer.isBuffer(data) || data.length !== asset.width * asset.height * 4) return;
  return pixelDigestV1({width: asset.width, height: asset.height, data}) === digest ? asset : undefined;
}

// Only the parts of Clusterio's ModPack and controller that the plugin reads.
class Pack {
  static getBuiltinModNames() { return ["base"]; }
  settings = {startup: new Map()};
}

async function openController(t, {dir, game, mods: [base], sample, http}) {
  const pack = Object.assign(new Pack(), {id: 1, factorioVersion: game,
    mods: new Map([base, sample].map(mod => [mod.name, {...mod, enabled: true}]))});
  const fields = {"controller.default_mod_pack_id": 1, "asset_library.service_url": http.url};
  const shutdown = [], handlers = new Map();
  const hook = listeners => ({attach: (_, fn) => listeners?.push(fn), detach() {}});
  const controller = {
    config: {get: key => fields[key]}, modPacks: new Map([[1, pack]]), instances: new Map(),
    handle: (message, handler) => handlers.set(message.name, handler),
    modStore: {modsDirectory: dir, getMod: () => sample},
    hooks: {modPacksUpdated: hook(), controllerConfigFieldChanged: hook(), shutdown: hook(shutdown)},
  };
  const provider = await setupController({controller, plugin: {name: "asset_library"}, logger: {warn: t.diagnostic.bind(t)}},
    {token: "controller"});
  t.after(() => Promise.all(shutdown.map(fn => fn())));
  await t.waitFor(() => assert.ok(provider.catalog(1), JSON.stringify(provider.status(1))), {timeout: 5000});
  const connection = await AssetLibrary.connect({controller, plugins: {checkEnabled: () => true, waitFor: async () => provider}});
  return {connection, fields, rebuild: () => handlers.get("LibraryCommand")({action: "rebuild", packId: 1})};
}

test("Chat Relay accepts large artwork through the controller while direct clients keep full-size images", async t => {
  const f = await open(t, {large: true});
  const {categories, service} = f;
  const {connection} = await openController(t, f);
  const snapshot = await connection.principal().snapshot();
  const inventory = await snapshot.getInventory(Object.keys(categories));
  const sizes = {};
  for (const row of inventory) {
    const image = await readImage(snapshot, row);
    assert.ok(image, "Chat Relay rejects " + row.type + "/" + row.name);
    sizes[row.type + "/" + row.name] = image.width;
  }
  const expected = {"item/large-plate": 64, "technology/automation": 128, "technology/badged": 128,
    "planet/vulcanus": 128, "item/deep-64": 64, "item/deep-256": 64, "item/overscaled": 64,
    "item/shared": 56, "quality/legendary": 32, "space-location/orbit": 64, "technology/mining-productivity": 128};
  for (const [name, size] of Object.entries(expected)) assert.equal(sizes[name], size, name);
  assert.equal((await snapshot.getIcon({category: "space-location", name: "vulcanus"})).width, 128);
  assert.equal((await snapshot.getSignalIcon({name: "large-plate"})).width, 64);

  // An emoji approved from the old catalog stays approved.
  const target = {directory: join(f.dir, "catalog"), packId: 1, revision: "old"};
  await mkdir(target.directory);
  await AssetLibrary.build({...target, roots: {sample: f.path}, prototypes: f.prototypes,
    defines: {prototypes: categories}});
  const old = await (await AssetLibrary.openCatalog(target)).getInventory(Object.keys(categories));
  assert.deepEqual(inventory, old);

  const direct = await f.connection.forPack("clusterio.default").snapshot();
  const full = await direct.getInventory(Object.keys(categories));
  for (const [type, name, size] of [["item", "large-plate", 256], ["technology", "automation", 256],
    ["technology", "badged", 256], ["planet", "vulcanus", 512], ["item", "shared", 56], ["item", "deep-64", 64],
    ["item", "deep-256", 256], ["item", "barrel", 256]]) {
    const image = await direct.getIcon({type, name});
    assert.equal(image.width, size, name);
    const digest = pixelDigestV1({width: size, height: size, data: await image.toRGBA()});
    assert.equal(full.find(row => row.type === type && row.name === name).digest, digest, name);
  }
  assert.equal(full.some(row => row.name === "overscaled"), false);
  const original = await direct.getOriginal("__sample__/deep-64.png");
  assert.deepEqual(await original.toPNG(), deepTile(64));
  const {processing} = service.stats();
  assert.deepEqual(await snapshot.getInventory(Object.keys(categories)), inventory);
  for (const kind of ["decodes", "resizes", "composites", "encodes", "visualDigests"]) {
    assert.equal(service.stats().processing[kind], processing[kind], kind);
  }
});

test("a consumer learns why there is no artwork, and a listener hears of it with the new state", async t => {
  const f = await open(t);
  const {connection, fields, rebuild} = await openController(t, f);
  const pack = connection.principal();
  const seen = [];
  pack.onChange(async () => { seen.push(await pack.status()); });
  assert.deepEqual(await pack.status(), {packId: 1, state: "resolved", available: true, reason: undefined});
  const other = await connection.forPack(2).status();
  assert.equal(other.state, "unavailable");
  assert.ok(other.reason);

  const real = globalThis.fetch;
  let answer;
  t.mock.method(globalThis, "fetch", (...args) => answer ? answer() : real(...args));
  const reach = state => t.waitFor(async () => {
    const status = await pack.status();
    assert.equal(status.state, state);
    return status;
  }, {timeout: 5000});
  // Published artwork outlives an outage.
  answer = async () => { throw new TypeError("fetch failed", {cause: Object.assign(Error("Synthetic"), {code: "ECONNREFUSED"})}); };
  await rebuild();
  assert.equal((await reach("waiting")).available, true);
  assert.deepEqual(seen, []);
  for (const [state, reply] of [
    ["failed", async () => Response.json({error: "Synthetic refusal"}, {status: 403})],
    ["incompatible", async () => Response.json({name: "clusterio.default", phase: "unselected"})],
  ]) {
    answer = reply;
    await rebuild();
    const {available, reason} = await reach(state);
    assert.equal(available, false);
    assert.ok(reason, state);
    assert.deepEqual(await pack.getInventory(["item"]), []);
    assert.equal(seen.at(-1).available, false);
    assert.equal(seen.at(-1).state, state);
    answer = undefined;
    await rebuild();
    assert.equal((await reach("resolved")).available, true);
    await t.waitFor(() => assert.deepEqual([seen.at(-1).state, seen.at(-1).available], ["resolved", true]));
  }
  fields["asset_library.game_version"] = "2.1.24";
  await rebuild();
  const waiting = await reach("acquiring");
  assert.equal(waiting.available, false);
  assert.match(waiting.reason, /2\.1\.24/);
  assert.equal(seen.at(-1).available, false);
});
