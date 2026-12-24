import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {once} from "node:events";
import {writeFile} from "node:fs/promises";
import {createServer, request as forward} from "node:http";
import {join} from "node:path";
import {setImmediate as turn} from "node:timers/promises";
import test from "node:test";
import {exportName} from "@solarcloud7/factorio-asset-service/packs";
import {archive, mod} from "../../../test/fixtures/installation.mjs";
import {announcer} from "../controller/events.js";
import {attachStatus} from "../controller/status.js";
import {failureLog} from "../controller/failures.js";
import {describePack} from "../controller/pack.js";
import {AccountCheckRequest, ArtworkChangedEvent, ArtworkRequest, ClientDownloadRequest, ExportRequest, LibraryCommand, LibraryStatusEvent} from "../index.js";
import {subscriber} from "../web/changes.js";
import {artworkFixture, factorioSite, packFixture, recorder, still} from "./artwork-fixture.mjs";
import {cluster} from "./cluster.mjs";
import {pack, status} from "./status-replies.mjs";
import {statusFixtures} from "./status-fixtures.mjs";

const answer = statusFixtures.ready;
const fetching = change => ({blocked: null, current: {...statusFixtures.downloading.downloads.current, ...change}});

// The subscriptions of one open page. `events` holds the parts that each event named.
function watch({control}, Event = LibraryStatusEvent) {
  const rows = subscriber(control, Event), events = [];
  const leave = rows.subscribe(event => event && events.push(event.updates.map(({id}) => id).sort()));
  const value = id => rows.getSnapshot()[0].get(id)?.value, stamp = id => rows.getSnapshot()[0].get(id)?.updatedAtMs;
  return {rows, events, leave, value, stamp, all: () => Object.fromEntries([...rows.getSnapshot()[0]].map(([id, {value}]) => [id, value]))};
}

// The real status with a library that answers what the test says. `reads` counts how often it was asked.
function scripted(t, {reply = answer, account} = {}) {
  const f = cluster(), client = {
    async dashboard() {
      s.reads++;
      return structuredClone(await (typeof s.reply === "function" ? s.reply() : s.reply));
    },
    async downloadClient({version}) { s.reply = status({downloads: fetching({version})}); },
    checkAccount: () => s.checking,
  };
  const s = {...f, client, reads: 0, reply, checking: {ok: true}, account, choices: []};
  const {changed, stop} = attachStatus(f.controller, failureLog(recorder().logger), () => ({client}), () => s.account,
    {choices: () => s.choices, target: async () => ({version: "2.1.25"})});
  return Object.assign(s, {changed, stop});
}
// A busy computer can take much longer than usual.
const until = (t, check) => t.waitFor(check, {timeout: 10_000});
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const settle = async () => { for (let i = 0; i < 5; i++) await turn(); };

test("a page gets the whole status once and then only the parts that changed", async t => {
  const s = scripted(t), page = watch(s.open());
  await settle();
  assert.deepEqual(page.events.splice(0), [["choices", "clients", "downloads", "exports", "library", "missingClients", "selected"]]);
  assert.deepEqual([page.value("library"), page.value("clients")], [{ok: true}, answer.clients]);
  s.choices = [{instanceId: 7, packId: 3, version: "2.1.25"}];
  s.changed();
  await settle();
  assert.deepEqual([page.events.splice(0), page.value("choices")], [[["choices"]], s.choices]);
  s.changed();
  await settle();
  assert.deepEqual(page.events, [], "Nothing changed, so nothing is sent");
  // A failure says why and leaves the last answer in place.
  s.reply = () => Promise.reject(Object.assign(new Error("private"), {status: 500}));
  s.changed();
  await settle();
  assert.deepEqual(page.events, [["library"]]);
  assert.deepEqual([page.value("library").ok, page.value("clients")], [false, answer.clients]);
});

test("two changes during one read give one event, and the last state wins", async t => {
  const s = scripted(t), held = [], page = watch(s.open());
  await settle();
  page.events.length = 0;
  const states = ["resolving", "failed", "incomplete"], library = {state: undefined};
  // Each read sees the state from when it started, however late its answer arrives.
  s.reply = () => {
    const seen = status({selected: pack({packId: 12, state: library.state})});
    return new Promise(resolve => held.push(() => resolve({...seen, missingClients: [{...statusFixtures.waiting.missingClients[0], reason: library.state}]})));
  };
  const before = s.reads;
  for (const state of states) {
    library.state = state;
    s.changed();
    await settle();
  }
  assert.equal(held.length, 1);
  held.shift()();
  await settle();
  assert.deepEqual(page.events, [], "The first answer is older than the last change");
  held.shift()();
  await settle();
  assert.deepEqual([s.reads - before, held.length, page.events.length], [2, 0, 1]);
  assert.equal(page.value("missingClients")[0].reason, "incomplete");
});

