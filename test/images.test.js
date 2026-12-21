import assert from "node:assert/strict";
import {mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buffer} from "node:stream/consumers";
import {crc32, deflateSync} from "node:zlib";
import {ZipFile} from "yazl";
import {openSources} from "../packages/asset-library/textures.js";
import {openStandard, pixelDigestV1, standardLayout} from "../packages/asset-library/catalog.js";
import {createReader, layout, prepareInventory} from "../packages/asset-library/internal.js";
import {test} from "node:test";
import {PNG} from "pngjs";
import {fromPixels, fromPNG} from "../packages/asset-library/image.js";

const pixels = {width: 2, height: 1, data: Buffer.from("aabbcc0001020380", "hex")};
const png = PNG.sync.write(pixels, {deflateLevel: 0});

test("images expose dimensions without encoding and return independent PNG and RGBA bytes", async t => {
  const encode = t.mock.method(PNG.sync, "write");
  for (const source of ["original", "standard", "enhanced"]) {
    const before = encode.mock.callCount();
    const image = source === "original" ? fromPNG(png) : fromPixels(pixels, source);
    assert.deepEqual([image.width, image.height, image.source], [2, 1, source]);
    assert.throws(() => { image.width = 0; }, TypeError);
    (await image.toRGBA()).fill(0);
    assert.deepEqual(await image.toRGBA(), pixels.data);
    assert.equal(encode.mock.callCount(), before);
    (await image.toPNG()).fill(0);
    const bytes = await image.toPNG();
    assert.deepEqual(PNG.sync.read(bytes).data, pixels.data);
    assert.equal((await image.toRGBA()).toString("hex"), "aabbcc0001020380");
    if (source === "original") {
      assert.deepEqual(bytes, png);
      assert.equal(encode.mock.callCount(), before);
    }
  }
});

test("invalid dimensions, truncated RGBA and corrupt PNGs are rejected", () => {
  for (const width of [0, -2, 1.5, Infinity, 3, 16_777_217]) {
    assert.throws(() => fromPixels({...pixels, width}, "standard"), RangeError);
  }
  const oversized = Buffer.from(png);
  oversized.writeUInt32BE(16_777_217, 16);
  assert.throws(() => fromPNG(oversized), /texture size/);
  assert.throws(() => fromPNG(png.subarray(0, -12)), /Incomplete/);
  assert.throws(() => fromPNG(png.subarray(0, 24)), /header/);
  const corrupt = Buffer.from(png);
  corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => fromPNG(corrupt), /CRC/i);
});

test("large original rail textures pass through without decoding or relaxing sheet limits", async t => {
  // Generate a valid 1-bit grayscale PNG with the dimensions of Factorio's rail artwork.
  const width = 4096, height = 8192;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 1;
  function chunk(type, body) {
    const bytes = Buffer.concat([Buffer.alloc(4), Buffer.from(type), body, Buffer.alloc(4)]);
    bytes.writeUInt32BE(body.length);
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
    return bytes;
  }
  const bytes = Buffer.concat([png.subarray(0, 8), chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.alloc((width / 8 + 1) * height))), chunk("IEND", Buffer.alloc(0))]);
  const decode = t.mock.method(PNG.sync, "read");
  const directory = await mkdtemp(join(tmpdir(), "rail-"));
  t.after(() => rm(directory, {recursive: true, force: true}));
  await writeFile(join(directory, "rail.png"), bytes);
  const sources = await openSources({base: directory});
  const image = await sources.getTexture("__base__/rail.png");
  await sources.close();
  assert.deepEqual([image.width, image.height], [width, height]);
  assert.deepEqual(await image.toPNG(), bytes);
  assert.throws(() => openStandard({}, bytes), /sheet size/);
  assert.equal(decode.mock.callCount(), 0);
  const tooLarge = Buffer.from(bytes);
  tooLarge.writeUInt32BE(8193, 16);
  assert.throws(() => fromPNG(tooLarge), /texture size/);
});

