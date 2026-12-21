// Generate one synthetic mod and a matching reference plan outside the workspace.
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {resolve, join} from "node:path";
import {buffer} from "node:stream/consumers";
import {ZipFile} from "yazl";

if (!process.argv[2]) throw new Error("Usage: node test/capture-fixture.mjs NEW_DIRECTORY");
const directory = resolve(process.argv[2]);
await mkdir(directory);
const mods = ["base", "elevated-rails", "quality", "recycler", "space-age"]
  .map(name => ({name, enabled: true, version: "2.1.25"}));
const metadata = {name: "graphics-signal-check", version: "1.0.0", dependencies: ["base", "elevated-rails", "space-age"],
  title: "Synthetic signal check", author: "Local", factorio_version: "2.1"};
const lua = `
for _,kind in ipairs({"rail-signal","rail-chain-signal"}) do
 local s=table.deepcopy(data.raw[kind][kind])
 local item=table.deepcopy(data.raw.item[kind])
 local name="reference-"..kind
 s.name=name
 item.name=name
 item.place_result=name
 s.minable={mining_time=0.1,result=name}
 for _,field in ipairs({"elevated_picture_set","ground_picture_set"}) do
  local set=s[field]
  set.structure.layers[1].tint={r=0.35,g=0.95,b=1.0}
  local index=set.signal_color_to_structure_frame_index
  index.green,index.red=index.red,index.green
 end
 data:extend({s,item})
end
`;
const zip = new ZipFile();
const bytes = buffer(zip.outputStream);
const prefix = metadata.name + "_" + metadata.version;
function add(file, data) {
  zip.addBuffer(Buffer.from(data), prefix + "/" + file, {mtime: new Date("2000-01-01T12:00:00Z")});
}
add("info.json", JSON.stringify(metadata));
add("data-final-fixes.lua", lua);
zip.end();
await writeFile(join(directory, prefix + ".zip"), await bytes);
mods.push({name: metadata.name, version: metadata.version, enabled: true});
await writeFile(join(directory, "mod-list.json"), JSON.stringify({mods}));

const scene = JSON.parse(await readFile(new URL("../packages/capture/upperRegular-line.json", import.meta.url)));
scene.name = "Custom transitions";
scene.frames = [55, 95, 125, 155, 190];
const center = scene.entities[3];
scene.entities.push({...center, place: 170});
center.place = 70;
center.remove = 140;
scene.entities[8].type = "rail-chain-signal";
for (const signal of [scene.entities[7], scene.entities[8]]) signal.name = "reference-" + signal.type;
scene.entities.push({type: "locomotive", name: "locomotive", x: 101505, y: -4091, layer: 1,
  direction: 0, place: 105, remove: 135});
await writeFile(join(directory, "transitions.json"), JSON.stringify(scene, null, 2));
