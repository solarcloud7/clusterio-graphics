import test from "node:test";
import assert from "node:assert/strict";
import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

const sheet = (id, direction_count) => ({filename: id + ".png", size: 32, line_length: 8, direction_count});
const headings = [0, 0.25, 0.5, 0.75];
const level = [{slope: 0, height: 0}, {slope: 0, height: 0}];
// The slope whose picture is `steps` pictures of 10 degrees away from the level.
const climb = steps => Math.tan(steps * 10 * Math.PI / 180) / Math.SQRT2;
const train = (count, more) => ({joint_distance: 4, wheels: {rotated: sheet("wheel", 8), sloped: sheet("ramp-wheel", 24), slope_angle_between_frames: 10},
  pictures: {rotated: sheet("body", 8), sloped: sheet("ramp-body", count), slope_angle_between_frames: 10, ...more}});
const body = (prototype, options) => vehiclePicture(prototype, {wheels: level, ...options}).layers.find(layer => layer.part === "body");

test("each heading has its own pictures, from the steepest way up to the steepest way down", () => {
  for (const [i, orientation] of headings.entries()) {
    const row = [3, 2, 1, -1, -2, -3].map(steps => body(train(24), {orientation, slope: climb(steps)}).picture.index);
    assert.deepEqual(row, [0, 1, 2, 3, 4, 5].map(n => i * 6 + n), "heading " + orientation);
  }
});

