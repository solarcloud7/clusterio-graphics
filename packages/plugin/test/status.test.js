import assert from "node:assert/strict";
import {test} from "node:test";
import {Value} from "@sinclair/typebox/value";
import {ModPack, SubscriptionController} from "@clusterio/lib";
import {artworkFixture, recorder} from "./artwork-fixture.mjs";
import {ClientDownloadRequest, LibraryStatusRequest} from "../index.js";
import {failureLog} from "../controller/failures.js";
import {attachStatus, exportStates, isActive} from "../controller/status.js";
import {statusFixtures} from "./status-fixtures.mjs";
import {client, pack, status} from "./status-replies.mjs";

test("the status examples match the closed contract of the request", () => {
  assert.equal(LibraryStatusRequest.permission, "asset_library.status");
  assert(!Value.Check(LibraryStatusRequest.jsonSchema, {action: "rebuild"}));
  const schema = LibraryStatusRequest.Response.jsonSchema;
  for (const [key, value] of Object.entries(statusFixtures)) {
    assert(Value.Check(schema, value), key);
  }
  const bad = structuredClone(statusFixtures.ready);
  delete bad.selected.applications;
  assert(!Value.Check(schema, bad));
  assert(!Value.Check(schema, {...statusFixtures.empty, path: "secret"}));
});

test("status bridge rejects stale replies and keeps transport errors private", async () => {
  let handle;
  const client = {async dashboard() { throw new Error("secret"); }};
  let job = {};
  attachStatus({subscriptions: new SubscriptionController(), handle(type, f) { if (type === LibraryStatusRequest) handle = f; }}, failureLog(recorder().logger), () => ({client, job}));
  assert(!JSON.stringify(await handle()).includes("secret"));
  client.dashboard = async () => { job = {}; return statusFixtures.ready; };
  assert.equal((await handle()).code, "unavailable");
  client.dashboard = async () => ({...statusFixtures.ready, token: "secret"});
  assert.equal((await handle()).code, "incompatible");
});

test("status reads a scoped service snapshot through the control link and denies reader tokens", async t => {
  const {status: web, controller, fields, service, http, hooks} = await artworkFixture(t);
  const denied = await fetch(http.url + "/v1/dashboard", {headers: {authorization: "Bearer reader"}});
  assert.equal(denied.status, 403);
  assert.equal((await web()).selected, null);
  await service.select("other", {game: "2.0.12", mods: [{name: "base", version: "2.0.12"}]});
  const pack = ModPack.fromJSON({id: 12, name: "Space Age 2.1", factorio_version: "2.1"});
  controller.modPacks.set(pack.id, pack);
  fields["controller.default_mod_pack_id"] = pack.id;
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  assert.equal((await web()).selected.reason, "Choose which Factorio 2.1 release to use.");
  fields["asset_library.game_version"] = "2.1.25";
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  await t.waitFor(() => assert.equal(service.pointer("clusterio.default").phase, "acquiring"));
  const status = await web();
  assert.equal(status.selected.state, "waiting_for_client");
  assert.equal(status.selected.declaredTarget, "2.1");
  assert.equal(status.selected.name, pack.name);
  assert.deepEqual(status.selected.applications, []);
  assert.deepEqual(status.missingClients.map(x => x.version), ["2.1.25"]);
  assert(!JSON.stringify(status).includes("other"));
});

test("a damaged choice for an instance is skipped and logged once, and the others stay", async t => {
  const good = {packId: 3, version: "2.1.25"};
  const choices = {7: good, 8: null, 9: {packId: "3", version: "2.1.25"}, 10: {packId: 3, version: "2.1"}, 11: "text", 12: {packId: 3}, x: good};
  const {status: web, log} = await artworkFixture(t, {fields: {"asset_library.instance_artwork": choices}});
  const {ok, reason, choices: shown} = await web();
  assert.ok(ok, reason);
  assert.deepEqual(shown, [{instanceId: 7, ...good}]);
  const lines = () => log.filter(([level, text]) => level === "warn" && text.includes("asset_library.instance_artwork"));
  assert.equal(lines().length, 6);
  assert.match(lines()[0][1], /8 null/);
  await web();
  assert.equal(lines().length, 6);
});

