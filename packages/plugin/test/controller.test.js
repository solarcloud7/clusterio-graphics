import assert from "node:assert/strict";
import {test} from "node:test";
import {hash} from "node:crypto";
import {once} from "node:events";
import fs from "node:fs";
import {chmod, mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {syncBuiltinESMExports} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Readable} from "node:stream";
import {AsyncHook, ModPack, ModStore, SubscriptionController} from "@clusterio/lib";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {validateIndex} from "@solarcloud7/clusterio-asset-library/provider";
import {buildTestPublication} from "../../../test/fixtures/open-chat-relay.mjs";
import {item, scenario, simulateFactorio} from "../../../test/fixtures/lifecycle.mjs";
import {archive, image, sha} from "../../../test/fixtures/installation.mjs";
import {settings as expectedSettings, startupKey} from "../../../test/fixtures/startup.mjs";
import {listen, openService} from "../../service/src/index.js";
import setupController from "../controller/index.js";
import {explain, failureLog, isOutage, isRejection, tidy} from "../controller/failures.js";
import {describePack} from "../controller/pack.js";
import {recorder} from "./artwork-fixture.mjs";
import {AccountCheckRequest, ArtworkChangedEvent, ArtworkRequest, ClientDownloadRequest, ExportRequest, LibraryCommand, LibraryStatusRequest, plugin} from "../index.js";

const game = "2.1.25";
const base = {name: "base", version: game, enabled: true};
const mod = {name: "addition", version: "1.2.3", enabled: true, sha1: "1".repeat(40)};
function makePack(id) {
  const p = Object.assign(new ModPack(), {id, factorioVersion: game});
  p.mods.set("base", {...base});
  Object.defineProperty(p, "exportManifest", {get() { throw Error("Export access is forbidden"); }});
  return p;
}

test("standalone settings fixtures match Clusterio's actual startup serializer", () => {
  for (const value of [true, false]) {
    const pack = makePack(1);
    pack.settings.startup.set(startupKey, {value});
    assert.deepEqual(Buffer.from(describePack(pack).settings, "base64"), expectedSettings(value));
  }
});

test("effective inputs are independent of pack IDs, runtime options, disabled mods and export data", () => {
  const p = makePack(1);
  const spec = describePack(p);
  assert.equal(spec.inputKey, describePack(makePack(2)).inputKey);
  p.mods.set(mod.name, {...mod, enabled: false});
  p.settings["runtime-global"].set("runtime", {value: 3});
  assert.deepEqual(describePack(p), spec);
  p.settings.startup.set("option", {value: 10});
  const changed = describePack(p);
  assert.notEqual(changed.inputKey, spec.inputKey);
  assert.equal(hash("sha256", Buffer.from(changed.settings, "base64")), changed.settingsSha256);
  p.mods.get(mod.name).enabled = true;
  assert.notEqual(describePack(p).inputKey, changed.inputKey);
  const pinned = describePack(p);
  delete p.mods.get(mod.name).sha1;
  assert.throws(() => describePack(p), /checksum/);
  assert.deepEqual(describePack(p, {modStore: {getMod: () => mod}}), pinned);
  p.mods.get(mod.name).sha1 = "a".repeat(40);
  assert.throws(() => describePack(p, {modStore: {getMod: () => mod}}), /checksum/);
});

test("the chosen Factorio version decides, whatever version is written on the pack", () => {
  const pack = makePack(1);
  pack.factorioVersion = "2.0";
  for (const name of ["base", "quality", "space-age"]) pack.mods.set(name, {name, version: "2.0.0", enabled: true});
  const before = JSON.stringify([...pack.mods]);
  assert.throws(() => describePack(pack), /exact/);
  assert.throws(() => describePack(pack, {gameVersion: "2.1"}), /exact/);
  const names = gameVersion => {
    const {game: used, mods} = describePack(pack, {gameVersion});
    assert.ok(used === gameVersion && mods.every(({version}) => version === gameVersion));
    return mods.map(({name}) => name);
  };
  // The recycler is part of Quality in 2.0 and a mod of its own from 2.1.
  assert.deepEqual(names("2.0.76"), ["base", "quality", "space-age"]);
  assert.deepEqual(names(game), ["base", "quality", "recycler", "space-age"]);
  assert.equal(JSON.stringify([...pack.mods]), before, "Clusterio's pack changed");
  // Somebody who turned it off keeps it off, and a version without it leaves it out.
  pack.mods.set("recycler", {name: "recycler", version: game, enabled: false});
  assert.deepEqual(names(game), ["base", "quality", "space-age"]);
  pack.factorioVersion = "2.1";
  pack.mods.get("recycler").enabled = true;
  assert.deepEqual(names("2.0.76"), ["base", "quality", "space-age"]);
});

test("legacy provider verifies actual game, archive and startup identities before accepting a publication", async t => {
  const directory = await mkdtemp(join(tmpdir(), "graphics-legacy-"));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const pack = makePack(1);
  pack.mods.set(mod.name, {...mod});
  const spec = {...describePack(pack), revision: "legacy"};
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

async function environment(t, run = simulateFactorio, {retryMs} = {}) {
  const f = await scenario(t);
  const service = await openService({...f.options, run});
  await service.importInstallation(f.registration);
  const credentials = {readToken: "reader", controllerToken: "controller"};
  let http = await listen(service, credentials);
  const port = Number(new URL(http.url).port);
  const fields = {"controller.default_mod_pack_id": 1, "asset_library.service_url": http.url};
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "modsUpdated", "shutdown"]
    .map(key => [key, new AsyncHook()]));
  const packs = new Map([[1, makePack(1)], [2, makePack(2)]]);
  for (const pack of packs.values()) {
    pack.mods.set("quality", {name: "quality", version: game, enabled: true});
    pack.mods.set("recycler", {name: "recycler", version: game, enabled: false});
    pack.mods.set("paint", {...f.paint, enabled: true});
  }
  const {log, warnings, logger} = recorder();
  const handlers = new Map();
  const controller = {
    config: {get: key => fields[key]}, hooks, modPacks: packs, instances: new Map(), subscriptions: new SubscriptionController(),
    modStore: new ModStore(f.dir, new Map([["paint_1.0.0.zip", f.paint]])),
    handle(type, fn) {
      assert(plugin.messages.includes(type));
      handlers.set(type, fn);
    },
    sendTo() { assert.fail("Must not contact a Clusterio host"); },
  };
  const provider = await setupController({controller, plugin, logger},
    {token: "controller", retryMs});
  const connection = await AssetLibrary.connect({controller, plugins: {
    checkEnabled: () => true, waitFor: async () => provider,
  }});
  async function wait(packId, state = "resolved") {
    await t.waitFor(() => assert.equal(provider.status(packId).state, state, JSON.stringify(provider.status(packId))),
      {timeout: 5000});
  }
  async function choose(id) {
    fields["controller.default_mod_pack_id"] = id;
    await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  }
  const stop = () => http.close();
  async function start(next = service) { http = await listen(next, {...credentials, port}); }
  t.after(async () => {
    await hooks.shutdown.invoke();
    await connection.close();
    await stop();
    await service.close();
  });
  return {...f, provider, service, http, hooks, connection, command: handlers.get(LibraryCommand), wait, choose, fields, controller, packs, log, warnings,
    libraryStatus: handlers.get(LibraryStatusRequest), stop, start,
    request: (Type, data) => handlers.get(Type)(new Type(data), {id: 1})};
}

test("only the principal syncs, unchanged selections reuse verified inputs and stale approvals fail", async t => {
  const {service, connection, provider, hooks, command, wait, choose, packs, roots, warnings, http} = await environment(t);
  const principal = connection.principal();
  await wait(1);
  assert.equal(service.stats().definitions.runs, 1);
  assert.equal(service.stats().acquisition.archives, 1);
  assert.equal(service.stats().processing.decodes, 0);
  const before = await principal.snapshot();
  const icon = await before.getIcon({category: "item", name: item.name});
  assert.equal((await icon.toRGBA())[0], 77);
  const identity = before.definitionIdentity;
  identity.mods.length = 0;
  assert.equal(before.definitionIdentity.mods.length, 3);
  const calls = http.stats.requests;
  await hooks.modPacksUpdated.invoke([packs.get(2)]);
  assert.equal((await command({action: "rebuild", packId: 2})).state, "unavailable");
  assert.equal(await connection.forPack(2).getIcon(item), undefined);
  assert.equal(http.stats.requests, calls);
  await rm(roots.paint);
  await command({action: "rebuild", packId: 1});
  await wait(1);
  before.assertCurrent();
  await choose(2);
  assert.throws(before.assertCurrent, /Stale/);
  await wait(2);
  assert.equal(provider.catalog(1), undefined);
  const second = await principal.snapshot();
  assert.equal(second.packId, 2);
  assert.equal(service.stats().definitions.runs, 1);
  assert.equal(service.stats().acquisition.archives, 1);
  assert.equal((await (await second.getIcon(item)).toRGBA())[0], 77);
  assert.equal(http.stats.downloads, 1);
  packs.get(2).settings.startup.set("option", {value: true});
  await hooks.modPacksUpdated.invoke([packs.get(2)]);
  assert.throws(second.assertCurrent, /Stale/);
  await wait(2);
  assert.equal(service.stats().definitions.runs, 2);
  assert.equal(service.stats().acquisition.archives, 1);
  await choose(null);
  assert.deepEqual(await principal.getInventory(["item"]), []);
  await t.waitFor(() => assert.equal(service.pointer("clusterio.default").phase, "unselected"));
  assert.deepEqual(warnings, []);
});

