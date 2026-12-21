import assert from "node:assert/strict";
import {test} from "node:test";
import {hash} from "node:crypto";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Address, AsyncHook, Link, ModPack, VirtualConnector, registerPluginMessages} from "@clusterio/lib";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {validateIndex} from "@solarcloud7/clusterio-asset-library/provider";
import {buildTestPublication} from "../../../test/fixtures/open-chat-relay.mjs";
import setupController from "../controller.js";
import {describePack} from "../pack.js";
import {hostSession} from "../host.js";
import {transfer} from "../transfer.js";
import {GraphicsCommand, GraphicsTransfer, plugin} from "../index.js";

registerPluginMessages([plugin]);
const game = "2.1.25";
const base = {name: "base", version: game, enabled: true};
const mod = {name: "addition", version: "1.2.3", enabled: true, sha1: "1".repeat(40)};
function makePack(id) {
  const p = Object.assign(new ModPack(), {id, factorioVersion: game});
  p.mods.set("base", {...base});
  Object.defineProperty(p, "exportManifest", {get() { throw Error("Export access is forbidden"); }});
  return p;
}

test("effective inputs are independent of pack IDs, runtime options, disabled mods and export data", () => {
  const p = makePack(1);
  const spec = describePack(p);
  assert.equal(spec.revision, describePack(makePack(2)).revision);
  p.mods.set(mod.name, {...mod, enabled: false});
  p.settings["runtime-global"].set("runtime", {value: 3});
  assert.deepEqual(describePack(p), spec);
  p.settings.startup.set("option", {value: 10});
  const changed = describePack(p);
  assert.notEqual(changed.revision, spec.revision);
  assert.equal(hash("sha256", Buffer.from(changed.settings, "base64")), changed.settingsSha256);
  p.mods.get(mod.name).enabled = true;
  assert.notEqual(describePack(p).revision, changed.revision);
  const pinned = describePack(p);
  delete p.mods.get(mod.name).sha1;
  assert.throws(() => describePack(p), /checksum/);
  assert.deepEqual(describePack(p, {modStore: {getMod: () => mod}}), pinned);
  p.mods.get(mod.name).sha1 = "a".repeat(40);
  assert.throws(() => describePack(p, {modStore: {getMod: () => mod}}), /checksum/);
});

test("a partial target requires a matching exact pin and leaves Clusterio's pack unchanged", () => {
  const pack = makePack(1);
  pack.factorioVersion = "2.1";
  pack.mods.get("base").version = "2.1.0";
  assert.throws(() => describePack(pack), /exact/);
  assert.throws(() => describePack(pack, {gameVersion: "2.0.10"}), /exact/);
  const {game: pinned, mods} = describePack(pack, {gameVersion: game});
  assert.equal(pinned, game);
  assert.equal(mods[0].version, game);
  assert.equal(pack.mods.get("base").version, "2.1.0");
});

test("controller verifies actual game, archive and startup identities before accepting a publication", async t => {
  const {directory} = await environment(t);
  const pack = makePack(1);
  pack.mods.set(mod.name, {...mod});
  const spec = describePack(pack);
  const valid = await buildTestPublication(directory, spec);
  validateIndex(valid, spec);
  for (const change of [
    index => delete index.definitionIdentity,
    index => { index.definitionIdentity.game = "2.1.24"; },
    index => { index.definitionIdentity.settingsSha256 = "f".repeat(64); },
    index => { index.definitionIdentity.mods[0].sha1 = "0".repeat(40); },
    index => { index.definitionIdentity.executableSha256 = "d".repeat(64); },
    index => delete index.sourceVersions.addition,
    index => delete index.definitionIdentity.checksums.core,
  ]) {
    const invalid = structuredClone(valid);
    change(invalid);
    assert.throws(() => validateIndex(invalid, spec), /identity|source pins/);
  }
});

