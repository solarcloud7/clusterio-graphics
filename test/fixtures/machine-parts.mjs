// Says for every texture of a prototype what a machine picture did with it.
// This is a second opinion: it uses nothing from machines/ and knows no field of any machine.
const image = /\.(png|dds|webp|jpe?g|bmp|tga)$/i;
const write = keys => keys.map((key, i) => typeof key === "number" ? "[" + key + "]" : (i ? "." : "") + key).join("");
const inside = (path, parent) => path === parent || path.startsWith(parent + ".") || path.startsWith(parent + "[");

// `sprite` is the path of the definition that names the file, also when it names several.
export function textures(prototype) {
  const found = [];
  (function walk(value, keys) {
    if (typeof value === "string") {
      if (!image.test(value) || write(keys) === "name") return;
      const list = keys.findLastIndex(key => key === "filenames" || key === "stripes");
      const own = list >= 0 && keys.length - list <= 3 ? list : keys.at(-1) === "filename" ? keys.length - 1 : keys.length;
      found.push({file: value, path: write(keys), sprite: write(keys.slice(0, own))});
    } else if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) walk(child, [...keys, Array.isArray(value) ? Number(key) : key]);
    }
  })(prototype, []);
  return found;
}

// The fate is the role of a layer, or the reason of an exclusion or gap, or undefined if nothing mentions the texture.
// A layer speaks only for its own definition. A group speaks for everything below it, unless a layer comes from there:
// a gap at "graphics_set" beside a body from it would hide any other part.
export function fates(prototype, {layers, gaps, excluded}) {
  const groups = [...gaps, ...excluded].filter(({path}) => !layers.some(layer => inside(layer.path, path)));
  return textures(prototype).map(({file, path, sprite}) => ({file, path,
    fate: layers.find(layer => layer.path === sprite)?.role ?? groups.find(group => inside(path, group.path))?.reason}));
}

export const unmentioned = (prototype, picture) =>
  fates(prototype, picture).filter(({fate}) => fate === undefined).map(({path}) => path);