test("the real controller serializer and standalone defaults select one definition run", async t => {
  const f = await environment(t);
  await f.wait(1);
  const controller = f.provider.catalog(1);
  const standalone = await f.service.select("standalone", f.spec);
  assert.equal(standalone.revision, controller.revision);
  assert.equal(f.service.stats().acquisition.archives, 1);
  assert.equal(f.service.stats().definitions.runs, 1);
  const pack = f.packs.get(1);
  pack.settings.startup.set("override", {value: true});
  await f.hooks.modPacksUpdated.invoke([pack]);
  await f.wait(1);
  const startup = Object.assign(new ModPack(), {factorioVersion: game});
  startup.settings.startup.set("override", {value: true});
  const settings = startup.toModSettingsDat().toString("base64");
  const changed = await f.service.select("standalone", {...f.spec, settings});
  assert.equal(changed.revision, f.provider.catalog(1).revision);
  assert.notEqual(changed.revision, standalone.revision);
  assert.equal(f.service.stats().definitions.runs, 2);
});

test("a damaged original identifies its source pin and only that archive is acquired again", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("relay", {required: [item]});
  const previous = f.provider.catalog(1);
  const id = sha(image([77]));
  const file = join(f.options.directory, "objects", id.slice(0, 2), id);
  await chmod(file, 0o600);
  await writeFile(file, image([58]));
  const broken = await f.service.status("clusterio.default");
  assert.equal(broken.ready, false);
  assert.deepEqual(broken.missing, [{kind: "archive", ...f.paint}]);
  const before = f.service.stats();
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "ready");
  // Consumers may have read a shorter inventory before this controller noticed the damage.
  assert.deepEqual(f.provider.catalog(1), previous);
  assert.notEqual(f.provider.catalog(1), previous);
  assert.equal(f.service.stats().storage.stored, before.storage.stored + 1);
  assert.equal(f.service.stats().acquisition.archives, 2);
  assert.equal(f.service.stats().definitions.runs, 1);
  assert.equal((await (await f.connection.principal().getIcon(item)).toRGBA())[0], 77);
  f.packs.get(1).settings.startup.set("repair", {value: true});
  await f.hooks.modPacksUpdated.invoke([f.packs.get(1)]);
  await f.wait(1, "ready");
  assert.equal(f.service.stats().definitions.runs, 2);
});

test("unavailable repair input leaves other icons and the partial selection available", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("chat", {required: [item]});
  const id = sha(image([77]));
  await rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
  f.controller.modStore.files.clear();
  await f.command({action: "rebuild", packId: 1});
  await t.waitFor(() => assert.match(f.warnings.at(-1) ?? "", /unavailable/));
  const report = f.provider.status(1);
  assert.equal(report.available, true);
  assert.equal(report.state, "incomplete");
  assert.equal(report.coverage, "incomplete");
  const snapshot = await f.connection.principal().snapshot();
  assert.equal(await snapshot.getIcon(item), undefined);
  const copper = await snapshot.getIcon({...item, name: "copper-plate"});
  assert.equal((await copper.toRGBA())[0], 33);
});

test("a repair under the same revision replaces the publication once so consumers read the restored icons", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("chat", {required: [item]});
  const pack = f.connection.principal();
  const names = async snapshot => (await snapshot.getInventory(["item"])).map(icon => icon.name).sort();
  const before = await pack.snapshot();
  const complete = await names(before);
  const id = sha(image([77]));
  const damage = () => rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
  const {files} = f.controller.modStore, saved = new Map(files);
  const changed = t.mock.fn(), published = t.mock.fn();
  t.after(f.provider.onCatalogChanged(changed));
  t.after(f.provider.onCatalogPublished(published));

  // The archive is missing from the controller store and comes back later.
  await damage();
  files.clear();
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "incomplete");
  const partial = await pack.snapshot();
  const {revision, fingerprint} = f.provider.catalog(1);
  assert.ok((await names(partial)).length < complete.length);
  // New damage and a repeated failure keep the snapshot. Nothing came back.
  await f.command({action: "rebuild", packId: 1});
  await t.waitFor(() => assert.equal(f.warnings.filter(text => /unavailable/.test(text)).length, 2));
  assert.equal(partial.identity, before.identity);
  assert.equal(changed.mock.callCount(), 0);
  const {mock: sent} = t.mock.method(f.controller.subscriptions, "broadcast");
  for (const [name, mod] of saved) files.set(name, mod);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "ready");
  const told = sent.calls.flatMap(({arguments: [event]}) => event instanceof ArtworkChangedEvent ? event.updates : []);
  assert.deepEqual(told.map(({id}) => id), ["items"], "An open page doesn't list the restored icon");
  assert.equal(f.provider.catalog(1).revision, revision);
  assert.equal(f.provider.catalog(1).fingerprint, fingerprint);
  assert.throws(partial.assertCurrent, /Stale/);
  const repaired = await pack.snapshot();
  assert.notEqual(repaired.identity, partial.identity);
  assert.deepEqual(await names(repaired), complete);
  assert.equal(changed.mock.callCount(), 1);
  assert.equal(published.mock.callCount(), 1);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "ready");
  repaired.assertCurrent();
  assert.equal(changed.mock.callCount(), 1);

  // A consumer reads the inventory while a slow upload is still repairing it.
  await damage();
  const {fetch} = globalThis, gate = Promise.withResolvers();
  const slow = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options?.method === "PUT") await gate.promise;
    return fetch(url, options);
  });
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "incomplete");
  const during = await pack.snapshot();
  assert.ok((await names(during)).length < complete.length);
  gate.resolve();
  await f.wait(1, "ready");
  slow.mock.restore();
  assert.throws(during.assertCurrent, /Stale/);
  assert.deepEqual(await names(await pack.snapshot()), complete);
  assert.equal(changed.mock.callCount(), 2);
});

// Add a mod to the second pack and to the controller's store, with its file unless `write` does something else.
async function addMod(f, name, write = writeFile) {
  const info = {name, version: "1.0.0"}, bytes = await archive(5, {}, info, name + "_1.0.0");
  const pin = {...info, sha1: hash("sha1", bytes)}, file = join(f.dir, name + "_1.0.0.zip");
  await write(file, bytes);
  f.controller.modStore.files.set(name + "_1.0.0.zip", pin);
  f.packs.get(2).mods.set(name, {...pin, enabled: true});
  return () => rm(file, {recursive: true, force: true}).then(() => writeFile(file, bytes));
}

test("every available mod file is sent, and each other one is named with what is wrong with it", async t => {
  const f = await environment(t), sent = [], {fetch} = globalThis;
  await f.wait(1);
  const repairs = await Promise.all([addMod(f, "absent", () => {}), addMod(f, "gone", () => {}),
    addMod(f, "locked", file => mkdir(file)), addMod(f, "torn", file => writeFile(file, "not a mod")), addMod(f, "whole"), addMod(f, "zebra")]);
  t.mock.method(globalThis, "fetch", (url, options) => {
    if (options.method === "PUT") sent.push(new URL(url).searchParams.get("name"));
    return fetch(url, options);
  });
  await f.choose(2);
  await f.wait(2, "waiting");
  assert.deepEqual(sent.splice(0), ["torn", "whole", "zebra"]);
  const reason = "These mod files are missing: absent 1.0.0, gone 1.0.0. The controller can't read the mod file locked 1.0.0. "
    + "The mod file torn 1.0.0 is damaged.";
  assert.equal(f.provider.status(2).detail, reason);
  assert.ok(f.warnings.at(-1).includes(reason));
  assert.match(f.warnings.at(-1), /locked 1\.0\.0: EISDIR\. torn 1\.0\.0: Mod checksum mismatch/);
  assert.deepEqual(f.service.pointer("clusterio.default").missing.map(({name}) => name), ["absent", "gone", "locked", "torn"]);
  // The page says the same, without the service's own words.
  const failed = async () => (await f.libraryStatus()).exports.find(({packId}) => packId === 2);
  assert.deepEqual(await failed(), {packId: 2, version: game, state: "failed", exportedAt: null, reason});
  await f.request(ExportRequest, {packId: 2, version: game});
  await t.waitFor(async () => assert.equal((await failed()).state, "failed"), {timeout: 5000});
  assert.equal((await failed()).reason, reason);
  for (const repair of repairs) await repair();
  await f.command({action: "rebuild", packId: 2});
  await f.wait(2);
  assert.equal(f.provider.status(2).detail, "");
});

test("a mod file that was sent is no longer called missing while the pack is prepared", async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let runs = 0;
  t.after(() => release.resolve());
  const f = await environment(t, async (...args) => {
    if (++runs === 2) { started.resolve(); await release.promise; }
    await simulateFactorio(...args);
  });
  await f.wait(1);
  const repair = await addMod(f, "extra", () => {}), reason = "The mod file extra 1.0.0 is missing.";
  await f.choose(2);
  await f.wait(2, "waiting");
  const page = async () => {
    const {selected, exports: rows} = await f.libraryStatus();
    return [selected.state, rows.find(({packId}) => packId === 2).state, JSON.stringify([selected, rows]).includes(reason)];
  };
  assert.equal(f.provider.status(2).detail, reason);
  assert.deepEqual(await page(), ["failed", "failed", true]);
  await repair();
  await f.command({action: "rebuild", packId: 2});
  await started.promise;
  assert.deepEqual(await page(), ["resolving", "working", false]);
  assert.equal(f.provider.status(2).detail, "The mod pack is being checked.");
  release.resolve();
  await f.wait(2);
});

