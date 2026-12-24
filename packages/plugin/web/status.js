import {ControllerConfigSetFieldRequest, FactorioVersionsRequest} from "@clusterio/lib";
import {ClientDownloadRequest, LibraryStatusRequest} from "../index.js";

export function libraryStatusClient(control) {
  return Object.freeze({
    getStatus() { return control.send(new LibraryStatusRequest({})); },
    downloadClient(version) { return control.send(new ClientDownloadRequest({version})); },
    async listReleases() { return (await control.send(new FactorioVersionsRequest())).map(({version}) => version); },
    // Clusterio checks the permission and stores both settings. Every value is sent as text.
    // The version goes first, so a new pack is read only once.
    async select({version, packId}) {
      if (version) await control.send(new ControllerConfigSetFieldRequest("graphics.game_version", version));
      if (packId !== undefined) await control.send(new ControllerConfigSetFieldRequest("controller.default_mod_pack_id", String(packId)));
    },
  });
}
