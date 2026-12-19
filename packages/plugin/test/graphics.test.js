import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash, randomUUID} from "node:crypto";
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {setTimeout as sleep} from "node:timers/promises";
import {Address, Link, VirtualConnector, registerPluginMessages} from "@clusterio/lib";
import {openCatalog} from "@solarcloud7/graphics-catalog";
import {PNG} from "pngjs";
import {GraphicsTransfer, GraphicsCommand, plugin, chunkSize} from "../index.js";
import {resolveRoots, describePack} from "../pack.js";
import {hostSession} from "../host.js";
import {createQueue} from "../queue.js";
import {transfer} from "../transfer.js";
import {setupController} from "../controller.js";
import {buildFixture} from "../../../test/fixtures/open-chat-relay.mjs";

registerPluginMessages([plugin]);
const game = "2.1.25";
const sha1 = b => createHash("sha1").update(b).digest("hex");
const fromController = new Address(Address.controller, 0);
async function environment(t) {
  const dir = await mkdtemp(join(tmpdir(), "graphics-plugin-"));
  const base = join(dir, "base");
  await mkdir(base);
  await writeFile(join(base, "info.json"), JSON.stringify({name: "base", version: game}));
  const png = new PNG({width: 64, height: 64});
  png.data.fill(255);
  await writeFile(join(base, "test.png"), PNG.sync.write(png));
  const inputs = {
    defines: {prototypes: {item: {item: 0}, "space-location": {planet: 0}}},
    prototypes: {item: {sample: {icon: "__base__/test.png"}, twin: {icon: "__base__/test.png"}},
      planet: {sample: {icon: "__base__/test.png"}}, padding: "x".repeat(chunkSize)},
  };
  const assets = {};
  for (const [key, value] of Object.entries(inputs)) {
    const bytes = JSON.stringify(value);
    assets[key] = key + "." + sha1(bytes) + ".json";
    await writeFile(join(dir, assets[key]), bytes);
  }
  const pack = {id: 7, factorioVersion: game, exportManifest: {assets},
    mods: new Map([["base", {name: "base", version: game, enabled: true}]])};
  const session = hostSession({get: () => dir});
  const [c, h] = VirtualConnector.makePair(fromController, new Address(Address.host, 4));
  const host = new Link(h), controller = new Link(c);
  host.validateSent = controller.validateSent = true;
  host.handle(GraphicsTransfer, session.handle);
  t.after(async () => {
    await session.close();
    await rm(dir, {recursive: true, force: true});
  });
  const send = request => controller.sendTo({hostId: 4}, request);
  return {dir, pack, session, params: {directory: join(dir, "7"), staticDir: dir,
    spec: describePack(pack), current: () => true, send}};
}

async function waitFor(predicate) {
  for (let i = 0; i < 500; i++) {
    if (predicate()) return;
    await sleep(20);
  }
  assert.fail("Queue did not settle");
}

test("Clusterio transport builds a catalog, validates inputs and preserves the previous index", async t => {
  const {params, dir, pack} = await environment(t);
  const writes = [];
  await transfer({...params, send: req => {
    if (req.action === "write") writes.push(req.offset);
    return params.send(req);
  }});
  assert.deepEqual(writes, [0, 0, chunkSize]);
  const reader = await openCatalog(params.directory, params.spec);
  assert.equal(reader.getIcon("item", "sample").width, 64);
  const index = join(params.directory, "catalog.json");
  const before = await readFile(index);
  await writeFile(join(dir, pack.exportManifest.assets.prototypes), "{}");
  await assert.rejects(transfer(params), /checksum mismatch/);
  assert.deepEqual(await readFile(index), before);
});

