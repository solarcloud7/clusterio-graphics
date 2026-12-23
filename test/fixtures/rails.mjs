import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {emitDump} from "./installation.mjs";
import {scenario, strip} from "./lifecycle.mjs";

export const track = {kind: "sprite", type: "straight-rail", name: "tram"};
export const pieces = ["stone_path_background", "stone_path", "ties", "backplates", "metals"];

export async function tracks(t) {
  const f = await scenario(t);
  const runs = [];
  const options = {...f.options, async run(binary, args, {cwd}) {
    const bytes = await readFile(join(cwd, "mods/mod-settings.dat"));
    const id = bytes.at(-1);
    const sprite = {filename: strip, width: 1, height: 1, variation_count: 2, shift: [0.5, 1]};
    const north = Object.fromEntries(pieces.map(name => [name, sprite]));
    if (args.includes("--dump-data")) {
      const pictures = {render_layers: {}, north, south: id === 34 ? {} :
        {...north, ties: {...sprite, shift: [1, 2]}}, rail_endings: [sprite],
        east: {...north, metals: {...sprite, variation_count: 1}}, west: {},
        northeast: {...north, ties: {...sprite, x: 1}}, southeast: {ties: sprite}};
      return emitDump(cwd, {item: {}, recipe: {}, [track.type]: {tram: {pictures}}});
    }
    assertCreate(args);
    runs.push(id);
    const rows = [{type: track.type, name: track.name, prototypeId1: id}];
    const log = ["0.000 Test; Factorio 2.1.25 (build 88022, full)", "0.100 Checksum for core: 1",
      "0.100 Checksum of base: 2", "0.100 Checksum of paint: 4", "0.100 Checksum of quality: 3",
      "0.100 Checksum of asset-library-rail-ids: 0", "0.200 Prototype list checksum: 123",
      "0.400 Script @__asset-library-rail-ids__/control.lua:12: Rail IDs " + JSON.stringify(rows)];
    await writeFile(join(cwd, "factorio-current.log"), log.join("\n"));
  }};
  return {...f, options, runs};
}

function assertCreate(args) {
  if (!args.includes("--create")) throw new Error("Unexpected game launch");
}
