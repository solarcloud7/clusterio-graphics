import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {digest} from "@solarcloud7/graphics-catalog";

export const inputFiles = ["defines", "prototypes"];
const builtin = new Set(["base", "space-age", "quality", "elevated-rails", "recycler"]);
const version = /^\d+\.\d+\.\d+$/;
const checksum = /^[a-f0-9]{40}$/;

function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasFields(value, fields) {
  return record(value) && Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k));
}

// Resolve only a partial Clusterio version and its generated x.y.0 built-ins.
// The descriptor owns its mod records. Never modify Clusterio's pack or config.
function applyOverride(spec, pack, pin) {
  const manifest = pack.exportManifest;
  if (!hasFields(pin, ["factorioVersion", "game", "defines", "prototypes", "exportedAt", "builtins", "mods"])
    || !record(pin.mods) || !Array.isArray(pin.builtins)) throw new Error("Invalid graphics pack override");
  if (typeof spec.game !== "string" || !/^\d+\.\d+$/.test(spec.game) || pin.factorioVersion !== spec.game
    || typeof pin.game !== "string" || !version.test(pin.game)) {
    throw new Error("Graphics override requires the matching partial version and an exact target version");
  }
  if (typeof pin.exportedAt !== "string" || !pin.exportedAt || pin.exportedAt !== manifest.exportedAt
    || inputFiles.some(key => pin[key] !== manifest.assets[key])) {
    throw new Error("Graphics override does not match this export");
  }
  const expected = new Set(pin.builtins);
  if (!expected.has("base") || expected.size !== pin.builtins.length) {
    throw new Error("Graphics override needs base and unique built-in names");
  }
  // A 2.0 pack has no recycler record by default. Allow an operator to attest
  // its presence in the 2.1 export, never to turn a disabled mod back on.
  const implicitRecycler = spec.game === "2.0" && pin.game.startsWith("2.1.")
    && expected.has("recycler") && !pack.mods.has("recycler");
  if (implicitRecycler) expected.delete("recycler");
  if (expected.size + Object.keys(pin.mods).length !== spec.mods.length) {
    throw new Error("Graphics override must match all enabled mods");
  }
  for (const mod of spec.mods) {
    if (builtin.has(mod.name)) {
      if (!expected.delete(mod.name) || mod.version !== spec.game + ".0" || mod.sha1 !== undefined) {
        throw new Error("Graphics override cannot replace built-in " + mod.name);
      }
      mod.version = pin.game;
    } else {
      const entry = Object.hasOwn(pin.mods, mod.name) && pin.mods[mod.name];
      if (!hasFields(entry, ["version", "sha1"]) || entry.version !== mod.version
        || typeof entry.version !== "string" || !version.test(entry.version)
        || typeof entry.sha1 !== "string" || !checksum.test(entry.sha1)
        || (mod.sha1 !== undefined && mod.sha1 !== entry.sha1)) {
        throw new Error("Missing or conflicting graphics pin for " + mod.name);
      }
      mod.sha1 = entry.sha1;
    }
  }
  if (expected.size) throw new Error("Graphics override contains unexpected built-ins");
  spec.source = {factorioVersion: spec.game, exportedAt: pin.exportedAt};
  if (implicitRecycler) {
    spec.mods.push({name: "recycler", version: pin.game});
    spec.source.implicitRecycler = true;
  }
  spec.game = pin.game;
}

export function describePack(pack, overrides) {
  const assets = pack?.exportManifest?.assets;
  if (!pack || pack.isDeleted || !assets?.defines || !assets.prototypes) return undefined;
  const inputs = {};
  for (const key of inputFiles) {
    const [prefix, hash, ext, ...extra] = assets[key].split(".");
    if (prefix !== key || ext !== "json" || extra.length || !checksum.test(hash)) {
      throw new Error("Invalid exported " + key + " filename");
    }
    inputs[key] = hash;
  }
  const mods = [...pack.mods.values()].filter(m => m.enabled)
    .map(({name, version, sha1}) => ({name, version, sha1}));
  const spec = {packId: pack.id, game: pack.factorioVersion, inputs, mods};
  if (record(overrides) && Object.hasOwn(overrides, pack.id)) {
    applyOverride(spec, pack, overrides[pack.id]);
  }
  if (!version.test(spec.game)) throw new Error("A full Factorio version is required");
  mods.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return {...spec, revision: digest(JSON.stringify(spec))};
}

export async function checkHash(file, expected) {
  const hash = createHash("sha1");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest("hex") !== expected) throw new Error("Source checksum mismatch");
}

export async function resolveRoots(spec, dataDir, modsDir) {
  if (!dataDir) throw new Error("Headless host. Set graphics.data_directory on a graphics-capable host.");
  if (!version.test(spec.game)) throw new Error("A full Factorio version is required");
  const roots = Object.create(null);
  roots.core = join(dataDir, "core");
  for (const mod of spec.mods) {
    if (!/^[\w .-]+$/.test(mod.name) || !version.test(mod.version) || Object.hasOwn(roots, mod.name)) {
      throw new Error("Invalid or duplicate mod");
    }
    if (builtin.has(mod.name)) {
      const dir = join(dataDir, mod.name);
      const info = JSON.parse(await readFile(join(dir, "info.json"), "utf8"));
      if (info.name !== mod.name || info.version !== spec.game || mod.version !== spec.game) {
        throw new Error("Factorio version mismatch for " + mod.name);
      }
      roots[mod.name] = dir;
    } else {
      if (!checksum.test(mod.sha1)) throw new Error("Missing pinned checksum for " + mod.name);
      const path = join(modsDir, mod.name + "_" + mod.version + ".zip");
      await checkHash(path, mod.sha1);
      roots[mod.name] = path;
    }
  }
  if (!roots.base) throw new Error("Pack has no enabled base mod");
  return roots;
}
