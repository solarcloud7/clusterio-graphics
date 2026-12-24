import assert from "node:assert/strict";
import test from "node:test";
import {exporter} from "../controller/exports.js";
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
  [left, last] = [0, {phase: "failed", error: "Bad mod."}];
  await f.start();
  await t.waitFor(async () => assert.deepEqual(await shown(f), ["Bad mod.", true]));
  // The connection to a restarted library is a new one.
  const g = setup({select: () => { g.restart(); return timeout(); }});
  await g.start();
  await t.waitFor(async () => assert.match((await shown(g))[0], /restarted/));
});
