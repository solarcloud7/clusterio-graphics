import {join} from "node:path";
import {accept} from "../refusal.js";

// Where every Factorio client keeps its program.
export const program = join("bin", process.arch === "arm64" ? "arm64" : "x64", process.platform === "win32" ? "factorio.exe" : "factorio");

export const exact = version => typeof version === "string" && /^\d+\.\d+\.\d+$/.test(version);
export const archiveId = sha => typeof sha === "string" && /^[a-f0-9]{40}$/.test(sha);

export function segment(name) {
  accept(typeof name === "string" && name.length && !/[\/\\<>:"|?*\x00-\x1f]|[. ]$/.test(name)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name), "Invalid source path");
  return name;
}

export function modName(name) {
  accept(/^[\w .-]+$/.test(segment(name)) && name !== "core", "Invalid mod name");
  return name;
}

export function modPin({name, version, sha1}) {
  modName(name);
  accept(exact(version) && archiveId(sha1), "Expected pinned mod version and SHA-1");
  return {name, version, sha1};
}

// Reject collisions, even when importing on a case-sensitive filesystem and
// later presenting the tree on a case-insensitive one. ZIP directories may be implicit.
export function tree() {
  const names = new Map(), dirs = new Set(), files = [];
  function add(path, directory = false) {
    const parts = path.split("/");
    let current = "";
    for (const [i, part] of parts.entries()) {
      current += (current ? "/" : "") + segment(part);
      const isDir = directory || i < parts.length - 1;
      const key = current.normalize("NFC").toLowerCase();
      const seen = names.get(key);
      accept(!seen || (isDir && current === seen && dirs.has(current)), "Ambiguous source path " + path);
      names.set(key, current);
      if (isDir) dirs.add(current);
    }
  }
  function finish() {
    return {dirs: [...dirs].sort(), files: files.sort((a, b) => a.path < b.path ? -1 : 1)};
  }
  return {add, files, finish};
}
