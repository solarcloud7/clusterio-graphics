import {createHash} from "node:crypto";
import {readFile, stat} from "node:fs/promises";
import {join} from "node:path";
import {parentPort, workerData} from "node:worker_threads";
import {standardLayout} from "./catalog.js";
import {prepareInventory} from "./internal.js";

const {directory, metadata, spritesheet} = workerData;
async function asset(filename, limit) {
  const path = join(directory, filename);
  const info = await stat(path);
  if (!info.isFile() || info.size > limit) throw new Error("Invalid standard asset length");
  const bytes = await readFile(path);
  if (bytes.length !== info.size || createHash("sha1").update(bytes).digest("hex") !== filename.split(".")[1]) {
    throw new Error("Standard export checksum mismatch");
  }
  return bytes;
}

const rows = JSON.parse(await asset(metadata, 32 * 1024 ** 2));
const catalog = standardLayout(rows, await asset(spritesheet, 80 * 1024 ** 2), {tolerant: true});
prepareInventory(catalog);
parentPort.postMessage(catalog, catalog.images.map(image => image.data.buffer));
