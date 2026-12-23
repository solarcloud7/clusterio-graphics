import assert from "node:assert/strict";
import {hash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {groundColumns, profileGap, ruleVersion, uniformColumns} from "@solarcloud7/clusterio-asset-library/rails";

const types = ["straight-rail", "half-diagonal-rail", "curved-rail-a", "curved-rail-b"];
const pieces = ["stone_path_background", "stone_path", "ties", "backplates", "metals"];
const headings = [0, 2, 4, 6, 8, 10, 12, 14];

// Measured packs list their four stock ground rails at consecutive IDs, in the order of `types`.
function pack(revision, build, prototypeChecksum, firstId) {
  return {
    revision: revision.repeat(64), definitionIdentity: {build, prototypeChecksum}, build, prototypeChecksum, ruleVersion,
    rows: types.flatMap((type, i) => headings.map(direction => ({
      type, name: type, direction, bodyDirection: i < 2 ? direction % 8 : direction, prototypeId1: firstId + i,
      count: i > 1 ? 4 : i === 0 && direction % 4 === 0 ? 8 : 3,
    }))),
    gaps: [],
  };
}
const stock = () => pack("a", 88022, "4281504388", 34);
const modded = () => pack("b", 88022, "1359123014", 46);
const straight = {type: "straight-rail", name: "straight-rail", direction: 0, x: -47, y: -47};
const digits = ({columns1}) => pieces.map(piece => columns1[piece]).join("");

function freeze(value) {
  for (const child of Object.values(value)) if (typeof child === "object" && child) freeze(child);
  return Object.freeze(value);
}

// The game's marker scenes cover every distinct heading on a 48 × 48 grid of legal centres two tiles apart.
// Order: type, heading, then rows of increasing Y with increasing X, five digits per rail in the order of `pieces`.
function sweep(profile, left, top) {
  const result = [];
  for (const type of types) for (const direction of headings) {
    const curve = type.startsWith("curved"), diagonal = type === "straight-rail" && direction % 4 === 2;
    if (!curve && direction > 6) continue;
    const x = diagonal || type === "curved-rail-a" && direction % 8 > 2 ? 0 : 1;
    const y = diagonal || type === "curved-rail-a" && direction % 8 < 4 ? 0 : 1;
    for (let row = 0; row < 48; row++) for (let column = 0; column < 48; column++) {
      result.push(digits(groundColumns(profile,
        {type, name: type, direction, x: left + x + 2 * column, y: top + y + 2 * row})));
    }
  }
  assert.equal(result.length, 55_296);
  return result;
}
const digest = rows => hash("sha256", rows.join(""));

for (const [game, build, checksum] of [["2.1.8", 86744, "382047733"], ["2.1.25", 88022, "4281504388"]]) {
  test("distant selections reproduce the 55,296 markers captured in Factorio " + game, () => {
    assert.equal(digest(sweep(pack("a", build, checksum, 34), -170032, 240064)),
      "9724164418a37bb36b378e10110f6475788ecd47b638fb13ed1177f22c30573e");
  });
}

test("two packs with the same artwork select different columns near the origin", () => {
  const first = sweep(stock(), -48, -48), second = sweep(modded(), -48, -48);
  assert.equal(digest(first), "1a8c4f5dae786ffaa7ca0ff298ba1ae5e6ed0eb9eb428b0ff06d087b8360f644");
  assert.equal(digest(second), "3fd3e450945f98db65080029cc892c479c26d9a9e99f985f6b1fea4f17bd2bdf");
  assert.equal(first.filter((row, i) => row !== second[i]).length, 54_959);
});

test("Factorio 2.0.77 Space Age matches the first marker of every heading", () => {
  const rows = sweep(pack("c", 84539, "3295867752", 34), -48, -48);
  assert.deepEqual(rows.filter((_, i) => i % 2304 === 0), [
    "61766", "12333", "27111", "23133", "12333", "13311", "11233", "22211",
    "32444", "24111", "44233", "22433", "44133", "13144", "13211", "33411",
    "12411", "32244", "44444", "24222", "34411", "22411", "34122", "33311"]);
});

test("Factorio 2.0.77 base matches Factograph's rule for its measured IDs", () => {
  // The IDs 29 to 32 were measured. No marker capture exists for this pack.
  assert.equal(digest(sweep(pack("d", 84539, "911970612", 29), -48, -48)),
    "62b1be25d91bcf9c95d5c02d240015180d0311fd0e3fa6624d3c333cc6ba5fe5");
});

test("two profiles used alternately never affect each other", () => {
  const a = freeze(stock()), b = freeze(modded());
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(groundColumns(a, straight), {revision: "a".repeat(64), bodyDirection: 0,
      columns1: {stone_path_background: 6, stone_path: 1, ties: 7, backplates: 6, metals: 6}});
    assert.deepEqual(groundColumns(b, straight), {revision: "b".repeat(64), bodyDirection: 0,
      columns1: {stone_path_background: 4, stone_path: 6, ties: 8, backplates: 4, metals: 4}});
  }
});

