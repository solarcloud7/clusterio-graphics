// Run with node packages/asset-library/test/machines-browser.mjs after installing the plugin test browser.
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import test from "node:test";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

const {chromium} = createRequire(new URL("../../plugin/package.json", import.meta.url))("playwright");

test("an offline browser places the selected cell from a generated sheet exactly as Node does", async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.context().setOffline(true);
  const modules = new Map();
  for (const file of ["index", "extras", "direct", "special", "assemblies"]) {
    modules.set("/" + file + ".js", await readFile(new URL("../machines/" + file + ".js", import.meta.url)));
  }
  await page.route("**/*", route => {
    const source = modules.get(new URL(route.request().url()).pathname);
    return source ? route.fulfill({body: source, contentType: "text/javascript",
      headers: {"Access-Control-Allow-Origin": "*"}}) : route.abort();
  });
  const prototype = {graphics_set: {working_visualisations: [{always_draw: true, west_position: [0.5, 0],
    west_animation: {filename: "test.png", size: 2, frame_count: 2, frame_sequence: [2, 1]}}]}};
  const options = {direction: 12, resolution: 1};
  const actual = await page.evaluate(async ({prototype, options}) => {
    const {machinePicture} = await import("https://offline.invalid/index.js");
    const picture = machinePicture(prototype, options);
    const sheet = new OffscreenCanvas(4, 2);
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#225588";
    ctx.fillRect(2, 0, 2, 2);
    const out = new OffscreenCanvas(32, 32).getContext("2d");
    for (const {x, y, width, height, rect: r} of picture.layers) {
      out.drawImage(sheet, r.x, r.y, r.width, r.height, x, y + 16, width, height);
    }
    return {picture, pixel: [...out.getImageData(15, 15, 1, 1).data]};
  }, {prototype, options});
  assert.deepEqual(actual.picture, machinePicture(prototype, options));
  assert.deepEqual(actual.pixel, [34, 85, 136, 255]);
});
