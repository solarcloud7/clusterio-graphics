import assert from "node:assert/strict";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {createTestLibrary} from "@solarcloud7/clusterio-asset-library/testing";
import {open, openController} from "./setup.mjs";

// The test kit stands in for the real plugin and service. Tell the same story to both and compare every answer.
// If a test here fails, the kit misleads the tests of other programs. Correct the kit.

const plate = {type: "item", name: "iron-plate"}, small = {type: "item", name: "shared"};
const long = "x".repeat(513);

// What each world does when the service answers with an error or not at all.
const refusal = status => Object.assign(new Error("Synthetic " + status), {status});
const silence = () => new TypeError("fetch failed", {cause: Object.assign(new Error("Synthetic"), {code: "ECONNREFUSED"})});
const slowness = () => new DOMException("Synthetic timeout", "TimeoutError");

async function realWorld(t) {
  const {connection, rebuild} = await openController(t, await open(t));
  const real = globalThis.fetch;
  let fault;
  t.mock.method(globalThis, "fetch", async (...args) => {
    if (!fault) return real(...args);
    if (!fault.status) throw fault;
    return Response.json({error: fault.message}, {status: fault.status});
  });
  // Ask again until it works. A check that has not ended yet ignores the request.
  const restore = () => t.waitFor(async () => {
    fault = undefined;
    const {state} = await connection.principal().status();
    if (!["resolved", "checking"].includes(state)) await rebuild();
    assert.equal(state, "resolved");
  }, {timeout: 5000});
  return {connection, interrupt(error) { fault = error; }, restore, check: rebuild};
}

async function kitWorld() {
  const color = [40, 90, 160, 255];
  const kit = createTestLibrary({icons: [
    {...plate, color}, {type: "item", name: "plate-alias", color}, {...small, size: 56}, {type: "fluid", name: "shared"},
    {type: "virtual-signal", name: "shared"}, {type: "quality", name: "legendary", size: 32}, {type: "technology", name: "mining-productivity"},
    {type: "planet", name: "nauvis"}, {type: "space-location", name: "orbit", size: 64},
  ]});
  return {connection: await AssetLibrary.connect(kit.context), interrupt: kit.interrupt, restore: kit.restore, check() {}};
}

// Everything a consumer can tell apart, without the pixels.
function shown(value) {
  if (value?.toPNG) return [value.width, value.height, value.source];
  if (Buffer.isBuffer(value)) return "bytes";
  if (Array.isArray(value)) return value.map(({type, category, name, source, digest}) => ({type, category, name, source, digest: typeof digest}));
  return value;
}
async function outcome(read) {
  try { return shown(await read()); } catch ({code, status, message}) { return {code, status, message}; }
}

const queries = {
  getIcon: [plate, {category: "item", name: "shared"}, {category: "space-location", name: "nauvis"}, {...plate, source: "enhanced"},
    {...plate, source: "original"}, {type: "item", name: "absent"}, {type: "nope", name: "iron-plate"}, {category: "nope", name: "iron-plate"},
    {type: "item"}, {category: "item"}, {type: "item", name: ""}, {category: "item", name: ""}, {type: "item", name: null}, {type: "item", name: 5},
    {type: "item", name: long}, {type: "item", name: long.slice(1)}, {category: "item", name: long}, {type: long, name: "iron-plate"},
    {}, {name: "iron-plate"}, {type: "", name: "iron-plate"}, {category: "", name: "iron-plate"}, {type: 5, name: "iron-plate"},
    {...plate, category: "item"}, {type: "__proto__", name: "toString"}, undefined, null, "iron-plate"],
  getSignalIcon: [{name: "shared"}, {type: "virtual", name: "shared"}, {type: "fluid", name: "shared"}, {type: "planet", name: "nauvis"},
    {type: "nope", name: "shared"}, {type: "virtual", name: "nope"}, {}, {name: ""}, {type: "", name: "shared"}, {type: null, name: "shared"}, undefined],
  listIcons: ["item", "space-location", "nope", "__proto__", "", "..", undefined, 5],
  getInventory: [["item", "fluid", "quality", "technology", "space-location"], ["item", "item"], ["nope"], [], "item", undefined, [""], [5]],
};

async function questions({connection}) {
  const pack = connection.principal(), other = connection.forPack(999), answers = [];
  for (const [method, values] of Object.entries(queries)) for (const value of values) {
    const label = method + " " + JSON.stringify(value)?.slice(0, 60);
    answers.push([label, await outcome(() => pack[method](value)), await outcome(() => other[method](value))]);
  }
  return answers;
}

test("the test kit answers and refuses every query as the real library does", async t => {
  const real = await questions(await realWorld(t));
  assert.deepEqual(await questions(await kitWorld()), real);
  const codes = new Set(real.flatMap(([, answer]) => answer?.code ?? []));
  assert.deepEqual(codes, new Set(["INVALID_ARGUMENT", "REQUEST_REFUSED"]));
  assert.ok(real.filter(([, answer]) => Array.isArray(answer) && answer.length).length > 10);
});

// Follow a pack through faults that begin with a given read, and write down all that its consumer sees.
async function story(t, world, fault, first) {
  const {connection, interrupt, restore, check} = world, pack = connection.principal(), told = [];
  let changes = 0;
  pack.onChange(() => { changes++; });
  const tell = async (label, read) => { told.push([label, await outcome(read)]); };
  const state = async label => {
    const status = await t.waitFor(async () => {
      const status = await pack.status();
      assert.notEqual(status.state, "checking");
      return status;
    }, {timeout: 5000});
    told.push([label, status, changes]);
  };
  await state("before");
  const snapshot = await pack.snapshot(), early = await snapshot.getIcon(plate), used = await snapshot.getIcon(small);
  await tell("downloaded before", used.toPNG);
  const reads = {
    early: early.toPNG, pixels: early.toRGBA, used: used.toRGBA, icon: () => snapshot.getIcon(plate), signal: () => snapshot.getSignalIcon({name: "shared"}),
    list: () => snapshot.listIcons("item"), inventory: () => snapshot.getInventory(["item"]), nothing: () => snapshot.getInventory([]),
    wrong: () => snapshot.getIcon({type: "item"}), snapshot: async () => (await pack.snapshot()).packId,
  };
  interrupt(fault());
  for (const name of [first, ...Object.keys(reads).filter(name => name !== first)]) {
    await tell(name, reads[name]);
    told.push(["changes", changes]);
  }
  await tell("still current", snapshot.assertCurrent);
  await tell("pack inventory", () => pack.getInventory(["item"]));
  // The plugin notices a lasting fault at its next check, even if nobody reads.
  await check();
  await state("during");
  await restore();
  await state("after");
  await tell("read again", () => pack.getIcon(plate));
  told.push(["changes in all", changes]);
  return told;
}

const faults = {silence, slowness, 503: () => refusal(503), 500: () => refusal(500), 404: () => refusal(404), 403: () => refusal(403), 401: () => refusal(401), 409: () => refusal(409)};
for (const [name, fault] of Object.entries(faults)) {
  test("the test kit goes through a fault like the real library: " + name, async t => {
    for (const first of ["early", "icon", "snapshot"]) {
      const real = await story(t, await realWorld(t), fault, first);
      t.mock.restoreAll();
      assert.deepEqual(await story(t, await kitWorld(), fault, first), real, first);
      const withdrawn = [401, 403, 404, 409].includes(fault().status);
      assert.equal(real.at(-1)[1], withdrawn ? 2 : 0);
      assert.deepEqual(real.find(([label]) => label === "pack inventory")[1].length, withdrawn ? 0 : undefined);
    }
  });
}