test("a sheet for half a turn shows a train that climbs west as one that descends east", () => {
  const half = train(12, {slope_back_equals_front: true});
  const at = (orientation, steps) => body(half, {orientation, slope: climb(steps)}).picture.index;
  assert.deepEqual([3, 2, 1, -1, -2, -3].map(steps => at(0, steps)), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([3, 2, 1, -1, -2, -3].map(steps => at(0.25, steps)), [6, 7, 8, 9, 10, 11]);
  for (const steps of [3, 2, 1, -1, -2, -3]) for (const orientation of [0, 0.25]) assert.equal(at(orientation + 0.5, steps), at(orientation, -steps));
});

test("the level picture stays until half a step, and a steeper track than the sheet has is a gap", () => {
  const prototype = train(24), at = steps => vehiclePicture(prototype, {orientation: 0.25, slope: climb(steps), wheels: level});
  assert.equal(at(0.49).layers[2].path, "pictures.rotated");
  assert.deepEqual([at(0.51).layers[2].path, at(0.51).layers[2].picture.index], ["pictures.sloped", 8]);
  assert.equal(at(1.49).layers[2].picture.index, 8);
  assert.equal(at(1.51).layers[2].picture.index, 7);
  assert.equal(at(3.49).layers[2].picture.index, 6);
  assert.deepEqual(at(3.51).gaps, [{path: "pictures.sloped", reason: "slope-out-of-range"}]);
});

test("the default angle between two pictures is Factorio's", () => {
  const prototype = train(24, {slope_angle_between_frames: undefined});
  const at = degrees => body(prototype, {slope: Math.tan(degrees * Math.PI / 180) / Math.SQRT2}).picture;
  assert.equal(at(2 * 1.333 + 0.6).index, 1);
  assert.equal(at(2 * 1.333 + 0.7).index, 0);
});

test("every wheel shows its own slope, and one on level track the level picture", () => {
  for (const orientation of headings) for (const steps of [2, -2]) {
    const wheels = [{slope: climb(steps), height: 0.5 * Math.sign(steps)}, {slope: 0, height: -0.4 * Math.sign(steps)}];
    const {layers: [front, back], gaps} = vehiclePicture(train(24), {orientation, slope: climb(steps / 2), wheels});
    assert.deepEqual(gaps, []);
    // The front wheels are turned around, so their way up is the way down of their pictures.
    const heading = (orientation * 4 + 2) % 4;
    assert.deepEqual([front.path, front.picture.index], ["wheels.sloped", heading * 6 + (steps > 0 ? 4 : 1)]);
    assert.deepEqual([back.path, back.picture.index], ["wheels.rotated", orientation * 8]);
    const flat = vehiclePicture(train(24), {orientation}).layers, near = Math.sqrt(1 - 2 * climb(steps / 2) ** 2);
    const lift = orientation % 0.5 ? 0.25 : 0;
    assert.ok(Math.abs(front.shift[0] - flat[0].shift[0] * near) < 1e-9);
    assert.ok(Math.abs(front.shift[1] + lift - (flat[0].shift[1] + lift) * near + wheels[0].height) < 1e-9, orientation + " " + front.shift);
    assert.ok(Math.abs(back.shift[1] + lift - (flat[1].shift[1] + lift) * near + wheels[1].height) < 1e-9, orientation + " " + back.shift);
  }
});

test("a cannon tilts with its wagon", () => {
  const group = {rotated: sheet("a", 8), sloped: sheet("b", 24), slope_angle_between_frames: 10};
  const prototype = {...train(24), cannon_base_pictures: group, cannon_base_height: 1, cannon_base_shift_when_horizontal: -2.07, cannon_base_shift_when_vertical: -2.54};
  const at = (orientation, steps) => vehiclePicture(prototype, {orientation, slope: climb(steps), wheels: level}).layers.at(-1);
  const sin = Math.sin(Math.PI / 9), cos = Math.cos(Math.PI / 9), camera = Math.SQRT1_2;
  // Uphill the mount behind the middle sinks and leans back.
  for (const [orientation, steps, x, y] of [[0.25, 2, -2.07 * cos - sin, (2.07 * sin - cos) * camera], [0.75, 2, 2.07 * cos + sin, (2.07 * sin - cos) * camera],
    [0.25, -2, -2.07 * cos + sin, (-2.07 * sin - cos) * camera], [0, 2, 0, (2.54 * cos + sin + 2.54 * sin - cos) * camera],
    [0.5, 2, 0, (-2.54 * cos - sin + 2.54 * sin - cos) * camera]]) {
    const {shift, picture} = at(orientation, steps);
    assert.ok(Math.hypot(shift[0] - x, shift[1] - y) < 1e-9, orientation + " " + steps + ": " + shift + " is not " + [x, y]);
    assert.equal(picture.index, orientation * 24 + (steps > 0 ? 1 : 4));
  }
});

test("what a ramp's picture can't show is named", () => {
  const options = {orientation: 0.25, slope: climb(1)};
  assert.deepEqual(vehiclePicture(train(24), options).gaps, [{path: "wheels", reason: "missing-wheel-slopes"}]);
  assert.equal(vehiclePicture(train(24), options).layers.length, 1);
  const flat = {...train(24), pictures: {rotated: sheet("body", 8)}};
  assert.deepEqual(vehiclePicture(flat, {...options, slope: climb(1), wheels: level}).gaps, [{path: "pictures.sloped", reason: "missing-slope-art"}]);
  for (const wheels of [level, undefined]) assert.deepEqual(vehiclePicture(train(24), {...options, orientation: 0.2501, wheels}),
    {layers: [], bounds: null, excluded: [{path: "pictures.rotated", reason: "orientation"}],
      gaps: [{path: "wheels", reason: "unsupported-heading"}, {path: "pictures.sloped", reason: "unsupported-heading"}]});
  assert.deepEqual(vehiclePicture(train(20), {...options, wheels: level}).gaps, [{path: "pictures.sloped", reason: "invalid-geometry"}]);
  assert.deepEqual(vehiclePicture(train(24, {slope_angle_between_frames: 0}), {...options, wheels: level}).gaps, [{path: "pictures", reason: "invalid-geometry"}]);
  const shadow = train(24);
  shadow.pictures.sloped = {...shadow.pictures.sloped, draw_as_shadow: true};
  assert.deepEqual(vehiclePicture(shadow, {...options, wheels: level, roles: ["shadow"]}).gaps, [{path: "pictures.sloped", reason: "unsupported-shadow"}]);
});

test("the wheels on a rail ramp have the pictures that the game shows", () => {
  const wheels = {rotated: sheet("level", 256), sloped: sheet("ramp", 160), slope_angle_between_frames: 1.25};
  const prototype = {joint_distance: 4, wheels, pictures: {rotated: sheet("body", 256), sloped: sheet("body", 160), slope_angle_between_frames: 1.25}};
  // Orientation, slope and height of vehicles in Factorio 2.1.25, and the wheels in a picture of it. All of them are
  // clear of the border between two pictures, where the ramp's formula can be off by one.
  for (const [orientation, slope, height, front, back] of [
    [0.25, 0.189361, 0.414536, ["sloped", 156], ["sloped", 55]],
    [0.25, 0.284154, 1.933801, ["sloped", 154], ["sloped", 41]],
    [0.75, -0.233056, 2.392739, ["sloped", 42], ["sloped", 148]],
    [0.75, -0.07209, 0.144179, ["rotated", 64], ["sloped", 151]],
    [0, 0.171141, 2.642675, ["sloped", 103], ["sloped", 4]],
    [0, 0.02431, 2.95138, ["rotated", 128], ["sloped", 14]],
    [0.5, 0.020455, 0.040909, ["sloped", 25], ["rotated", 128]],
    [0.5, 0.038463, 2.923073, ["rotated", 0], ["sloped", 92]],
  ]) {
    const at = {orientation, slope, height}, picture = vehiclePicture(prototype, {orientation, slope, wheels: rampWheels(prototype, at)});
    assert.deepEqual(picture.gaps, []);
    assert.deepEqual(picture.layers.slice(0, 2).map(l => [l.path.split(".")[1], l.picture.index]), [front, back], JSON.stringify(at));
  }
});

test("a ramp up seen backwards is the ramp down", () => {
  const prototype = {joint_distance: 4}, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " is not " + b);
  for (const orientation of [0, 0.25]) for (const [slope, height] of [[0.18, 0.4], [0.295, 1.66], [0.0721, 2.8558]]) {
    const up = rampWheels(prototype, {orientation, slope, height}), down = rampWheels(prototype, {orientation: orientation + 0.5, slope: -slope, height});
    for (const side of [0, 1]) {
      near(up[side].slope, -down[1 - side].slope);
      near(up[side].height, down[1 - side].height);
    }
    assert.ok(up[0].height > 0 && up[1].height < 0);
  }
});

