import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import Ajv from "ajv";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {beltFrame, beltParts} from "@solarcloud7/clusterio-asset-library/belts";
import {pipePicture, pipePictures} from "@solarcloud7/clusterio-asset-library/pipes";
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

async function run(binary, args, {cwd}) {
  await emitDump(cwd, {...prototypes(), "transport-belt": {slow: belt(), odd: belt({east_index: 4, south_index: 1, alternate: true}),
    lost: belt({animation_set: {...animation, filename: "__base__/none.png"}})},
  splitter: {split: belt()}, pipe: {pipe: {pictures}, broken: {pictures: broken}}});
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
  assert.deepEqual(rows.map(({type, name}) => type + "/" + name), ["transport-belt/slow", "transport-belt/odd", "splitter/split"]);
  assert.deepEqual(gaps.map(({name, reason}) => name + ": " + reason), ["lost: Missing original"]);
  const [slow, odd, split] = rows;
  assert.deepEqual(await slow.image.toPNG(), beltPixels, "The sheet is the game's own file");
  assert.deepEqual([slow.scale, slow.framesPerTick, slow.frames, slow.source.path], [0.5, 1, 2, sheet]);
  // Row and frame of each part, read from the pixels themselves.
  const drawn = (belt, state) => Promise.all(beltParts(belt, state).parts.map(({region}) => redAt(belt.image, region)));
  assert.deepEqual(await drawn(slow, {direction: 4, inputs: 0, outputs: 0}), [28, 0, 38]);
  assert.deepEqual(await drawn(slow, {direction: 8, shape: "right", inputs: 1, outputs: 1, frame: 1}), [23]);
  assert.deepEqual(await drawn(odd, {direction: 4, inputs: 1, outputs: 1, frame: beltFrame(odd, {tick: 5, x: 1})}), [7]);
  assert.equal(split.rows.east_to_north, undefined, "Only belts can curve");
});

test("each combination of connected sides has a pipe picture", async t => {
  const f = await setup(t), {rows: [pipe], gaps} = await (await f.connect().principal().snapshot()).getPipes();
  assert.deepEqual(gaps, [{type: "pipe", name: "broken", reason: "Missing original"}]);
  for (let i = 0; i < 16; i++) {
    const name = pipePicture({north: !!(i & 1), east: !!(i & 2), south: !!(i & 4), west: !!(i & 8)});
    const [layer] = pipe.pictures[name];
    assert.equal(await redAt(layer.image, layer.region), 100 + i, name);
    assert.deepEqual(layer.shift, [0, 0.5]);
  }
  assert.throws(() => pipePicture({north: true, east: false, south: false}), TypeError);
});

test("a second app, a restart and another pack add no work for a belt", async t => {
  const f = await setup(t);
  const belts = async client => (await (await client.principal().snapshot()).getBelts()).rows;
  const work = () => { const {storage, processing} = f.service.stats(); return {stored: storage.stored, ...processing}; };
  const first = f.connect(), [slow] = await belts(first);
  await slow.image.toPNG();
  const before = work();
  assert.deepEqual([before.decodes, before.crops, before.encodes], [0, 0, 0], "The original is passed on as it is");
  const [other] = await belts(f.connect());
  assert.deepEqual(await other.image.toPNG(), beltPixels);
  await f.service.select("default", {...f.spec, settings: settings(1)});
  const [changed] = await belts(first);
  assert.equal(changed.source.sha256, slow.source.sha256);
  assert.deepEqual(await changed.image.toPNG(), beltPixels);
  assert.deepEqual(work(), before);
  await f.restart();
  await (await belts(f.connect()))[0].image.toPNG();
  assert.deepEqual([work().stored, work().decodes, f.service.stats().definitions.runs], [0, 0, 0]);
});

test("both answers follow the published contract", async t => {
  const f = await setup(t), ajv = new Ajv({strictRequired: false})
    .addSchema(JSON.parse(await readFile(new URL("../../contracts/asset-service.v1.json", import.meta.url))), "api");
  const {revision} = await f.service.pointer("default");
  for (const kind of ["belts", "pipes"]) {
    const check = ajv.getSchema("api#/definitions/" + kind), answer = await f.service[kind](revision);
    assert.ok(check(answer), JSON.stringify(check.errors));
    assert.equal(check({...answer, rows: [{}]}), false);
  }
});
