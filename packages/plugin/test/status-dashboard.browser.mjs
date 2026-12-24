// Run all browser tests: pnpm run test:browser
// Uses the Instances table, account and storage in Clusterio's page shell, with example replies.
import assert from "node:assert/strict";
import {mkdir, mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {ControllerConfigSetFieldRequest, ControllerConfigSetPropRequest} from "@clusterio/lib";
import {Value} from "@sinclair/typebox/value";
import {chromium} from "playwright";
import {announcer} from "../controller/events.js";
import {partsOf} from "../controller/status.js";
import {ArtworkRequest, ClientDownloadRequest, GameFolderRequest, LibraryStatusEvent, LibraryStatusRequest} from "../index.js";
import {icon} from "./artwork-fixture.mjs";
import {cluster} from "./cluster.mjs";
import {buildSite, local, serve, subscriptions} from "./dashboard-site.mjs";
import {statusFixtures} from "./status-fixtures.mjs";
import {client, pack, status} from "./status-replies.mjs";
import {megabytes} from "../web/format.js";
import {statusView} from "../web/status-view.js";

test("artwork is chosen, downloaded, exported and viewed from one table", {timeout: 60_000}, async t => {
  const output = await mkdtemp(join(tmpdir(), "status-test-"));
  t.after(() => rm(output, {recursive: true, force: true, maxRetries: 4}));
  await mkdir(local, {recursive: true});
  const launching = chromium.launch();
  t.after(async () => (await launching).close());
  const [site, browser] = await Promise.all([buildSite(output), launching]);
  const url = await serve(t, site);
  const at = "2026-12-22T19:44:14.440Z";
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  page.setDefaultTimeout(3_000);
  // Only a timer that starts after this can be stopped later.
  await page.clock.install();
  const problems = [];
  page.on("pageerror", error => problems.push(error.stack));
  page.on("console", message => { if (message.type() === "error") problems.push(message.text()); });
  const items = Array.from({length: 40}, (_, i) => ({category: "item", type: "item", name: "part-" + i, available: i !== 3}));
  let artwork = false;

  const {open, controller} = cluster();
  let reply, refuseStatus = false, subscribed = [], started = [], exported = [], viewed = [], answer = {}, saved = [], refuse, checked = [], checkedAs = {}, exporting = false, moved = [], movedAs = {};
  // The controller announces its state after each action.
  const events = announcer(controller, LibraryStatusEvent, () => {});
  const announce = () => reply && events.set(partsOf(reply));
  const tab = open(), subscribe = subscriptions(page, tab.control);
  await page.exposeFunction("controllerSend", async (data, permission) => {
    try { return await answerTo(data, permission); } finally { announce(); }
  });
  async function answerTo(data, permission) {
    if (permission === "subscribe") {
      subscribed.push(data[0]);
      if (refuseStatus) throw new Error("Permission denied");
      return data[0].endsWith(":LibraryStatusEvent") && subscribe(data);
    }
    if (permission === ArtworkRequest.permission) {
      if (data.action === "sources") return {sources: []};
      if (data.action === "items") viewed.push(data.pair);
      if (!artwork) return {state: "no_pack", error: "No pack."};
      if (data.action === "pictures") return {pictures: data.items.map(({name}) => ({width: 64, height: 64, scaled: false,
        png: icon(Number(name.slice(5)) + 1).toString("base64")}))};
      return {snapshot: "one", pack: {name: "My Pack", revision: "b".repeat(64)}, offset: 0, total: 40,
        categories: [{name: "item", count: 40}, {name: "fluid", count: 2}], items};
    }
    if (permission === ClientDownloadRequest.permission) {
      if (data.path) {
        assert.ok(Value.Check(GameFolderRequest.jsonSchema, data));
        moved.push(data.path);
        return movedAs;
      }
      if (!data.version) {
        checked.push(data.account);
        return checkedAs;
      }
      // An export always names its pack, and only a download may arrive while the version is missing.
      if (exporting) exported.push(data);
      else started.push(data);
      return answer;
    }
    if (permission === "core.external.get_factorio_versions") {
      return ["2.1.26", "2.1.25", "2.0.76"].map(version => ({version, stable: version !== "2.1.26", headlessUrl: ""}));
    }
    if (permission === "core.controller.update_config") {
      if (refuse) throw new Error(refuse);
      const type = data.prop === undefined ? ControllerConfigSetFieldRequest : ControllerConfigSetPropRequest;
      if (!Value.Check(type.jsonSchema, data)) throw new Error("Clusterio rejects this message");
      saved.push([data.field, data.prop, data.value].filter(value => value !== undefined));
      return undefined;
    }
    throw new Error("Unexpected request with " + permission);
  }
  const panel = page.getByRole("region", {name: "Library status"});
  const section = name => panel.locator(`[data-section="${name}"]`);
  const show = async (value, text) => {
    reply = value;
    announce();
    await panel.getByText(text).first().waitFor();
  };
  const screenshot = name => page.screenshot({path: join(local, "status-" + name + ".png"), fullPage: true});
  const app = (name, coverage) => ({name, coverage: {state: "complete", checked: 214, requiredGaps: 0, optionalGaps: 0, ...coverage}});
  const visit = (...permissions) => {
    announce();
    return page.goto(url + "/asset-library?permissions=" + permissions.join(","));
  };

  const viewer = [ArtworkRequest.permission, LibraryStatusRequest.permission];
  const manager = [...viewer, ClientDownloadRequest.permission];
  const lists = ["core.instance.list", "core.instance.subscribe", "core.mod_pack.list", "core.mod_pack.subscribe"];
  const admin = [...manager, ...lists, "core.controller.update_config"];
  const modPacks = [[12, "My Pack", "2.1"], [13, "Old Pack", "2.0.76"], [14, "Two Zero", "2.0"],
    [15, "Everything with every planet, every overhaul and a very long name", "2.1"]]
    .map(([id, name, factorio_version]) => ({id, name, factorio_version}));
  const server = (id, name, change) => ({id, name, status: "running", factorioVersion: "2.1.25", ...change});
  const instances = [server(101, "Alpha"), server(102, "Beta", {modPackId: 13, factorioVersion: "2.0.76"}),
    server(103, "Gamma", {status: "stopped", factorioVersion: "stable"}), server(104, "Template", {isTemplate: true, status: "unassigned"})];
  await page.addInitScript(rows => { window.clusterRows = rows; }, {instances, modPacks});

  const volume = {path: "/factorio-versions", kind: "volume", name: "factorio-versions", freeBytes: 80_000_000_000};
  const downloads = change => ({blocked: null, problem: null, account: true, username: "engineer", accountTestedAt: at, accountError: null, accountChecking: false, movable: true, storage: volume, current: null, ...change});
  const job = change => ({...statusFixtures.downloading.downloads.current, ...change});
  const chosen = change => pack({packId: 12, declaredTarget: "2.1", runtimeVersion: "2.1.25", ...change});
  const installed = client({location: "/factorio-versions/2.1.25"});
  const made = change => ({packId: 12, version: "2.1.25", state: "ready", exportedAt: at, reason: null, ...change});
  const done = change => status({clients: [installed], selected: chosen(), exports: [made()], choices: [], downloads: downloads(), ...change});

  const table = page.getByRole("table", {name: "Instances", exact: true});
  const row = name => table.locator(`tr[data-row="${name}"]`);
  const button = (name, exact = true) => page.getByRole("button", {name, exact});
  const choose = async (label, option) => {
    const field = page.getByRole("combobox", {name: label, exact: true});
    await page.locator(".ant-select").filter({has: field}).click();
    // Another row's list can still be closing.
    const list = page.locator(".ant-select-dropdown").filter({has: page.locator("#" + await field.getAttribute("aria-controls"))});
    await list.locator(".ant-select-item-option").filter({hasText: option}).click();
  };
  const picked = async name => (await row(name).locator(".ant-select").allInnerTexts()).map(text => text.trim().split("\n")[0]);

  await t.test("browsing alone never asks for the status, not even after a new connection", async () => {
    reply = status();
    await visit(ArtworkRequest.permission);
    await page.getByRole("tab", {name: "Files"}).waitFor();
    await page.evaluate(() => { window.connection.change("close"); window.connection.change("connect"); });
    await t.waitFor(() => assert.equal(subscribed.length, 2));
    assert.deepEqual([await panel.count(), [...new Set(subscribed)]], [0, ["asset_library:ArtworkChangedEvent"]]);
  });

  await t.test("an account is tested before it is saved, and its token never stays in the page", async () => {
    reply = status({downloads: downloads({account: false, username: null, accountTestedAt: null})});
    await visit(...admin);
    const account = section("account"), save = account.getByRole("button", {name: "Test and save"});
    await account.getByText("Needed to download Factorio").waitFor();
    assert.equal(await page.getByRole("tab").count(), 0, "Nothing exists to browse yet");
    await screenshot("empty");
    await account.getByRole("button", {name: "Add account"}).click();
    assert.ok(await save.isDisabled());
    assert.equal(await account.getByRole("link", {name: "Factorio profile page"}).getAttribute("href"), "https://www.factorio.com/profile");
    await account.getByLabel("Factorio username").fill("engineer ");
    await account.getByLabel("Factorio token").fill("wrong");
    assert.equal(await account.getByLabel("Factorio token").getAttribute("type"), "password");
    checkedAs = {error: "Invalid username or token."};
    await save.click();
    await account.getByRole("alert").getByText(checkedAs.error).waitFor();
    assert.deepEqual(saved, [], "A refused account is never saved");
    checkedAs = {};
    reply = status({downloads: downloads()});
    await account.getByLabel("Factorio token").fill("right");
    await save.click();
    await account.getByRole("img", {name: "This account works"}).waitFor();
    assert.equal(await account.locator(".al-user").innerText(), "engineer");
    assert.deepEqual(checked.splice(0), [{username: "engineer", token: "wrong"}, {username: "engineer", token: "right"}]);
    assert.deepEqual(saved.splice(0), [["controller.factorio_username", "engineer"], ["controller.factorio_token", "right"]]);
    assert.ok(!(await page.content()).includes("right\""), "The token stays out of the page");
    assert.deepEqual(await account.getByRole("button").allInnerTexts(), ["Change"]);
    await screenshot("account-works");
    // A saved account that stops working shows why.
    await show(status({downloads: downloads({accountTestedAt: null, accountChecking: true})}), "engineer");
    await account.getByLabel("Testing the account").waitFor();
    checkedAs = {error: "Invalid username or token."};
    await show(status({downloads: downloads({accountError: "Factorio.com is limiting requests right now. Try again in a few minutes."})}), "limiting requests");
    await account.getByRole("img", {name: "This account couldn't be tested"}).waitFor();
    await screenshot("account-limited");
    await show(status({downloads: downloads({accountError: checkedAs.error, accountRefused: true})}), checkedAs.error);
    await account.getByRole("img", {name: "This account doesn't work"}).waitFor();
    await screenshot("account-refused");
    await account.getByRole("button", {name: "Test again"}).click();
    await t.waitFor(() => assert.deepEqual([checked.splice(0), saved], [[undefined], []]));
    checkedAs = {};
  });

  await t.test("a folder that would lose the game recommends a Docker volume", async () => {
    await show(status({downloads: downloads()}), "Saved on Docker volume factorio-versions");
    await show(status({downloads: downloads({storage: {path: "/clusterio/factorio", kind: "container", name: null, freeBytes: 80e9}})}), "Lost when the container is replaced");
    await section("storage").getByText("Use a Docker volume").click();
    await section("storage").getByText("docker volume create factorio-versions").waitFor();
    await section("storage").getByText("- factorio-versions:/clusterio/factorio").waitFor();
    await screenshot("storage");
    // The folder is checked before Clusterio stores it.
    const storage = section("storage"), field = storage.getByLabel("Folder for Factorio versions");
    await storage.getByRole("button", {name: "Change"}).click();
    assert.equal(await field.inputValue(), "/clusterio/factorio");
    movedAs = {error: "The controller can't write to this folder."};
    await field.fill("/root/games");
    await storage.getByRole("button", {name: "Save"}).click();
    await storage.getByRole("alert").getByText(movedAs.error).waitFor();
    assert.deepEqual(saved, []);
    await screenshot("folder");
    movedAs = {};
    await field.fill("/factorio-versions");
    reply = status({downloads: downloads()});
    await storage.getByRole("button", {name: "Save"}).click();
    await storage.getByText("/factorio-versions · 80 GB free").waitFor();
    assert.deepEqual([moved, saved.splice(0)], [["/root/games", "/factorio-versions"], [["asset_library.game_directory", "/factorio-versions"]]]);
    await show(status({downloads: downloads({movable: false})}), "Saved on Docker volume factorio-versions");
    assert.equal(await storage.getByRole("button").count(), 0);
    await show(status({downloads: downloads({problem: "read_only", blocked: "The library can't write to its client folder."})}), "can't write to its client folder");
  });

  await t.test("the table lists the default and every instance with its own server's settings", async () => {
    artwork = true;
    await show(done(), "Exported");
    await row("Alpha").waitFor();
    assert.deepEqual(await table.locator("thead th").allInnerTexts(), ["Instance", "Factorio version", "Mod pack", "Artwork"]);
    assert.deepEqual(await table.locator("tbody tr").evaluateAll(rows => rows.map(item => item.dataset.row)), ["default", "Alpha", "Beta", "Gamma"]);
    assert.deepEqual(await Promise.all(["default", "Alpha", "Beta", "Gamma"].map(picked)),
      [["2.1.25", "My Pack"], ["2.1.25", "My Pack"], ["2.0.76", "Old Pack"], ["2.1.25", "My Pack"]]);
    assert.equal(await row("Beta").getByRole("link", {name: "Beta"}).getAttribute("href"), "/instances/102/view");
    await row("Alpha").getByRole("img", {name: "Factorio 2.1.25 is installed"}).waitFor();
    assert.ok(await button("Export artwork for Alpha").isEnabled());
    // Beta's game files are missing, so it offers the download and nothing else.
    assert.ok(await button("Download Factorio 2.0.76").isEnabled());
    assert.deepEqual([await button("Export artwork for Beta").isDisabled(), await button("View artwork for Beta").isDisabled()], [true, true]);
    await screenshot("instances");
  });

  await t.test("a missing version is downloaded beside its selector, then turns into a green check", async () => {
    const beta = row("Beta");
    answer = {error: "The Asset Library couldn't start the download."};
    await button("Download Factorio 2.0.76").click();
    await beta.getByRole("alert").getByText(answer.error).waitFor();
    answer = {};
    reply = done({downloads: downloads({current: job({version: "2.0.76"})})});
    await button("Download Factorio 2.0.76").click();
    await beta.getByText("Downloading · 1.25 GB of 2.50 GB").waitFor();
    assert.deepEqual(started.splice(0), [{version: "2.0.76", packId: 13}, {version: "2.0.76", packId: 13}]);
    assert.equal(await beta.getByRole("progressbar").getAttribute("aria-valuenow"), "50");
    await screenshot("progress");
    for (const [phase, text] of [["checking", "Checking the download"], ["unpacking", "Unpacking"], ["verifying", "Checking the installed files"]]) {
      await show(done({downloads: downloads({current: job({version: "2.0.76", phase})})}), text);
    }
    reply = done({clients: [installed, client({id: "old", version: "2.0.76"})]});
    announce();
    await beta.getByRole("img", {name: "Factorio 2.0.76 is installed"}).waitFor();
    assert.deepEqual([await beta.getByRole("progressbar").count(), await button("Export artwork for Beta").isEnabled()], [0, true]);
  });

  await t.test("an export runs for that row and its artwork opens with the magnifying glass", async () => {
    const both = {clients: [installed, client({id: "old", version: "2.0.76"})]}, old = made({packId: 13, version: "2.0.76"});
    exporting = true;
    reply = done({...both, exports: [made(), {...old, state: "working", exportedAt: null}]});
    await button("Export artwork for Beta").click();
    await row("Beta").getByText("Exporting…").waitFor();
    assert.deepEqual(exported.splice(0), [{packId: 13, version: "2.0.76"}]);
    exporting = false;
    reply = done({...both, exports: [made(), old]});
    announce();
    await row("Beta").getByText(/^Exported /).waitFor();
    viewed = [];
    await button("View artwork for Beta").click();
    await page.getByRole("tab", {name: "Items", selected: true}).waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".al-tile").length === 40);
    assert.deepEqual(viewed.at(-1), {packId: 13, version: "2.0.76"});
    const looks = await page.getByRole("button", {name: /^View artwork/}).evaluateAll(all => all.filter(({disabled}) => !disabled).map(({className}) => className));
    assert.equal(new Set(looks).size, 1, "Every magnifying glass looks the same");
    assert.ok((await button("Export artwork for Beta").boundingBox()).width < 100, "Export is an ordinary button");
    await screenshot("viewing");
    await button("View artwork for Default").click();
    await page.waitForFunction(() => document.querySelectorAll(".al-tile").length === 40);
    assert.equal(viewed.at(-1), undefined, "The default uses the published pack");
    // Nothing is published while a changed default is exported again. Its saved artwork is opened instead.
    await show(done({...both, exports: [made({state: "working"}), old]}), "Exporting…");
    await t.waitFor(() => assert.deepEqual(viewed.at(-1), {packId: 12, version: "2.1.25"}));
    await show(done({...both, exports: [made(), {...old, state: "failed", exportedAt: null, reason: "Factorio rejected a mod."}]}), "Factorio rejected a mod.");
  });

  await t.test("an instance's choice changes only its artwork and can be reset", async () => {
    await show(done(), "Exported");
    saved = [];
    await choose("Mod pack for Alpha", "Two Zero");
    await t.waitFor(() => assert.deepEqual(saved.splice(0), [["asset_library.instance_artwork", "101", {version: "2.1.25", packId: 14}]]));
    await show(done({choices: [{instanceId: 101, version: "2.1.25", packId: 14}]}), "Reset to server");
    assert.deepEqual(await picked("Alpha"), ["2.1.25", "Two Zero"], "A 2.0 pack can be used with 2.1.25");
    assert.ok(await button("Export artwork for Alpha").isEnabled());
    // The first export no longer belongs to a row, unless the default still shows it.
    assert.equal(await section("earlier").count(), 0);
    await button("Reset Alpha to its server").click();
    await t.waitFor(() => assert.deepEqual(saved.splice(0), [["asset_library.instance_artwork", "101"]]));
  });

  await t.test("the default sets Clusterio's pack and version, and names the servers that follow it", async () => {
    await show(done(), "Exported");
    await choose("Factorio version for Default", "2.1.26");
    await t.waitFor(() => assert.deepEqual(saved.splice(0), [["asset_library.game_version", "2.1.26"]]));
    await choose("Mod pack for Default", "Two Zero");
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/^Alpha, Gamma use the default, so they will\s+also load Two Zero at the next start/).waitFor();
    await screenshot("default-pack");
    await dialog.getByRole("button", {name: "Cancel"}).click();
    await dialog.waitFor({state: "hidden"});
    assert.deepEqual(saved, []);
    await choose("Mod pack for Default", "Two Zero");
    await dialog.getByRole("button", {name: "Change it"}).click();
    await t.waitFor(() => assert.deepEqual(saved.splice(0), [["asset_library.game_version", "2.1.25"], ["controller.default_mod_pack_id", "14"]]));
    // The first choice of a pack fills in the version it was made for.
    await show(status({clients: [installed], downloads: downloads(), exports: [], choices: []}), "Not exported yet");
    await choose("Mod pack for Default", "My Pack");
    await dialog.getByRole("button", {name: "Change it"}).click();
    await t.waitFor(() => assert.deepEqual(saved.splice(0), [["asset_library.game_version", "2.1.25"], ["controller.default_mod_pack_id", "12"]]));
    await dialog.waitFor({state: "hidden"});
    refuse = "Permission denied";
    await choose("Factorio version for Default", "2.1.26");
    await row("default").getByRole("alert").getByText("Permission denied").waitFor();
    refuse = undefined;
  });

  await t.test("earlier exports stay viewable, and apps show what they checked", async () => {
    await show(done({selected: chosen({applications: [app("Chat Relay")]}), exports: [made(), made({packId: 14, version: "2.0.76", state: "changed"})]}), "Earlier exports");
    await section("earlier").getByRole("row", {name: /Two Zero 2\.0\.76/}).waitFor();
    await button("View artwork for Two Zero with Factorio 2.0.76").click();
    await t.waitFor(() => assert.deepEqual(viewed.at(-1), {packId: 14, version: "2.0.76"}));
    await section("apps").getByText("214 images checked, none missing").waitFor();
  });

  await t.test("game files that couldn't be read for a moment say so and can still be exported", async () => {
    const reason = "The Factorio files couldn't be read right now. The library will try again.";
    await show(done({clients: [client({verification: "checking", reason})], exports: []}), reason);
    assert.ok(await button("Export artwork for Alpha").isEnabled());
    assert.equal(await row("Alpha").getByRole("progressbar").count(), 0);
    await screenshot("unread");
  });

  await t.test("somebody who may only look gets no controls", async () => {
    reply = done();
    await visit(...viewer);
    await row("default").waitFor();
    assert.deepEqual(await table.locator("tbody tr").count(), 1);
    assert.ok(await button("Export artwork for Default").isDisabled());
    assert.equal(await table.locator(".ant-select:not(.ant-select-disabled)").count(), 0);
    assert.equal(await section("account").getByRole("button").count(), 0);
    assert.ok(await button("View artwork for Default").isEnabled());
  });

  await t.test("a short failure keeps what somebody is typing", async () => {
    reply = done();
    await visit(...admin);
    const account = section("account");
    await account.getByRole("button", {name: "Change"}).click();
    await account.getByRole("textbox").first().fill("new-engineer");
    await show({schema: 1, ok: false, code: "unavailable", reason: "The selected pack changed. Checking again."}, "Checking again.");
    await screenshot("problem");
    await show(done(), "Exported");
    assert.equal(await account.getByRole("textbox").first().inputValue(), "new-engineer");
  });

  await t.test("service problems are shown at once, and starting is noticed by itself", async () => {
    events.forget();
    reply = {schema: 1, ok: false, code: "unreachable", reason: "Start the service."};
    await visit(...admin);
    await panel.getByText("can't be reached").waitFor();
    assert.equal(await panel.locator("[data-section]").count(), 0);
    await show({schema: 1, ok: false, code: "not_configured", reason: "The Asset Library is starting."}, "The Asset Library is starting.");
    reply = done();
    announce();
    await row("default").waitFor();
    assert.equal(await panel.getByText("The Asset Library is starting.").count(), 0);
  });

  await t.test("a refused subscription says so, and works once the permission is there", async () => {
    refuseStatus = true;
    await visit(...admin);
    await panel.getByText("Couldn't load the library status").waitFor();
    refuseStatus = false;
    await page.evaluate(permissions => window.connection.allow(permissions), admin);
    await row("default").waitFor();
    assert.equal(await panel.getByText("Couldn't load the library status").count(), 0);
    assert.match(problems.splice(0).join(), /Permission denied/);
  });

  await t.test("every change arrives while the browser's clock stands still", async () => {
    await show(done(), "Exported");
    await page.clock.pauseAt(Date.now() + 60_000);
    const beta = row("Beta");
    for (const received of [250_000_000, 1_250_000_000]) {
      await show(done({downloads: downloads({current: job({version: "2.0.76", received})})}), megabytes(received) + " of");
    }
    await show(done({downloads: downloads({current: job({version: "2.0.76", phase: "unpacking"})})}), "Unpacking");
    await show(done({exports: [made({state: "working"})]}), "Exporting…");
    await show(done({exports: [made({state: "changed"})]}), /^Pack changed since/);
    await show(done({selected: chosen({packId: 14, name: "Two Zero"})}), "Two Zero");
    assert.deepEqual(await picked("default"), ["2.1.25", "Two Zero"]);
    assert.equal(await beta.getByRole("progressbar").count(), 0);
    await page.clock.resume();
  });

  await t.test("a lost connection keeps what somebody is typing, and the page catches up", async () => {
    await show(done(), "Exported");
    const name = section("account").getByRole("textbox").first();
    await section("account").getByRole("button", {name: "Change"}).click();
    await name.fill("new-engineer");
    await page.evaluate(() => window.connection.change("close"));
    // The page that is gone hears nothing. The controller goes on.
    controller.subscriptions.unsubscribeLink(tab.link);
    reply = done({exports: [made({state: "changed"})]});
    announce();
    await page.evaluate(permissions => { window.connection.change("connect"); window.connection.allow(permissions); }, admin);
    await row("default").getByText(/^Pack changed since/).waitFor();
    assert.equal(await name.inputValue(), "new-engineer");
  });

  await t.test("every agreed example renders", async () => {
    for (const [name, value] of Object.entries(statusFixtures)) {
      const {problem} = statusView(value);
      reply = value;
      announce();
      await (problem ? panel.getByText(problem.title, {exact: true}) : row("default")).waitFor()
        .catch(error => { throw new Error("Example " + name + " did not render", {cause: error}); });
    }
  });

  await t.test("the selectors stay small and the download button keeps its place", async () => {
    const box = async locator => { const {x, width} = await locator.boundingBox(); return {x, width}; };
    for (const width of [1440, 1000, 1920]) {
      await page.setViewportSize({width, height: 1000});
      const slots = [];
      for (const change of [{clients: []}, {clients: [], downloads: downloads({current: job({version: "2.1.25"})})}, {clients: [installed]}]) {
        reply = done({selected: chosen({packId: 15}), exports: [], ...change});
        await visit(...admin);
        await row("Alpha").getByText("Everything with every planet").waitFor();
        const [version, slot, pack] = await Promise.all([".al-version", ".al-slot", ".al-pack"].map(name => box(row("Alpha").locator(name))));
        assert.ok(version.width <= 140 && pack.width <= 260, "Selectors are " + version.width + " and " + pack.width + " px wide");
        assert.ok(version.x + version.width <= slot.x && slot.x + slot.width <= pack.x, "The download button has its own space");
        slots.push(slot);
      }
      assert.deepEqual(slots, [slots[0], slots[0], slots[0]], "The space for the button never changes");
      assert.equal(slots[0].width, 32);
      await screenshot("widths-" + width);
    }
    await page.setViewportSize({width: 1440, height: 1000});
  });

  await t.test("a narrow window scrolls only inside the table", async () => {
    await page.setViewportSize({width: 390, height: 844});
    reply = done();
    await visit(...admin);
    await row("Alpha").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page scrolls sideways");
    await screenshot("narrow");
  });

  assert.deepEqual(problems, []);
});
