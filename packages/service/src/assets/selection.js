import {artwork, iconLimit, layoutIcon, texturePath} from "@solarcloud7/clusterio-asset-library/offline";
import {Refusal, accept} from "../refusal.js";
import {check} from "../storage/store.js";
import {groundTypes} from "../definitions/rail-ids.js";
import {coverageStates, railway, spriteLayers} from "./sprites.js";

const own = (object, key) => object && Object.hasOwn(object, key) ? object[key] : undefined;

export function sourceFile(pack, path) {
  const [name, relative] = texturePath(path);
  const root = pack.roots.get(name);
  const entry = root?.source.entries.get(root.prefix + relative);
  accept(entry, "Missing original", 404);
  accept(entry.png, "Damaged or unsupported PNG", 404);
  return entry;
}

export function checkRegion(entry, {left, top, width, height}) {
  check([left, top, width, height].every(Number.isSafeInteger) && left >= 0 && top >= 0 &&
    width > 0 && height > 0 && left + width <= entry.png.width && top + height <= entry.png.height,
  "Frame outside original");
}

export const validName = name => typeof name === "string" && !!name && name.length <= 512;

export function validateBatch(queries) {
  accept(Array.isArray(queries) && queries.length >= 1 && queries.length <= 256, "Invalid batch size");
}

export function validateQuery(query, family = false) {
  accept(query && ["icon", "sprite", "original"].includes(query.kind), "Invalid asset kind");
  accept(query.capped === undefined || query.kind === "icon" && typeof query.capped === "boolean", "Invalid icon size limit");
  if (query.kind === "original") {
    accept(typeof query.path === "string", "Invalid texture path");
    try { texturePath(query.path); } catch (error) { throw new Refusal(error.message); }
    return;
  }
  accept((query.type === undefined && validName(query.category)) ||
    (query.category === undefined && validName(query.type)), "Specify either type or category");
  accept(validName(query.name) || family && query.name === undefined, "Expected asset name");
  accept(query.state === undefined || query.kind === "sprite" && query.state &&
    typeof query.state === "object" && !Array.isArray(query.state), "Invalid sprite state");
  if (query.state && Object.hasOwn(query.state, "columns1")) {
    const {direction, columns1} = query.state;
    accept(groundTypes.includes(query.type) && Object.keys(query.state).length === 2 &&
      Number.isInteger(direction) && direction >= 0 && direction <= 14 && direction % 2 === 0 &&
      columns1 && typeof columns1 === "object" && !Array.isArray(columns1) &&
      Object.keys(columns1).length === railway.length && railway.every(([part]) =>
        Object.hasOwn(columns1, part) && Number.isInteger(columns1[part]) && columns1[part] >= 1 && columns1[part] <= 8),
    "Expected five one-based rail columns and an even direction without other sprite state");
    return;
  }
  for (const [field, value] of Object.entries(query.state ?? {})) {
    if (field === "direction") accept(validName(value) || Number.isInteger(value) && value >= 0 && value < 16,
      "Invalid direction");
    else if (field === "color") accept(validName(value), "Invalid signal color");
    else if (field === "elevation") accept(["ground", "elevated"].includes(value), "Invalid elevation");
    else accept(["variation", "alignment", "frame"].includes(field) && Number.isSafeInteger(value) && value >= 0,
      "Unrecognized or invalid sprite state");
  }
}

function iconSpec(prototype, map = false) {
  return artwork(prototype, map ? "starmap_" : "");
}

export function declaresIcon(category, prototype) {
  return !!(iconSpec(prototype) || category === "space-location" && iconSpec(prototype, true));
}

export function* members(pack, query) {
  const groups = pack.defines.prototypes;
  const types = query.type ? [query.type] : Object.keys(own(groups, query.category) ?? {}).sort();
  for (const type of types) {
    const group = own(pack.prototypes, type);
    if (!group) continue;
    const category = query.category ?? Object.keys(groups).find(key => Object.hasOwn(groups[key], type));
    for (const name of query.name ? [query.name] : Object.keys(group).sort()) {
      const prototype = own(group, name);
      if (!prototype) continue;
      // Family membership for icons means prototypes declaring icon artwork.
      // Named requirements still identify an existing prototype without art.
      if (!query.name && query.kind === "icon" && !declaresIcon(category, prototype)) continue;
      yield {type, category, name, prototype};
    }
  }
}

