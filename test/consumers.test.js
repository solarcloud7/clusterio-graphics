import assert from "node:assert/strict";
import {test} from "node:test";
import {consumerEnvironments} from "../ci/consumers.mjs";

test("downstream commands cannot inherit the calling Git hook's checkout or index", () => {
  const hook = {
    GIT_DIR: "/caller/.git", GIT_WORK_TREE: "/caller", GIT_COMMON_DIR: "/caller/.git",
    GIT_INDEX_FILE: "/caller/index", GIT_OBJECT_DIRECTORY: "/caller/objects", GIT_PREFIX: "subdir/",
  };
  const config = {GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "helper"};
  const parent = {...hook, ...config, PATH: "tools", GITHUB_TOKEN: "example"};
  const {git, scripts} = consumerEnvironments(parent);
  for (const key of Object.keys(hook)) {
    assert.equal(git[key], undefined, key);
    assert.equal(scripts[key], undefined, key);
  }
  for (const [key, value] of Object.entries(config)) assert.equal(git[key], value);
  assert.deepEqual(scripts, {PATH: "tools"});
  assert.equal(parent.GIT_DIR, hook.GIT_DIR);
});
