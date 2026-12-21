import assert from "node:assert/strict";
import {execFileSync, execSync} from "node:child_process";
import {copyFile, lstat, mkdir, mkdtemp, realpath, rm, symlink} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {dirname, join, resolve} from "node:path";

// The paired checkout supplies the current consumer integration. No historical
// repository pins or compatibility suites participate in this development check.
const files = ["package.json", "pnpm-*.yaml", "*.ts", "tsconfig*.json", "vite*.js", "discord/", "lib/",
  "ci/graphics.test.mjs", "test/lib/", "test/fixtures/chat-relay-v1.json", "web/"];

// A Git hook can export its own repository, worktree, object store and index.
// Changing cwd alone would leave subsequent Git commands targeting that checkout.
export function consumerEnvironments(parent = process.env) {
  const local = new Set(execFileSync("git", ["rev-parse", "--local-env-vars"], {encoding: "utf8"}).trim().split(/\s+/));
  const git = {...parent, GIT_TERMINAL_PROMPT: "0"};
  const scripts = {...parent};
  for (const key of Object.keys(parent)) {
    const name = key.toUpperCase();
    // Keep injected credential helpers and HTTPS configuration for the clone.
    if (local.has(name) && name !== "GIT_CONFIG_COUNT") delete git[key];
    if (local.has(name) || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(name)
      || ["GH_TOKEN", "GITHUB_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN"].includes(name)) delete scripts[key];
  }
  return {git, scripts};
}

// Copy just the tracked inputs from the explicitly trusted working tree, including
// its uncommitted changes. The frozen development link targets the unpacked candidate.
async function copyRelay(source, files, cwd, workspace, env) {
  const tracked = execFileSync("git", ["ls-files", "-z", "--", ...files], {cwd: source, env, encoding: "utf8"});
  for (const file of tracked.split("\0").filter(Boolean)) {
    const input = join(source, file);
    assert.ok((await lstat(input)).isFile(), "Expected a regular file in Chat Relay");
    const dest = join(cwd, file);
    await mkdir(dirname(dest), {recursive: true});
    await copyFile(input, dest);
  }
  await symlink(workspace, join(dirname(cwd), "clusterio-graphics"), "junction");
}

export async function runRelay(workspace) {
  if (!process.env.CHAT_RELAY_CHECKOUT) throw new Error("Set CHAT_RELAY_CHECKOUT to a trusted Chat Relay working tree");
  const source = resolve(process.env.CHAT_RELAY_CHECKOUT);
  const {git, scripts} = consumerEnvironments();
  const temp = await mkdtemp(join(tmpdir(), "asset-consumer-"));
  const cwd = join(temp, "chat_relay");
  try {
    await copyRelay(source, files, cwd, workspace, git);
    execSync("corepack pnpm install --ignore-scripts --frozen-lockfile", {cwd, stdio: "inherit", env: scripts});
    const name = "@solarcloud7/clusterio-asset-library";
    const entry = createRequire(join(cwd, "package.json")).resolve(name);
    assert.equal(await realpath(entry), await realpath(join(workspace, "packages/asset-library/index.js")),
      "Chat Relay did not resolve the unpacked candidate");
    execSync("corepack pnpm run test:graphics", {cwd, stdio: "inherit", env: {...scripts, GRAPHICS_CHECKOUT: workspace}});
    console.log("Passed Chat Relay", source);
  } finally {
    await rm(temp, {recursive: true, force: true, maxRetries: 3});
  }
}
