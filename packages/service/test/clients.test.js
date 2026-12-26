import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import fsPromises, {cp, mkdir, readFile, readdir, rename, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {Readable} from "node:stream";
import {openService} from "../src/index.js";
import {base, emitDump, game, image, installation} from "../../../test/fixtures/installation.mjs";
import {failing, fault, replace} from "./faulty.mjs";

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

test("a new pack prepares shared icons before publication and reuses them across consumers and restarts", async t => {
  const f = await mounted(t);
  const options = {...f.options, prepareIcons: true};
  const api = await openService(options);
  t.after(() => api.close());
  const select = () => api.select(selection, spec, {packId: 1});
  const [first, second] = await Promise.all([select(), select()]);
  assert.equal(first.phase, "resolved", first.error);
  assert.equal(first.revision, second.revision);
  const before = api.stats().processing;
  assert.equal(before.visualDigests, 1);
  await select();
  assert.deepEqual(api.stats().processing, before);
  const [icon] = await api.batch(first.revision, [{...query, capped: true, digest: true}]);
  assert.ok(icon.image && icon.digest);
  assert.equal(api.stats().processing.visualDigests, before.visualDigests);
  await api.close();

  const reopened = await openService({...options, run: assert.fail});
  t.after(() => reopened.close());
  const saved = await reopened.select(selection, spec, {packId: 1});
  assert.equal(saved.revision, first.revision);
  assert.equal(reopened.stats().processing.preparedReads, 0);
  const [again] = await reopened.batch(saved.revision, [{...query, capped: true, digest: true}]);
  assert.equal(again.digest, icon.digest);
  assert.equal(reopened.stats().processing.visualDigests, 0);
});

test("shared preparation spans batches, includes group icons and tolerates missing artwork", async t => {
  const f = await mounted(t);
  const item = Object.fromEntries(Array.from({length: 257}, (_, i) => ["i" + i, {icon: "__base__/unused.png"}]));
  item.broken = {icon: "__base__/absent.png"};
  await writeFile(join(f.dir, "data/base/group.png"), image([81]));
  const api = await openService({...f.options, prepareIcons: true, run: (_, args, {cwd}) =>
    emitDump(cwd, {item, recipe: {}, "item-group": {one: {icon: "__base__/group.png"}}})});
  t.after(() => api.close());
  const {revision, phase, error} = await api.select(selection, spec, {packId: 1});
  assert.equal(phase, "resolved", error);
  assert.equal(api.stats().processing.visualDigests, 2);
  const [missing, valid, group] = await api.batch(revision, [
    {...query, name: "broken"}, {...query, name: "i99"}, {kind: "icon", type: "item-group", name: "one"},
  ].map(row => ({...row, capped: true, digest: true})));
  assert.ok(missing.gaps.length);
  assert.ok(valid.digest && group.digest && group.digest !== valid.digest);
  assert.equal(api.stats().processing.visualDigests, 2);
});

test("a failed digest does not hide a readable menu icon", async t => {
  const f = await mounted(t);
  const api = await openService({...f.options, run: (_, args, {cwd}) =>
    emitDump(cwd, {item: {}, recipe: {}, "item-group": {one: {icon: "__base__/unused.png"}}})});
  t.after(() => api.close());
  const {revision} = await api.select(selection, spec, {packId: 1});
  const icon = {type: "item-group", name: "one"};
  const restore = failing(t, fsPromises, "mkdir", path => path.includes("/operations/"), "ENOSPC");
  const [result] = await api.batch(revision, [{...icon, kind: "icon", capped: true, digest: true}]);
  restore();
  assert.ok(result.image);
  assert.deepEqual(result.gaps.map(gap => gap.role), ["digest"]);
  const menu = await api.iconMenu(revision, ["item"], {capped: true});
  assert.deepEqual(menu.groups[0].icon, icon);
});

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

test("a passing error at the start doesn't switch a pack to another build of the same version", async t => {
  const f = await mounted(t), other = join(f.options.clientRoot, "second");
  const first = await openService(f.options);
  t.after(() => first.close());
  const {revision} = await first.select(selection, spec, {packId: 1});
  await first.close();
  await cp(f.dir, other, {recursive: true});
  await writeFile(join(other, "data/base/unused.png"), image([88]));
  const restore = interrupt(t, f.file);
  const api = await openService({...f.options, ...quick});
  t.after(() => api.close());
  assert.deepEqual(api.dashboard().clients.map(({verification}) => verification).sort(), ["checking", "verified"]);
  assert.equal(api.pointer(selection).outdated, undefined);
  restore();
  assert.equal((await api.select(selection, spec, {packId: 1})).revision, revision);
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
  return replace(t, fsPromises, "lstat", async (file, ...rest) => {
    if (file === path) throw fault(code, "lstat", file);
    return real(file, ...rest);
  });
}
// The file is there and looks the same, but its contents can't be read. A bad sector and a wrong permission do this.
function unreadable(t, path, code) {
  const real = fs.createReadStream;
  return replace(t, fs, "createReadStream", (file, ...rest) =>
    file === path ? new Readable({read() { this.destroy(fault(code, "read", file)); }}) : real(file, ...rest));
}
// The controller asks again every 30 seconds.
const minute = 60_000, synchronize = 30_000;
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

test("a client with a file that can't be read is read ever more rarely, and recovers by itself", async t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  for (const [code, verification, longest, reads] of [["EIO", "rejected", 30, 11], ["EMFILE", "checking", 5, 30]]) {
    const f = await mounted(t), lines = [], restore = unreadable(t, f.file, code);
    const api = await openService({...f.options, settleMs: 5, log: line => lines.push(line)});
    t.after(() => api.close());
    const files = () => api.stats().acquisition.verifiedFiles, start = files();
    const total = (await readdir(f.dir, {recursive: true, withFileTypes: true})).filter(entry => entry.isFile()).length;
    for (let i = 0; i < 240; i++) {
      t.mock.timers.tick(synchronize);
      assert.equal((await api.select(selection, spec, {packId: 1})).phase, "acquiring");
    }
    assert.equal(api.dashboard().clients[0].verification, verification);
    // The waits of two hours are 10 seconds, then twice as long each time, up to the longest one.
    assert(files() - start <= reads * total, code + " led to " + (files() - start) + " files read");
    assert.equal(lines.length, 1, "Logged once: " + lines);
    restore();
    t.mock.timers.tick(longest * minute + synchronize);
    assert.equal((await api.select(selection, spec, {packId: 1})).phase, "resolved");
    assert.equal(api.dashboard().clients[0].verification, "verified");
    // After it worked again, the next trouble starts with the short wait.
    for (const [round, attempts, pause] of [["long", 20, longest * minute], ["short", 1, synchronize]]) {
      const again = unreadable(t, f.file, code), pack = another(attempts);
      for (let i = 0; i < attempts; i++) {
        t.mock.timers.tick(synchronize);
        assert.equal((await api.select(round, pack)).phase, "failed");
      }
      again();
      t.mock.timers.tick(pause);
      assert.equal((await api.select(round, pack)).phase, "resolved", code + " after a " + round + " trouble");
    }
    await api.close();
  }
});

test("a repaired permission is noticed at once, because the folder looks different", async t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  const f = await mounted(t), restore = unreadable(t, f.file, "EACCES");
  const api = await openService({...f.options, settleMs: 5, log() {}});
  t.after(() => api.close());
  const select = () => api.select(selection, spec, {packId: 1});
  for (let i = 0; i < 40; i++) {
    t.mock.timers.tick(synchronize);
    await select();
  }
  restore();
  const now = new Date();
  await fsPromises.utimes(f.file, now, now);
  t.mock.timers.tick(synchronize);
  assert.equal((await select()).phase, "resolved");
});

