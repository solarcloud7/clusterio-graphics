import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {test} from "node:test";
import {PNG} from "pngjs";
import * as library from "@solarcloud7/clusterio-asset-library";
import {buildFixture} from "./fixtures/open-chat-relay.mjs";

const {AssetLibrary, pixelDigestV1} = library;
const fixture = JSON.parse(await readFile(new URL("./fixtures/chat-relay-v1.json", import.meta.url)));
async function example(t) {
  const directory = await mkdtemp(join(tmpdir(), "asset-consumer-"));
  t.after(() => rm(directory, {force: true, recursive: true}));
  const {packId, revision, sheets} = await buildFixture(directory);
  assert.ok(sheets.length > 1);
  const pack = await AssetLibrary.openCatalog({directory, packId, revision, fingerprint: fixture.fingerprint});
  return {directory, pack};
}

test("one public entry point, no private reader or renderer imports", async () => {
  assert.deepEqual(Object.keys(library), ["AssetLibrary", "pixelDigestV1"]);
  for (const key of ["internal", "core", "exporter", "sources"]) {
    await assert.rejects(import("@solarcloud7/clusterio-asset-library/" + key), {code: "ERR_PACKAGE_PATH_NOT_EXPORTED"});
  }
});

test("Chat Relay contract matches every generated PNG and digest across sheets", async t => {
  const {pack} = await example(t);
  const snapshot = await pack.snapshot();
  const categories = [...new Set(fixture.icons.map(icon => icon.category))];
  const rows = await snapshot.getInventory(categories);
  assert.equal(rows.length, fixture.icons.length);
  for (const {type, name, width, height, category, png} of fixture.icons) {
    const image = await snapshot.getIcon({type, name});
    const bytes = Buffer.from(png, "base64");
    assert.deepEqual([image.width, image.height, image.source], [width, height, "enhanced"]);
    assert.deepEqual(await image.toPNG(), bytes);
    assert.deepEqual(rows.find(row => row.type === type && row.name === name),
      {type, name, category, digest: pixelDigestV1(PNG.sync.read(bytes)), source: "enhanced"});
  }
  snapshot.assertCurrent();
});

test("Atlas contract keeps all texture frames and separately renders the icon", async t => {
  const {directory, pack} = await example(t);
  const sources = await AssetLibrary.openSources({sample: join(directory, "sample_1.0.0.zip")});
  const texture = await sources.getTexture("__sample__/strip.png");
  await sources.close();
  const icon = await pack.getIcon({category: "entity", name: "spidertron"});
  assert.deepEqual([texture.width, texture.height, texture.source, icon.width], [120, 64, "original", 64]);
  const rgba = await texture.toRGBA();
  const cropped = Buffer.alloc(icon.width * icon.height * 4);
  for (let y = 0; y < icon.height; y++) {
    const offset = y * texture.width * 4;
    const row = icon.width * 4;
    rgba.copy(cropped, y * row, offset, offset + row);
  }
  // Compositing can clear invisible RGB. Compare the rendered appearance of the first frame.
  const digest = data => pixelDigestV1({width: icon.width, height: icon.height, data});
  assert.equal(digest(await icon.toRGBA()), digest(cropped));
  assert.equal(rgba.length, 120 * 64 * 4);
  assert.deepEqual(PNG.sync.read(await texture.toPNG()).data, rgba);
});

test("Atlas can require exact marker pixels and reject a replacement with the same revision", async t => {
  const directory = await mkdtemp(join(tmpdir(), "asset-marker-"));
  t.after(() => rm(directory, {force: true, recursive: true}));
  const target = {directory, packId: 42, revision: "atlas"};
  const query = {type: "spider-vehicle", name: "spidertron"};
  async function build(blue) {
    const strip = new PNG({width: 120, height: 64});
    strip.data.fill(255);
    const frame = new PNG({width: 64, height: 64});
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        const pixel = x === y ? [0, 0, 0, 0] : [x, y, blue, x < y ? 128 : 255];
        frame.data.set(pixel, (64 * y + x) * 4);
      }
    }
    PNG.bitblt(frame, strip, 0, 0, 64, 64, 0, 0);
    await writeFile(join(directory, "marker.png"), PNG.sync.write(strip));
    await AssetLibrary.build({...target, roots: {sample: directory}, width: 128,
      defines: {prototypes: {entity: {[query.type]: 0}}},
      prototypes: {[query.type]: {[query.name]: {icon: "__sample__/marker.png"}}},
    });
    return frame.data;
  }
  const expected = await build(42);
  const fingerprint = createHash("sha256").update(await readFile(join(directory, "catalog.json"))).digest("hex");
  const first = await AssetLibrary.openCatalog({...target, fingerprint});
  const next = await build(83);
  await assert.rejects(AssetLibrary.openCatalog({...target, fingerprint}), /fingerprint mismatch/);
  const second = await AssetLibrary.openCatalog(target);
  assert.deepEqual(await (await first.getIcon(query)).toRGBA(), expected);
  assert.deepEqual(await (await second.getIcon(query)).toRGBA(), next);
});

