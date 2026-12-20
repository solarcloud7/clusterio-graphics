import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buffer} from "node:stream/consumers";
import {PNG} from "pngjs";
import {ZipFile} from "yazl";
import {openCatalog, limits} from "@solarcloud7/graphics-catalog";
import {buildCatalog, openSources} from "@solarcloud7/graphics-exporter";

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

export async function buildFixture(directory, {packId = scope.packId, revision = scope.revision,
  width = 128, maxHeight = 256, seed = 40} = {}) {
  const zip = new ZipFile();
  const bytes = buffer(zip.outputStream);
  function add(name, size, color, stripWidth) {
    zip.addBuffer(PNG.sync.write(tile(size, color, stripWidth)), "sample_1.0.0/" + name + ".png");
    return {icon: ref(name)};
  }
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
  zip.end();
  const path = join(directory, "sample_1.0.0.zip");
  await writeFile(path, await bytes);
  const sources = openSources({sample: path});
  const categories = Object.fromEntries(Object.keys(limits).map(key => [key, {[key]: 0}]));
  categories.entity = {"spider-vehicle": 0};
  categories["space-location"].planet = 1;
  try {
    return await buildCatalog({directory, packId, revision, prototypes, defines: {prototypes: categories},
      readTexture: sources.readTexture, width, maxHeight});
  } finally {
    await sources.close();
  }
}

// Safe to import from another checkout. The returned reader owns all decoded pixels.
export async function openChatRelayFixture(options = {}) {
  const directory = await mkdtemp(join(tmpdir(), "graphics-relay-"));
  try {
    const index = await buildFixture(directory, options);
    return await openCatalog(directory, index);
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

function legacy() {
  const sheet = new PNG({width: 96, height: 32});
  const metadata = {}, locale = {};
  for (const [type, name, seed, x] of [
    ["item", "iron-plate", 40, 0], ["quality", "legendary", 70, 32], ["planet", "nauvis", 120, 64],
  ]) {
    PNG.bitblt(tile(32, seed), sheet, 0, 0, 32, 32, x, 0);
    const category = type === "planet" ? "space-location" : type;
    metadata[category] = [{type, name, icon: {size: 32, x, y: 0}}];
    locale[category + "-name." + name] = "Sample " + name;
  }
  return {metadata, locale, png: PNG.sync.write(sheet).toString("base64")};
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
  return JSON.stringify({schema: 1, ...scope, fingerprint: reader.fingerprint, icons, legacy: legacy()}, null, 2) + "\n";
}

if (import.meta.main) {
  await writeFile(new URL("./chat-relay-v1.json", import.meta.url), await serializeFixture());
}
