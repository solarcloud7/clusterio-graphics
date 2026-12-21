import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {mkdtemp, mkdir, readFile, stat, writeFile, rm} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {buffer} from "node:stream/consumers";
import {test} from "node:test";
import {ZipFile} from "yazl";
import {resolveDefinitions} from "../packages/asset-library/definitions.js";

const game = "2.1.25";
const {ModPack} = createRequire(new URL("../packages/plugin/package.json", import.meta.url))("@clusterio/lib");
const sha = bytes => hash("sha256", bytes);
const stock = {name: "base", version: game};
const sample = {name: "sample", version: "1.0.0"};
const startupKey = "sample-replace-icon";
const dump = {item: {plate: {type: "item", name: "plate", icon: "__base__/plate.png"}}, recipe: {}};
const log = [
  "   0.000 2026-12-21 17:47:19; Factorio 2.1.25 (build 88022, linux64, full, space-age)",
  "   0.100 Checksum for core: 343",
  "   0.100 Checksum of base: 123",
  "   0.100 Prototype list checksum: 456",
].join("\n");

async function scratch(t) {
  const dir = await mkdtemp(join(tmpdir(), "definition-test-"));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 3}));
  return dir;
}

// A generated mod changes an existing prototype only when a startup setting is enabled.
async function addSample(options, metadata = sample) {
  const zip = new ZipFile();
  const bytes = buffer(zip.outputStream);
  const add = (file, content) => zip.addBuffer(Buffer.from(content), "sample_1.0.0/" + file);
  add("info.json", JSON.stringify({...metadata, title: "Synthetic", author: "Test", factorio_version: "2.1"}));
  add("settings.lua", 'data:extend({{type="bool-setting",name="' + startupKey
    + '",setting_type="startup",default_value=false}})');
  add("data.lua", 'if settings.startup["' + startupKey + '"].value then '
    + 'data.raw.item["iron-plate"].icon = data.raw.item["copper-plate"].icon end');
  zip.end();
  const archive = await bytes;
  const path = join(options.directory, "sample_1.0.0.zip");
  await writeFile(path, archive);
  options.roots.sample = path;
  options.mods.push({...sample, sha1: hash("sha1", archive)});
}

// Use the same wire bytes as the plugin, without any Clusterio export files.
function settings(value) {
  const pack = new ModPack();
  pack.factorioVersion = game;
  pack.settings.startup.set(startupKey, {value});
  return pack.toModSettingsDat();
}

async function fakeClient(t) {
  const directory = await scratch(t);
  const roots = {};
  for (const name of ["core", "base", "quality"]) {
    const path = join(directory, "data", name);
    await mkdir(path, {recursive: true});
    await writeFile(join(path, "info.json"), JSON.stringify({name, version: game}));
    if (name !== "quality") roots[name] = path;
  }
  const executable = join(directory, "test-client");
  await writeFile(executable, "offline client");
  const subkeys = [
    {name: "item", values: [{name: "item"}, {name: "tool"}]},
    {name: "entity", values: [{name: "spider-vehicle"}]},
    {name: "space-location", values: [{name: "space-location"}, {name: "planet"}]},
  ];
  await mkdir(join(directory, "doc-html"));
  await writeFile(join(directory, "doc-html/runtime-api.json"), JSON.stringify({
    application_version: game, defines: [{name: "prototypes", subkeys}],
  }));
  return {game, executable, roots, directory, mods: [stock]};
}

async function writeDump(work, report = log, raw = dump) {
  await writeFile(join(work, "factorio-current.log"), report);
  await mkdir(join(work, "script-output"));
  await writeFile(join(work, "script-output/data-raw-dump.json"), JSON.stringify(raw));
}

test("one isolated dump resolves concrete types, disables unselected built-ins and retains exact bytes", async t => {
  const options = await fakeClient(t);
  await addSample(options);
  options.settings = settings(true);
  let work;
  const first = await resolveDefinitions(options, async (exe, args, {cwd}) => {
    work = cwd;
    assert.equal(exe, options.executable);
    const mods = join(cwd, "mods");
    const ini = join(cwd, "config.ini");
    assert.deepEqual(args, ["--config", ini, "--mod-directory", mods, "--dump-data"]);
    assert.equal(await readFile(ini, "utf8"), "[path]\nread-data=" + dirname(options.roots.core) + "\nwrite-data=" + cwd + "\n");
    const list = JSON.parse(await readFile(join(mods, "mod-list.json")));
    assert.deepEqual(Object.fromEntries(list.mods.map(m => [m.name, m.enabled])), {base: true, quality: false, sample: true});
    assert.deepEqual(await readFile(join(mods, "mod-settings.dat")), options.settings);
    assert.deepEqual(await readFile(join(mods, "sample_1.0.0.zip")), await readFile(options.roots.sample));
    await writeDump(cwd, log + "\n   0.100 Checksum of sample: 456");
  });
  assert.equal(first.cached, false);
  await assert.rejects(stat(work), {code: "ENOENT"});
  assert.equal(first.defines.prototypes["space-location"].planet, 0);
  assert.equal(first.defines.prototypes.entity["spider-vehicle"], 0);
  assert.equal(first.defines.prototypes.item.tool, 0);
  assert.deepEqual(first.prototypes, dump);
  assert.equal(first.definitionIdentity.build, 88022);
  assert.equal(first.definitionIdentity.dumpSha256, sha(await readFile(first.dumpPath)));
  assert.equal(first.definitionIdentity.settingsSha256, sha(options.settings));
  const next = await resolveDefinitions({...options, mods: options.mods.toReversed()}, assert.fail);
  assert.deepEqual(next, {...first, cached: true});
});

