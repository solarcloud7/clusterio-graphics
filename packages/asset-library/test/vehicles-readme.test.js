import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";
import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const guide = /## Locomotives and wagons offline([^]*?)\n## /.exec(read("../README.md"))[1];

test("the example in the README draws the wheels of a whole train first, and names what is missing", t => {
  const [first, second, ...rest] = /```js\n([^]*?)```/.exec(guide)[1].split("\n");
  assert.deepEqual([first, second], ['import {drawingOrder} from "@solarcloud7/clusterio-asset-library/machines";',
    'import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";']);
  const drawTrain = new Function("drawingOrder", "rampWheels", "vehiclePicture", rest.join("\n").replace("export function", "return function"))(drawingOrder, rampWheels, vehiclePicture);
  const warn = t.mock.method(console, "warn", () => {});
  const sheet = (id, direction_count, more) => ({filename: id + ".png", size: 32, line_length: 8, direction_count, ...more});
  const wagon = (id, more) => ({joint_distance: 4, wheels: {rotated: sheet(id + "-wheel", 8), sloped: sheet(id + "-ramp-wheel", 160)},
    pictures: {rotated: {layers: [sheet(id, 8), sheet(id + "-mask", 8, {apply_runtime_tint: true})]}}, ...more});
  const drawn = [], draw = ({filename, picture: {index}}, x, y, color) => drawn.push([filename, index, x, y, color]);
  const red = [1, 0, 0, 1], level = {orientation: 0.25, slope: 0, height: 0};
  // The game draws the first wagon two tiles higher. It still sorts by where it stands, so it stays in front.
  drawTrain([{prototype: wagon("a"), position: {x: 10, y: 5}, drawData: {...level, position: {x: 10, y: 3}}, color: red},
    {prototype: wagon("b", {plow: sheet("plow", 8)}), position: {x: 3, y: 5}, drawData: {...level, position: {x: 3, y: 5}}, color: red}], draw);
  assert.deepEqual(drawn, [["b-wheel.png", 6, 288, 272, undefined], ["b-wheel.png", 2, 32, 272, undefined],
    ["a-wheel.png", 6, 736, 144, undefined], ["a-wheel.png", 2, 480, 144, undefined],
    ["b.png", 2, 160, 288, undefined], ["b-mask.png", 2, 160, 288, red], ["a.png", 2, 608, 160, undefined], ["a-mask.png", 2, 608, 160, red]]);
  assert.deepEqual(warn.mock.calls.map(({arguments: [, ...what]}) => what), [["plow", "unsupported-artwork"]]);
  drawn.length = 0;
  drawTrain([{prototype: wagon("a"), position: {x: 0, y: 1.5}, drawData: {position: {x: 0, y: 0}, orientation: 0.25, slope: 0.29, height: 1.5}, color: red}], draw);
  assert.deepEqual(drawn.map(([filename]) => filename), ["a-ramp-wheel.png", "a-ramp-wheel.png"]);
  assert.ok(drawn[0][3] < drawn[1][3], "the front is higher");
  assert.deepEqual(warn.mock.calls.at(-1).arguments.slice(1), ["pictures.sloped", "missing-slope-art"]);
});

test("the README describes every option and part of a vehicle picture", () => {
  const types = read("../vehicles/index.d.ts");
  const options = [.../interface VehicleOptions \{([^]*?)\n\}/.exec(types)[1].matchAll(/^  (\w+)\?:/gm)].map(([, name]) => name);
  const parts = [.../vehicleParts: readonly \[([^\]]*)\]/.exec(types)[1].matchAll(/"([\w-]+)"/g)].map(([, name]) => name);
  assert.ok(options.length > 5 && parts.length > 5);
  assert.deepEqual([...options, ...parts].filter(name => !guide.includes("`" + name + "`")), []);
});
