import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");
const guide = /## Locomotives and wagons offline([^]*?)\n## /.exec(read("../README.md"))[1];

test("the example in the README draws a wagon on level track and on a ramp, and names what is missing", t => {
  const [line, ...rest] = /```js\n([^]*?)```/.exec(guide)[1].split("\n");
  assert.equal(line, 'import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";');
  const drawVehicle = new Function("rampWheels", "vehiclePicture", rest.join("\n").replace("export function", "return function"))(rampWheels, vehiclePicture);
  const warn = t.mock.method(console, "warn", () => {});
  const sheet = (id, direction_count, more) => ({filename: id + ".png", size: 32, line_length: 8, direction_count, ...more});
  const prototype = {joint_distance: 4, wheels: {rotated: sheet("wheel", 8), sloped: sheet("ramp-wheel", 160)},
    pictures: {rotated: {layers: [sheet("body", 8), sheet("mask", 8, {apply_runtime_tint: true})]}}, plow: sheet("plow", 8)};
  let drawn = [];
  const draw = ({filename, picture: {index}, renderLayer}, x, y, color) => drawn.push([filename, index, renderLayer, x, y, color]);
  const red = [1, 0, 0, 1];
  drawVehicle(prototype, {position: {x: 10, y: 5}, orientation: 0.25, slope: 0, height: 3}, true, red, draw);
  assert.deepEqual(drawn, [["wheel.png", 6, "elevated-lower-object", 736, 272, undefined], ["wheel.png", 2, "elevated-lower-object", 480, 272, undefined],
    ["body.png", 2, "elevated-object", 608, 288, undefined], ["mask.png", 2, "elevated-object", 608, 288, red]]);
  assert.deepEqual(warn.mock.calls.map(({arguments: [, ...what]}) => what), [["plow", "unsupported-artwork"]]);
  drawn = [];
  drawVehicle(prototype, {position: {x: 0, y: 0}, orientation: 0.25, slope: 0.29, height: 1.5}, false, red, draw);
  assert.deepEqual(drawn.map(([filename]) => filename), ["ramp-wheel.png", "ramp-wheel.png"]);
  assert.ok(drawn[0][4] < drawn[1][4], "the front is higher");
  assert.deepEqual(warn.mock.calls.at(-2).arguments.slice(1), ["pictures.sloped", "missing-slope-art"]);
});

test("the README describes every option and part of a vehicle picture", () => {
  const types = read("../vehicles/index.d.ts");
  const options = [.../interface VehicleOptions \{([^]*?)\n\}/.exec(types)[1].matchAll(/^  (\w+)\?:/gm)].map(([, name]) => name);
  const parts = [.../vehicleParts: readonly \[([^\]]*)\]/.exec(types)[1].matchAll(/"([\w-]+)"/g)].map(([, name]) => name);
  assert.ok(options.length > 5 && parts.length > 5);
  assert.deepEqual([...options, ...parts].filter(name => !guide.includes("`" + name + "`")), []);
});