async function environment(t) {
  const directory = await mkdtemp(join(tmpdir(), "principal-test-"));
  const values = new Map([["controller.default_mod_pack_id", 1], ["graphics.host_id", 7],
    ["controller.database_directory", directory], ["graphics.data_directory", directory]]);
  const packs = new Map([[1, makePack(1)], [2, makePack(2)]]);
  const calls = [], builds = [], fetched = [], warnings = [];
  const host = hostSession(values, {
    fetchMods: async (archives, version) => fetched.push({archives, version}),
    async build({directory, spec}) {
      builds.push(spec.packId);
      await buildTestPublication(directory, spec, {seed: 40 + spec.packId});
      return {count: 12};
    },
  });
  const [a, b] = VirtualConnector.makePair(new Address(Address.controller, 0), new Address(Address.host, 7));
  const bus = new Link(a), receiver = new Link(b);
  receiver.validateSent = bus.validateSent = true;
  receiver.handle(GraphicsTransfer, host.handle);
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "modsUpdated",
    "hostConnectionEvent", "shutdown"].map(name => [name, new AsyncHook()]));
  let command;
  const controller = {config: values, modPacks: packs, hooks, instances: new Map(),
    wsServer: {hostConnections: new Map([[7, {}]])},
    handle(type, fn) { assert.equal(type, GraphicsCommand); command = fn; },
    async sendTo(address, request) {
      calls.push(request.action);
      return bus.sendTo(address, request);
    },
  };
  let api;
  t.after(async () => {
    await hooks.shutdown.invoke();
    await host.close();
    await rm(directory, {recursive: true, force: true, maxRetries: 5});
  });
  return {directory, values, packs, hooks, host, controller, builds, calls, fetched, warnings,
    send: request => controller.sendTo({hostId: 7}, request),
    command: (...args) => command(...args),
    async start() {
      api = await setupController({controller, plugin, logger: {warn: msg => warnings.push(msg)}});
      return AssetLibrary.connect({controller, plugins: {checkEnabled: () => true, waitFor: async () => api}});
    },
    async ready(id) {
      await t.waitFor(() => assert.equal(api.status(id).state, "ready"), {timeout: 12_000});
      assert.equal(api.catalog(id).packId, id);
    },
  };
}

test("only the principal builds, transfers missing artwork and follows default selection atomically", async t => {
  const env = await environment(t);
  const {builds, calls, command, controller, hooks, values, packs, fetched} = env;
  const connection = await env.start();
  const view = connection.principal();
  await env.ready(1);
  assert.deepEqual(builds, [1]);
  assert.ok(calls.includes("batch"));
  const before = await view.snapshot();
  const location = {type: "planet", name: "nauvis"};
  assert.equal((await before.getIcon(location)).width, 128);
  const callsBefore = calls.length;
  await hooks.modPacksUpdated.invoke([packs.get(2)]);
  assert.equal((await command({action: "rebuild", packId: 2})).state, "unavailable");
  assert.equal(await connection.forPack(2).getIcon(location), undefined);
  assert.equal(calls.length, callsBefore);
  before.assertCurrent();
  calls.length = 0;
  await command({action: "rebuild", packId: 1});
  await env.ready(1);
  assert.equal(calls.includes("batch"), false);
  before.assertCurrent();
  packs.get(2).mods.set(mod.name, mod);
  values.set("controller.default_mod_pack_id", 2);
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  assert.throws(before.assertCurrent, /Stale/);
  await env.ready(2);
  assert.deepEqual(builds, [1, 1, 2]);
  assert.equal(fetched[0].archives[0].name, "addition");
  assert.equal(fetched[0].version, game);
  assert.equal((await view.snapshot()).packId, 2);
  assert.equal(await connection.forPack(1).getIcon(location), undefined);
  const second = await view.snapshot();
  controller.wsServer.hostConnections.clear();
  packs.get(2).settings.startup.set("new", {value: true});
  await hooks.modPacksUpdated.invoke([packs.get(2)]);
  assert.throws(second.assertCurrent, /Stale/);
  await t.waitFor(async () => assert.equal((await command({action: "status", packId: 2})).state, "waiting"));
  controller.wsServer.hostConnections.set(7, {});
  await hooks.hostConnectionEvent.invoke({id: 7}, "resume");
  await env.ready(2);
  assert.deepEqual(builds, [1, 1, 2, 2]);
  values.set("controller.default_mod_pack_id", null);
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  assert.deepEqual(await view.getInventory(["item"]), []);
  assert.deepEqual(env.warnings, []);
  await connection.close();
});

test("a corrupt batch or superseded build cannot replace an approved index", async t => {
  const {directory, packs, send, host} = await environment(t);
  const request = {directory, spec: describePack(packs.get(1)), current: () => true, send};
  const first = await transfer(request);
  const file = join(directory, "catalog.json");
  const index = await readFile(file);
  assert.ok(first.downloaded > 0);
  assert.equal((await transfer(request)).downloaded, 0);
  const other = {...request, spec: describePack(packs.get(2))};
  await assert.rejects(transfer({...other, send: async req => {
    const result = await send(req);
    if (req.action === "batch") result.data = Buffer.alloc(result.size).toString("base64");
    return result;
  }}), /digest/);
  assert.deepEqual(await readFile(file), index);
  let current = true;
  await assert.rejects(transfer({...other, current: () => current, send: async req => {
    const result = await send(req);
    if (req.action === "batch") current = false;
    return result;
  }}), /superseded/);
  assert.deepEqual(await readFile(file), index);
  const badFile = join(directory, JSON.parse(index).sheets[0].sha256 + ".png");
  await writeFile(badFile, "corrupt");
  assert.equal((await transfer(request)).downloaded, 1);
  await assert.rejects(host.handle({action: "begin"}, new Address(Address.host, 1)), /Controller required/);
});
