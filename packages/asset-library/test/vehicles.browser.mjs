// Run all browser tests: pnpm run test:browser
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createRequire} from "node:module";
import test from "node:test";
import {rampWheels, vehiclePicture} from "@solarcloud7/clusterio-asset-library/vehicles";

const {chromium} = createRequire(new URL("../../plugin/package.json", import.meta.url))("playwright");

// Browsers and Node calculate a sine or an angle with another last digit.
const rounded = value => JSON.parse(JSON.stringify(value, (key, v) => typeof v === "number" ? Number(v.toFixed(9)) : v));

test("an offline browser draws a wagon from generated sheets where Node places it", async t => {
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
  const sheet = (id, direction_count) => ({filename: id, size: 32, direction_count});
  const prototype = {joint_distance: 4, wheels: {rotated: sheet("wheel", 4), sloped: sheet("ramp-wheel", 160)},
    pictures: {rotated: sheet("body", 4), sloped: sheet("ramp-body", 160)}};
  const at = {orientation: 0.25, slope: 0.284154, height: 1.933801};
  const actual = await page.evaluate(async ({prototype, at}) => {
    const {rampWheels, vehiclePicture} = await import("https://offline.invalid/vehicles/index.js");
    const wheels = rampWheels(prototype, at), level = vehiclePicture(prototype, {orientation: 0.25});
    // Each cell of a sheet has its own shade, and each sheet its own color.
    const color = {wheel: [200, 0], body: [0, 200]}, sheets = {};
    for (const id of ["wheel", "body"]) {
      const ctx = (sheets[id] = new OffscreenCanvas(128, 32)).getContext("2d");
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = "rgb(" + [...color[id], i * 50].join() + ")";
        ctx.fillRect(i * 32, 0, 32, 32);
      }
    }
    const {width, height, anchorX, anchorY} = level.bounds, out = new OffscreenCanvas(width, height).getContext("2d");
    for (const {filename, x, y, width: w, height: h, region: r} of level.layers) {
      out.drawImage(sheets[filename], r.left, r.top, r.width, r.height, anchorX + x, anchorY + y, w, h);
    }
    const pixel = x => [...out.getImageData(anchorX + x, anchorY, 1, 1).data];
    return {wheels, level, pixels: [128, -128, 0].map(pixel)};
  }, {prototype, at});
  // The README names these files, for applications without a bundler.
  assert.deepEqual([...served].filter(path => !/^\/(vehicles|machines)\//.test(path)).sort(), ["/images/layers.js", "/pipes/index.js"]);
  assert.deepEqual(actual.pixels, [[200, 0, 150, 255], [200, 0, 50, 255], [0, 200, 50, 255]]);
  assert.deepEqual(rounded(actual.level), rounded(vehiclePicture(prototype, {orientation: 0.25})));
  assert.deepEqual(rounded(actual.wheels), rounded(rampWheels(prototype, at)));
});
