// FROZEN. The public types of version 0.8.0. Never edit this file to make a test pass.
export declare const ruleVersion: 1;

export type GroundType = "straight-rail" | "half-diagonal-rail" | "curved-rail-a" | "curved-rail-b";
export type Dir16 = 0 | 2 | 4 | 6 | 8 | 10 | 12 | 14;

/** The type decides geometry. The name finds the measured ID, so a renamed modded rail has its own rows. */
export interface RailKey {
  /** A `GroundType` for a supported rail. */
  type: string;
  name: string;
  /** The placed entity's own direction, on Factorio's 16-way scale. */
  direction: number;
}

/** The rail's world centre in tiles. The rule accepts exact multiples of 1/256 tile only. */
export interface Placement extends RailKey {
  x: number;
  y: number;
}

/** One-based columns. Explicit choices may use a different column for every piece. */
export interface Columns1 {
  stone_path_background: number;
  stone_path: number;
  ties: number;
  backplates: number;
  metals: number;
}

export interface RailRow {
  type: GroundType;
  name: string;
  direction: Dir16;
  /** The direction whose pictures the pack draws for this heading, from the pack's own picture aliases. */
  bodyDirection: Dir16;
  /** One-based position in the game's `pairs(prototypes.entity)`. Null or absent when nobody measured it. */
  prototypeId1?: number | null;
  /** Columns in each of the five sheets, 1 to 8. Record a gap instead of a row when the sheets differ. */
  count: number;
}

export interface Gap {
  /** Null when the whole profile is unusable. */
  key: RailKey | null;
  /** "profile" rejects every rail. Anything else concerns only the rail in `key`. */
  part: string;
  reason: string;
  source?: string;
}

/** Plain JSON. Save it with the artwork it describes and load it without a service. */
export interface RailProfile {
  revision: string;
  /** The full identity from the service also fits here. */
  definitionIdentity: {readonly build: number; readonly prototypeChecksum: string};
  /** The build and prototype checksum reported by the game that measured the IDs. */
  build: number;
  prototypeChecksum: string;
  captureDigest?: string;
  ruleVersion: number;
  /** One row for every placeable heading, including reverse headings that reuse a picture. */
  rows: readonly RailRow[];
  /** Rails that automatic selection cannot support. A rail has a row or a gap, never both. */
  gaps: readonly (Gap & {key: RailKey})[];
}

export interface Selected {
  revision: string;
  /** Use this to find the pictures. Keep the placement's own direction for its endpoints. */
  bodyDirection: Dir16;
  columns1: Columns1;
}

/** Returns the reason a profile is unusable, or undefined. Call it before loading the profile's artwork. */
export function profileGap(profile: unknown): Gap | undefined;
/** Never throws. Every call checks the whole profile, so a damaged one selects nothing. */
export function groundColumns(profile: RailProfile, placement: Placement): Selected | Gap;
/** Throws a RangeError unless the column is from 1 to 8. */
export function uniformColumns(column1: number): Columns1;
