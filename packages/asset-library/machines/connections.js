// The pipe connections of an entity: where they are, and which pipe ends and covers they show.
// Factorio documents the fields but not all of their effects. The README lists which rules aren't certain.
import {pipeTypes} from "../pipes/index.js";
import {turned} from "./fourway.js";
import {hasArt} from "./leftovers.js";

export const connectionStates = Object.freeze(["connected", "open", "unused"]);

// Where Factorio's documentation has fluid boxes for each type of prototype. The game ignores them anywhere else.
const fields = {
  "agricultural-tower": ["energy_source"], "assembling-machine": ["fluid_boxes", "energy_source"],
  boiler: ["fluid_box", "output_fluid_box", "energy_source"], "fluid-turret": ["fluid_box"], furnace: ["fluid_boxes", "energy_source"],
  "fusion-generator": ["input_fluid_box", "output_fluid_box"], "fusion-reactor": ["input_fluid_box", "output_fluid_box"],
  generator: ["fluid_box", "output_fluid_box"], "infinity-pipe": ["fluid_box"], inserter: ["energy_source"], lab: ["energy_source"],
  loader: ["energy_source"], "loader-1x1": ["energy_source"], "mining-drill": ["input_fluid_box", "output_fluid_box", "energy_source"],
  "offshore-pump": ["fluid_box", "energy_source"], pipe: ["fluid_box"], "pipe-to-ground": ["fluid_box"], pump: ["fluid_box", "energy_source"],
  radar: ["energy_source"], reactor: ["energy_source"], "rocket-silo": ["fluid_boxes", "energy_source"], "storage-tank": ["fluid_box"],
  thruster: ["fuel_fluid_box", "oxidizer_fluid_box"], valve: ["fluid_box"],
};
const boxes = ["fluid_box", "input_fluid_box", "output_fluid_box", "fuel_fluid_box", "oxidizer_fluid_box"];
// The types that have `fluid_boxes_off_when_no_fluid_recipe`.
const assemblers = ["assembling-machine", "rocket-silo"];
const pictures = ["pipe_covers", "pipe_picture", "mirrored_pipe_picture"];
const frozen = ["pipe_covers_frozen", "pipe_picture_frozen", "mirrored_pipe_picture_frozen"];
const outward = {north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0]};
const exists = state => state === "connected" || state === "open";
/** @type {(value: any) => any} */
const pair = value => Array.isArray(value) ? value : [value?.x, value?.y];
// Lua writes an empty table for an empty list.
/** @type {(value: any) => any} */
const list = value => Array.isArray(value) ? value : value && typeof value === "object" && !Object.keys(value).length ? [] : undefined;
const flag = value => value === undefined || typeof value === "boolean";
const names = value => value === undefined || !!list(value)?.every(name => typeof name === "string");

const validBox = box => list(box?.pipe_connections) && flag(box.always_draw_covers) && flag(box.draw_only_when_connected) &&
  names(box.enable_working_visualisations) && box.pipe_connections.every?.(row => names(row?.enable_working_visualisations)) !== false;

function fluidBoxes({prototype, gap, exclude}) {
  const {type, energy_source: source} = prototype, read = Object.hasOwn(fields, type) ? fields[type] : [], found = [];
  function take(object, key, path, used) {
    if (!object || !Object.hasOwn(object, key)) return;
    if (used) return object[key];
    if (hasArt(object[key])) exclude(path, "ignored");
  }
  for (const key of boxes) {
    const box = take(prototype, key, key, read.includes(key));
    if (box !== undefined) found.push([key, box]);
  }
  const several = take(prototype, "fluid_boxes", "fluid_boxes", read.includes("fluid_boxes"));
  if (list(several)) found.push(...list(several).map((box, i) => ["fluid_boxes[" + i + "]", box]));
  else if (several !== undefined) gap("fluid_boxes", "invalid-connection");
  for (const key of ["fluid_box", "output_fluid_box"]) {
    const path = "energy_source." + key, box = take(source, key, path, read.includes("energy_source") && source?.type === "fluid");
    if (box !== undefined) found.push([path, box]);
  }
  return found.filter(([root, box]) => validBox(box) || gap(root, "invalid-connection"));
}

