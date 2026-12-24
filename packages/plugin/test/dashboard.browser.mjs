// Run all browser tests: pnpm run test:browser
// Install its browser once, from packages/plugin: npx playwright install --only-shell chromium
// Screenshots of the generated test images go to the ignored .local directory.
import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {mkdir, mkdtemp, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";
import {chromium} from "playwright";
import {PNG} from "pngjs";
import {archive, installation, mod} from "../../../test/fixtures/installation.mjs";
import {ArtworkRequest, ClientDownloadRequest, ExportRequest, LibraryStatusRequest} from "../index.js";
import {artworkFixture, packFixture} from "./artwork-fixture.mjs";
import {buildSite, local, serve, subscriptions} from "./dashboard-site.mjs";

// Distinct opaque and transparent areas make cropping or scaling visible.
function sheet(width, height) {
  const png = new PNG({width, height});
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dx = x % 128 - 64, dy = y % 128 - 64, inside = dx * dx + dy * dy < 55 ** 2;
    png.data.set([90 + x / width * 160, 130, 230 - y / height * 160, inside ? 255 : 0], (y * width + x) * 4);
  }
  return PNG.sync.write(png);
}

async function importMod(service, info, extra) {
  const bytes = await archive(3, extra, info, info.name + "_" + info.version);
  return service.importMod({...info, sha1: hash("sha1", bytes)}, [bytes]);
}

// Clusterio's page shell with the built plugin. Tests expose controllerSend before they visit a page.
async function openBrowser(t, failure = "failure") {
  const output = await mkdtemp(join(tmpdir(), "dashboard-test-"));
  t.after(() => rm(output, {recursive: true, force: true, maxRetries: 4}));
  await mkdir(local, {recursive: true});
  await rm(join(local, failure + ".png"), {force: true});
  const launching = chromium.launch();
  t.after(async () => (await launching).close());
  const [site, browser] = await Promise.all([buildSite(output), launching]);
  const url = await serve(t, site);
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  page.setDefaultTimeout(5_000);
  const problems = [], origins = new Set();
  page.on("pageerror", error => problems.push(error.stack));
  page.on("console", message => { if (message.type() === "error") problems.push(message.text()); });
  page.on("request", request => { if (/^http/.test(request.url())) origins.add(new URL(request.url()).origin); });
  const screenshot = name => page.screenshot({path: join(local, name + ".png"), fullPage: true});

  // Every step continues from the page the last one left, so stop at a failure.
  let failed = false;
  const step = (name, run) => t.test(name, async context => {
    if (failed) return context.skip("An earlier step failed");
    try { await run(); }
    catch (error) {
      failed = true;
      await screenshot(failure).catch(() => {});
      if (problems.length) context.diagnostic(problems.join("\n").slice(0, 2000));
      throw error;
    }
  });
  return {page, url, problems, origins, screenshot, step};
}

