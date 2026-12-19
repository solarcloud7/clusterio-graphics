import {Worker} from "node:worker_threads";
import {open} from "node:fs/promises";
import {chunkSize} from "./index.js";

export const inputLimit = 256 * 1024 ** 2;
export const indexLimit = 32 * 1024 ** 2;

export function runWorker(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./worker.js", import.meta.url), {workerData, execArgv: []});
    const timeout = setTimeout(() => worker.terminate(), 10 * 60_000);
    let done = false;
    worker.once("message", msg => { done = msg === "done"; });
    worker.once("error", reject);
    worker.once("exit", code => {
      clearTimeout(timeout);
      if (code || !done) reject(new Error("Graphics worker stopped before completion"));
      else resolve();
    });
  });
}

export async function readChunk(path, offset) {
  const file = await open(path, "r");
  try {
    const {size} = await file.stat();
    const {buffer, bytesRead} = await file.read(Buffer.alloc(chunkSize), 0, chunkSize, offset);
    return {data: buffer.subarray(0, bytesRead).toString("base64"), size};
  } finally {
    await file.close();
  }
}
