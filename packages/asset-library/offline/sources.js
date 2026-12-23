import {readFile, realpath, stat} from "node:fs/promises";
import {relative, isAbsolute, resolve, sep} from "node:path";
import {promisify} from "node:util";

const maxBytes = 64 * 1024 ** 2;

export function texturePath(ref) {
  if (typeof ref !== "string") throw new Error("Invalid game texture path");
  const match = /^__([\w .-]+)__\/(.+\.png)$/i.exec(ref);
  if (!match || [match[1], ...match[2].split("/")].some(s =>
    !s || s === "." || s === ".." || /[. ]$|[\\:\x00-\x1f]/.test(s))) {
    throw new Error("Invalid game texture path");
  }
  return match.slice(1);
}

export function isModRoot(root, name, version) {
  if (root === name) return true;
  if (version !== undefined) return root === name + "_" + version;
  return root.startsWith(name + "_") && /^\d+\.\d+\.\d+$/.test(root.slice(name.length + 1));
}

async function archive(path, mod) {
  const {default: yauzl} = await import("yauzl");
  const zip = await promisify(yauzl.open)(path, {lazyEntries: true, autoClose: false, strictFileNames: true});
  try {
    const entries = new Map();
    let selectedRoot;
    if (zip.entryCount > 100000) throw new Error("Archive index too large");
    await new Promise((ok, fail) => {
      zip.on("error", fail).once("end", ok).on("entry", entry => {
        const [root, ...parts] = entry.fileName.split("/");
        if (isModRoot(root, mod) && entry.fileName.endsWith(".png")) {
          if (selectedRoot && selectedRoot !== root) return fail(new Error("Multiple mod roots"));
          selectedRoot = root;
          const key = parts.join("/");
          if (entries.has(key)) return fail(new Error("Ambiguous archive entry"));
          entries.set(key, entry);
        }
        zip.readEntry();
      });
      zip.readEntry();
    });
    return {
      close: () => zip.close(),
      async read(key) {
        const entry = entries.get(key);
        if (!entry) return undefined;
        if (entry.uncompressedSize > maxBytes) throw new Error("Texture too large");
        const stream = await promisify(zip.openReadStream.bind(zip))(entry);
        const chunks = [];
        let size = 0;
        for await (const part of stream) {
          size += part.length;
          if (size > maxBytes) throw new Error("Texture too large");
          chunks.push(part);
        }
        return Buffer.concat(chunks);
      },
    };
  } catch (error) {
    zip.close();
    throw error;
  }
}

// Only operator-supplied roots are accessible. A prototype never selects its own archive.
export function openSources(roots) {
  const allowed = new Map(Object.entries(roots));
  const archives = new Map();
  return {
    async readTexture(ref) {
      const [mod, key] = texturePath(ref);
      const root = allowed.get(mod);
      if (!root) return undefined;
      if (root.endsWith(".zip")) {
        if (!archives.has(mod)) archives.set(mod, archive(root, mod));
        return (await archives.get(mod)).read(key);
      }
      const base = await realpath(root);
      try {
        const path = await realpath(resolve(base, key));
        const rel = relative(base, path);
        if (isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep)) throw new Error("Escaped mod root");
        const info = await stat(path);
        if (!info.isFile() || info.size > maxBytes) throw new Error("Invalid texture file");
        return await readFile(path);
      } catch (error) {
        if (error.code === "ENOENT") return undefined;
        throw error;
      }
    },
    async close() {
      for (const entry of await Promise.allSettled(archives.values())) {
        if (entry.status === "fulfilled") entry.value.close();
      }
      archives.clear();
    },
  };
}
