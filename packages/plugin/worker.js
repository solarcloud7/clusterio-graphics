import {workerData, parentPort} from "node:worker_threads";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {readPublication} from "@solarcloud7/clusterio-asset-library/provider";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {checkHash, resolveRoots, inputFiles} from "./pack.js";

// PNG processing is synchronous in several places. Keep it off the Clusterio event loop.
const {directory, spec, dataDir, modsDir, verify, openReader} = workerData;
if (verify || openReader) {
  const data = await readPublication(directory, spec, openReader);
  parentPort.postMessage(data, data.images?.map(image => image.data.buffer) ?? []);
} else {
  const roots = await resolveRoots(spec, dataDir, modsDir);
  const input = {};
  for (const key of inputFiles) {
    const file = join(directory, key);
    await checkHash(file, spec.inputs[key]);
    input[key] = JSON.parse(await readFile(file, "utf8"));
  }
  await AssetLibrary.build({...spec, ...input, directory, roots});
  parentPort.postMessage({built: true});
}