test("a saved profile works after serialisation with nothing else available", () => {
  const saved = JSON.parse(JSON.stringify({...stock(), captureDigest: "e".repeat(64)}));
  assert.equal(profileGap(saved), undefined);
  assert.equal(digits(groundColumns(saved, straight)), "61766");
});

test("reverse straight and half-diagonal headings select like their opposite", () => {
  for (const type of types.slice(0, 2)) for (const direction of [0, 2, 4, 6]) {
    const at = {...straight, type, name: type, direction};
    const result = groundColumns(stock(), at);
    assert.equal(result.bodyDirection, direction);
    assert.deepEqual(groundColumns(stock(), {...at, direction: direction + 8}), result);
  }
  const curve = {type: "curved-rail-a", name: "curved-rail-a", x: -47, y: -48};
  const [north, south] = [0, 8].map(direction => groundColumns(stock(), {...curve, direction}));
  assert.deepEqual([north.bodyDirection, digits(north), south.bodyDirection, digits(south)], [0, "32444", 8, "44133"]);
});

test("the source picture comes from the profile and never changes the selection heading", () => {
  // A mod draws one curve picture for both facings, and separate pictures for the two facings of a straight.
  const profile = stock();
  const row = (type, direction) => profile.rows.find(row => row.type === type && row.direction === direction);
  row("curved-rail-a", 8).bodyDirection = 0;
  row("straight-rail", 8).bodyDirection = 8;
  const curve = groundColumns(profile, {type: "curved-rail-a", name: "curved-rail-a", direction: 8, x: -47, y: -48});
  assert.deepEqual([curve.bodyDirection, digits(curve)], [0, "44133"]);
  const reverse = groundColumns(profile, {...straight, direction: 8});
  assert.deepEqual([reverse.bodyDirection, digits(reverse)], [8, "61766"]);
});

test("coordinates keep their sign, high bits and fractions up to the 32-bit limits", () => {
  const rail = (type, direction, x, y) => digits(groundColumns(stock(), {type, name: type, direction, x, y}));
  assert.equal(rail("straight-rail", 0, -83, -99), "76666");
  assert.equal(rail("straight-rail", 4, -83, -99), "76711");
  assert.equal(rail("half-diagonal-rail", 2, 524301, -262131), "23233");
  assert.equal(rail("curved-rail-a", 12, 524314, -262143), "14244");
  assert.equal(rail("curved-rail-b", 6, -65521, -131077), "12211");
  assert.equal(rail("straight-rail", 2, -46.5, 0.25), "12333");
  assert.equal(rail("straight-rail", 0, -8388608, -8388608), "84477");
  assert.equal(rail("straight-rail", 0, 8388607.99609375, 8388607.99609375), "31766");
});

test("a placement the rule cannot encode is a gap, never a rounded guess", () => {
  const reason = change => {
    const {part, reason, columns1} = groundColumns(stock(), {...straight, ...change});
    assert.deepEqual([part, columns1], ["body", undefined]);
    return reason;
  };
  for (const x of [8388608, -8388608.00390625, 1e300]) assert.equal(reason({x}), "Rail position out of range");
  for (const y of [0.1, 1 / 512, NaN, Infinity, null, undefined, "-47", 1n]) assert.equal(reason({y}), "Invalid rail position");
  for (const direction of [1, -2, 16, 0.5, "0", null, undefined]) assert.equal(reason({direction}), "Unsupported rail heading");
  for (const type of ["elevated-straight-rail", "legacy-straight-rail", "constructor", undefined]) {
    assert.equal(reason({type}), "Unsupported rail type");
  }
  assert.equal(groundColumns(stock(), undefined).reason, "Unsupported rail type");
});

test("a renamed modded rail selects by its type's geometry and its own ID", () => {
  const profile = stock();
  profile.rows.push(...headings.map(direction =>
    ({type: "straight-rail", name: "heavy-rail", direction, bodyDirection: direction % 8, prototypeId1: 305, count: 8})));
  const heavy = {...straight, name: "heavy-rail"};
  assert.equal(digits(groundColumns(profile, heavy)), "64433");
  assert.equal(digits(groundColumns(profile, {...heavy, direction: 8})), "64433");
  assert.equal(digits(groundColumns(profile, straight)), "61766");
  for (const at of [{...heavy, name: "other-rail"}, {...heavy, type: "half-diagonal-rail"}]) {
    assert.deepEqual(groundColumns(profile, at), {key: {type: at.type, name: at.name, direction: 0}, part: "body",
      reason: "Rail is not in the profile"});
  }
});

