import assert from "node:assert/strict";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {createTestLibrary} from "@solarcloud7/clusterio-asset-library/testing";
import {listen, openService} from "../../packages/service/src/index.js";
import {emitDump, installation} from "../fixtures/installation.mjs";
import {settings} from "../fixtures/lifecycle.mjs";
import {listen as listenOld} from "./released/service-0.9.0.js";
import {open, openController} from "./setup.mjs";

async function menuFixture(t) {
  const f = await open(t, {large: true});
  const {item, technology, "spider-vehicle": entities} = f.prototypes;
  f.prototypes["item-group"] = {
    mod: {...technology.badged, order: "a", localised_name: ["demo.custom"]},
    other: {order: "b", icon: "__sample__/missing.png"},
  };
  f.prototypes["item-subgroup"] = {
    last: {group: "mod", order: "b"},
    first: {group: "mod", order: "a"},
  };
  const plate = item["iron-plate"] = {...item["iron-plate"], subgroup: "first", order: "b", place_result: "spidertron"};
  item["plate-alias"] = {...plate, place_result: undefined};
  item.shared.subgroup = "last";
  item.broken = {icon: "__sample__/missing.png", subgroup: "first"};
  entities.spidertron = {icon: plate.icon};
  const controller = await openController(t, f);
  t.after(() => controller.connection.close());
  const snapshot = await controller.connection.principal().snapshot();
  return {...f, ...controller, snapshot};
}

test("inventory stays separate from group art and a missing group image returns undefined", async t => {
  const f = await menuFixture(t);
  const snapshot = f.snapshot;
  assert((await snapshot.getInventory(["item"])).every(row => row.type === "item"));
  assert(await snapshot.getIcon({type: "item-group", name: "mod"}));
  assert.equal(await snapshot.getIcon({type: "item-group", name: "other"}), undefined);
});

test("a controller can read layered group art by exact type without adding it to item inventory", async t => {
  const {snapshot} = await menuFixture(t);
  const image = await snapshot.getIcon({type: "item-group", name: "mod"});
  assert.deepEqual(await image.toPNG(), await (await snapshot.getIcon({type: "technology", name: "badged"})).toPNG());
  assert(!(await snapshot.getInventory(["item"])).some(row => row.type === "item-group"));
});

test("the same controller snapshot reads an ordered menu without preparing the inventory again", async t => {
  const {snapshot, service} = await menuFixture(t);
  const categories = ["item", "entity"];
  const before = service.stats();
  const menu = await snapshot.getIconMenu(categories);
  assert.deepEqual(service.stats().processing, before.processing);
  const [mod, other] = menu.groups;
  assert.deepEqual([mod.id, mod.localeKey, mod.icon], ["mod", "demo.custom", {type: "item-group", name: "mod"}]);
  assert.deepEqual([other.id, other.localeKey, other.icon], ["other", "item-group-name.other", undefined]);
  assert.deepEqual(mod.subgroups.map(row => [row.id, row.members.map(m => m.name)]),
    [["first", ["spidertron", "iron-plate", "plate-alias"]], ["last", ["shared"]]]);
  assert.deepEqual(mod.subgroups[0].members[0], {category: "entity", type: "spider-vehicle", name: "spidertron"});
  assert(menu.unplaced.some(row => row.name === "broken" && row.reason === "missing-artwork"));
  assert(menu.unplaced.some(row => row.name === "large-plate" && row.reason === "missing-subgroup"));
  assert.deepEqual(await snapshot.getIconMenu(categories), menu);
  assert.equal(service.stats().definitions.runs, 1);
});

test("an older service or provider leaves normal inventory available, but a revoked snapshot rejects", async t => {
  const f = await open(t);
  const http = await listenOld(f.service, {readToken: "reader", controllerToken: "controller"});
  t.after(() => http.close());
  const {connection, fields} = await openController(t, {...f, http});
  t.after(() => connection.close());
  const snapshot = await connection.principal().snapshot();
  assert.equal(await snapshot.getIconMenu(["item"]), undefined);
  assert((await snapshot.getInventory(["item"])).length > 0);
  fields["controller.default_mod_pack_id"] = 2;
  await assert.rejects(snapshot.getIconMenu(["item"]), {code: "STALE"});

  const kit = createTestLibrary({icons: [{type: "item", name: "plate"}]});
  const older = await AssetLibrary.connect(kit.context);
  t.after(() => older.close());
  const legacy = await older.principal().snapshot();
  assert.equal(legacy.getIconMenu, undefined);
  assert.equal((await legacy.getInventory(["item"])).length, 1);
});

