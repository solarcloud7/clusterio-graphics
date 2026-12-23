import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {PNG} from "pngjs";
import {emitDump, image, installation} from "../../../test/fixtures/installation.mjs";
import {uniformColumns} from "@solarcloud7/clusterio-asset-library/rails";
import {settings} from "../../../test/fixtures/lifecycle.mjs";
import {track, tracks} from "../../../test/fixtures/rails.mjs";
import {openService} from "../src/index.js";

async function checkFrames(t, pixelCacheBytes, perBatch) {
  const f = await installation(t);
  const frames = Array.from({length: 12}, (_, i) => i + 1);
  const layers = [];
  for (const [name, offset] of [["rail", 0], ["shadow", 40]]) {
    await writeFile(join(f.roots.base, name + ".png"), image(frames.map(red => red + offset)));
    layers.push({filename: "__base__/" + name + ".png", width: 1, height: 1,
      frame_count: frames.length, draw_as_shadow: !!offset});
  }
  const service = await openService({directory: join(f.dir, "store"), pixelCacheBytes,
    run: (_, args, {cwd}) => emitDump(cwd, {item: {}, recipe: {}, furnace: {sample: {animation: {layers}}}})});
  t.after(() => service.close());
  await service.importInstallation({directory: f.client, executable: f.executable, game: f.game});
  const {revision} = await service.select("default", {game: f.game, mods: [f.mods[0]]});
  const query = frame => ({kind: "sprite", type: "furnace", name: "sample", state: {frame}});
  const requests = [10, 3, 8, 6, 1, 9, 4, 7, 0, 2, 5, 3].map(query);
  const rows = [];
  for (let i = 0; i < requests.length; i += perBatch) {
    rows.push(...await service.batch(revision, requests.slice(i, i + perBatch)));
  }
  for (const [i, result] of rows.entries()) {
    assert.deepEqual(result.gaps, []);
    assert.deepEqual(result.layers.map(l => l.role), ["body", "shadow"]);
    for (const [j, layer] of result.layers.entries()) {
      const bytes = await service.image(revision, layer.image.sha256);
      const red = frames[requests[i].state.frame] + 40 * j;
      assert.equal(PNG.sync.read(bytes).data[0], red);
    }
  }
  const cold = service.stats();
  assert.equal(cold.processing.crops, 22, "only requested frames");
  assert.equal(cold.processing.decodes, 2);
  assert.deepEqual(await service.batch(revision, requests), rows);
  assert.equal(service.stats().processing.decodes, 2);
  assert.equal(service.stats().storage.sourceReads, cold.storage.sourceReads);
}

test("a batch of different frames decodes each oversized sheet once and preserves layer order",
  t => checkFrames(t, 8, 12));
test("finished sprite crops do not evict two reusable 48-byte sheets between batches",
  t => checkFrames(t, 96, 6));

// Recreate the audit's workload, including two stand-alone images and 512
// combinations. Every combination needs the same crop and tinted overlay.
test("514 icon results share three originals and warm reads require zero new pixel operations", async t => {
  const f = await installation(t);
  const base = f.roots.base;
  await writeFile(join(base, "background.png"), image(Array(32 * 64).fill(22), 64));
  await writeFile(join(base, "overlay.png"), image([200]));
  const background = {icon: "__base__/background.png", icon_size: 32};
  const item = {background, plain: {icon: "__base__/unused.png"}};
  for (let i = 0; i < 512; i++) {
    item["variation-" + i] = {icons: [background, {icon: "__base__/overlay.png", scale: 1,
      tint: [0.5, 1, 1], shift: [i % 32 - 15.5, Math.floor(i / 32) - 15.5]}]};
  }
  const service = await openService({directory: join(f.dir, "store"),
    run: (_, args, {cwd}) => emitDump(cwd, {item, recipe: {}})});
  t.after(() => service.close());
  await service.importInstallation({directory: f.client, executable: f.executable, game: f.game});
  const spec = {game: f.game, mods: [f.mods[0]]};
  const {revision} = await service.select("default", spec);
  const rows = await service.listIcons(revision, "item");
  assert.equal(rows.length, 514);
  const all = async () => {
    const output = [];
    for (let i = 0; i < rows.length; i += 256) {
      const requests = rows.slice(i, i + 256).map(({type, name}) => ({kind: "icon", type, name}));
      const batch = await service.batch(revision, requests);
      for (const row of batch) {
        assert.deepEqual(row.gaps, []);
        output.push(row.image.sha256);
      }
    }
    return output;
  };
  const cold = await all();
  assert.equal(new Set(cold).size, 514);
  const before = service.stats();
  assert.equal(before.processing.crops, 1);
  assert.equal(before.processing.tints, 1);
  assert.equal(before.processing.composites, 512);
  assert.equal(before.processing.decodes, 2); // the third original is already a complete icon
  await service.select("another", spec);
  assert.deepEqual(await all(), cold);
  const warm = service.stats();
  for (const op of ["crops", "tints", "composites", "decodes", "encodes", "resizes"]) {
    assert.equal(warm.processing[op], before.processing[op], op);
  }
  assert.equal(warm.definitions.runs, 1);
  assert.equal(warm.storage.sourceReads, before.storage.sourceReads);
  assert.equal(warm.processing.preparedReads, 0);
  t.diagnostic(JSON.stringify({cold: before.processing, warm: warm.processing}));
});

test("concurrent explicit bodies across revisions reuse crops while preserving their own anchors", async t => {
  const f = await tracks(t);
  const service = await openService(f.options);
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  const select = id => service.select("default", {...f.spec, settings: settings(id)});
  const a = await select(34), b = await select(46);
  const read = pack => service.batch(pack.revision, [1, 2].map(i => ({...track,
    state: {direction: 8, columns1: uniformColumns(i)}})));
  const [first, second] = await Promise.all([read(a), read(b)]);
  assert.equal(first[0].bodyDirection, 0);
  assert.equal(second[0].bodyDirection, 8);
  assert.deepEqual(first[0].layers[2].shift, [0.5, 1]);
  assert.deepEqual(second[0].layers[2].shift, [1, 2]);
  for (const [i, result] of first.entries()) {
    assert.equal(result.layers.length, 5);
    for (const layer of second[i].layers) {
      assert.equal(layer.image.sha256, result.layers[0].image.sha256);
      const bytes = await service.image(b.revision, layer.image.sha256);
      assert.equal(PNG.sync.read(bytes).data[0], [80, 120][i]);
    }
  }
  assert.deepEqual(await read(a), first);
  assert.equal(service.stats().processing.decodes, 1);
  assert.equal(service.stats().processing.crops, 2);
  assert.deepEqual(f.runs, []);
});
