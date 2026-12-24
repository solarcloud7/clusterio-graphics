import {hash} from "node:crypto";

const digest = value => hash("sha256", value);
const version = /^\d+\.\d+\.\d+$/;
const checksum = /^[a-f0-9]{40}$/;
const byName = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Only effective startup inputs participate. Clusterio's export files, locale,
// runtime settings, pack title and disabled mods are immaterial to the build.
export function describePack(pack, {gameVersion, modStore} = {}) {
  if (!pack || pack.isDeleted) return undefined;
  const target = pack.factorioVersion;
  const partial = /^\d+\.\d+$/.test(target);
  const game = partial ? gameVersion : target;
  if (!Number.isSafeInteger(pack.id) || !version.test(game) || (partial && !game.startsWith(target + "."))) {
    throw Object.assign(new Error("Set graphics.game_version to an exact build matching " + target), {code: "UNPINNED"});
  }
  const builtin = new Set(pack.constructor.getBuiltinModNames(game));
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
  // The standalone importer omits mod-settings.dat for Factorio defaults.
  // An empty controller map expresses precisely that same selection.
  const settings = startup.settings.startup.size ? startup.toModSettingsDat() : undefined;
  const inputs = {game, mods, settingsSha256: digest(settings ?? "")};
  // A controller change detector only. The service chooses the verified revision.
  return {packId: pack.id, ...inputs, settings: settings?.toString("base64"),
    inputKey: digest(JSON.stringify(inputs))};
}