test("a page that opens during a read hears at once what is known, and then the newer state", async t => {
  const s = scripted(t), first = watch(s.open());
  await settle();
  const held = Promise.withResolvers();
  s.reply = () => held.promise;
  s.changed();
  const late = watch(s.open());
  await settle();
  assert.deepEqual(late.all(), first.all());
  assert.ok(late.value("selected") === null && late.rows.synced);
  held.resolve(status({missingClients: statusFixtures.waiting.missingClients}));
  await settle();
  assert.deepEqual(late.value("missingClients"), statusFixtures.waiting.missingClients);
  assert.deepEqual(late.all(), first.all());
});

test("a change made while a page subscribes reaches it, and so does a second one in the same millisecond", async t => {
  // Even two changes in the same millisecond are both seen.
  t.mock.timers.enable({apis: ["Date"], now: 1_000_000});
  const {open, controller} = cluster(), events = announcer(controller, LibraryStatusEvent, () => {});
  events.set({choices: [], exports: []});
  const page = watch(open()), choices = [{instanceId: 7, packId: 3, version: "2.1.25"}];
  events.set({choices});
  await settle();
  assert.deepEqual(page.all(), {choices, exports: []});
  events.set({choices: []});
  await settle();
  assert.deepEqual(page.all(), {choices: [], exports: []});
});

test("a download and an account test are told when they start and end", async t => {
  const held = Promise.withResolvers(), s = scripted(t, {reply: status({downloads: {blocked: null, current: null}}), account: {username: "engineer", token: "private-token"}});
  s.checking = held.promise;
  const tab = s.open(), page = watch(tab), account = () => {
    const {accountChecking, accountTestedAt, accountError} = page.value("downloads");
    return [accountChecking, !!accountTestedAt, accountError];
  };
  await settle();
  assert.deepEqual(account(), [true, false, null]);
  held.resolve({ok: false, reason: "Invalid username or token.", refused: true});
  await settle();
  assert.deepEqual(account(), [false, true, "Invalid username or token."]);
  s.checking = {ok: true};
  assert.deepEqual(await tab.control.send(new AccountCheckRequest({})), {});
  await settle();
  assert.deepEqual(account(), [false, true, null]);
  assert.deepEqual(await tab.control.send(new ClientDownloadRequest({version: "2.0.76"})), {});
  await settle();
  assert.equal(page.value("downloads").current.version, "2.0.76");
});

// Time passes in small steps, so every timer that is set meanwhile runs as well. Says how often the library was asked.
async function pass(t, s, ms) {
  const before = s.reads;
  for (let i = 0; i < ms; i += 1_000) {
    t.mock.timers.tick(1_000);
    await settle();
  }
  return s.reads - before;
}

test("the library is asked once for all pages after a change, and never by a timer or while nobody watches", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1_000_000});
  const s = scripted(t);
  s.changed();
  assert.equal(await pass(t, s, 60_000), 0);
  const tabs = [s.open(), s.open(), s.open()], pages = tabs.map(tab => watch(tab));
  await settle();
  // Neither work in progress nor time is a reason to ask.
  s.reply = status({downloads: fetching({received: 5})});
  s.changed();
  assert.equal(await pass(t, s, 600_000), 1);
  assert.deepEqual(pages.map(page => page.value("downloads").current.received), [5, 5, 5]);
  // One is left for another page of Clusterio, one tab is closed, and the last one still counts.
  pages[0].leave();
  tabs[1].close();
  s.changed();
  assert.equal(await pass(t, s, 1_000), 1);
  tabs[2].close();
  s.changed();
  assert.equal(await pass(t, s, 600_000), 0);
  // What was known then is out of date by now.
  s.reply = () => new Promise(() => {});
  const next = watch(s.open());
  await settle();
  assert.deepEqual([next.rows.synced, next.all()], [true, {}]);
});

test("a read that failed is tried again until it works, and not after that", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1_000_000});
  const s = scripted(t, {reply: () => Promise.reject(Object.assign(new Error("private"), {status: 500}))}), page = watch(s.open());
  await settle();
  assert.equal(await pass(t, s, 20_000), 4);
  assert.equal(page.value("library").ok, false);
  s.reply = answer;
  assert.equal(await pass(t, s, 60_000), 1);
  assert.deepEqual([page.value("library"), page.value("clients")], [{ok: true}, answer.clients]);
});

