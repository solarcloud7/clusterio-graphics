import {createHash} from "node:crypto";
import {lstat, readFile, readdir, realpath} from "node:fs/promises";
import {join, resolve} from "node:path";
import {setTimeout as wait} from "node:timers/promises";
import {accept} from "../refusal.js";
import {check, digest, identity, maxTexture, readRecord, stamp, writeRecord} from "../storage/store.js";
import {exact} from "./paths.js";
import {once} from "../concurrency.js";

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

const unknown = {edition: "unknown", build: "unknown"};
function summary(id, game, source) {
  return {id, manifest: source?.id ?? null, version: game, location: null, ...unknown,
    platform: source?.platform ?? process.platform, arch: source?.arch ?? process.arch,
    bundled: source ? [{name: "core", version: "0.0.0"}, ...source.builtins.map(name => ({name, version: game}))] : [],
    verification: "checking", verifiedAt: null, reason: null, selections: []};
}

export function clients(store, {clientRoot, immutableClients = false, settleMs = 2_000}, scan, publish, load) {
  const records = new Map(), locations = new Map(), pending = new Map(), seen = new Map();
  const registry = join(store.root, "clients.json");
  const file = game => join(store.root, "installations", game + ".json");
  const list = () => [...records.values()];
  const find = id => list().find(row => row.manifest === id && row.verification === "verified");

  function registered(source, id = source.id) {
    const row = summary(id, source.game, source);
    Object.assign(row, {verification: "verified", verifiedAt: new Date().toISOString()});
    records.set(id, row);
    return row;
  }

  async function discover() {
    const old = await readRecord(registry) ?? [];
    for (const item of old) records.set(item.id, {...item, verification: "missing", reason: "Client is not mounted."});
    const dir = join(store.root, "installations");
    for (const entry of await readdir(dir).catch(e => { if (e.code !== "ENOENT") throw e; return []; })) {
      if (!entry.endsWith(".json")) continue;
      const source = await load((await readRecord(join(dir, entry))).id);
      if (!source.external) {
        const row = registered(source);
        row.verifiedAt = null;
      }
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

  const save = () => writeRecord(registry, list().filter(row => row.id !== row.manifest));

  async function examine(root, name, fresh = false) {
    const directory = join(root, name);
    const id = identity(["client", name]);
    const prior = fresh ? undefined : records.get(id);
    let row = prior ?? summary(id, "unknown");
    row.location = directory;
    records.set(id, row);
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
      row = registered(source, id);
      row.location = directory;
    } catch (error) {
      row.verification = row.manifest ? "changed" : "rejected";
      row.reason = error.message.startsWith("Missing base graphics") ? error.message :
        row.manifest ? "Client files changed. Restore the verified build." : "Invalid or unreadable Factorio client.";
    }
    return row;
  }

  // An installer moves the program in last, so a folder without it is still being filled. A plain copy can put it
  // there first, so the number of files counts too.
  async function program(directory) {
    if (await lstat(join(directory, ".unpacking")).catch(() => undefined)) return undefined;
    const file = join(directory, "bin", "x64", process.platform === "win32" ? "factorio.exe" : "factorio");
    const mark = await lstat(file, {bigint: true}).then(stamp, () => undefined);
    return mark && mark + "/" + (await readdir(directory, {recursive: true}).catch(() => [])).length;
  }

  // When this version isn't here, look for clients that another program installed since the last look. Each one is read once.
  async function look(version) {
    if (!clientRoot || list().some(row => row.version === version && row.verification === "verified")) return;
    const root = resolve(clientRoot);
    for (const entry of await readdir(root, {withFileTypes: true}).catch(() => [])) {
      const {name} = entry;
      if (!entry.isDirectory() || name.startsWith(".") || records.get(identity(["client", name]))?.verification === "verified") continue;
      const mark = await program(join(root, name));
      if (!mark || seen.get(name) === mark) continue;
      // Leave a folder that is still growing for the next look.
      await wait(settleMs);
      if (await program(join(root, name)) !== mark) continue;
      seen.set(name, mark);
      // Keep a refused one listed, so its reason stays visible.
      await examine(root, name);
      await save();
    }
  }

  // Take in a download that matched Factorio's published checksum. It replaces what this folder held before,
  // which can have been another edition.
  async function install(name) {
    const row = await examine(resolve(clientRoot), name, true);
    if (!row.manifest) records.delete(row.id);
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

  function changed(id) {
    for (const row of list().filter(x => x.manifest === id)) {
      row.verification = "changed";
      row.reason = "Client files changed or disappeared. Restore the verified build.";
    }
  }

  async function locate(id, entry) {
    const {directory, marks} = location(id);
    const path = join(directory, entry.path);
    try {
      check(await realpath(path) === path && stamp(await lstat(path, {bigint: true})) === marks.get(entry.path),
        "Client file changed");
      return path;
    } catch {
      changed(id);
      throw new Error("Verified client file unavailable");
    }
  }

  async function prepare(source) {
    return once(pending, source.id, async () => {
      const {directory, marks} = location(source.id);
      try {
        const batch = mountedBatch(directory, identity, immutableClients ? {source, marks} : undefined);
        await scan({directory, game: source.game, expected: source.id, rechecking: true}, batch);
        if (!immutableClients) {
          location(source.id).marks = batch.marks;
          find(source.id).verifiedAt = new Date().toISOString();
        }
        return directory;
      } catch {
        changed(source.id);
        throw new Error("Client tree differs from the verified installation");
      }
    });
  }

  function confirm(id, {build, edition}) {
    for (const client of list()) {
      if (client.manifest === id) Object.assign(client, {build, edition: edition ?? "unknown"});
    }
  }
  // Another verified client of this version took the place of the one a selection used.
  const replaced = (id, game) => !find(id) && list().some(row => row.version === game && row.verification === "verified");
  return {discover, look, install, replaced, registered, choose, list, find, locate, prepare, confirm};
}
