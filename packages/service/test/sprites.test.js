import assert from "node:assert/strict";
import test from "node:test";
import {coverageStates, spriteLayers} from "../src/assets/sprites.js";

const sprite = {filename: "__base__/layers.png", width: 2, height: 3};

function plan(prototype, state) {
  const layers = [], gaps = [];
  spriteLayers(prototype, state, (role, path, layer) => layers.push({role, path, ...layer}),
    (role, path, reason) => gaps.push({role, path, reason}));
  return {layers, gaps};
}

test("empty direction placeholders do not create required states, real unsupported directions still report gaps", () => {
  const rail = {pictures: {render_layers: {metal: "rail-metal"}, south: {}, north: {
    metals: {...sprite, variation_count: 3, y: 3}}}};
  assert.equal([...coverageStates(rail)].length, 3);
  assert.throws(() => plan(rail, {direction: "south"}), /Unsupported/);
  const {layers} = plan(rail, {direction: "north", variation: 2});
  assert.deepEqual(layers[0].region, {left: 4, top: 3, width: 2, height: 3});
  assert.equal(layers[0].renderLayer, "rail-metal");
});

test("a rotated signal selects the alignment and color separately from the static track piece", () => {
  const alignment = Array.from({length: 192}, (_, i) => Math.floor(i / 12));
  const tracks = [...alignment];
  tracks[4 * 12 + 1] = 18;
  const signal = {elevated_picture_set: {structure_render_layer: "rail-above",
    structure_align_to_animation_index: alignment,
    structure: {...sprite, direction_count: 16, frame_count: 3, line_length: 3},
    signal_color_to_structure_frame_index: {green: 2, red: 0},
    rail_piece: {align_to_frame_index: tracks, render_layer: "rail-below",
      sprites: {...sprite, line_length: 9, frame_count: 20}}}};
  const state = {elevation: "elevated", color: "green", direction: "east"};
  const partial = plan(signal, state);
  assert.equal(partial.layers[0].role, "body");
  assert.equal(partial.gaps[0].role, "rail_piece");
  assert.match(partial.gaps[0].reason, /alignment/);
  const {layers} = plan(signal, {...state, alignment: 1});
  assert.equal(layers[0].renderLayer, "rail-below");
  assert.deepEqual(layers[0].region, {left: 0, top: 6, width: 2, height: 3});
  assert.deepEqual(layers[1].region, {left: 4, top: 12, width: 2, height: 3});
  assert.equal([...coverageStates(signal)].length, 34);
});

test("whole sprites retain verified layers and identify unsupported attachments", () => {
  const body = {render_layers: {}, north: {metals: sprite}};
  for (const endings of [["rail_endings"], ["front_rail_endings", "back_rail_endings"]]) {
    const pictures = {...body, ...Object.fromEntries(endings.map(key => [key, [sprite]]))};
    const {layers, gaps} = plan({pictures, fence_pictures: {north: sprite}}, {direction: 0});
    assert.deepEqual(layers.map(l => l.role), ["metals"]);
    assert.deepEqual(gaps.map(g => g.role).sort(), [...endings, "fence_pictures"].sort());
    for (const gap of gaps) assert.match(gap.reason, /Unsupported/);
  }
  const box = {pipe_covers: {north: sprite}, pipe_covers_frozen: {east: sprite}};
  const {layers, gaps} = plan({animation: {layers: [sprite, {...sprite, draw_as_shadow: true}]},
    fluid_boxes: [box, box]}, {});
  assert.deepEqual(layers.map(l => l.role), ["body", "shadow"]);
  assert.deepEqual(gaps.map(g => g.role), ["pipe_covers", "pipe_covers_frozen"]);
  assert.deepEqual(plan({picture: sprite}, {}).gaps, []);
});

test("a sprite that is a glow and a light is ordinary artwork, as everywhere in the library", () => {
  const flags = [{}, {draw_as_glow: true}, {draw_as_light: true}, {draw_as_glow: true, draw_as_light: true},
    {draw_as_shadow: true, draw_as_glow: true}];
  const {layers, gaps} = plan({animation: {layers: flags.map(flag => ({...sprite, ...flag}))}}, {});
  assert.deepEqual(layers.map(l => l.role), ["body", "body", "light", "body", "shadow"]);
  assert.deepEqual(gaps, []);
});
