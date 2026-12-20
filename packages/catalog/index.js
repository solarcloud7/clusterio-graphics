import {createReader, decode, layout, limits, loadCatalog, validateLayout} from "./internal.js";

export {digest, limits, maxPixels} from "./internal.js";

export function openLegacy(metadata, png) {
  const entries = [];
  for (const [group, rows] of Object.entries(metadata)) {
    const category = group === "planet" ? "space-location" : group;
    if (!Object.hasOwn(limits, category)) continue;
    for (const {type = group, name, icon} of rows) {
      if (icon?.size === 32) entries.push({...icon, type, name, category, sheet: 0});
    }
  }
  const images = [decode(png)];
  return createReader({...layout(entries, images, true), images});
}

export function validateIndex(index, scope) {
  validateLayout(index, scope);
}

export async function openCatalog(directory, scope) {
  const catalog = await loadCatalog(directory, scope);
  return {...createReader(catalog), fingerprint: catalog.fingerprint};
}
