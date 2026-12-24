import assert from "node:assert/strict";
import test from "node:test";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {ModPack} from "@clusterio/lib";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {controllerOf, exportName, requestKey} from "@solarcloud7/factorio-asset-service/packs";
import {listen, openService} from "../../service/src/index.js";
import {parseSpec} from "../../service/src/packs/spec.js";
import {exporter} from "../controller/exports.js";
import {describePack} from "../controller/pack.js";
import {patiently} from "../controller/patience.js";
import {recorder} from "./artwork-fixture.mjs";

const version = "2.1.25", pair = {packId: 2, version};
const mods = [{name: "base", version}, {name: "space-age", version}];

function setup({clients = [], prepared = [], select = async () => ({revision: "b"}), pointer = async () => ({}), retry} = {}) {
  const selected = [], {log, logger} = recorder();
  const client = {
    dashboard: async () => ({clients, prepared}), pointer, retry,
    select: async (...args) => { selected.push(args); return select(); },
  };
  let handler, live = client;
  const api = exporter({controller: {handle: (type, f) => { handler = f; }}, logger, audit() {},
    connection: () => ({client: live, name: "main"}), describe: () => ({game: version, mods, packId: 2}), supply: async () => ({}), inputKey: () => "now"});
  return {api, selected, log, start: () => handler(pair), restart() { live = {...client}; }};
}
const shown = f => f.api.open(pair).then(({revision}) => revision, ({message, exportFailed}) => [message, exportFailed]);

test("looking at a pair never starts an export", async () => {
  const f = setup();
  assert.deepEqual(await shown(f), ["This hasn't been exported yet.", true]);
  assert.deepEqual(f.selected, []);
});

test("the latest finished artwork opens while the pair is exported again", async () => {
  const row = {...pair, requestKey: "old", preparedAt: "2026-12-22T10:00:00Z", revision: "a"};
  const never = Promise.withResolvers(), f = setup({prepared: [row], select: () => never.promise});
  await f.start();
  assert.equal(f.api.jobs().length, 1);
  assert.equal(await shown(f), "a");
  const g = setup({prepared: [{...row, preparedAt: "2026-12-23T10:00:00Z"}, {...row, requestKey: "now", revision: "c"}]});
  assert.equal(await shown(g), "c", "The one that is up to date wins");
  const h = setup({select: () => never.promise});
  await h.start();
  assert.deepEqual(await shown(h), ["This export is still running.", true]);
});

test("a failed export reaches the log with its reason", async t => {
  const f = setup({select: async () => { throw new Error("No room left."); }});
  await f.start();
  await t.waitFor(async () => assert.match((await shown(f))[0], /^The Asset Library gave an unexpected answer/));
  assert.ok(f.log.some(([level, text]) => level === "warn" && /export failed.*No room left/.test(text)), JSON.stringify(f.log));
});

