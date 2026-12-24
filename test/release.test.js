import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {test} from "node:test";
import {gzipSync, gunzipSync} from "node:zlib";
import {normalizeGzip, releaseTag, validateLibrary, registry} from "../ci/release.mjs";
import {checkContext, checkTag, finalize, nextStep, publish} from "../ci/publish.mjs";

const release = {...releaseTag("v1.2.3"), packages: {
  "asset-library": {name: "@solarcloud7/clusterio-asset-library", file: "asset-library.tgz", integrity: "sha512-first", shasum: "hash"},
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
    const info = {name, "dist-tags": {latest: "1.2.2"}, versions: {}};
    if (live.includes(key)) {
      info["dist-tags"].latest = version;
      info.versions[version] = {name, version, dist: {integrity, shasum: "hash"}};
    }
    return [key, info];
  }));
}

test("tags select explicit stable and prerelease channels", () => {
  assert.equal(release.channel, "latest");
  for (const channel of ["alpha", "beta", "rc"]) {
    assert.equal(releaseTag("v0.1.0-" + channel + ".2").channel, channel);
  }
  for (const bad of ["1.2.3", "v01.2.3", "v1.2.3-dev.0", "v1.2.3-rc", "v1.2.3+test", "v1.2.3/other"]) {
    assert.throws(() => releaseTag(bad));
  }
});

test("only the single public library with exact files and dependencies qualifies", async () => {
  for (const key of Object.keys(packages)) {
    const pkg = JSON.parse(await readFile(new URL(`../packages/${key}/package.json`, import.meta.url)));
    const paths = [...pkg.files, "package.json"];
    const check = (changes, files = paths) => validateLibrary(key, {...pkg, ...changes}, files, pkg.version);
    check({});
    for (const changes of [{name: "@solarcloud7/clusterio-asset-library-plugin"}, {private: true}, {scripts: {}}, {version: "bad"}]) {
      assert.throws(() => check(changes));
    }
    assert.throws(() => check({}, [...paths, "extra.js"]));
    assert.throws(() => check({}, paths.slice(1)));
    assert.throws(() => check({dependencies: {other: "workspace:*"}}));
    assert.throws(() => check({exports: {".": "./internal.js"}}));
  }
});

const context = {
  GITHUB_REPOSITORY: "solarcloud7/clusterio-graphics", GITHUB_EVENT_NAME: "push", GITHUB_REF_TYPE: "tag",
  GITHUB_REF: "refs/tags/" + tag, GITHUB_SHA: "a".repeat(40), GITHUB_REF_NAME: tag,
};
const event = {created: true, deleted: false, forced: false, ref: context.GITHUB_REF};

test("only new upstream tag pushes can reach either write step", () => {
  assert.equal(checkContext(context, event), tag);
  for (const patch of [{GITHUB_EVENT_NAME: "pull_request"}, {GITHUB_EVENT_NAME: "workflow_dispatch"},
    {GITHUB_EVENT_NAME: "workflow_run"}, {GITHUB_REPOSITORY: "fork/repo"}, {GITHUB_REF_TYPE: "branch"},
    {GITHUB_REF: "refs/heads/" + tag}, {GITHUB_REF_NAME: "v2.0.0"}]) {
    assert.throws(() => checkContext({...context, ...patch}, event));
  }
  for (const patch of [{created: false}, {forced: true}, {deleted: true}, {ref: "refs/heads/main"}]) {
    assert.throws(() => checkContext(context, {...event, ...patch}));
  }
});

test("release workflow grants OIDC only after shared tag CI and consumes its artifact", async () => {
  const [ci, workflow] = await Promise.all(["ci", "publish"].map(name =>
    readFile(new URL("../.github/workflows/" + name + ".yml", import.meta.url), "utf8")));
  assert.match(workflow, /^on:\s+push:\s+tags:.*\n\s*permissions:/m);
  assert.doesNotMatch(ci, /id-token|contents: write|npm publish/);
  assert.match(ci, /git merge-base --is-ancestor/);
  assert.match(ci, /pnpm run test:package/);
  assert.match(workflow, /uses: \.\/\.github\/workflows\/ci.yml/);
  assert.match(workflow, /artifact-ids: .*needs.checks.outputs.artifact_id/);
  const [checks, privileged] = workflow.split("\n  publish:\n");
  const [npm, github] = privileged.split("\n  release:\n");
  assert.doesNotMatch(checks + github, /id-token:/);
  assert.match(npm, /needs: checks/);
  assert.match(npm, /id-token: write/);
  assert.doesNotMatch(npm, /contents: write/);
  assert.match(github, /needs: \[checks, publish\]/);
  assert.match(github, /contents: write/);
  for (const [, action] of (ci + workflow).matchAll(/uses: (?!\.\/)(\S+)/g)) {
    assert.match(action, /@[a-f0-9]{40}$/);
  }
});

test("a published version must match both hashes, identity and channel", async t => {
  assert.equal(nextStep(release, metadata()), "publish");
  assert.equal(nextStep(release, metadata("asset-library")), "finalize");
  for (const mutate of [
    info => { info.versions[version].dist.integrity = "wrong"; },
    info => { info.versions[version].dist.shasum = "wrong"; },
    info => { info.versions[version].name = "wrong"; },
    info => { info.versions[version].version = "wrong"; },
    info => { info["dist-tags"].latest = "other"; },
  ]) {
    const result = metadata("asset-library");
    mutate(result["asset-library"]);
    assert.throws(() => nextStep(release, result));
  }
  t.mock.method(globalThis, "fetch", async () => new Response(null, {status: 404}));
  await assert.rejects(registry(release), /404/);
});

