import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {posix, resolve} from "node:path";
import test from "node:test";
import ts from "typescript";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {buildFixture} from "../fixtures/open-chat-relay.mjs";
import {item, scenario, settings, signal, strip} from "../fixtures/lifecycle.mjs";
import {tracks} from "../fixtures/rails.mjs";

const name = "@solarcloud7/clusterio-asset-library";
const manifest = JSON.parse(await readFile(new URL("../../packages/asset-library/package.json", import.meta.url)));

// Write a real value as TypeScript source. The compiler then reports each member that is missing, wrong or untyped.
function literal(value) {
  if (typeof value === "function" || Buffer.isBuffer(value)) return "null as any";
  if (Array.isArray(value)) return "[" + value.map(literal).join(", ") + "]";
  if (value === null || typeof value !== "object") return String(JSON.stringify(value));
  return "{" + Object.entries(value).map(([key, item]) => JSON.stringify(key) + ": " + literal(item)).join(", ") + "}";
}

// Each row is the name of a type and a value that has to fit it.
function problems(rows, imports = "import type * as library from " + JSON.stringify(name) + ";") {
  const file = resolve("test/types/values.mts").replaceAll("\\", "/");
  const source = [imports, ...rows.map(([type, value], i) => `export const value${i}: ${type} = ${literal(value)};`)].join("\n");
  const options = {noEmit: true, strict: true, target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.NodeNext, types: ["node"]};
  const host = ts.createCompilerHost(options);
  const {getSourceFile, fileExists} = host;
  host.fileExists = path => path === file || fileExists(path);
  host.getSourceFile = (path, ...rest) => path === file ? ts.createSourceFile(path, source, ...rest) : getSourceFile(path, ...rest);
  return ts.getPreEmitDiagnostics(ts.createProgram([file], options, host)).map(({file, start, messageText}) =>
    (rows[file?.getLineAndCharacterOfPosition(start).line - 1]?.[0] ?? file?.fileName) + ": " + ts.flattenDiagnosticMessageText(messageText, " "));
}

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
  rows.push(["ReturnType<library.AssetService[\"openRevision\"]>", client.openRevision(selected.revision)]);
  for (const result of await snapshot.batch([{...item, digest: true, capped: true}, signal,
    {kind: "original", path: strip}, {...item, name: "absent"}])) add("AssetResult", result);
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
