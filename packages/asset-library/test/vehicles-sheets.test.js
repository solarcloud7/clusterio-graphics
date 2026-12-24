import test from "node:test";
import assert from "node:assert/strict";
import {rotatedCell} from "@solarcloud7/clusterio-asset-library/vehicles";

const [width, height] = [3, 2];
const color = (direction, frame) => 1 + direction * 8 + frame;

// Paint sheets the way Factorio packs them. Each pixel says which direction and frame it belongs to.
function paint(cells) {
  const files = new Map();
  for (const [filename, column, row, value] of cells) {
    const file = files.get(filename) ?? files.set(filename, new Map()).get(filename);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      file.set((column * width + x) + "," + (row * height + y), value);
    }
  }
  return files;
}
const cut = (files, {filename, region: {left, top, width: w, height: h}}) => new Set(Array.from({length: w * h}, (_, i) =>
  files.get(filename)?.get((left + i % w) + "," + (top + Math.floor(i / w)))));

const directions = 12;
const layouts = {
  "one file with rows": {sprite: {filename: "a.png", line_length: 5}, cell: d => ["a.png", d % 5, Math.floor(d / 5)]},
  "one file with a single row": {sprite: {filename: "a.png", line_length: 0}, cell: d => ["a.png", d, 0]},
  "one file without a line length": {sprite: {filename: "a.png"}, cell: d => ["a.png", d, 0]},
  "several files": {sprite: {filenames: ["a.png", "b.png"], line_length: 2, lines_per_file: 4},
    cell: d => [d < 8 ? "a.png" : "b.png", d % 2, Math.floor(d % 8 / 2)]},
  "a size and a start inside the file": {sprite: {filename: "a.png", width: undefined, height: undefined, size: [width, height], line_length: 6,
    x: width, y: 2 * height}, cell: d => ["a.png", 1 + d % 6, 2 + Math.floor(d / 6)]},
  "stripes, each with some of the directions": {sprite: {stripes: [{filename: "a.png", width_in_frames: 1, height_in_frames: 7},
    {filename: "b.png", width_in_frames: 1, height_in_frames: 5}]}, cell: d => d < 7 ? ["a.png", 0, d] : ["b.png", 0, d - 7]},
};

for (const [name, {sprite, cell}] of Object.entries(layouts)) {
  test("each direction has its own picture in " + name, () => {
    const all = Array.from({length: directions}, (_, d) => d);
    const files = paint(all.map(d => [...cell(d), color(d, 0)]));
    for (const d of all) {
      const found = rotatedCell({width, height, direction_count: directions, ...sprite}, d);
      assert.deepEqual([...cut(files, found)], [color(d, 0)], name + " " + d);
    }
  });
}

test("the frames of a direction are beside each other in a sheet with rows", () => {
  const files = paint(Array.from({length: 12}, (_, i) => ["a.png", i % 4, Math.floor(i / 4), color(Math.floor(i / 3), i % 3)]));
  for (let d = 0; d < 4; d++) for (let f = 0; f < 3; f++) {
    const found = rotatedCell({filename: "a.png", width, height, direction_count: 4, frame_count: 3, line_length: 4}, d, f);
    assert.deepEqual([...cut(files, found)], [color(d, f)]);
  }
});

test("stripes side by side hold the frames, and the next ones further directions", () => {
  // As the base game's car: the first two files are the frames of the first directions.
  const stripes = [{filename: "a.png", width_in_frames: 1, height_in_frames: 3}, {filename: "b.png", width_in_frames: 2, height_in_frames: 3},
    {filename: "c.png", width_in_frames: 3, height_in_frames: 2, x: width}];
  const cells = [];
  for (let d = 0; d < 5; d++) for (let f = 0; f < 3; f++) {
    cells.push(d < 3 ? [f ? "b.png" : "a.png", f ? f - 1 : 0, d, color(d, f)] : ["c.png", 1 + f, d - 3, color(d, f)]);
  }
  const files = paint(cells), sprite = {width, height, direction_count: 5, frame_count: 3, stripes};
  for (let d = 0; d < 5; d++) for (let f = 0; f < 3; f++) assert.deepEqual([...cut(files, rotatedCell(sprite, d, f))], [color(d, f)]);
  for (const broken of [stripes.slice(0, 2), [...stripes, stripes[0]], [stripes[0], {...stripes[1], height_in_frames: 2}, stripes[2]],
    [{...stripes[0], filename: ""}], {}, [null]]) {
    assert.equal(rotatedCell({...sprite, stripes: broken}, 4), "invalid-stripes");
  }
});

test("a sheet that can't be read gives a reason instead of a picture", () => {
  const sprite = {filename: "a.png", width, height, direction_count: 4, line_length: 2};
  const cases = [
    [{...sprite, direction_count: undefined}, 0, "invalid-geometry"], [{...sprite, direction_count: 1.5}, 0, "invalid-geometry"],
    [{...sprite, width: undefined}, 0, "invalid-geometry"], [sprite, 4, "invalid-frame"], [sprite, -1, "invalid-frame"],
    [sprite, 0.5, "invalid-frame"], [{...sprite, counterclockwise: true}, 0, "unsupported-layout"],
    [{...sprite, frames: [{}]}, 0, "unsupported-layout"], [{...sprite, stripes: []}, 0, "unsupported-layout"],
    [{direction_count: 4, stripes: [{filename: "a.png", width_in_frames: 1}]}, 0, "invalid-geometry"],
    [{...sprite, filename: undefined, filenames: ["a.png"], lines_per_file: 2, slice: 1}, 0, "unsupported-files"],
  ];
  for (const [definition, direction, reason] of cases) assert.equal(rotatedCell(definition, direction), reason, JSON.stringify(definition));
});
