import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {createReadStream} from "node:fs";
import {rm, writeFile} from "node:fs/promises";
import {hostname} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {PNG} from "pngjs";
import {openService} from "../src/index.js";
import {selections} from "../src/packs/selections.js";
import {archive, art, emitDump, image, installation, sha} from "../../../test/fixtures/installation.mjs";
import {item, rail, scenario, settings, shadow, signal, strip} from "../../../test/fixtures/lifecycle.mjs";

async function setup(t) {
  const f = await scenario(t);
  const service = await openService(f.options);
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  const pending = await service.select("default", f.spec);
  assert.equal(pending.phase, "acquiring");
  assert.equal(pending.missing[0].sha1, f.paint.sha1);
  await service.importMod(f.paint, createReadStream(f.roots.paint));
  await writeFile(f.roots.paint, await archive(199));
  await rm(f.client, {recursive: true});
  const a = await service.retry("default", pending.generation);
  assert.equal(a.phase, "resolved");
  assert.equal(a.ready, false);
  const load = (pack, query) => service.batch(pack.revision, [query]).then(([result]) => result);
  const red = async (pack, image) =>
    PNG.sync.read(await service.image(pack.revision, image.sha256, image.original)).data[0];
  return {...f, service, a, load, red};
}

test("readiness checks do no rendering, adding an application and losing one layer leave valid art accessible", async t => {
  const {a, service, load, red, options} = await setup(t);
  await service.declare("chat", {required: [{kind: "icon", category: "item"}],
    optional: [{...item, name: "absent"}]});
  const covered = await service.status("default");
  assert.equal(covered.ready, true);
  assert.equal(covered.gaps.length, 1);
  assert.equal(covered.gaps[0].required, false);
  await service.declare("atlas", {required: [rail, {kind: "sprite", type: "rail-signal"}, {...signal, name: "absent"}]});
  const incomplete = await service.status("default");
  assert.equal(incomplete.ready, false);
  assert.equal(incomplete.gaps.find(gap => gap.required).application, "atlas");
  assert.equal((await service.listIcons(a.revision, "item")).length, 3);
  assert.equal(service.stats().processing.decodes, 0);
  assert.equal(service.stats().processing.encodes, 0);
  assert.equal(await red(a, (await load(a, rail)).layers[0].image), 120);
  await service.declare("atlas", {required: [signal]});
  assert.equal((await service.status("default")).ready, true);
  const damaged = sha(image([10, 15]));
  await rm(join(options.directory, "objects", damaged.slice(0, 2), damaged), {force: true});
  const partial = await load(a, signal);
  assert.deepEqual(partial.layers.map(layer => layer.role), ["body", "light"]);
  assert.equal(partial.gaps[0].path, shadow);
  assert.equal(partial.gaps[0].sha256, damaged);
  assert.equal(await red(a, partial.layers[1].image), 40);
  assert.equal((await service.status("default")).ready, false);
  assert.equal(await red(a, (await load(a, item)).image), 77);
  await service.declare("atlas", null);
  assert.equal((await service.status("default")).ready, true);
  assert.equal(service.stats().definitions.runs, 1);
});

test("a superseded job settles without changing the newer selection, including an incomplete default", async t => {
  const f = await scenario(t);
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const service = await openService({...f.options, run: async (...args) => {
    started.resolve();
    await release.promise;
    return f.options.run(...args);
  }});
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  const previous = service.select("default", f.spec);
  await started.promise;
  const old = service.pointer("default");
  const blocked = await service.select("default", {...f.spec,
    mods: [...f.spec.mods, {name: "missing", version: "1.0.0", sha1: "a".repeat(40)}]});
  assert.equal(blocked.phase, "acquiring");
  assert.equal(blocked.revision, undefined);
  release.resolve();
  await assert.rejects(previous, {status: 409});
  assert.equal(service.pointer("default").generation, blocked.generation);
  await assert.rejects(service.select("default", f.spec, {expected: old.generation}), {status: 409});
  await assert.rejects(service.remove("default", old.generation), {status: 409});
  const restored = await service.select("default", f.spec, {expected: blocked.generation});
  assert.equal(restored.phase, "resolved");
  assert.equal(service.stats().definitions.runs, 1);
});

