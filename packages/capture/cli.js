import {hash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {join, resolve} from "node:path";
import {capture} from "./index.js";

const [file, clientRoot, destination, modRoot] = process.argv.slice(2);
if (!destination) throw new Error("Usage: node cli.js SCENE.json FACTORIO_ROOT OUTPUT [MOD_DIRECTORY]");
const client = resolve(clientRoot), directory = resolve(destination);
const scene = JSON.parse(await readFile(file, "utf8"));
const game = JSON.parse(await readFile(join(client, "data/base/info.json"), "utf8")).version;
const executable = join(client, "bin", process.arch === "arm64" ? "arm64" : "x64",
  process.platform === "win32" ? "factorio.exe" : "factorio");
const builtins = ["base", "quality", "elevated-rails", "recycler", "space-age"];
const roots = {core: join(client, "data/core")};
const mods = modRoot ? JSON.parse(await readFile(join(modRoot, "mod-list.json"), "utf8")).mods.filter(m => m.enabled)
  : builtins.map(name => ({name, version: game}));
for (const mod of mods) {
  const {name, version} = mod;
  if (!/^[\w .-]+$/.test(name) || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error("Missing exact mod version");
  if (builtins.includes(name)) {
    roots[name] = join(client, "data", name);
  } else {
    roots[name] = resolve(modRoot, name + "_" + version + ".zip");
    mod.sha1 ??= hash("sha1", await readFile(roots[name]));
  }
}
let settings;
if (modRoot) {
  try { settings = await readFile(join(modRoot, "mod-settings.dat")); }
  catch (err) { if (err.code !== "ENOENT") throw err; }
}
const result = await capture({scene, executable, game, directory, roots, mods, settings});
const {cached, key, evidence, folder, dumpPath, observations, request, shadows} = result;
console.log(JSON.stringify({cached, key, evidence, folder, dumpPath, observations,
  shadowReferences: shadows.changes.length, unsupportedTextures: request.sources.unsupported}, null, 2));
