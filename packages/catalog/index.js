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

function decode(bytes, expected) {
  check(Buffer.isBuffer(bytes) && bytes.length >= 24 && bytes.length <= 80 * 1024 ** 2
    && bytes.toString("ascii", 12, 16) === "IHDR" && bytes.readUInt32BE(8) === 13
    && bytes.readUInt32BE(16) * bytes.readUInt32BE(20) <= maxPixels, "Invalid sheet size");
  if (expected) check(bytes.readUInt32BE(16) === expected.width && bytes.readUInt32BE(20) === expected.height,
    "Invalid sheet dimensions");
  return PNG.sync.read(bytes);
}

function reader(entries, sheets, legacy = false) {
  const concrete = new Map(), groups = new Map();
  const key = (type, name) => JSON.stringify([type, name]);
  for (const {type, category, name, sheet, x, y, size} of entries) {
    const image = sheets[sheet];
    check(typeof type === "string" && type && typeof name === "string" && name
      && Object.hasOwn(limits, category) && Number.isInteger(sheet) && image
      && [size, x, y].every(Number.isSafeInteger) && x >= 0 && y >= 0
      && size > 0 && (legacy ? size === 32 : size <= limits[category])
      && x + size <= image.width && y + size <= image.height, "Invalid icon bounds or identity");
    const id = key(type, name);
    check(!concrete.has(id), "Duplicate icon " + id);
    const tile = {image, size, x, y};
    concrete.set(id, tile);
    const group = key(category, name);
    // An ambiguous category requires the concrete type.
    groups.set(group, groups.has(group) ? undefined : tile);
  }
  function getIcon(type, name) {
    const id = key(type, name);
    const tile = concrete.get(id) ?? groups.get(id);
    if (!tile) return undefined;
    const {image, size, x, y} = tile;
    const output = new PNG({width: size, height: size});
    PNG.bitblt(image, output, x, y, size, size, 0, 0);
    return {width: size, height: size, png: PNG.sync.write(output)};
  }
  return {
    getIcon,
    getSignalIcon({type = "item", name}) {
      return getIcon(type === "virtual" ? "virtual-signal" : type, name);
    },
  };
}

export function openLegacy(metadata, png) {
  const entries = [];
  for (const [group, rows] of Object.entries(metadata)) {
    const category = group === "planet" ? "space-location" : group;
    if (!Object.hasOwn(limits, category)) continue;
    for (const {type = group, name, icon} of rows) {
      if (icon?.size === 32) entries.push({...icon, type, name, category, sheet: 0});
    }
  }
  return reader(entries, [decode(png)], true);
}

// Validate the complete layout before publication or any sheet I/O.
export function validateIndex(index, {packId, revision}) {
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
  reader(index.entries, index.sheets);
}

export async function openCatalog(directory, scope) {
  const file = join(directory, "catalog.json");
  check((await stat(file)).size <= 32 * 1024 ** 2, "Index too large");
  const index = JSON.parse(await readFile(file, "utf8"));
  validateIndex(index, scope);
  const images = [];
  for (const sheet of index.sheets) {
    const path = join(directory, sheet.sha256 + ".png");
    check((await stat(path)).size === sheet.bytes, "Sheet digest or length mismatch");
    const bytes = await readFile(path);
    check(digest(bytes) === sheet.sha256, "Sheet digest mismatch");
    images.push(decode(bytes, sheet));
  }
  return reader(index.entries, images);
}
