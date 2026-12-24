import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import Ajv from "ajv";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {beltFrame, beltParts} from "@solarcloud7/clusterio-asset-library/belts";
import {layerRoles, pipePicture, pipePictures} from "@solarcloud7/clusterio-asset-library/pipes";
import {listen, openService} from "../../packages/service/src/index.js";
import {emitDump, image} from "../fixtures/installation.mjs";
import {prototypes, scenario, settings} from "../fixtures/lifecycle.mjs";

const sheet = "__base__/belt.png", pipes = "__base__/pipes.png";
// Each frame is one pixel whose red says which row and frame it is.
const beltPixels = image(Array.from({length: 40}, (_, i) => i), 2), pipePixels = image(Array.from({length: 16}, (_, i) => 100 + i));
const animation = {filename: sheet, size: 1, scale: 0.5, frame_count: 2, direction_count: 20};
const belt = extra => ({speed: 0.03125, animation_speed_coefficient: 32, belt_animation_set: {animation_set: animation, ...extra}});
const pictures = Object.fromEntries(pipePictures.map((name, x) => [name, {filename: pipes, size: 1, x, shift: [0, 0.5]}]));
const broken = {...pictures, cross: {filename: "__base__/gone.png", size: 1}};
const {straight_vertical_single, ...incomplete} = pictures;
const layered = {...pictures, cross: {filename: "__base__/ignored.png", layers: [
  {filename: pipes, size: 1, x: 3, draw_as_shadow: true, draw_as_glow: true}, {filename: pipes, size: 1, position: [5, 0], x: 0, y: 0, scale: 0.25, tint: {r: 0.5}},
  {filename: pipes, size: 1, x: 6, draw_as_light: true, blend_mode: "additive"}, {filename: pipes, size: 1, x: 7, draw_as_glow: true, draw_as_light: true}]}};
// A colored mask over the sheet, with its own offset, position and fewer frames.
const masked = {filename: "__base__/ignored.png", layers: [animation,
  {filename: sheet, size: 1, scale: 1, shift: {x: 0.25, y: -1}, tint: {r: 1}, blend_mode: "additive", y: 1, line_length: 2,
    frame_count: 1, repeat_count: 2, direction_count: 20}]};
const refused = {backward: {run_mode: "backward"}, sequence: {frame_sequence: [1, 2]}, timed: {animation_speed: 2}, capped: {max_advance: 0.2}, small: {direction_count: 19},
  uneven: {layers: [animation, {...animation, frame_count: 1}]}, outside: {y: 1}, nested: {layers: [{...animation, layers: [animation]}]}};
const beyond = {...pictures, t_up: {filename: pipes, size: 1, x: 16}};

async function run(binary, args, {cwd}) {
  await emitDump(cwd, {...prototypes(), "transport-belt": {slow: belt(), odd: belt({east_index: 4, south_index: 1, alternate: true}),
    masked: belt({animation_set: masked}), bare: {speed: 1}, still: {...belt(), animation_speed_coefficient: undefined},
    ...Object.fromEntries(Object.entries(refused).map(([name, extra]) => [name, belt({animation_set: {...animation, ...extra}})])),
    single: belt({alternate: true, animation_set: {...animation, frame_count: 1}}), row: belt({east_index: 21}),
    lost: belt({animation_set: {...animation, filename: "__base__/none.png"}})},
  splitter: {split: belt()}, pipe: {pipe: {pictures}, broken: {pictures: broken}, incomplete: {pictures: incomplete}, beyond: {pictures: beyond}}, "infinity-pipe": {layered: {pictures: layered}}});
}

async function setup(t) {
  const f = await scenario(t);
  await writeFile(join(f.client, "data/base/belt.png"), beltPixels);
  await writeFile(join(f.client, "data/base/pipes.png"), pipePixels);
  let service, http;
  async function start() {
    service = await openService({...f.options, run});
    http = await listen(service, {readToken: "read", port: http ? Number(new URL(http.url).port) : 0});
  }
  async function stop() {
    await http.close();
    await service.close();
  }
  await start();
  t.after(stop);
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec);
  const connect = () => {
    const client = AssetLibrary.connectService({url: http.url, token: "read"});
    t.after(() => client.close());
    return client;
  };
  return {...f, connect, get service() { return service; }, async restart() { await stop(); await start(); }};
}