function icons(pack, member, add, gap, cap = 2048) {
  const {category, prototype} = member;
  const normal = iconSpec(prototype);
  let spec = category === "space-location" && iconSpec(prototype, true);
  if (spec && normal) {
    try { for (const layer of spec.layers) sourceFile(pack, layer.icon); }
    catch { spec = normal; }
  }
  spec ||= normal;
  check(spec?.layers.length && spec.layers.length <= 256, "Missing or invalid icon definition");
  const first = spec.layers[0];
  let anchor;
  try { anchor = sourceFile(pack, first.icon).png; } catch {}
  const side = anchor ? Math.min(anchor.width, anchor.height) : first.icon_size ?? spec.size;
  let size;
  for (const [index, layer] of spec.layers.entries()) {
    const role = "icon-" + index;
    try {
      const {width, height} = sourceFile(pack, layer.icon).png;
      const source = {side: Math.min(width, height)};
      // A missing first file must not hide verified overlays. Report when
      // their absolute placement cannot be inferred from the declaration.
      const placed = index > 0 && side;
      const layout = layoutIcon({...spec, layers: placed ? [first, layer] : [layer]}, cap,
        placed ? [{side}, source] : [source]);
      const {left, top, native, side: target, tint} = layout.layers.at(-1);
      size ??= layout.size;
      add(role, layer.icon, {region: {left: 0, top: 0, width: native, height: native}, side: target,
        left: side ? left : undefined, top: side ? top : undefined, tint});
    } catch (error) { gap(role, layer?.icon, error.message); }
  }
  return size;
}

export function planAsset(pack, query, match) {
  const {kind, state, capped} = query;
  const gaps = [], layers = [];
  // Repeat the size limit, so a client can tell that this service applied it.
  const plan = {kind, state, capped, gaps, layers};
  let order = 0;
  function gap(role, path, reason, sha256) {
    gaps.push({role, order: order++, path, reason, sha256});
  }
  function add(role, path, transform) {
    const entry = sourceFile(pack, path);
    checkRegion(entry, transform.region);
    layers.push({role, order: order++, path, entry, ...transform});
  }
  try {
    if (kind === "original") {
      const entry = sourceFile(pack, query.path);
      add("original", query.path, {region: {left: 0, top: 0, ...entry.png}});
    } else {
      if (!match) {
        const found = [...members(pack, query)];
        check(found.length === 1, found.length ? "Ambiguous prototype" : "Missing prototype");
        match = found[0];
      }
      plan.type = match.type;
      plan.name = match.name;
      const cap = capped ? iconLimit(match.type, match.category) : undefined;
      if (kind === "icon") plan.size = icons(pack, match, add, gap, cap);
      else plan.bodyDirection = spriteLayers(match.prototype, state ?? {}, add, gap, match.type);
    }
  } catch (error) { gap(kind, query.path, error.message); }
  return plan;
}

// Every asset a requirement stands for. A member with a `reason` can't be drawn, and says nothing about the rest.
export function* expand(pack, query) {
  if (query.kind === "original") {
    yield {query};
    return;
  }
  const found = [...members(pack, query)];
  if (query.name && found.length !== 1) {
    yield {query};
    return;
  }
  check(found.length, "Empty family");
  for (const {type, name, prototype} of found) {
    const member = {kind: query.kind, type, name, capped: query.capped};
    let states = [query.state];
    try {
      if (query.kind === "sprite" && query.state === undefined) states = [...coverageStates(prototype)];
      check(states.length, "Unsupported or empty state set");
    } catch (error) {
      yield {query: member, reason: error.message + " for " + name};
      continue;
    }
    for (const state of states) yield {query: {...member, state}};
  }
}