test("an unsupported layout and a missing ID affect only their own rail", () => {
  const profile = stock();
  const key = {type: "straight-rail", name: "wide-rail", direction: 0};
  const layout = {key, part: "ties", reason: "Sheets have different variation counts", source: "__wide__/ties.png"};
  profile.gaps.push(layout);
  for (const row of profile.rows) if (row.type === "curved-rail-b") row.prototypeId1 = null;
  delete profile.rows.find(row => row.type === "curved-rail-b").prototypeId1;
  assert.equal(profileGap(profile), undefined);
  assert.deepEqual(groundColumns(profile, {...key, x: 1, y: 1}), layout);
  for (const direction of [0, 2]) {
    const curve = {type: "curved-rail-b", name: "curved-rail-b", direction};
    assert.deepEqual(groundColumns(profile, {...curve, x: 1, y: 1}), {key: curve, part: "body", reason: "Missing measured rail ID"});
  }
  assert.equal(digits(groundColumns(profile, straight)), "61766");
});

test("a missing, corrupt or incompatible profile rejects every rail", () => {
  const cases = {
    "Missing rail profile": [() => undefined, () => null],
    "Incompatible rail rule version": [...[undefined, ruleVersion + 1, String(ruleVersion)].map(value =>
      profile => { profile.ruleVersion = value; }), () => [], () => "{}"],
    "Invalid rail profile revision": [undefined, "", "A".repeat(64)].map(value => profile => { profile.revision = value; }),
    "Invalid rail measurement identity": [
      profile => { profile.build = profile.definitionIdentity.build = "88022"; },
      profile => { profile.prototypeChecksum = profile.definitionIdentity.prototypeChecksum = 4281504388; },
      profile => { profile.captureDigest = "short"; },
    ],
    "Rail measurement does not match its definitions": [
      profile => { profile.prototypeChecksum = "1359123014"; },
      profile => { profile.build = 86744; },
      profile => { delete profile.definitionIdentity; },
    ],
    "Corrupt rail profile": [
      profile => { delete profile.rows; },
      profile => { delete profile.gaps; },
      profile => { profile.rows.push(null); },
      profile => { profile.rows.push(profile.rows[0]); },
      profile => { profile.rows.at(-1).type = "elevated-straight-rail"; },
      profile => { profile.rows.at(-1).name = ""; },
      profile => { profile.rows.at(-1).name = "straight-rail"; },
      ...[0, 65536, 1.5, "37"].map(id => profile => {
        for (const row of profile.rows) if (row.type === "curved-rail-b") row.prototypeId1 = id;
      }),
      profile => { profile.rows.at(-1).prototypeId1 = 99; },
      profile => { for (const row of profile.rows) if (row.type === "curved-rail-b") row.prototypeId1 = 36; },
      ...[0, 9, 2.5, "4", undefined].map(count => profile => { profile.rows.at(-1).count = count; }),
      ...[1, 16, null].map(value => profile => { profile.rows.at(-1).bodyDirection = value; }),
      profile => { profile.rows.at(-1).direction = 7; },
      profile => { profile.rows[4].count = 3; },
      profile => { profile.gaps.push(null); },
      profile => { profile.gaps.push({key: null, part: "body", reason: "Unknown"}); },
      profile => { profile.gaps.push({key: {...straight, name: "wide-rail"}, part: "profile", reason: "Unknown"}); },
      profile => { profile.gaps.push({key: {...straight, name: "wide-rail"}, part: "body"}); },
      profile => { profile.gaps.push({key: straight, part: "body", reason: "Contradicts its row"}); },
    ],
  };
  for (const [reason, changes] of Object.entries(cases)) for (const change of changes) {
    const intact = stock(), profile = change.length ? (change(intact), intact) : change();
    const gap = {key: null, part: "profile", reason};
    assert.deepEqual(profileGap(profile), gap, String(change));
    // The damage may be in another row. No rail from this profile may be used.
    assert.deepEqual(groundColumns(profile, straight), gap, String(change));
  }
});

test("uniform columns enumerate a sheet without a profile", () => {
  for (const column of [1, 8]) assert.deepEqual(Object.entries(uniformColumns(column)), pieces.map(piece => [piece, column]));
  for (const column of [0, 9, 1.5, "1", undefined]) assert.throws(() => uniformColumns(column), RangeError);
});

test("the published file stands alone", async () => {
  const source = await readFile(new URL("../rails/index.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\b(import|require|Buffer|process|globalThis|fetch)\b|\bfrom\s*["']|node:/);
});
