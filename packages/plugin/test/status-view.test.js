import assert from "node:assert/strict";
import test from "node:test";
import {isActive, statusView} from "../web/status-view.js";
import {client, pack, status} from "./status-replies.mjs";

const view = value => statusView(value);
const app = coverage => ({name: "Chat Relay",
  coverage: {state: "complete", checked: 214, requiredGaps: 0, optionalGaps: 0, ...coverage}});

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
  assert.ok(!isActive(status({clients: [client({verification: "checking", reason: "Not right now."})]})), "Nothing happens until an export needs it");
  for (const state of ["ready", "resolved", "incomplete", "failed", "waiting_for_client", "waiting_for_mods"]) {
    assert.ok(!isActive(status({clients: [client()], selected: pack({state})})), state);
  }
  assert.ok(isActive(status({exports: [{packId: 1, version: "2.1.25", state: "working", exportedAt: null, reason: null}]})));
  assert.ok(!isActive({schema: 1, ok: false, code: "unreachable", reason: ""}));
});