test("a late completion cannot undo a newer controller default or publish stale pixels", async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  let runs = 0;
  const {service, packs, choose, wait, provider} = await environment(t, async (...args) => {
    if (++runs === 2) { started.resolve(); await release.promise; }
    await simulateFactorio(...args);
  });
  // Return to a cached pack while the other pack still holds the only Factorio slot.
  await wait(1);
  const original = provider.catalog(1);
  const {fetch} = globalThis;
  const replies = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const response = await fetch(url, options);
    if (options.method === "POST") replies.push(response.status);
    return response;
  });
  try {
    packs.get(2).settings.startup.set("option", {value: true});
    await choose(2);
    await started.promise;
    await choose(1);
    await wait(1);
  } finally { release.resolve(); }
  await t.waitFor(() => assert.deepEqual(replies, [200, 409]));
  assert.equal(service.stats().definitions.runs, 2);
  assert.equal(service.pointer("clusterio.default").packId, 1);
  assert.equal(provider.catalog(2), undefined);
  assert.equal(provider.catalog(1).revision, original.revision);
  assert.equal(provider.catalog(1).revision, service.pointer("clusterio.default").revision);
  assert.notEqual(provider.catalog(1).fingerprint, original.fingerprint);
});

test("an archive changed in the controller store fails its pin and can be supplied after repair", async t => {
  const f = await environment(t);
  await f.wait(1);
  const pack = f.packs.get(2);
  const bytes = await archive(90);
  const changed = {...f.paint, sha1: hash("sha1", bytes)};
  f.controller.modStore.files.set("paint_1.0.0.zip", changed);
  pack.mods.set("paint", {...changed, enabled: true});
  await f.choose(2);
  await f.wait(2, "waiting");
  assert.equal(f.provider.catalog(2), undefined);
  assert.match(f.warnings.at(-1), /checksum/);
  await writeFile(f.roots.paint, bytes);
  await f.hooks.modsUpdated.invoke();
  await f.wait(2);
  const layer = await f.connection.principal().getIcon(item);
  assert.equal((await layer.toRGBA())[0], 90);
});

test("the controller tries again by itself after a failed synchronization and after a refusal", async t => {
  const f = await environment(t, undefined, {retryMs: 5});
  await f.wait(1);
  // Nobody asks for a rebuild here.
  await f.stop();
  await f.wait(1, "waiting");
  await f.start();
  await f.wait(1);
  // The library only gets other tokens with a restart.
  await f.stop();
  const {mock} = t.mock.method(globalThis, "fetch", respond(401));
  await f.start();
  await t.waitFor(() => assert.equal(f.provider.catalog(1), undefined), {timeout: 5000});
  mock.restore();
  await t.waitFor(() => assert.ok(f.provider.catalog(1)), {timeout: 5000});
});

test("the controller tries again by itself after a consumer's read was refused", async t => {
  const f = await environment(t, undefined, {retryMs: 50});
  await f.wait(1);
  const snapshot = await f.connection.principal().snapshot();
  // The refusal ends a synchronization that would otherwise have planned the next one.
  const {fetch} = globalThis, asked = Promise.withResolvers(), never = Promise.withResolvers();
  const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/batch")) return respond(403)();
    if (url.endsWith("/retry")) { asked.resolve(); await never.promise; }
    return fetch(url, options);
  });
  void f.command({action: "rebuild", packId: 1});
  await asked.promise;
  await assert.rejects(snapshot.getIcon(item), {status: 403});
  mock.restore();
  assert.equal(f.provider.catalog(1), undefined);
  await t.waitFor(() => assert.ok(f.provider.catalog(1)), {timeout: 5000});
  never.resolve();
});

test("changing the Factorio version withdraws the artwork and prepares that version", async t => {
  const f = await environment(t);
  await f.wait(1);
  const before = await f.connection.principal().snapshot();
  f.fields["asset_library.game_version"] = "2.1.26";
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.game_version");
  assert.throws(before.assertCurrent, /Stale/);
  await f.wait(1, "acquiring");
  assert.deepEqual(f.service.pointer("clusterio.default").missing, [{kind: "installation", game: "2.1.26"}]);
  f.fields["asset_library.game_version"] = game;
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.game_version");
  await f.wait(1);
  assert.ok(f.provider.catalog(1));
});

test("a failing listener doesn't stop the others, and an unsubscribed one hears nothing more", async t => {
  const f = await environment(t);
  await f.wait(1);
  const other = async () => {
    await f.choose(f.provider.principal() === 1 ? 2 : 1);
    await f.wait(f.provider.principal());
  };
  for (const event of ["onCatalogChanged", "onCatalogPublished"]) {
    const heard = [], gone = t.mock.fn(), before = f.log.length;
    const stop = [() => { throw new Error("Thrown"); }, async () => { throw new Error("Rejected"); }, value => heard.push(value)]
      .map(listener => f.provider[event](listener));
    f.provider[event](gone)();
    await other();
    assert.ok(heard.length, event);
    await t.waitFor(() => assert.ok(["Thrown", "Rejected"].every(name =>
      f.log.slice(before).some(([level, text]) => level === "error" && /listener failed/.test(text) && text.includes(name)))));
    assert.equal(gone.mock.callCount(), 0, event);
    for (const unsubscribe of stop) unsubscribe();
    const count = heard.length;
    await other();
    assert.equal(heard.length, count, event);
  }
});

// Synchronize once with a substitute for the controller's network requests.
async function interrupt(t, f, answer, state) {
  const {mock} = t.mock.method(globalThis, "fetch", answer);
  try {
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1, state);
  } finally { mock.restore(); }
}

const respond = status => async () => Response.json({error: "Synthetic " + status}, {status});
const fail = code => async () => {
  throw new TypeError("fetch failed", {cause: Object.assign(new Error("Synthetic " + code), {code})});
};

test("a stopped service keeps the verified publication and resumes with the same identity", async t => {
  const f = await environment(t);
  await f.wait(1);
  const publication = f.provider.catalog(1);
  const principal = f.connection.principal();
  const changed = t.mock.fn();
  principal.onChange(changed);
  const before = await principal.snapshot();
  const icon = await before.getIcon(item);
  await icon.toRGBA();
  await f.stop();
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "waiting");
  assert.equal(f.provider.catalog(1), publication);
  assert.equal(f.provider.status(1).available, true);
  before.assertCurrent();
  assert.equal((await icon.toRGBA())[0], 77);
  // New work needs the service. A failure must not look like an empty catalog or withdraw the old one.
  await assert.rejects(principal.snapshot(), /fetch failed/);
  await assert.rejects(before.getInventory(["item"]), /fetch failed/);
  assert.equal(f.provider.catalog(1), publication);
  await f.start();
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1);
  assert.equal(f.provider.catalog(1), publication);
  before.assertCurrent();
  assert.equal((await principal.snapshot()).identity, before.identity);
  assert.equal((await before.getIcon(item)).sha256, icon.sha256);
  assert.equal(changed.mock.callCount(), 0);
  assert.equal(f.service.stats().definitions.runs, 1);
});

test("only connection failures, timeouts and server errors keep a publication", async t => {
  const f = await environment(t);
  await f.wait(1);
  const publication = f.provider.catalog(1);
  const principal = f.connection.principal();
  const before = await principal.snapshot();
  const timeout = async () => { throw new DOMException("Synthetic timeout", "TimeoutError"); };
  const empty = async () => new Response("null", {status: 503});
  for (const answer of [408, 429, 500, 501, 503, 504, 599].map(respond).concat(timeout, empty,
    ["ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "UND_ERR_SOCKET"].map(fail))) {
    await interrupt(t, f, answer, "waiting");
    assert.equal(f.provider.catalog(1), publication, f.provider.status(1).detail);
    before.assertCurrent();
  }
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1);
  assert.equal((await principal.snapshot()).identity, before.identity);
  // An unreadable file also reaches the controller as a failed fetch.
  for (const [answer, state = "waiting"] of [[respond(401)], [respond(403), "failed"], [respond(409)], [respond(404)],
    [respond(400)], [fail("ENOENT")], [fail("CERT_HAS_EXPIRED")], [fail(undefined)],
    [async () => { throw new Error("Unrecognized"); }]]) {
    const current = await principal.snapshot();
    await interrupt(t, f, answer, state);
    assert.equal(f.provider.catalog(1), undefined, f.provider.status(1).detail);
    assert.throws(current.assertCurrent, /Stale/);
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    assert.notEqual((await principal.snapshot()).identity, current.identity);
  }
});

test("a service that returns with a different revision replaces the retained publication", async t => {
  const f = await environment(t);
  await f.wait(1);
  const publication = f.provider.catalog(1);
  const before = await f.connection.principal().snapshot();
  await f.stop();
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "waiting");
  before.assertCurrent();
  await writeFile(f.executable, "another offline test executable");
  const next = await openService({...f.options, directory: join(f.dir, "replacement")});
  t.after(() => next.close());
  await next.importInstallation(f.registration);
  await f.start(next);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1);
  assert.notEqual(f.provider.catalog(1).revision, publication.revision);
  assert.throws(before.assertCurrent, /Stale/);
  const after = await f.connection.principal().snapshot();
  assert.notEqual(after.identity, before.identity);
  assert.equal((await (await after.getIcon(item)).toRGBA())[0], 77);
});

