import assert from "node:assert/strict";
import {execFile, fork} from "node:child_process";
import {once} from "node:events";
import {createReadStream} from "node:fs";
import {writeFile, rm} from "node:fs/promises";
import {join, resolve} from "node:path";
import {createInterface} from "node:readline";
import test from "node:test";
import {promisify} from "node:util";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";
import {openService} from "../../packages/service/src/index.js";
import {item, scenario, signal} from "../fixtures/lifecycle.mjs";
import {image, sha} from "../fixtures/installation.mjs";

const cli = resolve("packages/service/cli/main.js");
const execute = promisify(execFile);

test("CLI imports a standalone mod without an installation or pack", async t => {
  const {options, paint, roots} = await scenario(t);
  const env = {...process.env, FACTORIO_ASSET_DIRECTORY: options.directory};
  delete env.FACTORIO_ASSET_URL;
  const {stdout} = await execute(process.execPath,
    [cli, "import-mod", paint.name, paint.version, paint.sha1, roots.paint], {env, windowsHide: true});
  const service = await openService(options);
  t.after(() => service.close());
  assert.equal((await service.listSources())[0].id, JSON.parse(stdout).id);
  assert.deepEqual(service.list(), []);
});

test("CLI registration and remote administration survive restart without Clusterio, input files or another process", async t => {
  const f = await scenario(t);
  const env = {...process.env, FACTORIO_ASSET_DIRECTORY: f.options.directory, FACTORIO_ASSET_ADMIN_TOKEN: "admin",
    FACTORIO_ASSET_READ_TOKEN: "read"};
  delete env.FACTORIO_ASSET_URL;
  const run = async (...args) => JSON.parse((await execute(process.execPath, [cli, ...args], {env, windowsHide: true})).stdout);
  const installed = await run("register", f.game, f.client, f.executable);
  assert.equal(installed.game, f.game);
  const pack = join(f.dir, "pack.json");
  await writeFile(pack, JSON.stringify({...f.spec, selection: "default", archives: {paint: "paint_1.0.0.zip"}}));
  assert.equal((await run("inspect", pack)).missing.length, 1);
  const local = await openService(f.options);
  await local.importMod(f.paint, createReadStream(f.roots.paint));
  const known = await local.select("other", f.spec);
  await local.close();
  await rm(f.client, {recursive: true});
  await rm(f.roots.paint);
  const service = fork(cli, ["serve", "0"], {env, silent: true, windowsHide: true, execArgv: []});
  const exit = once(service, "exit");
  try {
    const lines = createInterface({input: service.stdout});
    const [line] = await Promise.race([once(lines, "line"), exit.then(() => assert.fail("CLI stopped"))]);
    await assert.rejects(run("list"), /already in use/);
    env.FACTORIO_ASSET_URL = line.split(" ").at(-1);
    assert.equal((await run("import", pack)).revision, known.revision);
    const requirements = join(f.dir, "requirements.json");
    await writeFile(requirements, JSON.stringify({required: [signal, {...item, name: "missing"}], selections: ["default"]}));
    await run("declare", "atlas", requirements);
    assert.equal((await run("status")).ready, false);
    assert.equal((await run("status", "other")).phase, "resolved");
    const remote = AssetLibrary.connectService({url: env.FACTORIO_ASSET_URL, token: "read"});
    const snapshot = await remote.principal().snapshot();
    const layer = (await snapshot.getLayers(signal)).layers[2].image;
    assert.equal((await layer.toRGBA())[0], 40);
    service.disconnect();
    assert.equal((await exit)[0], 0);
    delete env.FACTORIO_ASSET_URL;
    assert.equal((await layer.toRGBA())[0], 40);
    await assert.rejects(snapshot.isCurrent(), /fetch failed/);
    await remote.close();
    assert.equal((await run("status")).ready, false);
    await run("undeclare", "atlas");
    assert.equal((await run("status")).phase, "resolved");
    const id = sha(image([77]));
    await rm(join(f.options.directory, "objects", id.slice(0, 2), id), {force: true});
    await writeFile(f.roots.paint, f.bytes);
    assert.equal((await run("inspect", pack)).missing[0].sha1, f.paint.sha1);
    assert.deepEqual((await run("repair", pack)).missing, []);
    assert.equal((await run("status")).revision, known.revision);
  } finally {
    if (service.connected) service.disconnect();
    await exit;
  }
});