test("headless, untrusted, wrong version and unpinned mod requests fail closed", async t => {
  const {session, params, dir} = await environment(t);
  const req = new GraphicsTransfer({action: "begin", job: randomUUID(), data: "{}"});
  await assert.rejects(session.handle(req, new Address(Address.host, 1)), /Controller required/);
  await assert.rejects(hostSession({get: () => null}).handle(req, fromController), /Headless/);
  await assert.rejects(resolveRoots({...params.spec, game: "2.1.26"}, dir, dir), /version mismatch/);
  const mod = {name: "demo", version: "1.0.0"};
  const spec = {...params.spec, mods: [...params.spec.mods, mod]};
  await assert.rejects(resolveRoots(spec, dir, dir), /pinned checksum/);
  await writeFile(join(dir, "demo_1.0.0.zip"), "archive");
  mod.sha1 = sha1("other");
  await assert.rejects(resolveRoots(spec, dir, dir), /checksum/);
  mod.sha1 = sha1("archive");
  assert.equal((await resolveRoots(spec, dir, dir)).demo, join(dir, "demo_1.0.0.zip"));
});

test("invalid or interrupted transfers never publish a partial result", async t => {
  const {params} = await environment(t);
  let current = true;
  await assert.rejects(transfer({...params, current: () => current, send: async req => {
    const result = await params.send(req);
    if (req.action === "read") current = false;
    return result;
  }}), /superseded/);
  await assert.rejects(transfer({...params, send: async req => {
    const result = await params.send(req);
    if (req.file.endsWith(".png")) result.data = "AA==";
    if (req.action === "read" && req.offset) throw new Error("Disconnected");
    return result;
  }}), /Disconnected/);
  await assert.rejects(readFile(join(params.directory, "catalog.json")), /ENOENT/);
});

test("coalesces identical jobs, drops stale completions and preserves service on a failed rebuild", async t => {
  const {pack, dir} = await environment(t);
  const jobs = [], events = [];
  const queue = createQueue({getPack: () => pack, hostId: () => 4, connected: () => true,
    onPublish: snapshot => events.push(snapshot),
    root: dir, warn() {}, build: job => new Promise((resolve, reject) => jobs.push({...job, resolve, reject}))});
  t.after(queue.stop);
  queue.enqueue(7);
  queue.enqueue(7);
  await waitFor(() => jobs.length === 1);
  queue.enqueue(7, true);
  pack.exportManifest.assets.defines = "defines." + sha1("next") + ".json";
  queue.enqueue(7);
  assert.equal(jobs[0].current(), false);
  jobs[0].publish("old");
  assert.equal(events.length, 0);
  jobs[0].resolve();
  await waitFor(() => jobs.length === 2);
  jobs[1].publish("new");
  assert.deepEqual(events, [queue.catalog(7)]);
  jobs[1].resolve();
  await waitFor(() => queue.status(7).state === "ready");
  queue.enqueue(7, true);
  await waitFor(() => jobs.length === 3);
  jobs[2].reject(new Error("host unavailable"));
  await waitFor(() => queue.status(7).state === "failed");
  assert.equal(queue.status(7).available, true);
  pack.isDeleted = true;
  assert.equal(queue.enqueue(7).available, false);
  assert.equal(queue.catalog(7), undefined);
  assert.equal(events.length, 1);
});

test("a rebuild requested at publication runs after the previous host cleanup", async t => {
  const {pack, dir} = await environment(t);
  const events = [];
  let cleaning = false;
  const queue = createQueue({
    getPack: () => pack, hostId: () => 4, connected: () => true, root: dir,
    warn: assert.fail,
    onPublish(snapshot) {
      events.push(snapshot.fingerprint);
      if (events.length === 1) queue.enqueue(7, true);
    },
    async build({publish}) {
      assert.equal(cleaning, false);
      cleaning = true;
      publish(events.length ? "second" : "first");
      await Promise.resolve();
      cleaning = false;
    },
  });
  t.after(queue.stop);
  queue.enqueue(7);
  await waitFor(() => events.length === 2);
  assert.deepEqual(events, ["first", "second"]);
  assert.equal(queue.status(7).state, "ready");
});