test("rebuild after changed settings, scripts or game binary, damaged dump or altered identity", async t => {
  const options = await fakeClient(t);
  const resolve = () => resolveDefinitions(options, (_, args, {cwd}) => writeDump(cwd));
  const keys = new Set([(await resolve()).definitionIdentity.inputKey]);
  options.settings = settings(true);
  keys.add((await resolve()).definitionIdentity.inputKey);
  await writeFile(join(options.roots.base, "data.lua"), "-- changed file");
  keys.add((await resolve()).definitionIdentity.inputKey);
  await writeFile(options.executable, "replaced build");
  const last = await resolve();
  keys.add(last.definitionIdentity.inputKey);
  assert.equal(keys.size, 4);
  await writeFile(last.dumpPath, "changed");
  assert.deepEqual(await resolve(), last);
  const identity = join(dirname(last.dumpPath), "identity.json");
  await writeFile(identity, (await readFile(identity, "utf8")).replace("88022", "88023"));
  assert.deepEqual(await resolve(), last);
});

test("overlapping readers share one dump and own independent parsed objects", async t => {
  const options = await fakeClient(t);
  let launches = 0;
  const read = () => resolveDefinitions(options, (_, args, {cwd}) => {
    launches++;
    return writeDump(cwd);
  });
  const [first, second] = await Promise.all([read(), read()]);
  assert.equal(launches, 1);
  assert.equal(first.dumpPath, second.dumpPath);
  first.prototypes.item.plate.name = "changed";
  assert.equal(second.prototypes.item.plate.name, "plate");
});

test("fail before launching on invalid versions, pins, archives or settings", async t => {
  const options = await fakeClient(t);
  const check = (change, expected) => assert.rejects(resolveDefinitions({...options, ...change}, assert.fail), expected);
  await check({game: "2.1"}, /exact Factorio version/);
  await check({game: "2.1.24"}, /matching runtime API/);
  await check({mods: [stock, stock]}, /unique enabled mods/);
  await check({mods: [{...stock, version: "2.1.24"}]}, /built-in/);
  await check({settings: settings(false).fill(0, 0, 6)}, /mod-settings/);
  await addSample(options, {...sample, version: "1.0.1"});
  await check({mods: [stock, sample]}, /Unpinned/);
  await check({}, /Mod version mismatch/);
  await writeFile(options.roots.sample, "replacement bytes");
  await check({}, /checksum mismatch/);
});

test("reject mismatched runtime, ignored settings or incomplete output and remove the working directory", async t => {
  const options = await fakeClient(t);
  for (const [report, raw, expected] of [
    [log.replace("2.1.25", "2.1.24"), dump, /executable version/],
    [log.replace("base:", "unexpected:"), dump, /different mod set/],
    [log + "\n0.005 Error GlobalModSettings.cpp:157: Failed to read mod settings", dump, /mod-settings/],
    [log, {}, /Incomplete prototype dump/],
  ]) {
    let work;
    await assert.rejects(resolveDefinitions(options, (_, args, {cwd}) => {
      work = cwd;
      return writeDump(cwd, report, raw);
    }), expected);
    await assert.rejects(stat(work), {code: "ENOENT"});
  }
});

if (process.env.ASSET_TEST_CLIENT) {
  test("Factorio 2.1.25 loads startup settings and modifies base artwork without Clusterio", async t => {
    const data = join(process.env.ASSET_TEST_CLIENT, "data");
    const options = {game, directory: await scratch(t), roots: {base: join(data, "base"), core: join(data, "core")},
      mods: [stock]};
    await addSample(options);
    const read = value => resolveDefinitions({...options, settings: settings(value)});
    const original = await read(false);
    const changed = await read(true);
    assert.equal(original.prototypes.item["iron-plate"].icon, "__base__/graphics/icons/iron-plate.png");
    assert.equal(changed.prototypes.item["iron-plate"].icon, original.prototypes.item["copper-plate"].icon);
    assert.notEqual(original.definitionIdentity.inputKey, changed.definitionIdentity.inputKey);
    assert.notEqual(original.definitionIdentity.dumpSha256, changed.definitionIdentity.dumpSha256);
    assert.equal((await read(false)).cached, true);
  });
}
