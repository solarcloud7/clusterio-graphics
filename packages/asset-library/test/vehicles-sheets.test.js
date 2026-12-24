import test from "node:test";
import assert from "node:assert/strict";
import {vehicleCells, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

const [width, height] = [3, 2];

// Paint sheets the way Factorio packs them. Each pixel says which direction it belongs to.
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
  "one file with the fields of an animation, which mean nothing here": {sprite: {filename: "a.png", line_length: 4, frame_count: 3, frame_sequence: [2],
    run_mode: "backward", slice: 2}, cell: d => ["a.png", d % 4, Math.floor(d / 4)]},
  "several files": {sprite: {filenames: ["a.png", "b.png"], line_length: 2, lines_per_file: 4, slice: 2},
    cell: d => [d < 8 ? "a.png" : "b.png", d % 2, Math.floor(d % 8 / 2)]},
  "a size and a start inside the file": {sprite: {filename: "a.png", width: undefined, height: undefined, size: [width, height], line_length: 6,
    x: width, y: 2 * height}, cell: d => ["a.png", 1 + d % 6, 2 + Math.floor(d / 6)]},
};
const train = rotated => ({joint_distance: 4, pictures: {rotated: {width, height, direction_count: directions, ...rotated}}});

for (const [name, {sprite, cell}] of Object.entries(layouts)) {
  test("each direction has its own picture in " + name, () => {
    const files = paint(Array.from({length: directions}, (_, d) => [...cell(d), d]));
    const {sheets: [{cells}], gaps} = vehicleCells(train(sprite));
    assert.deepEqual(gaps, []);
    assert.deepEqual(cells.map(found => [...cut(files, found)]), Array.from({length: directions}, (_, d) => [d]));
  });
}

test("a sheet that can't be read gives a reason instead of a picture", () => {
  const file = {filename: "a.png", line_length: 6};
  for (const [sprite, reason] of [[{...file, direction_count: undefined}, "invalid-geometry"], [{...file, direction_count: 1.5}, "invalid-geometry"],
    [{...file, width: undefined}, "invalid-geometry"], [{...file, size: 9}, "invalid-geometry"], [{...file, x: -1}, "invalid-origin"],
    [{...file, counterclockwise: true}, "unsupported-layout"], [{...file, frames: [{}]}, "unsupported-layout"],
    [{stripes: [{filename: "a.png", width_in_frames: 1}]}, "unsupported-layout"], [{filenames: ["a.png"], line_length: 6}, "unsupported-files"],
    [{filenames: ["a.png"], line_length: 6, lines_per_file: 1}, "missing-file"]]) {
    assert.deepEqual(vehicleCells(train(sprite)), {sheets: [], gaps: [{path: "pictures.rotated", reason}]}, JSON.stringify(sprite));
    assert.deepEqual(vehiclePicture(train(sprite), {orientation: 0.75}).gaps, [{path: "pictures.rotated", reason}], JSON.stringify(sprite));
  }
});
