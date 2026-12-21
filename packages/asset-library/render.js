import {PNG} from "pngjs";

// The rest of the library works with optional dependencies omitted.
const {default: sharp} = await import("sharp").catch(cause => {
  throw new Error("Building an icon catalog requires Sharp. Install optional dependencies on the build host.", {cause});
});

function color(value) {
  if (!value) return [1, 1, 1, 1];
  const rgba = Array.isArray(value) ? value : [value.r, value.g, value.b, value.a];
  const unit = rgba.some(v => v > 1) ? 255 : 1;
  return [0, 1, 2, 3].map(i => Math.max(0, Math.min(1, (rgba[i] ?? unit) / unit)));
}

function composite(output, data, side, left, top, tint) {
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

export async function render(spec, cap, readTexture) {
  if (!spec?.layers.length || spec.layers.length > 256) throw new Error("Invalid layer count");
  let output, unit;
  for (const layer of spec.layers) {
    const bytes = await readTexture(layer.icon);
    if (!bytes) return undefined;
    const source = sharp(bytes, {limitInputPixels: 16_777_216});
    const {width, height, format} = await source.metadata();
    // Ordinary mip strips put the largest square at the left edge.
    // Some mods add a transparent scanline below a 64 px icon.
    const native = layer.icon_size ?? spec.size ?? Math.min(width, height);
    if (format !== "png" || !Number.isInteger(native) || native < 1 || native > Math.min(width, height)) {
      throw new Error("Invalid source geometry for " + layer.icon);
    }
    const scale = layer.scale ?? 32 / native;
    if (!Number.isFinite(scale) || scale <= 0) throw new Error("Invalid icon scale");
    if (!output) {
      const size = Math.min(native, cap);
      output = new PNG({width: size, height: size, fill: true});
      unit = size / (native * scale);
    }
    const side = Math.round(native * scale * unit);
    const shift = layer.shift ?? [0, 0];
    const [dx, dy] = Array.isArray(shift) ? shift : [shift.x, shift.y];
    if (!Number.isInteger(side) || side < 1 || side > 2048 || !Number.isFinite(dx) || !Number.isFinite(dy)) {
      throw new Error("Invalid layer transform");
    }
    const offset = (output.width - side) / 2;
    const data = await source.extract({left: 0, top: 0, width: native, height: native})
      .resize(side, side).toColourspace("srgb").ensureAlpha().raw().toBuffer();
    composite(output, data, side, Math.round(offset + dx * unit), Math.round(offset + dy * unit), color(layer.tint));
  }
  return output;
}
