import {createHash, hash, randomUUID} from "node:crypto";
import {createReadStream, createWriteStream} from "node:fs";
import {chmod, link, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile} from "node:fs/promises";
import {basename, dirname, join, resolve} from "node:path";
import {Transform} from "node:stream";
import {pipeline} from "node:stream/promises";
import {crc32} from "node:zlib";
import {once} from "../concurrency.js";
import {Refusal, describe, passing} from "../refusal.js";
import {count} from "../work.js";

export const digest = data => hash("sha256", data);
export const identity = value => digest(JSON.stringify(value));
export const isDigest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
export const maxTexture = 64 * 1024 ** 2;
export const maxArchive = 2 * 1024 ** 3;

export function check(value, message) {
  if (!value) throw new Error(message);
}

// All mutable records are published last using a sibling file. Never write
// through an existing name, which may also be linked into a running view.
export async function atomic(file, bytes) {
  const temporary = file + "." + randomUUID() + ".tmp";
  await mkdir(dirname(file), {recursive: true});
  try {
    await writeFile(temporary, bytes, {flag: "wx", mode: 0o600});
    await rename(temporary, file);
  } finally {
    await rm(temporary, {force: true});
  }
}

export async function readRecord(file, expected) {
  let raw;
  try { raw = await readFile(file); }
  catch (error) {
    if (error.code === "ENOENT") return undefined;
    throw error;
  }
  let record;
  // The message of a syntax error quotes the file, which can contain folders.
  try { record = JSON.parse(raw); } catch {}
  check(isDigest(record?.sha256) && identity(record.value) === record.sha256 && (!expected || record.sha256 === expected),
    "Damaged source or cache record " + basename(file));
  return record.value;
}

// Continue without one damaged file, so it doesn't hide the others. A busy system says nothing about the file.
export function skip(file, error, log) {
  if (passing(error)) throw error;
  log("Skipped the damaged file " + file + ". " + describe(error));
}

export const writeRecord = (file, value) => atomic(file, JSON.stringify({value, sha256: identity(value)}));

// Accept streams so importing an archive, a binary or a large sound file
// does not require holding the installation in memory.
export async function stage(root, stream, {limit, archive = false, png = false, directory} = {}) {
  const file = join(directory ?? join(root, "staging"), randomUUID());
  const sha = createHash("sha256");
  const sha1 = archive && createHash("sha1");
  const chunks = [];
  let size = 0, crc = 0;
  const monitor = new Transform({
    transform(chunk, encoding, done) {
      size += chunk.length;
      if (size > limit) return done(new Refusal("File exceeds import limit"));
      sha.update(chunk);
      if (sha1) sha1.update(chunk);
      if (png && size <= maxTexture) chunks.push(chunk);
      crc = crc32(chunk, crc);
      done(null, chunk);
    },
  });
  try {
    await pipeline(stream, monitor, createWriteStream(file, {flags: "wx", mode: 0o600}));
    return {file, size, crc, sha256: sha.digest("hex"), sha1: sha1 && sha1.digest("hex"),
      bytes: png && size <= maxTexture ? Buffer.concat(chunks) : undefined};
  } catch (error) {
    await rm(file, {force: true});
    throw error;
  }
}

// Everything the service puts into its staging folder: single files, and a folder for each import.
export const stagedFolder = root => mkdtemp(join(root, "staging", "import-"));
const isStagedFile = name => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(name);
const isStagedFolder = async path => /^import-[a-zA-Z0-9]{6}$/.test(basename(path))
  && (await readdir(path).catch(() => ["unreadable"])).every(isStagedFile);

// Remove what an interrupted import left. Only the owner of the storage may do this, because another one could be importing.
export async function clearStaging({root}, log) {
  const directory = join(root, "staging");
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const {name} = entry;
    // Anything else belongs to somebody who used this folder for something of their own.
    if (!(entry.isFile() && isStagedFile(name)) && !await isStagedFolder(join(directory, name))) continue;
    await rm(join(directory, name), {recursive: true, force: true, maxRetries: 3})
      .catch(error => log("The rest of an interrupted import couldn't be removed. " + describe(error)));
  }
}

export function stamp(info) {
  return [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":");
}

