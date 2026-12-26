import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {posix} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {buildFixture} from "../fixtures/open-chat-relay.mjs";
import {item, scenario, settings, signal, strip} from "../fixtures/lifecycle.mjs";
import {tracks} from "../fixtures/rails.mjs";
import {problems} from "./compile.mjs";
import {openBelts} from "./setup.mjs";

const name = "@solarcloud7/clusterio-asset-library";
const manifest = JSON.parse(await readFile(new URL("../../packages/asset-library/package.json", import.meta.url)));

test("a value with a missing, wrong or untyped member is reported", () => {
  const pin = {name: "base", version: "2.1.25"};
  assert.deepEqual(problems([["library.ModPin", pin]]), []);
  for (const value of [{name: "base"}, {...pin, version: 2}, {...pin, extra: 1}]) {
    assert.equal(problems([["library.ModPin", value]]).length, 1, JSON.stringify(value));
  }
});

test("every published entry point has types for exactly what it exports", async () => {
  const rows = await Promise.all(Object.keys(manifest.exports).map(async entry => {
    const path = posix.join(name, entry);
    return ["typeof import(" + JSON.stringify(path) + ")", {...await import(path)}];
  }));
  const functions = Object.fromEntries(Object.getOwnPropertyNames(AssetLibrary)
    .filter(key => !["length", "name", "prototype"].includes(key)).map(key => [key, AssetLibrary[key]]));
  assert.deepEqual(problems([...rows, ["Omit<typeof library.AssetLibrary, \"prototype\">", functions]]), []);
});

