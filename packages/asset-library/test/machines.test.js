import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (id, options) => ({filename: id + ".png", width: 12, height: 16, scale: 0.5, ...options});
const machine = graphics_set => ({name: "renamed", graphics_set});
const working = animation => ({always_draw: true, animation});
const names = result => result.layers.map(part => part.filename);

test("a visual serving as a fog mask does not paint the body twice", () => {
  const prototype = machine({animation: sprite("body"), working_visualisations: [
    {...working(sprite("body")), fog_mask: {falloff: 1}},
    {...working(sprite("side")), east_fog_mask: {falloff: 1}},
  ]});
  assert.deepEqual(names(machinePicture(prototype)), ["body.png", "side.png"]);
  const east = machinePicture(prototype, {direction: 4});
  assert.deepEqual(names(east), ["body.png"]);
  assert.deepEqual(east.excluded.map(e => e.reason), ["fog-mask", "fog-mask"]);
});

test("named visuals are optional until an application selects them", () => {
  const prototype = machine({animation: sprite("main"), working_visualisations: [
    {...working(sprite("option")), enabled_by_name: true, name: "custom"},
  ]});
  assert.deepEqual(machinePicture(prototype).excluded,
    [{path: "graphics_set.working_visualisations[0]", reason: "named-visual"}]);
  assert.deepEqual(names(machinePicture(prototype, {enabledVisuals: ["custom"]})), ["main.png", "option.png"]);
  for (const enabledVisuals of ["customized", 1, [false]]) {
    assert.deepEqual(machinePicture(prototype, {enabledVisuals}).gaps,
      [{path: "enabledVisuals", reason: "invalid-visuals"}]);
  }
});

test("names and sound metadata cannot become accidental artwork", () => {
  const prototype = {...machine({animation: sprite("body")}), name: "odd.png",
    mined_sound: {switch_vibration_data: {filename: "__core__/sound/event.bnvib"}}};
  assert.deepEqual(machinePicture(prototype).gaps, []);
});

test("a sequence spans stripe rectangles and reports a missing physical cell", () => {
  const body = machine({animation: {size: [8, 10], frame_count: 5, frame_sequence: [4, 1, 5],
    stripes: [{filename: "a.png", width_in_frames: 2, height_in_frames: 1},
      {filename: "b.png", width_in_frames: 1, height_in_frames: 2, x: 3, y: 2}]}});
  const first = machinePicture(body).layers[0];
  assert.equal(first.filename, "b.png");
  assert.deepEqual(first.rect, {x: 3, y: 12, width: 8, height: 10});
  assert.equal(machinePicture(body, {frame: 1}).layers[0].filename, "a.png");
  assert.equal(machinePicture(body, {frame: 2}).gaps[0].reason, "invalid-stripes");
});

test("a successful body cannot hide a separate assembly or unfamiliar prototype artwork", () => {
  const prototype = {...machine({animation: sprite("body")}), crane: {unknown: sprite("arm")},
    base_day_sprite: sprite("platform"), other_art: [{detail: sprite("extra")}],
    water_reflection: {pictures: sprite("water")}, working_sound: {sound: {filename: "running.ogg"}}};
  const result = machinePicture(prototype);
  const paths = [...result.layers, ...result.excluded, ...result.gaps].map(part => part.path);
  for (const field of ["crane", "base_day_sprite", "other_art", "water_reflection"]) {
    assert.ok(paths.some(p => p === field || p.startsWith(field + ".")), field);
  }
  assert.ok(result.gaps.some(g => g.path === "other_art"));
  assert.ok(!paths.some(p => p.startsWith("working_sound")));
  assert.ok(names(result).includes("body.png"));
});

test("an unsupported direct field is visible even without a graphics set", () => {
  const result = machinePicture({picture: sprite("body"), extra_layer_picture: sprite("unknown")});
  assert.deepEqual(names(result), ["body.png"]);
  assert.deepEqual(result.gaps, [{path: "extra_layer_picture", reason: "unsupported-artwork"}]);
  assert.ok(machinePicture({unknown: sprite("other")}).gaps.some(g => g.path === "unknown"));
});

