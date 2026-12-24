export function color(value) {
  if (!value) return [1, 1, 1, 1];
  const rgba = Array.isArray(value) ? value : [value.r, value.g, value.b, value.a];
  const unit = rgba.some(v => v > 1) ? 255 : 1;
  // Factorio's defaults: no color and full opacity.
  return [0, 0, 0, unit].map((missing, i) => Math.max(0, Math.min(1, (rgba[i] ?? missing) / unit)));
}

// What a sprite is for. Only one of the three can be true, and Factorio looks at them in this order.
export const layerRole = sprite =>
  sprite.draw_as_shadow ? "shadow" : sprite.draw_as_glow ? "glow" : sprite.draw_as_light ? "light" : "body";

// Whether a sprite needs a way of drawing that a layer can't describe. Only a glow or light may come with another blend.
// How a body or shadow with one looks isn't documented.
export const specialEffect = (sprite, role) => ((sprite.blend_mode ?? "normal") !== "normal" && (role === "body" || role === "shadow")) ||
  sprite.premul_alpha === false || !!sprite.invert_colors || !!sprite.apply_special_effect ||
  (Array.isArray(sprite.flags) && sprite.flags.includes("mask") && !sprite.apply_runtime_tint);

// The rectangle around all layers of a picture, and where its origin is in there.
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

// Where the first cell of a sprite is in its file, and how large each cell is.
export function sheetOf({x, y, position, width, height, size}) {
  // Factorio reads `position` only when both `x` and `y` are 0.
  const [left, top] = x || y || position === undefined ? [x ?? 0, y ?? 0]
    : Array.isArray(position) ? position : [position?.x, position?.y];
  const [w, h] = Array.isArray(size) ? size : [size, size];
  return {x: left, y: top, width: width ?? w, height: height ?? h};
}

// Cells are counted from 0, line by line.
export function sheetCell({x, y, width, height}, index, columns) {
  return {left: x + index % columns * width, top: y + Math.floor(index / columns) * height, width, height};
}

export function composite(output, data, side, left, top, tint) {
  for (let y = Math.max(0, -top); y < Math.min(side, output.height - top); y++) {
    for (let x = Math.max(0, -left); x < Math.min(side, output.width - left); x++) {
      const src = (y * side + x) * 4;
      const dst = ((y + top) * output.width + x + left) * 4;
      const a = data[src + 3] * tint[3] / 255;
      if (!a) continue;
      const b = output.data[dst + 3] / 255 * (1 - a);
      for (let c = 0; c < 3; c++) {
        output.data[dst + c] = Math.round((data[src + c] * tint[c] * a + output.data[dst + c] * b) / (a + b));
      }
      output.data[dst + 3] = Math.round((a + b) * 255);
    }
  }
}

export function artwork(prototype, prefix = "") {
  const layers = prototype[prefix + "icons"];
  const icon = prototype[prefix + "icon"];
  if (!layers && !icon) return undefined;
  return {layers: layers ? Object.values(layers) : [{icon}], size: prototype[prefix + "icon_size"]};
}

// Both the offline exporter and the service interpret the same icon geometry.
// Source descriptors are enough to plan the work, without decoding any pixels.
export function layoutIcon(spec, cap, sources) {
  // The first layer sets both.
  /** @type {any} */
  let size, unit = 1;
  const layers = [];
  for (const [i, layer] of spec.layers.entries()) {
    const source = sources[i];
    // Ordinary mip strips put the largest square at the left edge. Some mods
    // include an additional transparent scanline below a 64 px icon.
    const native = layer.icon_size ?? spec.size ?? source.side;
    if (!Number.isInteger(native) || native < 1 || native > source.side) {
      throw new Error("Invalid source geometry for " + layer.icon);
    }
    const scale = layer.scale ?? 32 / native;
    if (!Number.isFinite(scale) || scale <= 0) throw new Error("Invalid icon scale");
    if (size === undefined) {
      size = Math.min(native, cap);
      unit = size / (native * scale);
    }
    const side = Math.round(native * scale * unit);
    const shift = layer.shift ?? [0, 0];
    const [dx, dy] = Array.isArray(shift) ? shift : [shift.x, shift.y];
    const offset = (size - side) / 2;
    const left = Math.round(offset + dx * unit), top = Math.round(offset + dy * unit);
    const tint = color(layer.tint);
    if (!Number.isInteger(side) || side < 1 || side > 2048 || ![dx, dy, left, top, ...tint].every(Number.isFinite)) {
      throw new Error("Invalid layer transform");
    }
    layers.push({icon: layer.icon, sha256: source.sha256, native, side, left, top, tint});
  }
  return {size, layers};
}
