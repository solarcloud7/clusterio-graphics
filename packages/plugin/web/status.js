import {ControllerConfigSetFieldRequest, ControllerConfigSetPropRequest, FactorioVersionsRequest} from "@clusterio/lib";
import {AccountCheckRequest, ClientDownloadRequest, ExportRequest, GameFolderRequest, LibraryStatusRequest} from "../index.js";

export function libraryStatusClient(control) {
  return Object.freeze({
    getStatus() { return control.send(new LibraryStatusRequest({})); },
    downloadClient(version, packId) { return control.send(new ClientDownloadRequest({version, ...(packId !== undefined && {packId})})); },
    exportArtwork({version, packId}) { return control.send(new ExportRequest({version, packId})); },
    // Only decides what is exported for this instance. The game server keeps its own settings.
    async chooseInstance(id, choice) {
      await control.send(new ControllerConfigSetPropRequest("asset_library.instance_artwork", String(id),
        choice && {version: choice.version, packId: choice.packId}));
    },
    checkAccount(account) { return control.send(new AccountCheckRequest(account ? {account} : {})); },
    // The account belongs to Clusterio, which checks who may change it. It never sends the token back.
    async saveAccount({username, token}) {
      await control.send(new ControllerConfigSetFieldRequest("controller.factorio_username", username));
      await control.send(new ControllerConfigSetFieldRequest("controller.factorio_token", token));
    },
    // Check first. The library then starts again with the new folder.
    async moveFolder(path) {
      const reply = await control.send(new GameFolderRequest({path}));
      if (!reply.error) await control.send(new ControllerConfigSetFieldRequest("asset_library.game_directory", path));
      return reply;
    },
    async listReleases() { return (await control.send(new FactorioVersionsRequest())).map(({version, stable}) => ({version, stable})); },
    // Clusterio checks the permission and stores both settings. Every value is sent as text.
    // The version goes first, so a new pack is read only once.
    async select({version, packId}) {
      if (version) await control.send(new ControllerConfigSetFieldRequest("asset_library.game_version", version));
      if (packId !== undefined) await control.send(new ControllerConfigSetFieldRequest("controller.default_mod_pack_id", String(packId)));
    },
  });
}
