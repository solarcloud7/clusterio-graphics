// Belt rules without any image, map or service. The application knows where a belt is and what it connects to.
// These rules say which part of the original sheet shows that.
export {LayerRole} from "../pipes/index.js";

export const beltRuleVersion = 1;
export const BeltShape = Object.freeze({straight: "straight", left: "left", right: "right"});
export const BeltRole = Object.freeze({start: "start", body: "body", end: "end"});

const sides = {0: "north", 4: "east", 8: "south", 12: "west"};
const step = {north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0]};
// Where a belt comes from, seen from where it leads.
const turns = {[BeltShape.straight]: 8, [BeltShape.right]: 4, [BeltShape.left]: -4};
const amount = value => Number.isSafeInteger(value) && value >= 0;

function fail(message) {
  throw new RangeError(message);
}

// Belts of one kind share a sheet. Without `tick`, this is the first frame, as in a preview.
// With `alternate`, every second tile uses the other half of the frames.
export function beltFrame({frames, framesPerTick, alternate}, {tick = 0, x = 0, y = 0} = {}) {
  if (!amount(tick) || !Number.isFinite(x) || !Number.isFinite(y)) fail("Invalid belt tick or position");
  const cycle = alternate ? frames / 2 : frames;
  const other = alternate && Math.abs(Math.floor(x) + Math.floor(y)) % 2 === 1;
  return Math.floor(tick * framesPerTick) % cycle + (other ? cycle : 0);
}

// The rectangle of one frame in the sheet of one layer. A layer with fewer frames repeats them.
export function beltRegion({rows, frames}, {layout}, row, frame) {
  if (!Object.hasOwn(rows, row)) fail("Unknown belt row " + row);
  if (!amount(frame) || frame >= frames) fail("Invalid belt frame");
  const {left, top, width, height, columns} = layout, index = rows[row] * layout.frames + frame % layout.frames;
  return {left: left + index % columns * width, top: top + Math.floor(index / columns) * height, width, height};
}

// The parts of one belt, from back to front. `direction` is where it leads: 0 north, 4 east, 8 south, 12 west.
// `inputs` and `outputs` count the belts it is connected to. An open end needs an extra part on the next tile, placed
// by `offset` in tiles. A count that isn't known is listed in `unknown`, so that the application decides instead of
// drawing a wrong end.
export function beltParts(belt, {direction, shape = BeltShape.straight, inputs, outputs, frame = 0}) {
  if (!Number.isInteger(direction) || !Object.hasOwn(sides, direction)) fail("Invalid belt direction");
  if (!Object.hasOwn(turns, shape)) fail("Invalid belt shape");
  for (const count of [inputs, outputs]) if (count !== undefined && !amount(count)) fail("Invalid belt connection count");
  const to = sides[direction], from = sides[(direction + turns[shape] + 16) % 16];
  const part = (role, row, offset) => ({role, row, offset,
    layers: belt.layers.map(layer => ({...layer, region: beltRegion(belt, layer, row, frame)}))});
  const parts = [part(BeltRole.body, shape === BeltShape.straight ? to : from + "_to_" + to, [0, 0])];
  if (inputs === 0) parts.unshift(part(BeltRole.start, "starting_" + from, step[from]));
  if (outputs === 0) parts.push(part(BeltRole.end, "ending_" + to, step[to]));
  const unknown = [];
  if (inputs === undefined) unknown.push(BeltRole.start);
  if (outputs === undefined) unknown.push(BeltRole.end);
  return {parts, unknown};
}
