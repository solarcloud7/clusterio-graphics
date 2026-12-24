import assert from "node:assert/strict";
import test from "node:test";
import {AssetLibrary, pixelDigestV1} from "@solarcloud7/clusterio-asset-library";
import {createTestLibrary} from "@solarcloud7/clusterio-asset-library/testing";

const plate = {type: "item", name: "iron-plate"};

test("the test kit draws the same picture for the same icon and lists it like a real catalog", async () => {
  const kit = createTestLibrary({icons: [plate, {type: "tool", name: "science", category: "item", size: 32},
    {type: "virtual", name: "signal-A", color: [1, 2, 3, 128]}, {type: "planet", name: "nauvis"}]});
  const pack = (await AssetLibrary.connect(kit.context)).principal();
  const inventory = await pack.getInventory(["item", "space-location", "virtual-signal"]);
  assert.deepEqual(inventory.map(({name, category}) => [name, category]),
    [["iron-plate", "item"], ["science", "item"], ["nauvis", "space-location"], ["signal-A", "virtual-signal"]]);
  const image = await pack.getIcon(plate);
  assert.equal(pixelDigestV1({width: 64, height: 64, data: await image.toRGBA()}), inventory[0].digest);
  assert.equal((await pack.getIcon({category: "item", name: "science"})).width, 32);
  assert.deepEqual([...(await (await pack.getSignalIcon({type: "virtual", name: "signal-A"})).toRGBA()).subarray(0, 4)], [1, 2, 3, 128]);
  const again = (await AssetLibrary.connect(createTestLibrary({icons: [plate]}).context)).principal();
  assert.equal((await again.getInventory(["item"]))[0].digest, inventory[0].digest);
});

test("the test kit follows a publication, an outage, a withdrawal and the end of the controller", async t => {
  const kit = createTestLibrary({packId: 7});
  const connection = await AssetLibrary.connect(kit.context), pack = connection.principal(), changed = t.mock.fn();
  pack.onChange(changed);
  assert.deepEqual(await pack.status(), {packId: 7, state: "unavailable", available: false, reason: "Nothing is published."});
  kit.publish([plate]);
  const before = await pack.snapshot();
  assert.equal((await pack.status()).state, "resolved");
  kit.interrupt();
  before.assertCurrent();
  assert.deepEqual(await pack.status(), {packId: 7, state: "waiting", available: true, reason: "The controller could not reach the Asset Library."});
  await assert.rejects(before.getIcon(plate), {code: "UNREACHABLE"});
  await assert.rejects(pack.snapshot(), {code: "UNREACHABLE"});
  kit.restore();
  assert.equal((await before.getIcon(plate)).width, 64);
  assert.equal(changed.mock.callCount(), 1);
  // The same pictures published again still need a new snapshot.
  kit.publish([plate]);
  assert.throws(before.assertCurrent, {code: "STALE"});
  kit.withdraw({state: "incompatible", reason: "Synthetic"});
  assert.deepEqual(await pack.status(), {packId: 7, state: "incompatible", available: false, reason: "Synthetic"});
  assert.equal(changed.mock.callCount(), 3);
  assert.equal((await connection.forPack(8).status()).state, "unavailable");
  await kit.stop();
  await assert.rejects(pack.snapshot(), {code: "CLOSED"});
  assert.deepEqual(kit.warnings, []);
});

test("the test kit refuses an icon that no real library could have", () => {
  for (const icon of [{type: "tool", name: "science"}, {...plate, color: [1, 2, 3]}]) {
    assert.throws(() => createTestLibrary({icons: [icon]}), {code: "INVALID_ARGUMENT"});
  }
  assert.throws(() => createTestLibrary({icons: [{...plate, size: 65}]}), /Invalid icon bounds/);
  assert.throws(() => createTestLibrary({icons: [plate, plate]}), /Duplicate icon/);
});
