import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {pathToFileURL} from "node:url";
import {libraries, normalizeGzip, saveTested} from "./release.mjs";

const workspace = await mkdtemp(join(tmpdir(), "graphics-package-"));
const packages = [...libraries, "plugin"];
const json = async path => JSON.parse(await readFile(path, "utf8"));

function pnpm(cwd, args, stdio = "inherit") {
  return execFileSync(process.execPath, [process.env.npm_execpath, ...args], {cwd, stdio, encoding: "utf8"});
}

async function copy(path) {
  const dest = join(workspace, path);
  await mkdir(dirname(dest), {recursive: true});
  await copyFile(path, dest);
}

try {
  // Recreate only the frozen dependency links. All runtime code must come from the archives.
  for (const file of ["package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"]) await copy(file);
  const versions = new Map();
  for (const pkg of packages) {
    const path = `packages/${pkg}/package.json`;
    await copy(path);
    const {name, version} = await json(path);
    versions.set(name, version);
  }
  for (const file of ["package.json", "packages/plugin/package.json"]) assert.equal((await json(file)).private, true);
  pnpm(workspace, ["install", "--offline", "--frozen-lockfile", "--ignore-scripts"]);

  for (const pkg of packages) {
    const dir = join("packages", pkg);
    const dest = join(workspace, dir);
    const archive = join(workspace, pkg + ".tgz");
    const {files} = JSON.parse(pnpm(dir, ["pack", "--json", "--out", archive], "pipe"));
    assert.ok(files.some(file => file.path === "package.json"), `Missing manifest in ${pkg}`);
    for (const {path} of files) {
      const runtime = /^(README\.md|package\.json|[\w-]+\.(js|d\.ts))$/.test(path);
      const web = pkg === "plugin" && /^dist\/web\/(manifest\.json|static\/[\w-]+\.js(\.map)?)$/.test(path);
      assert.ok(runtime || web, `Unexpected file in ${pkg}: ${path}`);
    }
    if (libraries.includes(pkg)) await writeFile(archive, normalizeGzip(await readFile(archive)));
    execFileSync("tar", ["-xzf", archive, "--strip-components=1", "-C", dest]);
    const source = await json(join(dir, "package.json"));
    const packed = await json(join(dest, "package.json"));
    assert.equal(packed.name, source.name);
    assert.equal(packed.version, source.version);
    for (const [name, range] of Object.entries(source.dependencies)) {
      assert.equal(packed.dependencies[name], range === "workspace:*" ? versions.get(name) : range, name);
    }
    console.log(`Checked ${packed.name} (${files.length} files)`);
  }

  for (const path of ["asset-library/index.d.ts", "asset-library/provider.js", "plugin/worker.js"]) {
    assert.ok((await stat(join(workspace, "packages", path))).size > 0, path);
  }
  const web = join(workspace, "packages/plugin/dist/web");
  const {main} = await json(join(web, "manifest.json"));
  const bundle = await import(pathToFileURL(join(web, main)));
  const {plugin} = await bundle.get("./");
  assert.equal(plugin.name, "graphics");
  assert.equal(plugin.title, "Clusterio Asset Library");
  assert.equal((await bundle.get("./package.json")).version, versions.get("@solarcloud7/clusterio-graphics"));

  const tests = ["test/connection.test.js", "test/contracts.test.js", "test/chat-relay.test.js",
    "packages/plugin/test/load.test.js", "packages/plugin/test/graphics.test.js"];
  for (const path of [...tests, "test/types/consumer.mts", "test/fixtures/chat-relay-v1.json",
    "test/fixtures/open-chat-relay.mjs"]) await copy(path);
  pnpm(workspace, ["run", "test:types"]);
  execFileSync(process.execPath, ["--test", ...tests], {cwd: workspace, stdio: "inherit"});
  // Reject accidental static imports of the optional renderer, ZIP backend or Clusterio.
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import {registerHooks} from "node:module";
    import {readFile} from "node:fs/promises";
    registerHooks({resolve(id, context, next) {
      if (id === "sharp" || id === "yauzl" || id.startsWith("@clusterio/")) throw Error(id);
      return next(id, context);
    }});
    const {AssetLibrary} = await import("@solarcloud7/clusterio-asset-library");
    const {legacy} = JSON.parse(await readFile("test/fixtures/chat-relay-v1.json"));
    const pack = await AssetLibrary.openStandard({metadata: legacy.metadata, spritesheet: Buffer.from(legacy.png, "base64")});
    if ((await pack.getIcon({type:"item", name:"iron-plate"}))?.width !== 32) throw Error("Standard reader unavailable");
  `], {cwd: workspace, stdio: "inherit"});
  if (process.argv.includes("--consumers")) {
    const {runConsumers} = await import("./consumers.mjs");
    await runConsumers(workspace);
  }
  const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME
    : "v" + versions.get("@solarcloud7/clusterio-asset-library");
  await saveTested(workspace, tag);
} finally {
  await rm(workspace, {recursive: true, force: true});
}
