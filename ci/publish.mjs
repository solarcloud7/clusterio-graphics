import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {appendFile} from "node:fs/promises";
import {libraries, published, registry, releaseDir, releaseTag, verifyRelease} from "./release.mjs";

const repo = "solarcloud7/clusterio-graphics";
const env = process.env;
const git = (...args) => execFileSync("git", args, {encoding: "utf8"}).trim();

export function validateSource(tag, artifact, run, sha, repositoryId) {
  releaseTag(tag);
  const source = artifact.workflow_run;
  assert.ok(!artifact.expired && source.repository_id === repositoryId && source.head_repository_id === repositoryId);
  assert.equal(run.id, source.id);
  assert.equal(run.path, ".github/workflows/ci.yml");
  assert.equal(run.event, "push");
  assert.equal(run.conclusion, "success");
  assert.equal(run.head_branch, tag);
  assert.equal(run.head_sha, sha);
  assert.equal(source.head_sha, sha);
  assert.equal(artifact.name, `graphics-${tag}-${run.run_attempt}`);
}

async function github(path, options = {}) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    ...options, headers: {Authorization: "Bearer " + env.GH_TOKEN, "Content-Type": "application/json"},
  });
  if (response.status === 404) return null;
  assert.ok(response.ok, `GitHub ${path} returned ${response.status}`);
  return response.json();
}

async function source(tag) {
  releaseTag(tag);
  const auto = env.GITHUB_EVENT_NAME !== "workflow_dispatch";
  if (auto && await github("releases/tags/" + tag)) return;
  if (auto && !git("tag", "--list", tag)) return;
  const sha = git("rev-parse", "--verify", `refs/tags/${tag}^{commit}`);
  git("merge-base", "--is-ancestor", sha, "origin/main");
  let id = env.ARTIFACT_ID;
  if (!id) {
    const runs = await github(`actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&per_page=100`);
    const run = runs.workflow_runs.find(item => item.head_branch === tag);
    if (auto && (!run || run.status !== "completed")) return;
    assert.equal(run?.conclusion, "success", "Expected a successful tag CI run");
    const result = await github(`actions/runs/${run.id}/artifacts`);
    id = String(result.artifacts.find(item => item.name === `graphics-${tag}-${run.run_attempt}`)?.id);
  }
  assert.match(id, /^[1-9]\d*$/);
  const artifact = await github("actions/artifacts/" + id);
  const run = await github("actions/runs/" + artifact.workflow_run.id);
  validateSource(tag, artifact, run, sha, Number(env.GITHUB_REPOSITORY_ID));
  const object = git("rev-parse", "--verify", "refs/tags/" + tag);
  await appendFile(env.GITHUB_OUTPUT, `run_id=${run.id}\nartifact_id=${id}\nsha=${sha}\nobject=${object}\n`);
}

function newer(candidate, current, channel) {
  if (!current || current === "0.0.0-stage") return true;
  assert.equal(releaseTag("v" + current).channel, channel);
  const numbers = version => version.split(/\.|-(?:alpha|beta|rc)\./).map(BigInt);
  const old = numbers(current);
  const delta = numbers(candidate).map((n, i) => n - old[i]).find(n => n !== 0n);
  return delta > 0n;
}

export function nextStep(release, metadata) {
  const {version, channel} = release;
  const [catalog, exporter] = libraries.map(key => {
    const info = metadata[key];
    if (published(release, key, info)) return true;
    assert.ok(newer(version, info["dist-tags"][channel], channel), "Refusing a channel downgrade");
    return false;
  });
  assert.ok(catalog || !exporter, "Exporter is public without its catalog");
  return !catalog ? "stage-catalog" : !exporter ? "stage-exporter" : "finalize";
}

export function authorize(request, next, attempt, confirmed, reserved) {
  if (request === "status") return "status";
  if (request !== "auto") assert.equal(request, next, `Only ${next} is available for this pair`);
  if (next === "finalize") return next;
  if (reserved) return "wait";
  assert.equal(attempt, "1", "Inspect pending stages before starting a new dispatch");
  if (request !== "auto") assert.equal(confirmed, "true", "Confirm no pending npm stage for this package and version");
  return next;
}

async function finalize(release, notes) {
  const {tag, channel} = release;
  const existing = await github("releases/tags/" + tag);
  if (existing) {
    assert.ok(!existing.draft && existing.body.trim() === notes.trim(), "Inspect existing GitHub release");
    console.log("Already finalized");
    return;
  }
  // One API call creates the release and notes.
  const created = await github("releases", {method: "POST", body: JSON.stringify({
    tag_name: tag, target_commitish: env.TAG_SHA, name: tag, body: notes, prerelease: channel !== "latest",
  })});
  assert.ok(created?.html_url);
  console.log(created.html_url);
}

async function publish(tag, mode) {
  const release = await verifyRelease(tag);
  const next = nextStep(release, await registry(release));
  const notes = Object.values(release.packages).map(({name, integrity, shasum}) =>
    `[${name}@${release.version}](https://www.npmjs.com/package/${name}/v/${release.version})\n\n`
    + `- Integrity \`${integrity}\`\n- SHASUM \`${shasum}\``).join("\n\n");
  await appendFile(env.GITHUB_STEP_SUMMARY, `${notes}\n\nNext eligible operation based on public versions: ${next}\n`);
  if (mode === "plan") {
    const label = `npm-${next}-${tag}`;
    const reserved = next !== "finalize" && await github("labels/" + label);
    const operation = authorize(env.OPERATION, next, env.GITHUB_RUN_ATTEMPT, env.NO_PENDING, reserved);
    await appendFile(env.GITHUB_OUTPUT, `operation=${operation}\nlabel=${label}\n`);
    if (reserved) await appendFile(env.GITHUB_STEP_SUMMARY, `\n${label} already reserved. Inspect npm before recovery.\n`);
    return;
  }
  assert.equal(env.PLANNED, next, "Registry changed after preflight");
  const ref = await github("git/ref/tags/" + tag);
  assert.equal(ref.object.sha, env.TAG_OBJECT, "Tag changed after preflight");
  if (mode === "finalize" && next === "finalize") return finalize(release, notes);
  assert.equal(mode, "stage");
  assert.equal(env.GITHUB_RUN_ATTEMPT, "1");
  assert.ok(next.startsWith("stage-"));
  const pkg = release.packages[next.slice("stage-".length)];
  const {GH_TOKEN, ...npmEnv} = env;
  execFileSync("npm", ["stage", "publish", `./${releaseDir}/${pkg.file}`, "--ignore-scripts", "--access=public",
    "--provenance=false", "--registry=https://registry.npmjs.org/", "--tag", release.channel], {stdio: "inherit", env: npmEnv});
  await appendFile(env.GITHUB_STEP_SUMMARY, `\nCompare the SHASUM for ${pkg.name} before approving on npm with 2FA.\n`);
}

if (import.meta.main) {
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.ok(["workflow_dispatch", "workflow_run", "schedule"].includes(env.GITHUB_EVENT_NAME));
  if (env.GITHUB_EVENT_NAME === "workflow_dispatch") assert.notEqual(env.OPERATION, "auto");
  if (process.argv[2] === "source") await source(env.TAG);
  else await publish(env.TAG, process.argv[2]);
}
