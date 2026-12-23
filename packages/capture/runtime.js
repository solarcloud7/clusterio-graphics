import {execFile} from "node:child_process";
import {hash} from "node:crypto";
import {copyFile, mkdir, readFile, readdir, stat, writeFile} from "node:fs/promises";
import {dirname, join, resolve} from "node:path";
import {promisify, isDeepStrictEqual} from "node:util";
import {factorioBuild} from "@solarcloud7/clusterio-asset-library/offline";
import {diagnostic, lua, prepareShadows, verifyChanges} from "./shadows.js";

export const graphics = `[other]
enable-steam-networking=false
enable-blueprint-storage-cloud-sync=false
check-updates=false
enable-new-mods=false
show-tips-and-tricks=false
[graphics]
texture-compression-level=none
texture-streaming=false
video-memory-usage=all
show-clouds=false
full-screen=false
graphics-quality=high
`;

export function checkLog(log, identity) {
  const {game, build, checksums} = identity;
  const runtime = factorioBuild(log);
  if (!runtime?.full || runtime.game !== game || runtime.build !== build) {
    throw new Error("Full Factorio client build mismatch");
  }
  const actual = Object.fromEntries(Array.from(log.matchAll(/Checksum (?:for (core)|of (.+?)): (\d+)/g),
    m => [m[1] || m[2], m[3]]));
  const prototypeChecksum = log.match(/Prototype list checksum: (\d+)/)?.[1];
  if (!prototypeChecksum || !actual[diagnostic]) throw new Error("Missing diagnostic checksums");
  for (const [name, checksum] of Object.entries(checksums)) {
    if (actual[name] !== String(checksum)) throw new Error("Changed mod checksum " + name);
  }
  return {checksums: actual, prototypeChecksum};
}

export function checkGraphics(log) {
  for (const opt of ["Graphics quality: high", "Video memory usage: all", "DXT: none", "Tex.Stream.: false"]) {
    if (!log.includes("[" + opt + "]")) throw new Error("Missing required graphics setting " + opt);
  }
}

export async function runClient(work, options, definitions, scene, control) {
  const {executable, roots, game, settings, mods, timeoutMs = 300000} = options;
  const {prototypes, definitionIdentity} = definitions;
  const user = join(work, "user"), modDir = join(work, "mods");
  const output = join(user, "script-output"), config = join(work, "config.ini");
  const probe = join(modDir, diagnostic + "_1.0.0");
  await mkdir(user);
  await mkdir(probe, {recursive: true});
  const data = dirname(resolve(roots.core));
  if (/[\r\n]/.test(data + user)) throw new Error("Invalid game directories");
  await writeFile(config, "[path]\nread-data=" + data + "\nwrite-data=" + user + "\n" + graphics);
  if (settings?.length) await writeFile(join(modDir, "mod-settings.dat"), settings);

  if (options.attachMods) await options.attachMods(modDir);
  else for (const {name, version, sha1} of mods) {
    const root = resolve(roots[name]);
    if (root === join(data, name)) continue;
    if (!root.endsWith(".zip") || !sha1) throw new Error("Expected a pinned archive for " + name);
    const dest = join(modDir, name + "_" + version + ".zip");
    await copyFile(root, dest);
    if (hash("sha1", await readFile(dest)) !== sha1) throw new Error("Changed archive " + name);
  }
  const info = {name: diagnostic, title: "Graphics reference probe", version: "1.0.0",
    author: "Clusterio Graphics", factorio_version: game.split(".").slice(0, 2).join("."),
    dependencies: mods.map(m => m.name)};
  await writeFile(join(probe, "info.json"), JSON.stringify(info));
  const requested = new Set([...mods, info].map(m => m.name));
  const list = [...requested].map(name => ({name, enabled: true}));
  for (const item of await readdir(data, {withFileTypes: true})) {
    if (item.isDirectory() && item.name !== "core" && !requested.has(item.name)
      && await stat(join(data, item.name, "info.json"), {throwIfNoEntry: false})) {
      list.push({name: item.name, enabled: false});
    }
  }
  await writeFile(join(modDir, "mod-list.json"), JSON.stringify({mods: list}));
  await writeFile(join(probe, "control.lua"), control);
  await writeFile(join(probe, "scene.lua"), "return " + lua(scene) + "\n");
  await writeFile(join(probe, "drive.lua"), scene.driver || "return function() end\n");
  const shadows = await prepareShadows(prototypes, scene.entities, roots, probe, options.verified);
  async function run(...args) {
    const params = ["--config", config, "--mod-directory", modDir, "--disable-audio", "--nogamepad", ...args];
    try {
      await promisify(execFile)(executable, params, {cwd: work, timeout: timeoutMs,
        windowsHide: true, maxBuffer: 16 * 1024 * 1024, killSignal: "SIGKILL"});
    } catch (error) {
      const brief = [error.stdout, error.stderr].join("\n").trim().slice(-1300);
      throw new Error("Offline Factorio " + args[0] + " failed (" + (error.signal || error.code) + ")\n" + brief);
    }
    const log = await readFile(join(user, "factorio-current.log"), "utf8");
    return {log, identity: checkLog(log, definitionIdentity)};
  }
  const diagnosticDump = await run("--dump-data");
  const modifiedBytes = await readFile(join(output, "data-raw-dump.json"));
  verifyChanges(prototypes, JSON.parse(modifiedBytes), shadows.changes);
  const save = join(work, "scene.zip");
  const created = await run("--create", save, "--map-gen-seed", String(scene.seed));
  const rendered = await run("--benchmark-graphics", save, "--benchmark-ticks", String(scene.frames.at(-1) + 60),
    "--window-size", "800x600");
  checkGraphics(rendered.log);
  for (const phase of [created, rendered]) {
    if (!isDeepStrictEqual(phase.identity, diagnosticDump.identity)) throw new Error("Runtime pack changed during capture");
  }
  return {output, shadows, diagnosticIdentity: {...diagnosticDump.identity, dumpSha256: hash("sha256", modifiedBytes)}};
}
