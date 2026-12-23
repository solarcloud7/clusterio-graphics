import assert from "node:assert/strict";
import {channel} from "node:diagnostics_channel";
import {mkdir, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {Readable} from "node:stream";
import test from "node:test";
import {PNG} from "pngjs";
import sharp from "sharp";
import {pixelDigestV1} from "@solarcloud7/clusterio-asset-library";
import {artwork, composite, layoutIcon} from "@solarcloud7/clusterio-asset-library/offline";
import {createRenderer} from "../../asset-library/offline/render.js";
import {image, installation, sha} from "../../../test/fixtures/installation.mjs";
import {deepTile} from "../../../test/fixtures/open-chat-relay.mjs";
import {identity, openStore, stage, writeRecord} from "../src/storage/store.js";
import {processor} from "../src/processing/images.js";

async function setup(t) {
  const {dir} = await installation(t);
  const store = await openStore(join(dir, "store"));
  const entry = await store.put(await stage(store.root, Readable.from([image([100, 120, 130])])));
  entry.png = {width: 3, height: 1};
  const layer = {entry, path: "__base__/strip.png",
    region: {left: 1, top: 0, width: 1, height: 1}, tint: [0.5, 1, 1, 1]};
  return {store, layer};
}

test("one concurrent crop and tint, separate placement, persistent reuse, damaged output repair", async t => {
  const {store, layer} = await setup(t);
  const engine = processor(store);
  const [a, b] = await Promise.all([engine.prepare(layer), engine.prepare({...layer, path: "__paint__/renamed.png"})]);
  assert.equal(a.sha256, b.sha256);
  assert.equal(PNG.sync.read(await engine.readPrepared(b.sha256)).data[0], 60);
  const tinted = await engine.prepare({...layer, tint: [0.25, 1, 1, 1]});
  assert.equal(PNG.sync.read(await engine.readPrepared(tinted.sha256)).data[0], 30);
  assert.equal(engine.stats.crops, 1);
  assert.equal(engine.stats.tints, 2);
  assert.equal(engine.stats.decodes, 1);
  assert.equal(engine.stats.encodes, 3);
  assert.ok(engine.stats.joined > 0);
  const composite = left => engine.flatten(2, [{image: a, left, top: 0}, {image: tinted, left: 1, top: 1}]);
  const first = await composite(0);
  const moved = await composite(1);
  assert.notEqual(first.sha256, moved.sha256);
  assert.equal((await composite(0)).sha256, first.sha256);
  assert.equal(engine.stats.composites, 2);
  assert.equal(engine.stats.tints, 2);
  const restarted = processor(store);
  assert.deepEqual(await restarted.prepare(layer), a);
  assert.equal(restarted.stats.decodes, 0);
  assert.equal(store.stats.sourceReads, 1);
  const file = join(store.root, "prepared", a.sha256.slice(0, 2), a.sha256 + ".png");
  await writeFile(file, "broken");
  assert.deepEqual(await restarted.prepare(layer), a);
  assert.equal(restarted.stats.repairs, 1);
  assert.equal(restarted.stats.crops, 0);
  assert.equal(restarted.stats.tints, 1);
  assert.equal(store.stats.sourceReads, 1);
});

test("successive frames keep the reused sheet within the decoded byte limit", async t => {
  const {store, layer} = await setup(t);
  // Space for the three-pixel strip and one frame. A new frame should
  // displace the previous frame, even though the sheet was decoded first.
  const engine = processor(store, {pixelCacheBytes: 16});
  const frames = [], events = [];
  const observer = event => events.push(event);
  const decodes = channel("factorio-asset-library.decode");
  decodes.subscribe(observer);
  t.after(() => decodes.unsubscribe(observer));
  for (const left of [0, 1, 2]) {
    const frame = await engine.prepare({...layer, region: {...layer.region, left}, tint: [1, 1, 1, 1]});
    frames.push(frame);
  }
  assert.equal(engine.stats.decodes, 1);
  assert.equal(store.stats.sourceReads, 1);
  assert.equal(engine.stats.crops, 3);
  await engine.visualDigest(frames[0]);
  assert.equal(engine.stats.decodes, 2, "the evicted frame must be read from its prepared PNG");
  assert.deepEqual(events, [
    {original: true, sha256: layer.entry.sha256},
    {original: false, sha256: frames[0].sha256},
  ]);
  assert.equal(store.stats.sourceReads, 1);
});

test("whole images are free and an interrupted operation releases its waiters", async t => {
  const {store, layer} = await setup(t);
  const engine = processor(store);
  const direct = await engine.prepare({...layer, tint: [1, 1, 1, 1], region: {left: 0, top: 0, width: 3, height: 1}});
  assert.equal(direct.sha256, layer.entry.sha256);
  assert.equal(engine.stats.decodes, 0);
  const read = store.read;
  store.read = () => { throw new Error("offline"); };
  const failures = await Promise.allSettled([engine.prepare(layer), engine.prepare(layer)]);
  for (const failure of failures) assert.match(failure.reason.message, /offline/);
  store.read = read;
  const result = await engine.prepare({...layer, side: 2});
  assert.equal(result.width, 2);
  assert.equal(engine.stats.resizes, 1);
  assert.equal(engine.stats.tints, 1);
});

test("completed icons match the exporter and decode identically in every client", async t => {
  const {store} = await setup(t);
  const deep = deepTile(48);
  const files = {deep, profiled: await sharp(deep).toColourspace("srgb").withIccProfile("p3").png().toBuffer(),
    both: await sharp(deep).toColourspace("rgb16").withIccProfile("p3").png().toBuffer(),
    opaque: await sharp(deep).toColourspace("rgb16").removeAlpha().png().toBuffer(),
    soft: await sharp(deep).toColourspace("srgb").linear([1, 1, 1, 0.5], [0, 0, 0, 0]).png().toBuffer()};
  const entries = {};
  for (const [name, bytes] of Object.entries(files)) {
    entries[name] = await store.put(await stage(store.root, Readable.from([bytes])));
    entries[name].png = {width: 48, height: 48};
  }
  const renderer = createRenderer(async name => files[name]);
  const engine = processor(store);
  const tint = [0.47, 0.7, 0.98, 0.3];
  for (const icon of Object.keys(files)) {
    for (const [cap, prototype] of [[64, {icon}], [20, {icon}], [64, {icon, icon_size: 31}], [20, {icon, icon_size: 31}],
      [64, {icons: [{icon, tint}]}], [20, {icons: [{icon, tint}]}],
      [64, {icons: [{icon}, {icon: "soft", tint, scale: 0.3, shift: [5, -5]}, {icon, tint, scale: 0.2}]}]]) {
      const spec = artwork(prototype);
      const {size, layers} = layoutIcon(spec, cap, spec.layers.map(() => ({side: 48})));
      const prepared = await Promise.all(layers.map(async ({icon, native, ...layer}) => ({...layer,
        image: await engine.prepare({...layer, entry: entries[icon], path: "__base__/" + icon + ".png",
          region: {left: 0, top: 0, width: native, height: native}})})));
      const result = await engine.flatten(size, prepared);
      const expected = pixelDigestV1(await renderer.render(await renderer.plan(spec, cap)));
      const label = JSON.stringify([cap, prototype]);
      assert.equal(await engine.visualDigest(result), expected, label);
      const png = result.original ? files[icon] : await engine.readPrepared(result.sha256);
      assert.equal(pixelDigestV1(PNG.sync.read(png)), expected, "decoded " + label);
    }
  }
  // An ordinary 8-bit PNG is still served as is.
  const plain = await engine.prepare({entry: entries.soft, path: "__base__/soft.png", tint: [1, 1, 1, 1],
    region: {left: 0, top: 0, width: 48, height: 48}, side: 48});
  assert.equal((await engine.flatten(48, [{image: plain, left: 0, top: 0}])).sha256, entries.soft.sha256);
});

// Write what the 0.4 processor left in a store. It converted 16-bit channels before resizing
// and rounded a tint before blending it.
async function seedEarlier(store, {entry, region: {left, top, width, height}, tint}, {side, size, at}) {
  const algorithm = ["factorio-asset-v1", sharp.versions.sharp, sharp.versions.vips];
  const file = (folder, name) => join(store.root, folder, name.slice(0, 2), name);
  async function save(kind, inputs, {width, height, data}) {
    const png = await sharp(data, {raw: {width, height, channels: 4}}).png().toBuffer();
    const sha256 = sha(png), key = identity([algorithm, kind, inputs]);
    await mkdir(join(file("prepared", sha256), ".."), {recursive: true});
    await writeFile(file("prepared", sha256) + ".png", png);
    await writeRecord(file("operations", key) + ".json", {key, image: {width, height, size: png.length, sha256}});
    return {width, height, data, sha256};
  }
  const tinted = image => save("tints", [image.sha256, tint],
    {...image, data: image.data.map((value, i) => Math.round(value * tint[i % 4]))});
  const sheet = await sharp(await store.read(entry)).toColourspace("srgb").ensureAlpha().raw()
    .toBuffer({resolveWithObject: true});
  const crop = await save("crops", [entry.sha256, left, top, width, height], {width, height,
    data: await sharp(sheet.data, {raw: sheet.info}).extract({left, top, width, height}).raw().toBuffer()});
  const resized = await save("resizes", [crop.sha256, side], {width: side, height: side,
    data: await sharp(crop.data, {raw: {width, height, channels: 4}}).resize(side, side).raw().toBuffer()});
  const layer = await tinted(resized);
  const output = {width: size, height: size, data: Buffer.alloc(size * size * 4)};
  composite(output, layer.data, side, at, at, [1, 1, 1, 1]);
  const whole = await save("composites", [size, [[layer.sha256, at, at]]], output);
  return {sprite: await tinted(crop), resized, layer, whole};
}

test("a store from the earlier processor yields the same output as a new store", async t => {
  const bytes = await sharp(deepTile(48)).toColourspace("rgb16").linear([1, 1, 1, 0.4], [0, 0, 0, 0]).png().toBuffer();
  const input = {path: "__base__/deep.png", region: {left: 4, top: 4, width: 40, height: 40},
    tint: [0.47, 0.7, 0.98, 0.3]};
  const placed = {side: 20, size: 32, at: 6};
  let earlier;
  async function outputs(seeded) {
    const {store} = await setup(t);
    const entry = await store.put(await stage(store.root, Readable.from([bytes])));
    entry.png = {width: 48, height: 48};
    const sprite = {...input, entry}, icon = {...sprite, side: placed.side};
    if (seeded) earlier = await seedEarlier(store, sprite, placed);
    const engine = processor(store);
    const layer = await engine.prepare(icon);
    const place = image => engine.flatten(placed.size, [{image, left: placed.at, top: placed.at}]);
    const resized = await engine.prepare({...icon, tint: [1, 1, 1, 1]});
    // The unscaled icon layer has the same frame and tint as the sprite, but not the same arithmetic.
    const images = {sprite: await engine.prepare(sprite), unscaled: await engine.prepare({...sprite, side: 40}),
      layer, resized, whole: await place(layer), untinted: await place(resized)};
    const digests = {};
    for (const [name, image] of Object.entries(images)) digests[name] = await engine.visualDigest(image);
    return {images, digests, reused: engine.stats.hits};
  }
  const clean = await outputs(false), upgraded = await outputs(true);
  assert.deepEqual(upgraded.images, clean.images);
  assert.deepEqual(upgraded.digests, clean.digests);
  // Unchanged operations are reused. Every changed one would have given another image.
  assert.equal(earlier.sprite.sha256, clean.images.sprite.sha256);
  assert.equal(upgraded.reused - clean.reused, 2);
  assert.notEqual(clean.images.unscaled.sha256, earlier.sprite.sha256);
  assert.notEqual(clean.images.untinted.sha256, clean.images.whole.sha256);
  for (const name of ["resized", "layer", "whole"]) assert.notEqual(earlier[name].sha256, clean.images[name].sha256, name);
});
