import assert from "node:assert/strict";
import test from "node:test";
import {isActive, statusView} from "../web/status-view.js";
import {statusFixtures} from "./status-fixtures.mjs";
import {client, pack, status} from "./status-replies.mjs";

const now = new Date("2026-01-02T15:00:00Z");
const view = value => statusView(value, now);
const app = coverage => ({name: "Chat Relay",
  coverage: {state: "complete", checked: 214, requiredGaps: 0, optionalGaps: 0, ...coverage}});

test("a pack passes only when app artwork was checked and nothing required is missing", () => {
  const passed = view(status({selected: pack()})).pack;
  assert.deepEqual([passed.state, passed.label], ["passed", "Ready"]);
  for (const coverage of [{state: "untested", checked: 0}, {checked: 0}, {requiredGaps: 1}, {state: "checking"}]) {
    const {state} = view(status({selected: pack({coverage: {...pack().coverage, ...coverage}})})).pack;
    assert.notEqual(state, "passed", JSON.stringify(coverage));
  }
});

test("definitions without checked app artwork are untested, not ready", () => {
  const {state, label} = view(status({selected: pack({state: "resolved",
    coverage: {state: "untested", checked: 0, requiredGaps: 0, optionalGaps: 0}})})).pack;
  assert.deepEqual([state, label], ["untested", "Prepared · no app has checked its artwork yet"]);
});

test("every other pack state explains itself and never passes", () => {
  const cases = {
    checking: ["pending", "Checking"],
    waiting_for_client: ["untested", "Waiting for a Factorio client"],
    waiting_for_mods: ["untested", "Waiting for 2 mods"],
    resolving: ["pending", "Preparing the pack"],
    incomplete: ["failed", "Incomplete · 3 required images missing"],
    failed: ["failed", "Failed"],
    from_the_future: ["untested", "Unknown state: from_the_future"],
  };
  for (const [state, expected] of Object.entries(cases)) {
    const result = view(status({selected: pack({state, reason: "Because.",
      missingMods: [{name: "a", version: "1.0.0"}, {name: "b", version: "2.0.0"}],
      coverage: {state: "incomplete", checked: 9, requiredGaps: 3, optionalGaps: 0}})})).pack;
    assert.deepEqual([result.state, result.label], expected);
    // The missing client has its own row with this reason.
    assert.equal(result.lines.includes("Because."), state !== "waiting_for_client");
  }
  const waiting = view(status({selected: pack({state: "waiting_for_mods", missingMods: [{name: "a", version: "1.0.0"}]})})).pack;
  assert.ok(waiting.lines.includes("Missing: a 1.0.0"));
});

