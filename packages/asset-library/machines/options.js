// What an application may ask for. A wrong or misspelled option is refused, because ignoring it would give another picture.
import {layerRoles} from "../pipes/index.js";
import {connectionStates} from "./connections.js";
import {natural} from "./frames.js";

export const flag = value => typeof value === "boolean";
// What every picture has.
export const drawing = {
  pixelsPerTile: [value => Number.isFinite(value) && value > 0, "invalid-pixels-per-tile"],
  roles: [value => Array.isArray(value) && value.every(role => layerRoles.includes(role)), "invalid-roles"],
};
const machine = {
  ...drawing,
  direction: [value => [0, 4, 8, 12].includes(value), "invalid-direction"],
  frame: [natural, "invalid-frame"],
  waypoint: [natural, "invalid-waypoint"],
  state: [value => typeof value === "string", "invalid-state"],
  active: [flag, "invalid-flag"],
  wet: [flag, "invalid-flag"],
  flipped: [flag, "invalid-flag"],
  enabledVisuals: [value => Array.isArray(value) && value.every(name => typeof name === "string" && name), "invalid-visuals"],
  connections: [value => value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.values(value).every(state => state === undefined || connectionStates.includes(state)), "invalid-connections"],
};

/** @param {any} options @param {Record<string, any[]>} allowed */
export function optionGaps(options, allowed = machine) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) return [{path: "options", reason: "invalid-options"}];
  return Object.entries(options).flatMap(([path, value]) => {
    if (!Object.hasOwn(allowed, path)) return [{path, reason: "unknown-option"}];
    const [valid, reason] = allowed[path];
    return value === undefined || valid(value) ? [] : [{path, reason}];
  });
}
