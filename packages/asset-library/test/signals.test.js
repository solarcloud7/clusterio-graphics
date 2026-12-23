import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {signalRuleVersion, signalSites, signalAlignment, signalPictures, selectSignal}
  from "@solarcloud7/clusterio-asset-library/rails/signals";

const regular = "rail-signal", chain = "rail-chain-signal";
const housing = "floor-mechanics", metal = "rail-chain-signal-metal";
const low = "elevated-rail-stone-path-lower", mid = "elevated-rail-stone-path", high = "elevated-rail-screw";
const row = f => Array.from({length: 192}, (_, i) => f(i));
const at = {x: -1.5, y: -0.5, direction: 4, color: "red", turns: [1]};

function example(type, layer) {
  const piece = (render_layer, filename, n) => ({
    render_layer, sprites: {filename, frame_count: n, line_length: 7},
    align_to_frame_index: row(i => (i + 3) % n),
  });
  const isChain = type === chain;
  const base = {filename: "housing.png", frame_count: isChain ? 4 : 3, direction_count: 16};
  const set = {
    structure: {layers: [base, {...base, draw_as_light: true}]},
    structure_align_to_animation_index: row(i => Math.floor(i / 12)),
    structure_render_layer: layer ? mid : housing,
    signal_color_to_structure_frame_index: isChain
      ? {none: 0, red: 0, yellow: 1, green: 2, blue: 3} : {green: 0, yellow: 1, red: 2},
    rail_piece: piece(layer ? low : metal, "metal.png", 50),
  };
  if (layer && isChain) set.upper_rail_piece = piece(high, "upper.png", 52);
  return {type, name: type, [layer ? "elevated_picture_set" : "ground_picture_set"]: set};
}

const handle = ({index, layers}) => layers[0].filename + "/" + index;

test("direction-local offsets and absolute signal indices use the same geometry", () => {
  for (const [x, y, direction, turns, alignmentOffset0, alignmentIndex0] of [
    [-0.5, 1.5, 0, [0], 3, 3], [-0.5, 1.5, 0, [2], 11, 11],
    [-0.5, 1.5, 0, [0, 2, 1], 7, 7], [-0.5, -1.5, 15, [2], 9, 189],
    [1.5, -2.5, 7, [2], 11, 95], [2.5, 2.5, 4, [], 4, 52],
  ]) {
    assert.deepEqual(signalAlignment({x, y, direction, turns}), {alignmentOffset0, alignmentIndex0});
  }
  for (const change of [{x: NaN}, {y: 0.1}, {direction: -1}, {turns: undefined}, {turns: [3]}]) {
    assert.equal(signalAlignment({...at, ...change}), undefined);
  }
});

test("a daylight draw keeps visible layers and uses the right fallback width for an unwrapped sheet", async () => {
  const proto = example(chain, 0);
  const [body] = proto.ground_picture_set.structure.layers;
  proto.ground_picture_set.structure.layers = [
    {...body, line_length: 8}, {...body, draw_as_shadow: true}, {...body, draw_as_glow: true},
    {...body, filename: "paint.png", shift: [0.125, -1], tint: [0.5, 1, 0.75, 1]},
  ];
  const table = await signalPictures(chain, proto, 0, draw => draw);
  const [draw] = selectSignal(table, {...at, color: "green"})[housing];
  assert.deepEqual(draw.layers.map(s => s.filename), ["housing.png", "paint.png"]);
  assert.deepEqual(draw.layers[1].shift, [0.125, -1]);
  assert.deepEqual(draw.layers[1].tint, [0.5, 1, 0.75, 1]);
  assert.equal(draw.index, 18);
  assert.deepEqual(draw.layers.map(s => s.line_length ?? draw.columns), [8, 4]);
});

test("sites use both orientations per end and keep the physical layer and rail turn", () => {
  assert.equal(signalRuleVersion, 1);
  const sites = signalSites([[0, -1, 0, 0], [0, 1, 8, 0]]);
  assert.deepEqual(sites, [
    {x: -1.5, y: -0.5, direction: 0, layer: 0, turn: 1},
    {x: 1.5, y: -0.5, direction: 8, layer: 0, turn: 1},
    {x: 1.5, y: 0.5, direction: 8, layer: 0, turn: 1},
    {x: -1.5, y: 0.5, direction: 0, layer: 0, turn: 1},
  ]);
  const curve = signalSites([[0, 2, 8, 1], [-1, -3, 15, 1]]);
  assert.deepEqual(curve.map(s => s.turn), [0, 0, 2, 2]);
  assert.deepEqual(curve[2], {x: -1.5, y: -1.5, direction: 15, layer: 1, turn: 2});
  assert.deepEqual(signalSites([[0, 8, 8, 0], [0, -8, 0, 1]]).map(s => s.layer), [0, 0, 1, 1]);
  for (const ends of [undefined, [], [[0, 0, 0]], [[0, 0, 0, 0], [1, 0, 4, 0]],
    [[0, 0, 0, 0], [0, 1, 8, 2]]]) assert.equal(signalSites(ends), undefined);
});

