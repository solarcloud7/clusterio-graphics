import assert from "node:assert/strict";
import {once} from "node:events";
import fsPromises, {readFile, rm, writeFile} from "node:fs/promises";
import {ServerResponse, get} from "node:http";
import {connect} from "node:net";
import {join} from "node:path";
import test from "node:test";
import {setImmediate as turn, setTimeout as wait} from "node:timers/promises";
import Ajv from "ajv";
import {serviceParts} from "@solarcloud7/clusterio-asset-library";
import {eventStreams} from "../src/api/events.js";
import {changes} from "../src/changes.js";
import {listen, openService} from "../src/index.js";
import {selections} from "../src/packs/selections.js";
import {image, installation, sha} from "../../../test/fixtures/installation.mjs";
import {item, scenario, settings, signal} from "../../../test/fixtures/lifecycle.mjs";
import {replace} from "./faulty.mjs";

const schema = JSON.parse(await readFile(new URL("../../../contracts/asset-service.v1.json", import.meta.url)));
const isChange = new Ajv({strictRequired: false, allowUnionTypes: true, strictTypes: false}).addSchema(schema, "api").getSchema("api#/definitions/change");

// Collect what a service announces. `during` returns what one action caused, as one change.
function heard(service) {
  const messages = [];
  const leave = service.onChange(change => {
    assert(isChange(change), "Not only the names of what changed: " + JSON.stringify(change));
    messages.push(change);
  });
  return {messages, leave, async during(action) {
    await turn();
    messages.length = 0;
    await action();
    await turn();
    const names = messages.some(({parts, selections}) => parts.includes("selections") && !selections) ? "all"
      : [...new Set(messages.flatMap(({selections = []}) => selections))].sort();
    return [[...new Set(messages.flatMap(({parts}) => parts))].sort(), names];
  }};
}

test("everything that changes in the service is announced by name and never by content", async t => {
  const f = await scenario(t), service = await openService({...f.options, watchMs: 3_600_000});
  t.after(() => service.close());
  const {during} = heard(service), both = ["dashboard", "selections"];
  let selected;
  assert.deepEqual(await during(async () => { selected = await service.select("default", f.spec, {packId: 1}); }), [both, ["default"]]);
  assert.equal(selected.phase, "acquiring");
  const retry = () => service.retry("default", selected.generation);
  assert.deepEqual(await during(() => service.importInstallation(f.registration)), [["dashboard", "selections", "sources"], "all"]);
  assert.deepEqual(await during(retry), [both, ["default"]], "It misses only the mod now");
  assert.deepEqual(await during(retry), [[], []], "It still misses the mod");
  assert.deepEqual(await during(() => service.declare("early", {required: [signal]})), [both, ["default"]]);
  await service.declare("early", null);
  assert.deepEqual(await during(() => service.importMod(f.paint, [f.bytes])), [["sources"], []]);
  assert.deepEqual(await during(() => service.importMod(f.paint, [f.bytes])), [[], []]);
  assert.deepEqual(await during(retry), [both, ["default"]]);
  assert.deepEqual(await during(retry), [[], []]);
  await service.select("other", {...f.spec, settings: settings(1)});
  const declare = () => service.declare("atlas", {selections: ["default"], required: [item]});
  assert.deepEqual(await during(declare), [both, ["default"]]);
  assert.deepEqual(await during(declare), [[], []]);
  assert.deepEqual(await during(() => service.declare("map", {required: [item]})), [both, ["default", "other"]]);
  assert.deepEqual(await during(() => service.status("default")), [[], []]);
  assert.deepEqual(await during(() => service.dashboard()), [[], []]);
  assert.deepEqual(await during(() => service.remove("other")), [both, ["other"]]);
  assert.deepEqual(await during(() => service.remove("other")), [[], []]);
});

test("a preparation is announced when it starts and when it ends", async t => {
  const f = await scenario(t), started = Promise.withResolvers(), release = Promise.withResolvers();
  const service = await openService({...f.options, run: async (...args) => {
    started.resolve();
    await release.promise;
    return f.options.run(...args);
  }});
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  const phases = [], leave = service.onChange(({parts}) => {
    if (parts.includes("selections")) phases.push(service.pointer("default").phase);
  });
  const pending = service.select("default", f.spec, {packId: 1});
  await started.promise;
  assert.equal(phases.at(-1), "resolving");
  release.resolve();
  await pending;
  await turn();
  assert.equal(phases.at(-1), "available");
  leave();
});

