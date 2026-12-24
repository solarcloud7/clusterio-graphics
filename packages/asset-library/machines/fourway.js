// Factorio's Sprite4Way: one sprite for all directions, one for each, or a sheet with several beside each other.
import {positive, still} from "./frames.js";

// A quarter turn clockwise moves [1, 0] to [0, 1]. Adding 0 turns -0 into 0.
export function turned([x, y], turns) {
  for (let i = 0; i < turns % 4; i++) [x, y] = [-y, x];
  return [x + 0, y + 0];
}

// A sheet with fewer pictures than directions starts over, which `crop` does for every cycle.
const cell = index => sprite => {
  const {frames = 4, frame_repeat: repeat = 1, line_length, ...sheet} = sprite;
  if (positive(frames) && Number.isSafeInteger(repeat) && repeat >= 0) {
    return {sprite: {...still(sheet).sprite, frame_count: frames}, frame: Math.floor(index / Math.max(1, repeat))};
  }
};

// Finds the sprites of one side. Calls `visit` with each, and `missing` if that side has none.
export function fourWay(node, path, side, sides, visit, missing) {
  const pick = cell(sides.indexOf(side));
  if (Array.isArray(node?.sheets)) return node.sheets.forEach((sheet, i) => visit(sheet, path + ".sheets[" + i + "]", pick));
  if (node?.sheet) return visit(node.sheet, path + ".sheet", pick);
  if (!node || !Object.hasOwn(node, "north")) return visit(node, path, still);
  return Object.hasOwn(node, side) ? visit(node[side], path + "." + side, still) : missing(path);
}
