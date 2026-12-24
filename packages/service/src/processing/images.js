import {channel} from "node:diagnostics_channel";
import {lstat, open, readFile} from "node:fs/promises";
import {join} from "node:path";
import sharp from "sharp";
import {pixelDigestV1} from "@solarcloud7/clusterio-asset-library";
import {composite, textureSize} from "@solarcloud7/clusterio-asset-library/offline";
import {once} from "../concurrency.js";
import {count} from "../work.js";
import {Refusal, accept} from "../refusal.js";
import {atomic, check, digest, identity, isDigest, maxTexture, readRecord, stamp, writeRecord} from "../storage/store.js";

const decodeEvents = channel("factorio-asset-library.decode");
// Advance an operation whenever its pixel arithmetic changes.
const algorithm = kind => [["crops", "tints"].includes(kind) ? "factorio-asset-v1" : "factorio-asset-v2",
  sharp.versions.sharp, sharp.versions.vips];
const white = [1, 1, 1, 1];
const raw = ({width, height}) => ({raw: {width, height, channels: 4}});
const canvas = (width, height) => ({width, height, data: Buffer.alloc(width * height * 4)});

// Read the chunks ahead of the pixels. Sharp and a client's PNG decoder agree on ordinary
// 8-bit files. They convert 16-bit channels and embedded color profiles differently.
function inspectPNG(bytes) {
  const deep = bytes[24] === 16;
  for (let at = 8; !deep && at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    const type = bytes.toString("latin1", at + 4, at + 8);
    if (type === "iCCP") break;
    if (type === "IDAT") return {deep, plain: true};
  }
  return {deep, plain: false};
}

const entries = new WeakMap();
export function original(entry, path) {
  const result = {...entry.png, sha256: entry.sha256, size: entry.size, original: path};
  entries.set(result, entry);
  return result;
}