test("an account test without an answer is repeated after a while, and a refused account isn't", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1_000_000});
  const s = scripted(t, {reply: status({downloads: {blocked: null, current: null}}), account: {username: "engineer", token: "private-token"}});
  const check = t.mock.method(s.client, "checkAccount"), tests = () => check.mock.callCount();
  s.checking = {ok: false, reason: "Factorio.com is limiting requests.", refused: false};
  const tab = s.open(), page = watch(tab);
  await settle();
  assert.deepEqual([tests(), await pass(t, s, 240_000), tests()], [1, 0, 1]);
  await pass(t, s, 60_000);
  assert.equal(tests(), 2);
  s.checking = {ok: false, reason: "Invalid username or token.", refused: true};
  await pass(t, s, 300_000);
  assert.deepEqual([tests(), page.value("downloads").accountError], [3, "Invalid username or token."]);
  await pass(t, s, 900_000);
  assert.equal(tests(), 3);
});

test("a controller that stops says nothing more, and its timers are gone", async t => {
  t.mock.timers.enable({apis: ["setTimeout", "Date"], now: 1_000_000});
  const s = scripted(t), page = watch(s.open()), held = Promise.withResolvers();
  await settle();
  // One attempt is planned when it stops, and one read is still running.
  s.reply = () => Promise.reject(Object.assign(new Error("private"), {status: 500}));
  s.changed();
  await settle();
  page.events.length = 0;
  s.reply = () => held.promise;
  s.changed();
  await settle();
  s.stop();
  held.resolve(status());
  await settle();
  s.changed();
  assert.equal(await pass(t, s, 60_000), 0);
  const other = scripted(t, {reply: () => Promise.reject(Object.assign(new Error("private"), {status: 500}))});
  watch(other.open());
  await settle();
  other.stop();
  assert.deepEqual([await pass(t, other, 60_000), page.events], [0, []]);
});

test("a page that lost its connection catches up, and a resumed one asks only for what it missed", async t => {
  const s = scripted(t), tab = s.open(), page = watch(tab);
  await settle();
  const {connector} = tab.control;
  connector.emit("close");
  s.controller.subscriptions.unsubscribeLink(tab.link);
  assert.equal(page.rows.synced, false);
  s.choices = [{instanceId: 7, packId: 3, version: "2.1.25"}];
  s.changed();
  await settle();
  assert.deepEqual(page.value("choices"), []);
  connector.emit("connect");
  await settle();
  assert.deepEqual([page.rows.synced, page.value("choices")], [true, s.choices]);
  // Somebody who comes back to the page has everything but the last change.
  page.leave();
  await wait(5);
  await settle();
  const other = watch(s.open());
  s.choices = [];
  s.changed();
  await settle();
  page.events.length = 0;
  page.rows.subscribe(event => event && page.events.push(event.updates.map(({id}) => id)));
  await settle();
  assert.deepEqual([page.events[0], page.all()], [["choices"], other.all()]);
});

test("a new account is tested as a whole, also when only its name changes", async t => {
  const f = await artworkFixture(t, {fields: {"controller.factorio_username": "old", "controller.factorio_token": "old-token"}, ...still});
  const checks = [], {fetch} = globalThis;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/account")) {
      const {username, token} = JSON.parse(options.body);
      checks.push(username + " " + token);
      return Response.json({ok: true});
    }
    const reply = await fetch(url, options);
    return url.endsWith("/dashboard") ? Response.json({...await reply.json(), downloads: {blocked: null, account: false, current: null}}) : reply;
  });
  f.controller.factorioVersions = {get: async () => [{version: "2.1.25", stable: true}]};
  const page = watch(f), set = async (field, value) => {
    f.fields[field] = value;
    await f.hooks.controllerConfigFieldChanged.invoke(field);
    await wait(100);
  };
  await until(t, () => assert.ok(page.value("downloads")?.accountTestedAt));
  await set("controller.factorio_username", "new");
  // Something else happens between the two.
  await set("asset_library.instance_artwork", {});
  await set("controller.factorio_token", "new-token");
  await until(t, () => assert.deepEqual([page.value("downloads").username, !!page.value("downloads").accountTestedAt], ["new", true]));
  assert.deepEqual(checks, ["old old-token", "new new-token"]);
  await set("controller.factorio_username", "corrected");
  await until(t, () => assert.deepEqual([page.value("downloads").username, !!page.value("downloads").accountTestedAt], ["corrected", true]));
  assert.deepEqual(checks.slice(2), ["corrected new-token"]);
});

const items = {item: {item: ["iron-plate"]}, fluid: {fluid: ["water"]}, recipe: {recipe: ["iron-plate"]}};

