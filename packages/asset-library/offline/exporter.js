import {mkdir} from "node:fs/promises";
import {openCache, publish} from "./cache.js";
import {PNG} from "pngjs";
import {limits, digest, maxPixels, pixelDigestV1, validateIndex} from "../reader/catalog.js";
import {artwork} from "../images/layers.js";
import {createRenderer} from "./render.js";

export {openSources} from "./sources.js";

async function pack(tiles, directory, width, maxHeight) {
  const sheets = [];
  const ordered = [...tiles].sort((a, b) => b.image.height - a.image.height);
  let x = 0, y = 0, row = 0, batch = [];
  async function flush() {
    const height = y + row;
    const image = new PNG({width, height, fill: true});
    for (const {image: tile, pos} of batch) {
      PNG.bitblt(tile, image, 0, 0, tile.width, tile.height, pos.x, pos.y);
    }
    const bytes = PNG.sync.write(image);
    const sha256 = digest(bytes);
    await publish(directory, sha256 + ".png", bytes);
    sheets.push({sha256, width, height, bytes: bytes.length});
    batch = [];
    x = y = row = 0;
  }
  for (const tile of ordered) {
    const size = tile.image.width;
    if (size !== row || x + size > width) {
      x = 0;
      y += row;
      row = 0;
    }
    if ((y + size) * width > maxPixels || y + size > maxHeight) await flush();
    row = size;
    tile.pos = {sheet: sheets.length, x, y, size};
    x += size;
    batch.push(tile);
  }
  if (batch.length) await flush();
  return sheets;
}

export async function buildCatalog({packId, revision, defines, prototypes, readTexture, directory,
  width = 2048, maxHeight = 8192, cacheDirectory, game, mods, definitionIdentity, onBuildStats}) {
  if (!Number.isSafeInteger(packId) || typeof revision !== "string" || !revision
    || ![width, maxHeight].every(n => Number.isInteger(n) && n >= 128 && n <= 8192)) {
    throw new Error("Invalid build parameters");
  }
  await mkdir(directory, {recursive: true});
  const renderer = createRenderer(readTexture);
  const cache = cacheDirectory === undefined ? undefined : await openCache({directory, cacheDirectory, game, mods});
  const resolved = new Map(), unique = new Map(), refs = [];
  let pixels = 0;
  async function resolve(spec, cap) {
    if (!spec) return undefined;
    const plan = await renderer.plan(spec, cap);
    if (!plan) return undefined;
    cache?.checkSources(spec);
    if (resolved.has(plan.key)) return resolved.get(plan.key);
    let tile;
    if (cache) {
      tile = await cache.materialize(plan, renderer.render);
      if (!unique.has(tile.sheet.sha256)) {
        unique.set(tile.sheet.sha256, tile);
        pixels += plan.size ** 2;
      }
    } else {
      const image = await renderer.render(plan);
      const hash = pixelDigestV1(image);
      if (!unique.has(hash)) {
        unique.set(hash, {image});
        pixels += plan.size ** 2;
      }
      tile = unique.get(hash);
    }
    if (pixels > maxPixels * 4) throw new Error("Catalog too large");
    resolved.set(plan.key, tile);
    return tile;
  }
  for (const [category, cap] of Object.entries(limits)) {
    for (const type of Object.keys(defines.prototypes[category] ?? {}).sort()) {
      const group = prototypes[type] ?? {};
      for (const name of Object.keys(group).sort()) {
        const proto = group[name];
        const ordinary = artwork(proto);
        const map = category === "space-location" && artwork(proto, "starmap_");
        if (!ordinary && !map) continue;
        /** @type {any} */
        let spec = map;
        let tile = await resolve(spec, cap);
        if (!tile) {
          spec = ordinary;
          tile = await resolve(spec, cap);
        }
        if (!tile) throw new Error("Missing artwork for " + type + "/" + name);
        refs.push({type, name, category, tile, sources: spec.layers.map(l => l.icon)});
      }
    }
  }
  if (!refs.length) throw new Error("Missing icon artwork for this pack");
  const sheets = cache ? Array.from(unique.values(), tile => tile.sheet)
    : await pack(unique.values(), directory, width, maxHeight);
  const entries = refs.map(({tile, ...entry}) => ({...entry, ...tile.pos}));
  const index = {schema: 1, packId, revision, entries, sheets};
  if (cache) index.sourceVersions = cache.sourceVersions;
  if (definitionIdentity !== undefined) index.definitionIdentity = definitionIdentity;
  validateIndex(index, {packId, revision});
  const bytes = Buffer.from(JSON.stringify(index));
  if (bytes.length > 32 * 1024 ** 2) throw new Error("Index too large");
  // Publish the index only when every content-addressed sheet is available.
  await publish(directory, "catalog.json", bytes);
  if (cache) onBuildStats?.({...cache.stats});
  return index;
}
