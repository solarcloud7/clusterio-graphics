import assert from "node:assert/strict";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {Address, AsyncHook, Link, VirtualConnector, registerPluginMessages} from "@clusterio/lib";
import {listen, openService} from "../../service/src/index.js";
import setupController from "../controller/index.js";
import {plugin} from "../index.js";

registerPluginMessages([plugin]);

export async function artworkFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "artwork-test-"));
  const service = await openService({directory, run: assert.fail});
  const http = await listen(service, {readToken: "reader", controllerToken: "controller"});
  const [a, b] = VirtualConnector.makePair(new Address(Address.control, 2), new Address(Address.controller, 0));
  const control = new Link(a), link = new Link(b);
  control.validateSent = link.validateSent = true;
  const fields = {"graphics.service_url": http.url};
  const hooks = Object.fromEntries(["controllerConfigFieldChanged", "modPacksUpdated", "shutdown"]
    .map(key => [key, new AsyncHook()]));
  const controller = {
    hooks, config: {get: key => fields[key]}, modPacks: new Map(),
    handle: (type, handler) => link.handle(type, handler),
    sendTo() { assert.fail("Unexpected host access"); },
  };
  t.after(async () => {
    await hooks.shutdown.invoke();
    await http.close();
    await service.close();
    await rm(directory, {recursive: true, force: true, maxRetries: 4});
  });
  await setupController({controller, plugin, logger: {warn() {}}}, {token: "controller"});
  return {control, service, http, directory, fields, hooks, controller};
}
