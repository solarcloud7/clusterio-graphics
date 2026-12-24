import assert from "node:assert/strict";
import {mkdtemp, readFile, readdir, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary, errorCodes, packStates} from "@solarcloud7/clusterio-asset-library";
import {createTestLibrary} from "@solarcloud7/clusterio-asset-library/testing";
import {listen, openService} from "../../packages/service/src/index.js";
import {buildFixture} from "../fixtures/open-chat-relay.mjs";
import {emitDump} from "../fixtures/installation.mjs";
import {prototypes, scenario} from "../fixtures/lifecycle.mjs";
import {openBelts} from "./setup.mjs";

const docs = new URL("../../docs/", import.meta.url);
const read = page => readFile(new URL(page, docs), "utf8").then(text => text.replaceAll("\r\n", "\n"));
const examples = async page => Array.from((await read(page)).matchAll(/^```js\n(.*?)^```$/gms), ([, code]) => code);

// Repository files are imported from the root, and packages by their name.
const load = from => import(from.startsWith("./") ? new URL("../" + from, docs).href : from);
const AsyncFunction = (async () => {}).constructor;

// Run an example like a module and return what it exports. `scope` has the names that the text around it explains.
async function run(code, scope = {}, modules = {}) {
  const body = code
    .replace(/^import \{(.+)\} from (".+");$/gm, (_, names, from) => `const {${names.replaceAll(" as ", ": ")}} = await load(${from});`)
    .replace(/^import (\w+) from (".+");$/gm, "const {default: $1} = await load($2);")
    .replace(/^export async function (\w+)/gm, "exported.$1 = $1;\nasync function $1");
  assert.doesNotMatch(body, /^(import|export) /m);
  const exported = {};
  await new AsyncFunction("load", "exported", ...Object.keys(scope), body)(from => modules[from] ?? load(from), exported, ...Object.values(scope));
  return exported;
}

const covered = {"consumers/atlas.md": 3, "consumers/integrating.md": 6, "consumers/service.md": 6, "consumers/blueprints.md": 2, "chat-relay.md": 1};

test("no page of the consumer guide has an example without a test", async () => {
  const pages = (await readdir(new URL("consumers/", docs))).map(page => "consumers/" + page);
  for (const page of [...pages, "chat-relay.md"]) assert.equal((await examples(page)).length, covered[page] ?? 0, page);
});

test("the guide lists every error code and every state of a pack", async () => {
  const page = await read("consumers/integrating.md");
  for (const value of [...errorCodes, ...packStates]) assert.ok(page.includes("`" + value + "`"), value);
});

test("the examples for a controller plugin and its test run", async () => {
  const [plugin, status, , kit] = await examples("consumers/integrating.md");
  const library = createTestLibrary({icons: [{type: "planet", name: "nauvis"}]});
  const {watchCluster} = await run(plugin);
  const cluster = await watchCluster(library.context, () => {});
  assert.deepEqual(Object.keys(await cluster.preview("nauvis")), ["png", "width", "height", "source"]);
  await cluster.close();

  const {explainArtwork} = await run(status);
  const pack = (await AssetLibrary.connect(library.context)).principal();
  assert.equal(await explainArtwork(pack), undefined);
  library.withdraw({reason: "Synthetic refusal"});
  assert.equal(await explainArtwork(pack), "Synthetic refusal");
  assert.equal(await explainArtwork({}), undefined);

  const tests = [];
  await run(kit, {}, {"node:test": {test: (name, body) => tests.push(body)}, "./watch-cluster.js": {watchCluster}});
  assert.equal(tests.length, 1);
  await tests[0]();
});

test("the examples that read a catalog and original textures run", async t => {
  const directory = await mkdtemp(join(tmpdir(), "guide-"));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const [, , , , lookup, catalog] = await examples("consumers/integrating.md");
  const lines = [], log = t.mock.method(console, "log", (...values) => lines.push(values));
  await run(lookup);
  log.mock.restore();
  assert.deepEqual(lines[0].slice(0, 3), ["enhanced", 64, 64]);
  assert.ok(lines[0][3] > 0);

  await buildFixture(directory, {revision: "example-pack-export-1"});
  // The example names a folder of its reader. Everything else about the call stays.
  const opened = t.mock.fn(options => AssetLibrary.openCatalog({...options, directory}));
  await run(catalog, {}, {"@solarcloud7/clusterio-asset-library": {AssetLibrary: {openCatalog: opened}}});
  const pack = await opened.mock.calls[0].result;
  assert.equal((await pack.listIcons("space-location")).length, 2);

  const [cover, layers] = await examples("consumers/blueprints.md");
  const kit = createTestLibrary({icons: [{type: "asteroid-chunk", name: "metallic-asteroid-chunk"}]});
  const drawSlot = t.mock.fn(), drawLabel = t.mock.fn(), chunks = (await AssetLibrary.connect(kit.context)).principal();
  await run(cover, {pack: chunks, drawSlot, drawLabel});
  kit.withdraw();
  await run(cover, {pack: chunks, drawSlot, drawLabel});
  assert.equal(drawSlot.mock.callCount(), 1);
  assert.deepEqual(drawLabel.mock.calls[0].arguments, [1, "metallic-asteroid-chunk"]);

  const {drawLayers} = await run(layers), draw = t.mock.fn(), missing = t.mock.fn();
  const [there, absent] = ["plate", "lost"].map(name => ({filename: "__sample__/" + name + ".png"}));
  await drawLayers({sample: join(directory, "sample_1.0.0.zip")}, [there, absent], draw, missing);
  assert.equal(draw.mock.calls[0].arguments[1], there);
  assert.deepEqual(missing.mock.calls.map(call => call.arguments), [[absent.filename]]);
});

