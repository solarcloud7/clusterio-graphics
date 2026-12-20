import {join} from "node:path";
import {createReaders} from "./readers.js";
import {GraphicsCommand} from "./index.js";
import {createQueue} from "./queue.js";

export default async function(context) {
  return setupController(context, "static");
}

export function setupController({controller, plugin, logger}, staticDir) {
  const hostId = () => controller.config.get("graphics.host_id");
  const root = join(controller.config.get("controller.database_directory"), "graphics");
  const listeners = new Set();
  function notify(snapshot) {
    readers.prune();
    const failed = error => logger.warn("Graphics catalog listener failed: " + error);
    for (const listener of [...listeners]) {
      try { Promise.resolve(listener(snapshot)).catch(failed); }
      catch (error) { failed(error); }
    }
  }
  const queue = createQueue({
    getPack: id => controller.modPacks.get(id), hostId,
    getOverrides: () => controller.config.get("graphics.pack_overrides"),
    connected: id => controller.wsServer.hostConnections.has(id),
    root,
    staticDir,
    send: (id, request) => controller.sendTo({hostId: id}, request),
    warn: message => logger.warn(message),
    onPublish: notify,
  });
  const readers = createReaders(queue);
  const refresh = (packs = controller.modPacks.values()) => {
    for (const pack of packs) queue.enqueue(pack.id);
    readers.prune();
  };
  const {hooks} = controller;
  hooks.modPacksUpdated.attach(plugin.name, async packs => refresh(packs));
  hooks.controllerConfigFieldChanged.attach(plugin.name, async field => {
    if (field === "graphics.host_id" || field === "graphics.pack_overrides") refresh();
  });
  hooks.hostConnectionEvent.attach(plugin.name, async (connection, event) => {
    if (connection.id === hostId() && ["connect", "resume"].includes(event)) refresh();
  });
  hooks.shutdown.attach(plugin.name, async () => {
    listeners.clear();
    queue.stop();
    readers.prune();
  });
  controller.handle(GraphicsCommand, async ({action, packId}) => {
    if (action === "rebuild") queue.enqueue(packId, true);
    return {...queue.status(packId)};
  });
  refresh();
  return {
    status: id => ({...queue.status(id)}),
    catalog: queue.catalog,
    onCatalogPublished(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    openReader: readers.openReader,
  };
}
