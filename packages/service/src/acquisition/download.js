import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {createReadStream, createWriteStream} from "node:fs";
import {lstat, mkdir, mkdtemp, readdir, rename, rm} from "node:fs/promises";
import {join, resolve} from "node:path";
import {pipeline} from "node:stream/promises";
import {setTimeout as wait} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";
import {accept, passing} from "../refusal.js";
import {isDigest} from "../storage/store.js";
import {exact} from "./paths.js";
import {storageOf} from "./storage.js";

const builds = {
  "linux-x64": {build: "linux64", file: "linux", type: "tar.xz"},
  "win32-x64": {build: "win64-manual", file: "win", type: "zip"},
};
const products = {expansion: "factorio-space-age", alpha: "factorio"};
const attempts = 5;
const staleMs = 60 * 60_000;
// Received bytes are announced at most this often. Everything else about a download is announced at once.
const progressMs = 1_000;
const partial = (version, edition) => ".download-" + version + "-" + edition;
function isPartial(name) {
  const [, version, edition] = /^\.download-(.+)-(.+)$/.exec(name) ?? [];
  return exact(version) && Object.hasOwn(products, edition);
}

// Only these messages reach a person. A network error can contain the address, which carries the token.
class Unavailable extends Error {}
// Only this one says something about the account itself.
class Denied extends Unavailable {}
const refuse = message => { throw new Unavailable(message); };
const present = path => lstat(path).then(stat => stat, error => {
  if (error.code !== "ENOENT") throw error;
});

function execute(command, args, signal) {
  return new Promise((done, failed) => {
    const {PATH, SystemRoot} = process.env;
    const child = spawn(command, args, {signal, stdio: "ignore", windowsHide: true, env: {PATH, SystemRoot}});
    child.once("error", failed);
    child.once("exit", code => code === 0 ? done() : failed(new Error("Command failed")));
  });
}
const tar = () => process.platform === "win32" ? join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
const unpack = (archive, directory, signal) =>
  execute(tar(), ["-xf", archive, "-C", directory, "--strip-components=1"], signal);

// Write the files to disk before the folder counts as installed. A power loss could otherwise leave
// a complete-looking client with empty files. Systems without this command carry on.
const flush = directory => process.platform === "win32" ? undefined : execute("sync", ["-f", directory]).catch(() => {});

// Turn an answer that carries no client into a reason the administrator can act on.
function reject(status, page) {
  if (page && status < 400 || status === 401 || status === 403) {
    throw new Denied("Invalid username or token.");
  }
  if (status === 429) refuse("Factorio.com is limiting requests right now. Try again in a few minutes.");
  if (status < 500) refuse("Factorio.com doesn't offer this version.");
  throw new Error("Unavailable");
}
const isPage = headers => !!headers.get("content-type")?.startsWith("text/html");

async function sha256(file, signal) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash, {signal});
  return hash.digest("hex");
}

