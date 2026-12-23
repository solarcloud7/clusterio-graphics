import {readFile, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {hostname} from "node:os";
import {randomUUID} from "node:crypto";
import {openStore} from "./store.js";

// One writer owns the assignment journal and the in-flight operation tables.
// A crashed writer must be checked by an operator, never stolen on a timeout.
export async function claim(directory) {
  const store = await openStore(directory);
  const lock = join(store.root, "writer.lock");
  const owner = JSON.stringify({host: hostname(), pid: process.pid, id: randomUUID()});
  try { await writeFile(lock, owner, {flag: "wx", mode: 0o600}); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("Asset storage already in use. Check writer.lock before recovery.");
    throw error;
  }
  async function release() {
    try {
      if (await readFile(lock, "utf8") === owner) await rm(lock);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return {store, release};
}
