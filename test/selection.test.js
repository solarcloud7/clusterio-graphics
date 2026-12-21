import assert from "node:assert/strict";
import {test} from "node:test";
import {PNG} from "pngjs";
import {openStandard, pixelDigestV1} from "../packages/asset-library/catalog.js";
import {createReader, layout} from "../packages/asset-library/internal.js";
import {createPack, createSnapshot} from "../packages/asset-library/selection.js";

const icon = {x: 0, y: 0, size: 32};
const sheet = (width, value) => ({width, height: width, data: Buffer.alloc(width * width * 4, value)});
const small = sheet(32, 9);
const large = sheet(64, 27);

function fixture({tolerant = false, assertCurrent = () => {}} = {}) {
  const standard = openStandard({
    item: [
      {name: "shared", icon}, {name: "ordinary", icon}, {name: "gear", type: "tool", icon},
      {name: "partial", type: "tool"}, {name: "missing"},
    ],
    "virtual-signal": [{name: "shared", icon}],
    planet: [{name: "home", icon}],
  }, PNG.sync.write(small), {tolerant});
  const entries = ["shared", "gear", "partial"].map(name => ({
    category: "item", type: "item", name, sheet: 0, x: 0, y: 0, size: 64,
  }));
  const enhanced = createReader({...layout(entries, [large]), images: [large]});
  return {standard, enhanced, identity: "publication", assertCurrent};
}

test("automatic lookups prefer enhanced, fall back to standard and honor forced sources", async () => {
  const snapshot = createSnapshot(fixture());
  const query = {type: "item", name: "shared"};
  const image = await snapshot.getIcon(query);
  assert.equal(image.source, "enhanced");
  assert.deepEqual(await image.toRGBA(), large.data);
  const standard = await snapshot.getIcon({...query, source: "standard"});
  assert.equal(standard.source, "standard");
  assert.deepEqual(await standard.toRGBA(), small.data);
  const ordinary = {category: "item", name: "ordinary"};
  assert.equal((await snapshot.getIcon(ordinary)).source, "standard");
  assert.equal(await snapshot.getIcon({...ordinary, source: "enhanced"}), undefined);
  assert.equal(await snapshot.getIcon({type: "item", name: "missing"}), undefined);
  assert.equal(await snapshot.getIcon({type: "space-location", name: "home"}), undefined);
  assert.equal((await snapshot.getIcon({category: "space-location", name: "home"})).source, "standard");
  await assert.rejects(snapshot.getIcon({...query, category: "item"}), /either/);
  await assert.rejects(snapshot.getIcon({...query, source: "original"}), /source/);
});

test("automatic category and signal lookup never guess between concrete types, including no-art rows", async () => {
  for (const tolerant of [false, true]) {
    const snapshot = createSnapshot(fixture({tolerant}));
    for (const name of ["gear", "partial"]) {
      const query = {category: "item", name};
      assert.equal(await snapshot.getIcon(query), undefined);
      assert.equal(await snapshot.getSignalIcon({name}), undefined);
      assert.equal((await snapshot.getIcon({...query, source: "enhanced"})).source, "enhanced");
      assert.equal((await snapshot.getIcon({type: "item", name})).source, "enhanced");
    }
    assert.equal((await snapshot.getIcon({type: "tool", name: "gear"})).source, "standard");
    assert.equal((await snapshot.getSignalIcon({name: "shared"})).source, "enhanced");
    assert.equal((await snapshot.getSignalIcon({name: "shared", type: "virtual"})).source, "standard");
    assert.equal((await snapshot.getSignalIcon({name: "home", type: "planet"})).source, "standard");
  }
});

test("listing keeps each available concrete row while inventory only returns unique selected names", async t => {
  const snapshot = createSnapshot(fixture());
  const copies = t.mock.method(PNG, "bitblt");
  const encode = t.mock.method(PNG.sync, "write");
  const list = await snapshot.listIcons("item");
  assert.deepEqual(list.map(({type, name, source}) => [type, name, source]), [
    ["item", "shared", "enhanced"], ["item", "gear", "enhanced"], ["item", "partial", "enhanced"],
    ["item", "ordinary", "standard"], ["tool", "gear", "standard"],
  ]);
  assert.equal(copies.mock.callCount(), 0);
  const inventory = await snapshot.getInventory(["item", "virtual-signal", "item"]);
  assert.deepEqual(inventory, [
    {category: "item", type: "item", name: "shared", source: "enhanced", digest: pixelDigestV1(large)},
    {category: "item", type: "item", name: "ordinary", source: "standard", digest: pixelDigestV1(small)},
    {category: "virtual-signal", type: "virtual-signal", name: "shared", source: "standard", digest: pixelDigestV1(small)},
  ]);
  assert.equal(encode.mock.callCount(), 0);
  assert.equal(copies.mock.callCount(), 2);
  for (const {type, name, source, digest} of inventory) {
    const image = await snapshot.getIcon({type, name});
    assert.equal(image.source, source);
    assert.equal(pixelDigestV1({...image, data: await image.toRGBA()}), digest);
  }
});

