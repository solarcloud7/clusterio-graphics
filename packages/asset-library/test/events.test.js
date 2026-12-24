import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createServer as createSecureServer} from "node:https";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {setTimeout as wait} from "node:timers/promises";
import {promisify} from "node:util";
import {AssetLibrary, serviceParts} from "@solarcloud7/clusterio-asset-library";
import {certificate} from "../../../test/fixtures/certificate.mjs";

// Longer than any test. Only an event can bring a change then.
const never = 3_600_000;
const everything = {parts: [...serviceParts]};

// A service that announces what a test tells it. It counts how often each status is read.
async function announcer(t, port = 0, secure) {
  const states = {a: "ready", b: "ready"}, reads = {a: 0, b: 0}, streams = new Set();
  const service = {states, reads, streams, opened: 0, alive: true, gate: undefined, mute: false, refuse: false,
    send(text) { for (const response of streams) response.write(text); },
    tell(change) { service.send("data: " + JSON.stringify(change) + "\n\n"); },
    // Change a selection and say so, as the real service does.
    change(name, state) {
      states[name] = state;
      service.tell({parts: ["selections"], selections: [name]});
    },
    cut() { for (const response of streams) response.destroy(); },
    async stop() { server.close(); server.closeAllConnections(); if (server.listening) await once(server, "close"); }};
  async function answer(request, response) {
    if (request.url === "/v1/events") {
      service.opened++;
      if (service.refuse) return request.socket.destroy();
      streams.add(response);
      response.once("close", () => streams.delete(response));
      response.writeHead(200, {"content-type": "text/event-stream", connection: "close"});
      if (service.mute) return response.end();
      return response.write("data: " + JSON.stringify(everything) + "\n\n");
    }
    const name = request.url.split("/").at(-2), state = states[name];
    reads[name]++;
    await service.gate;
    response.writeHead(typeof state === "number" ? state : 200, {"content-type": "application/json"});
    response.end(JSON.stringify(typeof state === "number" ? {error: "Synthetic"} : {name, phase: state}));
  }
  const server = secure ? createSecureServer(secure, answer) : createServer(answer);
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  service.port = server.address().port;
  const timer = setInterval(() => { if (service.alive) service.send(":\n\n"); }, 200);
  t.after(async () => { clearInterval(timer); await service.stop(); });
  return service;
}

function connect(t, {port}, options) {
  const errors = [], restored = t.mock.fn();
  const client = AssetLibrary.connectService({url: "http://127.0.0.1:" + port, token: "test", pollMs: never,
    onError: error => errors.push(error), onRestored: restored, ...options});
  t.after(() => client.close());
  return {client, errors, restored};
}

// The first read of a subscription, and the one that belongs to the first message.
const settled = (t, {reads}, name, before = 0) => t.waitFor(() => assert.equal(reads[name], before + 2));

test("a change arrives at once although no timer of the client can bring it", async t => {
  const service = await announcer(t), {client} = connect(t, service), seen = [];
  client.forPack("a").onChange(({phase}) => { seen.push(phase); });
  await settled(t, service, "a");
  for (const phase of ["resolving", "failed"]) {
    service.change("a", phase);
    await t.waitFor(() => assert.equal(seen.at(-1), phase));
  }
  assert.deepEqual(seen, ["resolving", "failed"]);
});

test("one connection serves every listener of a client, and only a changed selection is read again", async t => {
  const service = await announcer(t), {client} = connect(t, service), a = t.mock.fn(), b = t.mock.fn(), all = t.mock.fn();
  const leave = [client.forPack("a").onChange(a), client.forPack("b").onChange(b)];
  await settled(t, service, "a");
  await settled(t, service, "b");
  leave.push(client.onChange(all), client.onChange(all));
  // Latecomers start with everything too.
  await t.waitFor(() => assert.deepEqual(all.mock.calls.map(call => call.arguments), [[everything], [everything]]));
  service.change("b", "failed");
  await t.waitFor(() => assert.equal(b.mock.callCount(), 1));
  assert.equal(a.mock.callCount(), 0);
  assert.deepEqual([service.opened, service.reads.a, service.reads.b], [1, 2, 3]);
  assert.deepEqual(all.mock.calls.at(-1).arguments, [{parts: ["selections"], selections: ["b"]}]);
  service.states.a = "failed";
  // Without names, it can be any of them.
  service.tell({parts: ["selections"]});
  await t.waitFor(() => assert.equal(a.mock.callCount(), 1));
  service.tell({parts: ["dashboard"]});
  await t.waitFor(() => assert.deepEqual(all.mock.calls.at(-1).arguments, [{parts: ["dashboard"]}]));
  assert.equal(service.reads.a, 3);
  for (const stop of leave.splice(0, 3)) stop();
  assert.equal(service.streams.size, 1);
  leave[0]();
  await t.waitFor(() => assert.equal(service.streams.size, 0));
  // The next listener opens a new one.
  client.onChange(all);
  await t.waitFor(() => assert.equal(service.opened, 2));
});

