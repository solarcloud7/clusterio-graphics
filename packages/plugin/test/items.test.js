import assert from "node:assert/strict";
import fsPromises from "node:fs/promises";
import {syncBuiltinESMExports} from "node:module";
import test from "node:test";
import * as lib from "@clusterio/lib";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {limits} from "@solarcloud7/clusterio-asset-library/offline";
import {words} from "../controller/items.js";
import {ArtworkRequest, ExportRequest, LibraryCommand, LibraryStatusRequest, itemCategories, pictureBatch} from "../index.js";
import {artworkClient} from "../web/artwork.js";
import {pictureLoader} from "../web/pictures.js";
import {artworkFixture, icon, packFixture} from "./artwork-fixture.mjs";

const items = {
  item: {item: ["iron-plate", "copper-plate", "iron_gear_wheel", "holey"], tool: ["iron-tester"]},
  fluid: {fluid: ["molten-iron", "water"]},
  recipe: {recipe: ["iron-plate"]},
};
const names = reply => reply.items.map(({category, name}) => category + "/" + name);
const page = {search: "", offset: 0, limit: 200};
const ask = async (control, data) => control.send(new ArtworkRequest(data));
const respond = status => async () => Response.json({error: "Synthetic " + status}, {status});

async function fixture(t, options) {
  const f = await packFixture(t, {items, absent: ["holey"], ...options});
  const list = query => ask(f.control, {action: "items", ...page, ...query});
  const pictures = (snapshot, ...wanted) => ask(f.control, {action: "pictures", snapshot,
    items: wanted.map(name => ({type: "item", name}))});
  return {...f, list, pictures};
}

// Replace the service's answers for some requests of the controller.
function intercept(t, matches, answer) {
  const {fetch} = globalThis;
  return t.mock.method(globalThis, "fetch", (url, options) => matches(url, options)
    ? answer(() => fetch(url, options)) : fetch(url, options)).mock;
}

test("a controller snapshot batches icons in order, preserves gaps and checks revocation", async t => {
  const f = await fixture(t);
  await f.available();
  const connection = await AssetLibrary.connect({controller: f.controller, plugins: {
    checkEnabled: () => true, waitFor: async () => f.provider,
  }});
  t.after(() => connection.close());
  const reader = await connection.principal().snapshot();
  let requests = 0;
  intercept(t, url => { if (url.endsWith("/batch")) requests++; });
  const item = {type: "item", name: "iron-plate"};
  assert.deepEqual(await reader.getIcons([]), []);
  const [a, missing, b, again] = await reader.getIcons([item, {...item, name: "unknown"},
    {category: "fluid", name: "water"}, item]);
  assert.equal(requests, 1);
  assert.equal(missing, undefined);
  assert.deepEqual(await a.toRGBA(), await again.toRGBA());
  assert.notDeepEqual(await a.toPNG(), await b.toPNG());
  await f.choose(2);
  await assert.rejects(reader.getIcons([item]), {code: "STALE"});
  assert.equal(requests, 1);
});

test("the page offers every category whose icon size the library limits", () => {
  assert.deepEqual([...itemCategories].sort(), Object.keys(limits).sort());
});

test("typed words ignore case, spaces, hyphens and underscores", () => {
  assert.deepEqual(words("  Iron-plate_2  x "), ["iron", "plate", "2", "x"]);
  assert.deepEqual(words(" - _ "), []);
});

