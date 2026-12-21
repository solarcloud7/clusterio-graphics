import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash, randomUUID} from "node:crypto";
import {mkdir, mkdtemp, readFile, rename, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {setTimeout as sleep} from "node:timers/promises";
import {Address, Link, ModPack, VirtualConnector, registerPluginMessages} from "@clusterio/lib";
import {AssetLibrary, pixelDigestV1} from "@solarcloud7/clusterio-asset-library";
import {openCatalog} from "../../asset-library/catalog.js";
import {buildCatalog} from "../../asset-library/exporter.js";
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
  const hooks = {};
  for (const key of ["controllerConfigFieldChanged", "modPacksUpdated", "hostConnectionEvent", "shutdown"]) {
    const handlers = new Map();
    hooks[key] = {
      attach(name, handler) {
        assert.ok(!handlers.has(name));
        handlers.set(name, handler);
      },
      detach(name) { handlers.delete(name); },
    };
    listeners[key] = async (...args) => {
      for (const handler of [...handlers.values()]) await handler(...args);
    };
  }
  let handle;
  const connections = new Map();
  const fields = {"graphics.host_id": 4, "controller.database_directory": dir, "graphics.pack_overrides": {}};
  const controller = {hooks, modPacks: new Map([[7, pack]]), wsServer: {hostConnections: connections},
    config: {get: field => fields[field]},
    handle: (cls, fn) => { assert.equal(cls, GraphicsCommand); handle = fn; },
    sendTo: (_, req) => params.send(req)};
  const warnings = [];
  const queue = setupController({controller, plugin, logger: {warn: msg => warnings.push(msg)}}, dir);
  t.after(listeners.shutdown);
  return {queue, controller, listeners, handle, connections, warnings, fields};
}

async function publicPack(t, controller, queue) {
  const connection = await AssetLibrary.connect({
    controller,
    plugins: {checkEnabled: name => name === plugin.name, waitFor: async () => queue},
  });
  t.after(connection.close);
  return connection.forPack(7);
}

test("public pack follows the real provider through publication, replacement, revocation and restoration", async t => {
  const env = await environment(t);
  const {controller, queue, listeners, connections, handle} = startController(t, env);
  await waitFor(() => queue.status(7).state === "waiting");
  const pack = await publicPack(t, controller, queue);
  const query = {category: "item", name: "sample"};
  const pending = await pack.snapshot();
  assert.equal(await pending.getIcon(query), undefined);
  const changes = [];
  const observed = [];
  const unsubscribe = pack.onChange(() => {
    changes.push(queue.catalog(7)?.fingerprint);
    observed.push(pack.snapshot().catch(error => error));
  });
  connections.set(4, {});
  await listeners.hostConnectionEvent({id: 4}, "connect");
  await waitFor(() => queue.status(7).state === "ready");
  const first = queue.catalog(7);
  assert.deepEqual(changes, [first.fingerprint]);
  assert.throws(pending.assertCurrent, /Stale/);
  const initial = await observed[0];
  initial.assertCurrent();
  const image = await initial.getIcon(query);
  assert.equal(image.source, "enhanced");
  assert.equal((await image.toRGBA())[0], 255);

  async function rebuild() {
    await handle(new GraphicsCommand("rebuild", 7));
    await waitFor(() => queue.status(7).state === "ready");
  }
  await rebuild();
  initial.assertCurrent();
  assert.deepEqual(changes, [first.fingerprint], "identical bytes do not change the snapshot");

  const next = new PNG({width: 64, height: 64});
  next.data.fill(Buffer.from([77, 88, 99, 255]));
  await writeFile(join(env.dir, "base", "test.png"), PNG.sync.write(next));
  await rebuild();
  const second = queue.catalog(7);
  assert.equal(second.revision, first.revision);
  assert.notEqual(second.fingerprint, first.fingerprint);
  assert.deepEqual(changes, [first.fingerprint, second.fingerprint]);
  await assert.rejects(initial.getIcon(query), /Stale/);
  const replacement = await observed[1];
  replacement.assertCurrent();
  assert.notEqual(replacement.identity, initial.identity);
  assert.deepEqual(await (await replacement.getIcon(query)).toRGBA(), next.data);

  const index = JSON.parse(await readFile(join(second.directory, "catalog.json")));
  await rm(join(second.directory, index.sheets[0].sha256 + ".png"));
  await assert.rejects(pack.getIcon(query), /ENOENT|Stale/);
  assert.deepEqual(changes, [first.fingerprint, second.fingerprint, undefined]);
  assert.equal(queue.status(7).available, false);
  await assert.rejects(replacement.getIcon(query), /Stale/);
  const unavailable = await observed[2];
  unavailable.assertCurrent();
  assert.equal(await unavailable.getIcon(query), undefined);

  await rebuild();
  assert.deepEqual(changes, [first.fingerprint, second.fingerprint, undefined, second.fingerprint]);
  const restored = await observed[3];
  restored.assertCurrent();
  assert.equal((await pack.snapshot()).identity, restored.identity);
  assert.notEqual(restored.identity, replacement.identity);
  assert.throws(replacement.assertCurrent, /Stale/);
  assert.throws(unavailable.assertCurrent, /Stale/);
  assert.deepEqual(await (await pack.getIcon(query)).toRGBA(), next.data);
  unsubscribe();
  controller.modPacks.delete(7);
  await listeners.modPacksUpdated([env.pack]);
  assert.equal(changes.length, 4);
  assert.throws(restored.assertCurrent, /Stale/);
});

