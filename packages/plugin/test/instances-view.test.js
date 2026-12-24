import assert from "node:assert/strict";
import test from "node:test";
import {exportState, followers, instanceRows, otherExports, packOptions, packProblem, versionState, versions} from "../web/instances-view.js";
import {client, pack, status} from "./status-replies.mjs";

const now = new Date("2026-12-23T12:00:00Z");
const installed = client({version: "2.1.25"});
const list = rows => new Map(rows.map(row => [row.id, row]));
const downloads = change => ({blocked: null, account: true, current: null, ...change});

const releases = ["2.1.26", "2.1.25", "2.0.76", "1.1.110"].map(version => ({version, stable: version !== "2.1.26"}));

test("versions list what is installed and what can be downloaded, newest first", () => {
  const found = versions(status({clients: [installed, client({version: "2.0.76", edition: "headless"})]}),
    releases, ["2.1.9", undefined, "2.1"]);
  assert.deepEqual(found.map(({value, installed}) => value + (installed ? " installed" : "")),
    ["2.1.26", "2.1.25 installed", "2.1.9", "2.0.76"]);
});

test("the button beside a version is a check, progress, a download or a reason", () => {
  const state = (change, version = "2.1.26") => versionState(version, status({clients: [installed], downloads: downloads(), ...change}));
  assert.deepEqual(state({}, "2.1.25"), {state: "installed"});
  assert.deepEqual(state({}, null), {state: "none"});
  assert.deepEqual(state({}), {state: "missing", download: true, reason: undefined});
  const job = change => ({downloads: downloads({current: {version: "2.1.26", phase: "downloading", received: 1.25e9, total: 2.5e9, reason: null, ...change}})});
  assert.deepEqual(state(job()), {state: "busy", label: "Downloading · 1.25 GB of 2.50 GB", percent: 50});
  assert.deepEqual(state(job({total: null})), {state: "busy", label: "Downloading", percent: null});
  assert.deepEqual(state(job({phase: "unpacking"})), {state: "busy", label: "Unpacking", percent: null});
  assert.deepEqual(state(job({phase: "failed", reason: "Damaged."})), {state: "missing", download: true, reason: "Damaged."});
  assert.deepEqual([state(job(), "2.0.76").download, state(job(), "2.0.76").reason], [undefined, "Factorio 2.1.26 is downloading first."]);
  assert.equal(state({downloads: downloads({account: false})}).reason, "Add your Factorio account first.");
  assert.equal(state({downloads: downloads({blocked: "Switched off."})}).download, undefined);
  assert.equal(state({clients: [client({version: "2.1.26", verification: "rejected", reason: "No graphics."})]}).reason, "No graphics.");
  assert.equal(state({clients: [client({version: "2.1.26", verification: "checking"})]}).state, "busy");
  const unread = client({version: "2.1.26", verification: "checking", reason: "The Factorio files couldn't be read right now."});
  assert.deepEqual(state({clients: [unread]}), {state: "unread", reason: unread.reason});
  assert.equal(state({clients: [client({version: "2.1.26", verification: "missing", reason: "Client is not mounted."})]}).download, true);
});

