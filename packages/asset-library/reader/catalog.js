import {createReader, loadCatalog, validateLayout} from "./internal.js";

export * from "../images/core.js";
export {digest, limits} from "./internal.js";

export function validateIndex(index, scope) {
  validateLayout(index, scope);
}

export async function openCatalog(directory, scope) {
  const catalog = await loadCatalog(directory, scope);
  return {...createReader(catalog), fingerprint: catalog.fingerprint};
}
