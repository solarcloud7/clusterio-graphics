import {ruleVersion} from "@solarcloud7/clusterio-asset-library/rails";
import {groundRails} from "../definitions/rail-ids.js";
import {check} from "../storage/store.js";
import {checkRegion, sourceFile} from "./selection.js";
import {frame, railPicture, railway} from "./sprites.js";

// Check every declared rectangle against the retained PNG dimensions. No image
// bytes are needed to build a profile, and no row implies coverage of attachments.
function layout(pack, key) {
  const {type, name, direction} = key;
  const {pictures} = pack.prototypes[type][name];
  check(pictures?.render_layers, "Unsupported rail picture set");
  const {row, bodyDirection} = railPicture(pictures, type, direction);
  let count;
  for (const [part] of railway) {
    const sprite = row[part];
    check(sprite?.filename && !sprite.layers && (sprite.frame_count ?? 1) === 1 &&
      (sprite.direction_count ?? 1) === 1, "Unsupported rail sheet: " + part);
    const variations = sprite.variation_count ?? 1;
    count ??= variations;
    check(Number.isInteger(count) && count >= 1 && count <= 8 && count === variations,
      "Unsupported or unequal rail column counts");
    const entry = sourceFile(pack, sprite.filename);
    for (let variation = 0; variation < count; variation++) {
      checkRegion(entry, frame(sprite, {variation}, {}).region);
    }
  }
  return {bodyDirection, count};
}

export async function railProfile(pack, measure) {
  const {revision, definitionIdentity} = pack;
  const {build, prototypeChecksum} = definitionIdentity;
  const profile = {revision, definitionIdentity: structuredClone(definitionIdentity), build, prototypeChecksum,
    ruleVersion, rows: [], gaps: []};
  const candidates = [];
  for (const {type, name} of groundRails(pack)) {
    for (let direction = 0; direction < 16; direction += 2) {
      const key = {type, name, direction};
      try { candidates.push({...key, ...layout(pack, key)}); }
      catch (error) { profile.gaps.push({key, part: "body", reason: error.message}); }
    }
  }
  if (!candidates.length) return profile;
  const evidence = await measure(pack);
  if (evidence.captureDigest) profile.captureDigest = evidence.captureDigest;
  const ids = new Map(evidence.rows?.map(row => [row.name, row.prototypeId1]));
  for (const row of candidates) {
    const prototypeId1 = ids.get(row.name);
    if (prototypeId1) profile.rows.push({...row, prototypeId1});
    else {
      const {type, name, direction} = row;
      profile.gaps.push({key: {type, name, direction}, part: "measurement", reason: evidence.reason});
    }
  }
  return profile;
}