test("a client that stays wrong is read once, and only looked at now and then", async t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  const f = await mounted(t), api = await openService({...f.options, settleMs: 5});
  t.after(() => api.close());
  const {revision} = await api.select(selection, spec, {packId: 1});
  const files = () => api.stats().acquisition.verifiedFiles, read = async () => (await api.batch(revision, [query]))[0].gaps.length;
  await writeFile(f.file, image([99]));
  assert.equal(await read(), 1);
  assert.equal(await read(), 1);
  const refused = files();
  for (let i = 0; i < 20; i++) {
    t.mock.timers.tick(synchronize);
    assert.equal(await read(), 1);
    await api.select("other", another(1));
  }
  assert.equal(files(), refused, "Files that were refused are not read again");
  // Between two looks nobody touches the folder, even when the files are right again.
  await writeFile(f.file, image([33]));
  assert.equal(await read(), 1);
  assert.equal(files(), refused);
  t.mock.timers.tick(10_000);
  assert.equal(await read(), 0);
  assert(files() > refused);
});

test("a client that was refused by mistake is read again after a day", async t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  const f = await mounted(t), restore = unreadable(t, f.file, "ENOENT");
  const api = await openService({...f.options, settleMs: 5, log() {}}), phase = async () => (await api.select(selection, spec, {packId: 1})).phase;
  t.after(() => api.close());
  t.mock.timers.tick(minute);
  assert.equal(await phase(), "acquiring");
  restore();
  t.mock.timers.tick(minute);
  assert.equal(await phase(), "acquiring", "Files that differ aren't read all the time");
  t.mock.timers.tick(24 * 60 * minute);
  assert.equal(await phase(), "resolved");
});

