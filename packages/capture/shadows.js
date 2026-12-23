import {isDeepStrictEqual} from "node:util";
import {hash} from "node:crypto";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {PNG} from "pngjs";
import {AssetLibrary} from "@solarcloud7/clusterio-asset-library";

export const diagnostic = "graphics-reference-probe";

// Keep the exact path to a reference, even if a visible layer uses the same image.
export function shadowReferences(prototypes, entities) {
  const references = [];
  function visit(node, path, shadow = false) {
    if (!node || typeof node !== "object") return;
    const start = references.length;
    const hidden = shadow || node.draw_as_shadow === true;
    for (const [key, value] of Object.entries(node)) {
      const child = [...path, Array.isArray(node) ? Number(key) : key];
      if (hidden && key === "filename") {
        references.push({path: child, source: value});
      } else if (hidden && key === "filenames") {
        if (!Array.isArray(value)) throw new Error("Unsupported shadow filenames at " + child.join("."));
        value.forEach((source, i) => references.push({path: [...child, i], source}));
      } else visit(value, child, hidden);
    }
    if (node.draw_as_shadow && start === references.length) {
      throw new Error("Unsupported shadow declaration at " + path.join("."));
    }
  }
  const seen = new Set();
  for (const {type, name} of entities) {
    const prototype = prototypes[type]?.[name];
    if (!prototype || prototype.name !== name || prototype.type !== type) throw new Error("Unknown prototype " + name);
    if (seen.has(prototype)) continue;
    seen.add(prototype);
    visit(prototype, [type, name]);
  }
  return references;
}

// JSON arrays start at zero, Lua arrays at one. Numeric strings in object keys stay strings.
export function lua(value) {
  if (Array.isArray(value)) return "{" + value.map(lua).join(",") + "}";
  if (typeof value === "object" && value) {
    return "{" + Object.entries(value).map(([k, v]) => "[" + lua(k) + "]=" + lua(v)).join(",") + "}";
  }
  if (typeof value === "string") return JSON.stringify(value).replace(/\\u00([0-9a-f]{2})/g, "\\x$1");
  if (typeof value === "boolean" || Number.isFinite(value)) return String(value);
  throw new Error("Unsupported scene value");
}

export async function prepareShadows(prototypes, entities, roots, directory, verified) {
  const changes = shadowReferences(prototypes, entities);
  const originals = verified ? undefined : await AssetLibrary.openSources(roots);
  const blanks = new Map(), images = new Map();
  try {
    for (const change of changes) {
      const {source} = change;
      if (!images.has(source)) {
        const texture = verified ? verified.get(source) : await originals.getTexture(source);
        if (!texture) throw new Error("Missing shadow texture " + source);
        const {width, height} = texture;
        const filename = "blank-" + width + "x" + height + ".png";
        if (!blanks.has(filename)) {
          const png = PNG.sync.write(new PNG({width, height, fill: true}));
          await writeFile(join(directory, filename), png);
          blanks.set(filename, hash("sha256", png));
        }
        images.set(source, {width, height, sha256: texture.sha256 ?? hash("sha256", await texture.toPNG()),
          replacement: "__" + diagnostic + "__/" + filename, replacementSha256: blanks.get(filename)});
      }
      change.replacement = images.get(source).replacement;
    }
  } finally {
    await originals?.close();
  }
  const rows = changes.map(({path, source, replacement}) => [
    path.map(k => typeof k === "number" ? k + 1 : k), source, replacement,
  ]);
  // Copy just the modified branches. Mutating a shared Lua table can change unrelated prototypes.
  const patch = [
    "local changes = " + lua(rows),
    "for _, change in ipairs(changes) do",
    "  local path, p = change[1], data.raw",
    "  for i = 1, #path - 1 do",
    "    local k, copy = path[i], {}",
    "    for key, value in pairs(p[k]) do copy[key] = value end",
    "    p[k] = copy",
    "    p = copy",
    "  end",
    "  local key = path[#path]",
    "  assert(p[key] == change[2], 'Changed shadow source')",
    "  p[key] = change[3]",
    "end",
    "",
  ].join("\n");
  await writeFile(join(directory, "data-final-fixes.lua"), patch);
  return {changes, textures: Object.fromEntries(images), patchSha256: hash("sha256", patch)};
}

// Check the entire original dump, including prototypes outside the selected scene.
export function verifyChanges(original, modified, changes) {
  const expected = {...original};
  for (const {path, source, replacement} of changes) {
    let target = expected;
    for (const key of path.slice(0, -1)) {
      const child = target[key];
      target = target[key] = Array.isArray(child) ? [...child] : {...child};
    }
    const key = path.at(-1);
    if (target[key] !== source) throw new Error("Unverified shadow source");
    target[key] = replacement;
  }
  for (const type of new Set([...Object.keys(expected), ...Object.keys(modified)])) {
    if (!isDeepStrictEqual(expected[type], modified[type])) throw new Error("Unexpected prototype changes in " + type);
  }
}