// Fetch one full client at a time into its own folder. An existing folder is never written to.
// `stallMs` limits the wait for an answer or for the next piece, because a connection can die without closing.
export async function downloads({clientRoot, clientDownloads = false, factorioUrl = "https://www.factorio.com",
  retryMs = 5_000, stallMs = 60_000}, registry, announce = () => {}) {
  const build = builds[process.platform + "-" + process.arch];
  const root = clientRoot && resolve(clientRoot);
  const closing = new AbortController();
  let current, running, told = 0;

  async function blocked() {
    if (!clientDownloads || !root) return ["off", "Downloads are switched off for this library."];
    if (!build) return ["platform", "Factorio has no full client for this kind of server."];
    // Windows only tells by trying. A busy system or a full disk can recover, and a download reports it.
    try { await rm(await mkdtemp(join(root, ".write-")), {recursive: true, force: true}); }
    catch (error) { if (!passing(error)) return ["read_only", "The library can't write to its client folder."]; }
    if (build.type !== "tar.xz") return [null, null];
    return execute("xz", ["--version"]).then(() => [null, null], () => ["no_xz", "The library's server needs xz to unpack Factorio."]);
  }
  const [problem, reason] = await blocked();
  let storage = root ? await storageOf(root) : null;
  async function refreshStorage() {
    const known = storage;
    storage = await storageOf(root);
    if (!isDeepStrictEqual(storage, known)) announce("dashboard");
  }

  function advance(job, fields) {
    Object.assign(job, fields);
    told = Date.now();
    announce("dashboard");
  }
  const address = ({version, edition, username, token}) => factorioUrl + "/get-download/" + version + "/" + edition + "/"
    + build.build + "?" + new URLSearchParams({username, token});

  function request({version, edition, username, token} = {}) {
    accept(build, reason);
    accept(exact(version) && typeof edition === "string" && Object.hasOwn(products, edition), "Invalid Factorio version or edition");
    accept([username, token].every(value => typeof value === "string" && value && value.length <= 256),
      "A Factorio username and token are required");
    return {version, edition, username, token};
  }

  // Ask for the client and stop at the first answer. Nothing is downloaded or stored.
  async function ask(options) {
    const signal = AbortSignal.any([closing.signal, AbortSignal.timeout(stallMs)]);
    const {status, headers, body} = await fetch(address(options), {signal, headers: {range: "bytes=0-0"}});
    await body?.cancel();
    if (status !== 200 && status !== 206 || isPage(headers)) reject(status, isPage(headers));
  }

  // An account without Space Age is still a working account. Only a denied one is reported as refused.
  // Every other failure says nothing about it.
  async function checkAccount(options) {
    const wanted = request(options);
    if (root) await refreshStorage();
    try {
      await ask(wanted).catch(error => {
        if (!(error instanceof Denied) || wanted.edition === "alpha") throw error;
        return ask({...wanted, edition: "alpha"});
      });
      return {ok: true, reason: null, refused: false};
    } catch (error) {
      return {ok: false, reason: error instanceof Unavailable ? error.message : "The library couldn't reach factorio.com.",
        refused: error instanceof Denied};
    }
  }

  async function receive(url, file, job) {
    for (let failures = 0;;) {
      const offset = (await present(file))?.size ?? 0;
      // Every piece that arrives starts this limit again.
      const stalled = new AbortController();
      const timer = setTimeout(() => stalled.abort(), stallMs);
      const signal = AbortSignal.any([closing.signal, stalled.signal]);
      job.received = offset;
      try {
        const response = await fetch(url, {signal, headers: offset ? {range: "bytes=" + offset + "-"} : {}});
        const {status, headers, body} = response;
        if (status === 416 && offset) return void await body?.cancel();
        const page = isPage(headers);
        if (status !== 200 && status !== 206 || page) {
          await body?.cancel();
          reject(status, page);
        }
        const start = status === 206 ? offset : 0;
        const size = Number(headers.get("content-length"));
        advance(job, {received: start, total: size ? start + size : null});
        await pipeline(body, async function* (chunks) {
          for await (const chunk of chunks) {
            timer.refresh();
            const received = job.received + chunk.length;
            if (Date.now() - told >= progressMs) advance(job, {received});
            else job.received = received;
            failures = 0;
            yield chunk;
          }
        }, createWriteStream(file, {flags: start ? "a" : "w"}), {signal});
        return;
      } catch (error) {
        if (error instanceof Unavailable || error.code === "ENOSPC" || closing.signal.aborted) throw error;
        if (++failures >= attempts) refuse("The download kept being interrupted. Try again to continue it.");
        // Somebody else's website can't say when it works again.
        await wait(retryMs, undefined, {signal: closing.signal});
      } finally { clearTimeout(timer); }
    }
  }

  async function checksum(name) {
    const signal = AbortSignal.any([closing.signal, AbortSignal.timeout(stallMs)]);
    const list = await fetch(factorioUrl + "/download/sha256sums/", {signal})
      .then(reply => reply.ok ? reply.text() : "", () => "");
    if (!list) refuse("Factorio.com couldn't be reached.");
    const line = list.split("\n").map(row => row.trim().split(/\s+/)).find(row => row[1] === name);
    if (!isDigest(line?.[0])) refuse("Factorio.com doesn't list this version.");
    return line[0];
  }

  // Each version has one folder. Take Space Age when the account owns it, even for a pack that doesn't need it,
  // so the same files work for every pack.
  async function widest({version, edition, username, token}) {
    if (edition === "expansion") return edition;
    return ask({version, edition: "expansion", username, token}).then(() => "expansion", error => {
      if (error instanceof Denied) return edition;
      if (error instanceof Unavailable) throw error;
      refuse("Factorio.com couldn't be reached.");
    });
  }

  // Only the latest download can be continued. Anything older would fill the disk for nothing.
  // Another library can share this folder, so leave whatever changed lately.
  async function tidy(keep) {
    for (const name of await readdir(root)) {
      if (!isPartial(name) || name === keep) continue;
      const folder = join(root, name), files = [folder, ...(await readdir(folder).catch(() => [])).map(file => join(folder, file))];
      const changed = Math.max(...await Promise.all(files.map(file => present(file).then(stat => stat?.mtimeMs ?? 0))));
      if (Date.now() - changed > staleMs) await rm(folder, {recursive: true, force: true});
    }
  }

  async function install(job, username, token) {
    const {version} = job, target = join(root, version);
    if (await present(target)) refuse("A folder for " + version + " already exists. It was left unchanged.");
    const edition = await widest({...job, username, token});
    advance(job, {edition});
    const folder = partial(version, edition), work = join(root, folder);
    await tidy(folder);
    try { await fetchInto(job, target, work, username, token); }
    catch (error) {
      // Keep an unfinished download to continue it. Unpacked files, and anything on a full disk, only take space.
      const full = error.code === "ENOSPC" || job.phase === "unpacking" && !closing.signal.aborted;
      await rm(full ? work : join(work, "files"), {recursive: true, force: true}).catch(() => {});
      throw error;
    }
  }

  async function fetchInto(job, target, work, username, token) {
    const {version, edition} = job;
    const name = products[edition] + "_" + build.file + "_" + version + "." + build.type;
    const expected = await checksum(name);
    await mkdir(work, {recursive: true});
    const archive = join(work, name), files = join(work, "files");
    await receive(address({version, edition, username, token}), archive, job).catch(async error => {
      if (error instanceof Denied && edition === "expansion" && (await checkAccount({version, edition: "alpha", username, token})).ok) {
        refuse("This account doesn't own Space Age, which this mod pack needs.");
      }
      throw error;
    });
    advance(job, {phase: "checking"});
    if (await sha256(archive, closing.signal) !== expected) {
      await rm(archive);
      refuse("The download doesn't match Factorio's published checksum. It was deleted.");
    }
    advance(job, {phase: "unpacking"});
    await rm(files, {recursive: true, force: true});
    await mkdir(files);
    await unpack(archive, files, closing.signal);
    await flush(files);
    if (await present(target)) refuse("A folder for " + version + " already exists. It was left unchanged.");
    await rename(files, target);
    advance(job, {phase: "verifying"});
    const client = await registry.install(version);
    if (client.verification !== "verified" || client.version !== version) {
      await rm(target, {recursive: true});
      refuse("The downloaded client couldn't be verified. It was deleted.");
    }
    await rm(work, {recursive: true});
    advance(job, {phase: "ready"});
  }

  function start(options) {
    accept(!reason, reason);
    const {version, edition, username, token} = request(options);
    accept(!running || current.version === version && [current.edition, "alpha"].includes(edition), "Another client is downloading");
    accept(!registry.list().some(row => row.version === version && row.verification === "verified"),
      "This client is already installed");
    if (running) return status();
    const job = current = {version, edition};
    advance(job, {phase: "downloading", received: 0, total: null, reason: null});
    running = install(job, username, token).catch(error => {
      advance(job, {phase: "failed", reason: error instanceof Unavailable ? error.message : error.code === "ENOSPC" ?
        "There isn't enough free disk space." : "The client couldn't be installed. Check the free disk space and try again."});
    }).finally(async () => {
      running = undefined;
      await refreshStorage();
    });
    return status();
  }

  const status = () => ({blocked: reason, problem, storage, current: current ? {...current} : null});
  return {start, checkAccount, status, async close() {
    closing.abort();
    await running;
  }};
}
