import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (id, options) => ({filename: id + ".png", size: [4, 3], ...options});
const machine = (type, graphics_set) => ({name: "custom", type, graphics_set});
const sides = ["north", "east", "south", "west"];
const files = result => result.layers.map(layer => layer.filename);
const excluded = result => Object.fromEntries(result.excluded.map(({path, reason}) => [path, reason]));

test("fusion uses the requested directional animation, independent of connection and effect art", () => {
  const sets = Object.fromEntries(sides.map(side => [side + "_graphics_set", {
    animation: {layers: [sprite(side, {frame_count: 6, line_length: 3}), sprite("shade", {draw_as_shadow: true})]},
    fluid_input_graphics: [{sprite: sprite("port")}, {}], working_light: sprite("glow"),
    fusion_effect_uv_map: sprite("effect"),
  }]));
  const generator = machine("fusion-generator", {...sets, render_layer: "higher-object-under"});
  for (const [i, side] of sides.entries()) {
    const result = machinePicture(generator, {direction: 4 * i, frame: 5});
    assert.deepEqual(result.gaps, []);
    assert.deepEqual(files(result), [side + ".png"]);
    assert.equal(result.layers[0].renderLayer, "higher-object-under");
    assert.deepEqual(result.layers[0].region, {left: 8, top: 3, width: 4, height: 3});
    const path = "graphics_set." + side + "_graphics_set.";
    assert.equal(excluded(result)[path + "fluid_input_graphics"], "connections");
    assert.equal(excluded(result)[path + "working_light"], "activity");
    assert.equal(excluded(result)[path + "fusion_effect_uv_map"], "activity");
    assert.equal(result.excluded.filter(e => e.reason === "direction").length, 3);
  }
});

test("a missing fusion direction cannot borrow north, and unknown siblings stay visible", () => {
  const generator = machine("fusion-generator", {north_graphics_set: {
    animation: sprite("north"), detail: sprite("other"),
  }, south_graphics_set: null});
  for (const [direction, side] of [[4, "east"], [8, "south"]]) {
    const broken = machinePicture(generator, {direction});
    assert.deepEqual(broken.layers, []);
    assert.equal(broken.gaps[0].path, "graphics_set." + side + "_graphics_set");
  }
  const result = machinePicture(generator);
  assert.deepEqual(files(result), ["north.png"]);
  assert.deepEqual(result.gaps.map(g => g.path), ["graphics_set.north_graphics_set.detail"]);
});

test("pump base, body and glass are in drawing order without water or simulated fluid", () => {
  const pump = machine("offshore-pump", {
    base_render_layer: "floor", base_pictures: {north: sprite("n"), west: sprite("west")},
    animation: {north: sprite("unused"), west: sprite("body")},
    glass_pictures: sprite("glass"), fluid_animation: sprite("liquid", {apply_runtime_tint: true}),
    underwater_pictures: sprite("water"),
  });
  const result = machinePicture(pump, {direction: 12});
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(files(result), ["west.png", "body.png", "glass.png"]);
  assert.deepEqual(result.layers.map(l => [l.renderLayer, l.secondaryDrawOrder]),
    [["floor", 0], ["object", 0], ["object", 40]]);
  assert.deepEqual(excluded(result), {
    "graphics_set.animation.north": "direction", "graphics_set.base_pictures.north": "direction",
    "graphics_set.fluid_animation": "fluid", "graphics_set.underwater_pictures": "water",
  });
  delete pump.graphics_set.base_render_layer;
  assert.equal(machinePicture(pump).layers[0].renderLayer, "ground-patch");
  assert.deepEqual(machinePicture(pump, {direction: 4}).gaps.map(g => g.path), ["graphics_set.base_pictures"]);
});

test("thruster backing survives along with the animation while flame and plume effects stay excluded", () => {
  const thruster = {...machine("thruster", {
    integration_patch: sprite("rim"), integration_patch_render_layer: "floor",
    animation: {filenames: ["a.png", "b.png"], size: 2, frame_count: 8, line_length: 2, lines_per_file: 2},
    flame: sprite("exhaust"), flame_effect: sprite("shader"),
    working_visualisations: [{always_draw: true, enabled_by_name: true, name: "extra", animation: sprite("option")}],
  }), plumes: {stateless_visualisations: [{animation: sprite("smoke")}]}};
  const result = machinePicture(thruster, {frame: 6});
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(files(result), ["rim.png", "b.png"]);
  assert.equal(result.layers[0].renderLayer, "floor");
  assert.equal(excluded(result)["graphics_set.flame"], "activity");
  assert.equal(excluded(result)["graphics_set.flame_effect"], "activity");
  assert.equal(excluded(result).plumes, "activity");
  assert.deepEqual(files(machinePicture(thruster, {enabledVisuals: ["extra"]})), ["rim.png", "a.png", "option.png"]);
});

