import {hash} from "node:crypto";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buffer} from "node:stream/consumers";
import {PNG} from "pngjs";
import {ZipFile} from "yazl";
import {openCatalog, limits} from "../../packages/asset-library/reader/catalog.js";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const scope = {packId: 42, revision: "a1"};
const ref = name => "__sample__/" + name + ".png";

// Colored quadrants, a translucent corner and a transparent hole reveal transforms.
function tile(size, seed, width = size) {
  const png = new PNG({width, height: size});
  png.data.fill(255);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const right = x >= size / 2, bottom = y >= size / 2;
      const alpha = x === 3 && y === 3 ? 0 : right && bottom ? 160 : 255;
      png.data.set([seed, right ? 200 : 20, bottom ? 220 : 30, alpha], (y * width + x) * 4);
    }
  }
  return png;
}

// Larger artwork is opt-in because the vendored v1 fixture must stay byte for byte identical.
// Every channel has distinct low bits, which image decoders discard in different ways.
export function deepTile(size) {
  const pixels = new Uint16Array(size * size * 4);
  for (let i = 0; i < size * size; i++) pixels.set([113 * i + 197, 911 * i + 433, 231 * i + 32767, 65535], i * 4);
  return PNG.sync.write({width: size, height: size, data: Buffer.from(pixels.buffer)}, {bitDepth: 16});
}

export async function fixtureSources(directory, seed = 40, {large = false} = {}) {
  const zip = new ZipFile();
  const bytes = buffer(zip.outputStream);
  function add(name, size, color, stripWidth) {
    zip.addBuffer(PNG.sync.write(tile(size, color, stripWidth)), "sample_1.0.0/" + name + ".png");
    return {icon: ref(name)};
  }
  zip.addBuffer(Buffer.from(JSON.stringify({name: "sample", version: "1.0.0"})), "sample_1.0.0/info.json");
  const plate = add("plate", 64, seed);
  const quality = add("badge", 32, 70);
  const prototypes = {
    item: {"iron-plate": plate, "plate-alias": plate, shared: add("small", 56, 50)},
    fluid: {shared: add("fluid", 64, 60)},
    "virtual-signal": {shared: add("virtual", 64, 80)},
    recipe: {layered: {icons: [plate, {...quality, scale: 0.5, shift: [8, -8]}]}},
    "spider-vehicle": {spidertron: add("strip", 64, 90, 120)},
    quality: {legendary: quality},
    technology: {"mining-productivity": add("tech", 128, 100)},
    achievement: {"first-step": add("award", 128, 110)},
    planet: {nauvis: {...plate, starmap_icon: add("map", 128, 120).icon}},
    "space-location": {orbit: add("orbit", 64, 130)},
  };
  if (large) {
    const lab = add("lab", 256, 140);
    prototypes.item["large-plate"] = add("large-plate", 256, 150);
    prototypes.technology.automation = lab;
    prototypes.technology.badged = {icons: [lab, {...quality, scale: 0.5, shift: [8, -8]}]};
    prototypes.planet.vulcanus = {...plate, starmap_icon: add("starmap", 512, 160).icon};
    for (const size of [64, 256]) {
      zip.addBuffer(deepTile(size), "sample_1.0.0/deep-" + size + ".png");
      prototypes.item["deep-" + size] = {icon: ref("deep-" + size)};
    }
    const tint = [0.47, 0.7, 0.98, 0.3], large = prototypes.item["large-plate"];
    prototypes.fluid.tinted = {icons: [{...plate, tint}]};
    prototypes.item.barrel = {icons: [large, {...plate, tint, scale: 0.4}, {...quality, tint: {r: 40, g: 200, b: 90, a: 128}}]};
    // The overlay exceeds the compositor's size limit until the icon is capped.
    prototypes.item.overscaled = {icons: [large, {...large, scale: 2}]};
  }
  zip.end();
  const path = join(directory, "sample_1.0.0.zip");
  await writeFile(path, await bytes);
  const categories = Object.fromEntries(Object.keys(limits).map(key => [key, {[key]: 0}]));
  categories.entity = {"spider-vehicle": 0};
  categories["space-location"].planet = 1;
  return {path, prototypes, categories};
}

export async function buildFixture(directory, {packId = scope.packId, revision = scope.revision,
  width = 128, maxHeight = 256, seed = 40} = {}) {
  const {path, prototypes, categories} = await fixtureSources(directory, seed);
  return AssetLibrary.build({directory, packId, revision, prototypes, defines: {prototypes: categories},
    roots: {sample: path}, width, maxHeight});
}

// Synthetic provenance is deliberately confined to generated controller tests.
export async function buildTestPublication(directory, spec, options = {}) {
  const {game, mods, settingsSha256, packId, revision} = spec;
  const index = await buildFixture(directory, {...options, packId, revision});
  const inputs = {game, mods, executableSha256: "a".repeat(64), runtimeApiSha256: "b".repeat(64),
    scriptsSha256: "c".repeat(64), settingsSha256};
  const names = [{name: "core", version: game}, ...mods];
  index.sourceVersions = Object.fromEntries(names.map(({name, ...pin}) => [name, pin]));
  index.definitionIdentity = {...inputs, inputKey: hash("sha256", JSON.stringify(inputs)), build: 1,
    prototypeChecksum: "123", dumpSha256: "d".repeat(64),
    checksums: Object.fromEntries(names.map(({name}) => [name, "123"]))};
  await writeFile(join(directory, "catalog.json"), JSON.stringify(index));
  return index;
}

// The returned reader owns all decoded pixels.
export async function openChatRelayFixture(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "graphics-relay-"));
  try {
    const index = await buildFixture(directory, options);
    return await openCatalog(directory, index);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

export async function serializeFixture() {
  const reader = await openChatRelayFixture();
  const icons = [];
  for (const category of Object.keys(limits)) {
    for (const {type, name} of reader.listIcons(category)) {
      const {width, height, png} = reader.getIcon(type, name);
      icons.push({category, type, name, width, height, png: png.toString("base64")});
    }
  }
  return JSON.stringify({schema: 1, ...scope, fingerprint: reader.fingerprint, icons}, null, 2) + "\n";
}

if (import.meta.main) {
  await writeFile(new URL("./chat-relay-v1.json", import.meta.url), await serializeFixture());
}
