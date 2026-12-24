import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {globSync, readFileSync} from "node:fs";
import test from "node:test";

const root = new URL("..", import.meta.url);
const read = path => readFileSync(new URL(path, root), "utf8");
const {scripts} = JSON.parse(read("package.json"));
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {cwd: root, encoding: "utf8"})
  .trim().split("\n");
// These need a real game, so somebody has to start them.
const manual = ["test:principal", "test:artwork"];

test("every test file is run by a script, and CI runs that script", () => {
  const automatic = Object.keys(scripts).filter(name => name.startsWith("test:") && scripts[name].includes("--test"));
  const run = new Set(automatic.flatMap(name => scripts[name].split(" ").filter(part => /\.(m?js)$/.test(part) && !part.includes("fixtures"))
    .flatMap(pattern => globSync(pattern, {cwd: root}))).map(path => path.replaceAll("\\", "/")));
  const tests = files.filter(path => /\.(test|browser)\.m?[jt]s$/.test(path) || /\.m?js$/.test(path) && /from "node:test"/.test(read(path)));
  assert.ok(tests.length > 40);
  assert.deepEqual(tests.filter(path => !run.has(path)), [], "No script runs these tests");
  const workflow = read(".github/workflows/ci.yml");
  for (const name of Object.keys(scripts).filter(name => name.startsWith("test:"))) {
    if (manual.includes(name) || name === "test:relay") continue;
    assert.ok(workflow.includes("pnpm run " + name), "CI doesn't run " + name);
  }
});

test("each script starts a file that exists", () => {
  for (const [name, command] of Object.entries(scripts)) for (const part of command.split(" ")) {
    if (/\.(m?[jt]s)$/.test(part)) assert.ok(globSync(part, {cwd: root}).length, name + " needs " + part);
  }
});
