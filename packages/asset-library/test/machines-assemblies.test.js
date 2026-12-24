import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (id, options) => ({filename: id + ".png", size: 8, ...options});
const silo = fields => ({type: "rocket-silo", name: "renamed", ...fields});

test("closed silo doors use authored shifts and sit below the day casing and parked clamps", () => {
  const prototype = silo({
    base_front_sprite: sprite("lip"), arm_03_front_animation: sprite("front"),
    arm_02_right_animation: sprite("right"), arm_01_back_animation: sprite("back"),
    base_day_sprite: sprite("day"), door_front_sprite: sprite("a", {shift: [-1, 0.5]}),
    door_back_sprite: sprite("b", {shift: {x: 1, y: -0.5}}), hole_sprite: sprite("well"),
    door_front_open_offset: [-2, 1], door_back_open_offset: [2, -1],
    robot_door: {animation: sprite("hatch", {shift: [2, -1]}), location_offset: [3, -1]},
    satellite_animation: sprite("turbine"),
    graphics_set: {working_visualisations: [{always_draw: true, animation: sprite("motor")}]},
  });
  const result = machinePicture(prototype);
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(result.layers.map(p => p.filename), [
    "well.png", "b.png", "a.png", "hatch.png", "day.png", "back.png", "right.png", "front.png",
    "lip.png", "turbine.png", "motor.png",
  ]);
  assert.deepEqual(result.layers.slice(1, 4).map(p => [p.x, p.y]), [[56, -40], [-72, 24], [120, -72]]);
  assert.deepEqual(machinePicture({...prototype, name: "other"}, {direction: 12}), result);
});

test("a crafting frame cannot advance launch or delivery animations on a silo without a graphics set", () => {
  const pixels = [[1, 2, 3, 4], [5, 6, 7, 8]];
  const strip = {filename: "strip.png", size: 2, frame_count: 2};
  const result = machinePicture(silo({
    arm_01_back_animation: strip, arm_02_right_animation: {...strip, frame_sequence: [2, 1]},
    arm_03_front_animation: strip, robot_door: {animation: strip}, satellite_animation: strip,
  }), {frame: 1});
  assert.deepEqual(result.gaps, []);
  const cells = Object.fromEntries(result.layers.map(({path, region: {left, width}}) =>
    [path, pixels.map(row => row.slice(left, left + width))]));
  const first = [[1, 2], [5, 6]];
  assert.deepEqual(cells, {
    "robot_door.animation": first, arm_01_back_animation: first, arm_02_right_animation: [[3, 4], [7, 8]],
    arm_03_front_animation: first, satellite_animation: first,
  });
});

test("daylight excludes launch effects, frozen parts and night art independently of cast shadows", () => {
  const prototype = silo({base_day_sprite: sprite("day"), base_night_sprite: sprite("night"),
    base_front_frozen: sprite("ice"), hole_light_sprite: sprite("glow"), red_lights_back_sprites: sprite("red"),
    rocket_shadow_overlay_sprite: sprite("rocket"), shadow_sprite: sprite("shade", {draw_as_shadow: true}),
    satellite_shadow_animation: sprite("turbine-shade", {draw_as_shadow: true}),
  });
  const result = machinePicture(prototype);
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(result.layers.map(p => p.path), ["base_day_sprite"]);
  assert.deepEqual(Object.fromEntries(result.excluded.map(p => [p.path, p.reason])), {
    base_night_sprite: "night", base_front_frozen: "frozen", hole_light_sprite: "activity",
    red_lights_back_sprites: "activity", rocket_shadow_overlay_sprite: "activity",
    shadow_sprite: "shadow", satellite_shadow_animation: "shadow",
  });
  const withShadows = machinePicture(prototype, {roles: ["body", "shadow"]});
  assert.deepEqual(withShadows.layers.filter(p => p.role === "shadow").map(p => p.path),
    ["shadow_sprite", "satellite_shadow_animation"]);
});

test("malformed silo parts leave sibling layers intact and unrelated artwork unclaimed", () => {
  const fields = {base_day_sprite: sprite("day"), robot_door: {animation: null},
    arm_02_right_animation: sprite("broken", {size: 0}), extra: sprite("unknown")};
  const result = machinePicture(silo(fields));
  assert.deepEqual(result.layers.map(p => p.filename), ["day.png"]);
  assert.deepEqual(result.gaps.map(g => g.path).sort(), ["arm_02_right_animation", "extra", "robot_door.animation"]);
  assert.equal(machinePicture({type: "other", ...fields}).layers.length, 0);
  assert.deepEqual(machinePicture(silo({robot_door: {location_offset: [1, 2]}, base_day_sprite: sprite("day")})).gaps, []);
});

test("a tower base cannot hide the crane geometry required even when the arm is still", () => {
  const tower = {type: "agricultural-tower", name: "custom", graphics_set: {animation: sprite("body")},
    crane: {origin: [1, -1, 3], parts: [{rotated_sprite: sprite("hub", {direction_count: 64})},
      {sprite: sprite("arm"), is_contractible_by_cropping: true}]}};
  const result = machinePicture(tower);
  assert.deepEqual(result.layers.map(p => p.filename), ["body.png"]);
  assert.deepEqual(result.gaps, [{path: "crane", reason: "unsupported-crane-geometry"}]);
  for (const crane of [null, undefined, {}, {parts: "broken"}]) {
    assert.deepEqual(machinePicture({...tower, crane}).gaps, [{path: "crane", reason: "invalid-crane"}]);
  }
});