test("a declaration is announced once, and the check that follows it isn't news", async t => {
  const f = await scenario(t), service = await openService({...f.options, watchMs: 3_600_000});
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec);
  const {messages, during} = heard(service);
  // The check saves what it found, which is a second change of the selection's record.
  await during(() => service.declare("atlas", {required: [item]}));
  assert.equal(service.dashboard().exports.length, 0);
  assert.equal(messages.filter(({parts}) => parts.includes("selections")).length, 1, JSON.stringify(messages));
});

test("a status that starts to fail is announced, and so is its end", async t => {
  const f = await scenario(t), first = await openService(f.options);
  t.after(() => first.close());
  await first.importInstallation(f.registration);
  await first.importMod(f.paint, [f.bytes]);
  const {revision} = await first.select("default", f.spec);
  await first.close();
  // After a restart, nothing of the revision is in memory.
  const service = await openService({...f.options, watchMs: 3_600_000});
  t.after(() => service.close());
  const {during} = heard(service), file = join(f.options.directory, "revisions", revision + ".json"), bytes = await readFile(file);
  const fails = () => assert.rejects(service.status("default"), /saved result/);
  assert.deepEqual(await during(() => service.status("default")), [[], []]);
  await rm(file);
  assert.deepEqual(await during(fails), [["selections"], ["default"]]);
  assert.deepEqual(await during(fails), [[], []]);
  await writeFile(file, bytes);
  assert.deepEqual(await during(() => service.status("default")), [["selections"], ["default"]]);
});

test("many selections at once are announced as all of them", async () => {
  const {announce, onChange} = changes(), heard = [];
  onChange(change => heard.push(change));
  for (const count of [100, 101]) {
    for (let i = 0; i < count; i++) announce("selections", "pack" + i);
    await turn();
  }
  assert.equal(heard[0].selections.length, 100);
  assert.deepEqual(heard.slice(1), [{parts: ["selections"]}]);
});

test("the service stops after the look at the files that is running, and starts no other one", async t => {
  const f = await scenario(t), service = await openService({...f.options, watchMs: 5});
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  service.onChange(() => {});
  // Each selection needs a file that the other one doesn't.
  const object = bytes => join(f.options.directory, "objects", sha(bytes).slice(0, 2), sha(bytes));
  const files = {first: object(image([10, 15])), second: object(image([77]))}, reached = Promise.withResolvers(), gate = Promise.withResolvers();
  for (const [name, required] of [["first", signal], ["second", item]]) {
    await service.select(name, f.spec);
    await service.declare(name, {selections: [name], required: [required]});
    await service.status(name);
  }
  const real = fsPromises.lstat;
  let blocked = false, later = 0;
  replace(t, fsPromises, "lstat", async (file, ...rest) => {
    if (blocked && file === files.second) later++;
    if (file === files.first) {
      blocked = true;
      reached.resolve();
      await gate.promise;
    }
    return real(file, ...rest);
  });
  t.after(gate.resolve);
  await reached.promise;
  const closed = service.close().then(() => "closed");
  // The look can still write, so the folder must stay locked.
  assert.equal(await Promise.race([closed, wait(100, "waiting")]), "waiting");
  await readFile(join(f.options.directory, "writer.lock"));
  gate.resolve();
  await closed;
  assert.equal(later, 0);
  await assert.rejects(readFile(join(f.options.directory, "writer.lock")), {code: "ENOENT"});
});

