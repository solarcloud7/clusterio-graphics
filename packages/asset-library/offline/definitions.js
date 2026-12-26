import {execFile} from "node:child_process";
import {createHash, hash, randomUUID} from "node:crypto";
import {createReadStream} from "node:fs";
import {copyFile, glob, link, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";
import {buffer} from "node:stream/consumers";
import {promisify} from "node:util";

const fullVersion = /^\d+\.\d+\.\d+$/;
const maxDumpBytes = 512 * 1024 ** 2;
const active = new Map();
const sha = bytes => hash("sha256", bytes);
const parse = data => JSON.parse(data.toString("utf8").replace(/^\uFEFF/, ""));

async function fileHash(path, algorithm = "sha256") {
  const digest = createHash(algorithm);
  for await (const bytes of createReadStream(path)) digest.update(bytes);
  return digest.digest("hex");
}

// The full client documents its own defines.prototypes. These are type memberships,
// independent of which particular prototypes the enabled mods create or rewrite.
export function categories(bytes, game) {
  const api = parse(bytes);
  const groups = api.defines?.find(row => row.name === "prototypes")?.subkeys;
  if (api.application_version !== game || !groups?.length) throw new Error("Missing matching runtime API definitions");
  const prototypes = Object.fromEntries(groups.map(({name, values}) =>
    [name, Object.fromEntries(values.map(type => [type.name, 0]))]));
  if (!Object.hasOwn(prototypes.item ?? {}, "item") || !prototypes.entity) throw new Error("Incomplete prototype categories");
  return {prototypes};
}

// Verify even mods without a settings.lua or data.lua line in the Factorio log.
async function checkArchive(filename, mod) {
  const {default: yauzl} = await import("yauzl");
  const zip = await yauzl.openPromise(filename, {autoClose: false, strictFileNames: true});
  try {
    let metadata;
    for await (const entry of zip.eachEntry()) {
      if (!/^[^/]+\/info\.json$/.test(entry.fileName)) continue;
      if (metadata || entry.uncompressedSize > 1024 ** 2) throw new Error("Invalid mod metadata");
      metadata = entry;
    }
    if (!metadata) throw new Error("Missing mod metadata for " + mod.name);
    const info = parse(await buffer(await zip.openReadStreamPromise(metadata)));
    if (info.name !== mod.name || info.version !== mod.version) throw new Error("Mod version mismatch for " + mod.name);
  } finally {
    zip.close();
  }
}

async function identify({roots, game, mods, settings, executable}) {
  if (typeof game !== "string" || !fullVersion.test(game)) throw new Error("An exact Factorio version is required");
  if (settings && (settings.length < 9 || [0, 2, 4].map(offset => settings.readUInt16LE(offset)).join(".") !== game)) {
    throw new Error("Expected mod-settings.dat bytes for the exact game version");
  }
  const data = dirname(resolve(roots.core));
  const client = dirname(data);
  const binary = resolve(executable ?? join(client, "bin", process.arch === "arm64" ? "arm64" : "x64",
    process.platform === "win32" ? "factorio.exe" : "factorio"));
  if (/[\r\n]/.test(data)) throw new Error("Invalid data directory");
  const api = await readFile(join(client, "doc-html", "runtime-api.json"));
  const defines = categories(api, game);
  const builtin = new Set();
  for (const dir of await readdir(data, {withFileTypes: true})) {
    if (dir.isDirectory() && dir.name !== "core" && await stat(join(data, dir.name, "info.json"),
      {throwIfNoEntry: false})) builtin.add(dir.name);
  }
  const pins = mods.map(({name, version, sha1, enabled}) => {
    if (typeof name !== "string" || !/^[\w .-]+$/.test(name) || /[. ]$/.test(name) || name === "core"
      || typeof version !== "string" || !fullVersion.test(version) || enabled === false || !Object.hasOwn(roots, name)) {
      throw new Error("Invalid enabled mod");
    }
    if (builtin.has(name)) {
      if (version !== game || resolve(roots[name]) !== join(data, name)) throw new Error("Mismatched built-in " + name);
      return {name, version};
    }
    if (typeof sha1 !== "string" || !/^[a-f0-9]{40}$/.test(sha1)) throw new Error("Unpinned mod archive " + name);
    return {name, version, sha1};
  }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const names = new Set(pins.map(mod => mod.name));
  if (!builtin.has("base") || !names.has("base") || names.size !== pins.length) {
    throw new Error("Pack needs base and unique enabled mods");
  }
  // Include the actual data-stage scripts. A modified local build can keep the same version.
  const scripts = createHash("sha256");
  for (const {name, sha1} of [{name: "core"}, ...pins]) {
    const path = roots[name];
    if (sha1) {
      if (await fileHash(path, "sha1") !== sha1) throw new Error("Mod checksum mismatch for " + name);
      continue;
    }
    const info = parse(await readFile(join(path, "info.json")));
    if (info.name !== name || name !== "core" && info.version !== game) throw new Error("Client version mismatch for " + name);
    const files = await Array.fromAsync(glob("**/*.lua", {cwd: path, exclude: ["graphics/**", "sound/**", "locale/**"]}));
    for (const file of ["info.json", ...files.sort()]) {
      scripts.update(JSON.stringify([name, file, sha(await readFile(join(path, file)))]));
    }
  }
  const inputs = {
    game, mods: pins, executableSha256: await fileHash(binary), runtimeApiSha256: sha(api),
    scriptsSha256: scripts.digest("hex"), settingsSha256: sha(settings ?? ""),
  };
  const manifest = [...new Set([...builtin, ...names])].map(name => ({name, enabled: names.has(name)}));
  return {data, binary, defines, manifest, inputs, inputKey: sha(JSON.stringify(inputs))};
}

// The Steam distribution reports "steam" in the edition field. Use the
// same startup record for version, build and edition in dumps and captures.
export function factorioBuild(log) {
  const header = /(?:^|; )Factorio (\d+\.\d+\.\d+) \(build (\d+),([^)\r\n]*)\)/m.exec(log);
  if (!header) return undefined;
  const fields = header[3].split(",").map(value => value.trim());
  const full = (fields.includes("full") || fields.includes("steam"))
    && !fields.includes("headless") && !fields.includes("demo");
  return {game: header[1], build: Number(header[2]), full};
}

function verifyRun(log, inputs, requireFull) {
  const runtime = factorioBuild(log);
  if (!runtime || runtime.game !== inputs.game) throw new Error("Unexpected Factorio executable version");
  if (requireFull && !runtime.full) {
    throw new Error("Expected the registered full Factorio client");
  }
  if (/Error GlobalModSettings|failed to (?:read|load) mod settings|invalid mod settings/i.test(log)) {
    throw new Error("Factorio rejected mod-settings.dat");
  }
  const records = [...log.matchAll(/^\s*[\d.]+ Checksum (?:for (?!script __)|of )(.+?): (\d+)\s*$/gm)];
  const checksums = Object.fromEntries(records.map(([, name, checksum]) => [name, checksum]));
  const prototypes = [...log.matchAll(/^\s*[\d.]+ Prototype list checksum: (\d+)\s*$/gm)];
  if (records.length !== Object.keys(checksums).length || prototypes.length !== 1) {
    throw new Error("Missing or contradictory Factorio checksums");
  }
  const prototypeChecksum = prototypes[0][1];
  const expected = ["core", ...inputs.mods.map(m => m.name)];
  if (!prototypeChecksum || Object.keys(checksums).length !== expected.length
    || expected.some(name => !Object.hasOwn(checksums, name))) throw new Error("Factorio loaded a different mod set");
  const edition = /\(build \d+,[^)]+\bsteam\b/.test(log) ? "steam" : runtime.full ? "full" : "headless";
  return {build: runtime.build, edition, checksums, prototypeChecksum};
}

async function launch(binary, args, options) {
  try {
    await promisify(execFile)(binary, args, {...options, windowsHide: true, maxBuffer: 16 * 1024 ** 2});
  } catch (cause) {
    const action = args.includes("--create") ? "--create" : "--dump-data";
    throw new Error(cause.killed ? "Factorio timed out" : "Factorio " + action + " failed (" + cause.code + ")", {cause});
  }
}

// The one-shot offline exporter must keep the verified inputs alive until
// rendering ends. Never open a caller's mutable ZIP a second time.
const snapshots = new WeakSet();
export async function withArchives(options, build) {
  const roots = {...options.roots};
  const mods = structuredClone(options.mods);
  const inputs = {...options, roots, mods};
  if (!mods.some(mod => mod.sha1)) return build(inputs);
  const work = await mkdtemp(join(tmpdir(), "asset-archives-"));
  try {
    for (const {name, sha1} of mods) {
      if (!sha1) continue;
      if (!Object.hasOwn(roots, name)) throw new Error("Missing pinned archive");
      const file = join(work, randomUUID() + ".zip");
      await copyFile(roots[name], file);
      roots[name] = file;
    }
    snapshots.add(roots);
    return await build(inputs);
  } finally {
    snapshots.delete(roots);
    await rm(work, {recursive: true, force: true, maxRetries: 3});
  }
}

// Diagnostics and dumps must use the same private inputs and verify the same load log.
export async function createVerified({request, settings, timeoutMs = 90_000, run = launch}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) throw new Error("Invalid map timeout");
  return execute({...request, privateHome: true, requireFull: true}, settings, timeoutMs, run, true);
}

