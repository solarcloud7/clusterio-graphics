import {workerData, parentPort} from "node:worker_threads";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {loadCatalog, prepareInventory} from "@solarcloud7/graphics-catalog/internal";
import {checkHash, resolveRoots, inputFiles} from "./pack.js";

// PNG processing is synchronous in several places. Keep it off the Clusterio event loop.
const {directory, spec, dataDir, modsDir, verify, openReader} = workerData;
if (verify || openReader) {
  const catalog = await loadCatalog(directory, spec);
  if (openReader) {
    prepareInventory(catalog);
    parentPort.postMessage(catalog, catalog.images.map(image => image.data.buffer));
  } else {
    parentPort.postMessage({fingerprint: catalog.fingerprint});
  }
} else {
  const {buildCatalog, openSources} = await import("@solarcloud7/graphics-exporter");
  const sources = openSources(await resolveRoots(spec, dataDir, modsDir));
  try {
    const input = {};
    for (const key of inputFiles) {
      const file = join(directory, key);
      await checkHash(file, spec.inputs[key]);
      input[key] = JSON.parse(await readFile(file, "utf8"));
    }
    await buildCatalog({...spec, ...input, directory, readTexture: sources.readTexture});
  } finally {
    await sources.close();
  }
  parentPort.postMessage({built: true});
}
