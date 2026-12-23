import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv";
import {listen, openService} from "../../packages/service/src/index.js";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {groundColumns, profileGap} from "@solarcloud7/clusterio-asset-library/rails";
import {pieces, track, tracks} from "../fixtures/rails.mjs";
import {item, scenario, settings, signal, strip} from "../fixtures/lifecycle.mjs";

const schema = JSON.parse(await readFile(new URL("../../contracts/asset-service.v1.json", import.meta.url)));
const ajv = new Ajv({strictRequired: false}).addSchema(schema, "api");
const validate = name => ajv.getSchema("api#/definitions/" + name);
function valid(name, value) {
  const check = validate(name);
  assert.ok(check(value), ajv.errorsText(check.errors));
}

test("HTTP work counters distinguish a concurrent original read, new crops and prepared reuse", async t => {
  const f = await scenario(t);
  const service = await openService(f.options);
  const http = await listen(service, {readToken: "read", adminToken: "admin"});
  t.after(async () => { await http.close(); await service.close(); });
  const request = async (path, data) => {
    const response = await fetch(http.url + "/v1/" + path, {method: data ? "POST" : "GET",
      headers: {authorization: "Bearer admin", "content-type": "application/json"}, body: JSON.stringify(data)});
    assert.equal(response.status, 200);
    const work = JSON.parse(response.headers.get("x-asset-work"));
    await response.arrayBuffer();
    return work;
  };
  const {id} = await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  const selected = await request("selections/default", {spec: f.spec});
  assert.equal(selected.definitionRuns, 1);
  const {files: [file]} = await service.listArtwork(id, {search: "lights.png"});
  const query = new URLSearchParams({path: file.path, size: file.size});
  const batch = "revisions/" + service.pointer("default").revision + "/batch";
  const [opening, processing] = await Promise.all([
    request("sources/" + id + "/originals/" + file.sha256 + "?" + query), request(batch, [signal]),
  ]);
  assert.deepEqual(opening, {reads: 1, definitionRuns: 0, decodes: 0, transforms: 0});
  assert.deepEqual(processing, {reads: 2, definitionRuns: 0, decodes: 2, transforms: 3});
  assert.deepEqual(await request(batch, [signal]), {reads: 0, definitionRuns: 0, decodes: 0, transforms: 0});
});

test("wire contract covers pending, ready, partial, original and layered responses without private paths", async t => {
  const f = await scenario(t);
  const service = await openService(f.options);
  const http = await listen(service, {readToken: "fixture", adminToken: "admin"});
  t.after(async () => { await http.close(); await service.close(); });
  const request = async (path, data, method = "POST") => {
    const response = await fetch(http.url + "/v1/" + path, {method,
      headers: {authorization: "Bearer admin", "content-type": "application/json"}, body: JSON.stringify(data)});
    const text = await response.text();
    assert.equal(response.status, 200, text);
    assert.ok(!text.includes("asset-test-"));
    return JSON.parse(text);
  };
  valid("pack", f.spec);
  const pending = await request("selections/default", {spec: f.spec});
  valid("status", pending);
  await service.importInstallation(f.registration);
  const {id} = await service.importMod(f.paint, [f.bytes]);
  valid("sources", await request("sources", undefined, "GET"));
  valid("artwork", await request("sources/" + id + "/artwork", undefined, "GET"));
  const ready = await request("selections/default/retry", {generation: pending.generation});
  assert.equal(ready.ready, false);
  assert.equal(ready.phase, "resolved");
  valid("status", ready);
  const declaration = {required: [{kind: "icon", category: "item"}, {...signal, name: "unavailable"}],
    optional: [{kind: "icon", category: "item", capped: true}]};
  valid("declarations", declaration);
  await request("applications/renderer", declaration, "PUT");
  const report = await request("selections/default/status", undefined, "GET");
  valid("status", report);
  assert.equal(report.ready, false);
  const batch = [{...item, digest: true, capped: true}, signal, {kind: "original", path: strip}, {...item, name: "absent"}];
  valid("batch", batch);
  const results = await request("revisions/" + ready.revision + "/batch", batch);
  valid("results", results);
  assert.ok(results[0].digest);
  assert.equal(results[1].layers.length, 3);
  assert.ok(results[2].image.original);
  assert.equal(results[3].gaps.length, 1);
  assert.equal(validate("batch")([{kind: "icon", category: "item"}]), false);
  assert.equal(validate("batch")([{...item, type: "item"}]), false);
  for (const query of [{...item, capped: 64}, {...item, capped: null}, {...signal, capped: true},
    {kind: "original", path: strip, capped: 123}, {kind: "original", path: strip, capped: false}]) {
    assert.equal(validate("batch")([query]), false, JSON.stringify(query));
    assert.equal(validate("declarations")({required: [query]}), false);
    await assert.rejects(service.batch(ready.revision, [query]), /size limit/);
    await assert.rejects(service.declare("renderer", {required: [query]}), /size limit/);
  }
  delete results[1].layers[0].source.sha256;
  assert.equal(validate("results")(results), false);
});

