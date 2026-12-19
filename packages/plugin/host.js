import {Address, ConflictError} from "@clusterio/lib";
import {appendFile, mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {GraphicsTransfer, chunkSize} from "./index.js";
import {inputFiles} from "./pack.js";
import {runWorker, readChunk, inputLimit} from "./util.js";

export function hostSession(config) {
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
      active = {job, spec, dataDir, lengths: new Map(), directory: await mkdtemp(join(tmpdir(), "graphics-"))};
      return empty;
    }
    if (!active || active.job !== job) throw new Error("Unknown graphics job");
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
    if (active.built) throw new Error("Graphics build already finished");
    if (action === "write") {
      const bytes = Buffer.from(data, "base64");
      if (!inputFiles.includes(file) || offset !== (active.lengths.get(file) ?? 0)
        || !bytes.length || bytes.length > chunkSize || offset + bytes.length > inputLimit) {
        throw new Error("Invalid graphics input chunk");
      }
      await appendFile(join(active.directory, file), bytes);
      active.lengths.set(file, offset + bytes.length);
    } else if (action === "build") {
      const {directory, spec, dataDir} = active;
      await runWorker({directory, spec, dataDir, modsDir: config.get("host.mods_directory")});
      active.built = true;
    } else throw new Error("Unknown graphics action");
    return empty;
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
  const session = hostSession(host.config);
  host.handle(GraphicsTransfer, session.handle);
  host.hooks.shutdown.attach(plugin.name, session.close);
}
