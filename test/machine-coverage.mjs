// node test/machine-coverage.mjs dump.json [A|B|C|D|all] [report.json]
// Works on a local --dump-data file. The report contains pack-specific material.
import {readFileSync, writeFileSync} from "node:fs";
import {machinePicture} from "@solarcloud7/clusterio-asset-library/machines";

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

// Independently inventory fields that actually reference textures, including unknown wrappers.
// A path to a selected child accounts for its group. Enumerate graphics-set members and lists
// separately so one good body cannot hide a sibling visual. Alternative directions are poses.
const texture = value => /\.(?:png|dds|webp|jpe?g|bmp|tga)"/i.test(JSON.stringify(value));
function artwork(prototype, root) {
  const fields = [];
  for (const [key, value] of Object.entries(prototype)) {
    if (key === "name" || !texture(value)) continue;
    if (key !== root) fields.push(key);
    else for (const [field, part] of Object.entries(value)) {
      const path = root + "." + field;
      if (Array.isArray(part)) {
        for (const [i, item] of part.entries()) if (texture(item)) fields.push(path + "[" + i + "]");
      } else if (texture(part)) fields.push(path);
    }
  }
  return fields;
}

const entities = [];
for (const [section, types] of Object.entries(groups)) {
  for (const type of types) for (const prototype of Object.values(dump[type] ?? {})) {
    const special = prototype.graphics_set?.working_visualisations?.some(v => v.enabled_by_name || v.animation?.stripes);
    const owner = section === "shared" && special ? "A" : section;
    if (group !== "all" && owner !== group) continue;
    const poses = [];
    for (const root of ["graphics_set", "graphics_set_flipped", "wet_mining_graphics_set", "wet_mining_graphics_set_flipped"]) {
      if (root !== "graphics_set" && !prototype[root]) continue;
      const fields = artwork(prototype, root);
      for (const direction of [0, 4, 8, 12]) {
        const options = {direction, wet: root.startsWith("wet"), flipped: root.endsWith("flipped")};
        const {layers, gaps, excluded, bounds} = machinePicture(prototype, options);
        const mentions = [...layers, ...gaps, ...excluded].map(item => item.path);
        const unmentioned = fields.filter(field => !mentions.some(p => p === field || p.startsWith(field + ".") ||
          p.startsWith(field + "[") || field.startsWith(p + "[") || (p !== root && field.startsWith(p + "."))));
        poses.push({root, direction, layers, gaps, excluded, unmentioned, bounds});
      }
    }
    entities.push({type, name: prototype.name, group: owner, poses});
  }
}
if (!entities.length) throw Error("No machine prototypes found");
function summarize(rows) {
  return {total: rows.length, withLayers: rows.filter(ps => ps.every(p => p.layers.length)).length,
    withGaps: rows.filter(ps => ps.some(p => p.gaps.length)).length,
    unmentioned: rows.filter(ps => ps.some(p => p.unmentioned.length)).length,
    complete: rows.filter(ps => ps.every(p => p.layers.length && !p.gaps.length && !p.unmentioned.length)).length};
}
const summary = {north: summarize(entities.map(e => [e.poses[0]])), all: summarize(entities.map(e => e.poses)),
  poses: summarize(entities.flatMap(e => e.poses.map(p => [p])))};
const report = JSON.stringify({summary, entities}, null, 2);
if (output) {
  writeFileSync(output, report + "\n");
  console.log(JSON.stringify(summary));
  for (const {name, poses} of entities) {
    const missing = [...new Set(poses.flatMap(p => p.unmentioned))];
    const gaps = [...new Set(poses.flatMap(p => p.gaps.map(g => g.path + ":" + g.reason)))];
    if (missing.length || gaps.length) console.log(name, {missing, gaps});
  }
} else console.log(report);
if (summary.all.unmentioned) process.exitCode = 1;
