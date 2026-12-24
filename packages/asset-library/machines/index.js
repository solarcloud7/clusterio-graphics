// Static structural pictures from one resolved prototype. No image reads or scene state.
import {extras} from "./extras.js";
import {direct} from "./direct.js";
import {special} from "./special.js";
import {assemblies} from "./assemblies.js";
import {connections} from "./connections.js";
import {fluids} from "./fluids.js";
import {fourWay} from "./fourway.js";
import {crop, positive, still} from "./frames.js";
import {hasArt, leftovers} from "./leftovers.js";
import {optionGaps} from "./options.js";
import {entityOrder, renderLayers} from "./order.js";
import {tints} from "./tints.js";
import {color, layerRole} from "../images/layers.js";

export {drawingOrder, renderLayers} from "./order.js";
export {applyTints, recipeTints} from "./tints.js";
export {connectionStates} from "./connections.js";
export {exclusionReasons, gapReasons} from "./reasons.js";

const sides = ["north", "east", "south", "west"];
const compass = [...sides, "north_east", "south_east", "south_west", "north_west"];
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const pair = v => Array.isArray(v) ? v : [v?.x, v?.y];
const zero = [0, 0];
const vector = v => v.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1]);
const present = (obj, key) => Object.hasOwn(obj, key);
const parts = ["structure", "picture", "base_visualisation"];
const fields = new Set([...parts, "animation", "idle_animation", "working_visualisations",
  "states", "status_colors", "default_recipe_tint", "recipe_not_set_tint", "default_fuel_glow_color",
  "shift_animation_waypoints", "direction_to_connections_graphics", "no_modules_tint", "glow_color", "flame_position"]);
const outsideBody = new Map([
  ["integration_patch", "ground-effect"], ["water_reflection", "reflection"], ["frozen_patch", "frozen"],
  ["working_light_pictures", "activity"], ["light", "light-source"], ["fusion_effect_uv_map", "activity"],
  ["connections_graphics", "connections"],
]);
const indirect = new Map([
  ["icon", "icon"], ["icons", "icon"], ["water_reflection", "reflection"],
  ["radius_visualisation_picture", "interface"], ["placeable_position_visualization", "interface"],
  ["circuit_connector", "connections"], ["circuit_connector_flipped", "connections"],
  ["fluid_box", "connections"], ["input_fluid_box", "connections"], ["output_fluid_box", "connections"],
  ["fluid_boxes", "connections"], ["integration_patch", "ground-effect"], ["frozen_patch", "frozen"],
]);

export function pictureBounds(layers) {
  if (!layers.length) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const {x, y, width, height} of layers) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }
  return {width: right - left, height: bottom - top, anchorX: -left, anchorY: -top};
}

