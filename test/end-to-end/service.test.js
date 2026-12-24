import assert from "node:assert/strict";
import {createReadStream} from "node:fs";
import {rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import test from "node:test";
import {AssetLibrary, pixelDigestV1} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {image, sha} from "../fixtures/installation.mjs";
import {item, scenario, settings, signal, strip} from "../fixtures/lifecycle.mjs";

// Longer than any test. Only an event can bring a change then.
const never = 3_600_000;

async function setup(t, options) {
  const f = await scenario(t);
  const service = await openService({...f.options, ...options});
  await service.importInstallation(f.registration);
  const http = await listen(service, {adminToken: "admin", readToken: "reader", controllerToken: "controller",
    applications: {atlas: "renderer"}});
  const sessions = [];
  function client(token, options) {
    const session = AssetLibrary.connectService({url: http.url, token, ...options});
    sessions.push(session);
    return session;
  }
  t.after(async () => {
    for (const session of sessions) await session.close();
    await http.close();
    await service.close();
  });
  return {...f, service, http, client, admin: client("admin"), reader: client("reader")};
}

test("standalone and controller submissions share all work, clients pin A and verify the selection before publishing", async t => {
  const {spec, admin, client, roots, paint, service, reader, http} = await setup(t);
  const controller = client("controller");
  const missing = await admin.inspect(spec);
  assert.deepEqual(missing.missing, [{kind: "archive", ...paint}]);
  await admin.upload(paint, createReadStream(roots.paint));
  const a = await admin.select("default", spec);
  assert.equal(a.phase, "resolved");
  assert.equal(a.ready, false);
  await rm(roots.paint);
  const same = await controller.select("clusterio.default", spec, {packId: 28});
  assert.equal(same.revision, a.revision);
  assert.equal(same.packId, 28);
  assert.equal(service.stats().definitions.runs, 1);
  assert.equal(service.stats().acquisition.archives, 1);
  await controller.close();
  const atlas = client("renderer");
  await atlas.declare("atlas", {required: [signal]});
  const app = reader.principal();
  const pinned = await app.snapshot();
  assert.equal(pinned.definitionIdentity.mods.find(row => row.name === paint.name).sha1, paint.sha1);
  assert.equal((await pinned.listIcons("item")).length, 3);
  assert.equal(service.stats().processing.decodes, 0);
  const [left, right] = await Promise.all([pinned.getLayers(signal), atlas.forPack("clusterio.default").getLayers(signal)]);
  assert.equal(left.revision, right.revision);
  assert.equal(left.layers[1].source.sha256, sha(image([80, 120])));
  assert.equal(service.stats().processing.tints, 1);
  assert.equal(service.stats().processing.crops, 2); // one light/body crop, one shadow
  assert.equal(http.stats.downloads, 0);
  const [x, y, z] = await Promise.all([left.layers[2].image.toRGBA(), right.layers[2].image.toRGBA(),
    left.layers[2].image.toRGBA()]);
  assert.deepEqual(x, y);
  assert.equal(z[0], 40);
  x[0] = 1;
  assert.equal((await left.layers[2].image.toRGBA())[0], 40);
  assert.equal(http.stats.downloads, 2);
  const original = await pinned.getOriginal(strip);
  assert.deepEqual(await original.toPNG(), image([80, 120]));
  const transfer = http.stats.downloads;
  const b = await admin.select("default", {...spec, settings: settings(1)});
  assert.notEqual(a.revision, b.revision);
  assert.equal(await pinned.isCurrent(), false);
  await assert.rejects(pinned.assertCurrent(), /Stale/);
  const old = await pinned.getSignalIcon({name: item.name});
  assert.equal((await old.toRGBA())[0], 77);
  const badge = await pinned.getIcon({name: "legendary", category: "quality"});
  assert.equal((await badge.toRGBA())[0], 255);
  const [fresh, duplicate] = await app.batch([item, item]);
  assert.equal((await fresh.image.toRGBA())[0], 33);
  assert.equal((await duplicate.image.toRGBA())[0], 33);
  assert.equal(http.stats.downloads, transfer + 3);
  const inventory = await pinned.getInventory(["item", "item"]);
  assert.equal(inventory.find(row => row.name === item.name).digest,
    pixelDigestV1({width: 1, height: 1, data: await old.toRGBA()}));
  const restored = await admin.select("default", spec);
  assert.equal(restored.revision, pinned.revision);
  assert.equal(await pinned.isCurrent(), false); // ABA
  assert.equal(service.stats().definitions.runs, 2);
  assert.equal(service.stats().processing.tints, 1);
  await admin.remove("default");
  await assert.rejects(app.snapshot(), /unavailable/);
  assert.equal((await pinned.getOriginal(strip)).sha256, original.sha256);
  assert.deepEqual(await reader.list(), ["clusterio.default"]);
});

test("reader, application, controller and administrator authority stay separate", async t => {
  const {admin, reader, client, spec, paint, bytes, http} = await setup(t);
  await assert.rejects(client("wrong").list(), {status: 401});
  await assert.rejects(reader.select("default", spec), {status: 403});
  await assert.rejects(reader.upload(paint, bytes), {status: 403});
  await assert.rejects(reader.declare("atlas", {}), {status: 403});
  await assert.rejects(client("renderer").declare("other", {}), {status: 403});
  await assert.rejects(client("controller").remove("default"), {status: 403});
  const pending = await admin.select("default", spec);
  assert.equal(pending.ready, false);
  await assert.rejects(reader.principal().snapshot(), /unavailable/);
  const result = await fetch(http.url + "/v1/installations", {method: "POST", headers: {authorization: "Bearer admin"}});
  assert.equal(result.status, 404);
  await assert.rejects(admin.upload(paint, Buffer.from("mismatch")), /checksum/);
  await assert.rejects(admin.select("default", {...spec, settings: "bad"}), /startup/);
  await admin.upload(paint, bytes);
  await admin.retry("default", pending.generation);
  await assert.rejects(reader.principal().getOriginal("__base__/../../config.png"), /texture path/);
  await assert.rejects(reader.principal().getOriginal("__base__/info.json"), /texture path/);
  const snapshot = await reader.principal().snapshot();
  await reader.close();
  await assert.rejects(snapshot.assertCurrent(), /closed/);
});

test("after restart a missing definition dump cannot block original or prepared bytes", async t => {
  const f = await scenario(t);
  const first = await openService(f.options);
  const endpoint = await listen(first, {readToken: "read"});
  const client = AssetLibrary.connectService({url: endpoint.url, token: "read", cacheBytes: 0});
  t.after(() => client.close());
  let pinned, prepared, original, dumpPath;
  try {
    await first.importInstallation(f.registration);
    await first.importMod(f.paint, [f.bytes]);
    const {revision} = await first.select("default", f.spec);
    pinned = await client.principal().snapshot();
    prepared = (await pinned.getLayers(signal)).layers[2].image;
    original = await pinned.getOriginal(strip);
    dumpPath = await first.withInputs(revision, async info => info.definitions.dumpPath);
    assert.equal(endpoint.stats.downloads, 0);
  } finally {
    await endpoint.close();
    await first.close();
  }
  await rm(dumpPath);
  const offline = await openService({...f.options, run: async () => { throw new Error("Resolver offline"); }});
  const server = await listen(offline, {readToken: "read", port: Number(new URL(endpoint.url).port)});
  t.after(async () => { await server.close(); await offline.close(); });
  assert.deepEqual(await original.toPNG(), image([80, 120]));
  assert.equal((await prepared.toRGBA())[0], 40);
  assert.deepEqual(await (await pinned.getOriginal(strip)).toPNG(), image([80, 120]));
  assert.equal(server.stats.downloads, 3);
  assert.equal((await client.principal().status()).checked, 0);
  await offline.declare("inspector", {required: [{kind: "original", path: strip}]});
  assert.equal((await client.principal().status()).checked, 1);
  assert.equal(offline.stats().definitions.runs, 0);
  assert.equal(offline.stats().processing.decodes, 0);
  assert.equal(offline.stats().processing.preparedReads, 1);
  await assert.rejects(pinned.getLayers(signal), {status: 500});
  assert.equal(offline.stats().definitions.runs, 1);
});

test("coverage subscribers see loss and repair even when the pack never switches", async t => {
  const {client, admin, paint, bytes, spec, options, service} = await setup(t, {watchMs: 15});
  await admin.upload(paint, bytes);
  await admin.declare("atlas", {required: [signal]});
  const {revision} = await admin.select("default", spec);
  const watcher = client("reader", {pollMs: never});
  const events = [];
  const off = watcher.principal().onChange(event => events.push(event));
  // A declaration change establishes that the listener is connected before damage.
  await admin.declare("atlas", {required: [signal, item]});
  await t.waitFor(() => assert.equal(events.at(-1)?.revision, revision), {timeout: 2000});
  const shadow = image([10, 15]);
  const path = join(options.directory, "objects", sha(shadow).slice(0, 2), sha(shadow));
  await rm(path);
  await t.waitFor(() => assert.equal(events.at(-1)?.phase, "incomplete"), {timeout: 2000});
  assert.equal(events.at(-1).gaps[0].missing[0].sha256, sha(shadow));
  await writeFile(path, shadow);
  await t.waitFor(() => assert.equal(events.at(-1)?.ready, true), {timeout: 2000});
  assert.deepEqual(events.at(-1).gaps, []);
  assert.equal(events.at(-1).revision, revision);
  assert.equal(service.stats().processing.decodes, 0);
  off();
});

test("a subscription follows changes and closes cleanly", async t => {
  const {client, admin, paint, bytes, spec} = await setup(t);
  const watcher = client("reader", {pollMs: never});
  const events = [];
  const off = watcher.principal().onChange(event => events.push(event));
  await admin.upload(paint, bytes);
  await delay(30);
  const a = await admin.select("default", spec);
  for (let i = 0; i < 100 && events.at(-1)?.revision !== a.revision; i++) await delay(10);
  assert.equal(events.at(-1)?.revision, a.revision);
  const last = events.at(-1);
  assert.ok(Number.isFinite(Date.parse(last.lastConfirmedAt)));
  await admin.retry("default", a.generation);
  await delay(30);
  assert.equal(events.at(-1), last);
  await admin.declare("chat", {required: [item]});
  await t.waitFor(() => assert.notEqual(events.at(-1)?.requirementsKey, last.requirementsKey));
  assert.equal(events.at(-1).generation, last.generation);
  off();
  await admin.remove("default");
  await delay(30);
  assert.equal(events.at(-1)?.revision, a.revision);
});
