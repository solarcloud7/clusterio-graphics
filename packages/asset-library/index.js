import {join} from "node:path";
import {connect, packStates} from "./client/connection.js";
import {serviceParts} from "./client/events.js";
// @ts-expect-error The type file beside it holds only public types. This function is reached through AssetLibrary.
import {connectService} from "./client/remote.js";
import {openCatalog} from "./reader/catalog.js";
import {createPack, createSnapshot} from "./reader/selection.js";
import {openSources} from "./offline/textures.js";
import {openSources as openFiles} from "./offline/sources.js";

export {errorCodes} from "./errors.js";
export {packStates, serviceParts};
export {pixelDigestV1} from "./images/core.js";

export class AssetLibrary {
  constructor() { throw new TypeError("Use the AssetLibrary static methods"); }

  static async connect(context) {
    return context.url !== undefined ? connectService(context) : connect(context);
  }

  static connectService(options) {
    return connectService(options);
  }

  static async resolveDefinitions(options) {
    const {resolveDefinitions} = await import("./offline/definitions.js");
    return resolveDefinitions(options);
  }

  static async buildFromGame({directory, cacheDirectory, packId, revision, ...options}) {
    const {withArchives} = await import("./offline/definitions.js");
    return withArchives(options, async pinned => {
      const {defines, prototypes, definitionIdentity, dumpPath, cached} = await AssetLibrary.resolveDefinitions({
        ...pinned, directory: join(cacheDirectory, "definitions"),
      });
      let stats;
      const catalog = await AssetLibrary.build({
        roots: pinned.roots, game: pinned.game, mods: pinned.mods, defines, prototypes, definitionIdentity,
        packId, revision: revision ?? definitionIdentity.inputKey, directory, cacheDirectory: join(cacheDirectory, "artwork"),
        onBuildStats: value => { stats = value; },
      });
      return {catalog, definitionIdentity, dumpPath, cached, stats};
    });
  }

  static async openCatalog({directory, packId, revision, fingerprint}) {
    const reader = await openCatalog(directory, {packId, revision, fingerprint});
    const snapshot = createSnapshot({reader, packId, identity: reader.fingerprint, assertCurrent() {}});
    return createPack(async () => snapshot);
  }

  static async openSources(roots) {
    return openSources(roots);
  }

  static async build({roots, ...options}) {
    const {buildCatalog} = await import("./offline/exporter.js");
    const files = openFiles(roots);
    try {
      return await buildCatalog({...options, readTexture: files.readTexture});
    } finally {
      await files.close();
    }
  }
}
