import test from "node:test";
import assert from "node:assert/strict";
import {vehicleCells, vehicleGapReasons, vehicleParts, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

const sheet = (id, direction_count, options) => ({filename: id + ".png", width: 64, height: 32, scale: 0.5, line_length: 8, direction_count, ...options});
const train = more => ({joint_distance: 4, wheels: {rotated: sheet("wheel", 8)}, pictures: {rotated: sheet("body", 8)}, ...more});
const indexes = (picture, part) => picture.layers.filter(layer => layer.part === part).map(layer => layer.picture.index);
const near = (actual, expected, message) => {
  assert.equal(actual.length, expected.length);
  for (const [i, value] of expected.entries()) assert.ok(Math.abs(actual[i] - value) < 1e-3, (message ?? "") + " " + actual + " is not " + expected);
};

test("the wheels are below the body at both joints, and the front ones look backwards", () => {
  const across = Math.sqrt(3), cases = [[0, 4, [0, -across], 0, [0, across]], [0.25, 6, [2, -0.25], 2, [-2, -0.25]],
    [0.5, 0, [0, across], 4, [0, -across]], [0.75, 2, [-2, -0.25], 6, [2, -0.25]], [1, 4, [0, -across], 0, [0, across]]];
  for (const [orientation, front, frontShift, back, backShift] of cases) {
    const {layers, gaps} = vehiclePicture(train(), {orientation});
    assert.deepEqual(gaps, []);
    assert.deepEqual(layers.map(({part, picture, renderLayer}) => [part, picture, renderLayer]),
      [["wheels", {index: front, count: 8}, "lower-object"], ["wheels", {index: back, count: 8}, "lower-object"],
        ["body", {index: orientation % 1 * 8, count: 8}, "object"]]);
    near(layers[0].shift, frontShift, "front wheels at " + orientation);
    near(layers[1].shift, backShift, "back wheels at " + orientation);
  }
});

test("between the four main directions, the body is drawn, and wheels and cannons are named as unknown", () => {
  for (const orientation of [0.0001, 0.125, 0.2501, 0.375, 0.9999]) {
    const {layers, gaps} = vehiclePicture(artillery(), {orientation});
    assert.deepEqual(layers.map(layer => layer.part), ["body"]);
    assert.deepEqual(gaps, ["wheels", "cannon_barrel_pictures", "cannon_base_pictures"].map(path => ({path, reason: "unsupported-heading"})));
  }
});

test("a diagonal heading shows a picture further along the sheet, because the camera looks down at an angle", () => {
  // The game shows picture 102 for this heading of a cargo wagon.
  const half = (orientation, more) => vehiclePicture(train({pictures: {rotated: sheet("body", 128, {back_equals_front: true, ...more})}}), {orientation});
  assert.deepEqual(indexes(half(0.375), "body"), [102]);
  assert.deepEqual(indexes(half(0.375, {apply_projection: false}), "body"), [96]);
  assert.deepEqual(indexes(half(0.125), "body"), [25]);
});

test("the next picture begins exactly at its own direction", () => {
  const at = (orientation, more) => indexes(vehiclePicture(train({pictures: {rotated: sheet("body", 8, more)}}), {orientation}), "body")[0];
  const flat = {apply_projection: false};
  for (const [orientation, index] of [[0, 0], [0.1249, 0], [0.125, 1], [0.2499, 1], [0.25, 2], [0.8749, 6], [0.875, 7], [0.9999, 7], [1, 0]]) {
    assert.equal(at(orientation, flat), index, "unprojected " + orientation);
  }
  for (let i = 0; i < 100; i++) assert.equal(at(i / 100, {...flat, direction_count: 100}), i);
  // An eighth of the sheet is where the tangent on the map is the square root of 2.
  const border = Math.atan(Math.SQRT2) / (2 * Math.PI);
  assert.deepEqual([border - 1e-4, border + 1e-4, 0.25 - 1e-4, 0.25, 0.5, 0.75, 0.75 - 1e-4, 1 - 1e-4, 1].map(o => at(o)), [0, 1, 1, 2, 4, 6, 5, 7, 0]);
  for (const count of [64, 100, 128, 256, 1000]) for (const quarter of [0, 1, 2, 3, 4]) {
    assert.equal(at(quarter / 4, {direction_count: count, line_length: 0}), quarter % 4 * count / 4, count + " " + quarter);
  }
});

test("a sheet for half a turn shows the same picture for both ways", () => {
  const half = orientation => indexes(vehiclePicture(train({pictures: {rotated: sheet("body", 8, {back_equals_front: true})}}), {orientation}), "body")[0];
  assert.deepEqual([0, 0.25, 0.5, 0.75, 1].map(half), [0, 4, 0, 4, 0]);
  for (const orientation of [0.03, 0.11, 0.2, 0.31, 0.44]) assert.equal(half(orientation), half(orientation + 0.5));
  assert.equal(half(0.4999), 7);
});

test("colored parts say how to color them, and shadows and lights are left out until an application asks", () => {
  const rotated = {layers: [sheet("body", 8), sheet("mask", 8, {apply_runtime_tint: true, tint_as_overlay: true, tint: [0.5, 0.5, 1]}),
    sheet("shadow", 8, {draw_as_shadow: true})]};
  const prototype = train({pictures: {rotated}, front_light_pictures: {rotated: sheet("lamp", 8, {draw_as_light: true, blend_mode: "additive"})}});
  const plain = vehiclePicture(prototype);
  assert.deepEqual(plain.layers.slice(2).map(l => [l.part, l.tint, l.runtimeTint, l.tintAsOverlay]),
    [["body", [1, 1, 1, 1], false, false], ["mask", [0.5, 0.5, 1, 1], true, true]]);
  assert.deepEqual(plain.excluded, [{path: "pictures.rotated.layers[2]", reason: "shadow"}, {path: "front_light_pictures.rotated", reason: "light"}]);
  const all = vehiclePicture(prototype, {roles: ["body", "glow", "shadow", "light"]});
  assert.deepEqual(all.layers.map(l => [l.filename, l.role, l.blend]), [["wheel.png", "body", "normal"], ["wheel.png", "body", "normal"],
    ["shadow.png", "shadow", "normal"], ["body.png", "body", "normal"], ["mask.png", "body", "normal"], ["lamp.png", "light", "additive"]]);
  assert.deepEqual(vehiclePicture(prototype, {roles: ["shadow"], elevated: true}).gaps, [{path: "pictures.rotated.layers[2]", reason: "unsupported-shadow"}]);
});

const artillery = more => train({cannon_barrel_pictures: {rotated: sheet("barrel", 8)}, cannon_base_pictures: {rotated: sheet("base", 8)},
  cannon_base_height: 1.5, cannon_base_shift_when_horizontal: -2.07, cannon_base_shift_when_vertical: -2.54, ...more});
const cannon = (prototype, options) => Object.fromEntries(vehiclePicture(prototype, options).layers.slice(3).map(l => [l.part, l.shift]));

test("a cannon stands behind the middle, and its base hides the end of the barrel", () => {
  const lift = 1.5 * Math.SQRT1_2;
  assert.deepEqual(vehiclePicture(artillery()).layers.map(l => l.part), ["wheels", "wheels", "body", "cannon-barrel", "cannon-base"]);
  // The two distances differ, as in the base game: -2.07 to the side and -2.54 to the north or south.
  near(cannon(artillery(), {orientation: 0})["cannon-base"], [0, 2.54 * Math.SQRT1_2 - lift]);
  near(cannon(artillery(), {orientation: 0.25})["cannon-base"], [-2.07, -lift]);
  near(cannon(artillery(), {orientation: 0.5})["cannon-base"], [0, -2.54 * Math.SQRT1_2 - lift]);
  near(cannon(artillery(), {orientation: 0.75})["cannon-base"], [2.07, -lift]);
});

test("the barrel of a resting cannon is pulled back to its parking place", () => {
  const recoil = more => artillery({cannon_barrel_recoil_shiftings: [[0, 0, 0], {x: 0.1, y: -1, z: -0.4}], cannon_parking_frame_count: 1, ...more});
  const lift = 1.1 * Math.SQRT1_2;
  near(cannon(recoil(), {orientation: 0})["cannon-barrel"], [0.1, 3.54 * Math.SQRT1_2 - lift]);
  near(cannon(recoil(), {orientation: 0.25})["cannon-barrel"], [-3.07, 0.1 * Math.SQRT1_2 - lift]);
  near(cannon(recoil(), {orientation: 0.25})["cannon-base"], [-2.07, -1.5 * Math.SQRT1_2]);
  near(cannon(recoil({cannon_parking_frame_count: 0}), {orientation: 0.25})["cannon-barrel"], [-2.07, -1.5 * Math.SQRT1_2]);
  for (const [more, reason] of [[{cannon_parking_frame_count: 5}, "invalid-transform"],
    [{cannon_barrel_recoil_shiftings_load_correction_matrix: [[1, 0, 0]]}, "unsupported-transform"]]) {
    assert.deepEqual(vehiclePicture(recoil(more)).gaps, [{path: "cannon_barrel_pictures", reason}]);
  }
  assert.deepEqual(vehiclePicture(artillery({cannon_base_height: "1"})).gaps.map(g => g.reason), ["invalid-transform", "invalid-transform"]);
});

test("a layer shows the listed picture with the same number, so an application prepares each only once", () => {
  const graphics = {rotated: sheet("body", 8), sloped: sheet("slope", 24), slope_angle_between_frames: 5};
  const prototype = artillery({pictures: graphics, wheels: {...graphics, rotated: sheet("wheel", 16, {line_length: 2, filename: undefined,
    filenames: ["w1.png", "w2.png"], lines_per_file: 4})}, cannon_base_pictures: graphics, cannon_barrel_pictures: graphics});
  const {sheets, gaps} = vehicleCells(prototype);
  assert.deepEqual(gaps, []);
  assert.deepEqual(sheets.map(s => [s.path, s.part, s.role, s.cells.length]), [["wheels.rotated", "wheels", "body", 16], ["wheels.sloped", "wheels", "body", 24],
    ["pictures.rotated", "body", "body", 8], ["pictures.sloped", "body", "body", 24], ["cannon_barrel_pictures.rotated", "cannon-barrel", "body", 8],
    ["cannon_barrel_pictures.sloped", "cannon-barrel", "body", 24], ["cannon_base_pictures.rotated", "cannon-base", "body", 8],
    ["cannon_base_pictures.sloped", "cannon-base", "body", 24]]);
  for (const {cells} of sheets) assert.equal(new Set(cells.map(cell => JSON.stringify(cell))).size, cells.length);
  const byPath = new Map(sheets.map(s => [s.path, s]));
  let compared = 0;
  const same = options => {
    for (const {path, part, picture: {index, count}, filename, region} of vehiclePicture(prototype, options).layers) {
      assert.deepEqual([byPath.get(path).part, byPath.get(path).cells.length, byPath.get(path).cells[index]], [part, count, {filename, region}]);
      compared++;
    }
  };
  for (let i = 0; i <= 200; i++) same({orientation: i / 200});
  for (const slope of [-0.15, 0.1]) for (const orientation of [0, 0.25, 0.5, 0.75]) same({orientation, slope, wheels: [{slope, height: 0}, {slope: 0, height: 0}]});
  // Between the four main directions only the body is known.
  assert.equal(compared, 196 + (5 + 8) * 5);
});

test("a mod's vehicle with other sizes, scales and shapes of values is placed by its own values", () => {
  const {layers, gaps, bounds} = vehiclePicture({name: "odd", joint_distance: 6.5, wheels: {rotated: {layers: [
    sheet("wheel", 100, {scale: undefined, width: 10, height: 6, shift: {x: 0.5, y: -0.25}, line_length: 0}), {layers: [sheet("hub", 4, {tint: {r: 1, a: 0.5}})]}]}},
  pictures: {rotated: sheet("body", 3, {scale: 0.3, width: 41, height: 21})}}, {orientation: 0.25, pixelsPerTile: 32});
  assert.deepEqual(gaps, []);
  assert.deepEqual(layers.map(l => [l.path, l.picture.index]), [["wheels.rotated.layers[0]", 75], ["wheels.rotated.layers[1].layers[0]", 3],
    ["wheels.rotated.layers[0]", 25], ["wheels.rotated.layers[1].layers[0]", 1], ["pictures.rotated", 0]]);
  near(layers[0].shift, [3.75, -0.5]);
  assert.deepEqual([layers[0].x, layers[0].y, layers[0].width, layers[0].height, layers[1].tint], [115, -19, 10, 6, [1, 0, 0, 0.5]]);
  assert.deepEqual([layers[4].x, layers[4].width, layers[4].height], [-6, 12, 6]);
  assert.deepEqual(bounds, {width: 245, height: 22, anchorX: 120, anchorY: 19});
});

test("a missing or unusable part is named, and the others are still drawn", () => {
  const cases = [
    [undefined, [["pictures", "missing-graphics"]], 0], [{}, [["pictures", "missing-graphics"]], 0],
    [train({pictures: {}}), [["pictures", "missing-graphics"]], 0],
    [train({joint_distance: undefined}), [["wheels", "invalid-geometry"]], 1],
    [train({wheels: undefined}), [], 1],
    [train({wheels: {}}), [["wheels.rotated", "missing-graphics"]], 1],
    [train({wheels: "wheel.png"}), [["wheels", "unsupported-group"]], 1],
    [train({wheels: {rotated: {layers: []}}}), [["wheels.rotated.layers", "empty-layers"]], 1],
    [train({wheels: {rotated: {layers: [7, sheet("a", 8)]}}}), [["wheels.rotated.layers[0]", "unsupported-layer"]], 3],
    [train({pictures: {rotated: sheet("body", undefined)}}), [["pictures.rotated", "invalid-geometry"]], 2],
    [train({pictures: {rotated: sheet("body", 8, {counterclockwise: true})}}), [["pictures.rotated", "unsupported-layout"]], 2],
    [train({pictures: {rotated: sheet("body", 8, {filename: undefined, stripes: [{filename: "a.png", width_in_frames: 1}]})}}), [["pictures.rotated", "unsupported-layout"]], 2],
    ...[{blend_mode: "additive"}, {premul_alpha: false}, {invert_colors: true}, {apply_special_effect: true}, {flags: ["mask"]}]
      .map(effect => [train({pictures: {rotated: sheet("body", 8, effect)}}), [["pictures.rotated", "unsupported-effect"]], 2]),
    [train({pictures: {rotated: sheet("body", 8, {flags: ["mask"], apply_runtime_tint: true, premul_alpha: true})}}), [], 3],
    [train({pictures: {rotated: sheet("body", 8, {shift: ["a", 0]})}}), [["pictures.rotated", "invalid-transform"]], 2],
    [train({pictures: {rotated: sheet("body", 8, {tint: {r: "red"}})}}), [["pictures.rotated", "invalid-tint"]], 2],
    [train({pictures: {rotated: sheet("body", 8), slope_angle_between_frames: 0}}), [], 3],
    [train({snow_pictures: {rotated: sheet("snow", 8)}}), [["snow_pictures", "unsupported-artwork"]], 3],
  ];
  for (const [prototype, gaps, count] of cases) {
    const result = vehiclePicture(prototype);
    assert.deepEqual(result.gaps.map(({path, reason}) => [path, reason]), gaps);
    assert.equal(result.layers.length, count, JSON.stringify(gaps));
    assert.equal(result.bounds === null, count === 0);
    for (const {reason} of result.gaps) assert.ok(vehicleGapReasons.includes(reason), reason);
    for (const {part} of result.layers) assert.ok(vehicleParts.includes(part), part);
  }
  assert.deepEqual(vehicleCells({}), {sheets: [], gaps: []});
  assert.deepEqual(vehicleCells(train({wheels: {rotated: sheet("wheel", undefined)}})).gaps, [{path: "wheels.rotated", reason: "invalid-geometry"}]);
  // Broken parts without a file name are named as in the picture, and not taken for parts that aren't there.
  for (const wheels of [7, {rotated: 7}, {rotated: sheet("wheel", 8, {filename: undefined})}, {rotated: sheet("wheel", 8, {filename: 5})}]) {
    const {gaps} = vehicleCells(train({wheels}));
    assert.equal(gaps.length, 1, JSON.stringify(wheels));
    assert.deepEqual(gaps, vehiclePicture(train({wheels}), {orientation: 0.25}).gaps);
  }
});

test("a hundred thousand broken layers are named without holding up the program", () => {
  const prototype = train({pictures: {rotated: {layers: Array(100_000).fill({filename: "a.png"})}}}), start = performance.now();
  assert.equal(vehiclePicture(prototype).gaps.length, 100_000);
  assert.equal(vehicleCells(prototype).gaps.length, 100_000);
  assert.ok(performance.now() - start < 5000);
});

test("art that isn't part of the picture is listed with its reason", () => {
  const {excluded, gaps} = vehiclePicture(train({icon: "icon.png", horizontal_doors: {layers: [sheet("door", 1)]}, water_reflection: {pictures: sheet("water", 1)},
    front_light: [{picture: {filename: "cone.png"}}], minimap_representation: {filename: "map.png"},
    pictures: {rotated: {layers: [sheet("body", 8)], filename: "old.png"}, sloped: sheet("slope", 8)}}));
  assert.deepEqual(gaps, []);
  assert.deepEqual(excluded, [{path: "pictures.rotated.filename", reason: "ignored"}, {path: "pictures.sloped", reason: "orientation"},
    {path: "icon", reason: "icon"}, {path: "minimap_representation", reason: "interface"}, {path: "water_reflection", reason: "reflection"},
    {path: "front_light", reason: "light-source"}, {path: "horizontal_doors", reason: "activity"}]);
});

test("a train on a raised track has the same picture in the raised layers", () => {
  const without = ({layers}) => layers.map(layer => ({...layer, renderLayer: undefined}));
  const ground = vehiclePicture(train()), raised = vehiclePicture(train(), {elevated: true});
  assert.deepEqual(without(raised), without(ground));
  assert.deepEqual(raised.layers.map(l => l.renderLayer), ["elevated-lower-object", "elevated-lower-object", "elevated-object"]);
});

test("a refused option is named instead of being guessed", () => {
  const cases = [[{orientation: 1.01}, "orientation", "invalid-orientation"], [{orientation: -0.1}, "orientation", "invalid-orientation"],
    [{orientation: NaN}, "orientation", "invalid-orientation"], [{slope: 0.8}, "slope", "invalid-slope"], [{slope: "0"}, "slope", "invalid-slope"],
    [{wheels: [{slope: 0, height: 0}]}, "wheels", "invalid-slope"], [{wheels: [{slope: 0}, {slope: 0, height: 0}]}, "wheels", "invalid-slope"],
    [{elevated: 1}, "elevated", "invalid-flag"], [{pixelsPerTile: 0}, "pixelsPerTile", "invalid-pixels-per-tile"], [{roles: ["shade"]}, "roles", "invalid-roles"],
    [{direction: 4}, "direction", "unknown-option"], [null, "options", "invalid-options"]];
  for (const [options, path, reason] of cases) {
    assert.deepEqual(vehiclePicture(train(), options), {layers: [], bounds: null, gaps: [{path, reason}], excluded: []});
  }
});
