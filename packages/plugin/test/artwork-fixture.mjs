import assert from "node:assert/strict";
import {once} from "node:events";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {AsyncHook, ModPack, ModStore} from "@clusterio/lib";
import {PNG} from "pngjs";
import {emitDump} from "../../../test/fixtures/installation.mjs";
import {scenario} from "../../../test/fixtures/lifecycle.mjs";
import {listen, openService} from "../../service/src/index.js";
import setupController from "../controller/index.js";
import {plugin} from "../index.js";
import {cluster} from "./cluster.mjs";

// Clusterio's levels. `log` holds every line as its level and text, and `warnings` only the texts of those.
export function recorder() {
  const log = [], warnings = [];
  const logger = Object.fromEntries(["error", "warn", "audit", "info", "verbose"].map(level => [level, text => {
    log.push([level, text]);
    if (level === "warn") warnings.push(text);
  }]));
  return {log, warnings, logger};
}

// Longer than any test. With this, only an event can bring a change: nothing is tried again, nobody looks at the disk,
// and the library's client doesn't ask by itself.
const never = 3_600_000;
export const still = Object.freeze({timers: {retryMs: never, listRetryMs: never, pollMs: never}, library: {watchMs: never}});

// The parts of factorio.com that a download needs. Every account works. `send` gives the next piece of the only file.
export async function factorioSite(t, size) {
  let file;
  const server = createServer((request, response) => {
    if (request.url.startsWith("/download/sha256sums/")) {
      return response.end(["win_2.1.26.zip", "linux_2.1.26.tar.xz"].map(name => "0".repeat(64) + "  factorio-space-age_" + name + "\n").join(""));
    }
    response.writeHead(200, {"content-type": "application/octet-stream", "content-length": size});
    // A test of the account asks for one byte only.
    if (request.headers.range) return void response.flushHeaders();
    file = response;
    response.flushHeaders();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return {url: "http://127.0.0.1:" + server.address().port,
    send(bytes) { file?.write(Buffer.alloc(bytes)); }};
}

export async function artworkFixture(t, {run = assert.fail, register, modPacks = new Map(), modStore, fields: extra, timers, library} = {}) {
  const directory = await mkdtemp(join(tmpdir(), "artwork-test-")), clientRoot = join(directory, "clients");
  await mkdir(clientRoot);
  const service = await openService({directory, run, clientRoot, ...library});
  await register?.(service);
  const credentials = {readToken: "reader", controllerToken: "controller"};
  let http = await listen(service, credentials);
  const port = Number(new URL(http.url).port);
  const {open, denied, handlers, controller: links} = cluster(), {control, link, status} = open();
  const fields = {"asset_library.service_url": http.url, ...extra};
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "modsUpdated", "shutdown"]
    .map(key => [key, new AsyncHook()]));
  const controller = {
    ...links, hooks, config: {get: key => fields[key]}, modPacks, modStore,
    sendTo() { assert.fail("Unexpected host access"); },
  };
  t.after(async () => {
    await hooks.shutdown.invoke();
    await http.close();
    await service.close();
    await rm(directory, {recursive: true, force: true, maxRetries: 4});
  });
  const {log, warnings, logger} = recorder();
  const provider = await setupController({controller, plugin, logger}, {token: "controller", ...timers});
  return {control, link, status, open, denied, handlers, service, http, directory, fields, hooks, controller, provider, log, warnings,
    async restart() { http = await listen(service, {...credentials, port}); }};
}

// A visibly different generated icon for every seed.
export function icon(seed, side = 64) {
  const png = new PNG({width: side, height: side});
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const inside = (x - side / 2) ** 2 + (y - side / 2) ** 2 < (side * 0.45) ** 2;
    png.data.set([seed * 37 % 256, x * 255 / side, seed * 91 % 256, inside ? 255 : 0], (y * side + x) * 4);
  }
  return PNG.sync.write(png);
}

// The controller's default pack, resolved from generated icons. Each entry in items is a category's
// types and names. A name in absent declares a picture that doesn't exist.
export async function packFixture(t, {items, absent = [], hold = () => {}, ...options}) {
  const f = await scenario(t);
  const base = join(f.client, "data/base");
  const runtime = join(f.client, "doc-html/runtime-api.json");
  const api = JSON.parse(await readFile(runtime));
  const {subkeys} = api.defines.find(({name}) => name === "prototypes");
  const prototypes = {};
  let seed = 0;
  for (const [category, types] of Object.entries(items)) {
    let group = subkeys.find(({name}) => name === category);
    if (!group) subkeys.push(group = {name: category, values: []});
    for (const [type, names] of Object.entries(types)) {
      if (!group.values.some(({name}) => name === type)) group.values.push({name: type});
      prototypes[type] = {};
      for (const name of names) {
        const file = "graphics/icons/" + type + "-" + name + ".png";
        prototypes[type][name] = {icon: "__base__/" + file};
        if (!absent.includes(name)) await writeFile(join(base, file), icon(++seed));
      }
    }
  }
  await writeFile(runtime, JSON.stringify(api));
  const pack = id => {
    const value = Object.assign(new ModPack(), {id, name: "Test pack " + id, factorioVersion: f.game});
    value.mods.set("base", {name: "base", version: f.game, enabled: true});
    value.mods.set("quality", {name: "quality", version: f.game, enabled: true});
    // Clusterio lists it like this. The generated game doesn't have it.
    value.mods.set("recycler", {name: "recycler", version: f.game, enabled: false});
    value.mods.set("paint", {...f.paint, enabled: true});
    return value;
  };
  const packs = new Map([[1, pack(1)], [2, pack(2)]]);
  const fixture = await artworkFixture(t, {
    async run(binary, args, {cwd}) {
      await hold();
      await emitDump(cwd, prototypes);
    },
    register: service => service.importInstallation(f.registration),
    modPacks: packs, modStore: new ModStore(f.dir, new Map([["paint_1.0.0.zip", f.paint]])),
    fields: {"controller.default_mod_pack_id": 1}, ...options,
  });
  const {fields, hooks, provider} = fixture;
  return {...fixture, packs, pack: packs.get(1), registration: f.registration,
    async choose(id) {
      fields["controller.default_mod_pack_id"] = id;
      await hooks.controllerConfigFieldChanged.invoke("controller.default_mod_pack_id");
    },
    // Changed startup settings give the same icons under another revision.
    async change(value) {
      packs.get(1).settings.startup.set("option", {value});
      await hooks.modPacksUpdated.invoke([packs.get(1)]);
    },
    available: (id = 1) => t.waitFor(() => assert.ok(provider.catalog(id), JSON.stringify(provider.status(id))), {timeout: 5000}),
  };
}