async function legacyEnvironment(t) {
  const env = await environment(t);
  await buildFixture(env.dir);
  const archive = await readFile(join(env.dir, "sample_1.0.0.zip"));
  const prototypes = JSON.stringify({item: {sample: {icon: "__sample__/plate.png"}}});
  const assets = {...env.pack.exportManifest.assets, prototypes: "prototypes." + sha1(prototypes) + ".json"};
  await writeFile(join(env.dir, assets.prototypes), prototypes);
  const exportedAt = "2026-10-01T12:00:00.000Z";
  const pack = ModPack.fromJSON({
    id: 7, factorio_version: "2.0", mods: [{name: "sample", version: "1.0.0", enabled: true}],
    export_manifest: {assets, exportedAt},
  });
  const pin = {factorioVersion: "2.0", game, ...assets, exportedAt, builtins: ["base"],
    mods: {sample: {version: "1.0.0", sha1: sha1(archive)}}};
  return {...env, pack, pin};
}

test("legacy input pins bind one export and cannot replace concrete versions or existing checksums", async t => {
  const {pack, pin} = await legacyEnvironment(t);
  const describe = value => describePack(pack, {7: value});
  const original = structuredClone(pack.toJSON());
  const originalPin = structuredClone(pin);
  assert.equal(pack.mods.get("base").version, "2.0.0");
  assert.throws(() => describePack(pack), /full Factorio/);
  assert.throws(() => describePack(pack, {8: pin}), /full Factorio/);
  const resolved = describe(pin);
  assert.equal(resolved.game, game);
  assert.deepEqual(resolved.mods, [{name: "base", version: game, sha1: undefined},
    {name: "sample", ...pin.mods.sample}]);
  assert.deepEqual(structuredClone(pack.toJSON()), original);
  assert.deepEqual(pin, originalPin);
  for (const change of [
    {factorioVersion: "2.1"}, {game: "2.1"}, {game: [game]}, {defines: "stale"},
    {prototypes: "stale"}, {exportedAt: "stale"}, {builtins: ["base", "base"]},
    {builtins: ["quality"]}, {builtins: ["base", "quality"]}, {mods: {}},
    {mods: {other: pin.mods.sample}}, {mods: {sample: {...pin.mods.sample, version: "1.0.1"}}},
    {mods: {sample: {...pin.mods.sample, sha1: "wrong"}}}, {extra: true},
  ]) assert.throws(() => describe({...pin, ...change}), /override|pin/);
  assert.notEqual(describe({...pin, game: "2.1.26"}).revision, resolved.revision);
  const newExport = "2026-10-02T12:00:00.000Z";
  pack.exportManifest.exportedAt = newExport;
  assert.throws(() => describe(pin), /export/);
  assert.notEqual(describe({...pin, exportedAt: newExport}).revision, resolved.revision);
  pack.exportManifest.exportedAt = pin.exportedAt;
  pack.mods.get("sample").sha1 = pin.mods.sample.sha1;
  assert.equal(describe(pin).revision, resolved.revision);
  pack.mods.get("sample").sha1 = sha1("conflict");
  assert.throws(() => describe(pin), /conflicting/);
  delete pack.mods.get("sample").sha1;
  pack.mods.get("base").version = "2.0.1";
  assert.throws(() => describe(pin), /built-in/);
  pack.factorioVersion = "2.0.1";
  assert.throws(() => describe({...pin, factorioVersion: "2.0.1"}), /partial/);
});

