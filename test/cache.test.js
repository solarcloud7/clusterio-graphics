import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buffer} from "node:stream/consumers";
import {test} from "node:test";
import {pathToFileURL} from "node:url";
import {PNG} from "pngjs";
import {ZipFile} from "yazl";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

// Sharp ships separate CJS and ESM prototypes. Observe the ESM renderer the
// workspace package imports, even when the root project has no Sharp dependency.
const require = createRequire(new URL("../packages/asset-library/package.json", import.meta.url));
const {default: sharp} = await import(pathToFileURL(require.resolve("sharp").replace(/\.cjs$/, ".mjs")));
const game = "2.1.25";
const mods = [{name: "base", version: game}];
const plate = {icon: "__base__/plate.png"};
const alias = {icon: "__core__/same.png"};
const overlay = {icon: "__extra__/overlay.png"};
const planet = {icon: plate.icon, starmap_icon: "__base__/map.png"};
const defines = {prototypes: {item: {item: 0}, "space-location": {planet: 0}, technology: {technology: 0}}};

function tile(size, color, width = size) {
  const png = new PNG({width, height: size});
  png.data.fill(Buffer.from([...color, 255]));
  return PNG.sync.write(png);
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "artwork-cache-"));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 3}));
  const roots = {base: join(root, "base"), core: join(root, "core"), extra: join(root, "extra_1.0.0.zip")};
  await Promise.all([mkdir(roots.base), mkdir(roots.core)]);
  const strip = tile(64, [255, 0, 0], 120);
  await writeFile(join(roots.base, "plate.png"), strip);
  await writeFile(join(roots.core, "same.png"), strip);
  await writeFile(join(roots.base, "map.png"), tile(128, [0, 255, 0]));
  const zip = new ZipFile();
  const bytes = buffer(zip.outputStream);
  zip.addBuffer(tile(64, [0, 0, 255]), "extra_1.0.0/overlay.png");
  zip.end();
  const archive = await bytes;
  await writeFile(roots.extra, archive);
  const modded = [...mods, {name: "extra", version: "1.0.0", sha1: hash("sha1", archive)}];
  const cacheDirectory = join(root, "cache");
  const prototypes = {item: {plate, alias}, planet: {planet}, technology: {tech: alias}};
  async function build(packId, changes = {}) {
    let stats;
    const directory = join(root, String(packId));
    const index = await AssetLibrary.build({directory, roots, packId, game, mods, cacheDirectory,
      revision: "test", prototypes, defines, ...changes, onBuildStats: value => { stats = value; }});
    const pack = await AssetLibrary.openCatalog({directory, packId, revision: index.revision});
    return {stats, index, pack, directory};
  }
  return {build, prototypes, modded, cacheDirectory, roots, strip};
}

test("fresh pack IDs, aliases and added mods share verified tile files without rerunning Sharp", async t => {
  const {build, prototypes, modded, roots, strip, cacheDirectory} = await fixture(t);
  const renders = t.mock.method(sharp.prototype, "toBuffer");
  const encodes = t.mock.method(PNG.sync, "write");
  const cold = await build(1);
  assert.deepEqual(cold.stats, {rendered: 2, reused: 0, unique: 2, created: 2});
  assert.equal(renders.mock.callCount(), 2);
  assert.equal(encodes.mock.callCount(), 2);
  assert.equal(cold.index.entries.length, 4);
  assert.deepEqual(cold.index.sourceVersions, {base: {version: game}, core: {version: game}});
  assert.deepEqual(cold.index.sheets.map(s => [s.width, s.height]), [[64, 64], [128, 128]]);
  const options = {
    mods: modded,
    revision: "modded",
    prototypes: {...prototypes, item: {...prototypes.item, overlay}},
  };
  const added = await build(2, options);
  assert.deepEqual(added.stats, {rendered: 1, reused: 2, unique: 3, created: 1});
  assert.equal(added.index.sourceVersions.extra.sha1, modded[1].sha1);
  assert.equal(renders.mock.callCount(), 3);
  assert.equal(encodes.mock.callCount(), 3);
  const replay = await build(3, options);
  assert.deepEqual(replay.stats, {rendered: 0, reused: 3, unique: 3, created: 0});
  assert.equal(renders.mock.callCount(), 3);
  assert.equal(encodes.mock.callCount(), 3);
  assert.equal((await readdir(join(cacheDirectory, "objects"))).length, 3);
  assert.deepEqual((await build(2, {...options, mods: modded.toReversed()})).index, added.index);
  for (const sheet of cold.index.sheets) {
    const file = sheet.sha256 + ".png";
    assert.deepEqual(await readFile(join(cold.directory, file)), await readFile(join(replay.directory, file)));
    const original = await stat(join(cacheDirectory, "objects", file), {bigint: true});
    if (original.nlink > 1) {
      assert.equal((await stat(join(replay.directory, file), {bigint: true})).ino, original.ino);
    }
  }
  const sources = await AssetLibrary.openSources(roots);
  t.after(() => sources.close());
  assert.deepEqual(await (await sources.getTexture(plate.icon)).toPNG(), strip);
});

