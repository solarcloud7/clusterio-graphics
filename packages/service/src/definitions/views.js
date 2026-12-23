import {constants} from "node:fs";
import {chmod, copyFile, lstat, mkdir, readdir, rm, symlink} from "node:fs/promises";
import {join} from "node:path";
import {check} from "../storage/store.js";
import {forEachLimit, once} from "../concurrency.js";

async function inspect(file) {
  try { return await lstat(file, {bigint: true}); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
}

// One physical view per manifest. Only service objects, never the operator's
// live installation, may be aliased. Scratch and settings stay outside the view.
export function views(store, stats, registry) {
  const pending = new Map();

  async function materialize(source) {
    const root = join(store.root, "views", source.id);
    await mkdir(root, {recursive: true});
    const directories = new Set(source.dirs);
    // Reject unexpected files and links. A stale script must not participate
    // in a run whose key describes a different set of inputs.
    for (const path of ["", ...source.dirs]) {
      const dir = join(root, path);
      const info = await inspect(dir);
      if (!info) await mkdir(dir);
      else check(info.isDirectory(), "Invalid view directory");
      for (const item of await readdir(dir, {withFileTypes: true})) {
        const name = path ? path + "/" + item.name : item.name;
        check((item.isDirectory() && directories.has(name)) || (item.isFile() && source.entries.has(name)),
          "Unexpected path in materialized view " + name);
      }
    }
    // Serialize aliases of the same object so each link has a known predecessor.
    const groups = Map.groupBy(source.files, entry => entry.sha256);
    await forEachLimit(groups, 12, async entries => {
      const [first] = entries;
      const object = store.path(first.sha256);
      check(await store.valid(first), "Missing or damaged source " + first.path);
      let origin = await lstat(object, {bigint: true});
      for (const entry of entries) {
        const file = join(root, entry.path);
        const old = await inspect(file);
        if (old && old.dev === origin.dev && old.ino === origin.ino) continue;
        if (old) await rm(file, {force: true});
        // A single inode cannot have two sets of permissions. Copy only the
        // exceptional alias requiring different executable bits.
        if (process.platform !== "win32" && !!(origin.mode & 0o111n) !== !!entry.executable) {
          await copyFile(object, file, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
          await chmod(file, entry.executable ? 0o555 : 0o444);
          stats.privateCopies++;
        } else {
          origin = await store.linkObject(entry, file, origin);
          stats.links++;
        }
      }
    });
    return root;
  }

  function view(source) {
    if (source.external) return registry.prepare(source);
    return once(pending, source.id, () => materialize(source));
  }

  async function prepare(game, mods, dir) {
    check(game.platform === process.platform && game.arch === process.arch,
      "No compatible Factorio worker for this installation");
    stats.workspaces++;
    const install = await view(game);
    await attach(mods, dir);
    return {data: join(install, "data"), binary: join(install, game.binary)};
  }

  async function attach(mods, dir) {
    for (const source of mods) {
      const destination = join(dir, source.name + "_" + source.version);
      await symlink(await view(source), destination, process.platform === "win32" ? "junction" : "dir");
    }
  }

  return {prepare, view, attach};
}
