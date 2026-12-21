import {workerData, parentPort, isMarkedAsUntransferable} from "node:worker_threads";
import {readPublication, digest} from "@solarcloud7/clusterio-asset-library/provider";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

// Keep game I/O, catalog verification and PNG processing off the Clusterio event loop.
const {directory, spec, dataDir, modsDir, cacheDirectory, executable, verify, openReader} = workerData;
if (verify || openReader) {
  const data = await readPublication(directory, spec, openReader);
  const buffers = new Set(data.images?.map(image => image.data.buffer));
  parentPort.postMessage(data, [...buffers].filter(buffer => !isMarkedAsUntransferable(buffer)));
} else {
  const {resolveRoots} = await import("./pack.js");
  const roots = resolveRoots(spec, dataDir, modsDir);
  const {game, mods, packId, revision} = spec;
  const settings = Buffer.from(spec.settings, "base64");
  if (digest(settings) !== spec.settingsSha256) throw new Error("Invalid startup settings");
  const {catalog, cached, stats} = await AssetLibrary.buildFromGame({
    executable, roots, game, mods, settings, packId, revision, directory, cacheDirectory,
  });
  parentPort.postMessage({cached, stats, count: catalog.entries.length});
}
