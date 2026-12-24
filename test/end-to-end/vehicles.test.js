import assert from "node:assert/strict";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import Ajv from "ajv";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {rampWheels, vehiclePicture, vehicleTypes} from "@solarcloud7/clusterio-asset-library/vehicles";
import {listen, openService} from "../../packages/service/src/index.js";
import {art, emitDump, image} from "../fixtures/installation.mjs";
import {prototypes, scenario} from "../fixtures/lifecycle.mjs";

// Each picture is one pixel, whose red says which one it is. The body starts at 0, the wheels at 100 and the ramp at 200.
const reds = {body: 0, wheel: 100, ramp: 200};
const sheet = (id, direction_count, more) => ({filename: "__base__/" + id + ".png", size: 1, direction_count, line_length: 4, ...more});
const wagon = more => ({joint_distance: 4, wheels: {rotated: sheet("wheel", 8), sloped: sheet("ramp", 32), slope_angle_between_frames: 10},
  pictures: {rotated: {layers: [sheet("body", 8), sheet("body", 8, {apply_runtime_tint: true, tint_as_overlay: true}), sheet("body", 8, {draw_as_shadow: true})]},
    sloped: sheet("ramp", 32), slope_angle_between_frames: 10}, ...more});
const vehicles = {
  locomotive: {plain: wagon(), lost: wagon({wheels: {rotated: sheet("gone", 8)}}), beyond: wagon({wheels: {rotated: sheet("wheel", 9)}, pictures: {rotated: {layers: [sheet("body", 8), sheet("wheel", 8)]}}}),
    short: wagon({wheels: {rotated: sheet("wheel", 8, {filename: undefined, filenames: ["__base__/wheel.png"], lines_per_file: 1})}}), bare: {joint_distance: 4}, huge: wagon({pictures: {rotated: sheet("body", 100_000)}})},
  // A mod's vehicle with its own artwork, and with artwork that the rule doesn't know.
  "cargo-wagon": {modded: {joint_distance: 6, pictures: {rotated: {filename: art, size: 1, direction_count: 1, back_equals_front: true}}, plow: sheet("body", 8)}},
  "fluid-wagon": {}, "artillery-wagon": {gun: wagon({cannon_base_pictures: {rotated: sheet("body", 8)}, cannon_base_height: 1})},
  "infinity-cargo-wagon": {endless: wagon()}, car: {car: wagon()},
};