test("single lookups use the category index, preserve source boundaries and reject coercion", async t => {
  const standard = openStandard({item: [{type: "tool", name: "same", icon}]}, PNG.sync.write(small));
  const entry = {category: "entity", type: "tool", name: "same", sheet: 0, x: 0, y: 0, size: 64};
  const enhanced = createReader({...layout([entry], [large]), images: [large]});
  for (const reader of [standard, enhanced]) {
    t.mock.method(reader, "iconRows", () => assert.fail("single lookup scanned the category"));
  }
  const snapshot = createSnapshot({standard, enhanced, identity: "same", assertCurrent() {}});
  assert.equal((await snapshot.getIcon({category: "item", name: "same"})).source, "standard");
  assert.equal((await snapshot.getIcon({category: "entity", name: "same"})).source, "enhanced");
  assert.equal((await snapshot.getIcon({type: "tool", name: "same"})).source, "enhanced");
  const type = {toJSON: () => "tool", toString: () => "item"};
  assert.equal(await snapshot.getIcon({type, name: "same"}), undefined);
  assert.equal(await snapshot.getSignalIcon({type, name: "same"}), undefined);
  assert.equal(await snapshot.getIcon({category: type, name: "same"}), undefined);
  assert.equal(await snapshot.getIcon({type: "tool", name: {toJSON: () => "same"}}), undefined);
});

test("a missing or duplicated name in one source can make an otherwise unique category ambiguous", async () => {
  const input = fixture();
  const item = [{name: "gear", icon}, {type: "tool", name: "gear"}];
  for (const tolerant of [false, true]) {
    const standard = openStandard({item}, PNG.sync.write(small), {tolerant});
    const snapshot = createSnapshot({...input, standard});
    assert.equal(await snapshot.getIcon({category: "item", name: "gear"}), undefined);
    assert.equal((await snapshot.getInventory(["item"])).some(row => row.name === "gear"), false);
    assert.equal((await snapshot.getIcon({type: "item", name: "gear"})).source, "enhanced");
  }
});

test("standard and enhanced category lookups share the inventory name limit", async () => {
  const valid = "a".repeat(200), long = valid + "a";
  const entries = [valid, long].map(name => ({...icon, sheet: 0, type: "item", category: "item", name}));
  const enhanced = createReader({...layout(entries, [small]), images: [small]});
  const sheet = PNG.sync.write(small);
  const metadata = {item: entries.map(({name}) => ({name, icon}))};
  for (const input of [{enhanced}, {standard: openStandard(metadata, sheet)},
    {standard: openStandard(metadata, sheet, {tolerant: true})}]) {
    const snapshot = createSnapshot({...input, identity: "test", assertCurrent() {}});
    assert.deepEqual((await snapshot.getInventory(["item"])).map(row => row.name), [valid]);
    assert.equal((await snapshot.getIcon({category: "item", name: valid})).width, 32);
    assert.equal(await snapshot.getIcon({category: "item", name: long}), undefined);
  }
});

test("a large alias batch uses constant snapshot checks and refuses revocation before and after reads", async () => {
  const metadata = {item: Array.from({length: 412}, (_, i) => ({name: String(i), icon}))};
  const standard = openStandard(metadata, PNG.sync.write(small));
  let checks = 0, active = true;
  const snapshot = createSnapshot({standard, identity: "a", assertCurrent() {
    checks++;
    if (!active) throw new Error("Stale");
  }});
  assert.equal((await snapshot.getInventory(["item"])).length, 412);
  assert.equal(checks, 2);
  const reads = [
    snapshot.getInventory(["item"]), snapshot.listIcons("item"),
    snapshot.getIcon({type: "item", name: "0"}), snapshot.getSignalIcon({name: "0"}),
  ];
  active = false;
  await Promise.all(reads.map(pending => assert.rejects(pending, /Stale/)));
  await assert.rejects(snapshot.getInventory(["item"]), /Stale/);
  assert.throws(snapshot.assertCurrent, /Stale/);
});

test("packs pin each call, follow replacements, unsubscribe and reject stale completions", async () => {
  let version = 1;
  const listeners = new Set();
  function pin() {
    const identity = String(version);
    const inputs = fixture({assertCurrent() {
      if (String(version) !== identity) throw new Error("Stale");
    }});
    return createSnapshot({...inputs, identity});
  }
  const pack = createPack(async () => pin(), listener => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  });
  const stop = pack.onChange(() => {});
  const first = await pack.snapshot();
  assert.equal(first.identity, "1");
  const pending = pack.getIcon({type: "item", name: "gear"});
  version++;
  await assert.rejects(pending, /Stale/);
  await assert.rejects(first.listIcons("item"), /Stale/);
  assert.equal((await pack.snapshot()).identity, "2");
  assert.equal((await pack.getSignalIcon({name: "shared"})).source, "enhanced");
  assert.equal((await pack.getInventory(["item"])).length, 2);
  assert.equal((await pack.listIcons("item")).length, 5);
  stop();
  assert.equal(listeners.size, 0);
  const standalone = createPack(async () => pin());
  standalone.onChange(() => {})();
});