function startController(t, {pack, dir, params}) {
  const listeners = {};
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "hostConnectionEvent",
    "shutdown"].map(k => [k, {attach: (_, fn) => { listeners[k] = fn; }}]));
  let handle;
  const connections = new Map();
  const controller = {hooks, modPacks: new Map([[7, pack]]), wsServer: {hostConnections: connections},
    config: {get: field => field === "graphics.host_id" ? 4 : dir},
    handle: (cls, fn) => { assert.equal(cls, GraphicsCommand); handle = fn; },
    sendTo: (_, req) => params.send(req)};
  const warnings = [];
  const queue = setupController({controller, plugin, logger: {warn: msg => warnings.push(msg)}}, dir);
  t.after(listeners.shutdown);
  return {queue, controller, listeners, handle, connections, warnings};
}

test("startup defers offline hosts, resumes on connect and reuses a verified revision", async t => {
  const env = await environment(t);
  const {pack, dir, params} = env;
  const {queue, controller, listeners, handle, connections} = startController(t, env);
  await waitFor(() => queue.status(7).state === "waiting");
  connections.set(4, {});
  await listeners.hostConnectionEvent({id: 4}, "connect");
  await waitFor(() => queue.status(7).state === "ready");
  assert.equal((await handle(new GraphicsCommand("status", 7))).available, true);
  const snapshot = queue.catalog(7);
  assert.equal((await openCatalog(snapshot.directory, snapshot)).getIcon("item", "sample").width, 64);
  const saved = pack.factorioVersion;
  pack.factorioVersion = "2.1.99";
  assert.equal(queue.catalog(7), undefined);
  pack.factorioVersion = saved;
  connections.clear();
  await handle(new GraphicsCommand("rebuild", 7));
  await waitFor(() => queue.status(7).state === "waiting");
  assert.equal(queue.status(7).available, true);
  let builds = 0;
  controller.sendTo = (_, req) => {
    if (req.action === "build") builds++;
    return params.send(req);
  };
  connections.set(4, {});
  await listeners.hostConnectionEvent({id: 4}, "resume");
  await waitFor(() => queue.status(7).state === "ready");
  assert.equal(builds, 1);
  await listeners.shutdown();
  assert.equal(queue.catalog(7), undefined);
  const restarted = startController(t, env).queue;
  const events = [];
  restarted.onCatalogPublished(s => events.push(s));
  await waitFor(() => restarted.status(7).state === "ready");
  assert.deepEqual(events, [snapshot]);
  assert.deepEqual(restarted.catalog(7), snapshot);
});

async function readyProvider(t) {
  const env = await environment(t);
  const provider = startController(t, env);
  const {queue, listeners, connections, handle} = provider;
  const events = [];
  const unsubscribe = queue.onCatalogPublished(s => events.push(s));
  assert.equal(queue.catalog(7), undefined);
  connections.set(4, {});
  await listeners.hostConnectionEvent({id: 4}, "connect");
  await waitFor(() => queue.status(7).state === "ready");
  assert.deepEqual(events, [queue.catalog(7)]);
  async function rebuild(expected = "ready") {
    await handle(new GraphicsCommand("rebuild", 7));
    await waitFor(() => queue.status(7).state === expected);
  }
  return {...env, ...provider, events, unsubscribe, rebuild};
}