test("items of the selected pack are found by name, category and page without preparing any artwork", async t => {
  const f = await fixture(t);
  await f.available();
  const all = await f.list();
  assert.deepEqual(names(all), ["item/copper-plate", "item/holey", "item/iron-plate", "item/iron-tester", "item/iron_gear_wheel",
    "fluid/molten-iron", "fluid/water", "recipe/iron-plate"]);
  assert.deepEqual(all.categories, [{name: "item", count: 5}, {name: "fluid", count: 2}, {name: "recipe", count: 1}]);
  assert.deepEqual(all.pack, {name: "Test pack 1", revision: f.provider.catalog(1).revision});
  assert.deepEqual(all.items.filter(row => !row.available).map(row => row.name), ["holey"]);
  for (const search of ["iron plate", "iron-plate", "IRON_plate", "plate  iron", "pla iro"]) {
    assert.deepEqual(names(await f.list({search})), ["item/iron-plate", "recipe/iron-plate"], search);
  }
  assert.deepEqual(names(await f.list({search: "gear iron"})), ["item/iron_gear_wheel"]);
  assert.deepEqual(names(await f.list({search: "iron", category: "fluid"})), ["fluid/molten-iron"]);
  assert.deepEqual([(await f.list({search: "iron water"})).total, (await f.list({category: "entity"})).total], [0, 0]);
  const second = await f.list({offset: 5, limit: 2, snapshot: all.snapshot});
  assert.deepEqual([second.offset, second.total, names(second)], [5, 8, ["fluid/molten-iron", "fluid/water"]]);
  assert.deepEqual(names(await f.list({offset: 8})), []);
  assert.deepEqual([f.http.stats.downloads, f.service.stats().processing.decodes], [0, 0]);
});

test("one snapshot serves every request until the publication changes", async t => {
  const f = await fixture(t);
  await f.available();
  let lists = 0, pointers = 0;
  intercept(t, (url, options) => {
    if (url.includes("/icons/item")) lists++;
    if (options.method === "GET" && /selections.[^/]+$/.test(url)) pointers++;
  });
  const [first, second] = await Promise.all([f.list(), f.list({search: "iron"})]);
  assert.equal(first.snapshot, second.snapshot);
  await f.pictures(first.snapshot, "iron-plate");
  assert.deepEqual([lists, pointers], [1, 1]);
  await f.choose(2);
  await f.available(2);
  const next = await f.list();
  assert.notEqual(next.snapshot, first.snapshot);
  assert.equal(next.pack.name, "Test pack 2");
  assert.equal((await f.pictures(first.snapshot, "iron-plate")).state, "changed");
  assert.equal((await f.list({offset: 2, snapshot: first.snapshot})).state, "changed");
});

test("pictures are the pack's own small icons and a missing one doesn't affect the rest", async t => {
  const f = await fixture(t);
  await f.available();
  const {snapshot} = await f.list();
  const publication = f.provider.catalog(1);
  const {pictures: [plate, holey, unknown]} = await f.pictures(snapshot, "iron-plate", "holey", "never-heard-of-it");
  assert.deepEqual([plate.width, plate.height], [64, 64]);
  const direct = await (await f.provider.openSnapshot(publication)).getIcon({type: "item", name: "iron-plate"});
  assert.deepEqual(Buffer.from(plate.png, "base64"), await direct.toPNG());
  assert.deepEqual([holey, unknown].map(({name, state}) => [name, state]), [["holey", "missing"], ["never-heard-of-it", "missing"]]);
  assert.equal(f.provider.catalog(1), publication);
});

