import assert from "node:assert/strict";
import childProcess from "node:child_process";
import {EventEmitter, once} from "node:events";
import {chmodSync} from "node:fs";
import {mkdir, mkdtemp, readdir, realpath, rm, symlink, writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {syncBuiltinESMExports} from "node:module";
import os, {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {Address, AsyncHook, Link, ModPack, VirtualConnector} from "@clusterio/lib";
import {listen, openService} from "@solarcloud7/factorio-asset-service";
import {scenario} from "../../../test/fixtures/lifecycle.mjs";
import setupController from "../controller/index.js";
import {recorder} from "./artwork-fixture.mjs";
import {failureLog} from "../controller/failures.js";
import {folders, localLibrary} from "../controller/library.js";
import {AccountCheckRequest, ArtworkRequest, ClientDownloadRequest, GameFolderRequest, plugin} from "../index.js";
import {libraryStatusClient} from "../web/status.js";

async function controllerWith(t, {fields: extra, service, prepare, game} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "library-test-"));
  await prepare?.(directory);
  const [a, b] = VirtualConnector.makePair(new Address(Address.control, 2), new Address(Address.controller, 0));
  const control = new Link(a), link = new Link(b);
  control.validateSent = link.validateSent = true;
  const fields = {"controller.database_directory": directory, "asset_library.run_library": true,
    ...game && {"asset_library.game_directory": join(directory, game)}, ...extra};
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "shutdown"].map(key => [key, new AsyncHook()]));
  const {log, warnings, logger} = recorder(), packs = new Map();
  const controller = {hooks, config: {get: key => fields[key]}, modPacks: packs,
    factorioVersions: {get: async () => [{version: "2.1.26", stable: false}, {version: "2.1.25", stable: true}]},
    handle: (type, handler) => link.handle(type, handler)};
  const stop = () => hooks.shutdown.invoke();
  t.after(async () => {
    await stop();
    await rm(directory, {recursive: true, force: true, maxRetries: 8});
  });
  const provider = await setupController({controller, plugin, logger}, {service});
  const status = libraryStatusClient(control);
  const ready = () => t.waitFor(async () => {
    const reply = await status.getStatus();
    assert(reply.ok, reply.reason);
    return reply;
  }, {interval: 50, timeout: 15_000});
  const set = async (field, value) => {
    fields[field] = value;
    await hooks.controllerConfigFieldChanged.invoke(field);
  };
  return {provider, control, directory, fields, packs, log, warnings, status, ready, stop, set};
}

test("the plugin runs the library beside the controller without an address or token", async t => {
  const f = await controllerWith(t);
  assert.equal((await f.status.getStatus()).reason, "The Asset Library is starting.");
  // The page doesn't ask somebody to configure what is only starting.
  assert.deepEqual(await f.control.send(new ArtworkRequest({action: "sources"})), {state: "unconfigured", error: "The Asset Library is starting."});
  assert.deepEqual(await f.control.send(new ClientDownloadRequest({version: "2.1.25"})), {error: "The Asset Library is starting."});
  const {downloads, clients, selected} = await f.ready();
  assert.deepEqual([clients, selected], [[], null]);
  assert.equal(downloads.storage.path, join(f.directory, "asset-library", "factorio"));
  assert.deepEqual((await readdir(join(f.directory, "asset-library"))).sort(), ["factorio", "library"]);
  await f.stop();
  // The process has released its folder once the controller has stopped.
  await rm(join(f.directory, "asset-library"), {recursive: true});
  assert.deepEqual(f.warnings, []);
});

