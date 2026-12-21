import {Address, ConflictError} from "@clusterio/lib";
import {readFile, mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {GraphicsTransfer, chunkSize} from "./index.js";
import {externalMods} from "./pack.js";
import {runWorker, readChunk} from "./util.js";

export function hostSession(config, {fetchMods, build = runWorker} = {}) {
  let active, expiry;
  const empty = {data: "", size: 0};
  async function release() {
    clearTimeout(expiry);
    const job = active;
    active = undefined;
    if (job) await rm(job.directory, {recursive: true, force: true});
  }

  async function receive({action, job, file, offset, data}, src) {
    if (src.type !== Address.controller || src.id !== 0) throw new Error("Controller required");
    if (action === "begin") {
      const dataDir = config.get("graphics.data_directory");
      if (!dataDir) throw new Error("Headless host. Set graphics.data_directory.");
      const spec = JSON.parse(data);
      await release();
      active = {job, spec, dataDir, directory: await mkdtemp(join(tmpdir(), "graphics-"))};
      return empty;
    }
    if (!active || active.job !== job) throw new Error("Unknown catalog job");
    if (action === "release") {
      await release();
      return empty;
    }
    if (action === "read") {
      if (!active.built || !(file === "catalog.json" || /^[a-f0-9]{64}\.png$/.test(file))) {
        throw new Error("Invalid output request");
      }
      return readChunk(join(active.directory, file), offset);
    }
    if (action === "batch") {
      if (!active.built) throw new Error("Catalog is not ready");
      const keys = JSON.parse(data);
      if (!Array.isArray(keys) || !keys.length || keys.length > 128) throw new Error("Invalid batch");
      const chunks = [];
      let size = 0;
      for (const hash of keys) {
        if (typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid image key");
        const bytes = await readFile(join(active.directory, hash + ".png"));
        size += bytes.length;
        if (size > chunkSize) throw new Error("Image batch exceeds limit");
        chunks.push(bytes);
      }
      return {size, data: Buffer.concat(chunks).toString("base64")};
    }
    if (active.built) throw new Error("Catalog build already finished");
    if (action === "build") {
      const {directory, spec, dataDir} = active;
      const archives = externalMods(spec);
      if (archives.length) await fetchMods?.(archives, spec.game);
      const result = await build({
        directory, spec, dataDir, modsDir: config.get("host.mods_directory"),
        cacheDirectory: config.get("graphics.cache_directory"), executable: config.get("graphics.executable") ?? undefined,
      });
      active.built = true;
      return {data: JSON.stringify(result), size: 0};
    }
    throw new Error("Unknown catalog action");
  }

  // Serialize cleanup with file operations, including reconnects during a build.
  let tail = Promise.resolve();
  function queue(fn) {
    const pending = tail.then(async () => {
      clearTimeout(expiry);
      try { return await fn(); }
      finally {
        if (active) expiry = setTimeout(() => queue(release), 120_000).unref();
      }
    });
    tail = pending.catch(() => {});
    return pending;
  }
  return {
    async handle(req, src) {
      try { return await queue(() => receive(req, src)); }
      catch (error) { throw new ConflictError(error.message); }
    },
    close: () => queue(release),
  };
}

export default async function({host, plugin}) {
  const session = hostSession(host.config, {fetchMods: (mods, game) => host.fetchMods(mods, game)});
  host.handle(GraphicsTransfer, session.handle);
  host.hooks.shutdown.attach(plugin.name, session.close);
}
