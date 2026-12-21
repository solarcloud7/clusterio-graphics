import {join} from "node:path";
import {createReaders} from "@solarcloud7/clusterio-asset-library/provider";
import {runWorker} from "./util.js";
import {GraphicsCommand} from "./index.js";
import {createQueue} from "./queue.js";

export default async function setupController({controller, plugin, logger}) {
  const hostId = () => controller.config.get("graphics.host_id");
  const principal = () => controller.config.get("controller.default_mod_pack_id");
  const getPack = id => id === principal() ? controller.modPacks.get(id) : undefined;
  // A single changing index references the controller's immutable image pool.
  const directory = join(controller.config.get("controller.database_directory"), "graphics", "principal");
  const publications = new Set(), changes = new Set();
  function notify(listeners, value) {
    readers.prune();
    const failed = error => logger.warn("Asset Library catalog listener failed: " + error);
    for (const listener of [...listeners]) {
      try { Promise.resolve(listener(value)).catch(failed); }
      catch (error) { failed(error); }
    }
  }
  const queue = createQueue({
    getPack, hostId,
    getInputs: () => ({
      gameVersion: controller.config.get("graphics.game_version"),
      modStore: controller.modStore,
    }),
    connected: id => controller.wsServer.hostConnections.has(id),
    directory,
    send: (id, request) => controller.sendTo({hostId: id}, request),
    warn: message => logger.warn(message),
    onPublish: snapshot => notify(publications, snapshot),
    onChange: id => notify(changes, id),
  });
  const readers = createReaders(queue, runWorker);
  let selected;
  const refresh = () => {
    const id = principal();
    if (selected !== id && Number.isSafeInteger(selected)) queue.enqueue(selected);
    selected = id;
    if (Number.isSafeInteger(id)) queue.enqueue(id);
    readers.prune();
  };
  const {hooks} = controller;
  hooks.modPacksUpdated.attach(plugin.name, async packs => {
    if (packs.some(pack => pack.id === principal())) refresh();
  });
  hooks.modsUpdated?.attach(plugin.name, async () => refresh());
  hooks.controllerConfigFieldChanged.attach(plugin.name, async field => {
    if (["controller.default_mod_pack_id", "graphics.host_id", "graphics.game_version"].includes(field)) refresh();
  });
  hooks.hostConnectionEvent.attach(plugin.name, async (connection, event) => {
    if (connection.id === hostId() && ["connect", "resume"].includes(event)) refresh();
  });
  hooks.shutdown.attach(plugin.name, async () => {
    publications.clear();
    queue.stop();
    changes.clear();
    readers.prune();
  });
  controller.handle(GraphicsCommand, async ({action, packId}) => {
    if (action === "rebuild") queue.enqueue(packId, true);
    return {...queue.status(packId)};
  });
  refresh();
  return {
    principal,
    status: id => ({...queue.status(id)}),
    catalog: queue.catalog,
    onCatalogPublished(listener) {
      publications.add(listener);
      return () => { publications.delete(listener); };
    },
    onCatalogChanged(listener) {
      changes.add(listener);
      return () => { changes.delete(listener); };
    },
    openReader: readers.openReader,
  };
}