test("a pack changed or deleted during an outage loses its publication at once", async t => {
  const f = await environment(t);
  await f.wait(1);
  const pack = f.packs.get(1);
  const principal = f.connection.principal();
  for (const [change, restore] of [
    [() => pack.settings.startup.set("option", {value: true}), () => pack.settings.startup.clear()],
    [() => { pack.isDeleted = true; }, () => { pack.isDeleted = false; }],
  ]) {
    const before = await principal.snapshot();
    await f.stop();
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1, "waiting");
    before.assertCurrent();
    change();
    await f.hooks.modPacksUpdated.invoke([pack]);
    assert.equal(f.provider.catalog(1), undefined);
    assert.throws(before.assertCurrent, /Stale/);
    assert.deepEqual(await principal.getInventory(["item"]), []);
    // Restoring the inputs cannot restore an approval that has already been withdrawn.
    restore();
    await f.hooks.modPacksUpdated.invoke([pack]);
    await t.waitFor(() => assert.equal(f.provider.status(1).state, "waiting"));
    assert.equal(f.provider.catalog(1), undefined);
    await f.start();
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    assert.notEqual((await principal.snapshot()).identity, before.identity);
  }
});

test("an outage cannot retain a publication after the service reports another selection", async t => {
  const f = await environment(t);
  await f.wait(1);
  const before = await f.connection.principal().snapshot();
  const {fetch} = globalThis;
  await f.service.select("clusterio.default", {...f.spec, mods: f.spec.mods.slice(0, 1)}, {packId: 1});
  await interrupt(t, f, (url, options) => options.method === "POST" ? respond(503)() : fetch(url, options), "waiting");
  assert.equal(f.provider.catalog(1), undefined);
  assert.throws(before.assertCurrent, /Stale/);
});

test("a repair keeps partial artwork through an outage and follows the same rejection rules", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("chat", {required: [item]});
  const id = sha(image([77]));
  await rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
  const paint = await readFile(f.roots.paint);
  const publication = f.provider.catalog(1);
  const {fetch} = globalThis;
  const upload = answer => (url, options) => options.method === "PUT" ? answer(url, options) : fetch(url, options);
  // A lost connection also breaks off the reading of the file, which is fine.
  const lost = async (url, {body}) => {
    const cause = Object.assign(new Error("read ECONNRESET"), {code: "ECONNRESET", syscall: "read"}), closed = once(body, "close");
    body.on("error", () => {}).destroy(cause);
    await closed.catch(() => {});
    throw new TypeError("fetch failed", {cause});
  };
  for (const answer of [fail("ECONNREFUSED"), lost, respond(408), respond(429), respond(503)]) {
    await interrupt(t, f, upload(answer), "waiting");
    assert.equal(f.provider.catalog(1), publication);
    assert.equal(f.provider.status(1).coverage, "incomplete");
  }
  // The library refuses the file. The pack is still the same, so the published artwork is, too.
  await interrupt(t, f, upload(respond(400)), "incomplete");
  await t.waitFor(() => assert.equal(f.provider.status(1).detail, "The mod file paint 1.0.0 is damaged."));
  assert.equal(f.provider.catalog(1), publication);
  for (const [answer, state = "waiting"] of [[respond(401)], [respond(403), "failed"], [respond(409)],
    [respond(404)], [fail("CERT_HAS_EXPIRED")]]) {
    await interrupt(t, f, upload(answer), state);
    assert.equal(f.provider.catalog(1), undefined);
    assert.equal(f.provider.status(1).coverage, "");
    // A repeated rejection must not publish and withdraw the same artwork on every retry.
    const changed = t.mock.fn();
    const detach = f.provider.onCatalogChanged(changed);
    await interrupt(t, f, upload(answer), state);
    assert.equal(changed.mock.callCount(), 0);
    detach();
    // A missing local file by itself leaves the other artwork usable.
    await rm(f.roots.paint);
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1, "incomplete");
    assert.equal(f.provider.status(1).available, true);
    await writeFile(f.roots.paint, paint);
  }
});

test("bad mod files during a repair are named, and the published artwork stays", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("chat", {required: [item]});
  const id = sha(image([77])), publication = f.provider.catalog(1);
  const damage = () => rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
  await damage();
  const paint = await readFile(f.roots.paint), {open} = fs.promises;
  const says = async detail => {
    await f.command({action: "rebuild", packId: 1});
    await t.waitFor(() => assert.equal(f.provider.status(1).detail, detail), {timeout: 5000});
    assert.equal(f.provider.catalog(1), publication);
    assert.equal(f.provider.status(1).coverage, "incomplete");
  };
  // The disk fails in the middle of the file.
  const {mock} = t.mock.method(fs.promises, "open", async (...args) => {
    const file = await open(...args);
    if (!String(args[0]).endsWith("paint_1.0.0.zip")) return file;
    await file.close();
    return {read: async () => {}, close: async () => {}, createReadStream: () => Readable.from((async function* () {
      yield paint.subarray(0, 10);
      throw Object.assign(new Error("EIO: i/o error, read"), {code: "EIO", syscall: "read"});
    })())};
  });
  syncBuiltinESMExports();
  try { await says("The controller can't read the mod file paint 1.0.0."); }
  finally {
    mock.restore();
    syncBuiltinESMExports();
  }
  assert.match(f.warnings.at(-1), /paint 1\.0\.0: EIO\./);
  await writeFile(f.roots.paint, "not a mod");
  await says("The mod file paint 1.0.0 is damaged.");
  await writeFile(f.roots.paint, paint);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "ready");
  // Another checksum makes it another pack.
  const changed = {...f.paint, sha1: "1".repeat(40)};
  f.controller.modStore.files.set("paint_1.0.0.zip", changed);
  f.packs.get(1).mods.set("paint", {...changed, enabled: true});
  await f.hooks.modPacksUpdated.invoke([f.packs.get(1)]);
  assert.equal(f.provider.catalog(1), undefined);
});

test("a failed upload closes an archive that was never read", async t => {
  const f = await environment(t);
  await f.wait(1);
  const pack = f.packs.get(2);
  const bytes = await archive(90);
  const changed = {...f.paint, sha1: hash("sha1", bytes)};
  await writeFile(f.roots.paint, bytes);
  f.controller.modStore.files.set("paint_1.0.0.zip", changed);
  pack.mods.set("paint", {...changed, enabled: true});
  const {fetch} = globalThis;
  let stream;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method !== "PUT") return fetch(url, options);
    stream = options.body;
    return respond(503)();
  });
  await f.choose(2);
  await f.wait(2, "waiting");
  assert.equal(stream.bytesRead, 0);
  await t.waitFor(() => assert.equal(stream.closed, true));
});

test("a reader that finds another selection withdraws the approval and fences the pending sync", async t => {
  const f = await environment(t);
  await f.wait(1);
  const principal = f.connection.principal();
  const changed = t.mock.fn();
  principal.onChange(changed);
  const before = await principal.snapshot();
  // A synchronization has already confirmed the old selection, but its answer is still on the way.
  const {fetch} = globalThis;
  const answered = Promise.withResolvers(), release = Promise.withResolvers();
  const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => {
    const response = await fetch(url, options);
    if (url.endsWith("/retry")) { answered.resolve(); await release.promise; }
    return response;
  });
  await f.command({action: "rebuild", packId: 1});
  await answered.promise;
  await f.service.select("clusterio.default", {...f.spec, mods: f.spec.mods.slice(0, 1)}, {packId: 1});
  await assert.rejects(principal.snapshot(), /different selection/);
  assert.equal(f.provider.catalog(1), undefined);
  assert.throws(before.assertCurrent, /Stale/);
  assert.equal(changed.mock.callCount(), 1);
  release.resolve();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(f.provider.catalog(1), undefined);
  mock.restore();
  await interrupt(t, f, respond(503), "waiting");
  assert.equal(f.provider.catalog(1), undefined);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1);
  assert.notEqual((await principal.snapshot()).identity, before.identity);
});

test("only an outage keeps the approval when a reader cannot confirm the selection", async t => {
  const f = await environment(t);
  const principal = f.connection.principal();
  const body = value => async () => Response.json(value);
  for (const [answer, kept] of [
    [respond(503), true], [respond(408), true], [respond(429), true], [fail("ECONNRESET"), true],
    [respond(404)], [respond(400)], [body(null)], [body([])], [async () => new Response("<html>")],
    [fail("CERT_HAS_EXPIRED")]]) {
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    const publication = f.provider.catalog(1);
    const before = await principal.snapshot();
    const {mock} = t.mock.method(globalThis, "fetch", answer);
    await assert.rejects(principal.snapshot());
    mock.restore();
    assert.equal(f.provider.catalog(1), kept ? publication : undefined, String(answer));
    if (kept) before.assertCurrent();
    else assert.throws(before.assertCurrent, /Stale/);
  }
});

test("a batch about other artwork withdraws the approval and never substitutes an icon", async t => {
  const f = await environment(t);
  const principal = f.connection.principal();
  const id = "f".repeat(64), {fetch} = globalThis;
  for (const [change, read] of [
    [rows => rows.map(row => ({...row, revision: id})), s => s.getIcon(item)],
    [rows => rows.map(row => ({...row, name: "copper-plate"})), s => s.getIcon(item)],
    [rows => rows.map(row => ({...row, type: "tool"})), s => s.getIcon({type: "item", name: item.name})],
    [rows => rows.toReversed(), s => s.getInventory(["item"])],
  ]) {
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    const snapshot = await principal.snapshot();
    const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => {
      const response = await fetch(url, options);
      return url.endsWith("/batch") ? Response.json(change(await response.json())) : response;
    });
    await assert.rejects(read(snapshot), {status: 409}, String(change));
    mock.restore();
    assert.equal(f.provider.catalog(1), undefined, String(change));
    assert.throws(snapshot.assertCurrent, /Stale/);
  }
});

