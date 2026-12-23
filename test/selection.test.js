import assert from "node:assert/strict";
import {test} from "node:test";
import {PNG} from "pngjs";
import {createReader, layout} from "../packages/asset-library/reader/internal.js";
import {createPack, createSnapshot} from "../packages/asset-library/reader/selection.js";

function catalog(rows) {
  const images = [{width: 64, height: 64, data: Buffer.alloc(64 * 64 * 4, 27)}];
  const entries = rows.map(([type, name, category = "item"]) => ({
    type, name, category, sheet: 0, x: 0, y: 0, size: 64,
  }));
  return createReader({...layout(entries, images), images});
}

function fixture({assertCurrent = () => {}} = {}) {
  const reader = catalog([["item", "shared"], ["tool", "solo"], ["item", "gear"], ["tool", "gear"],
    ["item", "x".repeat(201)], ["virtual-signal", "shared", "virtual-signal"]]);
  return {reader, identity: "publication", assertCurrent};
}

test("category lookup and inventory require a unique valid name while exact types stay addressable", async t => {
  const snapshot = createSnapshot(fixture());
  const copies = t.mock.method(PNG, "bitblt");
  const encode = t.mock.method(PNG.sync, "write");
  assert.equal((await snapshot.listIcons("item")).length, 5);
  assert.equal(copies.mock.callCount(), 0);
  const rows = await snapshot.getInventory(["item", "item"]);
  assert.deepEqual(rows.map(row => row.name), ["shared", "solo"]);
  assert.equal(copies.mock.callCount(), 1);
  assert.equal(encode.mock.callCount(), 0);
  for (const name of ["gear", "x".repeat(201)]) {
    assert.equal(await snapshot.getIcon({category: "item", name}), undefined);
    assert.equal(await snapshot.getSignalIcon({name}), undefined);
    assert.equal((await snapshot.getIcon({type: "item", name})).width, 64);
  }
  assert.equal(await snapshot.getIcon({type: "item", name: "solo"}), undefined);
  assert.equal((await snapshot.getSignalIcon({type: "virtual", name: "shared"})).source, "enhanced");
  assert.equal(await snapshot.getIcon({type: {}, name: "shared"}), undefined);
  await assert.rejects(snapshot.getIcon({type: "item", category: "item", name: "shared"}), /either/);
  for (const source of ["standard", "auto", "original"]) {
    await assert.rejects(snapshot.getIcon({type: "item", name: "shared", source}), /source/);
  }
});

test("a large alias batch uses constant snapshot checks and refuses revocation before and after reads", async () => {
  const reader = catalog(Array.from({length: 412}, (_, i) => ["item", String(i)]));
  let checks = 0, active = true;
  const snapshot = createSnapshot({reader, identity: "a", assertCurrent() {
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