test("somebody who may only browse hears about items and files, and nothing is refused", async t => {
  const f = await packFixture(t, {items, ...still});
  await f.available();
  const tab = f.open({permissions: ["asset_library.browse"]});
  const page = watch(tab, ArtworkChangedEvent), hidden = watch(tab, LibraryStatusEvent);
  await until(t, () => assert.ok(page.stamp("items") && page.stamp("files")));
  tab.control.connector.emit("connect");
  await settle();
  await until(t, () => assert.ok(page.stamp("items") && page.stamp("files")));
  let stamp = page.stamp("items");
  await f.change(1);
  await until(t, () => assert.ok(page.stamp("items") > stamp));
  await f.available();
  stamp = page.stamp("files");
  const bytes = await archive(3, {"graphics/new.png": "bad"}, {...mod, version: "3.0.0"}, mod.name + "_3.0.0");
  await f.service.importMod({...mod, version: "3.0.0", sha1: hash("sha1", bytes)}, [bytes]);
  await until(t, () => assert.ok(page.stamp("files") > stamp));
  assert.deepEqual([hidden.events, hidden.all(), f.denied], [[], {}, []]);
  // Only the fact that something changed is sent.
  assert.deepEqual(Object.keys(page.rows.values.get("items")).sort(), ["id", "isDeleted", "updatedAtMs"]);
  assert.ok(f.log.every(([, text]) => !text.includes("denied")));
});

test("an instance's choice, an export and a change of its pack are announced without the library", async t => {
  const f = await packFixture(t, {items, ...still}), pair = {packId: 2, version: "2.1.25"};
  await f.available();
  const page = watch(f);
  await until(t, () => assert.ok(page.value("choices")));
  f.fields["asset_library.instance_artwork"] = {7: pair};
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.instance_artwork");
  await until(t, () => assert.deepEqual(page.value("choices"), [{instanceId: 7, ...pair}]));
  const state = () => page.value("exports").find(({packId}) => packId === 2)?.state;
  assert.deepEqual(await f.control.send(new ExportRequest(pair)), {});
  await until(t, () => assert.equal(state(), "ready"));
  f.packs.get(2).settings.startup.set("option", {value: 1});
  await f.hooks.modPacksUpdated.invoke([f.packs.get(2)]);
  await until(t, () => assert.equal(state(), "changed"));
});

test("the items are announced for each publication and problem, and not for a repeated synchronization", async t => {
  const f = await packFixture(t, {items});
  await f.available();
  const page = watch(f, ArtworkChangedEvent);
  await until(t, () => assert.ok(page.stamp("files")));
  const next = async act => {
    const stamp = page.stamp("items");
    await act();
    await until(t, () => assert.ok(page.stamp("items") > stamp));
  };
  await wait(200);
  await next(() => f.choose(null));
  await next(() => f.choose(1));
  await f.available();
  await until(t, () => assert.equal(f.provider.status(1).state, "resolved"));
  await settle();
  const stamp = page.stamp("items");
  await f.control.send(new LibraryCommand("rebuild", 1));
  await until(t, () => assert.equal(f.provider.status(1).state, "resolved"));
  await wait(200);
  assert.equal(page.stamp("items"), stamp);
});

test("lists that failed or were too many are announced again, once for each answer of the library", async t => {
  const f = await packFixture(t, {items, ...still});
  await f.available();
  const page = watch(f, ArtworkChangedEvent);
  await until(t, () => assert.ok(page.stamp("files")));
  // The controller looks again, and finds the same as before.
  async function look() {
    await wait(200);
    page.events.length = 0;
    await f.hooks.modPacksUpdated.invoke([]);
    await wait(200);
    return page.events.splice(0);
  }
  assert.deepEqual(await look(), []);
  const ask = data => f.control.send(new ArtworkRequest(data)), list = {action: "items", search: "", offset: 0, limit: 10};
  const {fetch} = globalThis;
  for (const [data, address] of [[{action: "sources"}, "/sources"], [list, "/revisions/"]]) {
    // Only the request of the page fails, so nothing else tells the controller about it.
    const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => url.includes(address)
      ? Response.json({error: "Not now"}, {status: 503}) : fetch(url, options));
    for (let i = 0; i < 3; i++) assert.ok((await ask(data)).error);
    mock.restore();
    assert.deepEqual([await look(), await look()], [[["files", "items"]], []], data.action);
    assert.equal((await ask(data)).error, undefined);
  }
  // More at once than one page may have.
  const replies = await Promise.all(Array.from({length: 9}, () => ask(list)));
  assert.equal(replies.filter(({error}) => /busy/.test(error)).length, 5);
  assert.deepEqual([await look(), await look()], [[["files", "items"]], []]);
});

test("a page is told to ask again for a list that failed, and nobody is asked again after that", async t => {
  const f = await packFixture(t, {items, ...still, timers: {...still.timers, listRetryMs: 100}});
  await f.available();
  const page = watch(f, ArtworkChangedEvent);
  await until(t, () => assert.ok(page.stamp("files")));
  await wait(200);
  page.events.length = 0;
  const ask = () => f.control.send(new ArtworkRequest({action: "items", search: "", offset: 0, limit: 10})), {fetch} = globalThis;
  const {mock} = t.mock.method(globalThis, "fetch", async (url, options) => url.includes("/revisions/") || url.endsWith("/sources")
    ? Response.json({error: "Not now"}, {status: 503}) : fetch(url, options));
  assert.ok((await ask()).error);
  // The library still can't answer, so the page would only fail again.
  await wait(400);
  assert.ok(page.events.every(([part, ...others]) => part === "files" && !others.length));
  mock.restore();
  await until(t, () => assert.deepEqual(page.events.at(-1), ["files", "items"]));
  page.events.length = 0;
  const asked = requests(t);
  await wait(400);
  assert.deepEqual([asked, page.events], [[], []]);
});