export async function openStore(directory) {
  check(typeof directory === "string" && directory.trim(), "Storage directory required");
  await mkdir(resolve(directory), {recursive: true, mode: 0o700});
  const root = await realpath(directory);
  await mkdir(join(root, "staging"), {recursive: true});
  const external = new WeakMap();
  function bind(entry, locate) { external.set(entry, locate); }
  const known = new Map(), pending = new Map(), damaged = new Set();
  const stats = {stored: 0, storedBytes: 0, reused: 0, sourceReads: 0, integrityReads: 0};

  function path(sha) {
    check(isDigest(sha), "Invalid object identity");
    return join(root, "objects", sha.slice(0, 2), sha);
  }

  async function verify({sha256, size}) {
    const file = path(sha256);
    const st = await lstat(file, {bigint: true}).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!st?.isFile() || Number(st.size) !== size) return false;
    const mark = stamp(st);
    if (known.get(sha256) === mark) return true;
    // A new process or a changed file must demonstrate integrity. A warm
    // readiness check only needs the stamp, never another PNG decode.
    stats.integrityReads++;
    const sha = createHash("sha256");
    for await (const bytes of createReadStream(file)) sha.update(bytes);
    if (sha.digest("hex") !== sha256) return false;
    known.set(sha256, mark);
    return true;
  }

  async function valid(entry) {
    // The registry of clients knows whether a mounted file is usable, and says so for the whole client.
    if (external.has(entry)) {
      await external.get(entry)();
      return true;
    }
    let result = false, unknown = false;
    try {
      result = await verify(entry);
      return result;
    } catch (error) {
      // A busy system says nothing about the file.
      unknown = passing(error);
      throw error;
    } finally {
      if (result) damaged.delete(entry.sha256);
      else if (!unknown) damaged.add(entry.sha256);
    }
  }

  // A hard link changes ctime. Advance the verification stamp only across
  // our own link, with the same verified inode, contents metadata and mode.
  // Any other change, including an unexpected link count, needs a fresh hash.
  async function linkObject(entry, destination, before) {
    const {sha256} = entry;
    await link(path(sha256), destination);
    const after = await lstat(destination, {bigint: true});
    check(after.isFile() && after.dev === before.dev && after.ino === before.ino,
      "Source replaced while materializing " + entry.path);
    if (known.get(sha256) === stamp(before) && after.nlink === before.nlink + 1n
      && after.size === before.size && after.mtimeNs === before.mtimeNs && after.mode === before.mode) {
      known.set(sha256, stamp(after));
    } else {
      check(await valid(entry), "Changed source while materializing " + entry.path);
    }
    return after;
  }

  async function put(staged, executable = false) {
    const {file, sha256, size} = staged;
    try {
      await once(pending, sha256, async () => {
        if (await verify(staged)) {
          stats.reused++;
          return;
        }
        const target = path(sha256);
        await mkdir(dirname(target), {recursive: true});
        await chmod(file, executable ? 0o555 : 0o444);
        try { await rename(file, target); }
        catch (error) {
          // On Windows a damaged read-only object cannot be overwritten.
          // Detach that name, preserving every active alias to the old inode.
          if (process.platform !== "win32" || error.code !== "EPERM") throw error;
          const old = join(root, "staging", randomUUID());
          await rename(target, old);
          try { await rename(file, target); }
          finally { await rm(old, {force: true}); }
        }
        known.set(sha256, stamp(await lstat(target, {bigint: true})));
        stats.stored++;
        stats.storedBytes += size;
      });
      damaged.delete(sha256);
      return {sha256, size};
    } finally {
      await rm(file, {force: true});
    }
  }

  const locate = async entry => external.has(entry) ? external.get(entry)() : path(entry.sha256);

  async function read(entry, limit = maxTexture) {
    const file = await locate(entry);
    const info = await lstat(file);
    check(info.isFile() && info.size === entry.size && info.size <= limit, "Invalid original object");
    const bytes = await readFile(file);
    check(digest(bytes) === entry.sha256, "Damaged original object");
    stats.sourceReads++;
    count("reads");
    return bytes;
  }

  return {root, path, put, locate, read, valid, bind, linkObject, exists: verify, stats, damaged};
}
