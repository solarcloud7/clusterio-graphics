import {color} from "@solarcloud7/clusterio-asset-library/offline";
import {check} from "../storage/store.js";

const compass = ["north", "north-northeast", "northeast", "east-northeast",
  "east", "east-southeast", "southeast", "south-southeast", "south", "south-southwest",
  "southwest", "west-southwest", "west", "west-northwest", "northwest", "north-northwest"];
export const railway = [["stone_path_background", "stone_path_lower"], ["stone_path", "stone_path"],
  ["ties", "tie"], ["backplates", "screw"], ["metals", "metal"]];
export const own = (object, key) => object && Object.hasOwn(object, key) ? object[key] : undefined;

function index(value, count, field) {
  check(Number.isSafeInteger(count) && count > 0 && Number.isSafeInteger(value) && value >= 0 && value < count,
    "Missing or invalid " + field);
  return value;
}

function direction(state) {
  return index(typeof state.direction === "string" ? compass.indexOf(state.direction) : state.direction, 16, "direction");
}

function pair(value) {
  if (value === undefined) return [0, 0];
  const [x, y] = Array.isArray(value) ? value : [value.x, value.y];
  check([x, y].every(Number.isFinite), "Invalid sprite vector");
  return [x, y];
}

function align(table, state, fallback) {
  if (!table?.length) return fallback;
  const count = table.length / 16;
  check(Number.isInteger(count) && count > 0, "Unsupported alignment table");
  const start = direction(state) * count;
  const row = table.slice(start, start + count);
  if (state.alignment === undefined && row.every(value => value === row[0])) return row[0];
  return row[index(state.alignment, count, "alignment")];
}

// An empty reverse slot is a Factorio alias only on these two ground types.
// A concrete modded row always wins, even when it has an unsupported layout.
export function railPicture(pictures, type, requested) {
  let bodyDirection = requested;
  const slot = own(pictures, compass[requested]);
  if (slot && Object.hasOwn(slot, "alias")) {
    bodyDirection = compass.indexOf(slot.alias);
  } else if (slot && Object.keys(slot).length === 0 && requested >= 8 &&
    (type === "straight-rail" || type === "half-diagonal-rail")) {
    bodyDirection -= 8;
  }
  const row = own(pictures, compass[bodyDirection]);
  check(bodyDirection >= 0 && bodyDirection % 2 === 0 && row && !Object.hasOwn(row, "alias") &&
    Object.keys(row).length, "Unsupported rail direction or alias");
  return {row, bodyDirection};
}

export function frame(sprite, state, options) {
  check(sprite?.filename && !sprite.stripes && !sprite.filenames && !sprite.apply_runtime_tint,
    "Unsupported sprite definition");
  const width = sprite.width ?? (Array.isArray(sprite.size) ? sprite.size[0] : sprite.size);
  const height = sprite.height ?? (Array.isArray(sprite.size) ? sprite.size[1] : sprite.size);
  // Factorio reads `position` only when both `x` and `y` are 0.
  const [x, y] = sprite.x || sprite.y ? [sprite.x ?? 0, sprite.y ?? 0] : pair(sprite.position);
  const frames = sprite.frame_count ?? 1;
  const directions = sprite.direction_count ?? 1;
  const variations = sprite.variation_count ?? 1;
  const variant = options.column1 !== undefined ? index(options.column1 - 1, variations, "rail column")
    : variations === 1 ? 0 : index(state.variation, variations, "variation");
  let rotation = options.rotation;
  if (rotation === undefined && directions !== 1) {
    const value = direction(state) * directions / 16;
    check(Number.isInteger(value), "Unsupported direction");
    rotation = value;
  }
  const row = index(rotation ?? 0, directions, "direction frame");
  const position = index(options.frame ?? (frames === 1 ? 0 : state.frame), frames, "frame");
  const length = sprite.line_length || (variations > 1 ? variations * frames : frames);
  check(Number.isSafeInteger(length) && length > 0, "Invalid sprite line length");
  const ordinal = (row * variations + variant) * frames + position;
  const region = {left: x + (ordinal % length) * width,
    top: y + Math.floor(ordinal / length) * height, width, height};
  const [sx, sy] = pair(sprite.shift);
  const [dx, dy] = pair(options.shift);
  const scale = sprite.scale ?? 1;
  const tint = color(sprite.tint);
  check(Number.isFinite(scale) && scale > 0 && tint.every(Number.isFinite), "Invalid sprite transform");
  return {region, shift: [sx + dx, sy + dy], scale, tint,
    blend: sprite.blend_mode ?? "normal", renderLayer: options.renderLayer ?? sprite.render_layer};
}

// Keep usable body layers when a definition also declares parts we cannot draw.
function attachments(prototype, row, gap) {
  const missing = new Set();
  function inspect(source, keys) {
    for (const key of keys) if (source?.[key]) missing.add(key);
  }
  inspect(prototype, ["fence_pictures"]);
  inspect(prototype.pictures, ["rail_endings", "front_rail_endings", "back_rail_endings",
    "secondary_render_layers", "fog_mask", "segment_visualisation_endings"]);
  inspect(row, ["water_reflection", "underwater_structure", "shadow_subtract_mask", "shadow_mask",
    "segment_visualisation_middle"]);
  for (const box of [prototype.fluid_box, prototype.input_fluid_box, prototype.output_fluid_box,
    ...Object.values(prototype.fluid_boxes ?? {})]) {
    inspect(box, ["pipe_covers", "pipe_covers_frozen", "pipe_picture", "pipe_picture_frozen"]);
  }
  for (const role of missing) gap(role, undefined, "Unsupported declared part: " + role);
}

