import {test} from "node:test";
import assert from "node:assert/strict";
import {resolve} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import * as lib from "@clusterio/lib";
import {GraphicsCommand, GraphicsTransfer} from "../index.js";

test("Clusterio discovers host, controller and ctl entries with opt-in configuration", async () => {
  const infos = await lib.loadPluginInfos(new Map([["graphics", resolve(import.meta.dirname, "..")]]));
  assert.equal(infos.length, 1);
  assert.equal(infos[0].name, "graphics");
  assert.equal(infos[0].title, "Clusterio Asset Library");
  lib.addPluginConfigFields(infos);
  lib.registerPluginMessages(infos);
  lib.registerPluginPermissions(infos);
  const controllerConfig = new lib.ControllerConfig("controller");
  const hostConfig = new lib.HostConfig("host");
  assert.equal(controllerConfig.get("graphics.host_id"), null);
  assert.deepEqual(controllerConfig.get("graphics.pack_overrides"), {});
  controllerConfig.set("graphics.pack_overrides", '{"7":{"game":"2.1.25"}}');
  assert.deepEqual(controllerConfig.get("graphics.pack_overrides"), {"7": {game: "2.1.25"}});
  controllerConfig.setProp("graphics.pack_overrides", "7", undefined);
  assert.deepEqual(controllerConfig.get("graphics.pack_overrides"), {});
  assert.equal(hostConfig.get("graphics.data_directory"), null);
  const handlers = new Map(), hooks = {};
  for (const name of ["hostConnectionEvent", "modPacksUpdated", "shutdown", "controllerConfigFieldChanged", "addCommands"]) {
    hooks[name] = {attach(key, fn) { handlers.set(name, fn); }};
  }
  const logger = {info() {}, child() { return this; }};
  const common = {hooks, handle(cls, fn) { handlers.set(cls, fn); }};
  const contexts = {
    host: {host: {...common, config: hostConfig}},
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
      await assert.rejects(api.openReader(undefined), /Stale/);
    }
  }
  assert.equal(typeof handlers.get(GraphicsTransfer), "function");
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
