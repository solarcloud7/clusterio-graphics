// Run directly: node packages/plugin/test/dashboard.mjs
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
import {ArtworkRequest} from "../index.js";
import {artworkFixture} from "./artwork-fixture.mjs";
import {buildSite, local, serve} from "./dashboard-site.mjs";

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

test("browse retained originals in Clusterio with evidence for every read", {timeout: 60_000}, async t => {
  const {control, service, http, directory, fields, hooks} = await artworkFixture(t);
  const output = await mkdtemp(join(tmpdir(), "dashboard-test-"));
  t.after(() => rm(output, {recursive: true, force: true, maxRetries: 4}));
  await mkdir(local, {recursive: true});
  await rm(join(local, "failure.png"), {force: true});
  const launching = chromium.launch();
  t.after(async () => (await launching).close());
  const [site, browser] = await Promise.all([buildSite(output), launching]);
  const url = await serve(t, site);
  const page = await browser.newPage({viewport: {width: 1440, height: 1000}});
  page.setDefaultTimeout(5_000);

  const problems = [], origins = new Set(), requests = [], asked = new Set();
  page.on("pageerror", error => problems.push(error.stack));
  page.on("console", message => { if (message.type() === "error") problems.push(message.text()); });
  page.on("request", request => { if (/^http/.test(request.url())) origins.add(new URL(request.url()).origin); });
  const direct = data => control.send(new ArtworkRequest(data));
  let bridge = direct;
  await page.exposeFunction("controllerSend", (data, permission) => {
    requests.push(data);
    asked.add(permission);
    return bridge(data);
  });

  const evidence = page.getByRole("region", {name: "Evidence for the latest read"});
  const files = page.getByRole("region", {name: "Files"});
  const image = page.getByRole("region", {name: "Image preview"}).locator("img");
  const search = page.getByLabel("Search by path");
  const again = page.getByRole("button", {name: "Fetch again"});
  const refresh = page.getByRole("button", {name: "Refresh", exact: true});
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
  const screenshot = name => page.screenshot({path: join(local, name + ".png"), fullPage: true});
  const connect = async value => {
    fields["graphics.service_url"] = value;
    await hooks.controllerConfigFieldChanged.invoke("graphics.service_url");
  };
  const clean = {reads: "passed 1", definitionRuns: "passed 0", decodes: "passed 0", transforms: "passed 0",
    integrity: "passed Yes", recheck: "passed Yes", display: "passed Yes"};
  const sheetBytes = sheet(1024, 512), sha256 = hash("sha256", sheetBytes);
  const object = join(directory, "objects", sha256.slice(0, 2), sha256);

  // Every step continues from the page the last one left, so stop at a failure.
  let failed = false;
  const step = (name, run) => t.test(name, async context => {
    if (failed) return context.skip("An earlier step failed");
    try { await run(); }
    catch (error) {
      failed = true;
      await screenshot("failure").catch(() => {});
      if (problems.length) context.diagnostic(problems.join("\n").slice(0, 2000));
      throw error;
    }
  });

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
    await page.getByText("Configure the Asset Library URL and controller token.").waitFor();
    assert.equal(await page.locator(".al-page .ant-spin").count(), 0);
    await screenshot("unconfigured");
    await connect(http.url);
    await refresh.click();
    await page.getByText("No artwork has been imported yet.").waitFor();
    assert.equal(await page.getByText("Couldn't load sources").count(), 0);
  });

  await step("browsing folders reads metadata only", async () => {
    const tiles = Object.fromEntries(Array.from({length: 450}, (_, i) =>
      ["graphics/tiles/tile-" + String(i).padStart(3, "0") + ".png", sheet(8, 8)]));
    await importMod(service, mod, {"graphics/entity/signal/signal-sheet.png": sheetBytes, "graphics/broken.png": "bad", ...tiles});
    await importMod(service, {...mod, version: "1.1.0"}, {"graphics/new.png": sheet(64, 64)});
    await importMod(service, {name: "rails", version: "2.0.0"}, {});
    await refresh.click();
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
    assert.ok(requests.every(({action}) => action === "sources" || action === "list"));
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
    await screenshot("passed");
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
    await screenshot("untested");
    bridge = report(reply => { reply.work = {...reply.work, decodes: 2}; });
    await again.click();
    await verdict("failed", 4);
    assert.deepEqual(await checks(), {...clean, decodes: "failed 2"});
    assert.ok(await image.isVisible());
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
    await page.waitForFunction(() => document.querySelector(".al-evidence").getBoundingClientRect().top < innerHeight / 2);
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
    await refresh.click();
    await page.getByText("Couldn't load sources").waitFor();
    await again.click();
    await verdict("failed");
    assert.equal(await image.count(), 0);
    await screenshot("unavailable");
    await connect(http.url);
    await refresh.click();
    await page.getByText("Couldn't load sources").waitFor({state: "detached"});
    await again.click();
    await verdict("passed");
  });

  await step("an installation is a separate source", async () => {
    const {client, game, executable} = await installation(t);
    await service.importInstallation({game, directory: client, executable});
    await refresh.click();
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
    assert.deepEqual([...asked], [ArtworkRequest.permission], "A viewer who can only browse asked for the library status");
    assert.deepEqual(problems, []);
    assert.deepEqual(service.list(), []);
  });
});
