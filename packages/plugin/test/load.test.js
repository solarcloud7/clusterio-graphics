import {test} from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import * as lib from "@clusterio/lib";
import {selectionName} from "../controller/library.js";
import {AccountCheckRequest, ArtworkChangedEvent, ArtworkRequest, ClientDownloadRequest, ExportRequest, GameFolderRequest, LibraryCommand, LibraryStatusEvent,
  LibraryStatusRequest, plugin} from "../index.js";

test("Clusterio discovers controller and ctl entries with opt-in configuration", async () => {
  const infos = await lib.loadPluginInfos(new Map([["asset_library", resolve(import.meta.dirname, "..")]]));
  assert.equal(infos.length, 1);
  assert.equal(infos[0].name, "asset_library");
  assert.equal(infos[0].title, "Clusterio Asset Library");
  lib.addPluginConfigFields(infos);
  lib.registerPluginMessages(infos);
  lib.registerPluginPermissions(infos);
  const controllerConfig = new lib.ControllerConfig("controller");
  assert.equal(infos[0].hostEntrypoint, undefined);
  assert.equal(infos[0].webEntrypoint, "./web");
  assert.ok(infos[0].routes.includes("/asset-library"));
  assert.equal(controllerConfig.get("asset_library.service_url"), null);
  assert.equal(controllerConfig.get("asset_library.game_version"), null);
  assert.equal(controllerConfig.get("asset_library.run_library"), true);
  assert.deepEqual(controllerConfig.get("asset_library.instance_artwork"), {});
  controllerConfig.set("asset_library.run_library", false);
  assert.equal(controllerConfig.get("asset_library.service_selection"), null);
  assert.equal(selectionName(controllerConfig), "clusterio.default");
  const handlers = new Map(), hooks = {};
  for (const name of ["modPacksUpdated", "shutdown", "controllerConfigFieldChanged", "addCommands"]) {
    hooks[name] = {attach(key, fn) { handlers.set(name, fn); }};
  }
  const logger = {info() {}, child() { return this; }};
  const common = {hooks, handle(cls, fn) { handlers.set(cls, fn); }};
  const contexts = {
    controller: {controller: {...common, subscriptions: new lib.SubscriptionController(), modPacks: new Map(), config: controllerConfig}},
    ctl: {hooks},
  };
  for (const [type, context] of Object.entries(contexts)) {
    const result = await lib.PluginLoader.load({type, logger, installed: infos, load: infos, context});
    assert.equal(result.loaded.size, 1);
    if (type === "controller") {
      const api = result.loaded.get(infos[0]);
      assert.equal(api.catalog(42), undefined);
      assert.equal(typeof api.onCatalogPublished(() => {}), "function");
      await assert.rejects(api.openSnapshot(undefined), /Stale/);
    }
  }
  assert.deepEqual(infos[0].messages, [LibraryCommand, ArtworkRequest, LibraryStatusRequest, ClientDownloadRequest, ExportRequest, GameFolderRequest, AccountCheckRequest,
    LibraryStatusEvent, ArtworkChangedEvent]);
  assert.equal(LibraryStatusRequest.permission, "asset_library.status");
  assert.equal(infos[0].permissions.find(p => p.name === LibraryStatusRequest.permission).grantByDefault, false);
  assert.equal(ArtworkRequest.permission, "asset_library.browse");
  assert.equal(infos[0].permissions.find(p => p.name === ArtworkRequest.permission).grantByDefault, false);
  assert.equal(LibraryCommand.permission, "asset_library.manage");
  const root = new lib.CommandTree({name: "root", description: "test"});
  await handlers.get("addCommands")(root);
  const tree = root.subCommands.get("asset-library");
  assert.deepEqual([...tree.subCommands.keys()], ["status", "rebuild"]);
  const [a, b] = lib.VirtualConnector.makePair(new lib.Address(lib.Address.control, 2),
    new lib.Address(lib.Address.controller, 0));
  const control = new lib.Link(a), controller = new lib.Link(b);
  controller.handle(LibraryCommand, handlers.get(LibraryCommand));
  let report;
  control.output = {result(value) { report = value; }};
  await tree.subCommands.get("rebuild").run({pack: 123}, control);
  assert.equal(report.state, "unavailable");
  await tree.subCommands.get("status").run({pack: 123}, control);
  assert.equal(report.packId, 123);
  await handlers.get("shutdown")();
});

// Clusterio checks this permission before the plugin hears about a message.
test("every message needs its own permission, and nobody has one by default", () => {
  assert.deepEqual(Object.fromEntries(plugin.messages.map(message => [message.name, message.permission])), {
    LibraryCommand: "asset_library.manage",
    ArtworkRequest: "asset_library.browse",
    LibraryStatusRequest: "asset_library.status",
    ClientDownloadRequest: "asset_library.manage",
    ExportRequest: "asset_library.manage",
    GameFolderRequest: "asset_library.manage",
    AccountCheckRequest: "asset_library.manage",
    LibraryStatusEvent: "asset_library.status",
    ArtworkChangedEvent: "asset_library.browse",
  });
  assert.deepEqual(plugin.permissions.map(({name, grantByDefault}) => [name, grantByDefault]),
    [["asset_library.manage", false], ["asset_library.status", false], ["asset_library.browse", false]]);
  // Only events come from the controller.
  assert.ok(plugin.messages.every(({type, src, dst}) => type === "event" ? src === "controller" && dst === "control" : src === "control" && dst === "controller"));
});

test("connections coexist with the consumer's real Clusterio hooks and config", async () => {
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "instanceConfigFieldChanged", "modPacksUpdated",
    "instanceStatusChanged", "shutdown"].map(key => [key, new lib.AsyncHook()]));
  const config = new lib.ControllerConfig("controller");
  const instance = {config: new lib.InstanceConfig("controller")};
  config.set("controller.default_mod_pack_id", 42);
  const controller = {config, hooks, modPacks: new Map(), instances: new Map([[7, instance]])};
  hooks.shutdown.attach("consumer", () => {});
  const a = await AssetLibrary.connect({controller});
  const b = await AssetLibrary.connect({controller});
  assert.equal(hooks.shutdown.size, 3);
  const sensor = b.forInstance(7);
  const before = await sensor.snapshot();
  let changes = 0;
  sensor.onChange(() => changes++);
  instance.config.set("factorio.mod_pack_id", 8);
  await hooks.instanceConfigFieldChanged.invoke(instance, "factorio.mod_pack_id", 8, null);
  assert.throws(before.assertCurrent, /Stale/);
  assert.equal(changes, 1);
  await a.close();
  assert.equal(hooks.shutdown.size, 2);
  await hooks.shutdown.invoke();
  assert.deepEqual([...hooks.shutdown.attached], ["consumer"]);
  assert.equal(hooks.modPacksUpdated.size, 0);
  await assert.rejects(sensor.snapshot(), /closed/);
});
