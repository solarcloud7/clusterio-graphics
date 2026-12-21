import {join} from "node:path";
import {digest} from "@solarcloud7/clusterio-asset-library/provider";

const builtin = new Set(["base", "space-age", "quality", "elevated-rails", "recycler"]);
const version = /^\d+\.\d+\.\d+$/;
const checksum = /^[a-f0-9]{40}$/;
const byName = (a, b) => a < b ? -1 : a > b ? 1 : 0;

export function externalMods(spec) {
  return spec.mods.filter(mod => !builtin.has(mod.name));
}

// Only effective startup inputs participate. Clusterio's export files, locale,
// runtime settings, pack title and disabled mods are immaterial to the build.
export function describePack(pack, {gameVersion, modStore} = {}) {
  if (!pack || pack.isDeleted) return undefined;
  const target = pack.factorioVersion;
  const partial = /^\d+\.\d+$/.test(target);
  const game = partial ? gameVersion : target;
  if (!Number.isSafeInteger(pack.id) || !version.test(game) || (partial && !game.startsWith(target + "."))) {
    throw new Error("Set graphics.game_version to an exact build matching " + target);
  }
  const mods = [];
  for (const mod of pack.mods.values()) {
    if (!mod.enabled) continue;
    const {name} = mod;
    if (!/^[\w .-]+$/.test(name) || !version.test(mod.version)) throw new Error("Invalid mod pin");
    if (builtin.has(name)) {
      if (mod.version !== game && !(partial && mod.version === target + ".0")) {
        throw new Error("Inconsistent built-in version for " + name);
      }
      mods.push({name, version: game});
    } else {
      const archive = modStore?.getMod(name, mod.version);
      const sha1 = mod.sha1 ?? archive?.sha1;
      if (!checksum.test(sha1) || (archive && sha1 !== archive.sha1)) {
        throw new Error("Missing or conflicting archive checksum for " + name);
      }
      mods.push({name, version: mod.version, sha1});
    }
  }
  if (!mods.some(mod => mod.name === "base")) throw new Error("Pack has no enabled base mod");
  mods.sort((a, b) => byName(a.name, b.name));
  // Reuse the host application’s ModPack class and serializer, without importing a second Clusterio runtime.
  const startup = new pack.constructor();
  startup.factorioVersion = game;
  startup.settings.startup = new Map([...(pack.settings?.startup ?? [])].sort(([a], [b]) => byName(a, b)));
  const settings = startup.toModSettingsDat();
  const inputs = {game, mods, settingsSha256: digest(settings)};
  // One build identity can serve distinct pack IDs with identical inputs.
  return {packId: pack.id, ...inputs, settings: settings.toString("base64"),
    revision: digest(JSON.stringify(["principal-v1", inputs]))};
}

// Construct paths from the pin set. The library verifies source bytes and
// metadata before resolving or reusing any definitions.
export function resolveRoots(spec, dataDir, modsDir) {
  if (!dataDir) throw new Error("Headless host. Set graphics.data_directory on the catalog build host.");
  if (!version.test(spec.game)) throw new Error("A full Factorio version is required");
  const roots = Object.create(null);
  roots.core = join(dataDir, "core");
  for (const mod of spec.mods) {
    if (!/^[\w .-]+$/.test(mod.name) || !version.test(mod.version) || Object.hasOwn(roots, mod.name)) {
      throw new Error("Invalid or duplicate mod");
    }
    if (builtin.has(mod.name)) {
      roots[mod.name] = join(dataDir, mod.name);
    } else {
      if (!checksum.test(mod.sha1)) throw new Error("Missing pinned checksum for " + mod.name);
      roots[mod.name] = join(modsDir, mod.name + "_" + mod.version + ".zip");
    }
  }
  if (!roots.base) throw new Error("Pack has no enabled base mod");
  return roots;
}