test("only a verified implicit 2.1 recycler can supplement a 2.0 pack with no recycler record", async t => {
  const {pack, pin, dir, params} = await legacyEnvironment(t);
  assert.equal(pack.mods.has("recycler"), false);
  const prototypes = JSON.stringify({item: {recycled: {icon: "__recycler__/test.png"}}});
  pin.prototypes = pack.exportManifest.assets.prototypes = "prototypes." + sha1(prototypes) + ".json";
  await writeFile(join(dir, pin.prototypes), prototypes);
  const ordinary = describePack(pack, {7: pin});
  assert.equal(ordinary.mods.some(m => m.name === "recycler"), false);
  const verified = {...pin, builtins: ["recycler", "base"]};
  const describe = override => describePack(pack, {7: override});
  const spec = describe(verified);
  assert.notEqual(spec.revision, ordinary.revision);
  assert.equal(spec.mods.find(m => m.name === "recycler").version, game);
  assert.equal(pack.mods.has("recycler"), false);
  assert.throws(() => describe({...verified, game: "2.2.0"}), /override/);
  assert.throws(() => describe({...verified, builtins: ["base", "recycler", "recycler"]}), /override/);
  for (const name of ["quality", "other"]) {
    assert.throws(() => describe({...verified, builtins: ["base", name]}), /override/);
  }
  pack.mods.set("recycler", {name: "recycler", enabled: false, version: "2.0.0"});
  assert.throws(() => describe(verified), /override/);
  pack.mods.delete("recycler");
  await assert.rejects(resolveRoots(spec, dir, dir), /ENOENT/);
  await mkdir(join(dir, "recycler"));
  const info = join(dir, "recycler", "info.json");
  await writeFile(info, JSON.stringify({name: "recycler", version: "2.1.24"}));
  await assert.rejects(resolveRoots(spec, dir, dir), /version mismatch/);
  await writeFile(info, JSON.stringify({name: "recycler", version: game}));
  await writeFile(join(dir, "recycler", "test.png"), await readFile(join(dir, "base", "test.png")));
  await transfer({...params, spec});
  const reader = await openCatalog(params.directory, spec);
  assert.equal(reader.getIcon("item", "recycled").width, 64);
});

test("verified legacy ZIPs cross the host link and config changes revoke cached readers and jobs", async t => {
  const env = await legacyEnvironment(t);
  const {pin, pack} = env;
  const {queue, controller, listeners, connections, fields} = startController(t, env);
  connections.set(4, {});
  const events = [];
  queue.onCatalogPublished(snapshot => events.push(snapshot));
  const set = async value => {
    fields["graphics.pack_overrides"] = value ? {7: value} : {};
    await listeners.controllerConfigFieldChanged("graphics.pack_overrides");
  };
  assert.equal(queue.status(7).state, "unavailable");
  await set(pin);
  await waitFor(() => queue.status(7).state === "ready");
  const first = queue.catalog(7);
  const reader = await queue.openReader(first);
  assert.equal(reader.getPixels("item", "sample").data[0], 40);
  assert.equal(pack.factorioVersion, "2.0");
  assert.equal(pack.mods.get("sample").sha1, undefined);
  await set({...pin, mods: {sample: {...pin.mods.sample, sha1: sha1("wrong archive")}}});
  assert.equal(reader.getIcon("item", "sample"), undefined);
  assert.notEqual(queue.status(7).revision, first.revision);
  await waitFor(() => queue.status(7).state === "failed");
  assert.match(queue.status(7).detail, /checksum mismatch/);
  await set({...pin, game: "2.1.26"});
  await waitFor(() => queue.status(7).state === "failed");
  assert.match(queue.status(7).detail, /version mismatch/);
  assert.equal(queue.catalog(7), undefined);
  await set(pin);
  await waitFor(() => queue.status(7).state === "ready");
  const restored = await queue.openReader(queue.catalog(7));
  await set(undefined);
  assert.equal(queue.status(7).state, "unavailable");
  assert.equal(restored.getIcon("item", "sample"), undefined);

  const send = controller.sendTo;
  let released = false;
  controller.sendTo = async (address, request) => {
    const response = await send(address, request);
    if (request.action === "read") await set(undefined);
    if (request.action === "release") released = true;
    return response;
  };
  pack.exportManifest.exportedAt = "2026-10-03T12:00:00.000Z";
  await set({...pin, exportedAt: pack.exportManifest.exportedAt});
  await waitFor(() => released);
  assert.equal(queue.catalog(7), undefined);
  assert.deepEqual(events, [first, first]);
});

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

