import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtemp, readFile, rm, writeFile, mkdir} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {hash} from "node:crypto";
import {deflateSync} from "node:zlib";
import {PNG} from "pngjs";
import {openReference, project} from "../packages/capture/index.js";
import {blueprintOffset, normalizeScene, inspectFrame} from "../packages/capture/scene.js";
import {checkGraphics, checkLog} from "../packages/capture/runtime.js";
import {diagnostic, prepareShadows, shadowReferences, verifyChanges} from "../packages/capture/shadows.js";

const scene = JSON.parse(await readFile(new URL("../packages/capture/upperRegular-line.json", import.meta.url)));
const bytes = PNG.sync.write(new PNG({width: 5, height: 4, fill: true}));
const sha = data => hash("sha256", data);
const digest = data => sha(JSON.stringify(data));
async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), "capture-test-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  return dir;
}

test("a reused mod PNG stays visible outside cast shadow references, including multi-file and stripe records", async t => {
  const dir = await temporary(t);
  const source = "__fish__/fish.png";
  const image = new PNG({width: 5, height: 4});
  image.data.fill(255);
  await writeFile(join(dir, "fish.png"), PNG.sync.write(image));
  const entity = {type: "fish", name: "modded-fish"};
  const original = {fish: {[entity.name]: {...entity, picture: {layers: [
    {filename: source}, {draw_as_shadow: true, filenames: [source, source]},
    {draw_as_shadow: true, stripes: [{filename: source, width_in_frames: 1}]},
  ]}}}};
  const {changes, textures} = await prepareShadows(original, [entity, entity], {fish: dir}, dir);
  assert.equal(changes.length, 3);
  assert.equal(textures[source].sha256, sha(PNG.sync.write(image)));
  const blank = PNG.sync.read(await readFile(join(dir, "blank-5x4.png")));
  assert.ok(blank.data.every(v => !v));
  assert.equal(sha(await readFile(join(dir, "fish.png"))), textures[source].sha256);
  const changed = structuredClone(original);
  for (const {path, replacement} of changes) {
    path.slice(0, -1).reduce((obj, field) => obj[field], changed)[path.at(-1)] = replacement;
  }
  verifyChanges(original, changed, changes);
  changed.fish[entity.name].picture.layers[0].filename = changes[0].replacement;
  assert.throws(() => verifyChanges(original, changed, changes), /Unexpected prototype changes/);
  assert.throws(() => shadowReferences({fish: {[entity.name]: {...entity, draw_as_shadow: true}}}, [entity]), /Unsupported/);
});

test("exact framing, aligned ticks and complete placements are required for the elevated fixture", () => {
  const s = normalizeScene(scene);
  assert.deepEqual(project(s, s.center), {x: 832, y: 960});
  assert.deepEqual(project(s, scene.entities[7]), {x: 800, y: 992});
  const observations = s.entities.map((e, i) => ({...e, index: i + 1, placementTick: e.place, front: {}, back: {}, signal: "open", connections: []}));
  const frame = {entities: observations, screenshotTick: 95, observationTick: 95};
  const ids = {"elevated-straight-rail": 38};
  inspectFrame(s, 95, frame, ids);
  assert.throws(() => inspectFrame(s, 95, {...frame, observationTick: 94}, ids), /tick/);
  assert.throws(() => inspectFrame(s, 95, {...frame, entities: observations.slice(1)}, ids), /placement/);
  assert.throws(() => normalizeScene({...scene, frames: [95, 94]}), /ticks/);
  assert.throws(() => normalizeScene({...scene, width: 100000}), /framing/);
  assert.throws(() => normalizeScene({...scene, center: {x: 0, y: 0}}), /placement/);
});

test("a sequence can represent unattached, connected, removed and reconnected modded chain signals", () => {
  const signal = {name: "custom-lamp", type: "rail-chain-signal", x: 101503.5, y: -4095.5, layer: 1};
  const rail = {name: "custom-rail", type: "elevated-straight-rail", x: 101505, y: -4095, place: 62, remove: 72};
  const entities = [signal, rail, {...rail, place: 85, remove: undefined}];
  const frames = [55, 65, 80, 95];
  const s = normalizeScene({...scene, frames, entities});
  for (const tick of frames) {
    const placed = s.entities.map((e, i) => ({...e, index: i + 1, placementTick: e.place, front: {}, back: {}}))
      .filter(e => e.place <= tick && !(e.remove <= tick));
    Object.assign(placed[0], {signal: "open", chain: "partially_open", connections: placed.slice(1)});
    const data = {observationTick: tick, screenshotTick: tick, entities: placed};
    inspectFrame(s, tick, data, {"custom-rail": 100});
    delete placed[0].chain;
    assert.throws(() => inspectFrame(s, tick, data, {}), /signal/);
  }
});

