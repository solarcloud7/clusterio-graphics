// Run all browser tests: pnpm run test:browser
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
  const served = new Set();
  await page.route("**/*", async route => {
    const {pathname} = new URL(route.request().url());
    if (!/^\/\w+\/[\w-]+\.js$/.test(pathname)) return route.abort();
    served.add(pathname);
    return route.fulfill({body: await readFile(new URL(".." + pathname, import.meta.url)), contentType: "text/javascript",
      headers: {"Access-Control-Allow-Origin": "*"}});
  });
  const prototype = {graphics_set: {working_visualisations: [{always_draw: true, west_position: [0.5, 0],
    west_animation: {filename: "test.png", size: 2, frame_count: 2, frame_sequence: [2, 1]}}]}};
  const options = {direction: 12, pixelsPerTile: 32};
  const actual = await page.evaluate(async ({prototype, options}) => {
    const {machinePicture} = await import("https://offline.invalid/machines/index.js");
    const picture = machinePicture(prototype, options);
    const sheet = new OffscreenCanvas(4, 2);
    const ctx = sheet.getContext("2d");
    ctx.fillStyle = "#225588";
    ctx.fillRect(2, 0, 2, 2);
    const out = new OffscreenCanvas(32, 32).getContext("2d");
    for (const {x, y, width, height, region: r} of picture.layers) {
      out.drawImage(sheet, r.left, r.top, r.width, r.height, x, y + 16, width, height);
    }
    return {picture: JSON.parse(JSON.stringify(picture)), pixel: [...out.getImageData(15, 15, 1, 1).data]};
  }, {prototype, options});
  // The README names these files, for applications without a bundler.
  assert.deepEqual([...served].filter(path => !path.startsWith("/machines/")).sort(), ["/images/layers.js", "/pipes/index.js"]);
  // The browser returns its values as JSON, which has no undefined.
  assert.deepEqual(actual.picture, JSON.parse(JSON.stringify(machinePicture(prototype, options))));
  assert.deepEqual(actual.pixel, [34, 85, 136, 255]);
});
