import {composite, layoutIcon} from "../images/layers.js";
import {digest, validSheetHeader} from "../reader/catalog.js";
import {PNG} from "pngjs";

// The rest of the library works with optional dependencies omitted.
const {default: sharp} = await import("sharp").catch(cause => {
  throw new Error("Building an icon catalog requires Sharp. Install optional dependencies on the build host.", {cause});
});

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
    const sources = [];
    for (const layer of spec.layers) {
      const source = await identify(layer.icon);
      if (!source) return undefined;
      sources.push(source);
    }
    const {size, layers} = layoutIcon(spec, cap, sources);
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
