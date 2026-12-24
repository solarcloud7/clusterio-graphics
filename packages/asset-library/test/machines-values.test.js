import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = options => ({filename: "a.png", size: 8, ...options});
const visual = options => ({type: "mining-drill", graphics_set: {working_visualisations: [{always_draw: true, animation: sprite(), ...options}]}});

test("a documented \"none\" is a value like any other", () => {
  const {layers: [layer], gaps} = machinePicture(visual({effect: "none", apply_recipe_tint: "none", apply_tint: "status"}));
  assert.deepEqual(gaps, []);
  assert.deepEqual([layer.recipeTint, layer.applyTint], [undefined, "status"]);
  assert.equal(machinePicture(visual({apply_tint: "none"})).layers[0].applyTint, undefined);
  // A color of the recipe wins over the other one.
  const [both] = machinePicture(visual({apply_recipe_tint: "tertiary", apply_tint: "status"})).layers;
  assert.deepEqual([both.recipeTint, both.applyTint], ["tertiary", undefined]);
  assert.deepEqual(machinePicture(visual({apply_recipe_tint: "sixth"})).gaps, [{path: "graphics_set.working_visualisations[0].animation", reason: "invalid-tint"}]);
  assert.equal(machinePicture(visual({apply_tint: "primary"})).gaps[0].reason, "invalid-tint");
  assert.equal(machinePicture(visual({effect: "uranium-glow"})).gaps[0].reason, "unsupported-visual");
});

test("a render layer inside a sprite isn't read, because Factorio has it only beside the sprite", () => {
  const [layer] = machinePicture(visual({render_layer: "wires", animation: sprite({render_layer: "cursor"})})).layers;
  assert.equal(layer.renderLayer, "wires");
  assert.equal(machinePicture(visual({animation: {layers: [sprite({render_layer: "cursor"})]}})).layers[0].renderLayer, "object");
  // Only the graphics sets of fusion machines have one of their own.
  const body = (type, set) => machinePicture({type, graphics_set: {render_layer: "wires", ...set}}).layers[0].renderLayer;
  assert.equal(body("furnace", {animation: sprite()}), "object");
  assert.equal(body("fusion-reactor", {structure: sprite()}), "wires");
  assert.equal(body("fusion-generator", {north_graphics_set: {animation: sprite()}}), "wires");
});

test("a still picture doesn't move because of values that only animations have", () => {
  const still = sprite({frame_count: 4, line_length: 2, frame_sequence: [4, 3, 2, 1], run_mode: "backward", repeat_count: 0, animation_speed: 0});
  const prototypes = {
    "reactor picture": {type: "reactor", picture: still}, "reactor base": {type: "reactor", lower_layer_picture: {layers: [still]}},
    "boiler patch": {type: "boiler", pictures: {north: {structure: sprite(), patch: still}}},
    "fusion reactor": {type: "fusion-reactor", graphics_set: {structure: {north: still}}},
    "pump base": {type: "offshore-pump", graphics_set: {base_pictures: still}}, "pump glass": {type: "offshore-pump", graphics_set: {glass_pictures: still}},
    "thruster rim": {type: "thruster", integration_patch: still},
    ...Object.fromEntries(["shadow_sprite", "hole_sprite", "door_back_sprite", "door_front_sprite", "base_day_sprite", "base_front_sprite"]
      .map(key => [key, {type: "rocket-silo", [key]: still}])),
  };
  for (const [name, prototype] of Object.entries(prototypes)) {
    const {layers, gaps} = machinePicture(prototype, {frame: 3, roles: ["body", "shadow"]});
    assert.deepEqual(gaps, [], name);
    const layer = layers.at(-1);
    assert.deepEqual([layer.region.left, layer.region.top, layer.frames, layer.animationSpeed], [0, 0, 1, 1], name);
  }
});

test("options that mean nothing are refused with their name", () => {
  const prototype = visual({});
  for (const options of [null, 4, []]) {
    assert.deepEqual(machinePicture(prototype, options), {layers: [], bounds: null, gaps: [{path: "options", reason: "invalid-options"}], excluded: []});
  }
  for (const [options, reason] of [[{wet: "no"}, "invalid-flag"], [{flipped: 1}, "invalid-flag"], [{active: null}, "invalid-flag"],
    [{fliped: true}, "unknown-option"], [{direction: null}, "invalid-direction"], [{frame: null}, "invalid-frame"], [{state: null}, "invalid-state"],
    [{waypoint: null}, "invalid-waypoint"], [{roles: null}, "invalid-roles"], [{enabledVisuals: null}, "invalid-visuals"]]) {
    assert.deepEqual(machinePicture(prototype, options).gaps, [{path: Object.keys(options)[0], reason}]);
    assert.deepEqual(machinePicture(prototype, options).layers, []);
  }
  assert.equal(machinePicture(prototype, {wet: false, active: undefined, state: undefined}).layers.length, 1);
});

test("a module tint of a beacon has its own name, and only for the parts that use it", () => {
  const part = apply_tint => ({apply_tint, animation: sprite()});
  const tints = apply_module_tint => machinePicture({type: "beacon", graphics_set: {apply_module_tint, animation_list: [part(true), part(false)],
    module_visualisations: [{use_for_empty_slots: true, slots: [[{has_empty_slot: true, apply_module_tint: "quaternary", pictures: sprite()}]]}]}})
    .layers.map(({moduleTint, applyTint}) => [moduleTint, applyTint]);
  assert.deepEqual(tints("secondary"), [["secondary", undefined], [undefined, undefined], ["quaternary", undefined]]);
  assert.deepEqual(tints("none")[0], [undefined, undefined]);
});

test("effects that nobody can reproduce are gaps, for a shadow too", () => {
  const all = {roles: ["body", "glow", "light", "shadow"]}, reasons = options => machinePicture(visual({animation: sprite(options)}), all).gaps.map(({reason}) => reason);
  assert.deepEqual(reasons({}), []);
  for (const odd of [{invert_colors: true}, {apply_special_effect: true}, {flags: ["mask"]}, {draw_as_shadow: true, blend_mode: "multiplicative"}]) {
    assert.deepEqual(reasons(odd), ["unsupported-effect"], JSON.stringify(odd));
  }
  // A mask that takes the color of the player says so with `runtimeTint`.
  assert.deepEqual(reasons({flags: ["mask"], apply_runtime_tint: true}), []);
  assert.deepEqual(reasons({flags: ["no-crop"]}), []);
});

test("a part that follows the head of a drill needs its place, whichever of the two durations moves it", () => {
  const drill = durations => ({type: "mining-drill", graphics_set: {...durations, shift_animation_waypoints: {north: [[2, 0]]},
    working_visualisations: [{always_draw: true, animated_shift: true, animation: sprite()}]}});
  const shift = durations => machinePicture(drill(durations)).layers[0].shift[0];
  assert.deepEqual([shift({shift_animation_transition_duration: 5}), shift({shift_animation_waypoint_stop_duration: 5})], [2, 2]);
  // Factorio doesn't read the waypoints when both are 0.
  assert.equal(shift({}), 0);
  assert.equal(machinePicture(visual({align_to_waypoint: true})).gaps[0].reason, "unsupported-visual");
});

test("the underside of a collector lies below the tiles of a platform", () => {
  const under = {layers: [sprite({direction_count: 4})]};
  const {layers} = machinePicture({type: "asteroid-collector", graphics_set: {animation: sprite(), below_arm_pictures: under, below_ground_pictures: under}});
  assert.deepEqual(layers.map(({renderLayer}) => renderLayer), ["under-tiles", "under-tiles", "object"]);
});
