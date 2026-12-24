import {createReadStream} from "node:fs";
import {lstat, readFile, readdir, realpath, rm} from "node:fs/promises";
import {isAbsolute, join, relative, resolve, sep} from "node:path";
import yauzl from "yauzl";
import {categories, isModRoot, textureSize} from "@solarcloud7/clusterio-asset-library/offline";
import {check, digest, identity, isDigest, maxArchive, maxTexture, readRecord, skip, stage, stagedFolder, writeRecord} from "../storage/store.js";
import {forEachLimit} from "../concurrency.js";
import {Refusal, accept} from "../refusal.js";
import {clients} from "./clients.js";
import {exact, modName, modPin, program, tree} from "./paths.js";

function contains(parent, child) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
}

// An uploaded archive that can't be read is refused. A failure of this computer's disk is not its fault.
function unreadable(error) {
  return error instanceof Refusal || error instanceof TypeError || error.code && !error.code.startsWith("Z_") ? error
    : new Refusal("The mod archive can't be read. " + error.message);
}

async function* entriesOf(zip) {
  try { yield* zip.eachEntry(); } catch (error) { throw unreadable(error); }
}

function describe(path, staged, executable = false) {
  const entry = {path, sha256: staged.sha256, size: staged.size};
  if (executable) entry.executable = true;
  if (/\.png$/i.test(path)) {
    // Damaged or unsupported textures are still original source files. Keep
    // them and report the individual gap without decoding the pack on import.
    try { entry.png = textureSize(staged.bytes); }
    catch { entry.png = null; }
  }
  return entry;
}