test("a mod file that stays missing is announced once, and its arrival at once", {timeout: 60_000}, async t => {
  let held = Promise.resolve();
  const release = Promise.withResolvers();
  t.after(() => release.resolve());
  const f = await packFixture(t, {items, ...still, hold: () => held}), missing = "The mod file lost 1.0.0 is missing.";
  await f.available();
  // Clusterio's administrators have the status and the lists without any permission of this plugin.
  const tab = f.open({permissions: ["core.admin"]}), page = watch(tab), lists = watch(tab, ArtworkChangedEvent), shown = [];
  const list = async () => shown.push((await tab.control.send(new ArtworkRequest({action: "items", search: "", offset: 0, limit: 10}))).error);
  await until(t, () => assert.ok(page.value("library") && lists.stamp("files")));
  lists.rows.subscribe(event => event && list());
  await settle();
  const info = {name: "lost", version: "1.0.0"}, bytes = await archive(5, {}, info, "lost_1.0.0");
  const pin = {...info, sha1: hash("sha1", bytes)};
  f.pack.mods.set("lost", {...pin, enabled: true});
  await f.hooks.modPacksUpdated.invoke([f.pack]);
  await until(t, () => assert.deepEqual([page.value("selected").state, page.value("selected").reason], ["failed", missing]));
  await until(t, () => assert.equal(shown.at(-1), missing));
  await wait(200);
  page.events.length = lists.events.length = 0;
  for (let i = 0; i < 3; i++) {
    await f.control.send(new LibraryCommand("rebuild", 1));
    await until(t, () => assert.equal(f.provider.status(1).state, "waiting"));
    await wait(100);
  }
  assert.deepEqual([page.events, lists.events, f.denied], [[], [], []]);
  // Factorio can take minutes from here, and the page mustn't ask for a file that has arrived.
  held = release.promise;
  await writeFile(join(f.controller.modStore.modsDirectory, "lost_1.0.0.zip"), bytes);
  f.controller.modStore.files.set("lost_1.0.0.zip", pin);
  await f.hooks.modsUpdated.invoke([]);
  await until(t, () => assert.match(shown.at(-1), /still being prepared/));
  release.resolve();
  await until(t, () => assert.equal(shown.at(-1), undefined));
});

test("an export is announced when it starts, ends and fails, and when another mod file changes its pack", {timeout: 60_000}, async t => {
  let held = Promise.resolve();
  const release = Promise.withResolvers();
  // The service waits for Factorio before it closes, also after a failed check.
  t.after(() => release.resolve());
  const f = await packFixture(t, {items, ...still, hold: () => held}), page = watch(f), pack = f.packs.get(2);
  await f.available();
  const row = () => page.value("exports")?.find(({packId}) => packId === 2);
  const start = async () => assert.deepEqual(await f.control.send(new ExportRequest({packId: 2, version: "2.1.25"})), {});
  // Only the second pack has the paint, and takes it as the controller has it.
  f.pack.mods.delete("paint");
  await f.hooks.modPacksUpdated.invoke([f.pack]);
  await until(t, () => assert.equal(f.provider.status(1).state, "resolved"));
  delete pack.mods.get("paint").sha1;
  pack.settings.startup.set("option", {value: 1});
  held = release.promise;
  await start();
  await until(t, () => assert.equal(row()?.state, "working"));
  release.resolve();
  await until(t, () => assert.equal(row().state, "ready"));
  f.controller.modStore.files.set("paint_1.0.0.zip", {...f.controller.modStore.files.get("paint_1.0.0.zip"), sha1: "2".repeat(40)});
  await f.hooks.modsUpdated.invoke([]);
  await until(t, () => assert.equal(row().state, "changed"));
  pack.mods.set("lost", {name: "lost", version: "1.0.0", sha1: "1".repeat(40), enabled: true});
  await start();
  await until(t, () => assert.deepEqual([row().state, /lost 1\.0\.0/.test(row().reason)], ["failed", true]));
});

