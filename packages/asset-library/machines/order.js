// Factorio's RenderLayer, from back to front.
export const renderLayers = Object.freeze(["zero", "background-transitions", "under-tiles", "decals", "above-tiles",
  "ground-layer-1", "ground-layer-2", "ground-layer-3", "ground-layer-4", "ground-layer-5",
  "lower-radius-visualization", "radius-visualization", "transport-belt-integration", "resource", "building-smoke",
  "rail-stone-path-lower", "rail-stone-path", "rail-tie", "decorative", "ground-patch", "ground-patch-higher",
  "ground-patch-higher2", "rail-chain-signal-metal", "rail-screw", "rail-metal", "remnants", "floor",
  "transport-belt", "transport-belt-endings", "floor-mechanics-under-corpse", "corpse", "floor-mechanics", "item",
  "transport-belt-reader", "lower-object", "transport-belt-circuit-connector", "lower-object-above-shadow",
  "lower-object-overlay", "object-under", "object", "cargo-hatch", "higher-object-under", "higher-object-above",
  "train-stop-top", "item-in-inserter-hand", "above-inserters", "wires", "under-elevated",
  "elevated-rail-stone-path-lower", "elevated-rail-stone-path", "elevated-rail-tie", "elevated-rail-screw",
  "elevated-rail-metal", "elevated-rail-above-metal", "elevated-lower-object", "elevated-object",
  "elevated-higher-object", "fluid-visualization", "wires-above", "entity-info-icon", "entity-info-icon-above",
  "explosion", "projectile", "smoke", "air-object", "air-entity-info-icon", "light-effect", "selection-box",
  "higher-selection-box", "collision-selection-box", "arrow", "cursor"]);

const places = new Map(renderLayers.map((name, i) => [name, i]));

function place({renderLayer}) {
  const found = places.get(renderLayer);
  if (found === undefined) throw new TypeError("Unknown render layer: " + renderLayer);
  return found;
}

// Which of two parts of a map is further in front. `x` and `y` are the position of the entity that the part belongs to.
// Factorio documents only that `secondary_draw_order` counts for one layer in one position. Pictures of the game with
// pipes beside machines show the rest: the south is in front, then the east, whatever was built first. That the x comes
// before `secondary_draw_order` was seen in a single place. Belts, rails and trains weren't compared.
export const drawingOrder = (a, b) =>
  place(a.layer) - place(b.layer) ||
  a.y + (a.layer.depth ?? 0) - b.y - (b.layer.depth ?? 0) ||
  a.x - b.x ||
  (a.layer.secondaryDrawOrder ?? 0) - (b.layer.secondaryDrawOrder ?? 0);

// The parts of one entity. Equal ones keep the order of the prototype.
export const entityOrder = layers => layers.toSorted((a, b) => drawingOrder({layer: a, x: 0, y: 0}, {layer: b, x: 0, y: 0}));
