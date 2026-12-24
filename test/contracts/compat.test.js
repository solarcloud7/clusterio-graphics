import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import test from "node:test";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {createTestLibrary} from "@solarcloud7/clusterio-asset-library/testing";
import {listen, openService} from "../../packages/service/src/index.js";
import {fixtureSources} from "../fixtures/open-chat-relay.mjs";
import {image} from "../fixtures/installation.mjs";
import {item, scenario, signal, strip} from "../fixtures/lifecycle.mjs";
import {compile, exported} from "./compile.mjs";
import {controllerPlugin, entries, offlineTool, renderer} from "./released/consumer-0.8.0.mjs";
import {listen as listenOld} from "./released/service-0.9.0.js";
import {connectService as connectOld} from "./released/client-0.9.0.js";
import {open, openBelts, openController} from "./setup.mjs";

// What other people's programs rely on. If a test here fails, change the library and not the test.

const wanted = {
  instance: 20, icon: {type: "item", name: "iron-plate", category: "item", lookup: {category: "item", name: "iron-plate"}},
  signal: {type: "planet", name: "nauvis"}, categories: ["item", "space-location"],
};
const answers = {
  packId: 1, row: {category: "item", type: "item", name: "iron-plate", source: "enhanced"},
  sameDigest: true, sameIdentity: true, signal: "enhanced", listed: true, direct: [64, "enhanced", true, true], assigned: 64,
  absent: undefined, other: [], stale: "Stale asset snapshot", refreshed: 1, afterwards: [],
};

function check({game, mods, image: {width, height, source, digest, png}, ...rest}) {
  assert.deepEqual({width, height, source, png}, {width: 64, height: 64, source: "enhanced", png: "PNG"});
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.match(game, /^\d+\.\d+\.\d+$/);
  assert.ok(mods.includes("base"));
  assert.deepEqual(rest, answers);
}

for (const name of ["asset_library", "artwork_for_everyone"]) {
  test("a controller plugin written for 0.8.0 works with the plugin named " + name, async t => {
    const {context, rebuild, connection, provider} = await openController(t, await open(t), name);
    context.controller.instances.set(wanted.instance, {config: {get: () => undefined}});
    check(await controllerPlugin(context, {...wanted, async change() {
      t.mock.method(globalThis, "fetch", async () => Response.json({error: "Synthetic refusal"}, {status: 403}));
      await rebuild();
      await t.waitFor(() => assert.equal(provider.catalog(1), undefined));
    }}));
    await connection.close();
  });
}

test("the same plugin gets the same answers from the test kit", async () => {
  const kit = createTestLibrary({icons: [{type: "item", name: "iron-plate"}, {type: "planet", name: "nauvis"}]});
  kit.context.controller.instances.set(wanted.instance, {config: {get: () => undefined}});
  check(await controllerPlugin(kit.context, {...wanted, change: async () => kit.withdraw()}));
  assert.deepEqual(kit.warnings, []);
});

