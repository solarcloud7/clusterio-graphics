import {hash} from "node:crypto";
import {mkdtemp, mkdir, readFile, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {buffer} from "node:stream/consumers";
import {PNG} from "pngjs";
import {ZipFile} from "yazl";

export const game = "2.1.25";
export const base = {name: "base", version: game};
export const mod = {name: "paint", version: "1.0.0"};
export const art = "__paint__/graphics/plate.png";
export const plate = {item: {plate: {type: "item", name: "plate", icon: art}}, recipe: {}};
export const sha = bytes => hash("sha256", bytes);

export function image(reds, width = reds.length) {
  const png = new PNG({width, height: reds.length / width});
  png.data = Buffer.from(reds.flatMap(red => [red, 20, 60, 255]));
  return PNG.sync.write(png);
}

export async function archive(red, extra = {}, info = mod, folder = "paint_1.0.0") {
  const files = {"info.json": JSON.stringify(info), "data.lua": "-- test", "graphics/plate.png": image([red]),
    ...extra};
  return zipFiles(Object.entries(files).map(([path, bytes]) => [folder + "/" + path, bytes]));
}

export function zipFiles(files) {
  const zip = new ZipFile();
  const done = buffer(zip.outputStream);
  for (const [path, bytes] of files) zip.addBuffer(Buffer.from(bytes), path);
  zip.end();
  return done;
}

export async function installation(t) {
  const dir = await mkdtemp(join(tmpdir(), "asset-test-"));
  t.after(() => rm(dir, {recursive: true, force: true, maxRetries: 4}));
  const client = join(dir, "game");
  const roots = {};
  for (const name of ["core", "base", "quality"]) {
    const path = join(client, "data", name);
    await mkdir(path, {recursive: true});
    await writeFile(join(path, "info.json"), JSON.stringify({name, version: game}));
    if (name !== "quality") roots[name] = path;
  }
  await mkdir(join(roots.base, "graphics/icons"), {recursive: true});
  await writeFile(join(roots.base, "unused.png"), image([33]));
  await mkdir(join(client, "doc-html"));
  const groups = {item: ["item", "tool"], entity: ["rail-signal", "straight-rail", "furnace"],
    "space-location": ["planet"], recipe: ["recipe"]};
  const subkeys = Object.entries(groups).map(([name, types]) => ({name, values: types.map(name => ({name}))}));
  await writeFile(join(client, "doc-html/runtime-api.json"), JSON.stringify({
    application_version: game, defines: [{name: "prototypes", subkeys}],
  }));
  const executable = join(client, "test-client");
  await writeFile(executable, "offline test executable", {mode: 0o755});
  const bytes = await archive(77);
  roots.paint = join(dir, "paint_1.0.0.zip");
  await writeFile(roots.paint, bytes);
  const paint = {...mod, sha1: hash("sha1", bytes)};
  return {dir, client, roots, game, mods: [base, paint], executable, paint, bytes};
}

// Simulate only the Factorio process boundary. The real resolver must supply
// its configuration, working tree and invocation, then verify this log and dump.
export async function emitDump(cwd, prototypes = plate) {
  const {mods} = JSON.parse(await readFile(join(cwd, "mods/mod-list.json")));
  const names = ["core", ...mods.filter(m => m.enabled).map(m => m.name)];
  const lines = ["0.000 Test; Factorio 2.1.25 (build 88022, full)",
    ...names.map((name, i) => "0.100 Checksum of " + name + ": " + (i + 1)),
    "0.200 Prototype list checksum: 123"];
  await writeFile(join(cwd, "factorio-current.log"), lines.join("\n"));
  await mkdir(join(cwd, "script-output"));
  await writeFile(join(cwd, "script-output/data-raw-dump.json"), JSON.stringify(prototypes));
}
