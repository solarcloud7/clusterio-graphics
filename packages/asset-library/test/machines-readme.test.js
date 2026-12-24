import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {drawingOrder, machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = options => ({filename: "a.png", size: 8, ...options});
const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("the example in the README returns a tight picture and names what is missing", t => {
  const [, code] = /## Machine bodies offline[^]*?```js\n([^]*?)```/.exec(read("../README.md"));
  const [line, ...rest] = code.split("\n");
  assert.equal(line, 'import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";');
  const drawMachine = new Function("machinePicture", rest.join("\n").replace("export function", "return function"))(machinePicture);
  const warn = t.mock.method(console, "warn", () => {});
  const drawn = [], draw = ({filename, region, tint, blend}, x, y) => drawn.push([filename, region.left, tint, blend, x, y]);
  const animation = {north: sprite(), east: {layers: [sprite({x: 8, shift: [-1, 0]}), sprite({filename: "lamp.png", tint: [1, 0, 0], draw_as_glow: true, blend_mode: "additive"})]}};
  const working_visualisations = [{always_draw: true, secondary_draw_order: -1, animation: sprite({filename: "base.png"})},
    {always_draw: true, apply_tint: "status", animation: sprite({filename: "status.png", draw_as_glow: true})}];
  assert.deepEqual(drawMachine({graphics_set: {animation, working_visualisations}, panel: sprite()}, draw), {width: 80, height: 16});
  assert.deepEqual(drawn, [["base.png", 0, [1, 1, 1, 1], "normal", 64, 0], ["a.png", 8, [1, 1, 1, 1], "normal", 0, 0],
    ["lamp.png", 0, [1, 0, 0, 1], "additive", 64, 0]]);
  assert.deepEqual(warn.mock.calls.map(({arguments: [, ...what]}) => what), [["panel", "unsupported-artwork"],
    ["graphics_set.working_visualisations[1].animation", "status"]]);
  assert.equal(drawMachine({}, draw), undefined);
});

test("the README's example for pipe connections covers the open side and not the connected one", () => {
  const [, code] = /### Pipe connections[^]*?```js\n([^]*?)```/.exec(read("../README.md"));
  const [, ...rest] = code.split("\n");
  const connectedMachine = new Function("machinePicture", rest.join("\n").replace("export function", "return function"))(machinePicture);
  const covers = Object.fromEntries(["north", "east", "south", "west"].map(side => [side, sprite({filename: side + ".png"})]));
  const tank = {type: "storage-tank", pictures: {picture: sprite()}, fluid_box: {pipe_covers: covers,
    pipe_connections: [{direction: 0, position: [-1, -1]}, {direction: 4, position: [1, 1]}]}};
  // The tank faces east, so its connections lead east and south. A pipe is on the eastern one.
  const {layers, gaps} = connectedMachine(tank, {direction: 4}, (side, [x, y]) => side === "east" && x === 2 && y === -1);
  assert.deepEqual([layers.map(({filename}) => filename), gaps], [["a.png", "south.png"], []]);
});

test("the README's example for several entities draws the southern one last", () => {
  const [, code] = /### Draw several entities[^]*?```js\n([^]*?)```/.exec(read("../README.md"));
  const sortScene = new Function("drawingOrder", code.replace(/^import.*\n/, "").replace("export const sortScene =", "return"))(drawingOrder);
  const {layers} = machinePicture({graphics_set: {animation: sprite()}}), pipe = [{renderLayer: "object"}];
  assert.deepEqual(sortScene([{x: 0, y: 2, layers: pipe}, {x: 0, y: 0, layers}, {x: 0, y: -2, layers: pipe}]).map(({y}) => y), [-2, 0, 2]);
});

test("the README describes every option of a machine picture", () => {
  const options = [.../interface MachineOptions \{([^]*?)\n\}/.exec(read("../machines/index.d.ts"))[1].matchAll(/^  (\w+)\?:/gm)].map(([, name]) => name);
  const guide = /## Machine bodies offline([^]*?)\n## /.exec(read("../README.md"))[1];
  assert.ok(options.length > 8);
  assert.deepEqual(options.filter(name => !guide.includes("`" + name)), []);
});
