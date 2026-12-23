import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {appendFile, readFile} from "node:fs/promises";
import {setTimeout as delay} from "node:timers/promises";
import {published, registry, releaseDir, releaseTag, verifyRelease} from "./release.mjs";

const repo = "solarcloud7/clusterio-graphics";
const env = process.env;
const git = (...args) => execFileSync("git", args, {encoding: "utf8"}).trim();

export function checkContext(context, event) {
  const tag = context.GITHUB_REF_NAME;
  releaseTag(tag);
  assert.equal(context.GITHUB_REPOSITORY, repo);
  assert.equal(context.GITHUB_EVENT_NAME, "push");
  assert.equal(context.GITHUB_REF_TYPE, "tag");
  assert.equal(context.GITHUB_REF, "refs/tags/" + tag);
  assert.equal(event.ref, context.GITHUB_REF);
  assert.ok(event.created && !event.deleted && !event.forced, "Expected a new tag");
  return tag;
}

async function github(path, method = "GET", value) {
  const upload = Buffer.isBuffer(value);
  const host = upload ? "uploads.github.com" : "api.github.com";
  const response = await fetch(`https://${host}/repos/${repo}/${path}`, {
    method, redirect: "error",
    headers: {Authorization: "Bearer " + env.GH_TOKEN,
      "Content-Type": upload ? "application/octet-stream" : "application/json"},
    body: upload ? value : JSON.stringify(value),
  });
  assert.ok(response.ok, `GitHub ${path} returned ${response.status}`);
  if (response.status !== 204) return response.json();
}

export async function checkTag(tag, context, readGit, api) {
  const ref = "refs/tags/" + tag;
  assert.equal(readGit("rev-parse", "HEAD"), context.GITHUB_SHA);
  assert.equal(readGit("rev-parse", "--verify", ref + "^{commit}"), context.GITHUB_SHA);
  readGit("merge-base", "--is-ancestor", context.GITHUB_SHA, "origin/main");
  assert.equal(readGit("rev-parse", "--verify", ref), context.TAG_OBJECT);
  const current = await api("git/ref/tags/" + tag);
  assert.equal(current.object.sha, context.TAG_OBJECT, "Tag changed after testing");
}

function newer(candidate, current, channel) {
  if (current === undefined) return true;
  assert.equal(releaseTag("v" + current).channel, channel);
  const numbers = version => version.split(/\.|-(?:alpha|beta|rc)\./).map(BigInt);
  const old = numbers(current);
  const delta = numbers(candidate).map((n, i) => n - old[i]).find(n => n !== 0n);
  return delta > 0n;
}

export function nextStep(release, metadata) {
  const {version, channel} = release;
  const info = metadata["asset-library"];
  if (published(release, "asset-library", info)) return "finalize";
  assert.ok(newer(version, info["dist-tags"][channel], channel), "Refusing a channel downgrade");
  return "publish";
}

function submit({channel, packages}) {
  const {GH_TOKEN, NODE_AUTH_TOKEN, NPM_TOKEN, ...npmEnv} = env;
  const archive = `./${releaseDir}/${packages["asset-library"].file}`;
  execFileSync("npm", ["publish", archive, "--ignore-scripts", "--access=public", "--provenance",
    "--registry=https://registry.npmjs.org/", "--tag", channel], {stdio: "inherit", env: npmEnv});
}

// Only the initial check can authorize a write. Registry propagation retries are read-only.
export async function publish(release, read, send, wait = delay, now = () => performance.now()) {
  if (nextStep(release, await read(release)) === "finalize") return;
  await send(release);
  const deadline = now() + 8 * 60_000;
  for (let attempt = 0; attempt <= 48; attempt++) {
    if (attempt) {
      const left = deadline - now();
      if (left <= 0) break;
      await wait(Math.min(10_000, left));
    }
    if (nextStep(release, await read(release)) === "finalize") return;
  }
  throw new Error("Published version is not visible yet. Re-run failed jobs after registry propagation.");
}

function notesFor(release) {
  const {name, integrity, shasum} = release.packages["asset-library"];
  return `[${name}@${release.version}](https://www.npmjs.com/package/${name}/v/${release.version})\n\n`
    + `- Integrity \`${integrity}\`\n- SHASUM \`${shasum}\``;
}

// Listing with write access also finds a draft left by an interrupted upload.
async function findRelease(tag, api) {
  for (let page = 1; ; page++) {
    const results = await api("releases?per_page=100&page=" + page);
    const matches = results.filter(item => item.tag_name === tag);
    assert.ok(matches.length <= 1, "Conflicting GitHub releases");
    if (matches.length || results.length < 100) return matches[0];
  }
}

export async function finalize(release, bytes, sha, api) {
  const {tag, channel} = release;
  const {file, integrity} = release.packages["asset-library"];
  assert.equal("sha512-" + createHash("sha512").update(bytes).digest("base64"), integrity);
  const digest = "sha256:" + createHash("sha256").update(bytes).digest("hex");
  const body = notesFor(release);
  const prerelease = channel !== "latest";
  const entry = await findRelease(tag, api) ?? await api("releases", "POST", {
    tag_name: tag, target_commitish: sha, name: tag, body, prerelease, draft: true,
  });
  assert.ok(entry.tag_name === tag && entry.name === tag && entry.prerelease === prerelease
    && entry.body?.replaceAll("\r\n", "\n").trim() === body, "Inspect conflicting GitHub release");
  const path = "releases/" + entry.id;
  let asset = entry.assets.find(item => item.name === file);
  // GitHub can leave an empty placeholder when its upload server returns 502.
  if (entry.draft && asset?.state === "starter" && asset.size === 0) {
    await api("releases/assets/" + asset.id, "DELETE");
    asset = undefined;
  }
  if (!asset) {
    assert.ok(entry.draft, "Published release lacks the tested archive");
    asset = await api(path + "/assets?name=" + file, "POST", bytes);
  }
  assert.ok(asset.name === file && asset.state === "uploaded" && asset.size === bytes.length
    && asset.digest === digest, "GitHub archive mismatch");
  if (!entry.draft) return entry;
  const result = await api(path, "PATCH", {draft: false});
  assert.ok(result.tag_name === tag && !result.draft, "GitHub release is still a draft");
  return result;
}

if (import.meta.main) {
  const tag = checkContext(env, JSON.parse(await readFile(env.GITHUB_EVENT_PATH, "utf8")));
  const release = await verifyRelease(tag);
  await checkTag(tag, env, git, github);
  if (process.argv[2] === "publish") {
    await publish(release, registry, submit);
  } else {
    assert.equal(process.argv[2], "finalize");
    assert.equal(nextStep(release, await registry(release)), "finalize", "Verify npm before creating a release");
    const bytes = await readFile(releaseDir + "/" + release.packages["asset-library"].file);
    const result = await finalize(release, bytes, env.GITHUB_SHA, github);
    console.log(result.html_url);
  }
  await appendFile(env.GITHUB_STEP_SUMMARY, notesFor(release) + "\n");
}
