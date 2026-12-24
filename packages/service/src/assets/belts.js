import {beltRegion, beltRuleVersion} from "@solarcloud7/clusterio-asset-library/belts";
import {check} from "../storage/store.js";
import {checkRegion} from "./selection.js";
import {own} from "./sprites.js";
import {layersOf, tables} from "./tables.js";

// Factorio's documented rows, counted from 1. A definition can name others.
const straight = ["east", "west", "north", "south"];
const curves = ["east_to_north", "north_to_east", "west_to_north", "north_to_west", "south_to_east", "east_to_south",
  "south_to_west", "west_to_south"];
const ends = ["south", "west", "north", "east"].flatMap(side => ["starting_" + side, "ending_" + side]);
const defaults = Object.fromEntries([...straight, ...curves, ...ends].map((row, i) => [row, i + 1]));

function belt(pack, prototype, type) {
  const set = prototype.belt_animation_set, alternate = set?.alternate === true;
  check(set?.animation_set, "Missing belt sheet");
  const names = [...straight, ...type === "transport-belt" ? curves : [], ...ends];
  const rows = Object.fromEntries(names.map(row => [row, (own(set, row + "_index") ?? defaults[row]) - 1]));
  let frames;
  const layers = layersOf(pack, set.animation_set, {rotation: 0, frame: 0}).map(({sprite, entry, region, style, source}) => {
    // Nothing says how a belt would treat these, and a guess could show the wrong frame.
    check((sprite.run_mode ?? "forward") === "forward" && !sprite.frame_sequence && (sprite.animation_speed ?? 1) === 1
      && (sprite.variation_count ?? 1) === 1, "Unsupported belt animation");
    const own = sprite.frame_count ?? 1, count = own * (sprite.repeat_count ?? 1);
    frames ??= count;
    check(Number.isSafeInteger(count) && count > 0 && count === frames, "Unequal belt layers");
    check(Object.values(rows).every(row => Number.isSafeInteger(row) && row >= 0 && row < (sprite.direction_count ?? 1)), "Invalid belt row");
    const layer = {...style, layout: {...region, columns: sprite.line_length || own, frames: own}, source};
    for (const row of names) for (let i = 0; i < own; i++) checkRegion(entry, beltRegion({rows, frames}, layer, row, i));
    return layer;
  });
  const framesPerTick = (prototype.speed ?? 0) * (prototype.animation_speed_coefficient ?? 1);
  check((!alternate || frames % 2 === 0) && Number.isFinite(framesPerTick) && framesPerTick >= 0, "Unsupported belt animation");
  return {rows, frames, framesPerTick, alternate, layers};
}

// Every kind of belt of a pack in one answer, each with its original sheets. Nothing is decoded or cut.
export const beltTables = pack => tables(pack, beltRuleVersion,
  (type, prototype) => type === "transport-belt" || !!prototype.belt_animation_set, belt);
