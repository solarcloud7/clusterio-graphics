import {test} from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import * as lib from "@clusterio/lib";
import {ArtworkRequest, ClientDownloadRequest, GraphicsCommand, LibraryStatusRequest} from "../index.js";

test("Clusterio discovers controller and ctl entries with opt-in configuration", async () => {
  const infos = await lib.loadPluginInfos(new Map([["graphics", resolve(import.meta.dirname, "..")]]));
  assert.equal(infos.length, 1);
  assert.equal(infos[0].name, "graphics");
  assert.equal(infos[0].title, "Clusterio Asset Library");
  lib.addPluginConfigFields(infos);
  lib.registerPluginMessages(infos);
  lib.registerPluginPermissions(infos);
  const controllerConfig = new lib.ControllerConfig("controller");
  assert.equal(infos[0].hostEntrypoint, undefined);
  assert.equal(infos[0].webEntrypoint, "./web");
  assert.ok(infos[0].routes.includes("/asset-library"));
  assert.equal(controllerConfig.get("graphics.service_url"), null);
  assert.equal(controllerConfig.get("graphics.game_version"), null);
  assert.equal(controllerConfig.get("graphics.service_selection"), "clusterio.default");
  const handlers = new Map(), hooks = {};
  for (const name of ["modPacksUpdated", "shutdown", "controllerConfigFieldChanged", "addCommands"]) {
    hooks[name] = {attach(key, fn) { handlers.set(name, fn); }};
  }
  const logger = {info() {}, child() { return this; }};
  const common = {hooks, handle(cls, fn) { handlers.set(cls, fn); }};
  const contexts = {
    controller: {controller: {...common, modPacks: new Map(), config: controllerConfig}},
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
  assert.deepEqual(infos[0].messages, [GraphicsCommand, ArtworkRequest, LibraryStatusRequest, ClientDownloadRequest]);
  assert.equal(LibraryStatusRequest.permission, "graphics.status");
  assert.equal(infos[0].permissions.find(p => p.name === LibraryStatusRequest.permission).grantByDefault, false);
  assert.equal(ArtworkRequest.permission, "graphics.browse");
  assert.equal(infos[0].permissions.find(p => p.name === ArtworkRequest.permission).grantByDefault, false);
  assert.equal(GraphicsCommand.permission, "graphics.manage");
  const root = new lib.CommandTree({name: "root", description: "test"});
  await handlers.get("addCommands")(root);
  const tree = root.subCommands.get("graphics");
  assert.deepEqual([...tree.subCommands.keys()], ["status", "rebuild"]);
  const [a, b] = lib.VirtualConnector.makePair(new lib.Address(lib.Address.control, 2),
    new lib.Address(lib.Address.controller, 0));
  const control = new lib.Link(a), controller = new lib.Link(b);
  controller.handle(GraphicsCommand, handlers.get(GraphicsCommand));
  let report;
  control.output = {result(value) { report = value; }};
  await tree.subCommands.get("rebuild").run({pack: 123}, control);
  assert.equal(report.state, "unavailable");
  await tree.subCommands.get("status").run({pack: 123}, control);
  assert.equal(report.packId, 123);
  await handlers.get("shutdown")();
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