test("a tab that lost the permission no longer counts, and a stopped controller asks and says nothing", async t => {
  const f = await packFixture(t, {items, ...still});
  await f.available();
  const asked = requests(t), tab = f.open(), page = watch(tab), lists = watch(tab, ArtworkChangedEvent);
  await until(t, () => assert.ok(page.value("library") && lists.stamp("files")));
  tab.allow(["asset_library.browse"]);
  await wait(200);
  asked.length = 0;
  await importExtra(f, "1.0.0");
  await until(t, () => assert.ok(asked.includes("GET sources")));
  await f.hooks.modPacksUpdated.invoke([]);
  await wait(200);
  assert.ok(!asked.includes("GET dashboard"), "Nobody may see the status now");
  const other = watch(f);
  await until(t, () => assert.ok(other.value("library")));
  await f.hooks.shutdown.invoke();
  other.events.length = lists.events.length = asked.length = 0;
  await importExtra(f, "2.0.0");
  await f.service.declare("atlas", {required: [plate]});
  await wait(300);
  assert.deepEqual([other.events, lists.events, asked], [[], [], []]);
});

const plate = {kind: "icon", category: "item", name: "iron-plate"};
const name = "clusterio.default";

// What the controller asks the library for, without the open connection for its announcements.
function requests(t) {
  const asked = [], {fetch} = globalThis;
  t.mock.method(globalThis, "fetch", (url, options) => {
    asked.push(options.method + " " + new URL(url).pathname.split("/").at(-1));
    return fetch(url, options);
  });
  return asked;
}

async function importExtra({service}, version) {
  const info = {name: "extra", version}, bytes = await archive(6, {}, info, "extra_" + version);
  await service.importMod({...info, sha1: hash("sha1", bytes)}, [bytes]);
}

test("a download reaches every page piece by piece while no timer asks", {timeout: 60_000}, async t => {
  const site = await factorioSite(t, 10_000);
  const f = await artworkFixture(t, {timers: still.timers, library: {...still.library, clientDownloads: true, factorioUrl: site.url},
    fields: {"controller.factorio_username": "engineer", "controller.factorio_token": "private-token"}});
  const pages = [watch(f), watch(f.open())], everywhere = check => until(t, () => pages.forEach(page => check(page.value("downloads")?.current)));
  await until(t, () => assert.ok(pages.every(page => page.value("downloads"))));
  assert.deepEqual(await f.control.send(new ClientDownloadRequest({version: "2.1.26"})), {});
  // The library counts what it got and says so at most once a second.
  for (const least of [1, 1_000]) {
    await everywhere(current => {
      site.send(50);
      assert.deepEqual([current?.phase, current?.total, current?.received >= least], ["downloading", 10_000, true]);
    });
  }
  site.send(10_000);
  await everywhere(current => assert.deepEqual([current.phase, /checksum/.test(current.reason)], ["failed", true]));
});

test("what the library announces changes the default pack, the exports and the files at once", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still, register: undefined}), page = watch(f), lists = watch(f, ArtworkChangedEvent);
  // The pack waits for its Factorio version. Nobody tells the controller but the library.
  await until(t, () => assert.deepEqual([f.provider.status(1).state, page.value("missingClients")?.length], ["acquiring", 1]));
  await f.service.importInstallation(f.registration);
  await f.available();
  await until(t, () => assert.deepEqual([page.value("missingClients"), page.value("selected").state], [[], "resolved"]));
  // An application says what it needs, and then something that the pack doesn't have.
  await f.service.declare("atlas", {required: [plate]});
  await until(t, () => assert.deepEqual([f.provider.status(1).state, page.value("selected").state], ["ready", "ready"]));
  await f.service.declare("atlas", {required: [{...plate, name: "nothing"}]});
  await until(t, () => assert.deepEqual([f.provider.status(1).state, page.value("selected").state], ["incomplete", "incomplete"]));
  const stamp = lists.stamp("files");
  await importExtra(f, "1.0.0");
  await until(t, () => assert.ok(lists.stamp("files") > stamp));
  // Another program exports this pack for the same controller.
  const {spec} = await specOf(f, 2);
  await f.service.select(exportName(name, {version: "2.1.25", packId: 2}), spec, {packId: 2});
  await until(t, () => assert.equal(page.value("exports").find(({packId}) => packId === 2)?.state, "ready"));
});

async function specOf({controller, packs}, id) {
  const {game, settings, mods} = describePack(packs.get(id), {gameVersion: undefined, modStore: controller.modStore});
  return {spec: {game, settings, mods}};
}

