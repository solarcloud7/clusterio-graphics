import assert from "node:assert/strict";
import {once} from "node:events";
import {rm} from "node:fs/promises";
import {get} from "node:http";
import test from "node:test";
import {AssetLibrary, serviceParts} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {item, scenario} from "../fixtures/lifecycle.mjs";
import {connectService as connectOld} from "./released/client-0.9.0.js";
import {listen as listenOld} from "./released/service-0.9.0.js";

// Longer than any test. Only an event can bring a change then.
const never = 3_600_000;
const tokens = {readToken: "reader", adminToken: "admin", controllerToken: "controller"};

async function setup(t, open = listen) {
  const f = await scenario(t), service = await openService(f.options), sessions = [];
  const http = await open(service, tokens);
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec, {packId: 1});
  function client(token, options, connect = AssetLibrary.connectService) {
    const errors = [], session = connect({url: http.url, token, onError: error => errors.push(error), ...options});
    sessions.push(session);
    return {session, errors};
  }
  let stopped;
  const stop = () => stopped ??= http.close().then(service.close);
  t.after(async () => {
    for (const session of sessions) await session.close();
    await stop();
    // A last read can still have written something after the folder was removed the first time.
    await rm(f.dir, {recursive: true, force: true, maxRetries: 4});
  });
  return {...f, service, http, client, stop};
}

// Follow the selection until its first read is over, so that there is something to compare.
async function followed(t, {session, errors}) {
  const seen = [], {requests} = session.stats();
  session.principal().onChange(({requirementsKey}) => { seen.push(requirementsKey); });
  await t.waitFor(() => assert(session.stats().requests > requests + 1));
  return {seen, errors};
}

for (const [title, open, connect, pollMs] of [
  ["a client and a service with events", listen, undefined, never],
  ["a new client asks a service of 0.9.0", listenOld, undefined, 10],
  ["a client of 0.9.0 asks a new service", listen, connectOld, 10],
]) {
  test("two applications hear of the same change: " + title, async t => {
    const {service, client} = await setup(t, open);
    const programs = await Promise.all([client("reader", {pollMs}, connect), client("admin", {pollMs}, connect)].map(program => followed(t, program)));
    await service.declare("atlas", {required: [item]});
    const {requirementsKey} = await service.status("default");
    for (const {seen, errors} of programs) {
      await t.waitFor(() => assert.deepEqual(seen, [requirementsKey]), {timeout: 5000});
      assert.deepEqual(errors, []);
    }
  });
}

test("an application with its own connection hears of every part it can read", async t => {
  const f = await setup(t), {service, client} = f, heard = {reader: [], controller: []};
  for (const [token, list] of Object.entries(heard)) client(token, {pollMs: never}).session.onChange(change => { list.push(change); });
  await t.waitFor(() => assert.deepEqual(heard, {reader: [{parts: ["selections"]}], controller: [{parts: [...serviceParts]}]}));
  await service.select("clusterio.default", {...f.spec, mods: [f.spec.mods[0], {name: "missing", version: "1.0.0", sha1: "a".repeat(40)}]}, {packId: 2});
  await t.waitFor(() => assert(heard.reader.length > 1));
  assert(heard.reader.slice(1).every(({parts, selections}) => parts.join() === "selections" && selections.join() === "clusterio.default"));
  await t.waitFor(() => assert(heard.controller.slice(1).some(({parts}) => parts.includes("dashboard"))));
});

test("an application gets every part regularly from a service of 0.9.0, which can't say what changed", async t => {
  const {client} = await setup(t, listenOld), heard = [];
  client("controller", {pollMs: 10}).session.onChange(change => { heard.push(change); });
  await t.waitFor(() => assert(heard.length > 3));
  assert(heard.every(({parts, selections}) => parts.join() === serviceParts.join() && !selections));
});

test("a refused token is announced once, as without events", async t => {
  const {client} = await setup(t), {session, errors} = client("wrong", {pollMs: 5});
  session.principal().onChange(() => {});
  await t.waitFor(() => assert(session.stats().requests > 5));
  assert.deepEqual(errors.map(({code, status}) => [code, status]), [["UNAUTHORIZED", 401]]);
});

test("a client without a free connection asks instead, and hears again when there is one", async t => {
  const {service, http, client} = await setup(t), others = [];
  for (let i = 0; i < 16; i++) {
    const request = get(http.url + "/v1/events", {agent: false, headers: {authorization: "Bearer reader"}});
    others.push(request);
    assert.equal((await once(request, "response"))[0].statusCode, 200);
  }
  const program = client("reader", {pollMs: 10}), {seen, errors} = await followed(t, program);
  await service.declare("atlas", {required: [item]});
  await t.waitFor(() => assert.equal(seen.length, 1), {timeout: 5000});
  assert.deepEqual(errors, []);
  for (const other of others) other.destroy();
  // Asking stops once it can listen.
  await t.waitFor(async () => {
    const {requests} = program.session.stats();
    await new Promise(done => { setTimeout(done, 100); });
    assert.equal(program.session.stats().requests, requests);
  }, {timeout: 10_000});
});

test("a service stops quickly with listeners, and they hear what changed when it is back", async t => {
  const f = await setup(t), {http, client, stop} = f, program = client("reader", {pollMs: never}), {seen, errors} = await followed(t, program);
  const start = performance.now();
  await stop();
  assert(performance.now() - start < 2_000, "The shutdown took " + (performance.now() - start) + " ms");
  await t.waitFor(() => assert.deepEqual(errors.map(({code}) => code), ["UNREACHABLE"]), {timeout: 5000});
  const next = await openService(f.options);
  await next.declare("atlas", {required: [item]});
  const again = await listen(next, {...tokens, port: Number(new URL(http.url).port)});
  t.after(async () => { await again.close(); await next.close(); });
  await t.waitFor(() => assert.equal(seen.length, 1), {timeout: 10_000});
  assert.equal(errors.length, 1);
});
