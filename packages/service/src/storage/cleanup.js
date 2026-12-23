import {readdir, rm} from "node:fs/promises";
import {join} from "node:path";
import {claim} from "./lease.js";
import {check, isDigest, readRecord} from "./store.js";

async function* records(root, kind, addressed = false) {
  const dir = join(root, kind);
  let files;
  try { files = await readdir(dir); }
  catch (error) {
    if (error.code !== "ENOENT") throw error;
    return;
  }
  for (const file of files) {
    if (!file.endsWith(".json")) continue;
    const path = join(dir, file);
    const key = file.slice(0, -5);
    const value = await readRecord(path, addressed ? key : undefined);
    check(value && (!addressed || isDigest(key)), "Invalid storage record");
    yield {path, key, value};
  }
}

// Local administration only. Even a non-current revision can belong to a
// disconnected renderer. Every retained revision protects its original trees.
export async function cleanup(directory, manifest, apply = false) {
  check(isDigest(manifest), "Specify the full source manifest identity");
  const {store, release} = await claim(directory);
  const {root} = store;
  try {
    const target = join(root, "manifests", manifest + ".json");
    const source = await readRecord(target, manifest);
    check(source, "Unknown source manifest");
    const revisions = [], pointers = [], selections = [];
    const shared = new Set();
    const objects = new Map(source.files.map(file => [file.sha256, file.size]));
    for await (const {key, value} of records(root, "manifests", true)) {
      if (key === manifest) continue;
      for (const file of value.files) if (objects.has(file.sha256)) shared.add(file.sha256);
    }
    for await (const {key, value} of records(root, "revisions", true)) {
      if (value.pins.installation === manifest || value.pins.mods.includes(manifest)) revisions.push(key);
    }
    for (const kind of ["archives", "installations"]) {
      for await (const record of records(root, kind)) {
        if (record.value.id === manifest) pointers.push(record);
      }
    }
    const state = await readRecord(join(root, "assignments.json"));
    for (const [name, {spec}] of Object.entries(state?.selections ?? {})) {
      if (spec.installation === manifest || pointers.some(({key}) =>
        (!spec.installation && spec.game === key) || spec.mods.some(pin => pin.sha1 === key))) selections.push(name);
    }
    const unique = [...objects.keys()].filter(sha => !shared.has(sha));
    const files = unique.map(store.path);
    const blocked = !!(revisions.length || selections.length);
    const preview = {manifest, kind: source.kind, revisions, selections, shared: shared.size, blocked,
      associations: pointers.map(p => p.key), exclusive: unique.length,
      exclusiveBytes: unique.reduce((sum, sha) => sum + objects.get(sha), 0), removed: false};
    if (apply && !blocked) {
      // Withdraw the associations before deleting only that view and its
      // exclusive objects. The manifest is last so an interrupted run can retry.
      for (const {path} of pointers) await rm(path);
      await rm(join(root, "views", manifest), {recursive: true, force: true, maxRetries: 3});
      for (const file of files) await rm(file, {force: true});
      await rm(target);
      preview.removed = true;
    }
    return preview;
  } finally { await release(); }
}
