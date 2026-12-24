import assert from "node:assert/strict";
import {once} from "node:events";
import {createReadStream} from "node:fs";
import {createServer} from "node:http";
import {Readable} from "node:stream";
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
  await assert.rejects(icon.toPNG(), {code: "INVALID_RESPONSE", message: /identity mismatch/});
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

test("a wrong connection option is named and never repeated", () => {
  const good = {url: "http://127.0.0.1", token: "test"};
  for (const [option, value] of [["url", undefined], ["url", "secret"], ["url", "ftp://secret"],
    ["url", "http://user:secret@127.0.0.1"], ["url", "http://127.0.0.1/?token=secret"], ["token", undefined],
    ["token", ""], ["token", "secret with spaces"], ["cacheBytes", -1], ["timeoutMs", 0], ["timeoutMs", 1.5], ["pollMs", 0]]) {
    assert.throws(() => AssetLibrary.connectService({...good, [option]: value}), error => {
      assert.equal(error.code, "INVALID_ARGUMENT");
      assert.match(error.message, option === "pollMs" ? /^Invalid poll interval/ : /^Invalid Asset Library connection/);
      assert.match(error.message, new RegExp("\\b" + option + "\\b"));
      assert.doesNotMatch(error.message + error.cause, /secret/);
      return true;
    }, option + " " + value);
  }
});

test("each failed request has a stable code beside its status, name and cause", async t => {
  const client = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test"});
  t.after(() => client.close());
  const codes = {400: "REQUEST_REFUSED", 401: "UNAUTHORIZED", 403: "FORBIDDEN", 404: "NOT_FOUND", 408: "SERVICE_UNAVAILABLE",
    409: "CONFLICT", 413: "REQUEST_REFUSED", 429: "SERVICE_UNAVAILABLE", 500: "SERVICE_FAILED", 502: "SERVICE_UNAVAILABLE", 503: "SERVICE_UNAVAILABLE"};
  const broken = cause => async () => { throw new TypeError("fetch failed", {cause}); };
  const answer = (body, type = "application/json") => async () => new Response(body, {headers: {"content-type": type}});
  const lost = Object.assign(new Error("Synthetic"), {code: "ECONNREFUSED"});
  for (const [reply, expected] of [
    ...Object.entries(codes).map(([status, code]) =>
      [async () => Response.json({error: "Why"}, {status}), {code, status: Number(status), message: "Why"}]),
    [broken(lost), {code: "UNREACHABLE", name: "TypeError", message: "fetch failed", cause: lost}],
    [answer("{"), {code: "INVALID_RESPONSE", name: "SyntaxError"}],
    [answer("page", "text/html"), {code: "INVALID_RESPONSE", message: "Unexpected asset response"}],
  ]) {
    const {mock} = t.mock.method(globalThis, "fetch", reply);
    await assert.rejects(client.pointer("default"), expected);
    mock.restore();
  }
});

