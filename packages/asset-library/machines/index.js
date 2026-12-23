// Static structural pictures from one resolved prototype. No image reads or scene state.
import {extras} from "./extras.js";
import {direct} from "./direct.js";
import {special} from "./special.js";
import {assemblies} from "./assemblies.js";

const sides = ["north", "east", "south", "west"];
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
const natural = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => natural(value) && value > 0;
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
  ["working_light_pictures", "light"], ["light", "light"], ["fusion_effect_uv_map", "activity"],
  ["connections_graphics", "connections"],
]);
const indirect = new Map([
  ["icon", "icon"], ["icons", "icon"], ["water_reflection", "reflection"],
  ["radius_visualisation_picture", "interface"], ["placeable_position_visualization", "interface"],
  ["circuit_connector", "connections"], ["circuit_connector_flipped", "connections"],
  ["fluid_box", "connections"], ["input_fluid_box", "connections"], ["output_fluid_box", "connections"],
  ["fluid_boxes", "connections"], ["integration_patch", "ground-effect"], ["frozen_patch", "frozen"],
]);

// Discover art even in new prototype wrappers. Sound definitions also use "filename".
function hasArt(value) {
  if (typeof value === "string") return /\.(png|dds|webp|jpe?g|bmp|tga)$/i.test(value);
  if (!value || typeof value !== "object") return false;
  if (value.filename && !/\.(ogg|wav|flac|mp3|bnvib)$/i.test(value.filename)) return true;
  return !!value.filenames || !!value.stripes || Object.values(value).some(hasArt);
}

function stripeCell(stripes, frame, width, height) {
  if (!Array.isArray(stripes)) return;
  let cell = frame;
  for (const stripe of stripes) {
    if (!record(stripe)) return;
    const {filename, width_in_frames: cols, height_in_frames: rows, x = 0, y = 0} = stripe;
    if (!positive(cols) || !positive(rows) || !natural(x) || !natural(y) || typeof filename !== "string" || !filename) return;
    if (cell < cols * rows) {
      const left = x + (cell % cols) * width, top = y + Math.floor(cell / cols) * height;
      if (!natural(left + width) || !natural(top + height)) return;
      return {filename, frame, rect: {x: left, y: top, width, height}};
    }
    cell -= cols * rows;
  }
}

// The caller chooses a logical frame, independent of game ticks and animation speeds.
// Sequence values are one-based sheet cells. A file boundary resets the row index.
function crop(sprite, requested) {
  const {size, frame_count: count = 1, frame_sequence: sequence} = sprite;
  const [width, height] = size === undefined ? [sprite.width, sprite.height] :
    Array.isArray(size) ? size : [size, size];
  const columns = sprite.line_length === 0 ? count : sprite.line_length ?? count;
  if (![width, height, count, columns].every(positive)) return "invalid-geometry";
  let frame = Math.min(requested, count - 1);
  if (sequence !== undefined) {
    if (!Array.isArray(sequence) || !sequence.length) return "invalid-sequence";
    const cell = sequence[Math.min(requested, sequence.length - 1)];
    if (!positive(cell) || cell > count) return "invalid-sequence";
    frame = cell - 1;
  }
  if (sprite.stripes !== undefined) {
    if (sprite.filename || sprite.filenames) return "unsupported-layout";
    return stripeCell(sprite.stripes, frame, width, height) ?? "invalid-stripes";
  }
  let row = Math.floor(frame / columns);
  let filename = sprite.filename;
  if (sprite.filenames !== undefined) {
    const {filenames, lines_per_file: lines} = sprite;
    if (filename !== undefined || !Array.isArray(filenames) || !positive(lines)) return "unsupported-files";
    filename = filenames[Math.floor(row / lines)];
    row %= lines;
  }
  if (typeof filename !== "string" || !filename) return "missing-file";
  let {x = 0, y = 0} = sprite;
  if (x === 0 && y === 0 && sprite.position !== undefined) [x, y] = pair(sprite.position);
  if (!natural(x) || !natural(y)) return "invalid-origin";
  x += frame % columns * width;
  y += row * height;
  if (!natural(x + width) || !natural(y + height)) return "invalid-geometry";
  return {filename, frame, rect: {x, y, width, height}};
}

