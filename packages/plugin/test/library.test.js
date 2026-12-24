import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdtemp, readdir, rm, writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {Address, AsyncHook, Link, VirtualConnector, registerPluginMessages} from "@clusterio/lib";
import {openService} from "@solarcloud7/factorio-asset-service";
import setupController from "../controller/index.js";
import {folders} from "../controller/library.js";
import {AccountCheckRequest, GameFolderRequest, plugin} from "../index.js";
import {libraryStatusClient} from "../web/status.js";

registerPluginMessages([plugin]);

async function controllerWith(t, {fields: extra, service} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "library-test-"));
  const [a, b] = VirtualConnector.makePair(new Address(Address.control, 2), new Address(Address.controller, 0));
  const control = new Link(a), link = new Link(b);
  control.validateSent = link.validateSent = true;
  const fields = {"controller.database_directory": directory, "asset_library.run_library": true, ...extra};
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "shutdown"].map(key => [key, new AsyncHook()]));
  const warnings = [];
  const controller = {hooks, config: {get: key => fields[key]}, modPacks: new Map(),
    factorioVersions: {get: async () => [{version: "2.1.26", stable: false}, {version: "2.1.25", stable: true}]},
    handle: (type, handler) => link.handle(type, handler)};
  const stop = () => hooks.shutdown.invoke();
  t.after(async () => {
    await stop();
    await rm(directory, {recursive: true, force: true, maxRetries: 8});
  });
  await setupController({controller, plugin, logger: {warn: text => warnings.push(text)}}, {service});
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
  return {control, directory, fields, warnings, status, ready, stop, set};
}

test("the plugin runs the library beside the controller without an address or token", async t => {
  const f = await controllerWith(t);
  assert.equal((await f.status.getStatus()).reason, "The Asset Library is starting.");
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
  // Only a lock from its own earlier run is replaced. Any other program keeps the folder.
  await f.stop();
  const lock = join(f.directory, "asset-library", "library", "writer.lock");
  await writeFile(lock, JSON.stringify({host: "elsewhere", pid: 1, id: "x"}));
  const directory = join(f.directory, "asset-library", "library");
  await assert.rejects(openService({directory, program: "embedded.js"}), /already in use/);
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