test("exempting pipes cannot hide other source art and a new texture field is explicit", () => {
  const prototype = {...machine({animation: sprite("body"), unusual: "other.png"}),
    energy_source: {fluid_box: {pipe_covers: sprite("cover")}, panel: sprite("panel")}};
  const result = machinePicture(prototype);
  assert.deepEqual(result.excluded, [{path: "energy_source.fluid_box", reason: "connections"}]);
  assert.deepEqual(result.gaps.map(g => g.path).sort(), ["energy_source.panel", "graphics_set.unusual"]);
});

test("flipped artwork is explicitly selected and never invented by reversing a regular sprite", () => {
  const prototype = {...machine({animation: sprite("regular")}),
    graphics_set_flipped: {animation: {west: sprite("reverse", {shift: [-1, 0]})}}};
  assert.deepEqual(machinePicture(prototype).excluded, [{path: "graphics_set_flipped", reason: "orientation"}]);
  const result = machinePicture(prototype, {direction: 12, flipped: true});
  assert.deepEqual(names(result), ["reverse.png"]);
  assert.deepEqual(result.layers[0].shift, [-1, 0]);
  assert.deepEqual(result.excluded, [{path: "graphics_set", reason: "orientation"}]);
  for (const options of [{wet: true, flipped: true}, {flipped: true}]) {
    const missing = machinePicture(machine({animation: sprite("ordinary")}), options);
    assert.deepEqual(missing.layers, []);
    assert.equal(missing.gaps[0].reason, "missing-graphics");
  }
});

test("directional body and recipe mask retain independent frame crops and a common origin", () => {
  const body = machine({animation: {
    north: sprite("north"),
    east: {layers: [sprite("shadow", {draw_as_shadow: true}), sprite("shell", {shift: [0.5, -0.25]})]},
  }, working_visualisations: [
    {always_draw: true, east_position: {x: -0.5, y: 0.25}, apply_recipe_tint: "primary",
      east_animation: sprite("fluid", {position: [2, 3], frame_count: 4, line_length: 2, tint_as_overlay: true})},
    {animation: sprite("smoke")},
  ]});
  const result = machinePicture(body, {direction: 4, frame: 3});
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(names(result), ["shell.png", "fluid.png"]);
  assert.deepEqual(result.excluded.map(e => e.reason), ["direction", "shadow", "activity"]);
  const [shell, mask] = result.layers;
  assert.deepEqual([shell.frame, shell.x, shell.y, shell.width, shell.height], [0, 26, -24, 12, 16]);
  assert.deepEqual(mask.rect, {x: 14, y: 19, width: 12, height: 16});
  assert.equal(mask.recipeTint, "primary");
  assert.equal(mask.tintAsOverlay, true);
  assert.deepEqual([mask.x, mask.y], [-38, 8]);
  assert.deepEqual(result.bounds, {width: 76, height: 48, anchorX: 38, anchorY: 24});
  assert.deepEqual(names(machinePicture(body, {direction: 4, roles: ["body", "shadow"]})),
    ["shadow.png", "shell.png", "fluid.png"]);
  // A four-way animation falls back to north. An east-only visual is specific to east.
  assert.deepEqual(names(machinePicture(body, {direction: 12})), ["north.png"]);
});

test("a state filter selects every matching structural part, independent of declaration order", () => {
  const prototype = machine({idle_animation: sprite("base"), states: [{name: "rest"}, {name: "turn"}],
    working_visualisations: [
      {...working(sprite("turn", {filename: undefined, filenames: ["a.png", "b.png"],
        lines_per_file: 2, line_length: 3, frame_count: 9})), draw_in_states: ["turn"]},
      {...working(sprite("rest")), draw_in_states: ["rest"]},
      {...working(sprite("lock")), draw_when_state_filter_matches: false, draw_in_states: ["turn"]},
      working(sprite("rail")),
    ]});
  assert.deepEqual(names(machinePicture(prototype)), ["base.png", "rest.png", "lock.png", "rail.png"]);
  const result = machinePicture(prototype, {state: "turn", frame: 7});
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(names(result), ["base.png", "b.png", "rail.png"]);
  assert.deepEqual(result.layers[1].rect, {x: 12, y: 0, width: 12, height: 16});
  assert.equal(machinePicture(prototype, {state: "other"}).gaps[0].reason, "invalid-state");
});

