import {createHash} from "node:crypto";
import {readFile, stat} from "node:fs/promises";
import {join} from "node:path";
import {PNG} from "pngjs";
import {cropIcon, isIconName, maxPixels, pixelDigestV1, uniqueIcons, validSheetHeader} from "./core.js";

export const limits = Object.freeze({
  item: 64, fluid: 64, recipe: 64, "virtual-signal": 64, entity: 64, quality: 64, "asteroid-chunk": 64,
  technology: 128, achievement: 128, "space-location": 128,
});
export const digest = data => createHash("sha256").update(data).digest("hex");

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function decode(bytes, expected) {
  check(validSheetHeader(bytes), "Invalid sheet size");
  if (expected) check(bytes.readUInt32BE(16) === expected.width && bytes.readUInt32BE(20) === expected.height,
    "Invalid sheet dimensions");
  return PNG.sync.read(bytes);
}

const key = (type, name) => JSON.stringify([type, name]);

// Keep the validated lookup tables transferable. Only the reader owns functions.
export function layout(entries, sheets, mode = "published") {
  const concrete = new Map(), groups = new Map(), inventory = new Map();
  const positions = new Map();
  for (const {type, category, name, sheet, x, y, size} of entries) {
    if (!inventory.has(category)) inventory.set(category, []);
    // The strict legacy methods skipped names without artwork. Retain those names
    // for cross-source ambiguity checks without changing the legacy results.
    if (mode === "standard" && size === undefined) {
      inventory.get(category).push({type, name, missing: true});
      continue;
    }
    const id = key(type, name);
    let tile;
    // Unavailable legacy names still count when deciding category ambiguity.
    if (mode !== "tolerant" || size !== undefined) {
      const image = sheets[sheet];
      check(typeof type === "string" && type && typeof name === "string" && name
        && Object.hasOwn(limits, category) && Number.isInteger(sheet) && image
        && [size, x, y].every(Number.isSafeInteger) && x >= 0 && y >= 0
        && size > 0 && (mode === "published" ? size <= limits[category] : size === 32)
        && x + size <= image.width && y + size <= image.height, "Invalid icon bounds or identity");
      const position = [sheet, x, y, size].join(":");
      if (!positions.has(position)) positions.set(position, {sheet, size, x, y});
      tile = positions.get(position);
    }
    if (concrete.has(id)) {
      check(mode === "tolerant", "Duplicate icon " + id);
      tile = undefined;
    }
    concrete.set(id, tile);
    inventory.get(category).push({type, name});
  }
  // Keep unavailable and ambiguous names distinct from absent ones for
  // cross-source resolution. The legacy group index only contains usable tiles.
  const matches = new Map();
  for (const [category, rows] of inventory) {
    const byName = new Map();
    for (const row of rows) {
      if (isIconName(row)) byName.set(row.name, byName.has(row.name) ? null : row);
    }
    matches.set(category, byName);
    const group = new Map();
    for (const {type, name} of uniqueIcons(mode === "standard" ? rows.filter(row => !row.missing) : rows)) {
      const tile = concrete.get(key(type, name));
      if (tile) group.set(name, {type, tile});
    }
    groups.set(category, group);
  }
  return {concrete, groups, matches, inventory};
}

function crop(images, tile) {
  if (!tile) return undefined;
  const {sheet, size, x, y} = tile;
  return cropIcon(images[sheet], x, y, size);
}

function tileDigest(images, tile) {
  return tile.digest ??= pixelDigestV1(crop(images, tile));
}

// Populate shared tile objects before transferring them from the controller worker.
export function prepareInventory({concrete, images}) {
  for (const tile of concrete.values()) if (tile) tileDigest(images, tile);
}

function encoded(pixels) {
  if (!pixels) return undefined;
  return {width: pixels.width, height: pixels.height, png: PNG.sync.write(pixels)};
}