test("a pack that always fails runs Factorio once for each attempt, and then everything is quiet", {timeout: 60_000}, async t => {
  let runs = 0;
  const hold = () => { runs++; throw new Error("Factorio stopped."); };
  const f = await packFixture(t, {items, hold, ...still}), page = watch(f), failed = () => until(t, () => assert.equal(f.provider.status(1).state, "failed"));
  await failed();
  const asked = requests(t);
  for (const expected of [1, 2]) {
    await wait(700);
    assert.equal(runs, expected);
    page.events.length = asked.length = 0;
    await wait(500);
    assert.deepEqual([asked, page.events], [[], []]);
    if (expected === 1) await f.control.send(new LibraryCommand("rebuild", 1));
  }
  // A status that can't be read is no reason to run it again either.
  const {fetch} = globalThis, {mock} = t.mock.method(globalThis, "fetch", async (url, options) =>
    url.endsWith("/status") ? Response.json({error: "Not now"}, {status: 503}) : fetch(url, options));
  await f.service.declare("atlas", {required: [plate]});
  await wait(500);
  assert.ok(mock.callCount());
  assert.equal(runs, 2);
  mock.restore();
  // With a wait between the attempts, nothing comes on top of them.
  runs = 0;
  const started = Date.now(), other = await packFixture(t, {items, hold, ...still, timers: {...still.timers, retryMs: 400}});
  await until(t, () => assert.ok(runs >= 4));
  assert.ok(Date.now() - started >= 3 * 400, runs + " runs");
  await other.hooks.shutdown.invoke();
});

test("a finished pack is left alone, and one that waits for a file here is tried again", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still, timers: {...still.timers, retryMs: 50}});
  await f.available();
  await wait(300);
  const asked = requests(t);
  await wait(500);
  assert.deepEqual(asked, []);
  // Nothing says that a file was put into the folder.
  const file = join(f.controller.modStore.modsDirectory, "lost_1.0.0.zip"), info = {name: "lost", version: "1.0.0"};
  const bytes = await archive(5, {}, info, "lost_1.0.0"), pin = {...info, sha1: hash("sha1", bytes)};
  f.controller.modStore.files.set("lost_1.0.0.zip", pin);
  f.pack.mods.set("lost", {...pin, enabled: true});
  await f.hooks.modPacksUpdated.invoke([f.pack]);
  await until(t, () => assert.equal(f.provider.status(1).detail, "The mod file lost 1.0.0 is missing."));
  await writeFile(file, bytes);
  await f.available();
});

test("a lost connection isn't a broken export, and nothing that happened meanwhile is missed", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still}), page = watch(f), lists = watch(f, ArtworkChangedEvent);
  await f.available();
  await until(t, () => assert.ok(page.value("selected")?.state === "resolved" && lists.stamp("files")));
  const publication = f.provider.catalog(1), before = f.log.length, stamp = lists.stamp("files");
  await f.http.close();
  await until(t, () => assert.deepEqual([page.value("library").ok, f.provider.status(1).state], [false, "waiting"]));
  assert.equal(f.provider.status(1).detail, "The controller could not reach the Asset Library.");
  assert.equal(f.provider.catalog(1), publication);
  assert.equal(page.value("selected").state, "resolved", "The page keeps what it knows");
  await f.service.declare("atlas", {required: [plate]});
  await importExtra(f, "1.0.0");
  await f.restart();
  await until(t, () => assert.deepEqual([page.value("library").ok, page.value("selected").state, f.provider.status(1).state], [true, "ready", "ready"]));
  await until(t, () => assert.ok(lists.stamp("files") > stamp));
  assert.equal(f.provider.catalog(1), publication);
  // One line says that it is gone, whoever noticed it, and one that it is back.
  const lines = f.log.slice(before).map(([level, text]) => [level, text.replace(/ failed\..*/, " failed")]);
  assert.deepEqual([lines.length, lines[0][0], lines[1]], [2, "warn", ["info", "The Asset Library can be reached again."]], JSON.stringify(lines));
});

test("a token that is refused withdraws the artwork, and it returns by itself", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still}), {fetch} = globalThis;
  await f.available();
  await wait(200);
  const {mock} = t.mock.method(globalThis, "fetch", async () => Response.json({error: "No"}, {status: 401}));
  // The read that follows this is the first one to be refused.
  await f.service.declare("atlas", {required: [plate]});
  await until(t, () => assert.deepEqual([f.provider.catalog(1), f.provider.status(1).detail],
    [undefined, "The Asset Library doesn't accept the controller's token."]));
  mock.restore();
  assert.equal(globalThis.fetch, fetch);
  await f.service.declare("atlas", {required: [{...plate, name: "nothing"}]});
  await f.available();
  assert.equal(f.provider.status(1).state, "incomplete");
});

test("a change during a synchronization is looked at afterwards", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still}), {fetch} = globalThis;
  await f.available();
  await wait(200);
  let late = true;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const reply = await fetch(url, options);
    if (url.endsWith("/retry") && late) {
      late = false;
      // The answer is on its way when an application changes what it needs.
      await f.service.declare("atlas", {required: [plate]});
      await wait(300);
    }
    return reply;
  });
  await f.control.send(new LibraryCommand("rebuild", 1));
  await until(t, () => assert.deepEqual([late, f.provider.status(1).state], [false, "ready"]));
});

