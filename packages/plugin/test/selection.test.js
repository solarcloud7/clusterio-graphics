import assert from "node:assert/strict";
import test from "node:test";
import {affectedServers, packOptions, serverRows, suggestVersion, versionChoice, versionOptions} from "../web/selection.js";
import {client} from "./status-replies.mjs";

const pack = (id, factorioVersion, change) => ({id, name: "Pack " + id, factorioVersion, isDeleted: false, ...change});
const map = rows => new Map(rows.map(row => [row.id, row]));
const server = (id, change) => ({id, name: "Server " + id, status: "running", factorioVersion: "2.1.25", isDeleted: false,
  isTemplate: false, modPackId: undefined, ...change});

test("only a pack without an exact release offers a choice, newest first", () => {
  const releases = ["2.1.9", "2.1.26", "2.1.25", "2.0.76", "2.10.1"];
  const options = versionOptions(pack(1, "2.1"), [client(), client({version: "2.1.8", verification: "rejected"})], releases);
  assert.deepEqual(options.map(({label}) => label), ["2.1.26", "2.1.25 · installed", "2.1.9"]);
  assert.deepEqual(versionOptions(pack(1, "2.1.7"), [client()], releases).map(({value}) => value), ["2.1.7"]);
  assert.deepEqual([versionChoice(pack(1, "2.1"), "2.1.25"), versionChoice(pack(1, "2.1.7"), "2.1.7")], ["2.1.25", undefined]);
  assert.deepEqual(versionOptions(undefined, [], releases), []);
  assert.equal(suggestVersion(options, "2.1.9"), "2.1.9");
  assert.equal(suggestVersion(options, "2.0.76"), "2.1.25");
  assert.equal(suggestVersion(versionOptions(pack(1, "2.1"), [], releases)), "2.1.26");
  assert.equal(suggestVersion([], "2.1.25"), undefined);
});

test("packs with the same name can be told apart and deleted ones are gone", () => {
  assert.deepEqual(packOptions(map([pack(1, "2.0", {name: "Same"}), pack(2, "2.1.25", {name: "Same"}), pack(3, "2.1", {isDeleted: true})])),
    [{value: 2, label: "Same · Factorio 2.1.25"}, {value: 1, label: "Same · Factorio 2.0"}]);
});

test("a new default reaches only servers without their own pack, and a different game version is named", () => {
  const servers = map([server(1), server(2, {modPackId: 7}), server(3, {status: "stopped", factorioVersion: "stable"}),
    server(4, {isTemplate: true}), server(5, {isDeleted: true}), server(6, {factorioVersion: "2.0"})]);
  assert.deepEqual(affectedServers(servers, pack(1, "2.1")).map(({id, mismatch}) => [id, mismatch]), [[1, undefined], [3, undefined], [6, "2.0"]]);
});

test("the server list shows running servers with the pack they start with", () => {
  const rows = serverRows(map([server(1), server(2, {modPackId: 7, factorioVersion: undefined}), server(3, {status: "stopped"}),
    server(4, {status: "unknown"})]), map([pack(5, "2.1")]), 5);
  assert.deepEqual([rows.others, rows.unknown], [1, 1]);
  assert.deepEqual(rows.running.map(({version, pack, isDefault, covered}) => [version, pack, isDefault, covered]),
    [["2.1.25", "Pack 5", true, true], ["unknown", "Unknown mod pack", false, false]]);
});
