import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import Ajv from "ajv";
import {serviceParts} from "@solarcloud7/clusterio-asset-library";
import {listen, openService} from "../../packages/service/src/index.js";
import {modPin} from "../../packages/service/src/acquisition/paths.js";
import {Refusal} from "../../packages/service/src/refusal.js";
import {item, scenario, settings, signal, strip} from "../fixtures/lifecycle.mjs";

const read = path => readFile(new URL("../../" + path, import.meta.url), "utf8");
const schema = JSON.parse(await read("contracts/asset-service.v1.json"));
const ajv = new Ajv({strictRequired: false, allowUnionTypes: true}).addSchema(schema, "api");
assert.deepEqual(schema.definitions.change.properties.parts.items.enum, serviceParts);
const allows = (name, value) => ajv.getSchema("api#/definitions/" + name)(value);

// Only these computers have a full client to download, so only they check an account.
const supported = ["win32-x64", "linux-x64"].includes(process.platform + "-" + process.arch);

async function setup(t) {
  const f = await scenario(t);
  // Nothing listens at this address, so no account ever reaches factorio.com.
  const service = await openService({...f.options, factorioUrl: "http://127.0.0.1:1"});
  t.after(() => service.close());
  const {id} = await service.importInstallation(f.registration), {bytes, paint, spec} = f;
  await service.importMod(paint, [bytes]);
  const {revision, generation} = await service.select("default", spec);
  return {...f, service, id, revision, generation};
}

test("every route of the service is in the contract and answers as it says", async t => {
  const f = await setup(t), {service, id, revision, generation, spec, paint} = f, called = new Set();
  const spied = Object.fromEntries(Object.entries(service).map(([name, fn]) => [name, (...args) => { called.add(name); return fn(...args); }]));
  const http = await listen(spied, {readToken: "reader", adminToken: "admin", log: assert.fail});
  t.after(() => http.close());
  const account = {version: "2.1.25", edition: "alpha", username: "engineer", token: "test"};
  const {files: [file]} = await service.listArtwork(id), samples = {
    "GET dashboard": [""], "GET sources": [""], "GET stats": [""], "GET events": [""], "GET selections": [""], "POST clients": ["", account], "POST account": ["", account],
    "GET selections/{name}": ["default"], "GET selections/{name}/status": ["default/status"],
    "POST selections/{name}": ["other", {spec, packId: 1, expected: null}], "POST selections/{name}/retry": ["default/retry", {generation}],
    "DELETE selections/{name}": ["other"], "POST inspect": ["", {...spec, mods: [...spec.mods, {...paint, name: "missing", sha1: "a".repeat(40)}]}],
    "PUT archives/{sha1}": [paint.sha1 + "?name=paint&version=1.0.0", f.bytes, paint],
    "GET sources/{id}/artwork": [id + "/artwork?search=png&limit=2", undefined, {search: "png", limit: 2}],
    "GET sources/{id}/originals/{sha256}": [id + "/originals/" + file.sha256 + "?" + new URLSearchParams({path: file.path, size: file.size})],
    "PUT applications/{name}": ["atlas", {required: [item], optional: [{...item, name: "absent"}]}], "DELETE applications/{name}": ["atlas"],
    "POST revisions/{revision}/batch": [revision + "/batch", [item, signal]], "POST revisions/{revision}/rail-profile": [revision + "/rail-profile"],
    "POST revisions/{revision}/icon-menu": [revision + "/icon-menu", ["item", "entity"]],
    "GET revisions/{revision}/icons/{category}": [revision + "/icons/item"],
    "GET revisions/{revision}/belts": [revision + "/belts"], "GET revisions/{revision}/pipes": [revision + "/pipes"],
    "GET revisions/{revision}/vehicles": [revision + "/vehicles"],
    "POST revisions/{revision}/machines": [revision + "/machines", [{type: "rail-signal", name: "signal", options: {connections: {}}}, {type: "pump", name: "none"}]],
    "GET revisions/{revision}/images/{sha256}": [revision + "/images/" + hash("sha256", await service.image(revision, await original(), strip)) + "?original=" + strip],
  };
  async function original() {
    const [{image}] = await service.batch(revision, [{kind: "original", path: strip}]);
    return image.sha256;
  }
  const rows = [...(await read("contracts/README.md")).matchAll(/^\| (GET|POST|PUT|DELETE) \| `([^`?]+)[^`]*` \| (?:`(\w+)`|—) \| (?:`(\w+)`|PNG) \|/gm)];
  assert.deepEqual(rows.map(([, method, path]) => method + " " + path).sort(), Object.keys(samples).sort());
  // Use a selected pack for the dashboard, and withdraw everything at the end.
  const order = ([, method]) => ["POST", "PUT", "GET", "DELETE"].indexOf(method);
  for (const [, method, path, request, answer] of rows.sort((a, b) => order(a) - order(b))) {
    const name = method + " " + path, [rest, body, value = body] = samples[name], binary = Buffer.isBuffer(body);
    if (request) assert(allows(request, value), name + ": " + ajv.errorsText(ajv.getSchema("api#/definitions/" + request).errors));
    else assert.equal(body, undefined, name + " has no description of its request");
    const reply = await fetch(http.url + "/v1/" + path.split("/")[0] + (rest && "/" + rest), {method, body: binary ? body : JSON.stringify(body),
      headers: {authorization: "Bearer admin", "content-type": binary ? "application/zip" : "application/json"}});
    // Downloads are switched off here. Their answer is a part of the dashboard as well.
    if (name === "POST clients" || name === "POST account" && !supported) {
      assert.equal(reply.status, 400);
      assert(allows("error", await reply.json()));
      if (name === "POST clients") assert(allows(answer, service.dashboard().downloads));
      continue;
    }
    assert.equal(reply.status, 200, name);
    // This answer stays open, so only its first message is read here.
    if (name === "GET events") {
      const reader = reply.body.getReader(), {value} = await reader.read();
      assert(allows(answer, JSON.parse(/^data: (.+)\n\n$/.exec(Buffer.from(value))[1])));
      await reader.cancel();
      continue;
    }
    assert(allows("work", JSON.parse(reply.headers.get("x-asset-work"))));
    if (!answer) assert.equal(reply.headers.get("content-type"), "image/png");
    else assert(allows(answer, await reply.json()), name + ": " + ajv.errorsText(ajv.getSchema("api#/definitions/" + answer).errors));
  }
  const sources = await read("packages/service/src/api/http.js") + await read("packages/service/src/api/events.js");
  const routed = [...sources.matchAll(/\bservice\.(\w+)\(/g)].map(([, name]) => name);
  assert.deepEqual([...called].sort(), [...new Set(routed)].sort(), "A route is missing in the contract");
});