// Where one connection is after the entity was mirrored and turned.
function place(connection, {sides, options: {direction = 0, flipped}}) {
  const {connection_type: type = "normal", direction: facing, position, positions} = connection ?? {};
  if (type !== "normal" && type !== "underground") return "unsupported-connection";
  const turns = direction / 4;
  // `positions` has one for each direction of the entity. Factorio reads it only without a `position`.
  const own = position === undefined ? pair(positions?.[turns]) : turned(pair(position), turns);
  if (![0, 4, 8, 12].includes(facing) || own.length !== 2 || !own.every(Number.isFinite)) return "invalid-connection";
  const side = sides[((flipped ? -facing : facing) / 4 + turns + 4) % 4];
  // Mirror about the line along which the entity faces.
  const [x, y] = turned(own, 4 - turns);
  const at = flipped ? turned([-x, y], turns) : own;
  return {type, side, position: at, target: [at[0] + outward[side][0], at[1] + outward[side][1]]};
}

// Returns the connections, the visuals that belong to them, and what draws their pictures.
export function connections(selection) {
  const {prototype, options: {connections: states, flipped}, sides, visitSide, gap, exclude} = selection;
  const rows = fluidBoxes(selection).flatMap(([root, box]) => list(box.pipe_connections).flatMap((connection, i) => {
    const path = root + ".pipe_connections[" + i + "]", placed = place(connection, selection), state = states[path];
    if (typeof placed !== "string") return [{path, root, box, connection, state, ...placed}];
    gap(path, placed);
    return [];
  }));
  const known = new Set(rows.map(({path}) => path));
  // These names come from the application, in any number and length. They stay out of the lists that are searched again.
  const missing = Object.keys(states).filter(path => !known.has(path)).map(path => ({path, reason: "missing-connection"}));

  // Only a crafting machine covers what its recipe doesn't use. Some have no covers while their recipe uses no fluid.
  const crafting = rows.filter(({root}) => root.startsWith("fluid_boxes"));
  const hidden = assemblers.includes(prototype.type) && prototype.fluid_boxes_off_when_no_fluid_recipe === true && !crafting.some(({state}) => exists(state));
  const visuals = new Set(), drawn = new Set(), parts = [];

  for (const {path, root, box, connection, state, type, side, target} of rows) {
    const picture = flipped && hasArt(box.mirrored_pipe_picture) ? "mirrored_pipe_picture" : "pipe_picture";
    const covers = type === "normal" && !pipeTypes.includes(prototype.type) && hasArt(box.pipe_covers);
    const named = [...list(box.enable_working_visualisations) ?? [], ...list(connection.enable_working_visualisations) ?? []];
    const alwaysCovers = crafting.length > 0 && (box.always_draw_covers ?? !Object.hasOwn(box, "pipe_picture"));
    function draw(key, context) {
      drawn.add(root + "." + key).add(root + "." + key + "." + side);
      parts.push(() => visitSide(box[key], root + "." + key, side, {...context, offset: target, connection: path,
        order: box.secondary_draw_orders?.[side] ?? box.secondary_draw_order ?? 1}));
    }
    if (state === undefined) {
      if (covers || hasArt(box[picture]) || named.length) gap(path, "unknown-connection");
      continue;
    }
    if (state === "unused" && covers && alwaysCovers && hidden && crafting.some(row => row.state === undefined)) {
      gap(path, "unknown-connection");
      continue;
    }
    if (state === "connected" || (state === "open" && !box.draw_only_when_connected)) {
      for (const name of named) visuals.add(name);
      if (hasArt(box[picture])) draw(picture, {renderLayer: box.render_layer ?? "object"});
    }
    // A cover is sorted at the y of its own tile and the x of its machine, in `object` whatever the fluid box says.
    if (covers && (state === "open" || (state === "unused" && alwaysCovers && !hidden))) draw("pipe_covers", {depth: target[1]});
  }

  for (const [root, box] of new Map(rows.map(({root, box}) => [root, box]))) {
    const other = flipped && hasArt(box.mirrored_pipe_picture) ? "pipe_picture" : "mirrored_pipe_picture";
    for (const key of pictures.filter(key => hasArt(box[key]))) {
      const path = root + "." + key;
      if (!drawn.has(path)) exclude(path, key === other ? "orientation" : "connections");
      else if (Object.hasOwn(box[key], "north")) for (const side of sides) {
        if (!drawn.has(path + "." + side) && hasArt(box[key][side])) exclude(path + "." + side, "connections");
      }
    }
    for (const key of frozen) if (hasArt(box[key])) exclude(root + "." + key, "frozen");
  }
  return {visuals, missing, draw: () => { for (const part of parts) part(); },
    found: rows.map(({path, type, side, position, target, state}) => ({path, type, side, position, target, state}))};
}
