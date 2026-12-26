import {createHash} from "node:crypto";
import {readFile, stat} from "node:fs/promises";
import {isDeepStrictEqual} from "node:util";
import {join} from "node:path";
import {PNG} from "pngjs";
import {cropIcon, maxPixels, pixelDigestV1, uniqueIcons, validSheetHeader} from "../images/core.js";

export const limits = Object.freeze({
  item: 64, fluid: 64, recipe: 64, "virtual-signal": 64, entity: 64, quality: 64, "asteroid-chunk": 64,
  technology: 128, achievement: 128, "space-location": 128,
});
// Navigation icons are served on demand. They aren't another offline inventory category.
export function iconLimit(type, category) {
  return type === "item-group" ? 128 : Object.hasOwn(limits, category) ? limits[category] : undefined;
}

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
export function layout(entries, sheets) {
  const concrete = new Map(), groups = new Map(), inventory = new Map();
  const positions = new Map();
  for (const {type, category, name, sheet, x, y, size} of entries) {
    if (!inventory.has(category)) inventory.set(category, []);
    const id = key(type, name);
    const image = sheets[sheet];
    check(typeof type === "string" && type && typeof name === "string" && name
      && Object.hasOwn(limits, category) && Number.isInteger(sheet) && image
      && [size, x, y].every(Number.isSafeInteger) && x >= 0 && y >= 0 && size > 0 && size <= limits[category]
      && x + size <= image.width && y + size <= image.height, "Invalid icon bounds or identity");
    check(!concrete.has(id), "Duplicate icon " + id);
    const position = [sheet, x, y, size].join(":");
    if (!positions.has(position)) positions.set(position, {sheet, size, x, y});
    concrete.set(id, positions.get(position));
    inventory.get(category).push({type, name});
  }
  for (const [category, rows] of inventory) {
    const group = new Map();
    for (const {type, name} of uniqueIcons(rows)) {
      const tile = concrete.get(key(type, name));
      if (tile) group.set(name, {type, tile});
    }
    groups.set(category, group);
  }
  return {concrete, groups, inventory};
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

export function createReader({concrete, groups, inventory, images, definitionIdentity}) {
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
    definitionIdentity, getIcon, getPixels, getCategoryIcon,
    getExactPixels(type, name) {
      return crop(images, concrete.get(key(type, name)));
    },
    getCategoryMatch(category, name) {
      const row = groups.get(category)?.get(name);
      return row && {type: row.type, available: true};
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
      for (const {type, name} of inventory.get(category) ?? []) {
        yield {type, name};
      }
    },
    getSignalIcon({type = "item", name}) {
      const category = type === "virtual" ? "virtual-signal" : type;
      return Object.hasOwn(limits, category) ? getCategoryIcon(category, name) : getIcon(type, name);
    },
  };
}

// Validate the complete layout before publication or any sheet I/O.
function verifyInputs(index, {game, mods, settingsSha256}) {
  const id = index.definitionIdentity;
  const sha256 = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  check(id?.game === game && isDeepStrictEqual(id.mods, mods) && settingsSha256 === id.settingsSha256,
    "Mismatched game, mod or startup settings identity");
  const {executableSha256, runtimeApiSha256, scriptsSha256} = id;
  const inputs = {game, mods, executableSha256, runtimeApiSha256, scriptsSha256, settingsSha256};
  check([executableSha256, runtimeApiSha256, scriptsSha256, id.dumpSha256].every(sha256)
    && Number.isSafeInteger(id.build) && id.build > 0 && /^\d+$/.test(id.prototypeChecksum)
    && id.inputKey === digest(JSON.stringify(inputs)), "Invalid resolved input identity");
  const required = [{name: "core", version: game}, ...mods];
  const pins = Object.fromEntries(required.map(({name, ...pin}) => [name, pin]));
  check(isDeepStrictEqual(pins, index.sourceVersions) && id.checksums
    && Object.keys(id.checksums).length === required.length
    && required.every(({name}) => /^\d+$/.test(id.checksums[name])), "Incomplete source pins");
}

export function validateLayout(index, scope) {
  const {packId, revision} = scope;
  if (scope.settingsSha256 !== undefined) verifyInputs(index, scope);
  check(index.schema === 1 && Number.isSafeInteger(packId) && typeof revision === "string"
    && revision && index.packId === packId && index.revision === revision, "Catalog revision mismatch");
  check(Array.isArray(index.entries) && index.entries.length > 0 && Array.isArray(index.sheets)
    && index.sheets.length > 0 && index.sheets.length <= 65_536, "Invalid catalog");
  let pixels = 0, totalBytes = 0;
  for (const {sha256, width, height, bytes} of index.sheets) {
    check(typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256), "Invalid sheet digest");
    check(Number.isSafeInteger(bytes) && bytes >= 24 && bytes <= 80 * 1024 ** 2, "Invalid sheet length");
    totalBytes += bytes;
    check(totalBytes <= 320 * 1024 ** 2, "Invalid catalog byte count");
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
  // Bound outstanding filesystem requests for catalogs of individual images.
  for (let i = 0; i < files.length; i += 32) {
    const current = await Promise.all(files.slice(i, i + 32).map(file => stamp(file.path)));
    if (current.some((file, j) => file.identity !== files[i + j].identity)) return false;
  }
  return true;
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
  return {...tables, images, fingerprint, files, definitionIdentity: index.definitionIdentity};
}