test("an export needs the game files, and an older one stays viewable", () => {
  const pair = {packId: 12, version: "2.1.25"}, at = "2026-12-22T19:44:14.440Z";
  const state = (row, choice = pair) => exportState(choice, status({clients: [installed], exports: row ? [{...pair, exportedAt: null, reason: null, ...row}] : []}), now);
  const brief = value => [value.state, !!value.ready, value.viewable];
  assert.deepEqual(brief(state()), ["none", true, false]);
  assert.deepEqual(brief(state(undefined, {...pair, version: "2.1.26"})), ["none", false, false]);
  assert.deepEqual(brief(state(undefined, {version: "2.1.25"})), ["none", false, false]);
  assert.deepEqual(brief(state({state: "ready", exportedAt: at})), ["ready", true, true]);
  assert.match(state({state: "changed", exportedAt: at}).caption, /^Pack changed since /);
  assert.deepEqual(brief(state({state: "working", exportedAt: at})), ["working", false, true]);
  assert.deepEqual([...brief(state({state: "failed", reason: "Why."})), state({state: "failed", reason: "Why."}).caption], ["failed", true, false, "Why."]);
  assert.equal(state({state: "failed", exportedAt: at}).viewable, true, "The earlier artwork is still there");
  assert.equal(state({state: "waiting", reason: "A mod file is missing."}).caption, "A mod file is missing.");
  assert.equal(state({state: "waiting", reason: "Missing client."}, {...pair, version: "2.1.26"}).caption, "Not exported yet");
  // The library reads the files again only when an export needs them.
  const unread = status({clients: [client({verification: "checking", reason: "Not right now."})],
    exports: [{...pair, state: "waiting", exportedAt: null, reason: "Missing verified Factorio 2.1.25."}]});
  assert.deepEqual([exportState(pair, unread, now).ready, exportState(pair, unread, now).caption], [true, "Not exported yet"]);
  assert.equal(packProblem(status({selected: pack({state: "failed", runtimeVersion: null, reason: "Pack has no enabled base mod"})})), "Pack has no enabled base mod");
  assert.equal(packProblem(status({selected: pack()})), undefined);
  assert.equal(state({state: "ready", exportedAt: at}, {...pair, packId: 13}).state, "none", "Another pack's export is never shown");
});

test("every instance starts with its server's version and pack until somebody chooses another", () => {
  const value = status({clients: [installed], selected: pack({packId: 12, runtimeVersion: "2.1.25"}),
    choices: [{instanceId: 3, packId: 14, version: "2.0.76"}]});
  const instances = list([{id: 1, name: "Beta", factorioVersion: "2.1.25"}, {id: 2, name: "Alpha", factorioVersion: "2.1", modPackId: 13},
    {id: 3, name: "Gamma", factorioVersion: "2.1.25"}, {id: 4, name: "Delta", factorioVersion: "stable"}, {id: 7, name: "Echo", factorioVersion: "2.0.1"},
    {id: 5, name: "Gone", isDeleted: true}, {id: 6, name: "Template", isTemplate: true}]);
  const rows = instanceRows(value, instances, versions(value, releases));
  assert.deepEqual(rows.map(({name, version, packId, custom}) => [name, version, packId, !!custom]), [["Default", "2.1.25", 12, false],
    ["Alpha", "2.1.25", 13, false], ["Beta", "2.1.25", 12, false], ["Delta", "2.1.25", 12, false], ["Echo", "2.0.1", 12, false], ["Gamma", "2.0.76", 14, true]]);
  const made = [{packId: 12, version: "2.1.25", exportedAt: "x"}, {packId: 12, version: "2.0.76", exportedAt: "x"}, {packId: 9, version: "2.0.76", exportedAt: null}];
  assert.deepEqual(otherExports({...value, exports: made}, rows), [made[1]]);
  assert.deepEqual(followers(instances), ["Beta", "Delta", "Echo", "Gamma"]);
  // Nothing is installed yet, so the server's channel decides which release to offer.
  const fresh = status(), channel = factorioVersion => instanceRows(fresh, list([{id: 1, name: "A", factorioVersion}]), versions(fresh, releases))[1].version;
  assert.deepEqual(["stable", "latest", "2.1"].map(channel), ["2.1.25", "2.1.26", "2.1.26"]);
  const [empty] = instanceRows(status(), new Map(), []);
  assert.deepEqual([empty.version, empty.packId], [undefined, undefined]);
});

test("packs with the same name show the version that tells them apart", () => {
  const packs = list([{id: 1, name: "Space Age", factorioVersion: "2.0"}, {id: 2, name: "Space Age", factorioVersion: "2.1"},
    {id: 3, name: "Krastorio", factorioVersion: "2.0"}, {id: 4, name: "Krastorio", factorioVersion: "1.1", isDeleted: true}]);
  assert.deepEqual(packOptions(packs), [{value: 3, label: "Krastorio"}, {value: 2, label: "Space Age (2.1)"}, {value: 1, label: "Space Age (2.0)"}]);
});
