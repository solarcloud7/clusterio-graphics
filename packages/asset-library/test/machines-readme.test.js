import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const sprite = options => ({filename: "a.png", size: 8, ...options});
const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replaceAll("\r\n", "\n");

test("the example in the README returns a tight picture and names what is missing", t => {
  const [, code] = /## Machine bodies offline[^]*?```js\n([^]*?)```/.exec(read("../README.md"));
  const [line, ...rest] = code.split("\n");
  assert.equal(line, 'import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";');
  const drawMachine = new Function("machinePicture", rest.join("\n").replace("export function", "return function"))(machinePicture);
  const warn = t.mock.method(console, "warn", () => {});
  const drawn = [], draw = ({filename, rect, tint}, x, y) => drawn.push([filename, rect.x, tint, x, y]);
  const animation = {north: sprite(), east: {layers: [sprite({x: 8, shift: [-1, 0]}), sprite({filename: "b.png", tint: [1, 0, 0]})]}};
  assert.deepEqual(drawMachine({graphics_set: {animation}, panel: sprite()}, draw), {width: 80, height: 16});
  assert.deepEqual(drawn, [["a.png", 8, [1, 1, 1, 1], 0, 0], ["b.png", 0, [1, 0, 0, 1], 64, 0]]);
  assert.deepEqual(warn.mock.calls.map(({arguments: [, ...what]}) => what), [["panel", "unsupported-artwork"]]);
  assert.equal(drawMachine({}, draw), undefined);
});

test("the README describes every option of a machine picture", () => {
  const options = [.../interface MachineOptions \{([^]*?)\n\}/.exec(read("../machines/index.d.ts"))[1].matchAll(/^  (\w+)\?:/gm)].map(([, name]) => name);
  const guide = /## Machine bodies offline([^]*?)\n## /.exec(read("../README.md"))[1];
  assert.ok(options.length > 8);
  assert.deepEqual(options.filter(name => !guide.includes("`" + name)), []);
});
