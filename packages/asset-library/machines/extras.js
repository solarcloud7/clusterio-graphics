import {still} from "./frames.js";

// Empty sockets are variation zero. They have no module tier or animation clock.
function firstVariation(sprite) {
  const {variation_count: count = 1} = sprite;
  return Number.isSafeInteger(count) && count > 0 && still({...sprite, variation_count: 1});
}

function emptyPicture(node, path, context, {visit, exclude, record}) {
  if (Array.isArray(node)) {
    for (let i = 1; i < node.length; i++) exclude(path + "[" + i + "]", "variation");
    if (node.length) [node, path] = [node[0], path + "[0]"];
  } else if (record(node) && Object.hasOwn(node, "sheet")) [node, path] = [node.sheet, path + ".sheet"];
  visit(node, path, {...context, pick: firstVariation});
}

export function extras(selection) {
  const {prototype, set, root, visit, gap, exclude, record} = selection;
  if (prototype.type !== "beacon") return;

  function each(list, path, select) {
    if (!Array.isArray(list) || !list.length) return gap(path, "unsupported-visual");
    for (const [index, entry] of list.entries()) select(entry, path + "[" + index + "]");
  }

  function valid(entry, path, flag) {
    if (!record(entry) || (entry[flag] !== undefined && typeof entry[flag] !== "boolean")) {
      gap(path, "unsupported-visual");
      return false;
    }
    return true;
  }

  // Unlike WorkingVisualisation, AnimationElement defaults always_draw to true.
  // Disabling playback while idle still leaves the structural picture visible.
  if (Object.hasOwn(set, "animation_list")) {
    each(set.animation_list, root + ".animation_list", (item, path) => {
      if (!valid(item, path, "always_draw")) return;
      if (item.always_draw === false) return exclude(path, "activity");
      visit(item.animation, path + ".animation", {
        renderLayer: item.render_layer ?? "object", order: item.secondary_draw_order ?? 0,
        tints: {module: item.apply_tint ? set.apply_module_tint : undefined},
      });
    });
  }

  function emptyLayer(layer, path) {
    if (!valid(layer, path, "has_empty_slot")) return;
    if (!layer.has_empty_slot) return exclude(path, "modules");
    emptyPicture(layer.pictures, path + ".pictures", {
      renderLayer: layer.render_layer ?? "object", order: layer.secondary_draw_order ?? 0,
      tints: {module: layer.apply_module_tint},
    }, selection);
  }

  if (!Object.hasOwn(set, "module_visualisations")) return;
  const styles = set.module_visualisations;
  const field = root + ".module_visualisations";
  if (Array.isArray(styles) && styles.filter(s => s?.use_for_empty_slots === true).length > 1) {
    return gap(field, "ambiguous-empty-style");
  }
  each(styles, field, (style, path) => {
    if (!valid(style, path, "use_for_empty_slots")) return;
    if (!style.use_for_empty_slots) return exclude(path, "modules");
    each(style.slots, path + ".slots", (slot, slotPath) => each(slot, slotPath, emptyLayer));
  });
}