test("browse retained originals in Clusterio with evidence for every read", {timeout: 60_000}, async t => {
  // Nothing tells the controller about a mod that is imported into the library itself, so it looks more often here.
  const {control, service, http, directory, fields, hooks, denied} = await artworkFixture(t, {readMs: {busy: 100, idle: 100}});
  const {page, url, problems, origins, screenshot, step} = await openBrowser(t);
  const requests = [], asked = new Set();
  const direct = data => control.send(new ArtworkRequest(data));
  let bridge = direct;
  const subscribe = subscriptions(page, control), subscribed = new Set();
  await page.exposeFunction("controllerSend", (data, permission) => {
    if (permission === "subscribe") {
      subscribed.add(data[0]);
      return subscribe(data);
    }
    requests.push(data);
    asked.add(permission);
    return bridge(data);
  });

  const evidence = page.getByRole("region", {name: "Evidence for the latest read"});
  const files = page.getByRole("region", {name: "Files"});
  const image = page.getByRole("region", {name: "Image preview"}).locator("img");
  const search = page.getByLabel("Search by path");
  const again = page.getByRole("button", {name: "Fetch again"});
  const open = name => files.getByRole("button", {name}).click();
  const verdict = (state, attempt) => evidence.and(page.locator(`[data-state="${state}"]`))
    .filter({hasText: attempt ? "Read " + attempt + " at" : ""}).waitFor();
  const checks = () => evidence.locator("[data-check]").evaluateAll(rows => Object.fromEntries(rows.map(row =>
    [row.dataset.check, row.dataset.state + " " + row.querySelector(".al-value").textContent])));
  const fact = name => page.locator(`[data-fact="${name}"]`).innerText();
  // The drawn picture inside the image element, and whether the preview has to scroll to show it.
  const drawn = () => image.evaluate(img => {
    const {width, height} = img.getBoundingClientRect(), {naturalWidth: w, naturalHeight: h} = img;
    const scale = Math.min(width / w, height / h), whole = getComputedStyle(img).objectFit === "contain";
    const stage = img.parentElement;
    return {width: whole ? w * scale : width, height: whole ? h * scale : height,
      room: [stage.clientWidth, stage.clientHeight],
      scrolls: stage.scrollWidth > stage.clientWidth || stage.scrollHeight > stage.clientHeight};
  });
  const fits = ({width, height, room, scrolls}, ratio) => {
    assert.ok(!scrolls, "Fit needs scrolling");
    assert.ok(Math.abs(width / height - ratio) < 0.01, "Fit changed the proportions");
    assert.ok(width > room[0] * 0.9 || height > room[1] * 0.9, "Fit leaves the preview mostly empty: " + width + " × " + height);
  };
  // The details stay closed for every verdict. The verdict itself is always in view, next to the name as well.
  const closed = async (label, state) => {
    assert.equal(await evidence.locator("details").evaluate(details => details.open), false);
    assert.equal(await evidence.locator(".al-groups").isVisible(), false);
    assert.ok(await evidence.getByRole("status").getByText(label, {exact: true}).isVisible());
    assert.equal(await page.locator(`.al-viewer header [data-state="${state}"]`).innerText(), label);
  };
  const connect = async value => {
    fields["asset_library.service_url"] = value;
    await hooks.controllerConfigFieldChanged.invoke("asset_library.service_url");
  };
  const clean = {reads: "passed 1", definitionRuns: "passed 0", decodes: "passed 0", transforms: "passed 0",
    integrity: "passed Yes", recheck: "passed Yes", display: "passed Yes"};
  const sheetBytes = sheet(1024, 512), sha256 = hash("sha256", sheetBytes);
  const object = join(directory, "objects", sha256.slice(0, 2), sha256);

  await step("the sidebar entry follows the browse permission", async () => {
    await page.goto(url + "/?permissions=");
    await page.getByRole("button", {name: "Toggle navigation menu"}).waitFor();
    assert.equal(await page.getByRole("link", {name: "Asset Library"}).count(), 0);
    await page.goto(url);
    await page.getByRole("link", {name: "Asset Library"}).click();
    await page.getByText("No artwork has been imported yet.").waitFor();
    assert.equal(new URL(page.url()).pathname, "/asset-library");
    await screenshot("empty");
  });

  await step("a controller without a service URL explains itself and can recover", async () => {
    await connect(null);
    await page.reload();
    await page.getByText("Reason: Turn on “Run the Asset Library on this controller”").waitFor();
    assert.equal(await page.locator(".al-page .ant-spin").count(), 0);
    await screenshot("unconfigured");
    await connect(http.url);
    await page.getByText("No artwork has been imported yet.").waitFor();
    assert.equal(await page.getByText("Couldn't load sources").count(), 0);
  });

  await step("browsing folders reads metadata only", async () => {
    const tiles = Object.fromEntries(Array.from({length: 450}, (_, i) =>
      ["graphics/tiles/tile-" + String(i).padStart(3, "0") + ".png", sheet(8, 8)]));
    await importMod(service, mod, {"graphics/entity/signal/signal-sheet.png": sheetBytes, "graphics/broken.png": "bad", ...tiles});
    await importMod(service, {...mod, version: "1.1.0"}, {"graphics/new.png": sheet(64, 64)});
    await importMod(service, {name: "rails", version: "2.0.0"}, {});
    await files.getByText("0 PNGs in this folder, 2 in this source").waitFor();
    await page.locator(".ant-select[aria-label=Version]").click();
    await page.getByTitle("1.0.0").click();
    await files.getByText("0 PNGs in this folder, 453 in this source").waitFor();
    await open("graphics 453");
    await open("tiles 450");
    assert.equal(await files.getByRole("button", {name: /^tile-/}).count(), 200);
    await files.getByRole("button", {name: "Show more"}).click();
    assert.equal(await files.getByRole("button", {name: /^tile-/}).count(), 400);
    assert.equal(http.stats.downloads, 0);
    assert.ok(requests.every(({action}) => ["sources", "list", "items"].includes(action)));
  });

  await step("an original passes with one source read and no pack or processing", async () => {
    await files.getByRole("button", {name: "graphics", exact: true}).click();
    await open("entity 1");
    await open("signal 1");
    await open("signal-sheet.png");
    await verdict("passed", 1);
    assert.deepEqual(await checks(), clean);
    assert.deepEqual([await fact("path"), await fact("dimensions"), await fact("sha256")],
      ["graphics/entity/signal/signal-sheet.png", "1,024 × 512 px", sha256]);
    assert.match(await fact("size"), new RegExp(sheetBytes.length.toLocaleString("en-US") + " bytes"));
    const shown = await image.evaluate(async img => [...new Uint8Array(await (await fetch(img.src)).arrayBuffer())]);
    assert.ok(Buffer.from(shown).equals(sheetBytes), "The displayed bytes differ from the imported file");
    assert.deepEqual([http.stats.downloads, service.stats().storage.sourceReads, service.list()], [1, 1, []]);
    await closed("✓ Passed", "passed");
    const tops = await page.evaluate(() => [".al-stage", ".al-facts", ".al-evidence"]
      .map(name => document.querySelector(".al-viewer " + name).getBoundingClientRect().top));
    assert.deepEqual(tops, tops.toSorted((a, b) => a - b), "The picture isn't first");
    await screenshot("passed");
    await evidence.getByText("How this read was checked").press("Enter");
    await evidence.getByText("Source reads").waitFor();
    await screenshot("passed-details");
    await evidence.getByText("How this read was checked").press("Enter");
    t.diagnostic("Original: " + JSON.stringify(await checks()));
  });

  await step("fit and actual size change only the view", async () => {
    fits(await drawn(), 2);
    await page.getByText("Actual size", {exact: true}).click();
    const {width, height, scrolls} = await drawn();
    assert.deepEqual([width, height, scrolls], [1024, 512, true]);
    await page.getByText("Fit", {exact: true}).click();
    fits(await drawn(), 2);
    assert.equal(http.stats.downloads, 1);
  });

  await step("fetch again causes another service read and releases the old image", async () => {
    const old = await image.getAttribute("src");
    await again.click();
    await verdict("passed", 2);
    assert.deepEqual([http.stats.downloads, service.stats().storage.sourceReads], [2, 2]);
    assert.notEqual(await image.getAttribute("src"), old);
    assert.equal(await page.evaluate(src => fetch(src).then(() => true, () => false), old), false);
    problems.splice(0, problems.length, ...problems.filter(text => !text.includes("ERR_FILE_NOT_FOUND")));
  });

  await step("missing or unexpected work never passes", async () => {
    const report = change => async data => {
      const reply = await direct(data);
      if (data.action === "open") change(reply);
      return reply;
    };
    bridge = report(reply => { delete reply.work; });
    await again.click();
    await verdict("untested", 3);
    assert.deepEqual(await checks(), {...clean, reads: "untested –", definitionRuns: "untested –", decodes: "untested –",
      transforms: "untested –"});
    await closed("– Untested", "untested");
    await screenshot("untested");
    bridge = report(reply => { reply.work = {...reply.work, decodes: 2}; });
    await again.click();
    await verdict("failed", 4);
    // One failed check decides the verdict, maybe before the picture is drawn.
    await t.waitFor(async () => assert.deepEqual(await checks(), {...clean, decodes: "failed 2"}));
    assert.ok(await image.isVisible());
    await closed("✕ Failed", "failed");
    await screenshot("failed");
    await evidence.getByText("Decodes: 2 (expected 0).").waitFor();
    bridge = report(reply => { reply.part = Buffer.alloc(Buffer.from(reply.part, "base64").length).toString("base64"); });
    await again.click();
    await verdict("failed", 5);
    await evidence.getByText(/SHA-256 verification/).waitFor();
    assert.equal(await image.count(), 0);
    bridge = direct;
  });

  await step("a browser without Web Crypto says its recheck is untested", async () => {
    await page.evaluate(() => Object.defineProperty(crypto, "subtle", {value: undefined, configurable: true}));
    await again.click();
    await verdict("passed", 6);
    assert.deepEqual(await checks(), {...clean, recheck: "untested –"});
    await page.evaluate(() => { delete crypto.subtle; });
  });

  await step("verified bytes the browser cannot draw do not pass", async () => {
    await image.dispatchEvent("error");
    await verdict("failed", 6);
    assert.deepEqual(await checks(), {...clean, recheck: "untested –", display: "failed No"});
    assert.equal(await image.count(), 0);
  });

  await step("damage after a good read clears the image, and repair recovers", async () => {
    await again.click();
    await verdict("passed", 7);
    // Retained objects are read-only, so replace the file.
    for (const damaged of [Buffer.alloc(sheetBytes.length), undefined]) {
      await rm(object);
      if (damaged) await writeFile(object, damaged);
      await again.click();
      await verdict("failed");
      assert.equal(await image.count(), 0);
      const {integrity, display, reads} = await checks();
      assert.deepEqual([integrity, display, reads], ["failed No", "untested –", "untested –"]);
      t.diagnostic("Damaged: " + await evidence.getByRole("status").innerText());
    }
    await screenshot("damaged");
    await writeFile(object, sheetBytes);
    await again.click();
    await verdict("passed", 10);
  });

  await step("search reports matches, no matches and unsupported PNGs", async () => {
    await search.fill("no-such-art");
    await files.getByText("No paths contain “no-such-art”.").waitFor();
    await search.fill("BROKEN");
    await files.getByText("1 match", {exact: true}).waitFor();
    const {downloads} = http.stats;
    await open("graphics/broken.png Unsupported");
    await verdict("untested");
    assert.equal(await fact("dimensions"), "Unknown");
    assert.ok(await again.isDisabled());
    assert.equal(http.stats.downloads, downloads);
    await screenshot("unsupported");
    const lists = requests.length;
    await search.fill("");
    await files.getByRole("button", {name: "tiles 450"}).waitFor();
    assert.equal(requests.length, lists, "Clearing a search loaded the folder index again");
  });

  await step("late replies cannot replace the latest search or image", async () => {
    const held = [];
    bridge = async data => {
      if (data.search === "slow" || data.file?.path.endsWith("tile-001.png")) {
        await new Promise(resolve => held.push(resolve));
      }
      return direct(data.search === "slow" ? {...data, search: ""} : data);
    };
    const release = async () => {
      assert.equal(held.length, 1);
      held.pop()();
      await page.waitForTimeout(200);
    };
    const waiting = async () => { while (!held.length) await page.waitForTimeout(20); };
    await search.fill("slow");
    await waiting();
    await search.fill("tile-00");
    await files.getByText("10 matches").waitFor();
    await release();
    assert.ok(await files.getByText("10 matches").isVisible());
    await open("tile-001.png");
    await waiting();
    await verdict("pending");
    await open("tile-002.png");
    await verdict("passed", 1);
    await release();
    assert.match(await fact("path"), /tile-002/);
    assert.match(await image.getAttribute("alt"), /tile-002/);
    await verdict("passed", 1);
    bridge = direct;
  });

  await step("fit enlarges a small image and actual size restores it", async () => {
    const {downloads} = http.stats;
    fits(await drawn(), 1);
    await screenshot("small-fit");
    await page.getByText("Actual size", {exact: true}).click();
    const {width, height, scrolls} = await drawn();
    assert.deepEqual([width, height, scrolls], [8, 8, false]);
    await page.getByText("Fit", {exact: true}).click();
    fits(await drawn(), 1);
    assert.equal(http.stats.downloads, downloads);
  });

  await step("a narrow window keeps the controls, evidence and image usable", async () => {
    await page.setViewportSize({width: 390, height: 844});
    await search.fill("signal-sheet");
    await files.getByText("1 match", {exact: true}).waitFor();
    await open("signal-sheet.png");
    await verdict("passed", 1);
    await page.waitForFunction(() => document.querySelector(".al-stage").getBoundingClientRect().top < innerHeight / 2);
    await closed("✓ Passed", "passed");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow <= 0, "The page is " + overflow + " px too wide");
    await page.screenshot({path: join(local, "narrow-viewport.png")});
    await screenshot("narrow");
    await page.getByRole("button", {name: "Back to files"}).click();
    await files.getByRole("button", {name: /signal-sheet/}).click({trial: true});
    await page.setViewportSize({width: 1440, height: 1000});
  });

  await step("an unavailable service is reported and can recover", async () => {
    await connect("http://127.0.0.1:9");
    await page.getByText("Couldn't load sources").waitFor();
    await again.click();
    await verdict("failed");
    assert.equal(await image.count(), 0);
    await screenshot("unavailable");
    await connect(http.url);
    await page.getByText("Couldn't load sources").waitFor({state: "detached"});
    await again.click();
    await verdict("passed");
  });

  await step("an installation is a separate source", async () => {
    const {client, game, executable} = await installation(t);
    await service.importInstallation({game, directory: client, executable});
    await page.locator(".ant-select[aria-label=Source]").click();
    await page.getByText("Installations", {exact: true}).waitFor();
    await page.getByTitle("Factorio", {exact: true}).click();
    await search.fill("unused.png");
    await open(/unused\.png/);
    await verdict("passed", 1);
    assert.deepEqual(await checks(), clean);
  });

  await step("the browser contacted only the web server", () => {
    assert.deepEqual([...origins], [url]);
    assert.deepEqual([[...asked], [...subscribed], denied], [[ArtworkRequest.permission], ["asset_library:ArtworkChangedEvent"], []],
      "A viewer who can only browse asked for the library status");
    assert.deepEqual(problems, []);
    assert.deepEqual(service.list(), []);
  });
});