export function sources(store, options = {}, announce = () => {}) {
  const {root} = store;
  const stats = {installations: 0, archives: 0, archiveBytes: 0, verifiedFiles: 0};
  const manifestPath = id => join(root, "manifests", id + ".json");
  const installationPath = game => join(root, "installations", game + ".json");
  const archivePath = sha1 => join(root, "archives", sha1 + ".json");
  const known = new Map();
  const summaries = new Map(), skipped = new Set();
  const {log = console.error} = options;
  const registry = clients(store, options, importInstallation, publish, load, announce);

  async function publish(value) {
    const id = identity(value);
    // Finding a known client again needs no free disk space.
    if (!await readRecord(manifestPath(id), id).catch(() => undefined)) {
      await writeRecord(manifestPath(id), value);
      announce("sources");
    }
    known.delete(id);
    return id;
  }

  // `requested` says that the caller named this source, so an unknown one is not a damaged library.
  async function load(id, requested = false) {
    accept(isDigest(id), "Invalid manifest identity");
    if (!known.has(id)) {
      const manifest = await readRecord(manifestPath(id), id);
      if (requested) accept(manifest, "Unknown source", 404);
      check(manifest, "Source manifest unavailable");
      if (manifest.external) {
        for (const entry of manifest.files) store.bind(entry, () => registry.locate(id, entry));
      }
      if (known.size >= 100) known.delete(known.keys().next().value);
      known.set(id, {...manifest, id, entries: new Map(manifest.files.map(file => [file.path, file]))});
    }
    return known.get(id);
  }

  // Manifests are immutable and local cleanup holds an exclusive lease.
  // Keep only the small summaries across eviction of large file tables.
  async function listSources() {
    const files = await readdir(join(root, "manifests")).catch(error => {
      if (error.code === "ENOENT") return [];
      throw error;
    });
    const ids = files.filter(file => file.endsWith(".json")).map(file => file.slice(0, -5)).filter(isDigest);
    await forEachLimit(ids, 4, async id => {
      if (summaries.has(id)) return;
      const source = await load(id).catch(error => {
        if (!skipped.has(id)) skip("manifests/" + id + ".json", error, log);
        skipped.add(id);
      });
      if (!source) return;
      const {kind, name = "Factorio", version = source.game} = source;
      const count = source.files.reduce((total, file) => total + Number(file.png !== undefined), 0);
      summaries.set(id, {id, kind, name, version, count});
    });
    return ids.filter(id => summaries.has(id)).map(id => ({...summaries.get(id)})).sort((a, b) =>
      a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) ||
      b.version.localeCompare(a.version, "en", {numeric: true}) || a.id.localeCompare(b.id));
  }

  async function listArtwork(id, {search = "", offset = 0, limit = 100} = {}) {
    accept(typeof search === "string" && search.length <= 256 && Number.isSafeInteger(offset) && offset >= 0
      && Number.isSafeInteger(limit) && limit > 0 && limit <= 200, "Invalid artwork page");
    const source = await load(id, true);
    const term = search.toLowerCase();
    const files = [];
    let total = 0;
    for (const {path, size, sha256, png} of source.files) {
      if (png === undefined || term && !path.toLowerCase().includes(term)) continue;
      if (total++ < offset || files.length === limit) continue;
      files.push({path, size, sha256, width: png?.width ?? null, height: png?.height ?? null});
    }
    return {id, offset, total, files};
  }

  async function sourceOriginal(id, path, sha256, size) {
    const entry = (await load(id, true)).entries.get(path);
    accept(entry?.png && entry.sha256 === sha256 && entry.size === size, "Original PNG unavailable in this source", 404);
    try { return await store.read(entry); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      throw new Refusal("The retained original is missing. Ask an administrator to reimport this source.", 404);
    }
  }

  // Validate the whole tree before admitting new bytes to permanent storage.
  // Files already retained need only their identities. New files are moved,
  // never copied, from the private staging area after validation.
  async function importing(work) {
    const directory = await stagedFolder(root);
    const pending = new Map();
    async function receive(stream, options) {
      const data = await stage(root, stream, {...options, directory});
      const {file, sha256, size} = data;
      if (await store.exists(data) || pending.has(sha256)) {
        await rm(file);
        store.stats.reused++;
      } else pending.set(sha256, {file, sha256, size, executable: options.executable});
      return data;
    }
    async function read(entry, limit = maxTexture) {
      const candidate = pending.get(entry.sha256);
      if (!candidate) return store.read(entry, limit);
      check(entry.size <= limit, "Oversized source metadata");
      const bytes = await readFile(candidate.file);
      check(digest(bytes) === entry.sha256, "Changed staged metadata");
      return bytes;
    }
    async function commit(value) {
      await forEachLimit([...pending.values()], 8, file => store.put(file, file.executable));
      return publish(value);
    }
    try { return await work({receive, read, commit}); }
    finally { await rm(directory, {recursive: true, force: true, maxRetries: 3}); }
  }

  async function metadata(entry, staged) {
    check(entry, "Missing source metadata");
    const bytes = await staged.read(entry, 1024 ** 2);
    return JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
  }

  // Only a local administrator can register a trusted executable. The HTTP
  // interface never accepts a directory, executable path or a command.
  async function importInstallation({directory, game, executable, expected, rechecking = false}, batch) {
    check(exact(game), "Expected exact Factorio version");
    const source = await realpath(directory);
    check(!contains(source, root) && !contains(root, source), "Storage and installation overlap");
    const binary = relative(source, executable ? resolve(source, executable) : join(source, program)).split(sep).join("/");
    const layout = tree();
    const files = [];
    async function scan(dir) {
      for (const item of await readdir(join(source, dir), {withFileTypes: true})) {
        const path = dir ? dir + "/" + item.name : item.name;
        check(item.isFile() || item.isDirectory(), "Linked or special installation file " + path);
        layout.add(path, item.isDirectory());
        if (item.isDirectory()) await scan(path);
        else files.push(path);
      }
    }
    await scan("");
    const icons = await lstat(join(source, "data/base/graphics/icons")).catch(error => {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    });
    check(icons?.isDirectory(),
      "Missing base graphics. A full Factorio client is required, not a headless server.");
    check(files.includes(binary) && files.includes("doc-html/runtime-api.json"),
      "Missing Factorio executable or runtime API");
    await forEachLimit(files, 4, async path => {
      const file = join(source, path);
      const before = await lstat(file, {bigint: true});
      check(before.isFile(), "Installation changed during import");
      const executable = path === binary || !!(before.mode & 0o111n);
      if (batch.external && path === binary && process.platform !== "win32") {
        check(before.mode & 0o111n, "Factorio binary is not executable");
      }
      const staged = await batch.receive(batch.stampsOnly ? null : createReadStream(file),
        {limit: maxArchive, png: /\.png$/i.test(path), executable, path, before});
      const entry = batch.stampsOnly ? staged : describe(path, staged, executable);
      const after = await lstat(file, {bigint: true});
      check(before.ino === after.ino && Number(before.size) === staged.size && before.ctimeNs === after.ctimeNs,
        "Installation changed during import");
      layout.files.push(entry);
      stats.verifiedFiles++;
    });
    const contents = layout.finish();
    const entries = new Map(contents.files.map(entry => [entry.path, entry]));
    categories(await batch.read(entries.get("doc-html/runtime-api.json")), game);
    const builtins = [];
    for (const [path, entry] of entries) {
      const name = /^data\/([^/]+)\/info\.json$/.exec(path)?.[1];
      if (!name) continue;
      const info = await metadata(entry, batch);
      check(info.name === name && (name === "core" || info.version === game), "Mismatched built-in " + name);
      if (name !== "core") builtins.push(modName(name));
    }
    check(entries.has("data/core/info.json") && builtins.includes("base"), "Incomplete Factorio installation");
    const value = {kind: "installation", game, platform: process.platform, arch: process.arch,
      binary, builtins, ...contents};
    if (batch.external) value.external = true;
    if (expected !== undefined) check(expected === identity(value), "Unexpected installation manifest");
    const id = await batch.commit(value);
    if (!batch.external) {
      await writeRecord(installationPath(game), {id});
      registry.registered(await load(id));
    }
    if (!rechecking) stats.installations++;
    return {id, game, binary, platform: value.platform, arch: value.arch, builtins, files: files.length};
  }

  // A damaged record counts as a missing one, so that the mod is asked for and writes it again.
  async function retained(sha1) {
    try {
      const record = await readRecord(archivePath(sha1));
      skipped.delete(sha1);
      return record;
    } catch (error) {
      if (error.code) throw error;
      if (!skipped.has(sha1)) skip("archives/" + sha1 + ".json", error, log);
      skipped.add(sha1);
    }
  }

  async function importMod(input, stream) {
    const pin = modPin(input);
    const {name, version, sha1} = pin;
    const archive = await stage(root, stream, {limit: maxArchive, archive: true});
    stats.archives++;
    stats.archiveBytes += archive.size;
    let zip;
    try {
      accept(archive.sha1 === sha1, "Mod checksum mismatch for " + name);
      if (input.sha256 !== undefined) accept(archive.sha256 === input.sha256, "Archive SHA-256 mismatch");
      const previous = await retained(sha1);
      accept(!previous || previous.sha256 === archive.sha256, "Conflicting mod archive identity");
      return await importing(async batch => {
        const layout = tree();
        zip = await yauzl.openPromise(archive.file, {autoClose: false, strictFileNames: true}).catch(error => { throw unreadable(error); });
        accept(zip.entryCount <= 100_000, "Too many mod entries");
        let size = 0;
        let prefix;
        for await (const entry of entriesOf(zip)) {
          if (!prefix) {
            const folder = entry.fileName.split("/", 1)[0];
            accept(isModRoot(folder, name, version), "Invalid mod archive root");
            prefix = folder + "/";
          }
          const directory = entry.fileName.endsWith("/");
          const type = (entry.externalFileAttributes >>> 16) & 0o170000;
          accept(entry.fileName.startsWith(prefix) && (!type || type === (directory ? 0o040000 : 0o100000))
            && !entry.isEncrypted(), "Invalid mod archive root or file type");
          if (entry.fileName === prefix) continue;
          const path = entry.fileName.slice(prefix.length, directory ? -1 : undefined);
          layout.add(path, directory);
          if (directory) continue;
          size += entry.uncompressedSize;
          accept(size <= 8 * maxArchive && entry.uncompressedSize <= maxArchive, "Oversized mod archive");
          const staged = await zip.openReadStreamPromise(entry).then(stream => batch.receive(stream,
            {limit: entry.uncompressedSize, png: /\.png$/i.test(path)})).catch(error => { throw unreadable(error); });
          if (staged.size !== entry.uncompressedSize || staged.crc !== entry.crc32) {
            throw new Refusal("Corrupt mod entry " + path);
          }
          layout.files.push(describe(path, staged));
          stats.verifiedFiles++;
        }
        const file = layout.files.find(({path}) => path === "info.json");
        accept(file, "Missing source metadata");
        accept(file.size <= 1024 ** 2, "Oversized source metadata");
        const info = await metadata(file, batch).catch(error => { throw error instanceof SyntaxError ? new Refusal("Invalid mod metadata") : error; });
        accept(info?.name === name && info.version === version, "Mod metadata mismatch for " + name);
        const id = await batch.commit({kind: "mod", name, version, ...layout.finish()});
        const record = {...pin, sha256: archive.sha256, id};
        // Wrapper names belong to the archive. The files under that folder
        // determine the mod identity used by definitions and shared views.
        await writeRecord(archivePath(sha1), {...record, root: prefix.slice(0, -1)});
        return record;
      });
    } finally {
      zip?.close();
      await rm(archive.file, {force: true, maxRetries: 3});
    }
  }

  async function installation(game, id) {
    accept(exact(game), "Expected exact Factorio version");
    const selected = id ?? registry.choose(game) ?? (await readRecord(installationPath(game)))?.id;
    if (!selected) return;
    const source = await load(selected, !!id);
    accept(source.kind === "installation" && source.game === game, "Incompatible installation");
    if (source.external && !await registry.recover(source.id)) return;
    return source;
  }

  async function archive(input) {
    const {name, version, sha1} = modPin(input);
    const record = await retained(sha1);
    if (!record) return;
    accept(record.name === name && record.version === version && record.sha1 === sha1,
      "Mismatched retained archive " + name);
    const source = await load(record.id);
    check(source.kind === "mod" && source.name === name && source.version === version, "Invalid mod association");
    return source;
  }

  async function verify(source) {
    await forEachLimit(source.files, 8, entry => store.valid(entry));
  }

  // One lost object can be referenced by several trees. Prefer an archive
  // the controller can resupply, and request each damaged digest only once.
  function repairs(spec, game, mods) {
    const needed = new Set(store.damaged);
    const result = [];
    for (const source of [...mods, game]) {
      if (!source) continue;
      const affected = source.external ? !registry.find(source.id)
        : needed.size > 0 && source.files.filter(file => needed.delete(file.sha256)).length > 0;
      if (!affected) continue;
      if (source === game) result.push({kind: "installation", game: spec.game, installation: game.id});
      else result.push({kind: "archive", ...spec.mods.find(pin => pin.name === source.name)});
    }
    return result;
  }

  return {
    importInstallation: options => importing(batch => importInstallation(options, batch)),
    importMod,
    load, installation, archive, verify, repairs, stats, registry,
    listSources, listArtwork, sourceOriginal,
  };
}
