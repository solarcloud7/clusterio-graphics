import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import setupController from "../../packages/plugin/controller/index.js";
import {listen, openService} from "../../packages/service/src/index.js";
import {fixtureSources} from "../fixtures/open-chat-relay.mjs";
import {emitDump, installation} from "../fixtures/installation.mjs";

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
    modStore: {modsDirectory: dir, getMod: () => sample},
    pluginInfos: [{name, controllerEntrypoint: "controller/index.js"}],
    hooks: {modPacksUpdated: hook(), controllerConfigFieldChanged: hook(), shutdown: hook(shutdown)},
  };
  const provider = await setupController({controller, plugin: {name}, logger: {warn: t.diagnostic.bind(t)}},
    {token: "controller"});
  t.after(() => Promise.all(shutdown.map(fn => fn())));
  await t.waitFor(() => assert.ok(provider.catalog(1), JSON.stringify(provider.status(1))), {timeout: 5000});
  controller.loadedPlugins = new Set(controller.pluginInfos);
  const plugins = {checkEnabled: key => key === name, waitFor: async key => key === name ? provider : undefined};
  const context = {controller, plugins, logger: {warn: t.diagnostic.bind(t)}};
  return {connection: await AssetLibrary.connect(context), context, provider, fields, rebuild: () => handlers.get("LibraryCommand")({action: "rebuild", packId: 1})};
}
