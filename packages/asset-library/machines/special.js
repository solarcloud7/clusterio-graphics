import {still} from "./frames.js";

// The entry of each plasma inlet shows it when it is connected. An open one is part of the body.
function inlets(entries, path, {options: {connections}, record, visit, gap, exclude}) {
  if (connections === undefined) return exclude(path, "connections");
  if (!Array.isArray(entries) || !entries.every(record)) return gap(path, "unsupported-visual");
  for (const [i, entry] of entries.entries()) {
    const connection = "input_fluid_box.pipe_connections[" + i + "]", at = path + "[" + i + "]";
    if (!Object.keys(entry).length) continue;
    if (connections[connection] === undefined) gap(connection, "unknown-connection");
    if (connections[connection] !== "connected") { exclude(at, "connections"); continue; }
    visit(entry.sprite, at + ".sprite", {pick: still, connection});
    for (const key of ["working_light", "fusion_effect_uv_map"]) if (Object.hasOwn(entry, key)) exclude(at + "." + key, "activity");
  }
}

function fusion(selection) {
  const {set, side, sides, record, root, visit, gap, exclude} = selection;
  for (const direction of sides) {
    const key = direction + "_graphics_set";
    const path = root + "." + key;
    if (direction !== side) {
      if (Object.hasOwn(set, key)) exclude(path, "direction");
      continue;
    }
    const graphics = set[key];
    if (!record(graphics)) {
      gap(path, "missing-direction");
      continue;
    }
    if (!Object.hasOwn(graphics, "animation")) gap(path + ".animation", "missing-body");
    else visit(graphics.animation, path + ".animation");
    for (const [field, reason] of [["working_light", "activity"], ["fusion_effect_uv_map", "activity"]]) {
      if (Object.hasOwn(graphics, field)) exclude(path + "." + field, reason);
    }
    if (Object.hasOwn(graphics, "fluid_input_graphics")) inlets(graphics.fluid_input_graphics, path + ".fluid_input_graphics", selection);
  }
}

function pump({set, root, visit, exclude}) {
  function pictures(key, context) {
    if (!Object.hasOwn(set, key)) return;
    visit(set[key], root + "." + key, {...context, pick: still});
  }
  pictures("base_pictures", {renderLayer: set.base_render_layer ?? "ground-patch"});
  if (Object.hasOwn(set, "fluid_animation")) exclude(root + ".fluid_animation", "fluid");
  if (Object.hasOwn(set, "underwater_pictures")) exclude(root + ".underwater_pictures", "water");
  pictures("glass_pictures", {renderLayer: "object", order: 40});
}

// Cardinal RotatedSprite cells are independent of the top animation's clock.
const rotation = direction => sprite => {
  const {direction_count: count, back_equals_front: symmetric = false, counterclockwise = false} = sprite;
  const divisions = symmetric ? 2 : 4;
  if (!Number.isSafeInteger(count) || count < 1 || (count !== 1 && count % divisions) || sprite.stripes !== undefined ||
      typeof symmetric !== "boolean" || typeof counterclockwise !== "boolean" || (sprite.frame_repeat ?? 1) !== 1 ||
      sprite.frames !== undefined) return;
  const quadrant = direction / 4;
  const step = counterclockwise ? (4 - quadrant) % 4 : quadrant;
  return {sprite: {...still(sprite).sprite, direction_count: 1, frame_count: count}, frame: count === 1 ? 0 : (step % divisions) * (count / divisions)};
};

export function special(selection) {
  const {prototype, set, root, options, visit, exclude} = selection;
  switch (prototype.type) {
    case "fusion-generator": return fusion(selection);
    case "offshore-pump": return pump(selection);
    case "thruster": {
      // The thruster's static rim extends beyond the animated nozzle.
      const source = Object.hasOwn(set, "integration_patch") ? set : prototype;
      if (Object.hasOwn(source, "integration_patch")) {
        const path = source === set ? root + ".integration_patch" : "integration_patch";
        const renderLayer = set.integration_patch_render_layer ?? prototype.integration_patch_render_layer ?? "lower-object";
        visit(source.integration_patch, path, {renderLayer, pick: still});
      }
      for (const key of ["flame", "flame_effect"]) {
        if (Object.hasOwn(set, key)) exclude(root + "." + key, "activity");
      }
      if (Object.hasOwn(prototype, "plumes")) exclude("plumes", "activity");
      break;
    }
    case "asteroid-collector":
      for (const key of ["below_ground_pictures", "below_arm_pictures"]) {
        if (Object.hasOwn(set, key)) {
          visit(set[key], root + "." + key, {renderLayer: "under-tiles", pick: rotation(options.direction ?? 0)});
        }
      }
      for (const key of ["arm_head_animation", "arm_head_top_animation", "arm_link",
        "status_lamp_picture_on", "status_lamp_picture_full", "status_lamp_picture_off"]) {
        if (Object.hasOwn(set, key)) exclude(root + "." + key, "activity");
      }
  }
}