test("a failed picture never withdraws the publication", async t => {
  const f = await fixture(t);
  await f.available();
  const {snapshot} = await f.list();
  const publication = f.provider.catalog(1), changed = t.mock.fn();
  f.provider.onCatalogChanged(changed);
  for (const matches of [url => url.includes("/images/"), url => url.endsWith("/batch")]) {
    for (const status of [400, 404, 401, 403, 409, 500, 503]) {
      const mock = intercept(t, matches, respond(status));
      const reply = await f.pictures(snapshot, "iron-plate");
      mock.restore();
      if ([400, 404, 500].includes(status)) assert.equal(reply.pictures[0].state, "failed");
      else assert.match(reply.error, /denied|couldn't read/, String(status));
      assert.doesNotMatch(JSON.stringify(reply), /Synthetic|http/);
      assert.equal(f.provider.catalog(1), publication);
    }
  }
  assert.equal(changed.mock.callCount(), 0);
  assert.equal((await f.pictures(snapshot, "iron-plate")).pictures[0].width, 64);
});

test("an outage is explained, keeps the names and recovers", async t => {
  const f = await fixture(t);
  await f.available();
  const {snapshot} = await f.list();
  const mock = intercept(t, () => true, async () => {
    throw new TypeError("fetch failed", {cause: Object.assign(new Error(f.http.url), {code: "ECONNREFUSED"})});
  });
  assert.deepEqual(await f.pictures(snapshot, "iron-plate"),
    {error: "The controller could not reach the Asset Library. Check the service and its configured URL."});
  assert.equal((await f.list({search: "iron plate"})).total, 2);
  mock.restore();
  assert.equal((await f.pictures(snapshot, "iron-plate")).pictures[0].width, 64);
});

test("an outage is announced once for the whole plugin, and so is its end", async t => {
  const f = await fixture(t);
  await f.available();
  const {snapshot} = await f.list();
  await f.http.close();
  const sync = async () => {
    await f.hooks.modPacksUpdated.invoke([f.pack]);
    await t.waitFor(() => assert.equal(f.provider.status(1).state, "waiting"));
  };
  await f.control.send(new LibraryCommand("rebuild", 1));
  await t.waitFor(() => assert.equal(f.provider.status(1).state, "waiting"));
  for (let i = 0; i < 3; i++) {
    await sync();
    assert.ok((await f.pictures(snapshot, "iron-plate")).error);
    assert.equal((await f.control.send(new LibraryStatusRequest({}))).code, "unreachable");
  }
  const lines = () => f.log.filter(([level]) => level !== "audit").map(([level, text]) => level + " " + /fetch failed|reached again/.exec(text)?.[0]);
  assert.deepEqual(lines(), ["warn fetch failed"]);
  assert.ok(f.provider.catalog(1), "The published artwork stays");
  await f.restart();
  for (let i = 0; i < 3; i++) {
    await f.hooks.modPacksUpdated.invoke([f.pack]);
    await t.waitFor(() => assert.equal(f.provider.status(1).state, "resolved"));
    assert.ok((await f.pictures(snapshot, "iron-plate")).pictures);
    assert.ok((await f.control.send(new LibraryStatusRequest({}))).ok);
  }
  assert.deepEqual(lines(), ["warn fetch failed", "info reached again"]);
});

test("only an answer of the library ends an outage or a failure in the log", async t => {
  const f = await fixture(t), pair = {packId: 1, version: f.pack.factorioVersion};
  await f.available();
  const {snapshot} = await f.list();
  // While the page is open during an outage, it lists the names it already has.
  const offline = intercept(t, () => true, async () => { throw new TypeError("fetch failed", {cause: {code: "ECONNREFUSED"}}); });
  for (let i = 0; i < 3; i++) {
    assert.ok((await f.pictures(snapshot, "iron-plate")).error);
    assert.equal((await f.list()).total, 8);
    assert.equal((await f.pictures(snapshot, "unknown")).pictures[0].state, "missing");
  }
  offline.restore();
  assert.deepEqual(f.log.splice(0), [["warn", "Asset Library items failed. fetch failed (ECONNREFUSED)"]]);
  assert.ok((await f.pictures(snapshot, "iron-plate")).pictures);
  assert.deepEqual(f.log.splice(0), [["info", "The Asset Library can be reached again."]]);
  // One picture that always fails and another one that works don't take turns in the log.
  const broken = intercept(t, (url, {body}) => url.endsWith("/batch") && body.includes("copper-plate"), respond(503));
  for (let i = 0; i < 3; i++) {
    assert.ok((await f.pictures(snapshot, "copper-plate")).error);
    assert.ok((await f.pictures(snapshot, "iron-plate", "copper-plate")).error);
    assert.ok((await f.pictures(snapshot, "iron-plate")).pictures);
  }
  assert.deepEqual(f.log.splice(0), [["warn", "Asset Library items failed. Synthetic 503"]]);
  broken.restore();
  assert.ok((await f.pictures(snapshot, "copper-plate")).pictures);
  assert.deepEqual(f.log, []);
  assert.ok((await f.pictures(snapshot, "iron-plate", "copper-plate")).pictures);
  assert.deepEqual(f.log.splice(0), [["info", "Asset Library items works again."]]);
  // An export of another pack answers for itself.
  const refused = intercept(t, url => url.endsWith("/dashboard"), respond(503));
  for (let i = 0; i < 3; i++) assert.ok((await f.list({pair})).error);
  refused.restore();
  assert.deepEqual(f.log.splice(0), [["warn", "Asset Library items failed. Synthetic 503"]]);
  assert.equal((await f.list({pair})).total, 8);
  assert.deepEqual(f.log, [["info", "Asset Library items works again."]]);
});

test("a list that failed to load is asked for again", async t => {
  const f = await fixture(t);
  await f.available();
  const publication = f.provider.catalog(1);
  const mock = intercept(t, url => url.includes("/icons/"), respond(500));
  for (let i = 0; i < 3; i++) assert.match((await f.list()).error, /couldn't read this pack/);
  mock.restore();
  assert.deepEqual(f.log, [["warn", "Asset Library items failed. Synthetic 500"]]);
  assert.equal((await f.list()).total, 8);
  assert.deepEqual(f.log.slice(1), [["info", "Asset Library items works again."]]);
  assert.equal(f.provider.catalog(1), publication);
});

test("a publication that changes during a request answers with a change, never with old names or pictures", async t => {
  const f = await fixture(t);
  await f.available();
  for (const [option, matches, request] of [
    [1, url => url.includes("/icons/fluid"), () => f.list()],
    [2, url => url.endsWith("/batch"), snapshot => f.pictures(snapshot, "iron-plate", "copper-plate")],
    [3, url => url.includes("/images/"), snapshot => f.pictures(snapshot, "copper-plate")],
  ]) {
    const {snapshot} = option > 1 ? await f.list() : {};
    const reached = Promise.withResolvers(), release = Promise.withResolvers();
    const mock = intercept(t, matches, async real => {
      reached.resolve();
      await release.promise;
      return real();
    });
    const late = request(snapshot);
    await reached.promise;
    await f.change(option);
    await f.available();
    release.resolve();
    assert.deepEqual(await late, {state: "changed", error: "The selected pack changed. Load its items again."});
    mock.restore();
  }
});

test("a withdrawn publication, another connection and a shutdown drop the snapshot", async t => {
  const f = await fixture(t);
  await f.available();
  const {snapshot} = await f.list();
  await f.choose(null);
  assert.equal((await f.pictures(snapshot, "iron-plate")).state, "changed");
  assert.equal((await f.list({offset: 1, snapshot})).state, "changed");
  assert.equal((await f.list()).state, "no_pack");
  await f.choose(1);
  await f.available();
  const second = await f.list();
  const url = f.fields["asset_library.service_url"];
  f.fields["asset_library.service_url"] = null;
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  assert.equal((await f.list()).state, "unconfigured");
  f.fields["asset_library.service_url"] = url;
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  await f.available();
  assert.equal((await f.pictures(second.snapshot, "iron-plate")).state, "changed");
  const third = await f.list();
  await f.hooks.shutdown.invoke();
  assert.equal((await f.pictures(third.snapshot, "iron-plate")).state, "unconfigured");
});

test("a pack that isn't available says why", async t => {
  const none = await artworkFixture(t);
  const list = () => ask(none.control, {action: "items", ...page});
  assert.deepEqual(await list(), {state: "no_pack", error: "No default mod pack is set in Clusterio."});
  const release = Promise.withResolvers();
  const f = await fixture(t, {hold: () => release.promise});
  assert.equal((await f.list()).state, "resolving");
  release.resolve();
  await f.available();
  assert.equal((await f.list()).total, 8);
  f.pack.mods.get("paint").sha1 = "bad";
  await f.hooks.modPacksUpdated.invoke([f.pack]);
  assert.match((await f.list()).error, /version, startup settings and mod files/);
  // The service doesn't have this archive and neither does the controller.
  const lost = {name: "paint", version: "2.0.0", sha1: "0".repeat(40)};
  f.controller.modStore.files.set("paint_2.0.0.zip", lost);
  f.pack.mods.set("paint", {...lost, enabled: true});
  await f.hooks.modPacksUpdated.invoke([f.pack]);
  await t.waitFor(async () => assert.match((await f.list()).error, /^The mod file paint 2\.0\.0 is missing\.$/), {timeout: 5000});
});

test("requests are bounded in shape, per connection and in total", async t => {
  const f = await fixture(t);
  await f.available();
  const {snapshot} = await f.list();
  const plate = {type: "item", name: "iron-plate"};
  for (const data of [
    {action: "items", ...page, limit: 201}, {action: "items", ...page, offset: -1}, {action: "items", ...page, search: "x".repeat(257)},
    {action: "items", ...page, category: "tile"}, {action: "items", ...page, url: "http://example"},
    {action: "pictures", snapshot, items: []}, {action: "pictures", snapshot, items: Array(pictureBatch + 1).fill(plate)},
    {action: "pictures", items: [plate]}, {action: "pictures", snapshot, items: [{...plate, original: "x"}]},
  ]) await assert.rejects(ask(f.control, data), undefined, JSON.stringify(data).slice(0, 200));

  const release = Promise.withResolvers();
  let active = 0, most = 0;
  intercept(t, url => url.endsWith("/batch"), async real => {
    most = Math.max(most, ++active);
    await release.promise;
    try { return await real(); } finally { active--; }
  });
  const pending = Array.from({length: 4}, () => f.pictures(snapshot, "iron-plate", "copper-plate"));
  await t.waitFor(() => assert.equal(active, 4));
  assert.deepEqual(await f.pictures(snapshot, "iron-plate"), {error: "The library is busy. Try again shortly."});
  // The same handler sees every other connection under its own address.
  const handle = f.handlers.get(ArtworkRequest);
  const others = Array.from({length: 40}, (_, i) =>
    handle(new ArtworkRequest({action: "pictures", snapshot, items: [plate]}), {id: 100 + i}));
  await t.waitFor(() => assert.equal(active, 32));
  release.resolve();
  const replies = await Promise.all(others);
  assert.deepEqual([replies.filter(reply => reply.pictures).length, replies.filter(reply => reply.error).length], [28, 12]);
  for (const {pictures} of await Promise.all(pending)) assert.equal(pictures.length, 2);
  assert.equal(most, 32);
  assert.equal((await f.pictures(snapshot, "iron-plate")).pictures.length, 1);
});

test("an oversized picture isn't sent", async t => {
  const f = await fixture(t);
  await f.available();
  const {snapshot} = await f.list();
  const huge = icon(1, 256);
  intercept(t, url => url.endsWith("/batch"), async real => {
    const [row] = await (await real()).json();
    return Response.json([{...row, type: "tool", image: {...row.image, width: 256, height: 256, size: huge.length}}]);
  });
  // A type without its own limit is only checked here.
  const {pictures: [row]} = await ask(f.control, {action: "pictures", snapshot, items: [{type: "tool", name: "iron-tester"}]});
  assert.deepEqual(row, {type: "tool", name: "iron-tester", state: "failed"});
});

test("a viewer without permission gets no names or pictures", async t => {
  const f = await fixture(t);
  await f.available();
  // Clusterio's control connection refuses a request like this before any handler sees it.
  f.link.validatePermission = (message, entry) => {
    assert.equal(entry.Request.permission, "asset_library.browse");
    const error = new lib.PermissionError("Permission denied");
    f.link.connector.sendResponseError(lib.Link.errorToResponse(error, false), message.src);
    throw error;
  };
  const client = artworkClient(f.control);
  await assert.rejects(client.listItems(page), {message: "Permission denied"});
  const {error} = await new Promise(done => client.pictures("snapshot", {type: "item", name: "iron-plate"}, done));
  assert.equal(error.message, "Permission denied");
});

test("the page asks for few pictures at once, skips cancelled ones and drops old packs", async () => {
  const asked = [];
  const load = pictureLoader((snapshot, items) => new Promise((resolve, reject) => {
    asked.push({snapshot, items, reject, answer: () => resolve(items.map(item => ({...item, png: snapshot})))});
  }));
  const row = i => ({type: "item", name: "item-" + i});
  const seen = [];
  const want = (snapshot, i, options) => load(snapshot, row(i), reply => seen.push([snapshot, i, reply.picture?.png ?? reply.error.message]), options);
  const settle = () => new Promise(resolve => setTimeout(resolve, 30));
  const cancels = Array.from({length: 40}, (_, i) => want("a", i));
  await settle();
  assert.deepEqual(asked.map(({items}) => items.length), [pictureBatch, pictureBatch]);
  for (const cancel of cancels.slice(0, 1).concat(cancels.slice(20))) cancel();
  want("a", 99, {fresh: true});
  asked[0].answer();
  await settle();
  assert.deepEqual(asked[2].items.map(({name}) => name), ["item-99", "item-16", "item-17", "item-18", "item-19"]);
  assert.ok(!seen.some(([, i]) => i === 0), "A cancelled picture was delivered");
  // A kept picture needs no message. A fresh one always does.
  want("a", 0);
  assert.deepEqual(seen.at(-1), ["a", 0, "a"]);
  asked[1].reject(new Error("offline"));
  await settle();
  assert.equal(seen.filter(([, , value]) => value === "offline").length, pictureBatch);
  want("b", 0);
  asked[2].answer();
  await settle();
  assert.equal(asked[3].snapshot, "b");
  asked[3].answer();
  await settle();
  assert.deepEqual(seen.at(-1), ["b", 0, "b"]);
  want("b", 99);
  await settle();
  assert.equal(asked.length, 5, "A picture of the old pack was kept for the new one");
});

test("a pack that isn't the default is exported and viewed on its own", async t => {
  let runs = 0;
  const f = await fixture(t, {hold: () => { runs++; }}), version = f.pack.factorioVersion;
  await f.available();
  f.packs.get(2).settings.startup.set("option", {value: 5});
  const published = f.provider.catalog(1), rows = async () => (await f.control.send(new LibraryStatusRequest({}))).exports;
  const state = async packId => (await rows()).find(row => row.packId === packId)?.state;
  assert.deepEqual([await state(1), await state(2), runs], ["ready", undefined, 1]);
  // Browsing needs less permission than exporting, so it never starts one.
  assert.deepEqual(await f.list({pair: {packId: 2, version}}), {error: "This hasn't been exported yet."});
  assert.deepEqual([runs, f.service.list()], [1, ["clusterio.default"]]);
  assert.deepEqual(await f.control.send(new ExportRequest({packId: 2, version})), {});
  await t.waitFor(async () => assert.equal(await state(2), "ready"), {timeout: 5000});
  assert.equal(runs, 2);
  const pair = {packId: 2, version}, [mine, other] = [await f.list(), await f.list({pair})];
  assert.deepEqual(names(other), names(mine));
  assert.notEqual(other.pack.revision, mine.pack.revision);
  assert.equal(other.pack.name, "Test pack 2 · Factorio " + version);
  // Pictures come from the export they were listed in, and the default stays published.
  for (const {snapshot} of [mine, other]) assert.ok((await f.pictures(snapshot, "iron-plate")).pictures[0].png);
  assert.equal(f.provider.catalog(1), published);
  assert.deepEqual([f.provider.catalog(2), f.provider.principal(), f.service.list()], [undefined, 1, ["clusterio.default", "clusterio.default:" + version + ":2"]]);
  // Exporting the same thing again, or viewing the default as a pair, never starts Factorio.
  assert.deepEqual(await f.control.send(new ExportRequest(pair)), {});
  await t.waitFor(async () => assert.equal(await state(2), "ready"), {timeout: 5000});
  assert.deepEqual(names(await f.list({pair: {packId: 1, version}})), names(mine));
  assert.equal(runs, 2);
  f.packs.get(2).settings.startup.set("option", {value: 6});
  assert.equal(await state(2), "changed");
  assert.deepEqual(names(await f.list({pair})), names(other), "The finished export stays viewable");
  f.packs.get(2).isDeleted = true;
  assert.equal((await f.list({pair})).pack.revision, other.pack.revision, "So does the export of a deleted pack");
});

test("an export that can't start or finish says why", async t => {
  const f = await fixture(t), send = data => f.control.send(new ExportRequest(data));
  await f.available();
  assert.deepEqual(await send({packId: 99, version: "2.1.25"}), {error: "This mod pack no longer exists."});
  assert.deepEqual(await send({packId: 2, version: "2.0.76"}), {});
  await t.waitFor(async () => {
    const row = (await f.control.send(new LibraryStatusRequest({}))).exports.find(({version}) => version === "2.0.76");
    assert.deepEqual([row?.state, row?.reason], ["failed", "Download Factorio 2.0.76 first."]);
  }, {timeout: 5000});
  const {mock} = t.mock.method(globalThis, "fetch");
  for (let i = 0; i < 3; i++) assert.deepEqual(await f.list({pair: {packId: 2, version: "2.0.76"}}), {error: "Download Factorio 2.0.76 first."});
  assert.ok(mock.calls.length && mock.calls.every(({arguments: [, options]}) => options.method === "GET" || !options.method), "Looking at a failed export started it again");
  assert.ok(f.provider.catalog(1), "The default is unaffected");
});

test("the default stays published while it is prepared for a replaced client", async t => {
  const f = await fixture(t), real = globalThis.fetch, posts = [];
  await f.available();
  const published = f.provider.catalog(1);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const {pathname} = new URL(url);
    if (options.method === "POST") posts.push(pathname);
    const reply = await real(url, options);
    if (options.method === "POST" || !pathname.endsWith("/selections/clusterio.default")) return reply;
    return Response.json({...await reply.json(), outdated: true}, {headers: reply.headers.has("x-asset-work") ? {"x-asset-work": reply.headers.get("x-asset-work")} : {}});
  });
  await f.control.send(new LibraryCommand("rebuild", 1));
  assert.equal(f.provider.catalog(1), published);
  await t.waitFor(() => assert.equal(posts.length, 1));
  assert.match(posts[0], /\/selections\/clusterio\.default$/, "It is selected again, not retried");
  await f.available();
  assert.equal(f.provider.catalog(1), published);
});