test("game files without Space Age are explained before Factorio starts", async t => {
  const client = (...names) => ({version, verification: "verified", bundled: names.map(name => ({name, version}))});
  const f = setup({clients: [client("core", "base")]});
  await f.start();
  await t.waitFor(async () => assert.match((await shown(f))[0], /doesn't include Space Age/));
  assert.deepEqual(f.selected, []);
  const g = setup({clients: [client("core", "base", "space-age")]});
  await g.start();
  await t.waitFor(() => assert.equal(g.selected.length, 1));
});

test("an export that outlasts its request is joined until it ends", async t => {
  const timeout = async () => { throw Object.assign(new TypeError("fetch failed"), {cause: {code: "UND_ERR_HEADERS_TIMEOUT"}}); };
  let left = 2, last = {phase: "available", revision: "d"};
  const asked = [], f = setup({select: timeout, pointer: async () => ({phase: "resolving", generation: "g"}), async retry(name, generation) {
    asked.push([name, generation]);
    return left-- ? timeout() : last;
  }});
  await f.start();
  await t.waitFor(() => assert.deepEqual(f.api.jobs(), []));
  assert.deepEqual(asked, Array(3).fill(["main:2.1.25:2", "g"]));
  assert.deepEqual(f.log, []);
  [left, last] = [0, {phase: "failed", error: "Bad mod."}];
  await f.start();
  await t.waitFor(async () => assert.deepEqual(await shown(f), ["Bad mod.", true]));
  // The connection to a restarted library is a new one.
  const g = setup({select: () => { g.restart(); return timeout(); }});
  await g.start();
  await t.waitFor(async () => assert.match((await shown(g))[0], /restarted/));
});

test("a finished selection is asked for once more, because its name alone doesn't say what is missing", async () => {
  const answer = {phase: "incomplete", revision: "r", missing: [{kind: "archive"}]}, asked = [];
  const client = {pointer: async () => ({phase: "resolved", revision: "r", generation: "g"}), retry: async (...args) => { asked.push(args); return answer; }};
  const late = async () => { throw Object.assign(new Error("Late"), {name: "TimeoutError"}); };
  assert.equal(await patiently(client, "main", late, () => {}), answer);
  assert.deepEqual(asked, [["main", "g"]]);
});

test("an export that finds unreadable game files says so instead of asking for a download", async t => {
  const missing = [{kind: "installation", game: version}], reason = "The Factorio files couldn't be read right now.";
  for (const [clients, shows] of [[[], "Download Factorio 2.1.25 first."],
    [[{version, verification: "checking", bundled: [], reason}], reason]]) {
    const f = setup({clients, select: async () => ({phase: "acquiring", missing})});
    await f.start();
    await t.waitFor(async () => assert.deepEqual(await shown(f), [shows, true]));
  }
});

test("the name of an exported selection says which controller it belongs to", () => {
  for (const controller of ["clusterio.default", "cluster", "cluster:test", "cluster:2.1.25", "cluster:2.1.25:3"]) {
    assert.equal(controllerOf(exportName(controller, {version: "2.0.76", packId: 12})), controller);
  }
  assert.equal(controllerOf("cluster:test"), "cluster:test");
  // A name that ends like an export always is one, so no controller can use it for its default.
  assert.equal(controllerOf("cluster:2.1.25:3"), "cluster");
});

test("a pack has the same key here and in the selection the service keeps", () => {
  const pack = Object.assign(new ModPack(), {id: 1, factorioVersion: version});
  for (const [name, change] of [["zebra", {sha1: "1".repeat(40)}], ["base", {}], ["Alien", {sha1: "2".repeat(40)}], ["quality", {}]]) {
    pack.mods.set(name, {name, version: change.sha1 ? "1.2.3" : version, enabled: true, ...change});
  }
  const keys = [undefined, {value: true}, {value: 7}].map(option => {
    if (option) pack.settings.startup.set("option", option);
    const {inputKey, ...spec} = describePack(pack);
    assert.equal(requestKey(parseSpec(spec)), inputKey);
    return inputKey;
  });
  assert.equal(new Set(keys).size, 3);
});

test("two controllers with similar names can't change or see each other's selections", async t => {
  const directory = await mkdtemp(join(tmpdir(), "names-test-")), service = await openService({directory, run: assert.fail});
  t.after(async () => {
    await service.close();
    await rm(directory, {recursive: true, force: true, maxRetries: 4});
  });
  const connect = async controller => {
    const http = await listen(service, {readToken: "reader", controllerToken: "controller", controllerSelection: controller});
    const client = AssetLibrary.connectService({url: http.url, token: "controller"});
    t.after(async () => {
      await client.close();
      await http.close();
    });
    return {client, own: [controller, exportName(controller, pair)]};
  };
  const controllers = await Promise.all(["cluster", "cluster:test"].map(connect));
  const spec = {game: version, mods: [{name: "base", version}]};
  for (const {client, own} of controllers) {
    for (const [i, name] of own.entries()) await client.select(name, spec, {packId: i + 1});
  }
  const generations = () => controllers.flatMap(({own}) => own).map(name => service.pointer(name).generation);
  const before = generations();
  for (const [i, {client}] of controllers.entries()) {
    for (const name of controllers[1 - i].own) {
      const {generation} = service.pointer(name);
      for (const change of [client.select(name, spec, {packId: 9}), client.retry(name, generation), client.remove(name, generation)]) {
        await assert.rejects(change, {status: 403}, name);
      }
    }
    assert.deepEqual((await client.dashboard()).exports.map(({packId}) => packId), [1, 2]);
  }
  assert.deepEqual(generations(), before);
});
