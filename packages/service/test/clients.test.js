import assert from "node:assert/strict";
import test from "node:test";
import {cp, mkdir, readFile, readdir, rename, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {openService} from "../src/index.js";
import {base, emitDump, game, image, installation} from "../../../test/fixtures/installation.mjs";

async function mounted(t) {
  const f = await installation(t);
  const root = join(f.dir, "clients");
  const dir = join(root, "renamed");
  await mkdir(root);
  await rename(f.client, dir);
  const bin = join(dir, "bin", process.arch === "arm64" ? "arm64" : "x64");
  await mkdir(bin, {recursive: true});
  const executable = join(bin, process.platform === "win32" ? "factorio.exe" : "factorio");
  await rename(join(dir, "test-client"), executable);
  const file = join(dir, "data/base/unused.png");
  const options = {directory: join(f.dir, "private"), clientRoot: root, async run(binary, args, {cwd, env}) {
    assert.equal(binary, executable);
    assert.equal(env.HOME, cwd);
    assert(!env.FACTORIO_ASSET_CONTROLLER_TOKEN);
    assert.equal(args.at(-1), "--dump-data");
    assert.equal((await readFile(join(cwd, "config.ini"), "utf8")).split("\n")[1], "read-data=" + join(dir, "data"));
    await emitDump(cwd, {item: {iron: {icon: "__base__/unused.png"}}, recipe: {}});
  }};
  return {...f, dir, executable, file, options};
}

const spec = {game, mods: [base]};
const query = {kind: "icon", category: "item", name: "iron"};
const selection = "clusterio.default";

test("mounted builds use no game objects, reuse a saved dump and serve verified originals after restart", async t => {
  const f = await mounted(t);
  const api = await openService(f.options);
  t.after(() => api.close());
  const [client] = api.dashboard().clients;
  assert.equal(client.verification, "verified");
  assert.equal(client.edition, "unknown");
  assert.equal(client.build, "unknown");
  const first = await api.select(selection, spec, {packId: 1});
  assert.equal(first.phase, "resolved", first.error);
  const initial = api.dashboard();
  assert.equal(initial.clients[0].edition, "full");
  assert.equal(initial.clients[0].build, 88022);
  assert.equal(initial.selected.resolution.outcome, "ran");
  assert.equal(initial.selected.resolution.reused, false);
  assert.equal(initial.selected.coverage.state, "untested");
  assert.deepEqual(initial.selected.applications, []);
  assert.equal(api.stats().storage.stored, 0);
  assert.equal(api.stats().acquisition.installations, 1);
  for (const folder of ["objects", "views"]) {
    await assert.rejects(readdir(join(f.options.directory, folder)), {code: "ENOENT"});
  }
  await api.close();
  const second = await openService({...f.options, run: assert.fail});
  t.after(() => second.close());
  const other = await second.select("other", spec, {packId: 2});
  assert.equal(other.revision, first.revision);
  const again = await second.select(selection, spec, {packId: 1});
  assert.equal(again.revision, first.revision);
  assert.equal(second.dashboard().selected.resolution.reused, true);
  assert.equal(second.stats().definitions.runs, 0);
  const [file] = (await second.listArtwork(client.manifest)).files;
  assert.deepEqual(await second.sourceOriginal(client.manifest, file.path, file.sha256, file.size), image([33]));
  const [result] = await second.batch(first.revision, [query]);
  assert.deepEqual(result.gaps, []);
  assert(result.image);
  await writeFile(f.file, image([99]));
  await assert.rejects(second.sourceOriginal(client.manifest, file.path, file.sha256, file.size));
  assert.equal(second.dashboard().clients[0].verification, "changed");
  assert.equal(second.dashboard().selected.state, "waiting_for_client");
  await second.close();
  const third = await openService(f.options);
  t.after(() => third.close());
  assert.equal(third.dashboard().clients[0].verification, "changed");
});

test("a missing or unexpected file prevents launch and keeps the old revision separate", async t => {
  for (const immutableClients of [false, true]) {
    const f = await mounted(t);
    const api = await openService({...f.options, immutableClients});
    t.after(() => api.close());
    const a = await api.select(selection, spec, {packId: 1});
    if (immutableClients) await rm(f.file);
    else await writeFile(join(f.dir, "extra.lua"), "changed");
    const b = await api.select(selection, {...spec, mods: [base, {...base, name: "quality"}]}, {packId: 2});
    assert(!b.revision);
    assert.equal(api.stats().definitions.runs, 1);
    const snapshot = api.dashboard();
    assert.equal(snapshot.clients[0].verification, "changed");
    assert.equal(snapshot.selected.previousRevision, a.revision);
    assert.equal(snapshot.selected.revision, null);
  }
});

test("two builds need a pin and a missing mount cannot silently switch an existing revision", async t => {
  const f = await mounted(t);
  const other = join(f.options.clientRoot, "second");
  const parked = join(f.options.clientRoot, ".offline");
  const open = async () => {
    const api = await openService({...f.options, run: assert.fail});
    t.after(() => api.close());
    return api;
  };
  const original = await openService(f.options);
  t.after(() => original.close());
  const [{manifest}] = original.dashboard().clients;
  const first = await original.select(selection, spec, {packId: 1});
  await original.close();
  await cp(f.dir, other, {recursive: true});
  await writeFile(join(other, "data/base/unused.png"), image([88]));
  const both = await open();
  assert.equal(both.dashboard().clients.length, 2);
  const ambiguous = await both.select("second", spec);
  assert.equal(ambiguous.phase, "failed");
  assert.match(ambiguous.error, /Pin the installation/);
  assert.equal((await both.select("second", {...spec, installation: manifest})).revision, first.revision);
  await both.close();
  await rename(f.dir, parked);
  const missing = await open();
  const snapshot = missing.dashboard(selection);
  assert.equal(snapshot.selected.state, "waiting_for_client");
  assert.equal(snapshot.selected.revision, first.revision);
  assert.equal(snapshot.missingClients[0].manifest, manifest);
  await missing.close();
  await rename(parked, f.dir);
  const recovered = await open();
  assert.equal((await recovered.select(selection, spec, {packId: 1})).revision, first.revision);
  assert.equal(recovered.dashboard().selected.state, "resolved");
  assert.equal(recovered.stats().definitions.runs, 0);
});

test("headless trees are rejected before execution and unmet versions stay scoped", async t => {
  const f = await mounted(t);
  await rm(join(f.dir, "data/base/graphics"), {recursive: true});
  const api = await openService(f.options);
  t.after(() => api.close());
  await assert.rejects(api.importInstallation({directory: f.dir, game}), /headless/);
  await api.select(selection, spec, {packId: 1});
  await api.select("hidden", spec, {packId: 2});
  const snapshot = api.dashboard(selection);
  assert.equal(snapshot.clients[0].verification, "rejected");
  assert.match(snapshot.clients[0].reason, /headless/);
  assert.equal(snapshot.selected.state, "waiting_for_client");
  assert.deepEqual(snapshot.missingClients[0].selections, [selection]);
  assert.equal(snapshot.missingClients[0].version, game);
  assert.equal(api.stats().definitions.runs, 0);
});

test("shared checks count once overall and once per declaring application, polls only read observations", async t => {
  const f = await mounted(t);
  const api = await openService(f.options);
  t.after(() => api.close());
  await api.select(selection, spec, {packId: 1});
  await api.declare("excluded", {selections: ["elsewhere"], required: [query]});
  await api.declare("empty", {});
  await api.declare("one", {required: [query, query]});
  await api.declare("two", {required: [query], optional: [{...query, name: "absent"}]});
  const {selected} = api.dashboard();
  assert.equal(selected.state, "ready");
  assert.deepEqual(selected.applications.map(a => [a.name, a.coverage.checked]), [["one", 1], ["two", 2]]);
  assert.equal(selected.coverage.checked, 2);
  assert.equal(selected.applications[1].coverage.optionalGaps, 1);
  selected.applications[0].coverage.checked = 99;
  assert.equal(api.dashboard().selected.applications[0].coverage.checked, 1);
  await api.declare("two", {required: [query, {...query, name: "absent"}]});
  const report = await api.status(selection);
  report.applications[1].coverage.requiredGaps = 99;
  const stats = api.stats();
  await rm(f.file);
  for (let i = 0; i < 3; i++) {
    const snap = api.dashboard();
    assert.equal(snap.selected.state, "incomplete");
    assert.equal(snap.selected.applications[1].coverage.requiredGaps, 1);
    assert.equal(snap.clients[0].verification, "verified");
    assert.deepEqual(snap.selected.resolution, selected.resolution);
  }
  assert.deepEqual(api.stats(), stats);
  assert.equal(stats.processing.decodes, 0);
});