test("an error that isn't about the contents never refuses an intact client", async t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  const f = await mounted(t), icons = join(f.dir, "data/base/graphics/icons");
  let restore = interrupt(t, icons, "EIO");
  const api = await openService({...f.options, settleMs: 5, log() {}});
  t.after(() => api.close());
  assert.doesNotMatch(api.dashboard().clients[0].reason, /base graphics/);
  restore();
  t.mock.timers.tick(minute);
  assert.equal((await api.select(selection, spec, {packId: 1})).phase, "resolved");
  // A shared folder disappears while it is read, and comes back with the same files.
  const {revision} = api.pointer(selection), read = async () => (await api.batch(revision, [query]))[0].gaps.length;
  await writeFile(f.file, image([99]));
  assert.equal(await read(), 1);
  await writeFile(f.file, image([33]));
  let back;
  const stream = fs.createReadStream;
  restore = replace(t, fs, "createReadStream", (file, ...rest) => {
    if (file !== f.file) return stream(file, ...rest);
    back = interrupt(t, f.file, "ENOENT");
    return new Readable({read() { this.destroy(fault("ENOENT", "open", file)); }});
  });
  t.mock.timers.tick(minute);
  assert.equal(await read(), 1);
  assert(back, "The folder wasn't read");
  restore();
  back();
  t.mock.timers.tick(minute);
  assert.equal(await read(), 0);
});

test("a full disk doesn't stop a client from recovering, nor make it read again and again", async t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  const f = await mounted(t), lines = [], api = await openService({...f.options, settleMs: 5, log: line => lines.push(line)});
  t.after(() => api.close());
  const {revision} = await api.select(selection, spec, {packId: 1});
  const files = () => api.stats().acquisition.verifiedFiles, read = async () => (await api.batch(revision, [query]))[0].gaps.length;
  const total = (await readdir(f.dir, {recursive: true, withFileTypes: true})).filter(entry => entry.isFile()).length;
  await writeFile(f.file, image([99]));
  assert.equal(await read(), 1);
  await writeFile(f.file, image([33]));
  const real = fsPromises.writeFile, before = files();
  const restore = replace(t, fsPromises, "writeFile", async (file, ...rest) => {
    if (String(file).startsWith(f.options.directory)) throw fault("ENOSPC", "write", file);
    return real(file, ...rest);
  });
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(synchronize);
    assert.equal(await read(), 0);
  }
  assert.equal(api.dashboard().clients[0].verification, "verified");
  assert.equal(files() - before, total, "The client was read once");
  assert.match(lines.join(), /clients\.json.*ENOSPC/);
  assert(!lines.join().includes(f.options.directory));
  assert.equal(lines.filter(line => line.includes("clients.json")).length, 1, "Logged once: " + lines);
  // What a restart needs is saved as soon as there is space again.
  const saved = async () => JSON.parse(await readFile(join(f.options.directory, "clients.json"), "utf8")).value[0].verifiedAt;
  const {verifiedAt} = api.dashboard().clients[0];
  assert.notEqual(await saved(), verifiedAt);
  restore();
  t.mock.timers.tick(synchronize);
  assert.equal(await read(), 0);
  assert.equal(await saved(), verifiedAt);
});

