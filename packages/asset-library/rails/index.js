// Ground rail selection for Factorio, rule version 1.
// This file is complete on its own. Copy it unchanged to serve it from a static site.

/** The version of both the selection rule and the profile format. */
export const ruleVersion = 1;

// How many of the 16 headings each type distinguishes when it selects columns.
const selectionHeadings = new Map([
  ["straight-rail", 8], ["half-diagonal-rail", 8], ["curved-rail-a", 16], ["curved-rail-b", 16],
]);

const within = (value, low, high) => Number.isInteger(value) && value >= low && value <= high;
const isText = value => typeof value === "string" && value !== "";
const isDigest = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const isHeading = value => within(value, 0, 14) && value % 2 === 0;
const rowKey = ({name, direction}) => name + "|" + direction;

function isCorrupt({rows, gaps}) {
  if (!Array.isArray(rows) || !Array.isArray(gaps)) return true;
  const typeOf = new Map(), idOf = new Map(), nameOf = new Map(), countOf = new Map(), keys = new Set();
  // The first row to mention a value decides what every later row must agree with.
  const agrees = (map, key, value) => {
    if (!map.has(key)) map.set(key, value);
    return map.get(key) === value;
  };
  for (const row of rows) {
    if (!row || !selectionHeadings.has(row.type) || !isText(row.name) || !isHeading(row.direction)
      || !isHeading(row.bodyDirection) || !within(row.count, 1, 8)) return true;
    const {prototypeId1: id = null} = row;
    if (id !== null && (!within(id, 1, 65535) || !agrees(nameOf, id, row.name))) return true;
    if (!agrees(typeOf, row.name, row.type) || !agrees(idOf, row.name, id)
      || !agrees(countOf, row.name + "|" + row.bodyDirection, row.count)) return true;
    const key = rowKey(row);
    if (keys.has(key)) return true;
    keys.add(key);
  }
  return gaps.some(gap => !gap?.key || !isText(gap.key.type) || !isText(gap.key.name) || !isHeading(gap.key.direction)
    || !isText(gap.part) || gap.part === "profile" || !isText(gap.reason) || keys.has(rowKey(gap.key)));
}

function profileProblem(profile) {
  if (profile === undefined || profile === null) return "Missing rail profile";
  if (profile.ruleVersion !== ruleVersion) return "Incompatible rail rule version";
  const {revision, definitionIdentity, build, prototypeChecksum, captureDigest} = profile;
  if (!isDigest(revision)) return "Invalid rail profile revision";
  if (!within(build, 1, Number.MAX_SAFE_INTEGER) || typeof prototypeChecksum !== "string" || !/^\d+$/.test(prototypeChecksum)
    || captureDigest !== undefined && !isDigest(captureDigest)) return "Invalid rail measurement identity";
  if (definitionIdentity?.build !== build || definitionIdentity.prototypeChecksum !== prototypeChecksum) {
    return "Rail measurement does not match its definitions";
  }
  if (isCorrupt(profile)) return "Corrupt rail profile";
}

/** Check a whole profile once, before using it or loading its artwork. */
export function profileGap(profile) {
  const reason = profileProblem(profile);
  if (reason) return {key: null, part: "profile", reason};
}

// CRC32 followed by six rounds of the Jenkins 32-bit integer mix. Truncate before
// unsigned right shifts so sign extension cannot change the upper bits.
function placementHash(x, y, heading, id) {
  const data = new DataView(new ArrayBuffer(11));
  data.setInt32(0, x * 256, true);
  data.setInt32(4, y * 256, true);
  data.setUint8(8, heading);
  data.setUint16(9, id, true);
  let crc = -1;
  for (let i = 0; i < 11; i++) {
    crc ^= data.getUint8(i);
    for (let bit = 0; bit < 8; bit++) crc = crc >>> 1 ^ (crc & 1 ? 0xedb88320 : 0);
  }
  let hash = ~crc;
  hash = (Math.imul(hash, 4097) + 0x7ed55d16) >>> 0;
  hash = hash ^ 0xc761c23c ^ (hash >>> 19);
  hash = (Math.imul(hash, 33) + 0x165667b1) >>> 0;
  hash = (hash + 0xd3a2646c) ^ (hash << 9);
  hash = (Math.imul(hash, 9) + 0xfd7046c5) >>> 0;
  return (hash ^ 0xb55a4f09 ^ (hash >>> 16)) >>> 0;
}

/** Select the five one-based columns Factorio draws for one placed rail, or explain why it is unknown. */
export function groundColumns(profile, placement) {
  const rejected = profileGap(profile);
  if (rejected) return rejected;
  const {type, name, direction, x, y} = placement ?? {};
  const gap = reason => ({key: {type, name, direction}, part: "body", reason});
  if (!selectionHeadings.has(type)) return gap("Unsupported rail type");
  if (!isHeading(direction)) return gap("Unsupported rail heading");
  if (!Number.isFinite(x) || !Number.isFinite(y)) return gap("Invalid rail position");
  // The game stores a position as signed 32-bit integers in units of 1/256 tile.
  if (![x, y].every(value => value >= -(2 ** 23) && value <= 2 ** 23 - 1 / 256)) return gap("Rail position out of range");
  if (![x, y].every(value => Number.isInteger(value * 256))) return gap("Invalid rail position");

  const matches = row => row.type === type && row.name === name && row.direction === direction;
  const recorded = profile.gaps.find(({key}) => matches(key));
  if (recorded) return {...recorded, key: {type, name, direction}};
  const row = profile.rows.find(matches);
  if (!row) return gap("Rail is not in the profile");
  const {bodyDirection, prototypeId1 = null, count} = row;
  if (prototypeId1 === null) return gap("Missing measured rail ID");

  // The heading below only feeds the hash. Which picture to draw is the pack's own choice, in bodyDirection.
  let value = placementHash(x, y, direction % /** @type {number} */ (selectionHeadings.get(type)), prototypeId1);
  const next = () => {
    const column = 1 + value % count;
    value = Math.floor(value / count);
    return column;
  };
  const columns1 = {stone_path_background: next(), stone_path: next(), ties: next(), backplates: next()};
  // Backplates and metals share the fourth draw.
  return {revision: profile.revision, bodyDirection, columns1: {...columns1, metals: columns1.backplates}};
}

/** The same one-based column for all five pieces, for enumerating a sheet. */
export function uniformColumns(column1) {
  if (!within(column1, 1, 8)) throw new RangeError("Expected a one-based rail column from 1 to 8");
  return {stone_path_background: column1, stone_path: column1, ties: column1, backplates: column1, metals: column1};
}
