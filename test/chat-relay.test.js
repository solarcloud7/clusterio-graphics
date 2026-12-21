import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PNG} from "pngjs";
import {openCatalog, openStandard, limits} from "../packages/asset-library/catalog.js";
import {legacyIcons, pixelDigestV1, uniqueIcons} from "../packages/asset-library/core.js";
import {buildFixture, openChatRelayFixture, serializeFixture} from "./fixtures/open-chat-relay.mjs";

const fixture = new URL("./fixtures/chat-relay-v1.json", import.meta.url);

test("the standard reader keeps strict and tolerant fixture results aligned", async () => {
  const {legacy} = JSON.parse(await readFile(fixture, "utf8"));
  const png = Buffer.from(legacy.png, "base64");
  const strict = openStandard(legacy.metadata, png);
  const tolerant = openStandard(legacy.metadata, png, {tolerant: true});
  assert.deepEqual(strict.inventoryV1(["item", "quality"]), tolerant.inventoryV1(["item", "quality"]));
  assert.equal(tolerant.getIcon("item", "iron-plate").width, 32);
});

function checkPixels(reader, type, name, bytes) {
  const {width, height, data} = reader.getPixels(type, name);
  const decoded = PNG.sync.read(bytes);
  assert.ok(Buffer.isBuffer(data));
  assert.equal(width, decoded.width);
  assert.equal(height, decoded.height);
  assert.deepEqual(data, decoded.data);
  data.fill(0);
  assert.deepEqual(reader.getPixels(type, name).data, decoded.data);
  assert.deepEqual(reader.getIcon(type, name).png, bytes);
}

test("vendored Chat Relay JSON regenerates byte for byte with matching PNG and raw RGBA crops", async () => {
  const text = await readFile(fixture, "utf8");
  assert.equal(await serializeFixture(), text);
  const {icons, legacy, fingerprint} = JSON.parse(text);
  const reader = await openChatRelayFixture();
  assert.equal(reader.fingerprint, fingerprint);
  assert.equal(icons.length, 12);
  // The vendored v1 pack predates asteroid chunks. Its bytes and fingerprint stay fixed.
  assert.deepEqual(new Set(icons.map(icon => icon.category)), new Set([
    "item", "fluid", "recipe", "virtual-signal", "entity", "quality", "technology", "achievement", "space-location",
  ]));
  assert.deepEqual(new Set(icons.map(icon => icon.width)), new Set([32, 56, 64, 128]));
  const batch = reader.inventoryV1(Object.keys(limits));
  assert.deepEqual(batch, icons.map(({category, type, name, png}) => ({
    category, type, name, digest: pixelDigestV1(PNG.sync.read(Buffer.from(png, "base64"))),
  })));
  for (const {type, name, png} of icons) checkPixels(reader, type, name, Buffer.from(png, "base64"));
  const standard = openStandard(legacy.metadata, Buffer.from(legacy.png, "base64"));
  const sheet = PNG.sync.read(Buffer.from(legacy.png, "base64"));
  assert.deepEqual([...standard.listIcons("space-location")], [{type: "planet", name: "nauvis"}]);
  for (const category of Object.keys(legacy.metadata)) {
    const rows = [...uniqueIcons(legacyIcons(legacy.metadata, sheet, category))];
    assert.deepEqual(standard.inventoryV1([category]), rows.map(({name, type, crop}) =>
      ({category, type, name, digest: pixelDigestV1(crop())})));
    for (const {type, name} of standard.listIcons(category)) {
      const icon = standard.getIcon(type, name);
      assert.equal(icon.width, 32);
      checkPixels(standard, type, name, icon.png);
    }
  }
  assert.equal(standard.getIcon("achievement", "first-step"), undefined);
});

test("inventory preserves concrete names, aliases and signal namespaces across sheets and repacks", async t => {
  const dir = await mkdtemp(join(tmpdir(), "graphics-inventory-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const index = await buildFixture(dir);
  assert.ok(index.sheets.length > 1);
  const first = await openCatalog(dir, index);
  const [plate, alias] = index.entries.filter(entry => entry.name.includes("plate"));
  assert.deepEqual([plate.sheet, plate.x, plate.y], [alias.sheet, alias.x, alias.y]);
  const locations = [...first.listIcons("space-location")];
  assert.deepEqual(locations, [{type: "planet", name: "nauvis"}, {type: "space-location", name: "orbit"}]);
  locations[0].name = "changed";
  assert.equal([...first.listIcons("space-location")][0].name, "nauvis");
  assert.deepEqual(first.getIcon("space-location", "nauvis"), first.getIcon("planet", "nauvis"));
  assert.deepEqual([...first.listIcons("unknown")], []);
  assert.equal(first.getPixels("planet", "absent"), undefined);
  assert.deepEqual([undefined, "fluid", "virtual"].map(type =>
    PNG.sync.read(first.getSignalIcon({type, name: "shared"}).png).data[0]), [50, 60, 80]);
  assert.equal(first.getPixels("spider-vehicle", "spidertron").data.at(-4), 90);
  assert.equal(first.getPixels("recipe", "layered").data[63 * 4], 70);

  const repacked = await buildFixture(dir, {width: 512, maxHeight: 8192});
  assert.equal(repacked.sheets.length, 1);
  await assert.rejects(openCatalog(dir, {...index, fingerprint: first.fingerprint}), /fingerprint/);
  const next = await openCatalog(dir, repacked);
  assert.notEqual(first.fingerprint, next.fingerprint);
  assert.deepEqual(first.inventoryV1(Object.keys(limits)), next.inventoryV1(Object.keys(limits)));
  for (const category of Object.keys(limits)) {
    assert.deepEqual([...next.listIcons(category)], [...first.listIcons(category)]);
    for (const {type, name} of next.listIcons(category)) {
      assert.deepEqual(next.getIcon(type, name), first.getIcon(type, name));
    }
  }
  await writeFile(join(dir, "catalog.json"), JSON.stringify({...repacked, schema: 2}));
  await assert.rejects(openCatalog(dir, index), /revision/);
});

test("identical names resolve independently across pack A revisions and pack B", async () => {
  const readers = await Promise.all([openChatRelayFixture(),
    openChatRelayFixture({revision: "a2", seed: 41}), openChatRelayFixture({packId: 43, seed: 42})]);
  assert.equal(new Set(readers.map(reader => reader.fingerprint)).size, 3);
  assert.deepEqual(readers.map(reader => reader.getPixels("item", "iron-plate").data[0]), [40, 41, 42]);
});
