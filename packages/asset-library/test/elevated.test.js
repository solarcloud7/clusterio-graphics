import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {
  deckPictures, elevatedRuleVersion, fenceSections, rampFenceEnd, selectDeck,
  selectTransition, transitionDirection, transitionPictures,
} from "@solarcloud7/clusterio-asset-library/rails/elevated";

const straight = "elevated-straight-rail";
const clear = () => false;
const both = [true, true];
const first = (front, back) => ({mode: "first-draw", earlier: [front, back]});
const curveA = "elevated-curved-rail-a", curveB = "elevated-curved-rail-b";
const nearby = (...tracks) => (...query) => tracks.some(track => track.every((v, i) => v === query[i]));

test("first draw uses earlier connections and the full neighbourhood independently", () => {
  const line = first(true, false);
  assert.deepEqual(fenceSections(straight, 0, [false, true], clear, first(false, false)), [[], []]);
  assert.deepEqual(fenceSections(straight, 0, both, clear, line), [["end"], ["end"]]);
  assert.deepEqual(fenceSections(straight, 0, both, clear), [["body"], ["body"]]);
  assert.deepEqual(fenceSections(straight, 0, both, clear, {mode: "settled"}), [["body"], ["body"]]);
  for (const type of [curveA, "elevated-half-diagonal-rail"]) {
    assert.deepEqual(fenceSections(type, 2, both, clear, first(false, true)),
      [["end", "body"], ["end", "body"]]);
  }
  assert.deepEqual(fenceSections(curveA, 6, both, nearby([curveA, 0, 0, 4]), line), [[], ["body", "end"]]);
  assert.deepEqual(fenceSections(straight, 4, both, nearby([straight, 0, 2, 4]), first(false, true)), [["end"], []]);
  assert.deepEqual(fenceSections(curveB, 0, [true, false], nearby([straight, 2, 2, 0]), first(false, false)),
    [["end", "short"], ["end", "end"]]);
});

test("first draw keeps crossing clearance and turnout geometry on extended tracks", () => {
  for (const d of [0, 4]) for (const distance of [-2, 0, 2]) {
    const has = nearby([straight, d ? distance : 0, d ? 0 : distance, 4 - d]);
    const drawn = first(d === 0, d === 4);
    assert.deepEqual(fenceSections(straight, d, both, has, drawn),
      distance > 0 ? [["short"], ["short"]] : [[], []]);
    const cap = distance > 0 ? "short" : "shortOpposite";
    assert.deepEqual(fenceSections(straight, d, both, has), distance ? [[cap], [cap]] : [[], []]);
  }
  const through = nearby([straight, 2, 0, 0]);
  assert.deepEqual(fenceSections(curveB, 0, [false, false], through, first(false, false)),
    [[], ["end", "end"]]);
  assert.deepEqual(fenceSections(curveB, 0, [false, false], through), [[], ["end", "end"]]);
  const branch = nearby([curveA, 0, 5, 0], [curveB, -2, 0, 0]);
  assert.deepEqual(fenceSections(straight, 0, both, branch, first(true, false)), [["short"], ["end"]]);
  assert.deepEqual(fenceSections(straight, 0, both, branch), [["short"], ["body"]]);
});

test("one prepared deck serves both modes without changing a saved strip", () => {
  const part = {end: [[0], [1]], body: [[2], [3]]};
  const deck = {layers: [[4], [5], [6], [7]], sides: [[part], [part]]};
  const settled = selectDeck(deck, straight, 0, both, clear);
  const preview = selectDeck(deck, straight, 0, both, clear, first(true, false));
  assert.deepEqual(preview, {...settled, fence: [0, 0], foreground: [1, 1]});
  assert.deepEqual(selectDeck(deck, straight, 0, both, clear), settled);
  assert.deepEqual(settled.fence, [2, 2]);
  assert.equal(selectDeck(deck, straight, 0, both, () => undefined, first(true, false)), undefined);
});

test("missing or contradictory first-draw evidence cannot silently select settled art", () => {
  const connected = [true, false];
  const ramp = {type: "rail-ramp", fences: {2: {}, 4: {}}};
  for (const invalid of [null, {}, {mode: "other"}, {mode: "first-draw"}, first(true, undefined),
    first(1, false), first(false, true), {mode: "first-draw", earlier: [true, false, true]}]) {
    assert.equal(fenceSections(straight, 0, connected, clear, invalid), undefined);
    assert.equal(selectTransition(ramp, connected, invalid), undefined);
    assert.equal(rampFenceEnd(connected, invalid), undefined);
  }
  for (const unknown of [undefined, [true, null], [false]]) {
    assert.equal(fenceSections(straight, 0, unknown, clear, first(false, false)), undefined);
    assert.equal(selectTransition(ramp, unknown, first(false, false)), undefined);
  }
  assert.deepEqual(selectTransition({type: "rail-support", object: [1]}, undefined, {mode: "first-draw"}),
    {object: [1]});
});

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
  // The east-facing ramp joins both tracks. Only the downhill track has drawn.
  assert.deepEqual(selectTransition(state, both, first(true, false)), {path: ["path0"], upper: [],
    object: ["base0"], high: [], rear: ["pathUpper", "A40"], near: ["B40", "B4Upper"], front: [], back: []});
  assert.equal(rampFenceEnd(both, first(true, false)), 4);
  assert.equal(rampFenceEnd(both, first(false, true)), 2);
  assert.equal(rampFenceEnd(both), 2);
  assert.deepEqual(selectTransition(state, both), selectTransition(state, both, first(false, true)));
  assert.deepEqual(selectTransition(state, [false, true], first(false, false)).front, ["front12"]);
  assert.deepEqual(selectTransition(state, [false, true], first(false, false)).back, []);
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