test("an icon without a visual digest is logged and leaves the approval and other icons usable", async t => {
  const f = await environment(t);
  await f.wait(1);
  const snapshot = await f.connection.principal().snapshot();
  const {fetch} = globalThis;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const response = await fetch(url, options);
    if (!url.endsWith("/batch")) return response;
    const [{digest, ...row}, ...rest] = await response.json();
    return Response.json([{...row, gaps: [{role: "digest", reason: "Visual digest failed"}]}, ...rest]);
  });
  assert.deepEqual((await snapshot.getInventory(["item"])).map(row => row.name), ["decorated", "iron-plate"]);
  assert.match(f.warnings.at(-1), /Inventory omits 1 icon .*copper-plate/);
  snapshot.assertCurrent();
});

test("rejected credentials on any controller read withdraw the approval, unlike a missing image", async t => {
  const f = await environment(t);
  const principal = f.connection.principal();
  const reads = {
    snapshot: () => principal.snapshot(), listIcons: s => s.listIcons("item"), getIcon: s => s.getIcon(item),
    getSignalIcon: s => s.getSignalIcon({name: item.name}), getInventory: s => s.getInventory(["item"]),
    toPNG: (s, icon) => icon.toPNG(), toRGBA: (s, icon) => icon.toRGBA(),
  };
  for (const [name, read] of Object.entries(reads)) {
    for (const status of [404, 400, 503, 401, 403, 409]) {
      await f.command({action: "rebuild", packId: 1});
      await f.wait(1);
      const publication = f.provider.catalog(1);
      const snapshot = await principal.snapshot();
      const icon = await snapshot.getIcon(item);
      const {mock} = t.mock.method(globalThis, "fetch", respond(status));
      await assert.rejects(read(snapshot, icon), {status}, name);
      mock.restore();
      const kept = status === 503 || name !== "snapshot" && [400, 404].includes(status);
      assert.equal(f.provider.catalog(1), kept ? publication : undefined, name + " " + status);
      if (kept) snapshot.assertCurrent();
      else assert.throws(snapshot.assertCurrent, /Stale/);
    }
  }
});

test("each withdrawal is logged with its reason, and the page shows it until the artwork is back", async t => {
  const f = await environment(t), principal = f.connection.principal();
  await f.wait(1);
  const page = async () => {
    const {selected, exports: [row]} = await f.libraryStatus();
    assert.ok(row.exportedAt, "The saved artwork can no longer be viewed");
    assert.doesNotMatch(JSON.stringify([selected, row]), /Synthetic/);
    return [selected.state, selected.reason, row.state, row.reason];
  };
  assert.deepEqual(await page(), ["resolved", "Definitions resolved. No application artwork has been checked.", "ready", null]);
  const {fetch} = globalThis;
  for (const [status, reason] of [[401, "The Asset Library doesn't accept the controller's token."],
    [403, "The Asset Library doesn't allow this controller to do that."],
    [409, "The Asset Library has something else than this controller selected."]]) {
    const snapshot = await principal.snapshot(), before = f.log.length;
    const reader = t.mock.method(globalThis, "fetch", respond(status)).mock;
    await assert.rejects(snapshot.getIcon(item), {status});
    reader.restore();
    assert.deepEqual(f.log.slice(before), [["warn", "The artwork of mod pack 1 is withdrawn. Synthetic " + status]]);
    assert.deepEqual(await page(), ["failed", reason, "failed", reason]);
    assert.equal(f.provider.status(1).detail, reason);
    // The reason counts until the library answers the next attempt, and no longer.
    const [asked, answer, working, done] = Array.from({length: 4}, () => Promise.withResolvers());
    const slow = t.mock.method(globalThis, "fetch", async (url, options) => {
      if (url.endsWith("/selections/clusterio.default")) { asked.resolve(); await answer.promise; }
      if (options.method === "POST") { working.resolve(); await done.promise; }
      return fetch(url, options);
    }).mock;
    await f.command({action: "rebuild", packId: 1});
    await asked.promise;
    assert.deepEqual(await page(), ["failed", reason, "failed", reason]);
    answer.resolve();
    await working.promise;
    assert.deepEqual((await page()).slice(2), ["ready", null]);
    assert.equal(f.provider.status(1).detail, "The mod pack is being checked.");
    done.resolve();
    await f.wait(1);
    slow.restore();
    assert.deepEqual((await page()).slice(2), ["ready", null]);
  }
  // What an administrator changes is no warning.
  const {length} = f.warnings, before = f.log.length;
  await f.choose(2);
  assert.deepEqual(f.log.slice(before), [["info", "The artwork of mod pack 1 is withdrawn. The mod pack, its settings or the library has changed."]]);
  assert.equal(f.warnings.length, length);
});

test("no text from a pack, a setting, a person or the library can pass for a log entry of its own", async t => {
  const f = await environment(t), forged = "x\n2026-01-01 [error] Forged \u2028\x9b31m" + "y".repeat(5000);
  await f.wait(1);
  f.controller.wsServer = {controlConnections: new Map([[1, {user: {name: forged}}]])};
  f.fields["asset_library.instance_artwork"] = {[forged]: {packId: forged}};
  await f.libraryStatus();
  for (const change of [{name: forged, version: "1.0.0", enabled: true}, {name: "y".repeat(5000), version: "1.0.0", enabled: true},
    {name: "extra", version: forged, enabled: true}]) {
    f.packs.get(1).mods.set("extra", change);
    await f.hooks.modPacksUpdated.invoke([f.packs.get(1)]);
    assert.equal(f.provider.status(1).state, "unavailable");
    assert.ok(f.provider.status(1).detail.length < 300);
    f.packs.get(1).mods.delete("extra");
    await f.hooks.modPacksUpdated.invoke([f.packs.get(1)]);
    await f.wait(1);
  }
  const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json({error: forged}, {status: 403}));
  await f.request(ExportRequest, {packId: 2, version: game});
  await f.request(ArtworkRequest, {action: "sources"});
  await t.waitFor(() => assert.ok(f.warnings.some(text => /export failed/.test(text))));
  mock.restore();
  const written = f.log.filter(([, text]) => /Forged|yyy/.test(text));
  assert.deepEqual(new Set(written.map(([level]) => level)), new Set(["warn", "info", "audit"]));
  assert.ok(written.length >= 6);
  for (const [, text] of written) {
    assert.doesNotMatch(text, /[\p{Cc}\u2028]/u);
    assert.ok(text.length <= 4000);
  }
});

test("an unexpected failure is logged with its trace, and its message stays on one line", () => {
  const {log, logger} = recorder();
  failureLog(tidy(logger)).failed("items", new Error("first\nsecond"));
  const [[level, text]] = log, [title, message, ...lines] = text.split("\n");
  assert.deepEqual([level, title, message], ["error", "Asset Library items failed. first second", "first second"]);
  assert.ok(lines.length && lines.every(line => /^ +at /.test(line)));
});

test("the page names a local problem beside published artwork, and never an outage that keeps it", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("chat", {required: [item]});
  const page = async () => {
    const {selected, exports: [row]} = await f.libraryStatus();
    return [selected.state, row.state, row.reason];
  };
  const {fetch} = globalThis;
  await interrupt(t, f, (url, options) => options.method === "POST" ? respond(503)() : fetch(url, options), "waiting");
  assert.ok(f.provider.catalog(1));
  assert.deepEqual((await page()).slice(1), ["ready", null]);
  const id = sha(image([77]));
  await rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
  f.controller.modStore.files.clear();
  await f.command({action: "rebuild", packId: 1});
  const reason = "The mod file paint 1.0.0 is missing.";
  await t.waitFor(() => assert.equal(f.provider.status(1).detail, reason));
  assert.ok(f.provider.catalog(1));
  assert.deepEqual(await page(), ["failed", "failed", reason]);
});

test("consumers learn about each repaired mod file, also when another one is still missing", async t => {
  const f = await environment(t), pins = [];
  await f.wait(1);
  for (const name of ["first", "second"]) {
    await addMod(f, name);
    pins.push({kind: "archive", ...f.controller.modStore.files.get(name + "_1.0.0.zip")});
  }
  await f.choose(2);
  await f.wait(2);
  f.controller.modStore.files.delete("second_1.0.0.zip");
  const published = t.mock.fn();
  t.after(f.provider.onCatalogPublished(published));
  let answers = 0;
  const answer = rewrite((value, url) => url.endsWith("/retry") ? {...value, phase: "incomplete", missing: pins.slice(answers++)} : value);
  const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => options.method === "PUT" ? Response.json({}) : answer(url, options));
  await f.command({action: "rebuild", packId: 2});
  await t.waitFor(() => assert.equal(f.provider.status(2).detail, "The mod file second 1.0.0 is missing."));
  mock.restore();
  assert.equal(published.mock.callCount(), 1);
  assert.ok(f.provider.catalog(2));
});

