import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

// Every sheet has cells of 10 by 20 pixels in one line, so a rectangle says which cell was used.
const sprite = options => ({filename: "sheet.png", width: 10, height: 20, ...options});
const picture = (animation, options) => machinePicture({graphics_set: {animation}}, options);
const cells = (animation, steps) => Array.from({length: steps}, (_, frame) => {
  const {layers, gaps} = picture(animation, {frame});
  assert.deepEqual(gaps, []);
  return layers.length === 1 ? layers[0].region.left / 10 : layers.map(({region}) => region.left / 10);
});

test("the run mode decides the order of the frames, and the cycle starts over at its end", () => {
  assert.deepEqual(cells(sprite({frame_count: 4}), 9), [0, 1, 2, 3, 0, 1, 2, 3, 0]);
  assert.deepEqual(cells(sprite({frame_count: 4, run_mode: "backward"}), 5), [3, 2, 1, 0, 3]);
  // The length is the number of frames, plus that number minus two.
  assert.deepEqual(cells(sprite({frame_count: 4, run_mode: "forward-then-backward"}), 8), [0, 1, 2, 3, 2, 1, 0, 1]);
  assert.deepEqual(cells(sprite({frame_count: 2, run_mode: "forward-then-backward"}), 4), [0, 1, 0, 1]);
  assert.deepEqual(cells(sprite({run_mode: "forward-then-backward"}), 3), [0, 0, 0]);
  assert.deepEqual(cells(sprite({frame_count: 4, frame_sequence: [2, 4, 1], run_mode: "backward"}), 4), [0, 3, 1, 0]);
});

test("a repeated layer keeps up with a longer one, also when its sequence isn't constant", () => {
  const layers = [sprite({frame_count: 6}), sprite({frame_count: 4, frame_sequence: [2, 1, 4], repeat_count: 2}), sprite({repeat_count: 6})];
  assert.deepEqual(cells({layers}, 7), [[0, 1, 0], [1, 0, 0], [2, 3, 0], [3, 1, 0], [4, 0, 0], [5, 3, 0], [0, 1, 0]]);
  assert.deepEqual(picture({layers}).layers.map(({frames}) => frames), [6, 6, 6]);
  // An oil refinery plays 60 steps from 40 cells, beside a sheet of 20 cells that it repeats three times.
  const steps = Array.from({length: 60}, (_, i) => i < 40 ? i + 1 : 80 - i);
  const refinery = {layers: [sprite({frame_count: 40, frame_sequence: steps}), sprite({frame_count: 20, repeat_count: 3})]};
  const seen = cells(refinery, 60);
  assert.deepEqual([seen[39], seen[40], seen[59]], [[39, 19], [39, 0], [20, 19]]);
  assert.deepEqual(picture({...sprite({frame_count: 3, run_mode: "forward-then-backward", repeat_count: 2})}).gaps,
    [{path: "graphics_set.animation", reason: "unsupported-repeat"}]);
});

test("the shadow of a collector uses the cell of its direction at every step", () => {
  const side = cell => ({layers: [{filename: "top.png", size: 8, frame_count: 16, line_length: 4}, {filename: "shadow.png", width: 228,
    height: 252, draw_as_shadow: true, frame_count: 4, line_length: 4, repeat_count: 4, frame_sequence: Array(4).fill(cell)}]});
  const prototype = {type: "asteroid-collector", graphics_set: {animation: {north: side(1), east: side(2), south: side(3), west: side(4)}}};
  for (const [i, x] of [0, 228, 456, 684].entries()) for (let frame = 0; frame < 16; frame++) {
    const {layers, gaps} = machinePicture(prototype, {direction: i * 4, frame, roles: ["body", "shadow"]});
    assert.deepEqual(gaps, []);
    assert.deepEqual(layers[1].region, {left: x, top: 0, width: 228, height: 252});
    assert.deepEqual(layers[0].region, {left: frame % 4 * 8, top: Math.floor(frame / 4) * 8, width: 8, height: 8});
  }
});

test("a frame is found in the right line of the right file", () => {
  // Zero, like a missing line length, means one line.
  assert.deepEqual(picture(sprite({frame_count: 5, line_length: 0}), {frame: 4}).layers[0].region, {left: 40, top: 0, width: 10, height: 20});
  const files = {width: 10, height: 20, x: 3, y: 5, filenames: ["a.png", "b.png"], line_length: 4, lines_per_file: 2, frame_count: 15};
  const at = frame => { const [{filename, region}] = picture(files, {frame}).layers; return [filename, region.left, region.top]; };
  assert.deepEqual([at(7), at(8), at(14)], [["a.png", 33, 25], ["b.png", 3, 5], ["b.png", 23, 25]]);
  for (const odd of [{filenames: ["a.png"]}, {slice: 8}, {lines_per_file: undefined}, {filename: "c.png"}]) {
    assert.ok(picture({...files, ...odd}, {frame: 14}).gaps.length, JSON.stringify(odd));
  }
});