test("a blueprint reference carries its world offset without guessing from pixels", () => {
  const entities = [1, 2].map(n => ({entity_number: n, name: "rail", position: {x: n, y: 4}}));
  const bp = "0" + deflateSync(JSON.stringify({blueprint: {entities}})).toString("base64");
  const mapped = {1: {name: "rail", x: 11, y: 4}, 2: {name: "rail", x: 12, y: 4}};
  assert.deepEqual(blueprintOffset(bp, mapped), {x: 10, y: 0});
  mapped[2].x++;
  assert.throws(() => blueprintOffset(bp, mapped), /projection/);
});

test("rejects wrong client builds, changed mod checksums and streamed textures", () => {
  const log = ["Factorio 2.1.25 (build 88022, linux64, full, space-age)",
    "Checksum for core: 12", "Checksum of base: 321", "Checksum of " + diagnostic + ": 111",
    "Prototype list checksum: 222", "[Graphics quality: high] [Video memory usage: all] [DXT: none] [Tex.Stream.: false]"].join("\n");
  const pack = {game: "2.1.25", build: 88022, checksums: {core: "12", base: "321"}};
  checkGraphics(log);
  assert.equal(checkLog(log, pack).prototypeChecksum, "222");
  assert.equal(checkLog(log.replace("linux64, full", "win64, steam"), pack).prototypeChecksum, "222");
  assert.throws(() => checkLog(log.replace("full", "headless"), pack), /build/);
  assert.throws(() => checkLog(log.replace("full", "steam, demo"), pack), /build/);
  assert.throws(() => checkLog(log, {...pack, build: 1234}), /build/);
  assert.throws(() => checkLog(log.replace("321", "322"), pack), /checksum/);
  assert.throws(() => checkGraphics(log.replace("false", "true")), /graphics/);
});

test("consumers recheck the same immutable capture and reject mismatched packs, missing evidence and damaged files", async t => {
  const directory = await temporary(t);
  const original = {mods: [{name: "base", version: "2.1.25"}], checksums: {core: "1", base: "2"},
    inputKey: sha("base"), dumpSha256: sha("{}"), prototypeChecksum: "123"};
  const definition = join(directory, "definitions", original.inputKey);
  await mkdir(definition, {recursive: true});
  await writeFile(join(definition, "data-raw-dump.json"), "{}");
  const entity = {type: "fish", name: "fish", x: 0, y: 0};
  const request = {original, scene: normalizeScene({...scene, width: 5, height: 4, center: {x: 0, y: 0}, entities: [entity]})};
  const key = digest(request);
  const folder = join(directory, "captures", key);
  await mkdir(folder, {recursive: true});
  const files = {};
  const runtime = {mods: {base: "2.1.25", [diagnostic]: "1.0.0"}, features: {}, startup: {},
    railIds: {"straight-rail": 1}, surface: "reference", background: "lab-dark-1", daytime: 0};
  const frame = {entities: [{index: 1, placementTick: 40, direction: 0, ...entity}], observationTick: 95, screenshotTick: 95, blueprintEntities: {}};
  for (const [name, content] of Object.entries({"runtime.json": runtime, "empty.json": {screenshotTick: 15},
    "empty.png": bytes, "95.json": frame, "95.png": bytes})) {
    const buffer = Buffer.isBuffer(content) ? content : JSON.stringify(content);
    await writeFile(join(folder, name), buffer);
    files[name] = sha(buffer);
  }
  const packIdentity = digest([[["base", "2.1.25"]], [], [["base", "2"]], digest([]), "123"]);
  const manifest = {schema: 1, request, observations: {frames: [{tick: 95}], packIdentity}, files,
    diagnosticIdentity: {dumpSha256: sha("diagnostic")}, shadows: {changes: [], patchSha256: sha("patch")}};
  const evidence = digest(manifest);
  const save = value => writeFile(join(folder, "manifest.json"), JSON.stringify(value));
  await save({...manifest, evidence});
  assert.equal((await openReference(directory, key)).evidence, evidence);
  await assert.rejects(openReference(directory, key, sha("maraxsis")), /identity/);
  await assert.rejects(openReference(directory, "../elsewhere"), /key/);
  await save({...manifest, shadows: undefined, evidence});
  await assert.rejects(openReference(directory, key), /evidence/);
  await save({...manifest, evidence});
  await writeFile(join(folder, "95.png"), "corrupt");
  await assert.rejects(openReference(directory, key), /Damaged/);
  await rm(join(folder, "95.json"));
  await assert.rejects(openReference(directory, key), {code: "ENOENT"});
});