test("same retained sources, new definitions, old revision still readable, no repeated pixel work", async t => {
  const {a, spec, service, load, red} = await setup(t);
  assert.equal((await service.select("alias", {...spec, mods: [...spec.mods].reverse()})).revision, a.revision);
  assert.equal(service.stats().definitions.runs, 1);
  const original = (await load(a, {kind: "original", path: strip})).image;
  assert.deepEqual(await service.image(a.revision, original.sha256, strip), image([80, 120]));
  await assert.rejects(service.image(a.revision, original.sha256, art), /mismatch/);
  assert.equal(service.stats().processing.decodes, 0);
  const result = await load(a, signal);
  assert.deepEqual(result.gaps, []);
  assert.equal(result.layers[1].scale, 0.5);
  assert.equal(result.layers[2].blend, "additive");
  assert.equal(result.layers[2].source.sha256, original.sha256);
  assert.equal(await red(a, result.layers[2].image), 40);
  await load(a, {...signal, state: {...signal.state, color: "red"}});
  const before = service.stats().processing;
  const select = index => service.select("default", {...spec, settings: settings(index)});
  const b = await select(1);
  assert.notEqual(b.revision, a.revision);
  assert.equal(await red(b, (await load(b, signal)).layers[2].image), 60);
  assert.equal(await red(a, (await load(a, signal)).layers[2].image), 40);
  assert.equal(await red(b, (await load(b, item)).image), 33);
  assert.equal(await red(a, (await load(a, item)).image), 77);
  const c = await select(2);
  assert.deepEqual((await load(c, signal)).layers[1].shift, [4, 0]);
  assert.equal(service.stats().processing.crops, before.crops);
  assert.equal(service.stats().processing.tints, before.tints);
  const d = await select(3);
  assert.equal(await red(d, (await load(d, signal)).layers[2].image), 20);
  assert.equal(service.stats().processing.tints, before.tints + 1);
  assert.equal(await red(a, (await load(a, item)).image), 77);
  assert.equal(service.stats().definitions.runs, 4);
  assert.equal(service.stats().acquisition.archives, 1);
  assert.equal(service.stats().acquisition.installations, 1);
  const missing = await load(d, {...signal, state: {}});
  assert.match(missing.gaps[0].reason, /elevation/);
  await assert.rejects(service.retry("default", a.generation), /changed/);
});

for (const timing of ["pending", "complete"]) test("an unfinished icon pass cannot publish when withdrawal is " + timing, async t => {
  const {dir} = await installation(t);
  const started = Promise.withResolvers(), resume = Promise.withResolvers();
  const manager = await selections({root: dir}, {
    installation: async () => ({id: "test", builtins: ["base"]}), repairs: () => [],
    registry: {confirm() {}, list: () => [], async look() {}, replaced: () => false},
  }, {resolve: async () => ({revision: "a".repeat(64), definitionIdentity: {}})}, {
    async prepareIcons(pack, current) {
      started.resolve(current);
      await resume.promise;
    },
  }, {status: () => []}, {prepareIcons: true});
  const pending = manager.select("default", {game: "2.1.25", mods: [{name: "base", version: "2.1.25"}]}, {packId: 42});
  const current = await started.promise;
  assert.ok(current());
  const resolving = manager.pointer("default");
  assert.equal(resolving.revision, undefined);
  const withdrawal = manager.remove("default", resolving.generation);
  if (timing === "complete") {
    await withdrawal;
    assert.ok(!current());
  }
  resume.resolve();
  await withdrawal;
  await assert.rejects(pending, {status: 409});
  assert.equal(manager.pointer("default").phase, "unselected");
  assert.deepEqual(manager.dashboard("default").prepared, []);
});

