import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {mkdir, readdir, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {Readable} from "node:stream";
import test from "node:test";
import {archive, image, installation, mod, sha, zipFiles} from "../../../test/fixtures/installation.mjs";
import {openSources} from "../../asset-library/offline/sources.js";
import {openStore} from "../src/storage/store.js";
import {sources} from "../src/acquisition/sources.js";
import {tree} from "../src/acquisition/paths.js";

async function setup(t) {
  const fixture = await installation(t);
  const store = await openStore(join(fixture.dir, "storage"));
  const repository = sources(store);
  const register = {directory: fixture.client, executable: fixture.executable, game: fixture.game};
  return {...fixture, store, repository, register};
}

test("one object per distinct file across installations and mods, retained after import paths disappear", async t => {
  const {store, repository, register, client, game, paint, bytes, roots} = await setup(t);
  const a = await repository.importInstallation(register);
  const originals = store.stats.stored;
  assert.equal(a.files, originals);
  assert.equal((await repository.importInstallation({...register, expected: a.id})).id, a.id);
  assert.equal(store.stats.stored, originals);
  const renamed = await archive(33, {"copies/again.png": image([33])});
  const another = {...paint, sha1: hash("sha1", renamed)};
  await repository.importMod(another, Readable.from([renamed]));
  assert.equal(store.stats.stored, originals + 2); // only info.json and data.lua
  await repository.importMod(paint, Readable.from([bytes]));
  assert.equal(store.stats.stored, originals + 3);
  await rm(client, {recursive: true});
  await rm(roots.paint);
  const fresh = sources(await openStore(store.root));
  const base = await fresh.installation(game);
  assert.deepEqual(base.builtins, ["base", "quality"]);
  const shared = base.entries.get("data/base/unused.png");
  assert.equal(shared.sha256, sha(image([33])));
  const other = await fresh.archive(another);
  assert.equal(other.entries.get("copies/again.png").sha256, shared.sha256);
  const plate = (await fresh.archive(paint)).entries.get("graphics/plate.png");
  assert.deepEqual(await store.read(plate), image([77]));
  assert.equal(await store.valid(plate), true);
  await rm(store.path(plate.sha256));
  assert.equal(await store.valid(plate), false);
  await fresh.importMod(paint, Readable.from([bytes]));
  assert.equal(await store.valid(plate), true);
  assert.deepEqual(await readdir(join(store.root, "staging")), []);
});

test("versioned and plain mod folders share one verified tree but cannot mix in one ZIP", async t => {
  const {repository, store, paint, bytes} = await setup(t);
  const first = await repository.importMod(paint, [bytes]);
  const count = store.stats.stored;
  const plain = await archive(77, {}, mod, "paint");
  const pin = {...paint, sha1: hash("sha1", plain)};
  const second = await repository.importMod(pin, [plain]);
  assert.equal(second.id, first.id);
  assert.notEqual(second.sha256, first.sha256);
  assert.equal(store.stats.stored, count);
  const original = (await repository.archive(pin)).entries.get("graphics/plate.png");
  assert.deepEqual(await store.read(original), image([77]));
  const mixed = await zipFiles([["paint/info.json", JSON.stringify(mod)], ["paint_1.0.0/script.lua", "-- unexpected"]]);
  for (const invalid of [mixed, await archive(77, {}, mod, "paint_4.2.0"), await archive(77, {}, mod, "other")]) {
    const bad = {...paint, sha1: hash("sha1", invalid)};
    await assert.rejects(repository.importMod(bad, [invalid]), /archive root/);
    assert.equal(await repository.archive(bad), undefined);
  }
  assert.equal(store.stats.stored, count);
});

test("identity, layout and metadata failures never publish an invalid source", async t => {
  const {store, repository, register, paint, bytes, game, roots} = await setup(t);
  const read = data => Readable.from([data]);
  await assert.rejects(repository.importMod(paint, read(await archive(199))), /checksum/);
  await assert.rejects(repository.importMod({...paint, sha256: "a".repeat(64)}, read(bytes)), /SHA-256/);
  for (const invalid of [await archive(42, {}, {...mod, version: "4.2.0"}),
    await archive(42, {"Graphics/other.png": image([11])})]) {
    const pin = {...paint, sha1: hash("sha1", invalid)};
    await assert.rejects(repository.importMod(pin, read(invalid)), /metadata|Ambiguous/);
    assert.equal(await repository.archive(pin), undefined);
  }
  assert.equal(await repository.archive(paint), undefined);
  for (const path of ["../evil", "ok/../escape", "/root", "c:/root", "CON.ext", "a\\b", "file:stream"]) {
    assert.throws(() => tree().add(path), /source path/);
  }
  await assert.rejects(repository.importInstallation({...register, expected: "a".repeat(64)}), /manifest/);
  await writeFile(join(roots.base, "info.json"), JSON.stringify({name: "other", version: game}));
  await assert.rejects(repository.importInstallation(register), /built-in/);
  assert.equal(await repository.installation(game), undefined);
  assert.equal(store.stats.stored, 0, "Rejected inputs left permanent objects");
  await assert.rejects(repository.importInstallation({...register, directory: store.root}), /overlap/);
  assert.deepEqual(await readdir(join(store.root, "staging")), []);
});

test("a picture is found in a folder, a ZIP and the service, however its ending is written", async t => {
  const {dir, repository, paint, store} = await setup(t), picture = image([12]);
  const bytes = await archive(42, {"graphics/Icon.PNG": picture}), zip = join(dir, "paint.zip"), folder = join(dir, "paint");
  await writeFile(zip, bytes);
  await mkdir(join(folder, "graphics"), {recursive: true});
  await writeFile(join(folder, "graphics", "Icon.PNG"), picture);
  for (const root of [folder, zip]) {
    const opened = openSources({paint: root});
    const found = await opened.readTexture("__paint__/graphics/Icon.PNG").finally(opened.close);
    assert(found?.equals(picture), root);
  }
  const pin = {...paint, sha1: hash("sha1", bytes)};
  await repository.importMod(pin, [bytes]);
  const entry = (await repository.archive(pin)).entries.get("graphics/Icon.PNG");
  assert.deepEqual(entry.png, {width: 1, height: 1});
  assert.deepEqual(await store.read(entry), picture);
});
