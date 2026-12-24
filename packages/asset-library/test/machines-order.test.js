import test from "node:test";
import assert from "node:assert/strict";
import {machinePicture, renderLayers} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = (id, options) => ({filename: id + ".png", size: 8, ...options});
const order = (prototype, options) => machinePicture(prototype, options).layers.map(({filename}) => filename.replace(".png", ""));
const always = (animation, options) => ({always_draw: true, animation, ...options});

test("the base of a pumpjack is drawn before its horsehead, though the prototype lists it later", () => {
  const pumpjack = {type: "mining-drill", graphics_set: {animation: sprite("horsehead"),
    working_visualisations: [always(sprite("base"), {secondary_draw_order: -1})]}};
  assert.deepEqual(order(pumpjack), ["base", "horsehead"]);
});

test("the parts of a wet drill follow their secondary order for the direction, and equal ones the prototype", () => {
  const drill = {type: "mining-drill", graphics_set: {}, wet_mining_graphics_set: {animation: sprite("frame"), working_visualisations: [
    always(sprite("front"), {secondary_draw_order: 48}), always(sprite("window"), {secondary_draw_order: -47}),
    always(sprite("back"), {secondary_draw_order: -49}), always(sprite("lamp")),
    always(sprite("side"), {secondary_draw_order: 50, east_secondary_draw_order: -48})]}};
  assert.deepEqual(order(drill, {wet: true}), ["back", "window", "frame", "lamp", "front", "side"]);
  assert.deepEqual(order(drill, {wet: true, direction: 4}), ["back", "side", "window", "frame", "lamp", "front"]);
});

test("the sockets of a beacon lie between its base and its mast, whatever their secondary order", () => {
  const beacon = {type: "beacon", graphics_set: {animation_list: [{animation: sprite("mast")},
    {render_layer: "floor-mechanics", secondary_draw_order: 9, animation: sprite("base")}],
    module_visualisations: [{use_for_empty_slots: true, slots: [[{has_empty_slot: true, render_layer: "lower-object-above-shadow", pictures: sprite("cap")},
      {has_empty_slot: true, render_layer: "lower-object", secondary_draw_order: 5, pictures: sprite("socket")}]]}]}};
  assert.deepEqual(order(beacon), ["base", "socket", "cap", "mast"]);
});

test("a render layer that Factorio doesn't have is a gap, and its position isn't guessed", () => {
  const machine = {graphics_set: {animation: sprite("body"), working_visualisations: [always(sprite("odd"), {render_layer: "objects"})]}};
  const {gaps} = machinePicture(machine);
  assert.deepEqual(order(machine), ["body"]);
  assert.deepEqual(gaps, [{path: "graphics_set.working_visualisations[0].animation", reason: "unsupported-render-layer"}]);
  assert.equal(new Set(renderLayers).size, renderLayers.length);
  assert.ok(renderLayers.indexOf("lower-object") < renderLayers.indexOf("object"));
});
