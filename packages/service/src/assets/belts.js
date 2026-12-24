import {beltRegion, beltRuleVersion} from "@solarcloud7/clusterio-asset-library/belts";
import {check} from "../storage/store.js";
import {checkRegion, sourceFile} from "./selection.js";
import {frame, own} from "./sprites.js";
import {describeSource, tables} from "./tables.js";

// Factorio's documented rows, counted from 1. A definition can name others.
const straight = ["east", "west", "north", "south"];
const curves = ["east_to_north", "north_to_east", "west_to_north", "north_to_west", "south_to_east", "east_to_south",
  "south_to_west", "west_to_south"];
const ends = ["south", "west", "north", "east"].flatMap(side => ["starting_" + side, "ending_" + side]);
const defaults = Object.fromEntries([...straight, ...curves, ...ends].map((row, i) => [row, i + 1]));

function belt(pack, type, name, prototype) {
  const set = prototype.belt_animation_set, sheet = set.animation_set, alternate = set.alternate === true;
  const {region: first, scale, shift} = frame(sheet, {direction: 0, frame: 0}, {rotation: 0});
  const {frame_count: frames = 1, direction_count: count = 1} = sheet;
  const framesPerTick = (prototype.speed ?? 0) * (prototype.animation_speed_coefficient ?? 1) * (sheet.animation_speed ?? 1);
  check((sheet.variation_count ?? 1) === 1 && (!alternate || frames % 2 === 0) && Number.isFinite(framesPerTick) && framesPerTick >= 0,
    "Unsupported belt animation");
  const names = [...straight, ...type === "transport-belt" ? curves : [], ...ends];
  const rows = Object.fromEntries(names.map(row => [row, (own(set, row + "_index") ?? defaults[row]) - 1]));
  check(Object.values(rows).every(row => Number.isSafeInteger(row) && row >= 0 && row < count), "Invalid belt row");
  const table = {type, name, rows, frames, framesPerTick, alternate, scale, shift,
    layout: {...first, columns: sheet.line_length || frames}};
  const entry = sourceFile(pack, sheet.filename);
  for (const row of names) for (let i = 0; i < frames; i++) checkRegion(entry, beltRegion(table, row, i));
  return {...table, source: describeSource(sheet.filename, entry)};
}

// Every kind of belt of a pack in one answer, each with its original sheet. Nothing is decoded or cut.
export const beltTables = pack => tables(pack, beltRuleVersion, prototype => prototype.belt_animation_set, belt);