test("find the pack's items by name and picture", {timeout: 60_000}, async t => {
  let gate = Promise.resolve();
  const parts = Array.from({length: 400}, (_, i) => "part-" + String(i).padStart(3, "0"));
  const f = await packFixture(t, {absent: ["holey"], hold: () => gate, items: {
    item: {item: ["iron-plate", "copper-plate", "iron_gear_wheel", "holey", ...parts]},
    fluid: {fluid: ["molten-iron", "water"]}, recipe: {recipe: ["iron-plate"]}}});
  await f.available();
  const {page, url, problems, origins, screenshot, step} = await openBrowser(t, "items-failure");
  const requests = [], replies = [];
  const direct = data => f.control.send(new ArtworkRequest(data));
  let bridge = direct;
  const subscribe = subscriptions(page, f.control);
  await page.exposeFunction("controllerSend", async (data, permission) => {
    if (permission === "subscribe") return subscribe(data);
    requests.push(data);
    const reply = await bridge(data);
    replies.push(reply);
    return reply;
  });
  const items = page.getByRole("region", {name: "Items"});
  const tile = name => items.getByRole("button", {name, exact: true});
  const tiles = items.locator(".al-tile");
  const search = page.getByLabel("Search by name");
  const dialog = page.getByRole("dialog");
  const fact = name => dialog.locator(`[data-fact="${name}"]`).innerText();
  const summary = text => items.getByRole("status").getByText(text, {exact: true}).waitFor();
  const wide = () => tiles.locator("img").evaluateAll(images => images.filter(({naturalWidth}) => naturalWidth === 64).length);
  // The dialog grows into place and takes the focus at the end.
  const opened = () => page.waitForFunction(() => document.querySelector("[role=dialog]")?.contains(document.activeElement));
  const close = async () => {
    await opened();
    await page.keyboard.press("Escape");
    await dialog.waitFor({state: "detached"});
  };
  const asked = action => requests.filter(request => request.action === action);

  await step("items are the first view and only pictures near the visible area load", async () => {
    await page.goto(url + "/asset-library");
    await summary("407 in Test pack 1");
    assert.equal(await page.getByRole("tab", {selected: true}).innerText(), "Items");
    assert.equal(await tiles.count(), 120);
    await page.waitForFunction(() => {
      const visible = [...document.querySelectorAll(".al-tile")].filter(tile => tile.getBoundingClientRect().top < innerHeight);
      return visible.length > 20 && visible.every(tile => tile.querySelector("img")?.naturalWidth === 64 || /No picture/.test(tile.innerText));
    });
    await screenshot("items");
    // A smaller window has rows far below it.
    await page.setViewportSize({width: 700, height: 500});
    await page.reload();
    await summary("407 in Test pack 1");
    await page.waitForFunction(() => document.querySelectorAll(".al-tile img").length > 10);
    await page.waitForTimeout(300);
    const loaded = await wide();
    assert.ok(loaded < 100, loaded + " pictures were loaded");
    await tiles.last().scrollIntoViewIfNeeded();
    await tiles.last().locator("img").waitFor();
    await page.setViewportSize({width: 1440, height: 1000});
    assert.ok(asked("pictures").every(({items}) => items.length <= 8));
    assert.equal(asked("list").length, 0);
    await items.getByRole("button", {name: "Show more"}).click();
    await page.waitForFunction(() => document.querySelectorAll(".al-tile").length === 240);
  });

  await step("typing iron plate finds iron-plate, and a category narrows the list", async () => {
    for (const text of ["iron plate", "IRON_PLATE", "plate iron"]) {
      await search.fill(text);
      await summary("2 matches in Test pack 1");
      await tile("iron-plate Item").locator("img").waitFor();
      await tile("iron-plate Recipe").waitFor();
    }
    await screenshot("items-search");
    await page.locator(".ant-select[aria-label=Category]").click();
    await page.getByTitle("Recipes (1)").click();
    await summary("1 match in Test pack 1");
    await search.fill("no such thing");
    await items.getByText("No recipes match “no such thing”.").waitFor();
    await screenshot("items-none");
    await page.locator(".ant-select[aria-label=Category]").click();
    await page.getByTitle("All", {exact: true}).click();
    await search.fill("iron plate");
    await summary("2 matches in Test pack 1");
  });

  await step("opening an item with the keyboard shows it larger, and closing returns to its tile", async () => {
    await tile("iron-plate Item").press("Enter");
    const image = dialog.getByRole("img", {name: "iron-plate icon"});
    await image.waitFor();
    assert.deepEqual([await fact("name"), await fact("category"), await fact("icon-size"), await fact("pack"), await fact("revision")],
      ["iron-plate", "Item", "64 × 64 px", "Test pack 1", f.provider.catalog(1).revision]);
    await opened();
    assert.ok((await image.boundingBox()).height > 180);
    await screenshot("item");
    await close();
    assert.ok(await tile("iron-plate Item").evaluate(button => button === document.activeElement));
  });

  await step("an item without a picture says so", async () => {
    await search.fill("holey");
    await tile("No picture holey Item").click();
    await dialog.getByText("This pack has no picture for this item.").waitFor();
    assert.equal(await fact("icon-size"), "Unknown");
    await screenshot("item-missing");
    await close();
  });

  await step("late replies cannot replace the latest search or item", async () => {
    const held = [];
    const hold = (matches, change = data => data) => {
      bridge = async data => {
        if (matches(data)) await new Promise(resolve => held.push(resolve));
        return direct(change(data));
      };
    };
    const waiting = async () => { while (!held.length) await page.waitForTimeout(20); };
    const release = async () => {
      held.shift()();
      await page.waitForTimeout(200);
    };
    hold(({search}) => search === "slow", data => data.search === "slow" ? {...data, search: "water"} : data);
    await search.fill("slow");
    await waiting();
    await search.fill("plate");
    await page.waitForTimeout(400);
    await release();
    await summary("3 matches in Test pack 1");
    assert.equal(await tile("water Fluid").count(), 0);
    hold(({items, action}) => action === "pictures" && items[0].name === "copper-plate");
    await tile("copper-plate Item").click();
    await waiting();
    await close();
    await tile("iron-plate Item").click();
    await dialog.getByRole("img", {name: "iron-plate icon"}).waitFor();
    const shown = await dialog.locator("img").getAttribute("src");
    await release();
    assert.equal(await fact("name"), "iron-plate");
    assert.equal(await dialog.locator("img").getAttribute("src"), shown);
    await close();
    bridge = direct;
  });

  await step("the files are the second view and each view keeps its place", async () => {
    await page.getByRole("tab", {name: "Items"}).press("ArrowRight");
    await page.keyboard.press("Enter");
    const files = page.getByRole("region", {name: "Files"});
    await files.waitFor();
    assert.equal(await items.isVisible(), false);
    await page.getByLabel("Search by path").fill("iron-plate.png");
    await files.getByText("2 matches", {exact: true}).waitFor();
    assert.equal(await files.locator("img").count(), 0);
    await screenshot("files");
    await page.getByRole("tab", {name: "Items"}).click();
    assert.equal(await search.inputValue(), "plate");
    await summary("3 matches in Test pack 1");
    await page.getByRole("tab", {name: "Files"}).click();
    await files.getByText("2 matches", {exact: true}).waitFor();
    await page.getByRole("tab", {name: "Items"}).click();
  });

  await step("an unreachable service explains missing pictures and they load on a retry", async () => {
    const publication = f.provider.catalog(1);
    f.http.close();
    await search.fill("part-39");
    await items.getByText("Some pictures couldn't be loaded").waitFor();
    await items.getByText(/could not reach the Asset Library/).waitFor();
    await tile("Couldn't load part-390 Item").click();
    await dialog.getByText("Couldn't load the picture").waitFor();
    await screenshot("items-unreachable");
    await close();
    assert.equal(f.provider.catalog(1), publication);
    await f.restart();
    await items.getByRole("button", {name: "Try again"}).click();
    await tile("part-390 Item").locator("img").waitFor();
    assert.equal(await items.getByText("Some pictures couldn't be loaded").count(), 0);
  });

  await step("a pack that changed is loaded again instead of showing old pictures", async () => {
    const old = f.provider.catalog(1).revision;
    // Somebody can click before the page has heard about the change.
    await page.evaluate(() => {
      const {receive} = window.connection, held = [];
      Object.assign(window.connection, {receive: (...event) => held.push(event), release() {
        window.connection.receive = receive;
        for (const event of held) receive(...event);
      }});
    });
    await search.fill("iron plate");
    await tile("iron-plate Item").locator("img").waitFor();
    await f.change(1);
    await f.available();
    await tile("iron-plate Item").click();
    await items.getByText("The pack changed, so its items were loaded again.").waitFor();
    await dialog.waitFor({state: "detached"});
    await tile("iron-plate Item").click();
    await dialog.getByRole("img").first().waitFor();
    assert.equal(await fact("revision"), f.provider.catalog(1).revision);
    assert.notEqual(await fact("revision"), old);
    await close();
    await page.evaluate(() => window.connection.release());
    await screenshot("items-changed");
  });

  await step("a pack in preparation and no pack are explained, and the items appear by themselves", async () => {
    const release = Promise.withResolvers();
    gate = release.promise;
    try {
      await f.change(2);
      // The page may notice the change first. Then the old tile is already gone.
      await tile("iron-plate Item").evaluateAll(([button]) => button?.click());
      await items.getByText("The pack is still being prepared.", {exact: false}).waitFor();
      await dialog.waitFor({state: "detached"});
      assert.equal(await tiles.count(), 0);
      await screenshot("items-resolving");
    } finally { release.resolve(); }
    await tile("iron-plate Item").locator("img").waitFor();
    await f.choose(null);
    await items.getByText("No default mod pack is set in Clusterio.").waitFor();
    assert.deepEqual([await tiles.count(), await page.getByRole("tab", {selected: true}).innerText()], [0, "Items"]);
    await screenshot("items-no-pack");
    await f.choose(1);
    await tile("iron-plate Item").locator("img").waitFor();
  });

  await step("a narrow window keeps the search, pictures and details usable", async () => {
    await page.setViewportSize({width: 390, height: 844});
    await search.fill("");
    await summary("407 in Test pack 1");
    const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is too wide");
    await fits();
    await page.waitForFunction(() => document.querySelectorAll(".al-tile img").length > 5);
    await page.screenshot({path: join(local, "items-narrow.png")});
    await search.fill("iron plate");
    await tile("iron-plate Recipe").click();
    await dialog.getByRole("img", {name: "iron-plate icon"}).waitFor();
    await opened();
    const box = await dialog.locator(".al-stage").boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390, JSON.stringify(box));
    await fits();
    await page.screenshot({path: join(local, "item-narrow.png")});
    await dialog.getByRole("button", {name: "Close"}).click();
    await dialog.waitFor({state: "detached"});
    await page.setViewportSize({width: 1440, height: 1000});
  });

  await step("a viewer who lost the permission sees no old items", async () => {
    bridge = () => { throw new Error("Permission denied"); };
    await page.evaluate(() => window.connection.allow([]));
    await items.getByText("You don't have permission to see these items").waitFor();
    assert.equal(await tiles.count(), 0);
    await screenshot("items-denied");
  });

  await step("the browser saw only the web server and never an address of the service", () => {
    assert.deepEqual([...origins], [url]);
    assert.ok(!JSON.stringify(replies).includes(new URL(f.http.url).host));
    assert.deepEqual(problems, []);
  });
});

