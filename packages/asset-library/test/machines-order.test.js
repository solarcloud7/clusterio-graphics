import test from "node:test";
import assert from "node:assert/strict";
import {drawingOrder, machinePicture, renderLayers} from "@solarcloud7/clusterio-asset-library/machines";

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

const part = (name, x, y, layer) => ({name, x, y, layer: {renderLayer: "object", ...layer}});
// Whatever order the parts come in, the result is the same.
function scene(...parts) {
  const sorted = parts.toSorted(drawingOrder).map(({name}) => name);
  assert.deepEqual(parts.toReversed().sort(drawingOrder).map(({name}) => name), sorted);
  return sorted;
}

test("the parts of a map follow the render layer, then the south, then the east, then the secondary order", () => {
  assert.deepEqual(scene(part("wire", 0, -9, {renderLayer: "wires"}), part("body", 0, 9), part("rail", 0, 99, {renderLayer: "rail-metal"})), ["rail", "body", "wire"]);
  assert.deepEqual(scene(part("south", -9, 1), part("north", 9, 0, {secondaryDrawOrder: 99})), ["north", "south"]);
  assert.deepEqual(scene(part("east", 1, 0), part("west", 0, 0, {secondaryDrawOrder: 99})), ["west", "east"]);
  assert.deepEqual(scene(part("over", 0, 0, {secondaryDrawOrder: 1}), part("body", 0, 0), part("under", 0, 0, {secondaryDrawOrder: -1})), ["under", "body", "over"]);
  const same = [part("first", 0, 0), part("second", 0, 0)];
  assert.deepEqual(same.toSorted(drawingOrder), same);
});

test("rails and signals of both levels lie on the same scale as the other parts", () => {
  const layers = ["rail-stone-path-lower", "rail-stone-path", "rail-tie", "rail-chain-signal-metal", "rail-screw", "rail-metal", "floor-mechanics", "object",
    "elevated-rail-stone-path-lower", "elevated-rail-stone-path", "elevated-rail-tie", "elevated-rail-screw", "elevated-rail-metal", "elevated-rail-above-metal", "elevated-object"];
  assert.deepEqual(scene(...layers.map((renderLayer, i) => part(renderLayer, -i, -i, {renderLayer}))), layers);
});

test("a machine lies between the pipes around it, and its covers between the pipes beside them", () => {
  const machine = {type: "assembling-machine", graphics_set: {animation: sprite("body")}, fluid_boxes: [{
    pipe_covers: {north: sprite("north cover"), east: sprite("east cover"), south: sprite("south cover"), west: sprite("west cover")},
    pipe_connections: [{direction: 0, position: [0, -1]}, {direction: 8, position: [0, 1]}]}]};
  const {layers} = machinePicture(machine, {connections: {"fluid_boxes[0].pipe_connections[0]": "open", "fluid_boxes[0].pipe_connections[1]": "open"}});
  const pipes = [part("pipe north-west", 9, 18), part("pipe west", 8, 20), part("pipe east", 12, 20), part("pipe south-west", 9, 22)];
  assert.deepEqual(scene(...layers.map(layer => ({name: layer.filename.replace(".png", ""), x: 10, y: 20, layer})), ...pipes),
    ["pipe north-west", "north cover", "pipe west", "body", "pipe east", "pipe south-west", "south cover"]);
});

test("a part without a known render layer throws instead of landing anywhere", () => {
  for (const layer of [{renderLayer: "objects"}, {renderLayer: undefined}]) {
    assert.throws(() => drawingOrder(part("a", 0, 0), part("b", 0, 0, layer)), {name: "TypeError", message: /Unknown render layer/});
  }
});
