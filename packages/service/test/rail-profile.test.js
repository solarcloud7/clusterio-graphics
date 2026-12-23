import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {railMeasurements} from "../src/definitions/rail-ids.js";
import {digest, identity} from "../src/storage/store.js";

const probe = "asset-library-rail-ids";
const rails = [{name: "renamed", type: "straight-rail", prototypeId1: 55},
  {name: "other", type: "curved-rail-a", prototypeId1: 56}];
const settings = Buffer.from("pinned settings");
const definitionIdentity = {game: "2.1.25", build: 88022, edition: "full", prototypeChecksum: "123",
  mods: [{name: "base", version: "2.1.25"}], settingsSha256: digest(settings), checksums: {core: "1", base: "2"}};
const pack = {revision: identity(definitionIdentity), definitionIdentity,
  prototypes: {"straight-rail": {renamed: {}}, "curved-rail-a": {other: {}}}};

export function log(rows = rails) {
  return ["0.000 Test; Factorio 2.1.25 (build 88022, full)",
    "0.100 Checksum of base: 2", "0.100 Checksum for core: 1", "0.100 Checksum of " + probe + ": 0",
    "0.200 Prototype list checksum: 123", "0.300 Checksum for script __base__/control.lua: 5",
    "0.400 Script @__" + probe + "__/control.lua:12: Rail IDs " + JSON.stringify(rows)].join("\n");
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "rail-measurement-"));
  t.after(() => rm(root, {recursive: true, force: true, maxRetries: 4}));
  const inputs = {executable: "test-client", roots: {core: join(root, "data/core")}, settings,
    builtins: ["base", "quality"], attachMods: async () => {}};
  const state = {runs: 0, log: log(), inputs};
  const resolver = {withInputs: (revision, use) => {
    assert.equal(revision, pack.revision);
    return use(inputs);
  }};
  async function run(binary, args, {cwd, env, timeout}) {
    state.runs++;
    state.cwd = cwd;
    assert.equal(binary, inputs.executable);
    assert.ok(args.includes("--create"));
    assert.equal(env.HOME, cwd);
    assert.ok(timeout > 0);
    const dir = join(cwd, "mods");
    assert.deepEqual(JSON.parse(await readFile(join(dir, "mod-list.json"))).mods,
      [{name: "base", enabled: true}, {name: "quality", enabled: false}, {name: probe, enabled: true}]);
    assert.deepEqual(await readFile(join(dir, "mod-settings.dat")), settings);
    assert.match(await readFile(join(dir, probe + "_1.0.0/control.lua"), "utf8"), /pairs\(prototypes.entity\)/);
    if (!state.log) throw new Error("private path");
    await writeFile(join(cwd, "factorio-current.log"), state.log);
  }
  return Object.assign(state, {root, open: () => railMeasurements({root}, resolver, {run})});
}

test("one verified measurement per revision survives a restart and detects damaged evidence", async t => {
  const f = await fixture(t);
  const measure = f.open();
  assert.equal(f.runs, 0);
  const [a, b] = await Promise.all([measure(pack), measure(pack)]);
  assert.equal(f.runs, 1);
  assert.deepEqual(a.rows, rails);
  assert.deepEqual(b, a);
  assert.match(a.captureDigest, /^[0-9a-f]{64}$/);
  assert.equal(await stat(f.cwd, {throwIfNoEntry: false}), undefined);
  assert.deepEqual(await f.open()(pack), a);
  assert.equal(f.runs, 1);
  await writeFile(join(f.root, "rail-ids-v1", pack.revision + ".json"), "{}");
  assert.match((await measure(pack)).reason, /evidence/i);
  assert.equal(f.runs, 1);
});

test("a failed or contradictory run never becomes evidence and a later request can recover", async t => {
  const f = await fixture(t);
  const measure = f.open();
  for (f.log of [null, log().replace("88022", "88023"), log().replace("123", "456"),
    log().replace("base: 2", "base: 4"), log().replace("ids: 0", "ids: 1"), log() + "\n0.5 Checksum of extra: 3",
    log([rails[0]]), log([rails[0], {...rails[1], prototypeId1: 55}]), log().replace("55", "0"),
    log().replace("straight-rail", "curved-rail-b"), log() + "\n0.5 Error GlobalModSettings"]) {
    const failure = await measure(pack);
    assert.match(failure.reason, /rail/i);
    assert.doesNotMatch(failure.reason, /private path/);
    assert.equal(failure.rows, undefined);
  }
  f.log = log();
  f.inputs.settings = Buffer.from("changed");
  assert.match((await measure(pack)).reason, /rail/i);
  f.inputs.settings = settings;
  assert.deepEqual((await measure(pack)).rows, rails);
});
