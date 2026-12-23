import assert from "node:assert/strict";
import {test} from "node:test";
import {PNG} from "pngjs";
import {
  cropIcon, isIconName, pixelDigestV1, uniqueIcons, validSheetHeader,
} from "../packages/asset-library/images/core.js";
import {digest, decode} from "../packages/asset-library/reader/internal.js";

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
    assert.throws(() => decode(invalid), /sheet size/);
  }
});
