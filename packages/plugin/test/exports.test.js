import assert from "node:assert/strict";
import test from "node:test";
import {exporter} from "../controller/exports.js";

const version = "2.1.25", pair = {packId: 2, version};
const mods = [{name: "base", version}, {name: "space-age", version}];

function setup({clients = [], prepared = [], select = async () => ({revision: "b"}), pointer = async () => ({})} = {}) {
  const selected = [];
  const client = {
    dashboard: async () => ({clients, prepared}), pointer,
    select: async (...args) => { selected.push(args); return select(); },
  };
  let handler, live = client;
  const api = exporter({controller: {handle: (type, f) => { handler = f; }}, logger: {warn() {}},
    connection: () => ({client: live, name: "main"}), followMs: 5, describe: () => ({game: version, mods, packId: 2}), supply: async () => false, inputKey: () => "now"});
  return {api, selected, start: () => handler(pair), restart() { live = {...client}; }};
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

test("an export that outlasts its request is followed to the end", async t => {
  const timeout = async () => { throw Object.assign(new TypeError("fetch failed"), {cause: {code: "UND_ERR_HEADERS_TIMEOUT"}}); };
  let asked = 0, last = {phase: "available", revision: "d"};
  const pointer = async () => ++asked < 4 ? {phase: "resolving"} : last;
  const f = setup({select: timeout, pointer});
  await f.start();
  await t.waitFor(() => assert.equal(asked, 4));
  await t.waitFor(() => assert.deepEqual(f.api.jobs(), []));
  asked = 0;
  last = {phase: "failed", error: "Bad mod."};
  await f.start();
  await t.waitFor(async () => assert.deepEqual(await shown(f), ["Bad mod.", true]));
  // The restarted library has lost the work.
  const g = setup({select: timeout, pointer: async () => ({phase: "resolving"})});
  await g.start();
  g.restart();
  await t.waitFor(async () => assert.match((await shown(g))[0], /restarted/));
});
