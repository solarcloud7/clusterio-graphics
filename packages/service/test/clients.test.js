import assert from "node:assert/strict";
import test from "node:test";
import fsPromises, {cp, mkdir, readFile, readdir, rename, rm, writeFile} from "node:fs/promises";
import {syncBuiltinESMExports} from "node:module";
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

// Fail like a busy system whenever one file is looked at, until the returned function is called.
function interrupt(t, path, code = "EMFILE") {
  const real = fsPromises.lstat;
  const {mock} = t.mock.method(fsPromises, "lstat", async (file, ...rest) => {
    if (file === path) throw Object.assign(new Error(code + ": failed, lstat '" + file + "'"), {code, syscall: "lstat", path: file});
    return real(file, ...rest);
  });
  syncBuiltinESMExports();
  const restore = () => { mock.restore(); syncBuiltinESMExports(); };
  t.after(restore);
  return restore;
}
const quick = {settleMs: 5, recheckMs: 0};
// Another pack needs a new Factorio run, which looks at every file of the client.
const another = number => ({...spec, settings: Buffer.from([2, 0, 1, 0, 25, 0, 0, 0, 0, number]).toString("base64")});

test("a passing error never marks a client as changed, is reported as itself and is tried again", async t => {
  const f = await mounted(t), lines = [], options = {...f.options, ...quick, log: line => lines.push(line)};
  const api = await openService(options);
  t.after(() => api.close());
  const {revision} = await api.select(selection, spec, {packId: 1});
  const [{manifest}] = api.dashboard().clients, [file] = (await api.listArtwork(manifest)).files;
  const original = () => api.sourceOriginal(manifest, file.path, file.sha256, file.size);
  for (let i = 0; i < 3; i++) {
    const restore = interrupt(t, f.file);
    await assert.rejects(original(), {code: "EMFILE"});
    await assert.rejects(api.batch(revision, [query]), {code: "EMFILE"});
    const failed = await api.select("other" + i, another(i));
    assert.deepEqual([failed.phase, failed.error], ["failed", "The Asset Library couldn't do this right now. Try again shortly."]);
    assert.equal(api.dashboard().clients[0].verification, "verified");
    restore();
    assert.deepEqual(await original(), image([33]));
    assert.deepEqual((await api.batch(revision, [query]))[0].gaps, []);
    assert.equal((await api.select("other" + i, another(i))).phase, "resolved");
  }
  await api.close();
  // The same at a start leaves the client to be read again, and the rest of the library works.
  const restore = interrupt(t, f.file), second = await openService(options);
  t.after(() => second.close());
  const [busy] = second.dashboard().clients;
  assert.deepEqual([busy.verification, busy.manifest], ["checking", manifest]);
  assert.match(busy.reason, /couldn't be read right now/);
  assert.match(lines.join(), /renamed.*EMFILE lstat/);
  assert(!lines.join().includes(f.options.clientRoot));
  restore();
  assert.deepEqual(await second.sourceOriginal(manifest, file.path, file.sha256, file.size), image([33]));
  assert.equal(second.dashboard().clients[0].verification, "verified");
});

test("a changed client recovers every time its files are right again, without a restart", async t => {
  const f = await mounted(t), api = await openService({...f.options, ...quick});
  t.after(() => api.close());
  const {revision} = await api.select(selection, spec, {packId: 1});
  const [{manifest}] = api.dashboard().clients;
  const state = () => api.dashboard().clients[0].verification;
  const missing = async () => (await api.batch(revision, [query]))[0].gaps.length;
  for (let i = 0; i < 3; i++) {
    await writeFile(f.file, image([99]));
    assert.equal(await missing(), 1);
    assert.equal(state(), "changed");
    // Still different, however often somebody asks.
    assert.equal(await missing(), 1);
    assert.equal((await api.select("pack" + i, another(i))).phase, "acquiring");
    assert.equal(state(), "changed");
    await writeFile(f.file, image([33]));
    // Either one notices it: a question about the pack, or a request for its artwork.
    if (i === 1) assert.equal((await api.status(selection)).phase, "resolved");
    else assert.equal(await missing(), 0);
    assert.deepEqual([state(), api.dashboard().clients[0].manifest, api.dashboard().clients[0].build], ["verified", manifest, 88022]);
    assert.equal(await missing(), 0);
    assert.equal((await api.select("pack" + i, another(i))).phase, "resolved");
  }
  // A file that disappeared is a difference as well.
  await rm(f.file);
  assert.equal(await missing(), 1);
  assert.equal(state(), "changed");
});

test("a damaged list of clients is made again from the client folder, and the start names the file", async t => {
  const f = await mounted(t), lines = [], options = {...f.options, log: line => lines.push(line)};
  const first = await openService(options);
  t.after(() => first.close());
  const {revision} = await first.select(selection, spec, {packId: 1});
  await first.close();
  const file = join(f.options.directory, "clients.json"), text = await readFile(file, "utf8");
  for (const damaged of [text.slice(0, 40), text.replace("renamed", "another"), ""]) {
    lines.length = 0;
    await writeFile(file, damaged);
    const api = await openService({...options, run: assert.fail});
    t.after(() => api.close());
    assert.equal(api.dashboard().clients[0].verification, "verified");
    assert.equal((await api.select(selection, spec, {packId: 1})).revision, revision);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /clients\.json/);
    assert(!lines[0].includes(f.options.clientRoot));
    await api.close();
    assert.equal(await readFile(file, "utf8").then(raw => JSON.parse(raw).value.length), 1);
  }
});
