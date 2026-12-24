import assert from "node:assert/strict";
import {hash, randomBytes} from "node:crypto";
import {rm} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {PNG} from "pngjs";
import {archive, mod} from "../../../test/fixtures/installation.mjs";
import {attachArtwork} from "../controller/artwork.js";
import {failureLog} from "../controller/failures.js";
import {ArtworkRequest, LibraryStatusRequest} from "../index.js";
import {artworkClient} from "../web/artwork.js";
import {artworkFixture, icon, recorder} from "./artwork-fixture.mjs";

test("the dashboard bridge fetches original chunks once through a control link with no default", async t => {
  const {control, service, http, directory, fields, hooks} = await artworkFixture(t);
  const client = artworkClient(control);
  assert.deepEqual(await client.listSources(), []);
  const large = PNG.sync.write({width: 512, height: 512, data: randomBytes(512 * 512 * 4)});
  const bytes = await archive(3, {"graphics/large.png": large, "broken.png": "bad"});
  const pin = {...mod, sha1: hash("sha1", bytes)};
  const {id} = await service.importMod(pin, [bytes]);
  assert.deepEqual(await client.listSources(), [{id, kind: "mod", ...mod, count: 3}]);
  const {files} = await client.listArtwork(id, {search: "LARGE"});
  assert.equal(files.length, 1);
  const [file] = files;
  assert.equal(http.stats.downloads, 0);
  const result = await client.getSourceOriginal(id, file);
  assert.deepEqual(Buffer.from(result.bytes), large);
  assert.equal(result.browserVerified, true);
  assert.deepEqual(result.work, {reads: 1, definitionRuns: 0, decodes: 0, transforms: 0});
  assert.equal(http.stats.downloads, 1);
  assert.equal(service.stats().storage.sourceReads, 1);
  assert.deepEqual(service.list(), []);
  const {transfer} = await control.send(new ArtworkRequest({action: "open", id, file}));
  assert.ok(transfer);
  await rm(join(directory, "objects", file.sha256.slice(0, 2), file.sha256));
  await assert.rejects(client.getSourceOriginal(id, file), {
    message: "The retained original is missing. Ask an administrator to reimport this source.",
  });
  fields["asset_library.service_url"] = null;
  await hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  await assert.rejects(client.listSources(), {state: "unconfigured", message: /Turn on “Run the Asset Library/});
  fields["asset_library.service_url"] = http.url;
  await hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  const expired = await control.send(new ArtworkRequest({action: "next", transfer, offset: 384 * 1024}));
  assert.match(expired.error, /expired/);
});

test("the dashboard distinguishes a service outage from missing artwork and recovers", async t => {
  const {control, http, fields, hooks} = await artworkFixture(t);
  const client = artworkClient(control);
  fields["asset_library.service_url"] = "http://127.0.0.1:9";
  await hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  await assert.rejects(client.listSources(), {
    message: "The controller could not reach the Asset Library. Check the service and its configured URL.",
  });
  fields["asset_library.service_url"] = http.url;
  await hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  assert.deepEqual(await client.listSources(), []);
});

// Only the transfers matter here, so the service is a stand-in with one picture that needs two messages.
function transfers() {
  let handle, reads = 0, gate;
  const bytes = randomBytes(500 * 1024), file = {path: "a.png", size: bytes.length};
  const client = {async getSourceOriginal() { reads++; await gate; return {bytes}; }};
  const clear = attachArtwork({handle: (type, handler) => { handle = handler; }}, failureLog(recorder().logger), () => client);
  const open = (id, size = file.size) => handle({action: "open", id: "x", file: {...file, size}}, {id});
  const next = (id, {transfer, part}) => handle({action: "next", transfer, offset: Buffer.from(part, "base64").length}, {id});
  return {bytes, open, next, clear, reads: () => reads, hold(promise) { gate = promise; }};
}

