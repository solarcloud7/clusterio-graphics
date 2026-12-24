// What a locomotive or wagon looks like, from its resolved prototype. No image reads, no map and no train state.
import {color, layerRole} from "../images/layers.js";
import {hasArt, leftovers} from "../machines/leftovers.js";
import {layerRoles} from "../pipes/index.js";
import {cannonPlaces, vector, wheelPlaces} from "./places.js";
import {tilt, validSlope} from "./ramps.js";
import {facing, rotatedCell} from "./sheets.js";

export {exclusionReasons, vehicleGapReasons} from "./reasons.js";
export {rampWheels} from "./ramps.js";
export {rotatedCell} from "./sheets.js";

export const vehicleParts = Object.freeze(["wheels", "body", "mask", "cannon-barrel", "cannon-base", "lights"]);

// Factorio's own limit for `direction_count`.
const mostCells = 65535;
const zero = [0, 0];
// The angle between two pictures of a ramp, with Factorio's default.
const stepOf = ({slope_angle_between_frames: step = 1.333}) => step * Math.PI / 180;
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

// From back to front. The base of a cannon hides the black end of its barrel.
const pictures = [["wheels", "wheels"], ["pictures", "body"], ["cannon_barrel_pictures", "cannon-barrel"],
  ["cannon_base_pictures", "cannon-base"], ["front_light_pictures", "lights"]];
const others = new Map([["icon", "icon"], ["icons", "icon"], ["minimap_representation", "interface"],
  ["selected_minimap_representation", "interface"], ["water_reflection", "reflection"], ["front_light", "light-source"],
  ["back_light", "light-source"], ["stand_by_light", "light-source"], ["horizontal_doors", "activity"], ["vertical_doors", "activity"]]);
// Factorio doesn't document the render layers of a train. Pictures of the game show that the shadow of a wagon falls on
// its wheels, and that the wagon itself is above both.
const order = {wheels: ["lower-object", 0], shadow: ["lower-object", 1], body: ["object", 0], "cannon-barrel": ["object", 1], "cannon-base": ["object", 2],
  lights: ["object", 3]};

const allowed = {
  orientation: [value => Number.isFinite(value) && value >= 0 && value <= 1, "invalid-orientation"],
  slope: [validSlope, "invalid-slope"],
  wheels: [value => Array.isArray(value) && value.length === 2 &&
    value.every(wheel => validSlope(wheel?.slope) && Number.isFinite(wheel.height)), "invalid-slope"],
  elevated: [value => typeof value === "boolean", "invalid-flag"],
  pixelsPerTile: [value => Number.isFinite(value) && value > 0, "invalid-pixels-per-tile"],
  roles: [value => Array.isArray(value) && value.every(role => layerRoles.includes(role)), "invalid-roles"],
};

function optionGaps(options) {
  if (!record(options)) return [{path: "options", reason: "invalid-options"}];
  return Object.entries(options).flatMap(([path, value]) => {
    if (!Object.hasOwn(allowed, path)) return [{path, reason: "unknown-option"}];
    const [valid, reason] = allowed[path];
    return value === undefined || valid(value) ? [] : [{path, reason}];
  });
}

const partOf = (part, sprite) => part === "body" && sprite.apply_runtime_tint ? "mask" : part;

// Every single sprite of a picture, with its place in the prototype.
function sprites(node, path, {gap, exclude}) {
  if (!record(node)) gap(path, "unsupported-layer");
  else if (node.layers === undefined) return [{sprite: node, path}];
  else if (!Array.isArray(node.layers) || !node.layers.length) gap(path + ".layers", "empty-layers");
  else {
    // Factorio reads nothing else beside `layers`.
    for (const [key, value] of Object.entries(node)) if (key !== "layers" && hasArt(value)) exclude(path + "." + key, "ignored");
    return node.layers.flatMap((child, i) => sprites(child, path + ".layers[" + i + "]", {gap, exclude}));
  }
  return [];
}

function bounds(layers) {
  if (!layers.length) return null;
  const left = Math.min(...layers.map(layer => layer.x)), top = Math.min(...layers.map(layer => layer.y));
  return {width: Math.max(...layers.map(layer => layer.x + layer.width)) - left,
    height: Math.max(...layers.map(layer => layer.y + layer.height)) - top, anchorX: -left, anchorY: -top};
}

// Where a ramp's picture is in its sheet. Each heading has the steepest way up first and the steepest way down last, and
// no level one between them. A sheet for half a turn shows the other way seen from behind, where up is down.
function slopedCell({direction_count: count}, {half, step}, orientation, slope) {
  const heading = orientation * 4 % 4, headings = half ? 2 : 4, steps = count / headings / 2;
  if (!Number.isInteger(heading)) return "unsupported-heading";
  if (!Number.isInteger(steps) || steps < 1) return "invalid-geometry";
  const up = half && heading >= 2 ? slope < 0 : slope > 0, position = Math.round(Math.abs(tilt(slope)) / step);
  if (position > steps) return "slope-out-of-range";
  return (heading % headings * 2 + 1) * steps + (up ? -position : position - 1);
}

// The pictures of a train have no frames and stripes. Those belong to animations.
const cellOf = (sprite, index) => sprite.stripes ? "unsupported-layout" :
  rotatedCell({...sprite, frame_count: 1, slice: undefined}, index);

function lists() {
  const gaps = [], excluded = [];
  // Both pairs of wheels have the same definition, which is named once.
  const add = list => (path, reason) => {
    if (!list.some(entry => entry.path === path && entry.reason === reason)) list.push({path, reason});
  };
  return {gaps, excluded, gap: add(gaps), exclude: add(excluded)};
}

