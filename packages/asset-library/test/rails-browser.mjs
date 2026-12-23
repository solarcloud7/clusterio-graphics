// Run directly: node packages/asset-library/test/rails-browser.mjs
// Install its browser once, from packages/plugin: npx playwright install --only-shell chromium
import assert from "node:assert/strict";
import {once} from "node:events";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import test from "node:test";
import * as rails from "../rails/index.js";

const {chromium} = createRequire(new URL("../../plugin/package.json", import.meta.url))("playwright");
const types = ["straight-rail", "half-diagonal-rail", "curved-rail-a", "curved-rail-b"];
const pack = (revision, prototypeChecksum, firstId) => ({
  revision: revision.repeat(64), build: 88022, prototypeChecksum, definitionIdentity: {build: 88022, prototypeChecksum},
  ruleVersion: rails.ruleVersion, gaps: [], rows: types.flatMap((type, i) => [0, 2, 4, 6, 8, 10, 12, 14].map(direction => ({
    type, name: type, direction, bodyDirection: i < 2 ? direction % 8 : direction, prototypeId1: firstId + i,
    count: i > 1 ? 4 : i === 0 && direction % 4 === 0 ? 8 : 3,
  }))),
});

// Runs unchanged in both Node and the page, with only its arguments in scope.
function run({groundColumns, profileGap, ruleVersion, uniformColumns}, profiles) {
  const [{rows: [rail]}] = profiles, digits = [];
  for (let i = 0; i < 48 * 48; i++) for (const {type, name, direction} of profiles[0].rows) for (const profile of profiles) {
    const at = {type, name, direction, x: -170032 + i % 48 * 7.25, y: 240064 - Math.floor(i / 48) * 9};
    digits.push(Object.values(groundColumns(profile, at).columns1).join(""));
  }
  return {digits: digits.join(""), ruleVersion, uniform: uniformColumns(3),
    selected: profiles.map(profile => groundColumns(profile, {...rail, x: -47, y: -47})),
    limits: [-8388608, 8388607.99609375].map(x => groundColumns(profiles[0], {...rail, x, y: x})),
    gaps: [profileGap(undefined), profileGap({...profiles[0], ruleVersion: 0}),
      ...[0.1, 8388608, "0"].map(x => groundColumns(profiles[0], {...rail, x, y: 0}))]};
}

test("a static page selects the same columns as Node after losing its network", {timeout: 30_000}, async t => {
  const profiles = [pack("a", "4281504388", 34), pack("b", "1359123014", 46)];
  const files = {
    "/": ["text/html", "<!doctype html><title>Rails</title>"],
    "/vendor/rails.js": ["text/javascript", await readFile(new URL("../rails/index.js", import.meta.url))],
    "/profiles.json": ["application/json", JSON.stringify(profiles)],
  };
  const server = createServer(({url}, response) => {
    const [type, body] = files[url] ?? [];
    response.writeHead(type ? 200 : 404, {"content-type": type ?? "text/plain"});
    response.end(body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const site = "http://127.0.0.1:" + server.address().port;
  const browser = await chromium.launch();
  t.after(() => browser.close());

  const page = await browser.newPage(), requests = [], problems = [];
  page.on("pageerror", error => problems.push(error.stack));
  await page.route("**/*", route => {
    const {origin, pathname} = new URL(route.request().url());
    requests.push(origin === site ? pathname : route.request().url());
    return origin === site ? route.continue() : route.abort();
  });
  await page.goto(site);
  await page.evaluate(async () => {
    [globalThis.rails, globalThis.profiles] = await Promise.all([
      import("/vendor/rails.js"), fetch("/profiles.json").then(response => response.json())]);
  });
  await page.context().setOffline(true);
  assert.equal(await page.evaluate(() => typeof Buffer + typeof process), "undefinedundefined");
  const result = await page.evaluate(`(${run})(rails, profiles)`);

  assert.equal(result.digits.length, 48 * 48 * 32 * 2 * 5);
  assert.deepEqual(result, run(rails, profiles));
  assert.deepEqual(result.selected.map(({columns1}) => Object.values(columns1)), [[6, 1, 7, 6, 6], [4, 6, 8, 4, 4]]);
  // The browser may also ask its own site for an icon.
  assert.deepEqual(requests.filter(path => path !== "/favicon.ico").sort(), ["/", "/profiles.json", "/vendor/rails.js"]);
  assert.deepEqual(problems, []);
});