test("a passing disk fault in the library leaves the published artwork in place", async t => {
  const f = await fixture(t), version = f.pack.factorioVersion, real = fsPromises.readFile;
  await f.available();
  const published = f.provider.catalog(1), before = await f.list();
  // The library keeps its latest results in memory. Other work pushes this one out, so it is read from disk again.
  for (let value = 1; value <= 3; value++) {
    f.packs.get(2).settings.startup.set("option", {value});
    await f.control.send(new ExportRequest({packId: 2, version}));
    await t.waitFor(async () => assert.equal((await f.control.send(new LibraryStatusRequest({}))).exports.find(({packId}) => packId === 2)?.state, "ready"), {timeout: 5000});
  }
  let faults = 0, faulty = true;
  t.mock.method(fsPromises, "readFile", async (file, ...rest) => {
    if (!faulty || !String(file).includes(published.revision)) return real(file, ...rest);
    faults++;
    throw Object.assign(new Error("EMFILE: too many open files, open '" + file + "'"), {code: "EMFILE", syscall: "open"});
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await f.control.send(new LibraryCommand("rebuild", 1));
  await t.waitFor(() => assert.equal(f.provider.status(1).state, "waiting"));
  assert.ok(faults > 0);
  assert.equal(f.provider.catalog(1), published);
  assert.match(f.provider.status(1).detail, /couldn't do this right now/);
  faulty = false;
  await f.control.send(new LibraryCommand("rebuild", 1));
  await t.waitFor(() => assert.equal(f.provider.status(1).state, "resolved"), {timeout: 5000});
  assert.equal(f.provider.catalog(1), published);
  assert.deepEqual(names(await f.list()), names(before));
});
