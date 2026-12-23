import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {ZipFile} from "yazl";
import {buffer} from "node:stream/consumers";
import {test} from "node:test";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PNG} from "pngjs";
import {openCatalog, limits} from "../packages/asset-library/reader/catalog.js";
import {buildCatalog} from "../packages/asset-library/offline/exporter.js";
import {resolveDefinitions} from "../packages/asset-library/offline/definitions.js";
import {openSources} from "../packages/asset-library/offline/sources.js";

const scope = {packId: 42, revision: "a"};
function image(width, height, rgba) {
  const png = new PNG({width, height});
  png.data.fill(Buffer.from(rgba));
  return PNG.sync.write(png);
}
const red = image(64, 64, [240, 0, 0, 255]);
const blue = image(256, 256, [0, 0, 200, 255]);
const ref = "__base__/icon.png";
const assets = new Map([[ref, red], ["__base__/planet.png", blue]]);
const pixel = (icon, x = 0, y = 0) => Array.from(PNG.sync.read(icon.png).data
  .subarray((y * icon.width + x) * 4, (y * icon.width + x + 1) * 4));

async function fixture(t) {
  const path = await mkdtemp(join(tmpdir(), "graphics-"));
  t.after(() => rm(path, {recursive: true, force: true}));
  const prototypes = {}, categories = {};
  for (const group of Object.keys(limits)) {
    const type = group === "space-location" ? "planet" : group;
    categories[group] = {[type]: 0};
    prototypes[type] = {sample: {type, name: "sample", icon: ref}};
  }
  prototypes.planet.sample.starmap_icon = "__base__/planet.png";
  prototypes.planet.sample.starmap_icon_size = 256;
  return {path, options: {...scope, prototypes, defines: {prototypes: categories},
    readTexture: async name => assets.get(name), directory: path}};
}

test("all ten categories, blueprint signal namespaces, deduplication and deterministic rebuilds", async t => {
  const {options, path} = await fixture(t);
  options.prototypes.fluid.sample.icon = "__base__/planet.png";
  options.prototypes.fluid.sample.icon_size = 256;
  const first = await buildCatalog(options);
  assert.equal(first.entries.length, 10);
  assert.equal(new Set(first.entries.map(e => [e.sheet,e.x,e.y].join())).size, 3);
  assert.deepEqual(await buildCatalog(options), first);
  const reader = await openCatalog(path, scope);
  assert.equal(reader.getIcon("planet", "sample").width, 128);
  assert.equal(reader.getIcon("technology", "sample").width, 64);
  assert.deepEqual(pixel(reader.getSignalIcon({name: "sample"})), [240, 0, 0, 255]);
  assert.deepEqual(pixel(reader.getSignalIcon({type: "fluid", name: "sample"})), [0, 0, 200, 255]);
  assert.equal(reader.getSignalIcon({type: "virtual", name: "sample"}).width, 64);
  assert.equal(reader.getSignalIcon({type: "asteroid-chunk", name: "sample"}).width, 64);
  await assert.rejects(openCatalog(path, {...scope, packId: 43}), /revision/);
  await assert.rejects(openCatalog(path, {...scope, revision: "b"}), /revision/);
});

test("a missing starmap falls back to ordinary art, incomplete layers never replace a valid build", async t => {
  const {options, path} = await fixture(t);
  options.prototypes.planet.sample.starmap_icon = "__base__/absent.png";
  options.prototypes.item.sample.icons = {base: {icon: ref},
    overlay: {icon: "__base__/planet.png", icon_size: 256, scale: 0.0625, shift: [8, 0], tint: [1,1,0.5,1]}};
  await buildCatalog(options);
  const reader = await openCatalog(path, scope);
  assert.equal(reader.getIcon("planet", "sample").width, 64);
  const item = reader.getIcon("item", "sample");
  assert.deepEqual(pixel(item), [240, 0, 0, 255]);
  assert.deepEqual(pixel(item, 48, 32), [0, 0, 100, 255]);
  const before = await readFile(join(path, "catalog.json"));
  options.prototypes.item.sample.icons.overlay.icon = "__base__/absent.png";
  await assert.rejects(buildCatalog(options), /Missing/);
  assert.deepEqual(await readFile(join(path, "catalog.json")), before);
});