// Interpret the effective prototype, independent of any map, scene or atlas.
// A caller may omit an alignment only when it cannot change the selected frame.
export function spriteLayers(prototype, state, layer, gap, type = prototype.type) {
  let count = 0, railRow, bodyDirection;
  if (state.columns1) check(prototype.pictures?.render_layers, "Unsupported rail picture set");
  function add(role, source, options = {}) {
    const layers = source?.layers ? Object.values(source.layers) : [source];
    check(layers.length && (count += layers.length) <= 256, "Invalid sprite layer count");
    for (const sprite of layers) {
      const part = sprite?.draw_as_shadow ? "shadow" : sprite?.draw_as_light ? "light" : role;
      try {
        const transform = frame(sprite, state, typeof options === "function" ? options(sprite) : options);
        layer(part, sprite.filename, {...transform, section: role});
      } catch (error) { gap(part, sprite?.filename, error.message); }
    }
  }
  if (prototype.ground_picture_set || prototype.elevated_picture_set) {
    const elevation = state.elevation ?? (prototype.elevated_picture_set ? undefined : "ground");
    check(elevation === "ground" || elevation === "elevated", "Missing or invalid elevation");
    const set = prototype[elevation + "_picture_set"];
    check(set, "Unavailable signal elevation");
    const dir = direction(state);
    function railPiece(name) {
      const piece = set[name];
      if (piece) add(name, piece.sprites, () => ({
        frame: align(piece.align_to_frame_index, state, dir),
        shift: piece.shifts?.[dir], renderLayer: piece.render_layer,
      }));
    }
    railPiece("rail_piece");
    add("body", set.structure, sprite => {
      const selected = own(set.signal_color_to_structure_frame_index, state.color);
      check(Number.isInteger(selected), "Missing or invalid signal color");
      return {frame: selected, rotation: align(set.structure_align_to_animation_index, state,
        sprite.direction_count === 1 ? 0 : dir), renderLayer: set.structure_render_layer};
    });
    railPiece("upper_rail_piece");
  } else if (prototype.pictures?.render_layers) {
    const pictures = prototype.pictures;
    ({row: railRow, bodyDirection} = railPicture(pictures, type, direction(state)));
    for (const [name, render] of railway) {
      if (railRow[name]) add(name, railRow[name], {renderLayer: pictures.render_layers[render],
        column1: state.columns1?.[name]});
      else if (state.columns1) gap(name, undefined, "Missing rail sheet");
    }
  } else {
    let source = prototype.picture ?? prototype.animation ?? prototype.graphics_set?.animation;
    if (source && compass.some(name => Object.hasOwn(source, name))) {
      source = own(source, compass[direction(state)]);
      check(source, "Unsupported sprite direction");
    }
    if (source) add("body", source);
  }
  if (!state.columns1) attachments(prototype, railRow, gap);
  check(count, "Unsupported graphical definition");
  return bodyDirection;
}

// A family with no state asks for coverage of the selectable states. Reduce
// equal alignment rows before checking paths. Never synthesize live state
// when serving an actual request.
export function* coverageStates(prototype) {
  if (prototype.ground_picture_set || prototype.elevated_picture_set) {
    for (const elevation of ["ground", "elevated"]) {
      const set = prototype[elevation + "_picture_set"];
      if (!set) continue;
      const tables = [set.structure_align_to_animation_index, set.rail_piece?.align_to_frame_index,
        set.upper_rail_piece?.align_to_frame_index].filter(table => table?.length);
      const count = Math.max(1, ...tables.map(table => table.length / 16));
      check(Number.isInteger(count) && count <= 256, "Unsupported alignment table");
      for (let direction = 0; direction < 16; direction++) {
        const seen = new Set();
        for (let alignment = 0; alignment < count; alignment++) {
          const indices = tables.map(table => table[direction * count + alignment]).join("/");
          if (seen.has(indices)) continue;
          seen.add(indices);
          for (const color of Object.keys(set.signal_color_to_structure_frame_index ?? {})) {
            yield {direction, elevation, color, alignment};
          }
        }
      }
    }
  } else if (prototype.pictures?.render_layers) {
    for (const direction of compass) {
      const row = prototype.pictures[direction];
      // Straight and half-diagonal rail sets contain empty direction slots.
      // A reverse alias adds no new source regions to check.
      if (!row || Object.keys(row).length === 0) continue;
      const count = Math.max(1, ...railway.flatMap(([key]) =>
        Object.values(row[key]?.layers ?? [row[key]]).map(layer => layer?.variation_count ?? 1)));
      check(Number.isSafeInteger(count) && count <= 4096, "Unsupported variation count");
      for (let variation = 0; variation < count; variation++) yield {direction, variation};
    }
  } else {
    const source = prototype.picture ?? prototype.animation ?? prototype.graphics_set?.animation;
    const named = compass.filter(name => source && Object.hasOwn(source, name));
    for (const direction of named.length ? named : [undefined]) {
      const current = direction ? source[direction] : source;
      const layers = Object.values(current?.layers ?? [current]);
      const frames = Math.max(1, ...layers.map(layer => layer?.frame_count ?? 1));
      const variants = Math.max(1, ...layers.map(layer => layer?.variation_count ?? 1));
      const directions = Math.max(1, ...layers.map(layer => layer?.direction_count ?? 1));
      check(Number.isSafeInteger(frames * variants * directions) && frames * variants * directions <= 4096,
        "Unsupported animation range");
      for (let i = 0; i < Math.min(16, directions); i++) {
        for (let frame = 0; frame < frames; frame++) {
          for (let variation = 0; variation < variants; variation++) {
            yield {direction: direction ?? i * 16 / Math.min(16, directions), frame, variation};
          }
        }
      }
    }
  }
}