async function setup(t, more = {}) {
  const f = await scenario(t);
  for (const [name, count] of [["body", 8], ["wheel", 8], ["ramp", 32]]) {
    await writeFile(join(f.client, "data/base/" + name + ".png"), image(Array.from({length: count}, (_, i) => reds[name] + i), 4));
  }
  const all = {...vehicles, locomotive: {...vehicles.locomotive, ...more}};
  const service = await openService({...f.options, run: (binary, args, {cwd}) => emitDump(cwd, {...prototypes(), ...all})});
  const http = await listen(service, {readToken: "read"}), client = AssetLibrary.connectService({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec);
  return {service, http, bytes: f.bytes, snapshot: await client.principal().snapshot()};
}

const byName = ({rows}) => Object.fromEntries(rows.map(row => [row.name, row]));
const redAt = async (picture, {left, top}) => (await picture.toRGBA())[(top * picture.width + left) * 4];

test("the service hands out the input of the rule, so its pictures are those without a service", async t => {
  const {service, snapshot} = await setup(t), answer = await snapshot.getVehicles(), found = byName(answer);
  assert.deepEqual(answer.rows.map(({type, name}) => type + "/" + name), ["locomotive/plain", "locomotive/lost", "locomotive/beyond", "locomotive/short", "locomotive/bare",
    "cargo-wagon/modded", "artillery-wagon/gun", "infinity-cargo-wagon/endless"]);
  for (const {type, name, prototype} of answer.rows) {
    assert.ok(vehicleTypes.includes(type));
    for (const orientation of [0, 0.25, 0.3, 0.5]) for (const slope of [0, 0.2, -0.2]) {
      const options = {orientation, slope, roles: ["body", "glow", "shadow"], wheels: slope ? [{slope, height: 0}, {slope: 0, height: 0}] : undefined};
      assert.deepEqual(vehiclePicture(prototype, options), vehiclePicture(vehicles[type][name], options));
    }
    assert.deepEqual(rampWheels(prototype, {orientation: 0, slope: 0.1, height: 0.3}), rampWheels(vehicles[type][name], {orientation: 0, slope: 0.1, height: 0.3}));
  }
  // Facing east, the wheels show their pictures 6 and 2, and the body its picture 2, once more as the mask.
  const {prototype, files} = found.plain, {layers} = vehiclePicture(prototype, {orientation: 0.25});
  assert.deepEqual(await Promise.all(layers.map(({filename, region}) => redAt(files[filename].image, region))), [106, 102, 2, 2]);
  assert.deepEqual([found.modded.files[art].source.path, found.modded.files[art].image.source], [art, "original"]);
  assert.deepEqual(vehiclePicture(found.modded.prototype).gaps, [{path: "plow", reason: "unsupported-artwork"}]);
  const {decodes, crops, encodes} = service.stats().processing;
  assert.deepEqual([decodes, crops, encodes], [0, 0, 0]);
});

test("a thousand moving trains need one request, and one download for each file", async t => {
  const {snapshot} = await setup(t), calls = t.mock.method(globalThis, "fetch"), {plain, endless} = byName(await snapshot.getVehicles());
  const images = new Set();
  for (let i = 0; i < 1000; i++) for (const {prototype, files} of [plain, endless]) {
    for (const {filename} of vehiclePicture(prototype, {orientation: i % 4 / 4}).layers) images.add(files[filename].image);
  }
  assert.equal(calls.mock.callCount(), 1);
  assert.equal(images.size, 4, "Two vehicles with a body and wheels each");
  await Promise.all([...images].map(picture => picture.toPNG()));
  assert.equal(calls.mock.callCount(), 1 + 2);
});

test("a definition without its file, or with a picture outside of it, is named beside what works", async t => {
  const {snapshot} = await setup(t), answer = await snapshot.getVehicles(), {plain, lost, beyond, short, bare} = byName(answer);
  assert.deepEqual([plain.gaps, Object.keys(plain.files)], [[], ["__base__/wheel.png", "__base__/ramp.png", "__base__/body.png"]]);
  assert.deepEqual([lost.gaps, Object.keys(lost.files)], [[{path: "wheels.rotated", reason: "missing-file"}], ["__base__/body.png", "__base__/ramp.png"]]);
  // The second layer is cut from the same file as the wheels, so it is named too and nothing disappears without a word.
  assert.deepEqual(beyond.gaps, [{path: "wheels.rotated", reason: "invalid-geometry"}, {path: "pictures.rotated.layers[1]", reason: "invalid-geometry"}]);
  assert.deepEqual(Object.keys(beyond.files), ["__base__/body.png"]);
  // Half of the pictures have no file in the definition, so the other half has a layer. It isn't dropped without a word.
  assert.deepEqual([short.gaps, Object.keys(short.files)], [[{path: "wheels.rotated", reason: "missing-file"}], ["__base__/body.png", "__base__/ramp.png"]]);
  assert.ok(vehiclePicture(short.prototype, {orientation: 0.25}).layers.some(({filename}) => !short.files[filename]));
  assert.deepEqual([bare.gaps, bare.files, vehiclePicture(bare.prototype).gaps], [[], {}, [{path: "pictures", reason: "missing-graphics"}]]);
  assert.deepEqual(answer.gaps, [{type: "locomotive", name: "huge", reason: "Too many pictures"}]);
});

test("the second file of a sheet is checked too, and the limit counts every picture that is read", async t => {
  const files = {filename: undefined, filenames: ["__base__/wheel.png", "__base__/gone.png"], lines_per_file: 1}, layers = count => Array(count).fill({filename: "__base__/body.png"});
  const {snapshot} = await setup(t, {split: wagon({wheels: {rotated: sheet("wheel", 8, files)}}), layered: {pictures: {rotated: {layers: layers(100_001)}}},
    most: {pictures: {rotated: sheet("body", 60_000), sloped: sheet("body", 40_000)}}, water: wagon({water_reflection: {pictures: sheet("body", 200_000)}})});
  const answer = await snapshot.getVehicles(), {split, most, water} = byName(answer);
  assert.deepEqual([split.gaps, Object.keys(split.files)], [[{path: "wheels.rotated", reason: "missing-file"}], ["__base__/wheel.png", "__base__/body.png", "__base__/ramp.png"]]);
  assert.deepEqual(water.gaps, []);
  assert.ok(most, "A hundred thousand pictures are allowed");
  assert.deepEqual(answer.gaps.map(({name}) => name), ["huge", "layered"]);
});

test("many vehicles let other requests have their turn", async t => {
  const {service, snapshot: {revision}} = await setup(t, Object.fromEntries(Array.from({length: 200}, (_, i) => ["more-" + i, wagon()])));
  let turns = 0, done = false;
  (function other() { turns++; if (!done) setImmediate(other); })();
  try { assert.equal((await service.vehicles(revision)).rows.length, 208); }
  finally { done = true; }
  assert.ok(turns >= 200, String(turns));
});

test("the answer is what the contract says", async t => {
  const {http, snapshot: {revision}} = await setup(t);
  const schema = JSON.parse(await readFile(new URL("../../contracts/asset-service.v1.json", import.meta.url)));
  const ajv = new Ajv({strictRequired: false, allowUnionTypes: true}).addSchema(schema, "api"), allows = ajv.getSchema("api#/definitions/vehicles");
  const reply = await fetch(http.url + "/v1/revisions/" + revision + "/vehicles", {headers: {authorization: "Bearer read"}});
  const answer = await reply.json();
  assert.equal(answer.rows.length, 8);
  assert.deepEqual(schema.definitions.vehicles.properties.rows.items.properties.type.enum, vehicleTypes);
  assert.ok(allows(answer), ajv.errorsText(allows.errors));
});

test("a service with other rules and an answer about another pack are told apart", async t => {
  const {snapshot} = await setup(t), real = fetch;
  for (const [change, expected] of [[{ruleVersion: 2}, {code: "INCOMPATIBLE_SERVICE"}], [{revision: "a".repeat(64)}, {status: 409}]]) {
    const {mock} = t.mock.method(globalThis, "fetch", async (...request) => Response.json({...await (await real(...request)).json(), ...change}));
    await assert.rejects(snapshot.getVehicles(), expected);
    mock.restore();
  }
});
