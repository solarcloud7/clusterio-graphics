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

test("an offline page switches fence modes without changing ramp buffers", {timeout: 30_000}, async t => {
  const source = await readFile(new URL("../rails/elevated.js", import.meta.url), "utf8");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.context().setOffline(true);
  const result = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], {type: "text/javascript"}));
    const {fenceSections, rampFenceEnd, selectTransition} = await import(url);
    URL.revokeObjectURL(url);
    const ramp = {type: "rail-ramp", front: [1], back: [3], path: [], upper: [],
      fences: {2: {object: [2], high: []}, 4: {object: [4], high: []}}};
    const links = [true, true];
    return [undefined, {mode: "first-draw", earlier: [true, false]}, {mode: "settled"}].map(view => {
      const {front, back, object} = selectTransition(ramp, links, view);
      return [front, back, object, rampFenceEnd(links, view),
        fenceSections("elevated-straight-rail", 0, links, () => false, view)];
    });
  }, source);
  const settled = [[], [], [2], 2, [["body"], ["body"]]];
  assert.deepEqual(result, [settled, [[], [], [4], 4, [["end"], ["end"]]], settled]);
});

test("an offline page builds and reads regular and chain signal tables", {timeout: 30_000}, async t => {
  const source = await readFile(new URL("../rails/signals.js", import.meta.url), "utf8");
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.context().setOffline(true);
  const result = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], {type: "text/javascript"}));
    const {signalSites, signalAlignment, signalPictures, selectSignal} = await import(url);
    URL.revokeObjectURL(url);
    const alignment = Array(192).fill(0);
    const results = [];
    for (const layer of [0, 1]) {
      const type = layer ? "rail-chain-signal" : "rail-signal";
      const set = {
        structure: {filename: "head.png", frame_count: 4},
        structure_render_layer: layer ? "elevated-rail-stone-path" : "floor-mechanics",
        signal_color_to_structure_frame_index: {red: 2, yellow: 0, green: 1, blue: 3},
        structure_align_to_animation_index: alignment,
        rail_piece: {
          sprites: {filename: "metal.png", frame_count: 1}, align_to_frame_index: alignment,
          render_layer: layer ? "elevated-rail-stone-path-lower" : "rail-chain-signal-metal",
        },
      };
      const prototype = {[layer ? "elevated_picture_set" : "ground_picture_set"]: set};
      const table = JSON.parse(JSON.stringify(await signalPictures(type, prototype, layer, d => d.index)));
      const [site] = signalSites([[0, -1, 0, layer], [0, 1, 8, layer]]);
      const state = {...site, turns: [site.turn], color: layer ? "blue" : "yellow"};
      results.push(signalAlignment(state), selectSignal(table, state),
        selectSignal(table, {...state, turns: undefined}) === undefined);
    }
    return results;
  }, source);
  const alignment = {alignmentOffset0: 6, alignmentIndex0: 6};
  assert.deepEqual(result, [
    alignment, {"rail-chain-signal-metal": [0], "floor-mechanics": [0]}, true,
    alignment, {"elevated-rail-stone-path-lower": [0], "elevated-rail-stone-path": [3]}, true,
  ]);
});
