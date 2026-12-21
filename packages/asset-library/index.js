import {connect} from "./connection.js";
import {openCatalog, openStandard, digest} from "./catalog.js";
import {createPack, createSnapshot} from "./selection.js";
import {openSources} from "./textures.js";
import {openSources as openFiles} from "./sources.js";

export {pixelDigestV1} from "./core.js";

function standalone(inputs) {
  const snapshot = createSnapshot({...inputs, assertCurrent() {}});
  return createPack(async () => snapshot);
}

export class AssetLibrary {
  constructor() { throw new TypeError("Use the AssetLibrary static methods"); }

  static async connect(context) {
    return connect(context);
  }

  static async openStandard({metadata, spritesheet, tolerant = false}) {
    const standard = openStandard(metadata, spritesheet, {tolerant});
    const identity = digest(JSON.stringify(["standard", tolerant, metadata, digest(spritesheet)]));
    return standalone({standard, identity});
  }

  static async openCatalog({directory, packId, revision, fingerprint}) {
    const enhanced = await openCatalog(directory, {packId, revision, fingerprint});
    return standalone({enhanced, identity: enhanced.fingerprint});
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
