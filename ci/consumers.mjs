import assert from "node:assert/strict";
import {execFileSync, execSync} from "node:child_process";
import {mkdtemp, realpath, rename, rm, symlink} from "node:fs/promises";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import {join} from "node:path";

// Pin reviewed consumer code. Only restore inputs used by the synthetic suites.
const consumers = [
  {
    repo: "solarcloud7/factograph",
    commit: "a9c0eab1d16ce293f2e94e54da9f4238e9d14bfa",
    files: ["native-rail-runtime/package*.json", "src/native-rail-manifest.mjs", "src/native-rail-png.mjs",
      "src/native-rail-renderer.mjs", "src/native-texture.mjs", "test/native-texture.test.mjs",
      "test/native-rail-renderer.test.mjs"],
    runtime: "native-rail-runtime",
    test: "node --test test/native-texture.test.mjs test/native-rail-renderer.test.mjs",
  },
  {
    repo: "solarcloud7/clusterio-atlas",
    commit: "4fad942433c06a5b0d5754c35ba3f797e349268b",
    files: ["package*.json", "tools/contracts/graphics/", "tools/sprites/**/*.mjs", "tools/sprites/*.json",
      "tools/ping-preview/*.mjs", "tools/sprite-render-band-contract.mjs", "services/atlas-api/*.mjs",
      "web/sprites/movers/manifest.json", "web/sprites/movers/sprite.json",
      "docker/seed-data/external_plugins/clusterio_atlas/icon-key.ts",
      "docker/seed-data/external_plugins/clusterio_atlas/bake-lib/capture-geometry.ts"],
    test: "node --test tools/contracts/graphics/atlas.test.mjs tools/contracts/graphics/published.test.mjs",
  },
  {
    repo: "PHIDIAS0303/chat_relay",
    commit: "c2e96667915b907b85a8ec7816c5b7a584aab549",
    files: ["package.json", "pnpm-*.yaml", "*.ts", "tsconfig*.json", "vite*.js", "discord/", "lib/",
      "ci/graphics.test.mjs", "test/lib/", "test/fixtures/chat-relay-v1.json", "web/"],
    install: "corepack pnpm install --ignore-scripts --frozen-lockfile",
    test: "corepack pnpm run test:graphics",
  },
];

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

function checkout({repo, commit, files}, cwd, env) {
  const git = (...args) => execFileSync("git", ["-c", "core.autocrlf=false", ...args], {cwd, stdio: "inherit", env});
  git("clone", "--quiet", "--filter=blob:none", "--no-checkout", "--depth=1", "--revision=" + commit,
    "https://github.com/" + repo + ".git", ".");
  const target = ["--git-dir=.git", "--work-tree=."];
  git(...target, "sparse-checkout", "set", "--no-cone", ...files.map(path => "/" + path));
  git(...target, "checkout", "--quiet", "--detach", commit);
}

// The package check has already unpacked both archives and installed their
// frozen dependencies. Keep the consumer's lockfile intact and swap only its
// direct library dependency in a disposable directory.
export async function runConsumers(workspace) {
  const candidate = join(workspace, "packages/asset-library");
  const {git, scripts} = consumerEnvironments();
  for (const consumer of consumers) {
    const cwd = await mkdtemp(join(tmpdir(), "asset-consumer-"));
    try {
      console.log("Testing", consumer.repo, consumer.commit);
      checkout(consumer, cwd, git);
      const runtime = join(cwd, consumer.runtime ?? ".");
      execSync(consumer.install ?? "npm ci --ignore-scripts --no-audit --no-fund",
        {cwd: runtime, stdio: "inherit", env: scripts});
      const name = "@solarcloud7/clusterio-asset-library";
      const installed = join(runtime, "node_modules", name);
      await rename(installed, join(cwd, "registry-copy"));
      await symlink(candidate, installed, "junction");
      const entry = createRequire(join(runtime, "package.json")).resolve(name);
      assert.equal(await realpath(entry), await realpath(join(candidate, "index.js")),
        "Consumer did not resolve the unpacked candidate");
      execSync(consumer.test, {cwd, stdio: "inherit", env: {...scripts, GRAPHICS_CHECKOUT: workspace}});
      console.log("Passed", consumer.repo, consumer.commit);
    } finally {
      await rm(cwd, {recursive: true, force: true, maxRetries: 3});
    }
  }
}
