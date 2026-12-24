import {readFile, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {hostname} from "node:os";
import {randomUUID} from "node:crypto";
import {openStore} from "./store.js";

// A process ID can belong to another program after a restart, so look at what it runs.
async function running({host, pid, program}) {
  if (host !== hostname() || pid === process.pid) return false;
  if (process.platform === "linux") {
    // The number can also be one of this process's threads, which show the same command.
    const [status, command] = await Promise.all(["status", "cmdline"].map(file => readFile("/proc/" + pid + "/" + file, "utf8").catch(() => "")));
    return new RegExp("^Tgid:\\s*" + pid + "$", "m").test(status) && command.includes(program);
  }
  try { return process.kill(pid, 0); } catch (error) { return error.code === "EPERM"; }
}

// One writer owns the assignment journal and the in-flight operation tables.
// A crashed writer must be checked by an operator, never stolen on a timeout. The exception is a `program`
// whose starter already allows one at a time. It may replace the lock its own earlier run left behind.
export async function claim(directory, program) {
  const store = await openStore(directory);
  const lock = join(store.root, "writer.lock");
  const owner = JSON.stringify({host: hostname(), pid: process.pid, id: randomUUID(), program});
  if (program) {
    const left = await readFile(lock, "utf8").then(JSON.parse).catch(() => undefined);
    if (left?.program === program && !await running(left)) await rm(lock, {force: true});
  }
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
