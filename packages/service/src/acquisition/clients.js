import {createHash} from "node:crypto";
import {lstat, readFile, readdir, realpath} from "node:fs/promises";
import {basename, join, resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";
import {accept, describe, passing} from "../refusal.js";
import {check, digest, identity, maxTexture, readRecord, skip, stamp, writeRecord} from "../storage/store.js";
import {exact, program} from "./paths.js";
import {forEachLimit, once} from "../concurrency.js";

// This batch has no staging files. Only the immutable manifest is published.
// The operator must exclude writers while the client is verified and running.
function mountedBatch(directory, commit, previous) {
  const marks = new Map();
  return {
    external: true, stampsOnly: !!previous, marks, commit,
    async receive(stream, {limit, png, path, before}) {
      const mark = stamp(before);
      marks.set(path, mark);
      if (previous) {
        const old = previous.source.entries.get(path);
        check(old && previous.marks.get(path) === mark, "Client file changed");
        return old;
      }
      const sha = createHash("sha256"), chunks = [];
      let size = 0;
      for await (const chunk of stream) {
        size += chunk.length;
        check(size <= limit, "Client file exceeds size limit");
        sha.update(chunk);
        if (png && size <= maxTexture) chunks.push(chunk);
      }
      return {sha256: sha.digest("hex"), size, bytes: png && size <= maxTexture ? Buffer.concat(chunks) : undefined};
    },
    async read(entry, limit = maxTexture) {
      check(entry.size <= limit, "Oversized client metadata");
      const bytes = await readFile(join(directory, entry.path));
      check(digest(bytes) === entry.sha256, "Client metadata changed");
      return bytes;
    },
  };
}

// A missing file and a failed check are differences. A file that can't be read says nothing about its contents.
const differs = ({code}) => !code || code === "ENOENT" || code === "ENOTDIR";

const unreadReason = error => passing(error) ? "The Factorio files couldn't be read right now. The library will try again."
  : "The Factorio files can't be read. The library's log says why.";

// How long a client whose files can't be read is left alone at most. Reading one again takes gigabytes.
const minute = 60_000;
const longestWaitMs = error => (passing(error) ? 5 : 30) * minute;
// Files that differ aren't read again until they look different. Once a day is for a rare error that looked like a difference.
const refusedMs = 24 * 60 * minute;

const unknown = {edition: "unknown", build: "unknown"};
function summary(id, game, source) {
  return {id, manifest: source?.id ?? null, version: game, location: null, ...unknown,
    platform: source?.platform ?? process.platform, arch: source?.arch ?? process.arch,
    bundled: source ? [{name: "core", version: "0.0.0"}, ...source.builtins.map(name => ({name, version: game}))] : [],
    verification: "checking", verifiedAt: null, reason: null, selections: []};
}

export function clients(store, {clientRoot, immutableClients = false, settleMs = 2_000, recheckMs = 10_000,
  log = console.error}, scan, publish, load, announce = () => {}) {
  const records = new Map(), locations = new Map(), pending = new Map();
  // Folders that are read again right now, when each one was last looked at, and what the last failed attempt found.
  const rereading = new Map(), looked = new Map(), failures = new Map();
  // What the log already says about a verified client that can't be read completely.
  const complaints = new Map();
  const registry = join(store.root, "clients.json");
  const list = () => [...records.values()];
  const find = id => list().find(row => row.manifest === id && row.verification === "verified");

  // Tell the listeners if a client is different since the last time. Call it after every change of a row.
  let told = [];
  function tell() {
    const rows = structuredClone(list()), before = told;
    if (isDeepStrictEqual(rows, before)) return;
    told = rows;
    announce("dashboard");
    // A selection is outdated or repairable depending on which clients can be used.
    const usable = rows => rows.map(({id, manifest, version, verification}) => ({id, manifest, version, verification}));
    if (!isDeepStrictEqual(usable(rows), usable(before))) announce("selections");
  }

  function registered(source, id = source.id) {
    const row = summary(id, source.game, source);
    Object.assign(row, {verification: "verified", verifiedAt: new Date().toISOString()});
    records.set(id, row);
    tell();
    return row;
  }

  async function discover() {
    const old = await readRecord(registry).catch(error => {
      // An intact list that only can't be read must not be replaced below.
      if (error.code) throw error;
      skip("clients.json", error, log);
    }) ?? [];
    for (const item of old) records.set(item.id, {...item, verification: "missing", reason: "Client is not mounted."});
    const dir = join(store.root, "installations");
    for (const entry of await readdir(dir).catch(e => { if (e.code !== "ENOENT") throw e; return []; })) {
      if (!entry.endsWith(".json")) continue;
      try {
        const source = await load((await readRecord(join(dir, entry))).id);
        if (!source.external) registered(source).verifiedAt = null;
      } catch (error) { skip("installations/" + entry, error, log); }
    }
    if (!clientRoot) return;
    const root = resolve(clientRoot);
    const entries = await readdir(root, {withFileTypes: true}).catch(error => {
      if (error.code !== "ENOENT") throw error;
      return [];
    });
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory() && !entry.name.startsWith(".")) await examine(root, entry.name);
    }
    await save();
  }

  let unsaved = false, savedAt = 0;
  async function save() {
    unsaved = true;
    savedAt = Date.now();
    await writeRecord(registry, list().filter(row => row.id !== row.manifest));
    unsaved = false;
  }
  // The list is only needed after a restart, so a failure stops nothing. The next look tries again and logs nothing new.
  async function saveList() {
    const again = unsaved;
    await save().catch(error => { if (!again) log("The file clients.json couldn't be saved. " + describe(error)); });
  }

  async function examine(root, name, {fresh = false, mark} = {}) {
    const directory = join(root, name);
    const id = identity(["client", name]);
    const prior = fresh ? undefined : records.get(id);
    let row = prior ?? summary(id, "unknown");
    row.location = directory;
    records.set(id, row);
    tell();
    try {
      check(await realpath(directory) === directory, "Linked client directory");
      const metadata = join(directory, "data", "base", "info.json");
      check(await realpath(metadata) === metadata && (await lstat(metadata)).size <= 1024 ** 2, "Invalid client");
      const game = JSON.parse((await readFile(metadata, "utf8")).replace(/^\uFEFF/, "")).version;
      check(exact(game), "Invalid version");
      if (!prior?.manifest) row.version = game;
      const batch = mountedBatch(directory, publish);
      const result = await scan({directory, game, expected: prior?.manifest ?? undefined}, batch);
      const source = await load(result.id);
      locations.set(result.id, {directory, marks: batch.marks});
      const {build, edition} = row;
      row = registered(source, id);
      // The same files are still the same build.
      Object.assign(row, {location: directory}, prior?.manifest === source.id && {build, edition});
      failures.delete(name);
      complaints.delete(source.id);
    } catch (error) {
      await remember(name, error, mark);
      if (differs(error)) {
        row.verification = row.manifest ? "changed" : "rejected";
        row.reason = error.message.startsWith("Missing base graphics") ? error.message :
          row.manifest ? "Client files changed. Restore the verified build." : "Invalid or unreadable Factorio client.";
      } else unread(row, name, error);
    }
    tell();
    return row;
  }

  function unread(row, name, error) {
    const reason = unreadReason(error);
    if (row.reason !== reason) log("Factorio client " + name + " couldn't be read. " + describe(error));
    Object.assign(row, {verification: passing(error) ? "checking" : "rejected", reason});
  }

  // A verified client keeps serving what can be read. Say once what can't, until it works again.
  function complain(id, error, path) {
    const row = find(id);
    if (!row || complaints.get(id)?.code === error.code) return;
    complaints.set(id, {code: error.code, path});
    log("Factorio client " + basename(row.location) + " couldn't be read. " + describe(error));
    if (!passing(error)) row.reason = unreadReason(error);
    tell();
  }
  // One picture only settles its own trouble, and a complete read settles everything.
  function works(id, path) {
    const row = find(id), known = complaints.get(id);
    if (!row || !known || path && known.path !== path) return;
    complaints.delete(id);
    row.reason = null;
    tell();
  }

  // Identify what a folder contains by the size and times of every file, without reading them. An installer moves
  // the program in last, so a folder without it is still being filled. A plain copy can put it there first.
  async function contents(directory) {
    if (await lstat(join(directory, ".unpacking")).catch(() => undefined)) return undefined;
    const paths = await readdir(directory, {recursive: true}), marks = [];
    if (!paths.includes(program)) return undefined;
    await forEachLimit(paths, 16, async path => { marks.push(path + "/" + stamp(await lstat(join(directory, path), {bigint: true}))); });
    return identity(marks.sort());
  }

  const markOf = name => contents(join(resolve(clientRoot), name)).catch(() => undefined);

  // Remember a failed attempt, so the same files aren't read over and over. Different files are only read again once
  // they look different, and only if nothing moved during the attempt. A file that can't be read can be readable
  // again without looking different, so that is tried ever more rarely.
  async function remember(name, error, before) {
    const mark = await markOf(name), last = failures.get(name);
    if (!differs(error)) {
      const waitMs = last?.waitMs && last.mark === mark ? Math.min(2 * last.waitMs, longestWaitMs(error)) : recheckMs;
      failures.set(name, {mark, waitMs, until: Date.now() + waitMs, error});
    } else if (mark && mark === before) failures.set(name, {mark, until: Date.now() + refusedMs});
    else failures.delete(name);
  }
  function hopeless(name, mark) {
    const last = failures.get(name);
    return !!last && last.mark === mark && Date.now() < last.until;
  }

  // Look at a folder now and then, and read it again if that can change anything.
  function reread(name) {
    return once(rereading, name, async () => {
      if (Date.now() - (looked.get(name) ?? -Infinity) < recheckMs) return;
      try {
        const mark = await markOf(name);
        if (!mark || hopeless(name, mark)) return;
        // Leave a folder that is still growing for the next look.
        await wait(settleMs);
        if (await markOf(name) !== mark) return;
        // Keep a refused one listed, so its reason stays visible.
        await examine(resolve(clientRoot), name, {mark});
        await saveList();
      } finally { looked.set(name, Date.now()); }
    });
  }

  // When this version isn't here, look for clients that another program installed or repaired since the last look.
  async function look(version) {
    if (unsaved && Date.now() - savedAt >= recheckMs) await saveList();
    if (!clientRoot || list().some(row => row.version === version && row.verification === "verified")) return;
    for (const entry of await readdir(resolve(clientRoot), {withFileTypes: true}).catch(() => [])) {
      const {name} = entry;
      if (!entry.isDirectory() || name.startsWith(".") || records.get(identity(["client", name]))?.verification === "verified") continue;
      await reread(name);
    }
  }

  // The files of a marked client can be right again.
  async function recover(id) {
    if (unsaved && Date.now() - savedAt >= recheckMs) await saveList();
    if (!clientRoot || find(id)) return find(id);
    for (const row of list().filter(row => row.manifest === id && row.location)) {
      await reread(basename(row.location));
    }
    return find(id);
  }

  // Take in a download that matched Factorio's published checksum. It replaces what this folder held before,
  // which can have been another edition.
  async function install(name) {
    const row = await examine(resolve(clientRoot), name, {fresh: true});
    if (!row.manifest) records.delete(row.id);
    tell();
    await save();
    return row;
  }

  function choose(game) {
    const ids = new Set(list().filter(r => r.version === game && r.verification === "verified").map(r => r.manifest));
    accept(ids.size <= 1, "Multiple installations match. Pin the installation manifest.");
    return [...ids][0];
  }

  function location(id) {
    const loc = locations.get(id);
    check(loc && find(id), "Verified Factorio client unavailable");
    return loc;
  }

  async function available(id) {
    await recover(id);
    return location(id);
  }

  function changed(id) {
    for (const row of list().filter(x => x.manifest === id)) {
      row.verification = "changed";
      row.reason = "Client files changed or disappeared. Restore the verified build.";
    }
    tell();
  }

  async function locate(id, entry) {
    const {directory, marks} = await available(id);
    const path = join(directory, entry.path);
    try {
      check(await realpath(path) === path && stamp(await lstat(path, {bigint: true})) === marks.get(entry.path),
        "Client file changed");
      works(id, path);
      return path;
    } catch (error) {
      if (!differs(error)) {
        // A passing error is only the answer to this request.
        if (!passing(error)) complain(id, error, path);
        throw error;
      }
      changed(id);
      throw new Error("Verified client file unavailable");
    }
  }

  async function prepare(source) {
    return once(pending, source.id, async () => {
      const {directory, marks} = await available(source.id), name = basename(directory);
      const unread = error => passing(error) ? error : new Error(unreadReason(error), {cause: error});
      if (failures.has(name) && hopeless(name, await markOf(name))) throw unread(failures.get(name).error);
      try {
        const batch = mountedBatch(directory, identity, immutableClients ? {source, marks} : undefined);
        await scan({directory, game: source.game, expected: source.id, rechecking: true}, batch);
        if (!immutableClients) {
          location(source.id).marks = batch.marks;
          find(source.id).verifiedAt = new Date().toISOString();
          tell();
        }
        failures.delete(name);
        works(source.id);
        return directory;
      } catch (error) {
        if (!differs(error)) {
          await remember(name, error);
          complain(source.id, error);
          throw unread(error);
        }
        changed(source.id);
        throw new Error("Client tree differs from the verified installation");
      }
    });
  }

  function confirm(id, {build, edition}) {
    for (const client of list()) {
      if (client.manifest === id) Object.assign(client, {build, edition: edition ?? "unknown"});
    }
    tell();
  }
  // Another verified client of this version took the place of the one a selection used. One that is still being checked
  // can come back, for example after a passing error at the start.
  const replaced = (id, game) => !find(id) && list().some(row => row.version === game && row.verification === "verified")
    && !list().some(row => row.manifest === id && row.verification === "checking");
  return {discover, look, recover, install, replaced, registered, choose, list, find, locate, prepare, confirm};
}