test("every open page follows the controller while its clock stands still", {timeout: 60_000}, async t => {
  // Only the download needs the controller's timer. Anything else that waited for it would come too late for this test.
  const readMs = {busy: 100, idle: 60_000};
  const f = await packFixture(t, {readMs, items: {item: {item: ["iron-plate"]}, fluid: {fluid: ["water"]}, recipe: {recipe: ["iron-plate"]}}});
  await f.available();
  Object.assign(f.fields, {"controller.factorio_username": "engineer", "controller.factorio_token": "private-token"});
  const {fetch} = globalThis;
  let current = null;
  // Factorio.com is the only thing that isn't real.
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (url.endsWith("/account")) return Response.json({ok: true});
    if (url.endsWith("/clients") && options.method === "POST") return Response.json({});
    const reply = await fetch(url, options);
    return url.endsWith("/dashboard") ? Response.json({...await reply.json(), downloads: {blocked: null, account: false, current}}) : reply;
  });
  const {page: first, url, problems, step} = await openBrowser(t, "events-failure");
  const allowed = [ArtworkRequest, LibraryStatusRequest, ClientDownloadRequest].map(({permission}) => permission);
  // Every tab has its own connection to the controller. `sources` is the last list of files it got.
  async function visit(page, pack) {
    const {control} = f.open(), subscribe = subscriptions(page, control), tab = {page, sources: []};
    page.setDefaultTimeout(5_000);
    await page.exposeFunction("controllerSend", async (data, permission) => {
      if (permission === "subscribe") return subscribe(data);
      assert.equal(permission, ArtworkRequest.permission);
      const reply = await control.send(new ArtworkRequest(data));
      if (reply.sources) tab.sources = reply.sources.map(({name}) => name);
      return reply;
    });
    // Only a timer that starts after this can be stopped.
    await page.clock.install();
    await page.goto(url + "/asset-library?permissions=" + allowed.join(","));
    await page.getByText("3 in " + pack, {exact: true}).waitFor();
    await page.getByRole("img", {name: "This account works"}).waitFor();
    await page.clock.pauseAt(Date.now() + 60_000);
    return tab;
  }
  const another = () => first.context().browser().newPage();
  const tabs = [await visit(first, "Test pack 1"), await visit(await another(), "Test pack 1")];
  const everywhere = find => Promise.all(tabs.map(({page}) => find(page).waitFor()));
  const defaultRow = page => page.locator('tr[data-row="default"]');
  const manager = f.open().control;
  const useVersion = async version => {
    f.fields["asset_library.game_version"] = version;
    await f.hooks.controllerConfigFieldChanged.invoke("asset_library.game_version");
  };

  await step("a finished export", async () => {
    assert.deepEqual(await manager.send(new ExportRequest({packId: 2, version: "2.1.25"})), {});
    await everywhere(page => page.getByText("Earlier exports"));
  });

  await step("a download with its progress and each phase", async () => {
    await useVersion("2.1.26");
    await everywhere(page => defaultRow(page).getByRole("button", {name: "Download Factorio 2.1.26"}));
    const job = {version: "2.1.26", edition: "expansion", phase: "downloading", received: 100_000_000, total: 1_000_000_000, reason: null};
    current = job;
    assert.deepEqual(await manager.send(new ClientDownloadRequest({version: "2.1.26"})), {});
    await everywhere(page => page.getByText("Downloading · 100 MB of 1.00 GB"));
    current = {...job, received: 900_000_000};
    await everywhere(page => page.getByText("Downloading · 900 MB of 1.00 GB"));
    current = {...job, phase: "unpacking"};
    await everywhere(page => page.getByText("Unpacking"));
    current = null;
    await useVersion(null);
    await everywhere(page => page.getByText("3 in Test pack 1", {exact: true}));
  });

  await step("the default pack and its items", async () => {
    await f.choose(2);
    await everywhere(page => defaultRow(page).getByText("Test pack 2"));
    await everywhere(page => page.getByText("3 in Test pack 2", {exact: true}));
  });

  await step("the files", async () => {
    // The library can't announce a file yet, so the controller has to look soon.
    readMs.idle = 100;
    await f.hooks.modPacksUpdated.invoke([]);
    await importMod(f.service, {name: "extra", version: "1.0.0"}, {});
    for (const tab of tabs) await t.waitFor(() => assert.ok(tab.sources.includes("extra")), {timeout: 5_000});
  });

  await step("and a page that is opened later shows the same", async () => {
    tabs.push(await visit(await another(), "Test pack 2"));
    const texts = await Promise.all(tabs.map(({page}) => page.getByRole("region", {name: "Library status"}).innerText()));
    assert.match(texts[0], /Earlier exports/);
    assert.deepEqual(texts, [texts[0], texts[0], texts[0]]);
    assert.ok(tabs[2].sources.includes("extra"));
  });

  assert.deepEqual([problems, f.denied], [[], []]);
});
