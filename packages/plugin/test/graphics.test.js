import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash, randomUUID} from "node:crypto";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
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
    defines: {prototypes: {item: {item: 0}}},
    prototypes: {item: {sample: {icon: "__base__/test.png"}}, padding: "x".repeat(chunkSize)},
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
  const jobs = [];
  const queue = createQueue({getPack: () => pack, hostId: () => 4, connected: () => true,
    root: dir, warn() {}, build: job => new Promise((resolve, reject) => jobs.push({...job, resolve, reject}))});
  t.after(queue.stop);
  queue.enqueue(7);
  queue.enqueue(7);
  await waitFor(() => jobs.length === 1);
  queue.enqueue(7, true);
  pack.exportManifest.assets.defines = "defines." + sha1("next") + ".json";
  queue.enqueue(7);
  assert.equal(jobs[0].current(), false);
  jobs[0].resolve();
  await waitFor(() => jobs.length === 2);
  jobs[1].resolve();
  await waitFor(() => queue.status(7).state === "ready");
  queue.enqueue(7, true);
  await waitFor(() => jobs.length === 3);
  jobs[2].reject(new Error("host unavailable"));
  await waitFor(() => queue.status(7).state === "failed");
  assert.equal(queue.status(7).available, true);
  pack.isDeleted = true;
  assert.equal(queue.enqueue(7).available, false);
});

test("startup defers offline hosts, resumes on connect and reuses a verified revision", async t => {
  const {pack, dir, params} = await environment(t);
  const listeners = {};
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "hostConnectionEvent",
    "shutdown"].map(k => [k, {attach: (_, fn) => { listeners[k] = fn; }}]));
  let handle;
  const connections = new Map();
  const controller = {hooks, modPacks: new Map([[7, pack]]), wsServer: {hostConnections: connections},
    config: {get: field => field === "graphics.host_id" ? 4 : dir},
    handle: (cls, fn) => { assert.equal(cls, GraphicsCommand); handle = fn; },
    sendTo: (_, req) => params.send(req)};
  const queue = setupController({controller, plugin, logger: {warn() {}}}, dir);
  t.after(listeners.shutdown);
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
  const restarted = createQueue({getPack: () => pack, connected: () => false, hostId: () => 4, root: join(dir, "graphics")});
  t.after(restarted.stop);
  restarted.enqueue(7);
  await waitFor(() => restarted.status(7).state === "ready");
});
