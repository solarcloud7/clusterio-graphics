// Run directly: node packages/plugin/test/status-dashboard.mjs
// Shows the library status in Clusterio's page shell with example replies.
import assert from "node:assert/strict";
import {mkdir, mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {chromium} from "playwright";
import {ArtworkRequest, LibraryStatusRequest} from "../index.js";
import {buildSite, local, serve} from "./dashboard-site.mjs";
import {statusFixtures} from "./status-fixtures.mjs";
import {client, pack, status} from "./status-replies.mjs";
import {statusView} from "../web/status-view.js";

test("the page shows packs, clients and apps without overstating them", {timeout: 60_000}, async t => {
  const output = await mkdtemp(join(tmpdir(), "status-test-"));
  t.after(() => rm(output, {recursive: true, force: true, maxRetries: 4}));
  await mkdir(local, {recursive: true});
  const launching = chromium.launch();
  t.after(async () => (await launching).close());
  const [site, browser] = await Promise.all([buildSite(output), launching]);
  const url = await serve(t, site);
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  page.setDefaultTimeout(5_000);
  await page.clock.install();
  const problems = [];
  page.on("pageerror", error => problems.push(error.stack));
  page.on("console", message => { if (message.type() === "error") problems.push(message.text()); });

  let asked = 0, reply, open = 0, most = 0;
  await page.exposeFunction("controllerSend", async (data, permission) => {
    if (permission === ArtworkRequest.permission) {
      return data.action === "items" ? {state: "no_pack", error: "No pack."} : {sources: []};
    }
    assert.equal(permission, LibraryStatusRequest.permission);
    assert.deepEqual(data, {});
    asked++;
    most = Math.max(most, ++open);
    try { return await (typeof reply === "function" ? reply() : reply); }
    finally { open--; }
  });
  const panel = page.getByRole("region", {name: "Library status"});
  const section = name => panel.locator(`[data-section="${name}"]`);
  const refresh = () => page.getByRole("button", {name: "Refresh", exact: true}).click();
  const show = async (value, text) => {
    reply = value;
    await refresh();
    await panel.getByText(text).first().waitFor();
  };
  const states = name => section(name).locator("[data-state]").evaluateAll(rows => rows.map(row => row.dataset.state));
  const screenshot = name => page.screenshot({path: join(local, "status-" + name + ".png"), fullPage: true});
  const app = (name, coverage) => ({name, coverage: {state: "complete", checked: 214, requiredGaps: 0, optionalGaps: 0, ...coverage}});
  const visit = (...permissions) => page.goto(url + "/asset-library?permissions=" + permissions.join(","));

  await t.test("browsing alone never asks for the status", async () => {
    reply = status();
    await visit(ArtworkRequest.permission);
    await page.getByText("No artwork has been imported yet.").waitFor();
    await refresh();
    await page.clock.runFor(10_000);
    assert.equal(await panel.count(), 0);
    assert.equal(asked, 0);
  });

  await t.test("a checked pack, its client and its apps are shown", async () => {
    reply = status({clients: [client()], selected: pack({applications: [app("Chat Relay")]})});
    await visit(ArtworkRequest.permission, LibraryStatusRequest.permission);
    await section("pack").getByText(/Ready$/).waitFor();
    assert.deepEqual([await states("pack"), await states("clients"), await states("apps")], [["passed"], ["passed"], ["passed"]]);
    await section("pack").getByText(/Factorio ran for 3\.5 s\./).waitFor();
    await section("clients").getByText("full · linux x64 · build 88022 · used by My Pack").waitFor();
    await section("apps").getByText("214 images checked, none missing").waitFor();
    await screenshot("ready");
  });

  await t.test("unchecked, waiting and missing work never shows as passed", async () => {
    await show(status({clients: [client({build: "unknown", edition: "unknown"})], selected: pack({state: "resolved",
      coverage: {state: "untested", checked: 0, requiredGaps: 0, optionalGaps: 0},
      resolution: {finishedAt: "2026-01-02T14:00:00.000Z", outcome: "reused", runMs: null, reused: true}})}), "app artwork not checked");
    assert.deepEqual([await states("pack"), await states("clients")], [["untested"], ["untested"]]);
    await section("pack").getByText(/Factorio didn't run\./).waitFor();
    await section("apps").getByText("No app has said which artwork it needs yet.").waitFor();
    await screenshot("unchecked");
    const missing = {version: "2.1.26", build: "unknown", manifest: null, selections: [pack().selection], reason: "Not in the client folder."};
    await show(status({clients: [client({selections: []})], missingClients: [missing], selected: pack({state: "waiting_for_client",
      runtimeVersion: "2.1.26", revision: null, resolution: statusFixtures.waiting.selected.resolution, applications: [app("Atlas", {state: "incomplete", requiredGaps: 2})]})}),
    "Waiting for a Factorio client");
    assert.deepEqual([await states("clients"), await states("apps")], [["passed", "failed"], ["failed"]]);
    await section("clients").getByText("How to add it").click();
    await section("clients").getByText(/can't be uploaded here/).waitFor();
    await screenshot("missing");
  });

  await t.test("clients stay visible when no pack is selected", async () => {
    await show(status({clients: [client({selections: []})]}), "No default mod pack is set in Clusterio.");
    assert.equal(await section("clients").getByText("2.1.25", {exact: true}).count(), 1);
    assert.equal(await section("apps").count(), 0);
  });

  await t.test("service problems replace the old status", async () => {
    await show({schema: 1, ok: false, code: "not_configured", reason: "Set the service URL."}, "isn't set up yet");
    await show({schema: 1, ok: false, code: "unreachable", reason: "Start the service."}, "can't be reached");
    assert.equal(await panel.locator("[data-section]").count(), 0);
    await screenshot("unreachable");
    await show(() => { throw new Error("Permission denied"); }, "Couldn't load the library status");
    await panel.getByText("Permission denied").waitFor();
  });

  await t.test("only unfinished work is polled, one request at a time", async () => {
    await show(status({selected: pack()}), "Ready");
    let before = asked;
    await page.clock.runFor(60_000);
    assert.equal(asked, before, "A finished pack was polled");
    await show(status({selected: pack({state: "resolving"})}), "Working out the pack");
    let release;
    reply = () => new Promise(resolve => { release = () => resolve(status({selected: pack()})); });
    before = asked;
    await page.clock.runFor(2_500);
    await refresh();
    await refresh();
    await page.clock.runFor(60_000);
    assert.equal(asked, before + 1);
    reply = Promise.resolve(status({selected: pack()}));
    release();
    await section("pack").getByText(/Ready$/).waitFor();
    await page.clock.runFor(60_000);
    assert.deepEqual([asked, most], [before + 2, 1]);
  });

  await t.test("every agreed example renders with its own states", async () => {
    for (const [name, value] of Object.entries(statusFixtures)) {
      const {problem, pack, clients, apps} = statusView(value);
      const expected = problem ? [] : [pack?.state, ...clients.map(row => row.state), ...(apps ?? []).map(row => row.state)].filter(Boolean);
      reply = value;
      await refresh();
      await page.waitForFunction(wanted => JSON.stringify([...document.querySelectorAll(".al-library .al-state")]
        .map(row => row.dataset.state)) === wanted, JSON.stringify(expected), {polling: 50}).catch(error => {
        throw new Error("Example " + name + " did not render as " + expected, {cause: error});
      });
      if (problem) await panel.getByText(problem.title).waitFor();
      if (pack) await section("pack").getByText(pack.work, {exact: true}).waitFor();
    }
    await screenshot("examples-last");
  });

  await t.test("a narrow window has no sideways scrolling", async () => {
    await page.setViewportSize({width: 390, height: 844});
    await show(status({clients: [client()], selected: pack({applications: [app("Chat Relay", {optionalGaps: 3})]})}), "3 optional missing");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await screenshot("narrow");
  });

  assert.deepEqual(problems, []);
});