test("a value or file that can't be sent is the caller's mistake and not an outage", async t => {
  const server = createServer((request, response) => {
    request.resume();
    request.on("end", () => { response.writeHead(200, {"content-type": "application/json"}); response.end("{}"); });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const client = AssetLibrary.connectService({url: "http://127.0.0.1:" + server.address().port, token: "test"});
  t.after(() => client.close());
  const pin = {name: "paint", version: "1.0.0", sha1: "a".repeat(40)}, circular = {};
  circular.self = circular;
  for (const value of [circular, {build: 5n}]) await assert.rejects(client.inspect(value), {code: "INVALID_ARGUMENT", name: "TypeError"});
  const upload = stream => client.upload(pin, stream);
  await assert.rejects(upload(createReadStream(import.meta.filename + ".absent")), error => {
    assert.deepEqual([error.code, error.cause.code], ["INVALID_ARGUMENT", "ENOENT"]);
    return true;
  });
  const used = Readable.from([Buffer.from("zip")]);
  await upload(used);
  await assert.rejects(upload(used), {code: "INVALID_ARGUMENT", message: /already read/});
  for (const missing of [null, undefined]) await assert.rejects(upload(missing), {code: "INVALID_ARGUMENT", message: /no file/});
  for (const read of ["getIcon", "getSignalIcon"]) {
    const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json({name: "default", revision: "a".repeat(64), generation: "g"}));
    await assert.rejects(client.principal()[read](), {code: "INVALID_ARGUMENT", name: "TypeError"});
    mock.restore();
  }
  server.removeAllListeners("request").on("request", request => request.socket.destroy());
  await assert.rejects(upload(Readable.from([Buffer.from("zip")])), {code: "UNREACHABLE"});
});

test("a slow answer and a closed connection have codes of their own", async t => {
  const server = createServer(() => {});
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); server.closeAllConnections(); });
  const url = "http://127.0.0.1:" + server.address().port;
  const hasty = AssetLibrary.connectService({url, token: "test", timeoutMs: 1});
  await assert.rejects(hasty.pointer("default"), {code: "TIMEOUT", name: "TimeoutError"});
  const client = AssetLibrary.connectService({url, token: "test"});
  const pending = assert.rejects(client.pointer("default"), {code: "CLOSED", name: "AbortError"});
  await once(server, "request");
  await client.close();
  await pending;
  await assert.rejects(client.pointer("default"), {code: "CLOSED", message: "Asset Library connection closed"});
});

