export const describeSource = (path, {sha256, size, png}) => ({path, sha256, size, ...png});

// One prototype that can't be read is named in `gaps`, and the others stay usable.
export function tables(pack, ruleVersion, matches, read) {
  const result = {revision: pack.revision, ruleVersion, rows: [], gaps: []};
  for (const [type, group] of Object.entries(pack.prototypes)) {
    for (const [name, prototype] of Object.entries(group)) {
      if (!prototype || !matches(prototype)) continue;
      try { result.rows.push(read(pack, type, name, prototype)); }
      catch (error) { result.gaps.push({type, name, reason: error.message}); }
    }
  }
  return result;
}
