import assert from "node:assert/strict";
import fs, {createReadStream} from "node:fs";
import fsPromises, {readFile, rm, writeFile} from "node:fs/promises";
import {syncBuiltinESMExports} from "node:module";
import {connect} from "node:net";
import {join} from "node:path";
import {Writable} from "node:stream";
import test from "node:test";
import {listen, openService} from "../src/index.js";
import {answer, describe, Refusal} from "../src/refusal.js";
import {archive, art, sha} from "../../../test/fixtures/installation.mjs";
import {item, scenario, strip} from "../../../test/fixtures/lifecycle.mjs";

async function setup(t) {
  const f = await scenario(t), service = await openService(f.options), lines = [];
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, createReadStream(f.roots.paint));
  const {revision} = await service.select("default", f.spec);
  const http = await listen(service, {readToken: "reader", adminToken: "private-token", log: line => lines.push(line)});
  t.after(async () => {
    await http.close();
    await service.close();
  });
  async function send(method, path, value) {
    const raw = value === undefined || Buffer.isBuffer(value) || typeof value === "string";
    const reply = await fetch(http.url + "/v1/" + path, {method, body: raw ? value : JSON.stringify(value),
      headers: {authorization: "Bearer private-token", "content-type": Buffer.isBuffer(value) ? "application/zip" : "application/json"}});
    return [reply.status, reply.headers.get("content-type") === "application/json" ? (await reply.json()).error : undefined];
  }
  return {...f, service, revision, lines, send, url: http.url};
}

test("a refused request says what is wrong with it, and is never logged as a fault", async t => {
  const f = await setup(t), {revision, spec, send} = f, none = "a".repeat(64);
  const batch = "revisions/" + revision + "/batch", {id} = (await f.service.listSources())[0];
  const upload = "archives/" + f.paint.sha1 + "?name=paint&version=1.0.0";
  for (const [status, reason, ...request] of [
    [400, /Invalid JSON/, "POST", "inspect", "{"], [400, /object or array/, "POST", "inspect", "null"],
    [400, /object or array/, "POST", batch, "7"], [400, /specification/, "POST", "selections/x", {}],
    [400, /mod pin/, "POST", "inspect", {...spec, mods: [null]}], [400, /exact game/, "POST", "inspect", {...spec, game: "2.1"}],
    [400, /startup/, "POST", "selections/x", {spec: {...spec, settings: "bad"}}], [400, /selection or application name/, "GET", "selections/%20"],
    [400, /Invalid address/, "GET", "selections/%E0%A4%A"], [400, /batch size/, "POST", batch, []], [400, /asset kind/, "POST", batch, [null]],
    [400, /texture path/, "POST", batch, [{kind: "original", path: "__base__/../secret.png"}]], [400, /texture path/, "POST", batch, [{kind: "original"}]],
    [400, /Invalid revision/, "POST", "revisions/x/batch", [item]], [404, /Unknown revision/, "POST", "revisions/" + none + "/batch", [item]],
    [404, /Unknown selection/, "POST", "selections/x/retry", {generation: "x"}], [409, /changed/, "POST", "selections/default/retry", {generation: "x"}],
    [404, /Unknown source/, "GET", "sources/" + none + "/artwork"], [400, /artwork page/, "GET", "sources/" + id + "/artwork?limit=x"],
    [404, /Original PNG/, "GET", "sources/" + id + "/originals/" + none + "?path=x.png&size=1"],
    [404, /prepared image/, "GET", "revisions/" + revision + "/images/" + none], [404, /Missing original/, "GET", "revisions/" + revision + "/images/" + none + "?original=__base__/none.png"],
    [400, /mismatch/, "GET", "revisions/" + revision + "/images/" + none + "?original=" + strip],
    [400, /checksum/, "PUT", upload, Buffer.from("not a mod")], [400, /requirements/, "PUT", "applications/x", {required: 1}],
    [400, /switched off/, "POST", "clients", {}],
  ]) {
    const [seen, message] = await send(...request);
    assert.equal(seen, status, request.slice(0, 2).join(" ") + ": " + message);
    assert.match(message, reason);
  }
  assert.deepEqual(f.lines, []);
});

test("an archive that can't be read is refused, whatever is broken in it", async t => {
  const f = await setup(t), whole = await archive(120), pin = bytes => ({name: "paint", version: "1.0.0", sha1: sha(bytes, "sha1")});
  const large = await archive(120, {"info.json": Buffer.alloc(1024 ** 2 + 1, " ")});
  const damaged = Buffer.from(whole);
  damaged.fill(0xff, 60, 90);
  for (const bytes of [Buffer.from("not a zip"), whole.subarray(0, whole.length - 40), damaged, large]) {
    await assert.rejects(f.service.importMod(pin(bytes), [bytes]), error => error instanceof Refusal && error.status === 400);
  }
});

