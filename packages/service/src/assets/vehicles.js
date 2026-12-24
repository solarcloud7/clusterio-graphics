import {vehicleCells, vehicleRuleVersion, vehicleTypes} from "@solarcloud7/clusterio-asset-library/vehicles";
import {check} from "../storage/store.js";
import {sheet} from "./machines.js";
import {tables} from "./tables.js";

// The base game's vehicles have up to 2,912 pictures. A prototype far beyond that would hold up other requests.
const mostPictures = 100_000;
const directions = sprite => Array.isArray(sprite?.layers) ? sprite.layers.reduce((sum, layer) => sum + directions(layer), 0)
  : Math.max(1, Number(sprite?.direction_count) || 0);
// Other artwork, such as a reflection in water, isn't read.
const read = prototype => Object.values(prototype).flatMap(graphics => [graphics?.rotated, graphics?.sloped]).filter(Boolean);

// What `vehiclePicture` needs, and the original files of all pictures that it can choose.
function vehicle(pack, prototype) {
  check(directions({layers: read(prototype)}) <= mostPictures, "Too many pictures");
  // A sheet that can't be read completely has no files here, even if some of its pictures could be found.
  const {sheets, gaps} = vehicleCells(prototype), files = new Map(), problems = new Map();
  for (const {cells} of sheets) for (const cell of cells) {
    if (problems.has(cell.filename)) continue;
    const source = sheet(pack, cell);
    if (typeof source !== "string") files.set(cell.filename, source);
    else {
      problems.set(cell.filename, source);
      files.delete(cell.filename);
    }
  }
  for (const {path, cells} of sheets) {
    for (const reason of new Set(cells.map(({filename}) => problems.get(filename)))) if (reason) gaps.push({path, reason});
  }
  return {prototype, files: [...files.values()], gaps};
}

// Every kind of locomotive and wagon of a pack in one answer. The application chooses the pictures while a train moves,
// with the same rule and without another request.
export const vehicleTables = pack => tables(pack, vehicleRuleVersion, type => vehicleTypes.includes(type), vehicle);