test("the Chat Relay example reviews one snapshot", async () => {
  const [example] = await examples("chat-relay.md");
  const {review} = await run(example);
  const kit = createTestLibrary({icons: [{type: "item", name: "iron-plate"}, {type: "quality", name: "legendary"}]});
  const {identity, rows} = await review((await AssetLibrary.connect(kit.context)).principal());
  assert.match(identity, /^[a-f0-9]{64}$/);
  assert.deepEqual(rows.map(row => row.name), ["iron-plate", "legendary"]);
});

test("the example for belts and pipes draws them from the game's own sheets", async t => {
  const [example] = await examples("consumers/atlas.md"), draw = t.mock.fn(), found = [];
  await run(example + "found.push(unknown, sheet.length, layers.map(layer => layer.role));",
    {snapshot: await openBelts(t), draw, tick: 0, x: 5, y: 7, found});
  // An open start reaches onto the tile before the belt.
  assert.deepEqual(draw.mock.calls.map(({arguments: [, , {x, y}]}) => [x, y]), [[4, 7], [5, 7]]);
  assert.deepEqual([found[0], found[2]], [[], ["body"]]);
  assert.ok(found[1] > 0);
});

test("the example for a tank beside pipes covers the open side and draws from back to front", async t => {
  const [, example] = await examples("consumers/atlas.md"), draw = t.mock.fn(), snapshot = await openBelts(t);
  const {rows: [{pictures: {cross: layers}}]} = await snapshot.getPipes();
  // One pipe is on the northern connection of the tank. The other one is south of it.
  await run(example, {snapshot, draw, parts: [], x: 10, y: 20, pipes: [{x: 9, y: 22, layers}, {x: 9, y: 18, layers}],
    pipeAt: (x, y) => x === 9 && y === 18});
  assert.deepEqual(draw.mock.calls.map(({arguments: [, {left}, {x, y}]}) => [x, y, left]), [[9, 18, layers[0].region.left], [10, 20, 0], [12, 21, 1], [9, 22, layers[0].region.left]]);
});

test("the example for trains draws all wheels before all bodies, and asks the service once", async t => {
  const [, , example] = await examples("consumers/atlas.md"), draw = t.mock.fn(), snapshot = await openBelts(t), red = [1, 0, 0, 1];
  const train = [10, 3].map(x => ({name: "locomotive", x, y: 20, drawData: {position: {x, y: 19}, orientation: 0.25, slope: 0, height: 0}, elevated: false, color: red}));
  // The service can't read the first of these, and nobody knows the second. The third stands on a curve.
  const others = [["huge", 0.25], ["unknown", 0.25], ["locomotive", 0.1]].map(([name, orientation]) => ({...train[0], name, y: 30, drawData: {...train[0].drawData, position: {x: 10, y: 29}, orientation}}));
  const calls = t.mock.method(globalThis, "fetch"), warn = t.mock.method(console, "warn", () => {});
  await run(example, {snapshot, draw, trains: [...others, ...train]});
  assert.deepEqual(warn.mock.calls.map(({arguments: [, ...what]}) => what), [["locomotive", "wheels", "unsupported-heading"]]);
  assert.equal(calls.mock.callCount(), 1);
  // The mask has no file in this pack.
  assert.deepEqual(draw.mock.calls.map(({arguments: [, {left, top}, {x, y}]}) => [x, y, left, top]),
    [[5, 18.75, 1, 1], [1, 18.75, 1, 0], [12, 18.75, 1, 1], [8, 18.75, 1, 0], [3, 19, 1, 0], [10, 19, 1, 0], [10, 29, 0, 0]]);
});

test("the examples for a direct connection run against a real service", async t => {
  const f = await scenario(t), {"rail-signal": {signal}, "straight-rail": {rail}, ...others} = prototypes();
  const service = await openService({...f.options, run: (binary, args, {cwd}) =>
    emitDump(cwd, {...others, "rail-signal": {"rail-signal": signal}, "straight-rail": {"straight-rail": rail}})});
  const http = await listen(service, {readToken: "read", adminToken: "admin"});
  t.after(async () => { await http.close(); await service.close(); });
  const {url} = http, token = "admin";
  const {readIcon} = await run((await examples("consumers/integrating.md"))[2]);
  const plate = {category: "item", name: "iron-plate"};
  const {phase, reason} = await readIcon({url, token}, plate);
  assert.equal(phase, "unselected");
  assert.ok(reason);
  assert.deepEqual(await readIcon({url: "http://127.0.0.1:1", token}, plate), {retry: true});
  await assert.rejects(readIcon({url, token: "wrong"}, plate), {code: "UNAUTHORIZED"});

  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("clusterio.default", f.spec);
  assert.ok(Buffer.isBuffer(await readIcon({url, token}, plate)));

  // The examples of this page belong together. The last lines show what they found.
  const code = (await examples("consumers/service.md")).join("\n") + `
    unsubscribe();
    stop();
    await client.close();
    found.push(report.phase, sources.length, plate.image.width, quality.image.width, response.layers.length, metal.role);`;
  const found = [], quiet = ["log", "warn"].map(method => t.mock.method(console, method, () => {}));
  await run(code, {url, token, found});
  assert.deepEqual(found, ["resolved", 2, 1, 1, 3, "metals"]);
  assert.ok(quiet[0].mock.calls.some(({arguments: [path]}) => path === "graphics/plate.png"));
});
