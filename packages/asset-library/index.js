import {join} from "node:path";
import {connect} from "./connection.js";
import {openCatalog} from "./catalog.js";
import {createPack, createSnapshot} from "./selection.js";
import {openSources} from "./textures.js";
import {openSources as openFiles} from "./sources.js";

export {pixelDigestV1} from "./core.js";

export class AssetLibrary {
  constructor() { throw new TypeError("Use the AssetLibrary static methods"); }

  static async connect(context) {
    return connect(context);
  }

  static async resolveDefinitions(options) {
    const {resolveDefinitions} = await import("./definitions.js");
    return resolveDefinitions(options);
  }

  static async buildFromGame({directory, cacheDirectory, packId, revision, ...options}) {
    const {defines, prototypes, definitionIdentity, dumpPath, cached} = await AssetLibrary.resolveDefinitions({
      ...options, directory: join(cacheDirectory, "definitions"),
    });
    let stats;
    const catalog = await AssetLibrary.build({
      roots: options.roots, game: options.game, mods: options.mods, defines, prototypes, definitionIdentity,
      packId, revision: revision ?? definitionIdentity.inputKey, directory, cacheDirectory: join(cacheDirectory, "artwork"),
      onBuildStats: value => { stats = value; },
    });
    return {catalog, definitionIdentity, dumpPath, cached, stats};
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
    const {buildCatalog} = await import("./exporter.js");
    const files = openFiles(roots);
    try {
      return await buildCatalog({...options, readTexture: files.readTexture});
    } finally {
      await files.close();
    }
  }
}
