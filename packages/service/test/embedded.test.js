import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {once} from "node:events";
import {mkdtemp, rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test from "node:test";

// A stand-in for the controller. It starts the library as the plugin does, and passes its answer on.
const controller = `
  import {fork} from "node:child_process";
  const [program, directory] = process.argv.slice(1);
  const library = fork(program, {execArgv: [], stdio: ["ignore", "ignore", "inherit", "ipc"]});
  library.once("message", ({url}) => process.send({url, pid: library.pid}));
  library.send({service: {directory}, credentials: {readToken: "r", controllerToken: "c"}});
  setInterval(() => {}, 1000);`;

function running(pid) {
  try { return process.kill(pid, 0); } catch { return false; }
}

test("the library stops when its controller is killed", {timeout: 30_000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), "embedded-"));
  const program = join(import.meta.dirname, "../cli/embedded.js");
  const parent = spawn(process.execPath, ["--input-type=module", "-e", controller, program, directory],
    {stdio: ["ignore", "ignore", "inherit", "ipc"]});
  let library;
  t.after(async () => {
    parent.kill("SIGKILL");
    if (library && running(library.pid)) process.kill(library.pid, "SIGKILL");
    await rm(directory, {recursive: true, force: true, maxRetries: 8});
  });
  [library] = await once(parent, "message");
  assert.equal((await fetch(library.url + "/v1/selections", {headers: {authorization: "Bearer r"}})).status, 200);
  parent.kill("SIGKILL");
  await t.waitFor(() => assert(!running(library.pid), "The library is still running"), {interval: 20, timeout: 10_000});
});