test("offline frames follow the prototype's observed color, heading, parity and attachment", async () => {
  const source = await readFile(new URL("../rails/signals.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\b(import|require|Buffer|process|globalThis|fetch)\b|node:/);
  for (const type of [regular, chain]) for (const layer of [0, 1]) {
    const proto = example(type, layer), isChain = type === chain;
    const seen = new Set();
    const table = JSON.parse(JSON.stringify(await signalPictures(type, proto, layer, draw => {
      assert.deepEqual(draw.offset, [0, layer ? -3 : 0]);
      assert.equal(draw.layers.length, 1);
      assert.equal(draw.columns, draw.layers[0].line_length ?? draw.layers[0].frame_count);
      const id = handle(draw);
      assert.ok(!seen.has(id), "repeated render " + id);
      seen.add(id);
      return id;
    })));
    for (let direction = 0; direction < 16; direction++) for (const turns of [[0], [1], [2], [0, 2], []]) {
      for (const [i, color] of (isChain ? ["red", "yellow", "green", "blue"] : ["green", "yellow", "red"]).entries()) {
        const result = selectSignal(table, {...at, direction, turns, color});
        const alignment = direction * 12 + 4 * (turns.length === 1 ? turns[0] : 1) + 2;
        const expected = {[layer ? mid : housing]: ["housing.png/" + (direction * (isChain ? 4 : 3) + i)]};
        if (turns.length) {
          expected[layer ? low : metal] = ["metal.png/" + ((alignment + 3) % 50)];
          if (layer && isChain) expected[high] = ["upper.png/" + ((alignment + 3) % 52)];
        }
        assert.deepEqual(result, expected);
      }
    }
  }
});

test("a renamed mod changes art, shifts, rotations and live frame mappings", async () => {
  const prototype = example(chain, 1);
  prototype.name = "violet-chain";
  const set = prototype.elevated_picture_set;
  set.structure.layers[0].filename = "violet.png";
  set.structure_align_to_animation_index[54] = 11;
  set.signal_color_to_structure_frame_index.blue = 1;
  set.rail_piece.shifts = Array.from({length: 16}, (_, i) => [i / 16, 0.5]);
  set.rail_piece.align_to_frame_index[54] = 12;
  const table = await signalPictures(chain, prototype, 1, async draw => [handle(draw), draw.offset]);
  const result = selectSignal(table, {...at, color: "blue"});
  assert.deepEqual(result[mid], [["violet.png/45", [0, -3]]]);
  assert.deepEqual(result[low], [["metal.png/12", [0.25, -2.5]]]);
  assert.deepEqual(result[high], [["upper.png/5", [0, -3]]]);
});

test("unknown or stale state never defaults to a color or a detached signal", async () => {
  const table = await signalPictures(regular, example(regular, 0), 0, () => 0);
  assert.deepEqual(selectSignal(table, at), {[housing]: [0], [metal]: [0]});
  for (const change of [{turns: undefined}, {turns: [undefined]}, {turns: [1, -1]}, {color: undefined},
    {color: "blue"}, {color: "none"}, {color: "toString"}, {direction: 16}, {x: NaN}, {layer: 1}]) {
    assert.equal(selectSignal(table, {...at, ...change}), undefined);
  }
  for (const bad of [null, {}, {...table, version: 0}, {...table, handles: []}]) {
    assert.equal(selectSignal(bad, at), undefined);
  }
});

test("unsupported or incomplete picture layouts fail before serving a partial table", async () => {
  for (const change of [
    s => s.structure_align_to_animation_index.pop(),
    s => s.rail_piece.align_to_frame_index[191] = 50,
    s => s.signal_color_to_structure_frame_index.red = 3,
    s => s.structure_render_layer = "object",
    s => delete s.rail_piece,
  ]) {
    const proto = example(regular, 0);
    change(proto.ground_picture_set);
    await assert.rejects(signalPictures(regular, proto, 0, handle), RangeError);
  }
  await assert.rejects(signalPictures(regular, example(regular, 0), 0, () => undefined), RangeError);
});