test("a retry never answers for a generation selected while it was waiting", async t => {
  const {dir} = await installation(t);
  const base = {name: "base", version: "2.1.25"}, sha1 = "a".repeat(40);
  let opening = Promise.withResolvers(), release = Promise.withResolvers();
  release.resolve();
  const source = {}, game = {id: "game", builtins: ["base"]};
  const manager = await selections({root: dir}, {
    installation: async () => game, archive: async () => undefined, repairs: () => [], registry: {confirm() {}, async look() {}, async recover() {}, replaced: () => false},
  }, {
    resolve: async () => ({revision: "b".repeat(64), definitionIdentity: {}}),
    async open() { opening.resolve(); await release.promise; return {roots: new Map([["core", {source}]])}; },
  }, {coverage: async () => ({ready: false, gaps: [], coverage: {state: "untested"}, applications: []})});
  const spec = {game: "2.1.25", mods: [base]};
  for (const call of ["retry", "select"]) {
    const {generation} = await manager.select("default", spec, {packId: 1});
    opening = Promise.withResolvers();
    release = Promise.withResolvers();
    const pending = call === "retry" ? manager.retry("default", generation) : manager.select("default", spec, {packId: 1});
    await opening.promise;
    const other = await manager.select("default", {...spec, mods: [base, {name: "missing", version: "1.0.0", sha1}]}, {packId: 9});
    assert.equal(other.phase, "acquiring");
    release.resolve();
    await assert.rejects(pending, {status: 409}, call);
  }
});

const large = {icon: "__paint__/graphics/large.png"};
async function iconService(t, items) {
  const f = await installation(t);
  const service = await openService({directory: join(f.dir, "store"),
    run: (_, args, {cwd}) => emitDump(cwd, {recipe: {}, item: items})});
  t.after(() => service.close());
  await service.importInstallation({game: f.game, directory: f.client, executable: f.executable});
  const bytes = await archive(1, {"graphics/large.png": image(Array.from({length: 256 ** 2}, (_, i) => i % 256), 256)});
  const paint = {...f.paint, sha1: hash("sha1", bytes)};
  await service.importMod(paint, [bytes]);
  const {revision} = await service.select("default", {game: f.game, mods: [f.mods[0], paint]});
  const coverage = async () => {
    const {gaps} = await service.status("default");
    return Object.fromEntries(["relay", "map"].map(name => [name, !gaps.some(gap => gap.application === name)]));
  };
  return {...f, service, revision, coverage};
}
const icon = {kind: "icon", category: "item", name: "large"};

test("a preparation failure affects only the output that failed", async t => {
  const f = await iconService(t, {large, pair: {icons: [large, {...large, scale: 0.05}]}});
  const {service, revision, coverage} = f;
  await service.declare("relay", {required: [{...icon, capped: true}]});
  await service.declare("map", {required: [icon]});
  const load = async query => (await service.batch(revision, [query]))[0];
  assert.equal((await service.status("default")).checked, 2);
  const operations = join(f.dir, "store/operations");
  await writeFile(operations, "blocked");
  assert.equal((await load({...icon, capped: true})).gaps.length, 1);
  assert.deepEqual(await coverage(), {relay: false, map: true});
  assert.equal((await load(icon)).image.width, 256);
  assert.deepEqual(await coverage(), {relay: false, map: true});
  await rm(operations);
  assert.equal((await load({...icon, capped: true})).image.width, 64);
  assert.deepEqual(await coverage(), {relay: true, map: true});

  // Keep the prepared layers and block only the new composite.
  const pair = {...icon, name: "pair", capped: true};
  await service.declare("relay", {required: [pair]});
  assert.equal((await load({...pair, layersOnly: true})).gaps.length, 0);
  const blocked = [];
  for (let i = 0; i < 256; i++) {
    const file = join(operations, i.toString(16).padStart(2, "0"));
    await writeFile(file, "blocked", {flag: "wx"}).then(() => blocked.push(file), () => {});
  }
  assert.equal((await load(pair)).gaps[0].role, "icon");
  assert.equal((await load({...pair, layersOnly: true})).gaps.length, 0);
  assert.deepEqual(await coverage(), {relay: false, map: true});
  await Promise.all(blocked.map(file => rm(file)));
  assert.equal((await load(pair)).image.width, 64);
  assert.deepEqual(await coverage(), {relay: true, map: true});
  const [capped, full, again] = await service.batch(revision, [{...icon, capped: true}, icon, {...icon, capped: true}]
    .map(query => ({...query, digest: true})));
  assert.deepEqual([capped, full, again].map(row => row.image.width), [64, 256, 64]);
  assert.equal(capped.digest, again.digest);
  assert.notEqual(capped.digest, full.digest);
});

