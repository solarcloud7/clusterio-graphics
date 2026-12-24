import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {dirname, join} from "node:path";
import {pathToFileURL} from "node:url";
import {libraries, normalizeGzip, saveTested} from "./release.mjs";

const workspace = await mkdtemp(join(tmpdir(), "graphics-package-"));
const packages = [...libraries, "plugin", "capture", "service"];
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
  for (const file of ["package.json", "packages/plugin/package.json", "packages/capture/package.json", "packages/service/package.json"]) assert.equal((await json(file)).private, true);
  pnpm(workspace, ["install", "--prefer-offline", "--frozen-lockfile", "--ignore-scripts"]);

  for (const pkg of packages) {
    const dir = join("packages", pkg);
    const dest = join(workspace, dir);
    const archive = join(workspace, pkg + ".tgz");
    const {files} = JSON.parse(pnpm(dir, ["pack", "--json", "--out", archive], "pipe"));
    assert.ok(files.some(file => file.path === "package.json"), `Missing manifest in ${pkg}`);
    for (const {path} of files) {
      const runtime = /^(README\.md|package\.json|[\w-]+\.(js|d\.ts))$/.test(path);
      const web = pkg === "plugin" && /^dist\/web\/(manifest\.json|static\/[\w-]+\.js(\.map)?)$/.test(path);
      const scene = pkg === "capture" && ["control.lua", "upperRegular-line.json"].includes(path);
      const client = pkg === "asset-library" && /^(client|reader|images|offline|rails)\/[\w-]+\.(js|d\.ts)$/.test(path);
      const controller = pkg === "plugin" && /^(controller\/[\w-]+\.js|web\/[\w-]+\.(js|jsx|css))$/.test(path);
      const service = pkg === "service" && (path === "src/definitions/rail-ids.lua" ||
        /^(cli|src(\/(acquisition|api|assets|definitions|storage|packs|processing))?)\/[\w-]+\.js$/.test(path));
      assert.ok(runtime || web || scene || client || controller || service, `Unexpected file in ${pkg}: ${path}`);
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

  for (const path of ["asset-library/index.d.ts", "asset-library/provider.js", "asset-library/provider.d.ts",
    "asset-library/offline/index.d.ts", "asset-library/testing.js", "asset-library/testing.d.ts", "plugin/controller/index.js",
    "asset-library/client/remote.js", "asset-library/rails/index.js", "asset-library/rails/index.d.ts",
    "asset-library/rails/elevated.js", "asset-library/rails/elevated.d.ts",
    "asset-library/rails/signals.js", "asset-library/rails/signals.d.ts",
    "service/src/definitions/rail-ids.lua", "service/cli/main.js", "service/src/index.js"]) {
    assert.ok((await stat(join(workspace, "packages", path))).size > 0, path);
  }
  const web = join(workspace, "packages/plugin/dist/web");
  const {main} = await json(join(web, "manifest.json"));
  const bundle = await import(pathToFileURL(join(web, main)));
  const {plugin} = await bundle.get("./");
  assert.equal(plugin.name, "asset_library");
  assert.equal(plugin.title, "Clusterio Asset Library");
  assert.equal(plugin.hostEntrypoint, undefined);
  assert.equal(plugin.webEntrypoint, "./web");
  assert.ok(plugin.routes.includes("/asset-library"));
  assert.equal(plugin.controllerEntrypoint, "controller/index.js");
  assert.equal((await bundle.get("./package.json")).version, versions.get("@solarcloud7/clusterio-asset-library-plugin"));

  const tests = ["packages/asset-library/test/signals.test.js", "packages/asset-library/test/elevated.test.js",
    "packages/asset-library/test/rails.test.js", "packages/service/test/rail-profile.test.js",
    "test/connection.test.js", "test/cache.test.js", "test/capture.test.js", "test/definitions.test.js", "test/chat-relay.test.js",
    "test/end-to-end/service.test.js", "test/end-to-end/cli.test.js", "test/contracts/service.test.js",
    "test/end-to-end/artwork.test.js", "packages/plugin/test/artwork.test.js", "packages/plugin/test/status.test.js",
    "packages/plugin/test/items.test.js",
    "packages/service/test/clients.test.js", "packages/asset-library/test/client.test.js", "test/contracts/chat-relay.test.js",
    "test/contracts/types.test.js", "test/contracts/compat.test.js", "packages/asset-library/test/testing.test.js",
    "packages/plugin/test/load.test.js", "packages/plugin/test/controller.test.js"];
  for (const path of [...tests, "contracts/asset-service.v1.json", "test/types/consumer.mts", "test/fixtures/chat-relay-v1.json",
    "test/fixtures/installation.mjs", "test/fixtures/lifecycle.mjs", "test/fixtures/rails.mjs", "test/fixtures/startup.mjs",
    "test/contracts/setup.mjs", "test/contracts/compile.mjs", "test/contracts/released/consumer-0.8.0.mjs",
    ...["index", "client/remote", "rails/index", "rails/elevated", "rails/signals"].map(name => `test/contracts/released/types/${name}.d.ts`),
    "test/fixtures/open-chat-relay.mjs", "packages/plugin/test/artwork-fixture.mjs", "packages/plugin/test/status-fixtures.mjs"]) await copy(path);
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
    const service = AssetLibrary.connectService({url: "http://127.0.0.1", token: "test"});
    await service.close();
    const {icons} = JSON.parse(await readFile("test/fixtures/chat-relay-v1.json"));
    const {writeFile} = await import("node:fs/promises");
    const {hash} = await import("node:crypto");
    const {png, width, height, category, type, name} = icons.find(row => row.name === "iron-plate");
    const bytes = Buffer.from(png, "base64");
    const sha256 = hash("sha256", bytes);
    await writeFile(sha256 + ".png", bytes);
    const target = {packId: 42, revision: "test"};
    await writeFile("catalog.json", JSON.stringify({schema: 1, ...target,
      sheets: [{width, height, bytes: bytes.length, sha256}],
      entries: [{category, type, name, sheet: 0, x: 0, y: 0, size: width}]}));
    const pack = await AssetLibrary.openCatalog({...target, directory: "."});
    if ((await pack.getIcon({type, name}))?.width !== 64) throw Error("Catalog reader unavailable");
  `], {cwd: workspace, stdio: "inherit"});
  if (process.argv.includes("--relay")) {
    const {runRelay} = await import("./consumers.mjs");
    await runRelay(workspace);
  }
  const tag = process.env.GITHUB_REF_TYPE === "tag" ? process.env.GITHUB_REF_NAME
    : "v" + versions.get("@solarcloud7/clusterio-asset-library");
  await saveTested(workspace, tag);
} finally {
  await rm(workspace, {recursive: true, force: true});
}