test("a file that is deleted or repaired on the disk is announced, although nobody asks again", async t => {
  const f = await scenario(t), service = await openService({...f.options, watchMs: 10});
  t.after(async () => {
    await service.close();
    // The last look can still have written something after the folder was removed the first time.
    await rm(f.dir, {recursive: true, force: true, maxRetries: 4});
  });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec);
  await service.declare("atlas", {required: [signal]});
  const {messages} = heard(service), shadow = image([10, 15]);
  assert.equal((await service.status("default")).ready, true);
  await wait(50);
  assert.deepEqual(messages, []);
  const path = join(f.options.directory, "objects", sha(shadow).slice(0, 2), sha(shadow));
  const announced = () => t.waitFor(() => assert(messages.some(({selections}) => selections?.includes("default"))), {interval: 5, timeout: 10_000});
  await rm(path, {force: true});
  await announced();
  assert.equal((await service.status("default")).ready, false);
  await wait(50);
  messages.length = 0;
  await writeFile(path, shadow);
  await announced();
  assert.equal((await service.status("default")).ready, true);
});

test("only selections that somebody follows are looked at, and none while nobody listens", async t => {
  const {dir} = await installation(t), opened = [];
  let listening = true;
  const manager = await selections({root: dir}, {
    installation: async () => ({id: "game", builtins: ["base"]}), archive: async () => undefined, repairs: () => [],
    registry: {confirm() {}, async look() {}, async recover() {}, replaced: () => false},
  }, {
    resolve: async ({settings}) => ({revision: (settings ? "b" : "a").repeat(64), definitionIdentity: {}}),
    async open(revision) { opened.push(revision[0]); return {roots: new Map([["core", {source: {}}]])}; },
  }, {coverage: async () => ({ready: false, gaps: [], coverage: {state: "untested"}, applications: []})}, undefined, {listening: () => listening});
  const spec = {game: "2.1.25", mods: [{name: "base", version: "2.1.25"}]};
  await manager.select("followed", spec);
  await manager.select("exported", {...spec, settings: settings(1)});
  await manager.status("followed");
  opened.length = 0;
  await manager.look();
  assert.deepEqual(opened, ["a"]);
  listening = false;
  await manager.look();
  listening = true;
  await manager.look();
  assert.deepEqual(opened, ["a"]);
});

// The HTTP interface with a service that only announces what a test tells it.
async function announcer(t, options) {
  const listeners = new Set();
  const http = await listen({onChange(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; }},
    {readToken: "reader", adminToken: "admin", controllerToken: "controller", applications: {atlas: "renderer"}, ...options});
  let open = true;
  const close = async () => { if (open) { open = false; await http.close(); } };
  t.after(close);
  // Follow the events, and collect the messages without the signs of life between them.
  async function follow(token) {
    const request = get(http.url + "/v1/events", {agent: false, headers: {authorization: "Bearer " + token}});
    const [response] = await once(request, "response"), lines = [];
    t.after(() => request.destroy());
    response.setEncoding("utf8").on("data", text => lines.push(...text.split("\n").filter(Boolean))).on("error", () => {});
    return {status: response.statusCode, headers: response.headers, lines, request, ended: new Promise(done => response.once("close", () => done(response.complete))),
      messages: () => lines.filter(line => line !== ":").map(line => JSON.parse(line.replace(/^data: /, "")))};
  }
  return {url: http.url, close, follow, listeners, tell: change => { for (const listener of listeners) listener(change); }};
}

test("the first message names every part, and each token hears only of what it may read", async t => {
  const {url, follow, tell} = await announcer(t), names = {parts: ["selections"], selections: ["default"]};
  for (const [token, parts] of [["admin", serviceParts], ["controller", serviceParts], ["renderer", ["selections"]], ["reader", ["selections"]]]) {
    const {status, headers, messages, request} = await follow(token);
    assert.deepEqual([status, headers["content-type"], headers["cache-control"], headers.connection], [200, "text/event-stream", "private, no-store", "close"]);
    await t.waitFor(() => assert.equal(messages().length, 1));
    for (const change of [{parts: ["dashboard"]}, {parts: ["sources"]}, {parts: ["dashboard", "selections"], selections: ["default"]}]) tell(change);
    const expected = parts === serviceParts ? [{parts: serviceParts}, {parts: ["dashboard"]}, {parts: ["sources"]}, {...names, parts: ["dashboard", "selections"]}]
      : [{parts}, names];
    await t.waitFor(() => assert.deepEqual(messages(), expected));
    request.destroy();
  }
  assert.equal((await fetch(url + "/v1/events")).status, 401);
  assert.equal((await fetch(url + "/v1/events", {headers: {authorization: "Bearer wrong"}})).status, 401);
  assert.equal((await fetch(url + "/v1/events", {method: "POST", headers: {authorization: "Bearer admin"}})).status, 404);
});