test("a file transfer belongs to the user who opened it", async t => {
  const f = transfers();
  t.after(f.clear);
  const first = await f.open(1);
  assert.ok(first.transfer);
  assert.match((await f.next(2, first)).error, /expired/);
  const rest = await f.next(1, first);
  assert.deepEqual(Buffer.concat([first, rest].map(({part}) => Buffer.from(part, "base64"))), f.bytes);
  assert.equal(rest.transfer, undefined);
  assert.match((await f.next(1, first)).error, /expired/, "A finished transfer can't be read again");
});

test("one damaged file is logged once, however often the others work", async t => {
  const {control, service, log} = await artworkFixture(t), read = data => control.send(new ArtworkRequest(data));
  const bytes = await archive(3, {"a.png": icon(1), "b.png": icon(2)});
  const {id} = await service.importMod({...mod, sha1: hash("sha1", bytes)}, [bytes]);
  const {files: [a, b]} = await read({action: "list", id, search: "", offset: 0, limit: 2});
  const {fetch} = globalThis;
  const {mock} = t.mock.method(globalThis, "fetch", async (url, options) =>
    url.includes(a.sha256) ? Response.json({error: "Synthetic"}, {status: 500}) : fetch(url, options));
  for (let i = 0; i < 3; i++) {
    assert.ok((await read({action: "open", id, file: a})).error);
    assert.ok((await read({action: "open", id, file: b})).part);
    assert.ok((await read({action: "sources"})).sources);
  }
  assert.deepEqual(log.splice(0), [["warn", "Asset Library files failed. Synthetic"]]);
  // The service has the same words for a failure of something else. That is news, and so is its end.
  const status = t.mock.method(globalThis, "fetch", async () => Response.json({error: "Synthetic"}, {status: 500})).mock;
  for (let i = 0; i < 3; i++) assert.equal((await control.send(new LibraryStatusRequest({}))).ok, false);
  status.restore();
  assert.ok((await control.send(new LibraryStatusRequest({}))).ok);
  assert.deepEqual(log.splice(0), [["warn", "Asset Library status failed. Synthetic"], ["info", "Asset Library status works again."]]);
  mock.restore();
  assert.ok((await read({action: "open", id, file: a})).part);
  assert.deepEqual(log, [["info", "Asset Library files works again."]]);
});

test("a picture that can't be shown is refused without a failure in the log", async t => {
  const {control, log} = await artworkFixture(t);
  for (const change of [{width: 16384, height: 16384}, {size: 0}, {size: 65 * 1024 ** 2}]) {
    const file = {path: "a.png", sha256: "a".repeat(64), size: 1, width: 1, height: 1, ...change};
    assert.deepEqual(await control.send(new ArtworkRequest({action: "open", id: "b".repeat(64), file})),
      {error: "This picture is too large or too damaged to be shown."});
  }
  assert.deepEqual(log, []);
});

test("the number and size of file transfers are limited, and a finished one makes room", async t => {
  const f = transfers(), opened = Promise.withResolvers();
  t.after(f.clear);
  f.hold(opened.promise);
  // All of them arrive before the first one is read.
  const asked = Array.from({length: 200}, (_, i) => f.open(i));
  opened.resolve();
  const replies = await Promise.all(asked), started = replies.filter(({transfer}) => transfer);
  assert.deepEqual([started.length, f.reads()], [128, 128]);
  assert.ok(replies.every(({transfer, error}) => transfer || /busy/.test(error)));
  assert.match((await f.open(1)).error, /busy/);
  await f.next(replies.indexOf(started[0]), started[0]);
  assert.ok((await f.open(1)).transfer);
  f.clear();
  assert.match((await f.open(1, 128 * 1024 ** 2 + 1)).error, /busy/);
});

test("a changed or truncated control response cannot pass browser verification", async () => {
  const file = {width: 1, height: 1, size: 1, sha256: hash("sha256", "a")};
  const client = artworkClient({send: async () => ({offset: 0, part: "Yg=="})});
  await assert.rejects(client.getSourceOriginal("id", file), /SHA-256/);
  await assert.rejects(client.getSourceOriginal("id", {...file, size: 2}), /Incomplete/);
});