export function machinePicture(prototype, options = {}) {
  const layers = [], gaps = optionGaps(options), excluded = [];
  // Without the option, the answer has no connections.
  const asked = options?.connections !== undefined;
  /** @type {{found: any[], missing: {path: string, reason: string}[], visuals: Set<string>, draw: () => void}} */
  let joins = {found: [], missing: [], visuals: new Set(), draw() {}};
  const result = () => ({layers: entityOrder(layers), bounds: pictureBounds(layers), gaps: gaps.concat(joins.missing), excluded,
    ...(asked ? {connections: joins.found} : {})});
  if (gaps.length) return result();
  const {direction = 0, frame = 0, pixelsPerTile = 64, waypoint = 0, roles = ["body", "glow"]} = options;
  // Two connections on one side share a cover, so the same part can come up twice.
  function once(list) {
    const seen = new Set();
    return (path, reason) => {
      const {size} = seen;
      if (seen.add(reason + " " + path).size > size) list.push({path, reason});
    };
  }
  const gap = once(gaps), exclude = once(excluded);
  const upright = options.wet ? "wet_mining_graphics_set" : "graphics_set";
  // Factorio mirrors the connections of a machine that has no flipped set, but not its picture.
  const root = upright + (options.flipped && !(asked && !present(prototype ?? {}, upright + "_flipped")) ? "_flipped" : "");
  const graphics = prototype?.[root];
  if (!record(prototype) || (!record(graphics) && (root !== "graphics_set" || graphics !== undefined))) {
    gap(root, "missing-graphics");
    return result();
  }
  const side = sides[direction / 4];
  const set = graphics ?? {};
  // Only the graphics sets of fusion machines have a render layer of their own.
  const renderLayer = (/^fusion-(generator|reactor)$/.test(prototype.type) ? set.render_layer : undefined) ?? "object";
  const base = {offset: zero, renderLayer, order: 0};
  // Lua writes an empty table for no states.
  const states = Object.keys(set.states ?? {}).length ? set.states : undefined;
  const state = options.state === undefined ? states?.[0]?.name : options.state;
  if (states ? typeof state !== "string" || !Array.isArray(states) || !states.some(s => s?.name === state) : state !== undefined) {
    gap(options.state === undefined ? root + ".states" : "state", "invalid-state");
    return result();
  }

  function place(sprite, path, context) {
    const role = context.role ?? layerRole(sprite), blend = sprite.blend_mode ?? "normal";
    if (!roles.includes(role)) return exclude(path, role);
    // Only a glow or light may come with another blend. How a body or shadow with one looks isn't documented.
    if ((blend !== "normal" && (role === "body" || role === "shadow")) || sprite.premul_alpha === false ||
        sprite.invert_colors || sprite.apply_special_effect ||
        (Array.isArray(sprite.flags) && sprite.flags.includes("mask") && !sprite.apply_runtime_tint)) {
      return gap(path, "unsupported-effect");
    }
    if (!renderLayers.includes(context.renderLayer)) return gap(path, "unsupported-render-layer");
    if (!Number.isSafeInteger(context.order)) return gap(path, "invalid-order");
    if ((sprite.direction_count ?? 1) !== 1 || (sprite.variation_count ?? 1) !== 1) {
      return gap(path, "unsupported-layout");
    }
    const source = crop(sprite, context.frame ?? frame);
    if (typeof source === "string") return gap(path, source);
    const tint = color(sprite.tint);
    const chosen = tints(context.tints ?? {});
    if (!chosen || !tint.every(Number.isFinite)) return gap(path, "invalid-tint");
    const animationSpeed = (context.clock ?? sprite).animation_speed ?? 1;
    if (!Number.isFinite(animationSpeed) || animationSpeed <= 0) return gap(path, "invalid-animation");
    const own = pair(sprite.shift ?? zero);
    const scale = sprite.scale ?? 1;
    if (!vector(own) || !Number.isFinite(scale) || scale <= 0) return gap(path, "invalid-transform");
    const shift = [own[0] + context.offset[0], own[1] + context.offset[1]];
    const w = source.region.width * scale * pixelsPerTile / 32, h = source.region.height * scale * pixelsPerTile / 32;
    const width = Math.round(w), height = Math.round(h);
    // Odd generator and boiler cells keep their half-pixel extent until placement.
    // Existing graphics-set layers are centred on the rounded destination.
    const x = Math.round(shift[0] * pixelsPerTile - (context.sourceCentre ? w : width) / 2);
    const y = Math.round(shift[1] * pixelsPerTile - (context.sourceCentre ? h : height) / 2);
    if (!positive(width) || !positive(height) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
      return gap(path, "invalid-transform");
    }
    // A parked part keeps its frame, whatever `frame` the application asks for.
    const frames = context.frame === undefined ? source.frames : 1;
    layers.push({path, role, ...source, frames, animationSpeed, scale, shift, x, y, width, height,
      renderLayer: context.renderLayer, secondaryDrawOrder: context.order, blend, ...(asked ? {depth: context.depth ?? 0} : {}),
      ...(context.connection ? {connection: context.connection} : {}),
      tint, tintAsOverlay: !!sprite.tint_as_overlay, runtimeTint: !!sprite.apply_runtime_tint,
      ...chosen});
  }

  function visit(node, path, context = base) {
    if (Array.isArray(node)) {
      if (!node.length) return gap(path, "empty-layers");
      for (const [i, child] of node.entries()) visit(child, path + "[" + i + "]", context);
      return;
    }
    if (!record(node)) return gap(path, "unsupported-layer");
    const directional = compass.some(k => present(node, k));
    if (present(node, "layers") && !directional) {
      // Factorio reads nothing else beside `layers`, and the first layer sets the pace for all of them.
      for (const [key, value] of Object.entries(node)) if (key !== "layers" && hasArt(value)) exclude(path + "." + key, "ignored");
      let first = node;
      while (record(first) && Array.isArray(first.layers)) first = first.layers[0];
      return visit(node.layers, path + ".layers", {...context, clock: context.clock ?? (record(first) ? first : undefined)});
    }
    const wrappers = ["layers", "animation", "picture", "pictures"].filter(k => present(node, k));
    const leaf = ["filename", "filenames", "stripes"].some(k => present(node, k));
    if (wrappers.length + Number(leaf) + Number(directional) !== 1 || node.sheet || node.sheets ||
        (context.pick && (context.pick === still ? wrappers.length : !leaf))) {
      return gap(path, "unsupported-layer");
    }
    if (directional) {
      // Animation4Way defaults to north. Sprite4Way needs every side, and a visual's *_animation fields are independent.
      const key = present(node, side) || context.pick === still ? side : "north";
      for (const other of compass) if (other !== key && present(node, other)) exclude(path + "." + other, "direction");
      if (!present(node, key)) return gap(path, "missing-direction");
      return visit(node[key], path + "." + key, context);
    }
    if (leaf) {
      if (!context.pick) return place(node, path, context);
      // `pick` chooses the cell of something that isn't an animation, so nothing in it sets a pace.
      const picked = context.pick(node);
      return picked ? place(picked.sprite, path, {...context, ...picked, clock: {}}) : gap(path, "unsupported-layout");
    }
    const key = wrappers[0];
    return visit(node[key], path + "." + key, context);
  }

  function visual(v, path) {
    if (!record(v)) return gap(path, "unsupported-visual");
    if (v.always_draw !== true) return exclude(path, "activity");
    if (v.fog_mask || v[side + "_fog_mask"]) return exclude(path, "fog-mask");
    if (v.mining_drill_scorch_mark) return exclude(path, "ground-effect");
    if (v.enabled_by_name) {
      if (typeof v.name !== "string" || !v.name) return gap(path, "unsupported-visual");
      if (!options.enabledVisuals?.includes(v.name) && !joins.visuals.has(v.name)) return exclude(path, "named-visual");
    }
    if (v.align_to_waypoint || (v.effect ?? "none") !== "none") return gap(path, "unsupported-visual");
    if (v.draw_in_states !== undefined && states) {
      if (!Array.isArray(v.draw_in_states)) return gap(path, "invalid-state");
      if (v.draw_in_states.includes(state) !== (v.draw_when_state_filter_matches ?? true)) return exclude(path, "state");
    }
    if (v.animated_shift && v.enabled_in_animated_shift_during_waypoint_stop === false) {
      return exclude(path, "transition");
    }
    const key = [side + "_animation", "animation", "picture", "pictures"].find(k => present(v, k));
    if (!key) {
      if (sides.some(k => present(v, k + "_animation"))) return exclude(path, "direction");
      if (v.light) return exclude(path, "light-source");
      return gap(path, "unsupported-visual");
    }
    for (const k of sides) {
      if (k !== side && present(v, k + "_animation")) exclude(path + "." + k + "_animation", "direction");
    }
    if (hasArt(v.light)) exclude(path + ".light", "light-source");
    const offset = pair(v[side + "_position"] ?? zero);
    if (!vector(offset)) return gap(path, "invalid-transform");
    let delta = zero;
    if (v.animated_shift && (set.shift_animation_waypoint_stop_duration || set.shift_animation_transition_duration)) {
      delta = pair(set.shift_animation_waypoints?.[side]?.[waypoint]);
      if (!vector(delta)) return gap(path, "invalid-waypoint");
    }
    visit(v[key], path + "." + key, {
      offset: [offset[0] + delta[0], offset[1] + delta[1]],
      // These frames follow the way between two stops, not the clock.
      frame: v.frame_based_on_shift_animation_progress ? 0 : undefined,
      renderLayer: v.render_layer ?? "object",
      order: v[side + "_secondary_draw_order"] ?? v.secondary_draw_order ?? 0,
      tints: {recipe: v.apply_recipe_tint, apply: v.apply_tint},
    });
  }

  // Both prototype-level and graphics-set animations can have a distinct idle base.
  function animations(source, prefix, idleKey, activeKey, context) {
    const idle = present(source, idleKey), animated = present(source, activeKey);
    if (idle) {
      if (options.active && animated && !source.always_draw_idle_animation) exclude(prefix + idleKey, "activity");
      else visit(source[idleKey], prefix + idleKey, {...base, ...context});
    }
    if (animated) {
      if (!options.active && idle) exclude(prefix + activeKey, "activity");
      else visit(source[activeKey], prefix + activeKey, {...base, ...context});
    }
  }

  const selection = {prototype, set, side, root, options, gap, exclude, animations, record, sides,
    visit: (node, path, context) => visit(node, path, {...base, ...context}),
    visitSide: (node, path, facing, context) => fourWay(node, path, facing, sides,
      (sprite, at, pick) => visit(sprite, at, {...base, ...context, pick}), at => gap(at, "missing-direction"))};
  if (asked) {
    joins = connections(selection);
    fluids(selection);
  }
  extras(selection);
  direct(selection);
  special(selection);
  assemblies(selection);
  for (const key of parts) {
    if (present(set, key)) visit(set[key], root + "." + key, key === "structure" ? {...base, pick: still} : base);
  }
  animations(set, root + ".", "idle_animation", "animation");
  if (present(set, "working_visualisations")) {
    const path = root + ".working_visualisations";
    if (!Array.isArray(set.working_visualisations)) gap(path, "unsupported-visual");
    else for (const [i, item] of set.working_visualisations.entries()) visual(item, path + "[" + i + "]");
  }

  joins.draw();

  // What belongs to the entity but not to its body. A part that was already selected or named keeps that.
  const mentioned = path => [...layers, ...excluded, ...gaps].some(({path: p}) =>
    p === path || p.startsWith(path + ".") || p.startsWith(path + "["));
  for (const [key, value] of Object.entries(prototype)) {
    if (key === root || mentioned(key)) continue;
    if (/^(wet_mining_)?graphics_set(_flipped)?$/.test(key)) exclude(key, "orientation");
    else if (key === "picture" && graphics === undefined) visit(value, key, {...base, pick: still});
    else if (indirect.has(key) && hasArt(value)) exclude(key, indirect.get(key));
  }
  if (hasArt(prototype.energy_source?.fluid_box) && !mentioned("energy_source.fluid_box")) exclude("energy_source.fluid_box", "connections");
  for (const [key, value] of Object.entries(set)) {
    const path = root + "." + key;
    if (mentioned(path)) continue;
    // The parts between two reactors also depend on more than the fluid.
    if (asked && key === "connections_graphics") gap(path, "unsupported-connection");
    else if (outsideBody.has(key)) exclude(path, outsideBody.get(key));
    else if (!fields.has(key) && value && (typeof value === "object" || hasArt(value))) gap(path, "unsupported-group");
  }
  leftovers(prototype, {layers, gaps, excluded}, path => gap(path, "unsupported-artwork"));
  if (!layers.length && !gaps.length && roles.includes("body")) gap(root, "missing-body");
  return result();
}
