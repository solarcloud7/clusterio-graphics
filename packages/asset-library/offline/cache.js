import {randomUUID} from "node:crypto";
import {link, lstat, mkdir, readFile, rename, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {PNG} from "pngjs";
import {digest, validSheetHeader} from "../reader/catalog.js";
import {texturePath} from "./sources.js";

// Use a temporary sibling so replacing damaged content never writes through a
// hard link into a previous publication. A cross-volume output gets a copy.
export async function publish(directory, filename, bytes, source) {
  const temp = join(directory, randomUUID() + ".tmp");
  try {
    if (source) {
      try { await link(source, temp); }
      catch (error) {
        if (!["EXDEV", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EMLINK", "EPERM"].includes(error.code)) throw error;
        await writeFile(temp, bytes, {flag: "wx"});
      }
    } else {
      await writeFile(temp, bytes, {flag: "wx"});
    }
    await rename(temp, join(directory, filename));
  } finally {
    await rm(temp, {force: true});
  }
}

async function boundedRead(path, limit) {
  try {
    const info = await lstat(path);
    if (info.isFile() && info.size <= limit) return await readFile(path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function verifiedPng(path, sha256, size) {
  const png = await boundedRead(path, 128 * 1024);
  if (png && validSheetHeader(png) && png.readUInt32BE(16) === size && png.readUInt32BE(20) === size
    && digest(png) === sha256) return png;
}

// The build host has verified the pack against installed roots and ZIPs.
// Record those exact versions separately from the reusable pixel inputs.
function versions(game, mods) {
  const pins = Object.create(null);
  const exact = value => typeof value === "string" && /^\d+\.\d+\.\d+$/.test(value);
  if (!exact(game) || !Array.isArray(mods)) throw new Error("Exact game and mod versions required");
  pins.core = {version: game};
  for (const {name, version, sha1, enabled} of mods) {
    if (typeof name !== "string" || !name || Object.hasOwn(pins, name) || !exact(version)
      || (name === "base" && version !== game) || enabled === false
      || (sha1 !== undefined && (typeof sha1 !== "string" || !/^[0-9a-f]{40}$/.test(sha1)))) {
      throw new Error("Invalid source pin");
    }
    pins[name] = sha1 ? {version, sha1} : {version};
  }
  return Object.fromEntries(Object.keys(pins).sort().map(name => [name, pins[name]]));
}

export async function openCache({directory, cacheDirectory, game, mods}) {
  const sourceVersions = versions(game, mods);
  const recipes = join(cacheDirectory, "recipes"), objects = join(cacheDirectory, "objects");
  await Promise.all([mkdir(recipes, {recursive: true}), mkdir(objects, {recursive: true})]);
  const stats = {rendered: 0, reused: 0, unique: 0, created: 0};
  const published = new Map();

  // An index record binds one rendering recipe to one PNG. Verify both the
  // record and the actual encoded bytes before trusting a cache hit.
  async function find(key, size) {
    const record = await boundedRead(join(recipes, key), 128);
    if (record?.length !== 128) return;
    const sha256 = record.toString("utf8", 0, 64);
    if (!/^[0-9a-f]{64}$/.test(sha256) || record.toString("utf8", 64) !== digest(key + sha256)) return;
    const png = await verifiedPng(join(objects, sha256 + ".png"), sha256, size);
    if (png) return {sha256, png};
  }

  async function materialize(plan, render) {
    const {key, size} = plan;
    let result = await find(key, size);
    if (result) {
      stats.reused++;
    } else {
      const image = await render(plan);
      stats.rendered++;
      // Ignore invisible RGB as in pixelDigestV1. Do this only on the private
      // composited tile, leaving original sprite frames byte-for-byte intact.
      for (let i = 0; i < image.data.length; i += 4) {
        if (image.data[i + 3] === 0) image.data.fill(0, i, i + 3);
      }
      const png = PNG.sync.write(image), sha256 = digest(png);
      const filename = sha256 + ".png";
      if (!await verifiedPng(join(objects, filename), sha256, size)) {
        await publish(objects, filename, png);
        stats.created++;
      }
      await publish(recipes, key, sha256 + digest(key + sha256));
      result = {sha256, png};
    }
    const {sha256, png} = result;
    if (!published.has(sha256)) {
      const file = sha256 + ".png";
      if (!await verifiedPng(join(directory, file), sha256, size)) {
        await publish(directory, file, png, join(objects, file));
      }
      const sheet = {sha256, bytes: png.length, width: size, height: size};
      published.set(sha256, {sheet, pos: {sheet: published.size, x: 0, y: 0, size}});
      stats.unique++;
    }
    return published.get(sha256);
  }

  function checkSources(spec) {
    for (const {icon} of spec.layers) {
      const [name] = texturePath(icon);
      if (!Object.hasOwn(sourceVersions, name)) throw new Error("Unpinned texture source " + name);
    }
  }

  return {sourceVersions, stats, checkSources, materialize};
}