test("another controller with the same selection takes turns with this one and doesn't fight it", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still, timers: {...still.timers, retryMs: 1_500}}), {spec} = await specOf(f, 1);
  await f.available();
  const other = await f.service.select(name, {...spec, settings: undefined}, {packId: 9});
  await until(t, () => assert.deepEqual([f.provider.catalog(1), f.provider.status(1).state], [undefined, "waiting"]));
  assert.equal(f.provider.status(1).detail, "The Asset Library has something else than this controller selected.");
  await wait(500);
  assert.equal(f.service.pointer(name).generation, other.generation, "It isn't taken back at once");
  // More changes of the other one don't put that off.
  let turns = 0;
  const busy = setInterval(() => void f.service.declare("atlas", turns++ % 2 ? null : {required: [plate]}), 200);
  t.after(() => clearInterval(busy));
  await f.available();
  clearInterval(busy);
  await wait(300);
  assert.notEqual(f.service.pointer(name).generation, other.generation);
  await f.service.remove(name);
  await until(t, () => assert.equal(f.provider.catalog(1), undefined));
  await f.available();
});

test("another build of the same Factorio version prepares the pack again", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still}), {fetch} = globalThis;
  await f.available();
  await wait(200);
  let selected = 0;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (options.method === "POST" && url.endsWith("/" + name)) selected++;
    const reply = await fetch(url, options);
    return options.method === "GET" && url.includes("/selections/") && !selected
      ? Response.json({...await reply.json(), outdated: true}) : reply;
  });
  // Its first message after a restart names every part.
  await f.http.close();
  await f.restart();
  await until(t, () => assert.equal(selected, 1));
  await f.available();
});

test("a library that can't announce anything is asked instead, and still runs Factorio only once", {timeout: 60_000}, async t => {
  let broken = false, runs = 0;
  const f = await packFixture(t, {items, ...still, timers: {...still.timers, pollMs: 100}, hold() {
    runs++;
    if (broken) throw new Error("Factorio stopped.");
  }});
  await f.available();
  // Like the service of version 0.9.0, this one doesn't know the address of the announcements.
  const old = createServer((request, response) => {
    if (request.url === "/v1/events") return response.writeHead(404, {"content-type": "application/json"}).end("{}");
    request.pipe(forward(f.http.url + request.url, {method: request.method, headers: request.headers}, answer => {
      response.writeHead(answer.statusCode, answer.headers);
      answer.pipe(response);
    }));
  }).listen(0, "127.0.0.1");
  t.after(() => { old.closeAllConnections(); old.close(); });
  await once(old, "listening");
  f.fields["asset_library.service_url"] = "http://127.0.0.1:" + old.address().port;
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  await f.available();
  const page = watch(f);
  await until(t, () => assert.equal(page.value("selected")?.state, "resolved"));
  await f.service.declare("atlas", {required: [plate]});
  await until(t, () => assert.deepEqual([page.value("selected").state, f.provider.status(1).state], ["ready", "ready"]));
  broken = true;
  runs = 0;
  await f.change(1);
  await until(t, () => assert.equal(f.provider.status(1).state, "failed"));
  await wait(600);
  assert.equal(runs, 1);
});

test("only the library and the selection that are used now are listened to", {timeout: 60_000}, async t => {
  const f = await packFixture(t, {items, ...still}), old = await packFixture(t, {items, ...still});
  await Promise.all([f.available(), old.available()]);
  const lists = watch(f, ArtworkChangedEvent);
  await until(t, () => assert.ok(lists.stamp("files")));
  const set = async (field, value) => {
    f.fields[field] = value;
    await f.hooks.controllerConfigFieldChanged.invoke(field);
    await f.available();
    await wait(300);
  };
  const {url} = f.http, asked = requests(t);
  const quiet = async (act, expected) => {
    lists.events.length = asked.length = 0;
    await act();
    if (expected) await until(t, () => assert.ok(lists.events.length));
    await wait(300);
    assert.equal(lists.events.length > 0, expected);
  };
  // Its own controller listens to the other library as well, but has no page that wants a list.
  await old.hooks.shutdown.invoke();
  await set("asset_library.service_url", old.http.url);
  await quiet(() => importExtra(f, "1.0.0"), false);
  await quiet(() => importExtra(old, "1.0.0"), true);
  await old.service.declare("atlas", {required: [plate]});
  await until(t, () => assert.equal(f.provider.status(1).state, "ready"));
  await set("asset_library.service_url", url);
  await quiet(() => importExtra(old, "2.0.0"), false);
  await quiet(() => importExtra(f, "2.0.0"), true);
  // This controller may not use another selection, but it doesn't follow the earlier one any more either.
  f.fields["asset_library.service_selection"] = "second";
  await f.hooks.controllerConfigFieldChanged.invoke("asset_library.service_selection");
  await until(t, () => assert.equal(f.provider.status(1).state, "failed"));
  await wait(300);
  asked.length = 0;
  await f.service.remove(name);
  await wait(300);
  assert.deepEqual(asked, []);
});