test("a client that recovered is not reported as missing, and a later failure keeps its own reason", async t => {
  const f = await mounted(t);
  let broken = false;
  const api = await openService({...f.options, ...quick, run(...args) {
    if (broken) throw new Error("Factorio stopped.");
    return f.options.run(...args);
  }});
  t.after(() => api.close());
  const {revision} = await api.select(selection, spec, {packId: 1}), [{manifest}] = api.dashboard().clients;
  await writeFile(f.file, image([99]));
  await api.batch(revision, [query]);
  assert.deepEqual((await api.status(selection)).missing, [{kind: "installation", game, installation: manifest}]);
  await writeFile(f.file, image([33]));
  assert.equal((await api.status(selection)).missing, undefined);
  broken = true;
  const {phase, error, missing} = await api.select("other", another(1));
  assert.deepEqual([phase, missing], ["failed", undefined]);
  assert.match(error, /Factorio stopped/);
});

test("a verified client with a file that can't be read says so, is logged once and keeps its other artwork", async t => {
  t.mock.timers.enable({apis: ["Date"], now: Date.now()});
  const f = await mounted(t), lines = [], other = join(f.dir, "data/base/other.png");
  await writeFile(other, image([44]));
  const api = await openService({...f.options, settleMs: 5, log: line => lines.push(line)});
  t.after(() => api.close());
  const {revision} = await api.select(selection, spec, {packId: 1});
  const total = (await readdir(f.dir, {recursive: true, withFileTypes: true})).filter(entry => entry.isFile()).length;
  const restore = unreadable(t, other, "EIO"), start = api.stats().acquisition.verifiedFiles;
  for (let i = 0; i < 240; i++) {
    t.mock.timers.tick(synchronize);
    const {phase, error} = await api.select(selection, another(1), {packId: 1});
    assert.deepEqual([phase, error], ["failed", "The Factorio files can't be read. The library's log says why."]);
  }
  assert(api.stats().acquisition.verifiedFiles - start <= 11 * total);
  const {clients: [client], selected} = api.dashboard();
  assert.deepEqual([client.verification, client.reason, selected.reason], ["verified", ...Array(2).fill("The Factorio files can't be read. The library's log says why.")]);
  assert.equal(lines.length, 1, "Logged once: " + lines);
  assert.match(lines[0], /renamed.*EIO read/);
  assert.deepEqual((await api.batch(revision, [query]))[0].gaps, []);
  restore();
  t.mock.timers.tick(31 * minute);
  assert.equal((await api.select(selection, another(1), {packId: 1})).phase, "resolved");
  assert.equal(api.dashboard().clients[0].reason, null);
  // One picture whose place can't even be looked at.
  const free = interrupt(t, f.file, "EACCES");
  for (let i = 0; i < 3; i++) assert.equal((await api.batch(revision, [{...query, layersOnly: true}]))[0].gaps.length, 1);
  assert.equal(lines.length, 2, "Logged once more: " + lines);
  assert.match(api.dashboard().clients[0].reason, /can't be read/);
  assert.equal((await api.status(selection)).missing, undefined);
  free();
  assert.deepEqual((await api.batch(revision, [query]))[0].gaps, []);
  assert.equal(api.dashboard().clients[0].reason, null);
  // A client that was read again starts from the beginning, so the same trouble is logged again.
  const fail = async number => {
    const works = unreadable(t, other, "EIO");
    assert.equal((await api.select("pack" + number, another(number))).phase, "failed");
    works();
  };
  await fail(2);
  assert.equal(lines.length, 3);
  await fsPromises.utimes(f.file, new Date(), new Date());
  await api.batch(revision, [query]);
  assert.equal(api.dashboard().clients[0].verification, "changed");
  t.mock.timers.tick(minute);
  await api.status(selection);
  assert.deepEqual([api.dashboard().clients[0].verification, lines.length], ["verified", 3]);
  await fail(3);
  assert.equal(lines.length, 4);
  // A complete read settles the trouble with a single picture as well.
  t.mock.timers.tick(minute);
  assert.equal((await api.select("pack3", another(3))).phase, "resolved");
  const again = interrupt(t, f.file, "EACCES");
  await api.batch(revision, [query]);
  assert.match(api.dashboard().clients[0].reason, /can't be read/);
  again();
  assert.equal((await api.select("pack4", another(4))).phase, "resolved");
  assert.equal(api.dashboard().clients[0].reason, null);
});

test("an intact list of clients that can't be read stops the start and stays as it is", async t => {
  const f = await mounted(t), first = await openService(f.options);
  await first.close();
  const file = join(f.options.directory, "clients.json"), before = await readFile(file, "utf8");
  for (const code of ["EACCES", "EIO", "EMFILE"]) {
    const restore = failing(t, fsPromises, "readFile", path => path.endsWith("/clients.json"), code);
    await assert.rejects(openService(f.options).then(api => api.close()), {code});
    restore();
    assert.equal(await readFile(file, "utf8"), before);
  }
});

test("a busy system never counts as missing artwork in the status", async t => {
  const f = await mounted(t), api = await openService({...f.options, ...quick});
  t.after(() => api.close());
  await api.declare("chat", {required: [query]});
  assert.equal((await api.select(selection, spec, {packId: 1})).phase, "ready");
  const restore = interrupt(t, f.file);
  await assert.rejects(api.status(selection), {code: "EMFILE"});
  assert.equal(api.dashboard().selected.state, "ready");
  restore();
  assert.deepEqual((await api.status(selection)).gaps, []);
});

test("the dashboard hears of a new check, a confirmed build, and trouble with a file and its end", async t => {
  const f = await mounted(t), started = Promise.withResolvers(), release = Promise.withResolvers();
  const api = await openService({...f.options, ...quick, log: () => {}, async run(...args) {
    started.resolve();
    await release.promise;
    return f.options.run(...args);
  }});
  // A run that is still held would keep the service from closing, and a failure from showing.
  t.after(() => { release.resolve(); return api.close(); });
  const client = () => api.dashboard().clients[0], turn = () => new Promise(done => { setImmediate(done); });
  // What a page shows that reads the dashboard at every announcement, and only then.
  let shown = client();
  t.after(api.onChange(({parts}) => { if (parts.includes("dashboard")) shown = client(); }));
  const {verifiedAt} = shown;
  const pending = api.select(selection, spec);
  await started.promise;
  await turn();
  assert.notEqual(client().verifiedAt, verifiedAt);
  assert.equal(shown.verifiedAt, client().verifiedAt);
  // Another selection takes its place, so the end of this one changes only the client.
  await api.select(selection, {...spec, mods: [base, {name: "missing", version: "1.0.0", sha1: "a".repeat(40)}]});
  await turn();
  assert.equal(shown.build, "unknown");
  release.resolve();
  await assert.rejects(pending, {status: 409});
  await turn();
  assert.deepEqual([shown.build, shown.edition], [88022, "full"]);
  const [file] = (await api.listArtwork(shown.manifest)).files, read = () => api.sourceOriginal(shown.manifest, file.path, file.sha256, file.size);
  const restore = interrupt(t, f.file, "EIO");
  await assert.rejects(read(), {code: "EIO"});
  await turn();
  assert.match(shown.reason, /can't be read/);
  restore();
  await read();
  await turn();
  assert.equal(shown.reason, null);
});

test("a client that breaks and is repaired is announced, and an unchanged one never", async t => {
  const f = await mounted(t), api = await openService({...f.options, ...quick, log: () => {}});
  t.after(() => api.close());
  await api.select(selection, spec, {packId: 1});
  const seen = [];
  t.after(api.onChange(({parts, selections}) => seen.push([...parts, ...selections ?? ["all"]].join())));
  const [{manifest}] = api.dashboard().clients, [file] = (await api.listArtwork(manifest)).files;
  const read = () => api.sourceOriginal(manifest, file.path, file.sha256, file.size), bytes = await readFile(f.file);
  const announced = () => t.waitFor(() => assert(seen.includes("dashboard,selections,all"), seen.join(" ")), {timeout: 5000});
  await read();
  await api.status(selection);
  assert.deepEqual(seen, []);
  await rm(f.file);
  await assert.rejects(read());
  await announced();
  assert.equal(api.dashboard().clients[0].verification, "changed");
  await api.status(selection);
  await new Promise(done => { setImmediate(done); });
  seen.length = 0;
  // Another wrong file is read again, with the same result.
  await writeFile(f.file, image([7]));
  await api.status(selection);
  await new Promise(done => { setImmediate(done); });
  assert.deepEqual(seen, []);
  await writeFile(f.file, bytes);
  await api.status(selection);
  await announced();
  assert.equal(api.dashboard().clients[0].verification, "verified");
});