test("drill machinery uses authored positions, first waypoint, stopped wheels and one-based sequence", () => {
  const graphics = {animation: sprite("gantry"), shift_animation_waypoints: {south: [[0, -0.25], [0, 1]]},
    shift_animation_waypoint_stop_duration: 8,
    working_visualisations: [
      {...working(sprite("track")), animated_shift: true, enabled_in_animated_shift_during_waypoint_stop: false},
      {...working(sprite("carriage", {shift: [0.5, -1], line_length: 6,
        frame_count: 18, frame_sequence: [18, 2]})), animated_shift: true, south_position: [-0.5, 0.125]},
      {always_draw: true, north_animation: sprite("north-only")},
      {always_draw: true, light: {size: 4}},
    ]};
  const pick = machinePicture(machine(graphics), {direction: 8});
  assert.deepEqual(pick.gaps, []);
  assert.deepEqual(names(pick), ["gantry.png", "carriage.png"]);
  assert.deepEqual(pick.layers[1].shift, [0, -1.125]);
  assert.deepEqual(pick.layers[1].rect, {x: 60, y: 32, width: 12, height: 16});
  assert.equal(pick.layers[1].y, -80);
  assert.deepEqual(pick.excluded.map(e => e.reason), ["transition", "direction", "light-source"]);
  assert.equal(machinePicture(machine(graphics), {direction: 8, waypoint: 1}).layers[1].y, 0);
  assert.equal(machinePicture(machine(graphics), {direction: 8, waypoint: 2}).gaps[0].reason, "invalid-waypoint");
  const wet = machinePicture({...machine(graphics), wet_mining_graphics_set: {animation: sprite("wet")}}, {wet: true});
  assert.deepEqual(names(wet), ["wet.png"]);
});

test("a structure keeps authored placement and order hints without any port or pipe geometry", () => {
  const prototype = {...machine({structure: {layers: [sprite("casing"), sprite("glow", {draw_as_glow: true})]},
    connections_graphics: [{pictures: sprite("port")}], working_light_pictures: sprite("lamp"),
    working_visualisations: [{...working(sprite("under")), secondary_draw_order: -1, west_secondary_draw_order: -2}]}),
    fluid_boxes: [{pipe_covers: {west: sprite("cover")}}]};
  const result = machinePicture(prototype, {direction: 12, resolution: 1});
  assert.deepEqual(result.gaps, []);
  assert.deepEqual(names(result), ["under.png", "casing.png", "glow.png"]);
  assert.equal(result.layers[0].secondaryDrawOrder, -2);
  assert.deepEqual(result.bounds, {width: 6, height: 8, anchorX: 3, anchorY: 4});
});

test("a visual-only mod can reuse one generated sheet at the same shift with distinct cells", () => {
  const pixels = [[1, 2, 3, 4], [5, 6, 7, 8]];
  const cell = x => working({filename: "grid.png", size: [2, 2], x});
  const prototype = machine({working_visualisations: [cell(2), cell(0)]});
  const a = machinePicture(prototype);
  assert.deepEqual(a.gaps, []);
  assert.deepEqual(a, machinePicture({...prototype, name: "unrelated"}));
  assert.deepEqual(a.layers.map(({rect: r}) => pixels.slice(r.y, r.y + r.height).map(row => row.slice(r.x, r.x + r.width))),
    [[[3, 4], [7, 8]], [[1, 2], [5, 6]]]);
});

