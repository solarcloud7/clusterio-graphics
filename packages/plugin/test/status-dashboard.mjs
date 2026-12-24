// Run directly: node packages/plugin/test/status-dashboard.mjs
// Shows the library status in Clusterio's page shell with example replies.
import assert from "node:assert/strict";
import {mkdir, mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {ControllerConfigSetFieldRequest} from "@clusterio/lib";
import {Value} from "@sinclair/typebox/value";
import {chromium} from "playwright";
import {ArtworkRequest, ClientDownloadRequest, LibraryStatusRequest} from "../index.js";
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

  let asked = 0, reply, open = 0, most = 0, started = [], answer = {}, saved = [], refuse;
  await page.exposeFunction("controllerSend", async (data, permission) => {
    if (permission === ArtworkRequest.permission) {
      return data.action === "items" ? {state: "no_pack", error: "No pack."} : {sources: []};
    }
    if (permission === ClientDownloadRequest.permission) {
      started.push(data);
      return answer;
    }
    if (permission === "core.external.get_factorio_versions") {
      return ["2.1.26", "2.1.25", "2.0.76"].map(version => ({version, stable: true, headlessUrl: ""}));
    }
    if (permission === "core.controller.update_config") {
      if (refuse) throw new Error(refuse);
      if (!Value.Check(ControllerConfigSetFieldRequest.jsonSchema, data)) throw new Error("Clusterio rejects this message");
      saved.push([data.field, data.value]);
      return undefined;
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
      resolution: {finishedAt: "2026-01-02T14:00:00.000Z", outcome: "reused", runMs: null, reused: true}})}), "no app has checked its artwork yet");
    assert.deepEqual([await states("pack"), await states("clients")], [["untested"], ["untested"]]);
    await section("pack").getByText(/Factorio didn't run\./).waitFor();
    assert.equal(await section("apps").count(), 0);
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

  await t.test("an installed client shows its folder, and a missing one can be downloaded", async () => {
    const missing = {...statusFixtures.waiting.missingClients[0]};
    const waiting = pack({state: "waiting_for_client", clientId: null, revision: null, reason: missing.reason,
      resolution: statusFixtures.waiting.selected.resolution});
    const downloads = change => ({blocked: null, account: true, current: null, ...change});
    const job = change => ({...statusFixtures.downloading.downloads.current, ...change});
    const need = change => status({selected: waiting, missingClients: [missing], downloads: downloads(change)});
    const clients = section("clients"), download = clients.getByRole("button", {name: "Download Factorio 2.1.25"});
    const viewer = [ArtworkRequest.permission, LibraryStatusRequest.permission];

    reply = need();
    await visit(...viewer);
    await clients.getByText("Someone who can manage the Asset Library can download it here.").waitFor();
    assert.equal(await clients.getByRole("button").count(), 0);

    await visit(...viewer, ClientDownloadRequest.permission);
    await download.waitFor();
    await screenshot("download-offer");
    await show(need({account: false}), "set the Factorio username and token in Clusterio's controller settings");
    assert.equal(await download.count(), 0);
    await screenshot("download-account");
    await show(need({blocked: "The library can't write to its client folder."}), "How to add it");
    await clients.getByText("How to add it").click();
    await clients.getByText("The library can't write to its client folder.").waitFor();
    assert.equal(await download.count(), 0);

    await show(need(), "Download Factorio 2.1.25");
    answer = {error: "The Asset Library couldn't start the download."};
    await download.click();
    await clients.getByRole("alert").getByText(answer.error).waitFor();
    answer = {};
    reply = need({current: job()});
    await download.click();
    await clients.getByText("Downloading · 1.25 GB of 2.50 GB").waitFor();
    assert.deepEqual(started, [{version: "2.1.25"}, {version: "2.1.25"}]);
    assert.equal(await clients.getByRole("progressbar").getAttribute("aria-valuenow"), "50");
    assert.deepEqual(await states("clients"), ["pending"]);
    await screenshot("download-progress");
    // The page follows the rest by itself.
    for (const [phase, text] of [["checking", "Checking the download"], ["unpacking", "Unpacking"], ["verifying", "Checking the installed files"]]) {
      reply = need({current: job({phase})});
      await page.clock.runFor(2_500);
      await clients.getByText(text).waitFor();
    }
    reply = status({selected: pack(), clients: [client({location: "/clients/2.1.25"})], downloads: downloads({current: job({phase: "ready"})})});
    await page.clock.runFor(2_500);
    await clients.getByText("Installed in /clients/2.1.25").waitFor();
    assert.deepEqual(await states("clients"), ["passed"]);
    await screenshot("download-installed");
    await show(need({current: job({phase: "failed", reason: "Factorio.com didn't accept the account."})}), "didn't accept the account");
    await clients.getByRole("button", {name: "Try again"}).waitFor();
    await screenshot("download-failed");
  });

  const lists = ["core.instance.list", "core.instance.subscribe", "core.mod_pack.list", "core.mod_pack.subscribe"];
  const viewer = [ArtworkRequest.permission, LibraryStatusRequest.permission, ...lists];
  const modPacks = [[12, "My Pack", "2.1"], [13, "Old Pack", "2.0.76"], [14, "Two Zero", "2.0"]]
    .map(([id, name, factorio_version]) => ({id, name, factorio_version}));
  const server = (id, name, change) => ({id, name, status: "running", factorioVersion: "2.1.25", ...change});
  const instances = [server(101, "Alpha"), server(102, "Beta", {modPackId: 13, factorioVersion: "2.0.76"}),
    server(103, "Gamma", {status: "stopped", factorioVersion: "stable"}), server(104, "Template", {isTemplate: true, status: "unassigned"})];
  await page.addInitScript(rows => { window.clusterRows = rows; }, {instances, modPacks});
  const current = change => status({clients: [client()], selected: pack({packId: 12, declaredTarget: "2.1", runtimeVersion: "2.1.25", ...change})});

  await t.test("running game servers show their version and pack, and link to Clusterio's pages", async () => {
    const servers = section("servers"), rows = servers.locator("tbody tr[data-row-key]");
    reply = current();
    await visit(ArtworkRequest.permission, LibraryStatusRequest.permission);
    await section("pack").getByText(/Ready$/).waitFor();
    assert.equal(await servers.count(), 0);
    await visit(...viewer);
    await rows.first().waitFor();
    assert.deepEqual((await rows.allInnerTexts()).map(text => text.split(/\s*[\t\n]\s*/).filter(Boolean)), [["Alpha", "2.1.25", "My Pack Default"],
      ["Beta", "2.0.76", "Old Pack", "Not the pack above, so some of its artwork may be missing."]]);
    await servers.getByText("1 other server not running.").waitFor();
    await servers.getByText("A server keeps its old mod pack until it restarts.").waitFor();
    const href = name => panel.getByRole("link", {name, exact: true}).first().getAttribute("href");
    assert.deepEqual([await href("Alpha"), await href("Old Pack"), await href("My Pack"), await href("All instances"), await href("All mod packs")],
      ["/instances/101/view", "/mods/mod-packs/13/view", "/mods/mod-packs/12/view", "/instances", "/mods"]);
    assert.equal(await section("pack").getByRole("button").count(), 0);
    await screenshot("servers");
    // The list follows Clusterio without asking the library again.
    const before = asked;
    await page.evaluate(rows => window.cluster.instances.set(rows), instances.map(row => ({...row, status: "stopped"})));
    await servers.getByText("No game servers are running.").waitFor();
    await page.evaluate(rows => window.cluster.instances.set(rows), instances.map(row => ({...row, status: "unknown"})));
    await servers.getByText("3 servers can't be reached, so they may still be running.").waitFor();
    assert.equal(await servers.getByText(/not running|No game servers/).count(), 0);
    assert.equal(asked, before);
    await page.evaluate(rows => window.cluster.instances.set(rows), instances);
    await rows.first().getByText("2.1.25").click();
    await page.waitForURL("**/instances/101/view");
  });

  await t.test("the pack and Factorio version are chosen here, and affected servers are named first", async () => {
    const choice = section("pack"), save = choice.getByRole("button", {name: "Save"});
    const choose = async (label, option) => {
      await choice.locator(".ant-select").filter({has: page.getByRole("combobox", {name: label})}).click();
      await page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden) .ant-select-item-option").filter({hasText: option}).click();
    };
    reply = current();
    await visit(...viewer, "core.controller.update_config");
    await choice.getByRole("button", {name: "Change"}).click();
    await choice.getByText("2.1.25 · installed").waitFor();
    assert.ok(await save.isDisabled());
    await choose("Factorio version", "2.1.26");
    assert.equal(await choice.getByRole("alert").count(), 0);
    await save.click();
    await choice.getByRole("button", {name: "Change"}).waitFor();
    assert.deepEqual(saved.splice(0), [["graphics.game_version", "2.1.26"]]);

    await choice.getByRole("button", {name: "Change"}).click();
    await choose("Mod pack", "Two Zero");
    await choice.getByText("This also changes the mods on 2 game servers").waitFor();
    await choice.getByText(/Alpha, Gamma use it and will load the new pack the next time they start/).waitFor();
    await choice.getByText("Alpha is set to Factorio 2.1.25, but this pack is for 2.0.").waitFor();
    assert.equal(await choice.getByText(/is set to Factorio/).count(), 1);
    await choice.getByText("2.0.76", {exact: true}).waitFor();
    await screenshot("change-pack");
    refuse = "Permission denied";
    await save.click();
    await choice.getByText("Couldn't save the change. Permission denied").waitFor();
    refuse = undefined;
    const before = asked;
    await save.click();
    await choice.getByRole("button", {name: "Change"}).waitFor();
    assert.deepEqual(saved.splice(0), [["graphics.game_version", "2.0.76"], ["controller.default_mod_pack_id", "14"]]);
    assert.ok(asked > before);

    await choice.getByRole("button", {name: "Change"}).click();
    await choose("Mod pack", "Old Pack");
    await choice.getByText(/This pack is made for exactly 2\.0\.76\./).waitFor();
    assert.ok(await choice.getByRole("combobox", {name: "Factorio version"}).isDisabled());
    await choice.getByRole("button", {name: "Cancel"}).click();
    assert.equal(await save.count(), 0);
    await choice.getByRole("button", {name: "Change"}).click();
    await choose("Mod pack", "Old Pack");
    await save.click();
    await choice.getByRole("button", {name: "Change"}).waitFor();
    assert.deepEqual(saved, [["controller.default_mod_pack_id", "13"]]);
    reply = status({clients: [client()]});
    await refresh();
    await choice.getByRole("button", {name: "Choose a mod pack"}).waitFor();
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
    await show(status({selected: pack({state: "resolving"})}), "Preparing the pack");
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
