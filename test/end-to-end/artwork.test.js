import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {chmod, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {archive, image, installation, mod, sha} from "../fixtures/installation.mjs";

async function setup(t) {
  const f = await installation(t);
  const directory = join(f.dir, "library");
  const service = await openService({directory, run: assert.fail});
  const http = await listen(service, {readToken: "reader", adminToken: "admin", controllerToken: "controller"});
  const client = token => AssetLibrary.connectService({url: http.url, token});
  const browser = client("controller"), reader = client("reader");
  t.after(async () => {
    await browser.close();
    await reader.close();
    await http.close();
    await service.close();
  });
  return {...f, directory, service, browser, reader, http};
}

test("browse and verify a mod before any installation, pack, definitions or image work", async t => {
  const {service, browser, http, directory} = await setup(t);
  const png = image([3, 8, 5, 1], 2);
  const bytes = await archive(42, {"graphics/strip #1.PNG": png, "broken.png": "bad"});
  const {id} = await browser.upload({...mod, sha1: hash("sha1", bytes)}, bytes);
  const before = service.stats();
  assert.deepEqual(await browser.listSources(), [{id, kind: "mod", ...mod, count: 3}]);
  const first = await browser.listArtwork(id, {limit: 2});
  assert.equal(first.total, 3);
  assert.equal(first.files.length, 2);
  assert.equal(first.files[0].width, null);
  const page = await browser.listArtwork(id, {offset: 2});
  const entry = {path: "graphics/strip #1.PNG", width: 2, height: 2, size: png.length, sha256: sha(png)};
  assert.deepEqual(page.files, [entry]);
  assert.deepEqual((await browser.listArtwork(id, {search: "STRIP #1"})).files, [entry]);
  assert.equal(http.stats.downloads, 0);
  assert.equal(service.stats().storage.sourceReads, before.storage.sourceReads);
  const result = await browser.getSourceOriginal(id, entry);
  assert.deepEqual(result.bytes, png);
  assert.deepEqual(result.work, {reads: 1, definitionRuns: 0, decodes: 0, transforms: 0});
  assert.equal(service.stats().definitions.runs, 0);
  assert.deepEqual(service.stats().processing, before.processing);
  assert.deepEqual(await browser.list(), []);
  assert.equal(http.stats.downloads, 1);
  // A second check must expose damage even if the client just saw good bytes.
  const object = join(directory, "objects", entry.sha256.slice(0, 2), entry.sha256);
  await chmod(object, 0o600);
  await writeFile(object, Buffer.alloc(png.length));
  await assert.rejects(browser.getSourceOriginal(id, entry), {status: 500});
});

test("only authorized callers can read PNGs from their exact retained tree", async t => {
  const {service, browser, reader, game, client, executable, paint, bytes} = await setup(t);
  assert.deepEqual(await browser.listSources(), []);
  const {id} = await service.importInstallation({directory: client, game, executable});
  const other = await service.importMod(paint, [bytes]);
  const sources = await browser.listSources();
  assert.equal(sources.length, 2);
  assert.equal(sources.find(s => s.id === id).kind, "installation");
  const {files: [entry]} = await browser.listArtwork(id);
  assert.equal(entry.path, "data/base/unused.png");
  assert.deepEqual((await browser.getSourceOriginal(id, entry)).bytes, image([33]));
  await assert.rejects(reader.listSources(), {status: 403});
  await assert.rejects(reader.listArtwork(id), {status: 403});
  await assert.rejects(reader.getSourceOriginal(id, entry), {status: 403});
  await assert.rejects(browser.getSourceOriginal(other.id, entry), /original/i);
  for (const path of ["../" + entry.path, "test-client", "data/core/info.json"]) {
    await assert.rejects(browser.getSourceOriginal(id, {...entry, path}), /original/i);
  }
  await assert.rejects(browser.getSourceOriginal(id, {...entry, sha256: sha("other")}), /original/i);
  await assert.rejects(browser.getSourceOriginal(id, {...entry, size: 1}), /original/i);
  await assert.rejects(browser.getSourceOriginal(id, {...entry, width: 9}), /dimensions/);
  await assert.rejects(browser.listArtwork(id, {limit: -1}));
});