test("chosen animation, render layer and mask inputs remain separate from recipe and activity decisions", () => {
  const set = {render_layer: "lower-object", idle_animation: sprite("idle"), animation: sprite("active"),
    working_visualisations: [working(sprite("team", {flags: ["mask"], apply_runtime_tint: true})),
      {always_draw: true, animation: sprite("lamp"), apply_tint: "status"}]};
  assert.deepEqual(names(machinePicture(machine(set))), ["idle.png", "team.png", "lamp.png"]);
  const active = machinePicture(machine(set), {active: true});
  assert.deepEqual(names(active), ["active.png", "team.png", "lamp.png"]);
  assert.equal(active.layers[0].renderLayer, "lower-object");
  assert.equal(active.layers[1].runtimeTint, true);
  assert.equal(active.layers[2].applyTint, "status");
  const both = machinePicture(machine({...set, always_draw_idle_animation: true}), {active: true});
  assert.deepEqual(names(both), ["idle.png", "active.png", "team.png", "lamp.png"]);
});

test("new graphics groups and mixed layouts cannot silently pass beside a valid body", () => {
  const prototype = machine({structure: sprite("body"), extra_art: {layers: [sprite("part")]},
    integration_patch: sprite("floor"), animation: {north: sprite("only"), layers: [sprite("other")]},
    working_visualisations: [{...working(sprite("dynamic")), enabled_by_name: true},
      {...working(sprite("ground")), mining_drill_scorch_mark: true}]});
  const result = machinePicture(prototype);
  assert.deepEqual(names(result), ["body.png"]);
  assert.deepEqual(result.gaps.map(g => g.path).sort(), ["graphics_set.animation", "graphics_set.extra_art",
    "graphics_set.working_visualisations[0]"]);
  assert.deepEqual(result.excluded.map(e => e.reason).sort(), ["ground-effect", "ground-effect"]);
});

test("each unsupported structural layer is located and valid siblings survive without icon substitution", () => {
  const prototype = {...machine({picture: [{render_layer: "higher-object-above", layers: [
    sprite("ok"), {stripes: []}, sprite("rotated", {direction_count: 8}), sprite("opaque", {blend_mode: "additive"}),
    sprite("bad", {shift: [NaN, 0]}), sprite("bad-sequence", {frame_sequence: [0]}), {}, null,
  ]}], working_visualisations: [{always_draw: true, unknown: {}}]}), icon: "fallback.png"};
  const result = machinePicture(prototype);
  assert.deepEqual(names(result), ["ok.png"]);
  assert.equal(result.layers[0].renderLayer, "higher-object-above");
  assert.deepEqual(result.gaps.map(g => g.path), [
    ...Array.from({length: 7}, (_, i) => "graphics_set.picture[0].layers[" + (i + 1) + "]"),
    "graphics_set.working_visualisations[0]",
  ]);
  for (const value of [{icon: "fallback.png"}, machine({animation: {east: sprite("east")}}),
    machine({animation: sprite("invalid", {width: 0})})]) {
    const missing = machinePicture(value);
    assert.ok(missing.gaps.length);
    assert.deepEqual(missing.layers, []);
    assert.equal(missing.bounds, null);
  }
  for (const options of [{direction: 1}, {resolution: 0}, {frame: -1}]) {
    const bad = machinePicture(prototype, options);
    assert.ok(bad.gaps.length);
    assert.deepEqual(bad.layers, []);
  }
});

test("an empty table of states means none, and a state is refused where none exists", () => {
  const visual = {...working(sprite("part")), draw_in_states: ["turn"]};
  for (const states of [{}, []]) {
    const prototype = machine({animation: sprite("body"), states, working_visualisations: [visual]});
    assert.deepEqual(names(machinePicture(prototype)), ["body.png", "part.png"]);
    assert.deepEqual(machinePicture(prototype).gaps, []);
    assert.deepEqual(machinePicture(prototype, {state: "turn"}).gaps, [{path: "state", reason: "invalid-state"}]);
  }
  assert.deepEqual(machinePicture(machine({animation: sprite("body"), states: [{}]})).gaps, [{path: "graphics_set.states", reason: "invalid-state"}]);
});