test("a fault is the library's own, and its cause is logged without private details", async t => {
  const f = await setup(t), {send, revision, options, lines} = f, real = fsPromises.readFile;
  const batch = ["POST", "revisions/" + revision + "/batch", [{kind: "original", path: art}]];
  assert.equal((await send(...batch))[0], 200);
  let code = "EMFILE";
  t.mock.method(fsPromises, "readFile", async (file, ...rest) => {
    if (code && String(file).includes("objects")) throw Object.assign(new Error(code + ": failed, open '" + file + "'"), {code, syscall: "open", path: file});
    return real(file, ...rest);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const {id} = (await f.service.listSources()).find(({kind}) => kind === "installation");
  const [file] = (await f.service.listArtwork(id)).files, original = ["GET", "sources/" + id + "/originals/" + file.sha256 + "?" + new URLSearchParams({path: file.path, size: file.size})];
  for (let i = 0; i < 3; i++) assert.deepEqual(await send(...original), [503, "The Asset Library couldn't do this right now. Try again shortly."]);
  assert.equal(lines.length, 1, "The same fault is logged once");
  assert.match(lines[0], /GET sources 503\. EMFILE open/);
  code = "EACCES";
  assert.deepEqual(await send(...original), [500, "The Asset Library failed. Its log says why."]);
  code = undefined;
  assert.equal((await send(...original))[0], 200);
  // The file is there, but somebody changed it.
  const object = join(options.directory, "objects", file.sha256.slice(0, 2), file.sha256), bytes = await readFile(object);
  await rm(object, {force: true});
  await writeFile(object, Buffer.alloc(bytes.length));
  assert.equal((await send(...original))[0], 500);
  assert.match(lines.at(-1), /500\. Damaged original object \(store\.js:\d+\)/);
  assert(!lines.join().includes("private-token") && !lines.join().includes(options.directory) && !lines.join().includes(file.path));
});

test("an unforeseen error is a fault, and its log line hides addresses and folders", () => {
  assert.equal(answer(new TypeError("x is not a function")).status, 500);
  assert.equal(answer(Object.assign(new Error("full"), {code: "ENOSPC"})).status, 503);
  // A status on any other error doesn't make it a refusal.
  assert.equal(answer(Object.assign(new Error("odd"), {status: 400})).status, 500);
  const cause = Object.assign(new Error("ENOENT: no such file, open '/home/me/x'"), {code: "ENOENT", syscall: "open"});
  // A bad sector doesn't pass by itself, so one picture may not hold up the others.
  assert.equal(answer(Object.assign(new Error("bad sector"), {code: "EIO"})).status, 500);
  const spawned = Object.assign(new Error("spawn /home/me/factorio ENOENT"), {code: "ENOENT", syscall: "spawn /home/me/factorio"});
  assert.match(describe(spawned), /^ENOENT spawn \(/);
  assert.match(describe(new Error("Command failed: C:\\Program Files\\x.exe --config C:\\Users\\John Smith\\a.ini")), /^Command failed \(/);
  assert.match(describe(new Error("No access to C:\\Users\\John Smith\\a.ini")), /^No access to <path> \(/);
  const loop = new Error("Loop");
  loop.cause = loop;
  assert.match(describe(loop), /^Loop/);
  const text = describe(new Error("Failed at https://factorio.com/get?token=abc in 'C:\\Users\\me\\a b.zip' and /srv/games/x\nsecret", {cause}));
  assert.match(text, /^Failed at <address> in <path> and <path> \(faults\.test\.js:\d+\)\. Cause: ENOENT open/);
  assert(!/token|Users|srv|home|secret/.test(text), text);
});

test("a full disk during a large upload is logged, and a caller who hangs up is not", async t => {
  const f = await setup(t), {lines, paint} = f, address = "/v1/archives/" + paint.sha1 + "?name=paint&version=1.0.0";
  t.mock.method(fs, "createWriteStream", () => new Writable({write: (chunk, encoding, done) =>
    done(Object.assign(new Error("ENOSPC: no space left on device, write"), {code: "ENOSPC", syscall: "write"}))}));
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  // The disk fails while most of the file is still on its way.
  const socket = connect(new URL(f.url).port, "127.0.0.1");
  t.after(() => socket.destroy());
  socket.on("error", () => {});
  const head = "PUT " + address + " HTTP/1.1\r\nhost: x\r\nauthorization: Bearer private-token\r\ncontent-type: application/zip\r\ncontent-length: 5000000\r\n\r\n";
  socket.write(head);
  socket.write(Buffer.alloc(200_000));
  await t.waitFor(() => assert.match(lines.join(), /PUT archives 503\. ENOSPC write/), {timeout: 5000});
  lines.length = 0;
  t.mock.restoreAll();
  syncBuiltinESMExports();
  const quitter = connect(new URL(f.url).port, "127.0.0.1");
  quitter.on("error", () => {});
  quitter.write(head);
  quitter.write(Buffer.alloc(200_000));
  const staged = async () => (await fsPromises.readdir(join(f.options.directory, "staging"))).length;
  await t.waitFor(async () => assert.equal(await staged(), 1), {timeout: 5000});
  quitter.resetAndDestroy();
  await t.waitFor(async () => assert.equal(await staged(), 0), {timeout: 5000});
  assert.deepEqual(lines, []);
});
