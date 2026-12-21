import {randomUUID} from "node:crypto";
import {renameSync} from "node:fs";
import {appendFile, link, readFile, mkdir, mkdtemp, rm, rename, stat, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {digest, validateIndex} from "@solarcloud7/clusterio-asset-library/provider";
import {GraphicsTransfer, chunkSize} from "./index.js";
import {runWorker, indexLimit} from "./util.js";

export async function transfer({spec, directory, send, current, publish}) {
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
    const built = await request("build");
    await download("catalog.json");
    const index = JSON.parse(await readFile(join(stage, "catalog.json"), "utf8"));
    validateIndex(index, spec);
    // Link verified local images into the temporary publication. Transfer only
    // missing or damaged content, batching small icons into a bounded RPC.
    const changed = [];
    let batch = [], length = 0;
    async function flush() {
      if (!batch.length) return;
      const {data, size} = await request("batch", {data: JSON.stringify(batch.map(s => s.sha256))});
      const buffer = Buffer.from(data, "base64");
      if (size !== length || buffer.length !== length) throw new Error("Invalid image batch");
      let offset = 0;
      for (const sheet of batch) {
        const bytes = buffer.subarray(offset, offset + sheet.bytes);
        offset += sheet.bytes;
        await writeFile(join(stage, sheet.sha256 + ".png"), bytes);
      }
      batch = [];
      length = 0;
    }
    const seen = new Set();
    for (const sheet of index.sheets) {
      if (seen.has(sheet.sha256)) continue;
      seen.add(sheet.sha256);
      const file = sheet.sha256 + ".png";
      const existing = join(directory, file);
      try {
        if ((await stat(existing)).size === sheet.bytes && digest(await readFile(existing)) === sheet.sha256) {
          await link(existing, join(stage, file));
          continue;
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      changed.push(file);
      if (sheet.bytes > chunkSize) {
        await download(file, sheet.bytes);
      } else {
        if (length + sheet.bytes > chunkSize || batch.length === 128) await flush();
        batch.push(sheet);
        length += sheet.bytes;
      }
    }
    await flush();
    const {fingerprint} = await runWorker({verify: true, directory: stage, spec});
    // Immutable content is safe to retain even when a newer request arrives during promotion.
    check();
    for (const file of changed) {
      await rename(join(stage, file), join(directory, file));
    }
    // No await between the final freshness test and the atomic index switch.
    check();
    renameSync(join(stage, "catalog.json"), join(directory, "catalog.json"));
    publish?.(fingerprint);
    return {build: built.data ? JSON.parse(built.data) : undefined, downloaded: changed.length};
  } finally {
    await rm(stage, {force: true, recursive: true});
    if (started) await rpc(new GraphicsTransfer({job, action: "release"})).catch(() => {});
  }
}
