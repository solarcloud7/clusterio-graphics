import {randomUUID} from "node:crypto";
import {renameSync} from "node:fs";
import {appendFile, readFile, mkdir, mkdtemp, rm, rename, stat} from "node:fs/promises";
import {join} from "node:path";
import {validateIndex} from "@solarcloud7/clusterio-asset-library/provider";
import {GraphicsTransfer, chunkSize} from "./index.js";
import {inputFiles} from "./pack.js";
import {readChunk, runWorker, inputLimit, indexLimit} from "./util.js";

export async function transfer({spec, directory, staticDir, send, current, publish}) {
  const job = randomUUID();
  async function rpc(request) {
    let timer;
    try {
      const limit = request.action === "build" ? 11 * 60_000 : 60_000;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Catalog build host timed out")), limit);
      });
      return await Promise.race([send(request), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
  function check() {
    if (!current()) throw new Error("Catalog job superseded");
  }
  async function request(action, fields = {}) {
    check();
    const result = await rpc(new GraphicsTransfer({job, action, ...fields}));
    check();
    return result;
  }
  await mkdir(directory, {recursive: true});
  const stage = await mkdtemp(join(directory, ".incoming-"));
  let started = false;
  async function download(file, expected) {
    let offset = 0, total = expected;
    do {
      const {data, size} = await request("read", {file, offset});
      total ??= size;
      const bytes = Buffer.from(data, "base64");
      if (size !== total || (!expected && total > indexLimit) || !bytes.length
        || bytes.length > chunkSize || offset + bytes.length > total) throw new Error("Invalid output chunk");
      await appendFile(join(stage, file), bytes);
      offset += bytes.length;
    } while (offset < total);
  }

  try {
    const descriptor = JSON.stringify(spec);
    if (descriptor.length > chunkSize) throw new Error("Pack descriptor too large");
    await request("begin", {data: descriptor});
    started = true;
    for (const file of inputFiles) {
      const path = join(staticDir, file + "." + spec.inputs[file] + ".json");
      const {size} = await stat(path);
      if (!size || size > inputLimit) throw new Error("Invalid prototype export size");
      for (let offset = 0; offset < size;) {
        const {data} = await readChunk(path, offset);
        if (!data) throw new Error("Truncated prototype export");
        await request("write", {file, offset, data});
        offset += Buffer.byteLength(data, "base64");
      }
    }
    await request("build");
    await download("catalog.json");
    const index = JSON.parse(await readFile(join(stage, "catalog.json"), "utf8"));
    validateIndex(index, spec);
    for (const sheet of index.sheets) {
      await download(sheet.sha256 + ".png", sheet.bytes);
    }
    const {fingerprint} = await runWorker({verify: true, directory: stage, spec});
    for (const sheet of index.sheets) {
      check();
      const file = sheet.sha256 + ".png";
      await rename(join(stage, file), join(directory, file));
    }
    // No await between the final freshness test and the atomic index switch.
    check();
    renameSync(join(stage, "catalog.json"), join(directory, "catalog.json"));
    publish?.(fingerprint);
  } finally {
    await rm(stage, {force: true, recursive: true});
    if (started) await rpc(new GraphicsTransfer({job, action: "release"})).catch(() => {});
  }
}