test("Factograph can hash an original rail sheet and crop its second variation after closing the source", async t => {
  // The native rail runtime resolves the ESM package with createRequire on Node 24.
  const {AssetLibrary: runtime} = createRequire(import.meta.url)("@solarcloud7/clusterio-asset-library");
  const directory = await mkdtemp(join(tmpdir(), "asset-rails-"));
  t.after(() => rm(directory, {force: true, recursive: true}));
  const sheet = new PNG({width: 2, height: 1});
  sheet.data.set([12, 24, 36, 255, 200, 100, 50, 127]);
  // Non-default compression exposes a decode/re-encode that preserves the pixels.
  const original = PNG.sync.write(sheet, {deflateLevel: 0});
  await writeFile(join(directory, "deck.png"), original);
  const sources = await runtime.openSources({"elevated-rails": directory});
  const reference = "__elevated-rails__/deck.png";
  let texture;
  try {
    texture = await sources.getTexture(reference);
  } finally {
    await sources.close();
  }
  assert.deepEqual([texture.source, texture.width, texture.height], ["original", 2, 1]);
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  assert.equal(digest(await texture.toPNG()), digest(original));
  assert.deepEqual((await texture.toRGBA()).subarray(4), sheet.data.subarray(4));
  await assert.rejects(sources.getTexture(reference), /closed/);
});

test("blueprint slots resolve their signal independently of quality and position", async t => {
  const {pack} = await example(t);
  const icon = {index: 3, signal: {name: "shared", quality: "legendary"}};
  const base = await pack.getSignalIcon(icon.signal);
  assert.deepEqual(await base.toPNG(), await (await pack.getIcon({type: "item", name: "shared"})).toPNG());
  for (const [type, name, concrete = type] of [
    ["item", "shared"], ["virtual", "shared", "virtual-signal"], ["fluid", "shared"],
    ["recipe", "layered"], ["entity", "spidertron", "spider-vehicle"],
    ["space-location", "nauvis", "planet"], ["quality", icon.signal.quality],
  ]) {
    const signal = await pack.getSignalIcon({type, name});
    const expected = await pack.getIcon({type: concrete, name});
    assert.deepEqual(await signal.toPNG(), await expected.toPNG(), type);
  }
  assert.equal(await pack.getSignalIcon({type: "fluid", name: "iron-plate"}), undefined);
  assert.equal(await pack.getSignalIcon({type: "asteroid-chunk", name: "shared"}), undefined);
});

test("asteroid chunk signals use their own artwork even when an item shares the name", async t => {
  const directory = await mkdtemp(join(tmpdir(), "asset-blueprint-"));
  t.after(() => rm(directory, {force: true, recursive: true}));
  const target = {directory, packId: 42, revision: "blueprint"};
  const type = "asteroid-chunk", name = "metallic-asteroid-chunk";
  const icon = {index: 1, signal: {type, name}};
  const tile = new PNG({width: 128, height: 128});
  const sheet = new PNG({width: 64, height: 32});
  const metadata = {}, prototypes = {};
  for (const [group, x, red] of [["item", 0, 35], [type, 32, 170]]) {
    tile.data.fill(Buffer.from([red, 70, 80, 255]));
    await writeFile(join(directory, group + ".png"), PNG.sync.write(tile));
    prototypes[group] = {[name]: {icon: "__sample__/" + group + ".png", icon_size: 128}};
    PNG.bitblt(tile, sheet, 0, 0, 32, 32, x, 0);
    metadata[group] = [{name, type: group, icon: {size: 32, x, y: 0}}];
  }
  await AssetLibrary.build({...target, roots: {sample: directory}, prototypes,
    defines: {prototypes: {item: {item: 0}, [type]: {[type]: 0}}}});
  const spritesheet = PNG.sync.write(sheet);
  const catalog = await AssetLibrary.openCatalog(target);
  const standard = await AssetLibrary.openStandard({metadata, spritesheet});
  const tolerant = await AssetLibrary.openStandard({metadata, spritesheet, tolerant: true});
  for (const [pack, size, source] of [[catalog, 64, "enhanced"], [standard, 32, "standard"], [tolerant, 32, "standard"]]) {
    const snapshot = await pack.snapshot();
    const chunk = await snapshot.getSignalIcon(icon.signal);
    assert.ok(chunk, source);
    assert.deepEqual([chunk.width, chunk.height, chunk.source], [size, size, source]);
    assert.equal((await chunk.toRGBA())[0], 170);
    assert.equal((await (await pack.getSignalIcon({name})).toRGBA())[0], 35);
    const row = {type, category: type, name, source};
    assert.deepEqual(await pack.listIcons(type), [row]);
    assert.deepEqual(await snapshot.getInventory([type]), [{...row, digest: pixelDigestV1(PNG.sync.read(await chunk.toPNG()))}]);
  }
  const itemsOnly = await AssetLibrary.openStandard({metadata: {item: metadata.item}, spritesheet});
  assert.equal(await itemsOnly.getSignalIcon(icon.signal), undefined);
});

test("Surface Export uses one planet query for standard and enhanced output", async t => {
  const {pack} = await example(t);
  const {metadata, png} = fixture.legacy;
  const standard = await AssetLibrary.openStandard({metadata, spritesheet: Buffer.from(png, "base64")});
  for (const [reader, size] of [[standard, 32], [pack, 128]]) {
    assert.equal((await reader.getIcon({category: "space-location", name: "nauvis"})).width, size);
    assert.equal((await reader.getIcon({type: "planet", name: "nauvis"})).width, size);
    assert.equal(await reader.getIcon({type: "space-location", name: "nauvis"}), undefined);
  }
});