test("after a lost connection the client connects again, reads once and has missed nothing", async t => {
  const service = await announcer(t), {client, errors} = connect(t, service), seen = [];
  client.forPack("a").onChange(({phase}) => { seen.push(phase); });
  await settled(t, service, "a");
  for (const [i, phase] of ["resolving", "failed", "ready"].entries()) {
    service.cut();
    // Nobody hears this change.
    service.states.a = phase;
    await t.waitFor(() => assert.equal(seen.at(-1), phase), {timeout: 5000});
    assert.deepEqual([service.opened, service.reads.a], [i + 2, i + 3]);
  }
  assert.deepEqual(errors, []);
});

test("a connection that always closes before its first message hides no change", async t => {
  const service = await announcer(t), seen = [];
  service.mute = true;
  // The default wait. After each failure it gets longer, so the service isn't flooded.
  const {client} = connect(t, service, {pollMs: undefined});
  client.forPack("a").onChange(({phase}) => { seen.push(phase); });
  await t.waitFor(() => assert(service.reads.a > 1));
  service.states.a = "failed";
  await t.waitFor(() => assert.deepEqual(seen, ["failed"]), {timeout: 10_000});
  await wait(1000);
  assert(service.opened < 8, service.opened + " connections");
});

test("a short cut long after an outage is over within a moment", {timeout: 30_000}, async t => {
  const service = await announcer(t), {client} = connect(t, service, {pollMs: 2000});
  client.onChange(() => {});
  await t.waitFor(() => assert.equal(service.streams.size, 1));
  service.refuse = true;
  service.cut();
  // The next wait would be the longest one by now.
  await t.waitFor(() => assert(service.opened > 5), {timeout: 10_000});
  service.refuse = false;
  await t.waitFor(() => assert.equal(service.streams.size, 1), {timeout: 5000});
  await wait(2100);
  // The first cut of a long connection never has to wait, so only the second one shows it.
  for (let i = 0; i < 2; i++) {
    const {opened} = service, start = performance.now();
    service.cut();
    await t.waitFor(() => assert(service.opened > opened && service.streams.size === 1), {timeout: 5000, interval: 10});
    assert(performance.now() - start < 1200, "It took " + (performance.now() - start) + " ms");
  }
});

test("a change during a read causes another one", async t => {
  const service = await announcer(t), {client} = connect(t, service), seen = [];
  client.forPack("a").onChange(({phase}) => { seen.push(phase); });
  await settled(t, service, "a");
  const gate = Promise.withResolvers();
  service.gate = gate.promise;
  service.change("a", "resolving");
  await t.waitFor(() => assert.equal(service.reads.a, 3));
  service.gate = undefined;
  service.change("a", "failed");
  // Both messages are there before the answer.
  await wait(50);
  assert.equal(service.reads.a, 3);
  gate.resolve();
  await t.waitFor(() => assert.deepEqual(seen, ["resolving", "failed"]));
});

test("a connection that hangs without closing is given up after a few seconds", {timeout: 30_000}, async t => {
  const service = await announcer(t), {client} = connect(t, service), seen = [];
  client.forPack("a").onChange(({phase}) => { seen.push(phase); });
  await settled(t, service, "a");
  service.alive = false;
  service.states.a = "failed";
  const start = performance.now();
  await t.waitFor(() => assert.deepEqual(seen, ["failed"]), {timeout: 20_000, interval: 50});
  assert(performance.now() - start < 10_000);
  service.alive = true;
  await t.waitFor(() => assert.equal(service.opened, 2), {timeout: 5000});
});

test("an outage is noticed when it starts, and the service again as soon as it is back", async t => {
  const service = await announcer(t), {client, errors, restored} = connect(t, service), seen = [];
  for (const name of ["a", "b"]) client.forPack(name).onChange(({phase}) => { seen.push(name + " " + phase); });
  await settled(t, service, "a");
  await settled(t, service, "b");
  await service.stop();
  await t.waitFor(() => assert.deepEqual(errors.map(({code}) => code), ["UNREACHABLE"]), {timeout: 5000});
  await wait(500);
  assert.equal(errors.length, 1);
  assert.equal(restored.mock.callCount(), 0);
  const next = await announcer(t, service.port);
  next.states.b = "failed";
  await t.waitFor(() => assert.equal(restored.mock.callCount(), 1), {timeout: 10_000});
  await t.waitFor(() => assert.deepEqual(seen, ["b failed"]));
  assert.equal(errors.length, 1);
});

