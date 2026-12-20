import {createHash} from "node:crypto";
import {readFile, stat} from "node:fs/promises";
import {join} from "node:path";
import {PNG} from "pngjs";

export const limits = Object.freeze({
  item: 64, fluid: 64, recipe: 64, "virtual-signal": 64, entity: 64, quality: 64,
  technology: 128, achievement: 128, "space-location": 128,
});
export const maxPixels = 16_777_216;
export const digest = data => createHash("sha256").update(data).digest("hex");

function check(condition, message) {
  if (!condition) throw new Error(message);
}

export function decode(bytes, expected) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 24 && bytes.length <= 80 * 1024 ** 2
    && bytes.toString("ascii", 12, 16) === "IHDR" && bytes.readUInt32BE(8) === 13
    && bytes.readUInt32BE(16) * bytes.readUInt32BE(20) <= maxPixels, "Invalid sheet size");
  if (expected) check(bytes.readUInt32BE(16) === expected.width && bytes.readUInt32BE(20) === expected.height,
    "Invalid sheet dimensions");
  return PNG.sync.read(bytes);
}

const key = (type, name) => JSON.stringify([type, name]);

// Keep the validated lookup tables transferable. Only the reader owns functions.
export function layout(entries, sheets, legacy = false) {
  const concrete = new Map(), groups = new Map(), inventory = new Map();
  for (const {type, category, name, sheet, x, y, size} of entries) {
    const image = sheets[sheet];
    check(typeof type === "string" && type && typeof name === "string" && name
      && Object.hasOwn(limits, category) && Number.isInteger(sheet) && image
      && [size, x, y].every(Number.isSafeInteger) && x >= 0 && y >= 0
      && size > 0 && (legacy ? size === 32 : size <= limits[category])
      && x + size <= image.width && y + size <= image.height, "Invalid icon bounds or identity");
    const id = key(type, name);
    check(!concrete.has(id), "Duplicate icon " + id);
    const tile = {sheet, size, x, y};
    concrete.set(id, tile);
    if (!inventory.has(category)) inventory.set(category, []);
    inventory.get(category).push({type, name});
    const group = key(category, name);
    // An ambiguous category requires the concrete type.
    groups.set(group, groups.has(group) ? undefined : tile);
  }
  return {concrete, groups, inventory};
}

export function createReader({concrete, groups, inventory, images}) {
  // Transferred Buffers arrive as Uint8Array views. Rewrap without copying pixels.
  for (const image of images) {
    const {data} = image;
    if (!Buffer.isBuffer(data)) image.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  function getPixels(type, name) {
    const id = key(type, name);
    const tile = concrete.get(id) ?? groups.get(id);
    if (!tile) return undefined;
    const {sheet, size, x, y} = tile;
    const output = {width: size, height: size, data: Buffer.alloc(size * size * 4)};
    PNG.bitblt(images[sheet], output, x, y, size, size, 0, 0);
    return output;
  }
  function getIcon(type, name) {
    const pixels = getPixels(type, name);
    if (!pixels) return undefined;
    return {width: pixels.width, height: pixels.height, png: PNG.sync.write(pixels)};
  }
  return {
    getIcon, getPixels,
    *listIcons(category) {
      for (const {type, name} of inventory.get(category) ?? []) yield {type, name};
    },
    getSignalIcon({type = "item", name}) {
      return getIcon(type === "virtual" ? "virtual-signal" : type, name);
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