test("the objects and answers of the service client match their types", async t => {
  const f = await scenario(t);
  const service = await openService(f.options);
  const http = await listen(service, {readToken: "read", adminToken: "admin"});
  const client = AssetLibrary.connectService({url: http.url, token: "admin"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  const pack = client.principal(), rows = [["library.AssetService", client], ["library.ServicePack", pack]];
  const add = (type, value) => rows.push(["library." + type, value]);
  add("Selection", await client.pointer("default"));
  add("PackStatus", await pack.status());
  add("PackStatus", await client.select("default", f.spec, {packId: 1}));
  add("DashboardSnapshot", await client.dashboard());
  const {id} = await service.importInstallation(f.registration);
  add("PackStatus", await client.select("clusterio.default", f.spec, {packId: 1}));
  add("DashboardSnapshot", await client.dashboard());
  const pin = {...f.paint};
  await client.upload(pin, f.bytes);
  const selected = await client.select("default", f.spec);
  add("PackStatus", selected);
  add("PackStatus", await client.select("clusterio.default", {...f.spec, build: 1}, {packId: 1}));
  add("PackStatus", await client.select("clusterio.default", f.spec, {packId: 1}));
  add("AssetRequirements", {required: [signal], optional: [{kind: "icon", category: "item", capped: true}]});
  await client.declare("renderer", {required: [{...signal, name: "absent"}], optional: [item]});
  add("PackStatus", await pack.status());
  add("Selection", await client.pointer("default"));
  add("DashboardSnapshot", await client.dashboard());
  rows.push(["Awaited<ReturnType<library.AssetService[\"inspect\"]>>", await client.inspect(f.spec)]);
  rows.push(["Awaited<ReturnType<library.AssetService[\"listArtwork\"]>>", await client.listArtwork(id)]);
  rows.push(["Awaited<ReturnType<library.AssetService[\"stats\"]>>", client.stats()]);
  for (const source of await client.listSources()) add("ArtworkSource", source);
  const snapshot = await pack.snapshot();
  add("ServiceSnapshot", snapshot);
  add("IconMenu", await snapshot.getIconMenu(["item", "entity"]));
  rows.push(["ReturnType<library.AssetService[\"openRevision\"]>", client.openRevision(selected.revision)]);
  for (const result of await snapshot.batch([{...item, digest: true, capped: true}, signal,
    {kind: "original", path: strip}, {...item, name: "absent"}])) {
    // The client checks this acknowledgment itself. It is no promise to anyone else.
    const {capped, ...promised} = result;
    add("AssetResult", promised);
  }
  rows.push(["Awaited<ReturnType<library.ServiceReader[\"listIcons\"]>>", await snapshot.listIcons("item")]);
  rows.push(["Awaited<ReturnType<library.ServiceReader[\"getInventory\"]>>", await snapshot.getInventory(["item"])]);
  add("ServiceImage", await snapshot.getIcon(item));
  add("Selection", await client.remove("default"));
  assert.deepEqual(problems(rows), []);
});

test("a rail profile matches its type", async t => {
  const f = await tracks(t);
  const service = await openService(f.options);
  const http = await listen(service, {readToken: "read"});
  const client = AssetLibrary.connectService({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", {...f.spec, settings: settings(34)});
  const profile = await (await client.principal().snapshot()).railProfile();
  assert.ok(profile.rows.length);
  assert.deepEqual(problems([["Awaited<ReturnType<library.ServiceSnapshot[\"railProfile\"]>>", profile]]), []);
});

test("belts and pipes match their types", async t => {
  const snapshot = await openBelts(t), belts = await snapshot.getBelts(), pipes = await snapshot.getPipes();
  assert.ok(belts.rows.length && belts.gaps.length && pipes.rows.length);
  assert.deepEqual(problems([["Awaited<ReturnType<library.ServiceSnapshot[\"getBelts\"]>>", belts],
    ["Awaited<ReturnType<library.ServiceSnapshot[\"getPipes\"]>>", pipes]]), []);
});

test("vehicles match their types", async t => {
  const vehicles = await (await openBelts(t)).getVehicles();
  assert.ok(vehicles.rows[0].gaps.length && vehicles.gaps.length);
  assert.deepEqual(problems([["Awaited<ReturnType<library.ServiceSnapshot[\"getVehicles\"]>>", vehicles]]), []);
});

test("the pictures of machines match their types", async t => {
  const snapshot = await openBelts(t), query = {type: "storage-tank", name: "storage-tank", options: {connections: {"fluid_box.pipe_connections[0]": "open"}}};
  const machines = await snapshot.getMachines([query, {type: "storage-tank", name: "none"}]);
  assert.ok(machines[0].layers.length && machines[0].connections.length && machines[0].gaps.length && machines[1].gaps.length);
  assert.deepEqual(problems([["Awaited<ReturnType<library.ServiceSnapshot[\"getMachines\"]>>", machines]]), []);
});

test("the objects of a controller connection and the file readers match their types", async t => {
  const f = await scenario(t);
  const target = {packId: 1, revision: "a1"};
  const index = await buildFixture(f.dir, target);
  const pack = await AssetLibrary.openCatalog({...target, directory: f.dir});
  const icon = {type: "item", name: "iron-plate"};
  const publication = {packId: 1, revision: "a1", fingerprint: "one"};
  const provider = {catalog: () => publication, openSnapshot: () => pack.snapshot(), onCatalogChanged: () => () => {}};
  const connection = await AssetLibrary.connect({
    controller: {config: {get: () => 1}, modPacks: new Map([[1, {}]]), instances: new Map()},
    plugins: {checkEnabled: () => true, waitFor: async () => provider},
  });
  t.after(() => connection.close());
  const sources = await AssetLibrary.openSources(f.roots);
  t.after(() => sources.close());
  const controlled = connection.principal();
  assert.deepEqual(problems([
    ["library.CatalogIndex", index], ["library.AssetPack", pack], ["library.AssetSnapshot", await pack.snapshot()],
    ["library.AssetImage", await pack.getIcon(icon)], ["library.AssetConnection", connection],
    ["library.AssetPack", controlled], ["library.AssetSnapshot", await controlled.snapshot()],
    ["library.AssetImage", await controlled.getIcon(icon)], ["readonly library.InventoryIcon[]", await controlled.getInventory(["item"])],
    ["readonly library.IconEntry[]", await controlled.listIcons("item")],
    ["library.AssetSources", sources], ["library.AssetImage | undefined", await sources.getTexture(strip)],
  ]), []);
});