test("a changed effective prototype invalidates just its ordered layer recipe", async t => {
  const {build, modded} = await fixture(t);
  const badge = {...overlay, scale: 0.25, shift: [8, 0]};
  const setup = icons => ({mods: modded, prototypes: {item: {plate, badge: {icons}}}});
  const before = await build(1, setup([plate, badge]));
  const altered = await build(2, setup([plate, {...badge, tint: [1, 1, 0.5]}]));
  const shifted = await build(3, setup([plate, {...badge, shift: [-8, 0]}]));
  const reversed = await build(4, setup([badge, plate]));
  for (const {stats} of [altered, shifted, reversed]) {
    assert.equal(stats.rendered, 1);
    assert.equal(stats.reused, 1);
  }
  const same = await build(5, setup([plate, {...badge, shift: {x: 8, y: 0}}]));
  assert.equal(same.stats.rendered, 0);
  async function sample({pack}) {
    const pixels = await (await pack.getIcon({type: "item", name: "badge"})).toRGBA();
    const pos = (32 * 64 + 50) * 4;
    return [...pixels.subarray(pos, pos + 4)];
  }
  assert.deepEqual(await sample(before), [0, 0, 255, 255]);
  assert.deepEqual(await sample(altered), [0, 0, 128, 255]);
  assert.deepEqual(await sample(shifted), [255, 0, 0, 255]);
  assert.deepEqual(await sample(reversed), [255, 0, 0, 255]);
  assert.deepEqual(await sample(same), await sample(before));
});

test("invisible RGB never shifts the leading frame or duplicates a stored tile", async t => {
  const {build, roots, cacheDirectory} = await fixture(t);
  const prototypes = {item: {plate}};
  const file = join(roots.base, "plate.png");
  const frame = new PNG({width: 120, height: 64, fill: true});
  const set = (x, y, rgba) => frame.data.set(rgba, (y * frame.width + x) * 4);
  set(1, 1, [200, 1, 100, 0]);
  set(63, 0, [11, 22, 33, 255]);
  set(0, 63, [65, 44, 33, 255]);
  set(64, 0, [1, 2, 3, 255]); // A different frame begins here.
  await writeFile(file, PNG.sync.write(frame));
  const first = await build(1, {prototypes});
  set(1, 1, [0, 190, 8, 0]);
  const changed = PNG.sync.write(frame);
  await writeFile(file, changed);
  const second = await build(2, {prototypes});
  assert.equal(second.stats.created, 0);
  assert.deepEqual(second.index.sheets, first.index.sheets);
  assert.equal((await readdir(join(cacheDirectory, "objects"))).length, 1);
  const replay = await build(3, {prototypes});
  assert.equal(replay.stats.rendered, 0);
  assert.equal(replay.stats.created, 0);
  const image = await replay.pack.getIcon({type: "item", name: "plate"});
  assert.deepEqual([image.width, image.height], [64, 64]);
  const pixels = await image.toRGBA();
  const expected = Buffer.alloc(64 * 64 * 4);
  expected.set([11, 22, 33, 255], 63 * 4);
  expected.set([65, 44, 33, 255], 63 * 64 * 4);
  assert.deepEqual(pixels, expected);
  const sources = await AssetLibrary.openSources(roots);
  t.after(() => sources.close());
  assert.deepEqual(await (await sources.getTexture(plate.icon)).toPNG(), changed);
});

test("source bytes, geometry and output size remain authoritative across revisions", async t => {
  const {build, roots} = await fixture(t);
  const map = {icon: planet.starmap_icon};
  const prototypes = {item: {map, plate}, planet: {planet}};
  const first = await build(1, {prototypes});
  assert.deepEqual(first.index.sheets.map(s => s.width), [64, 64, 128]);
  await writeFile(join(roots.base, "plate.png"), tile(56, [80, 20, 30]));
  const changed = await build(2, {prototypes});
  assert.deepEqual(changed.stats, {rendered: 1, reused: 2, unique: 3, created: 1});
  assert.equal((await changed.pack.getIcon({type: "item", name: "plate"})).width, 56);
  assert.equal((await first.pack.getIcon({type: "item", name: "plate"})).width, 64);
  const indexPath = join(changed.directory, "catalog.json");
  const previous = await readFile(indexPath);
  await rm(join(roots.base, "plate.png"));
  await assert.rejects(build(2, {prototypes}), /Missing artwork/);
  assert.deepEqual(await readFile(indexPath), previous);
});

test("bad blobs and misdirected cache records are repaired from originals", async t => {
  const {build, cacheDirectory} = await fixture(t);
  const objects = join(cacheDirectory, "objects"), recipes = join(cacheDirectory, "recipes");
  const first = await build(1);
  const [a, b] = await readdir(recipes);
  await writeFile(join(recipes, a), await readFile(join(recipes, b)));
  const repaired = await build(2);
  assert.deepEqual(repaired.index.sheets, first.index.sheets);
  assert.deepEqual(repaired.stats, {rendered: 1, reused: 1, unique: 2, created: 0});
  const blob = join(objects, first.index.sheets[0].sha256 + ".png");
  const valid = await readFile(blob);
  const damaged = Buffer.from(valid);
  damaged[damaged.length - 1] ^= 1;
  await writeFile(blob, damaged);
  const restored = await build(1);
  assert.deepEqual(restored.stats, {rendered: 1, reused: 1, unique: 2, created: 1});
  assert.deepEqual(restored.index, first.index);
  assert.deepEqual(await readFile(blob), valid);
});

test("a cached alias cannot bypass owner pinning", async t => {
  const {build, modded} = await fixture(t);
  const prototypes = {item: {plate, overlay}};
  await build(1, {mods: modded, prototypes});
  await assert.rejects(build(2, {prototypes}), /Unpinned texture source/);
  await assert.rejects(build(2, {game: "2.1"}), /Exact game/);
  await assert.rejects(build(2, {mods: [{name: "base", version: "2.1.24"}]}), /Invalid source pin/);
  await assert.rejects(build(2, {mods: [...mods, ...mods]}), /Invalid source pin/);
  await assert.rejects(build(2, {mods: [mods[0], {...modded[1], enabled: false}]}), /Invalid source pin/);
});