export function createReader({concrete, groups, matches, inventory, images}) {
  // Transferred Buffers arrive as Uint8Array views. Rewrap without copying pixels.
  for (const image of images) {
    const {data} = image;
    if (!Buffer.isBuffer(data)) image.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  function getPixels(type, name) {
    const id = key(type, name);
    return crop(images, concrete.has(id) ? concrete.get(id) : groups.get(type)?.get(name)?.tile);
  }
  function getIcon(type, name) {
    return encoded(getPixels(type, name));
  }
  function getCategoryIcon(category, name) {
    return encoded(crop(images, groups.get(category)?.get(name)?.tile));
  }
  return {
    getIcon, getPixels, getCategoryIcon,
    getExactPixels(type, name) {
      return crop(images, concrete.get(key(type, name)));
    },
    getCategoryMatch(category, name) {
      const row = matches.get(category)?.get(name);
      if (row === null) return {ambiguous: true};
      if (!row) return undefined;
      return {type: row.type, available: !row.missing && Boolean(concrete.get(key(row.type, name)))};
    },
    iconRows(categories, includeDigest = false) {
      const rows = [];
      for (const category of new Set(categories)) {
        for (const entry of inventory.get(category) ?? []) {
          if (includeDigest && !isIconName(entry)) continue;
          const {type, name, missing} = entry;
          const tile = !missing && concrete.get(key(type, name));
          const row = {category, type, name, available: Boolean(tile)};
          if (tile && includeDigest) row.digest = tileDigest(images, tile);
          rows.push(row);
        }
      }
      return rows;
    },
    inventoryV1(categories) {
      const result = [];
      for (const category of new Set(categories)) {
        for (const [name, {type, tile}] of groups.get(category) ?? []) {
          result.push({category, type, name, digest: tileDigest(images, tile)});
        }
      }
      return result;
    },
    *listIcons(category) {
      for (const {type, name, missing} of inventory.get(category) ?? []) {
        if (!missing) yield {type, name};
      }
    },
    getSignalIcon({type = "item", name}) {
      const category = type === "virtual" ? "virtual-signal" : type;
      return Object.hasOwn(limits, category) ? getCategoryIcon(category, name) : getIcon(type, name);
    },
  };
}

// Validate the complete layout before publication or any sheet I/O.
export function validateLayout(index, {packId, revision}) {
  check(index.schema === 1 && Number.isSafeInteger(packId) && typeof revision === "string"
    && revision && index.packId === packId && index.revision === revision, "Catalog revision mismatch");
  check(Array.isArray(index.entries) && index.entries.length > 0 && Array.isArray(index.sheets)
    && index.sheets.length > 0 && index.sheets.length <= 16, "Invalid catalog");
  let pixels = 0;
  for (const {sha256, width, height, bytes} of index.sheets) {
    check(typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256), "Invalid sheet digest");
    check(Number.isSafeInteger(bytes) && bytes >= 24 && bytes <= 80 * 1024 ** 2, "Invalid sheet length");
    pixels += width * height;
    check([width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192)
      && width * height <= maxPixels && pixels <= 4 * maxPixels, "Invalid catalog dimensions");
  }
  return layout(index.entries, index.sheets);
}

async function stamp(path) {
  const {dev, ino, size, mtimeNs, ctimeNs} = await stat(path, {bigint: true});
  return {path, size: Number(size), identity: [dev, ino, size, mtimeNs, ctimeNs].join(":")};
}

export async function unchanged(files) {
  const current = await Promise.all(files.map(file => stamp(file.path)));
  return current.every((file, i) => file.identity === files[i].identity);
}

export async function loadCatalog(directory, scope) {
  const file = join(directory, "catalog.json");
  const files = [await stamp(file)];
  check(files[0].size <= 32 * 1024 ** 2, "Index too large");
  const bytes = await readFile(file);
  const fingerprint = digest(bytes);
  check(scope.fingerprint === undefined || scope.fingerprint === fingerprint, "Catalog fingerprint mismatch");
  const index = JSON.parse(bytes.toString("utf8"));
  const tables = validateLayout(index, scope);
  const images = [];
  for (const sheet of index.sheets) {
    const path = join(directory, sheet.sha256 + ".png");
    const info = await stamp(path);
    check(info.size === sheet.bytes, "Sheet digest or length mismatch");
    files.push(info);
    const bytes = await readFile(path);
    check(digest(bytes) === sheet.sha256, "Sheet digest mismatch");
    const {width, height, data} = decode(bytes, sheet);
    images.push({width, height, data});
  }
  return {...tables, images, fingerprint, files};
}