test("a library that stops is started again", async t => {
  const f = await controllerWith(t);
  await f.ready();
  const [handle] = process._getActiveHandles().filter(({spawnfile}) => spawnfile);
  handle.kill("SIGKILL");
  await t.waitFor(async () => assert.equal((await f.status.getStatus()).ok, false));
  await f.ready();
  assert.match(f.warnings.join(), /ended unexpectedly/);
  // A request that broke off can fail before the end of the process is known.
  const before = f.log.findIndex(([, text]) => /ended unexpectedly/.test(text));
  assert.ok(before <= 1);
  await t.waitFor(() => assert.deepEqual(f.log.slice(before + 1).map(([level]) => level), ["info"]));
  assert.match(f.log.at(-1)[1], /reached again/);
  // Only a lock from its own earlier run is replaced. Any other program keeps the folder.
  await f.stop();
  const lock = join(f.directory, "asset-library", "library", "writer.lock");
  await writeFile(lock, JSON.stringify({host: "elsewhere", pid: 1, id: "x"}));
  const directory = join(f.directory, "asset-library", "library");
  await assert.rejects(openService({directory, program: "embedded.js"}), /already in use/);
});

test("a request that the plugin cuts off itself for a restart is no failure of the library", async t => {
  const f = await controllerWith(t);
  await f.ready();
  const {mock} = t.mock.method(globalThis, "fetch", (url, {signal}) => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason));
  }));
  const pending = f.status.getStatus();
  await t.waitFor(() => assert.equal(mock.callCount(), 1));
  mock.restore();
  await f.set("asset_library.game_directory", "");
  const {ok, reason} = await pending;
  assert.deepEqual([ok, reason], [false, "The connection to the Asset Library was replaced. Try again."]);
  await f.ready();
  assert.deepEqual(f.log, []);
});

test("a failed start reaches the log and the page with its reason", async t => {
  const f = await controllerWith(t, {async prepare(directory) {
    const library = join(directory, "asset-library", "library");
    await mkdir(library, {recursive: true});
    await writeFile(join(library, "writer.lock"), JSON.stringify({host: "elsewhere", pid: 1, id: "x"}));
  }});
  await t.waitFor(() => assert.match(f.warnings[0] ?? "", /already in use/), {interval: 50, timeout: 15_000});
  const {ok, code, reason} = await f.status.getStatus();
  assert.deepEqual([ok, code], [false, "not_configured"]);
  assert.equal(reason, "The Asset Library isn't running. It couldn't be started. The controller's log says why.");
});

