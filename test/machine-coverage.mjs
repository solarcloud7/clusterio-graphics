// node test/machine-coverage.mjs dump.json [A|B|C|D|all] [report.json]
// Works on a local --dump-data file. The report contains pack-specific material.
// Counts the machines and poses that are complete, that report gaps, and that lose a texture without saying so.
import {readFileSync, writeFileSync} from "node:fs";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";
import {unmentioned} from "./fixtures/machine-parts.mjs";

const groups = {
  A: ["beacon"],
  B: ["lab", "generator", "boiler", "burner-generator", "reactor"],
  C: ["fusion-generator", "offshore-pump", "thruster", "asteroid-collector"],
  D: ["rocket-silo", "agricultural-tower"],
  shared: ["assembling-machine", "mining-drill", "furnace", "fusion-reactor"],
};
const [input, group = "all", output] = process.argv.slice(2);
if (!input || !(group === "all" || Object.hasOwn(groups, group))) throw Error("Supply a dump and optional group");
const dump = JSON.parse(readFileSync(input, "utf8"));

const entities = [];
for (const [section, types] of Object.entries(groups)) {
  for (const type of types) for (const prototype of Object.values(dump[type] ?? {})) {
    const special = prototype.graphics_set?.working_visualisations?.some(v => v.enabled_by_name || v.animation?.stripes);
    const owner = section === "shared" && special ? "A" : section;
    if (group !== "all" && owner !== group) continue;
    const poses = [];
    for (const root of ["graphics_set", "graphics_set_flipped", "wet_mining_graphics_set", "wet_mining_graphics_set_flipped"]) {
      if (root !== "graphics_set" && !prototype[root]) continue;
      for (const direction of [0, 4, 8, 12]) {
        const options = {direction, wet: root.startsWith("wet"), flipped: root.endsWith("flipped")};
        const picture = machinePicture(prototype, options);
        poses.push({root, direction, ...picture, silent: unmentioned(prototype, picture)});
      }
    }
    entities.push({type, name: prototype.name, group: owner, poses});
  }
}
if (!entities.length) throw Error("No machine prototypes found");
function summarize(rows) {
  const count = test => rows.filter(poses => poses.some(test)).length;
  return {total: rows.length, complete: rows.length - count(p => !p.layers.length || p.gaps.length || p.silent.length),
    withGaps: count(p => p.gaps.length), withSilentlyMissingParts: count(p => p.silent.length)};
}
const summary = {machines: summarize(entities.map(e => e.poses)), poses: summarize(entities.flatMap(e => e.poses.map(p => [p])))};
if (output) {
  writeFileSync(output, JSON.stringify({summary, entities}, null, 2) + "\n");
  console.log(JSON.stringify(summary));
  for (const {name, poses} of entities) {
    const silent = [...new Set(poses.flatMap(p => p.silent))];
    const gaps = [...new Set(poses.flatMap(p => p.gaps.map(g => g.path + ": " + g.reason)))];
    if (silent.length || gaps.length) console.log(name, {silent: silent.length, gaps});
  }
} else console.log(JSON.stringify({summary, entities}, null, 2));
if (summary.machines.withSilentlyMissingParts) process.exitCode = 1;
