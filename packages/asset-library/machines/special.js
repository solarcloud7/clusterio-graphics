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
    for (const [field, part] of Object.entries(graphics)) {
      const child = path + "." + field;
      switch (field) {
        case "animation": visit(part, child); break;
        case "working_light": exclude(child, "light"); break;
        case "fusion_effect_uv_map": exclude(child, "activity"); break;
        case "fluid_input_graphics": exclude(child, "connections"); break;
        default: gap(child, "unsupported-group");
      }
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
// Reuse the common cropper for origins, row wraps and file boundaries.
function rotated(node, path, selection) {
  const {options, gap, visit, record} = selection;
  if (!record(node)) return gap(path, "unsupported-layer");
  if (Object.hasOwn(node, "layers")) {
    if (!Array.isArray(node.layers) || !node.layers.length) return gap(path, "empty-layers");
    for (const [i, layer] of node.layers.entries()) {
      rotated(layer, path + ".layers[" + i + "]", selection);
    }
    return;
  }
  const count = node.direction_count;
  const divisions = node.back_equals_front ? 2 : 4;
  if (!Number.isSafeInteger(count) || count < 1 || (count !== 1 && count % divisions) ||
      (!Object.hasOwn(node, "filename") && !Object.hasOwn(node, "filenames")) ||
      (node.back_equals_front !== undefined && typeof node.back_equals_front !== "boolean") ||
      (node.counterclockwise !== undefined && typeof node.counterclockwise !== "boolean") ||
      node.frames !== undefined || node.frame_sequence !== undefined || node.frame_count !== undefined) {
    return gap(path, "unsupported-layout");
  }
  const quadrant = (options.direction ?? 0) / 4;
  const step = node.counterclockwise ? (4 - quadrant) % 4 : quadrant;
  const frame = count === 1 ? 0 : (step % divisions) * (count / divisions);
  visit({...node, direction_count: 1, frame_count: count}, path, {renderLayer: "under-tiles", frame});
}

export function special(selection) {
  const {prototype, set, root, visit, exclude} = selection;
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
        if (Object.hasOwn(set, key)) rotated(set[key], root + "." + key, selection);
      }
      for (const key of ["arm_head_animation", "arm_head_top_animation", "arm_link"]) {
        if (Object.hasOwn(set, key)) exclude(root + "." + key, "activity");
      }
      for (const key of ["status_lamp_picture_on", "status_lamp_picture_full", "status_lamp_picture_off"]) {
        if (Object.hasOwn(set, key)) exclude(root + "." + key, "light");
      }
  }
}