// The operation index is disposable. It is deliberately separate from the
// permanent originals. Never use pack IDs, paths or application names as keys.
export function processor(store, {pixelCacheBytes = 64 * 1024 ** 2} = {}) {
  check(Number.isSafeInteger(pixelCacheBytes) && pixelCacheBytes >= 0, "Invalid decoded image cache limit");
  const pending = new Map(), decoded = new Map(), verified = new Map(), formats = new Map();
  // The layer and color behind each tinted image, for blending at full precision.
  const untinted = new WeakMap();
  let retained = 0;
  const stats = {decodes: 0, crops: 0, resizes: 0, tints: 0, composites: 0, encodes: 0,
    hits: 0, joined: 0, repairs: 0, preparedReads: 0, visualDigests: 0};
  const prepared = sha => join(store.root, "prepared", sha.slice(0, 2), sha + ".png");
  const operation = key => join(store.root, "operations", key.slice(0, 2), key + ".json");

  function shared(key, work) {
    if (pending.has(key)) stats.joined++;
    return once(pending, key, work);
  }

  async function readPrepared(sha) {
    accept(isDigest(sha), "Invalid image identity");
    const file = prepared(sha);
    const info = await lstat(file).catch(error => {
      if (error.code === "ENOENT") throw new Refusal("Unknown prepared image", 404);
      throw error;
    });
    check(info.isFile() && info.size <= maxTexture, "Invalid prepared file");
    const bytes = await readFile(file);
    check(digest(bytes) === sha, "Damaged prepared file");
    stats.preparedReads++;
    return bytes;
  }

  function remember(sha, image) {
    if (decoded.has(sha) || image.data.length > pixelCacheBytes) return image;
    while (retained + image.data.length > pixelCacheBytes) {
      const first = decoded.keys().next().value;
      retained -= decoded.get(first).data.length;
      decoded.delete(first);
    }
    retained += image.data.length;
    decoded.set(sha, image);
    return image;
  }

  // Hold a sheet only for the workers currently sampling it. Even a sheet
  // larger than the decoded cache can supply many frames in one pass. A
  // fully cached group never requests pixels and therefore holds no buffer.
  const sheets = new Map();
  async function withSheet(sha, work) {
    const sheet = sheets.get(sha) ?? {users: 0};
    sheets.set(sha, sheet);
    sheet.users++;
    try { return await work(); }
    finally { if (--sheet.users === 0) sheets.delete(sha); }
  }

  function pixels(image) {
    const sheet = image.original && sheets.get(image.sha256);
    if (sheet) return sheet.pixels ??= decode(image);
    return decode(image);
  }

  async function inspect(image) {
    const {sha256} = image;
    if (!formats.has(sha256)) {
      const file = await open(await store.locate(entries.get(image) ?? image));
      try {
        const {buffer, bytesRead} = await file.read(Buffer.alloc(65536), 0, 65536, 0);
        if (formats.size >= 8192) formats.delete(formats.keys().next().value);
        formats.set(sha256, inspectPNG(buffer.subarray(0, bytesRead)));
      } finally { await file.close(); }
    }
    return formats.get(sha256);
  }

  function observe({sha256, original}) {
    stats.decodes++;
    count("decodes");
    if (decodeEvents.hasSubscribers) decodeEvents.publish({sha256, original: !!original});
  }

  async function decode(image) {
    const {sha256, width, height} = image;
    const cached = decoded.get(sha256);
    if (cached) {
      // Keep frequently sampled sheets and layers ahead of one-use frames.
      decoded.delete(sha256);
      decoded.set(sha256, cached);
      return cached;
    }
    return shared("decode/" + sha256, async () => {
      const bytes = image.original ? await store.read(entries.get(image) ?? image) : await readPrepared(sha256);
      observe(image);
      const data = await sharp(bytes, {limitInputPixels: 8192 ** 2})
        .toColourspace("srgb").ensureAlpha().raw().toBuffer();
      check(data.length === width * height * 4, "Invalid decoded dimensions");
      return remember(sha256, {width, height, data});
    });
  }

  async function marks(key, image) {
    const [index, png] = await Promise.all([operation(key), prepared(image.sha256)]
      .map(file => lstat(file, {bigint: true})));
    check(index.isFile() && png.isFile(), "Invalid prepared cache entry");
    return stamp(index) + "/" + stamp(png);
  }

  async function cache(key, image) {
    if (verified.size >= 8192) verified.delete(verified.keys().next().value);
    verified.set(key, {image: Object.freeze(image), marks: await marks(key, image)});
    return image;
  }

  async function apply(kind, inputs, render, keepPixels = true) {
    const key = identity([algorithm(kind), kind, inputs]);
    return shared(key, async () => {
      const index = operation(key);
      try {
        const known = verified.get(key);
        if (known && known.marks === await marks(key, known.image)) {
          stats.hits++;
          return known.image;
        }
        const previous = await readRecord(index);
        if (previous) {
          const {image} = previous;
          check(previous.key === key && isDigest(image.sha256) && !image.original, "Unexpected prepared image");
          const bytes = await readPrepared(image.sha256);
          const {width, height} = textureSize(bytes);
          check(width === image.width && height === image.height && bytes.length === image.size, "Wrong prepared image");
          stats.hits++;
          return cache(key, image);
        }
      } catch (error) {
        if (error.code && error.code !== "ENOENT") throw error;
        stats.repairs++;
      }
      stats[kind]++;
      count("transforms");
      const result = await render();
      const {width, height, data} = result;
      const bytes = await sharp(data, raw(result)).png().toBuffer();
      stats.encodes++;
      check(bytes.length <= maxTexture, "Prepared PNG too large");
      const sha256 = digest(bytes);
      const image = {width, height, size: bytes.length, sha256};
      await shared("write/" + sha256, async () => {
        // Distinct operations may yield identical output bytes.
        try { await readPrepared(sha256); }
        catch (error) {
          if (error.code && error.code !== "ENOENT") throw error;
          await atomic(prepared(sha256), bytes);
        }
      });
      await writeRecord(index, {key, image});
      if (keepPixels) remember(sha256, result);
      return cache(key, image);
    });
  }

  async function prepare({entry, path, region, side, tint}) {
    const source = original(entry, path);
    const {left, top, width, height} = region;
    const needsTint = tint.some(c => c !== 1);
    let frame = source;
    if (side && (width !== side || height !== side)) {
      frame = await apply("resizes", [source.sha256, left, top, width, height, side], async () => {
        // Resize 16-bit channels before converting them. Sharp only does so from the encoded file.
        let input;
        if ((await inspect(source)).deep) {
          input = sharp(await store.read(entry), {limitInputPixels: 8192 ** 2});
          observe(source);
        } else {
          const image = await pixels(source);
          input = sharp(image.data, raw(image));
        }
        const data = await input.extract({left, top, width, height}).resize(side, side)
          .toColourspace("srgb").ensureAlpha().raw().toBuffer();
        return {width: side, height: side, data};
      });
    } else if (left || top || width !== source.width || height !== source.height) {
      // A finished sprite group is served from its encoded PNGs. Keeping
      // every raw crop would evict the sheets needed for the next batch.
      // Icon layout and tint operations still benefit from the raw crop.
      const keepFrame = side !== undefined || needsTint || !sheets.has(source.sha256);
      frame = await apply("crops", [source.sha256, left, top, width, height], async () => {
        const {data} = await pixels(source);
        const output = canvas(width, height);
        for (let y = 0; y < height; y++) {
          const start = ((y + top) * source.width + left) * 4;
          data.copy(output.data, y * width * 4, start, start + width * 4);
        }
        return output;
      }, keepFrame);
    }
    if (!needsTint) return frame;
    if (side === undefined) return apply("tints", [frame.sha256, tint], async () => {
      // A sprite keeps the color of transparent pixels, which additive blending can use.
      const image = await pixels(frame);
      const data = Buffer.from(image.data);
      for (let i = 0; i < data.length; i++) data[i] = Math.round(data[i] * tint[i % 4]);
      return {width: image.width, height: image.height, data};
    });
    // An icon's alpha takes part in the rounding. A lone tinted layer is then already the finished icon.
    const tinted = await apply("tints", [frame.sha256, tint, "composite"], async () => {
      const {width, height, data} = await pixels(frame);
      const output = canvas(width, height);
      composite(output, data, width, 0, 0, tint);
      return output;
    });
    untinted.set(tinted, {image: frame, tint});
    return tinted;
  }

  async function flatten(size, layers) {
    const [first] = layers;
    if (layers.length === 1 && first.image.width === size && !first.left && !first.top
      && (!first.image.original || (await inspect(first.image)).plain)) return first.image;
    const inputs = layers.map(({image, left, top}) => ({image, tint: white, ...untinted.get(image), left, top}));
    return apply("composites", [size, inputs.map(({image, left, top, tint}) => [image.sha256, left, top, tint])], async () => {
      const output = canvas(size, size);
      for (const {image, left, top, tint} of inputs) {
        const {data} = await pixels(image);
        composite(output, data, image.width, left, top, tint);
      }
      return output;
    });
  }

  async function visualDigest(image) {
    const key = identity(["visible-rgba-v1", image.sha256]);
    return shared(key, async () => {
      const index = operation(key);
      const saved = await readRecord(index).catch(() => undefined);
      if (saved?.key === key && isDigest(saved.digest)) return saved.digest;
      stats.visualDigests++;
      const digest = pixelDigestV1(await pixels(image));
      await writeRecord(index, {key, digest});
      return digest;
    });
  }

  return {withSheet, prepare, flatten, readPrepared, visualDigest, stats};
}
