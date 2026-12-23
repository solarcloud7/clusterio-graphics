import {mkdir, readFile, writeFile} from "node:fs/promises";
import {dirname, join} from "node:path";
import {createVerified} from "@solarcloud7/clusterio-asset-library/offline";
import {once} from "../concurrency.js";
import {check, digest, identity, readRecord, writeRecord} from "../storage/store.js";

const probe = "asset-library-rail-ids";
const method = "rail-ids-v1";
export const groundTypes = ["straight-rail", "half-diagonal-rail", "curved-rail-a", "curved-rail-b"];

export function groundRails(pack) {
  return groundTypes.flatMap(type => Object.keys(pack.prototypes[type] ?? {}).map(name => ({type, name})));
}

function verify(pack, record, script) {
  const expected = pack.definitionIdentity;
  const {revision, runtime, rows} = record;
  check(record.method === method && record.script === digest(script) && revision === pack.revision &&
    record.inputKey === expected.inputKey && runtime.build === expected.build && runtime.edition === expected.edition &&
    runtime.prototypeChecksum === expected.prototypeChecksum && runtime.checksums[probe] === "0" &&
    Object.keys(runtime.checksums).length === Object.keys(expected.checksums).length + 1 &&
    Object.entries(expected.checksums).every(([name, sum]) => runtime.checksums[name] === sum),
  "Conflicting rail measurement identity");
  const remaining = new Map(groundRails(pack).map(({name, type}) => [name, type]));
  check(Array.isArray(rows), "Missing rail IDs");
  let previous = 0;
  for (const {name, type, prototypeId1} of rows) {
    check(remaining.get(name) === type && remaining.delete(name) && Number.isInteger(prototypeId1) &&
      prototypeId1 > previous && prototypeId1 <= 65535, "Contradictory rail IDs");
    previous = prototypeId1;
  }
  check(!remaining.size, "Missing measured rail ID");
  return {rows, captureDigest: identity(record)};
}

async function capture(pack, inputs, script, {run, timeoutMs}) {
  const {game, mods, inputKey, settingsSha256} = pack.definitionIdentity;
  const {executable, builtins, roots, settings, attachMods} = inputs;
  const enabled = new Set(mods.map(mod => mod.name));
  check(!enabled.has(probe) && !builtins.includes(probe) && digest(settings ?? "") === settingsSha256,
    "Incompatible rail measurement inputs");
  enabled.add(probe);
  const manifest = [...new Set([...builtins, ...enabled])].map(name => ({name, enabled: enabled.has(name)}));
  const request = {inputs: {game, mods: [...mods, {name: probe}]}, manifest, async prepare(dir) {
    await attachMods(dir);
    const path = join(dir, probe + "_1.0.0");
    await mkdir(path);
    await writeFile(join(path, "info.json"), JSON.stringify({name: probe, version: "1.0.0",
      title: "Rail IDs", author: "Asset Library", factorio_version: game.split(".").slice(0, 2).join(".")}));
    await writeFile(join(path, "control.lua"), script);
    return {binary: executable, data: dirname(roots.core)};
  }};
  const {runtime, log} = await createVerified({request, settings, timeoutMs, run});
  const reports = [...log.matchAll(/^\s*[\d.]+ Script @__asset-library-rail-ids__\/control\.lua:\d+: Rail IDs (.+)$/gm)];
  check(reports.length === 1, "Missing or contradictory rail measurement");
  return {method, revision: pack.revision, inputKey, script: digest(script), runtime, rows: JSON.parse(reports[0][1])};
}

// Only explicit profile reads enter here. Retain the observation independently of
// any selector version. A retry after failure must start with a clean workspace.
export function railMeasurements(store, resolver, options) {
  const pending = new Map(), failed = new Set();
  const gap = Object.freeze({reason: "Missing or contradictory rail ID evidence"});
  function coolDown(revision) {
    failed.add(revision);
    setTimeout(() => failed.delete(revision), 60_000).unref();
  }
  return pack => once(pending, pack.revision, async () => {
    const {revision} = pack;
    if (failed.has(revision)) return gap;
    const file = join(store.root, method, revision + ".json");
    try {
      const script = await readFile(new URL("./rail-ids.lua", import.meta.url));
      const saved = await readRecord(file);
      if (saved) return verify(pack, saved, script);
      const record = await resolver.withMeasurementInputs(pack, inputs => capture(pack, inputs, script, options));
      const result = verify(pack, record, script);
      await writeRecord(file, record);
      return result;
    } catch {
      // Only an explicit request can retry. Never persist a failure or expose game logs.
      coolDown(revision);
      return gap;
    }
  });
}
