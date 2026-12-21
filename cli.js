import {readFile} from "node:fs/promises";
import {dirname, resolve} from "node:path";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

const [config, output] = process.argv.slice(2);
if (!config || !output) throw new Error("Usage: pnpm export-pack <pack.json> <output-directory>");
const input = JSON.parse(await readFile(config, "utf8"));
const local = name => resolve(dirname(config), name);
const {catalog, definitionIdentity, cached, stats} = await AssetLibrary.buildFromGame({
  packId: input.packId, game: input.game, mods: input.mods, directory: resolve(output),
  roots: Object.fromEntries(Object.entries(input.roots).map(([mod, file]) => [mod, local(file)])),
  executable: input.executable && local(input.executable),
  settings: input.settings ? await readFile(local(input.settings)) : undefined,
  cacheDirectory: local(input.cacheDirectory ?? "graphics-cache"),
});
console.log(JSON.stringify({packId: catalog.packId, revision: catalog.revision, entries: catalog.entries.length,
  images: catalog.sheets.length, definitionIdentity, cached, stats}, null, 2));
