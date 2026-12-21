import {inflateSync} from "node:zlib";

const validTick = tick => Number.isSafeInteger(tick) && tick > 2 && tick <= 36000;
const position = n => Number.isFinite(n) && Math.abs(n) < 1000000;
const dimension = size => Number.isSafeInteger(size) && size > 0 && size <= 8192;

export function normalizeScene(input) {
  const {name, center, width, height, pixelsPerTile = 64, background = "lab-dark-1",
    seed = 192417, emptyTick = 15, placeTick = 40, frames = [95], entities, driver = ""} = input;
  if (!name || typeof name !== "string" || !position(center?.x) || !position(center?.y)
      || !dimension(width) || !dimension(height) || width * height > 16777216
      || !Number.isInteger(pixelsPerTile) || pixelsPerTile < 16 || pixelsPerTile > 128
      || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff || typeof driver !== "string"
      || typeof background !== "string" || !background) throw new Error("Invalid scene or framing");
  if (!validTick(emptyTick) || !validTick(placeTick) || placeTick <= emptyTick
      || !Array.isArray(frames) || !frames.length || frames.length > 128
      || frames.some((t, i) => !validTick(t) || t <= (frames[i - 1] ?? emptyTick))) {
    throw new Error("Invalid reference ticks");
  }
  if (!Array.isArray(entities) || !entities.length || entities.length > 4096) throw new Error("Missing or excessive placements");
  const dx = width / (2 * pixelsPerTile), dy = height / (2 * pixelsPerTile);
  const area = [[center.x - dx, center.y - dy], [center.x + dx, center.y + dy]];
  const placements = entities.map(({type, name, x, y, direction = 0, layer = 0, place = placeTick, remove}) => {
    if (!type || !name || typeof type !== "string" || typeof name !== "string"
      || !Number.isInteger(direction) || direction < 0 || direction > 15 || ![0, 1].includes(layer)
      || !position(x) || !position(y) || Math.abs(center.x - x) > dx || Math.abs(center.y - y) > dy
      || !validTick(place) || place <= emptyTick || place > frames.at(-1)
      || remove !== undefined && (!validTick(remove) || remove <= place || remove > frames.at(-1))) {
      throw new Error("Invalid placement for " + name);
    }
    return {type, name, x, y, direction, layer, place, ...(remove === undefined ? {} : {remove})};
  });
  return {name, center: {x: center.x, y: center.y}, area, width, height, pixelsPerTile, background, seed,
    emptyTick, placeTick, frames, entities: placements, driver};
}

export function project(scene, {x, y}) {
  return {x: (x - scene.center.x) * scene.pixelsPerTile + scene.width / 2,
    y: (y - scene.center.y) * scene.pixelsPerTile + scene.height / 2};
}

export function inspectFrame(scene, tick, frame, railIds) {
  if (frame.screenshotTick !== tick || frame.observationTick !== tick) throw new Error("Mismatched observation tick");
  const rows = Object.values(frame.entities);
  const byIndex = new Map(rows.map(row => [row.index, row]));
  let count = 0;
  for (const [i, entity] of scene.entities.entries()) {
    if (entity.place > tick || entity.remove <= tick) continue;
    count++;
    const row = byIndex.get(i + 1);
    if (!row || row.placementTick !== entity.place || ["name", "type", "direction", "x", "y"].some(key => entity[key] !== row[key])) {
      throw new Error("Unverified placement " + (i + 1));
    }
    if (["rail-signal", "rail-chain-signal"].includes(row.type)
      && (!row.signal || row.layer !== entity.layer || !row.connections
        || row.type === "rail-chain-signal" && !row.chain)) throw new Error("Missing signal observations");
    if (Object.hasOwn(railIds, row.name) && (!row.front || !row.back)) throw new Error("Missing rail ends");
  }
  if (count !== rows.length) throw new Error("Unexpected placement count");
}

// Check the blueprint's entity-number mapping against Factorio's returned world entities.
// Blueprint coordinates can differ from world coordinates by an integral tile offset.
export function blueprintOffset(bytes, entities) {
  const encoded = bytes.toString("utf8").trim();
  if (encoded[0] !== "0") throw new Error("Unsupported blueprint");
  const document = JSON.parse(inflateSync(Buffer.from(encoded.slice(1), "base64"), {maxOutputLength: 16 * 1024 * 1024}));
  const rows = document.blueprint?.entities;
  if (!rows?.length || Object.keys(entities).length !== rows.length) throw new Error("Invalid blueprint entity count");
  let offset;
  for (const {entity_number: id, name, position} of rows) {
    const item = entities[id];
    if (!item || name !== item.name) throw new Error("Incorrect blueprint mapping");
    const x = item.x - position.x, y = item.y - position.y;
    if (!Number.isFinite(x + y) || offset && (x !== offset.x || y !== offset.y)) {
      throw new Error("Nonuniform blueprint projection");
    }
    offset = {x, y};
  }
  return offset;
}
