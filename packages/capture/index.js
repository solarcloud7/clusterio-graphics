import {hash} from "node:crypto";
import {access, copyFile, mkdir, mkdtemp, readFile, rename, rm, rmdir, writeFile} from "node:fs/promises";
import {basename, join, resolve} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {isDeepStrictEqual} from "node:util";
import {PNG} from "pngjs";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {withArchives} from "@solarcloud7/clusterio-asset-library/offline";
import {normalizeScene, inspectFrame, blueprintOffset} from "./scene.js";
import {graphics, runClient} from "./runtime.js";
import {diagnostic} from "./shadows.js";

export {project} from "./scene.js";

const sha = value => hash("sha256", value);
const digest = value => sha(JSON.stringify(value));
const json = async path => JSON.parse(await readFile(path, "utf8"));
const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const file = name => readFile(new URL(name, import.meta.url));
const entries = object => Object.entries(object).sort(([a], [b]) => a < b ? -1 : 1);

async function sourceArt(scene, prototypes, roots, verified) {
  const paths = new Set();
  function scan(value) {
    if (typeof value === "string" && value.startsWith("__") && /\.png$/i.test(value)) paths.add(value);
    if (value && typeof value === "object") Object.values(value).forEach(scan);
  }
  for (const {name, type} of scene.entities) scan(prototypes[type]?.[name]);
  scan(prototypes.tile?.[scene.background]);
  const sources = await AssetLibrary.openSources(roots);
  const textures = {}, unsupported = [];
  try {
    for (const name of [...paths].sort()) {
      const image = await sources.getTexture(name);
      if (image) {
        textures[name] = sha(await image.toPNG());
        verified.set(name, {width: image.width, height: image.height, sha256: textures[name]});
      } else unsupported.push(name);
    }
  } finally {
    await sources.close();
  }
  return {textures, unsupported};
}

function originalIdentity(pack, runtime) {
  const mods = Object.fromEntries(pack.mods.map(m => [m.name, m.version]));
  if (!isDeepStrictEqual(runtime.mods, {...mods, [diagnostic]: "1.0.0"})) throw new Error("Loaded mods do not match request");
  const {core, ...checksums} = pack.checksums;
  const startupSha256 = digest(entries(runtime.startup));
  // Same ordering as the Atlas inventory. Keep probe checksums out of the original identity.
  return digest([entries(mods), entries(runtime.features), entries(checksums), startupSha256, pack.prototypeChecksum]);
}

async function inspect(folder, request, read) {
  const {scene, original} = request;
  const load = async name => JSON.parse(await read(join(folder, name)));
  async function image(file) {
    const bytes = await read(join(folder, file));
    if (bytes.length < 33 || bytes.readUInt32BE(16) !== scene.width || bytes.readUInt32BE(20) !== scene.height) {
      throw new Error("Incorrect framing for " + file);
    }
    PNG.sync.read(bytes);
  }
  const runtime = await load("runtime.json");
  const packIdentity = originalIdentity(original, runtime);
  if (runtime.daytime !== 0 || runtime.background !== scene.background || runtime.surface !== "reference"
    || !runtime.railIds?.["straight-rail"]) throw new Error("Incomplete runtime inventory");
  if ((await load("empty.json")).screenshotTick !== scene.emptyTick) throw new Error("Incorrect background tick");
  await image("empty.png");
  const frames = [];
  for (const tick of scene.frames) {
    const frame = await load(tick + ".json");
    inspectFrame(scene, tick, frame, runtime.railIds);
    await image(tick + ".png");
    const item = {tick};
    if (Object.keys(frame.blueprintEntities).length) {
      item.blueprintOffset = blueprintOffset(await read(join(folder, tick + ".bp")), frame.blueprintEntities);
    }
    frames.push(item);
  }
  return {frames, packIdentity};
}

