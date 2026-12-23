import {readFile, writeFile} from "node:fs/promises";
import {join} from "node:path";
import {emitDump, image, installation, art} from "./installation.mjs";

export const strip = "__base__/lights.png";
export const shadow = "__base__/shadow.png";
export const item = {kind: "icon", category: "item", name: "iron-plate"};
export const signal = {kind: "sprite", type: "rail-signal", name: "signal",
  state: {direction: "east", elevation: "elevated", color: "green"}};
export const rail = {kind: "sprite", type: "straight-rail", name: "rail", state: {direction: "north", variation: 1}};
export const settings = value => Buffer.from([2, 0, 1, 0, 25, 0, 0, 0, 0, value]).toString("base64");

export function prototypes(setting = 0) {
  const swap = setting === 1;
  const frame = {filename: strip, width: 1, height: 1, line_length: 2, frame_count: 2, direction_count: 1};
  const pictures = {
    signal_color_to_structure_frame_index: {green: swap ? 1 : 0, red: swap ? 0 : 1},
    structure_render_layer: "elevated-rail-stone-path",
    structure: {layers: [
      {...frame, draw_as_shadow: true, filename: shadow},
      {...frame, shift: [setting === 2 ? 4 : 0, 0], scale: 0.5},
      {...frame, tint: setting === 3 ? [0.25, 1, 1] : [0.5, 1, 1], draw_as_light: true, blend_mode: "additive"},
    ]},
  };
  return {
    item: {"iron-plate": {icon: swap ? "__base__/unused.png" : art},
      "copper-plate": {icon: "__base__/unused.png"}, decorated: {icons: [{icon: art}, {icon: "__base__/unused.png"}]}},
    recipe: {}, quality: {legendary: {icon: "__quality__/badge.png"}},
    "rail-signal": {signal: {elevated_picture_set: pictures, ground_picture_set: pictures}},
    "straight-rail": {rail: {pictures: {render_layers: {metal: "rail-metal"},
      north: {metals: {width: 1, height: 1, variation_count: 2, filename: strip}}}}},
  };
}

export async function simulateFactorio(binary, args, {cwd}) {
  let value;
  try { value = (await readFile(join(cwd, "mods/mod-settings.dat"))).at(-1); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  await emitDump(cwd, prototypes(value));
}

export async function scenario(t) {
  const f = await installation(t);
  const data = join(f.client, "data");
  await writeFile(join(data, "base/lights.png"), image([80, 120]));
  await writeFile(join(data, "base/shadow.png"), image([10, 15]));
  await writeFile(join(data, "quality/badge.png"), image([255]));
  const runtime = join(f.client, "doc-html/runtime-api.json");
  const api = JSON.parse(await readFile(runtime));
  api.defines[0].subkeys.push({name: "quality", values: [{name: "quality"}]});
  await writeFile(runtime, JSON.stringify(api));
  return {...f, options: {directory: join(f.dir, "store"), run: simulateFactorio},
    registration: {directory: f.client, executable: f.executable, game: f.game},
    spec: {game: f.game, mods: [...f.mods, {name: "quality", version: f.game}]}};
}
