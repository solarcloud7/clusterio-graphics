import assert from "node:assert/strict";
import {test} from "node:test";
import {PNG} from "pngjs";
import {
  cropIcon, isIconName, legacyIcons, pixelDigestV1, uniqueIcons, validSheetHeader,
} from "../packages/asset-library/core.js";
import {digest, openStandard} from "../packages/asset-library/catalog.js";

test("Chat Relay v1 visual digests include dimensions, ignore only hidden RGB and leave bytes intact", () => {
  const data = Buffer.from("12345600fe123401", "hex");
  const expected = "a94afcced4dbbdc8e7e5dcccb6c016dab7f98e7ad94a50ff9bb5f240ab080def";
  const image = {width: 2, height: 1, data};
  assert.equal(pixelDigestV1(image), expected);
  assert.equal(data.toString("hex"), "12345600fe123401");
  const clear = Buffer.from("00000000fe123401", "hex");
  assert.equal(pixelDigestV1({...image, data: clear}), expected);
  assert.notEqual(digest(data), digest(clear));
  assert.equal(pixelDigestV1({width: 1, height: 2, data}),
    "725ad2126ab057ae0f31e75a868e21d009cd2ecae2ec83d8beb6bab253c34948");
  clear[4]++;
  assert.notEqual(pixelDigestV1({...image, data: clear}), expected);
  assert.equal(pixelDigestV1({width: 32, height: 32, data: Buffer.alloc(4096, "0a141eff", "hex")}),
    "d93454ca1920ac54bd09cba4045e7bbb771fc958f07f21c6757608275732e41b");
});

function makeSheet() {
  const sheet = new PNG({width: 64, height: 32});
  sheet.data.fill(Buffer.from([10, 20, 30, 255]));
  sheet.data[32 * 4] = 100;
  return sheet;
}

test("shared icon identity and crop checks reject malformed input before allocating a tile", t => {
  const good = {name: "x".repeat(200), type: "tool", extra: "preserve"};
  const rows = [undefined, null, {}, {type: "tool", name: "x".repeat(201)}, {type: "", name: "a"},
    {type: 1, name: "b"}, {type: "item", name: ""}, good];
  assert.deepEqual(rows.filter(isIconName), [good]);
  assert.equal([...uniqueIcons(rows)][0], good);
  const sheet = new PNG({width: 256, height: 256, fill: true});
  const copies = t.mock.method(PNG, "bitblt");
  for (const args of [[0, 0, 0], [0, 0, 129], [0, 0, Infinity], [0, 0, 1.5], [-1, 0, 32],
    [0.5, 0, 32], [129, 0, 128], [0, 129, 128]]) {
    assert.throws(() => cropIcon(sheet, ...args), RangeError);
  }
  assert.throws(() => cropIcon({...sheet, data: Buffer.alloc(0)}, 0, 0, 32), RangeError);
  assert.equal(copies.mock.callCount(), 0);
  assert.equal(cropIcon(sheet, 128, 128, 128).data.length, 128 * 128 * 4);
});

test("sheet header checks reject invalid dimensions before decoding", () => {
  const bytes = PNG.sync.write(makeSheet());
  assert.equal(validSheetHeader(bytes), true);
  assert.equal(validSheetHeader(bytes.subarray(0, 23)), false);
  for (const [offset, value] of [[8, 12], [12, 0], [16, 0], [20, 0], [16, 524289]]) {
    const invalid = Buffer.from(bytes);
    invalid.writeUInt32BE(value, offset);
    assert.equal(validSheetHeader(invalid), false);
    assert.throws(() => openStandard({}, invalid), /sheet size/);
  }
});

test("tolerant standard sheet crops are lazy, isolate bad rows and retain missing names and valid neighbors", t => {
  const sheet = makeSheet();
  const png = PNG.sync.write(sheet);
  const icon = {x: 0, y: 0, size: 32};
  const metadata = {item: [
    {name: "left", icon}, {name: "absent"}, null, {name: ""}, {name: "x".repeat(201)},
    {name: "negative", icon: {...icon, x: -1}}, {name: "fraction", icon: {...icon, y: 0.5}},
    {name: "outside", icon: {...icon, x: 33}}, {name: "oversize", icon: {...icon, size: 64}},
    {name: "right", type: "tool", icon: {...icon, x: 32}},
  ], planet: [{name: "home", icon}]};
  const copies = t.mock.method(PNG, "bitblt");
  const rows = [...legacyIcons(metadata, sheet, "item")];
  assert.equal(copies.mock.callCount(), 0);
  assert.deepEqual(rows.map(row => row.name), ["left", "absent", "negative", "fraction", "outside", "oversize", "right"]);
  for (const row of rows.slice(1, -1)) assert.deepEqual(row, {type: "item", name: row.name});
  const right = [...uniqueIcons(rows)].at(-1);
  assert.equal(right, rows.at(-1));
  assert.deepEqual([right.type, right.x, right.y], ["tool", 32, 0]);
  const pixels = right.crop();
  assert.deepEqual([pixels.width, pixels.height, pixels.data[0]], [32, 32, 100]);
  pixels.data.fill(0);
  assert.equal(right.crop().data[0], 100);
  assert.equal(sheet.data[32 * 4], 100);
  assert.equal([...legacyIcons(metadata, sheet, "space-location")][0].type, "planet");
  assert.deepEqual([...legacyIcons({...metadata, "space-location": []}, sheet, "space-location")], []);
  assert.equal([...legacyIcons(metadata, {...sheet, data: Buffer.alloc(1)}, "item")][0].crop, undefined);

  const reader = openStandard(metadata, png, {tolerant: true});
  assert.equal(reader.getPixels("tool", "right").data[0], 100);
  assert.equal(reader.getIcon("item", "outside"), undefined);
  assert.deepEqual(reader.inventoryV1(["item"]).map(row => row.name), ["left", "right"]);
  assert.equal(reader.getCategoryIcon("space-location", "home").width, 32);
  assert.throws(() => openStandard({item: [metadata.item[5]]}, png), /bounds/);
});

test("ambiguous category names never guess, even when one row is a concrete item", () => {
  const sheet = makeSheet();
  const png = PNG.sync.write(sheet);
  const icon = {x: 0, y: 0, size: 32};
  const metadata = {item: [
    {type: "item", name: "gear", icon}, {type: "tool", name: "gear", icon: {...icon, x: 32}},
    {type: "tool", name: "solo", icon},
  ]};
  const rows = [...uniqueIcons(legacyIcons(metadata, sheet, "item"))];
  assert.deepEqual(rows.map(row => row.name), ["solo"]);
  assert.equal(rows[0].crop().data[0], 10);
  assert.deepEqual([...uniqueIcons([rows[0], rows[0], rows[0]])], []);
  for (const reader of [openStandard(metadata, png), openStandard(metadata, png, {tolerant: true})]) {
    assert.equal(reader.getPixels("item", "gear").data[0], 10);
    assert.equal(reader.getPixels("tool", "gear").data[0], 100);
    assert.equal(reader.getCategoryIcon("item", "gear"), undefined);
    assert.equal(reader.getSignalIcon({name: "gear"}), undefined);
    assert.deepEqual(reader.getCategoryIcon("item", "solo"), reader.getIcon("tool", "solo"));
    assert.deepEqual(reader.inventoryV1(["item"]).map(row => row.name), ["solo"]);
  }
  delete metadata.item[1].icon;
  const reader = openStandard(metadata, png, {tolerant: true});
  assert.ok(reader.getIcon("item", "gear"));
  assert.equal(reader.getCategoryIcon("item", "gear"), undefined);
});