test("visually identical transparent tiles share a position without changing PNG integrity checks", async t => {
  const {options, path} = await fixture(t);
  // A positive opacity that rounds to zero keeps different RGB bytes in these source crops.
  const hidden = icon => ({icons: [{icon, tint: [1, 1, 1, 0.001]}]});
  const prototypes = {item: {red: hidden(ref), blue: hidden("__base__/planet.png")}};
  const {entries, sheets} = await buildCatalog({...options, prototypes});
  assert.equal(entries.length, 2);
  assert.deepEqual(entries.map(({sheet, x, y}) => [sheet, x, y]), [[0, 0, 0], [0, 0, 0]]);
  const reader = await openCatalog(path, scope);
  assert.equal(reader.getPixels("item", "blue").data[3], 0);
  const [a, b] = reader.inventoryV1(["item"]);
  assert.equal(a.digest, b.digest);
  const file = join(path, sheets[0].sha256 + ".png");
  const image = PNG.sync.read(await readFile(file));
  image.data[0] ^= 1;
  await writeFile(file, PNG.sync.write(image));
  await assert.rejects(openCatalog(path, scope), /digest/);
});

test("rejects corrupted sheets and coordinates", async t => {
  const {options, path} = await fixture(t);
  const index = await buildCatalog(options);
  const valid = JSON.stringify(index);
  index.entries[0].x = -1;
  await writeFile(join(path, "catalog.json"), JSON.stringify(index));
  await assert.rejects(openCatalog(path, scope), /bounds/);
  await writeFile(join(path, "catalog.json"), valid);
  const sheet = join(path, index.sheets[0].sha256 + ".png");
  const corrupt = await readFile(sheet);
  corrupt[corrupt.length - 1] ^= 1;
  await writeFile(sheet, corrupt);
  await assert.rejects(openCatalog(path, scope), /digest/);
});

test("source textures retain all frames while icon lookups select the leading mip", async t => {
  const {options, path} = await fixture(t);
  const strip = image(120, 64, [1, 2, 3, 255]);
  await writeFile(join(path, "icon.png"), strip);
  const source = openSources({base: path});
  t.after(() => source.close());
  assert.deepEqual(await source.readTexture(ref), strip);
  assert.equal(await source.readTexture("__other__/icon.png"), undefined);
  for (const bad of ["__base__/../icon.png", "__base__/C:/icon.png", "__base__/x\\icon.png"]) {
    await assert.rejects(source.readTexture(bad), /Invalid/);
  }
  await buildCatalog({...options, readTexture: source.readTexture});
  assert.equal((await openCatalog(path, scope)).getIcon("entity", "sample").width, 64);
});

test("a 64 by 65 mod icon keeps the leading 64 px frame", async t => {
  const {options, path} = await fixture(t);
  const padded = image(64, 65, [7,8,9,255]);
  await buildCatalog({...options, readTexture: async key => key === ref ? padded : assets.get(key)});
  const item = (await openCatalog(path, scope)).getIcon("item", "sample");
  assert.equal(item.width, 64);
  assert.deepEqual(pixel(item, 63, 63), [7,8,9,255]);
});

test("only the selected mod's ZIP entries are accessible, including full blueprint textures", async t => {
  const {path} = await fixture(t);
  const archive = new ZipFile();
  const body = buffer(archive.outputStream);
  archive.addBuffer(blue, "demo_1.0.0/graphics/entities.png");
  archive.addBuffer(red, "unrelated_1.0.0/graphics/other.png");
  archive.end();
  const zip = join(path, "demo_1.0.0.zip");
  await writeFile(zip, await body);
  const source = openSources({demo: zip});
  t.after(() => source.close());
  assert.deepEqual(await source.readTexture("__demo__/graphics/entities.png"), blue);
  assert.equal(await source.readTexture("__demo__/graphics/other.png"), undefined);
  assert.equal(await source.readTexture("__demo__/missing.png"), undefined);
});

test("multiple sheets form one catalog and an empty export cannot displace it", async t => {
  const {path, options} = await fixture(t);
  const prototypes = {planet: {}};
  for (let i = 0; i < 66; i++) prototypes.planet[i] = {icon: String(i), icon_size: 128};
  const index = await buildCatalog({...options, width: 128, prototypes,
    readTexture: async key => image(128,128,[Number(key),10,20,255])});
  assert.equal(index.sheets.length, 2);
  await assert.rejects(buildCatalog({...options, prototypes: {}}), /Missing/);
  const catalog = await openCatalog(path, scope);
  assert.deepEqual(pixel(catalog.getIcon("planet", "65")), [65,10,20,255]);
  assert.deepEqual(pixel(catalog.getIcon("planet", "0")), [0,10,20,255]);
});

