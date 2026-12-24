function fusion({set, side, sides, record, root, visit, gap, exclude}) {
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
    for (const [field, reason] of [["working_light", "light"], ["fusion_effect_uv_map", "activity"],
      ["fluid_input_graphics", "connections"]]) {
      if (Object.hasOwn(graphics, field)) exclude(path + "." + field, reason);
    }
  }
}

function pump({set, side, sides, record, root, visit, gap, exclude}) {
  function pictures(key, context) {
    if (!Object.hasOwn(set, key)) return;
    const node = set[key];
    // Per-direction Sprite4Way pictures require all four sides, unlike Animation4Way.
    if (record(node) && sides.some(s => Object.hasOwn(node, s)) && !Object.hasOwn(node, side)) {
      return gap(root + "." + key, "missing-direction");
    }
    visit(node, root + "." + key, context);
  }
  pictures("base_pictures", {renderLayer: set.base_render_layer ?? "ground-patch"});
  if (Object.hasOwn(set, "fluid_animation")) exclude(root + ".fluid_animation", "fluid");
  if (Object.hasOwn(set, "underwater_pictures")) exclude(root + ".underwater_pictures", "water");
  return () => pictures("glass_pictures", {renderLayer: "object", order: 40});
}

// Cardinal RotatedSprite cells are independent of the top animation's clock.
const rotation = direction => sprite => {
  const {direction_count: count, back_equals_front: symmetric = false, counterclockwise = false} = sprite;
  const divisions = symmetric ? 2 : 4;
  if (!Number.isSafeInteger(count) || count < 1 || (count !== 1 && count % divisions) || sprite.stripes !== undefined ||
      typeof symmetric !== "boolean" || typeof counterclockwise !== "boolean" || (sprite.frame_repeat ?? 1) !== 1 ||
      sprite.frames !== undefined || sprite.frame_sequence !== undefined || sprite.frame_count !== undefined) return;
  const quadrant = direction / 4;
  const step = counterclockwise ? (4 - quadrant) % 4 : quadrant;
  return {sprite: {...sprite, direction_count: 1, frame_count: count}, frame: count === 1 ? 0 : (step % divisions) * (count / divisions)};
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
        visit(source.integration_patch, path, {renderLayer});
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
      for (const key of ["arm_head_animation", "arm_head_top_animation", "arm_link"]) {
        if (Object.hasOwn(set, key)) exclude(root + "." + key, "activity");
      }
      for (const key of ["status_lamp_picture_on", "status_lamp_picture_full", "status_lamp_picture_off"]) {
        if (Object.hasOwn(set, key)) exclude(root + "." + key, "light");
      }
  }
}