test("a file beside stripes is a gap, because nothing says which one the game reads", () => {
  const stripes = [{filename: "a.png", width_in_frames: 1, height_in_frames: 1}];
  assert.deepEqual(picture({size: 8, stripes}).gaps, []);
  for (const other of [{filename: "b.png"}, {filenames: ["b.png"], lines_per_file: 1}]) {
    assert.deepEqual(picture({size: 8, stripes, ...other}).gaps, [{path: "graphics_set.animation", reason: "unsupported-layout"}]);
  }
});

test("the first cell is at `position` only when x and y are both zero", () => {
  const corner = options => { const {region: {left, top}} = picture(sprite(options)).layers[0]; return [left, top]; };
  assert.deepEqual(corner({position: [30, 40]}), [30, 40]);
  assert.deepEqual(corner({x: 0, y: 0, position: {x: 30, y: 40}}), [30, 40]);
  assert.deepEqual(corner({x: 10, position: [30, 40]}), [10, 0]);
  assert.deepEqual(corner({y: 20, position: [30, 40]}), [0, 20]);
  // Nothing says whether 10 or 12 is right, so the picture isn't guessed.
  assert.deepEqual(picture(sprite({size: [12, 20]})).gaps[0].reason, "invalid-geometry");
  assert.deepEqual(picture(sprite({size: [10, 20]})).gaps, []);
});

test("a missing color channel is 0, a missing alpha is full and values above one count to 255", () => {
  const tint = value => picture(sprite({tint: value})).layers[0].tint;
  assert.deepEqual(tint(undefined), [1, 1, 1, 1]);
  assert.deepEqual(tint({r: 0.5}), [0.5, 0, 0, 1]);
  assert.deepEqual(tint({g: 1, a: 0.25}), [0, 1, 0, 0.25]);
  assert.deepEqual(tint([0.1, 0.2, 0.3]), [0.1, 0.2, 0.3, 1]);
  assert.deepEqual(tint([255, 0, 51]), [1, 0, 0.2, 1]);
});

test("the first layer sets the pace of all layers, and a parked part has a single step", () => {
  const layers = [{layers: [sprite({frame_count: 2, animation_speed: 0.5})]}, sprite({frame_count: 2, animation_speed: 3})];
  assert.deepEqual(picture({layers}).layers.map(({animationSpeed}) => animationSpeed), [0.5, 0.5]);
  assert.equal(picture(sprite()).layers[0].animationSpeed, 1);
  for (const odd of [{animation_speed: 0}, {repeat_count: 0}, {run_mode: "random"}]) {
    assert.equal(picture(sprite(odd)).gaps[0].reason, "invalid-animation", JSON.stringify(odd));
  }
  assert.deepEqual(machinePicture({type: "rocket-silo", arm_01_back_animation: sprite({frame_count: 8})}, {frame: 5}).layers
    .map(({region, frames}) => [region.left, frames]), [[0, 1]]);
});

test("the wheels of a drill that stands at a stop don't turn with the animation", () => {
  const wheels = {always_draw: true, animated_shift: true, frame_based_on_shift_animation_progress: true, animation: sprite({frame_count: 3})};
  const prototype = {graphics_set: {animation: sprite({frame_count: 3}), working_visualisations: [wheels]}};
  assert.deepEqual(machinePicture(prototype, {frame: 2}).layers.map(({region, frames}) => [region.left, frames]), [[20, 3], [0, 1]]);
});

test("a glow is offered as such, because Factorio draws it like a body and as a light", () => {
  const lamp = {layers: [sprite(), sprite({draw_as_glow: true, draw_as_light: true, blend_mode: "additive"}), sprite({draw_as_light: true}),
    sprite({draw_as_shadow: true, draw_as_glow: true})]};
  assert.deepEqual(picture(lamp).layers.map(({role}) => role), ["body", "glow"]);
  assert.deepEqual(picture(lamp).excluded.map(({reason}) => reason), ["light", "shadow"]);
  assert.deepEqual(picture(lamp, {roles: ["body", "glow", "light"]}).layers.map(({role, blend}) => [role, blend]),
    [["body", "normal"], ["glow", "additive"], ["light", "normal"]]);
  // A body that isn't simply drawn on top would look wrong.
  assert.equal(picture(sprite({blend_mode: "multiplicative"})).gaps[0].reason, "unsupported-effect");
  assert.equal(picture(sprite({premul_alpha: false})).gaps[0].reason, "unsupported-effect");
});
