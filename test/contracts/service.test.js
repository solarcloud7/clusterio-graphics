import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv";
import {listen, openService} from "../../packages/service/src/index.js";
import {item, scenario, signal, strip} from "../fixtures/lifecycle.mjs";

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
