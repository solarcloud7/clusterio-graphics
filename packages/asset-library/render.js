import {digest, validSheetHeader} from "./catalog.js";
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

// The cache key describes exactly the bytes and geometry used by the compositor.
// Change this identifier if layer interpretation, filtering or alpha handling changes.
const rendererVersion = ["factorio-icon-v1", sharp.versions.sharp, sharp.versions.vips];
const signature = Buffer.from("89504e470d0a1a0a", "hex");

export function createRenderer(readTexture) {
  // Keep identities for this build, retaining only a bounded window of compressed
  // source bytes. A large layered icon must not hold 256 full source files in RAM.
  const files = new Map(), recent = new Map();
  let retained = 0;
  async function identify(ref) {
    if (files.has(ref)) return files.get(ref);
    const bytes = await readTexture(ref);
    if (!bytes) return undefined;
    if (!validSheetHeader(bytes) || !bytes.subarray(0, 8).equals(signature)) {
      throw new Error("Invalid source geometry for " + ref);
    }
    const identity = {sha256: digest(bytes), side: Math.min(bytes.readUInt32BE(16), bytes.readUInt32BE(20))};
    files.set(ref, identity);
    recent.set(ref, bytes);
    retained += bytes.length;
    while (retained > 32 * 1024 ** 2) {
      const oldest = recent.keys().next().value;
      retained -= recent.get(oldest).length;
      recent.delete(oldest);
    }
    return identity;
  }

  async function plan(spec, cap) {
    if (!spec?.layers.length || spec.layers.length > 256) throw new Error("Invalid layer count");
    let size, unit;
    const layers = [];
    for (const layer of spec.layers) {
      const source = await identify(layer.icon);
      if (!source) return undefined;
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
    // Aliases and unrelated pack edits are immaterial once every layer has
    // resolved to verified source bytes and a concrete transform.
    const inputs = layers.map(({icon, ...transform}) => transform);
    const key = digest(JSON.stringify([rendererVersion, size, inputs]));
    return {key, size, layers};
  }

  async function render({size, layers}) {
    const output = new PNG({width: size, height: size, fill: true});
    for (const {icon, sha256, native, side, left, top, tint} of layers) {
      let bytes = recent.get(icon);
      if (!bytes) {
        bytes = await readTexture(icon);
        if (!bytes || digest(bytes) !== sha256) throw new Error("Source changed during render");
      }
      const data = await sharp(bytes, {limitInputPixels: 16_777_216})
        .extract({left: 0, top: 0, width: native, height: native})
        .resize(side, side).toColourspace("srgb").ensureAlpha().raw().toBuffer();
      composite(output, data, side, left, top, tint);
    }
    return output;
  }
  return {plan, render};
}