for (const [version, start] of [["now", listen], ["0.9.0", listenOld]]) test("a renderer written for 0.8.0 works with its own connection to the service of " + version, async t => {
  const f = await scenario(t);
  const service = await openService(f.options);
  const http = await start(service, {readToken: "read", adminToken: "admin"});
  t.after(async () => { await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  const {icon, ...result} = await renderer({url: http.url, token: "admin"}, {name: "clusterio.default", spec: f.spec,
    archive: {pin: f.paint, bytes: f.bytes}, item, sprite: signal, original: strip});
  assert.deepEqual(icon.slice(0, 5), ["icon", "iron-plate", "item", 64, 0]);
  assert.equal(icon[5].png, "PNG");
  const {length} = image([80, 120]);
  assert.deepEqual(result, {
    before: ["unselected", ["archive"], "paint"],
    selected: ["ready", 7, true, 0, true, true, "complete", ["renderer"]],
    snapshot: [true, true, true, 7, true, true],
    layered: [3, 3, "shadow", 0, "__base__/shadow.png", 64, 64, 1, [1, 1, 1, 1], 1, [0, 0], "elevated-rail-stone-path"],
    original: [2, length, length],
    lookups: [1, 1, 3, 3, 1, 1, 3, 2, 3, 3, 1],
    saved: [true, 1, 1, 3, 3, 3, 2, 1],
    board: [1, "verified", true, true],
    names: ["clusterio.default"], counted: ["downloads", "hits", "imageBytes", "joined", "requests"],
    changed: [true, "incomplete", false, [["renderer", true, "never-heard-of-it", 1]]],
    refused: Array(2).fill([true, 401, "Authentication required"]),
    withdrawn: false, removed: "unselected", account: ["function", "function", "function"], errors: [],
  });
});

test("a client of 0.9.0 and a service of 0.9.0 keep their belts and pipes, and vehicles need a newer service", async t => {
  for (const options of [{connect: connectOld}, {start: listenOld}]) {
    const snapshot = await openBelts(t, options);
    assert.deepEqual((await snapshot.getBelts()).rows.map(belt => belt.name), ["turbo-transport-belt"]);
    assert.deepEqual((await snapshot.getPipes()).rows.map(pipe => pipe.name), ["pipe"]);
    if (options.start) await assert.rejects(snapshot.getVehicles(), {code: "INCOMPATIBLE_SERVICE", message: /does not support vehicles/});
  }
});

test("an offline tool written for 0.8.0 builds and reads a catalog", async t => {
  const f = await scenario(t);
  const {path, prototypes, categories} = await fixtureSources(f.dir);
  const sources = await AssetLibrary.openSources({sample: path});
  const {length} = await (await sources.getTexture("__sample__/plate.png")).toPNG();
  await sources.close();
  assert.deepEqual(await offlineTool({directory: join(f.dir, "catalog"), packId: 42, revision: "a1", roots: {sample: path},
    texture: "__sample__/plate.png", prototypes, defines: {prototypes: categories}, icon: {type: "item", name: "iron-plate"}}), {
    icon: 64, texture: [64, "original", length],
    absent: undefined, others: ["function", "function", "function"],
  });
});

test("every entry point of 0.8.0 still exports the same names", async () => {
  for (const [entry, names] of Object.entries(entries)) {
    const now = Object.keys(await import(entry));
    assert.deepEqual(names.filter(name => !now.includes(name)), [], entry);
  }
});

// The compiler ignores a new required option when it only compares two types. A call of the function shows it.
test("a TypeScript program written for 0.8.0 compiles with the types of then and now", async () => {
  const source = (await readFile(new URL("released/program-0.8.0.mts", import.meta.url), "utf8")).replaceAll("\r\n", "\n");
  const then = source.replace(/"@solarcloud7\/clusterio-asset-library(\/rails)?(\/\w+)?"/g,
    (_, rails = "", file = "/index") => `"./released/types${rails}${file}.js"`);
  assert.doesNotMatch(then, /@solarcloud7/);
  for (const program of [then, source]) assert.deepEqual(compile(program.split("\n")), []);
  for (const entry of ["index", "client/remote", "rails/index", "rails/elevated", "rails/signals"]) {
    const types = await readFile(new URL("released/types/" + entry + ".d.ts", import.meta.url), "utf8");
    const names = Array.from(types.matchAll(/^(?:  (?:static )?|export function )(\w+)(?:<\w+>)?\(/gm), ([, name]) => name);
    assert.ok(names.length > 2, entry);
    assert.deepEqual(names.filter(name => !new RegExp("\\b" + name + "\\(").test(source)), [], entry);
  }
});

test("programs and test doubles compiled with the types of 0.8.0 still compile", () => {
  const root = "@solarcloud7/clusterio-asset-library", lines = [], names = [];
  // Added since, and never optional. A double of a service snapshot or of a service client needs them too.
  lines.push(`declare module "./released/types/client/remote.js" { interface ServiceSnapshot
    extends Pick<import("${root}").ServiceSnapshot, "getBelts" | "getPipes" | "getVehicles" | "getMachines"> {} interface AssetService
    extends Pick<import("${root}").AssetService, "onChange"> {} }`.replaceAll("\n", ""));
  // An optional member could vanish without breaking either assignment, so compare the names as well.
  lines.push("type Fits<Given extends Wanted, Wanted> = Given;", "type Lost<Then, Now> = Exclude<keyof Then, keyof Now>;");
  for (const [i, entry] of ["index", "rails/index", "rails/elevated", "rails/signals"].entries()) {
    const now = JSON.stringify(entry === "index" ? root : root + "/" + entry.replace("/index", "")), then = `"./released/types/${entry}.js"`;
    for (const {name, type, parameters} of exported(join(import.meta.dirname, "released/types", entry + ".d.ts"))) {
      const given = parameters ? "<" + Array(parameters).fill("any") + ">" : "";
      const pick = from => type && name !== "AssetLibrary" ? `import(${from}).${name}${given}` : `Omit<typeof import(${from}).${name}, "prototype">`;
      const id = "Check" + i + name;
      names[lines.length] = entry + " " + name;
      lines.push(`export type ${id} = [Fits<${pick(now)}, ${pick(then)}>, Fits<${pick(then)}, ${pick(now)}>]; `
        + `export const kept${id}: [Lost<${pick(then)}, ${pick(now)}>] extends [never] ? true : never = true;`);
    }
  }
  assert.ok(names.filter(Boolean).length > 60);
  assert.deepEqual(compile(lines).map(({line, message}) => names[line] + ": " + message), []);
});