test("only the status page says which folder of the controller is wrong", async t => {
  const f = await controllerWith(t, {async prepare(directory) {
    await writeFile(join(directory, "games"), "This isn't a folder");
  }, game: "games"});
  const folder = join(f.directory, "games"), reason = "The Asset Library isn't running. Its folder couldn't be created. The controller's log says why.";
  await t.waitFor(async () => assert.equal((await f.status.getStatus()).reason, reason + " The folder is " + folder + "."));
  assert.deepEqual(await f.control.send(new ArtworkRequest({action: "sources"})), {state: "unconfigured", error: reason});
  f.packs.set(1, Object.assign(new ModPack(), {id: 1, factorioVersion: "2.1.25"}));
  f.packs.get(1).mods.set("base", {name: "base", version: "2.1.25", enabled: true});
  await f.set("controller.default_mod_pack_id", 1);
  assert.equal(f.provider.status(1).detail, reason);
  assert.match(f.warnings.join(), /Its folder couldn't be created\. EEXIST/);
  assert.ok(!f.warnings.join().includes(f.directory));
});

test("the log doesn't name the folders of a library that can't start", async t => {
  // The library itself finds a file where its own folder needs one.
  const f = await controllerWith(t, {async prepare(directory) {
    const library = join(directory, "asset-library", "library");
    await mkdir(library, {recursive: true});
    await writeFile(join(library, "staging"), "This isn't a folder");
  }});
  await t.waitFor(() => assert.match(f.warnings[0] ?? "", /couldn't be started/), {interval: 50, timeout: 15_000});
  assert.match(f.warnings[0], /EEXIST mkdir/);
  assert.ok(!f.warnings.join().includes(f.directory));
});

test("the log doesn't name the folders behind a linked database folder", async t => {
  const target = await realpath(await mkdtemp(join(tmpdir(), "library-real-"))), link = target + "-link";
  await symlink(target, link, "junction");
  const {warnings, logger} = recorder();
  let places;
  // The library repeats its folder in a text of its own.
  t.mock.method(childProcess, "fork", () => {
    const child = Object.assign(new EventEmitter(), {pid: process.pid, stderr: new EventEmitter(), disconnect() {}, send({service}) {
      places = service;
      for (const folder of [service.directory, service.clientRoot, join(link, "asset-library", "library")]) child.stderr.emit("data", "Can't use " + folder);
      child.emit("exit");
    }});
    return child;
  });
  t.mock.method(os, "setPriority", () => {});
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const library = localLibrary({config: {get: key => ({"controller.database_directory": link})[key]},
    logger, failures: failureLog(logger), onChange() {}, retryMs: 60_000});
  t.after(async () => {
    await library.stop();
    await Promise.all([link, target].map(path => rm(path, {recursive: true, force: true})));
  });
  await t.waitFor(() => assert.ok(warnings.length >= 4));
  assert.deepEqual(warnings.slice(0, 3), Array(3).fill("Asset Library: Can't use <folder>"));
  assert.equal(places.directory, join(target, "asset-library", "library"));
});

test("published artwork stays while the plugin's own library restarts", async t => {
  const f = await scenario(t), service = await openService(f.options), children = [], servers = [];
  await service.importInstallation(f.registration);
  // The library in this process answers for the one that the plugin would start.
  t.mock.method(childProcess, "fork", () => {
    const child = Object.assign(new EventEmitter(), {pid: process.pid, connected: true, disconnect() { child.emit("exit"); }, async send({credentials}) {
      servers.push(await listen(service, credentials));
      child.emit("message", {url: servers.at(-1).url});
    }});
    children.push(child);
    return child;
  });
  t.mock.method(os, "setPriority", () => {});
  syncBuiltinESMExports();
  t.after(async () => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    await Promise.all(servers.map(server => server.close()));
    await service.close();
  });
  const {provider, packs, log, set, status} = await controllerWith(t), changed = t.mock.fn();
  const pack = Object.assign(new ModPack(), {id: 1, factorioVersion: f.game});
  for (const name of ["base", "quality"]) pack.mods.set(name, {name, version: f.game, enabled: true});
  pack.mods.set("recycler", {name: "recycler", version: f.game, enabled: false});
  packs.set(1, pack);
  await set("controller.default_mod_pack_id", 1);
  await t.waitFor(() => assert.ok(provider.catalog(1), JSON.stringify(provider.status(1))), {timeout: 5000});
  const publication = provider.catalog(1);
  provider.onCatalogChanged(changed);
  log.length = 0;
  for (const [restart, reason] of [[() => children.at(-1).emit("exit"), "The Asset Library isn't running. It ended unexpectedly."],
    [() => set("asset_library.game_directory", f.dir), "The Asset Library is starting."]]) {
    const known = children.length;
    await restart();
    await t.waitFor(() => assert.equal(provider.status(1).detail, reason));
    assert.deepEqual([provider.status(1).state, provider.status(1).available, (await status.getStatus()).reason], ["waiting", true, reason]);
    assert.equal(provider.catalog(1), publication);
    await t.waitFor(() => assert.deepEqual([children.length, provider.status(1).state], [known + 1, "resolved"]), {timeout: 10_000});
    assert.equal(provider.catalog(1), publication);
  }
  assert.equal(changed.mock.callCount(), 0);
  assert.deepEqual(log, [["warn", "The Asset Library stopped. It ended unexpectedly."], ["info", "The Asset Library can be reached again."]]);
});

test("a linked folder for Factorio versions works", async t => {
  const target = await realpath(await mkdtemp(join(tmpdir(), "library-games-"))), link = target + "-link";
  await symlink(target, link, "junction");
  t.after(() => Promise.all([link, target].map(path => rm(path, {recursive: true, force: true}))));
  const f = await controllerWith(t, {fields: {"asset_library.game_directory": link}});
  assert.equal((await f.ready()).downloads.storage.path, target);
});

test("a library that can't be started is tried again", async t => {
  const real = childProcess.fork, {warnings, logger} = recorder();
  let tries = 0;
  t.mock.method(childProcess, "fork", (...args) => {
    // The same reason again is no news.
    if (++tries <= 3) throw new Error("EAGAIN");
    if (tries > 4) return real(...args);
    // Without a process there is only an error, and no exit.
    const child = Object.assign(new EventEmitter(), {pid: undefined});
    setImmediate(() => child.emit("error", new Error("EMFILE")));
    return child;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const directory = await mkdtemp(join(tmpdir(), "library-test-"));
  const library = localLibrary({config: {get: key => ({"controller.database_directory": directory})[key]},
    logger, failures: failureLog(logger), onChange() {}, retryMs: 5});
  t.after(async () => {
    await library.stop();
    await rm(directory, {recursive: true, force: true, maxRetries: 8});
  });
  await t.waitFor(() => assert.ok(library.state.url), {interval: 50, timeout: 15_000});
  assert.deepEqual([tries, warnings.map(text => /EAGAIN|EMFILE/.exec(text)?.[0])], [5, ["EAGAIN", "EMFILE"]]);
});

test("another selection name works without restarting the controller", async t => {
  const f = await controllerWith(t);
  await f.ready();
  const pack = ModPack.fromJSON({id: 12, name: "Test", factorio_version: "2.1.25"});
  pack.mods.set("base", {name: "base", version: "2.1.25", enabled: true});
  f.packs.set(12, pack);
  await f.set("controller.default_mod_pack_id", 12);
  await f.set("asset_library.service_selection", "cluster-a");
  await t.waitFor(async () => {
    const {selected} = await f.ready();
    assert.deepEqual([selected.selection, selected.state], ["cluster-a", "waiting_for_client"]);
  }, {interval: 50, timeout: 15_000});
  assert.deepEqual(f.warnings, []);
});

test("the game folder can be a volume of its own", () => {
  const config = values => ({get: key => values[key]});
  const own = join(tmpdir(), "games");
  assert.equal(folders(config({"controller.database_directory": "database", "asset_library.game_directory": own})).clientRoot, own);
});

test("an account is tested, and the page learns that it works without ever seeing the token", async t => {
  const asked = [];
  let answer = 206;
  const site = createServer((request, response) => {
    // A refused account is asked about the base game as well.
    if (request.url.includes("/expansion/")) asked.push(new URL(request.url, "http://localhost"));
    response.writeHead(answer).end();
  }).listen(0, "127.0.0.1");
  await once(site, "listening");
  t.after(() => site.close());
  const f = await controllerWith(t, {service: {factorioUrl: "http://127.0.0.1:" + site.address().port}});
  await f.ready();
  const check = account => f.control.send(new AccountCheckRequest(account ? {account} : {}));
  const account = {username: "engineer", token: "private-token"};
  assert.match((await check()).error, /Enter the Factorio username/);
  assert.deepEqual(await check(account), {});
  assert.match(asked[0].pathname, /\/get-download\/2\.1\.25\/expansion\//);
  assert.deepEqual((({account, username, accountTestedAt}) => [account, username, accountTestedAt])((await f.ready()).downloads), [false, null, null], "Only the saved account counts");
  Object.assign(f.fields, {"controller.factorio_username": account.username, "controller.factorio_token": account.token});
  // Opening the page tests a saved account by itself, once.
  const settled = () => t.waitFor(async () => {
    const {downloads} = await f.ready();
    assert(!downloads.accountChecking && downloads.accountTestedAt);
    return downloads;
  }, {interval: 50, timeout: 10_000});
  const {downloads} = await f.ready();
  assert.deepEqual([downloads.account, downloads.username, downloads.accountError], [true, "engineer", null]);
  assert(!JSON.stringify(downloads).includes(account.token));
  await f.ready();
  assert.equal(asked.length, 1, "The working account was asked about again");
  answer = 403;
  f.fields["controller.factorio_token"] = "expired";
  assert.equal((await f.ready()).downloads.accountChecking, true);
  const refused = await settled();
  assert.deepEqual([refused.accountError, refused.accountRefused], ["Invalid username or token.", true]);
  await f.ready();
  assert.equal(asked.length, 2, "A refused account isn't tried again by itself");
  assert.match((await check()).error, /Invalid username or token/);
  // Being limited says nothing about the account.
  answer = 429;
  assert.match((await check()).error, /limiting requests/);
  const limited = await settled();
  assert.deepEqual([/limiting requests/.test(limited.accountError), limited.accountRefused], [true, false]);
  // A mistyped new account says nothing about the saved one.
  answer = 206;
  assert.deepEqual(await check(), {});
  answer = 403;
  assert.ok((await check({username: "typo", token: "typo"})).error);
  assert.equal((await settled()).accountError, null);
});

// Forbid adding anything to an empty folder, the way each system does it. It can still be deleted.
function lock(folder) {
  const windows = process.platform === "win32";
  const icacls = (...args) => childProcess.execFileSync(join(process.env.SystemRoot, "System32", "icacls.exe"), [folder, ...args], {stdio: "ignore"});
  if (windows) icacls("/deny", "*S-1-1-0:(WD,AD)");
  else chmodSync(folder, 0o555);
  return () => windows ? icacls("/remove:d", "*S-1-1-0") : chmodSync(folder, 0o755);
}

test("a folder for Factorio versions that can't be written is refused", {skip: process.getuid?.() === 0}, async t => {
  const f = await controllerWith(t), folder = join(f.directory, "read-only");
  const ask = path => f.control.send(new GameFolderRequest({path}));
  await f.ready();
  await mkdir(folder);
  const unlock = lock(folder);
  for (const path of [folder, join(folder, "games")]) {
    assert.deepEqual(await ask(path), {error: "The controller can't write to this folder."});
  }
  unlock();
  assert.deepEqual(await ask(folder), {});
  assert.deepEqual(await readdir(folder), [], "Checking left something behind");
});

test("the folder for Factorio versions stays where it is while a download runs", async t => {
  const held = [], asked = Promise.withResolvers();
  const site = createServer((request, response) => {
    held.push(response);
    asked.resolve();
  }).listen(0, "127.0.0.1");
  await once(site, "listening");
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  const f = await controllerWith(t, {service: {factorioUrl: "http://127.0.0.1:" + site.address().port},
    fields: {"controller.factorio_username": "engineer", "controller.factorio_token": "private-token"}});
  const {downloads} = await f.ready();
  if (downloads.blocked) return t.skip(downloads.blocked);
  const ask = () => f.control.send(new GameFolderRequest({path: join(f.directory, "games")}));
  assert.deepEqual(await ask(), {});
  assert.deepEqual(await f.control.send(new ClientDownloadRequest({version: "2.1.25"})), {});
  await asked.promise;
  assert.deepEqual(await ask(), {error: "Wait until the download has finished."});
  // Factorio.com fails, so the download ends.
  const failing = setInterval(() => { for (const response of held.splice(0)) response.writeHead(403).end(); }, 20);
  t.after(() => clearInterval(failing));
  await t.waitFor(async () => assert.deepEqual(await ask(), {}), {interval: 50, timeout: 15_000});
});

test("the folder for Factorio versions can be changed while the controller runs", async t => {
  const f = await controllerWith(t), folder = path => f.control.send(new GameFolderRequest({path}));
  const before = await f.ready();
  assert.equal(before.downloads.movable, true);
  const file = join(f.directory, "a-file"), next = join(f.directory, "volume", "games");
  await writeFile(file, "");
  assert.match((await folder("games")).error, /full path/);
  assert.match((await folder(file)).error, /isn't a folder/);
  assert.match((await folder(join(f.directory, "asset-library", "library", "objects"))).error, /Choose another folder/);
  assert.deepEqual(await folder(next), {});
  assert(!(await readdir(f.directory)).includes("volume"), "Checking created the folder");
  // Two changes in a row end with one library in the last folder.
  void f.set("asset_library.game_directory", join(f.directory, "first"));
  await f.set("asset_library.game_directory", next);
  await t.waitFor(async () => assert.equal((await f.ready()).downloads.storage.path, next), {interval: 50, timeout: 15_000});
  assert.equal(process._getActiveHandles().filter(({spawnfile, exitCode}) => spawnfile && exitCode === null).length, 1);
  assert.deepEqual(f.warnings, []);
  await f.set("asset_library.service_url", "http://127.0.0.1:9");
  assert.match((await folder(next)).error, /where the Asset Library runs/);
});
