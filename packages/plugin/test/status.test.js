import assert from "node:assert/strict";
import {test} from "node:test";
import {Value} from "@sinclair/typebox/value";
import {ModPack} from "@clusterio/lib";
import {artworkFixture} from "./artwork-fixture.mjs";
import {ClientDownloadRequest, LibraryStatusRequest} from "../index.js";
import {attachStatus} from "../controller/status.js";
import {libraryStatusClient} from "../web/status.js";
import {statusFixtures} from "./status-fixtures.mjs";

test("status fixtures and browser request match the closed control contract", async () => {
  assert.equal(LibraryStatusRequest.permission, "graphics.status");
  assert(!Value.Check(LibraryStatusRequest.jsonSchema, {action: "rebuild"}));
  const schema = LibraryStatusRequest.Response.jsonSchema;
  for (const [key, value] of Object.entries(statusFixtures)) {
    assert(Value.Check(schema, value), key);
    const client = libraryStatusClient({async send(request) {
      assert(request instanceof LibraryStatusRequest);
      assert.deepEqual({...request}, {});
      return value;
    }});
    assert.deepEqual(await client.getStatus(), value);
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
  attachStatus({handle(type, f) { if (type === LibraryStatusRequest) handle = f; }}, () => ({client, job}));
  assert(!JSON.stringify(await handle()).includes("secret"));
  client.dashboard = async () => { job = {}; return statusFixtures.ready; };
  assert.equal((await handle()).code, "unavailable");
  client.dashboard = async () => ({...statusFixtures.ready, token: "secret"});
  assert.equal((await handle()).code, "incompatible");
});

test("status reads a scoped service snapshot through the control link and denies reader tokens", async t => {
  const {control, controller, fields, service, http, hooks} = await artworkFixture(t);
  const web = libraryStatusClient(control);
  const denied = await fetch(http.url + "/v1/dashboard", {headers: {authorization: "Bearer reader"}});
  assert.equal(denied.status, 403);
  assert.equal((await web.getStatus()).selected, null);
  await service.select("other", {game: "2.0.12", mods: [{name: "base", version: "2.0.12"}]});
  const pack = ModPack.fromJSON({id: 12, name: "Space Age 2.1", factorio_version: "2.1"});
  controller.modPacks.set(pack.id, pack);
  fields["controller.default_mod_pack_id"] = pack.id;
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  assert.equal((await web.getStatus()).selected.reason, "Choose which Factorio 2.1 release to use.");
  fields["graphics.game_version"] = "2.1.25";
  await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
  await t.waitFor(() => assert.equal(service.pointer("clusterio.default").phase, "acquiring"));
  const status = await web.getStatus();
  assert.equal(status.selected.state, "waiting_for_client");
  assert.equal(status.selected.declaredTarget, "2.1");
  assert.equal(status.selected.name, pack.name);
  assert.deepEqual(status.selected.applications, []);
  assert.deepEqual(status.missingClients.map(x => x.version), ["2.1.25"]);
  assert(!JSON.stringify(status).includes("other"));
});

test("a download needs an account and a waiting pack, and its token never reaches the browser", async t => {
  const sent = [], handlers = new Map();
  let account, failure, reply = statusFixtures.waiting;
  const client = {
    async dashboard() { return structuredClone({...reply, downloads: {blocked: null, current: null}}); },
    async downloadClient(options) {
      if (failure) throw failure;
      sent.push(options);
    },
  };
  attachStatus({handle: (type, f) => handlers.set(type, f)}, () => ({client}), () => account);
  const start = version => handlers.get(ClientDownloadRequest)(new ClientDownloadRequest({version}));
  const status = () => handlers.get(LibraryStatusRequest)(new LibraryStatusRequest({}));
  assert.equal(ClientDownloadRequest.permission, "graphics.manage");
  for (const version of ["../2.1.25", "2.1", "stable"]) assert(!Value.Check(ClientDownloadRequest.jsonSchema, {version}));
  assert.equal((await status()).downloads.account, false);
  assert.match((await start("2.1.25")).error, /username and token/);
  account = {username: "engineer", token: "private-token"};
  assert.equal((await status()).downloads.account, true);
  assert.match((await start("2.0.1")).error, /No selected pack/);
  assert.deepEqual(await start("2.1.25"), {});
  assert.deepEqual(sent, [{version: "2.1.25", edition: "expansion", ...account}]);
  failure = Object.assign(new Error("Another client is downloading"), {status: 400});
  assert.equal((await start("2.1.25")).error, failure.message);
  failure = new Error("private-token");
  for (const value of [await start("2.1.25"), await status()]) assert(!JSON.stringify(value).includes("private-token"));
});