async function execute(request, settings, timeout, run, create = false) {
  const {manifest, inputs: pins, prepare} = request;
  const work = await mkdtemp(join(tmpdir(), "asset-definitions-"));
  try {
    const dir = join(work, "mods");
    const config = join(work, "config.ini");
    await mkdir(dir);
    const {data, binary} = await prepare(dir);
    if (/[\r\n]/.test(data)) throw new Error("Invalid data directory");
    await writeFile(config, "[path]\nread-data=" + data + "\nwrite-data=" + work + "\n");
    await writeFile(join(dir, "mod-list.json"), JSON.stringify({mods: manifest}));
    if (settings) await writeFile(join(dir, "mod-settings.dat"), settings);
    const started = performance.now();
    try {
      const options = {cwd: work, timeout};
      if (request.privateHome) {
        const env = {HOME: work, USERPROFILE: work, TMPDIR: work, TEMP: work, TMP: work};
        for (const key of ["PATH", "SystemRoot", "WINDIR", "LANG"]) {
          if (process.env[key]) env[key] = process.env[key];
        }
        options.env = env;
      }
      const action = create ? ["--create", join(work, "measurement.zip")] : ["--dump-data"];
      await run(binary, ["--config", config, "--mod-directory", dir, ...action], options);
    } finally {
      request.measured?.(Math.round(performance.now() - started));
    }
    const log = await readFile(join(work, "factorio-current.log"), "utf8");
    const runtime = verifyRun(log, pins, request.requireFull);
    if (create) return {runtime, log};
    const file = join(work, "script-output", "data-raw-dump.json");
    if ((await stat(file)).size > maxDumpBytes) throw new Error("Prototype dump exceeds 512 MiB");
    const bytes = await readFile(file);
    const prototypes = parse(bytes);
    if (!prototypes.item || !prototypes.recipe) throw new Error("Incomplete prototype dump");
    return {runtime, bytes, prototypes};
  } finally {
    await rm(work, {recursive: true, force: true, maxRetries: 3});
  }
}