test("duplicate concrete types cannot publish an unreadable replacement", async t => {
  const {options, path} = await fixture(t);
  const original = await buildCatalog(options);
  options.defines.prototypes.entity.item = 1;
  await assert.rejects(buildCatalog(options), /Duplicate icon/);
  assert.deepEqual(JSON.parse(await readFile(join(path, "catalog.json"))), original);
  assert.ok((await openCatalog(path, scope)).getIcon("item", "sample"));
});

test("validate the whole manifest before reading any sheet", async t => {
  const {options, path} = await fixture(t);
  const index = await buildCatalog(options);
  await rm(join(path, index.sheets[0].sha256 + ".png"));
  index.sheets.push({...index.sheets[0], width: 999999});
  await writeFile(join(path, "catalog.json"), JSON.stringify(index));
  await assert.rejects(openCatalog(path, scope), /dimensions/);
});

test("named shift coordinates compose like array coordinates", async t => {
  const {options, path} = await fixture(t);
  options.prototypes.item.sample.icons = [{icon: ref},
    {icon: "__base__/planet.png", scale: 0.0625, shift: {x: 8, y: 0}}];
  await buildCatalog(options);
  const icon = (await openCatalog(path, scope)).getIcon("item", "sample");
  assert.deepEqual(pixel(icon, 0, 0), [240,0,0,255]);
  assert.deepEqual(pixel(icon, 48, 32), [0,0,200,255]);
});

test("an archive with two versions cannot mix artwork across mod revisions", async t => {
  const {path} = await fixture(t);
  const archive = new ZipFile();
  const body = buffer(archive.outputStream);
  archive.addBuffer(red, "demo_1.0.0/a.png");
  archive.addBuffer(blue, "demo_2.0.0/b.png");
  archive.end();
  const zip = join(path, "demo.zip");
  await writeFile(zip, await body);
  const source = openSources({demo: zip});
  t.after(() => source.close());
  await assert.rejects(source.readTexture("__demo__/a.png"), /Multiple mod roots/);
});

test("the workspace CLI builds a catalog from paths relative to its input file", async t => {
  const {path, options} = await fixture(t);
  const directory = join(path, "output");
  const game = "2.1.25";
  const roots = {core: "data/core", base: "data/base"};
  const config = {game, mods: [{name: "base", version: game}], packId: scope.packId, roots, executable: "client"};
  await writeFile(join(path, "pack.json"), JSON.stringify(config));
  await writeFile(join(path, "client"), "test binary");
  for (const [name, root] of Object.entries(roots)) {
    await mkdir(join(path, root), {recursive: true});
    await writeFile(join(path, root, "info.json"), JSON.stringify({name, version: game}));
  }
  const subkeys = Object.entries(options.defines.prototypes).map(([name, types]) => ({
    name, values: Object.keys(types).map(type => ({name: type})),
  }));
  await mkdir(join(path, "doc-html"));
  await writeFile(join(path, "doc-html/runtime-api.json"), JSON.stringify({
    application_version: game, defines: [{name: "prototypes", subkeys}],
  }));
  await writeFile(join(path, roots.base, "icon.png"), red);
  await writeFile(join(path, roots.base, "planet.png"), blue);
  // Seed the definition cache using the offline command's expected output.
  await resolveDefinitions({...config, directory: join(path, "graphics-cache/definitions"),
    executable: join(path, "client"), roots: {core: join(path, roots.core), base: join(path, roots.base)}},
  async (_exe, _args, {cwd}) => {
    await writeFile(join(cwd, "factorio-current.log"), [
      "0.0 date; Factorio 2.1.25 (build 88022, linux64)",
      "0.1 Checksum for core: 101", "0.1 Checksum of base: 202", "0.1 Prototype list checksum: 303",
    ].join("\n"));
    await mkdir(join(cwd, "script-output"));
    await writeFile(join(cwd, "script-output/data-raw-dump.json"), JSON.stringify(options.prototypes));
  });
  const run = () => JSON.parse(execFileSync(process.execPath, ["cli.js", join(path, "pack.json"), directory]));
  const {revision, packId, stats} = run();
  assert.ok(stats.rendered > 0);
  assert.equal(run().stats.rendered, 0);
  const pack = await AssetLibrary.openCatalog({packId, revision, directory});
  assert.equal((await pack.getIcon({type: "planet", name: "sample"})).width, 128);
  assert.equal((await pack.getSignalIcon({type: "asteroid-chunk", name: "sample"})).width, 64);
  assert.equal((await pack.getInventory(Object.keys(limits))).length, Object.keys(limits).length);
});
