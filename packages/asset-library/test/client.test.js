import assert from "node:assert/strict";
import {once} from "node:events";
import {createServer} from "node:http";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {image, sha} from "../../../test/fixtures/installation.mjs";
import {item} from "../../../test/fixtures/lifecycle.mjs";

test("client rejects a transfer with the wrong content digest and can retry", async t => {
  const revision = "a".repeat(64);
  let requests = 0;
  const server = createServer((request, response) => {
    if (request.url.includes("/images/")) {
      response.writeHead(200, {"content-type": "image/png"});
      response.end(image([++requests === 1 ? 1 : 2]));
    } else {
      const row = {revision, kind: "icon", type: "item", name: item.name, gaps: [], layers: [],
        image: {width: 1, height: 1, sha256: sha(image([2])), size: image([2]).length}};
      response.writeHead(200, {"content-type": "application/json"});
      response.end(JSON.stringify(request.method === "POST" ? [row] : {revision, name: "default", generation: "g"}));
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const client = await AssetLibrary.connect({url: "http://127.0.0.1:" + server.address().port, token: "test"});
  const icon = await client.principal().getIcon(item);
  await assert.rejects(icon.toPNG(), /identity mismatch/);
  assert.deepEqual(await icon.toPNG(), image([2]));
  await client.close();
});

test("an error keeps its HTTP status with a null, malformed or missing body", async t => {
  const client = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test"});
  t.after(() => client.close());
  for (const body of ["null", "[]", "{", "", "<html>", '{"error":{"nested":true}}']) {
    const {mock} = t.mock.method(globalThis, "fetch", async () => new Response(body, {status: 503}));
    await assert.rejects(client.pointer("default"), {status: 503, message: "Asset service request failed"}, body);
    mock.restore();
  }
});

test("a capped snapshot rejects a service that would ignore the size limit", async t => {
  const revision = "a".repeat(64);
  const client = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test"});
  t.after(() => client.close());
  let iconLimits, capped;
  const row = {revision, kind: "icon", type: "item", name: item.name, gaps: [], layers: [],
    image: {width: 256, height: 256, sha256: revision, size: 9}};
  t.mock.method(globalThis, "fetch", async (url, {method}) => Response.json(
    method === "POST" ? [{...row, capped}] : {revision, name: "default", generation: "g", iconLimits}));
  const pack = client.principal();
  const incompatible = {code: "INCOMPATIBLE_SERVICE"};
  await assert.rejects(pack.snapshot({capped: true}), incompatible);
  assert.equal((await pack.getIcon(item)).width, 256);
  // The service can also be replaced while a snapshot is open.
  iconLimits = true;
  const snapshot = await pack.snapshot({capped: true});
  await assert.rejects(snapshot.getIcon(item), incompatible);
  // An acknowledged limit still has to hold.
  capped = true;
  await assert.rejects(snapshot.getIcon(item), incompatible);
  row.image.width = row.image.height = 64;
  assert.equal((await snapshot.getIcon(item)).width, 64);
  for (capped of ["true", 1]) await assert.rejects(snapshot.getIcon(item), incompatible);
  for (iconLimits of ["true", 1]) await assert.rejects(pack.snapshot({capped: true}), incompatible);
});

// Answer a client's requests without a server. Rows echo their query unless a test changes them.
async function pinned(t, options, {rows = values => values, list = [], images} = {}) {
  const bytes = image([2]);
  const pointer = {revision: "a".repeat(64), name: "default", generation: "g", iconLimits: true};
  const client = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test", ...options});
  t.after(() => client.close());
  t.mock.method(globalThis, "fetch", async (url, {method, body}) => {
    if (url.includes("/images/")) return images();
    if (url.includes("/icons/")) return Response.json(list);
    if (method === "GET") return Response.json(pointer);
    return Response.json(rows(JSON.parse(body).map(({kind, type = "item", name, path, digest, capped}) => ({
      kind, type, name, capped, digest: digest && sha(Buffer.from(name)),
      revision: pointer.revision, gaps: [], layers: [],
      image: {width: 1, height: 1, sha256: sha(bytes), size: bytes.length, original: path},
    }))));
  });
  return {client, pointer, snapshot: options => client.principal().snapshot(options)};
}
const types = names => names.map(name => ({type: "item", name, category: "item", gaps: []}));

test("a batch that answers other requests is rejected as a whole", async t => {
  let change;
  const {snapshot} = await pinned(t, {}, {rows: rows => change(rows), list: types(["iron", "copper", "steel"])});
  const reader = await snapshot();
  const queries = [{kind: "icon", type: "item", name: "iron"}, {kind: "icon", category: "item", name: "copper"},
    {kind: "original", path: "__base__/a.png"}];
  const only = fields => ([first, ...rest]) => [{...first, ...fields}, ...rest];
  for (change of [only({revision: "b".repeat(64)}), only({kind: "sprite"}), only({name: "copper"}), only({type: "tool"}),
    only({name: undefined}), rows => rows.toReversed(), rows => rows.slice(1), rows => [...rows, rows[0]], () => null,
    rows => [null, ...rows.slice(1)], ([a, b, c]) => [a, b, {...c, image: {...c.image, original: "__base__/b.png"}}]]) {
    await assert.rejects(reader.batch(queries), {status: 409}, String(change));
  }
  change = rows => rows.toReversed();
  await assert.rejects(reader.getInventory(["item"]), {status: 409});
  // A missing prototype has no name or type. It leaves the other rows usable.
  const empty = {revision: "a".repeat(64), kind: "icon", layers: [], gaps: [{reason: "Missing prototype"}]};
  change = ([, ...rest]) => [empty, ...rest];
  const [missing, copper] = await reader.batch(queries);
  assert.equal(missing.image, undefined);
  assert.equal(copper.image.width, 1);
});

test("an inventory row over its category's limit is rejected", async t => {
  let width = 128, height = 128;
  const list = [{type: "planet", name: "vulcanus", category: "space-location", gaps: []}];
  const {snapshot} = await pinned(t, {}, {list,
    rows: rows => rows.map(row => ({...row, image: {...row.image, width, height}}))});
  const capped = await snapshot({capped: true});
  assert.equal((await capped.getInventory(["space-location"])).length, 1);
  // A consumer can only use a square icon.
  for ([width, height] of [[64, 128], [128, 64], [64, 256], [129, 129]]) {
    await assert.rejects(capped.getInventory(["space-location"]), {code: "INCOMPATIBLE_SERVICE"}, width + "x" + height);
  }
  // The category of a concrete type is unknown until a caller names it. An uncapped read has no limit.
  assert.equal((await capped.getIcon({type: "planet", name: "vulcanus"})).width, 129);
  assert.equal((await (await snapshot()).getInventory(["space-location"])).length, 1);
});

test("an icon without a digest is reported and the rest of the inventory stays usable", async t => {
  const errors = [], gaps = [{role: "digest", reason: "Visual digest failed"}];
  const {snapshot} = await pinned(t, {onError: error => errors.push(error)}, {list: types(["iron", "copper"]),
    rows: ([iron, copper]) => [{...iron, digest: undefined, gaps}, copper]});
  const rows = await (await snapshot()).getInventory(["item"]);
  assert.deepEqual(rows.map(row => row.name), ["copper"]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /1 icon.*iron/);
  assert.deepEqual(errors[0].icons, [{type: "item", name: "iron", category: "item", gaps}]);
});

test("selections share verified bytes and keep their own download failures", async t => {
  const answers = [];
  const {client, pointer, snapshot} = await pinned(t, {}, {images: () => {
    answers.push(Promise.withResolvers());
    return answers.at(-1).promise;
  }});
  const png = () => new Response(image([2]), {headers: {"content-type": "image/png"}});
  const open = async generation => {
    Object.assign(pointer, {generation, revision: generation.repeat(64)});
    return (await snapshot()).getIcon({type: "item", name: "iron"});
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const a = await open("a"), b = await open("b");
  const failed = Promise.allSettled([a.toPNG(), a.toRGBA()]), waiting = b.toPNG();
  await settle();
  assert.equal(answers.length, 1);
  answers[0].resolve(Response.json({error: "Rotated"}, {status: 401}));
  assert.deepEqual((await failed).map(({reason}) => reason.status), [401, 401]);
  await settle();
  assert.equal(answers.length, 2);
  answers[1].resolve(png());
  assert.deepEqual(await waiting, image([2]));
  assert.deepEqual(await a.toPNG(), image([2]));
  assert.equal(answers.length, 2);
  assert.equal(client.stats().downloads, 1);
});

test("snapshots of one publication share its request after another publication's download fails", async t => {
  const answers = [];
  const {pointer, snapshot} = await pinned(t, {}, {images: () => {
    answers.push(Promise.withResolvers());
    return answers.at(-1).promise;
  }});
  const open = async generation => {
    Object.assign(pointer, {generation, revision: generation.repeat(64)});
    return (await snapshot()).getIcon({type: "item", name: "iron"});
  };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const a = await open("a"), first = await open("b"), second = await open("b"), third = await open("b"), c = await open("c");
  const failed = assert.rejects(a.toRGBA(), {status: 409});
  await settle();
  const waiting = Promise.all([first.toRGBA(), second.toPNG(), third.toPNG(), first.toPNG()]);
  const other = assert.rejects(c.toPNG(), {status: 403});
  answers[0].resolve(Response.json({error: "Changed"}, {status: 409}));
  await failed;
  await settle();
  // One request for each waiting publication, not one for each read.
  assert.equal(answers.length, 3);
  answers[2].resolve(Response.json({error: "Denied"}, {status: 403}));
  await other;
  // A read that arrives now still joins its own publication's request.
  const late = second.toRGBA();
  await settle();
  assert.equal(answers.length, 3);
  answers[1].resolve(new Response(image([2]), {headers: {"content-type": "image/png"}}));
  const [pixels, ...pngs] = await waiting;
  assert.deepEqual(await late, pixels);
  for (const png of pngs) assert.deepEqual(png, image([2]));
});
