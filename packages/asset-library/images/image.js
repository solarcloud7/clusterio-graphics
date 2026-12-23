import {crc32} from "node:zlib";
import {PNG} from "pngjs";
import {maxPixels} from "./core.js";

// Take ownership of a fresh crop, without retaining its reader or sheet.
export function fromPixels({width, height, data}, source) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
    || width < 1 || height < 1 || width * height > maxPixels
    || !Buffer.isBuffer(data) || data.length !== width * height * 4) {
    throw new RangeError("Invalid RGBA dimensions");
  }
  return Object.freeze({
    width, height, source,
    async toPNG() { return PNG.sync.write({width, height, data}); },
    async toRGBA() { return Buffer.from(data); },
  });
}

const signature = Buffer.from("89504e470d0a1a0a", "hex");
const texturePixels = 8192 * 8192;

// Original game strips can be larger than an entire icon sheet. Check the
// container and chunk CRCs without inflating a 128 MiB rail texture for a PNG copy.
export function textureSize(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 33 || !bytes.subarray(0, 8).equals(signature)
    || bytes.readUInt32BE(8) !== 13 || bytes.toString("latin1", 12, 16) !== "IHDR") {
    throw new Error("Invalid texture header");
  }
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || width > 16384 || height > 16384 || width * height > texturePixels) {
    throw new RangeError("Invalid texture size");
  }
  let hasData = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) throw new Error("Truncated PNG chunk");
    const type = bytes.toString("latin1", offset + 4, offset + 8);
    if (type === "IHDR" && offset !== 8) throw new Error("Duplicate PNG header");
    if (crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) throw new Error("Invalid PNG CRC");
    if (type === "IDAT" && length) hasData = true;
    if (type === "IEND") {
      if (hasData && !length && end + 4 === bytes.length) return {width, height};
      break;
    }
    offset = end + 4;
  }
  throw new Error("Incomplete PNG texture");
}

// The resolver supplies a fresh, private Buffer. Decoding on demand also gives
// each RGBA caller its own writable pixels without retaining a second full image.
export function fromPNG(bytes, source = "original") {
  const {width, height} = textureSize(bytes);
  return Object.freeze({
    width, height, source,
    async toPNG() { return Buffer.from(bytes); },
    async toRGBA() { return PNG.sync.read(bytes).data; },
  });
}
