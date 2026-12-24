import {accept} from "../refusal.js";
import {isDigest} from "../storage/store.js";
import {exact, modName, modPin} from "../acquisition/paths.js";

export function parseSpec(input) {
  accept(input && typeof input === "object", "Expected a pack specification");
  const {game, mods, settings, installation, build} = input;
  accept(exact(game) && Array.isArray(mods) && mods.length <= 4096, "Expected exact game version and enabled mods");
  accept(installation === undefined || isDigest(installation), "Invalid installation identity");
  accept(build === undefined || Number.isSafeInteger(build) && build > 0, "Expected positive build number");
  const names = new Set();
  const pins = mods.map(mod => {
    accept(mod && typeof mod === "object", "Invalid mod pin");
    const name = modName(mod.name);
    accept(!names.has(name.toLowerCase()) && mod.enabled !== false, "Invalid or duplicate enabled mod");
    names.add(name.toLowerCase());
    if (mod.sha1 !== undefined) return modPin(mod);
    accept(mod.version === game, "Unpinned archive or incompatible built-in " + name);
    return {name, version: game};
  }).sort((a, b) => a.name < b.name ? -1 : 1);
  accept(pins.some(mod => mod.name === "base" && !mod.sha1), "Pack needs the built-in base");
  if (settings !== undefined) {
    accept(typeof settings === "string" && settings.length <= 4 * 1024 ** 2, "Expected base64 settings");
    const bytes = Buffer.from(settings, "base64");
    accept(bytes.toString("base64") === settings && bytes.length >= 9 &&
      [0, 2, 4].map(offset => bytes.readUInt16LE(offset)).join(".") === game, "Incompatible startup settings");
  }
  return {game, installation, build, mods: pins, settings};
}

// A selection can be pending while the controller supplies missing archives.
// A pinned revision records the concrete retained manifests, never mutable defaults.
export async function inventory(sources, spec) {
  const game = await sources.installation(spec.game, spec.installation);
  const missing = [];
  if (!game) missing.push({kind: "installation", game: spec.game});
  const mods = [];
  for (const pin of spec.mods) {
    if (game) {
      accept(game.builtins.includes(pin.name) === !pin.sha1, "Invalid built-in or unpinned mod " + pin.name);
    }
    if (!pin.sha1) continue;
    const source = await sources.archive(pin);
    if (source) mods.push(source);
    else missing.push({kind: "archive", ...pin});
  }
  return {game, mods, missing};
}