test("rail profiles are explicit, revision pinned, measured once, and usable after disconnect", async t => {
  const f = await tracks(t);
  const service = await openService(f.options);
  let substitute;
  const http = await listen({...service, railProfile: revision => substitute ?? service.railProfile(revision)},
    {readToken: "read", adminToken: "admin"});
  const client = AssetLibrary.connectService({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  async function select(id) {
    await service.select("default", {...f.spec, settings: settings(id)});
    return client.principal().snapshot();
  }
  const a = await select(34), b = await select(46);
  await service.declare("atlas", {required: [track]});
  await service.dashboard("default");
  await client.principal().status();
  assert.deepEqual(f.runs, []);
  const [one, two, repeat] = await Promise.all([a.railProfile(), b.railProfile(), a.railProfile()]);
  assert.deepEqual(one, repeat);
  const at = {...track, direction: 8, x: -47, y: -47};
  for (const [snapshot, profile, id, body] of [[a, one, 34, 0], [b, two, 46, 8]]) {
    valid("railProfile", profile);
    assert.equal(profileGap(profile), undefined);
    assert.equal(profile.revision, snapshot.revision);
    assert.deepEqual(profile.definitionIdentity, snapshot.definitionIdentity);
    assert.match(profile.captureDigest, /^[a-f0-9]{64}$/);
    assert.equal(profile.rows.find(row => row.direction === 8).prototypeId1, id);
    assert.equal(groundColumns(profile, at).bodyDirection, body);
    assert.match(groundColumns(profile, {...at, direction: 4}).reason, /count/);
    assert.match(groundColumns(profile, {...at, direction: 2}).reason, /outside/i);
    assert.match(groundColumns(profile, {...at, direction: 6}).reason, /sheet/i);
  }
  const invalid = await select(0);
  const absent = await invalid.railProfile();
  assert.equal(absent.rows.length, 0);
  assert.equal(absent.captureDigest, undefined);
  assert.match(groundColumns(absent, at).reason, /evidence/i);
  assert.deepEqual(await invalid.railProfile(), absent);
  assert.deepEqual(f.runs.sort(), [0, 34, 46]);
  assert.equal(service.stats().processing.decodes, 0);
  assert.equal(service.stats().processing.encodes, 0);
  substitute = await service.railProfile(b.revision);
  await assert.rejects(a.railProfile(), {status: 409});
  substitute.revision = a.revision;
  await assert.rejects(a.railProfile(), {status: 409});
  await client.close();
  const saved = JSON.parse(JSON.stringify(one));
  assert.equal(groundColumns(saved, at).bodyDirection, 0);
  assert.deepEqual(groundColumns(saved, at).columns1, groundColumns(saved, {...at, direction: 0}).columns1);
});

test("explicit rail bodies use five one-based choices and never certify the whole family", async t => {
  const f = await tracks(t);
  const service = await openService(f.options);
  const http = await listen(service, {readToken: "read"});
  const client = AssetLibrary.connectService({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", {...f.spec, settings: settings(34)});
  const snap = await client.principal().snapshot();
  const columns1 = {stone_path_background: 2, stone_path: 1, ties: 2, backplates: 1, metals: 2};
  const explicit = {...track, state: {direction: 8, columns1}};
  valid("batch", [explicit]);
  for (const invalid of [null, {}, {...columns1, extra: 1}, {...columns1, metals: 0},
    {...columns1, metals: 9}, {...columns1, ties: 1.5}]) {
    const query = {...track, state: {direction: 8, columns1: invalid}};
    assert.equal(validate("batch")([query]), false);
    await assert.rejects(service.batch(snap.revision, [query]), /column/i);
  }
  for (const state of [{direction: 8, columns1, variation: 1}, {columns1}, {columns1, direction: 3}]) {
    const query = {...track, state};
    assert.equal(validate("batch")([query]), false);
    await assert.rejects(service.declare("invalid", {required: [query]}), /column/i);
  }
  await service.declare("body", {required: [explicit]});
  assert.equal((await service.status("default")).ready, true);
  await service.declare("whole", {required: [track]});
  assert.equal((await service.status("default")).ready, false);
  const queries = [explicit, {...track, state: {direction: 8, variation: 1}}, {...track, state: {direction: 4, columns1}}];
  valid("results", JSON.parse(JSON.stringify(await service.batch(snap.revision, queries))));
  const [body, scalar, invalid] = await snap.batch(queries);
  assert.deepEqual(body.gaps, []);
  assert.deepEqual(body.state, explicit.state);
  assert.equal(body.bodyDirection, 0);
  assert.deepEqual(body.layers.map(layer => layer.role), pieces);
  assert.deepEqual(body.layers.map(layer => layer.region.left), [1, 0, 1, 0, 1]);
  assert.deepEqual(scalar.layers.map(layer => layer.region.left), [1, 1, 1, 1, 1]);
  assert.equal(scalar.gaps[0].role, "rail_endings");
  assert.equal(invalid.gaps[0].role, "metals");
  assert.equal(invalid.layers.length, 4);
  assert.deepEqual(f.runs, []);
});