test("a read that failed is tried again without an event, and ends when nobody follows it any more", async t => {
  const service = await announcer(t), {client, errors, restored} = connect(t, service, {pollMs: 20}), ignore = () => {};
  client.forPack("a").onChange(ignore);
  const leave = client.forPack("b").onChange(ignore);
  await settled(t, service, "a");
  service.change("b", 500);
  await t.waitFor(() => assert(service.reads.b > 5));
  assert.deepEqual(errors.map(({code}) => code), ["SERVICE_FAILED"]);
  assert.equal(service.reads.a, 2);
  leave();
  // Only an answer proves that the service works. The other selection has to ask for one, because nothing else would.
  await t.waitFor(() => assert.equal(restored.mock.callCount(), 1));
  const {b} = service.reads;
  await wait(100);
  assert.equal(service.reads.b, b);
  service.change("a", 500);
  await t.waitFor(() => assert.equal(errors.length, 2));
  service.states.a = "ready";
  await t.waitFor(() => assert.equal(restored.mock.callCount(), 2));
});

test("an unknown part is ignored, and a message that makes no sense counts for everything", async t => {
  const service = await announcer(t), {client} = connect(t, service), seen = [];
  client.onChange(change => { seen.push(change); });
  await t.waitFor(() => assert.equal(seen.length, 1));
  service.tell({parts: ["weather"]});
  service.tell({parts: ["weather", "sources"], extra: true});
  for (const text of ["{", "null", "[]", "{\"parts\":\"selections\"}"]) service.send("data: " + text + "\n\n");
  // A proxy can split a message anywhere.
  service.send("data: {\"parts\":[\"dash");
  await wait(20);
  service.send("board\"]}\n\n");
  await t.waitFor(() => assert.deepEqual(seen, [everything, {parts: ["sources"]}, ...Array(4).fill(everything), {parts: ["dashboard"]}]));
});

test("a listener that throws or changes its message disturbs nobody", async t => {
  const service = await announcer(t), {client, errors} = connect(t, service), seen = [];
  client.onChange(change => { change.parts.length = 0; throw Error("Synthetic"); });
  client.onChange(async () => { throw Error("Synthetic later"); });
  client.onChange(change => { seen.push(change); });
  await t.waitFor(() => assert(seen.length));
  await wait(20);
  errors.length = seen.length = 0;
  service.tell({parts: ["sources"]});
  await t.waitFor(() => assert.deepEqual(seen, [{parts: ["sources"]}]));
  await t.waitFor(() => assert.deepEqual(errors.map(({message}) => message).sort(), ["Synthetic", "Synthetic later"]));
  await client.close();
  assert.throws(() => client.onChange(() => {}), {code: "CLOSED"});
  await t.waitFor(() => assert.equal(service.streams.size, 0));
});

test("a program that only listens can end", {timeout: 30_000}, async t => {
  const service = await announcer(t), secure = certificate(), protectedService = await announcer(t, 0, secure);
  const directory = await mkdtemp(join(tmpdir(), "events-")), trusted = join(directory, "certificate.pem");
  t.after(() => rm(directory, {recursive: true, force: true}));
  await writeFile(trusted, secure.cert);
  // It listens to the service by address and by name, to an encrypted one, to one that refuses and to one that doesn't
  // exist. The name has two addresses, and nothing listens at the first one. Linux alone would leave that one out.
  const program = `
    import dns from "node:dns";
    import {createServer} from "node:http";
    import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
    dns.lookup = (host, options, done) => done(null, [{address: "::1", family: 6}, {address: "127.0.0.1", family: 4}]);
    const refusing = createServer((request, response) => response.writeHead(404).end()).listen(0, "127.0.0.1", () => {
      refusing.unref();
      for (const [name, url] of Object.entries({plain: "http://127.0.0.1:${service.port}", named: "http://localhost:${service.port}",
        encrypted: "https://localhost:${protectedService.port}",
        refusing: "http://127.0.0.1:" + refusing.address().port, absent: "http://127.0.0.1:1"})) {
        const client = AssetLibrary.connectService({url, token: "test", onError() {}});
        client.onChange(({parts}) => console.log(name + " " + parts));
        client.forPack("a").onChange(() => {});
      }
      setTimeout(() => {}, 1000);
    });`;
  const {stdout} = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", program],
    {cwd: import.meta.dirname, timeout: 15_000, env: {...process.env, NODE_EXTRA_CA_CERTS: trusted}});
  for (const name of ["plain", "named", "encrypted", "refusing", "absent"]) assert(stdout.includes(name + " dashboard,selections,sources"), name);
  assert.deepEqual([service.opened, protectedService.opened], [2, 1], "All of them were really heard");
});
