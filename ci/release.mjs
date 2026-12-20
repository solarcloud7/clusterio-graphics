import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdir, readFile, copyFile, writeFile} from "node:fs/promises";
import {join} from "node:path";

export const libraries = ["catalog", "exporter"];
export const releaseDir = "dist/release";
const files = {
  catalog: ["README.md", "core.d.ts", "core.js", "index.d.ts", "index.js", "internal.js", "package.json"],
  exporter: ["README.md", "cli.js", "index.js", "package.json", "render.js", "sources.d.ts", "sources.js"],
};

// pnpm uses the build OS in byte 9 of its gzip header. Standardize on the
// Linux runner's value before testing, hashing or retaining either archive.
export function normalizeGzip(bytes) {
  assert.ok(bytes.length >= 18 && bytes.readUInt32BE() === 0x1f8b0800, "Expected a plain gzip header");
  bytes[9] = 3;
  return bytes;
}

export function releaseTag(tag) {
  const match = /^v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(alpha|beta|rc)\.(?:0|[1-9]\d*))?)$/.exec(tag);
  assert.ok(match, "Expected vX.Y.Z with optional -alpha.N, -beta.N or -rc.N");
  return {tag, version: match[1], channel: match[2] ?? "latest"};
}

export function validateLibrary(key, pkg, paths, version) {
  assert.ok(libraries.includes(key), "Unexpected release package");
  assert.equal(pkg.name, "@solarcloud7/graphics-" + key);
  assert.equal(pkg.version, version);
  assert.ok(!pkg.private && !pkg.scripts, "Expected a public library without lifecycle scripts");
  assert.deepEqual(pkg.publishConfig, {access: "public", registry: "https://registry.npmjs.org/"});
  assert.deepEqual(paths.toSorted(), files[key], `Unexpected contents of ${key}`);
  if (key === "exporter") assert.equal(pkg.dependencies["@solarcloud7/graphics-catalog"], version);
}

export async function inspect(directory, tag) {
  const info = releaseTag(tag);
  const packages = {};
  for (const key of libraries) {
    const file = key + ".tgz";
    const archive = join(directory, file);
    const tar = (...args) => execFileSync("tar", args, {encoding: "utf8"});
    const paths = tar("-tzf", archive).trimEnd().split(/\r?\n/).map(path => {
      assert.ok(path.startsWith("package/"));
      return path.slice("package/".length);
    });
    const pkg = JSON.parse(tar("-xOf", archive, "package/package.json"));
    validateLibrary(key, pkg, paths, info.version);
    const bytes = await readFile(archive);
    const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
    const shasum = createHash("sha1").update(bytes).digest("hex");
    packages[key] = {name: pkg.name, file, integrity, shasum};
  }
  return {...info, packages};
}

export async function saveTested(workspace, tag) {
  const release = await inspect(workspace, tag);
  await mkdir(releaseDir, {recursive: true});
  for (const {file, integrity, shasum} of Object.values(release.packages)) {
    await copyFile(join(workspace, file), join(releaseDir, file));
    console.log(`${file}  ${integrity}  SHASUM ${shasum}`);
  }
  await writeFile(join(releaseDir, "release.json"), JSON.stringify(release, null, 2) + "\n");
}

export async function verifyRelease(tag) {
  const saved = JSON.parse(await readFile(join(releaseDir, "release.json"), "utf8"));
  const release = await inspect(releaseDir, tag);
  assert.deepEqual(release, saved, "Release metadata does not match the tested archives");
  return release;
}

export async function registry(release, keys = libraries) {
  const result = {};
  for (const key of keys) {
    const {name} = release.packages[key];
    const response = await fetch("https://registry.npmjs.org/" + name.replace("/", "%2f"), {redirect: "error"});
    assert.ok(response.ok, `${name} returned HTTP ${response.status}. Check registry access and first staging.`);
    result[key] = await response.json();
  }
  return result;
}

export function published({packages, version, channel}, key, info) {
  const pkg = packages[key];
  assert.ok(info?.name === pkg.name && info.versions && info["dist-tags"], `Invalid registry data for ${pkg.name}`);
  const record = info.versions[version];
  if (!record) return false;
  assert.equal(record.name, pkg.name);
  assert.equal(record.version, version);
  assert.equal(record.dist.integrity, pkg.integrity, `Integrity mismatch for ${pkg.name}`);
  assert.equal(info["dist-tags"][channel], version, `Check the ${channel} tag for ${pkg.name}`);
  if (key === "exporter") assert.equal(record.dependencies[packages.catalog.name], version);
  return true;
}

if (import.meta.main) {
  const release = await verifyRelease(process.argv[2]);
  const option = process.argv[3];
  if (option) {
    assert.ok(["--check-catalog", "--check-both"].includes(option));
    const keys = option === "--check-catalog" ? ["catalog"] : libraries;
    const info = await registry(release, keys);
    for (const key of keys) assert.ok(published(release, key, info[key]), key + " is not yet public");
  }
  console.log(JSON.stringify(release, null, 2));
}