test("a token can't open any number of streams, and a closed one makes room again", async t => {
  const {url, follow, listeners} = await announcer(t);
  const streams = await Promise.all(Array.from({length: 16}, () => follow("reader")));
  assert(streams.every(({status}) => status === 200));
  const again = () => fetch(url + "/v1/events", {headers: {authorization: "Bearer reader"}});
  const refused = await again();
  assert.deepEqual([refused.status, await refused.json()], [503, {error: "This token has too many open event streams."}]);
  assert.equal(listeners.size, 16);
  assert.equal((await follow("admin")).status, 200);
  streams[0].request.destroy();
  await t.waitFor(() => assert.equal(listeners.size, 16));
  assert.equal((await follow("reader")).status, 200);
});

test("a quiet stream gives a sign of life", async t => {
  const {follow} = await announcer(t, {keepAliveMs: 5}), {lines} = await follow("reader");
  await t.waitFor(() => assert(lines.filter(line => line === ":").length > 2));
});

test("open streams end when the service stops and don't hold it up, also for a listener that never reads or closes", async t => {
  const {url, follow, close, tell, listeners} = await announcer(t), {ended} = await follow("reader");
  const silent = connect({port: new URL(url).port, host: "127.0.0.1", allowHalfOpen: true});
  t.after(() => silent.destroy());
  silent.on("error", () => {});
  silent.pause();
  silent.write("GET /v1/events HTTP/1.1\r\nhost: x\r\nauthorization: Bearer admin\r\n\r\n");
  await t.waitFor(() => assert.equal(listeners.size, 2));
  const start = performance.now();
  await close();
  assert(performance.now() - start < 1_000, "The shutdown took " + (performance.now() - start) + " ms");
  assert.equal(await ended, true, "The answer has a proper end");
  assert.equal(listeners.size, 0);
  tell({parts: ["selections"]});
});

test("a request that arrives while the service stops gets no stream", async t => {
  const {url, close, listeners} = await announcer(t), socket = connect({port: new URL(url).port, host: "127.0.0.1"});
  t.after(() => socket.destroy());
  let answers = "";
  socket.setEncoding("utf8").on("data", text => { answers += text; }).on("error", () => {});
  const request = "GET /v1/events HTTP/1.1\r\nhost: x\r\n";
  // The answer to the first request proves that the start of the second one has arrived with it.
  socket.write(request + "\r\n" + request);
  await t.waitFor(() => assert.match(answers, /401/));
  const closed = close();
  socket.write("authorization: Bearer reader\r\n\r\n");
  await t.waitFor(() => assert.match(answers, /503.*The Asset Library is stopping/s));
  // As after any other answer, the connection stays open for further requests.
  socket.end();
  await closed;
  assert.equal(listeners.size, 0);
});

test("the stop drops the messages that a listener hasn't taken", () => {
  const leave = () => {}, streams = eventStreams({onChange: () => leave});
  // Without a connection, nobody takes what is written.
  const response = new ServerResponse({method: "GET"});
  streams.start(response, {});
  assert(response.writableLength > 0);
  streams.close();
  assert.equal(response.destroyed, true);
});

test("a listener that doesn't read is cut off before its messages fill the memory", async t => {
  const {url, tell, listeners} = await announcer(t);
  const silent = connect({port: new URL(url).port, host: "127.0.0.1"});
  t.after(() => silent.destroy());
  silent.on("error", () => {});
  silent.pause();
  silent.write("GET /v1/events HTTP/1.1\r\nhost: x\r\nauthorization: Bearer admin\r\n\r\n");
  await t.waitFor(() => assert.equal(listeners.size, 1));
  const change = {parts: ["selections"], selections: Array.from({length: 100}, (_, i) => String(i).padStart(128, "x"))};
  // The system itself takes in a few megabytes for it.
  for (let i = 0; i < 5_000 && listeners.size; i++) {
    tell(change);
    if (i % 10 === 0) await turn();
  }
  assert.equal(listeners.size, 0);
});
