import {hash} from "node:crypto";
import {isVersion} from "../index.js";

const digest = value => hash("sha256", value);
const checksum = /^[a-f0-9]{40}$/;
const byName = (a, b) => a < b ? -1 : a > b ? 1 : 0;

// Factorio sells Space Age and its parts as one edition. Base-only packs work with the smaller download.
export const editionOf = pack => [...pack?.mods.values() ?? []].some(({name, enabled, sha1}) => enabled && !sha1
  && ["space-age", "quality", "elevated-rails", "recycler"].includes(name)) ? "expansion" : "alpha";

// Two packs with the same key have the same artwork. The service builds it the same way in its packs/dashboard.js.
// A test compares both.
export const requestKey = ({game, mods, settings}) =>
  digest(JSON.stringify({game, mods, settingsSha256: digest(Buffer.from(settings ?? "", "base64"))}));

// Only effective startup inputs participate. Clusterio's export files, locale,
// runtime settings, pack title and disabled mods are immaterial to the build.
export function describePack(pack, {gameVersion, modStore} = {}) {
  if (!pack || pack.isDeleted) return undefined;
  // The chosen version decides. The one written on the pack only counts when nobody chose.
  const game = gameVersion || pack.factorioVersion;
  if (!Number.isSafeInteger(pack.id) || !isVersion(game)) {
    throw Object.assign(new Error("Choose an exact Factorio version for this pack"), {code: "UNPINNED"});
  }
  const names = value => pack.constructor.getBuiltinModNames(value);
  const builtin = new Set(names(game)), elsewhere = new Set(names(pack.factorioVersion));
  const mods = [];
  for (const mod of pack.mods.values()) {
    if (!mod.enabled) continue;
    const {name} = mod;
    if (!/^[\w .-]+$/.test(name) || !isVersion(mod.version)) throw new Error("The mod pack lists " + name + " with the version " + mod.version + ", which can't be used");
    if (builtin.has(name)) mods.push({name, version: game});
    // Another Factorio version has this one built in. Here it doesn't exist.
    else if (elsewhere.has(name) && !mod.sha1) continue;
    else {
      const archive = modStore?.getMod(name, mod.version);
      const sha1 = mod.sha1 ?? archive?.sha1;
      if (!checksum.test(sha1) || (archive && sha1 !== archive.sha1)) {
        throw new Error("Missing or conflicting archive checksum for " + name);
      }
      mods.push({name, version: mod.version, sha1});
    }
  }
  // Factorio 2.1 moved the recycler out of Quality, so packs from before don't list it.
  const has = name => mods.some(mod => mod.name === name);
  if (builtin.has("recycler") && !pack.mods.has("recycler") && (has("quality") || has("space-age"))) {
    mods.push({name: "recycler", version: game});
  }
  if (!has("base")) throw new Error("Pack has no enabled base mod");
  mods.sort((a, b) => byName(a.name, b.name));
  // Reuse the host application’s ModPack class and serializer, without importing a second Clusterio runtime.
  const startup = new pack.constructor();
  startup.factorioVersion = game;
  startup.settings.startup = new Map([...(pack.settings?.startup ?? [])].sort(([a], [b]) => byName(a, b)));
  // The standalone importer omits mod-settings.dat for Factorio defaults.
  // An empty controller map expresses precisely that same selection.
  const dat = startup.settings.startup.size ? startup.toModSettingsDat() : undefined, settings = dat?.toString("base64");
  // A controller change detector only. The service chooses the verified revision.
  return {packId: pack.id, game, mods, settings, settingsSha256: digest(dat ?? ""), inputKey: requestKey({game, mods, settings})};
}