async function publish(file, bytes) {
  const temporary = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temporary, bytes);
    await rename(temporary, file);
  } finally {
    await rm(temporary, {force: true});
  }
}

// Only the immutable request participates in the key. No Clusterio IDs, timestamps
// or previous export data are needed. Preserve the exact game output for other tools.
export async function resolveDefinitions(options, run = launch) {
  const {directory, roots, timeoutMs} = options;
  if (options.settings !== undefined && !(options.settings instanceof Uint8Array)) throw new Error("Expected mod-settings.dat bytes");
  const settings = options.settings && Buffer.from(options.settings);
  const request = await identify({...options, settings});
  request.prepare = async dir => {
    for (const mod of request.inputs.mods) {
      if (!mod.sha1) continue;
      const file = join(dir, mod.name + "_" + mod.version + ".zip");
      if (snapshots.has(roots)) {
        await link(roots[mod.name], file);
      } else {
        await copyFile(roots[mod.name], file);
        if (await fileHash(file, "sha1") !== mod.sha1) throw new Error("Mod changed during copy");
      }
      await checkArchive(file, mod);
    }
    return request;
  };
  return resolveVerified({directory, request, settings, timeoutMs, run});
}

// A service-owned manifest supplies immutable identities. Build the runnable
// view only on a miss. A cache lookup never needs the registering machine.
export async function resolveVerified({directory, request, settings, timeoutMs = 300_000, run = launch}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1) throw new Error("Invalid dump timeout");
  if (request.inputKey !== sha(JSON.stringify(request.inputs))) throw new Error("Invalid definition key");
  const output = resolve(directory, request.inputKey);
  // A read-only lookup must never queue a launch or make a concurrent repair fail.
  if (request.cacheOnly) return readOrDump(output, request, settings, timeoutMs, run);
  // Coalesce overlapping callers but give each its own parsed, mutable data.
  const pending = active.get(output);
  if (pending) await pending;
  const read = readOrDump(output, request, settings, timeoutMs, run);
  active.set(output, read);
  try {
    return await read;
  } finally {
    if (active.get(output) === read) active.delete(output);
  }
}

async function readOrDump(output, request, settings, timeoutMs, run) {
  const {inputKey, inputs, defines} = request;
  const dumpPath = join(output, "data-raw-dump.json");
  const indexPath = join(output, "identity.json");
  try {
    const {identitySha256, ...definitionIdentity} = parse(await readFile(indexPath)) ?? {};
    const {inputKey: key, dumpSha256} = definitionIdentity;
    if (key === inputKey && identitySha256 === sha(JSON.stringify(definitionIdentity))
      && (await stat(dumpPath)).size <= maxDumpBytes) {
      const bytes = await readFile(dumpPath);
      if (sha(bytes) === dumpSha256) return {prototypes: parse(bytes), defines, definitionIdentity, dumpPath, cached: true};
    }
  } catch (error) {
    if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
  }
  if (request.cacheOnly) throw new Error("Saved definitions are missing or damaged");
  // A service queues only a cache miss. Start workspace checks and timing after the wait.
  const dump = () => execute(request, settings, timeoutMs, run);
  const {runtime, bytes, prototypes} = await (request.schedule ? request.schedule(dump) : dump());
  const definitionIdentity = {...inputs, inputKey, ...runtime, dumpSha256: sha(bytes)};
  await mkdir(output, {recursive: true});
  await publish(dumpPath, bytes);
  await publish(indexPath, JSON.stringify({...definitionIdentity, identitySha256: sha(JSON.stringify(definitionIdentity))}));
  return {prototypes, defines, definitionIdentity, dumpPath, cached: false};
}