test("validated publication pins concrete inventory and raw pixels through same-revision rebuilds", async t => {
  const {dir, queue, events, unsubscribe, warnings, rebuild} = await readyProvider(t);
  const first = queue.catalog(7);
  assert.ok(Object.isFrozen(first));
  assert.equal(first.fingerprint, createHash("sha256")
    .update(await readFile(join(first.directory, "catalog.json"))).digest("hex"));
  assert.equal(queue.catalog(8), undefined);
  for (const change of [{packId: 8}, {revision: "other"}, {directory: dir}, {fingerprint: "wrong"}]) {
    await assert.rejects(queue.openReader({...first, ...change}), /Stale/);
  }
  const reader = await queue.openReader({...first});
  assert.deepEqual([...reader.listIcons("space-location")], [{type: "planet", name: "sample"}]);
  assert.deepEqual(reader.getIcon("planet", "sample"), reader.getIcon("space-location", "sample"));
  const inventory = reader.listIcons("item");
  assert.equal(inventory.next().value.name, "sample");
  const stopBad = queue.onCatalogPublished(() => { throw new Error("listener failure"); });
  const stopRejected = queue.onCatalogPublished(async () => { throw new Error("async failure"); });
  const observed = [];
  queue.onCatalogPublished(snapshot => observed.push([snapshot, queue.catalog(7), queue.status(7).state]));
  await rebuild();
  assert.equal(queue.catalog(7).fingerprint, first.fingerprint);
  assert.equal(reader.getPixels("item", "sample").data[0], 255);
  assert.deepEqual(observed, [[first, first, "ready"]]);
  assert.equal(warnings.length, 2);
  stopBad();
  stopRejected();
  unsubscribe();

  const png = new PNG({width: 64, height: 64});
  png.data.fill(Buffer.from([100, 20, 30, 180]));
  await writeFile(join(dir, "base", "test.png"), PNG.sync.write(png));
  await rebuild();
  const second = queue.catalog(7);
  assert.equal(second.revision, first.revision);
  assert.notEqual(second.fingerprint, first.fingerprint);
  assert.equal(events.length, 2);
  assert.deepEqual(observed[1], [second, second, "ready"]);
  await assert.rejects(queue.openReader(first), /Stale/);
  assert.equal(reader.getIcon("item", "sample"), undefined);
  assert.equal(reader.getPixels("item", "sample"), undefined);
  assert.equal(reader.getSignalIcon({name: "sample"}), undefined);
  assert.equal(inventory.next().done, true);
  const replacement = await queue.openReader(second);
  assert.deepEqual(replacement.getPixels("item", "sample").data, png.data);
});

test("bad transfer retains verified pixels, corrupted publication revokes readers and recovery revalidates", async t => {
  const {controller, queue, events, rebuild} = await readyProvider(t);
  const first = queue.catalog(7);
  const reader = await queue.openReader(first);
  const send = controller.sendTo;
  controller.sendTo = async (address, req) => {
    const result = await send(address, req);
    if (req.file.endsWith(".png")) {
      const bytes = Buffer.from(result.data, "base64");
      bytes[0] ^= 1;
      result.data = bytes.toString("base64");
    }
    return result;
  };
  await rebuild("failed");
  assert.match(queue.status(7).detail, /digest/);
  assert.equal(queue.catalog(7), first);
  assert.equal(reader.getIcon("item", "sample").width, 64);
  assert.deepEqual(events, [first]);
  controller.sendTo = send;
  const index = JSON.parse(await readFile(join(first.directory, "catalog.json")));
  await rm(join(first.directory, index.sheets[0].sha256 + ".png"));
  await assert.rejects(queue.openReader(first), /ENOENT/);
  assert.equal(queue.catalog(7), undefined);
  assert.equal(queue.status(7).available, false);
  assert.deepEqual([...reader.listIcons("item")], []);
  await rebuild();
  assert.deepEqual(events, [first, first]);
  assert.equal(reader.getPixels("item", "sample"), undefined);
  assert.equal((await queue.openReader(queue.catalog(7))).getIcon("item", "sample").width, 64);
});

test("revision change rejects an in-flight open, disabling and removing packs revoke access", async t => {
  const {pack, controller, queue, events, listeners} = await readyProvider(t);
  const first = queue.catalog(7);
  const opening = queue.openReader(first);
  await Promise.resolve(); // Let the queued worker start before superseding its snapshot.
  pack.mods.set("inactive", {name: "inactive", enabled: false});
  pack.mods.get("base").sha1 = sha1("updated pack");
  await listeners.modPacksUpdated([pack]);
  await assert.rejects(opening, /Stale|mismatch/);
  assert.equal(queue.catalog(7), undefined);
  await waitFor(() => events.length === 2);
  const next = queue.catalog(7);
  assert.notEqual(next.revision, first.revision);
  const reader = await queue.openReader(next);
  const config = controller.config.get;
  controller.config.get = () => null;
  await listeners.controllerConfigFieldChanged("graphics.host_id");
  assert.equal(queue.catalog(7), undefined);
  assert.equal(queue.status(7).available, false);
  assert.equal(reader.getIcon("planet", "sample"), undefined);
  controller.config.get = config;
  await listeners.controllerConfigFieldChanged("graphics.host_id");
  await waitFor(() => events.length === 3);
  const restored = await queue.openReader(queue.catalog(7));
  controller.modPacks.delete(7);
  await listeners.modPacksUpdated([pack]);
  assert.equal(queue.catalog(7), undefined);
  assert.equal(queue.status(7).available, false);
  assert.equal(restored.getIcon("item", "sample"), undefined);
  await assert.rejects(queue.openReader(next), /Stale/);
  assert.equal(events.length, 3);
});

