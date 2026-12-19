import {createHash} from "node:crypto";
import {createReadStream} from "node:fs";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {digest} from "@solarcloud7/graphics-catalog";

export const inputFiles = ["defines", "prototypes"];
const builtin = new Set(["base", "space-age", "quality", "elevated-rails", "recycler"]);
const version = /^\d+\.\d+\.\d+$/;

export function describePack(pack) {
  const assets = pack?.exportManifest?.assets;
  if (!pack || pack.isDeleted || !assets?.defines || !assets.prototypes) return undefined;
  const inputs = {};
  for (const key of inputFiles) {
    const [prefix, hash, ext, ...extra] = assets[key].split(".");
    if (prefix !== key || ext !== "json" || extra.length || !/^[a-f0-9]{40}$/.test(hash)) {
      throw new Error("Invalid exported " + key + " filename");
    }
    inputs[key] = hash;
  }
  const mods = [...pack.mods.values()].filter(m => m.enabled)
    .map(({name, version, sha1}) => ({name, version, sha1}))
    .sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const spec = {packId: pack.id, game: pack.factorioVersion, inputs, mods};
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
      if (!/^[a-f0-9]{40}$/.test(mod.sha1)) throw new Error("Missing pinned checksum for " + mod.name);
      const path = join(modsDir, mod.name + "_" + mod.version + ".zip");
      await checkHash(path, mod.sha1);
      roots[mod.name] = path;
    }
  }
  if (!roots.base) throw new Error("Pack has no enabled base mod");
  return roots;
}
