// Optional acceptance against a clean, trusted Space Age client. The test
// compares extraction with the supplied files. It does not render a scene.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp, readFile, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {PNG} from "pngjs";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {texturePath} from "@solarcloud7/clusterio-asset-library/offline";
import {listen, openService} from "../../packages/service/src/index.js";
import {coverageStates} from "../../packages/service/src/assets/sprites.js";
import {observeDecodes, pixelWork} from "../fixtures/processing.mjs";

const types = ["rail-signal", "rail-chain-signal", "straight-rail", "half-diagonal-rail", "curved-rail-a",
  "curved-rail-b", "elevated-straight-rail", "elevated-half-diagonal-rail", "elevated-curved-rail-a",
  "elevated-curved-rail-b"];
const categories = ["item", "fluid", "recipe", "virtual-signal", "entity", "quality", "asteroid-chunk",
  "technology", "achievement", "space-location"];

function allStates({definitions: {prototypes}}) {
  const requests = [];
  for (const type of types) {
    for (const [name, prototype] of Object.entries(prototypes[type])) {
      for (const state of coverageStates(prototype)) requests.push({kind: "sprite", type, name, state});
    }
  }
  return requests;
}

async function verifyRegions(snapshot, rows, data) {
  const layers = rows.flatMap(row => {
    assert.deepEqual(row.gaps, []);
    assert.ok(row.layers.length);
    return row.layers;
  });
  const regions = new Map();
  for (const layer of layers) {
    const key = JSON.stringify([layer.source.path, layer.region, layer.tint]);
    if (regions.has(key)) assert.equal(regions.get(key).image.sha256, layer.image.sha256);
    else regions.set(key, layer);
  }
  const sheets = Map.groupBy(regions.values(), layer => layer.source.path);
  for (const [path, group] of sheets) {
    const bytes = await readFile(join(data, ...texturePath(path)));
    const original = await snapshot.getOriginal(path);
    assert.ok((await original.toPNG()).equals(bytes), path);
    const sheet = PNG.sync.read(bytes);
    for (const {region, tint, image} of group) {
      const {left, top, width, height} = region;
      const expected = new PNG({width, height});
      PNG.bitblt(sheet, expected, left, top, width, height, 0, 0);
      if (tint.some(c => c !== 1)) {
        for (let i = 0; i < expected.data.length; i++) expected.data[i] = Math.round(expected.data[i] * tint[i % 4]);
      }
      assert.deepEqual([image.width, image.height], [width, height]);
      assert.ok((await image.toRGBA()).equals(expected.data), path + " " + JSON.stringify(region));
    }
  }
  return {states: rows.length, layers: layers.length, regions: regions.size, sheets: sheets.size};
}

assert.ok(process.argv[2], "Supply the data/ directory of a clean full Space Age client");
const data = resolve(process.argv[2]);
const game = JSON.parse(await readFile(join(data, "base/info.json"))).version;
const directory = await mkdtemp(join(tmpdir(), "asset-real-"));
const decodes = observeDecodes();
let service, server, first, second;
try {
  service = await openService({directory});
  const {builtins, files} = await service.importInstallation({game, directory: resolve(data, "..")});
  assert.ok(builtins.includes("space-age"), "This workload requires Space Age");
  await service.declare("inventory", {required: categories.map(category => ({kind: "icon", category}))});
  await service.declare("railways", {required: types.map(type => ({kind: "sprite", type}))});
  const pack = await service.select("default", {game, mods: builtins.map(name => ({name, version: game}))});
  assert.ok(pack.ready, pack.error ?? JSON.stringify(pack.gaps.slice(0, 2)));
  assert.ok(Object.values(pixelWork(service.stats())).every(value => value === 0));
  const token = randomUUID();
  server = await listen(service, {readToken: token});
  first = AssetLibrary.connectService({url: server.url, token});
  second = AssetLibrary.connectService({url: server.url, token});
  const stock = await first.principal().snapshot();
  const requests = await service.withInputs(stock.revision, allStates);
  const sprites = await stock.batch(requests);
  const rails = await verifyRegions(stock, sprites, data);
  console.log({game, build: pack.definitionIdentity.build, files, revision: stock.revision,
    rails, ...decodes.report(service.stats())});

  const icons = [];
  for (const category of categories) {
    for (const {type, name, gaps} of await stock.listIcons(category)) {
      assert.deepEqual(gaps, []);
      icons.push({kind: "icon", type, name});
    }
  }
  const inventory = await stock.batch(icons);
  const images = new Map();
  for (const row of inventory) {
    assert.deepEqual(row.gaps, []);
    images.set(row.image.sha256, row.image);
  }
  for (const icon of images.values()) await icon.toPNG(); // the client checks the returned byte digest
  const cold = service.stats();
  const report = decodes.report(cold);
  console.log({icons: icons.length, images: images.size, ...report, work: pixelWork(cold)});
  assert.equal(report.repeated.originals, 0, "Repeated source decodes during stock preparation");
  assert.equal(pack.checked, requests.length + icons.length);

  const warm = await second.principal().batch([...icons, ...requests]);
  const signatures = rows => rows.map(({image, layers, gaps}) =>
    [image?.sha256, layers.map(layer => layer.image.sha256), gaps]);
  assert.deepEqual(signatures(warm), signatures([...inventory, ...sprites]));
  assert.deepEqual(pixelWork(service.stats()), pixelWork(cold));
  assert.equal(service.stats().definitions.runs, 1);
  console.log("Real stock artwork and warm reuse passed");
} finally {
  decodes.close();
  await first?.close();
  await second?.close();
  await server?.close();
  await service?.close();
  await rm(directory, {recursive: true, force: true, maxRetries: 3});
}
