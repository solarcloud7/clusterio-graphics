import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {gzipSync, gunzipSync} from "node:zlib";
import {normalizeGzip, releaseTag, validateLibrary, registry} from "../ci/release.mjs";
import {authorize, nextStep, validateSource} from "../ci/publish.mjs";

const release = {...releaseTag("v1.2.3"), packages: {
  catalog: {name: "@solarcloud7/graphics-catalog", integrity: "sha512-first"},
  exporter: {name: "@solarcloud7/graphics-exporter", integrity: "sha512-second"},
}};
const {tag, version, packages} = release;

test("Windows and Linux pack identical gzip bytes before smoke testing", () => {
  const linux = gzipSync("synthetic package");
  linux[9] = 3;
  const windows = Buffer.from(linux);
  windows[9] = 10;
  assert.deepEqual(normalizeGzip(windows), linux);
  assert.deepEqual(normalizeGzip(linux), windows);
  assert.equal(gunzipSync(windows).toString(), "synthetic package");
  assert.throws(() => normalizeGzip(Buffer.alloc(20)));
  const optionalHeader = Buffer.from(linux);
  optionalHeader[3] = 2;
  assert.throws(() => normalizeGzip(optionalHeader));
});

function metadata(...live) {
  return Object.fromEntries(Object.entries(packages).map(([key, {name, integrity}]) => {
    const info = {name, "dist-tags": {latest: "0.0.0-stage"}, versions: {}};
    if (live.includes(key)) {
      info["dist-tags"].latest = version;
      info.versions[version] = {name, version, dist: {integrity}, dependencies: {[packages.catalog.name]: version}};
    }
    return [key, info];
  }));
}

test("paired tags select explicit stable and prerelease channels", () => {
  assert.equal(release.channel, "latest");
  for (const channel of ["alpha", "beta", "rc"]) {
    assert.equal(releaseTag("v0.1.0-" + channel + ".2").channel, channel);
  }
  for (const bad of ["1.2.3", "v01.2.3", "v1.2.3-dev.0", "v1.2.3-rc", "v1.2.3+test", "v1.2.3/other"]) {
    assert.throws(() => releaseTag(bad));
  }
});

test("only the paired public libraries with exact file lists and dependency pins qualify", async () => {
  for (const key of Object.keys(packages)) {
    const pkg = JSON.parse(await readFile(new URL(`../packages/${key}/package.json`, import.meta.url)));
    if (key === "exporter") pkg.dependencies[packages.catalog.name] = pkg.version;
    const paths = [...pkg.files, "package.json"];
    const check = (changes, files = paths) => validateLibrary(key, {...pkg, ...changes}, files, pkg.version);
    check({});
    for (const changes of [{name: "@solarcloud7/clusterio-graphics"}, {private: true}, {scripts: {}}, {version: "bad"}]) {
      assert.throws(() => check(changes));
    }
    assert.throws(() => check({}, [...paths, "extra.js"]));
    assert.throws(() => check({}, paths.slice(1)));
    if (key === "exporter") assert.throws(() => check({dependencies: {[packages.catalog.name]: "workspace:*"}}));
  }
});

test("require a successful tag CI artifact from the same repo, commit and attempt", () => {
  const origin = {id: 12, repository_id: 7, head_repository_id: 7, head_sha: "abc"};
  const artifact = {name: "graphics-v1.2.3-2", workflow_run: origin};
  const run = {id: 12, event: "push", path: ".github/workflows/ci.yml", conclusion: "success",
    run_attempt: 2, head_branch: tag, head_sha: "abc"};
  const check = (a, r) => validateSource(tag, {...artifact, ...a}, {...run, ...r}, "abc", 7);
  check();
  for (const changed of [{event: "pull_request"}, {head_branch: "main"}, {head_sha: "def"}, {id: 11},
    {path: ".github/workflows/other.yml"}, {run_attempt: 3}, {conclusion: "failure"}]) {
    assert.throws(() => check({}, changed));
  }
  for (const changed of [{expired: true}, {name: "other"}, {workflow_run: {...origin, head_repository_id: 8}},
    {workflow_run: {...origin, head_sha: "def"}}]) assert.throws(() => check(changed));
});

test("public approvals advance one step, including versions first staged locally", () => {
  assert.equal(nextStep(release, metadata()), "stage-catalog");
  assert.equal(nextStep(release, metadata("catalog")), "stage-exporter");
  assert.equal(nextStep(release, metadata("catalog", "exporter")), "finalize");
  assert.throws(() => nextStep(release, metadata("exporter")), /without its catalog/);
  const newer = metadata();
  newer.exporter["dist-tags"].latest = "1.10.0";
  assert.throws(() => nextStep(release, newer), /downgrade/);
});

test("bad public metadata stops the whole pair before staging or finalization", async t => {
  for (const key of Object.keys(packages)) {
    for (const mutate of [
      info => { info.versions[version].dist.integrity = "wrong"; },
      info => { info.versions[version].name = "wrong"; },
      info => { info.versions[version].version = "wrong"; },
      info => { info["dist-tags"].latest = "other"; },
    ]) {
      const pair = metadata("catalog", "exporter");
      mutate(pair[key]);
      assert.throws(() => nextStep(release, pair));
    }
  }
  const pair = metadata("catalog", "exporter");
  pair.exporter.versions[version].dependencies[packages.catalog.name] = "^1.0.0";
  assert.throws(() => nextStep(release, pair));
  t.mock.method(globalThis, "fetch", async () => new Response(null, {status: 404}));
  await assert.rejects(registry(release), /404/);
});

test("reserved or uncertain stages cannot be resubmitted by polling or job retries", () => {
  for (const step of ["stage-catalog", "stage-exporter"]) {
    assert.equal(authorize("status", step), "status");
    assert.equal(authorize("auto", step, "1"), step);
    assert.equal(authorize(step, step, "1", "true"), step);
    assert.equal(authorize("auto", step, "1", "", true), "wait");
    assert.equal(authorize(step, step, "1", "true", true), "wait");
    assert.throws(() => authorize("auto", step, "2"));
    assert.throws(() => authorize(step, step, "1", "false"));
    assert.throws(() => authorize("finalize", step));
    assert.throws(() => authorize(step, "finalize"));
  }
  assert.equal(authorize("auto", "finalize", "2"), "finalize");
});
