import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {once} from "node:events";
import {chmodSync} from "node:fs";
import fsPromises, {cp, mkdir, readFile, readdir, rename, rm, utimes, writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {join} from "node:path";
import test from "node:test";
import {setTimeout as wait} from "node:timers/promises";
import {describeMount} from "../src/acquisition/storage.js";
import {listen, openService} from "../src/index.js";
import {readRecord, writeRecord} from "../src/storage/store.js";
import {base, emitDump, game, installation, sha} from "../../../test/fixtures/installation.mjs";
import {failing, replace} from "./faulty.mjs";

const windows = process.platform === "win32";
const supported = ["win32-x64", "linux-x64"].includes(process.platform + "-" + process.arch);
const name = "factorio-space-age_" + (windows ? "win_" : "linux_") + game + (windows ? ".zip" : ".tar.xz");
const account = {username: "engineer", token: "private-token"};
const wanted = {version: game, edition: "expansion", ...account};
const selection = "clusterio.default";
const spec = {game, mods: [base, {name: "quality", version: game}]};

// Pack a generated client the way Factorio does, in one top folder, and serve it like factorio.com.
async function site(t, {respond, sums, settleMs = 20} = {}) {
  const f = await installation(t);
  const folder = join(f.dir, "Factorio_" + game);
  await rename(f.client, folder);
  const bin = join(folder, "bin", "x64");
  await mkdir(bin, {recursive: true});
  await rename(join(folder, "test-client"), join(bin, windows ? "factorio.exe" : "factorio"));
  const archive = join(f.dir, name);
  execFileSync(windows ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar",
    [windows ? "-acf" : "-cJf", archive, "-C", f.dir, "Factorio_" + game]);
  const bytes = await readFile(archive);
  const requests = [];
  const server = createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");
    requests.push({path: url.pathname, query: Object.fromEntries(url.searchParams), range: request.headers.range});
    if (url.pathname === "/download/sha256sums/") return response.end((sums ?? sha(bytes)) + "  " + name + "\n");
    const files = requests.filter(row => row.path.startsWith("/get-download/"));
    if (respond?.({request, response, bytes, attempt: files.length})) return;
    response.writeHead(200, {"content-type": "application/octet-stream", "content-length": bytes.length});
    response.end(bytes);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const clientRoot = join(f.dir, "clients");
  await mkdir(clientRoot);
  const options = {directory: join(f.dir, "private"), clientRoot, clientDownloads: true, retryMs: 5, settleMs, recheckMs: 0,
    factorioUrl: "http://127.0.0.1:" + server.address().port, run: (_, __, {cwd}) => emitDump(cwd, {item: {}, recipe: {}})};
  const api = await openService(options);
  t.after(() => api.close());
  const settled = () => t.waitFor(() => {
    const {current} = api.dashboard().downloads;
    assert(["ready", "failed"].includes(current?.phase), current?.phase);
    return current;
  }, {interval: 5, timeout: 20_000});
  return {...f, api, options, bytes, requests, clientRoot, settled};
}

async function contents(directory) {
  const files = (await readdir(directory, {recursive: true, withFileTypes: true})).filter(entry => entry.isFile());
  return Promise.all(files.map(entry => readFile(join(entry.parentPath, entry.name), "utf8")));
}

test("a missing client is downloaded, verified and used by the waiting pack", {skip: !supported}, async t => {
  const f = await site(t);
  const waiting = await f.api.select(selection, spec, {packId: 1});
  assert.equal(waiting.phase, "acquiring");
  const before = f.api.dashboard();
  const {storage, ...idle} = before.downloads;
  assert.deepEqual(idle, {blocked: null, problem: null, current: null});
  assert.equal(storage.path, f.clientRoot);
  assert(storage.freeBytes > 0);
  assert.deepEqual(before.prepared, []);
  assert.equal(before.missingClients[0].edition, "expansion");
  assert.equal(f.api.downloadClient(wanted).current.phase, "downloading");
  assert.equal((await f.settled()).reason, null);
  const {clients, missingClients, downloads} = f.api.dashboard();
  assert.deepEqual(missingClients, []);
  assert.equal(clients[0].verification, "verified");
  assert.equal(clients[0].location, join(f.clientRoot, game));
  assert.equal(downloads.current.received, f.bytes.length);
  assert.equal(downloads.current.total, f.bytes.length);
  assert.deepEqual(f.requests.at(-1).query, account);
  assert.deepEqual(await readdir(f.clientRoot), [game]);
  // The same request a controller repeats while its pack waits.
  assert.equal((await f.api.select(selection, spec, {packId: 1})).phase, "resolved");
  assert.throws(() => f.api.downloadClient(wanted), /already installed/);
  const [prepared, ...others] = f.api.dashboard().prepared;
  assert.deepEqual([prepared.packId, prepared.version, prepared.requestKey, others], [1, game, f.api.dashboard().requestKey, []]);
  for (const directory of [f.options.directory, f.clientRoot]) {
    for (const text of await contents(directory)) assert(!text.includes(account.token));
  }
  await f.api.close();
  const again = await openService(f.options);
  t.after(() => again.close());
  assert.equal(again.dashboard().clients[0].verification, "verified");
});

test("an interrupted download continues from where it stopped", {skip: !supported}, async t => {
  const f = await site(t, {respond({request, response, bytes, attempt}) {
    const half = bytes.length >> 1;
    if (attempt === 1) {
      response.writeHead(200, {"content-length": bytes.length});
      response.write(bytes.subarray(0, half));
      setTimeout(() => response.destroy(), 100);
      return true;
    }
    const start = Number(/^bytes=(\d+)-$/.exec(request.headers.range)?.[1] ?? 0);
    response.writeHead(206, {"content-length": bytes.length - start});
    response.end(bytes.subarray(start));
    return true;
  }});
  f.api.downloadClient(wanted);
  assert.equal((await f.settled()).phase, "ready");
  const [, second, ...rest] = f.requests.filter(row => row.path.startsWith("/get-download/"));
  assert.match(second.range, /^bytes=[1-9]\d*-$/);
  assert.deepEqual(rest, []);
});

test("a refused account, an unknown version and a wrong checksum install nothing", {skip: !supported}, async t => {
  const reply = (status, type = "text/plain") => ({response}) => {
    response.writeHead(status, {"content-type": type});
    response.end("no");
    return true;
  };
  for (const [options, reason] of [
    [{respond: reply(200, "text/html; charset=utf-8")}, /Invalid username or token/],
    [{respond: reply(403)}, /Invalid username or token/],
    [{respond: reply(404)}, /doesn't offer this version/],
    [{respond: reply(429)}, /limiting requests/],
    [{respond: reply(503)}, /kept being interrupted/],
    [{sums: "0".repeat(64)}, /published checksum/],
  ]) {
    const f = await site(t, options);
    f.api.downloadClient(wanted);
    const job = await f.settled();
    assert.equal(job.phase, "failed");
    assert.match(job.reason, reason);
    assert.deepEqual(f.api.dashboard().clients, []);
    assert(!(await readdir(f.clientRoot)).includes(game));
    assert(!JSON.stringify(f.api.dashboard()).includes(account.token));
  }
});

test("an account is tested without downloading or storing anything", {skip: !supported}, async t => {
  let answer = 206;
  const f = await site(t, {respond({response}) {
    response.writeHead(answer, {"content-type": answer === 200 ? "text/html" : "application/octet-stream"});
    response.end("x");
    return true;
  }});
  assert.deepEqual(await f.api.checkAccount(wanted), {ok: true, reason: null, refused: false});
  assert.deepEqual([f.requests.length, f.requests[0].range, f.requests[0].query], [1, "bytes=0-0", account]);
  for (const [status, reason] of [[200, /Invalid username or token/], [403, /Invalid username or token/], [404, /doesn't offer/], [429, /limiting/], [503, /couldn't reach/]]) {
    answer = status;
    const result = await f.api.checkAccount(wanted);
    assert.deepEqual([result.ok, result.refused], [false, [200, 403].includes(status)], "Only a denied account is refused");
    assert.match(result.reason, reason);
    assert(!JSON.stringify(result).includes(account.token));
  }
  await assert.rejects(f.api.checkAccount({...wanted, token: ""}), /required/);
  assert.equal(f.api.dashboard().downloads.current, null);
  assert.deepEqual(await readdir(f.clientRoot), []);
  const http = await listen(f.api, {readToken: "reader", controllerToken: "controller"});
  t.after(() => http.close());
  const denied = await fetch(http.url + "/v1/account", {method: "POST", body: JSON.stringify(wanted),
    headers: {authorization: "Bearer reader", "content-type": "application/json"}});
  assert.equal(denied.status, 403);
});

test("an account without Space Age works, and only a Space Age download says so", {skip: !supported}, async t => {
  const f = await site(t, {respond({request, response}) {
    const denied = request.url.includes("/expansion/");
    response.writeHead(denied ? 403 : 206);
    response.end("x");
    return true;
  }});
  assert.deepEqual(await f.api.checkAccount(wanted), {ok: true, reason: null, refused: false});
  f.api.downloadClient(wanted);
  const {phase, reason} = await f.settled();
  assert.deepEqual([phase, reason], ["failed", "This account doesn't own Space Age, which this mod pack needs."]);
});

test("a pack without Space Age still gets it when the account owns it, so one folder serves every pack", {skip: !supported}, async t => {
  for (const owned of [true, false]) {
    const f = await site(t, {respond({request, response}) {
      if (owned || !request.url.includes("/expansion/")) return false;
      response.writeHead(403).end();
      return true;
    }});
    f.api.downloadClient({...wanted, edition: "alpha"});
    // This site only publishes the Space Age archive.
    const {phase, edition, reason} = await f.settled();
    assert.deepEqual([phase, edition, reason], owned ? ["ready", "expansion", null] : ["failed", "alpha", "Factorio.com doesn't list this version."]);
  }
});

test("a removed client can be downloaded again as another build", {skip: !supported}, async t => {
  const f = await site(t);
  f.api.downloadClient(wanted);
  await f.settled();
  assert.equal((await f.api.select(selection, spec, {packId: 1})).phase, "resolved");
  await f.api.close();
  const file = join(f.options.directory, "clients.json"), [row] = await readRecord(file);
  await writeRecord(file, [{...row, manifest: "a".repeat(64)}]);
  await rm(join(f.clientRoot, game), {recursive: true});
  const again = await openService(f.options);
  t.after(() => again.close());
  assert.equal(again.dashboard().clients[0].verification, "missing");
  again.downloadClient(wanted);
  await t.waitFor(() => assert.equal(again.dashboard().downloads.current.phase, "ready"), {interval: 5, timeout: 20_000});
  const [client, ...others] = again.dashboard().clients;
  assert.deepEqual([client.verification, client.manifest, others], ["verified", row.manifest, []]);
});

test("a download that can't be unpacked leaves nothing behind", {skip: !supported}, async t => {
  const broken = Buffer.from("not an archive");
  const f = await site(t, {sums: sha(broken), respond({response}) {
    response.writeHead(200, {"content-length": broken.length}).end(broken);
    return true;
  }});
  const old = join(f.clientRoot, ".download-2.0.1-alpha"), before = new Date(Date.now() - 2 * 60 * 60_000);
  await mkdir(old);
  await utimes(old, before, before);
  // Another library that shares the folder is downloading this one.
  await mkdir(join(f.clientRoot, ".download-2.0.2-alpha"));
  await mkdir(join(f.clientRoot, ".something-else"));
  f.api.downloadClient(wanted);
  assert.equal((await f.settled()).phase, "failed");
  assert.deepEqual(await readdir(f.clientRoot), [".download-2.0.2-alpha", ".something-else"]);
});

test("a controller manages its default and the exports named after it, and nothing else", async t => {
  const f = await site(t), http = await listen(f.api, {readToken: "reader", controllerToken: "controller"});
  t.after(() => http.close());
  const send = async (name, token = "controller") => (await fetch(http.url + "/v1/selections/" + encodeURIComponent(name), {method: "POST",
    body: JSON.stringify({spec, packId: 1}), headers: {authorization: "Bearer " + token, "content-type": "application/json"}})).status;
  const own = ["clusterio.default", "clusterio.default:" + game + ":1"];
  assert.deepEqual(await Promise.all([...own, "clusterio.defaults", "clusterio", "atlas:1"].map(name => send(name))), [200, 200, 403, 403, 403]);
  assert.equal(await send(own[1], "reader"), 403);
  await f.api.select("clusterio.defaults", spec, {packId: 2});
  const seen = f.api.dashboard("clusterio.default").exports.map(({packId, version}) => version + "/" + packId);
  assert.deepEqual(seen, [game + "/1", game + "/1"], "Another selection stays private");
});

test("a client installed by another program is noticed once it is complete", {skip: !supported}, async t => {
  const f = await site(t);
  const target = join(f.clientRoot, game), program = join("bin", "x64", windows ? "factorio.exe" : "factorio");
  await cp(join(f.dir, "Factorio_" + game), target, {recursive: true});
  await rename(join(target, program), join(f.dir, "program"));
  assert.equal((await f.api.select(selection, spec, {packId: 1})).phase, "acquiring");
  assert.deepEqual(f.api.dashboard().clients, []);
  await rename(join(f.dir, "program"), join(target, program));
  assert.equal((await f.api.select(selection, spec, {packId: 1})).phase, "resolved");
  assert.equal(f.api.dashboard().clients[0].location, target);
  assert.deepEqual(f.requests, []);
});

test("a client that is still being copied is looked at again when it is complete", {skip: !supported}, async t => {
  const f = await site(t, {settleMs: 400}), source = join(f.dir, "Factorio_" + game), target = join(f.clientRoot, game);
  await cp(join(source, "bin"), join(target, "bin"), {recursive: true});
  // It grows for as long as the library looks, so nothing is read yet.
  let looking = true, parts = 0;
  const first = f.api.select(selection, spec, {packId: 1}).finally(() => { looking = false; });
  while (looking) {
    await writeFile(join(target, "part-" + parts++), "");
    await wait(5);
  }
  assert.equal((await first).phase, "acquiring");
  assert.deepEqual(f.api.dashboard().clients, []);
  for (let i = 0; i < parts; i++) await rm(join(target, "part-" + i));
  // Stopped halfway, it is refused, and read again once more files arrive.
  assert.equal((await f.api.select(selection, spec, {packId: 1})).phase, "acquiring");
  assert.equal(f.api.dashboard().clients[0].verification, "rejected");
  await cp(join(source), target, {recursive: true, filter: path => !path.startsWith(join(source, "bin"))});
  assert.equal((await f.api.select(selection, spec, {packId: 1})).phase, "resolved");
});

test("a volume, a folder and a container's own files are told apart", () => {
  const root = "/", row = (root, point, type = "ext4") => `1 2 8:1 ${root} ${point} rw - ${type} /dev/sda1 rw`;
  const container = row(root, "/", "overlay"), id = "a".repeat(64);
  for (const [mounts, kind, name] of [
    [[container], "container", null],
    [[container, row("/var/lib/docker/volumes/factorio-client/_data", "/clients")], "volume", "factorio-client"],
    [[container, row("/var/lib/docker/volumes/" + id + "/_data", "/clients")], "unnamed", null],
    [[container, row("/srv/factorio", "/clients")], "folder", null],
    [[container, row("/var/lib/docker/volumes/other/_data", "/client")], "container", null],
    [[row(root, "/")], "folder", null],
    [[], "folder", null],
  ]) assert.deepEqual(describeMount(mounts.join("\n"), "/clients"), {kind, name});
});

test("a failed download can be tried again", {skip: !supported}, async t => {
  const f = await site(t, {respond({response, attempt}) {
    if (attempt > 1) return false;
    response.writeHead(403);
    response.end();
    return true;
  }});
  f.api.downloadClient(wanted);
  assert.equal((await f.settled()).phase, "failed");
  f.api.downloadClient(wanted);
  assert.equal((await f.settled()).phase, "ready");
});

test("an existing folder is left alone", {skip: !supported}, async t => {
  const f = await site(t);
  const keep = join(f.clientRoot, game, "save.zip");
  await mkdir(join(f.clientRoot, game));
  await writeFile(keep, "mine");
  f.api.downloadClient(wanted);
  assert.match((await f.settled()).reason, /already exists/);
  assert.equal(await readFile(keep, "utf8"), "mine");
  assert.deepEqual(f.requests, []);
});

test("downloads are off by default and only the controller or an administrator can start one", async t => {
  const f = await site(t);
  await f.api.close();
  const api = await openService({...f.options, clientDownloads: false});
  t.after(() => api.close());
  assert.match(api.dashboard().downloads.blocked, /switched off/);
  assert.throws(() => api.downloadClient(wanted), /switched off/);
  const http = await listen(api, {readToken: "reader", controllerToken: "controller"});
  t.after(() => http.close());
  const post = token => fetch(http.url + "/v1/clients", {method: "POST", body: JSON.stringify(wanted),
    headers: {authorization: "Bearer " + token, "content-type": "application/json"}});
  assert.equal((await post("reader")).status, 403);
  const reply = await post("controller");
  assert.equal(reply.status, 400);
  assert.match((await reply.json()).error, /switched off/);
});

test("closing the service stops a download and keeps the part that arrived", {skip: !supported}, async t => {
  const f = await site(t, {respond({response, bytes}) {
    response.writeHead(200, {"content-length": bytes.length});
    response.write(bytes.subarray(0, 300));
    return true;
  }});
  assert(f.bytes.length > 300);
  f.api.downloadClient(wanted);
  await t.waitFor(() => assert.equal(f.api.dashboard().downloads.current.received, 300));
  await f.api.close();
  assert.deepEqual(await readdir(f.clientRoot), [".download-" + game + "-expansion"]);
});

// Forbid adding anything to an empty folder, the way each system does it. It can still be deleted.
function lock(folder) {
  const icacls = (...args) => execFileSync(join(process.env.SystemRoot, "System32", "icacls.exe"), [folder, ...args], {stdio: "ignore"});
  if (windows) icacls("/deny", "*S-1-1-0:(WD,AD)");
  else chmodSync(folder, 0o555);
  return () => windows ? icacls("/remove:d", "*S-1-1-0") : chmodSync(folder, 0o755);
}

test("a client folder that can't be written is refused before anything is downloaded", {skip: !supported || process.getuid?.() === 0}, async t => {
  const f = await site(t);
  await f.api.close();
  const unlock = lock(f.clientRoot), api = await openService(f.options);
  t.after(() => api.close());
  const {problem, blocked} = api.dashboard().downloads;
  assert.deepEqual([problem, blocked], ["read_only", "The library can't write to its client folder."]);
  assert.throws(() => api.downloadClient(wanted), /can't write/);
  assert.deepEqual(f.requests, []);
  await api.close();
  unlock();
  const again = await openService(f.options);
  t.after(() => again.close());
  assert.equal(again.dashboard().downloads.problem, null);
  assert.deepEqual(await readdir(f.clientRoot), [], "Checking left something behind");
});

test("a full disk at the start doesn't switch downloads off until a restart", {skip: !supported}, async t => {
  const f = await site(t);
  await f.api.close();
  const restore = failing(t, fsPromises, "mkdtemp", path => path.startsWith(f.clientRoot.replaceAll("\\", "/")), "ENOSPC"), api = await openService(f.options);
  t.after(() => api.close());
  restore();
  assert.equal(api.dashboard().downloads.problem, null);
  api.downloadClient(wanted);
  await t.waitFor(() => assert.equal(api.dashboard().downloads.current.phase, "ready"), {interval: 5, timeout: 20_000});
});

// The controller asks for this phase before it moves the folder.
test("a running download is reported until it ends, and blocks another one", {skip: !supported}, async t => {
  const arrived = Promise.withResolvers();
  const f = await site(t, {respond({response, bytes}) {
    response.writeHead(200, {"content-length": bytes.length});
    response.write(bytes.subarray(0, 300));
    void arrived.promise.then(() => response.end(bytes.subarray(300)));
    return true;
  }});
  f.api.downloadClient(wanted);
  await t.waitFor(() => assert.equal(f.api.dashboard().downloads.current.received, 300));
  assert.equal(f.api.dashboard().downloads.current.phase, "downloading");
  assert.throws(() => f.api.downloadClient({...wanted, version: "2.0.1"}), /Another client is downloading/);
  arrived.resolve();
  assert.equal((await f.settled()).phase, "ready");
  assert.throws(() => f.api.downloadClient(wanted), /already installed/);
});

test("every phase of a download is announced at once, and its progress about once a second", {skip: !supported}, async t => {
  const f = await site(t, {respond({response, bytes}) {
    response.writeHead(200, {"content-length": bytes.length});
    // Many small pieces over more than a second.
    void (async () => {
      const size = Math.ceil(bytes.length / 120);
      for (let at = 0; at < bytes.length; at += size) {
        response.write(bytes.subarray(at, at + size));
        await wait(12);
      }
      response.end();
    })();
    return true;
  }});
  const seen = [], pieces = new Set(), started = performance.now();
  t.after(f.api.onChange(({parts}) => {
    // The unpacked client is also a new source.
    if (!parts.includes("dashboard")) return;
    const {phase, received, total} = f.api.dashboard().downloads.current;
    seen.push(phase);
    if (phase === "downloading") pieces.add([received, total].join("/"));
  }));
  f.api.downloadClient(wanted);
  assert.equal((await f.settled()).phase, "ready");
  await t.waitFor(() => assert.equal(seen.at(-1), "ready"));
  assert.deepEqual([...new Set(seen)], ["downloading", "checking", "unpacking", "verifying", "ready"]);
  const seconds = Math.ceil((performance.now() - started) / 1000);
  // The start, the answer with the size, and then one for each second.
  assert(pieces.size > 2, [...pieces].join());
  assert(pieces.size <= 2 + seconds, [...pieces].join());
});

test("a failed download and other free space are announced", {skip: !supported}, async t => {
  const f = await site(t, {respond({response}) { response.writeHead(403).end(); return true; }}), real = fsPromises.statfs;
  let phase;
  const announced = t.mock.fn(() => { phase = f.api.dashboard().downloads.current.phase; });
  t.after(f.api.onChange(announced));
  f.api.downloadClient(wanted);
  await f.settled();
  await t.waitFor(() => assert.equal(phase, "failed"));
  let freeBytes = 5;
  replace(t, fsPromises, "statfs", async path => ({...await real(path), bavail: freeBytes, bsize: 1}));
  await f.api.checkAccount(wanted);
  await wait(20);
  announced.mock.resetCalls();
  // Nothing else is different after this test of the account.
  await f.api.checkAccount(wanted);
  await wait(20);
  assert.equal(announced.mock.callCount(), 0);
  freeBytes = 4;
  await f.api.checkAccount(wanted);
  await t.waitFor(() => assert.deepEqual(announced.mock.calls.map(({arguments: [change]}) => change), [{parts: ["dashboard"]}]));
  assert.equal(f.api.dashboard().downloads.storage.freeBytes, 4);
});