const redAt = async (picture, {left, top}) => (await picture.toRGBA())[(top * picture.width + left) * 4];

test("every belt comes with its original sheet, and each shape names its own pixels", async t => {
  const f = await setup(t), {rows, gaps} = await (await f.connect().principal().snapshot()).getBelts();
  assert.deepEqual(rows.map(({type, name}) => type + "/" + name),
    ["transport-belt/slow", "transport-belt/odd", "transport-belt/masked", "transport-belt/still", "splitter/split"]);
  assert.deepEqual(Object.fromEntries(gaps.map(({name, reason}) => [name, reason])), {
    bare: "Missing belt sheet", backward: "Unsupported belt animation", sequence: "Unsupported belt animation", timed: "Unsupported belt animation", capped: "Unsupported belt animation",
    small: "Invalid belt row", uneven: "Unequal belt layers", outside: "Frame outside original", nested: "Unsupported sprite definition",
    single: "Unsupported belt animation", row: "Invalid belt row", lost: "Missing original"});
  const [slow, odd, , still, split] = rows, [layer] = slow.layers;
  assert.deepEqual(await layer.image.toPNG(), beltPixels, "The sheet is the game's own file");
  assert.deepEqual([layer.scale, layer.source.path, slow.framesPerTick, slow.frames, slow.alternate], [0.5, sheet, 1, 2, false]);
  assert.equal(still.framesPerTick, 0.03125, "The factor is 1 unless the game says otherwise");
  // Row and frame of each part, read from the pixels themselves.
  const drawn = (belt, state) => Promise.all(beltParts(belt, state).parts.map(({layers: [{image, region}]}) => redAt(image, region)));
  assert.deepEqual(await drawn(slow, {direction: 4, inputs: 0, outputs: 0}), [28, 0, 38]);
  assert.deepEqual(await drawn(slow, {direction: 8, shape: "right", inputs: 1, outputs: 1, frame: 1}), [23]);
  // Each half has one frame here, so only the tile decides.
  assert.deepEqual(await Promise.all([0, 1].map(x => drawn(odd, {direction: 4, inputs: 1, outputs: 1, frame: beltFrame(odd, {tick: 4, x})}))), [[6], [7]]);
  assert.equal(split.rows.east_to_north, undefined, "Only belts can curve");
});

test("a belt with a colored mask keeps the color, place and frames of each layer", async t => {
  const f = await setup(t), {rows} = await (await f.connect().principal().snapshot()).getBelts();
  const belt = rows.find(({name}) => name === "masked"), [{layers: [base, mask]}] = beltParts(belt, {direction: 12, inputs: 1, outputs: 1, frame: 1}).parts;
  assert.deepEqual([base.tint, base.blend, base.shift, base.role], [[1, 1, 1, 1], "normal", [0, 0], "body"]);
  assert.deepEqual([mask.tint, mask.blend, mask.shift, mask.scale], [[1, 0, 0, 1], "additive", [0.25, -1], 1]);
  // West is the second row. The mask starts one pixel lower, has one frame and puts two rows beside each other.
  assert.deepEqual([await redAt(base.image, base.region), await redAt(mask.image, mask.region)], [3, 3]);
  assert.deepEqual(mask.region, {left: 1, top: 1, width: 1, height: 1});
});

