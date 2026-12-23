import assert from "node:assert/strict";
import {createReadStream} from "node:fs";
import {chmod, readFile, readdir, rm, stat, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {archive, emitDump, image, installation, sha} from "../../../test/fixtures/installation.mjs";
import {openStore} from "../src/storage/store.js";
import {sources} from "../src/acquisition/sources.js";
import {definitions} from "../src/definitions/resolve.js";
import {inventory, parseSpec} from "../src/packs/spec.js";

function settings(index) {
  return Buffer.from([2, 0, 1, 0, 25, 0, 0, 0, 0, index]).toString("base64");
}

async function setup(t) {
  const {dir, client, roots, executable, paint, game, mods} = await installation(t);
  const store = await openStore(join(dir, "storage"));
  const library = sources(store);
  const spec = parseSpec({game, mods});
  assert.deepEqual((await inventory(library, spec)).missing, [{kind: "installation", game}, {kind: "archive", ...paint}]);
  await library.importInstallation({game, directory: client, executable});
  await library.importMod(paint, createReadStream(roots.paint));
  await writeFile(roots.paint, await archive(199));
  await rm(client, {recursive: true});
  return {spec, store, library, verified: await inventory(library, spec)};
}

test("run from retained files, share views, isolate settings and recover a pinned definition after restart", async t => {
  const {spec, store, library, verified} = await setup(t);
  const work = new Set(), observed = new Set();
  const run = async (binary, args, {cwd}) => {
    work.add(cwd);
    const file = join(cwd, "mods/paint_1.0.0/graphics/plate.png");
    const actual = await stat(file, {bigint: true});
    assert.equal(actual.ino, (await stat(store.path(sha(image([77]))), {bigint: true})).ino);
    assert.equal(actual.mode & 0o222n, 0n);
    assert.deepEqual(await readFile(file), image([77]));
    assert.equal(await readFile(binary, "utf8"), "offline test executable");
    assert.equal(args.at(-1), "--dump-data");
    assert.deepEqual(JSON.parse(await readFile(join(cwd, "mods/mod-list.json"))).mods,
      [{name: "base", enabled: true}, {name: "quality", enabled: false}, {name: "paint", enabled: true}]);
    observed.add((await readFile(join(cwd, "mods/mod-settings.dat"))).at(-1));
    await emitDump(cwd);
  };
  const resolver = definitions(store, library, {run});
  const [a, b, c] = await Promise.all([1, 2, 1].map(index =>
    resolver.resolve({...spec, settings: settings(index)}, verified)));
  assert.equal(a.revision, c.revision);
  assert.notEqual(a.revision, b.revision);
  assert.deepEqual(observed, new Set([1, 2]));
  assert.equal(work.size, 2);
  for (const cwd of work) await assert.rejects(stat(cwd), {code: "ENOENT"});
  assert.equal(resolver.stats.links, verified.game.files.length + verified.mods[0].files.length);
  assert.equal(resolver.stats.joined, 1);
  const views = join(store.root, "views");
  assert.equal((await readdir(views)).length, 2);
  await rm(views, {recursive: true, force: true});
  const restarted = definitions(store, sources(store), {run: () => assert.fail("reran Factorio")});
  const pinned = await restarted.open(a.revision);
  assert.equal(pinned.revision, a.revision);
  assert.deepEqual(pinned.prototypes, a.prototypes);
  assert.equal(restarted.stats.hits, 1);
  assert.equal(restarted.stats.workspaces, 0);
  await assert.rejects(stat(views), {code: "ENOENT"});
});

test("an edit through a read-only view alias must be detected before a new definition run", async t => {
  const {spec, store, library, verified} = await setup(t);
  const resolver = definitions(store, library, {run: (_, args, {cwd}) => emitDump(cwd)});
  await resolver.resolve(spec, verified);
  const file = join(store.root, "views", verified.mods[0].id, "graphics/plate.png");
  const bytes = await readFile(file);
  const original = sha(bytes);
  const reads = store.stats.integrityReads;
  bytes[0] ^= 1;
  await chmod(file, 0o600);
  await writeFile(file, bytes);
  await chmod(file, 0o444);
  await assert.rejects(resolver.resolve({...spec, settings: settings(1)}, verified), /damaged source/);
  assert.ok(store.damaged.has(original));
  assert.equal(store.stats.integrityReads, reads + 1);
  assert.equal(resolver.stats.runs, 1);
});

test("only full clients including Steam can publish a service revision", async t => {
  const {spec, store, library, verified} = await setup(t);
  const resolve = edition => definitions(store, library, {run: async (_, args, {cwd}) => {
    await emitDump(cwd);
    const file = join(cwd, "factorio-current.log");
    await writeFile(file, (await readFile(file, "utf8")).replace("full", edition));
  }}).resolve(spec, verified);
  for (const edition of ["headless", "win64, demo", "win64, steam, demo", "win64, unknown"]) {
    await assert.rejects(resolve(edition), /full Factorio client/);
  }
  const result = await resolve("win64, steam, space-age");
  assert.equal(result.definitionIdentity.build, 88022);
});

test("failed jobs are retryable and an incompatible build or duplicate selection fails closed", async t => {
  const {spec, store, library, verified} = await setup(t);
  let runs = 0;
  const resolver = definitions(store, library, {run: async (_, args, {cwd}) => {
    if (++runs === 1) throw new Error("interrupted");
    await emitDump(cwd);
  }});
  await assert.rejects(resolver.resolve(spec, verified), /interrupted/);
  await assert.rejects(resolver.resolve({...spec, build: 5}, verified), /build/);
  assert.equal((await resolver.resolve({...spec, build: 88022}, verified)).definitionIdentity.build, 88022);
  assert.equal(runs, 2);
  assert.throws(() => parseSpec({...spec, mods: [...spec.mods, spec.mods[0]]}), /duplicate/);
  assert.throws(() => parseSpec({...spec, settings: "wrong"}), /startup/);
});