test("a selection without artwork says how far it is and why", async t => {
  const client = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test"});
  t.after(() => client.close());
  const missing = [{kind: "archive", name: "paint", version: "1.0.0", sha1: "a".repeat(40)}, {kind: "installation", game: "2.1.25"}];
  for (const [answer, reason] of [
    [{phase: "unselected"}, /Nothing is selected/],
    [{phase: "acquiring", generation: "g", missing}, /paint, Factorio 2\.1\.25/],
    [{phase: "resolving", generation: "g"}, /still being prepared/],
    [{phase: "failed", generation: "g", error: "Synthetic failure"}, /^Synthetic failure$/],
    [{phase: "failed", generation: "g"}, /couldn't be prepared/],
  ]) {
    const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json({name: "default", ...answer}));
    await assert.rejects(client.principal().snapshot(), {code: "SELECTION_UNAVAILABLE", status: 409,
      message: "Asset selection unavailable", phase: answer.phase, reason, missing: answer.missing}, answer.phase);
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
  const {client, snapshot} = await pinned(t, {}, {rows: rows => change(rows), list: types(["iron", "copper", "steel"])});
  const reader = await snapshot();
  const queries = [{kind: "icon", type: "item", name: "iron"}, {kind: "icon", category: "item", name: "copper"},
    {kind: "original", path: "__base__/a.png"}];
  const only = fields => ([first, ...rest]) => [{...first, ...fields}, ...rest];
  for (change of [only({revision: "b".repeat(64)}), only({kind: "sprite"}), only({name: "copper"}), only({type: "tool"}),
    only({name: undefined}), rows => rows.toReversed(), rows => rows.slice(1), rows => [...rows, rows[0]], () => null,
    rows => [null, ...rows.slice(1)], ([a, b, c]) => [a, b, {...c, image: {...c.image, original: "__base__/b.png"}}]]) {
    await assert.rejects(reader.batch(queries), {status: 409, code: "INVALID_RESPONSE"}, String(change));
  }
  for (const [wrong, call] of [["batch", () => reader.batch("iron")], ["source", () => reader.getIcon({name: "iron", source: "original"})],
    ["category", () => reader.listIcons("")], ["revision", () => client.openRevision("latest")]]) {
    await assert.rejects(async () => call(), {code: "INVALID_ARGUMENT"}, wrong);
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
  assert.equal(errors[0].code, "INCOMPLETE_INVENTORY");
  assert.match(errors[0].message, /1 icon.*iron/);
  assert.deepEqual(errors[0].icons, [{type: "item", name: "iron", category: "item", gaps}]);
});

test("an icon with a missing layer is reported instead of looking removed", async t => {
  const errors = [], gaps = [{role: "icon-0", order: 0, path: "__base__/lost.png", reason: "Missing texture"}];
  const list = [{type: "item", name: "iron", category: "item", inputs: "a", gaps}, ...types(["copper"])];
  const {snapshot} = await pinned(t, {onError: error => errors.push(error)}, {list});
  const rows = await (await snapshot()).getInventory(["item"]);
  assert.deepEqual(rows.map(row => row.name), ["copper"]);
  assert.deepEqual(errors.map(({code, message, icons}) => ({code, message, icons})), [{code: "INCOMPLETE_INVENTORY",
    message: "Inventory omits 1 icon with missing layers: item/iron", icons: [{type: "item", name: "iron", category: "item", gaps}]}]);
  // The same icon is announced once, however often a consumer refreshes.
  await (await snapshot()).getInventory(["item"]);
  assert.equal(errors.length, 1);
  list.push({...list[0], name: "steel"});
  await (await snapshot()).getInventory(["item"]);
  assert.deepEqual(errors[1].icons.map(icon => icon.name), ["iron", "steel"]);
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

// The state of a selection whose requests get no answer.
const down = Symbol("down");

// Serve the status of each selection, and count the checks so that a test can wait for the next ones. Like a service
// from before there were events, it doesn't know their address, so the client has to ask.
async function watched(t, options) {
  const states = {}, checks = {}, errors = [], restored = t.mock.fn();
  const server = createServer((request, response) => {
    const answer = (status, value) => response.writeHead(status, {"content-type": "application/json"}).end(JSON.stringify(value));
    if (request.url === "/v1/events") return answer(404, {error: "Unknown service request"});
    const name = request.url.split("/").at(-2), state = states[name];
    checks[name] = (checks[name] ?? 0) + 1;
    if (state === down) return request.socket.destroy();
    if (state === null) return answer(200, null);
    return typeof state === "number" ? answer(state, {error: "Synthetic " + state}) : answer(200, {name, phase: state});
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const client = AssetLibrary.connectService({url: "http://127.0.0.1:" + server.address().port, token: "test", pollMs: 2,
    onError: error => errors.push(error), onRestored: restored, ...options});
  t.after(async () => { await client.close(); server.close(); server.closeAllConnections(); });
  // The answer to a check that already started can still be the old one.
  const checked = async (...names) => {
    const goals = names.map(name => (checks[name] ?? 0) + 2);
    await t.waitFor(() => assert.ok(names.every((name, i) => checks[name] > goals[i])));
  };
  return {client, states, errors, restored, checked};
}

test("a slow listener neither stops the others nor misses the latest state", async t => {
  const {client, states, checked} = await watched(t);
  states.a = "acquiring";
  const slow = [], quick = [], gate = Promise.withResolvers();
  const pack = client.forPack("a");
  pack.onChange(({phase}) => { slow.push(phase); return gate.promise; });
  pack.onChange(({phase}) => { quick.push(phase); });
  await checked("a");
  for (const phase of ["resolving", "failed", "ready"]) {
    states.a = phase;
    await t.waitFor(() => assert.equal(quick.at(-1), phase));
  }
  assert.deepEqual(quick, ["resolving", "failed", "ready"]);
  assert.deepEqual(slow, ["resolving"]);
  gate.resolve();
  await t.waitFor(() => assert.deepEqual(slow, ["resolving", "ready"]));
});

test("an outage is announced once for all subscriptions, and so is its end", async t => {
  const {client, states, errors, restored, checked} = await watched(t);
  Object.assign(states, {a: "ready", b: "ready"});
  const changes = t.mock.fn();
  client.forPack("a").onChange(changes);
  const leave = client.forPack("b").onChange(changes);
  await checked("a", "b");
  for (const round of [1, 2]) {
    states.a = states.b = down;
    await checked("a", "b");
    // A service that is starting again belongs to the same outage.
    states.a = 503;
    await checked("a", "b");
    assert.deepEqual(errors.map(error => error.code), Array(round).fill("UNREACHABLE"));
    states.a = "ready";
    await checked("a", "b");
    assert.equal(restored.mock.callCount(), round - 1);
    states.b = "ready";
    await t.waitFor(() => assert.equal(restored.mock.callCount(), round));
    await checked("a", "b");
    assert.equal(restored.mock.callCount(), round);
  }
  assert.equal(changes.mock.callCount(), 0);
  // Another kind of failure is news. A selection that nobody follows any more can't hold back the end.
  states.a = 401;
  states.b = 500;
  await checked("a", "b");
  assert.deepEqual(errors.slice(2).map(error => error.code).toSorted(), ["SERVICE_FAILED", "UNAUTHORIZED"]);
  leave();
  states.a = "ready";
  await t.waitFor(() => assert.equal(restored.mock.callCount(), 3));
});

test("the end of an outage is announced although a failing selection is no longer followed", async t => {
  const {client, states, errors, restored, checked} = await watched(t);
  const ignore = () => {};
  Object.assign(states, {a: down, b: down});
  const leave = ["a", "b"].map(name => client.forPack(name).onChange(ignore));
  await checked("a", "b");
  states.a = "ready";
  await checked("a", "b");
  assert.equal(restored.mock.callCount(), 0);
  leave[1]();
  await t.waitFor(() => assert.equal(restored.mock.callCount(), 1));
  // The only selection can be followed again during the same outage, which is no news.
  states.a = down;
  await checked("a");
  leave[0]();
  client.forPack("a").onChange(ignore);
  await checked("a");
  assert.deepEqual(errors.map(error => error.code), ["UNREACHABLE", "UNREACHABLE"]);
  states.a = "ready";
  await t.waitFor(() => assert.equal(restored.mock.callCount(), 2));
  await checked("a");
  assert.equal(restored.mock.callCount(), 2);
});

test("a check that can't be made or understood reaches onError and the next one still runs", async t => {
  const {client, states, errors, restored, checked} = await watched(t);
  states.a = null;
  const changes = t.mock.fn();
  client.forPack("a").onChange(changes);
  await checked("a");
  assert.deepEqual(errors.map(error => error.code), ["INVALID_RESPONSE"]);
  await assert.rejects(client.forPack("a").status(), {code: "INVALID_RESPONSE", message: "Unexpected selection answer"});
  states.a = "ready";
  await t.waitFor(() => assert.equal(restored.mock.callCount(), 1));
  states.a = "failed";
  await t.waitFor(() => assert.equal(changes.mock.callCount(), 1));
  client.forPack("").onChange(changes);
  await t.waitFor(() => assert.equal(errors.at(-1).code, "INVALID_ARGUMENT"));
});

test("a program whose own callbacks throw keeps running and keeps getting changes", async t => {
  const warned = t.mock.method(process, "emitWarning", () => {});
  for (const fail of [() => { throw Error("Synthetic callback"); }, async () => { throw Error("Synthetic callback"); }]) {
    const {client, states, checked} = await watched(t, {onError: fail, onRestored: fail});
    warned.mock.resetCalls();
    states.a = "acquiring";
    const seen = [];
    client.forPack("a").onChange(({phase}) => { seen.push(phase); return fail(); });
    await checked("a");
    for (const phase of ["resolving", "ready"]) {
      states.a = phase;
      await t.waitFor(() => assert.equal(seen.at(-1), phase));
    }
    await t.waitFor(() => assert.equal(warned.mock.callCount(), 2));
    // The outage and its end call onError and onRestored, whose own error goes to onError again.
    states.a = 503;
    await t.waitFor(() => assert.equal(warned.mock.callCount(), 3));
    states.a = "ready";
    await t.waitFor(() => assert.equal(warned.mock.callCount(), 4));
    assert.match(warned.mock.calls[0].arguments[0], /onError failed.*Synthetic callback/);
    await client.close();
  }
});
