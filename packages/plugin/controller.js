import {join} from "node:path";
import {describePack} from "./pack.js";
import {GraphicsCommand} from "./index.js";
import {createQueue} from "./queue.js";

export default async function(context) {
  return setupController(context, "static");
}

export function setupController({controller, plugin, logger}, staticDir) {
  const hostId = () => controller.config.get("graphics.host_id");
  const root = join(controller.config.get("controller.database_directory"), "graphics");
  const queue = createQueue({
    getPack: id => controller.modPacks.get(id), hostId,
    connected: id => controller.wsServer.hostConnections.has(id),
    root,
    staticDir,
    send: (id, request) => controller.sendTo({hostId: id}, request),
    warn: message => logger.warn(message),
  });
  const refresh = (packs = controller.modPacks.values()) => {
    for (const pack of packs) queue.enqueue(pack.id);
  };
  const {hooks} = controller;
  hooks.modPacksUpdated.attach(plugin.name, async packs => refresh(packs));
  hooks.controllerConfigFieldChanged.attach(plugin.name, async field => {
    if (field === "graphics.host_id") refresh();
  });
  hooks.hostConnectionEvent.attach(plugin.name, async (connection, event) => {
    if (connection.id === hostId() && ["connect", "resume"].includes(event)) refresh();
  });
  hooks.shutdown.attach(plugin.name, async () => queue.stop());
  controller.handle(GraphicsCommand, async ({action, packId}) => {
    if (action === "rebuild") queue.enqueue(packId, true);
    return {...queue.status(packId)};
  });
  refresh();
  // Only expose immutable snapshots to other controller plugins.
  return {
    status: id => ({...queue.status(id)}),
    catalog(id) {
      const state = queue.status(id);
      if (!Number.isSafeInteger(id) || !Number.isSafeInteger(hostId()) || !state.available) return undefined;
      const spec = describePack(controller.modPacks.get(id));
      if (spec?.revision !== state.revision) return undefined;
      return {directory: join(root, String(id)), packId: id, revision: state.revision};
    },
  };
}
