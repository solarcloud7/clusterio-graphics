// Empty sockets are variation zero. They have no module tier or animation clock.
function emptyPicture(node, path, context, selection) {
  const {visit, gap, record} = selection;
  if (Array.isArray(node)) {
    if (!node.length) return gap(path, "empty-layers");
    return visit(node[0], path + "[0]", context);
  }
  if (!record(node)) return gap(path, "unsupported-layer");
  if (Object.hasOwn(node, "sheet")) return emptyPicture(node.sheet, path + ".sheet", context, selection);
  if (Object.hasOwn(node, "layers")) {
    if (!Array.isArray(node.layers) || !node.layers.length) return gap(path, "empty-layers");
    for (const [i, child] of node.layers.entries()) {
      emptyPicture(child, path + ".layers[" + i + "]", context, selection);
    }
    return;
  }
  const {variation_count: count = 1} = node;
  if (!Number.isSafeInteger(count) || count <= 0) return gap(path, "unsupported-layout");
  visit({...node, variation_count: 1}, path, context);
}

export function extras(selection) {
  const {prototype, set, root, visit, gap, exclude, hasArt, record} = selection;
  if (prototype.type !== "beacon") return;

  function each(list, path, select) {
    if (!Array.isArray(list) || !list.length) return gap(path, "unsupported-visual");
    for (const [index, entry] of list.entries()) select(entry, path + "[" + index + "]");
  }

  function valid(entry, path, field, flag) {
    if (!record(entry) || (entry[flag] !== undefined && typeof entry[flag] !== "boolean")) {
      gap(path, "unsupported-visual");
      return false;
    }
    for (const [key, value] of Object.entries(entry)) {
      if (key !== field && hasArt(value)) gap(path + "." + key, "unsupported-artwork");
    }
    return true;
  }

  // Unlike WorkingVisualisation, AnimationElement defaults always_draw to true.
  // Disabling playback while idle still leaves the structural picture visible.
  if (Object.hasOwn(set, "animation_list")) {
    each(set.animation_list, root + ".animation_list", (item, path) => {
      if (!valid(item, path, "animation", "always_draw")) return;
      if (item.always_draw === false) return exclude(path, "activity");
      visit(item.animation, path + ".animation", {
        renderLayer: item.render_layer ?? "object", order: item.secondary_draw_order ?? 0,
        applyTint: item.apply_tint ? set.apply_module_tint : undefined,
      });
    });
  }

  function emptyLayer(layer, path) {
    if (!valid(layer, path, "pictures", "has_empty_slot")) return;
    if (!layer.has_empty_slot) return exclude(path, "modules");
    emptyPicture(layer.pictures, path + ".pictures", {
      frame: 0, renderLayer: layer.render_layer ?? "object", order: layer.secondary_draw_order ?? 0,
    }, selection);
  }

  if (!Object.hasOwn(set, "module_visualisations")) return;
  const styles = set.module_visualisations;
  const field = root + ".module_visualisations";
  if (Array.isArray(styles) && styles.filter(s => s?.use_for_empty_slots === true).length > 1) {
    return gap(field, "ambiguous-empty-style");
  }
  each(styles, field, (style, path) => {
    if (!valid(style, path, "slots", "use_for_empty_slots")) return;
    if (!style.use_for_empty_slots) return exclude(path, "modules");
    each(style.slots, path + ".slots", (slot, slotPath) => each(slot, slotPath, emptyLayer));
  });
}