export function vehiclePicture(prototype, options = {}) {
  const layers = [], {gaps, excluded, gap, exclude} = lists();
  const behind = ({renderLayer, secondaryDrawOrder}) => renderLayer.endsWith("lower-object") ? secondaryDrawOrder - 2 : 0;
  const result = () => ({layers: layers.toSorted((a, b) => behind(a) - behind(b)), bounds: bounds(layers), gaps, excluded});
  gaps.push(...optionGaps(options));
  if (gaps.length) return result();
  const {orientation = 0, slope = 0, wheels, elevated = false, pixelsPerTile = 64, roles = ["body", "glow"]} = options;
  if (!record(prototype) || !record(prototype.pictures) || !prototype.pictures.rotated) {
    gap("pictures", "missing-graphics");
    return result();
  }

  function place({sprite, path}, part, set, view) {
    const role = layerRole(sprite), blend = sprite.blend_mode ?? "normal";
    if (!roles.includes(role)) return exclude(path, role);
    if (role === "shadow" && (slope || elevated)) return gap(path, "unsupported-shadow");
    if ((blend !== "normal" && (role === "body" || role === "shadow")) || sprite.premul_alpha === false || sprite.invert_colors ||
        sprite.apply_special_effect || (Array.isArray(sprite.flags) && sprite.flags.includes("mask") && !sprite.apply_runtime_tint)) {
      return gap(path, "unsupported-effect");
    }
    const index = set ? slopedCell(sprite, set, view.orientation, view.slope) : facing(sprite, view.orientation);
    const cell = typeof index === "string" ? index : cellOf(sprite, index);
    if (typeof cell === "string") return gap(path, cell);
    const tint = color(sprite.tint), own = vector(sprite.shift ?? zero, 2), scale = sprite.scale ?? 1;
    if (!tint.every(Number.isFinite)) return gap(path, "invalid-tint");
    if (!own || !Number.isFinite(scale) || scale <= 0) return gap(path, "invalid-transform");
    const shift = [own[0] + view.offset[0], own[1] + view.offset[1]];
    const [width, height] = [cell.region.width, cell.region.height].map(size => size * scale * pixelsPerTile / 32);
    const [renderLayer, secondaryDrawOrder] = order[role === "shadow" ? role : part];
    layers.push({path, part: partOf(part, sprite), role, ...cell, picture: {index, count: sprite.direction_count}, scale, shift,
      x: Math.round(shift[0] * pixelsPerTile - width / 2), y: Math.round(shift[1] * pixelsPerTile - height / 2),
      width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)),
      renderLayer: (elevated ? "elevated-" : "") + renderLayer, secondaryDrawOrder, blend, tint,
      tintAsOverlay: !!sprite.tint_as_overlay, runtimeTint: !!sprite.apply_runtime_tint});
  }

  const state = {orientation, slope, wheels};
  for (const [key, part] of pictures) {
    const graphics = prototype[key];
    if (graphics === undefined) continue;
    if (!record(graphics)) {
      gap(key, "unsupported-group");
      continue;
    }
    const views = part === "wheels" ? wheelPlaces(prototype, state) :
      part.startsWith("cannon") ? cannonPlaces(prototype, state, part === "cannon-barrel") : [{orientation, slope, offset: zero}];
    if (typeof views === "string") {
      gap(key, views);
      continue;
    }
    const step = stepOf(graphics);
    // On level track nothing needs the angle.
    if (views.some(view => view.slope) && !(step > 0 && Number.isFinite(step))) {
      gap(key, "invalid-geometry");
      continue;
    }
    const unused = new Set(["rotated", "sloped"]);
    for (const view of views) {
      // Up to half a step, the game still shows the level picture.
      const sloped = !!view.slope && Math.round(Math.abs(tilt(view.slope)) / step) > 0, field = sloped ? "sloped" : "rotated";
      unused.delete(field);
      if (!graphics[field]) {
        gap(key + "." + field, sloped ? "missing-slope-art" : "missing-graphics");
        continue;
      }
      const set = sloped ? {step, half: !!graphics.slope_back_equals_front} : undefined;
      for (const found of sprites(graphics[field], key + "." + field, {gap, exclude})) place(found, part, set, view);
    }
    for (const field of unused) if (hasArt(graphics[field])) exclude(key + "." + field, "orientation");
  }
  for (const [key, reason] of others) if (hasArt(prototype[key])) exclude(key, reason);
  leftovers(prototype, {layers, gaps, excluded}, path => gap(path, "unsupported-artwork"));
  return result();
}

// Every picture that the sheets of a vehicle have, for an application that prepares or keeps each one only once.
// `picture.index` of a layer with the same path says which one it shows.
export function vehicleCells(prototype) {
  const sheets = [], {gaps, gap} = lists();
  for (const [key, part] of pictures) for (const field of ["rotated", "sloped"]) {
    if (!hasArt(prototype?.[key]?.[field])) continue;
    for (const {sprite, path} of sprites(prototype[key][field], key + "." + field, {gap, exclude() {}})) {
      const count = sprite.direction_count;
      const cells = Array.from({length: Number.isSafeInteger(count) && count > 0 ? Math.min(count, mostCells) : 1}, (_, i) => cellOf(sprite, i));
      const problem = cells.find(cell => typeof cell === "string");
      if (problem) gap(path, problem);
      else sheets.push({path, part: partOf(part, sprite), role: layerRole(sprite), cells});
    }
  }
  return {sheets, gaps};
}
