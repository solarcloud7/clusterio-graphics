import assert from "node:assert/strict";
import test from "node:test";
import {BeltRole, BeltShape, LayerRole, beltFrame, beltParts, beltRegion} from "../belts/index.js";

const names = ["east", "west", "north", "south", "east_to_north", "north_to_east", "west_to_north", "north_to_west", "south_to_east",
  "east_to_south", "south_to_west", "west_to_south", "starting_south", "ending_south", "starting_west", "ending_west",
  "starting_north", "ending_north", "starting_east", "ending_east"];
const stock = (frames, speed, alternate = false) => ({rows: Object.fromEntries(names.map((row, i) => [row, i])), frames,
  framesPerTick: speed * 32, alternate, layers: [{role: LayerRole.body, scale: 0.5, shift: [0, 0], tint: [1, 1, 1, 1], blend: "normal",
    layout: {left: 0, top: 0, width: 128, height: 128, columns: frames, frames}}]});

test("frames and parts match belts that were photographed in the game", () => {
  // Atlas compared these with captures of Factorio 2.1.25. A capture shows the tick after the one it was requested in.
  const sampled = [[stock(16, 0.03125), -12.5, [0, 1, 0, 1, 2]], [stock(32, 0.0625), -4.5, [0, 2, 0, 2, 4]],
    [stock(32, 0.09375), 3.5, [0, 3, 0, 3, 6]], [stock(64, 0.125, true), 11.5, [0, 4, 0, 4, 8]]];
  const strip = [
    [0, 3.5, {direction: 4, inputs: 0, outputs: 1}, 0, [["starting_west", -1], ["east", 0]]],
    [1, 3.5, {direction: 8, shape: BeltShape.right, inputs: 1, outputs: 1}, 32, [["west_to_south", 0]]],
    [1, 4.5, {direction: 4, shape: BeltShape.left, inputs: 1, outputs: 1}, 0, [["north_to_east", 0]]],
    [2, 4.5, {direction: 4, inputs: 1, outputs: 0}, 32, [["east", 0], ["ending_east", 1]]],
  ];
  for (const [belt, x0, frames] of sampled) for (const east of [0, 1]) for (const [i, tick] of [63, 64, 95, 96, 97].entries()) {
    for (const [dx, y, state, other, expected] of strip) {
      const frame = beltFrame(belt, {tick: tick + 1, x: x0 + east + dx, y});
      assert.equal(frame, frames[i] + (belt.alternate ? east ? 32 - other : other : 0));
      const {parts, unknown} = beltParts(belt, {...state, frame});
      assert.deepEqual(parts.map(({row, offset}) => [row, ...offset]), expected.map(([row, x]) => [row, x, 0]));
      assert.deepEqual(unknown, []);
      for (const {row, layers: [{region}]} of parts) {
        assert.deepEqual(region, {left: 128 * frame, top: 128 * names.indexOf(row), width: 128, height: 128});
      }
    }
  }
});

test("every direction and curve starts and ends on the right side", () => {
  const belt = stock(16, 0.03125);
  const rows = (direction, shape) => beltParts(belt, {direction, shape, inputs: 0, outputs: 0}).parts.map(({row}) => row);
  assert.deepEqual([0, 4, 8, 12].map(direction => rows(direction)), [["starting_south", "north", "ending_north"],
    ["starting_west", "east", "ending_east"], ["starting_north", "south", "ending_south"], ["starting_east", "west", "ending_west"]]);
  assert.deepEqual([0, 4, 8, 12].map(direction => rows(direction, BeltShape.right)[1]),
    ["east_to_north", "south_to_east", "west_to_south", "north_to_west"]);
  assert.deepEqual([0, 4, 8, 12].map(direction => rows(direction, BeltShape.left)[1]),
    ["west_to_north", "north_to_east", "east_to_south", "south_to_west"]);
});

test("unknown connections stay unknown and wrong input is refused", () => {
  const belt = stock(16, 0.03125);
  assert.deepEqual(beltParts(belt, {direction: 4}).unknown, [BeltRole.start, BeltRole.end]);
  assert.deepEqual(beltParts(belt, {direction: 4}).parts.map(({role}) => role), ["body"]);
  assert.equal(beltFrame(belt), 0);
  // Every second tile differs, also left of and above the middle of the map.
  const turbo = stock(64, 0.125, true);
  assert.deepEqual([-3, -2, -1, 0, 1, 2].map(x => beltFrame(turbo, {x: x + 0.5, y: 0.5})), [32, 0, 32, 0, 32, 0]);
  assert.deepEqual([-2, -1, 0, 1].map(y => beltFrame(turbo, {x: -0.5, y: y + 0.5})), [32, 0, 32, 0]);
  for (const state of [{direction: 2}, {direction: "4"}, {direction: 4, shape: "constructor"}, {direction: 4, shape: "up"}, {direction: 4, inputs: -1}, {direction: 4, frame: 16}]) {
    assert.throws(() => beltParts(belt, state), RangeError);
  }
  assert.throws(() => beltFrame(belt, {tick: -1}), RangeError);
  assert.throws(() => beltParts({...belt, rows: {north: 2}}, {direction: 4}), /Unknown belt row/);
  // Sheets of a mod can wrap their frames and start anywhere.
  const layout = {left: 5, top: 7, width: 48, height: 32, columns: 3, frames: 4};
  assert.deepEqual(beltRegion({rows: {east: 1}, frames: 4}, {layout}, "east", 3), {left: 5 + 48, top: 7 + 2 * 32, width: 48, height: 32});
  // A layer with fewer frames repeats them.
  assert.deepEqual(beltRegion({rows: {east: 0}, frames: 8}, {layout: {...layout, columns: 4}}, "east", 6), {left: 5 + 2 * 48, top: 7, width: 48, height: 32});
});
