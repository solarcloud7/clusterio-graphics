import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import fsPromises, {copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {openService} from "../src/index.js";
import {item, scenario, settings} from "../../../test/fixtures/lifecycle.mjs";
import {failing} from "./faulty.mjs";

async function setup(t) {
  const f = await scenario(t), lines = [];
  const open = async () => {
    const service = await openService({...f.options, log: line => lines.push(line)});
    t.after(() => service.close());
    return service;
  };
  const service = await open(), at = (...path) => join(f.options.directory, ...path);
  const installed = await service.importInstallation(f.registration), paint = await service.importMod(f.paint, [f.bytes]);
  const quiet = () => assert(!lines.join().includes(f.dir) && !lines.join().includes("private"), "A log line gives something away: " + lines);
  return {...f, service, open, at, installed, paint, lines, quiet};
}

// Damage a file like a full disk, a bad sector or an editor.
const damages = [text => text.slice(0, text.length >> 1), text => text.replace("sha256\":\"", "sha256\":\"0"), () => "",
  () => "{\"value\":\"C:\\private\""];
const damage = async (file, change) => {
  const text = await readFile(file, "utf8");
  await rm(file);
  await writeFile(file, change(text));
};

test("a damaged installation record is skipped at the start, and the other versions keep working", async t => {
  const f = await setup(t), {at, lines} = f, broken = at("installations", "2.0.1.json");
  await f.service.close();
  for (const change of damages) {
    lines.length = 0;
    await copyFile(at("installations", f.game + ".json"), broken);
    await damage(broken, change);
    const service = await f.open();
    assert.deepEqual(service.dashboard().clients.map(({version}) => version), ["2.1.25"]);
    assert.equal((await service.select("default", f.spec)).phase, "resolved");
    assert.equal(lines.length, 1);
    assert.match(lines[0], /installations\/2\.0\.1\.json/);
    f.quiet();
    await service.close();
  }
  // Only what it names is gone. The record can be written again.
  await damage(at("installations", "2.1.25.json"), damages[0]);
  const service = await f.open();
  assert.deepEqual(service.dashboard().clients, []);
  await service.importInstallation(f.registration);
  assert.equal((await service.select("other", f.spec)).phase, "resolved");
});

test("a damaged source is left out of the list, logged once, and the others stay", async t => {
  const f = await setup(t), {at, lines} = f;
  await f.service.close();
  await damage(at("manifests", f.paint.id + ".json"), damages[0]);
  const service = await f.open();
  for (let i = 0; i < 3; i++) assert.deepEqual((await service.listSources()).map(({id}) => id), [f.installed.id]);
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp("manifests/" + f.paint.id));
  f.quiet();
  await assert.rejects(service.listArtwork(f.paint.id), /Damaged/);
  // Sending the mod again repairs it.
  await service.importMod(f.paint, [f.bytes]);
  assert.equal((await service.listSources()).length, 2);
});

test("a damaged record of a mod is asked for again, and sending the mod repairs it", async t => {
  const f = await setup(t), {at, lines, service} = f, record = at("archives", f.paint.sha1 + ".json");
  const {revision} = await service.select("default", f.spec);
  for (const [round, change] of damages.entries()) {
    lines.length = 0;
    await damage(record, change);
    for (let i = 0; i < 2; i++) {
      const {phase, missing} = await service.select("other-" + round, f.spec);
      assert.deepEqual([phase, missing.map(({kind, sha1}) => [kind, sha1])], ["acquiring", [["archive", f.paint.sha1]]]);
    }
    assert.equal(lines.length, 1);
    assert.match(lines[0], new RegExp("archives/" + f.paint.sha1));
    f.quiet();
    await service.importMod(f.paint, [f.bytes]);
    assert.equal((await service.select("other-" + round, f.spec)).revision, revision);
  }
});

test("a busy system never counts as a damaged file", async t => {
  const f = await setup(t), {at, lines} = f;
  const busy = part => failing(t, fsPromises, "readFile", path => path.includes(part), "EMFILE");
  await f.service.close();
  let restore = busy("/installations/");
  await assert.rejects(f.open(), {code: "EMFILE"});
  restore();
  const service = await f.open();
  restore = busy("/manifests/" + f.paint.id);
  await assert.rejects(service.listSources(), {code: "EMFILE"});
  restore();
  assert.equal((await service.listSources()).length, 2);
  assert.deepEqual(lines, []);
  assert.deepEqual(await readdir(at("installations")), [f.game + ".json"]);
});

test("a selection that can't be read doesn't stop the check of the others", async t => {
  const f = await setup(t), {at, lines} = f;
  const good = await f.service.select("b", f.spec), bad = await f.service.select("a", {...f.spec, settings: settings(1)});
  await f.service.close();
  await damage(at("revisions", bad.revision + ".json"), damages[1]);
  const service = await f.open();
  assert.deepEqual(await service.declare("chat", {required: [item]}), {application: "chat", installed: true});
  assert.match(lines.join(), /selection a couldn't be checked/i);
  f.quiet();
  await assert.rejects(service.status("a"), /Damaged/);
  const status = await service.status("b");
  assert.deepEqual([status.phase, status.revision], ["ready", good.revision]);
});

test("a damaged list of assignments stops the start, because a guess could show wrong artwork", async t => {
  const f = await setup(t);
  await f.service.select("default", f.spec);
  await f.service.close();
  await damage(f.at("assignments.json"), damages[1]);
  await assert.rejects(f.open(), /Damaged.*assignments\.json/);
});

test("interrupted imports are removed at the next start, and a running one is left alone", async t => {
  const f = await setup(t), {at} = f, staging = () => readdir(at("staging"));
  await f.service.close();
  const left = await mkdtemp(at("staging", "import-"));
  await writeFile(join(left, randomUUID()), "half of a file", {mode: 0o444});
  await writeFile(at("staging", randomUUID()), "half of an archive");
  // Somebody else's files stay, such as in a storage folder that was used for something before.
  const foreign = ["import-list.txt", "important", "notes-" + randomUUID()], folders = ["import-backup", randomUUID()];
  for (const name of foreign) await writeFile(at("staging", name), "mine");
  for (const name of folders) {
    await mkdir(at("staging", name));
    await writeFile(at("staging", name, "save.zip"), "mine");
  }
  const service = await f.open();
  assert.deepEqual(await staging(), [...foreign, ...folders].sort());
  for (const name of await staging()) await rm(at("staging", name), {recursive: true});
  assert.deepEqual(f.lines, []);
  const sent = Promise.withResolvers();
  const running = service.importMod(f.paint, async function* () {
    yield f.bytes.subarray(0, 100);
    await sent.promise;
    yield f.bytes.subarray(100);
  }());
  await t.waitFor(async () => assert.equal((await staging()).length, 1));
  await assert.rejects(openService(f.options), /already in use/);
  assert.equal((await staging()).length, 1);
  sent.resolve();
  assert.equal((await running).id, f.paint.id);
});
