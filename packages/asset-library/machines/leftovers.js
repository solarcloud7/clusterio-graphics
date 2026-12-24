// Finds artwork at any depth, also in fields and wrappers that nobody here knows.
const source = new Set(["filename", "filenames", "stripes"]);

// Sound definitions also use "filename".
export function hasArt(value) {
  if (typeof value === "string") return /\.(png|dds|webp|jpe?g|bmp|tga)$/i.test(value);
  if (!value || typeof value !== "object") return false;
  if (typeof value.filename === "string" && !/\.(ogg|wav|flac|mp3|bnvib)$/i.test(value.filename)) return true;
  return Object.values(value).some(hasArt);
}

// Calls `found` with the path of each part with artwork that the picture doesn't mention. A layer speaks only for its
// own definition, so a new part inside or beside it is found. An exclusion or gap speaks for everything below it.
export function leftovers(prototype, {layers, gaps, excluded}, found) {
  const drawn = new Set(layers.map(({path}) => path));
  const named = new Set([...gaps, ...excluded].map(({path}) => path));
  const parents = new Set();
  for (let path of [...drawn, ...named]) {
    for (let end; (end = Math.max(path.lastIndexOf("."), path.lastIndexOf("["))) > 0;) parents.add(path = path.slice(0, end));
  }
  function visit(value, path) {
    if (named.has(path) || !hasArt(value)) return;
    if (!drawn.has(path) && !parents.has(path)) return found(path);
    for (const [key, child] of Object.entries(value)) {
      if (!drawn.has(path) || !source.has(key)) visit(child, Array.isArray(value) ? path + "[" + key + "]" : path + "." + key);
    }
  }
  for (const [key, value] of Object.entries(prototype)) if (key !== "name") visit(value, key);
}
