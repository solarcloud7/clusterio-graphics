import {spawn} from "node:child_process";
import {createHash} from "node:crypto";
import {createReadStream, createWriteStream} from "node:fs";
import {access, constants, lstat, mkdir, rename, rm} from "node:fs/promises";
import {join, resolve} from "node:path";
import {pipeline} from "node:stream/promises";
import {setTimeout as wait} from "node:timers/promises";
import {check} from "../storage/store.js";
import {exact} from "./paths.js";

const builds = {
  "linux-x64": {build: "linux64", file: "linux", type: "tar.xz"},
  "win32-x64": {build: "win64-manual", file: "win", type: "zip"},
};
const products = {expansion: "factorio-space-age", alpha: "factorio"};
const attempts = 5;

// Only these messages reach a person. A network error can contain the address, which carries the token.
class Refusal extends Error {}
const refuse = message => { throw new Refusal(message); };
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

async function sha256(file, signal) {
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash, {signal});
  return hash.digest("hex");
}

// Fetch one full client at a time into its own folder. An existing folder is never written to.
export async function downloads({clientRoot, clientDownloads = false, factorioUrl = "https://www.factorio.com",
  retryMs = 5_000, stallMs = 60_000}, registry) {
  const build = builds[process.platform + "-" + process.arch];
  const root = clientRoot && resolve(clientRoot);
  const closing = new AbortController();
  let current, running;

  async function blocked() {
    if (!clientDownloads || !root) return "Downloads are switched off for this library.";
    if (!build) return "Factorio has no full client for this kind of server.";
    try { await access(root, constants.W_OK); }
    catch { return "The library can't write to its client folder."; }
    if (build.type !== "tar.xz") return null;
    return execute("xz", ["--version"]).then(() => null, () => "The library's server needs xz to unpack Factorio.");
  }
  const reason = await blocked();

  async function receive(url, file, job) {
    for (let failures = 0;;) {
      const offset = (await present(file))?.size ?? 0;
      const stalled = new AbortController();
      const timer = setTimeout(() => stalled.abort(), stallMs);
      const signal = AbortSignal.any([closing.signal, stalled.signal]);
      job.received = offset;
      try {
        const response = await fetch(url, {signal, headers: offset ? {range: "bytes=" + offset + "-"} : {}});
        const {status, headers, body} = response;
        if (status === 416 && offset) return void await body?.cancel();
        const page = headers.get("content-type")?.startsWith("text/html");
        if (status !== 200 && status !== 206 || page) {
          await body?.cancel();
          if (page && status < 400 || status === 401 || status === 403) {
            refuse("Factorio.com didn't accept the account. Check its username and token, and that it owns this edition.");
          }
          if (status === 429) refuse("Factorio.com is limiting downloads right now. Try again in a few minutes.");
          if (status < 500) refuse("Factorio.com doesn't offer this version.");
          throw new Error("Unavailable");
        }
        const start = status === 206 ? offset : 0;
        const size = Number(headers.get("content-length"));
        job.received = start;
        job.total = size ? start + size : null;
        await pipeline(body, async function* (chunks) {
          for await (const chunk of chunks) {
            timer.refresh();
            job.received += chunk.length;
            failures = 0;
            yield chunk;
          }
        }, createWriteStream(file, {flags: start ? "a" : "w"}), {signal});
        return;
      } catch (error) {
        if (error instanceof Refusal || error.code === "ENOSPC" || closing.signal.aborted) throw error;
        if (++failures >= attempts) refuse("The download kept being interrupted. Try again to continue it.");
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
    if (!/^[a-f0-9]{64}$/.test(line?.[0])) refuse("Factorio.com doesn't list this version.");
    return line[0];
  }

  async function install(job, username, token) {
    const {version, edition} = job;
    const target = join(root, version), work = join(root, ".download-" + version + "-" + edition);
    if (await present(target)) refuse("A folder for " + version + " already exists. It was left unchanged.");
    const name = products[edition] + "_" + build.file + "_" + version + "." + build.type;
    const expected = await checksum(name);
    await mkdir(work, {recursive: true});
    const archive = join(work, name), files = join(work, "files");
    await receive(factorioUrl + "/get-download/" + version + "/" + edition + "/" + build.build + "?" +
      new URLSearchParams({username, token}), archive, job);
    job.phase = "checking";
    if (await sha256(archive, closing.signal) !== expected) {
      await rm(archive);
      refuse("The download doesn't match Factorio's published checksum. It was deleted.");
    }
    job.phase = "unpacking";
    await rm(files, {recursive: true, force: true});
    await mkdir(files);
    await unpack(archive, files, closing.signal);
    if (await present(target)) refuse("A folder for " + version + " already exists. It was left unchanged.");
    await rename(files, target);
    job.phase = "verifying";
    const client = await registry.inspect(version);
    if (client.verification !== "verified" || client.version !== version) {
      await rm(target, {recursive: true});
      refuse("The downloaded client couldn't be verified. It was deleted.");
    }
    await rm(work, {recursive: true});
    job.phase = "ready";
  }

  function start({version, edition, username, token} = {}) {
    check(!reason, reason);
    check(exact(version) && Object.hasOwn(products, edition), "Invalid Factorio version or edition");
    check([username, token].every(value => typeof value === "string" && value && value.length <= 256),
      "A Factorio username and token are required");
    check(!running || current.version === version && current.edition === edition, "Another client is downloading");
    check(!registry.list().some(row => row.version === version && row.verification === "verified"),
      "This client is already installed");
    if (running) return status();
    const job = current = {version, edition, phase: "downloading", received: 0, total: null, reason: null};
    running = install(job, username, token).catch(error => {
      job.phase = "failed";
      job.reason = error instanceof Refusal ? error.message : error.code === "ENOSPC" ?
        "There isn't enough free disk space." : "The client couldn't be installed. Check the free disk space and try again.";
    }).finally(() => { running = undefined; });
    return status();
  }

  const status = () => ({blocked: reason, current: current ? {...current} : null});
  return {start, status, async close() {
    closing.abort();
    await running;
  }};
}
