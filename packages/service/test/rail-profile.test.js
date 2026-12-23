import assert from "node:assert/strict";
import {mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {setTimeout as delay} from "node:timers/promises";
import {settings as startup} from "../../../test/fixtures/lifecycle.mjs";
import {tracks} from "../../../test/fixtures/rails.mjs";
import {openService} from "../src/index.js";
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
  const resolver = {withMeasurementInputs: (resolved, use) => {
    assert.equal(resolved, pack);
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
  t.mock.timers.enable({apis: ["setTimeout"]});
  const f = await fixture(t);
  const measure = f.open();
  for (f.log of [null, log().replace("88022", "88023"), log().replace("123", "456"),
    log().replace("base: 2", "base: 4"), log().replace("ids: 0", "ids: 1"), log() + "\n0.5 Checksum of extra: 3",
    log([rails[0]]), log([rails[0], {...rails[1], prototypeId1: 55}]), log().replace("55", "0"),
    log().replace("straight-rail", "curved-rail-b"), log() + "\n0.5 Error GlobalModSettings"]) {
    const before = f.runs;
    const failure = await measure(pack);
    assert.equal(f.runs, before + 1);
    assert.match(failure.reason, /rail/i);
    assert.doesNotMatch(failure.reason, /private path/);
    assert.equal(failure.rows, undefined);
    t.mock.timers.tick(60_000);
  }
  f.log = log();
  f.inputs.settings = Buffer.from("changed");
  assert.match((await measure(pack)).reason, /rail/i);
  f.inputs.settings = settings;
  t.mock.timers.tick(60_000);
  assert.deepEqual((await measure(pack)).rows, rails);
});

test("failed measurements cool down per revision, then one fresh attempt can recover", async t => {
  t.mock.timers.enable({apis: ["setTimeout"]});
  const f = await fixture(t);
  const measure = f.open();
  f.log = null;
  const failure = await measure(pack);
  assert.match(failure.reason, /evidence/);
  assert.equal(await stat(join(f.root, "rail-ids-v1", pack.revision + ".json"), {throwIfNoEntry: false}), undefined);
  f.log = log();
  const failedWorkspace = f.cwd;
  assert.deepEqual(await measure(pack), failure);
  t.mock.timers.tick(59_999);
  assert.deepEqual(await measure(pack), failure);
  assert.equal(f.runs, 1);
  t.mock.timers.tick(1);
  const [a, b] = await Promise.all([measure(pack), measure(pack)]);
  assert.equal(f.runs, 2);
  assert.notEqual(f.cwd, failedWorkspace);
  assert.deepEqual(a.rows, rails);
  assert.deepEqual(b, a);
  assert.deepEqual(await f.open()(pack), a);
  assert.equal(f.runs, 2);
});

async function railService(t, run) {
  const f = await tracks(t);
  const options = {...f.options, run: (...args) => run(args[1].includes("--create") ? "measure" : "resolve",
    () => f.options.run(...args))};
  const service = await openService(options);
  t.after(() => service.close());
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  const select = id => service.select("track-" + id, {...f.spec, settings: startup(id)});
  return {service, select, options};
}

for (const [first, second] of [["measure", "measure"], ["measure", "resolve"],
  ["resolve", "measure"], ["resolve", "resolve"]]) {
  test(`one Factorio slot across revisions: ${first} then ${second}`, {timeout: 10_000}, async t => {
    const started = Promise.withResolvers();
    const events = [];
    let armed = false;
    const failFirst = first === "measure" && second === "resolve";
    const {service, select} = await railService(t, async (job, run) => {
      if (!armed) return run();
      events.push("start " + job);
      try {
        if (events.length === 1) {
          started.resolve();
          // Keep the first fake process alive while the other request reaches the launcher.
          await delay(150);
          if (failFirst) throw new Error("interrupted");
        }
        return await run();
      } finally { events.push("end " + job); }
    });
    async function request(kind, id) {
      if (kind === "resolve") return () => select(id);
      const {revision} = await select(id);
      return () => service.railProfile(revision);
    }
    const a = await request(first, 34), b = await request(second, 46);
    armed = true;
    const pending = a();
    await started.promise;
    const [one, two] = await Promise.all([pending, b()]);
    assert.deepEqual(events, ["start " + first, "end " + first, "start " + second, "end " + second]);
    if (failFirst) {
      assert.ok(one.gaps.some(gap => gap.part === "measurement"));
      assert.deepEqual(await a(), one);
      assert.equal(events.length, 4);
      assert.ok((await service.railProfile(two.revision)).captureDigest, "other revisions can still measure");
    } else assert.ok(first === "measure" ? one.captureDigest : one.revision);
    assert.ok(second === "measure" ? two.captureDigest : two.revision);
    assert.notEqual(one.revision, two.revision);
  });
}

test("a cold profile can rebuild its own dump before measuring and reuse both after restart", {timeout: 10_000}, async t => {
  const jobs = [];
  const {service, select, options} = await railService(t, (job, run) => {
    jobs.push(job);
    return run();
  });
  const {revision, definitionIdentity} = await select(34);
  await service.close();
  await rm(join(options.directory, "definitions", definitionIdentity.inputKey, "data-raw-dump.json"));
  const cold = await openService(options);
  t.after(() => cold.close());
  const profile = await cold.railProfile(revision);
  assert.ok(profile.captureDigest);
  await cold.close();
  const restarted = await openService(options);
  t.after(() => restarted.close());
  assert.deepEqual(await restarted.railProfile(revision), profile);
  assert.deepEqual(jobs, ["resolve", "resolve", "measure"]);
});

test("a queued measurement verifies its client when the worker becomes free", {timeout: 10_000}, async t => {
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  const jobs = [];
  const {service, select} = await railService(t, async (job, run) => {
    jobs.push(job);
    if (jobs.length === 2) {
      started.resolve();
      await release.promise;
    }
    return run();
  });
  const {revision} = await select(34);
  const core = await service.withInputs(revision, async inputs => inputs.roots.core);
  const busy = select(46);
  await started.promise;
  const queued = service.railProfile(revision);
  try {
    await delay(150);
    await writeFile(join(core, "unexpected.lua"), "");
  } finally { release.resolve(); }
  const [other, profile] = await Promise.all([busy, queued]);
  assert.ok(other.revision);
  assert.deepEqual(jobs, ["resolve", "resolve"]);
  assert.ok(profile.gaps.some(gap => gap.part === "measurement"));
});
