import {forEachLimit} from "../concurrency.js";
import {accept} from "../refusal.js";
import {declaresIcon, members, validName} from "./selection.js";

// Compare UTF-8 bytes, independent of the locale of the service or the consumer.
const compare = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const order = prototype => typeof prototype.order === "string" ? prototype.order : "";
const byOrder = (a, b) => compare(order(a.prototype), order(b.prototype)) || compare(a.name, b.name)
  || compare(a.type, b.type);

function definitions(pack, type) {
  return [...members(pack, {type})].filter(row => validName(row.name)).sort(byOrder);
}

// Only inherit when all placing items agree. Names alone don't identify a placement.
function placementGroups(pack) {
  const placements = new Map();
  for (const {prototype: {place_result: name, subgroup}} of members(pack, {category: "item"})) {
    if (!validName(name)) continue;
    if (!placements.has(name)) placements.set(name, subgroup);
    else if (placements.get(name) !== subgroup) placements.set(name, undefined);
  }
  return placements;
}

export async function iconMenu(pack, categories, available) {
  accept(Array.isArray(categories) && categories.length <= 256 && categories.every(validName), "Invalid icon categories");
  const groups = new Map(), subgroups = new Map(), unplaced = [];
  const tabs = definitions(pack, "item-group");
  for (const {name: id, prototype} of tabs) {
    const key = prototype.localised_name;
    const localeKey = Array.isArray(key) && validName(key[0]) && key[0] !== "?" ? key[0] : "item-group-name." + id;
    groups.set(id, {id, localeKey, subgroups: []});
  }
  await forEachLimit(tabs, 8, async tab => {
    if (await available(tab)) groups.get(tab.name).icon = {type: tab.type, name: tab.name};
  });
  for (const {name: id, prototype} of definitions(pack, "item-subgroup")) {
    const group = groups.get(prototype.group);
    if (!group) continue;
    const subgroup = {id, members: []};
    group.subgroups.push(subgroup);
    subgroups.set(id, subgroup);
  }

  const selected = new Set(categories);
  const placements = selected.has("entity") && placementGroups(pack);
  const rows = [];
  for (const category of selected) {
    if (category === "item-group" || category === "item-subgroup") continue;
    const candidates = [...members(pack, {category})].filter(row => validName(row.name));
    const counts = new Map();
    for (const {name, prototype} of candidates) {
      if (declaresIcon(category, prototype)) counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    for (const row of candidates) {
      if (!declaresIcon(category, row.prototype)) {
        unplaced.push({category, type: row.type, name: row.name, reason: "missing-artwork"});
      } else if (counts.get(row.name) !== 1 || row.name.length > 200) {
        unplaced.push({category, type: row.type, name: row.name, reason: "outside-inventory"});
      } else rows.push(row);
    }
  }
  await forEachLimit(rows, 8, async row => { row.available = await available(row); });
  for (const {category, type, name, prototype, available} of rows.sort(byOrder)) {
    const inherited = category === "entity" ? placements.get(name) : undefined;
    const subgroup = subgroups.get(prototype.subgroup ?? inherited);
    if (!available || !subgroup) {
      unplaced.push({category, type, name, reason: available ? "missing-subgroup" : "missing-artwork"});
    } else subgroup.members.push({category, type, name});
  }
  return {revision: pack.revision, groups: [...groups.values()], unplaced};
}
