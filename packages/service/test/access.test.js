import assert from "node:assert/strict";
import {fork} from "node:child_process";
import {once} from "node:events";
import {join} from "node:path";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {installation} from "../../../test/fixtures/installation.mjs";
import {listen, openService} from "../src/index.js";

test("the plugin's own library answers only on this computer, whatever it is told", async t => {
  const {dir} = await installation(t);
  const child = fork(fileURLToPath(new URL("../cli/embedded.js", import.meta.url)), [], {silent: true, windowsHide: true, execArgv: []});
  const ended = once(child, "exit");
  t.after(async () => { child.kill(); await ended; });
  child.send({service: {directory: join(dir, "library")}, credentials: {readToken: "reader", host: "0.0.0.0", port: 1}});
  const [{url, error}] = await once(child, "message");
  assert.equal(error, undefined);
  // This is the address the server is bound to.
  assert.equal(new URL(url).hostname, "127.0.0.1");
  assert.equal((await fetch(url + "/v1/selections")).status, 401);
  assert.equal((await fetch(url + "/v1/selections", {headers: {authorization: "Bearer reader"}})).status, 200);
  child.disconnect();
  await ended;
  await assert.rejects(fetch(url));
});

test("only an administrator can read the statistics of the service", async t => {
  const {dir} = await installation(t), service = await openService({directory: join(dir, "library")});
  const http = await listen(service, {readToken: "reader", adminToken: "admin", controllerToken: "controller", applications: {atlas: "renderer"}});
  t.after(async () => { await http.close(); await service.close(); });
  const read = async token => (await fetch(http.url + "/v1/stats", {headers: {authorization: "Bearer " + token}})).status;
  assert.deepEqual(await Promise.all(["admin", "controller", "renderer", "reader", "wrong"].map(read)), [200, 403, 403, 403, 401]);
});
