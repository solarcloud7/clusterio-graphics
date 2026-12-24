import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {pipePictures} from "@solarcloud7/clusterio-asset-library/pipes";
import setupController from "../../packages/plugin/controller/index.js";
import {listen, openService} from "../../packages/service/src/index.js";
import {fixtureSources} from "../fixtures/open-chat-relay.mjs";
import {emitDump, image, installation} from "../fixtures/installation.mjs";
import {prototypes, scenario} from "../fixtures/lifecycle.mjs";

// A service with the generated mod of the Chat Relay contract.
export async function open(t, options) {
  const f = await installation(t);
  const {path, prototypes, categories} = await fixtureSources(f.dir, undefined, options);
  const bytes = await readFile(path);
  const sample = {name: "sample", version: "1.0.0", sha1: hash("sha1", bytes)};
  const subkeys = Object.entries(categories).map(([name, group]) =>
    ({name, values: Object.keys(group).map(name => ({name}))}));
  await writeFile(join(f.client, "doc-html/runtime-api.json"), JSON.stringify({
    application_version: f.game, defines: [{name: "prototypes", subkeys}],
  }));
  const service = await openService({directory: join(f.dir, "store"),
    run: (_, args, {cwd}) => emitDump(cwd, prototypes)});
  const http = await listen(service, {readToken: "reader", controllerToken: "controller"});
  const connection = AssetLibrary.connectService({url: http.url, token: "reader"});
  t.after(async () => { await connection.close(); await http.close(); await service.close(); });
  await service.importInstallation({game: f.game, directory: f.client, executable: f.executable});
  return {...f, path, prototypes, categories, bytes, sample, service, http, connection};
}

// Clusterio's logger. Only what needs attention is shown.
const logger = t => ({error: t.diagnostic.bind(t), warn: t.diagnostic.bind(t), audit() {}, info() {}});

// Only the parts of Clusterio's ModPack and controller that the plugin reads.
class Pack {
  static getBuiltinModNames() { return ["base"]; }
  settings = {startup: new Map()};
}

// The real plugin for that service. `context` is what Clusterio passes to a consumer beside it.
export async function openController(t, {dir, game, mods: [base], sample, http}, name = "asset_library") {
  const pack = Object.assign(new Pack(), {id: 1, factorioVersion: game,
    mods: new Map([base, sample].map(mod => [mod.name, {...mod, enabled: true}]))});
  const fields = {"controller.default_mod_pack_id": 1, "asset_library.service_url": http.url};
  const shutdown = [], handlers = new Map();
  const hook = listeners => ({attach: (_, fn) => listeners?.push(fn), detach() {}});
  const controller = {
    config: {get: key => fields[key]}, modPacks: new Map([[1, pack]]), instances: new Map(),
    handle: (message, handler) => handlers.set(message.name, handler),
    // Nobody has the plugin's page open here.
    subscriptions: {handle() {}, broadcast() {}},
    modStore: {modsDirectory: dir, getMod: () => sample},
    pluginInfos: [{name, controllerEntrypoint: "controller/index.js"}],
    hooks: {modPacksUpdated: hook(), controllerConfigFieldChanged: hook(), shutdown: hook(shutdown)},
  };
  const provider = await setupController({controller, plugin: {name}, logger: logger(t)},
    {token: "controller"});
  t.after(() => Promise.all(shutdown.map(fn => fn())));
  await t.waitFor(() => assert.ok(provider.catalog(1), JSON.stringify(provider.status(1))), {timeout: 5000});
  controller.loadedPlugins = new Set(controller.pluginInfos);
  const plugins = {checkEnabled: key => key === name, waitFor: async key => key === name ? provider : undefined};
  const context = {controller, plugins, logger: logger(t)};
  return {connection: await AssetLibrary.connect(context), context, provider, fields, rebuild: () => handlers.get("LibraryCommand")({action: "rebuild", packId: 1})};
}

// A service snapshot with one belt, one pipe, one tank and one locomotive. All use the same generated sheet.
export async function openBelts(t, {start = listen, connect = AssetLibrary.connectService} = {}) {
  const f = await scenario(t), filename = "__base__/belt.png";
  await writeFile(join(f.client, "data/base/belt.png"), image(Array.from({length: 40}, (_, i) => i), 2));
  const pictures = Object.fromEntries(pipePictures.map((name, x) => [name, {filename, size: 1, x: x % 2, y: x >> 1}]));
  const animation = {filename, size: 1, frame_count: 2, direction_count: 20};
  const tank = {type: "storage-tank", pictures: {picture: {sheets: [{filename, size: 1, frames: 2}]}}, fluid_box: {pipe_covers: {filename, size: 1, x: 1},
    pipe_connections: [{direction: 0, position: [-1, -1]}, {direction: 4, position: [1, 1]}]}};
  const turned = {rotated: {filename, size: 1, direction_count: 4, line_length: 2}};
  const locomotive = {type: "locomotive", name: "locomotive", joint_distance: 4, wheels: turned,
    pictures: {rotated: {layers: [turned.rotated, {...turned.rotated, filename: "__base__/none.png", apply_runtime_tint: true}]}}};
  const service = await openService({...f.options, run: (binary, args, {cwd}) => emitDump(cwd, {...prototypes(), pipe: {pipe: {pictures}}, "storage-tank": {"storage-tank": tank},
    locomotive: {locomotive, huge: {...locomotive, wheels: {rotated: {...turned.rotated, direction_count: 1e5}}}},
    "transport-belt": {"turbo-transport-belt": {speed: 0.125, belt_animation_set: {animation_set: animation}}, bare: {speed: 1}}})});
  const http = await start(service, {readToken: "read"});
  const client = connect({url: http.url, token: "read"});
  t.after(async () => { await client.close(); await http.close(); await service.close(); });
  await service.importInstallation(f.registration);
  await service.importMod(f.paint, [f.bytes]);
  await service.select("default", f.spec);
  return client.principal().snapshot();
}