test("a failed read of the status is logged once with its reason, which stays out of the page", async t => {
  const {status: web, log} = await artworkFixture(t);
  await web();
  const {fetch} = globalThis;
  for (const [answer, text] of [[() => Response.json({error: "Private words"}, {status: 500}), /Private words/],
    [() => new Response("<html>Private words"), /Unexpected asset response/],
    [() => Response.json({schema: 9}), /format this plugin doesn't know/]]) {
    const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => url.endsWith("/dashboard") ? answer() : fetch(url, options));
    for (let i = 0; i < 3; i++) {
      const reply = await web();
      assert.equal(reply.ok, false);
      assert.doesNotMatch(reply.reason, /Private|<html/);
    }
    mock.restore();
    const [line, ...others] = log.splice(0);
    assert.match(line[1], text);
    assert.deepEqual(others, []);
    assert.equal((await web()).ok, true);
    assert.equal(log.splice(0)[0][0], "info");
  }
});

test("any chosen version can be downloaded with an account, and its token never reaches the browser", async t => {
  const pack = (...names) => ({mods: new Map(names.map(name => [name, {name, enabled: true}]))});
  const sent = [], handlers = new Map();
  let account, failure, reply = statusFixtures.waiting;
  const client = {
    async dashboard() { return structuredClone({...reply, downloads: {blocked: null, current: null}}); },
    async downloadClient(options) {
      if (failure) throw failure;
      sent.push(options);
    },
  };
  const modPacks = new Map([[5, pack("base")], [6, pack("base", "quality")]]);
  attachStatus({subscriptions: new SubscriptionController(), modPacks, handle: (type, f) => handlers.set(type, f)}, failureLog(recorder().logger), () => ({client}), () => account);
  const start = (version, packId) => handlers.get(ClientDownloadRequest)(new ClientDownloadRequest({version, ...(packId && {packId})}));
  const status = () => handlers.get(LibraryStatusRequest)(new LibraryStatusRequest({}));
  assert.equal(ClientDownloadRequest.permission, "asset_library.manage");
  for (const version of ["../2.1.25", "2.1", "stable"]) assert(!Value.Check(ClientDownloadRequest.jsonSchema, {version}));
  assert.equal((await status()).downloads.account, false);
  assert.match((await start("2.1.25")).error, /username and token/);
  account = {username: "engineer", token: "private-token"};
  assert.equal((await status()).downloads.account, true);
  // A pack without Space Age's mods needs only the smaller download.
  for (const packId of [5, 6]) assert.deepEqual(await start("2.0.76", packId), {});
  assert.deepEqual(sent.splice(0).map(({version, edition}) => version + " " + edition), ["2.0.76 alpha", "2.0.76 expansion"]);
  assert.deepEqual(await start("2.1.25"), {});
  assert.deepEqual(sent, [{version: "2.1.25", edition: "expansion", ...account}]);
  failure = Object.assign(new Error("Another client is downloading"), {status: 400});
  assert.equal((await start("2.1.25")).error, failure.message);
  failure = new Error("private-token");
  for (const value of [await start("2.1.25"), await status()]) assert(!JSON.stringify(value).includes("private-token"));
  client.dashboard = async () => { throw Object.assign(new Error("private-token"), {status: 500}); };
  assert.equal((await status()).reason, "The Asset Library failed. Its log says why.");
});

test("each version and pack has one export state, and finished artwork is never lost", () => {
  const at = "2026-12-22T19:44:14.440Z", later = "2026-12-23T10:00:00.000Z";
  const states = (exports, prepared, {key = "now", job, main, supplying} = {}) => [...exportStates({exports, prepared}, () => key,
    () => job, () => !!main, supplying).values()].map(({state, exportedAt, reason}) => [state, exportedAt, reason]);
  const pair = {packId: 1, version: "2.1.25"}, made = {...pair, requestKey: "now", preparedAt: at};
  const seen = (state, reason = null) => ({...pair, state, reason, missingMods: []});
  assert.deepEqual(states([], [made]), [["ready", at, null]]);
  assert.deepEqual(states([], [{...made, requestKey: "old"}]), [["changed", at, null]]);
  // The default and an instance can both have made it. The one that is up to date wins, then the newer one.
  for (const order of [rows => rows, rows => rows.toReversed()]) {
    assert.deepEqual(states([], order([made, {...made, requestKey: "old", preparedAt: later}])), [["ready", at, null]]);
    assert.deepEqual(states([], order([made, {...made, preparedAt: later}])), [["ready", later, null]]);
  }
  const old = [{...made, requestKey: "old"}];
  assert.deepEqual(states([seen("resolving")], old, {job: {task: Promise.resolve()}}), [["working", at, null]]);
  assert.deepEqual(states([seen("resolving")], [], {main: true}), [["working", null, null]]);
  assert.deepEqual(states([seen("resolving")], old), [["failed", at, "The export was interrupted. Start it again."]]);
  assert.deepEqual(states([seen("failed", "Why.")], old), [["failed", at, "Why."]]);
  assert.deepEqual(states([seen("waiting_for_client", "Missing.")], []), [["waiting", null, "Missing."]]);
  assert.deepEqual(states([{...seen("waiting_for_mods"), missingMods: [{name: "maraxsis", version: "1.42.1"}]}], []),
    [["waiting", null, "The mod file maraxsis 1.42.1 is missing."]]);
  assert.deepEqual(states([{...seen("waiting_for_mods"), missingMods: [{name: "a", version: "1.0.0"}, {name: "b", version: "2.0.0"}]}], []),
    [["waiting", null, "These mod files are missing: a 1.0.0, b 2.0.0."]]);
  assert.deepEqual(states([{...seen("waiting_for_mods"), missingMods: [{name: "maraxsis", version: "1.42.1"}]}], [], {main: true, supplying: true}),
    [["working", null, null]]);
});

test("only unfinished work is read more often", () => {
  assert.ok(isActive(status({selected: pack({state: "resolving"})})));
  assert.ok(isActive(status({selected: pack({state: "checking"})})));
  assert.ok(isActive(status({selected: pack({state: "resolved", coverage: {...pack().coverage, state: "checking"}})})));
  assert.ok(isActive(status({clients: [client({verification: "checking"})]})));
  assert.ok(!isActive(status({clients: [client({verification: "checking", reason: "Not right now."})]})), "Nothing happens until an export needs it");
  for (const state of ["ready", "resolved", "incomplete", "failed", "waiting_for_client", "waiting_for_mods"]) {
    assert.ok(!isActive(status({clients: [client()], selected: pack({state})})), state);
  }
  assert.ok(isActive(status({exports: [{packId: 1, version: "2.1.25", state: "working", exportedAt: null, reason: null}]})));
  assert.ok(!isActive({schema: 1, ok: false, code: "unreachable", reason: ""}));
});
