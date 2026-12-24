import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (id, options) => ({filename: id + ".png", size: 2, scale: 0.5, ...options});
const beacon = graphics_set => ({type: "beacon", name: "renamed-tower", graphics_set});
const files = picture => picture.layers.map(layer => layer.filename);

test("animation list bodies default to visible even when idle playback is disabled", () => {
  const device = beacon({draw_animation_when_idle: false, animation_list: [
    {animation: {layers: [sprite("shell", {frame_count: 4, line_length: 2}),
      sprite("shadow", {draw_as_shadow: true})]}},
    {apply_tint: true, animation: sprite("glow", {draw_as_glow: true, blend_mode: "additive-soft"})},
  ]});
  const picture = machinePicture(device, {frame: 3});
  assert.deepEqual(picture.gaps, []);
  assert.deepEqual(files(picture), ["shell.png", "glow.png"]);
  assert.deepEqual(picture.layers[0].region, {left: 2, top: 2, width: 2, height: 2});
  assert.deepEqual(picture.excluded.map(item => item.reason), ["shadow"]);
  assert.deepEqual(files(machinePicture(device, {roles: ["body", "shadow"]})), ["shell.png", "shadow.png"]);
});

test("empty slot layers take the first variation independently of animation and installed-module tiers", () => {
  const sheet = Object.freeze(sprite("socket", {variation_count: 4, line_length: 4}));
  const device = beacon({animation_list: [
    {render_layer: "floor-mechanics", animation: sprite("base")},
    {always_draw: true, secondary_draw_order: 4, animation: sprite("mast")},
    {always_draw: false, animation: sprite("powered")},
  ], module_visualisations: [
    {art_style: "other", slots: [[{has_empty_slot: true, pictures: sprite("unused")}]]},
    {art_style: "custom", use_for_empty_slots: true, tier_offset: 2, slots: [
      [{render_layer: "lower-object", has_empty_slot: true, pictures: sheet},
        {pictures: sprite("occupied", {variation_count: 3})}],
      [{secondary_draw_order: -2, has_empty_slot: true, pictures: [sprite("empty"), sprite("full")]},
        {has_empty_slot: true, pictures: {sheet: {layers: [sheet, sprite("detail")]}}}],
    ]},
  ]});
  const picture = machinePicture(device, {frame: 3, active: true});
  assert.deepEqual(picture.gaps, []);
  assert.deepEqual(files(picture), ["base.png", "socket.png", "empty.png", "socket.png", "detail.png", "mast.png"]);
  assert.deepEqual(picture.layers.slice(0, 4).map(l => [l.renderLayer, l.secondaryDrawOrder]),
    [["floor-mechanics", 0], ["lower-object", 0], ["object", -2], ["object", 0]]);
  const pixels = [[1, 1, 2, 2, 3, 3, 4, 4], [1, 1, 2, 2, 3, 3, 4, 4]];
  for (const {region: {left: x, width}} of picture.layers.filter(l => l.filename === "socket.png")) {
    assert.deepEqual(pixels.map(row => row.slice(x, x + width)), [[1, 1], [1, 1]]);
  }
  assert.deepEqual(picture.excluded.map(item => item.path), ["graphics_set.animation_list[2]",
    "graphics_set.module_visualisations[0]", "graphics_set.module_visualisations[1].slots[0][1]",
    "graphics_set.module_visualisations[1].slots[1][0].pictures[1]"]);
});

test("malformed beacon entries and unfamiliar sibling art report their own gaps beside valid art", () => {
  const device = beacon({animation_list: [{animation: sprite("base"), extra: sprite("unknown")}, null, {}],
    module_visualisations: [{use_for_empty_slots: true, slots: [null, [
      {has_empty_slot: true, pictures: sprite("broken", {variation_count: 0})}, null,
    ]]}]});
  const result = machinePicture(device);
  assert.deepEqual(files(result), ["base.png"]);
  const group = "graphics_set.module_visualisations[0].slots";
  assert.deepEqual(result.gaps.map(g => g.path), ["graphics_set.animation_list[1]", "graphics_set.animation_list[2].animation",
    group + "[0]", group + "[1][0].pictures", group + "[1][1]",
    "graphics_set.animation_list[0].extra"]);
  for (const key of ["animation_list", "module_visualisations"]) {
    assert.equal(machinePicture(beacon({[key]: {}})).gaps[0].path, "graphics_set." + key);
  }
});

test("multiple styles claiming empty slots cannot silently stack competing artwork", () => {
  const style = id => ({art_style: id, use_for_empty_slots: true,
    slots: [[{has_empty_slot: true, pictures: sprite(id)}]]});
  const result = machinePicture(beacon({animation_list: [{animation: sprite("base")}],
    module_visualisations: [style("first"), style("second")]}));
  assert.deepEqual(files(result), ["base.png"]);
  assert.deepEqual(result.gaps, [{path: "graphics_set.module_visualisations", reason: "ambiguous-empty-style"}]);
});

test("named directional and fixed visuals select only requested outlets", () => {
  const named = {enabled_by_name: true, always_draw: true};
  for (const type of ["assembling-machine", "thruster"]) {
    const machine = {type, graphics_set: {animation: sprite("core"), working_visualisations: [
      {...named, name: "outlet", east_animation: sprite("east"), east_secondary_draw_order: -10},
      {...named, name: "inlet", animation: sprite("all")},
    ]}};
    const options = {direction: 4, enabledVisuals: ["outlet"]};
    assert.deepEqual(files(machinePicture(machine)), ["core.png"]);
    const east = machinePicture(machine, options);
    assert.deepEqual(files(east), ["east.png", "core.png"]);
    assert.equal(east.layers[0].secondaryDrawOrder, -10);
    assert.deepEqual(files(machinePicture(machine, {enabledVisuals: ["inlet"]})), ["core.png", "all.png"]);
  }
});

test("a striped working visual alone supplies the body across the last short sheet", () => {
  const body = {size: [2, 4], frame_count: 80, stripes: [
    {filename: "one.png", width_in_frames: 8, height_in_frames: 8},
    {filename: "two.png", width_in_frames: 8, height_in_frames: 2},
  ]};
  const machine = {type: "assembling-machine", graphics_set: {working_visualisations: [
    {always_draw: true, animation: body}, {animation: {...body, draw_as_glow: true}},
  ]}};
  for (const [frame, file, x, y] of [[63, "one.png", 14, 28], [64, "two.png", 0, 0], [79, "two.png", 14, 4]]) {
    const picture = machinePicture(machine, {frame});
    assert.deepEqual(picture.gaps, []);
    assert.deepEqual(files(picture), [file]);
    assert.deepEqual(picture.layers[0].region, {left: x, top: y, width: 2, height: 4});
  }
});