test("412 aliases use one crop per tile and constant pack checks through both provider and public batches", async t => {
  const env = await environment(t);
  const spec = describePack(env.pack);
  const directory = join(env.dir, "graphics", String(env.pack.id));
  const image = await readFile(join(env.dir, "base", "test.png"));
  const aliases = Object.fromEntries(Array.from({length: 412}, (_, i) => ["alias-" + i, {icon: "shared"}]));
  await buildCatalog({...spec, directory, readTexture: async () => image,
    defines: {prototypes: {item: {item: 0, tool: 0}}},
    prototypes: {item: {...aliases, gear: {icon: "shared"}}, tool: {gear: {icon: "shared"}}}});
  const {queue, controller} = startController(t, env);
  await waitFor(() => queue.status(7).state === "ready");
  const offline = await openCatalog(directory, spec);
  const expected = pixelDigestV1(offline.getPixels("item", "gear"));
  const crops = t.mock.method(PNG, "bitblt");
  const encoded = t.mock.method(PNG.sync, "write");
  const rows = offline.inventoryV1(["item"]);
  assert.equal(rows.length, 412);
  assert.ok(rows.every(row => row.digest === expected && row.name.startsWith("alias-")));
  assert.deepEqual(offline.inventoryV1(["unknown", "item", "item"]), rows);
  assert.equal(crops.mock.callCount(), 1);

  const reader = await queue.openReader(queue.catalog(7));
  const checks = t.mock.method(controller.modPacks, "get");
  const result = reader.inventoryV1(["item", "quality", "space-location"]);
  assert.equal(checks.mock.callCount(), 2);
  assert.deepEqual(result, rows);
  result[0].digest = "edited";
  assert.deepEqual(reader.inventoryV1(["item"]), rows);
  assert.equal(checks.mock.callCount(), 4);
  assert.equal(crops.mock.callCount(), 1, "worker prepares digests without controller crops");
  assert.equal(encoded.mock.callCount(), 0);
  const pack = await publicPack(t, controller, queue);
  const snapshot = await pack.snapshot();
  checks.mock.resetCalls();
  const batch = await snapshot.getInventory(["item", "quality", "item"]);
  const batchChecks = checks.mock.callCount();
  assert.deepEqual(batch, rows.map(row => ({...row, source: "enhanced"})));
  checks.mock.resetCalls();
  assert.deepEqual(await snapshot.getInventory(["quality"]), []);
  assert.equal(checks.mock.callCount(), batchChecks);
  assert.ok(batchChecks > 0 && batchChecks <= 8, "snapshot and provider guard each batch, never each alias");
  assert.equal(crops.mock.callCount(), 1);
  assert.equal(encoded.mock.callCount(), 0);
  assert.equal(await snapshot.getIcon({category: "item", name: "gear"}), undefined);
  assert.equal((await snapshot.listIcons("item")).length, 414);

  assert.equal(reader.getCategoryIcon("item", "gear"), undefined);
  assert.ok(reader.getIcon("item", "gear"));
  assert.ok(reader.getIcon("tool", "gear"));

  const categories = ["item"];
  Object.defineProperty(categories, 0, {get() { env.pack.isDeleted = true; return "item"; }});
  assert.throws(() => reader.inventoryV1(categories), /Stale/);
  assert.throws(() => reader.inventoryV1([]), /Stale/);
  await assert.rejects(snapshot.getInventory(["item"]), /Stale/);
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