test("controller shares a worker-decoded multi-sheet reader and keeps only the last pack warm", async t => {
  const env = await environment(t);
  const other = {...env.pack, id: 8};
  for (const pack of [env.pack, other]) {
    const directory = join(env.dir, "graphics", String(pack.id));
    await mkdir(directory, {recursive: true});
    const {sheets} = await buildFixture(directory, {...describePack(pack), seed: pack.id});
    assert.ok(sheets.length > 1);
  }
  const {queue, controller, listeners} = startController(t, env);
  controller.modPacks.set(8, other);
  await listeners.modPacksUpdated([other]);
  await waitFor(() => queue.catalog(7) && queue.catalog(8));
  const first = queue.catalog(7);
  const offline = await openCatalog(first.directory, first);
  // A worker has a separate module cache. Fail a synchronous controller decode without timing the CI host.
  t.mock.method(PNG.sync, "read", () => assert.fail("PNG decoded on the controller"));
  const [a, b] = await Promise.all([queue.openReader(first), queue.openReader({...first})]);
  assert.equal(a, b);
  assert.ok(Object.isFrozen(a));
  assert.equal(await queue.openReader(first), a);
  for (const category of ["item", "technology", "space-location", "achievement", "quality"]) {
    assert.deepEqual([...a.listIcons(category)], [...offline.listIcons(category)]);
    for (const {type, name} of offline.listIcons(category)) {
      assert.deepEqual(a.getIcon(type, name), offline.getIcon(type, name));
      const pixels = a.getPixels(type, name);
      assert.ok(Buffer.isBuffer(pixels.data));
      assert.deepEqual(pixels, offline.getPixels(type, name));
      pixels.data.fill(0);
      assert.deepEqual(b.getPixels(type, name), offline.getPixels(type, name));
    }
  }
  const second = await queue.openReader(queue.catalog(8));
  assert.equal(second.getPixels("item", "iron-plate").data[0], 8);
  assert.equal(a.getPixels("item", "iron-plate").data[0], 7);
  assert.notEqual(await queue.openReader(first), a);
  await listeners.shutdown();
  assert.equal(a.getIcon("planet", "nauvis"), undefined);
  assert.equal(second.getIcon("planet", "nauvis"), undefined);
});

test("warm opens revalidate same-length sheet replacements and reject a changed index", async t => {
  const {queue, rebuild} = await readyProvider(t);
  const snapshot = queue.catalog(7);
  const reader = await queue.openReader(snapshot);
  const file = join(snapshot.directory, "catalog.json");
  const index = JSON.parse(await readFile(file));
  const path = join(snapshot.directory, index.sheets[0].sha256 + ".png");
  const bytes = await readFile(path);
  bytes[bytes.length - 1] ^= 1;
  await writeFile(path + ".new", bytes);
  await rename(path + ".new", path);
  const results = await Promise.allSettled([queue.openReader(snapshot), queue.openReader(snapshot)]);
  for (const result of results) {
    assert.equal(result.status, "rejected");
    assert.match(result.reason.message, /digest/);
  }
  assert.equal(queue.catalog(7), undefined);
  assert.equal(reader.getIcon("item", "sample"), undefined);
  await rebuild();
  const restored = await queue.openReader(queue.catalog(7));
  await writeFile(file, JSON.stringify(index) + "\n");
  await assert.rejects(queue.openReader(queue.catalog(7)), /fingerprint/);
  assert.equal(restored.getPixels("item", "sample"), undefined);
  assert.equal(queue.catalog(7), undefined);
});
