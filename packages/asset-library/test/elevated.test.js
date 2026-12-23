import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {
  deckPictures, elevatedRuleVersion, fenceSections, selectDeck,
  selectTransition, transitionDirection, transitionPictures,
} from "@solarcloud7/clusterio-asset-library/rails/elevated";

const straight = "elevated-straight-rail";
const clear = () => false;

test("offline module, unknown links and settled ends on a parallel track", async () => {
  const source = await readFile(new URL("../rails/elevated.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\b(import|require|Buffer|process|globalThis|fetch)\b|node:/);
  assert.equal(elevatedRuleVersion, 1);
  assert.equal(selectDeck({}, straight, 0, [true, undefined], clear), undefined);
  assert.equal(selectDeck({}, straight, 0, [true, true], () => undefined), undefined);
  assert.equal(fenceSections(straight, 1, [true, true], clear), undefined);
  assert.deepEqual(fenceSections(straight, 0, [true, true],
    (type, x, y, d) => type === straight && x === 2 && y === 0 && d === 0), [["body"], []]);
  assert.deepEqual(fenceSections(straight, 0, [true, false], clear), [["end"], ["end"]]);
  assert.deepEqual(fenceSections(straight, 0, [false, true], clear), [["opposite"], ["opposite"]]);
});

test("renamed curved deck takes two spatial columns and interleaves its upper strips", () => {
  const sheet = id => ({northeast: {id}});
  const side = id => ({
    fence: sheet(id), fence_upper: sheet(id + "U"),
    ends: [1, 2, 3, 4].map(n => sheet(id + n)), ends_upper: [1, 2, 3, 4].map(n => sheet(id + n + "U")),
  });
  const type = "elevated-curved-rail-b";
  const prototype = {name: "copper", fence_pictures: {segment_count: 4, side_A: side("A"), side_B: side("B")},
    pictures: {
      render_layers: {stone_path_lower: "elevated-rail-stone-path-lower", stone_path: "elevated-rail-stone-path",
        screw: "elevated-rail-screw", metal: "elevated-rail-metal",
        front_end: "elevated-rail-above-metal", back_end: "elevated-rail-above-metal"},
      northeast: {stone_path_background: {}, stone_path: {}, backplates: {}, metals: {variation_count: 1}},
    }};
  const frame = ({id}, col) => [id + "/" + col];
  const state = deckPictures(type, 2, prototype, frame);
  const result = selectDeck(state, type, 2, [false, false], clear);
  assert.deepEqual(result.fence, ["A4/1", "A4U/1", "A2/2", "A2U/2", "B4/1"]);
  assert.deepEqual(result.foreground, ["B4U/1", "B2/2", "B2U/2"]);
  for (const bad of [[], [0, 1]]) {
    assert.throws(() => deckPictures(type, 2, prototype, () => bad), /one frame/);
    state.sides[0][0].end[0] = bad;
    assert.equal(selectDeck(state, type, 2, [false, false], clear), undefined);
  }
  prototype.fence_pictures.segment_count = 6;
  assert.throws(() => deckPictures(type, 2, prototype, frame), /segments/);
});

test("incomplete saved decks decline selection, including missing segments and sparse pairs", () => {
  const part = {body: [[0], [1]]};
  const state = {layers: [[0], [1], [2], [3]], sides: [[part], [part]]};
  const draw = table => selectDeck(table, straight, 0, [true, true], clear);
  assert.deepEqual(draw(state).fence, [0, 0]);
  for (const sides of [undefined, [], [null], [[]], [[{}]], [[{body: new Array(2)}]], [[{body: ["a", "b"]}]]]) {
    assert.equal(draw({...state, sides}), undefined);
  }
  for (const layers of [undefined, [], new Array(4), [[0], [1], [], [3]]]) {
    assert.equal(draw({...state, layers}), undefined);
  }
});

test("ramp cuts, uphill seam, endpoints and passes around trains", async () => {
  const side = id => ({ends: [1, 2, 3, 4].map(n => ({east: {id: id + n}}))});
  const prototype = {name: "incline", fence_pictures: {side_A: side("A"), side_B: side("B")},
    pictures: {
      render_layers: {stone_path: "rail-screw", tie: "object", front_end: "rail-metal", back_end: "elevated-rail-screw"},
      secondary_render_layers: {stone_path: "elevated-rail-stone-path", metal: "elevated-higher-object"},
      slice_origin: {east: [0, -0.75]}, east: {stone_path: {id: "path"}, ties: {id: "base"}},
      front_rail_endings: {sheets: [{id: "front"}]}, back_rail_endings: {sheets: [{id: "back"}]},
    }};
  const state = await transitionPictures("rail-ramp", 4, prototype, ({layers: [{id}], cutY, index}) =>
    [[id + index], cutY === -0.75 ? [id + "Upper"] : []]);
  assert.deepEqual(state.ends, [[-8, 0, 12, 0], [8, 0, 4, 1]]);
  assert.equal(selectTransition(state), undefined);
  assert.deepEqual(selectTransition(state, [false, true]), {path: ["path0"], upper: [],
    object: ["base0"], high: [], rear: ["pathUpper", "A20"], near: ["B20", "B2Upper"], front: ["front12"], back: []});
  const downhill = selectTransition(state, [true, false]);
  assert.deepEqual(downhill.back, ["back4"]);
  assert.deepEqual(downhill.rear, ["pathUpper", "A40"]);
  assert.equal(transitionDirection("rail-ramp", 2), undefined);
});

test("support heading folds at eight, has no ends and omits cast shadows", async () => {
  const layers = [{direction_count: 8, back_equals_front: true}, {draw_as_shadow: true}];
  for (let d = 0; d < 16; d++) {
    const state = await transitionPictures("rail-support", d, {graphics_set: {structure: {layers}}}, draw => {
      assert.deepEqual(draw.layers, [layers[0]]);
      return [[draw.index], []];
    });
    assert.equal(state.ends, undefined);
    assert.deepEqual(selectTransition(state), {object: [d % 8]});
  }
});
