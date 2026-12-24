import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";
import {accept} from "../refusal.js";
import {checkRegion, sourceFile} from "./selection.js";
import {own} from "./sprites.js";

const name = value => typeof value === "string" && value.length >= 1 && value.length <= 512;

// The file and region of a layer, or why the pack doesn't have it.
function sheet(pack, {filename, region}) {
  let entry;
  try { entry = sourceFile(pack, filename); } catch { return "missing-file"; }
  try { checkRegion(entry, region); } catch { return "invalid-geometry"; }
  return {path: filename, sha256: entry.sha256, size: entry.size, ...entry.png};
}

function machine(pack, {type, name, options}) {
  const prototype = own(own(pack.prototypes, type), name);
  if (!prototype) return {type, name, layers: [], bounds: null, gaps: [{path: type + "." + name, reason: "missing-prototype"}], excluded: []};
  const picture = machinePicture(prototype, options), layers = [], gaps = [...picture.gaps];
  for (const layer of picture.layers) {
    const source = sheet(pack, layer);
    if (typeof source === "string") gaps.push({path: layer.path, reason: source});
    else layers.push({...layer, source});
  }
  return {type, name, ...picture, layers, gaps};
}

// The answers of `machinePicture`, each layer with its original sheet. Nothing is decoded or cut.
export function machinePictures(pack, queries) {
  accept(Array.isArray(queries) && queries.length >= 1 && queries.length <= 256, "Invalid batch size");
  for (const query of queries) {
    accept(name(query?.type) && name(query.name), "Expected a type and a name");
    accept(query.options === undefined || query.options && typeof query.options === "object" && !Array.isArray(query.options),
      "Invalid machine options");
  }
  return {revision: pack.revision, rows: queries.map(query => machine(pack, query))};
}
