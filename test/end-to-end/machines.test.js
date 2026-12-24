import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {machinePicture, pictureBounds} from "@solarcloud7/clusterio-asset-library/machines";
import {listen, openService} from "../../packages/service/src/index.js";
import {emitDump, image} from "../fixtures/installation.mjs";
import {prototypes, scenario} from "../fixtures/lifecycle.mjs";

const sheet = "__base__/tank.png";
// Each frame is one pixel, whose red says which one it is: two bodies, then a cover for each side.
const pixels = image([1, 2, 10, 20, 30, 40]);
const covers = Object.fromEntries(["north", "east", "south", "west"].map((side, i) => [side, {filename: sheet, size: 1, x: i + 2}]));
const tank = extra => ({type: "storage-tank", pictures: {picture: {sheets: [{filename: sheet, size: 1, frames: 2}]}}, fluid_box: {pipe_covers: covers, ...extra,
  pipe_connections: [{direction: 0, position: [-1, -1]}, {direction: 4, position: [1, 1]}]}});
const tanks = {tank: tank(), lost: tank({pipe_covers: {...covers, north: {filename: "__base__/gone.png", size: 1}}}),
  beyond: tank({pipe_covers: {...covers, north: {filename: sheet, size: 1, x: 6}}})};

async function setup(t) {
  const f = await scenario(t);
  await writeFile(join(f.client, "data/base/tank.png"), pixels);
  const service = await openService({...f.options, run: (binary, args, {cwd}) => emitDump(cwd, {...prototypes(), "storage-tank": tanks})});
  const http = await listen(service, {readToken: "read"}), client = AssetLibrary.connectService({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec);
  return {service, snapshot: await client.principal().snapshot()};
}

const redAt = async (picture, {left, top}) => (await picture.toRGBA())[(top * picture.width + left) * 4];
const key = i => "fluid_box.pipe_connections[" + i + "]";
const query = (name, options) => ({type: "storage-tank", name, options});

test("the service gives the same answers as the library offline, with the pixels of each layer", async t => {
  const {service, snapshot} = await setup(t), queries = [];
  for (const direction of [0, 4, 8, 12]) for (const first of ["connected", "open", undefined]) {
    queries.push(query("tank", {direction, roles: ["body"], connections: {...first && {[key(0)]: first}, [key(1)]: "open"}}));
  }
  queries.push(query("tank"), query("tank", {flipped: true, connections: {}}), query("tank", {side: 4}));
  const answers = await snapshot.getMachines(queries);
  for (const [i, {type, name, layers, ...picture}] of answers.entries()) {
    const offline = JSON.parse(JSON.stringify(machinePicture(tanks[name], queries[i].options)));
    assert.deepEqual({layers: layers.map(({source, image, ...layer}) => layer), ...picture}, offline);
  }
  // Facing east, the tank shows its second body. Its open connections lead east and south.
  const {layers} = answers[4], found = await Promise.all(layers.map(({image, region}) => redAt(image, region)));
  assert.deepEqual(found, [20, 2, 30]);
  assert.deepEqual(await layers[0].image.toPNG(), pixels, "The sheet is the game's own file");
  const {decodes, crops, encodes} = service.stats().processing;
  assert.deepEqual([decodes, crops, encodes], [0, 0, 0]);
});

test("a missing file or frame and an unknown machine are gaps beside what works", async t => {
  const {snapshot} = await setup(t), connections = {[key(0)]: "open", [key(1)]: "open"};
  const [lost, beyond, none, type] = await snapshot.getMachines([query("lost", {connections}), query("beyond", {connections}), query("none"), {type: "toString", name: "name"}]);
  for (const [picture, reason] of [[lost, "missing-file"], [beyond, "invalid-geometry"]]) {
    assert.deepEqual(picture.gaps, [{path: "fluid_box.pipe_covers.north", reason}]);
    assert.deepEqual(await Promise.all(picture.layers.map(({image, region}) => redAt(image, region))), [1, 20]);
    // The space of the cover that is left out isn't counted.
    assert.deepEqual(picture.bounds, pictureBounds(picture.layers));
    assert.notDeepEqual(picture.bounds, machinePicture(tanks[picture.name], {connections}).bounds);
  }
  assert.deepEqual([none.layers, none.bounds, none.gaps], [[], null, [{path: "storage-tank.none", reason: "missing-prototype"}]]);
  assert.equal(type.gaps[0].reason, "missing-prototype");
});

test("any number of machines is asked for in groups, and keeps its order", async t => {
  const {snapshot} = await setup(t), queries = Array.from({length: 300}, (_, i) => query(i % 2 ? "tank" : "lost", {direction: i % 4 * 4, connections: {}}));
  const calls = t.mock.method(globalThis, "fetch"), answers = await snapshot.getMachines(queries);
  assert.equal(calls.mock.callCount(), 2);
  assert.deepEqual(answers.map(({name, connections: [{side}]}) => [name, side]), queries.map(({name}, i) => [name, ["north", "east", "south", "west"][i % 4]]));
  assert.deepEqual(await snapshot.getMachines([]), []);
  await assert.rejects(snapshot.getMachines({}), {code: "INVALID_ARGUMENT"});
});

test("one request takes 1 to 256 machines, and lets others have their turn", async t => {
  const {service, snapshot: {revision}} = await setup(t), many = count => Array.from({length: count}, () => query("tank"));
  for (const queries of [[], many(257), {}, null]) await assert.rejects(service.machines(revision, queries), {status: 400, message: "Invalid batch size"});
  for (const wrong of [{type: "storage-tank"}, {...query("tank"), name: "n".repeat(513)}, query("tank", [])]) {
    await assert.rejects(service.machines(revision, [wrong]), {status: 400});
  }
  let turns = 0, done = false;
  (function other() { turns++; if (!done) setImmediate(other); })();
  assert.equal((await service.machines(revision, many(256))).rows.length, 256);
  done = true;
  assert.ok(turns >= 256);
});

test("an older service and an answer to another question are told apart", async t => {
  const {snapshot} = await setup(t), real = fetch;
  for (const [change, expected] of [
    [() => Response.json({error: "Unknown service request"}, {status: 404}), {code: "INCOMPATIBLE_SERVICE"}],
    [() => Response.json({error: "Unknown revision"}, {status: 404}), {status: 404}],
    [body => Response.json({...body, revision: "a".repeat(64)}), {status: 409}], [body => Response.json({...body, rows: []}), {status: 409}],
    [body => Response.json({...body, rows: [{...body.rows[0], name: "other"}]}), {status: 409}],
  ]) {
    const {mock} = t.mock.method(globalThis, "fetch", async (...request) => change(await (await real(...request)).json()));
    await assert.rejects(snapshot.getMachines([query("tank")]), expected);
    mock.restore();
  }
});