test("each combination of connected sides has a pipe picture", async t => {
  const f = await setup(t), {rows: [pipe, layered], gaps} = await (await f.connect().principal().snapshot()).getPipes();
  assert.deepEqual(gaps, [{type: "pipe", name: "broken", reason: "Missing original"},
    {type: "pipe", name: "incomplete", reason: "Missing pipe picture straight_vertical_single"},
    {type: "pipe", name: "beyond", reason: "Frame outside original"}]);
  for (let i = 0; i < 16; i++) {
    const name = pipePicture({north: !!(i & 1), east: !!(i & 2), south: !!(i & 4), west: !!(i & 8)});
    const [layer] = pipe.pictures[name];
    assert.equal(await redAt(layer.image, layer.region), 100 + i, name);
    assert.deepEqual([layer.shift, layer.role], [[0, 0.5], "body"]);
  }
  const layers = layered.pictures.cross;
  assert.deepEqual(layers.map(({role}) => role), ["shadow", "body", "light", "glow"]);
  assert.deepEqual(await Promise.all(layers.map(({image, region}) => redAt(image, region))), [103, 105, 106, 107]);
  assert.deepEqual([layers[1].tint, layers[1].scale, layers[2].blend], [[0.5, 0, 0, 1], 0.25, "additive"]);
  assert.throws(() => pipePicture({north: true, east: false, south: false}), TypeError);
});

test("an older service, other rules and another revision are told apart", async t => {
  const f = await setup(t), snapshot = await f.connect().principal().snapshot(), real = fetch;
  const answering = change => t.mock.method(globalThis, "fetch", async (url, options) => {
    if (!/\/(belts|pipes)$/.test(url)) return real(url, options);
    return change instanceof Response ? change.clone() : Response.json({...await (await real(url, options)).json(), ...change});
  });
  for (const read of ["getBelts", "getPipes"]) for (const [change, expected] of [
    [Response.json({error: "Unknown service request"}, {status: 404}), {code: "INCOMPATIBLE_SERVICE"}],
    [Response.json({error: "Unknown revision"}, {status: 404}), {status: 404}],
    [{ruleVersion: 2}, {code: "INCOMPATIBLE_SERVICE"}], [{revision: "a".repeat(64)}, {status: 409}],
  ]) {
    const {mock} = answering(change);
    await assert.rejects(snapshot[read](), expected);
    mock.restore();
  }
});

test("a second app, a restart and another pack add no work for a belt", async t => {
  const f = await setup(t);
  const belts = async client => (await (await client.principal().snapshot()).getBelts()).rows;
  const work = () => { const {storage, processing} = f.service.stats(); return {stored: storage.stored, ...processing}; };
  const first = f.connect(), [slow] = await belts(first);
  await slow.layers[0].image.toPNG();
  const before = work();
  assert.deepEqual([before.decodes, before.crops, before.encodes], [0, 0, 0], "The original is passed on as it is");
  const [other] = await belts(f.connect());
  assert.deepEqual(await other.layers[0].image.toPNG(), beltPixels);
  await f.service.select("default", {...f.spec, settings: settings(1)});
  const [changed] = await belts(first);
  assert.equal(changed.layers[0].source.sha256, slow.layers[0].source.sha256);
  assert.deepEqual(await changed.layers[0].image.toPNG(), beltPixels);
  assert.deepEqual(work(), before);
  await f.restart();
  await (await belts(f.connect()))[0].layers[0].image.toPNG();
  assert.deepEqual([work().stored, work().decodes, f.service.stats().definitions.runs], [0, 0, 0]);
});

test("both answers follow the published contract", async t => {
  const f = await setup(t), ajv = new Ajv({strictRequired: false})
    .addSchema(JSON.parse(await readFile(new URL("../../contracts/asset-service.v1.json", import.meta.url))), "api");
  const {revision} = await f.service.pointer("default");
  assert.deepEqual(ajv.getSchema("api#/definitions/layerStyle").schema.properties.role.enum, layerRoles);
  for (const kind of ["belts", "pipes"]) {
    const check = ajv.getSchema("api#/definitions/" + kind), answer = await f.service[kind](revision);
    assert.ok(check(answer), JSON.stringify(check.errors));
    assert.equal(check({...answer, rows: [{}]}), false);
  }
});