function bounds(layers) {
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
  const {direction = 0, frame = 0, resolution = 2, waypoint = 0, includeShadows = false} = options;
  const layers = [], gaps = [], excluded = [];
  const result = () => ({layers, bounds: bounds(layers), gaps, excluded});
  const gap = (path, reason) => gaps.push({path, reason});
  const exclude = (path, reason) => excluded.push({path, reason});
  const root = (options.wet ? "wet_mining_graphics_set" : "graphics_set") + (options.flipped ? "_flipped" : "");
  const graphics = prototype?.[root];
  if (![0, 4, 8, 12].includes(direction)) gap("direction", "invalid-direction");
  if (!natural(frame)) gap("frame", "invalid-frame");
  if (!natural(waypoint)) gap("waypoint", "invalid-waypoint");
  if (options.enabledVisuals !== undefined && (!Array.isArray(options.enabledVisuals) ||
      options.enabledVisuals.some(v => typeof v !== "string" || !v))) gap("enabledVisuals", "invalid-visuals");
  if (!Number.isFinite(resolution) || resolution <= 0) gap("resolution", "invalid-resolution");
  if (!record(prototype) || (!record(graphics) && (root !== "graphics_set" || graphics !== undefined))) {
    gap(root, "missing-graphics");
  }
  if (gaps.length) return result();
  const side = sides[direction / 4];
  const set = graphics ?? {};
  const base = {offset: zero, renderLayer: set.render_layer ?? "object", order: 0};
  const state = options.state ?? set.states?.[0]?.name;
  if (set.states !== undefined || state !== undefined) {
    if (!Array.isArray(set.states) || typeof state !== "string" || !set.states.some(s => s?.name === state)) {
      gap(root + ".states", "invalid-state");
      return result();
    }
  }

  function place(sprite, path, context) {
    if (sprite.draw_as_shadow && !includeShadows) return exclude(path, "shadow");
    if (sprite.draw_as_light || sprite.draw_as_glow) return exclude(path, "light");
    if ((sprite.blend_mode ?? "normal") !== "normal" || sprite.invert_colors || sprite.apply_special_effect ||
        (Array.isArray(sprite.flags) && sprite.flags.includes("mask") && !sprite.apply_runtime_tint)) {
      return gap(path, "unsupported-effect");
    }
    if (typeof context.renderLayer !== "string" || !Number.isSafeInteger(context.order)) return gap(path, "invalid-order");
    if ((sprite.direction_count ?? 1) !== 1 || (sprite.variation_count ?? 1) !== 1) {
      return gap(path, "unsupported-layout");
    }
    const source = crop(sprite, context.frame ?? frame);
    if (typeof source === "string") return gap(path, source);
    const own = pair(sprite.shift ?? zero);
    const scale = sprite.scale ?? 1;
    if (!vector(own) || !Number.isFinite(scale) || scale <= 0) return gap(path, "invalid-transform");
    const shift = [own[0] + context.offset[0], own[1] + context.offset[1]];
    const w = source.rect.width * scale * resolution, h = source.rect.height * scale * resolution;
    const width = Math.round(w), height = Math.round(h);
    // Odd generator and boiler cells keep their half-pixel extent until placement.
    // Existing graphics-set layers are centred on the rounded destination.
    const x = Math.round(shift[0] * 32 * resolution - (context.sourceCentre ? w : width) / 2);
    const y = Math.round(shift[1] * 32 * resolution - (context.sourceCentre ? h : height) / 2);
    if (!positive(width) || !positive(height) || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)) {
      return gap(path, "invalid-transform");
    }
    layers.push({path, ...source, scale, shift, x, y, width, height,
      renderLayer: context.renderLayer, secondaryDrawOrder: context.order, shadow: !!sprite.draw_as_shadow,
      tint: sprite.tint, tintAsOverlay: !!sprite.tint_as_overlay, runtimeTint: !!sprite.apply_runtime_tint,
      recipeTint: context.recipeTint, applyTint: context.applyTint});
  }

  function visit(node, path, context = base) {
    if (Array.isArray(node)) {
      if (!node.length) return gap(path, "empty-layers");
      for (const [i, child] of node.entries()) visit(child, path + "[" + i + "]", context);
      return;
    }
    if (!record(node)) return gap(path, "unsupported-layer");
    if (node.render_layer !== undefined) context = {...context, renderLayer: node.render_layer};
    const directional = sides.some(k => present(node, k));
    const wrappers = ["layers", "animation", "picture", "pictures"].filter(k => present(node, k));
    const leaf = ["filename", "filenames", "stripes"].some(k => present(node, k));
    if (wrappers.length + Number(leaf) + Number(directional) !== 1 || node.sheet || node.sheets) {
      return gap(path, "unsupported-layer");
    }
    if (directional) {
      // Animation4Way has a north default, unlike a visual's independent *_animation fields.
      const key = present(node, side) ? side : "north";
      if (!present(node, key)) return gap(path, "missing-direction");
      return visit(node[key], path + "." + key, context);
    }
    if (leaf) return place(node, path, context);
    const key = wrappers[0];
    return visit(node[key], path + "." + key, context);
  }

  function visual(v, path) {
    if (!record(v)) return gap(path, "unsupported-visual");
    if (v.always_draw !== true) return exclude(path, "activity");
    if (v.fog_mask || v[side + "_fog_mask"]) return exclude(path, "fog-mask");
    if (v.mining_drill_scorch_mark) return exclude(path, "ground-effect");
    if (v.draw_as_light || v.draw_as_glow) return exclude(path, "light");
    if (v.enabled_by_name) {
      if (typeof v.name !== "string" || !v.name) return gap(path, "unsupported-visual");
      if (!options.enabledVisuals?.includes(v.name)) return exclude(path, "named-visual");
    }
    if (v.align_to_waypoint || v.effect) return gap(path, "unsupported-visual");
    if (v.draw_in_states !== undefined && set.states) {
      if (!Array.isArray(v.draw_in_states)) return gap(path, "invalid-state");
      if (v.draw_in_states.includes(state) !== (v.draw_when_state_filter_matches ?? true)) return exclude(path, "state");
    }
    if (v.animated_shift && v.enabled_in_animated_shift_during_waypoint_stop === false) {
      return exclude(path, "transition");
    }
    const key = [side + "_animation", "animation", "picture", "pictures"].find(k => present(v, k));
    if (!key) {
      if (sides.some(k => present(v, k + "_animation"))) return exclude(path, "direction");
      if (v.light) return exclude(path, "light");
      return gap(path, "unsupported-visual");
    }
    const offset = pair(v[side + "_position"] ?? zero);
    if (!vector(offset)) return gap(path, "invalid-transform");
    let delta = zero;
    if (v.animated_shift && (set.shift_animation_waypoint_stop_duration || set.shift_animation_transition_duration)) {
      delta = pair(set.shift_animation_waypoints?.[side]?.[waypoint]);
      if (!vector(delta)) return gap(path, "invalid-waypoint");
    }
    visit(v[key], path + "." + key, {
      offset: [offset[0] + delta[0], offset[1] + delta[1]],
      renderLayer: v.render_layer ?? "object",
      order: v[side + "_secondary_draw_order"] ?? v.secondary_draw_order ?? 0,
      recipeTint: v.apply_recipe_tint, applyTint: v.apply_recipe_tint ? undefined : v.apply_tint,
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

  const selection = {prototype, set, side, root, options, gap, exclude, visual, hasArt, animations, record, sides,
    visit: (node, path, context) => visit(node, path, {...base, ...context})};
  extras(selection);
  direct(selection);
  const afterBody = special(selection);
  assemblies(selection);
  for (const key of parts) {
    if (present(set, key)) visit(set[key], root + "." + key);
  }
  animations(set, root + ".", "idle_animation", "animation");
  if (present(set, "working_visualisations")) {
    const path = root + ".working_visualisations";
    if (!Array.isArray(set.working_visualisations)) gap(path, "unsupported-visual");
    else for (const [i, item] of set.working_visualisations.entries()) visual(item, path + "[" + i + "]");
  }
  afterBody?.();

  // Only selected or explicitly reported fields can suppress the unknown-art fallback.
  const handled = new Set();
  for (const {path} of [...layers, ...excluded, ...gaps]) {
    const [key, part] = path.split(/[.\[]/);
    handled.add(key === root ? root + "." + part : key);
  }
  for (const [key, value] of Object.entries(prototype)) {
    if (key === root || key === "name" || handled.has(key)) continue;
    if (/^(wet_mining_)?graphics_set(_flipped)?$/.test(key)) exclude(key, "orientation");
    else if (key === "picture" && graphics === undefined) visit(value, key);
    else if (hasArt(value)) {
      if (key === "energy_source" && value?.fluid_box) {
        for (const [child, node] of Object.entries(value)) {
          if (child === "fluid_box") exclude(key + "." + child, "connections");
          else if (hasArt(node)) gap(key + "." + child, "unsupported-artwork");
        }
      } else if (indirect.has(key)) exclude(key, indirect.get(key));
      else gap(key, "unsupported-artwork");
    }
  }
  for (const [key, value] of Object.entries(set)) {
    if (handled.has(root + "." + key)) continue;
    if (outsideBody.has(key)) exclude(root + "." + key, outsideBody.get(key));
    else if (!fields.has(key) && value && (typeof value === "object" || hasArt(value))) {
      gap(root + "." + key, "unsupported-group");
    }
  }
  if (!layers.length && !gaps.length) gap(root, "missing-body");
  return result();
}
