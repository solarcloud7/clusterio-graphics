import {LayerRole} from "@solarcloud7/clusterio-asset-library/pipes";
import {check} from "../storage/store.js";
import {sourceFile} from "./selection.js";
import {frame} from "./sprites.js";

const roleOf = sprite => sprite.draw_as_shadow ? LayerRole.shadow : sprite.draw_as_light ? LayerRole.light
  : sprite.draw_as_glow ? LayerRole.glow : LayerRole.body;

// The layers of one picture, from back to front. Factorio ignores everything beside `layers`.
export function layersOf(pack, picture, options = {}) {
  const sprites = Object.values(picture?.layers ?? [picture]);
  check(sprites.length && sprites.length <= 64, "Invalid layer count");
  return sprites.map(sprite => {
    check(sprite && !sprite.layers, "Unsupported sprite definition");
    const {region, scale, shift, tint, blend} = frame(sprite, {}, options), entry = sourceFile(pack, sprite.filename);
    return {sprite, entry, region, style: {role: roleOf(sprite), scale, shift, tint, blend},
      source: {path: sprite.filename, sha256: entry.sha256, size: entry.size, ...entry.png}};
  });
}

// One prototype that can't be read is named in `gaps`, and the others stay usable.
export function tables(pack, ruleVersion, matches, read) {
  const result = {revision: pack.revision, ruleVersion, rows: [], gaps: []};
  for (const [type, group] of Object.entries(pack.prototypes)) {
    for (const [name, prototype] of Object.entries(group)) {
      if (!prototype || !matches(type, prototype)) continue;
      try { result.rows.push({type, name, ...read(pack, prototype, type)}); }
      catch (error) { result.gaps.push({type, name, reason: error.message}); }
    }
  }
  return result;
}