test("old or conflicting tags cannot downgrade any npm channel", () => {
  for (const channel of ["latest", "alpha", "beta", "rc"]) {
    const previous = channel === "latest" ? "1.10.0" : "1.2.3-" + channel + ".10";
    const candidate = channel === "latest" ? version : "1.2.3-" + channel + ".2";
    const state = metadata();
    const tags = state["asset-library"]["dist-tags"];
    tags[channel] = previous;
    const request = {...release, channel, version: candidate};
    assert.throws(() => nextStep(request, state), /downgrade/);
    tags[channel] = candidate;
    assert.throws(() => nextStep(request, state), /downgrade/);
    delete tags[channel];
    assert.equal(nextStep(request, state), "publish");
  }
});

test("a lost npm response or a late registry update never triggers a second publish", async () => {
  let attempts = 0, visible = false;
  const read = async () => visible ? metadata("asset-library") : metadata();
  await assert.rejects(publish(release, read, () => {
    attempts++;
    visible = true;
    throw Error("connection closed");
  }), /connection closed/);
  await publish(release, read, () => attempts++);
  assert.equal(attempts, 1);
  visible = false;
  let polls = 0;
  await publish(release, read, () => attempts++, async () => { if (++polls === 2) visible = true; });
  assert.equal(attempts, 2);
  assert.equal(polls, 2);
  visible = false;
  await assert.rejects(publish(release, read, () => attempts++, async () => {}), /visible/);
  assert.equal(attempts, 3);
});

test("tag and main history checks reject moved tags, deleted tags and unrelated commits", async () => {
  const object = "b".repeat(40);
  const check = ({head = context.GITHUB_SHA, commit = head, ancestor = true, local = object, remote = object}) =>
    checkTag(tag, {...context, TAG_OBJECT: object}, (...args) => {
      const command = args.join(" ");
      if (command === "rev-parse HEAD") return head;
      if (command === "rev-parse --verify refs/tags/" + tag + "^{commit}") return commit;
      if (command === "rev-parse --verify refs/tags/" + tag) return local;
      assert.equal(command, "merge-base --is-ancestor " + context.GITHUB_SHA + " origin/main");
      assert.ok(ancestor);
    }, async path => {
      assert.equal(path, "git/ref/tags/" + tag);
      if (!remote) throw Error("404");
      return {object: {sha: remote}};
    });
  await check({});
  for (const change of [{head: "moved"}, {commit: "wrong"}, {ancestor: false}, {local: "changed"},
    {remote: "changed"}, {remote: null}]) await assert.rejects(check(change));
});

test("a partial GitHub release resumes from the matching draft and verified tarball", async () => {
  const bytes = Buffer.from("the original artifact");
  const integrity = "sha512-" + createHash("sha512").update(bytes).digest("base64");
  const input = {...release, packages: {"asset-library": {...packages["asset-library"], integrity}}};
  const writes = [];
  let entry, failUpload = true, failPublish = true;
  async function api(path, method = "GET", value) {
    if (method === "GET") return entry ? [entry] : [];
    writes.push(method + " " + path);
    if (path === "releases") {
      assert.equal(value.draft, true);
      assert.equal(value.tag_name, tag);
      assert.equal(value.target_commitish, context.GITHUB_SHA);
      return entry = {...value, id: 42, assets: []};
    }
    if (path === "releases/assets/9") {
      assert.equal(method, "DELETE");
      entry.assets = [];
      return;
    }
    if (path === "releases/42/assets?name=asset-library.tgz") {
      assert.equal(method, "POST");
      assert.deepEqual(value, bytes);
      if (failUpload) {
        failUpload = false;
        entry.assets.push({id: 9, name: "asset-library.tgz", state: "starter", size: 0});
        throw Error("502");
      }
      const asset = {name: "asset-library.tgz", state: "uploaded", size: bytes.length,
        digest: "sha256:" + createHash("sha256").update(bytes).digest("hex")};
      entry.assets.push(asset);
      return asset;
    }
    assert.equal(path, "releases/42");
    assert.equal(method, "PATCH");
    assert.deepEqual(value, {draft: false});
    if (failPublish) {
      failPublish = false;
      throw Error("lost connection");
    }
    return Object.assign(entry, value);
  }
  const run = (data = bytes) => finalize(input, data, context.GITHUB_SHA, api);
  await assert.rejects(run(Buffer.from("modified")));
  assert.equal(writes.length, 0);
  await assert.rejects(run(), /502/);
  await assert.rejects(run(), /lost connection/);
  const [asset] = entry.assets;
  const {digest} = asset;
  asset.digest = "wrong";
  await assert.rejects(run(), /archive mismatch/);
  assert.ok(entry.draft);
  asset.digest = digest;
  assert.equal((await run()).draft, false);
  await run();
  assert.deepEqual(writes, ["POST releases", "POST releases/42/assets?name=asset-library.tgz",
    "DELETE releases/assets/9", "POST releases/42/assets?name=asset-library.tgz", "PATCH releases/42", "PATCH releases/42"]);
  entry.body = "someone else's release";
  await assert.rejects(run(), /conflicting/);
});

test("registry visibility can take eight minutes and propagation retries are read-only", async () => {
  for (const visibleAt of [120_000, 475_000, Infinity]) {
    let elapsed = 0, writes = 0, reads = 0;
    const read = async () => {
      reads++;
      return elapsed >= visibleAt ? metadata("asset-library") : metadata();
    };
    const result = publish(release, read, () => writes++, async ms => { elapsed += ms; }, () => elapsed);
    if (visibleAt === Infinity) await assert.rejects(result, /visible/);
    else await result;
    assert.equal(writes, 1);
    assert.ok(reads > 2);
    assert.equal(elapsed, Math.min(480_000, Math.ceil(visibleAt / 10_000) * 10_000));
  }
});