// Recheck each expected file independent of consumer state. Never accept unmanifested legacy screenshots.
export async function openReference(directory, key, expectedEvidence) {
  if (!validHash(key)) throw new Error("Invalid reference key");
  const folder = resolve(directory, "captures", key);
  const {evidence, ...manifest} = await json(join(folder, "manifest.json"));
  const {request, files, diagnosticIdentity, shadows} = manifest;
  if (manifest.schema !== 1 || digest(request) !== key || digest(manifest) !== evidence
    || expectedEvidence !== undefined && expectedEvidence !== evidence
    || !validHash(diagnosticIdentity?.dumpSha256) || !validHash(shadows?.patchSha256)
    || !Array.isArray(shadows.changes) || !validHash(request.original.inputKey)) {
    throw new Error("Reference identity or shadow evidence mismatch");
  }
  if (!isDeepStrictEqual(request.scene, normalizeScene(request.scene))) throw new Error("Invalid recorded scene");
  const dumpPath = resolve(directory, "definitions", request.original.inputKey, "data-raw-dump.json");
  if (sha(await readFile(dumpPath)) !== request.original.dumpSha256) throw new Error("Changed original prototype dump");
  const verified = await inspect(folder, request, async path => {
    const bytes = await readFile(path);
    if (sha(bytes) !== files[basename(path)]) throw new Error("Damaged reference " + path);
    return bytes;
  });
  if (!isDeepStrictEqual(verified, manifest.observations)) throw new Error("Invalid recorded observations");
  return {key, evidence, folder, dumpPath, ...manifest};
}

async function produce(options, definitions, request, control, key) {
  const {directory} = options;
  const folder = resolve(directory, "captures", key);
  await mkdir(resolve(directory, "captures"), {recursive: true});
  const lock = folder + ".pending";
  const deadline = Date.now() + 3 * (options.timeoutMs ?? 300000);
  for (;;) {
    try {
      await access(folder);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      try {
        await mkdir(lock);
        break;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        if (Date.now() >= deadline) throw new Error("Timed out waiting for capture " + key);
        await delay(200);
        continue;
      }
    }
    return {...await openReference(directory, key), cached: true};
  }
  try {
    // Another producer can have published just before this lock was acquired.
    try { await access(folder); } catch (err) {
      if (err.code !== "ENOENT") throw err;
      return await render(options, definitions, request, control, key, folder);
    }
    return {...await openReference(directory, key), cached: true};
  } finally {
    await rmdir(lock);
  }
}

async function render(options, definitions, request, control, key, folder) {
  const {directory} = options;
  const work = await mkdtemp(resolve(directory, ".capture-"));
  try {
    const {output, shadows, diagnosticIdentity} = await runClient(work, options, definitions, request.scene, control);
    const staged = join(work, "reference");
    await mkdir(staged);
    const files = {};
    const observations = await inspect(output, request, async path => {
      const name = basename(path);
      await copyFile(path, join(staged, name));
      const bytes = await readFile(join(staged, name));
      files[name] = sha(bytes);
      return bytes;
    });
    const manifest = {schema: 1, request, diagnosticIdentity, shadows, observations, files};
    const evidence = digest(manifest);
    await writeFile(join(staged, "manifest.json"), JSON.stringify({...manifest, evidence}, null, 2));
    await rename(staged, folder);
    return {...await openReference(directory, key, evidence), cached: false};
  } finally {
    await rm(work, {recursive: true, force: true, maxRetries: 3});
  }
}

const inflight = new Map();
export async function capture(options) {
  return withArchives(options, async pinned => {
    const definitions = await AssetLibrary.resolveDefinitions({...pinned, directory: resolve(pinned.directory, "definitions")});
    return captureResolved(pinned, definitions);
  });
}

export function captureRetained({definitions, ...options}) {
  return captureResolved(options, definitions);
}

async function captureResolved(options, definitions) {
  options = {...options, settings: options.settings && Buffer.from(options.settings), verified: new Map()};
  const scene = normalizeScene(structuredClone(options.scene));
  if (!options.executable || options.mods.some(m => m.name === diagnostic)) throw new Error("Invalid capture client or mod list");
  const original = definitions.definitionIdentity;
  const sources = await sourceArt(scene, definitions.prototypes, options.roots, options.verified);
  const control = await file("control.lua");
  const tools = {};
  for (const name of ["index.js", "runtime.js", "scene.js", "shadows.js", "control.lua"]) tools[name] = sha(await file(name));
  const request = {scene, original, sources, graphics, tools};
  const key = digest(request);
  const id = resolve(options.directory, key);
  if (!inflight.has(id)) {
    const pinned = {...options, mods: original.mods, game: original.game, executable: resolve(options.executable)};
    inflight.set(id, produce(pinned, definitions, request, control, key).finally(() => inflight.delete(id)));
  }
  return inflight.get(id);
}