test("artwork of a replaced build goes away as soon as the library has moved on to a new selection", async t => {
  const f = await environment(t);
  await f.wait(1);
  const changed = t.mock.fn(), generation = "a".repeat(64), paint = await readFile(f.roots.paint);
  t.after(f.provider.onCatalogChanged(changed));
  const moved = fields => rewrite((value, url, {method}) => method === "GET" ? {...value, outdated: true}
    : {name: value.name, packId: value.packId, generation, ...fields});
  const withdrawals = () => f.log.splice(0).filter(([, text]) => /is withdrawn/.test(text)).map(([, text]) => text);
  // The library has another build of the same version and lost the mod, whose file here is damaged.
  await writeFile(f.roots.paint, "not a mod");
  await interrupt(t, f, moved({phase: "acquiring", missing: [{kind: "archive", ...f.paint}]}), "waiting");
  assert.equal(f.provider.status(1).detail, "The mod file paint 1.0.0 is damaged.");
  assert.equal(f.provider.catalog(1), undefined);
  assert.equal(changed.mock.callCount(), 1);
  assert.deepEqual(withdrawals(), ["The artwork of mod pack 1 is withdrawn. The mod file paint 1.0.0 is missing."]);
  // The other build can't be prepared at all.
  await writeFile(f.roots.paint, paint);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1);
  await interrupt(t, f, moved({phase: "failed", error: "Bad mod."}), "failed");
  assert.equal(f.provider.catalog(1), undefined);
  assert.deepEqual(withdrawals(), ["The artwork of mod pack 1 is withdrawn. Bad mod."]);
});

test("text of a mod or a broken dump stays on one line everywhere it is shown", async t => {
  let output = "";
  const f = await environment(t, async (binary, args, options) => {
    if (output instanceof Error) throw output;
    await simulateFactorio(binary, args, options);
    await writeFile(join(options.cwd, "script-output", "data-raw-dump.json"), output);
  });
  const texts = async () => {
    const rows = (await f.libraryStatus()).exports;
    return [f.provider.status(1).detail, rows.find(({packId}) => packId === 2)?.reason];
  };
  let option = 0;
  const attempt = async text => {
    output = text;
    f.packs.get(1).settings.startup.set("option", {value: ++option});
    f.packs.get(2).settings.startup.set("option", {value: ++option});
    await f.hooks.modPacksUpdated.invoke([f.packs.get(1)]);
    await f.wait(1, "failed");
    await f.request(ExportRequest, {packId: 2, version: game});
    await t.waitFor(async () => assert.equal((await f.libraryStatus()).exports.find(({packId}) => packId === 2)?.state, "failed"), {timeout: 5000});
    return texts();
  };
  await f.wait(1, "failed");
  for (const text of ["", "Private\nwords", "{\"a\": 1} Private", "{Private"]) {
    assert.deepEqual(await attempt(text), Array(2).fill("The data that Factorio wrote for this mod pack can't be read."), text);
  }
  assert.deepEqual(await attempt(new Error("Mod paint failed\n2026-01-01 [error] Forged")), Array(2).fill("Mod paint failed 2026-01-01 [error] Forged"));
});

test("any thrown value can be logged and explained", () => {
  const silent = {get message() { throw new Error("No message"); }, get stack() { throw new Error("No stack"); }};
  const odd = [undefined, null, 5, "text", {}, {stack: 5}, {message: 5}, Object.create(null), {message: Object.create(null)}, {cause: {code: 5}},
    {reason: Object.create(null)}, Symbol("odd")];
  for (const error of odd) {
    const {log, logger} = recorder(), out = tidy(logger);
    out.error("Asset Library listener failed.", error);
    failureLog(out).failed("synchronization", error);
    assert.equal(log.length, 2);
    for (const [, text] of log) assert.match(text, /^Asset Library /);
    assert.equal(typeof explain(error), "string");
    assert.ok(!isOutage(error) && !isRejection(error));
  }
  const {log, logger} = recorder();
  tidy(logger).error("Asset Library listener failed.", silent);
  assert.deepEqual(log, [["error", "Asset Library listener failed.\nUnknown error"]]);
});

test("a listener that throws something odd doesn't end the controller or stop the others", async t => {
  const f = await environment(t), heard = t.mock.fn();
  await f.wait(1);
  for (const error of [{stack: 5}, Object.create(null), undefined]) {
    t.after(f.provider.onCatalogChanged(() => { throw error; }));
    t.after(f.provider.onCatalogChanged(async () => { throw error; }));
  }
  t.after(f.provider.onCatalogChanged(heard));
  await f.choose(2);
  await f.wait(2);
  assert.equal(heard.mock.callCount(), 2);
  assert.equal(f.log.filter(([level, text]) => level === "error" && text.startsWith("Asset Library listener failed.")).length, 12);
});

test("the answer after an upload is checked like the first one", async t => {
  const f = await environment(t);
  await f.wait(1);
  let answers = 0;
  const other = "f".repeat(64);
  const answer = rewrite((value, url) => !url.endsWith("/retry") ? value
    : answers++ ? {...value, revision: other} : {...value, phase: "incomplete", missing: [{kind: "archive", ...f.paint}]});
  await interrupt(t, f, async (url, options) => options.method === "PUT" ? Response.json({}) : answer(url, options), "waiting");
  assert.equal(answers, 2);
  assert.equal(f.provider.catalog(1), undefined);
  assert.equal(f.provider.status(1).detail, "The Asset Library has something else than this controller selected.");
});

test("two quick changes of the pack don't get in each other's way", async t => {
  const f = await environment(t, undefined, {retryMs: 3_600_000}), {fetch} = globalThis;
  await f.wait(1);
  for (const [first, method] of [[null, "DELETE"], [2, "POST"]]) {
    const [asked, read, done] = Array.from({length: 3}, () => Promise.withResolvers()), statuses = [];
    // The first change reaches the library only after the second one has read the selection.
    const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => {
      if (options.method === "GET") {
        const second = f.provider.principal() === 1, reply = await fetch(url, options);
        if (second) read.resolve();
        return reply;
      }
      const held = !statuses.length;
      if (held) {
        assert.equal(options.method, method);
        statuses.push("held");
        asked.resolve();
        await read.promise;
      } else await done.promise;
      const reply = await fetch(url, options);
      if (held) done.resolve();
      else statuses.push(reply.status);
      return reply;
    });
    f.log.length = 0;
    await f.choose(first);
    await asked.promise;
    await f.choose(1);
    await f.wait(1);
    mock.restore();
    assert.deepEqual(statuses, ["held", 409, 200]);
    assert.ok(f.provider.catalog(1));
    assert.deepEqual(f.log.map(([level]) => level), ["info"], "Only the change itself is logged");
  }
});

test("a lasting conflict with another controller ends after a few attempts and is announced once", async t => {
  const f = await environment(t, undefined, {retryMs: 3_600_000}), {fetch} = globalThis;
  await f.wait(1);
  let writes = 0;
  t.mock.method(globalThis, "fetch", (url, options) => {
    if (options.method === "GET") return fetch(url, options);
    writes++;
    return respond(409)();
  });
  await f.choose(2);
  for (let i = 1; i <= 2; i++) {
    await f.wait(2, "waiting");
    assert.equal(writes, 3 * i);
    assert.equal(f.provider.status(2).detail, "The Asset Library has something else than this controller selected.");
    assert.deepEqual(f.warnings, ["Asset Library synchronization failed. Synthetic 409"]);
    if (i === 1) await f.hooks.modsUpdated.invoke();
  }
});

test("a synchronization that timed out ends when a newer one replaced it", async t => {
  const f = await environment(t), {fetch} = globalThis;
  await f.wait(1);
  const asked = Promise.withResolvers(), late = Promise.withResolvers(), seen = [];
  let slow = true;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    seen.push(options.method + " " + url.split("/").at(-1));
    if (url.endsWith("/retry") && slow) {
      slow = false;
      asked.resolve();
      return late.promise;
    }
    return fetch(url, options);
  });
  await f.command({action: "rebuild", packId: 1});
  await asked.promise;
  await f.choose(2);
  await f.wait(2);
  seen.length = 0;
  late.reject(Object.assign(new TypeError("fetch failed"), {cause: {code: "UND_ERR_HEADERS_TIMEOUT"}}));
  await f.command({action: "rebuild", packId: 2});
  await f.wait(2);
  assert.deepEqual(seen, ["GET clusterio.default", "POST retry"]);
});