test("directory and ZIP textures retain the complete original strip even after close", async t => {
  const directory = await mkdtemp(join(tmpdir(), "texture-"));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const archive = new ZipFile();
  const zip = join(directory, "demo_1.0.0.zip");
  const body = buffer(archive.outputStream);
  archive.addBuffer(png, "demo_1.0.0/strip.png");
  archive.end();
  await writeFile(zip, await body);
  await writeFile(join(directory, "strip.png"), png);
  const sources = await openSources({base: directory, demo: zip});
  t.after(() => sources.close());
  assert.equal(await sources.getTexture("__base__/absent.png"), undefined);
  assert.equal(await sources.getTexture("__other__/strip.png"), undefined);
  await assert.rejects(sources.getTexture("__base__/../strip.png"), /Invalid/);
  const images = Promise.all(["base", "demo"].map(mod => sources.getTexture("__" + mod + "__/strip.png")));
  await Promise.all([sources.close(), sources.close()]);
  await assert.rejects(sources.getTexture("__demo__/strip.png"), /closed/);
  for (const image of await images) {
    assert.deepEqual([image.width, image.height, image.source], [2, 1, "original"]);
    assert.deepEqual(await image.toPNG(), png);
    assert.deepEqual(await image.toRGBA(), pixels.data);
  }
});

const icon = {x: 0, y: 0, size: 32};
const sheet = {width: 32, height: 32, data: Buffer.alloc(4096, pixels.data)};
const metadata = {item: [{name: "gear", icon}, {type: "tool", name: "gear"}, {type: "tool", name: "solo", icon}]};

test("exact lookups never reinterpret types as categories and both standard modes retain ambiguity", () => {
  const bytes = PNG.sync.write(sheet);
  for (const tolerant of [false, true]) {
    const reader = openStandard(metadata, bytes, {tolerant});
    const rows = reader.iconRows(["item", "item"]);
    assert.deepEqual(rows, [
      {category: "item", type: "item", name: "gear", available: true},
      {category: "item", type: "tool", name: "gear", available: false},
      {category: "item", type: "tool", name: "solo", available: true},
    ]);
    rows[0].name = "changed";
    assert.equal(reader.iconRows(["item"])[0].name, "gear");
    assert.equal(reader.getExactPixels("item", "solo"), undefined);
    assert.equal(reader.getExactPixels("tool", "gear"), undefined);
    assert.deepEqual(reader.getExactPixels("tool", "solo"), sheet);
    assert.deepEqual(reader.getPixels("item", "solo"), sheet);
    assert.equal([...reader.listIcons("item")].length, tolerant ? 3 : 2);
  }
});

test("worker-prepared standard and enhanced catalogs reuse one digest across all aliases and conflicts", t => {
  const bytes = PNG.sync.write(sheet);
  const entries = ["item", "tool"].map(type => ({...icon, sheet: 0, name: "gear", category: "item", type}));
  const catalogs = [standardLayout(metadata, bytes), standardLayout(metadata, bytes, {tolerant: true}),
    {...layout(entries, [sheet]), images: [PNG.sync.read(bytes)]}];
  const copies = t.mock.method(PNG, "bitblt");
  const digest = pixelDigestV1(sheet);
  for (const catalog of catalogs) {
    const before = copies.mock.callCount();
    assert.equal(createReader(catalog).iconRows(["item"]).length, catalog.inventory.get("item").length);
    assert.equal(copies.mock.callCount(), before);
    prepareInventory(catalog);
    const transferred = structuredClone(catalog, {transfer: catalog.images.map(image => image.data.buffer)});
    const reader = createReader(transferred);
    for (const row of reader.iconRows(["item"], true)) {
      assert.equal(row.digest, row.available ? digest : undefined);
    }
    reader.inventoryV1(["item"]);
    assert.equal(copies.mock.callCount(), before + 1);
    assert.equal(reader.getExactPixels("item", "gear").data[0], 0xaa);
  }
});
