import {readFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {buildCatalog, openSources} from "./index.js";

const [config, output] = process.argv.slice(2);
if (!config || !output) throw new Error("Usage: pnpm export-pack <pack.json> <output-directory>");
const read = async file => JSON.parse(await readFile(file, "utf8"));
const {packId, revision, roots, prototypes, defines} = await read(config);
const local = name => resolve(dirname(config), name);
const sources = openSources(Object.fromEntries(Object.entries(roots).map(([mod, file]) => [mod, local(file)])));
try {
  const {entries, sheets} = await buildCatalog({
    packId, revision, directory: output, readTexture: sources.readTexture,
    prototypes: await read(local(prototypes)), defines: await read(local(defines)),
  });
  const kb = sheets.reduce((total, sheet) => total + sheet.bytes, 0) / 1000;
  console.log(entries.length + " icons, " + sheets.length + " sheet(s), " + kb.toFixed(1) + " KB");
} finally {
  await sources.close();
}
