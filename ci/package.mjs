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

  for (const path of ["catalog/core.d.ts", "catalog/index.d.ts", "exporter/sources.d.ts", "plugin/worker.js"]) {
    assert.ok((await stat(join(workspace, "packages", path))).size > 0, path);
  }
  const web = join(workspace, "packages/plugin/dist/web");
  const {main} = await json(join(web, "manifest.json"));
  const bundle = await import(pathToFileURL(join(web, main)));
  assert.equal((await bundle.get("./")).plugin.name, "graphics");
  assert.equal((await bundle.get("./package.json")).version, versions.get("@solarcloud7/clusterio-graphics"));

  for (const path of ["packages/plugin/test/load.test.js", "test/chat-relay.test.js",
    "test/fixtures/chat-relay-v1.json", "test/fixtures/open-chat-relay.mjs"]) await copy(path);
  execFileSync(process.execPath, ["--test", "test/chat-relay.test.js", "packages/plugin/test/load.test.js"],
    {cwd: workspace, stdio: "inherit"});
  const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME
    : "v" + versions.get("@solarcloud7/graphics-catalog");
  await saveTested(workspace, tag);
} finally {
  await rm(workspace, {recursive: true, force: true});
}
