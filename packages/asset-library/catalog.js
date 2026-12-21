import {createReader, decode, layout, limits, loadCatalog, validateLayout} from "./internal.js";
import {isIconName, legacyIcons} from "./core.js";

export * from "./core.js";
export {digest, limits} from "./internal.js";

function tolerantStandard(metadata, sheet) {
  const entries = [];
  for (const category of Object.keys(limits)) {
    for (const {type, name, x, y, crop} of legacyIcons(metadata, sheet, category)) {
      entries.push({category, type, name, x, y, size: crop ? 32 : undefined, sheet: 0});
    }
  }
  const images = [sheet];
  return {...layout(entries, images, "tolerant"), images};
}

export function standardLayout(metadata, png, {tolerant = false} = {}) {
  const {width, height, data} = decode(png);
  const sheet = {width, height, data};
  if (tolerant) return tolerantStandard(metadata, sheet);
  const entries = [];
  for (const [group, rows] of Object.entries(metadata)) {
    const category = group === "planet" ? "space-location" : group;
    if (!Object.hasOwn(limits, category)) continue;
    for (const {type = group, name, icon} of rows) {
      if (icon?.size === 32) entries.push({...icon, type, name, category, sheet: 0});
      else if (isIconName({type, name})) entries.push({type, name, category});
    }
  }
  const images = [sheet];
  return {...layout(entries, images, "standard"), images};
}

export function openStandard(metadata, png, options) {
  return createReader(standardLayout(metadata, png, options));
}

export function validateIndex(index, scope) {
  validateLayout(index, scope);
}

export async function openCatalog(directory, scope) {
  const catalog = await loadCatalog(directory, scope);
  return {...createReader(catalog), fingerprint: catalog.fingerprint};
}
