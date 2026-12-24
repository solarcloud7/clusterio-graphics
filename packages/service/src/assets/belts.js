import {beltRegion, beltRuleVersion} from "@solarcloud7/clusterio-asset-library/belts";
import {check} from "../storage/store.js";
import {checkRegion, sourceFile} from "./selection.js";

// Factorio's documented rows, counted from 1. A definition can name others.
const straight = ["east", "west", "north", "south"];
const curves = ["east_to_north", "north_to_east", "west_to_north", "north_to_west", "south_to_east", "east_to_south",
  "south_to_west", "west_to_south"];
const ends = ["south", "west", "north", "east"].flatMap(side => ["starting_" + side, "ending_" + side]);
const defaults = Object.fromEntries([...straight, ...curves, ...ends].map((row, i) => [row, i + 1]));

const vector = value => [value?.[0] ?? value?.x ?? 0, value?.[1] ?? value?.y ?? 0];

function table(pack, type, prototype) {
  const set = prototype.belt_animation_set, sheet = set.animation_set;
  check(sheet?.filename && !sheet.layers && !sheet.stripes && !sheet.filenames, "Unsupported belt sheet");
  const frames = sheet.frame_count ?? 1, columns = sheet.line_length || frames, alternate = set.alternate === true;
  const [width, height] = [sheet.width, sheet.height].map(side => side ?? (Array.isArray(sheet.size) ? undefined : sheet.size));
  const [w, h] = [width ?? sheet.size?.[0], height ?? sheet.size?.[1]];
  const framesPerTick = (prototype.speed ?? 0) * (prototype.animation_speed_coefficient ?? 1) * (sheet.animation_speed ?? 1);
  check([frames, columns, w, h].every(count => Number.isSafeInteger(count) && count > 0) && frames <= 4096
    && (!alternate || frames % 2 === 0) && Number.isFinite(framesPerTick) && framesPerTick >= 0, "Invalid belt sheet");
  const names = [...straight, ...type === "transport-belt" ? curves : [], ...ends];
  const rows = Object.fromEntries(names.map(row => [row, (set[row + "_index"] ?? defaults[row]) - 1]));
  check(Object.values(rows).every(row => Number.isSafeInteger(row) && row >= 0 && row < (sheet.direction_count ?? 1)), "Invalid belt row");
  const [left, top] = sheet.position ? vector(sheet.position) : [sheet.x ?? 0, sheet.y ?? 0];
  const belt = {type, name: prototype.name, rows, frames, framesPerTick, alternate,
    layout: {left, top, width: w, height: h, columns}, scale: sheet.scale ?? 1, shift: vector(sheet.shift)};
  const entry = sourceFile(pack, sheet.filename);
  for (const row of names) for (const frame of [0, frames - 1]) checkRegion(entry, beltRegion(belt, row, frame));
  return {...belt, source: {path: sheet.filename, sha256: entry.sha256, size: entry.size, ...entry.png}};
}

// Every kind of belt of a pack in one answer, each with its original sheet. Nothing is decoded or cut.
export function beltTables(pack) {
  const result = {revision: pack.revision, ruleVersion: beltRuleVersion, belts: [], gaps: []};
  for (const [type, group] of Object.entries(pack.prototypes)) {
    for (const prototype of Object.values(group)) {
      if (!prototype?.belt_animation_set) continue;
      try { result.belts.push(table(pack, type, prototype)); }
      catch (error) { result.gaps.push({type, name: prototype.name, reason: error.message}); }
    }
  }
  return result;
}