test("wheels on level track are level, and a vehicle that can't be on a ramp has none", () => {
  const prototype = {joint_distance: 4};
  assert.deepEqual(rampWheels(prototype, {orientation: 0.25, slope: 0, height: 3}), level);
  const [front, back] = rampWheels(prototype, {orientation: 0.25, slope: 0.01, height: 0.02});
  assert.deepEqual([back.slope, back.height], [0, -0.02]);
  assert.ok(front.slope > 0 && front.height > 0);
  // The game's heights have rounding errors, also below zero and above the raised level.
  for (const [slope, height] of [[1e-7, -1e-7], [-1e-7, -1e-7], [1e-7, 3 + 1e-7]]) {
    for (const wheel of rampWheels(prototype, {orientation: 0.25, slope, height})) assert.ok(Math.abs(wheel.slope) < 0.001 && Math.abs(wheel.height) < 0.001);
  }
  for (const at of [{orientation: 0.3, slope: 0.1, height: 1}, {orientation: 0, slope: 0.1, height: 0.1}, {orientation: 0, slope: 0.1, height: 2.9},
    // One end would be more than a tile above or below the ramp.
    {orientation: 0.25, slope: 0.05, height: 1.5}, {orientation: 0.25, slope: 0.3, height: 1}, {orientation: 0.25, slope: 0.25, height: -1},
    {orientation: 0, slope: 1, height: 1}, {orientation: 0, slope: 0.1}]) assert.equal(rampWheels(prototype, at), undefined, JSON.stringify(at));
  assert.equal(rampWheels({}, {orientation: 0, slope: 0.1, height: 1}), undefined);
});
