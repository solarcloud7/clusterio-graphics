import {execFile} from "node:child_process";
import {readFile, rm, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {hostname} from "node:os";
import {randomUUID} from "node:crypto";
import {promisify} from "node:util";
import {openStore} from "./store.js";

// What a process runs, or nothing if the system doesn't say.
async function commandOf(pid) {
  const [file, args] = process.platform === "win32"
    ? [join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_Process -Filter 'ProcessId=" + pid + "').CommandLine"]]
    : ["ps", ["-ww", "-o", "command=", "-p", String(pid)]];
  const {stdout} = await promisify(execFile)(file, args, {windowsHide: true, timeout: 10_000}).catch(() => ({stdout: ""}));
  return stdout.trim();
}

// A process ID can belong to another program after a restart, so look at what it runs.
async function running({host, pid, program}) {
  if (host !== hostname() || pid === process.pid || !Number.isSafeInteger(pid) || pid <= 0) return false;
  if (process.platform === "linux") {
    // The number can also be one of this process's threads, which show the same command.
    const [status, command] = await Promise.all(["status", "cmdline"].map(file => readFile("/proc/" + pid + "/" + file, "utf8").catch(() => "")));
    return new RegExp("^Tgid:\\s*" + pid + "$", "m").test(status) && command.includes(program);
  }
  try { process.kill(pid, 0); } catch (error) { if (error.code !== "EPERM") return false; }
  const command = await commandOf(pid);
  return !command || command.includes(program);
}

// One writer owns the assignment journal and the in-flight operation tables.
// A crashed writer must be checked by an operator, never stolen on a timeout. The exception is a `program`
// whose starter already allows one at a time. It may replace the lock its own earlier run left behind.
export async function claim(directory, program) {
  const store = await openStore(directory);
  const lock = join(store.root, "writer.lock");
  const owner = JSON.stringify({host: hostname(), pid: process.pid, id: randomUUID(), program});
  if (program) {
    const text = await readFile(lock, "utf8").catch(() => undefined);
    let left;
    // A crash or a full disk can leave an unfinished lock, which names nobody.
    try { left = JSON.parse(text ?? "null"); } catch { left = {program, pid: 0}; }
    if (left?.program === program && !await running(left)) await rm(lock, {force: true});
  }
  try { await writeFile(lock, owner, {flag: "wx", mode: 0o600}); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("Asset storage already in use. Check writer.lock before recovery.");
    await rm(lock, {force: true}).catch(() => {});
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