test("a digest failure lasts until a digest succeeds, unlike the image it describes", async t => {
  const f = await iconService(t, {large});
  const {service, revision, coverage} = f;
  await service.declare("map", {required: [icon]});
  const load = async query => (await service.batch(revision, [query]))[0];
  const operations = join(f.dir, "store/operations");
  await writeFile(operations, "blocked");
  const failed = await load({...icon, digest: true});
  assert.equal(failed.digest, undefined);
  assert.equal(failed.image.width, 256);
  assert.equal((await coverage()).map, false);
  assert.deepEqual((await load(icon)).gaps, []);
  assert.equal((await coverage()).map, false);
  await rm(operations);
  assert.ok((await load({...icon, digest: true})).digest);
  assert.equal((await coverage()).map, true);
  assert.deepEqual(failed.gaps.map(gap => gap.role), ["digest"]);
});

test("a sprite tint rounds each channel without the pixel's alpha", async t => {
  const f = await installation(t);
  const png = new PNG({width: 3, height: 1});
  for (const [i, alpha] of [0, 91, 255].entries()) png.data.set([105, 105, 105, alpha], i * 4);
  await writeFile(join(f.roots.base, "alpha.png"), PNG.sync.write(png));
  const layer = {filename: "__base__/alpha.png", width: 3, height: 1, tint: [0.5, 1, 1]};
  const service = await openService({directory: join(f.dir, "store"), run: (_, args, {cwd}) => emitDump(cwd, {
    item: {}, recipe: {}, furnace: {sample: {animation: {layers: [layer, {...layer, blend_mode: "additive"}]}}}})});
  t.after(() => service.close());
  await service.importInstallation({directory: f.client, executable: f.executable, game: f.game});
  const {revision} = await service.select("default", {game: f.game, mods: [f.mods[0]]});
  const [{gaps, layers}] = await service.batch(revision, [{kind: "sprite", type: "furnace", name: "sample"}]);
  assert.deepEqual(gaps, []);
  assert.deepEqual(layers.map(layer => layer.blend), ["normal", "additive"]);
  for (const {blend, image} of layers) {
    const {data} = PNG.sync.read(await service.image(revision, image.sha256));
    assert.deepEqual([...data], [0, 91, 255].flatMap(alpha => [53, 105, 105, alpha]), blend);
  }
});

test("discovery, coverage and delivery agree on the requested size without decoding", async t => {
  const f = await iconService(t, {
    over: {icons: [large, {...large, scale: 2}]}, // 4096 px at full size, 1024 px when capped
    under: {icons: [large, {...large, scale: 0.0005}]}, // 1 px at full size, nothing when capped
  });
  const {service, revision} = f;
  for (const [capped, usable] of [[true, "over"], [false, "under"]]) {
    const rows = await service.listIcons(revision, "item", {capped});
    assert.deepEqual(rows.filter(row => !row.gaps.length).map(row => row.name), [usable]);
    await service.declare("relay", {required: [{kind: "icon", category: "item", capped}]});
    const {gaps} = await service.status("default");
    assert.deepEqual(gaps.map(gap => [gap.query.name, gap.query.capped]), [[usable === "over" ? "under" : "over", capped]]);
  }
  assert.equal(service.stats().processing.decodes, 0);
  const queries = ["over", "under"].flatMap(name => [true, false].map(capped => ({...icon, name, capped})));
  const results = await service.batch(revision, queries);
  assert.deepEqual(results.map(row => row.image?.width), [64, undefined, undefined, 256]);
});