test("a pack that fails again after it worked is logged again", async t => {
  let broken = true;
  const f = await environment(t, async (...args) => {
    if (broken) throw new Error("Factorio stopped");
    await simulateFactorio(...args);
  }), failed = () => f.warnings.filter(text => /couldn't be prepared/.test(text)).length;
  await f.wait(1, "failed");
  assert.equal(failed(), 1);
  broken = false;
  await f.hooks.modsUpdated.invoke();
  await f.wait(1);
  broken = true;
  f.packs.get(1).settings.startup.set("option", {value: true});
  await f.hooks.modPacksUpdated.invoke([f.packs.get(1)]);
  await f.wait(1, "failed");
  assert.equal(failed(), 2);
});

test("the same failure is logged once with its cause, until the reason changes or it works again", async t => {
  const f = await environment(t);
  await f.wait(1);
  const again = async (answer, times = 3) => {
    const {mock} = t.mock.method(globalThis, "fetch", answer);
    for (let i = 0; i < times; i++) {
      const {length} = mock.calls;
      await f.hooks.modsUpdated.invoke();
      await t.waitFor(() => assert.ok(mock.calls.length > length && f.provider.status(1).state === "waiting"));
    }
    mock.restore();
    return f.log.splice(0);
  };
  // An unchanged pack is only read again after a failure.
  await interrupt(t, f, fail("ECONNREFUSED"), "waiting");
  assert.deepEqual(f.log.splice(0), [["audit", "A user asked for a rebuild of mod pack 1."],
    ["warn", "Asset Library synchronization failed. fetch failed (ECONNREFUSED)"]]);
  assert.deepEqual(await again(fail("ECONNREFUSED")), []);
  assert.deepEqual(await again(fail("ENOTFOUND")), [], "It is still the same outage");
  const full = [["info", "The Asset Library can be reached again."], ["warn", "Asset Library synchronization failed. Synthetic 503"]];
  assert.deepEqual(await again(respond(503)), full);
  assert.deepEqual(await again(respond(500)), [["warn", "Asset Library synchronization failed. Synthetic 500"]]);
  await f.hooks.modsUpdated.invoke();
  await f.wait(1);
  assert.deepEqual(f.log.splice(0), [["info", "Asset Library synchronization works again."]]);
  await interrupt(t, f, fail("ECONNREFUSED"), "waiting");
  assert.equal(f.log.filter(([level]) => level === "warn").length, 1, "A new failure is logged again");
});

test("a failed download, account test, pack and connection are logged", async t => {
  const f = await environment(t, async () => { throw new Error("Factorio stopped"); });
  await f.wait(1, "failed");
  assert.match(f.warnings.at(-1), /artwork of mod pack 1 couldn't be prepared\. .*Factorio stopped/);
  assert.equal(f.provider.status(1).available, false);
  Object.assign(f.fields, {"controller.factorio_username": "somebody", "controller.factorio_token": "private-token"});
  const {mock} = t.mock.method(globalThis, "fetch", respond(503));
  assert.deepEqual(await f.request(ClientDownloadRequest, {version: "2.1.26"}), {error: "The Asset Library couldn't start the download."});
  assert.equal(f.warnings.at(-1), "Asset Library download failed. Synthetic 503");
  mock.restore();
  const refused = t.mock.method(globalThis, "fetch", respond(500)).mock;
  assert.deepEqual(await f.request(AccountCheckRequest, {}), {error: "The Asset Library couldn't test the account."});
  assert.equal(f.warnings.at(-1), "Asset Library account test failed. Synthetic 500");
  refused.restore();
  // A new failure after an answer is news again, even if the answer was a refusal.
  const answers = t.mock.method(globalThis, "fetch", async () => Response.json({ok: false, reason: "Wrong password", refused: true})).mock;
  await f.request(AccountCheckRequest, {});
  answers.restore();
  assert.deepEqual(f.log.at(-1), ["info", "Asset Library account test works again."]);
  const second = t.mock.method(globalThis, "fetch", respond(500)).mock;
  await f.request(AccountCheckRequest, {});
  second.restore();
  assert.equal(f.warnings.filter(text => /account test failed/.test(text)).length, 2);
  f.fields["asset_library.service_url"] = "not an address";
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  assert.equal(f.warnings.at(-1), "The address or token of the Asset Library is invalid.");
  assert.equal(f.provider.status(1).state, "failed");
});

test("settings that can't work say what to change, everywhere", async t => {
  const f = await environment(t);
  await f.wait(1);
  const {"asset_library.service_url": url} = f.fields;
  const set = async (field, value) => {
    f.fields[field] = value;
    await f.hooks.controllerConfigFieldChanged.invoke(field);
  };
  const reasons = async () => [f.provider.status(1).detail, (await f.libraryStatus()).reason,
    (await f.request(ArtworkRequest, {action: "items", search: "", offset: 0, limit: 1})).error];
  for (const [field, bad, good, reason] of [
    ["asset_library.service_url", "not an address", url, /^The address or token of the Asset Library is invalid\.$/],
    ["asset_library.service_url", null, url, /^Turn on “Run the Asset Library/],
    ["asset_library.service_selection", "cluster:2.1.25:3", null, /^Choose another service selection/]]) {
    await set(field, bad);
    for (const text of await reasons()) assert.match(text, reason);
    assert.equal(f.provider.catalog(1), undefined);
    await set(field, good);
    await f.wait(1);
  }
  assert.deepEqual(f.service.list(), ["clusterio.default"]);
});

test("the default pack may take longer to prepare than a request may wait", async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers(), {fetch} = globalThis;
  let slow = 3;
  t.after(() => release.resolve());
  // The library keeps working on a request that nobody waits for anymore.
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const answer = fetch(url, options), late = started.promise.then(() => undefined);
    if (options.method !== "POST" || !slow || await Promise.race([answer, late])) return answer;
    if (!--slow) release.resolve();
    return fail("UND_ERR_HEADERS_TIMEOUT")();
  });
  const f = await environment(t, async (...args) => {
    started.resolve();
    await release.promise;
    await simulateFactorio(...args);
  }), seen = new Set();
  t.after(f.provider.onCatalogChanged(() => seen.add(f.provider.status(1).state)));
  await started.promise;
  await f.wait(1);
  assert.equal(slow, 0);
  assert.deepEqual([...seen], ["resolved"]);
  assert.equal(f.service.stats().definitions.runs, 1);
  assert.deepEqual(f.log, []);
});

test("what a user did is logged with their name, and never with a token", async t => {
  const f = await environment(t);
  await f.wait(1);
  f.controller.wsServer = {controlConnections: new Map([[1, {user: {name: "engineer"}}]])};
  await f.request(ExportRequest, {packId: 2, version: game});
  await f.request(AccountCheckRequest, {account: {username: "somebody", token: "private-token"}});
  Object.assign(f.fields, {"controller.factorio_username": "somebody", "controller.factorio_token": "private-token"});
  const {fetch} = globalThis;
  t.mock.method(globalThis, "fetch", async (url, options) => url.endsWith("/clients") ? Response.json({}) : fetch(url, options));
  assert.deepEqual(await f.request(ClientDownloadRequest, {version: "2.1.26"}), {});
  assert.deepEqual(f.log.filter(([level]) => level === "audit").map(([, text]) => text), [
    "engineer started an export of mod pack 2 with Factorio 2.1.25.",
    "engineer tested a Factorio account.",
    "engineer started the download of Factorio 2.1.26.",
  ]);
  assert.doesNotMatch(JSON.stringify(f.log), /private-token|somebody/);
});

test("a caller hears about its failure before other listeners hear about the withdrawal", async t => {
  const f = await environment(t);
  const principal = f.connection.principal(), order = [];
  await f.wait(1);
  principal.onChange(() => { order.push("change"); });
  f.provider.onCatalogChanged(() => { order.push(f.provider.status(1).state + " " + f.provider.status(1).available); });
  // Applications wrap these calls in functions of their own.
  const deep = async (read, depth) => depth ? await deep(read, depth - 1) : await read();
  for (const read of [() => principal.snapshot(), (s, icon) => s.getIcon(item), s => s.getInventory(["item"]), (s, icon) => icon.toPNG()]) {
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    const snapshot = await principal.snapshot(), icon = await snapshot.getIcon(item);
    order.length = 0;
    const {mock} = t.mock.method(globalThis, "fetch", respond(403));
    await deep(() => read(snapshot, icon), 20).catch(({status}) => {
      order.push("error " + status);
      // The publication itself is already gone.
      assert.equal(f.provider.catalog(1), undefined);
    });
    mock.restore();
    await t.waitFor(() => assert.equal(order.length, 3));
    assert.deepEqual([order[0], ...order.slice(1).sort()], ["error 403", "change", "failed false"], String(read));
  }
});

test("a listener that asks for the status during a change never gets the old one", async t => {
  const f = await environment(t), seen = [];
  await f.wait(1);
  const note = () => {
    const {packId, state, available, detail} = f.provider.status(f.provider.principal());
    seen.push([packId, state, available]);
    assert.ok(available || detail, "Nothing says why there is no artwork");
  };
  t.after(f.connection.principal().onChange(note));
  t.after(f.provider.onCatalogChanged(note));
  const states = () => [...new Set(seen.splice(0).map(row => row.join(" ")))];
  // Somebody can hear about a setting or a pack before the plugin does.
  f.fields["controller.default_mod_pack_id"] = 2;
  note();
  assert.deepEqual(states(), ["2 checking false"]);
  await f.choose(2);
  await f.wait(2);
  assert.deepEqual(states(), ["2 checking false", "2 resolved true"]);
  const pack = f.packs.get(2);
  pack.isDeleted = true;
  note();
  await f.hooks.modPacksUpdated.invoke([pack]);
  assert.deepEqual(states(), ["2 checking false", "2 unavailable false"]);
  pack.isDeleted = false;
  await f.hooks.modPacksUpdated.invoke([pack]);
  await f.wait(2);
  assert.deepEqual(states(), ["2 checking false", "2 resolved true"]);
  f.fields["asset_library.service_url"] = null;
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  assert.deepEqual(states(), ["2 unavailable false"]);
  await f.hooks.shutdown.invoke();
  note();
  assert.deepEqual(states(), ["2 unavailable false"]);
});