test("Factorio work is reported exactly and never invented", () => {
  const work = resolution => view(status({selected: pack({resolution})})).pack.work;
  const finishedAt = "2026-01-02T14:00:00.000Z";
  assert.match(work({finishedAt, outcome: "ran", runMs: 3500, reused: false}), /^Factorio ran for 3\.5 s\. Finished /);
  assert.match(work({finishedAt, outcome: "ran", runMs: null, reused: false}), /^Factorio ran\. Its run time wasn't reported\./);
  assert.match(work({finishedAt, outcome: "reused", runMs: null, reused: true}), /^Reused the saved result\. Factorio didn't run\./);
  assert.match(work({finishedAt, outcome: "reused", runMs: 3500, reused: true}), /reports disagree/);
  assert.match(work({finishedAt, outcome: "joined", runMs: null, reused: false}), /^Shared a Factorio run that was already in progress\./);
  assert.match(work({finishedAt, outcome: "failed", runMs: 900, reused: null}), /^The last attempt failed after Factorio ran for 900 ms\./);
  assert.match(work({finishedAt, outcome: "failed", runMs: null, reused: null}), /^The last attempt failed\. No Factorio run time was reported\./);
  assert.equal(work({finishedAt: null, outcome: null, runMs: null, reused: null}), "No finished attempt yet.");
});

test("an earlier result is never presented as the current one", () => {
  const {state, lines} = view(status({selected: pack({state: "failed", revision: null, previousRevision: "f".repeat(64)})})).pack;
  assert.equal(state, "failed");
  assert.ok(lines.some(line => /earlier result/.test(line)));
});

test("a client passes only when it is verified, full and its build is known", () => {
  const row = change => view(status({clients: [client(change)]})).clients[0];
  assert.deepEqual([row().state, row().label], ["passed", "Verified"]);
  assert.match(row().detail, /^full · linux x64 · build 88022$/);
  assert.equal(row().includes, "Quality, Elevated Rails, Recycler, Space Age");
  for (const change of [{build: "unknown"}, {edition: "unknown"}, {version: "unknown"}]) {
    assert.deepEqual([row(change).state, row(change).label], ["untested", "Files verified · details not confirmed"]);
  }
  assert.equal(row({edition: "headless"}).state, "failed");
  assert.equal(row({verification: "checking"}).state, "pending");
  for (const verification of ["missing", "rejected", "changed"]) assert.equal(row({verification}).state, "failed");
  assert.equal(row({verification: "surprise"}).state, "untested");
});

test("clients name the pack that uses them, and missing ones stay visible", () => {
  const missing = {version: "2.1.26", build: "unknown", manifest: null, selections: [pack().selection], reason: "Not in the client folder."};
  const {clients} = view(status({clients: [client()], missingClients: [missing], selected: pack()}));
  assert.equal(clients[0].usedBy, "My Pack");
  assert.deepEqual([clients[1].state, clients[1].version, clients[1].label, clients[1].usedBy, clients[1].missing],
    ["failed", "2.1.26", "Missing", "My Pack", true]);
  assert.deepEqual(view(status({clients: [client()], selected: null})).pack, null);
  assert.equal(view(status({clients: [client()], selected: null})).clients.length, 1);
});

test("a downloaded client is listed once while its installed files are checked", () => {
  const {downloads, missingClients} = statusFixtures.downloading, [{version}] = missingClients;
  const rows = phase => view(status({missingClients, downloads: {...downloads, current: {...downloads.current, phase}},
    clients: [client({id: "new", version, verification: "checking"}), client({id: "other", version: "2.0.76"})]})).clients;
  assert.deepEqual(rows("verifying").map(row => [row.version, row.label]),
    [["2.0.76", "Verified"], [version, "Checking the installed files"]]);
  assert.equal(rows("failed").length, 3);
});

test("apps show what was checked and separate required from optional gaps", () => {
  const row = coverage => view(status({selected: pack({applications: [app(coverage)]})})).apps[0];
  assert.deepEqual(row(), {name: "Chat Relay", state: "passed", label: "214 images checked, none missing"});
  assert.deepEqual([row({optionalGaps: 2}).state, row({optionalGaps: 2}).label],
    ["passed", "214 images checked, 2 optional missing"]);
  assert.deepEqual([row({state: "incomplete", requiredGaps: 1}).state, row({state: "incomplete", requiredGaps: 1}).label],
    ["failed", "214 images checked, 1 required missing"]);
  assert.equal(row({checked: 0}).state, "untested");
  assert.deepEqual([row({state: "untested", checked: 0}).state, row({state: "untested", checked: 0}).label], ["untested", "Not checked"]);
  assert.equal(row({state: "checking"}).state, "pending");
  const {applications, ...older} = pack();
  assert.equal(view(status({selected: older})).apps, undefined);
  assert.deepEqual(view(status({selected: pack({applications: []})})).apps, []);
});

test("every agreed example shows exactly what it proves", () => {
  const states = rows => rows?.map(({state}) => state);
  const shown = Object.fromEntries(Object.entries(statusFixtures).map(([name, value]) => {
    const {problem, pack, clients, apps} = view(value);
    return [name, problem ? problem.state : [pack?.state, states(clients), states(apps)]];
  }));
  assert.deepEqual(shown, {
    empty: [undefined, [], undefined],
    checking: ["pending", ["pending"], []],
    verified: [undefined, ["untested"], undefined],
    headless: [undefined, ["failed"], undefined],
    waiting: ["untested", ["failed"], []],
    downloading: ["untested", ["pending"], []],
    mods: ["untested", ["passed"], []],
    resolving: ["pending", ["passed"], []],
    resolved: ["untested", ["passed"], []],
    ready: ["passed", ["passed"], ["passed"]],
    incomplete: ["failed", ["passed"], ["passed", "failed"]],
    failed: ["failed", ["passed"], []],
    reused: ["passed", ["passed"], ["passed"]],
    joined: ["passed", ["passed"], ["passed"]],
    unreachable: "failed",
  });
});

test("the version line says who chose the release", () => {
  const versions = (declaredTarget, runtimeVersion) => view(status({selected: pack({declaredTarget, runtimeVersion})})).pack.versions;
  assert.equal(versions("2.1.25", "2.1.25"), "Factorio 2.1.25, set by the pack");
  assert.equal(versions("2.1", "2.1.25"), "Factorio 2.1.25, chosen for this 2.1 pack");
  assert.equal(versions("2.1", null), "Made for Factorio 2.1");
});

test("each service problem has its own title and an unknown schema is incompatible", () => {
  const titles = ["not_configured", "unreachable", "incompatible", "unavailable", "new_code"]
    .map(code => view({schema: 1, ok: false, code, reason: "Why."}).problem);
  assert.equal(new Set(titles.map(({title}) => title)).size, 5);
  assert.ok(titles.every(({reason}) => reason === "Why."));
  assert.equal(view({schema: 2, ok: true}).problem.title, titles[2].title);
  // An outdated service, plugin or page can each cause this. The reason names the cause when it is known.
  assert.equal(titles[2].title, "The Asset Library versions don't match");
});

test("only unfinished work is polled", () => {
  assert.ok(isActive(status({selected: pack({state: "resolving"})})));
  assert.ok(isActive(status({selected: pack({state: "checking"})})));
  assert.ok(isActive(status({selected: pack({state: "resolved", coverage: {...pack().coverage, state: "checking"}})})));
  assert.ok(isActive(status({clients: [client({verification: "checking"})]})));
  for (const state of ["ready", "resolved", "incomplete", "failed", "waiting_for_client", "waiting_for_mods"]) {
    assert.ok(!isActive(status({clients: [client()], selected: pack({state})})), state);
  }
  assert.ok(!isActive({schema: 1, ok: false, code: "unreachable", reason: ""}));
});