test("declared rail endings block required coverage and remain visible in optional coverage", async t => {
  const f = await scenario(t);
  const service = await openService({...f.options, run: (binary, args, {cwd}) =>
    emitDump(cwd, {item: {}, recipe: {}, "straight-rail": {rail: {pictures: {render_layers: {}, rail_endings: [{filename: strip}],
      north: {metals: {filename: strip, width: 1, height: 1}}}}}})});
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.select("default", {...f.spec, mods: f.spec.mods.filter(m => m.name !== "paint")});
  const family = {kind: "sprite", type: rail.type};
  const original = {kind: "original", path: strip};
  for (const required of [true, false]) {
    await service.declare("atlas", required ? {required: [family]} : {required: [original], optional: [family]});
    const status = await service.status("default");
    assert.equal(status.ready, !required);
    assert.equal(status.gaps[0].required, required);
    assert.equal(status.gaps[0].missing[0].role, "rail_endings");
    assert.equal(service.stats().processing.decodes, 0);
  }
});

test("the plugin's own leftover lock never blocks it, and a stranger's always does", async t => {
  const {dir} = await installation(t), directory = join(dir, "locked"), program = "embedded.js";
  const open = async () => (await openService({directory, program})).close();
  await open();
  const lock = join(directory, "writer.lock"), left = change => writeFile(lock, JSON.stringify({host: hostname(), id: "x", program, ...change}));
  // A full disk or a power loss can cut the file short, and the old process ID can belong to anything by now.
  for (const text of ["", "{\"host\":"]) {
    await writeFile(lock, text);
    await open();
  }
  await left({pid: process.ppid});
  await open();
  await left({pid: process.ppid, program: "other.js"});
  await assert.rejects(open(), /already in use/);
});

test("a pack is prepared again when another build replaced its client", async t => {
  const {dir} = await installation(t);
  let replaced = false, fail = false, runs = 0;
  const manager = await selections({root: dir}, {
    installation: async () => ({id: "game", builtins: ["base"]}), archive: async () => undefined, repairs: () => [],
    registry: {confirm() {}, async look() {}, async recover() {}, replaced: () => replaced},
  }, {
    async resolve() {
      const revision = String(++runs).repeat(64);
      if (fail) throw new Error("Factorio stopped.");
      return {revision, definitionIdentity: {}};
    },
    open: async () => ({roots: new Map([["core", {source: {}}]])}),
  }, {coverage: async () => ({ready: false, gaps: [], coverage: {state: "untested"}, applications: []})});
  const spec = {game: "2.1.25", mods: [{name: "base", version: "2.1.25"}]}, select = () => manager.select("default", spec, {packId: 1});
  const first = await select();
  assert.equal((await select()).generation, first.generation);
  assert.equal(runs, 1);
  replaced = true;
  assert.equal(manager.pointer("default").outdated, true);
  assert.equal((await manager.retry("default", first.generation)).revision, first.revision, "A retry never changes a revision");
  fail = true;
  const broken = await select();
  assert.notEqual(broken.generation, first.generation);
  assert.deepEqual([broken.phase, broken.revision], ["failed", undefined]);
  // A failure is not mistaken for finished work.
  replaced = fail = false;
  assert.equal((await select()).revision, "3".repeat(64));
  assert.equal(manager.pointer("default").outdated, undefined);
});

test("one unsupported member is reported by name and doesn't hide the rest of its family", async t => {
  const f = await scenario(t), sprite = {filename: strip, width: 1, height: 1};
  const service = await openService({...f.options, run: (binary, args, {cwd}) => emitDump(cwd, {item: {}, recipe: {}, furnace: {
    a: {animation: sprite}, b: {animation: {...sprite, frame_count: 9999}}, c: {animation: sprite}, d: {animation: {...sprite, filename: "__base__/none.png"}},
  }})});
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.select("default", {...f.spec, mods: f.spec.mods.filter(m => m.name !== "paint")});
  await service.declare("atlas", {required: [{kind: "sprite", type: "furnace"}]});
  const {ready, checked, gaps} = await service.status("default");
  assert.deepEqual([ready, checked], [false, 4]);
  assert.deepEqual(gaps.map(({query, missing}) => [query.name, missing.length]), [["b", 1], ["d", 1]]);
  assert.match(gaps[0].missing[0].reason, /animation range.* b$/);
});