// Every version of a value with one part replaced, removed or added.
const junk = [null, "", 0, -1, 1, 1.5, 15, 16, 1e300, 2 ** 53, "x", "x ", "é", [], [1], {}, true, false, "a".repeat(128), "a".repeat(129),
  "a".repeat(257), "a".repeat(513), "core", "Con", "com1.x", "lpt0", "a/b", "2.1", "2.1.25", "2.1.25 ", "２.1.25", "a".repeat(40), "A".repeat(40), "a".repeat(64),
  "original", "icon", "sprite", "elevated", "AAAA", "AgABABkAAAAAAB==", "__a__/x.PNG", "__a__/.png", "__a__/b/.png", "__a__/b//c.png", "__a__/../c.png",
  "__a__/b /c.png", "__a.__/c.png", "____/c.png", "__a__/c.png\n", "__a__/c\u2028d.png", "a__a__/c.png", "__a__b__/c:d.png", "__a__b__/c d.png"];
function* variants(value) {
  yield* junk;
  if (!value || typeof value !== "object") return;
  const copy = change => { const next = structuredClone(value); change(next); return next; };
  for (const key of Object.keys(value)) {
    yield copy(next => Array.isArray(next) ? next.splice(key, 1) : delete next[key]);
    for (const part of variants(value[key])) yield copy(next => { next[key] = part; });
  }
  if (!Array.isArray(value)) for (const key of ["extra", "capped", "state", "type", "name", "enabled", "expected", "sha1"]) {
    if (!Object.hasOwn(value, key)) for (const part of junk) yield {...value, [key]: part};
  }
}

test("the contract refuses the same requests as the service", async t => {
  const f = await setup(t), {service, id, revision, spec, paint} = f;
  const columns1 = {stone_path_background: 2, stone_path: 1, ties: 2, backplates: 1, metals: 2};
  const queries = [{...item, capped: true}, signal, {kind: "sprite", type: "straight-rail", name: "rail", state: {direction: 8, columns1}}, {kind: "original", path: strip}];
  // Without any game or mod here, a pack is only checked for itself.
  const empty = await openService({directory: join(f.dir, "empty")});
  t.after(() => empty.close());
  // The mod has the game's version, because a schema can't compare the two.
  const mods = spec.mods.map(mod => ({...mod, version: spec.game}));
  const pack = {...spec, mods, installation: id, build: 88022, settings: settings(0)};
  const requests = {
    pack: [empty.inspect, pack], archivePin: [async pin => modPin(pin), paint], label: [async name => service.pointer(name), "default"],
    select: [value => empty.select("other", value.spec, value), {spec: {game: spec.game, mods}, packId: 1, expected: "x"}],
    retry: [value => service.retry("default", value.generation), {generation: "x"}],
    account: [service.checkAccount, {version: "2.1.25", edition: "alpha", username: "engineer", token: "test"}],
    artworkQuery: [value => service.listArtwork(id, value), {search: "png", offset: 0, limit: 200}],
    declarations: [value => service.declare("atlas", value), {required: queries, optional: [{kind: "icon", category: "item"}], selections: ["default"]}],
    batch: [value => service.batch(revision, value), queries],
    iconCategories: [value => service.iconMenu(revision, value), ["item"]],
    machineQueries: [value => service.machines(revision, value), [{type: "rail-signal", name: "signal", options: {direction: 4}}, {type: "pump", name: "none"}]],
  };
  if (!supported) delete requests.account;
  let refused = 0;
  for (const [name, [send, sample]] of Object.entries(requests)) {
    assert(allows(name, sample), name + ": " + ajv.errorsText(ajv.getSchema("api#/definitions/" + name).errors));
    const seen = new Set();
    for (const value of variants(sample)) {
      const text = JSON.stringify(value);
      // The HTTP interface refuses anything but an object or a list itself, and an address is never a list.
      if (seen.has(text) || name === "artworkQuery" && Array.isArray(value) || name !== "label" && (!value || typeof value !== "object")) continue;
      seen.add(text);
      // Nor can a schema tell that well-formed settings belong to another version.
      const start = (value?.spec ?? value)?.settings;
      if (typeof start === "string" && start !== pack.settings && allows(name, value)) {
        assert(Buffer.from(start, "base64").toString("base64") === start && start.length >= 12);
        continue;
      }
      const error = await send(JSON.parse(text)).then(() => undefined, error => error);
      // Only the state of the service decides about another status, such as an unknown generation.
      if (allows(name, value)) assert.notEqual(error?.status, 400, name + " allows " + text.slice(0, 600) + ": " + error?.message);
      else {
        assert(error instanceof Refusal, name + " refuses " + text.slice(0, 600) + ", and the service answers " + (error?.stack ?? "normally"));
        refused++;
      }
    }
  }
  assert(refused > 1000);
});