test("the status says why a pack has no artwork", async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const f = await environment(t, async (...args) => {
    started.resolve();
    await release.promise;
    await simulateFactorio(...args);
  });
  const state = () => { const {state, available, detail} = f.provider.status(f.provider.principal()); return [state, available, detail]; };
  await started.promise;
  assert.deepEqual(state(), ["checking", false, "The mod pack is being checked."]);
  release.resolve();
  await f.wait(1);
  assert.deepEqual(state(), ["resolved", true, ""]);
  assert.deepEqual(f.provider.status(2), {packId: 2, state: "unavailable", available: false, coverage: "", revision: "",
    detail: "Only the controller's default mod pack has artwork."});
  f.fields["asset_library.game_version"] = "2.1.26";
  await f.choose(1);
  await f.wait(1, "acquiring");
  assert.deepEqual(state(), ["acquiring", false, "Factorio 2.1.26 is missing."]);
  f.fields["asset_library.game_version"] = game;
  await f.choose(null);
  assert.deepEqual(state(), ["unavailable", false, "No default mod pack is set in Clusterio."]);
  f.packs.get(1).mods.get("base").enabled = false;
  await f.choose(1);
  assert.deepEqual(state(), ["unavailable", false, "Pack has no enabled base mod"]);
});

test("a late rejection from one publication cannot withdraw the next", async t => {
  const f = await environment(t);
  await f.wait(1);
  const old = await (await f.connection.principal().snapshot()).getIcon(item);
  const requested = Promise.withResolvers(), release = Promise.withResolvers();
  const {fetch} = globalThis;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (!url.includes("/images/")) return fetch(url, options);
    requested.resolve();
    await release.promise;
    return respond(401)();
  });
  const pending = old.toPNG();
  await requested.promise;
  await f.choose(2);
  await f.wait(2);
  const publication = f.provider.catalog(2);
  const current = await f.connection.principal().snapshot();
  release.resolve();
  await assert.rejects(pending, {status: 401});
  assert.equal(f.provider.catalog(2), publication);
  current.assertCurrent();
});

test("a download that another publication started fails only for that publication", async t => {
  for (const status of [401, 403, 409]) {
    for (const next of ["same revision", "different revision", "restored"]) {
      const f = await environment(t);
      await f.wait(1);
      if (next === "different revision") f.packs.get(2).settings.startup.set("option", {value: true});
      const old = await f.connection.principal().snapshot();
      const icon = await old.getIcon(item);
      const first = f.provider.catalog(1), id = next === "restored" ? 1 : 2;
      const requested = Promise.withResolvers(), release = Promise.withResolvers();
      const {fetch} = globalThis;
      let images = 0, denied = false;
      const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => {
        if (denied) return respond(403)();
        if (!url.includes("/images/") || images++) return fetch(url, options);
        requested.resolve();
        await release.promise;
        return respond(status)();
      });
      const late = assert.rejects(icon.toRGBA(), {status});
      await requested.promise;
      if (id === 1) {
        // The service keeps the generation and revision of an unchanged pack.
        denied = true;
        await assert.rejects(old.getIcon(item), {status: 403});
        assert.equal(f.provider.catalog(1), undefined);
        denied = false;
        await f.command({action: "rebuild", packId: 1});
      } else await f.choose(2);
      await f.wait(id);
      const second = f.provider.catalog(id);
      assert.notEqual(second, first);
      assert.equal(second.revision === first.revision, next !== "different revision");
      const current = await f.connection.principal().snapshot();
      const pixels = (await current.getIcon(item)).toRGBA();
      release.resolve();
      await late;
      assert.equal((await pixels)[0], 77, status + " " + next);
      assert.equal(images, 2);
      current.assertCurrent();
      mock.restore();
    }
  }
});

test("artwork that a reader was refused comes back once the library accepts a repair, even if a mod file is bad", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("chat", {required: [item]});
  const id = sha(image([77]));
  await rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
  const principal = f.connection.principal();
  const snapshot = await principal.snapshot();
  const reject = async () => {
    const {mock} = t.mock.method(globalThis, "fetch", respond(403));
    await assert.rejects(snapshot.getIcon(item), {status: 403});
    mock.restore();
  };
  await reject();
  const changed = t.mock.fn();
  principal.onChange(changed);
  const {fetch} = globalThis;
  await interrupt(t, f, (url, options) => options.method === "PUT" ? respond(403)() : fetch(url, options), "failed");
  assert.equal(changed.mock.callCount(), 0);
  // The library accepts the controller again, but the controller lacks a good file for the repair. That hides
  // nothing else, and further attempts don't take the artwork away again.
  const paint = await readFile(f.roots.paint);
  for (const [spoil, reason] of [[() => rm(f.roots.paint), "missing"], [() => writeFile(f.roots.paint, "not a mod"), "damaged"]]) {
    await spoil();
    for (let i = 0; i < 2; i++) {
      await f.command({action: "rebuild", packId: 1});
      await f.wait(1, "incomplete");
      await t.waitFor(() => assert.equal(f.provider.status(1).detail, "The mod file paint 1.0.0 is " + reason + "."));
      assert.equal(f.provider.status(1).available, true);
      assert.equal(changed.mock.callCount(), 1);
    }
  }
  await writeFile(f.roots.paint, paint);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1, "ready");
  assert.equal(changed.mock.callCount(), 2);
});

test("a rejection while an archive is being opened stops its upload and closes the file", async t => {
  const f = await environment(t);
  await f.wait(1);
  await f.service.declare("chat", {required: [item]});
  const id = sha(image([77]));
  await rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
  const snapshot = await f.connection.principal().snapshot();
  const opening = Promise.withResolvers(), release = Promise.withResolvers();
  const {open} = fs.promises;
  let file;
  const opened = t.mock.method(fs.promises, "open", async (...args) => {
    if (args[0] !== f.roots.paint) return open(...args);
    file = await open(...args);
    opening.resolve();
    await release.promise;
    return file;
  });
  syncBuiltinESMExports();
  t.after(() => { opened.mock.restore(); syncBuiltinESMExports(); });
  const {fetch} = globalThis;
  const methods = [];
  t.mock.method(globalThis, "fetch", (url, options) => {
    methods.push(options.method);
    return url.endsWith("/batch") ? respond(403)() : fetch(url, options);
  });
  await f.command({action: "rebuild", packId: 1});
  await opening.promise;
  await assert.rejects(snapshot.getIcon(item), {status: 403});
  release.resolve();
  await t.waitFor(() => assert.equal(file.fd, -1));
  assert.ok(!methods.includes("PUT"));
  assert.equal(f.provider.catalog(1), undefined);
});

// Change the service's answers about a selection without changing the service.
function rewrite(change, seen = []) {
  const {fetch} = globalThis;
  return async (url, options) => {
    seen.push(options.method);
    const response = await fetch(url, options);
    if (!/\/selections\/[^/]+(\/retry)?$/.test(url)) return response;
    return Response.json(change(await response.json(), url, options));
  };
}

test("an answer about another assignment is refused before any upload or publication", async t => {
  const f = await environment(t);
  const missing = [{kind: "archive", ...f.paint}];
  const id = "f".repeat(64);
  for (const change of [
    value => ({...value, name: "other"}), value => ({...value, packId: 9}), value => ({...value, generation: "other"}),
    ({generation, ...value}) => value, ({revision, ...value}) => ({...value, phase: "acquiring"}),
    value => ({...value, revision: id}),
    value => ({...value, definitionIdentity: {...value.definitionIdentity, settingsSha256: id}}),
  ]) {
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    const before = await f.connection.principal().snapshot();
    const seen = [];
    const answer = rewrite((value, url) => url.endsWith("/retry") ? {...change(value), missing} : value, seen);
    await interrupt(t, f, answer, "waiting");
    assert.ok(!seen.includes("PUT"), String(change));
    assert.equal(f.provider.catalog(1), undefined, String(change));
    assert.throws(before.assertCurrent, /Stale/);
    // The same disagreement on a snapshot's own pointer.
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    const {mock} = t.mock.method(globalThis, "fetch", rewrite(change));
    await assert.rejects(f.connection.principal().snapshot(), {status: 409}, String(change));
    mock.restore();
    assert.equal(f.provider.catalog(1), undefined, String(change));
    // The same disagreement before an outage. The outage cannot retain the publication.
    await f.command({action: "rebuild", packId: 1});
    await f.wait(1);
    const pointer = rewrite(change);
    const answers = (url, options) => options.method === "GET" ? pointer(url, options) : respond(503)();
    await interrupt(t, f, answers, "waiting");
    assert.equal(f.provider.catalog(1), undefined, String(change));
  }
});

test("a service without icon limits is reported as incompatible and never publishes", async t => {
  const f = await environment(t);
  await f.wait(1);
  const before = await f.connection.principal().snapshot();
  const older = rewrite(({iconLimits, ...value}) => value);
  await interrupt(t, f, older, "incompatible");
  assert.equal(f.provider.catalog(1), undefined);
  assert.throws(before.assertCurrent, /Stale/);
  assert.match(f.provider.status(1).detail, /Upgrade the Asset Library service/);
  const report = await f.libraryStatus();
  assert.equal(report.code, "incompatible");
  assert.deepEqual(await f.connection.principal().getInventory(["item"]), []);
  await f.command({action: "rebuild", packId: 1});
  await f.wait(1);
  assert.equal((await f.libraryStatus()).ok, true);
  const {mock} = t.mock.method(globalThis, "fetch", rewrite(({iconLimits, ...value}) => value));
  await assert.rejects(f.connection.principal().snapshot(), {code: "INCOMPATIBLE_SERVICE"});
  mock.restore();
  assert.equal(f.provider.catalog(1), undefined);
  assert.equal(f.provider.status(1).state, "incompatible");
});