test("thrusters accept the inherited entity backing and default lower-object layer", () => {
  const thruster = machine("thruster", {animation: sprite("body")});
  thruster.integration_patch = sprite("rim");
  const inherited = machinePicture(thruster);
  assert.deepEqual(files(inherited), ["rim.png", "body.png"]);
  assert.equal(inherited.layers[0].renderLayer, "lower-object");
  assert.equal(inherited.layers[0].path, "integration_patch");
  assert.equal(machinePicture({...thruster, integration_patch_render_layer: "floor"}).layers[0].renderLayer, "floor");
  const nested = machinePicture(machine("thruster", {animation: sprite("body"), integration_patch: sprite("rim")}));
  assert.equal(nested.layers[0].renderLayer, "lower-object");
});

test("collector underbody uses cardinal cells independently of animation time", () => {
  const pixels = Array.from({length: 6}, (_, y) => Array.from({length: 8}, (_, x) => 8 * y + x));
  const collector = machine("asteroid-collector", {
    below_ground_pictures: {layers: [sprite("lower", {direction_count: 4, line_length: 2, shift: [0.5, 2]})]},
    below_arm_pictures: sprite("middle", {direction_count: 8, counterclockwise: true}),
    animation: sprite("top", {frame_count: 7}),
    arm_link: sprite("link"), arm_head_animation: sprite("head"), arm_head_top_animation: sprite("claw"),
    status_lamp_picture_on: sprite("green"), status_lamp_picture_off: sprite("red"),
    status_lamp_picture_full: sprite("amber"),
  });
  for (const i of [0, 1, 2, 3]) {
    const result = machinePicture(collector, {direction: i * 4, frame: 6});
    assert.deepEqual(result.gaps, []);
    assert.deepEqual(files(result), ["lower.png", "middle.png", "top.png"]);
    const [lower, middle] = result.layers;
    assert.equal(pixels[lower.region.top][lower.region.left], [0, 4, 24, 28][i]);
    assert.deepEqual(lower.shift, [0.5, 2]);
    assert.equal(middle.region.left, [0, 24, 16, 8][i]);
    assert.equal(result.layers[2].region.left, 24);
    assert.deepEqual(result.excluded.map(e => e.reason).sort(), Array(6).fill("activity"));
  }
});

test("invalid rotated artwork cannot silently substitute the first cell or drop valid siblings", () => {
  const collector = machine("asteroid-collector", {
    below_arm_pictures: {layers: [sprite("valid", {direction_count: 4}), null,
      sprite("skew", {direction_count: 7}), sprite("overrides", {direction_count: 4, frames: [{}]}),
      sprite("shared", {direction_count: 4, frame_repeat: 2})]},
    below_ground_pictures: {layers: []}, animation: sprite("top"),
  });
  const result = machinePicture(collector, {direction: 4});
  assert.deepEqual(files(result), ["valid.png", "top.png"]);
  assert.deepEqual(result.gaps.map(g => g.path), ["graphics_set.below_ground_pictures.layers",
    ...[1, 2, 3, 4].map(i => "graphics_set.below_arm_pictures.layers[" + i + "]")]);
});

test("collector split files, symmetric views and unsupported layouts keep their own paths", () => {
  const collector = machine("asteroid-collector", {below_ground_pictures: {layers: [
    {filenames: ["a.png", "b.png"], size: 8, lines_per_file: 1, line_length: 2, direction_count: 4},
    sprite("symmetric", {back_equals_front: true, direction_count: 2}),
    sprite("invalid", {counterclockwise: "false", direction_count: 4}),
    {direction_count: 4, animation: sprite("nested")},
  ]}, animation: sprite("top")});
  const result = machinePicture(collector, {direction: 12});
  assert.deepEqual(files(result), ["b.png", "symmetric.png", "top.png"]);
  assert.deepEqual(result.layers[0].region, {left: 8, top: 0, width: 8, height: 8});
  assert.equal(result.layers[1].region.left, 4);
  assert.deepEqual(result.gaps.map(g => g.path), [2, 3].map(i => "graphics_set.below_ground_pictures.layers[" + i + "]"));
});