test("an unknown revision, a refusal and a damaged answer are distinguishable from an older service", async t => {
  const client = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test"});
  t.after(() => client.close());
  const revision = "a".repeat(64);
  const reader = client.openRevision(revision);
  const query = () => reader.getIconMenu(["item"]);
  await assert.rejects(reader.getIconMenu(Array(257).fill("item")), {code: "INVALID_ARGUMENT"});
  await assert.rejects(reader.getIconMenu([""]), {code: "INVALID_ARGUMENT"});
  const group = {id: "mod", localeKey: "item-group-name.mod", subgroups: []};
  for (const [status, data, code] of [
    [404, {error: "Unknown revision"}, "NOT_FOUND"],
    [403, {error: "Access denied"}, "FORBIDDEN"],
    [200, {revision: "b".repeat(64), groups: [], unplaced: []}, "INVALID_RESPONSE"],
    [200, {revision, groups: [group, group], unplaced: []}, "INVALID_RESPONSE"],
    [200, {revision, groups: [{...group, icon: {type: "item", name: "mod"}}], unplaced: []}, "INVALID_RESPONSE"],
    [200, {revision, groups: [], unplaced: [{category: "fluid", type: "fluid", name: "a", reason: "x"}]}, "INVALID_RESPONSE"],
  ]) {
    const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json(data, {status}));
    await assert.rejects(query(), {code});
    mock.restore();
  }
});

test("base menu follows new settings, pins old answers and never launches a game to replace a damaged dump", async t => {
  const f = await installation(t);
  const directory = join(f.dir, "store");
  let runs = 0;
  const icon = "__base__/unused.png";
  const member = {icon, subgroup: "one"};
  const options = {directory, run: (_, args, {cwd}) => emitDump(cwd, {
    "item-group": {base: {icon}, [++runs === 1 ? "old" : "new"]: {icon}},
    "item-subgroup": {two: {group: "base"}, one: {group: "base"}},
    item: {missing: {subgroup: "one"}, conflict: member, b: member, a: member,
      z: {...member, order: "z"}, A: {...member, order: "A"}, first: {...member, place_result: "oven"},
      second: {...member, subgroup: "two", place_result: "oven"}},
    tool: {conflict: member, test: {...member, subgroup: "two"}},
    furnace: {oven: {icon}},
    recipe: {},
  })};
  let service = await openService(options);
  t.after(() => service.close());
  await service.importInstallation({game: f.game, directory: f.client, executable: f.executable});
  const choose = value => service.select("default", {game: f.game, mods: [f.mods[0]], settings: settings(value)});
  await choose(0);
  const http = await listen(service, {readToken: "read"});
  const client = AssetLibrary.connectService({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); });
  const snapshot = await client.principal().snapshot();
  const categories = ["item", "entity", "item"];
  const menu = await snapshot.getIconMenu(categories);
  const [one, two] = menu.groups[0].subgroups;
  assert.deepEqual(one.members.map(m => m.name), ["a", "b", "first", "A", "z"]);
  assert.deepEqual(two.members.map(m => m.type), ["item", "tool"]);
  assert.deepEqual(menu.unplaced.map(m => m.name).sort(), ["conflict", "conflict", "missing", "oven"]);
  assert.equal(menu.groups[1].id, "old");
  const firstIcon = await snapshot.getIcon(menu.groups[0].icon);
  await firstIcon.toPNG();
  const before = service.stats().processing;
  assert.deepEqual(await snapshot.getIconMenu(categories), menu);
  await (await snapshot.getIcon(menu.groups[0].icon)).toPNG();
  assert.equal(client.stats().downloads, 1);
  assert.equal(service.stats().processing.decodes, before.decodes);
  assert.equal(runs, 1);

  await choose(1);
  const fresh = await client.principal().snapshot();
  assert.notEqual(fresh.revision, snapshot.revision);
  assert.equal((await fresh.getIconMenu([])).groups[1].id, "new");
  await assert.rejects(snapshot.assertCurrent(), {code: "STALE"});
  assert.deepEqual(await snapshot.getIconMenu(categories), menu);

  await service.close();
  service = await openService(options);
  assert.deepEqual(await service.iconMenu(snapshot.revision, categories), {revision: snapshot.revision, ...menu});
  assert.equal(service.stats().definitions.hits, 1);
  await service.close();
  const dump = join(directory, "definitions", snapshot.definitionIdentity.inputKey, "data-raw-dump.json");
  await writeFile(dump, "{}");
  service = await openService(options);
  await assert.rejects(service.iconMenu(snapshot.revision, categories), /missing or damaged/);
  await assert.rejects(service.batch(snapshot.revision, [{kind: "icon", ...menu.groups[0].icon}]), /missing or damaged/);
  assert.equal(service.stats().definitions.runs, 0);
  assert.equal(runs, 2);
});
